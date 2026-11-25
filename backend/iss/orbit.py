"""SGP4 orbital propagation and coordinate frame conversions for the ISS."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import math
from typing import Any

from sgp4 import exporter, omm
from sgp4.api import Satrec, jday

from backend.iss.models import EARTH_GM_KM3_S2, WGS84_A_KM, WGS84_E2


def parse_epoch(epoch_str: str) -> datetime:
    parsed = datetime.fromisoformat(str(epoch_str).replace("Z", "+00:00"))
    return parsed.replace(tzinfo=timezone.utc) if parsed.tzinfo is None else parsed.astimezone(timezone.utc)


def build_satrec(gp: dict[str, Any]) -> tuple[Satrec, str, str]:
    sat = Satrec()
    omm.initialize(sat, gp)
    line1, line2 = exporter.export_tle(sat)
    return sat, line1, line2


def _julian_from_dt(dt: datetime) -> tuple[float, float]:
    utc = dt.astimezone(timezone.utc)
    sec = utc.second + utc.microsecond / 1_000_000.0
    return jday(utc.year, utc.month, utc.day, utc.hour, utc.minute, sec)


def gmst_radians(jd_ut1: float) -> float:
    """Greenwich Mean Sidereal Time (IAU 1982) in radians."""
    t_ut1 = (jd_ut1 - 2451545.0) / 36525.0
    theta_deg = (
        280.46061837
        + 360.98564736629 * (jd_ut1 - 2451545.0)
        + 0.000387933 * (t_ut1 ** 2)
        - (t_ut1 ** 3) / 38710000.0
    )
    return math.radians(theta_deg % 360.0)


def teme_to_ecef(r_teme: tuple[float, float, float], dt: datetime) -> tuple[float, float, float]:
    jd, fr = _julian_from_dt(dt)
    gmst = gmst_radians(jd + fr)
    cos_g = math.cos(gmst)
    sin_g = math.sin(gmst)
    x, y, z = r_teme
    return (
        cos_g * x + sin_g * y,
        -sin_g * x + cos_g * y,
        z,
    )


def ecef_to_geodetic(r_ecef: tuple[float, float, float]) -> tuple[float, float, float]:
    """Convert ECEF (km) to WGS-84 (lat_deg, lon_deg, alt_km)."""
    x, y, z = r_ecef
    lon = math.atan2(y, x)
    p = math.hypot(x, y)
    lat = math.atan2(z, p * (1.0 - WGS84_E2))
    for _ in range(5):
        sin_lat = math.sin(lat)
        n = WGS84_A_KM / math.sqrt(1.0 - WGS84_E2 * sin_lat * sin_lat)
        alt = p / max(math.cos(lat), 1e-12) - n
        lat = math.atan2(z, p * (1.0 - WGS84_E2 * n / max(n + alt, 1e-9)))
    sin_lat = math.sin(lat)
    n = WGS84_A_KM / math.sqrt(1.0 - WGS84_E2 * sin_lat * sin_lat)
    alt = p / max(math.cos(lat), 1e-12) - n if abs(math.cos(lat)) > 1e-6 else abs(z) - WGS84_A_KM * math.sqrt(1.0 - WGS84_E2)
    return math.degrees(lat), ((math.degrees(lon) + 180.0) % 360.0) - 180.0, alt


def sun_eci_unit(dt: datetime) -> tuple[float, float, float]:
    """Low-precision geocentric Sun unit vector in ECI/TEME (good to ~0.01 deg)."""
    jd, fr = _julian_from_dt(dt)
    n = (jd + fr) - 2451545.0
    mean_lon = math.radians((280.460 + 0.9856474 * n) % 360.0)
    mean_anom = math.radians((357.528 + 0.9856003 * n) % 360.0)
    ecl_lon = mean_lon + math.radians(1.915) * math.sin(mean_anom) + math.radians(0.020) * math.sin(2.0 * mean_anom)
    obliquity = math.radians(23.439 - 0.0000004 * n)
    return (
        math.cos(ecl_lon),
        math.cos(obliquity) * math.sin(ecl_lon),
        math.sin(obliquity) * math.sin(ecl_lon),
    )


def is_sunlit(r_teme: tuple[float, float, float], dt: datetime) -> bool:
    """Cylindrical Earth shadow check for satellite illumination."""
    sx, sy, sz = sun_eci_unit(dt)
    rx, ry, rz = r_teme
    proj = rx * sx + ry * sy + rz * sz
    if proj > 0.0:
        return True
    perp_sq = (rx * rx + ry * ry + rz * rz) - proj * proj
    return perp_sq > (WGS84_A_KM * WGS84_A_KM)


def propagate_at(sat: Satrec, dt: datetime) -> dict[str, Any]:
    utc = dt.astimezone(timezone.utc)
    jd, fr = _julian_from_dt(utc)
    err, r_teme, v_teme = sat.sgp4(jd, fr)
    if err != 0:
        raise ValueError(f"SGP4 propagation failed with error code {err}")
    r_ecef = teme_to_ecef(r_teme, utc)
    lat, lon, alt_km = ecef_to_geodetic(r_ecef)
    speed_kms = math.sqrt(v_teme[0] ** 2 + v_teme[1] ** 2 + v_teme[2] ** 2)
    return {
        "timestamp": utc.isoformat().replace("+00:00", "Z"),
        "latitude": round(lat, 5),
        "longitude": round(lon, 5),
        "altitude_km": round(alt_km, 3),
        "velocity_kms": round(speed_kms, 4),
        "sunlit": is_sunlit(r_teme, utc),
        "ecef_km": [round(r_ecef[0], 3), round(r_ecef[1], 3), round(r_ecef[2], 3)],
        "teme_km": [round(r_teme[0], 3), round(r_teme[1], 3), round(r_teme[2], 3)],
    }


def compute_trajectory(
    sat: Satrec,
    center: datetime,
    *,
    past_minutes: int = 45,
    future_minutes: int = 55,
    step_seconds: int = 60,
) -> list[dict[str, Any]]:
    points: list[dict[str, Any]] = []
    total_steps = int((past_minutes + future_minutes) * 60 / step_seconds)
    start = center - timedelta(minutes=past_minutes)
    for i in range(total_steps + 1):
        t = start + timedelta(seconds=i * step_seconds)
        point = propagate_at(sat, t)
        point["segment"] = "past" if t <= center else "predicted"
        points.append(point)
    return points


def orbital_parameters(gp: dict[str, Any]) -> dict[str, Any]:
    mean_motion = float(gp["MEAN_MOTION"])
    eccentricity = float(gp["ECCENTRICITY"])
    inclination = float(gp["INCLINATION"])
    period_min = 1440.0 / mean_motion
    semi_major_km = (EARTH_GM_KM3_S2 / ((mean_motion * 2.0 * math.pi / 86400.0) ** 2)) ** (1.0 / 3.0)
    apogee_km = semi_major_km * (1.0 + eccentricity) - WGS84_A_KM
    perigee_km = semi_major_km * (1.0 - eccentricity) - WGS84_A_KM
    return {
        "object_name": gp.get("OBJECT_NAME", "ISS (ZARYA)"),
        "norad_id": int(gp["NORAD_CAT_ID"]),
        "epoch": parse_epoch(gp["EPOCH"]).isoformat().replace("+00:00", "Z"),
        "inclination_deg": round(inclination, 4),
        "eccentricity": round(eccentricity, 7),
        "mean_motion_rev_day": round(mean_motion, 6),
        "orbital_period_min": round(period_min, 2),
        "apogee_km": round(apogee_km, 2),
        "perigee_km": round(perigee_km, 2),
        "rev_number": gp.get("REV_AT_EPOCH"),
    }
