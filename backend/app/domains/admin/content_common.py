"""What the routes of the content of the site share."""

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.domains.admin.dependencies import StaffSession
from app.domains.content.errors import ContentError


def refuse(db: Session, error: ContentError) -> HTTPException:
    db.rollback()
    return HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": error.message},
    )


def limit_changes(db: Session, staff: StaffSession) -> None:
    """One limit per person for every change of the content."""
    enforce_rate_limit(
        db,
        (RateLimit("admin_content", settings.RATE_LIMIT_ADMIN_CONTENT_PER_MINUTE, 60),),
        str(staff.user.id),
    )
