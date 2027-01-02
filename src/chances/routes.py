"""Searches. Leaders start and end them; anyone signed in may read them."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status

from src.auth.routes import Session
from src.auth.users import User, UserRole, require_role
from src.chances.store import (NewSearch, Search, create_search, end_search, get_search,
                               open_search, search_areas)
from src.incidents.routes import KnownTrail, SignedIn
from src.sections.store import list_sections

router = APIRouter(prefix="/api/v1", tags=["searches"])

Leader = Annotated[User, Depends(require_role(UserRole.ADMIN, UserRole.LEADER))]
UNKNOWN = "Unknown search"


def _shown(search: Search, user: User) -> Search:
    """The code lets anyone holding it join, so only leaders are given it."""
    leads = user.role in (UserRole.ADMIN, UserRole.LEADER)
    return search if leads else search.model_copy(update={"join_code": None})


def _found(value):
    if value is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, UNKNOWN)
    return value


@router.post("/trails/{slug}/searches", status_code=status.HTTP_201_CREATED)
async def start(body: NewSearch, trail: KnownTrail, session: Session, user: Leader) -> Search:
    west, south, east, north = trail.bbox
    # Also refuses NaN and infinity, which no comparison accepts.
    if not (west <= body.lon <= east and south <= body.lat <= north):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That spot is outside this map")
    # Sent before: answer with what was started then.
    sent = await get_search(session, body.id)
    # Looked for first only to save working out a search that can't be stored.
    if sent is None and not await open_search(session, trail.slug):
        sections = (await list_sections(session, trail.slug))["features"]
        if not sections:
            raise HTTPException(503, "This trail's map isn't ready yet")
        stored = await create_search(session, trail.slug, body, user, trail.bbox, sections)
        sent = stored or await get_search(session, body.id)
    if sent and sent.trail == trail.slug:
        return _shown(sent, user)
    if sent:
        raise HTTPException(status.HTTP_409_CONFLICT, "That search id is already in use")
    raise HTTPException(status.HTTP_409_CONFLICT, "A search is already open for this trail")


@router.get("/trails/{slug}/searches/open")
async def current(trail: KnownTrail, session: Session, user: SignedIn) -> Search | None:
    found = await open_search(session, trail.slug)
    return found and _shown(found, user)


@router.get("/searches/{search_id}")
async def search(search_id: UUID, session: Session, user: SignedIn) -> Search:
    return _shown(_found(await get_search(session, search_id)), user)


@router.get("/searches/{search_id}/areas")
async def areas(search_id: UUID, session: Session, _: SignedIn, shapes: bool = True) -> dict:
    return _found(await search_areas(session, search_id, shapes))


@router.post("/searches/{search_id}/end")
async def end(search_id: UUID, session: Session, user: Leader) -> Search:
    return _shown(_found(await end_search(session, search_id)), user)
