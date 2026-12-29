#!/usr/bin/env python3
"""
Compute & Power RegWatch — Reusable Financial Model Verification & Fuzz Parity Harness (v1.0).

Python 3.11 Standard Library Only (invokes local Node.js for Python <-> JS parity fuzzing).

Codifies the mechanical checks from docs/MODEL_AUDIT_CHECKLIST.md into a reusable,
registry-driven harness that every interactive + standalone RegWatch financial model plugs into:
  1. Model-specific domain layers (filing/covenant hygiene, full-grid conservation/monotonicity,
     sensitivity tornado, empirical filing backtest, CSV schema parity).
  2. Generic randomized Python <-> JavaScript fuzz parity across numeric AND text/status fields
     (explicitly sampling fractional tenors, negative-CF regimes, unquantified rules, and bounds).
  3. Generic model-safety invariant helpers:
       - check_null_leakage()            (zero $0 leakage when a regulatory rule is unquantified)
       - check_negative_cf_guard()       (zero fake yield gain when pre-collateral CF <= 0)
       - check_zero_headroom_utilization() (0 headroom on positive demand => 100.0% utilization)
       - recursive_parity_diff()         (exact numeric + text/boolean/null parity check)
       - check_ui_hygiene_static()       (XSS-safe DOM & methodology link verification)

Usage:
  python scripts/model_audit_harness.py --list
  python scripts/model_audit_harness.py --model powered_shell --fuzz 2000
  python scripts/model_audit_harness.py --all --fuzz 1000 --json-out .cache/filings/model_audit.json
"""

from __future__ import annotations

import argparse
import copy
import json
import random
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))
_SCRIPT_DIR = Path(__file__).resolve().parent
if str(_SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(_SCRIPT_DIR))


def _lazy_import(mod_name: str):
    """Lazy-import model modules so the harness runs standalone from a single-model Stage 4 bundle."""
    try:
        return __import__(f"scripts.{mod_name}", fromlist=[mod_name])
    except ImportError:
        return __import__(mod_name)


# ---------------------------------------------------------------------------
# Generic Reusable Model Verification Primitives
# ---------------------------------------------------------------------------

def get_nested(obj: Any, dotted_path: str) -> Any:
    """Resolve a dot-separated field path inside nested dicts, returning None if absent."""
    cur = obj
    for part in dotted_path.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return None
        cur = cur[part]
    return cur


def recursive_parity_diff(
    py_val: Any,
    js_val: Any,
    path: str = "",
    num_tol: float = 1e-9,
    max_diffs: int = 25,
) -> list[str]:
    """
    Recursively compare Python and JavaScript model outputs across BOTH numeric and
    text/boolean/null fields. Returns a list of mismatch descriptions (empty = exact match).
    """
    diffs: list[str] = []

    def _walk(a: Any, b: Any, p: str) -> None:
        if len(diffs) >= max_diffs:
            return
        if a is None or b is None:
            if a is not b:
                diffs.append(f"{p or '<root>'}: py={a!r} vs js={b!r}")
            return
        if isinstance(a, bool) or isinstance(b, bool):
            if type(a) is not type(b) or a != b:
                diffs.append(f"{p or '<root>'}: py={a!r} vs js={b!r}")
            return
        if isinstance(a, (int, float)) and isinstance(b, (int, float)):
            if abs(float(a) - float(b)) > num_tol:
                diffs.append(f"{p or '<root>'}: py={a!r} vs js={b!r} (diff={abs(float(a) - float(b)):.6g})")
            return
        if isinstance(a, str) and isinstance(b, str):
            if a != b:
                diffs.append(f"{p or '<root>'}: py={a!r} vs js={b!r}")
            return
        if isinstance(a, dict) and isinstance(b, dict):
            a_keys = set(a.keys())
            b_keys = set(b.keys())
            for k in sorted(a_keys - b_keys):
                if len(diffs) < max_diffs:
                    diffs.append(f"{p}.{k}: present in Python only" if p else f"{k}: present in Python only")
            for k in sorted(b_keys - a_keys):
                if len(diffs) < max_diffs:
                    diffs.append(f"{p}.{k}: present in JS only" if p else f"{k}: present in JS only")
            for k in sorted(a_keys & b_keys):
                _walk(a[k], b[k], f"{p}.{k}" if p else k)
            return
        if isinstance(a, list) and isinstance(b, list):
            if len(a) != len(b):
                diffs.append(f"{p or '<root>'}: list len py={len(a)} vs js={len(b)}")
                return
            for idx, (ai, bi) in enumerate(zip(a, b)):
                _walk(ai, bi, f"{p}[{idx}]")
            return
        diffs.append(f"{p or '<root>'}: type mismatch py={type(a).__name__}({a!r}) vs js={type(b).__name__}({b!r})")

    _walk(py_val, js_val, path)
    return diffs


def check_null_leakage(
    result: dict[str, Any],
    is_unquantified: bool,
    required_null_paths: tuple[str, ...],
) -> list[str]:
    """Ensure unquantified regulatory/contractual rules emit strict null (never $0 or numeric placeholders)."""
    if not is_unquantified:
        return []
    failures: list[str] = []
    for p in required_null_paths:
        val = get_nested(result, p)
        if val is not None:
            failures.append(f"null_leakage: expected null for unquantified rule at '{p}', got {val!r}")
    return failures


def check_negative_cf_guard(
    result: dict[str, Any],
    pre_cf_path: str,
    guarded_null_paths: tuple[str, ...],
    status_path: str | None = None,
    expected_status: str = "negative_cf",
    skip_when_unquantified: bool = False,
) -> list[str]:
    """
    Prevent sign-reversal pathologies: when pre-collateral cash flow <= 0, post-collateral
    equity yield and yield drag must be null rather than showing a fake positive 'yield gain'.
    """
    if skip_when_unquantified:
        return []
    pre_cf = get_nested(result, pre_cf_path)
    if pre_cf is None or not isinstance(pre_cf, (int, float)) or pre_cf > 0:
        return []
    failures: list[str] = []
    for p in guarded_null_paths:
        val = get_nested(result, p)
        if val is not None:
            failures.append(f"negative_cf_guard: pre-CF={pre_cf} <= 0 but '{p}'={val!r} (expected null)")
    if status_path:
        st = get_nested(result, status_path)
        if st != expected_status:
            failures.append(f"negative_cf_guard: pre-CF={pre_cf} <= 0 but '{status_path}'={st!r} (expected {expected_status!r})")
    return failures


def check_zero_headroom_utilization(
    result: dict[str, Any],
    headroom_path: str,
    demand_path: str,
    util_path: str,
    status_path: str | None = None,
    forbidden_statuses: tuple[str, ...] = ("sufficient",),
) -> list[str]:
    """Ensure zero remaining facility headroom against positive demand always reads 100.0% and never 'sufficient'."""
    headroom = get_nested(result, headroom_path)
    demand = get_nested(result, demand_path)
    if headroom is None or demand is None:
        return []
    if headroom > 1e-9 or demand <= 1e-9:
        return []
    failures: list[str] = []
    util = get_nested(result, util_path)
    if util is None or abs(float(util) - 100.0) > 1e-6:
        failures.append(f"zero_headroom_util: headroom={headroom}, demand={demand}, but '{util_path}'={util!r} (expected 100.0)")
    if status_path:
        st = get_nested(result, status_path)
        if st in forbidden_statuses:
            failures.append(f"zero_headroom_util: headroom=0 with demand={demand} cannot have status {st!r}")
    return failures


def check_ui_hygiene_static(
    ui_path: Path,
    expected_explainer_ref: str = "model_verification_harness_explainer.md",
) -> list[str]:
    """Static checks on a live model UI module: zero innerHTML, collapsible 60-second quickstart guide, explainer link, no public 'Verified' badge."""
    failures: list[str] = []
    if not ui_path.exists():
        return [f"ui_hygiene: missing UI file {ui_path}"]
    text = ui_path.read_text(encoding="utf-8", errors="replace")
    if re.search(r"\.\s*innerHTML\s*=", text):
        failures.append(f"ui_hygiene ({ui_path.name}): forbidden innerHTML assignment detected (must use createElement/textContent)")
    if expected_explainer_ref and expected_explainer_ref not in text:
        failures.append(f"ui_hygiene ({ui_path.name}): missing link reference to '{expected_explainer_ref}'")
    if re.search(r"badge-verified|status-verified", text):
        failures.append(f"ui_hygiene ({ui_path.name}): public model UI must not render human-verification badges")
    has_guide_drawer = bool(re.search(r'el\(\s*"details"\s*,\s*"[^"]*(?:shell-guide-drawer|shell-quickstart-guide)', text))
    has_60sec_copy = bool(re.search(r"60-second\s+(?:guide|quickstart)", text, re.IGNORECASE))
    if not (has_guide_drawer and has_60sec_copy):
        failures.append(
            f"ui_hygiene ({ui_path.name}): missing collapsible 60-second quickstart guide drawer "
            "(Stage 5 requires a <details> drawer with 'shell-guide-drawer'/'shell-quickstart-guide' and '60-second guide/quickstart')"
        )
    return failures


def check_ui_css_coverage(ui_path: Path, css_path: Path) -> list[str]:
    """Verify every CSS class referenced in a model UI module has an exact-boundary rule in styles.css (Stage 5)."""
    if not ui_path.exists() or not css_path.exists():
        return []
    ui_src = ui_path.read_text(encoding="utf-8", errors="replace")
    css_src = css_path.read_text(encoding="utf-8", errors="replace")
    used_classes: set[str] = set()
    for pat in (
        r'\bel\(\s*"[^"]+"\s*,\s*"([^"]+)"',
        r'classList\.(?:add|toggle)\(\s*"([^"]+)"',
        r'safeExternalLink\([^,]+,\s*[^,]+,\s*"([^"]+)"',
        r'return\s+"((?:status|cell|badge|row)-[a-z0-9-]+)"',
    ):
        for m in re.finditer(pat, ui_src):
            used_classes.update(m.group(1).split())
    missing = sorted(
        c for c in used_classes if not re.search(rf"\.{re.escape(c)}(?![A-Za-z0-9_-])", css_src)
    )
    if missing:
        return [f"css_coverage ({ui_path.name}): missing style rules in {css_path.name} for {missing[:12]}"]
    return []


# ---------------------------------------------------------------------------
# Model Registry Spec
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class ModelSpec:
    model_id: str
    name: str
    version: str
    python_module: str
    js_module: str
    ui_module: str | None
    code_files: tuple[str, ...]
    dataset_files: tuple[str, ...]
    sec_filing_files: tuple[str, ...]
    cached_10q_coverage_note: str
    run_domain_layers: Callable[[Path], dict[str, Any]]
    generate_fuzz_cases: Callable[[Path, int, int], list[dict[str, Any]]]
    evaluate_python_batch: Callable[[Path, list[dict[str, Any]]], list[dict[str, Any]]]
    evaluate_js_batch: Callable[[Path, list[dict[str, Any]]], list[dict[str, Any]]]
    check_fuzz_case_invariants: Callable[[dict[str, Any], dict[str, Any]], list[str]]
    build_stage4_outputs: Callable[[Path, Path], list[str]]
    build_blind_template: Callable[[Path], dict[str, Any]]
    build_regulatory_metadata: Callable[[Path], str]
    redteam_instructions: str


# ---------------------------------------------------------------------------
# Model #1 Adapter: Powered-Shell Liquidity Waterfall & L/C Squeeze (v2.2)
# ---------------------------------------------------------------------------

POWERED_SHELL_SEC_FILINGS: tuple[str, ...] = (
    "deal-2026-01-09-irm-virginia3-dc-loan-433m.txt",
    "deal-2026-02-11-cifr-black-pearl-2000m.txt",
    "deal-2026-03-16-wulf-hawesville-bridge-500m.txt",
    "deal-2026-03-25-cifr-revolver-200m.txt",
    "deal-2026-05-01-hut-river-bend-3250m.txt",
    "deal-2026-05-06-corz-finance1-3300m.txt",
    "deal-2026-06-09-irm-virginia9-dc-loan-298m.txt",
    "deal-2026-06-10-hut-beacon-point-4250m.txt",
    "deal-2026-06-15-cifr-stingray-810m.txt",
    "deal-2026-06-16-apld-computeco3-1590m.txt",
    "deal-2026-06-26-apld-revolver-lc-430m.txt",
    "deal-2026-06-26-irm-senior-notes-1500m.txt",
    "deal-2026-07-28-glxy-helios-ii-3507m.txt",
    "deal-2026-07-29-eqix-revolver-5500m.txt",
    "deal-2026-08-27-corz-revolver-lc-600m.txt",
    "deal-2026-09-28-hut-revolver-lc-1070m.txt",
    "deal-2026-10-09-dlr-euro-notes-1b.txt",
    "deal-2026-10-23-wulf-revolver-upsize-400m.txt",
    "deal-2026-11-04-wulf-anthropic-google-backstop.txt",
    "deal-2026-11-30-corz-bridge-ddtl.txt",
    "deal-2026-12-14-apld-computeco4-notes.txt",
    "url_hut-20260930.htm_0c94d3caa3d4.txt",
    "url_wulf-20260930.htm_f6210a486036.txt",
)

POWERED_SHELL_REDTEAM_INSTRUCTIONS = """# Stage 4 Independent Cross-Model Red-Team Audit Instructions
## Powered-Shell Liquidity Waterfall, L/C Squeeze & Bridge-to-144A Financial Model

You are acting as an **independent, adversarial institutional credit & project-finance auditor**.
This bundle packages the **full model source code** (Python and JavaScript), **deterministic output packets**, **automated verification & fuzz parity log**, **structured input JSONs**, **full cached primary SEC EDGAR filings**, and **primary regulatory tariff extracts** so you can audit both **data omissions/misreadings** and **financial modeling validity**.

---

## Bundle Contents
1. `04_blind_extraction_template.json`: Completely blank JSON extraction schema (zero pre-filled values).
2. `05_all_sec_filings_combined.txt` and `05_full_sec_filings/`: Full cleaned text of cached primary SEC EDGAR Form 8-K and 10-Q filings covering the tracked public data-center issuers.
3. `06_regulatory_primary_extracts.txt`: Primary-source regulatory tariff and order extracts plus official tariff links for all modeled power jurisdictions.
4. `01_model_code/`: Full source code for the Python engine, JavaScript engine, live UI module, tariff calculator, and chart renderer.
5. `02_model_outputs/`: Deterministic scenario outputs (JSON, Markdown, and CSV) across multiple issuers, jurisdictions, and headroom bases.
6. `03_verification_audit_report.json`: Automated invariant, hygiene, sensitivity, backtest, and randomized Python-vs-JS fuzz parity audit results.
7. `07_input_datasets/`: Exact snapshots of the structured JSON datasets consumed by the model.

---

## Mandatory 3-Pass Adversarial Audit Protocol

### Pass A — Blind Independent Filing Extraction (Catch Omissions First)
**BEFORE** reading `01_model_code/`, `02_model_outputs/`, `03_verification_audit_report.json`, or `07_input_datasets/`, populate `04_blind_extraction_template.json` strictly from `05_all_sec_filings_combined.txt`.
- Leave any field not stated in the cached filings as `null` or `"not_in_cached_filings"`.
- Extract verbatim revolver commitments, letter-of-credit sublimits or standalone facilities, pre-commencement availability caps, pricing grids, fronting fee wording, market-cap gates, minimum liquidity covenants, uncommitted accordions, and project/corporate bond currency, coupon, issue price, amortization, and escrow terms.
- Flag any issuer whose latest quarterly balance-sheet draws or revolver notes require checking the full Form 10-Q outside the cached Form 8-K corpus.

### Pass B — Financial Engine, Formula & Parity Audit (Code Review)
Inspect the Python and JavaScript engines line-by-line:
1. **Unit & Basis Integrity:** Confirm strict separation of critical IT capacity vs. gross utility contract capacity vs. apparent power, debt intensity vs. development capital cost, currency segregation (no blending of non-USD yields into USD benchmarks), unquantified regulatory rules returning null rather than zero, and refundable deposits vs. non-refundable capital contributions.
2. **Credit & Project-Finance Math:** Audit YTM bisection, implied issue-price derivation, bridge accrual and upfront fee formulas, post-closing escrow negative carry, cost-of-debt denominator, mandatory amortization, interest coverage vs. cash debt-service coverage, and levered cash-on-cost equity yield (checking for double-counting, leverage pathologies, or negative-cash-flow sign reversals).
3. **Covenant & Solver Logic:** Verify headline vs. covenant/earmark-adjusted headroom bounds, standalone facility separation, revolver-counted letter-of-credit adjustments, zero-headroom utilization lock, rating-exemption gating, and maximum-capacity solver boundary behavior.
4. **Python vs. JavaScript Parity:** Check for any subtle semantic or rounding divergence (especially on fractional tenors and tie-breaking) between the Python engine and the browser module, including text and status fields.

### Pass C — Output Plausibility, UI Honesty & Practitioner Pushback
Audit `02_model_outputs/`, `03_verification_audit_report.json`, and the UI/chart code against `05_all_sec_filings_combined.txt` and `06_regulatory_primary_extracts.txt`:
1. **Omission Check (Claim-Level & Exhibits):** For every modeled issuer and preset scenario, identify material facts in the cited filings (covenants, completion guarantees, equity facilities, accordions, amortization schedules, collateral release mechanics, or tenant backstops) that qualify or challenge the model's framing.
2. **Economic Reasonableness:** Evaluate whether stabilized coverage ratios, debt costs, collateral cliffs, and sensitivity bounds are economically credible for an institutional project-finance or credit committee audience.
3. **UI Disclosure Honesty & State Hygiene:** Flag any label, chart payload, footnote, default assumption, preset state carryover, or toggle leak that could mislead a user about what is primary-filed vs. user-assumed.
4. **Final Verdict:** Classify every finding by severity (**CRITICAL**, **MAJOR**, **MINOR**) with exact file paths, quotes, and concrete fixes, and render an explicit **PASS** or **REVISE** verdict.
"""

