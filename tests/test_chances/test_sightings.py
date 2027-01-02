"""How sure a sighting is, and whether they could have got there."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest

from src.auth.users import UserRole
from src.chances.sightings import Sighting, possibilities, problem
from tests.test_chances.maps import at
from tests.test_chances.test_searches_api import start

SEEN_AT = datetime(2027, 1, 1, 12, tzinfo=timezone.utc)
SEEN = (0.0, 0.0)


def sighting(hours, east, sure="probably", name="a"):
    return Sighting(name, SEEN_AT + timedelta(hours=hours), (east, 0.0), sure)


def test_with_no_sightings_there_is_only_where_they_were_last_seen():
    (only,) = possibilities(SEEN, SEEN_AT, [])
    assert (only.weight, only.at, only.spot) == (1, SEEN_AT, SEEN)


def test_the_latest_true_sighting_is_what_counts():
    early, late = sighting(1, 1000, "certain", "early"), sighting(2, 2000, "maybe", "late")
    found = possibilities(SEEN, SEEN_AT, [early, late])
    assert [p.spot[0] for p in found] == [2000, 1000, 0]
    assert [p.weight for p in found] == pytest.approx([0.3, 0.7 * 0.95, 0.7 * 0.05])


@pytest.mark.parametrize("hours, east, why", [
    (1, 4000, None), (1, 6000, "too_far"), (-1, 0, "before"), (0, 0, "before")])
def test_a_sighting_has_to_be_possible(hours, east, why):
    one = sighting(hours, east)
    assert problem(one, SEEN, SEEN_AT) == why
    assert len(possibilities(SEEN, SEEN_AT, [one])) == (1 if why else 2)


def report(east, north, minutes_ago, **changes):
    lon, lat = at(east, north)
    when = datetime.now(timezone.utc) - timedelta(minutes=minutes_ago)
    return {"id": str(uuid4()), "report": "Waving from the creek", "lat": lat, "lon": lon,
            "occurred_at": when.isoformat()} | changes


async def test_a_logged_sighting_moves_the_chances(client, trail, sign_in):
    _, leader = await sign_in()
    _, rescuer = await sign_in(UserRole.RESCUER)
    search = (await start(client, trail, leader)).json()["id"]
    log = f"/api/v1/trails/{trail}/incidents"

    async def near_creek():
        found = (await client.get(f"/api/v1/searches/{search}/areas", headers=leader)).json()
        total = sum(f["properties"]["chance"] for f in found["features"]) + found["outside_now"]
        assert total == pytest.approx(1)
        return sum(f["properties"]["chance"] for f in found["features"]
                   if "Creek" in f["properties"]["name"]), found["sightings"]

    before, none = await near_creek()
    assert none == []
    seen = report(-500, -500, 2, sighting="certain")
    assert (await client.post(log, json=seen, headers=rescuer)).status_code == 403
    assert (await client.post(log, json=seen, headers=leader)).json()["sighting"] == "certain"
    after, states = await near_creek()
    assert after > 2 * before
    assert states == [{"id": seen["id"], "sure": "certain", "problem": None}]

    # The leader thinks again, and everything goes back.
    change = f"{log}/{seen['id']}/sighting"
    assert (await client.put(change, json={"sighting": None}, headers=rescuer)).status_code == 403
    assert (await client.put(change, json={"sighting": None}, headers=leader)).status_code == 204
    assert (await near_creek())[0] == pytest.approx(before, rel=0.02)
    nowhere = f"{log}/{uuid4()}/sighting"
    assert (await client.put(nowhere, json={"sighting": None}, headers=leader)).status_code == 404

    early = report(0, 0, 60, sighting="maybe")  # before they were last seen
    await client.post(log, json=early, headers=leader)
    same, states = await near_creek()
    assert same == pytest.approx(before, rel=0.02) and states[0]["problem"] == "before"
