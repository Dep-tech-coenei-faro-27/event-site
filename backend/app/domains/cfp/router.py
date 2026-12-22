from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.domains.admin.site_settings import get_setting
from app.domains.cfp.committee import list_members
from app.domains.cfp.schemas import CfpDatesRead, CommitteeMemberPublic

router = APIRouter(prefix="/cfp", tags=["cfp"])


@router.get("/dates", response_model=CfpDatesRead)
def read_dates(db: Session = Depends(get_db)) -> CfpDatesRead:
    """Public: the dates the Call for Papers page shows. The team changes them in the
    admin settings (``cfp_*``), without a deploy."""
    return CfpDatesRead(
        **{name: get_setting(db, f"cfp_{name}") for name in CfpDatesRead.model_fields}
    )


@router.get("/committee", response_model=list[CommitteeMemberPublic])
def read_committee(db: Session = Depends(get_db)) -> list:
    """Public: the committee the Call for Papers page shows, in its order. The team
    keeps it in the panel."""
    return list_members(db)
