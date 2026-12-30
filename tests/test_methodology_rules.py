#!/usr/bin/env python3
"""Independent & adversarial tests for the ``coupon_gap_v1`` research methodology pilot.

Strict separation between:
1. Historical fixture regression tests (pinned to ``tests/fixtures/coupon_gap_v1_2026_12_27.json``)
   — locks the reviewed 3-deal terms and exact 371.45 bp calculation so changes to those
   terms require deliberate review.
2. Live publication reconciliation checks — never hardcodes a past cutoff against live data;
   verifies snapshot equals ``credit_deals.json["lastUpdated"]``, independently recomputes
   the published result, simulates advancing cutoffs + missing peers, and enforces strict
   rebuild-based validation and digest behavior.
"""

from __future__ import annotations

import copy
import json
import random
import unittest
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from unittest.mock import patch

from scripts import build_digest, build_stress_radar
from scripts.methodology_rules import (
    COUPON_GAP_V1_RULE,
    SEPARATE_MEASURES_REGISTRY,
    MethodologyHoldError,
    evaluate_coupon_gap_v1,
    evaluate_coupon_gap_v1_safe,
    render_coupon_gap_v1,
)
from scripts.validate import validate_stress_radar

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
FIXTURE_PATH = ROOT / "tests" / "fixtures" / "coupon_gap_v1_2026_12_27.json"

SUBJECT_ID = "deal-2026-07-28-glxy-helios-ii-3507m"
PEER_BEACON_ID = "deal-2026-06-10-hut-beacon-point-4250m"
PEER_RIVER_ID = "deal-2026-05-01-hut-river-bend-3250m"


def _load_fixture() -> dict:
    return json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


def _load_live_deals_doc() -> dict:
    return json.loads((DATA_DIR / "credit_deals.json").read_text(encoding="utf-8"))


def _load_live_stress_radar() -> dict:
    return json.loads((DATA_DIR / "stress_radar.json").read_text(encoding="utf-8"))


