"""Sending rescuers to areas, their reports, and what everyone then sees."""

import asyncio
from uuid import uuid4

import pytest

from src.auth.users import UserRole
from tests.test_rescuers.test_rescuers_api import (bearer, end, join, now, point, rows, search,  # noqa: F401
                                                   send)


@pytest.fixture
async def areas(client, search):  # noqa: F811
    url = f"/api/v1/searches/{search['id']}/areas"
    features = (await client.get(url, headers=search["leader"])).json()["features"]
    return [f["properties"] for f in features]


async def assign(client, search, who, area, header=None, assignment_id=None):  # noqa: F811
    return await client.post(
        f"/api/v1/searches/{search['id']}/assignments", headers=header or search["leader"],
        json={"id": assignment_id or str(uuid4()), "rescuer_id": who["id"], "area_id": area["id"]})


def said(kind, assignment=None, seconds_ago=0, **changes):
    return {"id": str(uuid4()), "kind": kind, "at": now(seconds=seconds_ago).isoformat(),
            "assignment_id": assignment and assignment["id"]} | changes


async def tell(client, who, *reports):
    response = await client.post("/api/v1/reports", json={"reports": list(reports)},
                                 headers=bearer(who["token"]))
    assert response.status_code == 200, response.text
    return response.json()


async def people(client, search):  # noqa: F811
    url = f"/api/v1/searches/{search['id']}/rescuers"
    return {p["name"]: p for p in (await client.get(url, headers=search["leader"])).json()}


async def held(assignment):
    return (await rows("SELECT * FROM assignments WHERE id = :id", id=assignment["id"]))[0]


async def track(client, who, holding=None, *points):
    response = await client.post("/api/v1/track", headers=bearer(who["token"]),
                                 json={"points": list(points), "holding": holding})
    assert response.status_code == 200, response.text
    return response.json()


async def test_sending_someone(client, search, areas):  # noqa: F811
    who = await join(client, search)
    first = await assign(client, search, who, areas[0], assignment_id=str(uuid4()))
    assert first.status_code == 201, first.text
    sent = first.json()
    assert sent["area_name"] == areas[0]["name"] and sent["sent_at"] and not sent["cancelled_at"]
    again = await assign(client, search, who, areas[0], assignment_id=sent["id"])
    assert again.status_code == 201 and again.json() == sent
    busy = await assign(client, search, who, areas[1])
    assert busy.status_code == 409
    assert busy.json()["detail"] == f"Sam is already going to {areas[0]['name']}."
    reused = await assign(client, search, who, areas[1], assignment_id=sent["id"])
    assert reused.status_code == 409
    person = (await people(client, search))["Sam"]
    assert person["assignment"]["id"] == sent["id"] and person["last_done"] is None


async def test_who_can_not_be_sent(client, search, areas):  # noqa: F811
    who = await join(client, search)
    assert (await assign(client, search, {"id": str(uuid4())}, areas[0])).status_code == 404
    assert (await assign(client, search, who, {"id": str(uuid4())})).status_code == 404
    await client.post("/api/v1/leave", headers=bearer(who["token"]))
    left = await assign(client, search, who, areas[0])
    assert left.status_code == 409 and left.json()["detail"] == "Sam has left the search."
    other = await join(client, search, name="Ash")
    await end(client, search)
    over = await assign(client, search, other, areas[0])
    assert over.status_code == 409 and over.json()["detail"] == "This search has ended."


async def test_two_leaders_send_one_person_at_once(client, search, areas, sign_in):  # noqa: F811
    _, second = await sign_in()
    for number in range(5):
        who = await join(client, search, name=f"R{number}")
        answers = await asyncio.gather(assign(client, search, who, areas[0]),
                                       assign(client, search, who, areas[1], header=second))
        assert sorted(a.status_code for a in answers) == [201, 409], [a.text for a in answers]
    # The same send twice at once, as a retry that overtakes the first.
    who = await join(client, search, name="Again")
    same = str(uuid4())
    answers = await asyncio.gather(*[assign(client, search, who, areas[0], assignment_id=same)
                                     for _ in range(3)])
    assert [a.status_code for a in answers] == [201] * 3, [a.text for a in answers]


async def test_cancelling(client, search, areas):  # noqa: F811
    who = await join(client, search)
    sent = (await assign(client, search, who, areas[0])).json()
    url = f"/api/v1/assignments/{sent['id']}/cancel"
    cancelled = (await client.post(url, headers=search["leader"])).json()
    assert cancelled["cancelled_at"]
    assert (await client.post(url, headers=search["leader"])).json() == cancelled
    unknown = f"/api/v1/assignments/{uuid4()}/cancel"
    assert (await client.post(unknown, headers=search["leader"])).status_code == 404
    # Nothing they then say about it brings it back.
    assert await tell(client, who, said("arrived", sent), said("searched", sent)) == {
        "accepted": 2, "dropped": 0}
    after = await held(sent)
    assert after["arrived_at"] is None and after["searched_at"] is None and after["cancelled_at"]
    assert (await assign(client, search, who, areas[1])).status_code == 201


