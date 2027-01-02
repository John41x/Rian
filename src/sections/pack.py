"""Everything the phone needs to show a trail without signal, as one gzipped JSON.

The phone keeps this beside its saved map tiles. Contours are drawn from the cached
elevation grid, so they cost the phone nothing and need no second download.
"""

from __future__ import annotations

import gzip
import hashlib
import json
from dataclasses import asdict
from pathlib import Path

import contourpy
import numpy as np
import rasterio
from rasterio.warp import transform
from shapely.geometry import LineString

from src.sources import elevation, forest_service, osm
from src.sources.ingest import cache_folder
from src.sources.trails import Trail

FORMAT = 2  # raise it when the pack's shape or the contour settings change
FEET_PER_METRE = 3.28084
STEP_FEET = 40
INDEX_FEET = 200
SIMPLIFY_METRES = 1.5
MIN_METRES = 40  # shorter rings are single boulders and noise
ATTRIBUTION = [osm.ATTRIBUTION, forest_service.ATTRIBUTION, elevation.ATTRIBUTION]


def contours(dem: Path) -> dict:
    """Height lines every 40 ft as GeoJSON, one feature per height."""
    with rasterio.open(dem) as grid:
        metres = grid.read(1).astype("float64")
        to_utm, crs = grid.transform, grid.crs
        rows, columns = metres.shape
    # The service marks gaps with very large negative numbers.
    feet = np.ma.masked_less(np.ma.masked_invalid(metres), -1000) * FEET_PER_METRE
    # Cell centres.
    x = to_utm.c + to_utm.a * (np.arange(columns) + 0.5)
    y = to_utm.f + to_utm.e * (np.arange(rows) + 0.5)
    generator = contourpy.contour_generator(x, y, feet)

    features = []
    first = int(np.ceil(feet.min() / STEP_FEET)) * STEP_FEET
    for level in range(first, int(feet.max()) + 1, STEP_FEET):
        lines = []
        for points in generator.lines(level):
            line = LineString(points)
            if line.length < MIN_METRES:
                continue
            east, north = line.simplify(SIMPLIFY_METRES).coords.xy
            lon, lat = transform(crs, "EPSG:4326", list(east), list(north))
            lines.append([[round(a, 5), round(b, 5)] for a, b in zip(lon, lat)])
        if lines:
            features.append({
                "type": "Feature",
                "properties": {"ele": level, "index": level % INDEX_FEET == 0},
                "geometry": {"type": "MultiLineString", "coordinates": lines},
            })
    return {"type": "FeatureCollection", "features": features}


def peaks(trails_file: Path) -> dict:
    """The named and unnamed high points of the cached trail map."""
    found = []
    for feature in json.loads(trails_file.read_text())["data"]["features"]:
        if feature["geometry"]["type"] != "Point":
            continue
        metres = feature["properties"].get("ele")
        found.append({
            "type": "Feature",
            "geometry": feature["geometry"],
            "properties": {"name": feature["properties"].get("name"),
                           "ele_ft": None if metres is None else round(metres * FEET_PER_METRE)},
        })
    return {"type": "FeatureCollection", "features": found}


def _write(path: Path, body: bytes) -> None:
    temporary = path.with_suffix(".tmp")
    temporary.write_bytes(body)
    temporary.replace(path)
    for old in path.parent.glob("pack-*.json.gz"):
        if old != path:
            old.unlink(missing_ok=True)


def build_pack(trail: Trail, sections: dict, folder: Path | None = None) -> tuple[str, bytes]:
    """The pack's version and its gzipped JSON, computed once for each version.

    Raises FileNotFoundError when the trail's data has not been loaded.
    """
    folder = folder or cache_folder(trail)
    dem, trails_file = folder / elevation.FILE_NAME, folder / "trails.json"
    summits = peaks(trails_file)
    described = {key: value for key, value in asdict(trail).items()
                 if key in ("slug", "name", "area", "lat", "lon", "bbox", "view")}
    # Only what goes into the pack, so reloading the same data keeps the version.
    inputs = json.dumps([FORMAT, described, sections, summits], sort_keys=True).encode()
    version = hashlib.sha256(inputs + hashlib.sha256(dem.read_bytes()).digest()).hexdigest()[:16]

    saved = folder / f"pack-{version}.json.gz"
    if saved.exists():
        return version, saved.read_bytes()
    pack = described | {
        "version": version,
        "attribution": ATTRIBUTION,
        "sections": sections,
        "contours": contours(dem),
        "peaks": summits,
    }
    body = gzip.compress(json.dumps(pack, separators=(",", ":")).encode(), mtime=0)
    _write(saved, body)
    return version, body
