"""Who gets into ``/api/admin``: session, verified email, a department, a permission."""

import re

import pytest
from fastapi import APIRouter, Depends, FastAPI, status
from sqlalchemy import select

from app.domains.admin.audit import iter_routes
from app.domains.admin.dependencies import (
    ADMIN_REQUIRED_MESSAGE,
    ENTRY_KEY,
    PERMISSION_REQUIRED_MESSAGE,
    AdminRouter,
    require,
    require_any_staff,
    routes_without_permission,
)
from app.domains.admin.models import StaffAccess
from app.domains.admin.permissions import (
    ANY_STAFF,
    PERMISSIONS,
    Department,
    Permission,
)
from app.domains.admin.router import router as admin_router
from app.domains.users.enums import Role
from app.domains.users.models import User
from app.main import app
from tests.admin_helpers import (
    ADMIN_HEADERS,
    ENTRY_URL,
    PASSWORD,
    confirm_password,
    give,
    login,
    make_staff,
    make_user,
    site_login,
)

ADMIN_ME_URL = "/api/admin/me"


# The settings check their own permission per key (each setting names it), so the
# route itself only asks for a department: ``test_admin_settings.py`` covers them.
# With a key that does not exist, anyone with a department gets the same 404.
PER_KEY_ROUTES = {"/api/admin/settings/1"}
# Routes of one thing by its number: with the permission they answer "not found" (the
# test has no such thing), without it a 403.
PER_ID_ROUTES = {
    "/api/admin/students/proofs/1/file": "not_found",
    "/api/admin/people/1": "not_found",
    "/api/admin/people/1/billing": "not_found",
    "/api/admin/payments/1": "not_found",
}


def _admin_write_routes():
    """The real POST/PUT/PATCH/DELETE routes under /api/admin, each with the permission
    keys it declares."""
    found = []
    for path, route in iter_routes(app.routes):
        if not path.startswith("/api/admin"):
            continue
        for method in sorted(getattr(route, "methods", ())):
            if method not in {"GET", "HEAD", "OPTIONS"}:
                found.append(
                    (method, re.sub(r"\{[^}]+\}", "1", path), _declared(route))
                )
    return found


def _admin_get_routes():
    """The real GET routes under /api/admin, each with the permission it declares."""
    found = []
    for path, route in iter_routes(app.routes):
        if path.startswith("/api/admin") and "GET" in getattr(route, "methods", ()):
            keys = _declared(route)
            found.append((re.sub(r"\{[^}]+\}", "1", path), keys))
    return found


def _declared(route) -> set[str]:
    def walk(dependant):
        for sub in dependant.dependencies:
            key = getattr(sub.call, "permission_key", None)
            if key:
                yield key
            yield from walk(sub)

    return set(walk(route.dependant))


def test_admin_route_requires_a_session(auth_client):
    assert auth_client.get(ADMIN_ME_URL).status_code == status.HTTP_401_UNAUTHORIZED


def test_an_account_without_a_department_cannot_enter(auth_client, db_session):
    make_user(db_session, "normal@example.com")
    site_login(auth_client, "normal@example.com")

    # The panel does not open to an ordinary login ...
    response = auth_client.get(ADMIN_ME_URL)
    assert response.status_code == status.HTTP_401_UNAUTHORIZED
    assert response.json()["detail"]["code"] == "admin_login_required"
    # ... and the entry refuses it, after the password, with a code the page knows.
    entry = auth_client.post(ENTRY_URL, json={"password": PASSWORD})
    assert entry.status_code == status.HTTP_403_FORBIDDEN
    assert entry.json()["detail"]["code"] == "admin_required"
    assert entry.json()["detail"]["message"] == ADMIN_REQUIRED_MESSAGE
    assert auth_client.get(ADMIN_ME_URL).status_code == status.HTTP_401_UNAUTHORIZED


