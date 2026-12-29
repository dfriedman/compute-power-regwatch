#!/usr/bin/env python3
"""
Compute & Power RegWatch — Model #3: Life Insurer Statutory RBC, NAIC Migration &
Extension-Wall Stress Model (v1.1 — Post Stage 4 Red-Team Hardening).

Python 3.11 Standard Library Only. Bit-for-bit numerical & text parity with
js/insurer_rbc_model.js (verified via scripts/model_audit_harness.py --model insurer_rbc).

Primary Regulatory & Statutory Filing Sources:
  - Corebridge / American General Life (AGL, NAIC #60488): YE 2025 NAIC Annual Statement pp. 2-3 & Schedule D Part 1
  - MetLife / Metropolitan Life (MLIC, NAIC #65978): YE 2025 NAIC Annual Statement pp. 2-3 & Schedule D Part 1
    + Q3 2026 Quarterly Statement Schedule D Part 3 (observed NAIC migrations & acquisitions)
  - Prudential / PICA (NAIC #68241): YE 2025 NAIC Annual Statement Vol. 1 pp. 2-3 & Vol. 2 Schedule D Part 1
  - NAIC Life Risk-Based Capital (RBC) 20-Designation C-1 Bond Base Factors (Schedule LR002, YE 2021-present)
  - NAIC Life RBC Tax Effect Factors (Schedule LR030: 0.1680 for NAIC 1-5 & size factor; 0.2100 for NAIC 6 base)
  - NAIC SSAP No. 26 (Bonds) / SSAP No. 43 (Asset-Backed Securities) Statutory Valuation Rules

Usage:
  python scripts/model_insurer_rbc.py
  python scripts/model_insurer_rbc.py --insurer corebridge_agl --notches 2 --spread-bps 150
  python scripts/model_insurer_rbc.py --all-insurers --json-out .cache/insurer_rbc_all.json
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

MODEL_VERSION = "1.1"
SIZE_FACTOR_TAX_FACTOR = 0.1680
STRICT_DEC_RE = re.compile(r"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$")


# ---------------------------------------------------------------------------
# Cross-Runtime Identical Parsing, Date & Rounding Helpers (matches JS)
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
    """Strict cross-runtime decimal parser (rejects bool, hex, underscores, NaN/Inf)."""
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
    """Strict cross-runtime boolean parser."""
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


def days_from_civil(year: int, month: int, day: int) -> int:
    """Pure integer civil date -> days since 1970-01-01 (Howard Hinnant algorithm)."""
    y = year - (1 if month <= 2 else 0)
    era = (y if y >= 0 else y - 399) // 400
    yoe = y - era * 400
    m_adj = month + (9 if month <= 2 else -3)
    doy = (153 * m_adj + 2) // 5 + day - 1
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    return era * 146097 + doe - 719468


def parse_date_to_days(date_str: str | None) -> int | None:
    """Parse YYYY-MM-DD or MM/DD/YYYY into exact integer UTC day count."""
    if not date_str or not isinstance(date_str, str):
        return None
    s = date_str.strip()
    m_iso = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", s)
    if m_iso:
        return days_from_civil(int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3)))
    m_us = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})$", s)
    if m_us:
        return days_from_civil(int(m_us.group(3)), int(m_us.group(1)), int(m_us.group(2)))
    return None


# ---------------------------------------------------------------------------
# Official NAIC Life RBC 20-Designation C-1 Bond Factor Schedule (LR002/LR030)
# ---------------------------------------------------------------------------

NAIC_FACTOR_SCHEDULE: list[dict[str, Any]] = [
    {"subtier": "1.A", "tier": 1, "nrsro": "AAA",  "preTaxPct": 0.158,  "taxFactor": 0.1680},
    {"subtier": "1.B", "tier": 1, "nrsro": "AA+",  "preTaxPct": 0.271,  "taxFactor": 0.1680},
    {"subtier": "1.C", "tier": 1, "nrsro": "AA",   "preTaxPct": 0.419,  "taxFactor": 0.1680},
    {"subtier": "1.D", "tier": 1, "nrsro": "AA-",  "preTaxPct": 0.523,  "taxFactor": 0.1680},
    {"subtier": "1.E", "tier": 1, "nrsro": "A+",   "preTaxPct": 0.657,  "taxFactor": 0.1680},
    {"subtier": "1.F", "tier": 1, "nrsro": "A",    "preTaxPct": 0.816,  "taxFactor": 0.1680},
    {"subtier": "1.G", "tier": 1, "nrsro": "A-",   "preTaxPct": 1.016,  "taxFactor": 0.1680},
    {"subtier": "2.A", "tier": 2, "nrsro": "BBB+", "preTaxPct": 1.261,  "taxFactor": 0.1680},
    {"subtier": "2.B", "tier": 2, "nrsro": "BBB",  "preTaxPct": 1.523,  "taxFactor": 0.1680},
    {"subtier": "2.C", "tier": 2, "nrsro": "BBB-", "preTaxPct": 2.168,  "taxFactor": 0.1680},
    {"subtier": "3.A", "tier": 3, "nrsro": "BB+",  "preTaxPct": 3.151,  "taxFactor": 0.1680},
    {"subtier": "3.B", "tier": 3, "nrsro": "BB",   "preTaxPct": 4.537,  "taxFactor": 0.1680},
    {"subtier": "3.C", "tier": 3, "nrsro": "BB-",  "preTaxPct": 6.017,  "taxFactor": 0.1680},
    {"subtier": "4.A", "tier": 4, "nrsro": "B+",   "preTaxPct": 7.386,  "taxFactor": 0.1680},
    {"subtier": "4.B", "tier": 4, "nrsro": "B",    "preTaxPct": 9.535,  "taxFactor": 0.1680},
    {"subtier": "4.C", "tier": 4, "nrsro": "B-",   "preTaxPct": 12.428, "taxFactor": 0.1680},
    {"subtier": "5.A", "tier": 5, "nrsro": "CCC+", "preTaxPct": 16.942, "taxFactor": 0.1680},
    {"subtier": "5.B", "tier": 5, "nrsro": "CCC",  "preTaxPct": 23.798, "taxFactor": 0.1680},
    {"subtier": "5.C", "tier": 5, "nrsro": "CCC-", "preTaxPct": 30.000, "taxFactor": 0.1680},
    {"subtier": "6",   "tier": 6, "nrsro": "CC/D", "preTaxPct": 30.000, "taxFactor": 0.2100},
]

NAIC_INDEX_BY_SUBTIER: dict[str, int] = {
    row["subtier"]: idx for idx, row in enumerate(NAIC_FACTOR_SCHEDULE)
}

INSURER_SCOPES: list[str] = [
    "all_sample",
    "corebridge_agl",
    "metlife_mlic",
    "prudential_pica",
]

SHOCK_SCOPES: dict[str, str] = {
    "all_positions": "All Specialized AI/DC Holdings",
    "dc_abs_only": "Multi-Site Data-Center ABS Only",
    "plr_only": "Private Letter Rated (PL) Holdings Only",
    "single_site_and_neocloud": "Single-Site / JV & Neocloud GPU Debt",
    "extension_wall_ex_beignet": "2045+ ARD Extension-Wall ABS Only",
    "naic2_fallen_angel": "NAIC 2 (2.A–2.C) Fallen-Angel Cohort",
}

TAX_BASES: dict[str, str] = {
    "after_tax": "NAIC LR030 After-Tax C-1 (83.2% NAIC 1–5; 79.0% NAIC 6 base)",
    "pre_tax": "NAIC LR002 Gross Pre-Tax C-1 Base Factors",
}

POST_ARD_AMORT_MODES: dict[str, str] = {
    "bullet_upper_bound": "Bullet to Legal Final (Upper Bound — No Post-ARD Sweep)",
    "amort_30yr": "Equal-Principal Post-ARD Sweep (Up to 30 yrs, capped at Legal Final)",
    "amort_20yr": "Equal-Principal Post-ARD Sweep (Up to 20 yrs, capped at Legal Final)",
    "amort_15yr": "Equal-Principal Post-ARD Sweep (Up to 15 yrs, capped at Legal Final)",
    "amort_10yr": "Equal-Principal Post-ARD Sweep (Up to 10 yrs, capped at Legal Final)",
}

POST_ARD_AMORT_YEARS: dict[str, float | None] = {
    "bullet_upper_bound": None,
    "amort_30yr": 30.0,
    "amort_20yr": 20.0,
    "amort_15yr": 15.0,
    "amort_10yr": 10.0,
}

BUCKET_ORDER: list[str] = [
    "dc_abs_lease_backed",
    "dc_single_site_or_jv",
    "hyperscaler_spv_project",
    "neocloud_gpu",
]

BUCKET_LABELS: dict[str, str] = {
    "dc_abs_lease_backed": "Data-Center ABS",
    "dc_single_site_or_jv": "Single-Site / Project Loan",
    "hyperscaler_spv_project": "Hyperscaler Off-BS SPV (Beignet)",
    "neocloud_gpu": "Neocloud GPU Debt",
}

DEFAULT_INSURER_RBC_INPUTS: dict[str, Any] = {
    "insurerScope": "all_sample",
    "migrationNotches": 2,
    "shockScope": "all_positions",
    "plrExtraNotches": 0,
    "applyObservedQ3Migrations": True,
    "spreadWideningBps": 150.0,
    "extensionSharePct": 100.0,
    "postArdAmortMode": "bullet_upper_bound",
    "illustrativeArdYears": 5.0,
    "taxBasis": "after_tax",
    "bsfMultiplier": 1.0,
    "targetRbcPct": 400.0,
    "reinsuranceCessionPct": 0.0,
}

SCENARIO_PRESETS: dict[str, dict[str, Any]] = {
    "two_notch_extension": {
        "id": "two_notch_extension",
        "title": "What if ratings slip 2 notches & 2045+ ABS extend?",
        "subtitle": "All 3 insurers · +2 notches · +150 bps · 100% bullet extension upper bound · incl. Q3 migrations",
        "inputs": {
            "insurerScope": "all_sample",
            "migrationNotches": 2,
            "shockScope": "all_positions",
            "plrExtraNotches": 0,
            "applyObservedQ3Migrations": True,
            "spreadWideningBps": 150.0,
            "extensionSharePct": 100.0,
            "postArdAmortMode": "bullet_upper_bound",
            "illustrativeArdYears": 5.0,
            "taxBasis": "after_tax",
            "bsfMultiplier": 1.0,
            "targetRbcPct": 400.0,
            "reinsuranceCessionPct": 0.0,
        },
    },
    "agl_fallen_angel": {
        "id": "agl_fallen_angel",
        "title": "What if Corebridge's NAIC 2 book falls to NAIC 3?",
        "subtitle": "Corebridge AGL ($3.09B) · NAIC 2 fallen-angel +2 notches · +1 PLR haircut · +200 bps",
        "inputs": {
            "insurerScope": "corebridge_agl",
            "migrationNotches": 2,
            "shockScope": "naic2_fallen_angel",
            "plrExtraNotches": 1,
            "applyObservedQ3Migrations": False,
            "spreadWideningBps": 200.0,
            "extensionSharePct": 100.0,
            "postArdAmortMode": "bullet_upper_bound",
            "illustrativeArdYears": 5.0,
            "taxBasis": "after_tax",
            "bsfMultiplier": 1.0,
            "targetRbcPct": 400.0,
            "reinsuranceCessionPct": 0.0,
        },
    },
    "plr_svo_challenge": {
        "id": "plr_svo_challenge",
        "title": "What if NAIC SVO haircuts Private Letter Ratings by 3 notches?",
        "subtitle": "All 3 insurers · 16 PLR CUSIPs ($488.5M) down 3 notches · +125 bps · 50% extension",
        "inputs": {
            "insurerScope": "all_sample",
            "migrationNotches": 0,
            "shockScope": "all_positions",
            "plrExtraNotches": 3,
            "applyObservedQ3Migrations": True,
            "spreadWideningBps": 125.0,
            "extensionSharePct": 50.0,
            "postArdAmortMode": "bullet_upper_bound",
            "illustrativeArdYears": 5.0,
            "taxBasis": "after_tax",
            "bsfMultiplier": 1.0,
            "targetRbcPct": 400.0,
            "reinsuranceCessionPct": 0.0,
        },
    },
    "severe_ai_bust": {
        "id": "severe_ai_bust",
        "title": "Severe AI Bust: 3-notch slide + 350 bps + full 2045–55 extension",
        "subtitle": "Corebridge AGL · +3 notches (+1 extra PLR) · +350 bps spread shock · 100% bullet extension",
        "inputs": {
            "insurerScope": "corebridge_agl",
            "migrationNotches": 3,
            "shockScope": "all_positions",
            "plrExtraNotches": 1,
            "applyObservedQ3Migrations": True,
            "spreadWideningBps": 350.0,
            "extensionSharePct": 100.0,
            "postArdAmortMode": "bullet_upper_bound",
            "illustrativeArdYears": 5.0,
            "taxBasis": "after_tax",
            "bsfMultiplier": 1.0,
            "targetRbcPct": 400.0,
            "reinsuranceCessionPct": 0.0,
        },
    },
}


# ---------------------------------------------------------------------------
# Exact Semi-Annual Bond Pricing, Implied Yield & Modified Duration
# ---------------------------------------------------------------------------

def bond_price_ratio(coupon_rate: float, ytm: float, years: float) -> float:
    """Closed-form semi-annual bond price as a ratio of par (1.0 = par)."""
    n_periods = max(0.01, float(years)) * 2.0
    r = float(ytm) / 2.0
    c_semi = float(coupon_rate) / 2.0
    if r <= 1e-9:
        return 1.0 + c_semi * n_periods
    df = (1.0 + r) ** (-n_periods)
    return c_semi * ((1.0 - df) / r) + df


def solve_implied_ytm(coupon_rate: float, target_price_ratio: float, years: float) -> float:
    """Deterministic 60-step bisection for implied semi-annual yield on [0.0005, 0.40]."""
    lo = 0.0005
    hi = 0.40
    p_lo = bond_price_ratio(coupon_rate, lo, years)
    p_hi = bond_price_ratio(coupon_rate, hi, years)
    if target_price_ratio >= p_lo:
        return lo
    if target_price_ratio <= p_hi:
        return hi
    for _ in range(60):
        mid = 0.5 * (lo + hi)
        p_mid = bond_price_ratio(coupon_rate, mid, years)
        if p_mid > target_price_ratio:
            lo = mid
        else:
            hi = mid
    return 0.5 * (lo + hi)


def modified_duration_at_ytm(coupon_rate: float, ytm: float, years: float) -> float:
    """Exact central-difference Modified Duration (h = 1 bp)."""
    h = 0.0001
    y_up = ytm + h
    y_dn = max(0.0001, ytm - h)
    p0 = bond_price_ratio(coupon_rate, ytm, years)
    if p0 <= 1e-9:
        return 0.0
    p_up = bond_price_ratio(coupon_rate, y_up, years)
    p_dn = bond_price_ratio(coupon_rate, y_dn, years)
    return max(0.0, (p_dn - p_up) / ((y_up - y_dn) * p0))


def post_ard_price_ratio(
    coupon_rate: float,
    ytm: float,
    t_ard: float,
    t_stressed: float,
    amort_years: float | None,
) -> float:
    """Semi-annual PV ratio for a bond paying IO through t_ard, then bullet or level-amortizing to min(t_stressed, t_ard+amort_years)."""
    if amort_years is None or t_stressed <= t_ard + 1e-9:
        return bond_price_ratio(coupon_rate, ytm, t_stressed)
    t_end = min(float(t_stressed), float(t_ard) + float(amort_years))
    if t_end <= t_ard + 1e-9:
        return bond_price_ratio(coupon_rate, ytm, t_ard)
    r = float(ytm) / 2.0
    c_semi = float(coupon_rate) / 2.0
    n_io = max(0.0, float(t_ard)) * 2.0
    if r <= 1e-9:
        pv_io = c_semi * n_io
    else:
        pv_io = c_semi * ((1.0 - (1.0 + r) ** (-n_io)) / r)

    n_steps = max(1, round_half_up_int((t_end - t_ard) * 2.0))
    dt = (t_end - t_ard) / float(n_steps)
    prin_slice = 1.0 / float(n_steps)
    pv_amort = 0.0
    for k in range(1, n_steps + 1):
        t_k = t_ard + k * dt
        bal_start = 1.0 - (k - 1) * prin_slice
        cf = bal_start * (float(coupon_rate) * dt) + prin_slice
        df = 1.0 if r <= 1e-9 else (1.0 + r) ** (-2.0 * t_k)
        pv_amort += cf * df
    return pv_io + pv_amort


def post_ard_modified_duration(
    coupon_rate: float,
    ytm: float,
    t_ard: float,
    t_stressed: float,
    amort_years: float | None,
) -> float:
    """Exact central-difference Modified Duration under bullet or level post-ARD amortization."""
    h = 0.0001
    y_up = ytm + h
    y_dn = max(0.0001, ytm - h)
    p0 = post_ard_price_ratio(coupon_rate, ytm, t_ard, t_stressed, amort_years)
    if p0 <= 1e-9:
        return 0.0
    p_up = post_ard_price_ratio(coupon_rate, y_up, t_ard, t_stressed, amort_years)
    p_dn = post_ard_price_ratio(coupon_rate, y_dn, t_ard, t_stressed, amort_years)
    return max(0.0, (p_dn - p_up) / ((y_up - y_dn) * p0))


# ---------------------------------------------------------------------------
# Input Normalization & NAIC Helpers
# ---------------------------------------------------------------------------

def normalize_subtier(raw: str | None) -> str:
    """Strictly parse NAIC 20-designation subtier; accepts Schedule D '6. *' forms and raises ValueError on unknown codes."""
    s = str(raw or "").strip().upper()
    if s in NAIC_INDEX_BY_SUBTIER:
        return s
    if re.match(r"^6\.?(?:\s*\*+|\s+(?:FE|PL|YE|IF|Z))?$", s):
        return "6"
    tok = s.split(" ")[0].rstrip("*")
    if tok in NAIC_INDEX_BY_SUBTIER:
        return tok
    if tok in ("6", "6."):
        return "6"
    raise ValueError(f"Unrecognized NAIC designation subtier: {raw!r}")


def shift_naic_subtier(subtier: str, notches: int) -> str:
    idx = NAIC_INDEX_BY_SUBTIER[normalize_subtier(subtier)]
    new_idx = int(clamp(idx + int(notches), 0, len(NAIC_FACTOR_SCHEDULE) - 1))
    return NAIC_FACTOR_SCHEDULE[new_idx]["subtier"]


def naic_factor_info(subtier: str) -> dict[str, Any]:
    return NAIC_FACTOR_SCHEDULE[NAIC_INDEX_BY_SUBTIER[normalize_subtier(subtier)]]


def normalize_insurer_rbc_inputs(raw: dict[str, Any] | None = None) -> dict[str, Any]:
    src = raw if isinstance(raw, dict) else {}
    d = DEFAULT_INSURER_RBC_INPUTS

    insurer_scope = str(src.get("insurerScope") or d["insurerScope"]).strip()
    if insurer_scope not in INSURER_SCOPES:
        insurer_scope = d["insurerScope"]

    shock_scope = str(src.get("shockScope") or d["shockScope"]).strip()
    if shock_scope not in SHOCK_SCOPES:
        shock_scope = d["shockScope"]

    tax_basis = str(src.get("taxBasis") or d["taxBasis"]).strip()
    if tax_basis not in TAX_BASES:
        tax_basis = d["taxBasis"]

    post_ard_mode = str(src.get("postArdAmortMode") or d["postArdAmortMode"]).strip()
    if post_ard_mode not in POST_ARD_AMORT_MODES:
        post_ard_mode = d["postArdAmortMode"]

    mig_num = parse_strict_number(src.get("migrationNotches"))
    mig_notches = int(clamp(round_half_up_int(mig_num) if mig_num is not None else d["migrationNotches"], 0, 6))

    plr_num = parse_strict_number(src.get("plrExtraNotches"))
    plr_notches = int(clamp(round_half_up_int(plr_num) if plr_num is not None else d["plrExtraNotches"], 0, 4))

    spread_num = parse_strict_number(src.get("spreadWideningBps"))
    spread_bps = round_half_away(
        clamp(spread_num if spread_num is not None else d["spreadWideningBps"], 0.0, 600.0), 1
    )

    ext_num = parse_strict_number(src.get("extensionSharePct"))
    ext_pct = round_half_away(
        clamp(ext_num if ext_num is not None else d["extensionSharePct"], 0.0, 100.0), 1
    )

    ard_num = parse_strict_number(src.get("illustrativeArdYears"))
    ard_yrs = round_half_away(
        clamp(ard_num if ard_num is not None else d["illustrativeArdYears"], 2.0, 10.0), 2
    )

    bsf_num = parse_strict_number(src.get("bsfMultiplier"))
    bsf_mult = round_half_away(
        clamp(bsf_num if bsf_num is not None else d["bsfMultiplier"], 0.82, 1.30), 3
    )

    rbc_num = parse_strict_number(src.get("targetRbcPct"))
    target_rbc = round_half_away(
        clamp(rbc_num if rbc_num is not None else d["targetRbcPct"], 200.0, 600.0), 1
    )

    cess_num = parse_strict_number(src.get("reinsuranceCessionPct"))
    cess_pct = round_half_away(
        clamp(cess_num if cess_num is not None else d["reinsuranceCessionPct"], 0.0, 50.0), 1
    )

    apply_q3 = parse_strict_bool(src.get("applyObservedQ3Migrations"), d["applyObservedQ3Migrations"])

    return {
        "insurerScope": insurer_scope,
        "migrationNotches": mig_notches,
        "shockScope": shock_scope,
        "plrExtraNotches": plr_notches,
        "applyObservedQ3Migrations": apply_q3,
        "spreadWideningBps": spread_bps,
        "extensionSharePct": ext_pct,
        "postArdAmortMode": post_ard_mode,
        "illustrativeArdYears": ard_yrs,
        "taxBasis": tax_basis,
        "bsfMultiplier": bsf_mult,
        "targetRbcPct": target_rbc,
        "reinsuranceCessionPct": cess_pct,
    }


def _matches_shock_scope(pos: dict[str, Any], shock_scope: str, effective_base_tier: int) -> bool:
    if shock_scope == "all_positions":
        return True
    if shock_scope == "dc_abs_only":
        return pos["bucket"] == "dc_abs_lease_backed"
    if shock_scope == "plr_only":
        return bool(pos.get("isPlr"))
    if shock_scope == "single_site_and_neocloud":
        return pos["bucket"] in ("dc_single_site_or_jv", "neocloud_gpu")
    if shock_scope == "extension_wall_ex_beignet":
        return pos["bucket"] == "dc_abs_lease_backed" and bool(pos.get("isExtensionWall"))
    if shock_scope == "naic2_fallen_angel":
        return effective_base_tier == 2
    return False


def _extract_q3_migration_map(schedule_d_doc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Hydrate observed Q3 2026 MetLife Part 3 NAIC migrations directly from dataset."""
    out: dict[str, dict[str, Any]] = {}
    for item in schedule_d_doc.get("migrationWatch") or []:
        if item.get("eventType") != "NAIC Downgrade Migration":
            continue
        cusip = str(item.get("cusip") or "").strip()
        new_sub = normalize_subtier(item.get("newNaic"))
        if cusip and cusip in out:
            continue
        if cusip and new_sub in NAIC_INDEX_BY_SUBTIER:
            out[cusip] = {
                "cusip": cusip,
                "insurer": item.get("insurer"),
                "issuer": item.get("issuer"),
                "priorNaic": item.get("priorNaic"),
                "newSubtier": new_sub,
                "period": item.get("period"),
                "sourcePage": item.get("sourcePage"),
                "sourceUrl": item.get("sourceUrl"),
            }
    return out


