#!/usr/bin/env python3
"""Enforceable research methodology rules & evaluators for RegWatch.

Pilot rule: ``coupon_gap_v1`` (Galaxy Helios II vs. Hut 8 Beacon Point & River Bend).
Computes versioned, self-contained metric results from primary records in
``data/credit_deals.json`` with strict input validation, zero silent peer-set
fallback, and explicit separation from Report 01's two-deal bullet YTM measure
(``ytm_gap_ercot_2deal_v1``).

Python 3.11 standard library only.
"""

from __future__ import annotations

import math
from decimal import Decimal, ROUND_HALF_UP
from typing import Any


class MethodologyHoldError(ValueError):
    """Raised when a methodology rule cannot be validly evaluated and must be held."""

    def __init__(self, rule_id: str, reason: str, code: str = "input_invalid") -> None:
        super().__init__(f"[{rule_id}] {reason}")
        self.rule_id = rule_id
        self.reason = reason
        self.code = code


# Registered separate measures so audits can verify two distinct questions coexist
# without being cross-labeled as one another.
SEPARATE_MEASURES_REGISTRY: dict[str, dict[str, Any]] = {
    "ytm_gap_ercot_2deal_v1": {
        "ruleId": "ytm_gap_ercot_2deal_v1",
        "measure": "bullet_ytm_gap",
        "unit": "bp",
        "basis": "subject bullet YTM minus single peer bullet YTM",
        "subjectId": "deal-2026-07-28-glxy-helios-ii-3507m",
        "peerIds": ["deal-2026-06-10-hut-beacon-point-4250m"],
        "reportPath": "reports/ai-credit-grid-risk.html#dossier",
        "approximateHistoricalBp": 388,
        "description": (
            "Report 01 two-deal bullet yield-to-maturity comparison "
            "(Galaxy Helios II 10.00% vs. Hut 8 Beacon Point 6.13%, ~388 bp)."
        ),
    }
}


COUPON_GAP_V1_RULE: dict[str, Any] = {
    "ruleId": "coupon_gap_v1",
    "ruleVersion": "1.0.0",
    "measure": "coupon_gap",
    "unit": "bp",
    "selectionMode": "fixed_historical_illustration",
    "question": "How far apart were the contractual coupons on these three fixed-rate transactions?",
    "basis": "subject minus unweighted peer mean",
    "subjectId": "deal-2026-07-28-glxy-helios-ii-3507m",
    "peerIds": [
        "deal-2026-06-10-hut-beacon-point-4250m",
        "deal-2026-05-01-hut-river-bend-3250m",
    ],
    "shortNames": {
        "deal-2026-07-28-glxy-helios-ii-3507m": "Galaxy Helios II",
        "deal-2026-06-10-hut-beacon-point-4250m": "Hut 8 Beacon Point",
        "deal-2026-05-01-hut-river-bend-3250m": "Hut 8 River Bend",
    },
    "shortLabel": "Galaxy vs. two Hut 8 issues",
    "meaning": (
        "Difference in contractual coupons across the named three-deal sample. "
        "Neither yield to maturity nor spread to a benchmark."
    ),
    "missingDataPolicy": (
        "If any subject or peer record is missing, duplicated, or lacks a numeric coupon, "
        "hold and suppress this metric with an explicit reason; never silently drop to a one-peer mean."
    ),
    "separateRelatedMeasure": SEPARATE_MEASURES_REGISTRY["ytm_gap_ercot_2deal_v1"],
}


def _round_half_up(d: Decimal, places: str) -> Decimal:
    return d.quantize(Decimal(places), rounding=ROUND_HALF_UP)


def _display_name(deal: dict[str, Any], rule: dict[str, Any]) -> str:
    short_map = rule.get("shortNames") or {}
    did = str(deal.get("id") or "")
    if did in short_map:
        return str(short_map[did])
    return str(deal.get("issuer") or deal.get("ticker") or did).strip()


