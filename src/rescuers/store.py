"""Rescuers who joined a search with its code, and the tracks their phones record."""

from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone
from itertools import groupby
from typing import Any
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, Field, ValidationError, field_validator
from shapely.geometry import LineString
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from src.incidents.log import CLOCK_SLACK
from src.rescuers.walked import Fix, metres, walked

# A phone records while it waits for signal, so it may be a little ahead of the service.
FUTURE_SLACK = timedelta(minutes=5)
EARLIEST = datetime(2020, 1, 1, tzinfo=timezone.utc)  # a GPS with no clock says 1970 or 1980
BATCH = 500


class Joining(BaseModel):
    code: str = Field(max_length=32)
    id: UUID  # made by the phone, so that sending again can't add a second person
    # Also made by the phone and only ever kept here as a hash. The id is shown to the team,
    # so it must not be enough to act as that person.
    token: str = Field(pattern="^[0-9a-f]{64}$")
    name: str

    @field_validator("code")
    @classmethod
    def _code(cls, code: str) -> str:
        return "".join(code.split()).upper()

    @field_validator("name")
    @classmethod
    def _name(cls, name: str) -> str:
        name = name.replace("\x00", "").strip()
        if not 1 <= len(name) <= 40:
            raise ValueError("Enter a name of 1 to 40 characters")
        return name


def real_time(cls, at: datetime) -> datetime:
    if not EARLIEST <= at <= datetime.now(timezone.utc) + FUTURE_SLACK:
        raise ValueError("That time can't be right")
    return at


class Point(BaseModel):
    recorded_at: AwareDatetime  # the GPS's own time
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)
    accuracy_m: float | None = Field(None, ge=0, le=100_000, allow_inf_nan=False)
    altitude_m: float | None = Field(None, ge=-1000, le=20_000, allow_inf_nan=False)
    speed_ms: float | None = Field(None, ge=0, le=350, allow_inf_nan=False)
    bearing: float | None = Field(None, ge=0, le=360, allow_inf_nan=False)

    _real = field_validator("recorded_at")(real_time)


class Rescuer(BaseModel):
    """The one a token belongs to."""

    id: UUID
    search_id: UUID
    left_at: datetime | None
    ended_at: datetime | None  # of the search


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


async def join(session: AsyncSession, new: Joining) -> dict[str, Any] | None:
    """The search joined, None when no open search has the code. Raises LookupError when
    the id or token is already somebody else's."""
    search = (await session.execute(text(
        "SELECT id, trail, description, seen_at, ST_Y(seen_location) AS lat, "
        "ST_X(seen_location) AS lon FROM searches WHERE join_code = :code AND ended_at IS NULL"),
        {"code": new.code})).mappings().first()
    if search is None:
        return None
    values = {"id": new.id, "search": search["id"], "name": new.name, "hash": _hash(new.token)}
    added = await session.execute(text(
        "INSERT INTO rescuers (id, search_id, name, token_hash) "
        "VALUES (:id, :search, :name, :hash) ON CONFLICT DO NOTHING RETURNING id"), values)
    if added.first() is None:  # sent before: only the same phone has the same token
        same = await session.execute(text(
            "UPDATE rescuers SET name = :name, last_heard_at = now() "
            "WHERE id = :id AND search_id = :search AND token_hash = :hash RETURNING id"), values)
        if same.first() is None:
            raise LookupError
    await session.commit()
    return dict(search)


async def by_token(session: AsyncSession, token: str) -> Rescuer | None:
    row = (await session.execute(text(
        "SELECT r.id, r.search_id, r.left_at, s.ended_at FROM rescuers r "
        "JOIN searches s ON s.id = r.search_id WHERE r.token_hash = :hash"),
        {"hash": _hash(token)})).mappings().first()
    return Rescuer(**row) if row else None


async def add_points(session: AsyncSession, rescuer: Rescuer, points: list[Any]) -> tuple[int, int]:
    """Stores what can be stored. Returns how many are now held, and how many were not
    points at all. One bad point must not hold up the rest of a phone's queue."""
    good, dropped = [], 0
    for sent in points:
        try:
            good.append(Point.model_validate(sent))
        except ValidationError:
            dropped += 1
    # Nothing walked after the search ended, or after they left, belongs to it. What was
    # walked before may arrive long after.
    cutoffs = [rescuer.ended_at, rescuer.left_at and rescuer.left_at + CLOCK_SLACK]
    cutoff = min((c for c in cutoffs if c), default=None)
    kept = [p for p in good if cutoff is None or p.recorded_at <= cutoff]
    if kept:
        await session.execute(text(
            "INSERT INTO track_points (rescuer_id, recorded_at, location, accuracy_m, altitude_m, "
            "speed_ms, bearing) VALUES (:rescuer, :recorded_at, "
            "ST_SetSRID(ST_MakePoint(:lon, :lat), 4326), :accuracy_m, :altitude_m, :speed_ms, "
            ":bearing) ON CONFLICT DO NOTHING"),
            [{"rescuer": rescuer.id, **p.model_dump()} for p in kept])
    await session.execute(text("UPDATE rescuers SET last_heard_at = now() WHERE id = :id"),
                          {"id": rescuer.id})
    await session.commit()
    return len(kept), dropped


