"""add email priority and reminders

The queue sends by priority (tickets, then the other transactional emails, then
reminders) and keeps when each person was last reminded.

Revision ID: a7e2c5d9b1f4
Revises: d5b8f2c6a1e4
Create Date: 2026-12-31 00:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a7e2c5d9b1f4"
down_revision: str | None = "d5b8f2c6a1e4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # New columns with a default or empty, and a new table: the code of before keeps
    # queueing and sending during the deploy.
    op.add_column(
        "email_outbox",
        sa.Column("priority", sa.SmallInteger(), server_default="1", nullable=False),
    )
    op.add_column(
        "email_outbox",
        sa.Column("reminder_kind", sa.String(length=20), nullable=True),
    )
    op.add_column(
        "email_outbox",
        sa.Column(
            "reminder_user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=True,
        ),
    )
    op.create_table(
        "email_reminders",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("reminded_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", "kind"),
    )


def downgrade() -> None:
    # destructive: ok - only the record of reminders; the queue goes back to by date
    op.drop_table("email_reminders")
    op.drop_column("email_outbox", "reminder_user_id")
    op.drop_column("email_outbox", "reminder_kind")
    op.drop_column("email_outbox", "priority")
