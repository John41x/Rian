"""Hourly forecast and active alerts from the National Weather Service."""

from __future__ import annotations

from datetime import datetime

from .base import SourceResult, get, now_utc
from .trails import Trail

KEY = "weather"
LABEL = "Weather"
ATTRIBUTION = "NOAA/NWS"
API = "https://api.weather.gov"
HOURS = 12


def parse(hourly: dict, alerts: dict, now: datetime) -> dict:
    periods = [
        p for p in hourly["properties"]["periods"]
        if datetime.fromisoformat(p["endTime"]) > now
    ]
    return {
        "hours": [
            {
                "time": p["startTime"],
                "end": p["endTime"],
                "temp_f": p["temperature"],
                "forecast": p["shortForecast"],
                "rain_percent": (p.get("probabilityOfPrecipitation") or {}).get("value"),
                "wind": f"{p.get('windSpeed', '')} {p.get('windDirection', '')}".strip(),
            }
            for p in periods[:HOURS]
        ],
        "alerts": [
            {
                "event": a["properties"]["event"],
                "headline": a["properties"].get("headline"),
                "severity": a["properties"].get("severity"),
                "ends": a["properties"].get("ends") or a["properties"].get("expires"),
            }
            for a in alerts["features"]
        ],
    }


async def fetch(client, trail: Trail) -> SourceResult:
    # The service redirects coordinates with more than four decimals.
    point = f"{trail.lat:.4f},{trail.lon:.4f}"
    grid = (await get(client, f"{API}/points/{point}")).json()
    hourly = (await get(client, grid["properties"]["forecastHourly"])).json()
    alerts = (await get(client, f"{API}/alerts/active", params={"point": point})).json()
    data = parse(hourly, alerts, now_utc())
    if data["hours"]:
        first = data["hours"][0]
        summary = f"{first['temp_f']}°F, {first['forecast'].lower()}"
    else:
        summary = "No hourly forecast available"
    if data["alerts"]:
        names = ", ".join(dict.fromkeys(a["event"] for a in data["alerts"]))
        summary += f"; {names} in force"
    return SourceResult(
        KEY, LABEL, "ok" if data["hours"] or data["alerts"] else "empty", summary, data,
        ATTRIBUTION,
        f"https://forecast.weather.gov/MapClick.php?lat={trail.lat}&lon={trail.lon}",
    )
