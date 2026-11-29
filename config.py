"""Application configuration for SOLARIS."""

import os
import secrets
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
INSTANCE_DIR = PROJECT_ROOT / "instance"

_IS_PRODUCTION = os.environ.get("VERCEL") or os.environ.get("PRODUCTION")

# ─── Warn if a weak dev secret leaks into production ─────────────────────────
_DEV_SECRET = "development-only-change-me"


def _secret_key() -> str:
    key = os.environ.get("SOLARIS_SECRET_KEY", "")
    if key:
        return key
    if _IS_PRODUCTION:
        # Refuse to start in production without an explicit secret.
        raise RuntimeError(
            "SOLARIS_SECRET_KEY must be set in production. "
            "Generate one with: python -c \"import secrets; print(secrets.token_hex(32))\""
        )
    return _DEV_SECRET


def _database_uri() -> str:
    uri = os.environ.get("SOLARIS_DATABASE_URI", "")
    if uri:
        # Vercel/Neon sometimes provides postgres:// — SQLAlchemy needs postgresql://
        if uri.startswith("postgres://"):
            uri = "postgresql://" + uri[len("postgres://"):]
        return uri
    # Default: local SQLite (safe for development)
    return f"sqlite:///{(INSTANCE_DIR / 'solaris.db').as_posix()}"


class Config:
    # Security
    SECRET_KEY: str = _secret_key()
    SESSION_COOKIE_HTTPONLY: bool = True
    SESSION_COOKIE_SAMESITE: str = "Lax"
    # Enable Secure cookie only when served over HTTPS (Vercel always uses HTTPS)
    SESSION_COOKIE_SECURE: bool = bool(_IS_PRODUCTION)
    PERMANENT_SESSION_LIFETIME: int = 3600  # 1 hour

    # Database
    SQLALCHEMY_DATABASE_URI: str = _database_uri()

    # NASA integration
    NASA_API_KEY: str = os.environ.get("NASA_API_KEY", "DEMO_KEY")
    NASA_DONKI_BASE_URL: str = os.environ.get(
        "NASA_DONKI_BASE_URL", "https://ccmc.gsfc.nasa.gov/DONKI-API/get"
    )

    # Admin token for protected endpoints (e.g. /api/predictions/train)
    # Empty string means the endpoint is DISABLED in production.
    SOLARIS_ADMIN_TOKEN: str = os.environ.get("SOLARIS_ADMIN_TOKEN", "")

    # Flask
    JSON_SORT_KEYS: bool = False
    PROPAGATE_EXCEPTIONS: bool = False  # never expose tracebacks to public


class DevelopmentConfig(Config):
    DEBUG: bool = True
    SESSION_COOKIE_SECURE: bool = False


class TestingConfig(Config):
    TESTING: bool = True
    SECRET_KEY: str = "test-only-not-secret"
    SQLALCHEMY_DATABASE_URI: str = "sqlite:///:memory:"
    NASA_API_KEY: str = "DEMO_KEY"
    SOLARIS_ADMIN_TOKEN: str = "test-admin-token"
    SESSION_COOKIE_SECURE: bool = False
