"""SOLARIS Flask application entry point."""

from __future__ import annotations

import logging
import os
from pathlib import Path
import tempfile

from flask import Flask, jsonify
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env", override=False)

from config import Config, INSTANCE_DIR, PROJECT_ROOT
from database.db import db
from database import models  # noqa: F401 - register ORM tables before create_all
from routes.dashboard import dashboard_bp
from routes.iss import iss_bp

logger = logging.getLogger(__name__)


class VercelPathFixMiddleware:
    """Restores the original requested path if Vercel internal rewrites alter it."""

    def __init__(self, wsgi_app):
        self.wsgi_app = wsgi_app

    def __call__(self, environ, start_response):
        path_info = environ.get("PATH_INFO", "")
        if path_info in ("/api/index.py", "/api/index", "/api/index.py/"):
            original = (
                environ.get("HTTP_X_MATCHED_PATH")
                or environ.get("HTTP_X_FORWARDED_URI")
                or "/"
            )
            environ["PATH_INFO"] = original
        return self.wsgi_app(environ, start_response)


def create_app(config_object: type[Config] = Config) -> Flask:
    from config import _IS_PRODUCTION
    if _IS_PRODUCTION:
        instance_dir = (Path(tempfile.gettempdir()).resolve() / "solaris_instance")
    else:
        instance_dir = INSTANCE_DIR.resolve()

    try:
        instance_dir.mkdir(parents=True, exist_ok=True)
    except OSError:
        instance_dir = (Path(tempfile.gettempdir()).resolve() / "solaris_instance")
        try:
            instance_dir.mkdir(parents=True, exist_ok=True)
        except OSError:
            pass

    app = Flask(__name__, instance_path=str(instance_dir), instance_relative_config=True)
    app.config.from_object(config_object)

    db.init_app(app)

    # Initialize tables safely — never let a database hiccup crash application startup
    with app.app_context():
        try:
            db.create_all()
        except Exception as exc:
            logger.warning("Database table creation deferred or failed: %s", exc)

    app.register_blueprint(dashboard_bp)
    app.register_blueprint(iss_bp)

    app.wsgi_app = VercelPathFixMiddleware(app.wsgi_app)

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
