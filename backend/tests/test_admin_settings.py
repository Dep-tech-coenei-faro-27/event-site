"""Settings changed from the panel: the closed list, the limits, the lookup order, the
cache, the audit entry and the routes."""

import threading
from datetime import UTC, datetime

import pytest
from fastapi import status
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.domains.admin import site_settings
from app.domains.admin.audit import AuditAction, check_detail
from app.domains.admin.models import AdminAuditLog, SiteSetting
from app.domains.admin.permissions import Department, Permission
from app.domains.admin.site_settings import SettingError, SettingSpec
from tests.admin_helpers import (
    confirm_password,
    give,
    login,
    make_staff,
    make_user,
    site_login,
    unconfirm,
)

URL = "/api/admin/settings"


def spec(key="limit", kind="int", **overrides) -> SettingSpec:
    values = {
        "key": key,
        "kind": kind,
        "read": Permission.PRICING_READ,
        "write": Permission.PRICING_WRITE,
        "label": "Limite",
    }
    if kind == "int":
        values.update(minimum=0, maximum=5000)
    if kind == "choice":
        values.update(choices=("exempt", "standard"))
    values.update(overrides)
    return SettingSpec(**values)


@pytest.fixture
def registry(monkeypatch):
    """A list of settings of our own: the real one starts empty."""
    entries = {
        "limit": spec("limit", env="TICKET_STOCK_LIMIT"),
        "paused": spec(
            "paused",
            "bool",
            read=Permission.SALES_CONTROL,
            write=Permission.SALES_CONTROL,
            default=False,
            immediate=True,
        ),
        "opens_at": spec("opens_at", "datetime", nullable=True),
        "regime": spec("regime", "choice", default="exempt"),
        "locked": spec("locked", "bool", default=False, sensitive=True),
    }
    monkeypatch.setattr(site_settings, "SETTINGS", entries)
    site_settings.clear_cache()
    return entries


@pytest.fixture
def clock(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(site_settings, "_clock", lambda: now[0])
    return now


def boss(db_session, name="Chefe"):
    return make_staff(db_session, "chefe@example.com", Department.TECH, name=name)


def stored(db_session, key):
    db_session.expire_all()
    return db_session.get(SiteSetting, key)


def entries(db_session):
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AdminAuditLog)
            .where(AdminAuditLog.action == AuditAction.SETTINGS_UPDATE.value)
            .order_by(AdminAuditLog.id)
        )
    )


# --- the closed list ---------------------------------------------------------------

FORBIDDEN_IN_THE_LIST = ("payments", "stripe", "secret", "password", "token", "webhook")


def test_the_real_list_never_holds_the_payment_gateway_or_a_secret():
    for key in site_settings.SETTINGS:
        assert not any(word in key for word in FORBIDDEN_IN_THE_LIST), key
        assert site_settings.SETTINGS[key].env not in {
            "PAYMENTS_MODE",
            "PAYMENTS_PROVIDER",
        }


def test_every_real_entry_is_well_formed():
    for key, entry in site_settings.SETTINGS.items():
        assert entry.key == key
        assert isinstance(entry.read, Permission)
        assert isinstance(entry.write, Permission)
        if entry.env is not None:
            assert hasattr(settings, entry.env)


@pytest.mark.parametrize(
    "key", ["", "Limit", "1abc", "a-b", "a b", "x" * 65, "payments.mode", "é"]
)
def test_a_badly_named_key_is_refused(key):
    with pytest.raises(ValueError):
        spec(key)


def test_a_number_needs_its_limits_and_a_choice_its_words():
    with pytest.raises(ValueError):
        SettingSpec("n", "int", Permission.PRICING_READ, Permission.PRICING_WRITE, "N")
    with pytest.raises(ValueError):
        SettingSpec(
            "c", "choice", Permission.PRICING_READ, Permission.PRICING_WRITE, "C"
        )
    with pytest.raises(ValueError):
        spec("b", "bool", minimum=1)
    with pytest.raises(ValueError):
        spec("n", "int", choices=("a",))


def test_a_key_that_is_not_listed_does_not_exist(db_session, registry):
    actor = boss(db_session)
    for call in (
        lambda: site_settings.get_setting(db_session, "nope"),
        lambda: site_settings.set_setting(db_session, actor=actor, key="nope", value=1),
        lambda: site_settings.reset_setting(db_session, actor=actor, key="nope"),
    ):
        with pytest.raises(SettingError) as error:
            call()
        assert error.value.code == "unknown_setting"
        assert error.value.status_code == 404
    assert db_session.scalars(select(SiteSetting)).all() == []


# --- what a value may be -----------------------------------------------------------


@pytest.mark.parametrize("value", [0, 1, 600, 5000])
def test_a_number_inside_its_limits_is_accepted(value):
    assert site_settings.validate(spec(), value) == value


@pytest.mark.parametrize(
    "value", [-1, 5001, True, False, 1.0, 1.5, "10", None, [1], {"a": 1}, float("nan")]
)
def test_anything_else_is_not_a_number(value):
    with pytest.raises(SettingError) as error:
        site_settings.validate(spec(), value)
    assert error.value.code == "invalid_value"


@pytest.mark.parametrize("value", [1, 0, "true", "yes", None, 1.0])
def test_a_yes_no_only_takes_true_or_false(value):
    with pytest.raises(SettingError):
        site_settings.validate(spec("flag", "bool"), value)
    assert site_settings.validate(spec("flag", "bool"), True) is True


def test_a_choice_only_takes_its_words():
    entry = spec("regime", "choice")
    assert site_settings.validate(entry, "exempt") == "exempt"
    for bad in ("Exempt", "other", "", None, 1, ["exempt"]):
        with pytest.raises(SettingError):
            site_settings.validate(entry, bad)


def test_only_a_nullable_setting_may_be_emptied():
    assert site_settings.validate(spec("d", "datetime", nullable=True), None) is None
    with pytest.raises(SettingError):
        site_settings.validate(spec("d", "datetime"), None)


def test_a_date_needs_its_time_zone_and_is_stored_in_utc_to_the_second():
    entry = spec("d", "datetime")
    assert (
        site_settings.validate(entry, "2027-03-01T10:00:00+01:00")
        == "2027-03-01T09:00:00Z"
    )
    assert (
        site_settings.validate(entry, "2027-03-01T09:00:00.987654Z")
        == "2027-03-01T09:00:00Z"
    )
    for bad in ("2027-03-01T09:00:00", "2027-03-01", "ontem", "", 5, True, "x" * 50):
        with pytest.raises(SettingError):
            site_settings.validate(entry, bad)


def test_a_date_respects_its_limits():
    entry = spec(
        "d",
        "datetime",
        minimum=datetime(2027, 1, 1, tzinfo=UTC),
        maximum=datetime(2027, 4, 1, tzinfo=UTC),
    )
    assert site_settings.validate(entry, "2027-02-01T00:00:00Z")
    for bad in ("2026-12-31T23:59:59Z", "2027-04-01T00:00:01Z"):
        with pytest.raises(SettingError):
            site_settings.validate(entry, bad)


def test_a_stored_date_comes_back_as_an_aware_datetime(db_session, registry):
    actor = boss(db_session)
    site_settings.set_setting(
        db_session, actor=actor, key="opens_at", value="2027-02-01T12:00:00+00:00"
    )
    db_session.commit()
    site_settings.clear_cache()
    value = site_settings.get_setting(db_session, "opens_at")
    assert value == datetime(2027, 2, 1, 12, tzinfo=UTC)
    assert value.tzinfo is not None


def test_null_survives_the_round_trip(db_session, registry):
    actor = boss(db_session)
    site_settings.set_setting(db_session, actor=actor, key="opens_at", value=None)
    db_session.commit()
    site_settings.clear_cache()
    row = stored(db_session, "opens_at")
    assert row is not None and row.value is None
    # An explicit "no date" is a value of its own, not "use the default".
    assert site_settings.resolve(db_session, "opens_at") == (None, "database")


# --- where the value comes from ----------------------------------------------------


