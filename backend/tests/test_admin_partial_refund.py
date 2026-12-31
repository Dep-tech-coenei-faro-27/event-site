"""Giving back a part of a payment (``POST .../payments/{ref}/partial-refund``).

The gateway is a fake that behaves like Stripe's refund: one idempotency key per refund,
so asking twice with the same key never gives the money back twice. The money must never
leave without a record, and the ticket and the row change together.
"""

import os
import threading
import time
import uuid
from datetime import date

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.domains.admin import partial_refund, payments
from app.domains.admin.models import AdminAuditLog, PaymentRefund
from app.domains.admin.permissions import Department
from app.domains.payments.gateway import PaymentGatewayError, StripeMBWayGateway
from app.domains.payments.models import Transaction, TransactionStatus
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

PAID = "ENEI-0000000402"
OTHER = "ENEI-0000000403"
TODAY = date(2027, 3, 5)  # after the deadline: the dates below are all in the past
ASKED = "2027-01-20"
BODY = {"amount_cents": 2000, "reason": "cannot_attend", "requested_on": ASKED}


def url(reference: str) -> str:
    return f"/api/admin/payments/{reference}/partial-refund"


def key() -> str:
    return str(uuid.uuid4())


def send(client, reference=PAID, body=None, idem=None):
    return client.post(
        url(reference),
        json=BODY if body is None else body,
        headers={"Idempotency-Key": idem or key()},
    )


class FakeStripe:
    """A partial refund: one refund per idempotency key, like the provider."""

    name = "stripe"

    def __init__(self, *, error: Exception | None = None):
        self.error = error
        self.calls: list[dict] = []
        self.refunded: dict[str, str] = {}

    def refund_part(self, **kwargs):
        self.calls.append(kwargs)
        if self.error is not None:
            raise self.error
        return self.refunded.setdefault(
            kwargs["idempotency_key"], f"re_{len(self.refunded):04d}"
        )


@pytest.fixture
def stripe(monkeypatch):
    fake = FakeStripe()
    app.dependency_overrides[payments.payment_gateway] = lambda: fake
    monkeypatch.setattr(partial_refund, "lisbon_today", lambda now=None: TODAY)
    return fake


@pytest.fixture
def shop(db_session):
    tiers = seed_ticket_tiers(db_session)
    bruno = make_user(db_session, "bruno@gmail.com", name="Bruno Reis")
    add_payment(db_session, bruno, tiers, reference=PAID)
    carla = make_user(db_session, "carla@gmail.com", name="Carla Dias")
    add_payment(db_session, carla, tiers, reference=OTHER)
    return {"bruno": bruno, "carla": carla, "tiers": tiers}


def treasurer(client, db_session, department=Department.TESOUREIRO):
    email = "rui@example.com"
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


def refunds(db_session, reference=PAID) -> list[PaymentRefund]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(PaymentRefund)
            .where(PaymentRefund.reference == reference)
            .order_by(PaymentRefund.id)
        )
    )


def transaction(db_session, reference=PAID) -> Transaction:
    db_session.expire_all()
    return db_session.scalar(
        select(Transaction).where(Transaction.reference == reference)
    )


def ticket(db_session, reference=PAID) -> Ticket:
    db_session.expire_all()
    return db_session.scalar(
        select(Ticket).where(Ticket.transaction_reference == reference)
    )


# --- the money and the ticket -------------------------------------------------------


