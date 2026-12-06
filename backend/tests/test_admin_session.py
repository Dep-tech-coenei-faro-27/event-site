"""The admin session: its age, the password asked again and the headers of a write."""

import re
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi import status
from sqlalchemy import select

from app.core.config import settings
from app.core.security import ACCESS_COOKIE_NAME
from app.domains.admin import reauth
from app.domains.admin.audit import AuditAction, iter_routes
from app.domains.admin.dependencies import (
    ADMIN_REQUEST_HEADER,
    routes_without_write_guard,
)
from app.domains.admin.models import AdminAuditLog, AdminReauth, StaffAccess
from app.domains.admin.permissions import Department
from app.main import app
from tests.admin_helpers import (
    ADMIN_HEADERS,
    ENTRY_URL,
    PASSWORD,
    REAUTH_URL,
    another_client,
    confirm_password,
    login,
    make_staff,
    make_user,
    site_login,
    unconfirm,
)
from tests.helpers import LOGIN_URL, ME_URL

ADMIN_ME = "/api/admin/me"
ACCESS_URL = "/api/admin/access"
LOGOUT_URL = "/api/auth/logout"


def reissue(client, **changes) -> None:
    """Put a copy of the session token in the cookie jar with other claims: what a
    token issued earlier (or an old one) looks like, signed with the real key."""
    token = client.cookies.get(ACCESS_COOKIE_NAME)
    claims = jwt.decode(token, options={"verify_signature": False})
    claims.update(changes)
    claims = {key: value for key, value in claims.items() if value is not None}
    client.cookies.set(
        ACCESS_COOKIE_NAME,
        jwt.encode(claims, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM),
        domain="testserver.local",
        path="/",
    )


def issued_ago(**delta) -> dict:
    return {"iat": int((datetime.now(UTC) - timedelta(**delta)).timestamp())}


def jti_of(client) -> str:
    token = client.cookies.get(ACCESS_COOKIE_NAME)
    return jwt.decode(token, options={"verify_signature": False})["jti"]


def audit(db_session, action: AuditAction) -> list[AdminAuditLog]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AdminAuditLog).where(AdminAuditLog.action == action.value)
        )
    )


def age_the_confirmation(db_session, age: timedelta) -> None:
    (row,) = db_session.scalars(select(AdminReauth)).all()
    row.at = datetime.now(UTC) - age
    db_session.commit()


def stamps(db_session) -> list[AdminReauth]:
    db_session.expire_all()
    return list(db_session.scalars(select(AdminReauth)))


@pytest.fixture
def chief(db_session):
    return make_staff(db_session, "chefe@example.com", Department.TECH, name="Chefe")


# --- the age of the session --------------------------------------------------------


def test_a_session_just_issued_opens_the_panel(auth_client, chief):
    login(auth_client, "chefe@example.com")
    assert auth_client.get(ADMIN_ME).status_code == status.HTTP_200_OK


@pytest.mark.parametrize(
    ("age", "expected"),
    [
        (timedelta(minutes=1), 200),
        (timedelta(hours=7, minutes=59), 200),
        (timedelta(hours=8, minutes=1), 401),
        (timedelta(hours=9), 401),
        (timedelta(days=6), 401),
    ],
)
def test_the_panel_trusts_a_token_for_eight_hours_only(
    auth_client, chief, age, expected
):
    login(auth_client, "chefe@example.com")
    reissue(auth_client, **issued_ago(seconds=age.total_seconds()))

    response = auth_client.get(ADMIN_ME)

    assert response.status_code == expected
    if expected == 401:
        assert response.json()["detail"]["code"] == "admin_session_expired"


def test_a_token_without_iat_is_not_trusted_by_the_panel(auth_client, chief):
    login(auth_client, "chefe@example.com")
    reissue(auth_client, iat=None)

    response = auth_client.get(ADMIN_ME)

    assert response.status_code == status.HTTP_401_UNAUTHORIZED
    assert response.json()["detail"]["code"] == "admin_session_expired"


