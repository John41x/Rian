"""Caching, failures and the web endpoints. No network: the sources are stand-ins."""

import json
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from src.app import PAGE, app
from src.sources import ingest as ingest_module
from src.sources import weather
from src.sources.base import SourceResult, get, new_client
from src.sources.trails import CATHEDRAL_ROCK

OLD = "2020-01-01T00:00:00+00:00"


def fake_source(key, calls, data=None, fail=False):
    async def fetch(client, trail):
        calls.append(key)
        if fail:
            raise httpx.ConnectError("no route")
        return SourceResult(key, key.title(), "ok", "fine", data)

    return SimpleNamespace(KEY=key, LABEL=key.title(), ATTRIBUTION="test", fetch=fetch)


async def run(tmp_path):
    return {r.key: r async for r in ingest_module.ingest(CATHEDRAL_ROCK, tmp_path)}


def use(monkeypatch, *sources, max_age=3600):
    monkeypatch.setattr(ingest_module, "SOURCES", tuple((s, max_age) for s in sources))


async def test_fresh_cache_is_reused_with_its_time(tmp_path, monkeypatch):
    calls = []
    use(monkeypatch, fake_source("weather", calls))
    first = (await run(tmp_path))["weather"]
    second = (await run(tmp_path))["weather"]
    assert calls == ["weather"]
    assert second.fetched_at == first.fetched_at


async def test_old_cache_is_returned_as_stale_when_refresh_fails(tmp_path, monkeypatch):
    good = SourceResult("weather", "Weather", "ok", "fine", {"n": 1}, fetched_at=OLD)
    ingest_module._write_cache(tmp_path, good)
    use(monkeypatch, fake_source("weather", [], fail=True))
    result = (await run(tmp_path))["weather"]
    assert (result.status, result.stale, result.data, result.fetched_at) == ("ok", True, {"n": 1}, OLD)
    assert result.error == "Couldn't reach the service"
    # The cached copy itself is left as it was.
    assert json.loads((tmp_path / "weather.json").read_text())["stale"] is False


async def test_one_failure_does_not_stop_the_others(tmp_path, monkeypatch):
    use(monkeypatch, fake_source("weather", [], fail=True), fake_source("water", []))
    results = await run(tmp_path)
    assert results["water"].status == "ok"
    assert (results["weather"].status, results["weather"].data) == ("failed", None)
    assert not (tmp_path / "weather.json").exists()


async def test_a_real_source_pointed_at_a_bad_host_fails_cleanly(tmp_path, monkeypatch):
    def unreachable(request):
        raise httpx.ConnectError("name not found", request=request)

    monkeypatch.setattr(weather, "API", "https://bad-host.invalid")
    monkeypatch.setattr(ingest_module, "new_client",
                        lambda: new_client(transport=httpx.MockTransport(unreachable)))
    use(monkeypatch, weather)
    result = (await run(tmp_path))["weather"]
    assert (result.status, result.summary) == ("failed", "Weather didn't load")
    assert result.error == "Couldn't reach the service"


async def test_error_status_is_explained(tmp_path):
    transport = httpx.MockTransport(lambda request: httpx.Response(503))
    async with new_client(transport=transport) as client:
        with pytest.raises(httpx.HTTPStatusError) as caught:
            await get(client, "https://example.org")
    assert ingest_module._explain(caught.value) == "The service answered with an error (503)"


def _trail_data():
    line = {"type": "Feature", "properties": {"name": "A", "walkway": False}, "geometry": {
        "type": "LineString", "coordinates": [[-111.77, 34.795], [-111.76, 34.795]]}}
    return {"type": "FeatureCollection", "features": [line]}


@pytest.mark.parametrize("forest_fails, official", [(False, True), (True, None)])
async def test_combined_trails_follow_both_sources(tmp_path, monkeypatch, forest_fails, official):
    forest = _trail_data()
    forest["features"][0]["properties"] = {"number": "7"}
    use(monkeypatch, fake_source("osm", [], _trail_data()),
        fake_source("forest_service", [], forest, fail=forest_fails))
    results = await run(tmp_path)
    assert list(results)[-1] == "trails"
    assert results["trails"].data["features"][0]["properties"]["official"] is official
    assert (tmp_path / "trails.json").exists()


