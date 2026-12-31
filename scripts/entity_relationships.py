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
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Any

from scripts.methodology_rules import (
    COUPON_GAP_V1_RULE,
    evaluate_bdc_population_v1_safe,
    evaluate_coupon_gap_v1_safe,
    evaluate_credit_support_v1_safe,
    evaluate_hawesville_csa_branch,
    evaluate_refinancing_exposure_v1_safe,
)

SCHEMA_VERSION = "1.1.0"

SCOPED_PILOT_DEAL_IDS: tuple[str, ...] = (
    "deal-2026-08-10-crwv-ddtl-55-2600m",
    "deal-2026-12-14-crwv-ddtl-45-4347m",
    "deal-2026-09-22-crwv-converts-4200m",
    "deal-2026-11-04-wulf-anthropic-google-backstop",
    "deal-2026-10-23-wulf-revolver-upsize-400m",
    "deal-2026-11-30-corz-bridge-ddtl",
    "deal-2026-06-01-iren-hardware3-3600m",
)

SCOPED_BDC_COHORTS: tuple[str, ...] = (
    "DDTL_VV_550",
    "DDTL_V_450",
    "CCAC_IV",
)

# Canonical documentary profiles for confirmed facility attribution checks (QA Issue 1 & QA2-1)
# Fail-closed: any target instrument not listed here (e.g. ins-crwv-converts-2033) cannot auto-confirm a BDC loan!
FACILITY_DOCUMENTARY_PROFILES: dict[str, dict[str, Any]] = {
    "ins-crwv-ddtl-55": {
        "targetType": "instrument",
        "targetKind": "facility",
        "normalizedObligor": "coreweave financing ddtl v-v llc",
        "tranche": "DDTL_VV_550",
        "seniorityPrefixes": ("1st lien", "first lien"),
        "rateType": "floating_sofr",
        "spreadBps": 550,
        "exactMaturityDate": "2031-09-01",
        "maturityMonth": "2031-09",
    }
}

REQUIRED_REVIEWED_SOURCE_BASIS_FIELDS: tuple[str, ...] = (
    "docId",
    "accessionNumber",
    "period",
    "holderEntityId",
    "holderFund",
    "vehicle",
    "holdingBasis",
    "jvOwnershipPct",
    "normalizedObligor",
    "tranche",
    "seniority",
    "rateType",
    "spreadBps",
    "maturity",
    "maturityPrecision",
)

