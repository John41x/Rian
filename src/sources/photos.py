"""Located, licensed photos from Wikimedia Commons."""

from __future__ import annotations

import html
import re

from .base import SourceResult, get, plural
from .trails import Trail

KEY = "photos"
LABEL = "Photos"
ATTRIBUTION = "Wikimedia Commons; each photo keeps its own credit and licence"
API = "https://commons.wikimedia.org/w/api.php"
RADIUS_METRES = 1500
MAX_FILES = 50  # the most imageinfo accepts in one request


def _plain(markup: str) -> str:
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", markup)).split())


def parse(search: dict, info: dict) -> list[dict]:
    """Join locations to image details, nearest first, keeping only licensed files."""
    pages = {p["title"]: p for p in info["query"]["pages"].values()}
    photos = []
    for hit in search["query"]["geosearch"]:
        details = (pages.get(hit["title"], {}).get("imageinfo") or [{}])[0]
        meta = details.get("extmetadata", {})
        licence = meta.get("LicenseShortName", {}).get("value")
        if not licence or not details.get("thumburl"):
            continue
        photos.append({
            "title": hit["title"].removeprefix("File:").rsplit(".", 1)[0],
            "thumb": details["thumburl"],
            "author": _plain(meta.get("Artist", {}).get("value", "")) or "Unknown author",
            "licence": licence,
            "page": details.get("descriptionurl"),
            "lat": hit["lat"],
            "lon": hit["lon"],
        })
    return photos


async def fetch(client, trail: Trail) -> SourceResult:
    search = (await get(client, API, params={
        "action": "query", "format": "json", "list": "geosearch", "gsnamespace": 6,
        "gscoord": f"{trail.lat}|{trail.lon}", "gsradius": RADIUS_METRES, "gslimit": MAX_FILES,
    })).json()
    titles = [hit["title"] for hit in search["query"]["geosearch"]]
    photos = []
    if titles:
        info = (await get(client, API, params={
            "action": "query", "format": "json", "prop": "imageinfo",
            "titles": "|".join(titles), "iiprop": "url|extmetadata", "iiurlwidth": 330,
        })).json()
        photos = parse(search, info)
    return SourceResult(
        KEY, LABEL, "ok" if photos else "empty", f"{plural(len(photos), 'nearby photo')}",
        photos, ATTRIBUTION,
        f"https://commons.wikimedia.org/wiki/Special:Nearby#/coord/{trail.lat},{trail.lon}",
    )
