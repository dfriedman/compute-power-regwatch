#!/usr/bin/env python3
"""Independent & adversarial tests for the ``bdc_population_v1`` research methodology rule.

Covers:
1. Pinned 2026-09-30 DDTL V-V reconciliation (11 obs / $80.468M gross / $1.144M excl. JV /
   10 eligible marks / $79.324M FV / $78.657M par / 100.85% weighted / 100.95% median / 143 bp),
   HPS double-subtraction guard, JV single-ownership-factor guard, exact whole-dollar SEC precision.
2. Pinned 2026-09-30 CCAC IV reconciliation (4 grouped marks / $29.181M FV / $29.332M par /
   100.89% median / 99.49% weighted / 401 bp), 2029 sensitivity (379 bp, 6-day spread),
   and Carlyle 87.5% exact-date cluster caveat.
3. Live tape Active-or-Held reconciliation (no hardcoded live row counts).
4. All required mutations (JV +$1M FV, JV substantiated par, 2-lot split vs. exact duplicate,
   remove GECC in synthetic period + insufficient coverage guard, swap 2 filing URLs,
   naive 102.30% ratio rejection, fabricated hold rejection, new reporting fund + quarter roll).
5. Synthetic period-over-period composition test (98/102 -> 98/102/94).
"""

from __future__ import annotations

import copy
import json
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts import build_digest, build_stress_radar
from scripts.methodology_rules import (
    MethodologyHoldError,
    evaluate_bdc_population_v1,
    evaluate_bdc_population_v1_safe,
    render_bdc_population_v1,
    validate_bdc_period_change_claim,
)
from scripts.validate import validate_stress_radar

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
FIXTURE_PATH = ROOT / "tests" / "fixtures" / "bdc_population_v1_2026_09_30.json"


def _load_fixture() -> dict:
    return json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


def _load_live_bdc() -> dict:
    return json.loads((DATA_DIR / "bdc_private_credit.json").read_text(encoding="utf-8"))


def _load_live_deals() -> dict:
    return json.loads((DATA_DIR / "credit_deals.json").read_text(encoding="utf-8"))


def _load_live_sr() -> dict:
    return json.loads((DATA_DIR / "stress_radar.json").read_text(encoding="utf-8"))


def _rebuild_radar_with_bdc(bdc_doc: dict) -> dict:
    real_load = build_stress_radar._load_json

    def _patched(path_obj: Path, default=None):
        if Path(path_obj).name == "bdc_private_credit.json":
            return bdc_doc
        return real_load(path_obj, default)

    with patch.object(build_stress_radar, "_load_json", side_effect=_patched):
        return build_stress_radar.build_stress_radar_payload()


