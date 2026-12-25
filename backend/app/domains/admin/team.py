"""The people of the team and the order of their departments, kept from the panel
(``content.site``). Sending or removing asks for the password again and has a limit per
minute."""

from fastapi import Depends, File, Form, Response, UploadFile, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.domains.admin.audit import AuditAction, audited
from app.domains.admin.content_common import limit_changes, refuse
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_recent_password,
)
from app.domains.admin.permissions import Permission
from app.domains.content import images, team
from app.domains.content.errors import ContentError
from app.domains.content.schemas import (
    DepartmentOrder,
    MemberOrder,
    MemberRead,
    TeamDepartment,
    TeamList,
)

router = AdminRouter(prefix="/admin/content/team", tags=["admin"])

_editor = require(Permission.CONTENT_SITE)


def _photo(upload: UploadFile | None) -> images.WebP | None:
    """A photo of a person is kept without its metadata (where it was taken...)."""
    if upload is None:
        return None
    return images.read_webp(upload.file, strip_metadata=True)


@router.get("", response_model=TeamList)
def list_team(
    staff: StaffSession = Depends(_editor), db: Session = Depends(get_db)
) -> TeamList:
    return TeamList(
        departments=team.department_order(db),
        items=team.list_members(db),
        max_bytes=images.MAX_BYTES,
        max_side=images.MAX_SIDE,
    )


@router.post(
    "",
    response_model=MemberRead,
    status_code=status.HTTP_201_CREATED,
    openapi_extra=audited(AuditAction.CONTENT_MEMBER_ADD),
)
def add_member(
    name: str = Form(...),
    department: TeamDepartment = Form(...),
    role: str | None = Form(None),
    photo: UploadFile | None = File(None),
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> MemberRead:
    limit_changes(db, staff)
    try:
        row = team.add_member(
            db,
            actor=staff.user,
            name=team.clean_name(name),
            role=team.clean_role(role),
            department=department,
            photo=_photo(photo),
        )
        member_id = row.id
        db.commit()
    except ContentError as error:
        raise refuse(db, error) from None
    return team.read_one(db, member_id)


@router.put(
    "/order",
    status_code=status.HTTP_204_NO_CONTENT,
    openapi_extra=audited(AuditAction.CONTENT_MEMBER_REORDER),
)
def reorder_members(
    payload: MemberOrder,
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> Response:
    limit_changes(db, staff)
    try:
        team.reorder_members(
            db, actor=staff.user, department=payload.department, ids=payload.ids
        )
        db.commit()
    except ContentError as error:
        raise refuse(db, error) from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put(
    "/departments",
    status_code=status.HTTP_204_NO_CONTENT,
    openapi_extra=audited(AuditAction.CONTENT_TEAM_ORDER),
)
def order_departments(
    payload: DepartmentOrder,
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> Response:
    limit_changes(db, staff)
    try:
        team.order_departments(
            db, actor=staff.user, departments=list(payload.departments)
        )
        db.commit()
    except ContentError as error:
        raise refuse(db, error) from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put(
    "/{member_id}",
    response_model=MemberRead,
    openapi_extra=audited(AuditAction.CONTENT_MEMBER_UPDATE),
)
def change_member(
    member_id: int,
    name: str = Form(...),
    department: TeamDepartment = Form(...),
    role: str | None = Form(None),
    photo: UploadFile | None = File(None),
    remove_photo: bool = Form(False),
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> MemberRead:
    """The whole person as it should be (no role means none); the photo stays unless a
    new one comes or ``remove_photo``."""
    limit_changes(db, staff)
    try:
        team.update_member(
            db,
            actor=staff.user,
            member_id=member_id,
            name=team.clean_name(name),
            role=team.clean_role(role),
            department=department,
            photo=_photo(photo),
            remove_photo=remove_photo,
        )
        db.commit()
    except ContentError as error:
        raise refuse(db, error) from None
    return team.read_one(db, member_id)


@router.delete(
    "/{member_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    openapi_extra=audited(AuditAction.CONTENT_MEMBER_REMOVE),
)
def remove_member(
    member_id: int,
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> Response:
    limit_changes(db, staff)
    try:
        team.remove_member(db, actor=staff.user, member_id=member_id)
        db.commit()
    except ContentError as error:
        raise refuse(db, error) from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)
