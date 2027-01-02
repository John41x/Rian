"""Active wildfire outlines from the National Interagency Fire Center."""

from __future__ import annotations

import math

from .base import SourceResult, get, plural
from .trails import Trail

KEY = "fires"
LABEL = "Wildfires"
ATTRIBUTION = "NIFC"
URL = (
    "https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/"
    "WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query"
)
RADIUS_KM = 30


def box_around(lat: float, lon: float, km: float) -> tuple[float, float, float, float]:
    up = km / 111.32
    across = up / math.cos(math.radians(lat))
    return (lon - across, lat - up, lon + across, lat + up)


def parse(payload: dict) -> dict:
    # ArcGIS reports errors in the body of a successful (HTTP 200) response.
    if "error" in payload:
        raise ValueError(f"Fire service error: {payload['error'].get('message', 'unknown')}")
    features = [
        {
            "type": "Feature",
            "geometry": f.get("geometry"),
            "properties": {
                "name": f["properties"].get("poly_IncidentName"),
                "acres": f["properties"].get("poly_GISAcres"),
            },
        }
        for f in payload["features"]
    ]
    return {"type": "FeatureCollection", "features": features}


async def fetch(client, trail: Trail) -> SourceResult:
    box = box_around(trail.lat, trail.lon, RADIUS_KM)
    response = await get(client, URL, params={
        "where": "1=1",
        "geometry": ",".join(f"{v:.4f}" for v in box),
        "geometryType": "esriGeometryEnvelope",
        "inSR": 4326,
        "outSR": 4326,
        "spatialRel": "esriSpatialRelIntersects",
        "outFields": "poly_IncidentName,poly_GISAcres",
        "f": "geojson",
    })
    data = parse(response.json())
    count = len(data["features"])
    summary = (
        f"{plural(count, 'active wildfire')} within {RADIUS_KM} km" if count
        else f"No active wildfires within {RADIUS_KM} km"
    )
    return SourceResult(KEY, LABEL, "ok" if count else "empty", summary, data, ATTRIBUTION,
                        "https://data-nifc.opendata.arcgis.com/")
