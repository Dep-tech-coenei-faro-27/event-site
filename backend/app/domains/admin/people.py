"""The people of the event in the panel: a list to search, the page of one person, the
tax data (opened apart, and recorded) and the correction of a name.

What a person's page holds is facts about their account, ticket, payments and student
proof, never the proof file, a token or a hash. The tax number and the address of the
payments are not in the list nor in the page: ``GET /people/{id}/billing`` gives them to
whoever holds ``billing.read`` and records that they were opened. Name, email and phone
need ``people.contact``. The staff can correct a name and nothing else of an account:
an email changed by someone else, plus a new password asked for, would hand over the
account (decided on 4/12).
"""

import math
from datetime import UTC, date, datetime, timedelta

from fastapi import Depends, HTTPException, Query, status
from sqlalchemy import ColumnElement, case, exists, false, func, or_, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.email.outbox import enqueue_email
from app.core.email.templates import VERIFICATION_EMAIL_SUBJECT
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.db.session import get_db
from app.domains.admin.audit import (
    AuditAction,
    audited,
    read_only_post,
    record,
    record_sensitive_read,
)
from app.domains.admin.audit_search import limit_query_time, took_too_long
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_any_staff,
)
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import (
    PeoplePage,
    PeopleSearchRequest,
    PersonAccount,
    PersonBilling,
    PersonBillingItem,
    PersonDetail,
    PersonEmailQueued,
    PersonNameFix,
    PersonNameFixed,
    PersonPayment,
    PersonProof,
    PersonRow,
    PersonStudent,
    PersonTicket,
    PersonTimelineEntry,
    TicketStatusFilter,
)
from app.domains.admin.search_terms import (
    KEEP_CONTACT_TEXT,
    SearchError,
    Term,
    between,
    date_value_ranges,
    fold_sql,
    minute_between,
    read_terms,
    time_bounds,
)
from app.domains.auth.service import build_verification_message
from app.domains.payments.models import TicketTier, TicketTierPrice, Transaction
from app.domains.payments.service import queue_ticket_email_again
from app.domains.students.models import (
    ProofEventKind,
    StudentProof,
    StudentProofEvent,
)
from app.domains.tickets.models import PaymentStatus, Ticket
from app.domains.users.dietary import ticket_dietary
from app.domains.users.models import StudentVerificationStatus, User

router = AdminRouter(
    prefix="/admin/people",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

# The same email is not sent to the same person twice within this time, whoever asks.
RESEND_WAIT = timedelta(minutes=10)

# What can come before ``=`` or ``:`` in the search box, in Portuguese and in English.
FIELDS = {
    "nome": "name",
    "name": "name",
    "email": "email",
    "telefone": "phone",
    "phone": "phone",
    "ref": "ref",
    "referencia": "ref",
    "reference": "ref",
    "data": "date",
    "date": "date",
    "hora": "time",
    "time": "time",
}
KINDS = {"date": "date", "time": "time"}
# Only for whoever may see contact details: searching what you may not read would tell
# you what it is, one guess at a time.
CONTACT_FIELDS = frozenset({"name", "email", "phone"})
# The events of a proof that say something to a person reading the timeline.
TIMELINE_PROOF_EVENTS = {
    ProofEventKind.SUBMITTED,
    ProofEventKind.AUTO_VERIFIED,
    ProofEventKind.APPROVED,
    ProofEventKind.REJECTED,
}


def _error(status_code: int, code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status_code, detail={"code": code, "message": message}
    )


def _limit(db: Session, staff: StaffSession) -> None:
    enforce_rate_limit(
        db,
        (RateLimit("admin_people", settings.RATE_LIMIT_ADMIN_PEOPLE_PER_MINUTE, 60),),
        str(staff.user.id),
    )


def _limit_billing(db: Session, staff: StaffSession) -> None:
    """Tax data is opened one person at a time, and each opening is recorded: a lower
    ceiling than for the rest, so that a stolen session cannot read them all quickly."""
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_people_billing",
                settings.RATE_LIMIT_ADMIN_BILLING_PER_MINUTE,
                60,
            ),
        ),
        str(staff.user.id),
    )


def _limit_resend(db: Session, staff: StaffSession) -> None:
    """Emails sent again: a ceiling per account of staff, on top of the wait per person,
    so that a stolen session cannot fill the queue with many different people."""
    enforce_rate_limit(
        db,
        (
            RateLimit(
                "admin_people_resend",
                settings.RATE_LIMIT_ADMIN_RESEND_PER_MINUTE,
                60,
            ),
        ),
        str(staff.user.id),
    )


