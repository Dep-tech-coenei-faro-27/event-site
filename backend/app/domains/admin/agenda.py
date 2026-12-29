"""The programme of the event, kept from the panel (``content.agenda``). Sending or
removing asks for the password again and has a limit per minute."""

from fastapi import Depends, File, Form, Response, UploadFile, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.domains.admin.audit import AuditAction, audited
from app.domains.admin.content_common import content_change, person_photo
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_recent_password,
)
from app.domains.admin.permissions import Permission
from app.domains.content import agenda, images
from app.domains.content.schemas import (
    AgendaCategory,
    AgendaDay,
    AgendaIcon,
    AgendaList,
    AgendaRead,
)

router = AdminRouter(prefix="/admin/content/agenda", tags=["admin"])

_editor = require(Permission.CONTENT_AGENDA)


def _entry(
    day: AgendaDay = Form(...),
    start: str = Form(...),
    title: str = Form(...),
    kind: str = Form(...),
    category: AgendaCategory = Form(...),
    end: str | None = Form(None),
    location: str | None = Form(None),
    speaker: str | None = Form(None),
    company: str | None = Form(None),
    announce: str | None = Form(None),
    icon: AgendaIcon | None = Form(None),
    paid: bool = Form(False),
    hidden: bool = Form(False),
) -> agenda.AgendaEntry:
    """The whole activity as it should be: a field left out means none."""
    return agenda.AgendaEntry(
        day=day,
        start=start,
        end=end,
        title=title,
        kind=kind,
        category=category,
        location=location,
        speaker=speaker,
        company=company,
        announce=announce,
        icon=icon,
        paid=paid,
        hidden=hidden,
    )


@router.get("", response_model=AgendaList)
def list_agenda(
    staff: StaffSession = Depends(_editor), db: Session = Depends(get_db)
) -> AgendaList:
    return AgendaList(
        items=agenda.list_agenda(db),
        max_bytes=images.MAX_BYTES,
        max_side=images.MAX_SIDE,
    )


@router.post(
    "",
    response_model=AgendaRead,
    status_code=status.HTTP_201_CREATED,
    openapi_extra=audited(AuditAction.CONTENT_AGENDA_ADD),
)
def add_session(
    entry: agenda.AgendaEntry = Depends(_entry),
    image: UploadFile | None = File(None),
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> AgendaRead:
    with content_change(db, staff):
        row = agenda.add_session(
            db, actor=staff.user, entry=entry, image=person_photo(image)
        )
        session_id = row.id
    return agenda.read_one(db, session_id)


@router.put(
    "/{session_id}",
    response_model=AgendaRead,
    openapi_extra=audited(AuditAction.CONTENT_AGENDA_UPDATE),
)
def change_session(
    session_id: int,
    entry: agenda.AgendaEntry = Depends(_entry),
    image: UploadFile | None = File(None),
    remove_image: bool = Form(False),
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> AgendaRead:
    """The image stays unless a new one comes or ``remove_image``."""
    with content_change(db, staff):
        agenda.update_session(
            db,
            actor=staff.user,
            session_id=session_id,
            entry=entry,
            image=person_photo(image),
            remove_image=remove_image,
        )
    return agenda.read_one(db, session_id)


@router.delete(
    "/{session_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    openapi_extra=audited(AuditAction.CONTENT_AGENDA_REMOVE),
)
def remove_session(
    session_id: int,
    staff: StaffSession = Depends(_editor),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> Response:
    with content_change(db, staff):
        agenda.remove_session(db, actor=staff.user, session_id=session_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
