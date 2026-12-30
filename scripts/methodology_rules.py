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
import urllib.parse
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


# ---------------------------------------------------------------------------
# Phase 2.5 Rule: refinancing_exposure_v1 (Calendar-Year Refinancing Exposure)
# ---------------------------------------------------------------------------

REFINANCING_EXPOSURE_V1_RULE_META: dict[str, Any] = {
    "ruleId": "refinancing_exposure_v1",
    "exportSchemaVersion": "2.0",
    "measure": "calendar_year_refinancing_exposure",
    "selectionMode": "calendar_year_payment_window",
    "minFacilityUsdM": 500.0,
}

_VALID_LIFECYCLE_STATES = frozenset({"active", "retired", "inactive", "repaid", "terminated", "cancelled", "extinguished"})
_INACTIVE_LIFECYCLE_STATES = frozenset({"retired", "inactive", "repaid", "terminated", "cancelled", "extinguished"})


def _fmt_usd_exact_or_b(amount_m: float | Decimal | None) -> str:
    """Format USD millions cleanly without hiding $4.625B precision as $4.63B."""
    if amount_m is None:
        return "Unverified"
    d = Decimal(str(amount_m))
    if abs(d) >= Decimal("1000"):
        b = d / Decimal("1000")
        s = f"{b:.3f}".rstrip("0").rstrip(".")
        if "." not in s:
            s += ".0"
        elif len(s.split(".")[1]) < 2 and b != b.quantize(Decimal("0.1")):
            s = f"{b:.2f}"
        return f"${s}B"
    if d == d.to_integral_value():
        return f"${int(d):,}M"
    return f"${float(_round_half_up(d, '0.1')):,.1f}M"


def build_refinancing_evidence_href(
    *,
    target_year: int,
    rule_id: str = "refinancing_exposure_v1",
    rule_version: str = "1.0.0",
    snapshot: str = "",
    cutoff_date: str = "",
    bucket: str = "refi_wall",
) -> str:
    """Build deterministic Stress Radar evidence URL for refinancing_exposure_v1."""
    params: list[tuple[str, str]] = [
        ("mode", "stress"),
        ("bucket", bucket),
        ("rule", rule_id),
        ("year", str(target_year)),
    ]
    if rule_version:
        params.append(("ver", rule_version))
    if cutoff_date:
        params.append(("cutoff", cutoff_date))
    if snapshot:
        params.append(("snap", snapshot))
    return "#exposure?" + urllib.parse.urlencode(params)


def _infer_lifecycle_state(rec: dict[str, Any], cutoff_date: str) -> str:
    """Determine strict explicit lifecycle state gated bitemporally on economic + filing dates."""
    raw_state = str(rec.get("lifecycleStatus") or "").strip().lower()
    if raw_state:
        if raw_state not in _VALID_LIFECYCLE_STATES:
            raise MethodologyHoldError(
                "refinancing_exposure_v1",
                f"Facility '{rec.get('facilityId') or rec.get('id')}' has unrecognized lifecycleStatus '{raw_state}'.",
                code="invalid_lifecycle_status",
            )
        state = raw_state
    else:
        # Strict word-boundary fallback only when legacy record omits lifecycleStatus
        st_txt = str(rec.get("statusText") or rec.get("status") or "").strip().lower()
        if re.search(r"\b(?:inactive|retired|repaid|terminated|cancelled|canceled|extinguished)\b", st_txt):
            state = "inactive" if re.search(r"\binactive\b", st_txt) else "retired"
        else:
            state = "active"

    ext_dt = str(rec.get("extinguishedDate") or "").strip()
    ext_filed = str(rec.get("extinguishedFiledDate") or rec.get("extinguishmentFiledDate") or "").strip()
    if ext_dt and cutoff_date:
        ext_avail = ext_filed or ext_dt
        if ext_dt <= cutoff_date and ext_avail <= cutoff_date:
            return "retired"
        if state == "retired" and (ext_dt > cutoff_date or ext_avail > cutoff_date):
            return "active"
    return state


_EDGAR_ARCHIVE_RE = re.compile(
    r"^https://www\.sec\.gov/Archives/edgar/data/(\d+)/(\d{18})/([^/?#]+)$",
    re.IGNORECASE,
)
_SEC_ACCESSION_RE = re.compile(r"^\d{10}-\d{2}-\d{6}$")


def _normalize_cik(raw_cik: Any) -> str:
    digits = re.sub(r"\D+", "", str(raw_cik or ""))
    if not digits:
        return ""
    return str(int(digits))


def _validate_citation(
    url: str,
    accession: str,
    label: str,
    rule_id: str,
    *,
    expected_cik: str | None = None,
) -> None:
    clean_url = str(url or "").strip()
    clean_acc = str(accession or "").strip()
    if not clean_url or not clean_url.startswith("https://") or not clean_acc:
        raise MethodologyHoldError(
            rule_id,
            f"Missing or invalid primary SEC citation for {label} (requires https:// sourceUrl and accessionNumber).",
            code="citation_integrity_error",
        )
    is_edgar_url = "sec.gov/Archives/edgar/data/" in clean_url
    is_sec_acc = bool(_SEC_ACCESSION_RE.match(clean_acc))
    if is_edgar_url or is_sec_acc:
        m = _EDGAR_ARCHIVE_RE.match(clean_url)
        if not m:
            raise MethodologyHoldError(
                rule_id,
                f"Malformed SEC EDGAR citation URL for {label}: {clean_url!r} (must include CIK, 18-digit accession folder, and document filename).",
                code="citation_integrity_error",
            )
        url_cik, url_acc18, url_doc = m.group(1), m.group(2), m.group(3)
        if not url_doc.strip():
            raise MethodologyHoldError(
                rule_id,
                f"SEC EDGAR citation URL missing document filename for {label}.",
                code="citation_integrity_error",
            )
        acc18 = clean_acc.replace("-", "")
        if url_acc18 != acc18:
            raise MethodologyHoldError(
                rule_id,
                f"SEC accession mismatch for {label}: URL path accession '{url_acc18}' != accessionNumber '{clean_acc}'.",
                code="citation_integrity_error",
            )
        norm_exp_cik = _normalize_cik(expected_cik)
        if norm_exp_cik and _normalize_cik(url_cik) != norm_exp_cik:
            raise MethodologyHoldError(
                rule_id,
                f"SEC issuer CIK mismatch for {label}: URL CIK '{_normalize_cik(url_cik)}' != expected issuer CIK '{norm_exp_cik}'.",
                code="citation_integrity_error",
            )


def _merge_ledger_events(
    existing: list[dict[str, Any]],
    incoming: list[dict[str, Any]],
    *,
    kind_default: str,
    facility_id: str,
    rule_id: str,
) -> list[dict[str, Any]]:
    """Merge draw/repayment events across feeds without losing later draws or hiding conflicts."""
    by_key: dict[tuple[str, str, str], dict[str, Any]] = {}
    order: list[tuple[str, str, str]] = []
    for src_list in (existing, incoming):
        for ev in src_list or []:
            if not isinstance(ev, dict):
                continue
            ev_kind = str(ev.get("kind") or kind_default).strip().lower()
            ev_date = str(ev.get("date") or "").strip()
            ev_acc = str(ev.get("accessionNumber") or "").strip()
            key = (ev_kind, ev_date, ev_acc)
            if key not in by_key:
                order.append(key)
                by_key[key] = dict(ev)
                by_key[key]["kind"] = ev_kind
            else:
                cur = by_key[key]
                cur_amt = cur.get("amountM")
                inc_amt = ev.get("amountM")
                if _is_finite_num(cur_amt) and _is_finite_num(inc_amt):
                    if abs(float(cur_amt) - float(inc_amt)) > 0.001:
                        raise MethodologyHoldError(
                            rule_id,
                            f"Cross-feed conflict for facility '{facility_id}' on {ev_date} ({ev_acc}): "
                            f"amountM {cur_amt} vs {inc_amt}.",
                            code="cross_feed_reconciliation_conflict",
                        )
                elif cur_amt is None and inc_amt is not None:
                    cur["amountM"] = inc_amt
                for k_fill in ("filedDate", "evidenceAvailableDate", "sourceUrl", "section", "excerpt"):
                    if not cur.get(k_fill) and ev.get(k_fill):
                        cur[k_fill] = ev[k_fill]
    return [by_key[k] for k in order]


