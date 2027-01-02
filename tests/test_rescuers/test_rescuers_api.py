"""Joining by code, sending a track and reading it, against a real database."""

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from sqlalchemy import text

from src.auth.users import UserRole
from src.database import session_factory
from tests.test_chances.maps import at


def now(**ago):
    return datetime.now(timezone.utc) - timedelta(**ago)


def point(seconds_ago=0, **changes):
    return {"recorded_at": now(seconds=seconds_ago).isoformat(), "lat": 34.82, "lon": -111.79,
            "accuracy_m": 5, "altitude_m": 1300, "speed_ms": 1, "bearing": 90} | changes


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


async def rows(query, **values):
    async with session_factory() as session:
        return (await session.execute(text(query), values)).mappings().all()


@pytest.fixture
async def search(client, trail, sign_in):
    """A started search: its id, code and the leader's header."""
    _, leader = await sign_in()
    lon, lat = at(0, 0)
    started = (await client.post(f"/api/v1/trails/{trail}/searches", headers=leader, json={
        "id": str(uuid4()), "description": "Red jacket", "seen_at": now(minutes=30).isoformat(),
        "lat": lat, "lon": lon})).json()
    code = (await rows("SELECT join_code FROM searches WHERE id = :id", id=started["id"]))[0]
    return {"id": started["id"], "code": code["join_code"], "leader": leader}


def joining(code, **changes):
    return {"code": code, "id": str(uuid4()), "name": "Sam",
            "token": secrets.token_hex(32)} | changes


async def join(client, search, **changes):
    body = joining(search["code"], **changes)
    response = await client.post("/api/v1/join", json=body)
    assert response.status_code == 200, response.text
    return body


async def send(client, who, *points):
    return await client.post("/api/v1/track", json={"points": list(points)},
                             headers=bearer(who["token"]))


def counts(response):
    return {key: response.json()[key] for key in ("accepted", "dropped", "search_ended")}


async def end(client, search):
    await client.post(f"/api/v1/searches/{search['id']}/end", headers=search["leader"])


async def held(rescuer_id):
    return (await rows("SELECT COUNT(*) AS n FROM track_points WHERE rescuer_id = :id",
                       id=rescuer_id))[0]["n"]


async def test_joining_with_the_code(client, search):
    spaced = f" {search['code'][:3].lower()} {search['code'][3:].lower()} "
    body = joining(spaced, name="  Sam  ")
    response = await client.post("/api/v1/join", json=body)
    assert response.status_code == 200, response.text
    found = response.json()["search"]
    assert found["id"] == search["id"] and found["description"] == "Red jacket"
    assert set(found["trail"]) == {"slug", "name", "area"} and found["seen_at"]
    assert found["lat"] == pytest.approx(34.82, abs=1e-6)
    stored = (await rows("SELECT name, token_hash FROM rescuers WHERE id = :id", id=body["id"]))[0]
    assert stored["name"] == "Sam"
    assert stored["token_hash"] == hashlib.sha256(body["token"].encode()).hexdigest()


async def test_trying_again_and_taking_over(client, search):
    body = await join(client, search)
    assert (await client.post("/api/v1/join", json=body)).status_code == 200
    other = body | {"token": secrets.token_hex(32)}  # knows the id only
    assert (await client.post("/api/v1/join", json=other)).status_code == 409
    assert (await client.post("/api/v1/join", json=body | {"id": str(uuid4())})).status_code == 409
    count = await rows("SELECT id FROM rescuers WHERE search_id = :id", id=search["id"])
    assert len(count) == 1
    assert (await send(client, body, point())).status_code == 200
    assert (await send(client, other, point())).status_code == 401


async def test_wrong_code_and_ended_search(client, search):
    wrong = await client.post("/api/v1/join", json=joining("999999"))
    assert wrong.status_code == 404
    assert wrong.json()["detail"] == "No search has that code. Check with the leader."
    await end(client, search)
    late = await client.post("/api/v1/join", json=joining(search["code"]))
    assert late.status_code == 404 and late.json() == wrong.json()


async def test_names_and_tokens_are_checked(client, search):
    for changes in ({"name": "   "}, {"name": "x" * 41}, {"token": "short"}, {"id": "1"}):
        response = await client.post("/api/v1/join", json=joining(search["code"], **changes))
        assert response.status_code == 422, changes
    await join(client, search, name=" " + "x" * 40)


