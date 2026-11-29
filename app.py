"""SOLARIS Flask application entry point."""

from __future__ import annotations

import logging
import os
import sys
import tempfile
import traceback
from pathlib import Path

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

class VercelPathFixMiddleware:
    """Restores the original requested path if Vercel internal rewrites alter it."""

    def __init__(self, wsgi_app):
        self.wsgi_app = wsgi_app

    def __call__(self, environ, start_response):
        path_info = environ.get("PATH_INFO", "")
        original = (
            environ.get("HTTP_X_FORWARDED_URI")
            or environ.get("HTTP_X_ORIGINAL_URI")
            or environ.get("HTTP_X_ORIGINAL_URL")
            or environ.get("RAW_URI")
        )
        if original:
            original = original.split("?")[0]
            if original and original not in ("/api/index.py", "/api/index", "/api"):
                environ["PATH_INFO"] = original
        elif path_info in ("/api/index.py", "/api/index", "/api"):
            environ["PATH_INFO"] = "/"
        return self.wsgi_app(environ, start_response)


try:
    from flask import Flask, jsonify
    from dotenv import load_dotenv

    load_dotenv(PROJECT_ROOT / ".env", override=False)

    from config import Config, INSTANCE_DIR, _IS_PRODUCTION
    from database.db import db
    from database import models  # noqa: F401 - register ORM tables before create_all
    from routes.dashboard import dashboard_bp
    from routes.iss import iss_bp

    def create_app(config_object: type[Config] = Config) -> Flask:
        if _IS_PRODUCTION:
            instance_dir = Path(tempfile.gettempdir()).resolve() / "solaris_instance"
        else:
            instance_dir = INSTANCE_DIR.resolve()

        try:
            instance_dir.mkdir(parents=True, exist_ok=True)
        except OSError:
            instance_dir = Path(tempfile.gettempdir()).resolve() / "solaris_instance"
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
    application = app
    handler = app

except Exception as startup_error:
    tb = traceback.format_exc()
    logger.exception("CRITICAL STARTUP ERROR in app.py: %s", startup_error)

    from flask import Flask, Response

    fallback = Flask("solaris_fallback")

    @fallback.route("/", defaults={"path": ""})
    @fallback.route("/<path:path>")
    def diagnostic_fallback(path):
        html = f"""<!DOCTYPE html>
<html>
<head><title>SOLARIS Deployment Diagnostic</title></head>
<body style="background:#111;color:#eee;font-family:monospace;padding:24px;">
<h2 style="color:#ff6b6b;">SOLARIS Vercel Startup Diagnostic</h2>
<p>An exception occurred while loading the application:</p>
<pre style="background:#222;padding:16px;border-radius:8px;border:1px solid #444;color:#ff8787;overflow-x:auto;">{tb}</pre>
</body>
</html>"""
        return Response(html, status=500, mimetype="text/html")

    app = fallback
    application = fallback
    handler = fallback


if __name__ == "__main__":
    port = int(os.getenv("FLASK_RUN_PORT", 5050))
    host = os.getenv("FLASK_RUN_HOST", "127.0.0.1")
    debug = os.getenv("FLASK_DEBUG", "0") not in ("0", "false", "False", "")
    app.run(host=host, port=port, debug=debug)
