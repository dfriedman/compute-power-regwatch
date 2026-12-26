#!/usr/bin/env python3
"""
Daily Silicon Data GPU Rental Index Collector (Zero-Dependency Python 3.11 Stdlib).

Fetches public Silicon Data H100 (SDH100RT) and B200 (SDB200RT) index pages,
extracts daily price series, validates sanity bounds ($0.50-$25.00/hr, monotonic
dates), merges into data/compute_prices.json (preserving full historical series),
and computes 7d/30d changes and 30d annualized realized volatility.

Safety rule: On network/parser failure with --allow-stale, preserves the existing
last-known-good data/compute_prices.json rather than blanking it out.

Usage:
  python scripts/collect_compute_prices.py --allow-stale
  python scripts/collect_compute_prices.py --from-local-dir <dir>
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUTPUT_PATH = DATA_DIR / "compute_prices.json"

SILICON_H100_URL = "https://www.silicondata.com/products/silicon-index/h100"
SILICON_B200_URL = "https://www.silicondata.com/products/silicon-index/b200"

USER_AGENT = "ComputePowerRegWatch/2.0 (https://dfriedman.github.io/compute-power-regwatch/)"

# Matches both escaped Next.js RSC JSON (\"date\":\"2026-12-25\",\"price\":3.12)
# and unescaped JSON ("date":"2026-12-25","price":3.12).
SERIES_PAIR_RE = re.compile(
    r'\\?"date\\?"\s*:\s*\\?"(202[3-9]-\d{2}-\d{2})\\?"\s*,\s*\\?"price\\?"\s*:\s*([0-9]+(?:\.[0-9]+)?)'
)

MIN_SANE_PRICE = 0.50
MAX_SANE_PRICE = 25.00


def parse_series_from_html(raw_html: str, expected_min: float = MIN_SANE_PRICE, expected_max: float = MAX_SANE_PRICE) -> list[dict[str, Any]]:
    """Extract monotonic daily price series from a Silicon Data index HTML page.

    Silicon Data pages can embed both H100 and B200 series inside RSC payloads;
    this separates contiguous chronological runs and selects the run whose latest
    price falls within [expected_min, expected_max].
    """
    raw_pairs = SERIES_PAIR_RE.findall(raw_html)
    if not raw_pairs:
        return []

    # Split into contiguous chronological runs (whenever date moves backwards or repeats at run start)
    runs: list[list[tuple[str, float]]] = []
    cur: list[tuple[str, float]] = []
    for d_str, p_str in raw_pairs:
        try:
            price = float(p_str)
        except ValueError:
            continue
        if not (MIN_SANE_PRICE <= price <= MAX_SANE_PRICE):
            continue
        if cur and d_str <= cur[-1][0]:
            runs.append(cur)
            cur = [(d_str, price)]
        else:
            cur.append((d_str, price))
    if cur:
        runs.append(cur)

    # Filter runs matching target chip price range and pick the longest valid run
    matching = [
        r for r in runs
        if len(r) >= 5 and expected_min <= r[-1][1] <= expected_max
    ]
    if not matching:
        return []
    best = max(matching, key=lambda r: (len(r), r[-1][0]))

    by_date: dict[str, float] = {}
    for d_str, price in best:
        by_date[d_str] = round(price, 4)
    return [{"date": d, "price": by_date[d]} for d in sorted(by_date)]


def merge_series(existing: list[dict[str, Any]], incoming: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_date: dict[str, float] = {}
    for row in existing or []:
        d = str(row.get("date") or "")
        p = row.get("price")
        if d and isinstance(p, (int, float)) and MIN_SANE_PRICE <= float(p) <= MAX_SANE_PRICE:
            by_date[d] = round(float(p), 4)
    for row in incoming or []:
        d = str(row.get("date") or "")
        p = row.get("price")
        if d and isinstance(p, (int, float)) and MIN_SANE_PRICE <= float(p) <= MAX_SANE_PRICE:
            by_date[d] = round(float(p), 4)
    return [{"date": d, "price": by_date[d]} for d in sorted(by_date)]


def compute_series_stats(series: list[dict[str, Any]]) -> dict[str, Any]:
    if not series:
        return {
            "date": None,
            "price": None,
            "change7dPct": None,
            "change30dPct": None,
            "min30d": None,
            "max30d": None,
            "realizedVol30dPct": None,
            "pointCount": 0,
        }
    latest = series[-1]
    latest_p = float(latest["price"])
    latest_dt = datetime.strptime(latest["date"], "%Y-%m-%d").date()

    def _find_prior(target_days: int) -> float | None:
        best_p: float | None = None
        min_gap = target_days - 2 if target_days >= 28 else target_days
        for row in series[:-1]:
            dt = datetime.strptime(row["date"], "%Y-%m-%d").date()
            gap = (latest_dt - dt).days
            if gap >= min_gap:
                best_p = float(row["price"])
        return best_p

    p7 = _find_prior(7)
    p30 = _find_prior(30)
    chg7 = round(((latest_p - p7) / p7) * 100.0, 2) if p7 else None
    chg30 = round(((latest_p - p30) / p30) * 100.0, 2) if p30 else None

    recent30 = [
        float(r["price"])
        for r in series
        if (latest_dt - datetime.strptime(r["date"], "%Y-%m-%d").date()).days <= 30
    ]
    min30 = round(min(recent30), 2) if recent30 else None
    max30 = round(max(recent30), 2) if recent30 else None

    vol30: float | None = None
    if len(recent30) >= 6:
        log_rets = [math.log(recent30[i] / recent30[i - 1]) for i in range(1, len(recent30)) if recent30[i - 1] > 0]
        if len(log_rets) >= 5:
            mean_r = sum(log_rets) / len(log_rets)
            var_r = sum((r - mean_r) ** 2 for r in log_rets) / (len(log_rets) - 1)
            vol30 = round(math.sqrt(var_r) * math.sqrt(365.0) * 100.0, 1)

    return {
        "date": latest["date"],
        "price": round(latest_p, 2),
        "change7dPct": chg7,
        "change30dPct": chg30,
        "min30d": min30,
        "max30d": max30,
        "realizedVol30dPct": vol30,
        "pointCount": len(series),
    }


def _fetch_html(url: str, timeout: int = 20) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def _load_exchange_status(data_dir: Path) -> list[dict[str, Any]]:
    """Pull compact NYMEX / ICE launch-status summary from dockets.json & matrix.json."""
    out: list[dict[str, Any]] = []
    dockets_path = data_dir / "dockets.json"
    if dockets_path.exists():
        dks = json.loads(dockets_path.read_text(encoding="utf-8")).get("dockets", [])
        by_id = {d.get("id"): d for d in dks}
        nymex = by_id.get("cftc-nymex-silicon-data-gpu-futures")
        if nymex:
            out.append(
                {
                    "venue": "NYMEX / CME Group",
                    "contracts": "GPU1 (H100) · GPU2 (B200) · 730 GPU-hr",
                    "status": nymex.get("status") or "Under CFTC Reg. 40.3 Review",
                    "docketId": nymex.get("id"),
                    "sourceUrl": nymex.get("primaryUrl") or SILICON_H100_URL,
                }
            )
    matrix_path = data_dir / "matrix.json"
    if matrix_path.exists():
        venues = json.loads(matrix_path.read_text(encoding="utf-8")).get("computeDerivativesMatrix", [])
        for v in venues:
            if "ice" in str(v.get("venue") or "").lower():
                out.append(
                    {
                        "venue": v.get("venue"),
                        "contracts": v.get("product") or "OCPI GPU Futures",
                        "status": v.get("status") or "Announced / Pending",
                        "docketId": "cftc-compute-index-venues-oversight",
                        "sourceUrl": v.get("sourceUrl") or SILICON_H100_URL,
                    }
                )
                break
    return out


def collect_compute_prices(
    output_path: Path = OUTPUT_PATH,
    data_dir: Path = DATA_DIR,
    from_local_dir: Path | None = None,
    allow_stale: bool = False,
) -> dict[str, Any]:
    existing: dict[str, Any] = {}
    if output_path.exists():
        try:
            existing = json.loads(output_path.read_text(encoding="utf-8"))
        except Exception:
            existing = {}

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    h100_in: list[dict[str, Any]] = []
    b200_in: list[dict[str, Any]] = []
    fetch_error: str | None = None

    try:
        if from_local_dir is not None:
            h_file = from_local_dir / "silicondata_h100_live.html"
            b_file = from_local_dir / "silicondata_b200_live.html"
            h_html = h_file.read_text(encoding="utf-8", errors="replace") if h_file.exists() else ""
            b_html = b_file.read_text(encoding="utf-8", errors="replace") if b_file.exists() else h_html
        else:
            h_html = _fetch_html(SILICON_H100_URL)
            b_html = _fetch_html(SILICON_B200_URL)

        # H100 prints historically ~$1.50-$5.00/hr; B200 prints ~$4.50-$16.00/hr
        h100_in = parse_series_from_html(h_html, expected_min=0.80, expected_max=5.20)
        b200_in = parse_series_from_html(b_html, expected_min=4.50, expected_max=18.00)
        if not b200_in and h_html:
            b200_in = parse_series_from_html(h_html, expected_min=4.50, expected_max=18.00)
        if not h100_in and b_html:
            h100_in = parse_series_from_html(b_html, expected_min=0.80, expected_max=5.20)
    except Exception as exc:
        fetch_error = str(exc)

    existing_series = existing.get("series") or {}
    merged_h100 = merge_series(existing_series.get("h100") or [], h100_in)
    merged_b200 = merge_series(existing_series.get("b200") or [], b200_in)

    stale = bool(fetch_error or (not h100_in and not b200_in))
    if stale and not merged_h100 and not merged_b200:
        if allow_stale:
            print(f"WARNING: Unable to fetch compute prices ({fetch_error or 'no series parsed'}) and no cached data exists.", file=sys.stderr)
            return existing
        raise RuntimeError(f"Failed to fetch Silicon Data series: {fetch_error or 'parser returned 0 points'}")

    if stale and allow_stale and existing:
        existing["lastAttemptAt"] = now_iso
        existing["stale"] = True
        if fetch_error:
            existing["lastError"] = fetch_error
        output_path.write_text(json.dumps(existing, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Preserved last-known-good {output_path.name} (stale=true: {fetch_error or 'no new points'}).")
        return existing

    h_stats = compute_series_stats(merged_h100)
    b_stats = compute_series_stats(merged_b200)
    ratio = (
        round(float(b_stats["price"]) / float(h_stats["price"]), 2)
        if h_stats["price"] and b_stats["price"]
        else None
    )
    as_of = max([d for d in (h_stats["date"], b_stats["date"]) if d] or [now_iso[:10]])

    doc = {
        "schemaVersion": "1.0",
        "provider": "Silicon Data",
        "asOfDate": as_of,
        "updatedAt": now_iso,
        "stale": False,
        "sources": {
            "h100": {"ticker": "SDH100RT", "label": "Nvidia H100 Rental Index", "url": SILICON_H100_URL},
            "b200": {"ticker": "SDB200RT", "label": "Nvidia B200 Rental Index", "url": SILICON_B200_URL},
        },
        "latest": {
            "h100": h_stats,
            "b200": b_stats,
            "b200ToH100Ratio": ratio,
        },
        "exchangeStatus": _load_exchange_status(data_dir),
        "series": {
            "h100": merged_h100,
            "b200": merged_b200,
        },
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return doc


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Collect daily Silicon Data H100 & B200 GPU rental indices.")
    parser.add_argument("--output", type=Path, default=OUTPUT_PATH)
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--from-local-dir", type=Path, default=None, help="Parse saved silicondata_*_live.html files instead of HTTP.")
    parser.add_argument("--allow-stale", action="store_true", help="Preserve last-known-good JSON on network/parser error.")
    args = parser.parse_args(argv)

    doc = collect_compute_prices(
        output_path=args.output,
        data_dir=args.data_dir,
        from_local_dir=args.from_local_dir,
        allow_stale=args.allow_stale,
    )
    lat = (doc or {}).get("latest") or {}
    h = lat.get("h100") or {}
    b = lat.get("b200") or {}
    print(
        f"Compute prices ({doc.get('asOfDate')}): "
        f"H100=${h.get('price')}/hr ({h.get('pointCount')} pts, {h.get('change30dPct')}% 30d) | "
        f"B200=${b.get('price')}/hr ({b.get('pointCount')} pts, {b.get('change30dPct')}% 30d) | "
        f"ratio={lat.get('b200ToH100Ratio')}x"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
