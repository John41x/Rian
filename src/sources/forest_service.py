"""Official trails from the US Forest Service."""

from __future__ import annotations

from string import capwords

from .base import SourceResult, get, plural
from .trails import Trail

KEY = "forest_service"
LABEL = "Official trails"
ATTRIBUTION = "USDA Forest Service"
SERVICE = "https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_TrailNFSPublish_01/MapServer"
USES = {
    "hiker_pedestrian": "Hiking",
    "pack_saddle": "Horses",
    "bicycle": "Bicycles",
    "motorcycle": "Motorcycles",
}


def _uses(properties: dict) -> list[str]:
    """Uses the Forest Service manages or accepts. "N/A" and blanks mean not stated."""
    return [
        label for prefix, label in USES.items()
        if any(properties.get(f"{prefix}_{kind}") not in (None, "", "N/A")
               for kind in ("managed", "accpt_disc"))
    ]


def parse(payload: dict) -> dict:
    if "error" in payload:
        raise ValueError(f"Forest Service error: {payload['error'].get('message', 'unknown')}")
    features = []
    for feature in payload["features"]:
        raw = feature["properties"]
        if not feature.get("geometry"):
            continue
        features.append({
            "type": "Feature",
            "geometry": feature["geometry"],
            "properties": {
                "name": capwords(raw.get("trail_name") or "") or None,
                "number": raw.get("trail_no"),
                "length_miles": raw.get("gis_miles"),
                "uses": _uses(raw),
            },
        })
    return {"type": "FeatureCollection", "features": features}


async def fetch(client, trail: Trail) -> SourceResult:
    response = await get(client, f"{SERVICE}/0/query", params={
        "geometry": ",".join(str(v) for v in trail.bbox),
        "geometryType": "esriGeometryEnvelope",
        "inSR": 4326,
        "outSR": 4326,
        "spatialRel": "esriSpatialRelIntersects",
        "outFields": "*",
        "f": "geojson",
    })
    data = parse(response.json())
    count = len(data["features"])
    return SourceResult(
        KEY, LABEL, "ok" if count else "empty",
        f"{plural(count, 'official trail section')}",
        data, ATTRIBUTION, SERVICE,
    )
