"""The people of the event in the panel: who may look, what a line and a page show (and
what they never show), the tax data opened apart and recorded, and the name that the
Mesa can correct and nothing else."""

import re
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import status
from sqlalchemy import select

from app.core.config import settings
from app.core.email.models import EmailOutbox
from app.core.email.templates import TICKET_EMAIL_SUBJECT, VERIFICATION_EMAIL_SUBJECT
from app.domains.admin import people
from app.domains.admin.audit import AuditAction
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Department
from app.domains.payments.models import (
    ShirtSize,
    TicketTier,
    Transaction,
    TransactionStatus,
)
from app.domains.payments.service import cancel_ticket
from app.domains.students.models import (
    ProofEventKind,
    ProofStatus,
    StudentProof,
    StudentProofEvent,
)
from app.domains.tickets.models import PaymentStatus, Ticket
from app.domains.users.models import (
    DietaryPreference,
    StudentVerificationStatus,
    User,
)
from tests.admin_helpers import confirm_password, login, make_staff, make_user
from tests.helpers import seed_ticket_tiers

LIST_URL = "/api/admin/people"
SEARCH_URL = "/api/admin/people/search"
NIF = "123456789"
STREET = "Rua das Flores 12"


def person_url(person_id: int) -> str:
    return f"{LIST_URL}/{person_id}"


def billing_url(person_id: int) -> str:
    return f"{LIST_URL}/{person_id}/billing"


def reader(auth_client, db_session, *departments, email="mesa@example.com"):
    staff = make_staff(
        db_session, email, *(departments or (Department.MESA,)), name="Mesa Maria"
    )
    login(auth_client, email)
    confirm_password(auth_client)
    return staff


def ticket_holder(db_session, tiers, number, name, **payment) -> User:
    """A new account with one payment, and by default its paid ticket."""
    user = make_user(db_session, f"pessoa{number}@example.com", name=name)
    reference = f"ENEI-00000009{number:02}"
    add_payment(db_session, user, tiers, reference=reference, **payment)
    return user


def add_payment(
    db_session,
    user: User,
    tiers,
    *,
    reference: str,
    tier: TicketTier = TicketTier.GERAL,
    status_: TransactionStatus = TransactionStatus.CONFIRMED,
    ticket: PaymentStatus | None = PaymentStatus.PAID,
    shirt: ShirtSize | None = None,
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
        provider="seed",
        created_at=now - timedelta(hours=3),
        confirmed_at=now - timedelta(hours=2)
        if status_ == TransactionStatus.CONFIRMED
        else None,
        expires_at=now + timedelta(minutes=5),
    )
    db_session.add(transaction)
    if ticket is not None:
        db_session.add(
            Ticket(
                user_id=user.id,
                transaction_reference=reference,
                ticket_tier=tier,
                payment_status=ticket,
                shirt_size=shirt,
                paid_at=now - timedelta(hours=2)
                if ticket == PaymentStatus.PAID
                else None,
                qr_payload=f"qr-{reference}",
            )
        )
    db_session.commit()
    return transaction


def entries(db_session, action: AuditAction) -> list[AdminAuditLog]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AdminAuditLog).where(AdminAuditLog.action == action.value)
        )
    )


def names(response) -> list[str | None]:
    return [item["name"] for item in response.json()["items"]]


@pytest.fixture
def crowd(db_session):
    """Five people: a paid GERAL, a pending ACESSO, a cancelled one, one with a verified
    student status and one with nothing at all. Newest account last."""
    tiers = seed_ticket_tiers(db_session)
    ana = make_user(db_session, "ana@gmail.com", name="Ana Lúcia Tomás")
    bruno = make_user(db_session, "bruno@gmail.com", name="Bruno Reis")
    carla = make_user(db_session, "carla@gmail.com", name="Carla Dias")
    dario = make_user(db_session, "dario@gmail.com", name="Dário Gomes")
    eva = make_user(db_session, "eva@gmail.com", name="Eva 100%_Sem")
    ana.phone = "+351 912 345 678"
    dario.student_verification_status = StudentVerificationStatus.VERIFIED
    db_session.commit()
    add_payment(db_session, ana, tiers, reference="ENEI-0000000101")
    add_payment(
        db_session,
        bruno,
        tiers,
        reference="ENEI-0000000102",
        tier=TicketTier.ACESSO,
        status_=TransactionStatus.PENDING,
        ticket=PaymentStatus.PENDING,
    )
    add_payment(
        db_session,
        carla,
        tiers,
        reference="ENEI-0000000103",
        ticket=PaymentStatus.CANCELLED,
    )
    return {"ana": ana, "bruno": bruno, "carla": carla, "dario": dario, "eva": eva}


# --- who may --------------------------------------------------------------------------


@pytest.mark.parametrize(
    "department",
    [
        Department.TESOUREIRO,
        Department.LOGISTICA,
        Department.MESA,
        Department.PRESIDENTE,
        Department.TECH,
    ],
)
def test_the_people_pages_open_for_who_may_search(
    auth_client, db_session, crowd, department
):
    reader(auth_client, db_session, department)

    assert auth_client.get(LIST_URL).status_code == status.HTTP_200_OK
    assert auth_client.get(person_url(crowd["ana"].id)).status_code == 200
    assert auth_client.post(SEARCH_URL, json={"q": "ana"}).status_code == 200


@pytest.mark.parametrize("department", [Department.COMERCIAL, Department.MARKETING])
def test_the_other_departments_are_turned_away(
    auth_client, db_session, crowd, department
):
    reader(auth_client, db_session, department)

    assert auth_client.get(LIST_URL).status_code == status.HTTP_403_FORBIDDEN
    assert (
        auth_client.get(person_url(crowd["ana"].id)).status_code
        == status.HTTP_403_FORBIDDEN
    )
    assert (
        auth_client.post(SEARCH_URL, json={"q": "ana"}).status_code
        == status.HTTP_403_FORBIDDEN
    )


