"""create payment_refunds: money that went back to a person

A partial refund leaves the payment ``refunded`` with only a part of the money paid
back, so the state of a payment cannot tell how much was returned, and when; this table
does (and the revenue report will read it). References, amounts, a reason from a closed
list and the account of whoever did it: no name, email, phone or free text.

Revision ID: b4e9c2d7a615
Revises: a3d8f1c6b590
Create Date: 2026-12-11 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b4e9c2d7a615"
down_revision: str | None = "a3d8f1c6b590"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "payment_refunds",
        sa.Column(
            "id",
            sa.BigInteger().with_variant(sa.Integer(), "sqlite"),
            autoincrement=True,
            nullable=False,
        ),
        sa.Column("reference", sa.String(length=15), nullable=False),
        sa.Column("kind", sa.String(length=12), nullable=False),
        sa.Column("amount_cents", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(length=32), nullable=False),
        sa.Column("requested_on", sa.Date(), nullable=True),
        sa.Column("status", sa.String(length=10), nullable=False),
        sa.Column("provider_refund_id", sa.String(length=64), nullable=True),
        sa.Column("client_key", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("done_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "kind IN ('full', 'partial', 'registered')", name="ck_payment_refunds_kind"
        ),
        sa.CheckConstraint(
            "status IN ('started', 'done', 'failed')", name="ck_payment_refunds_status"
        ),
        sa.CheckConstraint("amount_cents > 0", name="ck_payment_refunds_amount"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("client_key"),
    )
    op.create_index("ix_payment_refunds_reference", "payment_refunds", ["reference"])
    op.create_index(
        "uq_payment_refunds_one_started",
        "payment_refunds",
        ["reference"],
        unique=True,
        postgresql_where=sa.text("status = 'started'"),
        sqlite_where=sa.text("status = 'started'"),
    )


def downgrade() -> None:
    # destructive: ok - new table in this release; the refunds are in Stripe too
    op.drop_table("payment_refunds")
