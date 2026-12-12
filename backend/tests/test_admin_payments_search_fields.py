"""The search of the payments list by field (``data=``, ``pago=``, ``hora=``,
``valor=``, ``codigo=``, ``ref=``, and ``nome=``, ``email=``, ``telefone=`` for whoever
may see contact details): what each field looks for, how ranges and quotes work, and
that a field the department may not use is refused rather than ignored."""

from datetime import UTC, datetime

import pytest
from fastapi import status

from app.domains.admin import payments
from app.domains.payments.models import TicketTier, TransactionStatus
from tests.admin_helpers import make_user
from tests.helpers import seed_ticket_tiers
from tests.test_admin_payments import SEARCH_URL, add_payment, found, reader

# Times are UTC; Lisbon is UTC in winter and UTC+1 in summer.
WINTER = datetime(2026, 12, 5, 10, 30, tzinfo=UTC)  # 10:30 in Lisbon
SUMMER = datetime(2026, 7, 14, 23, 30, tzinfo=UTC)  # 00:30 on the 15th in Lisbon
OLD = datetime(2025, 3, 2, 8, 0, tzinfo=UTC)

ANA = "ENEI-0000000201"
BRUNO = "ENEI-0000000202"
CARLA = "ENEI-0000000203"
DARIO = "ENEI-0000000204"


@pytest.fixture
def book(db_session):
    """Four payments with known money, dates and codes:

    * Ana: 50,00 €, code EARLY, created 5/12/2026 10:30, paid 6/12/2026 09:00 (Lisbon);
    * Bruno: 12,50 €, no code, created 15/7/2026 00:30 (Lisbon, 23:30 UTC the day
      before), not paid;
    * Carla: 100,00 €, code ALGARVE_10, created 2/3/2025 08:00, paid 2/3/2025 09:00;
    * Dário: 0,99 €, code ``a_b%``, created 5/12/2026 10:30, not paid.
    """
    tiers = seed_ticket_tiers(db_session)
    ana = make_user(db_session, "ana@gmail.com", name="Ana Lúcia Tomás")
    bruno = make_user(db_session, "bruno+enei@gmail.com", name="Bruno Reis")
    carla = make_user(db_session, "carla@gmail.com", name="Carla Dias")
    dario = make_user(db_session, "dario@gmail.com", name="Dário Gomes")
    for user, phone in (
        (ana, "912 345 678"),
        (bruno, "+351 963 111 222"),
        (carla, "934 000 111"),
        (dario, None),
    ):
        user.phone = phone
    rows = {}
    for reference, user, cents, code, created, paid, status_ in (
        (
            ANA,
            ana,
            5000,
            "EARLY",
            WINTER,
            datetime(2026, 12, 6, 9, 0, tzinfo=UTC),
            None,
        ),
        (
            BRUNO,
            bruno,
            1250,
            None,
            SUMMER,
            None,
            TransactionStatus.PENDING,
        ),
        (
            CARLA,
            carla,
            10000,
            "ALGARVE_10",
            OLD,
            datetime(2025, 3, 2, 9, 0, tzinfo=UTC),
            None,
        ),
        (DARIO, dario, 99, "a_b%", WINTER, None, TransactionStatus.PENDING),
    ):
        transaction = add_payment(
            db_session,
            user,
            tiers,
            reference=reference,
            tier=TicketTier.GERAL,
            status_=status_ or TransactionStatus.CONFIRMED,
            ticket=None,
        )
        transaction.amount_cents = cents
        transaction.discount_code = code
        transaction.created_at = created
        transaction.confirmed_at = paid
        rows[reference] = transaction
    db_session.commit()
    return rows


def refused(auth_client, q):
    response = auth_client.post(SEARCH_URL, json={"q": q})
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, response.text
    return response.json()["detail"]["code"]


# --- reference, name, email, phone ----------------------------------------------------


def test_ref_finds_part_of_a_reference(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, "ref=0201") == [ANA]
    assert found(auth_client, "referencia:enei-00000002") == [DARIO, CARLA, BRUNO, ANA]
    assert found(auth_client, "reference=nada") == []


