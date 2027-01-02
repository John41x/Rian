"""Every source's parser, against trimmed copies of real responses."""

import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pytest
from rasterio.io import MemoryFile
from rasterio.transform import from_origin

from src.sources import (
    daylight, elevation, fires, forest_service, gps_traces,
    osm, photos, water, weather,
)
from src.sources.base import new_client
from src.sources.trails import CATHEDRAL_ROCK

FIXTURES = Path(__file__).parent / "fixtures"


def load(name: str):
    return json.loads((FIXTURES / name).read_text())


def test_osm_keeps_walkable_lines_and_peaks():
    features = osm.parse(load("osm.json"))["features"]
    ids = {f["properties"]["id"] for f in features}
    assert 16867507 not in ids  # the street that is also called Cathedral Rock Trail
    trail = next(f for f in features if f["properties"]["id"] == CATHEDRAL_ROCK.focus_way)
    assert trail["geometry"]["type"] == "LineString"
    assert trail["properties"]["name"] == "Cathedral Rock Trail"
    assert trail["properties"]["informal"] is False
    assert trail["properties"]["kind"] == "path"
    assert trail["properties"]["surface"] == "ground"
    peak = next(f for f in features if f["properties"]["name"] == "Cathedral Rock")
    assert peak["geometry"]["type"] == "Point"
    assert peak["properties"]["ele"] == 1500
    unnamed = next(f for f in features if f["properties"]["id"] == 7313929527)
    assert unnamed["properties"]["name"] is None


@pytest.mark.parametrize("tags, walkway", [
    ({"highway": "footway", "footway": "sidewalk"}, True),
    ({"highway": "path", "footway": "crossing"}, True),
    ({"highway": "footway", "surface": "concrete"}, True),
    ({"highway": "steps", "surface": "paved"}, True),
    ({"highway": "footway", "surface": "ground"}, False),  # Bell Rock Trail is one of these
    ({"highway": "footway", "surface": "paved", "informal": "yes"}, False),
    ({"highway": "path", "surface": "asphalt"}, False),
    ({"highway": "footway"}, False),
])
def test_town_walkways_are_told_apart_from_trails(tags, walkway):
    assert osm._is_walkway(tags) is walkway


def test_forest_service_names_and_uses():
    features = forest_service.parse(load("forest_service.json"))["features"]
    cathedral = [f["properties"] for f in features if f["properties"]["number"] == "170"]
    assert {p["name"] for p in cathedral} == {"Cathedral Rock"}
    assert 0.55 < sum(p["length_miles"] for p in cathedral) < 0.65
    assert cathedral[0]["uses"] == []  # the sample doesn't state any
    assert forest_service._uses({"bicycle_accpt_disc": "01/01-12/31"}) == ["Bicycles"]


@pytest.mark.parametrize("parse", [forest_service.parse, fires.parse])
def test_arcgis_error_body_is_a_failure(parse):
    with pytest.raises(ValueError, match="Invalid query"):
        parse({"error": {"code": 400, "message": "Invalid query"}})


def _tiff(heights: np.ndarray) -> bytes:
    with MemoryFile() as memory:
        with memory.open(driver="GTiff", width=heights.shape[1], height=heights.shape[0],
                         count=1, dtype="float32", crs="EPSG:26912",
                         transform=from_origin(430000, 3850000, 5, 5)) as dataset:
            dataset.write(heights.astype("float32"), 1)
        return memory.read()


def test_elevation_reads_range_and_ignores_gaps():
    data = elevation.parse(_tiff(np.array([[1234.5, 1600.0], [-3.4e38, 1400.0]])))
    assert data == {"min_m": 1234.5, "max_m": 1600.0, "cell_m": 5.0}


def test_elevation_rejects_nonsense():
    with pytest.raises(ValueError):
        elevation.parse(_tiff(np.array([[1e6, 1e6]])))


def test_gps_splits_ordered_segments_and_keeps_unordered_as_points():
    features = gps_traces.parse([(FIXTURES / "gps_traces.gpx").read_bytes()])["features"]
    shapes = [(f["geometry"]["type"], len(f["geometry"]["coordinates"])) for f in features]
    # Split once on a 200 m jump and once on a four minute pause.
    assert shapes == [("LineString", 3), ("LineString", 2), ("LineString", 2), ("MultiPoint", 2)]


