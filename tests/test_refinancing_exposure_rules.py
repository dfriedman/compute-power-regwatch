"""Regression and mutation tests for refinancing_exposure_v1 (Phase 2.5).

Covers:
- Frozen opening-disclosure fixture (2026-11-30 cutoff: CORZ $925M closing draw,
  NBIS unconfirmed, $12.5M historical 2026 takeout costs excluded)
- Live 2026-12-30 reconciliation (CORZ $1,125M fully drawn Dec 18, 2026 per
  8-K 0001839341-26-000037; NBIS still unconfirmed; retired legacy summary fields)
- All 7 data/engine regression mutations required by the Phase 2.5 brief:
  1. $500M commitment with draw=0 vs draw=None (neither becomes $500M funded)
  2. NBIS later confirms $2B drawn (only later vintage updates; commitment stays $3.5B)
  3. CORZ repays $125M of $925M draw -> balance $800M, peak $925M, contractual capacity note
  4. $500M bridge replaced by $500M notes -> confirmed repayment ($1B gross / $500M net)
     vs unconfirmed repayment (overlap flag, no inferred retirement)
  5. $500M loan paying $100M in 2027 and $400M in 2028 + Jan 2028 exclusion
     + settled-vs-unpaid 2027 installment separation
  6. Duplicate facilityId across feeds (count once) vs two distinct facilities in one filing (count twice)
  7. Inactive loan ("inactive" / legacy "Inactive"), historical fee mutation, corrupted citation
- Independent publication in methodologyResults[] regardless of alert status, and
  strict validator rejection of legacy refiWall2027DrawnOrMaturingUsdM / refiWall2027UsdM / $4.425B.
"""

from __future__ import annotations

import copy
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from scripts import build_stress_radar, validate
from scripts.methodology_rules import (
    MethodologyHoldError,
    evaluate_refinancing_exposure_v1,
    evaluate_refinancing_exposure_v1_safe,
    render_refinancing_exposure_v1,
)

ROOT_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT_DIR / "data"
OPENING_FIXTURE = ROOT_DIR / "tests" / "fixtures" / "refinancing_exposure_v1_opening_2026_12_30.json"


def _load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


class TestRefinancingExposureV1(unittest.TestCase):
    def setUp(self) -> None:
        self.comps_live = _load_json(DATA_DIR / "dc_loans_comps.json")
        self.deals_live = _load_json(DATA_DIR / "credit_deals.json")
        self.sr_live = _load_json(DATA_DIR / "stress_radar.json")
        self.opening_fixture = _load_json(OPENING_FIXTURE)

    def test_01_frozen_opening_disclosure_fixture_matches_expected_headline(self) -> None:
        fx = self.opening_fixture
        res = evaluate_refinancing_exposure_v1(
            fx["compsDoc"],
            fx["dealsDoc"],
            target_year=2027,
            cutoff_date=fx["cutoffDate"],
        )
        exp = fx["expected"]
        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["cutoffDate"], "2026-11-30")
        self.assertEqual(res["prospectiveFacilityCount"], exp["prospectiveFacilityCount"])
        self.assertEqual(res["verifiedBalanceFacilityCount"], exp["verifiedBalanceFacilityCount"])
        self.assertEqual(res["unconfirmedBalanceFacilityCount"], exp["unconfirmedBalanceFacilityCount"])
        self.assertAlmostEqual(res["totalCommittedAtSigningUsdM"], exp["totalCommittedAtSigningUsdM"], places=3)
        self.assertAlmostEqual(
            res["verifiedPrincipalDueInYearSubtotalUsdM"],
            exp["verifiedPrincipalDueInYearSubtotalUsdM"],
            places=3,
        )
        self.assertIsNone(res["combinedPrincipalDueInYearUsdM"])
        self.assertEqual(res["combinedPrincipalStatus"], exp["combinedPrincipalStatus"])
        self.assertAlmostEqual(res["historicalExtinguishmentFeesUsdM"], exp["historicalExtinguishmentFeesUsdM"], places=1)
        self.assertEqual(
            set(res["includedFacilityIds"]),
            {"fac-corz-2026-nov-bridge-1125m", "fac-nbis-2026-oct-bridge-3500m"},
        )

        headline = render_refinancing_exposure_v1(res, "summary_headline")
        self.assertEqual(headline, exp["headline"])
        self.assertNotIn("$4.425B", headline)
        self.assertNotIn("$4.43B", headline)

    def test_02_live_dec30_cutoff_captures_corz_dec18_draw_and_retires_legacy_fields(self) -> None:
        res = evaluate_refinancing_exposure_v1(
            self.comps_live,
            self.deals_live,
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["prospectiveFacilityCount"], 2)
        self.assertEqual(res["verifiedBalanceFacilityCount"], 1)
        self.assertEqual(res["unconfirmedBalanceFacilityCount"], 1)
        self.assertAlmostEqual(res["totalCommittedAtSigningUsdM"], 4625.0, places=3)
        self.assertAlmostEqual(res["verifiedPrincipalDueInYearSubtotalUsdM"], 1125.0, places=3)
        self.assertIsNone(res["combinedPrincipalDueInYearUsdM"])
        self.assertEqual(res["combinedPrincipalStatus"], "unverified")
        self.assertAlmostEqual(res["historicalExtinguishmentFeesExactUsdM"], 12.551, places=3)
        self.assertEqual(res["historicalExtinguishmentFeesExactUsd"], 12551000)
        self.assertAlmostEqual(res["historicalExtinguishmentFeesUsdM"], 12.6, places=1)

        corz = next(f for f in res["facilities"] if f["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
        self.assertEqual(corz["currentPrincipalM"], 1125.0)
        self.assertEqual(corz["peakDrawnM"], 1125.0)
        self.assertEqual(corz["balanceAsOfDate"], "2026-12-18")
        self.assertEqual(corz["latestAccessionNumber"], "0001839341-26-000037")
        self.assertEqual(len(corz["drawEvents"]), 2)

        nbis = next(f for f in res["facilities"] if f["facilityId"] == "fac-nbis-2026-oct-bridge-3500m")
        self.assertIsNone(nbis["currentPrincipalM"])
        self.assertIsNone(nbis["principalDueInYearM"])
        self.assertEqual(nbis["balanceStatus"], "unconfirmed")

        # Historical 2026 extinguishment citations point to Q3 10-Q filings, excluded from prospective counts
        hist = res["historicalExtinguishmentRecords"]
        self.assertEqual(len(hist), 2)
        self.assertEqual({h["accessionNumber"] for h in hist}, {"0001628280-26-071671", "0001839341-26-000030"})

        # Check live stress_radar.json summary retires legacy fields & distinguishes 2 facilities vs 3 cards
        summary = self.sr_live["summary"]
        self.assertNotIn("refiWall2027DrawnOrMaturingUsdM", summary)
        self.assertNotIn("refiWall2027UsdM", summary)
        self.assertEqual(summary["prospectiveRefiCount"], 2)
        self.assertEqual(summary["refiWallBucketCardCount"], 3)
        self.assertIsNone(summary["refiWall2027CombinedPrincipalDueUsdM"])
        self.assertEqual(summary["refiWall2027VerifiedPrincipalSubtotalUsdM"], 1125.0)
        self.assertEqual(summary["refiWall2027CommittedAtSigningUsdM"], 4625.0)

        # Published independently in methodologyResults[]
        pub = next((m for m in self.sr_live["methodologyResults"] if m.get("ruleId") == "refinancing_exposure_v1"), None)
        self.assertIsNotNone(pub)
        self.assertEqual(pub["totalCommittedAtSigningUsdM"], 4625.0)
        self.assertEqual(pub["verifiedPrincipalDueInYearSubtotalUsdM"], 1125.0)
        self.assertIsNone(pub["combinedPrincipalDueInYearUsdM"])

    def test_03_mutation_1_500m_commitment_zero_draw_vs_unknown_draw(self) -> None:
        base_rec = {
            "facilityId": "fac-test-zero-vs-null",
            "ticker": "TEST",
            "issuer": "Test Compute Corp.",
            "facility": "$500M 364-Day Bridge Facility",
            "closeDate": "2026-10-01",
            "maturityDate": "2027-09-30",
            "commitmentM": 500.0,
            "lifecycleStatus": "active",
            "spreadLabel": "SOFR + 500 bps",
            "accessionNumber": "0000000001-26-000001",
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/1/000000000126000001/test-8k.htm",
        }

        # Case A: Confirmed zero draw (0.0) stays 0.0 verified, NEVER promoted to $500M commitment
        zero_rec = {**base_rec, "peakDrawnM": 0.0, "currentPrincipalM": 0.0, "balanceAsOfDate": "2026-12-15", "balanceStatus": "verified"}
        res_zero = evaluate_refinancing_exposure_v1(
            {"asOf": "2026-12-30", "bridges2026": [zero_rec]},
            {"lastUpdated": "2026-12-30", "deals": []},
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res_zero["prospectiveFacilityCount"], 1)
        self.assertEqual(res_zero["verifiedBalanceFacilityCount"], 1)
        self.assertEqual(res_zero["unconfirmedBalanceFacilityCount"], 0)
        self.assertEqual(res_zero["totalCommittedAtSigningUsdM"], 500.0)
        self.assertEqual(res_zero["verifiedPrincipalDueInYearSubtotalUsdM"], 0.0)
        self.assertEqual(res_zero["combinedPrincipalDueInYearUsdM"], 0.0)
        self.assertEqual(res_zero["combinedPrincipalStatus"], "verified")
        self.assertEqual(res_zero["facilities"][0]["currentPrincipalM"], 0.0)

        # Case B: Unknown draw (None) stays None/unconfirmed, NEVER promoted to $500M commitment
        null_rec = {**base_rec, "peakDrawnM": None, "currentPrincipalM": None, "balanceAsOfDate": None, "balanceStatus": "unconfirmed"}
        res_null = evaluate_refinancing_exposure_v1(
            {"asOf": "2026-12-30", "bridges2026": [null_rec]},
            {"lastUpdated": "2026-12-30", "deals": []},
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res_null["prospectiveFacilityCount"], 1)
        self.assertEqual(res_null["verifiedBalanceFacilityCount"], 0)
        self.assertEqual(res_null["unconfirmedBalanceFacilityCount"], 1)
        self.assertEqual(res_null["totalCommittedAtSigningUsdM"], 500.0)
        self.assertEqual(res_null["verifiedPrincipalDueInYearSubtotalUsdM"], 0.0)
        self.assertIsNone(res_null["combinedPrincipalDueInYearUsdM"])
        self.assertEqual(res_null["combinedPrincipalStatus"], "unverified")
        self.assertIsNone(res_null["facilities"][0]["currentPrincipalM"])

    def test_04_mutation_2_nbis_later_confirms_2b_drawn_only_later_vintage_changes(self) -> None:
        deals_mut = copy.deepcopy(self.deals_live)
        nbis = next(d for d in deals_mut["deals"] if d.get("facilityId") == "fac-nbis-2026-oct-bridge-3500m")
        nbis["drawEvents"] = [
            {
                "date": "2027-01-15",
                "amountM": 2000.0,
                "kind": "draw",
                "accessionNumber": "0001104659-27-001234",
                "sourceUrl": "https://www.sec.gov/Archives/edgar/data/1513845/000110465927001234/nbis-6k-20270115.htm",
            }
        ]

        # Vintage 1 (2026-12-30): MUST remain unchanged (NBIS unconfirmed, combined due None)
        res_dec30 = evaluate_refinancing_exposure_v1(
            self.comps_live,
            deals_mut,
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res_dec30["totalCommittedAtSigningUsdM"], 4625.0)
        self.assertEqual(res_dec30["verifiedPrincipalDueInYearSubtotalUsdM"], 1125.0)
        self.assertIsNone(res_dec30["combinedPrincipalDueInYearUsdM"])
        self.assertEqual(res_dec30["combinedPrincipalStatus"], "unverified")
        nbis_dec30 = next(f for f in res_dec30["facilities"] if f["facilityId"] == "fac-nbis-2026-oct-bridge-3500m")
        self.assertIsNone(nbis_dec30["currentPrincipalM"])
        self.assertEqual(nbis_dec30["commitmentAtSigningM"], 3500.0)

        # Vintage 2 (2027-01-15): NBIS confirms $2B drawn, combined verified due = $3,125M, commitment stays $3.5B
        res_jan15 = evaluate_refinancing_exposure_v1(
            self.comps_live,
            deals_mut,
            target_year=2027,
            cutoff_date="2027-01-15",
        )
        self.assertEqual(res_jan15["totalCommittedAtSigningUsdM"], 4625.0)
        self.assertEqual(res_jan15["verifiedBalanceFacilityCount"], 2)
        self.assertEqual(res_jan15["unconfirmedBalanceFacilityCount"], 0)
        self.assertEqual(res_jan15["verifiedPrincipalDueInYearSubtotalUsdM"], 3125.0)
        self.assertEqual(res_jan15["combinedPrincipalDueInYearUsdM"], 3125.0)
        self.assertEqual(res_jan15["combinedPrincipalStatus"], "verified")
        nbis_jan15 = next(f for f in res_jan15["facilities"] if f["facilityId"] == "fac-nbis-2026-oct-bridge-3500m")
        self.assertEqual(nbis_jan15["commitmentAtSigningM"], 3500.0)
        self.assertEqual(nbis_jan15["currentPrincipalM"], 2000.0)
        self.assertEqual(nbis_jan15["balanceAsOfDate"], "2027-01-15")
        self.assertIn("$3.125B", render_refinancing_exposure_v1(res_jan15, "summary_headline"))

    def test_05_mutation_3_corz_repays_125m_of_925m_draw(self) -> None:
        fx = copy.deepcopy(self.opening_fixture)
        corz = next(b for b in fx["compsDoc"]["bridges2026"] if b["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
        corz["repaymentEvents"] = [
            {
                "date": "2026-12-10",
                "amountM": 125.0,
                "kind": "repayment",
                "accessionNumber": "0001839341-26-000099",
                "sourceUrl": "https://www.sec.gov/Archives/edgar/data/1839341/000183934126000099/corz-prepay.htm",
            }
        ]
        res = evaluate_refinancing_exposure_v1(
            fx["compsDoc"],
            fx["dealsDoc"],
            target_year=2027,
            cutoff_date="2026-12-15",
        )
        corz_out = next(f for f in res["facilities"] if f["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
        self.assertEqual(corz_out["currentPrincipalM"], 800.0)
        self.assertEqual(corz_out["peakDrawnM"], 925.0)
        self.assertEqual(corz_out["principalDueInYearM"], 800.0)
        self.assertEqual(corz_out["balanceAsOfDate"], "2026-12-10")
        self.assertIsNone(corz_out["remainingCapacityM"])
        self.assertIn("contractual", corz_out["remainingCapacityNote"].lower())

    def test_06_mutation_4_bridge_replaced_with_notes_confirmed_vs_unconfirmed_repayment(self) -> None:
        old_bridge = {
            "facilityId": "fac-synth-bridge-500",
            "ticker": "SYNT",
            "issuer": "Synth Power Corp.",
            "facility": "$500M 364-Day Bridge",
            "closeDate": "2026-06-01",
            "maturityDate": "2027-05-31",
            "commitmentM": 500.0,
            "peakDrawnM": 500.0,
            "currentPrincipalM": 500.0,
            "balanceAsOfDate": "2026-06-01",
            "balanceStatus": "verified",
            "lifecycleStatus": "active",
            "spreadLabel": "SOFR + 450 bps",
            "accessionNumber": "0000000002-26-000001",
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/2/000000000226000001/bridge.htm",
        }
        new_notes_unconfirmed = {
            "id": "deal-synth-notes-500",
            "facilityId": "fac-synth-notes-500",
            "ticker": "SYNT",
            "issuer": "Synth Power Corp.",
            "instrumentType": "Senior Secured Notes (144A)",
            "date": "2026-11-15",
            "issue_date": "2026-11-15",
            "maturityDate": "2031-11-15",
            "amountUsdM": 500.0,
            "currentPrincipalM": 500.0,
            "balanceAsOfDate": "2026-11-15",
            "balanceStatus": "verified",
            "lifecycleStatus": "active",
            "refinancesFacilityId": "fac-synth-bridge-500",
            "extinguishmentConfirmed": False,
            "accessionNumber": "0000000002-26-000002",
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/2/000000000226000002/notes.htm",
        }

        # Case A: Unconfirmed repayment -> bridge MUST remain active AND overlap flag MUST be raised
        res_unconf = evaluate_refinancing_exposure_v1(
            {"asOf": "2026-12-30", "bridges2026": [copy.deepcopy(old_bridge)]},
            {"lastUpdated": "2026-12-30", "deals": [copy.deepcopy(new_notes_unconfirmed)]},
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res_unconf["prospectiveFacilityCount"], 1)
        self.assertEqual(res_unconf["combinedPrincipalDueInYearUsdM"], 500.0)
        self.assertEqual(len(res_unconf["unresolvedRefinancingOverlaps"]), 1)
        ov = res_unconf["unresolvedRefinancingOverlaps"][0]
        self.assertEqual(ov["code"], "unconfirmed_refinancing_repayment")
        self.assertEqual(ov["existingFacilityId"], "fac-synth-bridge-500")
        self.assertEqual(ov["plannedReplacementFacilityId"], "fac-synth-notes-500")
        self.assertEqual(res_unconf["refinancingReplacements"], [])

        # Case B: Confirmed repayment -> $1B cumulative gross financing, $500M net replacement, 0 overlap flags, 0 due in 2027
        confirmed_notes = {
            **new_notes_unconfirmed,
            "extinguishmentConfirmed": True,
            "extinguishedDate": "2026-11-20",
        }
        res_conf = evaluate_refinancing_exposure_v1(
            {"asOf": "2026-12-30", "bridges2026": [copy.deepcopy(old_bridge)]},
            {"lastUpdated": "2026-12-30", "deals": [confirmed_notes]},
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res_conf["prospectiveFacilityCount"], 0)
        self.assertEqual(res_conf["combinedPrincipalDueInYearUsdM"], 0.0)
        self.assertEqual(res_conf["unresolvedRefinancingOverlaps"], [])
        self.assertEqual(len(res_conf["refinancingReplacements"]), 1)
        rep = res_conf["refinancingReplacements"][0]
        self.assertEqual(rep["retiredFacilityId"], "fac-synth-bridge-500")
        self.assertEqual(rep["replacementFacilityId"], "fac-synth-notes-500")
        self.assertEqual(rep["cumulativeGrossFinancingM"], 1000.0)
        self.assertEqual(rep["replacementCommitmentM"], 500.0)
        self.assertTrue(rep["extinguishmentConfirmed"])
        retired_excl = next(e for e in res_conf["excludedFacilities"] if e["facilityId"] == "fac-synth-bridge-500")
        self.assertEqual(retired_excl["exclusionCode"], "lifecycle_retired")

    def test_07_mutation_5_amortizing_installments_and_jan_2028_exclusion(self) -> None:
        amort_loan = {
            "id": "deal-amort-500",
            "facilityId": "fac-amort-500",
            "ticker": "AMRT",
            "issuer": "Amort Compute LLC",
            "instrumentType": "Term Loan",
            "date": "2026-08-01",
            "issue_date": "2026-08-01",
            "maturityDate": "2028-06-30",
            "amountUsdM": 500.0,
            "currentPrincipalM": 500.0,
            "balanceAsOfDate": "2026-08-01",
            "balanceStatus": "verified",
            "lifecycleStatus": "active",
            "scheduledPayments": [
                {"date": "2027-03-31", "amountM": 40.0},
                {"date": "2027-09-30", "amountM": 60.0},
                {"date": "2028-06-30", "amountM": 400.0},
            ],
            "accessionNumber": "0000000003-26-000001",
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/3/000000000326000001/amort.htm",
        }
        jan_2028_loan = {
            "id": "deal-jan2028-600",
            "facilityId": "fac-jan2028-600",
            "ticker": "NEXT",
            "issuer": "Next Year Infra Corp.",
            "instrumentType": "Bridge Facility",
            "date": "2026-12-01",
            "issue_date": "2026-12-01",
            "maturityDate": "2028-01-15",
            "amountUsdM": 600.0,
            "currentPrincipalM": 600.0,
            "balanceAsOfDate": "2026-12-01",
            "balanceStatus": "verified",
            "lifecycleStatus": "active",
            "accessionNumber": "0000000004-26-000001",
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/4/000000000426000001/jan2028.htm",
        }
        res = evaluate_refinancing_exposure_v1(
            {"asOf": "2026-12-30", "bridges2026": []},
            {"lastUpdated": "2026-12-30", "deals": [amort_loan, jan_2028_loan]},
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res["prospectiveFacilityCount"], 1)
        self.assertEqual(res["includedFacilityIds"], ["fac-amort-500"])
        self.assertEqual(res["combinedPrincipalDueInYearUsdM"], 100.0)
        fac = res["facilities"][0]
        self.assertEqual(fac["scheduledInstallmentsInYearM"], 100.0)
        self.assertEqual(fac["balloonAtMaturityInYearM"], 0.0)
        self.assertEqual(fac["principalDueInYearM"], 100.0)

        # Jan 2028 maturity must stay strictly outside 2027
        excl = next(e for e in res["excludedFacilities"] if e["facilityId"] == "fac-jan2028-600")
        self.assertEqual(excl["exclusionCode"], "outside_target_year")

        self.assertEqual(res["facilities"][0]["settledPriorInstallmentsM"], 0.0)
        # Explicitly settle the 2027-03-31 $40M payment -> settledPriorInstallmentsM becomes $40M, remaining $60M
        amort_settled = copy.deepcopy(amort_loan)
        amort_settled["scheduledPayments"][0]["settled"] = True
        amort_settled["scheduledPayments"][0]["settledDate"] = "2027-03-31"
        amort_settled["scheduledPayments"][0]["settledFiledDate"] = "2027-05-05"
        res_mid2027 = evaluate_refinancing_exposure_v1(
            {"asOf": "2027-07-01", "bridges2026": []},
            {"lastUpdated": "2027-07-01", "deals": [amort_settled]},
            target_year=2027,
            cutoff_date="2027-07-01",
        )
        self.assertEqual(res_mid2027["facilities"][0]["settledPriorInstallmentsM"], 40.0)
        self.assertEqual(res_mid2027["facilities"][0]["scheduledInstallmentsInYearM"], 60.0)
        self.assertEqual(res_mid2027["facilities"][0]["principalDueInYearM"], 60.0)

    def test_08_mutation_6_duplicate_facility_id_vs_two_facilities_in_one_filing(self) -> None:
        shared_url = "https://www.sec.gov/Archives/edgar/data/5/000000000526000001/joint-8k.htm"
        shared_acc = "0000000005-26-000001"
        bridge_a = {
            "facilityId": "fac-joint-tranche-a",
            "ticker": "JNT",
            "issuer": "Joint Infra Corp.",
            "facility": "$600M Tranche A Bridge",
            "closeDate": "2026-10-10",
            "maturityDate": "2027-10-09",
            "commitmentM": 600.0,
            "currentPrincipalM": 400.0,
            "balanceAsOfDate": "2026-10-10",
            "balanceStatus": "verified",
            "lifecycleStatus": "active",
            "accessionNumber": shared_acc,
            "sourceUrl": shared_url,
        }
        deal_a_dup = {
            "id": "deal-joint-a",
            "facilityId": "fac-joint-tranche-a",
            "ticker": "JNT",
            "issuer": "Joint Infra Corp.",
            "instrumentType": "Bridge Tranche A",
            "date": "2026-10-10",
            "issue_date": "2026-10-10",
            "maturityDate": "2027-10-09",
            "amountUsdM": 600.0,
            "currentPrincipalM": 400.0,
            "balanceAsOfDate": "2026-10-10",
            "balanceStatus": "verified",
            "lifecycleStatus": "active",
            "accessionNumber": shared_acc,
            "sourceUrl": shared_url,
        }
        res_dup = evaluate_refinancing_exposure_v1(
            {"asOf": "2026-12-30", "bridges2026": [bridge_a]},
            {"lastUpdated": "2026-12-30", "deals": [deal_a_dup]},
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res_dup["prospectiveFacilityCount"], 1)
        self.assertEqual(res_dup["totalCommittedAtSigningUsdM"], 600.0)
        self.assertEqual(res_dup["combinedPrincipalDueInYearUsdM"], 400.0)

        deal_b_same_filing = {
            "id": "deal-joint-b",
            "facilityId": "fac-joint-tranche-b",
            "ticker": "JNT",
            "issuer": "Joint Infra Corp.",
            "instrumentType": "Bridge Tranche B",
            "date": "2026-10-10",
            "issue_date": "2026-10-10",
            "maturityDate": "2027-10-09",
            "amountUsdM": 700.0,
            "currentPrincipalM": 500.0,
            "balanceAsOfDate": "2026-10-10",
            "balanceStatus": "verified",
            "lifecycleStatus": "active",
            "accessionNumber": shared_acc,
            "sourceUrl": shared_url,
        }
        res_two = evaluate_refinancing_exposure_v1(
            {"asOf": "2026-12-30", "bridges2026": [bridge_a]},
            {"lastUpdated": "2026-12-30", "deals": [deal_a_dup, deal_b_same_filing]},
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res_two["prospectiveFacilityCount"], 2)
        self.assertEqual(res_two["totalCommittedAtSigningUsdM"], 1300.0)
        self.assertEqual(res_two["combinedPrincipalDueInYearUsdM"], 900.0)

    def test_09_mutation_7_inactive_loan_fee_mutation_and_corrupted_citation(self) -> None:
        comps_mut = copy.deepcopy(self.comps_live)
        comps_mut["bridges2026"].append(
            {
                "facilityId": "fac-inactive-explicit",
                "ticker": "INAC",
                "issuer": "Inactive Test LLC",
                "facility": "$900M Cancelled Bridge",
                "closeDate": "2026-09-01",
                "maturityDate": "2027-09-01",
                "commitmentM": 900.0,
                "currentPrincipalM": 900.0,
                "balanceAsOfDate": "2026-09-01",
                "balanceStatus": "verified",
                "lifecycleStatus": "inactive",
                "accessionNumber": "0000000006-26-000001",
                "sourceUrl": "https://www.sec.gov/Archives/edgar/data/6/000000000626000001/inac1.htm",
            }
        )
        comps_mut["bridges2026"].append(
            {
                "facilityId": "fac-inactive-legacy-word",
                "ticker": "INA2",
                "issuer": "Legacy Inactive Corp.",
                "facility": "$800M Inactive Bridge",
                "closeDate": "2026-09-01",
                "maturityDate": "2027-09-01",
                "commitmentM": 800.0,
                "currentPrincipalM": 800.0,
                "balanceAsOfDate": "2026-09-01",
                "balanceStatus": "verified",
                "status": "Inactive — facility terminated prior to draw",
                "accessionNumber": "0000000006-26-000002",
                "sourceUrl": "https://www.sec.gov/Archives/edgar/data/6/000000000626000002/inac2.htm",
            }
        )
        wulf = next(b for b in comps_mut["bridges2026"] if b["facilityId"] == "fac-wulf-2026-mar-bridge-500m")
        wulf["extinguishmentLossExactUsd"] = 99900000
        wulf["extinguishmentLossM"] = 99.9

        res = evaluate_refinancing_exposure_v1(
            comps_mut,
            self.deals_live,
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res["prospectiveFacilityCount"], 2)
        self.assertEqual(res["totalCommittedAtSigningUsdM"], 4625.0)
        self.assertEqual(res["verifiedPrincipalDueInYearSubtotalUsdM"], 1125.0)
        self.assertIsNone(res["combinedPrincipalDueInYearUsdM"])
        self.assertAlmostEqual(res["historicalExtinguishmentFeesExactUsdM"], 105.335, places=3)
        self.assertAlmostEqual(res["historicalExtinguishmentFeesUsdM"], 105.3, places=1)
        excl_ids = {e["facilityId"] for e in res["excludedFacilities"]}
        self.assertIn("fac-inactive-explicit", excl_ids)
        self.assertIn("fac-inactive-legacy-word", excl_ids)

        # Corrupt a prospective facility citation -> MUST fail evidence check (hold)
        deals_bad = copy.deepcopy(self.deals_live)
        nbis = next(d for d in deals_bad["deals"] if d.get("facilityId") == "fac-nbis-2026-oct-bridge-3500m")
        nbis["sourceUrl"] = "http://insecure.example.com/broken"
        with self.assertRaises(MethodologyHoldError) as ctx:
            evaluate_refinancing_exposure_v1(self.comps_live, deals_bad, target_year=2027, cutoff_date="2026-12-30")
        self.assertEqual(ctx.exception.code, "citation_integrity_error")
        held = evaluate_refinancing_exposure_v1_safe(self.comps_live, deals_bad, target_year=2027, cutoff_date="2026-12-30")
        self.assertEqual(held["status"], "held")
        self.assertEqual(held["holdCode"], "citation_integrity_error")

        # Corrupt a historical extinguishment citation -> MUST ALSO fail evidence check
        comps_bad_hist = copy.deepcopy(self.comps_live)
        wulf_bad = next(b for b in comps_bad_hist["bridges2026"] if b["facilityId"] == "fac-wulf-2026-mar-bridge-500m")
        wulf_bad["extinguishmentSourceUrl"] = "http://corrupted.example.com/wulf-10q"
        held_hist = evaluate_refinancing_exposure_v1_safe(
            comps_bad_hist, self.deals_live, target_year=2027, cutoff_date="2026-12-30"
        )
        self.assertEqual(held_hist["status"], "held")
        self.assertEqual(held_hist["holdCode"], "citation_integrity_error")

    def test_10_validator_rejects_legacy_fields_and_4425b_reintroduction(self) -> None:
        errs_clean = validate.validate_stress_radar(
            self.sr_live,
            deals_doc=self.deals_live,
            bdc_doc=_load_json(DATA_DIR / "bdc_private_credit.json"),
            comps_doc=self.comps_live,
        )
        self.assertEqual(errs_clean, [])

        sr_old1 = copy.deepcopy(self.sr_live)
        sr_old1["summary"]["refiWall2027DrawnOrMaturingUsdM"] = 4425.0
        errs_old1 = validate.validate_stress_radar(
            sr_old1,
            deals_doc=self.deals_live,
            bdc_doc=_load_json(DATA_DIR / "bdc_private_credit.json"),
            comps_doc=self.comps_live,
        )
        self.assertTrue(any("refiWall2027DrawnOrMaturingUsdM" in e for e in errs_old1))

        sr_old2 = copy.deepcopy(self.sr_live)
        sr_old2["summary"]["refiWall2027UsdM"] = 4625.0
        errs_old2 = validate.validate_stress_radar(
            sr_old2,
            deals_doc=self.deals_live,
            bdc_doc=_load_json(DATA_DIR / "bdc_private_credit.json"),
            comps_doc=self.comps_live,
        )
        self.assertTrue(any("refiWall2027UsdM" in e for e in errs_old2))

        sr_bad_lbl = copy.deepcopy(self.sr_live)
        corz_sig = next(s for s in sr_bad_lbl["signals"] if s["id"] == "sig-bridge-corz-active")
        corz_sig["detail"] += " Part of $4.425B 2027 refi wall."
        errs_lbl = validate.validate_stress_radar(
            sr_bad_lbl,
            deals_doc=self.deals_live,
            bdc_doc=_load_json(DATA_DIR / "bdc_private_credit.json"),
            comps_doc=self.comps_live,
        )
        self.assertTrue(any("$4.425B" in e for e in errs_lbl))

    def test_11_published_independently_when_no_prospective_alert_fires(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            tdir = Path(td)
            for src in DATA_DIR.glob("*.json"):
                (tdir / src.name).write_text(src.read_text(encoding="utf-8"), encoding="utf-8")
            comps_empty = _load_json(tdir / "dc_loans_comps.json")
            comps_empty["bridges2026"] = [b for b in comps_empty["bridges2026"] if b.get("lifecycleStatus") == "retired"]
            (tdir / "dc_loans_comps.json").write_text(json.dumps(comps_empty), encoding="utf-8")
            deals_empty = _load_json(tdir / "credit_deals.json")
            deals_empty["deals"] = [
                d
                for d in deals_empty["deals"]
                if d.get("facilityId") not in {"fac-nbis-2026-oct-bridge-3500m", "fac-corz-2026-nov-bridge-1125m"}
            ]
            (tdir / "credit_deals.json").write_text(json.dumps(deals_empty), encoding="utf-8")

            sr_quiet = build_stress_radar.build_stress_radar_payload(
                data_dir=tdir,
                reference_date=datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc),
            )
            pub = next((m for m in sr_quiet["methodologyResults"] if m.get("ruleId") == "refinancing_exposure_v1"), None)
            self.assertIsNotNone(pub)
            self.assertEqual(pub["status"], "ok")
            self.assertFalse(pub["alertActive"])
            self.assertEqual(pub["prospectiveFacilityCount"], 0)
            self.assertEqual(pub["combinedPrincipalDueInYearUsdM"], 0.0)
            self.assertAlmostEqual(pub["historicalExtinguishmentFeesExactUsdM"], 12.551, places=3)
            self.assertAlmostEqual(pub["historicalExtinguishmentFeesUsdM"], 12.6, places=1)

    def test_12_bitemporal_knowledge_date_timeline_and_fixed_review_coverage(self) -> None:
        # 1. Nov 25, 2026: CORZ closed Nov 23, but opening 8-K was filed Nov 30 -> NOT publicly established on Nov 25!
        res_nov25 = evaluate_refinancing_exposure_v1(
            self.comps_live,
            self.deals_live,
            target_year=2027,
            cutoff_date="2026-11-25",
        )
        self.assertEqual(res_nov25["prospectiveFacilityCount"], 1)
        self.assertEqual(res_nov25["includedFacilityIds"], ["fac-nbis-2026-oct-bridge-3500m"])
        self.assertEqual(res_nov25["verifiedPrincipalDueInYearSubtotalUsdM"], 0.0)
        corz_excl = next(e for e in res_nov25["excludedFacilities"] if e["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
        self.assertEqual(corz_excl["exclusionCode"], "evidence_after_cutoff")

        # 2. Dec 19, 2026: CORZ $200M draw occurred Dec 18, but EDGAR accepted 8-K on Dec 21 -> ONLY $925M established!
        res_dec19 = evaluate_refinancing_exposure_v1(
            self.comps_live,
            self.deals_live,
            target_year=2027,
            cutoff_date="2026-12-19",
        )
        self.assertEqual(res_dec19["prospectiveFacilityCount"], 2)
        self.assertEqual(res_dec19["verifiedPrincipalDueInYearSubtotalUsdM"], 925.0)
        self.assertIsNone(res_dec19["combinedPrincipalDueInYearUsdM"])
        corz_19 = next(f for f in res_dec19["facilities"] if f["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
        self.assertEqual(corz_19["currentPrincipalM"], 925.0)
        self.assertEqual(corz_19["balanceAsOfDate"], "2026-11-23")
        self.assertEqual(corz_19["latestFilingDate"], "2026-11-30")
        self.assertEqual(corz_19["latestAccessionNumber"], "0001839341-26-000033")
        self.assertEqual(len(corz_19["drawEvents"]), 1)

        # 3. Dec 21, 2026 (after acceptance): $1.125B drawn as of Dec 18, preserving BOTH dates!
        res_dec21 = evaluate_refinancing_exposure_v1(
            self.comps_live,
            self.deals_live,
            target_year=2027,
            cutoff_date="2026-12-21",
        )
        corz_21 = next(f for f in res_dec21["facilities"] if f["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
        self.assertEqual(corz_21["currentPrincipalM"], 1125.0)
        self.assertEqual(corz_21["balanceAsOfDate"], "2026-12-18")
        self.assertEqual(corz_21["latestFilingDate"], "2026-12-21")
        self.assertEqual(corz_21["latestAccessionNumber"], "0001839341-26-000037")

        # 4. Next build run on 2027-01-05 WITHOUT new review: calculatedAt advances, reviewedThrough stays fixed at 2026-12-30!
        sr_future_build = build_stress_radar.build_stress_radar_payload(
            data_dir=DATA_DIR,
            reference_date=datetime(2027, 1, 5, 12, 0, tzinfo=timezone.utc),
        )
        pub_future = next(m for m in sr_future_build["methodologyResults"] if m.get("ruleId") == "refinancing_exposure_v1")
        self.assertEqual(pub_future["calculatedAt"], "2027-01-05")
        self.assertEqual(pub_future["reviewedThrough"], "2026-12-30")
        self.assertEqual(pub_future["cutoffDate"], "2026-12-30")

    def test_13_citation_cross_matching_url_accession_and_issuer_cik(self) -> None:
        # Case A: Swap real CORZ and NBIS URLs while keeping original accessions -> MUST fail accession match
        comps_swap_url = copy.deepcopy(self.comps_live)
        deals_swap_url = copy.deepcopy(self.deals_live)
        corz_b = next(b for b in comps_swap_url["bridges2026"] if b["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
        corz_d = next(d for d in deals_swap_url["deals"] if d.get("facilityId") == "fac-corz-2026-nov-bridge-1125m")
        nbis_d = next(d for d in deals_swap_url["deals"] if d.get("facilityId") == "fac-nbis-2026-oct-bridge-3500m")
        corz_url_orig = corz_b["sourceUrl"]
        nbis_url_orig = nbis_d["sourceUrl"]
        corz_b["sourceUrl"] = nbis_url_orig
        corz_d["sourceUrl"] = nbis_url_orig
        nbis_d["sourceUrl"] = corz_url_orig
        held_url = evaluate_refinancing_exposure_v1_safe(comps_swap_url, deals_swap_url, target_year=2027, cutoff_date="2026-12-30")
        self.assertEqual(held_url["status"], "held")
        self.assertEqual(held_url["holdCode"], "citation_integrity_error")
        self.assertIn("accession mismatch", held_url["holdReason"].lower())

        # Case B: Swap a complete valid URL+accession pair from NBIS onto CORZ -> MUST fail issuer CIK match
        comps_swap_pair = copy.deepcopy(self.comps_live)
        deals_swap_pair = copy.deepcopy(self.deals_live)
        corz_b2 = next(b for b in comps_swap_pair["bridges2026"] if b["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
        corz_d2 = next(d for d in deals_swap_pair["deals"] if d.get("facilityId") == "fac-corz-2026-nov-bridge-1125m")
        corz_b2["sourceUrl"] = nbis_url_orig
        corz_b2["accessionNumber"] = "0001104659-26-117978"
        corz_d2["sourceUrl"] = nbis_url_orig
        corz_d2["accessionNumber"] = "0001104659-26-117978"
        held_pair = evaluate_refinancing_exposure_v1_safe(comps_swap_pair, deals_swap_pair, target_year=2027, cutoff_date="2026-12-30")
        self.assertEqual(held_pair["status"], "held")
        self.assertEqual(held_pair["holdCode"], "citation_integrity_error")
        self.assertIn("cik mismatch", held_pair["holdReason"].lower())

    def test_14_ledger_overpayment_null_event_and_past_due_unconfirmed(self) -> None:
        base_fac = {
            "facilityId": "fac-ledger-test",
            "ticker": "LDGR",
            "cik": "0009999999",
            "issuer": "Ledger Test Corp.",
            "facility": "$500M Bridge",
            "closeDate": "2026-10-01",
            "filedDate": "2026-10-02",
            "maturityDate": "2027-09-30",
            "commitmentM": 500.0,
            "lifecycleStatus": "active",
            "accessionNumber": "0009999999-26-000001",
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/9999999/000999999926000001/ldgr.htm",
        }
        # 1. $500M draw + $600M repayment -> MUST hold (never silently floor at $0!)
        overpay = {
            **base_fac,
            "drawEvents": [{"date": "2026-10-01", "filedDate": "2026-10-02", "kind": "draw", "amountM": 500.0, "accessionNumber": "0009999999-26-000001", "sourceUrl": base_fac["sourceUrl"]}],
            "repaymentEvents": [{"date": "2026-11-01", "filedDate": "2026-11-02", "kind": "repayment", "amountM": 600.0, "accessionNumber": "0009999999-26-000001", "sourceUrl": base_fac["sourceUrl"]}],
        }
        held_over = evaluate_refinancing_exposure_v1_safe({"asOf": "2026-12-30", "bridges2026": [overpay]}, {"lastUpdated": "2026-12-30", "deals": []}, cutoff_date="2026-12-30")
        self.assertEqual(held_over["status"], "held")
        self.assertEqual(held_over["holdCode"], "inconsistent_ledger_balance")

        # 2. Missing/null draw event amount -> MUST hold (never coerce to 0!)
        null_ev = {
            **base_fac,
            "drawEvents": [{"date": "2026-10-01", "filedDate": "2026-10-02", "kind": "draw", "amountM": None, "accessionNumber": "0009999999-26-000001", "sourceUrl": base_fac["sourceUrl"]}],
        }
        held_null = evaluate_refinancing_exposure_v1_safe({"asOf": "2026-12-30", "bridges2026": [null_ev]}, {"lastUpdated": "2026-12-30", "deals": []}, cutoff_date="2026-12-30")
        self.assertEqual(held_null["status"], "held")
        self.assertEqual(held_null["holdCode"], "invalid_ledger_event")

        # 3. $100M payment past due without settlement evidence -> do NOT infer settled OR default!
        past_due_loan = {
            **base_fac,
            "maturityDate": "2028-06-30",
            "currentPrincipalM": 500.0,
            "balanceAsOfDate": "2026-10-01",
            "balanceStatus": "verified",
            "scheduledPayments": [
                {"date": "2027-03-31", "amountM": 100.0},
                {"date": "2028-06-30", "amountM": 400.0},
            ],
        }
        res_pd = evaluate_refinancing_exposure_v1(
            {"asOf": "2027-07-01", "bridges2026": [past_due_loan]},
            {"lastUpdated": "2027-07-01", "deals": []},
            target_year=2027,
            cutoff_date="2027-07-01",
        )
        self.assertEqual(res_pd["prospectiveFacilityCount"], 1)
        self.assertEqual(res_pd["facilities"][0]["settledPriorInstallmentsM"], 0.0)
        self.assertEqual(res_pd["facilities"][0]["pastDueUnconfirmedInstallmentsM"], 100.0)
        self.assertEqual(len(res_pd["unconfirmedPastDueInstallments"]), 1)
        self.assertEqual(res_pd["unconfirmedPastDueInstallments"][0]["status"], "settlement_unconfirmed")
        self.assertIsNone(res_pd["combinedPrincipalDueInYearUsdM"])
        self.assertEqual(res_pd["combinedPrincipalStatus"], "unverified")

    def test_15_cross_feed_draw_merge_conflict_and_two_same_ticker_bridges(self) -> None:
        # 1. Only opening draw in comps, both draws in credit_deals -> MUST yield $1,125M once!
        comps_only_open = copy.deepcopy(self.comps_live)
        corz_b = next(b for b in comps_only_open["bridges2026"] if b["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
        corz_b["drawEvents"] = [corz_b["drawEvents"][0]]
        res_merged = evaluate_refinancing_exposure_v1(comps_only_open, self.deals_live, target_year=2027, cutoff_date="2026-12-30")
        corz_m = next(f for f in res_merged["facilities"] if f["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
        self.assertEqual(corz_m["currentPrincipalM"], 1125.0)
        self.assertEqual(len(corz_m["drawEvents"]), 2)

        # 2. Conflicting draw amount on same (date, accession) across feeds -> MUST hold!
        deals_conflict = copy.deepcopy(self.deals_live)
        corz_d = next(d for d in deals_conflict["deals"] if d.get("facilityId") == "fac-corz-2026-nov-bridge-1125m")
        corz_d["drawEvents"][0]["amountM"] = 900.0
        held_conf = evaluate_refinancing_exposure_v1_safe(self.comps_live, deals_conflict, target_year=2027, cutoff_date="2026-12-30")
        self.assertEqual(held_conf["status"], "held")
        self.assertEqual(held_conf["holdCode"], "cross_feed_reconciliation_conflict")

        # 3. Two active bridges for the SAME ticker (CORZ) -> unique signal IDs & unique facilityId destinations!
        with tempfile.TemporaryDirectory() as td:
            tdir = Path(td)
            for src in DATA_DIR.glob("*.json"):
                (tdir / src.name).write_text(src.read_text(encoding="utf-8"), encoding="utf-8")
            comps_two = _load_json(tdir / "dc_loans_comps.json")
            corz_second = copy.deepcopy(
                next(b for b in comps_two["bridges2026"] if b["facilityId"] == "fac-corz-2026-nov-bridge-1125m")
            )
            corz_second["facilityId"] = "fac-corz-2026-dec-bridge-600m"
            corz_second["facility"] = "Dec 2026 Second CORZ Bridge"
            corz_second["commitmentM"] = 600.0
            corz_second["drawEvents"] = [
                {
                    "date": "2026-12-10",
                    "filedDate": "2026-12-12",
                    "kind": "draw",
                    "amountM": 600.0,
                    "accessionNumber": "0001839341-26-000033",
                    "sourceUrl": "https://www.sec.gov/Archives/edgar/data/1839341/000183934126000033/core-20261123.htm",
                }
            ]
            comps_two["bridges2026"].append(corz_second)
            (tdir / "dc_loans_comps.json").write_text(json.dumps(comps_two), encoding="utf-8")
            sr_two = build_stress_radar.build_stress_radar_payload(
                data_dir=tdir,
                reference_date=datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc),
            )
            corz_sigs = [s for s in sr_two["signals"] if s["bucket"] == "refi_wall" and s.get("ticker") == "CORZ"]
            self.assertEqual(len(corz_sigs), 2)
            self.assertEqual(len({s["id"] for s in corz_sigs}), 2)
            self.assertEqual(
                {s["targetRef"]["facilityId"] for s in corz_sigs},
                {"fac-corz-2026-nov-bridge-1125m", "fac-corz-2026-dec-bridge-600m"},
            )

    def test_16_2028_maturity_100m_2027_installment_with_unknown_total_balance(self) -> None:
        loan_2028 = {
            "id": "deal-2028-partial-100m",
            "facilityId": "fac-2028-partial-100m",
            "ticker": "PART",
            "cik": "0008888888",
            "issuer": "Partial Installment Corp.",
            "instrumentType": "Term Loan",
            "date": "2026-09-01",
            "issue_date": "2026-09-01",
            "maturityDate": "2028-09-01",
            "amountUsdM": 800.0,
            "currentPrincipalM": None,
            "balanceAsOfDate": None,
            "balanceStatus": "unconfirmed",
            "lifecycleStatus": "active",
            "scheduledPayments": [{"date": "2027-06-30", "amountM": 100.0}],
            "accessionNumber": "0008888888-26-000001",
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/8888888/000888888826000001/part.htm",
        }
        res = evaluate_refinancing_exposure_v1(
            {"asOf": "2026-12-30", "bridges2026": []},
            {"lastUpdated": "2026-12-30", "deals": [loan_2028]},
            target_year=2027,
            cutoff_date="2026-12-30",
        )
        self.assertEqual(res["prospectiveFacilityCount"], 1)
        self.assertEqual(res["verifiedBalanceFacilityCount"], 0)
        self.assertEqual(res["unconfirmedBalanceFacilityCount"], 1)
        self.assertEqual(res["verifiedPrincipalDueInYearSubtotalUsdM"], 100.0)
        self.assertIsNone(res["combinedPrincipalDueInYearUsdM"])
        self.assertEqual(res["combinedPrincipalStatus"], "unverified")
        fac = res["facilities"][0]
        self.assertIsNone(fac["currentPrincipalM"])
        self.assertEqual(fac["balanceStatus"], "unconfirmed")
        self.assertEqual(fac["scheduledInstallmentsInYearM"], 100.0)
        self.assertEqual(fac["principalDueInYearM"], 100.0)


if __name__ == "__main__":
    unittest.main()
