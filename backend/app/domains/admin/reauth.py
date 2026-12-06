"""The admin session: how long it lasts and the password asked again.

* A session token is good for the whole site for as long as login gave it (a week with
  "remember me"), but the **admin area** only trusts a session whose token was issued
  less than ``ADMIN_SESSION_MAX_AGE`` ago (``iat``). Past that the routes answer 401
  ``admin_session_expired`` and the person signs in again.
* Sensitive actions want the password typed again (``require_recent_password``). A
  stolen cookie alone must not be enough, and it must not be a way to guess the
  password either, so the attempts are limited and a wrong one is logged. The
  confirmation belongs to one session (its ``jti``) and lasts ``REAUTH_VALID_FOR``.
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy import delete
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.rate_limit import RateLimit
from app.domains.admin.models import AdminReauth

ADMIN_SESSION_MAX_AGE = timedelta(hours=8)
REAUTH_VALID_FOR = timedelta(minutes=5)
REAUTH_WINDOW_SECONDS = 900
PURGE_AFTER = timedelta(days=1)
# A token cannot come from the future; a little slack for clocks that differ.
CLOCK_SLACK = timedelta(minutes=2)

LOGIN_REQUIRED_CODE = "admin_login_required"
LOGIN_REQUIRED_MESSAGE = "Sign in to the admin area."
SESSION_EXPIRED_CODE = "admin_session_expired"
SESSION_EXPIRED_MESSAGE = "Your admin session has expired. Sign in again."


def reauth_limit(attempts: int) -> RateLimit:
    return RateLimit("admin_reauth", attempts, REAUTH_WINDOW_SECONDS)


def session_is_fresh(payload: dict, now: datetime | None = None) -> bool:
    """Was the token issued recently enough for the admin area? A token without a
    valid ``iat`` (an old one) is not."""
    issued = payload.get("iat")
    if isinstance(issued, bool) or not isinstance(issued, int | float):
        return False
    now = now or datetime.now(UTC)
    try:
        issued_at = datetime.fromtimestamp(issued, UTC)
    except (OverflowError, OSError, ValueError):
        return False
    age = now - issued_at
    return -CLOCK_SLACK <= age <= ADMIN_SESSION_MAX_AGE


def confirm(db: Session, *, jti: str, user_id: int, now: datetime | None = None):
    """Remember that the password was typed in this session. The caller commits."""
    now = now or datetime.now(UTC)
    row = db.get(AdminReauth, jti, with_for_update=True)
    if row is None:
        try:
            with db.begin_nested():
                db.add(AdminReauth(jti=jti, user_id=user_id, at=now))
                db.flush()
            return
        except IntegrityError:
            row = db.get(AdminReauth, jti, with_for_update=True, populate_existing=True)
            if row is None:
                raise
    row.user_id = user_id
    row.at = now


def confirmed_until(
    db: Session, *, jti: str, user_id: int, now: datetime | None = None
) -> datetime | None:
    """Until when the password counts as just typed in this session, or ``None``."""
    now = now or datetime.now(UTC)
    row = db.get(AdminReauth, jti, populate_existing=True)
    if row is None or row.user_id != user_id:
        return None
    at = row.at if row.at.tzinfo else row.at.replace(tzinfo=UTC)
    until = at + REAUTH_VALID_FOR
    # ``at`` in the future (a clock that went back) never counts.
    if at > now + CLOCK_SLACK or until <= now:
        return None
    return until


def forget(db: Session, jti: str) -> None:
    """Delete the confirmation of a session (logout). The caller commits."""
    db.execute(delete(AdminReauth).where(AdminReauth.jti == jti))


def purge_old(db: Session) -> int:
    """Delete what is left from sessions that ended without a logout."""
    result = db.execute(
        delete(AdminReauth).where(AdminReauth.at < datetime.now(UTC) - PURGE_AFTER)
    )
    db.commit()
    return result.rowcount
