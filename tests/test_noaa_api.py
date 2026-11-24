import unittest
from datetime import datetime, timezone

from backend.noaa_api import _status, parse_time, xray_class


class NOAAParsingTests(unittest.TestCase):
    def test_xray_class_boundaries(self):
        self.assertEqual(xray_class(1e-4), "X1.0")
        self.assertEqual(xray_class(2.5e-5), "M2.5")
        self.assertEqual(xray_class(3e-6), "C3.0")
        self.assertEqual(xray_class(1.2e-7), "B1.2")
        self.assertEqual(xray_class(None), "UNAVAILABLE")

    def test_timestamp_with_z_is_utc(self):
        parsed = parse_time("2026-11-24T11:54:00Z")
        self.assertEqual(parsed.isoformat(), "2026-11-24T11:54:00+00:00")

    def test_timestamp_without_zone_is_treated_as_utc(self):
        parsed = parse_time("2026-11-24T11:54:00")
        self.assertEqual(parsed.isoformat(), "2026-11-24T11:54:00+00:00")

    def test_invalid_timestamp_is_unavailable(self):
        self.assertIsNone(parse_time("not-a-timestamp"))

    def test_missing_measurement_is_unavailable_even_when_feed_is_cached(self):
        self.assertEqual(_status({"request_status": "CACHED"}, None, 900), "UNAVAILABLE")

    def test_fresh_cached_measurement_is_marked_cached(self):
        self.assertEqual(_status({"request_status": "CACHED"}, datetime.now(timezone.utc), 900), "CACHED")


if __name__ == "__main__":
    unittest.main()
