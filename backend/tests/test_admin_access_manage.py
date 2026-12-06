"""Giving and taking access: the routes, the safeguards and the audit trail."""

import threading
import time

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.domains.admin import access as access_service
from app.domains.admin.access import AccessError
from app.domains.admin.audit import AuditAction, cli_actor_label, record
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Department
from tests.admin_helpers import (
    active_rows,
    another_client,
    confirm_password,
    give,
    login,
    make_staff,
    make_user,
)

ACCESS_URL = "/api/admin/access"
SEARCH_URL = "/api/admin/access/search"
AUDIT_URL = "/api/admin/audit"


def revoke_url(access_id: int) -> str:
    return f"{ACCESS_URL}/{access_id}/revoke"


def _audit(db_session, action: str | None = None) -> list[AdminAuditLog]:
    db_session.expire_all()
    statement = select(AdminAuditLog).order_by(AdminAuditLog.id)
    if action:
        statement = statement.where(AdminAuditLog.action == action)
    else:
        # Entering the panel is logged too (``session.*``); these tests are about
        # what was changed.
        statement = statement.where(~AdminAuditLog.action.like("session.%"))
    return list(db_session.scalars(statement))


def _as(client, db_session, email, *departments, name="Chefe Teste"):
    user = make_staff(db_session, email, *departments, name=name)
    login(client, email)
    confirm_password(client)
    return user


# --- giving access -----------------------------------------------------------------


def test_a_full_access_holder_gives_a_department(auth_client, db_session):
    boss = _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "mesa@example.com", name="Maria da Mesa")

    response = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert response.status_code == status.HTTP_201_CREATED
    body = response.json()
    assert body["department"] == "mesa"
    assert body["user"] == {
        "id": person.id,
        "name": "Maria da Mesa",
        "email": "mesa@example.com",
    }
    assert body["granted_by_user_id"] == boss.id
    assert body["revoked_at"] is None
    assert [r.department for r in active_rows(db_session, person)] == [Department.MESA]


def test_the_new_holder_gets_into_the_panel_at_once(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.PRESIDENTE)
    person = make_user(db_session, "mesa@example.com")
    auth_client.post(ACCESS_URL, json={"user_id": person.id, "department": "mesa"})

    with another_client() as other:
        login(other, "mesa@example.com")
        response = other.get("/api/admin/me")

    assert response.status_code == status.HTTP_200_OK
    assert response.json()["departments"] == ["mesa"]


def test_giving_access_is_recorded_without_personal_data(auth_client, db_session):
    boss = _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "mesa@example.com")

    auth_client.post(ACCESS_URL, json={"user_id": person.id, "department": "mesa"})

    (entry,) = _audit(db_session, "access.grant")
    assert entry.actor_user_id == boss.id
    assert (entry.target_type, entry.target_id) == ("user", str(person.id))
    assert entry.detail["department"] == "mesa"
    assert "@" not in str(entry.detail)


@pytest.mark.parametrize(
    "department",
    [
        Department.MESA,
        Department.TESOUREIRO,
        Department.COMERCIAL,
        Department.MARKETING,
    ],
)
def test_only_the_full_access_departments_can_give_access(
    auth_client, db_session, department
):
    _as(auth_client, db_session, "chefe@example.com", department)
    person = make_user(db_session, "alvo@example.com")

    response = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert active_rows(db_session, person) == []
    assert _audit(db_session) == []


def test_giving_access_needs_a_session(auth_client, db_session):
    person = make_user(db_session, "alvo@example.com")

    response = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert response.status_code == status.HTTP_401_UNAUTHORIZED


def test_nobody_gives_themselves_access(auth_client, db_session):
    boss = _as(auth_client, db_session, "chefe@example.com", Department.TECH)

    response = auth_client.post(
        ACCESS_URL, json={"user_id": boss.id, "department": "presidente"}
    )

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "own_access"
    assert [r.department for r in active_rows(db_session, boss)] == [Department.TECH]


@pytest.mark.parametrize(
    ("kwargs", "code", "http"),
    [
        ({"verified": False}, "user_not_eligible", 422),
        ({"active": False}, "user_not_eligible", 422),
    ],
)
def test_only_a_verified_and_active_account_receives_access(
    auth_client, db_session, kwargs, code, http
):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "alvo@example.com", **kwargs)

    response = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert response.status_code == http
    assert response.json()["detail"]["code"] == code
    assert active_rows(db_session, person) == []


