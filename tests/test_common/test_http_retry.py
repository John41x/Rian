"""Unit tests for outbound httpx retry helper and LLM/VLM fallback integration."""

from __future__ import annotations

import json
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import httpx
import pytest

from src.common.http_retry import post_with_retry
from src.dispatch.llm_copilot import TacticalCopilot
from src.ingestion.vlm_inspector import BoundingBoxOverlay, reset_vlm_inspector_for_tests


def _response(status_code: int, *, json_body=None, headers=None) -> httpx.Response:
    req = httpx.Request("POST", "https://api.example.com/v1/chat/completions")
    return httpx.Response(
        status_code,
        json=json_body if json_body is not None else {},
        headers=headers or {},
        request=req,
    )


@pytest.mark.asyncio
async def test_retry_succeeds_after_429_with_retry_after():
    sleeps: list[float] = []

    async def fake_sleep(delay: float) -> None:
        sleeps.append(delay)

    client = MagicMock(spec=httpx.AsyncClient)
    client.post = AsyncMock(
        side_effect=[
            _response(429, headers={"Retry-After": "1.5"}),
            _response(200, json_body={"ok": True}),
        ]
    )

    resp = await post_with_retry(
        client,
        "https://api.example.com/v1/chat/completions",
        json={"ping": True},
        max_attempts=3,
        sleep_fn=fake_sleep,
    )
    assert resp.status_code == 200
    assert client.post.await_count == 2
    assert sleeps == [1.5]


@pytest.mark.asyncio
async def test_retry_succeeds_after_503_and_timeout():
    sleeps: list[float] = []

    async def fake_sleep(delay: float) -> None:
        sleeps.append(delay)

    req = httpx.Request("POST", "https://api.example.com/v1/chat/completions")
    client = MagicMock(spec=httpx.AsyncClient)
    client.post = AsyncMock(
        side_effect=[
            httpx.ReadTimeout("timed out", request=req),
            _response(503),
            _response(200, json_body={"ok": True}),
        ]
    )

    resp = await post_with_retry(
        client,
        "https://api.example.com/v1/chat/completions",
        max_attempts=3,
        base_delay_s=0.1,
        sleep_fn=fake_sleep,
    )
    assert resp.status_code == 200
    assert client.post.await_count == 3
    assert len(sleeps) == 2
    assert sleeps[1] >= sleeps[0]


@pytest.mark.asyncio
async def test_non_retryable_4xx_fails_immediately():
    client = MagicMock(spec=httpx.AsyncClient)
    client.post = AsyncMock(return_value=_response(400))

    with pytest.raises(httpx.HTTPStatusError):
        await post_with_retry(
            client,
            "https://api.example.com/v1/chat/completions",
            max_attempts=3,
        )
    assert client.post.await_count == 1


@pytest.mark.asyncio
async def test_llm_copilot_falls_back_after_retry_exhaustion():
    copilot = TacticalCopilot(deepseek_key="sk-test-key")
    mock_client = AsyncMock()
    mock_client.post = AsyncMock(return_value=_response(503))
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)

    state = {
        "tracks": [],
        "chokepoints": [],
        "directives": [],
        "sensors": [],
        "reachability": [],
    }
    with patch("src.dispatch.llm_copilot.httpx.AsyncClient", return_value=mock_client), patch(
        "src.common.http_retry.asyncio.sleep", new=AsyncMock()
    ):
        report = await copilot.generate_sitrep(state)

    assert mock_client.post.await_count == 3
    assert report["engine_provider"] == "local_tactical_reasoner"


@pytest.mark.asyncio
async def test_vlm_inspector_retries_then_falls_back(monkeypatch):
    inspector = reset_vlm_inspector_for_tests()
    record = inspector.record_snapshot(
        sensor_id=uuid4(),
        camera_name="Retry Cam",
        entity_class="cow",
        confidence=0.88,
        bounding_boxes=[
            BoundingBoxOverlay(
                label="cow", confidence=0.88, ymin=0.2, xmin=0.2, ymax=0.6, xmax=0.6
            )
        ],
    )
    monkeypatch.setattr("src.ingestion.vlm_inspector.settings.DEEPSEEK_API_KEY", "sk-test-key")

    mock_post = AsyncMock(
        side_effect=[
            _response(429, headers={"Retry-After": "0"}),
            _response(
                200,
                json_body={
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "snapshot_id": str(record.snapshot_id),
                                        "entity_class": "cow",
                                        "visual_description": "Cow grazing near fence.",
                                        "environmental_context": "Dry grass.",
                                        "risk_assessment": "LOW",
                                        "findings": ["Single cow"],
                                        "recommended_action": "Monitor",
                                        "provider": "DeepSeek-VLM",
                                    }
                                )
                            }
                        }
                    ]
                },
            ),
        ]
    )
    with patch("httpx.AsyncClient.post", new=mock_post), patch(
        "src.common.http_retry.asyncio.sleep", new=AsyncMock()
    ):
        report = await inspector.analyze_snapshot(record.snapshot_id)

    assert mock_post.await_count == 2
    assert report.provider == "DeepSeek-VLM"

    # Exhaust retries -> deterministic local template fallback
    exhaust_post = AsyncMock(return_value=_response(503))
    with patch("httpx.AsyncClient.post", new=exhaust_post), patch(
        "src.common.http_retry.asyncio.sleep", new=AsyncMock()
    ):
        fallback = await inspector.analyze_snapshot(record.snapshot_id)

    assert exhaust_post.await_count == 3
    assert fallback.provider == "Rian Local Forensic Analyzer"
