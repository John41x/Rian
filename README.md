# Rian

Rian is a local prototype for perimeter-security and ranch monitoring. It turns camera snapshot alerts (via outbound SMTP or HTTP webhook) into object detections, spatiotemporal entity tracks, terrain-aware reachability polygons, and road-network interception routes displayed on a live Leaflet map.

## Architecture

```text
Edge camera email (SMTP) or webhook
  -> aiosmtpd / FastAPI webhook queue (fail-closed auth)
  -> YOLO11n detection (with mock fallback when weights are unavailable)
  -> Spatiotemporal gating + Eikonal cost-distance track association (PostGIS)
  -> Anisotropic reachability isochrones (von Mises heading weights + rasterio)
  -> Chokepoint interception routing (pgRouting pgr_dijkstra / NetworkX fallback)
  -> Alert dispatch + FastAPI SSE stream -> Leaflet web UI (public/index.html)
```

Key modules:

- `src/ingestion/` — `aiosmtpd` listener (`smtp_server.py`), HTTP parse webhook (`webhook_server.py`), MIME extraction, async queue, YOLO11n inference (`inference.py`), and snapshot analysis (`vlm_inspector.py`).
- `src/spatial/` — Tobler/bovine slope friction math (`raster.py`), HMM road snapping (`map_match.py`), `pgr_dijkstra` / NetworkX routing (`routing.py`), zone/geofence management (`zones.py`), and roll-call reporting (`rollcall_service.py`).
- `src/tracking/` — max-velocity reachability gating (`gating.py`), cost-distance track association (`association.py`), 4-neighbor Dijkstra isochrone solver (`isochrone.py`), periodic track worker (`state_worker.py`), herd clustering (`herd_behavior.py`), and predator proximity checks (`predator_service.py`).
- `src/dispatch/` — chokepoint margin solver (`interception.py`), Cursor-on-Target XML emitter (`cot_emitter.py`), Twilio alerter (`alerter.py`), LLM copilot (`llm_copilot.py`), and entity-name output guards (`guards.py`).
- `src/web/` — FastAPI app (`app.py`), JWT RBAC and short-lived scoped stream/media tokens (`auth_routes.py`), camera/zone/snapshot/predator/roll-call/SLA endpoints, serving `public/index.html`.
- `tools/` — synthetic GIS/network seeder (`synthetic_gis.py`), mock camera emitter, micro-benchmarks, and scenario scripts.

## Scope & Simulation Boundaries

This is a single-node local prototype, not a live deployed security product.

What is real:
- PostGIS schema and GiST indexes, `pgRouting` `pgr_dijkstra` shortest-path queries (with NetworkX fallback).
- 4-neighbor Dijkstra travel-time solver with von Mises directional weights, Tobler and bovine slope impedance curves, and `rasterio.features.shapes` polygonization.
- HMM-style road snapping (Gaussian emission distance + exponential network-vs-Euclidean transition likelihood).
- `aiosmtpd` SMTP and HTTP webhook ingestion, YOLO11n inference (`yolo11n.pt` auto-downloads via Ultralytics if absent and stays gitignored).
- Fail-closed JWT RBAC across all operational/mutating API routes, 120-second scoped query tokens for SSE streams and snapshot media, and `hmac.compare_digest` checks for SMTP/webhook auth.

What is simulated or local-only:
- Road network, camera nodes, chokepoints, and DEM are synthetically generated (`tools/synthetic_gis.py`); `SpatialService.get_friction_surface_window` currently builds a synthetic slope window rather than reading a tiled DEM from disk.
- `TwilioAlerter` defaults to mock mode (`TWILIO_ACCOUNT_SID=mock_sid`), and `CotBroadcaster` currently runs with `mock_mode=True`.
- Camera deterrent endpoints log in memory and emit SSE events rather than driving physical hardware.
- `PredatorThreatService` and `VlmForensicInspector` hold runtime state in memory (reset on restart).
- LLM/VLM calls fall back to deterministic rule-based templates when API keys are absent or outbound requests fail.
- Docker Compose currently manages PostGIS only; the FastAPI app runs locally via Python.

## Local Setup

1. Install Python 3.12 dependencies:
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   ```

2. Configure environment variables (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
   Important variables:
   - `ENVIRONMENT` (`development` | `production`) — production rejects default or short (`< 32` byte) `JWT_SECRET_KEY` and default `FIRST_SUPERUSER_PASSWORD`.
   - `POSTGRES_HOST`, `POSTGRES_PORT` (default `5434`), `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`.
   - `SMTP_AUTH_USERNAME`, `SMTP_AUTH_PASSWORD`, `SMTP_ALLOW_ANONYMOUS_DEV` (fails closed unless credentials match or anonymous dev is explicitly enabled outside production).
   - `WEBHOOK_SECRET` — validated via `X-Webhook-Secret` header when set (required in production).
   - `CORS_ORIGINS` — comma-separated allowed origins (defaults to `http://localhost:8000,http://127.0.0.1:8000`).
   - `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` (optional; falls back to local templates if unset).
   - `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `DISPATCH_PHONE_NUMBERS` (optional; defaults to mock mode).

3. Start PostGIS, initialize synthetic GIS data, and run the app:
   ```bash
   docker compose up -d db
   python -m src.main init-db
   python -m src.main run --port 8000
   ```
   Open `http://localhost:8000/cop` and sign in with `FIRST_SUPERUSER` / `FIRST_SUPERUSER_PASSWORD`.

## Testing & Linting

```bash
# Run unit tests (Selenium layout test ignored unless selenium is installed)
pytest tests/ --ignore=tests/test_web/test_selenium_responsive.py -q

# Lint for undefined names, unused imports, and syntax errors
ruff check
```

Database-backed integration tests skip cleanly when PostGIS is not running on `POSTGRES_PORT` (a few FastAPI tests that hit unmocked DB paths require PostGIS running).
