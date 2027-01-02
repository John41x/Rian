"""How the trail network is cut up, on small hand-made maps."""

import json
from pathlib import Path

import pytest

from src.sections.build import build, map_box
from src.sections.split import MAX_METRES, _length, _segments, climb_and_drop, split
from src.sources.trails import CATHEDRAL_ROCK

# About 91 m of longitude and 111 m of latitude per 0.001 degrees here.
LON, LAT = -111.79, 34.82


def at(east, north):
    """A vertex roughly this many metres from the corner of the test map."""
    return [round(LON + east / 91_400, 7), round(LAT + north / 111_000, 7)]


def way(*points, name=None, official=True, walkway=False):
    return {"type": "Feature",
            "geometry": {"type": "LineString", "coordinates": [at(*p) for p in points]},
            "properties": {"name": name, "official": official, "walkway": walkway}}


def flat(points):
    return [1000.0] * len(points)


def rising_north(points):
    return [y / 10 for _, y in points]


def cut(*ways, heights=flat, roads=None, box=None):
    return split("test", list(ways), heights, roads, box)


def names(sections):
    return sorted(s["name"] for s in sections)


def test_a_t_junction_makes_three_sections_named_from_what_meets():
    sections = cut(way((0, 0), (200, 0), (400, 0), name="Main"),
                   way((200, 0), (200, 150), name="Spur"))
    assert names(sections) == [
        "Main, Spur junction to a dead end",
        "Main, a dead end to Spur junction",
        "Spur, Main junction to a dead end",
    ]


def test_lines_that_cross_without_a_shared_vertex_do_not_join():
    sections = cut(way((0, 0), (200, 0), name="A"), way((100, -100), (100, 100), name="B"))
    assert names(sections) == ["A, a dead end to a dead end", "B, a dead end to a dead end"]


def test_a_dead_end_uphill_is_the_top_end_and_lines_run_uphill():
    section, = cut(way((0, 300), (0, 0), name="Up"), heights=rising_north)
    assert section["name"] == "Up, a dead end to the top end"
    assert section["coordinates"][0] == at(0, 0)
    assert section["climb_m"] > 25 and section["drop_m"] == 0


def test_a_loop_keeps_its_whole_length_and_gets_distinct_ids():
    square = way((0, 0), (300, 0), (300, 300), (0, 300), (0, 0), name="Ring")
    sections = cut(square)
    assert len(sections) == 3
    assert len({s["id"] for s in sections}) == 3
    assert sum(s["length_m"] for s in sections) == pytest.approx(1200, rel=0.01)
    halves = cut(way((0, 0), (200, 0), (200, 200), (0, 200), (0, 0), name="Ring"))
    assert len({s["id"] for s in halves}) == len(halves) == 2


def test_a_long_piece_is_cut_into_equal_parts():
    sections = cut(way((0, 0), (1200, 0), name="Long"))
    lengths = [s["length_m"] for s in sections]
    assert len(lengths) == 3 and max(lengths) <= MAX_METRES
    assert max(lengths) - min(lengths) < 1
    assert sorted(names(sections))[1] == "Long, a dead end to a dead end, part 2 of 3"


def test_a_stub_joins_the_same_name_and_otherwise_stays():
    main = way((0, 0), (200, 0), (220, 0), name="Main")
    side = way((200, 0), (200, 100), name="Side")
    sections = cut(main, side)
    assert len(sections) == 2  # the 20 m past the junction went into Main
    assert max(s["length_m"] for s in sections) == pytest.approx(220, abs=2)
    alone = cut(way((0, 0), (200, 0), name="A"), way((200, 0), (220, 0), name="B"))
    assert len(alone) == 2
    unofficial = way((200, 0), (220, 0), name="A", official=False)
    assert len(cut(way((0, 0), (200, 0), name="A"), unofficial)) == 2


