"""Fetch every source for a trail, keeping a cached copy of each.

    python -m src.sources.ingest cathedral-rock
"""

from __future__ import annotations

import argparse
import asyncio
import json
from collections.abc import AsyncIterator
from dataclasses import asdict, replace
from datetime import datetime
from functools import partial
from pathlib import Path

import httpx

from . import (
    daylight, elevation, fires, forest_service, gps_traces,
    osm, photos, visits, water, weather,
)
from .base import SourceResult, new_client, now_utc, plural
from .match import match
from .trails import TRAILS, Trail

MINUTE = 60
HOUR = 60 * MINUTE
DAY = 24 * HOUR

# Each source with how long a cached copy stays fresh, in seconds. None: forever.
SOURCES = (
    (osm, DAY),
    (forest_service, DAY),
    (elevation, None),
    (gps_traces, 7 * DAY),
    (weather, 15 * MINUTE),
    (water, 15 * MINUTE),
    (fires, HOUR),
    (daylight, 0),
    (visits, 7 * DAY),
    (photos, 7 * DAY),
)
HOURLY = (weather, fires, daylight)


def cache_folder(trail: Trail) -> Path:
    return Path("data/trails") / trail.slug


def age_seconds(fetched_at: str) -> float:
    return (now_utc() - datetime.fromisoformat(fetched_at)).total_seconds()


def _read_cache(path: Path) -> SourceResult | None:
    try:
        return SourceResult(**json.loads(path.read_text()))
    except (OSError, ValueError, TypeError):
        return None


def _write_cache(folder: Path, result: SourceResult) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    temporary = folder / f"{result.key}.json.tmp"
    temporary.write_text(json.dumps(asdict(result)))
    temporary.replace(folder / f"{result.key}.json")


def _explain(error: Exception) -> str:
    """A short, plain reason that is safe to show on screen."""
    if isinstance(error, httpx.TimeoutException):
        return "The service took too long to answer"
    if isinstance(error, httpx.HTTPStatusError):
        return f"The service answered with an error ({error.response.status_code})"
    if isinstance(error, httpx.TransportError):
        return "Couldn't reach the service"
    return f"Couldn't read the answer: {type(error).__name__}: {error}"[:200]


def _fresh(source, max_age, cached: SourceResult, folder: Path, trail: Trail) -> bool:
    if cached.box != list(trail.bbox):  # the trail's map area has changed since
        return False
    if max_age is not None and age_seconds(cached.fetched_at) >= max_age:
        return False
    # The elevation record is no use without the grid file it points to.
    if source is elevation:
        return (folder / elevation.FILE_NAME).exists()
    # Trail maps saved before roads were kept can't be used to check off-trail visits.
    if source is osm:
        return "roads" in (cached.data or {})
    return True


async def _load(source, max_age, client, trail: Trail, folder: Path) -> SourceResult:
    cached = _read_cache(folder / f"{source.KEY}.json")
    if cached and _fresh(source, max_age, cached, folder, trail):
        return cached
    fetch = source.fetch
    if source is elevation:
        fetch = partial(elevation.fetch, folder=folder)
    try:
        result = replace(await fetch(client, trail), box=list(trail.bbox))
        _write_cache(folder, result)
    except Exception as error:  # the one boundary: a failing source never stops the others
        if cached:
            return replace(cached, stale=True, error=_explain(error))
        return SourceResult(
            source.KEY, source.LABEL, "failed", f"{source.LABEL} didn't load",
            attribution=source.ATTRIBUTION, error=_explain(error),
        )
    return result


