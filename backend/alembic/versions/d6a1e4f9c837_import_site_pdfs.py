"""import the brochure and the partners guide into public_files

Until now these two PDFs came built into the site image (``frontend/public``), so the
panel could only put another one in front of them. They are now rows of ``public_files``
like any other file: they can be replaced, renamed, moved to a folder and deleted from
the panel. The bytes come from ``alembic/data``; a name that already has a row (sent
from the panel before this) is left as it is.

Revision ID: d6a1e4f9c837
Revises: c5f0d3e8b726
Create Date: 2026-12-16 16:00:00.000000

"""

import hashlib
from collections.abc import Sequence
from pathlib import Path

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "d6a1e4f9c837"
down_revision: str | None = "c5f0d3e8b726"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DATA = Path(__file__).resolve().parents[1] / "data"
NAMES = ("brochura", "parceiros")

public_files = sa.table(
    "public_files",
    sa.column("name", sa.String),
    sa.column("size_bytes", sa.Integer),
    sa.column("sha256", sa.String),
    sa.column("data", sa.LargeBinary),
)


def upgrade() -> None:
    bind = op.get_bind()
    for name in NAMES:
        taken = bind.execute(
            sa.select(sa.literal(1))
            .select_from(public_files)
            .where(public_files.c.name == name)
        ).first()
        if taken is not None:
            continue
        data = (DATA / f"{name}.pdf").read_bytes()
        bind.execute(
            sa.insert(public_files).values(
                name=name,
                size_bytes=len(data),
                sha256=hashlib.sha256(data).hexdigest(),
                data=data,
            )
        )


def downgrade() -> None:
    # The files stay: they may have been replaced or moved since, and the table itself
    # is dropped by the downgrade of the revision before this one.
    pass
