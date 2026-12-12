"""Export the payments of a range of days to a CSV for the invoices.

Every row carries the name, email, phone, address and tax number of the payer: it is
the most personal thing the panel gives out in one go, so it needs ``billing.export``,
the password again, a low limit per hour, and it is **recorded before the file is
sent**. Nothing is kept on the server (the file is built for the answer and gone), a
cell that a spreadsheet could read as a formula is neutralised, and a range with too
many rows is refused instead of being cut short.
"""

import csv
import io
from collections.abc import Iterator
from datetime import date, datetime
from zoneinfo import ZoneInfo

from fastapi import Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.db.session import get_db
from app.domains.admin.audit import AuditAction, audited, record
from app.domains.admin.audit_search import _day_range
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_any_staff,
    require_recent_password,
)
from app.domains.admin.models import PaymentRefund
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import BillingExportRequest
from app.domains.payments.models import (
    TicketTierPrice,
    Transaction,
    TransactionStatus,
)
from app.domains.users.models import User

router = AdminRouter(
    prefix="/admin/billing",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

LISBON = ZoneInfo("Europe/Lisbon")
MAX_DAYS = 366
MAX_ROWS = 10_000
# What a payment that received money can be: the ones that never did (waiting, failed,
# expired) have nothing to invoice.
EXPORTED = (
    TransactionStatus.CONFIRMED,
    TransactionStatus.REFUND_DUE,
    TransactionStatus.REFUNDED,
)
STATUS_TEXT = {
    TransactionStatus.CONFIRMED: "Confirmado",
    TransactionStatus.REFUND_DUE: "A reembolsar",
    TransactionStatus.REFUNDED: "Reembolsado",
}
PART_TEXT = "Reembolsado em parte"
HEADER = (
    "referencia",
    "data_pagamento",
    "estado",
    "modalidade",
    "quantidade",
    "valor_eur",
    "codigo_desconto",
    "nome",
    "email",
    "telefone",
    "morada",
    "codigo_postal",
    "localidade",
    "nif",
    "fornecedor",
    "reembolsado_eur",
)
# A cell that starts like this is read by a spreadsheet as a formula.
FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r", "\n")


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status_code, detail={"code": code, "message": message}
    )


def cell(value: object) -> str:
    """Text for a CSV cell that a spreadsheet will not run: the name, the address and
    the rest were typed by the buyer."""
    text = "" if value is None else str(value)
    return f"'{text}" if text.startswith(FORMULA_STARTS) else text


def euros(cents: int) -> str:
    return f"{cents / 100:.2f}".replace(".", ",")


def _stamp(moment: datetime) -> str:
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=ZoneInfo("UTC"))
    return moment.astimezone(LISBON).strftime("%Y-%m-%d %H:%M")


def _rows(db: Session, first: date, last: date) -> list[tuple]:
    start, _ = _day_range(first)
    _, end = _day_range(last)
    # What the panel gave back, payment by payment (a part, or all of it): an invoice
    # of a payment refunded in part must not be credited in full.
    given_back = (
        select(
            PaymentRefund.reference.label("reference"),
            func.sum(PaymentRefund.amount_cents).label("cents"),
        )
        .where(PaymentRefund.status == "done")
        .group_by(PaymentRefund.reference)
        .subquery()
    )
    return list(
        db.execute(
            select(Transaction, User, TicketTierPrice.name, given_back.c.cents)
            .join(User, User.id == Transaction.user_id)
            .join(TicketTierPrice, TicketTierPrice.id == Transaction.ticket_tier_id)
            .outerjoin(given_back, given_back.c.reference == Transaction.reference)
            .where(
                Transaction.status.in_(EXPORTED),
                Transaction.confirmed_at >= start,
                Transaction.confirmed_at < end,
            )
            .order_by(Transaction.confirmed_at, Transaction.id)
            .limit(MAX_ROWS + 1)
        )
    )


def _line(values: list) -> bytes:
    buffer = io.StringIO()
    csv.writer(buffer, delimiter=";", lineterminator="\r\n").writerow(values)
    return buffer.getvalue().encode()


def _csv(rows: list[tuple]) -> Iterator[bytes]:
    """The file: a byte-order mark (Excel then reads the accents), ``;`` as the
    separator and a comma for the cents, as a Portuguese spreadsheet expects."""
    yield "\ufeff".encode()
    yield _line(list(HEADER))
    for transaction, user, tier, given_back in rows:
        # «Reembolsado» is all of it; a part is said as such, with the value.
        in_part = (
            transaction.status is TransactionStatus.REFUNDED
            and given_back is not None
            and given_back < transaction.amount_cents
        )
        yield _line(
            [
                cell(transaction.reference),
                _stamp(transaction.confirmed_at),
                PART_TEXT if in_part else STATUS_TEXT[transaction.status],
                cell(tier),
                transaction.quantity,
                euros(transaction.amount_cents),
                cell(transaction.discount_code),
                cell(user.name),
                cell(user.email),
                cell(transaction.phone),
                cell(transaction.billing_street),
                cell(transaction.billing_postal_code),
                cell(transaction.billing_city),
                cell(transaction.nif),
                cell(transaction.provider),
                "" if given_back is None else euros(given_back),
            ]
        )


@router.post("/export", openapi_extra=audited(AuditAction.BILLING_EXPORT))
def export_payments(
    payload: BillingExportRequest,
    staff: StaffSession = Depends(require(Permission.BILLING_EXPORT)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
) -> StreamingResponse:
    """The payments that received money in a range of days, as a CSV.

    By the day the money arrived (the day of the invoice), Lisbon time, both ends
    included. The entry (the range and the number of rows, never anyone's data) is
    committed before the file is sent. An empty range answers ``404`` and leaves no
    entry: nothing was opened.
    """
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_billing_export",
                settings.RATE_LIMIT_ADMIN_BILLING_EXPORT_PER_HOUR,
                3600,
            ),
        ),
        str(staff.user.id),
    )
    first, last = payload.from_day, payload.to_day
    if last < first:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "range_invalid",
            "A data final não pode ser antes da inicial.",
        )
    if (last - first).days + 1 > MAX_DAYS:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "range_too_long",
            f"O intervalo pode ter no máximo {MAX_DAYS} dias.",
        )
    rows = _rows(db, first, last)
    if not rows:
        raise _error(
            status.HTTP_404_NOT_FOUND,
            "nothing_to_export",
            "Não há pagamentos neste intervalo.",
        )
    if len(rows) > MAX_ROWS:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "too_many_rows",
            f"Há mais de {MAX_ROWS} pagamentos neste intervalo: escolhe um menor.",
        )
    record(
        db,
        AuditAction.BILLING_EXPORT,
        actor=staff.user,
        target_type="billing_export",
        target_id=f"{first.isoformat()}..{last.isoformat()}",
        detail={"from": first.isoformat(), "to": last.isoformat(), "rows": len(rows)},
    )
    db.commit()
    return StreamingResponse(
        _csv(rows),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": (
                f'attachment; filename="pagamentos-{first.isoformat()}_'
                f'{last.isoformat()}.csv"'
            ),
            "Cache-Control": "no-store",
            "X-Rows": str(len(rows)),
        },
    )
