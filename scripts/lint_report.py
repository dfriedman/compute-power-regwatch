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
    r"\bnatural experiments?\b",
    r"\bisolates\b",
    r"\bsole public\b",
    r"\bdespite first-priority\b",
)

AI_FLUFF_RE = re.compile(
    r"\b(remarkable|sobering|dismantles|jaw-dropping|landmark|crucially|enormously|starkest|standout anomaly)\b",
    re.IGNORECASE,
)

LOCAL_LINK_RE = re.compile(r"file:///|[A-Za-z]:\\Users\\", re.IGNORECASE)

CAUSAL_RE = re.compile("|".join(CAUSAL_CUES), re.IGNORECASE)
CLAIM_ID_RE = re.compile(r"\[(Q|REG):([a-zA-Z0-9._-]+):([a-zA-Z0-9._-]+)\]")
DOCKET_OR_RULE_RE = re.compile(
    r"\b(?:Docket\s+(?:No\.?\s*)?[A-Z0-9][A-Z0-9-]{2,}|"
    r"\d+\s+TAC\s+§\s*[\d.]+|"
    r"Project\s+(?:No\.?\s*)?\d{4,6}|"
    r"(?:Senate|House)\s+Bill\s+\d+|"
    r"Act\s+\d+\s+of\s+20\d\d)\b",
    re.IGNORECASE,
)

ALLOWED_REG_DOCS = {
    "va-scc-final-order-2025",
    "va-dominion-tariff-2026",
    "tx-16tac-25-194",
    "ercot-puct-59142-batch-zero",
    "bpa-bp-tc-27r-20261216",
    "bpa-bp-tc-27r-workshop",
    "fr-nerc-rd27-3",
    "fr-spp-el26-68",
    "pjm-bra-prices",
    "cftc-rfc-2026-17163",
    "nymex-26-370-20260811",
    "cftc-nymex-extension-20260921",
    "nymex-vol-extension-20261104",
    "silicondata-guide-20260914",
    "silicondata-methodology-20260827",
    "ice-ornn-notice-20260929",
    "qcx-polymarket-civc-ptc08202618957",
    "nodal-computedesk-20260903",
    "va-dominion-sec27-20261005",
    "oh-aep-schedule-dct-20260828",
    "aeso-phase2a-20261211",
}

BANNED_DRAFT_PATTERNS: tuple[tuple[str, str], ...] = (
    (r"\bby\s+dave\s+friedman\b", "Premature author byline ('By Dave Friedman') in unverified model draft."),
    (r"\bprimary-source\s+verified\b", "Unbacked self-certification badge ('Primary-Source Verified')."),
    (r"\b100%\s+verified\b", "Unbacked self-certification phrase ('100% verified')."),
)

# Concision & editorial hygiene patterns (applied outside top DRAFT banner & Appendix when enforce_budget=True)
INTERNAL_FIELD_RE = re.compile(
    r"\b("
    r"project_notes|corporate_notes|term_loan|lease_credit_support|limited_bad_acts|"
    r"it_mw|pue_ratio|utility_mw|power_factor|min_dscr|issue_price|use_of_proceeds|"
    r"tenant_disclosure|parent_guarantee|spread_bps_initial|principal_local_m|"
    r"analysis_packet\.json|quote_audit_report\.json"
    r")\b",
    re.IGNORECASE,
)
HARNESS_DEMO_LABEL_RE = re.compile(
    r"(?:test\s+case\s*#\d+|harness\s+test\s+case|\*\*status:\*\*[^\n]*\bv\d+\.\d+\b)",
    re.IGNORECASE,
)
SCATTERED_DISCLAIMER_RE = re.compile(
    r"\b(?:absent\s+from\s+this\s+bundle|not\s+in\s+this\s+bundle|the\s+bundle\s+does\s+not|"
    r"outside\s+this\s+bundle|not\s+reproduced\s+in\s+this\s+bundle)\b",
    re.IGNORECASE,
)
FALSE_PRECISION_PROSE_RE = re.compile(
    r"(?:\\?\$\s*\d+\.\d{3,}\s*(?:B|M|billion|million)\b|\b\d+\.\d{3,}\s*MW\b)",
    re.IGNORECASE,
)
PROSE_MONEY_STAT_RE = re.compile(
    r"\\?\$\s*(\d[\d,]*(?:\.\d+)?)\s*(B|M|billion|million|k)?\b",
    re.IGNORECASE,
)
COMMON_BENCHMARK_MONEY_TOKENS = {
    "$0", "$1", "$1.00", "$0.50", "$1.5m", "$10b", "$10.0b", "$100m", "$150m",
    "$1,000", "$100,000", "$50,000", "$0.01", "$0.06", "$2.46",
}


