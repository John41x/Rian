"""Local web app that shows a trail's data on a map.

    python -m uvicorn src.sources.server:app --port 8140
"""

from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .ingest import SOURCES, ingest
from .trails import TRAILS

STATIC = Path(__file__).parent / "static"

app = FastAPI(title="Trail data")
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
def page() -> FileResponse:
    return FileResponse(STATIC / "index.html")


@app.get("/api/trails")
def trails() -> list[dict]:
    sources = [{"key": source.KEY, "label": source.LABEL} for source, _ in SOURCES]
    return [asdict(trail) | {"sources": sources} for trail in TRAILS.values()]


@app.get("/api/trails/{slug}/load")
def load(slug: str) -> StreamingResponse:
    trail = TRAILS.get(slug)
    if trail is None:
        raise HTTPException(status_code=404, detail="Unknown trail")

    async def events():
        async for result in ingest(trail):
            yield f"event: source\ndata: {json.dumps(asdict(result))}\n\n"
        yield "event: done\ndata: {}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache"})


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8140)