def evaluate_refinancing_exposure_v1(
    comps_doc: dict[str, Any],
    deals_doc: dict[str, Any],
    *,
    target_year: int = 2027,
    cutoff_date: str | None = None,
    calculated_at: str | None = None,
    min_facility_usd_m: float = 500.0,
    rule_version: str = "1.0.0",
) -> dict[str, Any]:
    """Deterministically evaluate ``refinancing_exposure_v1`` for calendar-year ``target_year``.

    Enforces bitemporal public-knowledge gating (economic date <= cutoff AND evidence
    availability/filing date <= cutoff), strict SEC EDGAR CIK+accession+document matching,
    cross-feed event merging, zero-vs-null draw separation, exact-dollar historical cost
    aggregation, and separate tracking of review coverage vs. calculation time.
    """
    rule_id = "refinancing_exposure_v1"
    if not isinstance(comps_doc, dict) or not isinstance(deals_doc, dict):
        raise MethodologyHoldError(rule_id, "Comps and credit deals documents must be JSON objects.", code="invalid_dataset")

    year_start = f"{int(target_year)}-01-01"
    year_end = f"{int(target_year)}-12-31"
    dataset_snapshot = str(deals_doc.get("lastUpdated") or comps_doc.get("asOf") or "").strip()

    bridges = comps_doc.get("bridges2026") or []
    deals = deals_doc.get("deals") or []

    # 1. Merge records across bridges2026 and credit_deals strictly by explicit facilityId
    #    (never URL-based deduplication, never hardcoded deal-ID skips!)
    merged_by_fid: dict[str, dict[str, Any]] = {}
    facility_order: list[str] = []
    source_records_by_fid: dict[str, list[dict[str, Any]]] = {}

    for b in bridges:
        if not isinstance(b, dict):
            continue
        fid = str(b.get("facilityId") or "").strip()
        if not fid:
            raise MethodologyHoldError(
                rule_id,
                f"Bridge record '{b.get('facility') or b.get('ticker')}' missing canonical facilityId.",
                code="missing_facility_id",
            )
        source_records_by_fid.setdefault(fid, []).append({"source": "dc_loans_comps.bridges2026", "record": b})
        if fid not in merged_by_fid:
            facility_order.append(fid)
            merged_by_fid[fid] = {
                "facilityId": fid,
                "ticker": str(b.get("ticker") or "").strip(),
                "cik": str(b.get("cik") or "").strip(),
                "issuer": str(b.get("issuer") or b.get("ticker") or "").strip(),
                "facilityName": str(b.get("facility") or "").strip(),
                "instrumentType": "Senior Secured Bridge",
                "signingDate": str(b.get("closeDate") or "").strip(),
                "effectiveDate": str(b.get("effectiveDate") or b.get("closeDate") or "").strip(),
                "openingFiledDate": str(b.get("filedDate") or b.get("evidenceAvailableDate") or "").strip(),
                "maturityDate": str(b.get("maturityDate") or "").strip(),
                "lifecycleStatus": b.get("lifecycleStatus"),
                "statusText": str(b.get("status") or "").strip(),
                "extinguishedDate": str(b.get("extinguishedDate") or "").strip(),
                "extinguishedFiledDate": str(b.get("extinguishedFiledDate") or b.get("extinguishmentFiledDate") or "").strip(),
                "reviewedThrough": str(b.get("reviewedThrough") or b.get("utilizationReviewedThrough") or "").strip(),
                "commitmentM": b.get("commitmentM"),
                "initialDrawM": b.get("initialDrawM"),
                "initialDrawDate": str(b.get("initialDrawDate") or "").strip(),
                "peakDrawnM": b.get("peakDrawnM"),
                "currentPrincipalM": b.get("currentPrincipalM"),
                "balanceAsOfDate": str(b.get("balanceAsOfDate") or "").strip(),
                "balanceStatus": str(b.get("balanceStatus") or "").strip(),
                "spreadLabel": str(b.get("spreadLabel") or "").strip(),
                "takeoutSource": str(b.get("takeoutSource") or "").strip(),
                "parentSupport": str(b.get("parentSupport") or "").strip(),
                "formType": str(b.get("formType") or "8-K").strip(),
                "accessionNumber": str(b.get("accessionNumber") or "").strip(),
                "sourceUrl": str(b.get("sourceUrl") or "").strip(),
                "agreementUrl": str(b.get("agreementUrl") or "").strip(),
                "latestFilingDate": str(b.get("latestFilingDate") or "").strip(),
                "latestAccessionNumber": str(b.get("latestAccessionNumber") or "").strip(),
                "latestSourceUrl": str(b.get("latestSourceUrl") or "").strip(),
                "drawEvents": _merge_ledger_events([], list(b.get("drawEvents") or []), kind_default="draw", facility_id=fid, rule_id=rule_id),
                "repaymentEvents": _merge_ledger_events([], list(b.get("repaymentEvents") or []), kind_default="repayment", facility_id=fid, rule_id=rule_id),
                "scheduledPayments": list(b.get("scheduledPayments") or []),
                "refinancesFacilityId": str(b.get("refinancesFacilityId") or "").strip(),
                "extinguishmentConfirmed": b.get("extinguishmentConfirmed"),
                "extinguishmentLossM": b.get("extinguishmentLossM"),
                "extinguishmentLossExactUsd": b.get("extinguishmentLossExactUsd"),
                "extinguishmentFiledDate": str(b.get("extinguishmentFiledDate") or b.get("extinguishedFiledDate") or "").strip(),
                "extinguishmentSourceUrl": str(b.get("extinguishmentSourceUrl") or "").strip(),
                "extinguishmentAccessionNumber": str(b.get("extinguishmentAccessionNumber") or "").strip(),
                "extinguishmentSection": str(b.get("extinguishmentSection") or "").strip(),
                "utilizationReviewNote": str(b.get("utilizationReviewNote") or "").strip(),
                "dateDiscrepancyNote": str(b.get("dateDiscrepancyNote") or "").strip(),
                "supplementalEvidence": list(b.get("supplementalEvidence") or []),
                "dealId": None,
                "fromBridges": True,
                "fromCreditDeals": False,
            }

    for d in deals:
        if not isinstance(d, dict):
            continue
        did = str(d.get("id") or "").strip()
        fid = str(d.get("facilityId") or did).strip()
        if not fid:
            continue
        source_records_by_fid.setdefault(fid, []).append({"source": "credit_deals.deals", "record": d})
        if fid in merged_by_fid:
            rec = merged_by_fid[fid]
            rec["dealId"] = did
            rec["fromCreditDeals"] = True
            if not rec["cik"] and d.get("cik"):
                rec["cik"] = str(d["cik"]).strip()
            if not rec["maturityDate"] and d.get("maturityDate"):
                rec["maturityDate"] = str(d["maturityDate"]).strip()
            if not rec["signingDate"] and (d.get("issue_date") or d.get("date")):
                rec["signingDate"] = str(d.get("issue_date") or d.get("date") or "").strip()
            if not rec["openingFiledDate"] and (d.get("filedDate") or d.get("date")):
                rec["openingFiledDate"] = str(d.get("filedDate") or d.get("date") or "").strip()
            if not rec["accessionNumber"] and d.get("accessionNumber"):
                rec["accessionNumber"] = str(d["accessionNumber"]).strip()
            if not rec["sourceUrl"] and d.get("sourceUrl"):
                rec["sourceUrl"] = str(d["sourceUrl"]).strip()
            if not rec["agreementUrl"] and d.get("agreementUrl"):
                rec["agreementUrl"] = str(d["agreementUrl"]).strip()
            if d.get("formType"):
                rec["formType"] = str(d["formType"]).strip()
            if d.get("scheduledPayments") and not rec["scheduledPayments"]:
                rec["scheduledPayments"] = list(d["scheduledPayments"])
            # Cross-feed event merge (never drop later draws just because preferred feed had an opening draw!)
            if d.get("drawEvents"):
                rec["drawEvents"] = _merge_ledger_events(
                    rec["drawEvents"], list(d["drawEvents"]), kind_default="draw", facility_id=fid, rule_id=rule_id
                )
            if d.get("repaymentEvents"):
                rec["repaymentEvents"] = _merge_ledger_events(
                    rec["repaymentEvents"], list(d["repaymentEvents"]), kind_default="repayment", facility_id=fid, rule_id=rule_id
                )
            if d.get("refinancesFacilityId") and not rec["refinancesFacilityId"]:
                rec["refinancesFacilityId"] = str(d["refinancesFacilityId"]).strip()
                rec["extinguishmentConfirmed"] = d.get("extinguishmentConfirmed")
            if d.get("utilizationReviewNote") and not rec["utilizationReviewNote"]:
                rec["utilizationReviewNote"] = str(d["utilizationReviewNote"]).strip()
            if d.get("dateDiscrepancyNote") and not rec["dateDiscrepancyNote"]:
                rec["dateDiscrepancyNote"] = str(d["dateDiscrepancyNote"]).strip()
            if d.get("supplementalEvidence"):
                seen_sup = {s.get("sourceUrl") for s in rec["supplementalEvidence"] if isinstance(s, dict)}
                for se in d["supplementalEvidence"]:
                    if isinstance(se, dict) and se.get("sourceUrl") not in seen_sup:
                        rec["supplementalEvidence"].append(se)
                        seen_sup.add(se.get("sourceUrl"))
            d_rev = str(d.get("reviewedThrough") or d.get("utilizationReviewedThrough") or "").strip()
            if d_rev:
                rec["reviewedThrough"] = min(rec["reviewedThrough"], d_rev) if rec["reviewedThrough"] else d_rev
            if d.get("latestFilingDate") and (not rec["latestFilingDate"] or str(d["latestFilingDate"]) > rec["latestFilingDate"]):
                rec["latestFilingDate"] = str(d["latestFilingDate"]).strip()
                if d.get("latestAccessionNumber"):
                    rec["latestAccessionNumber"] = str(d["latestAccessionNumber"]).strip()
                if d.get("latestSourceUrl"):
                    rec["latestSourceUrl"] = str(d["latestSourceUrl"]).strip()
        else:
            facility_order.append(fid)
            merged_by_fid[fid] = {
                "facilityId": fid,
                "ticker": str(d.get("ticker") or "").strip(),
                "cik": str(d.get("cik") or "").strip(),
                "issuer": str(d.get("issuer") or d.get("ticker") or "").strip(),
                "facilityName": f"{d.get('ticker') or ''} {d.get('instrumentType') or 'Facility'}".strip(),
                "instrumentType": str(d.get("instrumentType") or "").strip(),
                "signingDate": str(d.get("issue_date") or d.get("date") or "").strip(),
                "effectiveDate": str(d.get("issue_date") or d.get("date") or "").strip(),
                "openingFiledDate": str(d.get("filedDate") or d.get("evidenceAvailableDate") or d.get("date") or "").strip(),
                "maturityDate": str(d.get("maturityDate") or "").strip(),
                "lifecycleStatus": d.get("lifecycleStatus"),
                "statusText": str(d.get("status") or "").strip(),
                "extinguishedDate": str(d.get("extinguishedDate") or "").strip(),
                "extinguishedFiledDate": str(d.get("extinguishedFiledDate") or d.get("extinguishmentFiledDate") or "").strip(),
                "reviewedThrough": str(d.get("reviewedThrough") or d.get("utilizationReviewedThrough") or "").strip(),
                "commitmentM": d.get("amountUsdM"),
                "initialDrawM": d.get("initialDrawM"),
                "initialDrawDate": str(d.get("initialDrawDate") or "").strip(),
                "peakDrawnM": d.get("peakDrawnM"),
                "currentPrincipalM": d.get("currentPrincipalM"),
                "balanceAsOfDate": str(d.get("balanceAsOfDate") or "").strip(),
                "balanceStatus": str(d.get("balanceStatus") or "").strip(),
                "spreadLabel": str(d.get("couponOrSpread") or "").strip(),
                "takeoutSource": "",
                "parentSupport": str(d.get("creditBackstop") or "").strip(),
                "formType": str(d.get("formType") or "8-K").strip(),
                "accessionNumber": str(d.get("accessionNumber") or "").strip(),
                "sourceUrl": str(d.get("sourceUrl") or "").strip(),
                "agreementUrl": str(d.get("agreementUrl") or "").strip(),
                "latestFilingDate": str(d.get("latestFilingDate") or "").strip(),
                "latestAccessionNumber": str(d.get("latestAccessionNumber") or "").strip(),
                "latestSourceUrl": str(d.get("latestSourceUrl") or "").strip(),
                "drawEvents": _merge_ledger_events([], list(d.get("drawEvents") or []), kind_default="draw", facility_id=fid, rule_id=rule_id),
                "repaymentEvents": _merge_ledger_events([], list(d.get("repaymentEvents") or []), kind_default="repayment", facility_id=fid, rule_id=rule_id),
                "scheduledPayments": list(d.get("scheduledPayments") or []),
                "refinancesFacilityId": str(d.get("refinancesFacilityId") or "").strip(),
                "extinguishmentConfirmed": d.get("extinguishmentConfirmed"),
                "extinguishmentLossM": d.get("extinguishmentLossM"),
                "extinguishmentLossExactUsd": d.get("extinguishmentLossExactUsd"),
                "extinguishmentFiledDate": str(d.get("extinguishmentFiledDate") or d.get("extinguishedFiledDate") or "").strip(),
                "extinguishmentSourceUrl": str(d.get("extinguishmentSourceUrl") or "").strip(),
                "extinguishmentAccessionNumber": str(d.get("extinguishmentAccessionNumber") or "").strip(),
                "extinguishmentSection": str(d.get("extinguishmentSection") or "").strip(),
                "utilizationReviewNote": str(d.get("utilizationReviewNote") or "").strip(),
                "dateDiscrepancyNote": str(d.get("dateDiscrepancyNote") or "").strip(),
                "supplementalEvidence": list(d.get("supplementalEvidence") or []),
                "dealId": did,
                "fromBridges": False,
                "fromCreditDeals": True,
            }

    # Determine explicit review coverage independently of build run time (rerun without new review NEVER advances reviewedThrough!)
    explicit_review_dates = [
        merged_by_fid[fid]["reviewedThrough"]
        for fid in facility_order
        if merged_by_fid[fid]["reviewedThrough"]
    ]
    shared_dataset_reviewed_through = min(explicit_review_dates) if explicit_review_dates else dataset_snapshot
    cutoff = str(cutoff_date or shared_dataset_reviewed_through or "").strip()
    if not cutoff or not re.match(r"^\d{4}-\d{2}-\d{2}$", cutoff):
        raise MethodologyHoldError(rule_id, f"Missing or invalid ISO cutoff_date ({cutoff!r}).", code="missing_cutoff")

    # Effective snapshot reflects dataset state capped at cutoff so snapshot is NEVER later than requested cutoff
    if cutoff_date:
        snapshot = min(dataset_snapshot, cutoff) if dataset_snapshot else cutoff
    else:
        snapshot = max(dataset_snapshot, cutoff) if dataset_snapshot else cutoff
    calc_at = str(calculated_at or cutoff).strip()

    # 2. Refinancing replacement & unresolved overlap pass (never infer extinguishment from new issuance alone!)
    confirmed_extinguished_by: dict[str, dict[str, Any]] = {}
    unresolved_overlaps: list[dict[str, Any]] = []
    refinancing_replacements: list[dict[str, Any]] = []
    for fid in facility_order:
        rec = merged_by_fid[fid]
        target_fid = rec.get("refinancesFacilityId")
        if not target_fid or target_fid not in merged_by_fid:
            continue
        eff_dt = rec.get("effectiveDate") or rec.get("signingDate") or ""
        avail_dt = rec.get("openingFiledDate") or eff_dt
        if (eff_dt and eff_dt > cutoff) or (avail_dt and avail_dt > cutoff):
            continue
        old_rec = merged_by_fid[target_fid]
        if rec.get("extinguishmentConfirmed") is True:
            ext_dt = rec.get("extinguishedDate") or eff_dt
            ext_avail = rec.get("extinguishedFiledDate") or avail_dt or ext_dt
            if (not ext_dt or ext_dt <= cutoff) and (not ext_avail or ext_avail <= cutoff):
                confirmed_extinguished_by[target_fid] = {
                    "replacementFacilityId": fid,
                    "extinguishedDate": ext_dt or cutoff,
                }
                old_amt = float(old_rec["commitmentM"]) if _is_finite_num(old_rec.get("commitmentM")) else 0.0
                new_amt = float(rec["commitmentM"]) if _is_finite_num(rec.get("commitmentM")) else 0.0
                refinancing_replacements.append(
                    {
                        "retiredFacilityId": target_fid,
                        "replacementFacilityId": fid,
                        "extinguishedDate": ext_dt or cutoff,
                        "retiredCommitmentM": old_amt,
                        "replacementCommitmentM": new_amt,
                        "cumulativeGrossFinancingM": round(old_amt + new_amt, 3),
                        "extinguishmentConfirmed": True,
                    }
                )
        else:
            unresolved_overlaps.append(
                {
                    "code": "unconfirmed_refinancing_repayment",
                    "existingFacilityId": target_fid,
                    "plannedReplacementFacilityId": fid,
                    "reason": (
                        f"Facility '{fid}' cites refinancing of '{target_fid}' without confirmed repayment/extinguishment "
                        f"as of {cutoff}; existing facility remains active and overlap is flagged."
                    ),
                }
            )

    # 3. Evaluate each facility for calendar-year target_year exposure, exclusions, and historical fees
    prospective_facilities: list[dict[str, Any]] = []
    excluded_facilities: list[dict[str, Any]] = []
    historical_costs: list[dict[str, Any]] = []
    coverage_notes: list[str] = []
    unconfirmed_past_due_all: list[dict[str, Any]] = []

    for fid in facility_order:
        rec = merged_by_fid[fid]
        state = _infer_lifecycle_state(rec, cutoff)
        if fid in confirmed_extinguished_by:
            state = "retired"
        rec_cik = rec.get("cik") or ""

        # Negative control: historical 2026 extinguishment costs (bitemporally gated; exact-dollar summation!)
        ext_loss_exact_usd = rec.get("extinguishmentLossExactUsd")
        ext_loss = rec.get("extinguishmentLossM")
        has_ext_cost = (_is_finite_num(ext_loss_exact_usd) and float(ext_loss_exact_usd) > 0) or (
            _is_finite_num(ext_loss) and float(ext_loss) > 0
        )
        if has_ext_cost:
            ext_dt_chk = rec.get("extinguishedDate") or ""
            ext_filed_chk = rec.get("extinguishmentFiledDate") or rec.get("extinguishedFiledDate") or rec.get("openingFiledDate") or ext_dt_chk
            if (not ext_dt_chk or ext_dt_chk <= cutoff) and (not ext_filed_chk or ext_filed_chk <= cutoff):
                ext_url = rec["extinguishmentSourceUrl"] or rec["sourceUrl"]
                ext_acc = rec["extinguishmentAccessionNumber"] or rec["accessionNumber"]
                _validate_citation(ext_url, ext_acc, f"historical extinguishment cost ({fid})", rule_id, expected_cik=rec_cik)
                if _is_finite_num(ext_loss_exact_usd) and float(ext_loss_exact_usd) > 0:
                    exact_usd_int: int | None = int(round(float(ext_loss_exact_usd)))
                    exact_m_dec = Decimal(str(exact_usd_int)) / Decimal("1000000")
                else:
                    exact_usd_int = None
                    exact_m_dec = Decimal(str(ext_loss))
                exact_m_val = float(_round_half_up(exact_m_dec, "0.001"))
                disp_m_val = float(_round_half_up(exact_m_dec, "0.1"))
                historical_costs.append(
                    {
                        "facilityId": fid,
                        "ticker": rec["ticker"],
                        "cik": rec_cik or None,
                        "issuer": rec["issuer"],
                        "facilityName": rec["facilityName"],
                        "lifecycleStatus": state,
                        "extinguishedDate": rec["extinguishedDate"] or None,
                        "extinguishmentFiledDate": ext_filed_chk or None,
                        "extinguishmentLossM": disp_m_val,
                        "extinguishmentLossExactM": exact_m_val,
                        "extinguishmentLossExactUsd": exact_usd_int,
                        "accessionNumber": ext_acc,
                        "sourceUrl": ext_url,
                        "section": rec["extinguishmentSection"] or "Form 10-Q Debt Footnote",
                        "excludedFromProspectivePrincipal": True,
                    }
                )

        # Inactive / retired / cancelled facilities MUST NOT contribute prospective principal
        if state in _INACTIVE_LIFECYCLE_STATES:
            excluded_facilities.append(
                {
                    "facilityId": fid,
                    "ticker": rec["ticker"],
                    "facilityName": rec["facilityName"],
                    "lifecycleStatus": state,
                    "maturityDate": rec["maturityDate"] or None,
                    "commitmentM": float(rec["commitmentM"]) if _is_finite_num(rec.get("commitmentM")) else None,
                    "exclusionCode": f"lifecycle_{state}",
                    "exclusionReason": f"Facility lifecycle status is '{state}'; excluded from prospective {target_year} principal.",
                }
            )
            continue

        # Bitemporal check: facility must BOTH have closed/been signed AND have public evidence available by cutoff
        eff_dt = rec.get("effectiveDate") or rec.get("signingDate") or ""
        open_filed_dt = rec.get("openingFiledDate") or eff_dt
        if eff_dt and eff_dt > cutoff:
            excluded_facilities.append(
                {
                    "facilityId": fid,
                    "ticker": rec["ticker"],
                    "facilityName": rec["facilityName"],
                    "lifecycleStatus": state,
                    "maturityDate": rec["maturityDate"] or None,
                    "commitmentM": float(rec["commitmentM"]) if _is_finite_num(rec.get("commitmentM")) else None,
                    "exclusionCode": "after_cutoff",
                    "exclusionReason": f"Effective date {eff_dt} is after review cutoff {cutoff}.",
                }
            )
            continue
        if open_filed_dt and open_filed_dt > cutoff:
            excluded_facilities.append(
                {
                    "facilityId": fid,
                    "ticker": rec["ticker"],
                    "facilityName": rec["facilityName"],
                    "lifecycleStatus": state,
                    "maturityDate": rec["maturityDate"] or None,
                    "commitmentM": float(rec["commitmentM"]) if _is_finite_num(rec.get("commitmentM")) else None,
                    "exclusionCode": "evidence_after_cutoff",
                    "exclusionReason": (
                        f"Public filing date {open_filed_dt} is after knowledge cutoff {cutoff} "
                        f"(even though economic signing date was {eff_dt or 'earlier'})."
                    ),
                }
            )
            continue

        comm_raw = rec.get("commitmentM")
        comm_m = float(_round_half_up(Decimal(str(comm_raw)), "0.001")) if _is_finite_num(comm_raw) else None
        mat_dt = rec["maturityDate"]

        # Calendar-year target_year payment-date window (NEVER rolling 400-day window!)
        # NEVER infer settlement OR default from calendar date alone!
        mat_in_year = bool(mat_dt and year_start <= mat_dt <= year_end)
        sched_all = [p for p in (rec.get("scheduledPayments") or []) if isinstance(p, dict)]
        sched_settled_verified: list[dict[str, Any]] = []
        sched_in_year_unsettled: list[dict[str, Any]] = []
        sched_past_due_unconfirmed: list[dict[str, Any]] = []
        for p in sched_all:
            p_dt = str(p.get("date") or "").strip()
            p_amt = p.get("amountM")
            if p_amt is None or isinstance(p_amt, bool) or not _is_finite_num(p_amt) or float(p_amt) < 0:
                raise MethodologyHoldError(
                    rule_id,
                    f"Scheduled payment on '{fid}' ({p_dt or 'undated'}) has missing or invalid amountM ({p_amt!r}).",
                    code="invalid_ledger_event",
                )
            is_settled_flag = p.get("settled") is True
            s_dt = str(p.get("settledDate") or p_dt).strip()
            s_filed = str(p.get("settledFiledDate") or s_dt).strip()
            if is_settled_flag and (not s_dt or s_dt <= cutoff) and (not s_filed or s_filed <= cutoff):
                sched_settled_verified.append(p)
            elif p_dt and p_dt <= cutoff:
                # Due on or before cutoff WITHOUT settlement evidence -> neither settled nor defaulted!
                sched_past_due_unconfirmed.append(p)
            elif p_dt and year_start <= p_dt <= year_end:
                sched_in_year_unsettled.append(p)

        past_due_in_year = [
            p for p in sched_past_due_unconfirmed if year_start <= str(p.get("date") or "") <= year_end
        ]

        if not mat_in_year and not sched_in_year_unsettled and not past_due_in_year:
            excluded_facilities.append(
                {
                    "facilityId": fid,
                    "ticker": rec["ticker"],
                    "facilityName": rec["facilityName"],
                    "lifecycleStatus": state,
                    "maturityDate": mat_dt or None,
                    "commitmentM": comm_m,
                    "exclusionCode": "outside_target_year",
                    "exclusionReason": (
                        f"Maturity ({mat_dt or 'undisclosed'}) and scheduled payments fall outside calendar year {target_year}."
                    ),
                }
            )
            continue

        if comm_m is None or comm_m < float(min_facility_usd_m):
            excluded_facilities.append(
                {
                    "facilityId": fid,
                    "ticker": rec["ticker"],
                    "facilityName": rec["facilityName"],
                    "lifecycleStatus": state,
                    "maturityDate": mat_dt or None,
                    "commitmentM": comm_m,
                    "exclusionCode": "below_size_threshold",
                    "exclusionReason": f"Facility size (${comm_m or 0:.1f}M) is below the ${min_facility_usd_m:.0f}M inclusion threshold.",
                }
            )
            continue

        # Validate primary opening citation (with CIK + accession + document matching)
        _validate_citation(rec["sourceUrl"], rec["accessionNumber"], f"facility '{fid}'", rule_id, expected_cik=rec_cik)

        # Gate supplemental evidence by filing date <= cutoff and validate each qualifying citation
        qualifying_sup_ev: list[dict[str, Any]] = []
        for se in rec.get("supplementalEvidence") or []:
            if not isinstance(se, dict):
                continue
            se_filed = str(se.get("filedDate") or se.get("evidenceAvailableDate") or "").strip()
            if se_filed and se_filed > cutoff:
                continue
            if se.get("sourceUrl") and se.get("accessionNumber"):
                _validate_citation(
                    str(se["sourceUrl"]),
                    str(se["accessionNumber"]),
                    f"supplemental evidence for '{fid}'",
                    rule_id,
                    expected_cik=rec_cik,
                )
            qualifying_sup_ev.append(se)

        # Compute dated draw / repayment balance strictly gated on BOTH economic date <= cutoff AND filedDate <= cutoff
        raw_draw_events = [ev for ev in (rec.get("drawEvents") or []) if isinstance(ev, dict)]
        raw_repay_events = [ev for ev in (rec.get("repaymentEvents") or []) if isinstance(ev, dict)]
        has_any_raw_ledger = bool(raw_draw_events or raw_repay_events)

        dated_events: list[dict[str, Any]] = []
        for ev in raw_draw_events:
            ev_dt = str(ev.get("date") or "").strip()
            ev_filed = str(ev.get("filedDate") or ev.get("evidenceAvailableDate") or open_filed_dt or ev_dt).strip()
            if ev_dt <= cutoff and ev_filed <= cutoff:
                ev_amt = ev.get("amountM")
                if ev_amt is None or isinstance(ev_amt, bool) or not _is_finite_num(ev_amt) or float(ev_amt) < 0:
                    raise MethodologyHoldError(
                        rule_id,
                        f"Draw event on '{fid}' ({ev_dt}) has missing or invalid amountM ({ev_amt!r}).",
                        code="invalid_ledger_event",
                    )
                ev_url = str(ev.get("sourceUrl") or rec["sourceUrl"]).strip()
                ev_acc = str(ev.get("accessionNumber") or rec["accessionNumber"]).strip()
                _validate_citation(ev_url, ev_acc, f"draw event for '{fid}'", rule_id, expected_cik=rec_cik)
                dated_events.append({**ev, "filedDate": ev_filed, "kind": str(ev.get("kind") or "draw")})
        for ev in raw_repay_events:
            ev_dt = str(ev.get("date") or "").strip()
            ev_filed = str(ev.get("filedDate") or ev.get("evidenceAvailableDate") or open_filed_dt or ev_dt).strip()
            if ev_dt <= cutoff and ev_filed <= cutoff:
                ev_amt = ev.get("amountM")
                if ev_amt is None or isinstance(ev_amt, bool) or not _is_finite_num(ev_amt) or float(ev_amt) < 0:
                    raise MethodologyHoldError(
                        rule_id,
                        f"Repayment event on '{fid}' ({ev_dt}) has missing or invalid amountM ({ev_amt!r}).",
                        code="invalid_ledger_event",
                    )
                ev_url = str(ev.get("sourceUrl") or rec["sourceUrl"]).strip()
                ev_acc = str(ev.get("accessionNumber") or rec["accessionNumber"]).strip()
                _validate_citation(ev_url, ev_acc, f"repayment event for '{fid}'", rule_id, expected_cik=rec_cik)
                dated_events.append({**ev, "filedDate": ev_filed, "kind": "repayment"})
        dated_events.sort(key=lambda e: (str(e.get("date") or ""), 0 if e["kind"] != "repayment" else 1))

        cum_drawn_dec = Decimal("0")
        cum_repaid_dec = Decimal("0")
        running_dec = Decimal("0")
        peak_dec = Decimal("0")
        last_ev_date = ""
        last_ev_filed = open_filed_dt
        last_ev_acc = rec["accessionNumber"]
        last_ev_url = rec["sourceUrl"]

        if dated_events:
            for ev in dated_events:
                amt_dec = Decimal(str(ev["amountM"]))
                if ev["kind"] == "repayment":
                    cum_repaid_dec += amt_dec
                    if running_dec - amt_dec < Decimal("0"):
                        raise MethodologyHoldError(
                            rule_id,
                            f"Inconsistent ledger balance for '{fid}' on {ev.get('date')}: "
                            f"repayment (${float(amt_dec):,.3f}M) exceeds running principal (${float(running_dec):,.3f}M).",
                            code="inconsistent_ledger_balance",
                        )
                    running_dec -= amt_dec
                else:
                    cum_drawn_dec += amt_dec
                    running_dec += amt_dec
                    if running_dec > peak_dec:
                        peak_dec = running_dec
                last_ev_date = str(ev.get("date") or last_ev_date)
                last_ev_filed = str(ev.get("filedDate") or last_ev_filed)
                last_ev_acc = str(ev.get("accessionNumber") or last_ev_acc)
                last_ev_url = str(ev.get("sourceUrl") or last_ev_url)
            cur_principal_m: float | None = float(_round_half_up(running_dec, "0.001"))
            peak_drawn_m: float | None = float(_round_half_up(peak_dec, "0.001"))
            cum_drawn_m: float | None = float(_round_half_up(cum_drawn_dec, "0.001"))
            cum_repaid_m: float | None = float(_round_half_up(cum_repaid_dec, "0.001"))
            bal_as_of = last_ev_date
            bal_status = "verified"
        elif has_any_raw_ledger:
            # Ledger events exist on record but none were both economically occurred and publicly available by cutoff!
            # NEVER fall back to a later static currentPrincipalM!
            cur_principal_m = None
            peak_drawn_m = None
            cum_drawn_m = None
            cum_repaid_m = None
            bal_as_of = ""
            bal_status = "unconfirmed"
        else:
            # Static balance fallback ONLY when both economic balanceAsOfDate AND filing date <= cutoff
            raw_cur = rec.get("currentPrincipalM")
            raw_bal_dt = rec.get("balanceAsOfDate") or rec.get("signingDate") or ""
            raw_lat_filed = rec.get("latestFilingDate") or open_filed_dt
            static_in_window = (not raw_bal_dt or raw_bal_dt <= cutoff) and (not raw_lat_filed or raw_lat_filed <= cutoff)
            if static_in_window and raw_cur is not None and _is_finite_num(raw_cur) and not isinstance(raw_cur, bool):
                if float(raw_cur) < 0:
                    raise MethodologyHoldError(
                        rule_id,
                        f"Negative currentPrincipalM ({raw_cur}) on facility '{fid}'.",
                        code="inconsistent_ledger_balance",
                    )
                cur_principal_m = float(_round_half_up(Decimal(str(raw_cur)), "0.001"))
                bal_status = "verified"
                bal_as_of = raw_bal_dt or cutoff
                raw_peak = rec.get("peakDrawnM")
                peak_drawn_m = (
                    float(_round_half_up(Decimal(str(raw_peak)), "0.001"))
                    if raw_peak is not None and _is_finite_num(raw_peak)
                    else cur_principal_m
                )
                cum_drawn_m = peak_drawn_m
                cum_repaid_m = float(_round_half_up(max(Decimal("0"), Decimal(str(peak_drawn_m)) - Decimal(str(cur_principal_m))), "0.001"))
                if rec["latestSourceUrl"] and (not rec["latestFilingDate"] or rec["latestFilingDate"] <= cutoff):
                    _validate_citation(
                        rec["latestSourceUrl"],
                        rec["latestAccessionNumber"] or rec["accessionNumber"],
                        f"latest update for '{fid}'",
                        rule_id,
                        expected_cik=rec_cik,
                    )
                    last_ev_url = rec["latestSourceUrl"]
                    last_ev_acc = rec["latestAccessionNumber"] or rec["accessionNumber"]
                    last_ev_filed = rec["latestFilingDate"] or last_ev_filed
            else:
                cur_principal_m = None
                peak_drawn_m = None
                cum_drawn_m = None
                cum_repaid_m = None
                bal_as_of = ""
                bal_status = "unconfirmed"

        # Separate confirmed future scheduled installments, explicitly settled installments,
        # and past-due payments lacking settlement evidence (never infer payment OR default from calendar!)
        sched_in_year_dec = sum((Decimal(str(p["amountM"])) for p in sched_in_year_unsettled), Decimal("0"))
        sched_in_year_m = float(_round_half_up(sched_in_year_dec, "0.001"))
        settled_prior_m = float(
            _round_half_up(sum((Decimal(str(p["amountM"])) for p in sched_settled_verified), Decimal("0")), "0.001")
        )
        past_due_unconf_dec = sum((Decimal(str(p["amountM"])) for p in sched_past_due_unconfirmed), Decimal("0"))
        past_due_unconf_m = float(_round_half_up(past_due_unconf_dec, "0.001"))
        for p in sched_past_due_unconfirmed:
            unconfirmed_past_due_all.append(
                {
                    "facilityId": fid,
                    "ticker": rec["ticker"],
                    "dueDate": str(p.get("date") or ""),
                    "amountM": float(_round_half_up(Decimal(str(p["amountM"])), "0.001")),
                    "status": "settlement_unconfirmed",
                    "reason": (
                        f"Scheduled payment of ${float(p['amountM']):,.1f}M due {p.get('date')} is on or before cutoff {cutoff} "
                        "without documented settlement evidence; neither payment nor default is inferred."
                    ),
                }
            )

        if bal_status == "verified" and cur_principal_m is not None:
            if mat_in_year:
                prior_to_mat_dec = sum(
                    (
                        Decimal(str(p["amountM"]))
                        for p in sched_in_year_unsettled
                        if str(p.get("date") or "") < mat_dt
                    ),
                    Decimal("0"),
                )
                balloon_dec = max(Decimal("0"), Decimal(str(cur_principal_m)) - prior_to_mat_dec)
                balloon_in_year_m: float | None = float(_round_half_up(balloon_dec, "0.001"))
                principal_due_in_year_m: float | None = float(_round_half_up(prior_to_mat_dec + balloon_dec, "0.001"))
            else:
                balloon_in_year_m = 0.0
                principal_due_in_year_m = sched_in_year_m
        else:
            balloon_in_year_m = None if mat_in_year else 0.0
            principal_due_in_year_m = None if mat_in_year else sched_in_year_m

        # Remaining undrawn capacity depends on contractual terms when repayments occurred
        if bal_status == "verified" and cum_repaid_m and cum_repaid_m > 0:
            rem_cap_note = "Remaining availability depends on contractual reborrowing terms (delayed-draw term loans generally cannot be reborrowed once repaid)."
            rem_cap_m: float | None = None
        elif bal_status == "verified" and cum_drawn_m is not None:
            rem_cap_m = float(_round_half_up(max(Decimal("0"), Decimal(str(comm_m)) - Decimal(str(cum_drawn_m))), "0.001"))
            rem_cap_note = (
                "Fully drawn ($0 remaining commitment)."
                if rem_cap_m == 0.0
                else f"${rem_cap_m:,.1f}M conditionally available per credit agreement."
            )
        else:
            rem_cap_m = None
            rem_cap_note = "Undrawn capacity unconfirmed because drawn balance is undisclosed."

        # Flag dataset coverage inconsistency if facility appears in only one of bridges2026 / credit_deals
        if rec["fromCreditDeals"] and not rec["fromBridges"]:
            coverage_notes.append(
                f"{rec['ticker']} ({fid}) is tracked in credit_deals.json but not in dc_loans_comps.json bridges2026."
            )
        elif rec["fromBridges"] and not rec["fromCreditDeals"]:
            coverage_notes.append(
                f"{rec['ticker']} ({fid}) is tracked in dc_loans_comps.json bridges2026 but not in credit_deals.json."
            )

        fac_reviewed_through = min(rec["reviewedThrough"], cutoff) if rec["reviewedThrough"] else cutoff
        prospective_facilities.append(
            {
                "facilityId": fid,
                "dealId": rec["dealId"],
                "ticker": rec["ticker"],
                "cik": rec_cik or None,
                "issuer": rec["issuer"],
                "facilityName": rec["facilityName"],
                "instrumentType": rec["instrumentType"],
                "lifecycleStatus": state,
                "signingDate": rec["signingDate"],
                "openingFiledDate": open_filed_dt or None,
                "maturityDate": mat_dt,
                "maturityInTargetYear": mat_in_year,
                "reviewedThrough": fac_reviewed_through,
                "spreadLabel": rec["spreadLabel"],
                "commitmentAtSigningM": comm_m,
                "initialDrawM": float(rec["initialDrawM"]) if _is_finite_num(rec.get("initialDrawM")) else None,
                "initialDrawDate": rec["initialDrawDate"] or None,
                "cumulativeDrawnM": cum_drawn_m,
                "cumulativeRepaidM": cum_repaid_m,
                "peakDrawnM": peak_drawn_m,
                "currentPrincipalM": cur_principal_m,
                "balanceAsOfDate": bal_as_of or None,
                "balanceStatus": bal_status,
                "remainingCapacityM": rem_cap_m,
                "remainingCapacityNote": rem_cap_note,
                "scheduledInstallmentsInYearM": sched_in_year_m,
                "settledPriorInstallmentsM": settled_prior_m,
                "pastDueUnconfirmedInstallmentsM": past_due_unconf_m,
                "balloonAtMaturityInYearM": balloon_in_year_m,
                "principalDueInYearM": principal_due_in_year_m,
                "externalFundingShortfallM": None,
                "externalFundingShortfallNote": "Scheduled principal maturity does not by itself establish an external funding shortfall without cash/liquidity and takeout assumptions.",
                "formType": rec["formType"],
                "accessionNumber": rec["accessionNumber"],
                "sourceUrl": rec["sourceUrl"],
                "agreementUrl": rec["agreementUrl"] or None,
                "latestFilingDate": last_ev_filed or None,
                "latestAccessionNumber": last_ev_acc,
                "latestSourceUrl": last_ev_url,
                "drawEvents": dated_events,
                "supplementalEvidence": qualifying_sup_ev,
                "utilizationReviewNote": rec["utilizationReviewNote"] or None,
                "dateDiscrepancyNote": rec["dateDiscrepancyNote"] or None,
                "takeoutSource": rec["takeoutSource"] or None,
                "parentSupport": rec["parentSupport"] or None,
                "sources": [s["source"] for s in source_records_by_fid.get(fid, [])],
            }
        )

    prospective_facilities.sort(key=lambda x: (x["maturityDate"] or "9999", x["facilityId"]))

    # 4. Aggregate strictly separated totals (NEVER combine one draw with one full commitment!)
    tot_comm_dec = sum((Decimal(str(f["commitmentAtSigningM"])) for f in prospective_facilities), Decimal("0"))
    verified_facs = [f for f in prospective_facilities if f["balanceStatus"] == "verified"]
    unconfirmed_facs = [f for f in prospective_facilities if f["balanceStatus"] != "verified"]

    ver_sched_dec = sum((Decimal(str(f["scheduledInstallmentsInYearM"])) for f in prospective_facilities), Decimal("0"))
    ver_balloon_dec = sum(
        (Decimal(str(f["balloonAtMaturityInYearM"])) for f in verified_facs if f["balloonAtMaturityInYearM"] is not None),
        Decimal("0"),
    )
    # Include both verified full-balance facilities AND separately evidenced non-maturing installments
    ver_subtotal_dec = sum(
        (Decimal(str(f["principalDueInYearM"])) for f in prospective_facilities if f["principalDueInYearM"] is not None),
        Decimal("0"),
    )
    # Exact-dollar historical extinguishment summation (sum source dollars once, round at presentation!)
    hist_fees_dec = sum((Decimal(str(h["extinguishmentLossExactM"])) for h in historical_costs), Decimal("0"))
    all_hist_exact_usd = bool(historical_costs) and all(h.get("extinguishmentLossExactUsd") is not None for h in historical_costs)
    hist_fees_exact_usd: int | None = (
        sum(int(h["extinguishmentLossExactUsd"]) for h in historical_costs) if all_hist_exact_usd else None
    )
    hist_fees_exact_m = float(_round_half_up(hist_fees_dec, "0.001"))
    hist_fees_m = float(_round_half_up(hist_fees_dec, "0.1"))

    total_comm_m = float(_round_half_up(tot_comm_dec, "0.001"))
    ver_sched_m = float(_round_half_up(ver_sched_dec, "0.001"))
    ver_balloon_m = float(_round_half_up(ver_balloon_dec, "0.001"))
    ver_subtotal_m = float(_round_half_up(ver_subtotal_dec, "0.001"))

    if len(unconfirmed_facs) == 0 and len(unconfirmed_past_due_all) == 0 and len(prospective_facilities) > 0:
        combined_due_m: float | None = ver_subtotal_m
        combined_status = "verified"
    elif len(prospective_facilities) == 0 and len(unconfirmed_past_due_all) == 0:
        combined_due_m = 0.0
        combined_status = "verified"
    else:
        combined_due_m = None
        combined_status = "unverified"

    shared_reviewed_through = (
        min(f["reviewedThrough"] for f in prospective_facilities)
        if prospective_facilities
        else min(shared_dataset_reviewed_through, cutoff) if shared_dataset_reviewed_through else cutoff
    )

    evidence_href = build_refinancing_evidence_href(
        target_year=target_year,
        rule_id=rule_id,
        rule_version=rule_version,
        snapshot=snapshot,
        cutoff_date=cutoff,
    )

    limitations: list[str] = [
        f"Calendar-year {target_year} payment window ({year_start} through {year_end}) reviewed through {shared_reviewed_through} (knowledge cutoff {cutoff}, calculated {calc_at}); minimum facility inclusion threshold is ${min_facility_usd_m:,.0f}M.",
        "Facility size at signing, dated draws/principal outstanding, scheduled repayments, and external funding needs are reported separately; a maturity date alone establishes no drawn balance or funding shortfall.",
    ]
    if unconfirmed_facs:
        unconf_names = ", ".join(f"{f['ticker']} ({_fmt_usd_exact_or_b(f['commitmentAtSigningM'])} commitment)" for f in unconfirmed_facs)
        limitations.append(
            f"Combined {target_year} principal due remains unverified because utilization is unconfirmed for {len(unconfirmed_facs)} of {len(prospective_facilities)} tracked facilities: {unconf_names}. Never add a verified draw to an unconfirmed facility commitment."
        )
    if unconfirmed_past_due_all:
        limitations.append(
            f"{len(unconfirmed_past_due_all)} scheduled payment(s) fell on or before {cutoff} without documented settlement evidence; neither payment nor default is inferred from calendar date alone."
        )
    if historical_costs:
        hist_parts = ", ".join(f"{h['ticker']} (${h['extinguishmentLossExactM']:.3f}M)" for h in historical_costs)
        limitations.append(
            f"Historical 2026 bridge extinguishment costs (${hist_fees_m:.1f}M rounded from ${hist_fees_exact_m:.3f}M exact: {hist_parts}) are tracked strictly as historical fee context and excluded from prospective {target_year} principal and facility counts."
        )
    if unresolved_overlaps:
        limitations.append(
            f"{len(unresolved_overlaps)} planned refinancing(s) lack confirmed extinguishment of the replaced facility; overlap is explicitly flagged and neither facility is silently dropped."
        )

    return {
        "status": "ok",
        "publicationStatus": "valid",
        "alertActive": len(prospective_facilities) > 0,
        "ruleId": rule_id,
        "ruleVersion": rule_version,
        "exportSchemaVersion": REFINANCING_EXPOSURE_V1_RULE_META["exportSchemaVersion"],
        "measure": REFINANCING_EXPOSURE_V1_RULE_META["measure"],
        "selectionMode": REFINANCING_EXPOSURE_V1_RULE_META["selectionMode"],
        "targetYear": int(target_year),
        "windowStart": year_start,
        "windowEnd": year_end,
        "cutoffDate": cutoff,
        "reviewedThrough": shared_reviewed_through,
        "calculatedAt": calc_at,
        "snapshot": snapshot or cutoff,
        "minFacilityUsdM": float(min_facility_usd_m),
        "prospectiveFacilityCount": len(prospective_facilities),
        "bucketCardCount": len(prospective_facilities) + (1 if historical_costs else 0),
        "verifiedBalanceFacilityCount": len(verified_facs),
        "unconfirmedBalanceFacilityCount": len(unconfirmed_facs),
        "includedFacilityIds": [f["facilityId"] for f in prospective_facilities],
        "excludedFacilityIds": [e["facilityId"] for e in excluded_facilities],
        "historicalCostFacilityIds": [h["facilityId"] for h in historical_costs],
        "totalCommittedAtSigningUsdM": total_comm_m,
        "verifiedScheduledInstallmentsInYearUsdM": ver_sched_m,
        "verifiedBalloonInYearUsdM": ver_balloon_m,
        "verifiedPrincipalDueInYearSubtotalUsdM": ver_subtotal_m,
        "combinedPrincipalDueInYearUsdM": combined_due_m,
        "combinedPrincipalStatus": combined_status,
        "historicalExtinguishmentFeesUsdM": hist_fees_m,
        "historicalExtinguishmentFeesExactUsdM": hist_fees_exact_m,
        "historicalExtinguishmentFeesExactUsd": hist_fees_exact_usd,
        "facilities": prospective_facilities,
        "excludedFacilities": excluded_facilities,
        "historicalExtinguishmentRecords": historical_costs,
        "refinancingReplacements": refinancing_replacements,
        "unresolvedRefinancingOverlaps": unresolved_overlaps,
        "unconfirmedPastDueInstallments": unconfirmed_past_due_all,
        "coverageNotes": coverage_notes,
        "evidenceHref": evidence_href,
        "limitations": limitations,
        "limitationText": " ".join(limitations),
    }


