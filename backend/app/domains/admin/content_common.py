"""What the routes of the content of the site share."""

from collections.abc import Iterator
from contextlib import contextmanager

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.domains.admin.dependencies import StaffSession
from app.domains.content.errors import ContentError


@contextmanager
def content_change(db: Session, staff: StaffSession) -> Iterator[None]:
    """One change of the content: within the limit per person, committed if it goes
    through and undone, with the reason, if refused."""
    enforce_rate_limit(
        db,
        (RateLimit("admin_content", settings.RATE_LIMIT_ADMIN_CONTENT_PER_MINUTE, 60),),
        str(staff.user.id),
    )
    try:
        yield
        db.commit()
    except ContentError as error:
        db.rollback()
        raise HTTPException(
            status_code=error.status_code,
            detail={"code": error.code, "message": error.message},
        ) from None
