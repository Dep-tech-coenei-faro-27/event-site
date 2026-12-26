from datetime import datetime
from typing import Literal, get_args

from pydantic import BaseModel, ConfigDict, Field

# In the order the site shows them.
Tier = Literal["diamond", "gold", "silver", "partner"]
TIERS = get_args(Tier)
NAME_MAX_LENGTH = 120


class PartnerPublic(BaseModel):
    """What the site shows."""

    name: str
    tier: Tier
    image_url: str
    width: int
    height: int


class PartnerRead(PartnerPublic):
    """What the panel shows: the same, with the id to change it."""

    id: int
    updated_at: datetime


class PartnerList(BaseModel):
    """In the order of the site: by tier, then by the order the team chose."""

    items: list[PartnerRead]
    max_bytes: int
    max_side: int


class PartnerOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tier: Tier
    ids: list[int] = Field(max_length=200)


# The departments of the team are fixed (their texts are in the frontend); the panel
# only changes the order of their blocks. This is the order they came in.
TeamDepartment = Literal[
    "direcao", "marketing", "atividades", "tecnologia", "comercial", "logistica"
]
TEAM_DEPARTMENTS = get_args(TeamDepartment)
ROLE_MAX_LENGTH = 60


class MemberPublic(BaseModel):
    """What the site shows of a person."""

    name: str
    role: str | None
    department: TeamDepartment
    image_url: str | None


class TeamPublic(BaseModel):
    """The departments in the order of the page; the people by department and in the
    order the team chose."""

    departments: list[TeamDepartment]
    members: list[MemberPublic]


class MemberRead(MemberPublic):
    """What the panel shows: the same, with the id to change it."""

    id: int
    updated_at: datetime


class TeamList(BaseModel):
    departments: list[TeamDepartment]
    items: list[MemberRead]
    max_bytes: int
    max_side: int


class MemberOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")

    department: TeamDepartment
    ids: list[int] = Field(max_length=200)


class DepartmentOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")

    departments: list[TeamDepartment] = Field(max_length=20)