PUBLIC_MAPPING_ALLOWLIST: tuple[str, ...] = (
    "mappingId",
    "dataset",
    "sourceKey",
    "positionKey",
    "period",
    "vintage",
    "cohort",
    "comparisonEligible",
    "comparisonExclusionReason",
    "holderEntityId",
    "holderFund",
    "holderVehicle",
    "holdingBasis",
    "jvOwnershipPct",
    "rawLabel",
    "reportedSpreadBps",
    "reportedMaturity",
    "maturityPrecision",
    "targetType",
    "targetId",
    "candidateIds",
    "candidatesRedacted",
    "resolution",
    "reviewStatus",
    "decidedOn",
    "reason",
    "rawScheduleExcerpt",
    "incomingSourceBasis",
    "discrepancies",
    "sourceRefs",
    "availableOn",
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
    "arranger_under": (frozenset({"entity"}), frozenset({"instrument"})),
    "customer_under": (frozenset({"entity"}), frozenset({"instrument"})),
    "service_provider_under": (frozenset({"entity"}), frozenset({"instrument"})),
    "manager_under": (frozenset({"entity"}), frozenset({"instrument"})),
    "hedge_counterparty_under": (frozenset({"entity"}), frozenset({"instrument"})),
    "owes": (frozenset({"entity"}), frozenset({"obligation"})),
    "beneficiary_of": (frozenset({"entity"}), frozenset({"obligation"})),
    "may_enforce": (frozenset({"entity"}), frozenset({"obligation"})),
    "receives_payment_under": (frozenset({"entity"}), frozenset({"obligation"})),
    "guarantees": (frozenset({"entity"}), frozenset({"obligation"})),
    "provides_conditional_support_for": (frozenset({"entity"}), frozenset({"obligation"})),
    "pledges_collateral_for": (frozenset({"entity"}), frozenset({"obligation"})),
    "holds_position_in": (frozenset({"entity"}), frozenset({"instrument"})),
    "governs": (frozenset({"instrument"}), frozenset({"instrument"})),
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
    {
        "facility",
        "tranche",
        "notes",
        "lease",
        "support_agreement",
        "security_agreement",
        "common_terms",
        "service_agreement",
        "hedge_agreement",
    }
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


def next_iso_day(iso_str: str) -> str:
    return (date.fromisoformat(iso_str) + timedelta(days=1)).isoformat()


def is_finite_number(val: Any) -> bool:
    return not isinstance(val, bool) and isinstance(val, (int, float)) and math.isfinite(float(val))


def classify_maturity_precision(mat: Any) -> str:
    s = str(mat or "").strip()
    if len(s) == 10 and s[4] == "-" and s[7] == "-" and is_valid_iso_date(s):
        return "day"
    if len(s) == 7 and s[4] == "-" and s[:4].isdigit() and s[5:7].isdigit() and 1 <= int(s[5:7]) <= 12:
        return "month_only"
    if len(s) == 4 and s.isdigit():
        return "year_only"
    return "undisclosed"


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


def format_accession(raw: Any) -> str:
    nd = normalize_accession_nodash(raw)
    return f"{nd[:10]}-{nd[10:12]}-{nd[12:]}" if len(nd) == 18 else str(raw or "")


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


def evaluate_hawesville_support_scenario(
    leases: list[dict[str, Any]],
    scenario: dict[str, Any],
) -> dict[str, Any]:
    """Delegate Hawesville CSA branch evaluation directly to Phase 2.5 credit_support_v1 (QA Issue 5)."""
    return evaluate_hawesville_csa_branch(leases, scenario)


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


_REPO_ROOT = Path(__file__).resolve().parent.parent
IREN_VERIFIED_EXHIBITS_PATH = _REPO_ROOT / "research" / "iren_hw3_verified_exhibits.json"


def _load_iren_verified_exhibits(manifest_path: Path | None = None) -> dict[str, Any]:
    path = manifest_path or IREN_VERIFIED_EXHIBITS_PATH
    if not path.exists():
        raise EntityRelationshipError(
            f"Missing independently verified IREN exhibit manifest: {path}",
            code="missing_verified_exhibit_manifest",
            record_id="irenHardware3",
        )
    return json.loads(path.read_text(encoding="utf-8"))


def _validate_iren_executed_exhibits(
    sources: list[dict[str, Any]],
    obligations: list[dict[str, Any]],
    assertions: list[dict[str, Any]],
    *,
    manifest_doc: dict[str, Any] | None = None,
    strict_raise: bool = True,
) -> list[str]:
    """Validate IREN Hardware 3 executed exhibits (S3-S7) against independently verified manifest.

    Blocks URL swaps within the same SEC accession, swapped executedDocumentTitle values,
    missing or corrupted clause locators, wrong operative guarantee clauses, and misbound
    obligations/assertions while preserving the genuine FY2026 10-K Exhibit Index discrepancy.
    """
    manifest = manifest_doc if manifest_doc is not None else _load_iren_verified_exhibits()
    exhibit_specs: dict[str, Any] = manifest.get("exhibits") or {}
    errors: list[str] = []

    src_by_id = {str(s.get("sourceId") or ""): s for s in (sources or []) if isinstance(s, dict)}
    obl_by_id = {str(o.get("obligationId") or ""): o for o in (obligations or []) if isinstance(o, dict)}
    asr_by_id: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for a in assertions or []:
        if isinstance(a, dict) and a.get("assertionId"):
            asr_by_id[str(a["assertionId"])].append(a)

    for sid, spec in exhibit_specs.items():
        so = src_by_id.get(sid)
        if not so:
            continue  # Not visible at historical cutoffs prior to 2026-08-27

        url = str(so.get("url") or "")
        url_fname = url.rsplit("/", 1)[-1] if "/" in url else ""
        doc_id = str(so.get("documentId") or "")
        acc = str(so.get("accessionNumber") or "")
        exhibit = str(so.get("exhibit") or "")
        locator = str(so.get("locator") or "").strip()
        excerpt = str(so.get("excerpt") or "")
        exec_title = str(so.get("executedDocumentTitle") or "")
        idx_caption = str(so.get("exhibitIndexCaption") or "")

        if acc != str(spec.get("accessionNumber") or ""):
            errors.append(f"Executed exhibit '{sid}' accession mismatch: got {acc!r}, expected {spec.get('accessionNumber')!r}.")
        if url != str(spec.get("expectedUrl") or "") or url_fname != str(spec.get("expectedFilename") or ""):
            errors.append(
                f"Executed exhibit '{sid}' URL/filename mismatch: got {url!r} (filename {url_fname!r}), "
                f"expected filename {spec.get('expectedFilename')!r}."
            )
        if doc_id != str(spec.get("expectedFilename") or ""):
            errors.append(f"Executed exhibit '{sid}' documentId mismatch: got {doc_id!r}, expected {spec.get('expectedFilename')!r}.")
        if exhibit != str(spec.get("exhibit") or ""):
            errors.append(f"Executed exhibit '{sid}' exhibit number mismatch: got {exhibit!r}, expected {spec.get('exhibit')!r}.")

        if spec.get("expectIndexCaptionMismatch"):
            expected_exec = str(spec.get("executedDocumentTitle") or "")
            expected_cap = str(spec.get("exhibitIndexCaption") or "")
            if exec_title != expected_exec:
                errors.append(
                    f"Executed exhibit '{sid}' executedDocumentTitle mismatch: got {exec_title!r}, expected {expected_exec!r}."
                )
            if idx_caption != expected_cap:
                errors.append(
                    f"Executed exhibit '{sid}' genuine 10-K exhibitIndexCaption must be preserved: got {idx_caption!r}, expected {expected_cap!r}."
                )
            if exec_title.lower() == idx_caption.lower():
                errors.append(f"Executed exhibit '{sid}' collapsed genuine 10-K exhibit-index discrepancy.")

        if not locator:
            errors.append(f"Executed exhibit '{sid}' is missing required clause locator.")
        else:
            for tok in spec.get("requiredLocatorTokens") or []:
                if str(tok) not in locator:
                    errors.append(f"Executed exhibit '{sid}' locator {locator!r} missing required clause token {tok!r}.")

        ex_low = excerpt.lower()
        for term in spec.get("requiredOperativeTerms") or []:
            if str(term).lower() not in ex_low:
                errors.append(f"Executed exhibit '{sid}' excerpt missing required operative term {term!r}.")
        for bad in spec.get("forbiddenOperativeTerms") or []:
            if str(bad).lower() in ex_low:
                errors.append(f"Executed exhibit '{sid}' excerpt contains forbidden cross-agreement operative term {bad!r}.")

        # Obligation identity binding
        for oid in spec.get("boundObligationIds") or []:
            obl = obl_by_id.get(str(oid))
            if obl is not None and sid not in (obl.get("sourceRefs") or []):
                errors.append(f"Obligation '{oid}' must bind to verified executed exhibit '{sid}'.")
        for bad_oid in spec.get("forbiddenObligationIds") or []:
            obl = obl_by_id.get(str(bad_oid))
            if obl is not None and sid in (obl.get("sourceRefs") or []):
                errors.append(f"Obligation '{bad_oid}' is misbound to wrong executed exhibit '{sid}'.")

        # Assertion identity binding (on revisions available on/after exhibit filing date)
        src_avail = str(so.get("availableOn") or "")
        for aid in spec.get("boundAssertionIds") or []:
            revs = [r for r in asr_by_id.get(str(aid), []) if str(r.get("availableOn") or "") >= src_avail]
            if revs and not any(sid in (r.get("sourceRefs") or []) for r in revs):
                errors.append(f"Assertion '{aid}' must cite verified executed exhibit '{sid}' on/after {src_avail}.")
        for bad_aid in spec.get("forbiddenAssertionIds") or []:
            for r in asr_by_id.get(str(bad_aid), []):
                if sid in (r.get("sourceRefs") or []):
                    errors.append(f"Assertion '{bad_aid}' ({r.get('revisionId')}) is misbound to wrong executed exhibit '{sid}'.")

    if errors and strict_raise:
        raise EntityRelationshipError(
            "IREN executed-document identity validation failed: " + " | ".join(errors[:4]),
            code="executed_document_identity_mismatch",
            record_id="irenHardware3",
        )
    return errors


def verify_iren_executed_exhibit_texts(
    cache_dir: Path | None = None,
    manifest_path: Path | None = None,
) -> dict[str, Any]:
    """Strictly verify extracted SEC exhibit text files against manifest SHA-256 hashes and verbatim snippets.

    Truthfully distinguishes four mutually exclusive states:
    - 'verified': ALL required executed exhibits are present and pass SHA-256 + verbatim snippet checks (ok=True).
    - 'verification_unavailable': ZERO required exhibits are present locally (ok=False).
    - 'partial_verification': SOME (1..N-1) required exhibits pass while others are missing (ok=False).
    - 'verification_failed': One or more present exhibits fail SHA-256 or verbatim snippet checks (ok=False).
    """
    manifest = _load_iren_verified_exhibits(manifest_path)
    base_dir = cache_dir or (_REPO_ROOT / ".cache" / "filings" / "iren_hw3")
    exhibits_spec = manifest.get("exhibits") or {}
    required_ids = sorted(exhibits_spec.keys())
    results: dict[str, Any] = {}
    errors: list[str] = []
    missing_exhibits: list[str] = []
    failed_exhibits: list[str] = []
    verified_count = 0
    present_count = 0

    for sid in required_ids:
        spec = exhibits_spec[sid]
        fname = spec.get("cachedTextFilename")
        fpath = base_dir / str(fname) if fname else None
        if not fpath or not fpath.exists():
            missing_exhibits.append(sid)
            results[sid] = {
                "present": False,
                "status": "missing",
                "path": str(fpath) if fpath else None,
            }
            continue
        present_count += 1
        raw_bytes = fpath.read_bytes()
        sha = hashlib.sha256(raw_bytes).hexdigest()
        text = raw_bytes.decode("utf-8", errors="replace")
        missing_snips = [sn for sn in (spec.get("verbatimSignatureSnippets") or []) if sn not in text]
        sha_ok = sha == str(spec.get("verifiedExtractedTextSha256") or "")
        item_ok = sha_ok and not missing_snips
        if not sha_ok:
            errors.append(f"{sid}: SHA-256 mismatch (got {sha}, expected {spec.get('verifiedExtractedTextSha256')}).")
        if missing_snips:
            errors.append(f"{sid}: missing verbatim clause snippets: {missing_snips}.")
        if item_ok:
            verified_count += 1
        else:
            failed_exhibits.append(sid)
        results[sid] = {
            "present": True,
            "status": "verified" if item_ok else "failed",
            "sha256Match": sha_ok,
            "missingSnippets": missing_snips,
        }

    required_count = len(required_ids)
    if failed_exhibits:
        status = "verification_failed"
        coverage = "failed"
    elif required_count == 0 or present_count == 0:
        status = "verification_unavailable"
        coverage = "manifest_metadata_only"
        errors.append(
            f"Verification unavailable: 0 of {required_count} required executed exhibit text files found in {base_dir}."
        )
    elif missing_exhibits:
        status = "partial_verification"
        coverage = "partial_text_verified"
        errors.append(
            f"Partial verification only: {verified_count} of {required_count} required exhibits verified; missing {missing_exhibits}."
        )
    else:
        status = "verified"
        coverage = "full_text_verified"

    strict_ok = status == "verified"
    return {
        "ok": strict_ok,
        "strictOk": strict_ok,
        "status": status,
        "verificationCoverage": coverage,
        "requiredCount": required_count,
        "presentCount": present_count,
        "verifiedCount": verified_count,
        "missingExhibits": missing_exhibits,
        "failedExhibits": failed_exhibits,
        "errors": errors,
        "exhibits": results,
    }


def _adapt_iren_hw3(
    deals_by_id: dict[str, dict[str, Any]],
    evidence_doc: dict[str, Any],
    sources: list[dict[str, Any]],
    instruments: list[dict[str, Any]],
    obligations: list[dict[str, Any]],
    assertions: list[dict[str, Any]],
    observations: list[dict[str, Any]],
    issues: list[dict[str, Any]],
) -> None:
    """Adapt sourced IREN Hardware 3 (GPU Financing 1.0) records when present in both deals and evidence."""
    hw3 = evidence_doc.get("irenHardware3")
    deal = deals_by_id.get("deal-2026-06-01-iren-hardware3-3600m")
    if not hw3 or not deal:
        return

    # Reconcile historical Jun 1, 2026 Form 8-K rounded tranches ($1,500M DDTL + $2,100M USPP = $3,600M) against S1 r1 observations
    obs_by_rev = {o["revisionId"]: o for o in (hw3.get("observations") or []) if o.get("revisionId")}
    r1_ddtl = obs_by_rev.get("obs-iren-hw3-ddtl-cap-r1")
    r1_uspp = obs_by_rev.get("obs-iren-hw3-uspp-cap-r1")
    if not r1_ddtl or not r1_uspp:
        raise EntityRelationshipError(
            "IREN Hardware 3 evidence missing required S1 r1 capacity observations.",
            code="missing_observation",
            record_id="deal-2026-06-01-iren-hardware3-3600m",
        )
    s1_sum = Decimal(str(r1_ddtl["value"])) + Decimal(str(r1_uspp["value"]))
    if s1_sum != Decimal(str(deal["amountUsdM"])):
        raise EntityRelationshipError(
            f"IREN Hardware 3 S1 observations ({s1_sum}) disagree with credit_deals.json amountUsdM ({deal['amountUsdM']}).",
            code="reconciliation_mismatch",
            record_id="deal-2026-06-01-iren-hardware3-3600m",
        )

    hw3_sources = copy.deepcopy(hw3.get("sources") or [])
    hw3_instruments = copy.deepcopy(hw3.get("instruments") or [])
    hw3_obligations = copy.deepcopy(hw3.get("obligations") or [])
    hw3_assertions = copy.deepcopy(hw3.get("assertions") or [])
    hw3_observations = copy.deepcopy(hw3.get("observations") or [])
    hw3_issues = copy.deepcopy(hw3.get("issues") or [])

    # Enforce independently verified executed-document identity (S3-S7) before admitting records!
    _validate_iren_executed_exhibits(hw3_sources, hw3_obligations, hw3_assertions, strict_raise=True)

    sources.extend(hw3_sources)
    instruments.extend(hw3_instruments)
    obligations.extend(hw3_obligations)
    assertions.extend(hw3_assertions)
    observations.extend(hw3_observations)
    issues.extend(hw3_issues)


def _emit_bitemporal_phase_transition(
    assertions: list[dict[str, Any]],
    base_r1: dict[str, Any],
    *,
    event_date: str,
    disclosed_on: str,
    new_operative_status: str,
    source_refs: list[str],
    rationale: str,
    extra_limitation: str | None = None,
    new_conditions: str | None = None,
    close_only: bool = False,
) -> None:
    """Emit non-overlapping bitemporal phase revisions without mutating r1 in place (QA Issue 4).

    Before `disclosed_on`: only `r1` ([effectiveFrom, None)) is visible.
    On/after `disclosed_on`: `r2` supersedes `r1` with interval [effectiveFrom, event_date),
    and (unless `close_only`) `r3` governs [event_date, None) with `new_operative_status`.
    """
    aid = base_r1["assertionId"]
    # Find latest open-ended leaf for this assertionId so multiple dated events chain cleanly
    existing = [a for a in assertions if a["assertionId"] == aid]
    open_leaf = existing[-1]
    rev_num = len(existing) + 1

    closed_rev = copy.deepcopy(open_leaf)
    closed_rev["revisionId"] = f"{aid}-r{rev_num}"
    closed_rev["supersedesRevisionId"] = open_leaf["revisionId"]
    closed_rev["effectiveTo"] = event_date
    closed_rev["availableOn"] = max(str(open_leaf["availableOn"]), disclosed_on)
    closed_rev["sourceRefs"] = sorted(set((open_leaf.get("sourceRefs") or []) + source_refs))
    assertions.append(closed_rev)

    if not close_only:
        next_rev = copy.deepcopy(open_leaf)
        next_rev["revisionId"] = f"{aid}-r{rev_num + 1}"
        next_rev["supersedesRevisionId"] = None
        next_rev["continuesFromRevisionId"] = closed_rev["revisionId"]
        next_rev["effectiveFrom"] = event_date
        next_rev["effectiveTo"] = None
        next_rev["availableOn"] = max(str(open_leaf["availableOn"]), disclosed_on)
        next_rev["operativeStatus"] = new_operative_status
        next_rev["sourceRefs"] = sorted(set((open_leaf.get("sourceRefs") or []) + source_refs))
        next_rev["rationale"] = rationale
        if new_conditions and isinstance(next_rev.get("scope"), dict):
            next_rev["scope"]["conditions"] = new_conditions
        if extra_limitation:
            lims = list(next_rev.get("limitations") or [])
            if extra_limitation not in lims:
                lims.append(extra_limitation)
            next_rev["limitations"] = lims
        assertions.append(next_rev)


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
    known_by: str,
    reviewed_as_of: str,
) -> None:
    """Adapt WULF Hawesville lease support preserving Phase 2.5 credit_support_v1 fidelity & event-bound lifecycle proofs."""
    cs = deal.get("creditSupport")
    if not isinstance(cs, dict):
        raise EntityRelationshipError("WULF Hawesville deal missing creditSupport object.", record_id=deal.get("id"))

    deal_id = deal["id"]
    cs_ins_id = str(deal.get("facilityId") or "cs-wulf-hawesville-google-lease-support")
    reviewed_through = str(cs.get("reviewedThrough") or deal.get("reviewedThrough") or recorded_on)
    review_status = str(cs.get("reviewStatus") or "proposed")
    reviewed_on = cs.get("reviewedOn")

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

    # Instruments: umbrella CSA crosswalk + opposite-direction Landlord Guaranty + separate Raylan Finance Notes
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
                "supersedesRevisionId": None,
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
                "reviewedOn": reviewed_on,
                "evidenceStatus": "documented",
                "operativeStatus": "in_force",
                "reviewStatus": review_status,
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
            "reviewedOn": reviewed_on,
            "evidenceStatus": "documented",
            "operativeStatus": "in_force",
            "reviewStatus": review_status,
            "rationale": "CSA Recital C and §13(e) distinguish TeraWulf's opposite-direction landlord guaranty to Tenant from Google's conditional tenant-rent backstop.",
            "limitations": ["Schedule B-3 (Landlord Guaranty) omitted from Nov 4, 2026 Ex. 10.1 filing."],
        }
    )

    # Exact Phase 2.5 credit_support_v1 wording for Hawesville CSA options & release (QA Issue 5)
    csa_options_text = (
        "Conditional Google LLC backstop strictly scoped to Justified Lease {code} under Ex. 10.1 §4(a)–(h) "
        "(see credit_support_v1 claim {obl_id}): effective ONLY upon final data-hall commencement under {code}. "
        "Following a post-effective Trigger Notice: (i) Assumption (§4(f): cure unpaid rent and assume lease) or "
        "(ii) Rejection (§4(d)–(e): pay declining Schedule C-1 Termination Fee, mutually exclusive with assumption; "
        "prior to 6th anniversary of CSA Effective Date, early rejection requires the <50.0% Equipment Capacity Trigger "
        "and missing capacity evidence blocks early rejection), OR (iii) Temporary Deferral with ongoing rent (§4(h), "
        "available upon Lease Payment Default ONLY — barred upon an Insolvency Event). No trigger, election, or payment "
        "has occurred."
    )
    csa_release_text = (
        "Automatic termination under Ex. 10.1 §12(b)(iv) only upon Credit Rating Requirement (investment-grade rating "
        "maintained for >= 3 consecutive months by Tenant, Tenant Successor Parent, or Tenant Subsidiary); for a "
        "qualifying affiliate (Tenant Successor Parent or Tenant Subsidiary), termination additionally requires "
        "satisfying the separate Guarantee Requirement (a binding full written guaranty of Tenant's lease obligations "
        "reasonably acceptable to Landlord within the applicable §12(b)(iv) delivery terms — an affiliate rating alone "
        "without a binding undertaking does not terminate support), or upon lease expiration/termination."
    )

    # Per-lease instruments, rent obligations, and preserved CB-1/CB-2/CB-3 support obligations
    for lease in cs.get("leases") or []:
        code = str(lease["leaseCode"])  # CB-1, CB-2, CB-3
        slug = code.lower().replace("-", "")  # cb1, cb2, cb3
        lease_ins_id = f"ins-wulf-hawesville-lease-{slug}"
        rent_obl_id = f"obl-wulf-hawesville-{slug}-rent"
        support_obl_id = str(lease["obligationId"])  # hawesville-cb1-lease-support etc.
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
                "scope": csa_options_text.format(code=code, obl_id=support_obl_id),
                "underlyingObligationIds": [rent_obl_id],
                "creditSupportClaimRef": {
                    "ruleId": "credit_support_v1",
                    "ruleVersion": "1.0.0",
                    "obligationId": support_obl_id,
                    "leaseCode": code,
                },
                "legacyClaimKeys": [f"Anthropic_PBC|{deal_id}|{support_obl_id}|{reviewed_through}"],
                "sourceRefs": list(nov4_src_ids),
            }
        )

        # Always start from opening Nov 4 baseline r1 revisions (pending_conditions) — NEVER backdate later events!
        tenant_r1 = {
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
            "effectiveTo": None,
            "availableOn": "2026-11-04",
            "recordedOn": recorded_on,
            "reviewedThrough": reviewed_through,
            "evidenceStatus": ev_status,
            "operativeStatus": "in_force",
            "reviewStatus": review_status,
            "rationale": f"Nov 4, 2026 8-K Item 1.01 discloses Anthropic, PBC as Tenant under {code} Justified Lease.",
            "limitations": ["Schedule B-1 (Lease) omitted from Nov 4, 2026 SEC filing."],
        }
        landlord_r1 = {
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
            "effectiveTo": None,
            "availableOn": "2026-11-04",
            "recordedOn": recorded_on,
            "reviewedThrough": reviewed_through,
            "evidenceStatus": ev_status,
            "operativeStatus": "in_force",
            "reviewStatus": review_status,
            "rationale": f"Nov 4, 2026 8-K Item 1.01 names Raylan Data LLC as Landlord under {code} Justified Lease.",
            "limitations": [],
        }
        rent_r1 = {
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
                "conditions": "Commences upon delivery of each data hall under this lease (pending as of Nov 4, 2026 opening disclosure).",
                "limitStatus": "undisclosed",
                "release": "Lease expiration or termination",
            },
            "sourceRefs": list(nov4_src_ids),
            "effectiveFrom": "2026-11-04",
            "effectiveTo": None,
            "availableOn": "2026-11-04",
            "recordedOn": recorded_on,
            "reviewedThrough": reviewed_through,
            "evidenceStatus": ev_status,
            "operativeStatus": "pending_conditions",
            "reviewStatus": review_status,
            "rationale": f"Rent under {code} begins upon first hall delivery and is distinct from final-hall Google CSA effectiveness.",
            "limitations": ["Building-level rent dollar schedule is omitted from SEC filings."],
        }
        beneficiary_r1 = {
            "assertionId": f"asr-wulf-hawesville-{slug}-beneficiary",
            "revisionId": f"asr-wulf-hawesville-{slug}-beneficiary-r1",
            "supersedesRevisionId": None,
            "subject": {"type": "entity", "id": "ent-raylan-data-llc"},
            "predicate": "beneficiary_of",
            "object": {"type": "obligation", "id": support_obl_id},
            "capacity": "landlord_csa_beneficiary",
            "governingInstrumentId": cs_ins_id,
            "scope": {
                "covered": f"Beneficiary of conditional Google LLC CSA for {code} (Assumption Rent under §4(f) & payment-default-only Deferral Rent under §4(h); Termination Fee routed to Designated Termination Fee Account under §4(d)-(e))",
                "conditions": f"Final data-hall commencement under {code} required before §4 becomes operative.",
                "limitStatus": "formula_missing_inputs",
                "release": csa_release_text,
            },
            "sourceRefs": list(nov4_src_ids),
            "effectiveFrom": "2026-11-04",
            "effectiveTo": None,
            "availableOn": "2026-11-04",
            "recordedOn": recorded_on,
            "reviewedThrough": reviewed_through,
            "evidenceStatus": ev_status,
            "operativeStatus": "pending_conditions",
            "reviewStatus": review_status,
            "rationale": f"Nov 4, 2026 8-K & Ex. 10.1 name Raylan Data LLC as Landlord beneficiary under the {code} CSA.",
            "limitations": ["Beneficiary status under CSA does not grant every Raylan Finance noteholder a direct claim against Google."],
        }
        google_r1 = {
            "assertionId": f"asr-wulf-hawesville-{slug}-google-support",
            "revisionId": f"asr-wulf-hawesville-{slug}-google-support-r1",
            "supersedesRevisionId": None,
            "subject": {"type": "entity", "id": "ent-google-llc"},
            "predicate": "provides_conditional_support_for",
            "object": {"type": "obligation", "id": support_obl_id},
            "capacity": "credit_support_provider",
            "governingInstrumentId": cs_ins_id,
            "scope": {
                "covered": csa_options_text.format(code=code, obl_id=support_obl_id),
                "conditions": f"Becomes effective ONLY on final data-hall commencement date under {code}. Effectiveness alone creates no payment due; payment requires a qualifying trigger, notice, and applicable election/invoice mechanics.",
                "limitStatus": "formula_missing_inputs",
                "hardCapUsdM": None,
                "release": csa_release_text,
            },
            "sourceRefs": list(nov4_src_ids),
            "effectiveFrom": "2026-11-04",
            "effectiveTo": None,
            "availableOn": "2026-11-04",
            "recordedOn": recorded_on,
            "reviewedThrough": reviewed_through,
            "evidenceStatus": ev_status,
            "operativeStatus": "pending_conditions",
            "reviewStatus": review_status,
            "rationale": f"Nov 4, 2026 8-K Items 1.01/8.01 and Ex. 10.1 Form of CSA establish conditional Google support strictly per building ({code}); CB-1, CB-2, and CB-3 activate independently.",
            "limitations": [
                "Ex. 10.1 is an unexecuted form with $[ ] / [ ]% / [investment grade] blanks and Schedules A–E omitted.",
                "Effectiveness alone creates no payment due; trigger, election, and payment are strictly separate states.",
            ],
        }
        for _a_base in (tenant_r1, landlord_r1, rent_r1, beneficiary_r1, google_r1):
            _a_base["reviewedOn"] = reviewed_on
        assertions.extend([tenant_r1, landlord_r1, rent_r1, beneficiary_r1, google_r1])

        # Apply individually dated & event-bound lifecycle transitions cleanly without backdating (QA4, QA2-3, QA3-1)
        # Rule: NEVER apply undated flags, NEVER default disclosure to occurrence, and NEVER accept an unrelated
        # same-issuer filing solely by date/issuer. Every event source MUST carry an explicit, reviewed eventBinding
        # bound to this exact leaseCode, eventType, eventDate, disclosedOn, clause/locator, and excerpt.
        def _binding_matches(binding: Any, event_type: str, event_dt: str, disclosed_dt: str) -> bool:
            if not isinstance(binding, dict):
                return False
            if str(binding.get("leaseCode") or "") != code:
                return False
            b_ins = binding.get("leaseInstrumentId")
            if b_ins is not None and str(b_ins) != lease_ins_id:
                return False
            if str(binding.get("eventType") or "") != event_type:
                return False
            if str(binding.get("eventDate") or "") != event_dt:
                return False
            if str(binding.get("disclosedOn") or "") != disclosed_dt:
                return False
            if not str(binding.get("clauseOrLocator") or "").strip():
                return False
            if not str(binding.get("excerpt") or "").strip():
                return False
            if str(binding.get("reviewStatus") or "") != "accepted":
                return False
            b_rev_on = binding.get("reviewedOn")
            if not is_valid_iso_date(b_rev_on) or not (disclosed_dt <= str(b_rev_on) <= reviewed_as_of):
                return False
            return True

        def _resolve_event_sources(
            event_type: str,
            event_name: str,
            event_dt: str,
            disclosed_dt: str,
            inline_src: Any,
            explicit_srefs: Any,
        ) -> list[str]:
            resolved: list[str] = []
            if isinstance(inline_src, dict):
                sid = str(inline_src.get("sourceId") or f"src-wulf-hawesville-{slug}-{event_name}")
                s_avail = str(inline_src.get("filedDate") or inline_src.get("availableOn") or "")
                s_url = str(inline_src.get("url") or inline_src.get("sourceUrl") or "")
                binding = inline_src.get("eventBinding")
                if (
                    is_valid_iso_date(s_avail)
                    and s_avail >= event_dt
                    and s_avail <= disclosed_dt
                    and s_url.startswith("https://")
                    and _binding_matches(binding, event_type, event_dt, disclosed_dt)
                ):
                    if not any(s.get("sourceId") == sid for s in sources):
                        sources.append(
                            {
                                "sourceId": sid,
                                "url": s_url,
                                "accessionNumber": str(inline_src.get("accessionNumber") or ""),
                                "documentId": s_url.rsplit("/", 1)[-1] if "/" in s_url else sid,
                                "cik": normalize_cik(inline_src.get("cik") or deal.get("cik")),
                                "exhibit": str(inline_src.get("exhibit") or inline_src.get("label") or "Form 8-K"),
                                "locator": str(binding.get("clauseOrLocator") or inline_src.get("locator") or "Item 8.01"),
                                "availableOn": s_avail,
                                "documentType": str(inline_src.get("documentType") or "summary"),
                                "executionStatus": str(inline_src.get("executionStatus") or "filed_summary"),
                                "sourceDataset": "synthetic_lease_event",
                                "sourceRecordId": f"{deal_id}:{slug}:{event_name}",
                                "excerpt": str(binding.get("excerpt") or inline_src.get("excerpt") or ""),
                                "eventBinding": copy.deepcopy(binding),
                            }
                        )
                        resolved.append(sid)
            if isinstance(explicit_srefs, list):
                src_by_id_now = {s["sourceId"]: s for s in sources}
                for sr in explicit_srefs:
                    so = src_by_id_now.get(str(sr))
                    if (
                        so
                        and is_valid_iso_date(so.get("availableOn"))
                        and str(so["availableOn"]) >= event_dt
                        and str(so["availableOn"]) <= disclosed_dt
                        and _binding_matches(so.get("eventBinding"), event_type, event_dt, disclosed_dt)
                    ):
                        resolved.append(str(sr))
            return sorted(set(resolved))

        def _flag_missing_event_proof(event_name: str, missing_parts: list[str]) -> None:
            issues.append(
                {
                    "issueId": f"iss-wulf-hawesville-{slug}-{event_name}-missing-evidence",
                    "affectedType": "instrument",
                    "affectedId": lease_ins_id,
                    "scope": "lease_lifecycle_event",
                    "reasonCode": "missing_dated_event_evidence",
                    "description": (
                        f"Lease {code} event '{event_name}' cannot alter operative status because required event-bound proof is missing: "
                        f"{', '.join(missing_parts)}. Earlier pending_conditions agreement terms remain intact."
                    ),
                    "evidenceRequired": "Explicit, reviewed SEC filing/notice bound to exact leaseCode, eventType, eventDate, disclosedOn (>= eventDate), clause/locator, and excerpt.",
                    "disposition": "open",
                    "availableOn": "2026-11-04",
                    "supersedingDecisionId": None,
                    "sourceRefs": list(nov4_src_ids),
                }
            )

        first_hall_flag = bool(lease.get("firstHallDelivered"))
        first_hall_dt = lease.get("firstHallDeliveredOn")
        first_hall_disc = lease.get("firstHallDisclosedOn")
        final_hall_flag = bool(lease.get("finalHallCommenced"))
        csa_eff_dt = lease.get("csaEffectiveDate")
        csa_eff_disc = lease.get("csaEffectiveDisclosedOn")
        lease_term_dt = lease.get("leaseTerminatedOn")
        lease_term_disc = lease.get("leaseTerminatedDisclosedOn")
        sup_rel_dt = lease.get("supportReleasedOn")
        sup_rel_disc = lease.get("supportReleasedDisclosedOn")

        # 1. First-hall delivery (skip future-disclosed events cleanly; require occurrence + disclosure + event-bound source!)
        first_hall_applied = False
        fh_is_future = is_valid_iso_date(first_hall_disc) and str(first_hall_disc) > known_by
        fin_is_future = is_valid_iso_date(csa_eff_disc) and str(csa_eff_disc) > known_by
        if (first_hall_flag or first_hall_dt is not None) and not fh_is_future and not (fin_is_future and not is_valid_iso_date(first_hall_dt)):
            missing_fh: list[str] = []
            if not is_valid_iso_date(first_hall_dt):
                missing_fh.append("firstHallDeliveredOn")
            if not is_valid_iso_date(first_hall_disc):
                missing_fh.append("firstHallDisclosedOn")
            elif is_valid_iso_date(first_hall_dt) and str(first_hall_disc) < str(first_hall_dt):
                missing_fh.append("firstHallDisclosedOn>=firstHallDeliveredOn")
            fh_srcs = (
                _resolve_event_sources(
                    "first_hall_delivered",
                    "first-hall",
                    str(first_hall_dt),
                    str(first_hall_disc),
                    lease.get("firstHallSource"),
                    lease.get("firstHallSourceRefs"),
                )
                if not missing_fh
                else []
            )
            if not missing_fh and not fh_srcs:
                missing_fh.append("reviewed event-bound firstHallSource (leaseCode + first_hall_delivered + eventDate)")
            if missing_fh:
                if not final_hall_flag:
                    _flag_missing_event_proof("first-hall", missing_fh)
            else:
                _emit_bitemporal_phase_transition(
                    assertions,
                    rent_r1,
                    event_date=str(first_hall_dt),
                    disclosed_on=str(first_hall_disc),
                    new_operative_status="in_force",
                    source_refs=fh_srcs,
                    rationale=f"First data hall under {code} delivered on {first_hall_dt} (disclosed {first_hall_disc}); rent commenced prior to final-hall CSA effectiveness.",
                    new_conditions=f"First data hall delivered {first_hall_dt}; rent in force independent of CSA effectiveness.",
                )
                first_hall_applied = True

        # 2. Final-hall commencement -> CSA effective on csaEffectiveDate (skip future-disclosed events cleanly!)
        if (final_hall_flag or csa_eff_dt is not None) and not fin_is_future:
            missing_fin: list[str] = []
            if not is_valid_iso_date(csa_eff_dt):
                missing_fin.append("csaEffectiveDate")
            if not is_valid_iso_date(csa_eff_disc):
                missing_fin.append("csaEffectiveDisclosedOn")
            elif is_valid_iso_date(csa_eff_dt) and str(csa_eff_disc) < str(csa_eff_dt):
                missing_fin.append("csaEffectiveDisclosedOn>=csaEffectiveDate")
            fin_srcs = (
                _resolve_event_sources(
                    "final_hall_commenced",
                    "final-hall",
                    str(csa_eff_dt),
                    str(csa_eff_disc),
                    lease.get("csaEffectiveSource"),
                    lease.get("csaEffectiveSourceRefs"),
                )
                if not missing_fin
                else []
            )
            if not missing_fin and not fin_srcs:
                missing_fin.append("reviewed event-bound csaEffectiveSource (leaseCode + final_hall_commenced + eventDate)")
            if missing_fin:
                _flag_missing_event_proof("final-hall", missing_fin)
            else:
                if not first_hall_applied:
                    _emit_bitemporal_phase_transition(
                        assertions,
                        rent_r1,
                        event_date=str(csa_eff_dt),
                        disclosed_on=str(csa_eff_disc),
                        new_operative_status="in_force",
                        source_refs=fin_srcs,
                        rationale=f"Final data hall under {code} commenced on {csa_eff_dt} (disclosed {csa_eff_disc}); no independently dated first-hall delivery was supplied.",
                        extra_limitation="First-hall delivery date not independently disclosed; rent commencement is not backdated prior to final-hall date.",
                    )
                _emit_bitemporal_phase_transition(
                    assertions,
                    beneficiary_r1,
                    event_date=str(csa_eff_dt),
                    disclosed_on=str(csa_eff_disc),
                    new_operative_status="in_force",
                    source_refs=fin_srcs,
                    rationale=f"Final data hall under {code} commenced on {csa_eff_dt} (disclosed {csa_eff_disc}); CSA beneficiary rights in force for {code} only.",
                )
                _emit_bitemporal_phase_transition(
                    assertions,
                    google_r1,
                    event_date=str(csa_eff_dt),
                    disclosed_on=str(csa_eff_disc),
                    new_operative_status="in_force",
                    source_refs=fin_srcs,
                    rationale=f"Final data hall under {code} commenced on {csa_eff_dt} (disclosed {csa_eff_disc}); Google CSA §4 in force for {code} only (no payment triggered).",
                    new_conditions=f"Final data hall commenced {csa_eff_dt}; CSA §4 operative for {code} only. Effectiveness alone creates no payment due.",
                )

        # 3. Lease termination (skip future-disclosed events cleanly!)
        term_is_future = is_valid_iso_date(lease_term_disc) and str(lease_term_disc) > known_by
        if lease_term_dt is not None and not term_is_future:
            missing_term: list[str] = []
            if not is_valid_iso_date(lease_term_dt):
                missing_term.append("leaseTerminatedOn")
            if not is_valid_iso_date(lease_term_disc):
                missing_term.append("leaseTerminatedDisclosedOn")
            elif is_valid_iso_date(lease_term_dt) and str(lease_term_disc) < str(lease_term_dt):
                missing_term.append("leaseTerminatedDisclosedOn>=leaseTerminatedOn")
            term_srcs = (
                _resolve_event_sources(
                    "lease_terminated",
                    "lease-terminated",
                    str(lease_term_dt),
                    str(lease_term_disc),
                    lease.get("leaseTerminatedSource"),
                    lease.get("leaseTerminatedSourceRefs"),
                )
                if not missing_term
                else []
            )
            if not missing_term and not term_srcs:
                missing_term.append("reviewed event-bound leaseTerminatedSource (leaseCode + lease_terminated + eventDate)")
            if missing_term:
                _flag_missing_event_proof("lease-terminated", missing_term)
            else:
                for base_a in (tenant_r1, landlord_r1, rent_r1):
                    _emit_bitemporal_phase_transition(
                        assertions,
                        base_a,
                        event_date=str(lease_term_dt),
                        disclosed_on=str(lease_term_disc),
                        new_operative_status="terminated",
                        source_refs=term_srcs,
                        rationale=f"Justified Lease {code} terminated effective {lease_term_dt} (disclosed {lease_term_disc}).",
                        close_only=True,
                    )

        # 4. Support release (skip future-disclosed events cleanly!)
        rel_is_future = is_valid_iso_date(sup_rel_disc) and str(sup_rel_disc) > known_by
        if sup_rel_dt is not None and not rel_is_future:
            missing_rel: list[str] = []
            if not is_valid_iso_date(sup_rel_dt):
                missing_rel.append("supportReleasedOn")
            if not is_valid_iso_date(sup_rel_disc):
                missing_rel.append("supportReleasedDisclosedOn")
            elif is_valid_iso_date(sup_rel_dt) and str(sup_rel_disc) < str(sup_rel_dt):
                missing_rel.append("supportReleasedDisclosedOn>=supportReleasedOn")
            rel_srcs = (
                _resolve_event_sources(
                    "support_released",
                    "support-released",
                    str(sup_rel_dt),
                    str(sup_rel_disc),
                    lease.get("supportReleasedSource"),
                    lease.get("supportReleasedSourceRefs"),
                )
                if not missing_rel
                else []
            )
            if not missing_rel and not rel_srcs:
                missing_rel.append("reviewed event-bound supportReleasedSource (leaseCode + support_released + eventDate)")
            if missing_rel:
                _flag_missing_event_proof("support-released", missing_rel)
            else:
                for base_a in (beneficiary_r1, google_r1):
                    _emit_bitemporal_phase_transition(
                        assertions,
                        base_a,
                        event_date=str(sup_rel_dt),
                        disclosed_on=str(sup_rel_disc),
                        new_operative_status="terminated",
                        source_refs=rel_srcs,
                        rationale=f"Google CSA for {code} terminated/released effective {sup_rel_dt} (disclosed {sup_rel_disc}).",
                        close_only=True,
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
    """Adapt TeraWulf $400M corporate revolver without injecting post-cutoff Hawesville/Google references."""
    cs = deal.get("creditSupport")
    if not isinstance(cs, dict):
        raise EntityRelationshipError("WULF revolver deal missing creditSupport object.", record_id=deal.get("id"))

    deal_id = deal["id"]
    fac_id = str(deal.get("facilityId") or "fac-wulf-2026-revolver-400m")
    reviewed_through = str(cs.get("reviewedThrough") or deal.get("reviewedThrough") or recorded_on)
    review_status = str(cs.get("reviewStatus") or "proposed")
    reviewed_on = cs.get("reviewedOn")
    asr_start_idx = len(assertions)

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
                "scope": "$400M amended revolving commitment (replaces prior $250M May 7, 2026 facility; $150M accordion uncommitted); corporate obligations supported solely by named subsidiary guarantors under the Amended Credit Agreement.",
                "underlyingObligationIds": [],
                "legacyClaimKeys": [],
                "sourceRefs": list(oct23_src_ids),
            },
            {
                "obligationId": "wulf-revolver-sub-guarantees",
                "instrumentId": fac_id,
                "kind": "subsidiary_payment_guarantee",
                "label": "TeraWulf Revolver Subsidiary Payment Guarantees (14 Named Guarantors)",
                "scope": "Joint & several payment guarantees by 14 named TeraWulf subsidiaries affirmed under Amendment No. 1 §4(c)(ii) & Amended Credit Agreement §9.17(b). No hard dollar cap.",
                "underlyingObligationIds": ["obl-wulf-revolver-debt-service"],
                "legacyClaimKeys": [f"TeraWulf_Inc|{deal_id}|wulf-revolver-sub-guarantees|{reviewed_through}"],
                "sourceRefs": list(nov6_am1_src_ids),
            },
            {
                "obligationId": "wulf-revolver-specified-collateral-release",
                "instrumentId": fac_id,
                "kind": "contingent_collateral_release",
                "label": "Contingent §4(a) Specified Subsidiary Collateral & Equity Pledge Release",
                "scope": "Contingent release of Specified Subsidiary collateral & equity pledge upon Amendment No. 1 Reorganization (TeraWulf Stable formation) and L/C Support Credit Agreements or Agent waiver; conditions not evidenced within scope.",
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
                    "conditions": "Senior secured corporate credit facility; no third-party credit backstop documented under this facility.",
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
                "reviewStatus": review_status,
                "rationale": "Oct 23, 2026 Form 8-K Item 1.01 identifies TeraWulf Inc. as corporate Borrower under the Amended Credit Agreement.",
                "limitations": [],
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
                "reviewStatus": review_status,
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
                "reviewStatus": review_status,
                "rationale": "Oct 23, 2026 8-K names Morgan Stanley Senior Funding, Inc. as Administrative & Collateral Agent.",
                "limitations": ["Representative agent capacity does not establish economic risk."],
            },
        ]
    )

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
                "reviewStatus": review_status,
                "rationale": f"{gname} executed Amendment No. 1 subsidiary guarantor signature page affirming joint & several guarantee.",
                "limitations": ["No hard dollar cap; guarantees do not add incremental facility commitment or principal."],
            }
        )

    for _a in assertions[asr_start_idx:]:
        _a["reviewedOn"] = reviewed_on

    amt = cs.get("amount") or {}
    prior_m = float(amt.get("priorSupersededCommitmentUsdM", 250.0))
    curr_m = float(amt.get("commitmentUsdM", 400.0))
    acc_m = float(amt.get("uncommittedAccordionUsdM", 150.0))
    q3_cash = float(amt.get("drawnCashUsdM", 0.0))
    q3_lcs = float(amt.get("issuedLcsUsdM", 74.2))
    util_date = str(amt.get("utilizationAsOfDate") or "2026-09-30")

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
    review_status = str(cs.get("reviewStatus") or "proposed")
    reviewed_on = cs.get("reviewedOn")
    asr_start_idx = len(assertions)

    bridge_comp = next((b for b in (comps_doc.get("bridges2026") or []) if b.get("facilityId") == fac_id), None)
    if bridge_comp is not None:
        if Decimal(str(bridge_comp.get("commitmentM"))) != Decimal(str(deal.get("amountUsdM"))):
            raise EntityRelationshipError(
                f"CORZ bridge commitment mismatch between credit_deals ({deal.get('amountUsdM')}) and bridges2026 ({bridge_comp.get('commitmentM')}).",
                code="cross_feed_mismatch",
                record_id=fac_id,
            )

    nov30_src_ids: list[str] = []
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
                    "reviewStatus": review_status,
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
                    "reviewStatus": review_status,
                    "rationale": f"{cb_name} owes the shared bridge facility obligations as co-borrower.",
                    "limitations": ["One facility carries one principal balance."],
                },
            ]
        )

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
                "reviewStatus": review_status,
                "rationale": f"Nov 30, 2026 8-K Item 1.01 confirms guarantee execution; Ex. 10.1 §9.18 & Exhibit J name {gname}.",
                "limitations": [
                    "Guarantees do not create incremental borrower principal.",
                    "Exhibit J is a filed form with blank signature blocks; execution is confirmed by Nov 30, 2026 Form 8-K Item 1.01.",
                ],
            }
        )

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
            "reviewStatus": review_status,
            "rationale": "Nov 30, 2026 8-K Item 1.01 names Morgan Stanley Senior Funding, Inc. as Administrative & Collateral Agent.",
            "limitations": ["Representative agent capacity only."],
        }
    )

    for _a in assertions[asr_start_idx:]:
        _a["reviewedOn"] = reviewed_on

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