def test_the_list_needs_a_session(auth_client, crowd):
    assert auth_client.get(LIST_URL).status_code in {401, 403}


# --- the list -------------------------------------------------------------------------


def test_the_list_shows_the_newest_account_first_with_the_ticket_each_has(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session)

    rows = auth_client.get(LIST_URL).json()["items"]

    by_email = {row["email"]: row for row in rows}
    # (The person who is reading is on the list too, newest of all.)
    assert [row["email"] for row in rows if row["email"] != "mesa@example.com"] == [
        "eva@gmail.com",
        "dario@gmail.com",
        "carla@gmail.com",
        "bruno@gmail.com",
        "ana@gmail.com",
    ]
    assert by_email["ana@gmail.com"]["ticket_tier"] == "geral"
    assert by_email["ana@gmail.com"]["ticket_status"] == "paid"
    assert by_email["bruno@gmail.com"]["ticket_tier"] == "acesso"
    assert by_email["bruno@gmail.com"]["ticket_status"] == "pending"
    assert by_email["carla@gmail.com"]["ticket_status"] == "cancelled"
    assert by_email["dario@gmail.com"]["ticket_status"] is None
    assert by_email["dario@gmail.com"]["student_status"] == "verified"
    assert by_email["eva@gmail.com"]["student_status"] == "none"


def test_a_line_never_carries_the_tax_data_nor_the_phone(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session)

    body = (
        auth_client.get(LIST_URL).text
        + auth_client.post(SEARCH_URL, json={"q": "ana"}).text
    )

    for secret in (NIF, STREET, "8000-123", "912 345 678", "912345678"):
        assert secret not in body


def test_the_list_pages_by_cursor_without_repeating_or_skipping(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session)

    first = auth_client.get(LIST_URL, params={"limit": 3}).json()
    assert len(first["items"]) == 3 and first["next_before_id"] is not None
    second = auth_client.get(
        LIST_URL, params={"limit": 3, "before_id": first["next_before_id"]}
    ).json()

    seen = [row["id"] for row in first["items"] + second["items"]]
    assert len(seen) == len(set(seen))
    assert seen == sorted(seen, reverse=True)
    assert second["next_before_id"] is None
    assert crowd["ana"].id in seen


def test_the_list_filters_by_ticket_status_tier_and_student(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session)

    def emails(**params):
        rows = auth_client.get(LIST_URL, params=params).json()["items"]
        return {row["email"] for row in rows} & {user.email for user in crowd.values()}

    assert emails(status="paid") == {"ana@gmail.com"}
    assert emails(status="pending") == {"bruno@gmail.com"}
    assert emails(status="cancelled") == {"carla@gmail.com"}
    assert emails(status="none") == {"dario@gmail.com", "eva@gmail.com"}
    assert emails(tier="acesso") == {"bruno@gmail.com"}
    assert emails(student="verified") == {"dario@gmail.com"}
    assert emails(status="paid", tier="acesso") == set()


@pytest.mark.parametrize(
    "params",
    [
        {"status": "refunded"},
        {"tier": "vip"},
        {"student": "maybe"},
        {"limit": 0},
        {"limit": 101},
        {"before_id": 0},
    ],
)
def test_the_list_refuses_filters_it_does_not_know(
    auth_client, db_session, crowd, params
):
    reader(auth_client, db_session)

    assert (
        auth_client.get(LIST_URL, params=params).status_code
        == status.HTTP_422_UNPROCESSABLE_CONTENT
    )


def test_a_person_with_a_cancelled_ticket_and_a_new_one_shows_the_live_ticket(
    auth_client, db_session, crowd
):
    tiers = seed_ticket_tiers_again(db_session)
    add_payment(
        db_session,
        crowd["carla"],
        tiers,
        reference="ENEI-0000000199",
        tier=TicketTier.COMPLETO,
    )
    reader(auth_client, db_session)

    rows = auth_client.get(LIST_URL, params={"status": "paid"}).json()["items"]

    carla = next(row for row in rows if row["email"] == "carla@gmail.com")
    assert carla["ticket_tier"] == "completo"
    assert (
        sum(
            row["email"] == "carla@gmail.com"
            for row in auth_client.get(LIST_URL).json()["items"]
        )
        == 1
    )


def food_on_the_page(auth_client, db_session, user, *department, tier):
    tiers = seed_ticket_tiers_again(db_session)
    add_payment(db_session, user, tiers, reference="ENEI-0000000299", tier=tier)
    choices = {"vegetarian": False, "gluten_free": False, "lactose_free": False}
    db_session.add(
        DietaryPreference(user_id=user.id, vegan=True, other="Nozes", **choices)
    )
    db_session.commit()
    reader(auth_client, db_session, *department)
    return auth_client.get(person_url(user.id)).json()["tickets"]


@pytest.mark.parametrize("department", [Department.MESA, Department.LOGISTICA])
def test_the_ticket_shows_the_food_restrictions_to_who_deals_with_meals(
    auth_client, db_session, crowd, department
):
    tickets = food_on_the_page(
        auth_client, db_session, crowd["carla"], department, tier=TicketTier.COMPLETO
    )

    paid = next(ticket for ticket in tickets if ticket["status"] == "paid")
    assert paid["dietary"] == {
        "vegetarian": False,
        "vegan": True,
        "gluten_free": False,
        "lactose_free": False,
        "other": "Nozes",
    }
    assert [t["dietary"] for t in tickets if t["status"] != "paid"] == [None] * (
        len(tickets) - 1
    )


