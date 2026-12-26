"""The food restrictions of who has meals, for who prepares them (``meals.read``).

Health data: the panel only reads it here and on the page of each person, and the
answer is never cached (``NO_STORE_PREFIXES``).
"""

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
from app.domains.admin.schemas import MealsPerson, MealsRead
from app.domains.users.dietary import meals_restrictions

router = AdminRouter(
    prefix="/admin/meals",
    tags=["admin"],
    dependencies=[Depends(require_any_staff)],
)


@router.get("", response_model=MealsRead)
def list_meals(
    staff: StaffSession = Depends(require(Permission.MEALS_READ)),
    db: Session = Depends(get_db),
) -> MealsRead:
    total, people = meals_restrictions(db)
    return MealsRead(
        with_meals=total,
        people=[
            MealsPerson(user_id=user.id, name=user.name, dietary=choices)
            for user, choices in people
        ],
    )