def _check_bdc_documentary_basis(
    *,
    incoming_basis: dict[str, Any],
    reviewed_basis: dict[str, Any] | None,
    reviewed_target_basis: dict[str, Any] | None,
    holder_entity: dict[str, Any] | None,
    filing_cik: str,
    target_type: str | None,
    target_id: str | None,
    target_instrument: dict[str, Any] | None,
) -> list[dict[str, Any]]:
    """Bind BDC attribution to complete source + target endpoints, holder CIK, and vehicle (QA1 & QA2-1).

    Fail-closed: missing reviewedSourceBasis, missing reviewedTargetBasis, missing target profile,
    holder/filing CIK mismatch, or vehicle/entityType mismatch ALL reopen the link.
    Valuation fields (fvM / fundedParM / fvPctFundedPar / parBasis) are strictly excluded.
    """
    discrepancies: list[dict[str, Any]] = []

    # 1. Reconcile holder entity -> SEC filing CIK & vehicle/entityType (including JV look-through exceptions)
    if not isinstance(holder_entity, dict):
        discrepancies.append(
            {
                "field": "holderEntityId",
                "expected": "registered_entity",
                "incoming": incoming_basis.get("holderEntityId"),
                "source": "holder_filing_reconciliation",
            }
        )
    else:
        ent_ciks = {
            normalize_cik(i.get("value"))
            for i in (holder_entity.get("identifiers") or [])
            if isinstance(i, dict) and i.get("namespace") == "sec_cik" and i.get("value")
        }
        norm_fcik = normalize_cik(filing_cik)
        if not norm_fcik or not ent_ciks or norm_fcik not in ent_ciks:
            discrepancies.append(
                {
                    "field": "holderFilingCik",
                    "expected": sorted(ent_ciks),
                    "incoming": norm_fcik,
                    "source": "holder_filing_reconciliation",
                }
            )
        ent_type = str(holder_entity.get("entityType") or "")
        inc_vehicle = str(incoming_basis.get("vehicle") or "")
        inc_jv = float(incoming_basis.get("jvOwnershipPct") or 0.0)
        if ent_type == "unconsolidated_jv":
            has_parent_filer = any(
                isinstance(i, dict) and i.get("namespace") == "sec_cik" and i.get("context") == "reporting_bdc_parent_filer"
                for i in (holder_entity.get("identifiers") or [])
            )
            if inc_vehicle != "unconsolidated_jv" or not has_parent_filer or not (0.0 < inc_jv < 100.0):
                discrepancies.append(
                    {
                        "field": "vehicle",
                        "expected": "unconsolidated_jv (documented look-through parent filer)",
                        "incoming": f"{inc_vehicle} ({inc_jv}%)",
                        "source": "holder_vehicle_reconciliation",
                    }
                )
        else:
            if inc_vehicle != "direct_bdc" or abs(inc_jv - 100.0) > 1e-6:
                discrepancies.append(
                    {
                        "field": "vehicle",
                        "expected": "direct_bdc (100.0%)",
                        "incoming": f"{inc_vehicle} ({inc_jv}%)",
                        "source": "holder_vehicle_reconciliation",
                    }
                )

    # 2. Require complete reviewedSourceBasis (excluding valuation fields fvM/fundedParM/parBasis)
    if not isinstance(reviewed_basis, dict):
        discrepancies.append(
            {
                "field": "reviewedSourceBasis",
                "expected": "complete_reviewed_source_basis",
                "incoming": None,
                "source": "reviewed_source_basis",
            }
        )
    else:
        for fld in REQUIRED_REVIEWED_SOURCE_BASIS_FIELDS:
            if fld not in reviewed_basis or reviewed_basis[fld] is None:
                discrepancies.append(
                    {
                        "field": f"reviewedSourceBasis.{fld}",
                        "expected": "non_null_reviewed_field",
                        "incoming": None,
                        "source": "reviewed_source_basis",
                    }
                )
            elif reviewed_basis[fld] != incoming_basis.get(fld):
                discrepancies.append(
                    {
                        "field": fld,
                        "expected": reviewed_basis[fld],
                        "incoming": incoming_basis.get(fld),
                        "source": "reviewed_source_basis",
                    }
                )

    # 3. Require complete reviewedTargetBasis matching the decision's (targetType, targetId)
    if not isinstance(reviewed_target_basis, dict):
        discrepancies.append(
            {
                "field": "reviewedTargetBasis",
                "expected": "complete_reviewed_target_basis",
                "incoming": None,
                "source": "reviewed_target_basis",
            }
        )
    else:
        if reviewed_target_basis.get("targetType") != (target_type or "instrument"):
            discrepancies.append(
                {
                    "field": "targetType",
                    "expected": reviewed_target_basis.get("targetType"),
                    "incoming": target_type,
                    "source": "reviewed_target_basis",
                }
            )
        if reviewed_target_basis.get("targetId") != target_id:
            discrepancies.append(
                {
                    "field": "targetId",
                    "expected": reviewed_target_basis.get("targetId"),
                    "incoming": target_id,
                    "source": "reviewed_target_basis",
                }
            )
        if target_instrument is not None and reviewed_target_basis.get("targetKind"):
            if reviewed_target_basis.get("targetKind") != target_instrument.get("kind"):
                discrepancies.append(
                    {
                        "field": "targetKind",
                        "expected": reviewed_target_basis.get("targetKind"),
                        "incoming": target_instrument.get("kind"),
                        "source": "reviewed_target_basis",
                    }
                )

    # 4. Fail-closed target documentary profile check: missing target profile NEVER auto-confirms!
    prof = FACILITY_DOCUMENTARY_PROFILES.get(str(target_id or ""))
    if prof is None:
        discrepancies.append(
            {
                "field": "targetProfile",
                "expected": "documented_affirmative_target_profile",
                "incoming": target_id,
                "source": "target_facility_profile",
            }
        )
    else:
        if target_instrument is not None and target_instrument.get("kind") != prof.get("targetKind"):
            discrepancies.append(
                {
                    "field": "targetKind",
                    "expected": prof.get("targetKind"),
                    "incoming": target_instrument.get("kind"),
                    "source": "target_facility_profile",
                }
            )
        if incoming_basis["normalizedObligor"] != prof["normalizedObligor"]:
            discrepancies.append(
                {
                    "field": "normalizedObligor",
                    "expected": prof["normalizedObligor"],
                    "incoming": incoming_basis["normalizedObligor"],
                    "source": "target_facility_profile",
                }
            )
        if incoming_basis["tranche"] != prof["tranche"]:
            discrepancies.append(
                {
                    "field": "tranche",
                    "expected": prof["tranche"],
                    "incoming": incoming_basis["tranche"],
                    "source": "target_facility_profile",
                }
            )
        sen_low = str(incoming_basis.get("seniority") or "").strip().lower()
        if not any(sen_low.startswith(pfx) for pfx in prof["seniorityPrefixes"]):
            discrepancies.append(
                {
                    "field": "seniority",
                    "expected": "1st Lien / First Lien",
                    "incoming": incoming_basis.get("seniority"),
                    "source": "target_facility_profile",
                }
            )
        if incoming_basis.get("rateType") != prof["rateType"]:
            discrepancies.append(
                {
                    "field": "rateType",
                    "expected": prof["rateType"],
                    "incoming": incoming_basis.get("rateType"),
                    "source": "target_facility_profile",
                }
            )
        if incoming_basis.get("spreadBps") != prof["spreadBps"]:
            discrepancies.append(
                {
                    "field": "spreadBps",
                    "expected": prof["spreadBps"],
                    "incoming": incoming_basis.get("spreadBps"),
                    "source": "target_facility_profile",
                }
            )
        m_prec = incoming_basis.get("maturityPrecision")
        m_val = str(incoming_basis.get("maturity") or "")
        if m_prec == "day":
            if m_val != prof["exactMaturityDate"]:
                discrepancies.append(
                    {
                        "field": "maturity",
                        "expected": prof["exactMaturityDate"],
                        "incoming": m_val,
                        "source": "target_facility_profile",
                    }
                )
        elif m_prec == "month_only":
            if m_val != prof["maturityMonth"]:
                discrepancies.append(
                    {
                        "field": "maturity",
                        "expected": prof["maturityMonth"],
                        "incoming": m_val,
                        "source": "target_facility_profile",
                    }
                )
        else:
            discrepancies.append(
                {
                    "field": "maturityPrecision",
                    "expected": "day or month_only",
                    "incoming": m_prec,
                    "source": "target_facility_profile",
                }
            )

    seen: set[tuple[str, str, str]] = set()
    uniq: list[dict[str, Any]] = []
    for d in discrepancies:
        sig = (str(d["field"]), str(d["expected"]), str(d["incoming"]))
        if sig not in seen:
            seen.add(sig)
            uniq.append(d)
    return uniq


def _resolve_bdc_decision_revisions(
    pos_key: str,
    dec: dict[str, Any],
    *,
    reviewed_as_of: str,
) -> tuple[dict[str, Any] | None, list[dict[str, Any]], list[dict[str, Any]]]:
    """Resolve revisioned decisionHistory strictly up to `reviewed_as_of` (QA2-2 & QA3-3).

    Returns `(active_revision_or_None, visible_history, conflict_leaves)`.
    - NEVER defaults missing `decidedOn` to dataset `recorded_on` (approval requires an explicit date).
    - Decisions dated after `reviewed_as_of` are strictly excluded and can never authorize an earlier build.
    - Multiple non-superseding leaf revisions are returned as `conflict_leaves` and HELD rather than picking last.
    """
    raw_hist = dec.get("decisionHistory")
    if isinstance(raw_hist, list) and raw_hist:
        revs = [copy.deepcopy(r) for r in raw_hist if isinstance(r, dict)]
    else:
        revs = [
            {
                "decisionId": f"dec-{pos_key}",
                "revisionId": f"dec-{pos_key}-r1",
                "supersedesRevisionId": None,
                "decidedOn": dec.get("decidedOn"),
                "resolution": str(dec.get("resolution") or "unresolved"),
                "reviewStatus": str(dec.get("reviewStatus") or "proposed"),
                "targetType": dec.get("targetType"),
                "targetId": dec.get("targetId"),
                "basis": "curated_10q_soi_decision",
            }
        ]

    visible = [
        r for r in revs
        if is_valid_iso_date(r.get("decidedOn")) and str(r["decidedOn"]) <= reviewed_as_of
    ]
    visible.sort(key=lambda x: (str(x.get("decidedOn") or ""), str(x.get("revisionId") or "")))
    if not visible:
        return None, [], []
    superseded_ids = {str(r["supersedesRevisionId"]) for r in visible if r.get("supersedesRevisionId")}
    leaves = [r for r in visible if str(r.get("revisionId") or "") not in superseded_ids]
    if len(leaves) > 1:
        return None, visible, leaves
    active = leaves[0] if len(leaves) == 1 else None
    return active, visible, []


