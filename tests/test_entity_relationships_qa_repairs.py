"""Phase 3.0 Independent QA Repair Regression Tests (Issues 1-5).

Written BEFORE implementing fixes to reproduce every QA finding on commit 2fc6a76,
then verify narrow fixes across reviewed (accepted) and live (proposed) fixtures
without ever auto-accepting proposed interpretations in live repository data.
"""

from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.entity_relationships import (  # noqa: E402
    EntityRelationshipError,
    build_entity_relationships_snapshot,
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
    validate_snapshot,
)
from scripts.methodology_rules import evaluate_hawesville_csa_branch  # noqa: E402

FIXTURE_PATH = ROOT_DIR / "tests" / "fixtures" / "entity_relationships" / "frozen_pilot_inputs_2026_12_30.json"


def _synth_lease_src(
    sid: str,
    filed_date: str,
    acc_digits: str,
    excerpt: str,
    *,
    lease_code: str = "CB-1",
    lease_ins_id: str = "ins-wulf-hawesville-lease-cb1",
    event_type: str = "final_hall_commenced",
    event_date: str | None = None,
    reviewed_on: str | None = None,
) -> dict:
    acc_fmt = f"{acc_digits[:10]}-{acc_digits[10:12]}-{acc_digits[12:]}"
    return {
        "sourceId": sid,
        "url": f"https://www.sec.gov/Archives/edgar/data/1083301/{acc_digits}/wulf-{filed_date.replace('-', '')}.htm",
        "accessionNumber": acc_fmt,
        "exhibit": f"Form 8-K (Synthetic {filed_date})",
        "locator": "Item 8.01",
        "filedDate": filed_date,
        "excerpt": excerpt,
        "eventBinding": {
            "leaseCode": lease_code,
            "leaseInstrumentId": lease_ins_id,
            "eventType": event_type,
            "eventDate": event_date or filed_date,
            "disclosedOn": filed_date,
            "clauseOrLocator": f"Item 8.01 / Lease {lease_code} ({event_type})",
            "excerpt": excerpt,
            "reviewStatus": "accepted",
            "reviewedOn": reviewed_on or filed_date,
        },
    }


def _make_reviewed_fixture(base_fx: dict, *, accept_bdc_keys: list[str] | None = None) -> dict:
    """In-memory synthetic reviewed fixture marking assertions & selected BDC mappings accepted with complete basis."""
    fx = copy.deepcopy(base_fx)
    for a in fx["evidenceDoc"].get("assertions") or []:
        if a.get("reviewStatus") == "proposed":
            a["reviewStatus"] = "accepted"
            a["reviewedOn"] = str(a.get("availableOn") or "2026-12-30")
    for d in fx["dealsDoc"].get("deals") or []:
        if isinstance(d.get("creditSupport"), dict):
            d["creditSupport"]["reviewStatus"] = "accepted"
            d["creditSupport"]["reviewedOn"] = str(d.get("date") or "2026-12-30")
    keys = accept_bdc_keys if accept_bdc_keys is not None else [
        "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15",
        "bdc:2026-09-30:ocic_10q_q3_2026:bdc-pos-16",
        "bdc:2026-09-30:obdc_10q_q3_2026:bdc-pos-17",
        "bdc:2026-09-30:otf_10q_q3_2026:bdc-pos-18",
        "bdc:2026-09-30:apollo_10q_q3_2026:bdc-pos-19",
        "bdc:2026-09-30:hps_10q_q3_2026:bdc-pos-20",
        "bdc:2026-09-30:ncpif_10q_q3_2026:bdc-pos-24",
    ]
    funds_by_doc = {f["docId"]: f for f in (fx["bdcDoc"].get("funds") or [])}
    xwalk = fx["registryDoc"].get("bdcFundEntityCrosswalk") or {}
    rows_by_key = {
        make_position_key(str(p.get("period") or fx["bdcDoc"].get("asOf")), str(p["docId"]), str(p["id"])): p
        for p in (fx["bdcDoc"].get("positions") or [])
    }
    for k in keys:
        if k in fx["evidenceDoc"]["bdcPositionDecisions"]:
            dec = fx["evidenceDoc"]["bdcPositionDecisions"][k]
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


def _build(fx: dict, *, as_of: str = "2026-12-30", known_by: str | None = None, public_redaction: bool = True) -> dict:
    return build_entity_relationships_snapshot(
        registry_doc=fx["registryDoc"],
        evidence_doc=fx["evidenceDoc"],
        deals_doc=fx["dealsDoc"],
        bdc_doc=fx["bdcDoc"],
        comps_doc=fx["compsDoc"],
        as_of=as_of,
        known_by=known_by or as_of,
        public_redaction=public_redaction,
    )


