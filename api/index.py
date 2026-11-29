"""Vercel Serverless Function entry point for SOLARIS."""

from __future__ import annotations

import logging
import sys
import traceback
from pathlib import Path

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("solaris.vercel")

# Ensure project root is in sys.path
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

try:
    from app import app as flask_app
    app = flask_app
    application = app
    handler = app
    logger.info("SOLARIS Flask app loaded successfully for Vercel")
except Exception as exc:
    tb = traceback.format_exc()
    logger.exception("CRITICAL: Failed to import SOLARIS Flask app on Vercel: %s", exc)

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
