"""Giving money back from the page of a payment (``POST .../payments/{ref}/refund``).

The gateway is a fake that behaves like Stripe's refund: one idempotency key per
payment, so asking twice for the same payment never gives the money back twice.
"""

import os
import threading
import time

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.domains.admin import payments
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Department
from app.domains.payments.gateway import AlreadyRefundedError, PaymentGatewayError
from app.domains.payments.models import TicketTier, Transaction, TransactionStatus
from app.domains.payments.service import refund_payment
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

REASON = {"reason": "site_error"}
DUE = "ENEI-0000000201"
PAID = "ENEI-0000000202"
PENDING = "ENEI-0000000203"
OTHERS = "ENEI-0000000204"


def refund_url(reference: str) -> str:
    return f"/api/admin/payments/{reference}/refund"


class FakeStripe:
    """Behaves like the provider: the second refund of a payment is the first one."""

    name = "stripe"

    def __init__(self, *, error: Exception | None = None, delay: float = 0.0):
        self.error = error
        self.delay = delay
        self.calls: list[dict] = []
        self.refunded: dict[str, str] = {}
        self.lock = threading.Lock()

    def refund(self, *, reference, provider_reference, amount_cents, description):
        self.calls.append(
            {
                "reference": reference,
                "provider_reference": provider_reference,
                "amount_cents": amount_cents,
            }
        )
        if self.error is not None:
            raise self.error
        time.sleep(self.delay)
        with self.lock:
            return self.refunded.setdefault(reference, f"re_{reference[-4:]}")


@pytest.fixture
def stripe():
    fake = FakeStripe()
    app.dependency_overrides[payments.payment_gateway] = lambda: fake
    return fake


@pytest.fixture
def shop(db_session):
    tiers = seed_ticket_tiers(db_session)
    ana = make_user(db_session, "ana@gmail.com", name="Ana Lúcia Tomás")
    add_payment(
        db_session,
        ana,
        tiers,
        reference=DUE,
        status_=TransactionStatus.REFUND_DUE,
        ticket=None,
    )
    bruno = make_user(db_session, "bruno@gmail.com", name="Bruno Reis")
    add_payment(db_session, bruno, tiers, reference=PAID)
    carla = make_user(db_session, "carla@gmail.com", name="Carla Dias")
    for reference, status_ in (
        (PENDING, TransactionStatus.PENDING),
        ("ENEI-0000000205", TransactionStatus.FAILED),
        ("ENEI-0000000206", TransactionStatus.EXPIRED),
    ):
        add_payment(
            db_session,
            carla,
            tiers,
            reference=reference,
            status_=status_,
            ticket=PaymentStatus.PENDING if reference == PENDING else None,
        )
    return {"ana": ana, "bruno": bruno, "carla": carla, "tiers": tiers}


def treasurer(
    client, db_session, department=Department.TESOUREIRO, email="rui@example.com"
):
    staff = make_staff(db_session, email, department, name="Rui Costa")
    login(client, email)
    confirm_password(client)
    return staff


def entries(db_session, *actions):
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AdminAuditLog)
            .where(AdminAuditLog.action.in_(actions))
            .order_by(AdminAuditLog.id)
        )
    )


def transaction(db_session, reference) -> Transaction:
    db_session.expire_all()
    return db_session.scalar(
        select(Transaction).where(Transaction.reference == reference)
    )


def ticket(db_session, reference) -> Ticket | None:
    db_session.expire_all()
    return db_session.scalar(
        select(Ticket).where(Ticket.transaction_reference == reference)
    )


# --- the cases that give money back ---------------------------------------------------


