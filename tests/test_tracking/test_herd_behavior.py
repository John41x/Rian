import math

import pytest

from src.common.schemas import EntityClass
from src.tracking.herd_behavior import (
    GRAZING,
    RESTING,
    STAMPEDE_FLIGHT,
    TRANSIT,
    classify_behavior_state,
    compute_herd_clusters,
)


class TestClassifyBehaviorState:
    def test_boundaries(self):
        assert classify_behavior_state(0.0) == RESTING
        assert classify_behavior_state(0.25) == GRAZING
        assert classify_behavior_state(1.2) == GRAZING
        assert classify_behavior_state(1.21) == TRANSIT
        assert classify_behavior_state(3.0) == TRANSIT
        assert classify_behavior_state(3.01) == STAMPEDE_FLIGHT


class TestHerdClusters:
    def test_two_nearby_cows_one_straggler(self):
        base_lon, base_lat = -105.0, 40.0
        offset_deg = 50.0 / 111320.0
        far_deg = 5000.0 / 111320.0

        tracks = [
            {
                "track_id": "cow-a",
                "track_code": "COW-A",
                "object_class": EntityClass.COW,
                "last_known_point": [base_lon, base_lat],
                "estimated_velocity_ms": 0.5,
            },
            {
                "track_id": "cow-b",
                "track_code": "COW-B",
                "object_class": EntityClass.COW,
                "last_known_point": [base_lon + offset_deg, base_lat],
                "estimated_velocity_ms": 0.6,
            },
            {
                "track_id": "cow-c",
                "track_code": "COW-C",
                "object_class": EntityClass.COW,
                "last_known_point": [base_lon + far_deg, base_lat],
                "estimated_velocity_ms": 0.4,
            },
        ]
        result = compute_herd_clusters(tracks, eps_meters=120.0, min_samples=2)
        assert len(result["herd_clusters"]) == 1
        cluster = result["herd_clusters"][0]
        assert cluster["headcount"] == 2
        assert cluster["geometry"]["type"] == "Polygon"
        assert set(cluster["track_ids"]) == {"cow-a", "cow-b"}

        assert len(result["stragglers"]) == 1
        straggler = result["stragglers"][0]
        assert straggler["track_id"] == "cow-c"
        assert straggler["distance_to_herd_m"] is not None
        assert straggler["distance_to_herd_m"] > 1000

    def test_empty_input(self):
        result = compute_herd_clusters([])
        assert result["herd_clusters"] == []
        assert result["stragglers"] == []
