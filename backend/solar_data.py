"""Compose NOAA observations and NASA event catalogs into dashboard payloads."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import re
from typing import Any

from backend import nasa_api, noaa_api


def parse_utc(value: Any) -> datetime | None:
    return noaa_api.parse_time(value)


def normalize_alerts(records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    now = datetime.now(timezone.utc)
    recent_cutoff = now - timedelta(hours=6)
    alerts = []
    for row in records:
        if not isinstance(row, dict):
            continue
        observed = parse_utc(row.get("issue_datetime"))
        if observed is None:
            continue
        message = str(row.get("message", ""))
        # NOAA's alerts endpoint is an archive and routinely includes expired
        # alerts. Only surface a message as active when its validity extends
        # into the present; messages without a validity window must be recent.
        valid_until = re.search(r"(?:Now Valid Until|Valid To):\s*(\d{4} \w{3} \d{1,2} \d{4}) UTC", message, re.IGNORECASE)
        if valid_until:
            try:
                expiry = datetime.strptime(valid_until.group(1), "%Y %b %d %H%M").replace(tzinfo=timezone.utc)
            except ValueError:
                continue
            if expiry < now:
                continue
        elif observed < recent_cutoff:
            continue
        match = re.search(r"\b(WARNING|WATCH|ALERT|ADVISORY)\b", message, re.IGNORECASE)
        severity = match.group(1).title() if match else "Issued"
        first_line = next((line.strip() for line in message.splitlines() if line.strip()), "NOAA space weather alert")
        title = f"{row.get('product_id', 'NOAA')} · {severity}" if row.get("product_id") else first_line[:130]
        alerts.append({
            "id": f"NOAA-{row.get('product_id', 'alert')}-{row.get('issue_datetime', '')}",
            "type": "NOAA alert",
            "time": noaa_api.iso(observed),
            "title": title[:130],
            "severity": severity,
            "description": message[:500],
            "source": "NOAA SWPC",
            "url": "https://www.swpc.noaa.gov/products/alerts-watches-and-warnings",
        })
    return alerts


def make_dashboard(api_key: str = "DEMO_KEY", refresh_noaa: bool = False) -> dict[str, Any]:
    noaa = noaa_api.fetch_bundle(force=refresh_noaa)
    nasa = nasa_api.fetch_events(api_key)
    events = nasa_api.normalize_events(nasa)
    alerts = normalize_alerts(noaa.get("alerts", []))
    merged_events = sorted(events + alerts, key=lambda event: event.get("time") or "", reverse=True)

    noaa_source = noaa["source"]
    nasa_source = {
        "status": nasa.get("status", "UNAVAILABLE"),
        "last_successful_at": noaa_api.iso(nasa.get("cached_at")),
        "error": nasa.get("error"),
    }
    app_status = "CONNECTED"
    return {
        "updated_at": noaa_api.iso(noaa_api.utc_now()),
        "status": app_status,
        "sources": {
            "backend": {"status": "CONNECTED", "last_successful_at": noaa_api.iso(noaa_api.utc_now())},
            "database": {"status": "CONNECTED", "last_successful_at": None},
            "noaa": noaa_source,
            "nasa": nasa_source,
        },
        "measurements": noaa["measurements"],
        "regions": noaa["regions"],
        "aurora": noaa["aurora"],
        "events": merged_events[:150],
        "alerts": alerts[:80],
        "cmes": [event for event in events if event["type"] == "CME"],
        "nasa_catalogs": nasa.get("data", {}),
    }

