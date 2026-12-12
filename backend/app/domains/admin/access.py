"""Giving and taking access to the admin area, with the safeguards.

* Only a person with a full-access department (President or Tech) does it (the routes
  require ``access.manage``); the command line does it for the first access and in an
  emergency.
* **Nobody changes their own access**, up or down.
* The panel **never loses its last full-access holder**. The count is made on rows
  locked ``FOR UPDATE``, so two people revoking each other at the same time cannot both
  pass.
* Only an account that is **verified and active** receives access.
* Every change is recorded in the audit log, in the same transaction.

The functions change and record but do **not commit**: the caller does, after
everything succeeded (the route, or the command line).
"""

import re
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import ColumnElement, false, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.domains.admin.audit import AuditAction, AuditDetailError, check_detail, record
from app.domains.admin.models import StaffAccess
from app.domains.admin.permissions import FULL_ACCESS, Department
from app.domains.admin.search_terms import (
    KEEP_CONTACT_TEXT,
    SearchError,
    Term,
    fold_sql,
    parse,
)
from app.domains.users.models import User

# One character: the panel searches as the person types, so there is no minimum to wait
# for. What keeps a stolen session from walking the user list is the rate limit and the
# ten-result cap, not the length of the text.
MIN_SEARCH_CHARS = 1
MAX_SEARCH_RESULTS = 10
MAX_REASON_CHARS = 200

# What can come before ``=`` or ``:`` when looking for an account: only name and email,
# so that nobody picks the account by anything else (or gives access to a similar one).
SEARCH_FIELDS = {"nome": "name", "name": "name", "email": "email"}
_FIELD_MARK = re.compile(r"[=:]")


@dataclass
class AccessError(Exception):
    """A refused change; ``code`` is stable, ``message`` is for people."""

    code: str
    message: str
    status_code: int = 409

    def __str__(self) -> str:
        return f"{self.code}: {self.message}"


def active_departments(db: Session, user_id: int) -> frozenset[Department]:
    rows = db.scalars(
        select(StaffAccess.department).where(
            StaffAccess.user_id == user_id, StaffAccess.revoked_at.is_(None)
        )
    )
    return frozenset(rows)