def test_name_and_email_and_phone_need_the_contact_permission_to_be_used(
    auth_client, db_session, book
):
    reader(auth_client, db_session)

    assert found(auth_client, "nome=lucia") == [ANA]
    assert found(auth_client, "name=TOMÁS") == [ANA]
    assert found(auth_client, "email=carla@") == [CARLA]
    assert found(auth_client, 'nome="ana lucia"') == [ANA]


def test_email_keeps_a_plus_sign(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, "email=bruno+enei") == [BRUNO]
    assert found(auth_client, "bruno+enei@gmail.com") == [BRUNO]  # a free word too


def test_phone_ignores_spaces_on_both_sides(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, "telefone=912345678") == [ANA]
    assert found(auth_client, 'telefone="912 345"') == [ANA]
    assert found(auth_client, "phone=+351963") == [BRUNO]
    assert found(auth_client, "telefone=999") == []


@pytest.mark.parametrize(
    "q",
    [
        "nome=ana",
        "email=ana@gmail.com",
        "telefone=912",
        "ref=0201 name=ana",
        "ana nome=a",
    ],
)
def test_a_contact_field_is_refused_without_the_contact_permission(
    auth_client, db_session, book, monkeypatch, q
):
    reader(auth_client, db_session)
    monkeypatch.setattr(payments, "_can_contact", lambda staff: False)

    assert refused(auth_client, q) == "query_field_not_allowed"


def test_the_other_fields_still_work_without_the_contact_permission(
    auth_client, db_session, book, monkeypatch
):
    reader(auth_client, db_session)
    monkeypatch.setattr(payments, "_can_contact", lambda staff: False)

    assert found(auth_client, "ref=0201") == [ANA]
    assert found(auth_client, "valor=50") == [ANA]
    assert found(auth_client, "codigo=early") == [ANA]
    assert found(auth_client, "data=05/12/2026") == [DARIO, ANA]


# --- dates and time -------------------------------------------------------------------


def test_data_is_the_day_the_payment_was_created_in_lisbon(
    auth_client, db_session, book
):
    reader(auth_client, db_session)

    assert found(auth_client, "data=05/12/2026") == [DARIO, ANA]
    assert found(auth_client, "data=05-12-2026") == [DARIO, ANA]
    assert found(auth_client, "date=2026-12-05") == [DARIO, ANA]
    assert found(auth_client, "data=12/2026") == [DARIO, ANA]
    assert found(auth_client, "data=2025") == [CARLA]


def test_data_at_midnight_in_summer_is_the_day_in_lisbon_not_in_utc(
    auth_client, db_session, book
):
    reader(auth_client, db_session)

    # 23:30 UTC on the 14th is 00:30 on the 15th in Lisbon.
    assert found(auth_client, "data=15/07/2026") == [BRUNO]
    assert found(auth_client, "data=14/07/2026") == []


def test_data_takes_a_range_with_both_days_in_it(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, "data=05/12/2026..15/07/2027") == [DARIO, ANA]
    assert found(auth_client, "data=15/07/2026..05/12/2026") == [DARIO, BRUNO, ANA]
    assert found(auth_client, "data=..01/01/2026") == [CARLA]
    assert found(auth_client, "data=01/01/2026..") == [DARIO, BRUNO, ANA]


def test_pago_is_the_day_the_money_arrived_and_never_finds_an_unpaid_one(
    auth_client, db_session, book
):
    reader(auth_client, db_session)

    assert found(auth_client, "pago=06/12/2026") == [ANA]
    assert found(auth_client, "paid=02/03/2025") == [CARLA]
    assert found(auth_client, "pago=15/07/2026") == []  # Bruno has not paid
    assert found(auth_client, "pago=01/01/2000..") == [CARLA, ANA]


def test_hora_is_the_time_of_creation_in_lisbon(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, "hora=10:30") == [DARIO, ANA]
    assert found(auth_client, "hora=10") == [DARIO, ANA]
    assert found(auth_client, "hora=00:00..01:00") == [BRUNO]  # summer: 00:30 Lisbon
    assert found(auth_client, "time=11") == []
    assert found(auth_client, "hora=08:00") == [CARLA]


def test_a_date_that_is_not_a_date_finds_nothing(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, "data=31/02/2026") == []
    assert found(auth_client, "data=abc") == []
    assert found(auth_client, "pago=99/99/9999") == []


