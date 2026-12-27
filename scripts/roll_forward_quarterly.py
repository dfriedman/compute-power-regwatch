#!/usr/bin/env python3
"""
Unified Quarterly Franchise Roll-Forward Poller (Zero-Dependency Python 3.11 Stdlib).

Monitors all three RegWatch living credit datasets for newly filed primary documents
without ever mutating audited numbers:
  1. 24 BDCs & Private-Credit Funds (data/bdc_private_credit.json) -> SEC EDGAR 10-Q / 10-K
  2. 9 Public Data-Center Issuers (data/dc_loans_comps.json) -> SEC EDGAR 10-Q / 10-K / 8-K
  3. Flagship Life Insurers (data/insurer_schedule_d.json) -> NAIC YE 2026 (Mar 1) & Q1 2027 (May 15) windows

Outputs data/refresh_queue.json (read automatically by scripts/build_digest.py on Mondays)
so Dave gets an exact, actionable refresh queue for Stage 1-4 verification.

Usage:
  python scripts/roll_forward_quarterly.py --dry-run
  python scripts/roll_forward_quarterly.py --offline
  python scripts/roll_forward_quarterly.py --allow-offline-fallback
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import time
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Callable

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUTPUT_PATH = DATA_DIR / "refresh_queue.json"
SEC_USER_AGENT = "ComputePowerRegWatch/2.0 (dave@davefriedman.co)"

CIK_FROM_URL_RE = re.compile(r"/Archives/edgar/data/(\d+)/", re.I)


def extract_cik(record: dict[str, Any]) -> str | None:
    raw = str(record.get("cik") or "").strip()
    if raw.isdigit():
        return raw.zfill(10)
    for key in ("sourceUrl", "filingUrl", "edgarUrl"):
        u = str(record.get(key) or "")
        m = CIK_FROM_URL_RE.search(u)
        if m:
            return m.group(1).zfill(10)
    return None


def fetch_edgar_submissions(cik10: str, timeout: int = 20) -> dict[str, Any]:
    url = f"https://data.sec.gov/submissions/CIK{cik10}.json"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": SEC_USER_AGENT,
            "Accept": "application/json",
            "Accept-Encoding": "identity",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def find_new_submissions(
    submissions_doc: dict[str, Any],
    cik10: str,
    baseline_period_end: str,
    baseline_filing_date: str,
    target_forms: set[str],
) -> list[dict[str, Any]]:
    recent = (submissions_doc.get("filings") or {}).get("recent") or {}
    forms = recent.get("form") or []
    filing_dates = recent.get("filingDate") or []
    report_dates = recent.get("reportDate") or []
    accessions = recent.get("accessionNumber") or []
    primary_docs = recent.get("primaryDocument") or []

    hits: list[dict[str, Any]] = []
    cik_num = str(int(cik10))
    for i in range(min(len(forms), len(filing_dates), len(accessions))):
        form = str(forms[i] or "").upper()
        if form not in target_forms:
            continue
        fdate = str(filing_dates[i] or "")
        rdate = str(report_dates[i] or "") if i < len(report_dates) else ""
        is_newer_period = bool(rdate and baseline_period_end and rdate > baseline_period_end)
        is_newer_filing = bool(fdate and baseline_filing_date and fdate > baseline_filing_date)
        if form in {"10-K", "10-Q", "10-K/A", "10-Q/A"}:
            if not (is_newer_period or (is_newer_filing and (not rdate or rdate >= baseline_period_end))):
                continue
        else:
            if not is_newer_filing:
                continue

        acc = str(accessions[i] or "")
        pdoc = str(primary_docs[i] or "") if i < len(primary_docs) else ""
        acc_nodash = acc.replace("-", "")
        doc_url = (
            f"https://www.sec.gov/Archives/edgar/data/{cik_num}/{acc_nodash}/{pdoc}"
            if acc_nodash and pdoc
            else f"https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={cik10}"
        )
        hits.append(
            {
                "form": form,
                "filingDate": fdate,
                "reportDate": rdate or None,
                "accessionNumber": acc,
                "sourceUrl": doc_url,
            }
        )
    hits.sort(key=lambda x: (x["filingDate"], x["form"]), reverse=True)
    return hits


def build_insurer_statutory_schedule(sched_doc: dict[str, Any], today: date) -> list[dict[str, Any]]:
    checkpoints = [
        ("YE 2026 NAIC Annual Statement", date(2027, 3, 1), "Schedule D Part 1 full bond ledger + surplus/AVR roll-forward"),
        ("Q1 2027 NAIC Quarterly Statement", date(2027, 5, 15), "Schedule D Part 3 acquisitions & NAIC rating migrations"),
    ]
    tracked = [ins.get("shortName") for ins in (sched_doc.get("insurers") or []) if ins.get("shortName")]
    targets = [t.get("insurer") for t in (sched_doc.get("expansionTargets2027") or []) if t.get("insurer")]
    out: list[dict[str, Any]] = []
    for label, due_dt, scope in checkpoints:
        days_until = (due_dt - today).days
        status = "open_now" if days_until <= 0 else ("imminent" if days_until <= 30 else "scheduled")
        out.append(
            {
                "window": label,
                "expectedDate": due_dt.isoformat(),
                "daysUntil": days_until,
                "status": status,
                "scope": scope,
                "trackedInsurers": tracked,
                "expansionTargets": targets,
            }
        )
    return out


def run_roll_forward(
    data_dir: Path = DATA_DIR,
    output_path: Path = OUTPUT_PATH,
    offline: bool = False,
    allow_offline_fallback: bool = False,
    dry_run: bool = False,
    fetcher: Callable[[str], dict[str, Any]] = fetch_edgar_submissions,
    today: date | None = None,
    sleep_sec: float = 0.12,
) -> dict[str, Any]:
    ref_today = today or datetime.now(timezone.utc).date()
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    bdc_doc = json.loads((data_dir / "bdc_private_credit.json").read_text(encoding="utf-8")) if (data_dir / "bdc_private_credit.json").exists() else {}
    comps_doc = json.loads((data_dir / "dc_loans_comps.json").read_text(encoding="utf-8")) if (data_dir / "dc_loans_comps.json").exists() else {}
    sched_doc = json.loads((data_dir / "insurer_schedule_d.json").read_text(encoding="utf-8")) if (data_dir / "insurer_schedule_d.json").exists() else {}

    bdc_updates: list[dict[str, Any]] = []
    comps_updates: list[dict[str, Any]] = []
    poll_errors: list[str] = []

    if not offline:
        # 1. Poll 24 tracked BDCs
        bdc_as_of = str(bdc_doc.get("asOf") or bdc_doc.get("asOfDate") or "2026-09-30")
        for fund in bdc_doc.get("funds") or []:
            cik10 = extract_cik(fund)
            if not cik10:
                continue
            fund_name = fund.get("shortName") or fund.get("label") or fund.get("name") or fund.get("docId") or cik10
            try:
                sub = fetcher(cik10)
                hits = find_new_submissions(
                    sub,
                    cik10=cik10,
                    baseline_period_end=str(fund.get("latestPeriodEnd") or bdc_as_of),
                    baseline_filing_date=str(fund.get("filingDate") or ""),
                    target_forms={"10-K", "10-Q"},
                )
                if hits:
                    bdc_updates.append(
                        {
                            "shortName": fund_name,
                            "cik": cik10,
                            "baselinePeriodEnd": fund.get("latestPeriodEnd") or bdc_as_of,
                            "newFilings": hits[:3],
                        }
                    )
                if sleep_sec > 0:
                    time.sleep(sleep_sec)
            except Exception as exc:
                poll_errors.append(f"BDC {fund_name}: {exc}")
                if not allow_offline_fallback and len(poll_errors) >= 3:
                    break

        # 2. Poll 9 public DC Comps issuers
        for iss in comps_doc.get("issuers") or []:
            cik10 = extract_cik(iss)
            if not cik10:
                continue
            try:
                sub = fetcher(cik10)
                hits = find_new_submissions(
                    sub,
                    cik10=cik10,
                    baseline_period_end=str(iss.get("periodEnd") or comps_doc.get("asOf") or "2026-09-30"),
                    baseline_filing_date=str(iss.get("filingDate") or ""),
                    target_forms={"10-K", "10-Q", "8-K"},
                )
                if hits:
                    comps_updates.append(
                        {
                            "ticker": iss.get("ticker"),
                            "issuer": iss.get("issuer"),
                            "cik": cik10,
                            "baselinePeriodEnd": iss.get("periodEnd"),
                            "baselineFilingDate": iss.get("filingDate"),
                            "newFilings": hits[:5],
                        }
                    )
                if sleep_sec > 0:
                    time.sleep(sleep_sec)
            except Exception as exc:
                poll_errors.append(f"Comps {iss.get('ticker') or cik10}: {exc}")
                if not allow_offline_fallback and len(poll_errors) >= 5:
                    break

    insurer_windows = build_insurer_statutory_schedule(sched_doc, ref_today)
    open_insurer_windows = [w for w in insurer_windows if w["status"] in ("open_now", "imminent")]
    pending_count = len(bdc_updates) + len(comps_updates) + len(open_insurer_windows)

    queue_doc = {
        "schemaVersion": "1.0",
        "generatedAt": now_iso,
        "mode": "offline" if offline else "live_edgar",
        "pendingCount": pending_count,
        "bdcBaselineAsOf": bdc_doc.get("asOf") or bdc_doc.get("asOfDate") or "2026-09-30",
        "compsBaselineAsOf": comps_doc.get("asOf") or "2026-09-30",
        "insurerBaselineAsOf": sched_doc.get("asOfDate") or "2025-12-31",
        "bdcRefreshCandidates": bdc_updates,
        "compsRefreshCandidates": comps_updates,
        "insurerStatutoryWindows": insurer_windows,
        "pollErrors": poll_errors[:10],
        "safetyPolicy": "Non-destructive queue only. Audited positions in bdc_private_credit.json, dc_loans_comps.json, and insurer_schedule_d.json are never overwritten automatically.",
    }

    if not dry_run:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(json.dumps(queue_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return queue_doc


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Poll SEC EDGAR & NAIC statutory calendar for quarterly roll-forward candidates.")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--output", type=Path, default=OUTPUT_PATH)
    parser.add_argument("--offline", action="store_true", help="Skip live SEC EDGAR HTTP calls; rebuild statutory calendar only.")
    parser.add_argument("--allow-offline-fallback", action="store_true", help="Do not exit non-zero if SEC EDGAR is unreachable.")
    parser.add_argument("--dry-run", action="store_true", help="Print summary without writing data/refresh_queue.json.")
    args = parser.parse_args(argv)

    doc = run_roll_forward(
        data_dir=args.data_dir,
        output_path=args.output,
        offline=args.offline,
        allow_offline_fallback=args.allow_offline_fallback,
        dry_run=args.dry_run,
    )
    print(
        f"Quarterly Roll-Forward Queue ({doc['mode']}): "
        f"{len(doc['bdcRefreshCandidates'])} BDC candidate(s) | "
        f"{len(doc['compsRefreshCandidates'])} DC Comps candidate(s) | "
        f"{len(doc['insurerStatutoryWindows'])} NAIC statutory window(s) | "
        f"{len(doc['pollErrors'])} poll error(s)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
