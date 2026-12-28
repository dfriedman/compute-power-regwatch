#!/usr/bin/env python3
"""
Compute & Power RegWatch — Powered-Shell Liquidity Waterfall, L/C Squeeze &
Bridge-to-144A Project Finance Model (v2.0 — Post Stage 3.5 Red-Team Hardening).

Python 3.11 Standard Library Only.

Reads primary-filing datasets directly from:
  - data/dc_loans_comps.json   (9 public DC issuers, $98.1B debt, bank revolvers, 2026 bridges)
  - data/credit_deals.json     (30 SEC EDGAR AI-infra financings, USD-only takeout medians, $/IT MW debt)

Key Institutional Modeling Invariants:
  1. Unit Integrity: Strictly separates Critical IT MW (CapEx, NNN lease rent) from Gross Contracted
     Utility MW (criticalItMw * pue -> MVA, utility tariff collateral, AEP Ohio floor, ERCOT security).
  2. Debt-per-MW vs. CapEx-per-MW: Labels $12.07M/IT MW accurately as Filing Median SPV Debt/IT MW;
     defaults Turnkey AI-HPC Dev CapEx to $16.0M/IT MW (at 75% LTC = $12.0M/IT MW debt).
  3. Clean Cost-of-Debt vs. Equity Yield: Excludes imputed equity opportunity cost from allInDebtCostPct;
     funds OID + bridge drag + escrow negative carry from sponsor equity; models mandatory SPV amortization
     in both Cash DSCR and Stabilized Yr-1 Cash-on-Cost Equity Yield.
  4. Filing Fidelity: Defaults headroomBasis to "covenant_capped" (capturing WULF's $150M pre-commencement
     cap); applies IRM's $12.3M revolver-counted L/C rule; separates CORZ's $500M L/C facility from its
     $100M cash revolver; enforces USD-only takeout medians via per-deal YTM; enforces GLXY Helios I's
     2.5% SOFR floor with no invented OID; separates GLXY "no_revolver" from "exhausted".

Usage:
  python scripts/model_powered_shell.py --issuer APLD --jurisdiction va_dominion --mw 150 --sweep-issuers
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import statistics
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent

JURISDICTION_META: list[dict[str, Any]] = [
    {
        "id": "va_dominion",
        "region": "US",
        "shortName": "Virginia (Dominion)",
        "fullName": "Virginia — Dominion Energy GS-5 & Sec. XXVII (PJM)",
        "regulator": "VA SCC",
        "docket": "PUR-2025-00058",
        "docketId": "va-scc-pur-2025-00058-dominion-gs5",
        "legalStatus": "Adopted (eff. Jan 1, 2027)",
        "isProposed": False,
        "collateralFormulaStatus": "quantified",
        "thresholdMw": 25.0,
        "currency": "USD",
        "sourceName": "VA SCC Tariff — Sec. XXVII Collateral (PDF p. 4)",
        "sourceUrl": "https://www.scc.virginia.gov/docketsearch/DOCS/8f5h01%21.PDF#page=4",
    },
    {
        "id": "tx_ercot",
        "region": "US",
        "shortName": "Texas (ERCOT)",
        "fullName": "Texas — ERCOT / PUCT Large Load Security (16 TAC §25.194)",
        "regulator": "PUCT / ERCOT",
        "docket": "PUCT 58481 / 16 TAC §25.194",
        "docketId": "puct-58481-ercot-large-load-sb6",
        "legalStatus": "Adopted (Oct 2, 2026)",
        "isProposed": False,
        "collateralFormulaStatus": "quantified",
        "thresholdMw": 75.0,
        "currency": "USD",
        "sourceName": "Texas Register (16 TAC §25.194)",
        "sourceUrl": "https://www.sos.texas.gov/sites/default/files/register/issue-edd7a0be-2026-10-02/html/October22026/Adopted%20Rules/16.ECONOMIC%20REGULATION.html#66",
    },
    {
        "id": "oh_aep",
        "region": "US",
        "shortName": "Ohio (AEP Ohio)",
        "fullName": "Ohio — AEP Ohio Schedule DCT (Sheets 223-1 to 223-8)",
        "regulator": "PUCO",
        "docket": "24-0508-EL-ATA",
        "docketId": "oh-puco-24-0508-aep-datacenter-tariff",
        "legalStatus": "In Force · Under Appeal",
        "isProposed": False,
        "collateralFormulaStatus": "quantified",
        "thresholdMw": 25.0,
        "currency": "USD",
        "sourceName": "AEP Ohio Tariff Book (Schedule DCT, Sheets 223-1 to 223-8)",
        "sourceUrl": "https://www.aepohio.com/lib/docs/ratesandtariffs/Ohio/December_2026_Ohio_Power_Tariff_Book.pdf#page=116",
    },
    {
        "id": "or_pge",
        "region": "US",
        "shortName": "Oregon (PGE Sch. 96)",
        "fullName": "Oregon — PGE Schedule 96 / POWER Act (HB 3546)",
        "regulator": "OPUC",
        "docket": "UM 2377 / HB 3546",
        "docketId": "or-opuc-um2377-hb3546-power-act",
        "legalStatus": "Adopted (PGE) · Pending (PacifiCorp)",
        "isProposed": False,
        "collateralFormulaStatus": "unquantified_security",
        "collateralStatusNote": "HB 3546 / Schedule 96 sets customer-specific credit and security terms by individual contract; primary OPUC release does not state a uniform $/MW collateral formula. Do NOT treat as $0.",
        "thresholdMw": 20.0,
        "currency": "USD",
        "sourceName": "OPUC Release PR-202609 (PDF)",
        "sourceUrl": "https://www.oregon.gov/puc/news-events/Documents/PR-202609.pdf",
    },
    {
        "id": "wi_we_energies",
        "region": "US",
        "shortName": "Wisconsin (We Energies)",
        "fullName": "Wisconsin — We Energies Very Large Customer (VLC) Tariff",
        "regulator": "PSCW",
        "docket": "6630-TE-113",
        "docketId": "wi-pscw-6630-te-113-we-energies-vlc",
        "legalStatus": "Adopted (May 2026 Final Order · Under Court Challenge)",
        "isProposed": False,
        "collateralFormulaStatus": "unquantified_security",
        "collateralStatusNote": "PSCW 6630-TE-113 May 2026 Final Order imposed financial security / collateral requirements (challenged in court by Oracle), but the tariff formula is not yet extracted from the final compliance tariff into this model. Do NOT treat as $0.",
        "thresholdMw": 100.0,
        "currency": "USD",
        "sourceName": "PSCW Press Release (Apr 24, 2026)",
        "sourceUrl": "https://psc.wi.gov/Documents/PressReleases/04.24.2026PressRelease.PDF",
    },
    {
        "id": "uk_ofgem",
        "region": "UK",
        "shortName": "Great Britain (Ofgem)",
        "fullName": "Great Britain — Ofgem Proposed Curate Option 1A (DCCF)",
        "regulator": "Ofgem",
        "docket": "Demand Connections Reform (Curate)",
        "docketId": "uk-ofgem-demand-connections-curate",
        "legalStatus": "Proposed · Awaiting Decision",
        "isProposed": True,
        "collateralFormulaStatus": "quantified",
        "thresholdMw": 40.0,
        "currency": "GBP",
        "sourceName": "Ofgem Curate Consultation PDF (p. 6)",
        "sourceUrl": "https://www.ofgem.gov.uk/sites/default/files/2026-07/Proposed-data-centre-connection-reforms-curate-consultation-document.pdf#page=6",
    },
]

JURISDICTION_BY_ID: dict[str, dict[str, Any]] = {j["id"]: j for j in JURISDICTION_META}

# Verified primary-filing revolver structural rules & covenant caps (SEC 10-Q / 8-K)
ISSUER_COVENANT_CAPS: dict[str, dict[str, Any]] = {
    "WULF": {
        "preCommencementCapM": 150.0,
        "committedUtilityCollatM": 395.3,  # Stage 4 [N3]: Q3 10-Q Note 3 ($270.2M rem. LOA through Q3 2028 + $125.1M amended SA)
        "accordionM": 150.0,
        "note": "Oct 23, 2026 8-K & Q3 10-Q Note 3: pre-commencement cap lifted from $75M to $150M ($75.8M pre-commit headroom; +$150M accordion). Note 3 also discloses up to $395.3M further KY Power Muskie collateral ($270.2M rem. LOA through Q3 2028, which may be met via parent guaranty, + $125.1M amended SA contingent on Kentucky regulator approval), reducing earmark-adjusted free headroom to $0M.",
    },
    "CIFR": {
        "preCommencementCapM": 50.0,
        "accordionM": 50.0,
        "note": "Mar 23, 2026 8-K: total availability capped at $50M prior to Stabilization Date (equals L/C sublimit); $100M–$200M min liquidity; $3.0B mkt-cap borrowing gate (+$50M accordion).",
    },
    "HUT": {
        "preCommencementCapM": None,
        "minLiquidityTestM": 428.0,
        "accordionM": None,
        "note": "Sep 24, 2026 8-K & Q3 10-Q: no hard pre-commencement L/C cap disclosed; 40% of gross commitments ($428M) min liquidity covenant begins Mar 31, 2027 (25% post-stab; exact liquidity definition in Ex. 10.1; $3.9M post-Q3 L/C issued).",
    },
    "CORZ": {
        "preCommencementCapM": None,
        "standaloneLcFacilityM": 500.0,
        "earmarkedUtilityLcM": 300.0,
        "cashRevolverCommitM": 100.0,
        "accordionM": None,
        "note": "Aug 25, 2026 8-K & Q3 10-Q: separate $500M utility L/C facility (Q3 10-Q / comps note ~$300M earmarked to release existing utility cash escrows, leaving ~$200M net incremental capacity under Pre-Commencement Cap & Earmark basis) + $100M cash revolver ($3.0B mkt-cap gate applies to cash revolver borrowings; $150M min liquidity). 8-K cites 'quarterly fronting fee equal to 0.125%' (modeled at 12.5 bps/yr market convention pending Ex. 10.1).",
    },
    "APLD": {
        "preCommencementCapM": None,
        "accordionM": 120.0,
        "note": "Jun 26, 2026 8-K: $430M 100% L/C-eligible revolver (+$120M uncommitted accordion; separate $2.0B Series G Preferred equity facility also disclosed).",
    },
    "IRM": {
        "preCommencementCapM": None,
        "revolverCountedLcsM": 12.3,
        "accordionM": None,
        "note": "Q3 2026 10-Q: only $12.3M of $61.3M total L/Cs count against the $2,750M secured revolver; L/C sublimit undisclosed (upper bound = available commit); 175 bps reflects Term Loan A spread fallback.",
    },
    "DLR": {
        "preCommencementCapM": None,
        "accordionM": None,
        "note": "Q3 2026 10-Q: L/C sublimit undisclosed (upper bound = available revolver commit).",
    },
}

# Verified USD-only filing-grounded takeout tiers (overridden dynamically from credit_deals.json)
DEFAULT_TAKEOUT_TIERS: dict[str, dict[str, Any]] = {
    "hy_reit_usd": {
        "id": "hy_reit_usd",
        "label": "HY REIT Unsecured Notes (IRM 6.25% USD)",
        "currency": "USD",
        "isCrossCohortBenchmark": True,
        "couponPct": 6.250,
        "issuePrice": 100.0,
        "medianYtmPct": 6.250,
        "tenorYrs": 8.5,
        "defaultAmortPct": 0.0,
        "usesBridge": False,
        "benchmarkNote": "IRM Jun 2026 $1.5B 6.250% USD senior notes due Jan 2035 @ par (no USD IG REIT fixed-rate note in 2026 tape; DLR 5.125% EUR note excluded)",
    },
    "spv_tight_usd": {
        "id": "spv_tight_usd",
        "label": "HPC SPV 144A — Tight Tier (<=6.5% USD)",
        "currency": "USD",
        "isCrossCohortBenchmark": False,
        "couponPct": 6.127,
        "issuePrice": 100.0,
        "medianYtmPct": 6.127,
        "tenorYrs": 5.0,
        "defaultAmortPct": 7.0,
        "usesBridge": True,
        "benchmarkNote": "Live per-deal median YTM of USD <=6.5% 2026 SPV project notes (HUT Beacon Point/River Bend, CIFR Black Pearl/Stingray; note: backstopped leases also appear in the >6.5% tier, e.g., WULF 7.75% & APLD Meta 8.50%)",
    },
    "spv_wide_usd": {
        "id": "spv_wide_usd",
        "label": "HPC SPV 144A — Wide / Higher-Yield Tier (>6.5% USD)",
        "currency": "USD",
        "isCrossCohortBenchmark": False,
        "couponPct": 8.125,
        "issuePrice": 97.390,
        "medianYtmPct": 8.784,
        "tenorYrs": 5.0,
        "defaultAmortPct": 7.0,
        "usesBridge": True,
        "benchmarkNote": "Live per-deal median YTM of USD >6.5% 2026 SPV project notes (APLD ComputeCo 3/4 [Meta], CORZ Finance I, GLXY Helios II [CRWV])",
    },
    "bank_term_loan": {
        "id": "bank_term_loan",
        "label": "Single-Site Bank Construction Loan (SOFR+475 · 2.5% Floor)",
        "currency": "USD",
        "isCrossCohortBenchmark": False,
        "couponPct": 9.00,
        "spreadBps": 475.0,
        "sofrFloorPct": 2.5,
        "issuePrice": 100.0,  # Zero unverified OID (editable via custom tier if testing upfront bank fees)
        "medianYtmPct": 9.00,
        "tenorYrs": 3.0,
        "defaultAmortPct": 0.0,
        "usesBridge": False,
        "benchmarkNote": "GLXY Helios I DB construction loan benchmark (USD max(2.5%, SOFR) + 475 bps; 0% assumed OID — floating-rate DDTL simplified as full-draw)",
    },
}

DEFAULT_MODEL_INPUTS: dict[str, Any] = {
    "ticker": "APLD",
    "jurisdiction": "va_dominion",
    "criticalItMw": 150.0,  # Critical IT MW (sizes CapEx & NNN lease rent)
    "pue": 1.25,  # Power Usage Effectiveness (utilityContractMw = criticalItMw * pue -> sizes tariff collateral)
    "headroomBasis": "covenant_capped",  # Default to actual pre-commencement covenant-capped availability
    "creditProfile": "auto",  # "auto" | "ig" | "non_ig"
    "macDowngrade": False,
    "powerFactor": 0.95,
    "powerRateMwh": 65.0,
    "ohioDemandRateMwh": 30.0,  # Stage 4 fix: AEP Ohio Schedule DCT 50% collateral applies to filed demand/T&D charges (~$30/MWh proxy vs. $65/MWh bundled)
    "ercotUpgradesM": 40.0,
    "ercotCiacM": 10.0,
    "ohioAffiliatedSites": 1,
    "ohioExemptA3": False,
    "ukDccfRatePct": 5.0,
    "gbpUsdRate": 1.27,
    "lcFrontingBps": 12.5,  # Market-convention fronting fee proxy (CORZ 8-K cites 0.125% quarterly wording)
    "cashCollatRatioPct": 100.0,  # Stage 4 [M5]: 100% for direct cash posted to utility (set 103% for cash-backed bank L/Cs as in WULF KY Power)
    "cashOpportunityRatePct": 8.5,
    "depositYieldPct": 4.0,  # Money-market yield earned on refundable cash collateral deposits
    # Turnkey AI-HPC Project Finance & Bridge-to-144A Assumptions
    "capexPerItMwM": 16.0,  # At 75% LTC = $12.0M/IT MW debt, matching $12.07M/IT MW median SPV bond debt in credit_deals.json
    "projectLtcPct": 75.0,
    "sofrPct": 4.25,
    "bridgePctOfDebt": 30.0,  # Grounded in CORZ $1.0B/$3.3B (30.3%) & APLD $300M/$1.59B (18.9%)
    "bridgeMonths": 6.0,
    "bridgeSpreadBps": 350.0,  # Grounded in CORZ Nov 2026 MS bridge initial spread (flat approximation; 8-K steps +25/+50/+50)
    "bridgeUpfrontFeePct": 1.25,  # Underwriting/extinguishment fee % of drawn bridge (WULF 1.42%, CORZ Mar 0.54%, CORZ Nov 1.35% of commit)
    "takeoutTier": "spv_wide_usd",
    "customCouponPct": 8.50,
    "customIssuePrice": 95.607,
    "takeoutTenorYrs": 5.0,
    "spvAnnualAmortPct": 7.0,  # Mandatory SPV principal amortization %/yr (CIFR Black Pearl 7%, HUT ~6.25%, CORZ 11.5%)
    "escrowHoldPct": 0.0,  # % of 144A bond face principal held in construction/ESA escrow (66.38% for APLD ComputeCo 4 preset)
    "escrowMonths": 12.0,  # Independent post-closing escrow duration clock (decoupled from bridgeMonths)
    "escrowYieldPct": 4.0,
    "leaseRentKwMo": 195.0,  # Stage 4 fix: Bankable turnkey AI NNN rent ($/IT kW-mo) -> ~1.16x Cash DSCR at 75% LTC & 7% amort
    "ebitdaMarginPct": 90.0,  # Triple-net landlord NOI margin (tenant pays power, taxes, insurance, O&M)
}

TIER_ALIASES: dict[str, str] = {
    "ig_reit": "hy_reit_usd",
    "reit_corp_usd": "hy_reit_usd",
    "hpc_ig_tenant": "spv_tight_usd",
    "hpc_neocloud": "spv_wide_usd",
}


def _round_to(val: float, decimals: int) -> float:
    """Financial round-half-away-from-zero matching js/powered_shell_model.js roundTo()."""
    n = float(val)
    factor = 10.0 ** decimals
    scaled = abs(n) * factor + 1e-12
    rounded = math.floor(scaled + 0.5) / factor
    return -rounded if n < 0.0 and rounded != 0.0 else rounded


def _clamp(val: Any, lo: float, hi: float, fallback: float) -> float:
    try:
        n = float(val)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(n):
        return fallback
    return min(hi, max(lo, n))


def load_datasets(repo_root: Path = ROOT_DIR) -> tuple[dict[str, Any], dict[str, Any]]:
    comps_path = repo_root / "data" / "dc_loans_comps.json"
    deals_path = repo_root / "data" / "credit_deals.json"
    comps = json.loads(comps_path.read_text(encoding="utf-8"))
    deals = json.loads(deals_path.read_text(encoding="utf-8")) if deals_path.exists() else {"deals": []}
    return comps, deals


def compute_aep_ohio_floor_mw(contract_mw: float) -> float:
    """Exact piecewise post-ramp minimum demand formula from AEP Ohio Schedule DCT (Sheet 223-4)."""
    if not math.isfinite(contract_mw) or contract_mw < 25.0:
        return 0.0
    if contract_mw <= 75.0:
        return 15.0 + 0.85 * (contract_mw - 25.0)
    return min(57.5 + (contract_mw - 75.0), 0.85 * contract_mw)


def _round_half_up_int(val: float) -> int:
    """Half-up integer rounding matching JS Math.floor(x + 0.5 + 1e-12) to eliminate quarter-year banker's-rounding drift."""
    return int(math.floor(float(val) + 0.5 + 1e-12))


