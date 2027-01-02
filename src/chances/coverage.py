"""How much a walked track lowers the chance that someone is still on the ground beside it.

Detection follows Koopman's inverse-cube law: each step of the walk has a small chance of
noticing someone, falling with the cube of their distance. Along a straight path, a person
y metres to the side is found with probability 1 - exp(-W^2 / (4 pi y^2)), where W is the
measured sweep width. Pure functions: no files or database.
"""

from __future__ import annotations

import math

import numpy as np

from src.chances.model import CELL_M, Grid

# Sweep widths measured for searchers on foot and an adult in medium-visibility clothes who
# doesn't answer: Koester, Journal of Search & Rescue 4(1), 2020. Someone who can call out
# is easier to find, but a searcher can't count on that.
DAY_WIDTH_M = 64.0
DARK_WIDTH_M = 22.0
# The widths hold up to this pace. Faster, there is less time to look: detection per metre
# falls in proportion. Assumed, like the planning pace along a trail.
SEARCH_M_PER_HOUR = 2000.0
# Bushes and rocks that hid them once hide them again, so no number of passes clears ground.
MOST_FOUND = 0.9
REACH_M = 200.0  # detection beyond this is ignored
STEP_M = 10.0  # shorter moves than this are mostly GPS wander
NEAREST_M = 5.0
SPOTS = 3  # each cell is judged at 3 x 3 places in it


def steps(track: list[tuple[float, float, float]]) -> np.ndarray:
    """One unbroken piece of track, (x, y, hours) in metres, as rows of
    (middle x, middle y, metres, hours taken, when), none longer than about STEP_M."""
    rows = []
    x, y, at = track[0]
    for next_x, next_y, next_at in track[1:]:
        metres = math.hypot(next_x - x, next_y - y)
        if metres < STEP_M:
            continue
        parts = math.ceil(metres / STEP_M)
        for part in range(parts):
            share = (part + 0.5) / parts
            rows.append((x + share * (next_x - x), y + share * (next_y - y),
                         metres / parts, (next_at - at) / parts,
                         at + share * (next_at - at)))
        x, y, at = next_x, next_y, next_at
    return np.array(rows, dtype=float).reshape(-1, 5)


def chance_found(grid: Grid, walked: np.ndarray, dark: np.ndarray) -> np.ndarray:
    """For every cell, the chance that someone there would have been found by now.

    `walked` is rows from `steps`, of everyone's tracks; `dark` says which were walked in
    the dark.
    """
    effort = np.zeros((grid.size, SPOTS ** 2))
    if len(walked):
        x, y, metres, hours, _ = walked.T
        width = np.where(dark, DARK_WIDTH_M, DAY_WIDTH_M)
        slow_enough = np.minimum(1.0, SEARCH_M_PER_HOUR * hours / metres)
        strength = width ** 2 / (8 * math.pi) * metres * slow_enough
        column = np.floor((x - grid.west) / CELL_M).astype(int)
        row = np.floor((y - grid.south) / CELL_M).astype(int)
        spots = (np.arange(SPOTS) + 0.5) * CELL_M / SPOTS
        around = math.ceil(REACH_M / CELL_M)
        for up in range(-around, around + 1):
            for right in range(-around, around + 1):
                c, r = column + right, row + up
                inside = (c >= 0) & (c < grid.columns) & (r >= 0) & (r < grid.rows)
                if not inside.any():
                    continue
                cell = r[inside] * grid.columns + c[inside]
                for spot in range(SPOTS ** 2):
                    away = np.hypot(grid.west + c[inside] * CELL_M + spots[spot % SPOTS] - x[inside],
                                    grid.south + r[inside] * CELL_M + spots[spot // SPOTS] - y[inside])
                    seen = np.where(away <= REACH_M,
                                    strength[inside] / np.maximum(away, NEAREST_M) ** 3, 0.0)
                    effort[:, spot] += np.bincount(cell, seen, grid.size)
    return np.minimum(1 - np.exp(-effort), MOST_FOUND).mean(axis=1)


def after_search(missed: np.ndarray, outside: float) -> tuple[np.ndarray, float]:
    """Bayes' rule once searching has found no one. `missed` is the chance they are in each
    cell and weren't found. What was searched goes down and everything else, beyond the map
    included, goes up, so that the total is 1 again."""
    total = missed.sum() + outside
    return missed / total, outside / total
