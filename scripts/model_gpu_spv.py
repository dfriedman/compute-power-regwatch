#!/usr/bin/env python3
"""
Compute & Power RegWatch — Model #2: GPU SPV Amortization, Contract-Tail &
Residual-Value Waterfall Model (v1.2 — Post Stage 4 Red-Team Hardening).

Python 3.11 Standard Library Only. Bit-for-bit numerical & text parity with
js/gpu_spv_model.js (verified via scripts/model_audit_harness.py --model gpu_spv).

Primary SEC Filing Sources:
  - CoreWeave Financing DDTL V-V, LLC (DDTL 5.5): Form 8-K (Aug 10, 2026) & Ex. 10.1
    (6-yr GPU Depreciated Amount life in Ex. 10.1; 54-mo window & ~3-yr contract avg cited via Q3 10-Q / Aug release)
  - CoreWeave Financing DDTL IV-V, LLC (DDTL 4.5): Form 8-K (Dec 14, 2026)
  - IREN Ltd / IE US Hardware 3 LLC (GPU Fin. 1.0): Form 8-K (Jun 1, 2026)
  - Nebius Group N.V. ($3.5B Bridge Term Loan): Form 6-K (Oct 22, 2026)
  - Q3 2026 (Sep 30) ASC 820 BDC Reference Marks: data/bdc_private_credit.json

Usage:
  python scripts/model_gpu_spv.py --facility crwv_ddtl_55
  python scripts/model_gpu_spv.py --facility crwv_ddtl_45 --tail-haircut 55 --delay-qtrs 2
  python scripts/model_gpu_spv.py --all-facilities --json-out .cache/gpu_spv_all.json
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import math
import re
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"

HOURS_PER_YEAR = 8760.0
HOURS_PER_QUARTER = 2190.0
STRICT_DEC_RE = re.compile(r"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$")


# ---------------------------------------------------------------------------
# Cross-Runtime Identical Parsing & Rounding Helpers (matches js/gpu_spv_model.js)
# ---------------------------------------------------------------------------

def round_half_away(value: float, digits: int = 2) -> float:
    """Round half away from zero to match JS explicit helper."""
    factor = 10.0 ** digits
    scaled = abs(float(value)) * factor
    rounded = math.floor(scaled + 1e-12 + 0.5) / factor
    if rounded == 0.0:
        return 0.0
    return -rounded if value < 0 else rounded


def round_half_up_int(value: float) -> int:
    """Round non-negative float half-up to integer."""
    return int(math.floor(float(value) + 0.5 + 1e-12))


def clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(value)))


def parse_strict_number(val: Any) -> float | None:
    """Strict cross-runtime decimal parser (rejects bool, hex, underscores, arrays, NaN/Inf)."""
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return f if math.isfinite(f) else None
    if isinstance(val, str):
        s = val.strip()
        if not s or not STRICT_DEC_RE.match(s):
            return None
        f = float(s)
        return f if math.isfinite(f) else None
    return None


def parse_strict_bool(val: Any, default: bool) -> bool:
    """Strict cross-runtime boolean parser (handles 'false'/'0' identically in Python & JS)."""
    if val is None:
        return default
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return bool(val != 0)
    if isinstance(val, str):
        s = val.strip().lower()
        if s in ("true", "1", "yes"):
            return True
        if s in ("false", "0", "no"):
            return False
    return default


def median_sorted(values: list[float]) -> float | None:
    if not values:
        return None
    s = sorted(values)
    n = len(s)
    mid = n // 2
    if n % 2 == 1:
        return s[mid]
    return (s[mid - 1] + s[mid]) / 2.0


# ---------------------------------------------------------------------------
# Primary-Filed Facility Registry (Strict Filed vs. Illustrative Separation)
# ---------------------------------------------------------------------------

FACILITY_PROFILES: dict[str, dict[str, Any]] = {
    "crwv_ddtl_55": {
        "id": "crwv_ddtl_55",
        "dealId": "deal-2026-08-10-crwv-ddtl-55-2600m",
        "ticker": "CRWV",
        "shortLabel": "CoreWeave DDTL 5.5 ($2.6B)",
        "issuer": "CoreWeave, Inc. (DDTL V-V, LLC)",
        "filed": {
            "principalM": 2600.0,
            "benchmark": "term_sofr",
            "benchmarkLabel": "Term SOFR (0.00% floor) + 550 bps",
            "spreadBps": 550.0,
            "fixedCouponPct": None,
            "ddtlSharePct": 100.0,
            "fixedSharePct": 0.0,
            "stepUpBpsPerQtr": 0.0,
            "maxSpreadBps": 550.0,
            "undrawnFeePct": 0.50,
            "sofrFloorDisclosed": True,
            "maturityDate": "2031-09-01",
            "legalTenorQuarters": 20,
            "amortQuartersFiled": 18,
            "amortScheduleNote": "Schedule 2.08 (percentage schedule of Adjusted Loan Amount) is omitted from Ex. 10.1; Q3 2026 10-Q (outside 8-K cache) cites 54 monthly payments Feb 2027-Jul 2031 (Ex. 10.1 s.2.08 & Monthly Payment Date point to Jan 2027 if commitments end Dec 31, 2026; Debt Service definition also contemplates a possible maturity bullet).",
            "contractTermYrsFiled": 3.0,
            "contractTermNote": "~3 yrs average anchor contract per CoreWeave Aug 2026 release (outside 8-K cache; contract tenors redacted in Ex. 10.1), creating an ~2-year renewal tail.",
            "minDscrFiled": 1.35,
            "mandatoryPrepayDscrFiled": 1.35,
            "cashTrapPcvrFiled": 2.40,
            "equitySweepFloorFiledM": 1300.0,
            "maxLtcFiledPct": 70.0,
            "maxLtcCapType": "draw_date_cap",
            "maxLtcNote": "Ex. 10.1 s.4.02(j): Draw-date cap at Funding Date GPU Amount (70% of Funding Date Capital Expenditures; draw-date test, not maintenance LTC covenant).",
            "minLiquidityFiledNote": "Ex. 10.1 s.6.12(b): $112.5M months 0-6, then max(10% of outstanding principal, $112.5M) ($260.0M at full $2.6B draw), stepping down per s.2.20(e)(i) excess release as debt amortizes and to 2 months projected scheduled P+I in final 12 months.",
            "hedgeReqNote": "Ex. 10.1 s.5.23: 95%-100% of projected outstanding principal must be interest-rate hedged starting 45 days post-Commitment Termination Date (modeled SOFR stress shows unhedged sensitivity; quarterly rate/4 convention used vs. Ex. 10.1 actual/360 and 2.00% default interest).",
            "parentGuarantee": "unconditional",
            "parentGuaranteeLabel": "Unconditional CoreWeave, Inc. Parent Guarantee & Pledge (called as due & on s.2.09(b)(iii) renewal resizing)",
            "gaapUsefulLifeYrs": 6.0,
            "gaapLifeSourceNote": "6-year straight-line useful life stated directly in Ex. 10.1 ('GPU Depreciated Amount').",
            "disclosureStatus": "ex101_and_10q",
            "disclosureNote": "8-K + Ex. 10.1 (s.4.02(j) 70% Funding Date GPU Amount draw cap; s.6.12(a) 1.35x trailing DSCR Event of Default w/ s.7.03 Equity Cure; s.2.09(b)(iii) renewal resizing prepayment; s.2.09(b)(i)(B) $1.3B Minimum DDTL Amount ordinary ECF sweep; s.6.12(b) Liquidity w/ s.2.20(e)(i)/(b) step-down routed through Available Cash Account; s.5.23 95%-100% hedge; 6-yr GPU Depreciated Amount). Model enforces the 1.35x Projected Tail DSCR leg only — Ex. 10.1's 2.40x PCVR leg is NOT modeled because 'Total Projected Contract Value' ([*]) is redacted. Both Borrower-directed/pro-rata resizing (s.2.09(a)(ii)) and the mandatory inverse-order alternative (s.2.09(b)(vi)) are shown; counsel should confirm legal reading. Schedule 2.08 percentages are omitted from Ex. 10.1; 54-mo window & ~3-yr contract avg come from Q3 10-Q / Aug 2026 release outside this cache.",
            "pcvrFormulaRedacted": True,
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/1769628/000176962826000357/crwv-20260807.htm",
            "agreementUrl": "https://www.sec.gov/Archives/edgar/data/1769628/000176962826000357/ex101creditagreement.htm",
        },
        "defaults": {
            "ltcPct": 70.0,
            "amortProfile": "level_debt_service",
            "balloonPct": 0.0,
            "amortQuarters": 18,
            "anchorContractQuarters": 12,
            "energizationDelayQuarters": 0,
            "prepaymentPctCapex": 10.0,
            "contractedRatePerGpuHr": 3.05,
            "tailRateHaircutPct": 45.0,
            "anchorUtilPct": 90.0,
            "tailUtilPct": 75.0,
            "ebitdaMarginPct": 68.0,
            "allInCostPerGpuUsd": 50000.0,
            "dsraQuarters": 1,
            "useFiledLiquidityReserve": True,
            "siliconEconomicLifeYrs": 4.0,
            "secondaryMarketHaircutPct": 35.0,
            "enableCashSweep": True,
            "irenTrancheTerminated": False,
        },
    },
    "crwv_ddtl_45": {
        "id": "crwv_ddtl_45",
        "dealId": "deal-2026-12-14-crwv-ddtl-45-4347m",
        "ticker": "CRWV",
        "shortLabel": "CoreWeave DDTL 4.5 ($4.35B)",
        "issuer": "CoreWeave, Inc. (DDTL IV-V, LLC)",
        "filed": {
            "principalM": 4347.0,
            "benchmark": "daily_compounded_sofr",
            "benchmarkLabel": "Daily Compounded SOFR (0.00% floor) + 300 bps",
            "spreadBps": 300.0,
            "fixedCouponPct": None,
            "ddtlSharePct": 100.0,
            "fixedSharePct": 0.0,
            "stepUpBpsPerQtr": 0.0,
            "maxSpreadBps": 300.0,
            "undrawnFeePct": None,
            "sofrFloorDisclosed": True,
            "maturityDate": "2032-12-11",
            "legalTenorQuarters": 24,
            "amortQuartersFiled": None,
            "amortScheduleNote": "Amortization schedule and renewal mechanics not disclosed in Dec 14, 2026 Form 8-K Item 1.01 summary (Ex. 10.1 not ingested in cache; draws available through Sep 30, 2027). Modeled via illustrative 20-quarter schedule below.",
            "contractTermYrsFiled": None,
            "contractTermNote": "Customer contract tenor not disclosed in Form 8-K Item 1.01 summary (illustrative 14-quarter anchor modeled below; sensitivity is high — a 16Q anchor or 24Q amort eliminates maturity lender loss).",
            "minDscrFiled": 1.15,
            "mandatoryPrepayDscrFiled": None,
            "cashTrapPcvrFiled": None,
            "equitySweepFloorFiledM": None,
            "maxLtcFiledPct": None,
            "maxLtcCapType": None,
            "maxLtcNote": None,
            "minLiquidityFiledNote": None,
            "hedgeReqNote": None,
            "parentGuarantee": "limited_bad_acts",
            "parentGuaranteeLabel": "Limited-Recourse Parent Guarantee ('bad acts' only; non-recourse SPV)",
            "gaapUsefulLifeYrs": 6.0,
            "gaapLifeSourceNote": "6-year CoreWeave server useful life per Q3 2026 10-Q (outside 8-K cache) and DDTL 5.5 Ex. 10.1.",
            "disclosureStatus": "partial_8k_only",
            "disclosureNote": "Dec 14, 2026 Form 8-K Item 1.01 summary discloses $4.347B size, Daily Compounded SOFR+300 bps (0.00% floor), Dec 11, 2032 maturity, bad-acts-only guarantee, and 1.15x 3-month trailing DSCR. Contract length (illustrative 14Q), amortization schedule (illustrative 20Q), and cash-trap rules are undisclosed in the 8-K summary (Ex. 10.1 not ingested).",
            "pcvrFormulaRedacted": False,
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/1769628/000176962826000496/crwv-20261211.htm",
            "agreementUrl": "https://www.sec.gov/Archives/edgar/data/1769628/000176962826000496/crwv-20261211.htm",
        },
        "defaults": {
            "ltcPct": 75.0,
            "amortProfile": "level_debt_service",
            "balloonPct": 0.0,
            "amortQuarters": 20,
            "anchorContractQuarters": 14,
            "energizationDelayQuarters": 0,
            "prepaymentPctCapex": 10.0,
            "contractedRatePerGpuHr": 2.85,
            "tailRateHaircutPct": 45.0,
            "anchorUtilPct": 90.0,
            "tailUtilPct": 75.0,
            "ebitdaMarginPct": 68.0,
            "allInCostPerGpuUsd": 50000.0,
            "dsraQuarters": 1,
            "useFiledLiquidityReserve": False,
            "siliconEconomicLifeYrs": 4.0,
            "secondaryMarketHaircutPct": 35.0,
            "enableCashSweep": True,
            "irenTrancheTerminated": False,
        },
    },
    "iren_hw3": {
        "id": "iren_hw3",
        "dealId": "deal-2026-06-01-iren-hardware3-3600m",
        "ticker": "IREN",
        "shortLabel": "IREN Hardware 3 ($3.6B)",
        "issuer": "IREN Ltd (IE US Hardware 3 LLC)",
        "filed": {
            "principalM": 3600.0,
            "benchmark": "mixed_fixed_floating",
            "benchmarkLabel": "$1.5B Term SOFR + 225 bps (0.40% undrawn) + $2.1B 5.96% Fixed Notes",
            "spreadBps": 225.0,
            "fixedCouponPct": 5.96,
            "ddtlSharePct": 41.6666666667,
            "fixedSharePct": 58.3333333333,
            "stepUpBpsPerQtr": 0.0,
            "maxSpreadBps": 225.0,
            "undrawnFeePct": 0.40,
            "sofrFloorDisclosed": False,
            "maturityDate": "2031-12-31",
            "legalTenorQuarters": 22,
            "amortQuartersFiled": None,
            "amortScheduleNote": "Exact amortization schedule not disclosed in Jun 1, 2026 Form 8-K (agreements deferred to FY26 Form 10-K); illustrative 20-quarter matched schedule modeled below.",
            "contractTermYrsFiled": None,
            "contractTermNote": "Microsoft Corporation Childress, TX contract end date not disclosed in Form 8-K (illustrative 20-quarter matched anchor). Toggle 'Microsoft Tranche Non-Acceptance / Termination' explicitly to test the Limited Parent Remarketing Guarantee.",
            "minDscrFiled": 1.05,
            "mandatoryPrepayDscrFiled": 1.10,
            "cashTrapPcvrFiled": None,
            "equitySweepFloorFiledM": None,
            "maxLtcFiledPct": 65.0,
            "maxLtcCapType": "mandatory_prepay_trigger",
            "maxLtcNote": "Jun 1, 2026 Form 8-K: Credit Agreement mandatory prepayment trigger if loan-to-cost ratio exceeds 65%.",
            "minLiquidityFiledNote": None,
            "hedgeReqNote": "85%-105% of expected DDTL amortizing notional interest-rate hedged + power hedge with JPMorgan & J. Aron/Goldman Sachs (SOFR floor not stated in 8-K).",
            "parentGuarantee": "limited_remarketing",
            "parentGuaranteeLabel": "Non-Recourse SPV + Limited Parent Remarketing Guarantee (only if Microsoft does not accept or terminates a tranche, net of GPU resale)",
            "gaapUsefulLifeYrs": 5.0,
            "gaapLifeSourceNote": "5-year IREN server useful life per Q1 FY27 10-Q (outside 8-K cache).",
            "disclosureStatus": "partial_8k_only",
            "disclosureNote": "Jun 1, 2026 Form 8-K discloses ~$1.5B DDTL (SOFR+225, 0.40% undrawn) + $2.1B 5.96% Notes, 65% LTC mandatory prepay trigger, 1.05x quarterly min DSCR (equity cure), 1.10x 6-mo (2Q) consecutive mandatory prepay, 1.20x Tranche 3-4 projected DSCR, 85%-105% rate/power hedges, and Limited Parent Remarketing Guarantee. Exact amort schedule & contract length are not disclosed in the 8-K.",
            "pcvrFormulaRedacted": False,
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/1878848/000114036126023427/ef20075181_8k.htm",
            "agreementUrl": "https://www.sec.gov/Archives/edgar/data/1878848/000114036126023427/ef20075181_8k.htm",
        },
        "defaults": {
            "ltcPct": 65.0,
            "amortProfile": "level_debt_service",
            "balloonPct": 0.0,
            "amortQuarters": 20,
            "anchorContractQuarters": 20,
            "energizationDelayQuarters": 0,
            "prepaymentPctCapex": 15.0,
            "contractedRatePerGpuHr": 2.45,
            "tailRateHaircutPct": 45.0,
            "anchorUtilPct": 92.0,
            "tailUtilPct": 75.0,
            "ebitdaMarginPct": 70.0,
            "allInCostPerGpuUsd": 50000.0,
            "dsraQuarters": 1,
            "useFiledLiquidityReserve": False,
            "siliconEconomicLifeYrs": 4.0,
            "secondaryMarketHaircutPct": 35.0,
            "enableCashSweep": True,
            "irenTrancheTerminated": False,
        },
    },
    "nbis_bridge": {
        "id": "nbis_bridge",
        "dealId": "deal-2026-10-22-nbis-gpu-term-loan",
        "ticker": "NBIS",
        "shortLabel": "Nebius GPU Bridge ($3.5B)",
        "issuer": "Nebius Group N.V.",
        "filed": {
            "principalM": 3500.0,
            "benchmark": "term_sofr_step_up",
            "benchmarkLabel": "Term SOFR + 275 bps (+25 bps per 90d up to +350 bps)",
            "spreadBps": 275.0,
            "fixedCouponPct": None,
            "ddtlSharePct": 100.0,
            "fixedSharePct": 0.0,
            "stepUpBpsPerQtr": 25.0,
            "maxSpreadBps": 350.0,
            "undrawnFeePct": None,
            "sofrFloorDisclosed": False,
            "maturityDate": "2027-10-16",
            "legalTenorQuarters": 4,
            "amortQuartersFiled": 4,
            "amortScheduleNote": "1-year bullet corporate bridge maturing Oct 16, 2027 (100% balloon refinancing wall; step-up margin 275 -> 300 -> 325 -> 350 bps). Form 6-K is silent on interim amortization.",
            "contractTermYrsFiled": None,
            "contractTermNote": "Direct corporate senior secured bridge (Nebius Group N.V., Nebius Inc., Nebius B.V. as co-borrowers; not an SPV); no standalone customer contract schedule disclosed in Form 6-K.",
            "minDscrFiled": None,
            "mandatoryPrepayDscrFiled": None,
            "cashTrapPcvrFiled": None,
            "equitySweepFloorFiledM": None,
            "maxLtcFiledPct": None,
            "maxLtcCapType": None,
            "maxLtcNote": None,
            "minLiquidityFiledNote": "Minimum liquidity covenant disclosed in Form 6-K (dollar threshold not disclosed).",
            "hedgeReqNote": None,
            "parentGuarantee": "corporate_all_assets",
            "parentGuaranteeLabel": "Direct Corporate Co-Borrowers (Nebius Group N.V. + US/Dutch Subsidiaries; Senior Secured All-Assets)",
            "gaapUsefulLifeYrs": 5.0,
            "gaapLifeSourceNote": "5-year Nebius server useful life per Q3 2026 6-K (outside this cache).",
            "disclosureStatus": "partial_6k_only",
            "disclosureNote": "Oct 22, 2026 Form 6-K discloses $3.5B 1-yr corporate bridge (not an SPV), SOFR+275 bps stepping up +25 bps per 90d to +350 bps, Oct 16, 2027 maturity, and minimum liquidity covenant (no DSCR covenant or SOFR floor disclosed; Corporate Refi Gap equals unpaid maturity claim net of distressed hardware resale).",
            "pcvrFormulaRedacted": False,
            "sourceUrl": "https://www.sec.gov/Archives/edgar/data/1513845/000110465926117978/tm2628078d1_6k.htm",
            "agreementUrl": "https://www.sec.gov/Archives/edgar/data/1513845/000110465926117978/tm2628078d1_6k.htm",
        },
        "defaults": {
            "ltcPct": 75.0,
            "amortProfile": "partial_balloon",
            "balloonPct": 100.0,
            "amortQuarters": 4,
            "anchorContractQuarters": 4,
            "energizationDelayQuarters": 0,
            "prepaymentPctCapex": 10.0,
            "contractedRatePerGpuHr": 2.85,
            "tailRateHaircutPct": 45.0,
            "anchorUtilPct": 90.0,
            "tailUtilPct": 75.0,
            "ebitdaMarginPct": 68.0,
            "allInCostPerGpuUsd": 50000.0,
            "dsraQuarters": 0,
            "useFiledLiquidityReserve": False,
            "siliconEconomicLifeYrs": 4.0,
            "secondaryMarketHaircutPct": 35.0,
            "enableCashSweep": False,
            "irenTrancheTerminated": False,
        },
    },
}

FACILITY_ORDER: tuple[str, ...] = ("crwv_ddtl_55", "crwv_ddtl_45", "iren_hw3", "nbis_bridge")

DEFAULT_GPU_SPV_INPUTS: dict[str, Any] = {
    "facilityId": "crwv_ddtl_55",
    "sofrPct": 4.25,
    **FACILITY_PROFILES["crwv_ddtl_55"]["defaults"],
}


def load_datasets(data_dir: Path = DATA_DIR) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    deals_doc = json.loads((data_dir / "credit_deals.json").read_text(encoding="utf-8"))
    bdc_doc = json.loads((data_dir / "bdc_private_credit.json").read_text(encoding="utf-8"))
    stress_doc = json.loads((data_dir / "stress_radar.json").read_text(encoding="utf-8"))
    return deals_doc, bdc_doc, stress_doc


def extract_bdc_cliff_benchmark(bdc_doc: dict[str, Any] | None) -> dict[str, Any]:
    """Compute Q3 2026 (Sep 30) ASC 820 BDC HoldCo-vs-SPV reference cliff from data/bdc_private_credit.json."""
    positions = (bdc_doc or {}).get("positions") or []
    all_ddtl55 = [p for p in positions if p.get("tranche") == "DDTL_VV_550"]
    spv_ddtl55 = [p for p in all_ddtl55 if isinstance(p.get("fvPctFundedPar"), (int, float))]
    holdco_unsec = [
        p for p in positions
        if p.get("tranche") == "CRWV_UNSEC_2032" and isinstance(p.get("fvPctFundedPar"), (int, float))
    ]
    all_crwv_spv = [
        p for p in positions
        if p.get("borrower") == "CoreWeave" and p.get("tier") == "gpu_spv" and isinstance(p.get("fvPctFundedPar"), (int, float))
    ]

    ddtl55_pxs = [float(p["fvPctFundedPar"]) for p in spv_ddtl55]
    holdco_pxs = [float(p["fvPctFundedPar"]) for p in holdco_unsec]
    all_spv_pxs = [float(p["fvPctFundedPar"]) for p in all_crwv_spv]

    ddtl55_med = median_sorted(ddtl55_pxs)
    holdco_med = median_sorted(holdco_pxs)
    cliff_med_pts = (ddtl55_med - holdco_med) if (ddtl55_med is not None and holdco_med is not None) else None

    summary = (bdc_doc or {}).get("summary") or {}
    return {
        "asOfDate": "2026-09-30",
        "ddtl55TotalPositionCount": len(all_ddtl55),
        "ddtl55PositionCount": len(spv_ddtl55),
        "ddtl55FundedParM": round_half_away(sum(float(p.get("fundedParM") or 0.0) for p in spv_ddtl55), 2),
        "ddtl55UnfundedM": round_half_away(sum(float(p.get("unfundedM") or 0.0) for p in all_ddtl55), 2),
        "ddtl55MinPx": round_half_away(min(ddtl55_pxs), 2) if ddtl55_pxs else None,
        "ddtl55MedianPx": round_half_away(ddtl55_med, 2) if ddtl55_med is not None else None,
        "ddtl55MaxPx": round_half_away(max(ddtl55_pxs), 2) if ddtl55_pxs else None,
        "allCrwvSpvCount": len(all_crwv_spv),
        "allCrwvSpvMedianPx": round_half_away(median_sorted(all_spv_pxs), 2) if all_spv_pxs else None,
        "holdcoUnsecCount": len(holdco_unsec),
        "holdcoUnsecPx": round_half_away(holdco_med, 2) if holdco_med is not None else None,
        "observedCliffMedianPts": round_half_away(cliff_med_pts, 2) if cliff_med_pts is not None else None,
        "geccCliffMinPts": round_half_away(float(summary["geccGapMinPts"]), 2) if summary.get("geccGapMinPts") is not None else None,
        "geccCliffMaxPts": round_half_away(float(summary["geccGapMaxPts"]), 2) if summary.get("geccGapMaxPts") is not None else None,
    }


def _resolve_facility(facility_id: Any, deals_doc: dict[str, Any] | None) -> dict[str, Any]:
    fid = facility_id if (isinstance(facility_id, str) and facility_id in FACILITY_PROFILES) else "crwv_ddtl_55"
    prof = FACILITY_PROFILES[fid]
    filed = dict(prof["filed"])
    if deals_doc and isinstance(deals_doc.get("deals"), list):
        deal = next((d for d in deals_doc["deals"] if d.get("id") == prof["dealId"]), None)
        if deal:
            if isinstance(deal.get("amountUsdM"), (int, float)) and deal["amountUsdM"] > 0:
                filed["principalM"] = float(deal["amountUsdM"])
            if isinstance(deal.get("spread_bps_initial"), (int, float)) and deal["spread_bps_initial"] >= 0:
                filed["spreadBps"] = float(deal["spread_bps_initial"])
            if isinstance(deal.get("spread_bps_max"), (int, float)) and deal["spread_bps_max"] >= 0:
                filed["maxSpreadBps"] = float(deal["spread_bps_max"])
            # n4: rebuild benchmarkLabel dynamically from hydrated spreads
            sp_i = int(round_half_away(filed["spreadBps"], 0))
            sp_m = int(round_half_away(filed.get("maxSpreadBps") or filed["spreadBps"], 0))
            if filed["benchmark"] == "term_sofr":
                filed["benchmarkLabel"] = f"Term SOFR (0.00% floor) + {sp_i} bps"
            elif filed["benchmark"] == "daily_compounded_sofr":
                filed["benchmarkLabel"] = f"Daily Compounded SOFR (0.00% floor) + {sp_i} bps"
            elif filed["benchmark"] == "term_sofr_step_up":
                step_i = int(round_half_away(filed.get("stepUpBpsPerQtr") or 0.0, 0))
                filed["benchmarkLabel"] = f"Term SOFR + {sp_i} bps (+{step_i} bps per 90d up to +{sp_m} bps)"
            elif filed["benchmark"] == "mixed_fixed_floating":
                undrawn_s = f" / {filed['undrawnFeePct']:.2f}% undrawn" if filed.get("undrawnFeePct") is not None else ""
                ddtl_b = filed["principalM"] * (filed["ddtlSharePct"] / 100.0) / 1000.0
                fixed_b = filed["principalM"] * (filed["fixedSharePct"] / 100.0) / 1000.0
                filed["benchmarkLabel"] = (
                    f"Blended: ${ddtl_b:.1f}B DDTL (SOFR+{sp_i} bps) / "
                    f"${fixed_b:.1f}B Fixed ({filed['fixedCouponPct']:.2f}%){undrawn_s}"
                )
            if deal.get("maturityDate"):
                filed["maturityDate"] = str(deal["maturityDate"])
            if deal.get("sourceUrl"):
                filed["sourceUrl"] = str(deal["sourceUrl"])
            ct = deal.get("contractTail")
            if isinstance(ct, dict) and ct.get("agreementUrl"):
                filed["agreementUrl"] = str(ct["agreementUrl"])
            elif deal.get("sourceUrl"):
                filed["agreementUrl"] = str(deal["sourceUrl"])
            if isinstance(deal.get("min_dscr"), (int, float)):
                filed["minDscrFiled"] = float(deal["min_dscr"])
    return {
        "id": prof["id"],
        "dealId": prof["dealId"],
        "ticker": prof["ticker"],
        "shortLabel": prof["shortLabel"],
        "issuer": prof["issuer"],
        "filed": filed,
        "defaults": dict(prof["defaults"]),
    }


def normalize_inputs(raw: dict[str, Any] | None, facility: dict[str, Any]) -> dict[str, Any]:
    src = raw if isinstance(raw, dict) else {}
    defs = facility["defaults"]

    def _f(key: str, lo: float, hi: float) -> float:
        num = parse_strict_number(src.get(key))
        if num is None:
            num = float(defs.get(key, DEFAULT_GPU_SPV_INPUTS.get(key, lo)))
        return clamp(num, lo, hi)

    def _i(key: str, lo: int, hi: int) -> int:
        num = parse_strict_number(src.get(key))
        if num is None:
            num = float(defs.get(key, DEFAULT_GPU_SPV_INPUTS.get(key, lo)))
        return int(clamp(round_half_up_int(num), lo, hi))

    raw_prof = src.get("amortProfile")
    amort_profile = raw_prof.strip() if isinstance(raw_prof, str) else str(defs.get("amortProfile") or "level_debt_service")
    if amort_profile not in ("straight_line", "level_debt_service", "partial_balloon"):
        amort_profile = str(defs.get("amortProfile") or "level_debt_service")

    raw_balloon = _f("balloonPct", 0.0, 100.0)
    effective_balloon = raw_balloon if amort_profile == "partial_balloon" else 0.0

    amort_q = _i("amortQuarters", 4, 28)
    anchor_q = _i("anchorContractQuarters", 1, 28)
    delay_q = _i("energizationDelayQuarters", 0, 6)
    delay_q = min(delay_q, max(0, amort_q - 1))

    enable_sweep = parse_strict_bool(src.get("enableCashSweep"), bool(defs.get("enableCashSweep", True)))
    use_filed_liq = parse_strict_bool(
        src.get("useFiledLiquidityReserve"),
        bool(defs.get("useFiledLiquidityReserve", False)),
    )
    if facility["id"] != "crwv_ddtl_55":
        use_filed_liq = False

    iren_term = parse_strict_bool(
        src.get("irenTrancheTerminated"),
        bool(defs.get("irenTrancheTerminated", False)),
    )
    if facility["id"] != "iren_hw3":
        iren_term = False

    return {
        "facilityId": facility["id"],
        "sofrPct": _f("sofrPct", 0.0, 15.0),
        "ltcPct": _f("ltcPct", 20.0, 95.0),
        "amortProfile": amort_profile,
        "balloonPct": effective_balloon,
        "amortQuarters": amort_q,
        "anchorContractQuarters": anchor_q,
        "energizationDelayQuarters": delay_q,
        "prepaymentPctCapex": _f("prepaymentPctCapex", 0.0, 35.0),
        "contractedRatePerGpuHr": _f("contractedRatePerGpuHr", 0.50, 10.0),
        "tailRateHaircutPct": _f("tailRateHaircutPct", 0.0, 90.0),
        "anchorUtilPct": _f("anchorUtilPct", 30.0, 100.0),
        "tailUtilPct": _f("tailUtilPct", 10.0, 100.0),
        "ebitdaMarginPct": _f("ebitdaMarginPct", 20.0, 90.0),
        "allInCostPerGpuUsd": _f("allInCostPerGpuUsd", 20000.0, 100000.0),
        "dsraQuarters": _i("dsraQuarters", 0, 4),
        "useFiledLiquidityReserve": use_filed_liq,
        "siliconEconomicLifeYrs": _f("siliconEconomicLifeYrs", 2.0, 8.0),
        "secondaryMarketHaircutPct": _f("secondaryMarketHaircutPct", 0.0, 80.0),
        "enableCashSweep": enable_sweep,
        "irenTrancheTerminated": iren_term,
    }


def effective_annual_rate_pct(filed: dict[str, Any], sofr_pct: float, quarter_idx: int) -> float:
    """Compute exact effective annual interest rate (%) in quarter_idx (1-based) with 0.00% SOFR floor."""
    sofr_floored = max(0.0, float(sofr_pct))
    bench = filed["benchmark"]
    if bench == "mixed_fixed_floating":
        ddtl_share = float(filed["ddtlSharePct"]) / 100.0
        fixed_share = float(filed["fixedSharePct"]) / 100.0
        ddtl_rate = sofr_floored + float(filed["spreadBps"]) / 100.0
        fixed_rate = float(filed["fixedCouponPct"])
        return ddtl_share * ddtl_rate + fixed_share * fixed_rate
    if bench == "term_sofr_step_up":
        step = float(filed.get("stepUpBpsPerQtr") or 0.0)
        max_sp = float(filed.get("maxSpreadBps") or filed["spreadBps"])
        cur_sp = min(max_sp, float(filed["spreadBps"]) + step * max(0, quarter_idx - 1))
        return sofr_floored + cur_sp / 100.0
    return sofr_floored + float(filed["spreadBps"]) / 100.0


def _level_annuity_fractions(amort_q: int, q1_r: float) -> list[float]:
    """Fixed principal-amortization percentages (1-indexed via list[q-1]) for Ex. 10.1 s.2.08 Adjusted Loan Amount proxy."""
    if amort_q <= 0:
        return []
    if q1_r <= 1e-12:
        return [1.0 / amort_q] * amort_q
    pmt_frac = q1_r / (1.0 - (1.0 + q1_r) ** (-amort_q))
    base = pmt_frac - q1_r
    return [base * ((1.0 + q1_r) ** (q - 1)) for q in range(1, amort_q + 1)]


def _compute_contractual_tail_peak_ds(
    start_debt_m: float,
    amort_profile: str,
    balloon_target_m: float,
    amortizable_m: float,
    principal_m: float,
    cum_prepay_m: float,
    amort_q: int,
    tail_start_q: int,
    filed: dict[str, Any],
    sofr_pct: float,
    level_fracs: list[float],
) -> float:
    """Compute clean peak contractual quarterly debt service across tail quarters (zero arrears, zero sweep)."""
    if start_debt_m <= 1e-9 or tail_start_q > amort_q:
        return 0.0
    d = start_debt_m
    peak_ds = 0.0
    adj_loan_m = max(0.0, principal_m - cum_prepay_m)
    adj_amort_slice = max(0.0, amortizable_m - cum_prepay_m) / amort_q
    for q in range(tail_start_q, amort_q + 1):
        if d <= 1e-12:
            break
        q_r = effective_annual_rate_pct(filed, sofr_pct, q) / 400.0
        int_m = d * q_r
        if amort_profile == "level_debt_service":
            if q == amort_q:
                prin_m = d
            else:
                prin_m = min(d, adj_loan_m * level_fracs[q - 1])
        else:
            if q < amort_q:
                prin_m = min(d, adj_amort_slice)
            elif amort_profile == "partial_balloon" and balloon_target_m > 1e-9:
                prin_m = min(d, adj_amort_slice)
            else:
                prin_m = d
        ds_m = int_m + prin_m
        if ds_m > peak_ds:
            peak_ds = ds_m
        d = max(0.0, d - prin_m)
    return peak_ds


def _compute_inverse_order_tail_peak_ds(
    start_debt_m: float,
    prepay_m: float,
    amort_profile: str,
    balloon_target_m: float,
    amortizable_m: float,
    principal_m: float,
    cum_sweep_m: float,
    amort_q: int,
    tail_start_q: int,
    filed: dict[str, Any],
    sofr_pct: float,
    level_fracs: list[float],
) -> float:
    """Compute peak tail DS after applying prepay_m in inverse order of maturity (Ex. 10.1 s.2.09(b)(vi))."""
    rem_debt_start = max(0.0, start_debt_m - prepay_m)
    if rem_debt_start <= 1e-9 or tail_start_q > amort_q:
        return 0.0
    # Build pre-prepayment scheduled tail principal slices + maturity balloon
    adj_loan_m = max(0.0, principal_m - cum_sweep_m)
    adj_amort_slice = max(0.0, amortizable_m - cum_sweep_m) / amort_q
    slices: list[float] = []
    d_tmp = start_debt_m
    for q in range(tail_start_q, amort_q + 1):
        if amort_profile == "level_debt_service":
            p_q = d_tmp if q == amort_q else min(d_tmp, adj_loan_m * level_fracs[q - 1])
        elif q < amort_q or (amort_profile == "partial_balloon" and balloon_target_m > 1e-9):
            p_q = min(d_tmp, adj_amort_slice)
        else:
            p_q = d_tmp
        slices.append(p_q)
        d_tmp = max(0.0, d_tmp - p_q)
    # Any residual maturity balloon sits after the last scheduled slice in inverse order
    balloon_tail = d_tmp
    rem_p = prepay_m
    trim_b = min(balloon_tail, rem_p)
    rem_p -= trim_b
    post_slices = list(slices)
    for idx in range(len(post_slices) - 1, -1, -1):
        if rem_p <= 1e-12:
            break
        trim_s = min(post_slices[idx], rem_p)
        post_slices[idx] -= trim_s
        rem_p -= trim_s

    d = rem_debt_start
    peak_ds = 0.0
    for i, q in enumerate(range(tail_start_q, amort_q + 1)):
        if d <= 1e-12:
            break
        q_r = effective_annual_rate_pct(filed, sofr_pct, q) / 400.0
        prin_m = min(d, post_slices[i])
        ds_m = d * q_r + prin_m
        if ds_m > peak_ds:
            peak_ds = ds_m
        d = max(0.0, d - prin_m)
    return peak_ds


def _solve_renewal_prepay_bisect(eval_peak_ds_fn, start_debt_m: float, target_ds_m: float) -> float:
    """Monotonic 36-step bisection to find minimum renewal prepayment restoring peak tail DS <= target_ds_m."""
    if start_debt_m <= 1e-9:
        return 0.0
    if eval_peak_ds_fn(0.0) <= target_ds_m + 1e-9:
        return 0.0
    if eval_peak_ds_fn(start_debt_m) > target_ds_m:
        return start_debt_m
    lo = 0.0
    hi = start_debt_m
    for _ in range(36):
        mid = 0.5 * (lo + hi)
        if eval_peak_ds_fn(mid) > target_ds_m:
            lo = mid
        else:
            hi = mid
    return hi


def compute_gpu_spv_model(
    deals_doc: dict[str, Any] | None = None,
    bdc_doc: dict[str, Any] | None = None,
    raw_inputs: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Run the full quarterly GPU SPV amortization, contract-tail, arrears-priority,
    s.2.09(b)(iii) renewal resizing, and silicon residual-value waterfall (v1.2).
    """
    req_fid = raw_inputs.get("facilityId") if isinstance(raw_inputs, dict) else "crwv_ddtl_55"
    facility = _resolve_facility(req_fid, deals_doc)
    filed = facility["filed"]
    inp = normalize_inputs(raw_inputs, facility)

    principal_m = float(filed["principalM"])
    ltc_frac = inp["ltcPct"] / 100.0
    gross_capex_m = principal_m / ltc_frac
    initial_buffer_m = gross_capex_m - principal_m
    raw_prepay_m = gross_capex_m * (inp["prepaymentPctCapex"] / 100.0)
    prepay_cap_bound = bool(raw_prepay_m > initial_buffer_m + 1e-6)
    customer_prepay_m = min(initial_buffer_m, raw_prepay_m)
    sponsor_capex_equity_m = max(0.0, initial_buffer_m - customer_prepay_m)

    gpu_count = (gross_capex_m * 1_000_000.0) / inp["allInCostPerGpuUsd"]
    amort_q = inp["amortQuarters"]
    anchor_q = inp["anchorContractQuarters"]
    delay_q = inp["energizationDelayQuarters"]

    # Fixed calendar expiration date for anchor contract (delay eats into active anchor window,
    # never pushing contract expiry outward to artificially shrink tail losses).
    anchor_end_q = min(amort_q, anchor_q)
    active_anchor_q = max(0, anchor_end_q - delay_q)
    tail_start_q = max(delay_q, anchor_end_q) + 1
    tail_q = max(0, amort_q - max(delay_q, anchor_end_q))

    anchor_gross_rev_q_m = (
        gpu_count * inp["contractedRatePerGpuHr"] * (inp["anchorUtilPct"] / 100.0) * HOURS_PER_QUARTER
    ) / 1_000_000.0
    tail_rate_per_gpu_hr = inp["contractedRatePerGpuHr"] * (1.0 - inp["tailRateHaircutPct"] / 100.0)
    tail_gross_rev_q_m = (
        gpu_count * tail_rate_per_gpu_hr * (inp["tailUtilPct"] / 100.0) * HOURS_PER_QUARTER
    ) / 1_000_000.0

    # A6: Full customer prepayment is credited over active anchor quarters (no vanishing forfeiture on delay);
    # any post-maturity or delay-wiped balance is tracked explicitly as uncreditedPrepaymentLiabilityM.
    prepay_denom_q = max(1, anchor_q - delay_q) if active_anchor_q > 0 else 0
    non_cash_def_rev_q_m = (customer_prepay_m / prepay_denom_q) if active_anchor_q > 0 else 0.0
    cum_def_rev_amort_m = active_anchor_q * non_cash_def_rev_q_m
    uncredited_prepay_liability_m = max(0.0, customer_prepay_m - cum_def_rev_amort_m)
    ebitda_margin = inp["ebitdaMarginPct"] / 100.0

    balloon_target_m = principal_m * (inp["balloonPct"] / 100.0) if inp["amortProfile"] == "partial_balloon" else 0.0
    amortizable_m = max(0.0, principal_m - balloon_target_m)

    q1_rate_pct = effective_annual_rate_pct(filed, inp["sofrPct"], 1)
    q1_r = q1_rate_pct / 400.0
    level_fracs = _level_annuity_fractions(amort_q, q1_r)
    if inp["amortProfile"] == "level_debt_service":
        q1_sched_prin_m = principal_m * level_fracs[0]
    else:
        q1_sched_prin_m = amortizable_m / amort_q

    q1_sched_ds_m = principal_m * q1_r + q1_sched_prin_m

    # Initial liquidity / DSRA reserve:
    # DDTL 5.5 supports Ex. 10.1 s.6.12(b) Liquidity Requirement (max(10% debt, $112.5M) = $260M at full draw).
    if inp["useFiledLiquidityReserve"] and facility["id"] == "crwv_ddtl_55":
        initial_dsra_m = max(0.10 * principal_m, 112.5)
    else:
        initial_dsra_m = inp["dsraQuarters"] * q1_sched_ds_m
    total_sponsor_equity_m = sponsor_capex_equity_m + initial_dsra_m

    # Covenants
    min_dscr_covenant = filed["minDscrFiled"]
    mandatory_prepay_dscr = filed.get("mandatoryPrepayDscrFiled")
    pcvr_floor = filed["cashTrapPcvrFiled"]
    pcvr_redacted = bool(filed.get("pcvrFormulaRedacted", False))
    equity_sweep_floor_m = filed["equitySweepFloorFiledM"]
    max_ltc_covenant = filed["maxLtcFiledPct"]
    ltc_covenant_breach = bool(max_ltc_covenant is not None and inp["ltcPct"] > max_ltc_covenant + 1e-9)
    pg = filed["parentGuarantee"]

    beg_debt_m = principal_m
    dsra_bal_m = initial_dsra_m
    unpaid_interest_bal_m = 0.0
    principal_arrears_bal_m = 0.0

    cum_interest_paid_m = 0.0
    cum_sched_prin_paid_m = 0.0
    cum_sweep_prepay_m = 0.0
    cum_renewal_prepay_m = 0.0
    cum_interim_holdco_calls_m = 0.0
    cum_equity_dist_m = 0.0
    cum_new_cash_shortfall_m = 0.0
    cum_unfunded_opex_m = 0.0
    cum_cfads_m = 0.0
    cum_gaap_ebitda_m = 0.0
    cum_dsra_draws_m = 0.0

    first_covenant_breach_q: int | None = None
    first_cash_trap_q: int | None = None
    first_payment_shortfall_q: int | None = None
    dscr_breach_quarters = 0
    ordinary_floor_sweep_quarters = 0
    cash_trap_quarters = 0
    shortfall_quarters = 0
    consec_below_prepay_dscr = 0

    debt_at_expiry_pre_renewal_m = beg_debt_m
    debt_at_contract_expiry_m = beg_debt_m
    unpaid_interest_at_expiry_m = 0.0
    dsra_at_contract_expiry_m = dsra_bal_m
    cum_sweep_at_expiry_m = 0.0
    renewal_prepay_required_m = 0.0
    renewal_cash_flow_applied_m = 0.0
    renewal_resizing_call_m = 0.0
    renewal_reserve_applied_m = 0.0
    renewal_prepay_inverse_order_m = 0.0
    renewal_inverse_holdco_call_m = 0.0
    projected_tail_dscr_at_renewal: float | None = None

    min_operating_dscr: float | None = None
    min_tail_dscr: float | None = None
    anchor_dscrs: list[float] = []
    tail_dscrs: list[float] = []

    schedule: list[dict[str, Any]] = []

    for q in range(1, amort_q + 1):
        rate_pct = effective_annual_rate_pct(filed, inp["sofrPct"], q)
        q_r = rate_pct / 400.0
        interest_m = beg_debt_m * q_r
        prev_total_arrears_m = unpaid_interest_bal_m + principal_arrears_bal_m

        if q <= delay_q:
            phase = "delay"
            gross_rev_m = 0.0
            def_rev_amort_m = 0.0
            gaap_ebitda_m = 0.0
            cfads_m = 0.0
        elif q <= anchor_end_q:
            phase = "anchor"
            gross_rev_m = anchor_gross_rev_q_m
            def_rev_amort_m = non_cash_def_rev_q_m
            gaap_ebitda_m = gross_rev_m * ebitda_margin
            cfads_m = gaap_ebitda_m - def_rev_amort_m
        else:
            phase = "tail"
            gross_rev_m = tail_gross_rev_q_m
            def_rev_amort_m = 0.0
            gaap_ebitda_m = gross_rev_m * ebitda_margin
            cfads_m = gaap_ebitda_m

        # Current-period contractual scheduled principal (separate from carried-forward principal arrears)
        rem_q = amort_q - q + 1
        un_arreared_debt_m = max(0.0, beg_debt_m - principal_arrears_bal_m)
        if un_arreared_debt_m <= 1e-12:
            regular_amort_m = 0.0
        elif inp["amortProfile"] == "level_debt_service":
            # A3: Ex. 10.1 s.2.08 fixed level-annuity percentages applied to Adjusted Loan Amount
            adj_loan_m = max(0.0, principal_m - cum_sweep_prepay_m - cum_renewal_prepay_m)
            if q == amort_q:
                regular_amort_m = un_arreared_debt_m
            else:
                regular_amort_m = min(un_arreared_debt_m, adj_loan_m * level_fracs[q - 1])
        else:
            # Straight-line / partial_balloon scales scheduled slice by Adjusted Loan Amount (principal - sweeps - renewal prepays)
            adj_amortizable_m = max(0.0, amortizable_m - cum_sweep_prepay_m - cum_renewal_prepay_m)
            if q < amort_q:
                regular_amort_m = min(un_arreared_debt_m, adj_amortizable_m / amort_q)
            elif inp["amortProfile"] == "partial_balloon" and balloon_target_m > 1e-9:
                regular_amort_m = min(un_arreared_debt_m, adj_amortizable_m / amort_q)
            else:
                regular_amort_m = un_arreared_debt_m

        current_period_ds_m = interest_m + regular_amort_m
        total_interest_due_m = interest_m + unpaid_interest_bal_m
        total_principal_due_m = min(beg_debt_m, regular_amort_m + principal_arrears_bal_m)
        total_obligations_due_m = total_interest_due_m + total_principal_due_m

        op_dscr = (cfads_m / current_period_ds_m) if current_period_ds_m > 1e-9 else None

        # Illustrative remaining contracted revenue / beginning debt (renamed from pcvr; Ex. 10.1 numerator is [*])
        rem_anchor_qs = max(0, anchor_end_q - max(q, delay_q + 1) + 1) if q <= anchor_end_q else 0
        rem_contracted_rev_m = rem_anchor_qs * anchor_gross_rev_q_m
        illus_rev_to_debt = (rem_contracted_rev_m / beg_debt_m) if beg_debt_m > 1e-9 else None
        if pcvr_redacted or pcvr_floor is None or illus_rev_to_debt is None:
            pcvr_trap: bool | None = None
        else:
            pcvr_trap = bool(illus_rev_to_debt < pcvr_floor - 1e-9)

        # Covenants & Triggers
        dscr_breach = bool(min_dscr_covenant is not None and op_dscr is not None and op_dscr < min_dscr_covenant - 1e-9)

        if (
            mandatory_prepay_dscr is not None
            and (min_dscr_covenant is None or mandatory_prepay_dscr > min_dscr_covenant + 1e-9)
            and op_dscr is not None
            and op_dscr < mandatory_prepay_dscr - 1e-9
        ):
            consec_below_prepay_dscr += 1
        else:
            consec_below_prepay_dscr = 0
        mandatory_prepay_dscr_triggered = bool(consec_below_prepay_dscr >= 2)

        pro_forma_post_sched_debt_m = max(0.0, beg_debt_m - total_principal_due_m)
        # Ordinary Ex. 10.1 s.2.09(b)(i)(B) $1.3B Minimum DDTL Amount sweep (NOT a Cash Trap Event!)
        eq_floor_sweep = bool(
            equity_sweep_floor_m is not None
            and pro_forma_post_sched_debt_m > equity_sweep_floor_m + 1e-9
        )
        tail_sweep = bool(phase == "tail")
        has_arrears = bool(prev_total_arrears_m > 1e-9)

        # Illustrative stress sweep (DSCR / IREN 2Q 1.10x / tail) vs. filed ordinary $1.3B floor sweep
        full_sweep = bool(
            inp["enableCashSweep"]
            and pro_forma_post_sched_debt_m > 1e-9
            and (dscr_breach or mandatory_prepay_dscr_triggered or tail_sweep or has_arrears)
        )
        floor_only_sweep = bool(
            inp["enableCashSweep"]
            and not full_sweep
            and eq_floor_sweep
        )
        sweep_active = bool(full_sweep or floor_only_sweep)

        if dscr_breach:
            dscr_breach_quarters += 1
            if first_covenant_breach_q is None:
                first_covenant_breach_q = q
        if eq_floor_sweep and inp["enableCashSweep"]:
            ordinary_floor_sweep_quarters += 1
        # Only count true trap / breach / arrears quarters as cash_trap_quarters (never ordinary $1.3B floor sweep!)
        if beg_debt_m > 1e-9 and (dscr_breach or mandatory_prepay_dscr_triggered or has_arrears):
            cash_trap_quarters += 1
            if first_cash_trap_q is None:
                first_cash_trap_q = q

        if op_dscr is not None:
            if min_operating_dscr is None or op_dscr < min_operating_dscr:
                min_operating_dscr = op_dscr
            if phase == "anchor":
                anchor_dscrs.append(op_dscr)
            elif phase == "tail":
                tail_dscrs.append(op_dscr)
                if min_tail_dscr is None or op_dscr < min_tail_dscr:
                    min_tail_dscr = op_dscr

        # Dynamic target liquidity reserve for quarter q
        if inp["useFiledLiquidityReserve"] and facility["id"] == "crwv_ddtl_55":
            if pro_forma_post_sched_debt_m <= 1e-9:
                target_reserve_m = 0.0
            elif rem_q <= 4:
                target_reserve_m = (2.0 / 3.0) * current_period_ds_m
            else:
                target_reserve_m = max(0.10 * pro_forma_post_sched_debt_m, 112.5)
        else:
            target_reserve_m = initial_dsra_m if pro_forma_post_sched_debt_m > 1e-9 else 0.0

        # Waterfall Cash Allocation (OpEx -> Interest + Arrears -> Principal + Arrears -> Reserve -> Sweep -> Equity)
        interim_holdco_call_m = 0.0
        unfunded_opex_m = 0.0
        if cfads_m >= total_obligations_due_m:
            dsra_draw_m = 0.0
            interest_paid_m = total_interest_due_m
            unpaid_interest_bal_m = 0.0
            sched_prin_paid_m = total_principal_due_m
            principal_arrears_bal_m = 0.0
            excess_m = cfads_m - total_obligations_due_m
            debt_after_sched_m = max(0.0, beg_debt_m - sched_prin_paid_m)
            dsra_topup_m = min(excess_m, max(0.0, target_reserve_m - dsra_bal_m)) if debt_after_sched_m > 1e-9 else 0.0
            dsra_bal_m += dsra_topup_m
            post_dsra_excess_m = excess_m - dsra_topup_m
            if full_sweep:
                sweep_prepay_m = min(post_dsra_excess_m, debt_after_sched_m)
                equity_dist_m = post_dsra_excess_m - sweep_prepay_m
            elif floor_only_sweep and equity_sweep_floor_m is not None:
                sweep_cap_m = max(0.0, debt_after_sched_m - equity_sweep_floor_m)
                sweep_prepay_m = min(post_dsra_excess_m, sweep_cap_m)
                equity_dist_m = post_dsra_excess_m - sweep_prepay_m
            else:
                sweep_prepay_m = 0.0
                equity_dist_m = post_dsra_excess_m
            new_shortfall_m = 0.0
        else:
            deficit_m = total_obligations_due_m - cfads_m
            dsra_draw_m = min(dsra_bal_m, deficit_m)
            dsra_bal_m -= dsra_draw_m
            unfunded_gap_m = max(0.0, deficit_m - dsra_draw_m)

            if pg == "unconditional" and unfunded_gap_m > 1e-9:
                # M2: Unconditional parent guarantee funds quarterly cash shortfalls as they fall due
                interim_holdco_call_m = unfunded_gap_m
                avail_for_ds_m = max(0.0, cfads_m + dsra_draw_m + interim_holdco_call_m)
                interest_paid_m = min(total_interest_due_m, avail_for_ds_m)
                unpaid_interest_bal_m = max(0.0, total_interest_due_m - interest_paid_m)
                sched_prin_paid_m = min(total_principal_due_m, max(0.0, avail_for_ds_m - interest_paid_m))
                principal_arrears_bal_m = max(0.0, total_principal_due_m - sched_prin_paid_m)
                new_shortfall_m = interim_holdco_call_m
            else:
                avail_for_ds_m = max(0.0, cfads_m + dsra_draw_m)
                interest_paid_m = min(total_interest_due_m, avail_for_ds_m)
                unpaid_interest_bal_m = max(0.0, total_interest_due_m - interest_paid_m)
                sched_prin_paid_m = min(total_principal_due_m, max(0.0, avail_for_ds_m - interest_paid_m))
                principal_arrears_bal_m = max(0.0, total_principal_due_m - sched_prin_paid_m)
                curr_total_arrears_m = unpaid_interest_bal_m + principal_arrears_bal_m
                unfunded_opex_m = max(0.0, -(cfads_m + dsra_draw_m))
                new_shortfall_m = max(0.0, (curr_total_arrears_m - prev_total_arrears_m) + unfunded_opex_m)
            sweep_prepay_m = 0.0
            equity_dist_m = 0.0

        if new_shortfall_m > 1e-6:
            shortfall_quarters += 1
            if first_payment_shortfall_q is None:
                first_payment_shortfall_q = q

        end_debt_m = max(0.0, beg_debt_m - sched_prin_paid_m - sweep_prepay_m)
        cum_sweep_prepay_m += sweep_prepay_m
        cum_interim_holdco_calls_m += interim_holdco_call_m
        cum_unfunded_opex_m += unfunded_opex_m

        # A2 / B1: Ex. 10.1 s.2.20(e)(i) -> Available Cash Account -> s.2.20(b) step eighth floor sweep
        # Excess reserve released above s.6.12(b) MUST prepay debt down to $1.3B (or $0 on full sweep)
        # before any remainder can distribute to equity (Distribution Condition (e)).
        if (
            inp["useFiledLiquidityReserve"]
            and facility["id"] == "crwv_ddtl_55"
            and unpaid_interest_bal_m <= 1e-9
            and principal_arrears_bal_m <= 1e-9
        ):
            def _req_res(d_val: float) -> float:
                if d_val <= 1e-9:
                    return 0.0
                if rem_q <= 4:
                    return (2.0 / 3.0) * current_period_ds_m
                return max(0.10 * d_val, 112.5)

            if full_sweep and end_debt_m > 1e-9:
                # Step 1: while 10% test binds (rem_q > 4 and end_debt_m > 1125), solve fixed point R - x = 0.10*(D - x)
                if rem_q > 4 and end_debt_m > 1125.0 + 1e-9:
                    x_fp = max(0.0, (dsra_bal_m - 0.10 * end_debt_m) / 0.9)
                    x1 = min(x_fp, max(0.0, end_debt_m - 1125.0))
                    if x1 > 1e-9:
                        dsra_bal_m -= x1
                        sweep_prepay_m += x1
                        cum_sweep_prepay_m += x1
                        end_debt_m = max(0.0, end_debt_m - x1)
                # Step 2: flat reserve regime (112.5 or 2/3 DS) or full payoff if reserve >= remaining debt
                if end_debt_m > 1e-9:
                    if dsra_bal_m >= end_debt_m - 1e-9:
                        x2 = end_debt_m
                        dsra_bal_m = max(0.0, dsra_bal_m - x2)
                        sweep_prepay_m += x2
                        cum_sweep_prepay_m += x2
                        end_debt_m = 0.0
                    else:
                        req_now = _req_res(end_debt_m)
                        if dsra_bal_m > req_now + 1e-9:
                            x2 = min(dsra_bal_m - req_now, end_debt_m)
                            dsra_bal_m -= x2
                            sweep_prepay_m += x2
                            cum_sweep_prepay_m += x2
                            end_debt_m = max(0.0, end_debt_m - x2)
                if end_debt_m <= 1e-9 and dsra_bal_m > 1e-9:
                    equity_dist_m += dsra_bal_m
                    dsra_bal_m = 0.0
            elif floor_only_sweep and equity_sweep_floor_m is not None and end_debt_m > equity_sweep_floor_m + 1e-9:
                # B1 exact fixed point while debt > $1.3B: R - x = req(D - x) (10% always binds above $1,125M for rem_q > 4)
                if rem_q > 4:
                    x_fp = max(0.0, (dsra_bal_m - 0.10 * end_debt_m) / 0.9)
                else:
                    x_fp = max(0.0, dsra_bal_m - _req_res(end_debt_m))
                room_to_floor = max(0.0, end_debt_m - equity_sweep_floor_m)
                extra_sw_m = min(x_fp, room_to_floor)
                if extra_sw_m > 1e-9:
                    dsra_bal_m = max(0.0, dsra_bal_m - extra_sw_m)
                    sweep_prepay_m += extra_sw_m
                    cum_sweep_prepay_m += extra_sw_m
                    end_debt_m = max(0.0, end_debt_m - extra_sw_m)
                # Once debt reaches <= $1.3B floor, Distribution Condition (e) is met; any leftover excess above req goes to equity
                if end_debt_m <= equity_sweep_floor_m + 1e-9:
                    req_at_floor = _req_res(end_debt_m)
                    if dsra_bal_m > req_at_floor + 1e-9:
                        rem_rel = dsra_bal_m - req_at_floor
                        dsra_bal_m = req_at_floor
                        equity_dist_m += rem_rel
            else:
                req_now = _req_res(end_debt_m)
                if dsra_bal_m > req_now + 1e-9:
                    release_m = dsra_bal_m - req_now
                    dsra_bal_m = req_now
                    equity_dist_m += release_m

        # Snapshot pre-renewal expiry state at q == anchor_end_q
        renewal_prepay_this_q_m = 0.0
        if q == anchor_end_q:
            debt_at_expiry_pre_renewal_m = end_debt_m
            unpaid_interest_at_expiry_m = unpaid_interest_bal_m
            dsra_at_contract_expiry_m = dsra_bal_m
            cum_sweep_at_expiry_m = cum_sweep_prepay_m

            # C3 / A1 / n2: DDTL 5.5 Ex. 10.1 s.2.09(b)(iii) Renewal Resizing Prepayment (1.35x Projected Tail DSCR)
            # Solves both Borrower-directed / pro-rata Adjusted Loan Amount resizing (s.2.09(a)(ii))
            # and strict mandatory inverse-order-of-maturity bound (s.2.09(b)(vi)) via exact bisection.
            if facility["id"] == "crwv_ddtl_55" and tail_q > 0 and end_debt_m > 1e-9:
                tail_cfads_q_m = tail_gross_rev_q_m * ebitda_margin
                peak_tail_ds_q_m = _compute_contractual_tail_peak_ds(
                    end_debt_m, inp["amortProfile"], balloon_target_m, amortizable_m,
                    principal_m, cum_sweep_prepay_m, amort_q, tail_start_q, filed, inp["sofrPct"], level_fracs
                )
                if peak_tail_ds_q_m > 1e-9:
                    projected_tail_dscr_at_renewal = tail_cfads_q_m / peak_tail_ds_q_m
                    target_dscr = float(filed["mandatoryPrepayDscrFiled"] or 1.35)
                    target_ds_m = tail_cfads_q_m / target_dscr
                    if peak_tail_ds_q_m > target_ds_m + 1e-6:
                        needed_m = _solve_renewal_prepay_bisect(
                            lambda p: _compute_contractual_tail_peak_ds(
                                max(0.0, end_debt_m - p), inp["amortProfile"], balloon_target_m, amortizable_m,
                                principal_m, cum_sweep_prepay_m + p, amort_q, tail_start_q, filed, inp["sofrPct"], level_fracs
                            ),
                            end_debt_m,
                            target_ds_m,
                        )
                        needed_inv_m = _solve_renewal_prepay_bisect(
                            lambda p: _compute_inverse_order_tail_peak_ds(
                                end_debt_m, p, inp["amortProfile"], balloon_target_m, amortizable_m,
                                principal_m, cum_sweep_prepay_m, amort_q, tail_start_q, filed, inp["sofrPct"], level_fracs
                            ),
                            end_debt_m,
                            target_ds_m,
                        )
                        renewal_prepay_inverse_order_m = needed_inv_m
                        inv_post_debt_m = max(0.0, end_debt_m - needed_inv_m)
                        inv_post_req_m = (
                            (max(0.10 * inv_post_debt_m, 112.5) if rem_q > 4 else (2.0 / 3.0) * current_period_ds_m)
                            if (inp["useFiledLiquidityReserve"] and inv_post_debt_m > 1e-9)
                            else (0.0 if inv_post_debt_m <= 1e-9 else target_reserve_m)
                        )
                        inv_excess_res_m = max(0.0, dsra_bal_m - inv_post_req_m)
                        renewal_inverse_holdco_call_m = max(0.0, needed_inv_m - equity_dist_m - inv_excess_res_m)

                        if needed_m > 1e-6:
                            renewal_prepay_required_m = needed_m
                            # Apply Q12 surplus cash flow before equity dist, then excess reserve above s.6.12(b) floor, then HoldCo call
                            renewal_cash_flow_applied_m = min(needed_m, equity_dist_m)
                            equity_dist_m -= renewal_cash_flow_applied_m
                            rem_after_cf_m = needed_m - renewal_cash_flow_applied_m
                            post_resize_debt_m = max(0.0, end_debt_m - needed_m)
                            post_resize_req_m = (
                                (max(0.10 * post_resize_debt_m, 112.5) if rem_q > 4 else (2.0 / 3.0) * current_period_ds_m)
                                if (inp["useFiledLiquidityReserve"] and post_resize_debt_m > 1e-9)
                                else (0.0 if post_resize_debt_m <= 1e-9 else target_reserve_m)
                            )
                            excess_res_m = max(0.0, dsra_bal_m - post_resize_req_m)
                            renewal_reserve_applied_m = min(rem_after_cf_m, excess_res_m)
                            dsra_bal_m -= renewal_reserve_applied_m
                            renewal_resizing_call_m = max(0.0, rem_after_cf_m - renewal_reserve_applied_m)
                            renewal_prepay_this_q_m = needed_m
                            end_debt_m = post_resize_debt_m
                            cum_renewal_prepay_m += needed_m

            debt_at_contract_expiry_m = end_debt_m

        # Release remaining DSRA to equity once debt and arrears are completely retired
        if end_debt_m <= 1e-9 and unpaid_interest_bal_m <= 1e-9 and principal_arrears_bal_m <= 1e-9 and dsra_bal_m > 1e-9:
            equity_dist_m += dsra_bal_m
            dsra_bal_m = 0.0

        # m7: GAAP book depreciation starts at in-service date (ASC 360);
        # economic/technological silicon obsolescence ticks on calendar time from purchase (q/4).
        in_service_yrs = max(0.0, (q - delay_q) / 4.0)
        calendar_yrs = q / 4.0
        gaap_nbv_m = gross_capex_m * max(0.0, 1.0 - in_service_yrs / float(filed["gaapUsefulLifeYrs"]))
        econ_nbv_m = gross_capex_m * max(0.0, 1.0 - calendar_yrs / inp["siliconEconomicLifeYrs"])
        liq_val_m = econ_nbv_m * (1.0 - inp["secondaryMarketHaircutPct"] / 100.0)

        cum_interest_paid_m += interest_paid_m
        cum_sched_prin_paid_m += sched_prin_paid_m
        cum_equity_dist_m += equity_dist_m
        cum_new_cash_shortfall_m += new_shortfall_m
        cum_cfads_m += cfads_m
        cum_gaap_ebitda_m += gaap_ebitda_m
        cum_dsra_draws_m += dsra_draw_m

        schedule.append({
            "quarter": q,
            "year": round_half_away(q / 4.0, 2),
            "phase": phase,
            "ratePct": round_half_away(rate_pct, 2),
            "begDebtM": round_half_away(beg_debt_m, 2),
            "grossRevM": round_half_away(gross_rev_m, 2),
            "deferredRevAmortM": round_half_away(def_rev_amort_m, 2),
            "gaapEbitdaM": round_half_away(gaap_ebitda_m, 2),
            "cfadsM": round_half_away(cfads_m, 2),
            "interestDueM": round_half_away(total_interest_due_m, 2),
            "schedPrinDueM": round_half_away(total_principal_due_m, 2),
            "opDebtServiceM": round_half_away(current_period_ds_m, 2),
            "operatingDscr": round_half_away(op_dscr, 2) if op_dscr is not None else None,
            "illustrativeContractRevToDebt": round_half_away(illus_rev_to_debt, 2) if illus_rev_to_debt is not None else None,
            "dsraDrawM": round_half_away(dsra_draw_m, 2),
            "dsraBalM": round_half_away(dsra_bal_m, 2),
            "sweepPrepayM": round_half_away(sweep_prepay_m, 2),
            "renewalPrepayM": round_half_away(renewal_prepay_this_q_m, 2),
            "interimHoldcoCallM": round_half_away(interim_holdco_call_m, 2),
            "renewalHoldcoCallM": round_half_away(renewal_resizing_call_m if q == anchor_end_q else 0.0, 2),
            "equityDistM": round_half_away(equity_dist_m, 2),
            "newShortfallM": round_half_away(new_shortfall_m, 2),
            "unpaidInterestBalM": round_half_away(unpaid_interest_bal_m, 2),
            "principalArrearsBalM": round_half_away(principal_arrears_bal_m, 2),
            "endDebtM": round_half_away(end_debt_m, 2),
            "gaapNbvM": round_half_away(gaap_nbv_m, 2),
            "econNbvM": round_half_away(econ_nbv_m, 2),
            "liquidationValM": round_half_away(liq_val_m, 2),
            "dscrBreach": dscr_breach,
            "pcvrTrap": pcvr_trap,
            "sweepActive": sweep_active,
        })
        beg_debt_m = end_debt_m

    horizon_yrs = amort_q / 4.0
    expiry_yrs = anchor_end_q / 4.0
    expiry_in_service_yrs = max(0.0, (anchor_end_q - delay_q) / 4.0)
    horizon_in_service_yrs = max(0.0, (amort_q - delay_q) / 4.0)

    gaap_nbv_expiry_m = gross_capex_m * max(0.0, 1.0 - expiry_in_service_yrs / float(filed["gaapUsefulLifeYrs"]))
    econ_nbv_expiry_m = gross_capex_m * max(0.0, 1.0 - expiry_yrs / inp["siliconEconomicLifeYrs"])
    liq_val_expiry_m = econ_nbv_expiry_m * (1.0 - inp["secondaryMarketHaircutPct"] / 100.0)

    gaap_nbv_mat_m = gross_capex_m * max(0.0, 1.0 - horizon_in_service_yrs / float(filed["gaapUsefulLifeYrs"]))
    econ_nbv_mat_m = gross_capex_m * max(0.0, 1.0 - horizon_yrs / inp["siliconEconomicLifeYrs"])
    liq_val_mat_m = econ_nbv_mat_m * (1.0 - inp["secondaryMarketHaircutPct"] / 100.0)

    remaining_debt_mat_m = beg_debt_m
    unpaid_claim_m = remaining_debt_mat_m + unpaid_interest_bal_m
    dsra_applied_m = min(unpaid_claim_m, dsra_bal_m)
    silicon_recovery_m = min(max(0.0, unpaid_claim_m - dsra_applied_m), liq_val_mat_m)
    collateral_recovery_m = dsra_applied_m + silicon_recovery_m
    gross_shortfall_after_collateral_m = max(0.0, unpaid_claim_m - collateral_recovery_m)

    # M7: Explicit IREN termination toggle (no 1-quarter cliff flip!)
    remarketing_active = bool(pg == "limited_remarketing" and inp["irenTrancheTerminated"])
    if pg == "unconditional" or remarketing_active:
        maturity_holdco_call_m = gross_shortfall_after_collateral_m
        spv_lender_loss_m = 0.0
        loss_bearer = "HoldCo Parent Guarantee" if pg == "unconditional" else "Parent Remarketing Guarantee (Tranche Terminated)"
    elif pg == "corporate_all_assets":
        maturity_holdco_call_m = gross_shortfall_after_collateral_m
        spv_lender_loss_m = 0.0
        loss_bearer = "Corporate All-Assets Borrowers"
    else:
        maturity_holdco_call_m = 0.0
        spv_lender_loss_m = gross_shortfall_after_collateral_m
        loss_bearer = "SPV Lenders (Non-Recourse)"

    total_holdco_calls_m = cum_interim_holdco_calls_m + renewal_resizing_call_m + maturity_holdco_call_m

    # Contract-Expiry Walk-Away Recovery (evaluated on pre-renewal debt + unpaid interest at anchor_end_q)
    expiry_claim_m = debt_at_expiry_pre_renewal_m + unpaid_interest_at_expiry_m
    expiry_dsra_applied_m = min(expiry_claim_m, dsra_at_contract_expiry_m)
    expiry_silicon_rec_m = min(max(0.0, expiry_claim_m - expiry_dsra_applied_m), liq_val_expiry_m)
    expiry_collateral_rec_m = expiry_dsra_applied_m + expiry_silicon_rec_m
    expiry_cushion_m = (dsra_at_contract_expiry_m + liq_val_expiry_m) - expiry_claim_m
    expiry_shortfall_m = max(0.0, expiry_claim_m - expiry_collateral_rec_m)
    expiry_spv_recovery_pct = (100.0 * expiry_collateral_rec_m / expiry_claim_m) if expiry_claim_m > 1e-9 else 100.0
    if pg in ("unconditional", "corporate_all_assets") or remarketing_active:
        expiry_holdco_call_m = expiry_shortfall_m
        expiry_spv_loss_m = 0.0
    else:
        expiry_holdco_call_m = 0.0
        expiry_spv_loss_m = expiry_shortfall_m

    # C2: Exact Contractual Tail Break-Even GPU Rate (independent of stressed tail arrears!)
    contractual_peak_tail_ds_m = _compute_contractual_tail_peak_ds(
        debt_at_expiry_pre_renewal_m,
        inp["amortProfile"],
        balloon_target_m,
        amortizable_m,
        principal_m,
        cum_sweep_at_expiry_m,
        amort_q,
        tail_start_q,
        filed,
        inp["sofrPct"],
        level_fracs,
    )
    denom_gpu_q_m = (gpu_count * (inp["tailUtilPct"] / 100.0) * HOURS_PER_QUARTER * ebitda_margin) / 1_000_000.0
    if tail_q == 0:
        be_tail_rate_100x = None
        be_tail_rate_cov = None
        be_tail_status = "no_tail"
    elif contractual_peak_tail_ds_m <= 1e-9:
        be_tail_rate_100x = None
        be_tail_rate_cov = None
        be_tail_status = "debt_paid_off"
    elif denom_gpu_q_m > 1e-9:
        be_tail_rate_100x = contractual_peak_tail_ds_m / denom_gpu_q_m
        be_tail_rate_cov = (contractual_peak_tail_ds_m * min_dscr_covenant) / denom_gpu_q_m if min_dscr_covenant is not None else None
        be_tail_status = "ok"
    else:
        be_tail_rate_100x = None
        be_tail_rate_cov = None
        be_tail_status = "no_tail"

    be_resale_pct_capex_expiry = (
        100.0 * max(0.0, expiry_claim_m - dsra_at_contract_expiry_m) / gross_capex_m
        if gross_capex_m > 1e-9 else 0.0
    )

    # Standard non-negative PE/project-finance equity MOIC
    residual_equity_value_m = max(0.0, (dsra_bal_m - dsra_applied_m) + (liq_val_mat_m - silicon_recovery_m))
    total_equity_inflows_m = cum_equity_dist_m + residual_equity_value_m
    total_equity_invested_m = total_sponsor_equity_m + total_holdco_calls_m
    net_equity_profit_m = total_equity_inflows_m - total_equity_invested_m
    if total_equity_invested_m > 1e-9:
        equity_moic: float | None = total_equity_inflows_m / total_equity_invested_m
        equity_moic_status = "ok"
    else:
        equity_moic = None
        equity_moic_status = "zero_sponsor_equity"

    # Overall Stress Verdict (C3 Event of Default + M4 no fake Cash Trap on ordinary $1.3B sweep)
    spv_loss_2dp = round_half_away(spv_lender_loss_m, 2)
    calls_2dp = round_half_away(total_holdco_calls_m, 2)
    ren_req_2dp = round_half_away(renewal_prepay_required_m, 2)
    if spv_lender_loss_m > 1e-3:
        stress_status = "spv_lender_loss"
        stress_label = f"SPV Lender Loss (${round_half_away(spv_loss_2dp, 1):.1f}M)"
    elif total_holdco_calls_m > 1e-3:
        if pg == "corporate_all_assets":
            stress_status = "corporate_refi_shortfall"
            stress_label = f"Corporate Refi Gap (${round_half_away(calls_2dp, 1):.1f}M)"
        else:
            stress_status = "holdco_guarantee_call"
            stress_label = f"HoldCo Guarantee Call (${round_half_away(calls_2dp, 1):.1f}M)"
    elif first_payment_shortfall_q is not None:
        stress_status = "payment_shortfall"
        stress_label = f"Debt Service Shortfall (Q{first_payment_shortfall_q})"
    elif ltc_covenant_breach:
        stress_status = "ltc_breach"
        cap_word = "Draw Cap" if filed.get("maxLtcCapType") == "draw_date_cap" else "LTC Covenant"
        stress_label = f"{cap_word} Breach (>{max_ltc_covenant:.0f}%)"
    elif first_covenant_breach_q is not None:
        stress_status = "dscr_event_of_default"
        stress_label = f"DSCR Event of Default (Q{first_covenant_breach_q})"
    elif renewal_prepay_required_m > 1e-3:
        stress_status = "renewal_prepay_triggered"
        stress_label = f"Renewal Prepay Triggered (${round_half_away(ren_req_2dp, 1):.1f}M)"
    elif first_cash_trap_q is not None:
        stress_status = "cash_trap"
        stress_label = f"Cash Trap / Sweep Active (Q{first_cash_trap_q})"
    elif ordinary_floor_sweep_quarters > 0:
        stress_status = "performing"
        stress_label = "Performing (Min. DDTL Sweep)"
    else:
        stress_status = "performing"
        stress_label = "Performing (Full Paydown)"

    avg_anchor_dscr = (sum(anchor_dscrs) / len(anchor_dscrs)) if anchor_dscrs else None
    avg_tail_dscr = (sum(tail_dscrs) / len(tail_dscrs)) if tail_dscrs else None
    standalone_mat_recovery_pct = (100.0 * collateral_recovery_m / unpaid_claim_m) if unpaid_claim_m > 1e-9 else 100.0
    total_principal_repaid_m = cum_sched_prin_paid_m + cum_sweep_prepay_m + cum_renewal_prepay_m

    bdc_cliff = extract_bdc_cliff_benchmark(bdc_doc)

    return {
        "modelVersion": "1.4",
        "facility": {
            "id": facility["id"],
            "dealId": facility["dealId"],
            "ticker": facility["ticker"],
            "shortLabel": facility["shortLabel"],
            "issuer": facility["issuer"],
            "filed": filed,
        },
        "inputs": inp,
        "sizing": {
            "principalM": round_half_away(principal_m, 2),
            "grossCapexM": round_half_away(gross_capex_m, 2),
            "customerPrepaymentM": round_half_away(customer_prepay_m, 2),
            "cumDeferredRevAmortM": round_half_away(cum_def_rev_amort_m, 2),
            "uncreditedPrepaymentLiabilityM": round_half_away(uncredited_prepay_liability_m, 2),
            "prepaymentCapBound": prepay_cap_bound,
            "sponsorCapexEquityM": round_half_away(sponsor_capex_equity_m, 2),
            "initialDsraM": round_half_away(initial_dsra_m, 2),
            "totalSponsorEquityM": round_half_away(total_sponsor_equity_m, 2),
            "gpuCount": round_half_up_int(gpu_count),
            "q1EffectiveRatePct": round_half_away(q1_rate_pct, 2),
            "anchorGrossRevPerQtrM": round_half_away(anchor_gross_rev_q_m, 2),
            "nonCashDefRevPerQtrM": round_half_away(non_cash_def_rev_q_m, 2),
            "tailRatePerGpuHr": round_half_away(tail_rate_per_gpu_hr, 2),
            "tailGrossRevPerQtrM": round_half_away(tail_gross_rev_q_m, 2),
            "activeAnchorQuarters": active_anchor_q,
            "tailQuarters": tail_q,
            "anchorEndQuarter": anchor_end_q,
            "ltcCovenantBreach": ltc_covenant_breach,
        },
        "waterfallSummary": {
            "stressStatus": stress_status,
            "stressLabel": stress_label,
            "lossBearer": loss_bearer,
            "avgAnchorDscr": round_half_away(avg_anchor_dscr, 2) if avg_anchor_dscr is not None else None,
            "avgTailDscr": round_half_away(avg_tail_dscr, 2) if avg_tail_dscr is not None else None,
            "minOperatingDscr": round_half_away(min_operating_dscr, 2) if min_operating_dscr is not None else None,
            "minTailDscr": round_half_away(min_tail_dscr, 2) if min_tail_dscr is not None else None,
            "firstCashTrapQuarter": first_cash_trap_q,
            "firstCovenantBreachQuarter": first_covenant_breach_q,
            "firstPaymentShortfallQuarter": first_payment_shortfall_q,
            "ordinaryFloorSweepQuarters": ordinary_floor_sweep_quarters,
            "cashTrapQuarters": cash_trap_quarters,
            "dscrBreachQuarters": dscr_breach_quarters,
            "shortfallQuarters": shortfall_quarters,
            "cumGaapEbitdaM": round_half_away(cum_gaap_ebitda_m, 2),
            "cumCfadsM": round_half_away(cum_cfads_m, 2),
            "cumInterestPaidM": round_half_away(cum_interest_paid_m, 2),
            "endingUnpaidInterestM": round_half_away(unpaid_interest_bal_m, 2),
            "endingPrincipalArrearsM": round_half_away(principal_arrears_bal_m, 2),
            "cumSchedPrincipalPaidM": round_half_away(cum_sched_prin_paid_m, 2),
            "cumSweepPrepayM": round_half_away(cum_sweep_prepay_m, 2),
            "cumRenewalPrepayM": round_half_away(cum_renewal_prepay_m, 2),
            "totalPrincipalRepaidM": round_half_away(total_principal_repaid_m, 2),
            "remainingDebtAtMaturityM": round_half_away(remaining_debt_mat_m, 2),
            "cumEquityDistM": round_half_away(cum_equity_dist_m, 2),
            "cumDsraDrawsM": round_half_away(cum_dsra_draws_m, 2),
            "endingDsraBalM": round_half_away(dsra_bal_m, 2),
            "cumNewCashShortfallM": round_half_away(cum_new_cash_shortfall_m, 2),
            "cumUnfundedOpexM": round_half_away(cum_unfunded_opex_m, 2),
            "cumInterimHoldcoCallsM": round_half_away(cum_interim_holdco_calls_m, 2),
            "renewalResizingCallM": round_half_away(renewal_resizing_call_m, 2),
            "maturityHoldcoCallM": round_half_away(maturity_holdco_call_m, 2),
            "totalHoldcoCallsM": round_half_away(total_holdco_calls_m, 2),
            "netEquityProfitM": round_half_away(net_equity_profit_m, 2),
            "equityMoic": round_half_away(equity_moic, 2) if equity_moic is not None else None,
            "equityMoicStatus": equity_moic_status,
        },
        "contractExpirySnapshot": {
            "expiryQuarter": anchor_end_q,
            "expiryYears": round_half_away(expiry_yrs, 2),
            "debtAtExpiryPreRenewalM": round_half_away(debt_at_expiry_pre_renewal_m, 2),
            "debtAtExpiryM": round_half_away(debt_at_contract_expiry_m, 2),
            "unpaidInterestAtExpiryM": round_half_away(unpaid_interest_at_expiry_m, 2),
            "totalClaimAtExpiryM": round_half_away(expiry_claim_m, 2),
            "debtAtExpiryPctPrincipal": round_half_away(100.0 * debt_at_expiry_pre_renewal_m / principal_m, 1) if principal_m > 1e-9 else 0.0,
            "dsraAtExpiryM": round_half_away(dsra_at_contract_expiry_m, 2),
            "gaapNbvAtExpiryM": round_half_away(gaap_nbv_expiry_m, 2),
            "econNbvAtExpiryM": round_half_away(econ_nbv_expiry_m, 2),
            "liquidationValAtExpiryM": round_half_away(liq_val_expiry_m, 2),
            "gaapVsLiqGapM": round_half_away(gaap_nbv_expiry_m - liq_val_expiry_m, 2),
            "expiryCollateralCushionM": round_half_away(expiry_cushion_m, 2),
            "walkAwayCollateralRecM": round_half_away(expiry_collateral_rec_m, 2),
            "walkAwayHoldcoCallM": round_half_away(expiry_holdco_call_m, 2),
            "walkAwaySpvLossM": round_half_away(expiry_spv_loss_m, 2),
            "walkAwaySpvRecoveryPct": round_half_away(expiry_spv_recovery_pct, 1),
            "projectedTailDscrAtRenewal": round_half_away(projected_tail_dscr_at_renewal, 2) if projected_tail_dscr_at_renewal is not None else None,
            "renewalPrepayRequiredM": round_half_away(renewal_prepay_required_m, 2),
            "renewalCashFlowAppliedM": round_half_away(renewal_cash_flow_applied_m, 2),
            "renewalReserveAppliedM": round_half_away(renewal_reserve_applied_m, 2),
            "renewalResizingCallM": round_half_away(renewal_resizing_call_m, 2),
            "renewalPrepayInverseOrderM": round_half_away(renewal_prepay_inverse_order_m, 2),
            "renewalInverseHoldcoCallM": round_half_away(renewal_inverse_holdco_call_m, 2),
            "breakevenResalePctCapex": round_half_away(be_resale_pct_capex_expiry, 1),
        },
        "maturityRecovery": {
            "horizonQuarters": amort_q,
            "horizonYears": round_half_away(horizon_yrs, 2),
            "unpaidClaimM": round_half_away(unpaid_claim_m, 2),
            "dsraAppliedM": round_half_away(dsra_applied_m, 2),
            "gaapNbvAtMaturityM": round_half_away(gaap_nbv_mat_m, 2),
            "econNbvAtMaturityM": round_half_away(econ_nbv_mat_m, 2),
            "liquidationValAtMaturityM": round_half_away(liq_val_mat_m, 2),
            "siliconRecoveryM": round_half_away(silicon_recovery_m, 2),
            "collateralRecoveryM": round_half_away(collateral_recovery_m, 2),
            "holdcoGuaranteeCallM": round_half_away(maturity_holdco_call_m, 2),
            "totalHoldcoCallsM": round_half_away(total_holdco_calls_m, 2),
            "spvLenderLossM": round_half_away(spv_lender_loss_m, 2),
            "standaloneRecoveryPct": round_half_away(standalone_mat_recovery_pct, 1),
            "contractualPeakTailDsM": round_half_away(contractual_peak_tail_ds_m, 2),
            "breakevenTailStatus": be_tail_status,
            "breakevenTailRate100x": round_half_away(be_tail_rate_100x, 2) if be_tail_rate_100x is not None else None,
            "breakevenTailRateCovenant": round_half_away(be_tail_rate_cov, 2) if be_tail_rate_cov is not None else None,
        },
        "bdcBenchmark": bdc_cliff,
        "schedule": schedule,
    }