def test_the_food_restrictions_are_not_for_who_only_deals_with_money(
    auth_client, db_session, crowd
):
    tickets = food_on_the_page(
        auth_client,
        db_session,
        crowd["carla"],
        Department.TESOUREIRO,
        tier=TicketTier.COMPLETO,
    )

    assert all(ticket["dietary"] is None for ticket in tickets)
    assert "Nozes" not in auth_client.get(person_url(crowd["carla"].id)).text


def test_a_ticket_without_meals_has_no_food_line(auth_client, db_session, crowd):
    tickets = food_on_the_page(
        auth_client, db_session, crowd["carla"], tier=TicketTier.GERAL
    )

    assert all(ticket["dietary"] is None for ticket in tickets)


def seed_ticket_tiers_again(db_session):
    from app.domains.payments.models import TicketTierPrice

    return {tier.tier: tier for tier in db_session.scalars(select(TicketTierPrice))}


# --- the search -----------------------------------------------------------------------


def found(auth_client, q, **extra):
    response = auth_client.post(SEARCH_URL, json={"q": q, **extra})
    assert response.status_code == status.HTTP_200_OK, response.text
    return {row["email"] for row in response.json()["items"]}


def test_the_search_ignores_case_and_accents(auth_client, db_session, crowd):
    reader(auth_client, db_session)

    assert found(auth_client, "TOMAS") == {"ana@gmail.com"}
    assert found(auth_client, "dario") == {"dario@gmail.com"}
    assert found(auth_client, "lucia") == {"ana@gmail.com"}


def test_the_search_finds_an_email_a_phone_and_a_reference(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session)

    assert found(auth_client, "bruno@gmail") == {"bruno@gmail.com"}
    assert found(auth_client, "912345678") == {"ana@gmail.com"}
    assert found(auth_client, "+351912") == {"ana@gmail.com"}
    assert found(auth_client, "enei-0000000102") == {"bruno@gmail.com"}


def test_every_word_has_to_match(auth_client, db_session, crowd):
    reader(auth_client, db_session)

    assert found(auth_client, "ana tomas") == {"ana@gmail.com"}
    assert found(auth_client, "ana reis") == set()


def test_percent_and_underscore_are_not_wildcards(auth_client, db_session, crowd):
    reader(auth_client, db_session)

    # ``%`` is dropped as punctuation, ``_`` counts as text and not as "any letter".
    assert found(auth_client, "ana%") == {"ana@gmail.com"}
    assert found(auth_client, "a_a") == set()
    assert found(auth_client, "100%_sem") == set()
    assert found(auth_client, "100_sem") == set()


def test_the_search_filters_like_the_list(auth_client, db_session, crowd):
    reader(auth_client, db_session)

    assert found(auth_client, "gmail", status="paid") == {"ana@gmail.com"}
    assert found(auth_client, "gmail", student="verified") == {"dario@gmail.com"}
    assert found(auth_client, "gmail", tier="acesso") == {"bruno@gmail.com"}


def test_the_search_pages_by_cursor(auth_client, db_session, crowd):
    reader(auth_client, db_session)

    first = auth_client.post(SEARCH_URL, json={"q": "gmail", "limit": 2}).json()
    second = auth_client.post(
        SEARCH_URL,
        json={"q": "gmail", "limit": 2, "before_id": first["next_before_id"]},
    ).json()

    ids = [row["id"] for row in first["items"] + second["items"]]
    assert len(ids) == len(set(ids)) == 4
    assert ids == sorted(ids, reverse=True)


@pytest.mark.parametrize("q", ["%%", "%  %", "!!!", "///"])
def test_a_search_with_nothing_to_look_for_is_refused(auth_client, db_session, q):
    reader(auth_client, db_session)

    response = auth_client.post(SEARCH_URL, json={"q": q})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_a_search_with_too_many_words_is_refused(auth_client, db_session):
    reader(auth_client, db_session)

    response = auth_client.post(SEARCH_URL, json={"q": "a b c d e f g h i"})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "query_invalid"


def test_the_search_text_is_only_read_from_the_body(auth_client, db_session, crowd):
    reader(auth_client, db_session)

    response = auth_client.get(LIST_URL, params={"q": "bruno"})

    # The list has no text to search: ``q`` in a URL is ignored, not obeyed.
    assert response.status_code == status.HTTP_200_OK
    # The five of the crowd and the person who is reading.
    assert len(response.json()["items"]) == 6
    assert (
        auth_client.post(SEARCH_URL, json={"q": "ana", "extra": 1}).status_code
        == status.HTTP_422_UNPROCESSABLE_CONTENT
    )


# --- contact details ---------------------------------------------------------------


def test_without_the_contact_permission_a_line_hides_the_name_and_the_email(
    auth_client, db_session, crowd, monkeypatch
):
    reader(auth_client, db_session)
    monkeypatch.setattr(people, "_can_contact", lambda staff: False)

    rows = auth_client.get(LIST_URL).json()["items"]

    assert rows and all(
        row["name"] is None and row["email"] is None and row["contact_hidden"]
        for row in rows
    )
    # Neither can an email or a phone be used to find someone.
    assert found_by_hidden(auth_client, "ana@gmail.com") == set()
    assert found_by_hidden(auth_client, "912345678") == set()
    # Nor a name: it is hidden, and finding someone by it would reveal it.
    assert found_by_hidden(auth_client, "tomas") == set()
    assert found_by_hidden(auth_client, "ana") == set()
    detail = auth_client.get(person_url(crowd["ana"].id)).json()
    assert detail["contact_hidden"] is True
    assert detail["account"]["email"] is None and detail["account"]["phone"] is None
    assert detail["account"]["name"] is None


