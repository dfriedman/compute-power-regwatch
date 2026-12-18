#!/usr/bin/env python3
"""
Mechanical Causal-Language, Claim-ID & Anti-Self-Certification Linter.

Closes the self-labeling loophole: instead of trusting the drafting model to
remember to label causal claims as Hypotheses, this script mechanically scans
every prose sentence in a Markdown report and flags:

  1. Any sentence containing causal/explanatory language ("because", "driven by",
     "which is why", "therefore", "explains", "caused by", "due to", "reflects",
     "proves", "implies that", etc.) that NEITHER:
       (a) carries a valid Claim ID pointing to an audited quote
           (`[Q:<deal_id>:<quote_key>]` or `[REG:<doc_id>:<ref>]`), NOR
       (b) sits inside an explicitly fenced Hypothesis / Open Question block
           (`<!-- HYPOTHESIS_START --> ... <!-- HYPOTHESIS_END -->`).
  2. Any fabricated or dangling `[Q:...]` Claim ID whose `deal_id` or `quote_key`
     does not exist in `data/credit_deals.json`.
  3. Any premature author byline (`By Dave Friedman`) or unbacked self-certification
     phrase (`Primary-Source Verified`, `100% verified`) while in DRAFT mode.

Usage:
    python scripts/lint_report.py --report path/to/report.md
    python scripts/lint_report.py --report path/to/report.md --extract-hypotheses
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

CAUSAL_CUES: tuple[str, ...] = (
    r"\bbecause\b",
    r"\bdriven by\b",
    r"\bdrives\b",
    r"\bdriving\b",
    r"\banchors\b",
    r"\banchoring\b",
    r"\bwhich is why\b",
    r"\btherefore\b",
    r"\bas a result\b",
    r"\bexplains\b",
    r"\bexplain\b",
    r"\bexplaining\b",
    r"\bcreates\b",
    r"\bcreating\b",
    r"\bsets\b",
    r"\bdetermines\b",
    r"\bdismantles\b",
    r"\bcaused by\b",
    r"\bcauses\b",
    r"\battributed to\b",
    r"\bstems from\b",
    r"\baccounts for\b",
    r"\bproves\b",
    r"\bdemonstrates that\b",
    r"\bshows that\b",
    r"\bconfirms that\b",
    r"\breveals that\b",
    r"\bmeans that\b",
    r"\bimplies that\b",
    r"\bindicates that\b",
    r"\bsuggests that\b",
    r"\bleads to\b",
    r"\bforces\b",
    r"\breflects\b",
    r"\bpaused\b",
    r"\bpitched\b",
    r"\bkeeps\b.*\baligned\b",
    r"\bmandatory conditions?\b",
)

AI_FLUFF_RE = re.compile(
    r"\b(remarkable|sobering|dismantles|jaw-dropping|landmark|crucially|enormously|starkest|standout anomaly)\b",
    re.IGNORECASE,
)

LOCAL_LINK_RE = re.compile(r"file:///|[A-Za-z]:\\Users\\", re.IGNORECASE)

CAUSAL_RE = re.compile("|".join(CAUSAL_CUES), re.IGNORECASE)
CLAIM_ID_RE = re.compile(r"\[(Q|REG):([a-zA-Z0-9._-]+):([a-zA-Z0-9._-]+)\]")

ALLOWED_REG_DOCS = {
    "va-scc-final-order-2025",
    "va-dominion-tariff-2026",
    "tx-16tac-25-194",
    "ercot-puct-59142-batch-zero",
    "bpa-bp-tc-27r-workshop",
    "fr-nerc-rd27-3",
    "fr-spp-el26-68",
    "pjm-bra-prices",
}

BANNED_DRAFT_PATTERNS: tuple[tuple[str, str], ...] = (
    (r"\bby\s+dave\s+friedman\b", "Premature author byline ('By Dave Friedman') in unverified model draft."),
    (r"\bprimary-source\s+verified\b", "Unbacked self-certification badge ('Primary-Source Verified')."),
    (r"\b100%\s+verified\b", "Unbacked self-certification phrase ('100% verified')."),
)


def _split_sentences(paragraph: str) -> list[str]:
    # Protect common abbreviations and decimal numbers before splitting on sentence boundaries
    clean = re.sub(r"\s+", " ", paragraph).strip()
    if not clean:
        return []
    # Split on `. `, `? `, `! ` followed by uppercase, quote, markdown bold/bracket, or digit
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z\"'(\[*`\$0-9])", clean)
    return [p.strip() for p in parts if p.strip()]


def lint_markdown_report(
    markdown_text: str,
    deals_doc: dict[str, Any],
    *,
    published: bool = False,
) -> dict[str, Any]:
    """Mechanically lint a Markdown research report for uncited causal claims and bad Claim IDs."""
    quotes_by_deal: dict[str, set[str]] = {}
    for d in deals_doc.get("deals") or []:
        qkeys = set((d.get("source_quotes") or {}).keys())
        if d.get("use_of_proceeds_quote"):
            qkeys.add("use_of_proceeds")
        quotes_by_deal[d["id"]] = qkeys

    violations: list[dict[str, Any]] = []
    dangling_claims: list[dict[str, Any]] = []
    hypothesis_candidates: list[dict[str, Any]] = []
    valid_claim_count = 0
    causal_sentences_checked = 0
    causal_in_hypothesis_block = 0
    causal_with_claim_id = 0

    # 1. Check banned draft patterns unless explicitly published
    if not published:
        if "DRAFT" not in markdown_text[:600]:
            violations.append(
                {
                    "line": 1,
                    "kind": "MISSING_DRAFT_STAMP",
                    "detail": "Unpublished report must carry a prominent 'DRAFT' banner within the first 600 characters.",
                }
            )
        for pat, msg in BANNED_DRAFT_PATTERNS:
            for m in re.finditer(pat, markdown_text, re.IGNORECASE):
                line_no = markdown_text[: m.start()].count("\n") + 1
                violations.append({"line": line_no, "kind": "SELF_CERT_OR_BYLINE", "detail": msg})

    # 1b. Ban local filesystem links (file:/// or C:\Users\...) in any report
    for m in LOCAL_LINK_RE.finditer(markdown_text):
        line_no = markdown_text[: m.start()].count("\n") + 1
        violations.append(
            {
                "line": line_no,
                "kind": "LOCAL_FILESYSTEM_LINK",
                "detail": f"Local machine path/link ('{m.group(0)}') must be removed before sharing or publishing.",
            }
        )

    # 1c. Flag breathless AI-ism fluff words
    for m in AI_FLUFF_RE.finditer(markdown_text):
        line_no = markdown_text[: m.start()].count("\n") + 1
        violations.append(
            {
                "line": line_no,
                "kind": "EDITORIAL_FLUFF",
                "detail": f"Avoid breathless/AI-ish phrasing ('{m.group(0)}'); use plain institutional prose.",
            }
        )

    # 2. Line-by-line scan respecting code fences, tables, and HYPOTHESIS_START/END fences (HEADINGS ARE NOW LINTED!)
    in_code_block = False
    in_hypothesis_block = False
    lines = markdown_text.splitlines()

    for line_no, raw_line in enumerate(lines, start=1):
        stripped = raw_line.strip()
        if stripped.startswith("```"):
            in_code_block = not in_code_block
            continue
        if in_code_block:
            continue
        if stripped == "<!-- HYPOTHESIS_START -->":
            in_hypothesis_block = True
            continue
        if stripped == "<!-- HYPOTHESIS_END -->":
            in_hypothesis_block = False
            continue
        if not stripped or stripped.startswith("|") or stripped.startswith("---"):
            continue
        if stripped.startswith("> [!"):
            continue

        # Validate every Claim ID on this line first
        line_claims = CLAIM_ID_RE.findall(stripped)
        valid_ids_on_line: list[str] = []
        for prefix, target_id, field_ref in line_claims:
            full_tag = f"[{prefix}:{target_id}:{field_ref}]"
            if prefix == "Q":
                if target_id not in quotes_by_deal:
                    dangling_claims.append(
                        {"line": line_no, "claim_id": full_tag, "reason": f"Unknown deal_id '{target_id}'"}
                    )
                elif field_ref not in quotes_by_deal[target_id]:
                    dangling_claims.append(
                        {
                            "line": line_no,
                            "claim_id": full_tag,
                            "reason": f"Quote key '{field_ref}' not found in source_quotes for '{target_id}'",
                        }
                    )
                else:
                    valid_ids_on_line.append(full_tag)
                    valid_claim_count += 1
            elif prefix == "REG":
                if target_id not in ALLOWED_REG_DOCS:
                    dangling_claims.append(
                        {"line": line_no, "claim_id": full_tag, "reason": f"Unknown regulatory source '{target_id}'"}
                    )
                else:
                    valid_ids_on_line.append(full_tag)
                    valid_claim_count += 1

        # Strip leading heading/blockquote/list markers for sentence splitting
        prose = re.sub(r"^(?:#+\s+|(?:>\s*)*(?:[-*+]|\d+\.)\s+)", "", stripped)
        for sent in _split_sentences(prose):
            cues = [m.group(0) for m in CAUSAL_RE.finditer(sent)]
            if not cues:
                continue
            causal_sentences_checked += 1
            sent_claims = CLAIM_ID_RE.findall(sent)
            has_valid_claim = any(
                (p == "Q" and tid in quotes_by_deal and fk in quotes_by_deal[tid])
                or (p == "REG" and tid in ALLOWED_REG_DOCS)
                for p, tid, fk in sent_claims
            )
            if has_valid_claim:
                causal_with_claim_id += 1
            elif in_hypothesis_block:
                causal_in_hypothesis_block += 1
            else:
                item = {
                    "line": line_no,
                    "kind": "UNCITED_CAUSAL_CLAIM",
                    "cues": cues,
                    "sentence": sent,
                }
                violations.append(item)
                hypothesis_candidates.append(item)

    return {
        "passed": len(violations) == 0 and len(dangling_claims) == 0,
        "valid_claim_ids": valid_claim_count,
        "causal_sentences_checked": causal_sentences_checked,
        "causal_with_claim_id": causal_with_claim_id,
        "causal_in_hypothesis_block": causal_in_hypothesis_block,
        "uncited_causal_count": len(hypothesis_candidates),
        "dangling_claim_count": len(dangling_claims),
        "violations": violations,
        "dangling_claims": dangling_claims,
        "hypothesis_candidates": hypothesis_candidates,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Lint a Markdown report for uncited causal claims and Claim-ID validity.")
    parser.add_argument("--report", type=Path, required=True, help="Path to Markdown report")
    parser.add_argument("--deals", type=Path, default=DATA_DIR / "credit_deals.json", help="Path to credit_deals.json")
    parser.add_argument("--published", action="store_true", help="Allow author byline / omit DRAFT requirement (post-Stage-4)")
    parser.add_argument("--extract-hypotheses", action="store_true", help="Emit uncited causal sentences as a Hypothesis block")
    parser.add_argument("--out", type=Path, default=None, help="Optional JSON lint report output path")
    args = parser.parse_args(argv)

    md_text = args.report.read_text(encoding="utf-8")
    deals_doc = json.loads(args.deals.read_text(encoding="utf-8"))
    res = lint_markdown_report(md_text, deals_doc, published=args.published)

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")

    print(
        f"Report Lint: {'PASS' if res['passed'] else 'FAIL'} | "
        f"valid_claim_ids={res['valid_claim_ids']} | "
        f"causal_checked={res['causal_sentences_checked']} "
        f"(cited={res['causal_with_claim_id']}, fenced_hypothesis={res['causal_in_hypothesis_block']}, "
        f"uncited_FAIL={res['uncited_causal_count']}) | dangling_claims={res['dangling_claim_count']}"
    )
    for d in res["dangling_claims"]:
        print(f"  [DANGLING CLAIM] L{d['line']}: {d['claim_id']} -> {d['reason']}")
    for v in res["violations"]:
        if v["kind"] == "UNCITED_CAUSAL_CLAIM":
            print(f"  [UNCITED CAUSAL] L{v['line']} (cues={v['cues']}): {v['sentence'][:140]}")
        else:
            print(f"  [{v['kind']}] L{v['line']}: {v['detail']}")

    if args.extract_hypotheses and res["hypothesis_candidates"]:
        print("\n<!-- HYPOTHESIS_START -->")
        print("### Auto-Flagged Uncited Causal Statements (Move to Hypothesis Block or Attach Claim ID)")
        for h in res["hypothesis_candidates"]:
            print(f"- (L{h['line']}, cues={h['cues']}): {h['sentence']}")
        print("<!-- HYPOTHESIS_END -->")

    return 0 if res["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
