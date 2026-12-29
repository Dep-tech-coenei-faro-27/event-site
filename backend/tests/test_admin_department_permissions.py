"""Changing from the panel what a department may do: the routes, the safeguards, the
effect on the next request and the audit trail."""

import re
import threading
import time
from pathlib import Path

import pytest
from fastapi import APIRouter, Depends, FastAPI, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.domains.admin import permission_levels, site_settings
from app.domains.admin.access import AccessError
from app.domains.admin.dependencies import lines_not_in_use, require
from app.domains.admin.models import AdminAuditLog, DepartmentPermission
from app.domains.admin.permission_levels import Change
from app.domains.admin.permissions import (
    EDITABLE,
    EDITABLE_DEPARTMENTS,
    FIXED,
    Department,
    Permission,
)
from app.main import app
from tests.admin_helpers import (
    another_client,
    confirm_password,
    login,
    make_staff,
    make_user,
    unconfirm,
)

URL = "/api/admin/permissions"
ME_URL = "/api/admin/me"
AUDIT_URL = "/api/admin/audit"
PEOPLE_URL = "/api/admin/people/search"


def change(department: str, item: str, was: int, level: int) -> dict:
    return {"department": department, "item": item, "was": was, "level": level}


def _boss(client, db_session, department=Department.TECH, email="chefe@example.com"):
    user = make_staff(db_session, email, department)
    login(client, email)
    confirm_password(client)
    return user


def _put(client, *changes: dict):
    return client.put(URL, json={"changes": list(changes)})


def _rows(db_session) -> set[tuple[str, str, int]]:
    db_session.expire_all()
    return {
        (row.department.value, row.item, row.level)
        for row in db_session.scalars(select(DepartmentPermission))
    }


def _log(db_session) -> list[AdminAuditLog]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(AdminAuditLog)
            .where(AdminAuditLog.action == "access.permissions")
            .order_by(AdminAuditLog.id)
        )
    )


def _permissions(client) -> set[str]:
    return set(client.get(ME_URL).json()["permissions"])


# --- reading -------------------------------------------------------------------------


def test_the_list_starts_as_the_code_says(auth_client, db_session):
    _boss(auth_client, db_session)

    levels = auth_client.get(URL).json()["levels"]

    assert set(levels) == {d.value for d in EDITABLE_DEPARTMENTS}
    assert set(levels["mesa"]) == set(EDITABLE) | set(FIXED)
    assert levels["mesa"]["people"] == 2
    assert levels["tesoureiro"]["people"] == 1
    assert levels["comercial"]["people"] == 0
    assert levels["comercial"]["codes"] == 2
    assert levels["tesoureiro"]["payments"] == 2
    assert levels["logistica"]["meals"] == 2
    assert levels["mesa"]["meals"] == 1
    assert _rows(db_session) == set()


@pytest.mark.parametrize("department", EDITABLE_DEPARTMENTS)
def test_only_full_access_reads_or_changes_it(auth_client, db_session, department):
    _boss(auth_client, db_session, department)

    assert auth_client.get(URL).status_code == status.HTTP_403_FORBIDDEN
    refused = _put(auth_client, change(department.value, "partners", 0, 1))

    assert refused.status_code == status.HTTP_403_FORBIDDEN
    assert _rows(db_session) == set()


# --- changing ------------------------------------------------------------------------


@pytest.mark.parametrize("department", [Department.TECH, Department.PRESIDENTE])
def test_full_access_gives_a_line_and_it_counts_at_once(
    auth_client, db_session, department
):
    boss = _boss(auth_client, db_session, department)
    make_staff(db_session, "comercial@example.com", Department.COMERCIAL)
    with another_client() as comercial:
        login(comercial, "comercial@example.com")
        assert comercial.post(PEOPLE_URL, json={"q": "a"}).status_code == 403

        response = _put(auth_client, change("comercial", "people", 0, 1))

        assert response.status_code == status.HTTP_200_OK, response.text
        assert response.json()["levels"]["comercial"]["people"] == 1
        # The same session, on its very next request.
        assert comercial.post(PEOPLE_URL, json={"q": "a"}).status_code == 200
        assert {"people.search", "people.contact"} <= _permissions(comercial)
        assert "people.fix_name" not in _permissions(comercial)

    assert _rows(db_session) == {("comercial", "people", 1)}
    row = db_session.get(DepartmentPermission, (Department.COMERCIAL, "people"))
    assert row.updated_by_user_id == boss.id


