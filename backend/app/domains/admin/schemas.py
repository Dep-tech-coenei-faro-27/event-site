from datetime import date, datetime
from typing import Annotated, Any, Literal, get_args

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StringConstraints,
    field_validator,
)

from app.core.validators import validate_name
from app.domains.admin.permissions import Department, Permission
from app.domains.payments.models import ShirtSize, TicketTier
from app.domains.users.models import StudentVerificationStatus
from app.domains.users.schemas import DietaryChoices, UserRead


class AdminProfile(UserRead):
    """The signed-in person, plus what they may do. The frontend draws the menu from
    ``permissions``; the server decides again on every request."""

    departments: list[Department]
    permissions: list[Permission]
    # Until when the password counts as just typed in this session (null: not typed
    # or already past). The frontend asks for it again when it is null.
    password_confirmed_until: datetime | None = None


class AccessUser(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: EmailStr


class AccessRead(BaseModel):
    id: int
    user: AccessUser
    department: Department
    granted_at: datetime
    granted_by_user_id: int | None = None
    # Null when the migration or the command line gave it (no person).
    granted_by_name: str | None = None
    revoked_at: datetime | None = None
    revoked_by_user_id: int | None = None
    revoked_by_name: str | None = None
    revoke_reason: str | None = None


class AccessGrantRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_id: int = Field(gt=0)
    department: Department


class AccessRevokeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str = Field(min_length=1, max_length=200)


class PermissionChange(BaseModel):
    """One line of one department: the boxes ticked when the person looked (``was``) and
    the ones they want (``level``), counted from the first box."""

    model_config = ConfigDict(extra="forbid", strict=True)

    department: Department = Field(strict=False)
    item: str = Field(min_length=1, max_length=32)
    was: int = Field(ge=0, le=9)
    level: int = Field(ge=0, le=9)


class PermissionChangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    changes: list[PermissionChange] = Field(min_length=1, max_length=200)


class PermissionLevelsRead(BaseModel):
    """Department -> line -> number of boxes ticked. ``soon`` is the lines that open
    nothing yet (``lines_not_in_use``)."""

    levels: dict[Department, dict[str, int]]
    soon: list[str]


class CandidateSearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    q: str = Field(min_length=1, max_length=100)


class CandidateRead(AccessUser):
    departments: list[Department]


class AuditSearchRequest(BaseModel):
    """Free-text search of the audit log, with the same filters as the plain list. A
    ``POST`` so that what is typed (a name, say) travels in the body, not the URL."""

    model_config = ConfigDict(extra="forbid")

    q: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]
    limit: int = Field(default=50, ge=1, le=100)
    before_id: int | None = Field(default=None, gt=0)
    action: str | None = Field(default=None, max_length=64)
    actor_user_id: int | None = Field(default=None, gt=0)


class AuditEntryRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    at: datetime
    actor_user_id: int | None
    # The person's name (null for a command line entry: ``actor_label`` says who).
    actor_name: str | None = None
    actor_label: str
    action: str
    target_type: str | None
    target_id: str | None
    # The name of the person when ``target_type`` is ``user``.
    target_name: str | None = None
    detail: dict


class AuditActorRead(BaseModel):
    id: int
    name: str


class AuditFilterOptions(BaseModel):
    """What the filters of the log can offer: the names of the actions that are in it
    and the people who have done something. Never an email or any other detail."""

    actions: list[str]
    actors: list[AuditActorRead]


class AuditPage(BaseModel):
    items: list[AuditEntryRead]
    # Pass it back as ``before_id`` for the next (older) page; null on the last one.
    next_before_id: int | None


class SettingRead(BaseModel):
    """A setting as the panel shows it. ``value`` is what the site uses now and
    ``source`` where it comes from; ``fallback`` is what it would use with no row."""

    key: str
    label: str
    kind: str
    value: Any
    source: str
    fallback: Any
    minimum: Any = None
    maximum: Any = None
    choices: list[str]
    nullable: bool
    immediate: bool
    sensitive: bool
    read_permission: Permission
    write_permission: Permission
    can_write: bool
    updated_at: datetime | None = None
    updated_by_user_id: int | None = None


class SettingUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Any JSON value: the setting decides what it accepts (``null`` too, where allowed).
    value: Any


class ReauthRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    password: str = Field(min_length=1, max_length=128)


class ReauthRead(BaseModel):
    valid_until: datetime
    valid_for_seconds: int


class SessionStatus(BaseModel):
    """What the admin entry page needs to know about the signed-in account."""

    # The account holds some department (so the password form makes sense).
    eligible: bool
    # The session already came from the admin entry and is still recent enough.
    active: bool


class SessionRead(BaseModel):
    expires_at: datetime
    departments: list[Department]


# The reason written by hand with ``other`` (see ``written_reason``).
MAX_NOTE_CHARS = 200


# The reasons a proof can be turned down for. Nothing is sent to the person (decided on
# 6/12): the reason is kept in the audit log, so the team knows why later.
RejectReason = Literal[
    "unreadable",
    "name_differs",
    "not_current_year",
    "not_a_proof_of_enrolment",
    "looks_altered",
    "other",
]
REJECT_REASONS = get_args(RejectReason)


class StudentProofChecks(BaseModel):
    """What the automatic reading found. Only facts, none of the document's text."""

    signed: bool | None = None
    signature_intact: bool | None = None
    qualified_seal: bool | None = None
    institution_known: bool | None = None
    name_found: bool | None = None
    school_year_current: bool | None = None
    file_not_reused: bool | None = None


class StudentProofItem(BaseModel):
    id: int
    submitted_at: datetime
    file_kind: str
    # The name of the account: the reviewer compares it with the document.
    name: str
    signer_organization: str | None = None
    suggested_institution: str | None = None
    # A tax number not yet known: approving needs the institution.
    new_nipc: bool = False
    checks: StudentProofChecks
    reasons: list[str]
    file_available: bool
    # True when the proof is the reviewer's own: it cannot be opened or decided.
    own: bool = False


class StudentProofList(BaseModel):
    items: list[StudentProofItem]


class InstitutionRead(BaseModel):
    key: str
    name: str


class StudentProofApproveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    institution: str | None = Field(default=None, max_length=40)


class StudentProofRejectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason_code: RejectReason
    note: str | None = Field(default=None, max_length=MAX_NOTE_CHARS)


class StudentProofDecision(BaseModel):
    id: int
    status: str
    decided_at: datetime | None = None


# --- People ---------------------------------------------------------------------------

# What the list can be filtered by on the ticket a person has (``none``: no ticket).
TicketStatusFilter = Literal["paid", "pending", "cancelled", "none"]


class PersonRow(BaseModel):
    """A line of the people list: who, and where they stand. Never a tax number, an
    address or a phone (those are on the page of the person, or not shown at all)."""

    id: int
    # ``null`` with ``contact_hidden`` when the reader may not see contact details.
    name: str | None
    email: str | None
    contact_hidden: bool
    ticket_tier: str | None
    ticket_status: str | None
    student_status: str
    # Whether the email was confirmed: a person who says "I got no email" is one tap
    # away from the page where the verification can be sent again.
    email_verified: bool
    is_active: bool
    created_at: datetime | None


class PeoplePage(BaseModel):
    items: list[PersonRow]
    # Pass it back as ``before_id`` for the next (older) page; null on the last one.
    next_before_id: int | None


class PeopleSearchRequest(BaseModel):
    """A search of the people list. A ``POST`` so that what is typed (a name, an email)
    travels in the body, not in a URL that the access logs keep."""

    model_config = ConfigDict(extra="forbid")

    q: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]
    tier: TicketTier | None = None
    status: TicketStatusFilter | None = None
    student: StudentVerificationStatus | None = None
    limit: int = Field(default=50, ge=1, le=100)
    before_id: int | None = Field(default=None, gt=0)


class PersonAccount(BaseModel):
    name: str | None
    email: str | None
    phone: str | None
    email_verified: bool
    email_verified_at: datetime | None
    is_active: bool
    created_at: datetime | None
    terms_version: str | None
    terms_accepted_at: datetime | None


class PersonTicket(BaseModel):
    id: int
    tier: str | None
    status: str
    paid_at: datetime | None
    checked_in_at: datetime | None
    shirt_size: str | None
    created_at: datetime
    # Health data: only on the paid ticket with meals, and only for who has
    # ``meals.read``; ``None`` otherwise.
    dietary: DietaryChoices | None = None


class PersonProof(BaseModel):
    """The state of the last proof. Never the file, its hash or what it says."""

    status: str
    submitted_at: datetime
    decided_at: datetime | None


class PersonStudent(BaseModel):
    status: str
    verified_at: datetime | None
    proof: PersonProof | None


class PersonPayment(BaseModel):
    """A payment of the person. The tax number and the address are not here."""

    reference: str
    tier_name: str | None
    amount_cents: int
    quantity: int
    status: str
    discount_code: str | None
    created_at: datetime
    confirmed_at: datetime | None


class PersonTimelineEntry(BaseModel):
    at: datetime
    # A code the screen turns into words; never text from the person.
    kind: str


class PersonDetail(BaseModel):
    id: int
    contact_hidden: bool
    # True when the reader may not see payments (``payments`` is then empty): the page
    # says so instead of claiming that the person paid nothing.
    payments_hidden: bool = False
    account: PersonAccount
    tickets: list[PersonTicket]
    student: PersonStudent
    payments: list[PersonPayment]
    timeline: list[PersonTimelineEntry]
    # When each email can be sent again, if one was sent lately (by anyone). Only for
    # who may resend; ``None`` means "now" (or "not yours to know").
    resend_verification_after: datetime | None = None
    resend_ticket_after: datetime | None = None


