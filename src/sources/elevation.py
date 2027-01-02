"""Ground elevation from USGS 3DEP, saved as a GeoTIFF."""

from __future__ import annotations

from pathlib import Path

import numpy as np
from rasterio.io import MemoryFile
from rasterio.warp import transform_bounds

from .base import SourceResult, get
from .trails import Trail

KEY = "elevation"
LABEL = "Elevation"
ATTRIBUTION = "USGS 3DEP"
SERVICE = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer"
UTM_12N = 26912
CELL_METRES = 5
FILE_NAME = "dem.tif"


def parse(tiff: bytes) -> dict:
    """Check the GeoTIFF opens and holds believable heights."""
    with MemoryFile(tiff) as memory, memory.open() as dataset:
        heights = dataset.read(1, masked=True)
        cell = dataset.res[0]
    # The service marks gaps with very large negative numbers.
    heights = np.ma.masked_less(np.ma.masked_invalid(heights), -1000)
    if heights.count() == 0:
        raise ValueError("Elevation grid is empty")
    low, high = float(heights.min()), float(heights.max())
    if low < -100 or high > 9000:
        raise ValueError(f"Elevation values out of range: {low:.0f} to {high:.0f} m")
    return {"min_m": round(low, 1), "max_m": round(high, 1), "cell_m": round(cell, 2)}


async def fetch(client, trail: Trail, folder: Path | None = None) -> SourceResult:
    folder = folder or Path("data/trails") / trail.slug
    west, south, east, north = transform_bounds("EPSG:4326", f"EPSG:{UTM_12N}", *trail.bbox)
    response = await get(client, f"{SERVICE}/exportImage", params={
        "bbox": f"{west},{south},{east},{north}",
        "bboxSR": UTM_12N,
        "imageSR": UTM_12N,
        "size": f"{round((east - west) / CELL_METRES)},{round((north - south) / CELL_METRES)}",
        "format": "tiff",
        "pixelType": "F32",
        "f": "image",
    })
    data = parse(response.content) | {"path": FILE_NAME}
    folder.mkdir(parents=True, exist_ok=True)
    (folder / FILE_NAME).write_bytes(response.content)
    return SourceResult(
        KEY, LABEL, "ok",
        f"Ground from {data['min_m']:,.0f} to {data['max_m']:,.0f} m, {data['cell_m']:.0f} m grid",
        data, ATTRIBUTION, SERVICE,
    )
