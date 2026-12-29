"""The images of the content: WebP only. The bytes are checked and kept exactly as sent
(no cropping, no converting): the quality is up to whoever sends them."""

import hashlib
import struct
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

# The parts of a WebP that draw it. Everything else (EXIF, XMP, anything unknown) says
# something about who took the picture, where and with what.
_DRAWING_CHUNKS = frozenset({b"VP8X", b"VP8 ", b"VP8L", b"ALPH", b"ICCP"})
_VP8X_METADATA_FLAGS = 0x08 | 0x04  # EXIF, XMP
_ORIENTATION_TAG = 0x0112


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


def without_metadata(data: bytes) -> bytes:
    """The same picture, without recompressing it, minus everything that does not draw
    it. ``data`` must be a whole still WebP (``read_webp`` checks it first)."""
    kept = bytearray()
    end = min(len(data), 8 + struct.unpack_from("<I", data, 4)[0])
    at = 12
    while at + 8 <= end:
        name, size = struct.unpack_from("<4sI", data, at)
        chunk = bytearray(data[at : at + 8 + size + size % 2])
        at += 8 + size + size % 2
        if name not in _DRAWING_CHUNKS:
            continue
        if name == b"VP8X":
            chunk[8] &= ~_VP8X_METADATA_FLAGS & 0xFF
        kept += chunk
    return b"RIFF" + struct.pack("<I", 4 + len(kept)) + b"WEBP" + bytes(kept)


def read_webp(stream: BinaryIO, *, strip_metadata: bool = False) -> WebP:
    """The whole image, refused if too big, not a WebP, animated or broken.

    ``strip_metadata`` is for pictures of people: the metadata is taken out. A picture
    that is only upright thanks to it is refused rather than shown sideways."""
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
                if strip_metadata and image.getexif().get(_ORIENTATION_TAG, 1) != 1:
                    raise ContentError(
                        "image_rotated",
                        "A fotografia está rodada pelos metadados. Exporta-a já "
                        "direita e envia outra vez.",
                        status.HTTP_422_UNPROCESSABLE_CONTENT,
                    )
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise too_big from None
    except (OSError, ValueError, SyntaxError):
        raise _not_webp() from None
    if strip_metadata:
        data = without_metadata(data)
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
