"""give each activity its icon

The page chose the drawing of an activity without an image by words of its title and
type. The panel chooses it now, so each moment already there gets, as ``icon``, the one
it was showing. Talks and workshops showed the silhouette and keep showing it. No
change of schema.

Revision ID: b7d2e9f4a1c6
Revises: a8c4e1f7b3d9
Create Date: 2026-12-26 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b7d2e9f4a1c6"
down_revision: str | None = "a8c4e1f7b3d9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DOC = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")
items = sa.table(
    "content_items",
    sa.column("id", sa.Integer),
    sa.column("kind", sa.String),
    sa.column("draft", DOC),
    sa.column("live", DOC),
)


def _icon(value: dict) -> str | None:
    """What the page was drawing, in the order it looked."""
    if value["category"] != "encontro":
        return None
    title = value["title"].lower()

    def says(*words: str) -> bool:
        return any(word in title for word in words)

    if says("prémios"):
        return "trophy"
    if value["kind"] == "Refeição":
        return "meal"
    if says("banho"):
        return "shower"
    if says("pistas", "peddy"):
        return "route"
    if says("tascas"):
        return "toast"
    if says("boas-vindas"):
        return "welcome"
    if says("arraial", "discoteca"):
        return "music"
    if value["kind"] == "Tertúlia":
        return "discussion"
    return "activity"


def _rewrite(change) -> None:
    bind = op.get_bind()
    rows = bind.execute(
        sa.select(items.c.id, items.c.draft, items.c.live).where(
            items.c.kind == "agenda"
        )
    ).all()
    for row_id, draft, live in rows:
        bind.execute(
            sa.update(items)
            .where(items.c.id == row_id)
            .values(draft=change(draft), live=None if live is None else change(live))
        )


def upgrade() -> None:
    _rewrite(lambda value: {**value, "icon": _icon(value)})


def downgrade() -> None:
    _rewrite(lambda value: {k: v for k, v in value.items() if k != "icon"})
