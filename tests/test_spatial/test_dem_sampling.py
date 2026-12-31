"""Unit tests for DEM GeoTIFF window sampling and graceful fallback."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import AsyncMock, patch

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin

from src.common.schemas import EntityClass
from src.spatial.service import SpatialService, _read_dem_window


def _write_test_dem(path: Path, *, positive_y: bool = False) -> tuple[float, float]:
    width, height = 100, 100
    res = 0.0001
    west = -119.85
    north = 36.76
    rows = np.arange(height, dtype=np.float32)[:, None]
    cols = np.arange(width, dtype=np.float32)[None, :]
    # Distinct non-flat terrain (ridge + slope)
    elev = 200.0 + 3.0 * rows + 2.0 * cols
    elev[0, 0] = -9999.0

    if positive_y:
        transform = rasterio.Affine.translation(west, 36.75) @ rasterio.Affine.scale(res, res)
        center_lat = 36.75 + (height / 2) * res
    else:
        transform = from_origin(west, north, res, res)
        center_lat = north - (height / 2) * res

    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        height=height,
        width=width,
        count=1,
        dtype="float32",
        crs="EPSG:4326",
        transform=transform,
        nodata=-9999.0,
    ) as dst:
        dst.write(elev, 1)

    center_lon = west + (width / 2) * res
    return center_lon, center_lat


def test_read_dem_window_samples_real_elevation(tmp_path: Path):
    dem = tmp_path / "dem.tif"
    lon, lat = _write_test_dem(dem, positive_y=False)

    grid = _read_dem_window(dem, lon, lat, radius_meters=150.0, side=31)
    assert grid is not None
    assert grid.shape == (31, 31)
    assert np.all(np.isfinite(grid))
    # Elevation varies meaningfully (not flat or synthetic constant)
    assert float(grid.max() - grid.min()) > 10.0


def test_read_dem_window_handles_positive_y_transform_and_bounds(tmp_path: Path):
    dem = tmp_path / "dem_inv.tif"
    lon, lat = _write_test_dem(dem, positive_y=True)

    # Slightly overlapping edge window clamps safely
    grid = _read_dem_window(dem, lon - 0.0045, lat, radius_meters=250.0, side=21)
    assert grid is not None
    assert grid.shape == (21, 21)
    assert np.all(np.isfinite(grid))

    # Completely out-of-bounds returns None cleanly
    assert _read_dem_window(dem, -100.0, 10.0, radius_meters=200.0, side=21) is None


def test_read_dem_window_missing_file_returns_none(tmp_path: Path):
    assert _read_dem_window(tmp_path / "missing.tif", -119.82, 36.745, 200.0, 21) is None


@pytest.mark.asyncio
async def test_friction_surface_uses_dem_and_falls_back_when_missing(tmp_path: Path):
    dem = tmp_path / "dem.tif"
    lon, lat = _write_test_dem(dem, positive_y=False)

    svc = SpatialService(dem_path=dem)
    friction, _transform, side = await svc.get_friction_surface_window(
        lon, lat, radius_meters=150.0, entity_class=EntityClass.PERSON, resolution_m=10.0
    )
    assert friction.shape == (side, side)
    # Non-constant friction from non-flat DEM slopes
    assert float(np.nanmax(friction) - np.nanmin(friction)) > 0.0

    # Missing raster falls back to flat grid (uniform slope -> uniform friction)
    missing_svc = SpatialService(dem_path=tmp_path / "nope.tif")
    with patch.object(
        missing_svc, "get_elevation_and_slope", new=AsyncMock(return_value=(None, None))
    ):
        fb_friction, _, fb_side = await missing_svc.get_friction_surface_window(
            lon, lat, radius_meters=100.0, entity_class=EntityClass.PERSON, resolution_m=10.0
        )
    assert fb_friction.shape == (fb_side, fb_side)
    assert np.allclose(fb_friction, fb_friction[0, 0])
