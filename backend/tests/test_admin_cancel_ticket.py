"""Taking a ticket away from the page of a payment, with no money going back
(``POST .../payments/{ref}/cancel-ticket``)."""

import pytest
from fastapi import status
from sqlalchemy import func, select

from app.core.config import settings
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import PERMISSIONS, Department, Permission
from app.domains.payments.models import Transaction, TransactionStatus
from app.domains.tickets.models import PaymentStatus, Ticket
from tests.admin_helpers import (
    confirm_password,
    login,
    make_staff,
    make_user,
    unconfirm,
)
from tests.helpers import seed_ticket_tiers
from tests.test_admin_payments import add_payment

REASON = {"reason": "partial_refund_by_hand"}
PAID = "ENEI-0000000401"
DUE = "ENEI-0000000402"
PENDING = "ENEI-0000000403"
DONE = "ENEI-0000000404"
REFUNDED_NO_TICKET = "ENEI-0000000405"
MANUAL = "ENEI-0000000406"


def url(reference: str) -> str:
    return f"/api/admin/payments/{reference}/cancel-ticket"


@pytest.fixture
def shop(db_session):
    tiers = seed_ticket_tiers(db_session)
    ana = make_user(db_session, "ana@gmail.com", name="Ana Lúcia Tomás")
    add_payment(db_session, ana, tiers, reference=PAID)
    bruno = make_user(db_session, "bruno@gmail.com", name="Bruno Reis")
    add_payment(
        db_session,
        bruno,
        tiers,
        reference=DUE,
        status_=TransactionStatus.REFUND_DUE,
        ticket=None,
    )
    carla = make_user(db_session, "carla@gmail.com", name="Carla Dias")
    add_payment(
        db_session,
        carla,
        tiers,
        reference=PENDING,
        status_=TransactionStatus.PENDING,
        ticket=PaymentStatus.PENDING,
    )
    dario = make_user(db_session, "dario@gmail.com", name="Dário Gomes")
    add_payment(
        db_session,
        dario,
        tiers,
        reference=DONE,
        status_=TransactionStatus.REFUNDED,
        ticket=PaymentStatus.CANCELLED,
    )
    eva = make_user(db_session, "eva@gmail.com", name="Eva Dias")
    add_payment(
        db_session,
        eva,
        tiers,
        reference=REFUNDED_NO_TICKET,
        status_=TransactionStatus.REFUNDED,
        ticket=None,
    )
    fabio = make_user(db_session, "fabio@gmail.com", name="Fábio Reis")
    manual = add_payment(db_session, fabio, tiers, reference=MANUAL)
    manual.provider = "manual"
    manual.provider_reference = None
    db_session.commit()
    return tiers


def treasurer(client, db_session, department=Department.TESOUREIRO):
    staff = make_staff(db_session, "rui@example.com", department, name="Rui Costa")
    login(client, "rui@example.com")
    confirm_password(client)
    return staff


def entries(db_session):
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AdminAuditLog)
            .where(AdminAuditLog.action == "tickets.cancel")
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


def test_the_ticket_is_cancelled_and_the_payment_stops_counting(
    auth_client, db_session, shop
):
    treasurer(auth_client, db_session)

    response = auth_client.post(url(PAID), json=REASON)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json() == {
        "reference": PAID,
        "status": "refunded",
        "already_cancelled": False,
    }
    assert ticket(db_session, PAID).payment_status is PaymentStatus.CANCELLED
    assert ticket(db_session, PAID).cancelled_at is not None
    assert transaction(db_session, PAID).status is TransactionStatus.REFUNDED


def test_it_never_needs_a_payment_provider(auth_client, db_session, shop, monkeypatch):
    monkeypatch.setattr(settings, "PAYMENTS_MODE", "off")
    treasurer(auth_client, db_session)

    for reference in (PAID, MANUAL):
        response = auth_client.post(
            url(reference), json={"reason": "other", "note": "Pedido da direção"}
        )
        assert response.status_code == status.HTTP_200_OK, response.text


def test_the_entry_holds_the_reason_and_nothing_about_the_person(
    auth_client, db_session, shop
):
    staff = treasurer(auth_client, db_session)
    auth_client.post(url(PAID), json={"reason": "dispute_lost"})

    (entry,) = entries(db_session)

    assert entry.actor_user_id == staff.id
    assert (entry.target_type, entry.target_id) == ("payment", PAID)
    assert entry.detail == {"reason": "dispute_lost"}


def test_repeating_it_answers_at_once_without_a_new_entry(
    auth_client, db_session, shop
):
    treasurer(auth_client, db_session)
    auth_client.post(url(PAID), json=REASON)

    again = auth_client.post(url(PAID), json=REASON)

    assert again.status_code == status.HTTP_200_OK
    assert again.json()["already_cancelled"] is True
    assert len(entries(db_session)) == 1


def test_a_payment_already_closed_with_its_ticket_cancelled_just_says_so(
    auth_client, db_session, shop
):
    treasurer(auth_client, db_session)

    response = auth_client.post(url(DONE), json=REASON)

    assert response.status_code == status.HTTP_200_OK
    assert response.json()["already_cancelled"] is True
    assert entries(db_session) == []


