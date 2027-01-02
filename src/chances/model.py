"""Where a lost hiker is likely to be, on a 50 m grid. Pure functions: no files or database.

Distance from where they were last seen follows a lognormal, fitted to 50 real Arizona
cases (model A in docs/ACCURACY.md and evaluation/results.md). Nothing more elaborate
clearly beat it.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

CELL_M = 50.0
MEDIAN_M = 2720.0
SIGMA = 0.85
# The lognormal peaks here and falls to nothing at the last-seen point. That hole comes from
# the curve's shape, not from the cases, so all ground nearer than this counts the same.
FLAT_M = MEDIAN_M * math.exp(-2 * SIGMA ** 2)
# Extra weight near trails: 1 + TRAIL_WEIGHT * exp(-metres / TRAIL_SCALE_M). Off, because
# plain circles are what was tested. Its gain could be chance.
TRAIL_WEIGHT = 0.0
TRAIL_SCALE_M = 50.0
WALK_M_PER_HOUR = 5000.0  # nobody is farther than this, in a straight line
LEAST_REACH_M = 100.0  # so that "just now" still has ground to search
RAYS = 3600


@dataclass(frozen=True)
class Grid:
    """Square cells over a rectangle in UTM metres. Cells run west to east, then north."""

    epsg: int
    west: float
    south: float
    columns: int
    rows: int

    @property
    def size(self) -> int:
        return self.columns * self.rows

    @property
    def box(self) -> tuple[float, float, float, float]:
        return (self.west, self.south,
                self.west + self.columns * CELL_M, self.south + self.rows * CELL_M)

    def centres(self) -> tuple[np.ndarray, np.ndarray]:
        x = self.west + (np.arange(self.columns) + 0.5) * CELL_M
        y = self.south + (np.arange(self.rows) + 0.5) * CELL_M
        return np.tile(x, self.rows), np.repeat(y, self.columns)


def reach(hours: float) -> float:
    """The farthest they can be, in metres."""
    return max(LEAST_REACH_M, WALK_M_PER_HOUR * hours)


def _lognormal_share(metres: np.ndarray) -> np.ndarray:
    z = np.log(metres / MEDIAN_M) / (SIGMA * math.sqrt(2))
    return 0.5 * (1 + np.vectorize(math.erf)(z))


def _lognormal_density(metres: np.ndarray) -> np.ndarray:
    """Per square metre."""
    return (np.exp(-np.log(metres / MEDIAN_M) ** 2 / (2 * SIGMA ** 2))
            / (SIGMA * (2 * math.pi) ** 1.5 * metres ** 2))


_FLAT_SHARE = math.pi * FLAT_M ** 2 * float(_lognormal_density(FLAT_M))
_TOTAL = _FLAT_SHARE + 1 - float(_lognormal_share(FLAT_M))


def share_within(metres: np.ndarray) -> np.ndarray:
    """The share of lost hikers found no farther than this."""
    r = np.maximum(metres, FLAT_M)
    flat = _FLAT_SHARE * np.minimum(np.divide(metres, FLAT_M), 1) ** 2
    return (flat + _lognormal_share(r) - _lognormal_share(FLAT_M)) / _TOTAL


def density(metres: np.ndarray) -> np.ndarray:
    """Chance per square metre of ground at this distance."""
    return _lognormal_density(np.maximum(metres, FLAT_M)) / _TOTAL


def _outside(grid: Grid, x: float, y: float, limit: float) -> float:
    """The share beyond the grid, found by walking out to its edge in every direction."""
    west, south, east, north = grid.box
    angle = (np.arange(RAYS) + 0.5) * 2 * math.pi / RAYS
    east_part, north_part = np.cos(angle), np.sin(angle)
    edge = np.minimum(np.where(east_part > 0, east - x, x - west) / np.abs(east_part),
                      np.where(north_part > 0, north - y, y - south) / np.abs(north_part))
    whole = share_within(limit)
    return float(np.mean(whole - share_within(np.minimum(edge, limit))) / whole)


def chances(grid: Grid, seen: tuple[float, float], hours: float,
            trail_m: np.ndarray | None = None) -> tuple[np.ndarray, float]:
    """The chance of every cell, and of everything beyond the grid. Together they are 1.

    `seen` is inside the grid, in its metres. `trail_m` is each cell's distance to a trail,
    only used when TRAIL_WEIGHT is set.
    """
    x, y = grid.centres()
    distance = np.hypot(x - seen[0], y - seen[1])
    limit = reach(hours)
    weight = np.where(distance <= limit, density(distance), 0.0)
    if trail_m is not None and TRAIL_WEIGHT:
        weight *= 1 + TRAIL_WEIGHT * np.exp(-trail_m / TRAIL_SCALE_M)
    outside = _outside(grid, *seen, limit)
    return weight / weight.sum() * (1 - outside), outside
