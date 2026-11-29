"""SOLARIS Flask application entry point."""

import os
from pathlib import Path

from flask import Flask
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env", override=False)

from config import Config, INSTANCE_DIR, PROJECT_ROOT
from database.db import db
from database import models  # noqa: F401 - register ORM tables before create_all
from routes.dashboard import dashboard_bp
from routes.iss import iss_bp


def create_app(config_object: type[Config] = Config) -> Flask:
    app = Flask(__name__, instance_path=str(INSTANCE_DIR), instance_relative_config=True)
    app.config.from_object(config_object)
    INSTANCE_DIR.mkdir(parents=True, exist_ok=True)

    db.init_app(app)

    # Only create tables for SQLite (local dev).
    # PostgreSQL tables must be managed via migration (see DEPLOYMENT.md).
    with app.app_context():
        uri = app.config.get("SQLALCHEMY_DATABASE_URI", "")
        if uri.startswith("sqlite"):
            db.create_all()

    app.register_blueprint(dashboard_bp)
    app.register_blueprint(iss_bp)

    return app


app = create_app()


if __name__ == "__main__":
    port = int(os.getenv("FLASK_RUN_PORT", 5050))
    host = os.getenv("FLASK_RUN_HOST", "127.0.0.1")
    debug = os.getenv("FLASK_DEBUG", "0") not in ("0", "false", "False", "")
    app.run(host=host, port=port, debug=debug)
