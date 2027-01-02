"""Sending a rescuer to an area, and what they report back.

Everything that changes one person's state locks their row first, so that two leaders,
or a report and a cancel, take turns.
"""

from __future__ import annotations

import json
from typing import Any
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field, ValidationError, field_validator
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from src.incidents.log import CLOCK_SLACK
from src.rescuers.store import Rescuer, real_time

REPORT_BATCH = 100
OPEN = "a.searched_at IS NULL AND a.declined_at IS NULL AND a.cancelled_at IS NULL"
SELECT = (
    "SELECT a.id, a.search_id, a.rescuer_id, a.area_id, s.name AS area_name, a.sent_at, "
    "a.heading_at, a.arrived_at, a.searched_at, a.declined_at, a.cancelled_at "
    "FROM assignments a JOIN search_areas s ON s.search_id = a.search_id AND s.id = a.area_id "
)


class Refused(Exception):
    """Can't be done as things stand. The message is for the leader."""


class NewAssignment(BaseModel):
    id: UUID  # made by the website, so that sending again can't send twice
    rescuer_id: UUID
    area_id: UUID


class Report(BaseModel):
    id: UUID
    kind: str = Field(pattern="^(heading|arrived|searched|cant_go|found)$")
    at: AwareDatetime  # when they said it, by the phone
    assignment_id: UUID | None = None
    lat: float | None = Field(None, ge=-90, le=90, allow_inf_nan=False)
    lon: float | None = Field(None, ge=-180, le=180, allow_inf_nan=False)
    accuracy_m: float | None = Field(None, ge=0, le=100_000, allow_inf_nan=False)

    _real = field_validator("at")(real_time)


async def _lock(session: AsyncSession, rescuer_id: UUID) -> Any:
    # NO KEY, so a phone can go on adding track points meanwhile.
    return (await session.execute(text(
        "SELECT search_id, name, left_at FROM rescuers WHERE id = :id FOR NO KEY UPDATE"),
        {"id": rescuer_id})).mappings().first()


async def _assignment(session: AsyncSession, assignment_id: UUID) -> dict | None:
    row = (await session.execute(text(SELECT + "WHERE a.id = :id"),
                                 {"id": assignment_id})).mappings().first()
    return dict(row) if row else None


async def send(session: AsyncSession, search_id: UUID, new: NewAssignment, user_id: UUID) -> dict:
    """The assignment. Raises LookupError for someone or somewhere not in this search."""
    # Held until commit, so the search can't end between the check and the insert.
    search = (await session.execute(text(
        "SELECT ended_at FROM searches WHERE id = :id FOR SHARE"),
        {"id": search_id})).mappings().first()
    person = await _lock(session, new.rescuer_id)
    if search is None or person is None or person["search_id"] != search_id:
        raise LookupError("That person isn't in this search")
    asked = (search_id, new.rescuer_id, new.area_id)
    before = await _assignment(session, new.id)
    if before is None:
        area = await session.execute(text(
            "SELECT 1 FROM search_areas WHERE search_id = :search AND id = :area"),
            {"search": search_id, "area": new.area_id})
        if area.first() is None:
            raise LookupError("That area isn't in this search")
        if search["ended_at"]:
            raise Refused("This search has ended.")
        if person["left_at"]:
            raise Refused(f"{person['name']} has left the search.")
        busy = (await session.execute(text(
            SELECT + f"WHERE a.rescuer_id = :id AND {OPEN}"),
            {"id": new.rescuer_id})).mappings().first()
        if busy:
            doing = "searching" if busy["arrived_at"] else "going to"
            raise Refused(f"{person['name']} is already {doing} {busy['area_name']}.")
        await session.execute(text(
            "INSERT INTO assignments (id, search_id, rescuer_id, area_id, sent_by) "
            "VALUES (:id, :search, :rescuer, :area, :user) ON CONFLICT (id) DO NOTHING"),
            {"id": new.id, "search": search_id, "rescuer": new.rescuer_id, "area": new.area_id,
             "user": user_id})
        before = await _assignment(session, new.id)
        await session.commit()
    if (before["search_id"], before["rescuer_id"], before["area_id"]) != asked:
        raise Refused("That id is already in use.")
    return before


async def cancel(session: AsyncSession, assignment_id: UUID) -> dict | None:
    """Cancelling one that is over changes nothing."""
    found = await _assignment(session, assignment_id)
    if found is None:
        return None
    await _lock(session, found["rescuer_id"])
    await session.execute(text(
        f"UPDATE assignments a SET cancelled_at = now() WHERE a.id = :id AND {OPEN}"),
        {"id": assignment_id})
    await session.commit()
    return await _assignment(session, assignment_id)