def compute_bond_ytm_pct(coupon_pct: float, issue_price: float, tenor_yrs: float, freq: int = 2) -> float:
    """Deterministic semi-annual Yield-to-Maturity solver (bisection) in percent."""
    if tenor_yrs <= 0.0 or issue_price <= 0.0:
        return float(coupon_pct)
    if abs(issue_price - 100.0) < 1e-9:
        return float(coupon_pct)
    n_periods = max(1, _round_half_up_int(tenor_yrs * freq))
    c = (coupon_pct / 100.0) * 100.0 / freq

    def pv(y_ann: float) -> float:
        r = y_ann / freq
        if abs(r) < 1e-12:
            return c * n_periods + 100.0
        disc = (1.0 + r) ** (-n_periods)
        return c * (1.0 - disc) / r + 100.0 * disc

    lo, hi = -0.05, 1.50
    for _ in range(90):
        mid = 0.5 * (lo + hi)
        if pv(mid) > issue_price:
            lo = mid
        else:
            hi = mid
    return _round_to(0.5 * (lo + hi) * 100.0, 4)


def compute_bond_price_for_ytm(coupon_pct: float, ytm_pct: float, tenor_yrs: float, freq: int = 2) -> float:
    """Exact semi-annual bond price (% of par) given coupon, YTM, and tenor."""
    if tenor_yrs <= 0.0:
        return 100.0
    n_periods = max(1, _round_half_up_int(tenor_yrs * freq))
    c = (coupon_pct / 100.0) * 100.0 / freq
    r = (ytm_pct / 100.0) / freq
    if abs(r) < 1e-12:
        return _round_to(c * n_periods + 100.0, 3)
    disc = (1.0 + r) ** (-n_periods)
    return _round_to(c * (1.0 - disc) / r + 100.0 * disc, 3)


def _deal_tenor_years(deal: dict[str, Any], default_yrs: float = 5.0) -> float:
    iss = str(deal.get("issue_date") or deal.get("date") or "")
    mat = str(deal.get("maturityDate") or "")
    if len(iss) >= 10 and len(mat) >= 10:
        try:
            y1, m1, d1 = int(iss[0:4]), int(iss[5:7]), int(iss[8:10])
            y2, m2, d2 = int(mat[0:4]), int(mat[5:7]), int(mat[8:10])
            yrs = (y2 - y1) + (m2 - m1) / 12.0 + (d2 - d1) / 365.25
            if 1.0 <= yrs <= 40.0:
                return _round_to(yrs, 2)
        except ValueError:
            pass
    return default_yrs