def found_by_hidden(auth_client, q):
    response = auth_client.post(SEARCH_URL, json={"q": q})
    assert response.status_code == status.HTTP_200_OK
    return {row["id"] for row in response.json()["items"]}


# --- the page of a person -------------------------------------------------------------


def test_the_page_of_a_person_has_the_account_the_ticket_the_payments_and_the_timeline(
    auth_client, db_session, crowd
):
    ana = crowd["ana"]
    ana.student_verification_status = StudentVerificationStatus.VERIFIED
    ana.student_verified_at = datetime.now(UTC)
    ana.email_verified_at = datetime.now(UTC) - timedelta(days=1)
    proof = StudentProof(
        user_id=ana.id,
        status=ProofStatus.VERIFIED,
        file_kind="pdf",
        file_hash="a" * 64,
        file_name=None,
        decided_at=datetime.now(UTC),
        report={"signer_nipc": "501413197"},
    )
    db_session.add(proof)
    db_session.commit()
    db_session.add_all(
        [
            StudentProofEvent(
                proof_id=proof.id, kind=ProofEventKind.SUBMITTED, actor="user:1"
            ),
            StudentProofEvent(
                proof_id=proof.id, kind=ProofEventKind.VIEWED, actor="user:2"
            ),
            StudentProofEvent(
                proof_id=proof.id, kind=ProofEventKind.APPROVED, actor="user:2"
            ),
        ]
    )
    db_session.commit()
    # The treasurer: the one who reads payments.
    reader(auth_client, db_session, Department.TESOUREIRO)

    body = auth_client.get(person_url(ana.id)).json()

    assert body["contact_hidden"] is False
    assert body["payments_hidden"] is False
    assert body["account"]["name"] == "Ana Lúcia Tomás"
    assert body["account"]["email"] == "ana@gmail.com"
    assert body["account"]["phone"] == "+351 912 345 678"
    assert body["account"]["email_verified"] is True
    assert body["account"]["is_active"] is True
    assert [ticket["status"] for ticket in body["tickets"]] == ["paid"]
    assert body["tickets"][0]["tier"] == "geral"
    assert body["student"]["status"] == "verified"
    assert body["student"]["proof"]["status"] == "verified"
    [payment] = body["payments"]
    assert payment["reference"] == "ENEI-0000000101"
    assert payment["status"] == "confirmed"
    assert payment["amount_cents"] == 5000
    assert payment["discount_code"] == "EARLY"
    kinds = [entry["kind"] for entry in body["timeline"]]
    assert {
        "account_created",
        "email_verified",
        "payment_started",
        "payment_confirmed",
        "ticket_paid",
        "proof_submitted",
        "proof_approved",
    } <= set(kinds)
    assert "proof_viewed" not in kinds
    moments = [entry["at"] for entry in body["timeline"]]
    assert moments == sorted(moments, reverse=True)


@pytest.mark.parametrize("department", [Department.MESA, Department.LOGISTICA])
def test_without_payments_read_the_page_has_no_money_at_all(
    auth_client, db_session, crowd, department
):
    """Amounts, discount codes and payment references are the treasurer's: the others
    see the ticket and its state, and the page says the payments are hidden."""
    reader(auth_client, db_session, department)

    response = auth_client.get(person_url(crowd["ana"].id))
    body = response.json()

    assert body["payments_hidden"] is True
    assert body["payments"] == []
    assert [ticket["status"] for ticket in body["tickets"]] == ["paid"]
    for money in ("ENEI-0000000101", "EARLY", "5000"):
        assert money not in response.text
    kinds = {entry["kind"] for entry in body["timeline"]}
    assert not kinds & {"payment_started", "payment_confirmed"}
    assert "ticket_paid" in kinds


@pytest.mark.parametrize("department", [Department.PRESIDENTE, Department.TECH])
def test_the_full_access_departments_see_the_payments(
    auth_client, db_session, crowd, department
):
    reader(auth_client, db_session, department)

    body = auth_client.get(person_url(crowd["ana"].id)).json()

    assert body["payments_hidden"] is False
    assert [payment["reference"] for payment in body["payments"]] == ["ENEI-0000000101"]


def test_the_page_never_carries_the_tax_data_the_file_or_a_token(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session)

    body = auth_client.get(person_url(crowd["ana"].id)).text

    for secret in (
        NIF,
        STREET,
        "8000-123",
        "Faro",
        "password",
        "token",
        "file_name",
        "file_hash",
        "qr-",
        "report",
    ):
        assert secret.lower() not in body.lower()


def test_the_timeline_shows_when_the_ticket_was_cancelled(
    auth_client, db_session, crowd
):
    ticket = db_session.scalar(select(Ticket).where(Ticket.user_id == crowd["ana"].id))
    cancel_ticket(db_session, ticket.id)
    reader(auth_client, db_session)

    body = auth_client.get(person_url(crowd["ana"].id)).json()

    [entry] = [e for e in body["timeline"] if e["kind"] == "ticket_cancelled"]
    assert entry["at"] == body["timeline"][0]["at"]  # the latest thing that happened
    assert datetime.fromisoformat(entry["at"]).replace(tzinfo=None) == (
        ticket.cancelled_at.replace(tzinfo=None)
    )


def test_a_ticket_cancelled_before_the_date_was_kept_has_no_line_for_it(
    auth_client, db_session, crowd
):
    ticket = db_session.scalar(select(Ticket).where(Ticket.user_id == crowd["ana"].id))
    ticket.payment_status = PaymentStatus.CANCELLED
    db_session.commit()
    reader(auth_client, db_session)

    body = auth_client.get(person_url(crowd["ana"].id)).json()

    assert [t["status"] for t in body["tickets"]] == ["cancelled"]
    kinds = [entry["kind"] for entry in body["timeline"]]
    assert "ticket_paid" in kinds and "ticket_cancelled" not in kinds


