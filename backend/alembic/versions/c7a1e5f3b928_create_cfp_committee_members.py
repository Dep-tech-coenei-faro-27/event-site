"""create cfp_committee_members: the committee shown on the Call for Papers page

The team keeps the list from the panel. It holds only what the page shows publicly:
name, affiliation, role and group.

Revision ID: c7a1e5f3b928
Revises: b4e9c2d7a615
Create Date: 2026-12-22 06:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c7a1e5f3b928"
down_revision: str | None = "b4e9c2d7a615"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "cfp_committee_members",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("affiliation", sa.String(length=160), nullable=False),
        sa.Column("role", sa.String(length=80), nullable=True),
        sa.Column("section", sa.String(length=12), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "section IN ('organizing', 'program')", name="ck_cfp_committee_section"
        ),
        sa.PrimaryKeyConstraint("id"),
    )


def downgrade() -> None:
    # destructive: ok - new table in this release
    op.drop_table("cfp_committee_members")
