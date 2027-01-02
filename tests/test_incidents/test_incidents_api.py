"""The incident log over HTTP, against a real database."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from src import database
from src.app import app
from src.auth.users import UserRole, create_access_token

URL = "/api/v1/trails/cathedral-rock/incidents"


def ago(**delta):
    return (datetime.now(timezone.utc) - timedelta(**delta)).isoformat()


def incident(**changes):
    return {"id": str(uuid4()), "report": "Heard a whistle", "occurred_at": ago(minutes=5),
            "lat": 34.82, "lon": -111.79} | changes


@pytest.mark.parametrize("role", list(UserRole))
async def test_every_role_can_log_and_read(client, sign_in, role):
    user, header = await sign_in(role)
    created = await client.post(URL, headers=header, json=incident(reported_by="  "))
    assert created.status_code == 201
    body = created.json()
    assert (body["logged_by"], body["reported_by"]) == (user.email, None)
    assert (body["lat"], body["lon"]) == (34.82, -111.79)
    assert body in (await client.get(URL, headers=header)).json()


async def test_no_token_or_a_bad_one_is_refused(client):
    for header in ({}, {"Authorization": "Bearer nonsense"}):
        assert (await client.get(URL, headers=header)).status_code == 401
        assert (await client.post(URL, headers=header, json=incident())).status_code == 401


async def test_who_and_when_it_was_logged_cannot_be_set_by_the_sender(client, sign_in):
    user, header = await sign_in()
    other, _ = await sign_in()
    sent = incident(logged_by=str(other.id), logged_at="2000-01-01T00:00:00Z")
    body = (await client.post(URL, headers=header, json=sent)).json()
    assert body["logged_by"] == user.email
    assert not body["logged_at"].startswith("2000")


async def test_text_is_trimmed(client, sign_in):
    _, header = await sign_in()
    sent = incident(report="  Heard a whistle \n", reported_by="  Dispatcher ")
    body = (await client.post(URL, headers=header, json=sent)).json()
    assert (body["report"], body["reported_by"]) == ("Heard a whistle", "Dispatcher")


async def test_sending_the_same_id_again_stores_it_once(client, sign_in):
    _, header = await sign_in()
    sent = incident()
    first = await client.post(URL, headers=header, json=sent)
    again = await client.post(URL, headers=header, json=sent | {"report": "Changed"})
    assert (first.status_code, again.status_code) == (201, 201)
    assert again.json() == first.json()
    listed = (await client.get(URL, headers=header)).json()
    assert [i["id"] for i in listed].count(sent["id"]) == 1


async def test_someone_elses_id_is_409(client, sign_in):
    _, header = await sign_in()
    _, other = await sign_in()
    sent = incident()
    await client.post(URL, headers=header, json=sent)
    response = await client.post(URL, headers=other, json=sent)
    assert response.status_code == 409
    assert "Heard a whistle" not in response.text


async def test_newest_event_comes_first(client, sign_in):
    _, header = await sign_in()
    for report, hours in (("middle", 2), ("newest", 1), ("oldest", 3)):
        sent = incident(report=report, occurred_at=ago(hours=hours))
        assert (await client.post(URL, headers=header, json=sent)).status_code == 201
    listed = (await client.get(URL, headers=header)).json()
    ours = [i["report"] for i in listed if i["report"] in {"newest", "middle", "oldest"}]
    assert ours == ["newest", "middle", "oldest"]


@pytest.mark.parametrize("changes", [
    {"id": None},
    {"id": "1"},
    {"report": "   "},
    {"report": "x" * 501},
    {"reported_by": "x" * 81},
    {"occurred_at": "2026-12-31T10:00:00"},  # no time zone
    {"occurred_at": ago(minutes=-3)},
    {"lat": "north"},
    {"lat": 35.0},
    {"lon": -112.0},
])
async def test_bad_reports_are_refused(client, sign_in, changes):
    _, header = await sign_in()
    assert (await client.post(URL, headers=header, json=incident(**changes))).status_code == 422


@pytest.mark.parametrize("value", ["NaN", "Infinity"])
async def test_numbers_that_are_not_places_are_refused(client, sign_in, value):
    _, header = await sign_in()
    body = (f'{{"id": "{uuid4()}", "report": "x", "occurred_at": "{ago(minutes=1)}", '
            f'"lat": {value}, "lon": -111.79}}')
    response = await client.post(URL, headers=header | {"Content-Type": "application/json"},
                                 content=body)
    assert response.status_code == 422
    assert response.json()["detail"] == "That spot is outside this map"


async def test_slightly_fast_clock_is_allowed(client, sign_in):
    _, header = await sign_in()
    sent = incident(occurred_at=ago(seconds=-30))
    assert (await client.post(URL, headers=header, json=sent)).status_code == 201


async def test_unknown_trail_is_404(client, sign_in):
    _, header = await sign_in()
    url = "/api/v1/trails/nowhere/incidents"
    assert (await client.get(url, headers=header)).status_code == 404
    assert (await client.post(url, headers=header, json=incident())).status_code == 404


async def test_a_user_who_has_logged_incidents_cannot_be_deleted(client, sign_in):
    _, admin = await sign_in(UserRole.ADMIN)
    user, header = await sign_in()
    await client.post(URL, headers=header, json=incident())
    response = await client.delete(f"/api/v1/admin/users/{user.id}", headers=admin)
    assert response.status_code == 409
    assert "logged incidents" in response.json()["detail"]
    assert (await client.get("/api/v1/auth/me", headers=header)).status_code == 200


# Needs no database: it points the app at a port where there is none.
async def test_database_down_is_503(monkeypatch):
    engine = create_async_engine("postgresql+asyncpg://rian:none@127.0.0.1:1/rian",
                                 poolclass=NullPool)
    monkeypatch.setattr(database, "session_factory", lambda: AsyncSession(engine))
    header = {"Authorization": f"Bearer {create_access_token('a@rian.internal')}"}
    login = {"email": "a@rian.internal", "password": "whatever"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for response in (await client.get(URL, headers=header),
                         await client.post(URL, headers=header, json=incident()),
                         await client.post("/api/v1/auth/login", json=login)):
            assert response.status_code == 503
            assert response.json() == {"detail": "The database is unavailable"}