def test_a_person_without_anything_still_has_a_page(auth_client, db_session, crowd):
    reader(auth_client, db_session)

    body = auth_client.get(person_url(crowd["eva"].id)).json()

    assert body["tickets"] == [] and body["payments"] == []
    assert body["student"]["proof"] is None
    assert [entry["kind"] for entry in body["timeline"]] == ["account_created"]


def test_a_deactivated_account_shows_that_it_is(auth_client, db_session, crowd):
    crowd["eva"].is_active = False
    db_session.commit()
    reader(auth_client, db_session)

    assert (
        auth_client.get(person_url(crowd["eva"].id)).json()["account"]["is_active"]
        is False
    )
    row = next(
        row
        for row in auth_client.get(LIST_URL).json()["items"]
        if row["email"] == "eva@gmail.com"
    )
    assert row["is_active"] is False


def test_the_list_says_who_has_not_confirmed_the_email(
    auth_client, db_session, crowd, unverified
):
    reader(auth_client, db_session)

    rows = {
        row["email"]: row["email_verified"]
        for row in auth_client.get(LIST_URL).json()["items"]
    }

    assert rows["nova@gmail.com"] is False
    assert rows["ana@gmail.com"] is True
    found = auth_client.post(SEARCH_URL, json={"q": "nova"}).json()["items"]
    assert [row["email_verified"] for row in found] == [False]


def test_an_unknown_person_is_a_404(auth_client, db_session):
    reader(auth_client, db_session)

    response = auth_client.get(person_url(99999))

    assert response.status_code == status.HTTP_404_NOT_FOUND
    assert response.json()["detail"]["code"] == "not_found"


# --- the tax data ---------------------------------------------------------------------


def test_the_tax_data_is_opened_apart_and_recorded_first(
    auth_client, db_session, crowd
):
    staff = reader(auth_client, db_session, Department.TESOUREIRO)

    response = auth_client.get(billing_url(crowd["ana"].id))

    assert response.status_code == status.HTTP_200_OK
    [item] = response.json()["items"]
    assert item == {
        "reference": "ENEI-0000000101",
        "nif": NIF,
        "street": STREET,
        "postal_code": "8000-123",
        "city": "Faro",
    }
    [entry] = entries(db_session, AuditAction.SENSITIVE_READ)
    assert entry.actor_user_id == staff.id
    assert entry.target_type == "user" and entry.target_id == str(crowd["ana"].id)
    assert entry.detail == {"fields": ["billing_address", "billing_nif"]}
    assert NIF not in str(entry.detail) and STREET not in str(entry.detail)


@pytest.mark.parametrize(
    "department", [Department.MESA, Department.LOGISTICA, Department.COMERCIAL]
)
def test_only_who_may_read_billing_opens_it(auth_client, db_session, crowd, department):
    reader(auth_client, db_session, department)

    response = auth_client.get(billing_url(crowd["ana"].id))

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert NIF not in response.text
    assert entries(db_session, AuditAction.SENSITIVE_READ) == []


@pytest.mark.parametrize("department", [Department.PRESIDENTE, Department.TECH])
def test_the_full_access_departments_open_the_tax_data_too(
    auth_client, db_session, crowd, department
):
    reader(auth_client, db_session, department)

    assert auth_client.get(billing_url(crowd["ana"].id)).status_code == 200


def test_opening_the_tax_data_of_nobody_leaves_no_entry(auth_client, db_session):
    reader(auth_client, db_session, Department.TESOUREIRO)

    response = auth_client.get(billing_url(99999))

    assert response.status_code == status.HTTP_404_NOT_FOUND
    assert entries(db_session, AuditAction.SENSITIVE_READ) == []


def test_a_person_with_no_payments_has_an_empty_billing_but_the_opening_is_recorded(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session, Department.TESOUREIRO)

    response = auth_client.get(billing_url(crowd["eva"].id))

    assert response.json() == {"items": []}
    assert len(entries(db_session, AuditAction.SENSITIVE_READ)) == 1


# --- correcting a name ----------------------------------------------------------------


def test_the_mesa_corrects_a_name_and_the_log_says_only_that_it_did(
    auth_client, db_session, crowd
):
    staff = reader(auth_client, db_session)

    response = auth_client.patch(
        person_url(crowd["bruno"].id), json={"name": "Bruno Miguel Reis"}
    )

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == {"id": crowd["bruno"].id, "changed": True}
    db_session.expire_all()
    assert db_session.get(User, crowd["bruno"].id).name == "Bruno Miguel Reis"
    [entry] = entries(db_session, AuditAction.PEOPLE_FIX_NAME)
    assert entry.actor_user_id == staff.id
    assert entry.target_type == "user" and entry.target_id == str(crowd["bruno"].id)
    assert entry.detail == {"fields": ["name"]}
    assert "Bruno" not in str(entry.detail) and "Reis" not in str(entry.detail)


def test_the_same_name_again_changes_nothing_and_leaves_no_entry(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session)

    response = auth_client.patch(
        person_url(crowd["bruno"].id), json={"name": "Bruno Reis"}
    )

    assert response.json() == {"id": crowd["bruno"].id, "changed": False}
    assert entries(db_session, AuditAction.PEOPLE_FIX_NAME) == []


@pytest.mark.parametrize("department", [Department.PRESIDENTE, Department.TECH])
def test_the_full_access_departments_correct_names_too(
    auth_client, db_session, crowd, department
):
    reader(auth_client, db_session, department)

    assert (
        auth_client.patch(
            person_url(crowd["bruno"].id), json={"name": "Bruno Novo"}
        ).status_code
        == 200
    )


