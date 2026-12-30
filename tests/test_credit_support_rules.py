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
            self.assertEqual(r_bad["rejectionPermitted"], "unknown")
            self.assertEqual(r_bad["outcomeBranch"], "rejection_blocked_unknown_capacity")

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
    # Test 4: Deemed Elections (Yr 3: 49.9% vs 50.0% vs wrong/missing measure vs >Yr 6),
    #         Unknown Timing, Tolling, Invoice/Payment Windows, Deferral & Insolvency
    # ------------------------------------------------------------------
    def test_4_deemed_elections_payment_deferral_and_insolvency_branch(self) -> None:
        leases = self._base_hawesville_leases()
        leases[0]["finalHallCommenced"] = True
        leases[0]["csaEffectiveDate"] = "2028-06-01"

        expiry_base = {
            "leaseCode": "CB-1",
            "yearsSinceCsaEffectiveDate": 3,
            "triggerType": "lease_payment_default",
            "defaultTriggerNoticeDelivered": True,
            "verificationPeriodExpired": True,
            "googleElection": "none",
            "deferralRequested": False,
        }

        # Year 3 silence + valid 49.9% -> deemed_rejection; distinguishes election from 45d notice/invoice & 30d payment!
        r_yr3_499 = evaluate_hawesville_csa_branch(
            leases,
            {**expiry_base, "installedTpuCapabilityPctOfCriticalPower": 49.9},
        )
        self.assertEqual(r_yr3_499["deemedElection"], "deemed_rejection")
        self.assertEqual(r_yr3_499["outcomeBranch"], "deemed_rejection")
        self.assertTrue(r_yr3_499["terminationTriggered"])
        self.assertEqual(r_yr3_499["landlordNoticeAndInvoiceWindowDays"], 45)
        self.assertEqual(r_yr3_499["googlePaymentWindowDaysFromInvoice"], 30)
        self.assertFalse(r_yr3_499["paymentDue"])
        self.assertEqual(r_yr3_499["paymentObligationStatus"], "awaiting_landlord_notice_and_invoice_within_45d")

        r_yr3_499_inv = evaluate_hawesville_csa_branch(
            leases,
            {
                **expiry_base,
                "installedTpuCapabilityPctOfCriticalPower": 49.9,
                "landlordTerminationNoticeAndInvoiceReceived": True,
            },
        )
        self.assertTrue(r_yr3_499_inv["paymentDue"])
        self.assertEqual(r_yr3_499_inv["paymentObligationStatus"], "due_within_30d_of_invoice_receipt")
        self.assertEqual(r_yr3_499_inv["terminationFeeStatus"], "formula_missing_inputs")
        self.assertIsNone(r_yr3_499_inv["terminationFeeUsdM"])

        # Year 3 silence + valid 50.0% / 50.1% -> deemed_assumption (§4(c))
        for pct in (50.0, 50.1):
            r_yr3_assump = evaluate_hawesville_csa_branch(
                leases,
                {**expiry_base, "installedTpuCapabilityPctOfCriticalPower": pct},
            )
            self.assertEqual(r_yr3_assump["deemedElection"], "deemed_assumption")
            self.assertEqual(r_yr3_assump["outcomeBranch"], "deemed_assumption")

        # Year 3 silence + actual power use 35% (wrong measure) OR missing valid measure -> UNRESOLVED, NO inferred fee!
        r_wrong_exp = evaluate_hawesville_csa_branch(
            leases,
            {
                **expiry_base,
                "installedTpuCapabilityPctOfCriticalPower": 35.0,
                "capacityMeasureType": "actual_electricity_use",
            },
        )
        self.assertEqual(r_wrong_exp["deemedElection"], "unresolved_capacity_measure")
        self.assertEqual(r_wrong_exp["outcomeBranch"], "unresolved_capacity_measure")
        self.assertFalse(r_wrong_exp["paymentDue"])
        self.assertIsNone(r_wrong_exp["terminationFeeUsdM"])
        self.assertEqual(r_wrong_exp["terminationFeeStatus"], "not_applicable")

        r_missing_exp = evaluate_hawesville_csa_branch(
            leases,
            {**expiry_base, "installedTpuCapabilityPctOfCriticalPower": None},
        )
        self.assertEqual(r_missing_exp["deemedElection"], "unresolved_capacity_measure")
        self.assertEqual(r_missing_exp["outcomeBranch"], "unresolved_capacity_measure")
        self.assertFalse(r_missing_exp["paymentDue"])
        self.assertEqual(r_missing_exp["terminationFeeStatus"], "not_applicable")

        # Unknown timing -> NEVER defaults to first 6 years!
        r_unknown_time = evaluate_hawesville_csa_branch(
            leases,
            {
                **expiry_base,
                "yearsSinceCsaEffectiveDate": None,
                "installedTpuCapabilityPctOfCriticalPower": 80.0,
            },
        )
        self.assertEqual(r_unknown_time["withinFirstSixYears"], "unknown")
        self.assertEqual(r_unknown_time["outcomeBranch"], "unresolved_unknown_timing")
        self.assertFalse(r_unknown_time["paymentDue"])

        # Tolling pushes Verification Period expiry past the 6th anniversary -> deemed_rejection
        r_tolled = evaluate_hawesville_csa_branch(
            leases,
            {
                **expiry_base,
                "yearsSinceCsaEffectiveDate": 5.9,
                "deferralTollingDays": 90,
                "installedTpuCapabilityPctOfCriticalPower": 80.0,
            },
        )
        self.assertIs(r_tolled["withinFirstSixYears"], False)
        self.assertEqual(r_tolled["deemedElection"], "deemed_rejection")

        # Contrast after Year 6 (Year 7) -> deemed_rejection (§4(c))
        r_yr7 = evaluate_hawesville_csa_branch(
            leases,
            {**expiry_base, "yearsSinceCsaEffectiveDate": 7, "installedTpuCapabilityPctOfCriticalPower": 80.0},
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
    # Test 5: §12(b)(iv) Role Qualification & Complete Guarantee Requirement
    # ------------------------------------------------------------------
    def test_5_affiliate_rating_without_binding_guaranty_does_not_terminate(self) -> None:
        leases = self._base_hawesville_leases()
        leases[0]["finalHallCommenced"] = True
        leases[0]["csaEffectiveDate"] = "2028-06-01"

        # Qualifying successor parent without binding guaranty -> NO automatic termination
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

        # Unrecognized role OR generic "affiliate" (even WITH undertaking!) -> NO automatic termination
        for bad_role in ("unrelated_entity", "affiliate", ""):
            r_bad_role = evaluate_hawesville_csa_branch(
                leases,
                {
                    "leaseCode": "CB-1",
                    "creditRatingEvent": {
                        "igMaintainedMonths": 4,
                        "ratedEntityRole": bad_role,
                        "bindingGuarantyDelivered": True,
                        "fullWrittenUndertakingDelivered": True,
                        "guarantyReasonablyAcceptableToLandlord": True,
                    },
                },
            )
            self.assertFalse(r_bad_role["creditRatingOutcome"]["automaticTermination"], f"Role {bad_role!r} must not terminate CSA")
            self.assertFalse(r_bad_role["creditRatingOutcome"]["roleEligibleUnder12biv"])

        # Incomplete undertaking (e.g. not full lease obligations or not acceptable to Landlord) -> NO termination
        r_incomplete = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "creditRatingEvent": {
                    "igMaintainedMonths": 4,
                    "ratedEntityRole": "tenant_subsidiary",
                    "bindingGuarantyDelivered": True,
                    "fullWrittenUndertakingDelivered": False,
                    "guarantyReasonablyAcceptableToLandlord": True,
                },
            },
        )
        self.assertFalse(r_incomplete["creditRatingOutcome"]["automaticTermination"])

        # Contrast: qualifying successor parent WITH full written undertaking acceptable to Landlord -> terminates
        r_with_guar = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "creditRatingEvent": {
                    "igMaintainedMonths": 4,
                    "ratedEntityRole": "tenant_successor_parent",
                    "bindingGuarantyDelivered": True,
                    "fullWrittenUndertakingDelivered": True,
                    "guarantyReasonablyAcceptableToLandlord": True,
                    "deliveredWithin30Days": True,
                },
            },
        )
        self.assertTrue(r_with_guar["creditRatingOutcome"]["automaticTermination"])
        self.assertEqual(r_with_guar["section4OperativeStatus"], "terminated")

    # ------------------------------------------------------------------
    # Test 6: Missing fee schedule, $5.25B project financing & payment-direction-only FSA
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

        # Filed FSA that ONLY directs payment to an account does NOT establish direct lender enforcement!
        r_pay_dir = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "googleFinancialSupportAgreementFiled": True,
                "fsaOnlyDirectsPaymentToAccount": True,
            },
        )
        self.assertEqual(r_pay_dir["directLenderClaimStatus"], "payment_direction_only_no_direct_enforcement_evidenced")

        # Filed FSA with explicit clause establishing direct right, enforcing party & scope -> documented_present
        r_direct = evaluate_hawesville_csa_branch(
            leases,
            {
                "leaseCode": "CB-1",
                "googleFinancialSupportAgreementFiled": True,
                "fsaOnlyDirectsPaymentToAccount": False,
                "fsaEnforcementClause": {
                    "establishesDirectEnforcementRight": True,
                    "enforcingParty": "U.S. Bank Trust Company, N.A. as Collateral Agent",
                    "scope": "Scheduled Termination Fee payable upon CSA Rejection",
                },
            },
        )
        self.assertEqual(r_direct["directLenderClaimStatus"], "documented_present")

    # ------------------------------------------------------------------
    # Test 7: Evidence confirms ONLY §4(a) specified collateral release vs 1 named guarantor release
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

        # Releasing 1 named guarantor under §9.17(b) retains the other 13!
        upd_1 = evaluate_revolver_collateral_update(
            wulf_rev,
            {
                "specifiedCollateralReleaseConfirmed": True,
                "separateGuarantorReleaseUnder917bConfirmed": True,
                "releasedGuarantorsUnder917b": ["Lake Mariner Data LLC"],
            },
        )
        self.assertEqual(upd_1["retainedGuarantorCount"], 13)
        self.assertEqual(upd_1["releasedGuarantorCount"], 1)
        self.assertEqual(upd_1["releasedGuarantors"], ["Lake Mariner Data LLC"])
        self.assertNotIn("Lake Mariner Data LLC", upd_1["retainedGuarantors"])

        # Unnamed blanket guarantor release flag is rejected
        with self.assertRaises(ValueError):
            evaluate_revolver_collateral_update(
                wulf_rev,
                {"separateGuarantorReleaseUnder917bConfirmed": True},
            )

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

        # Bitemporal regression matrix (Dec 15, Dec 20, Dec 21, Dec 30) WITH and WITHOUT Dec 30 refi_result supplied!
        for supplied_refi in (None, refi_res):
            # 2026-12-15: CORZ $925M drawn as of Nov 23 (never $1.125B drawn); Hawesville November sources ONLY!
            cs_15 = evaluate_credit_support_v1(
                self.deals_doc,
                refi_result=supplied_refi,
                cutoff_date="2026-12-15",
                calculated_at="2026-12-30",
            )
            self.assertEqual(cs_15["reviewedThrough"], "2026-12-15")
            self.assertEqual(cs_15["calculatedAt"], "2026-12-30")
            rec_a_15 = next(r for r in cs_15["records"] if r["dealId"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
            rec_c_15 = next(r for r in cs_15["records"] if r["dealId"] == "deal-2026-11-30-corz-bridge-ddtl")
            self.assertTrue(all(ev["filedDate"] <= "2026-12-15" for ev in rec_a_15["linkedEvidence"]))
            self.assertNotIn("Dec 16", rec_a_15["actualEvidenceSummary"])
            self.assertNotIn("Dec 28", rec_a_15["actualEvidenceSummary"])
            self.assertNotIn("$5.25B", rec_a_15["actualEvidenceSummary"])
            self.assertNotIn("$5.25B", rec_a_15["creditImplication"])
            self.assertNotIn("financingIssuer", rec_a_15["parties"])
            self.assertNotIn("Dec 28", rec_a_15["claims"][0]["clauseRefs"])
            self.assertEqual(rec_c_15["amount"]["drawnPrincipalUsdM"], 925.0)
            self.assertEqual(rec_c_15["amount"]["balanceAsOfDate"], "2026-11-23")
            self.assertIn("$925M drawn", rec_c_15["shortLabel"])
            self.assertNotIn("$1.125B drawn", rec_c_15["shortLabel"])
            self.assertIn("$1.125B", rec_c_15["actualEvidenceSummary"])  # Facility commitment valid throughout
            self.assertNotIn("Dec 21", rec_c_15["claims"][0]["clauseRefs"])

            # 2026-12-20: CORZ still $925M drawn; Hawesville Dec 16 pricing permitted, Dec 28 closing still excluded!
            cs_20 = evaluate_credit_support_v1(self.deals_doc, refi_result=supplied_refi, cutoff_date="2026-12-20")
            rec_a_20 = next(r for r in cs_20["records"] if r["dealId"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
            rec_c_20 = next(r for r in cs_20["records"] if r["dealId"] == "deal-2026-11-30-corz-bridge-ddtl")
            self.assertEqual(rec_c_20["amount"]["drawnPrincipalUsdM"], 925.0)
            self.assertIn("Dec 16", rec_a_20["actualEvidenceSummary"])
            self.assertNotIn("Dec 28", rec_a_20["actualEvidenceSummary"])
            self.assertNotIn("$5.25B", rec_a_20["creditImplication"])

            # 2026-12-21: CORZ $1.125B drawn as of Dec 18; Hawesville Dec 28 closing still excluded!
            cs_21 = evaluate_credit_support_v1(self.deals_doc, refi_result=supplied_refi, cutoff_date="2026-12-21")
            rec_a_21 = next(r for r in cs_21["records"] if r["dealId"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
            rec_c_21 = next(r for r in cs_21["records"] if r["dealId"] == "deal-2026-11-30-corz-bridge-ddtl")
            self.assertEqual(rec_c_21["amount"]["drawnPrincipalUsdM"], 1125.0)
            self.assertEqual(rec_c_21["amount"]["balanceAsOfDate"], "2026-12-18")
            self.assertIn("$1.125B drawn", rec_c_21["shortLabel"])
            self.assertNotIn("Dec 28", rec_a_21["actualEvidenceSummary"])
            self.assertNotIn("$5.25B", rec_a_21["creditImplication"])

        # Dynamic production response: CB-1 commenced on a copy of production input (CB-2/CB-3 stay pending, no default inferred)
        mod_doc = copy.deepcopy(self.deals_doc)
        haw = next(d for d in mod_doc["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
        haw["creditSupport"]["leases"][0]["finalHallCommenced"] = True
        haw["creditSupport"]["leases"][0]["operativeStatus"] = "in_force"
        haw["creditSupport"]["leases"][0]["csaEffectiveDate"] = "2026-12-29"
        haw["creditSupport"]["leases"][0]["commencementEvidenceDate"] = "2026-12-29"
        # Also release 1 named guarantor on WULF revolver (13 retained, 1 released)
        wrev = next(d for d in mod_doc["deals"] if d["id"] == "deal-2026-10-23-wulf-revolver-upsize-400m")
        wrev["creditSupport"]["releasedGuarantors"] = [
            {"name": "Lake Mariner Data LLC", "effectiveDate": "2026-12-29", "filedDate": "2026-12-29"}
        ]
        cs_dyn = evaluate_credit_support_v1(mod_doc, cutoff_date="2026-12-30")
        dyn_a = next(r for r in cs_dyn["records"] if r["dealId"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
        self.assertIn("CB-1 in force", dyn_a["shortLabel"])
        self.assertIn("CB-2, CB-3 pending", dyn_a["shortLabel"])
        self.assertNotIn("All three leases", dyn_a["actualEvidenceSummary"])
        self.assertEqual([c["operativeStatus"] for c in dyn_a["claims"]], ["in_force", "pending_conditions", "pending_conditions"])
        self.assertTrue(all(c["triggerStatus"] == "no_documented_trigger" for c in dyn_a["claims"]))

        dyn_b = next(r for r in cs_dyn["records"] if r["dealId"] == "deal-2026-10-23-wulf-revolver-upsize-400m")
        self.assertEqual(len(dyn_b["parties"]["guarantors"]), 13)
        self.assertEqual(dyn_b["parties"]["releasedGuarantors"], ["Lake Mariner Data LLC"])
        self.assertIn("13 active guarantors", dyn_b["shortLabel"])
        self.assertIn("13 active subsidiary guarantors", cs_dyn["pairSummaryAB"]["summary"])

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