def test_a_token_from_the_future_is_refused(auth_client, chief):
    login(auth_client, "chefe@example.com")
    reissue(auth_client, iat=int((datetime.now(UTC) + timedelta(hours=1)).timestamp()))
    assert auth_client.get(ADMIN_ME).status_code == status.HTTP_401_UNAUTHORIZED


def test_the_rest_of_the_site_keeps_working_with_the_old_token(auth_client, chief):
    """Only the admin area is strict: a "remember me" session lasts a week elsewhere."""
    login(auth_client, "chefe@example.com")
    reissue(auth_client, **issued_ago(hours=9))

    assert auth_client.get(ME_URL).status_code == status.HTTP_200_OK
    assert auth_client.get(ADMIN_ME).status_code == status.HTTP_401_UNAUTHORIZED


def test_a_remember_me_session_is_still_cut_at_eight_hours_in_the_panel(
    auth_client, chief
):
    response = auth_client.post(
        LOGIN_URL,
        json={"email": "chefe@example.com", "password": PASSWORD, "remember_me": True},
    )
    assert response.status_code == 200
    reissue(auth_client, **issued_ago(hours=20))
    assert auth_client.get(ME_URL).status_code == status.HTTP_200_OK
    assert auth_client.get(ADMIN_ME).status_code == status.HTTP_401_UNAUTHORIZED


def test_signing_in_again_gives_a_new_admin_session(auth_client, chief):
    login(auth_client, "chefe@example.com")
    reissue(auth_client, **issued_ago(hours=9))
    assert auth_client.get(ADMIN_ME).status_code == status.HTTP_401_UNAUTHORIZED

    login(auth_client, "chefe@example.com")

    assert auth_client.get(ADMIN_ME).status_code == status.HTTP_200_OK


def test_an_ordinary_login_never_opens_the_panel_however_fresh(auth_client, chief):
    """The panel is entered on its own page (password again): a normal login, even a
    "remember me" one issued a second ago, is refused with a code the page knows."""
    for remember in (False, True):
        site_login(auth_client, "chefe@example.com", remember_me=remember)

        response = auth_client.get(ADMIN_ME)

        assert response.status_code == status.HTTP_401_UNAUTHORIZED
        assert response.json()["detail"]["code"] == "admin_login_required"


@pytest.mark.parametrize(
    "iat", [None, True, False, "1700000000", [], float("nan"), 1e30]
)
def test_only_a_real_timestamp_counts_as_fresh(iat):
    assert reauth.session_is_fresh({"iat": iat}) is False


def test_the_age_limits_are_exact():
    now = datetime(2027, 1, 1, 12, tzinfo=UTC)
    at = lambda delta: {"iat": (now - delta).timestamp()}  # noqa: E731
    assert reauth.session_is_fresh(at(timedelta(hours=8)), now)
    assert not reauth.session_is_fresh(at(timedelta(hours=8, seconds=1)), now)
    assert reauth.session_is_fresh(at(-timedelta(minutes=1)), now)  # clock slack
    assert not reauth.session_is_fresh(at(-timedelta(minutes=3)), now)


# --- the password asked again ------------------------------------------------------


def test_a_sensitive_action_asks_for_the_password_first(auth_client, db_session, chief):
    login(auth_client, "chefe@example.com")
    unconfirm(db_session)  # entering counts as typing it; let the five minutes pass
    person = make_user(db_session, "maria@example.com")

    response = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    assert (
        db_session.scalars(
            select(StaffAccess).where(StaffAccess.user_id == person.id)
        ).all()
        == []
    )


def test_with_the_password_typed_the_action_goes_through(
    auth_client, db_session, chief
):
    login(auth_client, "chefe@example.com")
    person = make_user(db_session, "maria@example.com")
    confirm_password(auth_client)

    response = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert response.status_code == status.HTTP_201_CREATED


