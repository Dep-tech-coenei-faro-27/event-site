"""The search of the people list by field (``data=``, ``hora=``, ``ref=``, and
``nome=``, ``email=``, ``telefone=`` for whoever may see contact details), as in the
payments list: what each field looks for, ranges, quotes, and that a field the
department may not use is refused rather than ignored."""

from datetime import UTC, datetime

import pytest
from fastapi import status

from app.domains.admin import people
from tests.admin_helpers import make_user
from tests.helpers import seed_ticket_tiers
from tests.test_admin_people import SEARCH_URL, add_payment, reader

# Times are UTC; Lisbon is UTC in winter and UTC+1 in summer.
WINTER = datetime(2026, 2, 5, 10, 30, tzinfo=UTC)  # 10:30 in Lisbon
SUMMER = datetime(2026, 7, 14, 23, 30, tzinfo=UTC)  # 00:30 on the 15th in Lisbon
OLD = datetime(2025, 3, 2, 8, 0, tzinfo=UTC)


@pytest.fixture
def book(db_session):
    """Four accounts: Ana (5/2/2026 10:30, phone 912 345 678, payment ...0301), Bruno
    (15/7/2026 00:30 Lisbon, +351 963 111 222, plus sign in the email), Carla
    (2/3/2025 08:00) and Dário (5/2/2026 10:30, no phone)."""
    tiers = seed_ticket_tiers(db_session)
    rows = {}
    for key, email, name, created, phone in (
        ("ana", "ana@gmail.com", "Ana Lúcia Tomás", WINTER, "912 345 678"),
        ("bruno", "bruno+enei@gmail.com", "Bruno Reis", SUMMER, "+351 963 111 222"),
        ("carla", "carla@gmail.com", "Carla Dias", OLD, "934 000 111"),
        ("dario", "dario@gmail.com", "Dário Gomes", WINTER, None),
    ):
        user = make_user(db_session, email, name=name)
        user.created_at = created
        user.phone = phone
        rows[key] = user
    db_session.commit()
    add_payment(db_session, rows["ana"], tiers, reference="ENEI-0000000301")
    add_payment(
        db_session, rows["carla"], tiers, reference="ENEI-0000000302", ticket=None
    )
    return rows


def found(auth_client, book, q, **extra) -> list[int]:
    """The ids found among the accounts of ``book`` (the staff account that reads is
    created today and must not count)."""
    response = auth_client.post(SEARCH_URL, json={"q": q, **extra})
    assert response.status_code == status.HTTP_200_OK, response.text
    wanted = {user.id for user in book.values()}
    return [item["id"] for item in response.json()["items"] if item["id"] in wanted]


def refused(auth_client, q) -> str:
    response = auth_client.post(SEARCH_URL, json={"q": q})
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, response.text
    return response.json()["detail"]["code"]


def ids(book, *keys) -> list[int]:
    """Newest account first, as the list is."""
    return sorted((book[key].id for key in keys), reverse=True)


def test_nome_email_and_telefone_find_a_part(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, book, "nome=lucia") == ids(book, "ana")
    assert found(auth_client, book, "name=TOMÁS") == ids(book, "ana")
    assert found(auth_client, book, 'nome="ana lucia"') == ids(book, "ana")
    assert found(auth_client, book, "email=carla@") == ids(book, "carla")
    assert found(auth_client, book, "email=bruno+enei") == ids(book, "bruno")
    assert found(auth_client, book, "telefone=912345678") == ids(book, "ana")
    assert found(auth_client, book, 'phone="912 345"') == ids(book, "ana")
    assert found(auth_client, book, "telefone=+351963") == ids(book, "bruno")
    assert found(auth_client, book, "telefone=999") == []


def test_ref_finds_the_person_with_that_payment(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, book, "ref=0301") == ids(book, "ana")
    assert found(auth_client, book, "referencia=ENEI-00000003") == ids(
        book, "ana", "carla"
    )
    assert found(auth_client, book, "ref=nada") == []


