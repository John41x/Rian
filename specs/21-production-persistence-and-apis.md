# Spec 21: Production Persistence, Telemetry Wiring & Live Domain Control

## 1. Module Overview & Purpose
Closes all proof-of-concept gaps between in-memory simulation paths and durable PostgreSQL persistence, ensuring every camera probe, alert dispatch, zone edit, gate latch toggle, and domain profile switch works end-to-end in production.

---

## 2. Core Production Requirements

### 2.1 `TwilioAlerter.send_alert` & Directive Notification Persistence
- Add `async def send_alert(self, directive: TacticalDirective, channel: str = "sms") -> AlertResult` to `TwilioAlerter` (`src/dispatch/alerter.py`).
- In `RianEngine.handle_detection_event` and `handle_worker_track_update`, after `send_alert` succeeds (`alert_res.dispatched`), update `tactical_directives SET notification_dispatched = TRUE WHERE id = :id`.

### 2.2 Durable Event, Heartbeat & Snapshot Persistence on Probes and Injections
- In `src/ingestion/repository.py`:
  - Add `update_sensor_heartbeat(session: AsyncSession, sensor_id: UUID, battery_level: Optional[int] = None)` updating `last_heartbeat = NOW()` on `sensor_nodes`.
  - Call `update_sensor_heartbeat` inside `insert_detection_events`.
- In `POST /api/v1/cameras/{camera_id}/test-probe` (`src/web/camera_routes.py`) and `POST /api/v1/sim/inject` (`src/web/app.py`):
  - Persist detection rows into `detection_events` via `insert_detection_events`.
  - Record a forensic snapshot in `VlmForensicInspector.record_snapshot` using `event_id` as `snapshot_id`, and link it to the resulting track via `link_track_snapshot`.
- Add `POST /api/v1/cameras/{camera_id}/deterrent` in `src/web/camera_routes.py`:
  - Activates acoustic siren / strobe on the camera, records an audit event, and broadcasts `{"type": "camera_deterrent", "camera_id": ..., "node_name": ..., "deterrent_type": ...}` over SSE.

### 2.3 Runtime Domain Profile Switching & Chokepoint Latch APIs
- In `src/web/zone_routes.py`:
  - Add `POST /api/v1/domain-profile`: accepts `{"profile_type": "ranch_livestock" | "industrial_terminal" | "critical_infrastructure"}`, updates `settings.OPERATION_PROFILE`, resets `ZoneManager`, and broadcasts SSE update. `GET /api/v1/domain-profile` already exists and must keep working.
  - Ensure `DELETE /api/v1/zones/{zone_id}` also executes `DELETE FROM spatial_zones WHERE zone_code = :id OR id::text = :id`.
  - Call `ZoneManager.seed_database_if_empty()` during application startup so default pastures exist in PostgreSQL, not only in memory.
- In `src/web/app.py` (or `src/web/zone_routes.py`):
  - Add `PATCH /api/v1/chokepoints/{chokepoint_id}/latch`: sets `is_accessible_to_response` in `strategic_chokepoints` and broadcasts an SSE update. `true` means Latched / closed to livestock and accessible to a response vehicle. `false` means Unlatched / open.
  - Add `POST /api/v1/chokepoints`: creates a new gate, cattle guard, or water trough at `(lon, lat)`.

### 2.4 Engine Telemetry, CoT Broadcast & Herd State in COP
- In `src/engine.py`:
  - Record hot-path latency in `get_sla_service().record_latency("hotpath_end_to_end", ...)` and `record_latency("yolo_reid_inference", ...)` on every processed event.
  - Emit Cursor-on-Target XML via `CotBroadcaster(mock_mode=True)` when tracks or directives update.
- In `src/web/app.py`:
  - Enrich each track in `_fetch_tracks` with `behavior_state` and `is_straggler`.
  - Add `herd_clusters: List[Dict[str, Any]] = []` to `CopState`.

---

## 3. Acceptance Criteria
- [ ] `TwilioAlerter.send_alert` dispatches SMS and marks `notification_dispatched = TRUE`.
- [ ] `POST /api/v1/cameras/{id}/test-probe` and `POST /api/v1/sim/inject` persist rows to `detection_events` so `GET /api/v1/cameras/{id}/events` immediately returns the new event and snapshot.
- [ ] `POST /api/v1/domain-profile` switches active profile at runtime without server restart.
- [ ] `PATCH /api/v1/chokepoints/{id}/latch` persists gate state in PostgreSQL and the value survives a process restart.
- [ ] Startup calls `seed_database_if_empty()` once; a second startup does not duplicate default zones.
- [ ] 100% test pass rate in `tests/test_web/test_production_workflows.py`.