class TestBdcPopulationV1(unittest.TestCase):
    def test_01_pinned_ddtl_vv_exact_reconciliation_and_precision(self) -> None:
        fx = _load_fixture()
        exp = fx["expected"]["DDTL_VV_550"]
        res = evaluate_bdc_population_v1(fx["bdcDoc"], tranche="DDTL_VV_550")

        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["ruleId"], "bdc_population_v1")
        self.assertEqual(res["ruleVersion"], "1.0.0")
        self.assertEqual(res["exportSchemaVersion"], "2.0")
        self.assertEqual(res["period"], "2026-09-30")
        self.assertEqual(res["allObservedCount"], exp["allObservedCount"])
        self.assertEqual(res["grossObservedFvM"], exp["grossObservedFvM"])
        self.assertEqual(res["proRataObservedFvM"], exp["proRataObservedFvM"])
        self.assertEqual(res["excludedFvM"], exp["excludedFvM"])
        self.assertEqual(res["eligibleFundCount"], exp["eligibleFundCount"])
        self.assertEqual(res["eligibleFvM"], exp["eligibleFvM"])
        self.assertEqual(res["eligibleFundedParM"], exp["eligibleFundedParM"])
        self.assertEqual(res["weightedFvPct"], exp["weightedFvPct"])
        self.assertEqual(res["medianFvPct"], exp["medianFvPct"])
        self.assertEqual(res["minFvPct"], exp["minFvPct"])
        self.assertEqual(res["maxFvPct"], exp["maxFvPct"])
        self.assertEqual(res["dispersionBps"], exp["dispersionBps"])
        self.assertEqual(res["excludedIds"], ["bdc-pos-25"])
        self.assertEqual(len(res["eligibleMarkIds"]), 10)
        self.assertEqual(len(res["allObservedIds"]), 11)

        # Whole-dollar SEC SOI precision reproduces 101.43% for PSBD and BlackRock
        obs_by_id = {o["id"]: o for o in res["observations"]}
        self.assertEqual(obs_by_id["bdc-pos-21"]["markPct"], 101.43)
        self.assertEqual(obs_by_id["bdc-pos-21"]["markPctExact"], 101.4283)
        self.assertEqual(obs_by_id["bdc-pos-21"]["sourceUnit"], "usd")
        self.assertEqual(obs_by_id["bdc-pos-23"]["markPct"], 101.43)
        self.assertEqual(obs_by_id["bdc-pos-23"]["markPctExact"], 101.4282)
        self.assertEqual(obs_by_id["bdc-pos-23"]["sourceUnit"], "usd")
        # HPS single-subtraction check: 3.699 - 1.487 = 2.212
        self.assertEqual(obs_by_id["bdc-pos-20"]["fundedParM"], 2.212)
        # JV single ownership factor check: 1.144 * 0.80 = 0.915 (never applied twice -> 0.732)
        self.assertEqual(obs_by_id["bdc-pos-25"]["proRataFvM"], 0.915)
        self.assertEqual(obs_by_id["bdc-pos-25"]["eligibilityStatus"], "excluded")
        self.assertEqual(obs_by_id["bdc-pos-25"]["exclusionCode"], "undisclosed_funded_par")
        # Naming variants & month-only maturities recorded explicitly
        self.assertEqual(len(res["namingVariants"]), 4)
        self.assertEqual(len(res["monthOnlyMaturityIds"]), 4)
        self.assertEqual(res["independentValuationSourceCount"], "unknown")

    def test_02_pinned_ccac_iv_reconciliation_2029_sensitivity_and_carlyle_cluster(self) -> None:
        fx = _load_fixture()
        exp = fx["expected"]["CCAC_IV"]
        res = evaluate_bdc_population_v1(fx["bdcDoc"], tranche="CCAC_IV")

        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["allObservedCount"], exp["allObservedCount"])
        self.assertEqual(res["eligibleFundCount"], exp["eligibleFundCount"])
        self.assertEqual(res["grossObservedFvM"], exp["grossObservedFvM"])
        self.assertEqual(res["eligibleFvM"], exp["eligibleFvM"])
        self.assertEqual(res["eligibleFundedParM"], exp["eligibleFundedParM"])
        self.assertEqual(res["weightedFvPct"], exp["weightedFvPct"])
        self.assertEqual(res["medianFvPct"], exp["medianFvPct"])
        self.assertEqual(res["dispersionBps"], exp["dispersionBps"])

        sens = res["maturitySensitivity"]
        self.assertIsNotNone(sens)
        self.assertEqual(sens["markCount"], exp["sensitivity2029"]["markCount"])
        self.assertEqual(sens["eligibleFvM"], exp["sensitivity2029"]["eligibleFvM"])
        self.assertEqual(sens["eligibleFundedParM"], exp["sensitivity2029"]["eligibleFundedParM"])
        self.assertEqual(sens["weightedFvPct"], exp["sensitivity2029"]["weightedFvPct"])
        self.assertEqual(sens["dispersionBps"], exp["sensitivity2029"]["dispersionBps"])
        self.assertEqual(sens["remainingDateSpreadDays"], exp["sensitivity2029"]["remainingDateSpreadDays"])
        self.assertEqual(sens["excludedIds"], ["bdc-pos-04"])

        # Exact-date diagnostic: CGBD + CARS on 2029-05-22 (Carlyle, 87.50% of grouped par)
        self.assertEqual(len(res["exactDateClusters"]), 1)
        cl = res["exactDateClusters"][0]
        self.assertEqual(cl["maturityDate"], "2029-05-22")
        self.assertEqual(cl["funds"], ["CGBD", "CARS"])
        self.assertTrue(cl["singleManager"])
        self.assertEqual(cl["managers"], ["Carlyle"])
        self.assertEqual(cl["shareOfEligibleParPct"], exp["carlyleParSharePct"])

        # Approved copy uses "four fund marks grouped as CCAC IV" without claiming identical loans
        hl = render_bdc_population_v1(res, "card_headline")
        det = render_bdc_population_v1(res, "card_detail")
        self.assertIn("four fund marks grouped as CCAC IV", hl)
        self.assertNotIn("exact same loan", (hl + " " + det).lower())
        self.assertNotIn("four independent", (hl + " " + det).lower())

    def test_03_live_stress_radar_and_digest_reconcile_without_hardcoded_counts(self) -> None:
        live_bdc = _load_live_bdc()
        live_deals = _load_live_deals()
        live_sr = _load_live_sr()
        self.assertEqual(validate_stress_radar(live_sr, deals_doc=live_deals, bdc_doc=live_bdc), [])

        for tr in ("DDTL_VV_550", "CCAC_IV"):
            exp = evaluate_bdc_population_v1_safe(live_bdc, tranche=tr)
            sig = next(
                (s for s in live_sr["signals"] if (s.get("methodologyResult") or {}).get("tranche") == tr),
                None,
            )
            if exp["status"] == "ok" and (exp.get("dispersionBps") or 0) >= 100:
                self.assertIsNotNone(sig)
                self.assertEqual(sig["methodologyResult"]["weightedFvPct"], exp["weightedFvPct"])
                self.assertEqual(sig["methodologyResult"]["dispersionBps"], exp["dispersionBps"])
                self.assertEqual(sig["headline"], render_bdc_population_v1(exp, "card_headline"))
            else:
                self.assertIsNone(sig)

        # Live Radar Baseline strip uses rule-driven maxBdcDispersionBps
        md_live = build_digest.build_substack_dispatch(
            iso_week="2026-W53",
            since_iso="2026-12-23",
            today_iso="2026-12-30",
            primary_power=[],
            primary_compute=[],
            xref={"recentDeals": [], "topCrossReferences": [], "totalRecentCreditUsdM": 0.0, "matchedEvents": 0},
            shown_deadlines=[],
            stress_radar=live_sr,
        )
        max_bps = live_sr["summary"]["maxBdcDispersionBps"]
        self.assertIn(f"Peak BDC dispersion **{max_bps} bps**", md_live)

        # When an elevated bdc_population_v1 signal enters the top-4 digest watch list, it renders via render_bdc_population_v1
        ccac_sig = next((s for s in live_sr["signals"] if s["id"] == "sig-disp-ccac-iv"), None)
        if ccac_sig and ccac_sig.get("severity") == "elevated":
            focused_sr = {**live_sr, "signals": [ccac_sig]}
            md_focused = build_digest.build_substack_dispatch(
                iso_week="2026-W53",
                since_iso="2026-12-23",
                today_iso="2026-12-30",
                primary_power=[],
                primary_compute=[],
                xref={"recentDeals": [], "topCrossReferences": [], "totalRecentCreditUsdM": 0.0, "matchedEvents": 0},
                shown_deadlines=[],
                stress_radar=focused_sr,
            )
            self.assertIn(render_bdc_population_v1(ccac_sig["methodologyResult"], "brief_factual"), md_focused)

    def test_04_mutation_1_increase_excluded_jv_fv_by_1m(self) -> None:
        doc = copy.deepcopy(_load_fixture()["bdcDoc"])
        base = evaluate_bdc_population_v1(doc, tranche="DDTL_VV_550")
        for p in doc["positions"]:
            if p["id"] == "bdc-pos-25":
                p["fvM"] = round(p["fvM"] + 1.0, 3)
        after = evaluate_bdc_population_v1(doc, tranche="DDTL_VV_550")

        self.assertEqual(after["grossObservedFvM"], round(base["grossObservedFvM"] + 1.0, 3))
        self.assertEqual(after["proRataObservedFvM"], round(base["proRataObservedFvM"] + 0.8, 3))
        self.assertEqual(after["excludedFvM"], round(base["excludedFvM"] + 1.0, 3))
        # Mark statistics MUST remain completely unchanged
        for fld in ("eligibleFundCount", "eligibleFvM", "eligibleFundedParM", "weightedFvPct", "medianFvPct", "minFvPct", "maxFvPct", "dispersionBps"):
            self.assertEqual(after[fld], base[fld], f"Excluded JV FV change altered {fld}")

    def test_05_mutation_2_supply_substantiated_jv_funded_par(self) -> None:
        doc = copy.deepcopy(_load_fixture()["bdcDoc"])
        for p in doc["positions"]:
            if p["id"] == "bdc-pos-25":
                p["parBasis"] = "funded_par"
                p["fundedParM"] = 1.130
                p["unfundedM"] = 0.764
                p["fvPctFundedPar"] = 101.24
        after = evaluate_bdc_population_v1(doc, tranche="DDTL_VV_550")
        self.assertEqual(after["eligibleFundCount"], 11)
        self.assertEqual(after["excludedCount"], 0)
        self.assertEqual(after["eligibleFvM"], 80.468)
        self.assertEqual(after["eligibleFundedParM"], 79.787)
        self.assertEqual(after["weightedFvPct"], 100.85)

    def test_06_mutation_3_split_holding_into_two_lots_and_reject_exact_duplicate(self) -> None:
        # 1. Split Apollo (bdc-pos-19: 13.004 par, 13.115 FV) into two accounting lots -> identical totals & 10 fund marks
        doc_split = copy.deepcopy(_load_fixture()["bdcDoc"])
        base = evaluate_bdc_population_v1(doc_split, tranche="DDTL_VV_550")
        apollo = next(p for p in doc_split["positions"] if p["id"] == "bdc-pos-19")
        lot_a = {**copy.deepcopy(apollo), "id": "bdc-pos-19a", "lotId": "lot-a", "reportedParM": 8.004, "fundedParM": 8.004, "fvM": 8.072, "fvPctFundedPar": 100.85}
        lot_b = {**copy.deepcopy(apollo), "id": "bdc-pos-19b", "lotId": "lot-b", "reportedParM": 5.000, "fundedParM": 5.000, "fvM": 5.043, "fvPctFundedPar": 100.86}
        doc_split["positions"] = [p for p in doc_split["positions"] if p["id"] != "bdc-pos-19"] + [lot_a, lot_b]
        res_split = evaluate_bdc_population_v1(doc_split, tranche="DDTL_VV_550")

        self.assertEqual(res_split["allObservedCount"], 12)
        self.assertEqual(res_split["eligibleFundCount"], 10, "Split lots for same fund must produce ONE fund-level mark")
        self.assertEqual(res_split["grossObservedFvM"], base["grossObservedFvM"])
        self.assertEqual(res_split["eligibleFvM"], base["eligibleFvM"])
        self.assertEqual(res_split["eligibleFundedParM"], base["eligibleFundedParM"])
        self.assertEqual(res_split["weightedFvPct"], base["weightedFvPct"])
        self.assertEqual(res_split["medianFvPct"], base["medianFvPct"])
        self.assertEqual(res_split["dispersionBps"], base["dispersionBps"])
        self.assertEqual(len(res_split["multiLotFunds"]), 1)

        # 2. Exact duplicate disclosure (different position ID, same fund/URL/amounts, no lotId) -> integrity hold!
        doc_dup = copy.deepcopy(_load_fixture()["bdcDoc"])
        dup_row = {**copy.deepcopy(apollo), "id": "bdc-pos-19-exact-dup"}
        doc_dup["positions"].append(dup_row)
        with self.assertRaises(MethodologyHoldError) as ctx:
            evaluate_bdc_population_v1(doc_dup, tranche="DDTL_VV_550")
        self.assertEqual(ctx.exception.code, "duplicate_disclosure")

    def test_07_mutation_4_remove_gecc_in_synthetic_period_and_insufficient_coverage(self) -> None:
        doc = copy.deepcopy(_load_fixture()["bdcDoc"])
        doc["asOf"] = "2026-12-31"
        doc["updatedAt"] = "2027-02-15"
        for f in doc["funds"]:
            f["latestPeriodEnd"] = "2026-12-31"
        doc["positions"] = [p for p in doc["positions"] if p["id"] != "bdc-pos-04"]

        res = evaluate_bdc_population_v1(doc, tranche="CCAC_IV", period="2026-12-31")
        self.assertEqual(res["eligibleFundCount"], 3)
        self.assertEqual(res["eligibleFvM"], 27.293)
        self.assertEqual(res["eligibleFundedParM"], 27.499)
        self.assertEqual(res["weightedFvPct"], 99.25)
        self.assertEqual(res["dispersionBps"], 379)
        self.assertFalse(res["hasMaturityDiscrepancy"])

        # Pinned historical fixture remains 4 marks / 401 bp
        pinned = evaluate_bdc_population_v1(_load_fixture()["bdcDoc"], tranche="CCAC_IV")
        self.assertEqual(pinned["eligibleFundCount"], 4)
        self.assertEqual(pinned["dispersionBps"], 401)

        # Fewer than 2 comparable fund marks -> insufficient_coverage (never fake 0 bp dispersion!)
        doc_one = copy.deepcopy(doc)
        doc_one["positions"] = [p for p in doc_one["positions"] if p["tranche"] != "CCAC_IV" or p["id"] == "bdc-pos-05"]
        res_one = evaluate_bdc_population_v1(doc_one, tranche="CCAC_IV", period="2026-12-31")
        self.assertEqual(res_one["dispersionStatus"], "insufficient_coverage")
        self.assertIsNone(res_one["dispersionBps"])
        self.assertIn("Insufficient coverage", render_bdc_population_v1(res_one, "card_metric"))

    def test_08_mutation_5_swap_filing_urls_naive_ratio_and_fabricated_hold_rejected(self) -> None:
        live_bdc = _load_live_bdc()
        live_deals = _load_live_deals()
        sr = _rebuild_radar_with_bdc(live_bdc)
        self.assertEqual(validate_stress_radar(sr, deals_doc=live_deals, bdc_doc=live_bdc), [])

        # 1. Swap ONLY two filing URLs inside published DDTL V-V observations (every number intact!)
        bad_urls = copy.deepcopy(sr)
        ddtl_obs = next(s for s in bad_urls["signals"] if s["id"] == "sig-disp-ddtl-vv-550")["methodologyResult"]["observations"]
        ddtl_obs[0]["sourceUrl"], ddtl_obs[1]["sourceUrl"] = ddtl_obs[1]["sourceUrl"], ddtl_obs[0]["sourceUrl"]
        errs_url = validate_stress_radar(bad_urls, deals_doc=live_deals, bdc_doc=live_bdc)
        self.assertTrue(any("sourceUrl" in e for e in errs_url), f"Expected swapped URL error, got {errs_url}")

        # 2. Misleading 102.30% naive grossFv/eligiblePar weighted ratio MUST fail validation
        bad_ratio = copy.deepcopy(sr)
        next(s for s in bad_ratio["signals"] if s["id"] == "sig-disp-ddtl-vv-550")["methodologyResult"]["weightedFvPct"] = 102.30
        errs_ratio = validate_stress_radar(bad_ratio, deals_doc=live_deals, bdc_doc=live_bdc)
        self.assertTrue(any("102.3" in e for e in errs_ratio), f"Expected misleading 102.30% rejection, got {errs_ratio}")

        # 3. Fabricated hold while valid inputs exist MUST fail validation
        bad_hold = copy.deepcopy(sr)
        bad_hold["signals"] = [s for s in bad_hold["signals"] if s["id"] != "sig-disp-ccac-iv"]
        bad_hold["summary"]["totalSignals"] = len(bad_hold["signals"])
        bad_hold["summary"]["elevatedSignals"] -= 1
        bad_hold["heldMetrics"].append(
            {"status": "held", "ruleId": "bdc_population_v1", "tranche": "CCAC_IV", "holdCode": "missing_evidence", "holdReason": "Fake hold."}
        )
        errs_hold = validate_stress_radar(bad_hold, deals_doc=live_deals, bdc_doc=live_bdc)
        self.assertTrue(any("omitted active bdc_population_v1 (CCAC_IV)" in e for e in errs_hold), f"Got {errs_hold}")

    def test_09_mutation_7_add_new_fund_and_roll_quarter_without_mixing_periods(self) -> None:
        doc = copy.deepcopy(_load_fixture()["bdcDoc"])
        # Add new valid fund in 2026-09-30 + a rolled-forward 2026-12-31 observation
        doc["funds"].append(
            {
                "docId": "newfund_10q_q3_2026",
                "label": "Synthetic Institutional BDC",
                "cik": "0009999999",
                "latestForm": "10-Q",
                "latestPeriodEnd": "2026-09-30",
                "latestAccession": "000999999926000001",
                "sourceUrl": "https://www.sec.gov/Archives/edgar/data/9999999/000999999926000001/newfund-20260930.htm",
            }
        )
        doc["positions"].append(
            {
                "id": "bdc-pos-99-newfund",
                "fund": "NewFund",
                "fundLabel": "Synthetic Institutional BDC",
                "docId": "newfund_10q_q3_2026",
                "cik": "0009999999",
                "vehicle": "direct_bdc",
                "jvOwnershipPct": 100,
                "borrower": "CoreWeave",
                "tranche": "CCAC_IV",
                "spv": "CoreWeave Compute Acquisition Co. IV, LLC",
                "spreadBps": 600,
                "maturity": "2029-05-22",
                "asc820": "Level 3",
                "parBasis": "funded_par",
                "reportedParM": 5.0,
                "fundedParM": 5.0,
                "unfundedM": 0.0,
                "fvM": 5.0,
                "fvPctFundedPar": 100.0,
                "period": "2026-09-30",
                "sourceUrl": "https://www.sec.gov/Archives/edgar/data/9999999/000999999926000001/newfund-20260930.htm",
            }
        )
        # Also append a Q4 2026 row that MUST NOT leak into Q3 2026
        q4_row = {
            **copy.deepcopy(doc["positions"][-1]),
            "id": "bdc-pos-100-q4",
            "period": "2026-12-31",
            "fvM": 4.5,
            "fvPctFundedPar": 90.0,
        }
        doc["positions"].append(q4_row)

        res_q3 = evaluate_bdc_population_v1(doc, tranche="CCAC_IV", period="2026-09-30")
        self.assertEqual(res_q3["eligibleFundCount"], 5)
        self.assertEqual(res_q3["eligibleFvM"], 34.181)
        self.assertNotIn("bdc-pos-100-q4", res_q3["allObservedIds"])

        res_q4 = evaluate_bdc_population_v1(doc, tranche="CCAC_IV", period="2026-12-31")
        self.assertEqual(res_q4["allObservedIds"], ["bdc-pos-100-q4"])
        self.assertEqual(res_q4["dispersionStatus"], "insufficient_coverage")
        self.assertIsNone(res_q4["dispersionBps"])

    def test_10_synthetic_composition_test_rejects_false_continuing_markdown_claim(self) -> None:
        p1 = [
            {"fund": "FundA", "fundedParM": 10.0, "markPct": 98.0},
            {"fund": "FundB", "fundedParM": 10.0, "markPct": 102.0},
        ]
        p2 = [
            {"fund": "FundA", "fundedParM": 10.0, "markPct": 98.0},
            {"fund": "FundB", "fundedParM": 10.0, "markPct": 102.0},
            {"fund": "FundC", "fundedParM": 10.0, "markPct": 94.0},
        ]
        # False attribution blaming continuing lenders MUST fail
        with self.assertRaises(ValueError):
            validate_bdc_period_change_claim(
                p1,
                p2,
                "Weighted average fell 200 bps from 100% to 98% due to markdowns by continuing lenders.",
            )
        # Accurate composition explanation passes and decomposes exact deltas
        decomp = validate_bdc_period_change_claim(
            p1,
            p2,
            "Weighted average moved from 100.00% to 98.00% due to FundC entering at 94.00%; continuing lenders FundA and FundB were unchanged.",
        )
        self.assertEqual(decomp["period1AggregatePct"], 100.0)
        self.assertEqual(decomp["period2AggregatePct"], 98.0)
        self.assertEqual(decomp["totalDeltaPts"], -2.0)
        self.assertEqual(decomp["continuingLenderDeltaPts"], 0.0)
        self.assertEqual(decomp["compositionDeltaPts"], -2.0)
        self.assertEqual(decomp["enteringFunds"], ["FundC"])


if __name__ == "__main__":
    unittest.main()
