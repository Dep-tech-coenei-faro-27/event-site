"""create reconcile_runs: the results of «Conferir com o Stripe»

Each run of the comparison between Stripe and the site keeps its problems and
information rows (references, states and amounts: no personal data) so the panel can
show the last result without calling Stripe again, and the dates of the earlier ones.

Revision ID: a3d8f1c6b590
Revises: c5a8e1f7b240
Create Date: 2026-12-09 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a3d8f1c6b590"
down_revision: str | None = "c5a8e1f7b240"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    json_type = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")
    op.create_table(
        "reconcile_runs",
        sa.Column(
            "id",
            sa.BigInteger().with_variant(sa.Integer(), "sqlite"),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column(
            "ran_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("user_id", sa.Integer(), nullable=True),
        sa.Column("totals", json_type, nullable=False),
        sa.Column("problem_count", sa.Integer(), nullable=False),
        sa.Column("info_count", sa.Integer(), nullable=False),
        sa.Column("findings", json_type, nullable=False),
        sa.Column(
            "findings_left_out", sa.Integer(), server_default="0", nullable=False
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_reconcile_runs_ran_at", "reconcile_runs", ["ran_at"])


def downgrade() -> None:
    # destructive: ok - new table in this release; only results a new run recreates
    op.drop_table("reconcile_runs")