def _adapt_bdc_positions(
    bdc_doc: dict[str, Any],
    registry: dict[str, Any],
    evidence_doc: dict[str, Any],
    instruments: list[dict[str, Any]],
    sources: list[dict[str, Any]],
    assertions: list[dict[str, Any]],
    observations: list[dict[str, Any]],
    mappings: list[dict[str, Any]],
    issues: list[dict[str, Any]],
    *,
    recorded_on: str,
    reviewed_as_of: str,
) -> dict[str, Any]:
    """Adapt the 22 scoped CoreWeave BDC observations & enforce complete endpoint + review-cutoff gates (QA1/2 & QA2-1/2)."""
    period_default = str(bdc_doc.get("asOf") or "")
    funds_by_doc = {str(f["docId"]): f for f in (bdc_doc.get("funds") or []) if isinstance(f, dict) and f.get("docId")}
    entities_by_id = {str(e["entityId"]): e for e in (registry.get("entities") or []) if isinstance(e, dict) and e.get("entityId")}
    instruments_by_id = {str(i["instrumentId"]): i for i in instruments if isinstance(i, dict) and i.get("instrumentId")}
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
        c: {"observed": 0, "confirmedAccepted": 0, "proposedCandidate": 0, "unresolved": 0, "conflict": 0, "rejected": 0, "excludedFromMarks": 0}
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

        acc_fmt = format_accession(fund_rec.get("latestAccession") or row.get("accessionNumber") or "")
        filing_cik = normalize_cik(fund_rec.get("cik") or row.get("cik"))
        src_id = f"src-bdc-{doc_id}"
        if src_id not in seen_doc_sources:
            seen_doc_sources.add(src_id)
            url = str(fund_rec.get("sourceUrl") or row.get("sourceUrl") or "")
            sources.append(
                {
                    "sourceId": src_id,
                    "url": url,
                    "accessionNumber": acc_fmt,
                    "documentId": url.rsplit("/", 1)[-1] if "/" in url else doc_id,
                    "cik": filing_cik,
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
        holder_entity = entities_by_id.get(holder_ent_id)

        raw_spv = str(row.get("spv") or "")
        norm_spv = normalize_spv_label(raw_spv)
        mat_raw = row.get("maturity")
        mat_prec = classify_maturity_precision(mat_raw)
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

        incoming_basis = {
            "positionKey": pos_key,
            "sourcePositionId": pos_id,
            "docId": doc_id,
            "accessionNumber": acc_fmt,
            "sourceUrl": str(fund_rec.get("sourceUrl") or row.get("sourceUrl") or ""),
            "filingCik": filing_cik,
            "period": row_period,
            "holderEntityId": holder_ent_id,
            "holderFund": fund,
            "vehicle": vehicle,
            "holdingBasis": holding_basis,
            "jvOwnershipPct": jv_pct,
            "normalizedObligor": norm_spv,
            "tranche": cohort,
            "seniority": row.get("seniority"),
            "rateType": row.get("rateType"),
            "spreadBps": row.get("spreadBps"),
            "maturity": mat_raw,
            "maturityPrecision": mat_prec,
        }
        incoming_excerpt = (
            f"Incoming {row_period} schedule: {raw_spv} | {row.get('seniority')} | "
            f"{row.get('rateType')} +{row.get('spreadBps')} bps | maturity {mat_raw} ({mat_prec})"
        )

        dec = copy.deepcopy(decisions.get(pos_key))
        discrepancies: list[dict[str, Any]] = []
        prior_reviewed_basis: dict[str, Any] | None = None
        decision_history: list[dict[str, Any]] = []
        proposed_target_id: str | None = None
        proposed_resolution: str | None = None
        active_decided_on: str | None = None

        active_rev: dict[str, Any] | None = None
        conflict_leaves: list[dict[str, Any]] = []
        if dec is not None:
            # Guard T21 immediately (even before review-date gating) so forbidden DDTL_V_450 -> ins-crwv-ddtl-45 always fails!
            if str(dec.get("resolution") or "") == "confirmed" and cohort == "DDTL_V_450" and dec.get("targetId") == "ins-crwv-ddtl-45":
                raise EntityRelationshipError(
                    f"Forbidden join (T21): Sep 2026 DDTL_V_450 position '{pos_key}' cannot be confirmed onto Dec 2026 ins-crwv-ddtl-45 without separate refinancing evidence.",
                    code="forbidden_naming_trap_join",
                    record_id=pos_key,
                )
            active_rev, decision_history, conflict_leaves = _resolve_bdc_decision_revisions(
                pos_key,
                dec,
                reviewed_as_of=reviewed_as_of,
            )

        if conflict_leaves:
            res_final = "conflict"
            review_status = "proposed"
            tgt_type = None
            tgt_id = None
            cand_ids = []
            raw_excerpt = incoming_excerpt
            rev_ids = sorted(str(r.get("revisionId") or "") for r in conflict_leaves)
            reason = (
                f"Conflicting decision revisions for '{pos_key}' as of reviewedAsOf={reviewed_as_of} "
                f"(competing non-superseding leaves: {', '.join(rev_ids)}); held pending superseding resolution."
            )
            discrepancies.append(
                {
                    "field": "decisionRevisionConflict",
                    "expected": "single_superseding_decision_leaf",
                    "incoming": rev_ids,
                    "source": "decision_history",
                }
            )
            issues.append(
                {
                    "issueId": f"iss-decision-conflict-{pos_key.replace(':', '-')}",
                    "affectedType": "mapping",
                    "affectedId": f"map-{pos_key}",
                    "scope": "bdc_facility_attribution",
                    "reasonCode": "conflicting_decision_revisions",
                    "description": reason,
                    "evidenceRequired": "Record a dated superseding decision resolving the competing decision revisions.",
                    "disposition": "open",
                    "availableOn": avail_on,
                    "supersedingDecisionId": None,
                    "sourceRefs": [src_id],
                }
            )
        elif dec is not None and active_rev is None and str(dec.get("resolution") or "") == "conflict" and not dec.get("decidedOn"):
            # Preserve explicit conflict holds (not approvals) on legacy fixtures lacking decidedOn
            res_final = "conflict"
            review_status = str(dec.get("reviewStatus") or "proposed")
            tgt_type = None
            tgt_id = None
            cand_ids = list(dec.get("candidateIds") or [])
            raw_excerpt = str(dec.get("rawScheduleExcerpt") or incoming_excerpt)
            reason = str(dec.get("reason") or f"Conflicting source schedule terms for '{pos_key}'; held pending resolution.")
            decision_history = []
        elif dec is None or active_rev is None:
            res_final = "unresolved"
            review_status = "proposed"
            tgt_type = None
            tgt_id = None
            cand_ids = []
            raw_excerpt = incoming_excerpt
            if dec is None:
                reason = f"No reviewed facility attribution decision exists for namespaced position '{pos_key}'; held under review without inheriting prior periods."
                decision_history = []
                reason_code = "unreviewed_position_or_new_period"
            else:
                reason = (
                    f"No validly dated facility attribution decision exists on or before reviewedAsOf={reviewed_as_of} "
                    f"for '{pos_key}'; missing or post-cutoff decision dates cannot authorize attribution."
                )
                decision_history = []
                reason_code = "missing_approval_date_or_post_cutoff"
            issues.append(
                {
                    "issueId": f"iss-unreviewed-{pos_key.replace(':', '-')}",
                    "affectedType": "mapping",
                    "affectedId": f"map-{pos_key}",
                    "scope": "bdc_facility_attribution",
                    "reasonCode": reason_code,
                    "description": reason,
                    "evidenceRequired": "Analyst review with explicit ISO decidedOn <= review cutoff against raw SEC Form 10-Q Schedule of Investments.",
                    "disposition": "open",
                    "availableOn": avail_on,
                    "supersedingDecisionId": None,
                    "sourceRefs": [src_id],
                }
            )
        else:
            cur_res = str(active_rev.get("resolution") or "unresolved")
            cur_rev = str(active_rev.get("reviewStatus") or "proposed")
            cur_tgt_type = active_rev.get("targetType")
            cur_tgt = active_rev.get("targetId")
            decided_on = str(active_rev["decidedOn"])
            active_decided_on = decided_on
            cand_ids = list(dec.get("candidateIds") or [])
            raw_excerpt = str(dec.get("rawScheduleExcerpt") or incoming_excerpt)
            reason = str(dec.get("reason") or "")
            if mat_prec == "month_only" and "exact maturity" in reason.lower():
                reason = re.sub(r"exact maturity", "month-only maturity", reason, flags=re.IGNORECASE)

            # Guard T21: never allow DDTL_V_450 to confirm onto ins-crwv-ddtl-45
            if cur_res == "confirmed" and cohort == "DDTL_V_450" and cur_tgt == "ins-crwv-ddtl-45":
                raise EntityRelationshipError(
                    f"Forbidden join (T21): Sep 2026 DDTL_V_450 position '{pos_key}' cannot be confirmed onto Dec 2026 ins-crwv-ddtl-45 without separate refinancing evidence.",
                    code="forbidden_naming_trap_join",
                    record_id=pos_key,
                )

            # Enforce QA Issue 2: rejected or superseded decisions NEVER remain confirmed!
            if cur_rev == "rejected":
                res_final = "rejected"
                review_status = "rejected"
                tgt_type = None
                tgt_id = None
                reason = f"Decision rejected on {decided_on}; attributed facility link withheld. Prior note: {reason}"
            elif cur_rev == "superseded":
                res_final = "unresolved"
                review_status = "superseded"
                tgt_type = None
                tgt_id = None
                reason = f"Prior decision superseded on {decided_on}; requires a new reviewed decision before attribution."
            elif cur_res == "confirmed":
                # QA Issue 1 & QA2-1: Bind complete source + target endpoints, holder CIK, and vehicle!
                discrepancies = _check_bdc_documentary_basis(
                    incoming_basis=incoming_basis,
                    reviewed_basis=dec.get("reviewedSourceBasis"),
                    reviewed_target_basis=dec.get("reviewedTargetBasis"),
                    holder_entity=holder_entity,
                    filing_cik=filing_cik,
                    target_type=cur_tgt_type,
                    target_id=cur_tgt,
                    target_instrument=instruments_by_id.get(str(cur_tgt or "")),
                )
                if cur_rev == "accepted" and decided_on < avail_on:
                    discrepancies.append(
                        {
                            "field": "decidedOn",
                            "expected": f">= {avail_on} (filing availableOn)",
                            "incoming": decided_on,
                            "source": "review_date_bounds",
                        }
                    )
                if discrepancies:
                    prior_reviewed_basis = {
                        "reviewedSourceBasis": dec.get("reviewedSourceBasis"),
                        "reviewedTargetBasis": dec.get("reviewedTargetBasis"),
                        "priorResolution": cur_res,
                        "priorReviewStatus": cur_rev,
                        "priorTargetId": cur_tgt,
                        "priorDecidedOn": decided_on,
                        "rawScheduleExcerpt": raw_excerpt,
                    }
                    res_final = "unresolved"
                    review_status = "proposed"
                    tgt_type = None
                    tgt_id = None
                    raw_excerpt = incoming_excerpt
                    disc_txt = "; ".join(f"{d['field']} ({d['expected']!r} -> {d['incoming']!r})" for d in discrepancies)
                    reason = (
                        f"Reopened: incoming source or target endpoint differs from reviewed documentary basis ({disc_txt}). "
                        "A discrepancy requires a new recorded decision and does not by itself prove two different loans."
                    )
                    decision_history.append(
                        {
                            "decisionId": f"dec-{pos_key}",
                            "revisionId": f"dec-{pos_key}-reopened",
                            "supersedesRevisionId": active_rev.get("revisionId"),
                            "decidedOn": reviewed_as_of,
                            "resolution": "unresolved",
                            "reviewStatus": "proposed",
                            "targetType": None,
                            "targetId": None,
                            "basis": "reopened_source_or_target_discrepancy",
                            "discrepancies": discrepancies,
                        }
                    )
                    issues.append(
                        {
                            "issueId": f"iss-reopened-{pos_key.replace(':', '-')}",
                            "affectedType": "mapping",
                            "affectedId": f"map-{pos_key}",
                            "scope": "bdc_facility_attribution",
                            "reasonCode": "documentary_basis_changed_reopened",
                            "description": reason,
                            "evidenceRequired": "Re-verify incoming SEC Form 10-Q schedule, holder/vehicle, and target facility terms and record a dated superseding decision.",
                            "disposition": "open",
                            "availableOn": avail_on,
                            "supersedingDecisionId": None,
                            "sourceRefs": [src_id],
                        }
                    )
                elif cur_rev == "accepted":
                    res_final = "confirmed"
                    review_status = "accepted"
                    tgt_type = cur_tgt_type or "instrument"
                    tgt_id = cur_tgt
                else:
                    res_final = "candidate"
                    review_status = "proposed"
                    proposed_resolution = "confirmed"
                    proposed_target_id = cur_tgt
                    tgt_type = None
                    tgt_id = None
                    if cur_tgt and cur_tgt not in cand_ids:
                        cand_ids.append(cur_tgt)
            else:
                res_final = cur_res
                review_status = cur_rev
                tgt_type = None
                tgt_id = None

        mapping_id = f"map-{pos_key}"

        cohort_counts[cohort]["observed"] += 1
        if not mark_eligible:
            cohort_counts[cohort]["excludedFromMarks"] += 1
        if res_final == "confirmed" and review_status == "accepted":
            cohort_counts[cohort]["confirmedAccepted"] += 1
        elif res_final == "candidate" and review_status == "proposed":
            cohort_counts[cohort]["proposedCandidate"] += 1
        elif res_final == "conflict":
            cohort_counts[cohort]["conflict"] += 1
        elif res_final == "rejected":
            cohort_counts[cohort]["rejected"] += 1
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
                "reportedMaturity": mat_raw,
                "maturityPrecision": mat_prec,
                "targetType": tgt_type,
                "targetId": tgt_id,
                "proposedResolution": proposed_resolution,
                "proposedTargetId": proposed_target_id,
                "candidateIds": cand_ids,
                "candidatesRedacted": False,
                "resolution": res_final,
                "reviewStatus": review_status,
                "decidedOn": active_decided_on,
                "reason": reason,
                "rawScheduleExcerpt": raw_excerpt,
                "incomingSourceBasis": incoming_basis,
                "priorReviewedBasis": prior_reviewed_basis,
                "discrepancies": discrepancies,
                "sourceRefs": [src_id],
                "availableOn": avail_on,
                "decisionHistory": decision_history,
            }
        )

        is_attributed = (res_final == "confirmed" and review_status == "accepted" and bool(tgt_id))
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
            "reportedAsOfDate": row_period,
            "maturityPrecision": mat_prec,
            "comparisonEligible": mark_eligible,
            "parBasis": par_basis,
            "facilityResolution": res_final,
            "reviewStatus": review_status,
            "linkedInstrumentId": tgt_id if is_attributed else None,
        }

        obs_subject = {"type": "instrument", "id": tgt_id} if is_attributed else {"type": "entity", "id": holder_ent_id}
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
                    f"Reported position as of {row_period} by {fund} ({holding_basis}, {jv_pct:.0f}% JV ownership); lender holding does not create incremental borrower debt."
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

        # ONLY confirmed + accepted + still-supported mappings generate a holds_position_in assertion!
        # Bounded to [row_period, next_iso_day(row_period)) — NEVER an open-ended in_force interval!
        if is_attributed:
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
                    "temporalBasis": "reported_position_as_of_date",
                    "reportedAsOfDate": row_period,
                    "positionMeta": pos_meta,
                    "scope": {
                        "covered": f"Reported position as of {row_period} in {raw_spv} ({par_basis}, {holding_basis})",
                        "conditions": f"Point-in-time reported holding on {row_period} only; does not establish ownership on later dates.",
                        "limitStatus": "not_applicable",
                        "release": None,
                    },
                    "sourceRefs": [src_id],
                    "effectiveFrom": row_period,
                    "effectiveTo": next_iso_day(row_period),
                    "availableOn": avail_on,
                    "recordedOn": recorded_on,
                    "reviewedThrough": recorded_on,
                    "reviewedOn": active_decided_on,
                    "evidenceStatus": "documented",
                    "operativeStatus": "in_force",
                    "reviewStatus": "accepted",
                    "rationale": reason,
                    "limitations": [
                        f"Reported position as of {row_period} ({holding_basis}); does not establish current ownership after {row_period} or create incremental borrower debt.",
                        "Q3 2026 Form 10-Q schedule omits a unique loan CUSIP; attribution rests on reviewed borrower name, lien, spread, maturity, and commitment terms.",
                    ],
                }
            )

    return cohort_counts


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
            "includedFacilityIds": sorted(rres.get("includedFacilityIds") or []),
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
    reviewed_as_of: str | None = None,
    public_redaction: bool = True,
) -> dict[str, Any]:
    """Deterministically assemble and validate the Phase 3.0 entity relationships snapshot."""
    def_as_of, def_known_by = derive_default_production_dates(deals_doc, bdc_doc, comps_doc, evidence_doc)
    sel_as_of = str(as_of or def_as_of)
    sel_known_by = str(known_by or def_known_by)
    sel_reviewed_as_of = str(reviewed_as_of or sel_known_by)

    if not is_valid_iso_date(sel_as_of) or not is_valid_iso_date(sel_known_by) or not is_valid_iso_date(sel_reviewed_as_of):
        raise EntityRelationshipError(
            f"Invalid ISO dates: asOf={sel_as_of!r}, knownBy={sel_known_by!r}, reviewedAsOf={sel_reviewed_as_of!r}.",
            code="invalid_date",
        )
    if sel_as_of > sel_known_by:
        raise EntityRelationshipError(
            f"Unsupported future scenario: asOf ({sel_as_of}) must be <= knownBy ({sel_known_by}).",
            code="invalid_date_range",
        )
    if sel_reviewed_as_of < sel_known_by:
        raise EntityRelationshipError(
            f"Invalid review cutoff: reviewedAsOf ({sel_reviewed_as_of}) cannot precede knownBy ({sel_known_by}).",
            code="invalid_date_range",
        )
    review_basis = "contemporaneous" if sel_reviewed_as_of == sel_known_by else "retrospective_review"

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

    # 1. CoreWeave (curated primary-exhibit assertions reconciled against credit_deals.json)
    _adapt_coreweave(deals_by_id, evidence_doc, sources, instruments, obligations, assertions, observations, issues)

    # 1b. IREN Hardware 3 (GPU Financing 1.0 — bounded Sep 30, 2026 case study, S1–S8 primary filings)
    _adapt_iren_hw3(deals_by_id, evidence_doc, sources, instruments, obligations, assertions, observations, issues)

    # 2. TeraWulf Hawesville & Corporate Revolver (adapted from authoritative credit_deals + comps)
    wulf_haw = deals_by_id.get("deal-2026-11-04-wulf-anthropic-google-backstop")
    if wulf_haw:
        _adapt_wulf_hawesville(
            wulf_haw,
            sources,
            instruments,
            obligations,
            assertions,
            observations,
            issues,
            recorded_on=recorded_on,
            known_by=sel_known_by,
            reviewed_as_of=sel_reviewed_as_of,
        )
    wulf_rev = deals_by_id.get("deal-2026-10-23-wulf-revolver-upsize-400m")
    if wulf_rev:
        _adapt_wulf_revolver(wulf_rev, comps_doc, ent_by_name, sources, instruments, obligations, assertions, observations, issues, recorded_on=recorded_on)

    # 3. Core Scientific Nov 2026 Bridge (adapted from authoritative credit_deals + comps)
    corz_br = deals_by_id.get("deal-2026-11-30-corz-bridge-ddtl")
    if corz_br:
        _adapt_corz_bridge(corz_br, comps_doc, ent_by_name, sources, instruments, obligations, assertions, observations, issues, recorded_on=recorded_on)

    # 4. Scoped BDC Positions (22 September 2026 rows across DDTL_VV_550, DDTL_V_450, CCAC_IV)
    bdc_cohort_counts = _adapt_bdc_positions(
        bdc_doc,
        registry_doc,
        evidence_doc,
        instruments,
        sources,
        assertions,
        observations,
        mappings,
        issues,
        recorded_on=recorded_on,
        reviewed_as_of=sel_reviewed_as_of,
    )

    # 5. Derive evidence-backed earliest public disclosure date per entity (NO blanket 2026-01-01 dates! QA Issue 4)
    src_by_id_all = {s["sourceId"]: s for s in sources}
    entity_earliest: dict[str, tuple[str, list[str]]] = {}

    def _record_ent_date(eid: str, dt_str: str, srefs: list[str]) -> None:
        if not is_valid_iso_date(dt_str):
            return
        cur = entity_earliest.get(eid)
        if cur is None or dt_str < cur[0]:
            entity_earliest[eid] = (dt_str, sorted(set(srefs)))
        elif dt_str == cur[0]:
            entity_earliest[eid] = (cur[0], sorted(set(cur[1] + srefs)))

    for ent in entities:
        eid = ent["entityId"]
        for sref in ent.get("sourceRefs") or []:
            so = src_by_id_all.get(sref)
            if so and is_valid_iso_date(so.get("availableOn")):
                _record_ent_date(eid, str(so["availableOn"]), [sref])
    for asr in assertions:
        avail = str(asr.get("availableOn") or "")
        srefs = list(asr.get("sourceRefs") or [])
        if asr["subject"]["type"] == "entity":
            _record_ent_date(asr["subject"]["id"], avail, srefs)
        if asr["object"]["type"] == "entity":
            _record_ent_date(asr["object"]["id"], avail, srefs)
    for obs in observations:
        if obs["subject"]["type"] == "entity":
            _record_ent_date(obs["subject"]["id"], str(obs.get("availableOn") or ""), list(obs.get("sourceRefs") or []))
    for m in mappings:
        if m.get("holderEntityId"):
            _record_ent_date(str(m["holderEntityId"]), str(m.get("availableOn") or ""), list(m.get("sourceRefs") or []))

    # Emit evidence-dated member_of assertions (discovery only — never legal recourse, never blanket 2026-01-01!)
    for grp in groups:
        gid = grp["groupId"]
        for eid in grp.get("memberEntityIds") or []:
            ed = entity_earliest.get(eid)
            if not ed:
                continue
            first_avail, first_srefs = ed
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
                        "conditions": f"Evidence-dated discovery membership (earliest scoped public filing {first_avail}).",
                        "limitStatus": "not_applicable",
                        "release": None,
                    },
                    "sourceRefs": first_srefs,
                    "effectiveFrom": first_avail,
                    "effectiveTo": None,
                    "availableOn": first_avail,
                    "recordedOn": recorded_on,
                    "reviewedThrough": recorded_on,
                    "evidenceStatus": "documented",
                    "operativeStatus": "in_force",
                    "reviewStatus": "accepted",
                    "rationale": f"Curated group membership aligned with js/issuers.js#{gid}, dated to earliest scoped public filing ({first_avail}); discovery scope only.",
                    "limitations": ["A research grouping has no capacity to owe money or guarantee debt."],
                }
            )

    # 6. Deal-level crosswalk mappings (scoped Credit Tape deals -> instruments)
    ins_kind_by_id = {i["instrumentId"]: i.get("kind") for i in instruments}
    deal_to_ins = defaultdict(list)
    for ins in instruments:
        for did in ins.get("dealIds") or []:
            deal_to_ins[did].append(ins["instrumentId"])
    for did in SCOPED_PILOT_DEAL_IDS:
        deal = deals_by_id.get(did)
        if not deal:
            continue
        linked = sorted(set(deal_to_ins.get(did) or []))
        primary_ins = next(
            (
                i
                for i in linked
                if ins_kind_by_id.get(i) in ("facility", "notes", "tranche")
                and not i.endswith("-guar")
                and "lease-cb" not in i
                and "notes-5250m" not in i
            ),
            next(
                (i for i in linked if not i.endswith("-guar") and "lease-cb" not in i and "notes-5250m" not in i),
                linked[0] if linked else None,
            ),
        )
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
                "maturityPrecision": classify_maturity_precision(deal.get("maturityDate")),
                "targetType": "instrument" if primary_ins else None,
                "targetId": primary_ins,
                "proposedResolution": None,
                "proposedTargetId": None,
                "candidateIds": linked,
                "candidatesRedacted": False,
                "resolution": "confirmed" if primary_ins else "unresolved",
                "reviewStatus": "accepted" if primary_ins else "proposed",
                "decidedOn": str(deal.get("date") or ""),
                "reason": f"Immutable Credit Tape deal ID '{did}' mapped explicitly to {len(linked)} instrument(s): {', '.join(linked)}.",
                "rawScheduleExcerpt": f"{deal.get('formType', '8-K')} filed {deal.get('date')}: {deal.get('issuer')} ({deal.get('instrumentType')})",
                "incomingSourceBasis": None,
                "priorReviewedBasis": None,
                "discrepancies": [],
                "sourceRefs": [],
                "availableOn": str(deal.get("date") or ""),
                "decisionHistory": [
                    {
                        "decisionId": f"dec-deal-{did}",
                        "revisionId": f"dec-deal-{did}-r1",
                        "supersedesRevisionId": None,
                        "decidedOn": str(deal.get("date") or ""),
                        "resolution": "confirmed" if primary_ins else "unresolved",
                        "reviewStatus": "accepted" if primary_ins else "proposed",
                        "targetType": "instrument" if primary_ins else None,
                        "targetId": primary_ins,
                        "basis": "credit_deal_crosswalk",
                    }
                ],
            }
        )

    # 7. Cutoff-scope snapshot collections to sel_known_by so historical snapshots contain ZERO post-cutoff artifacts
    vis_sources = [s for s in sources if str(s.get("availableOn") or "") <= sel_known_by]
    vis_source_ids = {s["sourceId"] for s in vis_sources}

    vis_instruments = [
        ins for ins in instruments
        if not (ins.get("governingSourceRefs") or []) or any(sr in vis_source_ids for sr in ins["governingSourceRefs"])
    ]
    for ins in vis_instruments:
        ins["governingSourceRefs"] = [sr for sr in (ins.get("governingSourceRefs") or []) if sr in vis_source_ids]
        # Resolve cutoff-scoped instrument terms so historical snapshots never leak future terms/accounting rates
        t_revs = ins.pop("termRevisions", None)
        if isinstance(t_revs, list) and t_revs:
            eligible_revs = [
                tr for tr in t_revs
                if isinstance(tr, dict)
                and str(tr.get("availableOn") or "") <= sel_known_by
                and all(sr in vis_source_ids for sr in (tr.get("sourceRefs") or []))
            ]
            if eligible_revs:
                eligible_revs.sort(key=lambda tr: str(tr.get("availableOn") or ""))
                chosen = eligible_revs[-1]
                for field in ("label", "pricingSummary", "maturitySummary"):
                    if field in chosen and chosen[field] is not None:
                        ins[field] = chosen[field]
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
        # Enforce review cutoff on ALL accepted legal assertions: requires an explicit ISO reviewedOn <= reviewedAsOf!
        if asr.get("reviewStatus") == "accepted" and asr.get("predicate") != "member_of":
            rev_on = asr.get("reviewedOn")
            if not is_valid_iso_date(rev_on) or str(rev_on) > sel_reviewed_as_of:
                asr = copy.deepcopy(asr)
                asr["reviewStatus"] = "proposed"
                asr["reviewedOn"] = None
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

    # Cutoff-scope entities and group members so future-disclosed entities don't leak into historical snapshots!
    vis_entity_ids: set[str] = set()
    for a in vis_assertions:
        if a["subject"]["type"] == "entity":
            vis_entity_ids.add(a["subject"]["id"])
        if a["object"]["type"] == "entity":
            vis_entity_ids.add(a["object"]["id"])
    for o in vis_observations:
        if o["subject"]["type"] == "entity":
            vis_entity_ids.add(o["subject"]["id"])
    for m in vis_mappings:
        if m.get("holderEntityId"):
            vis_entity_ids.add(str(m["holderEntityId"]))
    for i in vis_issues:
        if i["affectedType"] == "entity":
            vis_entity_ids.add(i["affectedId"])

    vis_entities = [e for e in entities if e["entityId"] in vis_entity_ids]
    for ent in vis_entities:
        ent["sourceRefs"] = [sr for sr in (ent.get("sourceRefs") or []) if sr in vis_source_ids]
        for ident in ent.get("identifiers") or []:
            ident["sourceRefs"] = [sr for sr in (ident.get("sourceRefs") or []) if sr in vis_source_ids]

    for g in groups:
        g["memberEntityIds"] = sorted(eid for eid in set(g.get("memberEntityIds") or []) if eid in vis_entity_ids)

    sources = vis_sources
    instruments = vis_instruments
    obligations = vis_obligations
    assertions = vis_assertions
    observations = vis_observations
    mappings = vis_mappings
    issues = vis_issues
    entities = vis_entities

    # Deterministic sorting of every collection by stable primary key
    groups.sort(key=lambda x: x["groupId"])
    entities.sort(key=lambda x: x["entityId"])
    redirects.sort(key=lambda x: (x["fromId"], x["toId"]))
    instruments.sort(key=lambda x: x["instrumentId"])
    obligations.sort(key=lambda x: x["obligationId"])
    sources.sort(key=lambda x: x["sourceId"])
    assertions.sort(key=lambda x: (x["assertionId"], x["revisionId"]))
    observations.sort(key=lambda x: (x["observationId"], x["revisionId"]))
    mappings.sort(key=lambda x: x["mappingId"])
    issues.sort(key=lambda x: x["issueId"])

    meth_refs = _adapt_methodology_references(deals_doc, bdc_doc, comps_doc, as_of=sel_as_of, known_by=sel_known_by)

    # Coverage ledger (explicit grain: distinct source rows, accepted vs proposed candidate vs unresolved)
    total_bdc_obs = sum(v["observed"] for v in bdc_cohort_counts.values())
    total_bdc_acc = sum(v["confirmedAccepted"] for v in bdc_cohort_counts.values())
    total_bdc_cand = sum(v["proposedCandidate"] for v in bdc_cohort_counts.values())
    total_bdc_unres = sum(v["unresolved"] for v in bdc_cohort_counts.values())
    total_bdc_conf = sum(v["conflict"] for v in bdc_cohort_counts.values())
    total_bdc_rej = sum(v["rejected"] for v in bdc_cohort_counts.values())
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
                "confirmedAcceptedCount": total_bdc_acc,
                "proposedCandidateCount": total_bdc_cand,
                "pendingCount": total_bdc_unres + total_bdc_cand,
                "unresolvedCount": total_bdc_unres,
                "conflictCount": total_bdc_conf,
                "rejectedCount": total_bdc_rej,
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

    vis_model_xwalk = [
        mp for mp in (registry_doc.get("modelProfileCrosswalk") or [])
        if mp.get("instrumentId") in vis_ins_ids
    ]

    snapshot: dict[str, Any] = {
        "schemaVersion": SCHEMA_VERSION,
        "registryVersion": str(registry_doc.get("registryVersion") or "1.0.0"),
        "asOf": sel_as_of,
        "knownBy": sel_known_by,
        "reviewedAsOf": sel_reviewed_as_of,
        "reviewBasis": review_basis,
        "publicRedacted": False,
        "reconstructionNote": (
            "Reconstructed from public primary evidence available on or before knownBy "
            f"(review cutoff reviewedAsOf={sel_reviewed_as_of}, reviewBasis={review_basis}); "
            "reproducing exact historical website rendering requires an archived publication and software version."
        ),
        "sourceVersions": source_versions,
        "coverage": coverage,
        "modelProfileCrosswalk": sorted(
            copy.deepcopy(vis_model_xwalk),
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


def _sanitize_public_mapping_reason(m: dict[str, Any]) -> str:
    """Emit public-safe mapping description retaining exact reported SPV/wording without leaking proposed targets."""
    raw_lbl = str(m.get("rawLabel") or "undisclosed obligor")
    inc = m.get("incomingSourceBasis") or {}
    sen = inc.get("seniority") or "debt position"
    rt = inc.get("rateType") or "rate"
    sp = m.get("reportedSpreadBps")
    mat = m.get("reportedMaturity") or "undisclosed"
    mprec = m.get("maturityPrecision") or "undisclosed"
    sp_txt = f" +{sp} bps" if sp is not None else ""
    base_fact = f"Reported {m.get('period') or ''} schedule: '{raw_lbl}' ({sen}, {rt}{sp_txt}, maturity {mat}, precision={mprec})."

    res = str(m.get("resolution") or "unresolved")
    rev = str(m.get("reviewStatus") or "proposed")
    if res == "candidate" and rev == "proposed":
        return f"{base_fact} Facility attribution is pending analyst review; candidate targets are withheld from public output."
    if res == "rejected":
        return f"{base_fact} Prior attribution candidate rejected on {m.get('decidedOn') or 'review'}; no facility holding attributed."
    if rev == "superseded":
        return f"{base_fact} Prior decision superseded on {m.get('decidedOn') or 'review'}; requires a new reviewed decision before attribution."
    if m.get("discrepancies"):
        fields = ", ".join(sorted({str(d.get("field") or "") for d in m["discrepancies"] if d.get("field")}))
        return f"{base_fact} Reopened due to documentary basis discrepancy ({fields}); requires a new reviewed decision."
    orig = str(m.get("reason") or "")
    # Never leak unaccepted pilot target IDs or 'confirmed' labels in non-confirmed public prose
    if any(tok in orig.lower() for tok in ("ins-crwv-ddtl-55", "ddtl 5.5", "confirmed")):
        return f"{base_fact} Facility attribution unresolved pending analyst review; candidate targets are withheld from public output."
    return orig or f"{base_fact} Facility attribution unresolved."


def redact_for_public(snapshot: dict[str, Any]) -> dict[str, Any]:
    """Project public mapping rows strictly from an allowlist (QA2-2).

    Keeps proposed targets, internal decisionHistory trails, priorReviewedBasis, and analyst
    rationale out of public JSON while preserving reported SPV/wording and analyst outputs separately.
    """
    pub = copy.deepcopy(snapshot)
    pub["publicRedacted"] = True
    projected_mappings: list[dict[str, Any]] = []
    for m in pub.get("mappings") or []:
        is_confirmed_accepted = (m.get("resolution") == "confirmed" and m.get("reviewStatus") == "accepted")
        had_cands = bool(m.get("candidateIds") or m.get("proposedTargetId"))
        row_out = {k: copy.deepcopy(m.get(k)) for k in PUBLIC_MAPPING_ALLOWLIST}
        if not is_confirmed_accepted:
            row_out["targetType"] = None
            row_out["targetId"] = None
            row_out["candidateIds"] = []
            row_out["candidatesRedacted"] = had_cands
            row_out["reason"] = _sanitize_public_mapping_reason(m)
            if m.get("discrepancies"):
                row_out["discrepancies"] = [
                    {"field": d.get("field"), "incoming": d.get("incoming"), "source": d.get("source")}
                    for d in m["discrepancies"]
                    if isinstance(d, dict)
                ]
            if row_out.get("reviewStatus") == "proposed":
                row_out["decidedOn"] = None
        else:
            row_out["candidatesRedacted"] = False
            if m.get("dataset") == "bdc_private_credit":
                row_out["candidateIds"] = []
        projected_mappings.append(row_out)
    pub["mappings"] = projected_mappings
    return pub


# ============================================================================
# Strict Schema, Graph, Citation & Invariant Validator
# ============================================================================

def validate_snapshot(
    snapshot: dict[str, Any],
    *,
    approved_deal_accessions: dict[str, dict[str, Any]] | None = None,
) -> list[str]:
    """Validate snapshot invariants strictly; raises EntityRelationshipError on any violation."""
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
    reviewed_as_of = snapshot.get("reviewedAsOf") or known_by
    if not is_valid_iso_date(as_of):
        err(f"Invalid top-level asOf date: {as_of!r}.")
    if not is_valid_iso_date(known_by):
        err(f"Invalid top-level knownBy date: {known_by!r}.")
    if not is_valid_iso_date(reviewed_as_of):
        err(f"Invalid top-level reviewedAsOf date: {reviewed_as_of!r}.")
    if is_valid_iso_date(as_of) and is_valid_iso_date(known_by) and str(as_of) > str(known_by):
        err(f"asOf ({as_of}) cannot be after knownBy ({known_by}).")
    if is_valid_iso_date(known_by) and is_valid_iso_date(reviewed_as_of) and str(reviewed_as_of) < str(known_by):
        err(f"reviewedAsOf ({reviewed_as_of}) cannot precede knownBy ({known_by}).")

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

    for eid, ent in entities_by_id.items():
        if str(ent.get("legalName") or "").strip().lower() in ("unknown", "n/a", "tbd", ""):
            err("Entity legalName cannot be blank or a shared 'Unknown' entity.", eid)

    # Redirect cycle check (T12)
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
        m = SEC_EDGAR_URL_RE.match(url)
        if m:
            url_cik, url_acc_nd = normalize_cik(m.group(1)), m.group(2)
            decl_cik = normalize_cik(src.get("cik"))
            decl_acc_nd = normalize_accession_nodash(src.get("accessionNumber"))
            if decl_cik and url_cik != decl_cik:
                err(f"Source '{sid}' URL CIK ({url_cik}) != declared cik ({decl_cik}).", sid)
            if decl_acc_nd and url_acc_nd != decl_acc_nd:
                err(f"Source '{sid}' URL accession ({url_acc_nd}) != declared accession ({decl_acc_nd}).", sid)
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
        for sh_id in ins.get("sharedAgreementIds") or []:
            if sh_id not in instruments_by_id:
                err(f"Instrument '{iid}' references unknown sharedAgreementId '{sh_id}'.", iid)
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

    # Validate mappings (QA Issue 2 & QA2-1/QA2-2: endpoints, review cutoff, holder CIK, and public allowlist!)
    is_pub_redacted = bool(snapshot.get("publicRedacted"))
    forbidden_public_keys = frozenset(
        {"decisionHistory", "priorReviewedBasis", "proposedTargetId", "proposedResolution", "reviewedSourceBasis", "reviewedTargetBasis"}
    )
    for mid, mp in mappings_by_id.items():
        res = mp.get("resolution")
        rev = mp.get("reviewStatus")
        if res not in RESOLUTION_STATUSES:
            err(f"Mapping '{mid}' has invalid resolution {res!r}.", mid)
        if rev not in REVIEW_STATUSES:
            err(f"Mapping '{mid}' has invalid reviewStatus {rev!r}.", mid)
        if is_pub_redacted:
            leaked_keys = sorted(k for k in forbidden_public_keys if k in mp)
            if leaked_keys:
                err(f"Public redacted mapping '{mid}' exposes disallowed internal field(s): {leaked_keys}.", mid)
            if not (res == "confirmed" and rev == "accepted"):
                if mp.get("candidateIds"):
                    err(f"Public redacted non-confirmed mapping '{mid}' exposes non-empty candidateIds.", mid)
                if mp.get("targetId") is not None:
                    err(f"Public redacted non-confirmed mapping '{mid}' exposes non-null targetId.", mid)
        if res == "confirmed":
            if rev != "accepted":
                err(f"Inconsistent mapping '{mid}': resolution='confirmed' requires reviewStatus='accepted' (got {rev!r}).", mid)
            ttype, tid = mp.get("targetType"), mp.get("targetId")
            if ttype not in typed_index or tid not in typed_index[ttype]:
                err(f"Confirmed mapping '{mid}' references unknown target ({ttype}, {tid}).", mid)
            dec_on = mp.get("decidedOn")
            if mp.get("dataset") == "bdc_private_credit":
                if not is_valid_iso_date(dec_on):
                    err(f"Confirmed BDC mapping '{mid}' requires an explicit ISO decidedOn approval date.", mid)
                elif is_valid_iso_date(reviewed_as_of) and str(dec_on) > str(reviewed_as_of):
                    err(f"Confirmed mapping '{mid}' decidedOn ({dec_on}) is after snapshot reviewedAsOf ({reviewed_as_of}).", mid)
            elif is_valid_iso_date(dec_on) and is_valid_iso_date(reviewed_as_of) and str(dec_on) > str(reviewed_as_of):
                err(f"Confirmed mapping '{mid}' decidedOn ({dec_on}) is after snapshot reviewedAsOf ({reviewed_as_of}).", mid)
            if mp.get("dataset") == "bdc_private_credit":
                if str(tid or "") not in FACILITY_DOCUMENTARY_PROFILES:
                    err(f"Confirmed BDC mapping '{mid}' targets '{tid}' which lacks an affirmative documentary profile.", mid)
                if mp.get("discrepancies"):
                    err(f"Confirmed BDC mapping '{mid}' cannot retain unresolved discrepancies.", mid)
                hent = entities_by_id.get(str(mp.get("holderEntityId") or ""))
                ent_ciks = {
                    normalize_cik(i.get("value"))
                    for i in ((hent or {}).get("identifiers") or [])
                    if isinstance(i, dict) and i.get("namespace") == "sec_cik" and i.get("value")
                }
                for sref in mp.get("sourceRefs") or []:
                    so = sources_by_id.get(sref)
                    if so and so.get("cik") and ent_ciks and normalize_cik(so["cik"]) not in ent_ciks:
                        err(
                            f"Confirmed BDC mapping '{mid}' holder '{mp.get('holderEntityId')}' CIK(s) {sorted(ent_ciks)} "
                            f"do not match cited source '{sref}' CIK {normalize_cik(so['cik'])}.",
                            mid,
                        )
        for sref in mp.get("sourceRefs") or []:
            if sref not in sources_by_id:
                err(f"Mapping '{mid}' references unknown sourceRef '{sref}'.", mid)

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

            if pred in SUPPORT_PREDICATES:
                gov = asr.get("governingInstrumentId")
                if not gov or gov not in instruments_by_id:
                    err(f"Support assertion '{aid}' requires valid governingInstrumentId.", aid)
                if not isinstance(asr.get("scope"), dict) or not asr["scope"].get("covered"):
                    err(f"Support assertion '{aid}' requires scope.covered.", aid)
                if not (asr.get("sourceRefs") or []):
                    err(f"Support assertion '{aid}' requires non-empty sourceRefs.", aid)
                if sid_ref == "ent-google-llc" and oid_ref in obligations_by_id:
                    if obligations_by_id[oid_ref].get("instrumentId") == "fac-wulf-2026-revolver-400m":
                        err(
                            f"Forbidden cross-obligation leak (T09): ent-google-llc cannot support fac-wulf-2026-revolver-400m obligation '{oid_ref}'.",
                            aid,
                        )
            if pred == "holds_position_in":
                mid = asr.get("mappingId")
                mp = mappings_by_id.get(str(mid or ""))
                if not mp or mp.get("resolution") != "confirmed" or mp.get("reviewStatus") != "accepted" or mp.get("targetId") != oid_ref:
                    err(
                        f"holds_position_in assertion '{aid}' requires a confirmed AND accepted mappingId targeting '{oid_ref}'.",
                        aid,
                    )
                if mp and mp.get("holderEntityId") != sid_ref:
                    err(
                        f"holds_position_in assertion '{aid}' subject '{sid_ref}' disagrees with mapping holder '{mp.get('holderEntityId')}'.",
                        aid,
                    )
                hent = entities_by_id.get(str(sid_ref or ""))
                ent_ciks = {
                    normalize_cik(i.get("value"))
                    for i in ((hent or {}).get("identifiers") or [])
                    if isinstance(i, dict) and i.get("namespace") == "sec_cik" and i.get("value")
                }
                for sref in asr.get("sourceRefs") or []:
                    so = sources_by_id.get(sref)
                    if so and so.get("cik") and ent_ciks and normalize_cik(so["cik"]) not in ent_ciks:
                        err(
                            f"holds_position_in assertion '{aid}' holder '{sid_ref}' CIK(s) {sorted(ent_ciks)} "
                            f"do not match cited source '{sref}' CIK {normalize_cik(so['cik'])}.",
                            aid,
                        )
                if asr.get("effectiveTo") is None:
                    err(
                        f"holds_position_in assertion '{aid}' cannot use an open-ended effectiveTo=null interval (must be bounded to reported position date).",
                        aid,
                    )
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
        elif asr.get("reviewStatus") == "accepted" and pred != "member_of":
            asr_rev_on = asr.get("reviewedOn")
            if not is_valid_iso_date(asr_rev_on):
                err(f"Accepted assertion '{aid}' requires an explicit ISO reviewedOn approval date.", aid)
            elif is_valid_iso_date(reviewed_as_of) and str(asr_rev_on) > str(reviewed_as_of):
                err(f"Accepted assertion '{aid}' reviewedOn ({asr_rev_on}) is after snapshot reviewedAsOf ({reviewed_as_of}).", aid)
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

    # Validate executed-document identity for any visible IREN Hardware 3 exhibits (S3-S7)
    if any(str(sid).startswith("src-iren-hw3-s") for sid in sources_by_id):
        for ex_err in _validate_iren_executed_exhibits(
            list(sources_by_id.values()), list(obligations_by_id.values()), assertions_list, strict_raise=False
        ):
            err(ex_err, "irenHardware3")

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
# Bitemporal Selection & Pure Query Functions (§4 & §5 + QA Repairs 2, 3, 4)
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
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Select active revisions under (asOf, knownBy).

    Returns `(active_accepted, pending_review, held)`.
    - Rejected / superseded assertions never enter `active_accepted` or `pending_review`.
    - Proposed assertions enter `pending_review` (never public affirmative claims).
    - Non-overlapping interval phase revisions on one assertionId select the unique phase covering `as_of`;
      overlapping competing leaves at `as_of` enter `held`.
    - Reported-position `holds_position_in` assertions project `operativeStatus='in_force'` ONLY when
      `as_of == reportedAsOfDate`, otherwise `'unknown'` with an explicit point-in-time limitation.
    """
    by_fact: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for it in items:
        by_fact[str(it[id_field])].append(it)

    active: list[dict[str, Any]] = []
    pending_review: list[dict[str, Any]] = []
    held: list[dict[str, Any]] = []

    for fact_id in sorted(by_fact.keys()):
        revs = by_fact[fact_id]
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
            # Exclude rejected/superseded reviewStatus revisions from becoming affirmative claims
            eligible_revs = [r for r in visible_revs if r.get("reviewStatus") not in ("rejected", "superseded")]
            if not eligible_revs:
                continue
            superseded_ids = {str(r["supersedesRevisionId"]) for r in eligible_revs if r.get("supersedesRevisionId")}
            leaves = [r for r in eligible_revs if str(r["revisionId"]) not in superseded_ids]

            matching: list[dict[str, Any]] = []
            for r in leaves:
                if r.get("predicate") == "holds_position_in" and r.get("temporalBasis") == "reported_position_as_of_date":
                    rep_dt = str(r.get("reportedAsOfDate") or r.get("effectiveFrom") or "")
                    if rep_dt and rep_dt <= as_of:
                        proj = copy.deepcopy(r)
                        if as_of == rep_dt:
                            proj["operativeStatus"] = "in_force"
                        else:
                            proj["operativeStatus"] = "unknown"
                            lims = list(proj.get("limitations") or [])
                            note = f"Reported position as of {rep_dt}; does not establish current ownership as of {as_of}."
                            if note not in lims:
                                lims.append(note)
                            proj["limitations"] = lims
                        matching.append(proj)
                else:
                    eff_from = str(r.get("effectiveFrom") or "")
                    eff_to = r.get("effectiveTo")
                    if eff_from <= as_of and (eff_to is None or as_of < str(eff_to)):
                        matching.append(r)

            if len(matching) > 1:
                held.append(
                    {
                        "factType": "assertion",
                        "factId": fact_id,
                        "subject": matching[0].get("subject"),
                        "object": matching[0].get("object"),
                        "governingInstrumentId": matching[0].get("governingInstrumentId"),
                        "revisionIds": sorted(str(r["revisionId"]) for r in matching),
                        "reasonCode": "conflicting_competing_revisions",
                        "reason": f"Multiple competing active revisions exist for assertion '{fact_id}' on {as_of}.",
                    }
                )
            elif len(matching) == 1:
                r = matching[0]
                if r.get("reviewStatus") == "accepted":
                    active.append(r)
                elif r.get("reviewStatus") == "proposed":
                    pending_review.append(r)

    return active, pending_review, held


def _select_state(
    snapshot: dict[str, Any],
    *,
    as_of: str | None = None,
    known_by: str | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    snap_as_of = str(snapshot.get("asOf") or "")
    snap_known_by = str(snapshot.get("knownBy") or "")
    sel_as_of = str(as_of if as_of is not None else snap_as_of)
    sel_known_by = str(known_by if known_by is not None else snap_known_by)
    if not is_valid_iso_date(sel_as_of) or not is_valid_iso_date(sel_known_by):
        return None, {"code": "invalid_date", "message": f"Invalid ISO date: asOf={sel_as_of!r}, knownBy={sel_known_by!r}."}
    if sel_as_of > sel_known_by:
        return None, {
            "code": "invalid_date_range",
            "message": f"asOf ({sel_as_of}) must be <= knownBy ({sel_known_by}); future scenarios belong outside historical queries.",
        }
    # Align Python with JS snapshot-date lock (QA3-2): require a fresh dated reconstruction instead of drifting!
    if sel_as_of != snap_as_of or sel_known_by != snap_known_by:
        return None, {
            "code": "snapshot_date_mismatch",
            "message": (
                f"Requested dates (asOf={sel_as_of}, knownBy={sel_known_by}) do not match supplied snapshot "
                f"(asOf={snap_as_of}, knownBy={snap_known_by}). Run an offline rebuild with "
                f"scripts/build_entity_relationships.py --as-of {sel_as_of} --known-by {sel_known_by}."
            ),
        }

    all_sources = {s["sourceId"]: s for s in (snapshot.get("sources") or [])}
    vis_sources = {sid: s for sid, s in all_sources.items() if str(s.get("availableOn") or "") <= sel_known_by}
    vis_source_ids = set(vis_sources.keys())
    all_source_ids = set(all_sources.keys())

    active_asr, pending_asr, held_asr = _resolve_revisions(
        snapshot.get("assertions") or [],
        id_field="assertionId",
        as_of=sel_as_of,
        known_by=sel_known_by,
        visible_source_ids=vis_source_ids,
        all_source_ids=all_source_ids,
        is_observation=False,
    )
    active_obs, _pending_obs, held_obs = _resolve_revisions(
        snapshot.get("observations") or [],
        id_field="observationId",
        as_of=sel_as_of,
        known_by=sel_known_by,
        visible_source_ids=vis_source_ids,
        all_source_ids=all_source_ids,
        is_observation=True,
    )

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

    # Active group memberships visible at (asOf, knownBy) — strictly evidence-dated!
    active_members_by_group: dict[str, set[str]] = defaultdict(set)
    for a in active_asr:
        if a["predicate"] == "member_of" and a["subject"]["type"] == "entity" and a["object"]["type"] == "group":
            active_members_by_group[a["object"]["id"]].add(a["subject"]["id"])

    return {
        "asOf": sel_as_of,
        "knownBy": sel_known_by,
        "groups": {g["groupId"]: g for g in (snapshot.get("groups") or [])},
        "activeMembersByGroup": active_members_by_group,
        "entities": {e["entityId"]: e for e in (snapshot.get("entities") or [])},
        "instruments": {i["instrumentId"]: i for i in (snapshot.get("instruments") or [])},
        "obligations": {o["obligationId"]: o for o in (snapshot.get("obligations") or [])},
        "sources": vis_sources,
        "assertions": active_asr,
        "pendingReviewAssertions": pending_asr,
        "observations": active_obs,
        "mappings": vis_mappings,
        "issues": vis_issues,
        "held": held_asr + held_obs,
        "versions": {
            "schemaVersion": snapshot.get("schemaVersion"),
            "registryVersion": snapshot.get("registryVersion"),
            "sourceVersions": snapshot.get("sourceVersions"),
            "reviewedAsOf": snapshot.get("reviewedAsOf") or sel_known_by,
            "reviewBasis": snapshot.get("reviewBasis") or "contemporaneous",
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
    pending_review: list[Any] | None = None,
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
        "pendingReview": pending_review or [],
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


def _format_party_assertion(
    asr: dict[str, Any],
    entities: dict[str, dict[str, Any]],
    *,
    link_type: str = "direct",
    underlying_obligation_id: str | None = None,
) -> dict[str, Any]:
    subj, obj, pred = asr["subject"], asr["object"], asr["predicate"]
    ent = entities.get(subj["id"]) if subj["type"] == "entity" else None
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
        "linkType": link_type,
        "underlyingObligationId": underlying_obligation_id,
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
    return entry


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

    # Strictly cutoff-scoped group members (active member_of assertions only!)
    member_ids = sorted(state["activeMembersByGroup"].get(group_id) or set())
    member_set = set(member_ids)
    member_entities = [state["entities"][eid] for eid in member_ids if eid in state["entities"]]

    ins_reasons: dict[str, list[dict[str, Any]]] = defaultdict(list)
    pending_items: list[dict[str, Any]] = []
    match_paths: list[list[str]] = []
    used_sources: set[str] = set()

    for asr in state["assertions"]:
        if asr["predicate"] == "member_of":
            if asr["object"]["id"] == group_id:
                used_sources.update(asr.get("sourceRefs") or [])
            continue
        subj, obj = asr["subject"], asr["object"]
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

    # Track proposed assertions separately under pendingReview (and allow discovery of visible instruments)
    pending_ins_ids: set[str] = set()
    for asr in state["pendingReviewAssertions"]:
        subj, obj = asr["subject"], asr["object"]
        if subj["type"] == "entity" and subj["id"] in member_set:
            ins_id = obj["id"] if obj["type"] == "instrument" else (state["obligations"].get(obj["id"]) or {}).get("instrumentId")
            if ins_id:
                pending_ins_ids.add(ins_id)
            gov_id = asr.get("governingInstrumentId")
            if gov_id and gov_id in state["instruments"] and state["instruments"][gov_id].get("parentInstrumentId") is None:
                pending_ins_ids.add(gov_id)
            pending_items.append(_format_party_assertion(asr, state["entities"]))
            used_sources.update(asr.get("sourceRefs") or [])

    # Also discover top-level governing agreements for accepted assertions (preserving child-instrument separation)
    for asr in state["assertions"]:
        subj = asr["subject"]
        if subj["type"] == "entity" and subj["id"] in member_set and asr["predicate"] != "member_of":
            gov_id = asr.get("governingInstrumentId")
            if gov_id and gov_id in state["instruments"] and state["instruments"][gov_id].get("parentInstrumentId") is None:
                if gov_id not in ins_reasons:
                    ins_reasons[gov_id].append(
                        {"entityId": subj["id"], "predicate": asr["predicate"], "capacity": asr.get("capacity"), "assertionId": asr["assertionId"]}
                    )

    # Also discover shared governing agreements (e.g. Common Terms Agreement) linked via sharedAgreementIds
    seed_ins_ids = set(ins_reasons.keys()) | pending_ins_ids
    for iid in list(seed_ins_ids):
        ins_obj = state["instruments"].get(iid)
        for sh_id in (ins_obj or {}).get("sharedAgreementIds") or []:
            if sh_id in state["instruments"] and sh_id not in ins_reasons:
                pending_ins_ids.add(sh_id)

    connected_instruments = []
    for iid in sorted(set(ins_reasons.keys()) | pending_ins_ids):
        ins = state["instruments"].get(iid)
        if not ins:
            continue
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
                "matchedVia": sorted(ins_reasons.get(iid, []), key=lambda x: (x["entityId"], x["predicate"], x["assertionId"])),
                "hasPendingReviewAssertions": iid in pending_ins_ids,
            }
        )

    group_ins_set = {x["instrumentId"] for x in connected_instruments}
    resolved_mappings = []
    unresolved_mappings = []
    for m in state["mappings"]:
        is_group_bdc = (m["dataset"] == "bdc_private_credit" and group_id == "coreweave")
        is_group_deal = (m.get("targetId") in group_ins_set)
        if not (is_group_bdc or is_group_deal):
            continue
        used_sources.update(m.get("sourceRefs") or [])
        if m["resolution"] == "confirmed" and m["reviewStatus"] == "accepted":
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
    if pending_items:
        limitations.append(
            f"Review pending: {len(pending_items)} proposed legal assertion(s) await analyst acceptance and are excluded from confirmed affirmative claims."
        )
    status = "held" if state["held"] else ("partial" if (unresolved_mappings or rel_issues or pending_items) else "ok")
    scoped_grp = dict(grp)
    scoped_grp["memberEntityIds"] = member_ids
    return _envelope(
        "groupContext",
        {"groupId": group_id, "authority": grp.get("authority")},
        state["asOf"],
        state["knownBy"],
        state["versions"],
        status=status,
        records={
            "group": scoped_grp,
            "memberEntities": member_entities,
            "instruments": connected_instruments,
            "counts": {
                "memberEntities": len(member_entities),
                "instruments": len(connected_instruments),
                "resolvedMappings": len(resolved_mappings),
                "unresolvedMappings": len(unresolved_mappings),
                "pendingReviewAssertions": len(pending_items),
            },
            "resolvedMappings": resolved_mappings,
        },
        pending_review=sorted(pending_items, key=lambda x: (x["assertionId"], x["revisionId"])),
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
    pending_roles: list[dict[str, Any]] = []
    group_memberships: list[str] = []
    related_context: list[dict[str, Any]] = []
    used_sources: set[str] = set()
    match_paths: list[list[str]] = []

    def _to_role_entry(asr: dict[str, Any]) -> dict[str, Any]:
        obj = asr["object"]
        return {
            "assertionId": asr["assertionId"],
            "revisionId": asr["revisionId"],
            "predicate": asr["predicate"],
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
            direct_roles.append(_to_role_entry(asr))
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

    for asr in state["pendingReviewAssertions"]:
        subj = asr["subject"]
        if subj["type"] == "entity" and subj["id"] == canonical_id and asr["predicate"] != "member_of":
            pending_roles.append(_to_role_entry(asr))
            used_sources.update(asr.get("sourceRefs") or [])

    # Strictly cutoff-scoped same-group companies (only entities publicly known by knownBy!)
    for gid in sorted(set(group_memberships)):
        for other_id in sorted(state["activeMembersByGroup"].get(gid) or set()):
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
        "Direct roles reflect only accepted documented legal assertions naming this exact legal entity; related group companies are listed separately as non-legal context without automatic expansion.",
        "Absence of returned support or borrowing records does not establish absence of unmodeled obligations outside pilot scope.",
    ]
    if pending_roles:
        limitations.append(
            f"Review pending: {len(pending_roles)} proposed role assertion(s) for this entity await analyst acceptance and are separated under pendingReview."
        )

    status = "held" if rel_held else ("partial" if (rel_issues or pending_roles) else "ok")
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
        pending_review=sorted(pending_roles, key=lambda x: (str(x.get("instrumentId") or ""), x["predicate"], x["assertionId"])),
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

    # Direct obligations of this instrument (+ child support agreements whose parentInstrumentId == instrument_id)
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

    # QA Issue 3: Bidirectional discovery via explicit underlyingObligationIds (e.g. lease CB-1 -> CB-1 CSA support ONLY)
    linked_support_obls: dict[str, tuple[dict[str, Any], str]] = {}
    for oid, obl in state["obligations"].items():
        if oid in ins_obl_ids:
            continue
        if obl.get("sourceRefs") and not any(s in state["sources"] for s in obl["sourceRefs"]):
            continue
        matched_uoids = [u for u in (obl.get("underlyingObligationIds") or []) if u in ins_obl_ids]
        if matched_uoids:
            linked_support_obls[oid] = (obl, sorted(matched_uoids)[0])
            used_sources.update(s for s in (obl.get("sourceRefs") or []) if s in state["sources"])

    # Also track underlying obligations referenced when querying a support agreement (separate from debt balances!)
    underlying_obls_meta: list[dict[str, Any]] = []
    seen_uobl: set[str] = set()
    for o in ins_obligations:
        for uoid in o.get("underlyingObligationIds") or []:
            if uoid in state["obligations"] and uoid not in seen_uobl:
                seen_uobl.add(uoid)
                u_obj = state["obligations"][uoid]
                underlying_obls_meta.append(
                    {
                        "obligationId": uoid,
                        "instrumentId": u_obj["instrumentId"],
                        "label": u_obj["label"],
                        "note": "Underlying obligation context only; debt balances belong to the underlying instrument and are not duplicated here.",
                    }
                )

    def _match_assertion(asr: dict[str, Any]) -> tuple[str, str | None, list[str]] | None:
        subj, obj, pred = asr["subject"], asr["object"], asr["predicate"]
        if pred == "member_of":
            return None
        # 1. Direct target match (instrument or its direct obligations)
        if obj["type"] == "instrument" and obj["id"] in scoped_ins_ids:
            return "direct", None, [instrument_id, pred, subj["id"]]
        if subj["type"] == "instrument" and subj["id"] in scoped_ins_ids and pred == "governs":
            return "governs_instrument", None, [instrument_id, pred, obj["id"]]
        if obj["type"] == "obligation" and obj["id"] in ins_obl_ids:
            return "direct", None, [instrument_id, obj["id"], pred, subj["id"]]
        # 2. Reverse governingInstrumentId match (e.g. querying ins-crwv-ddtl-55-parent-guar or ins-crwv-ddtl-45-ltd-guar!)
        if asr.get("governingInstrumentId") in scoped_ins_ids:
            uoid = obj["id"] if obj["type"] == "obligation" else None
            if uoid and uoid in state["obligations"] and uoid not in seen_uobl:
                seen_uobl.add(uoid)
                u_obj = state["obligations"][uoid]
                underlying_obls_meta.append(
                    {
                        "obligationId": uoid,
                        "instrumentId": u_obj["instrumentId"],
                        "label": u_obj["label"],
                        "note": "Underlying obligation covered by this governing agreement; debt balances remain on the underlying instrument.",
                    }
                )
            return "governing_instrument", uoid, [instrument_id, "governs", asr["assertionId"], pred, subj["id"]]
        # 3. Explicit underlyingObligationIds traversal (e.g. querying ins-wulf-hawesville-lease-cb1 -> CB-1 Google support ONLY!)
        if obj["type"] == "obligation" and obj["id"] in linked_support_obls:
            _sup_obl, uoid = linked_support_obls[obj["id"]]
            return (
                "via_underlying_obligation",
                uoid,
                [instrument_id, uoid, "supported_by", obj["id"], pred, subj["id"]],
            )
        return None

    parties_by_role: dict[str, list[dict[str, Any]]] = defaultdict(list)
    scoped_support: list[dict[str, Any]] = []
    confirmed_holdings: list[dict[str, Any]] = []
    pending_review_items: list[dict[str, Any]] = []
    seen_active_pairs: set[tuple[str, str]] = set()
    seen_pending_pairs: set[tuple[str, str]] = set()

    for asr in state["assertions"]:
        m = _match_assertion(asr)
        if not m:
            continue
        pair = (asr["assertionId"], asr["revisionId"])
        if pair in seen_active_pairs:
            continue
        seen_active_pairs.add(pair)
        link_type, uoid, mpath = m
        entry = _format_party_assertion(asr, state["entities"], link_type=link_type, underlying_obligation_id=uoid)
        pred = asr["predicate"]
        if pred == "holds_position_in":
            confirmed_holdings.append(entry)
        elif pred in SUPPORT_PREDICATES:
            scoped_support.append(entry)
            parties_by_role[pred].append(entry)
        else:
            parties_by_role[pred].append(entry)
        used_sources.update(asr.get("sourceRefs") or [])
        match_paths.append(mpath)

    for asr in state["pendingReviewAssertions"]:
        m = _match_assertion(asr)
        if not m:
            continue
        pair = (asr["assertionId"], asr["revisionId"])
        if pair in seen_pending_pairs:
            continue
        seen_pending_pairs.add(pair)
        link_type, uoid, _mpath = m
        pending_review_items.append(
            _format_party_assertion(asr, state["entities"], link_type=link_type, underlying_obligation_id=uoid)
        )
        used_sources.update(asr.get("sourceRefs") or [])

    # Observations strictly scoped to THIS instrument (never import underlying debt onto support agreements!)
    ins_obs = [
        o for o in state["observations"]
        if o["subject"]["type"] == "instrument" and o["subject"]["id"] in scoped_ins_ids
    ]
    ins_obs.sort(key=lambda x: (x["measure"], x["observationId"]))
    amounts_by_measure: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for o in ins_obs:
        amounts_by_measure[o["measure"]].append(o)
        used_sources.update(o.get("sourceRefs") or [])

    model_links = [
        mp for mp in state["modelProfileCrosswalk"]
        if mp.get("instrumentId") == instrument_id or instrument_id in (mp.get("instrumentIds") or [])
    ]

    # Connected unresolved / pending-candidate BDC items on DDTL 5.5
    unresolved_items = []
    for m in state["mappings"]:
        if m["resolution"] == "confirmed" and m["reviewStatus"] == "accepted":
            continue
        if instrument_id == "ins-crwv-ddtl-55" and m.get("cohort") == "DDTL_VV_550":
            if m["resolution"] == "candidate" and m["reviewStatus"] == "proposed":
                pending_review_items.append(
                    {
                        "itemType": "mapping_candidate",
                        "mappingId": m["mappingId"],
                        "positionKey": m["positionKey"],
                        "holderEntityId": m["holderEntityId"],
                        "holderFund": m["holderFund"],
                        "rawLabel": m["rawLabel"],
                        "reviewStatus": m["reviewStatus"],
                        "resolution": m["resolution"],
                        "reason": m["reason"],
                    }
                )
            else:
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
    # QA Issue 4: Only add Hawesville-vs-revolver comparison limitation when BOTH instruments are publicly available by knownBy!
    haw_ins = state["instruments"].get("cs-wulf-hawesville-google-lease-support")
    haw_visible = bool(
        haw_ins and (not (haw_ins.get("governingSourceRefs") or []) or any(s in state["sources"] for s in haw_ins["governingSourceRefs"]))
    )
    if instrument_id == "fac-wulf-2026-revolver-400m" and haw_visible:
        limitations.append("Google LLC Hawesville lease credit support does NOT apply to TeraWulf Inc.'s corporate revolving credit facility.")
    if pending_review_items:
        limitations.append(
            f"Review pending: {len(pending_review_items)} proposed assertion(s) / mapping candidate(s) await analyst review and are excluded from confirmed affirmative claims."
        )

    status = "held" if rel_held else ("partial" if (unresolved_items or rel_issues or pending_review_items) else "ok")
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
            "underlyingObligations": sorted(underlying_obls_meta, key=lambda x: x["obligationId"]),
            "partiesByRole": {k: sorted(v, key=lambda x: (x["entityId"], x["assertionId"])) for k, v in sorted(parties_by_role.items())},
            "scopedSupport": sorted(scoped_support, key=lambda x: (x["predicate"], x["entityId"], x["assertionId"])),
            "amountsByMeasure": dict(sorted(amounts_by_measure.items())),
            "confirmedHoldings": sorted(confirmed_holdings, key=lambda x: (x["entityId"], x["assertionId"])),
            "modelProfiles": model_links,
        },
        pending_review=sorted(
            pending_review_items,
            key=lambda x: (str(x.get("assertionId") or x.get("mappingId") or ""), str(x.get("revisionId") or "")),
        ),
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

    is_confirmed_accepted = (mp["resolution"] == "confirmed" and mp["reviewStatus"] == "accepted")
    pending = [mp] if (mp["resolution"] == "candidate" and mp["reviewStatus"] == "proposed") else []
    held_entries = (
        [
            {
                "factType": "mapping",
                "mappingId": mp["mappingId"],
                "positionKey": position_key,
                "reasonCode": "conflicting_decision_or_evidence",
                "reason": mp["reason"],
            }
        ]
        if mp["resolution"] == "conflict"
        else []
    )
    unresolved = [mp] if (not is_confirmed_accepted and not pending and not held_entries) else []
    status = "ok" if is_confirmed_accepted else ("held" if mp["resolution"] == "conflict" else "partial")
    limitations = [
        "Analytical cohort membership (bdc_population_v1) is strictly separate from legal facility attribution.",
        f"Reported BDC position as of {mp['period']}; quarterly Schedule of Investments does not establish ownership on later dates.",
    ]
    if mp.get("candidatesRedacted"):
        limitations.append("Unaccepted/unconfirmed candidate instrument IDs are withheld from the public snapshot; inspect via offline analyst --ledger mode.")
    if pending:
        limitations.append("Review pending: proposed facility attribution awaits analyst acceptance before becoming an affirmative holding.")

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
            "maturityPrecision": mp.get("maturityPrecision"),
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
            "discrepancies": mp.get("discrepancies") or [],
            "priorReviewedBasis": mp.get("priorReviewedBasis"),
            "incomingSourceBasis": mp.get("incomingSourceBasis"),
            "decisionHistory": mp.get("decisionHistory") or [],
            "reason": mp["reason"],
            "observations": obs_by_measure,
        },
        pending_review=pending,
        unresolved=unresolved,
        held=held_entries,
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
        # Also allow explain() on mappingId / positionKey (e.g. rejected, superseded, or reopened BDC mappings)
        mp = next(
            (
                m for m in state["mappings"]
                if m.get("mappingId") == assertion_id or m.get("positionKey") == assertion_id
            ),
            None,
        )
        if mp is not None:
            used_sources = set(mp.get("sourceRefs") or [])
            lims = []
            if mp.get("reviewStatus") == "proposed":
                lims.append("Review pending: this mapping decision is tagged reviewStatus='proposed' and does not emit an affirmative public holding.")
            if mp.get("reviewStatus") == "rejected":
                lims.append("Mapping rejected: attributed facility holding is withheld.")
            if mp.get("reviewStatus") == "superseded":
                lims.append("Mapping superseded: requires a new reviewed decision before attribution.")
            if mp.get("discrepancies"):
                lims.append("Reopened due to documentary basis discrepancy; prior reviewed evidence and incoming source terms are both preserved.")
            st = (
                "held" if mp.get("resolution") == "conflict"
                else ("ok" if (mp.get("resolution") == "confirmed" and mp.get("reviewStatus") == "accepted") else "partial")
            )
            return _envelope(
                "explain",
                {"assertionId": assertion_id, "revisionId": revision_id},
                state["asOf"],
                state["knownBy"],
                state["versions"],
                status=st,
                records={
                    "recordType": "mapping",
                    "mapping": mp,
                    "resolution": mp.get("resolution"),
                    "reviewStatus": mp.get("reviewStatus"),
                    "targetId": mp.get("targetId"),
                    "reason": mp.get("reason"),
                    "discrepancies": mp.get("discrepancies") or [],
                    "priorReviewedBasis": mp.get("priorReviewedBasis"),
                    "incomingSourceBasis": mp.get("incomingSourceBasis"),
                    "decisionHistory": mp.get("decisionHistory") or [],
                },
                pending_review=[mp] if (mp.get("resolution") == "candidate" and mp.get("reviewStatus") == "proposed") else [],
                unresolved=[mp] if mp.get("resolution") in ("unresolved", "conflict", "rejected") else [],
                held=[],
                issues=[],
                limitations=lims,
                evidence_refs=_collect_sources(used_sources, state["sources"]),
                match_paths=[[mp["mappingId"], mp["targetId"] or mp["resolution"]]],
            )
        return _envelope(
            "explain",
            {"assertionId": assertion_id, "revisionId": revision_id},
            state["asOf"],
            state["knownBy"],
            state["versions"],
            status="error",
            error={"code": "unknown_id", "message": f"Assertion or mapping '{assertion_id}' not found or not publicly available by {state['knownBy']}."},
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
        pending_hit = next((a for a in state["pendingReviewAssertions"] if a["assertionId"] == assertion_id), None)
        target = active_hit or pending_hit or all_revs[-1]

    superseded_by = [
        a["revisionId"] for a in all_revs if a.get("supersedesRevisionId") == target["revisionId"]
    ]
    used_sources = set(target.get("sourceRefs") or [])
    lims = list(target.get("limitations") or [])
    if target.get("reviewStatus") == "proposed":
        lims.append("Review pending: this assertion is tagged reviewStatus='proposed' and is excluded from public affirmative legal claims.")
    return _envelope(
        "explain",
        {"assertionId": assertion_id, "revisionId": target["revisionId"]},
        state["asOf"],
        state["knownBy"],
        state["versions"],
        status="partial" if target.get("reviewStatus") == "proposed" else "ok",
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
        pending_review=[target] if target.get("reviewStatus") == "proposed" else [],
        unresolved=[],
        held=[],
        issues=[],
        limitations=lims,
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
                "maturityPrecision": m.get("maturityPrecision"),
                "fundedParM": (om.get("bdc_holding_funded_par") or {}).get("value"),
                "fvM": (om.get("bdc_holding_fair_value") or {}).get("value"),
                "markPct": (om.get("bdc_mark_pct_funded_par") or {}).get("value"),
                "comparisonEligible": m["comparisonEligible"],
                "comparisonExclusionReason": m["comparisonExclusionReason"],
                "candidateInstruments": m.get("candidateIds") or [],
                "proposedTargetInstrument": m.get("proposedTargetId"),
                "resolution": m["resolution"],
                "targetInstrument": m["targetId"],
                "reviewStatus": m["reviewStatus"],
                "discrepancies": m.get("discrepancies") or [],
                "sourceRefs": m.get("sourceRefs") or [],
                "reason": m["reason"],
                "rawScheduleExcerpt": m.get("rawScheduleExcerpt") or "",
            }
        )
    rows.sort(key=lambda r: (r["cohort"], r["sourcePositionId"]))
    return rows


def reconcile_hw3_funding(
    snapshot: dict[str, Any],
    *,
    as_of: str | None = None,
    known_by: str | None = None,
    reporting_date: str | None = None,
) -> dict[str, Any]:
    """Deterministic Hardware 3 (DDTL + USPP Notes) funding reconciliation strictly from selected observations.

    Enforces exact reporting-date alignment for all point-in-time balance measures so an older
    period's balance (e.g., June 30 $525M) can NEVER be silently mixed into a September 30 total.
    Continuing contractual capacity (and dated contractual pricing terms) resolve to the latest
    observation on/before reporting_date, while point-in-time balances & accounting rates require
    exact observedOn == reporting_date.
    """
    state, err = _select_state(snapshot, as_of=as_of, known_by=known_by)
    if err:
        return {"status": "error", "error": err}
    assert state is not None

    ddtl_id = "ins-iren-hw3-ddtl"
    uspp_id = "ins-iren-hw3-uspp"
    cta_id = "ins-iren-hw3-cta"
    hedge_id = "ins-iren-hw3-hedges"
    point_in_time_measures = (
        "cumulative_funded_or_issued",
        "remaining_commitment",
        "outstanding_principal",
        "escrow_restricted_proceeds",
    )

    # Determine target reporting_date strictly from visible point-in-time balance observations (or caller override)
    if reporting_date is not None:
        if not is_valid_iso_date(reporting_date):
            return {"status": "error", "error": {"code": "invalid_reporting_date", "message": f"Invalid reporting_date: {reporting_date!r}"}}
        target_reporting_date = str(reporting_date)
    else:
        pit_dates = sorted(
            {
                str(o.get("observedOn"))
                for o in state["observations"]
                if o["subject"]["type"] == "instrument"
                and o["subject"]["id"] in (ddtl_id, uspp_id)
                and o["measure"] in point_in_time_measures
                and is_valid_iso_date(o.get("observedOn"))
            }
        )
        if pit_dates:
            target_reporting_date = pit_dates[-1]
        else:
            cap_dates = sorted(
                {
                    str(o.get("observedOn"))
                    for o in state["observations"]
                    if o["subject"]["type"] == "instrument"
                    and o["subject"]["id"] in (ddtl_id, uspp_id)
                    and o["measure"] == "contractual_capacity"
                    and is_valid_iso_date(o.get("observedOn"))
                }
            )
            target_reporting_date = cap_dates[-1] if cap_dates else state["asOf"]

    def _obs_candidates(ins_id: str, measure: str) -> list[dict[str, Any]]:
        hits = [
            o for o in state["observations"]
            if o["subject"]["type"] == "instrument"
            and o["subject"]["id"] == ins_id
            and o["measure"] == measure
            and str(o.get("observedOn") or "") <= target_reporting_date
        ]
        hits.sort(key=lambda o: (str(o.get("observedOn") or ""), str(o.get("observationId") or "")), reverse=True)
        return hits

    def _get_continuing_obs(ins_id: str, measure: str) -> dict[str, Any] | None:
        hits = _obs_candidates(ins_id, measure)
        return hits[0] if hits else None

    def _get_exact_date_obs(ins_id: str, measure: str) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
        """Return (exact_match_on_target_date, latest_prior_stale_observation)."""
        hits = _obs_candidates(ins_id, measure)
        exact = next((o for o in hits if str(o.get("observedOn") or "") == target_reporting_date), None)
        prior = next((o for o in hits if str(o.get("observedOn") or "") < target_reporting_date), None)
        return exact, prior

    def _val_dec(obs: dict[str, Any] | None) -> Decimal | None:
        if not obs or obs.get("amountStatus") != "known" or not is_finite_number(obs.get("value")):
            return None
        return Decimal(str(obs["value"]))

    def _num(d: Decimal | None) -> float | None:
        return float(d) if d is not None else None

    def _stale_meta(obs: dict[str, Any] | None) -> dict[str, Any] | None:
        if not obs or obs.get("amountStatus") != "known" or not is_finite_number(obs.get("value")):
            return None
        # Prior-only labels drop the units, so validate monetary observations first.
        measure = obs.get("measure")
        if measure in point_in_time_measures or measure == "swap_notional":
            if _check_usd_millions_dim(obs, measure, "prior") is not None:
                return None
        return {
            "value": float(Decimal(str(obs["value"]))),
            "observedOn": obs.get("observedOn"),
            "observationId": obs.get("observationId"),
        }

    def _fmt_num(d: Decimal | float) -> str:
        val = Decimal(str(d))
        if val == val.to_integral_value():
            return str(int(val))
        return format(val.normalize(), "f")

    def _check_usd_millions_dim(obs: dict[str, Any] | None, measure: str, leg: str) -> dict[str, Any] | None:
        if not obs or obs.get("amountStatus") != "known":
            return None
        cur_raw = obs.get("currency")
        unit_raw = obs.get("unit")
        cur = str(cur_raw or "").upper()
        unit = str(unit_raw or "").lower()
        if cur != "USD":
            return {
                "code": "incompatible_currency",
                "measure": measure,
                "leg": leg,
                "expectedCurrency": "USD",
                "actualCurrency": cur_raw,
                "expectedUnits": ["million", "usd_m"],
                "actualUnit": unit_raw,
                "observationId": obs.get("observationId"),
                "observedOn": obs.get("observedOn"),
                "message": f"Incompatible currency {cur_raw!r} on {measure} ({leg}); expected USD.",
            }
        if unit not in ("million", "usd_m"):
            return {
                "code": "incompatible_unit",
                "measure": measure,
                "leg": leg,
                "expectedCurrency": "USD",
                "actualCurrency": cur_raw,
                "expectedUnits": ["million", "usd_m"],
                "actualUnit": unit_raw,
                "observationId": obs.get("observationId"),
                "observedOn": obs.get("observedOn"),
                "message": f"Incompatible unit {unit_raw!r} on {measure} ({leg}); expected million or usd_m.",
            }
        return None

    def _incompat_meta(obs: dict[str, Any] | None, err: dict[str, Any] | None) -> dict[str, Any] | None:
        if not obs or not err:
            return None
        return {
            "value": float(Decimal(str(obs["value"]))) if is_finite_number(obs.get("value")) else None,
            "currency": obs.get("currency"),
            "unit": obs.get("unit"),
            "observedOn": obs.get("observedOn"),
            "observationId": obs.get("observationId"),
            "code": err["code"],
            "message": err["message"],
        }

    measures = [
        "contractual_capacity",
        "cumulative_funded_or_issued",
        "remaining_commitment",
        "outstanding_principal",
        "escrow_restricted_proceeds",
    ]
    rows: dict[str, dict[str, Any]] = {}
    missing_legs: list[str] = []
    dimension_errors: list[dict[str, Any]] = []
    valid_dec_by_leg_measure: dict[tuple[str, str], Decimal | None] = {}

    for m in measures:
        is_pit = m in point_in_time_measures
        if is_pit:
            o_d, stale_d = _get_exact_date_obs(ddtl_id, m)
            o_u, stale_u = _get_exact_date_obs(uspp_id, m)
        else:
            o_d, stale_d = _get_continuing_obs(ddtl_id, m), None
            o_u, stale_u = _get_continuing_obs(uspp_id, m), None

        dim_err_d = _check_usd_millions_dim(o_d, m, "ddtl")
        dim_err_u = _check_usd_millions_dim(o_u, m, "uspp")
        row_dim_errors = [e for e in (dim_err_d, dim_err_u) if e is not None]
        dimension_errors.extend(row_dim_errors)

        v_d = None if dim_err_d else _val_dec(o_d)
        v_u = None if dim_err_u else _val_dec(o_u)
        valid_dec_by_leg_measure[("ddtl", m)] = v_d
        valid_dec_by_leg_measure[("uspp", m)] = v_u

        if m == "escrow_restricted_proceeds":
            rows[m] = {
                "ddtl": None,
                "ddtlStatus": dim_err_d["code"] if dim_err_d else ((o_d or {}).get("amountStatus") or "not_applicable"),
                "ddtlIncompatibleObservation": _incompat_meta(o_d, dim_err_d),
                "uspp": _num(v_u),
                "usppStatus": dim_err_u["code"] if dim_err_u else ((o_u or {}).get("amountStatus") or "unavailable"),
                "usppStaleObservation": _stale_meta(stale_u) if (v_u is None and not dim_err_u) else None,
                "usppIncompatibleObservation": _incompat_meta(o_u, dim_err_u),
                "package": _num(v_u),
                "packageScope": "notes_only",
                "complete": v_u is not None and not row_dim_errors,
                "observedOn": (o_u or {}).get("observedOn"),
                "dateAlignment": "exact_reporting_date",
                "dimensionErrors": row_dim_errors,
            }
            continue

        complete = v_d is not None and v_u is not None and not row_dim_errors
        if not complete and not row_dim_errors and (v_d is not None or v_u is not None or stale_d is not None or stale_u is not None):
            if v_d is None and (v_u is not None or stale_d is not None):
                missing_legs.append(f"{m}:ddtl")
            if v_u is None and (v_d is not None or stale_u is not None):
                missing_legs.append(f"{m}:uspp")

        pkg = (v_d + v_u) if complete else None
        row_obj: dict[str, Any] = {
            "ddtl": _num(v_d),
            "ddtlStatus": dim_err_d["code"] if dim_err_d else ((o_d or {}).get("amountStatus") or ("unavailable" if is_pit else "unknown")),
            "ddtlObservedOn": (o_d or {}).get("observedOn"),
            "ddtlStaleObservation": _stale_meta(stale_d) if (is_pit and v_d is None and not dim_err_d) else None,
            "ddtlIncompatibleObservation": _incompat_meta(o_d, dim_err_d),
            "uspp": _num(v_u),
            "usppStatus": dim_err_u["code"] if dim_err_u else ((o_u or {}).get("amountStatus") or ("unavailable" if is_pit else "unknown")),
            "usppObservedOn": (o_u or {}).get("observedOn"),
            "usppStaleObservation": _stale_meta(stale_u) if (is_pit and v_u is None and not dim_err_u) else None,
            "usppIncompatibleObservation": _incompat_meta(o_u, dim_err_u),
            "package": _num(pkg),
            "complete": complete,
            "dateAlignment": "exact_reporting_date" if is_pit else "continuing_contractual",
            "precisionNote": (o_d or {}).get("precisionNote") or (o_u or {}).get("precisionNote"),
            "dimensionErrors": row_dim_errors,
        }
        if m == "outstanding_principal":
            rep_agg_obs, _ = _get_exact_date_obs(cta_id, "reported_package_outstanding_principal")
            rep_dim_err = _check_usd_millions_dim(rep_agg_obs, "reported_package_outstanding_principal", "package")
            if rep_dim_err is not None:
                dimension_errors.append(rep_dim_err)
                row_obj["dimensionErrors"] = row_dim_errors + [rep_dim_err]
                row_obj["reportedAggregate"] = {
                    "value": None,
                    "observedOn": rep_agg_obs.get("observedOn") if rep_agg_obs else None,
                    "sourceRefs": list((rep_agg_obs or {}).get("sourceRefs") or []),
                    "reconciliationStatus": "incompatible_dimension",
                }
            else:
                rep_val = _val_dec(rep_agg_obs)
                if rep_val is not None:
                    if row_dim_errors:
                        rec_st = "unreconciled_incompatible_dimension"
                    elif pkg is not None and pkg == rep_val:
                        rec_st = "reconciled"
                    elif pkg is None:
                        rec_st = "unreconciled_missing_leg"
                    else:
                        rec_st = "mismatch_with_computed_sum"
                    row_obj["reportedAggregate"] = {
                        "value": _num(rep_val),
                        "observedOn": rep_agg_obs.get("observedOn") if rep_agg_obs else None,
                        "sourceRefs": list((rep_agg_obs or {}).get("sourceRefs") or []),
                        "reconciliationStatus": rec_st,
                    }
        rows[m] = row_obj

    # Derived row: requires EXACT same reportingDate AND valid USD-millions dimensions on both inputs per leg!
    cf_d = valid_dec_by_leg_measure[("ddtl", "cumulative_funded_or_issued")]
    op_d = valid_dec_by_leg_measure[("ddtl", "outstanding_principal")]
    cf_u = valid_dec_by_leg_measure[("uspp", "cumulative_funded_or_issued")]
    op_u = valid_dec_by_leg_measure[("uspp", "outstanding_principal")]
    diff_d = (cf_d - op_d) if (cf_d is not None and op_d is not None) else None
    diff_u = (cf_u - op_u) if (cf_u is not None and op_u is not None) else None
    diff_pkg = (diff_d + diff_u) if (diff_d is not None and diff_u is not None) else None
    rows["funded_less_principal_derived"] = {
        "ddtl": _num(diff_d),
        "ddtlStatus": "known" if diff_d is not None else "unavailable",
        "uspp": _num(diff_u),
        "usppStatus": "known" if diff_u is not None else "unavailable",
        "package": _num(diff_pkg),
        "complete": diff_pkg is not None,
        "derived": True,
        "reportingDate": target_reporting_date,
        "note": "Derived difference at issuer-reported precision for matching reporting-date USD-millions observations; never mixes prior-period balances, incompatible dimensions, or infers an exact amortization schedule from rounded numbers.",
    }

    # Capacity conservation checks per leg (using dimension-validated exact reporting-date funded + remaining vs capacity)
    cap_d = valid_dec_by_leg_measure[("ddtl", "contractual_capacity")]
    rem_d = valid_dec_by_leg_measure[("ddtl", "remaining_commitment")]
    cap_u = valid_dec_by_leg_measure[("uspp", "contractual_capacity")]
    rem_u = valid_dec_by_leg_measure[("uspp", "remaining_commitment")]
    ddtl_cap_delta = ((cf_d + rem_d) - cap_d) if (cf_d is not None and rem_d is not None and cap_d is not None) else None
    uspp_cap_delta = ((cf_u + rem_u) - cap_u) if (cf_u is not None and rem_u is not None and cap_u is not None) else None
    pkg_cap_delta = (
        ((cf_d + cf_u + rem_d + rem_u) - (cap_d + cap_u))
        if all(x is not None for x in (cf_d, cf_u, rem_d, rem_u, cap_d, cap_u))
        else None
    )
    checks = {
        "ddtlCapacityReconciles": (ddtl_cap_delta == Decimal("0")) if ddtl_cap_delta is not None else None,
        "ddtlCapacityDeltaUsdM": _num(ddtl_cap_delta),
        "usppCapacityReconciles": (uspp_cap_delta == Decimal("0")) if uspp_cap_delta is not None else None,
        "usppCapacityDeltaUsdM": _num(uspp_cap_delta),
        "packageCapacityReconciles": (pkg_cap_delta == Decimal("0")) if pkg_cap_delta is not None else None,
        "packageCapacityDeltaUsdM": _num(pkg_cap_delta),
    }

    reconciliation_discrepancies: list[dict[str, Any]] = []
    if checks["ddtlCapacityReconciles"] is False and ddtl_cap_delta is not None and cf_d is not None and rem_d is not None and cap_d is not None:
        reconciliation_discrepancies.append({
            "code": "ddtl_capacity_mismatch",
            "leg": "ddtl",
            "expectedCapacityUsdM": _num(cap_d),
            "fundedPlusRemainingUsdM": _num(cf_d + rem_d),
            "deltaUsdM": _num(ddtl_cap_delta),
            "absDiscrepancyUsdM": _num(abs(ddtl_cap_delta)),
            "message": f"DDTL cumulative funded (${_fmt_num(cf_d)}M) + remaining commitment (${_fmt_num(rem_d)}M) = ${_fmt_num(cf_d + rem_d)}M vs. contractual capacity ${_fmt_num(cap_d)}M (discrepancy ${_fmt_num(abs(ddtl_cap_delta))}M).",
        })
    if checks["usppCapacityReconciles"] is False and uspp_cap_delta is not None and cf_u is not None and rem_u is not None and cap_u is not None:
        reconciliation_discrepancies.append({
            "code": "uspp_capacity_mismatch",
            "leg": "uspp",
            "expectedCapacityUsdM": _num(cap_u),
            "fundedPlusRemainingUsdM": _num(cf_u + rem_u),
            "deltaUsdM": _num(uspp_cap_delta),
            "absDiscrepancyUsdM": _num(abs(uspp_cap_delta)),
            "message": f"USPP cumulative issued (${_fmt_num(cf_u)}M) + remaining commitment (${_fmt_num(rem_u)}M) = ${_fmt_num(cf_u + rem_u)}M vs. contractual capacity ${_fmt_num(cap_u)}M (discrepancy ${_fmt_num(abs(uspp_cap_delta))}M).",
        })
    if checks["packageCapacityReconciles"] is False and pkg_cap_delta is not None and cf_d is not None and cf_u is not None and rem_d is not None and rem_u is not None and cap_d is not None and cap_u is not None:
        reconciliation_discrepancies.append({
            "code": "package_capacity_mismatch",
            "leg": "package",
            "expectedCapacityUsdM": _num(cap_d + cap_u),
            "fundedPlusRemainingUsdM": _num(cf_d + cf_u + rem_d + rem_u),
            "deltaUsdM": _num(pkg_cap_delta),
            "absDiscrepancyUsdM": _num(abs(pkg_cap_delta)),
            "message": f"Package cumulative funded/issued (${_fmt_num(cf_d + cf_u)}M) + remaining commitments (${_fmt_num(rem_d + rem_u)}M) = ${_fmt_num(cf_d + cf_u + rem_d + rem_u)}M vs. contractual capacity ${_fmt_num(cap_d + cap_u)}M (discrepancy ${_fmt_num(abs(pkg_cap_delta))}M).",
        })
    rep_agg_info = rows.get("outstanding_principal", {}).get("reportedAggregate")
    if rep_agg_info and rep_agg_info.get("reconciliationStatus") == "mismatch_with_computed_sum":
        pkg_prin = rows["outstanding_principal"].get("package")
        rep_val_f = rep_agg_info.get("value")
        delta_rep = Decimal(str(pkg_prin)) - Decimal(str(rep_val_f))
        reconciliation_discrepancies.append({
            "code": "reported_principal_aggregate_mismatch",
            "leg": "package",
            "expectedCapacityUsdM": None,
            "fundedPlusRemainingUsdM": None,
            "deltaUsdM": _num(delta_rep),
            "absDiscrepancyUsdM": _num(abs(delta_rep)),
            "message": f"Computed package outstanding principal (${_fmt_num(pkg_prin)}M) differs from reported aggregate (${_fmt_num(rep_val_f)}M) by ${_fmt_num(abs(delta_rep))}M.",
        })

    # Dated contractual pricing & period-matched accounting rates + swap notional (eliminates duplicated prose!)
    ddtl_spread_obs = _get_continuing_obs(ddtl_id, "contractual_spread")
    ddtl_undrawn_obs = _get_continuing_obs(ddtl_id, "undrawn_fee_rate")
    uspp_coupon_obs = _get_continuing_obs(uspp_id, "contractual_coupon")
    ddtl_eff_obs, ddtl_eff_stale = _get_exact_date_obs(ddtl_id, "effective_accounting_rate")
    uspp_eff_obs, uspp_eff_stale = _get_exact_date_obs(uspp_id, "effective_accounting_rate")
    swap_obs, swap_stale = _get_exact_date_obs(hedge_id, "swap_notional")
    swap_dim_err = _check_usd_millions_dim(swap_obs, "swap_notional", "hedge")
    if swap_dim_err is not None:
        dimension_errors.append(swap_dim_err)

    pricing = {
        "ddtlSpreadBps": _num(_val_dec(ddtl_spread_obs)),
        "ddtlBenchmark": (ddtl_spread_obs or {}).get("benchmark"),
        "ddtlRatingGrid": (ddtl_spread_obs or {}).get("ratingGrid"),
        "ddtlUndrawnFeePct": _num(_val_dec(ddtl_undrawn_obs)),
        "usppCouponPct": _num(_val_dec(uspp_coupon_obs)),
        "ddtlEffectiveRatePct": _num(_val_dec(ddtl_eff_obs)),
        "ddtlEffectiveRateObservedOn": (ddtl_eff_obs or {}).get("observedOn"),
        "ddtlEffectiveRateStale": _stale_meta(ddtl_eff_stale) if ddtl_eff_obs is None else None,
        "usppEffectiveRatePct": _num(_val_dec(uspp_eff_obs)),
        "usppEffectiveRateObservedOn": (uspp_eff_obs or {}).get("observedOn"),
        "usppEffectiveRateStale": _stale_meta(uspp_eff_stale) if uspp_eff_obs is None else None,
        "swapNotionalUsdM": None if swap_dim_err else _num(_val_dec(swap_obs)),
        "swapNotionalObservedOn": (swap_obs or {}).get("observedOn"),
        "swapNotionalStale": _stale_meta(swap_stale) if (swap_obs is None and not swap_dim_err) else None,
    }

    subsequent_events = [
        o for o in state["observations"]
        if o["subject"]["type"] == "instrument"
        and o["subject"]["id"] in (ddtl_id, uspp_id)
        and o["measure"] in ("escrow_release", "borrowing_draw")
        and str(o.get("observedOn") or "") > target_reporting_date
    ]
    subsequent_events.sort(key=lambda o: (str(o.get("observedOn") or ""), str(o.get("observationId") or "")))

    uniq_missing = sorted(set(missing_legs))
    if dimension_errors:
        top_status = "dimension_mismatch"
    elif reconciliation_discrepancies:
        top_status = "reconciliation_discrepancy"
    elif uniq_missing:
        top_status = "incomplete_reconciliation"
    else:
        top_status = "ok"

    return {
        "status": top_status,
        "asOf": state["asOf"],
        "knownBy": state["knownBy"],
        "reportingDate": target_reporting_date,
        "rows": rows,
        "pricing": pricing,
        "checks": checks,
        "missingLegs": uniq_missing,
        "dimensionErrors": dimension_errors,
        "reconciliationDiscrepancies": reconciliation_discrepancies,
        "subsequentEvents": subsequent_events,
    }


def apply_hw3_october1_events(
    sep30_reconciliation: dict[str, Any],
    events: list[dict[str, Any]],
) -> dict[str, Any]:
    """Idempotent replay of October 1 subsequent events without rolling them into September 30,
    coercing unknown/null amounts to zero, or fabricating October principal."""
    rows = sep30_reconciliation.get("rows") or {}
    sep30_escrow_raw = (rows.get("escrow_restricted_proceeds") or {}).get("uspp")
    sep30_escrow = Decimal(str(sep30_escrow_raw)) if is_finite_number(sep30_escrow_raw) else None
    sep30_uspp_issued_raw = (rows.get("cumulative_funded_or_issued") or {}).get("uspp")
    sep30_ddtl_funded_raw = (rows.get("cumulative_funded_or_issued") or {}).get("ddtl")

    seen_keys: set[str] = set()
    applied_events: list[dict[str, Any]] = []
    skipped_duplicates: list[str] = []
    escrow_released = Decimal("0")
    new_ddtl_borrowing = Decimal("0")
    new_uspp_issued = Decimal("0")
    escrow_release_seen = 0
    ddtl_borrowing_seen = 0
    escrow_release_complete = True
    ddtl_borrowing_complete = True
    escrow_release_issues: list[dict[str, Any]] = []
    ddtl_borrowing_issues: list[dict[str, Any]] = []

    for ev in events or []:
        if not isinstance(ev, dict):
            continue
        ek = str(ev.get("eventKey") or ev.get("observationId") or "")
        if not ek:
            continue
        if ek in seen_keys:
            skipped_duplicates.append(ek)
            continue
        seen_keys.add(ek)

        measure = ev.get("measure")
        if measure not in ("escrow_release", "borrowing_draw"):
            continue

        ev_status = ev.get("amountStatus")
        is_known = (ev_status is None or ev_status == "known") and is_finite_number(ev.get("value"))
        dim_err_code: str | None = None
        dim_err_msg: str | None = None
        if is_known:
            cur_raw = ev.get("currency")
            unit_raw = ev.get("unit")
            if str(cur_raw or "").upper() != "USD":
                dim_err_code = "incompatible_currency"
                dim_err_msg = f"Incompatible currency {cur_raw!r} on {measure}; expected USD."
            elif str(unit_raw or "").lower() not in ("million", "usd_m"):
                dim_err_code = "incompatible_unit"
                dim_err_msg = f"Incompatible unit {unit_raw!r} on {measure}; expected million or usd_m."

        if measure == "escrow_release":
            escrow_release_seen += 1
            if is_known and dim_err_code is None:
                val = Decimal(str(ev["value"]))
                escrow_released += val
                applied_events.append({
                    "eventKey": ek,
                    "date": ev.get("observedOn"),
                    "kind": "escrow_release",
                    "amountUsdM": float(val),
                    "amountStatus": "known",
                    "amountReason": ev.get("amountReason"),
                    "addsNewPrincipal": False,
                })
            else:
                escrow_release_complete = False
                st = dim_err_code or str(ev_status or "unknown")
                rsn = dim_err_msg or ev.get("amountReason") or "Escrow release amount unavailable"
                escrow_release_issues.append({"eventKey": ek, "status": st, "reason": rsn})
                applied_events.append({
                    "eventKey": ek,
                    "date": ev.get("observedOn"),
                    "kind": "escrow_release",
                    "amountUsdM": None,
                    "amountStatus": st,
                    "amountReason": rsn,
                    "addsNewPrincipal": False,
                })
        elif measure == "borrowing_draw":
            ddtl_borrowing_seen += 1
            if is_known and dim_err_code is None:
                val = Decimal(str(ev["value"]))
                new_ddtl_borrowing += val
                applied_events.append({
                    "eventKey": ek,
                    "date": ev.get("observedOn"),
                    "kind": "new_borrowing",
                    "amountUsdM": float(val),
                    "amountStatus": "known",
                    "amountReason": ev.get("amountReason"),
                    "addsNewPrincipal": True,
                })
            else:
                ddtl_borrowing_complete = False
                st = dim_err_code or str(ev_status or "unknown")
                rsn = dim_err_msg or ev.get("amountReason") or "Borrowing draw amount unavailable"
                ddtl_borrowing_issues.append({"eventKey": ek, "status": st, "reason": rsn})
                applied_events.append({
                    "eventKey": ek,
                    "date": ev.get("observedOn"),
                    "kind": "new_borrowing",
                    "amountUsdM": None,
                    "amountStatus": st,
                    "amountReason": rsn,
                    "addsNewPrincipal": True,
                })

    has_valid_release = escrow_release_seen > 0 and escrow_release_complete
    has_valid_borrowing = ddtl_borrowing_seen > 0 and ddtl_borrowing_complete
    post_escrow = (sep30_escrow - escrow_released) if (sep30_escrow is not None and has_valid_release) else None
    release_status = "absent" if escrow_release_seen == 0 else ("known" if escrow_release_complete else escrow_release_issues[0]["status"])
    borrowing_status = "absent" if ddtl_borrowing_seen == 0 else ("known" if ddtl_borrowing_complete else ddtl_borrowing_issues[0]["status"])
    return {
        "sep30Unchanged": {
            "ddtlOutstandingPrincipal": (rows.get("outstanding_principal") or {}).get("ddtl"),
            "usppOutstandingPrincipal": (rows.get("outstanding_principal") or {}).get("uspp"),
            "usppRestrictedEscrow": sep30_escrow_raw,
        },
        "appliedEvents": applied_events,
        "skippedDuplicateEventKeys": skipped_duplicates,
        "escrowReleasedUsdM": float(escrow_released) if has_valid_release else None,
        "escrowReleaseStatus": release_status,
        "postEventRestrictedEscrowUsdM": float(post_escrow) if post_escrow is not None else None,
        "postEventRestrictedEscrowStatus": "known" if post_escrow is not None else "unavailable",
        "newUsppIssuedPrincipalUsdM": float(new_uspp_issued),
        "newDdtlBorrowingUsdM": float(new_ddtl_borrowing) if has_valid_borrowing else None,
        "newDdtlBorrowingStatus": borrowing_status,
        "eventIssues": escrow_release_issues + ddtl_borrowing_issues,
        "octoberTotalPrincipalUsdM": None,
        "octoberPrincipalStatus": "unknown",
        "octoberPrincipalReason": "October 1 events do not establish an October total principal balance without reconciling all intervening monthly amortization and activity.",
        "sep30UsppIssuedUsdM": sep30_uspp_issued_raw,
        "sep30DdtlFundedUsdM": sep30_ddtl_funded_raw,
    }


def evaluate_hw3_remarketing_rule(scenario: dict[str, Any]) -> dict[str, Any]:
    """Pure contractual rule evaluator for Ex. 10.38 (Remarketing Right), Ex. 10.54 (MSA), and Interim Hedge Guarantees.

    Verbatim semantics under executed Exhibit 10.38 §§1.2, 2.1(a)–(d), 2.2(a)–(b):
    - Substantive debt shortfall coverage (§2.1(a)(i)) requires Credit Event + valid Tranche Termination + RVG Trigger.
    - Written demand (§2.1(d), internally cross-referenced as §2.1(c)) is a procedural condition to the Collateral
      Agent's enforcement rights to compel payment (starting a 5-Business-Day payment window; 4:00 p.m. Sydney cutoff)
      and expressly is NOT a condition precedent to the existence or maturity of Guarantor's liability.
    - Deemed delivery under an automatic stay (§2.1(d)) requires BOTH explicit evidence that the stay/injunction
      prevented notice delivery AND that the first Business Day after the end of the Remarketing Period has arrived.
    - Refund limb (§2.1(a)(ii)) is evaluated independently of the debt limb (own §2.1(b) credits and §2.1(c)
      Remarketing Period enforcement carve-out; inapplicable to post-Remarketing-Period enforcement).
    - Guarantee Termination Date (§1.2 & §2.2(a)) terminates the ENTIRE Remarketing Guarantee across all tranches
      on the earliest of (a) Discharge of Secured Obligations, (b) T4 Acceptance Date, or (c) all Tranche Release Dates.
    - Individual Tranche Release Date (§1.2 & §2.2(a)) releases ONLY that tranche.
    - Reinstatement (§2.2(b)) reinstates Guarantor obligations if any prior payment is avoided/returned on insolvency.
    - MSA performance guarantee (Ex. 10.54) and Interim Hedge Guarantees remain independently scoped.
    """
    sc = scenario or {}
    tranche_id = str(sc.get("trancheId") or "T2")
    all_tranches = [str(t) for t in (sc.get("allTranches") or ["T1", "T2", "T3", "T4"])]
    hedge_transferred_tranches = sorted(set(str(t) for t in (sc.get("hedgeTransferredTranches") or [])))
    hedge_state = {
        t: ("transferred_to_secured_structure" if t in hedge_transferred_tranches else "interim_parent_support_unconfirmed_transfer")
        for t in all_tranches
    }
    manager_service_failure = bool(sc.get("managerServiceFailure"))

    notes_in_escrow_only = bool(sc.get("notesInEscrowOnly"))
    borrowing_occurred = bool(sc.get("borrowingOccurred"))
    escrow_released = bool(sc.get("escrowReleased"))
    credit_event = (borrowing_occurred or escrow_released) and not notes_in_escrow_only
    tranche_terminated = bool(sc.get("trancheTerminated"))
    disposal_consummated = bool(sc.get("disposalConsummated"))
    remarketing_period_expired_unmet = bool(sc.get("remarketingPeriodExpiredUnmet"))
    rvg_trigger = disposal_consummated or remarketing_period_expired_unmet
    agent_enforced_during_remarketing = bool(sc.get("collateralAgentEnforcedDuringRemarketing"))
    agent_enforced_after_remarketing = bool(sc.get("collateralAgentEnforcedAfterRemarketingPeriod"))

    tranche_accepted = bool(sc.get("trancheAccepted"))
    t4_accepted = bool(sc.get("t4Accepted")) or (tranche_id == "T4" and tranche_accepted)
    discharge_secured = bool(sc.get("dischargeOfSecuredObligations"))
    all_tranches_released = bool(sc.get("allTranchesReleased"))
    terminated_tranche_fully_settled = bool(
        tranche_terminated
        and sc.get("ddtlPrepaidForTranche")
        and sc.get("usppRedemptionOfferMadeForTranche")
        and sc.get("upfrontAmountRepaidForTranche")
    )
    payment_avoided = bool(sc.get("paymentAvoidedOrReturned"))
    avoided_amt = sc.get("avoidedPaymentAmountUsdM")

    def _fmt_usd_m(val: float) -> str:
        d = Decimal(str(val))
        if d == d.to_integral_value():
            return f"${int(d)}M"
        return f"${format(d.normalize(), 'f')}M"

    econ_loss_note = (
        "Contractual shortfall is an arithmetic payment-formula output, not an estimate of actual payment made, "
        "ultimate economic loss, or post-subrogation recovery (§2.2(c))."
    )
    liability_vs_enforcement_note = (
        "Under Ex. 10.38 §2.1(d) (internally cross-referenced as §2.1(c)), written notice of demand is merely a "
        "procedural condition to the Collateral Agent's enforcement rights to compel payment (starting a 5-Business-Day "
        "payment window; 4:00 p.m. Sydney cutoff) and shall not be construed as a condition precedent to the existence "
        "or maturity of Guarantor's liability."
    )

    doc_debt_pmt_raw = sc.get("documentedDebtPaymentUsdM")
    doc_debt_pmt = float(Decimal(str(doc_debt_pmt_raw))) if is_finite_number(doc_debt_pmt_raw) else None
    doc_debt_pmt_status = "documented" if doc_debt_pmt is not None else "unknown"
    doc_refund_pmt_raw = sc.get("documentedRefundPaymentUsdM")
    doc_refund_pmt = float(Decimal(str(doc_refund_pmt_raw))) if is_finite_number(doc_refund_pmt_raw) else None
    doc_refund_pmt_status = "documented" if doc_refund_pmt is not None else "unknown"

    # 1. Reinstatement (§2.2(b)): avoided/returned payment upon Company insolvency reinstates obligations for that payment
    if payment_avoided:
        reinstated_val = float(Decimal(str(avoided_amt))) if is_finite_number(avoided_amt) else None
        reason_r = (
            "Under Ex. 10.38 §2.2(b), any payment of Guaranteed Obligations avoided, rescinded, or returned upon Company "
            "insolvency/bankruptcy reinstates Guarantor's obligations with respect to that payment notwithstanding prior "
            "release or termination."
        )
        return {
            "hypothetical": True,
            "trancheId": tranche_id,
            "verdict": "reinstated_avoided_payment",
            "terminationScope": "reinstated_for_avoided_payment",
            "guaranteeTerminated": False,
            "guaranteeTerminationBasis": None,
            "trancheReleased": False,
            "reinstatementTriggered": True,
            "reinstatedAmountUsdM": reinstated_val,
            "creditEventOccurred": credit_event,
            "validTrancheTermination": tranche_terminated,
            "rvgTriggerOccurred": rvg_trigger,
            "debtLimbEligible": False,
            "debtLimbTriggered": False,
            "debtLiabilityCovered": False,
            "debtLiabilityStatus": "reinstated_per_section_2_2_b",
            "calculatedContractualShortfallUsdM": None,
            "shortfallAmountStatus": "not_applicable",
            "enforcementCompellable": False,
            "debtPaymentObligationEstablished": False,
            "debtPaymentObligationStatus": "reinstated_per_section_2_2_b",
            "writtenDemandStatus": "reinstated_collateral_agent_rights",
            "demandEffectiveDeliveryBasis": None,
            "debtPaymentTiming": "immediate_reinstated_rights_per_section_2_2_b",
            "documentedDebtPaymentUsdM": doc_debt_pmt,
            "documentedDebtPaymentStatus": doc_debt_pmt_status,
            "refundLimbEligible": False,
            "refundLimbTriggered": False,
            "refundLimbCarvedOutByEnforcement": False,
            "postRemarketingEnforcementCarveOutInapplicable": False,
            "refundEvidenceStatus": "reinstated_if_upfront_payment_avoided",
            "refundPaymentObligationEstablished": False,
            "refundPayableUsdM": None,
            "documentedRefundPaymentUsdM": doc_refund_pmt,
            "documentedRefundPaymentStatus": doc_refund_pmt_status,
            "debtOutcome": {
                "eligible": False,
                "liabilityCovered": False,
                "status": "reinstated_per_section_2_2_b",
                "calculatedContractualShortfallUsdM": None,
                "shortfallAmountStatus": "not_applicable",
                "writtenDemandStatus": "reinstated_collateral_agent_rights",
                "demandEffectiveDeliveryBasis": None,
                "enforcementCompellable": False,
                "paymentTiming": "immediate_reinstated_rights_per_section_2_2_b",
                "documentedPaymentUsdM": doc_debt_pmt,
                "documentedPaymentStatus": doc_debt_pmt_status,
                "missingInputs": [] if reinstated_val is not None else ["avoidedPaymentAmountUsdM"],
                "summary": reason_r,
            },
            "refundOutcome": {
                "eligible": False,
                "carvedOutByEnforcement": False,
                "postRemarketingEnforcementCarveOutInapplicable": False,
                "status": "reinstated_if_upfront_payment_avoided",
                "refundPayableUsdM": None,
                "paymentObligationEstablished": False,
                "documentedPaymentUsdM": doc_refund_pmt,
                "documentedPaymentStatus": doc_refund_pmt_status,
                "missingInputs": [],
                "summary": "Upfront Amount refund obligations reinstate under §2.2(b) if a prior Upfront Amount payment is avoided.",
            },
            "missingInputs": [] if reinstated_val is not None else ["avoidedPaymentAmountUsdM"],
            "missingRefundInputs": [],
            "estimatedDollarLossUsdM": None,
            "ultimateEconomicLossUsdM": None,
            "economicLossMethodologyStatus": "unavailable_not_modeled",
            "economicLossNote": econ_loss_note,
            "liabilityVsEnforcementNote": liability_vs_enforcement_note,
            "amountStatus": "known" if reinstated_val is not None else "formula_missing_inputs",
            "otherTranches": {t: "unchanged_separate_state" for t in all_tranches if t != tranche_id},
            "hedgeSupportStateByTranche": hedge_state,
            "msaServicePerformanceNoticeOnly": manager_service_failure,
            "msaDebtGuaranteeCreated": False,
            "msaScopeIndependent": True,
            "reason": reason_r,
        }

    # 2. Guarantee-Wide Termination (§1.2 Guarantee Termination Date & §2.2(a))
    guarantee_term_basis: str | None = None
    if discharge_secured:
        guarantee_term_basis = "discharge_of_secured_obligations"
    elif t4_accepted:
        guarantee_term_basis = "t4_acceptance_date"
    elif all_tranches_released:
        guarantee_term_basis = "all_tranches_released"

    if guarantee_term_basis is not None:
        basis_desc = {
            "discharge_of_secured_obligations": "Discharge of Secured Obligations (§1.2(a))",
            "t4_acceptance_date": "T4 Acceptance Date (§1.2(b))",
            "all_tranches_released": "Tranche Release Date for all Tranches (§1.2(c))",
        }[guarantee_term_basis]
        reason_t = (
            f"Ex. 10.38 Guarantee Termination Date occurred via {basis_desc}: the ENTIRE Remarketing Right Guarantee "
            "is automatically released, discharged, and of no further force or effect across ALL tranches (§2.2(a), "
            "subject only to §2.2(b) insolvency reinstatement). Ex. 10.54 MSA Guarantee and Interim Hedge Guarantees "
            "remain independently governed."
        )
        return {
            "hypothetical": True,
            "trancheId": tranche_id,
            "verdict": "guarantee_terminated_wide",
            "terminationScope": "guarantee_wide",
            "guaranteeTerminated": True,
            "guaranteeTerminationBasis": guarantee_term_basis,
            "trancheReleased": True,
            "reinstatementTriggered": False,
            "reinstatedAmountUsdM": None,
            "creditEventOccurred": credit_event,
            "validTrancheTermination": tranche_terminated,
            "rvgTriggerOccurred": rvg_trigger,
            "debtLimbEligible": False,
            "debtLimbTriggered": False,
            "debtLiabilityCovered": False,
            "debtLiabilityStatus": "terminated_guarantee_wide",
            "calculatedContractualShortfallUsdM": None,
            "shortfallAmountStatus": "not_applicable",
            "enforcementCompellable": False,
            "debtPaymentObligationEstablished": False,
            "debtPaymentObligationStatus": "terminated_guarantee_wide",
            "writtenDemandStatus": "not_applicable",
            "demandEffectiveDeliveryBasis": None,
            "debtPaymentTiming": None,
            "documentedDebtPaymentUsdM": doc_debt_pmt,
            "documentedDebtPaymentStatus": doc_debt_pmt_status,
            "refundLimbEligible": False,
            "refundLimbTriggered": False,
            "refundLimbCarvedOutByEnforcement": False,
            "postRemarketingEnforcementCarveOutInapplicable": False,
            "refundEvidenceStatus": "terminated_guarantee_wide",
            "refundPaymentObligationEstablished": False,
            "refundPayableUsdM": None,
            "documentedRefundPaymentUsdM": doc_refund_pmt,
            "documentedRefundPaymentStatus": doc_refund_pmt_status,
            "debtOutcome": {
                "eligible": False,
                "liabilityCovered": False,
                "status": "terminated_guarantee_wide",
                "calculatedContractualShortfallUsdM": None,
                "shortfallAmountStatus": "not_applicable",
                "writtenDemandStatus": "not_applicable",
                "demandEffectiveDeliveryBasis": None,
                "enforcementCompellable": False,
                "paymentTiming": None,
                "documentedPaymentUsdM": doc_debt_pmt,
                "documentedPaymentStatus": doc_debt_pmt_status,
                "missingInputs": [],
                "summary": f"Debt limb terminated guarantee-wide via {basis_desc}.",
            },
            "refundOutcome": {
                "eligible": False,
                "carvedOutByEnforcement": False,
                "postRemarketingEnforcementCarveOutInapplicable": False,
                "status": "terminated_guarantee_wide",
                "refundPayableUsdM": None,
                "paymentObligationEstablished": False,
                "documentedPaymentUsdM": doc_refund_pmt,
                "documentedPaymentStatus": doc_refund_pmt_status,
                "missingInputs": [],
                "summary": f"Customer refund limb terminated guarantee-wide via {basis_desc}.",
            },
            "missingInputs": [],
            "missingRefundInputs": [],
            "estimatedDollarLossUsdM": None,
            "ultimateEconomicLossUsdM": None,
            "economicLossMethodologyStatus": "unavailable_not_modeled",
            "economicLossNote": econ_loss_note,
            "liabilityVsEnforcementNote": liability_vs_enforcement_note,
            "amountStatus": "not_applicable",
            "otherTranches": {t: "released_by_guarantee_termination" for t in all_tranches if t != tranche_id},
            "hedgeSupportStateByTranche": hedge_state,
            "msaServicePerformanceNoticeOnly": manager_service_failure,
            "msaDebtGuaranteeCreated": False,
            "msaScopeIndependent": True,
            "reason": reason_t,
        }

    # 3. Individual Tranche Release (§1.2 Tranche Release Date & §2.2(a))
    if tranche_accepted or terminated_tranche_fully_settled:
        rel_basis = "customer_acceptance" if tranche_accepted else "termination_full_settlement"
        reason_rel = (
            f"Ex. 10.38 §1.2 & §2.2(a) auto-releases ONLY {tranche_id} ({rel_basis}); remaining tranches retain "
            "their own separate states (subject to §2.2(b) reinstatement)."
        )
        return {
            "hypothetical": True,
            "trancheId": tranche_id,
            "verdict": "released_for_tranche_only",
            "terminationScope": "tranche_only",
            "guaranteeTerminated": False,
            "guaranteeTerminationBasis": None,
            "trancheReleased": True,
            "trancheReleaseBasis": rel_basis,
            "reinstatementTriggered": False,
            "reinstatedAmountUsdM": None,
            "creditEventOccurred": credit_event,
            "validTrancheTermination": tranche_terminated,
            "rvgTriggerOccurred": rvg_trigger,
            "debtLimbEligible": False,
            "debtLimbTriggered": False,
            "debtLiabilityCovered": False,
            "debtLiabilityStatus": "released_for_tranche",
            "calculatedContractualShortfallUsdM": None,
            "shortfallAmountStatus": "not_applicable",
            "enforcementCompellable": False,
            "debtPaymentObligationEstablished": False,
            "debtPaymentObligationStatus": "released_for_tranche",
            "writtenDemandStatus": "not_applicable",
            "demandEffectiveDeliveryBasis": None,
            "debtPaymentTiming": None,
            "documentedDebtPaymentUsdM": doc_debt_pmt,
            "documentedDebtPaymentStatus": doc_debt_pmt_status,
            "refundLimbEligible": False,
            "refundLimbTriggered": False,
            "refundLimbCarvedOutByEnforcement": False,
            "postRemarketingEnforcementCarveOutInapplicable": False,
            "refundEvidenceStatus": "released_for_tranche",
            "refundPaymentObligationEstablished": False,
            "refundPayableUsdM": None,
            "documentedRefundPaymentUsdM": doc_refund_pmt,
            "documentedRefundPaymentStatus": doc_refund_pmt_status,
            "debtOutcome": {
                "eligible": False,
                "liabilityCovered": False,
                "status": "released_for_tranche",
                "calculatedContractualShortfallUsdM": None,
                "shortfallAmountStatus": "not_applicable",
                "writtenDemandStatus": "not_applicable",
                "demandEffectiveDeliveryBasis": None,
                "enforcementCompellable": False,
                "paymentTiming": None,
                "documentedPaymentUsdM": doc_debt_pmt,
                "documentedPaymentStatus": doc_debt_pmt_status,
                "missingInputs": [],
                "summary": f"Debt limb released for {tranche_id} only ({rel_basis}).",
            },
            "refundOutcome": {
                "eligible": False,
                "carvedOutByEnforcement": False,
                "postRemarketingEnforcementCarveOutInapplicable": False,
                "status": "released_for_tranche",
                "refundPayableUsdM": None,
                "paymentObligationEstablished": False,
                "documentedPaymentUsdM": doc_refund_pmt,
                "documentedPaymentStatus": doc_refund_pmt_status,
                "missingInputs": [],
                "summary": f"Customer refund limb released for {tranche_id} only ({rel_basis}).",
            },
            "missingInputs": [],
            "missingRefundInputs": [],
            "estimatedDollarLossUsdM": None,
            "ultimateEconomicLossUsdM": None,
            "economicLossMethodologyStatus": "unavailable_not_modeled",
            "economicLossNote": econ_loss_note,
            "liabilityVsEnforcementNote": liability_vs_enforcement_note,
            "amountStatus": "not_applicable",
            "otherTranches": {t: "unchanged_separate_state" for t in all_tranches if t != tranche_id},
            "hedgeSupportStateByTranche": hedge_state,
            "msaServicePerformanceNoticeOnly": manager_service_failure,
            "msaDebtGuaranteeCreated": False,
            "msaScopeIndependent": True,
            "reason": reason_rel,
        }

    # 4A. Evaluate §2.1(a)(i) Debt Shortfall Limb independently (substantive coverage vs procedural enforcement)
    debt_limb_eligible = bool(credit_event and tranche_terminated and rvg_trigger)
    tranche_debt = sc.get("trancheDebtAllocatedUsdM")
    net_proceeds = sc.get("dispositionNetProceedsUsdM")
    equity_credit = sc.get("appliedEquityProceedsUsdM")
    demand_sent = bool(sc.get("writtenDemandDelivered"))
    demand_after_4pm_sydney = bool(sc.get("demandDeliveredAfter4pmSydney"))

    # Under §2.1(d), deemed delivery requires BOTH explicit predicates:
    # (1) evidence that the injunction/stay actually prevented written notice delivery
    #     (automaticStayPreventsNotice=True, OR automaticStayInEffect=True AND stayAppliesToNoticeDelivery=True), AND
    # (2) evidence that the first Business Day after the end of the Remarketing Period has arrived
    #     (firstBusinessDayAfterRemarketingPeriodReached=True; remarketingPeriodEnded alone is insufficient).
    stay_prevents_notice = bool(
        sc.get("automaticStayPreventsNotice") is True
        or (sc.get("automaticStayInEffect") is True and sc.get("stayAppliesToNoticeDelivery") is True)
    )
    stay_in_effect_unproven = bool(
        not stay_prevents_notice
        and sc.get("automaticStayInEffect") is True
        and sc.get("stayAppliesToNoticeDelivery") is not False
    )
    first_bd_post_rmk_reached = bool(sc.get("firstBusinessDayAfterRemarketingPeriodReached") is True)

    missing_debt_numeric: list[str] = []
    if debt_limb_eligible:
        if not is_finite_number(tranche_debt):
            missing_debt_numeric.append("trancheDebtAllocatedUsdM")
        if not is_finite_number(net_proceeds):
            missing_debt_numeric.append("dispositionNetProceedsUsdM")
        if not is_finite_number(equity_credit):
            missing_debt_numeric.append("appliedEquityProceedsUsdM")

    shortfall_val: float | None = None
    shortfall_status = "not_applicable"
    if debt_limb_eligible:
        if not missing_debt_numeric:
            raw_shortfall = Decimal(str(tranche_debt)) - Decimal(str(net_proceeds)) - Decimal(str(equity_credit))
            shortfall_val = float(max(Decimal("0"), raw_shortfall))
            shortfall_status = "known"
        else:
            shortfall_status = "formula_missing_inputs"

    zero_shortfall = bool(debt_limb_eligible and shortfall_val is not None and shortfall_val == 0.0)
    debt_liability_covered = bool(debt_limb_eligible and shortfall_val is not None and shortfall_val > 0.0)

    if not credit_event:
        debt_liability_status = "not_eligible_no_credit_event"
    elif not tranche_terminated:
        debt_liability_status = "not_eligible_no_tranche_termination"
    elif not rvg_trigger:
        debt_liability_status = "not_eligible_no_rvg_trigger"
    elif missing_debt_numeric:
        debt_liability_status = "eligible_inputs_missing"
    elif zero_shortfall:
        debt_liability_status = "covered_zero_shortfall"
    else:
        debt_liability_status = "covered_shortfall_computed"

    demand_effective_basis: str | None = None
    if not debt_limb_eligible or zero_shortfall:
        written_demand_status = "not_required_yet"
        debt_timing = None
        debt_payment_status = "zero_net_shortfall_no_debt_payment_due" if zero_shortfall else "not_eligible"
        enforcement_compellable = False
    elif demand_sent:
        written_demand_status = "delivered"
        if demand_after_4pm_sydney:
            demand_effective_basis = "deemed_9am_next_business_day_sydney_after_4pm_cutoff"
            debt_timing = "deemed_9am_next_business_day_sydney_plus_5_business_days"
        else:
            demand_effective_basis = "delivered_before_or_at_4pm_sydney_cutoff"
            debt_timing = "within_5_business_days_post_demand_sydney_4pm_cutoff"
        debt_payment_status = "eligible_inputs_missing" if missing_debt_numeric else "payable_within_5_business_days"
        enforcement_compellable = not missing_debt_numeric
    elif stay_prevents_notice and first_bd_post_rmk_reached:
        written_demand_status = "deemed_delivered_automatic_stay"
        demand_effective_basis = "deemed_first_business_day_post_remarketing_period"
        debt_timing = "deemed_first_business_day_post_remarketing_period_plus_5_business_days"
        debt_payment_status = "eligible_inputs_missing" if missing_debt_numeric else "payable_within_5_business_days"
        enforcement_compellable = not missing_debt_numeric
    elif stay_prevents_notice and not first_bd_post_rmk_reached:
        written_demand_status = "pending_deemed_delivery_post_remarketing_period"
        debt_timing = "pending_first_business_day_post_remarketing_period_then_5_business_days"
        debt_payment_status = (
            "eligible_inputs_missing" if missing_debt_numeric else "covered_enforcement_pending_deemed_delivery"
        )
        enforcement_compellable = False
    elif stay_in_effect_unproven:
        written_demand_status = "pending_deemed_delivery_insufficient_stay_evidence"
        debt_timing = "pending_written_demand_or_stay_deemed_delivery_evidence"
        debt_payment_status = (
            "eligible_inputs_missing" if missing_debt_numeric else "covered_enforcement_pending_stay_evidence"
        )
        enforcement_compellable = False
    else:
        written_demand_status = "pending_written_demand"
        debt_timing = "within_5_business_days_post_demand_sydney_4pm_cutoff"
        debt_payment_status = (
            "eligible_inputs_missing" if missing_debt_numeric else "covered_enforcement_pending_written_demand"
        )
        enforcement_compellable = False

    missing_inputs = list(missing_debt_numeric)
    if debt_limb_eligible and not zero_shortfall:
        if written_demand_status == "pending_written_demand":
            missing_inputs.append("writtenDemandDelivered")
        elif written_demand_status == "pending_deemed_delivery_post_remarketing_period":
            missing_inputs.append("firstBusinessDayAfterRemarketingPeriodReached")
        elif written_demand_status == "pending_deemed_delivery_insufficient_stay_evidence":
            missing_inputs.append("automaticStayPreventsNotice")
            if not first_bd_post_rmk_reached:
                missing_inputs.append("firstBusinessDayAfterRemarketingPeriodReached")

    if not credit_event:
        debt_outcome_status = "not_eligible_no_credit_event"
        debt_summary = (
            "Note issuance into escrow alone does NOT constitute a Credit Event under Ex. 10.38 §1.2 "
            "(requires Borrowing and/or Escrow Release for the tranche)."
        )
    elif not tranche_terminated:
        debt_outcome_status = "not_eligible_no_tranche_termination"
        debt_summary = "A Credit Event alone without valid Customer non-acceptance and Tranche Termination Date does not trigger §2.1(a)(i)."
    elif not rvg_trigger:
        debt_outcome_status = "not_eligible_no_rvg_trigger"
        debt_summary = "Debt limb (§2.1(a)(i)) is not triggered without an RVG Trigger."
    elif missing_debt_numeric:
        debt_outcome_status = "eligible_inputs_missing"
        debt_summary = (
            "Debt limb (§2.1(a)(i)) substantive triggers met, but contractual shortfall is unknown without "
            "tranche debt allocation, qualifying disposition Net Proceeds, and §2.1(b) Equity Proceeds."
        )
    elif zero_shortfall:
        debt_outcome_status = "zero_shortfall"
        debt_summary = "Debt shortfall $0 (qualifying Disposition Net Proceeds and §2.1(b) Equity Proceeds fully cover the tranche debt allocation)."
    elif enforcement_compellable:
        debt_outcome_status = "covered_shortfall_enforcement_compellable"
        sf_str = _fmt_usd_m(shortfall_val)
        if written_demand_status == "deemed_delivered_automatic_stay":
            debt_summary = (
                f"Debt shortfall {sf_str} covered under §2.1(a)(i) hypothetical assumptions; written notice deemed "
                "delivered on the first Business Day after the Remarketing Period under §2.1(d) (stay prevented notice; "
                "5-Business-Day payment window)."
            )
        elif demand_after_4pm_sydney:
            debt_summary = (
                f"Debt shortfall {sf_str} covered under §2.1(a)(i) hypothetical assumptions; written demand delivered "
                "after 4:00 p.m. Sydney time is deemed delivered at 9:00 a.m. Sydney time on the next Business Day "
                "(starting the 5-Business-Day payment window under §2.1(d))."
            )
        else:
            debt_summary = (
                f"Debt shortfall {sf_str} covered under §2.1(a)(i) hypothetical assumptions; written demand delivered "
                "(5-Business-Day payment window under §2.1(d); 4:00 p.m. Sydney cutoff)."
            )
    else:
        debt_outcome_status = "covered_shortfall_enforcement_pending"
        sf_str = _fmt_usd_m(shortfall_val)
        if written_demand_status == "pending_deemed_delivery_post_remarketing_period":
            debt_summary = (
                f"Debt shortfall {sf_str} covered under §2.1(a)(i) hypothetical assumptions; stay prevents notice delivery, "
                "but deemed delivery under §2.1(d) requires arrival of the first Business Day after the end of the "
                "Remarketing Period (absence of demand alone does not settle whether liability exists or has matured)."
            )
        elif written_demand_status == "pending_deemed_delivery_insufficient_stay_evidence":
            debt_summary = (
                f"Debt shortfall {sf_str} covered under §2.1(a)(i) hypothetical assumptions; automatic-stay deemed delivery "
                "under §2.1(d) is NOT established without evidence both that the stay prevented notice delivery and that "
                "the first Business Day after the end of the Remarketing Period has arrived (absence of demand alone "
                "does not settle whether liability exists or has matured)."
            )
        else:
            debt_summary = (
                f"Debt shortfall {sf_str} covered under §2.1(a)(i) hypothetical assumptions; written demand governs "
                "Collateral Agent enforcement and starts a 5-Business-Day payment window under §2.1(d) (4:00 p.m. Sydney "
                "cutoff), and its absence alone does not settle whether liability exists or has matured."
            )

    debt_outcome = {
        "eligible": debt_limb_eligible,
        "liabilityCovered": debt_liability_covered,
        "status": debt_outcome_status,
        "calculatedContractualShortfallUsdM": shortfall_val,
        "shortfallAmountStatus": shortfall_status,
        "writtenDemandStatus": written_demand_status,
        "demandEffectiveDeliveryBasis": demand_effective_basis,
        "enforcementCompellable": enforcement_compellable,
        "paymentTiming": debt_timing,
        "documentedPaymentUsdM": doc_debt_pmt,
        "documentedPaymentStatus": doc_debt_pmt_status,
        "missingInputs": missing_inputs,
        "summary": debt_summary,
    }

    # 4B. Evaluate §2.1(a)(ii) Refund Limb independently (own credits & §2.1(c) enforcement carve-out!)
    refund_carved_out = bool(agent_enforced_during_remarketing)
    post_rmk_inapp = bool(agent_enforced_after_remarketing and not refund_carved_out)
    refund_limb_eligible = bool(credit_event and tranche_terminated and not refund_carved_out)
    upfront_already_repaid = bool(sc.get("upfrontAmountAlreadyRepaid"))
    upfront_due_under_contract = sc.get("upfrontAmountDueUnderContract")
    unpaid_upfront_raw = sc.get("unpaidUpfrontAmountDueUsdM")
    refund_equity_raw = sc.get("appliedRefundEquityProceedsUsdM")
    refund_equity = Decimal(str(refund_equity_raw)) if is_finite_number(refund_equity_raw) else Decimal("0")

    missing_refund_inputs: list[str] = []
    refund_payable: float | None = None
    refund_payment_established = False

    if not credit_event or not tranche_terminated:
        refund_evidence_status = "not_eligible"
        refund_summary = "Customer refund limb (§2.1(a)(ii)) is not triggered without a Credit Event and valid Tranche Termination Date."
    elif refund_carved_out:
        refund_evidence_status = "carved_out_by_enforcement"
        refund_payable = 0.0
        refund_summary = (
            "Customer refund (§2.1(a)(ii)) is carved out ($0) under §2.1(c) because the Collateral Agent commenced "
            "enforcement or took control of Collateral during the Remarketing Period."
        )
    elif upfront_already_repaid or (is_finite_number(unpaid_upfront_raw) and Decimal(str(unpaid_upfront_raw)) == Decimal("0")):
        refund_evidence_status = "none_already_repaid"
        refund_payable = 0.0
        refund_summary = "Customer refund $0 (Upfront Amount already repaid by the Company / no unpaid amount due)."
    else:
        if upfront_due_under_contract is not True:
            missing_refund_inputs.append("upfrontAmountDueUnderContract")
        if not is_finite_number(unpaid_upfront_raw) or Decimal(str(unpaid_upfront_raw)) < Decimal("0"):
            missing_refund_inputs.append("unpaidUpfrontAmountDueUsdM")
        if not missing_refund_inputs:
            refund_payable = float(max(Decimal("0"), Decimal(str(unpaid_upfront_raw)) - refund_equity))
            refund_payment_established = refund_payable > 0.0
            if refund_payment_established:
                refund_evidence_status = "payable_when_due_without_demand"
                carve_note = (
                    " (§2.1(c) carve-out is inapplicable because Collateral Agent enforcement occurred after the Remarketing Period ended)"
                    if post_rmk_inapp
                    else " (§2.1(a)(ii), automatic when due without Collateral Agent demand; no §2.1(c) Remarketing Period enforcement carve-out)"
                )
                refund_summary = f"Customer refund payable {_fmt_usd_m(refund_payable)} under the hypothetical assumptions{carve_note}."
            else:
                refund_evidence_status = "offset_in_full_by_equity_proceeds"
                refund_summary = "Customer refund $0 (offset in full by §2.1(b) refund Equity Proceeds credit)."
        else:
            refund_evidence_status = "insufficient_evidence"
            refund_summary = (
                "Customer refund (§2.1(a)(ii)) eligibility met, but unpaid Upfront Amount due under the Customer "
                "Contract is unknown (insufficient evidence)."
            )

    refund_outcome = {
        "eligible": refund_limb_eligible,
        "carvedOutByEnforcement": refund_carved_out,
        "postRemarketingEnforcementCarveOutInapplicable": post_rmk_inapp,
        "status": refund_evidence_status,
        "refundPayableUsdM": refund_payable,
        "paymentObligationEstablished": refund_payment_established,
        "documentedPaymentUsdM": doc_refund_pmt,
        "documentedPaymentStatus": doc_refund_pmt_status,
        "missingInputs": missing_refund_inputs,
        "summary": refund_summary,
    }

    # 4C. Synthesize top-level verdict & non-contradictory combined summary from BOTH limbs
    if not credit_event:
        verdict = "insufficient_evidence"
        reason = debt_summary
    elif not tranche_terminated:
        verdict = "insufficient_evidence"
        reason = "A Credit Event alone without valid Customer non-acceptance and Tranche Termination Date establishes neither debt shortfall coverage nor a customer refund obligation."
    else:
        if not rvg_trigger:
            if refund_payment_established:
                verdict = "refund_payable_without_demand_debt_limb_not_triggered"
            elif refund_evidence_status in ("none_already_repaid", "offset_in_full_by_equity_proceeds"):
                verdict = "no_refund_due_debt_limb_not_triggered"
            elif refund_carved_out:
                verdict = "refund_carved_out_debt_limb_not_triggered"
            else:
                verdict = "refund_limb_eligible_insufficient_evidence_debt_limb_not_triggered"
        elif zero_shortfall:
            if refund_payment_established:
                verdict = "zero_debt_shortfall_refund_payable"
            elif refund_evidence_status in ("none_already_repaid", "offset_in_full_by_equity_proceeds", "carved_out_by_enforcement"):
                verdict = "zero_net_shortfall_no_payment_due"
            else:
                verdict = "zero_debt_shortfall_refund_unestablished"
        elif missing_debt_numeric:
            verdict = "debt_inputs_missing_refund_payable" if refund_payment_established else "conditional_triggers_met_inputs_missing"
        elif enforcement_compellable:
            verdict = "conditional_triggers_met"
        elif written_demand_status == "pending_deemed_delivery_post_remarketing_period":
            verdict = "debt_shortfall_computed_pending_deemed_delivery"
        elif written_demand_status == "pending_deemed_delivery_insufficient_stay_evidence":
            verdict = "debt_shortfall_computed_insufficient_stay_evidence"
        else:
            verdict = "debt_shortfall_computed_pending_written_demand"

        pmt_tail = (
            "Actual payment and ultimate economic loss unknown."
            if (doc_debt_pmt is None and doc_refund_pmt is None)
            else "Ultimate economic loss unknown."
        )
        reason = f"{debt_summary} {refund_summary} {pmt_tail}"

    return {
        "hypothetical": True,
        "trancheId": tranche_id,
        "verdict": verdict,
        "terminationScope": "none",
        "guaranteeTerminated": False,
        "guaranteeTerminationBasis": None,
        "trancheReleased": False,
        "reinstatementTriggered": False,
        "reinstatedAmountUsdM": None,
        "creditEventOccurred": credit_event,
        "validTrancheTermination": tranche_terminated,
        "rvgTriggerOccurred": rvg_trigger,
        "debtLimbEligible": debt_limb_eligible,
        "debtLimbTriggered": debt_limb_eligible,
        "debtLiabilityCovered": debt_liability_covered,
        "debtLiabilityStatus": debt_liability_status,
        "calculatedContractualShortfallUsdM": shortfall_val,
        "shortfallAmountStatus": shortfall_status,
        "enforcementCompellable": enforcement_compellable,
        "debtPaymentObligationEstablished": enforcement_compellable,
        "debtPaymentObligationStatus": debt_payment_status,
        "writtenDemandStatus": written_demand_status,
        "demandEffectiveDeliveryBasis": demand_effective_basis,
        "debtPaymentTiming": debt_timing,
        "documentedDebtPaymentUsdM": doc_debt_pmt,
        "documentedDebtPaymentStatus": doc_debt_pmt_status,
        "refundLimbEligible": refund_limb_eligible,
        "refundLimbTriggered": refund_payment_established,
        "refundLimbCarvedOutByEnforcement": refund_carved_out,
        "postRemarketingEnforcementCarveOutInapplicable": post_rmk_inapp,
        "refundEvidenceStatus": refund_evidence_status,
        "refundPaymentObligationEstablished": refund_payment_established,
        "refundPayableUsdM": refund_payable,
        "documentedRefundPaymentUsdM": doc_refund_pmt,
        "documentedRefundPaymentStatus": doc_refund_pmt_status,
        "debtOutcome": debt_outcome,
        "refundOutcome": refund_outcome,
        "missingInputs": missing_inputs,
        "missingRefundInputs": missing_refund_inputs,
        "estimatedDollarLossUsdM": None,
        "ultimateEconomicLossUsdM": None,
        "economicLossMethodologyStatus": "unavailable_not_modeled",
        "economicLossNote": econ_loss_note,
        "liabilityVsEnforcementNote": liability_vs_enforcement_note,
        "amountStatus": shortfall_status,
        "otherTranches": {t: "unchanged_separate_state" for t in all_tranches if t != tranche_id},
        "hedgeSupportStateByTranche": hedge_state,
        "msaServicePerformanceNoticeOnly": manager_service_failure,
        "msaDebtGuaranteeCreated": False,
        "msaScopeIndependent": True,
        "reason": reason,
    }


def evaluate_hw3_covenant_rule(scenario: dict[str, Any]) -> dict[str, Any]:
    """Pure rule-boundary evaluator for CTA §6.12, Cash Trap, Resizing §5.25, and LTC Event (A10 — strictly hypothetical rule check, never an observed real-world breach)."""
    sc = scenario or {}
    rule = str(sc.get("rule") or "")
    if rule == "dscr_min_105":
        dscr = Decimal(str(sc["dscr"]))
        breach = dscr < Decimal("1.05")
        return {
            "hypothetical": True,
            "observedRealWorldBreach": False,
            "rule": rule,
            "clause": "CTA §6.12 / §7.2",
            "threshold": 1.05,
            "triggered": breach,
            "equityCureAvailable": breach,
            "note": "Strict inequality: DSCR < 1.05:1.00 breaches Financial Covenant (subject to §7.2 Equity Cure); exact 1.05:1.00 is compliant.",
        }
    if rule == "cash_trap":
        dscr = Decimal(str(sc["dscr"]))
        months = int(sc.get("consecutiveMonths") or 1)
        cash_trap = dscr < Decimal("1.10")
        prepay_event = cash_trap and months >= 6
        return {
            "hypothetical": True,
            "observedRealWorldBreach": False,
            "rule": rule,
            "clause": "CTA Definitions; S3 §2.09(b)(v); S4 §8.6(a)(iv)",
            "threshold": 1.10,
            "cashTrapEventTriggered": cash_trap,
            "cashTrapPrepaymentEventTriggered": prepay_event,
            "consecutiveMonths": months,
            "note": "Strict inequality: DSCR < 1.10:1.00 triggers initial Cash Trap Event; continuing for 6 consecutive months triggers Cash Trap Prepayment Event (exact 1.10:1.00 does not trigger).",
        }
    if rule == "resizing_120":
        proj_dscr = Decimal(str(sc["projectedDscr"]))
        triggered = proj_dscr < Decimal("1.20")
        return {
            "hypothetical": True,
            "observedRealWorldBreach": False,
            "rule": rule,
            "clause": "CTA §5.25; S3 §2.09(b)(vii); S4 §8.6(a)(vi)",
            "threshold": 1.20,
            "triggered": triggered,
            "note": "Strict inequality: Projected DSCR < 1.20:1.00 at T3 or T4 Resizing Trigger Date triggers Resizing Trigger Event (exact 1.20:1.00 is compliant).",
        }
    if rule == "ltc_65":
        debt = Decimal(str(sc["aggregateDebtUsdM"]))
        capex = Decimal(str(sc["infraCapexUsdM"]))
        depr = Decimal(str(sc["gpuDepreciatedAmountUsdM"]))
        net_base = max(Decimal("0"), capex - depr)
        threshold_amt = Decimal("0.65") * net_base
        triggered = debt > threshold_amt
        return {
            "hypothetical": True,
            "observedRealWorldBreach": False,
            "rule": rule,
            "clause": "CTA Definition (LTC Event); S3 §2.09(b)(vi); S4 §8.6(a)(v)",
            "thresholdPct": 65.0,
            "ltcThresholdAmountUsdM": float(threshold_amt),
            "triggered": triggered,
            "note": "Strict inequality: aggregate Loans + Notes > 65% of max(0, Infrastructure CapEx - GPU Depreciated Amount) triggers LTC Event (exact 65.0% does not trigger).",
        }
    raise ValueError(f"Unknown HW3 covenant rule: {rule!r}")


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
