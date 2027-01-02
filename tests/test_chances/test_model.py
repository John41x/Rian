"""The chance of each grid cell: circles around where they were last seen."""

import math

import numpy as np
import pytest

from src.chances import model
from src.chances.model import Grid, chances, density, reach, share_within

# 10 km square, with the middle of it at a corner shared by four cells.
GRID = Grid(32612, 420_000, 3_850_000, 200, 200)
MIDDLE = (425_000, 3_855_000)


def test_the_density_is_model_a_of_the_evaluation():
    """evaluation/evaluate.py: exp(-(ln v - mu)^2 / 2 sigma^2 - 2 ln v), fitted 2.72 km, 0.85."""
    metres = np.array([650, 800, 1550, 2720, 2840, 5200, 9000.0])
    theirs = np.exp(-(np.log(metres) - math.log(2720)) ** 2 / (2 * 0.85 ** 2)
                    - 2 * np.log(metres))
    ours = density(metres)
    assert ours / ours[3] == pytest.approx(theirs / theirs[3])


def test_ground_by_the_last_seen_point_counts_as_much_as_any():
    """The curve has a hole in the middle that the cases don't support."""
    near = density(np.array([0, 50, 300, 640.0]))
    assert near == pytest.approx(near[0])
    assert density(np.array([700.0]))[0] < near[0]


def test_the_share_within_a_distance_adds_up_the_density():
    r = np.arange(0.5, 6000)
    added = np.cumsum(density(r) * 2 * math.pi * r)
    for metres in (300, 641, 2000, 6000):
        assert share_within(metres) == pytest.approx(added[metres - 1], rel=0.01)
    assert share_within(2720) == pytest.approx(0.5, abs=0.01)
    assert 0.2 < share_within(1550) < 0.3 and 0.7 < share_within(5200) < 0.8


def test_cells_and_outside_add_to_one():
    for hours in (0, 0.2, 1, 3, 100):
        cells, outside = chances(GRID, MIDDLE, hours)
        assert cells.sum() + outside == pytest.approx(1, abs=1e-12)
        assert cells.min() >= 0


def test_the_chance_of_outside_is_what_the_circles_give():
    cells, outside = chances(GRID, MIDDLE, 100)
    # A square holds more than the circle inside it and less than the one around it.
    assert 1 - share_within(5000 * math.sqrt(2)) < outside < 1 - share_within(5000)
    # Each cell holds about the share of the ring it stands in.
    x, y = GRID.centres()
    within = cells[np.hypot(x - MIDDLE[0], y - MIDDLE[1]) <= 3000].sum()
    assert within == pytest.approx(share_within(3000), abs=0.005)


def test_nothing_beyond_reach_and_nothing_outside_while_the_edge_is_out_of_reach():
    cells, outside = chances(GRID, MIDDLE, 0.4)  # 2 km
    x, y = GRID.centres()
    distance = np.hypot(x - MIDDLE[0], y - MIDDLE[1])
    assert reach(0.4) == 2000
    assert cells[distance > 2000].sum() == 0 and cells[distance <= 2000].sum() == pytest.approx(1)
    assert outside == 0


def test_circles_look_the_same_in_every_direction():
    cells, _ = chances(GRID, MIDDLE, 3)
    square = cells.reshape(200, 200)
    assert square == pytest.approx(square[::-1])
    assert square == pytest.approx(square[:, ::-1])
    assert square == pytest.approx(square.T)


def test_the_trail_weight_is_off_and_only_moves_chance_within_the_map(monkeypatch):
    trail_m = np.where(np.arange(GRID.size) % 200 < 100, 0.0, 1000.0)
    plain, outside = chances(GRID, MIDDLE, 3)
    assert chances(GRID, MIDDLE, 3, trail_m)[0] == pytest.approx(plain)
    monkeypatch.setattr(model, "TRAIL_WEIGHT", 5.0)
    weighted, same = chances(GRID, MIDDLE, 3, trail_m)
    assert same == outside and weighted.sum() == pytest.approx(plain.sum())
    assert weighted[trail_m == 0].sum() > plain[trail_m == 0].sum()
