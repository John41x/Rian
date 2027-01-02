"""Off-trail visits: paging, privacy, distance from mapped ways and merging."""

import json
from pathlib import Path

import httpx
import pytest

from src.sources import ingest as ingest_module
from src.sources import osm, visits
from src.sources.base import SourceResult, new_client
from src.sources.trails import CATHEDRAL_ROCK

FIXTURES = Path(__file__).parent / "fixtures"
BBOX = CATHEDRAL_ROCK.bbox
LAT, LON = 34.82, -111.79
NORTH_10_M, NORTH_40_M, NORTH_70_M, NORTH_200_M = 0.00009, 0.00036, 0.00063, 0.0018


def load():
    return json.loads((FIXTURES / "visits.json").read_text())


def _map(roads=()):
    """One trail running east to west, and any roads."""
    return {"features": [{
        "type": "Feature", "properties": {"walkway": False},
        "geometry": {"type": "LineString", "coordinates": [[LON - 0.005, LAT], [LON + 0.005, LAT]]},
    }], "roads": list(roads)}


def _point(north, visit=0, accuracy=5):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [LON, LAT + north]},
            "properties": {"date": "2026-03-01", "accuracy_m": accuracy, "link": "https://example.org",
                           "visit": visit}}


def _spots(*points, roads=()):
    return visits.off_trail({"features": list(points)}, _map(roads), BBOX)["features"]


def test_parse_keeps_no_observer_and_drops_obscured_points():
    payload = load()
    payload["results"][0]["obscured"] = True
    data = visits.parse([payload])
    assert len(data["features"]) == len(payload["results"]) - 1
    assert set(data["features"][0]["properties"]) == {"date", "accuracy_m", "link", "visit"}
    saved = json.dumps(data)
    assert "user" not in saved and "observer" not in saved


def test_same_observer_and_day_share_a_visit_number():
    payload = load()
    first, second = payload["results"][:2]
    second["user"], second["observed_on"] = first["user"], first["observed_on"]
    features = visits.parse([payload])["features"]
    assert features[0]["properties"]["visit"] == features[1]["properties"]["visit"]


def test_only_points_over_30_m_from_any_way_are_kept():
    [spot] = _spots(_point(NORTH_10_M), _point(NORTH_40_M, visit=1))
    assert spot["geometry"]["coordinates"][1] == LAT + NORTH_40_M
    assert 125 < spot["properties"]["trail_ft"] < 138
    assert "visit" not in spot["properties"]


def test_a_road_counts_as_a_mapped_way_but_not_as_a_trail():
    road = [[LON - 0.005, LAT + NORTH_200_M], [LON + 0.005, LAT + NORTH_200_M]]
    assert _spots(_point(NORTH_200_M), roads=[road]) == []
    [spot] = _spots(_point(NORTH_70_M), roads=[road])
    assert 220 < spot["properties"]["trail_ft"] < 240  # measured to the trail


def test_one_visit_in_one_place_is_one_spot_and_the_most_accurate_stands_for_it():
    near = _point(NORTH_40_M, accuracy=12), _point(NORTH_70_M, accuracy=4)  # 30 m apart
    [spot] = _spots(*near)
    assert spot["properties"]["accuracy_m"] == 4
    assert len(_spots(near[0], _point(NORTH_70_M, visit=1))) == 2  # someone else
    assert len(_spots(near[0], _point(NORTH_200_M))) == 2  # same visit, another place


def test_points_outside_the_loaded_map_are_dropped():
    assert _spots(_point(0.05)) == []


def test_openstreetmap_roads_are_kept_as_bare_coordinates():
    payload = json.loads((FIXTURES / "osm.json").read_text())
    data = osm.parse(payload)
    assert len(data["roads"]) == 1  # the street called Cathedral Rock Trail


@pytest.mark.parametrize("total, expected_pages", [(450, 3), (400, 2), (0, 1), (99999, 20)])
async def test_paging_stops_at_the_end_or_the_cap(monkeypatch, total, expected_pages):
    pauses, asked = [], []

    async def no_wait(seconds):
        pauses.append(seconds)

    def handler(request):
        asked.append(dict(request.url.params))
        return httpx.Response(200, json={"total_results": total,
                                         "results": load()["results"] if total else []})

    monkeypatch.setattr(visits.asyncio, "sleep", no_wait)
    async with new_client(transport=httpx.MockTransport(handler)) as client:
        await visits.fetch(client, CATHEDRAL_ROCK)
    assert [a["page"] for a in asked] == [str(n + 1) for n in range(expected_pages)]
    assert pauses == [1] * (expected_pages - 1)
    assert (asked[0]["acc_below"], asked[0]["geoprivacy"], asked[0]["per_page"]) == ("15", "open", "200")


def _result(key, data):
    status = "ok" if data is not None else "failed"
    return SourceResult(key, key, status, "summary", data)


def test_without_openstreetmap_no_visits_are_shown():
    found = _result("visits", {"features": [_point(NORTH_40_M)]})
    checked = ingest_module.check_visits(found, _result("osm", None), CATHEDRAL_ROCK)
    assert (checked.status, checked.data) == ("failed", None)


def test_checked_visits_replace_the_raw_points():
    found = _result("visits", {"features": [_point(NORTH_10_M), _point(NORTH_40_M)]})
    checked = ingest_module.check_visits(found, _result("osm", _map()), CATHEDRAL_ROCK)
    assert checked.summary == "1 spot away from mapped trails"
    assert len(checked.data["features"]) == 1
