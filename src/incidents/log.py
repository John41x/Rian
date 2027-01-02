"""Incidents and their queries."""

from datetime import datetime, timedelta, timezone
from typing import Any, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, field_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.users import User

# A phone or laptop clock can run a little fast.
CLOCK_SLACK = timedelta(minutes=1)


Sighting = Literal["maybe", "probably", "certain"]


class NewIncident(BaseModel):
    """What a person sends. Who logged it and when are not theirs to set."""

    id: UUID  # made by the sender, so that sending again can't log it twice
    report: str
    reported_by: str | None = None
    occurred_at: AwareDatetime
    lat: float
    lon: float
    sighting: Sighting | None = None  # of the missing person, and how sure the leader is

    @field_validator("report")
    @classmethod
    def _report(cls, report: str) -> str:
        report = report.replace("\x00", "").strip()
        if not report:
            raise ValueError("Enter what was reported")
        if len(report) > 500:
            raise ValueError("The report can be at most 500 characters")
        return report

    @field_validator("reported_by")
    @classmethod
    def _reported_by(cls, name: str | None) -> str | None:
        name = (name or "").replace("\x00", "").strip()
        if len(name) > 80:
            raise ValueError("The name can be at most 80 characters")
        return name or None

    @field_validator("occurred_at")
    @classmethod
    def _not_in_the_future(cls, occurred_at: datetime) -> datetime:
        if occurred_at > datetime.now(timezone.utc) + CLOCK_SLACK:
            raise ValueError("That time is in the future")
        return occurred_at


class Incident(BaseModel):
    id: UUID
    report: str
    reported_by: str | None
    occurred_at: datetime
    lat: float
    lon: float
    sighting: Sighting | None
    logged_by: str  # full name, or email when there is none
    logged_at: datetime


COLUMNS = ("i.id, i.report, i.reported_by, i.occurred_at, ST_Y(i.location) AS lat, "
           "ST_X(i.location) AS lon, i.sighting, i.logged_at")


def _incident(row: Any, logged_by: str) -> Incident:
    return Incident(**{**row, "logged_by": logged_by})


async def list_incidents(session: AsyncSession, trail: str) -> list[Incident]:
    """Newest event first."""
    result = await session.execute(
        text(f"SELECT {COLUMNS}, COALESCE(NULLIF(u.full_name, ''), u.email) AS logger "
             "FROM incidents i JOIN users u ON u.id = i.logged_by WHERE i.trail = :trail "
             "ORDER BY i.occurred_at DESC, i.logged_at DESC"),
        {"trail": trail},
    )
    return [_incident(row, row["logger"]) for row in result.mappings()]


async def _chances_are_old(session: AsyncSession, trail: str) -> None:
    """So that the next look at an open search works them out again."""
    await session.execute(text(
        "UPDATE searches SET computed_at = started_at - interval '1 hour' "
        "WHERE trail = :trail AND ended_at IS NULL"), {"trail": trail})


async def list_sightings(session: AsyncSession, trail: str) -> list[dict[str, Any]]:
    result = await session.execute(text(
        f"SELECT {COLUMNS} FROM incidents i WHERE i.trail = :trail AND i.sighting IS NOT NULL "
        "ORDER BY i.occurred_at, i.id"), {"trail": trail})
    return [dict(row) for row in result.mappings()]


async def set_sighting(session: AsyncSession, trail: str, incident_id: UUID,
                       sighting: str | None) -> bool:
    """False when there is no such incident."""
    found = await session.execute(text(
        "UPDATE incidents SET sighting = :sighting WHERE id = :id AND trail = :trail RETURNING id"),
        {"sighting": sighting, "id": incident_id, "trail": trail})
    if found.first() is None:
        return False
    await _chances_are_old(session, trail)
    await session.commit()
    return True


async def add_incident(session: AsyncSession, trail: str, new: NewIncident,
                       user: User) -> Incident | None:
    """The stored incident, or None when the id belongs to another person or trail."""
    values = {**new.model_dump(), "trail": trail, "logged_by": user.id}
    result = await session.execute(
        text("INSERT INTO incidents AS i "
             "(id, trail, report, reported_by, occurred_at, location, sighting, logged_by) "
             "VALUES (:id, :trail, :report, :reported_by, :occurred_at, "
             "ST_SetSRID(ST_MakePoint(:lon, :lat), 4326), :sighting, :logged_by) "
             f"ON CONFLICT (id) DO NOTHING RETURNING {COLUMNS}"),
        values,
    )
    row = result.mappings().first()
    if row and new.sighting:
        await _chances_are_old(session, trail)
    await session.commit()
    if row is None:  # sent before: answer with what was stored then
        result = await session.execute(
            text(f"SELECT {COLUMNS} FROM incidents i "
                 "WHERE i.id = :id AND i.trail = :trail AND i.logged_by = :logged_by"),
            values,
        )
        row = result.mappings().first()
    return _incident(row, user.full_name or user.email) if row else None
