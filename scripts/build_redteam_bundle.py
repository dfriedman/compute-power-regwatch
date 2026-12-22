#!/usr/bin/env python3
"""
Stage 4 Full-Source Red-Team Bundle Packager for Compute & Power RegWatch.

Closes the "red team only sees cherry-picked quotes" gap: packages the FULL
saved primary SEC filings (+ exhibits) and primary regulatory document extracts
alongside the blind extraction template, linted draft report, analysis packet,
and quote/value audit log so an independent second model can detect omissions
as well as errors.

Usage:
    python scripts/build_redteam_bundle.py \
        --report path/to/ai_credit_grid_risk_report.md \
        --out-dir path/to/redteam_bundle
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.analyze_credit_tape import analyze_credit_tape
from scripts.audit_quotes import DEFAULT_CACHE_DIR, audit_credit_deals
from scripts.check_parity_matrix import check_parity_matrix, render_parity_markdown
from scripts.check_report_numbers import check_report_numbers
from scripts.diff_extractions import build_blind_template
from scripts.lint_report import lint_markdown_report

DATA_DIR = ROOT_DIR / "data"

# v2.6 Pass A Blindness Guard: 00_REDTEAM_INSTRUCTIONS.md must never leak target dollar/MW/GW/bps values
INSTRUCTION_LEAK_RE = re.compile(
    r"(?:\$\s*\d[\d,]*(?:\.\d+)?\s*(?:B|M|k|billion|million)\b|"
    r"\b\d[\d,]*(?:\.\d+)?\s*(?:MW|GW|MVA|bps)\b)",
    re.IGNORECASE,
)


def check_instructions_blindness(instructions_text: str) -> list[dict[str, Any]]:
    """Flag leaked quantitative target answers inside Pass A red-team instructions."""
    leaks: list[dict[str, Any]] = []
    for line_no, line in enumerate(instructions_text.splitlines(), start=1):
        for m in INSTRUCTION_LEAK_RE.finditer(line):
            leaks.append(
                {
                    "line": line_no,
                    "token": m.group(0),
                    "detail": f"Red-team instructions leak quantitative target '{m.group(0)}' prior to Pass A blind extraction.",
                }
            )
    return leaks

REDTEAM_INSTRUCTIONS = """# Stage 4 Independent Red-Team & Dual-Extraction Audit Instructions

You are acting as an **independent, adversarial institutional credit & regulatory auditor**.
This bundle gives you the **FULL saved primary SEC filings** and **primary regulatory extracts** — not just the drafter's selected quotes — specifically so you can catch **omissions** as well as errors.

## Files Included in This Bundle
1. `05_all_17_sec_filings_full.txt` (and individual files in `05_full_sec_filings/`): Full cleaned text of all 17 primary SEC EDGAR filings (+ Nebius Form 6-K Exhibit 99.1 + Core Scientific 2025 10-K facility-location table).
2. `06_regulatory_primary_extracts.txt`: Primary-source extracts from Dominion's Nov 25, 2025 Final Order (p. 25), Dominion's Oct 14, 2026 SCC-Accepted Compliance Tariff (`8f5h01!.PDF`, Sec. XXVII.D pp. 2–6 & Schedule GS-5), ERCOT Batch Zero Cover Letter (PUCT Project No. 59142, pp. 1–3), Texas `16 TAC §25.194` operative text, BPA Dec 16–17 Workshop slides, and Federal Register API notices for NERC `RD27-3-000` & SPP `EL26-68-000`.
3. `04_blind_extraction_template.json`: Completely blank JSON schema (zero pre-filled values from Model A).
4. `01_draft_report.md`: Model A's draft report (mechanically linted for causal language & Claim IDs; see `07_report_lint_result.json`).
5. `02_analysis_packet.json`: Pure-code arithmetic packet computed from Model A's dataset.
6. `03_quote_audit_report.json`: Stage 1 mechanical quote + numeric value-consistency log AND `descriptive_confirmation_queue`.

---

## Mandatory 3-Pass Audit Protocol