def test_the_old_admin_role_alone_no_longer_opens_the_panel(auth_client, db_session):
    """The door is ``staff_access``. ``users.role`` is kept for the old code during a
    deploy but decides nothing."""
    user = make_user(db_session, "antigo@example.com")
    user.role = Role.ADMIN
    db_session.commit()
    site_login(auth_client, "antigo@example.com")

    entry = auth_client.post(ENTRY_URL, json={"password": PASSWORD})

    assert entry.status_code == status.HTTP_403_FORBIDDEN
    assert auth_client.get(ADMIN_ME_URL).status_code == status.HTTP_401_UNAUTHORIZED


def test_an_unverified_account_with_a_department_gets_403(auth_client, db_session):
    user = make_user(db_session, "porverificar@example.com", verified=False)
    give(db_session, user, Department.TECH)
    # An unverified account cannot sign in at all; the cookie of one that was verified
    # and then lost verification is the case: put it back to unverified after login.
    user.is_verified = True
    db_session.commit()
    login(auth_client, "porverificar@example.com")
    user.is_verified = False
    db_session.commit()

    response = auth_client.get(ADMIN_ME_URL)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert "verify" in response.json()["detail"].lower()


@pytest.mark.parametrize("department", list(Department))
def test_every_department_reads_its_profile_and_permissions(
    auth_client, db_session, department
):
    make_staff(db_session, "chefe@example.com", department)
    login(auth_client, "chefe@example.com")

    response = auth_client.get(ADMIN_ME_URL)

    assert response.status_code == status.HTTP_200_OK
    body = response.json()
    assert body["email"] == "chefe@example.com"
    assert body["departments"] == [department.value]
    assert set(body["permissions"]) == {p.value for p in PERMISSIONS[department]}
    assert "password_hash" not in body


def test_two_departments_give_the_union_of_their_permissions(auth_client, db_session):
    make_staff(
        db_session,
        "dupla@example.com",
        Department.TESOUREIRO,
        Department.MESA,
    )
    login(auth_client, "dupla@example.com")

    body = auth_client.get(ADMIN_ME_URL).json()

    assert body["departments"] == ["mesa", "tesoureiro"]
    assert "payments.refund" in body["permissions"]
    assert "certificates.manage" in body["permissions"]
    assert "access.manage" not in body["permissions"]


def test_access_is_read_from_the_database_on_every_request(auth_client, db_session):
    user = make_staff(db_session, "mudou@example.com", Department.TECH)
    login(auth_client, "mudou@example.com")
    assert auth_client.get(ADMIN_ME_URL).status_code == status.HTTP_200_OK

    # Revoked without signing in again: the same cookie must stop working at once.
    row = db_session.scalar(select(StaffAccess).where(StaffAccess.user_id == user.id))
    row.revoked_at = row.granted_at
    db_session.commit()
    assert auth_client.get(ADMIN_ME_URL).status_code == status.HTTP_403_FORBIDDEN

    # Given again, with the same cookie, it works again.
    give(db_session, user, Department.TECH)
    assert auth_client.get(ADMIN_ME_URL).status_code == status.HTTP_200_OK


def test_a_department_given_while_signed_in_works_at_once(auth_client, db_session):
    user = make_user(db_session, "novo@example.com")
    site_login(auth_client, "novo@example.com")
    assert (
        auth_client.post(ENTRY_URL, json={"password": PASSWORD}).status_code
        == status.HTTP_403_FORBIDDEN
    )

    give(db_session, user, Department.MESA)

    # Same site session, no new login: the entry now lets the person in.
    assert (
        auth_client.post(ENTRY_URL, json={"password": PASSWORD}).status_code
        == status.HTTP_200_OK
    )
    assert auth_client.get(ADMIN_ME_URL).status_code == status.HTTP_200_OK


def test_an_inactive_account_is_refused(auth_client, db_session):
    user = make_staff(db_session, "inativo@example.com", Department.TECH)
    login(auth_client, "inativo@example.com")
    user.is_active = False
    db_session.commit()

    assert auth_client.get(ADMIN_ME_URL).status_code == status.HTTP_401_UNAUTHORIZED


