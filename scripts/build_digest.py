"""Generate a Monday-morning Substack weekly roundup & Filing-to-Credit Cross-Reference Digest.

Outputs:
1. digests/YYYY-WNN.md — Human-ready weekly brief with:
   - Candidate Research & Substack Leads (top ranked cross-references)
   - Filing -> Credit Cross-Reference Radar (regulatory events/deadlines mapped to exposed SEC deals & issuers)
   - Recent SEC Credit Tape Filings & Comp-Table Refresh Triggers (post-period filings on tracked issuers)
   - Primary Filings & Agency Actions (Compute Derivatives + Power Markets)
   - In the News (secondary coverage) & Next 14 Days Catalysts
2. data/weekly_digest.json — Machine-readable JSON twin for Open Data, pandas, and automated alerts.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.build_stress_radar import build_stress_radar_payload
from scripts.methodology_rules import (
    render_bdc_population_v1,
    render_coupon_gap_v1,
    render_credit_support_v1,
)
from scripts.schema_loader import is_primary_domain, load_schema

DATA_DIR = ROOT_DIR / "data"
DIGESTS_DIR = ROOT_DIR / "digests"
SITE_URL = "https://dfriedman.github.io/compute-power-regwatch/"

REGIME_PATTERNS: list[tuple[str, str, re.Pattern[str]]] = [
    (
        "ERCOT",
        "Texas / ERCOT",
        re.compile(r"\b(ercot|puct|texas|sb\s*6|25\.194|25\.193|dickens|pecos|barber\s+lake|helios|black\s+pearl|stingray|batch\s+zero)\b", re.I),
    ),
    (
        "PJM_VA",
        "PJM / Virginia (Dominion)",
        re.compile(r"\b(dominion|va\s*scc|pur-2025-00058|gs-5|northern\s+virginia|virginia|pjm|bra|er27-520|er27-522|er27-531)\b", re.I),
    ),
    (
        "NYISO",
        "New York (NYISO)",
        re.compile(r"\b(nyiso|new\s+york\s+iso|er27-529)\b", re.I),
    ),
    (
        "PJM_OH",
        "PJM / Ohio (AEP)",
        re.compile(r"\b(aep\s+ohio|puco|schedule\s+dct|24-0508|26-1227|ohio)\b", re.I),
    ),
    (
        "MISO_LA",
        "MISO / Louisiana",
        re.compile(r"\b(miso|lpsc|louisiana|entergy|river\s+bend|delta\s+forge|boyce|ellendale|richland)\b", re.I),
    ),
    (
        "SPP",
        "SPP",
        re.compile(r"\b(spp|southwest\s+power\s+pool)\b", re.I),
    ),
    (
        "COMPUTE_DERIV",
        "Compute Derivatives (CFTC / Exchanges)",
        re.compile(r"\b(cftc|nymex|silicon\s+data|ice\b|nodal|compute\s+desk|gpu\s+rental|gpu\s+futures|compute\s+derivatives|40\.3|polymarket)\b", re.I),
    ),
    (
        "EXPORT_CTRL",
        "Semiconductor Export Controls (BIS)",
        re.compile(r"\b(bis\b|export\s+control|ic\s+designer|diffusion|semiconductor\s+technologies|entity\s+list)\b", re.I),
    ),
    (
        "EU_DE",
        "EU / Germany (EnEfG / Euro Notes)",
        re.compile(r"\b(enefg|germany|euro\s+notes|euribor|european\s+union|bnetza|esma|ireland|cru\b)\b", re.I),
    ),
    (
        "OR_PNW",
        "Oregon / Pacific NW (OPUC / BPA)",
        re.compile(r"\b(opuc|oregon|pge\s+schedule\s+96|hb\s*3546|bpa|bonneville)\b", re.I),
    ),
    (
        "WI",
        "Wisconsin (PSCW / We Energies)",
        re.compile(r"\b(pscw|wisconsin|we\s+energies|6630-te-113|vlc\s+tariff)\b", re.I),
    ),
]

REGIME_LABELS = {code: label for code, label, _ in REGIME_PATTERNS}

ISSUER_GRID_TO_REGIMES: dict[str, set[str]] = {
    "ERCOT": {"ERCOT"},
    "TX": {"ERCOT"},
    "PJM": {"PJM_VA", "PJM_OH"},
    "VA": {"PJM_VA"},
    "OH": {"PJM_OH"},
    "MISO": {"MISO_LA"},
    "LA": {"MISO_LA"},
    "SPP": {"SPP"},
    "EU": {"EU_DE"},
}


def _load_json_optional(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def _event_links_md(ev: dict[str, Any]) -> str:
    parts: list[str] = []
    surl = ev.get("sourceUrl") or ""
    sname = ev.get("sourceName") or "Primary source"
    if surl.startswith("https://"):
        parts.append(f"[{sname}]({surl})")
    if ev.get("id"):
        ev_url = f"{SITE_URL}#feed/{urllib.parse.quote(ev['id'], safe='')}"
        parts.append(f"[RegWatch entry]({ev_url})")
    if ev.get("docketId"):
        dk_url = f"{SITE_URL}#dockets/{urllib.parse.quote(ev['docketId'], safe='')}"
        parts.append(f"[Docket]({dk_url})")
    return " · ".join(parts)


def _extract_regime_tags(text: str) -> set[str]:
    tags: set[str] = set()
    for code, _label, rx in REGIME_PATTERNS:
        if rx.search(text):
            tags.add(code)
    return tags


def _deal_regime_tags(deal: dict[str, Any]) -> set[str]:
    parts = [
        str(deal.get("grid_region") or ""),
        " ".join(deal.get("site_locations") or []),
        str(deal.get("relatedDocketId") or ""),
        str(deal.get("stressJurisdiction") or ""),
        str(deal.get("collateralType") or ""),
        str(deal.get("collateralSummary") or ""),
        str(deal.get("summary") or ""),
    ]
    tags = _extract_regime_tags(" ".join(parts))
    if deal.get("collateralType") == "GPU Hardware" or deal.get("issuerCategory") == "Neocloud":
        tags.add("COMPUTE_DERIV")
        tags.add("EXPORT_CTRL")
    if str(deal.get("currency") or "").upper() == "EUR":
        tags.add("EU_DE")
    return tags


def _issuer_regime_tags(issuer_rec: dict[str, Any]) -> set[str]:
    tags: set[str] = set()
    for g in issuer_rec.get("gridRegions") or []:
        tags.update(ISSUER_GRID_TO_REGIMES.get(str(g).upper(), set()))
    return tags


def _fmt_usd_m(amount_m: float) -> str:
    if amount_m >= 1000:
        return f"${amount_m / 1000:.2f}B"
    return f"${amount_m:,.1f}M"


def build_cross_reference_analysis(
    primary_events: list[dict[str, Any]],
    upcoming_deadlines: list[dict[str, Any]],
    credit_deals: list[dict[str, Any]],
    comp_issuers: list[dict[str, Any]],
    since_iso: str,
    today_iso: str,
    horizon_iso: str,
) -> dict[str, Any]:
    """Deterministically cross-reference regulatory filings & deadlines against SEC credit deals and issuer comps."""
    deal_tags_by_id: dict[str, set[str]] = {
        str(d.get("id") or idx): _deal_regime_tags(d) for idx, d in enumerate(credit_deals)
    }
    issuer_tags_by_ticker: dict[str, set[str]] = {
        str(iss.get("ticker") or ""): _issuer_regime_tags(iss) for iss in comp_issuers if iss.get("ticker")
    }

    # 1. Regulatory filings & imminent catalysts -> exposed credit deals & comp issuers
    cross_refs: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    candidates: list[tuple[str, dict[str, Any]]] = [("event", ev) for ev in primary_events]
    for dl in upcoming_deadlines:
        if (dl.get("date") or "") <= horizon_iso:
            candidates.append(("deadline", dl))

    for kind, rec in candidates:
        # SEC filings are covered directly in the SEC Credit Tape & Comp-Table Radar
        if rec.get("agency") == "SEC":
            continue
        rec_dockets = set()
        if rec.get("docketId"):
            rec_dockets.add(str(rec["docketId"]))
        for sdid in rec.get("secondaryDocketIds") or []:
            if sdid:
                rec_dockets.add(str(sdid))

        text_blob = " ".join(
            [
                str(rec.get("agency") or ""),
                str(rec.get("jurisdiction") or ""),
                str(rec.get("docketId") or ""),
                str(rec.get("title") or ""),
                str(rec.get("summary") or ""),
                str(rec.get("whyItMatters") or ""),
                str(rec.get("notes") or ""),
            ]
        )
        rec_tags = _extract_regime_tags(text_blob)
        if rec.get("sector") == "compute" and not rec_tags:
            rec_tags.add("COMPUTE_DERIV")

        direct_deals: list[dict[str, Any]] = []
        regime_deals: list[dict[str, Any]] = []
        for idx, d in enumerate(credit_deals):
            did = str(d.get("id") or idx)
            rel_docket = str(d.get("relatedDocketId") or "")
            if rel_docket and rel_docket in rec_dockets:
                direct_deals.append(d)
            elif rec_tags and (rec_tags & deal_tags_by_id.get(did, set())):
                regime_deals.append(d)

        matched_deals = direct_deals + [d for d in regime_deals if d not in direct_deals]
        matched_comp_tickers = sorted(
            t for t, t_tags in issuer_tags_by_ticker.items() if rec_tags and (rec_tags & t_tags)
        )

        if not matched_deals and not matched_comp_tickers:
            continue

        dedup_key = f"{kind}:{rec.get('docketId') or rec.get('id')}"
        if dedup_key in seen_keys:
            continue
        seen_keys.add(dedup_key)

        exposed_usd_m = round(sum(float(d.get("amountUsdM") or 0) for d in matched_deals), 2)
        deal_tickers = sorted({str(d.get("ticker") or "") for d in matched_deals if d.get("ticker")})
        all_tickers = sorted(set(deal_tickers) | set(matched_comp_tickers))

        score = 0
        if direct_deals:
            score += 40
        if kind == "deadline":
            score += 30
        if rec.get("impact") == "high":
            score += 20
        if rec.get("crossMarket"):
            score += 15
        score += min(30, int(exposed_usd_m / 1000.0 * 2))

        date_str = rec.get("date") if kind == "deadline" else rec.get("publishedDate")
        regime_names = [REGIME_LABELS[t] for t in sorted(rec_tags) if t in REGIME_LABELS]

        cross_refs.append(
            {
                "kind": kind,
                "id": rec.get("id"),
                "docketId": rec.get("docketId"),
                "date": date_str,
                "agency": rec.get("agency"),
                "title": rec.get("title"),
                "sourceUrl": rec.get("sourceUrl"),
                "regimes": sorted(rec_tags),
                "regimeLabels": regime_names,
                "directDocketMatch": bool(direct_deals),
                "matchedDealCount": len(matched_deals),
                "exposedCreditUsdM": exposed_usd_m,
                "exposedTickers": all_tickers,
                "matchedDealIds": [d.get("id") for d in matched_deals[:8]],
                "compIssuersExposed": matched_comp_tickers,
                "score": score,
                "whyItMatters": rec.get("whyItMatters") or rec.get("notes") or rec.get("summary") or "",
            }
        )

    cross_refs.sort(key=lambda x: (x["score"], x["exposedCreditUsdM"], str(x.get("date") or "")), reverse=True)

    # 2. Recent SEC Credit Tape deals (within lookback_days)
    recent_deals = sorted(
        [d for d in credit_deals if (d.get("date") or "") >= since_iso],
        key=lambda d: (d.get("date") or "", float(d.get("amountUsdM") or 0)),
        reverse=True,
    )

    # 3. Comp-Table Refresh Triggers (filings published AFTER the 10-Q baseline incorporated into dc_loans_comps.json)
    comp_by_ticker = {str(iss.get("ticker")): iss for iss in comp_issuers if iss.get("ticker")}
    refresh_triggers: list[dict[str, Any]] = []
    for d in credit_deals:
        tk = str(d.get("ticker") or "")
        if tk not in comp_by_ticker:
            continue
        iss = comp_by_ticker[tk]
        baseline_filing_date = str(iss.get("filingDate") or iss.get("periodEnd") or "")
        period_end = str(iss.get("periodEnd") or "")
        deal_date = str(d.get("date") or "")
        if d.get("sourceUrl") and d.get("sourceUrl") == iss.get("sourceUrl"):
            continue
        if baseline_filing_date and deal_date > baseline_filing_date:
            refresh_triggers.append(
                {
                    "ticker": tk,
                    "issuer": iss.get("issuer"),
                    "compPeriodEnd": period_end,
                    "compBaselineFilingDate": baseline_filing_date,
                    "filingDate": deal_date,
                    "inLookbackWindow": deal_date >= since_iso,
                    "formType": d.get("formType") or "8-K",
                    "dealId": d.get("id"),
                    "instrumentType": d.get("instrumentType"),
                    "amountUsdM": float(d.get("amountUsdM") or 0),
                    "couponOrSpread": d.get("couponOrSpread"),
                    "summary": d.get("summary") or "",
                    "sourceUrl": d.get("sourceUrl"),
                }
            )
    refresh_triggers.sort(key=lambda x: (x["inLookbackWindow"], x["filingDate"], x["amountUsdM"]), reverse=True)

    # 4. Candidate Research / Substack Leads (top 5 ranked leads blending cross-refs & recent SEC deals)
    leads: list[dict[str, Any]] = []
    for cr in cross_refs[:3]:
        tag_str = ", ".join(cr["regimeLabels"][:2]) or cr["agency"]
        tick_str = ", ".join(cr["exposedTickers"][:6])
        if cr["matchedDealCount"] > 0:
            exposure_phrase = f"intersects {cr['matchedDealCount']} tracked SEC deal(s) ({_fmt_usd_m(cr['exposedCreditUsdM'])})"
        else:
            exposure_phrase = f"intersects {len(cr['compIssuersExposed'])} tracked public data-center issuer(s)"
        leads.append(
            {
                "type": "regulatory_credit_bridge",
                "priorityScore": cr["score"],
                "headline": f"[{cr['agency']}] {cr['title']}",
                "date": cr["date"],
                "angle": f"{tag_str} {cr['kind']} {exposure_phrase}" + (f" [{tick_str}]" if tick_str else "") + ".",
                "sourceUrl": cr.get("sourceUrl"),
                "docketId": cr.get("docketId"),
            }
        )
    for d in recent_deals[:2]:
        amt = float(d.get("amountUsdM") or 0)
        leads.append(
            {
                "type": "new_sec_financing",
                "priorityScore": 75 + min(20, int(amt / 500.0)),
                "headline": f"[{d.get('ticker')}] {_fmt_usd_m(amt)} {d.get('instrumentType')} ({d.get('couponOrSpread')})",
                "date": d.get("date"),
                "angle": f"New SEC {d.get('formType') or 'filing'} on {d.get('date')}: {d.get('summary') or d.get('collateralSummary') or ''}",
                "sourceUrl": d.get("sourceUrl"),
                "docketId": d.get("relatedDocketId"),
            }
        )
    leads.sort(key=lambda x: (x["priorityScore"], str(x.get("date") or "")), reverse=True)

    return {
        "asOf": today_iso,
        "candidateLeads": leads[:5],
        "regulatoryCreditCrossRefs": cross_refs[:8],
        "recentCreditDeals": [
            {
                "id": d.get("id"),
                "date": d.get("date"),
                "ticker": d.get("ticker"),
                "issuer": d.get("issuer"),
                "instrumentType": d.get("instrumentType"),
                "amountUsdM": float(d.get("amountUsdM") or 0),
                "couponOrSpread": d.get("couponOrSpread"),
                "gridRegion": d.get("grid_region"),
                "formType": d.get("formType"),
                "sourceUrl": d.get("sourceUrl"),
                "summary": d.get("summary") or "",
            }
            for d in recent_deals
        ],
        "compTableRefreshTriggers": refresh_triggers,
    }


def _effective_x_len(text: str) -> int:
    """Estimate X character count (URLs count as 23 chars via t.co)."""
    url_re = re.compile(r"https?://\S+")
    urls = url_re.findall(text)
    stripped = url_re.sub("", text)
    return len(stripped) + 23 * len(urls)


def _trim_x_post(text: str, limit: int = 275) -> str:
    if _effective_x_len(text) <= limit:
        return text
    # Preserve trailing URL if present
    url_re = re.compile(r"(\s+https?://\S+)$")
    m = url_re.search(text)
    suffix = m.group(1) if m else ""
    body = text[: m.start()] if m else text
    budget = limit - _effective_x_len(suffix) - 1
    if budget < 40:
        return text[:limit]
    trimmed = body[:budget].rsplit(" ", 1)[0].rstrip(" ,;:-") + "…"
    return f"{trimmed}{suffix}"


_ABBREV_END_RE = re.compile(
    r"(?:\b(?:No|Nos|Inc|Corp|Co|Ltd|LLC|Sec|Art|Fig|Dr|Mr|Ms|St|vs|v|U\.S|U\.K|Jan|Feb|Mar|Apr|Aug|Sep|Sept|Oct|Nov|Dec)|(?:^|\s)[A-Z])\.$",
    re.I,
)


def _plural(n: int, singular: str, plural: str | None = None) -> str:
    word = singular if n == 1 else (plural or f"{singular}s")
    return f"{n} {word}"


def _clean_headline(title: str, agency: str = "") -> str:
    """Clean raw FERC/agency filename artifacts (YYYY-MM-DD_ prefixes, double agency stutter)."""
    s = re.sub(r"\s+", " ", str(title or "")).strip()
    # Strip raw FERC eLibrary date-underscore prefix inside titles (e.g. '2026-12-18_Deficiency Response')
    s = re.sub(r"\b20\d{2}-\d{2}-\d{2}_+", "", s)
    # Remove redundant leading '<AGENCY> Filing ' or '<AGENCY>: ' when agency prefix is rendered separately
    if agency:
        s = re.sub(rf"^{re.escape(agency)}\s+Filing\s+", "", s, flags=re.I)
        s = re.sub(rf"^{re.escape(agency)}\s*:\s*", "", s, flags=re.I)
    s = re.sub(r"\s+to be effective\s+(\d{1,2}/\d{1,2}/\d{2,4})\.?$", r" (eff. \1)", s, flags=re.I)
    return s.rstrip(".")


_AI_FILLER_TAIL_RE = re.compile(
    r"(?:,?\s+while\s+(?:the\s+)?(?:full|broader|final|long-term|overall)\b[^.!?]*?(?:remains?\s+(?:under\s+review|pending|unresolved|unclear)|is\s+(?:still\s+)?(?:pending|under\s+review))"
    r"|,?\s+while\s+final\s+[^.!?]*?remains?\s+pending"
    r"|,\s+leaving\s+the\s+(?:long-term|broader|full)\s+impact[^.!?]*?unresolved"
    r"|;\s*(?:a\s+)?(?:final\s+)?(?:FERC\s+)?(?:order|rule\s+text|adoption|decision)[^.!?]*?remains?\s+pending)"
    r"\.?\s*$",
    re.I,
)


def _strip_ai_filler(text: str) -> str:
    """Remove repetitive automated hedging clauses ('while final approval remains pending', etc.)."""
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    if not s:
        return ""
    cleaned = _AI_FILLER_TAIL_RE.sub("", s).strip().rstrip(" ,;:-")
    if cleaned and cleaned[-1] not in ".!?":
        cleaned += "."
    return cleaned or s


def _short_sentence(text: str, max_len: int = 215) -> str:
    clean = _strip_ai_filler(text)
    if not clean:
        return ""
    # Find first true sentence boundary (ignoring abbreviations like 'Docket No.', 'U.S.', 'Inc.')
    for m in re.finditer(r"[.!?](?:\s|$)", clean):
        end = m.start() + 1
        if end < 45:
            continue
        candidate = clean[:end]
        if _ABBREV_END_RE.search(candidate):
            continue
        if len(candidate) <= max_len:
            return candidate
        break
    if len(clean) <= max_len:
        return clean
    return clean[: max_len - 1].rsplit(" ", 1)[0].rstrip(" ,;:-") + "…"


def build_substack_dispatch(
    iso_week: str,
    since_iso: str,
    today_iso: str,
    primary_power: list[dict[str, Any]],
    primary_compute: list[dict[str, Any]],
    xref: dict[str, Any],
    shown_deadlines: list[dict[str, Any]],
    secondary_events: list[dict[str, Any]] | None = None,
    refresh_queue: dict[str, Any] | None = None,
    stress_radar: dict[str, Any] | None = None,
) -> str:
    """Build a 5-block Monday Institutional Brief (ready for 20-30 min human editing in Dave's voice)."""
    top_xrefs = xref.get("regulatoryCreditCrossRefs") or []
    candidate_leads = xref.get("candidateLeads") or []
    lead_hint = (
        f"Auto-triage top hook: {candidate_leads[0]['headline']} ({candidate_leads[0].get('date') or today_iso}) — {candidate_leads[0]['angle']}"
        if candidate_leads
        else "What was the single development this week that actually moved credit spreads, utility collateral, or time-to-power?"
    )

    lines: list[str] = [
        f"# Compute & Power Monday Institutional Brief ({iso_week})",
        "",
        f"*Week of {since_iso} to {today_iso} · 4-minute desk brief across primary power tariffs, GPU compute markets & AI infrastructure credit.*",
        "",
        "---",
        "",
        "## 1. The Lead: What Mattered This Week",
        "",
        f"> **[150–200 words — Dave's take]:** {lead_hint}",
        "",
        "## 2. Filing (or Clause) of the Week",
        "",
        "> **[200–300 words + 1 mini-table — Dave's primary-document teardown]:** Pick one primary filing, Exhibit 10.1 covenant, tariff formula, or NAIC Schedule D line item and walk through the exact dollar/cash-call mechanism. Link directly to the interactive RegWatch tool below.",
        "",
        "---",
        "",
        "## 3. Credit & Stress Radar Delta",
        "",
    ]

    # 1-line Live Radar Baseline Strip (compact; avoids repeating 4 static bullets every Monday)
    sr_sum = (stress_radar or {}).get("summary") or {}
    sr_signals = (stress_radar or {}).get("signals") or []
    sr_elevated = [sig for sig in sr_signals if sig.get("severity") == "elevated"]
    if sr_signals:
        gap_min = sr_sum.get("holdcoSpvGapMinPts")
        gap_max = sr_sum.get("holdcoSpvGapMaxPts")
        gap_part = f" · HoldCo/SPV gap **{gap_min:.1f}–{gap_max:.1f} pts**" if gap_min is not None and gap_max is not None else ""
        refi_comm = sr_sum.get("refiWall2027CommittedAtSigningUsdM") or 0
        refi_ver = sr_sum.get("refiWall2027VerifiedPrincipalSubtotalUsdM")
        refi_comb = sr_sum.get("refiWall2027CombinedPrincipalDueUsdM")
        refi_txt = (
            f"2027 verified principal due **{_fmt_usd_m(refi_comb)}**"
            if refi_comb is not None
            else (
                f"2027 refi facilities **{_fmt_usd_m(refi_comm)} committed** "
                f"({_fmt_usd_m(refi_ver or 0)} verified drawn in {sr_sum.get('refiWall2027VerifiedFacilityCount', 0)}/{sr_sum.get('prospectiveRefiCount', 0)}; total due unverified)"
            )
        )
        lines.append(
            f"**Radar Baseline:** **{sr_sum.get('elevatedSignals', len(sr_elevated))} Elevated** · "
            f"**{sr_sum.get('watchSignals', 0)} Watch**{gap_part} · "
            f"Peak BDC dispersion **{sr_sum.get('maxBdcDispersionBps', 0)} bps** · "
            f"{refi_txt} · "
            f"Insurer NAIC 3+ **{_fmt_usd_m(sr_sum.get('insurerNaic3PlusBacvM') or 0)}** "
            f"([Open Live Stress Radar]({SITE_URL}#exposure?mode=stress))"
        )
        lines.append("")

    # Delta bullets: only what moved or entered the 14-day window this week
    cs_res = next(
        (
            r
            for r in ((stress_radar or {}).get("methodologyResults") or [])
            if isinstance(r, dict) and r.get("ruleId") == "credit_support_v1" and r.get("status") == "ok"
        ),
        None,
    )
    cs_deal_ids = set(cs_res.get("scopedDealIds") or []) if cs_res else set()
    recent_deals = xref.get("recentCreditDeals") or []
    delta_lines: list[str] = []
    if recent_deals:
        for d in recent_deals[:3]:
            surl = d.get("sourceUrl") or ""
            src_md = f" ([{d.get('formType') or 'SEC'}]({surl}))" if surl.startswith("https://") else ""
            if cs_res and d.get("id") in cs_deal_ids:
                cs_txt = render_credit_support_v1(cs_res, "short_label", deal_id=d["id"])
                delta_lines.append(
                    f"- **New SEC Financing — {d['ticker']} ({_fmt_usd_m(d['amountUsdM'])} {d['instrumentType']}, {d['couponOrSpread']}):** "
                    f"{cs_txt}{src_md}"
                )
            else:
                delta_lines.append(
                    f"- **New SEC Financing — {d['ticker']} ({_fmt_usd_m(d['amountUsdM'])} {d['instrumentType']}, {d['couponOrSpread']}):** "
                    f"{_short_sentence(d.get('summary') or '')}{src_md}"
                )
    else:
        delta_lines.append(
            f"- **Primary SEC Credit Tape:** No new AI-infrastructure financings filed in the past 7 days "
            f"([Credit Tape]({SITE_URL}#exposure?mode=credit) · [BDC Tape]({SITE_URL}#exposure?mode=bdc) · [Insurer Schedule D]({SITE_URL}#exposure?mode=insurers))."
        )

    for cr in top_xrefs[:3]:
        if not cr.get("matchedDealCount"):
            continue
        tickers_s = ", ".join(cr.get("exposedTickers") or [])
        surl = cr.get("sourceUrl") or ""
        src_md = f" ([source]({surl}))" if surl.startswith("https://") else ""
        delta_lines.append(
            f"- **Regulatory → Credit Hit ({cr['date']} · {cr['agency']}):** {cr['title']} — "
            f"intersects **{cr['matchedDealCount']} deal(s) / {_fmt_usd_m(cr['exposedCreditUsdM'])}**"
            + (f" (`{tickers_s}`)" if tickers_s else "")
            + src_md
        )

    if refresh_queue and (refresh_queue.get("pendingCount") or 0) > 0:
        delta_lines.append(
            f"- **Quarterly Roll-Forward Queue:** {refresh_queue['pendingCount']} new tracked BDC/issuer filing(s) queued in EDGAR for upcoming tape refresh."
        )

    lines.extend(delta_lines)
    lines.append("")

    # Highlight 1 top signal per distinct elevated category (max 4, prioritizing Contract Tail & catalysts)
    if sr_elevated:
        bucket_priority = ["contract_tail", "pricing_oid", "lc_collateral", "refi_wall", "insurer_naic", "bdc_dispersion"]
        picked: list[dict[str, Any]] = []
        seen_buckets: set[str] = set()
        for b_id in bucket_priority:
            match = next((s for s in sr_elevated if s.get("bucket") == b_id), None)
            if match and b_id not in seen_buckets:
                seen_buckets.add(b_id)
                picked.append(match)
            if len(picked) >= 4:
                break
        if picked:
            lines.extend(["### Neocloud Stress Watch (Key Active Flags)", ""])
            for sig in picked:
                surl = sig.get("sourceUrl") or ""
                src_md = f" ([source]({surl}))" if surl.startswith("https://") else ""
                mres = sig.get("methodologyResult")
                if isinstance(mres, dict) and mres.get("status") == "ok" and mres.get("ruleId") == "coupon_gap_v1":
                    factual = render_coupon_gap_v1(mres, "brief_factual")
                    lines.append(f"- **[{sig.get('bucketLabel') or sig.get('bucket')}]** {factual}{src_md}")
                elif isinstance(mres, dict) and mres.get("status") == "ok" and mres.get("ruleId") == "bdc_population_v1":
                    factual = render_bdc_population_v1(mres, "brief_factual")
                    lines.append(f"- **[{sig.get('bucketLabel') or sig.get('bucket')}]** {factual}{src_md}")
                else:
                    metric_s = f" — `{sig['metric']}`" if sig.get("metric") else ""
                    lines.append(f"- **[{sig.get('bucketLabel') or sig.get('bucket')}] {sig['headline']}**{metric_s}{src_md}")
            lines.append("")

    lines.extend(["---", "", "## 4. Primary Regulatory Tape (Power & Compute)", ""])

    lines.extend(["### Power Markets", ""])
    if primary_power:
        for ev in primary_power[:4]:
            reg = ev.get("region") or "US"
            reg_pfx = f"{reg} · " if reg != "US" else ""
            headline = _clean_headline(ev.get("title") or "", ev.get("agency") or "")
            lead = _short_sentence(ev.get("whyItMatters") or ev.get("summary") or "")
            ev_url = f"{SITE_URL}#feed/{urllib.parse.quote(ev['id'], safe='')}" if ev.get("id") else SITE_URL
            surl = ev.get("sourceUrl") or ""
            src_part = f" ([Primary PDF]({surl}) · [RegWatch]({ev_url}))" if surl.startswith("https://") else f" ([RegWatch]({ev_url}))"
            lines.append(f"- **[{reg_pfx}{ev['agency']}] {headline}** (`{ev['publishedDate']}`) — {lead}{src_part}")
        lines.append("")
    else:
        lines.extend(["*Quiet week on primary power-grid dockets; see upcoming binding catalysts below.*", ""])

    lines.extend(["### Compute Markets", ""])
    compute_bridge = [ev for ev in primary_power if ev.get("crossMarket")][:2]
    compute_shown = primary_compute[:3] + [ev for ev in compute_bridge if ev not in primary_compute][: max(0, 2 - len(primary_compute[:3]))]
    if compute_shown:
        for ev in compute_shown:
            headline = _clean_headline(ev.get("title") or "", ev.get("agency") or "")
            lead = _short_sentence(ev.get("whyItMatters") or ev.get("summary") or "")
            ev_url = f"{SITE_URL}#feed/{urllib.parse.quote(ev['id'], safe='')}" if ev.get("id") else SITE_URL
            surl = ev.get("sourceUrl") or ""
            bridge_lbl = " *(Power Bridge)*" if ev.get("sector") != "compute" else ""
            src_part = f" ([Primary PDF]({surl}) · [RegWatch]({ev_url}))" if surl.startswith("https://") else f" ([RegWatch]({ev_url}))"
            lines.append(f"- **[{ev['agency']}] {headline}**{bridge_lbl} (`{ev['publishedDate']}`) — {lead}{src_part}")
        lines.append("")
    else:
        lines.extend(["*No new primary compute derivatives or export-control filings in the past 7 days.*", ""])

    sec_list = list(secondary_events or [])
    if sec_list:
        lines.extend(["### Also Worth Noting (Trade Press)", ""])
        for ev in sec_list[:3]:
            headline = _clean_headline(ev.get("title") or "")
            lead = _short_sentence(ev.get("whyItMatters") or ev.get("summary") or "", max_len=165)
            surl = ev.get("sourceUrl") or ""
            ev_url = f"{SITE_URL}#feed/{urllib.parse.quote(ev['id'], safe='')}" if ev.get("id") else SITE_URL
            title_md = f"[{headline}]({surl})" if surl.startswith("https://") else headline
            lines.append(f"- **{title_md}** (`{ev['publishedDate']}`) — {lead} ([RegWatch]({ev_url}))")
        lines.append("")

    # Block 5: Next 14 Days table with Exposed Tape column
    xref_by_deadline_title = {
        (cr.get("date"), cr.get("agency"), cr.get("title")): cr
        for cr in top_xrefs
        if cr.get("kind") == "deadline"
    }
    lines.extend(["---", "", "## 5. Next 14 Days: Binding Catalysts & Exposed Credit", ""])
    if shown_deadlines:
        lines.append("| Date | Agency | Binding Milestone | Exposed Tape | Links |")
        lines.append("| --- | --- | --- | --- | --- |")
        for dl in shown_deadlines[:8]:
            cert = "~" if dl.get("dateCertainty") in ("target", "estimated") else ""
            dk_url = f"{SITE_URL}#dockets/{urllib.parse.quote(dl['docketId'], safe='')}" if dl.get("docketId") else f"{SITE_URL}#deadlines"
            surl = dl.get("sourceUrl") or dk_url
            title_clean = str(dl.get("title") or "").replace("|", "/")
            cr_match = xref_by_deadline_title.get((dl.get("date"), dl.get("agency"), dl.get("title")))
            if cr_match and cr_match.get("matchedDealCount"):
                tks = ", ".join((cr_match.get("exposedTickers") or [])[:5])
                exp_cell = f"`{tks}` ({_fmt_usd_m(cr_match['exposedCreditUsdM'])})" if tks else _fmt_usd_m(cr_match["exposedCreditUsdM"])
            else:
                exp_cell = "—"
            lines.append(
                f"| `{cert}{dl['date']}` | {dl['agency']} | {title_clean} | {exp_cell} | [Docket]({dk_url}) · [PDF]({surl}) |"
            )
        lines.append("")
    else:
        lines.extend(["*No upcoming dated catalysts in the next 14 days.*", ""])

    lines.extend(
        [
            "---",
            "",
            f"*Live datasets & downloads on [Compute & Power RegWatch]({SITE_URL}): "
            f"[Stress Radar]({SITE_URL}#exposure?mode=stress) · "
            f"[Credit Tape]({SITE_URL}#exposure?mode=credit) · "
            f"[Insurer Schedule D]({SITE_URL}#exposure?mode=insurers) · "
            f"[Open Data CSVs]({SITE_URL}#research?sub=data) · "
            f"[Source Directory]({SITE_URL}#about/directory) · "
            f"[Calendar (.ics)]({SITE_URL}feeds/deadlines.ics).*",
        ]
    )
    return "\n".join(lines) + "\n"


def build_social_pack(
    iso_week: str,
    primary_power: list[dict[str, Any]],
    primary_compute: list[dict[str, Any]],
    xref: dict[str, Any],
    shown_deadlines: list[dict[str, Any]],
) -> str:
    """Build ready-to-post X thread (every post <= 275 effective chars) + LinkedIn summary."""
    posts: list[str] = []

    p1 = (
        f"Compute & Power RegWatch ({iso_week}): what moved across power tariffs, GPU compute markets & AI credit this week "
        f"({_plural(len(primary_power), 'power filing')}, {_plural(len(primary_compute), 'compute filing')}, "
        f"{_plural(len(shown_deadlines), 'upcoming catalyst')}) 🧵 {SITE_URL}"
    )
    posts.append(_trim_x_post(p1))

    if primary_power:
        top_p = primary_power[0]
        p_head = _clean_headline(top_p.get("title") or "", top_p.get("agency") or "")
        p_url = f"{SITE_URL}#feed/{urllib.parse.quote(top_p['id'], safe='')}" if top_p.get("id") else SITE_URL
        posts.append(_trim_x_post(f"1/ Power Markets: [{top_p['agency']}] {p_head} — {_short_sentence(top_p.get('whyItMatters') or '', 130)} {p_url}"))

    if primary_compute:
        top_c = primary_compute[0]
        c_head = _clean_headline(top_c.get("title") or "", top_c.get("agency") or "")
        c_url = f"{SITE_URL}#feed/{urllib.parse.quote(top_c['id'], safe='')}" if top_c.get("id") else f"{SITE_URL}#feed?market=compute"
        posts.append(_trim_x_post(f"2/ Compute Markets: [{top_c['agency']}] {c_head} — {_short_sentence(top_c.get('whyItMatters') or '', 125)} {c_url}"))
    else:
        posts.append(_trim_x_post(f"2/ Compute Markets: Compare CFTC/FCA/ESMA/ASIC compute venues & run GPU futures hedge sensitivity live: {SITE_URL}#matrix?sub=venues"))

    top_xrefs = xref.get("regulatoryCreditCrossRefs") or []
    if top_xrefs:
        cr = top_xrefs[0]
        tks = ", ".join((cr.get("exposedTickers") or [])[:4])
        posts.append(
            _trim_x_post(
                f"3/ Credit Radar: [{cr['agency']}] {cr['title']} intersects {cr['matchedDealCount']} tracked SEC deals "
                f"({_fmt_usd_m(cr['exposedCreditUsdM'])}{', ' + tks if tks else ''}). {SITE_URL}#exposure?mode=credit"
            )
        )

    if shown_deadlines:
        next_dls = "; ".join(f"{d['date']} {d['agency']}" for d in shown_deadlines[:3])
        posts.append(_trim_x_post(f"4/ Next hard catalysts on the calendar: {next_dls}. Full calendar & .ics feed: {SITE_URL}#deadlines"))

    lines: list[str] = [
        f"# Social Distribution Pack ({iso_week})",
        "",
        "## X Thread (Every Post Mechanically Checked ≤ 275 Effective Chars)",
        "",
    ]
    for idx, post in enumerate(posts, 1):
        lines.append(f"### Post {idx} ({_effective_x_len(post)} chars)")
        lines.append("")
        lines.append(post)
        lines.append("")

    # LinkedIn compact summary
    li_bullets = []
    if primary_power:
        li_bullets.append(f"• Power Markets: [{primary_power[0]['agency']}] {_clean_headline(primary_power[0].get('title') or '', primary_power[0].get('agency') or '')}")
    if primary_compute:
        li_bullets.append(f"• Compute Markets: [{primary_compute[0]['agency']}] {_clean_headline(primary_compute[0].get('title') or '', primary_compute[0].get('agency') or '')}")
    if shown_deadlines:
        li_bullets.append(f"• Next Catalyst: {shown_deadlines[0]['date']} — [{shown_deadlines[0]['agency']}] {shown_deadlines[0]['title']}")
    lines.extend(
        [
            "---",
            "",
            "## LinkedIn Post Draft",
            "",
            f"Weekly Compute & Power RegWatch Dispatch ({iso_week}) — tracking primary utility tariffs, GPU compute derivatives, and AI infrastructure credit filings:",
            "",
            *li_bullets,
            "",
            f"Explore the live Power & Compute hubs, 127-CUSIP Insurer Schedule D tape, and primary source dockets (free & open data): {SITE_URL}",
            "",
        ]
    )
    return "\n".join(lines)


def build_weekly_digest(
    data_dir: Path = DATA_DIR,
    out_dir: Path = DIGESTS_DIR,
    reference_date: datetime | None = None,
    lookback_days: int = 7,
    horizon_days: int = 14,
    json_out: Path | None = None,
) -> Path:
    now = reference_date or datetime.now(timezone.utc)
    iso_year, iso_week, _ = now.isocalendar()
    today_iso = now.strftime("%Y-%m-%d")
    since_iso = (now - timedelta(days=lookback_days)).strftime("%Y-%m-%d")
    horizon_iso = (now + timedelta(days=horizon_days)).strftime("%Y-%m-%d")

    schema = load_schema(data_dir / "schema.json")
    events = _load_json_optional(data_dir / "events.json", {}).get("events", [])
    deadlines = _load_json_optional(data_dir / "deadlines.json", {}).get("deadlines", [])
    changelog = _load_json_optional(data_dir / "changelog.json", {}).get("entries", [])
    credit_deals = _load_json_optional(data_dir / "credit_deals.json", {}).get("deals", [])
    comp_issuers = _load_json_optional(data_dir / "dc_loans_comps.json", {}).get("issuers", [])
    refresh_queue = _load_json_optional(data_dir / "refresh_queue.json", None)

    recent_active = sorted(
        [
            ev
            for ev in events
            if ev.get("status", "active") != "retracted"
            and ev.get("reviewStatus") != "rejected"
            and (ev.get("publishedDate") or "") >= since_iso
        ],
        key=lambda e: (e.get("publishedDate", ""), e.get("relevanceScore", 0)),
        reverse=True,
    )

    primary_events = [ev for ev in recent_active if is_primary_domain(ev.get("sourceUrl", ""), schema)]
    secondary_events = [ev for ev in recent_active if not is_primary_domain(ev.get("sourceUrl", ""), schema)]

    primary_compute = [ev for ev in primary_events if ev.get("sector") == "compute"]
    primary_power = [ev for ev in primary_events if ev.get("sector") != "compute"]

    all_upcoming = sorted(
        [
            d
            for d in deadlines
            if d.get("status") in ("upcoming", "extended")
            and d.get("reviewStatus") != "rejected"
            and (d.get("date") or "") >= today_iso
        ],
        key=lambda d: d.get("date", ""),
    )
    near_deadlines = [d for d in all_upcoming if (d.get("date") or "") <= horizon_iso]
    shown_deadlines = near_deadlines if near_deadlines else all_upcoming[:4]
    deadlines_heading = (
        f"## Next {horizon_days} Days — Catalysts & Deadlines"
        if near_deadlines
        else "## Next Catalysts & Deadlines to Watch"
    )

    recent_corrections = [
        c
        for c in changelog
        if c.get("changeType") in ("corrected", "retracted")
        and (c.get("date") or "") >= since_iso
        and c.get("recordId") != "regwatch-relaunch"
    ]

    xref = build_cross_reference_analysis(
        primary_events=primary_events,
        upcoming_deadlines=all_upcoming,
        credit_deals=credit_deals,
        comp_issuers=comp_issuers,
        since_iso=since_iso,
        today_iso=today_iso,
        horizon_iso=horizon_iso,
    )

    stress_radar = build_stress_radar_payload(
        data_dir=data_dir,
        reference_date=now,
    )

    lines: list[str] = [
        f"# Compute & Power RegWatch — Weekly Roundup & Credit Radar ({iso_year}-W{iso_week:02d})",
        "",
        f"*Covering {since_iso} to {today_iso} · Automated Filing-to-Credit Cross-Reference + Substack Roundup Draft.*",
        "",
        "> **[Add your 2–3 sentence take here:** What was the one development this week that actually moved the needle for compute pricing, credit, or grid access?]",
        "",
        "---",
        "",
    ]

    # Section A: Candidate Signals & Research Leads
    lines.extend(["## Candidate Signals & Research Leads (Top Triage)", ""])
    if xref["candidateLeads"]:
        for idx, lead in enumerate(xref["candidateLeads"], 1):
            surl = lead.get("sourceUrl") or ""
            src_md = f" ([primary filing]({surl}))" if surl.startswith("https://") else ""
            lines.append(f"{idx}. **{lead['headline']}** ({lead.get('date') or today_iso}) — {lead['angle']}{src_md}")
        lines.append("")
    else:
        lines.extend(["*No cross-market filing-to-credit triggers detected in the current 7-day window.*", ""])

    # Section B: Filing -> Credit Cross-Reference Radar
    if xref["regulatoryCreditCrossRefs"]:
        lines.extend(["## Filing → Credit Cross-Reference Radar", ""])
        for cr in xref["regulatoryCreditCrossRefs"][:6]:
            kind_lbl = "Upcoming Catalyst" if cr["kind"] == "deadline" else "Primary Filing"
            reg_str = ", ".join(cr["regimeLabels"]) or cr["agency"]
            tickers_str = ", ".join(cr["exposedTickers"])
            surl = cr.get("sourceUrl") or ""
            src_part = f" · [source]({surl})" if surl.startswith("https://") else ""
            deal_part = (
                f"{cr['matchedDealCount']} tracked SEC deal(s) totaling **{_fmt_usd_m(cr['exposedCreditUsdM'])}**"
                if cr["matchedDealCount"]
                else "0 direct tape deals"
            )
            lines.append(f"- **[{kind_lbl} · {cr['date']}] [{cr['agency']}] {cr['title']}**")
            lines.append(f"  Market: {reg_str} · Exposure: {deal_part} · Tickers: `{tickers_str or '—'}`{src_part}")
            if cr.get("whyItMatters"):
                lines.append(f"  {cr['whyItMatters']}")
            lines.append("")

    # Section C: SEC Credit Tape & Comp-Table Drift Radar
    if xref["recentCreditDeals"] or xref["compTableRefreshTriggers"]:
        lines.extend(["## SEC Credit Tape & Issuer Comp-Table Radar", ""])
        if xref["recentCreditDeals"]:
            lines.append(f"### New SEC Filings in Credit Tape (Last {lookback_days} Days)")
            lines.append("")
            for d in xref["recentCreditDeals"]:
                surl = d.get("sourceUrl") or ""
                src_md = f" ([{d.get('formType') or 'SEC'}]({surl}))" if surl.startswith("https://") else ""
                lines.append(
                    f"- **{d['date']} · {d['ticker']} — {_fmt_usd_m(d['amountUsdM'])} {d['instrumentType']}** "
                    f"({d['couponOrSpread']}){src_md}"
                )
                if d.get("summary"):
                    lines.append(f"  {d['summary']}")
            lines.append("")
        if xref["compTableRefreshTriggers"]:
            lines.append("### Post-Period Filings on 9-Issuer Comp Table (Refresh Check)")
            lines.append("")
            for trig in xref["compTableRefreshTriggers"][:8]:
                tag = "NEW THIS WEEK · " if trig["inLookbackWindow"] else ""
                surl = trig.get("sourceUrl") or ""
                src_md = f" ([{trig['formType']}]({surl}))" if surl.startswith("https://") else ""
                lines.append(
                    f"- **{tag}{trig['ticker']} ({trig['filingDate']} > comp period {trig['compPeriodEnd']})**: "
                    f"{_fmt_usd_m(trig['amountUsdM'])} {trig['instrumentType']} ({trig['couponOrSpread']}){src_md}"
                )
            lines.append("")

    # Section C2: Automated Neocloud Stress Watch
    sr_signals = stress_radar.get("signals") or []
    sr_summary = stress_radar.get("summary") or {}
    if sr_signals:
        lines.extend(
            [
                "## Neocloud Stress Watch",
                "",
                f"*{sr_summary.get('elevatedSignals', 0)} elevated and {sr_summary.get('watchSignals', 0)} watch signals "
                f"computed deterministically across audited tapes — peak BDC dispersion **{sr_summary.get('maxBdcDispersionBps', 0)} bps**, "
                f"2027 refi facilities **{_fmt_usd_m(sr_summary.get('refiWall2027CommittedAtSigningUsdM') or 0)} committed** "
                + (
                    f"(verified principal due **{_fmt_usd_m(sr_summary['refiWall2027CombinedPrincipalDueUsdM'])}**), "
                    if sr_summary.get("refiWall2027CombinedPrincipalDueUsdM") is not None
                    else f"({_fmt_usd_m(sr_summary.get('refiWall2027VerifiedPrincipalSubtotalUsdM') or 0)} verified drawn; combined principal due unverified), "
                )
                + f"insurer sub-IG (NAIC 3+) **{_fmt_usd_m(sr_summary.get('insurerNaic3PlusBacvM') or 0)}** "
                f"([Live Stress Radar]({SITE_URL}#exposure?mode=stress)).*",
                "",
                "| Severity | Category | Issuer / Ticker | Signal | Key Metric | Source |",
                "| --- | --- | --- | --- | --- | --- |",
            ]
        )
        ordered_sr = sorted(sr_signals, key=lambda x: 0 if x.get("severity") == "elevated" else 1)
        for sig in ordered_sr[:12]:
            sev_lbl = "Elevated" if sig.get("severity") == "elevated" else "Watch"
            surl = sig.get("sourceUrl") or ""
            slbl = sig.get("sourceLabel") or "Source"
            src_cell = f"[{slbl}]({surl})" if surl.startswith("https://") else slbl
            headline_clean = str(sig.get("headline") or "").replace("|", "/")
            metric_clean = str(sig.get("metric") or "—").replace("|", "/")
            issuer_clean = str(sig.get("ticker") or sig.get("issuer") or "—").replace("|", "/")
            lines.append(
                f"| **{sev_lbl}** | {sig.get('bucketLabel') or sig.get('bucket')} | `{issuer_clean}` | "
                f"{headline_clean} | {metric_clean} | {src_cell} |"
            )
        lines.append("")

    lines.extend(["---", "", "## Primary Filings & Agency Actions", ""])

    if not primary_events:
        lines.extend(["*No new primary regulator or exchange filings in the past 7 days.*", ""])
    else:
        for subheading, group in (
            ("### Compute Derivatives & Export Controls (CFTC, FCA, ESMA, ASIC, BIS & Exchanges)", primary_compute),
            ("### Power Markets & Large-Load Rules (US, UK, Canada, EU/Nordics, Australia & APAC)", primary_power),
        ):
            if not group:
                continue
            lines.extend([subheading, ""])
            for ev in group:
                lead = ev.get("whyItMatters") or ev.get("summary") or ""
                links_md = _event_links_md(ev)
                bridge_tag = " · *Cross-Market Bridge*" if ev.get("crossMarket") else ""
                reg = ev.get("region") or "US"
                reg_prefix = f"{reg} · " if reg != "US" else ""
                lines.append(f"- **[{reg_prefix}{ev['agency']}] {ev['title']}** ({ev['publishedDate']}{bridge_tag})")
                if lead:
                    lines.append(f"  {lead}")
                if links_md:
                    lines.append(f"  {links_md}")
                lines.append("")

    if secondary_events:
        lines.extend(["## In the News", ""])
        for ev in secondary_events:
            lead = ev.get("whyItMatters") or ev.get("summary") or ""
            surl = ev.get("sourceUrl") or ""
            title_md = f"[{ev['title']}]({surl})" if surl.startswith("https://") else ev["title"]
            lines.append(f"- **{title_md}** ({ev['publishedDate']}) — {lead}")
        lines.append("")

    lines.extend([deadlines_heading, ""])
    if shown_deadlines:
        for dl in shown_deadlines:
            cert = dl.get("dateCertainty", "hard")
            prefix = "~" if cert in ("target", "estimated") else ""
            surl = dl.get("sourceUrl") or ""
            src_part = f" ([source]({surl}))" if surl.startswith("https://") else ""
            note = f" — {dl['notes']}" if dl.get("notes") else ""
            lines.append(f"- **{prefix}{dl['date']} — [{dl['agency']}] {dl['title']}**{note}{src_part}")
    else:
        lines.append("*No upcoming deadlines currently tracked.*")
    lines.append("")

    if recent_corrections:
        lines.extend(["## Corrections", ""])
        for corr in recent_corrections:
            lines.append(f"- `{corr['date']}`: {corr['description']}")
        lines.append("")

    lines.extend(
        [
            "---",
            "",
            f"*Explore live issuer comps, the SEC credit tape, and primary dockets at [Compute & Power RegWatch]({SITE_URL}) ([Issuer Comps]({SITE_URL}#exposure?mode=comps) · [Calendar .ics]({SITE_URL}feeds/deadlines.ics)). Missing a filing or docket? [Send a tip](mailto:dave@davefriedman.co?subject=RegWatch%20Tip).*",
        ]
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{iso_year}-W{iso_week:02d}.md"
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    # Internal reader-ready Substack Monday Brief + X/LinkedIn social pack
    substack_path = out_dir / f"{iso_year}-W{iso_week:02d}-substack.md"
    substack_md = build_substack_dispatch(
        iso_week=f"{iso_year}-W{iso_week:02d}",
        since_iso=since_iso,
        today_iso=today_iso,
        primary_power=primary_power,
        primary_compute=primary_compute,
        xref=xref,
        shown_deadlines=shown_deadlines,
        secondary_events=secondary_events,
        refresh_queue=refresh_queue,
        stress_radar=stress_radar,
    )
    substack_path.write_text(substack_md, encoding="utf-8")

    social_path = out_dir / f"{iso_year}-W{iso_week:02d}-social.md"
    social_md = build_social_pack(
        iso_week=f"{iso_year}-W{iso_week:02d}",
        primary_power=primary_power,
        primary_compute=primary_compute,
        xref=xref,
        shown_deadlines=shown_deadlines,
    )
    social_path.write_text(social_md, encoding="utf-8")

    # Write machine-readable JSON twin for Open Data, pandas & automated workflows
    target_json = json_out if json_out is not None else (data_dir / "weekly_digest.json")
    digest_payload = {
        "generatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "isoWeek": f"{iso_year}-W{iso_week:02d}",
        "windowStart": since_iso,
        "windowEnd": today_iso,
        "horizonEnd": horizon_iso,
        "markdownPath": f"digests/{iso_year}-W{iso_week:02d}.md",
        "substackDraftPath": f"digests/{iso_year}-W{iso_week:02d}-substack.md",
        "socialDraftPath": f"digests/{iso_year}-W{iso_week:02d}-social.md",
        "summaryCounts": {
            "primaryEvents": len(primary_events),
            "secondaryEvents": len(secondary_events),
            "upcomingDeadlinesWithinHorizon": len(near_deadlines),
            "recentCreditDeals": len(xref["recentCreditDeals"]),
            "regulatoryCreditCrossRefs": len(xref["regulatoryCreditCrossRefs"]),
            "compTableRefreshTriggers": len(xref["compTableRefreshTriggers"]),
            "stressRadarElevated": int(sr_summary.get("elevatedSignals", 0)),
            "stressRadarTotal": int(sr_summary.get("totalSignals", 0)),
        },
        "stressWatch": {
            "summary": sr_summary,
            "elevatedSignals": [sig for sig in sr_signals if sig.get("severity") == "elevated"][:10],
            "creditSupportSummary": (
                render_credit_support_v1(
                    next(
                        (
                            r
                            for r in (stress_radar.get("methodologyResults") or [])
                            if isinstance(r, dict) and r.get("ruleId") == "credit_support_v1" and r.get("status") == "ok"
                        ),
                        {},
                    ),
                    "brief_factual",
                )
                if any(
                    isinstance(r, dict) and r.get("ruleId") == "credit_support_v1" and r.get("status") == "ok"
                    for r in (stress_radar.get("methodologyResults") or [])
                )
                else None
            ),
        },
        "candidateLeads": xref["candidateLeads"],
        "regulatoryCreditCrossRefs": xref["regulatoryCreditCrossRefs"],
        "recentCreditDeals": xref["recentCreditDeals"],
        "compTableRefreshTriggers": xref["compTableRefreshTriggers"],
        "upcomingDeadlines": [
            {
                "id": dl.get("id"),
                "date": dl.get("date"),
                "dateCertainty": dl.get("dateCertainty", "hard"),
                "agency": dl.get("agency"),
                "title": dl.get("title"),
                "docketId": dl.get("docketId"),
                "sourceUrl": dl.get("sourceUrl"),
            }
            for dl in shown_deadlines
        ],
    }
    target_json.parent.mkdir(parents=True, exist_ok=True)
    target_json.write_text(json.dumps(digest_payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    return out_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Build weekly Filing-to-Credit Cross-Reference & Substack roundup.")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--out-dir", type=Path, default=DIGESTS_DIR)
    parser.add_argument("--json-out", type=Path, default=None)
    parser.add_argument("--lookback-days", type=int, default=7)
    parser.add_argument("--horizon-days", type=int, default=14)
    args = parser.parse_args()
    out = build_weekly_digest(
        data_dir=args.data_dir,
        out_dir=args.out_dir,
        lookback_days=args.lookback_days,
        horizon_days=args.horizon_days,
        json_out=args.json_out,
    )
    print(f"Wrote weekly digest draft: {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
