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
