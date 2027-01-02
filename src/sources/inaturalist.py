"""Recent wildlife and plant sightings from iNaturalist."""

from __future__ import annotations

from .base import SourceResult, get, plural
from .trails import Trail

KEY = "inaturalist"
LABEL = "Wildlife sightings"
ATTRIBUTION = "iNaturalist"
URL = "https://api.inaturalist.org/v1/observations"
RADIUS_KM = 2


def parse(payload: dict) -> dict:
    """Sightings as points. Obscured ones keep no point: it is deliberately wrong."""
    features = []
    for row in payload["results"]:
        taxon = row.get("taxon") or {}
        obscured = bool(row.get("obscured"))
        features.append({
            "type": "Feature",
            "geometry": None if obscured else row.get("geojson"),
            "properties": {
                "date": row.get("observed_on"),
                "species": taxon.get("preferred_common_name") or taxon.get("name") or "Unidentified",
                "link": row.get("uri"),
                "obscured": obscured,
            },
        })
    return {"type": "FeatureCollection", "features": features}


async def fetch(client, trail: Trail) -> SourceResult:
    response = await get(client, URL, params={
        "lat": trail.lat, "lng": trail.lon, "radius": RADIUS_KM,
        "order_by": "observed_on", "order": "desc", "per_page": 50,
    })
    data = parse(response.json())
    features = data["features"]
    newest = max((f["properties"]["date"] or "" for f in features), default="")
    summary = (
        f"{plural(len(features), 'latest sighting')} within {RADIUS_KM} km, newest {newest}"
        if features else f"No sightings within {RADIUS_KM} km"
    )
    return SourceResult(
        KEY, LABEL, "ok" if features else "empty", summary, data, ATTRIBUTION,
        f"https://www.inaturalist.org/observations?lat={trail.lat}&lng={trail.lon}&radius={RADIUS_KM}",
    )
