"""The partners and sponsors, kept from the panel (``content.partners``: President and
Tech). Sending or removing asks for the password again and has a limit per minute."""

from fastapi import Depends, File, Form, HTTPException, Response, UploadFile, status
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.db.session import get_db
from app.domains.admin.audit import AuditAction, audited
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_recent_password,
)
from app.domains.admin.permissions import Permission
from app.domains.content import images, partners
from app.domains.content.errors import ContentError
from app.domains.content.schemas import PartnerList, PartnerOrder, PartnerRead, Tier

router = AdminRouter(prefix="/admin/content/partners", tags=["admin"])

_editor = require(Permission.CONTENT_PARTNERS)


def _refuse(db: Session, error: ContentError) -> HTTPException:
    db.rollback()
    return HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": error.message},
    )


def _limit(db: Session, staff: StaffSession) -> None:
    enforce_rate_limit(
        db,
        (RateLimit("admin_content", settings.RATE_LIMIT_ADMIN_CONTENT_PER_MINUTE, 60),),
        str(staff.user.id),
    )


@router.get("", response_model=PartnerList)
def list_partners(
    staff: StaffSession = Depends(_editor), db: Session = Depends(get_db)
) -> PartnerList:
    return PartnerList(
        items=partners.list_partners(db),
        max_bytes=images.MAX_BYTES,
        max_side=images.MAX_SIDE,
    )


@router.post(
    "",
    response_model=PartnerRead,
    status_code=status.HTTP_201_CREATED,
    openapi_extra=audited(AuditAction.CONTENT_PARTNER_ADD),
)
def add_partner(
    name: str = Form(...),
    tier: Tier = Form(...),
    logo: UploadFile = File(...),
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> PartnerRead:
    _limit(db, staff)
    try:
        row = partners.add_partner(
            db,
            actor=staff.user,
            name=partners.clean_name(name),
            tier=tier,
            image=images.read_webp(logo.file),
        )
        partner_id = row.id
        db.commit()
    except ContentError as error:
        raise _refuse(db, error) from None
    return partners.read_one(db, partner_id)


@router.put(
    "/order",
    status_code=status.HTTP_204_NO_CONTENT,
    openapi_extra=audited(AuditAction.CONTENT_PARTNER_REORDER),
)
def reorder_partners(
    payload: PartnerOrder,
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> Response:
    _limit(db, staff)
    try:
        partners.reorder_tier(db, actor=staff.user, tier=payload.tier, ids=payload.ids)
        db.commit()
    except ContentError as error:
        raise _refuse(db, error) from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put(
    "/{partner_id}",
    response_model=PartnerRead,
    openapi_extra=audited(AuditAction.CONTENT_PARTNER_UPDATE),
)
def change_partner(
    partner_id: int,
    name: str | None = Form(None),
    tier: Tier | None = Form(None),
    logo: UploadFile | None = File(None),
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> PartnerRead:
    _limit(db, staff)
    try:
        partners.update_partner(
            db,
            actor=staff.user,
            partner_id=partner_id,
            name=None if name is None else partners.clean_name(name),
            tier=tier,
            image=None if logo is None else images.read_webp(logo.file),
        )
        db.commit()
    except ContentError as error:
        raise _refuse(db, error) from None
    return partners.read_one(db, partner_id)


@router.delete(
    "/{partner_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    openapi_extra=audited(AuditAction.CONTENT_PARTNER_REMOVE),
)
def remove_partner(
    partner_id: int,
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> Response:
    _limit(db, staff)
    try:
        partners.remove_partner(db, actor=staff.user, partner_id=partner_id)
        db.commit()
    except ContentError as error:
        raise _refuse(db, error) from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)
