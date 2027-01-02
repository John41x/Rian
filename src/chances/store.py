"""Searches and their areas in the database."""

from __future__ import annotations

import asyncio
import json
import secrets
import zlib
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
from uuid import UUID

import numpy as np
from pydantic import AwareDatetime, BaseModel, field_validator
from rasterio.warp import transform
from shapely.geometry import Point
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from src.auth.users import User
from src.chances.areas import ON_TRAIL_M, build_areas, distance_facts, grid_for
from src.chances import searched
from src.chances.coverage import after_search, chance_found
from src.chances.model import Grid, chances, reach
from src.chances.sightings import Sighting, possibilities, problem
from src.incidents.log import CLOCK_SLACK, list_sightings
from src.rescuers import tasks
from src.sources.match import to_metres

# The reach cap grows with time, so a search's numbers are worked out again when this old.
STALE_AFTER = timedelta(minutes=1)
# Without letters and digits that look alike.
CODE_LETTERS = "ACDEFGHJKMNPQRTUVWXY34679"


class NewSearch(BaseModel):
    """What the leader sends. Who started it and when are not theirs to set."""

    id: UUID  # made by the sender, so that sending again can't start it twice
    description: str
    seen_at: AwareDatetime
    lat: float
    lon: float

    @field_validator("description")
    @classmethod
    def _description(cls, description: str) -> str:
        description = description.replace("\x00", "").strip()
        if not description:
            raise ValueError("Enter a name or what they look like")
        if len(description) > 80:
            raise ValueError("The description can be at most 80 characters")
        return description

    @field_validator("seen_at")
    @classmethod
    def _not_in_the_future(cls, seen_at: datetime) -> datetime:
        if seen_at > datetime.now(timezone.utc) + CLOCK_SLACK:
            raise ValueError("That time is in the future")
        return seen_at


class Found(BaseModel):
    """The first report that they were found."""

    rescuer_id: UUID
    name: str
    at: datetime
    lat: float | None  # null when the phone had no position
    lon: float | None
    accuracy_m: float | None


class Search(BaseModel):
    id: UUID
    trail: str
    description: str
    seen_at: datetime
    lat: float
    lon: float
    seen_on_trail: bool
    seen_place: str | None  # the trail stretch they were on
    started_by: str
    started_at: datetime
    ended_at: datetime | None
    join_code: str | None  # only leaders are shown it
    found: Found | None = None


SELECT = (
    "SELECT s.id, s.trail, s.description, s.seen_at, ST_Y(s.seen_location) AS lat, "
    "ST_X(s.seen_location) AS lon, s.seen_on_trail, s.started_at, s.ended_at, s.join_code, "
    "COALESCE(NULLIF(u.full_name, ''), u.email) AS started_by, "
    "CASE WHEN s.seen_on_trail THEN (SELECT a.name FROM search_areas a "
    "WHERE a.search_id = s.id AND a.kind = 'trail' "
    "ORDER BY a.geometry <-> s.seen_location LIMIT 1) END AS seen_place "
    "FROM searches s JOIN users u ON u.id = s.started_by WHERE "
)


async def _one(session: AsyncSession, where: str, values: dict) -> Search | None:
    row = (await session.execute(text(SELECT + where), values)).mappings().first()
    return Search(**row, found=await tasks.found(session, row["id"])) if row else None


async def get_search(session: AsyncSession, search_id: UUID) -> Search | None:
    return await _one(session, "s.id = :id", {"id": search_id})


async def open_search(session: AsyncSession, trail: str) -> Search | None:
    return await _one(session, "s.trail = :trail AND s.ended_at IS NULL", {"trail": trail})


def _pack(*arrays: np.ndarray) -> bytes:
    return zlib.compress(b"".join(a.astype("<i4").tobytes() for a in arrays))


