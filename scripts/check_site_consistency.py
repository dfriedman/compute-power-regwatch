#!/usr/bin/env python3
"""
Cross-File Site Consistency & Accuracy Invariant Engine for Compute & Power RegWatch.
Python 3.11 standard library only.

Enforces cross-dataset, JS-contract, cache-buster, report-HTML, and date-hygiene invariants
that single-file JSON validation cannot catch:
  1. Credit Tape <-> Issuer Comps parity (revolver initial spreads, HY REIT handling, EUR FX citations, convertible labels).
  2. Calculator <-> Tariff Matrix <-> Hub Scorecard parity (thresholds, docket IDs, AEP Ohio 50% / A-/A3 rule alignment).
  3. Agencies schema <-> JS property dereference contract (blocks agencyInfo.fullName -> undefined bugs).
  4. Unified ES-module & CSS ?v= cache-buster lock (blocks dual-instance JS module bugs).
  5. Deadline title quality & stale past-date docket status detection.
  6. Published Reports HTML <-> data/research.json structural parity (authorship disclosure, tabindex=0 on table wraps, explainer link, Brief/Dossier toggle, datasetAsOf).
  7. Scenario card live-dataset reference integrity.

Usage:
  python scripts/check_site_consistency.py
  python scripts/check_site_consistency.py --json
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
ASSET_VER_RE = re.compile(r"(?:^|[\"'/])([A-Za-z0-9_.-]+\.(?:js|css))\?v=([0-9]{8}[a-z]?)")
AGENCY_PROP_RE = re.compile(r"\bagencyInfo\.([A-Za-z_][A-Za-z0-9_]*)\b")
BARE_DEADLINE_TITLES = {
    "effective date",
    "comment deadline",
    "comments due",
    "reply comments due",
    "commitment termination date",
    "facility maturity date",
    "maturity date",
    "filing deadline",
    "hearing date",
    "open meeting",
}
MONTH_MAP = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}
STATUS_DATE_RE = re.compile(
    r"\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|"
    r"Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
    r"\.?\s+(\d{1,2}),\s+(20\d{2})\b",
    re.IGNORECASE,
)
UPCOMING_STATUS_HINT_RE = re.compile(
    r"\b(open\s+until|closes\s+on|due\s+(?:by|on)?|scheduled\s+for|set\s+for|"
    r"vote\s+scheduled|opens\s+on|window\s+open|bidding\s+open|comment\s+period\s+open)\b",
    re.IGNORECASE,
)
PAST_STATUS_QUALIFIER_RE = re.compile(
    r"\b(closed|concluded|passed|unverified|approved|adopted|effective|eff\.|"
    r"issued|filed|completed|ended|released|ordered|decided|final|extended|postponed)\b",
    re.IGNORECASE,
)


def _load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def check_credit_comps_parity(repo_root: Path) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    deals_path = repo_root / "data" / "credit_deals.json"
    comps_path = repo_root / "data" / "dc_loans_comps.json"
    credit_js_path = repo_root / "js" / "credit_tape.js"
    if not deals_path.exists():
        return errors, warnings

    deals = _load_json(deals_path).get("deals") or []
    comps_by_ticker: dict[str, dict[str, Any]] = {}
    if comps_path.exists():
        for iss in _load_json(comps_path).get("issuers") or []:
            tk = str(iss.get("ticker") or "").upper()
            if tk:
                comps_by_ticker[tk] = iss

    # 1. Revolver initial spread parity between credit_deals.json and dc_loans_comps.json
    for d in deals:
        did = d.get("id", "?")
        tk = str(d.get("ticker") or "").upper()
        if d.get("instrument_type") == "revolver" and d.get("spread_bps_initial") is not None and tk in comps_by_ticker:
            comp = comps_by_ticker[tk]
            comp_init = comp.get("revolverInitSpreadBps")
            comp_lbl = str(comp.get("revolverSpreadLabel") or "")
            if comp_init is None:
                errors.append(
                    f"credit_comps_parity ({tk}): credit_deals '{did}' discloses initial revolver spread "
                    f"{d['spread_bps_initial']} bps, but dc_loans_comps.json has revolverInitSpreadBps=null ('{comp_lbl}')."
                )
            elif abs(float(comp_init) - float(d["spread_bps_initial"])) > 0.5:
                errors.append(
                    f"credit_comps_parity ({tk}): revolver initial spread mismatch — credit_deals '{did}' has "
                    f"{d['spread_bps_initial']} bps vs dc_loans_comps.json {comp_init} bps."
                )

        # 2. Convertible label consistency
        if d.get("instrument_type") == "convertible" and d.get("collateralType") == "Corporate / Unsecured":
            inst_lbl = str(d.get("instrumentType") or "")
            if re.search(r"\bsecured\b", inst_lbl, re.IGNORECASE) and not re.search(r"\bunsecured\b", inst_lbl, re.IGNORECASE):
                errors.append(
                    f"credit_deals ({did}): unsecured convertible has contradictory instrumentType '{inst_lbl}'."
                )

        # 3. Non-USD deals must document their FX conversion rate in collateralSummary
        cur = str(d.get("currency") or "USD").upper()
        if cur != "USD":
            csum = str(d.get("collateralSummary") or "")
            if not re.search(r"\b(ecb|rate|fx|equiv\.\s*at)\b", csum, re.IGNORECASE):
                errors.append(
                    f"credit_deals ({did}): non-USD ({cur}) deal missing explicit FX conversion rate citation in collateralSummary."
                )

    # 4. HY REIT handling in js/credit_tape.js matches dc_loans_comps.json cohorts
    if credit_js_path.exists() and comps_by_ticker:
        cjs = credit_js_path.read_text(encoding="utf-8")
        for tk, comp in comps_by_ticker.items():
            if "HY" in str(comp.get("cohort") or "").upper() and "REIT" in str(comp.get("cohort") or "").upper():
                if f'"{tk}"' not in cjs and f"'{tk}'" not in cjs:
                    errors.append(
                        f"credit_comps_parity ({tk}): dc_loans_comps.json classifies {tk} as '{comp.get('cohort')}', "
                        f"but js/credit_tape.js does not explicitly handle {tk} as non-IG."
                    )

    return errors, warnings


def check_tariff_calculator_parity(repo_root: Path) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    calc_path = repo_root / "js" / "calculator.js"
    matrix_path = repo_root / "data" / "matrix.json"
    dockets_path = repo_root / "data" / "dockets.json"
    signals_path = repo_root / "data" / "market_signals.json"
    if not (calc_path.exists() and matrix_path.exists() and dockets_path.exists()):
        return errors, warnings

    calc_text = calc_path.read_text(encoding="utf-8")
    matrix_doc = _load_json(matrix_path)
    dockets_doc = _load_json(dockets_path)
    docket_ids = {d.get("id") for d in dockets_doc.get("dockets") or [] if d.get("id")}
    tariffs_by_docket = {
        r.get("docketId"): r for r in (matrix_doc.get("powerTariffsMatrix") or []) if r.get("docketId")
    }

    # Parse JURISDICTION_MODELS blocks from js/calculator.js
    jm_start = calc_text.find("export const JURISDICTION_MODELS")
    jm_end = calc_text.find("export const DEFAULT_INPUTS")
    jm_block = calc_text[jm_start:jm_end] if jm_start != -1 and jm_end != -1 else ""
    model_blocks = re.findall(r"\{[^{}]*?\bdocketId:\s*\"([^\"]+)\"[^{}]*?\}", jm_block, re.S)
    for m in re.finditer(r"\{([^{}]*?\bdocketId:\s*\"([^\"]+)\"[^{}]*?)\}", jm_block, re.S):
        body = m.group(1)
        did = m.group(2)
        id_m = re.search(r'\bid:\s*"([^"]+)"', body)
        thr_m = re.search(r"\bthresholdMw:\s*(\d+(?:\.\d+)?)", body)
        jur_id = id_m.group(1) if id_m else did

        if did not in docket_ids:
            errors.append(f"calculator_parity ({jur_id}): docketId '{did}' missing from data/dockets.json.")
        if did not in tariffs_by_docket:
            errors.append(f"calculator_parity ({jur_id}): docketId '{did}' missing from data/matrix.json powerTariffsMatrix.")
        elif thr_m:
            thr_str = thr_m.group(1)
            row_thr = str(tariffs_by_docket[did].get("thresholdMw") or "")
            if thr_str not in row_thr:
                errors.append(
                    f"calculator_parity ({jur_id}): calculator thresholdMw={thr_str} not reflected in "
                    f"matrix.json powerTariffsMatrix thresholdMw='{row_thr}'."
                )

    # AEP Ohio Schedule DCT 50% / A-/A3 cross-file invariant
    oh_tariff = tariffs_by_docket.get("oh-puco-24-0508-aep-datacenter-tariff")
    if oh_tariff:
        min_dem = str(oh_tariff.get("minimumDemand") or "")
        if "50%" not in min_dem or "A-/A3" not in min_dem:
            errors.append("tariff_parity (oh_aep): matrix.json AEP Ohio row must state 50% collateral and A-/A3 gate.")
    if "50% of total minimum charges" not in calc_text or "A-/A3" not in calc_text:
        errors.append("tariff_parity (oh_aep): js/calculator.js must state AEP Ohio 50% collateral and A-/A3 gate.")
    if signals_path.exists():
        sigs = _load_json(signals_path)
        for hub in sigs.get("sitingScorecard") or []:
            if hub.get("docketId") == "oh-puco-24-0508-aep-datacenter-tariff":
                col_txt = str(hub.get("collateralFriction") or "")
                if "50%" not in col_txt or "A-/A3" not in col_txt:
                    errors.append(
                        f"tariff_parity (oh_aep): market_signals.json Central Ohio sitingScorecard collateralFriction "
                        f"'{col_txt}' must reflect 50% full-term minimum-charge collateral and A-/A3 gate."
                    )

    return errors, warnings


def check_agency_js_contract(repo_root: Path) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    agencies_path = repo_root / "data" / "agencies.json"
    js_dir = repo_root / "js"
    if not (agencies_path.exists() and js_dir.exists()):
        return errors, warnings

    agencies = _load_json(agencies_path).get("agencies") or []
    valid_keys: set[str] = set()
    for a in agencies:
        if isinstance(a, dict):
            valid_keys.update(a.keys())
    if not valid_keys:
        return errors, warnings

    for js_file in sorted(js_dir.glob("*.js")):
        txt = js_file.read_text(encoding="utf-8")
        for m in AGENCY_PROP_RE.finditer(txt):
            prop = m.group(1)
            if prop not in valid_keys:
                errors.append(
                    f"agency_contract ({js_file.name}): accesses 'agencyInfo.{prop}', which does not exist in "
                    f"data/agencies.json (valid keys: {sorted(valid_keys)})."
                )
    return errors, warnings


def check_cache_buster_unity(repo_root: Path) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    files_to_scan = [repo_root / "index.html"]
    js_dir = repo_root / "js"
    if js_dir.exists():
        files_to_scan.extend(sorted(js_dir.glob("*.js")))

    versions_by_asset: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    for fpath in files_to_scan:
        if not fpath.exists():
            continue
        txt = fpath.read_text(encoding="utf-8")
        rel = fpath.relative_to(repo_root).as_posix()
        for m in ASSET_VER_RE.finditer(txt):
            asset, ver = m.group(1), m.group(2)
            versions_by_asset[asset][ver].append(rel)

    for asset, ver_map in sorted(versions_by_asset.items()):
        if len(ver_map) > 1:
            detail = ", ".join(f"{v} ({len(refs)} ref(s) e.g. {refs[0]})" for v, refs in sorted(ver_map.items()))
            errors.append(
                f"cache_buster_skew ({asset}): referenced with multiple ?v= versions: {detail}. "
                f"Run 'python scripts/sync_site.py --bump-version' to unify."
            )
    return errors, warnings


def check_deadline_and_docket_hygiene(
    repo_root: Path,
    reference_date: dt.date | None = None,
) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    today = reference_date or dt.date.today()

    deadlines_path = repo_root / "data" / "deadlines.json"
    if deadlines_path.exists():
        for dl in _load_json(deadlines_path).get("deadlines") or []:
            if dl.get("reviewStatus") == "rejected":
                continue
            dlid = dl.get("id", "?")
            title = str(dl.get("title") or "").strip()
            if title.lower() in BARE_DEADLINE_TITLES:
                errors.append(
                    f"deadline_hygiene ({dlid}): bare generic title '{title}' lacks agency/issuer/docket context."
                )
            if re.search(r"\b[A-Za-z]{1,2}\.{3}$", title) or re.search(r"[A-Za-z]{2,}\.\.\.$", title):
                errors.append(
                    f"deadline_hygiene ({dlid}): title appears truncated mid-word: '{title}'."
                )

    dockets_path = repo_root / "data" / "dockets.json"
    if dockets_path.exists():
        for dk in _load_json(dockets_path).get("dockets") or []:
            did = dk.get("id", "?")
            st = str(dk.get("status") or "").strip()
            if not UPCOMING_STATUS_HINT_RE.search(st):
                continue
            if PAST_STATUS_QUALIFIER_RE.search(st):
                continue
            for m in STATUS_DATE_RE.finditer(st):
                mon = MONTH_MAP.get(m.group(1).lower())
                day = int(m.group(2))
                yr = int(m.group(3))
                if not mon:
                    continue
                try:
                    parsed = dt.date(yr, mon, day)
                except ValueError:
                    continue
                if parsed < today:
                    errors.append(
                        f"docket_freshness ({did}): status '{st}' describes an open/upcoming date ({parsed.isoformat()}) "
                        f"that is strictly before {today.isoformat()} without a closed/post-date qualifier."
                    )
    return errors, warnings


def check_reports_and_scenarios_parity(repo_root: Path) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    research_path = repo_root / "data" / "research.json"
    deals_path = repo_root / "data" / "credit_deals.json"
    if not research_path.exists():
        return errors, warnings

    res_doc = _load_json(research_path)
    deals_by_id: dict[str, dict[str, Any]] = {}
    if deals_path.exists():
        for d in _load_json(deals_path).get("deals") or []:
            if d.get("id"):
                deals_by_id[d["id"]] = d

    for rep in res_doc.get("reports") or []:
        if rep.get("visibility") == "hidden" or rep.get("status") != "published":
            continue
        rid = rep.get("id", "?")
        as_of = rep.get("datasetAsOf")
        if not isinstance(as_of, str) or not ISO_DATE_RE.match(as_of):
            errors.append(f"report_parity ({rid}): published report requires ISO datasetAsOf date (YYYY-MM-DD).")

        rel_path = rep.get("reportPath")
        if not isinstance(rel_path, str):
            continue
        html_path = repo_root / rel_path
        if not html_path.exists():
            errors.append(f"report_parity ({rid}): missing HTML file '{rel_path}'.")
            continue
        html = html_path.read_text(encoding="utf-8", errors="ignore")

        if "verification_harness_explainer.md" not in html:
            errors.append(f"report_parity ({rid}): '{rel_path}' missing verification_harness_explainer.md link.")
        if not rep.get("singleEdition") and 'id="mode-btn-dossier"' not in html:
            errors.append(f"report_parity ({rid}): '{rel_path}' missing Executive Brief / Full Institutional Dossier toggle (#mode-btn-dossier).")
        if not re.search(r"ai-drafted|drafted\s+with\s+ai|ai\s+assistance|ai-assisted", html, re.IGNORECASE):
            errors.append(f"report_parity ({rid}): '{rel_path}' missing AI-drafted + human-reviewed authorship disclosure.")

        for m in re.finditer(r"<div\b[^>]*class=\"[^\"]*\breport-table-wrap\b[^\"]*\"[^>]*>", html, re.IGNORECASE):
            tag = m.group(0)
            if 'tabindex="0"' not in tag and "tabindex='0'" not in tag:
                errors.append(
                    f"report_a11y ({rid}): '{rel_path}' has a .report-table-wrap missing tabindex=\"0\" (triggers axe scrollable-region-focusable)."
                )
                break

    for memo in res_doc.get("memos") or []:
        if memo.get("visibility") == "hidden":
            continue
        mid = memo.get("id", "?")
        cutoff = memo.get("datasetAsOf")
        if cutoff is not None and (not isinstance(cutoff, str) or not ISO_DATE_RE.match(cutoff)):
            errors.append(f"scenario_parity ({mid}): datasetAsOf '{cutoff}' must be YYYY-MM-DD.")
        refs = memo.get("sourceDatasetRefs")
        if isinstance(refs, dict):
            for deal_id in refs.get("creditDealIds") or []:
                if deal_id not in deals_by_id:
                    errors.append(f"scenario_parity ({mid}): dangling sourceDatasetRefs.creditDealIds '{deal_id}'.")
                elif isinstance(cutoff, str) and ISO_DATE_RE.match(cutoff):
                    d_date = str(deals_by_id[deal_id].get("date") or "")
                    if d_date > cutoff:
                        warnings.append(
                            f"scenario_drift ({mid}): referenced deal '{deal_id}' has filing date {d_date} > scenario datasetAsOf {cutoff}."
                        )

    return errors, warnings


def check_financial_model_harness_parity(repo_root: Path) -> tuple[list[str], list[str]]:
    """Verify Financial Model Verification Harness docs exist and are linked in live model UIs and About/Methodology."""
    errors: list[str] = []
    warnings: list[str] = []

    checklist = repo_root / "docs" / "MODEL_AUDIT_CHECKLIST.md"
    explainer = repo_root / "docs" / "model_verification_harness_explainer.md"
    if not checklist.exists():
        errors.append("model_harness: missing docs/MODEL_AUDIT_CHECKLIST.md.")
    if not explainer.exists():
        errors.append("model_harness: missing docs/model_verification_harness_explainer.md.")

    for ui_rel in ("js/powered_shell_ui.js",):
        ui_path = repo_root / ui_rel
        if not ui_path.exists():
            errors.append(f"model_harness: missing model UI file '{ui_rel}'.")
            continue
        ui_text = ui_path.read_text(encoding="utf-8", errors="ignore")
        if "model_verification_harness_explainer.md" not in ui_text:
            errors.append(f"model_harness: '{ui_rel}' missing model_verification_harness_explainer.md link.")

    render_path = repo_root / "js" / "render.js"
    if render_path.exists():
        render_text = render_path.read_text(encoding="utf-8", errors="ignore")
        if "model_verification_harness_explainer.md" not in render_text:
            errors.append("model_harness: 'js/render.js' missing model_verification_harness_explainer.md link in About/Open Data.")
        if "verification_harness_explainer.md" not in render_text:
            errors.append("model_harness: 'js/render.js' missing verification_harness_explainer.md link in About/Open Data.")

    return errors, warnings


def run_consistency_checks(
    repo_root: Path = ROOT_DIR,
    reference_date: dt.date | None = None,
) -> tuple[list[str], list[str]]:
    all_errors: list[str] = []
    all_warnings: list[str] = []
    checks = [
        check_credit_comps_parity(repo_root),
        check_tariff_calculator_parity(repo_root),
        check_agency_js_contract(repo_root),
        check_cache_buster_unity(repo_root),
        check_deadline_and_docket_hygiene(repo_root, reference_date=reference_date),
        check_reports_and_scenarios_parity(repo_root),
        check_financial_model_harness_parity(repo_root),
    ]
    for errs, warns in checks:
        all_errors.extend(errs)
        all_warnings.extend(warns)
    return all_errors, all_warnings


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run cross-file consistency and accuracy invariant checks.")
    parser.add_argument("--repo-root", type=Path, default=ROOT_DIR)
    parser.add_argument("--json", action="store_true", dest="as_json")
    args = parser.parse_args(argv)

    errors, warnings = run_consistency_checks(args.repo_root)
    if args.as_json:
        print(json.dumps({"passed": not errors, "errors": errors, "warnings": warnings}, indent=2))
    else:
        for w in warnings:
            print(f"WARNING: {w}", file=sys.stderr)
        if errors:
            print(f"Consistency check FAILED with {len(errors)} error(s):", file=sys.stderr)
            for e in errors:
                print(f"  - {e}", file=sys.stderr)
            return 1
        print(f"Consistency check PASSED (0 error(s), {len(warnings)} warning(s)).")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
