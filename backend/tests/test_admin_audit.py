import importlib.util
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi import APIRouter, FastAPI
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.domains.admin.audit import (
    MIN_RETENTION_DAYS,
    RETENTION_DAYS,
    AuditAction,
    AuditDetailError,
    AuditedRouter,
    audited,
    check_detail,
    cli_actor_label,
    iter_routes,
    purge_old_entries,
    record,
    record_sensitive_read,
    routes_without_audit,
)
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.router import router as admin_router
from app.domains.users.models import User
from app.main import app


def _user(db_session, email="chefe@example.com") -> User:
    user = User(name="Chefe", email=email, password_hash="x", is_verified=True)
    db_session.add(user)
    db_session.commit()
    return user


def _is_postgres(db_session) -> bool:
    return db_session.get_bind().dialect.name == "postgresql"


# The raw inserts with a past date hand SQLite a datetime; that adapter is deprecated
# in Python 3.12 and only used by these tests.
pytestmark = pytest.mark.filterwarnings(
    "ignore:The default datetime adapter:DeprecationWarning"
)

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "f1a7c3e9d204_create_admin_audit_log.py"
)


def _load_migration():
    spec = importlib.util.spec_from_file_location("audit_log_migration", MIGRATION)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _drop_trigger(db_session) -> None:
    for name in ("admin_audit_log_no_change", "admin_audit_log_no_truncate"):
        db_session.execute(text(f"DROP TRIGGER IF EXISTS {name} ON admin_audit_log"))
    db_session.execute(text("DROP FUNCTION IF EXISTS admin_audit_log_append_only()"))


@pytest.fixture
def append_only_log(db_session):
    """On Postgres, the append-only trigger of the real migration is installed.

    The tests build the tables from the models (no migration runs), so the trigger is
    installed here from the very SQL the migration executes, and removed after. On
    SQLite there is no trigger and this does nothing.
    """
    if not _is_postgres(db_session):
        yield
        return
    migration = _load_migration()
    _drop_trigger(db_session)
    db_session.execute(text(migration.FUNCTION))
    for statement in migration.TRIGGERS:
        db_session.execute(text(statement))
    db_session.commit()
    yield
    db_session.rollback()
    _drop_trigger(db_session)
    db_session.commit()


@pytest.fixture
def postgres(db_session, append_only_log):
    if not _is_postgres(db_session):
        pytest.skip("the append-only trigger exists only on Postgres")


def _insert_entry(db_session, *, age_days: int, label: str = "cli:debian") -> int:
    """Insert straight into the table (an insert is always allowed) with a past date."""
    return db_session.execute(
        text(
            "INSERT INTO admin_audit_log (at, actor_label, action, detail) "
            "VALUES (:at, :label, 'access.grant', '{}') RETURNING id"
        ),
        {"at": datetime.now(UTC) - timedelta(days=age_days), "label": label},
    ).scalar_one()


def _entries(db_session) -> list[AdminAuditLog]:
    return list(db_session.scalars(select(AdminAuditLog).order_by(AdminAuditLog.id)))


# --- record ---------------------------------------------------------------------


def test_record_stores_who_what_and_on_what(db_session):
    user = _user(db_session)

    record(
        db_session,
        AuditAction.SETTINGS_UPDATE,
        actor=user,
        target_type="setting",
        target_id="early_bird_ends_at",
        detail={"from": "2027-01-01", "to": "2027-02-01"},
    )
    db_session.commit()

    (entry,) = _entries(db_session)
    assert entry.actor_user_id == user.id
    assert entry.actor_label == f"user:{user.id}"
    assert entry.action == "settings.update"
    assert (entry.target_type, entry.target_id) == ("setting", "early_bird_ends_at")
    assert entry.detail == {"from": "2027-01-01", "to": "2027-02-01"}
    assert entry.at is not None


