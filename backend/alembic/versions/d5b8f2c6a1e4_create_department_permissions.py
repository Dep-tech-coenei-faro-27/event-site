"""create department permissions

What President or Tech changes, from the panel, of what a department may do. It keeps
only the differences from the defaults in code, so an empty table is today's behaviour.

Revision ID: d5b8f2c6a1e4
Revises: c4a9e2d7b1f8
Create Date: 2026-12-28 00:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d5b8f2c6a1e4"
down_revision: str | None = "c4a9e2d7b1f8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DEPARTMENTS = (
    "presidente",
    "tech",
    "tesoureiro",
    "comercial",
    "marketing",
    "logistica",
    "mesa",
)


def upgrade() -> None:
    # A new table: code that does not know it keeps working during the deploy.
    op.create_table(
        "department_permissions",
        sa.Column(
            "department",
            sa.Enum(
                *DEPARTMENTS,
                name="ck_department_permissions_department",
                native_enum=False,
                create_constraint=True,
                length=20,
            ),
            nullable=False,
        ),
        sa.Column("item", sa.String(length=32), nullable=False),
        sa.Column("level", sa.SmallInteger(), nullable=False),
        sa.Column("updated_by_user_id", sa.Integer(), nullable=True),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("level >= 0", name="ck_department_permissions_level"),
        sa.ForeignKeyConstraint(
            ["updated_by_user_id"], ["users.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("department", "item"),
    )


def downgrade() -> None:
    # destructive: ok - without the table every department goes back to the defaults
    op.drop_table("department_permissions")