### Pass A — Blind Independent Extraction (Catch Omissions!)
**BEFORE** reading `01_draft_report.md` or `03_quote_audit_report.json`, populate `04_blind_extraction_template.json` strictly from `05_all_17_sec_filings_full.txt`.
- Leave undisclosed fields as `null` / `"undisclosed"` / `"not_stated"` / `[]`.
- Return the completed JSON so the operator can run:
  `python scripts/diff_extractions.py --primary data/credit_deals.json --secondary claude_extraction.json`
  Any `OMISSION_PRIMARY` or `VALUE_CONFLICT` automatically flags what Model A missed or misread.

### Pass B — Descriptive & Categorical Confirmation
Inspect `descriptive_confirmation_queue` inside `03_quote_audit_report.json` against the **full** filing text in `05_all_17_sec_filings_full.txt`. Confirm whether each deal's `instrument_type`, `collateralType`, `tenant_disclosure`, `tenant_name`, `parent_guarantee`, `benchmark`, `grid_region`, and `min_dscr` accurately reflect the full filing (and flag any omitted covenants, guarantees, options, escrows, or site locations).

### Pass C — Full-Source Adversarial Audit of `01_draft_report.md`
Audit `01_draft_report.md` ruthlessly against `05_all_17_sec_filings_full.txt`, `06_regulatory_primary_extracts.txt`, and `02_analysis_packet.json`:
1. **Omission Check (Claim-Level & Exhibits):** For every headline claim, comparison, or "open question" in the draft, ask explicitly: *What in the cited filings—including attached exhibits (e.g., Exhibit 99.1 press releases, credit ratings, customer-tier disclosures) and full covenant/escrow/redemption clauses—bears directly on the claim and is not in the report?* Flag every material omission that resolves, qualifies, or reverses the draft's reading.
2. **Value & Directionality Check:** Confirm every numeric figure and every qualitative direction (e.g., whether a lower DSCR or limited guarantee is looser/weaker for lenders).
3. **Causal & Framing Check:** Even where causal sentences carry a `[Q:...]` Claim ID or sit in a Hypothesis block, verify that cited quotes actually establish the causal link claimed — and flag any subtle overclaiming.
4. **Unit & Currency Integrity:** Confirm strict separation of `IT MW` vs. `utility MW` vs. `MVA`, `$/MW` vs. `$/MVA`, `USD` vs. `EUR`, and convertible coupons vs. straight-debt yields.
5. **Jurisdiction & Effective-Date Alignment:** Confirm no regulatory rule is improperly linked across mismatched jurisdictions or pre-effective dates.
6. **Pass / Revise Verdict:** List every confirmed error, omission, or framing defect grouped by severity, and give a clear **PASS** or **REVISE** verdict.
"""


def _extract_corz_10k_sites(cache_dir: Path) -> str:
    p = cache_dir / "corz-10k.txt"
    if not p.exists():
        return ""
    txt = p.read_text(encoding="utf-8", errors="replace")
    snippets: list[str] = []
    for city in ("Dalton", "Marble", "Muskogee", "Denton", "Austin", "Pecos"):
        m = re.search(city + r".{0,220}", txt)
        if m:
            snippets.append(f"- {city}: {m.group(0)}")
    if not snippets:
        return ""
    return (
        "==========================================================================================\n"
        "SUPPLEMENTAL SEC FILING: Core Scientific 2025 Form 10-K Facility Locations Excerpt\n"
        "URL: https://www.sec.gov/Archives/edgar/data/1839341/000162828026013305/core-20251231.htm\n"
        "==========================================================================================\n"
        + "\n".join(snippets)
        + "\n"
    )


def _extract_regulatory_sources(cache_dir: Path) -> str:
    """Build primary regulatory text extracts from cached PDFs/HTMLs/JSONs."""
    parts: list[str] = [
        "# Primary Regulatory Source Extracts (For Stage 4 Red-Team Audit)",
        "",
    ]

    # Try pdfplumber if installed; gracefully degrade if running in a minimal CI container without PDFs
    try:
        import pdfplumber  # type: ignore
    except Exception:
        pdfplumber = None

    def append_pdf_pages(fname: str, title: str, url: str, page_nums: list[int]) -> None:
        p = cache_dir / fname
        if not p.exists() or pdfplumber is None:
            return
        parts.append("=" * 90)
        parts.append(f"SOURCE: {title}")
        parts.append(f"URL: {url}")
        parts.append("=" * 90)
        with pdfplumber.open(p) as pdf:
            for pg in page_nums:
                if 1 <= pg <= len(pdf.pages):
                    parts.append(f"\n--- PAGE {pg} ---")
                    parts.append((pdf.pages[pg - 1].extract_text() or "").strip())
        parts.append("")

    append_pdf_pages(
        "va-dominion-final-order-2025-11-25.pdf",
        "Virginia SCC Final Order, Case No. PUR-2025-00058 (Nov 25, 2025)",
        "https://npr.brightspotcdn.com/b6/ac/706130b64d2b8eee6a9832b97e48/20251125-virginiascc-dominionenergyruling.pdf",
        [25],
    )
    append_pdf_pages(
        "va-dominion-compliance-tariff.pdf",
        "Dominion Energy Virginia Compliance Tariff (Filed Oct 5, 2026; Accepted by VA SCC Oct 14, 2026; Sec. XXVII & Schedule GS-5)",
        "https://www.scc.virginia.gov/docketsearch/DOCS/8f5h01%21.PDF",
        [2, 4, 5, 6, 165, 172],
    )
    append_pdf_pages(
        "ercot-batch-zero-cover.pdf",
        "ERCOT Batch Zero Verification & Audit Report Cover Letter (PUCT Project No. 59142, Dec 10, 2026)",
        "https://www.ercot.com/files/docs/2026/12/10/Cover-Letter-for-PUC-Filing-of-Batch-Zero-Eligibility-Verification-and-Audit-Report.pdf",
        [1, 2, 3],
    )
    append_pdf_pages(
        "bpa-dec16-workshop.pdf",
        "BPA BP/TC-27R Pre-Proceeding Workshop Presentation (Dec 16-17, 2026)",
        "https://www.bpa.gov/-/media/Aep/transmission/grid-access-transformation/Dec16-17-Workshop-Presentation.pdf",
        [1, 2, 10, 20, 21, 24, 28, 29, 36, 38],
    )

    tx_p = cache_dir / "tx-16tac-25-194.html.txt"
    if tx_p.exists():
        tx_txt = tx_p.read_text(encoding="utf-8", errors="replace")
        pos = tx_txt.rfind("§25.194.")
        if pos != -1:
            parts.append("=" * 90)
            parts.append("SOURCE: Texas Adopted Rule 16 TAC §25.194 (PUCT Project No. 58481, Effective Oct 8, 2026)")
            parts.append("URL: https://www.sos.texas.gov/sites/default/files/register/issue-edd7a0be-2026-10-02/html/October22026/Adopted%20Rules/16.ECONOMIC%20REGULATION.html#66")
            parts.append("=" * 90)
            parts.append(tx_txt[pos : pos + 28000])
            parts.append("")

    for docnum, title in (
        ("2026-23672", "Federal Register Notice: NERC RD27-3-000 (Nov 20, 2026)"),
        ("2026-12704", "Federal Register Notice: FERC SPP EL26-68-000 (Jun 24, 2026)"),
    ):
        fp = cache_dir / f"fr-{docnum}-body.txt"
        if fp.exists():
            parts.append("=" * 90)
            parts.append(f"SOURCE: {title}")
            parts.append(f"URL: https://www.federalregister.gov/api/v1/documents/{docnum}.json")
            parts.append("=" * 90)
            txt = fp.read_text(encoding="utf-8", errors="replace")
            if "RD27" in txt:
                idx = txt.find("RD27")
                parts.append(txt[max(0, idx - 300) : idx + 1500])
            else:
                parts.append(txt[:3500])
            parts.append("")

    return "\n".join(parts)


def build_redteam_bundle(
    *,
    report_path: Path,
    out_dir: Path,
    deals_path: Path = DATA_DIR / "credit_deals.json",
    cache_dir: Path = DEFAULT_CACHE_DIR,
    strict_lint: bool = True,
    parity_matrix_path: Path | None = None,
) -> dict[str, Any]:
    """Assemble a complete Stage 4 Red-Team Bundle with full raw primary sources."""
    deals_doc = json.loads(deals_path.read_text(encoding="utf-8"))
    report_text = report_path.read_text(encoding="utf-8")

    quote_report = audit_credit_deals(deals_doc, cache_dir=cache_dir, fetch=False)
    analysis_packet = analyze_credit_tape(deals_doc)
    blind_template = build_blind_template(deals_doc)
    lint_result = lint_markdown_report(report_text, deals_doc, published=False)
    number_check = check_report_numbers(report_text, analysis_packet, deals_doc)
    parity_audit: dict[str, Any] | None = None
    if parity_matrix_path is not None:
        parity_doc = json.loads(parity_matrix_path.read_text(encoding="utf-8"))
        parity_audit = check_parity_matrix(parity_doc, deals_doc=deals_doc)

    out_dir.mkdir(parents=True, exist_ok=True)
    sec_dir = out_dir / "05_full_sec_filings"
    sec_dir.mkdir(parents=True, exist_ok=True)

    (out_dir / "00_REDTEAM_INSTRUCTIONS.md").write_text(REDTEAM_INSTRUCTIONS, encoding="utf-8")
    shutil.copy2(report_path, out_dir / "01_draft_report.md")
    (out_dir / "02_analysis_packet.json").write_text(json.dumps(analysis_packet, indent=2) + "\n", encoding="utf-8")
    if parity_matrix_path is not None and parity_audit is not None:
        shutil.copy2(parity_matrix_path, out_dir / "02b_entity_parity_matrix.json")
        (out_dir / "02c_parity_audit.json").write_text(json.dumps(parity_audit, indent=2) + "\n", encoding="utf-8")
        (out_dir / "02d_parity_summary.md").write_text(render_parity_markdown(parity_audit), encoding="utf-8")
    (out_dir / "03_quote_audit_report.json").write_text(json.dumps(quote_report, indent=2) + "\n", encoding="utf-8")
    (out_dir / "04_blind_extraction_template.json").write_text(json.dumps(blind_template, indent=2) + "\n", encoding="utf-8")
    (out_dir / "07_report_lint_result.json").write_text(json.dumps(lint_result, indent=2) + "\n", encoding="utf-8")
    (out_dir / "08_number_check_result.json").write_text(json.dumps(number_check, indent=2) + "\n", encoding="utf-8")

    # Package full saved SEC filings (individual + single concatenated file for easy upload)
    concat_parts: list[str] = []
    packaged_sec_files: list[str] = []
    for deal in deals_doc.get("deals") or []:
        did = deal["id"]
        src_txt = cache_dir / f"{did}.txt"
        if src_txt.exists():
            raw = src_txt.read_text(encoding="utf-8", errors="replace")
            (sec_dir / f"{did}.txt").write_text(raw, encoding="utf-8")
            packaged_sec_files.append(f"{did}.txt")
            # For huge 424B2 prospectus supplements (e.g. Oracle 233 KB), include full front cover + ToC + Risk/Use of Proceeds + Concurrent Offering in concat file, while keeping the complete file in 05_full_sec_filings/
            body_for_concat = raw
            if len(raw) > 40000:
                uop_idx = raw.find("USE OF PROCEEDS")
                uop_snip = raw[uop_idx : uop_idx + 4000] if uop_idx != -1 else ""
                body_for_concat = (
                    raw[:16000]
                    + "\n\n[... PROSPECTUS SUPPLEMENT TRUNCATED IN CONCAT FILE; FULL TEXT IN 05_full_sec_filings/"
                    + f"{did}.txt ...]\n\n"
                    + uop_snip
                )
            concat_parts.append(
                "=" * 90
                + f"\nDEAL ID: {did}\nISSUER: {deal['issuer']} ({deal['ticker']})\n"
                + f"FORM: {deal['formType']} | FILED: {deal['date']}\nURL: {deal['sourceUrl']}\n"
                + "=" * 90
                + "\n"
                + body_for_concat
                + "\n"
            )

        for supp_url in deal.get("supplemental_source_urls") or []:
            fname = supp_url.split("/")[-1]
            supp_cand = cache_dir / f"nebius-6k-{fname}.txt"
            if supp_cand.exists():
                sraw = supp_cand.read_text(encoding="utf-8", errors="replace")
                out_name = f"{did}_supplemental_{fname}.txt"
                (sec_dir / out_name).write_text(sraw, encoding="utf-8")
                packaged_sec_files.append(out_name)
                concat_parts.append(
                    "=" * 90
                    + f"\nSUPPLEMENTAL EXHIBIT FOR: {did}\nURL: {supp_url}\n"
                    + "=" * 90
                    + "\n"
                    + sraw
                    + "\n"
                )

    corz_10k_excerpt = _extract_corz_10k_sites(cache_dir)
    if corz_10k_excerpt:
        (sec_dir / "corz_2025_10k_sites_excerpt.txt").write_text(corz_10k_excerpt, encoding="utf-8")
        packaged_sec_files.append("corz_2025_10k_sites_excerpt.txt")
        concat_parts.append(corz_10k_excerpt)

    (out_dir / "05_all_17_sec_filings_full.txt").write_text("\n".join(concat_parts), encoding="utf-8")

    reg_extracts = _extract_regulatory_sources(cache_dir)
    (out_dir / "06_regulatory_primary_extracts.txt").write_text(reg_extracts, encoding="utf-8")

    instruction_leaks = check_instructions_blindness(REDTEAM_INSTRUCTIONS)
    parity_ok = parity_audit["passed"] if parity_audit is not None else True
    all_gates_ok = (
        quote_report["all_passed"]
        and len(instruction_leaks) == 0
        and (lint_result["passed"] if strict_lint else True)
        and (number_check["passed"] if strict_lint else True)
        and (parity_ok if strict_lint else True)
    )
    manifest = {
        "bundle_dir": str(out_dir),
        "quote_audit_passed": quote_report["all_passed"],
        "quotes_matched": f"{quote_report['passed_quotes']}/{quote_report['total_quotes']}",
        "value_checks_passed": f"{quote_report['passed_value_checks']}/{quote_report['total_value_checks']}",
        "report_lint_passed": lint_result["passed"],
        "uncited_causal_count": lint_result["uncited_causal_count"],
        "number_check_passed": number_check["passed"],
        "unbacked_number_count": number_check["violation_count"],
        "parity_check_passed": parity_ok if parity_audit is not None else None,
        "parity_violation_count": parity_audit["violation_count"] if parity_audit is not None else None,
        "instructions_blindness_passed": len(instruction_leaks) == 0,
        "instruction_leak_count": len(instruction_leaks),
        "sec_files_packaged": len(packaged_sec_files),
        "all_gates_passed": all_gates_ok,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build a Stage 4 Full-Source Red-Team Bundle.")
    parser.add_argument("--report", type=Path, required=True, help="Path to Markdown draft report")
    parser.add_argument("--out-dir", type=Path, required=True, help="Destination directory for the red-team bundle")
    parser.add_argument("--deals", type=Path, default=DATA_DIR / "credit_deals.json", help="Path to credit_deals.json")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_DIR, help="Path to cached primary filings")
    parser.add_argument("--parity-matrix", type=Path, default=None, help="Optional Stage 2.5 entity_parity_matrix.json")
    parser.add_argument("--allow-lint-warnings", action="store_true", help="Exit 0 even if report_lint fails")
    args = parser.parse_args(argv)

    manifest = build_redteam_bundle(
        report_path=args.report,
        out_dir=args.out_dir,
        deals_path=args.deals,
        cache_dir=args.cache_dir,
        strict_lint=not args.allow_lint_warnings,
        parity_matrix_path=args.parity_matrix,
    )
    print(json.dumps(manifest, indent=2))
    return 0 if manifest["all_gates_passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