def derive_credit_tape_benchmarks(deals_doc: dict[str, Any] | None) -> dict[str, Any]:
    """
    Derives live verified USD-only takeout benchmarks (computing per-deal YTM first before taking
    cohort medians) and disclosed SPV Debt/IT MW comps from data/credit_deals.json.
    """
    deals = (deals_doc or {}).get("deals") or []
    tight_deals: list[dict[str, float]] = []
    wide_deals: list[dict[str, float]] = []
    reit_usd_deals: list[dict[str, float]] = []
    mw_intensities: list[dict[str, Any]] = []
    excluded_non_usd: list[str] = []

    for d in deals:
        itype = d.get("instrument_type")
        tk = str(d.get("ticker") or "").upper()
        cur = str(d.get("currency") or "USD").upper()
        cpn = d.get("coupon_rate_pct")
        px = d.get("issue_price")
        amt = d.get("amountUsdM")
        it_mw = d.get("it_mw")

        # Strict Stage 2 guard: never blend EUR/non-USD fixed yields into USD takeout benchmarks
        if cur != "USD":
            if itype in ("corporate_notes", "project_notes") and cpn is not None:
                excluded_non_usd.append(f"{tk} {cpn}% ({cur})")
            continue

        if itype == "project_notes" and amt and it_mw and float(it_mw) > 0:
            mw_intensities.append(
                {
                    "id": d.get("id"),
                    "ticker": tk,
                    "amountUsdM": float(amt),
                    "itMw": float(it_mw),
                    "debtPerItMwM": _round_to(float(amt) / float(it_mw), 2),
                    "couponPct": float(cpn) if cpn is not None else None,
                    "issuePrice": float(px) if px is not None else None,
                }
            )

        if cpn is None:
            continue
        cpn_f = float(cpn)
        px_f = float(px) if px is not None else 100.0
        tenor_f = _deal_tenor_years(d, 8.5 if itype == "corporate_notes" else 5.0)
        ytm_f = compute_bond_ytm_pct(cpn_f, px_f, tenor_f)
        rec = {"couponPct": cpn_f, "issuePrice": px_f, "tenorYrs": tenor_f, "ytmPct": ytm_f}

        if itype == "corporate_notes" and tk in ("DLR", "EQIX", "IRM"):
            reit_usd_deals.append(rec)
        elif itype == "project_notes":
            if cpn_f <= 6.5:
                tight_deals.append(rec)
            else:
                wide_deals.append(rec)

    mw_vals = [x["debtPerItMwM"] for x in mw_intensities]
    median_debt_per_mw = _round_to(statistics.median(mw_vals), 2) if mw_vals else 12.07
    mean_debt_per_mw = _round_to(statistics.mean(mw_vals), 2) if mw_vals else 11.87

    tiers = {k: dict(v) for k, v in DEFAULT_TAKEOUT_TIERS.items()}
    excl_note = f"; excluded non-USD: {', '.join(excluded_non_usd)}" if excluded_non_usd else ""

    if reit_usd_deals:
        med_c = _round_to(statistics.median([x["couponPct"] for x in reit_usd_deals]), 3)
        med_y = _round_to(statistics.median([x["ytmPct"] for x in reit_usd_deals]), 3)
        med_t = _round_to(statistics.median([x["tenorYrs"] for x in reit_usd_deals]), 1)
        implied_px = compute_bond_price_for_ytm(med_c, med_y, med_t)
        tiers["hy_reit_usd"]["couponPct"] = med_c
        tiers["hy_reit_usd"]["medianYtmPct"] = med_y
        tiers["hy_reit_usd"]["tenorYrs"] = med_t
        tiers["hy_reit_usd"]["issuePrice"] = implied_px
        tiers["hy_reit_usd"]["benchmarkNote"] = (
            f"Live USD HY REIT note(s) in credit_deals.json ({len(reit_usd_deals)} deal: "
            f"{med_c:.3f}% coupon / {med_y:.2f}% YTM, {med_t:g}yr; no USD IG REIT fixed note in tape{excl_note})"
        )

    if tight_deals:
        med_c = _round_to(statistics.median([x["couponPct"] for x in tight_deals]), 3)
        med_y = _round_to(statistics.median([x["ytmPct"] for x in tight_deals]), 3)
        implied_px = compute_bond_price_for_ytm(med_c, med_y, 5.0)
        tiers["spv_tight_usd"]["couponPct"] = med_c
        tiers["spv_tight_usd"]["medianYtmPct"] = med_y
        tiers["spv_tight_usd"]["issuePrice"] = implied_px
        tiers["spv_tight_usd"]["benchmarkNote"] = (
            f"Live per-deal median YTM of {len(tight_deals)} USD <=6.5% 2026 SPV notes "
            f"({med_c:.3f}% med. coupon / {med_y:.2f}% med. YTM)"
        )

    if wide_deals:
        med_c = _round_to(statistics.median([x["couponPct"] for x in wide_deals]), 3)
        med_y = _round_to(statistics.median([x["ytmPct"] for x in wide_deals]), 3)
        implied_px = compute_bond_price_for_ytm(med_c, med_y, 5.0)
        tiers["spv_wide_usd"]["couponPct"] = med_c
        tiers["spv_wide_usd"]["medianYtmPct"] = med_y
        tiers["spv_wide_usd"]["issuePrice"] = implied_px
        tiers["spv_wide_usd"]["benchmarkNote"] = (
            f"Live per-deal median YTM of {len(wide_deals)} USD >6.5% 2026 SPV notes "
            f"(APLD ComputeCo 3/4 [Meta], CORZ Finance I, GLXY Helios II [CRWV]: "
            f"{med_c:.3f}% med. coupon / {med_y:.2f}% med. YTM; implied px {implied_px:.2f})"
        )

    return {
        "tiers": tiers,
        "disclosedProjectMwComps": mw_intensities,
        "medianDebtPerItMwM": median_debt_per_mw,
        "meanDebtPerItMwM": mean_debt_per_mw,
        "tightSpvCount": len(tight_deals),
        "wideSpvCount": len(wide_deals),
        "excludedNonUsdDeals": excluded_non_usd,
    }


def compute_tariff_collateral(
    jurisdiction: str,
    utility_mw: float,
    credit_profile: str,
    power_factor: float = 0.95,
    power_rate_mwh: float = 65.0,
    ohio_demand_rate_mwh: float = 30.0,
    ercot_upgrades_m: float = 40.0,
    ercot_ciac_m: float = 10.0,
    ohio_affiliated_sites: int = 1,
    ohio_exempt_a3: bool = False,
    uk_dccf_rate_pct: float = 5.0,
    gbp_usd_rate: float = 1.27,
) -> dict[str, Any]:
    """Exact mirror of js/calculator.js computeJurisdictionStressTest evaluated on Gross Utility Contract MW."""
    meta = JURISDICTION_BY_ID.get(jurisdiction, JURISDICTION_META[0])
    is_ig = credit_profile == "ig"
    hours_per_year = 8760.0
    mva = utility_mw / power_factor
    below_threshold = utility_mw < meta["thresholdMw"]
    collateral_formula_status = meta.get("collateralFormulaStatus", "quantified")
    collateral_unquantified = collateral_formula_status == "unquantified_security" and not below_threshold

    collateral_usd = 0.0
    collateral_ig_usd = 0.0
    collateral_non_ig_usd = 0.0
    mandatory_cash_usd = 0.0
    downgrade_shock_usd = 0.0
    term_years = 0.0
    min_floor_pct = 0.0
    min_billing_mw = 0.0
    nominal_min_commitment_usd = 0.0
    exit_exposure_usd = 0.0
    stacking_penalty_mw = 0.0
    collateral_native_gbp: float | None = None

    jid = meta["id"]
    if jid == "va_dominion":
        collateral_non_ig_usd = 0.0 if below_threshold else mva * 1_500_000.0
        collateral_ig_usd = 0.0 if below_threshold else mva * 450_000.0
        collateral_usd = collateral_ig_usd if is_ig else collateral_non_ig_usd
        downgrade_shock_usd = (collateral_non_ig_usd - collateral_ig_usd) if (not below_threshold and is_ig) else 0.0
        term_years = 0.0 if below_threshold else 14.0
        min_floor_pct = 0.0 if below_threshold else 0.725
        min_billing_mw = utility_mw * min_floor_pct
        nominal_min_commitment_usd = min_billing_mw * hours_per_year * power_rate_mwh * term_years
        exit_exposure_usd = nominal_min_commitment_usd
    elif jid == "tx_ercot":
        intermed = 0.0 if below_threshold else utility_mw * 50_000.0
        upgrades_usd = 0.0 if below_threshold else ercot_upgrades_m * 1_000_000.0
        sllia_sec = max(intermed, upgrades_usd)
        ciac_usd = 0.0 if below_threshold else ercot_ciac_m * 1_000_000.0
        mandatory_cash_usd = ciac_usd
        collateral_non_ig_usd = sllia_sec + ciac_usd
        collateral_ig_usd = sllia_sec + ciac_usd
        collateral_usd = sllia_sec + ciac_usd
        term_years = 0.0 if below_threshold else 2.0
        exit_exposure_usd = 0.0 if below_threshold else sllia_sec * 0.2 + ciac_usd
    elif jid == "oh_aep":
        floor_mw = compute_aep_ohio_floor_mw(utility_mw)
        min_billing_mw = floor_mw
        min_floor_pct = (floor_mw / utility_mw) if utility_mw > 0 else 0.0
        term_years = 0.0 if below_threshold else 8.0
        # Stage 4 fix: Schedule DCT minimum demand/T&D collateral uses ohio_demand_rate_mwh (default $30/MWh), not bundled energy
        nominal_min_commitment_usd = min_billing_mw * hours_per_year * ohio_demand_rate_mwh * term_years
        exit_exposure_usd = 0.0 if below_threshold else utility_mw * hours_per_year * ohio_demand_rate_mwh * term_years
        full_term_collateral_usd = 0.0 if below_threshold else nominal_min_commitment_usd * 0.5
        # Red-team fix [M-4]: A-/A3 exemption requires IG status + >10x cash; Non-IG cannot be exempt
        effective_ohio_exempt = bool(ohio_exempt_a3 and is_ig)
        collateral_non_ig_usd = full_term_collateral_usd
        collateral_ig_usd = 0.0 if effective_ohio_exempt else full_term_collateral_usd
        collateral_usd = 0.0 if effective_ohio_exempt else full_term_collateral_usd
        downgrade_shock_usd = full_term_collateral_usd if (not below_threshold and effective_ohio_exempt) else 0.0
        if not below_threshold and ohio_affiliated_sites == 2 and utility_mw >= 50.0:
            per_site = utility_mw / 2.0
            standalone_sum = 2.0 * compute_aep_ohio_floor_mw(per_site)
            stacking_penalty_mw = max(0.0, floor_mw - standalone_sum)
    elif jid == "or_pge":
        term_years = 0.0 if below_threshold else 10.0
        effective_rate = power_rate_mwh if below_threshold else power_rate_mwh * 1.29
        extra_surcharge = (utility_mw * hours_per_year * 10.0) if utility_mw >= 100.0 else 0.0
        min_floor_pct = 0.0 if below_threshold else 0.8
        min_billing_mw = utility_mw * min_floor_pct
        nominal_min_commitment_usd = (
            min_billing_mw * hours_per_year * effective_rate + extra_surcharge * min_floor_pct
        ) * term_years
        exit_exposure_usd = nominal_min_commitment_usd
    elif jid == "wi_we_energies":
        term_years = 0.0 if below_threshold else 15.0
        min_floor_pct = 0.0 if below_threshold else 1.0
        min_billing_mw = utility_mw * min_floor_pct
        nominal_min_commitment_usd = min_billing_mw * hours_per_year * power_rate_mwh * term_years
        exit_exposure_usd = nominal_min_commitment_usd
    elif jid == "uk_ofgem":
        dccf_per_mw_gbp = 9_500_000.0 * (uk_dccf_rate_pct / 100.0)
        collateral_native_gbp = 0.0 if below_threshold else utility_mw * dccf_per_mw_gbp
        collateral_usd = collateral_native_gbp * gbp_usd_rate
        collateral_ig_usd = collateral_usd
        collateral_non_ig_usd = collateral_usd
        term_years = 1.0
        exit_exposure_usd = collateral_usd

    return {
        "meta": meta,
        "utilityMw": utility_mw,
        "mva": mva,
        "belowThreshold": below_threshold,
        "collateralFormulaStatus": collateral_formula_status,
        "collateralUnquantified": collateral_unquantified,
        "collateralUsd": collateral_usd,
        "collateralM": collateral_usd / 1e6,
        "collateralIgM": collateral_ig_usd / 1e6,
        "collateralNonIgM": collateral_non_ig_usd / 1e6,
        "mandatoryCashM": mandatory_cash_usd / 1e6,
        "downgradeShockUsd": downgrade_shock_usd,
        "downgradeShockM": downgrade_shock_usd / 1e6,
        "termYears": term_years,
        "minFloorPct": min_floor_pct,
        "minBillingMw": min_billing_mw,
        "nominalMinCommitmentM": nominal_min_commitment_usd / 1e6,
        "exitExposureM": exit_exposure_usd / 1e6,
        "stackingPenaltyMw": stacking_penalty_mw,
        "collateralNativeGbpM": (collateral_native_gbp / 1e6) if collateral_native_gbp is not None else None,
    }