def _comparison_row_from_result(res: dict[str, Any], row_basis: str) -> dict[str, Any]:
    f = res["facility"]["filed"]
    s = res["sizing"]
    w = res["waterfallSummary"]
    e = res["contractExpirySnapshot"]
    m = res["maturityRecovery"]
    return {
        "facilityId": res["facility"]["id"],
        "shortLabel": res["facility"]["shortLabel"],
        "ticker": res["facility"]["ticker"],
        "rowBasis": row_basis,
        "principalM": s["principalM"],
        "q1RatePct": s["q1EffectiveRatePct"],
        "parentGuarantee": f["parentGuarantee"],
        "parentGuaranteeLabel": f["parentGuaranteeLabel"],
        "minDscrFiled": f["minDscrFiled"],
        "disclosureStatus": f["disclosureStatus"],
        "tailQuarters": s["tailQuarters"],
        "debtAtExpiryM": e["debtAtExpiryPreRenewalM"],
        "totalClaimAtExpiryM": e["totalClaimAtExpiryM"],
        "debtAtExpiryPctPrincipal": e["debtAtExpiryPctPrincipal"],
        "walkAwaySpvRecoveryPct": e["walkAwaySpvRecoveryPct"],
        "walkAwayHoldcoCallM": e["walkAwayHoldcoCallM"],
        "walkAwaySpvLossM": e["walkAwaySpvLossM"],
        "minTailDscr": w["minTailDscr"],
        "remainingDebtAtMaturityM": w["remainingDebtAtMaturityM"],
        "totalHoldcoCallsM": m["totalHoldcoCallsM"],
        "spvLenderLossM": m["spvLenderLossM"],
        "breakevenTailRate100x": m["breakevenTailRate100x"],
        "stressStatus": w["stressStatus"],
        "stressLabel": w["stressLabel"],
    }


