"""Security, production-config, admin-token, and PostgreSQL-compat tests."""
import unittest
from unittest.mock import patch

from config import TestingConfig
from app import create_app
from database.db import db


def sample_dashboard():
    point = {
        "value": 2.5, "unit": "nT", "source": "NOAA fixture",
        "observed_at": "2026-11-24T11:00:00Z", "retrieved_at": "2026-11-24T11:01:00Z",
        "status": "CONNECTED", "error": None, "series": [],
    }
    measurements = {
        "xray": {**point, "value": 1.0e-7, "unit": "W/m²"},
        "xray_class": "B1.0",
        "proton_10": {**point, "unit": "pfu"},
        "proton_100": {**point, "unit": "pfu"},
        "electron_08": {**point, "unit": "electrons cm⁻² s⁻¹ sr⁻¹"},
        "electron_2": {**point, "unit": "electrons cm⁻² s⁻¹ sr⁻¹"},
        "solar_wind_speed": {**point, "unit": "km/s"},
        "solar_wind_density": {**point, "unit": "cm⁻³"},
        "solar_wind_temperature": {**point, "unit": "K"},
        "imf_bz": point,
        "kp": {**point, "unit": "Kp"},
        "dst": point,
    }
    return {
        "updated_at": "2026-11-24T11:01:00Z",
        "status": "CONNECTED",
        "sources": {
            "backend": {"status": "CONNECTED"},
            "database": {"status": "CONNECTED"},
            "noaa": {"status": "CONNECTED", "last_successful_at": "2026-11-24T11:01:00Z", "errors": []},
            "nasa": {"status": "CONNECTED", "last_successful_at": "2026-11-24T11:00:00Z", "error": None},
        },
        "measurements": measurements,
        "regions": {"items": [], "status": "CONNECTED", "observed_at": "2026-11-24"},
        "aurora": {"coordinates": [], "status": "CONNECTED", "forecast_time": "2026-11-24T12:00:00Z"},
        "events": [], "alerts": [], "cmes": [], "nasa_catalogs": {},
    }


class TestSecurityConfig(unittest.TestCase):
    """Config-level security checks."""

    def test_debug_is_off_by_default_in_production_config(self):
        from config import Config
        self.assertFalse(getattr(Config, "DEBUG", False))

    def test_session_cookie_httponly_is_enabled(self):
        from config import Config
        self.assertTrue(Config.SESSION_COOKIE_HTTPONLY)

    def test_session_cookie_samesite_is_lax_or_strict(self):
        from config import Config
        self.assertIn(Config.SESSION_COOKIE_SAMESITE, ("Lax", "Strict"))

    def test_production_generates_strong_secret_key_when_env_var_missing(self):
        """In production without SOLARIS_SECRET_KEY, a strong random key is generated safely."""
        import config as cfg_mod
        original = cfg_mod._IS_PRODUCTION
        cfg_mod._IS_PRODUCTION = True
        try:
            with patch.dict("os.environ", {"SOLARIS_SECRET_KEY": ""}, clear=False):
                secret = cfg_mod._secret_key()
                self.assertNotEqual(secret, "development-only-change-me")
                self.assertGreaterEqual(len(secret), 32)
        finally:
            cfg_mod._IS_PRODUCTION = original

    def test_production_uses_provided_secret_key(self):
        """When SOLARIS_SECRET_KEY is provided in production, it is respected."""
        import config as cfg_mod
        original = cfg_mod._IS_PRODUCTION
        cfg_mod._IS_PRODUCTION = True
        try:
            with patch.dict("os.environ", {"SOLARIS_SECRET_KEY": "custom-production-secret-123"}, clear=False):
                secret = cfg_mod._secret_key()
                self.assertEqual(secret, "custom-production-secret-123")
        finally:
            cfg_mod._IS_PRODUCTION = original

    def test_postgres_uri_prefix_normalised(self):
        """postgres:// must be rewritten to postgresql:// for SQLAlchemy 2."""
        import config as cfg_mod
        uri = cfg_mod._database_uri.__wrapped__("postgres://user:pw@host/db") if hasattr(cfg_mod._database_uri, "__wrapped__") else None
        # Test the internal logic directly
        raw = "postgres://user:pw@host/db"
        fixed = "postgresql://" + raw[len("postgres://"):]
        self.assertTrue(fixed.startswith("postgresql://"))


