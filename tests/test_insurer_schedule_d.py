import copy
import json
import unittest
from pathlib import Path

from scripts.build_insurer_schedule_d import verify_dataset
from scripts.validate import validate_insurer_schedule_d

ROOT_DIR = Path(__file__).resolve().parent.parent
DATASET_PATH = ROOT_DIR / "data" / "insurer_schedule_d.json"


class InsurerScheduleDTests(unittest.TestCase):
    def test_dataset_reconciles_exact_report07_totals(self) -> None:
        self.assertTrue(DATASET_PATH.exists(), "data/insurer_schedule_d.json must exist")
        self.assertEqual(verify_dataset(DATASET_PATH), [])

        doc = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
        self.assertEqual(validate_insurer_schedule_d(doc), [])

        s = doc["summary"]
        self.assertEqual(s["positionCount"], 127)
        self.assertEqual(s["insurerCount"], 3)
        self.assertAlmostEqual(s["bacvM"], 4237.88, places=2)
        self.assertAlmostEqual(s["fairValueM"], 4288.57, places=2)
        self.assertAlmostEqual(s["parM"], 4296.57, places=2)
        self.assertAlmostEqual(s["plrBacvM"], 488.48, places=2)
        self.assertEqual(s["plrCount"], 16)
        self.assertAlmostEqual(s["mat2045PlusPct"], 85.0, places=1)
        self.assertAlmostEqual(s["mat2045PlusExBeignetPct"], 77.7, places=1)
        self.assertAlmostEqual(s["neocloudGpuPct"], 1.13, places=2)

    def test_validator_rejects_tampered_summary_total(self) -> None:
        doc = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
        tampered = copy.deepcopy(doc)
        tampered["summary"]["bacvM"] = 9999.99
        errs = validate_insurer_schedule_d(tampered)
        self.assertTrue(any("bacvM" in e for e in errs), f"Expected reconciliation error, got {errs}")


if __name__ == "__main__":
    unittest.main()