def test_an_unknown_account_is_a_404(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)

    response = auth_client.post(
        ACCESS_URL, json={"user_id": 999999, "department": "mesa"}
    )

    assert response.status_code == status.HTTP_404_NOT_FOUND
    assert response.json()["detail"]["code"] == "user_not_found"


def test_the_same_department_twice_is_refused_and_leaves_no_trace(
    auth_client, db_session
):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "alvo@example.com")
    first = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )
    assert first.status_code == status.HTTP_201_CREATED

    second = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert second.status_code == status.HTTP_409_CONFLICT
    assert second.json()["detail"]["code"] == "already_has_access"
    assert len(active_rows(db_session, person)) == 1
    assert len(_audit(db_session, "access.grant")) == 1


def test_a_person_can_hold_several_departments(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "alvo@example.com")

    for department in ("mesa", "tesoureiro"):
        response = auth_client.post(
            ACCESS_URL, json={"user_id": person.id, "department": department}
        )
        assert response.status_code == status.HTTP_201_CREATED

    assert {r.department for r in active_rows(db_session, person)} == {
        Department.MESA,
        Department.TESOUREIRO,
    }


def test_a_revoked_department_can_be_given_again(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "alvo@example.com")
    first = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    ).json()
    auth_client.post(revoke_url(first["id"]), json={"reason": "saiu da equipa"})

    again = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    )

    assert again.status_code == status.HTTP_201_CREATED
    assert again.json()["id"] != first["id"]


@pytest.mark.parametrize(
    "payload",
    [
        {"user_id": 1, "department": "chefe"},
        {"user_id": 1, "department": "MESA"},
        {"user_id": 0, "department": "mesa"},
        {"user_id": -3, "department": "mesa"},
        {"department": "mesa"},
        {"user_id": 1},
        {"user_id": 1, "department": "mesa", "granted_by": 1},
        {"user_id": "um", "department": "mesa"},
    ],
)
def test_a_badly_formed_grant_is_refused(auth_client, db_session, payload):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)

    response = auth_client.post(ACCESS_URL, json=payload)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


# --- taking access away ------------------------------------------------------------


def test_revoking_takes_the_access_away_at_once(auth_client, db_session):
    boss = _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "alvo@example.com")
    (row,) = give(db_session, person, Department.MESA)

    with another_client() as other:
        login(other, "alvo@example.com")
        assert other.get("/api/admin/me").status_code == status.HTTP_200_OK

        response = auth_client.post(
            revoke_url(row.id), json={"reason": "já não faz parte da mesa"}
        )

        assert response.status_code == status.HTTP_200_OK
        body = response.json()
        assert body["revoked_at"] is not None
        assert body["revoke_reason"] == "já não faz parte da mesa"
        assert body["revoked_by_user_id"] == boss.id
        # The same cookie, the very next call.
        assert other.get("/api/admin/me").status_code == status.HTTP_403_FORBIDDEN


def test_revoking_is_recorded_with_the_reason(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "alvo@example.com")
    (row,) = give(db_session, person, Department.MESA)

    auth_client.post(revoke_url(row.id), json={"reason": "saiu"})

    (entry,) = _audit(db_session, "access.revoke")
    assert entry.target_id == str(person.id)
    assert entry.detail == {"department": "mesa", "access_id": row.id, "reason": "saiu"}


def test_a_revoke_needs_a_reason(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "alvo@example.com")
    (row,) = give(db_session, person, Department.MESA)

    for payload in ({}, {"reason": ""}, {"reason": "   "}, {"reason": "x" * 201}):
        response = auth_client.post(revoke_url(row.id), json=payload)
        assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, payload

    assert len(active_rows(db_session, person)) == 1


@pytest.mark.parametrize(
    "reason",
    ["foi a ana@example.com que pediu", "ligou o 912345678", "NIF 123456789"],
)
def test_a_reason_with_personal_data_is_refused(auth_client, db_session, reason):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "alvo@example.com")
    (row,) = give(db_session, person, Department.MESA)

    response = auth_client.post(revoke_url(row.id), json={"reason": reason})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == "reason_invalid"
    assert len(active_rows(db_session, person)) == 1
    assert _audit(db_session, "access.revoke") == []


