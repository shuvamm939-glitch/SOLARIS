"""Dashboard, live data, and section routes."""

from datetime import datetime, timedelta, timezone
import logging

from flask import Blueprint, Response, current_app, jsonify, render_template, request
import requests
from sqlalchemy import select, text
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from backend import kp_model, noaa_api
from backend.solar_data import make_dashboard
from database.db import db
from database.models import Observation

logger = logging.getLogger(__name__)
dashboard_bp = Blueprint("dashboard", __name__)

SECTIONS = {
    "solar-system": ("3D Solar System", "Interactive heliocentric visualization and planetary reference."),
    "iss-tracker": ("ISS Tracker", "Live orbital observation, SGP4 trajectory, NASA feed, and pass prediction."),
    "solar-activity": ("Solar Activity", "GOES X-ray flux, solar flare records, active regions, and NASA SDO imagery."),
    "solar-wind": ("Solar Wind & IMF", "Real-time NOAA DSCOVR/ACE solar wind speed, density, temperature, and IMF Bz."),
    "geomagnetic": ("Geomagnetic Conditions", "Planetary Kp index, Kyoto Dst index, and magnetospheric disturbance status."),
    "events": ("Space Weather Events", "NASA DONKI event records and official NOAA SWPC alerts."),
    "cme": ("CME Monitor", "NASA DONKI coronal mass ejection records, kinematics, and Earth-impact analyses."),
    "earth-impact": ("Earth Impact", "Geomagnetic storm impact, aurora oval forecast, and active SWPC advisories."),
    "analytics": ("Solar Analytics", "GOES, solar-wind and geomagnetic observations with selectable time windows."),
    "predictions": ("Experimental Predictions", "Prediction output is shown only after a model has been trained and evaluated."),
    "settings": ("Connections & Settings", "Live health, refresh cadence, and latest retrieval status for each upstream source."),
}


def _database_status() -> dict:
    try:
        db.session.execute(text("SELECT 1"))
        return {"status": "CONNECTED", "last_successful_at": noaa_api.iso(noaa_api.utc_now()), "error": None}
    except Exception as exc:  # report DB health without masking useful NOAA/NASA responses
        logger.exception("SOLARIS database health check failed")
        db.session.rollback()
        return {"status": "ERROR", "last_successful_at": None, "error": str(exc)}


def _persist_observations(payload: dict) -> None:
    measurements = payload.get("measurements", {})
    now = noaa_api.utc_now().replace(tzinfo=None)
    rows = []
    for product, observation in measurements.items():
        if not isinstance(observation, dict):
            continue
        value = observation.get("value")
        observed = noaa_api.parse_time(observation.get("observed_at"))
        if value is None or observed is None:
            continue
        rows.append({
            "product": product,
            "source": (observation.get("source") or "unknown")[:120],
            "observed_at": observed.replace(tzinfo=None),
            "retrieved_at": now,
            "value": float(value),
            "unit": observation.get("unit", "")[:48],
        })
    if not rows:
        return
    try:
        statement = sqlite_insert(Observation).values(rows).on_conflict_do_nothing(
            index_elements=["product", "source", "observed_at"]
        )
        db.session.execute(statement)
        db.session.commit()
    except Exception:
        db.session.rollback()
        logger.exception("Failed to persist a NOAA observation batch")


@dashboard_bp.get("/")
def index():
    return render_template("index.html", active_page="dashboard")


@dashboard_bp.get("/api/health")
def health():
    database = _database_status()
    backend_status = "CONNECTED"
    return jsonify(
        service="SOLARIS",
        status=backend_status,
        timestamp=noaa_api.iso(noaa_api.utc_now()),
        sources={"backend": {"status": backend_status}, "database": database},
    )


@dashboard_bp.get("/api/dashboard")
def dashboard_data():
    payload = make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"), refresh_noaa=request.args.get("refresh") == "1")
    payload["sources"]["database"] = _database_status()
    _persist_observations(payload)
    return jsonify(payload)


@dashboard_bp.get("/api/xray")
def xray():
    data = make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))
    return jsonify({
        "measurement": data["measurements"]["xray"],
        "short_channel": data["measurements"].get("xray_short"),
        "flare_class": data["measurements"]["xray_class"],
    })


@dashboard_bp.get("/api/proton")
def proton():
    measurements = make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["measurements"]
    return jsonify({"gt_10_mev": measurements["proton_10"], "gt_100_mev": measurements["proton_100"]})


@dashboard_bp.get("/api/electron")
def electron():
    measurements = make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["measurements"]
    return jsonify({"gt_0_8_mev": measurements["electron_08"], "gt_2_mev": measurements["electron_2"]})


@dashboard_bp.get("/api/solar-wind")
def solar_wind():
    measurements = make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["measurements"]
    return jsonify({key: measurements[key] for key in ("solar_wind_speed", "solar_wind_density", "solar_wind_temperature")})


@dashboard_bp.get("/api/kp-index")
def kp_index():
    return jsonify(make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["measurements"]["kp"])


@dashboard_bp.get("/api/imf")
def imf():
    return jsonify(make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["measurements"]["imf_bz"])


@dashboard_bp.get("/api/geomagnetic")
def geomagnetic():
    measurements = make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["measurements"]
    return jsonify({"dst": measurements["dst"], "kp": measurements["kp"]})


