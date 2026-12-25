"""The public side of the files sent from the panel: ``GET /api/files/<name>.pdf``
(``/api/files/<folder>/<name>.pdf`` for one in a folder).

Nobody calls this by hand: the nginx of the site asks it for ``/<name>.pdf``. The
answer carries an ``ETag`` (the hash of the content) and ``no-cache``, so a browser or
the CDN checks again each time and gets a cheap ``304`` that never reads the bytes; a
replaced file shows at once.
"""

import re

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.domains.admin.files import RESERVED_FOLDERS, SEGMENT
from app.domains.admin.models import PublicFile

router = APIRouter(prefix="/files", tags=["files"])

FILENAME = re.compile(rf"^(?:(?P<folder>{SEGMENT})/)?(?P<base>{SEGMENT})\.pdf$")


def _matches(header: str | None, etag: str) -> bool:
    if not header:
        return False
    return header.strip() == "*" or any(
        candidate.strip().removeprefix("W/") == etag for candidate in header.split(",")
    )


@router.api_route("/{filename:path}", methods=["GET", "HEAD"], include_in_schema=False)
def serve_file(
    filename: str, request: Request, db: Session = Depends(get_db)
) -> Response:
    found = FILENAME.fullmatch(filename)
    if found is None or found["folder"] in RESERVED_FOLDERS:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    name = filename.removesuffix(".pdf")
    meta = db.execute(
        select(PublicFile.sha256, PublicFile.size_bytes).where(PublicFile.name == name)
    ).first()
    if meta is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    etag = f'"{meta.sha256}"'
    headers = {
        "ETag": etag,
        "Cache-Control": "no-cache",
        "Content-Disposition": f'inline; filename="{found["base"]}.pdf"',
    }
    if _matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    if request.method == "HEAD":
        headers["Content-Length"] = str(meta.size_bytes)
        return Response(media_type="application/pdf", headers=headers)
    data = db.scalar(select(PublicFile.data).where(PublicFile.name == name))
    if data is None:  # deleted between the two reads
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    return Response(content=data, media_type="application/pdf", headers=headers)
