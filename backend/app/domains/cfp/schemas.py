import unicodedata
from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator


class CfpDatesRead(BaseModel):
    """The dates of the Call for Papers, in UTC. ``None``: not decided yet."""

    opens_at: datetime
    closes_at: datetime
    notification_at: datetime | None
    camera_ready_at: datetime | None
    registration_at: datetime | None


Section = Literal["organizing", "program"]


def _one_line(value: str) -> str:
    """Single spaces, no line breaks or other control characters."""
    value = " ".join(value.split())
    if any(unicodedata.category(c) in ("Cc", "Cs") for c in value):
        raise ValueError("control characters are not allowed")
    return value


class CommitteeMemberWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, AfterValidator(_one_line), Field(min_length=1, max_length=120)]
    affiliation: Annotated[
        str, AfterValidator(_one_line), Field(min_length=1, max_length=160)
    ]
    role: Annotated[str, AfterValidator(_one_line), Field(max_length=80)] | None = None
    section: Section

    @field_validator("role")
    @classmethod
    def _empty_role_is_none(cls, value: str | None) -> str | None:
        return value or None


class CommitteeMemberPublic(BaseModel):
    """What the page shows."""

    model_config = ConfigDict(from_attributes=True)

    name: str
    affiliation: str
    role: str | None
    section: Section


class CommitteeMemberRead(CommitteeMemberPublic):
    """What the panel shows: the same, with the id to change it."""

    id: int
    updated_at: datetime
