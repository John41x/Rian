"""The offline pack, from a made-up hill so no real data is needed."""

import gzip
import json
from dataclasses import replace

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

from src.sections import pack as packing
from src.sections.pack import build_pack
from src.sections.store import save_sections
from src.sources.trails import CATHEDRAL_ROCK, TRAILS
from src import database
from tests.test_sections.test_sections_api import section

SECTIONS = {"type": "FeatureCollection", "features": [
    {"type": "Feature", "geometry": {"type": "LineString",
                                     "coordinates": [[-111.79, 34.82], [-111.789, 34.821]]},
     "properties": {"id": "a", "name": "A"}}]}


def make_data(folder):
    """A 500 m cone from 1,200 m to 1,300 m with a gap in one corner, and one peak."""
    rows, columns = np.mgrid[0:100, 0:100]
    metres = np.maximum(1200, 1300 - 2.5 * np.hypot(rows - 50, columns - 50)).astype("float32")
    metres[:5, :5] = -3.4e38
    folder.mkdir(parents=True, exist_ok=True)
    with rasterio.open(folder / "dem.tif", "w", driver="GTiff", height=100, width=100, count=1,
                       dtype="float32", crs="EPSG:26912",
                       transform=from_origin(427000, 3854000, 5, 5)) as grid:
        grid.write(metres, 1)
    peak = {"type": "Feature", "geometry": {"type": "Point", "coordinates": [-111.79, 34.82]},
            "properties": {"kind": "peak", "name": "Cone", "ele": 1300.0}}
    (folder / "trails.json").write_text(json.dumps({"data": {"features": [peak]}}))


def opened(body):
    return json.loads(gzip.decompress(body))


def test_contours_are_every_40_feet_with_index_lines_every_200(tmp_path):
    make_data(tmp_path)
    version, body = build_pack(CATHEDRAL_ROCK, SECTIONS, tmp_path)
    pack = opened(body)
    assert pack["version"] == version
    heights = [f["properties"]["ele"] for f in pack["contours"]["features"]]
    assert len(heights) > 5
    assert all(b - a == 40 for a, b in zip(heights, heights[1:]))
    assert all(f["properties"]["index"] == (f["properties"]["ele"] % 200 == 0)
               for f in pack["contours"]["features"])
    # The cone is between 3,937 and 4,265 ft; the gap makes no lines of its own.
    assert 3937 <= heights[0] and heights[-1] <= 4265
    point = pack["contours"]["features"][0]["geometry"]["coordinates"][0][0]
    assert -112 < point[0] < -111 and 34 < point[1] < 35
    assert point == [round(point[0], 5), round(point[1], 5)]
    assert pack["peaks"]["features"][0]["properties"] == {"name": "Cone", "ele_ft": 4265}
    assert pack["sections"] == SECTIONS
    assert pack["bbox"] == list(CATHEDRAL_ROCK.bbox)


def test_the_pack_is_computed_once_and_again_when_sections_change(tmp_path, monkeypatch):
    make_data(tmp_path)
    first, body = build_pack(CATHEDRAL_ROCK, SECTIONS, tmp_path)
    monkeypatch.setattr(packing, "contours", lambda dem: pytest.fail("computed twice"))
    assert build_pack(CATHEDRAL_ROCK, SECTIONS, tmp_path) == (first, body)
    monkeypatch.undo()
    second, _ = build_pack(CATHEDRAL_ROCK, {**SECTIONS, "features": []}, tmp_path)
    assert second != first
    assert [p.name for p in tmp_path.glob("pack-*")] == [f"pack-{second}.json.gz"]


def test_no_trail_data_is_an_error(tmp_path):
    with pytest.raises(FileNotFoundError):
        build_pack(CATHEDRAL_ROCK, SECTIONS, tmp_path)


async def test_the_api_sends_gzip_with_an_etag(client, trail, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setitem(TRAILS, trail, replace(CATHEDRAL_ROCK, slug=trail))
    monkeypatch.setattr(packing, "cache_folder", lambda _: tmp_path)
    url = f"/api/v1/trails/{trail}/pack"
    assert (await client.get(url)).status_code == 503  # no sections yet
    async with database.session_factory() as session:
        await save_sections(session, trail, [section("A")])
    assert (await client.get(url)).status_code == 503  # no trail data yet
    make_data(tmp_path)

    response = await client.get(url)
    assert response.status_code == 200
    assert response.headers["content-encoding"] == "gzip"
    assert response.json()["sections"]["features"][0]["properties"]["name"] == "A"
    etag = response.headers["etag"]
    assert etag == f'"{response.json()["version"]}"'

    again = await client.get(url, headers={"If-None-Match": etag})
    assert again.status_code == 304 and not again.content
    plain = await client.get(url, headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in plain.headers and plain.json() == response.json()


async def test_unknown_trail_has_no_pack(client):  # noqa: F811
    assert (await client.get("/api/v1/trails/nowhere/pack")).status_code == 404
