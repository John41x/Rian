"""Which OpenStreetMap trails are on the Forest Service map."""

import json
from pathlib import Path

from src.sources import forest_service, osm
from src.sources.match import match

FIXTURES = Path(__file__).parent / "fixtures"


def _inputs():
    load = lambda name: json.loads((FIXTURES / name).read_text())
    return osm.parse(load("osm.json")), forest_service.parse(load("forest_service.json"))


def _by_id(collection):
    return {f["properties"]["id"]: f["properties"] for f in collection["features"]}


def test_cathedral_rock_trail_matches_170_and_side_paths_do_not():
    trails = _by_id(match(*_inputs()))
    main = trails[205239308]
    assert (main["official"], main["official_number"]) == (True, "170")
    assert 0.55 < main["length_miles"] < 0.62
    assert main["walkway"] is False
    for side_path in (980402417, 1358666903):
        assert trails[side_path]["official"] is False
        assert trails[side_path]["official_number"] is None
    assert "official" not in trails[359263691]  # peaks pass through untouched


def test_without_forest_service_data_official_is_unknown():
    osm_data, _ = _inputs()
    assert _by_id(match(osm_data, None))[205239308]["official"] is None


def _line(lat_offset, **properties):
    return {"type": "Feature", "properties": properties, "geometry": {
        "type": "LineString",
        "coordinates": [[-111.77, 34.795 + lat_offset], [-111.76, 34.795 + lat_offset]]}}


def test_distance_limit_is_25_metres():
    forest = {"features": [_line(0, number="1")]}
    near, far = _line(0.00018), _line(0.00030)  # about 20 m and 33 m north
    result = match({"features": [near, far]}, forest)["features"]
    assert [f["properties"]["official"] for f in result] == [True, False]
