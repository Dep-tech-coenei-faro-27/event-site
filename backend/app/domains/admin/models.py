from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base

# SQLite only autoincrements a column declared exactly as INTEGER, and the tests run
# on it by default; Postgres gets a bigint and JSONB.
_ID_TYPE = BigInteger().with_variant(Integer, "sqlite")
_DETAIL_TYPE = JSON().with_variant(JSONB, "postgresql")


class AdminAuditLog(Base):
    """What each person did in the admin area, and what the command line did.

    Append-only: on Postgres a trigger refuses ``UPDATE``, ``DELETE`` and
    ``TRUNCATE`` (the migration creates it), so a bug or a hijacked route cannot
    rewrite history. A transaction that sets ``app.audit_purge`` may delete entries
    older than a year (never newer ones, never ``TRUNCATE``): that is how
    ``audit.purge_old_entries`` applies the retention. Anyone who owns the database
    can still drop the trigger or the table: the log protects against bugs and
    against code that only reaches the data through the application's own role,
    not against whoever administers the database.

    It holds ids and what changed, never personal data (see ``audit.record``).
    """

    __tablename__ = "admin_audit_log"
    __table_args__ = (
        CheckConstraint("length(trim(action)) > 0", name="ck_admin_audit_action"),
        # A user entry names its user, a command line entry has none, and the label
        # says which of the two it is.
        CheckConstraint(
            "(actor_user_id IS NOT NULL AND actor_label LIKE 'user:%')"
            " OR (actor_user_id IS NULL AND actor_label LIKE 'cli:%')",
            name="ck_admin_audit_actor",
        ),
        Index("ix_admin_audit_log_target", "target_type", "target_id"),
    )

    id: Mapped[int] = mapped_column(_ID_TYPE, primary_key=True)
    at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    # Null when the command line did it (``actor_label`` then says who was logged in
    # on the server). RESTRICT: a person with history cannot be deleted, and a
    # ``SET NULL`` would be an UPDATE that the trigger refuses.
    actor_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    actor_label: Mapped[str] = mapped_column(String(80))
    action: Mapped[str] = mapped_column(String(64), index=True)
    target_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    detail: Mapped[dict] = mapped_column(
        _DETAIL_TYPE, nullable=False, default=dict, server_default="{}"
    )
