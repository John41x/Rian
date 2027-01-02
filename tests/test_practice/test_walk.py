"""The practice run's choosing and walking, with no database or emulator."""

import pytest

from practice import walk

# A corner of trails: a square with a tail, and a path that joins none of it.
A, B, C, D = (-111.790, 34.820), (-111.789, 34.820), (-111.789, 34.821), (-111.790, 34.821)
TAIL, FAR, FARTHER = (-111.788, 34.821), (-111.700, 34.800), (-111.699, 34.800)
SQUARE = [[A, B, C, D, A]]
NEAR = walk.graph(SQUARE + [[C, TAIL], [FAR, FARTHER]])


def area(name: str, chance: float, lines: list, kind: str = "trail") -> dict:
    return {"properties": {"id": name, "name": name, "kind": kind, "chance": chance, "hours": 1},
            "geometry": {"type": "MultiLineString", "coordinates": lines}}


def test_path_takes_the_short_way_along_the_trails():
    assert walk.path(NEAR, B, {TAIL}) == [B, C, TAIL]
    assert walk.path(NEAR, A, {FAR}) is None


def test_cover_walks_every_part():
    way = walk.cover(NEAR, TAIL, SQUARE)
    assert way[0] == TAIL
    assert all(b in NEAR[a] for a, b in zip(way, way[1:]))
    walked = {frozenset(pair) for pair in zip(way, way[1:])}
    assert {frozenset(pair) for pair in zip(SQUARE[0], SQUARE[0][1:])} <= walked


def test_points_are_evenly_spaced_and_end_at_the_end():
    points = walk.spaced([A, B, C], 10)
    assert points[-1] == C
    assert all(walk.metres(a, b) <= 10.01 for a, b in zip([A, *points], points))
    assert len(points) == pytest.approx((walk.metres(A, B) + walk.metres(B, C)) / 10, abs=1)


def test_choose_keeps_the_order_and_passes_over_what_cant_be_walked():
    areas = [area("square", 0.1, SQUARE), area("rough", 0.5, SQUARE, "off_trail"),
             area("cut off", 0.3, [[FAR, FARTHER]]), area("tail", 0.2, [[C, TAIL]])]
    chosen, passed = walk.choose(areas, NEAR, A, set())
    assert (chosen["properties"]["name"], passed) == ("tail", ["rough", "cut off"])
    assert walk.choose(areas, NEAR, A, {"tail"})[0]["properties"]["name"] == "square"
    assert walk.choose(areas, NEAR, A, {"tail", "square"})[0] is None