@pytest.mark.parametrize(
    "department", [Department.TESOUREIRO, Department.LOGISTICA, Department.COMERCIAL]
)
def test_only_the_mesa_corrects_a_name(auth_client, db_session, crowd, department):
    reader(auth_client, db_session, department)

    response = auth_client.patch(person_url(crowd["bruno"].id), json={"name": "Outro"})

    assert response.status_code == status.HTTP_403_FORBIDDEN
    db_session.expire_all()
    assert db_session.get(User, crowd["bruno"].id).name == "Bruno Reis"


@pytest.mark.parametrize(
    "body",
    [
        {"name": ""},
        {"name": "   "},
        {"name": "<b>Bruno</b>"},
        {"name": "1234"},
        {"name": "x" * 256},
        {"name": "Bruno", "email": "novo@gmail.com"},
        {"email": "novo@gmail.com"},
        {"name": "Bruno", "is_active": False},
        {"name": "Bruno", "role": "admin"},
        {},
    ],
)
def test_only_a_valid_name_is_accepted_and_nothing_else(
    auth_client, db_session, crowd, body
):
    reader(auth_client, db_session)

    response = auth_client.patch(person_url(crowd["bruno"].id), json=body)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    db_session.expire_all()
    bruno = db_session.get(User, crowd["bruno"].id)
    assert bruno.name == "Bruno Reis" and bruno.email == "bruno@gmail.com"
    assert entries(db_session, AuditAction.PEOPLE_FIX_NAME) == []


def test_nothing_changes_if_the_entry_cannot_be_written(
    auth_client, db_session, crowd, monkeypatch
):
    reader(auth_client, db_session)

    def broken(*args, **kwargs):
        raise RuntimeError("the log is down")

    monkeypatch.setattr(people, "record", broken)

    response = auth_client.patch(person_url(crowd["bruno"].id), json={"name": "Novo"})

    assert response.status_code == status.HTTP_500_INTERNAL_SERVER_ERROR
    db_session.rollback()
    db_session.expire_all()
    assert db_session.get(User, crowd["bruno"].id).name == "Bruno Reis"


def test_correcting_the_name_of_nobody_is_a_404(auth_client, db_session):
    reader(auth_client, db_session)

    response = auth_client.patch(person_url(99999), json={"name": "Alguém"})

    assert response.status_code == status.HTTP_404_NOT_FOUND


def test_a_name_correction_needs_the_admin_headers(auth_client, db_session, crowd):
    reader(auth_client, db_session)
    auth_client.headers.pop("X-Admin-Request")

    response = auth_client.patch(person_url(crowd["bruno"].id), json={"name": "Novo"})

    assert response.status_code == status.HTTP_403_FORBIDDEN
    db_session.expire_all()
    assert db_session.get(User, crowd["bruno"].id).name == "Bruno Reis"


# --- sending an email again -----------------------------------------------------------


def resend_url(person_id: int, kind: str) -> str:
    return f"{LIST_URL}/{person_id}/resend-{kind}"


def outbox(db_session) -> list[EmailOutbox]:
    db_session.expire_all()
    return list(db_session.scalars(select(EmailOutbox).order_by(EmailOutbox.id)))


@pytest.fixture
def unverified(db_session, crowd):
    return make_user(db_session, "nova@gmail.com", name="Nova Pessoa", verified=False)


def test_the_mesa_sends_the_verification_email_again_and_it_works(
    auth_client, db_session, unverified
):
    staff = reader(auth_client, db_session)

    response = auth_client.post(resend_url(unverified.id, "verification"))

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == {"queued": True}
    [email] = outbox(db_session)
    assert email.to_email == "nova@gmail.com"
    assert email.subject == VERIFICATION_EMAIL_SUBJECT
    [entry] = entries(db_session, AuditAction.PEOPLE_RESEND_EMAIL)
    assert entry.actor_user_id == staff.id
    assert entry.target_type == "user" and entry.target_id == str(unverified.id)
    assert entry.detail == {"kind": "verification"}
    assert email.dedupe_key == f"resend-verification:{unverified.id}:{entry.id}"
    # The link in the email verifies the account (and the answer never held it).
    token = re.search(r"token=([\w.\-]+)", email.html_body).group(1)
    assert token not in response.text
    auth_client.headers.pop("X-Admin-Request", None)
    verified = auth_client.post("/api/auth/verify-email", json={"token": token})
    assert verified.status_code == 200
    db_session.expire_all()
    assert db_session.get(User, unverified.id).is_verified is True


def test_the_mesa_sends_the_ticket_email_again_with_the_qr(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session)

    response = auth_client.post(resend_url(crowd["ana"].id, "ticket-email"))

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == {"queued": True}
    [email] = outbox(db_session)
    assert email.to_email == "ana@gmail.com"
    assert email.subject == TICKET_EMAIL_SUBJECT
    assert email.inline_images
    [entry] = entries(db_session, AuditAction.PEOPLE_RESEND_EMAIL)
    assert entry.detail == {"kind": "ticket"}
    # Its own key: the first email's one (``ticket:<id>``) would have sent nothing.
    assert email.dedupe_key == f"resend-ticket:{crowd['ana'].id}:{entry.id}"
    assert "qr-ENEI" not in response.text


def test_a_resend_goes_to_the_account_and_never_to_an_address_in_the_request(
    auth_client, db_session, unverified
):
    reader(auth_client, db_session)

    auth_client.post(
        resend_url(unverified.id, "verification"),
        json={"email": "outro@gmail.com", "to": "outro@gmail.com"},
    )

    assert [email.to_email for email in outbox(db_session)] == ["nova@gmail.com"]