async def leave(session: AsyncSession, rescuer_id: UUID, at: datetime | None) -> None:
    """When they left, which the phone may only be able to say later. Saying it twice
    changes nothing. Whatever they were sent to do is no longer theirs."""
    await session.execute(text(
        "UPDATE rescuers SET left_at = COALESCE(left_at, LEAST(CAST(:at AS timestamptz), now())), "
        "last_heard_at = now() WHERE id = :id"), {"id": rescuer_id, "at": at})
    await session.execute(text(
        "UPDATE assignments SET cancelled_at = now() WHERE rescuer_id = :id "
        "AND searched_at IS NULL AND declined_at IS NULL AND cancelled_at IS NULL"),
        {"id": rescuer_id})
    await session.commit()


async def search_exists(session: AsyncSession, search_id: UUID) -> bool:
    found = await session.execute(text("SELECT 1 FROM searches WHERE id = :id"), {"id": search_id})
    return found.first() is not None


async def list_rescuers(session: AsyncSession, search_id: UUID) -> list[dict[str, Any]]:
    """Everyone who joined, with their newest position and what they have been sent to do."""
    rows = await session.execute(text(
        "SELECT r.id, r.name, r.joined_at, r.left_at, r.last_heard_at, p.recorded_at, "
        "p.accuracy_m, ST_Y(p.location) AS lat, ST_X(p.location) AS lon, "
        "doing.assignment, done.last_done FROM rescuers r "
        "LEFT JOIN LATERAL (SELECT * FROM track_points WHERE rescuer_id = r.id "
        "ORDER BY recorded_at DESC LIMIT 1) p ON true "
        "LEFT JOIN LATERAL (SELECT json_build_object('id', a.id, 'area_id', a.area_id, "
        "'area_name', s.name, 'sent_at', a.sent_at, 'heading_at', a.heading_at, "
        "'arrived_at', a.arrived_at) AS assignment FROM assignments a "
        "JOIN search_areas s ON s.search_id = a.search_id AND s.id = a.area_id "
        "WHERE a.rescuer_id = r.id AND a.searched_at IS NULL AND a.declined_at IS NULL "
        "AND a.cancelled_at IS NULL) doing ON true "
        "LEFT JOIN LATERAL (SELECT json_build_object('area_id', a.area_id, 'area_name', s.name, "
        "'kind', CASE WHEN a.searched_at IS NULL THEN 'declined' ELSE 'searched' END, "
        "'at', COALESCE(a.searched_at, a.declined_at)) AS last_done FROM assignments a "
        "JOIN search_areas s ON s.search_id = a.search_id AND s.id = a.area_id "
        "WHERE a.rescuer_id = r.id AND COALESCE(a.searched_at, a.declined_at) IS NOT NULL "
        "ORDER BY COALESCE(a.searched_at, a.declined_at) DESC LIMIT 1) done ON true "
        "WHERE r.search_id = :id ORDER BY r.joined_at"), {"id": search_id})
    return [
        {
            **{key: row[key] for key in ("id", "name", "joined_at", "left_at", "last_heard_at")},
            "position": None if row["recorded_at"] is None else
            {key: row[key] for key in ("lat", "lon", "accuracy_m", "recorded_at")},
            "assignment": row["assignment"], "last_done": row["last_done"],
        }
        for row in rows.mappings()
    ]


def _lines(fixes: list[Fix]) -> list[list[list[float]]]:
    """The walked stretches, without the points a 2 m wobble adds."""
    lines = []
    for part in walked(fixes):
        lat = part[0][2]
        flat = {metres(lon, north, lat): (lon, north) for _, lon, north in part}
        kept = LineString([metres(lon, north, lat) for _, lon, north in part]).simplify(2)
        lines.append([[round(v, 6) for v in flat[xy]] for xy in kept.coords])
    return lines


async def tracks(session: AsyncSession, search_id: UUID) -> dict:
    """Each person's track as the stretches they walked. One with no two points in a row
    shows only as the person's position."""
    rows = await session.execute(text(
        "SELECT r.id, r.name, p.recorded_at, ST_X(p.location) AS lon, ST_Y(p.location) AS lat "
        "FROM rescuers r JOIN track_points p ON p.rescuer_id = r.id WHERE r.search_id = :id "
        "ORDER BY r.joined_at, r.id, p.recorded_at"), {"id": search_id})
    features = []
    for (rescuer_id, name), fixes in groupby(rows, key=lambda row: (row.id, row.name)):
        lines = _lines([(f.recorded_at, f.lon, f.lat) for f in fixes])
        if lines:
            features.append({
                "type": "Feature",
                "geometry": {"type": "MultiLineString", "coordinates": lines},
                "properties": {"rescuer_id": str(rescuer_id), "name": name}})
    return {"type": "FeatureCollection", "features": features}
