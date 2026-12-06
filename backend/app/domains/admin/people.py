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

import re

from fastapi import Depends, HTTPException, Query, status
from sqlalchemy import case, exists, func, or_, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.rate_limit import RateLimit, enforce_rate_limit
from app.db.session import get_db
from app.domains.admin.audit import (
    AuditAction,
    audited,
    read_only_post,
    record,
    record_sensitive_read,
)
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
)
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import (
    PeoplePage,
    PeopleSearchRequest,
    PersonAccount,
    PersonBilling,
    PersonBillingItem,
    PersonDetail,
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
from app.domains.payments.models import TicketTier, TicketTierPrice, Transaction
from app.domains.students.models import (
    ProofEventKind,
    StudentProof,
    StudentProofEvent,
)
from app.domains.tickets.models import PaymentStatus, Ticket
from app.domains.users.models import StudentVerificationStatus, User

router = AdminRouter(
    prefix="/admin/people",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)

MAX_WORDS = 6
MAX_WORD_CHARS = 64
# Letters (after folding), digits and the punctuation of emails, phones and references.
KEEP = re.compile(r"[^a-z0-9@._+\-]")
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
        is_active=user.is_active,
        created_at=user.created_at,
    )


def _page(
    db: Session,
    staff: StaffSession,
    *,
    words: list[str],
    tier: TicketTier | None,
    ticket_status: TicketStatusFilter | None,
    student: StudentVerificationStatus | None,
    before_id: int | None,
    limit: int,
) -> PeoplePage:
    can_contact = _can_contact(staff)
    statement = select(User, Ticket).outerjoin(Ticket, Ticket.id == _shown_ticket_id())
    for word in words:
        statement = statement.where(_word_matches(word, can_contact))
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
        words=[],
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
    phone: every word typed must match. A ``POST`` so that what is typed travels in the
    body, not in a URL that the access logs keep. At most four seconds on PostgreSQL."""
    _limit(db, staff)
    words = _words(payload.q)
    limit_query_time(db)
    try:
        return _page(
            db,
            staff,
            words=words,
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
    payments = [
        (transaction, tier_name)
        for transaction, tier_name in db.execute(
            select(Transaction, TicketTierPrice.name)
            .join(TicketTierPrice, TicketTierPrice.id == Transaction.ticket_tier_id)
            .where(Transaction.user_id == user.id)
            .order_by(Transaction.id.desc())
        )
    ]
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
    for event in events:
        moments.append((event.created_at, f"proof_{event.kind}"))

    return PersonDetail(
        id=user.id,
        contact_hidden=not can_contact,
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
