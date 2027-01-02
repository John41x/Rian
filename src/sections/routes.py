"""The sections of one trail. Public, like the trail map they are cut from."""

from fastapi import APIRouter

from src.auth.routes import Session
from src.incidents.routes import KnownTrail
from src.sections.store import list_sections

router = APIRouter(prefix="/api/v1/trails/{slug}/sections", tags=["sections"])


@router.get("")
async def sections(trail: KnownTrail, session: Session) -> dict:
    return await list_sections(session, trail.slug)