# --- the amount -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("q", "expected"),
    [
        ("valor=50", [ANA]),
        ("valor=50,00", [ANA]),
        ("valor=50.0", [ANA]),
        ("valor=12,5", [BRUNO]),
        ("valor=12.50", [BRUNO]),
        ("valor=0,99", [DARIO]),
        ("amount=100", [CARLA]),
        ("valor=10..60", [BRUNO, ANA]),
        ("valor=50..", [CARLA, ANA]),
        ("valor=..12,5", [DARIO, BRUNO]),
        ("valor=12,5..12,5", [BRUNO]),
        ("valor=51", []),
        ("valor=12,501", []),
    ],
)
def test_valor_is_the_exact_amount_in_euros_or_a_range(
    auth_client, db_session, book, q, expected
):
    reader(auth_client, db_session)

    assert sorted(found(auth_client, q)) == sorted(expected)


@pytest.mark.parametrize(
    "q", ["valor=abc", "valor=60..10", "valor=1..2..3", "valor=..", "valor=-5"]
)
def test_valor_that_is_not_an_amount_finds_nothing(auth_client, db_session, book, q):
    reader(auth_client, db_session)

    assert found(auth_client, q) == []


# --- the code -------------------------------------------------------------------------


def test_codigo_finds_part_of_a_discount_code_ignoring_case(
    auth_client, db_session, book
):
    reader(auth_client, db_session)

    assert found(auth_client, "codigo=early") == [ANA]
    assert found(auth_client, "code=algarve") == [CARLA]
    assert found(auth_client, "codigo=nenhum") == []


def test_percent_and_underscore_in_the_code_are_not_wildcards(
    auth_client, db_session, book
):
    reader(auth_client, db_session)

    assert found(auth_client, "codigo=a_b") == [DARIO]
    assert found(auth_client, "codigo=e_1") == [CARLA]  # the underscore is itself
    assert found(auth_client, "codigo=r_e") == []  # ... not "any one letter"
    assert found(auth_client, "codigo=a%b") == []  # the percent sign is dropped
    assert found(auth_client, "codigo=%") == []
    assert found(auth_client, "codigo=_") == [DARIO, CARLA]


# --- terms together, quotes, errors ---------------------------------------------------


def test_every_term_has_to_match(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, "data=05/12/2026 valor=50") == [ANA]
    assert found(auth_client, "data=05/12/2026 valor=50 codigo=nada") == []
    assert found(auth_client, "ana valor=50") == [ANA]  # a free word and a field
    assert found(auth_client, "ana valor=12,5") == []


def test_a_field_works_with_the_menus(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, "data=05/12/2026", status="pending") == [DARIO]
    assert found(auth_client, "data=05/12/2026", status="confirmed") == [ANA]


def test_a_field_with_no_value_yet_shows_the_whole_list(auth_client, db_session, book):
    reader(auth_client, db_session)

    for q in ("data=", "valor:", "nome= "):
        assert sorted(found(auth_client, q)) == sorted([ANA, BRUNO, CARLA, DARIO])


def test_a_field_with_no_value_does_not_hide_the_other_terms(
    auth_client, db_session, book
):
    reader(auth_client, db_session)

    assert found(auth_client, "valor=50 data=") == [ANA]


def test_a_field_that_does_not_exist_is_an_error(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert refused(auth_client, "cor=azul") == "query_field_unknown"
    assert refused(auth_client, "nif=123456789") == "query_field_unknown"
    assert refused(auth_client, "valor=50 nif=1") == "query_field_unknown"


def test_a_field_name_is_not_case_or_accent_sensitive(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, "VALOR=50") == [ANA]
    assert found(auth_client, "Referência=0201") == [ANA]


def test_at_most_eight_terms(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert refused(auth_client, " ".join(["valor=50"] * 9)) == "query_invalid"
    assert found(auth_client, " ".join(["valor=50"] * 8)) == [ANA]


@pytest.mark.parametrize("q", ["%%", "!!!"])
def test_nothing_to_look_for_is_still_refused(auth_client, db_session, book, q):
    reader(auth_client, db_session)

    assert refused(auth_client, q) == "query_invalid"


def test_a_percent_sign_in_a_free_word_is_not_a_wildcard(auth_client, db_session, book):
    reader(auth_client, db_session)

    # As a wildcard it would find "Ana Lúcia Tomás"; the sign is dropped: it reads "lo".
    assert found(auth_client, "l%o") == []
