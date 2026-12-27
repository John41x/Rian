"""Tests for fail-closed JWT RBAC, webhook auth, and production secret guards."""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError

from src.common.auth import UserRole, create_access_token
from src.common.config import DEFAULT_ADMIN_PASSWORD, DEFAULT_JWT_SECRET_KEY, Settings
from src.common.database import get_db_session
from src.web.app import CopState, create_app
from tests.conftest import make_test_user, override_auth

_PROTECTED_ENDPOINTS = [
    ("GET", "/api/v1/cop/state"),
    ("GET", "/api/v1/cop/stream"),
    ("POST", "/api/v1/interceptor/telemetry"),
    ("POST", f"/api/v1/directives/{uuid4()}/status"),
    ("POST", "/api/v1/sim/run-scenario"),
    ("POST", "/api/v1/sim/reset"),
    ("POST", "/api/v1/sim/inject"),
    ("POST", "/api/v1/cop/ai-sitrep"),
    ("POST", "/api/v1/cop/ai-query"),
    ("POST", f"/api/v1/cop/entity/{uuid4()}/insight"),
    ("GET", "/api/v1/cameras"),
    ("GET", f"/api/v1/cameras/{uuid4()}"),
    ("GET", f"/api/v1/cameras/{uuid4()}/events"),
    ("POST", "/api/v1/cameras"),
    ("PATCH", f"/api/v1/cameras/{uuid4()}"),
    ("DELETE", f"/api/v1/cameras/{uuid4()}"),
    ("POST", f"/api/v1/cameras/{uuid4()}/deterrent"),
    ("POST", f"/api/v1/cameras/{uuid4()}/test-probe"),
    ("GET", "/api/v1/zones"),
    ("GET", "/api/v1/zones/breaches"),
    ("POST", "/api/v1/zones"),
    ("PUT", "/api/v1/zones/PASTURE-NORTH"),
    ("DELETE", "/api/v1/zones/PASTURE-NORTH"),
    ("GET", "/api/v1/domain-profile"),
    ("POST", "/api/v1/domain-profile"),
    ("POST", "/api/v1/chokepoints"),
    ("PATCH", f"/api/v1/chokepoints/{uuid4()}/latch"),
    ("GET", f"/api/v1/cameras/{uuid4()}/snapshots"),
    ("GET", f"/api/v1/snapshots/{uuid4()}/image"),
    ("POST", f"/api/v1/snapshots/{uuid4()}/vlm-analyze"),
    ("GET", f"/api/v1/cop/entity/{uuid4()}/snapshot"),
    ("POST", f"/api/v1/cop/entity/{uuid4()}/snapshot"),
    ("GET", "/api/v1/predators/threats"),
    ("POST", f"/api/v1/predators/{uuid4()}/trigger-deterrent"),
    ("POST", "/api/v1/predators/simulate-incursion"),
    ("GET", "/api/v1/reports/herd-rollcall"),
    ("GET", "/api/v1/reports/herd-rollcall/csv"),
    ("GET", "/api/v1/sla/summary"),
    ("POST", "/api/v1/sla/record"),
    ("POST", "/api/v1/sla/record-alert"),
    ("POST", "/api/v1/sla/run-benchmark"),
]

_OPERATOR_MUTATING_ENDPOINTS = [
    ("POST", "/api/v1/cameras", {"node_name": "c", "sender_email": "c@r.d", "lon": -119.8, "lat": 36.7, "azimuth_deg": 90}),
    ("POST", "/api/v1/zones", {"name": "Z", "zone_code": "Z-1", "coordinates": [[[-119.8, 36.7], [-119.79, 36.7], [-119.79, 36.71], [-119.8, 36.71], [-119.8, 36.7]]]}),
    ("POST", "/api/v1/predators/simulate-incursion", None),
    ("POST", "/api/v1/sla/record", {"component": "ingestion_decode", "latency_ms": 5.0}),
]

_ADMIN_ONLY_ENDPOINTS = [
    ("POST", "/api/v1/sim/reset", None),
    ("POST", "/api/v1/sim/inject", {"camera_name": "cam-gate-north", "entity_class": "truck"}),
    ("POST", "/api/v1/sim/run-scenario", {"name": "vehicle_intrusion"}),
    ("POST", "/api/v1/domain-profile", {"profile_type": "industrial_terminal"}),
]


