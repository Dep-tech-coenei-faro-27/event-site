from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    DateTime,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, deferred, mapped_column

from app.db.base import Base

_ID_TYPE = BigInteger().with_variant(Integer, "sqlite")
_JSON_TYPE = JSON().with_variant(JSONB, "postgresql")


class ContentItem(Base):
    """A piece of the site that the team changes from the panel (for now, the partners).
    What is stored is public: only what the site shows.

    ``draft`` is what the panel edits and ``live`` what the site reads; today saving
    writes both, so a change shows at once. ``key`` never changes once created.
    """

    __tablename__ = "content_items"
    __table_args__ = (
        UniqueConstraint("kind", "key", name="uq_content_items_kind_key"),
    )

    id: Mapped[int] = mapped_column(_ID_TYPE, primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    key: Mapped[str] = mapped_column(String(64), nullable=False)
    draft: Mapped[dict] = mapped_column(_JSON_TYPE, nullable=False)
    live: Mapped[dict | None] = mapped_column(_JSON_TYPE, nullable=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    updated_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    published_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class MediaAsset(Base):
    """An image of the content, addressed by the hash of its bytes, which live here
    like the public files: nothing on disk to keep and back up."""

    __tablename__ = "media_assets"

    id: Mapped[int] = mapped_column(_ID_TYPE, primary_key=True)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    mime: Mapped[str] = mapped_column(String(32), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    width: Mapped[int] = mapped_column(Integer, nullable=False)
    height: Mapped[int] = mapped_column(Integer, nullable=False)
    data: Mapped[bytes] = deferred(mapped_column(LargeBinary, nullable=False))
    uploaded_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
