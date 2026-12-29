"""Unit & parity tests for Model #2: GPU SPV Amortization, Contract-Tail & Residual-Value Waterfall (v1.2)."""

from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts import model_gpu_spv as mgpu
from scripts.build_model_redteam_bundle import build_model_bundle
from scripts.build_redteam_bundle import check_instructions_blindness
from scripts.model_audit_harness import MODEL_REGISTRY, run_model_audit

REPO_ROOT = Path(__file__).resolve().parent.parent


class TestGpuSpvModel(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.deals_doc, cls.bdc_doc, cls.stress_doc = mgpu.load_datasets(REPO_ROOT / "data")

    def test_ddtl55_vs_ddtl45_recourse_renewal_call_and_filed_caps(self) -> None:
        r55 = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {"facilityId": "crwv_ddtl_55"})
        r45 = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {"facilityId": "crwv_ddtl_45"})

        # M1 & M3: DDTL 5.5 records 70% draw cap, defaults to 70% LTC, and funds $260M s.6.12(b) reserve
        self.assertEqual(r55["facility"]["filed"]["maxLtcFiledPct"], 70.0)
        self.assertEqual(r55["inputs"]["ltcPct"], 70.0)
        self.assertAlmostEqual(r55["sizing"]["initialDsraM"], 260.0, places=1)
        # C3 / A1 / A2 / A3: DDTL 5.5 base triggers s.2.09(b)(iii) renewal resizing prepayment (both pro-rata & strict inverse-order),
        # steps down reserve to $112.5M at Q12 expiry per s.2.20(e)(i), and restores >=1.35x tail DSCR
        self.assertGreater(r55["contractExpirySnapshot"]["renewalPrepayRequiredM"], 100.0)
        self.assertGreaterEqual(
            r55["contractExpirySnapshot"]["renewalPrepayInverseOrderM"],
            r55["contractExpirySnapshot"]["renewalPrepayRequiredM"],
        )
        self.assertAlmostEqual(r55["contractExpirySnapshot"]["dsraAtExpiryM"], 112.5, places=1)
        self.assertGreaterEqual(r55["waterfallSummary"]["minTailDscr"], 1.35)
        self.assertEqual(r55["waterfallSummary"]["stressStatus"], "holdco_guarantee_call")
        self.assertTrue(r55["facility"]["filed"]["pcvrFormulaRedacted"])
        self.assertTrue(all(r["pcvrTrap"] is None for r in r55["schedule"]))
        self.assertEqual(r55["maturityRecovery"]["spvLenderLossM"], 0.0)

        # B1: Distribution Condition (e) — ZERO equity distributions while DDTL 5.5 debt > $1.3B with sweep on
        for row in r55["schedule"]:
            if row["endDebtM"] > 1300.05:
                self.assertEqual(row["equityDistM"], 0.0, f"B1: Equity paid above $1.3B floor in Q{row['quarter']}")

        # p2: IREN dynamic benchmarkLabel preserves exact 5.96% fixed coupon
        r_iren = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {"facilityId": "iren_hw3"})
        self.assertIn("5.96%", r_iren["facility"]["filed"]["benchmarkLabel"])

        # n2: High balloon (60%) + severe tail haircut (90%) still restores >=1.35x via exact bisection
        r55_bal = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {
            "facilityId": "crwv_ddtl_55",
            "amortProfile": "partial_balloon",
            "balloonPct": 60.0,
            "tailRateHaircutPct": 90.0,
        })
        self.assertGreaterEqual(r55_bal["waterfallSummary"]["minTailDscr"], 1.35)

        # A6: Delay conserves 100% of customer prepayment (no vanishing $61.9M)
        r55_stress = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {
            "facilityId": "crwv_ddtl_55",
            "energizationDelayQuarters": 2,
            "tailRateHaircutPct": 60.0,
        })
        self.assertGreater(r55_stress["contractExpirySnapshot"]["renewalResizingCallM"], 0.0)
        self.assertEqual(r55_stress["waterfallSummary"]["stressStatus"], "holdco_guarantee_call")
        self.assertAlmostEqual(
            r55_stress["sizing"]["customerPrepaymentM"],
            r55_stress["sizing"]["cumDeferredRevAmortM"] + r55_stress["sizing"]["uncreditedPrepaymentLiabilityM"],
            places=1,
        )

        # DDTL 4.5 strict null for undisclosed 8-K terms and non-recourse SPV lender loss (0 HoldCo call)
        self.assertIsNone(r45["facility"]["filed"]["contractTermYrsFiled"])
        self.assertIsNone(r45["facility"]["filed"]["amortQuartersFiled"])
        self.assertIsNone(r45["facility"]["filed"]["cashTrapPcvrFiled"])
        self.assertIsNone(r45["facility"]["filed"]["equitySweepFloorFiledM"])
        self.assertEqual(r45["maturityRecovery"]["totalHoldcoCallsM"], 0.0)
        self.assertEqual(r45["contractExpirySnapshot"]["walkAwayHoldcoCallM"], 0.0)
        self.assertGreater(r45["contractExpirySnapshot"]["walkAwaySpvLossM"], 0.0)

    def test_c1_principal_arrears_block_equity_and_delay_never_reduces_loss(self) -> None:
        # C1 reproduction: DDTL 4.5 straight-line + 2Q delay must NEVER pay equity while principal is in arrears
        r_sl = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {
            "facilityId": "crwv_ddtl_45",
            "amortProfile": "straight_line",
            "energizationDelayQuarters": 2,
            "enableCashSweep": True,
        })
        for row in r_sl["schedule"]:
            if row["principalArrearsBalM"] > 0.01 or row["unpaidInterestBalM"] > 0.01:
                self.assertEqual(row["equityDistM"], 0.0, f"Equity paid while in arrears in Q{row['quarter']}")

        # C1 monotonicity: increasing delay on DDTL 4.5 defaults must NEVER reduce lender loss
        losses = []
        for d in (0, 1, 2, 3):
            rd = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {
                "facilityId": "crwv_ddtl_45",
                "energizationDelayQuarters": d,
            })
            losses.append(rd["maturityRecovery"]["spvLenderLossM"])
        for i in range(1, len(losses)):
            self.assertGreaterEqual(losses[i], losses[i - 1] - 0.1, f"Loss fell as delay rose: {losses}")

    def test_c2_breakeven_gpu_rate_feedback_reproduces_100x_dscr(self) -> None:
        # Feeding breakevenTailRate100x back into DDTL 4.5 and IREN termination MUST reproduce 1.00x minTailDscr
        for cfg in (
            {"facilityId": "crwv_ddtl_45"},
            {"facilityId": "iren_hw3", "anchorContractQuarters": 12, "tailRateHaircutPct": 55.0, "irenTrancheTerminated": True},
        ):
            r0 = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, cfg)
            be = r0["maturityRecovery"]["breakevenTailRate100x"]
            self.assertIsNotNone(be)
            hc_be = 100.0 * (1.0 - be / r0["inputs"]["contractedRatePerGpuHr"])
            r_back = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {**cfg, "tailRateHaircutPct": hc_be})
            self.assertAlmostEqual(r_back["waterfallSummary"]["minTailDscr"], 1.00, delta=0.02)

    def test_c4_and_m7_iren_explicit_termination_toggle_and_comparison_parity(self) -> None:
        # M7: Changing IREN anchor from 20Q to 19Q with toggle OFF keeps losses on SPV lenders (no 1Q cliff flip)
        r19_off = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {
            "facilityId": "iren_hw3",
            "anchorContractQuarters": 19,
            "contractedRatePerGpuHr": 1.50,
            "irenTrancheTerminated": False,
        })
        self.assertEqual(r19_off["maturityRecovery"]["totalHoldcoCallsM"], 0.0)

        # Toggle ON activates Parent Remarketing Guarantee and active comparison row matches headline (C4)
        cfg_term = {
            "facilityId": "iren_hw3",
            "anchorContractQuarters": 12,
            "tailRateHaircutPct": 55.0,
            "siliconEconomicLifeYrs": 3.5,
            "irenTrancheTerminated": True,
        }
        r_term = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, cfg_term)
        self.assertGreater(r_term["maturityRecovery"]["totalHoldcoCallsM"], 0.0)
        self.assertEqual(r_term["maturityRecovery"]["spvLenderLossM"], 0.0)
        comp = mgpu.run_facility_comparison(self.deals_doc, self.bdc_doc, cfg_term, active_result=r_term)
        iren_row = next(r for r in comp if r["facilityId"] == "iren_hw3")
        self.assertEqual(iren_row["rowBasis"], "active_scenario")
        self.assertEqual(iren_row["stressLabel"], r_term["waterfallSummary"]["stressLabel"])
        self.assertEqual(iren_row["totalClaimAtExpiryM"], r_term["contractExpirySnapshot"]["totalClaimAtExpiryM"])

    def test_m2_m4_m5_as_due_calls_no_fake_cash_trap_and_non_double_counted_shortfall(self) -> None:
        # M4: DDTL 5.5 with 18Q anchor (zero tail, zero breach) must NOT report Cash Trap even with sweep off
        r_clean = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {
            "facilityId": "crwv_ddtl_55",
            "anchorContractQuarters": 18,
            "enableCashSweep": False,
        })
        self.assertEqual(r_clean["waterfallSummary"]["cashTrapQuarters"], 0)
        self.assertEqual(r_clean["waterfallSummary"]["stressStatus"], "performing")

        # M2: Delay shock on DDTL 5.5 calls HoldCo as due during Q2 delay (no phantom unpaid interest carried to Q18)
        r_delay = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {
            "facilityId": "crwv_ddtl_55",
            "energizationDelayQuarters": 2,
            "tailRateHaircutPct": 60.0,
            "siliconEconomicLifeYrs": 3.0,
            "secondaryMarketHaircutPct": 45.0,
        })
        self.assertGreater(r_delay["waterfallSummary"]["cumInterimHoldcoCallsM"], 0.0)
        self.assertEqual(r_delay["waterfallSummary"]["endingUnpaidInterestM"], 0.0)
        self.assertEqual(r_delay["waterfallSummary"]["endingPrincipalArrearsM"], 0.0)

        # M5: Nebius bridge & IREN cumulative new shortfall never double-counts prior arrears
        r_iren = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {
            "facilityId": "iren_hw3",
            "anchorContractQuarters": 12,
            "tailRateHaircutPct": 55.0,
            "siliconEconomicLifeYrs": 3.5,
            "irenTrancheTerminated": True,
        })
        self.assertLessEqual(
            r_iren["waterfallSummary"]["cumNewCashShortfallM"],
            r_iren["maturityRecovery"]["unpaidClaimM"] + r_iren["waterfallSummary"]["cumInterestPaidM"] + 50.0,
        )

    def test_m12_malformed_inputs_and_csv_exact_parity_python_vs_js(self) -> None:
        # Malformed inputs parse identically in Python and JS (m12)
        bad_input = {"facilityId": "constructor", "sofrPct": "0x10", "ltcPct": "1_000", "enableCashSweep": "false", "dsraQuarters": [2]}
        py_bad = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, bad_input)
        self.assertEqual(py_bad["facility"]["id"], "crwv_ddtl_55")
        self.assertEqual(py_bad["inputs"]["sofrPct"], 4.25)
        self.assertEqual(py_bad["inputs"]["ltcPct"], 70.0)
        self.assertFalse(py_bad["inputs"]["enableCashSweep"])

        py_res = mgpu.compute_gpu_spv_model(self.deals_doc, self.bdc_doc, {"facilityId": "crwv_ddtl_55"})
        py_comp = mgpu.run_facility_comparison(self.deals_doc, self.bdc_doc, {"facilityId": "crwv_ddtl_55"}, active_result=py_res)
        py_sched_csv = mgpu.schedule_to_csv(py_res)
        py_comp_csv = mgpu.comparison_to_csv(py_comp)

        js_path = (REPO_ROOT / "js" / "gpu_spv_model.js").as_posix()
        deals_path = (REPO_ROOT / "data" / "credit_deals.json").as_posix()
        bdc_path = (REPO_ROOT / "data" / "bdc_private_credit.json").as_posix()
        script = (
            f"import fs from 'node:fs';\n"
            f"import {{ pathToFileURL }} from 'node:url';\n"
            f"const mod = await import(pathToFileURL({json.dumps(js_path)}).href);\n"
            f"const deals = JSON.parse(fs.readFileSync({json.dumps(deals_path)}, 'utf8'));\n"
            f"const bdc = JSON.parse(fs.readFileSync({json.dumps(bdc_path)}, 'utf8'));\n"
            f"const bad = mod.computeGpuSpvModel(deals, bdc, {json.dumps(bad_input)});\n"
            f"const res = mod.computeGpuSpvModel(deals, bdc, {{ facilityId: 'crwv_ddtl_55' }});\n"
            f"const comp = mod.runFacilityComparison(deals, bdc, {{ facilityId: 'crwv_ddtl_55' }}, res);\n"
            f"process.stdout.write(JSON.stringify({{ badInputs: bad.inputs, sched: mod.scheduleToCsv(res), comp: mod.comparisonToCsv(comp) }}));\n"
        )
        proc = subprocess.run(["node", "--input-type=module", "-e", script], text=True, capture_output=True, check=True, cwd=str(REPO_ROOT))
        js_out = json.loads(proc.stdout)
        self.assertEqual(py_bad["inputs"], js_out["badInputs"])
        self.assertEqual(py_sched_csv, js_out["sched"])
        self.assertEqual(py_comp_csv, js_out["comp"])

    def test_harness_registration_fuzz_parity_and_blindness_gate(self) -> None:
        self.assertIn("gpu_spv", MODEL_REGISTRY)
        spec = MODEL_REGISTRY["gpu_spv"]
        self.assertEqual(check_instructions_blindness(spec.redteam_instructions), [])
        audit = run_model_audit("gpu_spv", repo_root=REPO_ROOT, fuzz_cases=250, seed=123)
        self.assertTrue(audit["overallPassed"], json.dumps(audit, indent=2)[:1200])

        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "bundle_gpu_spv"
            manifest = build_model_bundle("gpu_spv", out_dir=out_dir, repo_root=REPO_ROOT, fuzz_cases=50, make_zip=False)
            self.assertEqual(manifest["modelId"], "gpu_spv")
            self.assertTrue(manifest["verificationOverallPassed"])
            self.assertEqual(manifest["instructionBlindnessLeaks"], 0)
            # .cache/filings/ is gitignored on fresh CI runners; strictly assert 0 missing when local cache is present
            cache_dir = REPO_ROOT / ".cache" / "filings"
            if cache_dir.exists() and any(cache_dir.glob("*.txt")):
                self.assertEqual(manifest["secFilingsMissing"], [])
            else:
                self.assertEqual(
                    manifest["secFilingsIncludedCount"] + len(manifest["secFilingsMissing"]),
                    len(spec.sec_filing_files),
                )
            # Also exercise the empty-cache CI path explicitly so both branches are always tested locally
            empty_cache = Path(tmp) / "empty_cache"
            empty_cache.mkdir()
            ci_dir = Path(tmp) / "bundle_gpu_spv_ci"
            ci_manifest = build_model_bundle(
                "gpu_spv", out_dir=ci_dir, repo_root=REPO_ROOT, cache_dir=empty_cache, fuzz_cases=20, make_zip=False
            )
            self.assertEqual(
                ci_manifest["secFilingsIncludedCount"] + len(ci_manifest["secFilingsMissing"]),
                len(spec.sec_filing_files),
            )
            # Verify m13 Pass A blindness fix: no useful-life/54-month leak in combined filings header
            combined_head = (out_dir / "05_all_sec_filings_combined.txt").read_text(encoding="utf-8")[:400]
            self.assertNotIn("54-month", combined_head)
            self.assertNotIn("6 yr CRWV", combined_head)


if __name__ == "__main__":
    unittest.main()
