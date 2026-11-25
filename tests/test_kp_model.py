import unittest
from datetime import datetime, timedelta, timezone

from backend.kp_model import _features, _read_records, backtest_recent_series, predict_next_kp


class KpModelTests(unittest.TestCase):
    def test_training_parser_uses_only_definitive_gfz_rows(self):
        rows = """# SOURCE: GFZ
# LICENSE: CC BY 4.0
2024 01 01 00.0 01.50 0.00000 0.06250 3.333 18 1
2024 01 01 03.0 04.50 0.12500 0.18750 2.667 12 0
"""
        parsed = _read_records(rows)
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0][1], 3.333)

    def test_feature_builder_returns_expected_input_width(self):
        self.assertEqual(len(_features([float(i) for i in range(9)], 12)), 9)

    def test_prediction_requires_consecutive_fresh_kp_points(self):
        now = datetime.now(timezone.utc)
        latest = now.replace(hour=(now.hour // 3) * 3, minute=0, second=0, microsecond=0)
        series = [
            {"time": (latest - timedelta(hours=3 * offset)).isoformat(), "value": 2.0}
            for offset in reversed(range(9))
        ]
        model = {"coefficients": [0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]}
        forecast = predict_next_kp(series, model)
        self.assertEqual(forecast["value"], 2.0)
        self.assertEqual(forecast["unit"], "Kp")
        self.assertEqual(forecast["valid_to"], (latest + timedelta(hours=6)).isoformat().replace("+00:00", "Z"))

        series[-1]["time"] = (latest - timedelta(hours=6)).isoformat()
        with self.assertRaisesRegex(ValueError, "gap"):
            predict_next_kp(series, model)

    def test_backtest_recent_series_returns_actual_vs_predicted(self):
        latest = datetime(2026, 11, 24, 12, 0, tzinfo=timezone.utc)
        series = [
            {"time": (latest - timedelta(hours=3 * offset)).isoformat(), "value": 2.0 + (offset % 3) * 0.5}
            for offset in reversed(range(12))
        ]
        model = {"coefficients": [0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]}
        comparison = backtest_recent_series(series, model)
        self.assertEqual(len(comparison), 3)
        self.assertIn("actual", comparison[0])
        self.assertIn("predicted", comparison[0])


if __name__ == "__main__":
    unittest.main()
