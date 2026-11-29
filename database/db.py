"""Small SQLAlchemy integration for Flask — works with SQLite and PostgreSQL."""

from __future__ import annotations

import logging

from flask import Flask, g
from sqlalchemy import create_engine, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

logger = logging.getLogger(__name__)


class Base(DeclarativeBase):
    """Base class for SOLARIS database models."""


class Database:
    """Creates a request-scoped SQLAlchemy session and manages its lifecycle.

    Supports both SQLite (local dev) and PostgreSQL (production / Vercel / Neon).
    Connection pooling is tuned for serverless execution where many short-lived
    processes may connect concurrently.
    """

    def __init__(self) -> None:
        self.engine = None
        self._session_factory = None

    def init_app(self, app: Flask) -> None:
        uri = app.config["SQLALCHEMY_DATABASE_URI"]
        is_sqlite = uri.startswith("sqlite")

        connect_args: dict = {}
        engine_kwargs: dict = {
            "pool_pre_ping": True,  # test connection liveness before checkout
        }

        if is_sqlite:
            connect_args["check_same_thread"] = False
        else:
            # PostgreSQL (Neon or cloud Postgres)
            # Ensure SSL is requested for remote PostgreSQL if not already in URI
            if "sslmode" not in uri and "localhost" not in uri and "127.0.0.1" not in uri:
                connect_args["sslmode"] = "require"

            engine_kwargs.update({
                "pool_size": 2,
                "max_overflow": 3,
                "pool_timeout": 20,
                "pool_recycle": 300,
            })

        if self.engine is not None:
            self.engine.dispose()

        self.engine = create_engine(uri, connect_args=connect_args, **engine_kwargs)
        self._session_factory = sessionmaker(bind=self.engine, expire_on_commit=False)

        @app.teardown_appcontext
        def remove_session(_error: BaseException | None = None) -> None:
            session = g.pop("solaris_db_session", None)
            if session is not None:
                session.close()

    @property
    def session(self) -> Session:
        """Return the current Flask application-context session."""
        if self._session_factory is None:
            raise RuntimeError("Database has not been initialized with a Flask app")
        if "solaris_db_session" not in g:
            g.solaris_db_session = self._session_factory()
        return g.solaris_db_session

    def create_all(self) -> None:
        """Create tables declared by registered models; safe to call repeatedly."""
        if self.engine is None:
            raise RuntimeError("Database has not been initialized with a Flask app")
        Base.metadata.create_all(self.engine)

    def health_check(self) -> bool:
        """Return True if a simple SELECT 1 succeeds."""
        try:
            with self.engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            return True
        except Exception:
            logger.exception("Database health check failed")
            return False


db = Database()
