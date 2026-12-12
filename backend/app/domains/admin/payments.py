"""The payments of the event in the panel: a list to search and the page of one payment.

Reading needs ``payments.read``; the name of the person needs ``people.contact`` too.
The tax number and the address of a payment are not here: they are opened apart, one
person at a time and recorded, in ``GET /people/{id}/billing``. Reading is not recorded
in the audit log because nothing read here is tax data (the page of a person works the
same way).

The one thing that changes money is ``POST /{reference}/refund`` (``payments.refund``,
the password typed again, a reason from a closed list, always recorded). It uses the
same ``refund_payment`` as the command line, which is safe to repeat.
"""

import logging
import re
from datetime import UTC, datetime

from fastapi import Depends, HTTPException, Query, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.db.session import get_db
from app.domains.admin.audit import AuditAction, audited, read_only_post, record
from app.domains.admin.audit_search import (
    fold,
    fold_sql,
    limit_query_time,
    took_too_long,
)
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_any_staff,
    require_recent_password,
)
from app.domains.admin.models import PaymentRefund
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import (
    PaymentDetail,
    PaymentRefunded,
    PaymentRefundRequest,
    PaymentRefundRow,
    PaymentRow,
    PaymentsPage,
    PaymentsSearchRequest,
    PaymentStatusFilter,
)
from app.domains.payments.gateway import (
    MBWayGateway,
    PaymentGatewayError,
    RefundingGateway,
    get_mbway_gateway,
)
from app.domains.payments.models import (
    TicketTier,
    TicketTierPrice,
    Transaction,
    TransactionStatus,
)
from app.domains.payments.service import PaymentError, refund_payment
from app.domains.tickets.models import PaymentStatus, Ticket
from app.domains.users.models import User

logger = logging.getLogger(__name__)

router = AdminRouter(
    prefix="/admin/payments",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

REFERENCE_CHARS = 15
MAX_WORDS = 6
MAX_WORD_CHARS = 64
# Letters (after folding), digits and the punctuation of emails and references.
KEEP = re.compile(r"[^a-z0-9@._+\-]")
# ``closed`` in the list: the payments that ended without money.
CLOSED = (TransactionStatus.FAILED, TransactionStatus.EXPIRED)


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status_code, detail={"code": code, "message": message}
    )


def _limit(db: Session, staff: StaffSession) -> None:
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_payments", settings.RATE_LIMIT_ADMIN_PAYMENTS_PER_MINUTE, 60
            ),
        ),
        str(staff.user.id),
    )


def _can_contact(staff: StaffSession) -> bool:
    return Permission.PEOPLE_CONTACT in staff.permissions


def _words(query: str) -> list[str]:
    """The words to look for, folded (no case, no accents) and cleaned: only letters,
    digits and ``@ . _ + -`` are kept, so a word is never a wildcard or punctuation."""
    words = [KEEP.sub("", word)[:MAX_WORD_CHARS] for word in fold(query).split()]
    words = [word for word in words if word]
    if not words:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "query_empty",
            "Escreve pelo menos uma letra ou um número.",
        )
    if len(words) > MAX_WORDS:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "query_too_long",
            f"Escreve no máximo {MAX_WORDS} palavras.",
        )
    return words


def _word_matches(word: str, can_contact: bool):
    """A word is in the reference of the payment or, for whoever may see contact
    details, in the name or the email of the person. Searching a name that the reader
    may not see would tell them what it is, one guess at a time."""
    options = [func.lower(Transaction.reference).contains(word, autoescape=True)]
    if can_contact:
        options.append(fold_sql(User.name).contains(word, autoescape=True))
        options.append(func.lower(User.email).contains(word, autoescape=True))
    return or_(*options)


def _overdue(transaction: Transaction, now: datetime) -> bool:
    if transaction.status != TransactionStatus.PENDING:
        return False
    deadline = transaction.expires_at
    if deadline.tzinfo is None:
        deadline = deadline.replace(tzinfo=UTC)
    return deadline <= now


