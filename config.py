"""Application configuration for SOLARIS."""

import os
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parent
INSTANCE_DIR = PROJECT_ROOT / "instance"


class Config:
    SECRET_KEY = os.environ.get("SOLARIS_SECRET_KEY", "development-only-change-me")
    SQLALCHEMY_DATABASE_URI = os.environ.get(
        "SOLARIS_DATABASE_URI", f"sqlite:///{(INSTANCE_DIR / 'solaris.db').as_posix()}"
    )
    NASA_API_KEY = os.environ.get("NASA_API_KEY", "DEMO_KEY")
    NASA_DONKI_BASE_URL = os.environ.get("NASA_DONKI_BASE_URL", "https://ccmc.gsfc.nasa.gov/DONKI-API/get")
    JSON_SORT_KEYS = False

