"""Acceptance & adversarial tests for the Phase 2.5 credit_support_v1 methodology rule."""

from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.methodology_rules import (  # noqa: E402
    CREDIT_SUPPORT_SCOPED_DEAL_IDS,
    MethodologyHoldError,
    evaluate_corz_guarantee_update,
    evaluate_credit_support_v1,
    evaluate_credit_support_v1_safe,
    evaluate_hawesville_csa_branch,
    evaluate_refinancing_exposure_v1,
    evaluate_revolver_collateral_update,
    render_credit_support_v1,
    validate_credit_support_consumer_text,
)

DATA_DIR = ROOT_DIR / "data"


class CreditSupportV1AcceptanceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.deals_doc = json.loads((DATA_DIR / "credit_deals.json").read_text(encoding="utf-8"))
        cls.comps_doc = json.loads((DATA_DIR / "dc_loans_comps.json").read_text(encoding="utf-8"))
        cls.stress_doc = json.loads((DATA_DIR / "stress_radar.json").read_text(encoding="utf-8"))
        cls.deals_by_id = {d["id"]: d for d in cls.deals_doc["deals"]}

    def _base_hawesville_leases(self) -> list[dict]:
        return [
            {"leaseCode": "CB-1", "firstHallDelivered": False, "finalHallCommenced": False, "csaEffectiveDate": None},
            {"leaseCode": "CB-2", "firstHallDelivered": False, "finalHallCommenced": False, "csaEffectiveDate": None},
            {"leaseCode": "CB-3", "firstHallDelivered": False, "finalHallCommenced": False, "csaEffectiveDate": None},
        ]

    # ------------------------------------------------------------------
    # Test 1: First hall delivered, last hall pending; CB-1 vs CB-2 independence
    # ------------------------------------------------------------------
    def test_1_first_hall_delivered_last_hall_pending_and_per_lease_independence(self) -> None:
        leases = self._base_hawesville_leases()
        leases[0]["firstHallDelivered"] = True
        leases[0]["finalHallCommenced"] = False

        res_pending = evaluate_hawesville_csa_branch(leases, {"leaseCode": "CB-1"})
        self.assertTrue(res_pending["leaseStates"]["CB-1"]["rentCanHaveBegun"])
        self.assertEqual(res_pending["leaseStates"]["CB-1"]["section4OperativeStatus"], "pending_conditions")
        self.assertEqual(res_pending["section4OperativeStatus"], "pending_conditions")
        self.assertFalse(res_pending["paymentDue"])

        # Completing CB-1 activates CB-1 ONLY and changes nothing under CB-2 or CB-3!
        leases[0]["finalHallCommenced"] = True
        leases[0]["csaEffectiveDate"] = "2028-03-01"
        res_cb2 = evaluate_hawesville_csa_branch(leases, {"leaseCode": "CB-2"})
        self.assertEqual(res_cb2["leaseStates"]["CB-1"]["section4OperativeStatus"], "in_force")
        self.assertEqual(res_cb2["leaseStates"]["CB-2"]["section4OperativeStatus"], "pending_conditions")
        self.assertEqual(res_cb2["leaseStates"]["CB-3"]["section4OperativeStatus"], "pending_conditions")
        self.assertEqual(res_cb2["section4OperativeStatus"], "pending_conditions")

    # ------------------------------------------------------------------
    # Test 2: Qualifying early default cured vs continuing at effectiveness
    # ------------------------------------------------------------------
    def test_2_early_pre_commencement_default_cured_vs_continuing(self) -> None:
        leases_pre = self._base_hawesville_leases()
        leases_pre[0]["firstHallDelivered"] = True
        # Pre-commencement default creates NO immediate §4 rent payment
        res_pre = evaluate_hawesville_csa_branch(
            leases_pre,
            {
                "leaseCode": "CB-1",
                "triggerType": "lease_payment_default",
                "defaultTriggerNoticeDelivered": True,
                "earlyPreCommencementDefault": {
                    "occurred": True,
                    "curedBeforeCsaEffectiveDate": False,
                    "continuingAtCsaEffectiveDate": True,
                },
            },
        )
        self.assertFalse(res_pre["paymentDue"])
        self.assertEqual(res_pre["outcomeBranch"], "section4_pending_final_hall_commencement")
        self.assertFalse(res_pre["earlyPreCommencementDefaultOutcome"]["immediateSection4RentPaymentDue"])
        self.assertTrue(res_pre["earlyPreCommencementDefaultOutcome"]["landlordCompletionRightsPreserved"])
        self.assertTrue(res_pre["earlyPreCommencementDefaultOutcome"]["googleVerificationRightsPreserved"])

        # Once CSA Effective Date arrives: cured event does NOT carry forward
        leases_eff = self._base_hawesville_leases()
        leases_eff[0]["finalHallCommenced"] = True
        leases_eff[0]["csaEffectiveDate"] = "2028-06-01"
        res_cured = evaluate_hawesville_csa_branch(
            leases_eff,
            {
                "leaseCode": "CB-1",
                "earlyPreCommencementDefault": {
                    "occurred": True,
                    "curedBeforeCsaEffectiveDate": True,
                    "continuingAtCsaEffectiveDate": False,
                },
            },
        )
        self.assertFalse(res_cured["earlyPreCommencementDefaultOutcome"]["carriesForward"])
        self.assertEqual(res_cured["earlyPreCommencementDefaultOutcome"]["status"], "cured_does_not_carry_forward")

        # Continuing event enters written Default Trigger Notice process upon CSA Effective Date
        res_cont = evaluate_hawesville_csa_branch(
            leases_eff,
            {
                "leaseCode": "CB-1",
                "earlyPreCommencementDefault": {
                    "occurred": True,
                    "curedBeforeCsaEffectiveDate": False,
                    "continuingAtCsaEffectiveDate": True,
                },
            },
        )
        self.assertTrue(res_cont["earlyPreCommencementDefaultOutcome"]["carriesForward"])
        self.assertTrue(res_cont["earlyPreCommencementDefaultOutcome"]["entersNoticeProcessOnCsaEffectiveDate"])
        self.assertTrue(res_cont["earlyPreCommencementDefaultOutcome"]["requiresWrittenDefaultTriggerNotice"])
        self.assertEqual(res_cont["earlyPreCommencementDefaultOutcome"]["status"], "enters_notice_process")

    # ------------------------------------------------------------------
    # Test 3: Year 3, Equipment Capacity Trigger 49.9% / 50.0% / 50.1% / None
    # ------------------------------------------------------------------
    def test_3_equipment_capacity_trigger_boundary_and_no_standalone_payment(self) -> None:
        leases = self._base_hawesville_leases()
        leases[0]["finalHallCommenced"] = True
        leases[0]["csaEffectiveDate"] = "2028-06-01"

        base_sc = {
            "leaseCode": "CB-1",
            "yearsSinceCsaEffectiveDate": 3,
            "triggerType": "lease_payment_default",
            "defaultTriggerNoticeDelivered": True,
            "googleElection": "reject",
        }
        # 49.9% strictly < 50.0% -> satisfies early-rejection threshold
        r_499 = evaluate_hawesville_csa_branch(leases, {**base_sc, "installedTpuCapabilityPctOfCriticalPower": 49.9})
        self.assertIs(r_499["equipmentCapacityTriggerStatus"], True)
        self.assertIs(r_499["rejectionPermitted"], True)
        self.assertEqual(r_499["outcomeBranch"], "rejection_elected")

        # 50.0% and 50.1% -> do NOT satisfy threshold
        for pct in (50.0, 50.1):
            r = evaluate_hawesville_csa_branch(leases, {**base_sc, "installedTpuCapabilityPctOfCriticalPower": pct})
            self.assertIs(r["equipmentCapacityTriggerStatus"], False, f"{pct}% must NOT trigger early rejection")
            self.assertIs(r["rejectionPermitted"], False)
            self.assertEqual(r["outcomeBranch"], "rejection_barred_within_six_years")

        # Missing capability -> unknown (never assumed fulfilled!)
        r_none = evaluate_hawesville_csa_branch(leases, {**base_sc, "installedTpuCapabilityPctOfCriticalPower": None})
        self.assertEqual(r_none["equipmentCapacityTriggerStatus"], "unknown")
        self.assertEqual(r_none["rejectionPermitted"], "unknown")
        self.assertEqual(r_none["outcomeBranch"], "rejection_blocked_unknown_capacity")

        # Wrong measure (actual electricity use / workload utilization / campus-wide MW) -> NOT a valid trigger!
        for bad_m in ("actual_electricity_use", "workload_utilization", "campus_wide_mw"):
            r_bad = evaluate_hawesville_csa_branch(
                leases,
                {**base_sc, "installedTpuCapabilityPctOfCriticalPower": 35.0, "capacityMeasureType": bad_m},
            )
            self.assertEqual(r_bad["equipmentCapacityTriggerStatus"], "wrong_measure")
            self.assertIs(r_bad["rejectionPermitted"], False)

        # Crossing 49.9% threshold ALONE without trigger & notice creates NO payment!
        r_alone = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "yearsSinceCsaEffectiveDate": 3,
                "triggerType": "none",
                "defaultTriggerNoticeDelivered": False,
                "installedTpuCapabilityPctOfCriticalPower": 49.9,
            },
        )
        self.assertIs(r_alone["equipmentCapacityTriggerStatus"], True)
        self.assertFalse(r_alone["paymentDue"])
        self.assertEqual(r_alone["outcomeBranch"], "no_trigger_no_payment")

    # ------------------------------------------------------------------
    # Test 4: Deemed Assumption (Yr 3) vs Deemed Rejection (>Yr 6), Deferral & Insolvency
    # ------------------------------------------------------------------
    def test_4_deemed_elections_payment_deferral_and_insolvency_branch(self) -> None:
        leases = self._base_hawesville_leases()
        leases[0]["finalHallCommenced"] = True
        leases[0]["csaEffectiveDate"] = "2028-06-01"

        # Year 3, Verification Period expires, no election, no deferral, no capacity trigger -> deemed_assumption (§4(c))
        r_yr3 = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "yearsSinceCsaEffectiveDate": 3,
                "triggerType": "lease_payment_default",
                "defaultTriggerNoticeDelivered": True,
                "installedTpuCapabilityPctOfCriticalPower": 80.0,
                "verificationPeriodExpired": True,
                "googleElection": "none",
                "deferralRequested": False,
            },
        )
        self.assertEqual(r_yr3["deemedElection"], "deemed_assumption")
        self.assertEqual(r_yr3["outcomeBranch"], "deemed_assumption")

        # Contrast after Year 6 (Year 7) -> deemed_rejection (§4(c))
        r_yr7 = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "yearsSinceCsaEffectiveDate": 7,
                "triggerType": "lease_payment_default",
                "defaultTriggerNoticeDelivered": True,
                "installedTpuCapabilityPctOfCriticalPower": 80.0,
                "verificationPeriodExpired": True,
                "googleElection": "none",
                "deferralRequested": False,
            },
        )
        self.assertEqual(r_yr7["deemedElection"], "deemed_rejection")
        self.assertEqual(r_yr7["outcomeBranch"], "deemed_rejection")

        # Payment-only default permits Deferral Option (§4(h))
        r_def = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "yearsSinceCsaEffectiveDate": 3,
                "triggerType": "lease_payment_default",
                "insolvencyEvent": False,
                "defaultTriggerNoticeDelivered": True,
                "deferralRequested": True,
            },
        )
        self.assertTrue(r_def["deferralPermitted"])
        self.assertEqual(r_def["outcomeBranch"], "deferral_active")

        # Separate Insolvency Event branch bars Deferral Option (§4(c), §4(h))
        r_ins = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "yearsSinceCsaEffectiveDate": 3,
                "triggerType": "insolvency_event",
                "defaultTriggerNoticeDelivered": True,
                "deferralRequested": True,
            },
        )
        self.assertFalse(r_ins["deferralPermitted"])
        self.assertEqual(r_ins["outcomeBranch"], "deferral_barred_insolvency")

    # ------------------------------------------------------------------
    # Test 5: Affiliate rating duration without binding Guarantee Requirement
    # ------------------------------------------------------------------
    def test_5_affiliate_rating_without_binding_guaranty_does_not_terminate(self) -> None:
        leases = self._base_hawesville_leases()
        leases[0]["finalHallCommenced"] = True
        leases[0]["csaEffectiveDate"] = "2028-06-01"

        r_no_guar = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "creditRatingEvent": {
                    "igMaintainedMonths": 4,
                    "ratedEntityRole": "tenant_successor_parent",
                    "bindingGuarantyDelivered": False,
                },
            },
        )
        self.assertFalse(r_no_guar["creditRatingOutcome"]["automaticTermination"])
        self.assertEqual(r_no_guar["section4OperativeStatus"], "in_force")

        # Contrast: same affiliate WITH binding written guaranty delivered -> automatic termination
        r_with_guar = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "creditRatingEvent": {
                    "igMaintainedMonths": 4,
                    "ratedEntityRole": "tenant_successor_parent",
                    "bindingGuarantyDelivered": True,
                },
            },
        )
        self.assertTrue(r_with_guar["creditRatingOutcome"]["automaticTermination"])
        self.assertEqual(r_with_guar["section4OperativeStatus"], "terminated")

    # ------------------------------------------------------------------
    # Test 6: Missing fee schedule or added $5.25B project financing amount
    # ------------------------------------------------------------------
    def test_6_missing_fee_schedule_or_project_financing_never_invents_fee_or_guarantee(self) -> None:
        leases = self._base_hawesville_leases()
        leases[0]["finalHallCommenced"] = True
        leases[0]["csaEffectiveDate"] = "2028-06-01"

        r = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "yearsSinceCsaEffectiveDate": 7,
                "triggerType": "lease_payment_default",
                "defaultTriggerNoticeDelivered": True,
                "googleElection": "reject",
                "terminationFeeSchedulePresent": False,
                "projectFinancingAmountUsdM": 5250.0,
                "googleFinancialSupportAgreementFiled": False,
            },
        )
        self.assertIsNone(r["terminationFeeUsdM"])
        self.assertEqual(r["terminationFeeStatus"], "formula_missing_inputs")
        self.assertIsNone(r["debtCapUsdM"])
        self.assertFalse(r["fullDebtGuarantee"])
        self.assertEqual(r["directLenderClaimStatus"], "undisclosed_unfiled_fsa")

    # ------------------------------------------------------------------
    # Test 7: Evidence confirms ONLY §4(a) specified collateral release on WULF revolver
    # ------------------------------------------------------------------
    def test_7_revolver_specified_collateral_release_retains_borrower_liens_and_14_guarantees(self) -> None:
        wulf_rev = self.deals_by_id["deal-2026-10-23-wulf-revolver-upsize-400m"]
        upd = evaluate_revolver_collateral_update(
            wulf_rev,
            {
                "specifiedCollateralReleaseConfirmed": True,
                "separateGuarantorReleaseUnder917bConfirmed": False,
            },
        )
        self.assertEqual(upd["subsidiaryAssetLiensStatus"], "released")
        self.assertEqual(upd["preExistingSubsidiaryEquityPledgeStatus"], "released")
        self.assertEqual(upd["borrowerAssetLiensStatus"], "in_force")
        self.assertEqual(upd["subsidiaryPaymentGuaranteesStatus"], "in_force")
        self.assertEqual(upd["retainedGuarantorCount"], 14)
        self.assertFalse(upd["googleLeaseSupportApplies"])

    # ------------------------------------------------------------------
    # Test 8: Add another CORZ guarantor (fixed principal, no cap) + WULF same-CIK citation swap REJECTED!
    # ------------------------------------------------------------------
    def test_8_corz_extra_guarantor_fixed_principal_and_same_cik_wulf_citation_swap_rejected(self) -> None:
        corz = self.deals_by_id["deal-2026-11-30-corz-bridge-ddtl"]
        upd = evaluate_corz_guarantee_update(
            corz,
            extra_guarantors=["Core Scientific Synthetic Expansion LLC"],
            extra_borrowers=["Core Scientific Finance IV LLC"],
        )
        self.assertEqual(upd["guarantorCount"], 10)
        self.assertEqual(upd["coBorrowerCount"], 3)
        self.assertEqual(upd["fundedPrincipalUsdM"], 1125.0)
        self.assertIsNone(upd["hardCapUsdM"])

        # Swap WULF Hawesville and WULF Revolver citations (BOTH share WULF CIK 0001083301!) -> MUST FAIL!
        swapped_doc = copy.deepcopy(self.deals_doc)
        s_by_id = {d["id"]: d for d in swapped_doc["deals"]}
        lease_d = s_by_id["deal-2026-11-04-wulf-anthropic-google-backstop"]
        rev_d = s_by_id["deal-2026-10-23-wulf-revolver-upsize-400m"]
        self.assertEqual(lease_d["cik"], rev_d["cik"])  # Same issuer CIK 0001083301!

        lease_d["sourceUrl"], rev_d["sourceUrl"] = rev_d["sourceUrl"], lease_d["sourceUrl"]
        lease_d["accessionNumber"], rev_d["accessionNumber"] = rev_d["accessionNumber"], lease_d["accessionNumber"]

        with self.assertRaises(MethodologyHoldError) as ctx:
            evaluate_credit_support_v1(swapped_doc)
        self.assertEqual(ctx.exception.code, "citation_integrity_error")

        safe_res = evaluate_credit_support_v1_safe(swapped_doc)
        self.assertEqual(safe_res["status"], "held")
        self.assertEqual(safe_res["holdCode"], "citation_integrity_error")

    # ------------------------------------------------------------------
    # Test 9: Single-consumer drift ("Google guarantees TeraWulf's $400M revolver") FAILS!
    # ------------------------------------------------------------------
    def test_9_single_consumer_search_snippet_drift_fails_validation(self) -> None:
        refi_res = evaluate_refinancing_exposure_v1(self.comps_doc, self.deals_doc, target_year=2027)
        cs_res = evaluate_credit_support_v1(self.deals_doc, refi_result=refi_res)

        # Valid search snippet passes
        valid_snip = render_credit_support_v1(cs_res, "search", deal_id="deal-2026-10-23-wulf-revolver-upsize-400m")
        validate_credit_support_consumer_text(
            cs_res,
            "deal-2026-10-23-wulf-revolver-upsize-400m",
            "global_search.snippet",
            valid_snip,
        )

        # Mutate ONLY the search snippet while the full record remains valid -> MUST FAIL!
        with self.assertRaises(MethodologyHoldError) as ctx:
            validate_credit_support_consumer_text(
                cs_res,
                "deal-2026-10-23-wulf-revolver-upsize-400m",
                "global_search.snippet",
                "Google guarantees TeraWulf's $400M revolver",
            )
        self.assertEqual(ctx.exception.code, "consumer_scope_violation")

    # ------------------------------------------------------------------
    # Test 10: Live 3-deal reconciliation, A+B pair summary & bitemporal cutoff gating
    # ------------------------------------------------------------------
    def test_10_live_three_deal_reconciliation_and_bitemporal_gating(self) -> None:
        refi_res = evaluate_refinancing_exposure_v1(self.comps_doc, self.deals_doc, target_year=2027)
        cs_res = evaluate_credit_support_v1(self.deals_doc, refi_result=refi_res)

        self.assertEqual(cs_res["status"], "ok")
        self.assertEqual(cs_res["recordCount"], 3)
        self.assertEqual(cs_res["claimCount"], 5)
        self.assertEqual(cs_res["scopedDealIds"], list(CREDIT_SUPPORT_SCOPED_DEAL_IDS))

        # Verify A + B pair summary
        pair_ab = cs_res["pairSummaryAB"]
        self.assertEqual(pair_ab["linkedRecordCount"], 2)
        self.assertEqual(pair_ab["debtFacilityCount"], 1)
        self.assertEqual(pair_ab["debtFacilityCommitmentUsdM"], 400.0)
        self.assertEqual(pair_ab["leaseSupportRecordCount"], 1)
        self.assertIsNone(pair_ab["leaseSupportDebtPrincipalUsdM"])
        self.assertFalse(pair_ab["googleAppliesToRevolver"])

        # Verify Hawesville exact short label & per-lease pending_conditions
        rec_a = next(r for r in cs_res["records"] if r["dealId"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
        self.assertEqual(rec_a["shortLabel"], "Conditional Google lease support · final-hall commencement required per lease.")
        self.assertEqual([c["leaseCode"] for c in rec_a["claims"]], ["CB-1", "CB-2", "CB-3"])
        self.assertTrue(all(c["operativeStatus"] == "pending_conditions" for c in rec_a["claims"]))

        # Verify CORZ reuses dated $1.125B balance & has no hard cap
        rec_c = next(r for r in cs_res["records"] if r["dealId"] == "deal-2026-11-30-corz-bridge-ddtl")
        self.assertEqual(rec_c["amount"]["drawnPrincipalUsdM"], 1125.0)
        self.assertEqual(rec_c["amount"]["balanceAsOfDate"], "2026-12-18")
        self.assertIsNone(rec_c["amount"]["hardCapUsdM"])

        # Bitemporal cutoff 2026-12-15: Dec 21 CORZ draw ($200M) and Dec 16/28 WULF 8-Ks excluded!
        cs_dec15 = evaluate_credit_support_v1(self.deals_doc, cutoff_date="2026-12-15")
        rec_a_15 = next(r for r in cs_dec15["records"] if r["dealId"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
        rec_c_15 = next(r for r in cs_dec15["records"] if r["dealId"] == "deal-2026-11-30-corz-bridge-ddtl")
        self.assertTrue(all(ev["filedDate"] <= "2026-12-15" for ev in rec_a_15["linkedEvidence"]))
        self.assertEqual(rec_c_15["amount"]["drawnPrincipalUsdM"], 925.0)
        self.assertEqual(rec_c_15["amount"]["balanceAsOfDate"], "2026-11-23")

        # Confirm published stress_radar.json includes credit_support_v1 in methodologyResults[]
        pub_cs = next(
            (r for r in (self.stress_doc.get("methodologyResults") or []) if r.get("ruleId") == "credit_support_v1"),
            None,
        )
        self.assertIsNotNone(pub_cs)
        self.assertEqual(pub_cs["status"], "ok")
        self.assertEqual(pub_cs["claimCount"], 5)


if __name__ == "__main__":
    unittest.main()
