"""Track association tests (spatiotemporal gating + cost-distance scoring)."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import numpy as np
import psycopg
import pytest

from src.common.config import settings
from src.common.schemas import EntityClass, TrackStatus
from src.tracking.association import (
    ActiveTrackRow,
    DetectionAssociationInput,
    TrackAssociator,
    class_association_probability,
    compute_association_score,
    spatial_association_probability,
)
from src.tracking.constants import SIMILAR_CLASS_PROB, TAU_ASSOCIATE
from src.tracking.isochrone import build_local_friction_window


def test_class_probability_matrix():
    assert class_association_probability(EntityClass.CAR, EntityClass.CAR) == 1.0
    assert class_association_probability(EntityClass.CAR, EntityClass.TRUCK) == SIMILAR_CLASS_PROB
    assert class_association_probability(EntityClass.TRUCK, EntityClass.CAR) == SIMILAR_CLASS_PROB
    assert class_association_probability(EntityClass.COW, EntityClass.CAR) == 0.0
    assert class_association_probability(EntityClass.PERSON, EntityClass.COW) == 0.0


def test_spatial_association_probability_bounds():
    assert spatial_association_probability(100.0, 100.0) == 1.0
    # Faster than grid estimate still inside kinematic gate clamps to 1.0
    assert spatial_association_probability(60.0, 120.0) == 1.0
    # Late arrival decays exponentially with sigma_t = 120s
    assert spatial_association_probability(240.0, 120.0, sigma_t=120.0) == pytest.approx(
        math.exp(-1.0)
    )
    assert spatial_association_probability(0.0, 10.0) == 0.0
    assert spatial_association_probability(10.0, float("inf")) == 0.0
    assert spatial_association_probability(10.0, -1.0) == 0.0


def test_scores_plausible_corridor_detection():
    side = 51
    friction = build_local_friction_window(side, EntityClass.PERSON, slope_deg=0.0)
    center_lon, center_lat = -119.82, 36.745
    t0 = datetime(2026, 10, 10, 12, 0, 0, tzinfo=timezone.utc)

    track = ActiveTrackRow(
        track_id=uuid4(),
        track_code="TRK-LOCAL",
        object_class=EntityClass.PERSON,
        last_detected_at=t0,
        last_lon=center_lon,
        last_lat=center_lat,
        estimated_heading_deg=90.0,
        estimated_velocity_ms=1.0,
        confidence_score=1.0,
    )
    m_per_deg_lon = 111_320.0 * math.cos(math.radians(center_lat))
    east_m = 400.0
    det_lon = center_lon + east_m / m_per_deg_lon
    detection = DetectionAssociationInput(
        detection_lon=det_lon,
        detection_lat=center_lat,
        detection_time=t0 + timedelta(minutes=8),
        object_class=EntityClass.PERSON,
        confidence=0.9,
    )
    score, gated = compute_association_score(
        detection, track, friction, center_lon, center_lat
    )
    assert gated
    assert TAU_ASSOCIATE <= score <= 1.0


def test_association_score_is_deterministic_without_reid():
    t0 = datetime(2026, 10, 10, 20, 0, tzinfo=timezone.utc)
    t1 = datetime(2026, 10, 10, 20, 2, tzinfo=timezone.utc)
    friction = np.ones((61, 61), dtype=np.float64) * 0.1

    track = ActiveTrackRow(
        track_id=uuid4(),
        track_code="TRK-TRUCK",
        object_class=EntityClass.TRUCK,
        last_detected_at=t0,
        last_lon=-119.82,
        last_lat=36.74,
        estimated_heading_deg=0.0,
        estimated_velocity_ms=10.0,
        confidence_score=0.9,
    )
    det_a = DetectionAssociationInput(
        detection_lon=-119.818,
        detection_lat=36.742,
        detection_time=t1,
        object_class=EntityClass.TRUCK,
        confidence=0.95,
    )
    det_b = DetectionAssociationInput(
        detection_lon=-119.818,
        detection_lat=36.742,
        detection_time=t1,
        object_class=EntityClass.TRUCK,
        confidence=0.55,
    )

    score_a, gated_a = compute_association_score(det_a, track, friction, -119.819, 36.741)
    score_b, gated_b = compute_association_score(det_b, track, friction, -119.819, 36.741)
    assert gated_a and gated_b
    assert score_a == score_b
    assert 0.0 < score_a <= 1.0

    # Similar class (car vs truck) scales down by SIMILAR_CLASS_PROB
    det_car = DetectionAssociationInput(
        detection_lon=-119.818,
        detection_lat=36.742,
        detection_time=t1,
        object_class=EntityClass.CAR,
    )
    score_car, gated_car = compute_association_score(det_car, track, friction, -119.819, 36.741)
    assert gated_car
    assert score_car == pytest.approx(score_a * SIMILAR_CLASS_PROB)

    # Disjoint class passes gate check but scores zero
    det_cow = DetectionAssociationInput(
        detection_lon=-119.818,
        detection_lat=36.742,
        detection_time=t1,
        object_class=EntityClass.COW,
    )
    score_cow, gated_cow = compute_association_score(det_cow, track, friction, -119.819, 36.741)
    assert gated_cow
    assert score_cow == 0.0


def test_association_prefers_consistent_timing_over_stale_track():
    t0 = datetime(2026, 10, 10, 20, 0, tzinfo=timezone.utc)
    center_lon, center_lat = -119.82, 36.745
    friction = build_local_friction_window(51, EntityClass.PERSON, slope_deg=0.0)
    m_per_deg_lon = 111_320.0 * math.cos(math.radians(center_lat))
    det_lon = center_lon + 100.0 / m_per_deg_lon

    recent_track = ActiveTrackRow(
        track_id=uuid4(),
        track_code="TRK-RECENT",
        object_class=EntityClass.PERSON,
        last_detected_at=t0,
        last_lon=center_lon,
        last_lat=center_lat,
        estimated_heading_deg=90.0,
        estimated_velocity_ms=1.0,
        confidence_score=0.9,
    )
    old_track = ActiveTrackRow(
        track_id=uuid4(),
        track_code="TRK-OLD",
        object_class=EntityClass.PERSON,
        last_detected_at=t0 - timedelta(minutes=15),
        last_lon=center_lon,
        last_lat=center_lat,
        estimated_heading_deg=90.0,
        estimated_velocity_ms=1.0,
        confidence_score=0.9,
    )
    detection = DetectionAssociationInput(
        detection_lon=det_lon,
        detection_lat=center_lat,
        detection_time=t0 + timedelta(minutes=2),
        object_class=EntityClass.PERSON,
    )

    score_recent, gated_recent = compute_association_score(
        detection, recent_track, friction, center_lon, center_lat
    )
    score_old, gated_old = compute_association_score(
        detection, old_track, friction, center_lon, center_lat
    )
    assert gated_recent and gated_old
    assert score_recent > score_old


def test_association_rejects_unreachable_detection():
    t0 = datetime(2026, 10, 10, 20, 0, tzinfo=timezone.utc)
    friction = build_local_friction_window(51, EntityClass.PERSON, slope_deg=0.0)
    track = ActiveTrackRow(
        track_id=uuid4(),
        track_code="TRK-P1",
        object_class=EntityClass.PERSON,
        last_detected_at=t0,
        last_lon=-119.83,
        last_lat=36.755,
        estimated_heading_deg=90.0,
        estimated_velocity_ms=1.2,
        confidence_score=1.0,
    )
    far_det = DetectionAssociationInput(
        detection_lon=-119.79,
        detection_lat=36.755,
        detection_time=t0 + timedelta(seconds=30),
        object_class=EntityClass.PERSON,
    )
    score, gated = compute_association_score(far_det, track, friction, -119.81, 36.755)
    assert not gated
    assert score == 0.0


@pytest.mark.asyncio
async def test_associator_links_successive_detections(clean_test_tracks, t0, ranch_corridor_points):
    start, end = ranch_corridor_points
    side = 51
    friction = build_local_friction_window(side, EntityClass.PERSON, slope_deg=0.0)
    center = (
        (start[0] + end[0]) / 2.0,
        (start[1] + end[1]) / 2.0,
    )

    associator = TrackAssociator()
    first = DetectionAssociationInput(
        detection_lon=start[0],
        detection_lat=start[1],
        detection_time=t0,
        object_class=EntityClass.PERSON,
        confidence=0.95,
    )
    state1 = await associator.associate(
        first, friction_override=friction, friction_center=center
    )
    assert state1.track_code.startswith("TRK-")

    second = DetectionAssociationInput(
        detection_lon=end[0],
        detection_lat=end[1],
        detection_time=t0 + timedelta(minutes=12),
        object_class=EntityClass.PERSON,
        confidence=0.92,
    )
    state2 = await associator.associate(
        second, friction_override=friction, friction_center=center
    )
    assert state2.track_id == state1.track_id
    assert state2.status == TrackStatus.ACTIVE

    with psycopg.connect(settings.sync_database_url) as conn:
        count = conn.execute(
            """
            SELECT COUNT(*) FROM entity_tracks
            WHERE object_class = 'person' AND current_status = 'ACTIVE'
              AND id = %s
            """,
            (str(state1.track_id),),
        ).fetchone()[0]
    assert count == 1