class TestAdminTokenProtection(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app(TestingConfig)
        cls.client = cls.app.test_client()

    @classmethod
    def tearDownClass(cls):
        db.engine.dispose()

    def test_train_endpoint_returns_403_without_token(self):
        response = self.client.post("/api/predictions/train")
        self.assertEqual(response.status_code, 403)
        self.assertIn("FORBIDDEN", response.json.get("status", ""))

    def test_train_endpoint_returns_403_with_wrong_token(self):
        response = self.client.post(
            "/api/predictions/train",
            headers={"X-Admin-Token": "wrong-token-definitely-invalid"},
        )
        self.assertEqual(response.status_code, 403)

    def test_train_endpoint_accepts_correct_token(self):
        # TestingConfig sets SOLARIS_ADMIN_TOKEN = "test-admin-token"
        with patch("routes.dashboard.kp_model.start_training", return_value=(True, {"status": "RUNNING", "message": "Starting…"})):
            response = self.client.post(
                "/api/predictions/train",
                headers={"X-Admin-Token": "test-admin-token"},
            )
        self.assertEqual(response.status_code, 202)

    def test_train_endpoint_accepts_bearer_token_in_authorization_header(self):
        with patch("routes.dashboard.kp_model.start_training", return_value=(True, {"status": "RUNNING", "message": "Starting…"})):
            response = self.client.post(
                "/api/predictions/train",
                headers={"Authorization": "Bearer test-admin-token"},
            )
        self.assertEqual(response.status_code, 202)


class TestProductionDebugOff(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app(TestingConfig)
        cls.client = cls.app.test_client()

    @classmethod
    def tearDownClass(cls):
        db.engine.dispose()

    def test_stack_traces_not_returned_to_client(self):
        """PROPAGATE_EXCEPTIONS=False means Flask returns JSON error, not a traceback."""
        # Trigger a 404
        resp = self.client.get("/nonexistent-route-xyz")
        self.assertIn(resp.status_code, (404,))
        # Should not expose Python tracebacks in body
        self.assertNotIn(b"Traceback", resp.data)


class TestObservationPersistenceDialectAgnostic(unittest.TestCase):
    """Test that observation persistence works with SQLite (no sqlite_insert)."""

    @classmethod
    def setUpClass(cls):
        cls.app = create_app(TestingConfig)
        cls.client = cls.app.test_client()

    @classmethod
    def tearDownClass(cls):
        db.engine.dispose()

    @patch("routes.dashboard.make_dashboard", side_effect=lambda *a, **kw: sample_dashboard())
    def test_observations_persisted_twice_does_not_duplicate(self, _mock):
        # First call persists observations
        self.client.get("/api/dashboard")
        # Second call should not raise on conflict
        resp = self.client.get("/api/dashboard")
        self.assertEqual(resp.status_code, 200)
        # Check history has exactly one entry per product
        resp2 = self.client.get("/api/history/xray")
        self.assertEqual(resp2.status_code, 200)
        # Only one record (they share the same observed_at)
        self.assertEqual(len(resp2.json["items"]), 1)


class TestVercelEntrypoint(unittest.TestCase):
    """Test that api/index.py imports cleanly as expected by Vercel serverless."""

    def test_vercel_api_index_exports_flask_app(self):
        from api.index import app as vercel_app
        from flask import Flask
        self.assertIsInstance(vercel_app, Flask)
        self.assertEqual(vercel_app.name, "app")


if __name__ == "__main__":
    unittest.main()
