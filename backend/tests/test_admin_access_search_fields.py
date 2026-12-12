"""Looking for the account to give access to by field: ``nome=`` and ``email=`` and
nothing else, so that nobody picks an account by anything but who it is."""

import pytest
from fastapi import status

from app.domains.admin.permissions import Department
from tests.admin_helpers import make_user
from tests.test_admin_access_manage import SEARCH_URL, _as


@pytest.fixture
def people(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    return {
        "ana": make_user(db_session, "ana@gmail.com", name="Ana Lúcia Tomás"),
        "bruno": make_user(db_session, "bruno+enei@gmail.com", name="Bruno Reis"),
        "ana2": make_user(db_session, "ana.reis@gmail.com", name="Ana Reis"),
    }


def found(auth_client, q) -> list[str]:
    response = auth_client.post(SEARCH_URL, json={"q": q})
    assert response.status_code == status.HTTP_200_OK, response.text
    return sorted(item["email"] for item in response.json())


def refused(auth_client, q) -> str:
    response = auth_client.post(SEARCH_URL, json={"q": q})
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, response.text
    return response.json()["detail"]["code"]


def test_nome_and_email_find_a_part_of_each(auth_client, people):
    assert found(auth_client, "nome=reis") == [
        "ana.reis@gmail.com",
        "bruno+enei@gmail.com",
    ]
    assert found(auth_client, "name=LUCIA") == ["ana@gmail.com"]
    assert found(auth_client, 'nome="ana reis"') == ["ana.reis@gmail.com"]
    assert found(auth_client, "email=bruno+enei") == ["bruno+enei@gmail.com"]


def test_every_term_has_to_match(auth_client, people):
    assert found(auth_client, "nome=reis email=ana") == ["ana.reis@gmail.com"]
    assert found(auth_client, "nome=reis email=carla") == []
    assert found(auth_client, "ana nome=reis") == ["ana.reis@gmail.com"]


def test_a_text_with_no_field_keeps_looking_for_the_whole_phrase(auth_client, people):
    assert found(auth_client, "ana reis") == ["ana.reis@gmail.com"]
    assert found(auth_client, "reis ana") == []
    assert found(auth_client, "Ana R") == ["ana.reis@gmail.com"]


@pytest.mark.parametrize(
    "q", ["data=2026", "hora=10", "ref=ENEI", "nif=123", "cor=azul"]
)
def test_any_other_field_is_an_error(auth_client, people, q):
    assert refused(auth_client, q) == "query_field_unknown"


def test_a_field_with_no_value_yet_finds_nobody(auth_client, people):
    assert found(auth_client, "nome=") == []
    assert found(auth_client, "nome= ") == []
    assert found(auth_client, "email:") == []


def test_a_field_does_not_find_inactive_or_unverified_accounts(
    auth_client, people, db_session
):
    make_user(db_session, "off@gmail.com", name="Ana Off", active=False)
    make_user(db_session, "nao@gmail.com", name="Ana Nao", verified=False)

    assert found(auth_client, "nome=ana") == ["ana.reis@gmail.com", "ana@gmail.com"]


def test_percent_and_underscore_are_not_wildcards(auth_client, people):
    assert found(auth_client, "nome=a%a") == []
    assert found(auth_client, "nome=_") == []
    assert found(auth_client, "email=a_a") == []
