# RegWatch Research Verification Harness & Red-Team Checklist (v2.1)

This document defines the **4-Stage Verification Harness (with Stage 3.5 Cold-Start Internal Red-Team)** required for every analytical research report, credit memo, or interactive dashboard generated from Compute & Power RegWatch datasets. Version 2.1 adds four refinements surfaced during Test Case #2 (Compute Spark Spread): (1) primary-source precedence over administrator blogs/press releases, (2) tariff scale-eligibility & calendar-hour consistency guards, (3) strict bundle self-containment & attribution/mandate verb linting, and (4) an automated Stage 3.5 cold-start subagent audit before external cross-model review.

---

## The 4-Stage Pipeline

### Stage 1 — Primary-Source Capture, Quote Lock & Value-vs-Quote Consistency
1. Download and cache every primary SEC EDGAR filing (including material exhibits such as Exhibit 99.1 and referenced 10-K site tables) and every primary regulatory order/tariff/exchange filing PDF. **Primary-source precedence:** Always retrieve primary agency filings (e.g., `cftc.gov/filings/ptc/`, `federalregister.gov`, compliance tariffs) for contract specifications and deadlines before falling back to administrator blogs or press releases.
2. Populate structured fields in `data/credit_deals.json` strictly from the filing text; never fill undisclosed fields with defaults (`null` / `"undisclosed"` / `"not_stated"` / `[]`).
3. Run the upgraded two-layer mechanical auditor:
   ```bash
   python scripts/audit_quotes.py --fetch --report-out .cache/filings/quote_audit_report.json
   ```
   - **Layer 1 (Substring Lock):** Verifies 100% of `source_quotes` and `use_of_proceeds_quote` appear verbatim in the primary filing text.
   - **Layer 2 (Value-vs-Quote Consistency):** Verifies every numeric field (`principal_local_m`, `issue_price`, `coupon_rate_pct`, `spread_bps_initial`, `min_dscr`, `it_mw`, `utility_mw`) actually appears inside its supporting quote, checks key entity/site tokens and lexical guarantee/benchmark markers, and emits a **`descriptive_confirmation_queue`** for second-model review of categorical fields.
   - **Gate:** Must exit `0` (`0` quote failures, `0` value failures).

### Stage 2 — Pure-Code Deterministic Computation (Zero Prose Math)
1. Compute all counts, totals, subtotals, percentages, currency-segregated YTMs, spread differentials, strict geography splits, and unit-safe utility collateral calculations strictly in Python:
   ```bash
   python scripts/analyze_credit_tape.py --out .cache/filings/analysis_packet.json
   ```
2. **Strict guards:** Never blend EUR and USD yields, never compute YTM when `issue_price` is `null`, never equate `it_mw` with `utility_mw` or `MVA` (without an explicit power-factor statement), never attribute corporate convertibles/revolvers/multi-region debt to single-site ERCOT, never equate convertible coupons to straight-debt yields, **enforce scale-eligibility** (any illustrative facility mapped onto a utility tariff must meet or exceed every cited tariff MW/kW threshold), and use actual calendar hours (e.g., `744` for January) when testing fixed-hour contracts.

### Stage 3 — Draft Generation + Mechanical Causal, Fluff, Local-Link & Prose-Number Linting
1. Draft the report strictly from `analysis_packet.json` and audited quotes. Attach verifiable Claim IDs (`[Q:<deal_id>:<quote_key>]` or `[REG:<doc_id>:<ref>]`) to factual/causal statements grounded in primary text, and place all interpretive explanations inside explicit `<!-- HYPOTHESIS_START --> ... <!-- HYPOTHESIS_END -->` fences.
2. Run BOTH Stage 3 mechanical gates:
   ```bash
   python scripts/lint_report.py --report path/to/report.md --extract-hypotheses
   python scripts/check_report_numbers.py --report path/to/report.md --packet .cache/filings/analysis_packet.json
   ```
   - `lint_report.py` scans **headings and prose** for causal, attribution, and mandate-overstatement cues (`because`, `anchors`, `drives`, `explains`, `creates`, `proves`, `reflects`, `paused`, `pitched`, `mandatory conditions`, etc.) lacking a valid Claim ID outside a fenced Hypothesis block, bans local `file:///` paths, flags breathless AI-fluff adjectives, and blocks premature bylines / self-certification badges.
   - `check_report_numbers.py` verifies every dollar/euro figure, percentage, bps figure, and multiple in the report appears in `analysis_packet.json` or the active bundle's audited primary dataset (preventing base-mixing math bugs and untagged out-of-bundle statistics).
   - **Gate:** Both scripts must exit `0`.

### Stage 3.5 — Automated Cold-Start Subagent Red-Team (Pre-External-Audit)
1. Before handing the Stage 4 bundle to an external second model (e.g., Claude) or the human author, launch a fresh, isolated `research` subagent with zero memory of the drafting conversation.
2. Give the subagent ONLY `01_draft_report.md`, `02_analysis_packet.json`, `03_quote_audit_report.json`, and the full cached primary documents—instructing it to audit ruthlessly for scale/unit mismatches, misread tariff clauses (customer-elected vs. utility-ordered curtailment; ride-through vs. curtailment), omitted customer-relief caveats, strong attribution verbs, and out-of-bundle leaks.
3. Resolve every Critical and Major Stage 3.5 finding, re-run Stages 1–3, and rebuild the Stage 4 bundle before external cross-model review.

### Stage 4 — Blind Dual-Extraction, Full-Source Cross-Model Red-Team & Author Sign-Off
1. Package a complete **Full-Source Red-Team Bundle** (so the second model sees ALL full saved SEC filings and primary regulatory extracts—never just cherry-picked quotes):
   ```bash
   python scripts/build_redteam_bundle.py \
       --report path/to/report.md \
       --out-dir path/to/redteam_bundle
   ```
2. Hand `redteam_bundle/` (specifically `00_REDTEAM_INSTRUCTIONS.md`, `04_blind_extraction_template.json`, `05_all_17_sec_filings_full.txt`, `06_regulatory_primary_extracts.txt`, `01_draft_report.md`, `02_analysis_packet.json`, and `03_quote_audit_report.json`) to an **independent second model** (e.g., Claude) to perform three passes:
   - **Pass A (Blind Extraction — Catch Omissions):** Populate `04_blind_extraction_template.json` strictly from `05_all_17_sec_filings_full.txt` *before* looking at `01_draft_report.md`. Then run:
     ```bash
     python scripts/diff_extractions.py \
         --primary data/credit_deals.json \
         --secondary claude_extraction.json \
         --out diff_report.json --md-out diff_report.md
     ```
     Every `OMISSION_PRIMARY`, `OMISSION_SECONDARY`, and `VALUE_CONFLICT` is surfaced mechanically for resolution.
   - **Pass B (Descriptive Confirmation):** Confirm every categorical/descriptive mapping in `03_quote_audit_report.json` (`descriptive_confirmation_queue`) against the full raw filing text.
   - **Pass C (Full-Source Red-Team Audit):** Audit `01_draft_report.md` against the full raw SEC filings and regulatory extracts for omissions, reversed covenant directionality, unsupported causal claims, and unit/currency/jurisdiction errors.
3. Only after all diffs and red-team findings are resolved does the author remove the `DRAFT` banner and add their byline.