_PS_UNQUANTIFIED_NULL_PATHS: tuple[str, ...] = (
    "waterfall.totalCollateralRequiredM",
    "waterfall.lcOverflowM",
    "waterfall.totalUpfrontCashRequiredM",
    "waterfall.revolverLcAbsorbedM",
    "waterfall.postCampusLcHeadroomM",
    "waterfall.bindingUtilPct",
    "waterfall.maxItMwBeforeSqueeze",
    "proForma.allInDebtCostPct",
    "proForma.totalEquityInclCashCollatM",
    "proForma.leveredYieldPostCollatPct",
    "proForma.equityYieldDragBps",
)


def _ps_run_domain_layers(repo_root: Path) -> dict[str, Any]:
    mps = _lazy_import("model_powered_shell")
    vps = _lazy_import("verify_powered_shell_model")
    comps_doc, deals_doc = mps.load_datasets(repo_root)
    l1 = vps.run_layer1_invariants(comps_doc, deals_doc)
    l2 = vps.run_layer2_filing_and_covenant_hygiene(comps_doc, deals_doc)
    l3 = vps.run_layer3_sensitivity_audit(comps_doc, deals_doc)
    l4 = vps.run_layer4_backtest_and_parity(comps_doc, deals_doc)
    return {
        "layer1Invariants": l1,
        "layer2FilingAndCovenantHygiene": l2,
        "layer3Sensitivity": l3,
        "layer4BacktestAndParity": l4,
        "passed": all(x["passed"] for x in (l1, l2, l3, l4)),
    }


def _ps_generate_fuzz_cases(repo_root: Path, n_cases: int, seed: int) -> list[dict[str, Any]]:
    mps = _lazy_import("model_powered_shell")
    comps_doc, _ = mps.load_datasets(repo_root)
    tickers = [i["ticker"] for i in comps_doc.get("issuers") or []]
    jurs = [j["id"] for j in mps.JURISDICTION_META]
    tiers = ["spv_wide_usd", "spv_tight_usd", "bank_term_loan", "ig_reit_usd", "custom"]
    bases = ["covenant_capped", "headline"]
    credit_profiles = ["auto", "ig", "sub_ig"]
    # Explicit fractional tenors including quarter-year ties (X.25 / X.75) that expose banker's rounding drift
    tenors = [3.0, 3.25, 3.5, 3.75, 4.25, 4.75, 5.0, 5.25, 5.75, 6.25, 6.75, 7.0, 7.25, 7.75, 8.25, 10.0, 12.25]

    rng = random.Random(seed)
    cases: list[dict[str, Any]] = []
    for idx in range(n_cases):
        # Guarantee broad coverage of edge regimes (0% LTC, negative-CF rents, unquantified grids, quarter-year tenors)
        force_zero_ltc = (idx % 37 == 0)
        force_low_rent = (idx % 9 == 0)
        ltc = 0.0 if force_zero_ltc else round(rng.uniform(10.0, 90.0), 2)
        rent = round(rng.uniform(80.0, 145.0), 2) if force_low_rent else round(rng.uniform(120.0, 260.0), 2)
        case = {
            "ticker": rng.choice(tickers),
            "jurisdiction": rng.choice(jurs),
            "criticalItMw": round(rng.uniform(10.0, 500.0), 2),
            "pue": round(rng.uniform(1.10, 1.65), 3),
            "powerFactor": round(rng.uniform(0.85, 0.98), 3),
            "headroomBasis": rng.choice(bases),
            "creditProfile": rng.choice(credit_profiles),
            "macDowngrade": rng.choice([False, True]),
            "takeoutTier": rng.choice(tiers),
            "capexPerItMwM": round(rng.uniform(10.0, 22.0), 2),
            "projectLtcPct": ltc,
            "leaseRentKwMo": rent,
            "ebitdaMarginPct": round(rng.uniform(75.0, 95.0), 2),
            "spvAnnualAmortPct": round(rng.choice([0.0, 2.0, 3.5, 5.0, 7.5]), 2),
            "takeoutTenorYrs": rng.choice(tenors),
            "sofrPct": round(rng.uniform(1.5, 6.0), 3),
            "bridgePctOfDebt": round(rng.uniform(0.0, 50.0), 2),
            "bridgeMonths": rng.choice([0, 6, 9, 12, 15, 18, 24]),
            "bridgeSpreadBps": rng.choice([250, 375, 475, 550, 650]),
            "bridgeUpfrontFeePct": round(rng.uniform(0.0, 2.5), 2),
            "escrowHoldPct": round(rng.choice([0.0, 25.0, 50.0, 66.38, 85.0]), 2),
            "escrowMonths": rng.choice([0, 6, 12, 18]),
            "escrowYieldPct": round(rng.uniform(2.5, 5.25), 3),
            "cashCollatRatioPct": round(rng.choice([100.0, 102.0, 105.0]), 2),
            "lcFrontingBps": rng.choice([12.5, 25.0, 50.0]),
            "cashOpportunityRatePct": round(rng.uniform(8.0, 16.0), 2),
            "depositYieldPct": round(rng.uniform(0.0, 4.75), 3),
            "powerRateMwh": round(rng.uniform(45.0, 95.0), 2),
            "ohioDemandRateMwh": round(rng.uniform(25.0, 65.0), 2),
            "ohioAffiliatedSites": rng.choice([1, 2, 3]),
            "ohioExemptA3": rng.choice([False, True]),
            "ercotUpgradesM": round(rng.uniform(0.0, 120.0), 2),
            "ercotCiacM": round(rng.uniform(0.0, 80.0), 2),
            "ukDccfRatePct": round(rng.uniform(5.0, 15.0), 2),
            "gbpUsdRate": round(rng.uniform(1.20, 1.40), 3),
            "customCouponPct": round(rng.uniform(5.0, 10.5), 3),
            "customIssuePrice": round(rng.uniform(92.0, 102.0), 2),
        }
        cases.append(case)
    return cases


