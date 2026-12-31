"""The order of the email queue (tickets, then account emails, then reminders), the
daily limit of the reminders and the record of who was reminded."""

import re
import smtplib
import threading
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.email import EmailDeliveryError, EmailSender
from app.core.email.failover import FailoverEmailSender, usage_on
from app.core.email.models import (
    PRIORITY_NORMAL,
    PRIORITY_REMINDER,
    PRIORITY_TICKET,
    EmailOutbox,
    EmailReminder,
    EmailStatus,
)
from app.core.email.outbox import (
    OutboxEmailSender,
    deliver_due,
    enqueue_email,
    queue_stats,
)
from app.core.email.smtp import classify_error
from app.domains.payments import ask_shirt_size
from app.domains.tickets.models import Ticket
from tests.admin_helpers import make_user
from tests.test_config import make, make_prod
from tests.test_payment_pipeline import pay, world  # noqa: F401

NOW = datetime(2026, 10, 20, 12, 0, tzinfo=UTC)
CD_WORKFLOW = Path(__file__).resolve().parents[2] / ".github" / "workflows" / "cd.yml"
QUOTA = smtplib.SMTPDataError(550, b"5.4.5 Daily sending quota exceeded")


class Transport(EmailSender):
    def __init__(self, error: Exception | None = None, on_send=None) -> None:
        self.sent: list[str] = []
        self.error = error
        self.on_send = on_send

    def send_html(self, to_email, subject, html_body, **extras) -> None:
        if self.error is not None:
            raise self.error
        self.sent.append(subject)
        if self.on_send:
            self.on_send(subject)


@pytest.fixture
def db(db_session):
    return db_session


@pytest.fixture
def ana(db):
    return make_user(db, "ana@example.com", name="Ana")


def reminder(db, user, subject, *, when=NOW, kind="shirt"):
    return enqueue_email(
        db, user.email, subject, "<p>x</p>", reminder=(user.id, kind), now=when
    )


def plain(db, subject, *, when=NOW, priority=PRIORITY_NORMAL):
    return enqueue_email(
        db, "rui@example.com", subject, "<p>x</p>", priority=priority, now=when
    )


def rows(db) -> dict[str, EmailOutbox]:
    db.expire_all()
    return {row.subject: row for row in db.scalars(select(EmailOutbox))}


def _utc(value: datetime) -> datetime:
    """SQLite returns naive UTC; PostgreSQL returns the session time zone."""
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def reminded(db) -> list[tuple[int, str, datetime]]:
    db.expire_all()
    return [
        (row.user_id, row.kind, _utc(row.reminded_at))
        for row in db.scalars(select(EmailReminder))
    ]


# --- order ---------------------------------------------------------------------------


def test_tickets_leave_first_then_the_rest_then_reminders(db, ana):
    # Queued in the opposite order, the oldest first.
    reminder(db, ana, "reminder", when=NOW - timedelta(hours=3))
    plain(db, "verification", when=NOW - timedelta(hours=2))
    plain(db, "ticket", when=NOW - timedelta(hours=1), priority=PRIORITY_TICKET)
    plain(db, "reset", when=NOW)
    transport = Transport()

    report = deliver_due(db, transport, now=NOW, reminder_limit=10)

    assert transport.sent == ["ticket", "verification", "reset", "reminder"]
    assert (report.claimed, report.sent) == (4, 4)


def test_a_ticket_queued_while_reminders_leave_is_the_next_to_go(db, ana, test_engine):
    for number in range(3):
        reminder(db, ana, f"reminder {number}", kind=f"k{number}")

    def buy_now(subject):
        if subject == "reminder 0":
            with Session(test_engine) as other:
                enqueue_email(
                    other,
                    "rui@example.com",
                    "ticket",
                    "<p>x</p>",
                    priority=PRIORITY_TICKET,
                    now=NOW,
                )

    transport = Transport(on_send=buy_now)

    deliver_due(db, transport, now=NOW, reminder_limit=10)

    assert transport.sent == ["reminder 0", "ticket", "reminder 1", "reminder 2"]


