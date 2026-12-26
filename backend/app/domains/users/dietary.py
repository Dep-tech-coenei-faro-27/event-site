"""Food restrictions of the people whose ticket has meals.

They can say something about health, so they are kept only with consent, only while
they serve to prepare the meals, and the person can delete them at any time.
"""

from datetime import UTC, datetime, timedelta, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.domains.admin.site_settings import get_setting
from app.domains.payments.models import TicketTierPrice
from app.domains.payments.service import active_ticket_query, paid_tickets_query
from app.domains.payments.tiers import TIER_SPECS
from app.domains.tickets.models import Ticket
from app.domains.users.models import DietaryPreference, User
from app.domains.users.schemas import DietaryChoices, DietaryRead, DietaryUpdate

# Duas semanas depois do evento (1 a 4 de abril de 2027), como diz a política de
# privacidade.
DIETARY_DELETE_FROM = datetime(2027, 4, 18, tzinfo=timezone(timedelta(hours=1)))


class NoMealsTicketError(Exception):
    pass


class DietaryClosedError(Exception):
    pass


def _closes_at(db: Session) -> datetime:
    """Until when the restrictions can be changed, as the panel has it."""
    return get_setting(db, "dietary_closes_at")


def _changes_open(db: Session) -> bool:
    return datetime.now(UTC) <= _closes_at(db)


def _meals_ticket(db: Session, user_id: int, *, lock: bool = False) -> Ticket | None:
    """The person's paid ticket, when its modality has meals."""
    query = active_ticket_query(user_id)
    if lock:  # dois pedidos da mesma pessoa não criam duas linhas
        query = query.with_for_update(of=Ticket)
    row = db.execute(query).first()
    if row is None or not TIER_SPECS[row[1].tier].has_meals:
        return None
    return row[0]


def _meals_user_ids():
    """A query for the ids of who has a paid ticket with meals."""
    with_meals = [tier for tier, spec in TIER_SPECS.items() if spec.has_meals]
    return (
        paid_tickets_query()
        .where(TicketTierPrice.tier.in_(with_meals))
        .with_only_columns(Ticket.user_id)
    )


def meals_restrictions(db: Session) -> tuple[int, list[tuple[User, DietaryChoices]]]:
    """For the panel: how many people have meals and, of those, who said something,
    by name."""
    has_meals = User.id.in_(_meals_user_ids())
    total = db.scalar(select(func.count()).select_from(User).where(has_meals))
    rows = db.execute(
        select(User, DietaryPreference)
        .join(DietaryPreference, DietaryPreference.user_id == User.id)
        .where(has_meals)
        .order_by(func.lower(User.name), User.id)
    )
    said = ((user, DietaryChoices.model_validate(saved)) for user, saved in rows)
    return total, [
        (user, choices) for user, choices in said if choices != DietaryChoices()
    ]


def ticket_dietary(db: Session, user_id: int) -> tuple[int, DietaryChoices] | None:
    """For the panel: the paid ticket with meals of a person and what they said
    (nothing chosen when they said nothing). ``None`` without such a ticket."""
    ticket = _meals_ticket(db, user_id)
    if ticket is None:
        return None
    saved = db.get(DietaryPreference, user_id)
    choices = DietaryChoices.model_validate(saved) if saved else DietaryChoices()
    return ticket.id, choices


def read_dietary(db: Session, user: User) -> DietaryRead:
    applies = _meals_ticket(db, user.id) is not None
    row = db.get(DietaryPreference, user.id)
    return DietaryRead(
        applies=applies,
        can_change=applies and _changes_open(db),
        change_until=_closes_at(db) if applies else None,
        preferences=DietaryChoices.model_validate(row) if row else None,
    )


def save_dietary(db: Session, user: User, payload: DietaryUpdate) -> DietaryRead:
    if _meals_ticket(db, user.id, lock=True) is None:
        db.rollback()
        raise NoMealsTicketError("No ticket with meals")
    if not _changes_open(db):
        db.rollback()
        raise DietaryClosedError("The food restrictions can no longer be changed")
    row = db.get(DietaryPreference, user.id) or DietaryPreference(user_id=user.id)
    for field, value in payload.model_dump(exclude={"consent"}).items():
        setattr(row, field, value)
    row.consented_at = datetime.now(UTC)
    db.add(row)
    db.commit()
    return read_dietary(db, user)


def delete_dietary(db: Session, user: User) -> None:
    """Withdraw the consent: always allowed, also after the deadline."""
    db.execute(delete(DietaryPreference).where(DietaryPreference.user_id == user.id))
    db.commit()


def purge_dietary(db: Session) -> int:
    """Delete what no longer serves to prepare meals.

    Everything two weeks after the event; before that, the rows of people who no
    longer have a paid ticket with meals (cancelled or refunded).
    """
    statement = delete(DietaryPreference)
    if datetime.now(UTC) < DIETARY_DELETE_FROM:
        statement = statement.where(DietaryPreference.user_id.not_in(_meals_user_ids()))
    result = db.execute(statement)
    db.commit()
    return result.rowcount
