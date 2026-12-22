# RegWatch Research Verification Harness & Red-Team Checklist (v2.8)

This document defines the **4-Stage Verification Harness (with Stage 2.5 Pre-Draft Parity Gate and Stage 3.5 Fresh-Context Same-Model Check)** required for every analytical research report, credit memo, or interactive dashboard generated from Compute & Power RegWatch datasets. Version 2.8 adds a mandatory **Filing-Wide & Exhibit Omission Check** in Stages 1, 3.5, and 4 (requiring an explicit check of every cited filing and its attached exhibits—e.g. Exhibit 99.1 press releases—for material facts that bear on or resolve any claim or "open question" in the draft). Version 2.7 added **entity-to-document grounding (`ENTITY_DOC_MISMATCH`)** in `scripts/check_parity_matrix.py`, a **soft 2,500-word body budget with a +5% hard ceiling (`2,625` words)** plus **`## Appendix` exclusion**, and Stage 2/3 rules for **pro-rata JV & net-available unfunded bounds**, **same-corpus pricing overlap**, and **explicit cross-entity linkage**.

---

## The 4-Stage Pipeline

### Stage 1 — Primary-Source Capture, Quote Lock & Value-vs-Quote Consistency
1. Download and cache every primary SEC EDGAR filing (including material exhibits such as Exhibit 99.1 and referenced 10-K site tables) and every primary regulatory order/tariff/exchange filing PDF. **Primary-source precedence:** Always retrieve primary agency filings (e.g., `cftc.gov/filings/ptc/`, `federalregister.gov`, compliance tariffs) for contract specifications and deadlines before falling back to administrator blogs or press releases.
2. Populate structured fields in `data/credit_deals.json` strictly from the filing text; never fill undisclosed fields with defaults (`null` / `"undisclosed"` / `"not_stated"` / `[]`). **Uniform Attribute Matrix:** Whenever comparing a structural feature across issuers or facilities (lender identity, parent completion or repayment guarantee, collateral priority, stated L/C or proceeds purpose), populate that field for *every* issuer/facility (`null` / `"undisclosed"` when absent) rather than extracting selectively.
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
2. **Strict guards & Credit/Accounting Sanity Gate:** Never blend EUR and USD yields, never compute YTM when `issue_price` is `null`, never store a fallback number (e.g., `amort_years: 6.0`) in a Stage 2 packet when a filing omits a schedule (`null` stays `null`), never equate `it_mw` with `utility_mw` or `MVA` (without an explicit power-factor statement), never attribute corporate convertibles/revolvers/multi-region debt to single-site ERCOT, never equate convertible coupons to straight-debt yields, never subtract two disclosures with incompatible inclusion rules (basis parity), never add historical equity/ATM raises onto period-end cash (stock vs. flow), label maturity-accreted redemption value distinctly from par principal, **report pro-rata JV shares and net-available unfunded lines beside gross totals** whenever unconsolidated JVs or covenant-unavailable commitments exist, **check same-corpus excluded loans before claiming clean pricing boundaries**, **compute symmetric cross-issuer bucketing bounds** whenever a peer bundles comparable asset-level debt inside a coarse `"Secured / Other"` line, **compare like-for-like interest bases** (incurred cost vs. incurred cost rather than GAAP cost vs. YTM when both are disclosed), **enforce scale-eligibility** (any illustrative facility mapped onto a utility tariff must meet or exceed every cited tariff MW/kW threshold), and use actual calendar hours (e.g., `744` for January) when testing fixed-hour contracts.

### Stage 2.5 — Pre-Draft Entity & Bucket Parity Matrix (Mandatory Before Drafting)
1. Before writing prose for any multi-issuer or multi-facility report, build `entity_parity_matrix.json` declaring: (i) every entity in the dataset (no omissions), (ii) explicit per-entity values + `doc_id:quote_key` refs (or `"not_disclosed"` / `"not_applicable"`) for every compared structural attribute (guarantor, collateral priority, recourse, lender identity, covenants), (iii) `directional_attributes` with an explicit **`beneficiary`** field on every remedy/protection/guarantee (preventing tenant protections from being mis-scored as exposures) and optional **`subject_tokens`** verifying quote text actually discusses the claimed site/entity, (iv) `period_end`, `measurement_basis`, and `stock_or_flow` tags, (v) any `borderline_reclassifications` confirming `symmetric_bound_computed: true`, (vi) **`basis_assertions`** blocking mixed-basis ratios labeled `"lower_bound"`/`"upper_bound"` or undisclosed mixed-basis sums (e.g., debt principal + undiscounted leases), and (vii) planned `cohort_claims` (`all` vs. `partial` counts and `expected_beneficiary`).
2. Run the mechanical parity checker and inspect the generated Markdown truth table (`UNIFORM`, `MIXED`, or `SINGLE_ENTITY`) before drafting:
   ```bash
   python scripts/check_parity_matrix.py \
       --matrix path/to/entity_parity_matrix.json \
       --evidence-json path/to/topic_evidence.json \
       --out path/to/parity_audit.json \
       --md-out path/to/parity_summary.md
   ```
   - **Gate:** Must exit `0` (`0` missing entities, `0` missing/unquoted attributes, `0` entity-to-document footnote mismatches (`ENTITY_DOC_MISMATCH`), `0` missing beneficiaries or direction mismatches, `0` quote-subject mismatches, `0` incompatible-basis bounds/sums, `0` unbounded borderline buckets, `0` cohort overgeneralizations).