# ---------------------------------------------------------------------------
# Core Computation Engine
# ---------------------------------------------------------------------------

def _classify_stress_status(
    *,
    tac_drain_pct_surplus: float | None,
    mtm_loss_pct_surplus: float | None,
    naic3_plus_after_pct: float,
    stressed_c1_pct_bacv: float,
    mtm_loss_pct_fv: float,
    delta_c1_m: float,
    total_mtm_loss_m: float,
    naic6_writedown_m: float,
) -> tuple[str, str]:
    if abs(delta_c1_m) < 1e-6 and abs(total_mtm_loss_m) < 1e-6 and abs(naic6_writedown_m) < 1e-6:
        return ("baseline_filed", "Filed YE 2025 Baseline (No Shock)")
    severe = (
        (tac_drain_pct_surplus is not None and tac_drain_pct_surplus >= 3.0)
        or (mtm_loss_pct_surplus is not None and mtm_loss_pct_surplus >= 5.0)
        or naic3_plus_after_pct >= 50.0
        or (tac_drain_pct_surplus is None and (stressed_c1_pct_bacv >= 4.0 or mtm_loss_pct_fv >= 25.0))
    )
    if severe:
        return ("severe_capital_stress", "Severe RBC / Extension Stress")
    elevated = (
        (tac_drain_pct_surplus is not None and tac_drain_pct_surplus >= 1.0)
        or (mtm_loss_pct_surplus is not None and mtm_loss_pct_surplus >= 2.0)
        or delta_c1_m >= 25.0
        or mtm_loss_pct_fv >= 8.0
    )
    if elevated:
        return ("elevated_rbc_extension_stress", "Elevated RBC / Duration Stress")
    return ("moderate_migration_drift", "Moderate Migration / Spread Drift")