def _lock_full_access_rows(db: Session) -> list[StaffAccess]:
    """The active rows of the full-access departments, locked until the commit.

    Ordered by id: every transaction that locks them does it in the same order.
    """
    return list(
        db.scalars(
            select(StaffAccess)
            .where(
                StaffAccess.revoked_at.is_(None),
                StaffAccess.department.in_(list(FULL_ACCESS)),
            )
            .order_by(StaffAccess.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    )


def _lock_and_check_actor(db: Session, actor: User | str) -> list[StaffAccess]:
    """Lock the full-access rows, then make sure the actor still holds one.

    Every change of access starts here, so they happen one at a time. The request got
    past the permission check some time ago: if the actor lost their access since (the
    person they were revoking revoked them first), the change is refused.
    """
    holders = _lock_full_access_rows(db)
    if isinstance(actor, User) and actor.id not in {h.user_id for h in holders}:
        raise AccessError(
            "permission_lost",
            "Your access was taken away; nothing was changed.",
            status_code=403,
        )
    return holders


def _operator_detail(operator: str | None) -> dict:
    return {"operator": operator} if operator else {}


def grant(
    db: Session,
    *,
    actor: User | str,
    user_id: int,
    department: Department,
    operator: str | None = None,
) -> StaffAccess:
    """Give ``department`` to the person ``user_id``."""
    department = Department(department)
    if isinstance(actor, User) and actor.id == user_id:
        raise AccessError(
            "own_access", "Nobody changes their own access.", status_code=403
        )
    _lock_and_check_actor(db, actor)
    target = db.get(User, user_id)
    if target is None:
        raise AccessError("user_not_found", "No such account.", status_code=404)
    if not (target.is_verified and target.is_active):
        raise AccessError(
            "user_not_eligible",
            "Only a verified and active account can receive access.",
            status_code=422,
        )

    row = StaffAccess(
        user_id=user_id,
        department=department,
        granted_by_user_id=actor.id if isinstance(actor, User) else None,
    )
    try:
        # A savepoint: a second grant of the same department fails here (the unique
        # index covers a race too) without ending the caller's transaction.
        with db.begin_nested():
            db.add(row)
            db.flush()
    except IntegrityError:
        raise AccessError(
            "already_has_access", "That person already has this access."
        ) from None

    record(
        db,
        AuditAction.ACCESS_GRANT,
        actor=actor,
        target_type="user",
        target_id=user_id,
        detail={
            "department": department.value,
            "access_id": row.id,
            **_operator_detail(operator),
        },
    )
    return row


def revoke(
    db: Session,
    *,
    actor: User | str,
    access_id: int,
    reason: str,
    operator: str | None = None,
) -> StaffAccess:
    """Take away one active access, with a reason."""
    reason = (reason or "").strip()
    if not reason or len(reason) > MAX_REASON_CHARS:
        raise AccessError(
            "reason_invalid",
            f"Give a reason of up to {MAX_REASON_CHARS} characters.",
            status_code=422,
        )
    try:
        check_detail({"reason": reason})
    except AuditDetailError:
        raise AccessError(
            "reason_invalid",
            "The reason must not hold personal data (emails, phone or tax numbers).",
            status_code=422,
        ) from None

    holders = _lock_and_check_actor(db, actor)
    row = db.get(StaffAccess, access_id, with_for_update=True, populate_existing=True)
    if row is None:
        raise AccessError("access_not_found", "No such access.", status_code=404)
    if row.revoked_at is not None:
        raise AccessError("already_revoked", "That access was already revoked.")
    if isinstance(actor, User) and actor.id == row.user_id:
        raise AccessError(
            "own_access", "Nobody changes their own access.", status_code=403
        )
    if row.department in FULL_ACCESS:
        # Count on what the lock returned: someone may have changed it while we waited.
        remaining = {holder.user_id for holder in holders if holder.id != row.id}
        if not remaining:
            raise AccessError(
                "last_full_access",
                "The panel cannot be left without a person with full access.",
            )

    row.revoked_at = datetime.now(UTC)
    row.revoked_by_user_id = actor.id if isinstance(actor, User) else None
    row.revoke_reason = reason
    db.flush()

    record(
        db,
        AuditAction.ACCESS_REVOKE,
        actor=actor,
        target_type="user",
        target_id=row.user_id,
        detail={
            "department": row.department.value,
            "access_id": row.id,
            "reason": reason,
            **_operator_detail(operator),
        },
    )
    return row


def list_access(
    db: Session, *, include_revoked: bool = False
) -> list[tuple[StaffAccess, User]]:
    statement = (
        select(StaffAccess, User)
        .join(User, User.id == StaffAccess.user_id)
        .order_by(StaffAccess.id)
    )
    if not include_revoked:
        statement = statement.where(StaffAccess.revoked_at.is_(None))
    return [(access, user) for access, user in db.execute(statement)]


def _like_pattern(text_value: str) -> str:
    escaped = text_value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped.lower()}%"


def _term_hit(term: Term) -> ColumnElement[bool]:
    word = term.value
    if term.field is None:  # a free word: in the name or in the email
        return or_(
            fold_sql(User.name).contains(word, autoescape=True),
            func.lower(User.email).contains(word, autoescape=True),
        )
    if not word:  # a field whose value had nothing usable in it matches nothing
        return false()
    if term.field == "name":
        return fold_sql(User.name).contains(word, autoescape=True)
    return func.lower(User.email).contains(word, autoescape=True)


def _field_conditions(query: str) -> list[ColumnElement[bool]]:
    """The conditions of a search that uses ``nome=`` or ``email=`` (every term has to
    match). A field with nothing typed yet finds nobody: the list of all accounts is
    not something to show."""
    try:
        terms, _ = parse(query, SEARCH_FIELDS, text_keep=KEEP_CONTACT_TEXT)
    except SearchError as error:
        raise AccessError(error.code, error.message, status_code=422) from None
    return [_term_hit(term) for term in terms] or [false()]


def search_candidates(db: Session, query: str) -> list[tuple[User, frozenset]]:
    """Accounts that can receive access, found by part of the name or the email, or by
    ``nome=`` and ``email=`` for more than one thing at once.

    Verified and active ones only, at most ``MAX_SEARCH_RESULTS``, with the
    departments each already holds. The query comes in a request body, never in the
    URL: an email in a query string would end up in the access logs.
    """
    query = (query or "").strip()
    if len(query) < MIN_SEARCH_CHARS:
        raise AccessError(
            "query_too_short",
            f"Type at least {MIN_SEARCH_CHARS} characters.",
            status_code=422,
        )
    if _FIELD_MARK.search(query):
        wanted = _field_conditions(query)
    else:
        pattern = _like_pattern(query)
        wanted = [
            or_(
                func.lower(User.name).like(pattern, escape="\\"),
                func.lower(User.email).like(pattern, escape="\\"),
            )
        ]
    users = list(
        db.scalars(
            select(User)
            .where(User.is_verified.is_(True), User.is_active.is_(True), *wanted)
            .order_by(User.name, User.id)
            .limit(MAX_SEARCH_RESULTS)
        )
    )
    return [(user, active_departments(db, user.id)) for user in users]
