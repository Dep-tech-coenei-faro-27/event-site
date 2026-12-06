import argparse
import sys

from sqlalchemy.orm import Session

from app.db.session import SessionLocal
from app.domains.admin import access as access_service
from app.domains.admin.audit import cli_actor_label
from app.domains.admin.permissions import Department
from app.domains.users.models import Role
from app.domains.users.service import get_user_by_email


def _ensure_tech_access(db: Session, user) -> None:
    """The panel is opened by ``staff_access``, not by ``role``: give Tech as well."""
    try:
        access_service.grant(
            db,
            actor=cli_actor_label(),
            user_id=user.id,
            department=Department.TECH,
            operator="make_admin",
        )
    except access_service.AccessError as error:
        if error.code != "already_has_access":
            raise


def promote_to_admin(db: Session, email: str) -> int:
    """Deprecated: use ``python -m app.domains.admin.access_cli grant``. It keeps
    working: it sets the old role and also gives the Tech department."""
    user = get_user_by_email(db, email)
    if not user:
        print(f"User with email {email} not found.")
        return 1
    if not user.is_verified:
        print(f"User with email {email} is not verified.")
        return 1
    if user.role == Role.ADMIN:
        _ensure_tech_access(db, user)
        db.commit()
        print(f"User with email {email} is already an admin.")
        return 0

    user.role = Role.ADMIN
    _ensure_tech_access(db, user)
    db.commit()
    print(f"User with email {email} promoted to admin.")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Promote a user to admin")
    parser.add_argument("email", help="Email of the user to promote")
    args = parser.parse_args()
    with SessionLocal() as db:
        sys.exit(promote_to_admin(db, args.email))


if __name__ == "__main__":
    main()
