"""What the pieces of the content have in common: clean text, the address of an image,
reading the rows of a kind and its groups (the tiers, the departments), saving (which
publishes) and putting a list in a new order."""

import unicodedata
from collections.abc import Callable
from datetime import UTC, datetime

from fastapi import status
from sqlalchemy import ColumnElement, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from app.core.config import settings
from app.domains.content import images
from app.domains.content.errors import ContentError
from app.domains.content.models import ContentItem, MediaAsset
from app.domains.users.models import User


def image_url(sha256: str) -> str:
    return f"{settings.API_V1_PREFIX}/content/media/{sha256}.webp"


def clean_line(value: str, *, max_length: int, code: str, message: str) -> str:
    """One line of text: single spaces, not empty, no control or invisible chars."""
    text = " ".join(value.split())
    if (
        not text
        or len(text) > max_length
        or any(unicodedata.category(c) in ("Cc", "Cf", "Cs") for c in text)
    ):
        raise ContentError(code, message, status.HTTP_422_UNPROCESSABLE_CONTENT)
    return text


def optional_line(
    value: str | None, *, max_length: int, code: str, message: str
) -> str | None:
    """Like ``clean_line``, but ``None`` if there is nothing to say."""
    if value is None or not value.strip():
        return None
    return clean_line(value, max_length=max_length, code=code, message=message)


def rows_with_images(
    db: Session,
    kind: str,
    version: InstrumentedAttribute,
    *where: ColumnElement[bool],
) -> list[tuple[ContentItem, str | None]]:
    """The rows of ``kind`` with the hash of their image in ``version``, if any. One
    statement for both: a save between two would drop the old image of a row already
    read."""
    return list(
        db.execute(
            select(ContentItem, MediaAsset.sha256)
            .outerjoin(MediaAsset, MediaAsset.sha256 == version["image"].as_string())
            .where(ContentItem.kind == kind, *where)
            .execution_options(populate_existing=True)
        ).tuples()
    )


def rows_of(db: Session, kind: str) -> list[ContentItem]:
    """The rows of ``kind``, by position, as they are in the database now."""
    return list(
        db.scalars(
            select(ContentItem)
            .where(ContentItem.kind == kind)
            .order_by(ContentItem.position, ContentItem.id)
            .execution_options(populate_existing=True)
        )
    )


def find(
    rows: list[ContentItem], item_id: int, missing: Callable[[], ContentError]
) -> ContentItem:
    """The row with that id, or the refusal ``missing`` makes."""
    row = next((r for r in rows if r.id == item_id), None)
    if row is None:
        raise missing()
    return row


def change_image(
    db: Session,
    value: dict,
    image: images.WebP | None,
    *,
    remove: bool = False,
    actor_id: int,
) -> bool:
    """Put the new ``image`` in ``value`` or, with ``remove``, take away the one it
    has; ``False`` if nothing changes."""
    if image is not None:
        digest = images.store(db, image, actor_id)
    elif remove:
        digest = None
    else:
        return False
    if digest == value.get("image"):
        return False
    value["image"] = digest
    return True


def in_group(rows: list[ContentItem], field: str, group: str) -> list[ContentItem]:
    return [r for r in rows if r.draft[field] == group]


def next_position(rows: list[ContentItem]) -> int:
    """The position after the last of ``rows``."""
    return max((r.position for r in rows), default=-1) + 1


def save(row: ContentItem, value: dict, actor: User) -> None:
    """Saving publishes: there is no separate draft yet."""
    now = datetime.now(UTC)
    row.draft = dict(value)
    row.live = dict(value)
    row.updated_by_id = actor.id
    row.updated_at = now
    row.published_at = now


def reorder(rows: list[ContentItem], ids: list[int], actor: User) -> bool:
    """Put ``rows`` (in their order) in the order of ``ids``; ``False`` if already
    so. ``ids`` must name exactly those rows, so that an order made from an old list
    is refused instead of losing one."""
    current = [r.id for r in rows]
    if sorted(current) != sorted(ids):
        raise ContentError(
            "order_outdated",
            "A lista mudou entretanto. Atualiza a página e tenta outra vez.",
            status.HTTP_409_CONFLICT,
        )
    if current == ids:
        return False
    by_id = {r.id: r for r in rows}
    for position, item_id in enumerate(ids):
        row = by_id[item_id]
        if row.position != position:
            row.position = position
            save(row, row.draft, actor)
    return True