def test_a_batch_never_takes_more_than_its_size(db, ana):
    reminder(db, ana, "reminder")
    for number in range(3):
        plain(db, f"other {number}")
    transport = Transport()

    report = deliver_due(db, transport, now=NOW, limit=3, reminder_limit=10)

    assert report.claimed == 3
    assert "reminder" not in transport.sent


# --- the limit of the reminders ------------------------------------------------------


def test_reminders_over_the_limit_wait_for_the_next_day(db, ana):
    for number in range(3):
        reminder(db, ana, f"reminder {number}", kind=f"k{number}")
    transport = Transport()

    deliver_due(db, transport, now=NOW, reminder_limit=2)
    deliver_due(db, transport, now=NOW + timedelta(hours=1), reminder_limit=2)

    assert transport.sent == ["reminder 0", "reminder 1"]
    waiting = rows(db)["reminder 2"]
    assert waiting.status == EmailStatus.PENDING
    assert (waiting.attempts, waiting.locked_until) == (0, None)

    deliver_due(db, transport, now=NOW + timedelta(days=1), reminder_limit=2)

    assert transport.sent[-1] == "reminder 2"


def test_the_limit_holds_only_the_reminders(db, ana):
    reminder(db, ana, "reminder")
    plain(db, "verification")
    plain(db, "ticket", priority=PRIORITY_TICKET)
    transport = Transport()

    deliver_due(db, transport, now=NOW, reminder_limit=0)

    assert transport.sent == ["ticket", "verification"]


def test_the_limit_comes_from_the_configuration(db, ana, monkeypatch):
    monkeypatch.setattr(settings, "EMAIL_REMINDER_DAILY_LIMIT", 1)
    reminder(db, ana, "reminder 0", kind="a")
    reminder(db, ana, "reminder 1", kind="b")
    transport = Transport()

    deliver_due(db, transport, now=NOW)

    assert transport.sent == ["reminder 0"]


def test_the_default_limit_and_its_validation():
    assert make().EMAIL_REMINDER_DAILY_LIMIT == 100
    with pytest.raises(ValidationError, match="EMAIL_REMINDER_DAILY_LIMIT"):
        make_prod(EMAIL_REMINDER_DAILY_LIMIT=-1)


def test_the_deploy_passes_the_limit_to_the_server():
    block = re.search(
        r"EMAIL_REMINDER_DAILY_LIMIT=\$\{\{ vars\.EMAIL_REMINDER_DAILY_LIMIT \}\}",
        CD_WORKFLOW.read_text(encoding="utf-8"),
    )

    assert block, "cd.yml does not pass EMAIL_REMINDER_DAILY_LIMIT"


def test_a_reminder_that_fails_does_not_spend_the_day(db, ana):
    reminder(db, ana, "reminder")
    failing = Transport(EmailDeliveryError("unreachable"))

    deliver_due(db, failing, now=NOW, reminder_limit=1)

    assert rows(db)["reminder"].attempts == 1
    assert reminded(db) == []
    transport = Transport()
    deliver_due(db, transport, now=NOW + timedelta(hours=1), reminder_limit=1)
    assert transport.sent == ["reminder"]


def test_two_workers_never_pass_the_limit_together(db, ana, test_engine):
    if test_engine.dialect.name != "postgresql":
        pytest.skip("needs row locks: run with TEST_DATABASE_URL on PostgreSQL")
    for number in range(12):
        reminder(db, ana, f"reminder {number}", kind=f"k{number}")
    transport = Transport()

    def work():
        with Session(test_engine) as session:
            deliver_due(session, transport, now=NOW, reminder_limit=5)

    workers = [threading.Thread(target=work) for _ in range(3)]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join(30)

    assert len(transport.sent) == len(set(transport.sent)) == 5


# --- reminders never use the second server -------------------------------------------


def _failover(test_engine, primary, fallback, daily_limit=0):
    return FailoverEmailSender(
        primary,
        fallback,
        lambda: Session(test_engine),
        daily_limit=daily_limit,
        clock=lambda: NOW,
    )


