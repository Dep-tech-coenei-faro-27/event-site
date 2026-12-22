"""The committee of the Call for Papers: a short public list the team keeps from the
panel. Every change writes its audit entry in the same transaction; the caller commits.
The entry says which row and what changed, never the person's name."""

import unicodedata

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.locks import lock_until_commit
from app.domains.admin.audit import AuditAction, record
from app.domains.cfp.models import CfpCommitteeMember
from app.domains.cfp.schemas import CommitteeMemberWrite
from app.domains.users.models import User

MAX_MEMBERS = 200
FIELDS = ("name", "affiliation", "role", "section")


class CommitteeError(Exception):
    """A refused change; ``code`` is stable, ``message`` is for people."""

    def __init__(self, code: str, message: str, status_code: int):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.status_code = status_code


def _plain(text: str) -> str:
    """Without case or accents, to sort and compare names."""
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c))


def list_members(db: Session) -> list[CfpCommitteeMember]:
    """In the order the page shows them: within a section, the people with a role
    first, then by name."""
    members = db.scalars(select(CfpCommitteeMember)).all()
    return sorted(
        members, key=lambda m: (m.section, m.role is None, _plain(m.name), m.id)
    )


def _refuse_duplicate(
    members: list[CfpCommitteeMember], data: CommitteeMemberWrite, own_id: int | None
) -> None:
    if any(
        member.id != own_id
        and member.section == data.section
        and _plain(member.name) == _plain(data.name)
        for member in members
    ):
        raise CommitteeError(
            "member_exists", "This person is already in that group.", 409
        )


def _member(db: Session, member_id: int) -> CfpCommitteeMember:
    member = db.get(CfpCommitteeMember, member_id, populate_existing=True)
    if member is None:
        raise CommitteeError("member_not_found", "No such person in the list.", 404)
    return member


def add_member(
    db: Session, *, actor: User, data: CommitteeMemberWrite
) -> CfpCommitteeMember:
    # Two requests at once (a double click) must not both find the name free.
    lock_until_commit(db, "cfp_committee")
    members = list_members(db)
    if len(members) >= MAX_MEMBERS:
        raise CommitteeError("committee_full", "The list is full.", 409)
    _refuse_duplicate(members, data, own_id=None)
    member = CfpCommitteeMember(**data.model_dump())
    db.add(member)
    db.flush()
    record(
        db,
        AuditAction.CFP_COMMITTEE_ADD,
        actor=actor,
        target_type="cfp_member",
        target_id=member.id,
        detail={"section": member.section},
    )
    return member


def update_member(
    db: Session, *, actor: User, member_id: int, data: CommitteeMemberWrite
) -> CfpCommitteeMember:
    lock_until_commit(db, "cfp_committee")
    member = _member(db, member_id)
    changed = [
        field for field in FIELDS if getattr(member, field) != getattr(data, field)
    ]
    if not changed:
        return member
    _refuse_duplicate(list_members(db), data, own_id=member_id)
    for field in changed:
        setattr(member, field, getattr(data, field))
    db.flush()
    record(
        db,
        AuditAction.CFP_COMMITTEE_UPDATE,
        actor=actor,
        target_type="cfp_member",
        target_id=member_id,
        detail={"section": member.section, "changed": changed},
    )
    return member


def remove_member(db: Session, *, actor: User, member_id: int) -> None:
    lock_until_commit(db, "cfp_committee")
    member = _member(db, member_id)
    section = member.section
    db.delete(member)
    db.flush()
    record(
        db,
        AuditAction.CFP_COMMITTEE_REMOVE,
        actor=actor,
        target_type="cfp_member",
        target_id=member_id,
        detail={"section": section},
    )
