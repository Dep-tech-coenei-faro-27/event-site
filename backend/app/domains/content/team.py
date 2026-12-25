"""The people of the team, kept from the panel, and the order of their departments.
Every change writes its audit entry in the same transaction; the caller commits.

The entry says which row and what changed, never the person's name."""

import uuid

from fastapi import status
from sqlalchemy import ColumnElement, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from app.db.locks import lock_until_commit
from app.domains.admin.audit import AuditAction, record
from app.domains.content import images
from app.domains.content.errors import ContentError
from app.domains.content.items import clean_line, image_url, reorder, save
from app.domains.content.models import ContentItem, MediaAsset
from app.domains.content.schemas import (
    NAME_MAX_LENGTH,
    ROLE_MAX_LENGTH,
    TEAM_DEPARTMENTS,
    MemberRead,
)
from app.domains.users.models import User

KIND = "member"
ORDER_KIND = "team_order"
ORDER_KEY = "departments"
MAX_MEMBERS = 200


def clean_name(value: str) -> str:
    return clean_line(
        value,
        max_length=NAME_MAX_LENGTH,
        code="member_name_invalid",
        message=f"Escreve o nome, até {NAME_MAX_LENGTH} caracteres.",
    )


def clean_role(value: str | None) -> str | None:
    """``None`` if the person has no role to show."""
    if value is None or not value.strip():
        return None
    return clean_line(
        value,
        max_length=ROLE_MAX_LENGTH,
        code="member_role_invalid",
        message=f"O cargo tem até {ROLE_MAX_LENGTH} caracteres.",
    )


def _order_row(db: Session) -> ContentItem | None:
    return db.scalar(
        select(ContentItem)
        .where(ContentItem.kind == ORDER_KIND, ContentItem.key == ORDER_KEY)
        .execution_options(populate_existing=True)
    )


def _complete(stored: list[str]) -> list[str]:
    """Every department once: the stored order, then any that it does not name."""
    known = [d for d in dict.fromkeys(stored) if d in TEAM_DEPARTMENTS]
    return known + [d for d in TEAM_DEPARTMENTS if d not in known]


def department_order(db: Session, *, live: bool = False) -> list[str]:
    row = _order_row(db)
    value = None if row is None else (row.live if live else row.draft)
    return _complete(value["order"] if value else [])


def _rows(db: Session) -> list[ContentItem]:
    return list(
        db.scalars(
            select(ContentItem)
            .where(ContentItem.kind == KIND)
            .order_by(ContentItem.position, ContentItem.id)
            .execution_options(populate_existing=True)
        )
    )


def _read(
    db: Session, version: InstrumentedAttribute, *where: ColumnElement[bool]
) -> list[MemberRead]:
    """The people as ``version`` (draft or live) has them, by the order of the
    departments and then by position. One statement for the people and their photos."""
    order = department_order(db, live=version is ContentItem.live)
    found = db.execute(
        select(ContentItem, MediaAsset.sha256)
        .outerjoin(MediaAsset, MediaAsset.sha256 == version["image"].as_string())
        .where(ContentItem.kind == KIND, *where)
        .execution_options(populate_existing=True)
    ).all()
    members = []
    for row, sha256 in found:
        value = getattr(row, version.key)
        member = MemberRead(
            id=row.id,
            name=value["name"],
            role=value.get("role"),
            department=value["department"],
            image_url=None if sha256 is None else image_url(sha256),
            updated_at=row.updated_at,
        )
        members.append((order.index(member.department), row.position, row.id, member))
    return [member for *_, member in sorted(members, key=lambda m: m[:3])]


def list_members(db: Session) -> list[MemberRead]:
    """What the panel shows."""
    return _read(db, ContentItem.draft)


def live_members(db: Session) -> list[MemberRead]:
    """What the site shows."""
    return _read(db, ContentItem.live)


def read_one(db: Session, member_id: int) -> MemberRead:
    found = _read(db, ContentItem.draft, ContentItem.id == member_id)
    if not found:
        raise _not_found()
    return found[0]


def _not_found() -> ContentError:
    return ContentError(
        "team_member_not_found",
        "Essa pessoa não está na equipa.",
        status.HTTP_404_NOT_FOUND,
    )


def _find(rows: list[ContentItem], member_id: int) -> ContentItem:
    for row in rows:
        if row.id == member_id:
            return row
    raise _not_found()