def test_nobody_revokes_their_own_access(auth_client, db_session):
    boss = _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    other = make_staff(db_session, "outro@example.com", Department.PRESIDENTE)
    (mine,) = active_rows(db_session, boss)

    response = auth_client.post(revoke_url(mine.id), json={"reason": "quero sair"})

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "own_access"
    assert len(active_rows(db_session, boss)) == 1
    assert len(active_rows(db_session, other)) == 1


def test_a_non_full_holder_cannot_revoke(auth_client, db_session):
    _as(auth_client, db_session, "mesa@example.com", Department.MESA)
    victim = make_staff(db_session, "tesoureiro@example.com", Department.TESOUREIRO)
    (row,) = active_rows(db_session, victim)

    response = auth_client.post(revoke_url(row.id), json={"reason": "porque sim"})

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert len(active_rows(db_session, victim)) == 1


def test_revoking_twice_is_a_conflict_and_an_unknown_id_is_a_404(
    auth_client, db_session
):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "alvo@example.com")
    (row,) = give(db_session, person, Department.MESA)
    assert auth_client.post(revoke_url(row.id), json={"reason": "a"}).status_code == 200

    again = auth_client.post(revoke_url(row.id), json={"reason": "b"})
    unknown = auth_client.post(revoke_url(999999), json={"reason": "c"})

    assert again.status_code == status.HTTP_409_CONFLICT
    assert again.json()["detail"]["code"] == "already_revoked"
    assert unknown.status_code == status.HTTP_404_NOT_FOUND
    assert len(_audit(db_session, "access.revoke")) == 1


