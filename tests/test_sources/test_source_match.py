"""Which OpenStreetMap trails are on the Forest Service map."""

import json
from pathlib import Path

from src.sources import forest_service, osm
from src.sources.match import match

FIXTURES = Path(__file__).parent / "fixtures"


def _inputs():
    load = lambda name: json.loads((FIXTURES / name).read_text())
    return osm.parse(load("osm.json")), forest_service.parse(load("forest_service.json"))


def _by_name(collection):
    return {f["properties"]["name"]: f["properties"] for f in collection["features"]}


def test_castle_rock_social_trail_is_not_official():
    trails = _by_name(match(*_inputs()))
    assert trails["Castle Rock Social Trail"]["official"] is False
    assert trails["Castle Rock Social Trail"]["official_number"] is None
    assert 0.65 < trails["Castle Rock Social Trail"]["length_miles"] < 0.8
    assert trails["Made in the Shade Trail"]["official"] is True
    assert trails["Made in the Shade Trail"]["walkway"] is False
    assert trails["Made in the Shade Trail"]["official_number"] == "173C"
    assert "official" not in trails["Bell Rock"]  # peaks pass through untouched


def test_without_forest_service_data_official_is_unknown():
    osm_data, _ = _inputs()
    assert _by_name(match(osm_data, None))["Castle Rock Social Trail"]["official"] is None


def _line(lat_offset, **properties):
    return {"type": "Feature", "properties": properties, "geometry": {
        "type": "LineString",
        "coordinates": [[-111.77, 34.795 + lat_offset], [-111.76, 34.795 + lat_offset]]}}


def test_distance_limit_is_25_metres():
    forest = {"features": [_line(0, number="1")]}
    near, far = _line(0.00018), _line(0.00030)  # about 20 m and 33 m north
    result = match({"features": [near, far]}, forest)["features"]
    assert [f["properties"]["official"] for f in result] == [True, False]
