"""A walked track lowers the chance where it went, through the real endpoints."""

from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text

from src.chances import searched
from src.database import session_factory
from tests.test_chances.maps import at
from tests.test_rescuers.test_rescuers_api import join, search, send  # noqa: F401


async def read(client, search_id, header, shapes=True):
    async with session_factory() as session:  # as if a minute had passed
        await session.execute(text("UPDATE searches SET computed_at = computed_at - "
                                   "interval '2 minutes' WHERE id = :id"), {"id": search_id})
        await session.commit()
    return (await client.get(f"/api/v1/searches/{search_id}/areas", headers=header,
                             params={"shapes": shapes})).json()


def named(areas, name):
    return next(f["properties"] for f in areas["features"]
                if f["properties"]["name"].startswith(name))


async def test_walking_a_trail_moves_the_chance_elsewhere(client, search, monkeypatch):  # noqa: F811
    monkeypatch.setattr(searched, "is_dark", lambda *_: False)
    async with session_factory() as session:  # so long ago that their reach has stopped mattering
        await session.execute(text("UPDATE searches SET seen_at = seen_at - interval '1 day' "
                                   "WHERE id = :id"), {"id": search["id"]})
        await session.commit()
    leader = search["leader"]
    before = await read(client, search["id"], leader)
    who = await join(client, search)
    began = datetime.now(timezone.utc) - timedelta(minutes=25)
    points = []
    for step in range(91):  # most of Main, 10 m every 10 s
        lon, lat = at(-600 + 10 * step, 0)
        points.append({"recorded_at": (began + timedelta(seconds=10 * step)).isoformat(),
                       "lat": lat, "lon": lon, "accuracy_m": 5})
    sent = await send(client, who, *points)
    assert sent.json()["accepted"] == 91

    after = await read(client, search["id"], leader)
    total = sum(f["properties"]["chance"] for f in after["features"]) + after["outside_now"]
    assert total == pytest.approx(1)
    main, creek = named(after, "Main"), named(after, "Creek")
    assert 0.1 < main["searched_share"] <= 0.9
    assert datetime.fromisoformat(main["searched_at"]) == pytest.approx(
        began + timedelta(seconds=900), abs=timedelta(seconds=30))
    assert main["chance"] < named(before, "Main")["chance"]
    assert creek["chance"] > named(before, "Creek")["chance"]
    assert "searched_share" not in creek

    bare = await read(client, search["id"], leader, shapes=False)
    assert all(f["geometry"] is None for f in bare["features"])
    assert named(bare, "Main")["searched_share"] == main["searched_share"]