def run_facility_comparison(
    deals_doc: dict[str, Any] | None = None,
    bdc_doc: dict[str, Any] | None = None,
    override_inputs: dict[str, Any] | None = None,
    active_result: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """
    Run all 4 modeled GPU facilities side-by-side.
    C4 fix: the active facility row uses the exact live `active_result` (or full `override_inputs`)
    so the comparison table NEVER contradicts the headline KPIs; non-active peer rows use
    each peer's own defaults + active macro shocks and are explicitly labeled `defaults_plus_macro`.
    """
    macro_keys = ("sofrPct", "tailRateHaircutPct", "tailUtilPct", "energizationDelayQuarters", "siliconEconomicLifeYrs", "secondaryMarketHaircutPct")
    active_fid = (
        active_result["facility"]["id"]
        if isinstance(active_result, dict) and isinstance(active_result.get("facility"), dict)
        else (override_inputs.get("facilityId") if isinstance(override_inputs, dict) else None)
    )
    rows: list[dict[str, Any]] = []
    for fid in FACILITY_ORDER:
        if active_result is not None and fid == active_fid:
            rows.append(_comparison_row_from_result(active_result, "active_scenario"))
            continue
        if active_result is None and override_inputs and fid == active_fid:
            res = compute_gpu_spv_model(deals_doc, bdc_doc, override_inputs)
            rows.append(_comparison_row_from_result(res, "active_scenario"))
            continue
        patch: dict[str, Any] = {"facilityId": fid}
        if override_inputs:
            for k in macro_keys:
                if k in override_inputs and override_inputs[k] is not None:
                    patch[k] = override_inputs[k]
        res = compute_gpu_spv_model(deals_doc, bdc_doc, patch)
        rows.append(_comparison_row_from_result(res, "defaults_plus_macro"))
    return rows


def build_residual_sensitivity_grid(
    deals_doc: dict[str, Any] | None = None,
    bdc_doc: dict[str, Any] | None = None,
    base_inputs: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Build a 4x4 matrix of Tail Rate Haircut (0%, 30%, 50%, 70%) x Silicon Economic Life (3, 4, 5, 6 yrs)."""
    haircuts = (0.0, 30.0, 50.0, 70.0)
    lives = (3.0, 4.0, 5.0, 6.0)
    cells: list[dict[str, Any]] = []
    for hc in haircuts:
        for life in lives:
            merged = dict(base_inputs or {})
            merged["tailRateHaircutPct"] = hc
            merged["siliconEconomicLifeYrs"] = life
            res = compute_gpu_spv_model(deals_doc, bdc_doc, merged)
            cells.append({
                "tailRateHaircutPct": hc,
                "siliconEconomicLifeYrs": life,
                "minTailDscr": res["waterfallSummary"]["minTailDscr"],
                "walkAwaySpvRecoveryPct": res["contractExpirySnapshot"]["walkAwaySpvRecoveryPct"],
                "walkAwayHoldcoCallM": res["contractExpirySnapshot"]["walkAwayHoldcoCallM"],
                "walkAwaySpvLossM": res["contractExpirySnapshot"]["walkAwaySpvLossM"],
                "totalHoldcoCallsM": res["maturityRecovery"]["totalHoldcoCallsM"],
                "spvLenderLossM": res["maturityRecovery"]["spvLenderLossM"],
                "stressStatus": res["waterfallSummary"]["stressStatus"],
            })
    return cells


def _csv_val(v: Any) -> Any:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "True" if v else "False"
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return v


def schedule_to_csv(result: dict[str, Any]) -> str:
    """Serialize the quarterly waterfall schedule to RFC 4180 CSV (exact parity with JS)."""
    cols = [
        "quarter", "year", "phase", "ratePct", "begDebtM", "grossRevM",
        "deferredRevAmortM", "gaapEbitdaM", "cfadsM", "interestDueM",
        "schedPrinDueM", "opDebtServiceM", "operatingDscr", "illustrativeContractRevToDebt",
        "dsraDrawM", "dsraBalM", "sweepPrepayM", "renewalPrepayM", "interimHoldcoCallM", "renewalHoldcoCallM",
        "equityDistM", "newShortfallM", "unpaidInterestBalM", "principalArrearsBalM",
        "endDebtM", "gaapNbvM", "econNbvM", "liquidationValM",
        "dscrBreach", "pcvrTrap", "sweepActive",
    ]
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(cols)
    for row in result["schedule"]:
        writer.writerow([_csv_val(row.get(c)) for c in cols])
    return buf.getvalue()


def comparison_to_csv(rows: list[dict[str, Any]]) -> str:
    """Serialize the 4-facility comparison league table to CSV."""
    cols = [
        "facilityId", "shortLabel", "ticker", "rowBasis", "principalM", "q1RatePct",
        "parentGuarantee", "minDscrFiled", "disclosureStatus", "tailQuarters",
        "debtAtExpiryM", "totalClaimAtExpiryM", "debtAtExpiryPctPrincipal",
        "walkAwaySpvRecoveryPct", "walkAwayHoldcoCallM", "walkAwaySpvLossM",
        "minTailDscr", "remainingDebtAtMaturityM", "totalHoldcoCallsM",
        "spvLenderLossM", "breakevenTailRate100x", "stressStatus",
    ]
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(cols)
    for row in rows:
        writer.writerow([_csv_val(row.get(c)) for c in cols])
    return buf.getvalue()


def format_markdown_memo(result: dict[str, Any], comparison: list[dict[str, Any]] | None = None) -> str:
    f = result["facility"]
    filed = f["filed"]
    s = result["sizing"]
    w = result["waterfallSummary"]
    e = result["contractExpirySnapshot"]
    m = result["maturityRecovery"]
    b = result["bdcBenchmark"]

    def _fmt(v: Any, prefix: str = "", suffix: str = "") -> str:
        if v is None:
            return "N/A (undisclosed/n.a.)"
        return f"{prefix}{v}{suffix}"

    lines = [
        f"# GPU SPV Contract-Tail & Residual-Value Waterfall (v1.4) — {f['shortLabel']}",
        "",
        f"- **Issuer / SPV:** {f['issuer']} (`{f['ticker']}`)",
        f"- **Filed Commitment & Pricing:** `${s['principalM']:,.1f}M` · {filed['benchmarkLabel']} (Q1 eff. `{s['q1EffectiveRatePct']:.2f}%` at `{result['inputs']['sofrPct']:.2f}%` illustrative SOFR vs. Q3 2026 BDC-implied ~3.76%)",
        f"- **Parent Recourse:** {filed['parentGuaranteeLabel']}",
        f"- **Disclosure Note:** {filed['disclosureNote']}",
        "",
        "## Key Outputs",
        "",
        f"- **Status:** `{w['stressLabel']}` (Loss Bearer: `{w['lossBearer']}`)",
        f"- **Total HoldCo / Corporate Calls:** `${m['totalHoldcoCallsM']:,.1f}M` (Interim `${w['cumInterimHoldcoCallsM']:,.1f}M` + Pro-Rata Renewal Resizing `${w['renewalResizingCallM']:,.1f}M` + Maturity `${w['maturityHoldcoCallM']:,.1f}M`) · Inverse-Order Renewal Alternative (s.2.09(b)(vi)): `${e['renewalPrepayInverseOrderM']:,.1f}M` prepay (`${e['renewalInverseHoldcoCallM']:,.1f}M` HoldCo call) · SPV Lender Loss: `${m['spvLenderLossM']:,.1f}M`",
        f"- **Implied Hardware CapEx / GPUs:** `${s['grossCapexM']:,.1f}M` (`{s['gpuCount']:,}` GPUs @ `${result['inputs']['allInCostPerGpuUsd']:,.0f}`/GPU; `${s['customerPrepaymentM']:,.1f}M` deferred rev prepayment [`${s['cumDeferredRevAmortM']:,.1f}M` amortized, `${s['uncreditedPrepaymentLiabilityM']:,.1f}M` uncredited liability], `${s['totalSponsorEquityM']:,.1f}M` total sponsor equity incl. `${s['initialDsraM']:,.1f}M` initial reserve)",
        f"- **Coverage:** Anchor avg DSCR `{_fmt(w['avgAnchorDscr'], '', 'x')}` · Tail min DSCR `{_fmt(w['minTailDscr'], '', 'x')}` · Filed min DSCR `{_fmt(filed['minDscrFiled'], '', 'x')}`",
        f"- **At Contract Expiry (Q{e['expiryQuarter']} / Yr {e['expiryYears']}):** Pre-renewal claim `${e['totalClaimAtExpiryM']:,.1f}M` (`{e['debtAtExpiryPctPrincipal']:.1f}%` of principal) vs. GAAP NBV `${e['gaapNbvAtExpiryM']:,.1f}M` vs. Distressed Silicon Resale `${e['liquidationValAtExpiryM']:,.1f}M` (Cushion `${e['expiryCollateralCushionM']:+,.1f}M`)",
        f"- **Walk-Away Recovery at Expiry:** Collateral recovery `{e['walkAwaySpvRecoveryPct']:.1f}%` · HoldCo/Corp Call `${e['walkAwayHoldcoCallM']:,.1f}M` · SPV Lender Loss `${e['walkAwaySpvLossM']:,.1f}M` · Break-Even Resale `{e['breakevenResalePctCapex']:.1f}%` of CapEx",
        f"- **Contractual Tail Break-Even GPU Rate:** 1.00x DSCR `{_fmt(m['breakevenTailRate100x'], '$', '/GPU-hr')}` · Covenant DSCR `{_fmt(m['breakevenTailRateCovenant'], '$', '/GPU-hr')}` (`{m['breakevenTailStatus']}`)",
        f"- **CoreWeave BDC Reference Cliff (Sep 30, 2026 ASC 820):** DDTL 5.5 `{_fmt(b['ddtl55MinPx'])}-{_fmt(b['ddtl55MaxPx'])}`% of par (`{b['ddtl55PositionCount']}` priced of `{b['ddtl55TotalPositionCount']}` positions, `${b['ddtl55FundedParM']}M` funded / `${b['ddtl55UnfundedM']}M` unfunded) vs. `{b['holdcoUnsecCount']}` Unsecured HoldCo mark (GECC `{_fmt(b['holdcoUnsecPx'])}`%; `{_fmt(b['observedCliffMedianPts'])}` pt median cliff)",
        "",
    ]
    if comparison:
        lines.extend([
            "## 4-Facility Structural Comparison",
            "",
            "| Facility | Basis | Size ($M) | Q1 Rate | Recourse | Tail Qtrs | Claim @ Expiry ($M) | Walk-Away Rec | Total HoldCo/Corp Calls ($M) | SPV Loss ($M) | Status |",
            "| --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | --- |",
        ])
        for r in comparison:
            lines.append(
                f"| {r['shortLabel']} | {r['rowBasis']} | {r['principalM']:,.0f} | {r['q1RatePct']:.2f}% | {r['parentGuarantee']} | {r['tailQuarters']} | {r['totalClaimAtExpiryM']:,.1f} | {r['walkAwaySpvRecoveryPct']:.1f}% | {r['totalHoldcoCallsM']:,.1f} | {r['spvLenderLossM']:,.1f} | {r['stressLabel']} |"
            )
        lines.append("")
    return "\n".join(lines)


def main() -> int:
    ap = argparse.ArgumentParser(description="Compute & Power RegWatch — Model #2: GPU SPV Waterfall (v1.2)")
    ap.add_argument("--facility", default="crwv_ddtl_55", choices=list(FACILITY_ORDER))
    ap.add_argument("--sofr", type=float, default=None)
    ap.add_argument("--ltc", type=float, default=None)
    ap.add_argument("--tail-haircut", type=float, default=None)
    ap.add_argument("--delay-qtrs", type=int, default=None)
    ap.add_argument("--silicon-life", type=float, default=None)
    ap.add_argument("--all-facilities", action="store_true")
    ap.add_argument("--json-out", type=Path, default=None)
    ap.add_argument("--csv-out", type=Path, default=None)
    args = ap.parse_args()

    deals_doc, bdc_doc, _stress = load_datasets()
    overrides: dict[str, Any] = {"facilityId": args.facility}
    if args.sofr is not None:
        overrides["sofrPct"] = args.sofr
    if args.ltc is not None:
        overrides["ltcPct"] = args.ltc
    if args.tail_haircut is not None:
        overrides["tailRateHaircutPct"] = args.tail_haircut
    if args.delay_qtrs is not None:
        overrides["energizationDelayQuarters"] = args.delay_qtrs
    if args.silicon_life is not None:
        overrides["siliconEconomicLifeYrs"] = args.silicon_life

    res = compute_gpu_spv_model(deals_doc, bdc_doc, overrides)
    comp = run_facility_comparison(deals_doc, bdc_doc, overrides, active_result=res)

    if args.json_out:
        payload = {"result": res, "comparison": comp} if args.all_facilities else res
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    if args.csv_out:
        args.csv_out.parent.mkdir(parents=True, exist_ok=True)
        args.csv_out.write_text(schedule_to_csv(res), encoding="utf-8")

    print(format_markdown_memo(res, comp if args.all_facilities else None))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