def test_gps_drops_pieces_faster_than_running():
    def segment(step_degrees):  # one point a second heading north
        points = "".join(
            f'<trkpt lat="{34.79 + i * step_degrees}" lon="-111.77">'
            f"<time>2024-01-01T12:00:{i:02d}Z</time></trkpt>" for i in range(5))
        return f"<trk><trkseg>{points}</trkseg></trk>"

    walking, driving = 0.000012, 0.00012  # about 1.3 and 13 m/s
    page = f'<gpx xmlns="http://www.topografix.com/GPX/1/0">{segment(walking)}{segment(driving)}</gpx>'
    data = gps_traces.parse([page.encode()])
    assert len(data["features"]) == 1
    assert data["removed_fast"] == 1


def test_weather_next_hours_and_alerts():
    now = datetime.fromisoformat("2027-01-01T20:30:00-07:00")
    data = weather.parse(load("weather_hourly.json"), load("weather_alerts.json"), now)
    assert len(data["hours"]) == 12
    assert data["hours"][0]["time"] == "2027-01-01T20:00:00-07:00"
    assert data["hours"][0]["temp_f"] == 52
    assert data["hours"][0]["end"] == "2027-01-01T21:00:00-07:00"
    assert data["hours"][0]["wind"] == "13 mph SE"
    assert data["alerts"][0]["event"] == "Flood Watch"
    assert data["alerts"][0]["ends"] == "2027-01-02T17:00:00-07:00"


def test_water_latest_reading_and_missing_value():
    payload = load("water.json")
    data = water.parse(payload)
    assert data["cfs"] == 36.3
    assert data["name"] == "Oak Creek near Sedona"
    assert data["time"].startswith("2027-01-01T18:45")
    payload["value"]["timeSeries"][0]["values"][0]["value"] = [{"value": "-999999", "dateTime": "x"}]
    assert water.parse(payload) is None


def test_fires_keeps_name_and_size():
    payload = {"features": [{"geometry": None,
                             "properties": {"poly_IncidentName": "Test", "poly_GISAcres": 12}}]}
    assert fires.parse(payload)["features"][0]["properties"] == {"name": "Test", "acres": 12}


async def test_an_active_fire_comes_through_with_its_outline():
    import httpx

    transport = httpx.MockTransport(lambda request: httpx.Response(200, json=load("fires.json")))
    async with new_client(transport=transport) as client:
        result = await fires.fetch(client, CATHEDRAL_ROCK)
    assert (result.status, result.summary) == ("ok", "1 active wildfire within 30 km")
    [fire] = result.data["features"]
    assert fire["properties"] == {"name": "Fixture Fire", "acres": 1234.5}
    assert fire["geometry"]["type"] == "Polygon"


def test_daylight_matches_a_published_sunset():
    data = daylight.parse(date(2027, 1, 2), CATHEDRAL_ROCK.lat, CATHEDRAL_ROCK.lon)
    sunset = datetime.fromisoformat(data["sunset"])
    expected = datetime(2027, 1, 3, 0, 27, 39, tzinfo=timezone.utc)
    assert abs(sunset - expected) < timedelta(minutes=2)
    assert data["sunrise"] < data["sunset"] < data["civil_dusk"]


def _commons():
    search = {"query": {"geosearch": [
        {"title": "File:Bell Rock.jpg", "lat": 34.8, "lon": -111.76},
        {"title": "File:No licence.jpg", "lat": 34.8, "lon": -111.76},
    ]}}
    meta = {"Artist": {"value": '<a href="//example.org">A. Person</a>'},
            "LicenseShortName": {"value": "CC BY 2.0"}}
    info = {"query": {"pages": {
        "1": {"title": "File:Bell Rock.jpg", "imageinfo": [{
            "thumburl": "https://example.org/t.jpg",
            "descriptionurl": "https://example.org/p", "extmetadata": meta}]},
        "2": {"title": "File:No licence.jpg", "imageinfo": [{
            "thumburl": "https://example.org/u.jpg", "extmetadata": {}}]},
    }}}
    return search, info


def test_photos_keeps_only_licensed_files_with_plain_credit():
    [photo] = photos.parse(*_commons())
    assert (photo["title"], photo["author"], photo["licence"]) == ("Bell Rock", "A. Person", "CC BY 2.0")


async def test_fetch_sends_the_generic_user_agent_and_reports_no_fires():
    import httpx

    seen = []

    def handler(request):
        seen.append(request.headers["user-agent"])
        return httpx.Response(200, json={"features": []})

    async with new_client(transport=httpx.MockTransport(handler)) as client:
        result = await fires.fetch(client, CATHEDRAL_ROCK)
    assert (result.status, result.summary) == ("empty", "No active wildfires within 30 km")
    assert seen == ["trail-data-client/1.0"]