def test_a_command_line_entry_has_no_user_and_says_who_was_logged_in(db_session):
    record(
        db_session,
        AuditAction.ACCESS_GRANT,
        actor="cli:debian",
        target_type="user",
        target_id=7,
    )
    db_session.commit()

    (entry,) = _entries(db_session)
    assert entry.actor_user_id is None
    assert entry.actor_label == "cli:debian"
    assert entry.target_id == "7"


def test_cli_actor_label_starts_with_the_cli_prefix():
    assert cli_actor_label().startswith("cli:")


def test_the_entry_is_in_the_transaction_of_the_change(db_session):
    """Rolling the change back takes the entry with it: they are one transaction."""
    user = _user(db_session)

    record(db_session, AuditAction.ACCESS_REVOKE, actor=user, target_id=1)
    db_session.rollback()

    assert _entries(db_session) == []


def test_an_unknown_action_is_refused(db_session):
    user = _user(db_session)

    with pytest.raises(ValueError):
        record(db_session, "payment.refund", actor=user)


@pytest.mark.parametrize("actor", [None, "debian", "user:1", 5])
def test_an_actor_that_is_not_a_user_or_a_cli_label_is_refused(db_session, actor):
    with pytest.raises(ValueError):
        record(db_session, AuditAction.ACCESS_GRANT, actor=actor)


def test_a_failing_write_fails_the_action(db_session, postgres):
    """If the entry cannot be stored, ``record`` raises before the change is done."""
    user = _user(db_session)

    with pytest.raises(DBAPIError):
        record(db_session, AuditAction.ACCESS_GRANT, actor=user, target_type="x" * 33)
    db_session.rollback()


def test_a_sensitive_read_is_recorded_and_committed_at_once(db_session, test_engine):
    user = _user(db_session)

    record_sensitive_read(
        db_session,
        actor=user,
        target_type="user",
        target_id=12,
        fields=["nif", "billing_address"],
    )

    # Another connection already sees it: it was committed, not left pending.
    with Session(bind=test_engine) as other:
        (entry,) = other.scalars(select(AdminAuditLog)).all()
        assert entry.action == "data.sensitive_read"
        assert entry.detail == {"fields": ["billing_address", "nif"]}


# --- what may go in the detail ------------------------------------------------------


@pytest.mark.parametrize(
    "detail",
    [
        {"nif": "123456789"},
        {"user_email": "a@b.pt"},
        {"Phone": "912345678"},
        {"billing_address": "Rua A"},
        {"password": "x"},
        {"token_value": "abc"},
        {"nested": {"email": "a@b.pt"}},
        {"reason": "pediu por email: ana@example.com"},
        {"reason": "contacto 912345678"},
        {"reason": "contacto +351912345678"},
        {"reason": "contacto 912 345 678"},
        {"reason": "contacto 912-345-678"},
        {"reason": "contacto 351 912 345 678"},
        {"reason": "NIF 123.456.789"},
        {"ratio": float("nan")},
        {"ratio": float("inf")},
        {"reason": "x" * 201},
        {"items": list(range(21))},
        {"a": {"b": {"c": {"d": {}}}}},
        {"when": datetime.now(UTC)},
        {1: "um"},
    ],
)
def test_detail_with_personal_data_or_odd_values_is_refused(detail):
    with pytest.raises(AuditDetailError):
        check_detail(detail)


@pytest.mark.parametrize(
    "detail",
    [
        None,
        {},
        {"reference": "ENEI-0123456789", "amount_cents": 4594, "reason": "erro nosso"},
        {"fields": ["nif", "billing_address"]},
        {"from": 1, "to": 2, "changed": True, "note": None},
        {"when": "2027-01-01T10:00:00+00:00", "ratio": 0.5},
        {"day": "2027-04-01", "tier": "completo", "seats": 120},
    ],
)
def test_plain_detail_is_accepted(detail):
    assert check_detail(detail) == ({} if detail is None else detail)


def test_the_whole_detail_has_a_size_limit():
    big = {f"k{i}": "y" * 150 for i in range(20)}

    with pytest.raises(AuditDetailError):
        check_detail(big)


# --- the rule for routes ------------------------------------------------------------