def _can_contact(staff: StaffSession) -> bool:
    return Permission.PEOPLE_CONTACT in staff.permissions


def _terms(query: str, can_contact: bool) -> list[Term]:
    """What was typed, as terms (see ``search_terms.read_terms``)."""
    try:
        return read_terms(
            query,
            FIELDS,
            KINDS,
            text_keep=KEEP_CONTACT_TEXT,
            restricted=CONTACT_FIELDS,
            allowed=can_contact,
        )
    except SearchError as error:
        raise _error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, error.code, error.message
        ) from None


def _word_matches(word: str, can_contact: bool):
    """A word is in the reference of a payment or, for whoever may see contact details
    (name, email, phone), in the name, the email or the phone. Searching a name that
    the reader may not see would tell them what it is, one guess at a time."""
    options = [
        exists().where(
            Transaction.user_id == User.id,
            func.lower(Transaction.reference).contains(word, autoescape=True),
        ),
    ]
    if can_contact:
        options.append(fold_sql(User.name).contains(word, autoescape=True))
        options.append(func.lower(User.email).contains(word, autoescape=True))
        options.append(
            func.replace(User.phone, " ", "").contains(word, autoescape=True)
        )
    return or_(*options)


def _reference_hit(word: str) -> ColumnElement[bool]:
    return exists().where(
        Transaction.user_id == User.id,
        func.lower(Transaction.reference).contains(word, autoescape=True),
    )


def _term_matches(
    term: Term, db: Session, can_contact: bool, today: date
) -> ColumnElement[bool]:
    word = term.value
    if term.field is None:
        return _word_matches(word, can_contact)
    if not word:  # a field whose value had nothing usable in it matches nothing
        return false()
    match term.field:
        case "ref":
            return _reference_hit(word)
        case "name":
            return fold_sql(User.name).contains(word, autoescape=True)
        case "email":
            return func.lower(User.email).contains(word, autoescape=True)
        case "phone":
            digits = word.replace(" ", "")
            return func.replace(User.phone, " ", "").contains(digits, autoescape=True)
        case "date":
            return between(User.created_at, date_value_ranges(word, today))
        case _:  # "time"
            return minute_between(db, User.created_at, time_bounds(word))


def _shown_ticket_id():
    """The ticket a line shows: the live one, else the latest cancelled one."""
    return (
        select(Ticket.id)
        .where(Ticket.user_id == User.id)
        .order_by(
            case((Ticket.payment_status == PaymentStatus.CANCELLED, 1), else_=0),
            Ticket.id.desc(),
        )
        .limit(1)
        .correlate(User)
        .scalar_subquery()
    )


def _row(user: User, ticket: Ticket | None, can_contact: bool) -> PersonRow:
    return PersonRow(
        id=user.id,
        name=user.name if can_contact else None,
        email=user.email if can_contact else None,
        contact_hidden=not can_contact,
        ticket_tier=str(ticket.ticket_tier) if ticket and ticket.ticket_tier else None,
        ticket_status=str(ticket.payment_status) if ticket else None,
        student_status=str(user.student_verification_status),
        email_verified=user.is_verified,
        is_active=user.is_active,
        created_at=user.created_at,
    )


def _page(
    db: Session,
    staff: StaffSession,
    *,
    terms: list[Term],
    tier: TicketTier | None,
    ticket_status: TicketStatusFilter | None,
    student: StudentVerificationStatus | None,
    before_id: int | None,
    limit: int,
) -> PeoplePage:
    can_contact = _can_contact(staff)
    statement = select(User, Ticket).outerjoin(Ticket, Ticket.id == _shown_ticket_id())
    today = datetime.now(UTC).date()
    for term in terms:
        statement = statement.where(_term_matches(term, db, can_contact, today))
    if tier is not None:
        statement = statement.where(Ticket.ticket_tier == tier)
    if ticket_status == "none":
        statement = statement.where(Ticket.id.is_(None))
    elif ticket_status is not None:
        statement = statement.where(Ticket.payment_status == ticket_status)
    if student is not None:
        statement = statement.where(User.student_verification_status == student)
    if before_id is not None:
        statement = statement.where(User.id < before_id)
    rows = list(db.execute(statement.order_by(User.id.desc()).limit(limit + 1)))
    page = rows[:limit]
    return PeoplePage(
        items=[_row(user, ticket, can_contact) for user, ticket in page],
        next_before_id=page[-1][0].id if len(rows) > limit else None,
    )


