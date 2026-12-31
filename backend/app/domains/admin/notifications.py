"""Tell people when access to the admin area changes.

A change nobody expected must not go unnoticed: when someone is given or loses a
department, the person and everyone who holds a full-access department (the one who
did it included) get an email. It runs **after** the change was committed and never
undoes it: if an email cannot be queued, that is logged and the change stands.

When what a department may do changes, everyone with full access gets one email with
what changed. That one is queued **in the same transaction** as the change.
"""

import logging
from collections.abc import Mapping, Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.email.base import mask_email
from app.core.email.outbox import enqueue_email
from app.core.email.templates import (
    ACCESS_CHANGED_SUBJECT,
    PERMISSIONS_CHANGED_SUBJECT,
    build_access_changed_email,
    build_permissions_changed_email,
)
from app.domains.admin.models import StaffAccess
from app.domains.admin.permissions import EDITABLE, FULL_ACCESS, Department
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

# The names of the lines and boxes of the «Permissões» screen, as it shows them (a test
# compares these with ``permissionCatalog.ts``).
LINE_NAMES: dict[str, tuple[str, tuple[str, ...]]] = {
    "people": ("Pessoas e contactos", ("Ver", "Alterar")),
    "students": ("Comprovativos de matrícula", ("Aprovar",)),
    "tickets": ("Lista de bilhetes", ("Ver",)),
    "courtesy": ("Bilhetes de cortesia", ("Emitir",)),
    "stats": ("Estatísticas de vendas", ("Ver",)),
    "seats": ("Lugares vendidos e livres", ("Ver",)),
    "pricing": ("Preços e Early Bird", ("Ver",)),
    "codes": ("Códigos de desconto", ("Ver", "Alterar")),
    "shirts": ("Camisolas", ("Ver", "Alterar")),
    "participants": ("Lista de participantes", ("Ver",)),
    "lodging": ("Alojamento", ("Ver",)),
    "export": ("Listas", ("Exportar",)),
    "checkin": ("Check-in", ("Fazer",)),
    "attendance": ("Presenças", ("Ver",)),
    "badges": ("Crachás", ("Gerir",)),
    "certificates": ("Certificados", ("Emitir",)),
    "agenda": ("Agenda", ("Alterar",)),
    "team": ("Equipa e textos", ("Alterar",)),
    "partners": ("Parceiros", ("Alterar",)),
    "files": ("Ficheiros", ("Alterar",)),
    "cfp": ("Call for Papers", ("Alterar",)),
    "support": ("Pedidos de apoio", ("Responder",)),
    "emails": ("Emails à lista", ("Escrever",)),
}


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


def _full_access_holders(db: Session) -> list[User]:
    """The active accounts that hold President or Tech today (once each)."""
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
    return list({holder.id: holder for holder in holders}.values())


def _recipients(db: Session, subject: User) -> list[User]:
    unique = {subject.id: subject}
    for holder in _full_access_holders(db):
        unique.setdefault(holder.id, holder)
    return list(unique.values())


def _level_text(boxes: Sequence[str], level: int) -> str:
    """«sem acesso», «ver», «ver e alterar», as the screen says it."""
    return " e ".join(boxes[:level]).lower() if level > 0 else "sem acesso"


def notify_permission_change(
    db: Session,
    *,
    actor: User,
    changes: Mapping[Department, Mapping[str, Sequence[int]]],
) -> int:
    """Queue the email that says what changed; returns how many.

    ``changes`` is, per department, ``{line: [level before, level after]}``. It goes to
    everyone with full access, the one who saved included. Nothing is committed here:
    the emails are saved with the change, or neither is.
    """
    if not changes:
        return 0
    described = []
    for department in Department:
        lines = changes.get(department, {})
        if not lines:
            continue
        sentences = []
        for item in EDITABLE:
            if item in lines:
                name, boxes = LINE_NAMES[item]
                before, after = lines[item]
                sentences.append(
                    f"{name}: {_level_text(boxes, before)} → "
                    f"{_level_text(boxes, after)}"
                )
        described.append((DEPARTMENT_LABELS[department], sentences))
    holders = _full_access_holders(db)
    for holder in holders:
        html_body, text_body = build_permissions_changed_email(
            holder.name, described, actor.name
        )
        enqueue_email(
            db,
            holder.email,
            PERMISSIONS_CHANGED_SUBJECT,
            html_body,
            text_body=text_body,
            commit=False,
        )
    return len(holders)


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
