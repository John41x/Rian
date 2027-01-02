# Rian

A search map for lost hikers. A search team gets one shared map that shows which trail to
check next. The first map is Cathedral Rock in Sedona.

**For practice searches only.**

## What works today

- A web page that loads live data for Cathedral Rock: trails (official and informal), places
  people have been off trail, weather, daylight, creek flow, wildfires and photos.
- Sign-in with three roles (admin, leader, rescuer) and admin user management, as an API.
  The page doesn't use sign-in yet.
- Building blocks for later tickets: walking time over terrain, and reading photos from a
  camera's email.

## Run it

Needs Python 3.12.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
python -m uvicorn src.app:app --port 8140
```

Open <http://localhost:8140>. The page needs no database. Data is cached in `data/`.

### With the database

Sign-in needs PostGIS.

```bash
cp .env.example .env          # skip if you already have one
docker compose up -d db
python -m src.setup_db        # tables and the first admin; safe to run again
python -m uvicorn src.app:app --port 8140
```

The API is described at <http://localhost:8140/docs>. `docker compose up --build` runs both
in containers.

## Test it

```bash
ruff check src tests
pytest
```

Tests that need the database are skipped when none is reachable. In CI they fail instead.

## Layout

| Path | What is in it |
| --- | --- |
| `src/app.py` | The one web app |
| `src/sources/` | One small module per data source |
| `src/web/` | The map page |
| `src/auth/` | Users, tokens and roles |
| `src/terrain/` | Walking time |
| `src/photos/` | Photos out of camera emails |
| `tests/` | Mirrors `src/` |

## Hosting the page

AWS Amplify hosts the page as a static site; the API isn't hosted yet. Settings are in
`amplify.jsonc`. `RIAN_API_URL` is the API the hosted page calls, read at build time, and
that API must list the page's address in `CORS_ORIGINS`.

```bash
RIAN_API_URL=http://localhost:8140 node scripts/build-web.mjs   # builds into dist/
```

## More

- [docs/SPEC.md](docs/SPEC.md): what we are building
- [docs/TICKETS.md](docs/TICKETS.md): the plan and where it stands
- [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md): where the data comes from

This repository used to be a ranch monitoring app. It is kept at the git tag
`ranch-prototype`.
