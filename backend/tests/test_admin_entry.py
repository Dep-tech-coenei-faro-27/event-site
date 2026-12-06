"""The way into the panel: a signed-in site account, the password again, and a token
marked for the admin area. Includes what happens to a forged or edited token."""

import base64
import json
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi import status
from sqlalchemy import select

from app.core.config import settings
from app.core.security import ACCESS_COOKIE_NAME
from app.domains.admin.audit import AuditAction
from app.domains.admin.models import AdminAuditLog, AdminReauth, StaffAccess
from app.domains.admin.permissions import Department
from tests.admin_helpers import (
    ADMIN_HEADERS,
    ENTRY_URL,
    PASSWORD,
    another_client,
    login,
    make_staff,
    make_user,
    site_login,
)
from tests.helpers import ME_URL

ME = "/api/admin/me"
WRONG = "Errada-12345!"


def claims_of(client) -> dict:
    token = client.cookies.get(ACCESS_COOKIE_NAME)
    return jwt.decode(token, options={"verify_signature": False})


def audit(db_session, action: AuditAction) -> list[AdminAuditLog]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AdminAuditLog).where(AdminAuditLog.action == action.value)
        )
    )


@pytest.fixture
def chief(db_session):
    return make_staff(db_session, "chefe@example.com", Department.TECH, name="Chefe")


# --- the status the entry page reads -----------------------------------------------


def test_the_status_needs_a_site_session(auth_client):
    response = auth_client.get(ENTRY_URL)
    assert response.status_code == status.HTTP_401_UNAUTHORIZED


def test_an_account_without_a_department_is_not_eligible(auth_client, db_session):
    make_user(db_session, "normal@example.com")
    site_login(auth_client, "normal@example.com")
    assert auth_client.get(ENTRY_URL).json() == {"eligible": False, "active": False}


def test_a_department_makes_the_account_eligible_but_not_yet_active(auth_client, chief):
    site_login(auth_client, "chefe@example.com")
    assert auth_client.get(ENTRY_URL).json() == {"eligible": True, "active": False}


def test_after_the_entry_the_session_is_active(auth_client, chief):
    login(auth_client, "chefe@example.com")
    assert auth_client.get(ENTRY_URL).json() == {"eligible": True, "active": True}


def test_the_status_says_inactive_when_the_admin_session_is_too_old(auth_client, chief):
    login(auth_client, "chefe@example.com")
    claims = claims_of(auth_client)
    claims["iat"] = int((datetime.now(UTC) - timedelta(hours=9)).timestamp())
    auth_client.cookies.set(
        ACCESS_COOKIE_NAME,
        jwt.encode(claims, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM),
        domain="testserver.local",
        path="/",
    )
    # Still a valid site session, so the entry page can still be asked.
    assert auth_client.get(ENTRY_URL).json() == {"eligible": True, "active": False}


# --- entering ----------------------------------------------------------------------


def test_entering_issues_an_admin_token_for_eight_hours(auth_client, db_session, chief):
    site_login(auth_client, "chefe@example.com")
    before = claims_of(auth_client)
    assert "adm" not in before

    response = auth_client.post(ENTRY_URL, json={"password": PASSWORD})

    assert response.status_code == status.HTTP_200_OK
    body = response.json()
    assert body["departments"] == ["tech"]
    after = claims_of(auth_client)
    assert after["adm"] is True
    assert after["jti"] != before["jti"]
    assert after["exp"] - after["iat"] == 8 * 3600
    assert datetime.fromisoformat(body["expires_at"]).timestamp() == after["exp"]
    assert auth_client.get(ME).status_code == status.HTTP_200_OK
    # It is still a valid site session.
    assert auth_client.get(ME_URL).status_code == status.HTTP_200_OK


def test_entering_counts_as_typing_the_password(auth_client, db_session, chief):
    login(auth_client, "chefe@example.com")
    db_session.expire_all()
    assert db_session.get(AdminReauth, claims_of(auth_client)["jti"]) is not None
    assert auth_client.get(ME).json()["password_confirmed_until"] is not None


def test_entering_is_logged(auth_client, db_session, chief):
    login(auth_client, "chefe@example.com")
    (entry,) = audit(db_session, AuditAction.SESSION_LOGIN)
    assert entry.actor_user_id == chief.id
    assert entry.detail == {}


def test_entering_revokes_the_token_it_replaces(auth_client, chief):
    site_login(auth_client, "chefe@example.com")
    old = auth_client.cookies.get(ACCESS_COOKIE_NAME)
    auth_client.post(ENTRY_URL, json={"password": PASSWORD})

    with another_client() as copy:
        copy.cookies.set(ACCESS_COOKIE_NAME, old, domain="testserver.local", path="/")
        assert copy.get(ME_URL).status_code == status.HTTP_401_UNAUTHORIZED


def test_a_wrong_password_is_refused_and_logged_and_changes_nothing(
    auth_client, db_session, chief
):
    site_login(auth_client, "chefe@example.com")
    before = auth_client.cookies.get(ACCESS_COOKIE_NAME)

    response = auth_client.post(ENTRY_URL, json={"password": WRONG})

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "password_incorrect"
    assert auth_client.cookies.get(ACCESS_COOKIE_NAME) == before
    assert auth_client.get(ME).status_code == status.HTTP_401_UNAUTHORIZED
    assert auth_client.get(ME_URL).status_code == status.HTTP_200_OK  # site session ok
    (entry,) = audit(db_session, AuditAction.SESSION_LOGIN_FAILED)
    assert entry.actor_user_id == chief.id
    assert WRONG not in json.dumps(entry.detail)


def test_the_right_password_without_a_department_is_denied_and_logged(
    auth_client, db_session
):
    user = make_user(db_session, "normal@example.com")
    site_login(auth_client, "normal@example.com")

    response = auth_client.post(ENTRY_URL, json={"password": PASSWORD})

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "admin_required"
    (entry,) = audit(db_session, AuditAction.SESSION_LOGIN_DENIED)
    assert entry.actor_user_id == user.id
    assert "adm" not in claims_of(auth_client)


def test_the_password_is_checked_before_the_department(auth_client, db_session):
    """A stolen site cookie, without the password, learns nothing about whether the
    account has access: a wrong password gets the same answer for everyone."""
    make_user(db_session, "normal@example.com")
    make_staff(db_session, "chefe@example.com", Department.TECH)
    answers = []
    for email in ("normal@example.com", "chefe@example.com"):
        with another_client() as client:
            site_login(client, email)
            response = client.post(ENTRY_URL, json={"password": WRONG})
            answers.append((response.status_code, response.json()["detail"]["code"]))
    assert answers[0] == answers[1] == (403, "password_incorrect")


def test_five_wrong_passwords_lock_the_entry_for_the_account(
    auth_client, db_session, chief
):
    site_login(auth_client, "chefe@example.com")
    for _ in range(5):
        response = auth_client.post(ENTRY_URL, json={"password": WRONG})
        assert response.status_code == status.HTTP_403_FORBIDDEN

    response = auth_client.post(ENTRY_URL, json={"password": PASSWORD})

    assert response.status_code == status.HTTP_429_TOO_MANY_REQUESTS
    assert "Retry-After" in response.headers
    assert "adm" not in claims_of(auth_client)
    assert len(audit(db_session, AuditAction.SESSION_LOGIN_FAILED)) == 5


@pytest.mark.parametrize(
    "body", [{}, {"password": ""}, {"password": "x" * 129}, {"password": 1}, {"p": "x"}]
)
def test_a_badly_formed_entry_is_a_422(auth_client, chief, body):
    site_login(auth_client, "chefe@example.com")
    response = auth_client.post(ENTRY_URL, json=body)
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_the_entry_needs_the_site_headers(auth_client, chief):
    site_login(auth_client, "chefe@example.com")
    for header in ADMIN_HEADERS:
        auth_client.headers.pop(header, None)
    response = auth_client.post(ENTRY_URL, json={"password": PASSWORD})
    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "origin_not_allowed"


def test_the_entry_needs_a_session_first(auth_client):
    response = auth_client.post(
        ENTRY_URL, json={"password": PASSWORD}, headers=ADMIN_HEADERS
    )
    assert response.status_code == status.HTTP_401_UNAUTHORIZED


def test_an_unverified_account_cannot_enter(auth_client, db_session):
    user = make_staff(db_session, "chefe@example.com", Department.TECH)
    site_login(auth_client, "chefe@example.com")
    user.is_verified = False
    db_session.commit()
    response = auth_client.post(ENTRY_URL, json={"password": PASSWORD})
    assert response.status_code == status.HTTP_403_FORBIDDEN


def test_a_deactivated_account_cannot_enter(auth_client, db_session, chief):
    site_login(auth_client, "chefe@example.com")
    chief.is_active = False
    db_session.commit()
    response = auth_client.post(ENTRY_URL, json={"password": PASSWORD})
    assert response.status_code == status.HTTP_401_UNAUTHORIZED