def test_without_primary_quota_a_reminder_waits_and_a_ticket_goes(db, ana, test_engine):
    reminder(db, ana, "reminder")
    plain(db, "verification")
    plain(db, "ticket", priority=PRIORITY_TICKET)
    primary, fallback = Transport(), Transport()
    sender = _failover(test_engine, primary, fallback, daily_limit=1)

    deliver_due(db, sender, now=NOW, reminder_limit=10)

    assert primary.sent == ["ticket"]
    assert fallback.sent == ["verification"]
    waiting = rows(db)["reminder"]
    assert (waiting.status, waiting.attempts) == (EmailStatus.PENDING, 0)
    # Its place in the day of reminders was given back.
    assert queue_stats(db, now=NOW)["reminders_sent_today"] == 0


def test_a_quota_refusal_makes_the_reminder_wait(db, ana, test_engine):
    reminder(db, ana, "reminder")
    primary = Transport(EmailDeliveryError("quota", classify_error(QUOTA)))
    fallback = Transport()

    deliver_due(
        db, _failover(test_engine, primary, fallback), now=NOW, reminder_limit=10
    )

    assert fallback.sent == []
    assert rows(db)["reminder"].attempts == 0
    usage = usage_on(db, NOW.date())
    assert usage["primary_exhausted_today"] is True
    assert usage["primary_sent_today"] == 0


def test_a_reminder_that_the_primary_cannot_send_is_retried_not_moved(
    db, ana, test_engine
):
    reminder(db, ana, "reminder")
    primary = Transport(EmailDeliveryError("unreachable"))
    fallback = Transport()

    deliver_due(
        db, _failover(test_engine, primary, fallback), now=NOW, reminder_limit=10
    )

    assert fallback.sent == []
    assert rows(db)["reminder"].attempts == 1
    assert usage_on(db, NOW.date())["primary_sent_today"] == 0


# --- who was reminded, and when ------------------------------------------------------


def test_it_keeps_when_each_person_was_last_reminded(db, ana):
    reminder(db, ana, "first", when=NOW)
    plain(db, "verification")

    deliver_due(db, Transport(), now=NOW, reminder_limit=10)

    assert reminded(db) == [(ana.id, "shirt", NOW)]

    later = NOW + timedelta(days=4)
    reminder(db, ana, "second", when=later)
    deliver_due(db, Transport(), now=later, reminder_limit=10)

    assert reminded(db) == [(ana.id, "shirt", later)]


def test_the_status_does_not_call_held_reminders_a_stuck_queue(db, ana):
    reminder(db, ana, "reminder")
    later = datetime.now(UTC) + timedelta(hours=2)

    stats = queue_stats(db, now=later)

    assert stats["oldest_pending_seconds"] is None
    assert (stats["pending"], stats["reminders_pending"]) == (1, 1)
    plain(db, "verification")
    assert queue_stats(db, now=later)["oldest_pending_seconds"] >= 3600


# --- what each email is --------------------------------------------------------------


def test_account_emails_are_in_the_middle(db, test_engine):
    """Verification, password recovery and the password-changed notice all go through
    this sender."""
    OutboxEmailSender(lambda: Session(test_engine)).send_html(
        "ana@example.com", "Confirma o teu email", "<p>x</p>"
    )

    assert rows(db)["Confirma o teu email"].priority == PRIORITY_NORMAL


def test_the_ticket_goes_first_and_the_shirt_reminder_last(world, monkeypatch):  # noqa: F811
    world.seed()
    old = world.user("old", student=True)
    pay(world, old, world.buy(old, tier="acesso").json()["reference"])
    with world.session() as db:
        db.scalar(select(Ticket)).shirt_size = None
        db.commit()
        ask_shirt_size.queue_shirt_size_emails(db)

        by_key = {
            row.dedupe_key.split(":")[0]: row for row in db.scalars(select(EmailOutbox))
        }
        ticket = db.scalar(select(Ticket))

        assert by_key["ticket"].priority == PRIORITY_TICKET
        assert by_key["ticket"].reminder_kind is None
        shirt = by_key["shirt"]
        assert shirt.priority == PRIORITY_REMINDER
        assert (shirt.reminder_user_id, shirt.reminder_kind) == (
            ticket.user_id,
            "shirt",
        )