def _app_with(*routes) -> FastAPI:
    """A small app whose ``/api/admin`` router holds the given routes."""
    small = FastAPI()
    router = APIRouter(prefix="/api/admin")
    for method, path, kwargs in routes:
        router.add_api_route(path, lambda: None, methods=[method], **kwargs)
    small.include_router(router)
    return small


def test_a_writing_route_without_an_action_is_reported():
    small = _app_with(
        ("GET", "/things", {}),
        ("POST", "/ok", {"openapi_extra": audited(AuditAction.ACCESS_GRANT)}),
        ("DELETE", "/things", {}),
    )

    assert routes_without_audit(small) == ["DELETE /api/admin/things"]


def test_every_writing_method_is_checked():
    small = _app_with(
        ("POST", "/a", {}), ("PUT", "/b", {}), ("PATCH", "/c", {}), ("DELETE", "/d", {})
    )

    assert len(routes_without_audit(small)) == 4


def test_a_route_hidden_from_the_schema_is_still_checked():
    """``include_in_schema=False`` hides a route from OpenAPI, not from the rule."""
    small = _app_with(("POST", "/hidden", {"include_in_schema": False}))

    assert routes_without_audit(small) == ["POST /api/admin/hidden"]
    assert "/api/admin/hidden" not in small.openapi()["paths"]


def test_an_unknown_action_name_is_reported():
    small = _app_with(("PUT", "/x", {"openapi_extra": {"x-audit-action": "no.such"}}))

    assert routes_without_audit(small) == ["PUT /api/admin/x"]


def test_a_route_with_several_methods_needs_the_action_for_its_writes():
    small = FastAPI()
    small.add_api_route("/api/admin/both", lambda: None, methods=["GET", "POST"])

    assert routes_without_audit(small) == ["POST /api/admin/both"]


def test_a_mount_under_the_admin_prefix_is_reported():
    small = FastAPI()
    small.mount("/api/admin/extra", FastAPI())

    assert routes_without_audit(small) == ["Mount /api/admin/extra"]


def test_routes_outside_the_admin_area_are_not_checked():
    small = FastAPI()
    small.add_api_route("/api/auth/login", lambda: None, methods=["POST"])

    assert routes_without_audit(small) == []


def test_audited_names_the_action_for_openapi():
    assert audited(AuditAction.SETTINGS_UPDATE) == {"x-audit-action": "settings.update"}


def test_the_declared_action_is_what_the_rule_reads_from_a_real_route():
    small = _app_with(("POST", "/real", {"openapi_extra": audited("access.revoke")}))

    assert routes_without_audit(small) == []
    operation = small.openapi()["paths"]["/api/admin/real"]["post"]
    assert operation["x-audit-action"] == "access.revoke"


def test_the_walker_sees_the_admin_routes_of_the_real_app():
    """The canary: FastAPI does not list the routes of an included router in
    ``app.routes``, so if the walker ever stops finding them the audit rule would pass
    for lack of routes. ``/api/admin/me`` must be found."""
    found = {
        (path, tuple(sorted(route.methods)))
        for path, route in iter_routes(app.routes)
        if hasattr(route, "methods")
    }

    assert ("/api/admin/me", ("GET",)) in found


def test_every_writing_admin_route_declares_its_audit_action():
    """Walks the real routes: a new ``POST``, ``PUT``, ``PATCH`` or ``DELETE`` under
    ``/api/admin`` without ``openapi_extra=audited(...)`` fails here."""
    assert routes_without_audit(app) == []


def test_the_admin_router_is_an_audited_router():
    assert isinstance(admin_router, AuditedRouter)


def _noop():
    return None


@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
def test_an_audited_router_refuses_a_writing_route_without_an_action(method):
    router = AuditedRouter(prefix="/api/admin")

    with pytest.raises(RuntimeError, match="audit action"):
        router.add_api_route("/x", _noop, methods=[method])


def test_an_audited_router_refuses_the_decorator_form_too():
    router = AuditedRouter(prefix="/api/admin")

    with pytest.raises(RuntimeError, match="audit action"):

        @router.post("/x")
        def create():
            return None