def test_a_payment_that_arrived_with_no_ticket_to_give_is_refunded(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    response = auth_client.post(refund_url(DUE), json=REASON)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json() == {
        "reference": DUE,
        "status": "refunded",
        "amount_cents": 5000,
        "ticket_cancelled": False,
        "already_refunded": False,
    }
    assert transaction(db_session, DUE).status is TransactionStatus.REFUNDED
    assert [c["reference"] for c in stripe.calls] == [DUE]
    assert stripe.calls[0]["amount_cents"] == 5000
    assert stripe.calls[0]["provider_reference"] == "pi_000201"


def test_a_confirmed_payment_is_refunded_and_its_ticket_cancelled(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    response = auth_client.post(refund_url(PAID), json={"reason": "duplicate"})

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()["ticket_cancelled"] is True
    assert transaction(db_session, PAID).status is TransactionStatus.REFUNDED
    assert ticket(db_session, PAID).payment_status is PaymentStatus.CANCELLED
    assert ticket(db_session, PAID).cancelled_at is not None


def test_the_ticket_of_another_payment_of_the_same_person_is_not_touched(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    bruno = shop["bruno"]
    add_payment(
        db_session,
        bruno,
        shop["tiers"],
        reference=OTHERS,
        status_=TransactionStatus.REFUND_DUE,
        ticket=None,
    )

    assert auth_client.post(refund_url(OTHERS), json=REASON).status_code == 200

    assert ticket(db_session, PAID).payment_status is PaymentStatus.PAID
    assert transaction(db_session, PAID).status is TransactionStatus.CONFIRMED


def test_the_entry_has_the_reference_the_amount_and_the_reason_and_nothing_personal(
    auth_client, db_session, shop, stripe
):
    staff = treasurer(auth_client, db_session)

    auth_client.post(refund_url(PAID), json={"reason": "no_seat"})

    (entry,) = entries(db_session, "payments.refund")
    assert entry.actor_user_id == staff.id
    assert entry.target_type == "payment"
    assert entry.target_id == PAID
    assert entry.detail == {
        "reason": "no_seat",
        "amount_cents": 5000,
        "ticket_cancelled": True,
    }
    text = str(entry.detail) + str(entry.target_id)
    for personal in ("Bruno", "bruno@", "123456789", "Rua das Flores"):
        assert personal not in text


# --- safe to repeat -------------------------------------------------------------------


def test_asking_twice_gives_the_money_back_once_and_leaves_one_entry(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    first = auth_client.post(refund_url(PAID), json=REASON)
    second = auth_client.post(refund_url(PAID), json=REASON)

    assert first.status_code == second.status_code == 200
    assert second.json()["already_refunded"] is True
    assert second.json()["ticket_cancelled"] is False
    assert len(stripe.calls) == 1
    assert len(entries(db_session, "payments.refund")) == 1


@pytest.mark.skipif(
    not (os.environ.get("TEST_DATABASE_URL") or "").startswith("postgresql"),
    reason="row-level locking requires PostgreSQL",
)
def test_two_clicks_at_the_same_time_refund_the_payment_once(
    auth_client, db_session, shop, test_engine
):
    """What the route runs after its entry, with two sessions at once (the test client
    shares one session, so the route itself cannot be raced here)."""
    slow = FakeStripe(delay=0.3)
    answers: list[str] = []

    def click():
        with Session(test_engine) as session:
            answers.append(refund_payment(session, PAID, slow).status.value)

    threads = [threading.Thread(target=click) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert answers == ["refunded", "refunded"]
    # Both asked the provider with the same payment: it answers the first refund
    # again, so the money leaves once.
    assert {c["reference"] for c in slow.calls} == {PAID}
    assert len(slow.refunded) == 1
    assert transaction(db_session, PAID).status is TransactionStatus.REFUNDED
    assert ticket(db_session, PAID).payment_status is PaymentStatus.CANCELLED


def test_a_payment_the_provider_already_refunded_just_closes(
    auth_client, db_session, shop
):
    app.dependency_overrides[payments.payment_gateway] = lambda: FakeStripe(
        error=AlreadyRefundedError("already")
    )
    treasurer(auth_client, db_session)

    response = auth_client.post(refund_url(PAID), json=REASON)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert transaction(db_session, PAID).status is TransactionStatus.REFUNDED


# --- what cannot be refunded ----------------------------------------------------------


@pytest.mark.parametrize("reference", [PENDING, "ENEI-0000000205", "ENEI-0000000206"])
def test_a_payment_that_never_arrived_has_nothing_to_refund(
    auth_client, db_session, shop, stripe, reference
):
    treasurer(auth_client, db_session)

    response = auth_client.post(refund_url(reference), json=REASON)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "nothing_to_refund"
    assert stripe.calls == []
    assert entries(db_session, "payments.refund") == []


def test_an_unknown_or_overlong_reference_is_not_found(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    for reference in ("ENEI-9999999999", "X" * 40):
        response = auth_client.post(refund_url(reference), json=REASON)
        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "not_found"
    assert stripe.calls == []


def test_a_payment_of_another_provider_is_not_refunded_here(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    row = transaction(db_session, PAID)
    row.provider = "ifthenpay"
    db_session.commit()

    response = auth_client.post(refund_url(PAID), json=REASON)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "not_refundable_here"
    assert stripe.calls == [] and entries(db_session, "payments.refund") == []


def test_a_payment_without_its_provider_reference_is_not_refunded_here(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    transaction(db_session, PAID).provider_reference = None
    db_session.commit()

    response = auth_client.post(refund_url(PAID), json=REASON)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert stripe.calls == []


def test_nobody_refunds_a_payment_of_their_own_account(
    auth_client, db_session, shop, stripe
):
    rui = treasurer(auth_client, db_session)
    add_payment(db_session, rui, shop["tiers"], reference=OTHERS, tier=TicketTier.GERAL)

    response = auth_client.post(refund_url(OTHERS), json=REASON)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "own_payment"
    assert stripe.calls == [] and entries(db_session, "payments.refund") == []
    assert transaction(db_session, OTHERS).status is TransactionStatus.CONFIRMED


# --- the request ----------------------------------------------------------------------


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"reason": ""},
        {"reason": "porque sim"},
        {"reason": "site_error", "note": "texto livre"},
        {"reason": None},
    ],
)
def test_the_reason_comes_from_the_closed_list(
    auth_client, db_session, shop, stripe, body
):
    treasurer(auth_client, db_session)

    response = auth_client.post(refund_url(PAID), json=body)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert stripe.calls == []


@pytest.mark.parametrize("reason", ["no_seat", "duplicate", "site_error", "other"])
def test_each_reason_is_accepted(auth_client, db_session, shop, stripe, reason):
    treasurer(auth_client, db_session)

    body = {"reason": reason}
    if reason == "other":
        body["note"] = "Pedido da direção"

    assert auth_client.post(refund_url(DUE), json=body).status_code == 200


# --- who may --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "department", [Department.TESOUREIRO, Department.PRESIDENTE, Department.TECH]
)
def test_the_treasurer_the_president_and_tech_may_refund(
    auth_client, db_session, shop, stripe, department
):
    treasurer(auth_client, db_session, department)

    assert auth_client.post(refund_url(DUE), json=REASON).status_code == 200


@pytest.mark.parametrize(
    "department",
    [Department.COMERCIAL, Department.MARKETING, Department.LOGISTICA, Department.MESA],
)
def test_the_other_departments_cannot_and_nothing_happens(
    auth_client, db_session, shop, stripe, department
):
    treasurer(auth_client, db_session, department)

    response = auth_client.post(refund_url(DUE), json=REASON)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert stripe.calls == []
    assert transaction(db_session, DUE).status is TransactionStatus.REFUND_DUE


def test_without_the_password_typed_again_it_asks_for_it(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    unconfirm(db_session)

    response = auth_client.post(refund_url(DUE), json=REASON)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    assert stripe.calls == []


def test_an_account_that_never_entered_the_panel_is_refused(
    auth_client, db_session, shop, stripe
):
    from tests.admin_helpers import site_login

    make_user(db_session, "normal@example.com", name="Normal")
    site_login(auth_client, "normal@example.com")

    response = auth_client.post(refund_url(DUE), json=REASON)

    assert response.status_code == status.HTTP_401_UNAUTHORIZED
    assert response.json()["detail"]["code"] == "admin_login_required"
    assert stripe.calls == []


def test_the_site_headers_are_needed(auth_client, db_session, shop, stripe):
    treasurer(auth_client, db_session)
    del auth_client.headers["X-Admin-Request"]

    assert auth_client.post(refund_url(DUE), json=REASON).status_code == 403
    assert stripe.calls == []


# --- when the provider fails ----------------------------------------------------------


def test_a_provider_failure_leaves_the_payment_as_it_was_and_says_so(
    auth_client, db_session, shop
):
    failing = FakeStripe(error=PaymentGatewayError("boom: sk_live_secret", code="x"))
    app.dependency_overrides[payments.payment_gateway] = lambda: failing
    treasurer(auth_client, db_session)

    response = auth_client.post(refund_url(PAID), json=REASON)

    assert response.status_code == status.HTTP_502_BAD_GATEWAY
    assert response.json()["detail"]["code"] == "provider_error"
    assert "sk_live" not in response.text and "boom" not in response.text
    assert transaction(db_session, PAID).status is TransactionStatus.CONFIRMED
    assert ticket(db_session, PAID).payment_status is PaymentStatus.PAID
    assert [
        e.action
        for e in entries(db_session, "payments.refund", "payments.refund_failed")
    ] == [
        "payments.refund",
        "payments.refund_failed",
    ]


def test_after_a_failure_asking_again_works(auth_client, db_session, shop):
    flaky = FakeStripe(error=PaymentGatewayError("down"))
    app.dependency_overrides[payments.payment_gateway] = lambda: flaky
    treasurer(auth_client, db_session)
    assert auth_client.post(refund_url(PAID), json=REASON).status_code == 502

    flaky.error = None
    response = auth_client.post(refund_url(PAID), json=REASON)

    assert response.status_code == 200
    assert transaction(db_session, PAID).status is TransactionStatus.REFUNDED


def test_with_payments_off_it_says_so(auth_client, db_session, shop, monkeypatch):
    treasurer(auth_client, db_session)
    monkeypatch.setattr(settings, "PAYMENTS_MODE", "off")

    response = auth_client.post(refund_url(DUE), json=REASON)

    assert response.status_code == status.HTTP_503_SERVICE_UNAVAILABLE
    assert response.json()["detail"]["code"] == "payments_off"
    assert transaction(db_session, DUE).status is TransactionStatus.REFUND_DUE


def test_refunds_are_limited_per_account(
    auth_client, db_session, shop, stripe, monkeypatch
):
    monkeypatch.setattr(settings, "RATE_LIMIT_ADMIN_REFUND_PER_MINUTE", 2)
    treasurer(auth_client, db_session)

    codes = [
        auth_client.post(refund_url(reference), json=REASON).status_code
        for reference in (DUE, PAID, PENDING)
    ]

    assert codes == [200, 200, status.HTTP_429_TOO_MANY_REQUESTS]


def test_reading_the_payment_afterwards_shows_it_refunded(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    auth_client.post(refund_url(PAID), json=REASON)

    page = auth_client.get(f"/api/admin/payments/{PAID}").json()

    assert page["status"] == "refunded"
    assert page["ticket_status"] == "cancelled"


def test_other_needs_the_reason_written_before_any_money_moves(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    response = auth_client.post(refund_url(PAID), json={"reason": "other"})

    assert response.json()["detail"]["code"] == "note_required"
    assert stripe.calls == []
    assert entries(db_session, "payments.refund") == []


def test_the_written_reason_goes_to_the_log(auth_client, db_session, shop, stripe):
    treasurer(auth_client, db_session)
    body = {"reason": "other", "note": "Pedido da direção"}

    assert auth_client.post(refund_url(PAID), json=body).status_code == 200

    (entry,) = entries(db_session, "payments.refund")
    assert entry.detail["note"] == "Pedido da direção"