def _of(rows: list[ContentItem], department: str) -> list[ContentItem]:
    return [r for r in rows if r.draft["department"] == department]


def _last_position(rows: list[ContentItem], department: str) -> int:
    return max((r.position for r in _of(rows, department)), default=-1)


def add_member(
    db: Session,
    *,
    actor: User,
    name: str,
    role: str | None,
    department: str,
    photo: images.WebP | None,
) -> ContentItem:
    lock_until_commit(db, "content")
    rows = _rows(db)
    if len(rows) >= MAX_MEMBERS:
        raise ContentError(
            "team_full", "A equipa está cheia.", status.HTTP_409_CONFLICT
        )
    value = {"name": name, "role": role, "department": department, "image": None}
    if photo is not None:
        value["image"] = images.store(db, photo, actor.id)
    row = ContentItem(
        kind=KIND, key=uuid.uuid4().hex, position=_last_position(rows, department) + 1
    )
    save(row, value, actor)
    db.add(row)
    db.flush()
    record(
        db,
        AuditAction.CONTENT_MEMBER_ADD,
        actor=actor,
        target_type="member",
        target_id=row.id,
        detail={"department": department},
    )
    return row


def update_member(
    db: Session,
    *,
    actor: User,
    member_id: int,
    name: str,
    role: str | None,
    department: str,
    photo: images.WebP | None,
    remove_photo: bool,
) -> ContentItem:
    """The person as the panel has them now; the photo only changes if a new one is
    sent or it is taken away. Nothing different changes nothing and leaves no entry. A
    new department puts the person at the end of it."""
    lock_until_commit(db, "content")
    rows = _rows(db)
    row = _find(rows, member_id)
    value = dict(row.draft)
    new = {"name": name, "role": role, "department": department}
    changed = [field for field, sent in new.items() if value.get(field) != sent]
    if "department" in changed:
        row.position = _last_position(rows, department) + 1
    value.update(new)
    if photo is not None:
        digest = images.store(db, photo, actor.id)
        if digest != value.get("image"):
            value["image"] = digest
            changed.append("image")
    elif remove_photo and value.get("image"):
        value["image"] = None
        changed.append("image")
    if not changed:
        return row
    save(row, value, actor)
    db.flush()
    images.drop_unused(db)
    record(
        db,
        AuditAction.CONTENT_MEMBER_UPDATE,
        actor=actor,
        target_type="member",
        target_id=member_id,
        detail={"department": department, "changed": changed},
    )
    return row


def remove_member(db: Session, *, actor: User, member_id: int) -> None:
    lock_until_commit(db, "content")
    row = _find(_rows(db), member_id)
    department = row.draft["department"]
    db.delete(row)
    db.flush()
    images.drop_unused(db)
    record(
        db,
        AuditAction.CONTENT_MEMBER_REMOVE,
        actor=actor,
        target_type="member",
        target_id=member_id,
        detail={"department": department},
    )


def reorder_members(
    db: Session, *, actor: User, department: str, ids: list[int]
) -> None:
    lock_until_commit(db, "content")
    if not reorder(_of(_rows(db), department), ids, actor):
        return
    db.flush()
    record(
        db,
        AuditAction.CONTENT_MEMBER_REORDER,
        actor=actor,
        target_type="team_department",
        target_id=department,
        detail={"department": department, "count": len(ids)},
    )


def order_departments(db: Session, *, actor: User, departments: list[str]) -> None:
    """The order of the blocks of the page. It must name every department once."""
    if sorted(departments) != sorted(TEAM_DEPARTMENTS):
        raise ContentError(
            "departments_invalid",
            "A ordem tem de trazer cada departamento uma vez.",
            status.HTTP_422_UNPROCESSABLE_CONTENT,
        )
    lock_until_commit(db, "content")
    if department_order(db) == departments:
        return
    row = _order_row(db)
    if row is None:
        row = ContentItem(kind=ORDER_KIND, key=ORDER_KEY, position=0)
        db.add(row)
    save(row, {"order": departments}, actor)
    db.flush()
    record(
        db,
        AuditAction.CONTENT_TEAM_ORDER,
        actor=actor,
        target_type="team",
        target_id=ORDER_KEY,
        detail={"order": departments},
    )
