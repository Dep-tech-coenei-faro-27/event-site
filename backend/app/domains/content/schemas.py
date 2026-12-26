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


# The programme. The four days are fixed (the tabs of the page); the times are the
# clock of Lisbon.
AgendaDay = Literal["quinta", "sexta", "sabado", "domingo"]
# ``encontro`` (meals, nights...), talks and workshops: they decide the card and the
# filters of the page.
AgendaCategory = Literal["encontro", "palestras", "workshops"]
# What an activity without an image shows (``AGENDA_ICONS`` in the frontend):
# ``portrait`` is the silhouette of the speaker cards.
AgendaIcon = Literal[
    "portrait",
    "meal",
    "toast",
    "music",
    "route",
    "trophy",
    "welcome",
    "shower",
    "discussion",
    "talk",
    "activity",
]
TITLE_MAX_LENGTH = 100
KIND_MAX_LENGTH = 30
DETAIL_MAX_LENGTH = 80


class AgendaContent(BaseModel):
    """What the site and the panel both show of an activity."""

    day: AgendaDay
    title: str
    kind: str
    category: AgendaCategory
    location: str | None
    speaker: str | None
    company: str | None
    announce: str | None
    paid: bool
    icon: AgendaIcon | None
    image_url: str | None


class AgendaPublic(AgendaContent):
    """``id`` never changes: the sessions people save are kept by it. ``start`` and
    ``end`` are ``AAAA-MM-DDTHH:MM``."""

    id: str
    start: str
    end: str | None


class AgendaTimetable(BaseModel):
    """By the time they start."""

    sessions: list[AgendaPublic]


class AgendaRead(AgendaContent):
    """What the panel shows: the times as ``HH:MM`` of the chosen day."""

    id: int
    start: str
    end: str | None
    hidden: bool
    updated_at: datetime


class AgendaList(BaseModel):
    items: list[AgendaRead]
    max_bytes: int
    max_side: int