def combine(trails_osm: SourceResult, forest: SourceResult,
            epsg: int | None = None) -> SourceResult:
    """The trail map: OSM lines checked against the Forest Service lines."""
    result = SourceResult(
        "trails", "Trail map", "failed", "The trail map didn't load",
        attribution=f"{osm.ATTRIBUTION}; {forest_service.ATTRIBUTION}",
        source_url=trails_osm.source_url,
        error=trails_osm.error or forest.error,
        stale=trails_osm.stale or forest.stale,
    )
    if trails_osm.data is None:
        return result
    data = match(trails_osm.data, forest.data, epsg)
    if forest.data is None:
        summary = "Trails shown without checking the Forest Service map, which didn't load"
        fetched_at = trails_osm.fetched_at
    else:
        unlisted = sum(
            f["properties"].get("official") is False and not f["properties"]["walkway"]
            for f in data["features"]
        )
        summary = f"{plural(unlisted, 'trail piece')} not on the Forest Service map"
        fetched_at = min(trails_osm.fetched_at, forest.fetched_at)
    return replace(result, status="ok", summary=summary, data=data, fetched_at=fetched_at)


def check_visits(found: SourceResult, trails_osm: SourceResult, trail: Trail) -> SourceResult:
    """Keep only the observations made away from every mapped way.

    Without the OpenStreetMap ways nothing can be checked, so nothing is shown.
    """
    if found.data is None:
        return found
    if trails_osm.data is None or "roads" not in trails_osm.data:
        return replace(found, status="failed", summary="Off-trail visits need the trail map",
                       data=None, error="The trail map didn't load")
    data = visits.off_trail(found.data, trails_osm.data, trail.bbox)
    count = len(data["features"])
    return replace(
        found, status="ok" if count else "empty", data=data,
        summary=f"{plural(count, 'spot')} away from mapped trails",
        stale=found.stale or trails_osm.stale,
    )


async def conditions(trail: Trail, folder: Path | None = None) -> dict[str, SourceResult]:
    """Only what changes by the hour, for a page that stays open through a search."""
    folder = folder or cache_folder(trail)
    async with new_client() as client:
        results = await asyncio.gather(*(
            _load(source, max_age, client, trail, folder)
            for source, max_age in SOURCES if source in HOURLY))
    return {result.key: result for result in results}


async def ingest(trail: Trail, folder: Path | None = None) -> AsyncIterator[SourceResult]:
    """Run all sources at once and yield each result as it finishes."""
    folder = folder or cache_folder(trail)
    async with new_client() as client:
        tasks = [
            asyncio.create_task(_load(source, max_age, client, trail, folder))
            for source, max_age in SOURCES
        ]
        try:
            done: dict[str, SourceResult] = {}
            for next_finished in asyncio.as_completed(tasks):
                result = await next_finished
                done[result.key] = result
                # Raw observations are held back until they can be checked.
                if result.key != visits.KEY:
                    yield result
                pair = {osm.KEY, forest_service.KEY}
                if result.key in pair and pair <= done.keys():
                    combined = combine(done[osm.KEY], done[forest_service.KEY], trail.epsg)
                    if combined.status == "ok":
                        _write_cache(folder, combined)
                    yield combined
                pair = {osm.KEY, visits.KEY}
                if result.key in pair and pair <= done.keys():
                    yield check_visits(done[visits.KEY], done[osm.KEY], trail)
        finally:
            for task in tasks:
                task.cancel()


def _age_text(seconds: float) -> str:
    if seconds < MINUTE:
        return "just now"
    if seconds < HOUR:
        return f"{seconds // MINUTE:.0f} min ago"
    if seconds < DAY:
        return f"{seconds // HOUR:.0f} h ago"
    return f"{seconds // DAY:.0f} d ago"


async def _report(trail: Trail) -> None:
    async for result in ingest(trail):
        note = f"  (old copy: {result.error})" if result.stale else ""
        if result.status == "failed":
            note = f"  ({result.error})"
        print(f"{result.status:<7} {result.label:<19} {result.summary:<72} "
              f"{_age_text(age_seconds(result.fetched_at))}{note}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch the latest data for a trail.")
    parser.add_argument("trail", choices=sorted(TRAILS))
    asyncio.run(_report(TRAILS[parser.parse_args().trail]))


if __name__ == "__main__":
    main()