def _row_fields(
    transaction: Transaction,
    user: User,
    tier_name: str | None,
    can_contact: bool,
    now: datetime,
) -> dict:
    return {
        "reference": transaction.reference,
        "person_id": user.id,
        "person_name": user.name if can_contact else None,
        "contact_hidden": not can_contact,
        "tier_name": tier_name,
        "quantity": transaction.quantity,
        "amount_cents": transaction.amount_cents,
        "status": str(transaction.status),
        "overdue": _overdue(transaction, now),
        "created_at": transaction.created_at,
        "confirmed_at": transaction.confirmed_at,
    }


def _page(
    db: Session,
    staff: StaffSession,
    *,
    words: list[str],
    tier: TicketTier | None,
    payment_status: PaymentStatusFilter | None,
    before_id: int | None,
    limit: int,
) -> PaymentsPage:
    can_contact = _can_contact(staff)
    now = datetime.now(UTC)
    statement = (
        select(Transaction, User, TicketTierPrice.name)
        .join(User, User.id == Transaction.user_id)
        .join(TicketTierPrice, TicketTierPrice.id == Transaction.ticket_tier_id)
    )
    for word in words:
        statement = statement.where(_word_matches(word, can_contact))
    if tier is not None:
        statement = statement.where(TicketTierPrice.tier == tier)
    if payment_status == "closed":
        statement = statement.where(Transaction.status.in_(CLOSED))
    elif payment_status is not None:
        statement = statement.where(
            Transaction.status == TransactionStatus(payment_status)
        )
    if before_id is not None:
        statement = statement.where(Transaction.id < before_id)
    rows = list(db.execute(statement.order_by(Transaction.id.desc()).limit(limit + 1)))
    page = rows[:limit]
    return PaymentsPage(
        items=[
            PaymentRow(**_row_fields(transaction, user, tier_name, can_contact, now))
            for transaction, user, tier_name in page
        ],
        next_before_id=page[-1][0].id if len(rows) > limit else None,
    )


@router.get("", response_model=PaymentsPage)
def list_payments(
    tier: TicketTier | None = None,
    payment_status: PaymentStatusFilter | None = Query(default=None, alias="status"),
    before_id: int | None = None,
    limit: int = 50,
    staff: StaffSession = Depends(require(Permission.PAYMENTS_READ)),
    db: Session = Depends(get_db),
) -> PaymentsPage:
    """The list, newest payment first, with no text to search (see ``search_payments``
    for that: a name or an email never travels in a URL)."""
    _limit(db, staff)
    if not 1 <= limit <= 100 or (before_id is not None and before_id < 1):
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "invalid_page",
            "Página inválida.",
        )
    return _page(
        db,
        staff,
        words=[],
        tier=tier,
        payment_status=payment_status,
        before_id=before_id,
        limit=limit,
    )


@router.post("/search", response_model=PaymentsPage, openapi_extra=read_only_post())
def search_payments(
    payload: PaymentsSearchRequest,
    staff: StaffSession = Depends(require(Permission.PAYMENTS_READ)),
    db: Session = Depends(get_db),
) -> PaymentsPage:
    """Search by reference and, with ``people.contact``, by name and email of the
    person: every word typed must match. A ``POST`` so that what is typed travels in
    the body, not in a URL that the access logs keep. At most four seconds on
    PostgreSQL."""
    _limit(db, staff)
    words = _words(payload.q)
    limit_query_time(db)
    try:
        return _page(
            db,
            staff,
            words=words,
            tier=payload.tier,
            payment_status=payload.status,
            before_id=payload.before_id,
            limit=payload.limit,
        )
    except OperationalError as error:
        if not took_too_long(error):
            raise
        db.rollback()
        raise _error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "search_too_slow",
            "A pesquisa demorou demasiado: usa menos palavras.",
        ) from None


