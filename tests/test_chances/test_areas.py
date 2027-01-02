"""Search areas made from sections, and the real trail map."""

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest
import shapely

from src.chances.areas import build_areas, grid_for, join_sections
from src.chances.model import CELL_M
from src.chances.store import plan
from src.sections.build import build
from src.sources.match import to_metres, utm_epsg
from src.sources.trails import CATHEDRAL_ROCK, Trail
from tests.test_chances.maps import BOX, SECTIONS


def areas_of(sections=SECTIONS, box=BOX):
    grid = grid_for(box)
    return grid, *build_areas(sections, grid)


def test_sections_join_into_stretches_but_official_never_joins_unofficial():
    stretches = join_sections(SECTIONS)
    for stretch in stretches:
        assert len({s["properties"]["official"] for s in stretch.sections}) == 1
    joined = sorted(sorted(s["properties"]["id"] for s in stretch.sections)
                    for stretch in stretches)
    # Main is 1.2 km in one; Creek is too long for one; the tiny spur joins the other spur.
    assert joined == [["01", "02", "03"], ["04", "05"], ["06"], ["07"]]


def test_names_are_plain_unique_and_the_same_every_time():
    _, areas, _, _ = areas_of()
    names = [a.name for a in areas]
    assert len(set(names)) == len(names)
    assert {"Main", "Unnamed paths off Main", "Creek, west end", "Creek, east end",
            "Off trail near Main", "Off trail near unnamed paths off Main"} <= set(names)
    _, again, _, _ = areas_of(list(reversed(SECTIONS)))
    assert {(a.id, a.name) for a in again} == {(a.id, a.name) for a in areas}


def test_every_cell_is_in_exactly_one_area():
    grid, areas, cells, trail_m = areas_of()
    assert len(cells) == grid.size and 0 <= cells.min() and cells.max() < len(areas)
    assert sum(a.ground_m2 for a in areas) == grid.size * CELL_M ** 2
    for number, area in enumerate(areas):
        mine = cells == number
        assert area.ground_m2 == mine.sum() * CELL_M ** 2
        assert np.all(trail_m[mine] <= 50) if area.kind == "trail" else np.all(trail_m[mine] > 50)
    # The drawn off-trail shapes don't overlap and hold the ground they say.
    shapes = [to_shape(a.geometry, grid.epsg) for a in areas if a.kind == "off_trail"]
    off = sum(a.ground_m2 for a in areas if a.kind == "off_trail")
    assert sum(s.area for s in shapes) == pytest.approx(off, rel=0.001)
    assert shapely.union_all(shapes).area == pytest.approx(off, rel=0.001)


def to_shape(geometry, epsg):
    polygons = geometry["coordinates"]
    if geometry["type"] == "Polygon":
        polygons = [polygons]
    return shapely.union_all([shapely.Polygon(
        to_metres(rings[0], epsg).coords, [to_metres(r, epsg).coords for r in rings[1:]])
        for rings in polygons])


def test_a_trail_in_another_zone_is_measured_there():
    assert utm_epsg(-111.79, 34.82) == 32612 and utm_epsg(-105.62, 40.25) == 32613
    assert utm_epsg(151.2, -33.9) == 32756
    rocky = Trail("t", "T", "Colorado", 40.25, -105.62, (-105.63, 40.24, -105.61, 40.26),
                  "0", (), 0, ((0, 0), (0, 0)))
    assert rocky.epsg == grid_for(rocky.bbox).epsg == 32613
    # 0.01 degrees of latitude is about 1,110 m wherever it is measured.
    assert to_metres([[-105.62, 40.25], [-105.62, 40.26]]).length == pytest.approx(1110, rel=0.005)
    line = {"type": "LineString", "coordinates": [[-105.625, 40.25], [-105.615, 40.25]]}
    section = {"geometry": line, "properties": {"id": "a", "name": "A", "way_name": "A",
                                                "official": True, "length_m": 851.0}}
    now = datetime.now(timezone.utc)
    planned = plan(rocky.bbox, [section], (-105.62, 40.2501), now - timedelta(hours=1), now)
    assert planned["on_trail"] and planned["lat"] == pytest.approx(40.25, abs=1e-5)
    assert sum(c for _, c, _ in planned["areas"]) + planned["outside"] == pytest.approx(1)


def test_the_real_map_three_hours_after_a_sighting_near_the_junction():
    """A sanity check on real data, not a rule in the code."""
    folder = Path("data/trails/cathedral-rock")
    saved = folder / "elevation.json"
    if not saved.exists() or json.loads(saved.read_text()).get("box") != list(CATHEDRAL_ROCK.bbox):
        pytest.skip("Cathedral Rock has not been loaded for its present map area")
    sections = [{"geometry": {"type": "LineString", "coordinates": s["coordinates"]},
                 "properties": {**s, "id": str(s["id"])}} for s in build(CATHEDRAL_ROCK, folder)]
    now = datetime.now(timezone.utc)
    planned = plan(CATHEDRAL_ROCK.bbox, sections, (-111.7895, 34.8226),
                   now - timedelta(hours=3), now)
    ranked = sorted(planned["areas"], key=lambda a: -a[1] / a[0].hours)
    assert sum(c for _, c, _ in ranked) + planned["outside"] == pytest.approx(1)
    assert len({a.name for a, _, _ in ranked}) == len(ranked)
    templeton = [(rank, facts) for rank, (a, _, facts) in enumerate(ranked, 1)
                 if a.name.startswith("Templeton Trail") and a.kind == "trail"]
    assert planned["on_trail"] and min(f["near_m"] for _, f in templeton) < 60
    # Ranked high, though not first: few hikers are found very close to where they were seen.
    assert min(rank for rank, _ in templeton) <= 20
    # The top ten are all worth sending someone to.
    assert all(a.hours * 60 >= 5 for a, _, _ in ranked[:10])