async def test_cancelling_what_is_done_changes_nothing(client, search, areas):  # noqa: F811
    who = await join(client, search)
    sent = (await assign(client, search, who, areas[0])).json()
    await tell(client, who, said("searched", sent))
    url = f"/api/v1/assignments/{sent['id']}/cancel"
    answer = (await client.post(url, headers=search["leader"])).json()
    assert answer["cancelled_at"] is None and answer["searched_at"]


async def test_reports_in_order(client, search, areas):  # noqa: F811
    who = await join(client, search)
    sent = (await assign(client, search, who, areas[0])).json()
    heading, arrived = said("heading", sent, 30), said("arrived", sent, 20)
    await tell(client, who, arrived, heading)
    now_doing = (await people(client, search))["Sam"]["assignment"]
    assert now_doing["heading_at"] < now_doing["arrived_at"]
    busy = await assign(client, search, who, areas[1])
    assert busy.json()["detail"] == f"Sam is already searching {areas[0]['name']}."
    searched = said("searched", sent, 10)
    for _ in range(2):
        assert await tell(client, who, searched) == {"accepted": 1, "dropped": 0}
    person = (await people(client, search))["Sam"]
    assert person["assignment"] is None
    assert person["last_done"]["kind"] == "searched"
    assert person["last_done"]["area_name"] == areas[0]["name"]


async def test_late_and_out_of_order_reports(client, search, areas):  # noqa: F811
    who = await join(client, search)
    sent = (await assign(client, search, who, areas[0])).json()
    await tell(client, who, said("searched", sent, 10))  # without ever saying arrived
    await tell(client, who, said("cant_go", sent, 5))
    await tell(client, who, said("cant_go", sent, 60), said("arrived", sent, 30))
    after = await held(sent)
    assert after["searched_at"] and after["arrived_at"] and after["declined_at"] is None


async def test_cant_go(client, search, areas):  # noqa: F811
    who = await join(client, search)
    sent = (await assign(client, search, who, areas[0])).json()
    await tell(client, who, said("cant_go", sent))
    person = (await people(client, search))["Sam"]
    assert person["assignment"] is None and person["last_done"]["kind"] == "declined"
    # A report that was queued before can't reopen it.
    await tell(client, who, said("heading", sent, 30))
    assert (await people(client, search))["Sam"]["assignment"] is None


async def test_only_their_own_assignment(client, search, areas):  # noqa: F811
    sam, ash = await join(client, search), await join(client, search, name="Ash")
    sent = (await assign(client, search, sam, areas[0])).json()
    await tell(client, ash, said("searched", sent))
    assert (await held(sent))["searched_at"] is None


async def test_bad_reports_are_left_out(client, search):  # noqa: F811
    who = await join(client, search)
    bad = [said("slept"), said("found", lat=91, lon=0), said("found", seconds_ago=-600),
           said("found", at="2026-01-01T00:00:00"), "found", None]
    assert await tell(client, who, *bad, said("found")) == {"accepted": 1, "dropped": len(bad)}
    too_many = await client.post("/api/v1/reports", headers=bearer(who["token"]),
                                 json={"reports": [said("heading")] * 101})
    assert too_many.status_code == 422
    unsigned = await client.post("/api/v1/reports", headers=search["leader"], json={"reports": []})
    assert unsigned.status_code == 401


async def test_reports_after_the_end(client, search):  # noqa: F811
    who = await join(client, search)
    before = said("found", seconds_ago=5)
    await end(client, search)
    after = said("found", seconds_ago=-60)
    assert await tell(client, who, before, after) == {"accepted": 1, "dropped": 1}


async def test_found_is_the_earliest(client, search, sign_in):  # noqa: F811
    sam, ash = await join(client, search), await join(client, search, name="Ash")
    url = f"/api/v1/searches/{search['id']}"
    assert (await client.get(url, headers=search["leader"])).json()["found"] is None
    await tell(client, sam, said("found", seconds_ago=5, lat=34.821, lon=-111.791, accuracy_m=8))
    await tell(client, ash, said("found", seconds_ago=50, lat=34.822, lon=-111.792))
    found = (await client.get(url, headers=search["leader"])).json()["found"]
    assert found["name"] == "Ash" and found["rescuer_id"] == ash["id"]
    assert found["lat"] == pytest.approx(34.822) and found["accuracy_m"] is None and found["at"]
    seen = (await track(client, sam))["found"]
    assert set(seen) == {"name", "at", "lat", "lon"} and seen["name"] == "Ash"


