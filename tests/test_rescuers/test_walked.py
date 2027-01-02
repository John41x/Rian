"""Cutting a track where nobody walked."""

from datetime import datetime, timedelta, timezone

from src.rescuers.walked import walked

START = datetime(2026, 5, 1, tzinfo=timezone.utc)


def fix(seconds, north_m):
    return (START + timedelta(seconds=seconds), -111.79, 34.82 + north_m / 110_950)


def norths(parts):
    return [[round((lat - 34.82) * 110_950) for _, _, lat in part] for part in parts]


def test_a_steady_walk_is_one_stretch():
    assert norths(walked([fix(0, 0), fix(10, 12), fix(70, 80)])) == [[0, 12, 80]]


def test_a_signal_gap_cuts_it():
    parts = walked([fix(0, 0), fix(10, 10), fix(71, 20), fix(80, 30)])
    assert norths(parts) == [[0, 10], [20, 30]]


def test_a_gps_jump_is_left_out():
    parts = walked([fix(0, 0), fix(10, 10), fix(20, 400), fix(30, 20), fix(40, 30)])
    assert norths(parts) == [[0, 10], [20, 30]]


def test_speed_only_counts_over_a_real_distance():
    assert norths(walked([fix(0, 0), fix(1, 29)])) == [[0, 29]]  # noise, however quick
    assert walked([fix(0, 0), fix(5, 31)]) == []  # 6 m/s
    assert norths(walked([fix(0, 0), fix(10, 39)])) == [[0, 39]]  # 3.9 m/s


def test_one_fix_or_none_goes_nowhere():
    assert walked([]) == [] and walked([fix(0, 0)]) == []
