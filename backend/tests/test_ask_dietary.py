"""The one email about food restrictions, and the sentence in the ticket email."""

import threading
import time
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from html import unescape

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.email.models import PRIORITY_REMINDER, EmailOutbox, OneOffEmail
from app.core.email.templates import DIETARY_SUBJECT
from app.domains.admin import site_settings
from app.domains.tickets.models import PaymentStatus, Ticket
from app.domains.users import ask_dietary
from app.domains.users.models import DietaryPreference, User
from tests.test_payment_pipeline import pay, world  # noqa: F401

BEFORE = datetime(2026, 12, 25, 23, 59, 59, tzinfo=UTC)
AFTER = datetime(2026, 12, 26, tzinfo=UTC)
PHRASE = (
    "Refeições: se tiveres alguma restrição alimentar, indica-a na tua área pessoal, "
    "no teu bilhete."
)
# The approved text of the one email, word for word.
APPROVED = (
    "A tua alimentação",
    "Tens alguma restrição?",
    "O teu bilhete do ENEI 2027 inclui refeições. Se tiveres alguma restrição "
    "alimentar, podes dizer-nos qual na tua área pessoal.",
    "Se não tiveres nenhuma, não precisas de fazer nada. Só te escrevemos sobre isto "
    "uma vez.",
    "Indicar restrições",
    "Recebes este email porque compraste um bilhete com refeições no site do ENEI "
    "2027.",
)


def _deadline(monkeypatch, moment: datetime) -> None:
    """The deadline of the restrictions, without depending on today's date."""
    spec = site_settings.SETTINGS["dietary_closes_at"]
    monkeypatch.setitem(
        site_settings.SETTINGS, "dietary_closes_at", replace(spec, default=moment)
    )
    site_settings.clear_cache()


@pytest.fixture(autouse=True)
def deadline_far_away(monkeypatch):
    _deadline(monkeypatch, datetime(2099, 1, 1, tzinfo=UTC))


@pytest.fixture
def command(world, monkeypatch):  # noqa: F811
    monkeypatch.setattr(ask_dietary, "SessionLocal", world.session)
    return ask_dietary.main


def buyer(world, name, tier="refeicoes", *, bought=BEFORE):  # noqa: F811
    """A person with a paid ticket of ``tier``, bought at ``bought``."""
    student = tier in {"acesso", "refeicoes", "completo"}
    client = world.user(name, student=student)
    reference = world.buy(client, tier=tier).json()["reference"]
    assert pay(world, client, reference).status_code == 200
    with world.session() as db:
        ticket = db.scalar(
            select(Ticket).where(Ticket.transaction_reference == reference)
        )
        ticket.paid_at = bought
        db.commit()
    return client


def queued(world):  # noqa: F811
    with world.session() as db:
        return db.scalars(
            select(EmailOutbox)
            .where(EmailOutbox.dedupe_key.like("dietary:%"))
            .order_by(EmailOutbox.id)
        ).all()


def recorded(world):  # noqa: F811
    with world.session() as db:
        return db.get(OneOffEmail, ask_dietary.NAME)


def test_without_send_it_only_counts(world, command, capsys):  # noqa: F811
    world.seed()
    buyer(world, "ana")

    assert command([]) == 0

    out = capsys.readouterr().out
    assert out.startswith("1 people with meals said nothing")
    assert "--send" in out
    assert "ana@" not in out
    assert queued(world) == []
    assert recorded(world) is None


