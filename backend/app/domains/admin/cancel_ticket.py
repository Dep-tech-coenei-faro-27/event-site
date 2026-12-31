"""Take the ticket of a payment away from its owner **without giving money back**.

For the cases where the money is not returned, or was already dealt with outside the
site: a part of it paid back by hand in the Stripe dashboard, a lost dispute, a
payment that Stripe never received. It is the panel's version of
``python -m app.domains.payments.cancel_ticket``. It cancels the ticket of THIS
payment, frees its seat and makes the payment ``refunded`` (it is no longer a valid
sale); the person can buy again. **It never calls Stripe.**
"""

from fastapi import Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.db.session import get_db
from app.domains.admin.audit import AuditAction, audited, record
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_any_staff,
    require_recent_password,
)
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import TicketCancelled, TicketCancelRequest
from app.domains.admin.written_reason import written_note
from app.domains.payments.models import Transaction, TransactionStatus
from app.domains.payments.service import cancel_ticket
from app.domains.tickets.models import PaymentStatus, Ticket

router = AdminRouter(
    prefix="/admin/payments",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

# The references of the site are ``ENEI-`` and ten digits.
REFERENCE_CHARS = 15


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status_code, detail={"code": code, "message": message}
    )


@router.post(
    "/{reference}/cancel-ticket",
    response_model=TicketCancelled,
    openapi_extra=audited(AuditAction.TICKET_CANCEL),
)
def cancel_payment_ticket(
    reference: str,
    payload: TicketCancelRequest,
    staff: StaffSession = Depends(require(Permission.TICKETS_CANCEL)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> TicketCancelled:
    """Cancel the ticket of a ``confirmed`` payment and free its seat.

    The entry is written in the same transaction as the cancellation. Repeating it is
    safe: a ticket that is already cancelled answers at once, with no new entry.
    Nobody takes away a ticket that is their own.
    """
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_ticket_cancel",
                settings.RATE_LIMIT_ADMIN_TICKET_CANCEL_PER_MINUTE,
                60,
            ),
        ),
        str(staff.user.id),
    )
    not_found = _error(
        status.HTTP_404_NOT_FOUND, "not_found", "Pagamento não encontrado."
    )
    if len(reference) > REFERENCE_CHARS:
        raise not_found
    transaction = db.scalar(
        select(Transaction).where(Transaction.reference == reference).with_for_update()
    )
    if transaction is None:
        raise not_found
    if transaction.user_id == staff.user.id:
        raise _error(
            status.HTTP_403_FORBIDDEN,
            "own_payment",
            "Ninguém trata do que é seu: pede a outra pessoa da equipa.",
        )
    ticket = db.scalar(select(Ticket).where(Ticket.transaction_reference == reference))
    if ticket is not None and ticket.payment_status is PaymentStatus.CANCELLED:
        return TicketCancelled(
            reference=reference,
            status=transaction.status.value,
            already_cancelled=True,
        )
    if ticket is None or transaction.status is not TransactionStatus.CONFIRMED:
        raise _error(
            status.HTTP_409_CONFLICT,
            "no_ticket_to_cancel",
            "Este pagamento não tem nenhum bilhete para retirar.",
        )
    note = written_note(payload.reason, payload.note)
    record(
        db,
        AuditAction.TICKET_CANCEL,
        actor=staff.user,
        target_type="payment",
        target_id=reference,
        detail={"reason": payload.reason, **note},
    )
    # Commits the entry with the cancellation (one transaction).
    cancel_ticket(db, ticket.id)
    db.refresh(transaction)
    return TicketCancelled(
        reference=reference,
        status=transaction.status.value,
        already_cancelled=False,
    )
