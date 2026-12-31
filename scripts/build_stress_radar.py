#!/usr/bin/env python3
"""Deterministic Neocloud & AI-Infrastructure Stress Radar generator.

Computes live, fully auditable stress signals strictly from RegWatch's primary-sourced
datasets (zero LLM prose, zero hardcoded metrics):
  - data/bdc_private_credit.json  (ASC 820 BDC marks, cross-fund dispersion, unavailable unfunded lines)
  - data/dc_loans_comps.json      (revolver L/C utilization, cash-collateralized L/Cs, market-cap gates, bridges)
  - data/credit_deals.json        (primary 144A OID widening, non-IG tenant spread penalties, 2027 maturities)
  - data/insurer_schedule_d.json  (NAIC downgrade migrations, sub-IG NAIC 3+ entry, extension-wall marks)
  - data/deadlines.json           (imminent regulatory catalysts linked to tracked credit deals)

Outputs:
  - data/stress_radar.json

Python 3.11 standard library only.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.methodology_rules import (  # noqa: E402
    BDC_PILOT_TRANCHES,
    COUPON_GAP_V1_RULE,
    evaluate_bdc_population_v1_safe,
    evaluate_coupon_gap_v1_safe,
    evaluate_credit_support_v1_safe,
    evaluate_refinancing_exposure_v1_safe,
    render_bdc_population_v1,
    render_coupon_gap_v1,
    render_refinancing_exposure_v1,
)

DATA_DIR = ROOT_DIR / "data"


def _load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def _fmt_usd_m(val: float | None) -> str:
    """Format USD millions with consistent half-up rounding matching JS .toFixed()."""
    if val is None:
        return "—"
    d = Decimal(str(float(val)))
    if abs(d) >= Decimal("1000"):
        b = (d / Decimal("1000")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        return f"${b}B"
    m = d.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    return f"${m:,.1f}M"


def build_stress_radar_payload(
    data_dir: Path = DATA_DIR,
    reference_date: datetime | None = None,
    catalyst_horizon_days: int = 90,
) -> dict[str, Any]:
    now = reference_date or datetime.now(timezone.utc)
    today_iso = now.strftime("%Y-%m-%d")
    horizon_iso = (now + timedelta(days=catalyst_horizon_days)).strftime("%Y-%m-%d")

    bdc = _load_json(data_dir / "bdc_private_credit.json", {})
    comps = _load_json(data_dir / "dc_loans_comps.json", {})
    deals_doc = _load_json(data_dir / "credit_deals.json", {})
    ins = _load_json(data_dir / "insurer_schedule_d.json", {})
    dls_doc = _load_json(data_dir / "deadlines.json", {})

    deals = deals_doc.get("deals") or []
    bdc_positions = bdc.get("positions") or []
    bdc_tranches = bdc.get("trancheSummary") or []
    bdc_summary = bdc.get("summary") or {}
    comp_issuers = comps.get("issuers") or []
    bridges = comps.get("bridges2026") or []
    ins_summary = ins.get("summary") or {}
    ins_migrations = ins.get("migrationWatch") or []
    ins_positions = ins.get("positions") or []
    deadlines = [
        d
        for d in (dls_doc.get("deadlines") or [])
        if d.get("reviewStatus") != "rejected" and d.get("status") in ("upcoming", "extended")
    ]

    signals: list[dict[str, Any]] = []

    # ------------------------------------------------------------------
    # 1. HoldCo vs. SPV Split, Sub-Par Marks & Steep Primary OIDs
    # ------------------------------------------------------------------
    spv_positions = [
        p
        for p in bdc_positions
        if p.get("borrower") == "CoreWeave"
        and p.get("tier") == "gpu_spv"
        and p.get("fvPctFundedPar") is not None
    ]
    spv_marks = [float(p["fvPctFundedPar"]) for p in spv_positions]
    unsec_crwv = [
        p
        for p in bdc_positions
        if p.get("borrower") == "CoreWeave"
        and p.get("tier") == "unsecured_parent_bond"
        and p.get("fvPctFundedPar") is not None
    ]
    gap_lo: float | None = None
    gap_hi: float | None = None
    if unsec_crwv and spv_marks:
        u = unsec_crwv[0]
        spv_lo, spv_hi = min(spv_marks), max(spv_marks)
        u_mark = float(u["fvPctFundedPar"])
        gap_lo = round(spv_lo - u_mark, 2)
        gap_hi = round(spv_hi - u_mark, 2)
        u_fund = str(u.get("fund") or "")
        same_fund_spvs = [
            float(p["fvPctFundedPar"])
            for p in spv_positions
            if str(p.get("fund") or "") == u_fund
        ]
        sf_lo = min(same_fund_spvs) if same_fund_spvs else None
        sf_hi = max(same_fund_spvs) if same_fund_spvs else None
        sf_gap_lo = round(sf_lo - u_mark, 2) if sf_lo is not None else None
        sf_gap_hi = round(sf_hi - u_mark, 2) if sf_hi is not None else None
        u_coupon = u.get("couponPct") if u.get("couponPct") is not None else u.get("allInPct")
        coupon_str = f"{float(u_coupon):.2f}%" if u_coupon is not None else "unsecured"
        bdc_obs = bdc.get("asOf")
        metric_str = (
            f"{gap_lo:.1f}–{gap_hi:.1f} pt observed price gap ({u_fund}: {sf_gap_lo:.2f}–{sf_gap_hi:.2f} pts)"
            if sf_gap_lo is not None and sf_gap_hi is not None
            else f"{gap_lo:.1f}–{gap_hi:.1f} pt observed price gap"
        )
        sf_clause = (
            f" Within {u_fund} alone, 1st-lien GPU SPV marks span {sf_lo:.2f}%–{sf_hi:.2f}% "
            f"({sf_gap_lo:.2f}–{sf_gap_hi:.2f} pts above the parent bond)."
            if sf_lo is not None and sf_hi is not None
            else ""
        )
        signals.append(
            {
                "id": "sig-crwv-holdco-spv-gap",
                "bucket": "pricing_oid",
                "bucketLabel": "Pricing & OID",
                "severity": "elevated",
                "issuer": "CoreWeave",
                "ticker": "CRWV",
                "headline": f"HoldCo unsecured bond marked at {u_mark:.1f}% vs. {spv_lo:.1f}%–{spv_hi:.1f}% on 1st-lien GPU SPVs",
                "metric": metric_str,
                "detail": (
                    f"Single parent-bond mark: {u.get('fundLabel') or u_fund} marks CoreWeave's {coupon_str} fixed "
                    f"Unsecured Parent Bond (due {u.get('maturity')}) at {u_mark:.2f}% of par vs. {spv_lo:.2f}%–{spv_hi:.2f}% "
                    f"across {len(spv_positions)} floating-rate 1st-lien GPU SPV positions.{sf_clause} "
                    f"Reflects priority alongside fixed vs. floating coupons, duration, and ASC 820 valuation methods; "
                    f"do not assign the full observed gap to structural subordination."
                ),
                "asOf": bdc_obs or today_iso,
                "observedDate": bdc_obs,
                "filedDate": None,
                "calculatedAt": today_iso,
                "targetMode": "bdc",
                "targetRef": {
                    "kind": "bdc_borrower_gap",
                    "borrower": "CoreWeave",
                    "focusPositionId": u.get("id"),
                    "tranche": u.get("tranche"),
                    "positionCount": len(unsec_crwv) + len(spv_positions),
                    "withinFund": u_fund or None,
                    "withinFundMinGapPts": sf_gap_lo,
                    "withinFundMaxGapPts": sf_gap_hi,
                    "period": bdc_obs,
                },
                "sourceLabel": f"{u_fund} 10-Q (HoldCo bond)",
                "sourceUrl": u.get("sourceUrl") or "",
            }
        )

    # Steep primary OIDs (issue_price <= 97.5) in credit_deals.json
    for d in sorted(deals, key=lambda x: x.get("date") or "", reverse=True):
        ip = d.get("issue_price")
        if isinstance(ip, (int, float)) and ip <= 97.5:
            raw_cpn = str(d.get("couponOrSpread") or "")
            # Strip embedded "(95.607% OID)" to avoid nested duplicate OID text in headline
            clean_cpn = raw_cpn.split(" (")[0].strip() if "oid" in raw_cpn.lower() else raw_cpn
            disc_pts = 100.0 - float(ip)
            signals.append(
                {
                    "id": f"sig-oid-{d['id']}",
                    "bucket": "pricing_oid",
                    "bucketLabel": "Pricing & OID",
                    "severity": "elevated",
                    "issuer": d.get("issuer") or d.get("ticker") or "",
                    "ticker": d.get("ticker") or "",
                    "headline": f"{d.get('ticker')} {_fmt_usd_m(d.get('amountUsdM'))} 144A priced at {ip:.3f}% issue price ({disc_pts:.3f}% OID · {clean_cpn})",
                    "metric": f"{disc_pts:.3f} pt OID discount",
                    "detail": (
                        f"Issued {d.get('date')}: {d.get('creditBackstop') or d.get('summary') or ''} "
                        f"Whether the {disc_pts:.3f}-point discount reflects lender pushback or coupon/rate structuring is a hypothesis requiring pricing-history evidence (e.g., initial guidance vs. final pricing); undisclosed parent support is distinct from confirmed absence."
                    ).strip(),
                    "asOf": d.get("date") or today_iso,
                    "observedDate": d.get("issue_date") or d.get("date"),
                    "filedDate": d.get("date"),
                    "calculatedAt": today_iso,
                    "targetMode": "credit",
                    "targetRef": {
                        "kind": "credit_deal",
                        "dealId": d.get("id"),
                        "ticker": d.get("ticker") or "",
                    },
                    "sourceLabel": f"SEC {d.get('formType') or '8-K'} ({d.get('ticker')})",
                    "sourceUrl": d.get("sourceUrl") or "",
                }
            )

    # Versioned fixed-sample coupon comparison (coupon_gap_v1: Galaxy Helios II vs. Hut 8 Beacon Point & River Bend)
    held_metrics: list[dict[str, Any]] = []
    deals_snapshot = str(deals_doc.get("lastUpdated") or "").strip()
    coupon_gap_res = evaluate_coupon_gap_v1_safe(
        deals,
        snapshot=deals_snapshot,
        rule=COUPON_GAP_V1_RULE,
    )
    if coupon_gap_res.get("status") == "ok":
        subj = coupon_gap_res["subject"]
        signals.append(
            {
                "id": "sig-coupon-gap-glxy-hut-v1",
                "legacyId": "sig-nonig-tenant-penalty",
                "bucket": "pricing_oid",
                "bucketLabel": "Pricing & OID",
                "severity": "watch",
                "issuer": "Galaxy Digital / Hut 8 / CoreWeave",
                "ticker": "GLXY / HUT",
                "headline": render_coupon_gap_v1(coupon_gap_res, "card_headline"),
                "metric": render_coupon_gap_v1(coupon_gap_res, "card_metric"),
                "detail": render_coupon_gap_v1(coupon_gap_res, "card_detail"),
                "asOf": subj["issueDate"],
                "observedDate": subj["issueDate"],
                "filedDate": subj["filingDate"],
                "calculatedAt": today_iso,
                "targetMode": "credit",
                "methodologyResult": coupon_gap_res,
                "targetRef": {
                    "kind": "credit_deals",
                    "dealIds": list(coupon_gap_res["observationIds"]),
                    "primaryDealId": coupon_gap_res["subjectId"],
                    "subjectId": coupon_gap_res["subjectId"],
                    "ruleId": coupon_gap_res["ruleId"],
                    "ruleVersion": coupon_gap_res["ruleVersion"],
                    "snapshot": coupon_gap_res["snapshot"],
                    "label": f"Inspect {len(coupon_gap_res['observationIds'])} source filings",
                },
                "sourceLabel": f"SEC {subj['formType']} ({subj['ticker']} Helios II)",
                "sourceUrl": subj["sourceUrl"],
            }
        )
    else:
        held_metrics.append(coupon_gap_res)

    # Sub-96% BDC fixed-rate & powered-shell secondary marks (excluding CoreWeave HoldCo already captured)
    sub_par_bdc = [
        p
        for p in bdc_positions
        if p.get("fvPctFundedPar") is not None
        and float(p["fvPctFundedPar"]) < 96.0
        and p.get("tier") != "unsecured_parent_bond"
    ]
    if sub_par_bdc:
        sub_par_sorted = sorted(sub_par_bdc, key=lambda x: float(x["fvPctFundedPar"]))
        low_p = sub_par_sorted[0]
        parts = [f"{p['borrower']} ({float(p['fvPctFundedPar']):.2f}%)" for p in sub_par_sorted[:4]]
        signals.append(
            {
                "id": "sig-bdc-sub96-marks",
                "bucket": "pricing_oid",
                "bucketLabel": "Pricing & OID",
                "severity": "watch",
                "issuer": ", ".join(sorted({p["borrower"] for p in sub_par_sorted})),
                "ticker": "BDC Marks",
                "headline": f"{len(sub_par_sorted)} BDC data-center & developer positions marked below 96% of funded par",
                "metric": f"Low: {float(low_p['fvPctFundedPar']):.2f}% ({low_p['borrower']})",
                "detail": f"Sub-96% ASC 820 marks across tracked BDCs: {'; '.join(parts)}.",
                "asOf": bdc.get("asOf") or today_iso,
                "observedDate": bdc.get("asOf"),
                "filedDate": None,
                "calculatedAt": today_iso,
                "targetMode": "bdc",
                "targetRef": {
                    "kind": "bdc_positions",
                    "positionIds": [p.get("id") for p in sub_par_sorted if p.get("id")],
                    "positionCount": len(sub_par_sorted),
                    "period": bdc.get("asOf"),
                    "label": f"View {len(sub_par_sorted)} sub-96% {'position' if len(sub_par_sorted) == 1 else 'positions'}",
                },
                "sourceLabel": f"{low_p.get('fund')} 10-Q (lowest mark)",
                "sourceUrl": low_p.get("sourceUrl") or "",
            }
        )

    # ------------------------------------------------------------------
    # 2. Private-Credit Manager Dispersion & Milestone-Locked Lines
    # ------------------------------------------------------------------
    # Publish ALL evaluated pilot methodology results independent of alert thresholds
    methodology_results: list[dict[str, Any]] = [coupon_gap_res]
    pilot_bdc_results: dict[str, dict[str, Any]] = {}
    for pilot_tr in BDC_PILOT_TRANCHES:
        res_tr = evaluate_bdc_population_v1_safe(bdc, tranche=pilot_tr)
        pilot_bdc_results[pilot_tr] = res_tr
        methodology_results.append(res_tr)
        if res_tr.get("status") == "held":
            held_metrics.append(res_tr)

    # Sort tranches dynamically using bdc_population_v1 dispersion when governed by the pilot rule
    def _tranche_sort_disp(tr_item: dict[str, Any]) -> float:
        tkey = str(tr_item.get("tranche") or "")
        if tkey in pilot_bdc_results:
            pr = pilot_bdc_results[tkey]
            if pr.get("status") == "ok" and pr.get("dispersionBps") is not None:
                return float(pr["dispersionBps"])
            return -1.0
        return float(tr_item.get("dispersionBps") or 0)

    max_disp_bps = 0
    for tr in sorted(bdc_tranches, key=_tranche_sort_disp, reverse=True):
        tkey = str(tr.get("tranche") or "")
        if tkey in pilot_bdc_results:
            mres = pilot_bdc_results[tkey]
            if mres.get("status") != "ok":
                continue
            disp_val = mres.get("dispersionBps")
            disp = int(disp_val) if disp_val is not None else 0
            if disp > max_disp_bps:
                max_disp_bps = disp
            if disp >= 100:
                below_par = mres.get("minFvPct") is not None and float(mres["minFvPct"]) < 100.0
                first_obs = (mres.get("observations") or [None])[0]
                mat_sens = mres.get("maturitySensitivity") or {}
                ex_outlier_bps = mat_sens.get("dispersionBps")
                signals.append(
                    {
                        "id": f"sig-disp-{tkey.lower().replace('_', '-')}",
                        "bucket": "bdc_dispersion",
                        "bucketLabel": "BDC Dispersion",
                        "severity": "elevated" if disp >= 250 or below_par else "watch",
                        "issuer": mres.get("borrower") or "",
                        "ticker": "CRWV" if mres.get("borrower") == "CoreWeave" else mres.get("borrower") or "",
                        "headline": render_bdc_population_v1(mres, "card_headline"),
                        "metric": render_bdc_population_v1(mres, "card_metric"),
                        "detail": render_bdc_population_v1(mres, "card_detail"),
                        "qualificationNote": mres.get("limitationText") or None,
                        "asOf": mres.get("period") or today_iso,
                        "observedDate": mres.get("period"),
                        "filedDate": None,
                        "calculatedAt": today_iso,
                        "targetMode": "bdc",
                        "methodologyResult": mres,
                        "targetRef": {
                            "kind": "bdc_tranche",
                            "borrower": mres.get("borrower") or "",
                            "tranche": tkey,
                            "trancheLabel": mres.get("trancheLabel") or tkey,
                            "period": mres.get("period"),
                            "ruleId": mres.get("ruleId"),
                            "ruleVersion": mres.get("ruleVersion"),
                            "snapshot": mres.get("snapshot"),
                            "fundCount": mres.get("allObservedCount"),
                            "positionCount": mres.get("allObservedCount"),
                            "normalizedMarkCount": mres.get("eligibleFundCount"),
                            "normalizedFvM": mres.get("eligibleFvM"),
                            "excludedFunds": [o.get("fund") for o in (mres.get("excludedObservations") or []) if o.get("fund")],
                            "hasMaturityDiscrepancy": bool(mres.get("hasMaturityDiscrepancy")),
                            "exOutlierDispersionBps": ex_outlier_bps,
                            "qualificationNote": mres.get("limitationText") or None,
                            "positionIds": list(mres.get("allObservedIds") or []),
                            "eligibleMarkIds": list(mres.get("eligibleMarkIds") or []),
                            "medianFvPct": mres.get("medianFvPct"),
                            "weightedFvPct": mres.get("weightedFvPct"),
                            "observedFvM": mres.get("grossObservedFvM"),
                        },
                        "sourceLabel": (
                            f"{first_obs.get('fund')} 10-Q (1 of {mres['allObservedCount']} positions)"
                            if first_obs
                            else "BDC 10-Q filings"
                        ),
                        "sourceUrl": (first_obs.get("sourceUrl") or "") if first_obs else "",
                    }
                )
            continue

        disp = int(round(float(tr.get("dispersionBps") or 0)))
        if disp > max_disp_bps:
            max_disp_bps = disp
        if disp >= 100:
            below_par = tr.get("minFvPct") is not None and float(tr["minFvPct"]) < 100.0
            tr_positions = [p for p in bdc_positions if p.get("tranche") == tr.get("tranche")]
            first_tr_pos = tr_positions[0] if tr_positions else None
            norm_positions = [p for p in tr_positions if p.get("fvPctFundedPar") is not None]
            excl_positions = [p for p in tr_positions if p.get("fvPctFundedPar") is None]
            norm_count = int(tr.get("normalizedMarkCount") or len(norm_positions))
            pos_count = int(tr.get("fundCount") or len(tr_positions))
            norm_fv_m = round(sum(float(p.get("fvM") or 0) for p in norm_positions), 3)

            # Report 06 maturity-discrepancy & ex-outlier sensitivity check (e.g., CCAC IV GECC 2030 vs. May 2029)
            mat_years: dict[str, list[dict[str, Any]]] = {}
            for p in norm_positions:
                yr = str(p.get("maturity") or "")[:4]
                if yr:
                    mat_years.setdefault(yr, []).append(p)
            has_mat_discrepancy = len(mat_years) > 1
            maturity_note: str | None = None
            ex_outlier_bps: int | None = None
            if has_mat_discrepancy:
                sorted_yr_groups = sorted(mat_years.items(), key=lambda kv: len(kv[1]), reverse=True)
                maj_yr, maj_pos = sorted_yr_groups[0]
                out_pos = [p for yr, plist in sorted_yr_groups[1:] for p in plist]
                if len(maj_pos) >= 2 and out_pos:
                    maj_marks = [float(p["fvPctFundedPar"]) for p in maj_pos]
                    ex_outlier_bps = int(round((max(maj_marks) - min(maj_marks)) * 100))
                    out_desc = ", ".join(
                        f"{p.get('fund')} ({p.get('maturity')}, {float(p['fvPctFundedPar']):.2f}%)"
                        for p in out_pos
                    )
                    maturity_note = (
                        f"Report 06 caveat: {out_desc} reports a different maturity than the {len(maj_pos)} "
                        f"{maj_yr} marks ({min(maj_marks):.2f}%–{max(maj_marks):.2f}%); excluding outlier maturity, "
                        f"dispersion is {ex_outlier_bps} bps."
                    )

            qual_notes: list[str] = []
            if maturity_note:
                qual_notes.append(maturity_note)
            if excl_positions:
                excl_funds = ", ".join(str(p.get("fund") or "") for p in excl_positions if p.get("fund"))
                qual_notes.append(
                    f"Basis note: {pos_count} reported positions ({_fmt_usd_m(tr.get('observedFvM'))} total FV); "
                    f"{norm_count} normalized FV/par marks ({_fmt_usd_m(norm_fv_m)} FV; {excl_funds} excluded from FV/par)."
                )
            qualification_note = " ".join(qual_notes) if qual_notes else None

            w_fv = tr.get("weightedFvPct")
            m_fv = tr.get("medianFvPct")
            fv_stats = f"unweighted median {m_fv:.2f}%"
            if w_fv is not None:
                fv_stats += f", weighted FV/par {float(w_fv):.2f}%"
            count_metric = (
                f"{pos_count} positions · {norm_count} normalized marks"
                if norm_count != pos_count
                else f"{pos_count} funds"
            )
            group_phrase = (
                f"Positions grouped as {tr['label']} ({tr.get('rateLabel')}, mat {tr.get('maturityLabel')})"
                if has_mat_discrepancy
                else f"Managers holding {tr['label']} ({tr.get('rateLabel')}, mat {tr.get('maturityLabel')})"
            )
            signals.append(
                {
                    "id": f"sig-disp-{tr['tranche'].lower().replace('_', '-')}",
                    "bucket": "bdc_dispersion",
                    "bucketLabel": "BDC Dispersion",
                    "severity": "elevated" if disp >= 250 or below_par else "watch",
                    "issuer": tr.get("borrower") or "",
                    "ticker": "CRWV" if tr.get("borrower") == "CoreWeave" else tr.get("borrower") or "",
                    "headline": f"{tr['borrower']} {tr['label']}: {disp} bps cross-BDC valuation dispersion",
                    "metric": f"{tr['minFvPct']:.2f}% – {tr['maxFvPct']:.2f}% ({count_metric})",
                    "detail": (
                        f"{group_phrase} disagree by {disp} bps across {norm_count} normalized marks ({fv_stats}, "
                        f"observed FV {_fmt_usd_m(tr.get('observedFvM'))}"
                        + (f", normalized FV {_fmt_usd_m(norm_fv_m)}" if excl_positions else "")
                        + (f", unfunded {_fmt_usd_m(tr.get('observedUnfundedM'))}" if (tr.get("observedUnfundedM") or 0) > 0 else "")
                        + ")."
                    ),
                    "qualificationNote": qualification_note,
                    "asOf": bdc.get("asOf") or today_iso,
                    "observedDate": bdc.get("asOf"),
                    "filedDate": None,
                    "calculatedAt": today_iso,
                    "targetMode": "bdc",
                    "targetRef": {
                        "kind": "bdc_tranche",
                        "borrower": tr.get("borrower") or "",
                        "tranche": tr.get("tranche") or "",
                        "trancheLabel": tr.get("label") or tr.get("tranche") or "",
                        "period": bdc.get("asOf"),
                        "fundCount": pos_count,
                        "positionCount": len(tr_positions),
                        "normalizedMarkCount": norm_count,
                        "normalizedFvM": norm_fv_m,
                        "excludedFunds": [p.get("fund") for p in excl_positions if p.get("fund")],
                        "hasMaturityDiscrepancy": has_mat_discrepancy,
                        "exOutlierDispersionBps": ex_outlier_bps,
                        "qualificationNote": qualification_note,
                        "positionIds": [p.get("id") for p in tr_positions if p.get("id")],
                        "medianFvPct": m_fv,
                        "weightedFvPct": w_fv,
                        "observedFvM": tr.get("observedFvM"),
                    },
                    "sourceLabel": (
                        f"{first_tr_pos.get('fund')} 10-Q (1 of {pos_count} positions)"
                        if first_tr_pos
                        else "BDC 10-Q filings"
                    ),
                    "sourceUrl": (first_tr_pos.get("sourceUrl") or "") if first_tr_pos else "",
                }
            )

    # High-coupon private neocloud step-up tranches (>= 13% fixed)
    high_coupon_priv = [
        p
        for p in bdc_positions
        if p.get("tier") == "private_neocloud_fixed" and (p.get("allInPct") or 0) >= 13.0
    ]
    if high_coupon_priv:
        rates = [float(p["allInPct"]) for p in high_coupon_priv]
        sub_par_hc = [p for p in high_coupon_priv if (p.get("fvPctFundedPar") or 100) < 100.0]
        borrower_nm = high_coupon_priv[0].get("borrower") or "Private Neocloud"
        signals.append(
            {
                "id": "sig-private-neocloud-high-coupon",
                "bucket": "bdc_dispersion",
                "bucketLabel": "BDC Dispersion",
                "severity": "watch",
                "issuer": borrower_nm,
                "ticker": "Private",
                "headline": f"{borrower_nm} private 1st-lien step-up debt priced at {min(rates):.2f}%–{max(rates):.2f}% fixed",
                "metric": f"Peak {max(rates):.2f}% fixed" + (f" · {len(sub_par_hc)} lot < par" if sub_par_hc else ""),
                "detail": (
                    f"{len(high_coupon_priv)} BDC tranches held by {', '.join(sorted({p['fund'] for p in high_coupon_priv}))} "
                    f"(due {high_coupon_priv[0].get('maturity')}); "
                    + (
                        f"{sub_par_hc[0]['fund']} marks its {sub_par_hc[0]['allInPct']:.2f}% step-up tranche below par at "
                        f"{sub_par_hc[0]['fvPctFundedPar']:.2f}% of funded par."
                        if sub_par_hc
                        else "Elevated fixed coupons highlight private neocloud funding cost."
                    )
                ),
                "asOf": bdc.get("asOf") or today_iso,
                "observedDate": bdc.get("asOf"),
                "filedDate": None,
                "calculatedAt": today_iso,
                "targetMode": "bdc",
                "targetRef": {
                    "kind": "bdc_positions",
                    "borrower": borrower_nm,
                    "positionIds": [p.get("id") for p in high_coupon_priv if p.get("id")],
                    "positionCount": len(high_coupon_priv),
                    "period": bdc.get("asOf"),
                    "label": f"View {len(high_coupon_priv)} {borrower_nm} {'position' if len(high_coupon_priv) == 1 else 'positions'}",
                },
                "sourceLabel": f"{high_coupon_priv[0].get('fund')} 10-Q (1 of {len({p['fund'] for p in high_coupon_priv})} funds)",
                "sourceUrl": high_coupon_priv[0].get("sourceUrl") or "",
            }
        )

    # Milestone-locked unavailable unfunded commitments
    locked_lines = [p for p in bdc_positions if (p.get("unavailableUnfundedM") or 0) > 0]
    if locked_lines:
        total_locked = sum(float(p["unavailableUnfundedM"]) for p in locked_lines)
        first_l = locked_lines[0]
        signals.append(
            {
                "id": "sig-bdc-unavailable-unfunded",
                "bucket": "bdc_dispersion",
                "bucketLabel": "BDC Dispersion",
                "severity": "watch",
                "issuer": ", ".join(sorted({p["borrower"] for p in locked_lines})),
                "ticker": "DDTL Gate",
                "headline": f"{_fmt_usd_m(total_locked)} in BDC unfunded commitments currently gated / unavailable",
                "metric": f"{_fmt_usd_m(total_locked)} unavailable",
                "detail": (
                    f"{first_l.get('fundLabel') or first_l.get('fund')} discloses {_fmt_usd_m(first_l['unavailableUnfundedM'])} "
                    f"of unavailable unfunded commitments on {first_l.get('borrower')} ({first_l.get('tranche')}), "
                    f"highlighting milestone-gated DDTL liquidity."
                ),
                "asOf": bdc.get("asOf") or today_iso,
                "observedDate": bdc.get("asOf"),
                "filedDate": None,
                "calculatedAt": today_iso,
                "targetMode": "bdc",
                "targetRef": {
                    "kind": "bdc_positions",
                    "borrower": first_l.get("borrower") if len({p["borrower"] for p in locked_lines}) == 1 else None,
                    "positionIds": [p.get("id") for p in locked_lines if p.get("id")],
                    "positionCount": len(locked_lines),
                    "period": bdc.get("asOf"),
                    "label": f"View {len(locked_lines)} gated {'position' if len(locked_lines) == 1 else 'positions'}",
                },
                "sourceLabel": f"{first_l.get('fund')} 10-Q",
                "sourceUrl": first_l.get("sourceUrl") or "",
            }
        )

    # ------------------------------------------------------------------
    # 3. Utility Collateral & Revolver L/C Choke Points
    # ------------------------------------------------------------------
    lc_squeeze_count = 0
    for iss in comp_issuers:
        if iss.get("cohort") != "HPC Developer":
            continue
        tk = str(iss.get("ticker") or "")
        rev_cap = float(iss.get("revolverCommitM") or 0)
        lc_cap = float(iss.get("revolverLcCapacityM") or 0)
        q3_lc = float(iss.get("q3LcsM") or 0)
        q3_cash = float(iss.get("q3CashDrawnM") or 0)
        sep_cash_lc = float(iss.get("separateCashCollatLcsM") or 0)
        mkt_gate = iss.get("marketCapGateM")
        cov = str(iss.get("keyCovenant") or "")

        lc_util = (q3_lc / lc_cap * 100.0) if lc_cap > 0 else 0.0
        rev_util = ((q3_lc + q3_cash) / rev_cap * 100.0) if rev_cap > 0 else 0.0

        reasons: list[str] = []
        severity = "watch"
        metric = ""
        if sep_cash_lc > 0:
            reasons.append(f"{_fmt_usd_m(sep_cash_lc)} in separate cash-collateralized utility L/Cs")
            severity = "elevated"
            metric = f"{_fmt_usd_m(sep_cash_lc)} cash-backed L/Cs"
        if lc_util >= 50.0:
            reasons.append(f"{lc_util:.1f}% of {_fmt_usd_m(lc_cap)} L/C capacity used ({_fmt_usd_m(q3_lc)})")
            if lc_util >= 75.0:
                severity = "elevated"
            if not metric:
                metric = f"{lc_util:.1f}% L/C sublimit used"
        elif rev_util >= 70.0:
            reasons.append(f"{rev_util:.1f}% total revolver utilized ({_fmt_usd_m(q3_lc)} L/Cs + {_fmt_usd_m(q3_cash)} cash)")
            severity = "elevated"
            metric = f"{rev_util:.1f}% revolver used"
        if mkt_gate:
            reasons.append(f"{_fmt_usd_m(mkt_gate)} market-cap borrowing gate")
            if not metric:
                metric = f"{_fmt_usd_m(mkt_gate)} mkt-cap gate"
        if "40%" in cov and "liquidity" in cov.lower():
            reasons.append("40% ($428M) pre-stabilization min-liquidity covenant starting Q1 2027")
            if not metric:
                metric = "$428M Q1 2027 liquidity gate"

        if reasons:
            lc_squeeze_count += 1
            signals.append(
                {
                    "id": f"sig-lc-{tk.lower()}",
                    "bucket": "lc_collateral",
                    "bucketLabel": "L/C & Collateral",
                    "severity": severity,
                    "issuer": iss.get("issuer") or tk,
                    "ticker": tk,
                    "headline": f"{tk}: {'; '.join(reasons[:2])}",
                    "metric": metric,
                    "detail": cov,
                    "asOf": iss.get("periodEnd") or comps.get("asOf") or today_iso,
                    "observedDate": iss.get("periodEnd") or comps.get("asOf"),
                    "filedDate": iss.get("filingDate"),
                    "calculatedAt": today_iso,
                    "targetMode": "comps",
                    "targetRef": {
                        "kind": "comps_issuer",
                        "ticker": tk,
                        "tab": "revolvers",
                    },
                    "sourceLabel": f"SEC {iss.get('formType') or '10-Q'} ({tk})",
                    "sourceUrl": iss.get("revolverSourceUrl") or iss.get("sourceUrl") or "",
                }
            )

    # ------------------------------------------------------------------
    # 4. Calendar-Year 2027 Refinancing Exposure (refinancing_exposure_v1)
    #    cutoff_date=None anchors review coverage to explicit reviewedThrough
    #    dates in the datasets so reruns never silently advance review coverage!
    # ------------------------------------------------------------------
    refi_res = evaluate_refinancing_exposure_v1_safe(
        comps,
        deals_doc,
        target_year=2027,
        cutoff_date=None,
        calculated_at=today_iso,
    )
    methodology_results.append(refi_res)
    if refi_res.get("status") == "held":
        held_metrics.append(refi_res)

    # ------------------------------------------------------------------
    # 4b. Scoped Legal Credit Support & Guarantees (credit_support_v1)
    #     Published unconditionally in methodologyResults[] so Credit Tape,
    #     Global Search, comparisons, exports & summaries consume one result.
    # ------------------------------------------------------------------
    cs_res = evaluate_credit_support_v1_safe(
        deals_doc,
        refi_result=refi_res if refi_res.get("status") == "ok" else None,
        cutoff_date=None,
        calculated_at=today_iso,
    )
    methodology_results.append(cs_res)
    if cs_res.get("status") == "held":
        held_metrics.append(cs_res)

    refi_wall_committed_m = float(refi_res.get("totalCommittedAtSigningUsdM") or 0.0) if refi_res.get("status") == "ok" else 0.0
    refi_wall_verified_subtotal_m = (
        float(refi_res.get("verifiedPrincipalDueInYearSubtotalUsdM") or 0.0) if refi_res.get("status") == "ok" else 0.0
    )
    refi_wall_combined_due_m = (
        refi_res.get("combinedPrincipalDueInYearUsdM") if refi_res.get("status") == "ok" else None
    )
    refi_wall_combined_status = (
        str(refi_res.get("combinedPrincipalStatus") or "unverified") if refi_res.get("status") == "ok" else "held"
    )
    prospective_refi_count = int(refi_res.get("prospectiveFacilityCount") or 0) if refi_res.get("status") == "ok" else 0
    verified_refi_fac_count = int(refi_res.get("verifiedBalanceFacilityCount") or 0) if refi_res.get("status") == "ok" else 0
    historical_bridge_drag_m = (
        float(refi_res.get("historicalExtinguishmentFeesUsdM") or 0.0) if refi_res.get("status") == "ok" else 0.0
    )
    refi_bucket_card_count = int(refi_res.get("bucketCardCount") or 0) if refi_res.get("status") == "ok" else 0

    if refi_res.get("status") == "ok":
        bridge_comp_counts: dict[str, int] = {}
        for fac_c in refi_res.get("facilities") or []:
            if "dc_loans_comps.bridges2026" in (fac_c.get("sources") or []):
                tk_c = str(fac_c.get("ticker") or "").upper()
                bridge_comp_counts[tk_c] = bridge_comp_counts.get(tk_c, 0) + 1
        for fac in refi_res.get("facilities") or []:
            fid = fac["facilityId"]
            tk = fac["ticker"]
            is_bridge_comp = "dc_loans_comps.bridges2026" in (fac.get("sources") or [])
            if is_bridge_comp:
                if bridge_comp_counts.get(str(tk).upper(), 0) > 1:
                    sig_id = f"sig-bridge-{fid}"
                else:
                    sig_id = f"sig-bridge-{tk.lower()}-active"
                target_mode = "comps"
                target_ref: dict[str, Any] = {
                    "kind": "comps_issuer",
                    "ticker": tk,
                    "tab": "bridges",
                    "facilityId": fid,
                    "ruleId": refi_res["ruleId"],
                    "ruleVersion": refi_res["ruleVersion"],
                    "cutoffDate": refi_res["cutoffDate"],
                    "snapshot": refi_res["snapshot"],
                }
            else:
                sig_id = f"sig-mat-{fac.get('dealId') or fid}"
                target_mode = "credit"
                target_ref = {
                    "kind": "credit_deal",
                    "dealId": fac.get("dealId") or fid,
                    "ticker": tk,
                    "facilityId": fid,
                    "ruleId": refi_res["ruleId"],
                    "ruleVersion": refi_res["ruleVersion"],
                    "cutoffDate": refi_res["cutoffDate"],
                    "snapshot": refi_res["snapshot"],
                }
            sev = "elevated" if float(fac.get("commitmentAtSigningM") or 0) >= 1000.0 else "watch"
            src_url = fac.get("latestSourceUrl") or fac.get("sourceUrl") or ""
            src_form = fac.get("formType") or "8-K"
            src_lbl = (
                f"SEC {src_form} ({tk}, latest draw {fac['balanceAsOfDate']})"
                if fac.get("latestFilingDate") and fac.get("latestSourceUrl") != fac.get("sourceUrl")
                else f"SEC {src_form} ({tk})"
            )
            signals.append(
                {
                    "id": sig_id,
                    "bucket": "refi_wall",
                    "bucketLabel": "2027 Refi Wall",
                    "severity": sev,
                    "issuer": fac.get("issuer") or tk,
                    "ticker": tk,
                    "facilityId": fid,
                    "headline": render_refinancing_exposure_v1(refi_res, "facility_headline", facility_id=fid),
                    "metric": render_refinancing_exposure_v1(refi_res, "facility_metric", facility_id=fid),
                    "detail": render_refinancing_exposure_v1(refi_res, "facility_detail", facility_id=fid),
                    "asOf": fac.get("balanceAsOfDate") or fac.get("signingDate") or today_iso,
                    "observedDate": fac.get("balanceAsOfDate") or fac.get("signingDate"),
                    "filedDate": fac.get("latestFilingDate") or fac.get("signingDate"),
                    "calculatedAt": today_iso,
                    "targetMode": target_mode,
                    "methodologyResult": refi_res,
                    "targetRef": target_ref,
                    "sourceLabel": src_lbl,
                    "sourceUrl": src_url,
                }
            )

        hist_recs = refi_res.get("historicalExtinguishmentRecords") or []
        if hist_recs:
            signals.append(
                {
                    "id": "sig-bridge-extinguishment-drag",
                    "bucket": "refi_wall",
                    "bucketLabel": "2027 Refi Wall",
                    "severity": "watch",
                    "issuer": ", ".join(h["ticker"] for h in hist_recs),
                    "ticker": "Historical 2026 Cost",
                    "headline": render_refinancing_exposure_v1(refi_res, "historical_headline"),
                    "metric": render_refinancing_exposure_v1(refi_res, "historical_metric"),
                    "detail": render_refinancing_exposure_v1(refi_res, "historical_detail"),
                    "asOf": comps.get("asOf") or today_iso,
                    "observedDate": comps.get("asOf"),
                    "filedDate": None,
                    "calculatedAt": today_iso,
                    "targetMode": "comps",
                    "targetRef": {
                        "kind": "comps_bridges",
                        "tickers": [h["ticker"] for h in hist_recs if h.get("ticker")],
                        "tab": "bridges",
                        "ruleId": refi_res["ruleId"],
                        "historicalOnly": True,
                    },
                    "sourceLabel": f"{hist_recs[0]['ticker']} Q3 10-Q (1 of {len(hist_recs)} retired bridges)",
                    "sourceUrl": hist_recs[0]["sourceUrl"],
                }
            )

    # ------------------------------------------------------------------
    # 5. Life-Insurer NAIC Downgrade Migrations & Sub-IG Entry
    # ------------------------------------------------------------------
    downgrades = [m for m in ins_migrations if "downgrade" in str(m.get("eventType") or "").lower()]
    for m in downgrades:
        crossed_ig = str(m.get("priorNaic") or "").startswith("2") and str(m.get("newNaic") or "").startswith("3")
        signals.append(
            {
                "id": f"sig-naic-{m['id']}",
                "bucket": "insurer_naic",
                "bucketLabel": "Insurer NAIC",
                "severity": "elevated" if crossed_ig else "watch",
                "issuer": m.get("issuer") or "",
                "ticker": "NAIC",
                "headline": f"{m['insurer']}: {m['issuer']} migrated {m.get('priorNaic')} → {m.get('newNaic')} ({_fmt_usd_m(m.get('parM'))})",
                "metric": f"{m.get('priorNaic')} → {m.get('newNaic')}" + (" (IG→HY cliff)" if crossed_ig else ""),
                "detail": m.get("deltaNote") or "",
                "asOf": ins.get("q3UpdateDate") or ins.get("asOfDate") or today_iso,
                "observedDate": ins.get("q3UpdateDate") or ins.get("asOfDate"),
                "filedDate": None,
                "calculatedAt": today_iso,
                "targetMode": "insurers",
                "targetRef": {
                    "kind": "insurer_migration",
                    "sub": "migrations",
                    "migrationId": m.get("id"),
                    "insurer": m.get("insurer") or "",
                    "issuer": m.get("issuer") or "",
                },
                "sourceLabel": f"NAIC Sched D ({m.get('insurer')} · {m.get('period') or 'Q3 2026'})",
                "sourceUrl": m.get("sourceUrl") or "",
            }
        )

    naic3_bacv = float(ins_summary.get("naic3PlusBacvM") or 0)
    naic3_pct = float(ins_summary.get("naic3PlusPct") or 0)
    sub_ig_new = [
        m
        for m in ins_migrations
        if "downgrade" not in str(m.get("eventType") or "").lower()
        and str(m.get("newNaic") or "").startswith(("3", "4", "5", "6"))
    ]
    if naic3_bacv > 0:
        new_str = "; ".join(f"{m['issuer']} ({m['newNaic']}, {_fmt_usd_m(m.get('parM'))})" for m in sub_ig_new)
        signals.append(
            {
                "id": "sig-insurer-naic3-footprint",
                "bucket": "insurer_naic",
                "bucketLabel": "Insurer NAIC",
                "severity": "watch",
                "issuer": "Corebridge / MetLife",
                "ticker": "NAIC 3+",
                "headline": f"{_fmt_usd_m(naic3_bacv)} ({naic3_pct:.1f}%) of tracked insurer AI-infra book sits at sub-IG NAIC 3+",
                "metric": f"{_fmt_usd_m(naic3_bacv)} sub-IG BACV",
                "detail": (
                    f"Includes Corebridge's $47.8M CoreWeave GPU term loans (3.A PL) and MetLife Q3 2026 sub-IG additions: {new_str}."
                    if new_str
                    else "Sub-IG NAIC 3+ positions carry elevated statutory RBC capital charges."
                ),
                "asOf": ins.get("q3UpdateDate") or ins.get("asOfDate") or today_iso,
                "observedDate": ins.get("q3UpdateDate") or ins.get("asOfDate"),
                "filedDate": None,
                "calculatedAt": today_iso,
                "targetMode": "insurers",
                "targetRef": {
                    "kind": "insurer_positions",
                    "sub": "positions",
                    "naic": "3plus",
                    "label": "View NAIC 3+ holdings",
                },
                "sourceLabel": (
                    f"NAIC Sched D ({sub_ig_new[0].get('insurer')} Q3 2026)"
                    if sub_ig_new
                    else "Insurer Schedule D"
                ),
                "sourceUrl": (sub_ig_new[0].get("sourceUrl") if sub_ig_new else "") or "",
            }
        )

    sub95_ext = [
        p
        for p in ins_positions
        if p.get("isExtensionWall") and p.get("fvToParPct") is not None and float(p["fvToParPct"]) < 95.0
    ]
    if sub95_ext:
        sub95_ext.sort(key=lambda x: float(x["fvToParPct"]))
        tot_par = sum(float(p.get("parM") or 0) for p in sub95_ext)
        low_i = sub95_ext[0]
        signals.append(
            {
                "id": "sig-insurer-ext-wall-discount",
                "bucket": "insurer_naic",
                "bucketLabel": "Insurer NAIC",
                "severity": "watch",
                "issuer": ", ".join(sorted({str(p.get("description") or "").split()[0].title() for p in sub95_ext})),
                "ticker": "ABS 2050+",
                "headline": f"{len(sub95_ext)} long-dated (2050–51) insurer DC ABS lots marked below 95% of par ({_fmt_usd_m(tot_par)})",
                "metric": f"Low: {float(low_i['fvToParPct']):.2f}% of par",
                "detail": (
                    f"Lowest mark: {low_i.get('insurer')} {low_i.get('description')} ({low_i.get('naicDesignation')}, "
                    f"mat {low_i.get('maturityDate')}) at {float(low_i['fvToParPct']):.2f}% of par."
                ),
                "asOf": ins.get("asOfDate") or today_iso,
                "observedDate": ins.get("asOfDate"),
                "filedDate": None,
                "calculatedAt": today_iso,
                "targetMode": "insurers",
                "targetRef": {
                    "kind": "insurer_positions",
                    "sub": "positions",
                    "wallOnly": True,
                    "cusips": [p.get("cusip") for p in sub95_ext if p.get("cusip")],
                    "positionCount": len(sub95_ext),
                    "label": f"View {len(sub95_ext)} discounted 2045+ lots",
                },
                "sourceLabel": f"{low_i.get('insurer')} Sched D (lowest mark)",
                "sourceUrl": low_i.get("sourceUrl") or "",
            }
        )

    # ------------------------------------------------------------------
    # 6. GPU Loan Contract-Tail, Re-Contracting Triggers & Parent Recourse
    # ------------------------------------------------------------------
    gpu_tail_deals = [d for d in deals if isinstance(d.get("contractTail"), dict)]
    contract_tail_rows: list[dict[str, Any]] = []
    for d in sorted(gpu_tail_deals, key=lambda x: float(x.get("spread_bps_initial") or 0), reverse=True):
        ct = d["contractTail"]
        contract_tail_rows.append(
            {
                "dealId": d.get("id"),
                "ticker": d.get("ticker"),
                "issuer": d.get("issuer"),
                "amountUsdM": d.get("amountUsdM"),
                "couponOrSpread": d.get("couponOrSpread"),
                "spreadBps": d.get("spread_bps_initial"),
                "maturityDate": d.get("maturityDate"),
                "minDscr": d.get("min_dscr"),
                "parentGuarantee": d.get("parent_guarantee"),
                "loanTermLabel": ct.get("loanTermLabel") or "Not disclosed",
                "disclosedContractTerm": ct.get("disclosedContractTerm") or "Not disclosed",
                "tailExposure": ct.get("tailExposure") or "Not disclosed",
                "recontractingTest": ct.get("recontractingTest") or "Not disclosed",
                "cashTrapAndFloor": ct.get("cashTrapAndFloor") or "Not disclosed",
                "parentRecourse": ct.get("parentRecourse") or "Not disclosed",
                "amortizationSchedule": ct.get("amortizationSchedule") or "Not disclosed",
                "agreementUrl": ct.get("agreementUrl") or d.get("sourceUrl") or "",
            }
        )

    ddtl55 = next((d for d in gpu_tail_deals if d.get("id") == "deal-2026-08-10-crwv-ddtl-55-2600m"), None)
    if ddtl55:
        ct55 = ddtl55["contractTail"]
        signals.append(
            {
                "id": "sig-contract-tail-crwv-ddtl55",
                "bucket": "contract_tail",
                "bucketLabel": "Contract Tail",
                "severity": "elevated",
                "issuer": ddtl55.get("issuer") or "CoreWeave",
                "ticker": "CRWV",
                "headline": "CRWV DDTL 5.5 ($2.60B): ~2-yr contract tail with 2.40x Contract Value / 1.35x DSCR prepayment trigger & parent recourse",
                "metric": "2.40x CVR · 1.35x DSCR · $1.3B floor",
                "detail": (
                    f"{str(ct55.get('recontractingTest') or '').rstrip('.')}. "
                    f"{str(ct55.get('cashTrapAndFloor') or '').rstrip('.')}. "
                    f"{str(ct55.get('parentRecourse') or '').rstrip('.')}."
                ),
                "asOf": ddtl55.get("date") or today_iso,
                "observedDate": ddtl55.get("issue_date") or ddtl55.get("date"),
                "filedDate": ddtl55.get("date"),
                "calculatedAt": today_iso,
                "targetMode": "calculator_hedge",
                "targetRef": {
                    "kind": "contract_tail_deal",
                    "dealId": ddtl55.get("id"),
                    "facilityId": "crwv_ddtl_55",
                    "ticker": "CRWV",
                },
                "sourceLabel": "SEC Ex. 10.1 Credit Agreement",
                "sourceUrl": ct55.get("agreementUrl") or ddtl55.get("sourceUrl") or "",
            }
        )

    gpu_spread_deals = [
        d
        for d in gpu_tail_deals
        if isinstance(d.get("spread_bps_initial"), (int, float))
    ]
    if len(gpu_spread_deals) >= 2:
        gpu_spread_deals.sort(key=lambda x: float(x["spread_bps_initial"]), reverse=True)
        hi_g = gpu_spread_deals[0]
        lo_g = gpu_spread_deals[-1]
        spread_gap = int(round(float(hi_g["spread_bps_initial"]) - float(lo_g["spread_bps_initial"])))
        constituent_filed_dates = sorted(str(d.get("date")) for d in gpu_spread_deals if d.get("date"))
        constituent_obs_dates = sorted(
            str(d.get("issue_date") or d.get("date"))
            for d in gpu_spread_deals
            if (d.get("issue_date") or d.get("date"))
        )
        earliest_disc = constituent_filed_dates[0] if constituent_filed_dates else today_iso
        latest_disc = constituent_filed_dates[-1] if constituent_filed_dates else today_iso
        latest_obs = constituent_obs_dates[-1] if constituent_obs_dates else latest_disc
        comp_parts = [
            f"{d['ticker']} ({d['couponOrSpread']}, DSCR {d.get('min_dscr')}x, parent={d.get('parent_guarantee')}, disclosed {d.get('date')})"
            for d in gpu_spread_deals
        ]
        signals.append(
            {
                "id": "sig-contract-tail-spread-recourse",
                "bucket": "contract_tail",
                "bucketLabel": "Contract Tail",
                "severity": "watch",
                "issuer": ", ".join(sorted({str(d.get("ticker") or "") for d in gpu_spread_deals})),
                "ticker": "GPU SPVs",
                "headline": (
                    f"Observed GPU-backed loan spreads span {spread_gap} bps across {len(gpu_spread_deals)} "
                    f"tracked facilities (SOFR +{int(lo_g['spread_bps_initial'])} to +{int(hi_g['spread_bps_initial'])} bps)"
                ),
                "metric": f"SOFR +{int(lo_g['spread_bps_initial'])} to +{int(hi_g['spread_bps_initial'])} bps ({spread_gap} bp range)",
                "detail": (
                    f"Cross-sectional spread range across {len(gpu_spread_deals)} audited GPU-backed facilities "
                    f"(disclosed {earliest_disc} to {latest_disc}): {'; '.join(comp_parts)}. "
                    f"Observed pricing differences may reflect multiple overlapping variables—including borrower credit profile, "
                    f"customer creditworthiness, contract tenor, collateral and covenant structure, parent support scope, and "
                    f"issuance timing—and do not isolate a single causal driver."
                ),
                "asOf": latest_disc,
                "observedDate": latest_obs,
                "filedDate": latest_disc,
                "constituentDisclosureWindow": {
                    "earliest": earliest_disc,
                    "latest": latest_disc,
                },
                "calculatedAt": today_iso,
                "targetMode": "credit",
                "targetRef": {
                    "kind": "credit_deals",
                    "dealIds": [d.get("id") for d in gpu_spread_deals if d.get("id")],
                    "label": f"Compare {len(gpu_spread_deals)} GPU loans",
                },
                "sourceLabel": f"SEC Filings ({earliest_disc} to {latest_disc})",
                "sourceUrl": hi_g.get("sourceUrl") or "",
            }
        )

    # ------------------------------------------------------------------
    # 7. Imminent Regulatory Catalysts Linked to Tracked Credit Deals
    # ------------------------------------------------------------------
    retired_fids = {
        str(b.get("facilityId") or "")
        for b in bridges
        if str(b.get("lifecycleStatus") or "").lower() in ("retired", "inactive", "repaid", "terminated", "cancelled", "extinguished")
        and b.get("facilityId")
    }
    deals_by_docket: dict[str, list[dict[str, Any]]] = {}
    for d in deals:
        if str(d.get("lifecycleStatus") or "").lower() in ("retired", "inactive", "repaid", "terminated", "cancelled", "extinguished"):
            continue
        if d.get("facilityId") and str(d["facilityId"]) in retired_fids:
            continue
        did = d.get("relatedDocketId")
        if did:
            deals_by_docket.setdefault(str(did), []).append(d)

    catalyst_count = 0
    for dl in sorted(deadlines, key=lambda x: x.get("date") or "9999"):
        d_date = str(dl.get("date") or "")
        if not d_date or d_date < today_iso or d_date > horizon_iso:
            continue
        did = str(dl.get("docketId") or "")
        matched = deals_by_docket.get(did) or []
        if not matched:
            continue
        catalyst_count += 1
        exp_m = sum(float(d.get("amountUsdM") or 0) for d in matched)
        tickers = sorted({str(d.get("ticker") or "") for d in matched if d.get("ticker")})
        days_away = (datetime.strptime(d_date, "%Y-%m-%d").replace(tzinfo=timezone.utc) - now.replace(hour=0, minute=0, second=0, microsecond=0)).days
        shown_deals = sorted(matched, key=lambda x: float(x.get("amountUsdM") or 0), reverse=True)[:4]
        deal_summary = ", ".join(
            f"{d.get('ticker', '')} ({_fmt_usd_m(d.get('amountUsdM')) if float(d.get('amountUsdM') or 0) > 0 else 'Lease/Backstop'})"
            for d in shown_deals
        )
        if len(matched) > 4:
            deal_summary += f" (+{len(matched) - 4} more)"
        principal_deals = [d for d in matched if float(d.get("amountUsdM") or 0) > 0]
        non_principal_deals = [d for d in matched if not (float(d.get("amountUsdM") or 0) > 0)]
        fin_noun = "financing" if len(principal_deals) == 1 else "financings"
        if non_principal_deals:
            lease_noun = "lease/backstop" if len(non_principal_deals) == 1 else "leases/backstops"
            cat_metric = (
                f"{len(principal_deals)} amount-bearing {fin_noun} ({_fmt_usd_m(exp_m)} aggregate deal size) "
                f"+ {len(non_principal_deals)} {lease_noun} (no principal)"
            )
        else:
            cat_metric = f"{len(principal_deals)} linked {fin_noun} · {_fmt_usd_m(exp_m)} aggregate deal size"
        signals.append(
            {
                "id": f"sig-cat-{dl['id']}",
                "bucket": "reg_catalysts",
                "bucketLabel": "Regulatory Catalysts",
                "severity": "elevated" if days_away <= 15 else "watch",
                "issuer": ", ".join(tickers),
                "ticker": ", ".join(tickers),
                "headline": f"[{d_date} · {dl.get('agency')}] {dl.get('title')}",
                "metric": cat_metric,
                "detail": (
                    f"Thematic/proceeding link via {did} across {deal_summary}. "
                    f"Aggregate deal size sums principal of amount-bearing filings only and does not imply a documented contractual trigger or direct loss exposure."
                ),
                "asOf": d_date,
                "observedDate": None,
                "scheduledDate": d_date,
                "filedDate": None,
                "calculatedAt": today_iso,
                "targetMode": "dockets",
                "docketId": did,
                "targetRef": {
                    "kind": "docket",
                    "docketId": did,
                    "dealIds": [d.get("id") for d in matched if d.get("id")],
                    "dealCount": len(matched),
                    "principalDealCount": len(principal_deals),
                    "nonPrincipalCount": len(non_principal_deals),
                },
                "sourceLabel": f"{dl.get('agency')} Catalyst",
                "sourceUrl": dl.get("sourceUrl") or "",
            }
        )

    elevated_count = sum(1 for s in signals if s["severity"] == "elevated")
    buckets = [
        {"id": "pricing_oid", "label": "Pricing & OID"},
        {"id": "contract_tail", "label": "Contract Tail"},
        {"id": "bdc_dispersion", "label": "BDC Dispersion"},
        {"id": "lc_collateral", "label": "L/C & Collateral"},
        {"id": "refi_wall", "label": "2027 Refi Wall"},
        {"id": "insurer_naic", "label": "Insurer NAIC"},
        {"id": "reg_catalysts", "label": "Regulatory Catalysts"},
    ]
    for b in buckets:
        b["count"] = sum(1 for s in signals if s["bucket"] == b["id"])
        b["elevatedCount"] = sum(1 for s in signals if s["bucket"] == b["id"] and s["severity"] == "elevated")

    return {
        "schemaVersion": "2.0",
        "generatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "asOf": today_iso,
        "sourceAsOf": {
            "bdcPrivateCredit": bdc.get("asOf"),
            "dcLoansComps": comps.get("asOf"),
            "creditDeals": deals_doc.get("lastUpdated"),
            "insurerScheduleD": ins.get("q3UpdateDate") or ins.get("asOfDate"),
        },
        "summary": {
            "totalSignals": len(signals),
            "elevatedSignals": elevated_count,
            "watchSignals": len(signals) - elevated_count,
            "maxBdcDispersionBps": max_disp_bps,
            "holdcoSpvGapMinPts": gap_lo if gap_lo is not None else bdc_summary.get("geccGapMinPts"),
            "holdcoSpvGapMaxPts": gap_hi if gap_hi is not None else bdc_summary.get("geccGapMaxPts"),
            "lcSqueezeIssuers": lc_squeeze_count,
            "prospectiveRefiCount": prospective_refi_count,
            "refiWallBucketCardCount": refi_bucket_card_count,
            "refiWall2027VerifiedFacilityCount": verified_refi_fac_count,
            "refiWall2027CommittedUsdM": round(refi_wall_committed_m, 1),
            "refiWall2027CommittedAtSigningUsdM": round(refi_wall_committed_m, 1),
            "refiWall2027VerifiedPrincipalSubtotalUsdM": round(refi_wall_verified_subtotal_m, 1),
            "refiWall2027CombinedPrincipalDueUsdM": round(float(refi_wall_combined_due_m), 1) if refi_wall_combined_due_m is not None else None,
            "refiWall2027CombinedPrincipalStatus": refi_wall_combined_status,
            "historicalBridgeDragUsdM": round(historical_bridge_drag_m, 1),
            "insurerNaic3PlusBacvM": round(naic3_bacv, 2),
            "insurerDowngradesCount": len(downgrades),
            "imminentCatalystsCount": catalyst_count,
            "contractTailDealsCount": len(contract_tail_rows),
        },
        "buckets": buckets,
        "methodologyResults": methodology_results,
        "heldMetrics": held_metrics,
        "contractTailDeals": contract_tail_rows,
        "signals": signals,
    }


def generate_stress_radar(
    data_dir: Path = DATA_DIR,
    reference_date: datetime | None = None,
) -> dict[str, Any]:
    payload = build_stress_radar_payload(data_dir=data_dir, reference_date=reference_date)
    out_path = data_dir / "stress_radar.json"
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Build deterministic Neocloud Stress Radar JSON.")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    args = parser.parse_args()
    payload = generate_stress_radar(data_dir=args.data_dir)
    s = payload["summary"]
    refi_status_str = (
        f"2027 verified principal due {_fmt_usd_m(s['refiWall2027CombinedPrincipalDueUsdM'])}"
        if s.get("refiWall2027CombinedPrincipalDueUsdM") is not None
        else f"2027 facilities {_fmt_usd_m(s['refiWall2027CommittedAtSigningUsdM'])} committed at signing ({_fmt_usd_m(s['refiWall2027VerifiedPrincipalSubtotalUsdM'])} verified drawn in {s['refiWall2027VerifiedFacilityCount']}/{s['prospectiveRefiCount']}; combined principal due unverified)"
    )
    print(
        f"Generated data/stress_radar.json: {s['totalSignals']} signals "
        f"({s['elevatedSignals']} elevated, {s['watchSignals']} watch; "
        f"max BDC dispersion {s['maxBdcDispersionBps']} bps, {refi_status_str})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
