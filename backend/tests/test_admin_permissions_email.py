"""The email that tells President and Tech that the permissions were changed."""

from html import unescape

import pytest
from sqlalchemy import select

from app.core.email.models import EmailOutbox
from app.domains.admin import notifications, permission_levels
from app.domains.admin.models import DepartmentPermission
from app.domains.admin.permission_levels import Change
from app.domains.admin.permissions import EDITABLE, Department
from tests.admin_helpers import (
    confirm_password,
    login,
    make_staff,
    make_user,
)

URL = "/api/admin/permissions"
SUBJECT = "Permissões do painel do ENEI alteradas"


def change(department: str, item: str, was: int, level: int) -> dict:
    return {"department": department, "item": item, "was": was, "level": level}


def _outbox(db_session) -> list[EmailOutbox]:
    db_session.expire_all()
    return list(db_session.scalars(select(EmailOutbox).order_by(EmailOutbox.id)))


def _rows(db_session) -> list[DepartmentPermission]:
    db_session.expire_all()
    return list(db_session.scalars(select(DepartmentPermission)))


def _setup(auth_client, db_session):
    boss = make_staff(
        db_session, "chefe@example.com", Department.TECH, name="João Chefe"
    )
    make_staff(db_session, "pres@example.com", Department.PRESIDENTE, name="Rita Pres")
    make_staff(db_session, "mesa@example.com", Department.MESA)
    make_staff(db_session, "comercial@example.com", Department.COMERCIAL)
    login(auth_client, "chefe@example.com")
    confirm_password(auth_client)
    return boss


def test_saving_emails_president_and_tech_and_nobody_else(auth_client, db_session):
    _setup(auth_client, db_session)
    # Holds both: one email. The other two do not count: revoked and inactive.
    make_staff(db_session, "dois@example.com", Department.TECH, Department.PRESIDENTE)
    gone = make_staff(db_session, "inativo@example.com", Department.TECH)
    gone.is_active = False
    make_user(db_session, "ninguem@example.com")
    db_session.commit()
    former = make_staff(db_session, "antigo@example.com", Department.PRESIDENTE)
    access = next(
        row
        for row in db_session.scalars(select(notifications.StaffAccess))
        if row.user_id == former.id
    )
    access.revoked_at = access.granted_at
    db_session.commit()

    response = auth_client.put(
        URL, json={"changes": [change("comercial", "people", 0, 1)]}
    )

    assert response.status_code == 200, response.text
    sent = _outbox(db_session)
    assert sorted(row.to_email for row in sent) == [
        "chefe@example.com",  # who saved too
        "dois@example.com",
        "pres@example.com",
    ]
    assert {row.subject for row in sent} == {SUBJECT}


def test_it_says_what_changed_in_each_department_and_who(auth_client, db_session):
    _setup(auth_client, db_session)

    auth_client.put(
        URL,
        json={
            "changes": [
                change("mesa", "students", 1, 0),
                change("comercial", "codes", 2, 1),
                change("comercial", "people", 0, 2),
                change("comercial", "seats", 1, 1),  # as it was: not said
            ]
        },
    )

    row = next(r for r in _outbox(db_session) if r.to_email == "pres@example.com")
    text = row.text_body
    assert "Olá Rita." in text
    assert (
        "Comercial\n"
        "- Pessoas e contactos: sem acesso → ver e alterar\n"
        "- Códigos de desconto: ver e alterar → ver\n"
        "\n"
        "Mesa do evento\n"
        "- Comprovativos de matrícula: aprovar → sem acesso"
    ) in text
    assert "Lugares" not in text
    assert "feita por João Chefe" in text
    assert "/admin/acessos" in text
    html = unescape(row.html_body)
    for part in (
        "Comercial</strong><br />Pessoas e contactos: sem acesso → ver e alterar",
        "Mesa do evento</strong><br />Comprovativos de matrícula: aprovar",
        "João Chefe",
        "/admin/acessos",
    ):
        assert part in html


def test_names_are_escaped_in_the_html(auth_client, db_session):
    make_staff(db_session, "chefe@example.com", Department.TECH, name="<b>Zé</b> Chefe")
    login(auth_client, "chefe@example.com")
    confirm_password(auth_client)

    auth_client.put(URL, json={"changes": [change("mesa", "students", 1, 0)]})

    (row,) = _outbox(db_session)
    assert "<b>Zé</b>" not in row.html_body
    assert "&lt;b&gt;" in row.html_body


@pytest.mark.parametrize(
    "changes,status",
    [
        ([change("comercial", "people", 0, 0)], 200),  # nothing is different
        ([change("comercial", "people", 2, 1)], 409),  # the screen was out of date
        (
            [
                change("comercial", "people", 0, 1),
                change("tech", "people", 2, 0),
            ],
            422,
        ),
    ],
)
def test_without_a_change_there_is_no_email(auth_client, db_session, changes, status):
    _setup(auth_client, db_session)

    response = auth_client.put(URL, json={"changes": changes})

    assert response.status_code == status
    assert _outbox(db_session) == []


def test_the_emails_are_saved_with_the_change_or_not_at_all(db_session):
    """The same transaction: what rolls back the change takes the emails with it."""
    boss = make_staff(db_session, "chefe@example.com", Department.TECH)

    permission_levels.change_levels(
        db_session,
        actor=boss,
        changes=[Change(Department.COMERCIAL, "people", 0, 1)],
    )
    db_session.rollback()

    assert _rows(db_session) == []
    assert _outbox(db_session) == []


def test_if_an_email_cannot_be_queued_nothing_is_saved(db_session, monkeypatch):
    boss = make_staff(db_session, "chefe@example.com", Department.TECH)
    make_staff(db_session, "pres@example.com", Department.PRESIDENTE)
    real_enqueue = notifications.enqueue_email
    calls = []

    def fails_on_the_second(*args, **kwargs):
        calls.append(1)
        if len(calls) == 2:
            raise RuntimeError("the outbox is down")
        return real_enqueue(*args, **kwargs)

    monkeypatch.setattr(notifications, "enqueue_email", fails_on_the_second)

    with pytest.raises(RuntimeError):
        permission_levels.change_levels(
            db_session,
            actor=boss,
            changes=[Change(Department.COMERCIAL, "people", 0, 1)],
        )
    db_session.rollback()

    assert _rows(db_session) == []
    assert _outbox(db_session) == []


def test_every_editable_line_has_a_name():
    assert set(notifications.LINE_NAMES) == set(EDITABLE)
    for item, (_, boxes) in notifications.LINE_NAMES.items():
        assert len(boxes) == len(EDITABLE[item]), item
