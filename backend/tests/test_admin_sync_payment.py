"""Making the site count a payment that Stripe received
(``POST /api/admin/payments/{ref}/sync``).

Stripe is a fake that says what it says; the confirmation itself is the one the webhook
runs (``confirm_transaction``), so the ticket, the stock and "the person already has a
ticket" are the same rules.
"""

import os
import threading

import pytest
from fastapi import status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.domains.admin import payments
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Department
from app.domains.payments.gateway import PaymentGatewayError
from app.domains.payments.models import Transaction, TransactionStatus
from app.domains.payments.service import confirm_transaction
from app.domains.tickets.models import PaymentStatus, Ticket
from app.main import app
from tests.admin_helpers import (
    confirm_password,
    login,
    make_staff,
    make_user,
    unconfirm,
)
from tests.helpers import seed_ticket_tiers
from tests.test_admin_payments import add_payment

LATE = "ENEI-0000000601"
OTHER = "ENEI-0000000602"
Paid = TransactionStatus.CONFIRMED


def url(reference: str) -> str:
    return f"/api/admin/payments/{reference}/sync"


class FakeStripe:
    """What Stripe says about a payment: state, amount received, amount given back."""

    name = "stripe"

    def __init__(
        self,
        *,
        state=TransactionStatus.CONFIRMED,
        received=5000,
        currency="eur",
        refunded=0,
        found: str | None = "pi_000601",
        error: Exception | None = None,
    ):
        self.state, self.received, self.currency = state, received, currency
        self.refunded, self.found, self.error = refunded, found, error
        self.asked: list[str] = []

    def _ask(self, what):
        self.asked.append(what)
        if self.error is not None:
            raise self.error

    def get_status(self, *, reference, provider_reference):
        self._ask("status")
        return self.state

    def paid_amount(self, *, reference, provider_reference):
        self._ask("amount")
        return self.currency, self.received

    def refunded_cents(self, *, reference, provider_reference):
        self._ask("refunded")
        return self.refunded

    def find_payment(self, *, reference):
        self._ask("find")
        return self.found


@pytest.fixture
def stripe():
    fake = FakeStripe()
    app.dependency_overrides[payments.payment_gateway] = lambda: fake
    return fake


def serve(fake):
    app.dependency_overrides[payments.payment_gateway] = lambda: fake
    return fake


@pytest.fixture
def shop(db_session):
    tiers = seed_ticket_tiers(db_session)
    bruno = make_user(db_session, "bruno@gmail.com", name="Bruno Reis")
    add_payment(
        db_session,
        bruno,
        tiers,
        reference=LATE,
        status_=TransactionStatus.EXPIRED,
        ticket=None,
    )
    carla = make_user(db_session, "carla@gmail.com", name="Carla Dias")
    add_payment(db_session, carla, tiers, reference=OTHER)
    return {"bruno": bruno, "carla": carla, "tiers": tiers}


def treasurer(client, db_session, department=Department.TESOUREIRO):
    staff = make_staff(db_session, "rui@example.com", department, name="Rui Costa")
    login(client, "rui@example.com")
    confirm_password(client)
    return staff


def sync(client, reference=LATE):
    return client.post(url(reference))


def transaction(db_session, reference=LATE) -> Transaction:
    db_session.expire_all()
    return db_session.scalar(
        select(Transaction).where(Transaction.reference == reference)
    )


def tickets(db_session, reference=LATE) -> list[Ticket]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(Ticket).where(Ticket.transaction_reference == reference)
        )
    )


def entries(db_session):
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AdminAuditLog).where(AdminAuditLog.action == "payments.sync")
        )
    )


# --- what it does -------------------------------------------------------------------


@pytest.mark.parametrize(
    "state",
    [TransactionStatus.PENDING, TransactionStatus.FAILED, TransactionStatus.EXPIRED],
)
def test_a_payment_stripe_received_is_counted_and_gets_its_ticket(
    auth_client, db_session, shop, stripe, state
):
    treasurer(auth_client, db_session)
    row = transaction(db_session)
    row.status = state
    db_session.commit()

    response = sync(auth_client)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json() == {
        "reference": LATE,
        "outcome": "synced",
        "status": "confirmed",
        "stripe_status": "confirmed",
        "ticket_issued": True,
    }
    assert transaction(db_session).status is Paid
    assert transaction(db_session).confirmed_at is not None
    (ticket,) = tickets(db_session)
    assert ticket.payment_status is PaymentStatus.PAID
    assert ticket.user_id == shop["bruno"].id


def test_the_entry_says_where_it_came_from_and_nothing_personal(
    auth_client, db_session, shop, stripe
):
    staff = treasurer(auth_client, db_session)

    sync(auth_client)

    (entry,) = entries(db_session)
    assert entry.actor_user_id == staff.id and entry.target_id == LATE
    assert entry.detail == {"from_status": "expired", "amount_cents": 5000}
    text = str(entry.detail) + str(entry.target_id)
    assert "Bruno" not in text and "gmail" not in text


