"""Give back **a part** of a payment, and take the ticket away.

The person asked by email to be paid back some of the money and gave up their place
(policy of 7/11: until 28/02/2027, the value is the treasurer's, the ticket is lost).
``POST /{reference}/partial-refund`` needs ``payments.refund`` **and**
``tickets.cancel``, the password typed again, and a reason from a list. The
whole refund (``refund`` in ``payments.py``) is a different button and is not touched.

How money is kept safe, in this order:

1. the row of ``payment_refunds`` (``started``) and the audit entry are written and
   **committed before** Stripe is called, so money never leaves without a record of who
   asked for it. There can be only one ``started`` row per payment;
2. Stripe is called with an idempotency key of its own for this refund, so repeating
   the call can only ever return the same refund;
3. the row is marked ``done`` and the ticket cancelled in **one** transaction.

If Stripe says no (a clear refusal) the row is marked ``failed`` and the payment stays
as it was. If Stripe's answer does not say if the money went back (a 5xx, a cut
connection) or the server dies between 1 and 3, the row stays ``started``: the screen
shows «Reembolso a meio» and «Retomar», which repeats the request with the same
``Idempotency-Key`` and so finishes the same refund (never a second one: see
``StripeMBWayGateway.refund_part``).
"""

import logging
import uuid
from datetime import UTC, date, datetime

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.db.session import get_db
from app.domains.admin.audit import AuditAction, audited, record
from app.domains.admin.audit_search import lisbon_offset
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_any_staff,
    require_recent_password,
)
from app.domains.admin.models import PaymentRefund
from app.domains.admin.payments import payment_gateway
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import PartialRefunded, PartialRefundRequest
from app.domains.admin.written_reason import written_note
from app.domains.payments.gateway import (
    MBWayGateway,
    PartRefundingGateway,
    PaymentGatewayError,
    RefundOutcomeUnknownError,
)
from app.domains.payments.models import Transaction, TransactionStatus
from app.domains.payments.service import (
    cancel_ticket,
    payment_description,
    ticket_tier_of,
)
from app.domains.tickets.models import PaymentStatus, Ticket

logger = logging.getLogger(__name__)

router = AdminRouter(
    prefix="/admin/payments",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

# The references of the site are ``ENEI-`` and ten digits.
REFERENCE_CHARS = 15
KEY_PREFIX = "partial-"


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status_code, detail={"code": code, "message": message}
    )


def lisbon_today(now: datetime | None = None) -> date:
    """Today's date in Lisbon, the one the screens show."""
    moment = now or datetime.now(UTC)
    return (moment + lisbon_offset(moment)).date()


def _client_key(header: str | None) -> str:
    """The key the screen made for this refund: a UUID, never anything else (it goes
    into the database and, through the row, into the key Stripe sees)."""
    try:
        return KEY_PREFIX + str(uuid.UUID(str(header)))
    except ValueError:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "idempotency_key_invalid",
            "Falta a chave deste pedido. Atualiza a página e tenta outra vez.",
        ) from None


def _done(
    transaction: Transaction,
    row: PaymentRefund,
    *,
    already_done: bool = False,
    resumed: bool = False,
) -> PartialRefunded:
    return PartialRefunded(
        reference=transaction.reference,
        status=transaction.status.value,
        charged_cents=transaction.amount_cents,
        refunded_cents=row.amount_cents,
        ticket_cancelled=True,
        already_done=already_done,
        resumed=resumed,
    )


def _check_request(
    payload: PartialRefundRequest, transaction: Transaction, today: date
) -> None:
    if not 0 < payload.amount_cents < transaction.amount_cents:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "invalid_amount",
            "O valor tem de ser maior que zero e menor que o total pago. "
            "Para devolver tudo usa «Reembolsar».",
        )
    if payload.requested_on > today:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "request_in_future",
            "A data do pedido não pode ser no futuro.",
        )
    if payload.requested_on > settings.PARTIAL_REFUND_LAST_REQUEST_DAY:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "request_too_late",
            "Só se aceitam pedidos de reembolso parcial até "
            f"{settings.PARTIAL_REFUND_LAST_REQUEST_DAY:%d/%m/%Y}.",
        )