def test_lines_are_clipped_to_the_map_and_each_visit_is_its_own_piece():
    box = (*at(0, 0), *at(100, 100))
    weave = way((50, 50), (150, 50), (150, 80), (50, 80), name="A")
    sections = cut(weave, box=box)
    assert names(sections) == ["A, a dead end to the edge of the map, north side",
                               "A, a dead end to the edge of the map, south side"]
    assert sum(s["length_m"] for s in sections) == pytest.approx(100, rel=0.01)
    assert all(box[0] <= x <= box[2] for s in sections for x, _ in s["coordinates"])


def test_same_name_ways_merge_through_a_plain_vertex_but_not_a_change():
    assert len(cut(way((0, 0), (100, 0), name="A"), way((100, 0), (200, 0), name="A"))) == 1
    assert len(cut(way((0, 0), (100, 0), name="A"), way((100, 0), (200, 0), name="B"))) == 2
    assert len(cut(way((0, 0), (100, 0), name="A"),
                   way((100, 0), (200, 0), name="A", official=False))) == 2


def test_unnamed_paths_roads_walkways_and_repeated_stretches():
    main = way((0, 0), (200, 0), (400, 0), name="Main")
    spur = way((200, 0), (200, 150))
    road = {tuple(round(v, 5) for v in at(0, 0)): "Back O' Beyond Road"}
    sections = cut(main, main, spur, way((400, 0), (500, 0), walkway=True), roads=road)
    assert "Unnamed path off Main" in names(sections)
    assert any("Back O' Beyond Road" in n for n in names(sections))
    assert sum(s["length_m"] for s in sections) == pytest.approx(550, rel=0.01)


def test_ids_do_not_depend_on_drawing_direction():
    one = [way((0, 0), (400, 50), (900, 0), name="A"), way((400, 50), (400, 300))]
    back = [way((900, 0), (400, 50), (0, 0), name="A"), way((400, 300), (400, 50))]
    assert {s["id"] for s in cut(*one)} == {s["id"] for s in cut(*back)}


def test_small_wiggles_are_not_climb():
    line = [at(0, 0), at(100, 0)]
    assert climb_and_drop(line, lambda p: [i % 2 for i in range(len(p))]) == (0, 0)
    assert climb_and_drop(line, lambda p: [i * 3 for i in range(len(p))])[1] == 0


def test_a_line_off_the_elevation_grid_has_unknown_climb_not_zero():
    section, = cut(way((0, 0), (100, 0), name="A"), heights=lambda p: [float("nan")] * len(p))
    assert section["climb_m"] is None and section["drop_m"] is None


def test_the_real_trail_map_loses_nothing():
    folder = Path("data/trails/cathedral-rock")
    if not ((folder / "trails.json").exists() and (folder / "dem.tif").exists()
            and json.loads((folder / "elevation.json").read_text()).get("box")
            == list(CATHEDRAL_ROCK.bbox)):
        pytest.skip("Cathedral Rock has not been loaded for its present map area")
    features = json.loads((folder / "trails.json").read_text())["data"]["features"]
    segments, _ = _segments(features, map_box(CATHEDRAL_ROCK))
    before = sum(_length(list(segment)) for segment in segments)
    sections = build(CATHEDRAL_ROCK, folder)
    assert sum(s["length_m"] for s in sections) == pytest.approx(before, rel=0.001)
    assert max(s["length_m"] for s in sections) <= MAX_METRES
    assert len({s["id"] for s in sections}) == len(sections)
    assert len({s["name"] for s in sections}) == len(sections)
    assert all(s["climb_m"] is not None for s in sections)
    stretches = [frozenset((tuple(a), tuple(b)))
                 for s in sections for a, b in zip(s["coordinates"], s["coordinates"][1:])]
    assert len(set(stretches)) == len(stretches)


def test_repeated_names_get_a_compass_side():
    sections = cut(way((0, 0), (200, 0), name="Main"), way((900, 0), (1100, 0), name="Main"))
    assert names(sections) == ["Main, a dead end to a dead end, east side",
                               "Main, a dead end to a dead end, west side"]
