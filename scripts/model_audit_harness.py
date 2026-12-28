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

from scripts import model_powered_shell as mps  # noqa: E402
from scripts import verify_powered_shell_model as vps  # noqa: E402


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
    """Static checks on a live model UI module: zero innerHTML, explainer link present, no public 'Verified' badge."""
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
    return failures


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
        tenor = case.get("takeoutTenorYrs")
        if isinstance(tenor, (int, float)) and abs(tenor - round(tenor)) > 1e-6:
            fractional_tenor_cases += 1
        if get_nested(py_res, "tariff.collateralUnquantified"):
            unquantified_cases += 1
        pre_cf = get_nested(py_res, "proForma.leveredCfPreCollatM")
        if isinstance(pre_cf, (int, float)) and pre_cf <= 0:
            negative_cf_cases += 1
        rem_h = get_nested(py_res, "waterfall.postCampusLcHeadroomM")
        if isinstance(rem_h, (int, float)) and rem_h <= 1e-9:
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
        ui_failures = check_ui_hygiene_static(repo_root / spec.ui_module)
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
