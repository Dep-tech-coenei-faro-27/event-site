"""import the team of the site

The people that came built into the site become rows of ``content_items`` (kind
``member``), with their photos in ``media_assets`` (from ``alembic/data/team``), and the
order of the departments one row of its own. Only when there is no member yet. No change
of schema.

Revision ID: f3a9c1d7e5b2
Revises: e7b2f5a0d948
Create Date: 2026-12-26 00:00:00.000000

"""

import hashlib
import uuid
from collections.abc import Sequence
from io import BytesIO
from pathlib import Path

import sqlalchemy as sa
from PIL import Image
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f3a9c1d7e5b2"
down_revision: str | None = "e7b2f5a0d948"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DATA = Path(__file__).resolve().parents[1] / "data" / "team"
DOC = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")

# (name, role, photo), in the order of the page.
TEAM = {
    "direcao": (
        ("David Gonçalves", "Presidente", "david-goncalves"),
        ("Diogo Almeida", "Vice-Presidente", None),
        ("David Rodrigues", "Tesoureiro", "david-rodrigues"),
        ("Afonso Bitoque", "Administrador", "afonso-bitoque"),
        ("Raquel Nunes", "Coordenadora LEI", None),
        ("Afonso", "Coordenador LESTI", "afonso"),
        ("Rian Sabarense", "Coordenador EEC", "ryan"),
        ("David Silvestre", "Secretário", None),
        ("Carolina Pires", "Secretária", None),
    ),
    "marketing": (
        ("Hugo Pinto", None, None),
        ("João Pedro", None, "joao"),
        ("Inês Campelo", None, None),
        ("Afonso Amador", None, None),
        ("Bruno Horta", None, None),
    ),
    "atividades": (
        ("Leonardo Cantachini", "Diretor", None),
        ("Afonso Francisco", None, None),
        ("Simão Reis", None, None),
        ("Rodrigo Silva", None, None),
        ("Rodrigo Linhas", None, "rodrigo-linhas"),
        ("Gonçalo Santinho", None, "goncalo-santinho"),
        ("Pedro Salgueiro", None, "pedro-salgueiro"),
    ),
    "tecnologia": (
        ("Francisco Melo", "Diretor", "francisco-melo"),
        ("Martim Neves", None, "martim-neves"),
        ("Diogo Carvalho", None, "diogo-carvalho"),
        ("Leo Souza", None, "leo-souza"),
        ("Guilherme Guerreiro", None, "guilherme-guerreiro"),
        ("Miguel Alvito", None, "miguel-alvito"),
        ("Gabriel Vaz", None, None),
        ("Alexandre Guerreiro", None, "alexandre-guerreiro"),
        ("Diogo Almeida", None, "diogo-almeida2"),
    ),
    "comercial": (
        ("Mohammed Rohaim", "Diretor", None),
        ("Matilde Saldanha", None, "matilde-saldanha"),
        ("Duarte Cunha", None, None),
        ("Tarsila Krigger", None, None),
    ),
    "logistica": (
        ("Ricardo Vicente", None, None),
        ("João Batista", None, "joao-baptista"),
        ("Francisco Afonso", None, "francisco-afonso"),
        ("Tiago Lino", None, "tiago-lino"),
        ("Lara", None, None),
        ("Rafael Simão", None, None),
        ("Guilherme Bacoco", None, None),
        ("Beatriz Mateia", None, "beatriz-mateia"),
        ("Bárbara Pereira", "Diretora", "barbara-pereira"),
        ("Bruno Brás", None, "bruno-bras"),
    ),
}

items = sa.table(
    "content_items",
    sa.column("id", sa.Integer),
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


def _insert(bind, kind: str, key: str, value: dict, position: int) -> None:
    bind.execute(
        sa.insert(items).values(
            kind=kind,
            key=key,
            draft=value,
            live=value,
            position=position,
            published_at=sa.func.now(),
        )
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
        sa.select(sa.literal(1)).select_from(items).where(items.c.kind == "member")
    ).first()
    if taken is not None:
        return
    for department, people in TEAM.items():
        for position, (name, role, slug) in enumerate(people):
            value = {
                "name": name,
                "role": role,
                "department": department,
                "image": None if slug is None else _store(bind, slug),
            }
            _insert(bind, "member", uuid.uuid4().hex, value, position)
    _insert(bind, "team_order", "departments", {"order": list(TEAM)}, 0)


def downgrade() -> None:
    bind = op.get_bind()
    kinds = items.c.kind.in_(("member", "team_order"))
    bind.execute(sa.delete(items).where(kinds))
    used = set()
    for draft, live in bind.execute(sa.select(items.c.draft, items.c.live)):
        for value in (draft, live):
            if value and value.get("image"):
                used.add(value["image"])
    bind.execute(sa.delete(media).where(media.c.sha256.not_in(used)))