def test_prod_secret_guard_rejects_defaults():
    with pytest.raises(ValidationError, match="JWT_SECRET_KEY"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            JWT_SECRET_KEY=DEFAULT_JWT_SECRET_KEY,
            FIRST_SUPERUSER_PASSWORD="strong-unique-password-123",
        )

    with pytest.raises(ValidationError, match="JWT_SECRET_KEY"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            JWT_SECRET_KEY="too-short-secret",
            FIRST_SUPERUSER_PASSWORD="strong-unique-password-123",
        )

    with pytest.raises(ValidationError, match="FIRST_SUPERUSER_PASSWORD"):
        Settings(
            _env_file=None,
            ENVIRONMENT="production",
            JWT_SECRET_KEY="x" * 40,
            FIRST_SUPERUSER_PASSWORD=DEFAULT_ADMIN_PASSWORD,
        )

    ok = Settings(
        _env_file=None,
        ENVIRONMENT="production",
        JWT_SECRET_KEY="x" * 40,
        FIRST_SUPERUSER_PASSWORD="strong-unique-password-123",
    )
    assert ok.ENVIRONMENT == "production"


@pytest.mark.asyncio
async def test_public_routes_remain_accessible():
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        health = await client.get("/health")
        assert health.status_code == 200
        assert health.json() == {"status": "ok"}

        ui = await client.get("/cop")
        assert ui.status_code == 200


@pytest.mark.asyncio
@pytest.mark.parametrize("method,path", _PROTECTED_ENDPOINTS)
async def test_operational_routes_require_jwt(method, path):
    app = create_app()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.request(method, path)
    assert resp.status_code == 401, f"{method} {path} returned {resp.status_code}"


@pytest.mark.asyncio
@pytest.mark.parametrize("method,path,payload", _OPERATOR_MUTATING_ENDPOINTS)
async def test_responder_forbidden_on_operator_routes(method, path, payload):
    app = create_app()
    with override_auth(app, role=UserRole.RESPONDER):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.request(method, path, json=payload)
    assert resp.status_code == 403, f"{method} {path} returned {resp.status_code}"


@pytest.mark.asyncio
@pytest.mark.parametrize("method,path,payload", _ADMIN_ONLY_ENDPOINTS)
async def test_operator_forbidden_on_admin_routes(method, path, payload):
    app = create_app()
    with override_auth(app, role=UserRole.OPERATOR):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.request(method, path, json=payload)
    assert resp.status_code == 403, f"{method} {path} returned {resp.status_code}"


@pytest.mark.asyncio
async def test_authenticated_query_token_accepted_on_sse():
    app = create_app()
    user = make_test_user(UserRole.RESPONDER)
    token = create_access_token(user.email)

    async def _fake_session():
        yield AsyncMock()

    app.dependency_overrides[get_db_session] = _fake_session
    fake_state = CopState(
        sensors=[],
        tracks=[],
        reachability=[],
        chokepoints=[],
        directives=[],
        generated_at=datetime.now(timezone.utc),
    )
    try:
        with patch("src.common.auth.get_user_by_email", new=AsyncMock(return_value=user)), patch(
            "src.web.app.build_cop_state", new=AsyncMock(return_value=fake_state)
        ):
            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                missing = await client.get("/api/v1/cop/stream?max_events=1")
                assert missing.status_code == 401

                async with client.stream(
                    "GET", f"/api/v1/cop/stream?max_events=1&token={token}"
                ) as ok:
                    assert ok.status_code == 200
                    body = await ok.aread()
                    assert b"event: cop_state" in body
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_webhook_secret_enforcement(monkeypatch):
    app = create_app()
    transport = ASGITransport(app=app)
    monkeypatch.setattr("src.ingestion.webhook_server.settings.ENVIRONMENT", "production")
    monkeypatch.setattr("src.ingestion.webhook_server.settings.WEBHOOK_SECRET", None)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        unconfigured = await client.post(
            "/api/v1/telemetry/smtp-webhook",
            data={"from": "cam@ranch.domain"},
        )
        assert unconfigured.status_code == 503

    monkeypatch.setattr("src.ingestion.webhook_server.settings.WEBHOOK_SECRET", "wh-secret-123")
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        missing = await client.post(
            "/api/v1/telemetry/smtp-webhook",
            data={"from": "cam@ranch.domain"},
        )
        assert missing.status_code == 401

        wrong = await client.post(
            "/api/v1/telemetry/smtp-webhook",
            headers={"X-Webhook-Secret": "wrong"},
            data={"from": "cam@ranch.domain"},
        )
        assert wrong.status_code == 401

        valid = await client.post(
            "/api/v1/telemetry/smtp-webhook",
            headers={"X-Webhook-Secret": "wh-secret-123"},
            data={"from": "cam@ranch.domain"},
        )
        assert valid.status_code == 200