### Stage 3 — Draft Generation, Concision Budget & Mechanical Linting
1. Draft the report strictly from `analysis_packet.json` and audited quotes: lead with the thesis (not an inventory of filings), state each fact once, cut tracker-only proceedings to a one-line link, **never link two entities across filings on naming similarity alone** without an explicit filing quote, round numbers in prose while keeping exact figures in tables, and align hero KPI cards to core findings (labeling liquidity calls distinctly from economic losses). Attach verifiable Claim IDs (`[Q:<deal_id>:<quote_key>]` or `[REG:<doc_id>:<ref>]`) inside HTML comments and place interpretive explanations inside `<!-- HYPOTHESIS_START --> ... <!-- HYPOTHESIS_END -->` fences (outside the Executive Summary).
2. Run BOTH Stage 3 mechanical gates:
   ```bash
   python scripts/lint_report.py --report path/to/report.md --evidence-json path/to/topic_evidence.json --extract-hypotheses
   python scripts/check_report_numbers.py --report path/to/report.md --packet .cache/filings/analysis_packet.json
   ```
   - `lint_report.py` enforces **both factual hygiene and a mechanical concision budget** (configurable via `--evidence-json` for topic Claim IDs, `--require-exec-citations`, `--max-words`, `--word-tolerance-pct`, `--max-summary-words`, `--max-methodology-words`, `--max-table-rows`, or `--no-budget` for explainers): scans headings and prose for uncited causal/attribution/mandate/overclaim cues (including `natural experiment`, `isolates`, `sole public`, and `despite first-priority`), flags **uncited external docket, TAC, project, or bill citations** (`UNCITED_DOCKET_OR_RULE`), optionally enforces Executive Summary Claim IDs (`--require-exec-citations`), bans local `file:///` paths, flags AI-fluff adjectives and premature bylines, and enforces a **soft `2,500`-word body target with a +5% hard ceiling (`2,625` words)** (excluding `## Appendix` from body word count and table-row caps, splitting em-dash tokens cleanly), `250` Executive Summary words (or any callout inside it), `200` Methodology/Scope words (including `Scope, Basis & Limits`), `10` data rows per body table, `>2` body prose repetitions of the same specific dollar stat, `>1` scattered bundle disclaimer, internal schema field names (`project_notes`, `it_mw`, `limited_bad_acts`), harness demo/version labels (`Test Case #`, `v2.1`), or `3+`-decimal prose false precision.
   - `check_report_numbers.py` verifies every dollar/euro figure, percentage, bps figure, and multiple in the report appears in `analysis_packet.json` or the active bundle's audited primary dataset (allowing clean prose rounding while rejecting base-mixing math bugs).
   - **Gate:** Both scripts must exit `0`.

### Stage 3.5 — Fresh-Context Same-Model Check (Factual + Editorial Cut Pass)
1. Before handing the Stage 4 bundle to an external second model (e.g., Claude) or the human author, launch a fresh, isolated `research` subagent with zero memory of the drafting conversation.
2. Give the subagent ONLY `01_draft_report.md`, `02_analysis_packet.json`, `03_quote_audit_report.json`, and the full cached primary documents—instructing it to run both:
   - **Factual, Legal & Accounting Clause Audit:** scale/unit mismatches, misread tariff or debt clauses (customer-elected vs. utility-ordered curtailment; ride-through vs. curtailment; unsecured parent guarantees ranking `pari passu` vs. senior; non-recourse SPV residuals sitting on SPV lenders rather than parent bonds; tenor decoupled from recourse; deferred revenue treated as already-collected service liability / cash-collection drag rather than future cash liquidity; Level 2/3 fair-value estimates never described as `"traded at"`; basis parity on subtractions and stock-vs.-flow on liquidity), omitted relief caveats, strong attribution verbs, out-of-bundle leaks, and five classification/framing audits: (i) **bucketing symmetry** across peer `"Secured / Other"` lines, (ii) **stock vs. flow** on quarter-end snapshots vs. intra-period bridge draws, (iii) **paired-comparison confounders & interest basis** (recourse entity, accounting vs. YTM basis, pricing date, maturity, same-issuer counter-examples), (iv) **pool-modifier quantifier scope** in Executive Summary claims, and (v) **Claim-Level Omission Check**: for every headline claim, comparison, or "open question" in the draft, ask *"What in the cited filings—including attached exhibits such as Exhibit 99.1 press releases and full redemption/escrow clauses—bears directly on this claim and is not in the report?"*
   - **Editorial Cut & Domain-Pushback Pass:** conceptual repetition, off-thesis sections that belong in the tracker/appendix, and premises a credit or energy practitioner would challenge (e.g., transmission-only power cost, merchant vs. contracted scope, liquidity vs. P&L conflation).
3. **Post-Rewrite Self-Consistency Rule:** Resolve every Critical and Major Stage 3.5 (or Stage 4) finding, then check every rewritten heading, lead sentence, and tier label directly against the draft's own tables so prose compression never introduces new factual contradictions. Re-run Stages 1–3 and rebuild the Stage 4 bundle before external review or sign-off.

### Stage 4 — Blind Dual-Extraction, Full-Source Cross-Model Red-Team & Author Sign-Off
1. Package a complete **Full-Source Red-Team Bundle** (so the second model sees ALL full saved SEC filings and primary regulatory extracts—never just cherry-picked quotes—while verifying via `check_instructions_blindness()` that `00_REDTEAM_INSTRUCTIONS.md` leaks zero quantitative target figures before Pass A):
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