def test_changing_the_password_ends_the_admin_session(auth_client, chief):
    login(auth_client, "chefe@example.com")
    assert auth_client.get(ME).status_code == status.HTTP_200_OK

    response = auth_client.put(
        "/api/auth/password",
        json={"current_password": PASSWORD, "new_password": "Outra-Palavra-98765!"},
    )

    assert response.status_code == status.HTTP_200_OK
    assert "adm" not in claims_of(auth_client)
    again = auth_client.get(ME)
    assert again.status_code == status.HTTP_401_UNAUTHORIZED
    assert again.json()["detail"]["code"] == "admin_login_required"


def test_the_admin_responses_are_never_cached(auth_client, chief):
    login(auth_client, "chefe@example.com")
    for path in (ME, "/api/admin/access", ENTRY_URL):
        assert auth_client.get(path).headers["Cache-Control"] == "no-store", path
    assert (
        auth_client.post(ENTRY_URL, json={"password": PASSWORD}).headers[
            "Cache-Control"
        ]
        == "no-store"
    )


# --- a token edited or forged by hand ----------------------------------------------


def _b64(data: dict) -> str:
    raw = json.dumps(data, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _set_cookie(client, token: str) -> None:
    client.cookies.set(ACCESS_COOKIE_NAME, token, domain="testserver.local", path="/")


def test_adding_the_admin_marker_to_an_ordinary_token_breaks_the_signature(
    auth_client, chief
):
    """The marker is only trusted if the server signed it; edit the payload and the
    token is refused outright, before any department is looked at."""
    site_login(auth_client, "chefe@example.com")
    header, payload, signature = auth_client.cookies.get(ACCESS_COOKIE_NAME).split(".")
    claims = claims_of(auth_client)
    claims["adm"] = True
    _set_cookie(auth_client, f"{header}.{_b64(claims)}.{signature}")

    response = auth_client.get(ME)

    assert response.status_code == status.HTTP_401_UNAUTHORIZED
    assert response.json()["detail"] == "Invalid token."
    assert auth_client.get(ME_URL).status_code == status.HTTP_401_UNAUTHORIZED


def test_a_token_signed_with_another_key_is_refused(auth_client, chief):
    site_login(auth_client, "chefe@example.com")
    claims = claims_of(auth_client)
    claims["adm"] = True
    forged = jwt.encode(
        claims, "not-the-real-secret-0123456789abcdef!", algorithm="HS256"
    )
    _set_cookie(auth_client, forged)

    assert auth_client.get(ME).status_code == status.HTTP_401_UNAUTHORIZED
    assert auth_client.get(ME_URL).status_code == status.HTTP_401_UNAUTHORIZED


def test_an_unsigned_token_is_refused(auth_client, chief):
    site_login(auth_client, "chefe@example.com")
    claims = claims_of(auth_client)
    claims["adm"] = True
    header = _b64({"alg": "none", "typ": "JWT"})
    _set_cookie(auth_client, f"{header}.{_b64(claims)}.")

    assert auth_client.get(ME).status_code == status.HTTP_401_UNAUTHORIZED


def test_a_token_claiming_to_be_somebody_else_is_refused(
    auth_client, db_session, chief
):
    other = make_user(db_session, "outro@example.com")
    site_login(auth_client, "outro@example.com")
    header, _payload, signature = auth_client.cookies.get(ACCESS_COOKIE_NAME).split(".")
    claims = claims_of(auth_client)
    claims["sub"] = str(chief.id)
    claims["adm"] = True
    _set_cookie(auth_client, f"{header}.{_b64(claims)}.{signature}")

    assert other.id != chief.id
    assert auth_client.get(ME).status_code == status.HTTP_401_UNAUTHORIZED


def test_the_marker_decides_nothing_by_itself(auth_client, db_session):
    """Even a token the server really signed with the marker opens nothing once the
    department is gone: the right to enter is read from the database every time."""
    user = make_staff(db_session, "chefe@example.com", Department.TECH)
    login(auth_client, "chefe@example.com")
    assert auth_client.get(ME).status_code == status.HTTP_200_OK
    row = db_session.scalar(select(StaffAccess).where(StaffAccess.user_id == user.id))
    row.revoked_at = row.granted_at
    db_session.commit()

    response = auth_client.get(ME)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert "adm" in claims_of(
        auth_client
    )  # the token still says it, the server ignores
