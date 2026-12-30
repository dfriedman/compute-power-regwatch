#!/usr/bin/env python3
"""Enforceable research methodology rules & evaluators for RegWatch.

Pilot rule: ``coupon_gap_v1`` (Galaxy Helios II vs. Hut 8 Beacon Point & River Bend).
Computes versioned, self-contained metric results from primary records in
``data/credit_deals.json`` with strict input validation, separate issue vs. filing
dates, zero silent peer-set fallback, and explicit separation from Report 01's
two-deal bullet YTM measure (``ytm_gap_ercot_2deal_v1``).

Python 3.11 standard library only.
"""

from __future__ import annotations

import math
import re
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
        "reportPath": "reports/ai-credit-grid-risk.html#yield-ladder",
        "approximateHistoricalBp": 388,
        "exactHistoricalBp": 387.53,
        "reconciliationSteps": [
            {
                "label": "Peer set (Beacon Point alone vs. two-peer mean)",
                "deltaBp": 3.15,
            },
            {
                "label": "Measure (bullet YTM at 99.5 issue price vs. contractual coupon)",
                "deltaBp": 12.93,
            },
        ],
        "reconciliationNote": (
            "Report 01 compares Galaxy Helios II against Hut 8 Beacon Point alone (+3.15 bp vs. the "
            "two-peer mean) on a bullet yield-to-maturity basis (+12.93 bp because Galaxy issued at 99.5 "
            "and Beacon Point at par) = 387.53 bp (~388 bp)."
        ),
        "description": (
            "Report 01 two-deal bullet yield-to-maturity comparison "
            "(Galaxy Helios II 10.0043% vs. Hut 8 Beacon Point 6.1290%, 387.53 bp / ~388 bp)."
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
    "compactPeerNames": {
        "deal-2026-06-10-hut-beacon-point-4250m": "Beacon Point",
        "deal-2026-05-01-hut-river-bend-3250m": "River Bend",
    },
    "shortLabel": "Galaxy vs. two Hut 8 issues",
    "meaning": (
        "Difference in contractual coupons across the named three-deal sample. "
        "Neither yield to maturity nor spread to a benchmark."
    ),
    "missingDataPolicy": (
        "If any subject or peer record is missing, duplicated, or lacks a finite numeric coupon "
        "or issue/filing date, hold and suppress this metric with an explicit reason; never silently "
        "drop to a one-peer mean."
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


def _compact_peer_name(deal: dict[str, Any], rule: dict[str, Any]) -> str:
    compact_map = rule.get("compactPeerNames") or {}
    did = str(deal.get("id") or "")
    if did in compact_map:
        return str(compact_map[did])
    return _display_name(deal, rule)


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
    filing_dt = str(d.get("date") or "").strip()
    issue_dt = str(d.get("issue_date") or "").strip()
    src = str(d.get("sourceUrl") or "").strip()
    if not mat:
        raise MethodologyHoldError(
            rule_id,
            f"Record '{deal_id}' is missing maturityDate metadata.",
            code="missing_metadata",
        )
    if not filing_dt or not src:
        raise MethodologyHoldError(
            rule_id,
            f"Record '{deal_id}' is missing filing date or primary sourceUrl.",
            code="missing_evidence",
        )
    if not issue_dt:
        raise MethodologyHoldError(
            rule_id,
            f"Record '{deal_id}' is missing issue_date (refusing to conflate filing date with issue date).",
            code="missing_issue_date",
        )
    return {
        "id": deal_id,
        "ticker": str(d.get("ticker") or "").strip(),
        "name": _display_name(d, rule),
        "compactName": _compact_peer_name(d, rule),
        "issuer": str(d.get("issuer") or "").strip(),
        "amountUsdM": float(d["amountUsdM"]) if d.get("amountUsdM") is not None else None,
        "couponPct": float(raw_cpn),
        "issuePrice": float(d["issue_price"]) if isinstance(d.get("issue_price"), (int, float)) else None,
        "issueDate": issue_dt,
        "filingDate": filing_dt,
        "date": filing_dt,
        "maturityDate": mat,
        "maturityYm": mat[:7],
        "maturityYear": mat[:4],
        "formType": str(d.get("formType") or "8-K").strip(),
        "accessionNumber": str(d.get("accessionNumber") or "").strip(),
        "sourceUrl": src,
    }


def build_evidence_href(
    observation_ids: list[str],
    subject_id: str,
    rule_id: str,
    *,
    rule_version: str = "",
    snapshot: str = "",
) -> str:
    ids_csv = ",".join(observation_ids)
    href = f"#exposure?mode=credit&ids={ids_csv}&subject={subject_id}&rule={rule_id}"
    if rule_version:
        href += f"&ver={rule_version}"
    if snapshot:
        href += f"&snap={snapshot}"
    return href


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

    rule_version = str(rule.get("ruleVersion") or "1.0.0").strip()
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

    individual_gaps: list[dict[str, Any]] = []
    for peer, p_dec in zip(peers, peer_decs):
        ig_dec = (subj_dec - p_dec) * Decimal("100")
        ig_exact = float(_round_half_up(ig_dec, "0.01"))
        ig_rounded = int(_round_half_up(ig_dec, "1"))
        peer["gapBpExact"] = ig_exact
        peer["gapBpRounded"] = ig_rounded
        individual_gaps.append(
            {
                "peerId": peer["id"],
                "peerName": peer["name"],
                "peerCompactName": peer["compactName"],
                "peerTicker": peer["ticker"],
                "peerCouponPct": peer["couponPct"],
                "gapBpExact": ig_exact,
                "gapBpRounded": ig_rounded,
            }
        )

    maturities_differ = len({obs["maturityYm"] for obs in sample}) > 1
    issue_dates_differ = len({obs["issueDate"] for obs in sample}) > 1
    filing_dates_differ = len({obs["filingDate"] for obs in sample}) > 1
    peer_tickers = [p["ticker"] for p in peers if p.get("ticker")]
    same_peer_sponsor = len(peers) > 1 and len(set(peer_tickers)) == 1

    limitations: list[str] = []
    if same_peer_sponsor:
        limitations.append("Both comparisons use the same peer sponsor.")
    if maturities_differ:
        peer_years = sorted({p["maturityYear"] for p in peers if p.get("maturityYear")})
        subj_yr = subject.get("maturityYear") or subject["maturityDate"]
        if len(peer_years) == 1 and len(peers) == 2 and same_peer_sponsor and peer_tickers[0] == "HUT":
            limitations.append(
                f"{subject['name']} matures in {subj_yr} and both Hut 8 issues in {peer_years[0]}."
            )
        elif len(peer_years) == 1:
            limitations.append(
                f"{subject['name']} matures in {subj_yr} and the peers mature in {peer_years[0]}."
            )
        else:
            limitations.append("Reported maturities differ across the sample.")
    if issue_dates_differ:
        limitations.append(
            "Timing, amortization and credit support also differ, so these transactions cannot "
            "establish how much of the gap reflects tenant credit."
        )
    else:
        limitations.append(
            "Amortization and credit support also differ, so these transactions cannot "
            "establish how much of the gap reflects tenant credit."
        )

    full_label = f"{subject['name']} vs. " + " and ".join(p["name"] for p in peers)
    short_label = str(rule.get("shortLabel") or f"{subject['name']} vs. {len(peers)} peers")
    sep = rule.get("separateRelatedMeasure")

    return {
        "status": "ok",
        "ruleId": rule_id,
        "ruleVersion": rule_version,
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
        "individualGaps": individual_gaps,
        "shortLabel": short_label,
        "fullLabel": full_label,
        "maturitiesDiffer": maturities_differ,
        "issueDatesDiffer": issue_dates_differ,
        "filingDatesDiffer": filing_dates_differ,
        "samePeerSponsor": same_peer_sponsor,
        "applicableDates": {obs["id"]: obs["filingDate"] for obs in sample},
        "applicableDatesBasis": "filing_date_deprecated",
        "applicableIssueDates": {obs["id"]: obs["issueDate"] for obs in sample},
        "applicableFilingDates": {obs["id"]: obs["filingDate"] for obs in sample},
        "exportSchemaVersion": "2.0",
        "evidenceLinks": [
            {
                "id": obs["id"],
                "role": "subject" if obs["id"] == subject_id else "peer",
                "name": obs["name"],
                "ticker": obs["ticker"],
                "couponPct": obs["couponPct"],
                "issueDate": obs["issueDate"],
                "filingDate": obs["filingDate"],
                "date": obs["filingDate"],
                "maturityDate": obs["maturityDate"],
                "formType": obs["formType"],
                "accessionNumber": obs["accessionNumber"],
                "sourceUrl": obs["sourceUrl"],
            }
            for obs in sample
        ],
        "evidenceHref": build_evidence_href(
            all_ids,
            subject_id,
            rule_id,
            rule_version=rule_version,
            snapshot=snap,
        ),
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


def _format_peer_group_phrase(result: dict[str, Any]) -> str:
    peers = result.get("peers") or []
    tickers = [str(p.get("ticker") or "") for p in peers]
    if len(peers) == 2 and tickers == ["HUT", "HUT"]:
        return "two Hut 8 issues"
    return f"{len(peers)} peer issues" if len(peers) != 1 else "1 peer issue"


def _format_individual_gaps_sentence(result: dict[str, Any]) -> str:
    gaps = result.get("individualGaps") or []
    if not gaps:
        return ""
    parts = [f"{g['gapBpRounded']} {result['unit']} against {g['peerCompactName']}" for g in gaps]
    if len(parts) == 1:
        return f"The individual gap was {parts[0]}."
    if len(parts) == 2:
        return f"The individual gaps were {parts[0]} and {parts[1]}."
    return f"The individual gaps were {', '.join(parts[:-1])}, and {parts[-1]}."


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
        subj_name = result["subject"]["name"]
        peer_phrase = _format_peer_group_phrase(result)
        gap_sent = _format_individual_gaps_sentence(result)
        lead = (
            f"{subj_name}’s {result['subjectCouponPct']:.3f}% coupon was "
            f"{result['displayRoundedBp']} {result['unit']} above the simple average of {peer_phrase}."
        )
        pieces = [lead]
        if gap_sent:
            pieces.append(gap_sent)
        if result.get("limitationText"):
            pieces.append(result["limitationText"])
        return " ".join(pieces)
    if surface == "brief_factual":
        return (
            f"{card_hl} ({result['value']:.2f} {result['unit']} exact: {result['subjectCouponPct']:.3f}% vs. "
            f"{result['peerMeanPct']:.4f}% peer mean; rule {result['ruleId']}, snapshot {result['snapshot']}). "
            f"{result['limitationText']}"
        )
    raise ValueError(f"Unknown surface '{surface}'.")


# ============================================================================
# BDC Population Normalization Rule (`bdc_population_v1`)
# ============================================================================

BDC_FUND_MANAGERS: dict[str, str] = {
    "ACI": "Ares",
    "ARCC": "Ares",
    "ASIF": "Ares",
    "Apollo": "Apollo",
    "Barings_PC": "Barings",
    "BCRED": "Blackstone",
    "BCRED_Emerald_JV": "Blackstone",
    "BlackRock": "BlackRock",
    "CARS": "Carlyle",
    "CGBD": "Carlyle",
    "FBCC_SLF_JV": "Franklin BSP",
    "GECC": "Great Elm",
    "Goldman_PC": "Goldman Sachs",
    "HPS": "HPS",
    "LAGO": "Lago",
    "MCIP": "Monroe Capital",
    "Macquarie_Inc": "Macquarie",
    "Nuveen": "Nuveen",
    "OBDC": "Blue Owl",
    "OCIC": "Blue Owl",
    "OTF": "Blue Owl",
    "PIMCO": "PIMCO",
    "PSBD": "Palmer Square",
    "SPCC": "Stone Point",
}

BDC_POPULATION_V1_RULE_META: dict[str, Any] = {
    "ruleId": "bdc_population_v1",
    "ruleVersion": "1.0.0",
    "exportSchemaVersion": "2.0",
    "measure": "bdc_tranche_valuation_population",
    "selectionMode": "period_tranche_population",
    "unit": "bp",
    "weightedBasis": "100 * sum(eligible fair value) / sum(eligible funded par)",
    "dispersionBasis": "100 * (max eligible fund mark - min eligible fund mark)",
}

BDC_PILOT_TRANCHES: tuple[str, ...] = ("DDTL_VV_550", "CCAC_IV")


def _classify_maturity_precision(mat: str) -> str:
    s = str(mat or "").strip()
    if len(s) == 10 and s[4] == "-" and s[7] == "-":
        return "day"
    if len(s) == 7 and s[4] == "-":
        return "month_only"
    if len(s) == 4 and s.isdigit():
        return "year_only"
    return "undisclosed"


def _parse_iso_day_ordinal(mat: str) -> int | None:
    if _classify_maturity_precision(mat) != "day":
        return None
    try:
        from datetime import date

        y, m, d = (int(x) for x in mat.split("-"))
        return date(y, m, d).toordinal()
    except Exception:
        return None


def _is_finite_num(val: Any) -> bool:
    return not isinstance(val, bool) and isinstance(val, (int, float)) and math.isfinite(float(val))


def build_bdc_evidence_href(
    *,
    tranche: str,
    borrower: str,
    period: str,
    observation_ids: list[str],
    scope: str,
    rule_id: str = "bdc_population_v1",
    rule_version: str = "1.0.0",
    snapshot: str = "",
    view: str = "positions",
) -> str:
    import urllib.parse

    params: list[tuple[str, str]] = [
        ("mode", "bdc"),
        ("view", view),
        ("borrower", borrower),
        ("tranche", tranche),
        ("period", period),
    ]
    if observation_ids and view == "positions":
        params.append(("ids", ",".join(observation_ids)))
    params.append(("rule", rule_id))
    if scope:
        params.append(("scope", scope))
    if rule_version:
        params.append(("ver", rule_version))
    if snapshot:
        params.append(("snap", snapshot))
    return "#exposure?" + urllib.parse.urlencode(params)


def evaluate_bdc_population_v1(
    bdc_doc: dict[str, Any],
    *,
    tranche: str,
    period: str | None = None,
    rule_version: str = "1.0.0",
) -> dict[str, Any]:
    """Deterministically evaluate ``bdc_population_v1`` for a reviewed BDC tranche and period.

    Separates gross observed holdings (all positions contributing dollars) from mark-eligible
    fund observations (positions with substantiated funded par), excludes undisclosed-par JVs
    from BOTH numerator and denominator of weighted FV/par, aggregates distinct accounting lots
    within the same fund into one economic fund-level mark while rejecting exact duplicate
    disclosures, retains primary SEC whole-dollar precision where supplied, and emits maturity
    sensitivity and exact-date concentration diagnostics.
    """
    rule_id = "bdc_population_v1"
    if not isinstance(bdc_doc, dict):
        raise MethodologyHoldError(rule_id, "BDC dataset document must be a JSON object.", code="invalid_dataset")

    selected_period = str(period or bdc_doc.get("asOf") or "").strip()
    if not selected_period:
        raise MethodologyHoldError(rule_id, "Missing BDC reporting period (asOf).", code="missing_period")

    snapshot = str(bdc_doc.get("updatedAt") or selected_period).strip()
    positions = bdc_doc.get("positions")
    funds = bdc_doc.get("funds")
    if not isinstance(positions, list) or not isinstance(funds, list):
        raise MethodologyHoldError(rule_id, "BDC dataset missing 'positions' or 'funds' arrays.", code="invalid_dataset")

    funds_by_doc: dict[str, dict[str, Any]] = {}
    for f in funds:
        if not isinstance(f, dict):
            continue
        did = str(f.get("docId") or "").strip()
        if not did:
            continue
        if did in funds_by_doc:
            raise MethodologyHoldError(
                rule_id,
                f"Duplicate fund filing docId '{did}' in BDC dataset.",
                code="duplicate_fund_filing",
            )
        funds_by_doc[did] = f

    tranche_meta = next(
        (t for t in (bdc_doc.get("trancheSummary") or []) if isinstance(t, dict) and t.get("tranche") == tranche),
        {},
    )

    def _period_matches_citation(period_iso: str, doc_id: str, url: str) -> bool:
        parts = period_iso.split("-")
        if len(parts) != 3 or not all(x.isdigit() for x in parts):
            return True
        yr, mo, dy = int(parts[0]), int(parts[1]), int(parts[2])
        q_num = (mo - 1) // 3 + 1
        # Check docId quarter suffix (e.g. _q3_2026 vs 2026-12-31)
        mq = re.search(r"q([1-4])_(20\d{2})", doc_id.lower())
        if mq and (int(mq.group(1)) != q_num or int(mq.group(2)) != yr):
            return False
        # Check YYYYMMDD period token inside filing filename (e.g. psbd-20260930.htm vs 2026-12-31)
        fname = url.rsplit("/", 1)[-1] if "/" in url else url
        md = re.search(r"(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])", fname)
        if md and (int(md.group(1)) != yr or int(md.group(2)) != mo or int(md.group(3)) != dy):
            return False
        return True

    # Filter to selected tranche + reporting period while validating position ID uniqueness across the tape
    seen_pos_ids: set[str] = set()
    tranche_rows: list[dict[str, Any]] = []
    for p in positions:
        if not isinstance(p, dict):
            continue
        pid = str(p.get("id") or "").strip()
        if not pid:
            raise MethodologyHoldError(rule_id, "BDC position missing 'id'.", code="missing_position_id")
        if pid in seen_pos_ids:
            raise MethodologyHoldError(rule_id, f"Duplicate position id '{pid}' in BDC tape.", code="duplicate_position_id")
        seen_pos_ids.add(pid)
        if p.get("tranche") != tranche:
            continue
        doc_id = str(p.get("docId") or "").strip()
        fund_rec = funds_by_doc.get(doc_id)
        row_period = str(p.get("period") or (fund_rec.get("latestPeriodEnd") if fund_rec else "") or bdc_doc.get("asOf") or "").strip()
        if row_period != selected_period:
            continue
        tranche_rows.append(p)

    if not tranche_rows:
        raise MethodologyHoldError(
            rule_id,
            f"No reviewed BDC positions found for tranche '{tranche}' in period {selected_period}.",
            code="missing_tranche_observations",
        )

    borrower = str(tranche_meta.get("borrower") or tranche_rows[0].get("borrower") or "").strip()
    tranche_label = str(tranche_meta.get("label") or tranche).strip()
    rate_label = str(tranche_meta.get("rateLabel") or "").strip()
    maturity_label = str(tranche_meta.get("maturityLabel") or "").strip()

    # Validate individual raw rows, enforce 5-way filing identity, detect exact/lot duplicates, and group by fund
    raw_observations: list[dict[str, Any]] = []
    exact_dup_keys: set[tuple[Any, ...]] = set()
    seen_lot_keys: set[tuple[str, str, str]] = set()
    lots_by_fund: dict[str, list[dict[str, Any]]] = {}

    for p in tranche_rows:
        pid = str(p["id"])
        fund = str(p.get("fund") or "").strip()
        doc_id = str(p.get("docId") or "").strip()
        fund_rec = funds_by_doc.get(doc_id)
        if not doc_id or not fund_rec:
            raise MethodologyHoldError(
                rule_id,
                f"Position '{pid}' ({fund}) missing unique fund filing match for docId '{doc_id}'.",
                code="source_identity_mismatch",
            )
        f_cik = str(fund_rec.get("cik") or "").strip()
        f_url = str(fund_rec.get("sourceUrl") or "").strip()
        f_acc = str(fund_rec.get("latestAccession") or "").strip()
        f_period = str(fund_rec.get("latestPeriodEnd") or "").strip()
        p_cik = str(p.get("cik") or f_cik).strip()
        src_url = str(p.get("sourceUrl") or f_url).strip()
        acc = str(p.get("accessionNumber") or f_acc).strip()
        form_type = str(p.get("formType") or fund_rec.get("latestForm") or "10-Q").strip()

        if not fund or not src_url.startswith("https://") or not acc or not f_cik:
            raise MethodologyHoldError(
                rule_id,
                f"Position '{pid}' missing fund name, CIK, primary HTTPS sourceUrl, or SEC accessionNumber.",
                code="missing_evidence",
            )
        if p_cik != f_cik or src_url != f_url or acc != f_acc or f_period != selected_period:
            raise MethodologyHoldError(
                rule_id,
                f"Position '{pid}' ({fund}) failed 5-way filing identity match against fund record '{doc_id}' "
                f"(cik/accession/sourceUrl/period mismatch).",
                code="source_identity_mismatch",
            )
        if not _period_matches_citation(selected_period, doc_id, src_url):
            raise MethodologyHoldError(
                rule_id,
                f"Position '{pid}' ({fund}) period {selected_period} conflicts with filing citation '{doc_id}' / '{src_url}'.",
                code="period_citation_mismatch",
            )
        if not _is_finite_num(p.get("fvM")) or float(p["fvM"]) < 0:
            raise MethodologyHoldError(
                rule_id,
                f"Position '{pid}' missing finite non-negative fvM.",
                code="invalid_fair_value",
            )

        jv_pct = p.get("jvOwnershipPct", 100)
        if not _is_finite_num(jv_pct) or float(jv_pct) <= 0 or float(jv_pct) > 100:
            raise MethodologyHoldError(
                rule_id,
                f"Position '{pid}' has invalid jvOwnershipPct ({jv_pct!r}).",
                code="invalid_ownership_pct",
            )
        jv_factor = Decimal(str(jv_pct)) / Decimal("100")

        par_basis = str(p.get("parBasis") or "funded_par").strip()
        rep_par = p.get("reportedParM")
        funded_par = p.get("fundedParM")
        unfunded = p.get("unfundedM")
        unavail_unf = p.get("unavailableUnfundedM") or 0
        unfunded_fv_m = p.get("unfundedFvM")
        fv_dec = Decimal(str(p["fvM"]))
        pro_rata_fv_dec = fv_dec * jv_factor

        # Double-subtraction guard on total_commitment_disclosed_unfunded
        if par_basis == "total_commitment_disclosed_unfunded":
            if not (_is_finite_num(rep_par) and _is_finite_num(unfunded) and _is_finite_num(funded_par)):
                raise MethodologyHoldError(
                    rule_id,
                    f"Position '{pid}' ({fund}) declares total_commitment_disclosed_unfunded but lacks numeric commitment/unfunded/funded par.",
                    code="invalid_par_reconciliation",
                )
            expected_funded = Decimal(str(rep_par)) - Decimal(str(unfunded))
            if abs(expected_funded - Decimal(str(funded_par))) > Decimal("0.002"):
                raise MethodologyHoldError(
                    rule_id,
                    f"Position '{pid}' ({fund}) fundedParM ({funded_par}) != reportedParM - unfundedM ({expected_funded}).",
                    code="par_reconciliation_mismatch",
                )

        # Detect BOTH repeated nonempty (fund, docId, lotId) keys AND exact duplicate unkeyed disclosures
        lot_id = str(p.get("lotId") or "").strip()
        if lot_id:
            lkey = (fund, doc_id, lot_id)
            if lkey in seen_lot_keys:
                raise MethodologyHoldError(
                    rule_id,
                    f"Duplicate lotId '{lot_id}' detected for {fund} in {doc_id} ({pid}); refusing to double-count.",
                    code="duplicate_disclosure",
                )
            seen_lot_keys.add(lkey)
        else:
            dup_sig = (fund, src_url, rep_par, funded_par, p["fvM"])
            if dup_sig in exact_dup_keys:
                raise MethodologyHoldError(
                    rule_id,
                    f"Exact duplicate disclosure detected for {fund} in {tranche} ({pid}); refusing to double-count.",
                    code="duplicate_disclosure",
                )
            exact_dup_keys.add(dup_sig)

        # Mark eligibility (never infer funded par from fair value!)
        is_eligible = True
        excl_code = ""
        excl_reason = ""
        if par_basis == "total_commitment_unfunded_undisclosed":
            is_eligible = False
            excl_code = "undisclosed_funded_par"
            comm_txt = f"${float(rep_par):.3f}M commitment" if _is_finite_num(rep_par) else "undisclosed commitment"
            excl_reason = (
                f"{fund} reports {comm_txt} and ${float(fv_dec):.3f}M fair value without loan-level funded/unfunded split; "
                "excluded from both numerator and denominator of weighted FV/par and all mark statistics."
            )
        elif not _is_finite_num(funded_par) or float(funded_par) <= 0:
            is_eligible = False
            excl_code = "missing_funded_par"
            excl_reason = f"{fund} lacks positive funded par; excluded from weighted FV/par and mark statistics."

        # Precision-preserving mark computation + exact-dollar vs $M-rounded consistency check
        src_unit = str(p.get("sourceUnit") or "usd_thousands").strip()
        src_par_usd = p.get("sourceFundedParUsd")
        src_fv_usd = p.get("sourceFvUsd")
        mark_exact_dec: Decimal | None = None
        mark_2dp: float | None = None
        mark_origin = "excluded_no_funded_par"
        if is_eligible:
            if _is_finite_num(src_par_usd) and _is_finite_num(src_fv_usd) and float(src_par_usd) > 0:
                par_m_from_usd = _round_half_up(Decimal(str(src_par_usd)) / Decimal("1000000"), "0.001")
                fv_m_from_usd = _round_half_up(Decimal(str(src_fv_usd)) / Decimal("1000000"), "0.001")
                if abs(par_m_from_usd - Decimal(str(funded_par))) > Decimal("0.001") or abs(
                    fv_m_from_usd - fv_dec
                ) > Decimal("0.001"):
                    raise MethodologyHoldError(
                        rule_id,
                        f"Position '{pid}' ({fund}) exact USD amounts ({src_fv_usd}/{src_par_usd}) disagree with "
                        f"rounded $M amounts ({fv_dec}/{funded_par}).",
                        code="source_unit_precision_mismatch",
                    )
                mark_exact_dec = (Decimal(str(src_fv_usd)) / Decimal(str(src_par_usd))) * Decimal("100")
                mark_origin = str(p.get("markOrigin") or "calculated_from_exact_usd_soi")
            else:
                mark_exact_dec = (fv_dec / Decimal(str(funded_par))) * Decimal("100")
                mark_origin = str(p.get("markOrigin") or "calculated_from_reported_thousands")
            mark_2dp = float(_round_half_up(mark_exact_dec, "0.01"))
            stored_m = p.get("fvPctFundedPar")
            if _is_finite_num(stored_m) and abs(float(mark_exact_dec) - float(stored_m)) > 0.015:
                raise MethodologyHoldError(
                    rule_id,
                    f"Position '{pid}' ({fund}) stored fvPctFundedPar ({stored_m}) differs by >1.5 bp from source-precision mark ({float(mark_exact_dec):.4f}).",
                    code="unresolved_mark_precision",
                )

        mat_str = str(p.get("maturity") or "").strip()
        mat_prec = _classify_maturity_precision(mat_str)
        manager = str(p.get("manager") or BDC_FUND_MANAGERS.get(fund) or p.get("fundLabel") or fund).strip()
        net_avail_unf_m = None
        if _is_finite_num(unfunded):
            net_avail_unf_m = float(_round_half_up(max(Decimal("0"), Decimal(str(unfunded)) - Decimal(str(unavail_unf))), "0.001"))

        obs = {
            "id": pid,
            "lotId": lot_id or None,
            "fund": fund,
            "fundLabel": str(p.get("fundLabel") or fund_rec.get("label") or fund),
            "manager": manager,
            "docId": doc_id,
            "cik": p_cik,
            "vehicle": str(p.get("vehicle") or "direct_bdc"),
            "jvOwnershipPct": float(jv_pct),
            "borrower": borrower,
            "tranche": tranche,
            "spv": str(p.get("spv") or ""),
            "spreadBps": p.get("spreadBps"),
            "allInPct": p.get("allInPct"),
            "asc820": str(p.get("asc820") or ""),
            "parBasis": par_basis,
            "reportedParM": float(rep_par) if _is_finite_num(rep_par) else None,
            "fundedParM": float(funded_par) if _is_finite_num(funded_par) else None,
            "unfundedM": float(unfunded) if _is_finite_num(unfunded) else None,
            "unfundedFvM": float(unfunded_fv_m) if _is_finite_num(unfunded_fv_m) else None,
            "netAvailableUnfundedM": net_avail_unf_m,
            "fvM": float(fv_dec),
            "proRataFvM": float(_round_half_up(pro_rata_fv_dec, "0.001")),
            "sourceUnit": src_unit,
            "sourceFundedParUsd": int(src_par_usd) if _is_finite_num(src_par_usd) else None,
            "sourceFvUsd": int(src_fv_usd) if _is_finite_num(src_fv_usd) else None,
            "markPct": mark_2dp,
            "markPctExact": float(_round_half_up(mark_exact_dec, "0.0001")) if mark_exact_dec is not None else None,
            "storedFvPctFundedPar": float(p["fvPctFundedPar"]) if _is_finite_num(p.get("fvPctFundedPar")) else None,
            "markOrigin": mark_origin,
            "maturity": mat_str,
            "maturityPrecision": mat_prec,
            "eligibilityStatus": "eligible" if is_eligible else "excluded",
            "exclusionCode": excl_code or None,
            "exclusionReason": excl_reason or None,
            "period": selected_period,
            "formType": form_type,
            "accessionNumber": acc,
            "sourceUrl": src_url,
        }
        raw_observations.append(obs)
        lots_by_fund.setdefault(fund, []).append(obs)

    # Aggregate distinct accounting lots per fund into one fund-level economic observation
    fund_observations: list[dict[str, Any]] = []
    eligible_fund_obs: list[dict[str, Any]] = []
    excluded_obs: list[dict[str, Any]] = []
    multi_lot_funds: list[dict[str, Any]] = []

    for fund, lots in lots_by_fund.items():
        if len(lots) == 1:
            fo = lots[0]
            fund_observations.append(fo)
            if fo["eligibilityStatus"] == "eligible":
                eligible_fund_obs.append(fo)
            else:
                excluded_obs.append(fo)
            continue

        # Partition eligible vs excluded lots: never drop an eligible lot from dispersion or silently merge distinct instruments
        elig_lots = [l for l in lots if l["eligibilityStatus"] == "eligible"]
        excl_lots = [l for l in lots if l["eligibilityStatus"] != "eligible"]
        lot_ids = [l["id"] for l in lots]
        multi_lot_funds.append(
            {
                "fund": fund,
                "lotIds": lot_ids,
                "eligibleLotIds": [l["id"] for l in elig_lots],
                "excludedLotIds": [l["id"] for l in excl_lots],
                "lotCount": len(lots),
            }
        )

        # Keep excluded lots separately so their FV is never mixed into eligible fund marks
        for ex in excl_lots:
            fund_observations.append(ex)
            excluded_obs.append(ex)

        if len(elig_lots) == 1:
            fund_observations.append(elig_lots[0])
            eligible_fund_obs.append(elig_lots[0])
        elif len(elig_lots) > 1:
            # Verify contractual compatibility (same maturity, spreadBps, jvOwnershipPct) before merging
            compat_sigs = {(l["maturity"], l["spreadBps"], l["jvOwnershipPct"]) for l in elig_lots}
            if len(compat_sigs) > 1:
                raise MethodologyHoldError(
                    rule_id,
                    f"Ambiguous multi-lot holdings for {fund} in {tranche}: eligible lots differ in maturity, spread, or ownership "
                    f"({sorted(str(s) for s in compat_sigs)}); refusing to silently merge distinct instruments.",
                    code="ambiguous_multi_lot",
                )
            tot_fv = sum((Decimal(str(l["fvM"])) for l in elig_lots), Decimal("0"))
            tot_pr_fv = sum(
                (Decimal(str(l["fvM"])) * (Decimal(str(l["jvOwnershipPct"])) / Decimal("100")) for l in elig_lots),
                Decimal("0"),
            )
            tot_par = sum((Decimal(str(l["fundedParM"])) for l in elig_lots), Decimal("0"))
            all_usd = all(l["sourceFundedParUsd"] is not None and l["sourceFvUsd"] is not None for l in elig_lots)
            if all_usd:
                s_fv = sum((Decimal(l["sourceFvUsd"]) for l in elig_lots), Decimal("0"))
                s_par = sum((Decimal(l["sourceFundedParUsd"]) for l in elig_lots), Decimal("0"))
                comb_mark_dec = (s_fv / s_par) * Decimal("100")
            else:
                comb_mark_dec = (tot_fv / tot_par) * Decimal("100")
            elig_lot_ids = [l["id"] for l in elig_lots]
            comb = {
                **elig_lots[0],
                "id": elig_lot_ids[0],
                "lotIds": elig_lot_ids,
                "lotCount": len(elig_lots),
                "fundedParM": float(_round_half_up(tot_par, "0.001")),
                "fvM": float(_round_half_up(tot_fv, "0.001")),
                "proRataFvM": float(_round_half_up(tot_pr_fv, "0.001")),
                "markPct": float(_round_half_up(comb_mark_dec, "0.01")),
                "markPctExact": float(_round_half_up(comb_mark_dec, "0.0001")),
                "markOrigin": "aggregated_fund_lots",
            }
            fund_observations.append(comb)
            eligible_fund_obs.append(comb)

    # Population totals (strictly separating gross observed vs. pro-rata vs. mark-eligible!)
    gross_fv_dec = sum((Decimal(str(o["fvM"])) for o in raw_observations), Decimal("0"))
    pro_rata_fv_dec = sum(
        (Decimal(str(o["fvM"])) * (Decimal(str(o["jvOwnershipPct"])) / Decimal("100")) for o in raw_observations),
        Decimal("0"),
    )
    excluded_fv_dec = sum(
        (Decimal(str(o["fvM"])) for o in raw_observations if o["eligibilityStatus"] != "eligible"),
        Decimal("0"),
    )
    elig_fv_dec = sum(
        (Decimal(str(o["fvM"])) for o in raw_observations if o["eligibilityStatus"] == "eligible"),
        Decimal("0"),
    )
    elig_par_dec = sum(
        (Decimal(str(o["fundedParM"])) for o in raw_observations if o["eligibilityStatus"] == "eligible"),
        Decimal("0"),
    )
    gross_unfunded_dec = sum(
        (Decimal(str(o["unfundedM"])) for o in raw_observations if o["unfundedM"] is not None),
        Decimal("0"),
    )
    net_avail_unfunded_dec = sum(
        (Decimal(str(o["netAvailableUnfundedM"])) for o in raw_observations if o["netAvailableUnfundedM"] is not None),
        Decimal("0"),
    )

    gross_fv_m = float(_round_half_up(gross_fv_dec, "0.001"))
    pro_rata_fv_m = float(_round_half_up(pro_rata_fv_dec, "0.001"))
    excluded_fv_m = float(_round_half_up(excluded_fv_dec, "0.001"))
    elig_fv_m = float(_round_half_up(elig_fv_dec, "0.001"))
    elig_par_m = float(_round_half_up(elig_par_dec, "0.001"))
    gross_unf_m = float(_round_half_up(gross_unfunded_dec, "0.001"))
    net_avail_unf_m = float(_round_half_up(net_avail_unfunded_dec, "0.001"))

    all_observed_ids = [o["id"] for o in raw_observations]
    eligible_mark_ids = [o["id"] for o in raw_observations if o["eligibilityStatus"] == "eligible"]
    excluded_ids = [o["id"] for o in raw_observations if o["eligibilityStatus"] != "eligible"]

    # Mark statistics across fund-level eligible observations
    weighted_fv_pct: float | None = None
    median_fv_pct: float | None = None
    min_fv_pct: float | None = None
    max_fv_pct: float | None = None
    dispersion_bps: int | None = None
    dispersion_bps_exact: float | None = None
    dispersion_status = "ok"

    if eligible_fund_obs and elig_par_dec > 0:
        weighted_fv_pct = float(_round_half_up((elig_fv_dec / elig_par_dec) * Decimal("100"), "0.01"))
        sorted_marks = sorted(Decimal(str(o["markPct"])) for o in eligible_fund_obs)
        sorted_exact = sorted(Decimal(str(o["markPctExact"])) for o in eligible_fund_obs)
        n_m = len(sorted_marks)
        med_dec = (
            (sorted_marks[n_m // 2 - 1] + sorted_marks[n_m // 2]) / Decimal("2")
            if n_m % 2 == 0
            else sorted_marks[n_m // 2]
        )
        median_fv_pct = float(_round_half_up(med_dec, "0.01"))
        min_fv_pct = float(sorted_marks[0])
        max_fv_pct = float(sorted_marks[-1])
        if n_m >= 2:
            dispersion_bps = int(_round_half_up((sorted_marks[-1] - sorted_marks[0]) * Decimal("100"), "1"))
            dispersion_bps_exact = float(_round_half_up((sorted_exact[-1] - sorted_exact[0]) * Decimal("100"), "0.01"))
        else:
            dispersion_status = "insufficient_coverage"
    else:
        dispersion_status = "insufficient_coverage"

    # Maturity precision & sensitivity diagnostics
    month_only_ids = [o["id"] for o in raw_observations if o["maturityPrecision"] == "month_only"]
    by_mat_year: dict[str, list[dict[str, Any]]] = {}
    for fo in eligible_fund_obs:
        yr = str(fo.get("maturity") or "")[:4]
        if yr and yr.isdigit():
            by_mat_year.setdefault(yr, []).append(fo)

    maturity_sensitivity: dict[str, Any] | None = None
    has_maturity_discrepancy = len(by_mat_year) > 1
    if has_maturity_discrepancy:
        yr_groups = sorted(by_mat_year.items(), key=lambda kv: (len(kv[1]), kv[0]), reverse=True)
        maj_yr, maj_obs = yr_groups[0]
        out_obs = [o for _, lst in yr_groups[1:] for o in lst]
        if len(maj_obs) >= 2 and out_obs:
            maj_fv = sum(Decimal(str(o["fvM"])) for o in maj_obs)
            maj_par = sum(Decimal(str(o["fundedParM"])) for o in maj_obs)
            maj_marks = sorted(Decimal(str(o["markPct"])) for o in maj_obs)
            maj_n = len(maj_marks)
            maj_med = (
                (maj_marks[maj_n // 2 - 1] + maj_marks[maj_n // 2]) / Decimal("2")
                if maj_n % 2 == 0
                else maj_marks[maj_n // 2]
            )
            maj_disp = int(_round_half_up((maj_marks[-1] - maj_marks[0]) * Decimal("100"), "1"))
            ords = [d for d in (_parse_iso_day_ordinal(o["maturity"]) for o in maj_obs) if d is not None]
            spread_days = (max(ords) - min(ords)) if len(ords) >= 2 else None
            out_desc = ", ".join(f"{o['fund']} ({o['maturity']}, {o['markPct']:.2f}%)" for o in out_obs)
            maturity_sensitivity = {
                "label": f"{maj_yr} maturity sensitivity",
                "majorityYear": maj_yr,
                "includedIds": [o["id"] for o in maj_obs],
                "excludedIds": [o["id"] for o in out_obs],
                "excludedReason": (
                    f"{out_desc} reports a different maturity year than the {len(maj_obs)} {maj_yr} marks."
                ),
                "markCount": len(maj_obs),
                "eligibleFvM": float(_round_half_up(maj_fv, "0.001")),
                "eligibleFundedParM": float(_round_half_up(maj_par, "0.001")),
                "weightedFvPct": float(_round_half_up((maj_fv / maj_par) * Decimal("100"), "0.01")),
                "medianFvPct": float(_round_half_up(maj_med, "0.01")),
                "minFvPct": float(maj_marks[0]),
                "maxFvPct": float(maj_marks[-1]),
                "dispersionBps": maj_disp,
                "remainingDateSpreadDays": spread_days,
            }

    # Exact-date diagnostic clusters (day-level maturities shared by >= 2 funds)
    by_exact_day: dict[str, list[dict[str, Any]]] = {}
    for fo in eligible_fund_obs:
        if fo["maturityPrecision"] == "day":
            by_exact_day.setdefault(fo["maturity"], []).append(fo)
    exact_date_clusters: list[dict[str, Any]] = []
    for dt_str, grp in sorted(by_exact_day.items()):
        if len(grp) < 2:
            continue
        grp_par = sum((Decimal(str(o["fundedParM"])) for o in grp), Decimal("0"))
        share_pct = float(_round_half_up((grp_par / elig_par_dec) * Decimal("100"), "0.01")) if elig_par_dec > 0 else 0.0
        mgrs = sorted({o["manager"] for o in grp})
        grp_marks = sorted(Decimal(str(o["markPct"])) for o in grp)
        grp_exact = sorted(Decimal(str(o["markPctExact"])) for o in grp)
        exact_date_clusters.append(
            {
                "maturityDate": dt_str,
                "fundIds": [o["id"] for o in grp],
                "funds": [o["fund"] for o in grp],
                "managers": mgrs,
                "singleManager": len(mgrs) == 1,
                "fundedParM": float(_round_half_up(grp_par, "0.001")),
                "shareOfEligibleParPct": share_pct,
                "dispersionBps": int(_round_half_up((grp_marks[-1] - grp_marks[0]) * Decimal("100"), "1")),
                "dispersionBpsExact": float(_round_half_up((grp_exact[-1] - grp_exact[0]) * Decimal("100"), "0.02" if False else "0.01")),
            }
        )

    # Single-fund alert-threshold sensitivity (computed whenever omitting 1 eligible fund flips the 100 bp alert threshold)
    alert_threshold_bps = 100
    alert_active = bool(dispersion_status == "ok" and dispersion_bps is not None and dispersion_bps >= alert_threshold_bps)
    single_fund_alert_sensitivity: dict[str, Any] | None = None
    if alert_active and len(eligible_fund_obs) >= 3 and elig_par_dec > 0:
        candidates: list[dict[str, Any]] = []
        for idx_o, fo in enumerate(eligible_fund_obs):
            rem = [x for j, x in enumerate(eligible_fund_obs) if j != idx_o]
            rem_marks = sorted(Decimal(str(x["markPct"])) for x in rem)
            rem_exact = sorted(Decimal(str(x["markPctExact"])) for x in rem)
            rem_disp = int(_round_half_up((rem_marks[-1] - rem_marks[0]) * Decimal("100"), "1"))
            if rem_disp >= alert_threshold_bps:
                continue
            rem_disp_exact = float(_round_half_up((rem_exact[-1] - rem_exact[0]) * Decimal("100"), "0.001"))
            rem_fv = sum((Decimal(str(x["fvM"])) for x in rem), Decimal("0"))
            rem_par = sum((Decimal(str(x["fundedParM"])) for x in rem), Decimal("0"))
            rem_wt = float(_round_half_up((rem_fv / rem_par) * Decimal("100"), "0.01")) if rem_par > 0 else None
            fo_par_dec = Decimal(str(fo["fundedParM"]))
            share_dec = (fo_par_dec / elig_par_dec) * Decimal("100")
            par_usd = int(_round_half_up(fo_par_dec * Decimal("1000000"), "1"))
            role = "low" if fo["markPct"] == min_fv_pct else "high"
            rem_n_words = {2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine"}
            rem_word = rem_n_words.get(len(rem), str(len(rem)))
            wt_clause = (
                f"Weighted FV/par rounds to {weighted_fv_pct:.2f}% in both samples."
                if rem_wt == weighted_fv_pct
                else f"Weighted FV/par moves from {weighted_fv_pct:.2f}% to {rem_wt:.2f}%."
            )
            candidates.append(
                {
                    "fund": fo["fund"],
                    "positionId": fo["id"],
                    "role": role,
                    "markPct": fo["markPct"],
                    "fundedParM": fo["fundedParM"],
                    "fundedParUsd": par_usd,
                    "shareOfEligibleParPct": float(_round_half_up(share_dec, "0.0001")),
                    "shareOfEligibleParDisplayPct": float(_round_half_up(share_dec, "0.01")),
                    "remainingMarkCount": len(rem),
                    "remainingEligibleFvM": float(_round_half_up(rem_fv, "0.001")),
                    "remainingEligibleParM": float(_round_half_up(rem_par, "0.001")),
                    "remainingDispersionBps": rem_disp,
                    "remainingDispersionBpsExact": rem_disp_exact,
                    "remainingWeightedFvPct": rem_wt,
                    "flipsAlertThreshold": True,
                    "summary": (
                        f"{fo['fund']} sets the {role} at {fo['markPct']:.2f}% on ${par_usd:,} of funded par "
                        f"({float(_round_half_up(share_dec, '0.01')):.2f}% of the sample). "
                        f"The other {rem_word} marks span {rem_disp} bp. {wt_clause}"
                    ),
                }
            )
        if candidates:
            candidates.sort(key=lambda c: (c["fundedParM"], c["remainingDispersionBps"]))
            single_fund_alert_sensitivity = candidates[0]

    # Reported all-in rate dispersion diagnostic (keeps contractual interpretation narrow)
    reported_all_in_rates: list[dict[str, Any]] = [
        {"fund": fo["fund"], "allInPct": fo["allInPct"]}
        for fo in eligible_fund_obs
        if _is_finite_num(fo.get("allInPct"))
    ]
    distinct_all_in_rates = sorted({float(r["allInPct"]) for r in reported_all_in_rates})
    has_rate_discrepancy = len(distinct_all_in_rates) > 1

    # Naming variants diagnostic (e.g., DDTL V vs V-V)
    naming_variants: list[dict[str, Any]] = []
    if tranche == "DDTL_VV_550":
        for o in raw_observations:
            if "v-v" not in o["spv"].lower():
                naming_variants.append(
                    {
                        "id": o["id"],
                        "fund": o["fund"],
                        "reportedSpv": o["spv"],
                        "spreadBps": o["spreadBps"],
                        "maturity": o["maturity"],
                        "mappingBasis": "Grouped with DDTL V-V by SOFR + 550 bps spread and Sep 2031 maturity; 10-Q schedule omits loan CUSIP/ID.",
                    }
                )

    distinct_managers = sorted({o["manager"] for o in eligible_fund_obs})
    # Limitations & interpretive caveats (100% data-driven from current-period observations)
    limitations: list[str] = []
    if excluded_obs:
        excl_funds = ", ".join(o["fund"] for o in excluded_obs)
        limitations.append(
            f"{len(raw_observations)} reported positions (${gross_fv_m:.3f}M gross FV; ${pro_rata_fv_m:.3f}M pro-rata FV), "
            f"of which {len(eligible_fund_obs)} funds (${elig_fv_m:.3f}M FV / ${elig_par_m:.3f}M funded par) supply marks; "
            f"{excl_funds} (${excluded_fv_m:.3f}M FV) is excluded from both numerator and denominator because loan-level funded par is undisclosed."
        )
    if single_fund_alert_sensitivity:
        limitations.append(single_fund_alert_sensitivity["summary"])
    if maturity_sensitivity:
        rem_txt = (
            f" Remaining {maturity_sensitivity['majorityYear']} dates still differ by {maturity_sensitivity['remainingDateSpreadDays']} days."
            if maturity_sensitivity.get("remainingDateSpreadDays")
            else ""
        )
        limitations.append(
            f"{maturity_sensitivity['excludedReason']} Excluding it yields a {maturity_sensitivity['dispersionBps']} bp "
            f"{maturity_sensitivity['majorityYear']} maturity sensitivity across {maturity_sensitivity['markCount']} marks "
            f"(${maturity_sensitivity['eligibleFvM']:.3f}M FV / ${maturity_sensitivity['eligibleFundedParM']:.3f}M funded par).{rem_txt}"
        )
    for cl in exact_date_clusters:
        if cl["singleManager"] and cl["shareOfEligibleParPct"] >= 50.0:
            limitations.append(
                f"Only {' and '.join(cl['funds'])} share exact maturity {cl['maturityDate']}; both are {cl['managers'][0]} funds "
                f"representing {cl['shareOfEligibleParPct']:.1f}% of grouped funded par and differing by ~{cl['dispersionBpsExact']:.2f} bp at reported precision."
            )
    if has_rate_discrepancy:
        rate_desc = ", ".join(
            f"{r['fund']} {r['allInPct']}%" for r in reported_all_in_rates
        )
        sens_clause = (
            f" The {maturity_sensitivity['dispersionBps']} bp {maturity_sensitivity['majorityYear']} sensitivity still compares different dates, reported rates, and managers."
            if maturity_sensitivity
            else ""
        )
        limitations.append(
            f"Reported all-in rates also differ across grouped filings ({rate_desc}).{sens_clause} "
            "Reset dates, index conventions, and facility identifiers are not disclosed in Form 10-Qs, and no causal claim follows from the rate difference."
        )
    if month_only_ids:
        limitations.append(
            f"{len(month_only_ids)} position(s) disclose month-only maturities, which cannot establish day-level contractual identity."
        )
    if naming_variants:
        limitations.append(
            f"{len(naming_variants)} filing(s) use SPV naming variants ({', '.join(v['fund'] for v in naming_variants)}); "
            "grouping relies on spread and maturity rather than disclosed loan identifiers."
        )
    for o in raw_observations:
        if o.get("unfundedFvM") and o["unfundedFvM"] > 0 and o.get("fundedParM"):
            gross_pct = float(_round_half_up((Decimal(str(o["fvM"])) / Decimal(str(o["fundedParM"]))) * Decimal("100"), "0.01"))
            funded_only_pct = float(
                _round_half_up(
                    ((Decimal(str(o["fvM"])) - Decimal(str(o["unfundedFvM"]))) / Decimal(str(o["fundedParM"]))) * Decimal("100"),
                    "0.01",
                )
            )
            unf_m_txt = f"${o['unfundedM']:.3f}M" if o.get("unfundedM") is not None else "its"
            limitations.append(
                f"{o['fund']} reports ${o['fvM']:.3f}M combined fair value including ${o['unfundedFvM']:.3f}M on its {unf_m_txt} "
                f"unfunded commitment ({gross_pct:.2f}% gross FV/funded par; {funded_only_pct:.2f}% funded-only sensitivity)."
            )
    limitations.append(
        "Counts of independent third-party valuation sources across reporting funds are not disclosed in Form 10-Q filings; "
        "grouped marks reflect quarterly ASC 820 estimates and cannot confirm identical contracts or independent pricing decisions."
    )

    positions_href = build_bdc_evidence_href(
        tranche=tranche,
        borrower=borrower,
        period=selected_period,
        observation_ids=all_observed_ids,
        scope="all_observed",
        rule_id=rule_id,
        rule_version=rule_version,
        snapshot=snapshot,
        view="positions",
    )
    marks_href = build_bdc_evidence_href(
        tranche=tranche,
        borrower=borrower,
        period=selected_period,
        observation_ids=eligible_mark_ids,
        scope="eligible_marks",
        rule_id=rule_id,
        rule_version=rule_version,
        snapshot=snapshot,
        view="positions",
    )
    tranche_href = build_bdc_evidence_href(
        tranche=tranche,
        borrower=borrower,
        period=selected_period,
        observation_ids=[],
        scope="all_observed",
        rule_id=rule_id,
        rule_version=rule_version,
        snapshot=snapshot,
        view="tranches",
    )

    short_label = (
        f"{borrower} CCAC IV"
        if tranche == "CCAC_IV"
        else f"{borrower} DDTL V-V"
        if tranche == "DDTL_VV_550"
        else f"{borrower} {tranche_label}"
    )

    return {
        "status": "ok",
        "publicationStatus": "valid" if dispersion_status == "ok" else "insufficient_coverage",
        "alertThresholdBps": alert_threshold_bps,
        "alertActive": alert_active,
        "ruleId": rule_id,
        "ruleVersion": rule_version,
        "exportSchemaVersion": BDC_POPULATION_V1_RULE_META["exportSchemaVersion"],
        "measure": BDC_POPULATION_V1_RULE_META["measure"],
        "selectionMode": BDC_POPULATION_V1_RULE_META["selectionMode"],
        "unit": "bp",
        "period": selected_period,
        "snapshot": snapshot,
        "borrower": borrower,
        "tranche": tranche,
        "trancheLabel": tranche_label,
        "shortLabel": short_label,
        "rateLabel": rate_label,
        "maturityLabel": maturity_label,
        "dispersionStatus": dispersion_status,
        "allObservedCount": len(raw_observations),
        "eligibleFundCount": len(eligible_fund_obs),
        "eligiblePositionCount": len(eligible_mark_ids),
        "excludedCount": len(excluded_ids),
        "distinctManagerCount": len(distinct_managers),
        "distinctManagers": distinct_managers,
        "independentValuationSourceCount": "unknown",
        "allObservedIds": all_observed_ids,
        "eligibleMarkIds": eligible_mark_ids,
        "excludedIds": excluded_ids,
        "observationIds": all_observed_ids,
        "grossObservedFvM": gross_fv_m,
        "proRataObservedFvM": pro_rata_fv_m,
        "excludedFvM": excluded_fv_m,
        "eligibleFvM": elig_fv_m,
        "eligibleFundedParM": elig_par_m,
        "grossUnfundedM": gross_unf_m,
        "netAvailableUnfundedM": net_avail_unf_m,
        "weightedFvPct": weighted_fv_pct,
        "medianFvPct": median_fv_pct,
        "minFvPct": min_fv_pct,
        "maxFvPct": max_fv_pct,
        "dispersionBps": dispersion_bps,
        "dispersionBpsExact": dispersion_bps_exact,
        "singleFundAlertSensitivity": single_fund_alert_sensitivity,
        "hasMaturityDiscrepancy": has_maturity_discrepancy,
        "maturitySensitivity": maturity_sensitivity,
        "exactDateClusters": exact_date_clusters,
        "hasRateDiscrepancy": has_rate_discrepancy,
        "reportedAllInRates": reported_all_in_rates,
        "monthOnlyMaturityIds": month_only_ids,
        "namingVariants": naming_variants,
        "multiLotFunds": multi_lot_funds,
        "observations": raw_observations,
        "fundObservations": fund_observations,
        "excludedObservations": excluded_obs,
        "positionsEvidenceHref": positions_href,
        "marksEvidenceHref": marks_href,
        "trancheEvidenceHref": tranche_href,
        "evidenceHref": marks_href if excluded_ids else positions_href,
        "limitations": limitations,
        "limitationText": " ".join(limitations),
        "interpretationReviewStatus": "observation_only",
    }


def evaluate_bdc_population_v1_safe(
    bdc_doc: dict[str, Any],
    *,
    tranche: str,
    period: str | None = None,
    rule_version: str = "1.0.0",
) -> dict[str, Any]:
    """Evaluate ``bdc_population_v1``, returning a structured ``held`` object on failure."""
    try:
        return evaluate_bdc_population_v1(bdc_doc, tranche=tranche, period=period, rule_version=rule_version)
    except MethodologyHoldError as exc:
        return {
            "status": "held",
            "publicationStatus": "held",
            "alertThresholdBps": 100,
            "alertActive": False,
            "ruleId": exc.rule_id,
            "ruleVersion": rule_version,
            "tranche": tranche,
            "period": str(period or (bdc_doc.get("asOf") if isinstance(bdc_doc, dict) else "") or ""),
            "snapshot": str((bdc_doc.get("updatedAt") if isinstance(bdc_doc, dict) else "") or ""),
            "measure": BDC_POPULATION_V1_RULE_META["measure"],
            "holdCode": exc.code,
            "holdReason": exc.reason,
        }


def render_bdc_population_v1(result: dict[str, Any], surface: str) -> str:
    """Render preapproved surface formats directly from a ``bdc_population_v1`` result."""
    if not isinstance(result, dict) or result.get("status") != "ok" or result.get("ruleId") != "bdc_population_v1":
        raise ValueError("render_bdc_population_v1 requires a valid ok bdc_population_v1 result.")

    tr = result["tranche"]
    borr = result["borrower"]
    short_lbl = result["shortLabel"]
    n_obs = result["allObservedCount"]
    n_elig = result["eligibleFundCount"]
    disp_ok = result["dispersionStatus"] == "ok" and result["dispersionBps"] is not None

    if disp_ok:
        disp_str = f"{result['dispersionBps']} bp"
    else:
        disp_str = "insufficient mark coverage"

    if tr == "CCAC_IV":
        group_noun = f"{n_elig} fund marks grouped as CCAC IV" if n_elig != 4 else "four fund marks grouped as CCAC IV"
        card_hl = f"{borr} CCAC IV: {disp_str} mark range across {group_noun}"
        search_hl = f"{short_lbl} · {disp_str} range ({n_elig} grouped marks)"
    else:
        pop_desc = f"{n_elig} eligible marks ({n_obs} reported positions)" if n_elig != n_obs else f"{n_elig} fund marks"
        card_hl = f"{short_lbl}: {disp_str} mark range across {pop_desc}"
        search_hl = (
            f"{short_lbl} · {disp_str} range ({n_elig} marks / {n_obs} positions)"
            if n_elig != n_obs
            else f"{short_lbl} · {disp_str} range ({n_elig} marks)"
        )

    if disp_ok:
        metric_line = (
            f"{result['minFvPct']:.2f}%–{result['maxFvPct']:.2f}% ({disp_str}) · "
            f"Weighted {result['weightedFvPct']:.2f}% · Median {result['medianFvPct']:.2f}% "
            f"({n_elig} marks / {n_obs} positions)"
        )
    elif result["weightedFvPct"] is not None:
        metric_line = (
            f"Insufficient coverage for cross-fund dispersion ({n_elig} eligible mark / {n_obs} positions; "
            f"weighted {result['weightedFvPct']:.2f}%)"
        )
    else:
        metric_line = f"Insufficient coverage for cross-fund dispersion (0 eligible marks / {n_obs} positions)"

    if surface == "search":
        return search_hl
    if surface == "card_headline":
        return card_hl
    if surface == "card_metric":
        return metric_line
    if surface == "card_detail":
        if tr == "CCAC_IV":
            lead = (
                f"Across {group_noun} (${result['eligibleFvM']:.3f}M FV on ${result['eligibleFundedParM']:.3f}M funded par, "
                f"as of {result['period']}), marks span {result['minFvPct']:.2f}% to {result['maxFvPct']:.2f}% "
                f"({disp_str}; weighted {result['weightedFvPct']:.2f}%, unweighted median {result['medianFvPct']:.2f}%)."
            )
        else:
            lead = (
                f"Across {n_obs} reported {short_lbl} positions (${result['grossObservedFvM']:.3f}M gross FV as of {result['period']}), "
                f"{n_elig} eligible fund marks (${result['eligibleFvM']:.3f}M FV on ${result['eligibleFundedParM']:.3f}M funded par) "
                + (
                    f"span {result['minFvPct']:.2f}% to {result['maxFvPct']:.2f}% ({disp_str}; "
                    f"weighted {result['weightedFvPct']:.2f}%, unweighted median {result['medianFvPct']:.2f}%)."
                    if disp_ok
                    else "provide insufficient coverage for cross-fund dispersion."
                )
            )
        return f"{lead} {result['limitationText']}".strip()
    if surface == "brief_factual":
        return (
            f"{card_hl} ({metric_line}; rule {result['ruleId']}, period {result['period']}, snapshot {result['snapshot']}). "
            f"{result['limitationText']}"
        )
    raise ValueError(f"Unknown bdc_population_v1 surface '{surface}'.")


_FALSE_MARKDOWN_PATTERNS = (
    re.compile(r"\b(?:continuing|existing|incumbent|same|repeat)\s+(?:lenders?|funds?|holders?)\s+(?:marked\s+down|wrote\s+down|cut|lowered|reduced|slashed)\b", re.I),
    re.compile(r"\b(?:markdowns?|write-?downs?|repricing)\s+(?:by|from|among)\s+(?:continuing|existing|incumbent|same)\s+(?:lenders?|funds?|holders?)\b", re.I),
    re.compile(r"\blenders?\s+(?:marked\s+down|wrote\s+down|cut\s+(?:their\s+)?marks?|lowered\s+(?:their\s+)?(?:marks?|valuations?))\b", re.I),
    re.compile(r"\b(?:driven|caused)\s+by\s+(?:lower\s+marks?|falling\s+marks?|markdowns?|write-?downs?)\b", re.I),
    re.compile(r"\bmarks?\s+(?:fell|declined|dropped)\s+(?:across|among|for)\s+(?:continuing|existing|incumbent)\b", re.I),
)


def validate_bdc_period_change_claim(
    period1_obs: list[dict[str, Any]],
    period2_obs: list[dict[str, Any]],
    summary_text: str | None = None,
) -> dict[str, Any]:
    """Exact 3-part additive decomposition of a two-period BDC weighted-mark change:

    1. ``continuingMarkDeltaPts``: continuing-fund mark changes at fixed initial weights
       (sum_i w1_i * (m2_i - m1_i)).
    2. ``incumbentWeightShiftPts``: reweighting current continuing marks from initial to
       period-2 continuing balances (sum_i (w2_i - w1_i) * m2_i).
    3. ``entryExitDeltaPts``: exact residual from entering and exiting funds
       (totalDelta - continuingMarkDelta - incumbentWeightShift).

    Returns ``status='unavailable'`` when there is no continuing-fund overlap. Generates a
    canonical factual summary from the decomposed components and raises ``ValueError`` if
    ``summary_text`` attributes a decline to continuing-lender markdowns when
    ``continuingMarkDeltaPts >= 0``.
    """
    p1 = {str(o["fund"]): (Decimal(str(o["fundedParM"])), Decimal(str(o["markPct"]))) for o in period1_obs}
    p2 = {str(o["fund"]): (Decimal(str(o["fundedParM"])), Decimal(str(o["markPct"]))) for o in period2_obs}

    def _agg(m: dict[str, tuple[Decimal, Decimal]]) -> Decimal:
        tot_par = sum((v[0] for v in m.values()), Decimal("0"))
        if tot_par <= 0:
            return Decimal("0")
        tot_fv = sum((v[0] * v[1] / Decimal("100") for v in m.values()), Decimal("0"))
        return (tot_fv / tot_par) * Decimal("100")

    agg1 = _agg(p1)
    agg2 = _agg(p2)
    total_delta = agg2 - agg1

    continuing_funds = sorted(set(p1) & set(p2))
    entering_funds = sorted(set(p2) - set(p1))
    exiting_funds = sorted(set(p1) - set(p2))

    if not continuing_funds:
        if summary_text and any(pat.search(str(summary_text)) for pat in _FALSE_MARKDOWN_PATTERNS):
            raise ValueError(
                "Summary attributes aggregate change to continuing-lender markdowns, but there is zero continuing-fund overlap."
            )
        return {
            "status": "unavailable",
            "reason": "no_continuing_overlap",
            "period1AggregatePct": float(_round_half_up(agg1, "0.01")),
            "period2AggregatePct": float(_round_half_up(agg2, "0.01")),
            "totalDeltaPts": float(_round_half_up(total_delta, "0.01")),
            "continuingMarkDeltaPts": None,
            "incumbentWeightShiftPts": None,
            "entryExitDeltaPts": None,
            "continuingLenderDeltaPts": None,
            "compositionDeltaPts": None,
            "continuingFunds": [],
            "enteringFunds": entering_funds,
            "exitingFunds": exiting_funds,
            "generatedSummary": (
                f"Period-over-period decomposition unavailable: zero continuing funds overlap between periods "
                f"(aggregate moved {float(_round_half_up(total_delta, '0.01')):+.2f} pts from "
                f"{float(_round_half_up(agg1, '0.01')):.2f}% to {float(_round_half_up(agg2, '0.01')):.2f}%)."
            ),
        }

    c_par1 = sum((p1[f][0] for f in continuing_funds), Decimal("0"))
    c_par2 = sum((p2[f][0] for f in continuing_funds), Decimal("0"))

    # 1. Continuing mark movement at fixed initial weights: sum w1_i * (m2_i - m1_i)
    cont_mark_delta = sum(
        ((p1[f][0] / c_par1) * (p2[f][1] - p1[f][1]) for f in continuing_funds),
        Decimal("0"),
    )
    # 2. Incumbent weight shift at current marks: sum (w2_i - w1_i) * m2_i
    incumbent_weight_delta = sum(
        (((p2[f][0] / c_par2) - (p1[f][0] / c_par1)) * p2[f][1] for f in continuing_funds),
        Decimal("0"),
    )
    # 3. Exact residual from entrants and exits
    entry_exit_delta = total_delta - cont_mark_delta - incumbent_weight_delta
    comp_total = incumbent_weight_delta + entry_exit_delta

    tot_r = float(_round_half_up(total_delta, "0.01"))
    mark_r = float(_round_half_up(cont_mark_delta, "0.01"))
    wt_r = float(_round_half_up(incumbent_weight_delta, "0.01"))
    ee_r = float(_round_half_up(entry_exit_delta, "0.01"))

    generated_summary = (
        f"Weighted aggregate moved {tot_r:+.2f} pts ({float(_round_half_up(agg1, '0.01')):.2f}% to "
        f"{float(_round_half_up(agg2, '0.01')):.2f}%): {mark_r:+.2f} pts from continuing-fund mark changes "
        f"at fixed initial weights, {wt_r:+.2f} pts from changing incumbent weights, and {ee_r:+.2f} pts "
        f"from fund entry/exit."
    )

    if summary_text is not None:
        blames_markdown = any(pat.search(str(summary_text)) for pat in _FALSE_MARKDOWN_PATTERNS)
        if blames_markdown and cont_mark_delta >= Decimal("0"):
            raise ValueError(
                f"Summary falsely attributes aggregate change ({tot_r:+.2f} pts) to continuing-lender "
                f"markdowns; fixed-weight continuing mark change is {mark_r:+.2f} pts, "
                f"incumbent weight shift is {wt_r:+.2f} pts, and entry/exit effect is {ee_r:+.2f} pts."
            )

    return {
        "status": "ok",
        "period1AggregatePct": float(_round_half_up(agg1, "0.01")),
        "period2AggregatePct": float(_round_half_up(agg2, "0.01")),
        "totalDeltaPts": tot_r,
        "continuingMarkDeltaPts": mark_r,
        "incumbentWeightShiftPts": wt_r,
        "entryExitDeltaPts": ee_r,
        "continuingLenderDeltaPts": mark_r,
        "compositionDeltaPts": float(_round_half_up(comp_total, "0.01")),
        "continuingFunds": continuing_funds,
        "enteringFunds": entering_funds,
        "exitingFunds": exiting_funds,
        "generatedSummary": generated_summary,
    }