def _ps_evaluate_python_batch(repo_root: Path, cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    mps = _lazy_import("model_powered_shell")
    comps_doc, deals_doc = mps.load_datasets(repo_root)
    return [mps.compute_powered_shell_model(comps_doc, deals_doc, c) for c in cases]


def _ps_evaluate_js_batch(repo_root: Path, cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    node_script = """
import fs from 'node:fs';
import { computePoweredShellModel } from './js/powered_shell_model.js';
const compsDoc = JSON.parse(fs.readFileSync('./data/dc_loans_comps.json', 'utf8'));
const dealsDoc = JSON.parse(fs.readFileSync('./data/credit_deals.json', 'utf8'));
const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
const results = cases.map((c) => computePoweredShellModel(compsDoc, dealsDoc, c));
process.stdout.write(JSON.stringify(results));
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_script],
        cwd=str(repo_root),
        input=json.dumps(cases),
        capture_output=True,
        text=True,
        timeout=120,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"Node.js fuzz parity batch failed (rc={proc.returncode}): {proc.stderr.strip()}")
    return json.loads(proc.stdout)


def _ps_check_fuzz_case_invariants(case: dict[str, Any], result: dict[str, Any]) -> list[str]:
    unquant = bool(get_nested(result, "tariff.collateralUnquantified"))
    errs: list[str] = []
    errs.extend(check_null_leakage(result, unquant, _PS_UNQUANTIFIED_NULL_PATHS))
    errs.extend(
        check_negative_cf_guard(
            result,
            pre_cf_path="proForma.leveredCfPreCollatM",
            guarded_null_paths=("proForma.leveredYieldPostCollatPct", "proForma.equityYieldDragBps"),
            status_path="proForma.equityYieldStatus",
            expected_status="negative_cf",
            skip_when_unquantified=unquant,
        )
    )
    if not unquant:
        errs.extend(
            check_zero_headroom_utilization(
                result,
                headroom_path="waterfall.postCampusLcHeadroomM",
                demand_path="waterfall.lcEligibleCollateralM",
                util_path="waterfall.bindingUtilPct",
                status_path="waterfall.squeezeStatus",
                forbidden_statuses=("sufficient",),
            )
        )
    return errs


def _ps_build_stage4_outputs(repo_root: Path, out_models_dir: Path) -> list[str]:
    mps = _lazy_import("model_powered_shell")
    comps_doc, deals_doc = mps.load_datasets(repo_root)
    written: list[str] = []

    apld_inp = {"ticker": "APLD", "jurisdiction": "va_dominion", "criticalItMw": 150, "pue": 1.25}
    apld_res = mps.compute_powered_shell_model(comps_doc, deals_doc, apld_inp)
    sweep_cov = mps.compute_all_issuers_squeeze_table(comps_doc, deals_doc, {**apld_inp, "headroomBasis": "covenant_capped"})
    sweep_head = mps.compute_all_issuers_squeeze_table(comps_doc, deals_doc, {**apld_inp, "headroomBasis": "headline"})

    files: list[tuple[str, str]] = [
        ("apld_va_150_itmw_default.json", json.dumps({"model": apld_res, "issuerSweepCovenantCapped": sweep_cov}, indent=2) + "\n"),
        ("apld_va_150_itmw_summary.md", mps.format_markdown_report(apld_res, sweep_cov)),
        ("all_9_issuers_sweep_va_150_covenant_capped.csv", mps.format_sweep_csv(sweep_cov)),
        ("all_9_issuers_sweep_va_150_headline.csv", mps.format_sweep_csv(sweep_head)),
        (
            "wulf_va_150_covenant_vs_headline.json",
            json.dumps(
                {
                    "covenantCapped": mps.compute_powered_shell_model(
                        comps_doc, deals_doc, {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150, "headroomBasis": "covenant_capped"}
                    ),
                    "headline": mps.compute_powered_shell_model(
                        comps_doc, deals_doc, {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150, "headroomBasis": "headline"}
                    ),
                },
                indent=2,
            )
            + "\n",
        ),
        (
            "glxy_helios_ercot_260_itmw.json",
            json.dumps(
                mps.compute_powered_shell_model(
                    comps_doc,
                    deals_doc,
                    {
                        "ticker": "GLXY",
                        "jurisdiction": "tx_ercot",
                        "criticalItMw": 260,
                        "pue": 1.538,
                        "takeoutTier": "custom",
                        "customCouponPct": 8.125,
                        "customIssuePrice": 100.0,
                        "capexPerItMwM": 18.0,
                        "projectLtcPct": 74.9,
                        "takeoutTenorYrs": 5.0,
                    },
                ),
                indent=2,
            )
            + "\n",
        ),
        (
            "corz_ohio_160_itmw_30_vs_65_mwh.json",
            json.dumps(
                {
                    "demandProxy30Mwh": mps.compute_powered_shell_model(
                        comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25, "ohioDemandRateMwh": 30.0}
                    ),
                    "bundledUpperBound65Mwh": mps.compute_powered_shell_model(
                        comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25, "ohioDemandRateMwh": 65.0}
                    ),
                },
                indent=2,
            )
            + "\n",
        ),
        (
            "apld_wisconsin_unquantified_security.json",
            json.dumps(
                mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "APLD", "jurisdiction": "wi_we_energies", "criticalItMw": 150}),
                indent=2,
            )
            + "\n",
        ),
    ]
    for fname, content in files:
        (out_models_dir / fname).write_text(content, encoding="utf-8")
        written.append(fname)
    return written


def _ps_build_blind_template(repo_root: Path) -> dict[str, Any]:
    mps = _lazy_import("model_powered_shell")
    comps_doc, deals_doc = mps.load_datasets(repo_root)
    issuers = comps_doc.get("issuers") or []
    deals = deals_doc.get("deals") or []
    issuer_tickers = {str(i.get("ticker", "")).upper() for i in issuers}
    return {
        "instructions": "Pass A Blind Extraction Template — populate strictly from 05_all_sec_filings_combined.txt BEFORE reading model code or outputs. Leave unstated fields null.",
        "issuers": [
            {
                "ticker": i["ticker"],
                "issuer": i["issuer"],
                "revolverCommitM": None,
                "revolverLcCapacityM": None,
                "hasStandaloneLcFacility": None,
                "preCommencementCapM": None,
                "accordionM": None,
                "revolverSpreadMinBps": None,
                "revolverInitSpreadBps": None,
                "revolverSpreadMaxBps": None,
                "lcFrontingFeeWording": None,
                "marketCapGateM": None,
                "minLiquidityCovenantNote": None,
                "revolverCountedLcsRuleNote": None,
                "sourceFilingUsed": None,
            }
            for i in issuers
        ],
        "notesAndBridges": [
            {
                "id": d["id"],
                "ticker": d["ticker"],
                "instrument_type": d["instrument_type"],
                "currency": None,
                "amountUsdM": None,
                "coupon_rate_pct": None,
                "issue_price": None,
                "maturityDate": None,
                "it_mw": None,
                "utility_mw": None,
                "tenant_name": None,
                "amortizationNote": None,
                "escrowNote": None,
                "parentGuaranteeNote": None,
            }
            for d in deals
            if str(d.get("ticker", "")).upper() in issuer_tickers
            and d.get("instrument_type") in ("project_notes", "corporate_notes", "ddtl")
        ],
    }


def _ps_build_regulatory_metadata(_repo_root: Path) -> str:
    mps = _lazy_import("model_powered_shell")
    lines = [
        "",
        "=" * 92,
        "ALL 6 MODELED UTILITY TARIFF JURISDICTIONS — PRIMARY SOURCE LINKS & METADATA",
        "=" * 92,
    ]
    for j in mps.JURISDICTION_META:
        lines.append(
            f"- {j['id']} | {j['fullName']} | {j['regulator']} {j['docket']} | {j['legalStatus']} | "
            f"Threshold: {j['thresholdMw']} MW | {j['sourceName']} -> {j['sourceUrl']}"
        )
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------------------
# Registered Model #2: GPU SPV Amortization, Contract-Tail & Residual Waterfall
# ---------------------------------------------------------------------------

GPU_SPV_SEC_FILINGS: tuple[str, ...] = (
    "deal-2026-08-10-crwv-ddtl-55-2600m.txt",
    "deal-2026-08-10-crwv-ddtl-55-ex101.txt",
    "deal-2026-12-14-crwv-ddtl-45-4347m.txt",
    "deal-2026-06-01-iren-hardware3-3600m.txt",
    "deal-2026-10-22-nbis-gpu-term-loan.txt",
)

GPU_SPV_REDTEAM_INSTRUCTIONS = """# Blind Independent Stage 4 Red-Team Audit — GPU SPV Amortization, Contract-Tail & Residual-Value Waterfall

You are conducting a **strictly blind, adversarial institutional credit & code red-team audit** of Model #2 (`gpu_spv`).
Follow the three passes in strict order. Do NOT inspect code, outputs, or datasets until Pass A is complete.

## Pass A — Blind Filing Extraction (Filings Only)
1. Open ONLY `05_all_sec_filings_combined.txt` and `04_blind_extraction_template.json`.
2. Populate every field in `04_blind_extraction_template.json` strictly from the raw SEC Form 8-K / 6-K / Exhibit 10.1 text.
3. Leave any term not explicitly stated or redacted (`[*]`) in the filings as `null`, and note explicitly whether quarter-end balances or GAAP useful lives require Form 10-Q / 10-K filings outside this bundle.

## Pass B — Engine, Formula, Conservation & Python <-> JS Parity Audit
1. Inspect `01_model_code/` (`model_gpu_spv.py`, `gpu_spv_model.js`, `gpu_spv_ui.js`, `charts.js`) and `03_verification_audit_report.json`.
2. Verify all debt-rollforward conservation, deferred-revenue cash-collection lag, DSRA waterfall, excess cash sweep (including floor-capped vs. full-sweep behavior), silicon residual depreciation (GAAP vs. economic life + distressed resale haircut), and recourse split (`SPV Lenders` vs. `HoldCo Parent Guarantee`).
3. Verify zero `$0` leakage on undisclosed or redacted contractual terms (e.g., redacted contract-value formula, undisclosed contract length, undisclosed DSCR covenants).
4. Independently run Python vs. JavaScript parity tests across fractional silicon lives, zero-sponsor-equity cases, partial/bullet balloons, and edge inputs, and confirm deterministic outputs in `02_model_outputs/` regenerate identically.

## Pass C — Output Plausibility, UI Honesty & Practitioner Pushback
1. Audit default inputs, preset state isolation, chart clarity, disclosure banners, and BDC HoldCo-vs-SPV cliff citations against `07_input_datasets/`.
2. Classify all findings as **CRITICAL**, **MAJOR**, or **MINOR**, and issue an explicit **PASS** or **REVISE** verdict.
"""


def _gpu_check_invariants_single(case: dict[str, Any], res: dict[str, Any]) -> list[str]:
    errs: list[str] = []
    fid = res["facility"]["id"]
    filed = res["facility"]["filed"]
    s = res["sizing"]
    w = res["waterfallSummary"]
    e = res["contractExpirySnapshot"]
    m = res["maturityRecovery"]

    # 1. Undisclosed filed terms must remain strict null (zero $0 leakage)
    if fid == "crwv_ddtl_45":
        errs.extend(check_null_leakage(res, True, (
            "facility.filed.amortQuartersFiled",
            "facility.filed.contractTermYrsFiled",
            "facility.filed.cashTrapPcvrFiled",
            "facility.filed.equitySweepFloorFiledM",
        )))
    if fid == "iren_hw3":
        errs.extend(check_null_leakage(res, True, (
            "facility.filed.amortQuartersFiled",
            "facility.filed.contractTermYrsFiled",
        )))
        if filed["sourceUrl"] != filed["agreementUrl"]:
            errs.append(f"iren_url_mismatch: sourceUrl={filed['sourceUrl']} != agreementUrl={filed['agreementUrl']}")
    if fid == "nbis_bridge":
        errs.extend(check_null_leakage(res, True, (
            "facility.filed.minDscrFiled",
            "facility.filed.cashTrapPcvrFiled",
            "facility.filed.equitySweepFloorFiledM",
        )))

    # 2. Tail break-even rate must be strict null when tailQuarters == 0 or debt paid off
    if s["tailQuarters"] == 0 or m["breakevenTailStatus"] == "debt_paid_off":
        errs.extend(check_null_leakage(res, True, (
            "maturityRecovery.breakevenTailRate100x",
            "maturityRecovery.breakevenTailRateCovenant",
        )))

    # 3. Principal conservation: totalPrincipalRepaid + remainingDebtAtMaturity == principalM
    prin_sum = w["totalPrincipalRepaidM"] + w["remainingDebtAtMaturityM"]
    if abs(prin_sum - s["principalM"]) > 0.15:
        errs.append(f"principal_conservation: repaid({w['totalPrincipalRepaidM']}) + rem({w['remainingDebtAtMaturityM']}) != {s['principalM']}")

    # 4. Maturity recourse conservation: collateralRecovery + holdcoCall + spvLenderLoss == unpaidClaim
    rec_sum = m["collateralRecoveryM"] + m["holdcoGuaranteeCallM"] + m["spvLenderLossM"]
    if abs(rec_sum - m["unpaidClaimM"]) > 0.15:
        errs.append(f"maturity_recourse_conservation: {rec_sum:.2f} != unpaidClaim({m['unpaidClaimM']:.2f})")

    # 5. Expiry walk-away conservation: walkAwayCollateralRec + walkAwayHoldcoCall + walkAwaySpvLoss == totalClaimAtExpiryM
    exp_sum = e["walkAwayCollateralRecM"] + e["walkAwayHoldcoCallM"] + e["walkAwaySpvLossM"]
    if abs(exp_sum - e["totalClaimAtExpiryM"]) > 0.15:
        errs.append(f"expiry_recourse_conservation: {exp_sum:.2f} != totalClaimAtExpiry({e['totalClaimAtExpiryM']:.2f})")

    # 6. Recourse purity: limited_bad_acts can NEVER trigger HoldCo guarantee call
    if filed["parentGuarantee"] == "limited_bad_acts":
        if m["holdcoGuaranteeCallM"] > 1e-6 or e["walkAwayHoldcoCallM"] > 1e-6:
            errs.append(f"recourse_purity: limited_bad_acts facility '{fid}' emitted non-zero HoldCo call")
    if filed["parentGuarantee"] in ("unconditional", "corporate_all_assets"):
        if m["spvLenderLossM"] > 1e-6 or e["walkAwaySpvLossM"] > 1e-6:
            errs.append(f"recourse_purity: full-recourse facility '{fid}' emitted non-zero standalone SPV loss")

    # 7. Standard non-negative equity MOIC & zero-invested-capital guard
    if s["totalSponsorEquityM"] + m["totalHoldcoCallsM"] <= 1e-9:
        if w["equityMoic"] is not None or w["equityMoicStatus"] != "zero_sponsor_equity":
            errs.append(f"zero_equity_guard: invested=0 but equityMoic={w['equityMoic']!r}")
    elif w["equityMoic"] is not None and w["equityMoic"] < -1e-6:
        errs.append(f"negative_moic_guard: equityMoic={w['equityMoic']} < 0")

    # 8. Schedule invariants (Stage 3.5 + Stage 4 permanent regressions):
    #    - no negative debt/DSRA/liquidation balances
    #    - newShortfallM == 0 whenever dsraBalM > 0 (OpEx-first no double-counting)
    #    - equityDistM == 0 whenever unpaidInterestBalM > 0 OR principalArrearsBalM > 0 (C1 arrears priority)
    #    - pcvrTrap is None whenever pcvrFormulaRedacted is True
    #    - no fake 'cash_trap' status when enableCashSweep is False and zero breaches/arrears
    if len(res["schedule"]) != res["inputs"]["amortQuarters"]:
        errs.append(f"schedule_len: got {len(res['schedule'])} != amortQuarters {res['inputs']['amortQuarters']}")
    for row in res["schedule"]:
        if row["endDebtM"] < -1e-6 or row["dsraBalM"] < -1e-6 or row["liquidationValM"] < -1e-6:
            errs.append(f"negative_balance_q{row['quarter']}: endDebt={row['endDebtM']}, dsra={row['dsraBalM']}, liq={row['liquidationValM']}")
            break
        if row["dsraBalM"] > 0.01 and row["newShortfallM"] > 0.01:
            errs.append(f"dsra_shortfall_contradiction_q{row['quarter']}: dsraBal={row['dsraBalM']} while newShortfall={row['newShortfallM']}")
            break
        if (row["unpaidInterestBalM"] > 0.01 or row["principalArrearsBalM"] > 0.01) and row["equityDistM"] > 0.01:
            errs.append(f"arrears_equity_leak_q{row['quarter']}: unpaidInt={row['unpaidInterestBalM']}, prinArr={row['principalArrearsBalM']} while equityDist={row['equityDistM']}")
            break
        if filed.get("pcvrFormulaRedacted") and row["pcvrTrap"] is not None:
            errs.append(f"redacted_pcvr_leak_q{row['quarter']}: pcvrTrap={row['pcvrTrap']!r} on redacted formula")
            break
        # B1: Ex. 10.1 Distribution Condition (e) — no equity distribution while DDTL 5.5 ends above $1.3B with sweep on
        floor_m = filed.get("equitySweepFloorFiledM")
        if floor_m is not None and res["inputs"].get("enableCashSweep") and row["endDebtM"] > float(floor_m) + 0.05:
            if row["equityDistM"] > 0.01:
                errs.append(f"b1_equity_above_floor_q{row['quarter']}: equityDist={row['equityDistM']} while endDebt={row['endDebtM']} > {floor_m}")
                break
    return errs


def _gpu_resolve_data_dir(repo_root: Path) -> Path:
    for cand in ("data", "07_input_datasets", "04_datasets"):
        if (repo_root / cand / "credit_deals.json").exists():
            return repo_root / cand
    return repo_root / "data"


def _gpu_resolve_code_file(repo_root: Path, rel_path: str) -> Path:
    direct = repo_root / rel_path
    if direct.exists():
        return direct
    bundled = repo_root / "01_model_code" / Path(rel_path).name
    if bundled.exists():
        return bundled
    return direct


def _gpu_run_domain_layers(repo_root: Path) -> dict[str, Any]:
    mgpu = _lazy_import("model_gpu_spv")
    data_dir = _gpu_resolve_data_dir(repo_root)
    deals_doc, bdc_doc, _stress = mgpu.load_datasets(data_dir)
    failures: list[str] = []

    # Layer 1: All 4 baseline facilities + monotonicity checks + 0-6Q delay sweep + A6 prepayment conservation
    for fid in mgpu.FACILITY_ORDER:
        base = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": fid})
        failures.extend(f"[{fid} base] {e}" for e in _gpu_check_invariants_single({"facilityId": fid}, base))

        # Monotonicity: steeper tail rate haircut cannot improve minTailDscr or reduce unpaid claim
        low_hc = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": fid, "tailRateHaircutPct": 10.0})
        high_hc = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": fid, "tailRateHaircutPct": 70.0})
        if low_hc["waterfallSummary"]["minTailDscr"] is not None and high_hc["waterfallSummary"]["minTailDscr"] is not None:
            if high_hc["waterfallSummary"]["minTailDscr"] > low_hc["waterfallSummary"]["minTailDscr"] + 1e-6:
                failures.append(f"[{fid} mono_haircut]: 70% haircut gave higher minTailDscr than 10% haircut")
        if high_hc["maturityRecovery"]["unpaidClaimM"] < low_hc["maturityRecovery"]["unpaidClaimM"] - 0.1:
            failures.append(f"[{fid} mono_claim]: 70% haircut gave lower unpaidClaim than 10% haircut")

        # Monotonicity: shorter silicon economic life cannot increase liquidation value
        life3 = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": fid, "siliconEconomicLifeYrs": 3.0})
        life6 = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": fid, "siliconEconomicLifeYrs": 6.0})
        if life3["contractExpirySnapshot"]["liquidationValAtExpiryM"] > life6["contractExpirySnapshot"]["liquidationValAtExpiryM"] + 1e-6:
            failures.append(f"[{fid} mono_life]: 3-yr silicon life yielded higher resale value than 6-yr life")

        # C1 / n8 Monotonicity: sweep 0-6Q energization delay at facility defaults (and verify A6 prepayment conservation)
        prev_loss = -1.0
        for dq in range(0, 7):
            rd = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": fid, "energizationDelayQuarters": dq})
            sz = rd["sizing"]
            prepay_gap = abs(sz["customerPrepaymentM"] - (sz["cumDeferredRevAmortM"] + sz["uncreditedPrepaymentLiabilityM"]))
            if prepay_gap > 0.05:
                failures.append(f"[{fid} a6_prepay_d{dq}]: customer prepayment conservation failed (gap={prepay_gap:.2f})")
            tot_loss = rd["maturityRecovery"]["spvLenderLossM"] + rd["maturityRecovery"]["totalHoldcoCallsM"]
            if prev_loss >= 0.0 and tot_loss < prev_loss - 0.15:
                failures.append(f"[{fid} mono_delay_d{dq}]: {dq}Q delay reduced total loss ({tot_loss:.2f}) vs {dq - 1}Q ({prev_loss:.2f})")
            prev_loss = tot_loss

    # Layer 2: C2 / n8 Break-Even Tail GPU Rate Feedback Verification across DDTL 5.5, DDTL 4.5, and IREN
    for label, cfg in (
        ("ddtl55_be", {"facilityId": "crwv_ddtl_55"}),
        ("ddtl45_be", {"facilityId": "crwv_ddtl_45"}),
        ("iren_term_be", {"facilityId": "iren_hw3", "anchorContractQuarters": 12, "irenTrancheTerminated": True}),
    ):
        r0 = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, cfg)
        be = r0["maturityRecovery"]["breakevenTailRate100x"]
        if be is None:
            failures.append(f"[{label}]: expected non-null breakevenTailRate100x")
        else:
            hc_be = 100.0 * (1.0 - be / r0["inputs"]["contractedRatePerGpuHr"])
            r_back = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {**cfg, "tailRateHaircutPct": hc_be})
            check_dscr = (
                r_back["contractExpirySnapshot"]["projectedTailDscrAtRenewal"]
                if cfg["facilityId"] == "crwv_ddtl_55"
                else r_back["waterfallSummary"]["minTailDscr"]
            )
            if check_dscr is None or abs(check_dscr - 1.0) > 0.02:
                failures.append(f"[{label}]: feeding BE rate ${be}/hr back gave DSCR={check_dscr} (expected 1.00x)")

    # Layer 3: C3 / A1 / A2 / A3 / n2 DDTL 5.5 Renewal Resizing (Pro-Rata + Inverse-Order), 70% Cap, & Step-Down Reserve
    r55 = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": "crwv_ddtl_55"})
    if r55["facility"]["filed"]["maxLtcFiledPct"] != 70.0 or r55["inputs"]["ltcPct"] != 70.0:
        failures.append("ddtl55_m1: DDTL 5.5 must record 70% draw cap and default to 70% LTC")
    if abs(r55["sizing"]["initialDsraM"] - 260.0) > 0.05:
        failures.append(f"ddtl55_m3: DDTL 5.5 filed liquidity reserve must start at $260.0M, got {r55['sizing']['initialDsraM']}")
    if abs(r55["contractExpirySnapshot"]["dsraAtExpiryM"] - 112.5) > 0.05:
        failures.append(f"ddtl55_a2: DDTL 5.5 reserve must step down to $112.5M at Q12 expiry, got {r55['contractExpirySnapshot']['dsraAtExpiryM']}")
    for row in r55["schedule"]:
        rem_q = 18 - row["quarter"] + 1
        exp_res = 0.0 if row["endDebtM"] <= 1e-6 else ((2.0 / 3.0) * row["opDebtServiceM"] if rem_q <= 4 else max(0.10 * row["endDebtM"], 112.5))
        if abs(row["dsraBalM"] - exp_res) > 0.05:
            failures.append(f"ddtl55_a2_q{row['quarter']}: reserve {row['dsraBalM']} != s.6.12(b) target {exp_res:.2f}")
            break
    if r55["contractExpirySnapshot"]["renewalPrepayRequiredM"] <= 0.0 or r55["contractExpirySnapshot"]["renewalPrepayInverseOrderM"] <= 0.0:
        failures.append("ddtl55_a1: base DDTL 5.5 must report both pro-rata and inverse-order renewal prepayment > 0")
    if r55["waterfallSummary"]["minTailDscr"] is None or r55["waterfallSummary"]["minTailDscr"] < 1.34:
        failures.append(f"ddtl55_c3: post-resize tail DSCR must be restored to >=1.35x, got {r55['waterfallSummary']['minTailDscr']}")
    if r55["waterfallSummary"]["stressStatus"] == "performing":
        failures.append("ddtl55_a1_label: base DDTL 5.5 with mandatory renewal prepay must not show green Performing")
    r55_bal = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {
        "facilityId": "crwv_ddtl_55", "amortProfile": "partial_balloon", "balloonPct": 60.0, "tailRateHaircutPct": 90.0
    })
    if r55_bal["waterfallSummary"]["minTailDscr"] is None or r55_bal["waterfallSummary"]["minTailDscr"] < 1.34:
        failures.append(f"ddtl55_n2_balloon: 60% balloon + 90% haircut gave minTailDscr={r55_bal['waterfallSummary']['minTailDscr']} (<1.35x)")

    # Layer 4: C4 Comparison active row MUST equal headline KPIs across presets
    for preset_cfg in (
        {"facilityId": "crwv_ddtl_55"},
        {"facilityId": "crwv_ddtl_45"},
        {"facilityId": "iren_hw3", "anchorContractQuarters": 12, "tailRateHaircutPct": 55.0, "irenTrancheTerminated": True},
        {"facilityId": "nbis_bridge"},
    ):
        res_p = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, preset_cfg)
        comp_p = mgpu.run_facility_comparison(deals_doc, bdc_doc, preset_cfg, active_result=res_p)
        active_row = next(r for r in comp_p if r["facilityId"] == preset_cfg["facilityId"])
        if active_row["stressLabel"] != res_p["waterfallSummary"]["stressLabel"]:
            failures.append(f"c4_comp_mismatch ({preset_cfg['facilityId']}): row='{active_row['stressLabel']}' vs headline='{res_p['waterfallSummary']['stressLabel']}'")

    # Layer 5: IREN 65% LTC covenant flag check
    iren_ok = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": "iren_hw3", "ltcPct": 65.0})
    iren_bad = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": "iren_hw3", "ltcPct": 75.0})
    if iren_ok["sizing"]["ltcCovenantBreach"]:
        failures.append("iren_ltc: 65.0% LTC falsely flagged as breach")
    if not iren_bad["sizing"]["ltcCovenantBreach"]:
        failures.append("iren_ltc: 75.0% LTC failed to flag 65% max LTC breach")

    # Layer 6: Nebius step-up rate schedule check (275 -> 300 -> 325 -> 350 bps over Q1..Q4)
    nbis = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": "nbis_bridge", "sofrPct": 4.25})
    expected_rates = [7.0, 7.25, 7.5, 7.75]
    actual_rates = [r["ratePct"] for r in nbis["schedule"]]
    if actual_rates != expected_rates:
        failures.append(f"nbis_stepup: expected rates {expected_rates}, got {actual_rates}")

    # Layer 7: BDC benchmark extraction sanity
    bdc_b = mgpu.extract_bdc_cliff_benchmark(bdc_doc)
    if bdc_b["ddtl55PositionCount"] < 5 or bdc_b["holdcoUnsecPx"] is None or bdc_b["observedCliffMedianPts"] is None:
        failures.append(f"bdc_benchmark: incomplete BDC cliff extraction {bdc_b}")

    # Layer 8: A4 / Stage 5 CSS class coverage check (shared exact-boundary primitive)
    ui_path = _gpu_resolve_code_file(repo_root, "js/gpu_spv_ui.js")
    css_path = _gpu_resolve_code_file(repo_root, "styles.css")
    failures.extend(check_ui_css_coverage(ui_path, css_path))

    # Layer 9: A5 Live Node click test for all 3 export buttons + Share button
    if ui_path.exists():
        ui_url = ui_path.resolve().as_uri()
        deals_p = str((data_dir / "credit_deals.json").resolve())
        bdc_p = str((data_dir / "bdc_private_credit.json").resolve())
        click_js = (
            "import fs from 'node:fs';\n"
            "const downloads = [];\n"
            "class FakeEl {\n"
            "  constructor(tag) { this.tagName = tag.toUpperCase(); this.className = ''; this.id = ''; this.type = ''; this.dataset = {}; "
            "    this.value = ''; this.checked = false; this.disabled = false; this.textContent = ''; this.children = []; "
            "    this.listeners = {}; this.attributes = {}; this.style = {}; this.download = ''; this.href = '';\n"
            "    this.classList = { add: (...c) => { this.className = (this.className + ' ' + c.join(' ')).trim(); }, "
            "      remove: () => {}, toggle: () => {}, contains: (c) => this.className.split(/\\s+/).includes(c) }; }\n"
            "  allText() { return [this.textContent, ...this.children.map((c) => (c && c.allText ? c.allText() : (c && c.textContent) || ''))].join(' ').trim(); }\n"
            "  getBoundingClientRect() { return { top: 40, left: 40, bottom: 72, right: 180, width: 140, height: 32 }; }\n"
            "  focus() {}\n"
            "  contains(n) { return n === this || this.children.some((c) => c && c.contains && c.contains(n)); }\n"
            "  querySelector() { return null; }\n"
            "  querySelectorAll() { return []; }\n"
            "  setAttribute(k, v) { this.attributes[k] = String(v); }\n"
            "  getAttribute(k) { return this.attributes[k] ?? null; }\n"
            "  appendChild(c) { if (c) this.children.push(c); return c; }\n"
            "  append(...cs) { for (const c of cs) if (c) this.children.push(c); }\n"
            "  removeChild(c) { this.children = this.children.filter((x) => x !== c); }\n"
            "  replaceChildren(...cs) { this.children = cs.filter(Boolean); }\n"
            "  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }\n"
            "  click() { if (this.tagName === 'A' && this.download) { downloads.push({ filename: this.download, url: this.href }); }\n"
            "    for (const fn of (this.listeners.click || [])) fn({ preventDefault(){}, stopPropagation(){}, currentTarget: this, target: this }); }\n"
            "  queryById(id) { if (this.id === id) return this; for (const c of this.children) { if (c && c.queryById) { const r = c.queryById(id); if (r) return r; } } return null; }\n"
            "}\n"
            "const blobs = new Map(); let seq = 0;\n"
            "globalThis.Blob = class FakeBlob { constructor(parts, opts) { this.text = parts.join(''); this.type = (opts && opts.type) || ''; } };\n"
            "globalThis.URL = { createObjectURL: (b) => { const u = 'blob:' + (++seq); blobs.set(u, b); return u; }, revokeObjectURL: () => {} };\n"
            "globalThis.document = { body: new FakeEl('body'), documentElement: new FakeEl('html'), readyState: 'complete',\n"
            "  createElement: (t) => new FakeEl(t), createElementNS: (_ns, t) => new FakeEl(t),\n"
            "  createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }), addEventListener: () => {},\n"
            "  querySelectorAll: () => [], querySelector: () => null };\n"
            "globalThis.window = { innerWidth: 1280, innerHeight: 800, scrollX: 0, scrollY: 0, location: { href: 'https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=gpu_spv' }, addEventListener: () => {} };\n"
            "globalThis.requestAnimationFrame = (cb) => cb();\n"
            f"const {{ renderGpuSpvModelView }} = await import({json.dumps(ui_url)});\n"
            f"const deals = JSON.parse(fs.readFileSync({json.dumps(deals_p)}, 'utf8'));\n"
            f"const bdc = JSON.parse(fs.readFileSync({json.dumps(bdc_p)}, 'utf8'));\n"
            "const root = renderGpuSpvModelView(deals, bdc, {});\n"
            "const shareBtn = root.queryById('gpu-spv-share-btn');\n"
            "const wfBtn = root.queryById('gpu-spv-export-waterfall-btn');\n"
            "const cpBtn = root.queryById('gpu-spv-export-comp-btn');\n"
            "const jsBtn = root.queryById('gpu-spv-export-json-btn');\n"
            "if (!shareBtn || !wfBtn || !cpBtn || !jsBtn) throw new Error('Missing export or share buttons');\n"
            "shareBtn.click(); wfBtn.click(); cpBtn.click(); jsBtn.click();\n"
            "const out = { shareLabel: shareBtn.allText(), downloads: downloads.map((d) => ({ filename: d.filename, type: blobs.get(d.url).type, head: blobs.get(d.url).text.slice(0, 80), text: blobs.get(d.url).text })) };\n"
            "process.stdout.write(JSON.stringify(out));\n"
        )
        proc = subprocess.run(["node", "--input-type=module", "-e", click_js], capture_output=True, text=True, timeout=30)
        if proc.returncode != 0:
            failures.append(f"a5_export_click_error: {proc.stderr.strip()[:250]}")
        else:
            click_res = json.loads(proc.stdout)
            if "Copy scenario link" not in str(click_res.get("shareLabel", "")):
                failures.append(f"a5_share_label: expected 'Copy scenario link', got {click_res.get('shareLabel')!r}")
            dls = click_res.get("downloads") or []
            if len(dls) != 3:
                failures.append(f"a5_downloads_count: expected 3 downloads, got {len(dls)}")
            else:
                if dls[0]["filename"] != "gpu-spv-waterfall-crwv_ddtl_55.csv" or not dls[0]["head"].startswith("\ufeffquarter,year,phase"):
                    failures.append(f"a5_wf_csv_bad: {dls[0]['filename']} / {dls[0]['head']!r}")
                if dls[1]["filename"] != "gpu-spv-4facility-comparison.csv" or not dls[1]["head"].startswith("\ufefffacilityId,shortLabel"):
                    failures.append(f"a5_comp_csv_bad: {dls[1]['filename']} / {dls[1]['head']!r}")
                if dls[2]["filename"] != "gpu-spv-model-crwv_ddtl_55.json" or dls[2]["type"] != "application/json":
                    failures.append(f"a5_json_bad: {dls[2]['filename']} / {dls[2]['type']!r}")
                else:
                    parsed_j = json.loads(dls[2]["text"])
                    if parsed_j.get("result", {}).get("modelVersion") != "1.4":
                        failures.append("a5_json_payload: missing modelVersion 1.4")

    return {
        "passed": len(failures) == 0,
        "failureCount": len(failures),
        "failures": failures,
        "facilitiesChecked": list(mgpu.FACILITY_ORDER),
    }


def _gpu_generate_fuzz_cases(_repo_root: Path, n_cases: int, seed: int) -> list[dict[str, Any]]:
    mgpu = _lazy_import("model_gpu_spv")
    rng = random.Random(seed)
    profiles = ("level_debt_service", "straight_line", "partial_balloon")
    cases: list[dict[str, Any]] = []
    # Deterministic edge seeds first (zero sponsor equity, negative CFADS + DSRA, delay unpaid interest/principal arrears,
    # straight-line arrears, 100% bullet, 0% SOFR, fractional silicon life, early termination, malformed m12 inputs)
    edge_cases = [
        {"facilityId": "crwv_ddtl_55", "ltcPct": 80.0, "prepaymentPctCapex": 25.0, "dsraQuarters": 0, "useFiledLiquidityReserve": False},
        {"facilityId": "crwv_ddtl_55", "ltcPct": 65.0, "prepaymentPctCapex": 20.0, "contractedRatePerGpuHr": 0.80, "anchorUtilPct": 50.0, "ebitdaMarginPct": 40.0, "amortQuarters": 18, "anchorContractQuarters": 4, "dsraQuarters": 4, "useFiledLiquidityReserve": False},
        {"facilityId": "crwv_ddtl_55", "energizationDelayQuarters": 2, "tailRateHaircutPct": 60.0, "siliconEconomicLifeYrs": 3.0, "secondaryMarketHaircutPct": 45.0},
        {"facilityId": "crwv_ddtl_45", "amortProfile": "straight_line", "energizationDelayQuarters": 2, "enableCashSweep": True},
        {"facilityId": "crwv_ddtl_45", "amortProfile": "partial_balloon", "balloonPct": 50.0, "siliconEconomicLifeYrs": 3.5},
        {"facilityId": "iren_hw3", "anchorContractQuarters": 10, "ltcPct": 70.0, "sofrPct": 0.0, "irenTrancheTerminated": True},
        {"facilityId": "nbis_bridge", "sofrPct": 6.5, "energizationDelayQuarters": 2},
        {"facilityId": "constructor", "sofrPct": "0x10", "ltcPct": "1_000", "enableCashSweep": "false", "dsraQuarters": [2]},
    ]
    cases.extend(edge_cases[:n_cases])
    while len(cases) < n_cases:
        fid = rng.choice(mgpu.FACILITY_ORDER)
        prof = rng.choice(profiles)
        amort_q = rng.randint(4, 28)
        anchor_q = rng.randint(2, amort_q)
        delay_q = rng.randint(0, min(4, amort_q - 1))
        cases.append({
            "facilityId": fid,
            "sofrPct": rng.choice([0.0, 2.5, 3.75, 4.25, 5.5, 7.25]),
            "ltcPct": rng.choice([45.0, 60.0, 65.0, 75.0, 80.0, 85.0]),
            "amortProfile": prof,
            "balloonPct": rng.choice([0.0, 25.0, 40.0, 60.0, 100.0]) if prof == "partial_balloon" else 0.0,
            "amortQuarters": amort_q,
            "anchorContractQuarters": anchor_q,
            "energizationDelayQuarters": delay_q,
            "prepaymentPctCapex": rng.choice([0.0, 5.0, 10.0, 20.0, 30.0]),
            "contractedRatePerGpuHr": rng.choice([0.75, 1.50, 2.35, 2.85, 3.05, 3.60, 4.25]),
            "tailRateHaircutPct": rng.choice([0.0, 20.0, 45.0, 60.0, 80.0]),
            "anchorUtilPct": rng.choice([50.0, 75.0, 90.0, 95.0]),
            "tailUtilPct": rng.choice([40.0, 60.0, 75.0, 90.0]),
            "ebitdaMarginPct": rng.choice([35.0, 55.0, 68.0, 75.0]),
            "allInCostPerGpuUsd": rng.choice([35000.0, 45000.0, 50000.0, 65000.0]),
            "dsraQuarters": rng.choice([0, 1, 2, 3, 4]),
            "siliconEconomicLifeYrs": rng.choice([2.5, 3.0, 3.5, 4.0, 4.5, 5.0, 6.0]),
            "secondaryMarketHaircutPct": rng.choice([0.0, 20.0, 35.0, 50.0, 70.0]),
            "enableCashSweep": rng.choice([True, False]),
        })
    return cases


def _gpu_evaluate_python_batch(repo_root: Path, cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    mgpu = _lazy_import("model_gpu_spv")
    deals_doc, bdc_doc, _stress = mgpu.load_datasets(_gpu_resolve_data_dir(repo_root))
    return [mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, c) for c in cases]


def _gpu_evaluate_js_batch(repo_root: Path, cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    js_path = _gpu_resolve_code_file(repo_root, "js/gpu_spv_model.js").resolve().as_posix()
    data_dir = _gpu_resolve_data_dir(repo_root)
    deals_path = (data_dir / "credit_deals.json").resolve().as_posix()
    bdc_path = (data_dir / "bdc_private_credit.json").resolve().as_posix()
    node_script = (
        f"import fs from 'node:fs';\n"
        f"import {{ pathToFileURL }} from 'node:url';\n"
        f"const mod = await import(pathToFileURL({json.dumps(js_path)}).href);\n"
        f"const deals = JSON.parse(fs.readFileSync({json.dumps(deals_path)}, 'utf8'));\n"
        f"const bdc = JSON.parse(fs.readFileSync({json.dumps(bdc_path)}, 'utf8'));\n"
        f"const cases = JSON.parse(fs.readFileSync(0, 'utf8'));\n"
        f"const out = cases.map((c) => mod.computeGpuSpvModel(deals, bdc, c));\n"
        f"process.stdout.write(JSON.stringify(out));\n"
    )
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_script],
        input=json.dumps(cases),
        text=True,
        capture_output=True,
        check=True,
        cwd=str(repo_root),
    )
    return json.loads(proc.stdout)


def _gpu_build_stage4_outputs(repo_root: Path, out_models_dir: Path) -> list[str]:
    mgpu = _lazy_import("model_gpu_spv")
    deals_doc, bdc_doc, _stress = mgpu.load_datasets(_gpu_resolve_data_dir(repo_root))
    written: list[str] = []
    base_ddtl55 = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": "crwv_ddtl_55"})
    shock_ddtl55 = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {
        "facilityId": "crwv_ddtl_55",
        "energizationDelayQuarters": 2,
        "tailRateHaircutPct": 60.0,
        "siliconEconomicLifeYrs": 3.0,
        "secondaryMarketHaircutPct": 45.0,
    })
    base_ddtl45 = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": "crwv_ddtl_45"})
    iren_term = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {
        "facilityId": "iren_hw3",
        "anchorContractQuarters": 12,
        "tailRateHaircutPct": 55.0,
        "siliconEconomicLifeYrs": 3.5,
        "irenTrancheTerminated": True,
    })
    nbis_base = mgpu.compute_gpu_spv_model(deals_doc, bdc_doc, {"facilityId": "nbis_bridge"})
    comp = mgpu.run_facility_comparison(deals_doc, bdc_doc, {"facilityId": "crwv_ddtl_55"}, active_result=base_ddtl55)

    files = [
        ("crwv_ddtl55_base.json", json.dumps(base_ddtl55, indent=2) + "\n"),
        ("crwv_ddtl55_delay_shock.json", json.dumps(shock_ddtl55, indent=2) + "\n"),
        ("crwv_ddtl45_nonrecourse.json", json.dumps(base_ddtl45, indent=2) + "\n"),
        ("iren_hw3_termination_stress.json", json.dumps(iren_term, indent=2) + "\n"),
        ("nbis_bridge_refi_wall.json", json.dumps(nbis_base, indent=2) + "\n"),
        ("crwv_ddtl55_waterfall.csv", mgpu.schedule_to_csv(base_ddtl55)),
        ("all_4_facilities_comparison.csv", mgpu.comparison_to_csv(comp)),
        ("gpu_spv_summary_memo.md", mgpu.format_markdown_memo(base_ddtl55, comp)),
    ]
    for fname, content in files:
        (out_models_dir / fname).write_text(content, encoding="utf-8")
        written.append(fname)
    return written


def _gpu_build_blind_template(_repo_root: Path) -> dict[str, Any]:
    mgpu = _lazy_import("model_gpu_spv")
    return {
        "instructions": "Pass A Blind Extraction Template — populate strictly from 05_all_sec_filings_combined.txt BEFORE reading model code or outputs. Leave unstated or redacted ([*]) fields null.",
        "facilities": [
            {
                "facilityId": fid,
                "issuer": mgpu.FACILITY_PROFILES[fid]["issuer"],
                "principalM": None,
                "pricingFormula": None,
                "undrawnFeePct": None,
                "maturityDate": None,
                "minDscrCovenant": None,
                "cashTrapPcvrRatio": None,
                "pcvrNumeratorDisclosedOrRedacted": None,
                "minimumDdtlAmountM": None,
                "maxLtcPct": None,
                "parentGuaranteeScope": None,
                "amortizationScheduleDisclosed": None,
                "sourceFilingUsed": None,
            }
            for fid in mgpu.FACILITY_ORDER
        ],
    }


def _gpu_build_regulatory_metadata(_repo_root: Path) -> str:
    mgpu = _lazy_import("model_gpu_spv")
    return (
        "\n"
        + "=" * 92
        + "\nGPU SPV MODEL — PRIMARY SEC FILING LINKS & COVERAGE METADATA\n"
        + "=" * 92
        + "\n"
        + "\n".join(
            f"- {fid} | {mgpu.FACILITY_PROFILES[fid]['issuer']} | {mgpu.FACILITY_PROFILES[fid]['filed']['sourceUrl']}"
            for fid in mgpu.FACILITY_ORDER
        )
        + "\n"
    )


# ---------------------------------------------------------------------------
# Model #3: Life Insurer Statutory RBC, NAIC Migration & Extension-Wall Adapter
# ---------------------------------------------------------------------------

INSURER_RBC_REDTEAM_INSTRUCTIONS = """# Stage 4 Independent Red-Team & Dual-Extraction Audit Instructions — Life Insurer Statutory RBC, NAIC Migration & Extension-Wall Model

You are acting as an **independent, adversarial statutory insurance actuary, credit analyst, and financial-model auditor**.
Your goal is to find EVERY statutory-accounting bug, NAIC factor discrepancy, mathematical error, Python/JS divergence, undisclosed assumption, or UI/export defect in the Life Insurer RBC & Extension-Wall model.

## Files Included in This Bundle
1. `04_blind_extraction_template.json`: Completely blank schema for Pass A blind verification of NAIC Life RBC C-1 bond factors (LR002 / LR030), SSAP No. 26 / SSAP No. 43 carrying rules, and Schedule D insurer balance-sheet scope.
2. `06_regulatory_primary_extracts.txt`: Primary NAIC Annual Statement PDF source URLs and regulatory schedule references (LR002, LR030, SSAP No. 26 / SSAP No. 43, adopted 2021+ Life Bond Size Factor tiers).
3. `07_input_datasets/`: Full 127-CUSIP Schedule D Part 1 dataset (`insurer_schedule_d.json`, incl. MetLife Q3 2026 Part 3 migration watch) and audited NAIC factor/balance-sheet reference file (`naic_rbc_reference.json`).
4. `01_model_code/`: Full source code (`model_insurer_rbc.py`, `insurer_rbc_model.js`, `insurer_rbc_ui.js`, `charts.js`, `csv.js`, `share.js`, `lightbox.js`, `styles.css`, and standalone runnable `model_audit_harness.py`).
5. `02_model_outputs/`: Deterministic scenario JSONs (including post-ARD level-amortization sensitivity), CUSIP & 3-insurer CSVs, and Markdown memo (LF line endings).
6. `03_verification_audit_report.json`: Automated Stage 2/3 domain invariants, reference ground-truth pin checks, randomized Python<->JS fuzz parity, CSS class coverage, and live export/share click test log.

## Mandatory 3-Pass Audit Protocol

### Pass A — Blind Regulatory & Factor Verification (BEFORE Reading Code or Outputs!)
Before opening `01_model_code/`, `02_model_outputs/`, or `07_input_datasets/`, populate `04_blind_extraction_template.json` independently from authoritative NAIC Life RBC instructions (LR002 20-designation bond base factors, LR030 tax factors for NAIC 1–5 vs. NAIC 6, SSAP No. 26 / SSAP No. 43 valuation rules, ACL/CAL definitions, and YE 2025 Annual Statement pp. 2–3 balance-sheet figures for each insurer). Lock your Pass A extraction before proceeding.

### Pass B — Independent Calculation, Statutory Accounting & Edge-Case Audit
Inspect `01_model_code/`, `02_model_outputs/`, and `07_input_datasets/` and check:
1. **NAIC Factor, Tax & Balance-Sheet Accuracy:** Compare every pre-tax LR002 base factor, LR030 tax-effect multiplier (incl. Bond Size Factor tax treatment on NAIC 6), and every insurer's YE 2025 balance-sheet denominator against your locked Pass A table. Verify NAIC 6 lower-of-BACV-or-FV carry write-down mechanics under SSAP No. 26 / SSAP No. 43.
2. **Undisclosed Denominator Discipline:** Verify that when any insurer lacks disclosed statutory surplus/AVR (tested via synthetic null scope), ratios emit strict `null` (never zero) and combined ratios match numerator and denominator strictly to disclosed insurers.
3. **Extension-Wall, Post-ARD Amortization & Yield-to-Worst Math:** Rebuild semi-annual implied yield, Modified Duration, and Yield-to-Worst repricing from scratch for both bullet-to-legal-final upper bound and level post-ARD amortization modes across 2045–2055 DC ABS, Beignet (2049 sinking fund), and short-dated single-site loans. Verify zero fake "extension gains" on above-par bonds when spread widening is zero.
4. **Python <-> JS Parity & Standalone Harness:** Run both `python 01_model_code/model_audit_harness.py --model insurer_rbc` and `python 01_model_code/model_insurer_rbc.py` directly from inside the unzipped bundle and verify all deterministic outputs regenerate byte-for-byte with LF endings.
5. **UI Hygiene, Styling & Exports:** Verify zero `innerHTML`, 100% CSS class coverage in `styles.css`, inactive-lever feedback (e.g., Q3 MetLife migrations on non-MetLife scopes), and live CSV/JSON/Share exports.

### Pass C — Structured Verdict
Deliver an explicit **PASS** or **REVISE** verdict with findings categorized into **CRITICAL**, **MAJOR**, and **MINOR**, with exact file/line references and reproduction inputs.
"""


def _rbc_resolve_data_dir(repo_root: Path) -> Path:
    """Resolve insurer_schedule_d.json directory in repo root OR standalone Stage 4 bundle."""
    for cand in (repo_root / "data", repo_root / "07_input_datasets", repo_root / "04_datasets"):
        if (cand / "insurer_schedule_d.json").exists():
            return cand
    return repo_root / "data"


def _rbc_run_domain_layers(repo_root: Path) -> dict[str, Any]:
    mrbc = _lazy_import("model_insurer_rbc")
    data_dir = _rbc_resolve_data_dir(repo_root)
    doc = mrbc.load_schedule_d(data_dir)
    failures: list[str] = []

    # Layer 0 (M4): Pin Python factors, JS factors, and Schedule D balance sheets against naic_rbc_reference.json
    ref_path = data_dir / "naic_rbc_reference.json"
    if not ref_path.exists():
        failures.append(f"ref_pin_missing: {ref_path} not found")
    else:
        ref = json.loads(ref_path.read_text(encoding="utf-8"))
        ref_factors = ref["naicBondPreTaxFactorsPct"]
        ref_tax = ref["lr030TaxFactors"]
        py_by_sub = {r["subtier"]: r for r in mrbc.NAIC_FACTOR_SCHEDULE}
        for sub, exp_pct in ref_factors.items():
            got = py_by_sub.get(sub)
            if not got or abs(got["preTaxPct"] - float(exp_pct)) > 1e-9:
                failures.append(f"ref_pin_py_factor ({sub}): got {got}, expected {exp_pct}")
            exp_tx = float(ref_tax["naic6TaxFactor"]) if sub == "6" else float(ref_tax["naic1Through5TaxFactor"])
            if got and abs(got["taxFactor"] - exp_tx) > 1e-9:
                failures.append(f"ref_pin_py_tax ({sub}): got {got['taxFactor']}, expected {exp_tx}")
        if abs(mrbc.SIZE_FACTOR_TAX_FACTOR - float(ref_tax["sizeFactorTaxFactor"])) > 1e-9:
            failures.append(f"ref_pin_py_size_tax: got {mrbc.SIZE_FACTOR_TAX_FACTOR}")

        # Verify JS module factors match reference too
        js_path = _gpu_resolve_code_file(repo_root, "js/insurer_rbc_model.js").resolve().as_posix()
        js_chk = subprocess.run(
            [
                "node",
                "--input-type=module",
                "-e",
                f"import {{ pathToFileURL }} from 'node:url'; const m = await import(pathToFileURL({json.dumps(js_path)}).href); process.stdout.write(JSON.stringify(m.NAIC_FACTOR_SCHEDULE));",
            ],
            capture_output=True,
            text=True,
            timeout=20,
        )
        if js_chk.returncode != 0:
            failures.append(f"ref_pin_js_import_error: {js_chk.stderr.strip()[:200]}")
        else:
            js_by_sub = {r["subtier"]: r for r in json.loads(js_chk.stdout)}
            for sub, exp_pct in ref_factors.items():
                got = js_by_sub.get(sub)
                if not got or abs(got["preTaxPct"] - float(exp_pct)) > 1e-9:
                    failures.append(f"ref_pin_js_factor ({sub}): got {got}, expected {exp_pct}")

        # Verify Schedule D insurer balance-sheet denominators match filed Annual Statement pp. 2-3 reference
        ins_by_id = {ins["id"]: ins for ins in (doc.get("insurers") or [])}
        for ins_id, exp_bs in (ref.get("insurerBalanceSheetsYE2025") or {}).items():
            got_ins = ins_by_id.get(ins_id)
            if not got_ins:
                failures.append(f"ref_pin_insurer_missing: {ins_id}")
                continue
            for fld in ("surplusM", "surplusPlusAvrM", "totalBondsM"):
                gv = got_ins.get(fld)
                ev = float(exp_bs[fld])
                if gv is None or abs(float(gv) - ev) > 0.01:
                    failures.append(f"ref_pin_bs ({ins_id}.{fld}): got {gv!r}, expected {ev}")

    # Layer 1: Zero-shock exact identity across all 4 insurer scopes
    zero_inp = {
        "migrationNotches": 0,
        "plrExtraNotches": 0,
        "spreadWideningBps": 0.0,
        "extensionSharePct": 0.0,
        "applyObservedQ3Migrations": False,
        "reinsuranceCessionPct": 0.0,
    }
    for scope in mrbc.INSURER_SCOPES:
        res = mrbc.compute_insurer_rbc_model(doc, {**zero_inp, "insurerScope": scope})
        if abs(res["statutoryCapital"]["deltaC1M"]) > 1e-6:
            failures.append(f"zero_shock_delta_c1 ({scope}): got {res['statutoryCapital']['deltaC1M']}")
        if abs(res["economicMtm"]["totalMtmLossM"]) > 1e-6:
            failures.append(f"zero_shock_mtm ({scope}): got {res['economicMtm']['totalMtmLossM']}")
        if abs(res["statutoryCapital"]["naic6CarryWritedownM"]) > 1e-6:
            failures.append(f"zero_shock_naic6_wd ({scope}): got {res['statutoryCapital']['naic6CarryWritedownM']}")
        if res["verdict"]["status"] != "baseline_filed":
            failures.append(f"zero_shock_status ({scope}): expected baseline_filed, got {res['verdict']['status']}")

    # Layer 2 (M1): All 3 insurers use filed YE 2025 Vol. 1 balance sheets + synthetic strict-null insurer guard
    pica = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "prudential_pica", "migrationNotches": 2, "spreadWideningBps": 150.0})
    if pica["balanceSheetContext"]["surplusM"] is None or abs(pica["balanceSheetContext"]["surplusM"] - 15909.28) > 0.02:
        failures.append(f"pica_vol1_surplus_mismatch: got {pica['balanceSheetContext']['surplusM']!r}")
    pica_sev = mrbc.compute_insurer_rbc_model(doc, {**mrbc.SCENARIO_PRESETS["severe_ai_bust"]["inputs"], "insurerScope": "prudential_pica"})
    if pica_sev["verdict"]["status"] != "elevated_rbc_extension_stress":
        failures.append(f"pica_severe_status_mismatch: expected elevated_rbc_extension_stress, got {pica_sev['verdict']['status']}")

    # Synthetic null-surplus insurer test (verifies strict-null & matched numerator/denominator code path)
    synth_doc = copy.deepcopy(doc)
    for ins in synth_doc["insurers"]:
        if ins["id"] == "prudential_pica":
            ins["surplusM"] = None
            ins["surplusPlusAvrM"] = None
            ins["totalBondsM"] = None
    synth_pica = mrbc.compute_insurer_rbc_model(synth_doc, {"insurerScope": "prudential_pica", "migrationNotches": 2, "spreadWideningBps": 150.0})
    for k in ("surplusM", "avrM", "surplusPlusAvrM", "totalBondsM", "bookPctOfSurplus", "deltaC1PctOfSurplus", "tacDrainPctOfSurplus", "tacDrainPctOfAvr", "mtmLossPctOfSurplus"):
        if synth_pica["balanceSheetContext"].get(k) is not None:
            failures.append(f"synth_strict_null: {k} expected None, got {synth_pica['balanceSheetContext'].get(k)!r}")
    synth_all = mrbc.compute_insurer_rbc_model(synth_doc, {"insurerScope": "all_sample", "migrationNotches": 2, "spreadWideningBps": 150.0, "applyObservedQ3Migrations": True})
    agl_res = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "corebridge_agl", "migrationNotches": 2, "spreadWideningBps": 150.0, "applyObservedQ3Migrations": True})
    mlic_res = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "metlife_mlic", "migrationNotches": 2, "spreadWideningBps": 150.0, "applyObservedQ3Migrations": True})
    expected_2ins_tac_pct = mrbc.round_half_away(
        ((agl_res["statutoryCapital"]["netTacDrainAtTargetM"] + mlic_res["statutoryCapital"]["netTacDrainAtTargetM"])
         / (agl_res["balanceSheetContext"]["surplusM"] + mlic_res["balanceSheetContext"]["surplusM"])) * 100.0,
        2,
    )
    if abs((synth_all["balanceSheetContext"]["tacDrainPctOfSurplus"] or 0.0) - expected_2ins_tac_pct) > 0.02:
        failures.append(f"synth_all_matched_denom: got {synth_all['balanceSheetContext']['tacDrainPctOfSurplus']}%, expected ~{expected_2ins_tac_pct}%")

    # R4: Verify JS engine also enforces strict null + matched numerator/denominator on synthetic null insurer
    js_path_null = _gpu_resolve_code_file(repo_root, "js/insurer_rbc_model.js").resolve().as_posix()
    js_null_proc = subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            (
                "import fs from 'node:fs';\n"
                "import { pathToFileURL } from 'node:url';\n"
                f"const mod = await import(pathToFileURL({json.dumps(js_path_null)}).href);\n"
                "const sdoc = JSON.parse(fs.readFileSync(0, 'utf8'));\n"
                "const picaRes = mod.computeInsurerRbcModel(sdoc, { insurerScope: 'prudential_pica', migrationNotches: 2, spreadWideningBps: 150 });\n"
                "const allRes = mod.computeInsurerRbcModel(sdoc, { insurerScope: 'all_sample', migrationNotches: 2, spreadWideningBps: 150, applyObservedQ3Migrations: true });\n"
                "process.stdout.write(JSON.stringify({ pica: picaRes.balanceSheetContext, all: allRes.balanceSheetContext }));\n"
            ),
        ],
        input=json.dumps(synth_doc),
        capture_output=True,
        text=True,
        timeout=20,
    )
    if js_null_proc.returncode != 0:
        failures.append(f"r4_js_synth_null_error: {js_null_proc.stderr.strip()[:200]}")
    else:
        js_null_out = json.loads(js_null_proc.stdout)
        if js_null_out["pica"] != synth_pica["balanceSheetContext"]:
            failures.append(f"r4_js_synth_null_pica_mismatch: {js_null_out['pica']}")
        if js_null_out["all"] != synth_all["balanceSheetContext"]:
            failures.append(f"r4_js_synth_null_all_mismatch: {js_null_out['all']}")

    all_res = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "all_sample", "migrationNotches": 2, "spreadWideningBps": 150.0, "applyObservedQ3Migrations": True})
    expected_3ins_tac_pct = mrbc.round_half_away(
        (all_res["statutoryCapital"]["netTacDrainAtTargetM"] / all_res["balanceSheetContext"]["surplusM"]) * 100.0,
        2,
    )
    if abs((all_res["balanceSheetContext"]["tacDrainPctOfSurplus"] or 0.0) - expected_3ins_tac_pct) > 0.02:
        failures.append(f"all_3ins_denom_mismatch: got {all_res['balanceSheetContext']['tacDrainPctOfSurplus']}%, expected ~{expected_3ins_tac_pct}%")

    # Layer 3: Conservation across buckets, NAIC tiers, and MTM decomposition
    b_bacv = sum(b["bacvM"] for b in all_res["bucketBreakdown"])
    b_c1 = sum(b["stressedC1M"] for b in all_res["bucketBreakdown"])
    b_mtm = sum(b["totalMtmLossM"] for b in all_res["bucketBreakdown"])
    t_before = sum(t["beforeBacvM"] for t in all_res["tierMigration"])
    t_after = sum(t["afterBacvM"] for t in all_res["tierMigration"])
    if abs(b_bacv - all_res["portfolio"]["bacvM"]) > 0.05:
        failures.append(f"bucket_bacv_conservation: {b_bacv} vs {all_res['portfolio']['bacvM']}")
    if abs(b_c1 - all_res["statutoryCapital"]["stressedC1M"]) > 0.05:
        failures.append(f"bucket_c1_conservation: {b_c1} vs {all_res['statutoryCapital']['stressedC1M']}")
    if abs(b_mtm - all_res["economicMtm"]["totalMtmLossM"]) > 0.05:
        failures.append(f"bucket_mtm_conservation: {b_mtm} vs {all_res['economicMtm']['totalMtmLossM']}")
    if abs(t_before - all_res["portfolio"]["bacvM"]) > 0.05 or abs(t_after - all_res["portfolio"]["bacvM"]) > 0.05:
        failures.append(f"tier_bacv_conservation: before={t_before}, after={t_after}, port={all_res['portfolio']['bacvM']}")
    mtm_sum = all_res["economicMtm"]["baseSpreadMtmLossM"] + all_res["economicMtm"]["extensionPenaltyMtmM"]
    if abs(mtm_sum - all_res["economicMtm"]["totalMtmLossM"]) > 0.02:
        failures.append(f"mtm_decomp_conservation: {mtm_sum} vs {all_res['economicMtm']['totalMtmLossM']}")

    # Layer 4: Monotonicity in spread, extension, and post-ARD amortization (M3) + YTW no fake extension gain + NAIC 6 carry write-down + strict subtier parser (m7)
    prev_mtm = -1.0
    for sp in (0.0, 100.0, 200.0, 400.0, 600.0):
        r = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "all_sample", "migrationNotches": 2, "spreadWideningBps": sp, "extensionSharePct": 100.0})
        if r["economicMtm"]["totalMtmLossM"] < prev_mtm - 1e-6:
            failures.append(f"spread_monotonicity_fail at {sp} bps: {r['economicMtm']['totalMtmLossM']} < {prev_mtm}")
        prev_mtm = r["economicMtm"]["totalMtmLossM"]

    for sp_test in (0.0, 150.0):
        prev_ext_mtm = -1.0
        for ext_p in (0.0, 25.0, 50.0, 75.0, 100.0):
            r = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "all_sample", "migrationNotches": 0, "spreadWideningBps": sp_test, "extensionSharePct": ext_p, "applyObservedQ3Migrations": False})
            if r["economicMtm"]["extensionPenaltyMtmM"] < -1e-6:
                failures.append(f"ytw_fake_extension_gain at sp={sp_test}, ext={ext_p}: {r['economicMtm']['extensionPenaltyMtmM']}")
            if r["economicMtm"]["totalMtmLossM"] < prev_ext_mtm - 1e-6:
                failures.append(f"ext_monotonicity_fail at sp={sp_test}, ext={ext_p}: {r['economicMtm']['totalMtmLossM']} < {prev_ext_mtm}")
            prev_ext_mtm = r["economicMtm"]["totalMtmLossM"]

    # M3: Post-ARD amortization monotonicity (10yr <= 15yr <= 20yr <= 30yr <= bullet_upper_bound)
    prev_amort_ext = -1.0
    for mode in ("amort_10yr", "amort_15yr", "amort_20yr", "amort_30yr", "bullet_upper_bound"):
        rm = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "all_sample", "migrationNotches": 2, "spreadWideningBps": 150.0, "extensionSharePct": 100.0, "postArdAmortMode": mode})
        if rm["economicMtm"]["extensionPenaltyMtmM"] < prev_amort_ext - 1e-6:
            failures.append(f"m3_post_ard_amort_monotonicity ({mode}): {rm['economicMtm']['extensionPenaltyMtmM']} < {prev_amort_ext}")
        prev_amort_ext = rm["economicMtm"]["extensionPenaltyMtmM"]

    # m7 + R3: Unrecognized NAIC subtier must raise ValueError; valid '6. *' filing format must normalize to '6'
    for bad_sub in ("5*GI", "5GI", "1", "", None):
        try:
            mrbc.normalize_subtier(bad_sub)
            failures.append(f"m7_subtier_silent_default: expected ValueError for {bad_sub!r}")
        except ValueError:
            pass
    for valid_6 in ("6", "6*", "6.", "6.*", "6. *"):
        if mrbc.normalize_subtier(valid_6) != "6":
            failures.append(f"r3_naic6_format_rejected: {valid_6!r}")

    # R2: Low-coupon flag marks exactly the 2 USD PLR lots (excluding EUR/FX Equinix notes)
    if all_res["portfolio"]["anomalousCouponCount"] != 2:
        failures.append(f"r2_anomalous_coupon_count: expected 2, got {all_res['portfolio']['anomalousCouponCount']}")

    # NAIC 6 carry write-down + m3 BSF tax treatment (base taxed at 0.2100, BSF increment taxed at 0.1680)
    naic6_case = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "metlife_mlic", "migrationNotches": 5, "spreadWideningBps": 400.0, "bsfMultiplier": 1.30})
    if naic6_case["portfolio"]["naic6AfterBacvM"] <= 0 or naic6_case["statutoryCapital"]["naic6CarryWritedownM"] <= 0:
        failures.append(
            f"naic6_ssap_writedown_missing: naic6Bacv={naic6_case['portfolio']['naic6AfterBacvM']}, wd={naic6_case['statutoryCapital']['naic6CarryWritedownM']}"
        )
    naic6_row = next(r for r in naic6_case["positions"] if r["stressedSubtier"] == "6")
    exp_naic6_post = naic6_row["stressedCarriedBacvM"] * (0.30 * 0.79 + 0.30 * 0.30 * 0.832)
    if abs(naic6_row["stressedC1PostM"] - exp_naic6_post) > 0.002:
        failures.append(f"m3_naic6_bsf_tax: got {naic6_row['stressedC1PostM']}, expected {exp_naic6_post:.4f}")

    # Layer 5: Observed Q3 2026 MetLife Part 3 migrations isolation
    mlic_q3 = mrbc.compute_insurer_rbc_model(doc, {**zero_inp, "insurerScope": "metlife_mlic", "applyObservedQ3Migrations": True})
    agl_q3 = mrbc.compute_insurer_rbc_model(doc, {**zero_inp, "insurerScope": "corebridge_agl", "applyObservedQ3Migrations": True})
    if mlic_q3["q3MigrationsAppliedCount"] != 2:
        failures.append(f"q3_mlic_count: expected 2, got {mlic_q3['q3MigrationsAppliedCount']}")
    if agl_q3["q3MigrationsAppliedCount"] != 0:
        failures.append(f"q3_agl_isolation: expected 0, got {agl_q3['q3MigrationsAppliedCount']}")

    # Layer 6: Active row and preset consistency across all 4 presets
    for pid, pdef in mrbc.SCENARIO_PRESETS.items():
        pr = mrbc.compute_insurer_rbc_model(doc, pdef["inputs"])
        if pr["inputs"]["insurerScope"] != "all_sample":
            act_row = next(r for r in pr["insurerComparison"] if r["insurerId"] == pr["inputs"]["insurerScope"])
            if act_row["status"] != pr["verdict"]["status"] or abs(act_row["netTacDrainAtTargetM"] - pr["statutoryCapital"]["netTacDrainAtTargetM"]) > 1e-6:
                failures.append(f"preset_active_row_mismatch ({pid}): row={act_row['status']}/{act_row['netTacDrainAtTargetM']} vs head={pr['verdict']['status']}/{pr['statutoryCapital']['netTacDrainAtTargetM']}")

    # Layer 7: Official LR030 tax factor (0.832 on NAIC 1-5), BSF scaling, and taxBasis status invariance (M3) + PICA default non-inversion (M2)
    pre_0 = mrbc.compute_insurer_rbc_model(doc, {**zero_inp, "insurerScope": "corebridge_agl", "taxBasis": "pre_tax", "bsfMultiplier": 1.0})
    post_0 = mrbc.compute_insurer_rbc_model(doc, {**zero_inp, "insurerScope": "corebridge_agl", "taxBasis": "after_tax", "bsfMultiplier": 1.0})
    bsf_0 = mrbc.compute_insurer_rbc_model(doc, {**zero_inp, "insurerScope": "corebridge_agl", "taxBasis": "pre_tax", "bsfMultiplier": 0.88})
    if abs(post_0["statutoryCapital"]["baselineC1M"] - mrbc.round_half_away(pre_0["statutoryCapital"]["baselineC1M"] * 0.832, 2)) > 0.02:
        failures.append(f"lr030_tax_exactness: post={post_0['statutoryCapital']['baselineC1M']} vs 0.832*pre={pre_0['statutoryCapital']['baselineC1M']*0.832:.2f}")
    if abs(bsf_0["statutoryCapital"]["baselineC1M"] - mrbc.round_half_away(pre_0["statutoryCapital"]["baselineC1M"] * 0.88, 2)) > 0.02:
        failures.append(f"bsf_scaling_exactness: bsf088={bsf_0['statutoryCapital']['baselineC1M']} vs 0.88*pre={pre_0['statutoryCapital']['baselineC1M']*0.88:.2f}")

    # M3 regression guard: switching display taxBasis must never flip verdict status
    st_after = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "corebridge_agl", "migrationNotches": 2, "spreadWideningBps": 0.0, "extensionSharePct": 0.0, "applyObservedQ3Migrations": False, "taxBasis": "after_tax"})
    st_pre = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "corebridge_agl", "migrationNotches": 2, "spreadWideningBps": 0.0, "extensionSharePct": 0.0, "applyObservedQ3Migrations": False, "taxBasis": "pre_tax"})
    if st_after["verdict"]["status"] != st_pre["verdict"]["status"]:
        failures.append(f"m3_tax_basis_flips_verdict: after={st_after['verdict']['status']} vs pre={st_pre['verdict']['status']}")

    # M2 regression guard: default Preset #1 must not classify PICA (100% NAIC 1) as severe while AGL/MLIC are elevated
    p1_res = mrbc.compute_insurer_rbc_model(doc, mrbc.SCENARIO_PRESETS["two_notch_extension"]["inputs"])
    pica_row = next(r for r in p1_res["insurerComparison"] if r["insurerId"] == "prudential_pica")
    if pica_row["status"] == "severe_capital_stress":
        failures.append("m2_pica_default_inversion: PICA falsely flagged severe_capital_stress on default Preset #1")

    # M1 regression guard: net extension penalty must never exceed net total MTM loss under 50% cession
    cess50 = mrbc.compute_insurer_rbc_model(doc, {**mrbc.SCENARIO_PRESETS["two_notch_extension"]["inputs"], "reinsuranceCessionPct": 50.0})
    if cess50["economicMtm"]["netExtensionPenaltyMtmM"] > cess50["economicMtm"]["netTotalMtmLossM"] + 1e-6:
        failures.append("m1_net_part_exceeds_whole: netExtensionPenaltyMtmM > netTotalMtmLossM")

    # Layer 8: Stage 5 CSS class coverage check (exact-boundary regex)
    ui_path = _gpu_resolve_code_file(repo_root, "js/insurer_rbc_ui.js")
    css_path = _gpu_resolve_code_file(repo_root, "styles.css")
    failures.extend(check_ui_css_coverage(ui_path, css_path))

    # Layer 9: Live Node DOM click test for Share + all 3 Export buttons
    if ui_path.exists():
        ui_url = ui_path.resolve().as_uri()
        sched_p = str((data_dir / "insurer_schedule_d.json").resolve())
        click_js = (
            "import fs from 'node:fs';\n"
            "const downloads = [];\n"
            "class FakeEl {\n"
            "  constructor(tag) { this.tagName = tag.toUpperCase(); this.className = ''; this.id = ''; this.type = ''; this.dataset = {}; "
            "    this.value = ''; this.checked = false; this.disabled = false; this.textContent = ''; this.children = []; "
            "    this.listeners = {}; this.attributes = {}; this.style = {}; this.download = ''; this.href = '';\n"
            "    this.classList = { add: (...c) => { this.className = (this.className + ' ' + c.join(' ')).trim(); }, "
            "      remove: () => {}, toggle: () => {}, contains: (c) => this.className.split(/\\s+/).includes(c) }; }\n"
            "  get firstChild() { return this.children[0] || null; }\n"
            "  allText() { return [this.textContent, ...this.children.map((c) => (c && c.allText ? c.allText() : (c && c.textContent) || ''))].join(' ').trim(); }\n"
            "  getBoundingClientRect() { return { top: 40, left: 40, bottom: 72, right: 180, width: 140, height: 32 }; }\n"
            "  focus() {}\n"
            "  contains(n) { return n === this || this.children.some((c) => c && c.contains && c.contains(n)); }\n"
            "  querySelector() { return null; }\n"
            "  querySelectorAll() { return []; }\n"
            "  setAttribute(k, v) { this.attributes[k] = String(v); }\n"
            "  getAttribute(k) { return this.attributes[k] ?? null; }\n"
            "  appendChild(c) { if (c) this.children.push(c); return c; }\n"
            "  append(...cs) { for (const c of cs) if (c) this.children.push(c); }\n"
            "  removeChild(c) { this.children = this.children.filter((x) => x !== c); }\n"
            "  replaceChildren(...cs) { this.children = cs.filter(Boolean); }\n"
            "  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }\n"
            "  click() { if (this.tagName === 'A' && this.download) { downloads.push({ filename: this.download, url: this.href }); }\n"
            "    for (const fn of (this.listeners.click || [])) fn({ preventDefault(){}, stopPropagation(){}, currentTarget: this, target: this }); }\n"
            "  queryById(id) { if (this.id === id) return this; for (const c of this.children) { if (c && c.queryById) { const r = c.queryById(id); if (r) return r; } } return null; }\n"
            "}\n"
            "const blobs = new Map(); let seq = 0;\n"
            "globalThis.Blob = class FakeBlob { constructor(parts, opts) { this.text = parts.join(''); this.type = (opts && opts.type) || ''; } };\n"
            "globalThis.URL = { createObjectURL: (b) => { const u = 'blob:' + (++seq); blobs.set(u, b); return u; }, revokeObjectURL: () => {} };\n"
            "globalThis.document = { body: new FakeEl('body'), documentElement: new FakeEl('html'), readyState: 'complete',\n"
            "  createElement: (t) => new FakeEl(t), createElementNS: (_ns, t) => new FakeEl(t),\n"
            "  createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }), addEventListener: () => {},\n"
            "  querySelectorAll: () => [], querySelector: () => null };\n"
            "globalThis.window = { innerWidth: 1280, innerHeight: 800, scrollX: 0, scrollY: 0, location: { href: 'https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=insurer_rbc' }, addEventListener: () => {} };\n"
            "globalThis.requestAnimationFrame = (cb) => cb();\n"
            f"const {{ renderInsurerRbcModelView }} = await import({json.dumps(ui_url)});\n"
            f"const sched = JSON.parse(fs.readFileSync({json.dumps(sched_p)}, 'utf8'));\n"
            "const root = renderInsurerRbcModelView(sched, {});\n"
            "const shareBtn = root.queryById('insurer-rbc-share-btn');\n"
            "const posBtn = root.queryById('insurer-rbc-export-positions-btn');\n"
            "const cpBtn = root.queryById('insurer-rbc-export-comp-btn');\n"
            "const jsBtn = root.queryById('insurer-rbc-export-json-btn');\n"
            "if (!shareBtn || !posBtn || !cpBtn || !jsBtn) throw new Error('Missing export or share buttons');\n"
            "shareBtn.click(); posBtn.click(); cpBtn.click(); jsBtn.click();\n"
            "const out = { shareLabel: shareBtn.allText(), downloads: downloads.map((d) => ({ filename: d.filename, type: blobs.get(d.url).type, head: blobs.get(d.url).text.slice(0, 80), text: blobs.get(d.url).text })) };\n"
            "process.stdout.write(JSON.stringify(out));\n"
        )
        proc = subprocess.run(["node", "--input-type=module", "-e", click_js], capture_output=True, text=True, timeout=30)
        if proc.returncode != 0:
            failures.append(f"rbc_export_click_error: {proc.stderr.strip()[:250]}")
        else:
            click_res = json.loads(proc.stdout)
            if "Copy scenario link" not in str(click_res.get("shareLabel", "")):
                failures.append(f"rbc_share_label: expected 'Copy scenario link', got {click_res.get('shareLabel')!r}")
            dls = click_res.get("downloads") or []
            if len(dls) != 3:
                failures.append(f"rbc_downloads_count: expected 3 downloads, got {len(dls)}")
            else:
                if dls[0]["filename"] != "insurer-rbc-positions-all_sample.csv" or not dls[0]["head"].startswith("\ufeffinsurerId,insurer,cusip"):
                    failures.append(f"rbc_pos_csv_bad: {dls[0]['filename']} / {dls[0]['head']!r}")
                if dls[1]["filename"] != "insurer-rbc-3insurer-comparison.csv" or not dls[1]["head"].startswith("\ufeffinsurerId,shortLabel,positionCount"):
                    failures.append(f"rbc_comp_csv_bad: {dls[1]['filename']} / {dls[1]['head']!r}")
                if dls[2]["filename"] != "insurer-rbc-model-all_sample.json" or dls[2]["type"] != "application/json":
                    failures.append(f"rbc_json_bad: {dls[2]['filename']} / {dls[2]['type']!r}")
                else:
                    parsed_j = json.loads(dls[2]["text"])
                    if parsed_j.get("result", {}).get("modelVersion") != "1.1":
                        failures.append("rbc_json_payload: missing modelVersion 1.1")

    # R5: When executed inside a packaged Stage 4 bundle (02_model_outputs/ exists), verify byte-for-byte regeneration
    shipped_out_dir = repo_root / "02_model_outputs"
    if shipped_out_dir.is_dir() and (shipped_out_dir / "insurer_rbc_summary_memo.md").exists():
        import tempfile as _tf
        with _tf.TemporaryDirectory(prefix="rbc_regen_") as td_s:
            td_p = Path(td_s)
            regen_files = _rbc_build_stage4_outputs(repo_root, td_p)
            for fname in regen_files:
                sp = shipped_out_dir / fname
                rp = td_p / fname
                if not sp.exists():
                    failures.append(f"r5_shipped_output_missing: {fname}")
                elif sp.read_bytes() != rp.read_bytes():
                    failures.append(f"r5_shipped_output_drift: {fname} does not match regenerated bytes")

    return {
        "passed": len(failures) == 0,
        "failureCount": len(failures),
        "failures": failures,
        "scopesChecked": list(mrbc.INSURER_SCOPES),
    }


def _rbc_generate_fuzz_cases(_repo_root: Path, n_cases: int, seed: int) -> list[dict[str, Any]]:
    mrbc = _lazy_import("model_insurer_rbc")
    rng = random.Random(seed)
    shock_scopes = list(mrbc.SHOCK_SCOPES.keys())
    tax_bases = list(mrbc.TAX_BASES.keys())
    post_ard_modes = list(mrbc.POST_ARD_AMORT_MODES.keys())
    ard_choices = [2.0, 2.5, 3.25, 4.5, 5.0, 5.75, 7.0, 8.5, 10.0]

    cases: list[dict[str, Any]] = []
    # Include all 4 presets + malformed edge cases first
    for p in mrbc.SCENARIO_PRESETS.values():
        cases.append(dict(p["inputs"]))
    cases.extend([
        {"insurerScope": "prudential_pica", "migrationNotches": 0, "spreadWideningBps": 0, "extensionSharePct": 0, "applyObservedQ3Migrations": False},
        {"insurerScope": "metlife_mlic", "migrationNotches": 6, "plrExtraNotches": 4, "spreadWideningBps": 600, "extensionSharePct": 100, "postArdAmortMode": "amort_15yr", "applyObservedQ3Migrations": True},
        {"insurerScope": "bad_scope", "migrationNotches": "abc", "plrExtraNotches": None, "spreadWideningBps": "0x10", "extensionSharePct": -50, "postArdAmortMode": "bogus", "illustrativeArdYears": True, "bsfMultiplier": 99, "targetRbcPct": "NaN", "reinsuranceCessionPct": "1_0", "applyObservedQ3Migrations": "false"},
        {"insurerScope": "all_sample", "migrationNotches": 99, "plrExtraNotches": -5, "spreadWideningBps": 9999, "extensionSharePct": 150, "illustrativeArdYears": 0.5, "bsfMultiplier": 0.1, "targetRbcPct": 50, "reinsuranceCessionPct": 80, "applyObservedQ3Migrations": "0"},
    ])
    while len(cases) < n_cases:
        cases.append({
            "insurerScope": rng.choice(mrbc.INSURER_SCOPES),
            "migrationNotches": rng.randint(0, 6),
            "shockScope": rng.choice(shock_scopes),
            "plrExtraNotches": rng.randint(0, 4),
            "applyObservedQ3Migrations": rng.choice([True, False]),
            "spreadWideningBps": rng.choice([0.0, 50.0, 125.0, 150.0, 225.5, 350.0, 500.0, 600.0]),
            "extensionSharePct": rng.choice([0.0, 20.0, 50.0, 75.5, 100.0]),
            "postArdAmortMode": rng.choice(post_ard_modes),
            "illustrativeArdYears": rng.choice(ard_choices),
            "taxBasis": rng.choice(tax_bases),
            "bsfMultiplier": round(rng.uniform(0.82, 1.30), 2),
            "targetRbcPct": rng.choice([200.0, 300.0, 375.0, 400.0, 450.0, 550.0, 600.0]),
            "reinsuranceCessionPct": rng.choice([0.0, 10.0, 25.0, 29.0, 50.0]),
        })
    return cases[:n_cases]


def _rbc_evaluate_python_batch(repo_root: Path, cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    mrbc = _lazy_import("model_insurer_rbc")
    doc = mrbc.load_schedule_d(_rbc_resolve_data_dir(repo_root))
    out: list[dict[str, Any]] = []
    for c in cases:
        res = mrbc.compute_insurer_rbc_model(doc, c)
        # Compact payload for fast 2,000-case deep recursive parity (incl. top-5 positions + full aggregates)
        out.append({
            "inputs": res["inputs"],
            "positionCount": res["positionCount"],
            "downgradedCount": res["downgradedCount"],
            "fallenAngelsCount": res["fallenAngelsCount"],
            "fallenAngelsBacvM": res["fallenAngelsBacvM"],
            "extendedCount": res["extendedCount"],
            "q3MigrationsAppliedCount": res["q3MigrationsAppliedCount"],
            "portfolio": res["portfolio"],
            "statutoryCapital": res["statutoryCapital"],
            "economicMtm": res["economicMtm"],
            "balanceSheetContext": res["balanceSheetContext"],
            "verdict": res["verdict"],
            "bucketBreakdown": res["bucketBreakdown"],
            "tierMigration": res["tierMigration"],
            "insurerComparison": res["insurerComparison"],
            "topPositions": res["positions"][:5],
        })
    return out


def _rbc_evaluate_js_batch(repo_root: Path, cases: list[dict[str, Any]]) -> list[dict[str, Any]]:
    js_path = _gpu_resolve_code_file(repo_root, "js/insurer_rbc_model.js").resolve().as_posix()
    data_dir = _rbc_resolve_data_dir(repo_root)
    sched_path = (data_dir / "insurer_schedule_d.json").resolve().as_posix()
    node_script = (
        "import fs from 'node:fs';\n"
        "import { pathToFileURL } from 'node:url';\n"
        f"const mod = await import(pathToFileURL({json.dumps(js_path)}).href);\n"
        f"const doc = JSON.parse(fs.readFileSync({json.dumps(sched_path)}, 'utf8'));\n"
        "const cases = JSON.parse(fs.readFileSync(0, 'utf8'));\n"
        "const out = cases.map((c) => {\n"
        "  const res = mod.computeInsurerRbcModel(doc, c);\n"
        "  return {\n"
        "    inputs: res.inputs,\n"
        "    positionCount: res.positionCount,\n"
        "    downgradedCount: res.downgradedCount,\n"
        "    fallenAngelsCount: res.fallenAngelsCount,\n"
        "    fallenAngelsBacvM: res.fallenAngelsBacvM,\n"
        "    extendedCount: res.extendedCount,\n"
        "    q3MigrationsAppliedCount: res.q3MigrationsAppliedCount,\n"
        "    portfolio: res.portfolio,\n"
        "    statutoryCapital: res.statutoryCapital,\n"
        "    economicMtm: res.economicMtm,\n"
        "    balanceSheetContext: res.balanceSheetContext,\n"
        "    verdict: res.verdict,\n"
        "    bucketBreakdown: res.bucketBreakdown,\n"
        "    tierMigration: res.tierMigration,\n"
        "    insurerComparison: res.insurerComparison,\n"
        "    topPositions: res.positions.slice(0, 5),\n"
        "  };\n"
        "});\n"
        "process.stdout.write(JSON.stringify(out));\n"
    )
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_script],
        input=json.dumps(cases),
        text=True,
        capture_output=True,
        check=True,
        cwd=str(repo_root),
    )
    return json.loads(proc.stdout)


def _rbc_check_fuzz_invariants(_case: dict[str, Any], res: dict[str, Any]) -> list[str]:
    errs: list[str] = []
    inp = res["inputs"]
    mtm = res["economicMtm"]
    sc = res["statutoryCapital"]
    bs = res["balanceSheetContext"]
    port = res["portfolio"]

    if mtm["extensionPenaltyMtmM"] < -1e-6:
        errs.append(f"negative_extension_penalty: {mtm['extensionPenaltyMtmM']}")
    if mtm["baseSpreadMtmLossM"] < -1e-6 or mtm["totalMtmLossM"] < -1e-6:
        errs.append(f"negative_mtm_loss: base={mtm['baseSpreadMtmLossM']}, tot={mtm['totalMtmLossM']}")
    if abs((mtm["baseSpreadMtmLossM"] + mtm["extensionPenaltyMtmM"]) - mtm["totalMtmLossM"]) > 0.02:
        errs.append("mtm_decomp_mismatch")
    if sc["naic6CarryWritedownM"] < -1e-6:
        errs.append(f"negative_naic6_wd: {sc['naic6CarryWritedownM']}")
    if bs["surplusM"] is None and (bs["tacDrainPctOfSurplus"] is not None or bs["mtmLossPctOfSurplus"] is not None):
        errs.append("undisclosed_surplus_ratio_leak")
    naic_sum = port["naic1AfterPct"] + port["naic2AfterPct"] + port["naic3PlusAfterPct"]
    if abs(naic_sum - 100.0) > 0.15:
        errs.append(f"naic_share_sum: {naic_sum}")
    return errs


def _rbc_build_stage4_outputs(repo_root: Path, out_models_dir: Path) -> list[str]:
    mrbc = _lazy_import("model_insurer_rbc")
    doc = mrbc.load_schedule_d(_rbc_resolve_data_dir(repo_root))
    written: list[str] = []

    p1 = mrbc.compute_insurer_rbc_model(doc, mrbc.SCENARIO_PRESETS["two_notch_extension"]["inputs"])
    p1_amort15 = mrbc.compute_insurer_rbc_model(
        doc, {**mrbc.SCENARIO_PRESETS["two_notch_extension"]["inputs"], "postArdAmortMode": "amort_15yr"}
    )
    p2 = mrbc.compute_insurer_rbc_model(doc, mrbc.SCENARIO_PRESETS["agl_fallen_angel"]["inputs"])
    p3 = mrbc.compute_insurer_rbc_model(doc, mrbc.SCENARIO_PRESETS["plr_svo_challenge"]["inputs"])
    p4 = mrbc.compute_insurer_rbc_model(doc, mrbc.SCENARIO_PRESETS["severe_ai_bust"]["inputs"])
    pica = mrbc.compute_insurer_rbc_model(doc, {"insurerScope": "prudential_pica", "migrationNotches": 2, "spreadWideningBps": 150.0})
    mat = mrbc.build_migration_spread_matrix(doc, mrbc.SCENARIO_PRESETS["two_notch_extension"]["inputs"])

    files = [
        ("insurer_rbc_two_notch_extension.json", json.dumps(p1, indent=2) + "\n"),
        ("insurer_rbc_post_ard_amort_15yr.json", json.dumps(p1_amort15, indent=2) + "\n"),
        ("insurer_rbc_agl_fallen_angel.json", json.dumps(p2, indent=2) + "\n"),
        ("insurer_rbc_plr_svo_challenge.json", json.dumps(p3, indent=2) + "\n"),
        ("insurer_rbc_severe_ai_bust.json", json.dumps(p4, indent=2) + "\n"),
        ("insurer_rbc_pica_filed_vol1.json", json.dumps(pica, indent=2) + "\n"),
        ("insurer_rbc_migration_spread_matrix.json", json.dumps(mat, indent=2) + "\n"),
        ("insurer_rbc_positions_all_sample.csv", mrbc.positions_to_csv(p1)),
        ("insurer_rbc_3insurer_comparison.csv", mrbc.insurer_comparison_to_csv(p1)),
        ("insurer_rbc_summary_memo.md", mrbc.format_insurer_rbc_markdown(p1)),
    ]
    for fname, content in files:
        (out_models_dir / fname).write_text(content, encoding="utf-8", newline="\n")
        written.append(fname)
    return written


def _rbc_build_blind_template(_repo_root: Path) -> dict[str, Any]:
    return {
        "instructions": "Pass A Blind Regulatory Extraction Template — populate strictly from official NAIC Life RBC instructions (LR002, LR030, SSAP No. 26 / SSAP No. 43) and YE 2025 Annual Statements pp. 2-3 BEFORE reading model code or outputs.",
        "naicBondPreTaxFactorsPct": {
            "1.A": None, "1.B": None, "1.C": None, "1.D": None, "1.E": None, "1.F": None, "1.G": None,
            "2.A": None, "2.B": None, "2.C": None,
            "3.A": None, "3.B": None, "3.C": None,
            "4.A": None, "4.B": None, "4.C": None,
            "5.A": None, "5.B": None, "5.C": None,
            "6": None,
        },
        "lr030TaxFactors": {
            "naic1Through5TaxFactor": None,
            "naic6TaxFactor": None,
            "sizeFactorTaxFactor": None,
        },
        "statutoryValuationRules": {
            "naic1Through5CarryingBasis": None,
            "naic6CarryingBasis": None,
            "aclToCalRelationship": None,
        },
        "insurerBalanceSheetScope": [
            {"insurerId": "corebridge_agl", "surplusM": None, "surplusPlusAvrM": None, "totalBondsM": None, "disclosureStatus": None},
            {"insurerId": "metlife_mlic", "surplusM": None, "surplusPlusAvrM": None, "totalBondsM": None, "disclosureStatus": None},
            {"insurerId": "prudential_pica", "surplusM": None, "surplusPlusAvrM": None, "totalBondsM": None, "disclosureStatus": None},
        ],
    }


def _rbc_build_regulatory_metadata(repo_root: Path) -> str:
    mrbc = _lazy_import("model_insurer_rbc")
    doc = mrbc.load_schedule_d(_rbc_resolve_data_dir(repo_root))
    lines = [
        "=" * 92,
        "INSURER RBC MODEL — PRIMARY NAIC STATUTORY FILING URLS & REGULATORY SCHEDULE CITATIONS",
        "=" * 92,
        "",
        "Statutory Annual & Quarterly Statement PDFs (Balance Sheet pp. 2-3 & Schedule D Part 1 / Part 3):",
    ]
    for ins in doc.get("insurers") or []:
        lines.append(f"- {ins['id']} | {ins['legalName']} (NAIC #{ins['naicCode']}) | Schedule D: {ins.get('filingUrl')}")
        if ins.get("vol1FilingUrl"):
            lines.append(f"  Vol. 1 Balance Sheet (pp. 2-3): {ins.get('vol1FilingUrl')}")
        if ins.get("q3FilingUrl"):
            lines.append(f"  Q3 2026 Part 3: {ins.get('q3FilingUrl')}")
    lines.extend([
        "",
        "Authoritative NAIC Regulatory Framework References:",
        "- NAIC Life Risk-Based Capital (RBC) Schedule LR002 (Bonds — 20-Designation C-1o Base Factors, YE 2021-present)",
        "- NAIC Life RBC Schedule LR030 (Calculation of Tax Effect for Life and Fraternal RBC: NAIC 1-5 & Size Factor vs. NAIC 6 base)",
        "- NAIC Life RBC 2021+ Adopted Bond Size Factor (BSF) issuer-count tiers: first 50, next 50, next 100, next 300, over 500 issuers",
        "- NAIC SSAP No. 26 (Bonds), SSAP No. 43 (Asset-Backed Securities), and SSAP No. 7 (AVR / IMR)",
        "- NAIC Purposes and Procedures Manual of the Investment Analysis Office (Private Letter Rating / PL & IF rules)",
        "",
    ])
    return "\n".join(lines)


MODEL_REGISTRY: dict[str, ModelSpec] = {
    "powered_shell": ModelSpec(
        model_id="powered_shell",
        name="Powered-Shell Liquidity Waterfall, L/C Squeeze & Bridge-to-144A Model",
        version="2.2",
        python_module="scripts/model_powered_shell.py",
        js_module="js/powered_shell_model.js",
        ui_module="js/powered_shell_ui.js",
        code_files=(
            "scripts/model_powered_shell.py",
            "js/powered_shell_model.js",
            "js/powered_shell_ui.js",
            "js/calculator.js",
            "js/charts.js",
        ),
        dataset_files=(
            "data/dc_loans_comps.json",
            "data/credit_deals.json",
        ),
        sec_filing_files=POWERED_SHELL_SEC_FILINGS,
        cached_10q_coverage_note="Full Q3 2026 10-Q text included in cache for IRM, HUT, and WULF; other issuers include Form 8-K filings only.",
        run_domain_layers=_ps_run_domain_layers,
        generate_fuzz_cases=_ps_generate_fuzz_cases,
        evaluate_python_batch=_ps_evaluate_python_batch,
        evaluate_js_batch=_ps_evaluate_js_batch,
        check_fuzz_case_invariants=_ps_check_fuzz_case_invariants,
        build_stage4_outputs=_ps_build_stage4_outputs,
        build_blind_template=_ps_build_blind_template,
        build_regulatory_metadata=_ps_build_regulatory_metadata,
        redteam_instructions=POWERED_SHELL_REDTEAM_INSTRUCTIONS,
    ),
    "gpu_spv": ModelSpec(
        model_id="gpu_spv",
        name="GPU SPV Amortization, Contract-Tail & Residual-Value Waterfall Model",
        version="1.4",
        python_module="scripts/model_gpu_spv.py",
        js_module="js/gpu_spv_model.js",
        ui_module="js/gpu_spv_ui.js",
        code_files=(
            "scripts/model_gpu_spv.py",
            "scripts/model_audit_harness.py",
            "js/gpu_spv_model.js",
            "js/gpu_spv_ui.js",
            "js/charts.js",
            "js/csv.js",
            "js/share.js",
            "js/lightbox.js",
            "styles.css",
        ),
        dataset_files=(
            "data/credit_deals.json",
            "data/bdc_private_credit.json",
            "data/stress_radar.json",
        ),
        sec_filing_files=GPU_SPV_SEC_FILINGS,
        cached_10q_coverage_note="Full Form 8-K / 6-K filings included for CRWV DDTL 5.5 (incl. full Exhibit 10.1 credit agreement, which directly states CoreWeave's 6-year useful life in 'GPU Depreciated Amount'), CRWV DDTL 4.5, IREN Hardware 3, and NBIS Bridge; DDTL 5.5 54-month payment window, ~3-year anchor contract average, and 5-year IREN/NBIS useful lives derive from Q3 2026 10-Q/6-K filings and releases outside this cache.",
        run_domain_layers=_gpu_run_domain_layers,
        generate_fuzz_cases=_gpu_generate_fuzz_cases,
        evaluate_python_batch=_gpu_evaluate_python_batch,
        evaluate_js_batch=_gpu_evaluate_js_batch,
        check_fuzz_case_invariants=_gpu_check_invariants_single,
        build_stage4_outputs=_gpu_build_stage4_outputs,
        build_blind_template=_gpu_build_blind_template,
        build_regulatory_metadata=_gpu_build_regulatory_metadata,
        redteam_instructions=GPU_SPV_REDTEAM_INSTRUCTIONS,
    ),
    "insurer_rbc": ModelSpec(
        model_id="insurer_rbc",
        name="Life Insurer Statutory RBC, NAIC Migration & Extension-Wall Model",
        version="1.1",
        python_module="scripts/model_insurer_rbc.py",
        js_module="js/insurer_rbc_model.js",
        ui_module="js/insurer_rbc_ui.js",
        code_files=(
            "scripts/model_insurer_rbc.py",
            "scripts/model_audit_harness.py",
            "js/insurer_rbc_model.js",
            "js/insurer_rbc_ui.js",
            "js/charts.js",
            "js/csv.js",
            "js/share.js",
            "js/lightbox.js",
            "styles.css",
        ),
        dataset_files=(
            "data/insurer_schedule_d.json",
            "data/naic_rbc_reference.json",
        ),
        sec_filing_files=(),
        cached_10q_coverage_note="Derived from YE 2025 NAIC Annual Statement pp. 2-3 & Schedule D Part 1 PDFs for Corebridge AGL, MetLife MLIC (+ Q3 2026 Part 3), and Prudential PICA (Vol. 1 pp. 2-3 & Vol. 2 Schedule D); direct primary PDF URLs and ground-truth reference table are packaged in 06_regulatory_primary_extracts.txt and 07_input_datasets/.",
        run_domain_layers=_rbc_run_domain_layers,
        generate_fuzz_cases=_rbc_generate_fuzz_cases,
        evaluate_python_batch=_rbc_evaluate_python_batch,
        evaluate_js_batch=_rbc_evaluate_js_batch,
        check_fuzz_case_invariants=_rbc_check_fuzz_invariants,
        build_stage4_outputs=_rbc_build_stage4_outputs,
        build_blind_template=_rbc_build_blind_template,
        build_regulatory_metadata=_rbc_build_regulatory_metadata,
        redteam_instructions=INSURER_RBC_REDTEAM_INSTRUCTIONS,
    ),
}


# ---------------------------------------------------------------------------
# Harness Runner
# ---------------------------------------------------------------------------

def run_random_parity_fuzz(
    spec: ModelSpec,
    repo_root: Path = ROOT_DIR,
    n_cases: int = 1000,
    seed: int = 42,
) -> dict[str, Any]:
    """Run randomized Python <-> JS parity + invariant fuzzing for a registered model."""
    cases = spec.generate_fuzz_cases(repo_root, n_cases, seed)
    py_results = spec.evaluate_python_batch(repo_root, cases)
    js_results = spec.evaluate_js_batch(repo_root, cases)

    if len(py_results) != len(cases) or len(js_results) != len(cases):
        return {
            "casesRun": len(cases),
            "seed": seed,
            "passed": False,
            "parityMismatches": [f"Batch length mismatch: cases={len(cases)}, py={len(py_results)}, js={len(js_results)}"],
            "invariantFailures": [],
            "coverage": {},
        }

    parity_mismatches: list[str] = []
    invariant_failures: list[str] = []
    fractional_tenor_cases = 0
    unquantified_cases = 0
    negative_cf_cases = 0
    zero_headroom_cases = 0

    for idx, (case, py_res, js_res) in enumerate(zip(cases, py_results, js_results)):
        tenor = (
            case.get("takeoutTenorYrs")
            if "takeoutTenorYrs" in case
            else case.get("siliconEconomicLifeYrs")
            if "siliconEconomicLifeYrs" in case
            else case.get("illustrativeArdYears")
        )
        if isinstance(tenor, (int, float)) and abs(tenor - round(tenor)) > 1e-6:
            fractional_tenor_cases += 1
        if (
            get_nested(py_res, "tariff.collateralUnquantified")
            or get_nested(py_res, "facility.filed.pcvrFormulaRedacted")
            or get_nested(py_res, "facility.filed.disclosureStatus") in ("partial_8k_only", "partial_6k_only")
            or (
                "balanceSheetContext" in py_res
                and get_nested(py_res, "balanceSheetContext.surplusM") is None
            )
        ):
            unquantified_cases += 1
        pre_cf = get_nested(py_res, "proForma.leveredCfPreCollatM")
        if isinstance(pre_cf, (int, float)) and pre_cf <= 0:
            negative_cf_cases += 1
        elif isinstance(py_res.get("schedule"), list) and any(
            isinstance(r.get("cfadsM"), (int, float)) and r["cfadsM"] < 0 for r in py_res["schedule"]
        ):
            negative_cf_cases += 1
        elif isinstance(get_nested(py_res, "statutoryCapital.naic6CarryWritedownM"), (int, float)) and get_nested(py_res, "statutoryCapital.naic6CarryWritedownM") > 0:
            negative_cf_cases += 1
        rem_h = get_nested(py_res, "waterfall.postCampusLcHeadroomM")
        if isinstance(rem_h, (int, float)) and rem_h <= 1e-9:
            zero_headroom_cases += 1
        elif get_nested(py_res, "sizing.totalSponsorEquityM") == 0 or get_nested(py_res, "sizing.tailQuarters") == 0:
            zero_headroom_cases += 1
        elif get_nested(py_res, "inputs.extensionSharePct") == 0:
            zero_headroom_cases += 1

        diffs = recursive_parity_diff(py_res, js_res)
        if diffs and len(parity_mismatches) < 25:
            parity_mismatches.append(f"case#{idx} ({case.get('ticker')}/{case.get('jurisdiction')}): {diffs[:3]}")

        inv_errs = spec.check_fuzz_case_invariants(case, py_res)
        if inv_errs and len(invariant_failures) < 25:
            invariant_failures.append(f"case#{idx} ({case.get('ticker')}/{case.get('jurisdiction')}): {inv_errs[:3]}")

    return {
        "casesRun": len(cases),
        "seed": seed,
        "passed": len(parity_mismatches) == 0 and len(invariant_failures) == 0,
        "parityMismatchCount": len(parity_mismatches),
        "invariantFailureCount": len(invariant_failures),
        "parityMismatches": parity_mismatches,
        "invariantFailures": invariant_failures,
        "coverage": {
            "fractionalTenorCases": fractional_tenor_cases,
            "unquantifiedRuleCases": unquantified_cases,
            "negativeCfCases": negative_cf_cases,
            "zeroHeadroomCases": zero_headroom_cases,
        },
    }


def run_model_audit(
    model_id: str,
    repo_root: Path = ROOT_DIR,
    fuzz_cases: int = 1000,
    seed: int = 42,
    skip_ui_check: bool = False,
) -> dict[str, Any]:
    if model_id not in MODEL_REGISTRY:
        raise KeyError(f"Unknown model_id '{model_id}'. Registered models: {sorted(MODEL_REGISTRY.keys())}")
    spec = MODEL_REGISTRY[model_id]

    domain = spec.run_domain_layers(repo_root)
    fuzz = run_random_parity_fuzz(spec, repo_root=repo_root, n_cases=fuzz_cases, seed=seed)

    ui_failures: list[str] = []
    if not skip_ui_check and spec.ui_module:
        resolved_ui = _gpu_resolve_code_file(repo_root, spec.ui_module)
        resolved_css = _gpu_resolve_code_file(repo_root, "styles.css")
        ui_failures = check_ui_hygiene_static(resolved_ui) + check_ui_css_coverage(resolved_ui, resolved_css)
    ui_report = {
        "checked": (not skip_ui_check) and bool(spec.ui_module),
        "uiModule": spec.ui_module,
        "passed": len(ui_failures) == 0,
        "failures": ui_failures,
    }

    overall = bool(domain.get("passed")) and bool(fuzz.get("passed")) and bool(ui_report["passed"])
    return {
        "modelId": spec.model_id,
        "modelName": spec.name,
        "modelVersion": spec.version,
        "overallPassed": overall,
        "domainLayers": domain,
        "fuzzParityAndGuards": fuzz,
        "uiHygiene": ui_report,
    }


def format_audit_markdown(report: dict[str, Any]) -> str:
    fuzz = report["fuzzParityAndGuards"]
    cov = fuzz.get("coverage") or {}
    lines = [
        f"# Financial Model Audit Report — {report['modelName']} (v{report['modelVersion']})",
        "",
        f"- **Model ID:** `{report['modelId']}`",
        f"- **Overall Verdict:** `{'PASS' if report['overallPassed'] else 'FAIL'}`",
        f"- **Domain Layers:** `{'PASS' if report['domainLayers']['passed'] else 'FAIL'}`",
        f"- **Randomized Python <-> JS Fuzz Parity (`{fuzz['casesRun']}` cases, seed `{fuzz['seed']}`):** `{'PASS' if fuzz['passed'] else 'FAIL'}`",
        f"  - Fractional tenor cases: `{cov.get('fractionalTenorCases', 0)}` · Unquantified rule cases: `{cov.get('unquantifiedRuleCases', 0)}` · Negative-CF cases: `{cov.get('negativeCfCases', 0)}` · Zero-headroom cases: `{cov.get('zeroHeadroomCases', 0)}`",
        f"- **UI Static Hygiene:** `{'PASS' if report['uiHygiene']['passed'] else 'FAIL'}`",
        "",
    ]
    if fuzz.get("parityMismatches"):
        lines.append("## Parity Mismatches")
        for m in fuzz["parityMismatches"]:
            lines.append(f"- {m}")
    if fuzz.get("invariantFailures"):
        lines.append("## Fuzz Invariant Failures")
        for f in fuzz["invariantFailures"]:
            lines.append(f"- {f}")
    if report["uiHygiene"].get("failures"):
        lines.append("## UI Hygiene Failures")
        for f in report["uiHygiene"]["failures"]:
            lines.append(f"- {f}")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compute & Power RegWatch Reusable Financial Model Verification Harness")
    parser.add_argument("--list", action="store_true", help="List all registered financial models")
    parser.add_argument("--model", help="Registered model ID to audit (e.g., powered_shell)")
    parser.add_argument("--all", action="store_true", help="Audit all registered financial models")
    parser.add_argument("--fuzz", type=int, default=1000, help="Number of randomized Python<->JS fuzz cases (default: 1000)")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic RNG seed for fuzz cases (default: 42)")
    parser.add_argument("--skip-ui-check", action="store_true", help="Skip static UI hygiene checks")
    parser.add_argument("--json-out", help="Write full audit JSON report to this path")
    parser.add_argument("--md-out", help="Write concise Markdown audit summary to this path")
    args = parser.parse_args(argv)

    if args.list:
        for mid, spec in sorted(MODEL_REGISTRY.items()):
            print(f"{mid:18s} v{spec.version:6s} {spec.name}")
        return 0

    target_ids: list[str]
    if args.all:
        target_ids = sorted(MODEL_REGISTRY.keys())
    elif args.model:
        target_ids = [args.model]
    else:
        parser.error("Specify --model <id>, --all, or --list")

    reports: list[dict[str, Any]] = []
    all_passed = True
    for mid in target_ids:
        rep = run_model_audit(mid, fuzz_cases=args.fuzz, seed=args.seed, skip_ui_check=args.skip_ui_check)
        reports.append(rep)
        all_passed = all_passed and rep["overallPassed"]
        fuzz = rep["fuzzParityAndGuards"]
        cov = fuzz["coverage"]
        print(
            f"[{mid} v{rep['modelVersion']}] "
            f"Domain={'PASS' if rep['domainLayers']['passed'] else 'FAIL'} | "
            f"Fuzz({fuzz['casesRun']} cases: {cov['fractionalTenorCases']} frac, {cov['unquantifiedRuleCases']} unquant, "
            f"{cov['negativeCfCases']} negCF)={'PASS' if fuzz['passed'] else 'FAIL'} | "
            f"UI={'PASS' if rep['uiHygiene']['passed'] else 'FAIL'} | "
            f"OVERALL={'PASS' if rep['overallPassed'] else 'FAIL'}"
        )
        if not rep["overallPassed"]:
            for err in fuzz.get("parityMismatches", [])[:5]:
                print(f"  PARITY FAIL: {err}")
            for err in fuzz.get("invariantFailures", [])[:5]:
                print(f"  GUARD FAIL:  {err}")
            for err in rep["uiHygiene"].get("failures", [])[:5]:
                print(f"  UI FAIL:     {err}")

    if args.json_out:
        payload = reports[0] if len(reports) == 1 else {"overallPassed": all_passed, "models": reports}
        out_p = Path(args.json_out)
        out_p.parent.mkdir(parents=True, exist_ok=True)
        out_p.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")

    if args.md_out:
        md_p = Path(args.md_out)
        md_p.parent.mkdir(parents=True, exist_ok=True)
        md_p.write_text("\n---\n\n".join(format_audit_markdown(r) for r in reports), encoding="utf-8")

    return 0 if all_passed else 1


if __name__ == "__main__":
    raise SystemExit(main())
