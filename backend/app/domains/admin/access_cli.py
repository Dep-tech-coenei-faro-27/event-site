"""Give or take access to the admin area from the server.

    python -m app.domains.admin.access_cli grant EMAIL DEPARTMENT --operator NAME
    python -m app.domains.admin.access_cli revoke EMAIL DEPARTMENT \
        --operator NAME --reason "..."
    python -m app.domains.admin.access_cli list

It is how the **first** access is given (nobody can give it from the panel) and the
way back in an emergency. The same safeguards apply as in the panel: only a verified
and active account, never the last full-access holder removed. ``--operator`` is who
runs it (the server user is shared, so the audit log could not tell): it goes into the
audit log with the action. Departments: presidente, tech, tesoureiro, comercial,
marketing, logistica, mesa. Only names are printed, never emails of other people.
"""

import argparse
import sys

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.session import SessionLocal
from app.domains.admin import access as access_service
from app.domains.admin.access import AccessError
from app.domains.admin.audit import AuditDetailError, check_detail, cli_actor_label
from app.domains.admin.models import StaffAccess
from app.domains.admin.permissions import Department
from app.domains.users.service import get_user_by_email


def _operator(value: str) -> str:
    value = value.strip()
    try:
        check_detail({"operator": value})
    except AuditDetailError as error:
        raise argparse.ArgumentTypeError(
            f"not a valid operator name: {error}"
        ) from None
    if not value:
        raise argparse.ArgumentTypeError("the operator name cannot be empty")
    return value


def grant_access(db: Session, email: str, department: Department, operator: str) -> int:
    user = get_user_by_email(db, email)
    if user is None:
        print("No account with that email.")
        return 1
    try:
        access_service.grant(
            db,
            actor=cli_actor_label(),
            user_id=user.id,
            department=department,
            operator=operator,
        )
        db.commit()
    except AccessError as error:
        db.rollback()
        print(f"Refused: {error.message} ({error.code})")
        return 1
    print(f"{user.name} now has {department.value}.")
    return 0


def revoke_access(
    db: Session, email: str, department: Department, operator: str, reason: str
) -> int:
    user = get_user_by_email(db, email)
    if user is None:
        print("No account with that email.")
        return 1
    row = db.scalar(
        select(StaffAccess).where(
            StaffAccess.user_id == user.id,
            StaffAccess.department == department,
            StaffAccess.revoked_at.is_(None),
        )
    )
    if row is None:
        print(f"{user.name} does not have {department.value}.")
        return 1
    try:
        access_service.revoke(
            db,
            actor=cli_actor_label(),
            access_id=row.id,
            reason=reason,
            operator=operator,
        )
        db.commit()
    except AccessError as error:
        db.rollback()
        print(f"Refused: {error.message} ({error.code})")
        return 1
    print(f"{user.name} no longer has {department.value}.")
    return 0


def list_access(db: Session) -> int:
    rows = access_service.list_access(db)
    if not rows:
        print("Nobody has access to the admin area.")
    for access, user in rows:
        print(f"{access.id}\t{access.department.value}\t{user.name}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Access to the admin area")
    commands = parser.add_subparsers(dest="command", required=True)
    departments = [department.value for department in Department]

    grant = commands.add_parser("grant", help="give a department to an account")
    grant.add_argument("email")
    grant.add_argument("department", choices=departments)
    grant.add_argument("--operator", required=True, type=_operator)

    revoke = commands.add_parser("revoke", help="take a department away")
    revoke.add_argument("email")
    revoke.add_argument("department", choices=departments)
    revoke.add_argument("--operator", required=True, type=_operator)
    revoke.add_argument("--reason", required=True)

    commands.add_parser("list", help="who has access")
    return parser


def main(argv: list[str] | None = None) -> None:
    args = build_parser().parse_args(argv)
    with SessionLocal() as db:
        if args.command == "grant":
            code = grant_access(
                db, args.email, Department(args.department), args.operator
            )
        elif args.command == "revoke":
            code = revoke_access(
                db, args.email, Department(args.department), args.operator, args.reason
            )
        else:
            code = list_access(db)
    sys.exit(code)


if __name__ == "__main__":
    main()