def test_one_full_holder_can_revoke_another(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    other = make_staff(db_session, "outro@example.com", Department.PRESIDENTE)
    (row,) = active_rows(db_session, other)

    response = auth_client.post(revoke_url(row.id), json={"reason": "mudou de funções"})

    assert response.status_code == status.HTTP_200_OK
    assert active_rows(db_session, other) == []


# --- the last full-access holder (the command line is the one who can try) ---------


def test_the_command_line_cannot_remove_the_last_full_access_holder(db_session):
    sole = make_staff(db_session, "unico@example.com", Department.TECH)
    (row,) = active_rows(db_session, sole)

    with pytest.raises(AccessError) as caught:
        access_service.revoke(
            db_session, actor=cli_actor_label(), access_id=row.id, reason="teste"
        )
    db_session.rollback()

    assert caught.value.code == "last_full_access"
    assert len(active_rows(db_session, sole)) == 1


def test_a_person_with_both_full_departments_is_still_a_holder(db_session):
    sole = make_staff(
        db_session, "dupla@example.com", Department.PRESIDENTE, Department.TECH
    )
    president, tech = sorted(active_rows(db_session, sole), key=lambda r: r.id)

    access_service.revoke(
        db_session, actor=cli_actor_label(), access_id=president.id, reason="um"
    )
    db_session.commit()
    assert [r.department for r in active_rows(db_session, sole)] == [Department.TECH]

    with pytest.raises(AccessError) as caught:
        access_service.revoke(
            db_session, actor=cli_actor_label(), access_id=tech.id, reason="dois"
        )
    db_session.rollback()
    assert caught.value.code == "last_full_access"


def test_a_non_full_department_can_be_revoked_when_nobody_else_holds_full(db_session):
    sole = make_staff(db_session, "unico@example.com", Department.TECH)
    mesa = make_staff(db_session, "mesa@example.com", Department.MESA)
    (row,) = active_rows(db_session, mesa)

    access_service.revoke(
        db_session, actor=cli_actor_label(), access_id=row.id, reason="saiu"
    )
    db_session.commit()

    assert active_rows(db_session, mesa) == []
    assert len(active_rows(db_session, sole)) == 1


def test_an_actor_who_lost_their_access_cannot_change_anyone_else(db_session):
    """The request passed the permission check, then the actor was revoked: the change
    is refused when it runs (this is what the concurrent case below relies on)."""
    actor = make_staff(db_session, "saiu@example.com", Department.TECH)
    make_staff(db_session, "fica@example.com", Department.PRESIDENTE)
    target = make_user(db_session, "alvo@example.com")
    (mine,) = active_rows(db_session, actor)
    mine.revoked_at = mine.granted_at
    db_session.commit()

    with pytest.raises(AccessError) as caught:
        access_service.grant(
            db_session, actor=actor, user_id=target.id, department=Department.MESA
        )
    db_session.rollback()

    assert caught.value.code == "permission_lost"
    assert active_rows(db_session, target) == []


def test_two_holders_revoking_each_other_at_once_leave_one(db_session, test_engine):
    """The race the lock exists for: A revokes B while B revokes A. Without the lock
    both pass and the panel is left with nobody. Needs a real Postgres."""
    if db_session.get_bind().dialect.name != "postgresql":
        pytest.skip("row locks need Postgres")
    a = make_staff(db_session, "a@example.com", Department.TECH)
    b = make_staff(db_session, "b@example.com", Department.PRESIDENTE)
    (row_a,) = active_rows(db_session, a)
    (row_b,) = active_rows(db_session, b)
    a_id, b_id = a.id, b.id
    results: dict[str, object] = {}
    first_holds_the_lock = threading.Event()
    let_the_first_commit = threading.Event()

    def first():
        with Session(bind=test_engine) as db:
            actor = db.get(type(a), a_id)
            access_service.revoke(db, actor=actor, access_id=row_b.id, reason="um")
            first_holds_the_lock.set()
            let_the_first_commit.wait(5)
            db.commit()
            results["first"] = "ok"

    def second():
        first_holds_the_lock.wait(5)
        with Session(bind=test_engine) as db:
            actor = db.get(type(b), b_id)
            try:
                access_service.revoke(
                    db, actor=actor, access_id=row_a.id, reason="dois"
                )
                db.commit()
                results["second"] = "ok"
            except AccessError as error:
                db.rollback()
                results["second"] = error.code

    threads = [threading.Thread(target=first), threading.Thread(target=second)]
    for thread in threads:
        thread.start()
    first_holds_the_lock.wait(5)
    time.sleep(0.4)  # the second one is now waiting on the lock
    let_the_first_commit.set()
    for thread in threads:
        thread.join(10)

    assert results["first"] == "ok"
    assert results["second"] in {"permission_lost", "last_full_access"}
    assert len(active_rows(db_session, a)) == 1
    assert active_rows(db_session, b) == []


# --- the list and the search -------------------------------------------------------


def test_the_list_shows_the_active_access(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH, name="Chefe")
    ex = make_user(db_session, "ex@example.com", name="Ex Membro")
    (gone,) = give(db_session, ex, Department.MESA)
    auth_client.post(revoke_url(gone.id), json={"reason": "saiu"})
    stays = make_staff(
        db_session, "fica@example.com", Department.COMERCIAL, name="Fica"
    )

    active = auth_client.get(ACCESS_URL).json()
    everything = auth_client.get(ACCESS_URL, params={"include_revoked": "true"}).json()

    assert {(r["user"]["name"], r["department"]) for r in active} == {
        ("Chefe", "tech"),
        ("Fica", "comercial"),
    }
    assert {r["user"]["name"] for r in everything} == {"Chefe", "Ex Membro", "Fica"}
    assert stays.id in {r["user"]["id"] for r in active}


def test_only_full_access_sees_the_list(auth_client, db_session):
    _as(auth_client, db_session, "mesa@example.com", Department.MESA)

    assert auth_client.get(ACCESS_URL).status_code == status.HTTP_403_FORBIDDEN


def test_the_search_finds_verified_active_accounts_by_name_or_email(
    auth_client, db_session
):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    make_user(db_session, "joana.silva@example.com", name="Joana Silva")
    make_user(db_session, "rui@example.com", name="Rui Joaquim")
    make_user(
        db_session, "naoverificada@example.com", name="Joana Falsa", verified=False
    )
    make_user(db_session, "inativa@example.com", name="Joana Inativa", active=False)

    by_name = auth_client.post(SEARCH_URL, json={"q": "JOAN"}).json()
    by_email = auth_client.post(SEARCH_URL, json={"q": "rui@exam"}).json()

    assert {c["name"] for c in by_name} == {"Joana Silva"}
    assert {c["name"] for c in by_email} == {"Rui Joaquim"}
    assert set(by_name[0]) == {"id", "name", "email", "departments"}


def test_the_search_shows_the_departments_already_held(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    make_staff(
        db_session,
        "cx@example.com",
        Department.MESA,
        Department.MARKETING,
        name="Carla X",
    )

    (found,) = auth_client.post(SEARCH_URL, json={"q": "carla"}).json()

    assert found["departments"] == ["marketing", "mesa"]


def test_the_search_works_from_the_first_character(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    make_user(db_session, "joana@example.com", name="Joana Silva")

    response = auth_client.post(SEARCH_URL, json={"q": "j"})

    assert response.status_code == status.HTTP_200_OK
    assert [found["name"] for found in response.json()] == ["Joana Silva"]


@pytest.mark.parametrize("q", ["", "   "])
def test_an_empty_search_is_refused(auth_client, db_session, q):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)

    response = auth_client.post(SEARCH_URL, json={"q": q})

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


@pytest.mark.parametrize("q", ["%%%", "___", "\\\\\\", "a%b"])
def test_wildcards_in_the_search_are_text_not_patterns(auth_client, db_session, q):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    make_user(db_session, "alguem@example.com", name="Alguém Qualquer")

    assert auth_client.post(SEARCH_URL, json={"q": q}).json() == []


def test_the_search_returns_at_most_ten(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    for index in range(14):
        make_user(db_session, f"pessoa{index}@example.com", name=f"Pessoa {index:02d}")

    found = auth_client.post(SEARCH_URL, json={"q": "pessoa"}).json()

    assert len(found) == 10


def test_the_search_is_only_for_full_access_and_never_a_get(auth_client, db_session):
    _as(auth_client, db_session, "mesa@example.com", Department.MESA)

    denied = auth_client.post(SEARCH_URL, json={"q": "joana"})
    wrong_verb = auth_client.get(SEARCH_URL, params={"q": "joana"})

    assert denied.status_code == status.HTTP_403_FORBIDDEN
    assert wrong_verb.status_code in {404, 405, 422}


# --- the audit log route -----------------------------------------------------------


def test_the_audit_log_lists_newest_first_with_pages(auth_client, db_session):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    for index in range(5):
        person = make_user(db_session, f"p{index}@example.com")
        auth_client.post(ACCESS_URL, json={"user_id": person.id, "department": "mesa"})

    only = {"action": "access.grant"}
    first = auth_client.get(AUDIT_URL, params={"limit": 2, **only}).json()
    second = auth_client.get(
        AUDIT_URL, params={"limit": 2, "before_id": first["next_before_id"], **only}
    ).json()
    last = auth_client.get(
        AUDIT_URL,
        params={"limit": 10, "before_id": second["next_before_id"], **only},
    ).json()

    ids = [e["id"] for page in (first, second, last) for e in page["items"]]
    assert ids == sorted(ids, reverse=True)
    assert len(ids) == len(set(ids)) == 5
    assert len(first["items"]) == len(second["items"]) == 2
    assert last["next_before_id"] is None


def test_the_audit_log_can_be_filtered(auth_client, db_session):
    boss = _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    person = make_user(db_session, "p@example.com")
    row = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    ).json()
    auth_client.post(revoke_url(row["id"]), json={"reason": "saiu"})

    grants = auth_client.get(AUDIT_URL, params={"action": "access.grant"}).json()
    revokes = auth_client.get(AUDIT_URL, params={"action": "access.revoke"}).json()
    mine = auth_client.get(AUDIT_URL, params={"actor_user_id": boss.id}).json()
    nobody = auth_client.get(AUDIT_URL, params={"actor_user_id": boss.id + 999}).json()
    target = auth_client.get(
        AUDIT_URL, params={"target_type": "user", "target_id": str(person.id)}
    ).json()

    assert [e["action"] for e in grants["items"]] == ["access.grant"]
    assert [e["action"] for e in revokes["items"]] == ["access.revoke"]
    # the grant, the revoke and entering the panel
    assert len(mine["items"]) == 3
    assert nobody["items"] == []
    assert len(target["items"]) == 2
    assert grants["items"][0]["detail"]["department"] == "mesa"


def test_the_audit_filters_offer_every_action_and_person_in_the_log(
    auth_client, db_session
):
    boss = _as(
        auth_client, db_session, "chefe@example.com", Department.TECH, name="Rita Chefe"
    )
    person = make_user(db_session, "p@example.com", name="Maria Silva")
    row = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    ).json()
    auth_client.post(revoke_url(row["id"]), json={"reason": "saiu"})
    # Somebody older than anything a first page would show, and a command-line entry
    # (which has an action but no account).
    old = make_user(db_session, "velho@example.com", name="Ana Antiga")
    record(db_session, AuditAction.SESSION_LOGIN, actor=old, target_type="session")
    record(
        db_session,
        AuditAction.ACCESS_GRANT,
        actor=cli_actor_label(),
        target_type="user",
        target_id=person.id,
        detail={"department": "tech"},
    )
    db_session.commit()

    body = auth_client.get(f"{AUDIT_URL}/filters").json()

    assert body["actions"] == sorted({"access.grant", "access.revoke", "session.login"})
    # Sorted by name; the command line is not a person.
    assert body["actors"] == [
        {"id": old.id, "name": "Ana Antiga"},
        {"id": boss.id, "name": "Rita Chefe"},
    ]
    # Ids and names only: no email, no label, nothing else.
    assert set(body) == {"actions", "actors"}
    assert all(set(actor) == {"id", "name"} for actor in body["actors"])
    assert "@" not in str(body)


def test_the_audit_filters_follow_the_same_permission_as_the_log(
    auth_client, db_session
):
    _as(auth_client, db_session, "tes@example.com", Department.TESOUREIRO)

    response = auth_client.get(f"{AUDIT_URL}/filters")

    assert response.status_code == status.HTTP_403_FORBIDDEN


@pytest.mark.parametrize("params", [{"limit": 0}, {"limit": 101}, {"before_id": 0}])
def test_the_audit_log_refuses_odd_paging(auth_client, db_session, params):
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)

    response = auth_client.get(AUDIT_URL, params=params)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT


def test_only_full_access_reads_the_audit_log(auth_client, db_session):
    _as(auth_client, db_session, "tes@example.com", Department.TESOUREIRO)

    assert auth_client.get(AUDIT_URL).status_code == status.HTTP_403_FORBIDDEN


# --- names for the screens ---------------------------------------------------------


def test_the_list_says_who_gave_and_who_took_away(auth_client, db_session):
    boss = _as(
        auth_client, db_session, "chefe@example.com", Department.TECH, name="Rita Chefe"
    )
    person = make_user(db_session, "maria@example.com", name="Maria Silva")
    created = auth_client.post(
        ACCESS_URL, json={"user_id": person.id, "department": "mesa"}
    ).json()
    assert created["granted_by_name"] == "Rita Chefe"
    assert created["revoked_by_name"] is None

    revoked = auth_client.post(revoke_url(created["id"]), json={"reason": "fim"}).json()
    assert revoked["granted_by_name"] == "Rita Chefe"
    assert revoked["revoked_by_name"] == "Rita Chefe"

    rows = auth_client.get(ACCESS_URL, params={"include_revoked": True}).json()
    by_id = {row["id"]: row for row in rows}
    assert by_id[created["id"]]["granted_by_name"] == "Rita Chefe"
    assert by_id[created["id"]]["revoked_by_name"] == "Rita Chefe"
    # The migration or the command line gave the boss's own access: no person.
    own = next(row for row in rows if row["user"]["id"] == boss.id)
    assert own["granted_by_name"] is None