def test_taking_a_line_away_counts_on_the_next_request(auth_client, db_session):
    _boss(auth_client, db_session)
    make_staff(db_session, "mesa@example.com", Department.MESA)
    with another_client() as mesa:
        login(mesa, "mesa@example.com")
        assert mesa.get("/api/admin/students/proofs").status_code == 200

        assert _put(auth_client, change("mesa", "students", 1, 0)).status_code == 200

        assert mesa.get("/api/admin/students/proofs").status_code == 403


def test_the_second_box_includes_the_first_and_can_be_taken_alone(
    auth_client, db_session
):
    _boss(auth_client, db_session)
    make_staff(db_session, "comercial@example.com", Department.COMERCIAL)
    with another_client() as comercial:
        login(comercial, "comercial@example.com")

        _put(auth_client, change("comercial", "people", 0, 2))
        both = _permissions(comercial)
        _put(auth_client, change("comercial", "people", 2, 1))
        only_see = _permissions(comercial)

    edit = {"people.fix_name", "people.resend_email"}
    see = {"people.search", "people.contact"}
    assert see | edit <= both
    assert see <= only_see and not edit & only_see


def test_going_back_to_the_default_forgets_the_row(auth_client, db_session):
    _boss(auth_client, db_session)

    _put(auth_client, change("marketing", "agenda", 1, 0))
    assert _rows(db_session) == {("marketing", "agenda", 0)}
    _put(auth_client, change("marketing", "agenda", 0, 1))

    assert _rows(db_session) == set()
    assert len(_log(db_session)) == 2


def test_a_person_with_two_departments_keeps_what_the_other_gives(
    auth_client, db_session
):
    _boss(auth_client, db_session)
    make_staff(db_session, "duas@example.com", Department.MESA, Department.TESOUREIRO)
    _put(auth_client, change("mesa", "students", 1, 0))
    with another_client() as both:
        login(both, "duas@example.com")

        assert "students.review" in _permissions(both)

        _put(auth_client, change("tesoureiro", "students", 1, 0))

        assert "students.review" not in _permissions(both)


# --- what cannot be done -------------------------------------------------------------


@pytest.mark.parametrize(
    "refused, code",
    [
        (change("comercial", "payments", 0, 2), "permission_fixed"),
        (change("comercial", "billing", 0, 1), "permission_fixed"),
        (change("logistica", "meals", 2, 0), "permission_fixed"),
        (change("tech", "agenda", 1, 0), "permission_fixed"),
        (change("presidente", "agenda", 1, 0), "permission_fixed"),
        (change("comercial", "access", 0, 1), "permission_unknown"),
        (change("comercial", "access.manage", 0, 1), "permission_unknown"),
        (change("comercial", "agenda", 0, 2), "permission_unknown"),
        (change("comercial", "people", 0, 3), "permission_unknown"),
    ],
)
def test_a_refused_line_saves_nothing_of_the_request(
    auth_client, db_session, refused, code
):
    _boss(auth_client, db_session)

    response = _put(auth_client, change("comercial", "partners", 0, 1), refused)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert response.json()["detail"]["code"] == code
    assert _rows(db_session) == set()
    assert _log(db_session) == []


def test_the_same_line_twice_is_refused(auth_client, db_session):
    _boss(auth_client, db_session)

    response = _put(
        auth_client,
        change("comercial", "partners", 0, 1),
        change("comercial", "partners", 0, 0),
    )

    assert response.json()["detail"]["code"] == "permission_repeated"
    assert _rows(db_session) == set()


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"changes": []},
        {"changes": [change("nobody", "agenda", 0, 1)]},
        {"changes": [change("mesa", "agenda", 1, -1)]},
        {"changes": [change("mesa", "agenda", 1, True)]},
        {"changes": [change("mesa", "agenda", 1, "0")]},
        {"changes": [change("mesa", "a" * 33, 0, 1)]},
        {"changes": [change("mesa", "agenda", 1, 0) | {"extra": 1}]},
        {"changes": [change("mesa", "agenda", 1, 0)], "extra": 1},
    ],
)
def test_a_body_that_is_not_the_agreed_one_is_refused(auth_client, db_session, body):
    _boss(auth_client, db_session)

    response = auth_client.put(URL, json=body)

    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
    assert _rows(db_session) == set()