def _extract_observation(deals: list[dict[str, Any]], deal_id: str, rule: dict[str, Any]) -> dict[str, Any]:
    rule_id = str(rule.get("ruleId") or "coupon_gap_v1")
    hits = [d for d in deals if isinstance(d, dict) and d.get("id") == deal_id]
    if len(hits) == 0:
        raise MethodologyHoldError(
            rule_id,
            f"Required record '{deal_id}' is missing from source dataset; refusing to substitute or narrow peer set.",
            code="missing_record",
        )
    if len(hits) > 1:
        raise MethodologyHoldError(
            rule_id,
            f"Duplicate records found for '{deal_id}' ({len(hits)} matches); refusing to evaluate ambiguous sample.",
            code="duplicate_record",
        )
    d = hits[0]
    raw_cpn = d.get("coupon_rate_pct")
    if isinstance(raw_cpn, bool) or not isinstance(raw_cpn, (int, float)) or not math.isfinite(float(raw_cpn)):
        raise MethodologyHoldError(
            rule_id,
            f"Record '{deal_id}' is missing a finite numeric coupon_rate_pct.",
            code="missing_coupon",
        )
    mat = str(d.get("maturityDate") or "").strip()
    dt = str(d.get("date") or "").strip()
    src = str(d.get("sourceUrl") or "").strip()
    if not mat:
        raise MethodologyHoldError(
            rule_id,
            f"Record '{deal_id}' is missing maturityDate metadata.",
            code="missing_metadata",
        )
    if not dt or not src:
        raise MethodologyHoldError(
            rule_id,
            f"Record '{deal_id}' is missing filing date or primary sourceUrl.",
            code="missing_evidence",
        )
    return {
        "id": deal_id,
        "ticker": str(d.get("ticker") or "").strip(),
        "name": _display_name(d, rule),
        "issuer": str(d.get("issuer") or "").strip(),
        "amountUsdM": float(d["amountUsdM"]) if d.get("amountUsdM") is not None else None,
        "couponPct": float(raw_cpn),
        "issuePrice": float(d["issue_price"]) if isinstance(d.get("issue_price"), (int, float)) else None,
        "date": dt,
        "maturityDate": mat,
        "maturityYm": mat[:7],
        "formType": str(d.get("formType") or "8-K").strip(),
        "accessionNumber": str(d.get("accessionNumber") or "").strip(),
        "sourceUrl": src,
    }


def build_evidence_href(observation_ids: list[str], subject_id: str, rule_id: str) -> str:
    ids_csv = ",".join(observation_ids)
    return f"#exposure?mode=credit&ids={ids_csv}&subject={subject_id}&rule={rule_id}"


def evaluate_coupon_gap_v1(
    deals: list[dict[str, Any]],
    *,
    snapshot: str,
    rule: dict[str, Any] = COUPON_GAP_V1_RULE,
) -> dict[str, Any]:
    """Deterministically evaluate ``coupon_gap_v1`` from primary deal records.

    Raises ``MethodologyHoldError`` if any rule invariant or mandatory input fails.
    """
    rule_id = str(rule.get("ruleId") or "")
    if rule_id != "coupon_gap_v1":
        raise MethodologyHoldError(rule_id or "unknown", f"Unsupported ruleId '{rule_id}'.", code="invalid_rule")
    snap = str(snapshot or "").strip()
    if not snap:
        raise MethodologyHoldError(rule_id, "Missing source snapshot identifier.", code="missing_snapshot")

    subject_id = str(rule.get("subjectId") or "").strip()
    peer_ids = [str(p).strip() for p in (rule.get("peerIds") or []) if str(p).strip()]
    if not subject_id or not peer_ids:
        raise MethodologyHoldError(rule_id, "Rule requires a subjectId and at least one peerId.", code="invalid_spec")

    all_ids = [subject_id, *peer_ids]
    if len(set(all_ids)) != len(all_ids):
        raise MethodologyHoldError(
            rule_id,
            "Duplicate or self-comparison ID detected in rule specification.",
            code="duplicate_spec_id",
        )

    subject = _extract_observation(deals, subject_id, rule)
    peers = [_extract_observation(deals, pid, rule) for pid in peer_ids]
    sample = [subject, *peers]

    subj_dec = Decimal(str(subject["couponPct"]))
    peer_decs = [Decimal(str(p["couponPct"])) for p in peers]
    peer_mean_dec = sum(peer_decs) / Decimal(len(peer_decs))
    gap_bp_dec = (subj_dec - peer_mean_dec) * Decimal("100")

    peer_mean_pct = float(_round_half_up(peer_mean_dec, "0.0001"))
    gap_bp_exact = float(_round_half_up(gap_bp_dec, "0.01"))
    gap_bp_rounded = int(_round_half_up(gap_bp_dec, "1"))

    maturities_differ = len({obs["maturityYm"] for obs in sample}) > 1
    dates_differ = len({obs["date"] for obs in sample}) > 1

    limitations: list[str] = []
    if maturities_differ:
        limitations.append("Reported maturities differ across the sample.")
    if dates_differ:
        limitations.append("Issuance dates, amortization profiles, and sponsor/credit guarantees differ.")
    else:
        limitations.append("Amortization profiles and sponsor/credit guarantees differ.")
    limitations.append(
        "Contractual coupon difference only (neither yield to maturity nor benchmark spread); "
        "this comparison cannot isolate the effect of tenant credit."
    )
    sep = rule.get("separateRelatedMeasure")
    if isinstance(sep, dict) and sep.get("ruleId"):
        limitations.append(
            f"Report 01 uses a separate two-deal bullet yield comparison ({sep['ruleId']}, ~{sep.get('approximateHistoricalBp', 388)} bp)."
        )

    full_label = f"{subject['name']} vs. " + " and ".join(p["name"] for p in peers)
    short_label = str(rule.get("shortLabel") or f"{subject['name']} vs. {len(peers)} peers")

    return {
        "status": "ok",
        "ruleId": rule_id,
        "ruleVersion": str(rule.get("ruleVersion") or "1.0.0"),
        "snapshot": snap,
        "measure": str(rule.get("measure") or "coupon_gap"),
        "selectionMode": str(rule.get("selectionMode") or "fixed_historical_illustration"),
        "basis": str(rule.get("basis") or "subject minus unweighted peer mean"),
        "unit": str(rule.get("unit") or "bp"),
        "value": gap_bp_exact,
        "displayRoundedBp": gap_bp_rounded,
        "subjectCouponPct": subject["couponPct"],
        "peerMeanPct": peer_mean_pct,
        "subjectId": subject_id,
        "peerIds": peer_ids,
        "observationIds": all_ids,
        "subject": subject,
        "peers": peers,
        "shortLabel": short_label,
        "fullLabel": full_label,
        "maturitiesDiffer": maturities_differ,
        "applicableDates": {obs["id"]: obs["date"] for obs in sample},
        "evidenceLinks": [
            {
                "id": obs["id"],
                "role": "subject" if obs["id"] == subject_id else "peer",
                "name": obs["name"],
                "ticker": obs["ticker"],
                "date": obs["date"],
                "maturityDate": obs["maturityDate"],
                "formType": obs["formType"],
                "accessionNumber": obs["accessionNumber"],
                "sourceUrl": obs["sourceUrl"],
            }
            for obs in sample
        ],
        "evidenceHref": build_evidence_href(all_ids, subject_id, rule_id),
        "limitations": limitations,
        "limitationText": " ".join(limitations),
        "interpretationReviewStatus": "observation_only",
        "separateRelatedMeasure": sep,
    }


