import re
from datetime import datetime

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
    model_validator,
)

from app.core.security import validate_password
from app.core.validators import AsciiEmail, validate_name
from app.domains.payments.models import ShirtSize
from app.domains.users.enums import Role
from app.domains.users.models import (
    DIETARY_OTHER_MAX_LENGTH,
    StudentVerificationStatus,
)


def normalize_contact_phone(value: str) -> str | None:
    """Número de contacto: 9 a 15 dígitos, com ou sem + e indicativo.

    Aceita espaços, pontos, hífenes e parênteses ("+351 912 345 678", "00351912345678")
    e guarda só o + opcional e os dígitos. Texto vazio quer dizer «sem contacto».
    """
    cleaned = re.sub(r"[\s.\-()]", "", value)
    if not cleaned:
        return None
    if cleaned.startswith("00"):
        cleaned = "+" + cleaned[2:]
    if not re.fullmatch(r"\+?[0-9]{9,15}", cleaned):
        raise ValueError("phone must have 9 to 15 digits, optionally starting with +")
    return cleaned


class UserRegister(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    email: AsciiEmail
    password: str = Field(min_length=8, max_length=200)
    accept_terms: bool

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return validate_name(value)

    @field_validator("password")
    @classmethod
    def validate_password(cls, value: str) -> str:
        return validate_password(value)

    @field_validator("accept_terms")
    @classmethod
    def validate_accept_terms(cls, value: bool) -> bool:
        if not value:
            raise ValueError("You must accept the terms and conditions")
        return value


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    email: EmailStr
    role: Role
    is_verified: bool
    student_verification_status: StudentVerificationStatus
    phone: str | None = None


class TicketSummaryRead(BaseModel):
    """The person's active ticket, for the account page."""

    reference: str
    tier: str
    tier_name: str
    holder_name: str
    paid_at: datetime | None = None
    # The shirt: only the student modalities get one (``shirt_applies``). The size is
    # null until the person gives it; it can be changed while ``shirt_can_change``
    # (until ``shirt_change_until``).
    shirt_applies: bool = False
    shirt_size: ShirtSize | None = None
    shirt_can_change: bool = False
    shirt_change_until: datetime | None = None


class PendingPaymentRead(BaseModel):
    """A payment waiting for the person to approve it or for the provider to end it."""

    reference: str
    tier: str
    tier_name: str
    amount_cents: int
    expires_at: datetime


class RefundDueRead(BaseModel):
    """A payment that arrived but could not get a ticket: it will be refunded."""

    reference: str
    amount_cents: int


class UserProfileRead(UserRead):
    model_config = ConfigDict(from_attributes=True)

    qr_code: str | None = None
    ticket: TicketSummaryRead | None = None
    pending_payment: PendingPaymentRead | None = None
    refund_due: RefundDueRead | None = None


class UserUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    phone: str | None = None

    @field_validator("name")
    @classmethod
    def validate_name_field(cls, value: str | None) -> str | None:
        if value is None:
            return value
        return validate_name(value)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return normalize_contact_phone(value)


class DietaryChoices(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    vegetarian: bool = False
    vegan: bool = False
    gluten_free: bool = False
    lactose_free: bool = False
    other: str | None = None


class DietaryUpdate(DietaryChoices):
    """What the person gives, with the consent that the law asks for health data."""

    model_config = ConfigDict(extra="forbid")

    consent: bool

    @field_validator("other")
    @classmethod
    def tidy_other(cls, value: str | None) -> str | None:
        # Uma linha só, sem caracteres de controlo; vazio quer dizer «nada».
        text = " ".join((value or "").split())
        if not text:
            return None
        if not text.isprintable():
            raise ValueError("other must be plain text")
        if len(text) > DIETARY_OTHER_MAX_LENGTH:
            raise ValueError(
                f"other must have at most {DIETARY_OTHER_MAX_LENGTH} characters"
            )
        return text

    @field_validator("consent")
    @classmethod
    def consent_is_given(cls, value: bool) -> bool:
        if not value:
            raise ValueError("consent is required to keep these data")
        return value

    @model_validator(mode="after")
    def says_something(self):
        chosen = (self.vegetarian, self.vegan, self.gluten_free, self.lactose_free)
        if not any(chosen) and self.other is None:
            raise ValueError("choose at least one restriction, or delete them instead")
        return self


class DietaryRead(BaseModel):
    """What the account page needs for the food section."""

    applies: bool  # the person has a paid ticket with meals
    can_change: bool
    change_until: datetime | None = None
    preferences: DietaryChoices | None = None
