"""Mark each OpenStreetMap trail as on the Forest Service map or not.

Both sets of lines are projected to the trail's UTM zone with the PROJ library
bundled in rasterio, so distances are in metres.
"""

from __future__ import annotations

from rasterio.warp import transform
from shapely.geometry import LineString
from shapely.ops import unary_union

NEAR_METRES = 25
MIN_SHARE = 0.6
METRES_PER_MILE = 1609.344


def utm_epsg(lon: float, lat: float) -> int:
    """The WGS 84 UTM zone holding a point."""
    zone = int((lon + 180) // 6) % 60 + 1
    return (32600 if lat >= 0 else 32700) + zone


def to_metres(coordinates: list, epsg: int | None = None) -> LineString:
    """Without `epsg`, the zone of the first point: right for lengths, not for comparing lines."""
    epsg = epsg or utm_epsg(*coordinates[0][:2])
    xs, ys = transform("EPSG:4326", f"EPSG:{epsg}",
                       [c[0] for c in coordinates], [c[1] for c in coordinates])
    return LineString(zip(xs, ys))


def _official_zones(forest: dict, epsg: int) -> list[tuple]:
    """A 25 m zone around each Forest Service line, with its trail number."""
    zones = []
    for feature in forest["features"]:
        geometry = feature["geometry"]
        parts = geometry["coordinates"]
        if geometry["type"] == "LineString":
            parts = [parts]
        for part in parts:
            if len(part) > 1:
                zones.append((to_metres(part, epsg).buffer(NEAR_METRES), feature["properties"]["number"]))
    return zones


def match(osm: dict, forest: dict | None, epsg: int | None = None) -> dict:
    """Copy the OSM collection, adding `official`, `official_number` and `length_miles`.

    With no Forest Service data, `official` is None: unknown, not unofficial.
    """
    if epsg is None:  # one zone for every line, from the first trail
        epsg = next((utm_epsg(*f["geometry"]["coordinates"][0][:2]) for f in osm["features"]
                     if f["geometry"]["type"] == "LineString"), None)
    zones = _official_zones(forest, epsg) if forest is not None else []
    everything = unary_union([zone for zone, _ in zones])
    features = []
    for feature in osm["features"]:
        if feature["geometry"]["type"] != "LineString":
            features.append(feature)
            continue
        line = to_metres(feature["geometry"]["coordinates"], epsg)
        official, number = None, None
        if forest is not None:
            official = bool(
                line.length and line.intersection(everything).length / line.length >= MIN_SHARE
            )
        if official:
            _, number = max(zones, key=lambda z: line.intersection(z[0]).length)
        properties = feature["properties"] | {
            "official": official,
            "official_number": number,
            "length_miles": round(line.length / METRES_PER_MILE, 3),
        }
        features.append(feature | {"properties": properties})
    return {"type": "FeatureCollection", "features": features}