def normalize_model_inputs(raw: dict[str, Any] | None = None, issuers: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    r = raw or {}
    d = DEFAULT_MODEL_INPUTS
    valid_tickers = {str(i.get("ticker", "")).upper() for i in (issuers or [])}
    raw_tk = str(r.get("ticker") or d["ticker"]).upper()
    ticker = raw_tk if (not valid_tickers or raw_tk in valid_tickers) else d["ticker"]

    jur = str(r.get("jurisdiction") or d["jurisdiction"])
    if jur not in JURISDICTION_BY_ID:
        jur = d["jurisdiction"]

    hb = str(r.get("headroomBasis") or d["headroomBasis"]).lower()
    if hb not in ("headline", "covenant_capped"):
        hb = d["headroomBasis"]

    cp = str(r.get("creditProfile") or d["creditProfile"]).lower()
    if cp not in ("auto", "ig", "non_ig"):
        cp = "auto"

    raw_tier = str(r.get("takeoutTier") or d["takeoutTier"]).lower()
    tier = TIER_ALIASES.get(raw_tier, raw_tier)
    if tier not in ("hy_reit_usd", "spv_tight_usd", "spv_wide_usd", "bank_term_loan", "custom"):
        tier = d["takeoutTier"]

    # Backwards-compatible aliases: campusMw -> criticalItMw, capexPerMwM -> capexPerItMwM
    raw_it_mw = r.get("criticalItMw") if r.get("criticalItMw") is not None else r.get("campusMw")
    raw_capex = r.get("capexPerItMwM") if r.get("capexPerItMwM") is not None else r.get("capexPerMwM")

    it_mw = _clamp(raw_it_mw, 10.0, 1000.0, d["criticalItMw"])
    pue = _clamp(r.get("pue"), 1.05, 1.65, d["pue"])

    return {
        "ticker": ticker,
        "jurisdiction": jur,
        "criticalItMw": it_mw,
        "pue": pue,
        "utilityContractMw": _round_to(it_mw * pue, 2),
        "headroomBasis": hb,
        "creditProfile": cp,
        "macDowngrade": bool(r.get("macDowngrade") in (True, "true", "1", 1)),
        "powerFactor": _clamp(r.get("powerFactor"), 0.85, 1.0, d["powerFactor"]),
        "powerRateMwh": _clamp(r.get("powerRateMwh"), 15.0, 250.0, d["powerRateMwh"]),
        "ohioDemandRateMwh": _clamp(r.get("ohioDemandRateMwh"), 15.0, 120.0, d["ohioDemandRateMwh"]),
        "ercotUpgradesM": _clamp(r.get("ercotUpgradesM"), 0.0, 500.0, d["ercotUpgradesM"]),
        "ercotCiacM": _clamp(r.get("ercotCiacM"), 0.0, 250.0, d["ercotCiacM"]),
        "ohioAffiliatedSites": 2 if str(r.get("ohioAffiliatedSites")) == "2" else 1,
        "ohioExemptA3": bool(r.get("ohioExemptA3") in (True, "true", "1", 1)),
        "ukDccfRatePct": _clamp(r.get("ukDccfRatePct"), 2.5, 7.5, d["ukDccfRatePct"]),
        "gbpUsdRate": _clamp(r.get("gbpUsdRate"), 0.8, 2.0, d["gbpUsdRate"]),
        "lcFrontingBps": _clamp(r.get("lcFrontingBps"), 0.0, 100.0, d["lcFrontingBps"]),
        "cashCollatRatioPct": _clamp(r.get("cashCollatRatioPct"), 100.0, 115.0, d["cashCollatRatioPct"]),
        "cashOpportunityRatePct": _clamp(r.get("cashOpportunityRatePct"), 0.0, 20.0, d["cashOpportunityRatePct"]),
        "depositYieldPct": _clamp(r.get("depositYieldPct"), 0.0, 10.0, d["depositYieldPct"]),
        "capexPerItMwM": _clamp(raw_capex, 3.0, 30.0, d["capexPerItMwM"]),
        "projectLtcPct": _clamp(r.get("projectLtcPct"), 0.0, 90.0, d["projectLtcPct"]),
        "sofrPct": _clamp(r.get("sofrPct"), 0.5, 12.0, d["sofrPct"]),
        "bridgePctOfDebt": _clamp(r.get("bridgePctOfDebt"), 0.0, 100.0, d["bridgePctOfDebt"]),
        "bridgeMonths": _clamp(r.get("bridgeMonths"), 0.0, 24.0, d["bridgeMonths"]),
        "bridgeSpreadBps": _clamp(r.get("bridgeSpreadBps"), 50.0, 900.0, d["bridgeSpreadBps"]),
        "bridgeUpfrontFeePct": _clamp(r.get("bridgeUpfrontFeePct"), 0.0, 5.0, d["bridgeUpfrontFeePct"]),
        "takeoutTier": tier,
        "customCouponPct": _clamp(r.get("customCouponPct"), 1.0, 20.0, d["customCouponPct"]),
        "customIssuePrice": _clamp(r.get("customIssuePrice"), 75.0, 105.0, d["customIssuePrice"]),
        "takeoutTenorYrs": _clamp(r.get("takeoutTenorYrs"), 1.0, 30.0, d["takeoutTenorYrs"]),
        "spvAnnualAmortPct": _clamp(r.get("spvAnnualAmortPct"), 0.0, 15.0, d["spvAnnualAmortPct"]),
        "escrowHoldPct": _clamp(r.get("escrowHoldPct"), 0.0, 100.0, d["escrowHoldPct"]),
        "escrowMonths": _clamp(r.get("escrowMonths"), 0.0, 36.0, d["escrowMonths"]),
        "escrowYieldPct": _clamp(r.get("escrowYieldPct"), 0.0, 10.0, d["escrowYieldPct"]),
        "leaseRentKwMo": _clamp(r.get("leaseRentKwMo"), 50.0, 350.0, d["leaseRentKwMo"]),
        "ebitdaMarginPct": _clamp(r.get("ebitdaMarginPct"), 40.0, 98.0, d["ebitdaMarginPct"]),
    }


def _resolve_issuer_revolver_baseline(
    issuer: dict[str, Any], lc_fronting_bps: float, headroom_basis: str = "covenant_capped"
) -> dict[str, Any]:
    tk = str(issuer.get("ticker") or "").upper()
    cap_info = ISSUER_COVENANT_CAPS.get(tk) or {}
    commit_m = float(issuer.get("revolverCommitM") or 0.0)
    raw_lc_cap = issuer.get("revolverLcCapacityM")
    lc_sublimit_undisclosed = raw_lc_cap is None and commit_m > 0.0
    effective_lc_cap_m = commit_m if raw_lc_cap is None else float(raw_lc_cap)
    cash_drawn_m = float(issuer.get("q3CashDrawnM") or 0.0)
    total_q3_lcs_m = float(issuer.get("q3LcsM") or 0.0)
    # Red-team fix [C-6]: IRM counts only $12.3M of its $61.252M L/Cs against its secured revolver
    revolver_counted_lcs_m = (
        float(cap_info["revolverCountedLcsM"])
        if cap_info.get("revolverCountedLcsM") is not None
        else total_q3_lcs_m
    )
    sep_cash_collat_m = float(issuer.get("separateCashCollatLcsM") or 0.0)
    standalone_lc_fac_m = cap_info.get("standaloneLcFacilityM")
    has_standalone_lc_facility = standalone_lc_fac_m is not None

    if has_standalone_lc_facility:
        # Red-team fix [M-1]: CORZ has a dedicated $500M L/C facility separate from its $100M cash revolver
        total_rev_avail_m = max(0.0, float(cap_info.get("cashRevolverCommitM") or 0.0) - cash_drawn_m)
        lc_sublimit_rem_m = max(0.0, float(standalone_lc_fac_m) - revolver_counted_lcs_m)
        headline_lc_headroom_m = lc_sublimit_rem_m
    else:
        total_rev_avail_m = max(0.0, commit_m - cash_drawn_m - revolver_counted_lcs_m)
        lc_sublimit_rem_m = max(0.0, effective_lc_cap_m - revolver_counted_lcs_m)
        headline_lc_headroom_m = min(total_rev_avail_m, lc_sublimit_rem_m)

    pre_comm_cap_m = cap_info.get("preCommencementCapM")
    earmarked_utility_lc_m = cap_info.get("earmarkedUtilityLcM")
    committed_utility_collat_m = cap_info.get("committedUtilityCollatM")
    min_liquidity_test_m = cap_info.get("minLiquidityTestM")
    covenant_cap_note = cap_info.get("note", "")
    covenant_capped_headroom_m = headline_lc_headroom_m
    if pre_comm_cap_m is not None:
        capped_avail_m = max(0.0, float(pre_comm_cap_m) - cash_drawn_m - revolver_counted_lcs_m)
        covenant_capped_headroom_m = min(covenant_capped_headroom_m, capped_avail_m)
    if earmarked_utility_lc_m is not None:
        covenant_capped_headroom_m = max(0.0, covenant_capped_headroom_m - float(earmarked_utility_lc_m))
    if committed_utility_collat_m is not None:
        # Stage 4 [N3]: WULF Q3 10-Q Note 3 ($395.3M further KY Power Muskie collateral; LOA portion may use parent guaranty)
        covenant_capped_headroom_m = max(0.0, covenant_capped_headroom_m - float(committed_utility_collat_m))

    active_headroom_m = (
        covenant_capped_headroom_m if headroom_basis == "covenant_capped" else headline_lc_headroom_m
    )

    rev_util_pct = (
        ((cash_drawn_m + (0.0 if has_standalone_lc_facility else revolver_counted_lcs_m)) / commit_m * 100.0)
        if commit_m > 0.0
        else None
    )
    lc_util_pct = (revolver_counted_lcs_m / effective_lc_cap_m * 100.0) if effective_lc_cap_m > 0.0 else None

    init_spread = issuer.get("revolverInitSpreadBps")
    min_spread = issuer.get("revolverSpreadMinBps")
    if commit_m <= 0.0:
        base_spread_bps = 0.0
        spread_source_note = "No parent bank revolver disclosed"
    elif init_spread is not None:
        base_spread_bps = float(init_spread)
        spread_source_note = f"Market-convention L/C proxy (filing SOFR margin {base_spread_bps:g} bps)"
    elif min_spread is not None:
        base_spread_bps = float(min_spread)
        spread_source_note = f"Market-convention L/C proxy (TLA / grid floor {base_spread_bps:g} bps)"
    else:
        base_spread_bps = 175.0
        spread_source_note = "HPC developer benchmark proxy (175 bps)"

    all_in_lc_fee_bps = (base_spread_bps + lc_fronting_bps) if commit_m > 0.0 else 0.0

    return {
        "ticker": issuer.get("ticker"),
        "issuer": issuer.get("issuer"),
        "cohort": issuer.get("cohort"),
        "periodEnd": issuer.get("periodEnd"),
        "grossTotalDebtM": float(issuer.get("grossTotalDebtM") or 0.0),
        "spvProjectBondsM": float(issuer.get("spvProjectBondsM") or 0.0),
        "singleSiteDcLoansM": float(issuer.get("singleSiteDcLoansM") or 0.0),
        "hasParentRevolver": commit_m > 0.0,
        "hasStandaloneLcFacility": has_standalone_lc_facility,
        "revolverCommitM": commit_m,
        "revolverLcCapacityM": raw_lc_cap,
        "effectiveLcCapM": effective_lc_cap_m,
        "lcSublimitUndisclosed": lc_sublimit_undisclosed,
        "q3CashDrawnM": cash_drawn_m,
        "q3LcsM": total_q3_lcs_m,
        "revolverCountedLcsM": revolver_counted_lcs_m,
        "separateCashCollatLcsM": sep_cash_collat_m,
        "revolverTotalAvailableM": _round_to(total_rev_avail_m, 3),
        "lcSublimitRemainingM": _round_to(lc_sublimit_rem_m, 3),
        "headlineLcHeadroomM": _round_to(headline_lc_headroom_m, 3),
        "preCommencementCapM": pre_comm_cap_m,
        "earmarkedUtilityLcM": earmarked_utility_lc_m,
        "committedUtilityCollatM": committed_utility_collat_m,
        "minLiquidityTestM": min_liquidity_test_m,
        "accordionM": cap_info.get("accordionM"),
        "covenantCappedLcHeadroomM": _round_to(covenant_capped_headroom_m, 3),
        "covenantCapNote": covenant_cap_note,
        "headroomBasis": headroom_basis,
        "incrementalLcHeadroomM": _round_to(active_headroom_m, 3),
        "revolverUtilizationPct": _round_to(rev_util_pct, 2) if rev_util_pct is not None else None,
        "lcUtilizationPct": _round_to(lc_util_pct, 2) if lc_util_pct is not None else None,
        "revolverBaseSpreadBps": base_spread_bps,
        "allInLcFeeBps": all_in_lc_fee_bps,
        "spreadSourceNote": spread_source_note,
        "marketCapGateM": issuer.get("marketCapGateM"),
        "revolverSecurity": issuer.get("revolverSecurity"),
        "revolverSpreadLabel": issuer.get("revolverSpreadLabel"),
        "revolverFeeNote": issuer.get("revolverFeeNote"),
        "keyCovenant": issuer.get("keyCovenant"),
        "sourceUrl": issuer.get("sourceUrl"),
        "revolverSourceUrl": issuer.get("revolverSourceUrl"),
    }


def solve_max_it_mw_before_squeeze(
    incremental_lc_headroom_m: float,
    jurisdiction: str,
    effective_credit_profile: str,
    inp: dict[str, Any],
) -> float | None:
    """
    Solves for the maximum covered single-campus Critical IT MW whose gross Utility Contract MW
    (itMw * pue) fits inside incremental_lc_headroom_m.
    - Returns None if the selected tariff imposes $0 L/C collateral even at 2,000 IT MW.
    - Red-team fix [M-9]: Returns 0.0 consistently whenever covered load right at the tariff's
      applicability threshold already exceeds headroom (eliminating threshold-arbitrage illusions
      and the $0 vs. $9.4M discontinuity).
    """
    pue = inp["pue"]
    meta = JURISDICTION_BY_ID[jurisdiction]
    # Stage 4 fix: unquantified-security jurisdictions (WI, OR) have NO valid max-MW L/C ceiling
    if meta.get("collateralFormulaStatus") == "unquantified_security":
        return None

    def lc_need_for_it_mw(it_mw_test: float) -> float:
        t = compute_tariff_collateral(
            jurisdiction=jurisdiction,
            utility_mw=it_mw_test * pue,
            credit_profile=effective_credit_profile,
            power_factor=inp["powerFactor"],
            power_rate_mwh=inp["powerRateMwh"],
            ohio_demand_rate_mwh=inp["ohioDemandRateMwh"],
            ercot_upgrades_m=inp["ercotUpgradesM"],
            ercot_ciac_m=inp["ercotCiacM"],
            ohio_affiliated_sites=inp["ohioAffiliatedSites"],
            ohio_exempt_a3=inp["ohioExemptA3"],
            uk_dccf_rate_pct=inp["ukDccfRatePct"],
            gbp_usd_rate=inp["gbpUsdRate"],
        )
        mac_m = t["downgradeShockM"] if inp["macDowngrade"] else 0.0
        return max(0.0, t["collateralM"] + mac_m - t["mandatoryCashM"])

    max_need = lc_need_for_it_mw(2000.0)
    if max_need <= 1e-9:
        return None
    if max_need <= incremental_lc_headroom_m + 1e-9:
        return 2000.0

    threshold_it_mw = JURISDICTION_BY_ID[jurisdiction]["thresholdMw"] / pue
    if lc_need_for_it_mw(threshold_it_mw + 1e-6) > incremental_lc_headroom_m + 1e-9:
        return 0.0

    lo, hi = threshold_it_mw, 2000.0
    for _ in range(50):
        mid = 0.5 * (lo + hi)
        if lc_need_for_it_mw(mid) <= incremental_lc_headroom_m + 1e-9:
            lo = mid
        else:
            hi = mid
    return _round_to(lo, 1)


def _compute_pro_forma_for_tier(
    tier_id: str,
    tier_cfg: dict[str, Any],
    inp: dict[str, Any],
    total_upfront_cash_m: float | None,
    annual_revolver_lc_fee_m: float | None,
    use_cross_cohort_zero_wall: bool = False,
) -> dict[str, Any]:
    it_mw = inp["criticalItMw"]
    total_capex_m = it_mw * inp["capexPerItMwM"]
    project_debt_m = total_capex_m * (inp["projectLtcPct"] / 100.0)
    base_equity_m = total_capex_m - project_debt_m

    # Stage 4 [N1]: When collateral is unquantified (WI/OR), preserve null for after-collateral metrics
    collat_unquant = (total_upfront_cash_m is None or annual_revolver_lc_fee_m is None) and not use_cross_cohort_zero_wall
    tier_upfront_cash_m: float | None = 0.0 if use_cross_cohort_zero_wall else total_upfront_cash_m
    tier_lc_fee_m: float | None = 0.0 if use_cross_cohort_zero_wall else annual_revolver_lc_fee_m

    if tier_id == "bank_term_loan":
        sofr_eff = max(float(tier_cfg.get("sofrFloorPct", 2.5)), inp["sofrPct"])
        coupon_pct = sofr_eff + float(tier_cfg.get("spreadBps", 475.0)) / 100.0
        issue_price = float(tier_cfg.get("issuePrice", 100.0))
        tenor_yrs = float(tier_cfg.get("tenorYrs", 3.0))
        escrow_pct = 0.0
        uses_bridge = False
        amort_pct = 0.0
    elif tier_id == "custom":
        coupon_pct = inp["customCouponPct"]
        issue_price = inp["customIssuePrice"]
        tenor_yrs = inp["takeoutTenorYrs"]
        escrow_pct = inp["escrowHoldPct"]
        uses_bridge = True
        amort_pct = inp["spvAnnualAmortPct"]
    else:
        coupon_pct = float(tier_cfg["couponPct"])
        issue_price = float(tier_cfg["issuePrice"])
        tenor_yrs = float(tier_cfg.get("tenorYrs", 8.5)) if tier_id == "hy_reit_usd" else inp["takeoutTenorYrs"]
        # Red-team fix [M-2]: Path-independent escrow — apply inp["escrowHoldPct"] uniformly to 144A SPV tiers only
        escrow_pct = inp["escrowHoldPct"] if tier_id in ("spv_tight_usd", "spv_wide_usd") else 0.0
        uses_bridge = bool(tier_cfg.get("usesBridge", tier_id != "hy_reit_usd"))
        amort_pct = 0.0 if tier_id == "hy_reit_usd" else inp["spvAnnualAmortPct"]

    takeout_ytm_pct = compute_bond_ytm_pct(coupon_pct, issue_price, tenor_yrs)
    oid_discount_m = project_debt_m * max(0.0, 1.0 - issue_price / 100.0)

    if uses_bridge and inp["bridgeMonths"] > 0.0 and inp["bridgePctOfDebt"] > 0.0:
        bridge_principal_m = project_debt_m * (inp["bridgePctOfDebt"] / 100.0)
        bridge_rate_pct = inp["sofrPct"] + inp["bridgeSpreadBps"] / 100.0
        bridge_interest_m = bridge_principal_m * (bridge_rate_pct / 100.0) * (inp["bridgeMonths"] / 12.0)
        bridge_fees_m = bridge_principal_m * (inp["bridgeUpfrontFeePct"] / 100.0)
    else:
        bridge_principal_m = 0.0
        bridge_rate_pct = 0.0
        bridge_interest_m = 0.0
        bridge_fees_m = 0.0

    total_bridge_drag_m = bridge_interest_m + bridge_fees_m
    # Red-team fix [M-2]: Escrow negative carry uses dedicated post-closing escrowMonths clock
    escrow_neg_carry_m = (
        project_debt_m
        * (escrow_pct / 100.0)
        * max(0.0, (coupon_pct - inp["escrowYieldPct"]) / 100.0)
        * (inp["escrowMonths"] / 12.0)
    )

    annualized_upfront_drag_m = (total_bridge_drag_m + escrow_neg_carry_m) / max(1.0, tenor_yrs)
    all_in_debt_cost_ex_lc_pct = (
        takeout_ytm_pct + (annualized_upfront_drag_m / project_debt_m * 100.0)
        if project_debt_m > 0.0
        else 0.0
    )
    all_in_debt_cost_pct: float | None = (
        None
        if collat_unquant
        else (
            takeout_ytm_pct + ((annualized_upfront_drag_m + float(tier_lc_fee_m or 0.0)) / project_debt_m * 100.0)
            if project_debt_m > 0.0
            else 0.0
        )
    )

    financing_friction_equity_m = oid_discount_m + total_bridge_drag_m + escrow_neg_carry_m
    total_sponsor_equity_ex_collat_m = base_equity_m + financing_friction_equity_m
    total_equity_incl_cash_m: float | None = (
        None if collat_unquant else total_sponsor_equity_ex_collat_m + float(tier_upfront_cash_m or 0.0)
    )

    annual_gross_rent_m = it_mw * 1000.0 * inp["leaseRentKwMo"] * 12.0 / 1e6
    annual_noi_m = annual_gross_rent_m * (inp["ebitdaMarginPct"] / 100.0)
    annual_interest_m = project_debt_m * (coupon_pct / 100.0)
    annual_principal_amort_m = project_debt_m * (amort_pct / 100.0)
    total_annual_debt_service_m = annual_interest_m + annual_principal_amort_m

    interest_coverage_x = (annual_noi_m / annual_interest_m) if annual_interest_m > 0.0 else None
    cash_dscr_x = (annual_noi_m / total_annual_debt_service_m) if total_annual_debt_service_m > 0.0 else None

    unlevered_yield_pct = (annual_noi_m / total_capex_m * 100.0) if total_capex_m > 0.0 else 0.0
    levered_cf_pre_collat_m = annual_noi_m - total_annual_debt_service_m
    levered_cf_post_collat_m: float | None = (
        None if collat_unquant else levered_cf_pre_collat_m - float(tier_lc_fee_m or 0.0)
    )

    levered_yield_pre_collat_pct = (
        (levered_cf_pre_collat_m / total_sponsor_equity_ex_collat_m * 100.0)
        if total_sponsor_equity_ex_collat_m > 0.0
        else 0.0
    )
    # Stage 4 [N1] & [n4]: Return null for post-collateral yield when collateral is unquantified OR cash flow is negative
    if levered_cf_pre_collat_m <= 0.0:
        equity_yield_status = "negative_cf"
        levered_yield_post_collat_pct: float | None = None
        equity_yield_drag_bps: float | None = None
    elif collat_unquant:
        equity_yield_status = "unquantified_collateral"
        levered_yield_post_collat_pct = None
        equity_yield_drag_bps = None
    else:
        equity_yield_status = "positive_cf"
        levered_yield_post_collat_pct = (
            _round_to(float(levered_cf_post_collat_m) / float(total_equity_incl_cash_m) * 100.0, 2)
            if total_equity_incl_cash_m and total_equity_incl_cash_m > 0.0
            else 0.0
        )
        raw_post = (
            float(levered_cf_post_collat_m) / float(total_equity_incl_cash_m) * 100.0
            if total_equity_incl_cash_m and total_equity_incl_cash_m > 0.0
            else 0.0
        )
        equity_yield_drag_bps = _round_to((levered_yield_pre_collat_pct - raw_post) * 100.0, 1)

    return {
        "tierId": tier_id,
        "label": tier_cfg.get("label", "Custom Takeout (USD)"),
        "benchmarkNote": tier_cfg.get("benchmarkNote", "User-specified custom USD coupon and OID"),
        "isCrossCohortBenchmark": bool(use_cross_cohort_zero_wall),
        "usesBridge": uses_bridge,
        "totalCapexM": _round_to(total_capex_m, 2),
        "projectDebtM": _round_to(project_debt_m, 2),
        "debtPerItMwM": _round_to(project_debt_m / it_mw, 2) if it_mw > 0 else 0.0,
        "baseEquityM": _round_to(base_equity_m, 2),
        "financingFrictionEquityM": _round_to(financing_friction_equity_m, 2),
        "totalSponsorEquityExCollatM": _round_to(total_sponsor_equity_ex_collat_m, 2),
        "totalEquityInclCashCollatM": _round_to(total_equity_incl_cash_m, 2) if total_equity_incl_cash_m is not None else None,
        "couponPct": _round_to(coupon_pct, 3),
        "issuePrice": _round_to(issue_price, 3),
        "tenorYrs": _round_to(tenor_yrs, 1),
        "annualAmortPct": _round_to(amort_pct, 2),
        "takeoutYtmPct": _round_to(takeout_ytm_pct, 3),
        "oidDiscountM": _round_to(oid_discount_m, 2),
        "bridgePrincipalM": _round_to(bridge_principal_m, 2),
        "bridgeRatePct": _round_to(bridge_rate_pct, 3),
        "bridgeInterestM": _round_to(bridge_interest_m, 2),
        "bridgeFeesM": _round_to(bridge_fees_m, 2),
        "totalBridgeDragM": _round_to(total_bridge_drag_m, 2),
        "escrowHoldPct": _round_to(escrow_pct, 2),
        "escrowNegCarryM": _round_to(escrow_neg_carry_m, 2),
        "allInDebtCostExLcPct": _round_to(all_in_debt_cost_ex_lc_pct, 3),
        "allInDebtCostPct": _round_to(all_in_debt_cost_pct, 3) if all_in_debt_cost_pct is not None else None,
        "annualGrossRentM": _round_to(annual_gross_rent_m, 2),
        "annualNoiM": _round_to(annual_noi_m, 2),
        "annualInterestM": _round_to(annual_interest_m, 2),
        "annualPrincipalAmortM": _round_to(annual_principal_amort_m, 2),
        "totalAnnualDebtServiceM": _round_to(total_annual_debt_service_m, 2),
        "interestCoverageX": _round_to(interest_coverage_x, 2) if interest_coverage_x is not None else None,
        "cashDscrX": _round_to(cash_dscr_x, 2) if cash_dscr_x is not None else None,
        "unleveredYieldPct": _round_to(unlevered_yield_pct, 2),
        "leveredCfPreCollatM": _round_to(levered_cf_pre_collat_m, 2),
        "leveredCfPostCollatM": _round_to(levered_cf_post_collat_m, 2) if levered_cf_post_collat_m is not None else None,
        "leveredYieldPreCollatPct": _round_to(levered_yield_pre_collat_pct, 2),
        "leveredYieldPostCollatPct": levered_yield_post_collat_pct,
        "equityYieldStatus": equity_yield_status,
        "equityYieldDragBps": equity_yield_drag_bps,
    }


def compute_powered_shell_model(
    comps_doc: dict[str, Any],
    deals_doc: dict[str, Any] | None = None,
    raw_inputs: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Main deterministic Powered-Shell Liquidity Waterfall, L/C Squeeze & Bridge-to-144A engine (v2.0).
    Produces identical outputs to js/powered_shell_model.js computePoweredShellModel().
    """
    issuers = comps_doc.get("issuers") or []
    bridges = comps_doc.get("bridges2026") or []
    inp = normalize_model_inputs(raw_inputs, issuers)

    issuer_obj = next((i for i in issuers if str(i.get("ticker", "")).upper() == inp["ticker"]), None)
    if issuer_obj is None and issuers:
        issuer_obj = issuers[0]
        inp["ticker"] = str(issuer_obj.get("ticker", "")).upper()
    if issuer_obj is None:
        raise ValueError("No issuers available in dc_loans_comps.json")

    benchmarks = derive_credit_tape_benchmarks(deals_doc)
    baseline = _resolve_issuer_revolver_baseline(issuer_obj, inp["lcFrontingBps"], inp["headroomBasis"])

    effective_credit_profile = (
        ("ig" if str(issuer_obj.get("cohort", "")).upper() == "IG REIT" else "non_ig")
        if inp["creditProfile"] == "auto"
        else inp["creditProfile"]
    )

    tariff = compute_tariff_collateral(
        jurisdiction=inp["jurisdiction"],
        utility_mw=inp["utilityContractMw"],
        credit_profile=effective_credit_profile,
        power_factor=inp["powerFactor"],
        power_rate_mwh=inp["powerRateMwh"],
        ohio_demand_rate_mwh=inp["ohioDemandRateMwh"],
        ercot_upgrades_m=inp["ercotUpgradesM"],
        ercot_ciac_m=inp["ercotCiacM"],
        ohio_affiliated_sites=inp["ohioAffiliatedSites"],
        ohio_exempt_a3=inp["ohioExemptA3"],
        uk_dccf_rate_pct=inp["ukDccfRatePct"],
        gbp_usd_rate=inp["gbpUsdRate"],
    )

    mac_applicable = bool(
        (inp["jurisdiction"] == "va_dominion" and effective_credit_profile == "ig" and not tariff["belowThreshold"])
        or (inp["jurisdiction"] == "oh_aep" and effective_credit_profile == "ig" and inp["ohioExemptA3"] and not tariff["belowThreshold"])
    )
    if not mac_applicable:
        inp["macDowngrade"] = False

    unquant = bool(tariff["collateralUnquantified"])
    headroom_m = baseline["incrementalLcHeadroomM"]

    if unquant:
        # Stage 4 [N1]: Never emit numeric $0 for collateral-dependent fields when security formula is unquantified
        total_upfront_cash_for_pf: float | None = None
        annual_rev_lc_fee_for_pf: float | None = None
        squeeze_status = "unquantified_collateral"
        squeeze_label = "Security Required — Formula Not Quantified"
        max_it_mw_before_squeeze = None
        waterfall = {
            "effectiveCreditProfile": effective_credit_profile,
            "macApplicable": False,
            "baseCollateralM": None,
            "macShockM": None,
            "totalCollateralRequiredM": None,
            "mandatoryCashCollateralM": None,
            "lcEligibleCollateralM": None,
            "revolverLcAbsorbedM": None,
            "lcOverflowM": None,
            "overflowCashDepositM": None,
            "totalUpfrontCashRequiredM": None,
            "postCampusLcUsedM": None,
            "postCampusLcHeadroomM": None,
            "postCampusLcUtilPct": None,
            "postCampusRevolverUtilPct": None,
            "bindingUtilPct": None,
            "annualRevolverLcFeeM": None,
            "annualNetDepositCarryM": None,
            "totalAnnualCollateralDragM": None,
            "maxItMwBeforeSqueeze": None,
            "maxUtilityMwBeforeSqueeze": None,
            "squeezeStatus": squeeze_status,
            "squeezeLabel": squeeze_label,
            "nominalMinCommitmentM": _round_to(tariff["nominalMinCommitmentM"], 1),
            "exitExposureM": _round_to(tariff["exitExposureM"], 1),
            "termYears": tariff["termYears"],
            "minFloorPct": _round_to(tariff["minFloorPct"] * 100.0, 1),
        }
    else:
        base_collat_m = tariff["collateralM"]
        mac_shock_m = tariff["downgradeShockM"] if inp["macDowngrade"] else 0.0
        total_collat_req_m = base_collat_m + mac_shock_m
        mandatory_cash_ciac_m = tariff["mandatoryCashM"]
        lc_eligible_collat_m = max(0.0, total_collat_req_m - mandatory_cash_ciac_m)

        revolver_lc_absorbed_m = min(lc_eligible_collat_m, headroom_m)
        lc_overflow_m = max(0.0, lc_eligible_collat_m - revolver_lc_absorbed_m)
        overflow_cash_deposit_m = lc_overflow_m * (inp["cashCollatRatioPct"] / 100.0)
        total_upfront_cash_m = mandatory_cash_ciac_m + overflow_cash_deposit_m
        post_campus_lc_headroom_m = max(0.0, headroom_m - revolver_lc_absorbed_m)

        # Stage 4 [N2]: Include disclosed earmarked utility L/Cs (e.g., CORZ $300M) and committed utility claims in utilization
        earmarked_used_m = (
            float(baseline.get("earmarkedUtilityLcM") or 0.0)
            if inp["headroomBasis"] == "covenant_capped"
            else 0.0
        )
        committed_claim_m = (
            float(baseline.get("committedUtilityCollatM") or 0.0)
            if inp["headroomBasis"] == "covenant_capped"
            else 0.0
        )
        post_campus_lc_used_m = baseline["revolverCountedLcsM"] + earmarked_used_m + revolver_lc_absorbed_m
        post_campus_lc_util_pct = (
            min(100.0, (post_campus_lc_used_m / baseline["effectiveLcCapM"] * 100.0))
            if baseline["effectiveLcCapM"] > 0.0
            else (100.0 if lc_eligible_collat_m > 0.0 else 0.0)
        )
        if baseline["hasStandaloneLcFacility"]:
            post_campus_rev_util_pct = (
                (baseline["q3CashDrawnM"] / max(1.0, baseline["revolverCommitM"] - baseline["effectiveLcCapM"]) * 100.0)
                if baseline["revolverCommitM"] > baseline["effectiveLcCapM"]
                else 0.0
            )
            post_campus_rev_used_m = post_campus_lc_used_m
        else:
            post_campus_rev_used_m = baseline["q3CashDrawnM"] + post_campus_lc_used_m + committed_claim_m
            post_campus_rev_util_pct = (
                min(100.0, (post_campus_rev_used_m / baseline["revolverCommitM"] * 100.0))
                if baseline["revolverCommitM"] > 0.0
                else (100.0 if lc_eligible_collat_m > 0.0 else 0.0)
            )

        pre_cap = baseline.get("preCommencementCapM")
        post_campus_capped_util_pct = (
            min(100.0, (post_campus_rev_used_m / float(pre_cap) * 100.0))
            if (inp["headroomBasis"] == "covenant_capped" and pre_cap is not None and float(pre_cap) > 0.0)
            else 0.0
        )
        binding_util_pct = max(post_campus_lc_util_pct, post_campus_rev_util_pct, post_campus_capped_util_pct)
        if post_campus_lc_headroom_m <= 1e-9 and (lc_eligible_collat_m > 1e-9 or headroom_m <= 1e-9):
            binding_util_pct = 100.0

        annual_rev_lc_fee_m = revolver_lc_absorbed_m * (baseline["allInLcFeeBps"] / 10000.0)
        net_deposit_spread_pct = max(0.0, inp["cashOpportunityRatePct"] - inp["depositYieldPct"])
        annual_net_deposit_carry_m = overflow_cash_deposit_m * (net_deposit_spread_pct / 100.0)
        total_annual_collat_drag_m = annual_rev_lc_fee_m + annual_net_deposit_carry_m

        if lc_eligible_collat_m <= 1e-9 and mandatory_cash_ciac_m <= 1e-9:
            squeeze_status = "no_collateral"
            squeeze_label = "Below Tariff Threshold ($0 Collateral)"
        elif not baseline["hasParentRevolver"] and lc_eligible_collat_m > 1e-9:
            squeeze_status = "no_revolver"
            squeeze_label = "No Parent Revolver — Cash / SPV Funding"
        elif lc_overflow_m > 1e-9:
            squeeze_status = "exhausted"
            squeeze_label = "L/C Exhausted — Cash / Bridge Required"
        elif binding_util_pct >= 85.0:
            squeeze_status = "tight"
            squeeze_label = "Tight Headroom (>=85% Facility Used)"
        else:
            squeeze_status = "sufficient"
            squeeze_label = "Revolver L/C Headroom Sufficient"

        max_it_mw_before_squeeze = solve_max_it_mw_before_squeeze(
            incremental_lc_headroom_m=headroom_m,
            jurisdiction=inp["jurisdiction"],
            effective_credit_profile=effective_credit_profile,
            inp=inp,
        )
        total_upfront_cash_for_pf = total_upfront_cash_m
        annual_rev_lc_fee_for_pf = annual_rev_lc_fee_m

        waterfall = {
            "effectiveCreditProfile": effective_credit_profile,
            "macApplicable": mac_applicable,
            "baseCollateralM": _round_to(base_collat_m, 2),
            "macShockM": _round_to(mac_shock_m, 2),
            "totalCollateralRequiredM": _round_to(total_collat_req_m, 2),
            "mandatoryCashCollateralM": _round_to(mandatory_cash_ciac_m, 2),
            "lcEligibleCollateralM": _round_to(lc_eligible_collat_m, 2),
            "revolverLcAbsorbedM": _round_to(revolver_lc_absorbed_m, 2),
            "lcOverflowM": _round_to(lc_overflow_m, 2),
            "overflowCashDepositM": _round_to(overflow_cash_deposit_m, 2),
            "totalUpfrontCashRequiredM": _round_to(total_upfront_cash_m, 2),
            "postCampusLcUsedM": _round_to(post_campus_lc_used_m, 2),
            "postCampusLcHeadroomM": _round_to(post_campus_lc_headroom_m, 2),
            "postCampusLcUtilPct": _round_to(post_campus_lc_util_pct, 1),
            "postCampusRevolverUtilPct": _round_to(post_campus_rev_util_pct, 1),
            "bindingUtilPct": _round_to(binding_util_pct, 1),
            "annualRevolverLcFeeM": _round_to(annual_rev_lc_fee_m, 3),
            "annualNetDepositCarryM": _round_to(annual_net_deposit_carry_m, 3),
            "totalAnnualCollateralDragM": _round_to(total_annual_collat_drag_m, 3),
            "maxItMwBeforeSqueeze": max_it_mw_before_squeeze,
            "maxUtilityMwBeforeSqueeze": (
                _round_to(max_it_mw_before_squeeze * inp["pue"], 1)
                if max_it_mw_before_squeeze is not None
                else None
            ),
            "squeezeStatus": squeeze_status,
            "squeezeLabel": squeeze_label,
            "nominalMinCommitmentM": _round_to(tariff["nominalMinCommitmentM"], 1),
            "exitExposureM": _round_to(tariff["exitExposureM"], 1),
            "termYears": tariff["termYears"],
            "minFloorPct": _round_to(tariff["minFloorPct"] * 100.0, 1),
        }

    tiers = benchmarks["tiers"]
    is_hpc_dev = str(issuer_obj.get("cohort") or "") == "HPC Developer"
    active_tier_cfg = (
        {"id": "custom", "label": "Custom Takeout (USD)", "benchmarkNote": "User-edited USD coupon & OID"}
        if inp["takeoutTier"] == "custom"
        else tiers[inp["takeoutTier"]]
    )
    active_pro_forma = _compute_pro_forma_for_tier(
        inp["takeoutTier"],
        active_tier_cfg,
        inp,
        total_upfront_cash_for_pf,
        annual_rev_lc_fee_for_pf,
        use_cross_cohort_zero_wall=(inp["takeoutTier"] == "hy_reit_usd" and is_hpc_dev),
    )

    tier_comparison = [
        _compute_pro_forma_for_tier(
            tid,
            tiers[tid],
            inp,
            total_upfront_cash_for_pf,
            annual_rev_lc_fee_for_pf,
            use_cross_cohort_zero_wall=(tid == "hy_reit_usd" and is_hpc_dev),
        )
        for tid in ("hy_reit_usd", "spv_tight_usd", "spv_wide_usd", "bank_term_loan")
    ]

    issuer_bridges = [b for b in bridges if str(b.get("ticker", "")).upper() == inp["ticker"]]

    return {
        "asOf": comps_doc.get("asOf"),
        "inputs": inp,
        "baseline": baseline,
        "tariff": {
            "jurisdictionId": tariff["meta"]["id"],
            "shortName": tariff["meta"]["shortName"],
            "fullName": tariff["meta"]["fullName"],
            "regulator": tariff["meta"]["regulator"],
            "docket": tariff["meta"]["docket"],
            "legalStatus": tariff["meta"]["legalStatus"],
            "collateralFormulaStatus": tariff["collateralFormulaStatus"],
            "collateralUnquantified": tariff["collateralUnquantified"],
            "collateralStatusNote": tariff["meta"].get("collateralStatusNote", ""),
            "thresholdMw": tariff["meta"]["thresholdMw"],
            "sourceName": tariff["meta"]["sourceName"],
            "sourceUrl": tariff["meta"]["sourceUrl"],
            "belowThreshold": tariff["belowThreshold"],
            "utilityContractMw": inp["utilityContractMw"],
            "mva": _round_to(tariff["mva"], 2),
            "stackingPenaltyMw": _round_to(tariff["stackingPenaltyMw"], 2),
        },
        "waterfall": waterfall,
        "proForma": active_pro_forma,
        "tierComparison": tier_comparison,
        "issuerBridges": issuer_bridges,
        "benchmarks": benchmarks,
    }


def compute_all_issuers_squeeze_table(
    comps_doc: dict[str, Any],
    deals_doc: dict[str, Any] | None = None,
    raw_inputs: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Evaluates the exact same Critical IT MW, PUE & tariff regime across all 9 public issuers."""
    issuers = comps_doc.get("issuers") or []
    base_inp = dict(raw_inputs or {})
    rows: list[dict[str, Any]] = []
    for iss in issuers:
        res = compute_powered_shell_model(
            comps_doc,
            deals_doc,
            {**base_inp, "ticker": iss["ticker"], "creditProfile": "auto"},
        )
        b = res["baseline"]
        w = res["waterfall"]
        inp = res["inputs"]
        rows.append(
            {
                "ticker": b["ticker"],
                "issuer": b["issuer"],
                "cohort": b["cohort"],
                "headroomBasis": b["headroomBasis"],
                "effectiveCreditProfile": w["effectiveCreditProfile"],
                "criticalItMw": inp["criticalItMw"],
                "utilityContractMw": inp["utilityContractMw"],
                "revolverCommitM": b["revolverCommitM"],
                "effectiveLcCapM": b["effectiveLcCapM"],
                "lcSublimitUndisclosed": b["lcSublimitUndisclosed"],
                "q3LcsM": b["q3LcsM"],
                "revolverCountedLcsM": b["revolverCountedLcsM"],
                "separateCashCollatLcsM": b["separateCashCollatLcsM"],
                "headlineLcHeadroomM": b["headlineLcHeadroomM"],
                "covenantCappedLcHeadroomM": b["covenantCappedLcHeadroomM"],
                "preCommencementCapM": b["preCommencementCapM"],
                "incrementalLcHeadroomM": b["incrementalLcHeadroomM"],
                "totalCollateralRequiredM": w["totalCollateralRequiredM"],
                "revolverLcAbsorbedM": w["revolverLcAbsorbedM"],
                "lcOverflowM": w["lcOverflowM"],
                "totalUpfrontCashRequiredM": w["totalUpfrontCashRequiredM"],
                "postCampusLcHeadroomM": w["postCampusLcHeadroomM"],
                "maxItMwBeforeSqueeze": w["maxItMwBeforeSqueeze"],
                "allInLcFeeBps": b["allInLcFeeBps"],
                "totalAnnualCollateralDragM": w["totalAnnualCollateralDragM"],
                "marketCapGateM": b["marketCapGateM"],
                "squeezeStatus": w["squeezeStatus"],
                "squeezeLabel": w["squeezeLabel"],
                "sourceUrl": b["sourceUrl"],
            }
        )
    return rows


SWEEP_CSV_FIELDS: list[str] = [
    "ticker",
    "issuer",
    "cohort",
    "headroomBasis",
    "effectiveCreditProfile",
    "criticalItMw",
    "utilityContractMw",
    "revolverCommitM",
    "effectiveLcCapM",
    "revolverCountedLcsM",
    "separateCashCollatLcsM",
    "headlineLcHeadroomM",
    "covenantCappedLcHeadroomM",
    "incrementalLcHeadroomM",
    "totalCollateralRequiredM",
    "revolverLcAbsorbedM",
    "lcOverflowM",
    "totalUpfrontCashRequiredM",
    "postCampusLcHeadroomM",
    "maxItMwBeforeSqueeze",
    "allInLcFeeBps",
    "totalAnnualCollateralDragM",
    "marketCapGateM",
    "squeezeStatus",
    "squeezeLabel",
]


def format_markdown_report(result: dict[str, Any], sweep_rows: list[dict[str, Any]] | None = None) -> str:
    b = result["baseline"]
    w = result["waterfall"]
    t = result["tariff"]
    pf = result["proForma"]
    inp = result["inputs"]

    unquant = bool(t.get("collateralUnquantified"))
    max_mw_str = (
        "N/A (Security Formula Not Quantified)"
        if unquant
        else (
            "Below Threshold / No Quantified Cap"
            if w["maxItMwBeforeSqueeze"] is None
            else (
                f"0.0 IT MW covered (<{t['thresholdMw']:g} MW utility threshold)"
                if w["maxItMwBeforeSqueeze"] == 0.0
                else f"{w['maxItMwBeforeSqueeze']:.1f} IT MW ({w['maxUtilityMwBeforeSqueeze']:.1f} MW utility)"
            )
        )
    )
    collat_req_str = "Unquantified (Security Req.)" if unquant else f"${w['totalCollateralRequiredM']:,.2f}M"
    collat_req_basis = (
        f"On {inp['utilityContractMw']:g} MW utility load"
        if unquant
        else f"On {inp['utilityContractMw']:g} MW utility load (Base ${w['baseCollateralM']:,.2f}M + MAC ${w['macShockM']:,.2f}M)"
    )
    absorbed_str = "Unquantified" if unquant else f"${w['revolverLcAbsorbedM']:,.2f}M"
    overflow_str = "Unquantified" if unquant else f"${w['lcOverflowM']:,.2f}M"
    cash_str = "Unquantified" if unquant else f"${w['totalUpfrontCashRequiredM']:,.2f}M"
    cash_basis = (
        "Unquantified"
        if unquant
        else f"Non-ref. CIAC ${w['mandatoryCashCollateralM']:,.2f}M + {inp['cashCollatRatioPct']:g}% cash deposit ${w['overflowCashDepositM']:,.2f}M"
    )
    rem_hr_str = "Unquantified" if unquant else f"${w['postCampusLcHeadroomM']:,.2f}M"
    rem_hr_basis = "Unquantified" if unquant else f"Binding util: {w['bindingUtilPct']:.1f}%"
    drag_str = "Unquantified" if unquant else f"${w['totalAnnualCollateralDragM']:,.2f}M/yr"
    drag_basis = (
        "Unquantified"
        if unquant
        else f"Bank L/C fee ${w['annualRevolverLcFeeM']:,.2f}M + net deposit carry ${w['annualNetDepositCarryM']:,.2f}M"
    )
    lines = [
        f"# Powered-Shell Liquidity Waterfall & L/C Squeeze Model — {b['ticker']} ({b['issuer']})",
        "",
        f"**Filing As-Of:** `{result['asOf']}` | **Cohort:** `{b['cohort']}` | **Headroom Basis:** `{b['headroomBasis']}` | **Grid Tariff:** `{t['fullName']}` ({t['docket']})",
        f"**Campus Sizing:** `{inp['criticalItMw']:g} MW Critical IT` × `{inp['pue']:g} PUE` = **`{inp['utilityContractMw']:g} MW Gross Utility Load`** ({t['mva']:g} MVA @ {inp['powerFactor']} PF)",
        "",
        "## 1. Revolver L/C Headroom & Utility Collateral Waterfall",
        "",
        "| Metric | Value | Source / Basis |",
        "| --- | ---: | --- |",
        f"| Revolver Commit / L/C Cap | ${b['revolverCommitM']:,.1f}M / ${b['effectiveLcCapM']:,.1f}M | SEC 10-Q/8-K ({b['revolverSecurity']}) |",
        f"| Q3 Cash Drawn / Revolver-Counted L/Cs | ${b['q3CashDrawnM']:,.1f}M / ${b['revolverCountedLcsM']:,.1f}M | Total L/Cs disclosed: ${b['q3LcsM']:,.1f}M |",
        f"| Headline vs. Covenant-Capped Headroom | ${b['headlineLcHeadroomM']:,.1f}M / ${b['covenantCappedLcHeadroomM']:,.1f}M | Active basis: **{b['headroomBasis']}** |",
        f"| Utility Tariff Collateral Required | {collat_req_str} | {collat_req_basis} |",
        f"| Tier 1 — Absorbed by Bank Revolver L/Cs | {absorbed_str} | @ {b['allInLcFeeBps']:.1f} bps ({b['spreadSourceNote']} + {inp['lcFrontingBps']:g} bps front) |",
        f"| **Tier 2 — L/C Overflow (Unfunded Gap)** | **{overflow_str}** | Status: **{w['squeezeLabel']}** |",
        f"| **Total Upfront Cash Required** | **{cash_str}** | {cash_basis} |",
        f"| Post-Campus Remaining L/C Headroom | {rem_hr_str} | {rem_hr_basis} |",
        f"| **Max Covered Single-Campus Capacity** | **{max_mw_str}** | Exact solver at active headroom |",
        f"| Annual L/C Bank Fee + Net Deposit Carry | {drag_str} | {drag_basis} |",
        "",
        "## 2. Bridge-to-144A Turnkey AI-HPC Project Pro Forma (Stabilized Yr-1, Ex-Construction J-Curve)",
        "",
        f"CapEx: `${pf['totalCapexM']:,.1f}M` (`${inp['capexPerItMwM']:g}M/IT MW`) · Debt: `${pf['projectDebtM']:,.1f}M` (`${pf['debtPerItMwM']:.2f}M/IT MW` vs. filing median `${result['benchmarks']['medianDebtPerItMwM']:.2f}M/IT MW`)",
        "",
        "| Financing Path (USD-Only) | Coupon / Px | YTM | Bridge + Escrow | All-In Debt Cost | NOI / Int. | Cash DSCR | Yr-1 Eq. Yield (Post) |",
        "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for row in result["tierComparison"]:
        drag_m = row["totalBridgeDragM"] + row["escrowNegCarryM"]
        icr = f"{row['interestCoverageX']:.2f}x" if row["interestCoverageX"] is not None else "—"
        dscr = f"{row['cashDscrX']:.2f}x" if row["cashDscrX"] is not None else "—"
        aidc = f"{row['allInDebtCostPct']:.2f}%" if row["allInDebtCostPct"] is not None else f"{row['allInDebtCostExLcPct']:.2f}% (ex-L/C)"
        eqy = f"{row['leveredYieldPostCollatPct']:.2f}%" if row["leveredYieldPostCollatPct"] is not None else "N/A"
        lines.append(
            f"| {row['label']} | {row['couponPct']:.3f}% @ {row['issuePrice']:.2f} | {row['takeoutYtmPct']:.2f}% "
            f"| ${drag_m:,.1f}M | {aidc} | {icr} | {dscr} | {eqy} |"
        )

    if sweep_rows:
        lines.extend(
            [
                "",
                f"## 3. All-9-Issuer L/C Squeeze League Table ({inp['criticalItMw']:g} IT MW / {inp['utilityContractMw']:g} Utility MW · {t['shortName']} · {b['headroomBasis']})",
                "",
                "| Ticker | Cohort | Active Headroom | Tariff Collat. | L/C Overflow | Upfront Cash | Max IT MW | Status |",
                "| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
            ]
        )
        for s in sweep_rows:
            mmw = "N/A (Undisclosed)" if unquant else ("No Cap" if s["maxItMwBeforeSqueeze"] is None else f"{s['maxItMwBeforeSqueeze']:.1f} MW")
            tc_s = "Unquantified" if unquant else f"${s['totalCollateralRequiredM']:,.1f}M"
            ov_s = "Unquantified" if unquant else f"${s['lcOverflowM']:,.1f}M"
            ca_s = "Unquantified" if unquant else f"${s['totalUpfrontCashRequiredM']:,.1f}M"
            lines.append(
                f"| {s['ticker']} | {s['cohort']} "
                f"| ${s['incrementalLcHeadroomM']:,.1f}M | {tc_s} "
                f"| {ov_s} | {ca_s} | {mmw} | {s['squeezeLabel']} |"
            )

    return "\n".join(lines) + "\n"


def format_sweep_csv(sweep_rows: list[dict[str, Any]]) -> str:
    if not sweep_rows:
        return ""
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=SWEEP_CSV_FIELDS, extrasaction="ignore")
    writer.writeheader()
    for row in sweep_rows:
        writer.writerow(row)
    return buf.getvalue()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Powered-Shell Liquidity Waterfall, L/C Squeeze & Bridge-to-144A Project Finance Model (v2.0)."
    )
    parser.add_argument("--issuer", default="APLD", help="Public issuer ticker")
    parser.add_argument("--jurisdiction", default="va_dominion", choices=list(JURISDICTION_BY_ID.keys()))
    parser.add_argument("--mw", type=float, default=150.0, help="Critical IT MW (10-1000)")
    parser.add_argument("--pue", type=float, default=1.25, help="Site PUE (utility MW = IT MW * PUE)")
    parser.add_argument("--headroom-basis", default="covenant_capped", choices=["covenant_capped", "headline"])
    parser.add_argument("--credit-profile", default="auto", choices=["auto", "ig", "non_ig"])
    parser.add_argument("--mac-downgrade", action="store_true")
    parser.add_argument(
        "--takeout-tier",
        default="spv_wide_usd",
        choices=["hy_reit_usd", "spv_tight_usd", "spv_wide_usd", "bank_term_loan", "custom"],
    )
    parser.add_argument("--capex-per-mw", type=float, default=16.0, help="Turnkey Dev CapEx in $M per Critical IT MW")
    parser.add_argument("--ltc", type=float, default=75.0, help="Project Loan-to-Cost (%)")
    parser.add_argument("--amort-pct", type=float, default=7.0, help="Mandatory annual SPV amortization (%)")
    parser.add_argument("--ohio-demand-rate", type=float, default=30.0, help="AEP Ohio Schedule DCT demand/T&D proxy ($/MWh)")
    parser.add_argument("--rent-kw-mo", type=float, default=195.0, help="Turnkey NNN rent ($/IT kW-month)")
    parser.add_argument("--ebitda-margin", type=float, default=90.0, help="NNN landlord NOI margin (%)")
    parser.add_argument("--escrow-pct", type=float, default=0.0, help="% of 144A face principal held in escrow")
    parser.add_argument("--escrow-months", type=float, default=12.0, help="Post-closing escrow duration (months)")
    parser.add_argument("--sweep-issuers", action="store_true")
    parser.add_argument("--json-out", default=None)
    parser.add_argument("--csv-out", default=None)
    parser.add_argument("--md-out", default=None)
    args = parser.parse_args(argv)

    comps_doc, deals_doc = load_datasets(ROOT_DIR)
    raw_inp = {
        "ticker": args.issuer,
        "jurisdiction": args.jurisdiction,
        "criticalItMw": args.mw,
        "pue": args.pue,
        "headroomBasis": args.headroom_basis,
        "creditProfile": args.credit_profile,
        "macDowngrade": args.mac_downgrade,
        "takeoutTier": args.takeout_tier,
        "capexPerItMwM": args.capex_per_mw,
        "projectLtcPct": args.ltc,
        "spvAnnualAmortPct": args.amort_pct,
        "ohioDemandRateMwh": args.ohio_demand_rate,
        "leaseRentKwMo": args.rent_kw_mo,
        "ebitdaMarginPct": args.ebitda_margin,
        "escrowHoldPct": args.escrow_pct,
        "escrowMonths": args.escrow_months,
    }
    result = compute_powered_shell_model(comps_doc, deals_doc, raw_inp)
    sweep_rows = (
        compute_all_issuers_squeeze_table(comps_doc, deals_doc, raw_inp)
        if (args.sweep_issuers or args.csv_out)
        else None
    )

    if args.json_out:
        out_p = Path(args.json_out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        payload = {"model": result, "issuerSweep": sweep_rows} if sweep_rows is not None else result
        out_p.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")

    if args.csv_out:
        out_p = Path(args.csv_out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(format_sweep_csv(sweep_rows or []), encoding="utf-8")

    md = format_markdown_report(result, sweep_rows)
    if args.md_out:
        out_p = Path(args.md_out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(md, encoding="utf-8")
    else:
        print(md)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
