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


def _numeric_surface_patterns(value: float, kind: str) -> list[str]:
    """Return canonical regex patterns that represent `value` in SEC EDGAR prose."""
    pats: list[str] = []
    if kind == "amount_m":
        # e.g., 4347 -> "$4.347 billion", "$4,347 million", "$4,347,000,000"
        # e.g., 1000 EUR -> "€1,000,000,000", "1.0 billion"
        val_int = int(round(value))
        pats.append(rf"{val_int:,}\s*(?:\.0+)?\s*million")
        pats.append(rf"{val_int:,},000,000")
        if value >= 1000:
            b = value / 1000.0
            for fmt in (f"{b:.3f}".rstrip("0").rstrip("."), f"{b:.2f}", f"{b:.1f}"):
                pats.append(rf"{re.escape(fmt)}\s*billion")
        else:
            pats.append(rf"{re.escape(f'{value:g}')}(?:\.0+)?\s*million")
    elif kind == "price_pct":
        for fmt in {f"{value:.3f}", f"{value:.2f}", f"{value:.1f}", f"{value:g}"}:
            pats.append(rf"{re.escape(fmt)}\s*%")
    elif kind == "rate_pct":
        for fmt in {f"{value:.3f}", f"{value:.2f}", f"{value:.1f}", f"{value:g}"}:
            pats.append(rf"{re.escape(fmt)}\s*%")
        if value == 0.0:
            pats.append(r"not bear regular interest")
    elif kind == "spread_bps":
        pct = value / 100.0
        for fmt in {f"{pct:.3f}", f"{pct:.2f}", f"{pct:.1f}", f"{pct:g}"}:
            pats.append(rf"{re.escape(fmt)}\s*%")
    elif kind == "dscr":
        for fmt in {f"{value:.2f}", f"{value:.1f}", f"{value:g}"}:
            pats.append(rf"{re.escape(fmt)}\s*(?:x|:1\.00|:1\.0)")
    elif kind == "mw":
        val_int = int(round(value))
        pats.append(rf"\b{val_int:,}\s*(?:megawatts|mw)\b")
        pats.append(rf"\b{val_int}\s*(?:megawatts|mw)\b")
    return pats


def _match_any_pattern(patterns: list[str], text: str) -> str | None:
    for pat in patterns:
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            return m.group(0)
    return None


