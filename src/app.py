"""The web app: trail map, sections, searches, sign-in, incident log and health check.

    python -m uvicorn src.app:app --port 8140
"""

from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from src.auth.routes import router as auth_router
from src.chances.routes import router as search_router
from src.config import settings
from src.incidents.routes import router as incident_router
from src.rescuers.routes import router as rescuer_router
from src.sections.routes import router as section_router
from src.sources.routes import router as trail_router

app = FastAPI(title="Rian")
# Needed when the page is hosted somewhere else than this API.
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origin_list,
                   allow_methods=["*"], allow_headers=["*"])
app.include_router(trail_router)
app.include_router(auth_router)
app.include_router(incident_router)
app.include_router(section_router)
app.include_router(search_router)
app.include_router(rescuer_router)


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


# The built page (cd web && npm run build). The API runs without it.
# Last, so it only answers paths no route above has taken.
PAGE = Path(__file__).parent.parent / "web" / "dist"
if PAGE.is_dir():
    app.mount("/", StaticFiles(directory=PAGE, html=True))
