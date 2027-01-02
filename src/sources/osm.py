"""Trails and peaks from OpenStreetMap, including informal paths."""

from __future__ import annotations

from .base import SourceResult, get, plural
from .trails import Trail

KEY = "osm"
LABEL = "Trails"
ATTRIBUTION = "© OpenStreetMap contributors (ODbL)"
URL = "https://api.openstreetmap.org/api/0.6/map.json"
WALKABLE = {"path", "footway", "track", "bridleway", "steps"}
PAVED = {"concrete", "asphalt", "paving_stones", "paved"}


def _is_walkway(tags: dict) -> bool:
    """Sidewalks, crossings and paved footways or steps: town walking, not trails."""
    if tags.get("footway") in ("sidewalk", "crossing"):
        return True
    return (tags["highway"] in ("footway", "steps")
            and tags.get("informal") != "yes"
            and tags.get("surface") in PAVED)


def _number(text: str | None) -> float | None:
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def _feature(geometry_type: str, coordinates: list, **properties) -> dict:
    return {
        "type": "Feature",
        "geometry": {"type": geometry_type, "coordinates": coordinates},
        "properties": properties,
    }


def parse(payload: dict) -> dict:
    """OSM map JSON to a FeatureCollection of walkable lines and peak points.

    Other highways are kept only as bare coordinates in `roads`, for telling how far
    a spot is from any mapped way, with their names in `road_names`.
    """
    nodes = {e["id"]: e for e in payload["elements"] if e["type"] == "node"}
    features, roads, road_names = [], [], []
    for element in payload["elements"]:
        tags = element.get("tags", {})
        if element["type"] == "way" and tags.get("highway") in WALKABLE:
            line = [[nodes[i]["lon"], nodes[i]["lat"]] for i in element["nodes"] if i in nodes]
            if len(line) < 2:
                continue
            features.append(_feature(
                "LineString", line,
                id=element["id"],
                name=tags.get("name"),
                kind=tags["highway"],
                informal=tags.get("informal") == "yes",
                walkway=_is_walkway(tags),
                surface=tags.get("surface"),
                updated=element.get("timestamp"),
            ))
        elif element["type"] == "way" and "highway" in tags:
            road = [[round(nodes[i]["lon"], 5), round(nodes[i]["lat"], 5)]
                    for i in element["nodes"] if i in nodes]
            if len(road) > 1:
                roads.append(road)
                road_names.append(tags.get("name"))
        elif element["type"] == "node" and tags.get("natural") == "peak":
            features.append(_feature(
                "Point", [element["lon"], element["lat"]],
                id=element["id"],
                name=tags.get("name"),
                kind="peak",
                ele=_number(tags.get("ele")),
            ))
    return {"type": "FeatureCollection", "features": features, "roads": roads,
            "road_names": road_names}


async def fetch(client, trail: Trail) -> SourceResult:
    bbox = ",".join(str(v) for v in trail.bbox)
    response = await get(client, URL, params={"bbox": bbox})
    data = parse(response.json())
    lines = [
        f for f in data["features"]
        if f["geometry"]["type"] == "LineString" and not f["properties"]["walkway"]
    ]
    informal = sum(f["properties"]["informal"] for f in lines)
    return SourceResult(
        KEY, LABEL, "ok" if lines else "empty",
        f"{plural(len(lines), 'trail piece')}, {informal} marked informal",
        data, ATTRIBUTION, "https://www.openstreetmap.org/#map=15/%s/%s" % (trail.lat, trail.lon),
    )
