"""SOLARIS Flask application entry point."""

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
    db.create_all()
    app.register_blueprint(dashboard_bp)
    app.register_blueprint(iss_bp)

    return app


app = create_app()


if __name__ == "__main__":
    import os
    port = int(os.getenv("FLASK_RUN_PORT", 5050))
    app.run(host="127.0.0.1", port=port, debug=app.config.get("DEBUG", False))

