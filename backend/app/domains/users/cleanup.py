from datetime import UTC, datetime, timedelta

from sqlalchemy import delete
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.email.outbox import delete_old_emails
from app.db.session import SessionLocal
from app.domains.admin.audit import purge_old_entries
from app.domains.admin.reauth import purge_old as purge_old_reauth
from app.domains.auth.models import ResetPasswordToken, RevokedToken
from app.domains.payments.service import queue_missing_ticket_emails
from app.domains.users.dietary import purge_dietary
from app.domains.users.models import User


def delete_unverified_users(db: Session, older_than_days: int) -> int:
    cutoff = datetime.now(UTC) - timedelta(days=older_than_days)
    result = db.execute(
        delete(User).where(User.is_verified.is_(False), User.created_at < cutoff)
    )
    db.commit()
    return result.rowcount


def delete_expired_reset_tokens(db: Session, older_than_days: int = 1) -> int:
    cutoff = datetime.now(UTC) - timedelta(days=older_than_days)
    result = db.execute(
        delete(ResetPasswordToken).where(ResetPasswordToken.expires_at < cutoff)
    )
    db.commit()
    return result.rowcount


def delete_expired_revoked_tokens(db: Session) -> int:
    result = db.execute(
        delete(RevokedToken).where(RevokedToken.expires_at < datetime.now(UTC))
    )
    db.commit()
    return result.rowcount


def main() -> None:
    with SessionLocal() as db:
        deleted = delete_unverified_users(db, settings.UNVERIFIED_ACCOUNT_TTL_DAYS)
        tokens = delete_expired_reset_tokens(db)
        sessions = delete_expired_revoked_tokens(db)
        emails = delete_old_emails(db)
        ticket_emails = queue_missing_ticket_emails(db)
        audit_entries = purge_old_entries(db)
        purge_old_reauth(db)
        dietary = purge_dietary(db)
    print(
        f"Deleted {deleted} unverified accounts "
        f"older than {settings.UNVERIFIED_ACCOUNT_TTL_DAYS} days "
        f"and {tokens} expired password reset tokens "
        f"and {sessions} expired revoked sessions "
        f"and {emails} old queued emails "
        f"and queued {ticket_emails} missing ticket emails "
        f"and deleted {audit_entries} admin log entries past their retention "
        f"and {dietary} food restrictions no longer needed"
    )


if __name__ == "__main__":
    main()
