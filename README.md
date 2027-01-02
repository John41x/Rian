# Rian

A search map for lost hikers. A search team gets one shared map that shows which trail to
check next. The first map is Cathedral Rock in Sedona.

**For practice searches only.**

## What works today

- A website for someone at a desk (React and TypeScript) with live data for Cathedral Rock:
  trails (official and informal), places people have been off trail, weather, daylight, creek
  flow, wildfires and photos.
- Sign-in with three roles (admin, leader, rescuer). Admin user management is API only.
- Trails cut into sections of at most 500 m, stored in PostGIS. Click any stretch of trail to see
  its name, length, climb and whether it is on the official map (needs the database, below).
- An incident log: a signed-in person records what was reported, where and when. Everyone
  signed in sees it on the map and in a list, refreshed every 15 seconds. A user who has
  logged incidents can't be deleted.
- Building blocks for later tickets: walking time over terrain, and reading photos from a
  camera's email.

## Run it

Needs Python 3.12 and Node 22 or newer.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
(cd web && npm ci && npm run build)
python -m uvicorn src.app:app --port 8140
```

Open <http://localhost:8140>. The map needs no database; sign-in, the incident log and sections do (below).
Data is cached in `data/`.

While working on the page, keep the API running on 8140 and start Vite beside it. It reloads on
save and passes `/api` and `/health` through to the API.

```bash
cd web && npm run dev
```

### With the database

Sign-in, the incident log and sections need PostGIS. Run `python -m src.setup_db` again after updating, to
add new tables.

```bash
cp .env.example .env          # skip if you already have one
docker compose up -d db
python -m src.setup_db        # tables and the first admin; safe to run again
python -m uvicorn src.app:app --port 8140
```

To cut a trail into sections, load its data first, then build. Run it again after the trail
data changes; sections that are gone are kept, marked inactive.

```bash
python -m src.sources.ingest cathedral-rock
python -m src.sections.build cathedral-rock
```

The API is described at <http://localhost:8140/docs>. `docker compose up --build` runs both
in containers.

## Test it

```bash
ruff check src tests
pytest
(cd web && npm run typecheck)
```

Tests that need the database are skipped when none is reachable. In CI they fail instead.

## Layout

| Path | What is in it |
| --- | --- |
| `src/app.py` | The one web app |
| `src/sources/` | One small module per data source |
| `web/` | The map page (Vite, React, TypeScript) |
| `src/auth/` | Users, tokens and roles |
| `src/incidents/` | The incident log |
| `src/sections/` | Trails cut into searchable sections |
| `src/terrain/` | Walking time |
| `src/photos/` | Photos out of camera emails |
| `tests/` | Mirrors `src/` |

## Hosting the page

AWS Amplify hosts the page as a static site; the API isn't hosted yet. Settings are in
`amplify.jsonc`. `VITE_API_URL` is the API the hosted page calls, read at build time, and that
API must list the page's address in `CORS_ORIGINS`. Left unset, the page calls the address it
was served from, which is right only when FastAPI serves it.

```bash
cd web && VITE_API_URL=https://api.example.com npm run build   # builds into web/dist
```

## More

- [docs/SPEC.md](docs/SPEC.md): what we are building
- [docs/TICKETS.md](docs/TICKETS.md): the plan and where it stands
- [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md): where the data comes from

This repository used to be a ranch monitoring app. It is kept at the git tag
`ranch-prototype`.
