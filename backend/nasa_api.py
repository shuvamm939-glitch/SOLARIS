"""NASA CCMC DONKI API access."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import logging
import os
import threading
from typing import Any

import requests

logger = logging.getLogger(__name__)
BASE = os.environ.get("NASA_DONKI_BASE_URL", "https://ccmc.gsfc.nasa.gov/DONKI-API/get").rstrip("/")
EVENT_TYPES = ("FLR", "CME", "GST", "SEP")
_cache: dict[str, Any] = {"data": None, "cached_at": None}
_lock = threading.Lock()
_CACHE_SECONDS = 7200  # Four catalogue requests per refresh stays within NASA DEMO_KEY's daily allowance.


def fetch_events(api_key: str = "DEMO_KEY") -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    with _lock:
        if _cache["data"] is not None and (now - _cache["cached_at"]).total_seconds() < _CACHE_SECONDS:
            return {**_cache, "status": "CACHED", "error": None}

    start = (now - timedelta(days=7)).date().isoformat()
    end = now.date().isoformat()

    def fetch(kind: str) -> tuple[str, list[dict[str, Any]], str | None]:
        try:
            response = requests.get(
                f"{BASE}/{kind}",
                params={"startDate": start, "endDate": end, "api_key": api_key},
                timeout=(5, 12),
                headers={"Accept": "application/json", "User-Agent": "SOLARIS-space-weather/1.0"},
            )
            response.raise_for_status()
            payload = response.json()
            if not isinstance(payload, list):
                raise ValueError(f"DONKI {kind} response was not a JSON list")
            return kind, payload, None
        except (requests.RequestException, ValueError) as exc:
            logger.warning("NASA DONKI %s request failed: %s", kind, exc)
            return kind, [], str(exc)

    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(fetch, EVENT_TYPES))
    events = {kind: records for kind, records, _error in results}
    errors = [f"{kind}: {error}" for kind, _records, error in results if error]
    successful_count = len(EVENT_TYPES) - len(errors)
    if successful_count == 0:
        with _lock:
            if _cache["data"] is not None:
                return {**_cache, "status": "CACHED", "error": "; ".join(errors)}
        return {"data": events, "cached_at": None, "status": "ERROR", "error": "; ".join(errors)}

    result = {"data": events, "cached_at": now, "status": "CONNECTED" if not errors else "DELAYED", "error": "; ".join(errors) or None}
    with _lock:
        _cache.update(result)
    return result


def normalize_events(result: dict[str, Any]) -> list[dict[str, Any]]:
    data = result.get("data") or {}
    normalized: list[dict[str, Any]] = []
    field_map = {
        "FLR": ("peakTime", "beginTime", "classType"),
        "CME": ("startTime", "startTime", "sourceLocation"),
        "GST": ("startTime", "startTime", "gstID"),
        "SEP": ("eventTime", "eventTime", "peakTime"),
    }
    for kind, events in data.items():
        time_field, alternate_time, detail_field = field_map.get(kind, ("startTime", "startTime", "note"))
        for event in events or []:
            if not isinstance(event, dict):
                continue
            observed = event.get(time_field) or event.get(alternate_time) or event.get("submissionTime")
            detail = event.get("note") or event.get(detail_field) or ""
            normalized.append({
                "id": event.get("flrID") or event.get("activityID") or event.get("gstID") or f"{kind}-{observed}",
                "type": kind,
                "time": observed,
                "title": {"FLR": "Solar flare", "CME": "Coronal mass ejection", "GST": "Geomagnetic storm", "SEP": "Solar energetic particle event"}.get(kind, kind),
                "severity": event.get("classType") or event.get("type") or "Reported",
                "description": str(detail)[:420],
                "source": "NASA CCMC DONKI",
                "url": event.get("link"),
                "raw": event,
            })
    normalized.sort(key=lambda event: event.get("time") or "", reverse=True)
    return normalized


def reset_cache() -> None:
    with _lock:
        _cache.update({"data": None, "cached_at": None})

