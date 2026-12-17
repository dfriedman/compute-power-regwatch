# RegWatch Research Verification Harness & Red-Team Checklist (v2)

This document defines the **4-Stage Verification Harness** required for every analytical research report, credit memo, or interactive dashboard generated from Compute & Power RegWatch datasets. Version 2 closes four adversarial gaps: (1) numeric/token value-vs-quote consistency, (2) two-model blind extraction to catch omissions, (3) mechanical causal-language & Claim-ID linting, and (4) full-source primary filing bundles for the red team.

---

## The 4-Stage Pipeline

### Stage 1 — Primary-Source Capture, Quote Lock & Value-vs-Quote Consistency
1. Download and cache every primary SEC EDGAR filing (including material exhibits such as Exhibit 99.1 and referenced 10-K site tables) and every primary regulatory order/tariff PDF.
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
2. **Strict guards:** Never blend EUR and USD yields, never compute YTM when `issue_price` is `null`, never equate `it_mw` with `utility_mw` or `MVA`, never attribute corporate convertibles/revolvers/multi-region debt to single-site ERCOT, and never equate convertible coupons to straight-debt yields.

### Stage 3 — Draft Generation + Mechanical Causal, Fluff, Local-Link & Prose-Number Linting
1. Draft the report strictly from `analysis_packet.json` and audited quotes. Attach verifiable Claim IDs (`[Q:<deal_id>:<quote_key>]` or `[REG:<doc_id>:<ref>]`) to factual/causal statements grounded in primary text, and place all interpretive explanations inside explicit `<!-- HYPOTHESIS_START --> ... <!-- HYPOTHESIS_END -->` fences.
2. Run BOTH Stage 3 mechanical gates:
   ```bash
   python scripts/lint_report.py --report path/to/report.md --extract-hypotheses
   python scripts/check_report_numbers.py --report path/to/report.md --packet .cache/filings/analysis_packet.json
   ```
   - `lint_report.py` scans **headings and prose** for causal/framing verbs (`because`, `anchors`, `drives`, `explains`, `creates`, `proves`, `reflects`, etc.) lacking a valid Claim ID outside a fenced Hypothesis block, bans local `file:///` paths, flags breathless AI-fluff adjectives, and blocks premature bylines / self-certification badges.
   - `check_report_numbers.py` verifies every dollar/euro figure, percentage, bps figure, and multiple in the report appears in `analysis_packet.json`, `data/credit_deals.json`, or the verified primary regulatory constants registry (catching base-mixing math bugs mechanically).
   - **Gate:** Both scripts must exit `0`.

### Stage 4 — Blind Dual-Extraction, Full-Source Red-Team & Author Sign-Off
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