class PersonBillingItem(BaseModel):
    reference: str
    nif: str | None
    street: str | None
    postal_code: str | None
    city: str | None


class PersonBilling(BaseModel):
    items: list[PersonBillingItem]


class PersonNameFix(BaseModel):
    """Only the name can be corrected by the staff: never the email (whoever changes
    an email and asks for a new password owns the account), never anything else."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=255)

    @field_validator("name")
    @classmethod
    def name_is_valid(cls, value: str) -> str:
        return validate_name(value)


class PersonNameFixed(BaseModel):
    id: int
    changed: bool


class PersonEmailQueued(BaseModel):
    """The answer to a resend: that it is queued and nothing else (never the link, the
    QR or the address)."""

    queued: Literal[True] = True


# The states of a payment as the list filters them: ``closed`` joins the two that ended
# without money (the person did not pay in time, or the provider refused it).
PaymentStatusFilter = Literal[
    "pending", "confirmed", "refund_due", "refunded", "closed"
]


class PaymentRow(BaseModel):
    """A payment in the list. Never the tax number, the address or the phone."""

    reference: str
    person_id: int
    # The name needs ``people.contact``; without it only the id of the person is shown.
    person_name: str | None
    contact_hidden: bool
    tier_name: str | None
    quantity: int
    amount_cents: int
    status: str
    # Waiting and already past its deadline: the site settles these by itself, the list
    # only puts them in sight.
    overdue: bool
    created_at: datetime
    confirmed_at: datetime | None


class PaymentsPage(BaseModel):
    items: list[PaymentRow]
    # Pass it back as ``before_id`` for the next (older) page; null on the last one.
    next_before_id: int | None


class PaymentsSearchRequest(BaseModel):
    """A search of the payments list. A ``POST`` so that what is typed travels in the
    body, not in a URL that the access logs keep."""

    model_config = ConfigDict(extra="forbid")

    q: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]
    tier: TicketTier | None = None
    status: PaymentStatusFilter | None = None
    limit: int = Field(default=50, ge=1, le=100)
    before_id: int | None = Field(default=None, gt=0)


RefundReason = Literal["no_seat", "duplicate", "site_error", "other"]


class PaymentRefundRequest(BaseModel):
    """Why the money goes back: from a list; ``note`` says which, with ``other``."""

    model_config = ConfigDict(extra="forbid")

    reason: RefundReason
    note: str | None = Field(default=None, max_length=MAX_NOTE_CHARS)


class PaymentRefunded(BaseModel):
    reference: str
    # ``refunded``: the payment is closed and the money is on its way back.
    status: str
    amount_cents: int
    # The ticket of this payment was cancelled and its seat freed.
    ticket_cancelled: bool
    # The payment was already refunded: nothing was done now.
    already_refunded: bool


class PaymentRefundRow(BaseModel):
    """One time money went back (see ``PaymentRefund``): no free text, no contacts."""

    kind: str  # full, partial or registered
    amount_cents: int
    reason: str
    requested_on: date | None
    status: str  # started, done or failed
    created_at: datetime
    done_at: datetime | None
    # Who did it; only for whoever may see names (``people.contact``).
    by_name: str | None
    # A refund left half way: what the screen sends again to finish it (partial only).
    resume_key: str | None


class PaymentDetail(PaymentRow):
    provider: str
    # The identifier of the payment at the provider, to find it in its dashboard.
    provider_reference: str | None
    discount_code: str | None
    expires_at: datetime
    # The ticket it issued: ``paid``, ``pending`` or ``cancelled``; null if none.
    ticket_status: str | None
    # Whether the page of the person can be opened (``people.search``).
    person_linked: bool
    # Every refund of this payment, oldest first.
    refunds: list[PaymentRefundRow] = []


PartialRefundReason = Literal["cannot_attend", "personal_or_health", "other"]


class PartialRefundRequest(BaseModel):
    """A part of the money goes back, and the ticket is taken away. The reason is from
    a list (``note`` says which, with ``other``); ``requested_on`` is the day the
    person asked by email, which is what the deadline counts."""

    model_config = ConfigDict(extra="forbid")

    amount_cents: int = Field(gt=0, le=1_000_000)
    reason: PartialRefundReason
    requested_on: date
    note: str | None = Field(default=None, max_length=MAX_NOTE_CHARS)


class PartialRefunded(BaseModel):
    reference: str
    status: str
    charged_cents: int
    refunded_cents: int
    # The ticket was taken away and its seat freed.
    ticket_cancelled: bool
    # The same request had already been done: nothing was done now.
    already_done: bool
    # A refund that had been left half way was finished now.
    resumed: bool


class BillingExportRequest(BaseModel):
    """The days (Lisbon, both included) of the payments to export."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    from_day: date = Field(alias="from")
    to_day: date = Field(alias="to")


