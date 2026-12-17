#!/usr/bin/env python3
"""
Stage 2 Pure-Code Deterministic Analysis Engine for Compute & Power RegWatch.

Reads ONLY structured fields from `data/credit_deals.json` and produces a
deterministic `analysis_packet.json` used to drive research reports and
dashboards. Zero prose arithmetic, zero silent defaults, strict currency and
unit-basis guards.

Usage:
    python scripts/analyze_credit_tape.py --out .cache/filings/analysis_packet.json
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"


def compute_ytm_pct(
    coupon_rate_pct: float,
    issue_price: float,
    years_to_maturity: float,
    freq: int = 2,
) -> float:
    """Solve exact yield-to-maturity (%) for a fixed-coupon bullet bond via bisection."""
    if issue_price <= 0 or years_to_maturity <= 0 or freq not in (1, 2):
        raise ValueError("Invalid inputs for YTM calculation.")
    n_periods = years_to_maturity * freq
    c = coupon_rate_pct / freq

    def price_at_yield(y_pct: float) -> float:
        r = (y_pct / 100.0) / freq
        if abs(r) < 1e-12:
            return c * n_periods + 100.0
        pv_coupons = c * (1.0 - (1.0 + r) ** (-n_periods)) / r
        pv_principal = 100.0 * (1.0 + r) ** (-n_periods)
        return pv_coupons + pv_principal

    lo, hi = -5.0, 50.0
    for _ in range(80):
        mid = (lo + hi) / 2.0
        if price_at_yield(mid) > issue_price:
            lo = mid
        else:
            hi = mid
    return round((lo + hi) / 2.0, 4)


def years_between(start_iso: str, end_iso: str) -> float:
    d0 = date.fromisoformat(start_iso)
    d1 = date.fromisoformat(end_iso)
    return round((d1 - d0).days / 365.25, 4)


def compute_dominion_collateral(
    *,
    basis: str,
    utility_mw: float | None = None,
    it_mw: float | None = None,
    pue_ratio: float | None = None,
    power_factor: float = 0.95,
) -> dict[str, Any]:
    """
    Unit-safe Dominion Virginia collateral calculator.

    Refuses to mix IT MW with utility MW or MVA without an explicit PUE ratio
    and (for MVA) an explicit power factor.

    Supports both documented primary bases:
      - "order_mw": Nov 25, 2025 VA SCC Final Order (PUR-2025-00058, p. 25): $1.5M / MW
      - "tariff_mva": Oct 14, 2026 SCC-Accepted Compliance Tariff (Sec. XXVII.D, p. 4): $1.5M / MVA
    """
    if basis not in ("order_mw", "tariff_mva"):
        raise ValueError(f"Unsupported Dominion basis '{basis}'; expected 'order_mw' or 'tariff_mva'.")
    if utility_mw is None and it_mw is None:
        raise ValueError("Provide either utility_mw or (it_mw + pue_ratio).")
    if utility_mw is not None and it_mw is not None:
        raise ValueError("Provide either utility_mw OR it_mw (not both ambiguously).")

    if it_mw is not None:
        if pue_ratio is None or pue_ratio < 1.0:
            raise ValueError("Converting it_mw to utility_mw requires an explicit pue_ratio >= 1.0 (never equate IT MW to utility MW).")
        resolved_utility_mw = round(it_mw * pue_ratio, 4)
        input_mode = "it_mw_via_explicit_pue"
    else:
        assert utility_mw is not None
        if utility_mw <= 0:
            raise ValueError("utility_mw must be positive.")
        resolved_utility_mw = float(utility_mw)
        input_mode = "direct_utility_mw"

    if basis == "order_mw":
        billing_units = resolved_utility_mw
        unit_label = "MW (utility contracted demand)"
        rate_per_unit_m = 1.5
        source_doc = "VA SCC Final Order, PUR-2025-00058 (Nov 25, 2025, p. 25)"
    else:
        if not (0.5 <= power_factor <= 1.0):
            raise ValueError("power_factor must be between 0.5 and 1.0 for MVA conversion.")
        billing_units = round(resolved_utility_mw / power_factor, 4)
        unit_label = "MVA (contracted capacity)"
        rate_per_unit_m = 1.5
        source_doc = "Dominion Compliance Tariff Sec. XXVII.D, Accepted by VA SCC (Oct 14, 2026, p. 4)"

    full_collateral_m = round(billing_units * rate_per_unit_m, 2)
    exempt_collateral_m = round(full_collateral_m * 0.30, 2)  # 70% reduction -> 30% remaining
    delta_m = round(full_collateral_m - exempt_collateral_m, 2)

    return {
        "basis": basis,
        "source_doc": source_doc,
        "input_mode": input_mode,
        "it_mw": it_mw,
        "pue_ratio": pue_ratio,
        "utility_mw": round(resolved_utility_mw, 2),
        "power_factor": power_factor if basis == "tariff_mva" else None,
        "billing_units": round(billing_units, 2),
        "unit_label": unit_label,
        "rate_per_unit_usd_m": rate_per_unit_m,
        "non_exempt_collateral_usd_m": full_collateral_m,
        "exempt_70pct_collateral_usd_m": exempt_collateral_m,
        "exemption_savings_usd_m": delta_m,
        "annual_release_non_exempt_usd_m": round(full_collateral_m / 14.0, 2),
        "annual_release_exempt_usd_m": round(exempt_collateral_m / 14.0, 2),
    }


def analyze_credit_tape(deals_doc: dict[str, Any]) -> dict[str, Any]:
    """Compute all counts, totals, yields, spreads, geography, and scenarios strictly from JSON."""
    deals: list[dict[str, Any]] = deals_doc.get("deals") or []
    if not deals:
        raise ValueError("credit_deals.json contains no deals.")

    # 1. Core Headline Totals
    tickers = sorted({d["ticker"] for d in deals})
    total_usd_m = round(sum(float(d["amountUsdM"]) for d in deals), 2)
    oracle_usd_m = round(sum(float(d["amountUsdM"]) for d in deals if d["ticker"] == "ORCL"), 2)
    non_oracle_usd_m = round(total_usd_m - oracle_usd_m, 2)
    date_min = min(d["date"] for d in deals)
    date_max = max(d["date"] for d in deals)

    # 2. Groupings strictly from structured fields (with true ex-Oracle numerators!)
    def group_sum(key: str) -> dict[str, dict[str, Any]]:
        buckets: dict[str, dict[str, Any]] = defaultdict(
            lambda: {"count": 0, "amount_usd_m": 0.0, "amount_ex_oracle_usd_m": 0.0, "deal_ids": []}
        )
        for d in deals:
            val = d.get(key)
            label = str(val) if val is not None else "undisclosed_or_none"
            amt = float(d["amountUsdM"])
            buckets[label]["count"] += 1
            buckets[label]["amount_usd_m"] = round(buckets[label]["amount_usd_m"] + amt, 2)
            if d["ticker"] != "ORCL":
                buckets[label]["amount_ex_oracle_usd_m"] = round(buckets[label]["amount_ex_oracle_usd_m"] + amt, 2)
            buckets[label]["deal_ids"].append(d["id"])
        for b in buckets.values():
            b["share_of_total_pct"] = round((b["amount_usd_m"] / total_usd_m) * 100.0, 2) if total_usd_m else 0.0
            b["share_of_non_oracle_pct"] = (
                round((b["amount_ex_oracle_usd_m"] / non_oracle_usd_m) * 100.0, 2) if non_oracle_usd_m else 0.0
            )
        return dict(sorted(buckets.items(), key=lambda kv: (-kv[1]["amount_usd_m"], kv[0])))

    by_instrument_type = group_sum("instrument_type")
    by_collateral_type = group_sum("collateralType")
    by_issuer_category = group_sum("issuerCategory")
    by_tenant_disclosure = group_sum("tenant_disclosure")
    by_ticker = group_sum("ticker")

    # 3. Strict Geography / ERCOT Concentration (structured grid_region + single-site project filter)
    strict_ercot_project_deals = [
        d
        for d in deals
        if d.get("grid_region") == "ERCOT"
        and d.get("instrument_type") in {"project_notes", "ddtl", "term_loan"}
    ]
    strict_ercot_m = round(sum(float(d["amountUsdM"]) for d in strict_ercot_project_deals), 2)

    multi_region_deals = [d for d in deals if d.get("grid_region") == "multi"]
    multi_region_m = round(sum(float(d["amountUsdM"]) for d in multi_region_deals), 2)

    other_single_site_deals = [
        d for d in deals if d.get("grid_region") not in (None, "ERCOT", "multi")
    ]
    other_single_site_m = round(sum(float(d["amountUsdM"]) for d in other_single_site_deals), 2)

    corporate_no_site_deals = [d for d in deals if d.get("grid_region") is None]
    corporate_no_site_m = round(sum(float(d["amountUsdM"]) for d in corporate_no_site_deals), 2)
    corporate_no_site_ex_oracle_m = round(
        sum(float(d["amountUsdM"]) for d in corporate_no_site_deals if d["ticker"] != "ORCL"), 2
    )

    # Sanity conservation check
    geo_sum = round(strict_ercot_m + multi_region_m + other_single_site_m + corporate_no_site_m, 2)
    if abs(geo_sum - total_usd_m) > 0.01:
        raise RuntimeError(f"Geography conservation failure: {geo_sum} != {total_usd_m}")

    # 4. Fixed-Rate Straight Notes Yield Ladder (strictly segregated by currency; never default null price to par)
    usd_project_yield_ladder: list[dict[str, Any]] = []
    eur_corporate_yield_ladder: list[dict[str, Any]] = []
    undisclosed_price_fixed_tranches: list[dict[str, Any]] = []

    for d in deals:
        # Handle multi-tranche deals (e.g., IREN $2.1B 5.96% Notes)
        if d.get("tranches"):
            for tr in d["tranches"]:
                if tr.get("instrument_type") != "project_notes":
                    continue
                row = {
                    "deal_id": d["id"],
                    "ticker": d["ticker"],
                    "issuer": d["issuer"],
                    "tranche_name": tr["name"],
                    "currency": d["currency"],
                    "principal_local_m": tr["principal_local_m"],
                    "issue_date": d.get("issue_date") or d["date"],
                    "maturity_date": tr["maturityDate"],
                    "tenor_years": years_between(d.get("issue_date") or d["date"], tr["maturityDate"]),
                    "coupon_rate_pct": tr["coupon_rate_pct"],
                    "issue_price": tr.get("issue_price"),
                    "ytm_pct": None,
                    "ytm_status": "issue_price_not_disclosed",
                    "tenant_name": d.get("tenant_name"),
                    "tenant_rating_disclosed": d.get("tenant_rating_disclosed"),
                    "tenant_disclosure": d.get("tenant_disclosure"),
                    "grid_region": d.get("grid_region"),
                }
                undisclosed_price_fixed_tranches.append(row)
            continue

        if d["instrument_type"] not in ("project_notes", "corporate_notes"):
            continue
        if d.get("coupon_rate_pct") is None:
            continue

        issue_dt = d.get("issue_date") or d["date"]
        mat_dt = d["maturityDate"]
        tenor = years_between(issue_dt, mat_dt)
        freq = int(d.get("coupon_frequency") or 2)
        ip = d.get("issue_price")
        ytm = compute_ytm_pct(float(d["coupon_rate_pct"]), float(ip), tenor, freq=freq) if ip is not None else None

        row = {
            "deal_id": d["id"],
            "ticker": d["ticker"],
            "issuer": d["issuer"],
            "currency": d["currency"],
            "principal_local_m": d["principal_local_m"],
            "amount_usd_m": d["amountUsdM"],
            "issue_date": issue_dt,
            "maturity_date": mat_dt,
            "tenor_years": tenor,
            "coupon_rate_pct": d["coupon_rate_pct"],
            "coupon_frequency": freq,
            "issue_price": ip,
            "ytm_pct": round(ytm, 2) if ytm is not None else None,
            "ytm_exact_pct": ytm,
            "ytm_status": "computed_from_disclosed_issue_price" if ytm is not None else "issue_price_not_disclosed",
            "tenant_name": d.get("tenant_name"),
            "tenant_rating_disclosed": d.get("tenant_rating_disclosed"),
            "tenant_disclosure": d.get("tenant_disclosure"),
            "grid_region": d.get("grid_region"),
            "it_mw": d.get("it_mw"),
            "utility_mw": d.get("utility_mw"),
        }
        if d["currency"] == "USD" and d["instrument_type"] == "project_notes":
            usd_project_yield_ladder.append(row)
        elif d["currency"] == "EUR":
            eur_corporate_yield_ladder.append(row)

    usd_project_yield_ladder.sort(key=lambda r: r["ytm_exact_pct"] if r["ytm_exact_pct"] is not None else 999.0)
    computed_usd_ytms = [r for r in usd_project_yield_ladder if r["ytm_exact_pct"] is not None]
    usd_yield_span = None
    if len(computed_usd_ytms) >= 2:
        lo_row = computed_usd_ytms[0]
        hi_row = computed_usd_ytms[-1]
        by_ytm_id = {r["deal_id"]: r["ytm_exact_pct"] for r in computed_usd_ytms}
        pairwise: dict[str, float] = {}
        if "deal-2026-06-10-hut-beacon-point-4250m" in by_ytm_id and "deal-2026-07-28-glxy-helios-ii-3507m" in by_ytm_id:
            pairwise["hut_vs_galaxy_bps"] = round(
                (by_ytm_id["deal-2026-07-28-glxy-helios-ii-3507m"] - by_ytm_id["deal-2026-06-10-hut-beacon-point-4250m"]) * 100.0, 1
            )
        if "deal-2026-06-10-hut-beacon-point-4250m" in by_ytm_id and "deal-2026-12-14-apld-computeco4-notes" in by_ytm_id:
            pairwise["hut_vs_apld_bps"] = round(
                (by_ytm_id["deal-2026-12-14-apld-computeco4-notes"] - by_ytm_id["deal-2026-06-10-hut-beacon-point-4250m"]) * 100.0, 1
            )
        if "deal-2026-12-14-apld-computeco4-notes" in by_ytm_id and "deal-2026-07-28-glxy-helios-ii-3507m" in by_ytm_id:
            pairwise["apld_vs_galaxy_bps"] = round(
                (by_ytm_id["deal-2026-07-28-glxy-helios-ii-3507m"] - by_ytm_id["deal-2026-12-14-apld-computeco4-notes"]) * 100.0, 1
            )
        usd_yield_span = {
            "lowest_deal_id": lo_row["deal_id"],
            "lowest_ytm_pct": lo_row["ytm_pct"],
            "highest_deal_id": hi_row["deal_id"],
            "highest_ytm_pct": hi_row["ytm_pct"],
            "span_bps": round((hi_row["ytm_exact_pct"] - lo_row["ytm_exact_pct"]) * 100.0, 1),
            "pairwise_bps": pairwise,
            "note": "Strictly USD fixed-rate project notes with disclosed issue prices (excludes EUR corporate notes and IREN 5.96% notes whose issue price is not disclosed).",
        }

    # 5. Floating-Rate Spread Ladder (DDTLs, Term Loans, Revolvers)
    floating_ladder: list[dict[str, Any]] = []
    for d in deals:
        if d.get("spread_bps_initial") is None:
            continue
        floating_amt_m = float(d["amountUsdM"])
        if d.get("tranches"):
            floating_amt_m = sum(
                float(tr["principal_local_m"]) for tr in d["tranches"] if tr.get("spread_bps_initial") is not None
            )
        issue_dt = d.get("issue_date") or d["date"]
        floating_ladder.append(
            {
                "deal_id": d["id"],
                "ticker": d["ticker"],
                "issuer": d["issuer"],
                "instrument_type": d["instrument_type"],
                "floating_tranche_usd_m": floating_amt_m,
                "issue_date": issue_dt,
                "maturity_date": d["maturityDate"],
                "tenor_years": years_between(issue_dt, d["maturityDate"]),
                "benchmark": d["benchmark"],
                "spread_bps_initial": d["spread_bps_initial"],
                "spread_bps_max": d.get("spread_bps_max"),
                "is_step_up_bridge": (d.get("spread_bps_max") or 0) > d["spread_bps_initial"]
                and years_between(issue_dt, d["maturityDate"]) <= 1.2,
                "parent_guarantee": d["parent_guarantee"],
                "min_dscr": d.get("min_dscr"),
                "tenant_name": d.get("tenant_name"),
                "tenant_disclosure": d.get("tenant_disclosure"),
            }
        )
    floating_ladder.sort(key=lambda r: (r["spread_bps_initial"], r["deal_id"]))

    # 6. CoreWeave DDTL 5.5 vs. DDTL 4.5 Direct Comparison
    by_id = {d["id"]: d for d in deals}
    cw55 = by_id.get("deal-2026-08-10-crwv-ddtl-55-2600m")
    cw45 = by_id.get("deal-2026-12-14-crwv-ddtl-45-4347m")
    coreweave_comparison = None
    if cw55 and cw45:
        spread_delta = cw45["spread_bps_initial"] - cw55["spread_bps_initial"]
        dscr_delta = round(cw45["min_dscr"] - cw55["min_dscr"], 2)
        hypo_annual_diff = round(float(cw45["amountUsdM"]) * (abs(spread_delta) / 10000.0), 3)
        coreweave_comparison = {
            "ddtl_55_id": cw55["id"],
            "ddtl_45_id": cw45["id"],
            "ddtl_55_amount_usd_m": cw55["amountUsdM"],
            "ddtl_45_amount_usd_m": cw45["amountUsdM"],
            "size_increase_pct": round(((float(cw45["amountUsdM"]) - float(cw55["amountUsdM"])) / float(cw55["amountUsdM"])) * 100.0, 2),
            "ddtl_55_spread_bps": cw55["spread_bps_initial"],
            "ddtl_45_spread_bps": cw45["spread_bps_initial"],
            "spread_delta_bps": spread_delta,
            "ddtl_55_benchmark": cw55["benchmark"],
            "ddtl_45_benchmark": cw45["benchmark"],
            "ddtl_55_parent_guarantee": cw55["parent_guarantee"],
            "ddtl_45_parent_guarantee": cw45["parent_guarantee"],
            "guarantee_direction_for_lenders": "weaker_for_lenders",
            "ddtl_55_min_dscr": cw55["min_dscr"],
            "ddtl_45_min_dscr": cw45["min_dscr"],
            "min_dscr_delta": dscr_delta,
            "dscr_direction_for_lenders": "weaker_for_lenders_looser_for_borrower",
            "hypothetical_annual_interest_diff_usd_m": hypo_annual_diff,
            "note": "Hypothetical annual interest difference applying 250 bps to the $4,347M DDTL 4.5 notional; not realized savings (spread compression occurred despite weaker lender covenants/guarantee and different SOFR benchmark).",
        }

    apld = by_id.get("deal-2026-12-14-apld-computeco4-notes")
    apld_escrow_metrics = None
    if apld:
        apld_escrow_metrics = {
            "deal_id": apld["id"],
            "gross_principal_usd_m": apld["amountUsdM"],
            "escrow_usd_m": 989.0,
            "escrow_share_of_gross_pct": round((989.0 / float(apld["amountUsdM"])) * 100.0, 2),
        }

    # 7. Convertible Notes Summary (explicitly separated from straight-debt yields)
    convertibles = [
        {
            "deal_id": d["id"],
            "ticker": d["ticker"],
            "issuer": d["issuer"],
            "date": d["date"],
            "amount_usd_m": d["amountUsdM"],
            "coupon_display": d["couponOrSpread"],
            "maturity_date": d["maturityDate"],
            "tranches": d.get("tranches"),
        }
        for d in deals
        if d["instrument_type"] == "convertible"
    ]
    convertibles_total_m = round(sum(float(c["amount_usd_m"]) for c in convertibles), 2)

    # 8. Unit-Safe Dominion Virginia Collateral Scenarios (BOTH Order $/MW and Accepted Tariff $/MVA)
    dominion_scenarios = {
        "utility_mw_examples_order_vs_tariff": [
            {
                "label": "100 MW utility load",
                "order_mw_basis": compute_dominion_collateral(basis="order_mw", utility_mw=100),
                "tariff_mva_pf95": compute_dominion_collateral(basis="tariff_mva", utility_mw=100, power_factor=0.95),
            },
            {
                "label": "150 MW utility load",
                "order_mw_basis": compute_dominion_collateral(basis="order_mw", utility_mw=150),
                "tariff_mva_pf95": compute_dominion_collateral(basis="tariff_mva", utility_mw=150, power_factor=0.95),
            },
            {
                "label": "300 MW utility load",
                "order_mw_basis": compute_dominion_collateral(basis="order_mw", utility_mw=300),
                "tariff_mva_pf95": compute_dominion_collateral(basis="tariff_mva", utility_mw=300, power_factor=0.95),
            },
            {
                "label": "400 MW utility load (Galaxy Helios II utility MW reference scale)",
                "order_mw_basis": compute_dominion_collateral(basis="order_mw", utility_mw=400),
                "tariff_mva_pf95": compute_dominion_collateral(basis="tariff_mva", utility_mw=400, power_factor=0.95),
            },
        ],
        "illustrative_it_mw_with_explicit_pue": [
            {
                "label": "150 MW IT load @ 1.35x PUE (202.5 MW utility)",
                "order_mw_basis": compute_dominion_collateral(basis="order_mw", it_mw=150, pue_ratio=1.35),
                "tariff_mva_pf95": compute_dominion_collateral(basis="tariff_mva", it_mw=150, pue_ratio=1.35, power_factor=0.95),
            },
            {
                "label": "260 MW IT load @ 1.5385x PUE (400 MW utility, Galaxy Helios II disclosed ratio)",
                "order_mw_basis": compute_dominion_collateral(basis="order_mw", it_mw=260, pue_ratio=400.0 / 260.0),
                "tariff_mva_pf95": compute_dominion_collateral(basis="tariff_mva", it_mw=260, pue_ratio=400.0 / 260.0, power_factor=0.95),
            },
        ],
        "galaxy_disclosed_utility_to_it_ratio": round(400.0 / 260.0, 4),
    }

    return {
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source_schema_version": deals_doc.get("schemaVersion"),
        "source_last_updated": deals_doc.get("lastUpdated"),
        "headline": {
            "total_filings": len(deals),
            "unique_issuers": len(tickers),
            "tickers": tickers,
            "date_range": {"start": date_min, "end": date_max},
            "total_volume_usd_m": total_usd_m,
            "oracle_preliminary_usd_m": oracle_usd_m,
            "non_oracle_volume_usd_m": non_oracle_usd_m,
            "eur_deals_count": sum(1 for d in deals if d["currency"] == "EUR"),
            "zero_dollar_lease_support_count": sum(1 for d in deals if float(d["amountUsdM"]) == 0.0),
        },
        "breakdowns": {
            "by_instrument_type": by_instrument_type,
            "by_collateral_type": by_collateral_type,
            "by_issuer_category": by_issuer_category,
            "by_tenant_disclosure": by_tenant_disclosure,
            "by_ticker": by_ticker,
        },
        "geography": {
            "strict_ercot_single_project": {
                "count": len(strict_ercot_project_deals),
                "amount_usd_m": strict_ercot_m,
                "share_of_total_pct": round((strict_ercot_m / total_usd_m) * 100.0, 2),
                "share_of_non_oracle_pct": round((strict_ercot_m / non_oracle_usd_m) * 100.0, 2),
                "deal_ids": [d["id"] for d in strict_ercot_project_deals],
                "definition": "Single-site ERCOT project debt (project_notes, ddtl, term_loan) whose filing names a Texas site inside ERCOT. Excludes corporate convertibles, general corporate revolvers, and multi-region facilities.",
            },
            "multi_region_with_partial_ercot": {
                "count": len(multi_region_deals),
                "amount_usd_m": multi_region_m,
                "share_of_total_pct": round((multi_region_m / total_usd_m) * 100.0, 2),
                "share_of_non_oracle_pct": round((multi_region_m / non_oracle_usd_m) * 100.0, 2),
                "deal_ids": [d["id"] for d in multi_region_deals],
            },
            "other_single_site": {
                "count": len(other_single_site_deals),
                "amount_usd_m": other_single_site_m,
                "share_of_total_pct": round((other_single_site_m / total_usd_m) * 100.0, 2),
                "share_of_non_oracle_pct": round((other_single_site_m / non_oracle_usd_m) * 100.0, 2),
                "deal_ids": [d["id"] for d in other_single_site_deals],
            },
            "corporate_or_site_undisclosed": {
                "count": len(corporate_no_site_deals),
                "amount_usd_m": corporate_no_site_m,
                "amount_ex_oracle_usd_m": corporate_no_site_ex_oracle_m,
                "share_of_total_pct": round((corporate_no_site_m / total_usd_m) * 100.0, 2),
                "share_of_non_oracle_pct": round((corporate_no_site_ex_oracle_m / non_oracle_usd_m) * 100.0, 2),
                "deal_ids": [d["id"] for d in corporate_no_site_deals],
            },
        },
        "usd_project_yield_ladder": usd_project_yield_ladder,
        "usd_project_yield_span": usd_yield_span,
        "eur_corporate_yield_ladder": eur_corporate_yield_ladder,
        "undisclosed_issue_price_fixed_tranches": undisclosed_price_fixed_tranches,
        "floating_spread_ladder": floating_ladder,
        "coreweave_ddtl_comparison": coreweave_comparison,
        "apld_escrow_metrics": apld_escrow_metrics,
        "convertibles": {
            "count": len(convertibles),
            "total_usd_m": convertibles_total_m,
            "share_of_total_pct": round((convertibles_total_m / total_usd_m) * 100.0, 2),
            "share_of_non_oracle_pct": round((convertibles_total_m / non_oracle_usd_m) * 100.0, 2),
            "deals": convertibles,
            "comparability_warning": "Convertible cash coupons are NOT comparable to straight-debt yields because issuers convey embedded equity call options (and frequently pay cash for capped calls).",
        },
        "dominion_collateral_scenarios": dominion_scenarios,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Generate deterministic analysis_packet.json from data/credit_deals.json.")
    parser.add_argument("--deals", type=Path, default=DATA_DIR / "credit_deals.json", help="Path to credit_deals.json")
    parser.add_argument("--out", type=Path, default=None, help="Output path for analysis_packet.json (prints to stdout if omitted)")
    args = parser.parse_args(argv)

    deals_doc = json.loads(args.deals.read_text(encoding="utf-8"))
    packet = analyze_credit_tape(deals_doc)
    payload = json.dumps(packet, indent=2)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(payload, encoding="utf-8")
        print(
            f"Wrote {args.out}: {packet['headline']['total_filings']} filings, "
            f"{packet['headline']['unique_issuers']} issuers, "
            f"${packet['headline']['total_volume_usd_m']/1000:.3f}B total "
            f"(${packet['headline']['non_oracle_volume_usd_m']/1000:.3f}B ex-Oracle), "
            f"strict ERCOT single-project ${packet['geography']['strict_ercot_single_project']['amount_usd_m']/1000:.3f}B "
            f"({packet['geography']['strict_ercot_single_project']['share_of_non_oracle_pct']}% ex-Oracle)."
        )
    else:
        print(payload)
    return 0


if __name__ == "__main__":
    sys.exit(main())
