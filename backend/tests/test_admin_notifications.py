"""The emails that say someone was given, or lost, access to the admin area."""

from fastapi import status
from sqlalchemy import select

from app.core.email.models import EmailOutbox
from app.domains.admin import notifications
from app.domains.admin.models import StaffAccess
from app.domains.admin.permissions import Department
from tests.admin_helpers import confirm_password, give, login, make_staff, make_user

ACCESS_URL = "/api/admin/access"


def _outbox(db_session) -> list[EmailOutbox]:
    db_session.expire_all()
    return list(db_session.scalars(select(EmailOutbox).order_by(EmailOutbox.id)))


def _by_address(db_session) -> dict[str, EmailOutbox]:
    return {row.to_email: row for row in _outbox(db_session)}


def _setup(auth_client, db_session):
    boss = make_staff(
        db_session, "chefe@example.com", Department.TECH, name="João Chefe"
    )
    make_staff(db_session, "pres@example.com", Department.PRESIDENTE, name="Rita Pres")
    make_staff(
        db_session, "mesa-antiga@example.com", Department.MESA, name="Mário Mesa"
    )
    login(auth_client, "chefe@example.com")
    confirm_password(auth_client)
    return boss


def test_a_grant_emails_the_person_and_every_full_access_holder(
    auth_client, db_session
):
    _setup(auth_client, db_session)
    person = make_user(db_session, "maria@example.com", name="Maria Silva")

    response = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert response.status_code == status.HTTP_201_CREATED
    sent = _by_address(db_session)
    assert set(sent) == {
        "maria@example.com",
        "chefe@example.com",  # the one who did it hears about it too
        "pres@example.com",
    }
    # Someone with only a non-full department is not told about others' changes.
    assert "mesa-antiga@example.com" not in sent


def test_the_person_and_the_others_get_different_sentences(auth_client, db_session):
    _setup(auth_client, db_session)
    person = make_user(db_session, "maria@example.com", name="Maria Silva")

    auth_client.post(ACCESS_URL, json={"user_id": person.id, "department": "mesa"})

    sent = _by_address(db_session)
    to_person = sent["maria@example.com"].text_body
    to_boss = sent["pres@example.com"].text_body
    assert "Recebeste acesso" in to_person
    assert "«Mesa do evento»" in to_person
    assert "Maria Silva recebeu acesso" in to_boss
    assert "João Chefe" in to_boss  # who did it
    assert sent["maria@example.com"].subject == "Acesso ao painel do ENEI alterado"


def test_the_emails_never_carry_other_peoples_addresses(auth_client, db_session):
    _setup(auth_client, db_session)
    person = make_user(db_session, "maria@example.com", name="Maria Silva")

    auth_client.post(ACCESS_URL, json={"user_id": person.id, "department": "mesa"})

    for row in _outbox(db_session):
        for other in ("maria@example.com", "chefe@example.com", "pres@example.com"):
            if other != row.to_email:
                assert other not in row.html_body
                assert other not in (row.text_body or "")


def test_a_revoke_emails_the_person_who_lost_access_and_the_holders(
    auth_client, db_session
):
    _setup(auth_client, db_session)
    mesa = db_session.scalar(
        select(StaffAccess).where(StaffAccess.department == Department.MESA)
    )

    response = auth_client.post(
        f"{ACCESS_URL}/{mesa.id}/revoke", json={"reason": "saiu da equipa"}
    )

    assert response.status_code == status.HTTP_200_OK
    sent = _by_address(db_session)
    assert set(sent) == {
        "mesa-antiga@example.com",
        "chefe@example.com",
        "pres@example.com",
    }
    assert "foi retirado" in sent["mesa-antiga@example.com"].text_body
    assert "Mário Mesa deixou de ter acesso" in sent["pres@example.com"].text_body
    # The reason stays in the audit log, not in an email.
    assert all(
        "saiu da equipa" not in (row.text_body or "") for row in _outbox(db_session)
    )


def test_a_person_holding_both_full_departments_gets_one_email(auth_client, db_session):
    boss = make_staff(
        db_session,
        "dupla@example.com",
        Department.PRESIDENTE,
        Department.TECH,
        name="Dupla Chefe",
    )
    login(auth_client, "dupla@example.com")
    confirm_password(auth_client)
    person = make_user(db_session, "maria@example.com", name="Maria Silva")

    auth_client.post(ACCESS_URL, json={"user_id": person.id, "department": "mesa"})

    addresses = [row.to_email for row in _outbox(db_session)]
    assert sorted(addresses) == ["dupla@example.com", "maria@example.com"]
    assert boss.id  # the actor was both President and Tech and still counted once


def test_a_refused_change_sends_nothing(auth_client, db_session):
    _setup(auth_client, db_session)
    person = make_user(db_session, "maria@example.com", verified=False)

    response = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert _outbox(db_session) == []


def test_if_the_emails_cannot_be_queued_the_change_still_stands(
    auth_client, db_session, monkeypatch
):
    _setup(auth_client, db_session)
    person = make_user(db_session, "maria@example.com")

    def broken(*args, **kwargs):
        raise RuntimeError("the outbox is down")

    monkeypatch.setattr(notifications, "enqueue_email", broken)

    response = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert response.status_code == status.HTTP_201_CREATED
    rows = db_session.scalars(
        select(StaffAccess).where(StaffAccess.user_id == person.id)
    ).all()
    assert [r.department for r in rows] == [Department.MESA]


def test_the_same_notice_is_not_queued_twice(db_session):
    boss = make_staff(db_session, "chefe@example.com", Department.TECH, name="Chefe")
    person = make_user(db_session, "maria@example.com", name="Maria")
    (access,) = give(db_session, person, Department.MESA)

    for _ in range(2):
        notifications.notify_access_change(
            db_session,
            kind="grant",
            access=access,
            subject=person,
            actor_name=boss.name,
        )

    assert len(_outbox(db_session)) == 2  # the person and the boss, once each


def test_names_are_escaped_in_the_html(db_session):
    boss = make_staff(
        db_session,
        "chefe@example.com",
        Department.TECH,
        name="<script>x</script> Chefe",
    )
    person = make_user(db_session, "maria@example.com", name="Maria <b>Silva</b>")
    (access,) = give(db_session, person, Department.MESA)

    notifications.notify_access_change(
        db_session, kind="grant", access=access, subject=person, actor_name=boss.name
    )

    for row in _outbox(db_session):
        assert "<script>" not in row.html_body
        assert "&lt;script&gt;" in row.html_body
        assert "<b>Silva</b>" not in row.html_body


def test_an_inactive_full_holder_is_not_emailed(db_session):
    boss = make_staff(db_session, "chefe@example.com", Department.TECH, name="Chefe")
    gone = make_staff(db_session, "inativo@example.com", Department.PRESIDENTE)
    gone.is_active = False
    db_session.commit()
    person = make_user(db_session, "maria@example.com", name="Maria")
    (access,) = give(db_session, person, Department.MESA)

    notifications.notify_access_change(
        db_session, kind="grant", access=access, subject=person, actor_name=boss.name
    )

    assert "inativo@example.com" not in _by_address(db_session)


def test_an_unknown_kind_is_refused(db_session):
    person = make_user(db_session, "maria@example.com")
    (access,) = give(db_session, person, Department.MESA)

    try:
        notifications.notify_access_change(
            db_session, kind="delete", access=access, subject=person, actor_name="x"
        )
    except ValueError:
        return
    raise AssertionError("an unknown kind must be refused")
