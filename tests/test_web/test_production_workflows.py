"""Production persistence and API workflow tests (spec 21)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import psycopg
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

from src.common.config import settings
from src.common.database import async_session_factory
from src.common.schemas import EntityClass, TacticalDirective
from src.dispatch.alerter import TwilioAlerter
from src.web.app import create_app
from src.web.zone_routes import reset_zone_manager


def _db_available() -> bool:
    try:
        with psycopg.connect(settings.sync_database_url, connect_timeout=2) as conn:
            conn.execute("SELECT 1")
        return True
    except Exception:
        return False


@pytest.fixture
def db_available():
    if not _db_available():
        pytest.skip("PostgreSQL not available on test database")
    return True


@pytest.fixture
async def client(db_available):
    from src.common.auth import bootstrap_initial_admin, ensure_users_table

    async with async_session_factory() as session:
        await ensure_users_table(session)
        await bootstrap_initial_admin(session)

    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        login = await ac.post(
            "/api/v1/auth/login",
            json={
                "email": settings.FIRST_SUPERUSER,
                "password": settings.FIRST_SUPERUSER_PASSWORD,
            },
        )
        assert login.status_code == 200
        ac.headers["Authorization"] = f"Bearer {login.json()['access_token']}"
        yield ac


def _sample_directive() -> TacticalDirective:
    reference = datetime(2026, 10, 10, 20, 0, 0, tzinfo=timezone.utc)
    target_eta = reference + timedelta(minutes=15)
    resp_eta = reference + timedelta(minutes=10)
    return TacticalDirective(
        directive_id=uuid4(),
        track_id=uuid4(),
        track_code="TRK-TEST-001",
        target_class=EntityClass.PERSON,
        target_chokepoint_id=uuid4(),
        chokepoint_name="South Gate",
        chokepoint_location=(-119.818, 36.742),
        target_arrival_time=target_eta,
        interceptor_arrival_time=resp_eta,
        safety_margin_seconds=300.0,
        action_message="INTERCEPT AT South Gate",
    )


@pytest.mark.asyncio
async def test_send_alert_mock_mode():
    alerter = TwilioAlerter(account_sid="mock_sid")
    result = await alerter.send_alert(_sample_directive())
    assert result.dispatched is True
    assert result.mock is True
    assert result.channel == "sms"


@pytest.mark.asyncio
async def test_test_probe_persists_detection_event(client):
    suffix = uuid4().hex[:8]
    payload = {
        "node_name": f"cam-prod-{suffix}",
        "sender_email": f"cam-prod-{suffix}@ranch.domain",
        "lon": -119.826,
        "lat": 36.752,
        "azimuth_deg": 90.0,
    }
    create_resp = await client.post("/api/v1/cameras", json=payload)
    assert create_resp.status_code == 201
    camera_id = create_resp.json()["id"]

    mock_track = AsyncMock()
    mock_track.track_id = uuid4()
    mock_track.track_code = "TRK-PROBE-PERSIST"
    mock_track.status = type("S", (), {"value": "ACTIVE"})()

    with patch("src.engine.get_engine") as mock_get_engine, patch(
        "src.web.app._broadcast_sse", new=AsyncMock()
    ):
        mock_engine = AsyncMock()
        mock_engine.handle_detection_event = AsyncMock(return_value=[mock_track])
        mock_get_engine.return_value = mock_engine

        probe_resp = await client.post(f"/api/v1/cameras/{camera_id}/test-probe")

    assert probe_resp.status_code == 200

    events_resp = await client.get(f"/api/v1/cameras/{camera_id}/events")
    assert events_resp.status_code == 200
    body = events_resp.json()
    events = body["items"]
    assert body["total_count"] >= 1
    assert len(events) >= 1
    latest = events[0]
    assert latest["object_class"] == "person"
    assert latest["confidence"] == 0.91
    assert latest["processed_latency_ms"] == 18
    assert latest["raw_image_path"] == "test_probe_snapshot.jpg"


@pytest.mark.asyncio
async def test_domain_profile_switch_runtime(client):
    reset_zone_manager()
    try:
        post_resp = await client.post(
            "/api/v1/domain-profile",
            json={"profile_type": "industrial_terminal"},
        )
        assert post_resp.status_code == 200
        assert post_resp.json()["profile_type"] == "industrial_terminal"
        assert post_resp.json()["app_title"] == "Rian Terminal Security"

        get_resp = await client.get("/api/v1/domain-profile")
        assert get_resp.status_code == 200
        assert get_resp.json()["profile_type"] == "industrial_terminal"
    finally:
        object.__setattr__(settings, "OPERATION_PROFILE", "ranch_livestock")
        reset_zone_manager()


@pytest.mark.asyncio
async def test_chokepoint_latch_persists(client):
    cp_id = uuid4()
    async with async_session_factory() as session:
        await session.execute(
            text(
                """
                INSERT INTO strategic_chokepoints (
                    id, name, chokepoint_type, location, is_accessible_to_response
                )
                VALUES (
                    :id, :name, 'gate',
                    ST_SetSRID(ST_MakePoint(:lon, :lat), 4326),
                    TRUE
                )
                """
            ),
            {
                "id": str(cp_id),
                "name": f"Latch Test {cp_id.hex[:6]}",
                "lon": -119.82,
                "lat": 36.74,
            },
        )
        await session.commit()

    with patch("src.web.app._broadcast_sse", new=AsyncMock()):
        patch_resp = await client.patch(
            f"/api/v1/chokepoints/{cp_id}/latch",
            json={"is_accessible_to_response": False},
        )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["is_accessible_to_response"] is False

    async with async_session_factory() as session:
        result = await session.execute(
            text(
                """
                SELECT is_accessible_to_response
                FROM strategic_chokepoints
                WHERE id = :id
                """
            ),
            {"id": str(cp_id)},
        )
        row = result.mappings().one()
    assert row["is_accessible_to_response"] is False


@pytest.mark.asyncio
async def test_camera_deterrent_sse_payload(client):
    suffix = uuid4().hex[:8]
    payload = {
        "node_name": f"cam-deter-{suffix}",
        "sender_email": f"cam-deter-{suffix}@ranch.domain",
        "lon": -119.827,
        "lat": 36.753,
        "azimuth_deg": 45.0,
    }
    create_resp = await client.post("/api/v1/cameras", json=payload)
    camera_id = create_resp.json()["id"]

    with patch("src.web.app._broadcast_sse", new=AsyncMock()) as mock_sse:
        resp = await client.post(
            f"/api/v1/cameras/{camera_id}/deterrent",
            json={"deterrent_type": "acoustic_siren"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "activated"
    assert body["type"] == "camera_deterrent"
    assert body["deterrent_type"] == "acoustic_siren"

    mock_sse.assert_awaited_once()
    sse_payload = mock_sse.await_args.args[0]
    assert sse_payload["type"] == "camera_deterrent"
    assert sse_payload["camera_id"] == camera_id