def test_a_revoked_department_does_not_count(auth_client, db_session):
    user = make_user(db_session, "ex@example.com")
    (row,) = give(db_session, user, Department.MESA)
    row.revoked_at = row.granted_at
    db_session.commit()
    site_login(auth_client, "ex@example.com")

    entry = auth_client.post(ENTRY_URL, json={"password": PASSWORD})

    assert entry.status_code == status.HTTP_403_FORBIDDEN


# --- the matrix: every real GET route against every department ---------------------


def test_the_matrix_has_routes_to_check():
    routes = _admin_get_routes()

    assert any(path == "/api/admin/me" for path, _ in routes)
    assert any(path == "/api/admin/access" for path, _ in routes)
    assert any(path == "/api/admin/audit" for path, _ in routes)
    assert PER_KEY_ROUTES | set(PER_ID_ROUTES) <= {path for path, _ in routes}


@pytest.mark.parametrize("department", list(Department))
def test_each_get_route_answers_by_the_permissions_of_the_department(
    auth_client, db_session, department
):
    make_staff(db_session, "chefe@example.com", department)
    login(auth_client, "chefe@example.com")

    for path, keys in _admin_get_routes():
        response = auth_client.get(path)
        if path == ENTRY_URL:
            # The entry answers any account with a department, whichever it is.
            assert response.status_code == status.HTTP_200_OK
            assert response.json() == {"eligible": True, "active": True}
            continue
        if path in PER_KEY_ROUTES:
            assert response.status_code == status.HTTP_404_NOT_FOUND, path
            assert response.json()["detail"]["code"] == "unknown_setting"
            continue
        # The router-wide "any staff" check applies to every route; each specific
        # permission a route declares must also be held (all of them are enforced).
        specific = keys - {ANY_STAFF, ENTRY_KEY}
        allowed = all(Permission(key) in PERMISSIONS[department] for key in specific)
        if path in PER_ID_ROUTES and allowed:
            assert response.status_code == status.HTTP_404_NOT_FOUND, path
            assert response.json()["detail"]["code"] == PER_ID_ROUTES[path]
            continue
        expected = status.HTTP_200_OK if allowed else status.HTTP_403_FORBIDDEN
        assert response.status_code == expected, (department, path, response.text)
        if not allowed:
            assert response.json()["detail"] == PERMISSION_REQUIRED_MESSAGE


@pytest.mark.parametrize("department", list(Department))
def test_a_forged_write_is_refused_to_a_department_without_the_permission(
    auth_client, db_session, department
):
    """Someone who builds the request by hand, with the right cookie, headers and a
    confirmed password, still gets a 403 on every write their department may not do:
    the server checks the permission from the database on each request, whatever the
    interface showed. A department that holds the permission gets past that check."""
    make_staff(db_session, "chefe@example.com", department)
    login(auth_client, "chefe@example.com")
    confirm_password(auth_client)

    writes = _admin_write_routes()
    assert writes
    for method, path, keys in writes:
        if path == ENTRY_URL:
            continue  # covered below: it needs no department to be asked, only to pass
        response = auth_client.request(method, path, json={})
        specific = keys - {ANY_STAFF, ENTRY_KEY}
        allowed = all(Permission(key) in PERMISSIONS[department] for key in specific)
        refused_for_permission = (
            response.status_code == status.HTTP_403_FORBIDDEN
            and response.json()["detail"] == PERMISSION_REQUIRED_MESSAGE
        )
        assert refused_for_permission != allowed, (
            department,
            method,
            path,
            response.text,
        )


def test_every_admin_route_refuses_an_anonymous_visitor(auth_client):
    routes = [
        (method, path)
        for path, route in iter_routes(app.routes)
        if path.startswith("/api/admin")
        for method in sorted(getattr(route, "methods", ()))
    ]
    assert routes

    for method, path in routes:
        response = auth_client.request(
            method, re.sub(r"\{[^}]+\}", "1", path), headers=ADMIN_HEADERS
        )
        assert response.status_code == status.HTTP_401_UNAUTHORIZED, (method, path)