def test_it_goes_only_to_who_has_meals_and_said_nothing(
    world,  # noqa: F811
    command,
    capsys,
):
    world.seed()
    for name, tier in (
        ("refeicoes", "refeicoes"),
        ("completo", "completo"),
        ("geralref", "geral_refeicoes"),
        ("acesso", "acesso"),
        ("geral", "geral"),
        ("said", "completo"),
        ("cancelled", "completo"),
        ("inactive", "completo"),
    ):
        buyer(world, name, tier)
    buyer(world, "late", "completo", bought=AFTER)  # whenever they bought
    world.user("noticket")
    with world.session() as db:
        by_name = {user.email.split("@")[0]: user for user in db.scalars(select(User))}
        db.add(
            DietaryPreference(
                user_id=by_name["said"].id,
                vegetarian=True,
                vegan=False,
                gluten_free=False,
                lactose_free=False,
            )
        )
        ticket = db.scalar(
            select(Ticket).where(Ticket.user_id == by_name["cancelled"].id)
        )
        ticket.payment_status = PaymentStatus.CANCELLED
        by_name["inactive"].is_active = False
        db.commit()

    assert command(["--send"]) == 0

    addresses = sorted(row.to_email.split("@")[0] for row in queued(world))
    assert addresses == ["completo", "geralref", "late", "refeicoes"]
    assert recorded(world).recipients == 4
    assert "4 emails queued" in capsys.readouterr().out


def test_the_email_is_the_approved_text_with_a_link_to_the_account(
    world,  # noqa: F811
    command,
):
    world.seed()
    buyer(world, "ana")

    command(["--send"])

    (row,) = queued(world)
    assert row.subject == DIETARY_SUBJECT == "Tens alguma restrição alimentar?"
    html = unescape(row.html_body)
    for sentence in APPROVED:
        assert sentence in html
    for sentence in APPROVED[1:]:
        assert sentence in row.text_body
    assert "Olá" in html and "Olá Ana." in row.text_body
    assert 'href="' in html and "/perfil" in html
    assert "/perfil" in row.text_body
    assert "Se o botão não abrir" in html
    # The deadline can change: the email does not say it.
    assert "março" not in html and "março" not in row.text_body


def test_it_is_refused_the_second_time_even_after_the_queue_forgot(
    world,  # noqa: F811
    command,
    capsys,
):
    world.seed()
    buyer(world, "ana")
    assert command(["--send"]) == 0
    with world.session() as db:  # what the queue does after a week
        db.execute(delete(EmailOutbox))
        db.commit()
    buyer(world, "rui", "completo")
    capsys.readouterr()

    assert command(["--send"]) == 1

    assert "already sent" in capsys.readouterr().out
    assert queued(world) == []
    with world.session() as db:
        with pytest.raises(ask_dietary.AlreadySentError):
            ask_dietary.queue_dietary_emails(db)
    assert queued(world) == []
    assert command([]) == 0  # only looking is not an error
    assert "already sent" in capsys.readouterr().out


def test_two_runs_at_the_same_time_send_it_once(world, monkeypatch):  # noqa: F811
    if world.engine.dialect.name != "postgresql":
        pytest.skip("needs two transactions: run with TEST_DATABASE_URL on PostgreSQL")
    world.seed()
    buyer(world, "ana")
    buyer(world, "rui", "completo")
    first_is_queueing = threading.Event()
    let_the_first_finish = threading.Event()
    real_enqueue = ask_dietary.enqueue_email
    results = {}

    def slow_enqueue(*args, **kwargs):
        if threading.current_thread().name == "first":
            first_is_queueing.set()
            let_the_first_finish.wait(10)
        return real_enqueue(*args, **kwargs)

    monkeypatch.setattr(ask_dietary, "enqueue_email", slow_enqueue)

    def run():
        name = threading.current_thread().name
        with Session(world.engine) as db:
            try:
                results[name] = ask_dietary.queue_dietary_emails(db)
            except ask_dietary.AlreadySentError:
                results[name] = "refused"

    first = threading.Thread(target=run, name="first")
    second = threading.Thread(target=run, name="second")
    first.start()
    assert first_is_queueing.wait(5)
    second.start()
    time.sleep(0.4)  # the second one is now waiting on the first
    assert "second" not in results
    let_the_first_finish.set()
    for thread in (first, second):
        thread.join(10)

    assert results == {"first": 2, "second": "refused"}
    assert len(queued(world)) == 2


