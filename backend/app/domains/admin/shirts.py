"""The shirts to order: how many of each size and who has not chosen."""

from collections import Counter

from fastapi import Depends
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.domains.admin.dependencies import (
    AdminRouter,
    StaffSession,
    require,
    require_any_staff,
)
from app.domains.admin.permissions import Permission
from app.domains.admin.schemas import ShirtMissing, ShirtSizeCount, ShirtsRead
from app.domains.payments.models import ShirtSize
from app.domains.payments.service import shirt_holders
from app.domains.payments.tiers import TIER_SPECS

router = AdminRouter(
    prefix="/admin/shirts",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)


@router.get("", response_model=ShirtsRead)
def list_shirts(
    staff: StaffSession = Depends(require(Permission.SHIRTS_READ)),
    db: Session = Depends(get_db),
) -> ShirtsRead:
    holders = shirt_holders(db)
    counts = Counter(ticket.shirt_size for ticket, _, _ in holders)
    return ShirtsRead(
        sizes=[ShirtSizeCount(size=size, count=counts[size]) for size in ShirtSize],
        missing=[
            ShirtMissing(user_id=user.id, name=user.name, tier=TIER_SPECS[tier].name)
            for ticket, user, tier in holders
            if ticket.shirt_size is None
        ],
    )
