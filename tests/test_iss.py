import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from app import create_app
from backend.iss import service
from backend.iss.orbit import build_satrec, compute_trajectory, propagate_at
from backend.iss.pass_prediction import predict_passes
from database.db import db

SAMPLE_GP = {
    "OBJECT_NAME": "ISS (ZARYA)",
    "OBJECT_ID": "1998-067A",
    "EPOCH": "2026-11-24T10:17:34.946880",
    "MEAN_MOTION": 15.49573206,
    "ECCENTRICITY": 0.0007395,
    "INCLINATION": 51.6321,
    "RA_OF_ASC_NODE": 227.0974,
    "ARG_OF_PERICENTER": 60.4202,
    "MEAN_ANOMALY": 299.7523,
    "EPHEMERIS_TYPE": 0,
    "CLASSIFICATION_TYPE": "U",
    "NORAD_CAT_ID": 25544,
    "ELEMENT_SET_NO": 999,
    "REV_AT_EPOCH": 59659,
    "BSTAR": 9.8982e-5,
    "MEAN_MOTION_DOT": 5.116e-5,
    "MEAN_MOTION_DDOT": 0.0,
}


class TestConfig:
    TESTING = True
    SECRET_KEY = "iss-test-key"
    SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"
    NASA_API_KEY = "DEMO_KEY"


class IssOrbitTests(unittest.TestCase):
    def test_gp_validation_rejects_non_iss_or_missing_fields(self):
        with self.assertRaises(ValueError):
            service._validate_gp_record([])
        with self.assertRaises(ValueError):
            service._validate_gp_record([{**SAMPLE_GP, "NORAD_CAT_ID": 99999}])
        with self.assertRaises(ValueError):
            incomplete = dict(SAMPLE_GP)
            del incomplete["MEAN_MOTION"]
            service._validate_gp_record([incomplete])

    def test_sgp4_propagation_produces_realistic_iss_state(self):
        sat, line1, line2 = build_satrec(SAMPLE_GP)
        self.assertTrue(line1.startswith("1 25544U"))
        self.assertTrue(line2.startswith("2 25544"))
        pos = propagate_at(sat, datetime(2026, 11, 25, 0, 0, 0, tzinfo=timezone.utc))
        self.assertTrue(-52.5 <= pos["latitude"] <= 52.5)
        self.assertTrue(-180.0 <= pos["longitude"] <= 180.0)
        self.assertTrue(350.0 <= pos["altitude_km"] <= 460.0)
        self.assertTrue(7.4 <= pos["velocity_kms"] <= 7.9)

    def test_trajectory_splits_past_and_predicted_segments(self):
        sat, _, _ = build_satrec(SAMPLE_GP)
        center = datetime(2026, 11, 25, 0, 0, 0, tzinfo=timezone.utc)
        pts = compute_trajectory(sat, center, past_minutes=10, future_minutes=10, step_seconds=120)
        self.assertEqual(len(pts), 11)
        self.assertEqual(pts[0]["segment"], "past")
        self.assertEqual(pts[-1]["segment"], "predicted")

    def test_pass_prediction_computes_valid_passes_and_profile(self):
        sat, _, _ = build_satrec(SAMPLE_GP)
        start = datetime(2026, 11, 25, 0, 0, 0, tzinfo=timezone.utc)
        passes = predict_passes(sat, 28.6139, 77.2090, start=start, hours=48, min_elevation_deg=10.0)
        self.assertGreater(len(passes), 0)
        first = passes[0]
        self.assertGreaterEqual(first["max_elevation_deg"], 10.0)
        self.assertGreater(first["duration_sec"], 0)
        self.assertIn("elevation_profile", first)
        self.assertIn(first["visibility"], ("Visible (Naked-Eye)", "Daylight Overhead", "Eclipsed Overhead"))


class IssRouteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app(TestConfig)
        cls.client = cls.app.test_client()

    @classmethod
    def tearDownClass(cls):
        db.engine.dispose()

    def setUp(self):
        service.reset_cache()

    def test_iss_tracker_page_renders_and_sidebar_contains_link(self):
        home = self.client.get("/")
        self.assertEqual(home.status_code, 200)
        self.assertIn(b'href="/iss-tracker"', home.data)

        page = self.client.get("/iss-tracker")
        self.assertEqual(page.status_code, 200)
        self.assertIn(b"iss-tracker-root", page.data)
        self.assertIn(b"iss-tracker.css", page.data)

    @patch("backend.iss.service.fetch_gp_elements")
    def test_iss_api_endpoints_return_expected_payloads(self, mock_gp):
        from backend.iss.orbit import orbital_parameters
        sat, l1, l2 = build_satrec(SAMPLE_GP)
        mock_gp.return_value = {
            "status": "CONNECTED",
            "source": "CelesTrak GP (NORAD 25544)",
            "source_url": "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=JSON",
            "retrieved_at": "2026-11-25T00:00:00Z",
            "calculated_at": "2026-11-25T00:00:00Z",
            "epoch": "2026-11-24T10:17:34Z",
            "epoch_age_hours": 13.7,
            "stale": False,
            "error": None,
            "gp": SAMPLE_GP,
            "tle": {"line1": l1, "line2": l2},
            "parameters": orbital_parameters(SAMPLE_GP),
        }

        for endpoint in ("/api/iss/health", "/api/iss/elements", "/api/iss/position", "/api/iss/trajectory", "/api/iss/telemetry"):
            with self.subTest(endpoint=endpoint):
                res = self.client.get(endpoint)
                self.assertEqual(res.status_code, 200)
                self.assertEqual(res.json["status"], "CONNECTED")

        bad_passes = self.client.get("/api/iss/passes?lat=999&lon=0")
        self.assertEqual(bad_passes.status_code, 400)

        passes = self.client.get("/api/iss/passes?lat=28.6139&lon=77.2090")
        self.assertEqual(passes.status_code, 200)
        self.assertIn("passes", passes.json)

    @patch("backend.iss.service.requests.get")
    @patch("backend.iss.service.requests.head")
    def test_iss_cameras_endpoint_handles_official_stream(self, mock_head, mock_get):
        class FakeResp:
            status_code = 200
            text = '<title>Live High-Definition Views from the International Space Station - YouTube</title>"isLive":true,"videoId":"ROboUHfPUrU"'
            def raise_for_status(self): pass
        mock_get.return_value = FakeResp()
        mock_head.return_value = FakeResp()

        res = self.client.get("/api/iss/cameras")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json["status"], "CONNECTED")
        self.assertGreaterEqual(len(res.json["cameras"]), 2)
        self.assertIn("4QJEibrt9B8", res.json["cameras"][0]["embed_url"])
        self.assertIn("controls=0", res.json["cameras"][0]["embed_url"])
        self.assertTrue(any("ROboUHfPUrU" in cam["embed_url"] for cam in res.json["cameras"]))


if __name__ == "__main__":
    unittest.main()
