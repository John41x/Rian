"""Latest creek flow from a USGS stream gauge."""

from __future__ import annotations

from string import capwords

from .base import SourceResult, get
from .trails import Trail

KEY = "water"
LABEL = "Creek flow"
ATTRIBUTION = "USGS"
URL = "https://waterservices.usgs.gov/nwis/iv/"
MISSING = -999999


def _title(site_name: str) -> str:
    """"DRY BEAVER CREEK NEAR RIMROCK, AZ" in title case, keeping the state code."""
    place, comma, state = site_name.partition(", ")
    return capwords(place) + comma + state


def parse(payload: dict) -> dict | None:
    """The newest discharge reading, or None when the gauge has nothing usable."""
    for series in payload["value"]["timeSeries"]:
        readings = [
            r for r in series["values"][0]["value"] if float(r["value"]) != MISSING
        ]
        if readings:
            return {
                "site": series["sourceInfo"]["siteCode"][0]["value"],
                "name": _title(series["sourceInfo"]["siteName"]),
                "cfs": float(readings[-1]["value"]),
                "time": readings[-1]["dateTime"],
            }
    return None


async def fetch(client, trail: Trail) -> SourceResult:
    response = await get(client, URL, params={
        "format": "json", "sites": trail.creek_gauge, "parameterCd": "00060",
    })
    data = parse(response.json())
    page = f"https://waterdata.usgs.gov/monitoring-location/{trail.creek_gauge}/"
    if data is None:
        return SourceResult(KEY, LABEL, "empty", "The creek gauge has no current reading",
                            None, ATTRIBUTION, page)
    return SourceResult(KEY, LABEL, "ok", f"{data['cfs']:g} cubic feet per second",
                        data, ATTRIBUTION, page)
