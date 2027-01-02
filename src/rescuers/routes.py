"""Joining a search by its code, and what a rescuer's phone sends back.

A phone has no account. Joining gives it a token that works for these endpoints and that
one search only; signed-in people read what it sends.
"""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import AwareDatetime, BaseModel, Field

from src.auth.routes import Session
from src.incidents.routes import SignedIn
from src.rescuers import store
from src.sources.trails import TRAILS

router = APIRouter(prefix="/api/v1", tags=["rescuers"])

NO_CODE = "No search has that code. Check with the leader."
bearer = HTTPBearer(auto_error=False, scheme_name="Rescuer token")


async def joined_rescuer(
    session: Session,
    sent: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
) -> store.Rescuer:
    rescuer = await store.by_token(session, sent.credentials) if sent else None
    if rescuer is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Join the search again",
                            {"WWW-Authenticate": "Bearer"})
    return rescuer


Joined = Annotated[store.Rescuer, Depends(joined_rescuer)]


class Track(BaseModel):
    points: list[Any] = Field(max_length=store.BATCH)  # each is checked by itself


class Leaving(BaseModel):
    at: AwareDatetime | None = None


@router.post("/join")
async def join(body: store.Joining, session: Session) -> dict:
    try:
        search = await store.join(session, body)
    except LookupError:
        raise HTTPException(status.HTTP_409_CONFLICT, "That id is already in use") from None
    if search is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, NO_CODE)
    trail = TRAILS[search["trail"]]
    return {"search": {
        "id": search["id"],
        "trail": {"slug": trail.slug, "name": trail.name, "area": trail.area},
        **{key: search[key] for key in ("description", "seen_at", "lat", "lon")},
    }}


@router.post("/track")
async def track(body: Track, session: Session, rescuer: Joined) -> dict:
    accepted, dropped = await store.add_points(session, rescuer, body.points)
    return {"accepted": accepted, "dropped": dropped, "search_ended": rescuer.ended_at is not None}


@router.post("/leave", status_code=status.HTTP_204_NO_CONTENT)
async def leave(session: Session, rescuer: Joined, body: Leaving | None = None) -> None:
    await store.leave(session, rescuer.id, body.at if body else None)


async def known_search(search_id: UUID, session: Session) -> UUID:
    if not await store.search_exists(session, search_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown search")
    return search_id


KnownSearch = Annotated[UUID, Depends(known_search)]


@router.get("/searches/{search_id}/rescuers")
async def rescuers(_: SignedIn, search_id: KnownSearch, session: Session) -> list[dict]:
    return await store.list_rescuers(session, search_id)


@router.get("/searches/{search_id}/tracks")
async def tracks(_: SignedIn, search_id: KnownSearch, session: Session) -> dict:
    return await store.tracks(session, search_id)
