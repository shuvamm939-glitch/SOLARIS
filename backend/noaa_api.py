"""NOAA SWPC data access and response normalization."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import logging
import math
import threading
from typing import Any

import requests

logger = logging.getLogger(__name__)
BASE = "https://services.swpc.noaa.gov"
PRODUCTS = {
    "xray": ("/json/goes/primary/xrays-6-hour.json", 60),
    "proton": ("/json/goes/primary/integral-protons-6-hour.json", 60),
    "electron": ("/json/goes/primary/integral-electrons-6-hour.json", 60),
    "wind": ("/json/rtsw/rtsw_wind_1m.json", 60),
    "imf": ("/json/rtsw/rtsw_mag_1m.json", 60),
    "kp": ("/products/noaa-planetary-k-index.json", 900),
    "dst": ("/products/kyoto-dst.json", 1800),
    "regions": ("/json/solar_regions.json", 300),
    "aurora": ("/json/ovation_aurora_latest.json", 300),
    "alerts": ("/products/alerts.json", 300),
}
_cache: dict[str, dict[str, Any]] = {}
_cache_lock = threading.Lock()


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def parse_time(value: Any) -> datetime | None:
    if not value or not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)
    except ValueError:
        return None


def iso(value: datetime | None) -> str | None:
    return value.isoformat().replace("+00:00", "Z") if value else None


def number(value: Any) -> float | None:
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def load_product(name: str, force: bool = False) -> dict[str, Any]:
    path, ttl = PRODUCTS[name]
    now = utc_now()
    with _cache_lock:
        cached = _cache.get(name)
        if cached and not force and (now - cached["cached_at"]).total_seconds() < ttl:
            return {**cached, "request_status": "CACHED", "error": None}

    try:
        response = requests.get(
            f"{BASE}{path}",
            timeout=(4, 10),
            headers={"Accept": "application/json", "User-Agent": "SOLARIS-space-weather/1.0"},
        )
        response.raise_for_status()
        payload = response.json()
        if not isinstance(payload, (list, dict)):
            raise ValueError("NOAA response was not a JSON list or object")
        entry = {"data": payload, "cached_at": utc_now(), "request_status": "CONNECTED", "error": None}
        with _cache_lock:
            _cache[name] = entry
        return dict(entry)
    except (requests.RequestException, ValueError) as exc:
        logger.warning("NOAA product %s request failed: %s", name, exc)
        if cached:
            return {**cached, "request_status": "CACHED", "error": str(exc)}
        return {"data": None, "cached_at": None, "request_status": "ERROR", "error": str(exc)}


def _rows(raw: dict[str, Any]) -> list[dict[str, Any]]:
    data = raw.get("data")
    return data if isinstance(data, list) else []


def _latest(rows: list[dict[str, Any]], predicate=lambda _row: True, time_key="time_tag") -> dict[str, Any] | None:
    candidates = [row for row in rows if isinstance(row, dict) and predicate(row) and parse_time(row.get(time_key))]
    return max(candidates, key=lambda row: parse_time(row.get(time_key)) or datetime.min.replace(tzinfo=timezone.utc), default=None)


def _status(raw: dict[str, Any], observed: datetime | None, max_age: int) -> str:
    if raw.get("request_status") == "ERROR":
        return "ERROR"
    if observed is None:
        return "UNAVAILABLE"
    if (utc_now() - observed).total_seconds() > max_age:
        return "DELAYED"
    return "CACHED" if raw.get("request_status") == "CACHED" else "CONNECTED"


def _measurement(raw: dict[str, Any], value: float | None, unit: str, source: str, observed: datetime | None, *, max_age=900, series=None) -> dict[str, Any]:
    return {
        "value": value,
        "unit": unit,
        "source": source,
        "observed_at": iso(observed),
        "retrieved_at": iso(raw.get("cached_at")),
        "status": _status(raw, observed, max_age),
        "error": raw.get("error"),
        "series": series or [],
    }


def _series(rows: list[dict[str, Any]], predicate, *, limit=180, value_key: str | None = None) -> list[dict[str, Any]]:
    items = []
    for row in rows:
        if not isinstance(row, dict) or not predicate(row):
            continue
        observed = parse_time(row.get("time_tag"))
        if value_key:
            value = number(row.get(value_key))
        else:
            value = number(row.get("flux", row.get("proton_speed", row.get("bz_gsm", row.get("Kp", row.get("dst"))))))
        if observed and value is not None:
            items.append({"time": iso(observed), "value": value})
    items.sort(key=lambda item: item["time"])
    return items[-limit:]


def xray_class(flux: float | None) -> str:
    if flux is None or flux <= 0:
        return "UNAVAILABLE"
    for letter, threshold in (("X", 1e-4), ("M", 1e-5), ("C", 1e-6), ("B", 1e-7), ("A", 1e-8)):
        if flux >= threshold:
            return f"{letter}{flux / threshold:.1f}"
    return f"A{flux / 1e-8:.2f}"


def _energy_match(row: dict[str, Any], pattern: str) -> bool:
    energy = str(row.get("energy", "")).lower().replace(" ", "")
    return pattern.lower().replace(" ", "") in energy


def fetch_bundle(force: bool = False) -> dict[str, Any]:
    with ThreadPoolExecutor(max_workers=10) as pool:
        futures = {name: pool.submit(load_product, name, force) for name in PRODUCTS}
        raw = {name: future.result() for name, future in futures.items()}

    xray_rows = _rows(raw["xray"])
    xray_predicate = lambda row: "0.1-0.8" in str(row.get("energy", "")).lower().replace(" ", "")
    xray_short_predicate = lambda row: "0.05-0.4" in str(row.get("energy", "")).lower().replace(" ", "")
    xray = _latest(xray_rows, xray_predicate)
    xray_short = _latest(xray_rows, xray_short_predicate)
    xray_flux = number(xray.get("flux")) if xray else None
    xray_short_flux = number(xray_short.get("flux")) if xray_short else None
    xray_time = parse_time(xray.get("time_tag")) if xray else None
    xray_short_time = parse_time(xray_short.get("time_tag")) if xray_short else None

    proton_rows = _rows(raw["proton"])
    electron_rows = _rows(raw["electron"])
    proton_10 = _latest(proton_rows, lambda row: _energy_match(row, ">=10 MeV"))
    proton_100 = _latest(proton_rows, lambda row: _energy_match(row, ">=100 MeV"))
    electron_08 = _latest(electron_rows, lambda row: _energy_match(row, ">=0.8 MeV"))
    electron_2 = _latest(electron_rows, lambda row: _energy_match(row, ">=2 MeV"))

    wind = _latest(_rows(raw["wind"]), lambda row: row.get("active") is True and number(row.get("proton_speed")) is not None)
    density = number(wind.get("proton_density")) if wind else None
    speed = number(wind.get("proton_speed")) if wind else None
    temp = number(wind.get("proton_temperature")) if wind else None
    wind_time = parse_time(wind.get("time_tag")) if wind else None
    mag = _latest(_rows(raw["imf"]), lambda row: row.get("active") is True and number(row.get("bz_gsm")) is not None)
    mag_time = parse_time(mag.get("time_tag")) if mag else None

    kp_row = _latest(_rows(raw["kp"]))
    dst_row = _latest(_rows(raw["dst"]))
    regions_payload = raw["regions"].get("data")
    region_list = regions_payload if isinstance(regions_payload, list) else []
    region_date = max((str(row.get("observed_date", "")) for row in region_list if isinstance(row, dict)), default="")
    regions = [row for row in region_list if isinstance(row, dict) and row.get("observed_date") == region_date]
    aurora = raw["aurora"].get("data") if isinstance(raw["aurora"].get("data"), dict) else None
    alert_rows = _rows(raw["alerts"])

    wind_rows = _rows(raw["wind"])
    wind_active = lambda row: row.get("active") is True
    imf_rows = _rows(raw["imf"])
    imf_active = lambda row: row.get("active") is True

    datasets = {
        "xray": _measurement(raw["xray"], xray_flux, "W/m²", f"NOAA GOES-{xray.get('satellite')} XRS 0.1–0.8 nm" if xray else "NOAA GOES XRS", xray_time, max_age=900, series=_series(xray_rows, xray_predicate, limit=360)),
        "xray_short": _measurement(raw["xray"], xray_short_flux, "W/m²", f"NOAA GOES-{xray_short.get('satellite')} XRS 0.05–0.4 nm" if xray_short else "NOAA GOES XRS Short", xray_short_time, max_age=900, series=_series(xray_rows, xray_short_predicate, limit=360)),
        "xray_class": xray_class(xray_flux),
        "proton_10": _measurement(raw["proton"], number(proton_10.get("flux")) if proton_10 else None, "pfu", f"NOAA GOES-{proton_10.get('satellite')} ≥10 MeV" if proton_10 else "NOAA GOES integral proton channel", parse_time(proton_10.get("time_tag")) if proton_10 else None, max_age=1800, series=_series(proton_rows, lambda row: _energy_match(row, ">=10 MeV"), limit=360)),
        "proton_100": _measurement(raw["proton"], number(proton_100.get("flux")) if proton_100 else None, "pfu", "NOAA GOES integral proton channel ≥100 MeV", parse_time(proton_100.get("time_tag")) if proton_100 else None, max_age=1800, series=_series(proton_rows, lambda row: _energy_match(row, ">=100 MeV"), limit=360)),
        "electron_08": _measurement(raw["electron"], number(electron_08.get("flux")) if electron_08 else None, "electrons cm⁻² s⁻¹ sr⁻¹", "NOAA GOES integral electrons ≥0.8 MeV", parse_time(electron_08.get("time_tag")) if electron_08 else None, max_age=1800, series=_series(electron_rows, lambda row: _energy_match(row, ">=0.8 MeV"), limit=360)),
        "electron_2": _measurement(raw["electron"], number(electron_2.get("flux")) if electron_2 else None, "electrons cm⁻² s⁻¹ sr⁻¹", "NOAA GOES integral electrons ≥2 MeV", parse_time(electron_2.get("time_tag")) if electron_2 else None, max_age=1800, series=_series(electron_rows, lambda row: _energy_match(row, ">=2 MeV"), limit=360)),
        "solar_wind_speed": _measurement(raw["wind"], speed, "km/s", f"NOAA RTSW {wind.get('source')} proton speed" if wind else "NOAA RTSW solar wind", wind_time, max_age=900, series=_series(wind_rows, wind_active, limit=360, value_key="proton_speed")),
        "solar_wind_density": _measurement(raw["wind"], density, "cm⁻³", "NOAA RTSW proton density", wind_time, max_age=900, series=_series(wind_rows, wind_active, limit=360, value_key="proton_density")),
        "solar_wind_temperature": _measurement(raw["wind"], temp, "K", "NOAA RTSW proton temperature", wind_time, max_age=900, series=_series(wind_rows, wind_active, limit=360, value_key="proton_temperature")),
        "imf_bz": {**_measurement(raw["imf"], number(mag.get("bz_gsm")) if mag else None, "nT", f"NOAA RTSW {mag.get('source')} Bz GSM" if mag else "NOAA RTSW magnetic field", mag_time, max_age=900, series=_series(imf_rows, imf_active, limit=360, value_key="bz_gsm")), "bt": number(mag.get("bt")) if mag else None},
        "kp": _measurement(raw["kp"], number(kp_row.get("Kp")) if kp_row else None, "Kp", "NOAA planetary K-index (3-hour)" if kp_row else "NOAA planetary K-index", parse_time(kp_row.get("time_tag")) if kp_row else None, max_age=14400, series=_series(_rows(raw["kp"]), lambda _row: True)),
        "dst": _measurement(raw["dst"], number(dst_row.get("dst")) if dst_row else None, "nT", "WDC Kyoto Dst index", parse_time(dst_row.get("time_tag")) if dst_row else None, max_age=10800, series=_series(_rows(raw["dst"]), lambda _row: True)),
    }

    region_observed = parse_time(f"{region_date}T12:00:00Z") if region_date else None
    region_status = raw["regions"].get("request_status", "UNAVAILABLE")
    regions_result = {
        "items": regions,
        "observed_at": region_date or None,
        "retrieved_at": iso(raw["regions"].get("cached_at")),
        "status": "DELAYED" if region_observed and (utc_now() - region_observed).total_seconds() > 48 * 3600 else region_status,
        "source": "NOAA SWPC solar regions",
        "error": raw["regions"].get("error"),
    }
    aurora_result = {
        "observation_time": aurora.get("Observation Time") if aurora else None,
        "forecast_time": aurora.get("Forecast Time") if aurora else None,
        "coordinates": [point for point in aurora.get("coordinates", []) if isinstance(point, list) and len(point) == 3 and number(point[2]) is not None and number(point[2]) >= 8] if aurora else [],
        "status": _status(raw["aurora"], parse_time(aurora.get("Observation Time")) if aurora else None, 1800),
        "retrieved_at": iso(raw["aurora"].get("cached_at")),
        "source": "NOAA SWPC OVATION Prime",
        "error": raw["aurora"].get("error"),
    }

    source_names = ("xray", "proton", "electron", "wind", "imf", "kp", "dst", "regions", "aurora", "alerts")
    available = [raw[name] for name in source_names]
    successful = [item for item in available if item.get("request_status") in ("CONNECTED", "CACHED") and item.get("data") is not None]
    noaa_status = "CONNECTED" if any(item.get("request_status") == "CONNECTED" for item in successful) else ("CACHED" if successful else "ERROR")
    noaa_errors = [item["error"] for item in available if item.get("error")]

    return {
        "measurements": datasets,
        "regions": regions_result,
        "aurora": aurora_result,
        "alerts": alert_rows,
        "source": {"status": noaa_status, "last_successful_at": max((iso(item.get("cached_at")) for item in successful if item.get("cached_at")), default=None), "errors": noaa_errors},
        "retrieved_at": iso(utc_now()),
    }


def reset_cache() -> None:
    """Clear process-local cache, used by deterministic tests."""
    with _cache_lock:
        _cache.clear()