@pytest.mark.parametrize("reference", [DUE, PENDING, REFUNDED_NO_TICKET])
def test_a_payment_with_no_ticket_to_take_has_nothing_to_cancel(
    auth_client, db_session, shop, reference
):
    treasurer(auth_client, db_session)

    response = auth_client.post(url(reference), json=REASON)

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "no_ticket_to_cancel"
    assert entries(db_session) == []


def test_nobody_takes_away_their_own_ticket(auth_client, db_session, shop):
    staff = treasurer(auth_client, db_session)
    add_payment(db_session, staff, shop, reference="ENEI-0000000499")

    response = auth_client.post(url("ENEI-0000000499"), json=REASON)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "own_payment"
    assert ticket(db_session, "ENEI-0000000499").payment_status is PaymentStatus.PAID


@pytest.mark.parametrize(
    "body",
    [{}, {"reason": "because"}, {"reason": "Ana pediu"}, {**REASON, "note": "x"}],
)
def test_the_reason_comes_from_a_closed_list(auth_client, db_session, shop, body):
    treasurer(auth_client, db_session)

    response = auth_client.post(url(PAID), json=body)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert ticket(db_session, PAID).payment_status is PaymentStatus.PAID


@pytest.mark.parametrize("reference", ["ENEI-0000009999", "ENEI-" + "9" * 40])
def test_an_unknown_payment_is_not_found(auth_client, db_session, shop, reference):
    treasurer(auth_client, db_session)

    response = auth_client.post(url(reference), json=REASON)

    assert response.status_code == status.HTTP_404_NOT_FOUND
    assert response.json()["detail"]["code"] == "not_found"


@pytest.mark.parametrize("department", list(Department))
def test_only_the_departments_with_the_permission_may(
    auth_client, db_session, shop, department
):
    treasurer(auth_client, db_session, department)
    allowed = Permission.TICKETS_CANCEL in PERMISSIONS[department]

    response = auth_client.post(url(PAID), json=REASON)

    assert (response.status_code == status.HTTP_200_OK) == allowed
    if not allowed:
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert ticket(db_session, PAID).payment_status is PaymentStatus.PAID


def test_the_treasurer_president_and_tech_are_the_ones_who_may():
    assert {d for d in Department if Permission.TICKETS_CANCEL in PERMISSIONS[d]} == {
        Department.TESOUREIRO,
        Department.PRESIDENTE,
        Department.TECH,
    }


def test_it_asks_for_the_password_again(auth_client, db_session, shop):
    treasurer(auth_client, db_session)
    unconfirm(db_session)

    response = auth_client.post(url(PAID), json=REASON)

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    assert ticket(db_session, PAID).payment_status is PaymentStatus.PAID


def test_it_is_limited_per_account(auth_client, db_session, shop, monkeypatch):
    monkeypatch.setattr(settings, "RATE_LIMIT_ADMIN_TICKET_CANCEL_PER_MINUTE", 2)
    treasurer(auth_client, db_session)

    codes = [
        auth_client.post(url(reference), json=REASON).status_code
        for reference in (PAID, MANUAL, DUE)
    ]

    assert codes == [200, 200, status.HTTP_429_TOO_MANY_REQUESTS]


def test_the_entry_is_written_with_the_cancellation_or_not_at_all(
    auth_client, db_session, shop
):
    treasurer(auth_client, db_session)
    auth_client.post(url(PAID), json=REASON)

    assert (
        db_session.scalar(
            select(func.count(AdminAuditLog.id)).where(
                AdminAuditLog.action == "tickets.cancel"
            )
        )
        == 1
    )
    assert transaction(db_session, PAID).status is TransactionStatus.REFUNDED


@pytest.mark.parametrize("note", [None, "", "   "])
def test_other_needs_the_reason_written(auth_client, db_session, shop, note):
    treasurer(auth_client, db_session)

    response = auth_client.post(url(PAID), json={"reason": "other", "note": note})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "note_required"
    assert ticket(db_session, PAID).payment_status is PaymentStatus.PAID
    assert entries(db_session) == []


@pytest.mark.parametrize(
    "note",
    ["ana@gmail.com pediu", "ligar 912 345 678", "912  345  678", "912\n345\n678"],
)
def test_the_written_reason_takes_no_personal_data(auth_client, db_session, shop, note):
    treasurer(auth_client, db_session)

    response = auth_client.post(url(PAID), json={"reason": "other", "note": note})

    assert response.json()["detail"]["code"] == "note_invalid"
    assert ticket(db_session, PAID).payment_status is PaymentStatus.PAID
    assert entries(db_session) == []


def test_the_written_reason_goes_to_the_log(auth_client, db_session, shop):
    treasurer(auth_client, db_session)
    body = {"reason": "other", "note": "  Pedido pela\n  direção  "}

    assert auth_client.post(url(PAID), json=body).status_code == status.HTTP_200_OK

    (entry,) = entries(db_session)
    assert entry.detail == {"reason": "other", "note": "Pedido pela direção"}


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"reason": "dispute_lost", "note": "texto"}, "note_unexpected"),
        ({"reason": "other", "note": "x" * 201}, None),
        ({"reason": "other", "note": "\U0001f600" * 200}, "note_too_long"),
    ],
)
def test_text_with_a_listed_reason_or_too_long_is_refused(
    auth_client, db_session, shop, body, code
):
    treasurer(auth_client, db_session)

    response = auth_client.post(url(PAID), json=body)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    if code:
        assert response.json()["detail"]["code"] == code
    assert entries(db_session) == []
