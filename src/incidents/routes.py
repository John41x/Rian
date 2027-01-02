"""The incident log of one trail. Anyone signed in may read it and add to it. Only leaders
say whether a report is a sighting, because that changes the chances."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from src.auth.routes import Session
from src.auth.users import User, UserRole, get_current_user
from src.incidents.log import (Incident, NewIncident, Sighting, add_incident, list_incidents,
                               set_sighting)
from src.sources.trails import TRAILS, Trail

router = APIRouter(prefix="/api/v1/trails/{slug}/incidents", tags=["incidents"])

SignedIn = Annotated[User, Depends(get_current_user)]


def known_trail(slug: str) -> Trail:
    if slug not in TRAILS:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown trail")
    return TRAILS[slug]


KnownTrail = Annotated[Trail, Depends(known_trail)]


class SightingChange(BaseModel):
    sighting: Sighting | None


def _must_lead(user: User) -> None:
    if user.role not in (UserRole.ADMIN, UserRole.LEADER):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only a search leader can do that")


@router.get("")
async def incidents(trail: KnownTrail, session: Session, _: SignedIn) -> list[Incident]:
    return await list_incidents(session, trail.slug)


@router.post("", status_code=status.HTTP_201_CREATED)
async def log_incident(body: NewIncident, trail: KnownTrail, session: Session,
                       user: SignedIn) -> Incident:
    if body.sighting:
        _must_lead(user)
    west, south, east, north = trail.bbox
    # Also refuses NaN and infinity, which no comparison accepts.
    if not (west <= body.lon <= east and south <= body.lat <= north):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That spot is outside this map")
    stored = await add_incident(session, trail.slug, body, user)
    if stored is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "That incident id is already in use")
    return stored


@router.put("/{incident_id}/sighting", status_code=status.HTTP_204_NO_CONTENT)
async def change_sighting(incident_id: UUID, body: SightingChange, trail: KnownTrail,
                          session: Session, user: SignedIn) -> None:
    _must_lead(user)
    if not await set_sighting(session, trail.slug, incident_id, body.sighting):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Unknown incident")