def test_the_database_beats_the_environment_beats_the_default(
    db_session, registry, monkeypatch
):
    actor = boss(db_session)
    monkeypatch.setattr(settings, "TICKET_STOCK_LIMIT", 600)
    assert site_settings.resolve(db_session, "limit") == (600, "environment")
    assert site_settings.resolve(db_session, "regime") == ("exempt", "default")

    site_settings.set_setting(db_session, actor=actor, key="limit", value=450)
    db_session.commit()
    site_settings.clear_cache()
    assert site_settings.resolve(db_session, "limit") == (450, "database")

    site_settings.reset_setting(db_session, actor=actor, key="limit")
    db_session.commit()
    site_settings.clear_cache()
    assert site_settings.resolve(db_session, "limit") == (600, "environment")


def test_a_new_environment_value_is_used_when_there_is_no_row(
    db_session, registry, monkeypatch
):
    monkeypatch.setattr(settings, "TICKET_STOCK_LIMIT", 100)
    assert site_settings.get_setting(db_session, "limit") == 100
    monkeypatch.setattr(settings, "TICKET_STOCK_LIMIT", 200)
    assert site_settings.get_setting(db_session, "limit") == 200


# --- the cache ---------------------------------------------------------------------


def _write_behind_the_cache(db_session, key, value):
    """What another process does: change the row without our cache knowing."""
    db_session.execute(
        text("UPDATE site_settings SET value = :v WHERE key = :k"),
        {"v": str(value).lower(), "k": key},
    )
    db_session.commit()
    db_session.expire_all()


def test_a_value_is_cached_for_ten_seconds(db_session, registry, clock):
    actor = boss(db_session)
    site_settings.set_setting(db_session, actor=actor, key="limit", value=100)
    db_session.commit()
    site_settings.clear_cache()
    assert site_settings.get_setting(db_session, "limit") == 100

    _write_behind_the_cache(db_session, "limit", 250)
    clock[0] += site_settings.CACHE_SECONDS - 1
    assert site_settings.get_setting(db_session, "limit") == 100  # still cached
    clock[0] += 2
    assert site_settings.get_setting(db_session, "limit") == 250


def test_a_missing_row_is_cached_too(db_session, registry, clock, monkeypatch):
    monkeypatch.setattr(settings, "TICKET_STOCK_LIMIT", 600)
    assert site_settings.get_setting(db_session, "limit") == 600
    db_session.add(SiteSetting(key="limit", value=77))
    db_session.commit()
    assert site_settings.get_setting(db_session, "limit") == 600
    clock[0] += site_settings.CACHE_SECONDS + 1
    assert site_settings.get_setting(db_session, "limit") == 77


def test_an_immediate_setting_is_read_from_the_database_every_time(
    db_session, registry, clock
):
    actor = boss(db_session)
    site_settings.set_setting(db_session, actor=actor, key="paused", value=False)
    db_session.commit()
    assert site_settings.get_setting(db_session, "paused") is False
    _write_behind_the_cache(db_session, "paused", True)
    assert site_settings.get_setting(db_session, "paused") is True  # no clock moved


def test_writing_clears_the_cache_of_the_writer_at_once(
    db_session, auth_client, registry, clock
):
    boss(db_session)
    login(auth_client, "chefe@example.com")
    assert site_settings.get_setting(db_session, "regime") == "exempt"

    response = auth_client.put(f"{URL}/regime", json={"value": "standard"})

    assert response.status_code == status.HTTP_200_OK
    assert site_settings.get_setting(db_session, "regime") == "standard"


# --- writing and the audit entry ---------------------------------------------------


def test_a_change_writes_one_audit_entry_with_the_old_and_the_new_value(
    db_session, registry, monkeypatch
):
    actor = boss(db_session)
    monkeypatch.setattr(settings, "TICKET_STOCK_LIMIT", 600)

    site_settings.set_setting(db_session, actor=actor, key="limit", value=450)
    db_session.commit()
    site_settings.set_setting(db_session, actor=actor, key="limit", value=500)
    db_session.commit()

    first, second = entries(db_session)
    assert first.action == AuditAction.SETTINGS_UPDATE.value
    assert (first.target_type, first.target_id) == ("setting", "limit")
    assert first.actor_user_id == actor.id
    assert first.detail == {"key": "limit", "old": 600, "new": 450, "was": "fallback"}
    assert second.detail == {"key": "limit", "old": 450, "new": 500, "was": "database"}
    assert stored(db_session, "limit").value == 500
    assert stored(db_session, "limit").updated_by_user_id == actor.id


