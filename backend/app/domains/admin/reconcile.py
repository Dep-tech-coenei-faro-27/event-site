"""«Conferir com o Stripe»: compare what Stripe received with what the site counted.

The logic is ``app.domains.payments.reconcile`` (the same one the command line runs);
here it gets a door for the treasurer. It only reads: nothing at Stripe and no payment
of the site is changed, and the result of each run is kept (``ReconcileRun``) so opening
the page never calls Stripe. A run reads every page of the account's payments, so it
needs the password again and is limited to a few an hour.
"""

import logging
from collections.abc import Callable
from datetime import UTC, datetime

from fastapi import Depends, HTTPException, status
from sqlalchemy import func, select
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
from app.domains.admin.models import PaymentRefund, ReconcileRun
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import (
    ReconcileFinding,
    ReconcileLatest,
    ReconcileRunOut,
    ReconcileRunSummary,
    ReconcileTotals,
)
from app.domains.payments import reconcile as engine
from app.domains.payments.gateway import PaymentGatewayError, StripeMBWayGateway
from app.domains.users.models import User

logger = logging.getLogger(__name__)

router = AdminRouter(
    prefix="/admin/payments/reconcile",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

# Findings kept per run; the counts are always complete.
MAX_FINDINGS = 500
PREVIOUS_RUNS = 10

StripeReader = Callable[[str, dict | None], dict]


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status_code, detail={"code": code, "message": message}
    )


def stripe_reader() -> StripeReader:
    """Reads Stripe (GET only), or a clear 503 where there is no Stripe to read."""
    if (
        settings.PAYMENTS_MODE != "live"
        or settings.PAYMENTS_PROVIDER != "stripe"
        or not settings.STRIPE_SECRET_KEY
    ):
        raise _error(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "stripe_not_configured",
            "Não há ligação ao Stripe neste ambiente: não há nada para conferir.",
        )
    return StripeMBWayGateway(
        secret_key=settings.STRIPE_SECRET_KEY,
        timeout_seconds=settings.MBWAY_TIMEOUT_SECONDS,
        api_version=settings.STRIPE_API_VERSION,
    ).read


def _finding(row: engine.Row) -> dict:
    return ReconcileFinding(
        level="problem" if row.result == "PROBLEM" else "info",
        kind=row.kind,
        recent=row.recent,
        reference=row.reference,
        payment_intent=row.payment_intent,
        site_status=row.site_status,
        site_amount_cents=row.site_amount_cents,
        stripe_status=row.stripe_status,
        stripe_amount_cents=row.stripe_amount_cents,
        stripe_refunded_cents=row.stripe_refunded_cents,
    ).model_dump(exclude={"is_new"})


def _ran_by(db: Session, user_id: int | None) -> str | None:
    return db.scalar(select(User.name).where(User.id == user_id)) if user_id else None


def _summary(db: Session, run: ReconcileRun) -> ReconcileRunSummary:
    return ReconcileRunSummary(
        id=run.id,
        ran_at=run.ran_at,
        ran_by=_ran_by(db, run.user_id),
        problems=run.problem_count,
        infos=run.info_count,
    )


def _key(finding: dict) -> tuple[str, str]:
    return (finding["reference"] or finding["payment_intent"], finding["kind"])


def _out(db: Session, run: ReconcileRun) -> ReconcileRunOut:
    """The run as the panel reads it, with what is new since the run before."""
    totals = {key: int(run.totals.get(key, 0)) for key in ReconcileTotals.model_fields}
    before = db.scalar(
        select(ReconcileRun)
        .where(ReconcileRun.id < run.id)
        .order_by(ReconcileRun.id.desc())
        .limit(1)
    )
    # A cut-off earlier run would call something new that it merely did not keep.
    compared = before if before is not None and not before.findings_left_out else None
    known = {_key(item) for item in compared.findings} if compared else set()
    findings = [
        ReconcileFinding(
            **item, is_new=compared is not None and _key(item) not in known
        )
        for item in run.findings
    ]
    return ReconcileRunOut(
        **_summary(db, run).model_dump(),
        totals=ReconcileTotals(**totals),
        findings=findings,
        compared_with=compared.ran_at if compared else None,
        findings_left_out=run.findings_left_out,
    )