def test_the_log_of_a_resend_has_no_address_token_or_link(
    auth_client, db_session, unverified
):
    reader(auth_client, db_session)
    auth_client.post(resend_url(unverified.id, "verification"))

    [entry] = entries(db_session, AuditAction.PEOPLE_RESEND_EMAIL)

    text = str(entry.detail) + entry.actor_label
    assert "nova" not in text and "@" not in text and "token" not in text


def test_a_verified_account_has_nothing_to_verify(auth_client, db_session, crowd):
    reader(auth_client, db_session)

    response = auth_client.post(resend_url(crowd["ana"].id, "verification"))

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "already_verified"
    assert outbox(db_session) == []
    assert entries(db_session, AuditAction.PEOPLE_RESEND_EMAIL) == []


def test_an_inactive_account_gets_no_verification_email(
    auth_client, db_session, unverified
):
    reader(auth_client, db_session)
    unverified.is_active = False
    db_session.commit()

    response = auth_client.post(resend_url(unverified.id, "verification"))

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "account_inactive"
    assert outbox(db_session) == []


@pytest.mark.parametrize("who", ["bruno", "carla", "eva"])
def test_only_a_paid_ticket_has_an_email_to_send(auth_client, db_session, crowd, who):
    """Pending, cancelled and none at all."""
    reader(auth_client, db_session)

    response = auth_client.post(resend_url(crowd[who].id, "ticket-email"))

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "no_paid_ticket"
    assert outbox(db_session) == []
    assert entries(db_session, AuditAction.PEOPLE_RESEND_EMAIL) == []


@pytest.mark.parametrize(
    "department", [Department.MESA, Department.PRESIDENTE, Department.TECH]
)
def test_the_mesa_and_the_full_access_departments_may_resend(
    auth_client, db_session, crowd, department
):
    reader(auth_client, db_session, department)

    response = auth_client.post(resend_url(crowd["ana"].id, "ticket-email"))

    assert response.status_code == status.HTTP_200_OK


@pytest.mark.parametrize(
    "department",
    [
        Department.TESOUREIRO,
        Department.LOGISTICA,
        Department.COMERCIAL,
        Department.MARKETING,
    ],
)
def test_the_other_departments_cannot_resend(
    auth_client, db_session, crowd, unverified, department
):
    reader(auth_client, db_session, department)

    for url in (
        resend_url(crowd["ana"].id, "ticket-email"),
        resend_url(unverified.id, "verification"),
    ):
        assert auth_client.post(url).status_code == status.HTTP_403_FORBIDDEN
    assert outbox(db_session) == []
    assert entries(db_session, AuditAction.PEOPLE_RESEND_EMAIL) == []


def test_resending_to_nobody_is_a_404(auth_client, db_session):
    reader(auth_client, db_session)

    for kind in ("verification", "ticket-email"):
        assert auth_client.post(resend_url(99999, kind)).status_code == 404


def test_a_resend_needs_the_admin_headers(auth_client, db_session, crowd):
    reader(auth_client, db_session)
    auth_client.headers.pop("X-Admin-Request")

    response = auth_client.post(resend_url(crowd["ana"].id, "ticket-email"))

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert outbox(db_session) == []


def test_the_same_email_waits_ten_minutes_for_the_same_person(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session)
    url = resend_url(crowd["ana"].id, "ticket-email")
    assert auth_client.post(url).status_code == 200

    again = auth_client.post(url)

    assert again.status_code == status.HTTP_429_TOO_MANY_REQUESTS
    assert again.json()["detail"]["code"] == "resend_too_soon"
    assert "10 minutos" in again.json()["detail"]["message"]
    assert 590 <= int(again.headers["Retry-After"]) <= 600
    assert len(outbox(db_session)) == 1
    assert len(entries(db_session, AuditAction.PEOPLE_RESEND_EMAIL)) == 1


def test_the_page_says_when_each_email_can_be_sent_again(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session)
    before = auth_client.get(person_url(crowd["ana"].id)).json()
    assert before["resend_ticket_after"] is None
    assert before["resend_verification_after"] is None

    auth_client.post(resend_url(crowd["ana"].id, "ticket-email"))
    after = auth_client.get(person_url(crowd["ana"].id)).json()

    assert after["resend_verification_after"] is None
    ready = datetime.fromisoformat(after["resend_ticket_after"])
    assert (
        timedelta(minutes=9, seconds=50)
        < ready - datetime.now(UTC)
        <= timedelta(minutes=10)
    )
    # Another person is not held back.
    other = auth_client.get(person_url(crowd["bruno"].id)).json()
    assert other["resend_ticket_after"] is None


def test_the_wait_is_not_told_to_who_cannot_resend(auth_client, db_session, crowd):
    reader(auth_client, db_session)
    auth_client.post(resend_url(crowd["ana"].id, "ticket-email"))
    reader(auth_client, db_session, Department.LOGISTICA, email="log@example.com")

    page = auth_client.get(person_url(crowd["ana"].id)).json()

    assert page["resend_ticket_after"] is None
    assert page["resend_verification_after"] is None


def test_the_wait_is_for_the_person_whoever_asks(auth_client, db_session, crowd):
    reader(auth_client, db_session)
    url = resend_url(crowd["ana"].id, "ticket-email")
    assert auth_client.post(url).status_code == 200
    reader(auth_client, db_session, Department.TECH, email="tech@example.com")

    again = auth_client.post(url)

    assert again.status_code == status.HTTP_429_TOO_MANY_REQUESTS
    assert len(outbox(db_session)) == 1