def test_the_same_value_again_changes_and_logs_nothing(db_session, registry):
    actor = boss(db_session)
    site_settings.set_setting(db_session, actor=actor, key="limit", value=450)
    db_session.commit()
    before = stored(db_session, "limit").updated_at

    site_settings.set_setting(db_session, actor=actor, key="limit", value=450)
    db_session.commit()

    assert len(entries(db_session)) == 1
    assert stored(db_session, "limit").updated_at == before


def test_pinning_the_value_the_environment_already_gives_is_still_a_change(
    db_session, registry, monkeypatch
):
    actor = boss(db_session)
    monkeypatch.setattr(settings, "TICKET_STOCK_LIMIT", 600)
    site_settings.set_setting(db_session, actor=actor, key="limit", value=600)
    db_session.commit()
    assert stored(db_session, "limit").value == 600
    assert len(entries(db_session)) == 1


def test_dates_in_the_audit_entry_pass_the_personal_data_filter(db_session, registry):
    actor = boss(db_session)
    site_settings.set_setting(
        db_session, actor=actor, key="opens_at", value="2027-03-01T10:00:00Z"
    )
    site_settings.set_setting(
        db_session, actor=actor, key="opens_at", value="2027-04-01T23:59:59Z"
    )
    db_session.commit()
    detail = entries(db_session)[-1].detail
    assert detail["old"] == "2027-03-01T10:00:00Z"
    assert detail["new"] == "2027-04-01T23:59:59Z"
    check_detail(detail)


def test_a_reset_removes_the_row_and_says_so(db_session, registry, monkeypatch):
    actor = boss(db_session)
    monkeypatch.setattr(settings, "TICKET_STOCK_LIMIT", 600)
    site_settings.set_setting(db_session, actor=actor, key="limit", value=450)
    site_settings.reset_setting(db_session, actor=actor, key="limit")
    db_session.commit()

    assert stored(db_session, "limit") is None
    reset = entries(db_session)[-1]
    assert reset.detail == {"key": "limit", "old": 450, "new": 600, "reset": True}


def test_resetting_what_has_no_row_does_nothing(db_session, registry):
    actor = boss(db_session)
    site_settings.reset_setting(db_session, actor=actor, key="limit")
    db_session.commit()
    assert entries(db_session) == []


def test_a_refused_value_leaves_no_row_and_no_entry(db_session, registry):
    actor = boss(db_session)
    with pytest.raises(SettingError):
        site_settings.set_setting(db_session, actor=actor, key="limit", value=99999)
    db_session.commit()
    assert stored(db_session, "limit") is None
    assert entries(db_session) == []


def test_if_the_audit_entry_cannot_be_written_the_change_is_not_kept(
    db_session, registry, monkeypatch
):
    if db_session.get_bind().dialect.name != "postgresql":
        pytest.skip("pysqlite commits a savepoint's work when it is released")
    actor = boss(db_session)

    def refuse(*args, **kwargs):
        raise RuntimeError("the log is down")

    monkeypatch.setattr(site_settings, "record", refuse)
    with pytest.raises(RuntimeError):
        site_settings.set_setting(db_session, actor=actor, key="limit", value=450)
    db_session.rollback()
    assert stored(db_session, "limit") is None


