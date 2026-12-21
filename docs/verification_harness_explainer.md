# Inside the Compute & Power RegWatch Verification Harness

Large language models can read dozens of SEC filings and utility tariffs in minutes and draft readable memos. In the same paragraph, they can default an undisclosed bond price to par, miss a tenant named two pages deeper in an 8-K, mix two denominators in a percentage, or assert a causal story that runs backward from the contract text. Prompting a model to "be careful" or "double-check its work" fails to stop these errors when the same context window drafts and reviews the text.

For analytical reports on [Compute & Power RegWatch](https://dfriedman.github.io/compute-power-regwatch/), we use a four-stage verification harness (zero-dependency Python 3.11 stdlib in `scripts/`, covered by `45` Python unit tests and `7` JavaScript calculator tests) paired with a pre-draft parity gate, a fresh-context pre-check, and cross-model review. Deterministic scripts check quotes, values, math, cross-issuer parity, entity-to-document grounding, basis compatibility, prose numbers, causal phrasing, uncited dockets, and a mechanical concision budget; a separate model reads the full raw primary documents blind in Stage 4 so no model grades its own homework; and the human author owns thesis, framing, and final sign-off.

## 1. Four Failure Modes From Draft v1

Our first unverified memo—a study of 17 SEC filings (\$51.49B of 2026 AI infrastructure debt)—surfaced four failure classes when checked against raw EDGAR filings:

| Failure Mode | Example From Draft v1 |
|---|---|
| Silent defaults and missed disclosures | IREN's undisclosed issue price was defaulted to par (`100%`), while Galaxy Helios II's named tenant (CoreWeave, Inc.) was omitted. |
| Unenforced prose math and scope drift | A prose share divided an Oracle-inclusive corporate subtotal (\$21.89B) by an ex-Oracle denominator (\$41.49B) to print `52.76%` instead of `28.66%`. |
| Reversed or unsupported causality | CoreWeave's 250 bps tightening from DDTL 5.5 to DDTL 4.5 was credited to "tighter covenants" when minimum DSCR loosened from `1.35x` to `1.15x` and the guarantee weakened. |
| Self-certification and selective context | Draft v1 carried a model-written `"Verified"` label, and reviewing only extracted snippets left unextracted facts invisible. |

## 2. Pipeline Architecture and Stage Scope

Each stage writes a machine-readable artifact and exits non-zero on failure. Every script uses Python's standard library alone so any researcher can clone the repository and re-run the pipeline without external packages. The workflow is codified in [`AGENTS.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/AGENTS.md) and [`docs/RESEARCH_AUDIT_CHECKLIST.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/RESEARCH_AUDIT_CHECKLIST.md).

```mermaid
flowchart TD
    S0["Primary Sources: SEC EDGAR / CFTC / FERC / ISO / Utility Tariffs"] --> S1
    S1["Stage 1: Primary-Source Quote Lock and Value Check (audit_quotes.py)"] -->|"Exit 0"| S2
    S2["Stage 2: Pure-Code Computation + Pre-Draft Parity Gate (check_parity_matrix.py)"] -->|"Exit 0"| S3
    S3["Stage 3: Draft + Mechanical Lints (lint_report.py + check_report_numbers.py)"] -->|"Exit 0"| S35
    S35["Stage 3.5: Fresh-Context Same-Model Check (Isolated Subagent)"] --> S4
    S4["Stage 4: Cross-Model Blind Extraction + Full-Source Audit (build_redteam_bundle.py + diff_extractions.py)"] --> S5
    S5["Human Author Review: Framing, Voice, and Final Sign-Off"]
```

### Stage 1: Primary-Source Capture, Quote Lock, and Value Check

Raw primary filings—including supplemental exhibits such as Nebius Exhibit 99.1, referenced 10-K site tables, and primary agency filings (`cftc.gov/filings/ptc/`, `federalregister.gov`, utility compliance tariffs)—are cached locally before extraction, ahead of administrator blogs or press releases. Undisclosed fields stay `null`, `"undisclosed"`, or `"not_stated"`, and comparative structural attributes (lender identity, parent guarantees, collateral priority, stated L/C purpose) are extracted uniformly across every issuer rather than selectively. [`scripts/audit_quotes.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/audit_quotes.py) (`543` lines) checks two layers: Layer 1 confirms every quote is a verbatim substring of the cached primary text after whitespace normalization; Layer 2 confirms structured numeric fields appear inside their supporting quotes and emits a descriptive confirmation queue for categorical fields.

- Catches: paraphrased or fabricated quotes, broken unit conversions, and numeric values that contradict their supporting quote.
- Doesn't catch: facts omitted from the extraction schema, unquoted fields (such as estimated maturity dates), or nuanced legal scope outside the extracted snippet.

### Stage 2: Pure-Code Deterministic Computation

Once Stage 1 exits `0`, a topic-specific Python script—such as [`scripts/analyze_credit_tape.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/analyze_credit_tape.py) (`538` lines)—computes every total, share, yield, collateral table, and stress scenario into `analysis_packet.json`. Domain guards segregate currencies (`EUR` vs. `USD`), exclude `issue_price: null` deals from yield ladders, align ex-outlier numerators and denominators, report pro-rata JV shares and net-available unfunded commitments beside gross totals, separate `IT MW` from `Utility MW` and `MVA`, verify that modeled facilities meet cited utility tariff thresholds, and use actual calendar hours (`744` for January) when testing fixed-hour contracts. Before prose drafting begins, [`scripts/check_parity_matrix.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/check_parity_matrix.py) validates a pre-draft Entity & Bucket Parity Matrix across every entity in the dataset—verifying quote-backed uniform attributes, entity-to-document grounding (`ENTITY_DOC_MISMATCH`), quote-subject relevance (`subject_tokens`), directional `beneficiary` tags on contractual remedies, basis-compatibility assertions on mixed-basis ratios or sums, borderline peer reclassifications with symmetric bounds, mixed period/basis or stock-vs.-flow caveats, and `UNIFORM`/`MIXED`/`SINGLE_ENTITY` cohort truth tables.

- Catches: prose arithmetic errors, base-mixing percentages, incompatible-basis bounds or undisclosed mixed-basis sums, misattributed facility quotes, reversed remedy directionality, currency blending, synthetic par pricing, tariff-threshold scale mismatches, omitted cohort members, unbounded borderline buckets, and cohort overgeneralizations before prose is drafted.
- Doesn't catch: flawed modeling assumptions, intermediate rounding mistakes inside a new script, or wrong inputs carried in from Stage 1.

### Stage 3: Drafting, Concision Budget, and Mechanical Lints

Drafts lead with the thesis (not a filing inventory), state each fact once, round figures in prose while keeping exact values in tables, and pair clickable inline links with invisible HTML-comment Claim IDs (`<!-- [Q:...] -->` or `<!-- [REG:...] -->`). Two scripts run before a draft advances:

- [`scripts/lint_report.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/lint_report.py) scans headings and prose outside `<!-- HYPOTHESIS_START --> ... <!-- HYPOTHESIS_END -->` fences for uncited causal, attribution, mandate, and overclaim framing cues, flags uncited regulatory docket/TAC/statute references (`UNCITED_DOCKET_OR_RULE`), validates topic Claim IDs via `--evidence-json` (with optional `--require-exec-citations`), blocks local links, AI-fluff adjectives, and premature bylines, and enforces a mechanical concision budget (`2,500`-word soft body target with a +5% / `2,625`-word hard ceiling, excluding `## Appendix` from body word and table-row caps, with em-dash splitting, `<=250` Executive Summary words with no embedded callouts, `<=200` Methodology/Scope words, `<=10` data rows per body table, `<=2` body prose repetitions of specific dollar stats, `<=1` scattered bundle disclaimer, zero internal schema identifiers or harness version labels, and no `3+`-decimal false precision in prose).
- [`scripts/check_report_numbers.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/check_report_numbers.py) parses every currency figure, percentage, basis-point spread, and covenant multiple in the report and verifies each (allowing clean prose rounding) against `analysis_packet.json` and the active bundle's primary data.
- Catches: uncited causal words on the cue list, dangling Claim IDs, local links, premature bylines, unbacked figures (such as `52.76%` vs. `28.66%`), word bloat, oversized tables, repeated exact dollar stats, schema leakage, and false prose precision.
- Doesn't catch: softer causal phrasing not on the word list, a valid packet number placed in the wrong context, conceptual repetition phrased in different words, or off-thesis detours that fit inside the word budget.

### Stage 3.5: Fresh-Context Same-Model Check

Before handing files to an external model, the workflow runs a same-model check in a fresh context: an isolated subagent with zero memory of the drafting conversation receives only the draft, analysis packet, quote audit, and full raw primary documents. It runs a factual clause audit (scale mismatches, misread tariff/debt clauses, peer bucketing symmetry, stock-vs.-flow claims, paired-comparison confounders, and pool-modifier quantifiers) alongside an editorial-cut pass (off-thesis sections, conceptual redundancy, and premises a credit or energy reader would challenge).

- Catches: same-family author-blindness errors—such as citing a `1,000`-GPU (`1.5 MW`) cluster against a `25 MW` tariff, missing an exit-fee clawback, or framing transmission-only rates as total power cost.
- Doesn't catch: correlated blind spots shared across the same model family; this is a fresh-context pre-screen, not an independent cross-model audit.

### Stage 4: Cross-Model Blind Extraction, Full-Source Audit, and Human Sign-Off

Stage 4 is where no model grades its own homework. [`scripts/build_redteam_bundle.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/build_redteam_bundle.py) packages the draft, analysis packet, parity audit, audit logs, a blank extraction template, blindness-checked instructions (blocking leaked target figures prior to Pass A), and all full raw primary filings—never cherry-picked quotes—into a review bundle. A second, independent model family (such as Claude) runs three passes: Pass A populates the blank template from the raw filings before reading the draft; [`scripts/diff_extractions.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/diff_extractions.py) (`288` lines) diffs primary vs. secondary fields into `OMISSION_PRIMARY`, `OMISSION_SECONDARY`, and `VALUE_CONFLICT`; Pass B reviews the descriptive confirmation queue; and Pass C audits the draft against the full texts. Only after all diffs and findings are resolved does the human author edit voice and framing, remove the `DRAFT` banner, and add a byline.

- Catches: single-model omissions, schema misclassifications, unsupported framing, and source gaps across the full filing set.
- Doesn't catch: facts or caveats overlooked by both models, developments absent from the packaged filing universe, or editorial judgment on thesis and materiality.

## 3. Live Test Cases

**Test Case #1 — 2026 AI Infrastructure Credit (`17` SEC filings, `19` raw files, \$51.49B):** Moving from Draft v1 to Draft v3.1 passed `120/120` verbatim quote checks, `71/71` value checks, `0` lint violations, and `0` unbacked prose numbers. In Stage 4 Pass A, Claude independently extracted `19` fields across all `17` filings (`323` comparisons) with no disagreements on load-bearing fields (`28` schema-convention differences and `5` precision fixes committed in [`28a8850`](https://github.com/dfriedman/compute-power-regwatch/commit/28a8850): clearing `3` unstated maturity placeholders to `null` and tightening `2` parent-borrower guarantee labels). After stripping Draft v1's errors, human editorial review reframed the thesis from "grid risk in spreads" to "counterparty spreads paired with structural escrows and forward tariff gates."

**Test Case #2 — Compute Derivatives and Power Tariffs (`18` CFTC, exchange, FERC, ISO, and utility filings):** On the initial `16`-document bundle, Claude's Pass A blind extraction matched `98/102` fields exactly (`4` wording differences, no numeric conflicts, and `0` arithmetic mismatches when recomputing `02_analysis_packet.json`). Pass C and our new Stage 3.5 fresh-context check caught the next layer of errors that Stages 1–3 missed: modeling a `1,000`-GPU (`1.5 MW`) cluster against `25 MW` tariffs, citing a benchmark blog before pulling primary CFTC NYMEX Submission `26-370` (`ptc08112615405.pdf`), placing AEP Ohio's customer-choice curtailment clause beside grid interruptions, an intermediate rounding discrepancy (`$0.00412` vs. `$0.00413`), Dominion Section XXVII.E.4's retroactive exit-fee clawback, and AEP Sheet `223-8`'s unilateral curtailment clause. Each failure became a permanent regression guard in v2.1 (`107/107` quotes, `45/45` value checks, `357/357` backed numbers).

**Test Case #3 — Neocloud GPU Debt Tenor vs. Useful Life (`9` SEC filings, \$74.0B at maturity value):** Under the mechanical concision budget, Stages 1–3 held up on extraction (`131/131` quotes, `209/209` value checks) and Claude's Pass A blind extraction matched `120/121` overlapping fields (the sole difference was funded vs. amortized Sep 30 principal on IREN GPU Financing 3.0). Stage 3.5 caught Applied Digital's ChronoScale reverse-acquisition consolidation, Nebius's legacy-cohort depreciation scope, and inconsistent tenor windows before external review, while Stage 4 Pass B/C caught legal and accounting framing errors that same-model checks shared: unsecured parent guarantees ranking `pari passu` rather than senior, non-recourse SPV residuals sitting on SPV lenders rather than parent bonds, deferred revenue acting as a future cash-collection drag rather than a repayment reserve, basis-mixed backlog subtraction, stock-vs.-flow liquidity double-counting, and two prose-compression slips introduced during rewriting. Those findings produced v2.3's `--evidence-json` linter flag, em-dash word splitting, Credit & Accounting Sanity Gate, and post-rewrite table-vs.-prose consistency check.

**Test Case #4 — Public Data-Center Loans vs. Project Bonds (`21` SEC filings, \$98.1B consolidated debt):** Stage 3.5 caught Digital Realty's \$1.15B exchangeable notes, Applied Digital's \$241.0M standby L/Cs, TeraWulf's \$286.7M cash-collateralized utility L/Cs, and Iron Mountain's USD Term Loan B benchmark before external review. In Stage 4, Claude's blind extraction matched every issuer total, subtotal, and ratio in the analysis packet to the dollar, while Pass B/C caught classification and framing errors that mechanical checks cannot see: asymmetric bucketing of Digital Realty's on-book Carver JV and Teraco bank debt against Iron Mountain's Virginia loans (`2.6%` vs. up to `4.3%`), drawing a flow conclusion from a quarter-end snapshot that missed \$1.4B in repaid 2026 bridges, structural confounders and mixed GAAP-vs.-YTM bases in the Iron Mountain and Galaxy comparisons, incomplete parent-guarantee sweeps, and projecting selective revolver clauses onto the full \$2.7B pool. Those findings produced v2.4's uniform attribute matrix, symmetric bucketing bounds, like-for-like interest-cost guard, four Stage 3.5 framing audits, and expanded linter cues.

## 4. What Remains Human-Owned and How to Run It

Four responsibilities stay outside the harness: deciding what thesis the evidence actually supports, checking whether relevant filings exist outside the cached bundle, choosing which findings belong in an executive summary, and signing the finished memo in the author's own voice.

RegWatch is a static GitHub Pages site, so the harness runs locally via CLI rather than a web button. `lint_report.py`, `audit_quotes.py`, and `diff_extractions.py` generalize across quote-locked datasets and Markdown drafts; `analyze_credit_tape.py` and the regulatory constants table in `check_report_numbers.py` are adapted per topic. Full CLI invocation commands live in [`README.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/README.md#research-verification-harness-cli).

## Reference Links

- [Compute & Power RegWatch](https://dfriedman.github.io/compute-power-regwatch/) · [Source Repository](https://github.com/dfriedman/compute-power-regwatch) · [`README.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/README.md#research-verification-harness-cli)
- [`docs/RESEARCH_AUDIT_CHECKLIST.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/RESEARCH_AUDIT_CHECKLIST.md) · [`AGENTS.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/AGENTS.md) · [`data/credit_deals.json`](https://github.com/dfriedman/compute-power-regwatch/blob/main/data/credit_deals.json)
- [`audit_quotes.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/audit_quotes.py) · [`analyze_credit_tape.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/analyze_credit_tape.py) · [`check_parity_matrix.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/check_parity_matrix.py) · [`lint_report.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/lint_report.py) · [`check_report_numbers.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/check_report_numbers.py) · [`build_redteam_bundle.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/build_redteam_bundle.py) · [`diff_extractions.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/diff_extractions.py)
