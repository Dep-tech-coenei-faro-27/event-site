"""The partners and sponsors of the site, kept from the panel. Every change writes its
audit entry in the same transaction; the caller commits."""

import unicodedata
import uuid
from datetime import UTC, datetime

from fastapi import status
from sqlalchemy import ColumnElement, select
from sqlalchemy.orm import InstrumentedAttribute, Session

from app.core.config import settings
from app.core.text import plain
from app.db.locks import lock_until_commit
from app.domains.admin.audit import AuditAction, AuditDetailError, check_detail, record
from app.domains.content import images
from app.domains.content.errors import ContentError
from app.domains.content.models import ContentItem, MediaAsset
from app.domains.content.schemas import (
    NAME_MAX_LENGTH,
    TIERS,
    PartnerRead,
)
from app.domains.users.models import User

KIND = "partner"
MAX_PARTNERS = 100


def image_url(sha256: str) -> str:
    return f"{settings.API_V1_PREFIX}/content/media/{sha256}.webp"


def clean_name(value: str) -> str:
    """Single spaces, no control or invisible characters."""
    name = " ".join(value.split())
    if (
        not name
        or len(name) > NAME_MAX_LENGTH
        or any(unicodedata.category(c) in ("Cc", "Cf", "Cs") for c in name)
    ):
        raise ContentError(
            "partner_name_invalid",
            f"Escreve o nome, até {NAME_MAX_LENGTH} caracteres.",
            status.HTTP_422_UNPROCESSABLE_CONTENT,
        )
    return name


def _rows(db: Session) -> list[ContentItem]:
    """In the order of the site: by tier, then by position."""
    rows = db.scalars(
        select(ContentItem)
        .where(ContentItem.kind == KIND)
        .execution_options(populate_existing=True)
    ).all()
    return sorted(rows, key=lambda r: (TIERS.index(r.draft["tier"]), r.position, r.id))


def _read(
    db: Session, version: InstrumentedAttribute, *where: ColumnElement[bool]
) -> list[PartnerRead]:
    """The companies as ``version`` (draft or live) has them, by tier and position.

    One statement for the companies and the size of their logos: a save between two
    would drop the old logo of a company already read."""
    found = db.execute(
        select(ContentItem, MediaAsset.width, MediaAsset.height)
        .join(MediaAsset, MediaAsset.sha256 == version["image"].as_string())
        .where(ContentItem.kind == KIND, *where)
        .execution_options(populate_existing=True)
    ).all()
    partners = []
    for row, width, height in found:
        value = getattr(row, version.key)
        partner = PartnerRead(
            id=row.id,
            name=value["name"],
            tier=value["tier"],
            image_url=image_url(value["image"]),
            width=width,
            height=height,
            updated_at=row.updated_at,
        )
        partners.append((TIERS.index(partner.tier), row.position, row.id, partner))
    return [partner for *_, partner in sorted(partners, key=lambda p: p[:3])]


def list_partners(db: Session) -> list[PartnerRead]:
    """What the panel shows."""
    return _read(db, ContentItem.draft)


def live_partners(db: Session) -> list[PartnerRead]:
    """What the site shows."""
    return _read(db, ContentItem.live)


def read_one(db: Session, partner_id: int) -> PartnerRead:
    found = _read(db, ContentItem.draft, ContentItem.id == partner_id)
    if not found:
        raise _not_found()
    return found[0]


def _not_found() -> ContentError:
    return ContentError("partner_not_found", "Essa empresa não está na lista.", 404)


def _find(rows: list[ContentItem], partner_id: int) -> ContentItem:
    for row in rows:
        if row.id == partner_id:
            return row
    raise _not_found()


def _refuse_duplicate(rows: list[ContentItem], name: str, own_id: int | None) -> None:
    if any(r.id != own_id and plain(r.draft["name"]) == plain(name) for r in rows):
        raise ContentError(
            "partner_exists", "Já existe uma empresa com esse nome.", 409
        )


def _last_position(rows: list[ContentItem], tier: str) -> int:
    return max((r.position for r in rows if r.draft["tier"] == tier), default=-1)