def _refund_rows(
    db: Session, reference: str, can_contact: bool
) -> list[PaymentRefundRow]:
    """The refunds of a payment that happened or are half way (a failed try is only in
    the audit log), oldest first. Who did it only for whoever may see names."""
    rows = db.execute(
        select(PaymentRefund, User.name)
        .outerjoin(User, User.id == PaymentRefund.user_id)
        .where(PaymentRefund.reference == reference, PaymentRefund.status != "failed")
        .order_by(PaymentRefund.id)
    )
    return [
        PaymentRefundRow(
            kind=refund.kind,
            amount_cents=refund.amount_cents,
            reason=refund.reason,
            requested_on=refund.requested_on,
            status=refund.status,
            created_at=refund.created_at,
            done_at=refund.done_at,
            by_name=name if can_contact else None,
            resume_key=(
                refund.client_key.removeprefix("partial-")
                if refund.status == "started" and refund.kind == "partial"
                else None
            ),
        )
        for refund, name in rows
    ]


@router.get("/{reference}", response_model=PaymentDetail)
def get_payment(
    reference: str,
    staff: StaffSession = Depends(require(Permission.PAYMENTS_READ)),
    db: Session = Depends(get_db),
) -> PaymentDetail:
    """The page of one payment. No tax number, address, phone, token or QR."""
    _limit(db, staff)
    if len(reference) > REFERENCE_CHARS:
        raise _error(
            status.HTTP_404_NOT_FOUND, "not_found", "Pagamento não encontrado."
        )
    row = db.execute(
        select(Transaction, User, TicketTierPrice.name)
        .join(User, User.id == Transaction.user_id)
        .join(TicketTierPrice, TicketTierPrice.id == Transaction.ticket_tier_id)
        .where(Transaction.reference == reference)
    ).first()
    if row is None:
        raise _error(
            status.HTTP_404_NOT_FOUND, "not_found", "Pagamento não encontrado."
        )
    transaction, user, tier_name = row
    ticket_status = db.scalar(
        select(Ticket.payment_status).where(
            Ticket.transaction_reference == transaction.reference
        )
    )
    return PaymentDetail(
        **_row_fields(
            transaction, user, tier_name, _can_contact(staff), datetime.now(UTC)
        ),
        provider=transaction.provider,
        provider_reference=transaction.provider_reference,
        discount_code=transaction.discount_code,
        expires_at=transaction.expires_at,
        ticket_status=str(ticket_status) if ticket_status is not None else None,
        person_linked=Permission.PEOPLE_SEARCH in staff.permissions,
        refunds=_refund_rows(db, transaction.reference, _can_contact(staff)),
    )


def payment_gateway() -> MBWayGateway:
    """The provider, or a clear 503 while payments are off."""
    try:
        return get_mbway_gateway()
    except HTTPException:
        raise _error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "payments_off",
            "Os pagamentos estão desligados: não há como devolver o dinheiro.",
        ) from None


def _refund_limit(db: Session, staff: StaffSession) -> None:
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_payments_refund", settings.RATE_LIMIT_ADMIN_REFUND_PER_MINUTE, 60
            ),
        ),
        str(staff.user.id),
    )


def _remember_full_refund(
    db: Session, reference: str, amount_cents: int, reason: str, staff: StaffSession
) -> None:
    """Leave a row for a whole refund too, so «how much went back, and when» is in one
    place. The money is already back: a failure here is logged, never shown as a failed
    refund."""
    key = f"full-{reference}"
    try:
        if db.scalar(select(PaymentRefund.id).where(PaymentRefund.client_key == key)):
            return
        now = datetime.now(UTC)
        db.add(
            PaymentRefund(
                reference=reference,
                kind="full",
                amount_cents=amount_cents,
                reason=reason,
                status="done",
                client_key=key,
                user_id=staff.user.id,
                done_at=now,
            )
        )
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        logger.exception("Could not record the refund of %s", reference)


