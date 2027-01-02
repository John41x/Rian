"""Trail list, and loading a trail's data as a stream."""

from __future__ import annotations

import json
from dataclasses import asdict

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from .ingest import SOURCES, conditions, ingest
from .trails import TRAILS, Trail

router = APIRouter()


@router.get("/api/trails")
def trails() -> list[dict]:
    sources = [{"key": source.KEY, "label": source.LABEL} for source, _ in SOURCES]
    return [asdict(trail) | {"sources": sources} for trail in TRAILS.values()]


def _known(slug: str) -> Trail:
    trail = TRAILS.get(slug)
    if trail is None:
        raise HTTPException(status_code=404, detail="Unknown trail")
    return trail


@router.get("/api/trails/{slug}/conditions")
async def current_conditions(slug: str) -> dict:
    """Weather, wildfires and daylight, from the cache while it is fresh."""
    return {key: asdict(result) for key, result in (await conditions(_known(slug))).items()}


@router.get("/api/trails/{slug}/load")
def load(slug: str) -> StreamingResponse:
    trail = _known(slug)

    async def events():
        async for result in ingest(trail):
            yield f"event: source\ndata: {json.dumps(asdict(result))}\n\n"
        yield "event: done\ndata: {}\n\n"

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache"})
