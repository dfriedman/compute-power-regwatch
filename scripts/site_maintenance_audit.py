#!/usr/bin/env python3
"""
Weekly Site Hygiene Audit: 60-Second Tour & Acronym Glossary Drift Detector.
Python 3.11 standard library only.

Detects:
  1. Duplicate terms or aliases inside js/glossary.js.
  2. High-frequency uppercase acronyms across data/*.json and reports/*.html
     that are missing from js/glossary.js.
  3. 60-Second Tour & Quick Guide drift in js/tour.js against index.html and
     data/research.json (missing pillars, broken #id selectors, stale report range,
     missing flagship Credit sub-views, or stale "Feed" labels in js/roles.js).

Usage:
  python scripts/site_maintenance_audit.py
  python scripts/site_maintenance_audit.py --json
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent

ACRONYM_RE = re.compile(r"\b[A-Z][A-Z0-9]{1,5}\b")
DOCKET_PREFIX_RE = re.compile(r"^(?:ER|EL|RD|PS|TC|BP|UM|UE|HB|SB|CP|RM|AD|PL|EC)\d{2}$|^(?:CMP|ESMA|FY)\d{2,4}$")
SCRIPT_STYLE_RE = re.compile(r"<(script|style|svg)\b[^>]*>.*?</\1>", re.S | re.I)
TAG_RE = re.compile(r"<[^>]+>")

# Common non-glossary uppercase tokens (units, months, states, tickers, Roman numerals, currencies, legal suffixes)
COMMON_IGNORE = {
    # Currencies, units, time, generic abbreviations
    "AI", "AM", "AND", "API", "APR", "AS", "AT", "AU", "AUD", "AUG", "AVG", "BN", "BOTH", "BPS",
    "BY", "CA", "CAD", "CET", "CNY", "CO", "CORP", "CPU", "CSV", "CT", "DEC",
    "DO", "DOC", "DOCS", "DR", "EDT", "EST", "ET", "EU", "EUR", "EXT", "FEB",
    "FIG", "FM", "FR", "FY", "FY25", "FY26", "FY27", "FY31", "GB", "GBP", "GMT",
    "GO", "GPU", "GPUS", "GW", "GWH", "HR", "HRS", "HTML", "ICS", "ID", "IF",
    "II", "III", "IN", "INC", "IS", "IT", "IV", "IX", "JAN", "JPY", "JSON", "JUL",
    "JUN", "KV", "KW", "KWH", "LF", "LLC", "LN", "LP", "LTD", "MAR", "MAX", "MAY",
    "MIN", "ML", "MM", "MO", "MOS", "MW", "MWH", "NA", "NET", "NO", "NOV", "NV",
    "OCT", "OF", "OK", "ON", "OP", "OR", "PCT", "PDF", "PF", "PLC", "PM", "PO",
    "PR", "Q1", "Q2", "Q3", "Q4", "RAM", "RD", "RE", "REF", "REG", "REV", "RMB",
    "RSS", "SEC", "SEP", "SO", "ST", "STD", "TB", "TBA", "TBD", "TN", "TO", "TX",
    "UK", "UP", "URL", "US", "USA", "USD", "UTC", "VA", "VI", "VII", "VIII", "VS",
    "WA", "WK", "XI", "XII", "XXVII", "YE", "YE25", "YE26", "YOY", "YR", "YRS",
    "YTD", "ZAR",
    # US States / Canadian Provinces / Australian States / Regions
    "AB", "ACT", "AK", "AL", "AR", "AZ", "BC", "CO", "DC", "DE", "FL", "GA",
    "HI", "IA", "IL", "KS", "KY", "LA", "MA", "MD", "ME", "MI", "MN", "MO",
    "MS", "MT", "NC", "ND", "NE", "NH", "NJ", "NM", "NSW", "NV", "NY", "OH",
    "OR", "PA", "QC", "QLD", "RI", "SA", "SC", "SD", "SE", "SW", "TN", "UT",
    "VT", "WI", "WV", "WY", "NW", "VIC", "EMEA", "AMER", "APAC",
    # Chip SKUs / SEC forms / standard accounting & corporate shorthand
    "H100", "H200", "B100", "B200", "B300", "GB200", "GB300", "A100", "L40S",
    "8K", "6K", "10K", "10Q", "424B2", "S1", "S3", "S4", "20F",
    "GAAP", "ASC", "PPE", "CIP", "VIE", "VIES", "NCI", "ICFR", "OCF", "CAM",
    "ECF", "DCSP", "HW", "OPCO", "HOLDCO", "SPV", "SPVS", "BDC", "BDCS",
    "PV", "IR", "PF", "LT", "ST", "MT", "NR", "EC", "EL", "ER", "RD", "RP",
    "UM", "UE", "HB", "SB", "TAC", "PUC", "PSC", "DOJ", "DOE", "EPA", "FTC",
    "CBO", "GAO", "OMB", "NIST", "NSF", "DARPA", "FCC", "IRS", "TREAS",
    # Common public issuers, funds, banks & campus codes in RegWatch reports
    "AMD", "AMZN", "APLD", "GOOG", "GOOGL", "META", "MSFT", "NVDA", "ORCL",
    "CRWV", "NBIS", "IREN", "CORZ", "GLXY", "HUT", "WULF", "CIFR", "EQIX",
    "DLR", "IRM", "WEP", "AEP", "PGE", "APS", "TEP", "DME", "OGE", "GS", "MS",
    "DB", "FNBO", "MUFG", "JPM", "BAML", "CITI", "UBS", "BARC",
    "ARCC", "ASIF", "ACI", "BCRED", "FBCC", "GECC", "CGBD", "CARS", "OBDC",
    "OCIC", "OTF", "PSBD", "HPS", "HLEND", "MCIP", "LAGO", "TRIN", "NCPIF",
    "SPCC", "PIMCO", "SLF", "FBLC", "CCAC", "ELN", "VDC", "OACS", "TZRC",
    "DCT", "GS5", "TC27", "BP27", "BP29", "PGRR", "CMP", "CUSC", "VLC",
    "RW", "TOC", "KPI", "UX", "UI", "SEO", "OG", "WCAG", "AAA", "AA", "BBB",
    "BAA", "BAA3", "BBB3", "BB", "CCC", "AAA", "A3", "A2", "A1", "B1", "B2", "B3",
    "DF", "AGY", "LLM", "LLMS", "SAAS", "LBO", "ABS", "CLO", "NAIC", "FX",
    "CAPEX", "OPEX", "DCF", "IRR", "NPV", "ROIC", "ROE", "ROA", "EPS", "PE",
    "PB", "EV", "MV", "NAV", "AUM", "LP", "GP", "VC", "IPO", "MA", "MNA",
    "DCO", "FCM", "OTM", "ITM", "ATM", "CBOE", "CME", "NYSE", "NASDAQ",
    "ECCN", "TPP", "PD", "IC", "AI2", "V2", "V1", "V3", "M1", "M2", "M6",
    "HQ", "BYOG1", "NE", "W51", "W52", "W01", "D1", "D2", "D3", "P1", "P2",
    "R1", "R2", "T1", "S2", "S5", "E1", "E2", "B4", "B5", "C1", "C2",
    # Docket/filing code fragments & company/campus codes
    "AC", "AFS", "AGL", "ATA", "BP", "BSP", "CP", "DC1", "DC2", "DC3", "DC4", "DC9", "DG", "EN", "FAC", "FRN", "GBK", "GOV", "ISSUER", "LL", "MLIC", "OH11", "OMA", "PG", "PICA", "PUR", "QTS", "RG", "TC", "TE", "XML",
}


def parse_glossary_js(glossary_path: Path) -> tuple[set[str], list[str]]:
    """Extract all defined glossary terms/aliases (lowercased) and detect duplicates."""
    text = glossary_path.read_text(encoding="utf-8")
    # Limit to GLOSSARY_ENTRIES block
    start = text.find("export const GLOSSARY_ENTRIES")
    end = text.find("const ENTRY_BY_KEY")
    block = text[start:end] if start != -1 and end != -1 else text

    terms_seen: dict[str, str] = {}
    duplicates: list[str] = []
    defined_upper: set[str] = set()

    # Parse term: "..." and aliases: ["...", "..."]
    for m in re.finditer(r'term:\s*"([^"]+)"', block):
        t = m.group(1).strip()
        k = t.lower()
        if k in terms_seen:
            duplicates.append(t)
        terms_seen[k] = t
        defined_upper.add(t.upper())
        for tok in ACRONYM_RE.findall(t.upper()):
            defined_upper.add(tok)

    for m in re.finditer(r"aliases:\s*\[([^\]]+)\]", block):
        for am in re.finditer(r'"([^"]+)"', m.group(1)):
            a = am.group(1).strip()
            k = a.lower()
            if k in terms_seen:
                duplicates.append(a)
            terms_seen[k] = a
            defined_upper.add(a.upper())
            for tok in ACRONYM_RE.findall(a.upper()):
                defined_upper.add(tok)

    return defined_upper, sorted(set(duplicates))


def _collect_json_strings(obj: Any, out: list[str], skip_keys: set[str]) -> None:
    if isinstance(obj, str):
        if not obj.startswith("http://") and not obj.startswith("https://"):
            out.append(obj)
    elif isinstance(obj, list):
        for item in obj:
            _collect_json_strings(item, out, skip_keys)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if k in skip_keys:
                continue
            _collect_json_strings(v, out, skip_keys)


def audit_glossary_coverage(repo_root: Path, min_hits: int = 5, min_files: int = 2) -> dict[str, Any]:
    """Scan data/*.json and reports/*.html for recurring undefined uppercase acronyms."""
    glossary_path = repo_root / "js" / "glossary.js"
    defined_upper, duplicates = parse_glossary_js(glossary_path)

    # Dynamically ignore known issuer tickers from credit datasets
    dynamic_ignore: set[str] = set(COMMON_IGNORE)
    data_dir = repo_root / "data"
    for fname, list_key, ticker_field in [
        ("credit_deals.json", "deals", "ticker"),
        ("dc_loans_comps.json", "issuers", "ticker"),
        ("bdc_private_credit.json", "positions", "fund"),
    ]:
        p = data_dir / fname
        if p.exists():
            try:
                doc = json.loads(p.read_text(encoding="utf-8"))
                for row in doc.get(list_key, []):
                    val = str(row.get(ticker_field) or "").strip().upper()
                    if val:
                        dynamic_ignore.add(val)
            except Exception:
                pass

    skip_json_keys = {
        "id", "docketId", "eventId", "url", "sourceUrl", "primaryUrl",
        "documentId", "hash", "cik", "accession", "ticker", "shortName",
        "region", "regions", "tags", "relatedDockets", "file", "slug",
    }

    counts: Counter[str] = Counter()
    file_hits: dict[str, set[str]] = defaultdict(set)

    scan_json_files = [
        "events.json", "dockets.json", "deadlines.json", "matrix.json",
        "credit_deals.json", "bdc_private_credit.json", "insurer_schedule_d.json",
        "dc_loans_comps.json", "stress_radar.json", "research.json", "market_signals.json",
    ]
    for fname in scan_json_files:
        p = data_dir / fname
        if not p.exists():
            continue
        try:
            doc = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        chunks: list[str] = []
        _collect_json_strings(doc, chunks, skip_json_keys)
        text = "\n".join(chunks)
        for tok in ACRONYM_RE.findall(text):
            if tok in defined_upper or tok in dynamic_ignore or tok.isdigit() or DOCKET_PREFIX_RE.match(tok):
                continue
            counts[tok] += 1
            file_hits[tok].add(f"data/{fname}")

    reports_dir = repo_root / "reports"
    if reports_dir.exists():
        for html_path in sorted(reports_dir.glob("*.html")):
            raw = html_path.read_text(encoding="utf-8", errors="ignore")
            cleaned = TAG_RE.sub(" ", SCRIPT_STYLE_RE.sub(" ", raw))
            for tok in ACRONYM_RE.findall(cleaned):
                if tok in defined_upper or tok in dynamic_ignore or tok.isdigit() or DOCKET_PREFIX_RE.match(tok):
                    continue
                counts[tok] += 1
                file_hits[tok].add(f"reports/{html_path.name}")

    candidates = [
        {
            "term": tok,
            "count": cnt,
            "files": sorted(file_hits[tok]),
        }
        for tok, cnt in counts.most_common()
        if cnt >= min_hits and len(file_hits[tok]) >= min_files
    ]

    return {
        "glossaryEntryCount": len(re.findall(r'term:\s*"[^"]+"', glossary_path.read_text(encoding="utf-8"))),
        "duplicateTerms": duplicates,
        "missingAcronymCandidates": candidates[:25],
    }


def audit_tour_freshness(repo_root: Path) -> dict[str, Any]:
    """Check js/tour.js and js/roles.js against index.html and data/research.json for drift."""
    tour_path = repo_root / "js" / "tour.js"
    roles_path = repo_root / "js" / "roles.js"
    index_path = repo_root / "index.html"
    research_path = repo_root / "data" / "research.json"

    tour_js = tour_path.read_text(encoding="utf-8")
    roles_js = roles_path.read_text(encoding="utf-8") if roles_path.exists() else ""
    index_html = index_path.read_text(encoding="utf-8") if index_path.exists() else ""

    issues: list[str] = []

    # 1. Verify all 4 primary pillars are visited in SPOTLIGHT_STOPS
    stops_start = tour_js.find("const SPOTLIGHT_STOPS")
    stops_end = tour_js.find("function el(")
    stops_block = tour_js[stops_start:stops_end] if stops_start != -1 and stops_end != -1 else tour_js
    visited_views = set(re.findall(r'view:\s*"([^"]+)"', stops_block))
    required_views = {"feed", "matrix", "exposure", "research"}
    missing_views = sorted(required_views - visited_views)
    if missing_views:
        issues.append(f"60-sec tour omits pillar view(s): {', '.join(missing_views)}")

    # 2. Verify every static #id selector in SPOTLIGHT_STOPS exists in index.html
    for sel in re.findall(r'(?:selector|dialogBelowSelector):\s*"([^"]+)"', stops_block):
        if sel.startswith("#") and " " not in sel:
            el_id = sel[1:]
            if f'id="{el_id}"' not in index_html:
                issues.append(f"Tour selector {sel} not found in index.html")

    # 3. Check published report & research note counts vs tour copy ("Reports 01–0N", "Research Note(s) 01...")
    public_reports = 0
    public_notes = 0
    if research_path.exists():
        res_doc = json.loads(research_path.read_text(encoding="utf-8"))
        for r in res_doc.get("reports", []):
            if str(r.get("visibility", "public")) != "public" or str(r.get("status", "published")) != "published":
                continue
            num_label = str(r.get("number") or "")
            if num_label.lower().startswith("research note"):
                public_notes += 1
            else:
                public_reports += 1
    if public_reports > 0:
        expected_range = f"Reports 01\u2013{public_reports:02d}"
        expected_range_ascii = f"Reports 01-{public_reports:02d}"
        if expected_range not in tour_js and expected_range_ascii not in tour_js:
            issues.append(
                f"Tour copy does not reference current published report range '{expected_range}' ({public_reports} public reports in data/research.json)"
            )
        if roles_js and expected_range not in roles_js and expected_range_ascii not in roles_js:
            issues.append(
                f"js/roles.js does not reference current published report range '{expected_range}'"
            )
    if public_notes > 0:
        expected_note = "Research Note 01" if public_notes == 1 else f"Research Notes 01\u2013{public_notes:02d}"
        expected_note_ascii = "Research Note 01" if public_notes == 1 else f"Research Notes 01-{public_notes:02d}"
        if expected_note not in tour_js and expected_note_ascii not in tour_js:
            issues.append(
                f"Tour copy does not reference current published research note range '{expected_note}'"
            )
        if roles_js and expected_note not in roles_js and expected_note_ascii not in roles_js:
            issues.append(
                f"js/roles.js does not reference current published research note range '{expected_note}'"
            )

    # 4. Verify flagship Credit sub-views are named in tour.js
    for label in ("Credit Tape", "Private-Credit BDC Tape", "Issuer Comps", "Collateral Calculator"):
        if label not in tour_js:
            issues.append(f"Tour/Quick Guide copy missing flagship Credit view '{label}'")

    # 5. Guard against stale "Feed ·" label regression in roles.js
    if '"Feed \u00b7 ' in roles_js or '"Feed · ' in roles_js:
        issues.append('js/roles.js uses stale "Feed ·" label instead of "The Wire ·"')

    return {
        "visitedViews": sorted(visited_views),
        "publicReportCount": public_reports,
        "issues": issues,
    }


def run_site_maintenance_audit(repo_root: Path = ROOT_DIR) -> dict[str, Any]:
    glossary = audit_glossary_coverage(repo_root)
    tour = audit_tour_freshness(repo_root)
    status = "ok"
    if glossary["duplicateTerms"] or tour["issues"] or glossary["missingAcronymCandidates"]:
        status = "warn"
    return {
        "status": status,
        "glossary": glossary,
        "tour": tour,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Audit 60-second tour and glossary freshness.")
    parser.add_argument("--repo-root", type=Path, default=ROOT_DIR)
    parser.add_argument("--json", action="store_true", dest="as_json")
    args = parser.parse_args(argv)

    result = run_site_maintenance_audit(args.repo_root)
    if args.as_json:
        print(json.dumps(result, indent=2, ensure_ascii=False))
    else:
        g = result["glossary"]
        t = result["tour"]
        print(f"Site Hygiene Audit: {result['status'].upper()}")
        print(f"  Glossary: {g['glossaryEntryCount']} terms | {len(g['duplicateTerms'])} duplicates | {len(g['missingAcronymCandidates'])} candidate missing acronyms")
        if g["duplicateTerms"]:
            print(f"    Duplicates: {', '.join(g['duplicateTerms'])}")
        for c in g["missingAcronymCandidates"][:10]:
            print(f"    Missing candidate: {c['term']} ({c['count']} hits across {len(c['files'])} files: {', '.join(c['files'][:3])})")
        print(f"  60-Sec Tour: visits {t['visitedViews']} | {t['publicReportCount']} public reports | {len(t['issues'])} drift issue(s)")
        for iss in t["issues"]:
            print(f"    - {iss}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