def _independent_recompute_bp(deals: list[dict]) -> tuple[float, int, float]:
    """Independent Decimal calculation without calling scripts.methodology_rules."""
    by_id = {d["id"]: d for d in deals if isinstance(d, dict) and d.get("id")}
    subj = Decimal(str(by_id[SUBJECT_ID]["coupon_rate_pct"]))
    p1 = Decimal(str(by_id[PEER_BEACON_ID]["coupon_rate_pct"]))
    p2 = Decimal(str(by_id[PEER_RIVER_ID]["coupon_rate_pct"]))
    mean = (p1 + p2) / Decimal("2")
    gap = (subj - mean) * Decimal("100")
    return (
        float(gap.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
        int(gap.quantize(Decimal("1"), rounding=ROUND_HALF_UP)),
        float(mean.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
    )


class TestCouponGapHistoricalFixture(unittest.TestCase):
    """Pinned historical regression tests — independent of advancing live cutoffs."""

    def test_01_pinned_fixture_matches_independently_reviewed_result(self) -> None:
        fx = _load_fixture()
        exp = fx["expected"]
        res = evaluate_coupon_gap_v1(fx["deals"], snapshot=fx["reviewedSnapshot"])

        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["ruleId"], exp["ruleId"])
        self.assertEqual(res["ruleVersion"], exp["ruleVersion"])
        self.assertEqual(res["snapshot"], exp["snapshot"])
        self.assertEqual(res["unit"], "bp")
        self.assertEqual(res["selectionMode"], "fixed_historical_illustration")
        self.assertEqual(res["subjectCouponPct"], exp["subjectCouponPct"])
        self.assertEqual(res["peerMeanPct"], exp["peerMeanPct"])
        self.assertEqual(res["value"], exp["value"])
        self.assertEqual(res["displayRoundedBp"], exp["displayRoundedBp"])

        # Individual peer gaps and separate issue vs. filing dates
        gaps_by_id = {g["peerId"]: g for g in res["individualGaps"]}
        self.assertEqual(gaps_by_id[PEER_BEACON_ID]["gapBpExact"], 374.60)
        self.assertEqual(gaps_by_id[PEER_BEACON_ID]["gapBpRounded"], 375)
        self.assertEqual(gaps_by_id[PEER_RIVER_ID]["gapBpExact"], 368.30)
        self.assertEqual(gaps_by_id[PEER_RIVER_ID]["gapBpRounded"], 368)

        self.assertEqual(res["applicableIssueDates"][SUBJECT_ID], "2026-07-28")
        self.assertEqual(res["applicableIssueDates"][PEER_BEACON_ID], "2026-06-09")
        self.assertEqual(res["applicableIssueDates"][PEER_RIVER_ID], "2026-04-30")
        self.assertEqual(res["applicableFilingDates"][PEER_BEACON_ID], "2026-06-10")
        self.assertEqual(res["applicableFilingDates"][PEER_RIVER_ID], "2026-05-01")
        self.assertEqual(res["applicableDates"], res["applicableIssueDates"])

        # Evidence href pins version and snapshot
        self.assertIn(f"ver={exp['ruleVersion']}", res["evidenceHref"])
        self.assertIn(f"snap={exp['snapshot']}", res["evidenceHref"])

        # Reader-facing card copy carries individual gaps, sponsor note, maturities, and causal boundary
        detail = render_coupon_gap_v1(res, "card_detail")
        self.assertIn("Galaxy Helios II’s 9.875% coupon was 371 bp above the simple average of two Hut 8 issues.", detail)
        self.assertIn("375 bp against Beacon Point and 368 bp against River Bend", detail)
        self.assertIn("Both comparisons use the same peer sponsor.", detail)
        self.assertIn("2031", detail)
        self.assertIn("2042", detail)
        self.assertIn("cannot establish how much of the gap reflects tenant credit", detail)
        self.assertNotIn("tenant penalty", detail.lower())

    def test_02_live_three_underlying_terms_match_reviewed_fixture(self) -> None:
        """Changes to any of the three pinned deal records require explicit fixture review."""
        fx = _load_fixture()
        live_by_id = {d["id"]: d for d in _load_live_deals_doc()["deals"]}
        for pinned in fx["deals"]:
            live = live_by_id.get(pinned["id"])
            self.assertIsNotNone(live, f"Pinned record {pinned['id']} missing from live credit_deals.json")
            for fld in ("date", "issue_date", "coupon_rate_pct", "issue_price", "maturityDate", "accessionNumber", "sourceUrl"):
                self.assertEqual(
                    live.get(fld),
                    pinned.get(fld),
                    f"Pinned term '{fld}' changed for {pinned['id']} — review fixture before publishing.",
                )

    def test_03_report_01_separate_ytm_measure_coexists_with_reconciliation(self) -> None:
        sep = SEPARATE_MEASURES_REGISTRY["ytm_gap_ercot_2deal_v1"]
        self.assertEqual(sep["measure"], "bullet_ytm_gap")
        self.assertEqual(sep["peerIds"], [PEER_BEACON_ID])
        self.assertEqual(sep["exactHistoricalBp"], 387.53)
        self.assertEqual(sep["approximateHistoricalBp"], 388)
        self.assertEqual(sep["reportPath"], "reports/ai-credit-grid-risk.html#yield-ladder")
        self.assertIn("+3.15 bp", sep["reconciliationNote"])
        self.assertIn("+12.93 bp", sep["reconciliationNote"])

        report01 = (ROOT / "reports" / "ai-credit-grid-risk.html").read_text(encoding="utf-8")
        self.assertNotIn("<strong>Construction risk is held constant", report01)
        self.assertIn("Both projects are greenfield ERCOT builds. Their construction risks may differ", report01)
        self.assertIn("Edit note (2026-12-30)", report01)


class TestCouponGapLivePublicationAndAdversarial(unittest.TestCase):
    """Live reconciliation, advancing-cutoff simulation, hold resilience, and drift guards."""

    def test_04_live_stress_radar_reconciles_to_live_tape_cutoff(self) -> None:
        deals_doc = _load_live_deals_doc()
        sr = _load_live_stress_radar()
        live_cutoff = str(deals_doc.get("lastUpdated") or "").strip()
        self.assertTrue(live_cutoff, "Live credit_deals.json must specify lastUpdated")

        # Strict validator passes with live deals_doc cross-check
        errs = validate_stress_radar(sr, deals_doc=deals_doc)
        self.assertEqual(errs, [], f"Live stress_radar validation failed: {errs}")

        sig = next((s for s in sr["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1"), None)
        self.assertIsNotNone(sig)
        mres = sig["methodologyResult"]
        self.assertEqual(mres["snapshot"], live_cutoff)

        exp_exact, exp_round, exp_mean = _independent_recompute_bp(deals_doc["deals"])
        self.assertEqual(mres["value"], exp_exact)
        self.assertEqual(mres["displayRoundedBp"], exp_round)
        self.assertEqual(mres["peerMeanPct"], exp_mean)

    def test_05_advancing_cutoff_and_unrelated_deal_passes_with_fixed_value(self) -> None:
        """Simulate a later tape cutoff + an unrelated new AA- deal: snapshot advances, 371.45 bp holds."""
        deals_doc = copy.deepcopy(_load_live_deals_doc())
        deals_doc["lastUpdated"] = "2027-01-18"
        deals_doc["deals"].append(
            {
                "id": "deal-2027-01-15-unrelated-aa-notes-2500m",
                "date": "2027-01-15",
                "issue_date": "2027-01-14",
                "issuer": "Synthetic Hyperscaler SPV LLC",
                "ticker": "SYNT",
                "issuerCategory": "AI-HPC",
                "instrumentType": "Senior Secured Notes (144A)",
                "amountUsdM": 2500,
                "issue_price": 100.0,
                "coupon_rate_pct": 5.250,
                "benchmark": "fixed",
                "couponOrSpread": "5.250% Fixed",
                "maturityDate": "2040-01-15",
                "collateralType": "Hyperscaler Lease-Backed",
                "creditBackstop": "Google AA- backstop synthetic test record",
                "formType": "8-K",
                "accessionNumber": "0000000000-27-000001",
                "sourceUrl": "https://www.sec.gov/Archives/edgar/data/1/synthetic.htm",
                "summary": "Unrelated AA- backstop deal added after cutoff.",
            }
        )
        rng = random.Random(20270118)
        rng.shuffle(deals_doc["deals"])

        real_load = build_stress_radar._load_json

        def _patched_load(path_obj: Path, default=None):
            if Path(path_obj).name == "credit_deals.json":
                return deals_doc
            return real_load(path_obj, default)

        with patch.object(build_stress_radar, "_load_json", side_effect=_patched_load):
            rebuilt = build_stress_radar.build_stress_radar_payload()

        sig = next((s for s in rebuilt["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1"), None)
        self.assertIsNotNone(sig)
        self.assertEqual(sig["methodologyResult"]["snapshot"], "2027-01-18")
        self.assertEqual(sig["methodologyResult"]["value"], 371.45)
        self.assertIn("snap=2027-01-18", sig["methodologyResult"]["evidenceHref"])
        self.assertEqual(validate_stress_radar(rebuilt, deals_doc=deals_doc), [])

    def test_06_missing_lastUpdated_holds_instead_of_falling_back_to_today(self) -> None:
        deals_doc = copy.deepcopy(_load_live_deals_doc())
        deals_doc["lastUpdated"] = ""

        real_load = build_stress_radar._load_json

        def _patched_load(path_obj: Path, default=None):
            if Path(path_obj).name == "credit_deals.json":
                return deals_doc
            return real_load(path_obj, default)

        with patch.object(build_stress_radar, "_load_json", side_effect=_patched_load):
            rebuilt = build_stress_radar.build_stress_radar_payload()

        self.assertIsNone(next((s for s in rebuilt["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1"), None))
        self.assertEqual(len(rebuilt["heldMetrics"]), 1)
        self.assertEqual(rebuilt["heldMetrics"][0]["holdCode"], "missing_snapshot")
        self.assertEqual(validate_stress_radar(rebuilt, deals_doc=deals_doc), [])

    def test_07_removing_river_bend_emits_explicit_hold_without_breaking_other_signals(self) -> None:
        deals_doc = copy.deepcopy(_load_live_deals_doc())
        deals_doc["deals"] = [d for d in deals_doc["deals"] if d.get("id") != PEER_RIVER_ID]

        real_load = build_stress_radar._load_json

        def _patched_load(path_obj: Path, default=None):
            if Path(path_obj).name == "credit_deals.json":
                return deals_doc
            return real_load(path_obj, default)

        with patch.object(build_stress_radar, "_load_json", side_effect=_patched_load):
            rebuilt = build_stress_radar.build_stress_radar_payload()

        # No active coupon_gap_v1 signal or claim
        self.assertIsNone(next((s for s in rebuilt["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1"), None))
        self.assertFalse(
            any((s.get("methodologyResult") or {}).get("ruleId") == "coupon_gap_v1" for s in rebuilt["signals"])
        )
        # Explicit hold with visible reason
        self.assertEqual(len(rebuilt["heldMetrics"]), 1)
        held = rebuilt["heldMetrics"][0]
        self.assertEqual(held["status"], "held")
        self.assertEqual(held["ruleId"], "coupon_gap_v1")
        self.assertEqual(held["holdCode"], "missing_record")
        self.assertIn(PEER_RIVER_ID, held["holdReason"])
        # Unrelated signals remain intact and valid
        self.assertGreaterEqual(len(rebuilt["signals"]), 20)
        self.assertEqual(validate_stress_radar(rebuilt, deals_doc=deals_doc), [])

    def test_08_validator_rejects_arbitrary_editorial_drift_in_feed_alone(self) -> None:
        sr = copy.deepcopy(_load_live_stress_radar())
        sig = next(s for s in sr["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")

        # Tamper ONLY headline with non-keyword attribution phrase
        bad_hl = copy.deepcopy(sr)
        next(s for s in bad_hl["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")[
            "headline"
        ] = "371 bp attributable to tenant credit"
        errs_hl = validate_stress_radar(bad_hl)
        self.assertTrue(any("headline drifted" in e for e in errs_hl), f"Expected headline drift error, got {errs_hl}")

        # Tamper ONLY detail with causal claim
        bad_det = copy.deepcopy(sr)
        next(s for s in bad_det["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")[
            "detail"
        ] = "Galaxy Helios II paid 371 bp attributable to tenant credit."
        errs_det = validate_stress_radar(bad_det)
        self.assertTrue(any("detail drifted" in e for e in errs_det), f"Expected detail drift error, got {errs_det}")

        # Tamper ONLY metric
        bad_met = copy.deepcopy(sr)
        next(s for s in bad_met["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")[
            "metric"
        ] = "371 bp tenant credit spread"
        errs_met = validate_stress_radar(bad_met)
        self.assertTrue(any("metric drifted" in e for e in errs_met), f"Expected metric drift error, got {errs_met}")

        # Tamper snapshot against live deals_doc (snapshot impersonation)
        bad_snap = copy.deepcopy(sr)
        next(s for s in bad_snap["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")[
            "methodologyResult"
        ]["snapshot"] = "2026-01-01"
        errs_snap = validate_stress_radar(bad_snap, deals_doc=_load_live_deals_doc())
        self.assertTrue(any("snapshot" in e for e in errs_snap), f"Expected snapshot mismatch error, got {errs_snap}")

        # Sanity: untouched copy passes
        self.assertEqual(sig["id"], "sig-coupon-gap-glxy-hut-v1")
        self.assertEqual(validate_stress_radar(sr, deals_doc=_load_live_deals_doc()), [])

    def test_09_issue_dates_vs_filing_dates_same_issue_date_different_filings(self) -> None:
        """Deals issued on the same date but filed on different days must report issueDatesDiffer=False."""
        fx = copy.deepcopy(_load_fixture())
        filing_dates = ["2026-07-28", "2026-07-29", "2026-07-30"]
        for d, fdt in zip(fx["deals"], filing_dates):
            d["issue_date"] = "2026-07-28"
            d["date"] = fdt
        res = evaluate_coupon_gap_v1(fx["deals"], snapshot="2026-12-27")
        self.assertFalse(res["issueDatesDiffer"])
        self.assertTrue(res["filingDatesDiffer"])
        self.assertNotIn("Timing,", res["limitationText"])
        self.assertIn("Amortization and credit support also differ", res["limitationText"])
        self.assertIn("cannot establish how much of the gap reflects tenant credit", res["limitationText"])

        # Missing issue_date must hold instead of falling back to filing date
        missing_issue = copy.deepcopy(fx["deals"])
        missing_issue[1]["issue_date"] = ""
        with self.assertRaises(MethodologyHoldError) as ctx:
            evaluate_coupon_gap_v1(missing_issue, snapshot="2026-12-27")
        self.assertEqual(ctx.exception.code, "missing_issue_date")

    def test_10_peer_perturbation_and_identical_maturity_qualification(self) -> None:
        fx = copy.deepcopy(_load_fixture())
        # +10 bp on Beacon Point raises peer mean by +5 bp -> gap shrinks by 5.00 bp to 366.45 bp
        for d in fx["deals"]:
            if d["id"] == PEER_BEACON_ID:
                d["coupon_rate_pct"] = round(d["coupon_rate_pct"] + 0.10, 4)
        res = evaluate_coupon_gap_v1(fx["deals"], snapshot="2026-12-27")
        self.assertEqual(res["value"], 366.45)
        self.assertEqual(res["displayRoundedBp"], 366)
        self.assertEqual(res["individualGaps"][0]["gapBpExact"], 364.60)
        self.assertEqual(res["individualGaps"][0]["gapBpRounded"], 365)

        # Identical maturities drop the maturity-difference sentence while keeping causal limitation
        same_mat = copy.deepcopy(_load_fixture()["deals"])
        for d in same_mat:
            d["maturityDate"] = "2031-08-01"
        res_same = evaluate_coupon_gap_v1(same_mat, snapshot="2026-12-27")
        self.assertFalse(res_same["maturitiesDiffer"])
        self.assertNotIn("matures in", res_same["limitationText"])
        self.assertIn("cannot establish how much of the gap reflects tenant credit", res_same["limitationText"])

    def test_11_substituted_identical_coupon_peer_and_corrupt_inputs(self) -> None:
        fx = copy.deepcopy(_load_fixture())
        # Substituting River Bend with an identical-coupon impostor must hold
        impostor_deals = [
            d if d["id"] != PEER_RIVER_ID else {**d, "id": "deal-2026-05-01-impostor-6192"}
            for d in fx["deals"]
        ]
        res_imp = evaluate_coupon_gap_v1_safe(impostor_deals, snapshot="2026-12-27")
        self.assertEqual(res_imp["status"], "held")
        self.assertEqual(res_imp["holdCode"], "missing_record")

        # Duplicate subject record must hold
        dup_deals = [*fx["deals"], copy.deepcopy(fx["deals"][0])]
        res_dup = evaluate_coupon_gap_v1_safe(dup_deals, snapshot="2026-12-27")
        self.assertEqual(res_dup["status"], "held")
        self.assertEqual(res_dup["holdCode"], "duplicate_record")

        # Null coupon must hold
        null_cpn = copy.deepcopy(fx["deals"])
        null_cpn[0]["coupon_rate_pct"] = None
        res_null = evaluate_coupon_gap_v1_safe(null_cpn, snapshot="2026-12-27")
        self.assertEqual(res_null["status"], "held")
        self.assertEqual(res_null["holdCode"], "missing_coupon")

        # Self-comparison spec must hold
        bad_rule = {**COUPON_GAP_V1_RULE, "peerIds": [SUBJECT_ID, PEER_BEACON_ID]}
        res_self = evaluate_coupon_gap_v1_safe(fx["deals"], snapshot="2026-12-27", rule=bad_rule)
        self.assertEqual(res_self["status"], "held")
        self.assertEqual(res_self["holdCode"], "duplicate_spec_id")

    def test_12_digest_excludes_watch_signal_and_renders_approved_sentence_when_elevated(self) -> None:
        live_sr = _load_live_stress_radar()
        live_cpn = next(s for s in live_sr["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")
        self.assertEqual(live_cpn["severity"], "watch")

        empty_xref = {
            "recentDeals": [],
            "topCrossReferences": [],
            "totalRecentCreditUsdM": 0.0,
            "matchedEvents": 0,
        }
        base_kwargs = dict(
            iso_week="2026-W53",
            since_iso="2026-12-23",
            today_iso="2026-12-30",
            primary_power=[],
            primary_compute=[],
            xref=empty_xref,
            shown_deadlines=[],
            secondary_events=[],
            refresh_queue={},
        )

        # 1. Real Watch signal remains excluded from the elevated-only digest section
        md_real = build_digest.build_substack_dispatch(stress_radar=live_sr, **base_kwargs)
        self.assertNotIn("coupon_gap_v1", md_real)
        self.assertNotIn("Galaxy Helios II vs. Hut 8 Beacon Point", md_real)

        # 2. Synthetic eligible (elevated) fixture renders the exact approved brief_factual sentence
        synth_sr = copy.deepcopy(live_sr)
        synth_sr["signals"] = [
            {**copy.deepcopy(live_cpn), "severity": "elevated"}
        ]
        md_synth = build_digest.build_substack_dispatch(stress_radar=synth_sr, **base_kwargs)
        expected_sentence = render_coupon_gap_v1(live_cpn["methodologyResult"], "brief_factual")
        self.assertIn(expected_sentence, md_synth)
        self.assertNotIn("tenant penalty", md_synth.lower())


if __name__ == "__main__":
    unittest.main()
