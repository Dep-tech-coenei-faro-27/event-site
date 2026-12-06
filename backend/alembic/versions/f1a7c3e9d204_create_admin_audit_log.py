"""create the admin audit log

What each person does in the admin area, and what the command line does, is recorded
in the same transaction as the change. The table is append-only: on Postgres a trigger
refuses ``UPDATE``, ``DELETE`` and ``TRUNCATE``. Only a ``DELETE`` of entries older
than a year, in a transaction that sets ``app.audit_purge``, gets through: that is the
retention purge (``audit.purge_old_entries``).

Revision ID: f1a7c3e9d204
Revises: e8c4a6d2b731
Create Date: 2026-12-04 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f1a7c3e9d204"
down_revision: str | None = "e8c4a6d2b731"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# A transaction that sets ``app.audit_purge`` may delete entries older than a year
# (the retention purge). It can never delete newer ones, never update, never truncate:
# anyone who can run SQL as the application's role could set that flag, and the point
# of the log is that they cannot erase what happened recently.
FUNCTION = """
CREATE FUNCTION admin_audit_log_append_only() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF current_setting('app.audit_purge', true) = 'on' THEN
            IF OLD.at < now() - interval '365 days' THEN
                RETURN OLD;
            END IF;
        END IF;
    END IF;
    RAISE EXCEPTION 'admin_audit_log is append-only (% refused)', TG_OP;
END;
$$ LANGUAGE plpgsql
"""

TRIGGERS = (
    "CREATE TRIGGER admin_audit_log_no_change "
    "BEFORE UPDATE OR DELETE ON admin_audit_log "
    "FOR EACH ROW EXECUTE FUNCTION admin_audit_log_append_only()",
    "CREATE TRIGGER admin_audit_log_no_truncate "
    "BEFORE TRUNCATE ON admin_audit_log "
    "FOR EACH STATEMENT EXECUTE FUNCTION admin_audit_log_append_only()",
)


def upgrade() -> None:
    op.create_table(
        "admin_audit_log",
        sa.Column(
            "id",
            sa.BigInteger().with_variant(sa.Integer(), "sqlite"),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("actor_user_id", sa.Integer(), nullable=True),
        sa.Column("actor_label", sa.String(length=80), nullable=False),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("target_type", sa.String(length=32), nullable=True),
        sa.Column("target_id", sa.String(length=64), nullable=True),
        sa.Column(
            "detail",
            sa.JSON().with_variant(postgresql.JSONB(), "postgresql"),
            server_default="{}",
            nullable=False,
        ),
        sa.CheckConstraint("length(trim(action)) > 0", name="ck_admin_audit_action"),
        sa.CheckConstraint(
            "(actor_user_id IS NOT NULL AND actor_label LIKE 'user:%')"
            " OR (actor_user_id IS NULL AND actor_label LIKE 'cli:%')",
            name="ck_admin_audit_actor",
        ),
        sa.ForeignKeyConstraint(["actor_user_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_admin_audit_log_at", "admin_audit_log", ["at"])
    op.create_index(
        "ix_admin_audit_log_actor_user_id", "admin_audit_log", ["actor_user_id"]
    )
    op.create_index("ix_admin_audit_log_action", "admin_audit_log", ["action"])
    op.create_index(
        "ix_admin_audit_log_target", "admin_audit_log", ["target_type", "target_id"]
    )

    if op.get_bind().dialect.name == "postgresql":
        op.execute(FUNCTION)
        for statement in TRIGGERS:
            op.execute(statement)


def downgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        # destructive: ok - the triggers go with the table that is dropped below
        op.execute("DROP TRIGGER admin_audit_log_no_truncate ON admin_audit_log")
        # destructive: ok - the triggers go with the table that is dropped below
        op.execute("DROP TRIGGER admin_audit_log_no_change ON admin_audit_log")
        # destructive: ok - the function only served the two triggers
        op.execute("DROP FUNCTION admin_audit_log_append_only()")
    # destructive: ok - new table in this release; the old code never reads it
    op.drop_table("admin_audit_log")
