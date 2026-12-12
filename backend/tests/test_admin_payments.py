"""The payments of the event in the panel: who may look, what a line and a page show
(and what they never show), the filters, the search and the paging. Read only."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi import status
from sqlalchemy import func, select

from app.core.config import settings
from app.domains.admin import payments
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Department
from app.domains.payments.models import TicketTier, Transaction, TransactionStatus
from app.domains.tickets.models import PaymentStatus, Ticket
from tests.admin_helpers import confirm_password, login, make_staff, make_user
from tests.helpers import seed_ticket_tiers

LIST_URL = "/api/admin/payments"
SEARCH_URL = "/api/admin/payments/search"
NIF = "123456789"
STREET = "Rua das Flores 12"


def payment_url(reference: str) -> str:
    return f"{LIST_URL}/{reference}"


def reader(auth_client, db_session, *departments, email="tesoureiro@example.com"):
    staff = make_staff(
        db_session, email, *(departments or (Department.TESOUREIRO,)), name="Rui Costa"
    )
    login(auth_client, email)
    confirm_password(auth_client)
    return staff


def add_payment(
    db_session,
    user,
    tiers,
    *,
    reference: str,
    tier: TicketTier = TicketTier.GERAL,
    status_: TransactionStatus = TransactionStatus.CONFIRMED,
    ticket: PaymentStatus | None = PaymentStatus.PAID,
    expires_in: timedelta = timedelta(minutes=5),
    created_ago: timedelta = timedelta(hours=3),
) -> Transaction:
    now = datetime.now(UTC)
    transaction = Transaction(
        reference=reference,
        user_id=user.id,
        ticket_tier_id=tiers[tier].id,
        amount_cents=5000,
        quantity=1,
        status=status_,
        phone="912345678",
        nif=NIF,
        billing_street=STREET,
        billing_postal_code="8000-123",
        billing_city="Faro",
        discount_code="EARLY",
        provider="stripe",
        provider_reference=f"pi_{reference[-6:]}",
        created_at=now - created_ago,
        confirmed_at=now - timedelta(hours=2)
        if status_ == TransactionStatus.CONFIRMED
        else None,
        expires_at=now + expires_in,
    )
    db_session.add(transaction)
    if ticket is not None:
        db_session.add(
            Ticket(
                user_id=user.id,
                transaction_reference=reference,
                ticket_tier=tier,
                payment_status=ticket,
                paid_at=now - timedelta(hours=2)
                if ticket == PaymentStatus.PAID
                else None,
                qr_payload=f"qr-{reference}",
            )
        )
    db_session.commit()
    return transaction


def references(response) -> list[str]:
    assert response.status_code == status.HTTP_200_OK, response.text
    return [item["reference"] for item in response.json()["items"]]


def found(auth_client, q, **extra) -> list[str]:
    return references(auth_client.post(SEARCH_URL, json={"q": q, **extra}))


@pytest.fixture
def ledger(db_session):
    """Six payments of five people, oldest first: confirmed, waiting, waiting and past
    its deadline, to refund, refunded and expired."""
    tiers = seed_ticket_tiers(db_session)
    ana = make_user(db_session, "ana@gmail.com", name="Ana Lúcia Tomás")
    bruno = make_user(db_session, "bruno@gmail.com", name="Bruno Reis")
    carla = make_user(db_session, "carla@gmail.com", name="Carla Dias")
    dario = make_user(db_session, "dario@gmail.com", name="Dário Gomes")
    eva = make_user(db_session, "eva@gmail.com", name="Eva 100%_Sem")
    for ref, user, kwargs in (
        ("ENEI-0000000101", ana, {}),
        (
            "ENEI-0000000102",
            bruno,
            {
                "tier": TicketTier.ACESSO,
                "status_": TransactionStatus.PENDING,
                "ticket": PaymentStatus.PENDING,
            },
        ),
        (
            "ENEI-0000000103",
            carla,
            {
                "status_": TransactionStatus.PENDING,
                "ticket": None,
                "expires_in": -timedelta(minutes=30),
            },
        ),
        (
            "ENEI-0000000104",
            dario,
            {"status_": TransactionStatus.REFUND_DUE, "ticket": None},
        ),
        (
            "ENEI-0000000105",
            eva,
            {
                "status_": TransactionStatus.REFUNDED,
                "ticket": PaymentStatus.CANCELLED,
            },
        ),
        (
            "ENEI-0000000106",
            ana,
            {"status_": TransactionStatus.EXPIRED, "ticket": None},
        ),
    ):
        add_payment(db_session, user, tiers, reference=ref, **kwargs)
    return {
        "ana": ana,
        "bruno": bruno,
        "carla": carla,
        "dario": dario,
        "eva": eva,
        "tiers": tiers,
    }


# --- who may --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "department", [Department.TESOUREIRO, Department.PRESIDENTE, Department.TECH]
)
def test_the_payments_open_for_who_may_read_them(
    auth_client, db_session, ledger, department
):
    reader(auth_client, db_session, department)

    assert auth_client.get(LIST_URL).status_code == status.HTTP_200_OK
    assert auth_client.get(payment_url("ENEI-0000000101")).status_code == 200
    assert auth_client.post(SEARCH_URL, json={"q": "101"}).status_code == 200


@pytest.mark.parametrize(
    "department",
    [
        Department.COMERCIAL,
        Department.MARKETING,
        Department.LOGISTICA,
        Department.MESA,
    ],
)
def test_the_other_departments_are_turned_away(
    auth_client, db_session, ledger, department
):
    reader(auth_client, db_session, department)

    assert auth_client.get(LIST_URL).status_code == status.HTTP_403_FORBIDDEN
    assert (
        auth_client.get(payment_url("ENEI-0000000101")).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        auth_client.post(SEARCH_URL, json={"q": "101"}).status_code
        == status.HTTP_403_FORBIDDEN
    )


def test_the_payments_need_a_session(auth_client, ledger):
    assert auth_client.get(LIST_URL).status_code in {401, 403}
    assert auth_client.get(payment_url("ENEI-0000000101")).status_code in {401, 403}
    assert auth_client.post(SEARCH_URL, json={"q": "101"}).status_code in {401, 403}


def test_the_answers_are_never_cached(auth_client, db_session, ledger):
    reader(auth_client, db_session)

    for response in (
        auth_client.get(LIST_URL),
        auth_client.get(payment_url("ENEI-0000000101")),
        auth_client.post(SEARCH_URL, json={"q": "101"}),
    ):
        assert response.headers["Cache-Control"] == "no-store"


# --- the list -------------------------------------------------------------------------


def test_the_list_shows_the_newest_payment_first_with_the_person_and_the_modality(
    auth_client, db_session, ledger
):
    reader(auth_client, db_session)

    body = auth_client.get(LIST_URL).json()

    assert [row["reference"] for row in body["items"]] == [
        f"ENEI-0000000{n}" for n in (106, 105, 104, 103, 102, 101)
    ]
    assert body["next_before_id"] is None
    first = body["items"][-1]
    assert first["person_id"] == ledger["ana"].id
    assert first["person_name"] == "Ana Lúcia Tomás"
    assert first["contact_hidden"] is False
    assert first["tier_name"]
    assert first["amount_cents"] == 5000 and first["quantity"] == 1
    assert first["status"] == "confirmed"
    assert first["confirmed_at"] is not None


def test_a_line_never_carries_the_tax_data_the_phone_nor_the_email(
    auth_client, db_session, ledger
):
    reader(auth_client, db_session)

    text = (
        auth_client.get(LIST_URL).text
        + auth_client.get(payment_url("ENEI-0000000101")).text
    )

    for secret in (NIF, STREET, "Faro", "8000-123", "912345678", "ana@gmail.com"):
        assert secret not in text
    assert "qr-" not in text


def test_a_payment_is_overdue_only_while_waiting_and_past_its_deadline(
    auth_client, db_session, ledger
):
    reader(auth_client, db_session)

    rows = {r["reference"]: r for r in auth_client.get(LIST_URL).json()["items"]}

    assert rows["ENEI-0000000103"]["overdue"] is True
    assert rows["ENEI-0000000102"]["overdue"] is False  # waiting, still in time
    assert [ref for ref, row in rows.items() if row["overdue"]] == ["ENEI-0000000103"]


def test_the_list_pages_by_cursor_without_repeating_or_skipping(
    auth_client, db_session, ledger
):
    reader(auth_client, db_session)
    seen: list[str] = []
    cursor = None
    while True:
        params = {"limit": 4, **({"before_id": cursor} if cursor else {})}
        body = auth_client.get(LIST_URL, params=params).json()
        seen += [row["reference"] for row in body["items"]]
        cursor = body["next_before_id"]
        if cursor is None:
            break

    assert seen == [f"ENEI-0000000{n}" for n in (106, 105, 104, 103, 102, 101)]


def test_a_new_payment_during_the_paging_does_not_repeat_a_line(
    auth_client, db_session, ledger
):
    reader(auth_client, db_session)
    tiers = ledger["tiers"]
    first = auth_client.get(LIST_URL, params={"limit": 3}).json()
    add_payment(
        db_session, ledger["bruno"], tiers, reference="ENEI-0000000107", ticket=None
    )

    second = auth_client.get(
        LIST_URL, params={"limit": 3, "before_id": first["next_before_id"]}
    ).json()

    assert [r["reference"] for r in second["items"]] == [
        "ENEI-0000000103",
        "ENEI-0000000102",
        "ENEI-0000000101",
    ]


@pytest.mark.parametrize(
    ("filter_", "expected"),
    [
        ("confirmed", {"ENEI-0000000101"}),
        ("pending", {"ENEI-0000000102", "ENEI-0000000103"}),
        ("refund_due", {"ENEI-0000000104"}),
        ("refunded", {"ENEI-0000000105"}),
        ("closed", {"ENEI-0000000106"}),
    ],
)
def test_the_list_filters_by_state(auth_client, db_session, ledger, filter_, expected):
    reader(auth_client, db_session)

    assert set(references(auth_client.get(LIST_URL, params={"status": filter_}))) == (
        expected
    )
    assert set(found(auth_client, "enei", status=filter_)) == expected


def test_the_closed_filter_joins_the_failed_and_the_expired(
    auth_client, db_session, ledger
):
    reader(auth_client, db_session)
    tiers = ledger["tiers"]
    add_payment(
        db_session,
        ledger["bruno"],
        tiers,
        reference="ENEI-0000000108",
        status_=TransactionStatus.FAILED,
        ticket=None,
    )

    assert set(references(auth_client.get(LIST_URL, params={"status": "closed"}))) == {
        "ENEI-0000000106",
        "ENEI-0000000108",
    }


def test_the_list_filters_by_modality(auth_client, db_session, ledger):
    reader(auth_client, db_session)

    assert references(auth_client.get(LIST_URL, params={"tier": "acesso"})) == [
        "ENEI-0000000102"
    ]
    assert found(auth_client, "enei", tier="acesso") == ["ENEI-0000000102"]


@pytest.mark.parametrize(
    "params",
    [
        {"status": "paid"},
        {"tier": "vip"},
        {"limit": 0},
        {"limit": 101},
        {"before_id": 0},
        {"before_id": -3},
    ],
)
def test_the_list_refuses_filters_and_pages_it_does_not_know(
    auth_client, db_session, ledger, params
):
    reader(auth_client, db_session)

    assert auth_client.get(LIST_URL, params=params).status_code == 422


# --- the search -----------------------------------------------------------------------


def test_the_search_finds_a_reference_a_name_and_an_email(
    auth_client, db_session, ledger
):
    reader(auth_client, db_session)

    assert found(auth_client, "0000000103") == ["ENEI-0000000103"]
    assert found(auth_client, "enei-0000000103") == ["ENEI-0000000103"]
    assert found(auth_client, "TOMAS") == ["ENEI-0000000106", "ENEI-0000000101"]
    assert found(auth_client, "bruno@gmail") == ["ENEI-0000000102"]
    assert found(auth_client, "ana tomas") == ["ENEI-0000000106", "ENEI-0000000101"]
    assert found(auth_client, "ana bruno") == []


def test_percent_and_underscore_are_not_wildcards(auth_client, db_session, ledger):
    reader(auth_client, db_session)

    # ``%`` is dropped from what is typed; ``_`` is kept but only matches itself.
    assert found(auth_client, "100%") == ["ENEI-0000000105"]
    assert found(auth_client, "_") == ["ENEI-0000000105"]
    assert found(auth_client, "e_a") == []


@pytest.mark.parametrize("q", ["   ", "%%", "!!!"])
def test_a_search_with_nothing_to_look_for_is_refused(auth_client, db_session, q):
    reader(auth_client, db_session)

    response = auth_client.post(SEARCH_URL, json={"q": q})

    assert response.status_code == 422


def test_a_search_with_too_many_words_is_refused(auth_client, db_session):
    reader(auth_client, db_session)

    response = auth_client.post(SEARCH_URL, json={"q": "a b c d e f g h i"})

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "query_invalid"


def test_the_search_text_is_only_read_from_the_body(auth_client, db_session, ledger):
    reader(auth_client, db_session)

    assert auth_client.get(LIST_URL, params={"q": "ana"}).json()["items"].__len__() == 6
    assert (
        auth_client.post(SEARCH_URL, params={"q": "ana"}, json={"q": "bruno"}).json()[
            "items"
        ][0]["reference"]
        == "ENEI-0000000102"
    )


def test_the_search_pages_by_cursor(auth_client, db_session, ledger):
    reader(auth_client, db_session)

    first = auth_client.post(SEARCH_URL, json={"q": "enei", "limit": 4}).json()
    second = auth_client.post(
        SEARCH_URL,
        json={"q": "enei", "limit": 4, "before_id": first["next_before_id"]},
    ).json()

    assert len(first["items"]) == 4 and len(second["items"]) == 2
    assert second["next_before_id"] is None


def test_without_the_contact_permission_a_line_hides_the_name(
    auth_client, db_session, ledger, monkeypatch
):
    reader(auth_client, db_session)
    monkeypatch.setattr(payments, "_can_contact", lambda staff: False)

    rows = auth_client.get(LIST_URL).json()["items"]
    detail = auth_client.get(payment_url("ENEI-0000000101")).json()

    assert rows and all(
        row["person_name"] is None and row["contact_hidden"] for row in rows
    )
    assert all(row["person_id"] for row in rows)
    assert detail["person_name"] is None and detail["contact_hidden"] is True
    # A name or an email cannot be used to find a payment: it would reveal it.
    assert found(auth_client, "ana") == []
    assert found(auth_client, "tomas") == []
    assert found(auth_client, "ana@gmail.com") == []
    # The reference still finds it.
    assert found(auth_client, "0000000101") == ["ENEI-0000000101"]


# --- the page of a payment ------------------------------------------------------------


def test_the_page_of_a_payment_has_the_money_the_provider_and_the_ticket(
    auth_client, db_session, ledger
):
    reader(auth_client, db_session)

    detail = auth_client.get(payment_url("ENEI-0000000101")).json()

    assert detail["reference"] == "ENEI-0000000101"
    assert detail["person_id"] == ledger["ana"].id
    assert detail["person_name"] == "Ana Lúcia Tomás"
    assert detail["amount_cents"] == 5000
    assert detail["status"] == "confirmed"
    assert detail["provider"] == "stripe"
    assert detail["provider_reference"] == "pi_000101"
    assert detail["discount_code"] == "EARLY"
    assert detail["expires_at"] and detail["created_at"] and detail["confirmed_at"]
    assert detail["ticket_status"] == "paid"
    assert detail["person_linked"] is True


def test_the_ticket_of_a_payment_is_the_one_it_issued(auth_client, db_session, ledger):
    reader(auth_client, db_session)

    def ticket_status(reference):
        return auth_client.get(payment_url(reference)).json()["ticket_status"]

    assert ticket_status("ENEI-0000000102") == "pending"
    assert ticket_status("ENEI-0000000105") == "cancelled"
    assert ticket_status("ENEI-0000000104") is None
    # Ana's expired payment is not the one of her paid ticket.
    assert ticket_status("ENEI-0000000106") is None


def test_an_unknown_or_overlong_reference_is_a_plain_not_found(
    auth_client, db_session, ledger
):
    reader(auth_client, db_session)

    for reference in ("ENEI-9999999999", "x", "ENEI-0000000101-extra", "A" * 300):
        response = auth_client.get(payment_url(reference))
        assert response.status_code == status.HTTP_404_NOT_FOUND
        assert response.json()["detail"]["code"] == "not_found"


# --- nothing is written ---------------------------------------------------------------


def test_reading_payments_writes_nothing_and_leaves_no_audit_entry(
    auth_client, db_session, ledger
):
    reader(auth_client, db_session)
    before = db_session.scalar(select(func.count()).select_from(AdminAuditLog))
    snapshot = db_session.execute(
        select(Transaction.reference, Transaction.status, Transaction.updated_at)
    ).all()

    auth_client.get(LIST_URL)
    auth_client.get(payment_url("ENEI-0000000101"))
    auth_client.post(SEARCH_URL, json={"q": "ana"})

    db_session.expire_all()
    assert db_session.scalar(select(func.count()).select_from(AdminAuditLog)) == before
    assert (
        db_session.execute(
            select(Transaction.reference, Transaction.status, Transaction.updated_at)
        ).all()
        == snapshot
    )


def test_the_payments_are_limited_per_account(auth_client, db_session, ledger):
    reader(auth_client, db_session)
    limit = settings.RATE_LIMIT_ADMIN_PAYMENTS_PER_MINUTE

    codes = [auth_client.get(LIST_URL).status_code for _ in range(limit + 1)]

    assert codes[:limit] == [status.HTTP_200_OK] * limit
    assert codes[limit] == status.HTTP_429_TOO_MANY_REQUESTS
