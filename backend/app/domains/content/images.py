"""The images of the content: WebP only. The bytes are checked and kept exactly as sent
(no cropping, no converting): the quality is up to whoever sends them."""

import hashlib
import warnings
from dataclasses import dataclass
from io import BytesIO
from typing import BinaryIO

from fastapi import status
from PIL import Image
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.domains.content.errors import ContentError
from app.domains.content.models import ContentItem, MediaAsset

# Well inside the size limit of a request (``MAX_REQUEST_BYTES`` and the nginx).
MAX_BYTES = 500 * 1024
MAX_SIDE = 2000


@dataclass(frozen=True)
class WebP:
    data: bytes
    width: int
    height: int


def _not_webp() -> ContentError:
    return ContentError(
        "not_a_webp",
        "Só se aceitam imagens WebP.",
        status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
    )


def read_webp(stream: BinaryIO) -> WebP:
    """The whole image, refused if too big, not a WebP, animated or broken."""
    data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ContentError(
            "image_too_large",
            f"A imagem passa o máximo de {MAX_BYTES // 1024} KB.",
            status.HTTP_413_CONTENT_TOO_LARGE,
        )
    if data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        raise _not_webp()
    too_big = ContentError(
        "image_dimensions",
        f"A imagem não pode passar {MAX_SIDE} píxeis de lado.",
        status.HTTP_422_UNPROCESSABLE_CONTENT,
    )
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(data), formats=["WEBP"]) as image:
                width, height = image.size
                if width > MAX_SIDE or height > MAX_SIDE:
                    raise too_big
                if getattr(image, "is_animated", False):
                    raise ContentError(
                        "image_animated",
                        "A imagem não pode ser animada.",
                        status.HTTP_422_UNPROCESSABLE_CONTENT,
                    )
                image.load()
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise too_big from None
    except (OSError, ValueError, SyntaxError):
        raise _not_webp() from None
    return WebP(data=data, width=width, height=height)


def store(db: Session, image: WebP, uploaded_by_id: int | None) -> str:
    """Keep the image (once, however often it is sent) and return its hash."""
    digest = hashlib.sha256(image.data).hexdigest()
    if db.scalar(select(MediaAsset.id).where(MediaAsset.sha256 == digest)) is None:
        db.add(
            MediaAsset(
                sha256=digest,
                mime="image/webp",
                size_bytes=len(image.data),
                width=image.width,
                height=image.height,
                data=image.data,
                uploaded_by_id=uploaded_by_id,
            )
        )
        db.flush()
    return digest


def drop_unused(db: Session) -> None:
    """Delete the images no item points to any more."""
    used = set()
    for draft, live in db.execute(select(ContentItem.draft, ContentItem.live)):
        for value in (draft, live):
            if value and value.get("image"):
                used.add(value["image"])
    db.execute(delete(MediaAsset).where(MediaAsset.sha256.not_in(used)))
