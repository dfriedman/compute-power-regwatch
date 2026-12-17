#!/usr/bin/env python3
"""
Stage 1 Mechanical Primary-Source Quote Auditor for Compute & Power RegWatch.

Verifies that every verbatim quote in `data/credit_deals.json` (`source_quotes`
and `use_of_proceeds_quote`) appears verbatim (modulo whitespace/quote/dash
normalization) inside the primary SEC EDGAR filing (or listed supplemental SEC
exhibit URL) downloaded to the local cache.

Usage:
    python scripts/audit_quotes.py                  # Verify against local .cache/filings/
    python scripts/audit_quotes.py --fetch          # Fetch missing filings from SEC EDGAR, then verify
    python scripts/audit_quotes.py --report-out .cache/filings/quote_audit_report.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
DEFAULT_CACHE_DIR = ROOT_DIR / ".cache" / "filings"
SEC_USER_AGENT = "ComputePowerRegWatch/1.0 (dave@davefriedman.co)"


class _HTMLTextExtractor(HTMLParser):
    """Stdlib HTML-to-text extractor matching SEC EDGAR HTML filings."""

    def __init__(self) -> None:
        super().__init__()
        self._skip = 0
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in ("script", "style", "head", "noscript"):
            self._skip += 1
        elif t in ("p", "div", "tr", "li", "br", "h1", "h2", "h3", "h4", "table", "td", "th"):
            self._parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("script", "style", "head", "noscript") and self._skip > 0:
            self._skip -= 1

    def handle_data(self, data: str) -> None:
        if self._skip == 0:
            self._parts.append(data)

    def text(self) -> str:
        return unescape("".join(self._parts))


def html_to_text(raw_html: str) -> str:
    parser = _HTMLTextExtractor()
    parser.feed(raw_html)
    txt = parser.text().replace("\xa0", " ").replace("\u200b", "")
    lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in txt.splitlines()]
    return "\n".join(ln for ln in lines if ln)


def normalize_text(text: str) -> str:
    """Normalize typography and whitespace while preserving every word, digit, and punctuation mark."""
    s = unescape(text)
    s = s.replace("\u2018", "'").replace("\u2019", "'")
    s = s.replace("\u201c", '"').replace("\u201d", '"')
    s = s.replace("\u2013", "-").replace("\u2014", "-")
    s = s.replace("\xa0", " ").replace("\u2009", " ").replace("\u202f", " ").replace("\u200b", "")
    s = re.sub(r"\s+", " ", s).strip()
    return s


def _url_cache_stem(url: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9._-]+", "_", url.split("/")[-1])[:48]
    h = hashlib.sha256(url.encode("utf-8")).hexdigest()[:12]
    return f"url_{slug}_{h}"


def _fetch_sec_text(url: str, cache_dir: Path, stem: str) -> Path:
    cache_dir.mkdir(parents=True, exist_ok=True)
    txt_path = cache_dir / f"{stem}.txt"
    raw_path = cache_dir / f"{stem}.htm"
    req = urllib.request.Request(url, headers={"User-Agent": SEC_USER_AGENT, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw_bytes = resp.read()
    raw_path.write_bytes(raw_bytes)
    txt = html_to_text(raw_bytes.decode("utf-8", errors="replace"))
    txt_path.write_text(txt, encoding="utf-8")
    time.sleep(0.2)
    return txt_path


def _resolve_cached_texts(
    deal: dict[str, Any],
    cache_dir: Path,
    fetch: bool = False,
) -> tuple[list[tuple[str, str]], list[str]]:
    """Return list of (source_url, normalized_text) for the deal's primary + supplemental URLs."""
    texts: list[tuple[str, str]] = []
    missing: list[str] = []
    did = deal["id"]

    # Primary URL: check deal-id cache file first, then URL-hash cache file
    primary_url = deal["sourceUrl"]
    p_by_id = cache_dir / f"{did}.txt"
    p_by_url = cache_dir / f"{_url_cache_stem(primary_url)}.txt"
    if p_by_id.exists():
        texts.append((primary_url, normalize_text(p_by_id.read_text(encoding="utf-8", errors="replace"))))
    elif p_by_url.exists():
        texts.append((primary_url, normalize_text(p_by_url.read_text(encoding="utf-8", errors="replace"))))
    elif fetch:
        try:
            saved = _fetch_sec_text(primary_url, cache_dir, did)
            texts.append((primary_url, normalize_text(saved.read_text(encoding="utf-8", errors="replace"))))
        except Exception as exc:
            missing.append(f"{primary_url} (fetch error: {exc})")
    else:
        missing.append(f"{primary_url} (not cached; run with --fetch)")

    # Supplemental SEC URLs (e.g., Exhibit 99.1 or 10-K site table)
    for supp_url in deal.get("supplemental_source_urls") or []:
        fname = supp_url.split("/")[-1]
        candidates = [
            cache_dir / f"{_url_cache_stem(supp_url)}.txt",
            cache_dir / f"nebius-6k-{fname}.txt",
            cache_dir / "corz-10k.txt" if "core-20251231" in fname else cache_dir / f"{fname}.txt",
        ]
        found = next((c for c in candidates if c.exists()), None)
        if found is not None:
            texts.append((supp_url, normalize_text(found.read_text(encoding="utf-8", errors="replace"))))
        elif fetch:
            try:
                saved = _fetch_sec_text(supp_url, cache_dir, _url_cache_stem(supp_url))
                texts.append((supp_url, normalize_text(saved.read_text(encoding="utf-8", errors="replace"))))
            except Exception as exc:
                missing.append(f"{supp_url} (fetch error: {exc})")
        else:
            missing.append(f"{supp_url} (not cached; run with --fetch)")

    return texts, missing


