"""import the programme of the event

The programme that came built into the site becomes rows of ``content_items`` (kind
``agenda``), keyed by the ids it already had: the sessions people saved are kept by
them. The one picture (from ``alembic/data/agenda``) goes to ``media_assets``. Only
when there is no activity yet. No change of schema.

Revision ID: a8c4e1f7b3d9
Revises: f3a9c1d7e5b2
Create Date: 2026-12-26 00:00:00.000000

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
revision: str = "a8c4e1f7b3d9"
down_revision: str | None = "f3a9c1d7e5b2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DATA = Path(__file__).resolve().parents[1] / "data" / "agenda"
DOC = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")

# (id, day, start, end, title, kind, category, paid, image), by time.
AGENDA = (
    (
        "qui-1600-sessao-de-boas-vindas",
        "quinta",
        "16:00",
        "18:00",
        "Sessão de boas-vindas",
        "Boas-vindas",
        "encontro",
        False,
        None,
    ),
    (
        "qui-1900-jantar",
        "quinta",
        "19:00",
        "20:30",
        "Jantar",
        "Refeição",
        "encontro",
        False,
        None,
    ),
    (
        "qui-2200-arraial",
        "quinta",
        "22:00",
        "04:00",
        "Arraial",
        "Noite",
        "encontro",
        False,
        None,
    ),
    (
        "sex-0900-palestra",
        "sexta",
        "09:00",
        "10:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sex-1000-palestra",
        "sexta",
        "10:00",
        "11:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sex-1100-palestra",
        "sexta",
        "11:00",
        "12:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sex-1200-almoco",
        "sexta",
        "12:00",
        "14:00",
        "Almoço",
        "Refeição",
        "encontro",
        False,
        None,
    ),
    (
        "sex-1430-atividades",
        "sexta",
        "14:30",
        "17:00",
        "Atividades",
        "Atividades",
        "workshops",
        False,
        None,
    ),
    (
        "sex-1500-palestra",
        "sexta",
        "15:00",
        "16:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sex-1600-palestra",
        "sexta",
        "16:00",
        "17:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sex-1700-palestra",
        "sexta",
        "17:00",
        "18:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sex-1900-jantar",
        "sexta",
        "19:00",
        "20:30",
        "Jantar",
        "Refeição",
        "encontro",
        False,
        None,
    ),
    (
        "sex-2100-dr-why",
        "sexta",
        "21:00",
        "23:00",
        "Dr Why",
        "Noite",
        "encontro",
        False,
        "dr-why",
    ),
    (
        "sex-0000-discoteca",
        "sexta",
        "00:00",
        "04:00",
        "Discoteca",
        "Noite",
        "encontro",
        False,
        None,
    ),
    (
        "sab-0900-palestra",
        "sabado",
        "09:00",
        "10:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sab-1000-palestra",
        "sabado",
        "10:00",
        "11:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sab-1100-palestra",
        "sabado",
        "11:00",
        "12:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sab-1200-almoco",
        "sabado",
        "12:00",
        "14:00",
        "Almoço",
        "Refeição",
        "encontro",
        False,
        None,
    ),
    (
        "sab-1430-atividades",
        "sabado",
        "14:30",
        "17:00",
        "Atividades",
        "Atividades",
        "workshops",
        False,
        None,
    ),
    (
        "sab-1500-palestra",
        "sabado",
        "15:00",
        "16:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sab-1600-palestra",
        "sabado",
        "16:00",
        "17:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sab-1700-palestra",
        "sabado",
        "17:00",
        "18:00",
        "Palestra",
        "Palestra",
        "palestras",
        False,
        None,
    ),
    (
        "sab-1900-jantar",
        "sabado",
        "19:00",
        "20:30",
        "Jantar",
        "Refeição",
        "encontro",
        False,
        None,
    ),
    (
        "sab-2130-peddy-paper",
        "sabado",
        "21:30",
        "22:30",
        "Peddy Paper",
        "Noite",
        "encontro",
        False,
        None,
    ),
    (
        "sab-2130-rally-tascas",
        "sabado",
        "21:30",
        "22:30",
        "Rally Tascas",
        "Noite",
        "encontro",
        True,
        None,
    ),
    (
        "dom-0900-atividades",
        "domingo",
        "09:00",
        "11:00",
        "Atividades",
        "Atividades",
        "encontro",
        False,
        None,
    ),
    (
        "dom-1130-almoco",
        "domingo",
        "11:30",
        "13:00",
        "Almoço",
        "Refeição",
        "encontro",
        False,
        None,
    ),
    (
        "dom-1300-tomas-banho",
        "domingo",
        "13:00",
        "14:00",
        "Tomás banho",
        "Social",
        "encontro",
        False,
        None,
    ),
    (
        "dom-1500-tertulia-de-encerramento",
        "domingo",
        "15:00",
        "17:00",
        "Tertúlia de encerramento",
        "Tertúlia",
        "palestras",
        False,
        None,
    ),
    (
        "dom-1700-entrega-de-premios",
        "domingo",
        "17:00",
        "18:00",
        "Entrega de prémios",
        "Encerramento",
        "encontro",
        False,
        None,
    ),
)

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


def _store(bind, slug: str) -> str:
    data = (DATA / f"{slug}.webp").read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    kept = bind.execute(
        sa.select(media.c.sha256).where(media.c.sha256 == digest)
    ).first()
    if kept is None:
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
    return digest


def upgrade() -> None:
    bind = op.get_bind()
    taken = bind.execute(
        sa.select(sa.literal(1)).select_from(items).where(items.c.kind == "agenda")
    ).first()
    if taken is not None:
        return
    for position, row in enumerate(AGENDA):
        key, day, start, end, title, kind, category, paid, slug = row
        value = {
            "day": day,
            "start": start,
            "end": end,
            "title": title,
            "kind": kind,
            "category": category,
            "location": None,
            "speaker": None,
            "company": None,
            "announce": None,
            "paid": paid,
            "hidden": False,
            "image": None if slug is None else _store(bind, slug),
        }
        bind.execute(
            sa.insert(items).values(
                kind="agenda",
                key=key,
                draft=value,
                live=value,
                position=position,
                published_at=sa.func.now(),
            )
        )


def downgrade() -> None:
    bind = op.get_bind()
    bind.execute(sa.delete(items).where(items.c.kind == "agenda"))
    used = set()
    for draft, live in bind.execute(sa.select(items.c.draft, items.c.live)):
        for value in (draft, live):
            if value and value.get("image"):
                used.add(value["image"])
    bind.execute(sa.delete(media).where(media.c.sha256.not_in(used)))
