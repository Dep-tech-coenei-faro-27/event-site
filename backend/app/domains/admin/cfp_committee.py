"""The committee of the Call for Papers, kept from the panel (``content.cfp``)."""

from fastapi import Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.domains.admin.audit import AuditAction, audited
from app.domains.admin.dependencies import AdminRouter, StaffSession, require
from app.domains.admin.permissions import Permission
from app.domains.cfp import committee
from app.domains.cfp.schemas import CommitteeMemberRead, CommitteeMemberWrite

router = AdminRouter(prefix="/admin/cfp/committee", tags=["admin"])

_editor = require(Permission.CONTENT_CFP)


def _refuse(error: committee.CommitteeError) -> HTTPException:
    return HTTPException(
        status_code=error.status_code,
        detail={"code": error.code, "message": error.message},
    )


@router.get("", response_model=list[CommitteeMemberRead])
def list_committee(
    staff: StaffSession = Depends(_editor), db: Session = Depends(get_db)
) -> list:
    return committee.list_members(db)


@router.post(
    "",
    response_model=CommitteeMemberRead,
    status_code=status.HTTP_201_CREATED,
    openapi_extra=audited(AuditAction.CFP_COMMITTEE_ADD),
)
def add_to_committee(
    payload: CommitteeMemberWrite,
    staff: StaffSession = Depends(_editor),
    db: Session = Depends(get_db),
):
    try:
        member = committee.add_member(db, actor=staff.user, data=payload)
        db.commit()
    except committee.CommitteeError as error:
        db.rollback()
        raise _refuse(error) from None
    return member


@router.put(
    "/{member_id}",
    response_model=CommitteeMemberRead,
    openapi_extra=audited(AuditAction.CFP_COMMITTEE_UPDATE),
)
def change_committee_member(
    member_id: int,
    payload: CommitteeMemberWrite,
    staff: StaffSession = Depends(_editor),
    db: Session = Depends(get_db),
):
    try:
        member = committee.update_member(
            db, actor=staff.user, member_id=member_id, data=payload
        )
        db.commit()
    except committee.CommitteeError as error:
        db.rollback()
        raise _refuse(error) from None
    return member


@router.delete(
    "/{member_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    openapi_extra=audited(AuditAction.CFP_COMMITTEE_REMOVE),
)
def remove_from_committee(
    member_id: int,
    staff: StaffSession = Depends(_editor),
    db: Session = Depends(get_db),
) -> Response:
    try:
        committee.remove_member(db, actor=staff.user, member_id=member_id)
        db.commit()
    except committee.CommitteeError as error:
        db.rollback()
        raise _refuse(error) from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)
