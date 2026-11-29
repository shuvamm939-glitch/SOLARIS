"""SOLARIS Flask application entry point."""

from __future__ import annotations

import logging
import os
from pathlib import Path

from flask import Flask, jsonify
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env", override=False)

from config import Config, INSTANCE_DIR, PROJECT_ROOT
from database.db import db
from database import models  # noqa: F401 - register ORM tables before create_all
from routes.dashboard import dashboard_bp
from routes.iss import iss_bp

logger = logging.getLogger(__name__)


def create_app(config_object: type[Config] = Config) -> Flask:
    # On serverless platforms (e.g. Vercel), the project filesystem is read-only except /tmp
    is_vercel = bool(os.environ.get("VERCEL"))
    instance_path = "/tmp/instance" if is_vercel else str(INSTANCE_DIR)

    app = Flask(__name__, instance_path=instance_path, instance_relative_config=True)
    app.config.from_object(config_object)

    try:
        Path(instance_path).mkdir(parents=True, exist_ok=True)
    except OSError:
        pass

    db.init_app(app)

    # Initialize tables safely — never let a database hiccup crash application startup
    with app.app_context():
        try:
            db.create_all()
        except Exception as exc:
            logger.warning("Database table creation deferred or failed: %s", exc)

    app.register_blueprint(dashboard_bp)
    app.register_blueprint(iss_bp)

    @app.errorhandler(500)
    def handle_internal_error(err):
        logger.exception("Internal server error: %s", err)
        return jsonify(
            error="Internal server error",
            status="ERROR",
            message="An unexpected error occurred. Please check server logs."
        ), 500

    return app


app = create_app()


if __name__ == "__main__":
    port = int(os.getenv("FLASK_RUN_PORT", 5050))
    host = os.getenv("FLASK_RUN_HOST", "127.0.0.1")
    debug = os.getenv("FLASK_DEBUG", "0") not in ("0", "false", "False", "")
    app.run(host=host, port=port, debug=debug)
