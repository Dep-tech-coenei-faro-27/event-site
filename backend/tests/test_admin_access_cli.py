"""The command line for the first access and for emergencies, and ``make_admin``."""

from pathlib import Path

import pytest
from sqlalchemy import select

from app.domains.admin.access_cli import (
    build_parser,
    grant_access,
    list_access,
    revoke_access,
)
from app.domains.admin.models import AdminAuditLog
from app.domains.admin.permissions import Department
from app.domains.users.make_admin import promote_to_admin
from app.domains.users.models import Role
from tests.admin_helpers import active_rows, make_staff, make_user

MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic"
    / "versions"
    / "a3d9f2c1b058_create_staff_access.py"
)


def _audit(db_session):
    db_session.expire_all()
    return list(db_session.scalars(select(AdminAuditLog).order_by(AdminAuditLog.id)))


def test_grant_gives_the_first_access_and_records_who_ran_it(db_session, capsys):
    person = make_user(db_session, "primeira@example.com", name="Primeira Pessoa")

    code = grant_access(db_session, person.email, Department.PRESIDENTE, "joao")

    assert code == 0
    assert "Primeira Pessoa now has presidente" in capsys.readouterr().out
    assert [r.department for r in active_rows(db_session, person)] == [
        Department.PRESIDENTE
    ]
    (entry,) = _audit(db_session)
    assert entry.action == "access.grant"
    assert entry.actor_user_id is None
    assert entry.actor_label.startswith("cli:")
    assert entry.detail["operator"] == "joao"
    assert "@" not in str(entry.detail)


def test_grant_refuses_an_unknown_email_without_echoing_it(db_session, capsys):
    code = grant_access(db_session, "ninguem@example.com", Department.TECH, "joao")

    out = capsys.readouterr().out
    assert code == 1
    assert "No account" in out
    assert "ninguem@example.com" not in out


@pytest.mark.parametrize("kwargs", [{"verified": False}, {"active": False}])
def test_grant_refuses_an_account_that_is_not_verified_and_active(
    db_session, capsys, kwargs
):
    person = make_user(db_session, "p@example.com", **kwargs)

    code = grant_access(db_session, person.email, Department.TECH, "joao")

    assert code == 1
    assert "user_not_eligible" in capsys.readouterr().out
    assert active_rows(db_session, person) == []
    assert _audit(db_session) == []


def test_grant_twice_is_refused(db_session, capsys):
    person = make_user(db_session, "p@example.com")
    assert grant_access(db_session, person.email, Department.MESA, "joao") == 0

    assert grant_access(db_session, person.email, Department.MESA, "joao") == 1
    assert "already_has_access" in capsys.readouterr().out
    assert len(active_rows(db_session, person)) == 1


def test_revoke_takes_a_department_away_with_a_reason(db_session, capsys):
    make_staff(db_session, "fica@example.com", Department.TECH)
    person = make_staff(db_session, "sai@example.com", Department.MESA)

    code = revoke_access(db_session, person.email, Department.MESA, "joao", "saiu")

    assert code == 0
    assert active_rows(db_session, person) == []
    (entry,) = _audit(db_session)
    assert entry.action == "access.revoke"
    assert entry.detail["reason"] == "saiu"
    assert entry.detail["operator"] == "joao"


def test_revoke_refuses_the_last_full_access_holder(db_session, capsys):
    sole = make_staff(db_session, "unico@example.com", Department.TECH)

    code = revoke_access(db_session, sole.email, Department.TECH, "joao", "teste")

    assert code == 1
    assert "last_full_access" in capsys.readouterr().out
    assert len(active_rows(db_session, sole)) == 1


def test_revoke_of_a_department_the_person_does_not_have(db_session, capsys):
    person = make_user(db_session, "p@example.com")

    assert revoke_access(db_session, person.email, Department.MESA, "j", "x") == 1
    assert "does not have" in capsys.readouterr().out


def test_list_prints_names_and_departments_only(db_session, capsys):
    make_staff(db_session, "a@example.com", Department.TECH, name="Ana Chefe")

    assert list_access(db_session) == 0

    out = capsys.readouterr().out
    assert "tech" in out
    assert "Ana Chefe" in out
    assert "@" not in out


def test_list_says_when_nobody_has_access(db_session, capsys):
    list_access(db_session)

    assert "Nobody has access" in capsys.readouterr().out


def test_the_operator_is_required_and_cannot_be_personal_data():
    parser = build_parser()

    with pytest.raises(SystemExit):
        parser.parse_args(["grant", "a@example.com", "tech"])
    with pytest.raises(SystemExit):
        parser.parse_args(
            ["grant", "a@example.com", "tech", "--operator", "joao@example.com"]
        )
    with pytest.raises(SystemExit):
        parser.parse_args(["grant", "a@example.com", "tech", "--operator", "  "])
    args = parser.parse_args(["grant", "a@example.com", "tech", "--operator", "joao"])
    assert args.operator == "joao"


def test_an_unknown_department_is_refused_by_the_parser():
    with pytest.raises(SystemExit):
        build_parser().parse_args(
            ["grant", "a@example.com", "chefe", "--operator", "joao"]
        )


def test_revoke_needs_a_reason():
    with pytest.raises(SystemExit):
        build_parser().parse_args(
            ["revoke", "a@example.com", "tech", "--operator", "joao"]
        )


# --- make_admin keeps working, and now also opens the panel ------------------------


def test_make_admin_gives_the_tech_department_as_well(db_session, capsys):
    person = make_user(db_session, "velho@example.com")

    code = promote_to_admin(db_session, person.email)

    assert code == 0
    db_session.refresh(person)
    assert person.role == Role.ADMIN
    assert [r.department for r in active_rows(db_session, person)] == [Department.TECH]
    (entry,) = _audit(db_session)
    assert entry.detail["operator"] == "make_admin"


def test_make_admin_on_an_old_admin_without_access_repairs_it(db_session):
    person = make_user(db_session, "velho@example.com")
    person.role = Role.ADMIN
    db_session.commit()

    assert promote_to_admin(db_session, person.email) == 0

    assert [r.department for r in active_rows(db_session, person)] == [Department.TECH]


def test_make_admin_twice_does_not_duplicate_the_access(db_session):
    person = make_user(db_session, "velho@example.com")

    promote_to_admin(db_session, person.email)
    promote_to_admin(db_session, person.email)

    assert len(active_rows(db_session, person)) == 1


# --- the migration promotes nobody ------------------------------------------------


def test_the_migration_does_not_give_access_to_anyone():
    """The table starts empty: every access is given on purpose (and logged)."""
    source = MIGRATION.read_text(encoding="utf-8").lower()

    assert "insert into staff_access" not in source
    assert "staff_access" in source and "op.create_table" in source
