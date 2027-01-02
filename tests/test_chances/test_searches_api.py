"""Starting, reading and ending searches, against a real database."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from sqlalchemy import text

from src.auth.users import UserRole
from src.database import session_factory
from tests.test_chances.maps import at


def body(**changes):
    lon, lat = at(0, 20)  # 20 m off Main
    seen = datetime.now(timezone.utc) - timedelta(minutes=30)
    return {"id": str(uuid4()), "description": "Red jacket", "seen_at": seen.isoformat(),
            "lat": lat, "lon": lon} | changes


def url(trail):
    return f"/api/v1/trails/{trail}/searches"


async def start(client, trail, header, **changes):
    return await client.post(url(trail), json=body(**changes), headers=header)


async def total(client, search, header):
    found = (await client.get(f"/api/v1/searches/{search}/areas", headers=header)).json()
    return sum(f["properties"]["chance"] for f in found["features"]) + found["outside_now"], found


async def test_a_leader_starts_and_everyone_signed_in_reads(client, trail, sign_in):
    _, leader = await sign_in()
    _, rescuer = await sign_in(UserRole.RESCUER)
    assert (await client.get(url(trail) + "/open", headers=rescuer)).json() is None
    created = await start(client, trail, leader)
    assert created.status_code == 201, created.text
    search = created.json()
    assert search["seen_on_trail"] and search["seen_place"] == "Main"
    assert search["lat"] == pytest.approx(34.82, abs=1e-6)  # moved onto the trail
    assert search["ended_at"] is None and len(search["join_code"]) == 6
    theirs = search | {"join_code": None}
    assert (await client.get(url(trail) + "/open", headers=rescuer)).json() == theirs
    assert (await client.get(f"/api/v1/searches/{search['id']}", headers=rescuer)).json() == theirs
    summed, found = await total(client, search["id"], rescuer)
    assert summed == pytest.approx(1)
    first = found["features"][0]["properties"]
    assert first["near_m"] <= first["far_m"] and 0 < first["ring_share"] <= 1
    assert first["reachable_share"] == 1 and first["hours"] > 0


async def test_who_may_do_what(client, trail, sign_in):
    _, leader = await sign_in()
    _, admin = await sign_in(UserRole.ADMIN)
    _, rescuer = await sign_in(UserRole.RESCUER)
    assert (await start(client, trail, rescuer)).status_code == 403
    assert (await start(client, trail, {})).status_code == 401
    assert (await client.get(url(trail) + "/open")).status_code == 401
    search = (await start(client, trail, admin)).json()["id"]
    for path in (f"/api/v1/searches/{search}", f"/api/v1/searches/{search}/areas"):
        assert (await client.get(path)).status_code == 401
    end = f"/api/v1/searches/{search}/end"
    assert (await client.post(end, headers=rescuer)).status_code == 403
    assert (await client.post(end, headers=leader)).status_code == 200


async def test_one_open_search_and_sending_twice(client, trail, sign_in):
    _, leader = await sign_in()
    sent = body()
    first = await client.post(url(trail), json=sent, headers=leader)
    again = await client.post(url(trail), json=sent, headers=leader)
    assert again.status_code == 201 and again.json() == first.json()
    other = await start(client, trail, leader)
    assert other.status_code == 409 and "already open" in other.json()["detail"]
    end = f"/api/v1/searches/{sent['id']}/end"
    ended = (await client.post(end, headers=leader)).json()
    assert ended["ended_at"] and (await client.post(end, headers=leader)).json() == ended
    assert (await client.get(url(trail) + "/open", headers=leader)).json() is None
    assert (await start(client, trail, leader)).status_code == 201


@pytest.mark.parametrize("changes", [
    {"description": "  \x00 "},
    {"description": "x" * 81},
    {"seen_at": "2027-01-01T10:00:00"},  # no time zone
    {"seen_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()},
    {"lat": 35.0},
    {"lon": "NaN"},
    {"id": "one"},
])
async def test_what_is_refused(client, trail, sign_in, changes):
    _, leader = await sign_in()
    assert (await start(client, trail, leader, **changes)).status_code == 422


async def test_unknown_trail_and_search(client, trail, sign_in):
    _, leader = await sign_in()
    assert (await start(client, "nowhere", leader)).status_code == 404
    for path in (f"/api/v1/searches/{uuid4()}", f"/api/v1/searches/{uuid4()}/areas"):
        assert (await client.get(path, headers=leader)).status_code == 404


async def test_the_reach_grows_when_looked_at_later_and_stops_at_the_end(client, trail, sign_in):
    _, leader = await sign_in()
    seen = datetime.now(timezone.utc) - timedelta(minutes=3)  # 250 m of reach
    search = (await start(client, trail, leader, seen_at=seen.isoformat())).json()["id"]
    _, before = await total(client, search, leader)

    async def pass_an_hour():
        async with session_factory() as session:
            await session.execute(text(
                "UPDATE searches SET seen_at = seen_at - interval '1 hour', "
                "computed_at = computed_at - interval '1 hour' WHERE id = :id"), {"id": search})
            await session.commit()

    def reached(found):
        return sum(f["properties"]["chance"] > 0 for f in found["features"])

    await pass_an_hour()
    summed, after = await total(client, search, leader)
    assert summed == pytest.approx(1) and reached(after) > reached(before)
    assert after["outside_now"] > before["outside_now"] == 0
    assert after["features"][0]["properties"]["chance_start"] == \
        before["features"][0]["properties"]["chance"]
    await client.post(f"/api/v1/searches/{search}/end", headers=leader)
    await pass_an_hour()
    assert (await total(client, search, leader))[1]["outside_now"] == after["outside_now"]