def test_the_confirmation_lasts_five_minutes(auth_client, db_session, chief):
    login(auth_client, "chefe@example.com")
    person = make_user(db_session, "maria@example.com")
    confirm_password(auth_client)
    body = {"user_id": person.id, "department": "mesa"}

    age_the_confirmation(db_session, timedelta(minutes=4, seconds=50))
    assert auth_client.post(ACCESS_URL, json=body).status_code == 201

    age_the_confirmation(db_session, timedelta(minutes=5, seconds=10))
    other = make_user(db_session, "joana@example.com")
    response = auth_client.post(
        ACCESS_URL, json={"user_id": other.id, "department": "mesa"}
    )
    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"


def test_the_confirmation_belongs_to_one_session(auth_client, db_session, chief):
    login(auth_client, "chefe@example.com")
    person = make_user(db_session, "maria@example.com")
    first = jti_of(auth_client)

    with another_client() as second:
        login(second, "chefe@example.com")  # same account, another session
        # Only the second session's confirmation runs out.
        db_session.expire_all()
        row = db_session.get(AdminReauth, jti_of(second))
        row.at = datetime.now(UTC) - timedelta(minutes=10)
        db_session.commit()
        response = second.post(
            ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
        )
        assert second.get(ADMIN_ME).json()["password_confirmed_until"] is None

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    # The first session still has its own.
    assert db_session.get(AdminReauth, first) is not None
    assert auth_client.get(ADMIN_ME).json()["password_confirmed_until"] is not None


def test_a_confirmation_row_of_another_account_does_not_count(db_session, chief):
    other = make_user(db_session, "outro@example.com")
    db_session.add(AdminReauth(jti="abc", user_id=other.id, at=datetime.now(UTC)))
    db_session.commit()
    assert reauth.confirmed_until(db_session, jti="abc", user_id=chief.id) is None
    assert reauth.confirmed_until(db_session, jti="abc", user_id=other.id) is not None


def test_a_confirmation_dated_in_the_future_does_not_count(db_session, chief):
    db_session.add(
        AdminReauth(
            jti="abc", user_id=chief.id, at=datetime.now(UTC) + timedelta(hours=1)
        )
    )
    db_session.commit()
    assert reauth.confirmed_until(db_session, jti="abc", user_id=chief.id) is None


def test_me_says_until_when_the_password_counts(auth_client, db_session, chief):
    login(auth_client, "chefe@example.com")
    # Entering the panel counted as typing the password.
    assert auth_client.get(ADMIN_ME).json()["password_confirmed_until"] is not None
    unconfirm(db_session)
    assert auth_client.get(ADMIN_ME).json()["password_confirmed_until"] is None

    response = auth_client.post(REAUTH_URL, json={"password": PASSWORD})

    body = response.json()
    assert body["valid_for_seconds"] == 300
    shown = auth_client.get(ADMIN_ME).json()["password_confirmed_until"]
    assert shown is not None
    assert datetime.fromisoformat(shown) == datetime.fromisoformat(body["valid_until"])
    assert datetime.fromisoformat(shown) > datetime.now(UTC)


def test_a_wrong_password_is_refused_and_logged_without_the_password(
    auth_client, db_session, chief
):
    login(auth_client, "chefe@example.com")

    response = auth_client.post(REAUTH_URL, json={"password": "Errada-12345!"})

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "password_incorrect"
    assert len(stamps(db_session)) == 1  # the one the entry made, nothing new
    (entry,) = audit(db_session, AuditAction.REAUTH_FAILED)
    assert entry.actor_user_id == chief.id
    assert entry.detail == {}
    assert "Errada" not in str(entry.detail)


def test_five_attempts_in_fifteen_minutes_and_then_nothing_works(
    auth_client, db_session, chief
):
    login(auth_client, "chefe@example.com")
    for _ in range(5):
        response = auth_client.post(REAUTH_URL, json={"password": "Errada-12345!"})
        assert response.status_code == status.HTTP_403_FORBIDDEN

    # The right password does not help now: an attacker with the cookie cannot keep
    # guessing, and the owner waits.
    response = auth_client.post(REAUTH_URL, json={"password": PASSWORD})

    assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS
    assert "Retry-After" in response.headers
    assert len(stamps(db_session)) == 1  # the entry's; the attempts added none
    assert len(audit(db_session, AuditAction.REAUTH_FAILED)) == 5


def test_the_limit_is_per_account(auth_client, db_session, chief):
    make_staff(db_session, "outro@example.com", Department.PRESIDENTE)
    login(auth_client, "chefe@example.com")
    for _ in range(6):
        auth_client.post(REAUTH_URL, json={"password": "Errada-12345!"})

    with another_client() as other:
        login(other, "outro@example.com")
        assert other.post(REAUTH_URL, json={"password": PASSWORD}).status_code == 200


@pytest.mark.parametrize(
    "body",
    [{}, {"password": ""}, {"password": "x" * 129}, {"password": 1}, {"pass": "x"}],
)
def test_a_badly_formed_request_is_a_422_and_costs_nothing(
    auth_client, db_session, chief, body
):
    login(auth_client, "chefe@example.com")
    response = auth_client.post(REAUTH_URL, json=body)
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert audit(db_session, AuditAction.REAUTH_FAILED) == []


def test_only_someone_in_the_panel_can_ask(auth_client, db_session):
    assert auth_client.post(REAUTH_URL, json={"password": "x"}).status_code in {
        401,
        403,
    }
    make_user(db_session, "normal@example.com")
    site_login(auth_client, "normal@example.com")
    response = auth_client.post(REAUTH_URL, json={"password": PASSWORD})
    assert response.status_code == status.HTTP_401_UNAUTHORIZED
    assert response.json()["detail"]["code"] == "admin_login_required"
    assert stamps(db_session) == []


def test_asking_again_renews_the_same_row(auth_client, db_session, chief):
    login(auth_client, "chefe@example.com")
    confirm_password(auth_client)
    confirm_password(auth_client)
    assert len(stamps(db_session)) == 1


def test_logout_deletes_the_confirmation(auth_client, db_session, chief):
    login(auth_client, "chefe@example.com")
    confirm_password(auth_client)
    assert len(stamps(db_session)) == 1

    assert auth_client.post(LOGOUT_URL).status_code == 200

    assert stamps(db_session) == []


def test_entering_again_replaces_the_session_and_its_confirmation(
    auth_client, db_session, chief
):
    login(auth_client, "chefe@example.com")
    old_cookie = auth_client.cookies.get(ACCESS_COOKIE_NAME)
    old_jti = jti_of(auth_client)

    auth_client.post(ENTRY_URL, json={"password": PASSWORD})

    assert jti_of(auth_client) != old_jti
    assert [row.jti for row in stamps(db_session)] == [jti_of(auth_client)]
    # A copy of the old cookie is dead.
    with another_client() as copy:
        copy.cookies.set(
            ACCESS_COOKIE_NAME, old_cookie, domain="testserver.local", path="/"
        )
        assert copy.get(ADMIN_ME).status_code == status.HTTP_401_UNAUTHORIZED
        assert copy.get(ME_URL).status_code == status.HTTP_401_UNAUTHORIZED


def test_without_the_permission_nobody_is_asked_for_a_password(auth_client, db_session):
    make_staff(db_session, "mesa@example.com", Department.MESA)
    person = make_user(db_session, "maria@example.com")
    login(auth_client, "mesa@example.com")

    response = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"] == "You do not have permission for this action."


def test_the_cleanup_removes_confirmations_of_sessions_that_never_logged_out(
    db_session, chief
):
    old = datetime.now(UTC) - timedelta(days=2)
    db_session.add_all(
        [
            AdminReauth(jti="old", user_id=chief.id, at=old),
            AdminReauth(jti="new", user_id=chief.id, at=datetime.now(UTC)),
        ]
    )
    db_session.commit()

    assert reauth.purge_old(db_session) == 1

    assert [row.jti for row in stamps(db_session)] == ["new"]