async def test_only_leaders_send_and_see_the_code(client, search, areas, sign_in, trail):  # noqa: F811
    _, rescuer = await sign_in(UserRole.RESCUER)
    who = await join(client, search)
    assert (await assign(client, search, who, areas[0], header=rescuer)).status_code == 403
    assert (await assign(client, search, who, areas[0], header=bearer(who["token"]))
            ).status_code == 401
    sent = (await assign(client, search, who, areas[0])).json()
    cancel = f"/api/v1/assignments/{sent['id']}/cancel"
    assert (await client.post(cancel, headers=rescuer)).status_code == 403
    assert (await client.post(cancel)).status_code == 401
    for url in (f"/api/v1/searches/{search['id']}", f"/api/v1/trails/{trail}/searches/open"):
        assert (await client.get(url, headers=search["leader"])).json()["join_code"] == search["code"]
        assert (await client.get(url, headers=rescuer)).json()["join_code"] is None
    url = f"/api/v1/searches/{search['id']}/rescuers"
    assert (await client.get(url, headers=rescuer)).status_code == 200


async def test_what_the_phone_gets(client, search, areas):  # noqa: F811
    sam, ash = await join(client, search), await join(client, search, name="Ash")
    quiet = await join(client, search, name="Quiet")
    first = await track(client, sam)
    assert first["assignment"] is None and first["teammates"] == [] and first["found"] is None
    await send(client, ash, point())
    sent = (await assign(client, search, ash, areas[0])).json()
    [mate] = (await track(client, sam))["teammates"]
    assert mate["name"] == "Ash" and mate["doing"] == areas[0]["name"] and mate["recorded_at"]
    assert set(mate) == {"id", "name", "lat", "lon", "recorded_at", "doing"}
    mine = (await track(client, ash))["assignment"]
    assert set(mine) == {"id", "area_id", "name", "kind", "length_m", "hours", "near_m", "far_m",
                         "sent_at", "heading_at", "arrived_at", "geometry"}
    assert mine["id"] == sent["id"] and mine["geometry"]["type"] and mine["kind"] == areas[0]["kind"]
    assert (await track(client, ash, holding=sent["id"]))["assignment"]["geometry"] is None
    assert (await track(client, ash, holding="something else"))["assignment"]["geometry"]
    await client.post("/api/v1/leave", headers=bearer(ash["token"]))
    assert (await held(sent))["cancelled_at"]
    assert (await track(client, sam))["teammates"] == []
    await assign(client, search, quiet, areas[1])
    await end(client, search)
    over = await track(client, quiet)
    assert over["search_ended"] and over["assignment"] is None


async def test_tracks_are_cut_at_jumps_and_gaps(client, search):  # noqa: F811
    who = await join(client, search)
    await send(client, who, point(200), point(190, lon=-111.7901),
               point(100, lon=-111.7902), point(90, lon=-111.7903),  # after a gap
               point(80, lon=-111.80),  # a jump
               point(70, lon=-111.7904), point(60, lon=-111.7905))
    url = f"/api/v1/searches/{search['id']}/tracks"
    [line] = (await client.get(url, headers=search["leader"])).json()["features"]
    assert [[x for x, _ in part] for part in line["geometry"]["coordinates"]] == [
        [-111.79, -111.7901], [-111.7902, -111.7903], [-111.7904, -111.7905]]


async def test_the_timeline_tells_what_happened(client, search, areas):  # noqa: F811
    who = await join(client, search, name="Sam")
    first = (await assign(client, search, who, areas[0])).json()
    await tell(client, who, said("heading", first, 3), said("heading", first, 2))
    await client.post(f"/api/v1/assignments/{first['id']}/cancel", headers=search["leader"])
    second = (await assign(client, search, who, areas[1])).json()
    await tell(client, who, said("found"))
    await client.post("/api/v1/leave", headers=bearer(who["token"]))
    url = f"/api/v1/searches/{search['id']}/events"
    told = (await client.get(url, headers=search["leader"])).json()
    assert [e["at"] for e in told] == sorted((e["at"] for e in told), reverse=True)
    assert sorted(e["kind"] for e in told) == [
        "called_back", "found", "heading", "joined", "left", "sent", "sent", "started"]
    assert {e["area_id"] for e in told if e["kind"] == "sent"} == {
        first["area_id"], second["area_id"]}
    assert (await client.get(url)).status_code == 401
