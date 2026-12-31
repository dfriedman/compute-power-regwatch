#!/usr/bin/env python3
"""Phase 3.0 Legal Entities, Obligations, Evidence & Bitemporal Query Engine.

Zero external dependencies — Python 3.11 standard library only.
Preserves single-owner-per-fact architecture by adapting existing authoritative
records from data/credit_deals.json, data/bdc_private_credit.json,
data/dc_loans_comps.json, and scripts/methodology_rules.py alongside curated
inputs in research/entity_registry.json and research/relationship_evidence.json.
"""

from __future__ import annotations

import copy
import hashlib
import json
import math
import os
import re
import tempfile
from collections import defaultdict
from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Any

from scripts.methodology_rules import (
    COUPON_GAP_V1_RULE,
    evaluate_bdc_population_v1_safe,
    evaluate_coupon_gap_v1_safe,
    evaluate_credit_support_v1_safe,
    evaluate_refinancing_exposure_v1_safe,
)

SCHEMA_VERSION = "1.0.0"

SCOPED_PILOT_DEAL_IDS: tuple[str, ...] = (
    "deal-2026-08-10-crwv-ddtl-55-2600m",
    "deal-2026-12-14-crwv-ddtl-45-4347m",
    "deal-2026-09-22-crwv-converts-4200m",
    "deal-2026-11-04-wulf-anthropic-google-backstop",
    "deal-2026-10-23-wulf-revolver-upsize-400m",
    "deal-2026-11-30-corz-bridge-ddtl",
)

SCOPED_BDC_COHORTS: tuple[str, ...] = (
    "DDTL_VV_550",
    "DDTL_V_450",
    "CCAC_IV",
)

# Directed relationship type matrix enforced in code (§3)
ALLOWED_RELATIONS: dict[str, tuple[frozenset[str], frozenset[str]]] = {
    "member_of": (frozenset({"entity"}), frozenset({"group"})),
    "owns_interest_in": (frozenset({"entity"}), frozenset({"entity"})),
    "borrower_under": (frozenset({"entity"}), frozenset({"instrument"})),
    "issuer_under": (frozenset({"entity"}), frozenset({"instrument"})),
    "tenant_under": (frozenset({"entity"}), frozenset({"instrument"})),
    "landlord_under": (frozenset({"entity"}), frozenset({"instrument"})),
    "agent_under": (frozenset({"entity"}), frozenset({"instrument"})),
    "owes": (frozenset({"entity"}), frozenset({"obligation"})),
    "beneficiary_of": (frozenset({"entity"}), frozenset({"obligation"})),
    "may_enforce": (frozenset({"entity"}), frozenset({"obligation"})),
    "receives_payment_under": (frozenset({"entity"}), frozenset({"obligation"})),
    "guarantees": (frozenset({"entity"}), frozenset({"obligation"})),
    "provides_conditional_support_for": (frozenset({"entity"}), frozenset({"obligation"})),
    "pledges_collateral_for": (frozenset({"entity"}), frozenset({"obligation"})),
    "holds_position_in": (frozenset({"entity"}), frozenset({"instrument"})),
    "amends": (frozenset({"instrument"}), frozenset({"instrument"})),
    "refinances": (frozenset({"instrument"}), frozenset({"instrument"})),
}

SUPPORT_PREDICATES: frozenset[str] = frozenset(
    {"guarantees", "provides_conditional_support_for", "pledges_collateral_for"}
)

EVIDENCE_STATUSES: frozenset[str] = frozenset(
    {"documented", "explicitly_absent_within_scope", "undisclosed", "conflicting", "unreviewed"}
)
OPERATIVE_STATUSES: frozenset[str] = frozenset(
    {"pending_conditions", "in_force", "expired", "terminated", "unknown", "not_applicable"}
)
AMOUNT_STATUSES: frozenset[str] = frozenset(
    {"known", "unknown", "formula_missing_inputs", "not_applicable"}
)
REVIEW_STATUSES: frozenset[str] = frozenset(
    {"proposed", "accepted", "rejected", "superseded"}
)
RESOLUTION_STATUSES: frozenset[str] = frozenset(
    {"confirmed", "candidate", "conflict", "unresolved", "rejected"}
)
INSTRUMENT_KINDS: frozenset[str] = frozenset(
    {"facility", "tranche", "notes", "lease", "support_agreement", "security_agreement"}
)
DOCUMENT_TYPES: frozenset[str] = frozenset(
    {"executed_agreement", "filed_form", "summary", "amendment", "schedule_of_investments", "indenture"}
)

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
SEC_EDGAR_URL_RE = re.compile(
    r"^https://www\.sec\.gov/Archives/edgar/data/(\d+)/(\d{18})/([^/?#]+)$",
    re.IGNORECASE,
)

# Crosswalk from Phase 2.5 credit_support_v1 evidenceStatus values
PHASE25_EVIDENCE_CROSSWALK: dict[str, str] = {
    "documented_present": "documented",
    "explicit_absence_within_scope": "explicitly_absent_within_scope",
    "undisclosed": "undisclosed",
    "conflicting": "conflicting",
    "unreviewed": "unreviewed",
    "documented": "documented",
    "explicitly_absent_within_scope": "explicitly_absent_within_scope",
}


