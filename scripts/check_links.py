#!/usr/bin/env python3
"""
Check external HTTPS source links in data/*.json.
- Distinguishes real broken links (404, 410, DNS errors) from WAF/bot blocks (403, 429)
  so Akamai/Cloudflare WAFs on federal agency sites don't cause false-positive failures.
- Writes a Markdown summary to $GITHUB_STEP_SUMMARY when running in GitHub Actions.
- Python 3.11 standard library only.
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"

USER_AGENT = (
    "Mozilla/5.0 (compatible; ComputePowerRegWatchLinkCheck/1.0; "
    "+https://dfriedman.github.io/compute-power-regwatch/)"
)
WAF_OR_BOT_STATUSES = {401, 403, 405, 429}
SKIP_DOMAINS = {"news.google.com"}


def collect_urls(data_dir: Path = DATA_DIR) -> dict[str, list[str]]:
    """Return mapping of unique https URL -> list of record labels referencing it."""
    urls: dict[str, list[str]] = {}

    def add(url: Any, label: str) -> None:
        if not isinstance(url, str):
            return
        u = url.strip()
        if not u.startswith("https://"):
            return
        host = (urllib.parse.urlparse(u).hostname or "").lower()
        if host in SKIP_DOMAINS:
            return
        urls.setdefault(u, [])
        if label not in urls[u]:
            urls[u].append(label)

    for fname, key, url_fields in [
        ("dockets.json", "dockets", ("primaryUrl",)),
        ("events.json", "events", ("sourceUrl",)),
        ("deadlines.json", "deadlines", ("sourceUrl",)),
    ]:
        p = data_dir / fname
        if not p.exists():
            continue
        payload = json.loads(p.read_text(encoding="utf-8"))
        for item in payload.get(key, []):
            rec_id = item.get("id", fname)
            for field in url_fields:
                add(item.get(field), rec_id)
            for src in item.get("sources") or []:
                if isinstance(src, dict):
                    add(src.get("url"), rec_id)

    matrix_path = data_dir / "matrix.json"
    if matrix_path.exists():
        matrix = json.loads(matrix_path.read_text(encoding="utf-8"))
        for board_key in ("computeDerivativesMatrix", "powerTariffsMatrix"):
            for idx, row in enumerate(matrix.get(board_key, [])):
                add(row.get("sourceUrl"), f"{board_key}[{idx}]")

    for fname, list_key, url_fields in [
        ("credit_deals.json", "deals", ("sourceUrl",)),
        ("dc_loans_comps.json", "issuers", ("sourceUrl",)),
        ("bdc_private_credit.json", "positions", ("sourceUrl",)),
        ("insurer_schedule_d.json", "positions", ("sourceUrl",)),
        ("agencies.json", "agencies", ("url",)),
        ("stress_radar.json", "signals", ("sourceUrl",)),
        ("research.json", "reports", ("methodologyUrl",)),
    ]:
        p = data_dir / fname
        if not p.exists():
            continue
        payload = json.loads(p.read_text(encoding="utf-8"))
        for idx, item in enumerate(payload.get(list_key, [])):
            rec_id = item.get("id") or item.get("ticker") or f"{fname}[{idx}]"
            for field in url_fields:
                add(item.get(field), str(rec_id))
            for u in item.get("supplemental_source_urls") or []:
                add(u, str(rec_id))
            ct = item.get("contractTail")
            if isinstance(ct, dict):
                add(ct.get("agreementUrl"), str(rec_id))

    signals_path = data_dir / "market_signals.json"
    if signals_path.exists():
        sig = json.loads(signals_path.read_text(encoding="utf-8"))
        add((sig.get("pjmBra") or {}).get("sourceUrl"), "market_signals.pjmBra")
        for idx, row in enumerate(sig.get("queueAudits") or []):
            add(row.get("sourceUrl"), f"queueAudits[{idx}]")
        for idx, row in enumerate(sig.get("sitingScorecard") or []):
            add(row.get("sourceUrl"), f"sitingScorecard[{idx}]")

    return urls


def check_one_url(url: str, timeout: float = 15.0) -> tuple[str, str, str]:
    """Return (category, status_label, detail) where category is ok|warn|broken."""
    headers = {"User-Agent": USER_AGENT, "Accept": "text/html,application/pdf,*/*;q=0.8"}
    for method in ("HEAD", "GET"):
        req = urllib.request.Request(url, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                code = getattr(resp, "status", 200)
                if 200 <= code < 400:
                    return ("ok", f"HTTP {code}", "")
                return ("warn", f"HTTP {code}", "")
        except urllib.error.HTTPError as exc:
            code = exc.code
            if method == "HEAD":
                # Many government portals (Oracle APEX, ASP.NET MVC, ERCOT CMS)
                # return 404/403/405/501 to HEAD requests while serving 200 OK on GET.
                continue
            if code in (404, 410):
                return ("broken", f"HTTP {code}", str(exc.reason))
            if code in WAF_OR_BOT_STATUSES:
                return ("warn", f"HTTP {code} (WAF/bot-block)", str(exc.reason))
            if 500 <= code < 600:
                return ("warn", f"HTTP {code} (server error)", str(exc.reason))
            return ("warn", f"HTTP {code}", str(exc.reason))
        except urllib.error.URLError as exc:
            if method == "HEAD":
                continue
            reason_str = str(exc.reason)
            if isinstance(exc.reason, TimeoutError) or "timed out" in reason_str.lower():
                return ("warn", "Timeout", reason_str)
            return ("broken", "Connection error", reason_str)
        except TimeoutError:
            if method == "HEAD":
                continue
            return ("warn", "Timeout", f">{timeout:.0f}s")
        except Exception as exc:  # pragma: no cover
            if method == "HEAD":
                continue
            return ("warn", "Error", str(exc))
    return ("warn", "No response", "")


def write_step_summary(results: list[dict[str, Any]]) -> None:
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not summary_path:
        return
    ok = [r for r in results if r["category"] == "ok"]
    warn = [r for r in results if r["category"] == "warn"]
    broken = [r for r in results if r["category"] == "broken"]

    lines = [
        "## Source Link Health Audit",
        "",
        f"- **Total checked:** {len(results)}",
        f"- **OK:** {len(ok)}",
        f"- **WAF / Timeout warnings (manual spot-check):** {len(warn)}",
        f"- **Broken (404 / 410 / DNS):** {len(broken)}",
        "",
    ]
    if broken:
        lines += [
            "### Broken Links",
            "| Status | URL | Referenced By |",
            "| --- | --- | --- |",
        ]
        for r in broken:
            refs = ", ".join(r["refs"][:3])
            lines.append(f"| {r['status']} | {r['url']} | `{refs}` |")
        lines.append("")
    if warn:
        lines += [
            "### WAF / Timeout Warnings",
            "| Status | URL | Referenced By |",
            "| --- | --- | --- |",
        ]
        for r in warn:
            refs = ", ".join(r["refs"][:3])
            lines.append(f"| {r['status']} | {r['url']} | `{refs}` |")
        lines.append("")

    with open(summary_path, "a", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


def run_link_check(
    data_dir: Path = DATA_DIR,
    timeout: float = 15.0,
    workers: int = 6,
) -> dict[str, Any]:
    """Run HTTPS checks across all unique external source URLs in data/*.json and return structured summary."""
    url_map = collect_urls(data_dir)
    results: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(check_one_url, u, timeout): u for u in sorted(url_map)}
        for fut in concurrent.futures.as_completed(futures):
            u = futures[fut]
            cat, status, detail = fut.result()
            results.append({"url": u, "category": cat, "status": status, "detail": detail, "refs": url_map[u]})

    results.sort(key=lambda r: ({"broken": 0, "warn": 1, "ok": 2}[r["category"]], r["url"]))
    broken = [r for r in results if r["category"] == "broken"]
    warn = [r for r in results if r["category"] == "warn"]
    ok = [r for r in results if r["category"] == "ok"]
    return {
        "totalChecked": len(results),
        "okCount": len(ok),
        "warnCount": len(warn),
        "brokenCount": len(broken),
        "broken": broken,
        "warn": warn,
        "results": results,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Check external source links in data/*.json")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--dry-run", action="store_true", help="List extracted URLs without making HTTP requests")
    parser.add_argument("--timeout", type=float, default=15.0)
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--json-out", type=Path, default=None, help="Write structured JSON link check report")
    args = parser.parse_args()

    url_map = collect_urls(args.data_dir)
    if args.dry_run:
        print(f"Found {len(url_map)} unique external source URLs.")
        for u in sorted(url_map):
            print(f"  {u}  ({', '.join(url_map[u][:3])})")
        return 0

    report = run_link_check(data_dir=args.data_dir, timeout=args.timeout, workers=args.workers)
    results = report["results"]
    write_step_summary(results)

    if args.json_out:
        args.json_out.parent.mkdir(parents=True, exist_ok=True)
        args.json_out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    broken = report["broken"]
    warn = report["warn"]
    ok_count = report["okCount"]

    print(f"Link check summary: {ok_count} OK, {len(warn)} warnings (WAF/timeout), {len(broken)} broken.")
    for r in warn:
        print(f"  WARN   [{r['status']}] {r['url']} ({', '.join(r['refs'][:2])})")
    for r in broken:
        print(f"  BROKEN [{r['status']}] {r['url']} ({', '.join(r['refs'][:2])}) {r['detail']}")

    return 1 if broken else 0


if __name__ == "__main__":
    sys.exit(main())