def _compute_scope_core(
    schedule_d_doc: dict[str, Any],
    inputs: dict[str, Any],
    scope_override: str | None = None,
) -> dict[str, Any]:
    eff_scope = scope_override if scope_override is not None else inputs["insurerScope"]
    as_of_date = str(schedule_d_doc.get("asOfDate") or "2025-12-31")
    as_of_days = parse_date_to_days(as_of_date) or days_from_civil(2025, 12, 31)

    insurers_by_id = {ins["id"]: ins for ins in (schedule_d_doc.get("insurers") or [])}
    q3_map = _extract_q3_migration_map(schedule_d_doc)

    all_positions = schedule_d_doc.get("positions") or []
    scoped_positions = (
        all_positions
        if eff_scope == "all_sample"
        else [p for p in all_positions if p["insurerId"] == eff_scope]
    )

    bsf = inputs["bsfMultiplier"]
    tax_basis = inputs["taxBasis"]
    spread_dec = inputs["spreadWideningBps"] / 10000.0
    ext_share = inputs["extensionSharePct"] / 100.0
    post_ard_amort_yrs = POST_ARD_AMORT_YEARS[inputs["postArdAmortMode"]]
    ard_yrs = inputs["illustrativeArdYears"]
    tac_mult = inputs["targetRbcPct"] / 200.0  # TAC per $1 post-tax C-1o (ACL = 0.5 * CAL)
    retention = 1.0 - (inputs["reinsuranceCessionPct"] / 100.0)

    position_rows: list[dict[str, Any]] = []
    q3_applied_count = 0
    anomalous_coupon_count = 0

    # Accumulators (raw full-precision floats; rounded once at output boundary)
    tot_par = 0.0
    tot_bacv = 0.0
    tot_fv = 0.0
    tot_base_c1_pre = 0.0
    tot_base_c1_post = 0.0
    tot_stress_c1_pre = 0.0
    tot_stress_c1_post = 0.0
    tot_naic6_wd = 0.0
    tot_stressed_carried_bacv = 0.0
    tot_stressed_fv = 0.0
    tot_base_spread_mtm = 0.0
    tot_ext_penalty_mtm = 0.0
    tot_mtm_loss = 0.0
    tot_base_dur_weighted = 0.0
    tot_stress_dur_weighted = 0.0
    tot_wall_bacv = 0.0
    tot_plr_bacv = 0.0

    # Disclosed-surplus subset accumulators (exact numerator/denominator matching when all_sample)
    disc_bacv = 0.0
    disc_base_c1_post = 0.0
    disc_stress_c1_post = 0.0
    disc_base_c1_pre = 0.0
    disc_stress_c1_pre = 0.0
    disc_naic6_wd = 0.0
    disc_mtm_loss = 0.0

    naic1_base = 0.0
    naic2_base = 0.0
    naic3p_base = 0.0
    naic1_after = 0.0
    naic2_after = 0.0
    naic3p_after = 0.0
    naic6_after = 0.0
    fallen_angels_bacv = 0.0
    fallen_angels_count = 0
    downgraded_count = 0
    extended_count = 0

    bucket_agg: dict[str, dict[str, Any]] = {
        b: {
            "bucket": b,
            "label": BUCKET_LABELS[b],
            "positionCount": 0,
            "bacvM": 0.0,
            "fairValueM": 0.0,
            "baselineC1PreM": 0.0,
            "baselineC1PostM": 0.0,
            "stressedC1PreM": 0.0,
            "stressedC1PostM": 0.0,
            "naic6CarryWritedownM": 0.0,
            "baseSpreadMtmLossM": 0.0,
            "extensionPenaltyMtmM": 0.0,
            "totalMtmLossM": 0.0,
        }
        for b in BUCKET_ORDER
    }

    tier_before_agg = {t: 0.0 for t in range(1, 7)}
    tier_after_agg = {t: 0.0 for t in range(1, 7)}

    for pos in scoped_positions:
        bacv = float(pos["bacvM"])
        fv = float(pos["fairValueM"])
        par = float(pos["parM"])
        cpn_pct = float(pos["couponPct"])
        cpn_rate = cpn_pct / 100.0
        base_sub = normalize_subtier(pos["naicSubtier"])
        base_info = naic_factor_info(base_sub)

        # Optional Q3 2026 observed MetLife Part 3 migration (only applies to matching MLIC CUSIP)
        q3_entry = q3_map.get(pos["cusip"]) if (inputs["applyObservedQ3Migrations"] and pos["insurerId"] == "metlife_mlic") else None
        q3_sub = q3_entry["newSubtier"] if q3_entry is not None else base_sub
        q3_notches = NAIC_INDEX_BY_SUBTIER[q3_sub] - NAIC_INDEX_BY_SUBTIER[base_sub]
        if q3_notches > 0:
            q3_applied_count += 1
        q3_tier = naic_factor_info(q3_sub)["tier"]

        # Scenario migration notches
        in_scope = _matches_shock_scope(pos, inputs["shockScope"], q3_tier)
        scope_notches = inputs["migrationNotches"] if in_scope else 0
        plr_add = inputs["plrExtraNotches"] if bool(pos.get("isPlr")) else 0
        total_shock_notches = q3_notches + scope_notches + plr_add
        stressed_sub = shift_naic_subtier(base_sub, total_shock_notches)
        stressed_info = naic_factor_info(stressed_sub)
        actual_notches_moved = NAIC_INDEX_BY_SUBTIER[stressed_sub] - NAIC_INDEX_BY_SUBTIER[base_sub]
        if actual_notches_moved > 0:
            downgraded_count += 1

        # Exact legal years to maturity from valuation anchor (2025-12-31)
        mat_days = parse_date_to_days(pos.get("maturityDate"))
        if mat_days is None:
            mat_yr = int(pos.get("maturityYear") or 2030)
            mat_days = days_from_civil(mat_yr, 12, 31)
        legal_yrs = max(0.25, (mat_days - as_of_days) / 365.25)

        # ARD extension wall applies strictly to 2045+ multi-site Data-Center ABS (not Beignet sinking-fund note)
        is_ard_abs = (pos["bucket"] == "dc_abs_lease_backed") and bool(pos.get("isExtensionWall"))
        base_life_yrs = min(ard_yrs, legal_yrs) if is_ard_abs else legal_yrs
        stressed_life_yrs = (
            base_life_yrs + ext_share * max(0.0, legal_yrs - base_life_yrs)
            if is_ard_abs
            else legal_yrs
        )
        if is_ard_abs and stressed_life_yrs > base_life_yrs + 1e-9:
            extended_count += 1

        # Yield-to-Worst (YTW) exact semi-annual bond repricing (bullet upper bound or level post-ARD cash-flow sweep)
        base_px_ratio = fv / par if par > 1e-9 else 1.0
        implied_ytm = solve_implied_ytm(cpn_rate, base_px_ratio, base_life_yrs)
        stressed_ytm = implied_ytm + spread_dec

        is_anomalous_coupon = bool(pos.get("isPlr")) and (
            (base_info["tier"] >= 3 and implied_ytm < 0.045)
            or cpn_pct < 3.0
        )
        if is_anomalous_coupon:
            anomalous_coupon_count += 1

        base_mod_dur = modified_duration_at_ytm(cpn_rate, implied_ytm, base_life_yrs)
        # Reprice at base life (no extension) vs stressed life (extended bullet or post-ARD amortizing) -> YTW min()
        px_base_life_stressed = bond_price_ratio(cpn_rate, stressed_ytm, base_life_yrs) * par
        if is_ard_abs:
            px_ext_life_stressed = (
                post_ard_price_ratio(cpn_rate, stressed_ytm, base_life_yrs, stressed_life_yrs, post_ard_amort_yrs)
                * par
            )
        else:
            px_ext_life_stressed = bond_price_ratio(cpn_rate, stressed_ytm, stressed_life_yrs) * par
        if abs(spread_dec) < 1e-12:
            px_base_life_stressed = fv
        if abs(stressed_life_yrs - base_life_yrs) < 1e-12:
            px_ext_life_stressed = px_base_life_stressed

        # Rational refinancing (YTW): borrower will not miss ARD to stay locked into an above-market coupon
        stressed_fv = min(fv, px_base_life_stressed, px_ext_life_stressed)
        px_base_clamped = min(fv, px_base_life_stressed)

        base_spread_mtm_loss = max(0.0, fv - px_base_clamped)
        ext_penalty_mtm_loss = max(0.0, px_base_clamped - stressed_fv)
        total_pos_mtm_loss = base_spread_mtm_loss + ext_penalty_mtm_loss

        ext_binds = px_ext_life_stressed < px_base_life_stressed - 1e-9
        if ext_binds and is_ard_abs:
            stressed_mod_dur = post_ard_modified_duration(
                cpn_rate, stressed_ytm, base_life_yrs, stressed_life_yrs, post_ard_amort_yrs
            )
        else:
            effective_dur_life = stressed_life_yrs if ext_binds else base_life_yrs
            stressed_mod_dur = modified_duration_at_ytm(cpn_rate, stressed_ytm, effective_dur_life)

        # Statutory C-1 RBC Charge (LR002 Pre-Tax & LR030 After-Tax: base factor taxed at tier rate; BSF increment taxed at 0.1680)
        base_c1_no_bsf = bacv * (base_info["preTaxPct"] / 100.0)
        base_c1_pre = base_c1_no_bsf * bsf
        base_c1_post = (
            base_c1_no_bsf * (1.0 - base_info["taxFactor"])
            + (base_c1_no_bsf * (bsf - 1.0)) * (1.0 - SIZE_FACTOR_TAX_FACTOR)
        )

        if stressed_info["tier"] == 6:
            stressed_carried_bacv = min(bacv, stressed_fv)
            naic6_wd = max(0.0, bacv - stressed_carried_bacv)
        else:
            stressed_carried_bacv = bacv
            naic6_wd = 0.0

        stress_c1_no_bsf = stressed_carried_bacv * (stressed_info["preTaxPct"] / 100.0)
        stress_c1_pre = stress_c1_no_bsf * bsf
        stress_c1_post = (
            stress_c1_no_bsf * (1.0 - stressed_info["taxFactor"])
            + (stress_c1_no_bsf * (bsf - 1.0)) * (1.0 - SIZE_FACTOR_TAX_FACTOR)
        )

        is_fallen_angel = base_info["tier"] <= 2 and stressed_info["tier"] >= 3
        if is_fallen_angel:
            fallen_angels_bacv += bacv
            fallen_angels_count += 1

        # Totals
        tot_par += par
        tot_bacv += bacv
        tot_fv += fv
        tot_base_c1_pre += base_c1_pre
        tot_base_c1_post += base_c1_post
        tot_stress_c1_pre += stress_c1_pre
        tot_stress_c1_post += stress_c1_post
        tot_naic6_wd += naic6_wd
        tot_stressed_carried_bacv += stressed_carried_bacv
        tot_stressed_fv += stressed_fv
        tot_base_spread_mtm += base_spread_mtm_loss
        tot_ext_penalty_mtm += ext_penalty_mtm_loss
        tot_mtm_loss += total_pos_mtm_loss
        tot_base_dur_weighted += fv * base_mod_dur
        tot_stress_dur_weighted += fv * stressed_mod_dur
        if is_ard_abs:
            tot_wall_bacv += bacv
        if bool(pos.get("isPlr")):
            tot_plr_bacv += bacv

        ins_meta = insurers_by_id.get(pos["insurerId"]) or {}
        if ins_meta.get("surplusM") is not None:
            disc_bacv += bacv
            disc_base_c1_post += base_c1_post
            disc_stress_c1_post += stress_c1_post
            disc_base_c1_pre += base_c1_pre
            disc_stress_c1_pre += stress_c1_pre
            disc_naic6_wd += naic6_wd
            disc_mtm_loss += total_pos_mtm_loss

        tier_before_agg[base_info["tier"]] += bacv
        tier_after_agg[stressed_info["tier"]] += bacv
        if base_info["tier"] == 1:
            naic1_base += bacv
        elif base_info["tier"] == 2:
            naic2_base += bacv
        else:
            naic3p_base += bacv

        if stressed_info["tier"] == 1:
            naic1_after += bacv
        elif stressed_info["tier"] == 2:
            naic2_after += bacv
        else:
            naic3p_after += bacv
            if stressed_info["tier"] == 6:
                naic6_after += bacv

        b_rec = bucket_agg[pos["bucket"]]
        b_rec["positionCount"] += 1
        b_rec["bacvM"] += bacv
        b_rec["fairValueM"] += fv
        b_rec["baselineC1PreM"] += base_c1_pre
        b_rec["baselineC1PostM"] += base_c1_post
        b_rec["stressedC1PreM"] += stress_c1_pre
        b_rec["stressedC1PostM"] += stress_c1_post
        b_rec["naic6CarryWritedownM"] += naic6_wd
        b_rec["baseSpreadMtmLossM"] += base_spread_mtm_loss
        b_rec["extensionPenaltyMtmM"] += ext_penalty_mtm_loss
        b_rec["totalMtmLossM"] += total_pos_mtm_loss

        base_c1_disp = base_c1_post if tax_basis == "after_tax" else base_c1_pre
        stress_c1_disp = stress_c1_post if tax_basis == "after_tax" else stress_c1_pre

        position_rows.append({
            "id": pos["id"],
            "insurerId": pos["insurerId"],
            "insurer": pos["insurer"],
            "cusip": pos["cusip"],
            "description": pos["description"],
            "bucket": pos["bucket"],
            "bucketLabel": BUCKET_LABELS[pos["bucket"]],
            "isPlr": bool(pos.get("isPlr")),
            "isArdExtensionWall": is_ard_abs,
            "isExtensionWallFiled": bool(pos.get("isExtensionWall")),
            "q3MigrationApplied": q3_notches > 0,
            "isAnomalousCoupon": is_anomalous_coupon,
            "couponPct": round_half_away(cpn_pct, 3),
            "maturityDate": pos["maturityDate"],
            "maturityYear": int(pos["maturityYear"]),
            "legalYearsToMat": round_half_away(legal_yrs, 2),
            "baseLifeYrs": round_half_away(base_life_yrs, 2),
            "stressedLifeYrs": round_half_away(stressed_life_yrs, 2),
            "baseModDur": round_half_away(base_mod_dur, 2),
            "stressedModDur": round_half_away(stressed_mod_dur, 2),
            "parM": round_half_away(par, 4),
            "bacvM": round_half_away(bacv, 4),
            "fairValueM": round_half_away(fv, 4),
            "stressedCarriedBacvM": round_half_away(stressed_carried_bacv, 4),
            "stressedFairValueM": round_half_away(stressed_fv, 4),
            "baseSubtier": base_sub,
            "baseDesignation": pos["naicDesignation"],
            "stressedSubtier": stressed_sub,
            "notchesMoved": actual_notches_moved,
            "isFallenAngel": is_fallen_angel,
            "baselineC1PreM": round_half_away(base_c1_pre, 4),
            "baselineC1PostM": round_half_away(base_c1_post, 4),
            "stressedC1PreM": round_half_away(stress_c1_pre, 4),
            "stressedC1PostM": round_half_away(stress_c1_post, 4),
            "baselineC1M": round_half_away(base_c1_disp, 4),
            "stressedC1M": round_half_away(stress_c1_disp, 4),
            "deltaC1M": round_half_away(stress_c1_disp - base_c1_disp, 4),
            "naic6CarryWritedownM": round_half_away(naic6_wd, 4),
            "baseSpreadMtmLossM": round_half_away(base_spread_mtm_loss, 4),
            "extensionPenaltyMtmM": round_half_away(ext_penalty_mtm_loss, 4),
            "totalMtmLossM": round_half_away(total_pos_mtm_loss, 4),
            "mtmLossPctOfFv": round_half_away((total_pos_mtm_loss / fv * 100.0) if fv > 1e-9 else 0.0, 2),
            "sourceUrl": pos.get("sourceUrl"),
        })

    # Sort deterministically: largest BACV first, then id asc
    position_rows.sort(key=lambda r: (-r["bacvM"], r["id"]))

    # Denominators & Strict null handling for Prudential PICA / matching numerator for all_sample
    if eff_scope == "all_sample":
        all_insurers = schedule_d_doc.get("insurers") or []
        disclosed_insurers = [ins for ins in all_insurers if ins.get("surplusM") is not None]
        undisclosed_insurers = [ins for ins in all_insurers if ins.get("surplusM") is None]
        if disclosed_insurers:
            surplus_m: float | None = sum(float(i["surplusM"]) for i in disclosed_insurers)
            surplus_plus_avr_m: float | None = sum(float(i["surplusPlusAvrM"]) for i in disclosed_insurers)
            avr_m: float | None = surplus_plus_avr_m - surplus_m
            total_bonds_m: float | None = sum(float(i["totalBondsM"]) for i in disclosed_insurers)
            if not undisclosed_insurers:
                ratio_scope_label = f"All {len(disclosed_insurers)} insurers' filed YE 2025 statutory surplus & AVR (AGL + MLIC + PICA Vol. 1)"
            else:
                disc_names = " + ".join(str(i.get("shortName") or i["id"]) for i in disclosed_insurers)
                undisc_names = ", ".join(str(i.get("shortName") or i["id"]) for i in undisclosed_insurers)
                ratio_scope_label = f"{disc_names} only ({undisc_names} surplus undisclosed)"
        else:
            surplus_m = None
            surplus_plus_avr_m = None
            avr_m = None
            total_bonds_m = None
            ratio_scope_label = "Statutory surplus & AVR undisclosed for all scoped insurers"
        ratio_num_delta_c1_post = disc_stress_c1_post - disc_base_c1_post
        ratio_num_delta_c1_pre = disc_stress_c1_pre - disc_base_c1_pre
        ratio_num_naic6_wd = disc_naic6_wd
        ratio_num_mtm = disc_mtm_loss
        ratio_num_bacv = disc_bacv
        insurer_label = "All 3 Insurers Combined (AGL + MLIC + PICA)"
        short_label = "All 3 Insurers"
        filing_url = None
    else:
        ins_meta = insurers_by_id[eff_scope]
        surplus_m = float(ins_meta["surplusM"]) if ins_meta.get("surplusM") is not None else None
        surplus_plus_avr_m = float(ins_meta["surplusPlusAvrM"]) if ins_meta.get("surplusPlusAvrM") is not None else None
        avr_m = (surplus_plus_avr_m - surplus_m) if (surplus_m is not None and surplus_plus_avr_m is not None) else None
        total_bonds_m = float(ins_meta["totalBondsM"]) if ins_meta.get("totalBondsM") is not None else None
        ratio_scope_label = (
            f"{ins_meta['shortName']} filed YE 2025 statutory surplus & AVR"
            if surplus_m is not None
            else f"Undisclosed ({ins_meta['shortName']} statutory surplus not in dataset)"
        )
        ratio_num_delta_c1_post = tot_stress_c1_post - tot_base_c1_post
        ratio_num_delta_c1_pre = tot_stress_c1_pre - tot_base_c1_pre
        ratio_num_naic6_wd = tot_naic6_wd
        ratio_num_mtm = tot_mtm_loss
        ratio_num_bacv = tot_bacv
        insurer_label = f"{ins_meta['shortName']} — {ins_meta['legalName']} (NAIC #{ins_meta['naicCode']})"
        short_label = ins_meta["shortName"]
        filing_url = ins_meta.get("filingUrl")

    # Selected-basis C-1 totals (gross before reinsurance cession)
    base_c1_sel = tot_base_c1_post if tax_basis == "after_tax" else tot_base_c1_pre
    stress_c1_sel = tot_stress_c1_post if tax_basis == "after_tax" else tot_stress_c1_pre
    delta_c1_sel = stress_c1_sel - base_c1_sel
    delta_c1_post = tot_stress_c1_post - tot_base_c1_post
    delta_c1_pre = tot_stress_c1_pre - tot_base_c1_pre

    # Standalone Pre-Covariance Statutory TAC Equivalent at Target RBC (always on official LR030 after-tax basis)
    tac_base_m = tot_base_c1_post * tac_mult
    tac_stress_m = tot_stress_c1_post * tac_mult + tot_naic6_wd
    tac_drain_m = delta_c1_post * tac_mult + tot_naic6_wd

    # Net-of-reinsurance-cession retained impact (equal to gross when reinsuranceCessionPct == 0)
    net_base_c1_sel = base_c1_sel * retention
    net_stress_c1_sel = stress_c1_sel * retention
    net_delta_c1_sel = delta_c1_sel * retention
    net_delta_c1_post = delta_c1_post * retention
    net_tac_drain_m = tac_drain_m * retention
    net_base_spread_mtm_m = tot_base_spread_mtm * retention
    net_ext_penalty_mtm_m = tot_ext_penalty_mtm * retention
    net_mtm_loss_m = tot_mtm_loss * retention

    # Ratios on matched numerator & denominator (strict null when surplus/AVR undisclosed!)
    ratio_tac_drain_net = (ratio_num_delta_c1_post * tac_mult + ratio_num_naic6_wd) * retention
    ratio_delta_c1_sel_net = (
        (ratio_num_delta_c1_post if tax_basis == "after_tax" else ratio_num_delta_c1_pre) * retention
    )
    ratio_mtm_net = ratio_num_mtm * retention

    def _safe_pct(num: float, den: float | None, digits: int = 2) -> float | None:
        if den is None or den <= 1e-9:
            return None
        return round_half_away((num / den) * 100.0, digits)

    book_pct_surplus = _safe_pct(ratio_num_bacv, surplus_m, 2)
    book_pct_surplus_avr = _safe_pct(ratio_num_bacv, surplus_plus_avr_m, 2)
    book_pct_bonds = _safe_pct(ratio_num_bacv, total_bonds_m, 2)

    delta_c1_pct_surplus = _safe_pct(ratio_delta_c1_sel_net, surplus_m, 2)
    tac_drain_pct_surplus = _safe_pct(ratio_tac_drain_net, surplus_m, 2)
    tac_drain_pct_avr = _safe_pct(ratio_tac_drain_net, avr_m, 2)
    tac_drain_pct_surplus_avr = _safe_pct(ratio_tac_drain_net, surplus_plus_avr_m, 2)
    mtm_loss_pct_surplus = _safe_pct(ratio_mtm_net, surplus_m, 2)
    mtm_loss_pct_avr = _safe_pct(ratio_mtm_net, avr_m, 2)
    mtm_loss_pct_surplus_avr = _safe_pct(ratio_mtm_net, surplus_plus_avr_m, 2)

    base_c1_pct_bacv = round_half_away((base_c1_sel / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 3)
    stress_c1_pct_bacv = round_half_away((stress_c1_sel / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 3)
    stress_c1_post_pct_bacv = round_half_away((tot_stress_c1_post / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 3)
    mtm_loss_pct_fv = round_half_away((tot_mtm_loss / tot_fv * 100.0) if tot_fv > 1e-9 else 0.0, 2)
    net_mtm_loss_pct_gross_fv = round_half_away((net_mtm_loss_m / tot_fv * 100.0) if tot_fv > 1e-9 else 0.0, 2)
    naic3_plus_after_pct = round_half_away((naic3p_after / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 2)

    avg_base_dur = round_half_away((tot_base_dur_weighted / tot_fv) if tot_fv > 1e-9 else 0.0, 2)
    avg_stress_dur = round_half_away((tot_stress_dur_weighted / tot_fv) if tot_fv > 1e-9 else 0.0, 2)

    # Always classify verdict on official statutory LR030 after-tax basis so display taxBasis never flips status
    status_code, status_label = _classify_stress_status(
        tac_drain_pct_surplus=tac_drain_pct_surplus,
        mtm_loss_pct_surplus=mtm_loss_pct_surplus,
        naic3_plus_after_pct=naic3_plus_after_pct,
        stressed_c1_pct_bacv=stress_c1_post_pct_bacv,
        mtm_loss_pct_fv=net_mtm_loss_pct_gross_fv,
        delta_c1_m=net_delta_c1_post,
        total_mtm_loss_m=net_mtm_loss_m,
        naic6_writedown_m=tot_naic6_wd * retention,
    )

    # Bucket breakdown output
    bucket_rows: list[dict[str, Any]] = []
    for b in BUCKET_ORDER:
        rec = bucket_agg[b]
        b_base = rec["baselineC1PostM"] if tax_basis == "after_tax" else rec["baselineC1PreM"]
        b_stress = rec["stressedC1PostM"] if tax_basis == "after_tax" else rec["stressedC1PreM"]
        bucket_rows.append({
            "bucket": b,
            "label": rec["label"],
            "positionCount": rec["positionCount"],
            "bacvM": round_half_away(rec["bacvM"], 2),
            "sharePct": round_half_away((rec["bacvM"] / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 2),
            "fairValueM": round_half_away(rec["fairValueM"], 2),
            "baselineC1M": round_half_away(b_base, 2),
            "stressedC1M": round_half_away(b_stress, 2),
            "deltaC1M": round_half_away(b_stress - b_base, 2),
            "naic6CarryWritedownM": round_half_away(rec["naic6CarryWritedownM"], 2),
            "baseSpreadMtmLossM": round_half_away(rec["baseSpreadMtmLossM"], 2),
            "extensionPenaltyMtmM": round_half_away(rec["extensionPenaltyMtmM"], 2),
            "totalMtmLossM": round_half_away(rec["totalMtmLossM"], 2),
        })

    tier_migration = [
        {
            "tier": t,
            "label": f"NAIC {t}",
            "beforeBacvM": round_half_away(tier_before_agg[t], 2),
            "afterBacvM": round_half_away(tier_after_agg[t], 2),
            "deltaBacvM": round_half_away(tier_after_agg[t] - tier_before_agg[t], 2),
        }
        for t in range(1, 7)
    ]

    return {
        "insurerScope": eff_scope,
        "insurerLabel": insurer_label,
        "shortLabel": short_label,
        "filingUrl": filing_url,
        "positionCount": len(position_rows),
        "downgradedCount": downgraded_count,
        "fallenAngelsCount": fallen_angels_count,
        "fallenAngelsBacvM": round_half_away(fallen_angels_bacv, 2),
        "extendedCount": extended_count,
        "q3MigrationsAppliedCount": q3_applied_count,
        "portfolio": {
            "parM": round_half_away(tot_par, 2),
            "bacvM": round_half_away(tot_bacv, 2),
            "fairValueM": round_half_away(tot_fv, 2),
            "stressedCarriedBacvM": round_half_away(tot_stressed_carried_bacv, 2),
            "stressedFairValueM": round_half_away(tot_stressed_fv, 2),
            "unrealizedVsBacvAfterM": round_half_away(tot_stressed_fv - tot_bacv, 2),
            "ardExtensionWallBacvM": round_half_away(tot_wall_bacv, 2),
            "ardExtensionWallSharePct": round_half_away((tot_wall_bacv / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 2),
            "plrBacvM": round_half_away(tot_plr_bacv, 2),
            "plrSharePct": round_half_away((tot_plr_bacv / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 2),
            "naic1BeforePct": round_half_away((naic1_base / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 2),
            "naic2BeforePct": round_half_away((naic2_base / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 2),
            "naic3PlusBeforePct": round_half_away((naic3p_base / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 2),
            "naic1AfterPct": round_half_away((naic1_after / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 2),
            "naic2AfterPct": round_half_away((naic2_after / tot_bacv * 100.0) if tot_bacv > 1e-9 else 0.0, 2),
            "naic3PlusAfterPct": naic3_plus_after_pct,
            "naic6AfterBacvM": round_half_away(naic6_after, 2),
            "anomalousCouponCount": anomalous_coupon_count,
        },
        "statutoryCapital": {
            "taxBasis": tax_basis,
            "taxBasisLabel": TAX_BASES[tax_basis],
            "bsfMultiplier": bsf,
            "targetRbcPct": inputs["targetRbcPct"],
            "reinsuranceCessionPct": inputs["reinsuranceCessionPct"],
            "baselineC1PreM": round_half_away(tot_base_c1_pre, 2),
            "stressedC1PreM": round_half_away(tot_stress_c1_pre, 2),
            "deltaC1PreM": round_half_away(delta_c1_pre, 2),
            "baselineC1PostM": round_half_away(tot_base_c1_post, 2),
            "stressedC1PostM": round_half_away(tot_stress_c1_post, 2),
            "deltaC1PostM": round_half_away(delta_c1_post, 2),
            "baselineC1M": round_half_away(base_c1_sel, 2),
            "stressedC1M": round_half_away(stress_c1_sel, 2),
            "deltaC1M": round_half_away(delta_c1_sel, 2),
            "netBaselineC1M": round_half_away(net_base_c1_sel, 2),
            "netStressedC1M": round_half_away(net_stress_c1_sel, 2),
            "netDeltaC1M": round_half_away(net_delta_c1_sel, 2),
            "baselineC1PctOfBacv": base_c1_pct_bacv,
            "stressedC1PctOfBacv": stress_c1_pct_bacv,
            "c1Multiplier": round_half_away((stress_c1_sel / base_c1_sel) if base_c1_sel > 1e-9 else 1.0, 2),
            "naic6CarryWritedownM": round_half_away(tot_naic6_wd, 2),
            "netNaic6CarryWritedownM": round_half_away(tot_naic6_wd * retention, 2),
            "tacBaselineAtTargetM": round_half_away(tac_base_m, 2),
            "tacStressedAtTargetM": round_half_away(tac_stress_m, 2),
            "tacDrainAtTargetM": round_half_away(tac_drain_m, 2),
            "netTacDrainAtTargetM": round_half_away(net_tac_drain_m, 2),
        },
        "economicMtm": {
            "postArdAmortMode": inputs["postArdAmortMode"],
            "postArdAmortLabel": POST_ARD_AMORT_MODES[inputs["postArdAmortMode"]],
            "baseModDurationYrs": avg_base_dur,
            "stressedModDurationYrs": avg_stress_dur,
            "durationJumpYrs": round_half_away(avg_stress_dur - avg_base_dur, 2),
            "baseSpreadMtmLossM": round_half_away(tot_base_spread_mtm, 2),
            "extensionPenaltyMtmM": round_half_away(tot_ext_penalty_mtm, 2),
            "totalMtmLossM": round_half_away(tot_mtm_loss, 2),
            "netBaseSpreadMtmLossM": round_half_away(net_base_spread_mtm_m, 2),
            "netExtensionPenaltyMtmM": round_half_away(net_ext_penalty_mtm_m, 2),
            "netTotalMtmLossM": round_half_away(net_mtm_loss_m, 2),
            "mtmLossPctOfFv": mtm_loss_pct_fv,
            "netMtmLossPctOfGrossFv": net_mtm_loss_pct_gross_fv,
            "extensionShareOfMtmPct": round_half_away(
                (tot_ext_penalty_mtm / tot_mtm_loss * 100.0) if tot_mtm_loss > 1e-9 else 0.0, 1
            ),
        },
        "balanceSheetContext": {
            "surplusM": round_half_away(surplus_m, 2) if surplus_m is not None else None,
            "avrM": round_half_away(avr_m, 2) if avr_m is not None else None,
            "surplusPlusAvrM": round_half_away(surplus_plus_avr_m, 2) if surplus_plus_avr_m is not None else None,
            "totalBondsM": round_half_away(total_bonds_m, 2) if total_bonds_m is not None else None,
            "ratioScopeNote": ratio_scope_label,
            "disclosedSurplusBookBacvM": round_half_away(ratio_num_bacv, 2) if surplus_m is not None else None,
            "bookPctOfSurplus": book_pct_surplus,
            "bookPctOfSurplusPlusAvr": book_pct_surplus_avr,
            "bookPctOfTotalBonds": book_pct_bonds,
            "deltaC1PctOfSurplus": delta_c1_pct_surplus,
            "tacDrainPctOfSurplus": tac_drain_pct_surplus,
            "tacDrainPctOfAvr": tac_drain_pct_avr,
            "tacDrainPctOfSurplusPlusAvr": tac_drain_pct_surplus_avr,
            "mtmLossPctOfSurplus": mtm_loss_pct_surplus,
            "mtmLossPctOfAvr": mtm_loss_pct_avr,
            "mtmLossPctOfSurplusPlusAvr": mtm_loss_pct_surplus_avr,
        },
        "verdict": {
            "status": status_code,
            "statusLabel": status_label,
        },
        "bucketBreakdown": bucket_rows,
        "tierMigration": tier_migration,
        "positions": position_rows,
    }


def compute_insurer_rbc_model(
    schedule_d_doc: dict[str, Any],
    raw_inputs: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run full Insurer Statutory RBC, NAIC Migration & Extension-Wall Model."""
    inputs = normalize_insurer_rbc_inputs(raw_inputs)
    core = _compute_scope_core(schedule_d_doc, inputs, scope_override=inputs["insurerScope"])

    # Always compute 3-insurer comparison rows under the exact same shock inputs
    insurer_comparison: list[dict[str, Any]] = []
    for ins_id in ("corebridge_agl", "metlife_mlic", "prudential_pica"):
        sub = core if inputs["insurerScope"] == ins_id else _compute_scope_core(schedule_d_doc, inputs, scope_override=ins_id)
        insurer_comparison.append({
            "insurerId": ins_id,
            "shortLabel": sub["shortLabel"],
            "positionCount": sub["positionCount"],
            "bacvM": sub["portfolio"]["bacvM"],
            "fairValueM": sub["portfolio"]["fairValueM"],
            "ardExtensionWallSharePct": sub["portfolio"]["ardExtensionWallSharePct"],
            "plrSharePct": sub["portfolio"]["plrSharePct"],
            "baselineC1M": sub["statutoryCapital"]["baselineC1M"],
            "stressedC1M": sub["statutoryCapital"]["stressedC1M"],
            "deltaC1M": sub["statutoryCapital"]["deltaC1M"],
            "netBaselineC1M": sub["statutoryCapital"]["netBaselineC1M"],
            "netStressedC1M": sub["statutoryCapital"]["netStressedC1M"],
            "netDeltaC1M": sub["statutoryCapital"]["netDeltaC1M"],
            "naic6CarryWritedownM": sub["statutoryCapital"]["naic6CarryWritedownM"],
            "netTacDrainAtTargetM": sub["statutoryCapital"]["netTacDrainAtTargetM"],
            "baseModDurationYrs": sub["economicMtm"]["baseModDurationYrs"],
            "stressedModDurationYrs": sub["economicMtm"]["stressedModDurationYrs"],
            "netTotalMtmLossM": sub["economicMtm"]["netTotalMtmLossM"],
            "netExtensionPenaltyMtmM": sub["economicMtm"]["netExtensionPenaltyMtmM"],
            "extensionPenaltyMtmM": sub["economicMtm"]["extensionPenaltyMtmM"],
            "surplusM": sub["balanceSheetContext"]["surplusM"],
            "avrM": sub["balanceSheetContext"]["avrM"],
            "tacDrainPctOfSurplus": sub["balanceSheetContext"]["tacDrainPctOfSurplus"],
            "mtmLossPctOfSurplus": sub["balanceSheetContext"]["mtmLossPctOfSurplus"],
            "naic3PlusAfterPct": sub["portfolio"]["naic3PlusAfterPct"],
            "status": sub["verdict"]["status"],
            "statusLabel": sub["verdict"]["statusLabel"],
            "isActiveScope": inputs["insurerScope"] == ins_id,
        })

    return {
        "modelId": "insurer_rbc",
        "modelVersion": MODEL_VERSION,
        "asOfDate": str(schedule_d_doc.get("asOfDate") or "2025-12-31"),
        "q3UpdateDate": str(schedule_d_doc.get("q3UpdateDate") or "2026-09-30"),
        "inputs": inputs,
        "scopeLabel": core["insurerLabel"],
        "shortLabel": core["shortLabel"],
        "filingUrl": core["filingUrl"],
        "positionCount": core["positionCount"],
        "downgradedCount": core["downgradedCount"],
        "fallenAngelsCount": core["fallenAngelsCount"],
        "fallenAngelsBacvM": core["fallenAngelsBacvM"],
        "extendedCount": core["extendedCount"],
        "q3MigrationsAppliedCount": core["q3MigrationsAppliedCount"],
        "portfolio": core["portfolio"],
        "statutoryCapital": core["statutoryCapital"],
        "economicMtm": core["economicMtm"],
        "balanceSheetContext": core["balanceSheetContext"],
        "verdict": core["verdict"],
        "bucketBreakdown": core["bucketBreakdown"],
        "tierMigration": core["tierMigration"],
        "insurerComparison": insurer_comparison,
        "positions": core["positions"],
        "methodologyCaveats": [
            "Statutory carrying values (BACV), NAIC designations, and balance-sheet denominators (Net Admitted Bonds p.2 Line 1, AVR p.3 Line 24.01, Capital & Surplus p.3 Line 38) are drawn directly from YE 2025 NAIC Annual Statements for Corebridge AGL, MetLife MLIC (+ Q3 2026 Part 3 migrations), and Prudential PICA (Vol. 1 pp. 2–3 & Vol. 2 Schedule D).",
            "If an insurer's statutory surplus or AVR is absent in a dataset (strict-null path), surplus/AVR ratios emit strict null (never $0) and combined ratios strictly match numerator and denominator to disclosed-surplus insurers only.",
            "NAIC Life RBC C-1 charges apply official YE 2021–present 20-designation pre-tax base factors (LR002: 0.158% for 1.A to 30.000% for 5.C/6) and LR030 tax factors (0.1680 for NAIC 1–5 and Bond Size Factor increment; 0.2100 for NAIC 6 base). Default BSF = 1.00x is an unscaled standalone baseline; mega-insurers with >1,300 issuers sit near ~0.86x–0.90x under adopted 2021+ life BSF tiers (50 / 50 / 100 / 300 / 500+), which proportionally lowers C-1 and TAC (e.g., 0.86x reduces C-1/TAC by 14%). The NAIC Asset Concentration Factor (top-10 company-wide single-issuer exposures) is omitted because full company-wide bond schedules are outside this AI-screened dataset.",
            "Target-RBC Total Adjusted Capital (TAC) equivalent is standalone pre-covariance ((targetRbcPct / 200) * after-tax delta C-1 + pre-tax NAIC 6 carry write-down, conservatively assuming no SSAP 101 DTA admission); note that LR030's 0.2100 NAIC 6 base tax factor can slightly lower individual-lot post-tax C-1 vs. 5.C on short-dated near-par bonds, and actual company covariance slightly dampens marginal C-1o.",
            "Per NAIC SSAP No. 26 (Bonds) and SSAP No. 43 (Asset-Backed Securities), NAIC 1–5 bonds carry at amortized cost (BACV) for AVR filers, so economic mark-to-market (MTM) losses from spread widening or ARD extension do not hit statutory surplus unless sold, impaired (OTTI), or downgraded to NAIC 6 (lower of BACV or FV, flowing through AVR under SSAP No. 7).",
            "Schedule D Part 1 prints legal final maturities (2045–2055) rather than per-CUSIP Anticipated Repayment Dates (ARDs) or post-ARD amortization indentures. The default 5.0-year ARD and bullet-to-legal-final mode represent an upper bound on extension duration risk: in practice, data-center ABS normally enters a full excess-cash-flow turbo sweep after a missed ARD (modeled via the Post-ARD Amortization selector: 10/15/20/30-yr equal-principal sweep). Beignet Investor LLC (2049 sinking-fund note) and Vantage Jersey (2039 non-wall ABS) are excluded from ARD extension and priced on filed legal final maturity; two filed USD private placements with unusually low stated coupons (CoreWeave 21881#-AA-4 at 3.985% 3.A PL and Switch Bighorn 87106*-AA-8 at 2.281% 1.F PL) are flagged in the CUSIP ledger.",
            "Schedule D reports gross general-account holdings before reinsurance cessions (funds-held coinsurance / ModCo). The Reinsurance Cession slider is an illustrative portfolio-level sensitivity because CUSIP-level cessions are not publicly disclosed.",
        ],
    }


def build_migration_spread_matrix(
    schedule_d_doc: dict[str, Any],
    raw_inputs: dict[str, Any] | None = None,
    notch_steps: list[int] | None = None,
    spread_steps: list[float] | None = None,
) -> dict[str, Any]:
    """4x4 Sensitivity Matrix: Notch Downgrades (rows) x Credit Spread Shock bps (cols)."""
    base_inputs = normalize_insurer_rbc_inputs(raw_inputs)
    notches_list = notch_steps if notch_steps is not None else [0, 1, 2, 3]
    spreads_list = spread_steps if spread_steps is not None else [0.0, 100.0, 200.0, 350.0]

    rows: list[dict[str, Any]] = []
    for n in notches_list:
        cells: list[dict[str, Any]] = []
        for s in spreads_list:
            cell_inp = dict(base_inputs)
            cell_inp["migrationNotches"] = int(n)
            cell_inp["spreadWideningBps"] = float(s)
            res = _compute_scope_core(schedule_d_doc, cell_inp, scope_override=base_inputs["insurerScope"])
            cells.append({
                "migrationNotches": int(n),
                "spreadWideningBps": round_half_away(float(s), 1),
                "netDeltaC1M": res["statutoryCapital"]["netDeltaC1M"],
                "netTacDrainAtTargetM": res["statutoryCapital"]["netTacDrainAtTargetM"],
                "netTotalMtmLossM": res["economicMtm"]["netTotalMtmLossM"],
                "tacDrainPctOfSurplus": res["balanceSheetContext"]["tacDrainPctOfSurplus"],
                "mtmLossPctOfSurplus": res["balanceSheetContext"]["mtmLossPctOfSurplus"],
                "status": res["verdict"]["status"],
            })
        rows.append({"migrationNotches": int(n), "cells": cells})

    return {
        "insurerScope": base_inputs["insurerScope"],
        "notchSteps": [int(x) for x in notches_list],
        "spreadSteps": [round_half_away(float(x), 1) for x in spreads_list],
        "rows": rows,
    }


# ---------------------------------------------------------------------------
# RFC 4180 CSV Exporters & Markdown Memo Formatter
# ---------------------------------------------------------------------------

def _fmt_csv_val(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, bool):
        return "true" if val else "false"
    if isinstance(val, float):
        if val == 0.0:
            return "0"
        if val.is_integer():
            return str(int(val))
    return str(val)


def positions_to_csv(result: dict[str, Any]) -> str:
    cols = [
        "insurerId",
        "insurer",
        "cusip",
        "description",
        "bucket",
        "isPlr",
        "isArdExtensionWall",
        "q3MigrationApplied",
        "couponPct",
        "maturityDate",
        "maturityYear",
        "baseLifeYrs",
        "stressedLifeYrs",
        "baseModDur",
        "stressedModDur",
        "parM",
        "bacvM",
        "fairValueM",
        "stressedCarriedBacvM",
        "stressedFairValueM",
        "baseSubtier",
        "stressedSubtier",
        "notchesMoved",
        "isFallenAngel",
        "baselineC1M",
        "stressedC1M",
        "deltaC1M",
        "naic6CarryWritedownM",
        "baseSpreadMtmLossM",
        "extensionPenaltyMtmM",
        "totalMtmLossM",
        "mtmLossPctOfFv",
    ]
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(cols)
    for row in result["positions"]:
        w.writerow([_fmt_csv_val(row.get(c)) for c in cols])
    return buf.getvalue()


def insurer_comparison_to_csv(result: dict[str, Any]) -> str:
    cols = [
        "insurerId",
        "shortLabel",
        "positionCount",
        "bacvM",
        "fairValueM",
        "ardExtensionWallSharePct",
        "plrSharePct",
        "baselineC1M",
        "stressedC1M",
        "deltaC1M",
        "netBaselineC1M",
        "netStressedC1M",
        "netDeltaC1M",
        "naic6CarryWritedownM",
        "netTacDrainAtTargetM",
        "baseModDurationYrs",
        "stressedModDurationYrs",
        "netTotalMtmLossM",
        "netExtensionPenaltyMtmM",
        "extensionPenaltyMtmM",
        "surplusM",
        "avrM",
        "tacDrainPctOfSurplus",
        "mtmLossPctOfSurplus",
        "naic3PlusAfterPct",
        "status",
        "statusLabel",
    ]
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(cols)
    for row in result["insurerComparison"]:
        w.writerow([_fmt_csv_val(row.get(c)) for c in cols])
    return buf.getvalue()


def format_insurer_rbc_markdown(result: dict[str, Any]) -> str:
    inp = result["inputs"]
    sc = result["statutoryCapital"]
    mtm = result["economicMtm"]
    bs = result["balanceSheetContext"]
    port = result["portfolio"]

    def _fmt_pct(v: float | None) -> str:
        return "Not disclosed" if v is None else f"{v:.2f}%"

    lines = [
        f"# Life Insurer Statutory RBC, NAIC Migration & Extension-Wall Model (v{result['modelVersion']})",
        "",
        f"- **Active Scope:** {result['scopeLabel']} (`{result['positionCount']}` CUSIPs, `${port['bacvM']:.2f}M` BACV)",
        f"- **Verdict:** `{result['verdict']['statusLabel']}`",
        f"- **Shock Parameters:** `+{inp['migrationNotches']}` notches (`{SHOCK_SCOPES[inp['shockScope']]}`), `+{inp['plrExtraNotches']}` extra PLR notches, `+{inp['spreadWideningBps']:.0f} bps` spread shock, `{inp['extensionSharePct']:.0f}%` ARD extension (`{POST_ARD_AMORT_MODES[inp['postArdAmortMode']]}`, from illustrative `{inp['illustrativeArdYears']:.1f}` yr ARD), Q3 2026 observed migrations=`{inp['applyObservedQ3Migrations']}`, tax basis=`{inp['taxBasis']}`, BSF=`{inp['bsfMultiplier']:.2f}x` (note: mega-insurers >1,300 issuers sit ~0.86x–0.90x), Target RBC=`{inp['targetRbcPct']:.0f}%` ACL, Reinsurance cession=`{inp['reinsuranceCessionPct']:.0f}%`",
        "",
        "## Headline Statutory Capital & Economic MTM Impact",
        "",
        f"- **Statutory C-1 RBC Charge ({sc['taxBasis']}, net retained):** `${sc['netBaselineC1M']:.2f}M` -> `${sc['netStressedC1M']:.2f}M` (**`+${sc['netDeltaC1M']:.2f}M`**; `{sc['c1Multiplier']:.2f}x`)",
        f"- **NAIC 6 Statutory Carry Write-Down (SSAP No. 26/43, net retained):** `${sc['netNaic6CarryWritedownM']:.2f}M`",
        f"- **Standalone TAC Needed @ {inp['targetRbcPct']:.0f}% ACL (LR030 After-Tax + NAIC 6 WD, net retained):** **`${sc['netTacDrainAtTargetM']:.2f}M`** ({_fmt_pct(bs['tacDrainPctOfSurplus'])} of surplus · {_fmt_pct(bs['tacDrainPctOfAvr'])} of AVR)",
        f"- **Economic MTM Valuation Loss (YTW, net retained):** **`${mtm['netTotalMtmLossM']:.2f}M`** (`{mtm['mtmLossPctOfFv']:.2f}%` of retained FV; `${mtm['netExtensionPenaltyMtmM']:.2f}M` from ARD extension [{mtm['postArdAmortLabel']}]; Avg Mod. Duration `{mtm['baseModDurationYrs']:.2f}y` -> `{mtm['stressedModDurationYrs']:.2f}y`)",
        f"- **Ratio Denominator Scope:** {bs['ratioScopeNote']}",
        "",
        "## 3-Insurer Side-by-Side Comparison",
        "",
        "| Insurer | CUSIPs | BACV ($M) | Base C-1 ($M) | Stressed C-1 ($M) | Net TAC Drain ($M) | % Surplus | Net MTM Loss ($M) | Status |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---|",
    ]
    for row in result["insurerComparison"]:
        pct_s = "N/A (undisclosed)" if row["tacDrainPctOfSurplus"] is None else f"{row['tacDrainPctOfSurplus']:.2f}%"
        lines.append(
            f"| {row['shortLabel']} | {row['positionCount']} | {row['bacvM']:.2f} | {row['baselineC1M']:.2f} | "
            f"{row['stressedC1M']:.2f} | {row['netTacDrainAtTargetM']:.2f} | {pct_s} | {row['netTotalMtmLossM']:.2f} | {row['statusLabel']} |"
        )
    lines.append("")
    return "\n".join(lines)


def load_schedule_d(data_dir: Path | None = None) -> dict[str, Any]:
    if data_dir is not None:
        return json.loads((data_dir / "insurer_schedule_d.json").read_text(encoding="utf-8"))
    script_parent = Path(__file__).resolve().parent
    candidates = [
        DATA_DIR / "insurer_schedule_d.json",
        Path.cwd() / "data" / "insurer_schedule_d.json",
        Path.cwd() / "07_input_datasets" / "insurer_schedule_d.json",
        script_parent.parent / "07_input_datasets" / "insurer_schedule_d.json",
        script_parent / "07_input_datasets" / "insurer_schedule_d.json",
    ]
    for p in candidates:
        if p.exists():
            return json.loads(p.read_text(encoding="utf-8"))
    raise FileNotFoundError(f"Could not locate insurer_schedule_d.json in {[str(c) for c in candidates]}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Life Insurer Statutory RBC, NAIC Migration & Extension-Wall Model")
    parser.add_argument("--insurer", choices=INSURER_SCOPES, default="all_sample")
    parser.add_argument("--notches", type=int, default=2)
    parser.add_argument("--scope", choices=list(SHOCK_SCOPES.keys()), default="all_positions")
    parser.add_argument("--plr-notches", type=int, default=0)
    parser.add_argument("--spread-bps", type=float, default=150.0)
    parser.add_argument("--extension-pct", type=float, default=100.0)
    parser.add_argument("--post-ard-mode", choices=list(POST_ARD_AMORT_MODES.keys()), default="bullet_upper_bound")
    parser.add_argument("--ard-years", type=float, default=5.0)
    parser.add_argument("--tax-basis", choices=list(TAX_BASES.keys()), default="after_tax")
    parser.add_argument("--bsf", type=float, default=1.0)
    parser.add_argument("--target-rbc", type=float, default=400.0)
    parser.add_argument("--cession-pct", type=float, default=0.0)
    parser.add_argument("--no-q3", action="store_true")
    parser.add_argument("--json-out", help="Write full JSON result to path")
    parser.add_argument("--csv-out", help="Write positions CSV to path")
    args = parser.parse_args(argv)

    doc = load_schedule_d()
    res = compute_insurer_rbc_model(
        doc,
        {
            "insurerScope": args.insurer,
            "migrationNotches": args.notches,
            "shockScope": args.scope,
            "plrExtraNotches": args.plr_notches,
            "applyObservedQ3Migrations": not args.no_q3,
            "spreadWideningBps": args.spread_bps,
            "extensionSharePct": args.extension_pct,
            "postArdAmortMode": args.post_ard_mode,
            "illustrativeArdYears": args.ard_years,
            "taxBasis": args.tax_basis,
            "bsfMultiplier": args.bsf,
            "targetRbcPct": args.target_rbc,
            "reinsuranceCessionPct": args.cession_pct,
        },
    )
    if args.json_out:
        p = Path(args.json_out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")
    if args.csv_out:
        p = Path(args.csv_out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(positions_to_csv(res), encoding="utf-8")
    print(format_insurer_rbc_markdown(res))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