def audit_value_quote_consistency(deal: dict[str, Any]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """
    Layer 2 Mechanical Value-vs-Quote Consistency Check.

    Verifies that:
      - Every populated numeric field (amount, issue_price, coupon_rate_pct,
        spread_bps_initial, min_dscr, it_mw, utility_mw) actually appears inside
        its corresponding supporting quote.
      - Populated entity/location fields (tenant_name, tenant_rating_disclosed,
        site_locations) have matching identifying tokens inside their quote.
      - Categorical fields (parent_guarantee, benchmark) satisfy lexical rules
        AND are emitted into `descriptive_queue` for independent second-model
        confirmation against the raw filing.
    """
    quotes = {k: normalize_text(str(v)) for k, v in (deal.get("source_quotes") or {}).items()}
    checks: list[dict[str, Any]] = []
    descriptive_queue: list[dict[str, Any]] = []

    def add_check(field: str, value: Any, quote_key: str, ok: bool, detail: str) -> None:
        checks.append(
            {
                "field": field,
                "value": value,
                "quote_key": quote_key,
                "passed": ok,
                "detail": detail,
            }
        )

    # 1. Principal amount (when > 0)
    ploc = deal.get("principal_local_m")
    if isinstance(ploc, (int, float)) and ploc > 0:
        q = quotes.get("amount", "")
        hit = _match_any_pattern(_numeric_surface_patterns(float(ploc), "amount_m"), q)
        add_check(
            "principal_local_m",
            ploc,
            "amount",
            hit is not None,
            f"matched '{hit}'" if hit else f"principal {ploc}M not found in source_quotes.amount",
        )

    # 2. Issue price
    ip = deal.get("issue_price")
    if ip is not None:
        q = quotes.get("issue_price", "")
        hit = _match_any_pattern(_numeric_surface_patterns(float(ip), "price_pct"), q)
        add_check(
            "issue_price",
            ip,
            "issue_price",
            hit is not None,
            f"matched '{hit}'" if hit else f"issue_price {ip}% not found in source_quotes.issue_price",
        )

    # 3. Fixed coupon rate
    cpn = deal.get("coupon_rate_pct")
    if cpn is not None:
        q = quotes.get("pricing", "")
        hit = _match_any_pattern(_numeric_surface_patterns(float(cpn), "rate_pct"), q)
        add_check(
            "coupon_rate_pct",
            cpn,
            "pricing",
            hit is not None,
            f"matched '{hit}'" if hit else f"coupon {cpn}% not found in source_quotes.pricing",
        )

    # 4. Floating spread (initial & max)
    sp_init = deal.get("spread_bps_initial")
    if sp_init is not None:
        q = quotes.get("pricing", "")
        hit = _match_any_pattern(_numeric_surface_patterns(float(sp_init), "spread_bps"), q)
        # Allow pricing grid where initial 175 bps sits inside "1.50% to 2.00%"
        if hit is None and deal.get("spread_bps_max") is not None:
            hit_max = _match_any_pattern(_numeric_surface_patterns(float(deal["spread_bps_max"]), "spread_bps"), q)
            if hit_max is not None and re.search(r"ranging from\s+\d+\.\d+%\s+to\s+\d+\.\d+%", q, re.IGNORECASE):
                hit = hit_max
        add_check(
            "spread_bps_initial",
            sp_init,
            "pricing",
            hit is not None,
            f"matched '{hit}'" if hit else f"spread {sp_init} bps not found in source_quotes.pricing",
        )

    # 5. Minimum DSCR
    mdscr = deal.get("min_dscr")
    if mdscr is not None:
        q = quotes.get("min_dscr", "")
        hit = _match_any_pattern(_numeric_surface_patterns(float(mdscr), "dscr"), q)
        add_check(
            "min_dscr",
            mdscr,
            "min_dscr",
            hit is not None,
            f"matched '{hit}'" if hit else f"min_dscr {mdscr} not found in source_quotes.min_dscr",
        )

    # 6. Capacity MW (strictly separate it_mw and utility_mw!)
    for mw_field in ("it_mw", "utility_mw"):
        mw_val = deal.get(mw_field)
        if mw_val is not None:
            q = quotes.get("capacity_mw", "")
            hit = _match_any_pattern(_numeric_surface_patterns(float(mw_val), "mw"), q)
            basis_ok = True
            if mw_field == "it_mw":
                basis_ok = bool(re.search(r"critical\s+it", q, re.IGNORECASE))
            elif mw_field == "utility_mw":
                basis_ok = bool(re.search(r"utility\s+capacity", q, re.IGNORECASE))
            add_check(
                mw_field,
                mw_val,
                "capacity_mw",
                hit is not None and basis_ok,
                f"matched '{hit}' (basis_ok={basis_ok})" if hit else f"{mw_field}={mw_val} not found in source_quotes.capacity_mw",
            )

    # 7. Tenant name / rating lexical check + descriptive confirmation queue
    tname = deal.get("tenant_name")
    trating = deal.get("tenant_rating_disclosed")
    if tname is not None:
        q = quotes.get("tenant", "")
        # Require the core proper noun token (e.g. "CoreWeave", "Microsoft", "Anthropic", "Meta Platforms")
        cleaned = re.sub(r"\b(?:subsidiary of|inc|corp|corporation|pbc|llc)\b\.?", "", tname, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,.")
        ok = bool(cleaned) and cleaned.lower() in q.lower()
        add_check("tenant_name", tname, "tenant", ok, f"token '{cleaned}' in quote" if ok else f"'{cleaned}' missing from source_quotes.tenant")
    if trating is not None:
        q = quotes.get("tenant", "")
        ok = trating.lower() in q.lower()
        add_check("tenant_rating_disclosed", trating, "tenant", ok, "exact rating phrase in quote" if ok else f"'{trating}' missing from source_quotes.tenant")

    # 8. Site locations token check
    sites = deal.get("site_locations") or []
    if sites:
        q = quotes.get("site_locations", "").lower()
        missing_sites = []
        for s in sites:
            city_token = s.split(",")[0].split("(")[0].strip().lower()
            if city_token and city_token not in q:
                missing_sites.append(s)
        add_check(
            "site_locations",
            sites,
            "site_locations",
            len(missing_sites) == 0,
            "all site tokens matched" if not missing_sites else f"missing site tokens in quote: {missing_sites}",
        )

    # 9. Benchmark & Parent Guarantee lexical checks + emit to second-model descriptive confirmation queue
    bench = deal.get("benchmark")
    if bench == "daily_compounded_sofr":
        q = quotes.get("pricing", "").lower()
        ok = "daily compounded sofr" in q
        add_check("benchmark", bench, "pricing", ok, "daily compounded sofr matched" if ok else "missing 'daily compounded sofr' in pricing quote")
    elif bench == "term_sofr":
        q = quotes.get("pricing", "").lower()
        ok = "term sofr" in q
        add_check("benchmark", bench, "pricing", ok, "term sofr matched" if ok else "missing 'term sofr' in pricing quote")

    pguar = deal.get("parent_guarantee")
    if pguar in ("unconditional", "limited_bad_acts", "limited_other", "completion_only") and "parent_guarantee" in quotes:
        q = quotes["parent_guarantee"].lower()
        if pguar == "unconditional":
            ok = any(k in q for k in ("unconditionally guaranteed", "guaranteed by the parent", "bridge facility agreement"))
        elif pguar == "limited_bad_acts":
            ok = "bad acts" in q and "limited" in q
        elif pguar == "limited_other":
            ok = "limited parent guarantees" in q or "limited" in q
        else:
            ok = "completion guarantee" in q
        add_check("parent_guarantee", pguar, "parent_guarantee", ok, f"lexical rule for '{pguar}' matched" if ok else f"quote does not support '{pguar}'")

    # Always queue categorical/descriptive mappings for independent second-model confirmation
    descriptive_queue.append(
        {
            "deal_id": deal["id"],
            "ticker": deal.get("ticker"),
            "fields_to_confirm": {
                "instrument_type": deal.get("instrument_type"),
                "collateralType": deal.get("collateralType"),
                "tenant_disclosure": deal.get("tenant_disclosure"),
                "tenant_name": deal.get("tenant_name"),
                "tenant_rating_disclosed": deal.get("tenant_rating_disclosed"),
                "parent_guarantee": deal.get("parent_guarantee"),
                "benchmark": deal.get("benchmark"),
                "grid_region": deal.get("grid_region"),
                "min_dscr": deal.get("min_dscr"),
            },
            "supporting_quotes": deal.get("source_quotes") or {},
            "sourceUrl": deal.get("sourceUrl"),
        }
    )

    return checks, descriptive_queue


def audit_deal_quotes(
    deal: dict[str, Any],
    source_texts: list[tuple[str, str]],
) -> dict[str, Any]:
    """Check every quote in a single deal against its normalized primary source texts AND verify value-vs-quote consistency."""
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

    value_checks, desc_queue = audit_value_quote_consistency(deal)
    val_passed = sum(1 for c in value_checks if c["passed"])
    val_failed = sum(1 for c in value_checks if not c["passed"])

    return {
        "deal_id": deal["id"],
        "ticker": deal.get("ticker"),
        "passed": passed,
        "failed": failed,
        "total": len(checks),
        "checks": checks,
        "value_checks_passed": val_passed,
        "value_checks_failed": val_failed,
        "value_checks_total": len(value_checks),
        "value_checks": value_checks,
        "descriptive_confirmation": desc_queue[0],
    }


def audit_credit_deals(
    deals_doc: dict[str, Any],
    cache_dir: Path = DEFAULT_CACHE_DIR,
    fetch: bool = False,
) -> dict[str, Any]:
    """Run mechanical verbatim quote verification + Layer 2 value-vs-quote checks across all deals."""
    deals = deals_doc.get("deals") or []
    results: list[dict[str, Any]] = []
    missing_files: list[dict[str, Any]] = []
    descriptive_queue: list[dict[str, Any]] = []
    total_quotes = 0
    total_passed = 0
    total_failed = 0
    total_val_checks = 0
    total_val_passed = 0
    total_val_failed = 0

    for deal in deals:
        texts, missing = _resolve_cached_texts(deal, cache_dir, fetch=fetch)
        if missing:
            missing_files.append({"deal_id": deal["id"], "missing": missing})
        res = audit_deal_quotes(deal, texts)
        results.append(res)
        descriptive_queue.append(res["descriptive_confirmation"])
        total_quotes += res["total"]
        total_passed += res["passed"]
        total_failed += res["failed"]
        total_val_checks += res["value_checks_total"]
        total_val_passed += res["value_checks_passed"]
        total_val_failed += res["value_checks_failed"]

    return {
        "audited_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "deals_audited": len(deals),
        "total_quotes": total_quotes,
        "passed_quotes": total_passed,
        "failed_quotes": total_failed,
        "total_value_checks": total_val_checks,
        "passed_value_checks": total_val_passed,
        "failed_value_checks": total_val_failed,
        "missing_sources": missing_files,
        "all_passed": (
            total_failed == 0
            and total_val_failed == 0
            and len(missing_files) == 0
            and total_quotes > 0
        ),
        "descriptive_confirmation_queue": descriptive_queue,
        "deals": results,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify verbatim quotes and value-vs-quote consistency in data/credit_deals.json.")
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
        f"Quote Audit: {report['passed_quotes']}/{report['total_quotes']} quotes matched verbatim; "
        f"Value-vs-Quote Consistency: {report['passed_value_checks']}/{report['total_value_checks']} passed "
        f"across {report['deals_audited']} SEC filings (quote_failed={report['failed_quotes']}, "
        f"value_failed={report['failed_value_checks']}, missing_sources={len(report['missing_sources'])})."
    )
    if report["missing_sources"]:
        for m in report["missing_sources"]:
            print(f"  [MISSING] {m['deal_id']}: {'; '.join(m['missing'])}")
    for d in report["deals"]:
        for chk in d["checks"]:
            if not chk["passed"]:
                print(f"  [QUOTE FAIL] {d['deal_id']} :: {chk['field']} -> {chk['quote_preview']}")
        for vchk in d["value_checks"]:
            if not vchk["passed"]:
                print(f"  [VALUE FAIL] {d['deal_id']} :: {vchk['field']}={vchk['value']} -> {vchk['detail']}")

    return 0 if report["all_passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
