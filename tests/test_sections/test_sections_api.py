"""Storing sections and serving them, against a real database."""

from dataclasses import replace
from uuid import uuid4

from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from src import database
from src.app import app
from src.sections.store import list_sections, save_sections
from src.sources.trails import CATHEDRAL_ROCK, TRAILS


def section(name, **changes):
    return {"id": uuid4(), "name": name, "way_name": None, "official": None,
            "coordinates": [[-111.79, 34.82], [-111.789, 34.821]],
            "length_m": 143.2, "climb_m": 4.0, "drop_m": 0.0} | changes


async def stored(trail):
    async with database.session_factory() as session:
        rows = await session.execute(
            text("SELECT id, active, updated_at FROM sections WHERE trail = :trail"),
            {"trail": trail})
        return {row.id: (row.active, row.updated_at) for row in rows}


async def save(trail, sections):
    async with database.session_factory() as session:
        await save_sections(session, trail, sections)


async def test_saving_twice_changes_nothing(trail):
    sections = [section("A"), section("B", official=False)]
    await save(trail, sections)
    first = await stored(trail)
    await save(trail, sections)
    assert await stored(trail) == first
    assert len(first) == 2


async def test_a_section_that_is_gone_goes_inactive_and_can_come_back(trail):
    kept, gone = section("Kept"), section("Gone")
    await save(trail, [kept, gone])
    await save(trail, [kept])
    assert (await stored(trail))[gone["id"]][0] is False
    async with database.session_factory() as session:
        listed = await list_sections(session, trail)
    assert [f["properties"]["name"] for f in listed["features"]] == ["Kept"]
    await save(trail, [kept, gone])
    assert (await stored(trail))[gone["id"]][0] is True


async def test_anyone_can_read_a_trails_sections(client, trail, monkeypatch):
    monkeypatch.setitem(TRAILS, trail, replace(CATHEDRAL_ROCK, slug=trail))
    one = section("A", way_name="A Trail", official=True)
    await save(trail, [one])
    response = await client.get(f"/api/v1/trails/{trail}/sections")
    assert response.status_code == 200
    feature, = response.json()["features"]
    assert feature["geometry"] == {"type": "LineString", "coordinates": one["coordinates"]}
    assert feature["properties"] == {
        "id": str(one["id"]), "name": "A", "way_name": "A Trail", "official": True,
        "length_m": 143.2, "climb_m": 4.0, "drop_m": 0.0}


async def test_unknown_trail_is_404():
    async with AsyncClient(transport=ASGITransport(app), base_url="http://test") as client:
        assert (await client.get("/api/v1/trails/nowhere/sections")).status_code == 404


async def test_database_down_is_503(monkeypatch):
    engine = create_async_engine("postgresql+asyncpg://x:x@127.0.0.1:1/x", poolclass=NullPool)

    monkeypatch.setattr(database, "session_factory", lambda: AsyncSession(engine))
    async with AsyncClient(transport=ASGITransport(app), base_url="http://test") as client:
        response = await client.get("/api/v1/trails/cathedral-rock/sections")
    assert response.status_code == 503
