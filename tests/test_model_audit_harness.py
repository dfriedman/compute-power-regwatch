"""Unit tests for the reusable Financial Model Verification Harness and Stage 4 Bundle Packager."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts import build_model_redteam_bundle as bmrb  # noqa: E402
from scripts import model_audit_harness as mah  # noqa: E402
from scripts.build_redteam_bundle import check_instructions_blindness  # noqa: E402


class TestModelAuditHarnessPrimitives(unittest.TestCase):
    def test_recursive_parity_diff_detects_numeric_and_text_mismatches(self) -> None:
        a = {"num": 1.23, "status": "tight", "nested": [{"x": None, "flag": True}]}
        b = {"num": 1.23, "status": "tight", "nested": [{"x": None, "flag": True}]}
        self.assertEqual(mah.recursive_parity_diff(a, b), [])

        c = {"num": 1.24, "status": "sufficient", "nested": [{"x": 0.0, "flag": False}]}
        diffs = mah.recursive_parity_diff(a, c)
        self.assertGreaterEqual(len(diffs), 4)
        joined = "\n".join(diffs)
        self.assertIn("num", joined)
        self.assertIn("status", joined)
        self.assertIn("nested[0].x", joined)
        self.assertIn("nested[0].flag", joined)

    def test_null_leakage_guard_catches_zero_placeholder(self) -> None:
        bad = {"waterfall": {"totalCollateralRequiredM": 0.0, "lcOverflowM": None}}
        errs = mah.check_null_leakage(
            bad,
            is_unquantified=True,
            required_null_paths=("waterfall.totalCollateralRequiredM", "waterfall.lcOverflowM"),
        )
        self.assertEqual(len(errs), 1)
        self.assertIn("totalCollateralRequiredM", errs[0])

        good = {"waterfall": {"totalCollateralRequiredM": None, "lcOverflowM": None}}
        self.assertEqual(
            mah.check_null_leakage(
                good,
                is_unquantified=True,
                required_null_paths=("waterfall.totalCollateralRequiredM", "waterfall.lcOverflowM"),
            ),
            [],
        )

    def test_negative_cf_guard_blocks_fake_yield_gain(self) -> None:
        bad = {
            "proForma": {
                "leveredCfPreCollatM": -15.2,
                "leveredYieldPostCollatPct": -1.8,
                "equityYieldDragBps": -42.0,
                "equityYieldStatus": "positive_cf",
            }
        }
        errs = mah.check_negative_cf_guard(
            bad,
            pre_cf_path="proForma.leveredCfPreCollatM",
            guarded_null_paths=("proForma.leveredYieldPostCollatPct", "proForma.equityYieldDragBps"),
            status_path="proForma.equityYieldStatus",
            expected_status="negative_cf",
        )
        self.assertEqual(len(errs), 3)

        good = {
            "proForma": {
                "leveredCfPreCollatM": -15.2,
                "leveredYieldPostCollatPct": None,
                "equityYieldDragBps": None,
                "equityYieldStatus": "negative_cf",
            }
        }
        self.assertEqual(
            mah.check_negative_cf_guard(
                good,
                pre_cf_path="proForma.leveredCfPreCollatM",
                guarded_null_paths=("proForma.leveredYieldPostCollatPct", "proForma.equityYieldDragBps"),
                status_path="proForma.equityYieldStatus",
                expected_status="negative_cf",
            ),
            [],
        )

    def test_zero_headroom_utilization_lock(self) -> None:
        bad = {
            "waterfall": {
                "postCampusLcHeadroomM": 0.0,
                "lcEligibleCollateralM": 120.0,
                "bindingUtilPct": 35.7,
                "squeezeStatus": "sufficient",
            }
        }
        errs = mah.check_zero_headroom_utilization(
            bad,
            headroom_path="waterfall.postCampusLcHeadroomM",
            demand_path="waterfall.lcEligibleCollateralM",
            util_path="waterfall.bindingUtilPct",
            status_path="waterfall.squeezeStatus",
        )
        self.assertEqual(len(errs), 2)

        good = {
            "waterfall": {
                "postCampusLcHeadroomM": 0.0,
                "lcEligibleCollateralM": 120.0,
                "bindingUtilPct": 100.0,
                "squeezeStatus": "exhausted",
            }
        }
        self.assertEqual(
            mah.check_zero_headroom_utilization(
                good,
                headroom_path="waterfall.postCampusLcHeadroomM",
                demand_path="waterfall.lcEligibleCollateralM",
                util_path="waterfall.bindingUtilPct",
                status_path="waterfall.squeezeStatus",
            ),
            [],
        )

    def test_ui_css_coverage_enforces_exact_class_boundaries(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            ui_p = Path(td) / "mock_ui.js"
            css_p = Path(td) / "mock.css"
            ui_p.write_text('const x = el("input", "calc-input");\n', encoding="utf-8")
            # Prefix-only class (.calc-inputs-card) MUST NOT satisfy .calc-input
            css_p.write_text(".calc-inputs-card { padding: 1rem; }\n", encoding="utf-8")
            errs = mah.check_ui_css_coverage(ui_p, css_p)
            self.assertEqual(len(errs), 1)
            self.assertIn("calc-input", errs[0])

            css_p.write_text(".calc-inputs-card { padding: 1rem; }\n.calc-input { width: 100%; }\n", encoding="utf-8")
            self.assertEqual(mah.check_ui_css_coverage(ui_p, css_p), [])

    def test_ui_hygiene_requires_collapsible_60sec_guide(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            ui_p = Path(td) / "mock_model_ui.js"
            ui_p.write_text(
                'const link = "docs/model_verification_harness_explainer.md";\n',
                encoding="utf-8",
            )
            errs = mah.check_ui_hygiene_static(ui_p)
            self.assertTrue(any("60-second" in e for e in errs), f"Expected 60-second guide failure, got {errs}")

            ui_p.write_text(
                'const link = "docs/model_verification_harness_explainer.md";\n'
                'const guide = el("details", "shell-guide-drawer");\n'
                'guide.append(el("summary", "shell-guide-summary", "New to this model? Read the 60-second guide"));\n',
                encoding="utf-8",
            )
            self.assertEqual(mah.check_ui_hygiene_static(ui_p), [])


class TestPoweredShellModelHarnessIntegration(unittest.TestCase):
    def test_registry_and_blindness_gate(self) -> None:
        self.assertIn("powered_shell", mah.MODEL_REGISTRY)
        spec = mah.MODEL_REGISTRY["powered_shell"]
        leaks = check_instructions_blindness(spec.redteam_instructions)
        self.assertEqual(leaks, [], f"Instructions leaked target figures: {leaks}")

    def test_randomized_fuzz_parity_and_ui_hygiene(self) -> None:
        report = mah.run_model_audit("powered_shell", fuzz_cases=200, seed=123)
        self.assertTrue(report["overallPassed"], json.dumps(report["fuzzParityAndGuards"], indent=2))
        fuzz = report["fuzzParityAndGuards"]
        self.assertEqual(fuzz["casesRun"], 200)
        self.assertEqual(fuzz["parityMismatchCount"], 0)
        self.assertEqual(fuzz["invariantFailureCount"], 0)
        self.assertGreater(fuzz["coverage"]["fractionalTenorCases"], 20)
        self.assertGreater(fuzz["coverage"]["unquantifiedRuleCases"], 10)
        self.assertGreater(fuzz["coverage"]["negativeCfCases"], 5)
        self.assertTrue(report["uiHygiene"]["passed"], report["uiHygiene"]["failures"])

    def test_generic_stage4_bundle_builder_creates_valid_manifest_and_zip(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td) / "redteam_bundle_powered_shell_test"
            manifest = bmrb.build_model_bundle(
                "powered_shell",
                out_dir=out_dir,
                fuzz_cases=60,
                seed=7,
                make_zip=True,
            )
            self.assertEqual(manifest["instructionBlindnessLeaks"], 0)
            self.assertTrue(manifest["verificationOverallPassed"])
            self.assertEqual(manifest["fuzzCasesPassed"], 60)
            self.assertTrue((out_dir / "MANIFEST.json").exists())
            self.assertTrue((out_dir / "01_model_code" / "charts.js").exists())
            self.assertTrue((out_dir / "04_blind_extraction_template.json").exists())
            zip_path = Path(manifest["zipPath"])
            self.assertTrue(zip_path.exists())
            with zipfile.ZipFile(zip_path, "r") as zf:
                names = set(zf.namelist())
                self.assertIn("redteam_bundle_powered_shell_test/MANIFEST.json", names)
                self.assertIn("redteam_bundle_powered_shell_test/00_REDTEAM_INSTRUCTIONS.md", names)
                self.assertIn("redteam_bundle_powered_shell_test/03_verification_audit_report.json", names)


if __name__ == "__main__":
    unittest.main()
