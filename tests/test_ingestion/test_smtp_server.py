"""SMTP handler ACK and queueing behavior."""

import asyncio
import pytest
from aiosmtpd.smtp import Envelope

from src.common.schemas import DetectionEventInbound
from src.ingestion.smtp_server import CameraSMTPHandler, SMTP_SUCCESS
from tests.test_ingestion.conftest import build_multipart_email


class _FakeSession:
    pass


class _FakeServer:
    pass


@pytest.mark.asyncio
async def test_smtp_handler_returns_250_and_enqueues_jpeg(synthetic_jpeg_bytes):
    queue: asyncio.Queue = asyncio.Queue()
    handler = CameraSMTPHandler(queue=queue)
    sender = "camera@reolink.domain"
    raw = build_multipart_email(sender, synthetic_jpeg_bytes)
    envelope = Envelope()
    envelope.mail_from = sender
    envelope.content = raw

    response = await handler.handle_DATA(_FakeServer(), _FakeSession(), envelope)

    assert response == SMTP_SUCCESS
    assert queue.qsize() == 1
    inbound: DetectionEventInbound = queue.get_nowait()
    assert inbound.sensor_sender_email == sender
    assert inbound.image_bytes == synthetic_jpeg_bytes


@pytest.mark.asyncio
async def test_smtp_handler_acks_without_image(synthetic_jpeg_bytes):
    queue: asyncio.Queue = asyncio.Queue()
    handler = CameraSMTPHandler(queue=queue)
    envelope = Envelope()
    envelope.mail_from = "camera@reolink.domain"
    envelope.content = b"Subject: test\r\n\r\nNo attachment\r\n"

    response = await handler.handle_DATA(_FakeServer(), _FakeSession(), envelope)

    assert response == SMTP_SUCCESS
    assert queue.empty()


def test_camera_authenticator_fails_closed_without_config(monkeypatch):
    from src.ingestion.smtp_server import camera_authenticator

    monkeypatch.setattr("src.ingestion.smtp_server.settings.ENVIRONMENT", "development")
    monkeypatch.setattr("src.ingestion.smtp_server.settings.SMTP_ALLOW_ANONYMOUS_DEV", False)
    monkeypatch.setattr("src.ingestion.smtp_server.settings.SMTP_AUTH_USERNAME", None)
    monkeypatch.setattr("src.ingestion.smtp_server.settings.SMTP_AUTH_PASSWORD", None)

    res = camera_authenticator(None, None, None, "LOGIN", None)
    assert res.success is False


def test_camera_authenticator_validates_configured_credentials(monkeypatch):
    from aiosmtpd.smtp import LoginPassword
    from src.ingestion.smtp_server import camera_authenticator

    monkeypatch.setattr("src.ingestion.smtp_server.settings.ENVIRONMENT", "production")
    monkeypatch.setattr("src.ingestion.smtp_server.settings.SMTP_ALLOW_ANONYMOUS_DEV", True)
    monkeypatch.setattr("src.ingestion.smtp_server.settings.SMTP_AUTH_USERNAME", "edge-cam")
    monkeypatch.setattr("src.ingestion.smtp_server.settings.SMTP_AUTH_PASSWORD", "s3cret-pass")

    # Wrong password rejected even if anonymous dev flag is accidentally set in prod
    bad = camera_authenticator(
        None, None, None, "LOGIN", LoginPassword(b"edge-cam", b"wrong")
    )
    assert bad.success is False

    # Missing auth payload rejected
    empty = camera_authenticator(None, None, None, "PLAIN", None)
    assert empty.success is False

    # Unsupported mechanism rejected
    unsupported = camera_authenticator(
        None, None, None, "CRAM-MD5", LoginPassword(b"edge-cam", b"s3cret-pass")
    )
    assert unsupported.success is False

    # Exact match accepted
    ok = camera_authenticator(
        None, None, None, "LOGIN", LoginPassword(b"edge-cam", b"s3cret-pass")
    )
    assert ok.success is True


def test_camera_authenticator_allows_anonymous_only_in_explicit_dev(monkeypatch):
    from src.ingestion.smtp_server import camera_authenticator

    monkeypatch.setattr("src.ingestion.smtp_server.settings.ENVIRONMENT", "development")
    monkeypatch.setattr("src.ingestion.smtp_server.settings.SMTP_ALLOW_ANONYMOUS_DEV", True)
    monkeypatch.setattr("src.ingestion.smtp_server.settings.SMTP_AUTH_USERNAME", None)
    monkeypatch.setattr("src.ingestion.smtp_server.settings.SMTP_AUTH_PASSWORD", None)

    res = camera_authenticator(None, None, None, "LOGIN", None)
    assert res.success is True
