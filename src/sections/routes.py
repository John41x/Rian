"""The sections of one trail, and the offline pack. Public, like the trail map."""

import asyncio
import gzip

from fastapi import APIRouter, HTTPException, Request, Response

from src.auth.routes import Session
from src.incidents.routes import KnownTrail
from src.sections.pack import build_pack
from src.sections.store import list_sections

router = APIRouter(prefix="/api/v1/trails/{slug}", tags=["sections"])
NOT_READY = "This trail's map isn't ready yet"


@router.get("/sections")
async def sections(trail: KnownTrail, session: Session) -> dict:
    return await list_sections(session, trail.slug)


@router.get("/pack")
async def pack(trail: KnownTrail, session: Session, request: Request) -> Response:
    found = await list_sections(session, trail.slug)
    if not found["features"]:  # a phone must not save a map with no trails on it
        raise HTTPException(503, NOT_READY)
    try:
        # Contouring takes a moment, so it runs beside other requests.
        version, body = await asyncio.to_thread(build_pack, trail, found)
    except FileNotFoundError:
        raise HTTPException(503, NOT_READY) from None
    headers = {"ETag": f'"{version}"', "Cache-Control": "no-cache", "Vary": "Accept-Encoding"}
    if headers["ETag"] in request.headers.get("if-none-match", ""):
        return Response(status_code=304, headers=headers)
    if "gzip" in request.headers.get("accept-encoding", ""):
        headers["Content-Encoding"] = "gzip"
    else:
        body = gzip.decompress(body)
    return Response(body, media_type="application/json", headers=headers)
