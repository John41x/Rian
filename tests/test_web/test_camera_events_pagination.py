"""Unit tests for deterministic pagination on camera events endpoint."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient

from src.web.app import create_app
from tests.conftest import override_auth


def _event_row(idx: int, base_ts: datetime) -> dict:
    return {
        "id": uuid4(),
        "event_timestamp": base_ts + timedelta(minutes=idx),
        "object_class": "person",
        "confidence": 0.9,
        "bounding_box": [0.1, 0.2, 0.5, 0.6],
        "raw_image_path": f"snap_{idx}.jpg",
        "processed_latency_ms": 15,
    }


@pytest.mark.asyncio
async def test_camera_events_pagination_metadata_and_empty_final_page():
    camera_id = uuid4()
    base_ts = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)
    all_rows = list(reversed([_event_row(i, base_ts) for i in range(5)]))

    def _make_session(offset: int, limit: int):
        count_res = MagicMock()
        count_res.scalar_one.return_value = len(all_rows)
        page_res = MagicMock()
        page_res.mappings.return_value.all.return_value = all_rows[offset : offset + limit]
        session = AsyncMock()
        session.execute = AsyncMock(side_effect=[count_res, page_res])
        ctx = AsyncMock()
        ctx.__aenter__.return_value = session
        ctx.__aexit__.return_value = None
        return ctx

    app = create_app()
    fake_cam = {"id": camera_id, "node_name": "cam-test"}
    with override_auth(app), patch(
        "src.web.camera_routes._fetch_camera", new=AsyncMock(return_value=fake_cam)
    ):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            with patch(
                "src.web.camera_routes.async_session_factory",
                return_value=_make_session(0, 2),
            ):
                p1 = await client.get(f"/api/v1/cameras/{camera_id}/events?limit=2&offset=0")
            assert p1.status_code == 200
            d1 = p1.json()
            assert d1["total_count"] == 5
            assert d1["has_more"] is True
            assert d1["next_offset"] == 2
            assert len(d1["items"]) == 2
            assert d1["items"][0]["id"] == str(all_rows[0]["id"])

            with patch(
                "src.web.camera_routes.async_session_factory",
                return_value=_make_session(4, 2),
            ):
                p3 = await client.get(f"/api/v1/cameras/{camera_id}/events?limit=2&offset=4")
            d3 = p3.json()
            assert d3["total_count"] == 5
            assert d3["has_more"] is False
            assert d3["next_offset"] is None
            assert len(d3["items"]) == 1

            with patch(
                "src.web.camera_routes.async_session_factory",
                return_value=_make_session(10, 2),
            ):
                empty = await client.get(f"/api/v1/cameras/{camera_id}/events?limit=2&offset=10")
            de = empty.json()
            assert de["items"] == []
            assert de["total_count"] == 5
            assert de["has_more"] is False
            assert de["next_offset"] is None