CancelTicketReason = Literal[
    "partial_refund_by_hand", "dispute_lost", "not_at_stripe", "other"
]


class TicketCancelRequest(BaseModel):
    """Why the ticket is taken away: from a list; ``note`` says which, with
    ``other``."""

    model_config = ConfigDict(extra="forbid")

    reason: CancelTicketReason
    note: str | None = Field(default=None, max_length=MAX_NOTE_CHARS)


class TicketCancelled(BaseModel):
    reference: str
    # The payment after it: ``refunded`` (it is no longer a valid sale), whatever money
    # went back, which this does not touch.
    status: str
    already_cancelled: bool


class PaymentSynced(BaseModel):
    reference: str
    # ``synced`` (Stripe had the money and the site now counts it), ``refund_due``
    # (counted, but there is no ticket to give: it has to be paid back),
    # ``already_counted`` (nothing to do), ``not_paid_at_stripe`` or
    # ``not_found_at_stripe`` (Stripe has no money for it: nothing changed).
    outcome: str
    # The payment on the site after it.
    status: str
    # What Stripe says about it (``pending``, ``failed``, ``expired``...), when read.
    stripe_status: str | None
    ticket_issued: bool


class ReconcileFinding(BaseModel):
    """One payment that does not match (or needs a look). Ids, states and amounts:
    never a name, an email, a phone or a tax number."""

    # ``problem`` needs an answer; ``info`` is only so it is seen.
    level: Literal["problem", "info"]
    # What it is, as a stable code: the panel writes the sentence for each.
    kind: str
    # Still very recent: the webhook may be on its way (only on ``info``).
    recent: bool
    reference: str
    payment_intent: str
    site_status: str
    site_amount_cents: int | None
    stripe_status: str
    stripe_amount_cents: int | None
    stripe_refunded_cents: int
    # Not in the run before this one (always ``false`` when there is none to compare).
    # Worked out when the run is read, never stored.
    is_new: bool = False


class ReconcileTotals(BaseModel):
    stripe_paid: int
    stripe_cents: int
    stripe_refunded_cents: int
    site_counted: int
    site_cents: int
    # Payments of other products of the same Stripe account, left out of the comparison.
    other_paid: int


class ReconcileRunSummary(BaseModel):
    id: int
    ran_at: datetime
    ran_by: str | None
    problems: int
    infos: int


class ReconcileRunOut(ReconcileRunSummary):
    totals: ReconcileTotals
    findings: list[ReconcileFinding]
    # When the run it was compared with (for ``is_new``) was made; null if it is the
    # first one, or the earlier one kept too few findings to compare.
    compared_with: datetime | None
    # Findings that were not kept (too many); the counts above are complete.
    findings_left_out: int


class ReconcileLatest(BaseModel):
    latest: ReconcileRunOut | None
    # The runs before it, newest first (dates and counts only).
    previous: list[ReconcileRunSummary]


class PublicFileRead(BaseModel):
    """A file the site serves at its own address (see ``PublicFile``)."""

    name: str  # «brochura», or «documentos/guia» when it is in a folder
    folder: str | None  # «documentos»; null at the root
    url_path: str  # «/brochura.pdf»
    size_bytes: int
    created_at: datetime
    updated_at: datetime
    # Who sent it last (the name of that staff member; null if the account is gone, or
    # if it came with the site: the brochure and the partners guide).
    by_name: str | None


class PublicFileList(BaseModel):
    items: list[PublicFileRead]
    max_bytes: int
    # Folders the site already uses: they cannot be taken for files.
    reserved_folders: list[str]


class PublicFileSaved(BaseModel):
    file: PublicFileRead
    # Replacing with the very same bytes: nothing was done.
    unchanged: bool


class PublicFileDeleted(BaseModel):
    name: str


class ShirtSizeCount(BaseModel):
    size: ShirtSize
    count: int


class ShirtMissing(BaseModel):
    """Someone whose ticket comes with a shirt and who has not said the size."""

    user_id: int
    name: str
    tier: str  # the name of the modality, as the person bought it


class ShirtsRead(BaseModel):
    sizes: list[ShirtSizeCount]  # every size, in order, also with none
    missing: list[ShirtMissing]  # by name


class MealsPerson(BaseModel):
    """Someone with meals who said something about what they eat."""

    user_id: int
    name: str
    dietary: DietaryChoices


class MealsRead(BaseModel):
    with_meals: int  # everyone with a paid ticket with meals
    people: list[MealsPerson]  # by name
