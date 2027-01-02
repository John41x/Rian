"""Walking times over terrain."""

import math

import numpy as np
import pytest

from src.terrain.walking import (
    land_cover_multiplier,
    seconds_per_metre,
    tobler_speed_kmh,
    travel_time_grid,
)

CELL = 10.0
SIDE = 41
MIDDLE = SIDE // 2
FLAT = np.zeros((SIDE, SIDE))
FLAT_PACE = seconds_per_metre(0.0)


def test_tobler_speed():
    assert tobler_speed_kmh(0.0) == pytest.approx(6.0 * math.exp(-0.175))
    assert tobler_speed_kmh(-10.0) > tobler_speed_kmh(10.0)
    assert tobler_speed_kmh(35.0) < tobler_speed_kmh(0.0)


def test_land_cover_slows_walking():
    names = np.array([["road_graded", "scrub"]])
    assert land_cover_multiplier(names).tolist() == [[1.0, 4.5]]
    with pytest.raises(KeyError):
        land_cover_multiplier("lava")


def test_flat_diagonal_time_is_right():
    times = travel_time_grid(FLAT, CELL, "road_graded")
    assert times[MIDDLE, MIDDLE] == 0
    straight = math.hypot(15, 15) * CELL * FLAT_PACE
    assert times[MIDDLE + 15, MIDDLE + 15] == pytest.approx(straight, rel=0.01)


def test_flat_times_are_within_9_percent_of_a_straight_line():
    times = travel_time_grid(FLAT, CELL, "road_graded")
    rows, cols = np.indices(FLAT.shape)
    straight = np.hypot(rows - MIDDLE, cols - MIDDLE) * CELL * FLAT_PACE
    away = straight > 0
    ratio = times[away] / straight[away]
    assert ratio.min() >= 1 - 1e-9
    assert ratio.max() <= 1.09


def test_uphill_takes_longer_than_downhill():
    rising_south = np.indices(FLAT.shape)[0] * 2.0  # 2 m per 10 m row
    times = travel_time_grid(rising_south, CELL, "road_graded")
    assert times[MIDDLE + 10, MIDDLE] > times[MIDDLE - 10, MIDDLE]


def test_a_wall_has_to_be_walked_around():
    ground = np.full(FLAT.shape, "road_graded", dtype=object)
    ground[MIDDLE + 5, 5:-5] = "barrier"
    times = travel_time_grid(FLAT, CELL, ground)
    assert times[MIDDLE + 10, MIDDLE] > times[MIDDLE - 10, MIDDLE] * 2
    assert np.isinf(times[MIDDLE + 5, MIDDLE])


def test_a_diagonal_wall_does_not_leak():
    ground = np.full((9, 9), "road_graded", dtype=object)
    rows, cols = np.indices(ground.shape)
    ground[rows + cols == 10] = "barrier"  # corner to corner, past the start at (4, 4)
    times = travel_time_grid(np.zeros((9, 9)), CELL, ground)
    assert np.isinf(times[rows + cols > 10]).all()
    assert np.isfinite(times[rows + cols < 10]).all()


def test_cells_without_elevation_are_not_crossed():
    ground = FLAT.copy()
    ground[MIDDLE + 5, :] = np.nan
    times = travel_time_grid(ground, CELL, "road_graded")
    assert np.isinf(times[MIDDLE + 5:, :]).all()
