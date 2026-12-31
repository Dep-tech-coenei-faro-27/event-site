"""What the panel changed of the permissions of each department (``permissions``).

The defaults are code and the database keeps only the differences, one row per
department and line. Reading ignores what is not editable; changing is done one person
at a time, records each department in the audit log, queues the email that tells
President and Tech what changed, and does **not commit**: the route does, after
everything succeeded.
"""

from collections.abc import Sequence
from datetime import UTC, datetime
from typing import NamedTuple

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domains.admin.access import AccessError, lock_and_check_actor
from app.domains.admin.audit import AuditAction, record
from app.domains.admin.models import DepartmentPermission
from app.domains.admin.notifications import notify_permission_change
from app.domains.admin.permissions import (
    EDITABLE,
    EDITABLE_DEPARTMENTS,
    FIXED,
    PERMISSIONS,
    Department,
    level_of,
)
from app.domains.users.models import User


class Change(NamedTuple):
    department: Department
    item: str
    # The level the person saw when they ticked, and the one they want.
    was: int
    level: int


def stored_levels(
    db: Session, departments: set[Department] | frozenset[Department]
) -> dict[Department, dict[str, int]]:
    """The stored differences of ``departments``, for ``permissions_for``."""
    if not departments:
        return {}
    rows = db.execute(
        select(
            DepartmentPermission.department,
            DepartmentPermission.item,
            DepartmentPermission.level,
        ).where(DepartmentPermission.department.in_(list(departments)))
    )
    levels: dict[Department, dict[str, int]] = {}
    for department, item, level in rows:
        levels.setdefault(department, {})[item] = level
    return levels


def _default(department: Department, item: str) -> int:
    return level_of(PERMISSIONS[department], (EDITABLE | FIXED)[item])


def all_levels(db: Session) -> dict[Department, dict[str, int]]:
    """Every line of every department that can be changed, as it counts today: the
    editable ones (stored or default) and the fixed ones (always the default)."""
    stored = stored_levels(db, frozenset(EDITABLE_DEPARTMENTS))
    result = {}
    for department in EDITABLE_DEPARTMENTS:
        changed = stored.get(department, {})
        result[department] = {
            item: min(changed[item], len(boxes))
            if item in changed
            else _default(department, item)
            for item, boxes in EDITABLE.items()
        } | {item: _default(department, item) for item in FIXED}
    return result


def _refuse(code: str, message: str, status_code: int = 422) -> AccessError:
    return AccessError(code, message, status_code=status_code)


def _check(changes: Sequence[Change]) -> None:
    seen = set()
    for change in changes:
        if change.department not in EDITABLE_DEPARTMENTS:
            raise _refuse(
                "permission_fixed", "President and Tech always have everything."
            )
        if change.item in FIXED:
            raise _refuse("permission_fixed", "This line cannot be changed here.")
        if change.item not in EDITABLE:
            raise _refuse("permission_unknown", "There is no such line.")
        if not 0 <= change.level <= len(EDITABLE[change.item]):
            raise _refuse("permission_unknown", "This line has no such box.")
        if (change.department, change.item) in seen:
            raise _refuse("permission_repeated", "The same line appears twice.")
        seen.add((change.department, change.item))


def change_levels(db: Session, *, actor: User, changes: Sequence[Change]) -> None:
    """Apply ``changes``, all or none. Refused if any line is no longer as the person
    saw it (``permissions_changed``), so two people cannot undo each other unaware."""
    _check(changes)
    # The same lock as giving and taking access: one change at a time, and the person
    # must still have full access once it is their turn.
    lock_and_check_actor(db, actor)
    rows = {
        (row.department, row.item): row
        for row in db.scalars(
            select(DepartmentPermission).execution_options(populate_existing=True)
        )
    }
    current = all_levels(db)
    if any(current[c.department][c.item] != c.was for c in changes):
        raise _refuse(
            "permissions_changed",
            "The permissions changed meanwhile; nothing was saved.",
            status_code=409,
        )

    done: dict[Department, dict[str, list[int]]] = {}
    now = datetime.now(UTC)
    for change in changes:
        if change.level == change.was:
            continue
        row = rows.get((change.department, change.item))
        if change.level == _default(change.department, change.item):
            if row is not None:
                db.delete(row)
        elif row is None:
            db.add(
                DepartmentPermission(
                    department=change.department,
                    item=change.item,
                    level=change.level,
                    updated_by_user_id=actor.id,
                    updated_at=now,
                )
            )
        else:
            row.level = change.level
            row.updated_by_user_id = actor.id
            row.updated_at = now
        done.setdefault(change.department, {})[change.item] = [
            change.was,
            change.level,
        ]

    for department, lines in done.items():
        record(
            db,
            AuditAction.ACCESS_PERMISSIONS,
            actor=actor,
            target_type="department",
            target_id=department.value,
            detail={"department": department.value, "changes": lines},
        )
    notify_permission_change(db, actor=actor, changes=done)
