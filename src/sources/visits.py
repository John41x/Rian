"""Spots where a person is known to have stood, away from every mapped way.

Each spot is the location of an accurately placed iNaturalist observation. The species
is ignored: what matters is that somebody was there.

Spots are never joined with a line. A point proves a person was there, not how they
got there.
"""

from __future__ import annotations

import asyncio

from rasterio.warp import transform
from shapely import STRtree
from shapely.geometry import LineString, Point

from .base import SourceResult, get, plural
from .match import utm_epsg
from .trails import Trail

KEY = "visits"
LABEL = "Off-trail visits"
ATTRIBUTION = "iNaturalist"
URL = "https://api.inaturalist.org/v1/observations"
RADIUS_KM = 2
MAX_ACCURACY_METRES = 15
PAGE_SIZE = 200
MAX_PAGES = 20
PAUSE_SECONDS = 1
OFF_WAY_METRES = 30
SAME_SPOT_METRES = 50
FEET_PER_METRE = 3.28084


def parse(pages: list[dict]) -> dict:
    """Located observations as points, keeping as little about each as possible.

    `visit` numbers the observer-and-day groups in the order met. It lets nearby points
    be merged later without saving who the observer was.
    """
    visits: dict[tuple, int] = {}
    features = []
    for row in (row for page in pages for row in page["results"]):
        accuracy = row.get("positional_accuracy")
        if row.get("obscured") or not row.get("geojson") or accuracy is None:
            continue
        who_and_when = (row["user"]["id"], row.get("observed_on"))
        features.append({
            "type": "Feature",
            "geometry": row["geojson"],
            "properties": {
                "date": row.get("observed_on"),
                "accuracy_m": accuracy,
                "link": row.get("uri"),
                "visit": visits.setdefault(who_and_when, len(visits)),
            },
        })
    return {"type": "FeatureCollection", "features": features}


def _to_metres(coordinates: list, epsg: int) -> list[tuple]:
    xs, ys = transform("EPSG:4326", f"EPSG:{epsg}",
                       [c[0] for c in coordinates], [c[1] for c in coordinates])
    return list(zip(xs, ys))


def off_trail(points: dict, osm: dict, bbox: tuple) -> dict:
    """Keep the points away from every trail, walkway and road, one per visit and place.

    Points outside the loaded map area are dropped: they can't be checked.
    """
    west, south, east, north = bbox
    inside = [
        f for f in points["features"]
        if west <= f["geometry"]["coordinates"][0] <= east
        and south <= f["geometry"]["coordinates"][1] <= north
    ]
    lines = [f for f in osm["features"] if f["geometry"]["type"] == "LineString"]
    ways = [f["geometry"]["coordinates"] for f in lines] + osm["roads"]
    trails = [f["geometry"]["coordinates"] for f in lines if not f["properties"]["walkway"]]
    if not inside or not ways or not trails:
        return {"type": "FeatureCollection", "features": []}
    epsg = utm_epsg((west + east) / 2, (south + north) / 2)
    every_way = STRtree([LineString(_to_metres(way, epsg)) for way in ways])
    every_trail = STRtree([LineString(_to_metres(trail, epsg)) for trail in trails])

    spots, kept = [], {}
    # The most accurate observation of a place stands for it.
    inside.sort(key=lambda f: f["properties"]["accuracy_m"])
    positions = _to_metres([f["geometry"]["coordinates"] for f in inside], epsg)
    for feature, position in zip(inside, positions):
        here = Point(position)
        if every_way.query_nearest(here, return_distance=True)[1][0] <= OFF_WAY_METRES:
            continue
        same_visit = kept.setdefault(feature["properties"]["visit"], [])
        if any(here.distance(other) <= SAME_SPOT_METRES for other in same_visit):
            continue
        same_visit.append(here)
        to_trail = every_trail.query_nearest(here, return_distance=True)[1][0]
        properties = {k: v for k, v in feature["properties"].items() if k != "visit"}
        properties["trail_ft"] = round(float(to_trail) * FEET_PER_METRE)
        spots.append(feature | {"properties": properties})
    return {"type": "FeatureCollection", "features": spots}


async def fetch(client, trail: Trail) -> SourceResult:
    params = {
        "lat": trail.lat, "lng": trail.lon, "radius": RADIUS_KM,
        "acc_below": MAX_ACCURACY_METRES,
        "geoprivacy": "open", "taxon_geoprivacy": "open",
        "per_page": PAGE_SIZE,
    }
    pages = []
    for number in range(1, MAX_PAGES + 1):
        if number > 1:
            await asyncio.sleep(PAUSE_SECONDS)
        page = (await get(client, URL, params=params | {"page": number})).json()
        pages.append(page)
        if not page["results"] or number * PAGE_SIZE >= page["total_results"]:
            break
    data = parse(pages)
    count = len(data["features"])
    return SourceResult(
        KEY, LABEL, "ok" if count else "empty",
        f"{plural(count, 'accurately located observation')} within {RADIUS_KM} km",
        data, ATTRIBUTION,
        f"https://www.inaturalist.org/observations?lat={trail.lat}&lng={trail.lon}&radius={RADIUS_KM}",
    )
