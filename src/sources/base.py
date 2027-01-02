"""What every source returns, and the one way they make web requests."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from weakref import WeakKeyDictionary

import httpx

USER_AGENT = "trail-data-client/1.0"
TIMEOUT_SECONDS = 20.0

# One lock per host for each client, so a host never gets two requests at once.
_host_locks: WeakKeyDictionary = WeakKeyDictionary()


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def now_iso() -> str:
    return now_utc().isoformat(timespec="seconds")


def plural(count: int, word: str) -> str:
    return f"{count:,} {word}" if count == 1 else f"{count:,} {word}s"


@dataclass
class SourceResult:
    """One source's answer for one trail."""

    key: str
    label: str
    status: str  # "ok", "empty" or "failed"
    summary: str
    data: Any = None
    attribution: str = ""
    source_url: str = ""
    fetched_at: str = field(default_factory=now_iso)
    error: str | None = None
    stale: bool = False
    box: list | None = None  # the map area it was fetched for


def new_client(**kwargs) -> httpx.AsyncClient:
    return httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, follow_redirects=True, **kwargs)


async def get(client: httpx.AsyncClient, url: str, **kwargs) -> httpx.Response:
    """GET with a 20 s timeout that raises on an error status."""
    locks = _host_locks.setdefault(client, {})
    lock = locks.setdefault(httpx.URL(url).host, asyncio.Lock())
    async with lock:
        response = await client.get(url, timeout=TIMEOUT_SECONDS, **kwargs)
    response.raise_for_status()
    return response
