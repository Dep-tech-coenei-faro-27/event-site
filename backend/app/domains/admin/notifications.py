"""Tell people when access to the admin area changes.

A change nobody expected must not go unnoticed: when someone is given or loses a
department, the person and everyone who holds a full-access department (the one who
did it included) get an email. It runs **after** the change was committed and never
undoes it: if an email cannot be queued, that is logged and the change stands.
"""

import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.email.base import mask_email
from app.core.email.outbox import enqueue_email
from app.core.email.templates import ACCESS_CHANGED_SUBJECT, build_access_changed_email
from app.domains.admin.models import StaffAccess
from app.domains.admin.permissions import FULL_ACCESS, Department
from app.domains.users.models import User

logger = logging.getLogger(__name__)

DEPARTMENT_LABELS = {
    Department.PRESIDENTE: "Presidente",
    Department.TECH: "Tech",
    Department.TESOUREIRO: "Tesoureiro",
    Department.COMERCIAL: "Comercial",
    Department.MARKETING: "Marketing",
    Department.LOGISTICA: "Logística",
    Department.MESA: "Mesa do evento",
}


PANEL = "painel de administração do ENEI 2027"


def _summary(kind: str, department: Department, subject: User, *, is_subject: bool):
    label = DEPARTMENT_LABELS[department]
    if kind == "grant":
        if is_subject:
            return f"Recebeste acesso ao {PANEL} com o departamento «{label}»."
        return f"{subject.name} recebeu acesso ao {PANEL} com o departamento «{label}»."
    if is_subject:
        return f"O teu acesso ao {PANEL}, com o departamento «{label}», foi retirado."
    return (
        f"{subject.name} deixou de ter acesso ao {PANEL} com o departamento «{label}»."
    )


def _recipients(db: Session, subject: User) -> list[User]:
    holders = db.scalars(
        select(User)
        .join(StaffAccess, StaffAccess.user_id == User.id)
        .where(
            StaffAccess.revoked_at.is_(None),
            StaffAccess.department.in_(list(FULL_ACCESS)),
            User.is_active.is_(True),
        )
        .order_by(User.id)
    )
    unique = {subject.id: subject}
    for holder in holders:
        unique.setdefault(holder.id, holder)
    return list(unique.values())


def notify_access_change(
    db: Session, *, kind: str, access: StaffAccess, subject: User, actor_name: str
) -> int:
    """Queue the emails for a ``grant`` or a ``revoke``; returns how many."""
    if kind not in {"grant", "revoke"}:
        raise ValueError("kind must be 'grant' or 'revoke'")
    queued = 0
    for recipient in _recipients(db, subject):
        summary = _summary(
            kind, access.department, subject, is_subject=recipient.id == subject.id
        )
        html_body, text_body = build_access_changed_email(
            recipient.name, summary, actor_name
        )
        try:
            enqueue_email(
                db,
                recipient.email,
                ACCESS_CHANGED_SUBJECT,
                html_body,
                text_body=text_body,
                dedupe_key=f"access-change:{kind}:{access.id}:{recipient.id}",
            )
            queued += 1
        except Exception:  # noqa: BLE001 - the change is done; a notice is best effort
            db.rollback()
            logger.warning(
                "Could not queue the access change email to %s",
                mask_email(recipient.email),
                exc_info=True,
            )
    return queued