def test_it_asks_for_the_password_again(auth_client, db_session):
    _boss(auth_client, db_session)
    unconfirm(db_session)

    response = _put(auth_client, change("comercial", "partners", 0, 1))

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert response.json()["detail"]["code"] == "reauth_required"
    assert _rows(db_session) == set()


def test_it_is_refused_from_another_site(auth_client, db_session):
    _boss(auth_client, db_session)

    response = auth_client.put(
        URL,
        json={"changes": [change("comercial", "partners", 0, 1)]},
        headers={"Origin": "https://evil.example.com"},
    )

    assert response.status_code == status.HTTP_403_FORBIDDEN
    assert _rows(db_session) == set()


def test_a_screen_that_is_out_of_date_saves_nothing(auth_client, db_session):
    _boss(auth_client, db_session)
    _put(auth_client, change("comercial", "agenda", 0, 1))

    # Seen before the change above: agenda still unticked.
    response = _put(
        auth_client,
        change("comercial", "partners", 0, 1),
        change("comercial", "agenda", 0, 0),
    )

    assert response.status_code == status.HTTP_409_CONFLICT
    assert response.json()["detail"]["code"] == "permissions_changed"
    assert _rows(db_session) == {("comercial", "agenda", 1)}
    assert len(_log(db_session)) == 1


def test_rows_written_outside_the_panel_cannot_give_what_is_fixed(
    auth_client, db_session
):
    """Someone with the database, or a line removed from the code: a row for a fixed or
    unknown line is ignored, and President and Tech cannot be reduced by a row."""
    db_session.add_all(
        [
            DepartmentPermission(department=Department.COMERCIAL, item=item, level=2)
            for item in ("payments", "billing", "meals", "access", "access.manage")
        ]
        + [DepartmentPermission(department=Department.TECH, item="agenda", level=0)]
    )
    db_session.commit()
    make_staff(db_session, "comercial@example.com", Department.COMERCIAL)
    login(auth_client, "comercial@example.com")

    granted = _permissions(auth_client)

    assert (
        not {
            Permission.PAYMENTS_READ,
            Permission.BILLING_READ,
            Permission.MEALS_READ,
            Permission.ACCESS_MANAGE,
        }
        & granted
    )
    with another_client() as tech:
        make_staff(db_session, "tech@example.com", Department.TECH)
        login(tech, "tech@example.com")
        assert "content.agenda" in _permissions(tech)


# --- the trail -----------------------------------------------------------------------


def test_each_department_changed_has_its_entry(auth_client, db_session):
    boss = _boss(auth_client, db_session)

    _put(
        auth_client,
        change("comercial", "people", 0, 1),
        change("comercial", "codes", 2, 2),
        change("mesa", "students", 1, 0),
    )

    entries = _log(db_session)
    assert [(e.target_type, e.target_id) for e in entries] == [
        ("department", "comercial"),
        ("department", "mesa"),
    ]
    assert {e.actor_user_id for e in entries} == {boss.id}
    assert entries[0].detail == {
        "department": "comercial",
        "changes": {"people": [0, 1]},
    }
    assert entries[1].detail["changes"] == {"students": [1, 0]}
    listed = auth_client.get(AUDIT_URL).json()["items"]
    assert [e["action"] for e in listed if e["action"] == "access.permissions"]


def test_changing_everything_at_once_still_fits_in_the_log(auth_client, db_session):
    _boss(auth_client, db_session)
    levels = auth_client.get(URL).json()["levels"]
    everything = [
        change(
            department,
            item,
            levels[department][item],
            0 if levels[department][item] else len(boxes),
        )
        for department in levels
        for item, boxes in EDITABLE.items()
    ]

    response = _put(auth_client, *everything)

    assert response.status_code == status.HTTP_200_OK, response.text
    assert len(_log(db_session)) == len(EDITABLE_DEPARTMENTS)


