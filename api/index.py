"""Vercel Serverless Function entry point for SOLARIS."""

from __future__ import annotations

import logging
import sys
from pathlib import Path

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("solaris.vercel")

# Ensure project root is in sys.path
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

try:
    from app import app as flask_app

    class VercelPathFixMiddleware:
        """Restores the original requested path when Vercel rewrites to /api/index.py."""

        def __init__(self, wsgi_app):
            self.wsgi_app = wsgi_app

        def __call__(self, environ, start_response):
            path_info = environ.get("PATH_INFO", "")
            if path_info in ("/api/index.py", "/api/index", "/api/"):
                # Use original matched path from Vercel edge header
                original = (
                    environ.get("HTTP_X_MATCHED_PATH")
                    or environ.get("HTTP_X_FORWARDED_URI")
                    or "/"
                )
                environ["PATH_INFO"] = original
            return self.wsgi_app(environ, start_response)

    flask_app.wsgi_app = VercelPathFixMiddleware(flask_app.wsgi_app)
    app = flask_app
    logger.info("SOLARIS Flask app loaded successfully for Vercel")
except Exception as exc:
    logger.exception("CRITICAL: Failed to import SOLARIS Flask app on Vercel: %s", exc)
    raise
