"""Who may open a route of the admin area, and the router that insists on it.

Every route under ``/api/admin`` says which permission it needs with
``Depends(require(Permission.X))`` (or ``require_any_staff`` for the ones every person
with access may open). ``AdminRouter`` refuses, when the app starts, a route that does
not, and ``routes_without_permission`` is the same rule over the routes that exist (a
test walks them). The permissions of a person are read from the database on **every
request**, never from the token: taking access away (or changing what a department
may do) works on their very next call.
"""

import inspect
from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated, get_args, get_origin

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.params import Depends as DependsParam
from fastapi.routing import APIRoute
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import get_db
from app.domains.admin import reauth, site_settings
from app.domains.admin.access import active_departments
from app.domains.admin.audit import AuditedRouter, iter_routes
from app.domains.admin.permission_levels import stored_levels
from app.domains.admin.permissions import (
    ANY_STAFF,
    EDITABLE,
    Department,
    Permission,
    has_full_access,
    permissions_for,
)
from app.domains.auth.dependencies import AuthSession, get_current_verified_session
from app.domains.users.models import User

ADMIN_REQUIRED_MESSAGE = "Administrator access is required."
PERMISSION_REQUIRED_MESSAGE = "You do not have permission for this action."
ADMIN_PATH_PREFIX = "/api/admin"
PERMISSION_ATTRIBUTE = "permission_key"
# The only routes that open without a department: the admin entry (it decides).
ENTRY_KEY = "session.entry"
WRITE_GUARD_ATTRIBUTE = "admin_write_guard"
RECENT_PASSWORD_ATTRIBUTE = "needs_recent_password"
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
# The header a write must carry. A page of another site cannot add it to a request
# that carries our cookie without a CORS preflight, which only our own origins pass.
ADMIN_REQUEST_HEADER = "X-Admin-Request"
ADMIN_REQUEST_HEADER_VALUE = "1"


@dataclass
class StaffSession:
    user: User
    departments: frozenset[Department]
    permissions: frozenset[Permission]
    session: AuthSession


def get_staff_session(
    session: AuthSession = Depends(get_current_verified_session),
    db: Session = Depends(get_db),
) -> StaffSession:
    """The signed-in, verified person, only if the token came from the admin entry
    (401 ``admin_login_required``), is recent enough (401 ``admin_session_expired``)
    and the person holds a department (403)."""
    if session.payload.get("adm") is not True:
        # An ordinary login: the panel is entered on its own page (password again).
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": reauth.LOGIN_REQUIRED_CODE,
                "message": reauth.LOGIN_REQUIRED_MESSAGE,
            },
        )
    if not reauth.session_is_fresh(session.payload):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": reauth.SESSION_EXPIRED_CODE,
                "message": reauth.SESSION_EXPIRED_MESSAGE,
            },
        )
    departments = active_departments(db, session.user.id)
    # President and Tech always have everything: nothing stored can change it.
    levels = {} if has_full_access(departments) else stored_levels(db, departments)
    # End the read now (see ``get_current_session``): a route may wait for a provider.
    db.commit()
    if not departments:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=ADMIN_REQUIRED_MESSAGE
        )
    return StaffSession(
        user=session.user,
        departments=departments,
        permissions=permissions_for(departments, levels),
        session=session,
    )


def require(permission: Permission) -> Callable[..., StaffSession]:
    """A dependency that lets in only who has ``permission``; 403 for everyone else."""
    permission = Permission(permission)

    def dependency(staff: StaffSession = Depends(get_staff_session)) -> StaffSession:
        if permission not in staff.permissions:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=PERMISSION_REQUIRED_MESSAGE,
            )
        return staff

    setattr(dependency, PERMISSION_ATTRIBUTE, permission.value)
    return dependency


def require_recent_password(
    staff: StaffSession = Depends(get_staff_session), db: Session = Depends(get_db)
) -> StaffSession:
    """For the sensitive routes: the password must have been typed again in this
    session in the last few minutes (``POST /admin/reauth``); 403 ``reauth_required``
    otherwise. List it **after** ``require(...)`` so a person without the permission
    is not asked for a password they could not use."""
    ensure_recent_password(db, staff)
    return staff


setattr(require_recent_password, RECENT_PASSWORD_ATTRIBUTE, True)


def ensure_recent_password(db: Session, staff: StaffSession) -> None:
    until = reauth.confirmed_until(
        db, jti=staff.session.payload["jti"], user_id=staff.user.id
    )
    # End the read now, like the session lookup does.
    db.commit()
    if until is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "reauth_required",
                "message": "Confirm your password to continue.",
            },
        )


def _allowed_origins() -> set[str]:
    return {
        origin.rstrip("/")
        for origin in [settings.FRONTEND_URL, *settings.CORS_ALLOW_ORIGINS]
    }


def admin_write_guard(request: Request) -> None:
    """Every write under ``/api/admin`` must come from our own pages: an ``Origin`` we
    know (``FRONTEND_URL`` and ``CORS_ALLOW_ORIGINS``) and the ``X-Admin-Request``
    header. ``SameSite=Lax`` alone does not stop a request from another site of the
    same registrable domain. Reads have no effects and are not checked."""
    if request.method in SAFE_METHODS:
        return
    origin = request.headers.get("origin")
    if origin is None or origin.rstrip("/") not in _allowed_origins():
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "origin_not_allowed",
                "message": "This request does not come from the site.",
            },
        )
    if request.headers.get(ADMIN_REQUEST_HEADER) != ADMIN_REQUEST_HEADER_VALUE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "admin_header_missing",
                "message": f"The {ADMIN_REQUEST_HEADER} header is missing.",
            },
        )


