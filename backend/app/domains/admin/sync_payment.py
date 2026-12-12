"""Make the site count a payment that Stripe received and the site did not.

The money arrived at Stripe but the site still says ``pending``, ``failed`` or
``expired``: the webhook never got through, or the person paid after the site gave up
on it. The person paid and has no ticket. ``POST /{reference}/sync`` (``payments.
reconcile``, the password typed again) asks Stripe about THIS payment and, only if
Stripe really received the amount we charged, runs the same ``confirm_transaction``
that the webhook and the status poll run: the ticket is issued (and its email queued),
or, when the person already holds another ticket or the stock ran out meanwhile, the
payment becomes ``refund_due`` and is paid back with «Reembolsar».

It never moves money, never writes what Stripe did not say, and repeating it changes
nothing (a payment that is already counted answers ``already_counted``).
"""

import logging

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
from app.domains.admin.payments import payment_gateway
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import PaymentSynced
from app.domains.payments.gateway import (
    AmountCheckingGateway,
    LookupGateway,
    MBWayGateway,
    PaymentGatewayError,
    RefundReadingGateway,
)
from app.domains.payments.models import Transaction, TransactionStatus
from app.domains.payments.service import confirm_transaction
from app.domains.tickets.models import PaymentStatus, Ticket

logger = logging.getLogger(__name__)

router = AdminRouter(
    prefix="/admin/payments",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

# The references of the site are ``ENEI-`` and ten digits.
REFERENCE_CHARS = 15
# A payment the site already counts: there is nothing to make it count.
COUNTED = (
    TransactionStatus.CONFIRMED,
    TransactionStatus.REFUND_DUE,
    TransactionStatus.REFUNDED,
)


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status_code, detail={"code": code, "message": message}
    )


def _answer(
    transaction: Transaction,
    outcome: str,
    *,
    stripe_status: str | None = None,
    ticket_issued: bool = False,
) -> PaymentSynced:
    return PaymentSynced(
        reference=transaction.reference,
        outcome=outcome,
        status=transaction.status.value,
        stripe_status=stripe_status,
        ticket_issued=ticket_issued,
    )


def _save_found_reference(db: Session, reference: str, found: str) -> None:
    """Keep the Stripe id of a payment whose id the site never saved."""
    transaction = db.scalar(
        select(Transaction).where(Transaction.reference == reference).with_for_update()
    )
    if transaction is not None and transaction.provider_reference is None:
        transaction.provider_reference = found
    db.commit()


@router.post(
    "/{reference}/sync",
    response_model=PaymentSynced,
    openapi_extra=audited(AuditAction.PAYMENT_SYNC),
)
def sync_payment(
    reference: str,
    staff: StaffSession = Depends(require(Permission.PAYMENTS_RECONCILE)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
    gateway: MBWayGateway = Depends(payment_gateway),
) -> PaymentSynced:
    """Ask Stripe about this payment and, if it was paid, count it on the site."""
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_payments_sync", settings.RATE_LIMIT_ADMIN_SYNC_PER_MINUTE, 60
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
        select(Transaction).where(Transaction.reference == reference)
    )
    if transaction is None:
        raise not_found
    if transaction.user_id == staff.user.id:
        raise _error(
            status.HTTP_403_FORBIDDEN,
            "own_payment",
            "Ninguém trata do que é seu: pede a outra pessoa da equipa.",
        )
    if transaction.status in COUNTED:
        return _answer(transaction, "already_counted")
    if (
        transaction.provider != gateway.name
        or not isinstance(gateway, AmountCheckingGateway)
        or not isinstance(gateway, LookupGateway)
        or not isinstance(gateway, RefundReadingGateway)
    ):
        raise _error(
            status.HTTP_409_CONFLICT,
            "not_syncable_here",
            "Este pagamento não é do Stripe: não há nada para sincronizar.",
        )

    from_status = transaction.status
    amount_cents = transaction.amount_cents
    provider_reference = transaction.provider_reference
    db.commit()  # no connection held while Stripe answers

    try:
        if not provider_reference:
            # Stripe created it and the answer got lost: find it by its reference.
            provider_reference = gateway.find_payment(reference=reference)
            if provider_reference is None:
                return _answer(transaction, "not_found_at_stripe")
            _save_found_reference(db, reference, provider_reference)
        stripe_status = gateway.get_status(
            reference=reference, provider_reference=provider_reference
        )
        currency, received = gateway.paid_amount(
            reference=reference, provider_reference=provider_reference
        )
        given_back = gateway.refunded_cents(
            reference=reference, provider_reference=provider_reference
        )
    except PaymentGatewayError as exc:
        logger.warning("Sync of %s: Stripe could not be read: %s", reference, exc)
        raise _error(
            status.HTTP_502_BAD_GATEWAY,
            "stripe_read_failed",
            "Não foi possível ler o Stripe. Não ficou nada guardado: tenta outra vez "
            "daqui a pouco.",
        ) from None

    if stripe_status is not TransactionStatus.CONFIRMED:
        db.refresh(transaction)
        return _answer(
            transaction, "not_paid_at_stripe", stripe_status=stripe_status.value
        )
    if currency != "eur" or received != amount_cents:
        logger.error(
            "Sync of %s: Stripe received %r %r, the site charged %d EUR cents",
            reference,
            received,
            currency,
            amount_cents,
        )
        raise _error(
            status.HTTP_409_CONFLICT,
            "amount_differs",
            "O Stripe recebeu um valor diferente do que o site cobrou: não se "
            "sincroniza. Vê o pagamento no painel do Stripe.",
        )

    if given_back:
        # Money that already went back must not buy a ticket (the webhook that would
        # have closed this payment is the one that never arrived).
        raise _error(
            status.HTTP_409_CONFLICT,
            "refunded_at_stripe",
            "O Stripe já devolveu dinheiro deste pagamento: não se sincroniza. Vê o "
            "pagamento no painel do Stripe.",
        )
    # Written and kept before the payment changes, like every action that matters.
    record(
        db,
        AuditAction.PAYMENT_SYNC,
        actor=staff.user,
        target_type="payment",
        target_id=reference,
        detail={"from_status": from_status.value, "amount_cents": amount_cents},
    )
    db.commit()
    transaction = db.scalar(
        select(Transaction).where(Transaction.reference == reference)
    )
    confirm_transaction(db, transaction)  # locks it; the webhook may be doing it too
    db.refresh(transaction)
    issued = (
        db.scalar(
            select(Ticket.id).where(
                Ticket.transaction_reference == reference,
                Ticket.payment_status != PaymentStatus.CANCELLED,
            )
        )
        is not None
    )
    logger.warning(
        "Payment %s counted after Stripe (was %s, now %s)",
        reference,
        from_status.value,
        transaction.status.value,
    )
    outcome = {
        TransactionStatus.CONFIRMED: "synced",
        TransactionStatus.REFUND_DUE: "refund_due",
    }.get(transaction.status, "synced")
    return _answer(
        transaction,
        outcome,
        stripe_status=stripe_status.value,
        ticket_issued=issued and transaction.status is TransactionStatus.CONFIRMED,
    )
