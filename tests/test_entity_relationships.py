"""Phase 3.0 Legal Entities, Obligations & Evidence Acceptance Suite (T01-T21).

Runs strictly offline against frozen December 30, 2026 source excerpts and
independently hand-authored expected answers in tests/fixtures/entity_relationships/,
plus structural/reproducibility checks on the live repository without pinning
future live updates to December totals.
"""

from __future__ import annotations

import copy
import json
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.build_entity_relationships import main as cli_main  # noqa: E402
from scripts.entity_relationships import (  # noqa: E402
    EntityRelationshipError,
    atomic_write_json,
    build_bdc_decision_ledger,
    build_entity_relationships_snapshot,
    canonical_json_bytes,
    classify_maturity_precision,
    entity_roles,
    explain,
    format_accession,
    group_context,
    instrument_context,
    make_position_key,
    normalize_cik,
    normalize_spv_label,
    position_resolution,
    sum_measure_by_balance_key,
    validate_snapshot,
)
from scripts.methodology_rules import (  # noqa: E402
    evaluate_bdc_population_v1_safe,
    evaluate_credit_support_v1_safe,
    evaluate_refinancing_exposure_v1_safe,
)

FIXTURE_DIR = ROOT_DIR / "tests" / "fixtures" / "entity_relationships"
FROZEN_INPUTS_PATH = FIXTURE_DIR / "frozen_pilot_inputs_2026_12_30.json"
EXPECTED_PATH = FIXTURE_DIR / "pilot_expected_2026_12_30.json"


def _make_reviewed_frozen(base_frozen: dict) -> dict:
    """Create an in-memory reviewed (accepted) copy of frozen inputs with complete source+target endpoint basis."""
    fx = copy.deepcopy(base_frozen)
    for a in fx["evidenceDoc"].get("assertions") or []:
        if a.get("reviewStatus") == "proposed":
            a["reviewStatus"] = "accepted"
            a["reviewedOn"] = str(a.get("availableOn") or "2026-12-30")
    for d in fx["dealsDoc"].get("deals") or []:
        if isinstance(d.get("creditSupport"), dict):
            d["creditSupport"]["reviewStatus"] = "accepted"
            d["creditSupport"]["reviewedOn"] = str(d.get("date") or "2026-12-30")
    funds_by_doc = {f["docId"]: f for f in (fx["bdcDoc"].get("funds") or [])}
    xwalk = fx["registryDoc"].get("bdcFundEntityCrosswalk") or {}
    rows_by_key = {
        make_position_key(str(p.get("period") or fx["bdcDoc"].get("asOf")), str(p["docId"]), str(p["id"])): p
        for p in (fx["bdcDoc"].get("positions") or [])
    }
    for k, dec in (fx["evidenceDoc"].get("bdcPositionDecisions") or {}).items():
        if not dec.get("decidedOn"):
            dec["decidedOn"] = "2026-12-30"
        if dec.get("resolution") == "confirmed" and dec.get("reviewStatus") == "proposed":
            dec["reviewStatus"] = "accepted"
            dec["decidedOn"] = "2026-12-30"
            row = rows_by_key.get(k)
            if row:
                fd = funds_by_doc.get(row["docId"], {})
                veh = str(row.get("vehicle") or "direct_bdc")
                dec["reviewedSourceBasis"] = {
                    "positionKey": k,
                    "sourcePositionId": row["id"],
                    "docId": row["docId"],
                    "accessionNumber": format_accession(fd.get("latestAccession") or ""),
                    "sourceUrl": str(fd.get("sourceUrl") or row.get("sourceUrl") or ""),
                    "filingCik": normalize_cik(fd.get("cik") or row.get("cik")),
                    "period": str(row.get("period") or fx["bdcDoc"].get("asOf")),
                    "holderEntityId": xwalk.get(row.get("fund")),
                    "holderFund": row.get("fund"),
                    "vehicle": veh,
                    "holdingBasis": "look_through_unconsolidated_jv" if veh == "unconsolidated_jv" else "direct",
                    "jvOwnershipPct": float(row.get("jvOwnershipPct", 100)),
                    "normalizedObligor": normalize_spv_label(str(row.get("spv") or "")),
                    "tranche": row.get("tranche"),
                    "seniority": row.get("seniority"),
                    "rateType": row.get("rateType"),
                    "spreadBps": row.get("spreadBps"),
                    "maturity": row.get("maturity"),
                    "maturityPrecision": classify_maturity_precision(row.get("maturity")),
                }
                if dec.get("targetId"):
                    dec["reviewedTargetBasis"] = {
                        "targetType": dec.get("targetType") or "instrument",
                        "targetId": dec["targetId"],
                        "targetKind": "facility",
                        "targetProfileId": dec["targetId"],
                    }
    return fx


class EntityRelationshipsAcceptanceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.frozen = json.loads(FROZEN_INPUTS_PATH.read_text(encoding="utf-8"))
        cls.reviewed_frozen = _make_reviewed_frozen(cls.frozen)
        cls.expected = json.loads(EXPECTED_PATH.read_text(encoding="utf-8"))
        cls.snap = build_entity_relationships_snapshot(
            registry_doc=cls.frozen["registryDoc"],
            evidence_doc=cls.frozen["evidenceDoc"],
            deals_doc=cls.frozen["dealsDoc"],
            bdc_doc=cls.frozen["bdcDoc"],
            comps_doc=cls.frozen["compsDoc"],
            as_of="2026-12-30",
            known_by="2026-12-30",
            public_redaction=True,
        )
        cls.snap_unredacted = build_entity_relationships_snapshot(
            registry_doc=cls.frozen["registryDoc"],
            evidence_doc=cls.frozen["evidenceDoc"],
            deals_doc=cls.frozen["dealsDoc"],
            bdc_doc=cls.frozen["bdcDoc"],
            comps_doc=cls.frozen["compsDoc"],
            as_of="2026-12-30",
            known_by="2026-12-30",
            public_redaction=False,
        )
        cls.reviewed_snap = build_entity_relationships_snapshot(
            registry_doc=cls.reviewed_frozen["registryDoc"],
            evidence_doc=cls.reviewed_frozen["evidenceDoc"],
            deals_doc=cls.reviewed_frozen["dealsDoc"],
            bdc_doc=cls.reviewed_frozen["bdcDoc"],
            comps_doc=cls.reviewed_frozen["compsDoc"],
            as_of="2026-12-30",
            known_by="2026-12-30",
            public_redaction=True,
        )
        cls.reviewed_snap_unredacted = build_entity_relationships_snapshot(
            registry_doc=cls.reviewed_frozen["registryDoc"],
            evidence_doc=cls.reviewed_frozen["evidenceDoc"],
            deals_doc=cls.reviewed_frozen["dealsDoc"],
            bdc_doc=cls.reviewed_frozen["bdcDoc"],
            comps_doc=cls.reviewed_frozen["compsDoc"],
            as_of="2026-12-30",
            known_by="2026-12-30",
            public_redaction=False,
        )

    def _build_mutated(
        self,
        *,
        registry_doc=None,
        evidence_doc=None,
        deals_doc=None,
        bdc_doc=None,
        comps_doc=None,
        as_of="2026-12-30",
        known_by="2026-12-30",
        public_redaction=True,
        reviewed=False,
    ) -> dict:
        base = self.reviewed_frozen if reviewed else self.frozen
        return build_entity_relationships_snapshot(
            registry_doc=registry_doc if registry_doc is not None else copy.deepcopy(base["registryDoc"]),
            evidence_doc=evidence_doc if evidence_doc is not None else copy.deepcopy(base["evidenceDoc"]),
            deals_doc=deals_doc if deals_doc is not None else copy.deepcopy(base["dealsDoc"]),
            bdc_doc=bdc_doc if bdc_doc is not None else copy.deepcopy(base["bdcDoc"]),
            comps_doc=comps_doc if comps_doc is not None else copy.deepcopy(base["compsDoc"]),
            as_of=as_of,
            known_by=known_by,
            public_redaction=public_redaction,
        )

    # ------------------------------------------------------------------
    # T01: Query group, parent and DDTL 5.5 separately
    # ------------------------------------------------------------------
    def test_T01_coreweave_group_parent_ddtl55_isolation(self) -> None:
        exp = self.expected["coreweave"]
        # Unreviewed (proposed) live-state fixture keeps proposed assertions in pendingReview, never directRoles
        live_ddtl55 = instrument_context(self.snap, exp["ddtl55InstrumentId"])
        self.assertEqual(live_ddtl55["status"], "partial")
        self.assertEqual(live_ddtl55["records"]["confirmedHoldings"], [])
        self.assertTrue(len(live_ddtl55["pendingReview"]) >= 1)

        # Reviewed (accepted) fixture verifies full legal isolation on accepted assertions
        grp = group_context(self.reviewed_snap, exp["groupId"])
        parent = entity_roles(self.reviewed_snap, exp["parentEntityId"])
        ddtl55 = instrument_context(self.reviewed_snap, exp["ddtl55InstrumentId"])

        self.assertEqual(grp["query"], "groupContext")
        self.assertEqual(parent["query"], "entityRoles")
        self.assertEqual(ddtl55["query"], "instrumentContext")

        # Group has no consolidated debt figure
        self.assertNotIn("totalExposure", grp["records"])
        self.assertNotIn("consolidatedDebt", grp["records"])

        # Parent guarantees DDTL 5.5, provides bad-acts support on DDTL 4.5, issues converts; NEVER borrows SPV loans
        p_roles = parent["records"]["directRoles"]
        self.assertTrue(
            any(
                r["predicate"] == "guarantees"
                and r["instrumentId"] == exp["ddtl55InstrumentId"]
                and r["capacity"] == "parent_guarantor"
                for r in p_roles
            )
        )
        self.assertFalse(
            any(
                r["predicate"] == "borrower_under" and r["instrumentId"] in exp["parentMustNotBeBorrowerOn"]
                for r in p_roles
            )
        )
        # No guarantee payment has occurred
        self.assertNotIn("guarantee_payment", ddtl55["records"]["amountsByMeasure"])

        # DDTL 5.5 has SPV borrower, parent guarantor, holdco pledgor, one $2,600M commitment, and ZERO 4.5 / converts leakage
        borrowers = ddtl55["records"]["partiesByRole"].get("borrower_under") or []
        self.assertEqual([b["entityId"] for b in borrowers], [exp["ddtl55BorrowerEntityId"]])
        commits = ddtl55["records"]["amountsByMeasure"].get("commitment") or []
        self.assertEqual(len(commits), 1)
        self.assertEqual(commits[0]["value"], exp["ddtl55CommitmentUsdM"])
        ddtl55_blob = json.dumps(ddtl55["records"])
        for forbidden_ins in exp["ddtl55MustExcludeInstruments"]:
            self.assertNotIn(forbidden_ins, ddtl55_blob)
        self.assertEqual(
            [m["profileId"] for m in ddtl55["records"]["modelProfiles"]],
            [exp["ddtl55ModelProfileId"]],
        )

        # Unknown ID yields typed error, never falls back to group
        bad = entity_roles(self.snap, "ent-does-not-exist")
        self.assertEqual(bad["status"], "error")
        self.assertEqual(bad["error"]["code"], "unknown_id")

    # ------------------------------------------------------------------
    # T02: Change V-V to V or IV-V while retaining matching coupon -> no auto-merge
    # ------------------------------------------------------------------
    def test_T02_spv_variant_mutation_reopens_resolution(self) -> None:
        for mutated_name in ("CoreWeave Financing DDTL V, LLC", "CoreWeave Financing DDTL IV-V, LLC"):
            bdc_mut = copy.deepcopy(self.frozen["bdcDoc"])
            for p in bdc_mut["positions"]:
                if p["id"] == "bdc-pos-15":
                    p["spv"] = mutated_name
            snap_mut = self._build_mutated(bdc_doc=bdc_mut)
            pkey = make_position_key("2026-09-30", "aci_10q_q3_2026", "bdc-pos-15")
            res = position_resolution(snap_mut, pkey)
            self.assertEqual(res["records"]["resolution"], "unresolved")
            self.assertIsNone(res["records"]["targetId"])
            self.assertEqual(res["records"]["rawSpv"], mutated_name)
            # Must NOT emit a holds_position_in assertion for reopened row
            ddtl55 = instrument_context(snap_mut, "ins-crwv-ddtl-55")
            self.assertNotIn(
                "ent-bdc-aci",
                [h["entityId"] for h in ddtl55["records"]["confirmedHoldings"]],
            )

    # ------------------------------------------------------------------
    # T03: Position 14 and positions 21-25 individual decisions + pos 25 null par
    # ------------------------------------------------------------------
    def test_T03_bdc_position_14_and_21_to_25_decisions_and_null_par(self) -> None:
        exp_vv = self.expected["coreweave"]["bdcCohorts"]["DDTL_VV_550"]
        # Live curated research/relationship_evidence.json (unreviewed) has 0 confirmed/accepted and 7 proposed candidates
        from scripts.build_entity_relationships import build_from_repo

        live_unredacted = build_from_repo(ROOT_DIR, as_of="2026-12-30", known_by="2026-12-30", public_redaction=False)
        live_ledger = build_bdc_decision_ledger(live_unredacted)
        live_vv = [r for r in live_ledger if r["cohort"] == "DDTL_VV_550"]
        self.assertEqual(len(live_vv), exp_vv["observedCount"])
        self.assertEqual([r["positionKey"] for r in live_vv if r["resolution"] == "confirmed"], [])
        self.assertEqual(
            sorted(r["positionKey"] for r in live_vv if r["resolution"] == "candidate"),
            sorted(exp_vv["confirmedFacilityLinkIds"]),
        )

        # Reviewed (accepted) fixture confirms the 7 reviewed links and holds the 4 unresolved rows
        ledger = build_bdc_decision_ledger(self.reviewed_snap_unredacted)
        by_key = {r["positionKey"]: r for r in ledger}

        # Reconcile DDTL_VV_550 confirmed vs unresolved counts from evidence (7 confirmed, 4 unresolved)
        vv_rows = [r for r in ledger if r["cohort"] == "DDTL_VV_550"]
        self.assertEqual(len(vv_rows), exp_vv["observedCount"])
        confirmed_keys = sorted(r["positionKey"] for r in vv_rows if r["resolution"] == "confirmed")
        unresolved_keys = sorted(r["positionKey"] for r in vv_rows if r["resolution"] != "confirmed")
        self.assertEqual(confirmed_keys, sorted(exp_vv["confirmedFacilityLinkIds"]))
        self.assertEqual(unresolved_keys, sorted(exp_vv["unresolvedFacilityLinkIds"]))

        # Position 14 (Nuveen in DDTL_V_450 reporting V-V) -> explicit conflict
        p14_key = "bdc:2026-09-30:ncpif_10q_q3_2026:bdc-pos-14"
        p14 = position_resolution(self.reviewed_snap, p14_key)
        self.assertEqual(p14["status"], "held")
        self.assertEqual(p14["records"]["resolution"], "conflict")
        self.assertIsNone(p14["records"]["targetId"])
        self.assertTrue(len(p14["records"]["reason"]) > 20)

        # Positions 21, 22, 23, 25 -> individual unresolved decisions with distinct reasons; 24 confirmed; 25 null funded par
        for pid, doc_id, exp_res in (
            ("bdc-pos-21", "psbd_10q_q3_2026", "unresolved"),
            ("bdc-pos-22", "spcc_10q_q3_2026", "unresolved"),
            ("bdc-pos-23", "blk_10q_q3_2026", "unresolved"),
            ("bdc-pos-24", "ncpif_10q_q3_2026", "confirmed"),
            ("bdc-pos-25", "fbcc_10q_q3_2026", "unresolved"),
        ):
            pk = make_position_key("2026-09-30", doc_id, pid)
            pr = position_resolution(self.reviewed_snap, pk)
            self.assertEqual(pr["records"]["resolution"], exp_res, f"Unexpected resolution for {pk}")
            self.assertTrue(pr["records"]["reason"].strip())
            if exp_res != "confirmed":
                # Public snapshot redacts candidateIds while analyst ledger retains them
                self.assertEqual(pr["records"]["candidateIds"], [])
                self.assertTrue(pr["records"]["candidatesRedacted"])
                self.assertEqual(by_key[pk]["candidateInstruments"], ["ins-crwv-ddtl-55"])

        # Position 25 retains strictly null funded par and remains excluded from mark stats
        p25 = position_resolution(self.snap, "bdc:2026-09-30:fbcc_10q_q3_2026:bdc-pos-25")
        self.assertIsNone(p25["records"]["observations"]["bdc_holding_funded_par"]["value"])
        self.assertEqual(p25["records"]["observations"]["bdc_holding_funded_par"]["amountStatus"], "unknown")
        self.assertFalse(p25["records"]["comparisonEligible"])

        # CCAC_IV preserves maturity sensitivity & never infers independent pricing source count
        ccac_ref = self.snap["methodologyReferences"]["bdc_population_v1:CCAC_IV:2026-09-30"]
        self.assertEqual(ccac_ref["dispersionBps"], 401)
        self.assertEqual(ccac_ref["maturitySensitivity"]["dispersionBps"], 379)
        self.assertEqual(ccac_ref["independentValuationSourceCount"], "unknown")

    # ------------------------------------------------------------------
    # T04: Remove one facility mapping -> confirmed coverage falls, 11/10/1 unchanged
    # ------------------------------------------------------------------
    def test_T04_remove_facility_mapping_preserves_bdc_cohort_counts(self) -> None:
        ev_mut = copy.deepcopy(self.reviewed_frozen["evidenceDoc"])
        del ev_mut["bdcPositionDecisions"]["bdc:2026-09-30:apollo_10q_q3_2026:bdc-pos-19"]
        snap_mut = self._build_mutated(evidence_doc=ev_mut, reviewed=True)

        base_cov = self.reviewed_snap["coverage"]["feeds"]["bdc_private_credit"]["byCohort"]["DDTL_VV_550"]
        mut_cov = snap_mut["coverage"]["feeds"]["bdc_private_credit"]["byCohort"]["DDTL_VV_550"]
        self.assertEqual(mut_cov["confirmedAccepted"], base_cov["confirmedAccepted"] - 1)
        self.assertEqual(mut_cov["unresolved"], base_cov["unresolved"] + 1)

        # Also verify on live unreviewed evidence: proposedCandidate drops by 1 while confirmedAccepted remains 0
        from scripts.build_entity_relationships import _load_inputs

        live_reg, live_ev, live_deals, live_bdc, live_comps = _load_inputs(ROOT_DIR)
        live_base = build_entity_relationships_snapshot(
            registry_doc=live_reg, evidence_doc=live_ev, deals_doc=live_deals, bdc_doc=live_bdc, comps_doc=live_comps,
            as_of="2026-12-30", known_by="2026-12-30", public_redaction=True,
        )
        ev_live_mut = copy.deepcopy(live_ev)
        del ev_live_mut["bdcPositionDecisions"]["bdc:2026-09-30:apollo_10q_q3_2026:bdc-pos-19"]
        live_mut = build_entity_relationships_snapshot(
            registry_doc=live_reg, evidence_doc=ev_live_mut, deals_doc=live_deals, bdc_doc=live_bdc, comps_doc=live_comps,
            as_of="2026-12-30", known_by="2026-12-30", public_redaction=True,
        )
        live_base_cov = live_base["coverage"]["feeds"]["bdc_private_credit"]["byCohort"]["DDTL_VV_550"]
        live_mut_cov = live_mut["coverage"]["feeds"]["bdc_private_credit"]["byCohort"]["DDTL_VV_550"]
        self.assertEqual(live_base_cov["confirmedAccepted"], 0)
        self.assertEqual(live_mut_cov["confirmedAccepted"], 0)
        self.assertEqual(live_mut_cov["proposedCandidate"], live_base_cov["proposedCandidate"] - 1)

        # bdc_population_v1 11 / 10 / 1 / 8 managers strictly unchanged!
        meth_base = self.reviewed_snap["methodologyReferences"]["bdc_population_v1:DDTL_VV_550:2026-09-30"]
        meth_mut = snap_mut["methodologyReferences"]["bdc_population_v1:DDTL_VV_550:2026-09-30"]
        self.assertEqual(meth_mut["allObservedCount"], 11)
        self.assertEqual(meth_mut["eligibleFundCount"], 10)
        self.assertEqual(meth_mut["excludedCount"], 1)
        self.assertEqual(meth_mut["distinctManagerCount"], 8)
        self.assertEqual(meth_mut["dispersionBps"], meth_base["dispersionBps"])

    # ------------------------------------------------------------------
    # T05: Duplicate evidence, extra guarantor & co-borrower -> 1 balance; conflicting balance held
    # ------------------------------------------------------------------
    def test_T05_corz_multi_obligor_single_balance_and_conflict_hold(self) -> None:
        snap_mut = copy.deepcopy(self.reviewed_snap)
        # Add another entity, co-borrower, guarantor, and duplicate supporting source on CORZ bridge
        snap_mut["entities"].append(
            {
                "entityId": "ent-corz-extra-sub-llc",
                "legalName": "Core Scientific Extra Sub LLC",
                "entityType": "subsidiary_llc",
                "jurisdiction": "US-DE",
                "identifiers": [],
                "documentaryNames": ["Core Scientific Extra Sub LLC"],
                "sourceRefs": [],
            }
        )
        snap_mut["sources"].append(
            {
                "sourceId": "src-corz-dup-evidence",
                "url": "https://www.sec.gov/Archives/edgar/data/1839341/000183934126000037/core-20261218.htm",
                "accessionNumber": "0001839341-26-000037",
                "documentId": "core-20261218.htm",
                "cik": "0001839341",
                "exhibit": "Form 8-K duplicate citation",
                "locator": "Item 2.03",
                "availableOn": "2026-12-21",
                "documentType": "summary",
                "executionStatus": "filed_summary",
                "sourceDataset": "credit_deals",
                "sourceRecordId": "deal-2026-11-30-corz-bridge-ddtl",
                "excerpt": "Duplicate confirmation of Dec 18 $200M draw.",
            }
        )
        snap_mut["assertions"].append(
            {
                "assertionId": "asr-corz-extra-coborrower",
                "revisionId": "asr-corz-extra-coborrower-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "entity", "id": "ent-corz-extra-sub-llc"},
                "predicate": "borrower_under",
                "object": {"type": "instrument", "id": "fac-corz-2026-nov-bridge-1125m"},
                "capacity": "co_borrower",
                "governingInstrumentId": "fac-corz-2026-nov-bridge-1125m",
                "scope": {"covered": "Co-borrower", "conditions": "Joint", "limitStatus": "not_applicable", "release": None},
                "sourceRefs": ["src-corz-dup-evidence"],
                "effectiveFrom": "2026-12-18",
                "effectiveTo": None,
                "availableOn": "2026-12-21",
                "recordedOn": "2026-12-30",
                "reviewedThrough": "2026-12-30",
                "reviewedOn": "2026-12-30",
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": "accepted",
                "rationale": "Synthetic extra co-borrower.",
                "limitations": [],
            }
        )
        snap_mut["assertions"].append(
            {
                "assertionId": "asr-corz-extra-guarantor",
                "revisionId": "asr-corz-extra-guarantor-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "entity", "id": "ent-corz-extra-sub-llc"},
                "predicate": "guarantees",
                "object": {"type": "obligation", "id": "corz-bridge-parent-sub-guarantee"},
                "capacity": "subsidiary_guarantor",
                "governingInstrumentId": "fac-corz-2026-nov-bridge-1125m",
                "scope": {"covered": "All Obligations", "conditions": "Joint", "limitStatus": "documented_no_hard_cap", "release": None},
                "sourceRefs": ["src-corz-dup-evidence"],
                "effectiveFrom": "2026-12-18",
                "effectiveTo": None,
                "availableOn": "2026-12-21",
                "recordedOn": "2026-12-30",
                "reviewedThrough": "2026-12-30",
                "reviewedOn": "2026-12-30",
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": "accepted",
                "rationale": "Synthetic extra guarantor.",
                "limitations": [],
            }
        )
        validate_snapshot(snap_mut)
        ctx = instrument_context(snap_mut, "fac-corz-2026-nov-bridge-1125m")
        self.assertEqual(len(ctx["records"]["partiesByRole"]["borrower_under"]), 3)
        self.assertEqual(len(ctx["records"]["partiesByRole"]["guarantees"]), 10)
        drawn_obs = ctx["records"]["amountsByMeasure"]["drawn_principal"]
        self.assertEqual(len(drawn_obs), 1)
        self.assertEqual(drawn_obs[0]["value"], 1125.0)
        summed = sum_measure_by_balance_key(drawn_obs, measure="drawn_principal")
        self.assertEqual(summed["total"], 1125.0)

        # Now add a conflicting second balance at the same observedOn -> held!
        snap_conflict = copy.deepcopy(snap_mut)
        snap_conflict["observations"].append(
            {
                "observationId": "obs-corz-bridge-drawn-conflict",
                "revisionId": "obs-corz-bridge-drawn-conflict-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "instrument", "id": "fac-corz-2026-nov-bridge-1125m"},
                "measure": "drawn_principal",
                "value": 999.0,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known",
                "amountReason": None,
                "rawSourcePlaceholder": None,
                "balanceKey": "fac-corz-2026-nov-bridge-1125m|drawn_principal|USD|reported",
                "observedOn": "2026-12-18",
                "availableOn": "2026-12-21",
                "recordedOn": "2026-12-30",
                "basis": "conflicting_report",
                "sourceRefs": ["src-corz-dup-evidence"],
                "limitations": [],
            }
        )
        ctx_conf = instrument_context(snap_conflict, "fac-corz-2026-nov-bridge-1125m")
        self.assertEqual(ctx_conf["status"], "held")
        self.assertTrue(any(h["reasonCode"] == "conflicting_balance_observations" for h in ctx_conf["held"]))
        self.assertEqual(ctx_conf["records"]["amountsByMeasure"].get("drawn_principal", []), [])

    # ------------------------------------------------------------------
    # T06: CORZ bitemporal cutoffs (Dec 20/Dec 20, Dec 20/Dec 21, Dec 17/Dec 21) via fresh dated vintages
    # ------------------------------------------------------------------
    def test_T06_corz_bitemporal_cutoffs_and_no_future_leaks(self) -> None:
        exp = self.expected["coreScientific"]
        fid = exp["facilityId"]

        # 1. asOf=2026-12-20, knownBy=2026-12-20 -> $925M, observed 2026-11-23, ZERO Dec 21 leaks
        snap_20 = self._build_mutated(as_of="2026-12-20", known_by="2026-12-20")
        q_20 = instrument_context(snap_20, fid)
        drawn = q_20["records"]["amountsByMeasure"]["drawn_principal"]
        self.assertEqual(len(drawn), 1)
        self.assertEqual(drawn[0]["value"], 925.0)
        self.assertEqual(drawn[0]["observedOn"], "2026-11-23")
        self.assertEqual(drawn[0]["availableOn"], "2026-11-30")
        econ_blob = json.dumps(
            {k: q_20[k] for k in ("records", "unresolved", "held", "issues", "limitations", "evidenceRefs", "matchPaths")}
        )
        self.assertNotIn("0001839341-26-000037", econ_blob)
        self.assertNotIn("2026-12-18", econ_blob)
        self.assertNotIn("2026-12-21", econ_blob)
        self.assertNotIn("core-20261218", econ_blob)

        # Querying Dec 30 snapshot for Dec 20 rejects with snapshot_date_mismatch (matches JS!)
        q_mismatch = instrument_context(self.snap, fid, as_of="2026-12-20", known_by="2026-12-20")
        self.assertEqual(q_mismatch["status"], "error")
        self.assertEqual(q_mismatch["error"]["code"], "snapshot_date_mismatch")

        # Group query on 2026-12-20 vintage also leaks zero Dec 18 / Dec 21 narrative
        grp_20 = group_context(snap_20, "core_scientific")
        grp_econ = json.dumps({k: grp_20[k] for k in ("records", "unresolved", "held", "issues", "limitations", "evidenceRefs")})
        self.assertNotIn("December 18", grp_econ)
        self.assertNotIn("0001839341-26-000037", grp_econ)

        # 2. asOf=2026-12-20, knownBy=2026-12-21 -> $1,125M, observed 2026-12-18
        snap_20_21 = self._build_mutated(as_of="2026-12-20", known_by="2026-12-21")
        q_21 = instrument_context(snap_20_21, fid)
        drawn_21 = q_21["records"]["amountsByMeasure"]["drawn_principal"]
        self.assertEqual(drawn_21[0]["value"], 1125.0)
        self.assertEqual(drawn_21[0]["observedOn"], "2026-12-18")
        self.assertEqual(drawn_21[0]["availableOn"], "2026-12-21")
        self.assertIn("0001839341-26-000037", json.dumps(q_21["evidenceRefs"]))

        # 3. asOf=2026-12-17, knownBy=2026-12-21 -> STILL $925M!
        snap_17_21 = self._build_mutated(as_of="2026-12-17", known_by="2026-12-21")
        q_17 = instrument_context(snap_17_21, fid)
        drawn_17 = q_17["records"]["amountsByMeasure"]["drawn_principal"]
        self.assertEqual(drawn_17[0]["value"], 925.0)
        self.assertEqual(drawn_17[0]["observedOn"], "2026-11-23")

    # ------------------------------------------------------------------
    # T07: Lease termination Dec 20 disclosed Dec 21 vs no-exit control & invalid exit
    # ------------------------------------------------------------------
    def test_T07_bitemporal_lease_termination_and_invalid_exit_guard(self) -> None:
        base = copy.deepcopy(self.reviewed_snap)
        # Make CB-1 tenant assertion effective 2026-12-01 in control
        for a in base["assertions"]:
            if a["assertionId"] == "asr-wulf-hawesville-cb1-tenant":
                a["effectiveFrom"] = "2026-12-01"

        with_exit = copy.deepcopy(base)
        with_exit["sources"].append(
            {
                "sourceId": "src-wulf-cb1-exit-dec21",
                "url": "https://www.sec.gov/Archives/edgar/data/1083301/000162828026099999/wulf-20261221.htm",
                "accessionNumber": "0001628280-26-099999",
                "documentId": "wulf-20261221.htm",
                "cik": "0001083301",
                "exhibit": "Form 8-K",
                "locator": "Item 1.02",
                "availableOn": "2026-12-21",
                "documentType": "summary",
                "executionStatus": "filed_summary",
                "sourceDataset": "synthetic_test",
                "sourceRecordId": "cb1-exit",
                "excerpt": "CB-1 lease terminated effective December 20, 2026.",
            }
        )
        # Append r2 superseding r1 with effectiveTo="2026-12-20", availableOn="2026-12-21" (never mutate r1 in place!)
        orig_r1 = next(a for a in with_exit["assertions"] if a["assertionId"] == "asr-wulf-hawesville-cb1-tenant")
        exit_r2 = copy.deepcopy(orig_r1)
        exit_r2["revisionId"] = "asr-wulf-hawesville-cb1-tenant-r2"
        exit_r2["supersedesRevisionId"] = orig_r1["revisionId"]
        exit_r2["effectiveTo"] = "2026-12-20"
        exit_r2["availableOn"] = "2026-12-21"
        exit_r2["reviewedOn"] = "2026-12-21"
        exit_r2["operativeStatus"] = "terminated"
        exit_r2["sourceRefs"] = ["src-wulf-cb1-exit-dec21"]
        with_exit["assertions"].append(exit_r2)
        validate_snapshot(with_exit)

        def _at(snap_in: dict, as_of_d: str, known_by_d: str) -> dict:
            c = copy.deepcopy(snap_in)
            c["asOf"] = as_of_d
            c["knownBy"] = known_by_d
            c["reviewedAsOf"] = known_by_d
            return c

        # Before disclosure (knownBy=2026-12-20), scoped result equals no-exit control identically!
        ctrl_20 = instrument_context(_at(base, "2026-12-20", "2026-12-20"), "ins-wulf-hawesville-lease-cb1")
        exit_20 = instrument_context(_at(with_exit, "2026-12-20", "2026-12-20"), "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(exit_20["records"], ctrl_20["records"])
        self.assertEqual(len(exit_20["records"]["partiesByRole"]["tenant_under"]), 1)

        # On disclosure (knownBy=2026-12-21):
        # - On asOf=2026-12-19 (< effectiveTo), lease is still active (shows r2 metadata)
        exit_19 = instrument_context(_at(with_exit, "2026-12-19", "2026-12-21"), "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(len(exit_19["records"]["partiesByRole"]["tenant_under"]), 1)
        # - On asOf=2026-12-20 (>= effectiveTo, end exclusive), tenant role is exited!
        exit_20_after = instrument_context(_at(with_exit, "2026-12-20", "2026-12-21"), "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(exit_20_after["records"]["partiesByRole"].get("tenant_under", []), [])

        # Invalid/undated exit must fail validation (never creates certainty)
        bad_exit = copy.deepcopy(with_exit)
        for a in bad_exit["assertions"]:
            if a["revisionId"] == "asr-wulf-hawesville-cb1-tenant-r2":
                a["effectiveTo"] = "2026-02-30"  # impossible date
        with self.assertRaises(EntityRelationshipError):
            validate_snapshot(bad_exit)

    # ------------------------------------------------------------------
    # T08: Commence Hall 1 then Final Hall under CB-1 with independently sourced dates; CB-2/CB-3 untouched; no payment
    # ------------------------------------------------------------------
    def test_T08_hawesville_hall_commencement_per_lease_independence(self) -> None:
        # Phase A: Dated + sourced Hall 1 delivered on CB-1, final hall still pending -> rent in_force, Google support still pending_conditions
        deals_hall1 = copy.deepcopy(self.reviewed_frozen["dealsDoc"])
        for d in deals_hall1["deals"]:
            if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop":
                d["creditSupport"]["leases"][0].update(
                    {
                        "firstHallDelivered": True,
                        "firstHallDeliveredOn": "2026-12-10",
                        "firstHallDisclosedOn": "2026-12-11",
                        "firstHallSource": {
                            "sourceId": "src-wulf-cb1-t08-fh",
                            "url": "https://www.sec.gov/Archives/edgar/data/1083301/000162828026091111/wulf-20261211.htm",
                            "accessionNumber": "0001628280-26-091111",
                            "exhibit": "Form 8-K (Synthetic CB-1 Hall 1 Delivery)",
                            "locator": "Item 8.01",
                            "filedDate": "2026-12-11",
                            "excerpt": "First data hall under CB-1 delivered December 10, 2026.",
                            "eventBinding": {
                                "leaseCode": "CB-1",
                                "leaseInstrumentId": "ins-wulf-hawesville-lease-cb1",
                                "eventType": "first_hall_delivered",
                                "eventDate": "2026-12-10",
                                "disclosedOn": "2026-12-11",
                                "clauseOrLocator": "Item 8.01 / Lease CB-1 §3.1",
                                "excerpt": "First data hall under CB-1 delivered December 10, 2026.",
                                "reviewStatus": "accepted",
                                "reviewedOn": "2026-12-11",
                            },
                        },
                        "finalHallCommenced": False,
                        "operativeStatus": "pending_conditions",
                    }
                )
        snap_h1 = self._build_mutated(deals_doc=deals_hall1, reviewed=True)
        q_cb1_h1 = instrument_context(snap_h1, "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(q_cb1_h1["records"]["partiesByRole"]["owes"][0]["operativeStatus"], "in_force")
        self.assertEqual(q_cb1_h1["records"]["scopedSupport"][0]["operativeStatus"], "pending_conditions")

        # Phase B: Dated + sourced Final hall commenced on CB-1 -> CB-1 support becomes in_force; CB-2 & CB-3 stay pending_conditions; NO payment created
        deals_final = copy.deepcopy(deals_hall1)
        for d in deals_final["deals"]:
            if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop":
                d["creditSupport"]["leases"][0].update(
                    {
                        "finalHallCommenced": True,
                        "operativeStatus": "in_force",
                        "csaEffectiveDate": "2026-12-15",
                        "csaEffectiveDisclosedOn": "2026-12-16",
                        "csaEffectiveSource": {
                            "sourceId": "src-wulf-cb1-t08-final",
                            "url": "https://www.sec.gov/Archives/edgar/data/1083301/000162828026091616/wulf-20261216.htm",
                            "accessionNumber": "0001628280-26-091616",
                            "exhibit": "Form 8-K (Synthetic CB-1 Final Hall Commencement)",
                            "locator": "Item 8.01",
                            "filedDate": "2026-12-16",
                            "excerpt": "Final data hall under CB-1 commenced December 15, 2026.",
                            "eventBinding": {
                                "leaseCode": "CB-1",
                                "leaseInstrumentId": "ins-wulf-hawesville-lease-cb1",
                                "eventType": "final_hall_commenced",
                                "eventDate": "2026-12-15",
                                "disclosedOn": "2026-12-16",
                                "clauseOrLocator": "Item 8.01 / Lease CB-1 §3.2",
                                "excerpt": "Final data hall under CB-1 commenced December 15, 2026.",
                                "reviewStatus": "accepted",
                                "reviewedOn": "2026-12-16",
                            },
                        },
                    }
                )
        snap_fin = self._build_mutated(deals_doc=deals_final, reviewed=True)
        g_roles = entity_roles(snap_fin, "ent-google-llc")["records"]["directRoles"]
        by_obl = {r["objectId"]: r["operativeStatus"] for r in g_roles}
        self.assertEqual(by_obl["hawesville-cb1-lease-support"], "in_force")
        self.assertEqual(by_obl["hawesville-cb2-lease-support"], "pending_conditions")
        self.assertEqual(by_obl["hawesville-cb3-lease-support"], "pending_conditions")
        cs_ctx = instrument_context(snap_fin, "cs-wulf-hawesville-google-lease-support")
        self.assertNotIn("support_payment", cs_ctx["records"]["amountsByMeasure"])

    # ------------------------------------------------------------------
    # T09: Swap WULF citations or attach Google to revolver -> validation fails
    # ------------------------------------------------------------------
    def test_T09_wulf_citation_swap_and_google_revolver_leak_blocked(self) -> None:
        # Baseline verifies opposite-direction TeraWulf landlord guaranty is distinct from Google support
        wulf_parent = entity_roles(self.reviewed_snap, "ent-terawulf-inc")["records"]["directRoles"]
        self.assertTrue(
            any(
                r["predicate"] == "guarantees"
                and r["objectId"] == "obl-wulf-hawesville-landlord-guar"
                and r["capacity"] == "landlord_guarantor_opposite_direction"
                for r in wulf_parent
            )
        )
        # Google never appears on WULF revolver
        rev_ctx = instrument_context(self.snap, "fac-wulf-2026-revolver-400m")
        self.assertNotIn("ent-google-llc", json.dumps(rev_ctx["records"]))

        # Mutation A: Swap Hawesville CSA accession (same CIK 0001083301!) onto WULF Revolver source
        snap_swap = copy.deepcopy(self.snap)
        for s in snap_swap["sources"]:
            if s["sourceId"] == "src-wulf-revolver-01":
                s["accessionNumber"] = "0001628280-26-069810"
                s["url"] = "https://www.sec.gov/Archives/edgar/data/1083301/000162828026069810/wulf-20261104.htm"
        with self.assertRaises(EntityRelationshipError) as cm_swap:
            validate_snapshot(snap_swap, approved_deal_accessions=self.frozen["evidenceDoc"]["approvedDealAccessions"])
        self.assertIn("cross-deal citation swap", str(cm_swap.exception).lower())

        # Mutation B: Attach Google LLC as guarantor/supporter on WULF corporate revolver
        snap_leak = copy.deepcopy(self.snap)
        snap_leak["assertions"].append(
            {
                "assertionId": "asr-illegal-google-revolver",
                "revisionId": "asr-illegal-google-revolver-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "entity", "id": "ent-google-llc"},
                "predicate": "provides_conditional_support_for",
                "object": {"type": "obligation", "id": "obl-wulf-revolver-debt-service"},
                "capacity": "illegal_leak",
                "governingInstrumentId": "fac-wulf-2026-revolver-400m",
                "scope": {"covered": "Illegal leak", "conditions": "None", "limitStatus": "undisclosed", "release": None},
                "sourceRefs": ["src-wulf-revolver-01"],
                "effectiveFrom": "2026-10-23",
                "effectiveTo": None,
                "availableOn": "2026-10-23",
                "recordedOn": "2026-12-30",
                "reviewedThrough": "2026-12-30",
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": "proposed",
                "rationale": "Illegal leak test",
                "limitations": [],
            }
        )
        with self.assertRaises(EntityRelationshipError) as cm_leak:
            validate_snapshot(snap_leak, approved_deal_accessions=self.frozen["evidenceDoc"]["approvedDealAccessions"])
        self.assertIn("t09", str(cm_leak.exception).lower())

    # ------------------------------------------------------------------
    # T10: Amount semantics across Hawesville, Revolver, and CORZ + no inferred cap
    # ------------------------------------------------------------------
    def test_T10_amount_semantics_and_no_inferred_cap(self) -> None:
        haw = instrument_context(self.snap, "cs-wulf-hawesville-google-lease-support")
        rev = instrument_context(self.snap, "fac-wulf-2026-revolver-400m")
        corz = instrument_context(self.snap, "fac-corz-2026-nov-bridge-1125m")

        # Hawesville: inapplicable debt principal (null + raw placeholder 0) & unknown/formula termination fee
        dp = haw["records"]["amountsByMeasure"]["debt_principal"][0]
        self.assertIsNone(dp["value"])
        self.assertEqual(dp["amountStatus"], "not_applicable")
        self.assertEqual(dp["rawSourcePlaceholder"], 0)
        tf = haw["records"]["amountsByMeasure"]["termination_fee"][0]
        self.assertIsNone(tf["value"])
        self.assertEqual(tf["amountStatus"], "formula_missing_inputs")

        # Revolver: explicit numeric zero cash drawn + dated $74.2M L/Cs
        cash = rev["records"]["amountsByMeasure"]["drawn_cash"][0]
        lcs = rev["records"]["amountsByMeasure"]["issued_letters_of_credit"][0]
        self.assertEqual(cash["value"], 0.0)
        self.assertEqual(cash["amountStatus"], "known")
        self.assertEqual(cash["observedOn"], "2026-09-30")
        self.assertEqual(lcs["value"], 74.2)
        self.assertEqual(lcs["observedOn"], "2026-09-30")

        # CORZ: known $1,125M drawn principal + documented_no_hard_cap (hardCapUsdM is strictly None)
        corz_drawn = corz["records"]["amountsByMeasure"]["drawn_principal"][0]
        self.assertEqual(corz_drawn["value"], 1125.0)
        self.assertEqual(corz_drawn["amountStatus"], "known")
        for g in corz["records"]["scopedSupport"]:
            self.assertEqual(g["scope"]["limitStatus"], "documented_no_hard_cap")
            self.assertIsNone(g["scope"]["hardCapUsdM"])

    # ------------------------------------------------------------------
    # T11: Revolver prior $250M, $400M current, $150M accordion & guarantees -> $400M only
    # ------------------------------------------------------------------
    def test_T11_wulf_revolver_no_commitment_stacking(self) -> None:
        rev = instrument_context(self.reviewed_snap, "fac-wulf-2026-revolver-400m")
        commits = rev["records"]["amountsByMeasure"]["commitment"]
        self.assertEqual(len(commits), 1)
        self.assertEqual(commits[0]["value"], 400.0)
        self.assertEqual(commits[0]["observedOn"], "2026-10-23")
        self.assertEqual(commits[0]["supersedesRevisionId"], "obs-wulf-revolver-commitment-r1")

        acc = rev["records"]["amountsByMeasure"]["uncommitted_accordion"]
        self.assertEqual(len(acc), 1)
        self.assertEqual(acc[0]["value"], 150.0)

        # Summing commitment across all revolver observations never produces $650M ($400+$250) or $550M/$800M
        all_rev_obs = [o for lst in rev["records"]["amountsByMeasure"].values() for o in lst]
        s_commit = sum_measure_by_balance_key(all_rev_obs, measure="commitment")
        self.assertEqual(s_commit["total"], 400.0)
        self.assertEqual(len(rev["records"]["partiesByRole"]["guarantees"]), 14)

    # ------------------------------------------------------------------
    # T12: Duplicate ID, orphan ref, redirect cycle, group-as-borrower -> fail; prior artifact survives
    # ------------------------------------------------------------------
    def test_T12_structural_mutations_fail_and_prior_artifact_survives(self) -> None:
        # 1. Duplicate ID
        m_dup = copy.deepcopy(self.snap)
        m_dup["entities"].append(copy.deepcopy(m_dup["entities"][0]))
        with self.assertRaises(EntityRelationshipError) as c1:
            validate_snapshot(m_dup)
        self.assertIn(m_dup["entities"][0]["entityId"], str(c1.exception))

        # 2. Orphan reference
        m_orp = copy.deepcopy(self.snap)
        m_orp["obligations"][0]["instrumentId"] = "ins-orphan-999"
        with self.assertRaises(EntityRelationshipError) as c2:
            validate_snapshot(m_orp)
        self.assertIn("ins-orphan-999", str(c2.exception))

        # 3. Redirect cycle
        m_cyc = copy.deepcopy(self.snap)
        m_cyc["redirects"] = [
            {"fromId": "ent-a", "toId": "ent-b", "reason": "merge", "effectiveOn": "2026-12-01", "sourceRefs": []},
            {"fromId": "ent-b", "toId": "ent-a", "reason": "loop", "effectiveOn": "2026-12-02", "sourceRefs": []},
        ]
        with self.assertRaises(EntityRelationshipError) as c3:
            validate_snapshot(m_cyc)
        self.assertIn("cycle", str(c3.exception).lower())

        # 4. Group as borrower
        m_grp = copy.deepcopy(self.snap)
        m_grp["assertions"][0] = copy.deepcopy(m_grp["assertions"][0])
        m_grp["assertions"].append(
            {
                "assertionId": "asr-group-as-borrower",
                "revisionId": "asr-group-as-borrower-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "group", "id": "coreweave"},
                "predicate": "borrower_under",
                "object": {"type": "instrument", "id": "ins-crwv-ddtl-55"},
                "capacity": "illegal",
                "governingInstrumentId": "ins-crwv-ddtl-55",
                "scope": {"covered": "Illegal", "conditions": "None", "limitStatus": "not_applicable", "release": None},
                "sourceRefs": ["src-crwv-ddtl55-8k"],
                "effectiveFrom": "2026-08-07",
                "effectiveTo": None,
                "availableOn": "2026-08-10",
                "recordedOn": "2026-12-30",
                "reviewedThrough": "2026-12-30",
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": "proposed",
                "rationale": "Illegal",
                "limitations": [],
            }
        )
        with self.assertRaises(EntityRelationshipError) as c4:
            validate_snapshot(m_grp)
        self.assertIn("forbids subject type 'group'", str(c4.exception))

        # 5. Prior good output survives failed rebuild via atomic write pattern
        with tempfile.TemporaryDirectory() as td:
            out_file = Path(td) / "entity_relationships.json"
            atomic_write_json(out_file, self.snap)
            good_bytes = out_file.read_bytes()
            # Trigger a failing build with corrupted deal
            bad_deals = copy.deepcopy(self.frozen["dealsDoc"])
            bad_deals["deals"][0]["amountUsdM"] = 999999
            with self.assertRaises(EntityRelationshipError):
                self._build_mutated(deals_doc=bad_deals)
            self.assertEqual(out_file.read_bytes(), good_bytes)

    # ------------------------------------------------------------------
    # T13: Shuffle inputs & rebuild twice -> identical bytes & economic output
    # ------------------------------------------------------------------
    def test_T13_shuffle_invariance_and_byte_determinism(self) -> None:
        rng = random.Random(20261230)
        deals_shuf = copy.deepcopy(self.frozen["dealsDoc"])
        bdc_shuf = copy.deepcopy(self.frozen["bdcDoc"])
        comps_shuf = copy.deepcopy(self.frozen["compsDoc"])
        rng.shuffle(deals_shuf["deals"])
        rng.shuffle(bdc_shuf["positions"])
        rng.shuffle(bdc_shuf["funds"])
        rng.shuffle(comps_shuf["bridges2026"])

        snap_a = self._build_mutated(deals_doc=deals_shuf, bdc_doc=bdc_shuf, comps_doc=comps_shuf)
        snap_b = self._build_mutated(deals_doc=deals_shuf, bdc_doc=bdc_shuf, comps_doc=comps_shuf)

        # Identical byte inputs rebuilt twice yield byte-identical JSON
        self.assertEqual(canonical_json_bytes(snap_a), canonical_json_bytes(snap_b))
        # Shuffled inputs yield byte-identical JSON and identical economic output vs unshuffled build
        self.assertEqual(canonical_json_bytes(snap_a), canonical_json_bytes(self.snap))

    # ------------------------------------------------------------------
    # T14: Missing source, conflicting evidence, unsupported date
    # ------------------------------------------------------------------
    def test_T14_missing_source_conflict_and_unsupported_date(self) -> None:
        # 1. Remove a source cited ONLY by DDTL 4.5 -> DDTL 4.5 assertion held, DDTL 5.5 survives cleanly
        snap_miss = copy.deepcopy(self.reviewed_snap)
        snap_miss["sources"] = [s for s in snap_miss["sources"] if s["sourceId"] != "src-crwv-ddtl45-ex102-sch1"]
        p_roles = entity_roles(snap_miss, "ent-coreweave-inc")
        # Unrelated verified DDTL 5.5 guarantee survives!
        self.assertTrue(any(r["assertionId"] == "asr-crwv-ddtl55-parent-guar" for r in p_roles["records"]["directRoles"]))
        # DDTL 4.5 bad-acts assertion is NOT emitted as active (its source is missing)
        self.assertFalse(any(r["assertionId"] == "asr-crwv-ddtl45-parent-badacts" for r in p_roles["records"]["directRoles"]))

        # 2. Competing active revisions on one assertion -> held while other facts survive
        snap_comp = copy.deepcopy(self.reviewed_snap)
        r1 = next(a for a in snap_comp["assertions"] if a["assertionId"] == "asr-crwv-ddtl45-parent-badacts")
        r1_alt = copy.deepcopy(r1)
        r1_alt["revisionId"] = "asr-crwv-ddtl45-parent-badacts-r1b"
        r1_alt["supersedesRevisionId"] = None  # competing branch!
        snap_comp["assertions"].append(r1_alt)
        ctx45 = instrument_context(snap_comp, "ins-crwv-ddtl-45")
        self.assertEqual(ctx45["status"], "held")
        # Unrelated DDTL 5.5 query remains unaffected
        ctx55 = instrument_context(snap_comp, "ins-crwv-ddtl-55")
        self.assertNotEqual(ctx55["status"], "held")

        # 3. Unsupported future date (asOf > knownBy) -> typed error
        bad_dt = instrument_context(self.snap, "ins-crwv-ddtl-55", as_of="2027-06-01", known_by="2026-12-30")
        self.assertEqual(bad_dt["status"], "error")
        self.assertEqual(bad_dt["error"]["code"], "invalid_date_range")

        # 4. Historical date where single-cutoff rule cannot evaluate -> history_unavailable
        snap_hist = self._build_mutated(as_of="2026-12-17", known_by="2026-12-21")
        self.assertEqual(snap_hist["methodologyReferences"]["refinancing_exposure_v1:2027"]["status"], "history_unavailable")

    # ------------------------------------------------------------------
    # T15: Hypothetical customer, modeled shortfall, or common grid region -> zero legal edges
    # ------------------------------------------------------------------
    def test_T15_no_legal_edges_from_models_or_grid_regions(self) -> None:
        # Model profiles in modelProfileCrosswalk are navigation-only and create ZERO assertions or observations
        for mp in self.snap["modelProfileCrosswalk"]:
            self.assertTrue(mp["navigationOnly"])
        all_preds = {a["predicate"] for a in self.snap["assertions"]}
        self.assertNotIn("modeled_shortfall", all_preds)
        self.assertNotIn("shared_grid_region", all_preds)
        # No modeled draw/loss observation exists on DDTL 5.5
        ddtl55 = instrument_context(self.snap, "ins-crwv-ddtl-55")
        for m_name in ddtl55["records"]["amountsByMeasure"]:
            self.assertNotIn("shortfall", m_name)
            self.assertNotIn("modeled", m_name)
            self.assertNotIn("payment", m_name)
        # Sharing a grid region (e.g. PJM/ERCOT between WULF & CORZ) creates zero shared guarantee/collateral edge
        corz_ctx = instrument_context(self.snap, "fac-corz-2026-nov-bridge-1125m")
        self.assertNotIn("ent-terawulf-inc", json.dumps(corz_ctx["records"]))
        self.assertNotIn("ent-google-llc", json.dumps(corz_ctx["records"]))

    # ------------------------------------------------------------------
    # T17: Phase 2.5 control reconciliation (all 5 methodology results unchanged)
    # ------------------------------------------------------------------
    def test_T17_phase25_methodology_results_unchanged(self) -> None:
        sr = json.loads((ROOT_DIR / "data" / "stress_radar.json").read_text(encoding="utf-8"))
        pub_m = sr["methodologyResults"]
        self.assertEqual(len(pub_m), 5)

        # Match each Phase 2.5 result by stable rule/scope key (never by array index!)
        by_key = {}
        for r in pub_m:
            k = f"{r['ruleId']}:{r['tranche']}" if r.get("tranche") else r["ruleId"]
            by_key[k] = r

        mrefs = self.snap["methodologyReferences"]
        self.assertEqual(mrefs["coupon_gap_v1:fixed_3deal"]["valueBpExact"], by_key["coupon_gap_v1"]["value"])
        self.assertEqual(mrefs["bdc_population_v1:DDTL_VV_550:2026-09-30"]["allObservedCount"], by_key["bdc_population_v1:DDTL_VV_550"]["allObservedCount"])
        self.assertEqual(mrefs["bdc_population_v1:DDTL_VV_550:2026-09-30"]["eligibleFundCount"], by_key["bdc_population_v1:DDTL_VV_550"]["eligibleFundCount"])
        self.assertEqual(mrefs["bdc_population_v1:CCAC_IV:2026-09-30"]["dispersionBps"], by_key["bdc_population_v1:CCAC_IV"]["dispersionBps"])
        self.assertEqual(mrefs["refinancing_exposure_v1:2027"]["totalCommittedAtSigningUsdM"], by_key["refinancing_exposure_v1"]["totalCommittedAtSigningUsdM"])
        self.assertEqual(mrefs["refinancing_exposure_v1:2027"]["verifiedPrincipalDueInYearSubtotalUsdM"], by_key["refinancing_exposure_v1"]["verifiedPrincipalDueInYearSubtotalUsdM"])
        self.assertIsNone(mrefs["refinancing_exposure_v1:2027"]["combinedPrincipalDueInYearUsdM"])
        self.assertEqual(mrefs["credit_support_v1:scoped"]["claimCount"], by_key["credit_support_v1"]["claimCount"])
        self.assertFalse(mrefs["credit_support_v1:scoped"]["googleAppliesToRevolver"])

    # ------------------------------------------------------------------
    # T18: Reusing bdc-pos-15 in Q4 2026 never inherits Q3 2026 confirmation
    # ------------------------------------------------------------------
    def test_T18_next_quarter_position_id_reuse_never_inherits_resolution(self) -> None:
        bdc_q4 = copy.deepcopy(self.frozen["bdcDoc"])
        bdc_q4["funds"].append(
            {
                "docId": "aci_10k_q4_2026",
                "label": "Ares Core Infrastructure Fund",
                "cik": "0002031750",
                "latestForm": "10-K",
                "latestPeriodEnd": "2026-12-31",
                "latestAccession": "000162828027000111",
                "positionCount": 1,
                "observedFvM": 25.0,
                "observedUnfundedM": 15.0,
                "borrowers": ["CoreWeave"],
                "sourceUrl": "https://www.sec.gov/Archives/edgar/data/2031750/000162828027000111/aci-20261231.htm",
            }
        )
        new_row = copy.deepcopy(next(p for p in bdc_q4["positions"] if p["id"] == "bdc-pos-15"))
        new_row["docId"] = "aci_10k_q4_2026"
        new_row["period"] = "2026-12-31"
        new_row["sourceUrl"] = "https://www.sec.gov/Archives/edgar/data/2031750/000162828027000111/aci-20261231.htm"
        bdc_q4["positions"].append(new_row)

        ev_q4 = copy.deepcopy(self.reviewed_frozen["evidenceDoc"])
        ev_q4["bdcFilingDates"]["aci_10k_q4_2026"] = "2027-02-28"

        snap_q4 = self._build_mutated(bdc_doc=bdc_q4, evidence_doc=ev_q4, as_of="2027-03-01", known_by="2027-03-01", reviewed=True)
        q3_key = make_position_key("2026-09-30", "aci_10q_q3_2026", "bdc-pos-15")
        q4_key = make_position_key("2026-12-31", "aci_10k_q4_2026", "bdc-pos-15")
        self.assertEqual(position_resolution(snap_q4, q3_key)["records"]["resolution"], "confirmed")
        q4_res = position_resolution(snap_q4, q4_key)
        self.assertEqual(q4_res["records"]["resolution"], "unresolved")
        self.assertIsNone(q4_res["records"]["targetId"])

    # ------------------------------------------------------------------
    # T19: Drift detection + daily-update.yml dual staging path simulation (no push)
    # ------------------------------------------------------------------
    def test_T19_drift_detection_and_workflow_staging_paths(self) -> None:
        from scripts.validate import validate_entity_relationships

        # 1. Changing only the generated artifact causes BOTH --check AND validate.py --strict logic to fail
        with tempfile.TemporaryDirectory() as td:
            td_root = Path(td)
            (td_root / "data").mkdir()
            (td_root / "research").mkdir()
            drifted = td_root / "data" / "entity_relationships.json"
            bad_snap = copy.deepcopy(self.snap)
            bad_snap["registryVersion"] = "9.9.9-drifted"
            atomic_write_json(drifted, bad_snap)
            atomic_write_json(td_root / "research" / "entity_registry.json", self.frozen["registryDoc"])
            atomic_write_json(td_root / "research" / "relationship_evidence.json", self.frozen["evidenceDoc"])

            rc = cli_main(["--as-of", "2026-12-30", "--known-by", "2026-12-30", "--check", "--output", str(drifted)])
            self.assertEqual(rc, 1)

            v_errs = validate_entity_relationships(
                bad_snap,
                repo_root=td_root,
                deals_doc=self.frozen["dealsDoc"],
                bdc_doc=self.frozen["bdcDoc"],
                comps_doc=self.frozen["compsDoc"],
                strict=True,
            )
            self.assertTrue(any("drifted" in e.lower() for e in v_errs), f"Expected drift error, got: {v_errs}")

            # 2. Simulate git staging in both auto_commit and auto/regwatch-pending modes on a clean temp repo
            repo_sim = td_root / "git_sim"
            repo_sim.mkdir()
            (repo_sim / "data").mkdir()
            for fname in (
                "dockets.json", "events.json", "deadlines.json", "matrix.json",
                "weekly_digest.json", "stress_radar.json", "entity_relationships.json",
                "source_catalog.json", "refresh_queue.json", "meta.json",
                "changelog.json", "rejected.json",
            ):
                (repo_sim / "data" / fname).write_text("{}\n", encoding="utf-8")
            (repo_sim / "docs").mkdir()
            (repo_sim / "docs" / "DATA_SOURCES_GUIDE.md").write_text("# guide\n", encoding="utf-8")
            (repo_sim / "feeds").mkdir()
            (repo_sim / "feeds" / "all.xml").write_text("<rss/>\n", encoding="utf-8")
            (repo_sim / "digests").mkdir()
            (repo_sim / "digests" / ".gitkeep").write_text("", encoding="utf-8")
            (repo_sim / "index.html").write_text("<html/>\n", encoding="utf-8")
            (repo_sim / "sitemap.xml").write_text("<urlset/>\n", encoding="utf-8")

            def _git(*args: str) -> subprocess.CompletedProcess:
                return subprocess.run(
                    ["git", *args], cwd=str(repo_sim), capture_output=True, text=True, check=False
                )

            self.assertEqual(_git("init", "-b", "main").returncode, 0)
            _git("config", "user.name", "test")
            _git("config", "user.email", "test@example.com")
            self.assertEqual(_git("add", "-A").returncode, 0)
            self.assertEqual(_git("commit", "-m", "seed").returncode, 0)

            # Mutate ONLY data/entity_relationships.json and verify both staging paths detect it
            (repo_sim / "data" / "entity_relationships.json").write_text('{"changed": true}\n', encoding="utf-8")

            # Pending-PR mode staging + diff check (exact file list from daily-update.yml)
            wf_text = (ROOT_DIR / ".github" / "workflows" / "daily-update.yml").read_text(encoding="utf-8")
            self.assertGreaterEqual(wf_text.count("data/entity_relationships.json"), 3)
            self.assertLess(wf_text.rfind("build_stress_radar.py"), wf_text.find("build_entity_relationships.py"))
            self.assertLess(wf_text.find("build_entity_relationships.py"), wf_text.find("validate.py --strict"))

            self.assertEqual(
                _git(
                    "add", "-A", "--",
                    "data/dockets.json", "data/events.json", "data/deadlines.json", "data/matrix.json",
                    "data/weekly_digest.json", "data/stress_radar.json", "data/entity_relationships.json",
                    "data/source_catalog.json", "data/refresh_queue.json", "docs/DATA_SOURCES_GUIDE.md",
                    "data/meta.json", "data/changelog.json", "data/rejected.json",
                    "feeds", "digests", "index.html", "sitemap.xml",
                ).returncode,
                0,
            )
            diff_pr = _git(
                "diff", "--cached", "--quiet", "--",
                "data/dockets.json", "data/events.json", "data/deadlines.json", "data/matrix.json",
                "data/weekly_digest.json", "data/stress_radar.json", "data/entity_relationships.json",
                "data/source_catalog.json", "data/refresh_queue.json", "docs/DATA_SOURCES_GUIDE.md", "digests/",
            )
            self.assertEqual(diff_pr.returncode, 1, "Pending-PR diff check must detect regenerated entity_relationships.json")

            # Auto-commit mode staging + diff check
            _git("reset")
            self.assertEqual(
                _git("add", "-A", "--", "data", "docs/DATA_SOURCES_GUIDE.md", "feeds", "digests", "index.html", "sitemap.xml").returncode,
                0,
            )
            diff_ac = _git(
                "diff", "--cached", "--quiet", "--",
                "data/dockets.json", "data/events.json", "data/deadlines.json", "data/matrix.json",
                "data/weekly_digest.json", "data/stress_radar.json", "data/entity_relationships.json",
                "data/source_catalog.json", "data/refresh_queue.json", "docs/DATA_SOURCES_GUIDE.md", "digests/",
            )
            self.assertEqual(diff_ac.returncode, 1, "auto_commit diff check must detect regenerated entity_relationships.json")

    # ------------------------------------------------------------------
    # T20: Mixed measures / partial corpus -> no fabricated total; 2027 subtotal preserved
    # ------------------------------------------------------------------
    def test_T20_no_fabricated_totals_and_refi_subtotal_preserved(self) -> None:
        # Partial corpus with unknown balance suppresses combined total to null while reporting verified subtotal
        mixed_obs = [
            {
                "observationId": "o1",
                "subject": {"type": "instrument", "id": "fac-1"},
                "measure": "drawn_principal",
                "value": 1125.0,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known",
                "balanceKey": "fac-1|drawn_principal|USD|reported",
                "observedOn": "2026-12-18",
            },
            {
                "observationId": "o2",
                "subject": {"type": "instrument", "id": "fac-2"},
                "measure": "drawn_principal",
                "value": None,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "unknown",
                "balanceKey": "fac-2|drawn_principal|USD|reported",
                "observedOn": "2026-12-18",
            },
        ]
        res = sum_measure_by_balance_key(mixed_obs, measure="drawn_principal")
        self.assertEqual(res["status"], "incomplete")
        self.assertIsNone(res["total"])
        self.assertEqual(res["verifiedSubtotal"], 1125.0)
        self.assertEqual(res["verifiedCount"], 1)
        self.assertEqual(res["totalCount"], 2)

        # Frozen 2027 refinancing rule subtotal preserved cleanly
        refi = self.snap["methodologyReferences"]["refinancing_exposure_v1:2027"]
        self.assertEqual(refi["totalCommittedAtSigningUsdM"], 4625.0)
        self.assertEqual(refi["verifiedPrincipalDueInYearSubtotalUsdM"], 1125.0)
        self.assertEqual(refi["verifiedBalanceFacilityCount"], 1)
        self.assertEqual(refi["prospectiveFacilityCount"], 2)
        self.assertIsNone(refi["combinedPrincipalDueInYearUsdM"])

        # Group queries never emit a universal totalExposure field
        for gid in ("coreweave", "terawulf", "core_scientific"):
            g = group_context(self.snap, gid)
            self.assertNotIn("totalExposure", g["records"])

    # ------------------------------------------------------------------
    # T21: DDTL_V_450 vs crwv_ddtl_45 naming trap -> no confirmed join
    # ------------------------------------------------------------------
    def test_T21_ddtl_v_450_cannot_join_crwv_ddtl_45(self) -> None:
        # Baseline: zero DDTL_V_450 rows link to ins-crwv-ddtl-45
        for m in self.snap["mappings"]:
            if m.get("cohort") == "DDTL_V_450":
                self.assertNotEqual(m.get("targetId"), "ins-crwv-ddtl-45")
                self.assertNotEqual(m.get("resolution"), "confirmed")

        # Attempting to force-confirm a Sep 2026 DDTL_V_450 holding onto Dec 2026 ins-crwv-ddtl-45 is rejected!
        ev_trap = copy.deepcopy(self.frozen["evidenceDoc"])
        ev_trap["bdcPositionDecisions"]["bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-08"].update(
            {"resolution": "confirmed", "targetType": "instrument", "targetId": "ins-crwv-ddtl-45"}
        )
        with self.assertRaises(EntityRelationshipError) as cm:
            self._build_mutated(evidence_doc=ev_trap)
        self.assertEqual(cm.exception.code, "forbidden_naming_trap_join")

    # ------------------------------------------------------------------
    # Explain query + live repo check
    # ------------------------------------------------------------------
    def test_explain_assertion_and_live_repo_check(self) -> None:
        # On unreviewed (proposed) fixture, explain returns status='partial' with pending-review limitation
        ex = explain(self.snap, "asr-crwv-ddtl55-parent-guar")
        self.assertEqual(ex["status"], "partial")
        self.assertEqual(ex["records"]["reviewStatus"], "proposed")
        self.assertEqual(ex["records"]["operativeStatus"], "in_force")
        self.assertTrue(any(s["sourceId"] == "src-crwv-ddtl55-ex102-s2" for s in ex["evidenceRefs"]))

        # On reviewed (accepted) fixture, explain returns status='ok'
        ex_rev = explain(self.reviewed_snap, "asr-crwv-ddtl55-parent-guar")
        self.assertEqual(ex_rev["status"], "ok")
        self.assertEqual(ex_rev["records"]["reviewStatus"], "accepted")

        # Live CLI --check passes cleanly against data/entity_relationships.json
        rc = cli_main(["--check"])
        self.assertEqual(rc, 0)


if __name__ == "__main__":
    unittest.main()