async def test_no_trail_map_without_openstreetmap(tmp_path, monkeypatch):
    use(monkeypatch, fake_source("osm", [], fail=True),
        fake_source("forest_service", [], {"features": []}))
    trails = (await run(tmp_path))["trails"]
    assert (trails.status, trails.data) == ("failed", None)


def test_load_streams_each_source_then_done(tmp_path, monkeypatch):
    use(monkeypatch, fake_source("weather", []), fake_source("water", [], fail=True))
    monkeypatch.setattr(ingest_module, "cache_folder", lambda trail: tmp_path)
    response = TestClient(app).get("/api/trails/cathedral-rock/load")
    assert response.headers["content-type"].startswith("text/event-stream")
    events = [block.split("\n") for block in response.text.strip().split("\n\n")]
    assert [e[0] for e in events] == ["event: source", "event: source", "event: done"]
    sent = {json.loads(e[1][6:])["key"]: json.loads(e[1][6:])["status"] for e in events[:2]}
    assert sent == {"weather": "ok", "water": "failed"}


def test_conditions_are_only_what_changes_by_the_hour(tmp_path, monkeypatch):
    hourly = fake_source("weather", []), fake_source("fires", [], fail=True)
    use(monkeypatch, *hourly, fake_source("osm", []))
    monkeypatch.setattr(ingest_module, "HOURLY", hourly)
    monkeypatch.setattr(ingest_module, "cache_folder", lambda trail: tmp_path)
    client = TestClient(app)
    found = client.get("/api/trails/cathedral-rock/conditions").json()
    assert {key: result["status"] for key, result in found.items()} == {
        "weather": "ok", "fires": "failed"}
    assert client.get("/api/trails/nowhere/conditions").status_code == 404


def test_unknown_trail_is_404_and_list_works():
    client = TestClient(app)
    assert client.get("/api/trails/nowhere/load").status_code == 404
    [trail] = client.get("/api/trails").json()
    assert (trail["slug"], trail["name"]) == ("cathedral-rock", "Cathedral Rock")


@pytest.mark.skipif(not PAGE.is_dir(), reason="page not built: cd web && npm run build")
def test_built_page_is_served():
    assert TestClient(app).get("/").status_code == 200


async def test_a_trail_map_cached_without_roads_is_fetched_again(tmp_path, monkeypatch):
    ingest_module._write_cache(tmp_path, SourceResult("osm", "Osm", "ok", "old", _trail_data()))
    calls = []
    source = fake_source("osm", calls, _trail_data() | {"roads": []})
    # Only the real OpenStreetMap module gets this rule, so stand the fake in for it.
    monkeypatch.setattr(ingest_module, "osm", source)
    use(monkeypatch, source)
    assert (await run(tmp_path))["osm"].data["roads"] == []
    await run(tmp_path)
    assert calls == ["osm"]  # the new copy has roads, so it is reused


@pytest.mark.parametrize("osm_fails", [False, True])
async def test_visits_are_only_sent_once_checked(tmp_path, monkeypatch, osm_fails):
    osm_data = _trail_data() | {"roads": []}
    osm_data["features"][0]["geometry"]["coordinates"] = [[-111.80, 34.82], [-111.79, 34.82]]
    point = {"type": "Feature", "geometry": {"type": "Point", "coordinates": [-111.795, 34.821]},
             "properties": {"date": "2026-01-01", "accuracy_m": 5, "link": "x", "visit": 0}}
    use(monkeypatch, fake_source("visits", [], {"features": [point]}),
        fake_source("osm", [], osm_data, fail=osm_fails))
    sent = [r async for r in ingest_module.ingest(CATHEDRAL_ROCK, tmp_path)]
    [visits_result] = [r for r in sent if r.key == "visits"]
    if osm_fails:
        assert (visits_result.status, visits_result.data) == ("failed", None)
    else:
        assert visits_result.data["features"][0]["properties"]["trail_ft"] > 100