def test_two_writers_creating_the_same_key_leave_one_row(
    db_session, test_engine, registry
):
    """The insert race: both see no row. Needs a real Postgres (row locks)."""
    if db_session.get_bind().dialect.name != "postgresql":
        pytest.skip("row locks need Postgres")
    a = boss(db_session)
    b = make_staff(db_session, "outro@example.com", Department.PRESIDENTE)
    a_id, b_id = a.id, b.id
    results: dict[str, object] = {}
    ready = threading.Barrier(2)

    def write(name, user_id, value):
        with Session(bind=test_engine) as db:
            actor = db.get(type(a), user_id)
            ready.wait(5)
            try:
                site_settings.set_setting(db, actor=actor, key="limit", value=value)
                db.commit()
                results[name] = "ok"
            except Exception as error:  # noqa: BLE001
                db.rollback()
                results[name] = repr(error)

    threads = [
        threading.Thread(target=write, args=("a", a_id, 111)),
        threading.Thread(target=write, args=("b", b_id, 222)),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(10)

    assert results == {"a": "ok", "b": "ok"}
    db_session.expire_all()
    rows = db_session.scalars(select(SiteSetting)).all()
    assert len(rows) == 1 and rows[0].value in {111, 222}
    assert len(entries(db_session)) == 2


# --- the routes --------------------------------------------------------------------


def test_the_routes_need_a_session_and_a_department(auth_client, db_session, registry):
    assert auth_client.get(URL).status_code == status.HTTP_401_UNAUTHORIZED
    assert (
        auth_client.put(f"{URL}/limit", json={"value": 1}).status_code
        == status.HTTP_401_UNAUTHORIZED
    )
    make_user(db_session, "normal@example.com")
    site_login(auth_client, "normal@example.com")  # an ordinary login: no admin session
    for call in (
        lambda: auth_client.get(URL),
        lambda: auth_client.put(f"{URL}/limit", json={"value": 1}),
        lambda: auth_client.delete(f"{URL}/limit"),
    ):
        response = call()
        assert response.status_code == status.HTTP_401_UNAUTHORIZED
        assert response.json()["detail"]["code"] == "admin_login_required"


def test_the_list_shows_only_what_the_person_may_read(
    auth_client, db_session, registry
):
    make_staff(db_session, "tesouraria@example.com", Department.TESOUREIRO)
    login(auth_client, "tesouraria@example.com")

    keys = {item["key"] for item in auth_client.get(URL).json()}

    # Treasury reads prices, but not the sales switch (President and Tech only).
    assert keys == {"limit", "opens_at", "regime", "locked"}
    assert auth_client.get(f"{URL}/paused").status_code == status.HTTP_403_FORBIDDEN


def test_a_person_who_can_read_but_not_write_is_refused(
    auth_client, db_session, registry
):
    make_staff(db_session, "tesouraria@example.com", Department.TESOUREIRO)
    login(auth_client, "tesouraria@example.com")

    item = auth_client.get(f"{URL}/limit").json()
    assert item["can_write"] is False
    assert auth_client.put(f"{URL}/limit", json={"value": 5}).status_code == 403
    assert auth_client.delete(f"{URL}/limit").status_code == 403
    assert stored(db_session, "limit") is None
    assert entries(db_session) == []


def test_the_person_who_may_write_changes_it_and_sees_where_it_comes_from(
    auth_client, db_session, registry, monkeypatch
):
    boss(db_session)
    login(auth_client, "chefe@example.com")
    monkeypatch.setattr(settings, "TICKET_STOCK_LIMIT", 600)

    before = auth_client.get(f"{URL}/limit").json()
    assert (before["value"], before["source"], before["can_write"]) == (
        600,
        "environment",
        True,
    )
    response = auth_client.put(f"{URL}/limit", json={"value": 450})

    assert response.status_code == status.HTTP_200_OK
    body = response.json()
    assert (body["value"], body["source"], body["fallback"]) == (450, "database", 600)
    assert body["updated_by_user_id"] is not None and body["updated_at"]
    assert (body["minimum"], body["maximum"]) == (0, 5000)
    assert body["write_permission"] == "pricing.write"

    reset = auth_client.delete(f"{URL}/limit")
    assert reset.status_code == status.HTTP_200_OK
    assert (reset.json()["value"], reset.json()["source"]) == (600, "environment")


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("limit", 99999),
        ("limit", "10"),
        ("limit", True),
        ("limit", None),
        ("paused", "yes"),
        ("regime", "other"),
        ("opens_at", "2027-03-01T10:00:00"),
    ],
)
def test_a_wrong_value_is_a_422_with_a_code_and_changes_nothing(
    auth_client, db_session, registry, key, value
):
    boss(db_session)
    login(auth_client, "chefe@example.com")

    response = auth_client.put(f"{URL}/{key}", json={"value": value})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "invalid_value"
    assert stored(db_session, key) is None
    assert entries(db_session) == []