def _first(kind: str) -> str:
    return (f"(SELECT MIN(at) FROM reports WHERE assignment_id = a.id "
            f"AND rescuer_id = a.rescuer_id AND kind = '{kind}')")


# Worked out from every report each time, so the order they arrive in makes no difference.
# Searched outranks can't go. A cancelled one is left as it was.
APPLY = (
    f"UPDATE assignments a SET heading_at = {_first('heading')}, arrived_at = {_first('arrived')}, "
    f"searched_at = {_first('searched')}, declined_at = CASE WHEN {_first('searched')} IS NULL "
    f"THEN {_first('cant_go')} END "
    "WHERE a.id = :id AND a.rescuer_id = :rescuer AND a.cancelled_at IS NULL"
)


async def add_reports(session: AsyncSession, rescuer: Rescuer, sent: list[Any]) -> tuple[int, int]:
    """As for track points: how many are now held, and how many couldn't be."""
    good, dropped = [], 0
    for one in sent:
        try:
            good.append(Report.model_validate(one))
        except ValidationError:
            dropped += 1
    cutoffs = [rescuer.ended_at, rescuer.left_at and rescuer.left_at + CLOCK_SLACK]
    cutoff = min((c for c in cutoffs if c), default=None)
    kept = [r for r in good if cutoff is None or r.at <= cutoff]
    dropped += len(good) - len(kept)
    await _lock(session, rescuer.id)
    if kept:
        await session.execute(text(
            "INSERT INTO reports (id, rescuer_id, kind, at, assignment_id, location, accuracy_m) "
            "VALUES (:id, :rescuer, :kind, :at, :assignment_id, ST_SetSRID(ST_MakePoint("
            "CAST(:lon AS float8), CAST(:lat AS float8)), 4326), :accuracy_m) "
            "ON CONFLICT DO NOTHING"),
            [{"rescuer": rescuer.id, **r.model_dump()} for r in kept])
        for assignment_id in sorted({r.assignment_id for r in kept if r.assignment_id}):
            await session.execute(text(APPLY), {"id": assignment_id, "rescuer": rescuer.id})
    await session.execute(text("UPDATE rescuers SET last_heard_at = now() WHERE id = :id"),
                          {"id": rescuer.id})
    await session.commit()
    return len(kept), dropped


async def found(session: AsyncSession, search_id: UUID) -> dict | None:
    """The first time anyone said they had found them."""
    row = (await session.execute(text(
        "SELECT p.rescuer_id, r.name, p.at, ST_Y(p.location) AS lat, ST_X(p.location) AS lon, "
        "p.accuracy_m FROM reports p JOIN rescuers r ON r.id = p.rescuer_id "
        "WHERE r.search_id = :id AND p.kind = 'found' ORDER BY p.at, p.received_at LIMIT 1"),
        {"id": search_id})).mappings().first()
    return dict(row) if row else None


async def current(session: AsyncSession, rescuer: Rescuer, holding: str | None) -> dict | None:
    """Their open assignment as the phone needs it. The shape is left out when it has it."""
    row = (await session.execute(text(
        "SELECT a.id, a.area_id, s.name, s.kind, s.length_m, s.hours, s.facts, a.sent_at, "
        "a.heading_at, a.arrived_at, ST_AsGeoJSON(s.geometry, 6) AS geometry FROM assignments a "
        "JOIN search_areas s ON s.search_id = a.search_id AND s.id = a.area_id "
        f"WHERE a.rescuer_id = :id AND {OPEN}"), {"id": rescuer.id})).mappings().first()
    if row is None:
        return None
    sent = {key: value for key, value in row.items() if key not in ("facts", "geometry")}
    sent |= {key: row["facts"].get(key) for key in ("near_m", "far_m")}
    has_it = holding is not None and holding.lower() == str(row["id"])
    sent["geometry"] = None if has_it else json.loads(row["geometry"])
    return sent


async def teammates(session: AsyncSession, rescuer: Rescuer) -> list[dict]:
    """The others still out who have a position, and where each has been sent."""
    rows = await session.execute(text(
        "SELECT r.id, r.name, ST_Y(p.location) AS lat, ST_X(p.location) AS lon, p.recorded_at, "
        "(SELECT s.name FROM assignments a JOIN search_areas s ON s.search_id = a.search_id "
        f"AND s.id = a.area_id WHERE a.rescuer_id = r.id AND {OPEN}) AS doing "
        "FROM rescuers r JOIN LATERAL (SELECT * FROM track_points WHERE rescuer_id = r.id "
        "ORDER BY recorded_at DESC LIMIT 1) p ON true "
        "WHERE r.search_id = :search AND r.id <> :id AND r.left_at IS NULL ORDER BY r.joined_at"),
        {"search": rescuer.search_id, "id": rescuer.id})
    return [dict(row) for row in rows.mappings()]
