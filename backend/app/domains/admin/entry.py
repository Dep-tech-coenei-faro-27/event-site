"""The way into the admin area: its own page, on top of a signed-in site account.

The person signs in to the site as usual, then opens the admin entry and types the
**password again**. The server checks, in this order: the site session, the attempt
limit, the password, and **only then** that the account holds a department. A wrong
password or a missing department is refused and logged. On success it issues a **new
token marked for the admin area** that lasts ``ADMIN_SESSION_MAX_AGE`` (8 hours), puts
the password check on it (so the first sensitive action does not ask again) and revokes
the previous token. The panel refuses every token that did not come through here, so
a normal login, however fresh, never opens it.

Nothing about the right to enter travels in the token or the request: the marker only
says "this session came through the entry"; the departments are read from the database
on every request.
"""

from datetime import UTC, datetime

from fastapi import Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.core.security import create_access_token, verify_password
from app.db.session import get_db
from app.domains.admin import reauth
from app.domains.admin.access import active_departments
from app.domains.admin.audit import AuditAction, audited, record
from app.domains.admin.dependencies import (
    ADMIN_REQUIRED_MESSAGE,
    AdminRouter,
    require_site_session,
)
from app.domains.admin.schemas import ReauthRequest, SessionRead, SessionStatus
from app.domains.auth.dependencies import AuthSession, decode_access_token
from app.domains.auth.service import revoke_token
from app.domains.auth.session import set_session_cookie

ENTRY_WINDOW_SECONDS = 900

# No router-wide department check: this is the router that decides who gets one.
session_router = AdminRouter(prefix="/admin/session", tags=["admin"])


def entry_limit() -> RateLimit:
    return RateLimit(
        "admin_login",
        settings.RATE_LIMIT_ADMIN_LOGIN_PER_15_MINUTES,
        ENTRY_WINDOW_SECONDS,
    )


@session_router.get("", response_model=SessionStatus)
def session_status(
    auth: AuthSession = Depends(require_site_session), db: Session = Depends(get_db)
) -> SessionStatus:
    """Does this account have access, and is its admin session on? Only about the
    account asking, and only for someone already signed in to the site."""
    eligible = bool(active_departments(db, auth.user.id))
    db.commit()
    active = (
        eligible
        and auth.payload.get("adm") is True
        and reauth.session_is_fresh(auth.payload)
    )
    return SessionStatus(eligible=eligible, active=active)


@session_router.post(
    "", response_model=SessionRead, openapi_extra=audited(AuditAction.SESSION_LOGIN)
)
def start_admin_session(
    payload: ReauthRequest,
    response: Response,
    auth: AuthSession = Depends(require_site_session),
    db: Session = Depends(get_db),
) -> SessionRead:
    user = auth.user
    enforce_rate_limit(db, (entry_limit(),), str(user.id))
    if not verify_password(payload.password, user.password_hash):
        record(db, AuditAction.SESSION_LOGIN_FAILED, actor=user, target_type="session")
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "password_incorrect", "message": "Wrong password."},
        )
    # Only after the password: a stolen site cookie alone learns nothing from this.
    departments = active_departments(db, user.id)
    if not departments:
        record(db, AuditAction.SESSION_LOGIN_DENIED, actor=user, target_type="session")
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "admin_required", "message": ADMIN_REQUIRED_MESSAGE},
        )

    lifetime = reauth.ADMIN_SESSION_MAX_AGE
    token = create_access_token(user.id, user.token_version, lifetime, admin=True)
    claims = decode_access_token(token)
    reauth.confirm(db, jti=claims["jti"], user_id=user.id)
    reauth.forget(db, auth.payload["jti"])
    record(db, AuditAction.SESSION_LOGIN, actor=user, target_type="session")
    db.commit()
    # The token this one replaces stops working (a copy of it is of no use any more).
    revoke_token(
        db, auth.payload["jti"], datetime.fromtimestamp(auth.payload["exp"], UTC)
    )
    set_session_cookie(response, token, lifetime)
    return SessionRead(
        expires_at=datetime.fromtimestamp(claims["exp"], UTC),
        departments=sorted(departments),
    )
