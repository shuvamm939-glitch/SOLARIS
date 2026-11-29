"""Application configuration for SOLARIS."""

import logging
import os
from pathlib import Path
import secrets
import tempfile

logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parent
INSTANCE_DIR = (PROJECT_ROOT / "instance").resolve()

def _is_serverless_or_prod() -> bool:
    if (
        os.environ.get("VERCEL")
        or os.environ.get("VERCEL_ENV")
        or os.environ.get("PRODUCTION")
        or os.environ.get("AWS_LAMBDA_FUNCTION_NAME")
    ):
        return True
    try:
        test_file = PROJECT_ROOT / ".write_test"
        test_file.touch()
        test_file.unlink()
        return False
    except OSError:
        return True


_IS_PRODUCTION = _is_serverless_or_prod()

_DEV_SECRET = "development-only-change-me"


def _secret_key() -> str:
    key = os.environ.get("SOLARIS_SECRET_KEY", "")
    if key:
        return key
    if _IS_PRODUCTION:
        logger.warning(
            "SOLARIS_SECRET_KEY not set in production. Using a secure random secret key. "
            "For persistent sessions across cold starts, set SOLARIS_SECRET_KEY in Vercel Project Settings."
        )
        return secrets.token_hex(32)
    return _DEV_SECRET


def _database_uri() -> str:
    uri = os.environ.get("SOLARIS_DATABASE_URI", "")
    if uri:
        # Detect installed PostgreSQL driver dynamically
        prefix = "postgresql"
        try:
            import psycopg  # noqa: F401
            prefix = "postgresql+psycopg"
        except (ImportError, Exception):
            try:
                import psycopg2  # noqa: F401
                prefix = "postgresql+psycopg2"
            except (ImportError, Exception):
                try:
                    import pg8000  # noqa: F401
                    prefix = "postgresql+pg8000"
                except (ImportError, Exception):
                    prefix = "postgresql"

        if uri.startswith("postgres://"):
            uri = f"{prefix}://" + uri[len("postgres://"):]
        elif uri.startswith("postgresql://") and not uri.startswith("postgresql+"):
            uri = f"{prefix}://" + uri[len("postgresql://"):]
        return uri
    if _IS_PRODUCTION:
        # On Vercel serverless without an external DB, fall back to an absolute /tmp path
        tmp_db = (Path(tempfile.gettempdir()).resolve() / "solaris.db").as_posix()
        return f"sqlite:///{tmp_db}"
    # Default: local SQLite (safe for development)
    return f"sqlite:///{(INSTANCE_DIR / 'solaris.db').as_posix()}"


class Config:
    # Security
    SECRET_KEY: str = _secret_key()
    SESSION_COOKIE_HTTPONLY: bool = True
    SESSION_COOKIE_SAMESITE: str = "Lax"
    # Enable Secure cookie only when served over HTTPS (Vercel always uses HTTPS)
    SESSION_COOKIE_SECURE: bool = _IS_PRODUCTION
    PERMANENT_SESSION_LIFETIME: int = 3600  # 1 hour

    # Database
    SQLALCHEMY_DATABASE_URI: str = _database_uri()

    # NASA integration
    NASA_API_KEY: str = os.environ.get("NASA_API_KEY", "DEMO_KEY")
    NASA_DONKI_BASE_URL: str = os.environ.get(
        "NASA_DONKI_BASE_URL", "https://ccmc.gsfc.nasa.gov/DONKI-API/get"
    )

    # Admin token for protected endpoints (e.g. /api/predictions/train)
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