def test_the_other_payment_and_its_ticket_are_not_touched(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    sync(auth_client)

    assert transaction(db_session, OTHER).status is Paid
    assert len(tickets(db_session, OTHER)) == 1


def test_asking_again_changes_nothing_and_leaves_one_ticket_and_one_entry(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    sync(auth_client)
    asked = len(stripe.asked)

    again = sync(auth_client)

    assert again.status_code == status.HTTP_200_OK
    assert again.json()["outcome"] == "already_counted"
    assert len(stripe.asked) == asked  # not even asked
    assert len(tickets(db_session)) == 1 and len(entries(db_session)) == 1


@pytest.mark.parametrize(
    "state",
    [
        TransactionStatus.CONFIRMED,
        TransactionStatus.REFUND_DUE,
        TransactionStatus.REFUNDED,
    ],
)
def test_a_payment_the_site_already_counts_has_nothing_to_sync(
    auth_client, db_session, shop, stripe, state
):
    treasurer(auth_client, db_session)
    transaction(db_session).status = state
    db_session.commit()

    response = sync(auth_client)

    assert response.json()["outcome"] == "already_counted"
    assert response.json()["status"] == state.value
    assert stripe.asked == [] and entries(db_session) == []
    assert tickets(db_session) == []


# --- when Stripe did not receive it ---------------------------------------------------


@pytest.mark.parametrize(
    "state",
    [TransactionStatus.PENDING, TransactionStatus.FAILED, TransactionStatus.EXPIRED],
)
def test_a_payment_stripe_did_not_receive_stays_as_it_is(
    auth_client, db_session, shop, state
):
    serve(FakeStripe(state=state))
    treasurer(auth_client, db_session)

    response = sync(auth_client)

    assert response.status_code == status.HTTP_200_OK
    assert response.json()["outcome"] == "not_paid_at_stripe"
    assert response.json()["stripe_status"] == state.value
    assert transaction(db_session).status is TransactionStatus.EXPIRED
    assert tickets(db_session) == [] and entries(db_session) == []


def test_a_payment_stripe_does_not_know_stays_as_it_is(auth_client, db_session, shop):
    serve(FakeStripe(found=None))
    treasurer(auth_client, db_session)
    transaction(db_session).provider_reference = None
    db_session.commit()

    response = sync(auth_client)

    assert response.json()["outcome"] == "not_found_at_stripe"
    assert transaction(db_session).status is TransactionStatus.EXPIRED
    assert entries(db_session) == []


def test_a_payment_whose_stripe_id_was_never_saved_is_found_and_counted(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    transaction(db_session).provider_reference = None
    db_session.commit()

    response = sync(auth_client)

    assert response.json()["outcome"] == "synced"
    assert transaction(db_session).provider_reference == "pi_000601"
    assert "find" in stripe.asked


@pytest.mark.parametrize(
    ("received", "currency"),
    [(4999, "eur"), (5001, "eur"), (5000, "usd"), (None, "eur")],
)
def test_money_that_is_not_what_was_charged_is_not_counted(
    auth_client, db_session, shop, received, currency
):
    serve(FakeStripe(received=received, currency=currency))
    treasurer(auth_client, db_session)

    response = sync(auth_client)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "amount_differs"
    assert transaction(db_session).status is TransactionStatus.EXPIRED
    assert tickets(db_session) == [] and entries(db_session) == []


@pytest.mark.parametrize("refunded", [1, 2000, 5000])
def test_money_that_went_back_does_not_buy_a_ticket(
    auth_client, db_session, shop, refunded
):
    serve(FakeStripe(refunded=refunded))
    treasurer(auth_client, db_session)

    response = sync(auth_client)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "refunded_at_stripe"
    assert transaction(db_session).status is TransactionStatus.EXPIRED
    assert tickets(db_session) == [] and entries(db_session) == []


def test_when_stripe_cannot_be_read_nothing_changes_and_nothing_is_written(
    auth_client, db_session, shop
):
    serve(FakeStripe(error=PaymentGatewayError("down")))
    treasurer(auth_client, db_session)

    response = sync(auth_client)

    assert response.status_code == status.HTTP_502_BAD_GATEWAY
    assert response.json()["detail"]["code"] == "stripe_read_failed"
    assert transaction(db_session).status is TransactionStatus.EXPIRED
    assert tickets(db_session) == [] and entries(db_session) == []


def test_a_payment_of_another_provider_is_not_synced_here(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    transaction(db_session).provider = "seed"
    db_session.commit()

    response = sync(auth_client)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "not_syncable_here"
    assert stripe.asked == []


# --- the rules of the ticket are the webhook's ---------------------------------------


def test_a_person_with_a_ticket_already_gets_no_second_one_and_is_to_be_refunded(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    add_payment(db_session, shop["bruno"], shop["tiers"], reference="ENEI-0000000603")

    response = sync(auth_client)

    assert response.json()["outcome"] == "refund_due"
    assert response.json()["ticket_issued"] is False
    assert transaction(db_session).status is TransactionStatus.REFUND_DUE
    assert tickets(db_session) == []
    assert len(tickets(db_session, "ENEI-0000000603")) == 1


def test_a_modality_that_sold_out_meanwhile_leaves_the_money_to_be_refunded(
    auth_client, db_session, shop, stripe, monkeypatch
):
    treasurer(auth_client, db_session)
    monkeypatch.setattr(settings, "TICKET_STOCK_LIMIT", 1)  # Carla has the only seat

    response = sync(auth_client)

    assert response.json()["outcome"] == "refund_due"
    assert transaction(db_session).status is TransactionStatus.REFUND_DUE
    assert tickets(db_session) == []


# --- who and how ---------------------------------------------------------------------


@pytest.mark.parametrize(
    "department", [Department.TESOUREIRO, Department.PRESIDENTE, Department.TECH]
)
def test_the_treasurer_the_president_and_tech_may(
    auth_client, db_session, shop, stripe, department
):
    treasurer(auth_client, db_session, department)

    assert sync(auth_client).status_code == status.HTTP_200_OK


@pytest.mark.parametrize(
    "department",
    [Department.COMERCIAL, Department.MARKETING, Department.LOGISTICA, Department.MESA],
)
def test_the_other_departments_cannot_and_nothing_happens(
    auth_client, db_session, shop, stripe, department
):
    treasurer(auth_client, db_session, department)

    response = sync(auth_client)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert stripe.asked == [] and tickets(db_session) == []
    assert transaction(db_session).status is TransactionStatus.EXPIRED


def test_nobody_syncs_their_own_payment(auth_client, db_session, shop, stripe):
    rui = treasurer(auth_client, db_session)
    add_payment(
        db_session,
        rui,
        shop["tiers"],
        reference="ENEI-0000000604",
        status_=TransactionStatus.EXPIRED,
        ticket=None,
    )

    response = sync(auth_client, "ENEI-0000000604")

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "own_payment"
    assert stripe.asked == [] and entries(db_session) == []


def test_without_the_password_typed_again_it_asks_for_it(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    unconfirm(db_session)

    response = sync(auth_client)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    assert stripe.asked == []


def test_the_site_headers_are_needed(auth_client, db_session, shop, stripe):
    treasurer(auth_client, db_session)
    del auth_client.headers["X-Admin-Request"]

    assert sync(auth_client).status_code == status.HTTP_403_FORBIDDEN
    assert stripe.asked == []


def test_an_unknown_or_overlong_reference_is_not_found(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    for reference in ("ENEI-0000009999", "ENEI-00000000000000000000"):
        assert sync(auth_client, reference).status_code == status.HTTP_404_NOT_FOUND
    assert stripe.asked == []


def test_payments_off_says_so(auth_client, db_session, shop):
    from fastapi import HTTPException

    def off():
        raise HTTPException(status_code=503, detail={"code": "payments_off"})

    app.dependency_overrides[payments.payment_gateway] = off
    treasurer(auth_client, db_session)

    response = sync(auth_client)

    assert response.status_code == status.HTTP_503_SERVICE_UNAVAILABLE
    assert transaction(db_session).status is TransactionStatus.EXPIRED


def test_syncs_are_limited_per_account(auth_client, db_session, shop, monkeypatch):
    serve(FakeStripe(state=TransactionStatus.PENDING))
    treasurer(auth_client, db_session)
    monkeypatch.setattr(settings, "RATE_LIMIT_ADMIN_SYNC_PER_MINUTE", 2)

    codes = [sync(auth_client).status_code for _ in range(3)]

    assert codes == [200, 200, 429]


# --- two at once (a webhook and a click) ----------------------------------------------


@pytest.mark.skipif(
    not (os.environ.get("TEST_DATABASE_URL") or "").startswith("postgresql"),
    reason="row-level locking requires PostgreSQL",
)
def test_confirmations_at_the_same_moment_issue_one_ticket(
    auth_client, db_session, shop, test_engine
):
    answers: list = []

    def counted():
        with Session(test_engine) as session:
            row = session.scalar(
                select(Transaction).where(Transaction.reference == LATE)
            )
            answers.append(confirm_transaction(session, row).status.value)

    threads = [threading.Thread(target=counted) for _ in range(3)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert set(answers) == {"confirmed"}
    assert (
        db_session.scalar(
            select(func.count())
            .select_from(Ticket)
            .where(Ticket.transaction_reference == LATE)
        )
        == 1
    )