@dashboard_bp.get("/api/solar-regions")
def solar_regions():
    return jsonify(make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["regions"])


@dashboard_bp.get("/api/aurora")
def aurora():
    return jsonify(make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["aurora"])


@dashboard_bp.get("/api/alerts")
def alerts():
    return jsonify({"items": make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["alerts"]})


@dashboard_bp.get("/api/events")
def events():
    return jsonify({"items": make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["events"]})


@dashboard_bp.get("/api/cme")
def cme():
    return jsonify({"items": make_dashboard(current_app.config.get("NASA_API_KEY", "DEMO_KEY"))["cmes"]})


@dashboard_bp.get("/api/predictions")
def predictions():
    model = kp_model.load_model()
    if not model:
        return jsonify({
            "status": "UNAVAILABLE",
            "model_status": "NOT TRAINED",
            "prediction": None,
            "message": "Train and validate the Kp model to activate the 3-hour forecast.",
            "training": kp_model.training_status(),
        })
    bundle = noaa_api.fetch_bundle()
    measurement = bundle["measurements"]["kp"]
    if measurement.get("status") not in ("CONNECTED", "CACHED", "DELAYED"):
        return jsonify({"status": measurement.get("status", "UNAVAILABLE"), "model_status": "ACTIVATED", "prediction": None, "message": "A fresh NOAA Kp history is required.", "model": model})
    try:
        prediction = kp_model.predict_next_kp(measurement.get("series", []), model)
    except ValueError as exc:
        return jsonify({"status": "UNAVAILABLE", "model_status": "ACTIVATED", "prediction": None, "message": str(exc), "model": model})
    message = "Experimental Kp estimate; verify against official space-weather forecasts."
    if measurement.get("status") == "DELAYED":
        message += " Input Kp data are delayed, but are within the model's six-hour limit."
    comparison = kp_model.backtest_recent_series(measurement.get("series", []), model)
    return jsonify({
        "status": measurement.get("status", "CONNECTED"),
        "model_status": "ACTIVATED",
        "prediction": prediction,
        "comparison": comparison,
        "message": message,
        "model": model,
    })


@dashboard_bp.post("/api/predictions/train")
def train_predictions():
    started, state = kp_model.start_training()
    return jsonify(state), 202 if started else 409


@dashboard_bp.get("/api/predictions/training")
def predictions_training_status():
    return jsonify(kp_model.training_status())


@dashboard_bp.get("/api/history/<product>")
def history(product: str):
    allowed = {"xray", "xray_short", "proton_10", "proton_100", "electron_08", "electron_2", "solar_wind_speed", "solar_wind_density", "solar_wind_temperature", "imf_bz", "kp", "dst"}
    if product not in allowed:
        return jsonify(error="Unknown observation product"), 404
    hours_param = request.args.get("hours", type=int)
    days_param = request.args.get("days", type=int)
    if hours_param is not None:
        hours = max(1, min(720, hours_param))
    elif days_param is not None:
        hours = max(1, min(30, days_param)) * 24
    else:
        hours = 168
    cutoff = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=hours)
    rows = db.session.scalars(
        select(Observation).where(Observation.product == product, Observation.observed_at >= cutoff).order_by(Observation.observed_at.desc()).limit(1000)
    ).all()
    points = [{"time": noaa_api.iso(row.observed_at.replace(tzinfo=timezone.utc)), "value": row.value, "unit": row.unit, "source": row.source} for row in reversed(rows)]
    return jsonify({"product": product, "hours": hours, "items": points, "status": "CONNECTED" if points else "UNAVAILABLE"})


@dashboard_bp.get("/api/solar-observation")
def solar_observation():
    image_url = "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0171.jpg"
    try:
        response = requests.head(image_url, timeout=(4, 10), allow_redirects=True)
        response.raise_for_status()
        modified = response.headers.get("Last-Modified")
        observed = None
        if modified:
            from email.utils import parsedate_to_datetime
            observed = noaa_api.iso(parsedate_to_datetime(modified).astimezone(timezone.utc))
        return jsonify({
            "image_url": "/api/solar-observation/image",
            "upstream_url": image_url,
            "source": "NASA Solar Dynamics Observatory · AIA 171 Å",
            "observation_time": observed,
            "status": "CONNECTED",
        })
    except Exception as exc:
        logger.warning("NASA SDO image availability check failed: %s", exc)
        return jsonify({"image_url": None, "upstream_url": image_url, "source": "NASA SDO · AIA 171 Å", "observation_time": None, "status": "ERROR", "error": str(exc)})


@dashboard_bp.get("/api/solar-observation/image")
def solar_observation_image():
    image_url = "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_1024_0171.jpg"
    try:
        upstream = requests.get(image_url, timeout=(5, 15), headers={"User-Agent": "SOLARIS-space-weather/1.0"})
        upstream.raise_for_status()
        content_type = upstream.headers.get("Content-Type", "image/jpeg")
        return Response(upstream.content, status=200, content_type=content_type, headers={"Cache-Control": "public, max-age=120"})
    except Exception as exc:
        logger.warning("NASA SDO image proxy fetch failed: %s", exc)
        return jsonify({"error": str(exc)}), 502


@dashboard_bp.get("/<section>")
def section_page(section: str):
    details = SECTIONS.get(section)
    if not details:
        return render_template("404.html"), 404
    return render_template("section.html", active_page=section, section=section, title=details[0], description=details[1])
