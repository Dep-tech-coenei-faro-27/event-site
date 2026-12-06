"""create admin_reauth: when an admin typed their password again, per session

Sensitive actions in the admin area (giving access, refunds, price changes, exports)
ask for the password again. This table remembers, for a few minutes, that it was typed
in a given session (the ``jti`` of the token), so a stolen cookie does not inherit it.

Revision ID: c5a8e1f7b240
Revises: b7e2d4a9c316
Create Date: 2026-12-04 18:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c5a8e1f7b240"
down_revision: str | None = "b7e2d4a9c316"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "admin_reauth",
        sa.Column("jti", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("jti"),
    )
    op.create_index("ix_admin_reauth_user_id", "admin_reauth", ["user_id"])


def downgrade() -> None:
    # destructive: ok - new table in this release; it only holds minutes-old stamps
    op.drop_table("admin_reauth")