def test_a_failure_halfway_queues_nobody_and_can_be_run_again(
    world,  # noqa: F811
    command,
    monkeypatch,
):
    world.seed()
    buyer(world, "ana")
    buyer(world, "rui", "completo")
    real_enqueue = ask_dietary.enqueue_email
    calls = []

    def fails_on_the_second(*args, **kwargs):
        calls.append(1)
        if len(calls) == 2:
            raise RuntimeError("the database went away")
        return real_enqueue(*args, **kwargs)

    monkeypatch.setattr(ask_dietary, "enqueue_email", fails_on_the_second)

    with pytest.raises(RuntimeError):
        command(["--send"])

    assert queued(world) == []
    assert recorded(world) is None
    monkeypatch.setattr(ask_dietary, "enqueue_email", real_enqueue)
    assert command(["--send"]) == 0
    assert len(queued(world)) == 2


def test_after_the_deadline_nothing_is_sent_or_recorded(
    world,  # noqa: F811
    command,
    monkeypatch,
    capsys,
):
    world.seed()
    buyer(world, "ana")
    _deadline(monkeypatch, datetime.now(UTC) - timedelta(minutes=1))

    assert command(["--send"]) == 0

    assert "deadline to give them has passed" in capsys.readouterr().out
    with world.session() as db:
        assert ask_dietary.queue_dietary_emails(db) == 0
    assert queued(world) == []
    assert recorded(world) is None


def test_with_nobody_to_ask_the_only_time_is_not_spent(
    world,  # noqa: F811
    command,
    capsys,
):
    world.seed()
    buyer(world, "ana", "geral")

    assert command(["--send"]) == 0

    assert "0 emails queued" in capsys.readouterr().out
    assert recorded(world) is None


# --- the sentence in the ticket email --------------------------------------------


def ticket_email(world) -> tuple[str, str]:  # noqa: F811
    with world.session() as db:
        row = db.scalar(
            select(EmailOutbox).where(EmailOutbox.dedupe_key.like("ticket:%"))
        )
        return unescape(row.html_body), row.text_body


@pytest.mark.parametrize("tier", ["refeicoes", "completo", "geral_refeicoes"])
def test_a_ticket_with_meals_says_where_to_give_restrictions(
    world,  # noqa: F811
    tier,
):
    world.seed()
    buyer(world, "ana", tier)

    html, text = ticket_email(world)

    assert PHRASE in html and PHRASE in text
    # Before the paragraph about the invoice.
    assert html.index(PHRASE) < html.index("Fatura:")
    assert text.index(PHRASE) < text.index("Fatura:")


@pytest.mark.parametrize("tier", ["acesso", "geral"])
def test_a_ticket_without_meals_says_nothing_about_restrictions(
    world,  # noqa: F811
    tier,
):
    world.seed()
    buyer(world, "ana", tier)

    html, text = ticket_email(world)

    assert "restrição" not in html and "restrição" not in text
    assert "Fatura:" in html and "Fatura:" in text


def test_after_the_deadline_the_ticket_email_no_longer_says_it(
    world,  # noqa: F811
    monkeypatch,
):
    world.seed()
    _deadline(monkeypatch, datetime.now(UTC) - timedelta(minutes=1))
    buyer(world, "ana", "completo")

    html, text = ticket_email(world)

    assert "restrição" not in html and "restrição" not in text


def test_the_email_waits_its_turn_as_a_reminder(world, command):  # noqa: F811
    world.seed()
    buyer(world, "ana")

    command(["--send"])

    (row,) = queued(world)
    # Last in the queue and inside the daily limit: a ticket is never behind it.
    assert row.priority == PRIORITY_REMINDER
    assert row.reminder_kind == "dietary"
    with world.session() as db:
        assert db.get(User, row.reminder_user_id).email == row.to_email
