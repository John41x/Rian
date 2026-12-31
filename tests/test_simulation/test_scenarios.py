"""Scenario runner smoke tests (skipped when Postgres is unavailable)."""

from __future__ import annotations

import psycopg
import pytest

from src.common.config import settings
from tools.synthetic_gis import seed_all


def _db_available() -> bool:
    try:
        with psycopg.connect(settings.sync_database_url, connect_timeout=2) as conn:
            conn.execute("SELECT 1")
        return True
    except Exception:
        return False


@pytest.fixture(scope="module")
def seeded_db():
    if not _db_available():
        pytest.skip("PostgreSQL not available")
    return seed_all()


def test_vehicle_intrusion(seeded_db):
    from tools.scenarios.vehicle_intrusion import run

    result = run(emit_smtp=False)
    assert result["tactical_margin_seconds"] >= 180.0


def test_pedestrian_hike(seeded_db):
    from tools.scenarios.pedestrian_hike import run

    result = run(emit_smtp=False)
    assert result["anisotropy_error_pct"] <= 10.0


def test_multi_target_gating(seeded_db):
    from tools.scenarios.multi_target_gating import run

    result = run(emit_smtp=False)
    assert result["active_tracks"] == 2
    assert result["kinematic_gate_rejected"]
