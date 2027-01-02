"""Cut a loaded trail into sections and store them.

    python -m src.sections.build cathedral-rock
"""

from __future__ import annotations

import argparse
import asyncio
import json
from pathlib import Path

import rasterio
from sqlalchemy.exc import DBAPIError

from src.database import session_factory
from src.sections.split import split
from src.sections.store import save_sections
from src.sources import elevation
from src.sources.ingest import cache_folder
from src.sources.trails import TRAILS, Trail


def _road_names(folder: Path) -> dict:
    """Road vertex to road name. Maps saved before names were kept give none."""
    data = json.loads((folder / "osm.json").read_text())["data"] or {}
    return {tuple(point): name
            for road, name in zip(data.get("roads", []), data.get("road_names", []))
            if name for point in road}


def map_box(trail: Trail) -> tuple:
    """The trail's box less about one 5 m elevation cell, so every sample has a height."""
    west, south, east, north = trail.bbox
    return west + 0.00006, south + 0.00005, east - 0.00006, north - 0.00005


def build(trail: Trail, folder: Path | None = None) -> list[dict]:
    """Sections from the cached trail map and elevation grid."""
    folder = folder or cache_folder(trail)
    trails_file, dem = folder / "trails.json", folder / elevation.FILE_NAME
    if not (trails_file.exists() and dem.exists()):
        raise FileNotFoundError(
            f"Load the trail first: python -m src.sources.ingest {trail.slug}")
    features = json.loads(trails_file.read_text())["data"]["features"]
    with rasterio.open(dem) as grid:
        left, bottom, right, top = grid.bounds

        def heights(points: list) -> list:
            # Ways run past the map's edge, where the grid would answer 0.
            return [float(v[0]) if left <= x < right and bottom < y <= top and v[0] > -1000
                    else float("nan")  # gaps in the grid are huge negatives
                    for (x, y), v in zip(points, grid.sample(points, masked=False))]

        return split(trail.slug, features, heights, _road_names(folder), map_box(trail))


async def _save(trail: Trail, sections: list[dict]) -> None:
    async with session_factory() as session:
        await save_sections(session, trail.slug, sections)


def main() -> None:
    parser = argparse.ArgumentParser(description="Cut a trail map into searchable sections.")
    parser.add_argument("trail", choices=sorted(TRAILS))
    trail = TRAILS[parser.parse_args().trail]
    try:
        sections = build(trail)
        if not sections:  # saving nothing would retire every stored section
            raise SystemExit("The trail map has no trails. Nothing was changed.")
        asyncio.run(_save(trail, sections))
    except FileNotFoundError as error:
        raise SystemExit(str(error)) from None
    except (OSError, DBAPIError) as error:
        raise SystemExit(f"Couldn't save to the database. Is it running, and has "
                         f"python -m src.setup_db been run? ({type(error).__name__})") from None
    print(f"Stored {len(sections)} sections of {trail.name}.")


if __name__ == "__main__":
    main()