def evaluate_coupon_gap_v1_safe(
    deals: list[dict[str, Any]],
    *,
    snapshot: str,
    rule: dict[str, Any] = COUPON_GAP_V1_RULE,
) -> dict[str, Any]:
    """Evaluate ``coupon_gap_v1``, returning a structured ``held`` record on validation failure."""
    try:
        return evaluate_coupon_gap_v1(deals, snapshot=snapshot, rule=rule)
    except MethodologyHoldError as exc:
        return {
            "status": "held",
            "ruleId": exc.rule_id,
            "ruleVersion": str(rule.get("ruleVersion") or "1.0.0"),
            "snapshot": str(snapshot or ""),
            "measure": str(rule.get("measure") or "coupon_gap"),
            "holdCode": exc.code,
            "holdReason": exc.reason,
        }


def render_coupon_gap_v1(result: dict[str, Any], surface: str) -> str:
    """Render a preapproved surface format directly from a ``coupon_gap_v1`` result."""
    if not isinstance(result, dict) or result.get("status") != "ok" or result.get("ruleId") != "coupon_gap_v1":
        raise ValueError("render_coupon_gap_v1 requires a valid ok coupon_gap_v1 result.")
    short_hl = f"{result['shortLabel']} · {result['displayRoundedBp']} {result['unit']} coupon gap"
    card_hl = f"{result['fullLabel']} · {result['displayRoundedBp']} {result['unit']} coupon gap"
    metric_line = (
        f"{result['value']:.2f} {result['unit']} coupon gap "
        f"({result['subjectCouponPct']:.3f}% vs. {result['peerMeanPct']:.4f}% peer mean)"
    )
    if surface == "search":
        return short_hl
    if surface == "card_headline":
        return card_hl
    if surface == "card_metric":
        return metric_line
    if surface == "card_detail":
        peers_str = ", ".join(f"{p['name']} ({p['couponPct']:.3f}%)" for p in result["peers"])
        return (
            f"Fixed {len(result['observationIds'])}-deal sample ({result['basis']}): "
            f"{result['subject']['name']} ({result['subjectCouponPct']:.3f}%) vs. unweighted mean "
            f"({result['peerMeanPct']:.4f}%) of {peers_str}. {result['limitationText']}"
        )
    if surface == "brief_factual":
        return (
            f"{card_hl} ({result['value']:.2f} bp exact: {result['subjectCouponPct']:.3f}% vs. "
            f"{result['peerMeanPct']:.4f}% peer mean; rule {result['ruleId']}, snapshot {result['snapshot']}). "
            f"{result['limitationText']}"
        )
    raise ValueError(f"Unknown surface '{surface}'.")
