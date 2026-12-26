"""The public side of the content the team keeps from the panel."""

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.domains.content.agenda import live_agenda
from app.domains.content.models import ContentItem, MediaAsset
from app.domains.content.partners import live_partners
from app.domains.content.schemas import AgendaTimetable, PartnerPublic, TeamPublic
from app.domains.content.team import read_team as read_team_content

router = APIRouter(prefix="/content", tags=["content"])


@router.get("/parceiros", response_model=list[PartnerPublic])
def read_partners(response: Response, db: Session = Depends(get_db)) -> list:
    """Public: the partners and sponsors, by tier, in the order the team chose.
    ``no-cache``: what is saved in the panel shows at once."""
    response.headers["Cache-Control"] = "no-cache"
    return live_partners(db)


@router.get("/equipa", response_model=TeamPublic)
def read_team(response: Response, db: Session = Depends(get_db)) -> dict:
    """Public: the order of the departments and the people, as the team page shows
    them. ``no-cache``: what is saved in the panel shows at once."""
    response.headers["Cache-Control"] = "no-cache"
    departments, members = read_team_content(db, ContentItem.live)
    return {
        "departments": departments,
        "members": [member.model_dump() for member in members],
    }


@router.get("/agenda", response_model=AgendaTimetable)
def read_agenda(response: Response, db: Session = Depends(get_db)) -> dict:
    """Public: the programme, without what the team hid. ``no-cache``: what is saved
    in the panel shows at once."""
    response.headers["Cache-Control"] = "no-cache"
    return {"sessions": live_agenda(db)}


@router.get("/media/{sha256}.webp", include_in_schema=False)
def read_image(sha256: str, db: Session = Depends(get_db)) -> Response:
    """The address is the hash of the content, so it can be kept forever."""
    data = db.scalar(select(MediaAsset.data).where(MediaAsset.sha256 == sha256))
    if data is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    return Response(
        content=data,
        media_type="image/webp",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )
