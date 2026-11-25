"""SGP4 pass prediction and solar visibility assessment for an Earth observer."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import math
from typing import Any

from sgp4.api import Satrec

from backend.iss.models import WGS84_A_KM, WGS84_E2
from backend.iss.orbit import gmst_radians, is_sunlit, sun_eci_unit, teme_to_ecef


def _observer_ecef_km(lat_deg: float, lon_deg: float, alt_m: float) -> tuple[float, float, float]:
    lat = math.radians(lat_deg)
    lon = math.radians(lon_deg)
    alt_km = alt_m / 1000.0
    sin_lat = math.sin(lat)
    cos_lat = math.cos(lat)
    n = WGS84_A_KM / math.sqrt(1.0 - WGS84_E2 * sin_lat * sin_lat)
    x = (n + alt_km) * cos_lat * math.cos(lon)
    y = (n + alt_km) * cos_lat * math.sin(lon)
    z = (n * (1.0 - WGS84_E2) + alt_km) * sin_lat
    return x, y, z


def _topocentric_az_el(
    sat_ecef: tuple[float, float, float],
    obs_ecef: tuple[float, float, float],
    lat_deg: float,
    lon_deg: float,
) -> tuple[float, float, float]:
    lat = math.radians(lat_deg)
    lon = math.radians(lon_deg)
    rx = sat_ecef[0] - obs_ecef[0]
    ry = sat_ecef[1] - obs_ecef[1]
    rz = sat_ecef[2] - obs_ecef[2]

    sin_lat = math.sin(lat)
    cos_lat = math.cos(lat)
    sin_lon = math.sin(lon)
    cos_lon = math.cos(lon)

    south = sin_lat * cos_lon * rx + sin_lat * sin_lon * ry - cos_lat * rz
    east = -sin_lon * rx + cos_lon * ry
    zenith = cos_lat * cos_lon * rx + cos_lat * sin_lon * ry + sin_lat * rz

    slant_range = math.sqrt(south * south + east * east + zenith * zenith)
    el = math.degrees(math.asin(max(-1.0, min(1.0, zenith / max(slant_range, 1e-9)))))
    az = math.degrees(math.atan2(east, -south)) % 360.0
    return az, el, slant_range


def _compass_direction(az_deg: float) -> str:
    dirs = ("N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW")
    idx = int((az_deg + 11.25) / 22.5) % 16
    return dirs[idx]


def _sun_elevation_deg(lat_deg: float, lon_deg: float, dt: datetime) -> float:
    """Compute local solar elevation angle (deg) for observer darkness check."""
    sx_eci, sy_eci, sz_eci = sun_eci_unit(dt)
    utc = dt.astimezone(timezone.utc)
    from sgp4.api import jday
    sec = utc.second + utc.microsecond / 1_000_000.0
    jd, fr = jday(utc.year, utc.month, utc.day, utc.hour, utc.minute, sec)
    gmst = gmst_radians(jd + fr)
    cos_g = math.cos(gmst)
    sin_g = math.sin(gmst)
    sx = cos_g * sx_eci + sin_g * sy_eci
    sy = -sin_g * sx_eci + cos_g * sy_eci
    sz = sz_eci

    lat = math.radians(lat_deg)
    lon = math.radians(lon_deg)
    ux = math.cos(lat) * math.cos(lon)
    uy = math.cos(lat) * math.sin(lon)
    uz = math.sin(lat)
    dot = max(-1.0, min(1.0, sx * ux + sy * uy + sz * uz))
    return math.degrees(math.asin(dot))


def _sample(sat: Satrec, dt: datetime, obs_ecef: tuple[float, float, float], lat: float, lon: float) -> dict[str, Any]:
    from sgp4.api import jday
    utc = dt.astimezone(timezone.utc)
    sec = utc.second + utc.microsecond / 1_000_000.0
    jd, fr = jday(utc.year, utc.month, utc.day, utc.hour, utc.minute, sec)
    err, r_teme, _ = sat.sgp4(jd, fr)
    if err != 0:
        raise ValueError(f"SGP4 error {err}")
    sat_ecef = teme_to_ecef(r_teme, utc)
    az, el, rng = _topocentric_az_el(sat_ecef, obs_ecef, lat, lon)
    return {
        "dt": utc,
        "az": az,
        "el": el,
        "range_km": rng,
        "sunlit": is_sunlit(r_teme, utc),
        "sun_el": _sun_elevation_deg(lat, lon, utc),
    }


def predict_passes(
    sat: Satrec,
    lat: float,
    lon: float,
    *,
    alt_m: float = 0.0,
    start: datetime | None = None,
    hours: int = 48,
    min_elevation_deg: float = 10.0,
    max_passes: int = 10,
) -> list[dict[str, Any]]:
    now = (start or datetime.now(timezone.utc)).astimezone(timezone.utc)
    obs_ecef = _observer_ecef_km(lat, lon, alt_m)
    step = timedelta(seconds=20)
    end = now + timedelta(hours=hours)

    passes: list[dict[str, Any]] = []
    in_pass = False
    pass_points: list[dict[str, Any]] = []

    cursor = now
    while cursor <= end:
        pt = _sample(sat, cursor, obs_ecef, lat, lon)
        if pt["el"] >= 0.0:
            if not in_pass:
                in_pass = True
                pass_points = []
            pass_points.append(pt)
        elif in_pass:
            in_pass = False
            peak = max(pass_points, key=lambda p: p["el"])
            if peak["el"] >= min_elevation_deg:
                passes.append(_summarize_pass(sat, pass_points, obs_ecef, lat, lon))
                if len(passes) >= max_passes:
                    break
            pass_points = []
        cursor += step

    if in_pass and pass_points:
        peak = max(pass_points, key=lambda p: p["el"])
        if peak["el"] >= min_elevation_deg and len(passes) < max_passes:
            passes.append(_summarize_pass(sat, pass_points, obs_ecef, lat, lon))

    return passes


def _summarize_pass(
    sat: Satrec,
    coarse_points: list[dict[str, Any]],
    obs_ecef: tuple[float, float, float],
    lat: float,
    lon: float,
) -> dict[str, Any]:
    # Refine around peak at 4-second resolution for smooth elevation chart
    rise = coarse_points[0]
    los = coarse_points[-1]
    peak = max(coarse_points, key=lambda p: p["el"])

    profile: list[dict[str, Any]] = []
    t = rise["dt"]
    while t <= los["dt"]:
        s = _sample(sat, t, obs_ecef, lat, lon)
        if s["el"] >= 0.0:
            profile.append({
                "time": s["dt"].isoformat().replace("+00:00", "Z"),
                "elevation_deg": round(s["el"], 2),
                "azimuth_deg": round(s["az"], 1),
            })
        t += timedelta(seconds=10)

    sunlit_during_peak = peak["sunlit"]
    observer_dark = peak["sun_el"] <= -6.0
    if sunlit_during_peak and observer_dark:
        visibility = "Visible (Naked-Eye)"
        visibility_detail = f"ISS sunlit; observer Sun {peak['sun_el']:.1f}° below horizon"
    elif not observer_dark:
        visibility = "Daylight Overhead"
        visibility_detail = f"Daylight or bright twilight at observer (Sun {peak['sun_el']:.1f}°)"
    else:
        visibility = "Eclipsed Overhead"
        visibility_detail = "ISS inside Earth shadow at maximum elevation"

    duration_sec = max(0, int((los["dt"] - rise["dt"]).total_seconds()))
    return {
        "rise_time": rise["dt"].isoformat().replace("+00:00", "Z"),
        "max_time": peak["dt"].isoformat().replace("+00:00", "Z"),
        "set_time": los["dt"].isoformat().replace("+00:00", "Z"),
        "duration_sec": duration_sec,
        "max_elevation_deg": round(peak["el"], 1),
        "rise_azimuth_deg": round(rise["az"], 1),
        "rise_direction": _compass_direction(rise["az"]),
        "max_azimuth_deg": round(peak["az"], 1),
        "max_direction": _compass_direction(peak["az"]),
        "set_azimuth_deg": round(los["az"], 1),
        "set_direction": _compass_direction(los["az"]),
        "naked_eye_visible": bool(sunlit_during_peak and observer_dark),
        "visibility": visibility,
        "visibility_detail": visibility_detail,
        "elevation_profile": profile,
    }