def _unpack(packed: bytes) -> tuple[np.ndarray, np.ndarray]:
    both = np.frombuffer(zlib.decompress(packed), "<i4")
    return both[:len(both) // 2], both[len(both) // 2:]


def snap(point: tuple, sections: list[dict], epsg: int) -> tuple[tuple, bool]:
    """The point in metres, moved onto a trail within 50 m, and whether it was."""
    (x,), (y,) = transform("EPSG:4326", f"EPSG:{epsg}", [point[0]], [point[1]])
    here = Point(x, y)
    lines = [to_metres(s["geometry"]["coordinates"], epsg) for s in sections]
    line = min(lines, key=here.distance)
    if line.distance(here) > ON_TRAIL_M:
        return (x, y), False
    on = line.interpolate(line.project(here))
    return (on.x, on.y), True


def plan(bbox: tuple, sections: list[dict], seen: tuple, seen_at: datetime, now: datetime) -> dict:
    """Everything a new search stores, worked out from the sections. Takes a moment."""
    grid = grid_for(bbox)
    (x, y), on_trail = snap(seen, sections, grid.epsg)
    areas, cells, trail_m = build_areas(sections, grid)
    hours = max(0.0, (now - seen_at).total_seconds() / 3600)
    chance, outside = chances(grid, (x, y), hours, trail_m)
    totals = np.bincount(cells, chance, len(areas))
    facts = distance_facts(grid, (x, y), cells, areas, reach(hours))
    (lon,), (lat,) = transform(f"EPSG:{grid.epsg}", "EPSG:4326", [x], [y])
    return {
        "lon": lon, "lat": lat, "on_trail": on_trail, "outside": outside,
        "grid": asdict(grid) | {"seen": [x, y]}, "cells": _pack(cells, trail_m),
        "areas": [(area, float(total), fact) for area, total, fact in zip(areas, totals, facts)],
    }


async def create_search(session: AsyncSession, trail: str, new: NewSearch, user: User,
                        bbox: tuple, sections: list[dict]) -> Search | None:
    """The new search, or None when the trail already has one or the id is taken."""
    now = datetime.now(timezone.utc)
    planned = await asyncio.to_thread(plan, bbox, sections, (new.lon, new.lat), new.seen_at, now)
    for _ in range(3):  # a join code can collide with another open search's
        inserted = await session.execute(text(
            "INSERT INTO searches (id, trail, description, seen_at, seen_location, "
            "seen_on_trail, started_by, started_at, join_code, grid, cells, outside_start, "
            "outside_now, computed_at) VALUES (:id, :trail, :description, :seen_at, "
            "ST_SetSRID(ST_MakePoint(:lon, :lat), 4326), :on_trail, :user, :now, :code, "
            "CAST(:grid AS jsonb), :cells, :outside, :outside, :now) "
            "ON CONFLICT DO NOTHING RETURNING id"), {
                "id": new.id, "trail": trail, "description": new.description,
                "seen_at": new.seen_at, "user": user.id, "now": now,
                "code": "".join(secrets.choice(CODE_LETTERS) for _ in range(6)),
                "grid": json.dumps(planned["grid"]),
                **{key: planned[key] for key in ("lon", "lat", "on_trail", "cells", "outside")},
            })
        if inserted.first():
            break
        if await get_search(session, new.id) or await open_search(session, trail):
            return None
    else:
        return None
    await session.execute(text(
        "INSERT INTO search_areas (search_id, id, position, name, kind, geometry, official, "
        "length_m, ground_m2, hours, chance_start, chance_now, facts) VALUES (:search, :id, "
        ":position, :name, :kind, ST_SetSRID(ST_GeomFromGeoJSON(:geometry), 4326), :official, "
        ":length_m, :ground_m2, :hours, :chance, :chance, CAST(:facts AS jsonb))"),
        [{"search": new.id, "id": area.id, "position": position, "name": area.name,
          "kind": area.kind, "geometry": json.dumps(area.geometry), "official": area.official,
          "length_m": area.length_m, "ground_m2": area.ground_m2, "hours": area.hours,
          "chance": chance, "facts": json.dumps(facts)}
         for position, (area, chance, facts) in enumerate(planned["areas"])])
    await session.commit()
    return await get_search(session, new.id)


async def _sightings(session: AsyncSession, trail: str, grid: Grid) -> list[Sighting]:
    rows = await list_sightings(session, trail)
    if not rows:
        return []
    xs, ys = transform("EPSG:4326", f"EPSG:{grid.epsg}",
                       [r["lon"] for r in rows], [r["lat"] for r in rows])
    return [Sighting(str(r["id"]), r["occurred_at"], (x, y), r["sighting"])
            for r, x, y in zip(rows, xs, ys)]


async def _sighting_states(session: AsyncSession, search: dict) -> list[dict]:
    """Every sighting logged since they were last seen, and why one doesn't count."""
    stored = dict(search["grid"])
    seen = stored.pop("seen")
    return [{"id": s.id, "sure": s.sure, "problem": problem(s, seen, search["seen_at"])}
            for s in await _sightings(session, search["trail"], Grid(**stored))]


async def _recompute(session: AsyncSession, search_id: UUID, now: datetime) -> None:
    """Work out the chances again from the stored cells: they could be farther by now, and
    more ground has been searched, or someone has reported a sighting."""
    row = (await session.execute(text(
        "SELECT trail, grid, cells, seen_at, ST_Y(seen_location) AS lat, ST_X(seen_location) AS lon "
        "FROM searches WHERE id = :id AND ended_at IS NULL "
        "AND computed_at < :stale FOR UPDATE SKIP LOCKED"),
        {"id": search_id, "stale": now - STALE_AFTER})).mappings().first()
    if row is None:
        return
    stored = dict(row["grid"])
    seen = stored.pop("seen")
    grid = Grid(**stored)
    cells, trail_m = _unpack(row["cells"])
    since = row["seen_at"]
    hours = max(0.0, (now - since).total_seconds() / 3600)
    maybe = possibilities(seen, since, await _sightings(session, row["trail"], grid))
    tracks = await searched.read_tracks(session, search_id)
    areas = (await session.execute(text(
        "SELECT position, ground_m2 FROM search_areas WHERE search_id = :id ORDER BY position"),
        {"id": search_id})).all()

    def work() -> tuple[np.ndarray, float, list[dict]]:
        steps = searched.all_steps(grid, tracks, since)
        dark = searched.in_the_dark(steps, since, (row["lat"], row["lon"]))
        before, missed, beyond = np.zeros(grid.size), np.zeros(grid.size), 0.0
        for one in maybe:
            passed = max(0.0, (now - one.at).total_seconds() / 3600)
            there, past = chances(grid, one.spot, passed, trail_m)
            # Ground walked before they were seen alive says nothing about where they went next.
            after = steps[:, 4] > (one.at - since).total_seconds() / 3600
            found = chance_found(grid, steps[after], dark[after])
            before += one.weight * there
            missed += one.weight * there * (1 - found)
            beyond += one.weight * past
        chance, outside = after_search(missed, beyond)
        done = searched.area_facts(cells, len(areas), before, missed,
                                   searched.last_walked(grid, steps), since)
        facts = distance_facts(grid, seen, cells, areas, reach(hours))
        return (np.bincount(cells, chance, len(areas)), outside,
                [fact | more for fact, more in zip(facts, done)])

    totals, outside, facts = await asyncio.to_thread(work)
    await session.execute(text(
        "UPDATE search_areas SET chance_now = :chance, facts = CAST(:facts AS jsonb) "
        "WHERE search_id = :id AND position = :position"),
        [{"id": search_id, "position": area.position, "chance": float(total),
          "facts": json.dumps(fact)} for area, total, fact in zip(areas, totals, facts)])
    await session.execute(text(
        "UPDATE searches SET outside_now = :outside, computed_at = :now WHERE id = :id"),
        {"id": search_id, "outside": outside, "now": now})
    await session.commit()


async def search_areas(session: AsyncSession, search_id: UUID,
                       shapes: bool = True) -> dict | None:
    """The areas as GeoJSON, with the chance of being outside the map. Shapes never change,
    so a page that has them can leave them out."""
    await _recompute(session, search_id, datetime.now(timezone.utc))
    search = (await session.execute(text(
        "SELECT outside_start, outside_now, computed_at, trail, seen_at, grid "
        "FROM searches WHERE id = :id"), {"id": search_id})).mappings().first()
    if search is None:
        return None
    shown = {key: search[key] for key in ("outside_start", "outside_now", "computed_at")}
    shown["sightings"] = await _sighting_states(session, search)
    rows = await session.execute(text(
        "SELECT id, name, kind, official, length_m, ground_m2, hours, chance_start, chance_now, "
        "facts, CASE WHEN :shapes THEN ST_AsGeoJSON(geometry, 6) END AS geometry FROM search_areas "
        "WHERE search_id = :id ORDER BY position"), {"id": search_id, "shapes": shapes})
    return {"type": "FeatureCollection", **shown, "features": [
        {
            "type": "Feature",
            "geometry": json.loads(row["geometry"]) if shapes else None,
            "properties": {
                **{key: row[key] for key in ("name", "kind", "official", "length_m", "ground_m2",
                                             "hours", "chance_start")},
                "id": str(row["id"]), "chance": row["chance_now"], **row["facts"],
            },
        }
        for row in rows.mappings()
    ]}


async def end_search(session: AsyncSession, search_id: UUID) -> Search | None:
    """Ending one that has ended changes nothing."""
    await session.execute(
        text("UPDATE searches SET ended_at = now() WHERE id = :id AND ended_at IS NULL"),
        {"id": search_id})
    await session.commit()
    return await get_search(session, search_id)
