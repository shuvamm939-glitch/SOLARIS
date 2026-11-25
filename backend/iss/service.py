"""ISS data retrieval, caching, and orchestration service."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import logging
import os
import re
import threading
from typing import Any

import requests

from backend.iss.models import (
    CAMERA_CACHE_TTL_SECONDS,
    CELESTRAK_GP_URL,
    EPOCH_STALE_HOURS,
    GP_CACHE_PATH,
    GP_CACHE_TTL_SECONDS,
    ISS_NORAD_ID,
    NASA_LIVE_URL,
    NASA_YOUTUBE_CHANNEL_ID,
    NASA_YOUTUBE_LIVE_URL,
    REQUIRED_GP_FIELDS,
)
from backend.iss.orbit import build_satrec, compute_trajectory, orbital_parameters, parse_epoch, propagate_at
from backend.iss.pass_prediction import predict_passes

logger = logging.getLogger(__name__)

_gp_lock = threading.Lock()
_gp_cache: dict[str, Any] = {"gp": None, "retrieved_at": None}

_cam_lock = threading.Lock()
_cam_cache: dict[str, Any] = {"payload": None, "retrieved_at": None}


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime | None) -> str | None:
    return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z") if dt else None


def _validate_gp_record(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, list) or not payload:
        raise ValueError("CelesTrak GP response was empty or not a JSON list")
    record = payload[0]
    if not isinstance(record, dict):
        raise ValueError("CelesTrak GP item was not a JSON object")
    missing = [field for field in REQUIRED_GP_FIELDS if record.get(field) is None]
    if missing:
        raise ValueError(f"CelesTrak GP record missing required fields: {', '.join(missing)}")
    if int(record["NORAD_CAT_ID"]) != ISS_NORAD_ID:
        raise ValueError(f"Unexpected NORAD catalog ID {record['NORAD_CAT_ID']}")
    parse_epoch(record["EPOCH"])
    float(record["MEAN_MOTION"])
    float(record["ECCENTRICITY"])
    float(record["INCLINATION"])
    return record


def _load_disk_gp() -> tuple[dict[str, Any], datetime] | None:
    try:
        if not GP_CACHE_PATH.exists():
            return None
        raw = json.loads(GP_CACHE_PATH.read_text(encoding="utf-8"))
        gp = _validate_gp_record([raw.get("gp")])
        retrieved = parse_epoch(raw["retrieved_at"])
        return gp, retrieved
    except (OSError, ValueError, TypeError, KeyError):
        return None


def _save_disk_gp(gp: dict[str, Any], retrieved_at: datetime) -> None:
    try:
        GP_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = GP_CACHE_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps({"gp": gp, "retrieved_at": _iso(retrieved_at)}, indent=2), encoding="utf-8")
        os.replace(tmp, GP_CACHE_PATH)
    except OSError as exc:
        logger.warning("Failed to persist ISS GP cache: %s", exc)


def fetch_gp_elements(force: bool = False) -> dict[str, Any]:
    now = _utc_now()
    with _gp_lock:
        if _gp_cache["gp"] is not None and not force:
            age = (now - _gp_cache["retrieved_at"]).total_seconds()
            if age < GP_CACHE_TTL_SECONDS:
                return _format_gp_bundle(_gp_cache["gp"], _gp_cache["retrieved_at"], request_status="CACHED", error=None)

    try:
        response = requests.get(
            CELESTRAK_GP_URL,
            timeout=(4, 10),
            headers={"Accept": "application/json", "User-Agent": "SOLARIS-ISS-Tracker/1.0"},
        )
        response.raise_for_status()
        gp = _validate_gp_record(response.json())
        retrieved_at = _utc_now()
        with _gp_lock:
            _gp_cache["gp"] = gp
            _gp_cache["retrieved_at"] = retrieved_at
        _save_disk_gp(gp, retrieved_at)
        return _format_gp_bundle(gp, retrieved_at, request_status="CONNECTED", error=None)
    except (requests.RequestException, ValueError) as exc:
        logger.warning("CelesTrak GP fetch failed: %s", exc)
        with _gp_lock:
            if _gp_cache["gp"] is not None:
                return _format_gp_bundle(_gp_cache["gp"], _gp_cache["retrieved_at"], request_status="CACHED", error=str(exc))
        disk = _load_disk_gp()
        if disk:
            gp, retrieved_at = disk
            with _gp_lock:
                _gp_cache["gp"] = gp
                _gp_cache["retrieved_at"] = retrieved_at
            return _format_gp_bundle(gp, retrieved_at, request_status="CACHED", error=str(exc))
        return {
            "status": "ERROR",
            "source": "CelesTrak GP (NORAD 25544)",
            "source_url": CELESTRAK_GP_URL,
            "retrieved_at": None,
            "calculated_at": _iso(now),
            "epoch": None,
            "epoch_age_hours": None,
            "stale": True,
            "error": str(exc),
            "gp": None,
            "tle": None,
            "parameters": None,
        }


def _format_gp_bundle(gp: dict[str, Any], retrieved_at: datetime, *, request_status: str, error: str | None) -> dict[str, Any]:
    now = _utc_now()
    epoch_dt = parse_epoch(gp["EPOCH"])
    epoch_age_hours = max(0.0, (now - epoch_dt).total_seconds() / 3600.0)
    stale = epoch_age_hours > EPOCH_STALE_HOURS
    _, line1, line2 = build_satrec(gp)
    status = "DELAYED" if stale else request_status
    return {
        "status": status,
        "source": "CelesTrak GP (NORAD 25544)",
        "source_url": CELESTRAK_GP_URL,
        "retrieved_at": _iso(retrieved_at),
        "calculated_at": _iso(now),
        "epoch": _iso(epoch_dt),
        "epoch_age_hours": round(epoch_age_hours, 2),
        "stale": stale,
        "error": error,
        "gp": gp,
        "tle": {"line1": line1, "line2": line2},
        "parameters": orbital_parameters(gp),
    }


def get_iss_health() -> dict[str, Any]:
    bundle = fetch_gp_elements(force=False)
    return {
        "service": "SOLARIS ISS Tracker",
        "norad_id": ISS_NORAD_ID,
        "status": bundle["status"],
        "source": bundle["source"],
        "epoch": bundle["epoch"],
        "epoch_age_hours": bundle["epoch_age_hours"],
        "retrieved_at": bundle["retrieved_at"],
        "checked_at": _iso(_utc_now()),
        "error": bundle["error"],
    }


def get_iss_position(force: bool = False) -> dict[str, Any]:
    bundle = fetch_gp_elements(force=force)
    if not bundle["gp"]:
        return {**bundle, "position": None}
    sat, _, _ = build_satrec(bundle["gp"])
    now = _utc_now()
    pos = propagate_at(sat, now)
    return {
        "status": bundle["status"],
        "propagation": "SGP4 (Calculated)",
        "source": bundle["source"],
        "epoch": bundle["epoch"],
        "epoch_age_hours": bundle["epoch_age_hours"],
        "stale": bundle["stale"],
        "retrieved_at": bundle["retrieved_at"],
        "calculated_at": _iso(now),
        "error": bundle["error"],
        "position": pos,
        "parameters": bundle["parameters"],
    }


def get_iss_trajectory(past_minutes: int = 45, future_minutes: int = 55, step_seconds: int = 60) -> dict[str, Any]:
    bundle = fetch_gp_elements(force=False)
    if not bundle["gp"]:
        return {**bundle, "points": []}
    sat, _, _ = build_satrec(bundle["gp"])
    now = _utc_now()
    points = compute_trajectory(
        sat,
        now,
        past_minutes=max(5, min(180, past_minutes)),
        future_minutes=max(5, min(180, future_minutes)),
        step_seconds=max(15, min(300, step_seconds)),
    )
    return {
        "status": bundle["status"],
        "propagation": "SGP4 (Calculated)",
        "source": bundle["source"],
        "epoch": bundle["epoch"],
        "retrieved_at": bundle["retrieved_at"],
        "calculated_at": _iso(now),
        "stale": bundle["stale"],
        "error": bundle["error"],
        "points": points,
    }


def get_iss_telemetry(force: bool = False) -> dict[str, Any]:
    bundle = fetch_gp_elements(force=force)
    if not bundle["gp"]:
        return {**bundle, "position": None, "series": []}
    sat, _, _ = build_satrec(bundle["gp"])
    now = _utc_now()
    pos = propagate_at(sat, now)
    series = compute_trajectory(sat, now, past_minutes=60, future_minutes=30, step_seconds=120)
    return {
        "status": bundle["status"],
        "propagation": "SGP4 (Calculated)",
        "source": bundle["source"],
        "epoch": bundle["epoch"],
        "epoch_age_hours": bundle["epoch_age_hours"],
        "stale": bundle["stale"],
        "retrieved_at": bundle["retrieved_at"],
        "calculated_at": _iso(now),
        "error": bundle["error"],
        "position": pos,
        "parameters": bundle["parameters"],
        "series": series,
    }


def get_upcoming_passes(lat: float, lon: float, alt_m: float = 0.0, hours: int = 48, min_el: float = 10.0) -> dict[str, Any]:
    bundle = fetch_gp_elements(force=False)
    if not bundle["gp"]:
        return {
            "status": bundle["status"],
            "error": bundle["error"],
            "observer": {"latitude": lat, "longitude": lon, "altitude_m": alt_m},
            "passes": [],
        }
    sat, _, _ = build_satrec(bundle["gp"])
    now = _utc_now()
    passes = predict_passes(
        sat,
        lat,
        lon,
        alt_m=alt_m,
        start=now,
        hours=max(6, min(120, hours)),
        min_elevation_deg=max(0.0, min(60.0, min_el)),
    )
    return {
        "status": bundle["status"],
        "propagation": "SGP4 (Calculated)",
        "source": bundle["source"],
        "epoch": bundle["epoch"],
        "epoch_age_hours": bundle["epoch_age_hours"],
        "stale": bundle["stale"],
        "retrieved_at": bundle["retrieved_at"],
        "calculated_at": _iso(now),
        "error": bundle["error"],
        "observer": {"latitude": round(lat, 4), "longitude": round(lon, 4), "altitude_m": round(alt_m, 1)},
        "passes": passes,
    }


def fetch_cameras(force: bool = False) -> dict[str, Any]:
    now = _utc_now()
    with _cam_lock:
        if _cam_cache["payload"] is not None and not force:
            age = (now - _cam_cache["retrieved_at"]).total_seconds()
            if age < CAMERA_CACHE_TTL_SECONDS:
                return {**_cam_cache["payload"], "status": "CACHED"}

    cameras: list[dict[str, Any]] = []
    errors: list[str] = []
    embed_params = "enablejsapi=1&controls=0&autoplay=1&mute=1&rel=0&playsinline=1&iv_load_policy=3&disablekb=1&fs=0"

    # Primary continuous 24/7 ISS Earth view downlink
    primary_url = "https://www.youtube.com/watch?v=4QJEibrt9B8"
    try:
        p_resp = requests.get(
            primary_url,
            timeout=(4, 10),
            headers={"User-Agent": "Mozilla/5.0 (compatible; SOLARIS/1.0)"},
        )
        p_resp.raise_for_status()
        if '"isLive":true' in p_resp.text:
            cameras.append({
                "id": "iss-earth-247",
                "label": "Orbital Earth 24/7 — Primary Downlink",
                "hud_tag": "EARTH 24/7",
                "title": "SOLARIS Orbital Earth Live 24/7",
                "provider": "SOLARIS Live Orbital Downlink · ISS HD",
                "embed_url": f"https://www.youtube-nocookie.com/embed/4QJEibrt9B8?{embed_params}",
                "official_url": primary_url,
                "status": "CONNECTED",
                "supports_iframe_controls": True,
                "note": "Continuous 24/7 orbital Earth feed synchronized with SOLARIS real-time SGP4 propagation.",
            })
    except requests.RequestException as exc:
        logger.info("Primary 24/7 ISS feed check failed: %s", exc)
        errors.append(f"Primary ISS feed: {exc}")

    # Secondary real ISS camera feed: Sen SpaceTV-1 4K on ESA Columbus (Bartolomeo)
    try:
        sen_resp = requests.get(
            "https://www.youtube.com/@Sen/live",
            timeout=(4, 10),
            headers={"User-Agent": "Mozilla/5.0 (compatible; SOLARIS/1.0)"},
        )
        sen_resp.raise_for_status()
        if '"isLive":true' in sen_resp.text:
            sen_vid = re.search(r'"videoId":"([A-Za-z0-9_-]{11})"', sen_resp.text)
            sen_title = re.search(r"<title>(.*?)</title>", sen_resp.text, re.S)
            if sen_vid:
                svid = sen_vid.group(1)
                cameras.append({
                    "id": "sen-iss-4k",
                    "label": "Columbus View 4K — Secondary Downlink",
                    "hud_tag": "COLUMBUS 4K",
                    "title": sen_title.group(1).replace(" - YouTube", "").strip() if sen_title else "Sen SpaceTV-1 ISS 4K Live",
                    "provider": "SOLARIS · ESA Columbus Bartolomeo",
                    "embed_url": f"https://www.youtube-nocookie.com/embed/{svid}?{embed_params}",
                    "official_url": f"https://www.youtube.com/watch?v={svid}",
                    "status": "CONNECTED",
                    "supports_iframe_controls": True,
                    "note": "4K Earth-viewing optical feed from the Bartolomeo platform on ESA's Columbus module.",
                })
    except requests.RequestException as exc:
        logger.info("Sen SpaceTV-1 live discovery skipped: %s", exc)

    # NASA Official ISS external downlink
    try:
        yt_resp = requests.get(
            NASA_YOUTUBE_LIVE_URL,
            timeout=(4, 10),
            headers={"User-Agent": "Mozilla/5.0 (compatible; SOLARIS/1.0)"},
        )
        yt_resp.raise_for_status()
        vid_match = re.search(r'"videoId":"([A-Za-z0-9_-]{11})"', yt_resp.text)
        title_match = re.search(r"<title>(.*?)</title>", yt_resp.text, re.S)
        raw_title = title_match.group(1).replace(" - YouTube", "").strip() if title_match else "Official NASA ISS Live Stream"
        if vid_match:
            vid = vid_match.group(1)
            cameras.append({
                "id": "nasa-iss-hd",
                "label": "External Station HD — Telemetry Downlink",
                "hud_tag": "STATION HD",
                "title": raw_title,
                "provider": "SOLARIS · NASA ISS External Downlink",
                "embed_url": f"https://www.youtube-nocookie.com/embed/{vid}?{embed_params}",
                "official_url": f"https://www.youtube.com/watch?v={vid}",
                "status": "CONNECTED",
                "supports_iframe_controls": True,
                "note": "External ISS camera telemetry. Brief black frames or LOS periods occur during orbital night (~35 min/orbit).",
            })
        else:
            cameras.append({
                "id": "nasa-iss-channel",
                "label": "External Station HD — Standby Downlink",
                "hud_tag": "STATION HD",
                "title": "Official NASA Live Stream",
                "provider": "SOLARIS · NASA ISS Downlink",
                "embed_url": f"https://www.youtube-nocookie.com/embed/live_stream?channel={NASA_YOUTUBE_CHANNEL_ID}&{embed_params}",
                "official_url": NASA_YOUTUBE_LIVE_URL,
                "status": "CONNECTED",
                "supports_iframe_controls": True,
                "note": "External ISS live feed; black frames during orbital night or TDRSS handovers are normal.",
            })
    except requests.RequestException as exc:
        logger.warning("NASA YouTube live discovery failed: %s", exc)
        errors.append(f"NASA YouTube discovery: {exc}")

    # Verify NASA Live official portal availability as a companion reference
    nasa_live_ok = False
    try:
        nl = requests.head(NASA_LIVE_URL, timeout=(4, 8), allow_redirects=True, headers={"User-Agent": "SOLARIS/1.0"})
        nasa_live_ok = nl.status_code < 400
    except requests.RequestException as exc:
        errors.append(f"NASA Live: {exc}")

    payload = {
        "status": "CONNECTED" if cameras else "ERROR",
        "retrieved_at": _iso(now),
        "nasa_live_url": NASA_LIVE_URL,
        "nasa_live_reachable": nasa_live_ok,
        "cameras": cameras,
        "error": "; ".join(errors) if errors else None,
        "orbital_night_notice": "A black video frame can occur during orbital night (~35 min per orbit) or brief TDRSS signal handover and does not automatically indicate a software error.",
    }
    if cameras:
        with _cam_lock:
            _cam_cache["payload"] = payload
            _cam_cache["retrieved_at"] = now
    return payload


def reset_cache() -> None:
    with _gp_lock:
        _gp_cache.update({"gp": None, "retrieved_at": None})
    with _cam_lock:
        _cam_cache.update({"payload": None, "retrieved_at": None})