def evaluate_refinancing_exposure_v1_safe(
    comps_doc: dict[str, Any],
    deals_doc: dict[str, Any],
    *,
    target_year: int = 2027,
    cutoff_date: str | None = None,
    calculated_at: str | None = None,
    min_facility_usd_m: float = 500.0,
    rule_version: str = "1.0.0",
) -> dict[str, Any]:
    """Evaluate ``refinancing_exposure_v1``, returning a structured ``held`` object on failure."""
    try:
        return evaluate_refinancing_exposure_v1(
            comps_doc,
            deals_doc,
            target_year=target_year,
            cutoff_date=cutoff_date,
            calculated_at=calculated_at,
            min_facility_usd_m=min_facility_usd_m,
            rule_version=rule_version,
        )
    except MethodologyHoldError as exc:
        return {
            "status": "held",
            "publicationStatus": "held",
            "alertActive": False,
            "ruleId": exc.rule_id,
            "ruleVersion": rule_version,
            "targetYear": int(target_year),
            "cutoffDate": str(cutoff_date or ""),
            "calculatedAt": str(calculated_at or ""),
            "snapshot": str((deals_doc.get("lastUpdated") if isinstance(deals_doc, dict) else "") or ""),
            "measure": REFINANCING_EXPOSURE_V1_RULE_META["measure"],
            "holdCode": exc.code,
            "holdReason": exc.reason,
        }


