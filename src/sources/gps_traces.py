"""Public GPS tracks uploaded to OpenStreetMap: where people have moved.

Pieces with a median speed above walking or running pace are dropped. This is a
rough filter: slow driving can still get through, and points without times can't
be checked at all.
"""

from __future__ import annotations

import math
import statistics
import xml.etree.ElementTree as ET
from datetime import datetime

from .base import SourceResult, get, plural
from .trails import Trail

KEY = "gps_traces"
LABEL = "Public GPS tracks"
ATTRIBUTION = "© OpenStreetMap contributors"
URL = "https://api.openstreetmap.org/api/0.6/trackpoints"
PAGES = 3
PAGE_SIZE = 5000
MAX_GAP_METRES = 60
MAX_GAP_SECONDS = 60
MAX_MEDIAN_SPEED = 7  # metres per second


def _metres(a: tuple, b: tuple) -> float:
    east = (b[0] - a[0]) * 111_320 * math.cos(math.radians(a[1]))
    return math.hypot(east, (b[1] - a[1]) * 111_320)


def _points(segment: ET.Element) -> list[tuple]:
    points = []
    for point in segment.findall("{*}trkpt"):
        time = point.findtext("{*}time")
        points.append((
            float(point.get("lon")),
            float(point.get("lat")),
            datetime.fromisoformat(time) if time else None,
        ))
    return points


def _split(points: list[tuple]) -> list[list[tuple]]:
    """Cut a time-ordered segment wherever it jumps in distance or time."""
    pieces = [points[:1]]
    for before, after in zip(points, points[1:]):
        seconds = (after[2] - before[2]).total_seconds()
        if _metres(before, after) > MAX_GAP_METRES or abs(seconds) > MAX_GAP_SECONDS:
            pieces.append([])
        pieces[-1].append(after)
    return [piece for piece in pieces if len(piece) > 1]


def _too_fast(piece: list[tuple]) -> bool:
    speeds = [
        _metres(before, after) / seconds
        for before, after in zip(piece, piece[1:])
        if (seconds := (after[2] - before[2]).total_seconds()) > 0
    ]
    return bool(speeds) and statistics.median(speeds) > MAX_MEDIAN_SPEED


def _feature(geometry_type: str, points: list[tuple]) -> dict:
    return {
        "type": "Feature",
        "geometry": {"type": geometry_type, "coordinates": [[p[0], p[1]] for p in points]},
        "properties": {},
    }


def parse(pages: list[bytes]) -> dict:
    """GPX pages to lines, or to loose points where the order can't be trusted.

    OpenStreetMap only gives times for traces whose owners allow ordering. Points
    without times come shuffled, so joining them would invent routes.
    `removed_fast` counts the pieces dropped for being too fast.
    """
    features = []
    removed = 0
    for page in pages:
        for segment in ET.fromstring(page).findall(".//{*}trkseg"):
            points = _points(segment)
            if not points:
                continue
            if all(p[2] for p in points):
                for piece in _split(points):
                    if _too_fast(piece):
                        removed += 1
                    else:
                        features.append(_feature("LineString", piece))
            else:
                features.append(_feature("MultiPoint", points))
    return {"type": "FeatureCollection", "features": features, "removed_fast": removed}


async def fetch(client, trail: Trail) -> SourceResult:
    pages = []
    bbox = ",".join(str(v) for v in trail.bbox)
    for number in range(PAGES):
        response = await get(client, URL, params={"bbox": bbox, "page": number})
        pages.append(response.content)
        if response.content.count(b"<trkpt") < PAGE_SIZE:
            break
    data = parse(pages)
    features = data["features"]
    points = sum(len(f["geometry"]["coordinates"]) for f in features)
    return SourceResult(
        KEY, LABEL, "ok" if features else "empty",
        f"{plural(points, 'recorded GPS point')} from public tracks; "
        f"{plural(data['removed_fast'], 'faster piece')} removed",
        data, ATTRIBUTION, "https://www.openstreetmap.org/traces",
    )