def _rendered_word_count(text: str) -> int:
    """Count reader-visible words (stripping HTML comments, link URLs, and table divider rules)."""
    clean = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", clean)
    lines = [l for l in clean.splitlines() if not re.match(r"^\s*\|?[-:| ]+\|?\s*$", l)]
    plain = "\n".join(lines).replace("|", " ").replace("\u2014", " ")
    return len(plain.split())


def _strip_top_draft_banner(markdown_text: str) -> tuple[str, int]:
    """Return (body_from_first_h1, line_offset) so top DRAFT warning banners don't consume concision budgets."""
    lines = markdown_text.splitlines()
    for idx, line in enumerate(lines):
        if line.startswith("# "):
            return "\n".join(lines[idx:]), idx
    return markdown_text, 0


def _split_h2_sections(body_text: str, base_line_offset: int) -> list[dict[str, Any]]:
    """Split body Markdown into H2 sections with exact 1-based start/end line numbers."""
    lines = body_text.splitlines()
    sections: list[dict[str, Any]] = []
    cur_title = "__preamble__"
    cur_start = base_line_offset + 1
    cur_lines: list[str] = []
    for i, line in enumerate(lines):
        if line.startswith("## "):
            sections.append({"title": cur_title, "start_line": cur_start, "text": "\n".join(cur_lines), "lines": cur_lines})
            cur_title = line[3:].strip()
            cur_start = base_line_offset + i + 1
            cur_lines = [line]
        else:
            cur_lines.append(line)
    sections.append({"title": cur_title, "start_line": cur_start, "text": "\n".join(cur_lines), "lines": cur_lines})
    return sections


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
    evidence_doc: dict[str, Any] | None = None,
    published: bool = False,
    enforce_budget: bool = True,
    require_exec_citations: bool = False,
    max_words: int = 2500,
    word_tolerance_pct: float = 0.05,
    max_summary_words: int = 250,
    max_methodology_words: int = 200,
    max_table_rows: int = 10,
    max_body_money_repeats: int = 2,
) -> dict[str, Any]:
    """Mechanically lint a Markdown research report for uncited causal claims, Claim-ID validity, and concision budgets."""
    quotes_by_deal: dict[str, set[str]] = {}
    for d in deals_doc.get("deals") or []:
        qkeys = set((d.get("source_quotes") or {}).keys())
        if d.get("use_of_proceeds_quote"):
            qkeys.add("use_of_proceeds")
        quotes_by_deal[d["id"]] = qkeys

    quotes_by_evidence_doc: dict[str, set[str]] = {}
    if evidence_doc:
        for doc in evidence_doc.get("documents") or []:
            did = doc.get("doc_id")
            if did:
                quotes_by_evidence_doc[did] = set((doc.get("quotes") or {}).keys())

    violations: list[dict[str, Any]] = []
    warnings: list[dict[str, Any]] = []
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
    in_appendix = False
    in_exec_summary = False
    lines = markdown_text.splitlines()

    for line_no, raw_line in enumerate(lines, start=1):
        stripped = raw_line.strip()
        if stripped.startswith("```"):
            in_code_block = not in_code_block
            continue
        if in_code_block:
            continue
        if stripped.startswith("## "):
            h2_l = stripped[3:].strip().lower()
            in_appendix = h2_l.startswith("appendix")
            in_exec_summary = "executive summary" in h2_l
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
                if target_id in quotes_by_evidence_doc:
                    if field_ref not in quotes_by_evidence_doc[target_id]:
                        dangling_claims.append(
                            {
                                "line": line_no,
                                "claim_id": full_tag,
                                "reason": f"Quote key '{field_ref}' not found in evidence document '{target_id}'",
                            }
                        )
                    else:
                        valid_ids_on_line.append(full_tag)
                        valid_claim_count += 1
                elif target_id not in ALLOWED_REG_DOCS:
                    dangling_claims.append(
                        {"line": line_no, "claim_id": full_tag, "reason": f"Unknown regulatory source '{target_id}'"}
                    )
                else:
                    valid_ids_on_line.append(full_tag)
                    valid_claim_count += 1

        # Strip leading heading/blockquote/list markers for sentence splitting
        prose = re.sub(r"^(?:#+\s+|(?:>\s*)*(?:[-*+]|\d+\.)\s+)", "", stripped)
        for sent in _split_sentences(prose):
            sent_claims = CLAIM_ID_RE.findall(sent)
            has_valid_claim = any(
                (p == "Q" and tid in quotes_by_deal and fk in quotes_by_deal[tid])
                or (
                    p == "REG"
                    and (
                        (tid in quotes_by_evidence_doc and fk in quotes_by_evidence_doc[tid])
                        or tid in ALLOWED_REG_DOCS
                    )
                )
                for p, tid, fk in sent_claims
            )
            # v2.6: Flag specific regulatory docket / TAC / statute citations outside Appendix/Hypothesis/Exec without a Claim ID
            if not in_appendix and not in_hypothesis_block and not in_exec_summary and not stripped.startswith("#"):
                docket_hits = [m.group(0) for m in DOCKET_OR_RULE_RE.finditer(sent)]
                if docket_hits and not has_valid_claim:
                    violations.append(
                        {
                            "line": line_no,
                            "kind": "UNCITED_DOCKET_OR_RULE",
                            "detail": (
                                f"Specific regulatory docket/statute reference ({', '.join(docket_hits)}) lacks a "
                                "valid [Q:...] or [REG:...] Claim ID."
                            ),
                        }
                    )
            cues = [m.group(0) for m in CAUSAL_RE.finditer(sent)]
            if not cues:
                continue
            causal_sentences_checked += 1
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

    # 3. Mechanical Concision Budget & Editorial Hygiene checks (enabled by default for research reports)
    budget_metrics: dict[str, Any] = {}
    if enforce_budget:
        body_text, body_offset = _strip_top_draft_banner(markdown_text)
        sections = _split_h2_sections(body_text, body_offset)
        # v2.7: Exclude ## Appendix from body word budget and table-row cap so full source tables never cramp prose.
        non_appendix_text = "\n".join(
            sec["text"] for sec in sections if not sec["title"].lower().startswith("appendix")
        )
        appendix_text = "\n".join(
            sec["text"] for sec in sections if sec["title"].lower().startswith("appendix")
        )
        total_words = _rendered_word_count(non_appendix_text)
        appendix_words = _rendered_word_count(appendix_text)
        hard_max_words = int(round(max_words * (1.0 + max(0.0, word_tolerance_pct))))
        summary_words = 0
        methodology_words = 0
        max_observed_table_rows = 0

        if total_words > hard_max_words:
            violations.append(
                {
                    "line": body_offset + 1,
                    "kind": "TOTAL_WORD_BUDGET",
                    "detail": (
                        f"Report body has {total_words} rendered words "
                        f"(soft target <= {max_words}, hard ceiling <= {hard_max_words} with +{int(round(word_tolerance_pct * 100))}% buffer). "
                        "Cut repetition or move inventory to tracker/appendix."
                    ),
                }
            )
        elif total_words > max_words:
            warnings.append(
                {
                    "line": body_offset + 1,
                    "kind": "TOTAL_WORD_BUDGET_SOFT_WARN",
                    "detail": (
                        f"Report body has {total_words} rendered words "
                        f"(above soft target {max_words}, within +{int(round(word_tolerance_pct * 100))}% buffer ceiling {hard_max_words})."
                    ),
                }
            )

        body_money_counts: dict[str, list[int]] = {}
        scattered_disclaimer_lines: list[int] = []

        for sec in sections:
            title_l = sec["title"].lower()
            is_exec = "executive summary" in title_l
            is_method = any(
                k in title_l
                for k in ("methodology", "about the dataset", "dataset &", "scope limits", "scope, basis", "scope &", "basis & limits")
            )
            is_appendix = title_l.startswith("appendix")
            sec_words = _rendered_word_count(sec["text"])

            if is_exec:
                summary_words = sec_words
                if sec_words > max_summary_words:
                    violations.append(
                        {
                            "line": sec["start_line"],
                            "kind": "EXEC_SUMMARY_WORD_BUDGET",
                            "detail": f"Executive Summary has {sec_words} words (budget <= {max_summary_words}). State thesis + one sentence per finding.",
                        }
                    )
                if "<!-- HYPOTHESIS_START -->" in sec["text"]:
                    violations.append(
                        {
                            "line": sec["start_line"],
                            "kind": "EXEC_SUMMARY_CALLOUT",
                            "detail": "Do not place Hypothesis / Open Question boxes inside Executive Summary; move them to the relevant body section.",
                        }
                    )
                if require_exec_citations and not CLAIM_ID_RE.search(sec["text"]):
                    violations.append(
                        {
                            "line": sec["start_line"],
                            "kind": "UNCITED_EXEC_SUMMARY",
                            "detail": "Executive Summary contains zero [Q:...] or [REG:...] Claim IDs under --require-exec-citations.",
                        }
                    )

            if is_method:
                methodology_words = sec_words
                if sec_words > max_methodology_words:
                    violations.append(
                        {
                            "line": sec["start_line"],
                            "kind": "METHODOLOGY_WORD_BUDGET",
                            "detail": f"Methodology/Scope section has {sec_words} words (budget <= {max_methodology_words}). Summarize briefly and link to docs/verification_harness_explainer.md.",
                        }
                    )

            # Table row cap + prose hygiene inside each section (skipping Appendix for internal filenames/links)
            in_sec_code = False
            in_table = False
            table_seen_sep = False
            table_data_rows = 0
            table_start_line = 0

            def _flush_table() -> None:
                nonlocal max_observed_table_rows, in_table, table_seen_sep, table_data_rows
                if in_table and table_seen_sep and not is_appendix:
                    max_observed_table_rows = max(max_observed_table_rows, table_data_rows)
                    if table_data_rows > max_table_rows:
                        violations.append(
                            {
                                "line": table_start_line,
                                "kind": "TABLE_ROW_BUDGET",
                                "detail": f"Table has {table_data_rows} data rows (budget <= {max_table_rows}). Trim to representative scenarios.",
                            }
                        )
                in_table = False
                table_seen_sep = False
                table_data_rows = 0

            for offset_i, sline in enumerate(sec["lines"]):
                lno = sec["start_line"] + offset_i
                sstrip = sline.strip()
                if sstrip.startswith("```"):
                    _flush_table()
                    in_sec_code = not in_sec_code
                    continue
                if in_sec_code:
                    continue
                if sstrip.startswith("|"):
                    if not in_table:
                        in_table = True
                        table_seen_sep = False
                        table_data_rows = 0
                        table_start_line = lno
                    elif re.match(r"^\s*\|?[-:| ]+\|?\s*$", sstrip):
                        table_seen_sep = True
                    elif table_seen_sep:
                        table_data_rows += 1
                else:
                    _flush_table()

                if is_appendix:
                    continue

                # Strip HTML comments and link URLs before hygiene scans
                clean_line = re.sub(r"<!--.*?-->", " ", sline)
                clean_line = re.sub(r"\(https?://[^)]+\)", "()", clean_line)

                # Internal schema field leakage (prose + tables outside Appendix)
                for fm in INTERNAL_FIELD_RE.finditer(clean_line):
                    violations.append(
                        {
                            "line": lno,
                            "kind": "INTERNAL_FIELD_LEAKAGE",
                            "detail": f"Internal schema/script identifier '{fm.group(0)}' should be plain English in reader-facing text.",
                        }
                    )

                # Harness demo / version labels outside top DRAFT banner & Appendix
                for hm in HARNESS_DEMO_LABEL_RE.finditer(clean_line):
                    violations.append(
                        {
                            "line": lno,
                            "kind": "HARNESS_DEMO_LABEL",
                            "detail": f"Remove harness demo/version label ('{hm.group(0).strip()}') from reader-facing report text.",
                        }
                    )

                # Prose-only checks (exclude tables)
                if not sstrip.startswith("|"):
                    for pm in FALSE_PRECISION_PROSE_RE.finditer(clean_line):
                        violations.append(
                            {
                                "line": lno,
                                "kind": "PROSE_FALSE_PRECISION",
                                "detail": f"Avoid false precision '{pm.group(0)}' in prose; round in prose and keep exact decimals in tables.",
                            }
                        )

                    if not is_method:
                        for _ in SCATTERED_DISCLAIMER_RE.finditer(clean_line):
                            scattered_disclaimer_lines.append(lno)

                    # Track repeated specific dollar stats across body sections (outside Exec Summary & Tables)
                    if not is_exec and not sstrip.startswith("## ") and not sstrip.startswith("# "):
                        for mm in PROSE_MONEY_STAT_RE.finditer(clean_line):
                            norm_tok = f"${mm.group(1).replace(',', '')}{(mm.group(2) or '').lower()}"
                            if norm_tok in COMMON_BENCHMARK_MONEY_TOKENS:
                                continue
                            # Skip simple round benchmarks (e.g., $100M, $50M, $10B, $0.50)
                            if re.match(r"^\$(?:[1-9]0+|[1-9]50?)(?:m|b|k)?$", norm_tok):
                                continue
                            body_money_counts.setdefault(norm_tok, []).append(lno)

            _flush_table()

        if len(scattered_disclaimer_lines) > 1:
            violations.append(
                {
                    "line": scattered_disclaimer_lines[0],
                    "kind": "SCATTERED_BUNDLE_DISCLAIMER",
                    "detail": f"Found {len(scattered_disclaimer_lines)} scattered bundle disclaimers (lines {scattered_disclaimer_lines}); group them into one Scope & Limits note in Section 1.",
                }
            )

        for tok, hit_lines in sorted(body_money_counts.items()):
            # Coarse 1-decimal $X.YB values (e.g., $1.1B) can collide across unrelated deals; allow up to 3.
            # Specific $M figures ($989M, $292M), sub-dollar rates ($0.0041), and 2+ dec $B figures stay capped at max_body_money_repeats (2).
            is_coarse_billion = bool(re.match(r"^\$\d+\.\db$", tok))
            limit = max(max_body_money_repeats + 1, 3) if is_coarse_billion else max_body_money_repeats
            if len(hit_lines) > limit:
                violations.append(
                    {
                        "line": hit_lines[0],
                        "kind": "PROSE_NUMBER_REPETITION",
                        "detail": f"Specific dollar figure '{tok}' repeated {len(hit_lines)} times in body prose (budget <= {limit}, lines {hit_lines}); state each fact once.",
                    }
                )

        budget_metrics = {
            "total_words": total_words,
            "max_words": max_words,
            "hard_max_words": hard_max_words,
            "word_tolerance_pct": word_tolerance_pct,
            "appendix_words": appendix_words,
            "summary_words": summary_words,
            "max_summary_words": max_summary_words,
            "methodology_words": methodology_words,
            "max_methodology_words": max_methodology_words,
            "max_table_rows_observed": max_observed_table_rows,
            "max_table_rows": max_table_rows,
        }

    return {
        "passed": len(violations) == 0 and len(dangling_claims) == 0,
        "valid_claim_ids": valid_claim_count,
        "causal_sentences_checked": causal_sentences_checked,
        "causal_with_claim_id": causal_with_claim_id,
        "causal_in_hypothesis_block": causal_in_hypothesis_block,
        "uncited_causal_count": len(hypothesis_candidates),
        "dangling_claim_count": len(dangling_claims),
        "budget_metrics": budget_metrics,
        "warnings": warnings,
        "violations": violations,
        "dangling_claims": dangling_claims,
        "hypothesis_candidates": hypothesis_candidates,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Lint a Markdown report for uncited causal claims, Claim-ID validity, and concision budgets.")
    parser.add_argument("--report", type=Path, required=True, help="Path to Markdown report")
    parser.add_argument("--deals", type=Path, default=DATA_DIR / "credit_deals.json", help="Path to credit_deals.json")
    parser.add_argument("--evidence-json", type=Path, default=None, help="Optional topic Stage 1 evidence JSON with documents[].doc_id and quotes")
    parser.add_argument("--published", action="store_true", help="Allow author byline / omit DRAFT requirement (post-Stage-4)")
    parser.add_argument("--no-budget", action="store_true", help="Disable concision budget checks (for non-report explainers/docs)")
    parser.add_argument("--require-exec-citations", action="store_true", help="Require at least one [Q:...] or [REG:...] Claim ID inside Executive Summary")
    parser.add_argument("--max-words", type=int, default=2500, help="Soft target max body rendered words (default: 2500)")
    parser.add_argument("--word-tolerance-pct", type=float, default=0.05, help="Hard ceiling buffer above --max-words (default: 0.05 = +5%%)")
    parser.add_argument("--max-summary-words", type=int, default=250, help="Max Executive Summary words (default: 250)")
    parser.add_argument("--max-methodology-words", type=int, default=200, help="Max Methodology/Scope words (default: 200)")
    parser.add_argument("--max-table-rows", type=int, default=10, help="Max data rows per Markdown table (default: 10)")
    parser.add_argument("--extract-hypotheses", action="store_true", help="Emit uncited causal sentences as a Hypothesis block")
    parser.add_argument("--out", type=Path, default=None, help="Optional JSON lint report output path")
    args = parser.parse_args(argv)

    md_text = args.report.read_text(encoding="utf-8")
    deals_doc = json.loads(args.deals.read_text(encoding="utf-8"))
    evidence_doc = json.loads(args.evidence_json.read_text(encoding="utf-8")) if args.evidence_json else None
    res = lint_markdown_report(
        md_text,
        deals_doc,
        evidence_doc=evidence_doc,
        published=args.published,
        enforce_budget=not args.no_budget,
        require_exec_citations=args.require_exec_citations,
        max_words=args.max_words,
        word_tolerance_pct=args.word_tolerance_pct,
        max_summary_words=args.max_summary_words,
        max_methodology_words=args.max_methodology_words,
        max_table_rows=args.max_table_rows,
    )

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")

    bm = res.get("budget_metrics") or {}
    bm_str = (
        f" | words={bm['total_words']}/{bm['max_words']} (hard<={bm['hard_max_words']}, app={bm['appendix_words']}) "
        f"(summary={bm['summary_words']}/{bm['max_summary_words']}, "
        f"method={bm['methodology_words']}/{bm['max_methodology_words']}, "
        f"max_tbl={bm['max_table_rows_observed']}/{bm['max_table_rows']})"
        if bm
        else ""
    )
    print(
        f"Report Lint: {'PASS' if res['passed'] else 'FAIL'} | "
        f"valid_claim_ids={res['valid_claim_ids']} | "
        f"causal_checked={res['causal_sentences_checked']} "
        f"(cited={res['causal_with_claim_id']}, fenced_hypothesis={res['causal_in_hypothesis_block']}, "
        f"uncited_FAIL={res['uncited_causal_count']}) | dangling_claims={res['dangling_claim_count']}{bm_str}"
    )
    for w in res.get("warnings") or []:
        print(f"  [WARN {w['kind']}] L{w['line']}: {w['detail']}")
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
