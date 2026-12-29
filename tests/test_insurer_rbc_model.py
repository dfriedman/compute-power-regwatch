import copy
import unittest

from scripts import model_audit_harness as mah
from scripts import model_insurer_rbc as mrbc


class TestInsurerRbcModel(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.doc = mrbc.load_schedule_d()

    def test_zero_shock_exact_identity(self) -> None:
        for scope in mrbc.INSURER_SCOPES:
            res = mrbc.compute_insurer_rbc_model(
                self.doc,
                {
                    "insurerScope": scope,
                    "migrationNotches": 0,
                    "plrExtraNotches": 0,
                    "spreadWideningBps": 0.0,
                    "extensionSharePct": 0.0,
                    "applyObservedQ3Migrations": False,
                },
            )
            self.assertEqual(res["statutoryCapital"]["deltaC1M"], 0.0)
            self.assertEqual(res["economicMtm"]["totalMtmLossM"], 0.0)
            self.assertEqual(res["statutoryCapital"]["naic6CarryWritedownM"], 0.0)
            self.assertEqual(res["verdict"]["status"], "baseline_filed")

    def test_filed_vol1_balance_sheets_and_synthetic_null_guard(self) -> None:
        pica = mrbc.compute_insurer_rbc_model(
            self.doc,
            {"insurerScope": "prudential_pica", "migrationNotches": 2, "spreadWideningBps": 150.0},
        )
        bs = pica["balanceSheetContext"]
        self.assertAlmostEqual(bs["surplusM"], 15909.28, places=2)
        self.assertAlmostEqual(bs["avrM"], 5247.16, places=2)
        self.assertAlmostEqual(bs["totalBondsM"], 85760.16, places=2)

        all_res = mrbc.compute_insurer_rbc_model(self.doc, mrbc.SCENARIO_PRESETS["two_notch_extension"]["inputs"])
        self.assertAlmostEqual(all_res["balanceSheetContext"]["tacDrainPctOfSurplus"], 0.18, places=2)
        self.assertAlmostEqual(all_res["balanceSheetContext"]["mtmLossPctOfSurplus"], 2.03, places=2)

        # Synthetic undisclosed-surplus insurer test (strict null + matched numerator/denominator)
        synth_doc = copy.deepcopy(self.doc)
        for ins in synth_doc["insurers"]:
            if ins["id"] == "prudential_pica":
                ins["surplusM"] = None
                ins["surplusPlusAvrM"] = None
                ins["totalBondsM"] = None
        synth_pica = mrbc.compute_insurer_rbc_model(
            synth_doc,
            {"insurerScope": "prudential_pica", "migrationNotches": 2, "spreadWideningBps": 150.0},
        )
        self.assertIsNone(synth_pica["balanceSheetContext"]["surplusM"])
        self.assertIsNone(synth_pica["balanceSheetContext"]["tacDrainPctOfSurplus"])
        self.assertIsNone(synth_pica["balanceSheetContext"]["mtmLossPctOfSurplus"])

    def test_post_ard_amortization_profiles_and_strict_subtier_parser(self) -> None:
        ext_vals = []
        for mode in ("amort_10yr", "amort_15yr", "amort_20yr", "amort_30yr", "bullet_upper_bound"):
            res = mrbc.compute_insurer_rbc_model(
                self.doc,
                {**mrbc.SCENARIO_PRESETS["two_notch_extension"]["inputs"], "postArdAmortMode": mode},
            )
            ext_vals.append(res["economicMtm"]["extensionPenaltyMtmM"])
        for a, b in zip(ext_vals, ext_vals[1:]):
            self.assertLessEqual(a, b)
        self.assertAlmostEqual(ext_vals[-1], 451.62, places=2)

        for bad in ("5*GI", "5GI", "1", "", None):
            with self.assertRaises(ValueError):
                mrbc.normalize_subtier(bad)

    def test_naic6_carry_writedown_and_lr030_bsf_tax(self) -> None:
        res = mrbc.compute_insurer_rbc_model(
            self.doc,
            {"insurerScope": "metlife_mlic", "migrationNotches": 5, "spreadWideningBps": 400.0, "bsfMultiplier": 1.30},
        )
        self.assertGreater(res["portfolio"]["naic6AfterBacvM"], 0.0)
        self.assertGreater(res["statutoryCapital"]["naic6CarryWritedownM"], 0.0)
        naic6_rows = [r for r in res["positions"] if r["stressedSubtier"] == "6"]
        self.assertTrue(len(naic6_rows) >= 4)
        for row in naic6_rows:
            exp_post = row["stressedCarriedBacvM"] * (0.30 * 0.79 + 0.30 * 0.30 * 0.832)
            self.assertAlmostEqual(row["stressedC1PostM"], exp_post, places=3)

    def test_q3_observed_migrations_and_csv_exporters(self) -> None:
        mlic_q3 = mrbc.compute_insurer_rbc_model(
            self.doc,
            {
                "insurerScope": "metlife_mlic",
                "migrationNotches": 0,
                "spreadWideningBps": 0.0,
                "extensionSharePct": 0.0,
                "applyObservedQ3Migrations": True,
            },
        )
        self.assertEqual(mlic_q3["q3MigrationsAppliedCount"], 2)
        pcsv = mrbc.positions_to_csv(mlic_q3)
        ccsv = mrbc.insurer_comparison_to_csv(mlic_q3)
        self.assertTrue(pcsv.startswith("insurerId,insurer,cusip"))
        self.assertTrue(ccsv.startswith("insurerId,shortLabel,positionCount"))

    def test_harness_audit_insurer_rbc(self) -> None:
        rep = mah.run_model_audit("insurer_rbc", fuzz_cases=200, seed=42)
        self.assertTrue(rep["overallPassed"], f"Harness failures: {rep}")


if __name__ == "__main__":
    unittest.main()