def test_who_lost_full_access_meanwhile_changes_nothing(db_session):
    actor = make_user(db_session, "ex@example.com")
    make_staff(db_session, "outro@example.com", Department.TECH)

    with pytest.raises(AccessError) as refused:
        permission_levels.change_levels(
            db_session,
            actor=actor,
            changes=[Change(Department.MESA, "agenda", 1, 0)],
        )

    assert refused.value.code == "permission_lost"


def test_two_people_saving_the_same_line_at_once_do_not_overwrite(
    test_engine, db_session
):
    if test_engine.dialect.name != "postgresql":
        pytest.skip("needs row locks: run with TEST_DATABASE_URL on PostgreSQL")
    a = make_staff(db_session, "a@example.com", Department.TECH)
    b = make_staff(db_session, "b@example.com", Department.PRESIDENTE)
    first_holds_the_lock = threading.Event()
    let_the_first_commit = threading.Event()
    results = {}

    def save(name, actor_id, level, pause):
        with Session(test_engine) as db:
            actor = db.get(type(a), actor_id)
            try:
                permission_levels.change_levels(
                    db,
                    actor=actor,
                    changes=[Change(Department.COMERCIAL, "people", 0, level)],
                )
                if pause:
                    first_holds_the_lock.set()
                    let_the_first_commit.wait(10)
                db.commit()
                results[name] = "ok"
            except AccessError as error:
                db.rollback()
                results[name] = error.code

    first = threading.Thread(target=save, args=("first", a.id, 1, True))
    second = threading.Thread(target=save, args=("second", b.id, 2, False))
    first.start()
    assert first_holds_the_lock.wait(5)
    second.start()
    time.sleep(0.4)  # the second one is now waiting on the lock
    assert "second" not in results
    let_the_first_commit.set()
    for thread in (first, second):
        thread.join(10)

    assert results == {"first": "ok", "second": "permissions_changed"}
    assert _rows(db_session) == {("comercial", "people", 1)}


def test_a_line_is_soon_until_a_route_asks_for_it(monkeypatch):
    monkeypatch.setattr(site_settings, "SETTINGS", {})
    site = FastAPI()
    assert lines_not_in_use(site) == list(EDITABLE)

    panel = APIRouter(prefix="/api/admin")

    @panel.get("/checkin", dependencies=[Depends(require(Permission.CHECKIN_SCAN))])
    def checkin(): ...

    # Outside the panel it does not count.
    @site.get("/api/badges", dependencies=[Depends(require(Permission.BADGES_MANAGE))])
    def badges(): ...

    site.include_router(panel)

    assert lines_not_in_use(site) == [x for x in EDITABLE if x != "checkin"]


def test_a_setting_also_takes_a_line_out_of_soon(monkeypatch):
    spec = site_settings.SettingSpec(
        "test_checkin_closes_at",
        "datetime",
        read=Permission.CHECKIN_SCAN,
        write=Permission.CHECKIN_SCAN,
        label="Test",
    )
    monkeypatch.setattr(site_settings, "SETTINGS", {spec.key: spec})

    assert lines_not_in_use(FastAPI()) == [x for x in EDITABLE if x != "checkin"]


def test_no_line_is_soon_while_the_code_already_uses_it():
    """A permission checked only inside a function would leave its line «em breve»
    while it already does something."""
    used = {
        name
        for file in (Path(__file__).resolve().parents[1] / "app").rglob("*.py")
        if file.name != "permissions.py"
        for name in re.findall(r"\bPermission\.([A-Z_]+)\b", file.read_text("utf-8"))
    }

    wrong = [
        line
        for line in lines_not_in_use(app)
        if used & {permission.name for box in EDITABLE[line] for permission in box}
    ]

    assert wrong == []


def test_the_list_says_which_lines_open_nothing_yet(auth_client, db_session):
    _boss(auth_client, db_session)

    soon = auth_client.get(URL).json()["soon"]

    assert soon == lines_not_in_use(app)
    assert "agenda" not in soon