@router.get("", response_model=PeoplePage)
def list_people(
    tier: TicketTier | None = None,
    ticket_status: TicketStatusFilter | None = Query(default=None, alias="status"),
    student: StudentVerificationStatus | None = None,
    before_id: int | None = None,
    limit: int = 50,
    staff: StaffSession = Depends(require(Permission.PEOPLE_SEARCH)),
    db: Session = Depends(get_db),
) -> PeoplePage:
    """The list, newest account first, with no text to search (see ``search_people``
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
        terms=[],
        tier=tier,
        ticket_status=ticket_status,
        student=student,
        before_id=before_id,
        limit=limit,
    )


@router.post("/search", response_model=PeoplePage, openapi_extra=read_only_post())
def search_people(
    payload: PeopleSearchRequest,
    staff: StaffSession = Depends(require(Permission.PEOPLE_SEARCH)),
    db: Session = Depends(get_db),
) -> PeoplePage:
    """Search by name, reference of a payment and, with ``people.contact``, email and
    phone, or by ``field=value`` (``data=``, ``hora=``, ``ref=`` and, with
    ``people.contact``, ``nome=``, ``email=`` and ``telefone=``): every term typed must
    match. A ``POST`` so that what is typed travels in the
    body, not in a URL that the access logs keep. At most four seconds on PostgreSQL."""
    _limit(db, staff)
    terms = _terms(payload.q, _can_contact(staff))
    limit_query_time(db)
    try:
        return _page(
            db,
            staff,
            terms=terms,
            tier=payload.tier,
            ticket_status=payload.status,
            student=payload.student,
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


def _person(db: Session, person_id: int) -> User:
    user = db.get(User, person_id)
    if user is None:
        raise _error(status.HTTP_404_NOT_FOUND, "not_found", "Pessoa não encontrada.")
    return user


@router.get("/{person_id}", response_model=PersonDetail)
def get_person(
    person_id: int,
    staff: StaffSession = Depends(require(Permission.PEOPLE_SEARCH)),
    db: Session = Depends(get_db),
) -> PersonDetail:
    """The page of one person. No tax number, address, proof file or token."""
    _limit(db, staff)
    user = _person(db, person_id)
    can_contact = _can_contact(staff)

    tickets = list(
        db.scalars(
            select(Ticket).where(Ticket.user_id == user.id).order_by(Ticket.id.desc())
        )
    )
    # Money (amounts, discount code, references) is the treasurer's: whoever cannot read
    # payments sees the ticket and its state, and no payment at all.
    can_see_payments = Permission.PAYMENTS_READ in staff.permissions
    payments = (
        [
            (transaction, tier_name)
            for transaction, tier_name in db.execute(
                select(Transaction, TicketTierPrice.name)
                .join(TicketTierPrice, TicketTierPrice.id == Transaction.ticket_tier_id)
                .where(Transaction.user_id == user.id)
                .order_by(Transaction.id.desc())
            )
        ]
        if can_see_payments
        else []
    )
    proof = db.scalars(
        select(StudentProof)
        .where(StudentProof.user_id == user.id)
        .order_by(StudentProof.id.desc())
        .limit(1)
    ).first()
    events = list(
        db.scalars(
            select(StudentProofEvent)
            .join(StudentProof, StudentProof.id == StudentProofEvent.proof_id)
            .where(
                StudentProof.user_id == user.id,
                StudentProofEvent.kind.in_(TIMELINE_PROOF_EVENTS),
            )
        )
    )

    moments: list[tuple] = [
        (user.created_at, "account_created"),
        (user.email_verified_at, "email_verified"),
    ]
    for transaction, _tier in payments:
        moments.append((transaction.created_at, "payment_started"))
        moments.append((transaction.confirmed_at, "payment_confirmed"))
    for ticket in tickets:
        moments.append((ticket.paid_at, "ticket_paid"))
        moments.append((ticket.checked_in_at, "checked_in"))
        moments.append((ticket.cancelled_at, "ticket_cancelled"))
    for event in events:
        moments.append((event.created_at, f"proof_{event.kind}"))

    meals = (
        ticket_dietary(db, user.id)
        if Permission.MEALS_READ in staff.permissions
        else None
    )
    may_resend = Permission.PEOPLE_RESEND_EMAIL in staff.permissions
    return PersonDetail(
        resend_verification_after=(
            _resend_available_at(db, user.id, "verification") if may_resend else None
        ),
        resend_ticket_after=(
            _resend_available_at(db, user.id, "ticket") if may_resend else None
        ),
        id=user.id,
        contact_hidden=not can_contact,
        payments_hidden=not can_see_payments,
        account=PersonAccount(
            name=user.name if can_contact else None,
            email=user.email if can_contact else None,
            phone=user.phone if can_contact else None,
            email_verified=user.is_verified,
            email_verified_at=user.email_verified_at,
            is_active=user.is_active,
            created_at=user.created_at,
            terms_version=user.term_version,
            terms_accepted_at=user.terms_accepted_at,
        ),
        tickets=[
            PersonTicket(
                id=ticket.id,
                tier=str(ticket.ticket_tier) if ticket.ticket_tier else None,
                status=str(ticket.payment_status),
                paid_at=ticket.paid_at,
                checked_in_at=ticket.checked_in_at,
                shirt_size=str(ticket.shirt_size) if ticket.shirt_size else None,
                created_at=ticket.created_at,
                dietary=meals[1] if meals and meals[0] == ticket.id else None,
            )
            for ticket in tickets
        ],
        student=PersonStudent(
            status=str(user.student_verification_status),
            verified_at=user.student_verified_at,
            proof=PersonProof(
                status=str(proof.status),
                submitted_at=proof.submitted_at,
                decided_at=proof.decided_at,
            )
            if proof
            else None,
        ),
        payments=[
            PersonPayment(
                reference=transaction.reference,
                tier_name=tier_name,
                amount_cents=transaction.amount_cents,
                quantity=transaction.quantity,
                status=str(transaction.status),
                discount_code=transaction.discount_code,
                created_at=transaction.created_at,
                confirmed_at=transaction.confirmed_at,
            )
            for transaction, tier_name in payments
        ],
        timeline=[
            PersonTimelineEntry(at=at, kind=kind)
            for at, kind in sorted(
                ((at, kind) for at, kind in moments if at is not None),
                key=lambda moment: moment[0],
                reverse=True,
            )
        ],
    )


@router.get("/{person_id}/billing", response_model=PersonBilling)
def get_person_billing(
    person_id: int,
    staff: StaffSession = Depends(require(Permission.BILLING_READ)),
    db: Session = Depends(get_db),
) -> PersonBilling:
    """The tax number and the address of the payments of a person. Every opening is
    recorded, and confirmed before answering: these are the data the page does not
    carry."""
    _limit(db, staff)
    _limit_billing(db, staff)
    _person(db, person_id)
    items = [
        PersonBillingItem(
            reference=transaction.reference,
            nif=transaction.nif,
            street=transaction.billing_street,
            postal_code=transaction.billing_postal_code,
            city=transaction.billing_city,
        )
        for transaction in db.scalars(
            select(Transaction)
            .where(Transaction.user_id == person_id)
            .order_by(Transaction.id.desc())
        )
    ]
    record_sensitive_read(
        db,
        actor=staff.user,
        target_type="user",
        target_id=person_id,
        fields=["billing_address", "billing_nif"],
    )
    return PersonBilling(items=items)


@router.patch(
    "/{person_id}",
    response_model=PersonNameFixed,
    openapi_extra=audited(AuditAction.PEOPLE_FIX_NAME),
)
def fix_name(
    person_id: int,
    payload: PersonNameFix,
    staff: StaffSession = Depends(require(Permission.PEOPLE_FIX_NAME)),
    db: Session = Depends(get_db),
) -> PersonNameFixed:
    """Correct the name of an account, and nothing else of it. The entry says that a
    name was corrected, never the old or the new one. Saying the same name again
    changes nothing and leaves no entry."""
    _limit(db, staff)
    # Whoever cannot see a name cannot correct it either: "unchanged" would tell them
    # whether a guess is right.
    if not _can_contact(staff):
        raise _error(
            status.HTTP_403_FORBIDDEN,
            "contact_required",
            "Sem ver os contactos desta conta não podes corrigir-lhe o nome.",
        )
    user = _person(db, person_id)
    if user.name == payload.name:
        return PersonNameFixed(id=user.id, changed=False)
    user.name = payload.name
    record(
        db,
        AuditAction.PEOPLE_FIX_NAME,
        actor=staff.user,
        target_type="user",
        target_id=user.id,
        detail={"fields": ["name"]},
    )
    db.commit()
    return PersonNameFixed(id=user.id, changed=True)


def _lock_person(db: Session, person_id: int) -> User:
    """The person, locked until the answer: two clicks at once (or two people of the
    staff) are served one after the other, so the wait below cannot be skipped."""
    user = db.scalar(select(User).where(User.id == person_id).with_for_update())
    if user is None:
        raise _error(status.HTTP_404_NOT_FOUND, "not_found", "Pessoa não encontrada.")
    return user


def _resend_available_at(db: Session, user_id: int, kind: str) -> datetime | None:
    """When an email of this kind can be sent again to this person, or ``None`` if it
    can be now. Counted in the log of actions, not in memory: it holds across restarts
    and across the staff, whoever sent the last one."""
    now = datetime.now(UTC)
    recent = db.execute(
        select(AdminAuditLog.at, AdminAuditLog.detail).where(
            AdminAuditLog.action == AuditAction.PEOPLE_RESEND_EMAIL.value,
            AdminAuditLog.target_type == "user",
            AdminAuditLog.target_id == str(user_id),
            AdminAuditLog.at >= now - RESEND_WAIT,
        )
    ).all()
    moments = [
        at if at.tzinfo else at.replace(tzinfo=UTC)
        for at, detail in recent
        if detail.get("kind") == kind
    ]
    if not moments:
        return None
    return max(moments) + RESEND_WAIT


def _refuse_if_sent_lately(db: Session, user: User, kind: str) -> None:
    """429 if an email of this kind was sent again to this person in the last minutes,
    by anyone."""
    available_at = _resend_available_at(db, user.id, kind)
    if available_at is None:
        return
    seconds = max(1, math.ceil((available_at - datetime.now(UTC)).total_seconds()))
    minutes = math.ceil(seconds / 60)
    unit = "minuto" if minutes == 1 else "minutos"
    exc = _error(
        status.HTTP_429_TOO_MANY_REQUESTS,
        "resend_too_soon",
        f"Este email já foi enviado há pouco. Tenta outra vez dentro de {minutes} "
        f"{unit}.",
    )
    exc.headers = {"Retry-After": str(seconds)}
    raise exc


def _queue_resend(
    db: Session, staff: StaffSession, user: User, kind: str, send
) -> PersonEmailQueued:
    """Record the resend, then queue the email: the queue commits both together. If
    either fails nothing is kept, so an email is never sent without its entry."""
    entry = record(
        db,
        AuditAction.PEOPLE_RESEND_EMAIL,
        actor=staff.user,
        target_type="user",
        target_id=user.id,
        detail={"kind": kind},
    )
    send(f"resend-{kind}:{user.id}:{entry.id}")
    return PersonEmailQueued()


@router.post(
    "/{person_id}/resend-verification",
    response_model=PersonEmailQueued,
    openapi_extra=audited(AuditAction.PEOPLE_RESEND_EMAIL),
)
def resend_verification(
    person_id: int,
    staff: StaffSession = Depends(require(Permission.PEOPLE_RESEND_EMAIL)),
    db: Session = Depends(get_db),
) -> PersonEmailQueued:
    """Send the verification email again, to the address of the account and nowhere
    else. The answer never carries the link: whoever asks cannot verify the account."""
    _limit(db, staff)
    _limit_resend(db, staff)
    user = _lock_person(db, person_id)
    if not user.is_active:
        raise _error(
            status.HTTP_409_CONFLICT,
            "account_inactive",
            "Esta conta está desativada.",
        )
    if user.is_verified:
        raise _error(
            status.HTTP_409_CONFLICT,
            "already_verified",
            "Esta conta já tem o email verificado.",
        )
    _refuse_if_sent_lately(db, user, "verification")
    html, text = build_verification_message(user)

    def send(key: str) -> None:
        enqueue_email(
            db,
            user.email,
            VERIFICATION_EMAIL_SUBJECT,
            html,
            text_body=text,
            dedupe_key=key,
        )

    return _queue_resend(db, staff, user, "verification", send)


@router.post(
    "/{person_id}/resend-ticket-email",
    response_model=PersonEmailQueued,
    openapi_extra=audited(AuditAction.PEOPLE_RESEND_EMAIL),
)
def resend_ticket_email(
    person_id: int,
    staff: StaffSession = Depends(require(Permission.PEOPLE_RESEND_EMAIL)),
    db: Session = Depends(get_db),
) -> PersonEmailQueued:
    """Send the email with the ticket again, to the address of the account. The answer
    never carries the QR."""
    _limit(db, staff)
    _limit_resend(db, staff)
    user = _lock_person(db, person_id)
    ticket = db.scalars(
        select(Ticket)
        .where(
            Ticket.user_id == user.id,
            Ticket.payment_status == PaymentStatus.PAID,
            Ticket.qr_payload.is_not(None),
        )
        .order_by(Ticket.id.desc())
        .limit(1)
    ).first()
    if ticket is None:
        raise _error(
            status.HTTP_409_CONFLICT,
            "no_paid_ticket",
            "Esta pessoa não tem um bilhete pago.",
        )
    _refuse_if_sent_lately(db, user, "ticket")

    def send(key: str) -> None:
        queue_ticket_email_again(db, ticket, dedupe_key=key)

    return _queue_resend(db, staff, user, "ticket", send)