def audit_deal_quotes(
    deal: dict[str, Any],
    source_texts: list[tuple[str, str]],
) -> dict[str, Any]:
    """Check every quote in a single deal against its normalized primary source texts."""
    checks: list[dict[str, Any]] = []
    quotes_to_check: list[tuple[str, str]] = []

    for k, v in (deal.get("source_quotes") or {}).items():
        quotes_to_check.append((f"source_quotes.{k}", str(v)))
    if deal.get("use_of_proceeds_quote"):
        quotes_to_check.append(("use_of_proceeds_quote", str(deal["use_of_proceeds_quote"])))

    passed = 0
    failed = 0
    for field_name, raw_quote in quotes_to_check:
        norm_q = normalize_text(raw_quote)
        matched_url: str | None = None
        matched_offset: int | None = None
        for src_url, norm_body in source_texts:
            idx = norm_body.find(norm_q)
            if idx != -1:
                matched_url = src_url
                matched_offset = idx
                break
        ok = matched_url is not None
        if ok:
            passed += 1
        else:
            failed += 1
        checks.append(
            {
                "field": field_name,
                "passed": ok,
                "matched_url": matched_url,
                "char_offset": matched_offset,
                "quote_preview": raw_quote[:120] + ("…" if len(raw_quote) > 120 else ""),
            }
        )

    return {
        "deal_id": deal["id"],
        "ticker": deal.get("ticker"),
        "passed": passed,
        "failed": failed,
        "total": len(checks),
        "checks": checks,
    }


def audit_credit_deals(
    deals_doc: dict[str, Any],
    cache_dir: Path = DEFAULT_CACHE_DIR,
    fetch: bool = False,
) -> dict[str, Any]:
    """Run mechanical verbatim quote verification across all deals in credit_deals.json."""
    deals = deals_doc.get("deals") or []
    results: list[dict[str, Any]] = []
    missing_files: list[dict[str, Any]] = []
    total_quotes = 0
    total_passed = 0
    total_failed = 0

    for deal in deals:
        texts, missing = _resolve_cached_texts(deal, cache_dir, fetch=fetch)
        if missing:
            missing_files.append({"deal_id": deal["id"], "missing": missing})
        res = audit_deal_quotes(deal, texts)
        results.append(res)
        total_quotes += res["total"]
        total_passed += res["passed"]
        total_failed += res["failed"]

    return {
        "audited_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "deals_audited": len(deals),
        "total_quotes": total_quotes,
        "passed_quotes": total_passed,
        "failed_quotes": total_failed,
        "missing_sources": missing_files,
        "all_passed": total_failed == 0 and len(missing_files) == 0 and total_quotes > 0,
        "deals": results,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify verbatim quotes in data/credit_deals.json against cached SEC filings.")
    parser.add_argument("--deals", type=Path, default=DATA_DIR / "credit_deals.json", help="Path to credit_deals.json")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_DIR, help="Directory holding cached filing .txt files")
    parser.add_argument("--fetch", action="store_true", help="Download missing filings from SEC EDGAR before verifying")
    parser.add_argument("--report-out", type=Path, default=None, help="Optional path to write JSON audit report")
    args = parser.parse_args(argv)

    deals_doc = json.loads(args.deals.read_text(encoding="utf-8"))
    report = audit_credit_deals(deals_doc, cache_dir=args.cache_dir, fetch=args.fetch)

    if args.report_out:
        args.report_out.parent.mkdir(parents=True, exist_ok=True)
        args.report_out.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print(
        f"Quote Audit: {report['passed_quotes']}/{report['total_quotes']} quotes matched verbatim "
        f"across {report['deals_audited']} SEC filings (failed={report['failed_quotes']}, "
        f"missing_sources={len(report['missing_sources'])})."
    )
    if report["missing_sources"]:
        for m in report["missing_sources"]:
            print(f"  [MISSING] {m['deal_id']}: {'; '.join(m['missing'])}")
    for d in report["deals"]:
        for chk in d["checks"]:
            if not chk["passed"]:
                print(f"  [FAIL] {d['deal_id']} :: {chk['field']} -> {chk['quote_preview']}")

    return 0 if report["all_passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