def test_data_is_the_day_the_account_was_created_in_lisbon(
    auth_client, db_session, book
):
    reader(auth_client, db_session)

    assert found(auth_client, book, "data=05/02/2026") == ids(book, "ana", "dario")
    assert found(auth_client, book, "data=2026-02-05") == ids(book, "ana", "dario")
    assert found(auth_client, book, "data=02/2026") == ids(book, "ana", "dario")
    assert found(auth_client, book, "data=2025") == ids(book, "carla")
    # 23:30 UTC on the 14th of July is already the 15th in Lisbon.
    assert found(auth_client, book, "data=15/07/2026") == ids(book, "bruno")
    assert found(auth_client, book, "data=14/07/2026") == []


def test_data_takes_a_range_with_both_days_in_it(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, book, "data=01/01/2026..12/12/2026") == ids(
        book, "ana", "bruno", "dario"
    )
    assert found(auth_client, book, "data=05/02/2026..15/07/2026") == ids(
        book, "ana", "bruno", "dario"
    )
    assert found(auth_client, book, "data=..01/01/2026") == ids(book, "carla")
    assert found(auth_client, book, "data=01/01/2026..") == ids(
        book, "ana", "bruno", "dario"
    )
    assert found(auth_client, book, "data=31/02/2026") == []


def test_hora_is_the_time_the_account_was_created_in_lisbon(
    auth_client, db_session, book
):
    reader(auth_client, db_session)

    assert found(auth_client, book, "hora=10:30") == ids(book, "ana", "dario")
    assert found(auth_client, book, "hora=00:00..01:00") == ids(book, "bruno")
    assert found(auth_client, book, "time=11") == []
    assert found(auth_client, book, "hora=08:00") == ids(book, "carla")


@pytest.mark.parametrize(
    "q", ["nome=ana", "email=ana@gmail.com", "telefone=912", "ref=0301 name=a"]
)
def test_a_contact_field_is_refused_without_the_contact_permission(
    auth_client, db_session, book, monkeypatch, q
):
    reader(auth_client, db_session)
    monkeypatch.setattr(people, "_can_contact", lambda staff: False)

    assert refused(auth_client, q) == "query_field_not_allowed"


def test_the_other_fields_work_without_the_contact_permission(
    auth_client, db_session, book, monkeypatch
):
    reader(auth_client, db_session)
    monkeypatch.setattr(people, "_can_contact", lambda staff: False)

    assert found(auth_client, book, "ref=0301") == ids(book, "ana")
    assert found(auth_client, book, "data=05/02/2026") == ids(book, "ana", "dario")
    assert found(auth_client, book, "hora=08:00") == ids(book, "carla")


def test_every_term_has_to_match_and_works_with_the_menus(
    auth_client, db_session, book
):
    reader(auth_client, db_session)

    assert found(auth_client, book, "data=05/02/2026 nome=dario") == ids(book, "dario")
    assert found(auth_client, book, "data=05/02/2026 nome=carla") == []
    assert found(auth_client, book, "ana data=05/02/2026") == ids(book, "ana")
    assert found(auth_client, book, "data=05/02/2026", status="paid") == ids(
        book, "ana"
    )


def test_a_field_with_no_value_yet_shows_everyone(auth_client, db_session, book):
    reader(auth_client, db_session)

    for q in ("data=", "nome: "):
        assert found(auth_client, book, q) == ids(
            book, "ana", "bruno", "carla", "dario"
        )
    assert found(auth_client, book, "nome=dario data=") == ids(book, "dario")


def test_a_field_that_does_not_exist_is_an_error(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert refused(auth_client, "cor=azul") == "query_field_unknown"
    assert refused(auth_client, "nif=123456789") == "query_field_unknown"
    assert refused(auth_client, "valor=50") == "query_field_unknown"


def test_a_field_name_is_not_case_or_accent_sensitive(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, book, "NOME=lucia") == ids(book, "ana")
    assert found(auth_client, book, "Referência=0301") == ids(book, "ana")


def test_at_most_eight_terms(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert refused(auth_client, " ".join(["data=2026"] * 9)) == "query_invalid"
    assert found(auth_client, book, " ".join(["nome=ana"] * 8)) == ids(book, "ana")


def test_percent_and_underscore_are_not_wildcards(auth_client, db_session, book):
    reader(auth_client, db_session)

    assert found(auth_client, book, "nome=a%a") == []  # the sign is dropped: "aa"
    assert found(auth_client, book, "nome=_") == []
    assert found(auth_client, book, "l%o") == []