def refunded_cents(db: Session) -> dict[str, int]:
    """What the site recorded as given back for each payment that has a partial or a
    registered refund done (a whole refund is judged by its state, as before)."""
    rows = db.execute(
        select(PaymentRefund.reference, func.sum(PaymentRefund.amount_cents))
        .where(
            PaymentRefund.status == "done",
            PaymentRefund.kind.in_(("partial", "registered")),
        )
        .group_by(PaymentRefund.reference)
    )
    return {reference: int(total) for reference, total in rows}


@router.post(
    "",
    response_model=ReconcileRunOut,
    openapi_extra=audited(AuditAction.PAYMENT_RECONCILE),
)
def run_reconcile(
    staff: StaffSession = Depends(require(Permission.PAYMENTS_RECONCILE)),
    _recent: StaffSession = Depends(require_recent_password),
    db: Session = Depends(get_db),
    read: StripeReader = Depends(stripe_reader),
) -> ReconcileRunOut:
    """Read every payment of Stripe, compare with the site and keep the result.

    Synchronous (a few seconds for some thousands of payments). If Stripe cannot be
    read, 502 and nothing is stored. Changes nothing at Stripe or in the payments.
    """
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_reconcile", settings.RATE_LIMIT_ADMIN_RECONCILE_PER_HOUR, 3600
            ),
        ),
        str(staff.user.id),
    )
    # Do not hold a connection (and its transaction) while Stripe is read.
    db.commit()
    started = datetime.now(UTC)
    try:
        intents = engine.fetch_intents(read, since=None, fees=False)
    except PaymentGatewayError as exc:
        logger.warning("Reconcile: Stripe could not be read: %s", exc)
        raise _error(
            status.HTTP_502_BAD_GATEWAY,
            "stripe_read_failed",
            "Não foi possível ler o Stripe. Não ficou nada guardado: tenta outra vez "
            "daqui a pouco.",
        ) from None
    # The site is read after Stripe: a payment confirmed meanwhile is in both.
    transactions = engine.load_transactions(db, None)
    report = engine.reconcile(
        intents,
        transactions,
        engine.load_tiers(db),
        now=started,
        registered=refunded_cents(db),
    )

    wanted = report.problems + report.infos
    kept = [_finding(row) for row in wanted[:MAX_FINDINGS]]
    totals = engine.totals(report)
    run = ReconcileRun(
        user_id=staff.user.id,
        totals={key: int(value) for key, value in totals.items()},
        problem_count=len(report.problems),
        info_count=len(report.infos),
        findings=kept,
        findings_left_out=len(wanted) - len(kept),
    )
    db.add(run)
    db.flush()
    record(
        db,
        AuditAction.PAYMENT_RECONCILE,
        actor=staff.user,
        target_type="reconcile_run",
        target_id=run.id,
        detail={"problems": run.problem_count, "infos": run.info_count},
    )
    db.commit()
    db.refresh(run)
    return _out(db, run)


@router.get("/latest", response_model=ReconcileLatest)
def latest_reconcile(
    _staff: StaffSession = Depends(require(Permission.PAYMENTS_RECONCILE)),
    db: Session = Depends(get_db),
) -> ReconcileLatest:
    """The last stored result and the earlier ones' dates. Never calls Stripe."""
    runs = list(
        db.scalars(
            select(ReconcileRun)
            .order_by(ReconcileRun.ran_at.desc(), ReconcileRun.id.desc())
            .limit(PREVIOUS_RUNS + 1)
        )
    )
    return ReconcileLatest(
        latest=_out(db, runs[0]) if runs else None,
        previous=[_summary(db, run) for run in runs[1:]],
    )
