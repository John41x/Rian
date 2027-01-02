"""Sunrise, sunset and civil dusk, calculated with the NOAA solar equations."""

from __future__ import annotations

import math
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from .base import SourceResult, now_utc
from .trails import Trail

KEY = "daylight"
LABEL = "Daylight"
ATTRIBUTION = "Calculated from the NOAA solar equations"
LOCAL_TIME = ZoneInfo("America/Phoenix")
# Angle from straight overhead: the sun's upper edge at the horizon, and 6° below it.
HORIZON = 90.833
CIVIL = 96.0


def _sun(day: date, lat: float, lon: float, zenith: float, rising: bool) -> datetime:
    """The time, in UTC, when the sun crosses the given zenith angle."""
    year_angle = 2 * math.pi / 365 * (day.timetuple().tm_yday - 1)
    equation_of_time = 229.18 * (
        0.000075
        + 0.001868 * math.cos(year_angle) - 0.032077 * math.sin(year_angle)
        - 0.014615 * math.cos(2 * year_angle) - 0.040849 * math.sin(2 * year_angle)
    )  # minutes
    declination = (
        0.006918
        - 0.399912 * math.cos(year_angle) + 0.070257 * math.sin(year_angle)
        - 0.006758 * math.cos(2 * year_angle) + 0.000907 * math.sin(2 * year_angle)
        - 0.002697 * math.cos(3 * year_angle) + 0.00148 * math.sin(3 * year_angle)
    )  # radians
    latitude = math.radians(lat)
    hour_angle = math.degrees(math.acos(
        math.cos(math.radians(zenith)) / (math.cos(latitude) * math.cos(declination))
        - math.tan(latitude) * math.tan(declination)
    ))
    if not rising:
        hour_angle = -hour_angle
    minutes = 720 - 4 * (lon + hour_angle) - equation_of_time
    midnight = datetime(day.year, day.month, day.day, tzinfo=timezone.utc)
    return midnight + timedelta(minutes=minutes)


def parse(day: date, lat: float, lon: float) -> dict:
    def iso(zenith: float, rising: bool) -> str:
        return _sun(day, lat, lon, zenith, rising).isoformat(timespec="seconds")

    return {
        "date": day.isoformat(),
        "sunrise": iso(HORIZON, True),
        "sunset": iso(HORIZON, False),
        "civil_dusk": iso(CIVIL, False),
    }


def is_dark(at: datetime, lat: float, lon: float) -> bool:
    """Too dark to see without a light: the sun is more than 6° down."""
    day = at.astimezone(LOCAL_TIME).date()
    return not _sun(day, lat, lon, CIVIL, True) <= at <= _sun(day, lat, lon, CIVIL, False)


async def fetch(client, trail: Trail) -> SourceResult:
    today = now_utc().astimezone(LOCAL_TIME).date()
    data = parse(today, trail.lat, trail.lon)
    sunset = datetime.fromisoformat(data["sunset"]).astimezone(LOCAL_TIME)
    return SourceResult(KEY, LABEL, "ok", f"Sunset at {sunset:%-I:%M %p}", data, ATTRIBUTION,
                        "https://gml.noaa.gov/grad/solcalc/")
