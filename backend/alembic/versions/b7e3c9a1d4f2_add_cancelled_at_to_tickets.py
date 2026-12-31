"""add cancelled_at to tickets

When a ticket was cancelled, for the timeline of the person. Tickets cancelled before
this column have no date: it was never kept and is not made up.

Revision ID: b7e3c9a1d4f2
Revises: f1c4d9a7b2e6
Create Date: 2026-12-31 00:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7e3c9a1d4f2"
down_revision: str | None = "f1c4d9a7b2e6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # A nullable column: code that does not know it keeps working during the deploy.
    op.add_column(
        "tickets", sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    # destructive: ok - only the dates of the cancellations are lost
    op.drop_column("tickets", "cancelled_at")
