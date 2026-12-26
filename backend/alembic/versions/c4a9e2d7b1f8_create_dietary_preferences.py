"""create dietary preferences

What a person with meals in the ticket cannot or does not eat, given with consent.
Its own table, so that deleting it leaves the account as it was.

Revision ID: c4a9e2d7b1f8
Revises: b7d2e9f4a1c6
Create Date: 2026-12-26 20:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c4a9e2d7b1f8"
down_revision: str | None = "b7d2e9f4a1c6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "dietary_preferences",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("vegetarian", sa.Boolean(), nullable=False),
        sa.Column("vegan", sa.Boolean(), nullable=False),
        sa.Column("gluten_free", sa.Boolean(), nullable=False),
        sa.Column("lactose_free", sa.Boolean(), nullable=False),
        sa.Column("other", sa.String(length=200), nullable=True),
        sa.Column(
            "consented_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id"),
    )


def downgrade() -> None:
    op.drop_table("dietary_preferences")
