#!/usr/bin/env python3
"""
Mechanical Prose-Number vs. Analysis-Packet Verifier for Compute & Power RegWatch.

Enforces Rule 4 ("all prose numbers come from code / verified primary sources"):
extracts every dollar/euro figure, percentage, basis-point figure, and DSCR
multiple from a Markdown report and verifies that each number appears in:
  1. `analysis_packet.json` (Stage 2 pure-code output), OR
  2. `data/credit_deals.json` (Stage 1 quote-locked SEC filing fields & quotes), OR
  3. The audited primary regulatory constants registry (Dominion PUR-2025-00058 /
     Compliance Tariff Sec. XXVII.D, Texas 16 TAC §25.194, ERCOT Batch Zero
     PUCT 59142, PJM BRA, BPA BP/TC-27R Dec 16-17 Workshop).

Catches base-mixing prose math bugs (e.g., citing "52.76% ex-Oracle" when the
true ex-Oracle corporate share is 28.66%) mechanically before publication.

Usage:
    python scripts/check_report_numbers.py \
        --report path/to/report.md \
        --packet path/to/analysis_packet.json
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"

# Audited primary regulatory constants (directly verified from cached PDFs/HTMLs/FR JSONs)
VERIFIED_REG_CONSTANTS: dict[str, set[float]] = {
    "pct": {
        70.0,   # Dominion 70% credit reduction / exemption
        85.0,   # Dominion 85% D&T minimum demand
        60.0,   # Dominion 60% Generation minimum demand
        20.0,   # Dominion 20%/yr min ramp; Texas 16 TAC 25.194 20% withdrawal subtraction
        100.0,  # Full collateral / 100% conservation / 100% sweep
        0.0,    # 0.00% floor / $0
    },
    "usd_m": {
        1.5,    # Dominion $1.5M/MW or $1.5M/MVA
        0.45,   # Dominion $450k/MW or $450k/MVA (30% of $1.5M)
        0.05,   # Texas 16 TAC 25.194 $50,000/MW
        0.1,    # Texas 16 TAC 25.194 $100,000 study fee
        0.001,  # $1,000 principal bond denomination
    },
    "raw_money": {
        329.17, # PJM BRA 2026/27 $/MW-day
        333.44, # PJM BRA 2027/28 $/MW-day
        325.0,  # PJM BRA 2028/29 $/MW-day
        2.043,  # BPA BP/TC-27R $/kW-month
        50000.0,# TX 16 TAC 25.194 $50,000/MW
        100000.0,# TX 16 TAC 25.194 $100,000 study fee
        450.0,  # $450k
        1000.0, # $1,000 principal bond denomination
    },
    "dscr": {
        10.0,   # Dominion >10x Liquidity test
        1.1,    # Hut 8 / Galaxy 1.1:1.0 optional redemption DSCR trigger
        1.35,   # Illustrative 1.35x PUE ratio (also in analysis_packet.json)
        1.54,   # Galaxy 400/260 utility-to-IT ratio (also in analysis_packet.json)
    },
    "bps": {
        25.0,
        50.0,
    },
}

MONEY_RE = re.compile(
    r"(?:\\?\$|€)\s*(\d[\d,]*(?:\.\d+)?)\s*(billion|million|B|M|k)?\b",
    re.IGNORECASE,
)
PCT_RE = re.compile(r"(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*%")
BPS_RE = re.compile(r"(?<![A-Za-z0-9.])(\d+(?:\.\d+)?)\s*(?:bps|basis points)\b", re.IGNORECASE)
DSCR_RE = re.compile(r"(?<![A-Za-z0-9.])(\d+\.\d+)\s*x\b")


def _walk_numbers(obj: Any, out: set[float]) -> None:
    if isinstance(obj, bool) or obj is None:
        return
    if isinstance(obj, (int, float)):
        out.add(float(obj))
    elif isinstance(obj, dict):
        for v in obj.values():
            _walk_numbers(v, out)
    elif isinstance(obj, list):
        for v in obj:
            _walk_numbers(v, out)


def _extract_quoted_numbers(deals_doc: dict[str, Any]) -> tuple[set[float], set[float], set[float], set[float]]:
    """Extract literal money/pct/dscr/bps numbers from verified source_quotes and summaries in credit_deals.json."""
    money_m: set[float] = set()
    raw_money: set[float] = set()
    pcts: set[float] = set()
    dscrs: set[float] = set()

    for d in deals_doc.get("deals") or []:
        texts = list((d.get("source_quotes") or {}).values())
        if d.get("use_of_proceeds_quote"):
            texts.append(str(d["use_of_proceeds_quote"]))
        # Also include curated deal summary/collateralSummary (which carry audited deal facts like $89.7M capped calls, $4,137.0M net proceeds, $925M drawn, $200M available, $150M liquidity, $3.0B market cap, 22.50% premium)
        for fld in ("collateralSummary", "summary", "couponOrSpread"):
            if d.get(fld):
                texts.append(str(d[fld]))
        blob = " ".join(texts)
        for m in MONEY_RE.finditer(blob):
            num = float(m.group(1).replace(",", ""))
            unit = (m.group(2) or "").lower()
            raw_money.add(num)
            if unit in ("b", "billion"):
                money_m.add(round(num * 1000.0, 3))
            elif unit in ("m", "million"):
                money_m.add(round(num, 3))
            elif unit == "k":
                money_m.add(round(num / 1000.0, 4))
            elif num >= 1_000_000:
                money_m.add(round(num / 1_000_000.0, 3))
        for m in PCT_RE.finditer(blob):
            pcts.add(float(m.group(1)))
        for m in DSCR_RE.finditer(blob):
            dscrs.add(float(m.group(1)))
    return money_m, raw_money, pcts, dscrs


def _approx_in(val: float, allowed: set[float], tol: float) -> bool:
    return any(abs(val - a) <= tol for a in allowed)


def check_report_numbers(
    markdown_text: str,
    packet: dict[str, Any],
    deals_doc: dict[str, Any],
) -> dict[str, Any]:
    """Verify every numeric dollar, percentage, bps, and multiple figure in the report."""
    packet_nums: set[float] = set()
    _walk_numbers(packet, packet_nums)

    # Also allow positive/absolute values of deltas (e.g. -250 bps -> 250 bps)
    packet_abs = {abs(x) for x in packet_nums}

    deal_money_m, deal_raw_money, deal_pcts, deal_dscrs = _extract_quoted_numbers(deals_doc)

    # Build authorized pools
    auth_money_m = packet_abs | deal_money_m | VERIFIED_REG_CONSTANTS["usd_m"]
    auth_raw_money = packet_abs | deal_raw_money | VERIFIED_REG_CONSTANTS["raw_money"]
    auth_pcts = packet_abs | deal_pcts | VERIFIED_REG_CONSTANTS["pct"]
    auth_bps = packet_abs | VERIFIED_REG_CONSTANTS["bps"] | {round(p * 100.0, 1) for p in auth_pcts if p <= 20.0}
    auth_dscrs = packet_abs | deal_dscrs | VERIFIED_REG_CONSTANTS["dscr"]

    # Also allow B-scaled values from packet_abs (e.g. 51489 -> 51.489, 51.49, 51.5)
    for x in list(auth_money_m):
        if x >= 100:
            auth_money_m.add(round(x, 2))

    violations: list[dict[str, Any]] = []
    checked = 0
    in_code = False

    for line_no, raw_line in enumerate(markdown_text.splitlines(), start=1):
        stripped = raw_line.strip()
        if stripped.startswith("```"):
            in_code = not in_code
            continue
        if in_code or not stripped:
            continue
        # Remove markdown links/URLs, HTML comments, and Claim IDs before scanning numbers
        clean = re.sub(r"<!--.*?-->", " ", stripped)
        clean = re.sub(r"https?://[^\s)]+", " ", clean)
        clean = re.sub(r"\[(Q|REG):[^\]]+\]", " ", clean)

        # 1. Money tokens
        for m in MONEY_RE.finditer(clean):
            raw_tok = m.group(0)
            num_str = m.group(1).replace(",", "")
            num = float(num_str)
            unit = (m.group(2) or "").lower()
            checked += 1
            if unit in ("b", "billion"):
                val_m = num * 1000.0
                # Exact 2-decimal rounding in billions (tol=6M) OR 1-decimal / integer prose rounding (half-up or half-even)
                dec_places = len(num_str.split(".")[1]) if "." in num_str else 0
                ok = _approx_in(val_m, auth_money_m, tol=6.0)
                if not ok and dec_places == 1:
                    ok = any(abs((a / 1000.0) - num) <= 0.05 + 1e-9 for a in auth_money_m if a >= 50.0)
                elif not ok and dec_places == 0:
                    ok = any(abs((a / 1000.0) - num) <= 0.5 + 1e-9 for a in auth_money_m if a >= 500.0)
            elif unit in ("m", "million"):
                dec_places = len(num_str.split(".")[1]) if "." in num_str else 0
                ok = _approx_in(num, auth_money_m, tol=0.15)
                if not ok and dec_places == 0:
                    ok = any(abs(a - num) <= 0.5 + 1e-9 for a in auth_money_m)
            elif unit == "k":
                val_m = num / 1000.0
                ok = _approx_in(val_m, auth_money_m, tol=0.01) or _approx_in(num, auth_raw_money, tol=0.5)
            else:
                ok = _approx_in(num, auth_raw_money, tol=0.05) or _approx_in(num, auth_money_m, tol=0.15)
            if not ok:
                violations.append(
                    {
                        "line": line_no,
                        "kind": "UNBACKED_MONEY",
                        "token": raw_tok,
                        "context": clean[:140],
                    }
                )

        # 2. Percentage tokens (allow 0.06 tolerance for decimal rounding, or integer prose rounding like 66% for 66.38%)
        for m in PCT_RE.finditer(clean):
            raw_tok = m.group(0)
            val_str = m.group(1)
            val = float(val_str)
            checked += 1
            ok = _approx_in(val, auth_pcts, tol=0.06)
            if not ok and "." not in val_str:
                ok = any(abs(a - val) <= 0.5 + 1e-9 for a in auth_pcts)
            if not ok:
                violations.append(
                    {
                        "line": line_no,
                        "kind": "UNBACKED_PERCENTAGE",
                        "token": raw_tok,
                        "context": clean[:140],
                    }
                )

        # 3. Basis-point tokens
        for m in BPS_RE.finditer(clean):
            raw_tok = m.group(0)
            val_str = m.group(1)
            val = float(val_str)
            checked += 1
            ok = _approx_in(val, auth_bps, tol=0.6)
            if not ok and "." not in val_str:
                ok = any(abs(a - val) <= 0.5 + 1e-9 for a in auth_bps)
            if not ok:
                violations.append(
                    {
                        "line": line_no,
                        "kind": "UNBACKED_BPS",
                        "token": raw_tok,
                        "context": clean[:140],
                    }
                )

        # 4. DSCR / Multiple tokens
        for m in DSCR_RE.finditer(clean):
            raw_tok = m.group(0)
            val = float(m.group(1))
            checked += 1
            if not _approx_in(val, auth_dscrs, tol=0.015):
                violations.append(
                    {
                        "line": line_no,
                        "kind": "UNBACKED_MULTIPLE",
                        "token": raw_tok,
                        "context": clean[:140],
                    }
                )

    return {
        "passed": len(violations) == 0,
        "numbers_checked": checked,
        "violation_count": len(violations),
        "violations": violations,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify every number in a Markdown report appears in analysis_packet.json or verified sources.")
    parser.add_argument("--report", type=Path, required=True, help="Path to Markdown report")
    parser.add_argument("--packet", type=Path, required=True, help="Path to analysis_packet.json")
    parser.add_argument("--deals", type=Path, default=DATA_DIR / "credit_deals.json", help="Path to credit_deals.json")
    parser.add_argument("--out", type=Path, default=None, help="Optional JSON output path")
    args = parser.parse_args(argv)

    md_text = args.report.read_text(encoding="utf-8")
    packet = json.loads(args.packet.read_text(encoding="utf-8"))
    deals_doc = json.loads(args.deals.read_text(encoding="utf-8"))
    res = check_report_numbers(md_text, packet, deals_doc)

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")

    print(
        f"Number Check: {'PASS' if res['passed'] else 'FAIL'} | "
        f"numbers_checked={res['numbers_checked']} | violations={res['violation_count']}"
    )
    for v in res["violations"]:
        print(f"  [{v['kind']}] L{v['line']}: {v['token']} | {v['context']}")
    return 0 if res["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
