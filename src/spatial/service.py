"""
Spatial query service: network snap, chokepoints, elevation/slope sampling.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from uuid import UUID

import numpy as np
import rasterio
from affine import Affine
from rasterio.enums import Resampling
from rasterio.windows import Window, from_bounds
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from src.common.database import async_session_factory
from src.common.schemas import EntityClass
from src.spatial.raster import compute_friction_surface, slope_from_elevation_grid

logger = logging.getLogger(__name__)

VerticesTable = "property_network_edges_vertices_pgr"
EdgesTable = "property_network_edges"
DEFAULT_DEM_PATH = Path(__file__).resolve().parents[2] / "data" / "rasters" / "synthetic_dem.tif"


def _read_dem_window(
    dem_path: Path,
    center_lon: float,
    center_lat: float,
    radius_meters: float,
    side: int,
) -> Optional[np.ndarray]:
    """Read and resample a WGS84 DEM window centered on (lon, lat).

    Clamps to raster bounds and handles inverted north/south transforms and nodata.
    Returns None if the raster file is missing, does not overlap, or is all nodata.
    """
    if not dem_path.is_file():
        return None

    m_per_deg_lat = 111_320.0
    m_per_deg_lon = m_per_deg_lat * float(np.cos(np.deg2rad(center_lat)))
    dlon = radius_meters / max(m_per_deg_lon, 1e-6)
    dlat = radius_meters / m_per_deg_lat

    q_left = center_lon - dlon
    q_right = center_lon + dlon
    q_south = center_lat - dlat
    q_north = center_lat + dlat

    try:
        with rasterio.open(dem_path) as ds:
            r_left = min(ds.bounds.left, ds.bounds.right)
            r_right = max(ds.bounds.left, ds.bounds.right)
            r_south = min(ds.bounds.bottom, ds.bounds.top)
            r_north = max(ds.bounds.bottom, ds.bounds.top)

            # No overlap with query envelope
            if q_right <= r_left or q_left >= r_right or q_north <= r_south or q_south >= r_north:
                return None

            c_left = max(q_left, r_left)
            c_right = min(q_right, r_right)
            c_south = max(q_south, r_south)
            c_north = min(q_north, r_north)

            # Handle rasters whose Affine transform uses positive y pixel size
            if ds.transform.e < 0:
                win = from_bounds(c_left, c_south, c_right, c_north, transform=ds.transform)
            else:
                win = from_bounds(c_left, c_north, c_right, c_south, transform=ds.transform)

            full = Window(0, 0, ds.width, ds.height)
            clamped = win.intersection(full)
            if clamped.width <= 0 or clamped.height <= 0:
                return None

            data = ds.read(
                1,
                window=clamped,
                out_shape=(side, side),
                boundless=True,
                fill_value=np.nan,
                resampling=Resampling.bilinear,
            ).astype(np.float64)

            if ds.nodata is not None:
                data = np.where(np.isclose(data, ds.nodata), np.nan, data)

            if not np.any(np.isfinite(data)):
                return None
            if np.any(~np.isfinite(data)):
                fill = float(np.nanmedian(data))
                data = np.where(np.isfinite(data), data, fill)
            return data
    except Exception as exc:
        logger.debug("DEM window read failed for %s: %s", dem_path, exc)
        return None


class SpatialService:
    """Async PostGIS-backed spatial operations for the Rian platform."""

    def __init__(
        self,
        session: Optional[AsyncSession] = None,
        dem_path: Optional[Path | str] = None,
    ) -> None:
        self._session = session
        self._dem_path = Path(dem_path) if dem_path is not None else DEFAULT_DEM_PATH

    async def _get_session(self) -> Tuple[AsyncSession, bool]:
        if self._session is not None:
            return self._session, False
        return async_session_factory(), True

    async def get_nearest_network_node(self, lon: float, lat: float) -> Optional[int]:
        """Snap a GPS coordinate to the nearest vertex in the road network."""
        session, own = await self._get_session()
        try:
            sql = text(
                f"""
                SELECT id
                FROM {VerticesTable}
                ORDER BY the_geom <-> ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)
                LIMIT 1
                """
            )
            try:
                result = await session.execute(sql, {"lon": lon, "lat": lat})
                row = result.first()
                if row:
                    return int(row[0])
            except Exception:
                pass

            # Fallback when topology vertices table is missing: use edge endpoints
            fallback = text(
                f"""
                WITH candidates AS (
                    SELECT source AS vid,
                           ST_StartPoint(geom) AS pt
                    FROM {EdgesTable}
                    UNION ALL
                    SELECT target AS vid,
                           ST_EndPoint(geom) AS pt
                    FROM {EdgesTable}
                )
                SELECT vid
                FROM candidates
                ORDER BY pt <-> ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)
                LIMIT 1
                """
            )
            result = await session.execute(fallback, {"lon": lon, "lat": lat})
            row = result.first()
            return int(row[0]) if row else None
        finally:
            if own:
                await session.close()

    async def get_chokepoints(self) -> List[Dict[str, Any]]:
        """Retrieve all strategic_chokepoints from the database."""
        session, own = await self._get_session()
        try:
            sql = text(
                """
                SELECT
                    id,
                    name,
                    chokepoint_type,
                    ST_X(location) AS lon,
                    ST_Y(location) AS lat,
                    network_node_id,
                    is_accessible_to_response,
                    created_at
                FROM strategic_chokepoints
                ORDER BY name
                """
            )
            result = await session.execute(sql)
            rows = []
            for row in result.mappings():
                item = dict(row)
                item["id"] = UUID(str(item["id"]))
                item["location"] = (float(item.pop("lon")), float(item.pop("lat")))
                rows.append(item)
            return rows
        finally:
            if own:
                await session.close()

    async def get_elevation_and_slope(
        self,
        lon: float,
        lat: float,
    ) -> Tuple[Optional[float], Optional[float]]:
        """
        Sample elevation (meters) and slope (degrees) at a point from PostGIS rasters.
        Returns (None, None) when no raster coverage exists.
        """
        session, own = await self._get_session()
        try:
            elev_sql = text(
                """
                SELECT ST_Value(rast, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)) AS elev
                FROM elevation_rasters
                WHERE ST_Intersects(
                    rast,
                    ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)
                )
                LIMIT 1
                """
            )
            result = await session.execute(elev_sql, {"lon": lon, "lat": lat})
            row = result.first()
            if not row or row.elev is None:
                return None, None

            elevation = float(row.elev)

            slope_sql = text(
                """
                SELECT ST_Value(
                    ST_Slope(rast, 1, '32BF', 'DEGREES'),
                    ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)
                ) AS slope_deg
                FROM elevation_rasters
                WHERE ST_Intersects(
                    rast,
                    ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)
                )
                LIMIT 1
                """
            )
            slope_result = await session.execute(slope_sql, {"lon": lon, "lat": lat})
            slope_row = slope_result.first()
            slope_deg = float(slope_row.slope_deg) if slope_row and slope_row.slope_deg is not None else None
            return elevation, slope_deg
        except Exception as exc:
            logger.debug("Elevation/slope sample failed: %s", exc)
            return None, None
        finally:
            if own:
                await session.close()

    async def get_friction_surface_window(
        self,
        center_lon: float,
        center_lat: float,
        radius_meters: float,
        entity_class: EntityClass,
        resolution_m: float = 10.0,
    ) -> Tuple[np.ndarray, Affine, int]:
        """
        Extract a 2D friction surface (seconds/meter) around a point.

        Samples a windowed slice from the configured DEM GeoTIFF via rasterio,
        falling back to a flat elevation grid (seeded from PostGIS if available)
        when the raster file is missing or outside bounds.
        """
        side = max(3, int(2 * radius_meters / resolution_m) + 1)
        elevation_grid = _read_dem_window(
            self._dem_path,
            center_lon,
            center_lat,
            radius_meters,
            side,
        )
        if elevation_grid is None:
            elevation, _ = await self.get_elevation_and_slope(center_lon, center_lat)
            base_elev = elevation if elevation is not None else 100.0
            elevation_grid = np.full((side, side), base_elev, dtype=np.float64)

        slope_grid = slope_from_elevation_grid(elevation_grid, resolution_m)

        travel_mode = "foot"
        if entity_class in (EntityClass.CAR, EntityClass.TRUCK):
            travel_mode = entity_class.value

        friction = compute_friction_surface(
            elevation_grid,
            slope_grid,
            land_cover="pasture",
            travel_mode=travel_mode,
            entity_class=entity_class,
        )

        transform = Affine.translation(center_lon, center_lat) @ Affine.scale(
            resolution_m / 111320.0,
            resolution_m / 110540.0,
        )
        return friction, transform, side
