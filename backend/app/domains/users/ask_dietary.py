"""Ask, once, who has meals and said nothing about food restrictions.

    python -m app.domains.users.ask_dietary            # only counts
    python -m app.domains.users.ask_dietary --send     # queues the emails

It goes to who has a paid ticket with meals and has given no restrictions when it is
run: it is meant for the day the ticket email starts to ask, to reach who bought
before that. It is sent **once and never again**: the run that queues the emails
records it in ``one_off_emails``, in the same transaction, and any later run (or one
at the same moment) is refused. After ``dietary_closes_at`` nothing is sent. Only
counts are printed, never a name or an address.
"""

import argparse
import sys

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.email.models import OneOffEmail
from app.core.email.outbox import enqueue_email
from app.core.email.templates import DIETARY_SUBJECT, build_dietary_email
from app.db.session import SessionLocal
from app.domains.payments.models import TicketTierPrice
from app.domains.payments.service import dietary_changes_open, paid_tickets_query
from app.domains.payments.tiers import TIER_SPECS
from app.domains.tickets.models import Ticket
from app.domains.users.models import DietaryPreference, User

NAME = "dietary-restrictions"


class AlreadySentError(Exception):
    pass


def people_to_ask(db: Session) -> list[User]:
    """Who has a paid ticket with meals and said nothing."""
    with_meals = [tier for tier, spec in TIER_SPECS.items() if spec.has_meals]
    holders = (
        paid_tickets_query()
        .where(TicketTierPrice.tier.in_(with_meals))
        .with_only_columns(Ticket.user_id)
    )
    return list(
        db.scalars(
            select(User)
            .where(
                User.id.in_(holders),
                User.is_active.is_(True),
                User.id.not_in(select(DietaryPreference.user_id)),
            )
            .order_by(User.id)
        )
    )


def queue_dietary_emails(db: Session) -> int:
    """Queue the email for everyone to ask and record that it was done; how many.

    All or nothing: the record and the emails are one transaction. Raises
    ``AlreadySentError`` when it was done before. With nobody to ask, or after the
    deadline, nothing is queued or recorded.
    """
    if not dietary_changes_open(db):
        return 0
    record = OneOffEmail(name=NAME, recipients=0)
    db.add(record)
    try:
        # Taken first: a run at the same time waits here and then fails.
        db.flush()
    except IntegrityError:
        db.rollback()
        raise AlreadySentError from None
    people = people_to_ask(db)
    if not people:
        db.rollback()
        return 0
    for user in people:
        html, text = build_dietary_email(user.name)
        enqueue_email(
            db,
            user.email,
            DIETARY_SUBJECT,
            html,
            text_body=text,
            dedupe_key=f"dietary:{user.id}",
            reminder=(user.id, "dietary"),
            commit=False,
        )
    record.recipients = len(people)
    db.commit()
    return len(people)


def _already_sent(sent: OneOffEmail) -> str:
    return (
        f"This email was already sent on {sent.sent_at:%Y-%m-%d} to {sent.recipients} "
        "people. It goes only once: nothing queued."
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.domains.users.ask_dietary")
    parser.add_argument(
        "--send", action="store_true", help="queue the emails (default: only count)"
    )
    args = parser.parse_args(argv)
    with SessionLocal() as db:
        sent = db.get(OneOffEmail, NAME)
        if sent is not None:
            print(_already_sent(sent))
            return 1 if args.send else 0
        waiting = len(people_to_ask(db))
        found = f"{waiting} people with meals said nothing about food restrictions."
        if not dietary_changes_open(db):
            print(f"{found} Nothing queued: the deadline to give them has passed.")
            return 0
        if not args.send:
            print(f"{found} Nothing queued; run again with --send to email them.")
            return 0
        try:
            queued = queue_dietary_emails(db)
        except AlreadySentError:
            print(_already_sent(db.get(OneOffEmail, NAME)))
            return 1
    print(f"{queued} emails queued. This email goes only once.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
