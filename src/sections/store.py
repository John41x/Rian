"""Sections in the database. A section is retired, never deleted: searches point at it."""

import json

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

FIELDS = ("name", "way_name", "official", "length_m", "climb_m", "drop_m")
GEOMETRY = "ST_SetSRID(ST_GeomFromGeoJSON(:geometry), 4326)"

# A row that has not changed is left alone, so updated_at says when it last did.
UPSERT = text(
    f"INSERT INTO sections AS s (id, trail, geometry, {', '.join(FIELDS)}) "
    f"VALUES (:id, :trail, {GEOMETRY}, {', '.join(':' + f for f in FIELDS)}) "
    "ON CONFLICT (id) DO UPDATE SET geometry = excluded.geometry, active = TRUE, "
    f"updated_at = now(), {', '.join(f'{f} = excluded.{f}' for f in FIELDS)} "
    f"WHERE (ST_AsBinary(s.geometry), s.active, {', '.join('s.' + f for f in FIELDS)}) "
    "IS DISTINCT FROM "
    f"(ST_AsBinary(excluded.geometry), TRUE, {', '.join('excluded.' + f for f in FIELDS)})"
)


async def save_sections(session: AsyncSession, trail: str, sections: list[dict]) -> None:
    """Store the trail's sections as they are now, all at once."""
    for section in sections:
        geometry = {"type": "LineString", "coordinates": section["coordinates"]}
        await session.execute(UPSERT, {
            "id": section["id"], "trail": trail, "geometry": json.dumps(geometry),
            **{field: section[field] for field in FIELDS},
        })
    await session.execute(
        text("UPDATE sections SET active = FALSE, updated_at = now() "
             "WHERE trail = :trail AND active AND NOT (id = ANY(:ids))"),
        {"trail": trail, "ids": [section["id"] for section in sections]},
    )
    await session.commit()


async def list_sections(session: AsyncSession, trail: str) -> dict:
    """The active sections as GeoJSON."""
    result = await session.execute(
        text(f"SELECT id, {', '.join(FIELDS)}, ST_AsGeoJSON(geometry, 7) AS geometry "
             "FROM sections WHERE trail = :trail AND active ORDER BY name"),
        {"trail": trail},
    )
    return {"type": "FeatureCollection", "features": [
        {
            "type": "Feature",
            "geometry": json.loads(row["geometry"]),
            "properties": {"id": str(row["id"]), **{field: row[field] for field in FIELDS}},
        }
        for row in result.mappings()
    ]}