def test_an_audited_router_refuses_a_hidden_writing_route():
    router = AuditedRouter(prefix="/api/admin")

    with pytest.raises(RuntimeError):
        router.add_api_route("/x", _noop, methods=["POST"], include_in_schema=False)


def test_an_audited_router_refuses_an_unknown_action():
    router = AuditedRouter(prefix="/api/admin")

    with pytest.raises(RuntimeError):
        router.add_api_route(
            "/x", _noop, methods=["POST"], openapi_extra={"x-audit-action": "no.such"}
        )


def test_an_audited_router_accepts_reads_and_declared_writes():
    router = AuditedRouter(prefix="/api/admin")

    router.add_api_route("/read", _noop, methods=["GET"])
    router.add_api_route(
        "/write",
        _noop,
        methods=["POST"],
        openapi_extra=audited(AuditAction.ACCESS_GRANT),
    )

    assert {route.path for route in router.routes} == {
        "/api/admin/read",
        "/api/admin/write",
    }


# --- append-only (Postgres) -----------------------------------------------------------


def test_postgres_refuses_to_update_an_entry(db_session, postgres):
    user = _user(db_session)
    entry = record(db_session, AuditAction.ACCESS_GRANT, actor=user, target_id=1)
    db_session.commit()

    with pytest.raises(DBAPIError, match="append-only"):
        db_session.execute(
            text("UPDATE admin_audit_log SET action = 'x' WHERE id = :id"),
            {"id": entry.id},
        )
    db_session.rollback()


def test_postgres_refuses_to_delete_a_recent_entry(db_session, postgres):
    user = _user(db_session)
    entry = record(db_session, AuditAction.ACCESS_GRANT, actor=user, target_id=1)
    db_session.commit()

    with pytest.raises(DBAPIError, match="append-only"):
        db_session.execute(
            text("DELETE FROM admin_audit_log WHERE id = :id"), {"id": entry.id}
        )
    db_session.rollback()


def test_postgres_refuses_to_truncate_the_log(db_session, postgres):
    record(db_session, AuditAction.ACCESS_GRANT, actor="cli:debian")
    db_session.commit()

    with pytest.raises(DBAPIError, match="append-only"):
        db_session.execute(text("TRUNCATE admin_audit_log"))
    db_session.rollback()


def test_the_purge_flag_does_not_lift_the_ban_on_updates(db_session, postgres):
    _insert_entry(db_session, age_days=RETENTION_DAYS + 5)
    db_session.commit()

    with pytest.raises(DBAPIError, match="append-only"):
        db_session.execute(text("SET LOCAL app.audit_purge = 'on'"))
        db_session.execute(text("UPDATE admin_audit_log SET action = 'x'"))
    db_session.rollback()


def test_the_purge_flag_does_not_lift_the_ban_on_truncate(db_session, postgres):
    _insert_entry(db_session, age_days=RETENTION_DAYS + 5)
    db_session.commit()

    with pytest.raises(DBAPIError, match="append-only"):
        db_session.execute(text("SET LOCAL app.audit_purge = 'on'"))
        db_session.execute(text("TRUNCATE admin_audit_log"))
    db_session.rollback()


def test_even_with_the_flag_a_recent_entry_cannot_be_deleted(db_session, postgres):
    """Whoever can run SQL as the application can set the flag, but not erase what
    happened lately."""
    record(db_session, AuditAction.ACCESS_GRANT, actor="cli:debian")
    _insert_entry(db_session, age_days=300)
    db_session.commit()

    with pytest.raises(DBAPIError, match="append-only"):
        db_session.execute(text("SET LOCAL app.audit_purge = 'on'"))
        db_session.execute(text("DELETE FROM admin_audit_log"))
    db_session.rollback()
    assert len(_entries(db_session)) == 2