def test_the_audit_entries_carry_the_names(auth_client, db_session):
    _as(
        auth_client, db_session, "chefe@example.com", Department.TECH, name="Rita Chefe"
    )
    person = make_user(db_session, "maria@example.com", name="Maria Silva")
    auth_client.post(ACCESS_URL, json={"user_id": person.id, "department": "mesa"})

    (item,) = auth_client.get(AUDIT_URL, params={"action": "access.grant"}).json()[
        "items"
    ]

    assert item["actor_name"] == "Rita Chefe"
    assert item["target_name"] == "Maria Silva"
    assert item["actor_label"].startswith("user:")


def test_a_command_line_entry_has_no_actor_name(auth_client, db_session):
    from app.domains.admin.audit import AuditAction, record

    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    record(
        db_session,
        AuditAction.ACCESS_GRANT,
        actor="cli:operador",
        target_type="x",
        target_id="7",
    )
    db_session.commit()

    (item,) = auth_client.get(AUDIT_URL, params={"target_type": "x"}).json()["items"]

    assert item["actor_name"] is None and item["target_name"] is None
    assert item["actor_label"] == "cli:operador"


def test_the_search_is_limited_per_account(auth_client, db_session):
    """A stolen session must not be able to walk the whole user list."""
    _as(auth_client, db_session, "chefe@example.com", Department.TECH)
    limit = settings.RATE_LIMIT_ADMIN_SEARCH_PER_MINUTE

    codes = [
        auth_client.post(SEARCH_URL, json={"q": "abc"}).status_code
        for _ in range(limit + 1)
    ]

    assert codes[:limit] == [status.HTTP_200_OK] * limit
    assert codes[limit] == status.HTTP_429_TOO_MANY_REQUESTS
