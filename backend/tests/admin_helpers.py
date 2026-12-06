"""Accounts with access to the admin area, made straight in the database."""

from contextlib import contextmanager

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import settings
from app.core.security import hash_password
from app.domains.admin.models import StaffAccess
from app.domains.admin.permissions import Department
from app.domains.users.models import User
from app.main import app
from tests.helpers import LOGIN_URL

PASSWORD = "Password123!"


def make_user(
    db_session,
    email: str,
    *,
    name: str = "Pessoa Teste",
    verified: bool = True,
    active: bool = True,
) -> User:
    user = User(
        name=name,
        email=email,
        password_hash=hash_password(PASSWORD),
        is_verified=verified,
        is_active=active,
    )
    db_session.add(user)
    db_session.commit()
    return user


def give(db_session, user: User, *departments: Department) -> list[StaffAccess]:
    rows = [StaffAccess(user_id=user.id, department=item) for item in departments]
    db_session.add_all(rows)
    db_session.commit()
    return rows


def make_staff(
    db_session, email: str, *departments: Department, name: str = "Chefe Teste"
) -> User:
    user = make_user(db_session, email, name=name)
    give(db_session, user, *departments)
    return user


# What the site's own pages send with every write to the admin area.
ADMIN_HEADERS = {"Origin": settings.FRONTEND_URL, "X-Admin-Request": "1"}
REAUTH_URL = "/api/admin/reauth"
ENTRY_URL = "/api/admin/session"


def site_login(client, email: str, *, remember_me: bool = False) -> None:
    """An ordinary sign-in to the site (no admin entry): sends the admin headers from
    now on, like the site's pages do."""
    response = client.post(
        LOGIN_URL,
        json={"email": email, "password": PASSWORD, "remember_me": remember_me},
    )
    assert response.status_code == 200, response.text
    client.headers.update(ADMIN_HEADERS)


def login(client, email: str) -> None:
    """Sign in and go through the admin entry (the password again), so the client holds
    an admin session. Use ``site_login`` for the ordinary login alone."""
    site_login(client, email)
    response = client.post(ENTRY_URL, json={"password": PASSWORD})
    assert response.status_code == 200, response.text


def unconfirm(db_session) -> None:
    """Make the sessions look as if the password was typed long ago (the entry counts
    as typing it, so a test about "not yet confirmed" starts here)."""
    from app.domains.admin.models import AdminReauth

    db_session.query(AdminReauth).delete()
    db_session.commit()


def confirm_password(client, password: str = PASSWORD) -> None:
    """Type the password again (what unlocks the sensitive actions for 5 minutes)."""
    response = client.post(REAUTH_URL, json={"password": password})
    assert response.status_code == 200, response.text


@contextmanager
def another_client():
    """A second browser (its own cookies) on the same app and test database."""
    with TestClient(app, base_url="https://testserver") as client:
        yield client


def active_rows(db_session, user: User) -> list[StaffAccess]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(StaffAccess).where(
                StaffAccess.user_id == user.id, StaffAccess.revoked_at.is_(None)
            )
        )
    )