def render_refinancing_exposure_v1(result: dict[str, Any], surface: str, facility_id: str | None = None) -> str:
    """Render preapproved surface text directly from a ``refinancing_exposure_v1`` result."""
    if not isinstance(result, dict) or result.get("status") != "ok" or result.get("ruleId") != "refinancing_exposure_v1":
        raise ValueError("render_refinancing_exposure_v1 requires a valid ok refinancing_exposure_v1 result.")

    yr = result["targetYear"]
    n_fac = result["prospectiveFacilityCount"]
    n_ver = result["verifiedBalanceFacilityCount"]
    n_unconf = result["unconfirmedBalanceFacilityCount"]
    comm_str = _fmt_usd_exact_or_b(result["totalCommittedAtSigningUsdM"])
    ver_sub_str = _fmt_usd_exact_or_b(result["verifiedPrincipalDueInYearSubtotalUsdM"])
    comb_due = result["combinedPrincipalDueInYearUsdM"]
    hist_str = _fmt_usd_exact_or_b(result["historicalExtinguishmentFeesUsdM"])
    n_word = {0: "Zero", 1: "One", 2: "Two", 3: "Three", 4: "Four", 5: "Five"}.get(n_fac, str(n_fac))
    fac_noun = "facility" if n_fac == 1 else "facilities"

    if surface == "summary_headline":
        # Opening-disclosure canonical pattern when CORZ=$925M closing draw & NBIS unconfirmed
        facs = result.get("facilities") or []
        if (
            n_fac == 2
            and n_ver == 1
            and n_unconf == 1
            and any(f["ticker"] == "CORZ" and f["currentPrincipalM"] == 925.0 and f["balanceAsOfDate"] == f["signingDate"] for f in facs)
            and any(f["ticker"] == "NBIS" and f["balanceStatus"] == "unconfirmed" for f in facs)
        ):
            return (
                f"{n_word} tracked {fac_noun} with {yr} maturities totaled {comm_str} at signing. "
                "Core Scientific drew $925M at closing. Nebius utilization is unconfirmed in the cited disclosure. "
                "Combined principal due remains unverified."
            )
        if combined_due := (comb_due is not None and result["combinedPrincipalStatus"] == "verified"):
            return (
                f"{n_word} tracked {fac_noun} with {yr} maturities totaled {comm_str} at signing. "
                f"Combined {yr} verified principal due is {_fmt_usd_exact_or_b(comb_due)} across {n_ver} of {n_fac} {fac_noun} "
                f"(cutoff {result['cutoffDate']})."
            )
        ver_details = "; ".join(
            f"{f['issuer'].split(',')[0]} {_fmt_usd_exact_or_b(f['principalDueInYearM'])} verified as of {f['balanceAsOfDate']}"
            for f in facs
            if f["balanceStatus"] == "verified" and f["principalDueInYearM"] is not None
        )
        unconf_names = ", ".join(f["issuer"].split(" ")[0] for f in facs if f["balanceStatus"] != "verified")
        return (
            f"{n_word} tracked {fac_noun} with {yr} maturities totaled {comm_str} at signing. "
            f"Verified {yr} principal subtotal is {ver_sub_str} across {n_ver} of {n_fac} {fac_noun}"
            + (f" ({ver_details})" if ver_details else "")
            + f". {unconf_names} utilization is unconfirmed through {result['cutoffDate']}. "
            "Combined principal due remains unverified."
        )

    if surface == "kpi_value":
        return _fmt_usd_exact_or_b(comb_due) if comb_due is not None else f"{comm_str} committed"

    if surface == "kpi_label":
        if comb_due is not None:
            return f"{yr} Verified Principal Due ({n_fac} {fac_noun} · {comm_str} committed)"
        return f"{yr} Refi Facilities ({n_fac} {fac_noun} · {ver_sub_str} verified in {n_ver}/{n_fac} · total due unverified)"

    if surface == "kpi_detail":
        bits = (
            [f"{n_fac} prospective {fac_noun} · verified principal due", f"{comm_str} committed"]
            if comb_due is not None
            else [
                f"{n_fac} prospective {fac_noun} ({n_ver}/{n_fac} balances verified: {ver_sub_str})",
                "combined principal due unverified",
            ]
        )
        if result["historicalExtinguishmentFeesUsdM"] > 0:
            bits.append(f"excl. {hist_str} 2026 takeout drag")
        return " · ".join(bits)

    if surface == "brief_factual":
        return (
            f"{render_refinancing_exposure_v1(result, 'summary_headline')} "
            f"Excludes {hist_str} in historical 2026 bridge extinguishment costs "
            f"(rule {result['ruleId']}, cutoff {result['cutoffDate']}, snapshot {result['snapshot']})."
        )

    if surface in ("facility_headline", "facility_metric", "facility_detail"):
        fac = next((f for f in (result.get("facilities") or []) if f["facilityId"] == facility_id), None)
        if not fac:
            raise ValueError(f"Unknown facility_id '{facility_id}' in refinancing_exposure_v1.")
        f_comm = _fmt_usd_exact_or_b(fac["commitmentAtSigningM"])
        if fac["balanceStatus"] == "verified":
            f_bal = _fmt_usd_exact_or_b(fac["currentPrincipalM"])
            f_due = _fmt_usd_exact_or_b(fac["principalDueInYearM"])
            if surface == "facility_headline":
                return f"{fac['ticker']} {f_comm} committed bridge maturing {fac['maturityDate']} ({f_bal} verified drawn as of {fac['balanceAsOfDate']})"
            if surface == "facility_metric":
                return f"{f_comm} committed · {f_due} verified due in {yr} (as of {fac['balanceAsOfDate']}) · {fac['spreadLabel']}"
            ev_desc = ""
            if len(fac.get("drawEvents") or []) >= 2:
                ev_parts = ", ".join(
                    f"{_fmt_usd_exact_or_b(e['amountM'])} {e['kind']} on {e['date']}"
                    for e in fac["drawEvents"]
                )
                ev_desc = f" Dated ledger through {result['cutoffDate']}: {ev_parts}."
            return (
                f"{fac['facilityName']} (signed {fac['signingDate']}, matures {fac['maturityDate']}): "
                f"{f_comm} committed at signing; {f_bal} verified principal outstanding as of {fac['balanceAsOfDate']}.{ev_desc} "
                f"{fac['remainingCapacityNote']} Scheduled maturity establishes principal due, not an external funding shortfall."
            )
        else:
            if surface == "facility_headline":
                return f"{fac['ticker']} {f_comm} committed facility maturing {fac['maturityDate']} (utilization unconfirmed)"
            if surface == "facility_metric":
                return f"{f_comm} committed at signing · Drawn balance unconfirmed · Due {fac['maturityDate']} · {fac['spreadLabel']}"
            note = fac.get("utilizationReviewNote") or f"No SEC filing through {result['cutoffDate']} quantifies drawn principal."
            return (
                f"{fac['facilityName']} (signed {fac['signingDate']}, matures {fac['maturityDate']}): "
                f"{f_comm} facility commitment at signing. Utilization and principal outstanding remain unconfirmed ({note}). "
                "Do not assume $0 or full draw; excluded from verified principal subtotal."
            )

    if surface == "historical_headline":
        return f"{hist_str} in historical 2026 bridge extinguishment costs (excluded from {yr} prospective principal)"
    if surface == "historical_metric":
        return f"{hist_str} historical 2026 fee/extinguishment drag (0 {yr} principal)"
    if surface == "historical_detail":
        parts = ", ".join(
            f"{h['ticker']} (${float(h.get('extinguishmentLossExactM', h['extinguishmentLossM'])):.3f}M)"
            for h in (result.get("historicalExtinguishmentRecords") or [])
        )
        exact_tot = result.get("historicalExtinguishmentFeesExactUsdM")
        exact_note = f" (exact sum ${float(exact_tot):.3f}M rounded to {hist_str})" if exact_tot is not None else ""
        return (
            f"Historical 2026 cost context (strictly excluded from the {n_fac} prospective {yr} {fac_noun}, "
            f"{comm_str} committed at signing, and {ver_sub_str} verified principal subtotal across {n_ver} of {n_fac} {fac_noun}): "
            f"retired 364-day bridges recorded extinguishment losses across {parts}{exact_note}."
        )

    raise ValueError(f"Unknown refinancing_exposure_v1 surface '{surface}'.")

