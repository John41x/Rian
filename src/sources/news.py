"""Rescue headlines from Google News about this trail and its region, shown only as links."""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta
from email.utils import parsedate_to_datetime

import httpx

from .base import SourceResult, get, now_utc, plural
from .trails import Trail

KEY = "news"
LABEL = "Rescue news"
ATTRIBUTION = "Google News"
URL = "https://news.google.com/rss/search"
NEARBY_MAX_AGE = timedelta(days=5 * 365)
REGION_MAX_AGE = timedelta(days=730)
MAX_ITEMS = 8
INCIDENT = re.compile(
    r"\b(rescue[ds]?|lost|missing|stranded|stuck|injured|fall|falls to|fell|dead|death|died|body|search)\b",
    re.IGNORECASE,
)


def nearby_query(trail: Trail) -> str:
    places = " OR ".join(f'"{name}"' for name in trail.landmarks)
    return f"({places}) {trail.region} (rescue OR rescued OR lost OR stranded OR injured)"


def region_query(trail: Trail) -> str:
    return f"{trail.region.lower()} hiker rescue"


def parse(xml: bytes, now: datetime, places: tuple[str, ...], max_age: timedelta) -> list[dict]:
    """Newest first: headlines that name one of the places and an incident."""
    if b"<!DOCTYPE" in xml.upper():
        raise ValueError("News feed has a DOCTYPE, refusing to parse it")
    place = re.compile(rf"\b({'|'.join(map(re.escape, places))})\b", re.IGNORECASE)
    stories = []
    for item in ET.fromstring(xml).iter("item"):
        published = parsedate_to_datetime(item.findtext("pubDate"))
        outlet = item.findtext("source") or ""
        title = item.findtext("title", "").removesuffix(f" - {outlet}")
        if now - published > max_age or not (place.search(title) and INCIDENT.search(title)):
            continue
        stories.append({
            "title": title,
            "outlet": outlet,
            "published": published.isoformat(),
            "link": item.findtext("link"),
        })
    stories.sort(key=lambda s: datetime.fromisoformat(s["published"]), reverse=True)
    return stories


def arrange(nearby: list[dict], region: list[dict]) -> dict:
    """Cap both lists, and don't repeat a nearby headline under the region."""
    nearby = nearby[:MAX_ITEMS]
    shown = {story["title"] for story in nearby}
    return {
        "nearby": nearby,
        "region": [s for s in region if s["title"] not in shown][:MAX_ITEMS],
    }


async def _search(client, query: str) -> bytes:
    params = {"q": query, "hl": "en-US", "gl": "US", "ceid": "US:en"}
    return (await get(client, URL, params=params)).content


async def fetch(client, trail: Trail) -> SourceResult:
    about_trail = await _search(client, nearby_query(trail))
    about_region = await _search(client, region_query(trail))
    now = now_utc()
    data = arrange(
        parse(about_trail, now, trail.landmarks, NEARBY_MAX_AGE),
        parse(about_region, now, (trail.region,), REGION_MAX_AGE),
    )
    return SourceResult(
        KEY, LABEL, "ok" if data["nearby"] or data["region"] else "empty",
        f"{plural(len(data['nearby']), 'report')} near this trail, "
        f"{len(data['region'])} elsewhere around {trail.region}",
        data, ATTRIBUTION,
        str(httpx.URL("https://news.google.com/search", params={"q": nearby_query(trail)})),
    )