def test_the_flag_lasts_one_transaction_only(db_session, postgres):
    _insert_entry(db_session, age_days=RETENTION_DAYS + 5)
    db_session.commit()
    db_session.execute(text("SET LOCAL app.audit_purge = 'on'"))
    db_session.commit()

    with pytest.raises(DBAPIError, match="append-only"):
        db_session.execute(text("DELETE FROM admin_audit_log"))
    db_session.rollback()


def test_the_trigger_floor_matches_the_minimum_retention(postgres):
    assert f"interval '{MIN_RETENTION_DAYS} days'" in _load_migration().FUNCTION


# --- the purge ----------------------------------------------------------------------


def test_the_purge_deletes_only_the_entries_past_the_retention(
    db_session, append_only_log
):
    old = _insert_entry(db_session, age_days=RETENTION_DAYS + 1)
    inside = _insert_entry(db_session, age_days=RETENTION_DAYS - 30)
    recent = record(db_session, AuditAction.ACCESS_GRANT, actor="cli:debian").id
    db_session.commit()

    assert purge_old_entries(db_session) == 1

    assert {entry.id for entry in _entries(db_session)} == {inside, recent}
    assert old not in {entry.id for entry in _entries(db_session)}


def test_the_purge_works_with_the_trigger_in_place(db_session, postgres):
    _insert_entry(db_session, age_days=RETENTION_DAYS + 1)
    db_session.commit()

    assert purge_old_entries(db_session) == 1
    assert _entries(db_session) == []


def test_the_purge_cannot_be_asked_to_reach_recent_entries(db_session, postgres):
    """A retention under the trigger's floor is refused in code, and the trigger
    would refuse the delete anyway."""
    record(db_session, AuditAction.ACCESS_GRANT, actor="cli:debian")
    db_session.commit()

    with pytest.raises(ValueError):
        purge_old_entries(db_session, retention_days=30)
    assert len(_entries(db_session)) == 1


def test_the_purge_keeps_what_is_inside_the_retention(db_session):
    record(db_session, AuditAction.ACCESS_GRANT, actor="cli:debian")
    db_session.commit()

    assert purge_old_entries(db_session) == 0
    assert len(_entries(db_session)) == 1


# --- integrity of an entry -----------------------------------------------------------


def test_the_label_and_the_user_must_agree(db_session):
    user = _user(db_session)
    statement = text(
        "INSERT INTO admin_audit_log (actor_user_id, actor_label, action, detail) "
        "VALUES (:uid, :label, 'access.grant', '{}')"
    )

    for uid, label in [
        (user.id, "cli:debian"),  # a user entry labelled as the command line
        (None, f"user:{user.id}"),  # a command line entry labelled as a user
        (None, "alguém"),  # no recognised label
        (user.id, "user-not-a-label"),
    ]:
        with pytest.raises(Exception):  # noqa: B017 - IntegrityError on both engines
            db_session.execute(statement, {"uid": uid, "label": label})
        db_session.rollback()


def test_an_unsaved_user_cannot_be_the_actor(db_session):
    unsaved = User(name="Novo", email="novo@example.com", password_hash="x")

    with pytest.raises(ValueError):
        record(db_session, AuditAction.ACCESS_GRANT, actor=unsaved)


def test_a_sensitive_read_refuses_to_commit_other_pending_changes(db_session):
    user = _user(db_session)
    db_session.add(User(name="Outro", email="outro@example.com", password_hash="x"))

    with pytest.raises(RuntimeError):
        record_sensitive_read(
            db_session, actor=user, target_type="user", target_id=1, fields=["nif"]
        )
    db_session.rollback()
    assert _entries(db_session) == []


def test_the_time_is_when_the_entry_is_written(db_session):
    before = datetime.now(UTC)
    record(db_session, AuditAction.ACCESS_GRANT, actor="cli:debian")
    db_session.commit()

    (entry,) = _entries(db_session)
    at = entry.at if entry.at.tzinfo else entry.at.replace(tzinfo=UTC)
    assert (
        before - timedelta(seconds=1) <= at <= datetime.now(UTC) + timedelta(seconds=1)
    )
