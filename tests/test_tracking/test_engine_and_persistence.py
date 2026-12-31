"""Unit tests for COT_MOCK_MODE wiring, single-pass gating, and state persistence."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import numpy as np
import pytest

from src.common.schemas import EntityClass, TrackState, TrackStatus
from src.engine import RianEngine
from src.ingestion.vlm_inspector import BoundingBoxOverlay, VlmForensicInspector
from src.tracking.association import (
    ActiveTrackRow,
    DetectionAssociationInput,
    TrackAssociator,
)
from src.tracking.predator_service import PredatorThreatLevel, PredatorThreatService


def test_engine_respects_cot_mock_mode_setting(monkeypatch):
    monkeypatch.setattr("src.engine.settings.COT_MOCK_MODE", False)
    engine_live = RianEngine(enable_smtp=False, enable_worker=False)
    assert engine_live.cot_broadcaster.mock_mode is False

    monkeypatch.setattr("src.engine.settings.COT_MOCK_MODE", True)
    engine_mock = RianEngine(enable_smtp=False, enable_worker=False)
    assert engine_mock.cot_broadcaster.mock_mode is True


@pytest.mark.asyncio
async def test_associator_evaluates_gate_and_class_once_per_track():
    t0 = datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc)
    track = ActiveTrackRow(
        track_id=uuid4(),
        track_code="TRK-ONCE",
        object_class=EntityClass.PERSON,
        last_detected_at=t0,
        last_lon=-119.82,
        last_lat=36.745,
        estimated_heading_deg=90.0,
        estimated_velocity_ms=1.0,
        confidence_score=0.9,
    )
    det = DetectionAssociationInput(
        detection_lon=-119.819,
        detection_lat=36.745,
        detection_time=t0 + timedelta(minutes=2),
        object_class=EntityClass.PERSON,
    )
    fake_state = TrackState(
        track_id=track.track_id,
        track_code=track.track_code,
        object_class=EntityClass.PERSON,
        status=TrackStatus.ACTIVE,
        first_detected_at=t0,
        last_detected_at=det.detection_time,
        last_known_point=(det.detection_lon, det.detection_lat),
    )

    session_ctx = AsyncMock()
    session_ctx.__aenter__.return_value = AsyncMock()
    session_ctx.__aexit__.return_value = None
    associator = TrackAssociator(session_factory=lambda: session_ctx)
    friction = np.ones((51, 51), dtype=np.float64) * 0.5

    from src.tracking import association as assoc_mod

    with patch.object(associator, "fetch_active_tracks", new=AsyncMock(return_value=[track])), patch.object(
        associator, "_update_track", new=AsyncMock(return_value=fake_state)
    ), patch.object(
        assoc_mod,
        "evaluate_spatiotemporal_gate",
        wraps=assoc_mod.evaluate_spatiotemporal_gate,
    ) as gate_spy, patch.object(
        assoc_mod,
        "class_association_probability",
        wraps=assoc_mod.class_association_probability,
    ) as class_spy:
        result = await associator.associate(
            det, friction_override=friction, friction_center=(-119.8195, 36.745)
        )

    assert result.track_id == track.track_id
    assert gate_spy.call_count == 1
    assert class_spy.call_count == 1


def test_predator_service_persistence_roundtrip_and_offline_fallback():
    predator_id = uuid4()
    livestock_id = uuid4()
    svc = PredatorThreatService(enable_db=True)
    tracks = [
        {
            "track_id": str(livestock_id),
            "track_code": "HERD-COW-01",
            "object_class": "cow",
            "status": "ACTIVE",
            "last_known_point": [-119.8200, 36.7540],
        },
        {
            "track_id": str(predator_id),
            "track_code": "TRK-COYOTE-09",
            "object_class": "coyote",
            "status": "ACTIVE",
            "last_known_point": [-119.8185, 36.7540],
        },
    ]

    with patch("src.tracking.predator_service.psycopg.connect", side_effect=OSError("db down")):
        summary = svc.evaluate_threats(tracks)
        assert summary.active_threats_count == 1
        threat_id = summary.threats[0].threat_id
        updated = svc.trigger_deterrent(threat_id, deterrent_type="strobe")
        assert updated is not None
        assert updated.deterrent_activated is True

    fake_row = (
        str(updated.threat_id),
        str(updated.predator_track_id),
        updated.predator_track_code,
        updated.predator_class,
        str(updated.nearest_livestock_id),
        updated.nearest_livestock_code,
        updated.distance_meters,
        PredatorThreatLevel.CRITICAL_INCURSION.value,
        updated.headline,
        True,
        "strobe",
        updated.timestamp,
    )
    mock_cur = MagicMock()
    mock_cur.fetchall.return_value = [fake_row]
    mock_cur.__enter__.return_value = mock_cur
    mock_cur.__exit__.return_value = None
    mock_conn = MagicMock()
    mock_conn.cursor.return_value = mock_cur
    mock_conn.__enter__.return_value = mock_conn
    mock_conn.__exit__.return_value = None

    reloaded = PredatorThreatService(enable_db=True)
    with patch("src.tracking.predator_service.psycopg.connect", return_value=mock_conn):
        assert reloaded.load_from_database() == 1
        assert reloaded.persist_threat(updated) is True

    restored = reloaded._deterrent_by_predator.get(predator_id)
    assert restored is not None
    assert restored.threat_id == threat_id
    assert restored.deterrent_type == "strobe"


@pytest.mark.asyncio
async def test_vlm_inspector_persists_metadata_across_restart(tmp_path: Path, monkeypatch):
    monkeypatch.setattr("src.ingestion.vlm_inspector.settings.DEEPSEEK_API_KEY", None)
    cam_id = uuid4()
    track_id = uuid4()

    insp1 = VlmForensicInspector(storage_root=str(tmp_path))
    rec = insp1.record_snapshot(
        sensor_id=cam_id,
        camera_name="North Gate Cam",
        entity_class="cow",
        confidence=0.91,
        bounding_boxes=[
            BoundingBoxOverlay(
                label="cow", confidence=0.91, ymin=0.2, xmin=0.3, ymax=0.7, xmax=0.6
            )
        ],
        track_id=track_id,
    )
    await insp1.analyze_snapshot(rec.snapshot_id)

    # Fresh instance simulating server restart reloads metadata & track link
    insp2 = VlmForensicInspector(storage_root=str(tmp_path))
    loaded = insp2.get_snapshot(rec.snapshot_id)
    assert loaded is not None
    assert loaded.vlm_analyzed is True
    assert loaded.track_id == track_id
    assert insp2.get_track_snapshot(track_id).snapshot_id == rec.snapshot_id
    page, total = insp2.get_camera_snapshots_page(cam_id, limit=5, offset=0)
    assert total == 1
    assert page[0].snapshot_id == rec.snapshot_id