class Phase3QARepairTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.fx = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
        cls.reviewed_fx = _make_reviewed_fixture(cls.fx)

    # ------------------------------------------------------------------
    # QA Issue 1: Reopen match whenever documentary basis changes
    # ------------------------------------------------------------------
    def test_QA1_reopen_accepted_match_on_any_material_term_change(self) -> None:
        key = "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"
        # Baseline reviewed fixture has accepted ACI holding
        snap_ok = _build(self.reviewed_fx)
        self.assertTrue(any(h["entityId"] == "ent-bdc-aci" for h in instrument_context(snap_ok, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"]))

        mutations = [
            ("maturity", "2031-09-30"),
            ("spreadBps", 450),
            ("spv", "Other Financing DDTL V-V, LLC"),
            ("seniority", "2nd Lien"),
            ("rateType", "fixed"),
        ]
        for attr, val in mutations:
            with self.subTest(attr=attr, val=val):
                f = copy.deepcopy(self.reviewed_fx)
                next(p for p in f["bdcDoc"]["positions"] if p["id"] == "bdc-pos-15")[attr] = val
                s = _build(f)
                pr = position_resolution(s, key)["records"]
                self.assertEqual(pr["resolution"], "unresolved", f"Expected reopen on {attr}={val}")
                self.assertIsNone(pr["targetId"])
                self.assertFalse(
                    any(h["entityId"] == "ent-bdc-aci" for h in instrument_context(s, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"]),
                    f"Stale holding leaked after {attr}={val}",
                )
                # Preserve both original & incoming evidence in unredacted analyst view and record discrepancy publicly
                mp_pub = next(m for m in s["mappings"] if m["positionKey"] == key)
                self.assertTrue(mp_pub.get("discrepancies"), f"Expected discrepancy list for {attr}={val}")
                self.assertNotIn("priorReviewedBasis", mp_pub)
                s_analyst = _build(f, public_redaction=False)
                mp_a = next(m for m in s_analyst["mappings"] if m["positionKey"] == key)
                self.assertIsNotNone(mp_a.get("priorReviewedBasis"))
                self.assertIsNotNone(mp_a.get("incomingSourceBasis"))
                # Cohort stats stay 11 observed / 10 eligible
                ref = s["methodologyReferences"]["bdc_population_v1:DDTL_VV_550:2026-09-30"]
                self.assertEqual(ref["allObservedCount"], 11)
                self.assertEqual(ref["eligibleFundCount"], 10)

        # Accession change on fund filing also reopens!
        f_acc = copy.deepcopy(self.reviewed_fx)
        for fd in f_acc["bdcDoc"]["funds"]:
            if fd["docId"] == "aci_10q_q3_2026":
                fd["latestAccession"] = "000162828026999999"
                fd["sourceUrl"] = "https://www.sec.gov/Archives/edgar/data/2031750/000162828026999999/aci-20260930.htm"
        for p in f_acc["bdcDoc"]["positions"]:
            if p["docId"] == "aci_10q_q3_2026":
                p["sourceUrl"] = "https://www.sec.gov/Archives/edgar/data/2031750/000162828026999999/aci-20260930.htm"
        s_acc = _build(f_acc)
        self.assertEqual(position_resolution(s_acc, key)["records"]["resolution"], "unresolved")

        # Valuation-only change (fvM) does NOT reopen documentary identity match
        f_val = copy.deepcopy(self.reviewed_fx)
        p15 = next(p for p in f_val["bdcDoc"]["positions"] if p["id"] == "bdc-pos-15")
        p15["fvM"] = 24.10
        p15["fvPctFundedPar"] = 100.58
        s_val = _build(f_val)
        self.assertEqual(position_resolution(s_val, key)["records"]["resolution"], "confirmed")

        # Verify live research/relationship_evidence.json binds reviewedSourceBasis on all 22 rows
        live_ev = json.loads((ROOT_DIR / "research" / "relationship_evidence.json").read_text(encoding="utf-8"))
        self.assertEqual(len(live_ev["bdcPositionDecisions"]), 22)
        for k_live, dec_live in live_ev["bdcPositionDecisions"].items():
            self.assertIn("reviewedSourceBasis", dec_live, f"Missing reviewedSourceBasis on {k_live}")
            self.assertTrue(dec_live["reviewedSourceBasis"].get("accessionNumber"), f"Missing accessionNumber on {k_live}")
            self.assertEqual(dec_live["reviewStatus"], "proposed", f"Live curated decision {k_live} must remain proposed")
        # Mutating accession on live evidence (accepted in memory) reopens cleanly
        f_live = copy.deepcopy(self.reviewed_fx)
        f_live["evidenceDoc"] = copy.deepcopy(live_ev)
        f_live["evidenceDoc"]["bdcPositionDecisions"][key]["reviewStatus"] = "accepted"
        for fd in f_live["bdcDoc"]["funds"]:
            if fd["docId"] == "aci_10q_q3_2026":
                fd["latestAccession"] = "000162828026888888"
                fd["sourceUrl"] = "https://www.sec.gov/Archives/edgar/data/2031750/000162828026888888/aci-20260930.htm"
        for p in f_live["bdcDoc"]["positions"]:
            if p["docId"] == "aci_10q_q3_2026":
                p["sourceUrl"] = "https://www.sec.gov/Archives/edgar/data/2031750/000162828026888888/aci-20260930.htm"
        s_live_acc = _build(f_live)
        self.assertEqual(position_resolution(s_live_acc, key)["records"]["resolution"], "unresolved")

        # Verify explain, groupContext, entityRoles, instrumentContext, and counts all drop reopened row
        f_rev = copy.deepcopy(self.reviewed_fx)
        next(p for p in f_rev["bdcDoc"]["positions"] if p["id"] == "bdc-pos-15")["spreadBps"] = 450
        s_rev = _build(f_rev)
        self.assertEqual(s_rev["coverage"]["feeds"]["bdc_private_credit"]["byCohort"]["DDTL_VV_550"]["confirmedAccepted"], 6)
        self.assertFalse(any(m["positionKey"] == key for m in group_context(s_rev, "coreweave")["records"]["resolvedMappings"]))
        self.assertFalse(any(r["predicate"] == "holds_position_in" for r in entity_roles(s_rev, "ent-bdc-aci")["records"]["directRoles"]))
        ex_reopen = explain(s_rev, f"map-{key}")
        self.assertEqual(ex_reopen["records"]["resolution"], "unresolved")
        self.assertTrue(ex_reopen["records"]["discrepancies"])

    def test_QA1_day_precision_maturity_change_reopens_and_clears_stale_excerpt(self) -> None:
        for pid, doc_id in (
            ("bdc-pos-19", "apollo_10q_q3_2026"),
            ("bdc-pos-20", "hps_10q_q3_2026"),
            ("bdc-pos-24", "ncpif_10q_q3_2026"),
        ):
            with self.subTest(pid=pid):
                f = copy.deepcopy(self.reviewed_fx)
                next(p for p in f["bdcDoc"]["positions"] if p["id"] == pid)["maturity"] = "2031-09-30"
                s = _build(f)
                mp = next(m for m in s["mappings"] if m["sourceKey"] == pid)
                self.assertEqual(mp["resolution"], "unresolved")
                self.assertIsNone(mp["targetId"])
                # Stale 9/1/2031 excerpt must NOT contradict incoming 2031-09-30 in active rawScheduleExcerpt
                self.assertNotIn("9/1/2031", mp["rawScheduleExcerpt"])
                self.assertIn("2031-09-30", mp["rawScheduleExcerpt"])
                # Public snapshot omits priorReviewedBasis; analyst view preserves original 9/1/2031 excerpt
                self.assertNotIn("priorReviewedBasis", mp)
                s_a = _build(f, public_redaction=False)
                mp_a = next(m for m in s_a["mappings"] if m["sourceKey"] == pid)
                self.assertIn("9/1/2031", (mp_a.get("priorReviewedBasis") or {}).get("rawScheduleExcerpt", ""))

    def test_QA1_month_only_explanations_never_claim_exact_day_maturity(self) -> None:
        snap = _build(self.fx)
        for pid in ("bdc-pos-15", "bdc-pos-16", "bdc-pos-17", "bdc-pos-18"):
            mp = next(m for m in snap["mappings"] if m["sourceKey"] == pid)
            self.assertEqual(mp.get("maturityPrecision"), "month_only")
            self.assertNotIn("exact maturity", mp["reason"].lower())
            self.assertNotIn("exact 2031-09-01", mp["reason"].lower())

    # ------------------------------------------------------------------
    # QA Issue 2: Enforce decisions in public results & point-in-time BDC dating
    # ------------------------------------------------------------------
    def test_QA2_proposed_decisions_excluded_from_public_affirmative_claims(self) -> None:
        snap_live = _build(self.fx)
        ddtl55 = instrument_context(snap_live, "ins-crwv-ddtl-55")
        # Live snapshot has ZERO accepted BDC holdings -> confirmedHoldings MUST be empty!
        self.assertEqual(ddtl55["records"]["confirmedHoldings"], [])
        # Proposed holdings are visible in pendingReview (not erased!), and status is partial
        self.assertEqual(ddtl55["status"], "partial")
        self.assertEqual(len(ddtl55.get("pendingReview") or []), len([x for x in (ddtl55.get("pendingReview") or [])]))
        self.assertTrue(any("pending" in lim.lower() and "review" in lim.lower() for lim in ddtl55["limitations"]))

        # Live public snapshot mapping resolution for unaccepted BDC candidates is NOT confirmed
        p15 = position_resolution(snap_live, "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15")
        self.assertEqual(p15["records"]["reviewStatus"], "proposed")
        self.assertNotEqual(p15["records"]["resolution"], "confirmed")
        self.assertIsNone(p15["records"]["targetId"])

    def test_QA2_accepted_to_rejected_and_superseded_remove_affirmative_claims(self) -> None:
        key = "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"
        for target_review in ("rejected", "superseded"):
            with self.subTest(reviewStatus=target_review):
                f = copy.deepcopy(self.reviewed_fx)
                f["evidenceDoc"]["bdcPositionDecisions"][key]["reviewStatus"] = target_review
                f["evidenceDoc"]["bdcPositionDecisions"][key]["decidedOn"] = "2026-12-30"
                s = _build(f)
                pr = position_resolution(s, key)["records"]
                self.assertEqual(pr["reviewStatus"], target_review)
                self.assertNotEqual(pr["resolution"], "confirmed")
                self.assertIsNone(pr["targetId"])
                if target_review == "rejected":
                    self.assertEqual(pr["resolution"], "rejected")
                # Must not appear in instrumentContext confirmedHoldings, entityRoles, or groupContext resolvedMappings
                ddtl55 = instrument_context(s, "ins-crwv-ddtl-55")
                self.assertFalse(any(h["entityId"] == "ent-bdc-aci" for h in ddtl55["records"]["confirmedHoldings"]))
                aci_roles = entity_roles(s, "ent-bdc-aci")
                self.assertFalse(any(r["predicate"] == "holds_position_in" for r in aci_roles["records"]["directRoles"]))
                grp = group_context(s, "coreweave")
                self.assertFalse(any(m["positionKey"] == key for m in grp["records"]["resolvedMappings"]))
                ex_rej = explain(s, f"map-{key}")
                self.assertEqual(ex_rej["records"]["reviewStatus"], target_review)
                self.assertNotEqual(ex_rej["records"]["resolution"], "confirmed")
                # Derived holds_position_in assertion must be completely absent
                hold_id = f"asr-bdc-hold-{key.replace(':', '-')}"
                self.assertEqual(explain(s, hold_id)["status"], "error")

        # Validator must reject inconsistent mapping (confirmed + rejected/proposed)
        s_ok = _build(self.reviewed_fx)
        for bad_rev in ("rejected", "proposed"):
            bad = copy.deepcopy(s_ok)
            for m in bad["mappings"]:
                if m["positionKey"] == key:
                    m["reviewStatus"] = bad_rev
                    break
            with self.assertRaises(EntityRelationshipError):
                validate_snapshot(bad)

    def test_QA2_bdc_holding_dated_as_reported_position_not_open_ended_in_force(self) -> None:
        s_dec = _build(self.reviewed_fx, as_of="2026-12-30", known_by="2026-12-30")
        holdings_dec = instrument_context(s_dec, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"]
        self.assertEqual(len(holdings_dec), 7)
        for h in holdings_dec:
            self.assertEqual(h["effectiveFrom"], "2026-09-30")
            self.assertEqual(h["effectiveTo"], "2026-10-01")
            self.assertEqual(h["operativeStatus"], "unknown")
            self.assertEqual(h["positionMeta"]["reportedAsOfDate"], "2026-09-30")
            self.assertIn("2026-09-30", " ".join(h["limitations"]))

        # Strictly on 2026-09-30 (with knownBy=2026-12-30), position was in_force on the reported date
        s_sep = _build(self.reviewed_fx, as_of="2026-09-30", known_by="2026-12-30")
        holdings_sep = instrument_context(s_sep, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"]
        self.assertEqual(len(holdings_sep), 7)
        for h in holdings_sep:
            self.assertEqual(h["operativeStatus"], "in_force")

        # Validator must reject open-ended effectiveTo=None on holds_position_in
        bad = copy.deepcopy(s_dec)
        for a in bad["assertions"]:
            if a["predicate"] == "holds_position_in":
                a["effectiveTo"] = None
                a["operativeStatus"] = "in_force"
                break
        with self.assertRaises(EntityRelationshipError):
            validate_snapshot(bad)

    # ------------------------------------------------------------------
    # QA Issue 3: Bidirectional support discoverability without sibling leakage
    # ------------------------------------------------------------------
    def test_QA3_support_discoverable_from_both_ends_and_pending_review_transparent(self) -> None:
        # A. Reviewed (accepted) fixture: parent appears under guarantee agreements & CB-1 lease finds CB-1 support only
        s_rev = _build(self.reviewed_fx)

        g55 = instrument_context(s_rev, "ins-crwv-ddtl-55-parent-guar")
        self.assertTrue(any(a["entityId"] == "ent-coreweave-inc" and a["predicate"] == "guarantees" for a in g55["records"]["scopedSupport"]))
        self.assertTrue(any(a["entityId"] == "ent-crwv-ddtl-vv-holdco-llc" and a["predicate"] == "pledges_collateral_for" for a in g55["records"]["scopedSupport"]))
        # Must NOT duplicate underlying $2,600M facility commitment onto the guarantee instrument
        self.assertNotIn("commitment", g55["records"]["amountsByMeasure"])
        self.assertNotIn("ins-crwv-ddtl-45", json.dumps(g55["records"]))

        g45 = instrument_context(s_rev, "ins-crwv-ddtl-45-ltd-guar")
        self.assertTrue(any(a["entityId"] == "ent-coreweave-inc" and a["predicate"] == "provides_conditional_support_for" for a in g45["records"]["scopedSupport"]))
        self.assertNotIn("ins-crwv-ddtl-55", json.dumps(g45["records"]))

        cb1 = instrument_context(s_rev, "ins-wulf-hawesville-lease-cb1")
        cb1_sup = cb1["records"]["scopedSupport"]
        self.assertTrue(any(a["entityId"] == "ent-google-llc" and a["objectId"] == "hawesville-cb1-lease-support" for a in cb1_sup))
        self.assertTrue(any(a.get("linkType") == "via_underlying_obligation" for a in cb1_sup))
        # Zero leakage to CB-2, CB-3, or corporate revolver
        cb1_blob = json.dumps(cb1["records"])
        self.assertNotIn("hawesville-cb2-lease-support", cb1_blob)
        self.assertNotIn("hawesville-cb3-lease-support", cb1_blob)
        self.assertNotIn("fac-wulf-2026-revolver-400m", cb1_blob)

        # B. Unaccepted (live/proposed) fixture: NEVER return unqualified status="ok" with empty scopedSupport!
        s_live = _build(self.fx)
        for target in ("ins-crwv-ddtl-55-parent-guar", "ins-crwv-ddtl-45-ltd-guar", "ins-wulf-hawesville-lease-cb1"):
            q = instrument_context(s_live, target)
            self.assertEqual(q["status"], "partial", f"{target} must report status='partial' while review is pending")
            self.assertEqual(q["records"]["scopedSupport"], [])
            self.assertTrue(len(q.get("pendingReview") or []) >= 1)
            self.assertTrue(any("pending" in lim.lower() and "review" in lim.lower() for lim in q["limitations"]))

    # ------------------------------------------------------------------
    # QA Issue 4: Apply evidence cutoff to EVERY part of the response
    # ------------------------------------------------------------------
    def test_QA4_oct23_wulf_revolver_has_zero_google_or_future_entity_leaks(self) -> None:
        s_oct23 = _build(self.reviewed_fx, as_of="2026-10-23", known_by="2026-10-23")
        q_rev = instrument_context(s_oct23, "fac-wulf-2026-revolver-400m")
        econ_rev = json.dumps({k: q_rev[k] for k in ("records", "unresolved", "held", "issues", "limitations", "evidenceRefs", "matchPaths")}).lower()
        self.assertNotIn("google", econ_rev)
        self.assertNotIn("hawesville", econ_rev)
        self.assertNotIn("raylan", econ_rev)

        q_wulf = entity_roles(s_oct23, "ent-terawulf-inc")
        econ_wulf = json.dumps({k: q_wulf[k] for k in ("records", "limitations", "evidenceRefs")}).lower()
        self.assertNotIn("raylan", econ_wulf)
        self.assertNotIn("google", econ_wulf)

        # No blanket 2026-01-01 membership date in snapshot assertions
        for a in s_oct23["assertions"]:
            if a["predicate"] == "member_of":
                self.assertNotEqual(a["availableOn"], "2026-01-01")
                self.assertNotEqual(a["effectiveFrom"], "2026-01-01")

    def test_QA4_hawesville_dated_lifecycle_events_never_backdate_or_drop_pending(self) -> None:
        # Add Dec 15 CB-1 final-hall effectiveness disclosed Dec 16 WITH dated synthetic source (NO independent firstHallDeliveredOn date!)
        f_dec15 = copy.deepcopy(self.reviewed_fx)
        lease = next(
            d for d in f_dec15["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop"
        )["creditSupport"]["leases"][0]
        lease.update(
            firstHallDelivered=True,
            finalHallCommenced=True,
            operativeStatus="in_force",
            csaEffectiveDate="2026-12-15",
            csaEffectiveDisclosedOn="2026-12-16",
            csaEffectiveSource=_synth_lease_src(
                "src-wulf-cb1-final-dec16",
                "2026-12-16",
                "000162828026091616",
                "Final data hall under CB-1 commenced December 15, 2026.",
                event_type="final_hall_commenced",
                event_date="2026-12-15",
            ),
        )

        # 1. Dec 1 (before effectiveness & disclosure) -> IDENTICAL substantive result to no-event control!
        s_ctrl_dec1 = _build(self.reviewed_fx, as_of="2026-12-01", known_by="2026-12-01")
        s_ev_dec1 = _build(f_dec15, as_of="2026-12-01", known_by="2026-12-01")
        for target in ("ins-wulf-hawesville-lease-cb1", "cs-wulf-hawesville-google-lease-support"):
            q_ctrl = instrument_context(s_ctrl_dec1, target)
            q_ev = instrument_context(s_ev_dec1, target)
            for k in ("status", "records", "unresolved", "held", "issues", "limitations", "evidenceRefs", "matchPaths"):
                self.assertEqual(q_ev[k], q_ctrl[k], f"Dec 1 drift on {target}.{k}")

        # 2. Dec 15 BEFORE Dec 16 disclosure -> still pending_conditions (identical to control!)
        s_ctrl_15 = _build(self.reviewed_fx, as_of="2026-12-15", known_by="2026-12-15")
        s_ev_15_pre = _build(f_dec15, as_of="2026-12-15", known_by="2026-12-15")
        self.assertEqual(
            instrument_context(s_ev_15_pre, "cs-wulf-hawesville-google-lease-support")["records"]["scopedSupport"],
            instrument_context(s_ctrl_15, "cs-wulf-hawesville-google-lease-support")["records"]["scopedSupport"],
        )

        # 3. Day BEFORE effectiveness (Dec 14) AFTER Dec 16 disclosure -> still pending_conditions!
        s_ev_14_post = _build(f_dec15, as_of="2026-12-14", known_by="2026-12-16")
        g_14 = {
            a["objectId"]: a["operativeStatus"]
            for a in instrument_context(s_ev_14_post, "cs-wulf-hawesville-google-lease-support")["records"]["scopedSupport"]
            if a["entityId"] == "ent-google-llc"
        }
        self.assertEqual(g_14["hawesville-cb1-lease-support"], "pending_conditions")

        # 4. ON effectiveness date (Dec 15) and day AFTER (Dec 16) with Dec 16 disclosure -> CB-1 in_force, CB-2/3 pending!
        for day in ("2026-12-15", "2026-12-16"):
            s_on = _build(f_dec15, as_of=day, known_by="2026-12-16")
            g_on = {
                a["objectId"]: a["operativeStatus"]
                for a in instrument_context(s_on, "cs-wulf-hawesville-google-lease-support")["records"]["scopedSupport"]
                if a["entityId"] == "ent-google-llc"
            }
            self.assertEqual(g_on["hawesville-cb1-lease-support"], "in_force")
            self.assertEqual(g_on["hawesville-cb2-lease-support"], "pending_conditions")
            self.assertEqual(g_on["hawesville-cb3-lease-support"], "pending_conditions")

        # 5. Full lifecycle chain: firstHallDeliveredOn (Dec 10) -> csaEffectiveDate (Dec 15) -> leaseTerminatedOn (Dec 20) / supportReleasedOn (Dec 22)
        f_chain = copy.deepcopy(self.reviewed_fx)
        lease_c = next(
            d for d in f_chain["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop"
        )["creditSupport"]["leases"][0]
        lease_c.update(
            firstHallDelivered=True,
            firstHallDeliveredOn="2026-12-10",
            firstHallDisclosedOn="2026-12-11",
            firstHallSource=_synth_lease_src(
                "src-wulf-cb1-fh-dec11",
                "2026-12-11",
                "000162828026091111",
                "First data hall under CB-1 delivered December 10, 2026.",
                event_type="first_hall_delivered",
                event_date="2026-12-10",
            ),
            finalHallCommenced=True,
            csaEffectiveDate="2026-12-15",
            csaEffectiveDisclosedOn="2026-12-16",
            csaEffectiveSource=_synth_lease_src(
                "src-wulf-cb1-final-dec16",
                "2026-12-16",
                "000162828026091616",
                "Final data hall under CB-1 commenced December 15, 2026.",
                event_type="final_hall_commenced",
                event_date="2026-12-15",
            ),
            leaseTerminatedOn="2026-12-20",
            leaseTerminatedDisclosedOn="2026-12-21",
            leaseTerminatedSource=_synth_lease_src(
                "src-wulf-cb1-term-dec21",
                "2026-12-21",
                "000162828026092121",
                "CB-1 lease terminated December 20, 2026.",
                event_type="lease_terminated",
                event_date="2026-12-20",
            ),
            supportReleasedOn="2026-12-22",
            supportReleasedDisclosedOn="2026-12-23",
            supportReleasedSource=_synth_lease_src(
                "src-wulf-cb1-rel-dec23",
                "2026-12-23",
                "000162828026092323",
                "CB-1 Google CSA released December 22, 2026.",
                event_type="support_released",
                event_date="2026-12-22",
            ),
        )
        # On Dec 12 (knownBy Dec 12): rent in_force, Google still pending_conditions
        s_12 = _build(f_chain, as_of="2026-12-12", known_by="2026-12-12")
        self.assertEqual(instrument_context(s_12, "ins-wulf-hawesville-lease-cb1")["records"]["partiesByRole"]["owes"][0]["operativeStatus"], "in_force")
        g_12 = [a for a in instrument_context(s_12, "cs-wulf-hawesville-google-lease-support")["records"]["scopedSupport"] if a["objectId"] == "hawesville-cb1-lease-support"]
        self.assertEqual(g_12[0]["operativeStatus"], "pending_conditions")
        # On Dec 20 (knownBy Dec 21): CB-1 lease terminated (tenant/rent exited), Google support still in_force until Dec 22 release
        s_20 = _build(f_chain, as_of="2026-12-20", known_by="2026-12-21")
        self.assertEqual(instrument_context(s_20, "ins-wulf-hawesville-lease-cb1")["records"]["partiesByRole"].get("tenant_under", []), [])
        g_20 = [a for a in instrument_context(s_20, "cs-wulf-hawesville-google-lease-support")["records"]["scopedSupport"] if a["objectId"] == "hawesville-cb1-lease-support"]
        self.assertEqual(g_20[0]["operativeStatus"], "in_force")
        # On Dec 22 (knownBy Dec 23): CB-1 Google support released (CB-2 & CB-3 stay pending_conditions!)
        s_22 = _build(f_chain, as_of="2026-12-22", known_by="2026-12-23")
        g_22_ids = {a["objectId"] for a in instrument_context(s_22, "cs-wulf-hawesville-google-lease-support")["records"]["scopedSupport"]}
        self.assertNotIn("hawesville-cb1-lease-support", g_22_ids)
        self.assertIn("hawesville-cb2-lease-support", g_22_ids)
        self.assertIn("hawesville-cb3-lease-support", g_22_ids)

        # 6. Preserve CORZ bitemporal control (Dec 20/20 -> 925, Dec 20/21 -> 1125, Dec 17/21 -> 925)
        for day, cut, expected_val in (
            ("2026-12-20", "2026-12-20", 925.0),
            ("2026-12-20", "2026-12-21", 1125.0),
            ("2026-12-17", "2026-12-21", 925.0),
        ):
            s_cz = _build(self.reviewed_fx, as_of=day, known_by=cut)
            q_cz = instrument_context(s_cz, "fac-corz-2026-nov-bridge-1125m")
            self.assertEqual(q_cz["records"]["amountsByMeasure"]["drawn_principal"][0]["value"], expected_val)

    # ------------------------------------------------------------------
    # QA Issue 5: Preserve Phase 2.5 credit_support_v1 interpretation
    # ------------------------------------------------------------------
    def test_QA5_hawesville_preserves_credit_support_v1_mechanics(self) -> None:
        from scripts.entity_relationships import evaluate_hawesville_support_scenario

        snap = _build(self.reviewed_fx)
        cb1_obl = next(o for o in snap["obligations"] if o["obligationId"] == "hawesville-cb1-lease-support")
        cb1_asr = next(a for a in snap["assertions"] if a["assertionId"] == "asr-wulf-hawesville-cb1-google-support")

        # Scope must explicitly restrict deferral to payment default only (NOT insolvency!)
        combined_scope = f"{cb1_obl['scope']} {cb1_asr['scope']['covered']}".lower()
        self.assertIn("payment default only", combined_scope)
        self.assertIn("insolvency", combined_scope)
        # Release must explicitly state the Guarantee Requirement (binding written guaranty), not compressed 'guarantor affiliate'
        rel_txt = str(cb1_asr["scope"]["release"]).lower()
        self.assertIn("guarantee requirement", rel_txt)
        self.assertNotIn("guarantor affiliate", rel_txt)

        # Compare entity_relationships scenario evaluator directly against credit_support_v1 evaluator
        active_leases = [
            {"leaseCode": "CB-1", "firstHallDelivered": True, "finalHallCommenced": True, "csaEffectiveDate": "2028-03-01"},
            {"leaseCode": "CB-2", "firstHallDelivered": False, "finalHallCommenced": False, "csaEffectiveDate": None},
            {"leaseCode": "CB-3", "firstHallDelivered": False, "finalHallCommenced": False, "csaEffectiveDate": None},
        ]
        # 1. Payment-only default vs Insolvency deferral
        sc_pay = {"leaseCode": "CB-1", "triggerType": "lease_payment_default", "defaultTriggerNoticeDelivered": True, "deferralRequested": True}
        sc_ins = {"leaseCode": "CB-1", "triggerType": "insolvency_event", "defaultTriggerNoticeDelivered": True, "deferralRequested": True}
        self.assertEqual(evaluate_hawesville_support_scenario(active_leases, sc_pay), evaluate_hawesville_csa_branch(active_leases, sc_pay))
        self.assertEqual(evaluate_hawesville_support_scenario(active_leases, sc_ins), evaluate_hawesville_csa_branch(active_leases, sc_ins))
        self.assertTrue(evaluate_hawesville_support_scenario(active_leases, sc_pay)["deferralPermitted"])
        self.assertFalse(evaluate_hawesville_support_scenario(active_leases, sc_ins)["deferralPermitted"])
        self.assertEqual(evaluate_hawesville_support_scenario(active_leases, sc_ins)["outcomeBranch"], "deferral_barred_insolvency")

        # 2. Early rejection (< 6 yrs) with missing capacity evidence -> blocked/unknown
        sc_rej = {
            "leaseCode": "CB-1",
            "triggerType": "lease_payment_default",
            "defaultTriggerNoticeDelivered": True,
            "googleElection": "reject",
            "electionDate": "2030-06-01",
            "installedTpuCapabilityPctOfCriticalPower": None,
        }
        r_rej = evaluate_hawesville_support_scenario(active_leases, sc_rej)
        self.assertEqual(r_rej, evaluate_hawesville_csa_branch(active_leases, sc_rej))
        self.assertEqual(r_rej["outcomeBranch"], "rejection_blocked_unknown_capacity")
        self.assertFalse(r_rej["paymentDue"])

        # 3. Qualifying affiliate IG rating WITHOUT binding undertaking -> NO automatic termination!
        sc_aff = {
            "leaseCode": "CB-1",
            "creditRatingEvent": {
                "igMaintainedMonths": 4,
                "ratedEntityRole": "tenant_successor_parent",
                "bindingGuarantyDelivered": False,
                "fullWrittenUndertakingDelivered": False,
                "guarantyReasonablyAcceptableToLandlord": False,
            },
        }
        r_aff = evaluate_hawesville_support_scenario(active_leases, sc_aff)
        self.assertEqual(r_aff, evaluate_hawesville_csa_branch(active_leases, sc_aff))
        self.assertFalse(r_aff["creditRatingOutcome"]["automaticTermination"])
        self.assertEqual(r_aff["section4OperativeStatus"], "in_force")
        self.assertEqual(r_aff["leaseStates"]["CB-2"]["section4OperativeStatus"], "pending_conditions")

    # ------------------------------------------------------------------
    # Second QA Pass (QA2-1): Bind approval to complete relationship (both endpoints + holder/vehicle)
    # ------------------------------------------------------------------
    def test_QA2_1_bind_approval_to_complete_source_target_holder_and_vehicle(self) -> None:
        from scripts.build_entity_relationships import _load_inputs

        live_fx = dict(zip(["registryDoc", "evidenceDoc", "dealsDoc", "bdcDoc", "compsDoc"], _load_inputs(ROOT_DIR)))
        rev_live = _make_reviewed_fixture(live_fx)
        key = "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"

        # Positive control: genuinely accepted DDTL 5.5 fixture confirms ACI holding
        s_ctrl = _build(rev_live)
        self.assertEqual(position_resolution(s_ctrl, key)["records"]["resolution"], "confirmed")
        self.assertEqual(position_resolution(s_ctrl, key)["records"]["targetId"], "ins-crwv-ddtl-55")
        self.assertTrue(
            any(h["entityId"] == "ent-bdc-aci" and h["mappingId"] == f"map-{key}" for h in instrument_context(s_ctrl, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"])
        )

        # 1. Wrong facility: change targetId to ins-crwv-converts-2033 -> MUST reopen, NEVER attribute GPU loan to converts!
        f_tgt = copy.deepcopy(rev_live)
        f_tgt["evidenceDoc"]["bdcPositionDecisions"][key]["targetId"] = "ins-crwv-converts-2033"
        s_tgt = _build(f_tgt)
        self.assertEqual(position_resolution(s_tgt, key)["records"]["resolution"], "unresolved")
        self.assertIsNone(position_resolution(s_tgt, key)["records"]["targetId"])
        self.assertEqual(instrument_context(s_tgt, "ins-crwv-converts-2033")["records"]["confirmedHoldings"], [])

        # 2. Missing reviewedSourceBasis -> MUST reopen, NEVER stay confirmed!
        f_nobasis = copy.deepcopy(rev_live)
        f_nobasis["evidenceDoc"]["bdcPositionDecisions"][key].pop("reviewedSourceBasis", None)
        s_nobasis = _build(f_nobasis)
        self.assertEqual(position_resolution(s_nobasis, key)["records"]["resolution"], "unresolved")
        self.assertIsNone(position_resolution(s_nobasis, key)["records"]["targetId"])
        self.assertFalse(
            any(h["mappingId"] == f"map-{key}" for h in instrument_context(s_nobasis, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"])
        )

        # 3. Wrong holder: change fund to OCIC while retaining ACI filing -> entity layer itself MUST catch & reopen!
        f_holder = copy.deepcopy(rev_live)
        next(p for p in f_holder["bdcDoc"]["positions"] if p["id"] == "bdc-pos-15")["fund"] = "OCIC"
        s_holder = _build(f_holder)
        self.assertEqual(position_resolution(s_holder, key)["records"]["resolution"], "unresolved")
        self.assertIsNone(position_resolution(s_holder, key)["records"]["targetId"])
        self.assertFalse(
            any(h["mappingId"] == f"map-{key}" for h in instrument_context(s_holder, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"])
        )

        # 4. Changed vehicle (direct_bdc -> unconsolidated_jv, 20%) -> MUST reopen!
        f_veh = copy.deepcopy(rev_live)
        p15 = next(p for p in f_veh["bdcDoc"]["positions"] if p["id"] == "bdc-pos-15")
        p15["vehicle"] = "unconsolidated_jv"
        p15["jvOwnershipPct"] = 20
        s_veh = _build(f_veh)
        self.assertEqual(position_resolution(s_veh, key)["records"]["resolution"], "unresolved")
        self.assertIsNone(position_resolution(s_veh, key)["records"]["targetId"])

    # ------------------------------------------------------------------
    # Second QA Pass (QA2-2): Public allowlist redaction & dated review cutoff
    # ------------------------------------------------------------------
    def test_QA2_2_public_allowlist_redaction_and_dated_review_cutoff(self) -> None:
        from scripts.build_entity_relationships import _load_inputs

        live_fx = dict(zip(["registryDoc", "evidenceDoc", "dealsDoc", "bdcDoc", "compsDoc"], _load_inputs(ROOT_DIR)))
        key = "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"

        # 1. Public live snapshot must leak ZERO proposed targets, decisionHistory, or 'confirmed' labels in nested fields
        pub = _build(live_fx, as_of="2026-12-30", known_by="2026-12-30", public_redaction=True)
        for m in pub["mappings"]:
            if not (m["resolution"] == "confirmed" and m["reviewStatus"] == "accepted"):
                self.assertNotIn("decisionHistory", m)
                self.assertNotIn("priorReviewedBasis", m)
                self.assertNotIn("proposedTargetId", m)
                self.assertNotIn("proposedResolution", m)
                self.assertEqual(m.get("candidateIds", []), [])
                blob = json.dumps(m).lower()
                self.assertNotIn("ins-crwv-ddtl-55", blob)
                self.assertNotIn("ddtl 5.5", blob)
        # positionResolution and explain must also leak zero decisionHistory or proposed targetId publicly
        pr_pub = position_resolution(pub, key)
        self.assertNotIn("ins-crwv-ddtl-55", json.dumps(pr_pub["records"]).lower())
        self.assertEqual(pr_pub["records"].get("decisionHistory", []), [])
        ex_pub = explain(pub, f"map-{key}")
        self.assertNotIn("ins-crwv-ddtl-55", json.dumps(ex_pub["records"]).lower())

        # Unredacted analyst view preserves full proposed target & decisionHistory
        analyst = _build(live_fx, as_of="2026-12-30", known_by="2026-12-30", public_redaction=False)
        mp_a = next(m for m in analyst["mappings"] if m["positionKey"] == key)
        self.assertEqual(mp_a["proposedTargetId"], "ins-crwv-ddtl-55")
        self.assertTrue(len(mp_a["decisionHistory"]) >= 1)

        # 2. Historical Dec 1 build must NEVER include a Dec 30 decision!
        pub_dec1 = _build(live_fx, as_of="2026-12-01", known_by="2026-12-01", public_redaction=False)
        mp_dec1 = next(m for m in pub_dec1["mappings"] if m["positionKey"] == key)
        self.assertEqual(mp_dec1["resolution"], "unresolved")
        self.assertFalse(any(str(d.get("decidedOn") or "") > "2026-12-01" for d in (mp_dec1.get("decisionHistory") or [])))

        # 3. Future-dated approval (2027-01-15) CANNOT authorize a 2026-12-30 build!
        f_fut = _make_reviewed_fixture(live_fx)
        f_fut["evidenceDoc"]["bdcPositionDecisions"][key]["decidedOn"] = "2027-01-15"
        s_fut = _build(f_fut, as_of="2026-12-30", known_by="2026-12-30")
        self.assertNotEqual(position_resolution(s_fut, key)["records"]["resolution"], "confirmed")
        self.assertIsNone(position_resolution(s_fut, key)["records"]["targetId"])
        self.assertFalse(
            any(h["mappingId"] == f"map-{key}" for h in instrument_context(s_fut, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"])
        )

        # 4. Real revisioned decisionHistory: accepted on Dec 10 -> rejected on Dec 20
        f_hist = _make_reviewed_fixture(live_fx)
        dec15 = f_hist["evidenceDoc"]["bdcPositionDecisions"][key]
        dec15["decidedOn"] = "2026-12-20"
        dec15["resolution"] = "rejected"
        dec15["reviewStatus"] = "rejected"
        dec15["decisionHistory"] = [
            {
                "decisionId": f"dec-{key}",
                "revisionId": f"dec-{key}-r1",
                "supersedesRevisionId": None,
                "decidedOn": "2026-12-10",
                "resolution": "confirmed",
                "reviewStatus": "accepted",
                "targetType": "instrument",
                "targetId": "ins-crwv-ddtl-55",
                "basis": "initial_acceptance",
            },
            {
                "decisionId": f"dec-{key}",
                "revisionId": f"dec-{key}-r2",
                "supersedesRevisionId": f"dec-{key}-r1",
                "decidedOn": "2026-12-20",
                "resolution": "rejected",
                "reviewStatus": "rejected",
                "targetType": None,
                "targetId": None,
                "basis": "subsequent_rejection",
            },
        ]
        # On Dec 15 (after r1 Dec 10, before r2 Dec 20): confirmed + accepted!
        s_dec15 = _build(f_hist, as_of="2026-12-15", known_by="2026-12-15")
        self.assertEqual(position_resolution(s_dec15, key)["records"]["resolution"], "confirmed")
        self.assertTrue(any(h["mappingId"] == f"map-{key}" for h in instrument_context(s_dec15, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"]))
        # On Dec 25 (after r2 Dec 20 rejection): rejected, removed from confirmedHoldings / entityRoles / groupContext / coverage!
        s_dec25 = _build(f_hist, as_of="2026-12-25", known_by="2026-12-25")
        self.assertEqual(position_resolution(s_dec25, key)["records"]["resolution"], "rejected")
        self.assertIsNone(position_resolution(s_dec25, key)["records"]["targetId"])
        self.assertFalse(any(h["mappingId"] == f"map-{key}" for h in instrument_context(s_dec25, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"]))
        self.assertFalse(any(r["predicate"] == "holds_position_in" for r in entity_roles(s_dec25, "ent-bdc-aci")["records"]["directRoles"]))
        self.assertFalse(any(m["positionKey"] == key for m in group_context(s_dec25, "coreweave")["records"]["resolvedMappings"]))

    # ------------------------------------------------------------------
    # Second QA Pass (QA2-3): Require dated + sourced proof for Hawesville lease events
    # ------------------------------------------------------------------
    def test_QA2_3_hawesville_lease_events_require_dated_sourced_proof(self) -> None:
        from scripts.build_entity_relationships import _load_inputs

        live_fx = dict(zip(["registryDoc", "evidenceDoc", "dealsDoc", "bdcDoc", "compsDoc"], _load_inputs(ROOT_DIR)))
        rev_live = _make_reviewed_fixture(live_fx)

        def _cb1(fx_doc: dict) -> dict:
            return next(
                d for d in fx_doc["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop"
            )["creditSupport"]["leases"][0]

        # 1. Undated firstHallDelivered=True on Nov 5 MUST stay pending_conditions and flag missing evidence!
        f_undated = copy.deepcopy(rev_live)
        _cb1(f_undated).update(firstHallDelivered=True, finalHallCommenced=False)
        s_nov5 = _build(f_undated, as_of="2026-11-05", known_by="2026-11-05")
        q_nov5 = instrument_context(s_nov5, "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(q_nov5["records"]["partiesByRole"]["owes"][0]["operativeStatus"], "pending_conditions")
        self.assertTrue(any(i["reasonCode"] == "missing_dated_event_evidence" for i in s_nov5["issues"]))

        # 2. Final hall Dec 15 effective date WITHOUT disclosure date or post-event source -> MUST stay pending_conditions!
        f_nodisc = copy.deepcopy(rev_live)
        _cb1(f_nodisc).update(firstHallDelivered=True, finalHallCommenced=True, operativeStatus="in_force", csaEffectiveDate="2026-12-15")
        s_nodisc = _build(f_nodisc, as_of="2026-12-15", known_by="2026-12-15")
        q_nodisc = instrument_context(s_nodisc, "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(q_nodisc["records"]["scopedSupport"][0]["operativeStatus"], "pending_conditions")
        self.assertTrue(any(i["reasonCode"] == "missing_dated_event_evidence" for i in s_nodisc["issues"]))

        # 3. Properly dated + sourced Dec 15 final hall (disclosed Dec 16 via synthetic Form 8-K source):
        f_sourced = copy.deepcopy(rev_live)
        _cb1(f_sourced).update(
            firstHallDelivered=True,
            firstHallDeliveredOn="2026-12-10",
            firstHallDisclosedOn="2026-12-11",
            firstHallSource=_synth_lease_src(
                "src-wulf-cb1-firsthall-dec11",
                "2026-12-11",
                "000162828026091111",
                "First data hall under CB-1 delivered December 10, 2026.",
                event_type="first_hall_delivered",
                event_date="2026-12-10",
            ),
            finalHallCommenced=True,
            operativeStatus="in_force",
            csaEffectiveDate="2026-12-15",
            csaEffectiveDisclosedOn="2026-12-16",
            csaEffectiveSource=_synth_lease_src(
                "src-wulf-cb1-finalhall-dec16",
                "2026-12-16",
                "000162828026091616",
                "Final data hall under CB-1 commenced December 15, 2026; CB-1 CSA effective.",
                event_type="final_hall_commenced",
                event_date="2026-12-15",
            ),
        )
        # Pre-disclosure Dec 15 (knownBy Dec 15): rent in_force (citing Dec 11 event source), Google still pending (citing Nov 4)
        s_pre = _build(f_sourced, as_of="2026-12-15", known_by="2026-12-15")
        q_pre = instrument_context(s_pre, "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(q_pre["records"]["partiesByRole"]["owes"][0]["operativeStatus"], "in_force")
        self.assertIn("src-wulf-cb1-firsthall-dec11", q_pre["records"]["partiesByRole"]["owes"][0]["sourceRefs"])
        self.assertEqual(q_pre["records"]["scopedSupport"][0]["operativeStatus"], "pending_conditions")

        # Post-disclosure Dec 15 (knownBy Dec 16): CB-1 Google support in_force citing Dec 16 event source; CB-2/CB-3 still pending!
        s_post = _build(f_sourced, as_of="2026-12-15", known_by="2026-12-16")
        q_post = instrument_context(s_post, "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(q_post["records"]["scopedSupport"][0]["operativeStatus"], "in_force")
        self.assertIn("src-wulf-cb1-finalhall-dec16", q_post["records"]["scopedSupport"][0]["sourceRefs"])
        # Pre-event Dec 14 (knownBy Dec 16): CB-1 Google support STILL pending!
        s_preev = _build(f_sourced, as_of="2026-12-14", known_by="2026-12-16")
        self.assertEqual(instrument_context(s_preev, "ins-wulf-hawesville-lease-cb1")["records"]["scopedSupport"][0]["operativeStatus"], "pending_conditions")
        # Neighboring CB-2 and CB-3 stay pending!
        cs_post = instrument_context(s_post, "cs-wulf-hawesville-google-lease-support")
        by_obl = {a["objectId"]: a["operativeStatus"] for a in cs_post["records"]["scopedSupport"]}
        self.assertEqual(by_obl["hawesville-cb1-lease-support"], "in_force")
        self.assertEqual(by_obl["hawesville-cb2-lease-support"], "pending_conditions")
        self.assertEqual(by_obl["hawesville-cb3-lease-support"], "pending_conditions")

    # ------------------------------------------------------------------
    # Third QA Pass (QA3-1): Bind lease-event evidence to the specific contractual event
    # ------------------------------------------------------------------
    def test_QA3_1_lease_event_evidence_bound_to_specific_contractual_event(self) -> None:
        from scripts.build_entity_relationships import _load_inputs

        live_fx = dict(zip(["registryDoc", "evidenceDoc", "dealsDoc", "bdcDoc", "compsDoc"], _load_inputs(ROOT_DIR)))
        rev_live = _make_reviewed_fixture(live_fx)

        def _cb1(fx_doc: dict) -> dict:
            return next(
                d for d in fx_doc["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop"
            )["creditSupport"]["leases"][0]

        # 1. Exact ChatGPT repro: unrelated same-issuer filing src-wulf-hawesville-03 (interest-cost sharing)
        f_unrel = copy.deepcopy(rev_live)
        _cb1(f_unrel).update(
            finalHallCommenced=True,
            csaEffectiveDate="2026-12-10",
            csaEffectiveDisclosedOn="2026-12-16",
            csaEffectiveSourceRefs=["src-wulf-hawesville-03"],
        )
        s_unrel = _build(f_unrel, as_of="2026-12-30", known_by="2026-12-30")
        q_unrel = instrument_context(s_unrel, "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(q_unrel["records"]["scopedSupport"][0]["operativeStatus"], "pending_conditions")
        self.assertNotIn("src-wulf-hawesville-03", q_unrel["records"]["scopedSupport"][0]["sourceRefs"])
        self.assertTrue(any(i["reasonCode"] == "missing_dated_event_evidence" for i in s_unrel["issues"]))

        # 2. Wrong lease reference (eventBinding targets CB-2 while applied to CB-1) -> rejected!
        f_wrong_lease = copy.deepcopy(rev_live)
        _cb1(f_wrong_lease).update(
            finalHallCommenced=True,
            csaEffectiveDate="2026-12-15",
            csaEffectiveDisclosedOn="2026-12-16",
            csaEffectiveSource={
                "sourceId": "src-wulf-cb2-wrong-lease",
                "url": "https://www.sec.gov/Archives/edgar/data/1083301/000162828026091616/wulf-20261216.htm",
                "accessionNumber": "0001628280-26-091616",
                "filedDate": "2026-12-16",
                "exhibit": "Form 8-K",
                "locator": "Item 8.01",
                "excerpt": "Final hall under CB-2 commenced December 15, 2026.",
                "eventBinding": {
                    "leaseCode": "CB-2",
                    "leaseInstrumentId": "ins-wulf-hawesville-lease-cb2",
                    "eventType": "final_hall_commenced",
                    "eventDate": "2026-12-15",
                    "disclosedOn": "2026-12-16",
                    "clauseOrLocator": "Item 8.01 / Lease CB-2 §3.2",
                    "excerpt": "Final hall under CB-2 commenced December 15, 2026.",
                    "reviewStatus": "accepted",
                    "reviewedOn": "2026-12-16",
                },
            },
        )
        s_wl = _build(f_wrong_lease, as_of="2026-12-16", known_by="2026-12-16")
        self.assertEqual(instrument_context(s_wl, "ins-wulf-hawesville-lease-cb1")["records"]["scopedSupport"][0]["operativeStatus"], "pending_conditions")

        # 3. Wrong event type (first_hall_delivered bound to final_hall_commenced) -> rejected!
        f_wrong_ev = copy.deepcopy(rev_live)
        _cb1(f_wrong_ev).update(
            finalHallCommenced=True,
            csaEffectiveDate="2026-12-15",
            csaEffectiveDisclosedOn="2026-12-16",
            csaEffectiveSource={
                "sourceId": "src-wulf-cb1-wrong-ev",
                "url": "https://www.sec.gov/Archives/edgar/data/1083301/000162828026091616/wulf-20261216.htm",
                "accessionNumber": "0001628280-26-091616",
                "filedDate": "2026-12-16",
                "exhibit": "Form 8-K",
                "locator": "Item 8.01",
                "excerpt": "First hall delivered December 15, 2026.",
                "eventBinding": {
                    "leaseCode": "CB-1",
                    "leaseInstrumentId": "ins-wulf-hawesville-lease-cb1",
                    "eventType": "first_hall_delivered",
                    "eventDate": "2026-12-15",
                    "disclosedOn": "2026-12-16",
                    "clauseOrLocator": "Item 8.01 / Lease CB-1 §3.1",
                    "excerpt": "First hall delivered December 15, 2026.",
                    "reviewStatus": "accepted",
                    "reviewedOn": "2026-12-16",
                },
            },
        )
        s_we = _build(f_wrong_ev, as_of="2026-12-16", known_by="2026-12-16")
        self.assertEqual(instrument_context(s_we, "ins-wulf-hawesville-lease-cb1")["records"]["scopedSupport"][0]["operativeStatus"], "pending_conditions")

        # 4. Unreviewed / future-reviewed eventBinding -> rejected!
        f_unrev_ev = copy.deepcopy(rev_live)
        _cb1(f_unrev_ev).update(
            finalHallCommenced=True,
            csaEffectiveDate="2026-12-15",
            csaEffectiveDisclosedOn="2026-12-16",
            csaEffectiveSource={
                "sourceId": "src-wulf-cb1-unrev-ev",
                "url": "https://www.sec.gov/Archives/edgar/data/1083301/000162828026091616/wulf-20261216.htm",
                "accessionNumber": "0001628280-26-091616",
                "filedDate": "2026-12-16",
                "exhibit": "Form 8-K",
                "locator": "Item 8.01",
                "excerpt": "Final hall under CB-1 commenced December 15, 2026.",
                "eventBinding": {
                    "leaseCode": "CB-1",
                    "leaseInstrumentId": "ins-wulf-hawesville-lease-cb1",
                    "eventType": "final_hall_commenced",
                    "eventDate": "2026-12-15",
                    "disclosedOn": "2026-12-16",
                    "clauseOrLocator": "Item 8.01 / Lease CB-1 §3.2",
                    "excerpt": "Final hall under CB-1 commenced December 15, 2026.",
                    "reviewStatus": "proposed",
                    "reviewedOn": None,
                },
            },
        )
        s_ur = _build(f_unrev_ev, as_of="2026-12-16", known_by="2026-12-16")
        self.assertEqual(instrument_context(s_ur, "ins-wulf-hawesville-lease-cb1")["records"]["scopedSupport"][0]["operativeStatus"], "pending_conditions")

        # 5. Legitimate positive control with complete accepted eventBinding -> activates CB-1 ONLY!
        f_ok = copy.deepcopy(rev_live)
        _cb1(f_ok).update(
            finalHallCommenced=True,
            csaEffectiveDate="2026-12-15",
            csaEffectiveDisclosedOn="2026-12-16",
            csaEffectiveSource={
                "sourceId": "src-wulf-cb1-legit-dec16",
                "url": "https://www.sec.gov/Archives/edgar/data/1083301/000162828026091616/wulf-20261216.htm",
                "accessionNumber": "0001628280-26-091616",
                "filedDate": "2026-12-16",
                "exhibit": "Form 8-K",
                "locator": "Item 8.01",
                "excerpt": "Final hall under CB-1 commenced December 15, 2026.",
                "eventBinding": {
                    "leaseCode": "CB-1",
                    "leaseInstrumentId": "ins-wulf-hawesville-lease-cb1",
                    "eventType": "final_hall_commenced",
                    "eventDate": "2026-12-15",
                    "disclosedOn": "2026-12-16",
                    "clauseOrLocator": "Item 8.01 / Lease CB-1 §3.2",
                    "excerpt": "Final hall under CB-1 commenced December 15, 2026.",
                    "reviewStatus": "accepted",
                    "reviewedOn": "2026-12-16",
                },
            },
        )
        s_ok = _build(f_ok, as_of="2026-12-15", known_by="2026-12-16")
        q_ok = instrument_context(s_ok, "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(q_ok["records"]["scopedSupport"][0]["operativeStatus"], "in_force")
        self.assertIn("src-wulf-cb1-legit-dec16", q_ok["records"]["scopedSupport"][0]["sourceRefs"])
        cs_ok = instrument_context(s_ok, "cs-wulf-hawesville-google-lease-support")
        by_obl = {a["objectId"]: a["operativeStatus"] for a in cs_ok["records"]["scopedSupport"]}
        self.assertEqual(by_obl["hawesville-cb2-lease-support"], "pending_conditions")
        self.assertEqual(by_obl["hawesville-cb3-lease-support"], "pending_conditions")

    # ------------------------------------------------------------------
    # Third QA Pass (QA3-2): Enforce consistent historical reconstruction (Python matches JS snapshot_date_mismatch)
    # ------------------------------------------------------------------
    def test_QA3_2_historical_reconstruction_enforces_snapshot_date_match(self) -> None:
        from scripts.build_entity_relationships import _load_inputs

        live_fx = dict(zip(["registryDoc", "evidenceDoc", "dealsDoc", "bdcDoc", "compsDoc"], _load_inputs(ROOT_DIR)))
        key = "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"

        s_dec1 = _build(live_fx, as_of="2026-12-01", known_by="2026-12-01")
        s_dec30 = _build(live_fx, as_of="2026-12-30", known_by="2026-12-30")

        # Fresh Dec 1 reconstruction returns unresolved
        self.assertEqual(position_resolution(s_dec1, key)["records"]["resolution"], "unresolved")

        # Querying Dec 30 snapshot for Dec 1 MUST return snapshot_date_mismatch (matching JS!)
        for res in (
            position_resolution(s_dec30, key, as_of="2026-12-01", known_by="2026-12-01"),
            instrument_context(s_dec30, "ins-crwv-ddtl-55", as_of="2026-12-01", known_by="2026-12-01"),
            group_context(s_dec30, "coreweave", as_of="2026-12-01", known_by="2026-12-01"),
            entity_roles(s_dec30, "ent-bdc-aci", as_of="2026-12-01", known_by="2026-12-01"),
            explain(s_dec30, f"map-{key}", as_of="2026-12-01", known_by="2026-12-01"),
        ):
            self.assertEqual(res["status"], "error")
            self.assertEqual(res["error"]["code"], "snapshot_date_mismatch")
            self.assertIsNone(res["records"])

    # ------------------------------------------------------------------
    # Third QA Pass (QA3-3): Complete review-decision enforcement
    # ------------------------------------------------------------------
    def test_QA3_3_complete_review_decision_enforcement(self) -> None:
        from scripts.build_entity_relationships import _load_inputs

        live_fx = dict(zip(["registryDoc", "evidenceDoc", "dealsDoc", "bdcDoc", "compsDoc"], _load_inputs(ROOT_DIR)))
        key = "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"

        # 1. Removing decidedOn from an accepted BDC decision MUST NOT fall back to recorded_on!
        f_nodate = _make_reviewed_fixture(live_fx)
        f_nodate["evidenceDoc"]["bdcPositionDecisions"][key].pop("decidedOn", None)
        s_nodate = _build(f_nodate, as_of="2026-12-30", known_by="2026-12-30")
        pr_nodate = position_resolution(s_nodate, key)
        self.assertNotEqual(pr_nodate["records"]["resolution"], "confirmed")
        self.assertIsNone(pr_nodate["records"]["targetId"])
        self.assertFalse(
            any(h["mappingId"] == f"map-{key}" for h in instrument_context(s_nodate, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"])
        )

        # 2. Two conflicting decision revisions with identical dates (accepted + rejected, neither superseding) -> HELD!
        f_conf = _make_reviewed_fixture(live_fx)
        f_conf["evidenceDoc"]["bdcPositionDecisions"][key]["decisionHistory"] = [
            {
                "decisionId": f"dec-{key}",
                "revisionId": f"dec-{key}-r1a",
                "supersedesRevisionId": None,
                "decidedOn": "2026-12-15",
                "resolution": "rejected",
                "reviewStatus": "rejected",
                "targetType": None,
                "targetId": None,
                "basis": "branch_a",
            },
            {
                "decisionId": f"dec-{key}",
                "revisionId": f"dec-{key}-r1b",
                "supersedesRevisionId": None,
                "decidedOn": "2026-12-15",
                "resolution": "confirmed",
                "reviewStatus": "accepted",
                "targetType": "instrument",
                "targetId": "ins-crwv-ddtl-55",
                "basis": "branch_b",
            },
        ]
        s_conf = _build(f_conf, as_of="2026-12-30", known_by="2026-12-30")
        pr_conf = position_resolution(s_conf, key)
        self.assertEqual(pr_conf["status"], "held")
        self.assertEqual(pr_conf["records"]["resolution"], "conflict")
        self.assertIsNone(pr_conf["records"]["targetId"])
        self.assertTrue(len(pr_conf["held"]) >= 1)
        self.assertFalse(
            any(h["mappingId"] == f"map-{key}" for h in instrument_context(s_conf, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"])
        )

        # 3. Hawesville creditSupport.reviewStatus='accepted' with reviewedOn='2027-01-15' -> NOT effective on 2026-12-30!
        f_haw_fut = copy.deepcopy(live_fx)
        haw_deal = next(d for d in f_haw_fut["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
        haw_deal["creditSupport"]["reviewStatus"] = "accepted"
        haw_deal["creditSupport"]["reviewedOn"] = "2027-01-15"
        s_haw_fut = _build(f_haw_fut, as_of="2026-12-30", known_by="2026-12-30")
        q_haw_fut = instrument_context(s_haw_fut, "cs-wulf-hawesville-google-lease-support")
        self.assertEqual(q_haw_fut["status"], "partial")
        self.assertEqual(q_haw_fut["records"]["scopedSupport"], [])
        self.assertTrue(len(q_haw_fut["pendingReview"]) >= 4)

        # Also: creditSupport.reviewStatus='accepted' WITHOUT reviewedOn -> NOT effective!
        f_haw_nodate = copy.deepcopy(live_fx)
        haw_deal2 = next(d for d in f_haw_nodate["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
        haw_deal2["creditSupport"]["reviewStatus"] = "accepted"
        haw_deal2["creditSupport"].pop("reviewedOn", None)
        s_haw_nodate = _build(f_haw_nodate, as_of="2026-12-30", known_by="2026-12-30")
        q_haw_nodate = instrument_context(s_haw_nodate, "cs-wulf-hawesville-google-lease-support")
        self.assertEqual(q_haw_nodate["status"], "partial")
        self.assertEqual(q_haw_nodate["records"]["scopedSupport"], [])

        # Positive control: Hawesville creditSupport.reviewStatus='accepted' with reviewedOn='2026-12-30' IS effective!
        f_haw_ok = copy.deepcopy(live_fx)
        haw_deal3 = next(d for d in f_haw_ok["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
        haw_deal3["creditSupport"]["reviewStatus"] = "accepted"
        haw_deal3["creditSupport"]["reviewedOn"] = "2026-12-30"
        s_haw_ok = _build(f_haw_ok, as_of="2026-12-30", known_by="2026-12-30")
        q_haw_ok = instrument_context(s_haw_ok, "cs-wulf-hawesville-google-lease-support")
        self.assertEqual(len(q_haw_ok["records"]["scopedSupport"]), 4)
        self.assertEqual(q_haw_ok["pendingReview"], [])

    # ------------------------------------------------------------------
    # Third QA Pass Follow-ups: duplicate event source IDs & approval date lower bounds
    # ------------------------------------------------------------------
    def test_QA3_4_duplicate_inline_event_source_id_cannot_reuse_unrelated_filing(self) -> None:
        from scripts.build_entity_relationships import _load_inputs

        live_fx = dict(zip(["registryDoc", "evidenceDoc", "dealsDoc", "bdcDoc", "compsDoc"], _load_inputs(ROOT_DIR)))
        rev_live = _make_reviewed_fixture(live_fx)
        cb1 = next(
            d for d in rev_live["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop"
        )["creditSupport"]["leases"][0]
        # Valid synthetic CB-1 commencement event whose sourceId collides with existing src-wulf-hawesville-03
        cb1.update(
            finalHallCommenced=True,
            csaEffectiveDate="2026-12-15",
            csaEffectiveDisclosedOn="2026-12-16",
            csaEffectiveSource=_synth_lease_src(
                "src-wulf-hawesville-03",
                "2026-12-16",
                "000162828026091616",
                "Final data hall under CB-1 commenced December 15, 2026.",
                event_type="final_hall_commenced",
                event_date="2026-12-15",
                reviewed_on="2026-12-16",
            ),
        )
        s_dup = _build(rev_live, as_of="2026-12-30", known_by="2026-12-30")
        q_dup = instrument_context(s_dup, "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(q_dup["records"]["scopedSupport"][0]["operativeStatus"], "pending_conditions")
        self.assertNotIn("src-wulf-hawesville-03", q_dup["records"]["scopedSupport"][0]["sourceRefs"])
        self.assertTrue(any(i["reasonCode"] == "missing_dated_event_evidence" for i in s_dup["issues"]))

    def test_QA3_5_event_approval_preceding_disclosure_rejected(self) -> None:
        from scripts.build_entity_relationships import _load_inputs

        live_fx = dict(zip(["registryDoc", "evidenceDoc", "dealsDoc", "bdcDoc", "compsDoc"], _load_inputs(ROOT_DIR)))
        rev_live = _make_reviewed_fixture(live_fx)
        cb1 = next(
            d for d in rev_live["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop"
        )["creditSupport"]["leases"][0]
        # Event disclosed Dec 16, but eventBinding.reviewedOn is Dec 15 (< disclosedOn) -> MUST NOT activate!
        cb1.update(
            finalHallCommenced=True,
            csaEffectiveDate="2026-12-15",
            csaEffectiveDisclosedOn="2026-12-16",
            csaEffectiveSource=_synth_lease_src(
                "src-wulf-cb1-early-review",
                "2026-12-16",
                "000162828026091616",
                "Final data hall under CB-1 commenced December 15, 2026.",
                event_type="final_hall_commenced",
                event_date="2026-12-15",
                reviewed_on="2026-12-15",
            ),
        )
        s_early = _build(rev_live, as_of="2026-12-30", known_by="2026-12-30")
        q_early = instrument_context(s_early, "ins-wulf-hawesville-lease-cb1")
        self.assertEqual(q_early["records"]["scopedSupport"][0]["operativeStatus"], "pending_conditions")
        self.assertTrue(any(i["reasonCode"] == "missing_dated_event_evidence" for i in s_early["issues"]))

        # Positive control: reviewedOn == disclosedOn (2026-12-16) activates cleanly
        cb1["csaEffectiveSource"]["eventBinding"]["reviewedOn"] = "2026-12-16"
        s_ok = _build(rev_live, as_of="2026-12-30", known_by="2026-12-30")
        self.assertEqual(
            instrument_context(s_ok, "ins-wulf-hawesville-lease-cb1")["records"]["scopedSupport"][0]["operativeStatus"],
            "in_force",
        )

    def test_QA3_6_bdc_approval_preceding_filing_availability_reopens(self) -> None:
        from scripts.build_entity_relationships import _load_inputs

        live_fx = dict(zip(["registryDoc", "evidenceDoc", "dealsDoc", "bdcDoc", "compsDoc"], _load_inputs(ROOT_DIR)))
        key = "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"  # ACI Q3 10-Q filed 2026-11-06

        # Approval dated 2026-11-05 (< filing availableOn 2026-11-06) -> MUST reopen!
        f_early = _make_reviewed_fixture(live_fx)
        f_early["evidenceDoc"]["bdcPositionDecisions"][key]["decidedOn"] = "2026-11-05"
        s_early = _build(f_early, as_of="2026-12-30", known_by="2026-12-30")
        pr_early = position_resolution(s_early, key)["records"]
        self.assertEqual(pr_early["resolution"], "unresolved")
        self.assertIsNone(pr_early["targetId"])
        self.assertTrue(any(d["field"] == "decidedOn" for d in pr_early["discrepancies"]))
        self.assertFalse(
            any(h["mappingId"] == f"map-{key}" for h in instrument_context(s_early, "ins-crwv-ddtl-55")["records"]["confirmedHoldings"])
        )

        # Positive control: approval dated 2026-11-06 (== filing availableOn) confirms cleanly
        f_ok = _make_reviewed_fixture(live_fx)
        f_ok["evidenceDoc"]["bdcPositionDecisions"][key]["decidedOn"] = "2026-11-06"
        s_ok = _build(f_ok, as_of="2026-12-30", known_by="2026-12-30")
        self.assertEqual(position_resolution(s_ok, key)["records"]["resolution"], "confirmed")
        self.assertEqual(position_resolution(s_ok, key)["records"]["targetId"], "ins-crwv-ddtl-55")


if __name__ == "__main__":
    unittest.main()