def _save(row: ContentItem, value: dict, actor: User) -> None:
    """Saving publishes: there is no separate draft yet."""
    now = datetime.now(UTC)
    row.draft = dict(value)
    row.live = dict(value)
    row.updated_by_id = actor.id
    row.updated_at = now
    row.published_at = now


def _named(name: str) -> dict:
    """The name of the company in the log, unless it looks like personal data (a long
    number, an address), which the log refuses: then the id of the row is enough."""
    try:
        return check_detail({"name": name})
    except AuditDetailError:
        return {}


def add_partner(
    db: Session, *, actor: User, name: str, tier: str, image: images.WebP
) -> ContentItem:
    lock_until_commit(db, "content")
    rows = _rows(db)
    if len(rows) >= MAX_PARTNERS:
        raise ContentError("partners_full", "A lista está cheia.", 409)
    _refuse_duplicate(rows, name, own_id=None)
    row = ContentItem(
        kind=KIND, key=uuid.uuid4().hex, position=_last_position(rows, tier) + 1
    )
    _save(
        row,
        {"name": name, "tier": tier, "image": images.store(db, image, actor.id)},
        actor,
    )
    db.add(row)
    db.flush()
    record(
        db,
        AuditAction.CONTENT_PARTNER_ADD,
        actor=actor,
        target_type="partner",
        target_id=row.id,
        detail={**_named(name), "tier": tier},
    )
    return row


def update_partner(
    db: Session,
    *,
    actor: User,
    partner_id: int,
    name: str | None,
    tier: str | None,
    image: images.WebP | None,
) -> ContentItem:
    """Change what was sent; nothing different changes nothing and leaves no entry. A
    new tier puts the company at the end of it."""
    lock_until_commit(db, "content")
    rows = _rows(db)
    row = _find(rows, partner_id)
    value = dict(row.draft)
    changed = []
    if name is not None and name != value["name"]:
        _refuse_duplicate(rows, name, own_id=partner_id)
        value["name"] = name
        changed.append("name")
    if tier is not None and tier != value["tier"]:
        row.position = _last_position(rows, tier) + 1
        value["tier"] = tier
        changed.append("tier")
    if image is not None:
        digest = images.store(db, image, actor.id)
        if digest != value["image"]:
            value["image"] = digest
            changed.append("image")
    if not changed:
        return row
    _save(row, value, actor)
    db.flush()
    images.drop_unused(db)
    record(
        db,
        AuditAction.CONTENT_PARTNER_UPDATE,
        actor=actor,
        target_type="partner",
        target_id=partner_id,
        detail={**_named(value["name"]), "tier": value["tier"], "changed": changed},
    )
    return row


def remove_partner(db: Session, *, actor: User, partner_id: int) -> None:
    lock_until_commit(db, "content")
    row = _find(_rows(db), partner_id)
    name, tier = row.draft["name"], row.draft["tier"]
    db.delete(row)
    db.flush()
    images.drop_unused(db)
    record(
        db,
        AuditAction.CONTENT_PARTNER_REMOVE,
        actor=actor,
        target_type="partner",
        target_id=partner_id,
        detail={**_named(name), "tier": tier},
    )


def reorder_tier(db: Session, *, actor: User, tier: str, ids: list[int]) -> None:
    """The new order of one tier. It must name exactly the companies that are in it, so
    that an order made from an old list is refused instead of losing one."""
    lock_until_commit(db, "content")
    rows = [r for r in _rows(db) if r.draft["tier"] == tier]
    current = [r.id for r in rows]
    if sorted(current) != sorted(ids):
        raise ContentError(
            "order_outdated",
            "A lista mudou entretanto. Atualiza a página e tenta outra vez.",
            409,
        )
    if current == ids:
        return
    by_id = {r.id: r for r in rows}
    for position, partner_id in enumerate(ids):
        row = by_id[partner_id]
        if row.position != position:
            row.position = position
            _save(row, row.draft, actor)
    db.flush()
    record(
        db,
        AuditAction.CONTENT_PARTNER_REORDER,
        actor=actor,
        target_type="partner_tier",
        target_id=tier,
        detail={"tier": tier, "count": len(ids)},
    )
