"""What a logged sighting does to the chances.

Any sighting may be of someone else, so each one is a possibility: "the latest true sighting
was this one", beside "none of them were". Every possibility has its own last-seen point and
time, and the chances are the average over them. Pure functions: no files or database.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from src.chances.model import WALK_M_PER_HOUR

Sure = Literal["maybe", "probably", "certain"]
# How likely it is to be them. The words are the leader's; the numbers are our assumption.
TRUST: dict[str, float] = {"maybe": 0.3, "probably": 0.7, "certain": 0.95}
SLACK_M = 200.0  # a spot picked on a map, and a time from memory, are both rough


@dataclass(frozen=True)
class Sighting:
    id: str
    at: datetime
    spot: tuple[float, float]  # in the grid's metres
    sure: str


@dataclass(frozen=True)
class Possibility:
    weight: float
    at: datetime  # last seen then
    spot: tuple[float, float]


def problem(sighting: Sighting, seen: tuple[float, float], seen_at: datetime) -> str | None:
    """Why it can't count, or None."""
    hours = (sighting.at - seen_at).total_seconds() / 3600
    if hours <= 0:
        return "before"
    if math.dist(sighting.spot, seen) > WALK_M_PER_HOUR * hours + SLACK_M:
        return "too_far"
    return None


def possibilities(seen: tuple[float, float], seen_at: datetime,
                  sightings: list[Sighting]) -> list[Possibility]:
    """Where and when they may really have been seen last. The weights add to 1."""
    counted = [s for s in sightings if problem(s, seen, seen_at) is None]
    found, left = [], 1.0
    for sighting in sorted(counted, key=lambda s: (s.at, s.id), reverse=True):  # latest first
        trust = TRUST[sighting.sure]
        found.append(Possibility(left * trust, sighting.at, sighting.spot))
        left *= 1 - trust
    return [*found, Possibility(left, seen_at, seen)]
