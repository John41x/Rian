# Rian

Rian is a local prototype for perimeter-security and ranch monitoring. It turns camera snapshot alerts (via outbound SMTP or HTTP webhook) into object detections, spatiotemporal entity tracks, terrain-aware reachability polygons, and road-network interception routes displayed on a live Leaflet map.

## Architecture

```text
Edge camera email (SMTP) or webhook
  -> aiosmtpd / FastAPI webhook queue (fail-closed auth)
  -> YOLO11n detection (mock fallback when weights are unavailable)
  -> Spatiotemporal gating + Eikonal cost-distance track association (PostGIS)
  -> Anisotropic reachability isochrones (von Mises heading weights + rasterio DEM sampling)
  -> Chokepoint interception routing (pgRouting pgr_dijkstra / NetworkX fallback)
  -> Alert dispatch + FastAPI SSE stream -> Leaflet web UI (public/index.html)
```

Key modules:

- `src/ingestion/` — `aiosmtpd` listener (`smtp_server.py`), HTTP parse webhook (`webhook_server.py`), MIME extraction, async queue, YOLO11n inference (`inference.py`), and disk-indexed snapshot analysis (`vlm_inspector.py`).
- `src/spatial/` — Tobler/bovine slope friction math (`raster.py`), windowed DEM sampling (`service.py`), HMM road snapping (`map_match.py`), `pgr_dijkstra` / NetworkX routing (`routing.py`), zone/geofence management (`zones.py`), and roll-call reporting (`rollcall_service.py`).
- `src/tracking/` — max-velocity reachability gating (`gating.py`), single-pass cost-distance association (`association.py`), 4-neighbor Dijkstra isochrone solver (`isochrone.py`), periodic track worker (`state_worker.py`), herd clustering (`herd_behavior.py`), and Postgres-backed predator proximity checks (`predator_service.py`).
- `src/dispatch/` — chokepoint margin solver (`interception.py`), Cursor-on-Target XML emitter (`cot_emitter.py`), Twilio alerter (`alerter.py`), LLM copilot (`llm_copilot.py`), and entity-name output guards (`guards.py`).
- `src/web/` — FastAPI app (`app.py`), JWT RBAC and 120s scoped stream/media tokens (`auth_routes.py`), paginated camera event and snapshot endpoints, zone/predator/roll-call/SLA endpoints, serving `public/index.html`.
- `src/common/` — settings with production secret guards (`config.py`), JWT/RBAC auth (`auth.py`), retry/backoff helper for outbound `httpx` calls (`http_retry.py`), database engine, schemas, and `init_db.sql`.
- `tools/` — synthetic GIS/DEM/network seeder (`synthetic_gis.py`), mock camera emitter, micro-benchmarks, and scenario scripts.

## Scope & Simulation Boundaries

This is a single-node prototype built for local testing and evaluation, not a live deployed security product.

What is real:
- PostGIS schema and GiST indexes, `pgRouting` `pgr_dijkstra` shortest-path queries (with NetworkX fallback).
- 4-neighbor Dijkstra travel-time solver with von Mises directional weights, Tobler/bovine slope impedance curves, windowed `rasterio` DEM sampling, and `rasterio.features.shapes` polygonization.
- HMM-style road snapping (Gaussian emission distance + exponential network-vs-Euclidean transition likelihood).
- `aiosmtpd` SMTP and HTTP webhook ingestion, YOLO11n inference (`yolo11n.pt` auto-downloads via Ultralytics if absent and stays gitignored).
- Fail-closed JWT RBAC across operational/mutating routes, 120-second scoped query tokens for SSE streams (authenticated Blob fetches for snapshot images), and `hmac.compare_digest` checks for SMTP/webhook auth.
- Offset/limit pagination with deterministic `(timestamp DESC, id DESC)` ordering on camera event and snapshot APIs.
- Bounded exponential-backoff retries with jitter and `Retry-After` handling on outbound LLM/VLM `httpx` calls, degrading to deterministic rule-based templates on exhaustion.
- Best-effort Postgres persistence for predator threats and disk-indexed metadata persistence for snapshot inspections.

What is simulated or local-only:
- Road network, camera nodes, chokepoints, and DEM GeoTIFF are synthetically generated (`tools/synthetic_gis.py`).
- `TwilioAlerter` defaults to mock mode (`TWILIO_ACCOUNT_SID=mock_sid`); `CotBroadcaster` defaults to `COT_MOCK_MODE=true`.
- Camera deterrent endpoints record state and emit SSE events rather than driving physical hardware.
- LLM/VLM endpoints fall back to deterministic local rules when API keys are unset or retries are exhausted.

## Quick Start (Docker Compose)

```bash
cp .env.example .env
docker compose up --build -d
docker compose exec app python -m src.main init-db
```

Open `http://localhost:8000/cop` and sign in with `FIRST_SUPERUSER` / `FIRST_SUPERUSER_PASSWORD` from `.env`.

## Dashboard Hosting (AWS Amplify)

The dashboard is hosted as a static site on Amplify; the FastAPI service is not hosted yet. Settings live in `amplify.jsonc`.

- Pushes to `amplify-hosting` deploy to the preview environment.
- Production is manual: `aws amplifygen3 deploy --env production`.
- `RIAN_API_URL` sets the backend the dashboard calls and is read at build time (default `http://localhost:8000`). Set it with `aws amplifygen3 var set RIAN_API_URL <url> --env preview`, then redeploy.
- The backend must list the dashboard's origin in `CORS_ORIGINS`.

To build it locally: `RIAN_API_URL=http://localhost:8000 node scripts/build-web.mjs` (output in `dist/`).

## Local Development (Without App Container)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env

docker compose up -d db
python -m src.main init-db
python -m src.main run --port 8000
```

Key environment variables (see `.env.example`; never commit `.env`):
- `ENVIRONMENT` (`development` | `production`) — production rejects default or `< 32`-byte `JWT_SECRET_KEY` and default `FIRST_SUPERUSER_PASSWORD`.
- `POSTGRES_HOST`, `POSTGRES_PORT` (default `5434`), `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`.
- `SMTP_AUTH_USERNAME`, `SMTP_AUTH_PASSWORD`, `SMTP_ALLOW_ANONYMOUS_DEV`.
- `WEBHOOK_SECRET` (validated via `X-Webhook-Secret`; required in production).
- `COT_MOCK_MODE` (default `true`; set `false` for live UDP CoT emission).
- `CORS_ORIGINS` (comma-separated allowed origins).
- `DEEPSEEK_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` (optional).
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`, `DISPATCH_PHONE_NUMBERS` (optional).

## Testing & Linting

```bash
ruff check src tests tools
pytest tests/ --ignore=tests/test_web/test_selenium_responsive.py -q
```

Database-backed integration tests skip cleanly when PostGIS is offline; `.github/workflows/ci.yml` runs `ruff` and `pytest` against a `kartoza/postgis:16-3.4` service container on pushes to `main` and pull requests.
