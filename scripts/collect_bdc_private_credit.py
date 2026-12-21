#!/usr/bin/env python3
"""
Quarterly Private-Credit BDC AI Infrastructure SEC EDGAR Collector (Zero-Dependency Stdlib).

Two-mode quarterly roll-forward engine for data/bdc_private_credit.json:
  1. Tracked-Fund Submissions Poll: Queries official SEC EDGAR
     `https://data.sec.gov/submissions/CIK{cik}.json` for all 24 tracked BDCs and
     private-credit funds to detect newly filed Form 10-Q / 10-K periods after
     each fund's `latestPeriodEnd`.
  2. EFTS New-Fund Discovery: Queries SEC EDGAR full-text search
     (`https://efts.sec.gov/LATEST/search-index`) for recent 10-Q / 10-K filings
     mentioning tracked AI infrastructure borrowers so newly participating BDCs
     surface in the quarterly refresh queue.

Safety rule: NEVER overwrites audited `positions[]` in data/bdc_private_credit.json
automatically. Instead, writes candidate refresh alerts (and optional extracted
Schedule-of-Investments passages into `.cache/bdc_refresh/`) so every quarterly
update passes Stage 1–3 verification before publishing.

Usage:
    python scripts/collect_bdc_private_credit.py --dry-run
    python scripts/collect_bdc_private_credit.py --write-alerts --extract-passages
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
DEFAULT_DATASET = DATA_DIR / "bdc_private_credit.json"
CACHE_DIR = ROOT_DIR / ".cache" / "bdc_refresh"

SEC_USER_AGENT = "ComputePowerRegWatch/2.0 (dave@davefriedman.co)"

DEFAULT_BORROWER_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("CoreWeave", re.compile(r"coreweave(?:\s+compute\s+acquisition|\s+inc|\s+ddtl|\b)", re.I)),
    ("QTS", re.compile(r"\bqts\s+(?:project\s+ram|thunder|fayetteville|data\s+centers?)\b", re.I)),
    ("Vantage", re.compile(r"(?:vantage\s+data\s+centers|retained\s+vantage|vdc\s+wisco)", re.I)),
    ("CyrusOne", re.compile(r"\bcyrusone\b", re.I)),
    ("EdgeConneX", re.compile(r"\bedgeconnex\b", re.I)),
    ("Crusoe", re.compile(r"\bcrusoe\s+energy\b", re.I)),
    ("Applied Digital", re.compile(r"\bapplied\s+digital\b", re.I)),
    ("Hut 8", re.compile(r"\bhut\s*8\b", re.I)),
    ("Nscale", re.compile(r"\bnscale\b", re.I)),
    ("Firmus", re.compile(r"\bfirmus\s+(?:supercloud|grid)\b", re.I)),
    ("Lambda", re.compile(r"\blambda\s+(?:compute|labs)\b", re.I)),
)

EFTS_DISCOVERY_QUERIES: tuple[str, ...] = (
    '"CoreWeave Compute Acquisition"',
    '"Vantage Data Centers" "SOFR"',
    '"QTS Thunder" OR "QTS Project Ram"',
    '"CyrusOne" "SOFR" "Schedule of Investments"',
    '"EdgeConneX" "Schedule of Investments"',
    '"Crusoe Energy" "Schedule of Investments"',
    '"Nscale" "Delayed Draw"',
)


def _sec_get(url: str, timeout: int = 20, max_bytes: int | None = None) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": SEC_USER_AGENT,
            "Accept-Encoding": "identity",
            "Accept": "application/json, text/html, */*",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read(max_bytes) if max_bytes else resp.read()
    return raw.decode("utf-8", errors="replace")


def strip_edgar_html(raw_html: str) -> str:
    """Strip scripts/styles/HTML tags into single-spaced plain text for borrower line scanning."""
    cleaned = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw_html, flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    return re.sub(r"\s+", " ", html.unescape(cleaned)).strip()


def extract_borrower_mentions(
    plain_text: str,
    *,
    window_chars: int = 240,
    max_per_borrower: int = 4,
) -> dict[str, list[str]]:
    """Extract compact Schedule-of-Investments context windows around tracked AI-infra borrower names."""
    hits: dict[str, list[str]] = {}
    for borrower, pat in DEFAULT_BORROWER_PATTERNS:
        snippets: list[str] = []
        last_end = -1
        for m in pat.finditer(plain_text):
            if m.start() < last_end:
                continue
            s0 = max(0, m.start() - 80)
            s1 = min(len(plain_text), m.end() + window_chars)
            snippets.append(plain_text[s0:s1].strip())
            last_end = s1
            if len(snippets) >= max_per_borrower:
                break
        if snippets:
            hits[borrower] = snippets
    return hits


def parse_bdc_submissions_for_refresh(
    payload: dict[str, Any],
    fund_entry: dict[str, Any],
    *,
    max_results: int = 2,
) -> list[dict[str, Any]]:
    """Detect newer Form 10-Q / 10-K filings for a tracked BDC relative to its baseline period/accession."""
    cik_str = str(fund_entry.get("cik") or "").zfill(10)
    cik_int = int(cik_str) if cik_str.isdigit() else 0
    if not cik_int:
        return []

    baseline_period = str(fund_entry.get("latestPeriodEnd") or "").strip()
    baseline_acc = str(fund_entry.get("latestAccession") or "").replace("-", "").strip()

    recent = (payload.get("filings") or {}).get("recent") or {}
    forms = recent.get("form") or []
    filing_dates = recent.get("filingDate") or []
    report_dates = recent.get("reportDate") or []
    accessions = recent.get("accessionNumber") or []
    primary_docs = recent.get("primaryDocument") or []

    alerts: list[dict[str, Any]] = []
    n = min(len(forms), len(filing_dates), len(accessions), len(primary_docs))
    for i in range(n):
        form = str(forms[i] or "").strip().upper()
        if form not in ("10-Q", "10-Q/A", "10-K", "10-K/A"):
            continue
        rep_date = str(report_dates[i] if i < len(report_dates) else "").strip()
        fil_date = str(filing_dates[i] or "").strip()
        acc_raw = str(accessions[i] or "").strip()
        acc_clean = acc_raw.replace("-", "")
        pdoc = str(primary_docs[i] or "").strip()
        if not acc_clean or not pdoc:
            continue

        # Must be strictly newer period_end, OR same period amendment with different accession
        is_newer_period = bool(rep_date and baseline_period and rep_date > baseline_period)
        is_amendment = form.endswith("/A") and rep_date >= baseline_period and acc_clean != baseline_acc
        if not (is_newer_period or is_amendment):
            continue

        doc_url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_clean}/{pdoc}"
        alerts.append(
            {
                "kind": "tracked_fund_rollforward",
                "docId": fund_entry.get("docId") or f"cik_{cik_int}",
                "fundLabel": fund_entry.get("label") or payload.get("name") or f"CIK {cik_str}",
                "cik": cik_str,
                "form": form,
                "reportDate": rep_date or fil_date,
                "filingDate": fil_date,
                "accession": acc_clean,
                "baselinePeriodEnd": baseline_period,
                "sourceUrl": doc_url,
                "status": "pending_stage1_audit",
            }
        )
        if len(alerts) >= max_results:
            break
    return alerts


def parse_efts_hits(
    payload: dict[str, Any],
    *,
    tracked_ciks: set[str],
    since_date: str,
    query_label: str = "",
) -> list[dict[str, Any]]:
    """Parse SEC EDGAR EFTS JSON response into new-fund candidate alerts (excluding already tracked CIKs)."""
    hits = ((payload.get("hits") or {}).get("hits") or []) if isinstance(payload, dict) else []
    alerts: list[dict[str, Any]] = []
    seen_acc: set[str] = set()

    for h in hits:
        src = h.get("_source") or {}
        form = str(src.get("form") or "").strip().upper()
        if form not in ("10-Q", "10-K"):
            continue
        fil_date = str(src.get("file_date") or "").strip()
        if since_date and fil_date and fil_date < since_date:
            continue
        ciks = [str(c).zfill(10) for c in (src.get("ciks") or []) if str(c).strip().isdigit()]
        if not ciks:
            continue
        cik_str = ciks[0]
        if cik_str in tracked_ciks:
            continue
        acc = str(src.get("adsh") or "").replace("-", "").strip()
        if not acc or acc in seen_acc:
            continue
        seen_acc.add(acc)
        names = src.get("display_names") or []
        fund_name = str(names[0] if names else f"CIK {cik_str}").strip()
        cik_int = int(cik_str)
        # EFTS _id often encodes "{adsh}:{filename}"
        hid = str(h.get("_id") or "")
        fname = hid.split(":", 1)[1] if ":" in hid else f"{acc}-index.htm"
        doc_url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc}/{fname}"
        alerts.append(
            {
                "kind": "efts_new_fund_candidate",
                "docId": f"efts_{cik_int}_{acc}",
                "fundLabel": fund_name,
                "cik": cik_str,
                "form": form,
                "reportDate": str(src.get("period_ending") or fil_date),
                "filingDate": fil_date,
                "accession": acc,
                "queryMatched": query_label,
                "sourceUrl": doc_url,
                "status": "pending_triage",
            }
        )
    return alerts


def run_collection(
    dataset_path: Path = DEFAULT_DATASET,
    *,
    discover_efts: bool = True,
    extract_passages: bool = False,
    write_alerts: bool = False,
    dry_run: bool = False,
) -> dict[str, Any]:
    """Poll SEC EDGAR for quarterly BDC roll-forward filings and optional EFTS new-fund discoveries."""
    doc = json.loads(dataset_path.read_text(encoding="utf-8"))
    funds = doc.get("funds") or []
    as_of = str(doc.get("asOf") or "2026-09-30")
    tracked_ciks = {str(f.get("cik") or "").zfill(10) for f in funds if f.get("cik")}

    alerts: list[dict[str, Any]] = []
    warnings: list[str] = []

    for f in funds:
        cik = str(f.get("cik") or "").zfill(10)
        if not cik.isdigit():
            continue
        url = f"https://data.sec.gov/submissions/CIK{cik}.json"
        try:
            time.sleep(0.15)
            payload = json.loads(_sec_get(url, timeout=20))
            found = parse_bdc_submissions_for_refresh(payload, f)
            alerts.extend(found)
        except Exception as exc:
            warnings.append(f"Submissions poll failed for {f.get('label', cik)}: {exc}")

    if discover_efts:
        for q in EFTS_DISCOVERY_QUERIES:
            params = urllib.parse.urlencode(
                {
                    "q": q,
                    "forms": "10-Q,10-K",
                    "dateRange": "custom",
                    "startdt": as_of,
                }
            )
            url = f"https://efts.sec.gov/LATEST/search-index?{params}"
            try:
                time.sleep(0.2)
                payload = json.loads(_sec_get(url, timeout=20))
                alerts.extend(parse_efts_hits(payload, tracked_ciks=tracked_ciks, since_date=as_of, query_label=q))
            except Exception as exc:
                warnings.append(f"EFTS discovery failed for {q}: {exc}")

    # Deduplicate by (cik, accession)
    dedup: dict[tuple[str, str], dict[str, Any]] = {}
    for a in alerts:
        dedup[(a["cik"], a["accession"])] = a
    final_alerts = sorted(dedup.values(), key=lambda x: (x.get("filingDate") or "", x.get("fundLabel") or ""), reverse=True)

    if extract_passages and final_alerts:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        for a in final_alerts[:25]:
            try:
                time.sleep(0.18)
                raw = _sec_get(a["sourceUrl"], timeout=25, max_bytes=2_500_000)
                plain = strip_edgar_html(raw)
                mentions = extract_borrower_mentions(plain)
                a["matchedBorrowers"] = sorted(mentions.keys())
                out_file = CACHE_DIR / f"{a['cik']}_{a['accession']}_extract.json"
                out_file.write_text(
                    json.dumps({"alert": a, "borrowerMentions": mentions}, indent=2) + "\n",
                    encoding="utf-8",
                )
            except Exception as exc:
                warnings.append(f"Passage extract failed for {a['fundLabel']}: {exc}")

    if write_alerts and not dry_run:
        doc["refreshAlerts"] = final_alerts
        doc["lastPolledAt"] = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        dataset_path.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")

    return {
        "asOf": as_of,
        "fundsPolled": len(funds),
        "alertsFound": len(final_alerts),
        "alerts": final_alerts,
        "warnings": warnings,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Quarterly Private-Credit BDC SEC EDGAR Roll-Forward Collector.")
    parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET, help="Path to data/bdc_private_credit.json")
    parser.add_argument("--skip-efts", action="store_true", help="Skip EFTS new-fund discovery")
    parser.add_argument("--extract-passages", action="store_true", help="Cache borrower Schedule-of-Investments passages for alerts")
    parser.add_argument("--write-alerts", action="store_true", help="Write refreshAlerts into dataset JSON")
    parser.add_argument("--dry-run", action="store_true", help="Run without mutating dataset JSON")
    args = parser.parse_args(argv)

    res = run_collection(
        args.dataset,
        discover_efts=not args.skip_efts,
        extract_passages=args.extract_passages,
        write_alerts=args.write_alerts,
        dry_run=args.dry_run,
    )
    print(
        f"BDC Private-Credit Collector: polled={res['fundsPolled']} funds | "
        f"alerts={res['alertsFound']} | warnings={len(res['warnings'])}"
    )
    for a in res["alerts"][:10]:
        print(f"  - [{a['kind']}] {a['fundLabel']} ({a['form']}, period {a['reportDate']}, filed {a['filingDate']})")
    for w in res["warnings"]:
        print(f"  [WARN] {w}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