def test_a_part_goes_back_the_ticket_is_taken_and_the_row_is_done(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    response = send(auth_client)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json() == {
        "reference": PAID,
        "status": "refunded",
        "charged_cents": 5000,
        "refunded_cents": 2000,
        "ticket_cancelled": True,
        "already_done": False,
        "resumed": False,
    }
    (row,) = refunds(db_session)
    assert (row.kind, row.status, row.amount_cents, row.reason) == (
        "partial",
        "done",
        2000,
        "cannot_attend",
    )
    assert row.requested_on == date(2027, 1, 20)
    assert row.provider_refund_id == "re_0000" and row.done_at is not None
    assert transaction(db_session).status is TransactionStatus.REFUNDED
    assert ticket(db_session).payment_status is PaymentStatus.CANCELLED
    assert ticket(db_session).cancelled_at is not None


def test_stripe_is_asked_for_the_part_with_a_key_of_this_refund(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    send(auth_client)

    (call,) = stripe.calls
    assert call["charged_cents"] == 5000 and call["refund_cents"] == 2000
    assert call["provider_reference"] == "pi_000402"
    assert call["idempotency_key"] == f"enei-partial-{refunds(db_session)[0].id}"
    assert call["resuming"] is False


def test_the_entry_says_what_and_why_and_nothing_personal(
    auth_client, db_session, shop, stripe
):
    rui = treasurer(auth_client, db_session)

    send(auth_client)

    (entry,) = entries(db_session, "payments.partial_refund")
    assert entry.actor_user_id == rui.id
    assert (entry.target_type, entry.target_id) == ("payment", PAID)
    assert entry.detail == {
        "reason": "cannot_attend",
        "amount_cents": 2000,
        "charged_cents": 5000,
        "requested_on": ASKED,
        "ticket_cancelled": True,
    }
    text = str(entry.detail).lower()
    assert "bruno" not in text and "gmail" not in text


def test_the_ticket_of_another_payment_is_not_touched(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    send(auth_client)

    assert ticket(db_session, OTHER).payment_status is PaymentStatus.PAID
    assert transaction(db_session, OTHER).status is TransactionStatus.CONFIRMED


def test_asking_again_with_the_same_key_answers_without_a_second_refund(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    idem = key()

    first = send(auth_client, idem=idem)
    again = send(auth_client, idem=idem)

    assert first.json()["already_done"] is False
    assert again.status_code == status.HTTP_200_OK
    assert again.json()["already_done"] is True
    assert len(stripe.calls) == 1
    assert len(refunds(db_session)) == 1
    assert len(entries(db_session, "payments.partial_refund")) == 1


def test_another_refund_of_a_payment_already_refunded_is_refused(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    send(auth_client)

    second = send(auth_client)  # a new key: a new refund

    assert second.status_code == status.HTTP_409_CONFLICT
    assert second.json()["detail"]["code"] == "not_partially_refundable"
    assert len(stripe.calls) == 1


# --- the amount and the date --------------------------------------------------------


@pytest.mark.parametrize("amount", [5000, 5001, 99999])
def test_a_part_is_less_than_all(auth_client, db_session, shop, stripe, amount):
    treasurer(auth_client, db_session)

    response = send(auth_client, body={**BODY, "amount_cents": amount})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "invalid_amount"
    assert stripe.calls == [] and refunds(db_session) == []


@pytest.mark.parametrize("amount", [0, -1, 1.5, None, 1_000_001])
def test_the_amount_is_a_positive_whole_number_of_cents(
    auth_client, db_session, shop, stripe, amount
):
    treasurer(auth_client, db_session)

    response = send(auth_client, body={**BODY, "amount_cents": amount})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert stripe.calls == []


def test_one_cent_and_all_but_one_cent_are_parts(auth_client, db_session, shop, stripe):
    treasurer(auth_client, db_session)

    assert send(auth_client, body={**BODY, "amount_cents": 1}).status_code == 200
    # the first one took the ticket away; a second payment for the other one
    assert send(auth_client, OTHER, {**BODY, "amount_cents": 4999}).status_code == 200


def test_a_request_made_on_the_last_day_is_accepted_and_one_day_later_is_not(
    auth_client, db_session, shop, stripe, monkeypatch
):
    treasurer(auth_client, db_session)
    monkeypatch.setattr(settings, "PARTIAL_REFUND_LAST_REQUEST_DAY", date(2027, 2, 28))

    late = send(auth_client, body={**BODY, "requested_on": "2027-03-01"})
    last = send(auth_client, body={**BODY, "requested_on": "2027-02-28"})

    assert late.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert late.json()["detail"]["code"] == "request_too_late"
    assert last.status_code == status.HTTP_200_OK
    assert len(stripe.calls) == 1


def test_the_deadline_counts_the_day_of_the_request_not_the_day_it_is_done(
    auth_client, db_session, shop, stripe, monkeypatch
):
    """Done on 5/3/2027 (after the deadline), asked for on 20/1/2027: accepted."""
    treasurer(auth_client, db_session)
    monkeypatch.setattr(settings, "PARTIAL_REFUND_LAST_REQUEST_DAY", date(2027, 2, 28))

    assert send(auth_client).status_code == status.HTTP_200_OK


def test_a_request_cannot_be_dated_in_the_future(
    auth_client, db_session, shop, stripe, monkeypatch
):
    treasurer(auth_client, db_session)
    monkeypatch.setattr(
        partial_refund, "lisbon_today", lambda now=None: date(2026, 12, 11)
    )

    response = send(auth_client, body={**BODY, "requested_on": "2026-12-12"})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "request_in_future"
    ok = send(auth_client, body={**BODY, "requested_on": "2026-12-11"})
    assert ok.status_code == status.HTTP_200_OK


@pytest.mark.parametrize("value", ["ontem", "2027-13-01", "", None, 20270120])
def test_the_date_must_be_a_date(auth_client, db_session, shop, stripe, value):
    treasurer(auth_client, db_session)

    response = send(auth_client, body={**BODY, "requested_on": value})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert stripe.calls == []


@pytest.mark.parametrize(
    "body",
    [
        {"amount_cents": 2000, "requested_on": ASKED},
        {**BODY, "reason": "porque sim"},
        {**BODY, "reason": ""},
        {**BODY, "note": "texto livre"},
    ],
)
def test_the_reason_comes_from_the_closed_list_and_nothing_else_is_accepted(
    auth_client, db_session, shop, stripe, body
):
    treasurer(auth_client, db_session)

    response = send(auth_client, body=body)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert stripe.calls == []


@pytest.mark.parametrize("reason", ["cannot_attend", "personal_or_health", "other"])
def test_each_reason_is_accepted(auth_client, db_session, shop, stripe, reason):
    treasurer(auth_client, db_session)

    body = {**BODY, "reason": reason}
    if reason == "other":
        body["note"] = "Pedido da direção"

    assert send(auth_client, body=body).status_code == 200


# --- the key ------------------------------------------------------------------------


@pytest.mark.parametrize(
    "idem", [None, "", "abc", "12345", "not-a-uuid-at-all", "x" * 80]
)
def test_a_missing_or_malformed_key_is_refused(
    auth_client, db_session, shop, stripe, idem
):
    treasurer(auth_client, db_session)
    headers = {} if idem is None else {"Idempotency-Key": idem}

    response = auth_client.post(url(PAID), json=BODY, headers=headers)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "idempotency_key_invalid"
    assert stripe.calls == []


def test_a_key_used_for_another_payment_is_refused(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    idem = key()
    send(auth_client, idem=idem)

    response = send(auth_client, OTHER, idem=idem)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "idempotency_key_reused"
    assert len(stripe.calls) == 1


# --- who can and what state ---------------------------------------------------------


@pytest.mark.parametrize(
    "department", [Department.TESOUREIRO, Department.PRESIDENTE, Department.TECH]
)
def test_the_treasurer_the_president_and_tech_may(
    auth_client, db_session, shop, stripe, department
):
    treasurer(auth_client, db_session, department)

    assert send(auth_client).status_code == 200


@pytest.mark.parametrize(
    "department",
    [Department.COMERCIAL, Department.MARKETING, Department.LOGISTICA, Department.MESA],
)
def test_the_other_departments_cannot_and_nothing_happens(
    auth_client, db_session, shop, stripe, department
):
    treasurer(auth_client, db_session, department)

    response = send(auth_client)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert stripe.calls == [] and refunds(db_session) == []
    assert transaction(db_session).status is TransactionStatus.CONFIRMED


def test_nobody_refunds_a_part_of_their_own_payment(
    auth_client, db_session, shop, stripe
):
    rui = treasurer(auth_client, db_session)
    add_payment(db_session, rui, shop["tiers"], reference="ENEI-0000000404")

    response = send(auth_client, "ENEI-0000000404")

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "own_payment"
    assert stripe.calls == [] and entries(db_session, "payments.partial_refund") == []


def test_without_the_password_typed_again_it_asks_for_it(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    unconfirm(db_session)

    response = send(auth_client)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    assert stripe.calls == []


def test_the_site_headers_are_needed(auth_client, db_session, shop, stripe):
    treasurer(auth_client, db_session)
    del auth_client.headers["X-Admin-Request"]

    assert send(auth_client).status_code == status.HTTP_403_FORBIDDEN
    assert stripe.calls == []


def test_an_unknown_or_overlong_reference_is_not_found(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    for reference in ("ENEI-0000009999", "ENEI-00000000000000000000"):
        response = send(auth_client, reference)
        assert response.status_code == status.HTTP_404_NOT_FOUND
    assert stripe.calls == []


@pytest.mark.parametrize(
    "state",
    [
        TransactionStatus.PENDING,
        TransactionStatus.FAILED,
        TransactionStatus.EXPIRED,
        TransactionStatus.REFUND_DUE,
        TransactionStatus.REFUNDED,
    ],
)
def test_only_a_confirmed_payment_with_a_ticket_has_a_part_to_give_back(
    auth_client, db_session, shop, stripe, state
):
    treasurer(auth_client, db_session)
    transaction(db_session).status = state
    db_session.commit()

    response = send(auth_client)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "not_partially_refundable"
    assert stripe.calls == [] and refunds(db_session) == []


def test_a_confirmed_payment_whose_ticket_is_already_taken_has_nothing_to_give_back(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    ticket(db_session).payment_status = PaymentStatus.CANCELLED
    db_session.commit()

    response = send(auth_client)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert stripe.calls == []


def test_a_payment_of_another_provider_is_not_refunded_here(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    transaction(db_session).provider = "ifthenpay"
    db_session.commit()

    response = send(auth_client)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "not_refundable_here"
    assert stripe.calls == []


def test_a_payment_without_the_provider_reference_is_not_refunded_here(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    transaction(db_session).provider_reference = None
    db_session.commit()

    response = send(auth_client)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "not_refundable_here"


# --- when Stripe says no, and when the server dies half way -------------------------


def test_a_failure_at_the_provider_leaves_everything_as_it_was_and_says_so(
    auth_client, db_session, shop, monkeypatch
):
    treasurer(auth_client, db_session)
    broken = FakeStripe(error=PaymentGatewayError("boom"))
    app.dependency_overrides[payments.payment_gateway] = lambda: broken
    monkeypatch.setattr(partial_refund, "lisbon_today", lambda now=None: TODAY)

    response = send(auth_client)

    assert response.status_code == status.HTTP_502_BAD_GATEWAY
    assert response.json()["detail"]["code"] == "provider_error"
    assert transaction(db_session).status is TransactionStatus.CONFIRMED
    assert ticket(db_session).payment_status is PaymentStatus.PAID
    (row,) = refunds(db_session)
    assert row.status == "failed"
    # The entry that asked is there (money must never leave without one), and a second
    # one says it did not go through.
    assert len(entries(db_session, "payments.partial_refund")) == 1
    assert len(entries(db_session, "payments.partial_refund_failed")) == 1


def test_after_a_failure_the_same_screen_can_try_again_with_a_new_stripe_key(
    auth_client, db_session, shop, monkeypatch
):
    treasurer(auth_client, db_session)
    flaky = FakeStripe(error=PaymentGatewayError("boom"))
    app.dependency_overrides[payments.payment_gateway] = lambda: flaky
    monkeypatch.setattr(partial_refund, "lisbon_today", lambda now=None: TODAY)
    idem = key()
    assert send(auth_client, idem=idem).status_code == status.HTTP_502_BAD_GATEWAY

    flaky.error = None
    again = send(auth_client, idem=idem)

    assert again.status_code == status.HTTP_200_OK, again.text
    keys = [call["idempotency_key"] for call in flaky.calls]
    assert len(keys) == 2 and keys[0] != keys[1]
    assert [r.status for r in refunds(db_session)] == ["failed", "done"]
    assert transaction(db_session).status is TransactionStatus.REFUNDED


def half_done(db_session, amount=2000, reason="cannot_attend", idem=None) -> str:
    """What a crash between Stripe and the database leaves: a ``started`` row."""
    idem = idem or key()
    db_session.add(
        PaymentRefund(
            reference=PAID,
            kind="partial",
            amount_cents=amount,
            reason=reason,
            requested_on=date(2027, 1, 20),
            status="started",
            client_key=f"partial-{idem}",
            user_id=None,
        )
    )
    db_session.commit()
    return idem


def test_a_refund_left_half_way_is_finished_with_the_same_key(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    idem = half_done(db_session)
    row_id = refunds(db_session)[0].id

    response = send(auth_client, idem=idem)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert (
        response.json()["resumed"] is True and response.json()["already_done"] is False
    )
    (call,) = stripe.calls
    assert (
        call["idempotency_key"] == f"enei-partial-{row_id}" and call["resuming"] is True
    )
    (row,) = refunds(db_session)
    assert row.status == "done" and row.provider_refund_id
    assert ticket(db_session).payment_status is PaymentStatus.CANCELLED
    assert transaction(db_session).status is TransactionStatus.REFUNDED


def test_resuming_with_other_data_is_refused(auth_client, db_session, shop, stripe):
    treasurer(auth_client, db_session)
    idem = half_done(db_session, amount=2000)

    response = send(auth_client, body={**BODY, "amount_cents": 3000}, idem=idem)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "refund_in_progress"
    assert stripe.calls == []


def test_a_second_refund_cannot_start_while_one_is_half_way(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    half_done(db_session)

    response = send(auth_client)  # a new key

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "refund_in_progress"
    assert stripe.calls == []
    assert [r.status for r in refunds(db_session)] == ["started"]


def test_the_whole_refund_waits_for_the_one_half_way(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    half_done(db_session)

    response = auth_client.post(
        f"/api/admin/payments/{PAID}/refund", json={"reason": "other"}
    )

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "refund_in_progress"


def test_a_failure_while_resuming_does_not_mark_the_row_as_failed(
    auth_client, db_session, shop, monkeypatch
):
    """A double click: the other request may be finishing it right now."""
    treasurer(auth_client, db_session)
    broken = FakeStripe(error=PaymentGatewayError("idempotency_key_in_use"))
    app.dependency_overrides[payments.payment_gateway] = lambda: broken
    monkeypatch.setattr(partial_refund, "lisbon_today", lambda now=None: TODAY)
    idem = half_done(db_session)

    response = send(auth_client, idem=idem)

    assert response.status_code == status.HTTP_502_BAD_GATEWAY
    assert [r.status for r in refunds(db_session)] == ["started"]
    assert transaction(db_session).status is TransactionStatus.CONFIRMED


# --- the whole refund leaves a row too, and the page shows the history --------------


def test_a_whole_refund_leaves_a_full_row(auth_client, db_session, shop, stripe):
    treasurer(auth_client, db_session)

    class Whole(FakeStripe):
        def refund(self, **kwargs):
            return "re_whole"

    app.dependency_overrides[payments.payment_gateway] = lambda: Whole()
    response = auth_client.post(
        f"/api/admin/payments/{PAID}/refund", json={"reason": "duplicate"}
    )

    assert response.status_code == 200, response.text
    (row,) = refunds(db_session)
    assert (row.kind, row.status, row.amount_cents, row.reason) == (
        "full",
        "done",
        5000,
        "duplicate",
    )
    assert row.requested_on is None
    # Asking again changes nothing and leaves no second row.
    auth_client.post(f"/api/admin/payments/{PAID}/refund", json={"reason": "duplicate"})
    assert len(refunds(db_session)) == 1


def test_the_page_of_the_payment_lists_its_refunds(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    send(auth_client)

    detail = auth_client.get(f"/api/admin/payments/{PAID}").json()

    (refund,) = detail["refunds"]
    assert refund["kind"] == "partial" and refund["status"] == "done"
    assert refund["amount_cents"] == 2000 and refund["reason"] == "cannot_attend"
    assert refund["requested_on"] == ASKED
    assert refund["by_name"] == "Rui Costa" and refund["resume_key"] is None


def test_a_refund_half_way_shows_the_key_to_resume_it(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    idem = half_done(db_session)

    (refund,) = auth_client.get(f"/api/admin/payments/{PAID}").json()["refunds"]

    assert refund["status"] == "started" and refund["resume_key"] == idem


def test_a_failed_try_is_not_in_the_history_and_a_payment_with_none_has_an_empty_list(
    auth_client, db_session, shop, monkeypatch
):
    treasurer(auth_client, db_session)
    assert auth_client.get(f"/api/admin/payments/{PAID}").json()["refunds"] == []
    broken = FakeStripe(error=PaymentGatewayError("boom"))
    app.dependency_overrides[payments.payment_gateway] = lambda: broken
    monkeypatch.setattr(partial_refund, "lisbon_today", lambda now=None: TODAY)
    send(auth_client)

    assert auth_client.get(f"/api/admin/payments/{PAID}").json()["refunds"] == []


def test_who_did_it_is_only_for_whoever_may_see_names(
    auth_client, db_session, shop, stripe, monkeypatch
):
    treasurer(auth_client, db_session)
    send(auth_client)
    monkeypatch.setattr(payments, "_can_contact", lambda staff: False)

    (refund,) = auth_client.get(f"/api/admin/payments/{PAID}").json()["refunds"]

    assert refund["by_name"] is None


def test_the_table_holds_no_name_email_phone_or_free_text(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)
    send(auth_client)

    (row,) = refunds(db_session)
    text = " ".join(str(getattr(row, c.name)) for c in PaymentRefund.__table__.columns)
    assert "Bruno" not in text and "gmail" not in text and "Rui" not in text


def test_refunds_are_limited_per_account(
    auth_client, db_session, shop, stripe, monkeypatch
):
    treasurer(auth_client, db_session)
    monkeypatch.setattr(settings, "RATE_LIMIT_ADMIN_REFUND_PER_MINUTE", 2)

    codes = [
        send(auth_client, body={**BODY, "amount_cents": 5000}).status_code
        for _ in range(3)
    ]

    assert codes == [422, 422, 429]


# --- the real gateway against a model of Stripe: the money goes back once -----

INTENT = "pi_000402"


class StripeModel:
    """What Stripe does with refunds, as far as it matters here: the amount refunded
    adds up, one idempotency key gives one refund, **keys are forgotten after 24
    hours**, and an answer can be lost on the way back."""

    def __init__(self, charged=5000):
        self.charged = charged
        self.refunds: list[dict] = []
        self.keys: dict[str, dict] = {}
        self.lose_the_answer = False
        self.server_error = False
        self.posts = 0

    def forget_keys(self):
        self.keys.clear()

    def request(self, method, url, form, headers):
        if method == "GET" and "/payment_intents/" in url:
            return {
                "id": INTENT,
                "status": "succeeded",
                "currency": "eur",
                "amount_received": self.charged,
                "metadata": {"reference": PAID},
                "latest_charge": {
                    "id": "ch_1",
                    "amount_refunded": sum(r["amount"] for r in self.refunds),
                },
            }
        if method == "GET" and "/refunds?" in url:
            return {"data": list(self.refunds)}
        assert method == "POST" and url.endswith("/refunds"), (method, url)
        self.posts += 1
        if self.server_error:
            raise PaymentGatewayError("HTTP 500", status=500)
        idem = headers["Idempotency-Key"]
        if idem not in self.keys:
            made = {
                "id": f"re_{len(self.refunds) + 1:04d}",
                "status": "succeeded",
                "amount": int(form["amount"]),
            }
            self.refunds.append(made)
            self.keys[idem] = made
        if self.lose_the_answer:
            self.lose_the_answer = False
            raise TimeoutError("timed out")
        return self.keys[idem]


@pytest.fixture
def model(monkeypatch):
    stripe_model = StripeModel()
    gateway = StripeMBWayGateway(
        secret_key="sk_test_" + "a" * 40,
        timeout_seconds=5,
        api_version="2026-08-26.dahlia",
        http_request=stripe_model.request,
    )
    app.dependency_overrides[payments.payment_gateway] = lambda: gateway
    monkeypatch.setattr(partial_refund, "lisbon_today", lambda now=None: TODAY)
    return stripe_model


def test_a_lost_answer_leaves_the_refund_half_way_and_never_says_it_failed(
    auth_client, db_session, shop, model
):
    treasurer(auth_client, db_session)
    model.lose_the_answer = True

    response = send(auth_client)

    assert response.status_code == status.HTTP_502_BAD_GATEWAY
    assert response.json()["detail"]["code"] == "refund_outcome_unknown"
    assert len(model.refunds) == 1  # the money did go back
    (row,) = refunds(db_session)
    assert row.status == "started" and row.client_key.startswith("partial-")
    assert "#failed" not in row.client_key
    assert ticket(db_session).payment_status is PaymentStatus.PAID  # not yet taken
    assert not entries(db_session, "payments.partial_refund_failed")


def test_resuming_a_lost_answer_within_a_day_finishes_the_same_refund(
    auth_client, db_session, shop, model
):
    treasurer(auth_client, db_session)
    idem = key()
    model.lose_the_answer = True
    send(auth_client, idem=idem)

    response = send(auth_client, idem=idem)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()["resumed"] is True
    assert len(model.refunds) == 1 and model.posts == 1  # found, not asked again
    assert [r.status for r in refunds(db_session)] == ["done"]
    assert refunds(db_session)[0].provider_refund_id == "re_0001"
    assert ticket(db_session).payment_status is PaymentStatus.CANCELLED
    assert transaction(db_session).status is TransactionStatus.REFUNDED


def test_resuming_after_stripe_forgot_the_key_does_not_refund_twice(
    auth_client, db_session, shop, model
):
    """Stripe keeps an idempotency key for 24 hours. Past that, asking again with the
    same key would be a second refund of the same 20 euros."""
    treasurer(auth_client, db_session)
    idem = key()
    model.lose_the_answer = True
    send(auth_client, idem=idem)
    model.forget_keys()

    response = send(auth_client, idem=idem)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert [r["amount"] for r in model.refunds] == [2000]  # still one refund
    assert model.posts == 1  # the second time Stripe was not even asked
    assert refunds(db_session)[0].provider_refund_id == "re_0001"
    assert ticket(db_session).payment_status is PaymentStatus.CANCELLED


def test_a_server_error_from_stripe_is_not_taken_for_a_refund_that_did_not_happen(
    auth_client, db_session, shop, model
):
    treasurer(auth_client, db_session)
    model.server_error = True

    response = send(auth_client)

    assert response.status_code == status.HTTP_502_BAD_GATEWAY
    assert response.json()["detail"]["code"] == "refund_outcome_unknown"
    assert [r.status for r in refunds(db_session)] == ["started"]


def test_a_clear_refusal_still_frees_the_request(auth_client, db_session, shop, model):
    treasurer(auth_client, db_session)
    original = model.request

    def refuse(method, url, form, headers):
        if method == "POST":
            raise PaymentGatewayError("HTTP 402", code="refund_failed", status=402)
        return original(method, url, form, headers)

    refusing = StripeMBWayGateway(
        secret_key="sk_test_" + "a" * 40,
        timeout_seconds=5,
        api_version="2026-08-26.dahlia",
        http_request=refuse,
    )
    app.dependency_overrides[payments.payment_gateway] = lambda: refusing

    response = send(auth_client)

    assert response.status_code == status.HTTP_502_BAD_GATEWAY
    assert response.json()["detail"]["code"] == "provider_error"
    assert [r.status for r in refunds(db_session)] == ["failed"]
    assert ticket(db_session).payment_status is PaymentStatus.PAID


def test_money_refunded_in_the_stripe_dashboard_stops_a_new_partial_refund(
    auth_client, db_session, shop, model
):
    treasurer(auth_client, db_session)
    model.refunds.append({"id": "re_dash", "status": "succeeded", "amount": 700})

    response = send(auth_client)

    assert response.status_code == status.HTTP_502_BAD_GATEWAY
    assert model.posts == 0
    assert [r.status for r in refunds(db_session)] == ["failed"]
    assert ticket(db_session).payment_status is PaymentStatus.PAID


# --- two requests at the same moment --------------------------------------------------


class SlowStripe(FakeStripe):
    """Takes its time, so the other request arrives while this one is at Stripe."""

    def refund_part(self, **kwargs):
        time.sleep(0.4)
        return super().refund_part(**kwargs)


def race(test_engine, staff_id, jobs):
    """Run the route itself in one thread per job, each with its own database session
    (the test client shares one, so it cannot be raced). Returns what each answered."""
    from fastapi import HTTPException

    from app.domains.admin.dependencies import StaffSession
    from app.domains.admin.schemas import PartialRefundRequest
    from app.domains.users.models import User

    answers: list = [None] * len(jobs)

    def run(index, idem, gateway, body):
        with Session(test_engine) as session:
            staff = StaffSession(
                user=session.get(User, staff_id),
                departments=frozenset(),
                permissions=frozenset(),
                session=None,
            )
            try:
                answers[index] = partial_refund.partial_refund(
                    PAID,
                    PartialRefundRequest(**body),
                    idem,
                    staff,
                    staff,
                    staff,
                    session,
                    gateway,
                )
            except HTTPException as exc:
                answers[index] = exc

    threads = [
        threading.Thread(target=run, args=(i, *job)) for i, job in enumerate(jobs)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    return answers


postgres_only = pytest.mark.skipif(
    not (os.environ.get("TEST_DATABASE_URL") or "").startswith("postgresql"),
    reason="row-level locking requires PostgreSQL",
)


@postgres_only
def test_two_different_requests_at_once_give_the_money_back_once(
    auth_client, db_session, shop, test_engine, monkeypatch
):
    staff = treasurer(auth_client, db_session)
    monkeypatch.setattr(partial_refund, "lisbon_today", lambda now=None: TODAY)
    slow = SlowStripe()

    answers = race(
        test_engine,
        staff.id,
        [(key(), slow, BODY), (key(), slow, {**BODY, "amount_cents": 3000})],
    )

    done = [a for a in answers if not isinstance(a, Exception)]
    refused = [a for a in answers if isinstance(a, Exception)]
    assert len(done) == 1 and len(refused) == 1
    assert refused[0].detail["code"] in (
        "refund_in_progress",
        "not_partially_refundable",
    )
    assert len(slow.calls) == 1  # Stripe was asked once, for one amount
    assert [r.status for r in refunds(db_session)] == ["done"]
    assert ticket(db_session).payment_status is PaymentStatus.CANCELLED
    assert len(entries(db_session, "payments.partial_refund")) == 1


@postgres_only
def test_a_double_click_with_the_same_key_gives_the_money_back_once(
    auth_client, db_session, shop, test_engine, monkeypatch
):
    staff = treasurer(auth_client, db_session)
    monkeypatch.setattr(partial_refund, "lisbon_today", lambda now=None: TODAY)
    slow = SlowStripe()
    idem = key()

    answers = race(test_engine, staff.id, [(idem, slow, BODY), (idem, slow, BODY)])

    assert all(not isinstance(a, Exception) for a in answers), answers
    # Both may have asked Stripe, but with the SAME key: one refund.
    assert {c["idempotency_key"] for c in slow.calls} == {
        slow.calls[0]["idempotency_key"]
    }
    assert len(slow.refunded) == 1
    assert [r.status for r in refunds(db_session)] == ["done"]
    assert ticket(db_session).payment_status is PaymentStatus.CANCELLED
    assert transaction(db_session).status is TransactionStatus.REFUNDED
    assert len(entries(db_session, "payments.partial_refund")) == 1


def test_the_seat_is_free_again_and_the_person_can_buy_another_ticket(
    auth_client, db_session, shop, stripe
):
    from app.domains.payments.service import _taken_seats

    treasurer(auth_client, db_session)
    before = _taken_seats(db_session)

    assert send(auth_client).status_code == status.HTTP_200_OK

    db_session.expire_all()
    assert _taken_seats(db_session) == before - 1
    # The person has no active ticket any more: a new one may be issued to them.
    db_session.add(
        Ticket(
            user_id=shop["bruno"].id,
            transaction_reference="ENEI-0000000999",
            ticket_tier=ticket(db_session).ticket_tier,
            payment_status=PaymentStatus.PAID,
            qr_payload="qr-new",
        )
    )
    db_session.commit()  # the unique index of active tickets does not object
    assert transaction(db_session, OTHER).status is TransactionStatus.CONFIRMED


def test_other_needs_the_reason_written_before_anything_happens(
    auth_client, db_session, shop, stripe
):
    treasurer(auth_client, db_session)

    response = send(auth_client, body={**BODY, "reason": "other"})

    assert response.json()["detail"]["code"] == "note_required"
    assert stripe.calls == []
    assert refunds(db_session) == []
    assert entries(db_session, "payments.partial_refund") == []


def test_the_written_reason_goes_to_the_log(auth_client, db_session, shop, stripe):
    treasurer(auth_client, db_session)
    body = {**BODY, "reason": "other", "note": "Pedido da direção"}

    assert send(auth_client, body=body).status_code == 200

    (entry,) = entries(db_session, "payments.partial_refund")
    assert entry.detail["note"] == "Pedido da direção"


def test_resuming_asks_for_no_text_again(auth_client, db_session, shop, stripe):
    """The screen resumes with what the row holds, and the row holds no text."""
    treasurer(auth_client, db_session)
    idem = half_done(db_session, reason="other")

    response = send(auth_client, body={**BODY, "reason": "other"}, idem=idem)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()["resumed"] is True
