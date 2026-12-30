#!/usr/bin/env python3
"""Independent & adversarial tests for the ``coupon_gap_v1`` research methodology pilot.

Strict separation between:
1. Historical fixture regression tests (pinned to ``tests/fixtures/coupon_gap_v1_2026_12_27.json``)
   — locks the reviewed 3-deal terms, exact 371.45 bp calculation, date semantics,
   digest formatting, and adversarial validator/citation checks so they remain valid
   even when the live tape is in a Held state.
2. Live publication reconciliation checks — derives expected Active vs. Held state
   independently from live ``data/credit_deals.json``, accepting strictly one of
   Active (all terms valid & reconciled) or Held (specified input problem, explicit
   hold reason, zero active claim/export/digest, unrelated signals unaffected), while
   keeping fabricated holds and source-integrity errors fatal.
"""

from __future__ import annotations

import copy
import json
import math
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
REQUIRED_IDS = (SUBJECT_ID, PEER_BEACON_ID, PEER_RIVER_ID)


def _load_fixture() -> dict:
    return json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


def _load_live_deals_doc() -> dict:
    return json.loads((DATA_DIR / "credit_deals.json").read_text(encoding="utf-8"))


def _load_live_stress_radar() -> dict:
    return json.loads((DATA_DIR / "stress_radar.json").read_text(encoding="utf-8"))


def _independent_live_expectation(deals_doc: dict) -> dict:
    """Independently classify live credit_deals.json into expected Active vs. Held state."""
    cutoff = str(deals_doc.get("lastUpdated") or "").strip()
    if not cutoff:
        return {"expectedState": "held", "holdCode": "missing_snapshot", "cutoff": ""}

    deals = deals_doc.get("deals") or []
    found: dict[str, dict] = {}
    for rid in REQUIRED_IDS:
        hits = [d for d in deals if isinstance(d, dict) and d.get("id") == rid]
        if len(hits) == 0:
            return {"expectedState": "held", "holdCode": "missing_record", "cutoff": cutoff}
        if len(hits) > 1:
            return {"expectedState": "held", "holdCode": "duplicate_record", "cutoff": cutoff}
        d = hits[0]
        cpn = d.get("coupon_rate_pct")
        if isinstance(cpn, bool) or not isinstance(cpn, (int, float)) or not math.isfinite(float(cpn)):
            return {"expectedState": "held", "holdCode": "missing_coupon", "cutoff": cutoff}
        if not str(d.get("maturityDate") or "").strip():
            return {"expectedState": "held", "holdCode": "missing_metadata", "cutoff": cutoff}
        if not str(d.get("date") or "").strip() or not str(d.get("sourceUrl") or "").strip():
            return {"expectedState": "held", "holdCode": "missing_evidence", "cutoff": cutoff}
        if not str(d.get("issue_date") or "").strip():
            return {"expectedState": "held", "holdCode": "missing_issue_date", "cutoff": cutoff}
        found[rid] = d

    subj = Decimal(str(found[SUBJECT_ID]["coupon_rate_pct"]))
    p1 = Decimal(str(found[PEER_BEACON_ID]["coupon_rate_pct"]))
    p2 = Decimal(str(found[PEER_RIVER_ID]["coupon_rate_pct"]))
    mean = (p1 + p2) / Decimal("2")
    gap = (subj - mean) * Decimal("100")
    return {
        "expectedState": "active",
        "holdCode": "",
        "cutoff": cutoff,
        "dealsById": found,
        "value": float(gap.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
        "displayRoundedBp": int(gap.quantize(Decimal("1"), rounding=ROUND_HALF_UP)),
        "peerMeanPct": float(mean.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)),
    }


def _build_fixture_deals_doc(snapshot: str | None = None) -> dict:
    """Build a complete synthetic credit_deals doc containing the 3 pinned fixture deals."""
    fx = _load_fixture()
    live = copy.deepcopy(_load_live_deals_doc())
    by_id = {d["id"]: d for d in live.get("deals") or [] if isinstance(d, dict) and d.get("id")}
    for pinned in fx["deals"]:
        base = copy.deepcopy(by_id.get(pinned["id"]) or {})
        base.update(copy.deepcopy(pinned))
        base.setdefault("issuerCategory", "AI-HPC")
        base.setdefault("instrumentType", "Senior Secured Notes (144A)")
        base.setdefault("collateralType", "Hyperscaler Lease-Backed")
        base.setdefault("couponOrSpread", f"{pinned['coupon_rate_pct']:.3f}% Fixed")
        base.setdefault("creditBackstop", "")
        base.setdefault("summary", "")
        by_id[pinned["id"]] = base
    live["deals"] = list(by_id.values())
    live["lastUpdated"] = snapshot if snapshot is not None else fx["reviewedSnapshot"]
    return live


