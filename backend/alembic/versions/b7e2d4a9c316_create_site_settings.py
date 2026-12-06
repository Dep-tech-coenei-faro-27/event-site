"""create site_settings: values the team changes from the admin panel

The keys that may exist are listed in code (``app.domains.admin.site_settings``); this
table only stores their value. Nothing reads it yet in this revision: the features that
use a setting (sales, prices, the emergency stop) wire their own key when they arrive.

Revision ID: b7e2d4a9c316
Revises: a3d9f2c1b058
Create Date: 2026-12-04 17:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7e2d4a9c316"
down_revision: str | None = "a3d9f2c1b058"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "site_settings",
        sa.Column("key", sa.String(length=64), nullable=False),
        sa.Column(
            "value",
            sa.JSON().with_variant(postgresql.JSONB(), "postgresql"),
            nullable=False,
        ),
        sa.Column("updated_by_user_id", sa.Integer(), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["updated_by_user_id"], ["users.id"], ondelete="RESTRICT"
        ),
        sa.PrimaryKeyConstraint("key"),
    )


def downgrade() -> None:
    # destructive: ok - new table in this release; nothing reads it yet
    op.drop_table("site_settings")