def test_a_sensitive_setting_asks_for_the_password_and_then_works(
    auth_client, db_session, chief, monkeypatch
):
    from app.domains.admin import site_settings
    from app.domains.admin.permissions import Permission

    monkeypatch.setattr(
        site_settings,
        "SETTINGS",
        {
            "locked": site_settings.SettingSpec(
                "locked",
                "bool",
                read=Permission.PRICING_READ,
                write=Permission.PRICING_WRITE,
                label="Fechado",
                default=False,
                sensitive=True,
            )
        },
    )
    login(auth_client, "chefe@example.com")
    unconfirm(db_session)
    url = "/api/admin/settings/locked"

    first = auth_client.put(url, json={"value": True})
    assert first.status_code == status.HTTP_403_FORBIDDEN
    assert first.json()["detail"]["code"] == "reauth_required"

    confirm_password(auth_client)
    second = auth_client.put(url, json={"value": True})
    assert second.status_code == status.HTTP_200_OK
    assert second.json()["value"] is True
    assert auth_client.delete(url).status_code == status.HTTP_200_OK


# --- Origin and the custom header on writes ----------------------------------------


def _write_routes():
    return [
        (method, re.sub(r"\{[^}]+\}", "1", path))
        for path, route in iter_routes(app.routes)
        if path.startswith("/api/admin")
        for method in sorted(getattr(route, "methods", ()))
        if method not in {"GET", "HEAD", "OPTIONS"}
    ]


def test_every_admin_route_runs_the_write_guard():
    assert routes_without_write_guard(app) == []
    assert _write_routes()  # the walk found the writes


def test_the_router_adds_the_guard_to_a_route_that_forgets_it():
    from fastapi import APIRouter, Depends, FastAPI

    from app.domains.admin.dependencies import AdminRouter, require_any_staff

    probe = AdminRouter(prefix="/admin")

    @probe.post("/x", openapi_extra={"x-read-only-post": True})
    def endpoint(staff=Depends(require_any_staff)):
        return {}

    probe_app = FastAPI()
    outer = APIRouter(prefix="/api")
    outer.include_router(probe)
    probe_app.include_router(outer)
    assert routes_without_write_guard(probe_app) == []


@pytest.mark.parametrize(("method", "path"), _write_routes())
def test_a_write_without_the_headers_is_refused_before_anything_else(
    auth_client, db_session, chief, method, path
):
    login(auth_client, "chefe@example.com")
    confirm_password(auth_client)
    for header in ADMIN_HEADERS:
        auth_client.headers.pop(header, None)

    response = auth_client.request(method, path, json={})

    assert response.status_code == status.HTTP_403_FORBIDDEN, (method, path)
    assert response.json()["detail"]["code"] == "origin_not_allowed"


def test_a_write_from_another_origin_is_refused(auth_client, db_session, chief):
    login(auth_client, "chefe@example.com")
    confirm_password(auth_client)
    person = make_user(db_session, "maria@example.com")
    body = {"user_id": person.id, "department": "mesa"}

    for origin in (
        "https://evil.example",
        "null",
        settings.FRONTEND_URL.replace("localhost", "localhost.evil.example"),
        settings.FRONTEND_URL + ".evil.example",
        "",
    ):
        response = auth_client.post(ACCESS_URL, json=body, headers={"Origin": origin})
        assert response.status_code == status.HTTP_403_FORBIDDEN, origin
        assert response.json()["detail"]["code"] == "origin_not_allowed"
    assert (
        db_session.scalars(
            select(StaffAccess).where(StaffAccess.user_id == person.id)
        ).all()
        == []
    )