def test_a_body_without_a_value_or_with_extra_fields_is_refused(
    auth_client, db_session, registry
):
    boss(db_session)
    login(auth_client, "chefe@example.com")
    for body in ({}, {"val": 1}, {"value": 1, "key": "other"}):
        response = auth_client.put(f"{URL}/limit", json=body)
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert stored(db_session, "limit") is None


def test_an_unknown_key_is_a_404(auth_client, db_session, registry):
    boss(db_session)
    login(auth_client, "chefe@example.com")
    for call in (
        lambda: auth_client.get(f"{URL}/nope"),
        lambda: auth_client.put(f"{URL}/nope", json={"value": 1}),
        lambda: auth_client.delete(f"{URL}/nope"),
        lambda: auth_client.put(f"{URL}/payments_mode", json={"value": "live"}),
        lambda: auth_client.put(f"{URL}/STRIPE_SECRET_KEY", json={"value": "x"}),
    ):
        response = call()
        assert response.status_code == status.HTTP_404_NOT_FOUND
        assert response.json()["detail"]["code"] == "unknown_setting"
    assert db_session.scalars(select(SiteSetting)).all() == []


def test_a_sensitive_setting_is_closed_without_the_password_and_open_with_it(
    auth_client, db_session, registry
):
    boss(db_session)
    login(auth_client, "chefe@example.com")
    unconfirm(db_session)

    for response in (
        auth_client.put(f"{URL}/locked", json={"value": True}),
        auth_client.delete(f"{URL}/locked"),
    ):
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert response.json()["detail"]["code"] == "reauth_required"
    assert stored(db_session, "locked") is None
    assert entries(db_session) == []
    # Reading it is fine.
    assert auth_client.get(f"{URL}/locked").status_code == status.HTTP_200_OK

    confirm_password(auth_client)
    assert auth_client.put(f"{URL}/locked", json={"value": True}).status_code == 200
    assert stored(db_session, "locked").value is True


def test_a_person_with_two_departments_gets_the_union(
    auth_client, db_session, registry
):
    user = make_user(db_session, "dois@example.com")
    give(db_session, user, Department.TESOUREIRO, Department.COMERCIAL)
    login(auth_client, "dois@example.com")
    keys = {item["key"] for item in auth_client.get(URL).json()}
    assert "limit" in keys and "paused" not in keys


def test_losing_the_department_closes_the_settings_at_once(
    auth_client, db_session, registry
):
    chief = boss(db_session)
    login(auth_client, "chefe@example.com")
    assert auth_client.get(URL).status_code == status.HTTP_200_OK
    db_session.execute(text("DELETE FROM staff_access"))
    db_session.commit()
    assert chief.id
    assert auth_client.get(URL).status_code == status.HTTP_403_FORBIDDEN
    assert (
        auth_client.put(f"{URL}/limit", json={"value": 1}).status_code
        == status.HTTP_403_FORBIDDEN
    )


def test_the_audit_route_shows_the_change(auth_client, db_session, registry):
    boss(db_session)
    login(auth_client, "chefe@example.com")
    auth_client.put(f"{URL}/regime", json={"value": "standard"})

    page = auth_client.get(
        "/api/admin/audit", params={"action": "settings.update"}
    ).json()

    assert [item["target_id"] for item in page["items"]] == ["regime"]
    assert page["items"][0]["detail"]["new"] == "standard"


def test_the_panel_shows_the_stored_value_even_while_the_cache_is_stale(
    auth_client, db_session, registry, clock
):
    boss(db_session)
    login(auth_client, "chefe@example.com")
    auth_client.put(f"{URL}/limit", json={"value": 100})
    assert site_settings.get_setting(db_session, "limit") == 100  # now cached
    _write_behind_the_cache(db_session, "limit", 250)  # another process saved

    shown = auth_client.get(f"{URL}/limit").json()

    assert shown["value"] == 250
    assert site_settings.get_setting(db_session, "limit") == 100  # the cache is stale
