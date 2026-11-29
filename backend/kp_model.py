"""Train and serve a small, validated 3-hour Kp autoregression model.

The training target is the following 3-hour Kp value. Inputs are only prior
Kp observations and UTC time, so the model does not invent solar-wind history.
GFZ definitive observations are used for fitting and a chronological holdout.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
import logging
import math
import os
from pathlib import Path
import tempfile
import threading
import time
from typing import Any

import requests

logger = logging.getLogger(__name__)
GFZ_URL = "https://kp.gfz.de/fileadmin/files_for_gfz_cms/Kp_ap_since_1932.txt"
HISTORY_PATH = Path(__file__).resolve().parents[1] / "instance" / "kp_history_since_1932.txt"
MODEL_PATH = Path(__file__).resolve().parents[1] / "instance" / "kp_model.json"
BUNDLED_MODEL_PATH = Path(__file__).resolve().parent / "kp_model.json"
TEMP_MODEL_PATH = Path(tempfile.gettempdir()) / "solaris_kp_model.json"
MIN_SAMPLES = 1000
MIN_IMPROVEMENT = 0.005  # require at least 0.5% MAE gain over persistence
FEATURE_COUNT = 9

_job_lock = threading.Lock()
_job: dict[str, Any] = {"status": "IDLE", "message": "Training has not been started."}


def _features(prior: list[float], hour: int) -> list[float]:
    """Features for the next interval from nine consecutive 3-hour Kp values."""
    recent = list(reversed(prior[-9:]))
    return [
        1.0,
        recent[0],
        recent[1],
        recent[2],
        recent[3],
        sum(recent[:3]) / 3.0,
        sum(recent) / len(recent),
        math.sin(2.0 * math.pi * hour / 24.0),
        math.cos(2.0 * math.pi * hour / 24.0),
    ]


def _read_records(text: str) -> list[tuple[datetime, float]]:
    records: list[tuple[datetime, float]] = []
    for line in text.splitlines():
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) < 10 or parts[-1] != "1":
            continue  # exclude provisional / nowcast values from training
        try:
            observed = datetime(
                int(parts[0]), int(parts[1]), int(parts[2]), int(float(parts[3])), tzinfo=timezone.utc
            )
            kp = float(parts[7])
        except (ValueError, IndexError):
            continue
        if 0.0 <= kp <= 9.0:
            records.append((observed, kp))
    records.sort(key=lambda item: item[0])
    return records


def _download_history(force: bool = False) -> tuple[str, datetime]:
    history_target = HISTORY_PATH
    try:
        history_target.parent.mkdir(parents=True, exist_ok=True)
    except OSError:
        history_target = Path(tempfile.gettempdir()) / "kp_history_since_1932.txt"

    if history_target.exists() and not force:
        age = time.time() - history_target.stat().st_mtime
        if age < 24 * 3600:
            return history_target.read_text(encoding="utf-8"), datetime.fromtimestamp(
                history_target.stat().st_mtime, timezone.utc
            )
    response = requests.get(GFZ_URL, timeout=(8, 90), headers={"User-Agent": "SOLARIS-Kp-model/1.0"})
    response.raise_for_status()
    content = response.text
    if "# SOURCE:" not in content or "# LICENSE: CC BY 4.0" not in content:
        raise ValueError("GFZ response did not match the expected Kp archive format")
    try:
        temp_path = history_target.with_suffix(".tmp")
        temp_path.write_text(content, encoding="utf-8")
        os.replace(temp_path, history_target)
    except OSError:
        logger.warning("Could not cache Kp history to disk; using in-memory response")
    return content, datetime.now(timezone.utc)


def _solve(matrix: list[list[float]], vector: list[float]) -> list[float]:
    """Solve a small dense linear system with pivoted Gauss-Jordan elimination."""
    size = len(vector)
    augmented = [matrix[row][:] + [vector[row]] for row in range(size)]
    for column in range(size):
        pivot = max(range(column, size), key=lambda row: abs(augmented[row][column]))
        if abs(augmented[pivot][column]) < 1e-12:
            raise ValueError("Training features are singular; cannot fit the model")
        augmented[column], augmented[pivot] = augmented[pivot], augmented[column]
        divisor = augmented[column][column]
        for j in range(column, size + 1):
            augmented[column][j] /= divisor
        for row in range(size):
            if row == column:
                continue
            factor = augmented[row][column]
            for j in range(column, size + 1):
                augmented[row][j] -= factor * augmented[column][j]
    return [augmented[row][size] for row in range(size)]


def _fit(features: list[list[float]], targets: list[float]) -> list[float]:
    size = FEATURE_COUNT
    gram = [[0.0] * size for _ in range(size)]
    cross = [0.0] * size
    for row, target in zip(features, targets):
        for i, left in enumerate(row):
            cross[i] += left * target
            for j in range(i, size):
                gram[i][j] += left * row[j]
    for i in range(size):
        for j in range(i):
            gram[i][j] = gram[j][i]
    # Ridge regularization on all coefficients except the intercept.
    for i in range(1, size):
        gram[i][i] += 1.0
    return _solve(gram, cross)


def _predict(features: list[float], coefficients: list[float]) -> float:
    return max(0.0, min(9.0, sum(a * b for a, b in zip(features, coefficients))))


def train_model(*, force_download: bool = False, progress=None) -> dict[str, Any]:
    """Fetch GFZ history, evaluate a time-ordered holdout, and activate on success."""
    if progress:
        progress("Downloading the GFZ historical Kp archive…")
    archive, retrieved = _download_history(force=force_download)
    records = _read_records(archive)
    if len(records) < MIN_SAMPLES:
        raise ValueError(f"Need at least {MIN_SAMPLES:,} definitive Kp observations; found {len(records):,}.")

    samples: list[tuple[datetime, list[float], float, float]] = []
    interval = timedelta(hours=3)
    for i in range(9, len(records) - 1):
        stamp, _ = records[i]
        if records[i - 1][0] != stamp - interval or records[i + 1][0] != stamp + interval:
            continue
        prior = [value for _, value in records[i - 8:i + 1]]
        samples.append((stamp, _features(prior, stamp.hour), records[i + 1][1], records[i][1]))
    if len(samples) < MIN_SAMPLES:
        raise ValueError(f"Only {len(samples):,} continuous training examples were available.")

    split = int(len(samples) * 0.8)
    train_rows, test_rows = samples[:split], samples[split:]
    if progress:
        progress(f"Training on {len(train_rows):,} earlier examples; validating on {len(test_rows):,} later examples…")

    coefficients = _fit([row[1] for row in train_rows], [row[2] for row in train_rows])
    errors = [_predict(row[1], coefficients) - row[2] for row in test_rows]
    model_mae = sum(abs(error) for error in errors) / len(errors)
    model_rmse = math.sqrt(sum(error * error for error in errors) / len(errors))
    baseline_mae = sum(abs(row[3] - row[2]) for row in test_rows) / len(test_rows)
    improvement = (baseline_mae - model_mae) / baseline_mae if baseline_mae else 0.0
    validated = improvement >= MIN_IMPROVEMENT
    trained_at = datetime.now(timezone.utc)

    result = {
        "model": "SOLARIS Kp autoregression v1",
        "target": "Planetary Kp 3 hours after the latest observed interval",
        "source": "GFZ Potsdam definitive Kp archive (CC BY 4.0)",
        "source_url": GFZ_URL,
        "dataset_retrieved_at": retrieved.isoformat().replace("+00:00", "Z"),
        "training_start": records[0][0].isoformat().replace("+00:00", "Z"),
        "training_end": records[-1][0].isoformat().replace("+00:00", "Z"),
        "training_observations": len(records),
        "training_examples": len(train_rows),
        "validation_examples": len(test_rows),
        "validation_mae": model_mae,
        "validation_rmse": model_rmse,
        "persistence_baseline_mae": baseline_mae,
        "improvement_over_baseline": improvement,
        "holdout_fraction": 0.2,
        "coefficients": coefficients,
        "feature_count": FEATURE_COUNT,
        "trained_at": trained_at.isoformat().replace("+00:00", "Z"),
        "validated": validated,
        "activated": validated,
    }
    if validated:
        for candidate_path in (MODEL_PATH, TEMP_MODEL_PATH):
            try:
                candidate_path.parent.mkdir(parents=True, exist_ok=True)
                temp_path = candidate_path.with_suffix(".tmp")
                temp_path.write_text(json.dumps(result, indent=2), encoding="utf-8")
                os.replace(temp_path, candidate_path)
                break
            except OSError:
                continue
    if progress:
        progress(
            "Model validated and activated." if validated else
            "Model did not beat the persistence baseline enough; it was not activated."
        )
    return result


def load_model() -> dict[str, Any] | None:
    for candidate_path in (MODEL_PATH, TEMP_MODEL_PATH, BUNDLED_MODEL_PATH):
        try:
            if not candidate_path.is_file():
                continue
            model = json.loads(candidate_path.read_text(encoding="utf-8"))
            if model.get("validated") and model.get("activated") and len(model.get("coefficients", [])) == FEATURE_COUNT:
                return model
        except (OSError, ValueError, TypeError):
            continue
    return None


def predict_next_kp(series: list[dict[str, Any]], model: dict[str, Any]) -> dict[str, Any]:
    points = []
    for item in series:
        try:
            stamp = datetime.fromisoformat(str(item["time"]).replace("Z", "+00:00")).astimezone(timezone.utc)
            value = float(item["value"])
        except (KeyError, TypeError, ValueError):
            continue
        if math.isfinite(value) and 0 <= value <= 9:
            points.append((stamp, value))
    points.sort(key=lambda item: item[0])
    points = points[-9:]
    if len(points) < 9:
        raise ValueError("At least nine consecutive 3-hour Kp observations are needed for this forecast.")
    if any(points[i][0] - points[i - 1][0] != timedelta(hours=3) for i in range(1, len(points))):
        raise ValueError("The recent Kp history has a gap; refresh the NOAA data before forecasting.")
    now = datetime.now(timezone.utc)
    if (now - points[-1][0]).total_seconds() > 6 * 3600:
        raise ValueError("The latest Kp observation is over six hours old; a fresh input is required.")
    predicted = round(_predict(_features([value for _, value in points], points[-1][0].hour), model["coefficients"]), 1)
    target_time = points[-1][0] + timedelta(hours=3)
    return {
        "value": predicted,
        "unit": "Kp",
        "valid_from": target_time.isoformat().replace("+00:00", "Z"),
        "valid_to": (target_time + timedelta(hours=3)).isoformat().replace("+00:00", "Z"),
        "input_observed_at": points[-1][0].isoformat().replace("+00:00", "Z"),
    }


def backtest_recent_series(series: list[dict[str, Any]], model: dict[str, Any]) -> list[dict[str, Any]]:
    """Compute one-step-ahead model predictions over consecutive 3-hour Kp points."""
    points = []
    for item in series:
        try:
            stamp = datetime.fromisoformat(str(item["time"]).replace("Z", "+00:00")).astimezone(timezone.utc)
            value = float(item["value"])
        except (KeyError, TypeError, ValueError):
            continue
        if math.isfinite(value) and 0 <= value <= 9:
            points.append((stamp, value))
    points.sort(key=lambda item: item[0])
    if len(points) < 10:
        return []
    interval = timedelta(hours=3)
    comparison: list[dict[str, Any]] = []
    coefficients = model.get("coefficients", [])
    if len(coefficients) != FEATURE_COUNT:
        return []
    for i in range(9, len(points)):
        window = points[i - 9:i + 1]
        if any(window[j][0] - window[j - 1][0] != interval for j in range(1, len(window))):
            continue
        prior = [val for _, val in window[:-1]]
        pred = round(_predict(_features(prior, window[-2][0].hour), coefficients), 2)
        comparison.append({
            "time": window[-1][0].isoformat().replace("+00:00", "Z"),
            "actual": round(window[-1][1], 2),
            "predicted": pred,
        })
    return comparison


def training_status() -> dict[str, Any]:
    with _job_lock:
        return dict(_job)


def start_training() -> tuple[bool, dict[str, Any]]:
    global _job
    with _job_lock:
        if _job.get("status") == "RUNNING":
            return False, dict(_job)
        _job = {"status": "RUNNING", "message": "Starting Kp model training…", "started_at": datetime.now(timezone.utc).isoformat()}

    def update(message: str) -> None:
        with _job_lock:
            _job["message"] = message

    def work() -> None:
        global _job
        try:
            result = train_model(progress=update)
            with _job_lock:
                _job = {"status": "COMPLETE" if result["activated"] else "NOT_ACTIVATED", "message": "Training complete.", "result": result}
        except Exception as exc:
            logger.exception("Kp model training failed")
            with _job_lock:
                _job = {"status": "ERROR", "message": str(exc)}

    threading.Thread(target=work, name="solaris-kp-model-training", daemon=True).start()
    return True, training_status()