@router.post(
    "/{reference}/partial-refund",
    response_model=PartialRefunded,
    openapi_extra=audited(AuditAction.PAYMENT_PARTIAL_REFUND),
)
def partial_refund(
    reference: str,
    payload: PartialRefundRequest,
    idempotency_key: str | None = Header(default=None),
    staff: StaffSession = Depends(require(Permission.PAYMENTS_REFUND)),
    _cancel: StaffSession = Depends(require(Permission.TICKETS_CANCEL)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
    gateway: MBWayGateway = Depends(payment_gateway),
) -> PartialRefunded:
    """Give back ``amount_cents`` of a ``confirmed`` payment and take its ticket away.

    Nobody does this to a payment of their own account. Repeating a request that was
    done (same ``Idempotency-Key``) answers at once with no new entry; repeating one
    that was left half way finishes it.
    """
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_payments_partial_refund",
                settings.RATE_LIMIT_ADMIN_REFUND_PER_MINUTE,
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
    client_key = _client_key(idempotency_key)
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

    row = db.scalar(select(PaymentRefund).where(PaymentRefund.client_key == client_key))
    resuming = False
    # A refund resumed was written, with its reason, when it started.
    note: dict[str, str] = {}
    if row is not None:
        if row.reference != reference:
            raise _error(
                status.HTTP_409_CONFLICT,
                "idempotency_key_reused",
                "Esta chave já foi usada noutro pagamento. Atualiza a página.",
            )
        if row.status == "done":
            return _done(transaction, row, already_done=True)
        if (row.amount_cents, row.reason) != (payload.amount_cents, payload.reason):
            raise _error(
                status.HTTP_409_CONFLICT,
                "refund_in_progress",
                "Há um reembolso a meio neste pagamento com outros dados: retoma-o "
                "como estava.",
            )
        resuming = True  # a ``started`` row: finish the same refund
    else:
        _check_request(payload, transaction, lisbon_today())
        note = written_note(payload.reason, payload.note)

    if transaction.status is not TransactionStatus.CONFIRMED:
        raise _error(
            status.HTTP_409_CONFLICT,
            "not_partially_refundable",
            "Só se devolve uma parte de um pagamento pago e com bilhete.",
        )
    ticket_id = db.scalar(
        select(Ticket.id).where(
            Ticket.transaction_reference == reference,
            Ticket.payment_status != PaymentStatus.CANCELLED,
        )
    )
    if ticket_id is None:
        raise _error(
            status.HTTP_409_CONFLICT,
            "not_partially_refundable",
            "Só se devolve uma parte de um pagamento pago e com bilhete.",
        )
    if (
        transaction.provider != gateway.name
        or not transaction.provider_reference
        or not isinstance(gateway, PartRefundingGateway)
    ):
        raise _error(
            status.HTTP_409_CONFLICT,
            "not_refundable_here",
            "Este pagamento não se reembolsa daqui: faz-se no painel do fornecedor.",
        )

    if row is None:
        row = PaymentRefund(
            reference=reference,
            kind="partial",
            amount_cents=payload.amount_cents,
            reason=payload.reason,
            requested_on=payload.requested_on,
            status="started",
            client_key=client_key,
            user_id=staff.user.id,
        )
        try:
            db.add(row)
            record(
                db,
                AuditAction.PAYMENT_PARTIAL_REFUND,
                actor=staff.user,
                target_type="payment",
                target_id=reference,
                detail={
                    "reason": payload.reason,
                    **note,
                    "amount_cents": payload.amount_cents,
                    "charged_cents": transaction.amount_cents,
                    "requested_on": payload.requested_on.isoformat(),
                    "ticket_cancelled": True,
                },
            )
            db.commit()  # before Stripe: money never leaves without a record
        except IntegrityError:
            db.rollback()
            raise _error(
                status.HTTP_409_CONFLICT,
                "refund_in_progress",
                "Há um reembolso a meio neste pagamento: retoma-o antes de fazer "
                "outro.",
            ) from None
    row_id = row.id
    provider_reference = transaction.provider_reference
    charged_cents = transaction.amount_cents
    description = payment_description(ticket_tier_of(db, transaction))
    db.commit()  # no lock held while Stripe answers
    try:
        refund_id = gateway.refund_part(
            reference=reference,
            provider_reference=provider_reference,
            charged_cents=charged_cents,
            refund_cents=payload.amount_cents,
            idempotency_key=f"enei-partial-{row_id}",
            description=description,
            resuming=resuming,
        )
    except RefundOutcomeUnknownError as exc:
        # Stripe may have given the money back: the row stays ``started`` (the screen
        # offers «Retomar»), the key is not freed and nothing says it failed.
        db.rollback()
        logger.error(
            "Partial refund of %s: unknown outcome at the provider: %s", reference, exc
        )
        raise _error(
            status.HTTP_502_BAD_GATEWAY,
            "refund_outcome_unknown",
            "Não sabemos se o Stripe devolveu o dinheiro. Confirma no painel do "
            "Stripe e usa «Retomar reembolso» nesta página.",
        ) from None
    except PaymentGatewayError as exc:
        db.rollback()
        logger.warning(
            "Partial refund of %s failed at the provider: %s", reference, exc
        )
        if not resuming:
            failed = db.get(PaymentRefund, row_id)
            if failed is not None and failed.status == "started":
                failed.status = "failed"
                # Frees the key: trying again from the same screen is a new refund with
                # a new Stripe key (Stripe answers a repeated key with the same
                # failure).
                failed.client_key = f"{failed.client_key}#failed{failed.id}"[:64]
            record(
                db,
                AuditAction.PAYMENT_PARTIAL_REFUND_FAILED,
                actor=staff.user,
                target_type="payment",
                target_id=reference,
                detail={
                    "reason": payload.reason,
                    **note,
                    "amount_cents": payload.amount_cents,
                },
            )
            db.commit()
        # Resuming: the row stays ``started``. Another request of the same refund may be
        # finishing it at this very moment (a double click), and it must not be marked
        # as failed under its feet.
        raise _error(
            status.HTTP_502_BAD_GATEWAY,
            "provider_error",
            "O fornecedor não conseguiu devolver o dinheiro. O pagamento ficou como "
            "estava: tenta outra vez daqui a pouco.",
        ) from None

    # The money is back: the row and the ticket change together.
    db.refresh(transaction, with_for_update=True)
    row = db.get(PaymentRefund, row_id)
    row.status = "done"
    row.provider_refund_id = refund_id
    row.done_at = datetime.now(UTC)
    still_open = db.scalar(
        select(Ticket.id).where(
            Ticket.transaction_reference == reference,
            Ticket.payment_status != PaymentStatus.CANCELLED,
        )
    )
    if still_open is not None:
        cancel_ticket(db, still_open)  # also makes the payment ``refunded``; commits
    else:
        db.commit()
    db.refresh(transaction)
    logger.info(
        "Payment %s partially refunded (%d of %d cents, refund %s)",
        reference,
        payload.amount_cents,
        charged_cents,
        refund_id,
    )
    return _done(transaction, row, resumed=resuming)