setattr(admin_write_guard, WRITE_GUARD_ATTRIBUTE, True)


def require_site_session(
    session: AuthSession = Depends(get_current_verified_session),
) -> AuthSession:
    """For the admin entry only: any signed-in, verified account, whatever its age
    and whether or not it has a department (that is what the entry decides)."""
    return session


setattr(require_site_session, PERMISSION_ATTRIBUTE, ENTRY_KEY)


def require_any_staff(
    staff: StaffSession = Depends(get_staff_session),
) -> StaffSession:
    """For the routes every person with access may open (their own profile)."""
    return staff


setattr(require_any_staff, PERMISSION_ATTRIBUTE, ANY_STAFF)

_VALID_KEYS = {permission.value for permission in Permission} | {ANY_STAFF, ENTRY_KEY}


def _depends_in(annotation: object, default: object) -> list[DependsParam]:
    found = [default] if isinstance(default, DependsParam) else []
    if get_origin(annotation) is Annotated:
        found.extend(
            arg for arg in get_args(annotation) if isinstance(arg, DependsParam)
        )
    return found


def declared_permission_keys(endpoint: Callable, dependencies: list | None) -> set[str]:
    """The permission keys a route declares directly: in ``dependencies=[...]`` or as
    a ``Depends(require(...))`` parameter of the function."""
    declared = list(dependencies or [])
    for parameter in inspect.signature(endpoint).parameters.values():
        declared.extend(_depends_in(parameter.annotation, parameter.default))
    return {
        key
        for item in declared
        if (key := getattr(item.dependency, PERMISSION_ATTRIBUTE, None)) is not None
    }


class AdminRouter(AuditedRouter):
    """An ``AuditedRouter`` whose every route names the permission it needs and whose
    writes all go through ``admin_write_guard`` (added here, so a new route cannot
    forget it)."""

    def add_api_route(self, path, endpoint, **kwargs):
        keys = declared_permission_keys(endpoint, kwargs.get("dependencies"))
        if not keys & _VALID_KEYS:
            raise RuntimeError(
                f"{self.prefix}{path} does not declare a permission: add "
                "Depends(require(Permission.X)) (or require_any_staff)"
            )
        kwargs["dependencies"] = [
            *(kwargs.get("dependencies") or []),
            Depends(admin_write_guard),
        ]
        return super().add_api_route(path, endpoint, **kwargs)


def _dependency_keys(dependant) -> set[str]:
    keys = set()
    for sub in dependant.dependencies:
        key = getattr(sub.call, PERMISSION_ATTRIBUTE, None)
        if key is not None:
            keys.add(key)
        keys |= _dependency_keys(sub)
    return keys


def has_dependency_marked(dependant, attribute: str) -> bool:
    """Does the route depend (at any depth) on something carrying ``attribute``?"""
    return any(
        getattr(sub.call, attribute, False) or has_dependency_marked(sub, attribute)
        for sub in dependant.dependencies
    )


def routes_without_permission(app: FastAPI) -> list[str]:
    """Routes under ``/api/admin`` that open without any permission check (any method,
    including the ones hidden from the schema); a mount there is reported too."""
    missing = []
    for path, route in iter_routes(app.routes):
        if not path.startswith(ADMIN_PATH_PREFIX):
            continue
        if not isinstance(route, APIRoute):
            missing.append(f"{type(route).__name__} {path}")
        elif not _dependency_keys(route.dependant) & _VALID_KEYS:
            missing.extend(f"{method} {path}" for method in sorted(route.methods))
    return missing


def routes_without_write_guard(app: FastAPI) -> list[str]:
    """Routes under ``/api/admin`` that do not run ``admin_write_guard`` (any method,
    hidden ones included)."""
    missing = []
    for path, route in iter_routes(app.routes):
        if not path.startswith(ADMIN_PATH_PREFIX):
            continue
        if not isinstance(route, APIRoute):
            missing.append(f"{type(route).__name__} {path}")
        elif not has_dependency_marked(route.dependant, WRITE_GUARD_ATTRIBUTE):
            missing.extend(f"{method} {path}" for method in sorted(route.methods))
    return missing


def lines_not_in_use(app: FastAPI) -> list[str]:
    """The lines of the «Permissões» screen that nothing in the panel asks for yet (its
    «Em breve»): a tick there is saved, but opens nothing until a route or a setting
    asks for it. Read from the routes and settings that exist, so it follows them by
    itself."""
    # The settings routes are open to any staff and check the key's own permission.
    asked: set[str] = set()
    for spec in site_settings.SETTINGS.values():
        asked |= {spec.read, spec.write}
    for path, route in iter_routes(app.routes):
        if path.startswith(ADMIN_PATH_PREFIX) and isinstance(route, APIRoute):
            asked |= _dependency_keys(route.dependant)
    return [
        line
        for line, boxes in EDITABLE.items()
        if not asked & frozenset().union(*boxes)
    ]