def test_each_kind_and_each_person_has_its_own_wait(
    auth_client, db_session, crowd, unverified
):
    reader(auth_client, db_session)
    assert (
        auth_client.post(resend_url(crowd["ana"].id, "ticket-email")).status_code == 200
    )

    # Another kind to the same person, and the same kind to another person.
    crowd["ana"].is_verified = False
    db_session.commit()
    assert (
        auth_client.post(resend_url(crowd["ana"].id, "verification")).status_code == 200
    )
    assert (
        auth_client.post(resend_url(unverified.id, "verification")).status_code == 200
    )
    assert len(outbox(db_session)) == 3


def test_after_ten_minutes_the_email_can_be_sent_again(auth_client, db_session, crowd):
    reader(auth_client, db_session)
    url = resend_url(crowd["ana"].id, "ticket-email")
    assert auth_client.post(url).status_code == 200
    [entry] = entries(db_session, AuditAction.PEOPLE_RESEND_EMAIL)
    entry.at = datetime.now(UTC) - timedelta(minutes=10, seconds=5)
    db_session.commit()

    assert auth_client.post(url).status_code == 200
    assert len(outbox(db_session)) == 2


def test_a_resend_that_cannot_be_queued_leaves_no_entry(
    auth_client, db_session, crowd, monkeypatch
):
    """The entry and the email are one thing: no email without its entry, no entry
    without its email."""
    reader(auth_client, db_session)

    def broken(*args, **kwargs):
        raise RuntimeError("queue down")

    monkeypatch.setattr(people, "queue_ticket_email_again", broken)

    response = auth_client.post(resend_url(crowd["ana"].id, "ticket-email"))

    assert response.status_code == status.HTTP_500_INTERNAL_SERVER_ERROR
    # The test shares one session with the app; in production ``get_db`` closes it
    # without a commit, which is this rollback: what was not committed is gone.
    db_session.rollback()
    assert entries(db_session, AuditAction.PEOPLE_RESEND_EMAIL) == []
    assert outbox(db_session) == []


def test_the_ticket_email_never_goes_to_another_address_than_the_holders(
    auth_client, db_session, crowd
):
    """If a payment were ever under another account than its ticket, nothing is sent."""
    reader(auth_client, db_session)
    payment = db_session.scalar(
        select(Transaction).where(Transaction.reference == "ENEI-0000000101")
    )
    payment.user_id = crowd["bruno"].id
    db_session.commit()

    response = auth_client.post(resend_url(crowd["ana"].id, "ticket-email"))

    assert response.status_code == status.HTTP_500_INTERNAL_SERVER_ERROR
    db_session.rollback()
    assert outbox(db_session) == []
    assert entries(db_session, AuditAction.PEOPLE_RESEND_EMAIL) == []


def test_resends_are_limited_per_account_of_staff(auth_client, db_session, crowd):
    reader(auth_client, db_session)
    limit = settings.RATE_LIMIT_ADMIN_RESEND_PER_MINUTE

    codes = [
        auth_client.post(resend_url(99999, "ticket-email")).status_code
        for _ in range(limit + 1)
    ]

    assert codes[:limit] == [status.HTTP_404_NOT_FOUND] * limit
    assert codes[limit] == status.HTTP_429_TOO_MANY_REQUESTS


# --- the limit ------------------------------------------------------------------------


def test_the_people_pages_are_limited_per_account(auth_client, db_session, crowd):
    reader(auth_client, db_session)
    limit = settings.RATE_LIMIT_ADMIN_PEOPLE_PER_MINUTE

    codes = [auth_client.get(LIST_URL).status_code for _ in range(limit + 1)]

    assert codes[:limit] == [status.HTTP_200_OK] * limit
    assert codes[limit] == status.HTTP_429_TOO_MANY_REQUESTS


# --- ids out of range ---------------------------------------------------------------

HUGE = "99999999999999999999999"


def test_an_id_too_big_for_the_database_is_not_a_server_error(
    auth_client, db_session, crowd
):
    reader(auth_client, db_session, Department.TECH)

    assert auth_client.get(person_url(HUGE)).status_code in (404, 422)
    assert auth_client.get(billing_url(HUGE)).status_code in (404, 422)
    assert auth_client.get(f"{LIST_URL}?before_id={HUGE}").status_code in (200, 422)
    assert auth_client.post(
        SEARCH_URL, json={"q": "ana", "before_id": int(HUGE)}
    ).status_code in (200, 422)
    assert auth_client.patch(person_url(HUGE), json={"name": "Ana"}).status_code in (
        404,
        422,
    )


def test_without_the_contact_permission_a_name_cannot_be_corrected(
    auth_client, db_session, crowd, monkeypatch
):
    """Saying that the name is unchanged would tell whoever cannot see it if a guess is
    right."""
    reader(auth_client, db_session)
    monkeypatch.setattr(people, "_can_contact", lambda staff: False)

    for guess in ("Bruno Reis", "Outro"):
        response = auth_client.patch(
            person_url(crowd["bruno"].id), json={"name": guess}
        )
        assert response.status_code == status.HTTP_403_FORBIDDEN
        assert response.json()["detail"]["code"] == "contact_required"
    assert entries(db_session, AuditAction.PEOPLE_FIX_NAME) == []


def test_the_tax_data_has_a_lower_ceiling_than_the_rest(auth_client, db_session, crowd):
    reader(auth_client, db_session, Department.TESOUREIRO)
    limit = settings.RATE_LIMIT_ADMIN_BILLING_PER_MINUTE
    assert limit < settings.RATE_LIMIT_ADMIN_PEOPLE_PER_MINUTE

    codes = [
        auth_client.get(billing_url(crowd["ana"].id)).status_code
        for _ in range(limit + 1)
    ]

    assert codes[:limit] == [status.HTTP_200_OK] * limit
    assert codes[limit] == status.HTTP_429_TOO_MANY_REQUESTS
