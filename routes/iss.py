"""ISS Tracker API endpoints."""

from __future__ import annotations

from flask import Blueprint, jsonify, request

from backend.iss import service

iss_bp = Blueprint("iss", __name__, url_prefix="/api/iss")


@iss_bp.get("/health")
def iss_health():
    return jsonify(service.get_iss_health())


@iss_bp.get("/elements")
def iss_elements():
    force = request.args.get("refresh") == "1"
    return jsonify(service.fetch_gp_elements(force=force))


@iss_bp.get("/position")
def iss_position():
    force = request.args.get("refresh") == "1"
    return jsonify(service.get_iss_position(force=force))


@iss_bp.get("/trajectory")
def iss_trajectory():
    past = request.args.get("past", default=45, type=int)
    future = request.args.get("future", default=55, type=int)
    step = request.args.get("step", default=60, type=int)
    return jsonify(service.get_iss_trajectory(past_minutes=past, future_minutes=future, step_seconds=step))


@iss_bp.get("/telemetry")
def iss_telemetry():
    force = request.args.get("refresh") == "1"
    return jsonify(service.get_iss_telemetry(force=force))


@iss_bp.get("/passes")
def iss_passes():
    lat = request.args.get("lat", type=float)
    lon = request.args.get("lon", type=float)
    alt_m = request.args.get("alt", default=0.0, type=float)
    hours = request.args.get("hours", default=48, type=int)
    min_el = request.args.get("min_el", default=10.0, type=float)

    if lat is None or lon is None or not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
        return jsonify({"status": "ERROR", "error": "Valid observer coordinates (lat in [-90, 90], lon in [-180, 180]) are required.", "passes": []}), 400
    if not (-500.0 <= alt_m <= 10000.0):
        return jsonify({"status": "ERROR", "error": "Altitude must be between -500 m and 10,000 m.", "passes": []}), 400

    return jsonify(service.get_upcoming_passes(lat, lon, alt_m=alt_m, hours=hours, min_el=min_el))


@iss_bp.get("/cameras")
def iss_cameras():
    force = request.args.get("refresh") == "1"
    return jsonify(service.fetch_cameras(force=force))
