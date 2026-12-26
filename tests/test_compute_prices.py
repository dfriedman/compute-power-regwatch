import json
import tempfile
import unittest
from pathlib import Path

from scripts.collect_compute_prices import (
    collect_compute_prices,
    compute_series_stats,
    merge_series,
    parse_series_from_html,
)
from scripts.validate import validate_compute_prices

ROOT_DIR = Path(__file__).resolve().parent.parent
PRICES_PATH = ROOT_DIR / "data" / "compute_prices.json"


class ComputePricesCollectorTests(unittest.TestCase):
    def test_parse_series_from_escaped_rsc_html(self) -> None:
        sample = (
            'junk {\\"date\\":\\"2026-12-20\\",\\"price\\":3.10},'
            '{\\"date\\":\\"2026-12-21\\",\\"price\\":3.14},'
            '{\\"date\\":\\"2026-12-22\\",\\"price\\":3.18},'
            '{\\"date\\":\\"2026-12-23\\",\\"price\\":3.15},'
            '{\\"date\\":\\"2026-12-24\\",\\"price\\":3.12}'
            ' other {\\"date\\":\\"2026-12-20\\",\\"price\\":7.10},'
            '{\\"date\\":\\"2026-12-21\\",\\"price\\":7.15},'
            '{\\"date\\":\\"2026-12-22\\",\\"price\\":7.22},'
            '{\\"date\\":\\"2026-12-23\\",\\"price\\":7.30},'
            '{\\"date\\":\\"2026-12-24\\",\\"price\\":7.34}'
        )
        h = parse_series_from_html(sample, expected_min=0.8, expected_max=5.2)
        b = parse_series_from_html(sample, expected_min=4.5, expected_max=18.0)
        self.assertEqual(len(h), 5)
        self.assertEqual(h[-1]["price"], 3.12)
        self.assertEqual(len(b), 5)
        self.assertEqual(b[-1]["price"], 7.34)

    def test_merge_preserves_history_and_rejects_outliers(self) -> None:
        old = [{"date": "2026-11-26", "price": 2.95}, {"date": "2026-11-27", "price": 3.00}]
        new = [
            {"date": "2026-11-27", "price": 3.02},
            {"date": "2026-12-25", "price": 3.12},
            {"date": "2026-12-26", "price": 999.0},
        ]
        merged = merge_series(old, new)
        self.assertEqual([r["date"] for r in merged], ["2026-11-26", "2026-11-27", "2026-12-25"])
        self.assertEqual(merged[1]["price"], 3.02)

    def test_live_dataset_validates_and_stale_fallback_preserves_data(self) -> None:
        self.assertTrue(PRICES_PATH.exists(), "data/compute_prices.json must exist")
        doc = json.loads(PRICES_PATH.read_text(encoding="utf-8"))
        self.assertEqual(validate_compute_prices(doc), [])
        self.assertGreaterEqual(len(doc["series"]["h100"]), 20)
        self.assertGreaterEqual(len(doc["series"]["b200"]), 20)
        self.assertIsNotNone(doc["latest"]["h100"]["change30dPct"])
        self.assertIsNotNone(doc["latest"]["b200"]["change30dPct"])

        # Stale fallback against an empty local dir preserves cached data cleanly
        with tempfile.TemporaryDirectory() as td:
            cached = Path(td) / "compute_prices.json"
            cached.write_text(json.dumps(doc), encoding="utf-8")
            empty_dir = Path(td) / "empty"
            empty_dir.mkdir()
            res = collect_compute_prices(output_path=cached, data_dir=ROOT_DIR / "data", from_local_dir=empty_dir, allow_stale=True)
            self.assertTrue(res["stale"])
            self.assertEqual(len(res["series"]["h100"]), len(doc["series"]["h100"]))


if __name__ == "__main__":
    unittest.main()
