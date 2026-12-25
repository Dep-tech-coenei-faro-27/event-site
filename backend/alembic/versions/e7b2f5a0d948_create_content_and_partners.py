"""create the content tables and import the partners of the site

``content_items`` and ``media_assets`` hold what the team changes from the panel. The
eight logos that came built into the site are imported into the "partner" tier (from
``alembic/data/partners``, already cropped), only when there is no partner yet.

Revision ID: e7b2f5a0d948
Revises: d6a1e4f9c837
Create Date: 2026-12-25 06:00:00.000000

"""

import hashlib
from collections.abc import Sequence
from io import BytesIO
from pathlib import Path

import sqlalchemy as sa
from PIL import Image
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e7b2f5a0d948"
down_revision: str | None = "d6a1e4f9c837"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DATA = Path(__file__).resolve().parents[1] / "data" / "partners"
PARTNERS = (
    ("ualg", "Universidade do Algarve"),
    ("fct", "Faculdade de Ciências e Tecnologia da Universidade do Algarve"),
    ("sas", "Serviços de Ação Social da Universidade do Algarve"),
    ("neeec", "NEEEC"),
    ("algarve-evolution", "Algarve Evolution"),
    ("ualg-cria", "UAlg Cria"),
    ("sao-bras", "Município de São Brás de Alportel"),
    ("tomas-cabreira", "Agrupamento de Escolas Tomás Cabreira"),
)

ID = sa.BigInteger().with_variant(sa.Integer(), "sqlite")
DOC = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "content_items",
        sa.Column("id", ID, primary_key=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("key", sa.String(64), nullable=False),
        sa.Column("draft", DOC, nullable=False),
        sa.Column("live", DOC, nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column(
            "updated_by_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("kind", "key", name="uq_content_items_kind_key"),
    )
    op.create_table(
        "media_assets",
        sa.Column("id", ID, primary_key=True),
        sa.Column("sha256", sa.String(64), nullable=False, unique=True),
        sa.Column("mime", sa.String(32), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column(
            "uploaded_by_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    import_partners()


def import_partners() -> None:
    bind = op.get_bind()
    items = sa.table(
        "content_items",
        sa.column("kind", sa.String),
        sa.column("key", sa.String),
        sa.column("draft", DOC),
        sa.column("live", DOC),
        sa.column("position", sa.Integer),
        sa.column("published_at", sa.DateTime(timezone=True)),
    )
    media = sa.table(
        "media_assets",
        sa.column("sha256", sa.String),
        sa.column("mime", sa.String),
        sa.column("size_bytes", sa.Integer),
        sa.column("width", sa.Integer),
        sa.column("height", sa.Integer),
        sa.column("data", sa.LargeBinary),
    )
    taken = bind.execute(
        sa.select(sa.literal(1)).select_from(items).where(items.c.kind == "partner")
    ).first()
    if taken is not None:
        return
    for position, (slug, name) in enumerate(PARTNERS):
        data = (DATA / f"{slug}.webp").read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        with Image.open(BytesIO(data)) as image:
            width, height = image.size
        bind.execute(
            sa.insert(media).values(
                sha256=digest,
                mime="image/webp",
                size_bytes=len(data),
                width=width,
                height=height,
                data=data,
            )
        )
        value = {"name": name, "tier": "partner", "image": digest}
        bind.execute(
            sa.insert(items).values(
                kind="partner",
                key=slug,
                draft=value,
                live=value,
                position=position,
                published_at=sa.func.now(),
            )
        )


def downgrade() -> None:
    op.drop_table("media_assets")
    op.drop_table("content_items")
