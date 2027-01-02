"""The ground rescuers have covered in a search, from the tracks their phones sent."""

from __future__ import annotations

from datetime import datetime, timedelta
from itertools import groupby
from uuid import UUID

import numpy as np
from rasterio.warp import transform
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from src.chances.coverage import chance_found, steps
from src.chances.model import CELL_M, Grid
from src.rescuers.walked import walked
from src.sources.daylight import is_dark

# Passing a corner of an area doesn't make it searched.
WORTH_SAYING = 0.05


async def read_tracks(session: AsyncSession, search_id: UUID) -> list[list[tuple]]:
    """Each rescuer's fixes (when, longitude, latitude), oldest first."""
    rows = await session.execute(text(
        "SELECT p.rescuer_id, p.recorded_at, ST_X(p.location) AS lon, ST_Y(p.location) AS lat "
        "FROM track_points p JOIN rescuers r ON r.id = p.rescuer_id WHERE r.search_id = :id "
        "ORDER BY p.rescuer_id, p.recorded_at"), {"id": search_id})
    return [[(row.recorded_at, row.lon, row.lat) for row in group]
            for _, group in groupby(rows, key=lambda row: row.rescuer_id)]


def all_steps(grid: Grid, tracks: list[list[tuple]], since: datetime) -> np.ndarray:
    """Every step anyone walked, as in `steps`, timed in hours from `since`."""
    found = [np.empty((0, 5))]
    for part in (part for fixes in tracks for part in walked(fixes)):
        xs, ys = transform("EPSG:4326", f"EPSG:{grid.epsg}",
                           [lon for _, lon, _ in part], [lat for _, _, lat in part])
        hours = [(at - since).total_seconds() / 3600 for at, _, _ in part]
        found.append(steps(list(zip(xs, ys, hours))))
    return np.concatenate(found)


def cover(grid: Grid, tracks: list[list[tuple]], since: datetime,
          place: tuple[float, float]) -> tuple[np.ndarray, np.ndarray]:
    """For every cell, the chance that someone there would have been found, and when it was
    last walked in hours from `since` (minus infinity for never). `place` is (lat, lon)."""
    done = all_steps(grid, tracks, since)
    dark = np.array([is_dark(since + timedelta(hours=at), *place) for at in done[:, 4]], dtype=bool)
    last = np.full(grid.size, -np.inf)
    column = np.floor((done[:, 0] - grid.west) / CELL_M).astype(int)
    row = np.floor((done[:, 1] - grid.south) / CELL_M).astype(int)
    inside = (column >= 0) & (column < grid.columns) & (row >= 0) & (row < grid.rows)
    np.maximum.at(last, row[inside] * grid.columns + column[inside], done[inside, 4])
    return chance_found(grid, done, dark), last


def area_facts(cells: np.ndarray, areas: int, before: np.ndarray, found: np.ndarray,
               last: np.ndarray, since: datetime) -> list[dict]:
    """For each area walked in: the chance they would have been found if they were in it,
    and when it was last walked."""
    held = np.bincount(cells, before, areas)
    caught = np.bincount(cells, before * found, areas)
    when = np.full(areas, -np.inf)
    np.maximum.at(when, cells, last)
    facts = []
    for share, at in zip(np.divide(caught, held, out=np.zeros(areas), where=held > 0), when):
        facts.append({
            "searched_share": round(float(share), 3),
            "searched_at": (since + timedelta(hours=at)).isoformat(timespec="seconds"),
        } if share >= WORTH_SAYING and np.isfinite(at) else {})
    return facts
