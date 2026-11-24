"""Small SQLAlchemy integration for Flask."""

from flask import Flask, g
from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


class Base(DeclarativeBase):
    """Base class for SOLARIS database models."""


class Database:
    """Creates a request-scoped SQLAlchemy session and manages its lifecycle."""

    def __init__(self) -> None:
        self.engine = None
        self._session_factory = None

    def init_app(self, app: Flask) -> None:
        uri = app.config["SQLALCHEMY_DATABASE_URI"]
        connect_args = {"check_same_thread": False} if uri.startswith("sqlite:") else {}
        if self.engine is not None:
            self.engine.dispose()
        self.engine = create_engine(uri, connect_args=connect_args, pool_pre_ping=True)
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


db = Database()

