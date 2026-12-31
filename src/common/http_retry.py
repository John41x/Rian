"""Bounded exponential-backoff retry helper for outbound httpx requests."""

from __future__ import annotations

import asyncio
import logging
import random
from typing import Any, Awaitable, Callable, Dict, Optional

import httpx

logger = logging.getLogger(__name__)

_RETRYABLE_STATUS_CODES = frozenset({429, 500, 502, 503, 504})


def _parse_retry_after(header_value: Optional[str], max_delay_s: float) -> Optional[float]:
    if not header_value:
        return None
    try:
        delay = float(header_value.strip())
    except ValueError:
        return None
    if delay < 0:
        return 0.0
    return min(delay, max_delay_s)


def _backoff_delay(attempt: int, base_delay_s: float, max_delay_s: float) -> float:
    exp = base_delay_s * (2 ** (attempt - 1))
    jitter = random.uniform(0.0, base_delay_s)
    return min(exp + jitter, max_delay_s)


async def post_with_retry(
    client: httpx.AsyncClient,
    url: str,
    *,
    headers: Optional[Dict[str, str]] = None,
    json: Any = None,
    max_attempts: int = 3,
    base_delay_s: float = 0.25,
    max_delay_s: float = 5.0,
    sleep_fn: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> httpx.Response:
    """POST with bounded retries on 429, 5xx, timeouts, and transport errors.

    Respects numeric Retry-After headers when present. Non-retryable 4xx errors
    fail immediately via raise_for_status().
    """
    attempts = max(1, max_attempts)
    last_exc: Optional[BaseException] = None

    for attempt in range(1, attempts + 1):
        try:
            resp = await client.post(url, headers=headers, json=json)
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_exc = exc
            if attempt >= attempts:
                raise
            delay = _backoff_delay(attempt, base_delay_s, max_delay_s)
            logger.warning(
                "POST %s failed (%s), retrying attempt %d/%d in %.2fs",
                url,
                type(exc).__name__,
                attempt + 1,
                attempts,
                delay,
            )
            await sleep_fn(delay)
            continue

        if resp.status_code in _RETRYABLE_STATUS_CODES:
            if attempt >= attempts:
                resp.raise_for_status()
            retry_after = _parse_retry_after(resp.headers.get("retry-after"), max_delay_s)
            delay = (
                retry_after
                if retry_after is not None
                else _backoff_delay(attempt, base_delay_s, max_delay_s)
            )
            logger.warning(
                "POST %s returned %d, retrying attempt %d/%d in %.2fs",
                url,
                resp.status_code,
                attempt + 1,
                attempts,
                delay,
            )
            await sleep_fn(delay)
            continue

        resp.raise_for_status()
        return resp

    if last_exc is not None:
        raise last_exc
    raise RuntimeError(f"POST {url} exhausted {attempts} attempts")
