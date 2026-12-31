"""create one off emails

Which emails that go once to a group were already sent. The queue deletes what it sent
after a week, so the memory has to live somewhere else.

Revision ID: f1c4d9a7b2e6
Revises: a7e2c5d9b1f4
Create Date: 2026-12-31 00:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f1c4d9a7b2e6"
down_revision: str | None = "a7e2c5d9b1f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # A new table: code that does not know it keeps working during the deploy.
    op.create_table(
        "one_off_emails",
        sa.Column("name", sa.String(length=50), nullable=False),
        sa.Column(
            "sent_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("recipients", sa.Integer(), nullable=False),
        sa.PrimaryKeyConstraint("name"),
    )


def downgrade() -> None:
    # destructive: ok - without the table a second run would email the same people
    op.drop_table("one_off_emails")
