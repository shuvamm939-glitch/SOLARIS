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


def _extract_cme_details(event: dict[str, Any]) -> dict[str, Any]:
    analyses = [a for a in (event.get("cmeAnalyses") or []) if isinstance(a, dict)]
    primary = next((a for a in analyses if a.get("isMostAccurate")), analyses[0] if analyses else None)
    impacts: list[dict[str, Any]] = []
    if primary:
        for sim in primary.get("enlilList") or []:
            if not isinstance(sim, dict):
                continue
            impact_list = [i for i in (sim.get("impactList") or []) if isinstance(i, dict)]
            earth_glancing = bool(sim.get("isEarthGB"))
            earth_impacts = [i for i in impact_list if "earth" in str(i.get("location", "")).lower()]
            if earth_glancing or earth_impacts or sim.get("estimatedShockArrivalTime"):
                impacts.append({
                    "is_earth_gb": earth_glancing,
                    "estimated_shock_arrival": sim.get("estimatedShockArrivalTime"),
                    "estimated_duration": sim.get("estimatedDuration"),
                    "kp_90": sim.get("kp_90"),
                    "kp_135": sim.get("kp_135"),
                    "kp_180": sim.get("kp_180"),
                    "earth_targets": [
                        {
                            "location": imp.get("location"),
                            "arrival_time": imp.get("arrivalTime"),
                            "is_glancing_blow": imp.get("isGlancingBlow"),
                        }
                        for imp in earth_impacts
                    ],
                })
    instruments = [
        inst.get("displayName")
        for inst in (event.get("instruments") or [])
        if isinstance(inst, dict) and inst.get("displayName")
    ]
    return {
        "source_location": event.get("sourceLocation") or None,
        "active_region": event.get("activeRegionNum"),
        "catalog": event.get("catalog") or None,
        "instruments": instruments,
        "speed": primary.get("speed") if primary else None,
        "half_angle": primary.get("halfAngle") if primary else None,
        "latitude": primary.get("latitude") if primary else None,
        "longitude": primary.get("longitude") if primary else None,
        "cme_type": primary.get("type") if primary else None,
        "analysis_note": primary.get("note") if primary else None,
        "earth_impacts": impacts,
    }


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
            item: dict[str, Any] = {
                "id": event.get("flrID") or event.get("activityID") or event.get("gstID") or f"{kind}-{observed}",
                "type": kind,
                "time": observed,
                "title": {"FLR": "Solar flare", "CME": "Coronal mass ejection", "GST": "Geomagnetic storm", "SEP": "Solar energetic particle event"}.get(kind, kind),
                "severity": event.get("classType") or event.get("type") or "Reported",
                "description": str(detail)[:420],
                "source": "NASA CCMC DONKI",
                "url": event.get("link"),
                "raw": event,
            }
            if kind == "CME":
                cme_details = _extract_cme_details(event)
                item["cme_details"] = cme_details
                if cme_details.get("speed"):
                    item["severity"] = f"{round(float(cme_details['speed']))} km/s" + (f" · {cme_details['cme_type']}" if cme_details.get("cme_type") else "")
            elif kind == "FLR":
                item["flare_details"] = {
                    "class_type": event.get("classType"),
                    "source_location": event.get("sourceLocation"),
                    "active_region": event.get("activeRegionNum"),
                    "begin_time": event.get("beginTime"),
                    "peak_time": event.get("peakTime"),
                    "end_time": event.get("endTime"),
                }
            normalized.append(item)
    normalized.sort(key=lambda event: event.get("time") or "", reverse=True)
    return normalized


def reset_cache() -> None:
    with _lock:
        _cache.update({"data": None, "cached_at": None})