def _rebuild_radar_with_deals_doc(deals_doc: dict) -> dict:
    real_load = build_stress_radar._load_json

    def _patched_load(path_obj: Path, default=None):
        if Path(path_obj).name == "credit_deals.json":
            return deals_doc
        return real_load(path_obj, default)

    with patch.object(build_stress_radar, "_load_json", side_effect=_patched_load):
        return build_stress_radar.build_stress_radar_payload()


class TestCouponGapHistoricalFixture(unittest.TestCase):
    """Pinned historical regression tests — independent of live tape state or cutoffs."""

    def test_01_pinned_fixture_matches_independently_reviewed_result(self) -> None:
        fx = _load_fixture()
        exp = fx["expected"]
        res = evaluate_coupon_gap_v1(fx["deals"], snapshot=fx["reviewedSnapshot"])

        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["ruleId"], exp["ruleId"])
        self.assertEqual(res["ruleVersion"], exp["ruleVersion"])
        self.assertEqual(res["exportSchemaVersion"], "2.0")
        self.assertEqual(res["snapshot"], exp["snapshot"])
        self.assertEqual(res["unit"], "bp")
        self.assertEqual(res["selectionMode"], "fixed_historical_illustration")
        self.assertEqual(res["subjectCouponPct"], exp["subjectCouponPct"])
        self.assertEqual(res["peerMeanPct"], exp["peerMeanPct"])
        self.assertEqual(res["value"], exp["value"])
        self.assertEqual(res["displayRoundedBp"], exp["displayRoundedBp"])

        # Individual peer gaps
        gaps_by_id = {g["peerId"]: g for g in res["individualGaps"]}
        self.assertEqual(gaps_by_id[PEER_BEACON_ID]["gapBpExact"], 374.60)
        self.assertEqual(gaps_by_id[PEER_BEACON_ID]["gapBpRounded"], 375)
        self.assertEqual(gaps_by_id[PEER_RIVER_ID]["gapBpExact"], 368.30)
        self.assertEqual(gaps_by_id[PEER_RIVER_ID]["gapBpRounded"], 368)

        # Preserve schema 2.0 filing-date meaning on deprecated applicableDates while exposing explicit maps
        self.assertEqual(res["applicableDatesBasis"], "filing_date_deprecated")
        self.assertEqual(res["applicableDates"], res["applicableFilingDates"])
        self.assertEqual(res["applicableFilingDates"][PEER_BEACON_ID], "2026-06-10")
        self.assertEqual(res["applicableFilingDates"][PEER_RIVER_ID], "2026-05-01")
        self.assertEqual(res["applicableIssueDates"][SUBJECT_ID], "2026-07-28")
        self.assertEqual(res["applicableIssueDates"][PEER_BEACON_ID], "2026-06-09")
        self.assertEqual(res["applicableIssueDates"][PEER_RIVER_ID], "2026-04-30")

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

    def test_02_present_live_terms_match_reviewed_fixture_or_live_metric_is_held(self) -> None:
        """Silent term changes require fixture review; unavailable records/fields must cleanly hold."""
        fx = _load_fixture()
        deals_doc = _load_live_deals_doc()
        sr = _load_live_stress_radar()
        exp = _independent_live_expectation(deals_doc)
        live_by_id = {d["id"]: d for d in deals_doc.get("deals") or [] if isinstance(d, dict) and d.get("id")}

        if exp["expectedState"] == "active":
            for pinned in fx["deals"]:
                live = live_by_id[pinned["id"]]
                for fld in ("date", "issue_date", "coupon_rate_pct", "issue_price", "maturityDate", "accessionNumber", "sourceUrl"):
                    self.assertEqual(
                        live.get(fld),
                        pinned.get(fld),
                        f"Pinned term '{fld}' changed for {pinned['id']} — review fixture before publishing.",
                    )
        else:
            # Unavailable record or null required field is permissible ONLY when live stress_radar cleanly holds coupon_gap_v1
            self.assertIsNone(next((s for s in sr["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1"), None))
            held = next((h for h in (sr.get("heldMetrics") or []) if h.get("ruleId") == "coupon_gap_v1"), None)
            self.assertIsNotNone(held, f"Expected heldMetrics entry for live holdCode={exp['holdCode']}.")
            self.assertEqual(held["holdCode"], exp["holdCode"])
            # Any non-null term that IS still present must not silently mutate to a different value
            for pinned in fx["deals"]:
                live = live_by_id.get(pinned["id"])
                if live is None:
                    continue
                for fld in ("date", "issue_date", "coupon_rate_pct", "issue_price", "maturityDate", "accessionNumber", "sourceUrl"):
                    if live.get(fld) is not None:
                        self.assertEqual(
                            live.get(fld),
                            pinned.get(fld),
                            f"Pinned term '{fld}' mutated for {pinned['id']} during hold — review fixture.",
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
    """Live Active-or-Held reconciliation, advancing-cutoff simulation, hold resilience, and drift guards."""

    def test_04_live_stress_radar_matches_exact_active_or_held_state(self) -> None:
        deals_doc = _load_live_deals_doc()
        sr = _load_live_stress_radar()
        exp = _independent_live_expectation(deals_doc)

        # Strict validator must pass under either legitimate state
        errs = validate_stress_radar(sr, deals_doc=deals_doc)
        self.assertEqual(errs, [], f"Live stress_radar validation failed: {errs}")

        active_sigs = [
            s for s in sr["signals"]
            if s.get("id") == "sig-coupon-gap-glxy-hut-v1"
            or (s.get("methodologyResult") or {}).get("ruleId") == "coupon_gap_v1"
        ]
        held_entries = [h for h in (sr.get("heldMetrics") or []) if h.get("ruleId") == "coupon_gap_v1"]

        if exp["expectedState"] == "active":
            self.assertEqual(len(active_sigs), 1, "Active live state requires exactly 1 coupon_gap_v1 signal")
            self.assertEqual(len(held_entries), 0, "Active live state must have 0 heldMetrics for coupon_gap_v1")
            mres = active_sigs[0]["methodologyResult"]
            self.assertEqual(mres["snapshot"], exp["cutoff"])
            self.assertEqual(mres["value"], exp["value"])
            self.assertEqual(mres["displayRoundedBp"], exp["displayRoundedBp"])
            self.assertEqual(mres["peerMeanPct"], exp["peerMeanPct"])
            # Cross-check every published observation's source URL and accession against live deals by ID
            for obs in [mres["subject"], *mres["peers"]]:
                src_deal = exp["dealsById"][obs["id"]]
                self.assertEqual(obs["sourceUrl"], src_deal["sourceUrl"])
                self.assertEqual(obs["accessionNumber"], src_deal["accessionNumber"])
                self.assertEqual(obs["issueDate"], src_deal["issue_date"])
                self.assertEqual(obs["filingDate"], src_deal["date"])
        else:
            self.assertEqual(len(active_sigs), 0, "Held live state must publish 0 active coupon_gap_v1 signals")
            self.assertEqual(len(held_entries), 1, "Held live state must publish 1 matching heldMetrics entry")
            self.assertEqual(held_entries[0]["status"], "held")
            self.assertEqual(held_entries[0]["holdCode"], exp["holdCode"])
            self.assertTrue(str(held_entries[0].get("holdReason") or "").strip())
            self.assertGreaterEqual(len(sr["signals"]), 20, "Unrelated Stress Radar signals must stay available")

    def test_05_advancing_cutoff_and_unrelated_deal_passes_with_fixed_value(self) -> None:
        """Simulate a later tape cutoff + an unrelated new AA- deal: snapshot advances, 371.45 bp holds."""
        deals_doc = _build_fixture_deals_doc(snapshot="2027-01-18")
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

        rebuilt = _rebuild_radar_with_deals_doc(deals_doc)
        sig = next((s for s in rebuilt["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1"), None)
        self.assertIsNotNone(sig)
        self.assertEqual(sig["methodologyResult"]["snapshot"], "2027-01-18")
        self.assertEqual(sig["methodologyResult"]["value"], 371.45)
        self.assertIn("snap=2027-01-18", sig["methodologyResult"]["evidenceHref"])
        self.assertEqual(validate_stress_radar(rebuilt, deals_doc=deals_doc), [])

    def test_06_missing_lastUpdated_holds_instead_of_falling_back_to_today(self) -> None:
        deals_doc = _build_fixture_deals_doc(snapshot="")
        rebuilt = _rebuild_radar_with_deals_doc(deals_doc)
        self.assertIsNone(next((s for s in rebuilt["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1"), None))
        self.assertEqual(len(rebuilt["heldMetrics"]), 1)
        self.assertEqual(rebuilt["heldMetrics"][0]["holdCode"], "missing_snapshot")
        self.assertEqual(validate_stress_radar(rebuilt, deals_doc=deals_doc), [])

    def test_07_removing_river_bend_emits_explicit_hold_without_breaking_other_signals(self) -> None:
        deals_doc = _build_fixture_deals_doc()
        deals_doc["deals"] = [d for d in deals_doc["deals"] if d.get("id") != PEER_RIVER_ID]
        rebuilt = _rebuild_radar_with_deals_doc(deals_doc)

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

    def test_08_validator_rejects_editorial_drift_swapped_peer_urls_and_fabricated_holds(self) -> None:
        deals_doc = _build_fixture_deals_doc()
        sr = _rebuild_radar_with_deals_doc(deals_doc)
        self.assertEqual(validate_stress_radar(sr, deals_doc=deals_doc), [])

        # 1. Tamper ONLY headline with non-keyword attribution phrase
        bad_hl = copy.deepcopy(sr)
        next(s for s in bad_hl["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")[
            "headline"
        ] = "371 bp attributable to tenant credit"
        errs_hl = validate_stress_radar(bad_hl)
        self.assertTrue(any("headline drifted" in e for e in errs_hl), f"Expected headline drift error, got {errs_hl}")

        # 2. Tamper ONLY detail with causal claim
        bad_det = copy.deepcopy(sr)
        next(s for s in bad_det["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")[
            "detail"
        ] = "Galaxy Helios II paid 371 bp attributable to tenant credit."
        errs_det = validate_stress_radar(bad_det)
        self.assertTrue(any("detail drifted" in e for e in errs_det), f"Expected detail drift error, got {errs_det}")

        # 3. Tamper ONLY metric
        bad_met = copy.deepcopy(sr)
        next(s for s in bad_met["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")[
            "metric"
        ] = "371 bp tenant credit spread"
        errs_met = validate_stress_radar(bad_met)
        self.assertTrue(any("metric drifted" in e for e in errs_met), f"Expected metric drift error, got {errs_met}")

        # 4. Tamper snapshot (snapshot impersonation)
        bad_snap = copy.deepcopy(sr)
        next(s for s in bad_snap["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")[
            "methodologyResult"
        ]["snapshot"] = "2026-01-01"
        errs_snap = validate_stress_radar(bad_snap, deals_doc=deals_doc)
        self.assertTrue(any("snapshot" in e for e in errs_snap), f"Expected snapshot mismatch error, got {errs_snap}")

        # 5. Swap ONLY the two peer sourceUrls inside nested peer records (arithmetic & tape untouched!)
        swapped_urls = copy.deepcopy(sr)
        swapped_peers = next(s for s in swapped_urls["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")[
            "methodologyResult"
        ]["peers"]
        swapped_peers[0]["sourceUrl"], swapped_peers[1]["sourceUrl"] = (
            swapped_peers[1]["sourceUrl"],
            swapped_peers[0]["sourceUrl"],
        )
        errs_swap = validate_stress_radar(swapped_urls, deals_doc=deals_doc)
        self.assertTrue(
            any("peers[" in e and "sourceUrl" in e for e in errs_swap),
            f"Expected swapped peer sourceUrl error, got {errs_swap}",
        )

        # 6. Fabricated hold while all three valid inputs exist must FAIL
        fake_hold = copy.deepcopy(sr)
        fake_hold["signals"] = [s for s in fake_hold["signals"] if s["id"] != "sig-coupon-gap-glxy-hut-v1"]
        fake_hold["summary"]["totalSignals"] = len(fake_hold["signals"])
        fake_hold["summary"]["watchSignals"] -= 1
        fake_hold["heldMetrics"] = [
            {
                "status": "held",
                "ruleId": "coupon_gap_v1",
                "holdCode": "missing_record",
                "holdReason": "Fabricated hold while inputs are valid.",
            }
        ]
        errs_hold = validate_stress_radar(fake_hold, deals_doc=deals_doc)
        self.assertTrue(
            any("omitted active coupon_gap_v1" in e for e in errs_hold),
            f"Expected fabricated hold to fail validation, got {errs_hold}",
        )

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
        for d in fx["deals"]:
            if d["id"] == PEER_BEACON_ID:
                d["coupon_rate_pct"] = round(d["coupon_rate_pct"] + 0.10, 4)
        res = evaluate_coupon_gap_v1(fx["deals"], snapshot="2026-12-27")
        self.assertEqual(res["value"], 366.45)
        self.assertEqual(res["displayRoundedBp"], 366)
        self.assertEqual(res["individualGaps"][0]["gapBpExact"], 364.60)
        self.assertEqual(res["individualGaps"][0]["gapBpRounded"], 365)

        same_mat = copy.deepcopy(_load_fixture()["deals"])
        for d in same_mat:
            d["maturityDate"] = "2031-08-01"
        res_same = evaluate_coupon_gap_v1(same_mat, snapshot="2026-12-27")
        self.assertFalse(res_same["maturitiesDiffer"])
        self.assertNotIn("matures in", res_same["limitationText"])
        self.assertIn("cannot establish how much of the gap reflects tenant credit", res_same["limitationText"])

    def test_11_substituted_identical_coupon_peer_and_corrupt_inputs(self) -> None:
        fx = copy.deepcopy(_load_fixture())
        impostor_deals = [
            d if d["id"] != PEER_RIVER_ID else {**d, "id": "deal-2026-05-01-impostor-6192"}
            for d in fx["deals"]
        ]
        res_imp = evaluate_coupon_gap_v1_safe(impostor_deals, snapshot="2026-12-27")
        self.assertEqual(res_imp["status"], "held")
        self.assertEqual(res_imp["holdCode"], "missing_record")

        dup_deals = [*fx["deals"], copy.deepcopy(fx["deals"][0])]
        res_dup = evaluate_coupon_gap_v1_safe(dup_deals, snapshot="2026-12-27")
        self.assertEqual(res_dup["status"], "held")
        self.assertEqual(res_dup["holdCode"], "duplicate_record")

        null_cpn = copy.deepcopy(fx["deals"])
        null_cpn[0]["coupon_rate_pct"] = None
        res_null = evaluate_coupon_gap_v1_safe(null_cpn, snapshot="2026-12-27")
        self.assertEqual(res_null["status"], "held")
        self.assertEqual(res_null["holdCode"], "missing_coupon")

        bad_rule = {**COUPON_GAP_V1_RULE, "peerIds": [SUBJECT_ID, PEER_BEACON_ID]}
        res_self = evaluate_coupon_gap_v1_safe(fx["deals"], snapshot="2026-12-27", rule=bad_rule)
        self.assertEqual(res_self["status"], "held")
        self.assertEqual(res_self["holdCode"], "duplicate_spec_id")

    def test_12_digest_excludes_watch_signal_and_renders_approved_sentence_when_elevated(self) -> None:
        """Runs against the pinned fixture so digest formatting tests never fail during a live hold."""
        fx_sr = _rebuild_radar_with_deals_doc(_build_fixture_deals_doc())
        fx_cpn = next(s for s in fx_sr["signals"] if s["id"] == "sig-coupon-gap-glxy-hut-v1")
        self.assertEqual(fx_cpn["severity"], "watch")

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

        # 1. Watch signal stays excluded from the elevated-only digest section
        md_watch = build_digest.build_substack_dispatch(stress_radar=fx_sr, **base_kwargs)
        self.assertNotIn("coupon_gap_v1", md_watch)
        self.assertNotIn("Galaxy Helios II vs. Hut 8 Beacon Point", md_watch)

        # 2. Synthetic eligible (elevated) fixture renders the exact approved brief_factual sentence
        synth_sr = copy.deepcopy(fx_sr)
        synth_sr["signals"] = [{**copy.deepcopy(fx_cpn), "severity": "elevated"}]
        md_synth = build_digest.build_substack_dispatch(stress_radar=synth_sr, **base_kwargs)
        expected_sentence = render_coupon_gap_v1(fx_cpn["methodologyResult"], "brief_factual")
        self.assertIn(expected_sentence, md_synth)
        self.assertNotIn("tenant penalty", md_synth.lower())


if __name__ == "__main__":
    unittest.main()
