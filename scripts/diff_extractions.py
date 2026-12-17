#!/usr/bin/env python3
"""
Dual-Extraction Omission & Conflict Differ for Compute & Power RegWatch.

Closes the primary limitation of quote-locking: a quote check verifies extracted
fields, but cannot detect fields the first model omitted (such as a missed DSCR
covenant or tenant name).

Workflow:
  1. Export a blank extraction template (zero pre-filled values from Model A):
       python scripts/diff_extractions.py --export-blind-template .cache/redteam_bundle/04_blind_extraction_template.json
  2. Have an independent second model (e.g. Claude) populate that JSON strictly
     from the full saved raw SEC filings (never seeing data/credit_deals.json).
  3. Mechanically diff Primary vs. Secondary extractions:
       python scripts/diff_extractions.py --primary data/credit_deals.json --secondary secondary_extraction.json --out diff_report.json

Any disagreement is classified as OMISSION_PRIMARY, OMISSION_SECONDARY, or
VALUE_CONFLICT and forces exit code 1 until reviewed and resolved.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"

DIFF_FIELDS: tuple[str, ...] = (
    "currency",
    "principal_local_m",
    "issue_price",
    "coupon_rate_pct",
    "coupon_frequency",
    "spread_bps_initial",
    "spread_bps_max",
    "benchmark",
    "maturityDate",
    "instrument_type",
    "tenant_name",
    "tenant_rating_disclosed",
    "tenant_disclosure",
    "grid_region",
    "site_locations",
    "it_mw",
    "utility_mw",
    "parent_guarantee",
    "min_dscr",
)

EMPTY_SENTINELS = {None, "", "undisclosed", "not_stated", "not_applicable"}


def _is_empty(val: Any) -> bool:
    if isinstance(val, list):
        return len(val) == 0
    if isinstance(val, str):
        return val.strip().lower() in EMPTY_SENTINELS
    return val is None


def _norm_val(field: str, val: Any) -> Any:
    if _is_empty(val):
        return None
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        return round(float(val), 4)
    if isinstance(val, list):
        return sorted(re.sub(r"\s+", " ", str(x).strip().lower()) for x in val if str(x).strip())
    if isinstance(val, str):
        s = re.sub(r"\s+", " ", val.strip().lower())
        if field == "tenant_name":
            s = re.sub(r"[.,]", "", s)
        return s
    return val


def build_blind_template(deals_doc: dict[str, Any]) -> dict[str, Any]:
    """Emit a blank extraction template with zero pre-filled analytical values from Model A."""
    template_deals = []
    for d in deals_doc.get("deals") or []:
        entry: dict[str, Any] = {
            "id": d["id"],
            "date": d["date"],
            "ticker": d["ticker"],
            "issuer": d["issuer"],
            "formType": d["formType"],
            "sourceUrl": d["sourceUrl"],
            "supplemental_source_urls": d.get("supplemental_source_urls") or [],
        }
        for f in DIFF_FIELDS:
            entry[f] = [] if f == "site_locations" else None
        entry["source_quotes"] = {}
        template_deals.append(entry)

    return {
        "template_type": "blind_independent_extraction",
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "instructions": (
            "Extract every field strictly from the full raw SEC filing text provided in the "
            "red-team bundle (do NOT look at data/credit_deals.json). Leave any field not "
            "explicitly disclosed in the filing as null (or 'undisclosed' / 'not_stated' / []). "
            "Store the exact verbatim quote supporting each populated field in source_quotes."
        ),
        "allowed_enums": {
            "currency": ["USD", "EUR"],
            "tenant_disclosure": ["named", "described", "undisclosed"],
            "instrument_type": [
                "project_notes",
                "term_loan",
                "ddtl",
                "revolver",
                "convertible",
                "corporate_notes",
                "lease_credit_support",
            ],
            "parent_guarantee": [
                "unconditional",
                "limited_bad_acts",
                "limited_other",
                "completion_only",
                "none",
                "not_stated",
            ],
            "benchmark": [
                "term_sofr",
                "daily_compounded_sofr",
                "fixed",
                "floating_other",
                "mixed_fixed_floating",
                "not_applicable",
            ],
        },
        "deals": template_deals,
    }


def diff_extractions(
    primary_doc: dict[str, Any],
    secondary_doc: dict[str, Any],
) -> dict[str, Any]:
    """Mechanically compare Primary and Secondary extractions across all deals and DIFF_FIELDS."""
    p_deals = {d["id"]: d for d in (primary_doc.get("deals") or [])}
    s_deals = {d["id"]: d for d in (secondary_doc.get("deals") or [])}

    all_ids = sorted(set(p_deals) | set(s_deals))
    disagreements: list[dict[str, Any]] = []
    missing_in_secondary: list[str] = []
    missing_in_primary: list[str] = []

    counts = {
        "OMISSION_PRIMARY": 0,
        "OMISSION_SECONDARY": 0,
        "VALUE_CONFLICT": 0,
    }

    for did in all_ids:
        if did not in s_deals:
            missing_in_secondary.append(did)
            continue
        if did not in p_deals:
            missing_in_primary.append(did)
            continue

        pd = p_deals[did]
        sd = s_deals[did]
        for field in DIFF_FIELDS:
            pv = pd.get(field)
            sv = sd.get(field)
            pn = _norm_val(field, pv)
            sn = _norm_val(field, sv)
            if pn == sn:
                continue

            if pn is None and sn is not None:
                kind = "OMISSION_PRIMARY"
            elif pn is not None and sn is None:
                kind = "OMISSION_SECONDARY"
            else:
                kind = "VALUE_CONFLICT"

            counts[kind] += 1
            disagreements.append(
                {
                    "deal_id": did,
                    "ticker": pd.get("ticker") or sd.get("ticker"),
                    "field": field,
                    "kind": kind,
                    "primary_value": pv,
                    "secondary_value": sv,
                    "primary_quote": (pd.get("source_quotes") or {}).get(field),
                    "secondary_quote": (sd.get("source_quotes") or {}).get(field),
                }
            )

    return {
        "compared_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "deals_compared": len(set(p_deals) & set(s_deals)),
        "missing_in_primary": missing_in_primary,
        "missing_in_secondary": missing_in_secondary,
        "summary": counts,
        "total_disagreements": len(disagreements),
        "all_agreed": (
            len(disagreements) == 0
            and len(missing_in_primary) == 0
            and len(missing_in_secondary) == 0
        ),
        "disagreements": disagreements,
    }


def render_diff_markdown(report: dict[str, Any]) -> str:
    lines = [
        "# Dual-Extraction Reconciliation Report",
        "",
        f"- **Deals Compared:** {report['deals_compared']}",
        f"- **Primary Omissions (`OMISSION_PRIMARY`):** {report['summary']['OMISSION_PRIMARY']}",
        f"- **Secondary Omissions (`OMISSION_SECONDARY`):** {report['summary']['OMISSION_SECONDARY']}",
        f"- **Value Conflicts (`VALUE_CONFLICT`):** {report['summary']['VALUE_CONFLICT']}",
        f"- **Status:** {'AGREED (0 disagreements)' if report['all_agreed'] else 'REVIEW REQUIRED'}",
        "",
    ]
    if report["disagreements"]:
        lines.extend(
            [
                "| Deal ID | Ticker | Field | Kind | Primary Value | Secondary Value |",
                "|---|---|---|---|---|---|",
            ]
        )
        for d in report["disagreements"]:
            lines.append(
                f"| `{d['deal_id']}` | {d['ticker']} | `{d['field']}` | **{d['kind']}** | "
                f"`{d['primary_value']}` | `{d['secondary_value']}` |"
            )
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Export blind extraction template or diff two independent extractions.")
    parser.add_argument("--primary", type=Path, default=DATA_DIR / "credit_deals.json", help="Primary extraction JSON")
    parser.add_argument("--secondary", type=Path, default=None, help="Independent second-model extraction JSON")
    parser.add_argument("--export-blind-template", type=Path, default=None, help="Write blank blind-extraction template JSON")
    parser.add_argument("--out", type=Path, default=None, help="Write JSON diff report")
    parser.add_argument("--md-out", type=Path, default=None, help="Write Markdown diff table")
    args = parser.parse_args(argv)

    primary_doc = json.loads(args.primary.read_text(encoding="utf-8"))

    if args.export_blind_template:
        tpl = build_blind_template(primary_doc)
        args.export_blind_template.parent.mkdir(parents=True, exist_ok=True)
        args.export_blind_template.write_text(json.dumps(tpl, indent=2) + "\n", encoding="utf-8")
        print(f"Wrote blind extraction template ({len(tpl['deals'])} deals) -> {args.export_blind_template}")
        if not args.secondary:
            return 0

    if not args.secondary:
        parser.error("Provide --secondary <path> to diff extractions, or --export-blind-template <path>.")

    secondary_doc = json.loads(args.secondary.read_text(encoding="utf-8"))
    report = diff_extractions(primary_doc, secondary_doc)

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    if args.md_out:
        args.md_out.parent.mkdir(parents=True, exist_ok=True)
        args.md_out.write_text(render_diff_markdown(report), encoding="utf-8")

    print(
        f"Dual-Extraction Diff: {report['total_disagreements']} disagreements across "
        f"{report['deals_compared']} deals (OMISSION_PRIMARY={report['summary']['OMISSION_PRIMARY']}, "
        f"OMISSION_SECONDARY={report['summary']['OMISSION_SECONDARY']}, "
        f"VALUE_CONFLICT={report['summary']['VALUE_CONFLICT']})."
    )
    for d in report["disagreements"]:
        print(
            f"  [{d['kind']}] {d['deal_id']} :: {d['field']} | "
            f"primary={d['primary_value']!r} vs secondary={d['secondary_value']!r}"
        )
    return 0 if report["all_agreed"] else 1


if __name__ == "__main__":
    sys.exit(main())
