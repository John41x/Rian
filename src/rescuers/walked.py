"""Which parts of a recorded track somebody really walked."""

from __future__ import annotations

from datetime import datetime
from math import cos, hypot, radians

# Longer than this between two points and we don't know the way they went.
GAP_S = 60
# Faster than this on foot is the GPS jumping. Short hops are only its noise.
TOO_FAST_MS = 4.0
NOISE_M = 30

Fix = tuple[datetime, float, float]  # when, longitude, latitude


def metres(lon: float, lat: float, at_lat: float) -> tuple[float, float]:
    """Flat-earth metres, which is close enough over a few kilometres."""
    return lon * cos(radians(at_lat)) * 111_320, lat * 110_950


def walked(fixes: list[Fix]) -> list[list[Fix]]:
    """The fixes, oldest first, cut wherever nobody walked from one to the next.
    A stretch of one fix goes nowhere, so it is left out."""
    parts: list[list[Fix]] = []
    for fix in fixes:
        if parts:
            at, lon, lat = parts[-1][-1]
            seconds = (fix[0] - at).total_seconds()
            ax, ay = metres(lon, lat, lat)
            bx, by = metres(fix[1], fix[2], lat)
            distance = hypot(bx - ax, by - ay)
            if seconds <= GAP_S and not (distance > NOISE_M and distance > TOO_FAST_MS * seconds):
                parts[-1].append(fix)
                continue
        parts.append([fix])
    return [part for part in parts if len(part) > 1]
