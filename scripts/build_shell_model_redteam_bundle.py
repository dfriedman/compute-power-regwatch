#!/usr/bin/env python3
"""
Stage 4 Full-Source Cross-Model Red-Team Bundle Packager for the
Powered-Shell Liquidity Waterfall, L/C Squeeze & Bridge-to-144A Financial Model.

Python 3.11 Standard Library Only (optional pdfplumber for PDF page extraction).

Packages:
  - 00_REDTEAM_INSTRUCTIONS.md            (mechanically verified for Pass A blindness: 0 target leaks)
  - 01_model_code/                        (model_powered_shell.py, powered_shell_model.js, powered_shell_ui.js, calculator.js)
  - 02_model_outputs/                     (key JSON/MD/CSV model outputs across issuers, grids & headroom bases)
  - 03_verification_audit_report.json     (4-layer automated invariant, hygiene, sensitivity & parity report)
  - 04_blind_revolver_and_takeout_template.json  (blank schema for Pass A blind extraction)
  - 05_full_sec_filings/ + 05_all_sec_filings_combined.txt  (full cached primary SEC EDGAR filings)
  - 06_regulatory_primary_extracts.txt    (primary regulatory tariff & order extracts)
  - 07_input_datasets/                    (dc_loans_comps.json, credit_deals.json snapshots)
  - MANIFEST.json                         (SHA-256 checksums, sizes, blindness gate pass)

Also writes a single drag-and-drop ZIP archive next to --out-dir unless --no-zip is passed.

Usage:
  python scripts/build_shell_model_redteam_bundle.py
  python scripts/build_shell_model_redteam_bundle.py --out-dir .cache/redteam_bundle_powered_shell_model
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts import model_powered_shell as mps  # noqa: E402
from scripts import verify_powered_shell_model as vps  # noqa: E402
from scripts.build_redteam_bundle import (  # noqa: E402
    _extract_regulatory_sources,
    check_instructions_blindness,
)

CACHE_DIR = ROOT_DIR / ".cache" / "filings"

# Cached primary SEC filings relevant to the 9 issuers & takeout benchmarks in the Powered-Shell Model
MODEL_SEC_FILING_FILES: list[str] = [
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
]

# Strictly blind instructions (zero target dollar/MW/GW/MVA/bps numbers prior to Pass A!)
REDTEAM_INSTRUCTIONS = """# Stage 4 Independent Cross-Model Red-Team Audit Instructions
## Powered-Shell Liquidity Waterfall, L/C Squeeze & Bridge-to-144A Financial Model

You are acting as an **independent, adversarial institutional credit & project-finance auditor**.
This bundle packages the **full model source code** (Python and JavaScript), **deterministic output packets**, **automated verification log**, **structured input JSONs**, **full cached primary SEC EDGAR filings**, and **primary regulatory tariff extracts** so you can audit both **data omissions/misreadings** and **financial modeling validity**.

---

## Bundle Contents
1. `04_blind_revolver_and_takeout_template.json`: Completely blank JSON extraction schema (zero pre-filled values).
2. `05_all_sec_filings_combined.txt` and `05_full_sec_filings/`: Full cleaned text of cached primary SEC EDGAR Form 8-K and 10-Q filings covering the tracked public data-center issuers.
3. `06_regulatory_primary_extracts.txt`: Primary-source regulatory tariff and order extracts plus official tariff links for all six modeled power jurisdictions.
4. `01_model_code/`: Full source code for `model_powered_shell.py`, `powered_shell_model.js`, `powered_shell_ui.js`, and `calculator.js`.
5. `02_model_outputs/`: Deterministic scenario outputs (JSON, Markdown, and CSV) across multiple issuers, jurisdictions, and headroom bases.
6. `03_verification_audit_report.json`: Model A's four-layer automated invariant, hygiene, sensitivity, backtest, and parity check results.
7. `07_input_datasets/`: Exact snapshots of `dc_loans_comps.json` and `credit_deals.json` consumed by the model.

---

## Mandatory 3-Pass Adversarial Audit Protocol

### Pass A — Blind Independent Filing Extraction (Catch Omissions First)
**BEFORE** reading `01_model_code/`, `02_model_outputs/`, `03_verification_audit_report.json`, or `07_input_datasets/`, populate `04_blind_revolver_and_takeout_template.json` strictly from `05_all_sec_filings_combined.txt`.
- Leave any field not stated in the cached filings as `null` or `"not_in_cached_filings"`.
- Extract verbatim revolver commitments, letter-of-credit sublimits or standalone facilities, pre-commencement availability caps, pricing grids, fronting fee wording, market-cap gates, minimum liquidity covenants, uncommitted accordions, and project/corporate bond currency, coupon, issue price, amortization, and escrow terms.
- Flag any issuer whose latest quarterly balance-sheet draws or revolver notes require checking the full Form 10-Q outside the cached Form 8-K corpus.

### Pass B — Financial Engine & Formula Audit (Code Review)
Inspect `01_model_code/model_powered_shell.py`, `01_model_code/powered_shell_model.js`, and `01_model_code/calculator.js` line-by-line:
1. **Unit & Basis Integrity:** Confirm strict separation of critical IT capacity vs. gross utility contract capacity vs. apparent power, debt intensity vs. development capital cost, currency segregation (no blending of non-USD yields into USD benchmarks), and refundable deposits vs. non-refundable capital contributions.
2. **Credit & Project-Finance Math:** Audit YTM bisection, implied issue-price derivation, bridge accrual and upfront fee formulas, post-closing escrow negative carry, cost-of-debt denominator, mandatory amortization, interest coverage vs. cash debt-service coverage, and levered cash-on-cost equity yield (checking for double-counting or leverage pathologies).
3. **Covenant & Solver Logic:** Verify headline vs. covenant-capped headroom bounds, standalone facility separation, revolver-counted letter-of-credit adjustments, rating-exemption gating, and maximum-capacity solver boundary behavior.
4. **Python vs. JavaScript Parity:** Check for any subtle semantic or rounding divergence between the Python engine and the browser module.

### Pass C — Output Plausibility, UI Honesty & Practitioner Pushback
Audit `02_model_outputs/`, `03_verification_audit_report.json`, and `01_model_code/powered_shell_ui.js` against `05_all_sec_filings_combined.txt` and `06_regulatory_primary_extracts.txt`:
1. **Omission Check (Claim-Level & Exhibits):** For every modeled issuer and preset scenario, identify material facts in the cited filings (covenants, completion guarantees, equity facilities, accordions, amortization schedules, collateral release mechanics, or tenant backstops) that qualify or challenge the model's framing.
2. **Economic Reasonableness:** Evaluate whether the stabilized coverage ratios, debt costs, collateral cliffs, and sensitivity bounds are economically credible for an institutional project-finance or credit committee audience.
3. **UI Disclosure Honesty:** Flag any label, chart header, footnote, default assumption, or preset description in `powered_shell_ui.js` that could mislead a user about what is primary-filed vs. user-assumed.
4. **Final Verdict:** Classify every finding by severity (**CRITICAL**, **MAJOR**, **MINOR**) with exact file paths, quotes, and concrete fixes, and render an explicit **PASS** or **REVISE** verdict.
"""


def _build_blind_template(comps_doc: dict[str, Any], deals_doc: dict[str, Any]) -> dict[str, Any]:
    issuers = comps_doc.get("issuers") or []
    deals = deals_doc.get("deals") or []
    issuer_tickers = {str(i.get("ticker", "")).upper() for i in issuers}

    issuer_entries = [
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
    ]

    note_entries = [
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
    ]

    return {
        "instructions": "Pass A Blind Extraction Template — populate strictly from 05_all_sec_filings_combined.txt BEFORE reading model code or outputs. Leave unstated fields null.",
        "issuers": issuer_entries,
        "notesAndBridges": note_entries,
    }


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def build_bundle(out_dir: Path, make_zip: bool = True) -> dict[str, Any]:
    # 1. Mechanical Pass A blindness gate on instructions
    leaks = check_instructions_blindness(REDTEAM_INSTRUCTIONS)
    if leaks:
        raise ValueError(f"Pass A blindness check FAILED ({len(leaks)} leak(s)): {leaks}")

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    comps_doc, deals_doc = mps.load_datasets(ROOT_DIR)

    # 00_REDTEAM_INSTRUCTIONS.md
    (out_dir / "00_REDTEAM_INSTRUCTIONS.md").write_text(REDTEAM_INSTRUCTIONS, encoding="utf-8")

    # 01_model_code/
    code_dir = out_dir / "01_model_code"
    code_dir.mkdir()
    for rel in (
        "scripts/model_powered_shell.py",
        "js/powered_shell_model.js",
        "js/powered_shell_ui.js",
        "js/calculator.js",
        "js/charts.js",
    ):
        src = ROOT_DIR / rel
        shutil.copy2(src, code_dir / src.name)

    # 02_model_outputs/
    out_models_dir = out_dir / "02_model_outputs"
    out_models_dir.mkdir()

    apld_inp = {"ticker": "APLD", "jurisdiction": "va_dominion", "criticalItMw": 150, "pue": 1.25}
    apld_res = mps.compute_powered_shell_model(comps_doc, deals_doc, apld_inp)
    sweep_cov = mps.compute_all_issuers_squeeze_table(comps_doc, deals_doc, {**apld_inp, "headroomBasis": "covenant_capped"})
    sweep_head = mps.compute_all_issuers_squeeze_table(comps_doc, deals_doc, {**apld_inp, "headroomBasis": "headline"})

    (out_models_dir / "apld_va_150_itmw_default.json").write_text(
        json.dumps({"model": apld_res, "issuerSweepCovenantCapped": sweep_cov}, indent=2) + "\n", encoding="utf-8"
    )
    (out_models_dir / "apld_va_150_itmw_summary.md").write_text(
        mps.format_markdown_report(apld_res, sweep_cov), encoding="utf-8"
    )
    (out_models_dir / "all_9_issuers_sweep_va_150_covenant_capped.csv").write_text(
        mps.format_sweep_csv(sweep_cov), encoding="utf-8"
    )
    (out_models_dir / "all_9_issuers_sweep_va_150_headline.csv").write_text(
        mps.format_sweep_csv(sweep_head), encoding="utf-8"
    )

    wulf_cov = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150, "headroomBasis": "covenant_capped"}
    )
    wulf_head = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150, "headroomBasis": "headline"}
    )
    (out_models_dir / "wulf_va_150_covenant_vs_headline.json").write_text(
        json.dumps({"covenantCapped": wulf_cov, "headline": wulf_head}, indent=2) + "\n", encoding="utf-8"
    )

    glxy_helios = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "GLXY", "jurisdiction": "tx_ercot", "criticalItMw": 260, "pue": 1.538, "takeoutTier": "spv_wide_usd"}
    )
    (out_models_dir / "glxy_helios_ercot_260_itmw.json").write_text(
        json.dumps(glxy_helios, indent=2) + "\n", encoding="utf-8"
    )

    corz_oh_30 = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25, "ohioDemandRateMwh": 30.0}
    )
    corz_oh_65 = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25, "ohioDemandRateMwh": 65.0}
    )
    (out_models_dir / "corz_ohio_160_itmw_30_vs_65_mwh.json").write_text(
        json.dumps({"demandProxy30Mwh": corz_oh_30, "bundledUpperBound65Mwh": corz_oh_65}, indent=2) + "\n", encoding="utf-8"
    )
    wi_unquant = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "APLD", "jurisdiction": "wi_we_energies", "criticalItMw": 150}
    )
    (out_models_dir / "apld_wisconsin_unquantified_security.json").write_text(
        json.dumps(wi_unquant, indent=2) + "\n", encoding="utf-8"
    )

    # 03_verification_audit_report.json
    l1 = vps.run_layer1_invariants(comps_doc, deals_doc)
    l2 = vps.run_layer2_filing_and_covenant_hygiene(comps_doc, deals_doc)
    l3 = vps.run_layer3_sensitivity_audit(comps_doc, deals_doc)
    l4 = vps.run_layer4_backtest_and_parity(comps_doc, deals_doc)
    verif_report = {
        "overallPassed": all(x["passed"] for x in (l1, l2, l3, l4)),
        "layer1Invariants": l1,
        "layer2FilingAndCovenantHygiene": l2,
        "layer3Sensitivity": l3,
        "layer4BacktestAndParity": l4,
    }
    if not verif_report["overallPassed"]:
        raise RuntimeError("Cannot package Stage 4 bundle: automated verification report did not pass.")
    (out_dir / "03_verification_audit_report.json").write_text(
        json.dumps(verif_report, indent=2) + "\n", encoding="utf-8"
    )

    # 04_blind_revolver_and_takeout_template.json
    blind_tpl = _build_blind_template(comps_doc, deals_doc)
    (out_dir / "04_blind_revolver_and_takeout_template.json").write_text(
        json.dumps(blind_tpl, indent=2) + "\n", encoding="utf-8"
    )

    # 05_full_sec_filings/ + 05_all_sec_filings_combined.txt
    sec_dir = out_dir / "05_full_sec_filings"
    sec_dir.mkdir()
    combined_parts: list[str] = [
        "# Full Cached Primary SEC EDGAR Filings — Powered-Shell Model Stage 4 Red-Team Corpus",
        "# Note: Includes full cleaned text of cached Form 8-K / 10-Q credit-agreement & note filings.",
        "",
    ]
    filings_included: list[str] = []
    filings_missing: list[str] = []
    for fname in MODEL_SEC_FILING_FILES:
        src = CACHE_DIR / fname
        if not src.exists():
            filings_missing.append(fname)
            continue
        shutil.copy2(src, sec_dir / fname)
        filings_included.append(fname)
        txt = src.read_text(encoding="utf-8", errors="replace").strip()
        combined_parts.append("=" * 92)
        combined_parts.append(f"FILING FILE: {fname} ({len(txt):,} chars)")
        combined_parts.append("=" * 92)
        combined_parts.append(txt)
        combined_parts.append("")
    (out_dir / "05_all_sec_filings_combined.txt").write_text("\n".join(combined_parts), encoding="utf-8")

    # 06_regulatory_primary_extracts.txt
    reg_txt = _extract_regulatory_sources(CACHE_DIR)
    reg_meta_lines = [
        "",
        "=" * 92,
        "ALL 6 MODELED UTILITY TARIFF JURISDICTIONS — PRIMARY SOURCE LINKS & METADATA",
        "=" * 92,
    ]
    for j in mps.JURISDICTION_META:
        reg_meta_lines.append(
            f"- {j['id']} | {j['fullName']} | {j['regulator']} {j['docket']} | {j['legalStatus']} | "
            f"Threshold: {j['thresholdMw']} MW | {j['sourceName']} -> {j['sourceUrl']}"
        )
    (out_dir / "06_regulatory_primary_extracts.txt").write_text(
        reg_txt + "\n".join(reg_meta_lines) + "\n", encoding="utf-8"
    )

    # 07_input_datasets/
    ds_dir = out_dir / "07_input_datasets"
    ds_dir.mkdir()
    for rel in ("data/dc_loans_comps.json", "data/credit_deals.json"):
        src = ROOT_DIR / rel
        shutil.copy2(src, ds_dir / src.name)

    # MANIFEST.json
    file_entries: list[dict[str, Any]] = []
    for p in sorted(out_dir.rglob("*")):
        if p.is_file():
            file_entries.append(
                {
                    "path": p.relative_to(out_dir).as_posix(),
                    "bytes": p.stat().st_size,
                    "sha256": _sha256(p),
                }
            )
    manifest = {
        "bundleType": "stage4_cross_model_redteam_powered_shell_model",
        "modelVersion": "2.2",
        "cached10QCovNote": "Full Q3 2026 10-Q text included in cache for IRM, HUT, and WULF; other issuers include Form 8-K filings only.",
        "instructionBlindnessLeaks": len(leaks),
        "verificationOverallPassed": verif_report["overallPassed"],
        "secFilingsIncludedCount": len(filings_included),
        "secFilingsMissing": filings_missing,
        "totalFiles": len(file_entries),
        "totalBytes": sum(x["bytes"] for x in file_entries),
        "files": file_entries,
    }
    (out_dir / "MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    zip_path: Path | None = None
    if make_zip:
        zip_path = out_dir.parent / f"{out_dir.name}.zip"
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for p in sorted(out_dir.rglob("*")):
                if p.is_file():
                    zf.write(p, arcname=f"{out_dir.name}/{p.relative_to(out_dir).as_posix()}")
        manifest["zipPath"] = str(zip_path)
        manifest["zipBytes"] = zip_path.stat().st_size

    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build Stage 4 cross-model red-team bundle for the Powered-Shell Model.")
    parser.add_argument(
        "--out-dir",
        default=str(ROOT_DIR / ".cache" / "redteam_bundle_powered_shell_model"),
        help="Output bundle directory (default: .cache/redteam_bundle_powered_shell_model)",
    )
    parser.add_argument("--no-zip", action="store_true", help="Skip creating companion .zip archive")
    args = parser.parse_args(argv)

    manifest = build_bundle(Path(args.out_dir), make_zip=not args.no_zip)
    print(f"Stage 4 Red-Team Bundle built: {args.out_dir}")
    print(f"  Pass A Blindness Gate: PASS ({manifest['instructionBlindnessLeaks']} leaks)")
    print(f"  Model Verification Gate: {'PASS' if manifest['verificationOverallPassed'] else 'FAIL'}")
    print(f"  SEC Filings Packaged: {manifest['secFilingsIncludedCount']} (missing: {len(manifest['secFilingsMissing'])})")
    print(f"  Total Files: {manifest['totalFiles']} ({manifest['totalBytes']:,} bytes)")
    if manifest.get("zipPath"):
        print(f"  ZIP Archive: {manifest['zipPath']} ({manifest['zipBytes']:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
