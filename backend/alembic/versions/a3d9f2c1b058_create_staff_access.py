"""create staff_access: the departments that give access to the admin area

Until now the only door to the admin area was ``users.role = 'ADMIN'``. From now on it
is a row in ``staff_access`` (a person can hold several departments). The table starts
EMPTY on purpose: nobody is promoted by the migration, so every access is a decision
that is written in the audit log. The first one is given from the VPS with
``python -m app.domains.admin.access_cli grant``. ``users.role`` stays (the previous
code keeps reading it while the deploy happens) but decides nothing.

Revision ID: a3d9f2c1b058
Revises: f1a7c3e9d204
Create Date: 2026-12-04 15:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a3d9f2c1b058"
down_revision: str | None = "f1a7c3e9d204"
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
    op.create_table(
        "staff_access",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column(
            "department",
            sa.Enum(
                *DEPARTMENTS,
                name="ck_staff_access_department",
                native_enum=False,
                create_constraint=True,
                length=20,
            ),
            nullable=False,
        ),
        sa.Column("granted_by_user_id", sa.Integer(), nullable=True),
        sa.Column(
            "granted_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("revoked_by_user_id", sa.Integer(), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoke_reason", sa.String(length=200), nullable=True),
        sa.CheckConstraint(
            "revoked_at IS NOT NULL OR"
            " (revoked_by_user_id IS NULL AND revoke_reason IS NULL)",
            name="ck_staff_access_revocation",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(
            ["granted_by_user_id"], ["users.id"], ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["revoked_by_user_id"], ["users.id"], ondelete="RESTRICT"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_staff_access_user_id", "staff_access", ["user_id"])
    op.create_index(
        "uq_staff_access_active",
        "staff_access",
        ["user_id", "department"],
        unique=True,
        postgresql_where=sa.text("revoked_at IS NULL"),
        sqlite_where=sa.text("revoked_at IS NULL"),
    )


def downgrade() -> None:
    # destructive: ok - new table in this release; the old code reads users.role
    op.drop_table("staff_access")