def test_every_admin_route_refuses_an_account_without_a_department(
    auth_client, db_session
):
    make_user(db_session, "visitante@example.com")
    site_login(auth_client, "visitante@example.com")
    routes = [
        (method, path)
        for path, route in iter_routes(app.routes)
        if path.startswith("/api/admin")
        for method in sorted(getattr(route, "methods", ()))
    ]
    assert routes

    for method, path in routes:
        if path == ENTRY_URL:
            continue  # the entry itself: see test_an_account_without_a_department...
        # Path parameters are filled with a dummy value: the check runs before any
        # lookup, so the answer must still be the 401 of "no admin session".
        response = auth_client.request(method, re.sub(r"\{[^}]+\}", "1", path))
        assert response.status_code == status.HTTP_401_UNAUTHORIZED, (method, path)
        assert response.json()["detail"]["code"] == "admin_login_required"


# --- the rule that every route names its permission --------------------------------


def test_every_admin_route_declares_a_permission():
    assert routes_without_permission(app) == []


def test_the_admin_router_is_an_admin_router():
    assert isinstance(admin_router, AdminRouter)


def _noop():
    return None


def test_an_admin_router_refuses_a_route_without_a_permission():
    router = AdminRouter(prefix="/api/admin")

    with pytest.raises(RuntimeError, match="permission"):
        router.add_api_route("/x", _noop, methods=["GET"])


def test_an_admin_router_accepts_a_permission_in_the_dependencies():
    router = AdminRouter(prefix="/api/admin")

    router.add_api_route(
        "/x",
        _noop,
        methods=["GET"],
        dependencies=[Depends(require(Permission.STATS_READ))],
    )

    assert [route.path for route in router.routes] == ["/api/admin/x"]


def test_an_admin_router_accepts_a_permission_as_a_parameter():
    router = AdminRouter(prefix="/api/admin")

    def endpoint(staff=Depends(require(Permission.STATS_READ))):
        return None

    router.add_api_route("/x", endpoint, methods=["GET"])

    assert len(router.routes) == 1


def test_an_admin_router_accepts_any_staff_and_refuses_a_plain_dependency():
    router = AdminRouter(prefix="/api/admin")
    router.add_api_route(
        "/ok", _noop, methods=["GET"], dependencies=[Depends(require_any_staff)]
    )

    with pytest.raises(RuntimeError):
        router.add_api_route(
            "/bad", _noop, methods=["GET"], dependencies=[Depends(_noop)]
        )


def test_the_router_wide_dependency_does_not_count_as_a_declaration():
    router = AdminRouter(prefix="/api/admin", dependencies=[Depends(require_any_staff)])

    with pytest.raises(RuntimeError):
        router.add_api_route("/x", _noop, methods=["GET"])


def test_a_route_outside_the_admin_router_is_still_caught_by_the_walker():
    small = FastAPI()
    plain = APIRouter(prefix="/api/admin")
    plain.add_api_route("/sneaky", _noop, methods=["GET"], include_in_schema=False)
    plain.add_api_route(
        "/fine",
        _noop,
        methods=["GET"],
        dependencies=[Depends(require(Permission.STATS_READ))],
    )
    small.include_router(plain)

    assert routes_without_permission(small) == ["GET /api/admin/sneaky"]


def test_a_mount_under_the_admin_prefix_is_reported():
    small = FastAPI()
    small.mount("/api/admin/extra", FastAPI())

    assert routes_without_permission(small) == ["Mount /api/admin/extra"]


def test_the_database_is_the_only_source(db_session):
    """No admin account exists just because of its role."""
    user = make_user(db_session, "so-role@example.com")
    user.role = Role.ADMIN
    db_session.commit()

    assert db_session.scalars(select(StaffAccess)).all() == []
    assert db_session.get(User, user.id).role is Role.ADMIN