async def test_each_kind_of_token_opens_only_its_own_doors(client, search):
    who = await join(client, search)
    for path in ("rescuers", "tracks"):
        url = f"/api/v1/searches/{search['id']}/{path}"
        assert (await client.get(url)).status_code == 401
        assert (await client.get(url, headers=bearer(who["token"]))).status_code == 401
    end_url = f"/api/v1/searches/{search['id']}/end"
    assert (await client.post(end_url, headers=bearer(who["token"]))).status_code == 401
    assert (await client.get("/api/v1/admin/users", headers=bearer(who["token"]))).status_code == 401
    for path in ("track", "leave"):
        body = {"points": []}
        assert (await client.post(f"/api/v1/{path}", json=body)).status_code == 401
        signed_in = await client.post(f"/api/v1/{path}", json=body, headers=search["leader"])
        assert signed_in.status_code == 401


async def test_sending_twice_stores_once(client, search):
    who = await join(client, search)
    points = [point(20), point(10), point(0)]
    for _ in range(2):
        response = await send(client, who, *points)
        assert counts(response) == {"accepted": 3, "dropped": 0, "search_ended": False}
    assert await held(who["id"]) == 3


async def test_bad_points_are_left_out_and_counted(client, search):
    who = await join(client, search)
    bad = [point(lat=91), point(lon="east"), point(accuracy_m=-1), point(bearing=400),
           point(recorded_at=now(minutes=-6).isoformat()), point(recorded_at="2026-01-01T00:00:00"),
           point(recorded_at="1970-01-01T00:00:00Z"), "not a point", {}, None]
    response = await send(client, who, *bad, point(), point(recorded_at=now(minutes=-4).isoformat()))
    assert counts(response) == {"accepted": 2, "dropped": len(bad), "search_ended": False}
    # NaN isn't JSON, but Python and some phones will write it.
    body = json.dumps({"points": [point(30, lat=float("nan")), point(40, altitude_m=float("inf"))]})
    response = await client.post("/api/v1/track", content=body, headers=bearer(who["token"])
                                 | {"Content-Type": "application/json"})
    assert response.status_code == 200 and response.json()["dropped"] == 2
    assert await held(who["id"]) == 2


async def test_a_batch_has_a_limit(client, search):
    who = await join(client, search)
    assert (await send(client, who, *[point(i) for i in range(500)])).json()["accepted"] == 500
    assert (await send(client, who, *[point(i) for i in range(501)])).status_code == 422
    assert (await send(client, who)).json()["accepted"] == 0


async def test_late_points_after_the_search_ended(client, search):
    who = await join(client, search)
    before = point(5)
    await end(client, search)
    after = point(recorded_at=now(minutes=-1).isoformat())
    response = await send(client, who, before, after)
    assert counts(response) == {"accepted": 1, "dropped": 0, "search_ended": True}
    assert await held(who["id"]) == 1


async def test_leaving_and_what_the_team_sees(client, search, sign_in):
    _, rescuer = await sign_in(UserRole.RESCUER)
    who = await join(client, search)
    quiet = await join(client, search, name="Ash")
    await send(client, who, point(20, lon=-111.7901), point(0, lon=-111.7903))
    left_at = now(seconds=0).isoformat()
    for _ in range(2):
        response = await client.post("/api/v1/leave", json={"at": left_at},
                                     headers=bearer(who["token"]))
        assert response.status_code == 204
    assert (await client.post("/api/v1/leave", headers=bearer(quiet["token"]))).status_code == 204
    # Walked before leaving but sent afterwards counts; walked well after does not.
    sent = await send(client, who, point(10, lon=-111.7902),
                      point(recorded_at=now(minutes=-3).isoformat()))
    assert sent.json()["accepted"] == 1

    people = (await client.get(f"/api/v1/searches/{search['id']}/rescuers", headers=rescuer)).json()
    assert [p["name"] for p in people] == ["Sam", "Ash"]
    sam, ash = people
    assert datetime.fromisoformat(sam["left_at"]) == datetime.fromisoformat(left_at)
    assert sam["position"]["lon"] == pytest.approx(-111.7903) and sam["position"]["accuracy_m"] == 5
    assert sam["joined_at"] and sam["last_heard_at"] and ash["position"] is None
    assert "token" not in json.dumps(people)

    found = (await client.get(f"/api/v1/searches/{search['id']}/tracks", headers=rescuer)).json()
    [line] = found["features"]
    assert line["geometry"]["type"] == "MultiLineString" and "times" not in line["properties"]
    [walked] = line["geometry"]["coordinates"]  # three points in a straight line need two
    assert [x for x, _ in walked] == [-111.7901, -111.7903]
    for path in ("rescuers", "tracks"):
        url = f"/api/v1/searches/{uuid4()}/{path}"
        assert (await client.get(url, headers=rescuer)).status_code == 404


async def test_deleting_a_search_takes_its_tracks(client, search, sign_in):
    who = await join(client, search)
    await send(client, who, point())
    async with session_factory() as session:
        await session.execute(text("DELETE FROM searches WHERE id = :id"), {"id": search["id"]})
        await session.commit()
    assert await held(who["id"]) == 0
