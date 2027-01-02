"""How walked ground lowers the chance, on made-up straight walks."""

import numpy as np
import pytest

from src.chances.coverage import (DARK_WIDTH_M, DAY_WIDTH_M, MOST_FOUND, after_search,
                                  chance_found, steps)
from src.chances.model import CELL_M, Grid

GRID = Grid(32612, 0, 0, 60, 40)
PACE = 2000  # metres an hour


def walk(y=1025.0, pace=PACE, start=0, end=3000, every=7):
    return [(float(x), y, x / pace) for x in range(start, end, every)]


def found(*walks, dark=False):
    walked = np.concatenate([steps(w) for w in walks])
    return chance_found(GRID, walked, np.full(len(walked), dark)).reshape(GRID.rows, GRID.columns)


@pytest.mark.parametrize("dark, width", [(False, DAY_WIDTH_M), (True, DARK_WIDTH_M)])
def test_a_straight_walk_covers_the_measured_sweep_width(dark, width):
    """The sweep width is the chance of detection added up across the path."""
    across = found(walk(), dark=dark)[:, 30]
    assert across.sum() * CELL_M == pytest.approx(width, rel=0.12)


def test_ground_beside_the_path_counts_most_and_far_ground_not_at_all():
    across = found(walk())[:, 30]
    assert across[20] > across[21] > across[22] > 0
    assert across[20] == pytest.approx(across.max())
    assert across[30] == 0


def test_hurrying_finds_less_and_dawdling_no_more():
    usual, fast, slow = (found(walk(pace=p))[20, 30] for p in (2000, 5000, 1000))
    assert fast < usual == pytest.approx(slow)


def test_a_second_pass_helps_but_nothing_is_ever_cleared():
    once, twice, often = (found(*[walk()] * n)[21, 30] for n in (1, 2, 50))
    assert once < twice < often <= MOST_FOUND


def test_standing_still_with_a_wandering_gps_searches_nothing():
    wander = [(1000 + x % 3, 1000.0, x / 720) for x in range(500)]
    assert len(steps(wander)) == 0
    assert found(wander).sum() == 0


def test_the_number_of_gps_points_does_not_matter():
    assert found(walk(end=3001, every=10)) == pytest.approx(
        found(walk(end=3001, every=100)), abs=0.02)


def test_a_walk_off_the_map_is_harmless():
    assert found([(-500.0, -500.0, 0), (-400.0, -500.0, 0.05)]).sum() == 0


def test_searching_moves_the_chance_elsewhere():
    chance = np.array([0.5, 0.3])
    now, outside = after_search(chance * (1 - np.array([0.6, 0.0])), 0.2)
    assert now[0] == pytest.approx(0.5 * 0.4 / 0.7)
    assert now[1] == pytest.approx(0.3 / 0.7) and outside == pytest.approx(0.2 / 0.7)
    assert now.sum() + outside == pytest.approx(1)
