import json
import subprocess
import unittest
from pathlib import Path

from scripts import model_powered_shell as mps

ROOT_DIR = Path(__file__).resolve().parent.parent


class TestPoweredShellModel(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.comps_doc, cls.deals_doc = mps.load_datasets(ROOT_DIR)

    def test_apld_dominion_150_it_mw_pue_unit_separation_and_squeeze(self) -> None:
        res = mps.compute_powered_shell_model(
            self.comps_doc,
            self.deals_doc,
            {"ticker": "APLD", "jurisdiction": "va_dominion", "criticalItMw": 150, "pue": 1.25},
        )
        b = res["baseline"]
        w = res["waterfall"]
        pf = res["proForma"]

        # Unit integrity: 150 IT MW * 1.25 PUE = 187.5 gross utility MW
        self.assertEqual(res["inputs"]["utilityContractMw"], 187.5)
        # APLD: $430M commit, $82.39M cash drawn, $241.0M L/Cs -> $106.61M headroom
        self.assertAlmostEqual(b["incrementalLcHeadroomM"], 106.61, places=2)
        # Dominion 187.5 utility MW / 0.95 PF * $1.5M/MVA = $296.05M
        self.assertAlmostEqual(w["baseCollateralM"], 296.05, places=2)
        self.assertAlmostEqual(w["revolverLcAbsorbedM"], 106.61, places=2)
        self.assertAlmostEqual(w["lcOverflowM"], 189.44, places=2)
        # Direct utility cash deposit default = 100% ([M5]) -> $189.44M upfront cash
        self.assertAlmostEqual(w["totalUpfrontCashRequiredM"], 189.44, places=2)
        self.assertEqual(w["squeezeStatus"], "exhausted")
        # Max IT MW = (106.61 / 1.5 * 0.95) / 1.25 = 54.0 IT MW
        self.assertAlmostEqual(w["maxItMwBeforeSqueeze"], 54.0, places=1)
        # Turnkey CapEx $16M/IT MW * 75% LTC = $12.0M/IT MW debt (matching $12.07M/IT MW filing median)
        self.assertEqual(pf["debtPerItMwM"], 12.0)
        # Mandatory SPV amort (7%/yr) produces Cash DSCR strictly below Interest Coverage
        self.assertLess(pf["cashDscrX"], pf["interestCoverageX"])

    def test_redteam_filing_fidelity_fixes(self) -> None:
        # 1. Strict USD filter + per-deal median YTM (~8.784% for wide USD SPV tier)
        bm = mps.derive_credit_tape_benchmarks(self.deals_doc)
        self.assertTrue(any("EUR" in x for x in bm["excludedNonUsdDeals"]))
        self.assertAlmostEqual(bm["tiers"]["hy_reit_usd"]["couponPct"], 6.25, places=3)
        self.assertAlmostEqual(bm["tiers"]["spv_wide_usd"]["medianYtmPct"], 8.784, places=2)

        # 2. IRM $12.3M revolver-counted L/C rule ($2,750 - $519.5 - $12.3 = $2,218.2M)
        irm = mps.compute_powered_shell_model(self.comps_doc, self.deals_doc, {"ticker": "IRM", "criticalItMw": 100})
        self.assertAlmostEqual(irm["baseline"]["incrementalLcHeadroomM"], 2218.2, places=2)
        self.assertAlmostEqual(irm["baseline"]["revolverCountedLcsM"], 12.3, places=2)

        # 3. WULF pre-commencement cap ($150M) + $395.3M committed KY Power claims -> $0.0M adjusted vs $325.8M headline ([N3])
        wulf_def = mps.compute_powered_shell_model(self.comps_doc, self.deals_doc, {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150})
        wulf_head = mps.compute_powered_shell_model(
            self.comps_doc, self.deals_doc, {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150, "headroomBasis": "headline"}
        )
        self.assertAlmostEqual(wulf_def["baseline"]["incrementalLcHeadroomM"], 0.0, places=2)
        self.assertAlmostEqual(wulf_head["baseline"]["incrementalLcHeadroomM"], 325.8, places=2)
        self.assertEqual(wulf_def["waterfall"]["squeezeStatus"], "exhausted")

        # 4. GLXY dedicated no_revolver status + Helios I 2.5% SOFR floor + 0% unverified OID
        glxy = mps.compute_powered_shell_model(
            self.comps_doc, self.deals_doc, {"ticker": "GLXY", "jurisdiction": "tx_ercot", "criticalItMw": 260, "pue": 1.538, "sofrPct": 1.5, "takeoutTier": "bank_term_loan"}
        )
        self.assertEqual(glxy["waterfall"]["squeezeStatus"], "no_revolver")
        self.assertAlmostEqual(glxy["proForma"]["couponPct"], 7.25, places=3)
        self.assertEqual(glxy["proForma"]["issuePrice"], 100.0)

        # 5. CORZ standalone $500M L/C facility minus ~$300M earmarked utility escrows = $200M net incremental + earmark counted in utilization ([N2])
        corz = mps.compute_powered_shell_model(self.comps_doc, self.deals_doc, {"ticker": "CORZ", "criticalItMw": 150})
        corz_oh = mps.compute_powered_shell_model(self.comps_doc, self.deals_doc, {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25})
        self.assertTrue(corz["baseline"]["hasStandaloneLcFacility"])
        self.assertEqual(corz["baseline"]["headlineLcHeadroomM"], 500.0)
        self.assertEqual(corz["baseline"]["incrementalLcHeadroomM"], 200.0)
        self.assertEqual(corz["waterfall"]["squeezeStatus"], "exhausted")
        self.assertEqual(corz["waterfall"]["bindingUtilPct"], 100.0)
        self.assertEqual(corz_oh["waterfall"]["squeezeStatus"], "tight")
        self.assertAlmostEqual(corz_oh["waterfall"]["bindingUtilPct"], 95.7, places=1)
        reit_row = next(r for r in corz["tierComparison"] if r["tierId"] == "hy_reit_usd")
        self.assertTrue(reit_row["isCrossCohortBenchmark"])
        self.assertEqual(reit_row["equityYieldDragBps"], 0.0)

        # 6. Wisconsin & Oregon unquantified security (strictly null across waterfall & post-collateral proForma [N1]) + negative-CF guard ([n4])
        for uq in ("wi_we_energies", "or_pge"):
            r = mps.compute_powered_shell_model(self.comps_doc, self.deals_doc, {"ticker": "APLD", "jurisdiction": uq, "criticalItMw": 150})
            self.assertEqual(r["waterfall"]["squeezeStatus"], "unquantified_collateral")
            self.assertIsNone(r["waterfall"]["totalCollateralRequiredM"])
            self.assertIsNone(r["waterfall"]["lcOverflowM"])
            self.assertIsNone(r["waterfall"]["maxItMwBeforeSqueeze"])
            self.assertIsNone(r["proForma"]["allInDebtCostPct"])
            self.assertIsNone(r["proForma"]["leveredYieldPostCollatPct"])

        apld_base = mps.compute_powered_shell_model(self.comps_doc, self.deals_doc, {"ticker": "APLD", "jurisdiction": "va_dominion", "criticalItMw": 150, "macDowngrade": True})
        self.assertFalse(apld_base["inputs"]["macDowngrade"])
        self.assertGreaterEqual(apld_base["proForma"]["cashDscrX"], 1.10)
        self.assertGreater(apld_base["proForma"]["equityYieldDragBps"], 0.0)

        neg_cf = mps.compute_powered_shell_model(
            self.comps_doc, self.deals_doc, {"ticker": "GLXY", "jurisdiction": "va_dominion", "criticalItMw": 150, "leaseRentKwMo": 120, "ebitdaMarginPct": 85}
        )
        self.assertEqual(neg_cf["proForma"]["equityYieldStatus"], "negative_cf")
        self.assertIsNone(neg_cf["proForma"]["leveredYieldPostCollatPct"])
        self.assertIsNone(neg_cf["proForma"]["equityYieldDragBps"])

    def test_mac_downgrade_shock_and_ohio_ig_gating(self) -> None:
        base_eqix = mps.compute_powered_shell_model(
            self.comps_doc,
            self.deals_doc,
            {"ticker": "EQIX", "jurisdiction": "va_dominion", "criticalItMw": 100, "pue": 1.05, "powerFactor": 1.0, "macDowngrade": False},
        )
        mac_eqix = mps.compute_powered_shell_model(
            self.comps_doc,
            self.deals_doc,
            {"ticker": "EQIX", "jurisdiction": "va_dominion", "criticalItMw": 100, "pue": 1.05, "powerFactor": 1.0, "macDowngrade": True},
        )
        self.assertTrue(base_eqix["waterfall"]["macApplicable"])
        self.assertAlmostEqual(mac_eqix["waterfall"]["macShockM"], 105.0 * 1.05, places=2)

        # Non-IG developer cannot claim Ohio A-/A3 exemption
        apld_oh = mps.compute_powered_shell_model(
            self.comps_doc, self.deals_doc, {"ticker": "APLD", "jurisdiction": "oh_aep", "criticalItMw": 100, "ohioExemptA3": True}
        )
        self.assertGreater(apld_oh["waterfall"]["baseCollateralM"], 100.0)

    def test_bond_ytm_solver_and_formatters(self) -> None:
        ytm = mps.compute_bond_ytm_pct(8.5, 95.607, 5.0, freq=2)
        self.assertAlmostEqual(ytm, 9.63, places=1)
        sweep = mps.compute_all_issuers_squeeze_table(self.comps_doc, self.deals_doc, {"jurisdiction": "oh_aep", "criticalItMw": 160})
        self.assertEqual(len(sweep), 9)
        csv_text = mps.format_sweep_csv(sweep)
        self.assertIn("headroomBasis", csv_text)
        res = mps.compute_powered_shell_model(self.comps_doc, self.deals_doc, {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160})
        md = mps.format_markdown_report(res, sweep)
        self.assertIn("Cash DSCR", md)

    def test_exact_numerical_parity_with_js_module(self) -> None:
        """Verifies bit-for-bit numerical & CSV-schema parity between Python and JS v2.0 engines."""
        scenarios = [
            {"ticker": "APLD", "jurisdiction": "va_dominion", "criticalItMw": 150, "pue": 1.25, "escrowHoldPct": 66.38},
            {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150, "headroomBasis": "covenant_capped"},
            {"ticker": "CIFR", "jurisdiction": "tx_ercot", "criticalItMw": 100, "ercotUpgradesM": 40, "ercotCiacM": 10},
            {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25, "ohioAffiliatedSites": 2},
            {"ticker": "EQIX", "jurisdiction": "va_dominion", "criticalItMw": 120, "macDowngrade": True},
            {"ticker": "GLXY", "jurisdiction": "tx_ercot", "criticalItMw": 260, "pue": 1.538, "sofrPct": 1.5, "takeoutTier": "bank_term_loan"},
            {"ticker": "IRM", "jurisdiction": "uk_ofgem", "criticalItMw": 150, "takeoutTier": "hy_reit_usd"},
        ]
        node_script = """
import fs from "node:fs";
import { computePoweredShellModel, computeAllIssuersSqueezeTable, SWEEP_CSV_FIELDS } from "./js/powered_shell_model.js";
const comps = JSON.parse(fs.readFileSync("./data/dc_loans_comps.json", "utf8"));
const deals = JSON.parse(fs.readFileSync("./data/credit_deals.json", "utf8"));
const scenarios = JSON.parse(process.argv[1]);
const out = {
  csvFields: SWEEP_CSV_FIELDS,
  items: scenarios.map((sc) => ({
    model: computePoweredShellModel(comps, deals, sc),
    sweep: computeAllIssuersSqueezeTable(comps, deals, sc),
  })),
};
process.stdout.write(JSON.stringify(out));
"""
        proc = subprocess.run(
            ["node", "--input-type=module", "-e", node_script, json.dumps(scenarios)],
            cwd=str(ROOT_DIR),
            capture_output=True,
            text=True,
            check=True,
        )
        js_payload = json.loads(proc.stdout)
        self.assertEqual(js_payload["csvFields"], mps.SWEEP_CSV_FIELDS)

        for sc, js_entry in zip(scenarios, js_payload["items"]):
            py_model = mps.compute_powered_shell_model(self.comps_doc, self.deals_doc, sc)
            py_sweep = mps.compute_all_issuers_squeeze_table(self.comps_doc, self.deals_doc, sc)
            js_model = js_entry["model"]
            js_sweep = js_entry["sweep"]

            for sec, keys in (
                ("baseline", ("headlineLcHeadroomM", "covenantCappedLcHeadroomM", "incrementalLcHeadroomM", "revolverCountedLcsM")),
                (
                    "waterfall",
                    (
                        "baseCollateralM",
                        "macShockM",
                        "totalCollateralRequiredM",
                        "mandatoryCashCollateralM",
                        "lcEligibleCollateralM",
                        "revolverLcAbsorbedM",
                        "lcOverflowM",
                        "overflowCashDepositM",
                        "totalUpfrontCashRequiredM",
                        "postCampusLcHeadroomM",
                        "bindingUtilPct",
                        "annualRevolverLcFeeM",
                        "annualNetDepositCarryM",
                        "totalAnnualCollateralDragM",
                        "maxItMwBeforeSqueeze",
                        "squeezeStatus",
                    ),
                ),
                (
                    "proForma",
                    (
                        "totalCapexM",
                        "projectDebtM",
                        "debtPerItMwM",
                        "financingFrictionEquityM",
                        "totalSponsorEquityExCollatM",
                        "totalEquityInclCashCollatM",
                        "couponPct",
                        "issuePrice",
                        "takeoutYtmPct",
                        "totalBridgeDragM",
                        "escrowNegCarryM",
                        "allInDebtCostPct",
                        "interestCoverageX",
                        "cashDscrX",
                        "leveredYieldPreCollatPct",
                        "leveredYieldPostCollatPct",
                        "equityYieldDragBps",
                    ),
                ),
            ):
                for k in keys:
                    self.assertEqual(
                        py_model[sec][k],
                        js_model[sec][k],
                        msg=f"Parity mismatch on {sc} {sec}.{k}: py={py_model[sec][k]} js={js_model[sec][k]}",
                    )

            self.assertEqual(len(py_sweep), len(js_sweep))
            for pr, jr in zip(py_sweep, js_sweep):
                self.assertEqual(pr["ticker"], jr["ticker"])
                self.assertEqual(pr["lcOverflowM"], jr["lcOverflowM"])
                self.assertEqual(pr["totalUpfrontCashRequiredM"], jr["totalUpfrontCashRequiredM"])
                self.assertEqual(pr["squeezeStatus"], jr["squeezeStatus"])


if __name__ == "__main__":
    unittest.main()