def test_a_write_without_the_custom_header_is_refused(auth_client, db_session, chief):
    login(auth_client, "chefe@example.com")
    confirm_password(auth_client)
    person = make_user(db_session, "maria@example.com")
    body = {"user_id": person.id, "department": "mesa"}
    auth_client.headers.pop(ADMIN_REQUEST_HEADER)

    for headers in ({}, {ADMIN_REQUEST_HEADER: "0"}, {ADMIN_REQUEST_HEADER: ""}):
        response = auth_client.post(ACCESS_URL, json=body, headers=headers)
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert response.json()["detail"]["code"] == "admin_header_missing"
    assert (
        auth_client.post(
            ACCESS_URL, json=body, headers={ADMIN_REQUEST_HEADER: "1"}
        ).status_code
        == 201
    )


def test_the_known_origins_are_accepted_with_or_without_a_trailing_slash(
    auth_client, db_session, chief
):
    login(auth_client, "chefe@example.com")
    for origin in (
        settings.FRONTEND_URL,
        settings.FRONTEND_URL + "/",
        *settings.CORS_ALLOW_ORIGINS,
    ):
        response = auth_client.post(
            "/api/admin/access/search", json={"q": "abc"}, headers={"Origin": origin}
        )
        assert response.status_code == status.HTTP_200_OK, origin


def test_reads_need_no_headers(auth_client, chief):
    login(auth_client, "chefe@example.com")
    for header in ADMIN_HEADERS:
        auth_client.headers.pop(header, None)
    assert auth_client.get(ADMIN_ME).status_code == status.HTTP_200_OK
    assert auth_client.get(ACCESS_URL).status_code == status.HTTP_200_OK


def test_an_anonymous_write_is_still_a_401(auth_client):
    response = auth_client.post(ACCESS_URL, json={"user_id": 1, "department": "mesa"})
    assert response.status_code == status.HTTP_401_UNAUTHORIZED


def test_the_browser_preflight_of_another_origin_is_not_answered_with_permission(
    auth_client,
):
    """The custom header makes a request from another site need a preflight; our CORS
    list answers only to our own origins."""
    response = auth_client.options(
        ACCESS_URL,
        headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "x-admin-request",
        },
    )
    assert "access-control-allow-origin" not in response.headers


def test_an_origin_added_to_the_configuration_is_accepted(
    auth_client, chief, monkeypatch
):
    """A developer's https server (another port, the laptop's address) is allowed by
    listing it in CORS_ALLOW_ORIGINS, never by a rule in the code."""
    login(auth_client, "chefe@example.com")
    origin = "https://192.168.1.20:5273"
    refused = auth_client.post(
        "/api/admin/access/search", json={"q": "abc"}, headers={"Origin": origin}
    )
    assert refused.status_code == status.HTTP_403_FORBIDDEN

    monkeypatch.setattr(settings, "CORS_ALLOW_ORIGINS", [origin])
    accepted = auth_client.post(
        "/api/admin/access/search", json={"q": "abc"}, headers={"Origin": origin}
    )
    assert accepted.status_code == status.HTTP_200_OK


@pytest.mark.parametrize(
    "origin",
    [
        "http://localhost:5173",
        "http://127.0.0.1:5180",
        "https://localhost:5173",
        "http://localhost:5173.evil.example",
        "http://evil.example/localhost:5173",
        "http://localhost@evil.example",
    ],
)
def test_a_local_origin_is_refused_in_production_or_when_it_only_looks_local(
    auth_client, chief, monkeypatch, origin
):
    login(auth_client, "chefe@example.com")
    monkeypatch.setattr(settings, "ENVIRONMENT", "prod")
    response = auth_client.post(
        "/api/admin/access/search", json={"q": "abc"}, headers={"Origin": origin}
    )
    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "origin_not_allowed"


def test_a_lookalike_origin_is_refused_even_outside_production(
    auth_client, chief, monkeypatch
):
    login(auth_client, "chefe@example.com")
    monkeypatch.setattr(settings, "ENVIRONMENT", "dev")
    for origin in (
        "http://localhost:5173.evil.example",
        "http://localhost@evil.example",
        "http://localhost.evil.example",
        "https://localhost:5173",
    ):
        response = auth_client.post(
            "/api/admin/access/search", json={"q": "abc"}, headers={"Origin": origin}
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN, origin