@router.post(
    "/{reference}/refund",
    response_model=PaymentRefunded,
    openapi_extra=audited(AuditAction.PAYMENT_REFUND),
)
def refund(
    reference: str,
    payload: PaymentRefundRequest,
    staff: StaffSession = Depends(require(Permission.PAYMENTS_REFUND)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
    gateway: MBWayGateway = Depends(payment_gateway),
) -> PaymentRefunded:
    """Give the money of a payment back: ``refund_due`` or ``confirmed``.

    A confirmed payment also cancels its ticket and frees the seat (the person can buy
    again). Nobody refunds a payment of their own account. The entry is written and
    committed **before** the provider is called (money must never leave without a
    record of who asked); if the provider then fails, a second entry says so and the
    payment stays as it was. Repeating it is safe: an already refunded payment answers
    at once without a new entry, and the provider gets one idempotency key per payment.
    """
    _refund_limit(db, staff)
    if len(reference) > REFERENCE_CHARS:
        raise _error(
            status.HTTP_404_NOT_FOUND, "not_found", "Pagamento não encontrado."
        )
    transaction = db.scalar(
        select(Transaction).where(Transaction.reference == reference).with_for_update()
    )
    if transaction is None:
        raise _error(
            status.HTTP_404_NOT_FOUND, "not_found", "Pagamento não encontrado."
        )
    if transaction.user_id == staff.user.id:
        raise _error(
            status.HTTP_403_FORBIDDEN,
            "own_payment",
            "Não podes reembolsar um pagamento da tua própria conta. "
            "Pede a outra pessoa com acesso.",
        )
    amount_cents = transaction.amount_cents
    if db.scalar(
        select(PaymentRefund.id).where(
            PaymentRefund.reference == reference, PaymentRefund.status == "started"
        )
    ):
        raise _error(
            status.HTTP_409_CONFLICT,
            "refund_in_progress",
            "Há um reembolso parcial a meio neste pagamento: retoma-o primeiro.",
        )
    if transaction.status is TransactionStatus.REFUNDED:
        return PaymentRefunded(
            reference=reference,
            status=transaction.status.value,
            amount_cents=amount_cents,
            ticket_cancelled=False,
            already_refunded=True,
        )
    if transaction.status not in (
        TransactionStatus.REFUND_DUE,
        TransactionStatus.CONFIRMED,
    ):
        raise _error(
            status.HTTP_409_CONFLICT,
            "nothing_to_refund",
            "Este pagamento não chegou a ser pago: não há dinheiro para devolver.",
        )
    if (
        transaction.provider != gateway.name
        or not transaction.provider_reference
        or not isinstance(gateway, RefundingGateway)
    ):
        raise _error(
            status.HTTP_409_CONFLICT,
            "not_refundable_here",
            "Este pagamento não se reembolsa daqui: faz-se no painel do fornecedor.",
        )
    ticket_cancelled = (
        db.scalar(
            select(Ticket.id).where(
                Ticket.transaction_reference == reference,
                Ticket.payment_status != PaymentStatus.CANCELLED,
            )
        )
        is not None
    )
    detail = {
        "reason": payload.reason,
        "amount_cents": amount_cents,
        "ticket_cancelled": ticket_cancelled,
    }
    record(
        db,
        AuditAction.PAYMENT_REFUND,
        actor=staff.user,
        target_type="payment",
        target_id=reference,
        detail=detail,
    )
    db.commit()
    try:
        refunded = refund_payment(db, reference, gateway)
    except PaymentGatewayError as exc:
        db.rollback()
        logger.warning("Refund of %s failed at the provider: %s", reference, exc)
        record(
            db,
            AuditAction.PAYMENT_REFUND_FAILED,
            actor=staff.user,
            target_type="payment",
            target_id=reference,
            detail={"reason": payload.reason, "amount_cents": amount_cents},
        )
        db.commit()
        raise _error(
            status.HTTP_502_BAD_GATEWAY,
            "provider_error",
            "O fornecedor não conseguiu devolver o dinheiro. O pagamento ficou como "
            "estava: tenta outra vez daqui a pouco.",
        ) from None
    except PaymentError as exc:
        db.rollback()
        raise _error(
            exc.status_code, "nothing_to_refund", "Este pagamento já não se reembolsa."
        ) from None
    _remember_full_refund(db, reference, amount_cents, payload.reason, staff)
    return PaymentRefunded(
        reference=reference,
        status=refunded.status.value,
        amount_cents=amount_cents,
        ticket_cancelled=ticket_cancelled,
        already_refunded=False,
    )
