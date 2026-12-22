"""The committee of the Call for Papers: public to read, kept from the panel."""

import pytest
from fastapi import status
from sqlalchemy import select

from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Department
from app.domains.cfp import committee
from tests.admin_helpers import login, make_staff, site_login

URL = "/api/cfp/committee"
ADMIN_URL = "/api/admin/cfp/committee"

ANA = {
    "name": "Ana Exemplo",
    "affiliation": "Universidade do Algarve",
    "role": None,
    "section": "program",
}


def _member(**changes) -> dict:
    return {**ANA, **changes}


def _editor(client, db_session, department=Department.MESA):
    make_staff(db_session, "mesa@example.com", department)
    login(client, "mesa@example.com")


def _actions(db_session) -> list[tuple[str, str | None, dict]]:
    rows = db_session.scalars(
        select(AdminAuditLog)
        .where(AdminAuditLog.action.like("cfp.%"))
        .order_by(AdminAuditLog.id)
    )
    return [(row.action, row.target_id, row.detail) for row in rows]


def test_anyone_reads_an_empty_committee_without_a_session(auth_client):
    response = auth_client.get(URL)

    assert response.status_code == status.HTTP_200_OK
    assert response.json() == []


@pytest.mark.parametrize(
    "department",
    [Department.MARKETING, Department.MESA, Department.PRESIDENTE, Department.TECH],
)
def test_who_may_edit_adds_changes_and_removes(auth_client, db_session, department):
    _editor(auth_client, db_session, department)

    added = auth_client.post(ADMIN_URL, json=ANA)
    assert added.status_code == status.HTTP_201_CREATED
    member_id = added.json()["id"]
    assert auth_client.get(URL).json() == [ANA]

    changed = auth_client.put(
        f"{ADMIN_URL}/{member_id}", json=_member(role="Program Chair")
    )
    assert changed.status_code == status.HTTP_200_OK
    assert auth_client.get(URL).json() == [_member(role="Program Chair")]

    removed = auth_client.delete(f"{ADMIN_URL}/{member_id}")
    assert removed.status_code == status.HTTP_204_NO_CONTENT
    assert auth_client.get(URL).json() == []

    # The log says what happened to which row, never who the person is.
    assert _actions(db_session) == [
        ("cfp.committee_add", str(member_id), {"section": "program"}),
        (
            "cfp.committee_update",
            str(member_id),
            {"section": "program", "changed": ["role"]},
        ),
        ("cfp.committee_remove", str(member_id), {"section": "program"}),
    ]


def test_saving_without_changes_logs_nothing(auth_client, db_session):
    _editor(auth_client, db_session)
    member_id = auth_client.post(ADMIN_URL, json=ANA).json()["id"]

    response = auth_client.put(f"{ADMIN_URL}/{member_id}", json=ANA)

    assert response.status_code == status.HTTP_200_OK
    assert [action for action, _, _ in _actions(db_session)] == ["cfp.committee_add"]


def test_the_page_order_is_group_then_role_then_name(auth_client, db_session):
    _editor(auth_client, db_session)
    for member in (
        _member(name="Zé Último"),
        _member(name="Álvaro Antunes"),
        _member(name="Rui Chefe", role="Program Chair"),
        _member(name="Olga Org", section="organizing"),
    ):
        assert auth_client.post(ADMIN_URL, json=member).status_code == 201

    assert [item["name"] for item in auth_client.get(URL).json()] == [
        "Olga Org",
        "Rui Chefe",
        "Álvaro Antunes",
        "Zé Último",
    ]
    assert [item["name"] for item in auth_client.get(ADMIN_URL).json()] == [
        item["name"] for item in auth_client.get(URL).json()
    ]


def test_texts_are_trimmed_and_an_empty_role_is_no_role(auth_client, db_session):
    _editor(auth_client, db_session)

    response = auth_client.post(
        ADMIN_URL,
        json=_member(
            name="  Ana \n  Exemplo ",
            affiliation="  Universidade do Algarve ",
            role=" ",
        ),
    )

    assert response.status_code == status.HTTP_201_CREATED
    assert auth_client.get(URL).json() == [ANA]


def test_the_same_person_is_not_added_twice_to_a_group(auth_client, db_session):
    _editor(auth_client, db_session)
    assert auth_client.post(ADMIN_URL, json=ANA).status_code == 201
    other = auth_client.post(ADMIN_URL, json=_member(name="Bruno Outro")).json()

    again = auth_client.post(ADMIN_URL, json=_member(name="ana exemplo"))
    renamed = auth_client.put(f"{ADMIN_URL}/{other['id']}", json=ANA)

    for response in (again, renamed):
        assert response.status_code == status.HTTP_409_CONFLICT
        assert response.json()["detail"]["code"] == "member_exists"
    # The same person may be in the two groups.
    both = auth_client.post(ADMIN_URL, json=_member(section="organizing"))
    assert both.status_code == status.HTTP_201_CREATED


def test_the_list_has_a_limit(auth_client, db_session, monkeypatch):
    monkeypatch.setattr(committee, "MAX_MEMBERS", 1)
    _editor(auth_client, db_session)
    assert auth_client.post(ADMIN_URL, json=ANA).status_code == 201

    response = auth_client.post(ADMIN_URL, json=_member(name="Bruno Outro"))

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "committee_full"


@pytest.mark.parametrize(
    "body",
    [
        _member(name=""),
        _member(name="   "),
        _member(name="a" * 121),
        _member(affiliation=""),
        _member(affiliation="a" * 161),
        _member(role="a" * 81),
        _member(section="other"),
        _member(name="Ana\x00"),
        _member(name=12),
        {**ANA, "extra": 1},
        {"name": "Ana Exemplo"},
    ],
)
def test_a_wrong_person_is_a_422_and_changes_nothing(auth_client, db_session, body):
    _editor(auth_client, db_session)

    response = auth_client.post(ADMIN_URL, json=body)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert auth_client.get(URL).json() == []


def test_a_person_that_is_not_there_is_a_404(auth_client, db_session):
    _editor(auth_client, db_session)

    for response in (
        auth_client.put(f"{ADMIN_URL}/999", json=ANA),
        auth_client.delete(f"{ADMIN_URL}/999"),
    ):
        assert response.status_code == status.HTTP_404_NOT_FOUND
        assert response.json()["detail"]["code"] == "member_not_found"


def test_without_a_session_or_the_permission_nothing_is_allowed(
    auth_client, db_session
):
    assert auth_client.get(ADMIN_URL).status_code == status.HTTP_401_UNAUTHORIZED
    make_staff(db_session, "tesouraria@example.com", Department.TESOUREIRO)
    make_staff(db_session, "mesa@example.com", Department.MESA)

    site_login(auth_client, "mesa@example.com")  # not through the admin entry
    assert auth_client.post(ADMIN_URL, json=ANA).status_code == 401

    login(auth_client, "tesouraria@example.com")
    for response in (
        auth_client.get(ADMIN_URL),
        auth_client.post(ADMIN_URL, json=ANA),
        auth_client.put(f"{ADMIN_URL}/1", json=ANA),
        auth_client.delete(f"{ADMIN_URL}/1"),
    ):
        assert response.status_code == status.HTTP_403_FORBIDDEN
    assert auth_client.get(URL).json() == []


def test_a_write_from_another_site_is_refused(auth_client, db_session):
    _editor(auth_client, db_session)

    response = auth_client.post(
        ADMIN_URL, json=ANA, headers={"Origin": "https://evil.example"}
    )

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert auth_client.get(URL).json() == []
