import unittest
from unittest.mock import patch

from app import create_app
from database.db import db


class TestConfig:
    TESTING = True
    SECRET_KEY = "test-key"
    SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"
    NASA_API_KEY = "DEMO_KEY"


def sample_dashboard():
    point = {"value": 2.5, "unit": "nT", "source": "NOAA fixture", "observed_at": "2026-11-24T11:00:00Z", "retrieved_at": "2026-11-24T11:01:00Z", "status": "CONNECTED", "error": None, "series": []}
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


class RouteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app(TestConfig)
        cls.client = cls.app.test_client()

    @classmethod
    def tearDownClass(cls):
        db.engine.dispose()

    def test_health_reports_backend_and_database(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["sources"]["backend"]["status"], "CONNECTED")
        self.assertEqual(response.json["sources"]["database"]["status"], "CONNECTED")

    @patch("routes.dashboard.make_dashboard", side_effect=lambda *_args, **_kwargs: sample_dashboard())
    def test_dashboard_persists_and_returns_observations(self, _mock):
        response = self.client.get("/api/dashboard")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["measurements"]["xray"]["source"], "NOAA fixture")
        history = self.client.get("/api/history/xray")
        self.assertEqual(history.status_code, 200)
        self.assertEqual(len(history.json["items"]), 1)
        self.assertEqual(history.json["items"][0]["unit"], "W/m²")

    @patch("routes.dashboard.kp_model.load_model", return_value=None)
    def test_prediction_does_not_claim_an_untrained_forecast(self, _model):
        response = self.client.get("/api/predictions")
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json["prediction"])
        self.assertEqual(response.json["model_status"], "NOT TRAINED")

    def test_navigation_pages_exist(self):
        for page in ("events", "analytics", "predictions", "cme", "earth-impact", "settings"):
            with self.subTest(page=page):
                self.assertEqual(self.client.get(f"/{page}").status_code, 200)

    def test_unknown_history_product_is_rejected(self):
        self.assertEqual(self.client.get("/api/history/not-a-product").status_code, 404)


if __name__ == "__main__":
    unittest.main()