class EntityRelationshipError(ValueError):
    """Raised when schema, integrity, citation, or reconciliation validation fails."""

    def __init__(self, message: str, *, code: str = "validation_error", record_id: str | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.record_id = record_id


def is_valid_iso_date(val: Any) -> bool:
    if not isinstance(val, str) or not ISO_DATE_RE.match(val):
        return False
    try:
        date.fromisoformat(val)
        return True
    except ValueError:
        return False


def is_finite_number(val: Any) -> bool:
    return not isinstance(val, bool) and isinstance(val, (int, float)) and math.isfinite(float(val))


def canonical_json_bytes(obj: Any) -> bytes:
    """Serialize deterministically with stable key ordering and trailing LF."""
    return (json.dumps(obj, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode("utf-8")


def content_sha256(obj: Any) -> str:
    return hashlib.sha256(canonical_json_bytes(obj)).hexdigest()


def normalize_cik(raw: Any) -> str:
    digits = re.sub(r"\D+", "", str(raw or ""))
    return digits.zfill(10) if digits else ""


def normalize_accession_nodash(raw: Any) -> str:
    return re.sub(r"[^0-9]+", "", str(raw or ""))


def normalize_spv_label(raw: str) -> str:
    """Normalize case/punctuation/spacing while preserving Roman numerals, hyphens, and suffixes."""
    s = str(raw or "").strip().lower()
    s = re.sub(r"[,.\u2013\u2014]+", " ", s)
    s = re.sub(r"\s*-\s*", "-", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def make_position_key(period: str, doc_id: str, position_id: str) -> str:
    """Namespace BDC positions by dataset, reporting period, filing docId, and source ID."""
    return f"bdc:{period}:{doc_id}:{position_id}"


def _entity_id_by_name(registry: dict[str, Any]) -> dict[str, str]:
    out: dict[str, str] = {}
    for ent in registry.get("entities") or []:
        eid = ent["entityId"]
        out[ent["legalName"].strip().lower()] = eid
        for nm in ent.get("documentaryNames") or []:
            out[str(nm).strip().lower()] = eid
    return out


def _map_evidence_type_to_doc_type(ev_type: str, label: str = "") -> tuple[str, str]:
    low_lbl = label.lower()
    if ev_type == "signed_instrument":
        if "indenture" in low_lbl:
            return "indenture", "executed"
        if "amendment" in low_lbl:
            return "amendment", "executed"
        return "executed_agreement", "executed"
    if ev_type == "filed_form":
        return "filed_form", "filed_form_unexecuted"
    return "summary", "filed_summary"


def derive_default_production_dates(
    deals_doc: dict[str, Any],
    bdc_doc: dict[str, Any],
    comps_doc: dict[str, Any],
    evidence_doc: dict[str, Any],
) -> tuple[str, str]:
    """Derive deterministic production (asOf, knownBy) from source-dataset horizon — never wall clock."""
    candidates: list[str] = []
    for dt_val in (
        deals_doc.get("lastUpdated"),
        bdc_doc.get("updatedAt"),
        comps_doc.get("updatedAt"),
        evidence_doc.get("reviewedThrough"),
    ):
        if is_valid_iso_date(dt_val):
            candidates.append(str(dt_val))
    for d in deals_doc.get("deals") or []:
        if isinstance(d, dict) and d.get("id") in SCOPED_PILOT_DEAL_IDS:
            for k in ("reviewedThrough", "latestFilingDate", "date"):
                if is_valid_iso_date(d.get(k)):
                    candidates.append(str(d[k]))
            cs = d.get("creditSupport") or {}
            if is_valid_iso_date(cs.get("reviewedThrough")):
                candidates.append(str(cs["reviewedThrough"]))
    if not candidates:
        raise EntityRelationshipError("Cannot derive production asOf/knownBy: no valid source dates found.")
    horizon = max(candidates)
    return horizon, horizon


# ============================================================================
# Adapters: Authoritative Phase 2.5 Datasets -> Normalized Collections
# ============================================================================

def _adapt_coreweave(
    deals_by_id: dict[str, dict[str, Any]],
    evidence_doc: dict[str, Any],
    sources: list[dict[str, Any]],
    instruments: list[dict[str, Any]],
    obligations: list[dict[str, Any]],
    assertions: list[dict[str, Any]],
    observations: list[dict[str, Any]],
    issues: list[dict[str, Any]],
) -> None:
    """Adapt curated CoreWeave records and verify amounts strictly reconcile to credit_deals.json."""
    expected_commitments = {
        "deal-2026-08-10-crwv-ddtl-55-2600m": ("obs-crwv-ddtl55-commitment", "ins-crwv-ddtl-55"),
        "deal-2026-12-14-crwv-ddtl-45-4347m": ("obs-crwv-ddtl45-commitment", "ins-crwv-ddtl-45"),
        "deal-2026-09-22-crwv-converts-4200m": ("obs-crwv-converts-principal", "ins-crwv-converts-2033"),
    }
    obs_by_id = {o["observationId"]: o for o in (evidence_doc.get("observations") or [])}
    for deal_id, (obs_id, _ins_id) in expected_commitments.items():
        deal = deals_by_id.get(deal_id)
        if not deal:
            raise EntityRelationshipError(
                f"Missing required pilot CoreWeave deal '{deal_id}' in credit_deals.json.",
                code="missing_source_deal",
                record_id=deal_id,
            )
        obs = obs_by_id.get(obs_id)
        if not obs:
            raise EntityRelationshipError(
                f"Missing expected observation '{obs_id}' in relationship_evidence.json.",
                code="missing_observation",
                record_id=obs_id,
            )
        if Decimal(str(deal["amountUsdM"])) != Decimal(str(obs["value"])):
            raise EntityRelationshipError(
                f"CoreWeave deal '{deal_id}' amountUsdM ({deal['amountUsdM']}) disagrees with "
                f"observation '{obs_id}' ({obs['value']}).",
                code="reconciliation_mismatch",
                record_id=obs_id,
            )

    sources.extend(copy.deepcopy(evidence_doc.get("sources") or []))
    instruments.extend(copy.deepcopy(evidence_doc.get("instruments") or []))
    obligations.extend(copy.deepcopy(evidence_doc.get("obligations") or []))
    assertions.extend(copy.deepcopy(evidence_doc.get("assertions") or []))
    observations.extend(copy.deepcopy(evidence_doc.get("observations") or []))
    issues.extend(copy.deepcopy(evidence_doc.get("issues") or []))


def _adapt_wulf_hawesville(
    deal: dict[str, Any],
    sources: list[dict[str, Any]],
    instruments: list[dict[str, Any]],
    obligations: list[dict[str, Any]],
    assertions: list[dict[str, Any]],
    observations: list[dict[str, Any]],
    issues: list[dict[str, Any]],
    *,
    recorded_on: str,
) -> None:
    """Adapt WULF Hawesville lease support directly from authoritative credit_deals.json."""
    cs = deal.get("creditSupport")
    if not isinstance(cs, dict):
        raise EntityRelationshipError("WULF Hawesville deal missing creditSupport object.", record_id=deal.get("id"))

    deal_id = deal["id"]
    cs_ins_id = str(deal.get("facilityId") or "cs-wulf-hawesville-google-lease-support")
    reviewed_through = str(cs.get("reviewedThrough") or deal.get("reviewedThrough") or recorded_on)

    # Emit sources from creditSupport.linkedEvidence
    ev_src_ids: list[str] = []
    nov4_src_ids: list[str] = []
    dec28_src_ids: list[str] = []
    for idx, ev in enumerate(cs.get("linkedEvidence") or [], 1):
        sid = f"src-wulf-hawesville-{idx:02d}"
        doc_type, exec_status = _map_evidence_type_to_doc_type(str(ev.get("evidenceType") or ""), str(ev.get("label") or ""))
        url = str(ev.get("sourceUrl") or "")
        doc_name = url.rsplit("/", 1)[-1] if "/" in url else sid
        avail = str(ev.get("filedDate") or deal.get("date") or "")
        src_obj = {
            "sourceId": sid,
            "url": url,
            "accessionNumber": str(ev.get("accessionNumber") or ""),
            "documentId": doc_name,
            "cik": normalize_cik(ev.get("cik") or deal.get("cik")),
            "exhibit": str(ev.get("label") or "SEC Filing"),
            "locator": str(ev.get("clauseRef") or ""),
            "availableOn": avail,
            "documentType": doc_type,
            "executionStatus": exec_status,
            "sourceDataset": "credit_deals",
            "sourceRecordId": deal_id,
            "excerpt": f"{ev.get('label', '')}: {ev.get('clauseRef', '')}",
        }
        sources.append(src_obj)
        ev_src_ids.append(sid)
        if avail <= "2026-11-04":
            nov4_src_ids.append(sid)
        if avail >= "2026-12-28":
            dec28_src_ids.append(sid)

    if not nov4_src_ids:
        nov4_src_ids = ev_src_ids[:1]

    # Instruments: umbrella CSA crosswalk + 3 individual Justified Leases + opposite-direction Landlord Guaranty + separate Raylan Finance Notes
    instruments.append(
        {
            "instrumentId": cs_ins_id,
            "kind": "support_agreement",
            "label": "Justified Data Campus Google Credit Support Agreements (CB-1, CB-2, CB-3)",
            "dealIds": [deal_id],
            "legacyIds": [cs_ins_id],
            "modelProfileIds": [],
            "parentInstrumentId": None,
            "governingSourceRefs": list(nov4_src_ids),
        }
    )

    instruments.append(
        {
            "instrumentId": "ins-wulf-hawesville-landlord-guar",
            "kind": "support_agreement",
            "label": "TeraWulf Inc. Recital C Landlord Guaranty (Opposite-Direction Support to Anthropic)",
            "dealIds": [deal_id],
            "legacyIds": [],
            "modelProfileIds": [],
            "parentInstrumentId": cs_ins_id,
            "governingSourceRefs": list(nov4_src_ids),
        }
    )

    if dec28_src_ids:
        instruments.append(
            {
                "instrumentId": "ins-wulf-raylan-finance-notes-5250m",
                "kind": "notes",
                "label": "Raylan Finance LLC $5.25B 10.250% Senior Secured Notes (Distinct Issuer; No Google Notes Guarantee)",
                "dealIds": [deal_id],
                "legacyIds": [],
                "modelProfileIds": [],
                "parentInstrumentId": None,
                "governingSourceRefs": list(dec28_src_ids),
            }
        )
        obligations.append(
            {
                "obligationId": "obl-wulf-raylan-finance-notes-principal",
                "instrumentId": "ins-wulf-raylan-finance-notes-5250m",
                "kind": "principal_and_interest",
                "label": "Raylan Finance LLC $5.25B 10.250% Senior Secured Notes Payment Obligations",
                "scope": "Senior secured notes issued solely by Raylan Finance LLC on 2026-12-28. Contractual use of Hawesville CSA termination proceeds does not establish a Google guarantee of the notes or a direct claim by every noteholder against Google.",
                "underlyingObligationIds": [],
                "legacyClaimKeys": [],
                "sourceRefs": list(dec28_src_ids),
            }
        )
        assertions.append(
            {
                "assertionId": "asr-wulf-raylan-finance-notes-issuer",
                "revisionId": "asr-wulf-raylan-finance-notes-issuer-r1",
                "supersedesRevisionId": null_val(),
                "subject": {"type": "entity", "id": "ent-raylan-finance-llc"},
                "predicate": "issuer_under",
                "object": {"type": "instrument", "id": "ins-wulf-raylan-finance-notes-5250m"},
                "capacity": "notes_issuer",
                "governingInstrumentId": "ins-wulf-raylan-finance-notes-5250m",
                "scope": {
                    "covered": "$5.25B 10.250% Senior Secured Notes closed 2026-12-28; issuer is Raylan Finance LLC (distinct from Raylan Data LLC landlord).",
                    "conditions": "Per Dec 28, 2026 Form 8-K & Ex. 4.1 Indenture",
                    "limitStatus": "not_applicable",
                    "release": "Payment in Full",
                },
                "sourceRefs": list(dec28_src_ids),
                "effectiveFrom": "2026-12-28",
                "effectiveTo": None,
                "availableOn": "2026-12-28",
                "recordedOn": recorded_on,
                "reviewedThrough": reviewed_through,
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": "proposed",
                "rationale": "Dec 28, 2026 8-K & Ex. 4.1 Indenture identify Raylan Finance LLC as notes issuer separate from Raylan Data LLC landlord.",
                "limitations": [
                    "Contractual routing of CSA termination proceeds does not establish a Google guarantee of the $5.25B notes, a termination fee amount, or a direct claim by every noteholder against Google."
                ],
            }
        )
        observations.append(
            {
                "observationId": "obs-wulf-raylan-finance-notes-principal",
                "revisionId": "obs-wulf-raylan-finance-notes-principal-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "instrument", "id": "ins-wulf-raylan-finance-notes-5250m"},
                "measure": "issued_principal",
                "value": 5250.0,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known",
                "amountReason": None,
                "rawSourcePlaceholder": None,
                "balanceKey": "ins-wulf-raylan-finance-notes-5250m|issued_principal|USD|at_closing",
                "observedOn": "2026-12-28",
                "availableOn": "2026-12-28",
                "recordedOn": recorded_on,
                "basis": "at_closing",
                "sourceRefs": list(dec28_src_ids),
                "limitations": ["Distinct financing vehicle from Raylan Data LLC landlord; no Google notes guarantee documented."],
            }
        )

    # Opposite-direction Landlord Guaranty by TeraWulf Inc.
    obligations.append(
        {
            "obligationId": "obl-wulf-hawesville-landlord-guar",
            "instrumentId": "ins-wulf-hawesville-landlord-guar",
            "kind": "landlord_performance_guarantee",
            "label": "TeraWulf Inc. Recital C Landlord Guaranty in Favor of Anthropic, PBC",
            "scope": "Opposite-direction support: TeraWulf Inc. guarantees Raylan Data LLC's landlord obligations to Anthropic, PBC (signs CSA solely for §13(e)); strictly distinct from Google LLC's conditional backstop of Anthropic's tenant rent.",
            "underlyingObligationIds": [],
            "legacyClaimKeys": [],
            "sourceRefs": list(nov4_src_ids),
        }
    )
    assertions.append(
        {
            "assertionId": "asr-wulf-hawesville-terawulf-landlord-guar",
            "revisionId": "asr-wulf-hawesville-terawulf-landlord-guar-r1",
            "supersedesRevisionId": None,
            "subject": {"type": "entity", "id": "ent-terawulf-inc"},
            "predicate": "guarantees",
            "object": {"type": "obligation", "id": "obl-wulf-hawesville-landlord-guar"},
            "capacity": "landlord_guarantor_opposite_direction",
            "governingInstrumentId": "ins-wulf-hawesville-landlord-guar",
            "scope": {
                "covered": "Recital C Landlord Guaranty of Raylan Data LLC landlord obligations to Anthropic, PBC; TeraWulf signs CSA solely for §13(e).",
                "conditions": "Omitted Schedule B-3 (Landlord Guaranty) not filed as SEC exhibit.",
                "limitStatus": "undisclosed",
                "hardCapUsdM": None,
                "release": "Undisclosed (Schedule B-3 omitted)",
            },
            "sourceRefs": list(nov4_src_ids),
            "effectiveFrom": "2026-11-04",
            "effectiveTo": None,
            "availableOn": "2026-11-04",
            "recordedOn": recorded_on,
            "reviewedThrough": reviewed_through,
            "evidenceStatus": "documented",
            "operativeStatus": "in_force",
            "reviewStatus": "proposed",
            "rationale": "CSA Recital C and §13(e) distinguish TeraWulf's opposite-direction landlord guaranty to Tenant from Google's conditional tenant-rent backstop.",
            "limitations": ["Schedule B-3 (Landlord Guaranty) omitted from Nov 4, 2026 Ex. 10.1 filing."],
        }
    )

    # Per-lease instruments, rent obligations, and preserved CB-1/CB-2/CB-3 support obligations
    for lease in cs.get("leases") or []:
        code = str(lease["leaseCode"])  # CB-1, CB-2, CB-3
        slug = code.lower().replace("-", "")  # cb1, cb2, cb3
        lease_ins_id = f"ins-wulf-hawesville-lease-{slug}"
        rent_obl_id = f"obl-wulf-hawesville-{slug}-rent"
        support_obl_id = str(lease["obligationId"])  # hawesville-cb1-lease-support etc.
        op_status = str(lease.get("operativeStatus") or "pending_conditions")
        first_hall = bool(lease.get("firstHallDelivered"))
        final_hall = bool(lease.get("finalHallCommenced"))
        csa_eff_date = lease.get("csaEffectiveDate")
        ev_status = PHASE25_EVIDENCE_CROSSWALK.get(str(lease.get("evidenceStatus") or "documented"), "documented")

        instruments.append(
            {
                "instrumentId": lease_ins_id,
                "kind": "lease",
                "label": f"Justified Lease {code} (Hawesville, KY — Anthropic, PBC / Raylan Data LLC)",
                "dealIds": [deal_id],
                "legacyIds": [],
                "modelProfileIds": [],
                "parentInstrumentId": None,
                "governingSourceRefs": list(nov4_src_ids),
            }
        )
        obligations.append(
            {
                "obligationId": rent_obl_id,
                "instrumentId": lease_ins_id,
                "kind": "rent",
                "label": f"Anthropic, PBC Lease Rent Obligation ({code})",
                "scope": f"20-year HPC data-center lease rent for building {code}; rent commences hall-by-hall upon delivery of each data hall (independent of CSA effectiveness).",
                "underlyingObligationIds": [],
                "legacyClaimKeys": [],
                "sourceRefs": list(nov4_src_ids),
            }
        )
        obligations.append(
            {
                "obligationId": support_obl_id,
                "instrumentId": cs_ins_id,
                "kind": "conditional_assumption_or_termination_fee",
                "label": f"Google LLC Conditional Credit Support ({code} Justified Lease)",
                "scope": (
                    f"Conditional Google LLC backstop for {code} under CSA §4(a)–(h): effective ONLY upon final data-hall "
                    f"commencement under {code}; upon post-effective payment default or insolvency, Google may elect (i) rent cure + "
                    f"lease assumption (§4(f)), (ii) declining Termination Fee (§4(d)–(e), mutually exclusive with assumption; Schedule C-1 omitted), "
                    f"or (iii) temporary deferral with ongoing rent (§4(h))."
                ),
                "underlyingObligationIds": [rent_obl_id],
                "legacyClaimKeys": [f"Anthropic_PBC|{deal_id}|{support_obl_id}|{reviewed_through}"],
                "sourceRefs": list(nov4_src_ids),
            }
        )

        # Tenant, Landlord, Owes Rent, Beneficiary, and Google Conditional Support assertions
        rent_op = "in_force" if (first_hall or final_hall) else "pending_conditions"
        assertions.extend(
            [
                {
                    "assertionId": f"asr-wulf-hawesville-{slug}-tenant",
                    "revisionId": f"asr-wulf-hawesville-{slug}-tenant-r1",
                    "supersedesRevisionId": None,
                    "subject": {"type": "entity", "id": "ent-anthropic-pbc"},
                    "predicate": "tenant_under",
                    "object": {"type": "instrument", "id": lease_ins_id},
                    "capacity": "tenant",
                    "governingInstrumentId": lease_ins_id,
                    "scope": {
                        "covered": f"Tenant under Justified Lease {code}",
                        "conditions": "Rent commences upon delivery of each data hall under this lease",
                        "limitStatus": "not_applicable",
                        "release": "Lease expiration or termination",
                    },
                    "sourceRefs": list(nov4_src_ids),
                    "effectiveFrom": "2026-07-01",
                    "effectiveTo": lease.get("leaseTerminatedOn"),
                    "availableOn": "2026-11-04",
                    "recordedOn": recorded_on,
                    "reviewedThrough": reviewed_through,
                    "evidenceStatus": ev_status,
                    "operativeStatus": "terminated" if lease.get("leaseTerminatedOn") else "in_force",
                    "reviewStatus": "proposed",
                    "rationale": f"Nov 4, 2026 8-K Item 1.01 discloses Anthropic, PBC as Tenant under {code} Justified Lease.",
                    "limitations": ["Schedule B-1 (Lease) omitted from Nov 4, 2026 SEC filing."],
                },
                {
                    "assertionId": f"asr-wulf-hawesville-{slug}-landlord",
                    "revisionId": f"asr-wulf-hawesville-{slug}-landlord-r1",
                    "supersedesRevisionId": None,
                    "subject": {"type": "entity", "id": "ent-raylan-data-llc"},
                    "predicate": "landlord_under",
                    "object": {"type": "instrument", "id": lease_ins_id},
                    "capacity": "landlord",
                    "governingInstrumentId": lease_ins_id,
                    "scope": {
                        "covered": f"Landlord under Justified Lease {code} (distinct from Raylan Finance LLC notes issuer)",
                        "conditions": "Phased data-hall delivery schedule",
                        "limitStatus": "not_applicable",
                        "release": "Lease expiration or termination",
                    },
                    "sourceRefs": list(nov4_src_ids),
                    "effectiveFrom": "2026-07-01",
                    "effectiveTo": lease.get("leaseTerminatedOn"),
                    "availableOn": "2026-11-04",
                    "recordedOn": recorded_on,
                    "reviewedThrough": reviewed_through,
                    "evidenceStatus": ev_status,
                    "operativeStatus": "terminated" if lease.get("leaseTerminatedOn") else "in_force",
                    "reviewStatus": "proposed",
                    "rationale": f"Nov 4, 2026 8-K Item 1.01 names Raylan Data LLC as Landlord under {code} Justified Lease.",
                    "limitations": [],
                },
                {
                    "assertionId": f"asr-wulf-hawesville-{slug}-owes-rent",
                    "revisionId": f"asr-wulf-hawesville-{slug}-owes-rent-r1",
                    "supersedesRevisionId": None,
                    "subject": {"type": "entity", "id": "ent-anthropic-pbc"},
                    "predicate": "owes",
                    "object": {"type": "obligation", "id": rent_obl_id},
                    "capacity": "tenant_rent_obligor",
                    "governingInstrumentId": lease_ins_id,
                    "scope": {
                        "covered": f"Scheduled rent under {code} (hall-by-hall commencement; can precede Google CSA effectiveness)",
                        "conditions": "Commences upon delivery of each data hall under this lease",
                        "limitStatus": "undisclosed",
                        "release": "Lease expiration or termination",
                    },
                    "sourceRefs": list(nov4_src_ids),
                    "effectiveFrom": "2026-11-04",
                    "effectiveTo": lease.get("leaseTerminatedOn"),
                    "availableOn": "2026-11-04",
                    "recordedOn": recorded_on,
                    "reviewedThrough": reviewed_through,
                    "evidenceStatus": ev_status,
                    "operativeStatus": rent_op,
                    "reviewStatus": "proposed",
                    "rationale": f"Rent under {code} begins upon first hall delivery and is distinct from final-hall Google CSA effectiveness.",
                    "limitations": ["Building-level rent dollar schedule is omitted from SEC filings."],
                },
                {
                    "assertionId": f"asr-wulf-hawesville-{slug}-beneficiary",
                    "revisionId": f"asr-wulf-hawesville-{slug}-beneficiary-r1",
                    "supersedesRevisionId": None,
                    "subject": {"type": "entity", "id": "ent-raylan-data-llc"},
                    "predicate": "beneficiary_of",
                    "object": {"type": "obligation", "id": support_obl_id},
                    "capacity": "landlord_csa_beneficiary",
                    "governingInstrumentId": cs_ins_id,
                    "scope": {
                        "covered": f"Beneficiary of conditional Google LLC CSA for {code} (Assumption Rent under §4(f) & Deferral Rent under §4(h); Termination Fee routed to Designated Termination Fee Account under §4(d)-(e))",
                        "conditions": f"Final data-hall commencement under {code} required before §4 becomes operative",
                        "limitStatus": "formula_missing_inputs",
                        "release": "Anthropic/affiliate IG rating maintenance >= 3 months or lease expiration",
                    },
                    "sourceRefs": list(nov4_src_ids),
                    "effectiveFrom": "2026-11-04",
                    "effectiveTo": None,
                    "availableOn": "2026-11-04",
                    "recordedOn": recorded_on,
                    "reviewedThrough": reviewed_through,
                    "evidenceStatus": ev_status,
                    "operativeStatus": op_status,
                    "reviewStatus": "proposed",
                    "rationale": f"Nov 4, 2026 8-K & Ex. 10.1 name Raylan Data LLC as Landlord beneficiary under the {code} CSA.",
                    "limitations": ["Beneficiary status under CSA does not grant every Raylan Finance noteholder a direct claim against Google."],
                },
                {
                    "assertionId": f"asr-wulf-hawesville-{slug}-google-support",
                    "revisionId": f"asr-wulf-hawesville-{slug}-google-support-r1",
                    "supersedesRevisionId": None,
                    "subject": {"type": "entity", "id": "ent-google-llc"},
                    "predicate": "provides_conditional_support_for",
                    "object": {"type": "obligation", "id": support_obl_id},
                    "capacity": "credit_support_provider",
                    "governingInstrumentId": cs_ins_id,
                    "scope": {
                        "covered": f"Conditional tenant-lease backstop strictly scoped to Justified Lease {code} (mutually exclusive Assumption vs. Termination Fee options, plus Deferral option under §4(a)–(h)). Does NOT apply to TeraWulf's corporate revolver or guarantee Raylan Finance notes.",
                        "conditions": f"Becomes effective ONLY on final data-hall commencement date under {code} (firstHallDelivered={first_hall}, finalHallCommenced={final_hall}, csaEffectiveDate={csa_eff_date}). Effectiveness alone creates no payment due; payment requires default/insolvency trigger and notice.",
                        "limitStatus": "formula_missing_inputs",
                        "hardCapUsdM": None,
                        "release": "Terminates if Anthropic (or guarantor affiliate) achieves and maintains investment-grade credit ratings for >= 3 months, or upon lease expiration/termination.",
                    },
                    "sourceRefs": list(nov4_src_ids),
                    "effectiveFrom": str(csa_eff_date or "2026-11-04"),
                    "effectiveTo": None,
                    "availableOn": "2026-11-04",
                    "recordedOn": recorded_on,
                    "reviewedThrough": reviewed_through,
                    "evidenceStatus": ev_status,
                    "operativeStatus": op_status,
                    "reviewStatus": "proposed",
                    "rationale": f"Nov 4, 2026 8-K Items 1.01/8.01 and Ex. 10.1 Form of CSA establish conditional Google support strictly per building ({code}); CB-1, CB-2, and CB-3 activate independently.",
                    "limitations": [
                        "Ex. 10.1 is an unexecuted form with $[ ] / [ ]% / [investment grade] blanks and Schedules A–E omitted.",
                        "Effectiveness alone creates no payment due; trigger, election, and payment are strictly separate states.",
                    ],
                },
            ]
        )

    # Observations: inapplicable debt principal (preserving raw 0 placeholder!) + formula_missing_inputs termination fee
    observations.extend(
        [
            {
                "observationId": "obs-wulf-hawesville-debt-principal",
                "revisionId": "obs-wulf-hawesville-debt-principal-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "instrument", "id": cs_ins_id},
                "measure": "debt_principal",
                "value": None,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "not_applicable",
                "amountReason": "Lease credit support agreement is not a debt facility; raw credit_deals amountUsdM=0 is a non-debt placeholder.",
                "rawSourcePlaceholder": deal.get("amountUsdM"),
                "balanceKey": f"{cs_ins_id}|debt_principal|USD|not_applicable",
                "observedOn": "2026-11-04",
                "availableOn": "2026-11-04",
                "recordedOn": recorded_on,
                "basis": "lease_credit_support_non_debt",
                "sourceRefs": list(nov4_src_ids),
                "limitations": ["Never treat rawSourcePlaceholder=0 as $0 debt principal."],
            },
            {
                "observationId": "obs-wulf-hawesville-termination-fee",
                "revisionId": "obs-wulf-hawesville-termination-fee-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "instrument", "id": cs_ins_id},
                "measure": "termination_fee",
                "value": None,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "formula_missing_inputs",
                "amountReason": "Schedule C-1 (Termination Fee Schedule) is omitted and Ex. 10.1 $[ ] max Project Debt cap and [ ]% Final S&U cap are left blank.",
                "rawSourcePlaceholder": None,
                "balanceKey": f"{cs_ins_id}|termination_fee|USD|contract_schedule",
                "observedOn": "2026-11-04",
                "availableOn": "2026-11-04",
                "recordedOn": recorded_on,
                "basis": "contract_schedule_omitted",
                "sourceRefs": list(nov4_src_ids),
                "limitations": ["Cannot quantify termination fee without omitted Schedule C-1 and blanked cap percentages."],
            },
        ]
    )

    # Issues from missingInstruments + unresolvedQuestions
    for idx, mi in enumerate(cs.get("missingInstruments") or [], 1):
        avail_dt = "2026-12-28" if ("dec 28" in str(mi).lower() or "financial support" in str(mi).lower()) else "2026-11-04"
        srefs = list(dec28_src_ids) if (avail_dt == "2026-12-28" and dec28_src_ids) else list(nov4_src_ids)
        issues.append(
            {
                "issueId": f"iss-wulf-hawesville-missing-{idx:02d}",
                "affectedType": "instrument",
                "affectedId": cs_ins_id,
                "scope": "missing_contract_schedule",
                "reasonCode": "omitted_schedule_or_unfiled_agreement",
                "description": str(mi),
                "evidenceRequired": "Executed schedules / unfiled agreement text via SEC exhibit.",
                "disposition": "open",
                "availableOn": avail_dt,
                "supersedingDecisionId": None,
                "sourceRefs": srefs,
            }
        )
    for idx, uq in enumerate(cs.get("unresolvedQuestions") or [], 1):
        avail_dt = "2026-12-28" if ("dec 28" in str(uq).lower() or "financial support" in str(uq).lower()) else "2026-11-04"
        srefs = list(dec28_src_ids) if (avail_dt == "2026-12-28" and dec28_src_ids) else list(nov4_src_ids)
        issues.append(
            {
                "issueId": f"iss-wulf-hawesville-question-{idx:02d}",
                "affectedType": "instrument",
                "affectedId": cs_ins_id,
                "scope": "contract_ambiguity",
                "reasonCode": "unresolved_contract_term",
                "description": str(uq),
                "evidenceRequired": "Executed per-building CSAs, omitted schedules, or Dec 28 Google Financial Support Agreements.",
                "disposition": "open",
                "availableOn": avail_dt,
                "supersedingDecisionId": None,
                "sourceRefs": srefs,
            }
        )


def _adapt_wulf_revolver(
    deal: dict[str, Any],
    comps_doc: dict[str, Any],
    ent_by_name: dict[str, str],
    sources: list[dict[str, Any]],
    instruments: list[dict[str, Any]],
    obligations: list[dict[str, Any]],
    assertions: list[dict[str, Any]],
    observations: list[dict[str, Any]],
    issues: list[dict[str, Any]],
    *,
    recorded_on: str,
) -> None:
    """Adapt TeraWulf $400M corporate revolver strictly isolated from Hawesville Google lease support."""
    cs = deal.get("creditSupport")
    if not isinstance(cs, dict):
        raise EntityRelationshipError("WULF revolver deal missing creditSupport object.", record_id=deal.get("id"))

    deal_id = deal["id"]
    fac_id = str(deal.get("facilityId") or "fac-wulf-2026-revolver-400m")
    reviewed_through = str(cs.get("reviewedThrough") or deal.get("reviewedThrough") or recorded_on)

    oct23_src_ids: list[str] = []
    nov6_am1_src_ids: list[str] = []
    nov6_10q_src_ids: list[str] = []
    for idx, ev in enumerate(cs.get("linkedEvidence") or [], 1):
        sid = f"src-wulf-revolver-{idx:02d}"
        doc_type, exec_status = _map_evidence_type_to_doc_type(str(ev.get("evidenceType") or ""), str(ev.get("label") or ""))
        url = str(ev.get("sourceUrl") or "")
        doc_name = url.rsplit("/", 1)[-1] if "/" in url else sid
        avail = str(ev.get("filedDate") or deal.get("date") or "")
        sources.append(
            {
                "sourceId": sid,
                "url": url,
                "accessionNumber": str(ev.get("accessionNumber") or ""),
                "documentId": doc_name,
                "cik": normalize_cik(ev.get("cik") or deal.get("cik")),
                "exhibit": str(ev.get("label") or "SEC Filing"),
                "locator": str(ev.get("clauseRef") or ""),
                "availableOn": avail,
                "documentType": doc_type,
                "executionStatus": exec_status,
                "sourceDataset": "credit_deals",
                "sourceRecordId": deal_id,
                "excerpt": f"{ev.get('label', '')}: {ev.get('clauseRef', '')}",
            }
        )
        lbl_low = str(ev.get("label") or "").lower()
        if avail <= "2026-10-23":
            oct23_src_ids.append(sid)
        elif "10-q" in lbl_low or "utilization" in lbl_low:
            nov6_10q_src_ids.append(sid)
        else:
            nov6_am1_src_ids.append(sid)

    if not nov6_am1_src_ids:
        nov6_am1_src_ids = list(oct23_src_ids)
    if not nov6_10q_src_ids:
        nov6_10q_src_ids = list(nov6_am1_src_ids)

    instruments.append(
        {
            "instrumentId": fac_id,
            "kind": "facility",
            "label": "TeraWulf Inc. Amended Senior Secured Revolving Credit Facility ($400M)",
            "dealIds": [deal_id],
            "legacyIds": [fac_id],
            "modelProfileIds": [],
            "parentInstrumentId": None,
            "governingSourceRefs": list(oct23_src_ids),
        }
    )

    obligations.extend(
        [
            {
                "obligationId": "obl-wulf-revolver-debt-service",
                "instrumentId": fac_id,
                "kind": "principal_and_lc_reimbursement",
                "label": "TeraWulf Inc. Revolving Credit Facility Loans & L/C Reimbursement Obligations",
                "scope": "$400M amended revolving commitment (replaces prior $250M May 7, 2026 facility; $150M accordion uncommitted); zero third-party Google lease support.",
                "underlyingObligationIds": [],
                "legacyClaimKeys": [],
                "sourceRefs": list(oct23_src_ids),
            },
            {
                "obligationId": "wulf-revolver-sub-guarantees",
                "instrumentId": fac_id,
                "kind": "subsidiary_payment_guarantee",
                "label": "TeraWulf Revolver Subsidiary Payment Guarantees (14 Named Guarantors)",
                "scope": "Joint & several payment guarantees by 14 named TeraWulf subsidiaries affirmed under Amendment No. 1 §4(c)(ii) & Amended Credit Agreement §9.17(b). No hard dollar cap; no Google LLC support.",
                "underlyingObligationIds": ["obl-wulf-revolver-debt-service"],
                "legacyClaimKeys": [f"TeraWulf_Inc|{deal_id}|wulf-revolver-sub-guarantees|{reviewed_through}"],
                "sourceRefs": list(nov6_am1_src_ids),
            },
            {
                "obligationId": "wulf-revolver-specified-collateral-release",
                "instrumentId": fac_id,
                "kind": "contingent_collateral_release",
                "label": "Contingent §4(a) Specified Subsidiary Collateral & Equity Pledge Release",
                "scope": "Contingent release of Specified Subsidiary collateral & equity pledge upon Amendment No. 1 Reorganization (TeraWulf Stable formation) and L/C Support Credit Agreements or Agent waiver; conditions not evidenced through 2026-12-30.",
                "underlyingObligationIds": ["obl-wulf-revolver-debt-service"],
                "legacyClaimKeys": [],
                "sourceRefs": list(nov6_am1_src_ids),
            },
        ]
    )

    assertions.extend(
        [
            {
                "assertionId": "asr-wulf-revolver-borrower",
                "revisionId": "asr-wulf-revolver-borrower-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "entity", "id": "ent-terawulf-inc"},
                "predicate": "borrower_under",
                "object": {"type": "instrument", "id": fac_id},
                "capacity": "corporate_borrower",
                "governingInstrumentId": fac_id,
                "scope": {
                    "covered": "Corporate borrower under May 7, 2026 Revolving Credit Agreement as amended Oct 23, 2026 ($400M commitment)",
                    "conditions": "No third-party Google LLC lease support applies to this facility.",
                    "limitStatus": "not_applicable",
                    "release": "Payment in Full & commitment termination",
                },
                "sourceRefs": list(oct23_src_ids),
                "effectiveFrom": "2026-05-07",
                "effectiveTo": None,
                "availableOn": "2026-10-23",
                "recordedOn": recorded_on,
                "reviewedThrough": reviewed_through,
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": "proposed",
                "rationale": "Oct 23, 2026 Form 8-K Item 1.01 and Nov 6, 2026 Ex. 10.1 identify TeraWulf Inc. as corporate Borrower.",
                "limitations": ["Google LLC Hawesville lease backstop does not apply to TeraWulf's corporate revolver."],
            },
            {
                "assertionId": "asr-wulf-revolver-owes",
                "revisionId": "asr-wulf-revolver-owes-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "entity", "id": "ent-terawulf-inc"},
                "predicate": "owes",
                "object": {"type": "obligation", "id": "obl-wulf-revolver-debt-service"},
                "capacity": "corporate_borrower",
                "governingInstrumentId": fac_id,
                "scope": {
                    "covered": "Revolving loans, L/C reimbursements, SOFR+175 bps margin, and 50 bps unused fee",
                    "conditions": "Per Amended Credit Agreement",
                    "limitStatus": "not_applicable",
                    "release": "Payment in Full",
                },
                "sourceRefs": list(oct23_src_ids),
                "effectiveFrom": "2026-05-07",
                "effectiveTo": None,
                "availableOn": "2026-10-23",
                "recordedOn": recorded_on,
                "reviewedThrough": reviewed_through,
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": "proposed",
                "rationale": "TeraWulf Inc. directly owes all revolver principal, L/C reimbursement, and fee obligations.",
                "limitations": [],
            },
            {
                "assertionId": "asr-wulf-revolver-agent",
                "revisionId": "asr-wulf-revolver-agent-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "entity", "id": "ent-morgan-stanley-senior-funding"},
                "predicate": "agent_under",
                "object": {"type": "instrument", "id": fac_id},
                "capacity": "administrative_and_collateral_agent",
                "governingInstrumentId": fac_id,
                "scope": {
                    "covered": "Administrative Agent and Collateral Agent for Revolving Credit Lenders & Issuing Banks",
                    "conditions": "Representative agency capacity",
                    "limitStatus": "not_applicable",
                    "release": "Resignation/removal per Amended Credit Agreement",
                },
                "sourceRefs": list(oct23_src_ids),
                "effectiveFrom": "2026-05-07",
                "effectiveTo": None,
                "availableOn": "2026-10-23",
                "recordedOn": recorded_on,
                "reviewedThrough": reviewed_through,
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": "proposed",
                "rationale": "Oct 23, 2026 8-K names Morgan Stanley Senior Funding, Inc. as Administrative & Collateral Agent.",
                "limitations": ["Representative agent capacity does not establish economic risk."],
            },
        ]
    )

    # 14 Named Subsidiary Guarantors adapted directly from creditSupport.parties.guarantors
    for gname in (cs.get("parties") or {}).get("guarantors") or []:
        gid = ent_by_name.get(str(gname).strip().lower())
        if not gid:
            raise EntityRelationshipError(
                f"WULF revolver guarantor '{gname}' missing from entity_registry.json.",
                code="unregistered_entity",
                record_id=deal_id,
            )
        slug = gid.replace("ent-", "")
        assertions.append(
            {
                "assertionId": f"asr-wulf-revolver-guar-{slug}",
                "revisionId": f"asr-wulf-revolver-guar-{slug}-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "entity", "id": gid},
                "predicate": "guarantees",
                "object": {"type": "obligation", "id": "wulf-revolver-sub-guarantees"},
                "capacity": "subsidiary_guarantor_joint_and_several",
                "governingInstrumentId": fac_id,
                "scope": {
                    "covered": "All Secured Obligations under Amended Revolving Credit Agreement (joint & several)",
                    "conditions": "Affirmed under Amendment No. 1 §4(c)(ii); subject to contingent release mechanics under Amended §9.17(b)",
                    "limitStatus": "documented_no_hard_cap",
                    "hardCapUsdM": None,
                    "release": "Payment in Full or release as Designated Project Entity Guarantor under Amended §9.17(b)",
                },
                "sourceRefs": list(nov6_am1_src_ids),
                "effectiveFrom": "2026-10-23",
                "effectiveTo": None,
                "availableOn": "2026-11-06",
                "recordedOn": recorded_on,
                "reviewedThrough": reviewed_through,
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": "proposed",
                "rationale": f"{gname} executed Amendment No. 1 subsidiary guarantor signature page affirming joint & several guarantee.",
                "limitations": ["No hard dollar cap; guarantees do not add incremental facility commitment or principal."],
            }
        )

    # Observations: Superseded $250M -> $400M commitment, separate $150M accordion, dated Q3 2026 $0 cash & $74.2M L/Cs
    amt = cs.get("amount") or {}
    prior_m = float(amt.get("priorSupersededCommitmentUsdM", 250.0))
    curr_m = float(amt.get("commitmentUsdM", 400.0))
    acc_m = float(amt.get("uncommittedAccordionUsdM", 150.0))
    q3_cash = float(amt.get("drawnCashUsdM", 0.0))
    q3_lcs = float(amt.get("issuedLcsUsdM", 74.2))
    util_date = str(amt.get("utilizationAsOfDate") or "2026-09-30")

    # Cross-check Q3 utilization against dc_loans_comps.json if present
    wulf_comp = next((i for i in (comps_doc.get("issuers") or []) if i.get("ticker") == "WULF"), None)
    if wulf_comp:
        if abs(float(wulf_comp.get("q3CashDrawnM", 0.0)) - q3_cash) > 0.001 or abs(float(wulf_comp.get("q3LcsM", 0.0)) - q3_lcs) > 0.001:
            raise EntityRelationshipError(
                "WULF Q3 revolver utilization mismatch between credit_deals.json and dc_loans_comps.json.",
                code="cross_feed_mismatch",
                record_id=fac_id,
            )

    observations.extend(
        [
            {
                "observationId": "obs-wulf-revolver-commitment",
                "revisionId": "obs-wulf-revolver-commitment-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "instrument", "id": fac_id},
                "measure": "commitment",
                "value": prior_m,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known",
                "amountReason": None,
                "rawSourcePlaceholder": None,
                "balanceKey": f"{fac_id}|commitment|USD|active_facility",
                "observedOn": "2026-05-07",
                "availableOn": "2026-10-23",
                "recordedOn": recorded_on,
                "basis": "prior_pre_amendment_commitment",
                "sourceRefs": list(oct23_src_ids),
                "limitations": ["Superseded on 2026-10-23 by Amendment No. 1 ($400M); never add $250M + $400M."],
            },
            {
                "observationId": "obs-wulf-revolver-commitment",
                "revisionId": "obs-wulf-revolver-commitment-r2",
                "supersedesRevisionId": "obs-wulf-revolver-commitment-r1",
                "subject": {"type": "instrument", "id": fac_id},
                "measure": "commitment",
                "value": curr_m,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known",
                "amountReason": None,
                "rawSourcePlaceholder": None,
                "balanceKey": f"{fac_id}|commitment|USD|active_facility",
                "observedOn": "2026-10-23",
                "availableOn": "2026-10-23",
                "recordedOn": recorded_on,
                "basis": "amended_commitment_replaces_prior",
                "sourceRefs": list(oct23_src_ids),
                "limitations": ["Replaces prior $250M commitment; excludes uncommitted $150M accordion."],
            },
            {
                "observationId": "obs-wulf-revolver-accordion",
                "revisionId": "obs-wulf-revolver-accordion-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "instrument", "id": fac_id},
                "measure": "uncommitted_accordion",
                "value": acc_m,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known",
                "amountReason": None,
                "rawSourcePlaceholder": None,
                "balanceKey": f"{fac_id}|uncommitted_accordion|USD|amended_facility",
                "observedOn": "2026-10-23",
                "availableOn": "2026-10-23",
                "recordedOn": recorded_on,
                "basis": "uncommitted_incremental_option",
                "sourceRefs": list(oct23_src_ids),
                "limitations": ["Uncommitted accordion subject to lender availability; never sum into $400M committed revolver."],
            },
            {
                "observationId": "obs-wulf-revolver-cash-drawn",
                "revisionId": "obs-wulf-revolver-cash-drawn-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "instrument", "id": fac_id},
                "measure": "drawn_cash",
                "value": q3_cash,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known",
                "amountReason": None,
                "rawSourcePlaceholder": None,
                "balanceKey": f"{fac_id}|drawn_cash|USD|reported",
                "observedOn": util_date,
                "availableOn": "2026-11-06",
                "recordedOn": recorded_on,
                "basis": "q3_10q_reported_zero",
                "sourceRefs": list(nov6_10q_src_ids),
                "limitations": ["Observed as of 2026-09-30 per Q3 10-Q; do not represent as updated post-Oct 23 amendment utilization."],
            },
            {
                "observationId": "obs-wulf-revolver-lcs-issued",
                "revisionId": "obs-wulf-revolver-lcs-issued-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "instrument", "id": fac_id},
                "measure": "issued_letters_of_credit",
                "value": q3_lcs,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known",
                "amountReason": None,
                "rawSourcePlaceholder": None,
                "balanceKey": f"{fac_id}|issued_letters_of_credit|USD|reported",
                "observedOn": util_date,
                "availableOn": "2026-11-06",
                "recordedOn": recorded_on,
                "basis": "q3_10q_reported",
                "sourceRefs": list(nov6_10q_src_ids),
                "limitations": ["Observed as of 2026-09-30 per Q3 10-Q (separate from $286.7M cash-collateralized KY Power L/Cs); not updated at Oct 23 amendment."],
            },
        ]
    )

    for idx, mi in enumerate(cs.get("missingInstruments") or [], 1):
        issues.append(
            {
                "issueId": f"iss-wulf-revolver-missing-{idx:02d}",
                "affectedType": "instrument",
                "affectedId": fac_id,
                "scope": "utilization_or_condition_evidence",
                "reasonCode": "missing_subsequent_disclosure",
                "description": str(mi),
                "evidenceRequired": "Subsequent SEC filing disclosing post-amendment utilization or reorganization/waiver.",
                "disposition": "open",
                "availableOn": "2026-11-06",
                "supersedingDecisionId": None,
                "sourceRefs": list(nov6_10q_src_ids),
            }
        )
    for idx, uq in enumerate(cs.get("unresolvedQuestions") or [], 1):
        issues.append(
            {
                "issueId": f"iss-wulf-revolver-question-{idx:02d}",
                "affectedType": "instrument",
                "affectedId": fac_id,
                "scope": "guarantor_or_collateral_status",
                "reasonCode": "unresolved_subsequent_event",
                "description": str(uq),
                "evidenceRequired": "Subsequent Form 8-K/10-K disclosure.",
                "disposition": "open",
                "availableOn": "2026-11-06",
                "supersedingDecisionId": None,
                "sourceRefs": list(nov6_am1_src_ids),
            }
        )


def _adapt_corz_bridge(
    deal: dict[str, Any],
    comps_doc: dict[str, Any],
    ent_by_name: dict[str, str],
    sources: list[dict[str, Any]],
    instruments: list[dict[str, Any]],
    obligations: list[dict[str, Any]],
    assertions: list[dict[str, Any]],
    observations: list[dict[str, Any]],
    issues: list[dict[str, Any]],
    *,
    recorded_on: str,
) -> None:
    """Adapt Core Scientific Nov 2026 $1.125B Bridge with 2 co-borrowers, 9 guarantors, and bitemporal draw ledger."""
    cs = deal.get("creditSupport")
    if not isinstance(cs, dict):
        raise EntityRelationshipError("CORZ bridge deal missing creditSupport object.", record_id=deal.get("id"))

    deal_id = deal["id"]
    fac_id = str(deal.get("facilityId") or "fac-corz-2026-nov-bridge-1125m")
    reviewed_through = str(cs.get("reviewedThrough") or deal.get("reviewedThrough") or recorded_on)

    # Reconcile drawEvents with dc_loans_comps.json -> bridges2026
    bridge_comp = next((b for b in (comps_doc.get("bridges2026") or []) if b.get("facilityId") == fac_id), None)
    if bridge_comp is not None:
        if Decimal(str(bridge_comp.get("commitmentM"))) != Decimal(str(deal.get("amountUsdM"))):
            raise EntityRelationshipError(
                f"CORZ bridge commitment mismatch between credit_deals ({deal.get('amountUsdM')}) and bridges2026 ({bridge_comp.get('commitmentM')}).",
                code="cross_feed_mismatch",
                record_id=fac_id,
            )

    nov30_src_ids: list[str] = []
    dec21_src_ids: list[str] = []
    src_by_acc: dict[str, str] = {}
    for idx, ev in enumerate(cs.get("linkedEvidence") or [], 1):
        sid = f"src-corz-bridge-{idx:02d}"
        doc_type, exec_status = _map_evidence_type_to_doc_type(str(ev.get("evidenceType") or ""), str(ev.get("label") or ""))
        url = str(ev.get("sourceUrl") or "")
        doc_name = url.rsplit("/", 1)[-1] if "/" in url else sid
        avail = str(ev.get("filedDate") or deal.get("date") or "")
        acc = str(ev.get("accessionNumber") or "")
        sources.append(
            {
                "sourceId": sid,
                "url": url,
                "accessionNumber": acc,
                "documentId": doc_name,
                "cik": normalize_cik(ev.get("cik") or deal.get("cik")),
                "exhibit": str(ev.get("label") or "SEC Filing"),
                "locator": str(ev.get("clauseRef") or ""),
                "availableOn": avail,
                "documentType": doc_type,
                "executionStatus": exec_status,
                "sourceDataset": "credit_deals",
                "sourceRecordId": deal_id,
                "excerpt": f"{ev.get('label', '')}: {ev.get('clauseRef', '')}",
            }
        )
        if acc not in src_by_acc:
            src_by_acc[acc] = sid
        if avail <= "2026-11-30":
            nov30_src_ids.append(sid)
        else:
            dec21_src_ids.append(sid)

    instruments.append(
        {
            "instrumentId": fac_id,
            "kind": "facility",
            "label": "Core Scientific Nov 2026 364-Day Step-Up Delayed-Draw Bridge ($1.125B)",
            "dealIds": [deal_id],
            "legacyIds": [fac_id],
            "modelProfileIds": [],
            "parentInstrumentId": None,
            "governingSourceRefs": list(nov30_src_ids),
        }
    )

    obligations.extend(
        [
            {
                "obligationId": "obl-corz-bridge-debt-service",
                "instrumentId": fac_id,
                "kind": "principal_and_debt_service",
                "label": "Core Scientific Nov 2026 Bridge Principal, Step-Up Interest & Fees",
                "scope": "One $1.125B 364-day delayed-draw bridge facility due Nov 22, 2027 (SOFR + 350 bps stepping to 475 bps) co-borrowed by Finance II & Finance III; one principal balance regardless of obligor count.",
                "underlyingObligationIds": [],
                "legacyClaimKeys": [],
                "sourceRefs": list(nov30_src_ids),
            },
            {
                "obligationId": "corz-bridge-parent-sub-guarantee",
                "instrumentId": fac_id,
                "kind": "parent_and_subsidiary_guarantee",
                "label": "Irrevocable Unconditional Parent & Subsidiary Payment Guarantee (9 Guarantors)",
                "scope": "Joint & several payment guarantee of all Loan Obligations (principal, interest, fees, expenses) by Core Scientific, Inc. and 8 named subsidiary guarantors; NO hard dollar cap (solely Exhibit J §3(h) fraudulent-conveyance savings clause).",
                "underlyingObligationIds": ["obl-corz-bridge-debt-service"],
                "legacyClaimKeys": [f"Core_Scientific_Finance_II_III|{deal_id}|corz-bridge-parent-sub-guarantee|{reviewed_through}"],
                "sourceRefs": list(nov30_src_ids),
            },
        ]
    )

    # Co-Borrowers (2 distinct entities, ONE shared facility/obligation)
    co_borrowers = (cs.get("parties") or {}).get("coBorrowers") or []
    for cb_idx, cb_name in enumerate(co_borrowers):
        cb_id = ent_by_name.get(str(cb_name).strip().lower())
        if not cb_id:
            raise EntityRelationshipError(f"CORZ co-borrower '{cb_name}' missing from entity_registry.json.", record_id=deal_id)
        slug = cb_id.replace("ent-", "")
        cap = "co_borrower_and_borrower_representative" if cb_idx == 0 else "co_borrower"
        assertions.extend(
            [
                {
                    "assertionId": f"asr-corz-bridge-borrower-{slug}",
                    "revisionId": f"asr-corz-bridge-borrower-{slug}-r1",
                    "supersedesRevisionId": None,
                    "subject": {"type": "entity", "id": cb_id},
                    "predicate": "borrower_under",
                    "object": {"type": "instrument", "id": fac_id},
                    "capacity": cap,
                    "governingInstrumentId": fac_id,
                    "scope": {
                        "covered": "Co-borrower under Nov 23, 2026 Delayed-Draw Bridge Credit Agreement ($1.125B aggregate facility)",
                        "conditions": "Jointly and severally liable with co-borrower for one single facility balance",
                        "limitStatus": "not_applicable",
                        "release": "Payment in Full",
                    },
                    "sourceRefs": list(nov30_src_ids),
                    "effectiveFrom": "2026-11-23",
                    "effectiveTo": None,
                    "availableOn": "2026-11-30",
                    "recordedOn": recorded_on,
                    "reviewedThrough": reviewed_through,
                    "evidenceStatus": "documented",
                    "operativeStatus": "in_force",
                    "reviewStatus": "proposed",
                    "rationale": f"Nov 30, 2026 8-K Item 1.01 and Ex. 10.1 name {cb_name} as {cap.replace('_', ' ')}.",
                    "limitations": ["Co-borrowers share one facility principal balance; never sum principal across borrowers."],
                },
                {
                    "assertionId": f"asr-corz-bridge-owes-{slug}",
                    "revisionId": f"asr-corz-bridge-owes-{slug}-r1",
                    "supersedesRevisionId": None,
                    "subject": {"type": "entity", "id": cb_id},
                    "predicate": "owes",
                    "object": {"type": "obligation", "id": "obl-corz-bridge-debt-service"},
                    "capacity": cap,
                    "governingInstrumentId": fac_id,
                    "scope": {
                        "covered": "Shared facility debt-service obligations (one single economic principal balance)",
                        "conditions": "Per Credit Agreement",
                        "limitStatus": "not_applicable",
                        "release": "Payment in Full",
                    },
                    "sourceRefs": list(nov30_src_ids),
                    "effectiveFrom": "2026-11-23",
                    "effectiveTo": None,
                    "availableOn": "2026-11-30",
                    "recordedOn": recorded_on,
                    "reviewedThrough": reviewed_through,
                    "evidenceStatus": "documented",
                    "operativeStatus": "in_force",
                    "reviewStatus": "proposed",
                    "rationale": f"{cb_name} owes the shared bridge facility obligations as co-borrower.",
                    "limitations": ["One facility carries one principal balance."],
                },
            ]
        )

    # 9 Guarantors (Parent + 8 Named Subsidiaries)
    for g_idx, gname in enumerate((cs.get("parties") or {}).get("guarantors") or []):
        gid = ent_by_name.get(str(gname).strip().lower())
        if not gid:
            raise EntityRelationshipError(f"CORZ guarantor '{gname}' missing from entity_registry.json.", record_id=deal_id)
        slug = gid.replace("ent-", "")
        cap = "parent_guarantor_joint_and_several" if g_idx == 0 else "subsidiary_guarantor_joint_and_several"
        assertions.append(
            {
                "assertionId": f"asr-corz-bridge-guar-{slug}",
                "revisionId": f"asr-corz-bridge-guar-{slug}-r1",
                "supersedesRevisionId": None,
                "subject": {"type": "entity", "id": gid},
                "predicate": "guarantees",
                "object": {"type": "obligation", "id": "corz-bridge-parent-sub-guarantee"},
                "capacity": cap,
                "governingInstrumentId": fac_id,
                "scope": {
                    "covered": "All Obligations / Loan Obligations (principal, interest, fees, expenses) under Credit Agreement §9.18 & Exhibit J §3(a); may exceed principal.",
                    "conditions": "Irrevocable, unconditional payment guarantee; joint & several across all 9 guarantors.",
                    "limitStatus": "documented_no_hard_cap",
                    "hardCapUsdM": None,
                    "savingsClause": "Exhibit J §3(h) statutory fraudulent-conveyance savings limitation; facility commitment never supplies a guarantee cap.",
                    "release": "Payment in Full or release per Credit Agreement §9.18 / Exhibit J §7(c).",
                },
                "sourceRefs": list(nov30_src_ids),
                "effectiveFrom": "2026-11-23",
                "effectiveTo": None,
                "availableOn": "2026-11-30",
                "recordedOn": recorded_on,
                "reviewedThrough": reviewed_through,
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": "proposed",
                "rationale": f"Nov 30, 2026 8-K Item 1.01 confirms guarantee execution; Ex. 10.1 §9.18 & Exhibit J name {gname}.",
                "limitations": [
                    "Guarantees do not create incremental borrower principal.",
                    "Exhibit J is a filed form with blank signature blocks; execution is confirmed by Nov 30, 2026 Form 8-K Item 1.01.",
                ],
            }
        )

    # Agent
    assertions.append(
        {
            "assertionId": "asr-corz-bridge-agent",
            "revisionId": "asr-corz-bridge-agent-r1",
            "supersedesRevisionId": None,
            "subject": {"type": "entity", "id": "ent-morgan-stanley-senior-funding"},
            "predicate": "agent_under",
            "object": {"type": "instrument", "id": fac_id},
            "capacity": "administrative_and_collateral_agent",
            "governingInstrumentId": fac_id,
            "scope": {
                "covered": "Administrative Agent and Collateral Agent for Secured Parties",
                "conditions": "Representative agency capacity",
                "limitStatus": "not_applicable",
                "release": "Per Credit Agreement",
            },
            "sourceRefs": list(nov30_src_ids),
            "effectiveFrom": "2026-11-23",
            "effectiveTo": None,
            "availableOn": "2026-11-30",
            "recordedOn": recorded_on,
            "reviewedThrough": reviewed_through,
            "evidenceStatus": "documented",
            "operativeStatus": "in_force",
            "reviewStatus": "proposed",
            "rationale": "Nov 30, 2026 8-K Item 1.01 names Morgan Stanley Senior Funding, Inc. as Administrative & Collateral Agent.",
            "limitations": ["Representative agent capacity only."],
        }
    )

    # Observations: Commitment + Bitemporal Draw Ledger (r1: $925M on 2026-11-23 avail 2026-11-30; r2: $1,125M on 2026-12-18 avail 2026-12-21)
    observations.append(
        {
            "observationId": "obs-corz-bridge-commitment",
            "revisionId": "obs-corz-bridge-commitment-r1",
            "supersedesRevisionId": None,
            "subject": {"type": "instrument", "id": fac_id},
            "measure": "commitment",
            "value": float(deal["amountUsdM"]),
            "unit": "million",
            "currency": "USD",
            "amountStatus": "known",
            "amountReason": None,
            "rawSourcePlaceholder": None,
            "balanceKey": f"{fac_id}|commitment|USD|at_signing",
            "observedOn": "2026-11-23",
            "availableOn": "2026-11-30",
            "recordedOn": recorded_on,
            "basis": "at_signing",
            "sourceRefs": list(nov30_src_ids),
            "limitations": ["Commitment ($1,125M) cannot supply a guarantee cap."],
        }
    )

    draw_events = sorted(
        (deal.get("drawEvents") or []),
        key=lambda e: (str(e.get("date") or ""), str(e.get("filedDate") or ""), str(e.get("accessionNumber") or "")),
    )
    cumulative = Decimal("0")
    prev_rev_id: str | None = None
    for idx, dev in enumerate(draw_events, 1):
        amt_d = Decimal(str(dev["amountM"]))
        kind = str(dev.get("kind") or "draw").lower()
        if kind == "repayment":
            cumulative -= amt_d
        else:
            cumulative += amt_d
        ev_date = str(dev["date"])
        filed_date = str(dev["filedDate"])
        acc = str(dev.get("accessionNumber") or "")
        sid = src_by_acc.get(acc)
        if not sid:
            sid = f"src-corz-bridge-draw-{idx:02d}"
            url = str(dev.get("sourceUrl") or "")
            sources.append(
                {
                    "sourceId": sid,
                    "url": url,
                    "accessionNumber": acc,
                    "documentId": url.rsplit("/", 1)[-1] if "/" in url else sid,
                    "cik": normalize_cik(deal.get("cik")),
                    "exhibit": "Form 8-K",
                    "locator": str(dev.get("section") or "Item 2.03"),
                    "availableOn": filed_date,
                    "documentType": "summary",
                    "executionStatus": "filed_summary",
                    "sourceDataset": "credit_deals",
                    "sourceRecordId": deal_id,
                    "excerpt": str(dev.get("excerpt") or f"{kind} of ${amt_d}M on {ev_date}"),
                }
            )
            src_by_acc[acc] = sid
        rev_id = f"obs-corz-bridge-drawn-r{idx}"
        srefs = [sid] if prev_rev_id is None else sorted(set([src_by_acc.get(draw_events[0].get("accessionNumber", ""), sid), sid]))
        observations.append(
            {
                "observationId": "obs-corz-bridge-drawn-principal",
                "revisionId": rev_id,
                "supersedesRevisionId": prev_rev_id,
                "subject": {"type": "instrument", "id": fac_id},
                "measure": "drawn_principal",
                "value": float(cumulative),
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known",
                "amountReason": None,
                "rawSourcePlaceholder": None,
                "balanceKey": f"{fac_id}|drawn_principal|USD|reported",
                "observedOn": ev_date,
                "availableOn": filed_date,
                "recordedOn": recorded_on,
                "basis": "initial_closing_draw" if idx == 1 else "cumulative_drawn_after_advance",
                "sourceRefs": srefs,
                "limitations": [
                    f"Single facility principal balance across both co-borrowers and 9 guarantors as of {ev_date} (publicly disclosed {filed_date})."
                ],
            }
        )
        prev_rev_id = rev_id

    for idx, mi in enumerate(cs.get("missingInstruments") or [], 1):
        issues.append(
            {
                "issueId": f"iss-corz-bridge-missing-{idx:02d}",
                "affectedType": "instrument",
                "affectedId": fac_id,
                "scope": "execution_evidence",
                "reasonCode": "filed_form_blank_signature_blocks",
                "description": str(mi),
                "evidenceRequired": "Executed standalone Guarantee Agreement signature pages.",
                "disposition": "open",
                "availableOn": "2026-11-30",
                "supersedingDecisionId": None,
                "sourceRefs": list(nov30_src_ids),
            }
        )
    for idx, uq in enumerate(cs.get("unresolvedQuestions") or [], 1):
        issues.append(
            {
                "issueId": f"iss-corz-bridge-question-{idx:02d}",
                "affectedType": "instrument",
                "affectedId": fac_id,
                "scope": "guarantor_roster_updates",
                "reasonCode": "potential_subsequent_joinders",
                "description": str(uq),
                "evidenceRequired": "Subsequent SEC filing or Exhibit J §12 joinder supplement.",
                "disposition": "open",
                "availableOn": "2026-11-30",
                "supersedingDecisionId": None,
                "sourceRefs": list(nov30_src_ids),
            }
        )


def _adapt_bdc_positions(
    bdc_doc: dict[str, Any],
    registry: dict[str, Any],
    evidence_doc: dict[str, Any],
    sources: list[dict[str, Any]],
    assertions: list[dict[str, Any]],
    observations: list[dict[str, Any]],
    mappings: list[dict[str, Any]],
    issues: list[dict[str, Any]],
    *,
    recorded_on: str,
) -> dict[str, Any]:
    """Adapt the 22 scoped CoreWeave BDC observations & row-level facility attribution decisions."""
    period_default = str(bdc_doc.get("asOf") or "")
    funds_by_doc = {str(f["docId"]): f for f in (bdc_doc.get("funds") or []) if isinstance(f, dict) and f.get("docId")}
    filing_dates: dict[str, str] = dict(evidence_doc.get("bdcFilingDates") or {})
    decisions: dict[str, dict[str, Any]] = dict(evidence_doc.get("bdcPositionDecisions") or {})
    fund_entity_xwalk: dict[str, str] = dict(registry.get("bdcFundEntityCrosswalk") or {})

    seen_doc_sources: set[str] = set()
    scoped_rows = [
        p for p in (bdc_doc.get("positions") or [])
        if isinstance(p, dict) and p.get("tranche") in SCOPED_BDC_COHORTS
    ]
    scoped_rows.sort(key=lambda r: (str(r.get("period") or period_default), str(r.get("docId") or ""), str(r.get("id") or "")))

    cohort_counts: dict[str, dict[str, int]] = {
        c: {"observed": 0, "confirmed": 0, "unresolved": 0, "conflict": 0, "excludedFromMarks": 0}
        for c in SCOPED_BDC_COHORTS
    }

    for row in scoped_rows:
        pos_id = str(row["id"])
        doc_id = str(row.get("docId") or "")
        fund = str(row.get("fund") or "")
        cohort = str(row.get("tranche") or "")
        fund_rec = funds_by_doc.get(doc_id)
        if not fund_rec:
            raise EntityRelationshipError(
                f"BDC position '{pos_id}' references unknown docId '{doc_id}'.",
                code="missing_bdc_filing",
                record_id=pos_id,
            )
        row_period = str(row.get("period") or fund_rec.get("latestPeriodEnd") or period_default)
        pos_key = make_position_key(row_period, doc_id, pos_id)
        avail_on = str(filing_dates.get(doc_id) or bdc_doc.get("updatedAt") or recorded_on)

        # Register fund 10-Q source once per docId
        src_id = f"src-bdc-{doc_id}"
        if src_id not in seen_doc_sources:
            seen_doc_sources.add(src_id)
            url = str(fund_rec.get("sourceUrl") or row.get("sourceUrl") or "")
            raw_acc = str(fund_rec.get("latestAccession") or "")
            acc_nd = normalize_accession_nodash(raw_acc)
            acc_fmt = f"{acc_nd[:10]}-{acc_nd[10:12]}-{acc_nd[12:]}" if len(acc_nd) == 18 else raw_acc
            sources.append(
                {
                    "sourceId": src_id,
                    "url": url,
                    "accessionNumber": acc_fmt,
                    "documentId": url.rsplit("/", 1)[-1] if "/" in url else doc_id,
                    "cik": normalize_cik(fund_rec.get("cik") or row.get("cik")),
                    "exhibit": f"Form {fund_rec.get('latestForm', '10-Q')} ({row_period})",
                    "locator": "Consolidated Schedule of Investments & Unfunded Commitments Note",
                    "availableOn": avail_on,
                    "documentType": "schedule_of_investments",
                    "executionStatus": "filed_periodic_report",
                    "sourceDataset": "bdc_private_credit",
                    "sourceRecordId": doc_id,
                    "excerpt": f"{fund_rec.get('label', fund)} Form {fund_rec.get('latestForm', '10-Q')} for period ended {row_period}.",
                }
            )

        holder_ent_id = fund_entity_xwalk.get(fund)
        if not holder_ent_id:
            raise EntityRelationshipError(
                f"BDC fund '{fund}' (position '{pos_id}') missing from bdcFundEntityCrosswalk.",
                code="unregistered_entity",
                record_id=pos_id,
            )

        raw_spv = str(row.get("spv") or "")
        norm_spv = normalize_spv_label(raw_spv)
        par_basis = str(row.get("parBasis") or "funded_par")
        funded_par = row.get("fundedParM")
        fv_m = row.get("fvM")
        mark_pct = row.get("fvPctFundedPar")
        vehicle = str(row.get("vehicle") or "direct_bdc")
        jv_pct = float(row.get("jvOwnershipPct", 100))
        holding_basis = "look_through_unconsolidated_jv" if vehicle == "unconsolidated_jv" else "direct"
        mark_eligible = (
            par_basis != "total_commitment_unfunded_undisclosed"
            and is_finite_number(funded_par)
            and float(funded_par) > 0
        )

        # Look up curated decision strictly by namespaced positionKey (period + docId + posId -> T18!)
        dec = copy.deepcopy(decisions.get(pos_key))
        if dec is None:
            # Unexpected new row or next-quarter reuse of bdc-pos-XX -> NEVER inherits prior resolution!
            dec = {
                "resolution": "unresolved",
                "targetType": None,
                "targetId": None,
                "candidateIds": [],
                "reviewStatus": "proposed",
                "rawScheduleExcerpt": f"{raw_spv} | spread {row.get('spreadBps')} bps | mat {row.get('maturity')}",
                "reason": f"No reviewed facility attribution decision exists for namespaced position '{pos_key}'; held under review without inheriting prior periods.",
            }
            issues.append(
                {
                    "issueId": f"iss-unreviewed-{pos_key.replace(':', '-')}",
                    "affectedType": "mapping",
                    "affectedId": f"map-{pos_key}",
                    "scope": "bdc_facility_attribution",
                    "reasonCode": "unreviewed_position_or_new_period",
                    "description": f"Position '{pos_key}' ({fund}, '{raw_spv}') lacks a period-specific reviewed mapping decision.",
                    "evidenceRequired": "Analyst review against raw SEC Form 10-Q Schedule of Investments.",
                    "disposition": "open",
                    "availableOn": avail_on,
                    "supersedingDecisionId": None,
                    "sourceRefs": [src_id],
                }
            )
        else:
            # Guard T02 & T21: mechanical documentary-name and cohort consistency check!
            res_state = str(dec.get("resolution") or "unresolved")
            tgt_id = dec.get("targetId")
            if res_state == "confirmed" and tgt_id == "ins-crwv-ddtl-55":
                # Must actually preserve "ddtl v-v" in the raw reported SPV string (never auto-merge V or IV-V!)
                if "ddtl v-v" not in norm_spv or str(row.get("maturity") or "")[:7] != "2031-09":
                    dec["resolution"] = "unresolved"
                    dec["targetType"] = None
                    dec["targetId"] = None
                    dec["reason"] = (
                        f"Reopened: raw reported SPV '{raw_spv}' (maturity {row.get('maturity')}) does not match "
                        "required 'DDTL V-V' legal entity suffix and Sep 2031 maturity for ins-crwv-ddtl-55."
                    )
                    issues.append(
                        {
                            "issueId": f"iss-reopened-{pos_key.replace(':', '-')}",
                            "affectedType": "mapping",
                            "affectedId": f"map-{pos_key}",
                            "scope": "bdc_facility_attribution",
                            "reasonCode": "spv_variant_reopened_guard",
                            "description": dec["reason"],
                            "evidenceRequired": "Raw 10-Q schedule verification and unique loan identifier.",
                            "disposition": "open",
                            "availableOn": avail_on,
                            "supersedingDecisionId": None,
                            "sourceRefs": [src_id],
                        }
                    )
            if res_state == "confirmed" and cohort == "DDTL_V_450" and tgt_id == "ins-crwv-ddtl-45":
                raise EntityRelationshipError(
                    f"Forbidden join (T21): Sep 2026 DDTL_V_450 position '{pos_key}' cannot be confirmed onto Dec 2026 ins-crwv-ddtl-45 without separate refinancing evidence.",
                    code="forbidden_naming_trap_join",
                    record_id=pos_key,
                )

        res_final = str(dec["resolution"])
        tgt_type = dec.get("targetType") if res_final == "confirmed" else None
        tgt_id = dec.get("targetId") if res_final == "confirmed" else None
        mapping_id = f"map-{pos_key}"

        cohort_counts[cohort]["observed"] += 1
        if not mark_eligible:
            cohort_counts[cohort]["excludedFromMarks"] += 1
        if res_final == "confirmed":
            cohort_counts[cohort]["confirmed"] += 1
        elif res_final == "conflict":
            cohort_counts[cohort]["conflict"] += 1
        else:
            cohort_counts[cohort]["unresolved"] += 1

        mappings.append(
            {
                "mappingId": mapping_id,
                "dataset": "bdc_private_credit",
                "sourceKey": pos_id,
                "positionKey": pos_key,
                "period": row_period,
                "vintage": avail_on,
                "cohort": cohort,
                "comparisonEligible": mark_eligible,
                "comparisonExclusionReason": (
                    "undisclosed_funded_par: reports commitment and fair value without loan-level funded/unfunded split."
                    if not mark_eligible
                    else None
                ),
                "holderEntityId": holder_ent_id,
                "holderFund": fund,
                "holderVehicle": vehicle,
                "holdingBasis": holding_basis,
                "jvOwnershipPct": jv_pct,
                "rawLabel": raw_spv,
                "reportedSpreadBps": row.get("spreadBps"),
                "reportedMaturity": row.get("maturity"),
                "targetType": tgt_type,
                "targetId": tgt_id,
                "candidateIds": list(dec.get("candidateIds") or []),
                "candidatesRedacted": False,
                "resolution": res_final,
                "reviewStatus": str(dec.get("reviewStatus") or "proposed"),
                "reason": str(dec.get("reason") or ""),
                "rawScheduleExcerpt": str(dec.get("rawScheduleExcerpt") or ""),
                "sourceRefs": [src_id],
                "availableOn": avail_on,
                "decisionHistory": [
                    {
                        "decidedOn": recorded_on,
                        "resolution": res_final,
                        "reviewStatus": str(dec.get("reviewStatus") or "proposed"),
                        "basis": "primary_10q_soi_review",
                    }
                ],
            }
        )

        # Position mark & funded par observations (always preserved for the position, independent of facility resolution!)
        pos_meta = {
            "positionKey": pos_key,
            "sourcePositionId": pos_id,
            "holderEntityId": holder_ent_id,
            "fund": fund,
            "cohort": cohort,
            "reportedSpv": raw_spv,
            "vehicle": vehicle,
            "holdingBasis": holding_basis,
            "jvOwnershipPct": jv_pct,
            "period": row_period,
            "comparisonEligible": mark_eligible,
            "parBasis": par_basis,
            "facilityResolution": res_final,
            "linkedInstrumentId": tgt_id,
        }

        obs_subject = {"type": "instrument", "id": tgt_id} if (res_final == "confirmed" and tgt_id) else {"type": "entity", "id": holder_ent_id}
        observations.append(
            {
                "observationId": f"obs-bdc-fv-{pos_key.replace(':', '-')}",
                "revisionId": f"obs-bdc-fv-{pos_key.replace(':', '-')}-r1",
                "supersedesRevisionId": None,
                "subject": obs_subject,
                "measure": "bdc_holding_fair_value",
                "value": float(fv_m) if is_finite_number(fv_m) else None,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known" if is_finite_number(fv_m) else "unknown",
                "amountReason": None if is_finite_number(fv_m) else "Fair value missing",
                "rawSourcePlaceholder": None,
                "balanceKey": f"{pos_key}|bdc_holding_fair_value|USD|gross_reported",
                "observedOn": row_period,
                "availableOn": avail_on,
                "recordedOn": recorded_on,
                "basis": "asc_820_fair_value_gross",
                "sourceRefs": [src_id],
                "positionMeta": pos_meta,
                "limitations": [
                    f"Reported by {fund} ({holding_basis}, {jv_pct:.0f}% JV ownership); lender holding does not create incremental borrower debt."
                ],
            }
        )
        observations.append(
            {
                "observationId": f"obs-bdc-funded-par-{pos_key.replace(':', '-')}",
                "revisionId": f"obs-bdc-funded-par-{pos_key.replace(':', '-')}-r1",
                "supersedesRevisionId": None,
                "subject": obs_subject,
                "measure": "bdc_holding_funded_par",
                "value": float(funded_par) if (mark_eligible and is_finite_number(funded_par)) else None,
                "unit": "million",
                "currency": "USD",
                "amountStatus": "known" if (mark_eligible and is_finite_number(funded_par)) else "unknown",
                "amountReason": None if mark_eligible else "Undisclosed loan-level funded vs. unfunded par split in 10-Q schedule.",
                "rawSourcePlaceholder": None,
                "balanceKey": f"{pos_key}|bdc_holding_funded_par|USD|gross_reported",
                "observedOn": row_period,
                "availableOn": avail_on,
                "recordedOn": recorded_on,
                "basis": par_basis,
                "sourceRefs": [src_id],
                "positionMeta": pos_meta,
                "limitations": (
                    ["Excluded from bdc_population_v1 weighted FV/par and mark statistics because funded par is undisclosed."]
                    if not mark_eligible
                    else []
                ),
            }
        )
        observations.append(
            {
                "observationId": f"obs-bdc-mark-{pos_key.replace(':', '-')}",
                "revisionId": f"obs-bdc-mark-{pos_key.replace(':', '-')}-r1",
                "supersedesRevisionId": None,
                "subject": obs_subject,
                "measure": "bdc_mark_pct_funded_par",
                "value": float(mark_pct) if (mark_eligible and is_finite_number(mark_pct)) else None,
                "unit": "percent_of_par",
                "currency": None,
                "amountStatus": "known" if (mark_eligible and is_finite_number(mark_pct)) else "unknown",
                "amountReason": None if mark_eligible else "Mark percentage cannot be computed without substantiated funded par.",
                "rawSourcePlaceholder": None,
                "balanceKey": f"{pos_key}|bdc_mark_pct_funded_par|NA|asc820_mark",
                "observedOn": row_period,
                "availableOn": avail_on,
                "recordedOn": recorded_on,
                "basis": "asc_820_fv_pct_funded_par",
                "sourceRefs": [src_id],
                "positionMeta": pos_meta,
                "limitations": ["ASC 820 quarterly valuation mark; do not convert to probability of default."],
            }
        )

        # ONLY confirmed mappings generate a holds_position_in legal assertion!
        if res_final == "confirmed" and tgt_id:
            assertions.append(
                {
                    "assertionId": f"asr-bdc-holding-{pos_key.replace(':', '-')}",
                    "revisionId": f"asr-bdc-holding-{pos_key.replace(':', '-')}-r1",
                    "supersedesRevisionId": None,
                    "subject": {"type": "entity", "id": holder_ent_id},
                    "predicate": "holds_position_in",
                    "object": {"type": "instrument", "id": tgt_id},
                    "capacity": f"lender_holder_{holding_basis}",
                    "governingInstrumentId": tgt_id,
                    "mappingId": mapping_id,
                    "positionMeta": pos_meta,
                    "scope": {
                        "covered": f"Reported Q3 2026 BDC holding in {raw_spv} ({par_basis}, {holding_basis})",
                        "conditions": f"Snapshot holding as of {row_period}; confirmed via mapping {mapping_id}",
                        "limitStatus": "not_applicable",
                        "release": None,
                    },
                    "sourceRefs": [src_id],
                    "effectiveFrom": row_period,
                    "effectiveTo": None,
                    "availableOn": avail_on,
                    "recordedOn": recorded_on,
                    "reviewedThrough": recorded_on,
                    "evidenceStatus": "documented",
                    "operativeStatus": "in_force",
                    "reviewStatus": str(dec.get("reviewStatus") or "proposed"),
                    "rationale": str(dec.get("reason") or ""),
                    "limitations": [
                        f"Lender position slice ({holding_basis}); does not create incremental borrower debt.",
                        "Q3 2026 Form 10-Q schedule omits a unique loan CUSIP; attribution rests on exact borrower name, spread, maturity, and commitment terms.",
                    ],
                }
            )

    return cohort_counts


def null_val() -> None:
    return None


def _adapt_methodology_references(
    deals_doc: dict[str, Any],
    bdc_doc: dict[str, Any],
    comps_doc: dict[str, Any],
    *,
    as_of: str,
    known_by: str,
) -> dict[str, Any]:
    """Reference existing Phase 2.5 evaluators by stable rule/scope key (never by array index)."""
    refs: dict[str, Any] = {}
    same_cutoff = as_of == known_by

    # 1. coupon_gap_v1 (fixed historical 3-deal sample, latest filing date 2026-07-28)
    deals = deals_doc.get("deals") or []
    snap_deals = str(deals_doc.get("lastUpdated") or "")
    if known_by >= "2026-07-28":
        cg = evaluate_coupon_gap_v1_safe(deals, snapshot=snap_deals, rule=COUPON_GAP_V1_RULE)
        refs["coupon_gap_v1:fixed_3deal"] = {
            "ruleId": "coupon_gap_v1",
            "ruleVersion": cg.get("ruleVersion", "1.0.0"),
            "scope": "fixed_3deal_glxy_vs_hut",
            "status": cg.get("status"),
            "snapshot": cg.get("snapshot"),
            "valueBpExact": cg.get("value"),
            "displayRoundedBp": cg.get("displayRoundedBp"),
        }
    else:
        refs["coupon_gap_v1:fixed_3deal"] = {
            "ruleId": "coupon_gap_v1",
            "ruleVersion": "1.0.0",
            "scope": "fixed_3deal_glxy_vs_hut",
            "status": "history_unavailable",
            "reason": "Underlying 3-deal sample not yet fully public at requested knownBy.",
        }

    # 2. bdc_population_v1 (DDTL_VV_550 and CCAC_IV — Q3 2026 asOf 2026-09-30, all 10-Qs public by 2026-11-13)
    sorted_bdc_doc = copy.deepcopy(bdc_doc)
    if isinstance(sorted_bdc_doc.get("positions"), list):
        sorted_bdc_doc["positions"] = sorted(
            sorted_bdc_doc["positions"],
            key=lambda p: str(p.get("id") or "") if isinstance(p, dict) else "",
        )
    if isinstance(sorted_bdc_doc.get("funds"), list):
        sorted_bdc_doc["funds"] = sorted(
            sorted_bdc_doc["funds"],
            key=lambda f: str(f.get("docId") or "") if isinstance(f, dict) else "",
        )
    for tr in ("DDTL_VV_550", "CCAC_IV"):
        key = f"bdc_population_v1:{tr}:2026-09-30"
        if as_of >= "2026-09-30" and known_by >= "2026-11-13":
            bres = evaluate_bdc_population_v1_safe(sorted_bdc_doc, tranche=tr, period="2026-09-30")
            refs[key] = {
                "ruleId": "bdc_population_v1",
                "ruleVersion": bres.get("ruleVersion", "1.0.0"),
                "scope": tr,
                "period": bres.get("period"),
                "status": bres.get("status"),
                "snapshot": bres.get("snapshot"),
                "allObservedCount": bres.get("allObservedCount"),
                "eligibleFundCount": bres.get("eligibleFundCount"),
                "excludedCount": bres.get("excludedCount"),
                "distinctManagerCount": bres.get("distinctManagerCount"),
                "independentValuationSourceCount": bres.get("independentValuationSourceCount"),
                "dispersionBps": bres.get("dispersionBps"),
                "weightedFvPct": bres.get("weightedFvPct"),
                "hasMaturityDiscrepancy": bres.get("hasMaturityDiscrepancy"),
                "maturitySensitivity": bres.get("maturitySensitivity"),
                "allObservedIds": sorted(bres.get("allObservedIds") or []),
                "eligibleMarkIds": sorted(bres.get("eligibleMarkIds") or []),
                "excludedIds": sorted(bres.get("excludedIds") or []),
            }
        else:
            refs[key] = {
                "ruleId": "bdc_population_v1",
                "ruleVersion": "1.0.0",
                "scope": tr,
                "period": "2026-09-30",
                "status": "history_unavailable",
                "reason": "Full Q3 2026 BDC 10-Q population not yet publicly filed at requested asOf/knownBy.",
            }

    # 3. refinancing_exposure_v1 (supports single cutoff_date when asOf == knownBy; otherwise history_unavailable for rule wrapper)
    refi_key = "refinancing_exposure_v1:2027"
    if same_cutoff and known_by >= "2026-11-30":
        rres = evaluate_refinancing_exposure_v1_safe(
            comps_doc, deals_doc, target_year=2027, cutoff_date=known_by, calculated_at=known_by
        )
        refs[refi_key] = {
            "ruleId": "refinancing_exposure_v1",
            "ruleVersion": rres.get("ruleVersion", "1.0.0"),
            "scope": "calendar_year_2027",
            "cutoffDate": rres.get("cutoffDate"),
            "status": rres.get("status"),
            "prospectiveFacilityCount": rres.get("prospectiveFacilityCount"),
            "verifiedBalanceFacilityCount": rres.get("verifiedBalanceFacilityCount"),
            "unconfirmedBalanceFacilityCount": rres.get("unconfirmedBalanceFacilityCount"),
            "totalCommittedAtSigningUsdM": rres.get("totalCommittedAtSigningUsdM"),
            "verifiedPrincipalDueInYearSubtotalUsdM": rres.get("verifiedPrincipalDueInYearSubtotalUsdM"),
            "combinedPrincipalDueInYearUsdM": rres.get("combinedPrincipalDueInYearUsdM"),
            "combinedPrincipalStatus": rres.get("combinedPrincipalStatus"),
            "includedFacilityIds": rres.get("includedFacilityIds"),
        }
    else:
        refs[refi_key] = {
            "ruleId": "refinancing_exposure_v1",
            "ruleVersion": "1.0.0",
            "scope": "calendar_year_2027",
            "status": "history_unavailable",
            "reason": (
                "Existing refinancing_exposure_v1 accepts a single cutoff_date (asOf == knownBy); "
                "use bitemporal instrument observations directly when asOf < knownBy."
            ),
        }

    # 4. credit_support_v1
    cs_key = "credit_support_v1:scoped"
    if same_cutoff and known_by >= "2026-11-30":
        r_for_cs = evaluate_refinancing_exposure_v1_safe(
            comps_doc, deals_doc, target_year=2027, cutoff_date=known_by, calculated_at=known_by
        )
        csres = evaluate_credit_support_v1_safe(
            deals_doc,
            refi_result=r_for_cs if r_for_cs.get("status") == "ok" else None,
            cutoff_date=known_by,
            calculated_at=known_by,
        )
        refs[cs_key] = {
            "ruleId": "credit_support_v1",
            "ruleVersion": csres.get("ruleVersion", "1.0.0"),
            "scope": "wulf_hawesville_wulf_revolver_corz_bridge",
            "cutoffDate": csres.get("cutoffDate"),
            "status": csres.get("status"),
            "recordCount": csres.get("recordCount"),
            "claimCount": csres.get("claimCount"),
            "googleAppliesToRevolver": (csres.get("pairSummaryAB") or {}).get("googleAppliesToRevolver"),
        }
    else:
        refs[cs_key] = {
            "ruleId": "credit_support_v1",
            "ruleVersion": "1.0.0",
            "scope": "wulf_hawesville_wulf_revolver_corz_bridge",
            "status": "history_unavailable",
            "reason": "Existing credit_support_v1 evaluates at a single cutoff_date >= 2026-11-30.",
        }

    return refs


# ============================================================================
# Assembly, Validation & Public Redaction
# ============================================================================

def build_entity_relationships_snapshot(
    *,
    registry_doc: dict[str, Any],
    evidence_doc: dict[str, Any],
    deals_doc: dict[str, Any],
    bdc_doc: dict[str, Any],
    comps_doc: dict[str, Any],
    as_of: str | None = None,
    known_by: str | None = None,
    public_redaction: bool = True,
) -> dict[str, Any]:
    """Deterministically assemble and validate the Phase 3.0 entity relationships snapshot."""
    def_as_of, def_known_by = derive_default_production_dates(deals_doc, bdc_doc, comps_doc, evidence_doc)
    sel_as_of = str(as_of or def_as_of)
    sel_known_by = str(known_by or def_known_by)

    if not is_valid_iso_date(sel_as_of) or not is_valid_iso_date(sel_known_by):
        raise EntityRelationshipError(
            f"Invalid ISO dates: asOf={sel_as_of!r}, knownBy={sel_known_by!r}.",
            code="invalid_date",
        )
    if sel_as_of > sel_known_by:
        raise EntityRelationshipError(
            f"Unsupported future scenario: asOf ({sel_as_of}) must be <= knownBy ({sel_known_by}).",
            code="invalid_date_range",
        )

    recorded_on = str(evidence_doc.get("recordedOnDefault") or "2026-12-30")
    deals_by_id: dict[str, dict[str, Any]] = {}
    for d in deals_doc.get("deals") or []:
        if isinstance(d, dict) and d.get("id"):
            did = str(d["id"])
            if did in deals_by_id:
                raise EntityRelationshipError(f"Duplicate deal id '{did}' in credit_deals.json.", code="duplicate_id", record_id=did)
            deals_by_id[did] = d

    ent_by_name = _entity_id_by_name(registry_doc)

    groups = copy.deepcopy(registry_doc.get("groups") or [])
    entities = copy.deepcopy(registry_doc.get("entities") or [])
    redirects = copy.deepcopy(registry_doc.get("redirects") or [])
    sources: list[dict[str, Any]] = []
    instruments: list[dict[str, Any]] = []
    obligations: list[dict[str, Any]] = []
    assertions: list[dict[str, Any]] = []
    observations: list[dict[str, Any]] = []
    mappings: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []

    # Group membership assertions (discovery only — never legal recourse!)
    for grp in groups:
        gid = grp["groupId"]
        for eid in grp.get("memberEntityIds") or []:
            assertions.append(
                {
                    "assertionId": f"asr-group-member-{gid}-{eid}",
                    "revisionId": f"asr-group-member-{gid}-{eid}-r1",
                    "supersedesRevisionId": None,
                    "subject": {"type": "entity", "id": eid},
                    "predicate": "member_of",
                    "object": {"type": "group", "id": gid},
                    "capacity": "discovery_group_member",
                    "governingInstrumentId": None,
                    "scope": {
                        "covered": "Discovery grouping only (js/issuers.js canonical group); establishes zero debt, guarantee, or recourse.",
                        "conditions": "Curated issuer registry membership",
                        "limitStatus": "not_applicable",
                        "release": None,
                    },
                    "sourceRefs": [],
                    "effectiveFrom": "2026-01-01",
                    "effectiveTo": None,
                    "availableOn": "2026-01-01",
                    "recordedOn": recorded_on,
                    "reviewedThrough": recorded_on,
                    "evidenceStatus": "documented",
                    "operativeStatus": "in_force",
                    "reviewStatus": "accepted",
                    "rationale": f"Curated group membership aligned with js/issuers.js#{gid}; discovery scope only.",
                    "limitations": ["A research grouping has no capacity to owe money or guarantee debt."],
                }
            )

    # 1. CoreWeave (curated primary-exhibit assertions reconciled against credit_deals.json)
    _adapt_coreweave(deals_by_id, evidence_doc, sources, instruments, obligations, assertions, observations, issues)

    # 2. TeraWulf Hawesville & Corporate Revolver (adapted from authoritative credit_deals + comps)
    wulf_haw = deals_by_id.get("deal-2026-11-04-wulf-anthropic-google-backstop")
    if wulf_haw:
        _adapt_wulf_hawesville(wulf_haw, sources, instruments, obligations, assertions, observations, issues, recorded_on=recorded_on)
    wulf_rev = deals_by_id.get("deal-2026-10-23-wulf-revolver-upsize-400m")
    if wulf_rev:
        _adapt_wulf_revolver(wulf_rev, comps_doc, ent_by_name, sources, instruments, obligations, assertions, observations, issues, recorded_on=recorded_on)

    # 3. Core Scientific Nov 2026 Bridge (adapted from authoritative credit_deals + comps)
    corz_br = deals_by_id.get("deal-2026-11-30-corz-bridge-ddtl")
    if corz_br:
        _adapt_corz_bridge(corz_br, comps_doc, ent_by_name, sources, instruments, obligations, assertions, observations, issues, recorded_on=recorded_on)

    # 4. Scoped BDC Positions (22 September 2026 rows across DDTL_VV_550, DDTL_V_450, CCAC_IV)
    bdc_cohort_counts = _adapt_bdc_positions(
        bdc_doc, registry_doc, evidence_doc, sources, assertions, observations, mappings, issues, recorded_on=recorded_on
    )

    # 5. Deal-level crosswalk mappings (6 pilot Credit Tape deals -> instruments)
    deal_to_ins = defaultdict(list)
    for ins in instruments:
        for did in ins.get("dealIds") or []:
            deal_to_ins[did].append(ins["instrumentId"])
    for did in SCOPED_PILOT_DEAL_IDS:
        deal = deals_by_id.get(did)
        if not deal:
            continue
        linked = sorted(set(deal_to_ins.get(did) or []))
        primary_ins = next((i for i in linked if not i.endswith("-guar") and "lease-cb" not in i and "notes-5250m" not in i), linked[0] if linked else None)
        mappings.append(
            {
                "mappingId": f"map-deal-{did}",
                "dataset": "credit_deals",
                "sourceKey": did,
                "positionKey": None,
                "period": str(deal.get("issue_date") or deal.get("date") or ""),
                "vintage": str(deal.get("date") or ""),
                "cohort": None,
                "comparisonEligible": None,
                "comparisonExclusionReason": None,
                "holderEntityId": None,
                "holderFund": None,
                "holderVehicle": None,
                "holdingBasis": None,
                "jvOwnershipPct": None,
                "rawLabel": str(deal.get("issuer") or ""),
                "reportedSpreadBps": deal.get("spread_bps_initial"),
                "reportedMaturity": deal.get("maturityDate"),
                "targetType": "instrument" if primary_ins else None,
                "targetId": primary_ins,
                "candidateIds": linked,
                "candidatesRedacted": False,
                "resolution": "confirmed" if primary_ins else "unresolved",
                "reviewStatus": "proposed",
                "reason": f"Immutable Credit Tape deal ID '{did}' mapped explicitly to {len(linked)} instrument(s): {', '.join(linked)}.",
                "rawScheduleExcerpt": f"{deal.get('formType', '8-K')} filed {deal.get('date')}: {deal.get('issuer')} ({deal.get('instrumentType')})",
                "sourceRefs": [],
                "availableOn": str(deal.get("date") or ""),
                "decisionHistory": [
                    {"decidedOn": recorded_on, "resolution": "confirmed" if primary_ins else "unresolved", "reviewStatus": "proposed", "basis": "credit_deal_crosswalk"}
                ],
            }
        )

    # 6. Cutoff-scope snapshot collections to sel_known_by so historical snapshots contain zero post-cutoff artifacts
    vis_sources = [s for s in sources if str(s.get("availableOn") or "") <= sel_known_by]
    vis_source_ids = {s["sourceId"] for s in vis_sources}

    vis_instruments = [
        ins for ins in instruments
        if not (ins.get("governingSourceRefs") or []) or any(sr in vis_source_ids for sr in ins["governingSourceRefs"])
    ]
    for ins in vis_instruments:
        ins["governingSourceRefs"] = [sr for sr in (ins.get("governingSourceRefs") or []) if sr in vis_source_ids]
    vis_ins_ids = {ins["instrumentId"] for ins in vis_instruments}

    vis_obligations = [
        o for o in obligations
        if o["instrumentId"] in vis_ins_ids
        and (not (o.get("sourceRefs") or []) or any(sr in vis_source_ids for sr in o["sourceRefs"]))
    ]
    for o in vis_obligations:
        o["sourceRefs"] = [sr for sr in (o.get("sourceRefs") or []) if sr in vis_source_ids]
    vis_obl_ids = {o["obligationId"] for o in vis_obligations}

    vis_assertions = []
    for asr in assertions:
        if str(asr.get("availableOn") or "") > sel_known_by:
            continue
        if any(sr not in vis_source_ids for sr in (asr.get("sourceRefs") or [])):
            continue
        obj = asr.get("object") or {}
        if obj.get("type") == "instrument" and obj.get("id") not in vis_ins_ids:
            continue
        if obj.get("type") == "obligation" and obj.get("id") not in vis_obl_ids:
            continue
        if asr.get("governingInstrumentId") and asr["governingInstrumentId"] not in vis_ins_ids:
            continue
        vis_assertions.append(asr)

    vis_observations = []
    for obs in observations:
        if str(obs.get("availableOn") or "") > sel_known_by:
            continue
        if any(sr not in vis_source_ids for sr in (obs.get("sourceRefs") or [])):
            continue
        subj = obs.get("subject") or {}
        if subj.get("type") == "instrument" and subj.get("id") not in vis_ins_ids:
            continue
        vis_observations.append(obs)

    vis_mappings = [
        m for m in mappings
        if str(m.get("availableOn") or "") <= sel_known_by
        and all(sr in vis_source_ids for sr in (m.get("sourceRefs") or []))
        and (m.get("targetType") != "instrument" or m.get("targetId") is None or m.get("targetId") in vis_ins_ids)
    ]
    vis_map_ids = {m["mappingId"] for m in vis_mappings}

    vis_issues = [
        iss for iss in issues
        if str(iss.get("availableOn") or "") <= sel_known_by
        and all(sr in vis_source_ids for sr in (iss.get("sourceRefs") or []))
        and (
            (iss["affectedType"] == "instrument" and iss["affectedId"] in vis_ins_ids)
            or (iss["affectedType"] == "mapping" and iss["affectedId"] in vis_map_ids)
            or iss["affectedType"] in ("group", "entity")
        )
    ]

    sources = vis_sources
    instruments = vis_instruments
    obligations = vis_obligations
    assertions = vis_assertions
    observations = vis_observations
    mappings = vis_mappings
    issues = vis_issues

    # Also prune entity/identifier sourceRefs to visible sources so historical snapshots pass referential validation
    for ent in entities:
        ent["sourceRefs"] = [sr for sr in (ent.get("sourceRefs") or []) if sr in vis_source_ids]
        for ident in ent.get("identifiers") or []:
            ident["sourceRefs"] = [sr for sr in (ident.get("sourceRefs") or []) if sr in vis_source_ids]

    # Deterministic sorting of every collection by stable primary key
    groups.sort(key=lambda x: x["groupId"])
    for g in groups:
        g["memberEntityIds"] = sorted(set(g.get("memberEntityIds") or []))
    entities.sort(key=lambda x: x["entityId"])
    redirects.sort(key=lambda x: (x["fromId"], x["toId"]))
    instruments.sort(key=lambda x: x["instrumentId"])
    obligations.sort(key=lambda x: x["obligationId"])
    sources.sort(key=lambda x: x["sourceId"])
    assertions.sort(key=lambda x: (x["assertionId"], x["revisionId"]))
    observations.sort(key=lambda x: (x["observationId"], x["revisionId"]))
    mappings.sort(key=lambda x: x["mappingId"])
    issues.sort(key=lambda x: x["issueId"])

    # 7. Methodology references (stable key lookup, independent of array order)
    meth_refs = _adapt_methodology_references(deals_doc, bdc_doc, comps_doc, as_of=sel_as_of, known_by=sel_known_by)

    # 8. Coverage ledger (explicit grain: distinct source rows vs mapping decisions)
    total_bdc_obs = sum(v["observed"] for v in bdc_cohort_counts.values())
    total_bdc_conf = sum(v["confirmed"] for v in bdc_cohort_counts.values())
    total_bdc_unres = sum(v["unresolved"] for v in bdc_cohort_counts.values())
    total_bdc_conf_conflict = sum(v["conflict"] for v in bdc_cohort_counts.values())
    total_bdc_excl = sum(v["excludedFromMarks"] for v in bdc_cohort_counts.values())

    coverage = {
        "pilotScope": "CoreWeave (DDTL 5.5, DDTL 4.5, Converts, 22 Sep-2026 BDC rows), TeraWulf (Hawesville CSAs & $400M Revolver), Core Scientific (Nov 2026 $1.125B Bridge)",
        "reviewCompleteness": "partial_pending_review",
        "feeds": {
            "credit_deals": {
                "grain": "distinct_deal_rows",
                "datasetLastUpdated": deals_doc.get("lastUpdated"),
                "inScopeCount": len([d for d in SCOPED_PILOT_DEAL_IDS if d in deals_by_id]),
                "resolvedCount": len([m for m in mappings if m["dataset"] == "credit_deals" and m["resolution"] == "confirmed"]),
                "pendingCount": len([m for m in mappings if m["dataset"] == "credit_deals" and m["resolution"] != "confirmed"]),
                "excludedCount": 0,
                "instrumentCountDerived": len(instruments),
            },
            "bdc_private_credit": {
                "grain": "distinct_position_rows_by_period_filing_id",
                "observationPeriod": bdc_doc.get("asOf"),
                "datasetUpdatedAt": bdc_doc.get("updatedAt"),
                "inScopeCount": total_bdc_obs,
                "resolvedCount": total_bdc_conf,
                "pendingCount": total_bdc_unres,
                "conflictCount": total_bdc_conf_conflict,
                "excludedFromMarkStatsCount": total_bdc_excl,
                "byCohort": bdc_cohort_counts,
            },
            "dc_loans_comps": {
                "grain": "reconciled_facility_observations",
                "asOf": comps_doc.get("asOf"),
                "datasetUpdatedAt": comps_doc.get("updatedAt"),
                "inScopeCount": 2,
                "resolvedCount": 2,
                "pendingCount": 0,
                "excludedCount": 0,
                "note": "Used strictly for WULF Q3 revolver utilization cross-check and CORZ bridge draw-ledger reconciliation; consolidated gross debt is excluded.",
            },
            "model_profiles": {
                "grain": "navigation_crosswalk_only",
                "inScopeCount": len(registry_doc.get("modelProfileCrosswalk") or []),
                "resolvedCount": len(registry_doc.get("modelProfileCrosswalk") or []),
                "note": "Navigation links only; model assumptions and outputs never establish legal facts.",
            },
        },
        "futureAdapters": copy.deepcopy(registry_doc.get("futureAdapters") or []),
    }

    # Content digests of inputs (deterministic, sorted-key canonical hashing; zero self-hash or wall-clock)
    # Normalize input order before hashing so shuffling input arrays produces identical digests!
    norm_deals = {
        "schemaVersion": deals_doc.get("schemaVersion"),
        "lastUpdated": deals_doc.get("lastUpdated"),
        "deals": sorted(
            [d for d in (deals_doc.get("deals") or []) if isinstance(d, dict) and d.get("id") in SCOPED_PILOT_DEAL_IDS],
            key=lambda x: str(x.get("id") or ""),
        ),
    }
    norm_bdc = {
        "asOf": bdc_doc.get("asOf"),
        "updatedAt": bdc_doc.get("updatedAt"),
        "positions": sorted(
            [p for p in (bdc_doc.get("positions") or []) if isinstance(p, dict) and p.get("tranche") in SCOPED_BDC_COHORTS],
            key=lambda x: str(x.get("id") or ""),
        ),
    }
    norm_comps = {
        "asOf": comps_doc.get("asOf"),
        "updatedAt": comps_doc.get("updatedAt"),
        "issuers": sorted(
            [i for i in (comps_doc.get("issuers") or []) if isinstance(i, dict) and i.get("ticker") in ("WULF", "CORZ")],
            key=lambda x: str(x.get("ticker") or ""),
        ),
        "bridges2026": sorted(
            [b for b in (comps_doc.get("bridges2026") or []) if isinstance(b, dict) and b.get("facilityId") == "fac-corz-2026-nov-bridge-1125m"],
            key=lambda x: str(x.get("facilityId") or ""),
        ),
    }

    source_versions = {
        "entityRegistry": {"version": registry_doc.get("registryVersion", "1.0.0"), "sha256": content_sha256(registry_doc)[:16]},
        "relationshipEvidence": {"version": evidence_doc.get("evidenceVersion", "1.0.0"), "sha256": content_sha256(evidence_doc)[:16]},
        "creditDeals": {"lastUpdated": deals_doc.get("lastUpdated"), "scopedSha256": content_sha256(norm_deals)[:16]},
        "bdcPrivateCredit": {"asOf": bdc_doc.get("asOf"), "updatedAt": bdc_doc.get("updatedAt"), "scopedSha256": content_sha256(norm_bdc)[:16]},
        "dcLoansComps": {"asOf": comps_doc.get("asOf"), "updatedAt": comps_doc.get("updatedAt"), "scopedSha256": content_sha256(norm_comps)[:16]},
        "methodologyRules": {"couponGap": "1.0.0", "bdcPopulation": "1.0.0", "refinancingExposure": "1.0.0", "creditSupport": "1.0.0"},
    }

    snapshot: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "registryVersion": str(registry_doc.get("registryVersion") or "1.0.0"),
        "asOf": sel_as_of,
        "knownBy": sel_known_by,
        "reconstructionNote": (
            "Reconstructed from public primary evidence available on or before knownBy; "
            "reproducing exact historical website rendering requires an archived publication and software version."
        ),
        "sourceVersions": source_versions,
        "coverage": coverage,
        "modelProfileCrosswalk": sorted(
            copy.deepcopy(registry_doc.get("modelProfileCrosswalk") or []),
            key=lambda x: (str(x.get("modelId") or ""), str(x.get("profileId") or "")),
        ),
        "groups": groups,
        "entities": entities,
        "redirects": redirects,
        "instruments": instruments,
        "obligations": obligations,
        "assertions": assertions,
        "observations": observations,
        "sources": sources,
        "mappings": mappings,
        "issues": issues,
        "methodologyReferences": meth_refs,
    }

    # Validate full unredacted graph first
    validate_snapshot(
        snapshot,
        approved_deal_accessions=evidence_doc.get("approvedDealAccessions"),
    )

    if public_redaction:
        snapshot = redact_for_public(snapshot)
        validate_snapshot(
            snapshot,
            approved_deal_accessions=evidence_doc.get("approvedDealAccessions"),
        )

    return snapshot


def redact_for_public(snapshot: dict[str, Any]) -> dict[str, Any]:
    """Keep unsupported candidate counterparty lists out of the public JSON (§3)."""
    pub = copy.deepcopy(snapshot)
    for m in pub.get("mappings") or []:
        if m.get("resolution") != "confirmed":
            if m.get("candidateIds"):
                m["candidateIds"] = []
                m["candidatesRedacted"] = True
    return pub


# ============================================================================
# Strict Schema, Graph, Citation & Invariant Validator
# ============================================================================

def validate_snapshot(
    snapshot: dict[str, Any],
    *,
    approved_deal_accessions: dict[str, dict[str, Any]] | None = None,
) -> list[str]:
    """Validate snapshot invariants strictly; raises EntityRelationshipError on first batch of errors."""
    errors: list[str] = []

    def err(msg: str, record_id: str | None = None) -> None:
        prefix = f"[{record_id}] " if record_id else ""
        errors.append(f"{prefix}{msg}")

    if not isinstance(snapshot, dict):
        raise EntityRelationshipError("Snapshot root must be a JSON object.")

    for req in (
        "schemaVersion", "registryVersion", "asOf", "knownBy", "sourceVersions", "coverage",
        "groups", "entities", "instruments", "obligations", "assertions", "observations",
        "sources", "mappings", "issues",
    ):
        if req not in snapshot:
            err(f"Missing required top-level key '{req}'.")

    as_of = snapshot.get("asOf")
    known_by = snapshot.get("knownBy")
    if not is_valid_iso_date(as_of):
        err(f"Invalid top-level asOf date: {as_of!r}.")
    if not is_valid_iso_date(known_by):
        err(f"Invalid top-level knownBy date: {known_by!r}.")
    if is_valid_iso_date(as_of) and is_valid_iso_date(known_by) and str(as_of) > str(known_by):
        err(f"asOf ({as_of}) cannot be after knownBy ({known_by}).")

    # 1. Index collections & reject duplicate IDs
    def index_unique(coll_name: str, id_field: str) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        items = snapshot.get(coll_name)
        if not isinstance(items, list):
            err(f"Collection '{coll_name}' must be a list.")
            return out
        for idx, it in enumerate(items):
            if not isinstance(it, dict):
                err(f"{coll_name}[{idx}] must be an object.")
                continue
            rid = it.get(id_field)
            if not isinstance(rid, str) or not rid.strip():
                err(f"{coll_name}[{idx}] missing non-empty '{id_field}'.")
                continue
            if rid in out:
                err(f"Duplicate {id_field} '{rid}' in '{coll_name}'.", rid)
                continue
            out[rid] = it
        return out

    groups_by_id = index_unique("groups", "groupId")
    entities_by_id = index_unique("entities", "entityId")
    instruments_by_id = index_unique("instruments", "instrumentId")
    obligations_by_id = index_unique("obligations", "obligationId")
    sources_by_id = index_unique("sources", "sourceId")
    mappings_by_id = index_unique("mappings", "mappingId")
    issues_by_id = index_unique("issues", "issueId")

    typed_index: dict[str, dict[str, dict[str, Any]]] = {
        "group": groups_by_id,
        "entity": entities_by_id,
        "instrument": instruments_by_id,
        "obligation": obligations_by_id,
        "source": sources_by_id,
        "mapping": mappings_by_id,
        "issue": issues_by_id,
    }

    # Reject "Unknown" shared legal entity anti-pattern (§3)
    for eid, ent in entities_by_id.items():
        if str(ent.get("legalName") or "").strip().lower() in ("unknown", "n/a", "tbd", ""):
            err("Entity legalName cannot be blank or a shared 'Unknown' entity.", eid)

    # 2. Redirect cycle check (T12)
    redir_map: dict[str, str] = {}
    for rd in snapshot.get("redirects") or []:
        if not isinstance(rd, dict):
            err("Redirect entry must be an object.")
            continue
        f_id = str(rd.get("fromId") or "")
        t_id = str(rd.get("toId") or "")
        if not f_id or not t_id:
            err("Redirect missing fromId or toId.")
            continue
        if f_id in redir_map:
            err(f"Duplicate redirect fromId '{f_id}'.", f_id)
        redir_map[f_id] = t_id
    for start in redir_map:
        seen_path: set[str] = {start}
        cur = redir_map[start]
        while cur in redir_map:
            if cur in seen_path:
                err(f"Redirect cycle detected involving '{start}' -> '{cur}'.", start)
                break
            seen_path.add(cur)
            cur = redir_map[cur]

    # 3. Validate groups, instruments, obligations, sources
    for gid, grp in groups_by_id.items():
        for eid in grp.get("memberEntityIds") or []:
            if eid not in entities_by_id:
                err(f"Group '{gid}' references unknown memberEntityId '{eid}'.", gid)

    for sid, src in sources_by_id.items():
        url = str(src.get("url") or "")
        if not url.startswith("https://"):
            err(f"Source '{sid}' requires an https:// URL.", sid)
        if not is_valid_iso_date(src.get("availableOn")):
            err(f"Source '{sid}' has invalid availableOn date {src.get('availableOn')!r}.", sid)
        if src.get("documentType") not in DOCUMENT_TYPES:
            err(f"Source '{sid}' has invalid documentType {src.get('documentType')!r}.", sid)
        # Validate SEC EDGAR URL CIK & accession match declared fields
        m = SEC_EDGAR_URL_RE.match(url)
        if m:
            url_cik, url_acc_nd = normalize_cik(m.group(1)), m.group(2)
            decl_cik = normalize_cik(src.get("cik"))
            decl_acc_nd = normalize_accession_nodash(src.get("accessionNumber"))
            if decl_cik and url_cik != decl_cik:
                err(f"Source '{sid}' URL CIK ({url_cik}) != declared cik ({decl_cik}).", sid)
            if decl_acc_nd and url_acc_nd != decl_acc_nd:
                err(f"Source '{sid}' URL accession ({url_acc_nd}) != declared accession ({decl_acc_nd}).", sid)
            # Deal-level accession ownership check (T09: catches swapped WULF citations despite common CIK!)
            deal_ref = src.get("sourceRecordId")
            if approved_deal_accessions and src.get("sourceDataset") == "credit_deals" and deal_ref in approved_deal_accessions:
                allowed = approved_deal_accessions[deal_ref]
                allowed_accs = {normalize_accession_nodash(a) for a in (allowed.get("accessions") or [])}
                allowed_cik = normalize_cik(allowed.get("cik"))
                if allowed_cik and url_cik != allowed_cik:
                    err(f"Source '{sid}' CIK ({url_cik}) does not match deal '{deal_ref}' CIK ({allowed_cik}).", sid)
                if allowed_accs and url_acc_nd not in allowed_accs:
                    err(
                        f"Source '{sid}' accession ({src.get('accessionNumber')}) is not approved for deal '{deal_ref}' "
                        "(cross-deal citation swap detected).",
                        sid,
                    )

    for iid, ins in instruments_by_id.items():
        if ins.get("kind") not in INSTRUMENT_KINDS:
            err(f"Instrument '{iid}' has invalid kind {ins.get('kind')!r}.", iid)
        pid = ins.get("parentInstrumentId")
        if pid is not None and pid not in instruments_by_id:
            err(f"Instrument '{iid}' references unknown parentInstrumentId '{pid}'.", iid)
        for sref in ins.get("governingSourceRefs") or []:
            if sref not in sources_by_id:
                err(f"Instrument '{iid}' references unknown governingSourceRef '{sref}'.", iid)

    for oid, obl in obligations_by_id.items():
        if obl.get("instrumentId") not in instruments_by_id:
            err(f"Obligation '{oid}' references unknown instrumentId '{obl.get('instrumentId')}'.", oid)
        for uoid in obl.get("underlyingObligationIds") or []:
            if uoid not in obligations_by_id:
                err(f"Obligation '{oid}' references unknown underlyingObligationId '{uoid}'.", oid)
        for sref in obl.get("sourceRefs") or []:
            if sref not in sources_by_id:
                err(f"Obligation '{oid}' references unknown sourceRef '{sref}'.", oid)

    # 4. Validate mappings
    for mid, mp in mappings_by_id.items():
        res = mp.get("resolution")
        if res not in RESOLUTION_STATUSES:
            err(f"Mapping '{mid}' has invalid resolution {res!r}.", mid)
        if mp.get("reviewStatus") not in REVIEW_STATUSES:
            err(f"Mapping '{mid}' has invalid reviewStatus {mp.get('reviewStatus')!r}.", mid)
        if res == "confirmed":
            ttype, tid = mp.get("targetType"), mp.get("targetId")
            if ttype not in typed_index or tid not in typed_index[ttype]:
                err(f"Confirmed mapping '{mid}' references unknown target ({ttype}, {tid}).", mid)
        for sref in mp.get("sourceRefs") or []:
            if sref not in sources_by_id:
                err(f"Mapping '{mid}' references unknown sourceRef '{sref}'.", mid)

    # 5. Validate assertions (type matrix, revisions, cycles, support guards, negative controls)
    assertions_list = snapshot.get("assertions")
    if not isinstance(assertions_list, list):
        err("Collection 'assertions' must be a list.")
        assertions_list = []
    seen_asr_revs: set[str] = set()
    asr_revs_by_id: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    for idx, asr in enumerate(assertions_list):
        if not isinstance(asr, dict):
            err(f"assertions[{idx}] must be an object.")
            continue
        aid = str(asr.get("assertionId") or "")
        rev = str(asr.get("revisionId") or "")
        if not aid or not rev:
            err(f"assertions[{idx}] missing assertionId or revisionId.")
            continue
        if rev in seen_asr_revs:
            err(f"Duplicate assertion revisionId '{rev}'.", rev)
            continue
        seen_asr_revs.add(rev)
        asr_revs_by_id[aid][rev] = asr

        pred = asr.get("predicate")
        if pred not in ALLOWED_RELATIONS:
            err(f"Assertion '{aid}' has invalid predicate {pred!r}.", aid)
        else:
            allowed_subj, allowed_obj = ALLOWED_RELATIONS[pred]
            subj = asr.get("subject") or {}
            obj = asr.get("object") or {}
            st, sid_ref = subj.get("type"), subj.get("id")
            ot, oid_ref = obj.get("type"), obj.get("id")
            if st not in allowed_subj:
                err(f"Assertion '{aid}' predicate '{pred}' forbids subject type '{st}' (allowed: {sorted(allowed_subj)}).", aid)
            if ot not in allowed_obj:
                err(f"Assertion '{aid}' predicate '{pred}' forbids object type '{ot}' (allowed: {sorted(allowed_obj)}).", aid)
            if st in typed_index and sid_ref not in typed_index[st]:
                err(f"Assertion '{aid}' references unknown {st} '{sid_ref}'.", aid)
            if ot in typed_index and oid_ref not in typed_index[ot]:
                err(f"Assertion '{aid}' references unknown {ot} '{oid_ref}'.", aid)

            # Support-predicate mandatory fields & WULF negative control (T09!)
            if pred in SUPPORT_PREDICATES:
                gov = asr.get("governingInstrumentId")
                if not gov or gov not in instruments_by_id:
                    err(f"Support assertion '{aid}' requires valid governingInstrumentId.", aid)
                if not isinstance(asr.get("scope"), dict) or not asr["scope"].get("covered"):
                    err(f"Support assertion '{aid}' requires scope.covered.", aid)
                if not (asr.get("sourceRefs") or []):
                    err(f"Support assertion '{aid}' requires non-empty sourceRefs.", aid)
                # Explicit negative control: Google LLC cannot support WULF corporate revolver obligations
                if sid_ref == "ent-google-llc" and oid_ref in obligations_by_id:
                    if obligations_by_id[oid_ref].get("instrumentId") == "fac-wulf-2026-revolver-400m":
                        err(
                            f"Forbidden cross-obligation leak (T09): ent-google-llc cannot support fac-wulf-2026-revolver-400m obligation '{oid_ref}'.",
                            aid,
                        )
            if pred == "holds_position_in":
                mid = asr.get("mappingId")
                mp = mappings_by_id.get(str(mid or ""))
                if not mp or mp.get("resolution") != "confirmed" or mp.get("targetId") != oid_ref:
                    err(f"holds_position_in assertion '{aid}' requires a confirmed mappingId targeting '{oid_ref}'.", aid)
                pmeta = asr.get("positionMeta")
                if not isinstance(pmeta, dict) or not pmeta.get("holdingBasis") or not pmeta.get("reportedSpv"):
                    err(f"holds_position_in assertion '{aid}' requires positionMeta with reportedSpv and holdingBasis.", aid)
            if pred == "owns_interest_in":
                if not is_valid_iso_date(asr.get("effectiveFrom")) or not (asr.get("sourceRefs") or []):
                    err(f"owns_interest_in assertion '{aid}' requires effectiveFrom and non-empty sourceRefs.", aid)

        if asr.get("evidenceStatus") not in EVIDENCE_STATUSES:
            err(f"Assertion '{aid}' has invalid evidenceStatus {asr.get('evidenceStatus')!r}.", aid)
        if asr.get("operativeStatus") not in OPERATIVE_STATUSES:
            err(f"Assertion '{aid}' has invalid operativeStatus {asr.get('operativeStatus')!r}.", aid)
        if asr.get("reviewStatus") not in REVIEW_STATUSES:
            err(f"Assertion '{aid}' has invalid reviewStatus {asr.get('reviewStatus')!r}.", aid)
        if not is_valid_iso_date(asr.get("effectiveFrom")):
            err(f"Assertion '{aid}' has invalid effectiveFrom {asr.get('effectiveFrom')!r}.", aid)
        eff_to = asr.get("effectiveTo")
        if eff_to is not None:
            if not is_valid_iso_date(eff_to):
                err(f"Assertion '{aid}' has invalid effectiveTo {eff_to!r}.", aid)
            elif is_valid_iso_date(asr.get("effectiveFrom")) and str(eff_to) < str(asr.get("effectiveFrom")):
                err(f"Assertion '{aid}' effectiveTo ({eff_to}) precedes effectiveFrom ({asr.get('effectiveFrom')}).", aid)
        if not is_valid_iso_date(asr.get("availableOn")):
            err(f"Assertion '{aid}' has invalid availableOn {asr.get('availableOn')!r}.", aid)
        for sref in asr.get("sourceRefs") or []:
            if sref not in sources_by_id:
                err(f"Assertion '{aid}' references unknown sourceRef '{sref}'.", aid)

        # Cross-deal citation boundary check on instrument-linked assertions (T09!)
        gov_ins = instruments_by_id.get(str(asr.get("governingInstrumentId") or ""))
        if gov_ins and approved_deal_accessions:
            gov_deals = set(gov_ins.get("dealIds") or [])
            if len(gov_deals) == 1:
                only_deal = next(iter(gov_deals))
                if only_deal in approved_deal_accessions:
                    allowed_accs = {normalize_accession_nodash(a) for a in (approved_deal_accessions[only_deal].get("accessions") or [])}
                    for sref in asr.get("sourceRefs") or []:
                        src_o = sources_by_id.get(sref)
                        if src_o and src_o.get("sourceDataset") == "credit_deals":
                            acc_nd = normalize_accession_nodash(src_o.get("accessionNumber"))
                            if allowed_accs and acc_nd and acc_nd not in allowed_accs:
                                err(
                                    f"Assertion '{aid}' on instrument '{gov_ins['instrumentId']}' cites source '{sref}' "
                                    f"(accession {src_o.get('accessionNumber')}) not belonging to deal '{only_deal}'.",
                                    aid,
                                )

    # Check assertion supersession chains for missing targets & cycles
    for aid, revs in asr_revs_by_id.items():
        for rev_id, asr in revs.items():
            sup = asr.get("supersedesRevisionId")
            if sup is not None:
                if sup not in revs:
                    err(f"Assertion '{aid}' revision '{rev_id}' supersedes unknown revision '{sup}'.", rev_id)
                else:
                    seen_c = {rev_id}
                    cur = sup
                    while cur is not None and cur in revs:
                        if cur in seen_c:
                            err(f"Supersession cycle detected on assertion '{aid}' involving '{cur}'.", aid)
                            break
                        seen_c.add(cur)
                        cur = revs[cur].get("supersedesRevisionId")

    # 6. Validate observations (numeric finiteness, null semantics, revisions, cycles)
    obs_list = snapshot.get("observations")
    if not isinstance(obs_list, list):
        err("Collection 'observations' must be a list.")
        obs_list = []
    seen_obs_revs: set[str] = set()
    obs_revs_by_id: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    for idx, obs in enumerate(obs_list):
        if not isinstance(obs, dict):
            err(f"observations[{idx}] must be an object.")
            continue
        oid = str(obs.get("observationId") or "")
        rev = str(obs.get("revisionId") or "")
        if not oid or not rev:
            err(f"observations[{idx}] missing observationId or revisionId.")
            continue
        if rev in seen_obs_revs:
            err(f"Duplicate observation revisionId '{rev}'.", rev)
            continue
        seen_obs_revs.add(rev)
        obs_revs_by_id[oid][rev] = obs

        subj = obs.get("subject") or {}
        st, sid_ref = subj.get("type"), subj.get("id")
        if st not in typed_index or sid_ref not in typed_index[st]:
            err(f"Observation '{oid}' references unknown subject ({st}, {sid_ref}).", oid)

        astat = obs.get("amountStatus")
        val = obs.get("value")
        if astat not in AMOUNT_STATUSES:
            err(f"Observation '{oid}' has invalid amountStatus {astat!r}.", oid)
        elif astat == "known":
            if not is_finite_number(val):
                err(f"Observation '{oid}' has amountStatus='known' but non-finite value {val!r}.", oid)
        else:
            if val is not None:
                err(f"Observation '{oid}' has amountStatus={astat!r} so value MUST be null (got {val!r}).", oid)
            if not str(obs.get("amountReason") or "").strip():
                err(f"Observation '{oid}' has non-known amountStatus={astat!r} and requires amountReason.", oid)

        if not is_valid_iso_date(obs.get("observedOn")):
            err(f"Observation '{oid}' has invalid observedOn {obs.get('observedOn')!r}.", oid)
        if not is_valid_iso_date(obs.get("availableOn")):
            err(f"Observation '{oid}' has invalid availableOn {obs.get('availableOn')!r}.", oid)
        for sref in obs.get("sourceRefs") or []:
            if sref not in sources_by_id:
                err(f"Observation '{oid}' references unknown sourceRef '{sref}'.", oid)

    for oid, revs in obs_revs_by_id.items():
        for rev_id, obs in revs.items():
            sup = obs.get("supersedesRevisionId")
            if sup is not None:
                if sup not in revs:
                    err(f"Observation '{oid}' revision '{rev_id}' supersedes unknown revision '{sup}'.", rev_id)
                else:
                    seen_c = {rev_id}
                    cur = sup
                    while cur is not None and cur in revs:
                        if cur in seen_c:
                            err(f"Supersession cycle detected on observation '{oid}' involving '{cur}'.", oid)
                            break
                        seen_c.add(cur)
                        cur = revs[cur].get("supersedesRevisionId")

    # 7. Validate issues
    for iid, iss in issues_by_id.items():
        atype, aid = iss.get("affectedType"), iss.get("affectedId")
        if atype not in typed_index or aid not in typed_index[atype]:
            err(f"Issue '{iid}' references unknown affected target ({atype}, {aid}).", iid)
        if not is_valid_iso_date(iss.get("availableOn")):
            err(f"Issue '{iid}' has invalid availableOn {iss.get('availableOn')!r}.", iid)
        for sref in iss.get("sourceRefs") or []:
            if sref not in sources_by_id:
                err(f"Issue '{iid}' references unknown sourceRef '{sref}'.", iid)

    if errors:
        raise EntityRelationshipError(
            f"Snapshot validation failed with {len(errors)} error(s):\n  - " + "\n  - ".join(errors),
            code="snapshot_validation_failed",
        )
    return []


# ============================================================================
# Bitemporal Selection & Pure Query Functions (§4 & §5)
# ============================================================================

def _resolve_revisions(
    items: list[dict[str, Any]],
    *,
    id_field: str,
    as_of: str,
    known_by: str,
    visible_source_ids: set[str],
    all_source_ids: set[str],
    is_observation: bool = False,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Select active revisions under (asOf, knownBy); return (active, held)."""
    by_fact: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for it in items:
        by_fact[str(it[id_field])].append(it)

    active: list[dict[str, Any]] = []
    held: list[dict[str, Any]] = []

    for fact_id in sorted(by_fact.keys()):
        revs = by_fact[fact_id]
        # 1. Knowledge cutoff gating (item availableOn <= knownBy AND all cited sources available <= knownBy)
        visible_revs: list[dict[str, Any]] = []
        missing_source_revs: list[tuple[dict[str, Any], list[str]]] = []
        for r in revs:
            if str(r.get("availableOn") or "") > known_by:
                continue
            srefs = list(r.get("sourceRefs") or [])
            missing_totally = [s for s in srefs if s not in all_source_ids]
            if missing_totally:
                missing_source_revs.append((r, missing_totally))
                continue
            if any(s not in visible_source_ids for s in srefs):
                continue
            visible_revs.append(r)

        if not visible_revs:
            if missing_source_revs:
                r0, mrefs = missing_source_revs[0]
                held.append(
                    {
                        "factType": "observation" if is_observation else "assertion",
                        "factId": fact_id,
                        "subject": r0.get("subject"),
                        "object": r0.get("object"),
                        "governingInstrumentId": r0.get("governingInstrumentId"),
                        "balanceKey": r0.get("balanceKey"),
                        "revisionId": r0.get("revisionId"),
                        "reasonCode": "missing_required_source",
                        "reason": f"Required source reference(s) missing from snapshot: {', '.join(mrefs)}.",
                    }
                )
            continue

        # 2 & 3. Distinct bitemporal rules for interval assertions vs point-in-time observations:
        # - Assertions: apply supersession FIRST across knownBy-visible revisions (so a disclosed termination
        #   revision r2 supersedes r1), THEN test economic validity (effectiveFrom <= asOf < effectiveTo).
        # - Observations: filter observedOn <= asOf FIRST (so a later-dated draw like Dec 18 does not hide
        #   an earlier economic balance on Dec 17), THEN apply supersession / latest observedOn.
        if is_observation:
            econ_eligible = [r for r in visible_revs if str(r.get("observedOn") or "") <= as_of]
            if not econ_eligible:
                continue
            superseded_ids = {str(r["supersedesRevisionId"]) for r in econ_eligible if r.get("supersedesRevisionId")}
            leaves = [r for r in econ_eligible if str(r["revisionId"]) not in superseded_ids]
            if len(leaves) == 1:
                active.append(leaves[0])
            elif len(leaves) > 1:
                max_obs = max(str(r.get("observedOn") or "") for r in leaves)
                latest = [r for r in leaves if str(r.get("observedOn") or "") == max_obs]
                if len(latest) == 1:
                    active.append(latest[0])
                else:
                    held.append(
                        {
                            "factType": "observation",
                            "factId": fact_id,
                            "subject": latest[0].get("subject"),
                            "balanceKey": latest[0].get("balanceKey"),
                            "revisionIds": sorted(str(r["revisionId"]) for r in latest),
                            "reasonCode": "conflicting_competing_revisions",
                            "reason": f"Multiple equally applicable observation revisions exist for '{fact_id}' on {max_obs}.",
                        }
                    )
        else:
            superseded_ids = {str(r["supersedesRevisionId"]) for r in visible_revs if r.get("supersedesRevisionId")}
            leaves = [r for r in visible_revs if str(r["revisionId"]) not in superseded_ids]
            if len(leaves) > 1:
                held.append(
                    {
                        "factType": "assertion",
                        "factId": fact_id,
                        "subject": leaves[0].get("subject"),
                        "object": leaves[0].get("object"),
                        "governingInstrumentId": leaves[0].get("governingInstrumentId"),
                        "revisionIds": sorted(str(r["revisionId"]) for r in leaves),
                        "reasonCode": "conflicting_competing_revisions",
                        "reason": f"Multiple competing active revisions exist for assertion '{fact_id}'.",
                    }
                )
            elif len(leaves) == 1:
                r = leaves[0]
                eff_from = str(r.get("effectiveFrom") or "")
                eff_to = r.get("effectiveTo")
                if eff_from <= as_of and (eff_to is None or as_of < str(eff_to)):
                    active.append(r)

    return active, held


def _select_state(
    snapshot: dict[str, Any],
    *,
    as_of: str | None = None,
    known_by: str | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    sel_as_of = str(as_of or snapshot.get("asOf") or "")
    sel_known_by = str(known_by or snapshot.get("knownBy") or "")
    if not is_valid_iso_date(sel_as_of) or not is_valid_iso_date(sel_known_by):
        return None, {"code": "invalid_date", "message": f"Invalid ISO date: asOf={sel_as_of!r}, knownBy={sel_known_by!r}."}
    if sel_as_of > sel_known_by:
        return None, {
            "code": "invalid_date_range",
            "message": f"asOf ({sel_as_of}) must be <= knownBy ({sel_known_by}); future scenarios belong outside historical queries.",
        }

    all_sources = {s["sourceId"]: s for s in (snapshot.get("sources") or [])}
    vis_sources = {sid: s for sid, s in all_sources.items() if str(s.get("availableOn") or "") <= sel_known_by}
    vis_source_ids = set(vis_sources.keys())
    all_source_ids = set(all_sources.keys())

    active_asr, held_asr = _resolve_revisions(
        snapshot.get("assertions") or [],
        id_field="assertionId",
        as_of=sel_as_of,
        known_by=sel_known_by,
        visible_source_ids=vis_source_ids,
        all_source_ids=all_source_ids,
        is_observation=False,
    )
    active_obs, held_obs = _resolve_revisions(
        snapshot.get("observations") or [],
        id_field="observationId",
        as_of=sel_as_of,
        known_by=sel_known_by,
        visible_source_ids=vis_source_ids,
        all_source_ids=all_source_ids,
        is_observation=True,
    )

    # Check competing balanceKey conflicts across distinct observationIds at the same latest observedOn (T05)
    by_bkey: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for o in active_obs:
        bk = o.get("balanceKey")
        if bk:
            by_bkey[str(bk)].append(o)
    conflicted_obs_ids: set[str] = set()
    for bk, olist in by_bkey.items():
        if len(olist) <= 1:
            continue
        max_dt = max(str(o.get("observedOn") or "") for o in olist)
        at_max = [o for o in olist if str(o.get("observedOn") or "") == max_dt]
        distinct_vals = {
            (o.get("amountStatus"), str(Decimal(str(o["value"]))) if is_finite_number(o.get("value")) else None)
            for o in at_max
        }
        if len(distinct_vals) > 1:
            for o in at_max:
                conflicted_obs_ids.add(str(o["observationId"]))
            held_obs.append(
                {
                    "factType": "balance",
                    "balanceKey": bk,
                    "observationIds": sorted(str(o["observationId"]) for o in at_max),
                    "reasonCode": "conflicting_balance_observations",
                    "reason": f"Conflicting balance observations on balanceKey '{bk}' at {max_dt}; held pending reconciliation.",
                }
            )
    if conflicted_obs_ids:
        active_obs = [o for o in active_obs if str(o["observationId"]) not in conflicted_obs_ids]

    vis_mappings = [
        m for m in (snapshot.get("mappings") or [])
        if str(m.get("availableOn") or "") <= sel_known_by
        and all(s in vis_source_ids for s in (m.get("sourceRefs") or []))
    ]
    vis_issues = [
        i for i in (snapshot.get("issues") or [])
        if str(i.get("availableOn") or "") <= sel_known_by
        and all(s in vis_source_ids for s in (i.get("sourceRefs") or []))
    ]

    return {
        "asOf": sel_as_of,
        "knownBy": sel_known_by,
        "groups": {g["groupId"]: g for g in (snapshot.get("groups") or [])},
        "entities": {e["entityId"]: e for e in (snapshot.get("entities") or [])},
        "instruments": {i["instrumentId"]: i for i in (snapshot.get("instruments") or [])},
        "obligations": {o["obligationId"]: o for o in (snapshot.get("obligations") or [])},
        "sources": vis_sources,
        "assertions": active_asr,
        "observations": active_obs,
        "mappings": vis_mappings,
        "issues": vis_issues,
        "held": held_asr + held_obs,
        "versions": {
            "schemaVersion": snapshot.get("schemaVersion"),
            "registryVersion": snapshot.get("registryVersion"),
            "sourceVersions": snapshot.get("sourceVersions"),
        },
        "methodologyReferences": snapshot.get("methodologyReferences") or {},
        "modelProfileCrosswalk": snapshot.get("modelProfileCrosswalk") or [],
    }, None


def _envelope(
    query: str,
    scope: dict[str, Any],
    as_of: str,
    known_by: str,
    versions: dict[str, Any],
    *,
    status: str = "ok",
    error: dict[str, Any] | None = None,
    records: Any = None,
    unresolved: list[Any] | None = None,
    held: list[Any] | None = None,
    issues: list[Any] | None = None,
    limitations: list[str] | None = None,
    evidence_refs: list[dict[str, Any]] | None = None,
    match_paths: list[list[str]] | None = None,
) -> dict[str, Any]:
    return {
        "query": query,
        "scope": scope,
        "asOf": as_of,
        "knownBy": known_by,
        "versions": versions,
        "status": status,
        "error": error,
        "records": records,
        "unresolved": unresolved or [],
        "held": held or [],
        "issues": issues or [],
        "limitations": limitations or [],
        "evidenceRefs": evidence_refs or [],
        "matchPaths": match_paths or [],
    }


def _collect_sources(source_ids: set[str], vis_sources: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    return [vis_sources[sid] for sid in sorted(source_ids) if sid in vis_sources]


def _resolve_redirect(snapshot: dict[str, Any], target_id: str) -> str:
    rmap = {str(r["fromId"]): str(r["toId"]) for r in (snapshot.get("redirects") or []) if isinstance(r, dict)}
    cur = target_id
    seen: set[str] = set()
    while cur in rmap and cur not in seen:
        seen.add(cur)
        cur = rmap[cur]
    return cur


def group_context(
    snapshot: dict[str, Any],
    group_id: str,
    *,
    as_of: str | None = None,
    known_by: str | None = None,
) -> dict[str, Any]:
    state, err = _select_state(snapshot, as_of=as_of, known_by=known_by)
    if err:
        return _envelope("groupContext", {"groupId": group_id}, str(as_of or ""), str(known_by or ""), {}, status="error", error=err)
    assert state is not None

    grp = state["groups"].get(group_id)
    if not grp:
        return _envelope(
            "groupContext",
            {"groupId": group_id},
            state["asOf"],
            state["knownBy"],
            state["versions"],
            status="error",
            error={"code": "unknown_id", "message": f"Unknown groupId '{group_id}' (refusing to broaden scope)."},
        )

    member_ids = sorted(set(grp.get("memberEntityIds") or []))
    member_set = set(member_ids)
    member_entities = [state["entities"][eid] for eid in member_ids if eid in state["entities"]]

    # Find instruments and obligations connected to member entities (with explicit match path per match!)
    ins_reasons: dict[str, list[dict[str, Any]]] = defaultdict(list)
    match_paths: list[list[str]] = []
    used_sources: set[str] = set()

    for asr in state["assertions"]:
        if asr["predicate"] == "member_of":
            continue
        subj = asr["subject"]
        obj = asr["object"]
        if subj["type"] == "entity" and subj["id"] in member_set:
            if obj["type"] == "instrument":
                ins_reasons[obj["id"]].append({"entityId": subj["id"], "predicate": asr["predicate"], "capacity": asr.get("capacity"), "assertionId": asr["assertionId"]})
                match_paths.append([group_id, subj["id"], asr["predicate"], obj["id"]])
                used_sources.update(asr.get("sourceRefs") or [])
            elif obj["type"] == "obligation":
                obl = state["obligations"].get(obj["id"])
                if obl:
                    ins_id = obl["instrumentId"]
                    ins_reasons[ins_id].append({"entityId": subj["id"], "predicate": asr["predicate"], "obligationId": obj["id"], "capacity": asr.get("capacity"), "assertionId": asr["assertionId"]})
                    match_paths.append([group_id, subj["id"], asr["predicate"], obj["id"], ins_id])
                    used_sources.update(asr.get("sourceRefs") or [])

    connected_instruments = []
    for iid in sorted(ins_reasons.keys()):
        ins = state["instruments"].get(iid)
        if not ins:
            continue
        # Only include instruments whose governing sources are visible by knownBy
        gov_refs = ins.get("governingSourceRefs") or []
        if gov_refs and not any(s in state["sources"] for s in gov_refs):
            continue
        used_sources.update(gov_refs)
        connected_instruments.append(
            {
                "instrumentId": iid,
                "kind": ins["kind"],
                "label": ins["label"],
                "dealIds": ins.get("dealIds") or [],
                "modelProfileIds": ins.get("modelProfileIds") or [],
                "matchedVia": sorted(ins_reasons[iid], key=lambda x: (x["entityId"], x["predicate"], x["assertionId"])),
            }
        )

    # Scoped mappings (resolved vs unresolved) related to this group's instruments or cohort borrower
    group_ins_set = {x["instrumentId"] for x in connected_instruments}
    resolved_mappings = []
    unresolved_mappings = []
    for m in state["mappings"]:
        is_group_bdc = (m["dataset"] == "bdc_private_credit" and group_id == "coreweave")
        is_group_deal = (m.get("targetId") in group_ins_set)
        if not (is_group_bdc or is_group_deal):
            continue
        used_sources.update(m.get("sourceRefs") or [])
        if m["resolution"] == "confirmed":
            resolved_mappings.append(m)
        else:
            unresolved_mappings.append(m)

    rel_issues = [
        i for i in state["issues"]
        if (i["affectedType"] == "group" and i["affectedId"] == group_id)
        or (i["affectedType"] == "instrument" and i["affectedId"] in group_ins_set)
        or (i["affectedType"] == "mapping" and i["affectedId"] in {m["mappingId"] for m in unresolved_mappings})
    ]
    for iss in rel_issues:
        used_sources.update(iss.get("sourceRefs") or [])

    limitations = [
        "Group context is for discovery only; a research grouping has no capacity to owe money or guarantee debt.",
        "No consolidated debt figure or universal totalExposure is computed across distinct legal entities or mixed measures.",
    ]
    status = "partial" if (unresolved_mappings or rel_issues) else "ok"
    return _envelope(
        "groupContext",
        {"groupId": group_id, "authority": grp.get("authority")},
        state["asOf"],
        state["knownBy"],
        state["versions"],
        status=status,
        records={
            "group": grp,
            "memberEntities": member_entities,
            "instruments": connected_instruments,
            "counts": {
                "memberEntities": len(member_entities),
                "instruments": len(connected_instruments),
                "resolvedMappings": len(resolved_mappings),
                "unresolvedMappings": len(unresolved_mappings),
            },
            "resolvedMappings": resolved_mappings,
        },
        unresolved=unresolved_mappings,
        held=state["held"],
        issues=rel_issues,
        limitations=limitations,
        evidence_refs=_collect_sources(used_sources, state["sources"]),
        match_paths=sorted(match_paths),
    )


def entity_roles(
    snapshot: dict[str, Any],
    entity_id: str,
    *,
    as_of: str | None = None,
    known_by: str | None = None,
) -> dict[str, Any]:
    state, err = _select_state(snapshot, as_of=as_of, known_by=known_by)
    if err:
        return _envelope("entityRoles", {"entityId": entity_id}, str(as_of or ""), str(known_by or ""), {}, status="error", error=err)
    assert state is not None

    canonical_id = _resolve_redirect(snapshot, entity_id)
    ent = state["entities"].get(canonical_id)
    if not ent:
        return _envelope(
            "entityRoles",
            {"entityId": entity_id},
            state["asOf"],
            state["knownBy"],
            state["versions"],
            status="error",
            error={"code": "unknown_id", "message": f"Unknown entityId '{entity_id}' (refusing to fallback to group)."},
        )

    direct_roles: list[dict[str, Any]] = []
    group_memberships: list[str] = []
    related_context: list[dict[str, Any]] = []
    used_sources: set[str] = set()
    match_paths: list[list[str]] = []

    for asr in state["assertions"]:
        subj, obj, pred = asr["subject"], asr["object"], asr["predicate"]
        if subj["type"] == "entity" and subj["id"] == canonical_id:
            if pred == "member_of":
                group_memberships.append(obj["id"])
                continue
            if pred == "owns_interest_in":
                related_context.append(
                    {
                        "relation": "owns_interest_in",
                        "direction": "outgoing",
                        "relatedEntityId": obj["id"],
                        "relatedLegalName": (state["entities"].get(obj["id"]) or {}).get("legalName"),
                        "capacity": asr.get("capacity"),
                        "scope": asr.get("scope"),
                        "assertionId": asr["assertionId"],
                        "revisionId": asr["revisionId"],
                        "note": "Ownership context only; never establishes payment recourse or expands direct roles.",
                    }
                )
                used_sources.update(asr.get("sourceRefs") or [])
                continue

            role_entry = {
                "assertionId": asr["assertionId"],
                "revisionId": asr["revisionId"],
                "predicate": pred,
                "capacity": asr.get("capacity"),
                "objectType": obj["type"],
                "objectId": obj["id"],
                "governingInstrumentId": asr.get("governingInstrumentId"),
                "instrumentId": (
                    obj["id"]
                    if obj["type"] == "instrument"
                    else (state["obligations"].get(obj["id"]) or {}).get("instrumentId")
                ),
                "evidenceStatus": asr["evidenceStatus"],
                "operativeStatus": asr["operativeStatus"],
                "reviewStatus": asr["reviewStatus"],
                "scope": asr.get("scope"),
                "effectiveFrom": asr.get("effectiveFrom"),
                "effectiveTo": asr.get("effectiveTo"),
                "availableOn": asr.get("availableOn"),
                "sourceRefs": asr.get("sourceRefs") or [],
                "limitations": asr.get("limitations") or [],
            }
            direct_roles.append(role_entry)
            used_sources.update(asr.get("sourceRefs") or [])
            match_paths.append([canonical_id, pred, obj["id"]])
        elif obj["type"] == "entity" and obj["id"] == canonical_id and pred == "owns_interest_in":
            related_context.append(
                {
                    "relation": "owned_by",
                    "direction": "incoming",
                    "relatedEntityId": subj["id"],
                    "relatedLegalName": (state["entities"].get(subj["id"]) or {}).get("legalName"),
                    "capacity": asr.get("capacity"),
                    "scope": asr.get("scope"),
                    "assertionId": asr["assertionId"],
                    "revisionId": asr["revisionId"],
                    "note": "Ownership context only; never implies parent or owner guarantee.",
                }
            )
            used_sources.update(asr.get("sourceRefs") or [])

    # Also list same-group companies as strictly separated context (zero automatic expansion!)
    for gid in sorted(set(group_memberships)):
        grp = state["groups"].get(gid)
        if not grp:
            continue
        for other_id in grp.get("memberEntityIds") or []:
            if other_id != canonical_id and other_id in state["entities"]:
                related_context.append(
                    {
                        "relation": "same_research_group_context",
                        "groupId": gid,
                        "relatedEntityId": other_id,
                        "relatedLegalName": state["entities"][other_id]["legalName"],
                        "note": "Same discovery group only; roles of related companies are NEVER attributed to this entity.",
                    }
                )

    rel_held = [
        h for h in state["held"]
        if (isinstance(h.get("subject"), dict) and h["subject"].get("type") == "entity" and h["subject"].get("id") == canonical_id)
        or (h.get("factId") in {r["assertionId"] for r in direct_roles})
    ]
    rel_issues = [i for i in state["issues"] if i["affectedType"] == "entity" and i["affectedId"] == canonical_id]
    limitations = [
        "Direct roles reflect only documented legal assertions naming this exact legal entity; related group companies are listed separately as non-legal context without automatic expansion.",
        "Absence of returned support or borrowing records does not establish absence of unmodeled obligations outside pilot scope.",
    ]
    if any(r["reviewStatus"] == "proposed" for r in direct_roles):
        limitations.append("Includes assertions tagged reviewStatus='proposed' pending Dave's review.")

    status = "held" if rel_held else ("partial" if rel_issues else "ok")
    return _envelope(
        "entityRoles",
        {"entityId": canonical_id, "requestedId": entity_id},
        state["asOf"],
        state["knownBy"],
        state["versions"],
        status=status,
        records={
            "entity": ent,
            "groups": sorted(set(group_memberships)),
            "directRoles": sorted(direct_roles, key=lambda x: (str(x.get("instrumentId") or ""), x["predicate"], x["assertionId"])),
            "relatedCompanyContext": sorted(related_context, key=lambda x: (x["relation"], str(x.get("relatedEntityId") or ""))),
        },
        unresolved=[],
        held=rel_held,
        issues=rel_issues,
        limitations=limitations,
        evidence_refs=_collect_sources(used_sources, state["sources"]),
        match_paths=sorted(match_paths),
    )


def instrument_context(
    snapshot: dict[str, Any],
    instrument_id: str,
    *,
    as_of: str | None = None,
    known_by: str | None = None,
) -> dict[str, Any]:
    state, err = _select_state(snapshot, as_of=as_of, known_by=known_by)
    if err:
        return _envelope("instrumentContext", {"instrumentId": instrument_id}, str(as_of or ""), str(known_by or ""), {}, status="error", error=err)
    assert state is not None

    ins = state["instruments"].get(instrument_id)
    if not ins:
        return _envelope(
            "instrumentContext",
            {"instrumentId": instrument_id},
            state["asOf"],
            state["knownBy"],
            state["versions"],
            status="error",
            error={"code": "unknown_id", "message": f"Unknown instrumentId '{instrument_id}'."},
        )

    # Check if instrument itself is publicly known by knownBy
    gov_refs = list(ins.get("governingSourceRefs") or [])
    if gov_refs and not any(s in state["sources"] for s in gov_refs):
        return _envelope(
            "instrumentContext",
            {"instrumentId": instrument_id},
            state["asOf"],
            state["knownBy"],
            state["versions"],
            status="partial",
            records={"instrument": None, "note": "Instrument not yet publicly disclosed as of knownBy."},
            limitations=[f"No governing public source for '{instrument_id}' was available on or before {state['knownBy']}."],
        )

    used_sources: set[str] = set(s for s in gov_refs if s in state["sources"])
    match_paths: list[list[str]] = []

    # Direct obligations of this instrument (and child support agreements referencing it as parentInstrumentId)
    child_ins_ids = {
        iid for iid, obj in state["instruments"].items()
        if obj.get("parentInstrumentId") == instrument_id
        and (not obj.get("governingSourceRefs") or any(s in state["sources"] for s in obj["governingSourceRefs"]))
    }
    scoped_ins_ids = {instrument_id} | child_ins_ids

    ins_obligations = [
        o for o in state["obligations"].values()
        if o["instrumentId"] in scoped_ins_ids
        and (not o.get("sourceRefs") or any(s in state["sources"] for s in o["sourceRefs"]))
    ]
    ins_obligations.sort(key=lambda x: x["obligationId"])
    ins_obl_ids = {o["obligationId"] for o in ins_obligations}
    for o in ins_obligations:
        used_sources.update(s for s in (o.get("sourceRefs") or []) if s in state["sources"])

    # Parties by capacity & scoped support
    parties_by_role: dict[str, list[dict[str, Any]]] = defaultdict(list)
    scoped_support: list[dict[str, Any]] = []
    confirmed_holdings: list[dict[str, Any]] = []

    for asr in state["assertions"]:
        subj, obj, pred = asr["subject"], asr["object"], asr["predicate"]
        matches_ins = (obj["type"] == "instrument" and obj["id"] in scoped_ins_ids)
        matches_obl = (obj["type"] == "obligation" and obj["id"] in ins_obl_ids)
        if not (matches_ins or matches_obl):
            continue
        ent = state["entities"].get(subj["id"]) if subj["type"] == "entity" else None
        entry = {
            "assertionId": asr["assertionId"],
            "revisionId": asr["revisionId"],
            "entityId": subj["id"],
            "legalName": ent["legalName"] if ent else subj["id"],
            "predicate": pred,
            "capacity": asr.get("capacity"),
            "objectType": obj["type"],
            "objectId": obj["id"],
            "governingInstrumentId": asr.get("governingInstrumentId"),
            "evidenceStatus": asr["evidenceStatus"],
            "operativeStatus": asr["operativeStatus"],
            "reviewStatus": asr["reviewStatus"],
            "scope": asr.get("scope"),
            "effectiveFrom": asr.get("effectiveFrom"),
            "effectiveTo": asr.get("effectiveTo"),
            "availableOn": asr.get("availableOn"),
            "sourceRefs": asr.get("sourceRefs") or [],
            "limitations": asr.get("limitations") or [],
        }
        if pred == "holds_position_in":
            entry["mappingId"] = asr.get("mappingId")
            entry["positionMeta"] = asr.get("positionMeta")
            confirmed_holdings.append(entry)
        elif pred in SUPPORT_PREDICATES:
            scoped_support.append(entry)
            parties_by_role[pred].append(entry)
        else:
            parties_by_role[pred].append(entry)
        used_sources.update(asr.get("sourceRefs") or [])
        match_paths.append([instrument_id, pred, subj["id"]])

    # Observations scoped to this instrument (keyed by measure & balanceKey — NEVER multiplied across parties!)
    ins_obs = [
        o for o in state["observations"]
        if o["subject"]["type"] == "instrument" and o["subject"]["id"] in scoped_ins_ids
    ]
    ins_obs.sort(key=lambda x: (x["measure"], x["observationId"]))
    amounts_by_measure: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for o in ins_obs:
        amounts_by_measure[o["measure"]].append(o)
        used_sources.update(o.get("sourceRefs") or [])

    # Model profile crosswalk (navigation only!)
    model_links = [
        mp for mp in state["modelProfileCrosswalk"]
        if mp.get("instrumentId") == instrument_id
    ]

    # Connected unresolved items (e.g. DDTL_VV_550 unresolved BDC rows when querying ins-crwv-ddtl-55)
    unresolved_items = []
    for m in state["mappings"]:
        if m["resolution"] == "confirmed":
            continue
        if instrument_id == "ins-crwv-ddtl-55" and m.get("cohort") == "DDTL_VV_550":
            unresolved_items.append(m)
            used_sources.update(m.get("sourceRefs") or [])

    rel_held = [
        h for h in state["held"]
        if (h.get("balanceKey") and any(str(h["balanceKey"]).startswith(f"{sid}|") for sid in scoped_ins_ids))
        or (h.get("governingInstrumentId") in scoped_ins_ids)
        or (isinstance(h.get("object"), dict) and ((h["object"].get("type") == "instrument" and h["object"].get("id") in scoped_ins_ids) or (h["object"].get("type") == "obligation" and h["object"].get("id") in ins_obl_ids)))
        or (isinstance(h.get("subject"), dict) and h["subject"].get("type") == "instrument" and h["subject"].get("id") in scoped_ins_ids)
    ]
    rel_issues = [
        i for i in state["issues"]
        if (i["affectedType"] == "instrument" and i["affectedId"] in scoped_ins_ids)
        or (i["affectedType"] == "mapping" and i["affectedId"] in {m["mappingId"] for m in unresolved_items})
    ]
    for iss in rel_issues:
        used_sources.update(iss.get("sourceRefs") or [])

    limitations = [
        "Amounts are reported strictly by measure, balanceKey, and observation date; guarantees, co-borrowers, and lender slices never multiply facility principal.",
    ]
    if model_links:
        limitations.append("Linked model profiles are navigation references only; modeled funding requirements and scenario assumptions never establish legal obligations or actual cash flows.")
    if instrument_id == "fac-wulf-2026-revolver-400m":
        limitations.append("Google LLC Hawesville lease credit support does NOT apply to TeraWulf Inc.'s corporate revolving credit facility.")

    status = "held" if rel_held else ("partial" if (unresolved_items or rel_issues) else "ok")
    return _envelope(
        "instrumentContext",
        {"instrumentId": instrument_id},
        state["asOf"],
        state["knownBy"],
        state["versions"],
        status=status,
        records={
            "instrument": ins,
            "childInstruments": [state["instruments"][cid] for cid in sorted(child_ins_ids)],
            "obligations": ins_obligations,
            "partiesByRole": {k: sorted(v, key=lambda x: (x["entityId"], x["assertionId"])) for k, v in sorted(parties_by_role.items())},
            "scopedSupport": sorted(scoped_support, key=lambda x: (x["predicate"], x["entityId"], x["assertionId"])),
            "amountsByMeasure": dict(sorted(amounts_by_measure.items())),
            "confirmedHoldings": sorted(confirmed_holdings, key=lambda x: (x["entityId"], x["assertionId"])),
            "modelProfiles": model_links,
        },
        unresolved=unresolved_items,
        held=rel_held,
        issues=rel_issues,
        limitations=limitations,
        evidence_refs=_collect_sources(used_sources, state["sources"]),
        match_paths=sorted(match_paths),
    )


def position_resolution(
    snapshot: dict[str, Any],
    position_key: str,
    *,
    as_of: str | None = None,
    known_by: str | None = None,
) -> dict[str, Any]:
    state, err = _select_state(snapshot, as_of=as_of, known_by=known_by)
    if err:
        return _envelope("positionResolution", {"positionKey": position_key}, str(as_of or ""), str(known_by or ""), {}, status="error", error=err)
    assert state is not None

    mp = next((m for m in state["mappings"] if m.get("positionKey") == position_key), None)
    if not mp:
        # Check if it exists in full snapshot but after knownBy
        exists_later = any(m.get("positionKey") == position_key for m in (snapshot.get("mappings") or []))
        if exists_later:
            return _envelope(
                "positionResolution",
                {"positionKey": position_key},
                state["asOf"],
                state["knownBy"],
                state["versions"],
                status="partial",
                records=None,
                limitations=[f"Position '{position_key}' was not yet publicly filed on or before knownBy={state['knownBy']}."],
            )
        return _envelope(
            "positionResolution",
            {"positionKey": position_key},
            state["asOf"],
            state["knownBy"],
            state["versions"],
            status="error",
            error={"code": "unknown_id", "message": f"Unknown namespaced positionKey '{position_key}'."},
        )

    pos_obs = [
        o for o in state["observations"]
        if isinstance(o.get("positionMeta"), dict) and o["positionMeta"].get("positionKey") == position_key
    ]
    pos_obs.sort(key=lambda x: x["measure"])
    obs_by_measure = {o["measure"]: o for o in pos_obs}

    used_sources = set(mp.get("sourceRefs") or [])
    for o in pos_obs:
        used_sources.update(o.get("sourceRefs") or [])

    rel_issues = [i for i in state["issues"] if i["affectedType"] == "mapping" and i["affectedId"] == mp["mappingId"]]
    for iss in rel_issues:
        used_sources.update(iss.get("sourceRefs") or [])

    cohort = mp.get("cohort")
    cohort_ref = state["methodologyReferences"].get(f"bdc_population_v1:{cohort}:{mp.get('period')}")

    unresolved = [mp] if mp["resolution"] != "confirmed" else []
    status = "ok" if mp["resolution"] == "confirmed" else ("held" if mp["resolution"] == "conflict" else "partial")
    limitations = [
        "Analytical cohort membership (bdc_population_v1) is strictly separate from legal facility attribution.",
    ]
    if mp.get("candidatesRedacted"):
        limitations.append("Unconfirmed candidate instrument IDs are withheld from the public snapshot; inspect via offline analyst --ledger mode.")

    return _envelope(
        "positionResolution",
        {"positionKey": position_key},
        state["asOf"],
        state["knownBy"],
        state["versions"],
        status=status,
        records={
            "positionKey": position_key,
            "sourcePositionId": mp["sourceKey"],
            "period": mp["period"],
            "holderEntityId": mp["holderEntityId"],
            "holderFund": mp["holderFund"],
            "holderVehicle": mp["holderVehicle"],
            "holdingBasis": mp["holdingBasis"],
            "jvOwnershipPct": mp["jvOwnershipPct"],
            "rawSpv": mp["rawLabel"],
            "reportedSpreadBps": mp["reportedSpreadBps"],
            "reportedMaturity": mp["reportedMaturity"],
            "cohort": cohort,
            "comparisonEligible": mp["comparisonEligible"],
            "comparisonExclusionReason": mp["comparisonExclusionReason"],
            "cohortMethodologyRef": cohort_ref,
            "resolution": mp["resolution"],
            "reviewStatus": mp["reviewStatus"],
            "targetType": mp["targetType"],
            "targetId": mp["targetId"],
            "candidateIds": mp.get("candidateIds") or [],
            "candidatesRedacted": bool(mp.get("candidatesRedacted")),
            "reason": mp["reason"],
            "observations": obs_by_measure,
        },
        unresolved=unresolved,
        held=[],
        issues=rel_issues,
        limitations=limitations,
        evidence_refs=_collect_sources(used_sources, state["sources"]),
        match_paths=[[position_key, mp["mappingId"], mp["targetId"] or mp["resolution"]]],
    )


def explain(
    snapshot: dict[str, Any],
    assertion_id: str,
    revision_id: str | None = None,
    *,
    as_of: str | None = None,
    known_by: str | None = None,
) -> dict[str, Any]:
    state, err = _select_state(snapshot, as_of=as_of, known_by=known_by)
    if err:
        return _envelope("explain", {"assertionId": assertion_id, "revisionId": revision_id}, str(as_of or ""), str(known_by or ""), {}, status="error", error=err)
    assert state is not None

    all_revs = [
        a for a in (snapshot.get("assertions") or [])
        if a.get("assertionId") == assertion_id
        and str(a.get("availableOn") or "") <= state["knownBy"]
        and all(s in state["sources"] for s in (a.get("sourceRefs") or []))
    ]
    if not all_revs:
        return _envelope(
            "explain",
            {"assertionId": assertion_id, "revisionId": revision_id},
            state["asOf"],
            state["knownBy"],
            state["versions"],
            status="error",
            error={"code": "unknown_id", "message": f"Assertion '{assertion_id}' not found or not publicly available by {state['knownBy']}."},
        )

    target = None
    if revision_id:
        target = next((a for a in all_revs if a.get("revisionId") == revision_id), None)
        if not target:
            return _envelope(
                "explain",
                {"assertionId": assertion_id, "revisionId": revision_id},
                state["asOf"],
                state["knownBy"],
                state["versions"],
                status="error",
                error={"code": "unknown_id", "message": f"Revision '{revision_id}' of assertion '{assertion_id}' not visible by {state['knownBy']}."},
            )
    else:
        active_hit = next((a for a in state["assertions"] if a["assertionId"] == assertion_id), None)
        target = active_hit or all_revs[-1]

    # Visible supersession chain only (never leak future superseding revisions!)
    superseded_by = [
        a["revisionId"] for a in all_revs if a.get("supersedesRevisionId") == target["revisionId"]
    ]
    used_sources = set(target.get("sourceRefs") or [])
    return _envelope(
        "explain",
        {"assertionId": assertion_id, "revisionId": target["revisionId"]},
        state["asOf"],
        state["knownBy"],
        state["versions"],
        status="ok",
        records={
            "assertion": target,
            "supersedesRevisionId": target.get("supersedesRevisionId"),
            "visibleSupersededBy": sorted(superseded_by),
            "rationale": target.get("rationale"),
            "evidenceStatus": target.get("evidenceStatus"),
            "operativeStatus": target.get("operativeStatus"),
            "reviewStatus": target.get("reviewStatus"),
            "dates": {
                "effectiveFrom": target.get("effectiveFrom"),
                "effectiveTo": target.get("effectiveTo"),
                "availableOn": target.get("availableOn"),
                "recordedOn": target.get("recordedOn"),
                "reviewedThrough": target.get("reviewedThrough"),
            },
        },
        unresolved=[],
        held=[],
        issues=[],
        limitations=list(target.get("limitations") or []),
        evidence_refs=_collect_sources(used_sources, state["sources"]),
        match_paths=[[assertion_id, target["revisionId"]]],
    )


def sum_measure_by_balance_key(
    observations: list[dict[str, Any]],
    *,
    measure: str,
    currency: str = "USD",
    parent_child_map: dict[str, str | None] | None = None,
) -> dict[str, Any]:
    """Strict non-double-counting Decimal summation across distinct balanceKeys (§5, T20)."""
    matched = [o for o in observations if o.get("measure") == measure and o.get("currency") == currency]
    if not matched:
        return {
            "measure": measure,
            "currency": currency,
            "status": "empty",
            "total": None,
            "includedBalanceKeys": [],
            "missingBalanceKeys": [],
            "reason": f"No observations for measure '{measure}' ({currency}).",
        }

    # Check mixed units or parent+tranche overlap
    units = {o.get("unit") for o in matched}
    if len(units) > 1:
        return {
            "measure": measure,
            "currency": currency,
            "status": "suppressed_mixed_units",
            "total": None,
            "includedBalanceKeys": [],
            "missingBalanceKeys": [],
            "reason": f"Refusing to sum mixed units: {sorted(str(u) for u in units)}.",
        }
    if parent_child_map:
        subj_ids = {o["subject"]["id"] for o in matched if o["subject"]["type"] == "instrument"}
        for sid in subj_ids:
            pid = parent_child_map.get(sid)
            if pid and pid in subj_ids:
                return {
                    "measure": measure,
                    "currency": currency,
                    "status": "suppressed_overlap",
                    "total": None,
                    "includedBalanceKeys": [],
                    "missingBalanceKeys": [],
                    "reason": f"Refusing to sum overlapping parent instrument '{pid}' and child instrument '{sid}'.",
                }

    # Deduplicate by balanceKey (counting each economic balance once)
    by_bk: dict[str, dict[str, Any]] = {}
    for o in matched:
        bk = str(o.get("balanceKey") or o["observationId"])
        if bk not in by_bk or str(o.get("observedOn") or "") > str(by_bk[bk].get("observedOn") or ""):
            by_bk[bk] = o

    missing = [bk for bk, o in sorted(by_bk.items()) if o.get("amountStatus") != "known"]
    if missing:
        known_sum = sum((Decimal(str(o["value"])) for bk, o in by_bk.items() if bk not in missing), Decimal("0"))
        return {
            "measure": measure,
            "currency": currency,
            "unit": next(iter(units)),
            "status": "incomplete",
            "total": None,
            "verifiedSubtotal": float(known_sum.quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)),
            "verifiedCount": len(by_bk) - len(missing),
            "totalCount": len(by_bk),
            "includedBalanceKeys": sorted(bk for bk in by_bk if bk not in missing),
            "missingBalanceKeys": missing,
            "reason": f"Incomplete total suppressed to null ({len(missing)} of {len(by_bk)} balances unconfirmed/non-known).",
        }

    total_dec = sum((Decimal(str(o["value"])) for o in by_bk.values()), Decimal("0"))
    return {
        "measure": measure,
        "currency": currency,
        "unit": next(iter(units)),
        "status": "ok",
        "total": float(total_dec.quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)),
        "verifiedCount": len(by_bk),
        "totalCount": len(by_bk),
        "includedBalanceKeys": sorted(by_bk.keys()),
        "missingBalanceKeys": [],
        "reason": None,
    }


def build_bdc_decision_ledger(unredacted_snapshot: dict[str, Any]) -> list[dict[str, Any]]:
    """Build complete row-level analyst decision ledger for the 22 scoped BDC positions."""
    obs_by_pos: dict[str, dict[str, Any]] = defaultdict(dict)
    for o in unredacted_snapshot.get("observations") or []:
        pm = o.get("positionMeta")
        if isinstance(pm, dict) and pm.get("positionKey"):
            obs_by_pos[pm["positionKey"]][o["measure"]] = o

    rows: list[dict[str, Any]] = []
    for m in unredacted_snapshot.get("mappings") or []:
        if m.get("dataset") != "bdc_private_credit":
            continue
        pkey = m["positionKey"]
        om = obs_by_pos.get(pkey, {})
        rows.append(
            {
                "positionKey": pkey,
                "sourcePositionId": m["sourceKey"],
                "period": m["period"],
                "filedOn": m["availableOn"],
                "cohort": m["cohort"],
                "fund": m["holderFund"],
                "vehicle": m["holderVehicle"],
                "jvOwnershipPct": m["jvOwnershipPct"],
                "sourceWording": m["rawLabel"],
                "spreadBps": m["reportedSpreadBps"],
                "maturity": m["reportedMaturity"],
                "fundedParM": (om.get("bdc_holding_funded_par") or {}).get("value"),
                "fvM": (om.get("bdc_holding_fair_value") or {}).get("value"),
                "markPct": (om.get("bdc_mark_pct_funded_par") or {}).get("value"),
                "comparisonEligible": m["comparisonEligible"],
                "comparisonExclusionReason": m["comparisonExclusionReason"],
                "candidateInstruments": m.get("candidateIds") or [],
                "resolution": m["resolution"],
                "targetInstrument": m["targetId"],
                "reviewStatus": m["reviewStatus"],
                "sourceRefs": m.get("sourceRefs") or [],
                "reason": m["reason"],
                "rawScheduleExcerpt": m.get("rawScheduleExcerpt") or "",
            }
        )
    rows.sort(key=lambda r: (r["cohort"], r["sourcePositionId"]))
    return rows


def atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    """Write canonical JSON atomically via temp file + os.replace, preserving prior good file on error."""
    raw = canonical_json_bytes(payload)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=f".{path.name}.", suffix=".tmp")
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(raw)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, path)
    except Exception:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise
