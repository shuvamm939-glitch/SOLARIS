import unittest
from datetime import datetime, timedelta, timezone

from backend.solar_data import normalize_alerts


class AlertFreshnessTests(unittest.TestCase):
    def test_expired_noaa_warning_is_not_reported_as_active(self):
        now = datetime.now(timezone.utc)
        issue = (now - timedelta(hours=1)).strftime("%Y-%m-%d %H:%M:%S")
        expiry = (now - timedelta(hours=1)).strftime("%Y %b %d %H%M UTC")
        rows = [{"product_id": "K04W", "issue_datetime": issue, "message": f"WARNING\nValid To: {expiry}"}]
        self.assertEqual(normalize_alerts(rows), [])

    def test_current_noaa_warning_is_kept_until_expiry(self):
        now = datetime.now(timezone.utc)
        issue = (now - timedelta(hours=1)).strftime("%Y-%m-%d %H:%M:%S")
        expiry = (now + timedelta(hours=1)).strftime("%Y %b %d %H%M UTC")
        rows = [{"product_id": "K04W", "issue_datetime": issue, "message": f"WARNING\nValid To: {expiry}"}]
        self.assertEqual(len(normalize_alerts(rows)), 1)


if __name__ == "__main__":
    unittest.main()
