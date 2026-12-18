> [!NOTE]
> **DRAFT METHODOLOGY REPORT — READY FOR AUTHOR REVIEW & VOICE PASS**
> Prepared for publication or sharing alongside [Compute & Power RegWatch](https://dfriedman.github.io/compute-power-regwatch/). All file links point directly to the public GitHub repository so the document can be published without path edits.

---

# How to Keep AI Research Honest: Inside the Compute & Power RegWatch 4-Stage Verification Harness

Large language models can read dozens of SEC filings and utility tariffs in minutes, synthesize patterns across jurisdictions, and draft polished analytical memos. They can also—quietly, fluently, and in the very same paragraph—default an undisclosed bond price to par, miss a tenant named two pages deeper in an 8-K, mix two denominators in a percentage, and invent a confident causal story that runs backward from the actual contract terms.

Asking a model to "be careful," "cite your sources," or "double-check your numbers" does not fix this. A model checking its own prose suffers from the same blind spots that produced the draft.

To make AI-assisted research usable on [Compute & Power RegWatch](https://dfriedman.github.io/compute-power-regwatch/)—an open tracker of power-grid regulation, compute derivatives, and AI infrastructure credit filings—we built a **4-Stage Verification Harness**: `2,276` lines of zero-dependency Python (`scripts/`) paired with an adversarial cross-model workflow. Its core rule is simple: **no model grades its own homework.** Deterministic code verifies quotes, values, math, prose numbers, and causal framing; a second independent model reads the full raw primary documents blind to catch omissions; and the human author owns the thesis, framing, and final sign-off.

This report explains what broke in our first unverified draft, how each stage of the harness works, what happened when we tested it live across 17 SEC filings (\$51.49B of 2026 AI infrastructure financings), and what automation still cannot do.

---

## 1. Why "Prompting Harder" Fails: Four Real Failure Modes

When we generated our first analytical memo from RegWatch's credit dataset—a study of 17 SEC filings and 2026 utility tariffs—an independent review against the raw EDGAR filings surfaced four distinct failure classes. Almost none of them were basic arithmetic errors; the spreadsheet math added up fine. Every failure happened *before* or *after* the arithmetic:

| Failure Mode | What Happened in Draft v1 | Why Standard Prompting Misses It |
|---|---|---|
| **1. Silent Defaults & Missed Disclosures** | Undisclosed issue prices (e.g., IREN's \$2.10B notes) were defaulted to par (`100%`), while disclosed OID prices on Digital Realty (`99.289%`) and Core Scientific (`99.250%`) were missed. Galaxy Helios II's named tenant (**CoreWeave, Inc.**) was missed entirely, and Hut 8's greenfield substation build was described as "turnkey." | LLMs treat missing fields in summary tables as invitations to interpolate plausible market conventions rather than returning `null`. |
| **2. Unenforced Prose Math & Scope Drift** | General corporate revolvers, unsecured convertibles, and multi-region facilities (covering GA, NC, and OK) were swept into an "ERCOT project debt" bucket (\$18.51B instead of the strict single-site total of \$12.17B). Even in v2, a prose calculation divided an Oracle-inclusive corporate total (\$21.89B) by an ex-Oracle denominator (\$41.49B) to print `52.76%` instead of the true `28.66%`. | Even when Python computes the right numbers in a JSON file, a model writing prose can still combine two incompatible figures in its head unless a script checks the finished text. |
| **3. Reversed or Unsupported Causality** | CoreWeave's 250 bps spread tightening from DDTL 5.5 (`SOFR + 550`) to DDTL 4.5 (`SOFR + 300`) was explained as the reward for "tighter lender covenants"—when the filings actually showed the guarantee weakened from *unconditional* to *bad-acts-only* and minimum DSCR loosened from `1.35x` to `1.15x`. Later, a section heading asserted that tenant credit *"anchors"* yield dispersion despite only one clean pair supporting it. | LLMs default to narrative closure. When two numbers differ, the model writes a tidy explanation using verbs like *drives*, *anchors*, or *reflects* unless forced to separate facts from hypotheses. |
| **4. Self-Certification & Selective Context** | Draft v1 carried a `"Verified"` label written by the same model that drafted it. Worse, if you ask a second model to review *only* the quotes the first model extracted, the reviewer can confirm every quote is real and still miss every fact the first model failed to extract. | Confirming a quote proves the snippet exists; it cannot prove the snippet is complete or that the model interpreted it accurately. |

The harness was engineered specifically so that each of these four failure modes trips a mechanical failure before a draft ever reaches publication.

---

## 2. System Architecture at a Glance

The pipeline separates **source capture**, **computation**, **prose linting**, and **cross-model red-teaming** into four sequential stages. Each stage emits a machine-readable artifact and exits non-zero if any gate fails.

```mermaid
flowchart TD
    S0["Raw Primary Sources: SEC EDGAR 8-K / 6-K / 424B2 / 10-K + Utility Orders and Tariffs"] --> S1

    subgraph Stage1["Stage 1: Primary-Source Lock and Value Check"]
        S1["Structured Extraction: data/credit_deals.json (v2.1) with verbatim quotes"]
        S1A["scripts/audit_quotes.py: Layer 1 Substring Lock + Layer 2 Value Consistency"]
        S1 --> S1A
    end

    subgraph Stage2["Stage 2: Pure-Code Computation"]
        S2["scripts/analyze_credit_tape.py -> analysis_packet.json (Zero Prose Math)"]
    end

    subgraph Stage3["Stage 3: Draft and Mechanical Lints"]
        S3["Model Drafts Report: Inline Links + Hidden Claim IDs + HYPOTHESIS Fences"]
        S3A["scripts/lint_report.py: Headings + Prose Causal Verbs, No Local Links or Fluff"]
        S3B["scripts/check_report_numbers.py: Every $, €, %, bps, and x Verified vs Packet"]
        S3 --> S3A
        S3 --> S3B
    end

    subgraph Stage4["Stage 4: Independent Cross-Model and Human Sign-Off"]
        S4A["scripts/build_redteam_bundle.py: Packages All 19 Full Raw SEC Filings + Blank Template"]
        S4B["Second Model (e.g., Claude): Pass A Blind Extraction, Pass B Descriptive Check, Pass C Full Audit"]
        S4C["scripts/diff_extractions.py: Flags OMISSION_PRIMARY, OMISSION_SECONDARY, VALUE_CONFLICT"]
        S4D["Human Author Review: Framing, Voice, and Final Sign-Off"]
        S4A --> S4B
        S4B --> S4C
        S4C --> S4D
    end

    S1A -->|"Exit 0 Required"| S2
    S2 --> S3
    S3A -->|"Exit 0 Required"| S4A
    S3B -->|"Exit 0 Required"| S4A
```

### The Six Harness Scripts (Zero Third-Party Dependencies)

All six verification scripts run on standard Python 3.11 (`stdlib` only) and are covered by 39 automated unit tests in [`tests/test_pipeline.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/tests/test_pipeline.py) alongside 6 JavaScript calculator tests in [`tests/test_calculator.mjs`](https://github.com/dfriedman/compute-power-regwatch/blob/main/tests/test_calculator.mjs):

| Script | Lines | Stage | Mechanical Guarantee |
|---|---:|---|---|
| [`scripts/audit_quotes.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/audit_quotes.py) | 543 | Stage 1 | Verifies every quote is a verbatim substring of the cached primary filing **and** checks that extracted numeric/entity values appear inside their supporting quotes. |
| [`scripts/analyze_credit_tape.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/analyze_credit_tape.py) | 538 | Stage 2 | Emits `analysis_packet.json` with deterministic totals, ex-outlier shares, currency-segregated YTMs, strict geography buckets, and unit-safe tariff collateral tables. |
| [`scripts/lint_report.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/lint_report.py) | 308 | Stage 3 | Flags uncited causal/framing verbs in both headings and prose outside `HYPOTHESIS` fences; blocks local `file:///` links, AI-fluff adjectives, and premature bylines/self-certification. |
| [`scripts/check_report_numbers.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/check_report_numbers.py) | 284 | Stage 3 | Parses every dollar/euro figure, percentage, basis-point spread, and covenant multiple in the Markdown report and fails the build if any number is absent from `analysis_packet.json`, `credit_deals.json`, or the verified regulatory constants table. |
| [`scripts/build_redteam_bundle.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/build_redteam_bundle.py) | 315 | Stage 4 | Runs every gate automatically and packages the draft, computed packet, audit logs, blank blind-extraction template, and **all full raw primary filings** into a single review bundle. |
| [`scripts/diff_extractions.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/diff_extractions.py) | 288 | Stage 4 | Compares the primary dataset against a second model's blind extraction field-by-field, classifying every discrepancy as `OMISSION_PRIMARY`, `OMISSION_SECONDARY`, or `VALUE_CONFLICT`. |
| **Total** | **2,276** | — | End-to-end deterministic verification layer. |

---

## 3. How Each Stage Works

### Stage 1: Primary-Source Capture, Quote-Locking & Value Consistency

Every record in [`data/credit_deals.json`](https://github.com/dfriedman/compute-power-regwatch/blob/main/data/credit_deals.json) (schema v2.1) starts with the raw primary filing cached locally—not a news summary, press blurb, or search snippet. Where a base 8-K or 6-K omits material terms, the supplemental exhibit or referenced filing is cached too (for example, Nebius Group's Form 6-K Exhibit 99.1 for closed convertible principal amounts and Core Scientific's 2025 Form 10-K for multi-state facility locations).

Undisclosed values are explicitly stored as `null`, `"undisclosed"`, or `"not_stated"`—never filled with assumptions like `100.0` for issue price.

Running `scripts/audit_quotes.py` enforces **two distinct layers**:

1. **Layer 1 — Verbatim Substring Lock:** Every entry in a deal's `source_quotes` dictionary and `use_of_proceeds_quote` field is normalized for whitespace/HTML entities and checked as an exact substring of the cached primary filing text. If a quote is paraphrased, stitched together across paragraphs, or hallucinated, Stage 1 fails.
2. **Layer 2 — Value-vs-Quote Consistency:** Early in designing the harness, we recognized a subtle trap: *a verbatim quote does not prove the extracted field matches the quote.* A model could quote `"1.15 to 1.00"` verbatim and still store `1.35` in `min_dscr` or label a limited-recourse guarantee `"unconditional"`. Layer 2 verifies mechanically that every structured numeric field (`principal_local_m`, `issue_price`, `coupon_rate_pct`, `spread_bps_initial`, `min_dscr`, `it_mw`, `utility_mw`) actually appears inside its supporting quote (handling unit conversions such as `$1.49 billion` ↔ `1490` million), verifies key tenant/site tokens and lexical guarantee markers, and emits a **`descriptive_confirmation_queue`** listing every categorical mapping for second-model review in Stage 4.

### Stage 2: Pure-Code Deterministic Computation (Zero Prose Math)

Once Stage 1 exits `0`, `scripts/analyze_credit_tape.py` computes every statistic needed for the report and writes a single source of truth: `analysis_packet.json`.

The script hard-codes domain guards that LLMs routinely violate when summarizing financial and regulatory data in prose:

- **Currency segregation:** Euro-denominated notes (Digital Realty's €1.0B `5.125%` annual-pay notes yielding `5.22%` in EUR) are kept out of the USD yield ladder and spread spans.
- **No synthetic par pricing:** Deals with `issue_price: null` (such as IREN's \$2.10B `5.96%` notes tranche) are excluded from the YTM ladder rather than defaulted to `100%`.
- **True ex-outlier numerators:** Every bucket (by instrument type, collateral class, and issuer category) computes *both* `amount_usd_m / total` and `amount_ex_oracle_usd_m / ex_oracle_total`, eliminating the numerator/denominator mismatch that produced the `52.76%` bug.
- **Strict geography separation:** Single-site ERCOT project debt (\$12.167B, `29.33%` ex-Oracle) is strictly separated from multi-region partial-ERCOT facilities (\$4.425B) and corporate unsecured debt (\$11.890B ex-Oracle).
- **Unit-safe utility collateral modeling:** Separate functions model `IT MW` vs. `Utility MW` vs. `MVA` (for example, showing Dominion Virginia `PUR-2025-00058` side-by-side on both the November 2025 Final Order \$1.5M/MW basis and the October 2026 SCC-accepted Compliance Tariff \$1.5M/MVA basis).

### Stage 3: Mechanical Linting & Prose-Number Enforcement

When the model drafts the report from `analysis_packet.json` and the audited quotes, two independent scripts inspect the Markdown text before it can advance:

#### Gate 3A — Causal Framing, Readability & Governance (`scripts/lint_report.py`)
- **Causal & framing verb detection (headings *and* prose):** Any sentence or heading containing causal or explanatory language (`because`, `driven by`, `anchors`, `drives`, `explains`, `creates`, `proves`, `reflects`, `causes`, `which is why`, etc.) must either carry a valid Claim ID pointing to an audited quote (`[Q:<deal_id>:<field>]` or `[REG:<doc_id>:<ref>]`) **or** sit inside explicit `<!-- HYPOTHESIS_START --> ... <!-- HYPOTHESIS_END -->` fences. Uncited causal claims fail the build.
- **Readable prose with invisible audit hooks:** Visible `[Q:deal-2026-...]` slugs ruin readability. The linter supports placing Claim IDs inside standard HTML comments (`<!-- [Q:deal-2026-06-10-hut-beacon-point-4250m:tenant] -->`) directly next to clickable inline links (`[8-K](https://www.sec.gov/...)`). Rendered readers see clean prose and live primary links; the linter still parses and validates every Claim ID against `credit_deals.json`.
- **Publication hygiene:** The linter fails on any local filesystem link (`file:///...`), flags breathless AI-fluff words (`remarkable`, `sobering`, `dismantles`, `seismic`, `game-changer`, etc.), and blocks premature `"Verified"` badges or author bylines while a report is in `DRAFT` status.

#### Gate 3B — Prose-Number Verification (`scripts/check_report_numbers.py`)
Even with `analysis_packet.json` sitting right in front of it, an LLM can still invent or mis-derive a number while writing prose. `check_report_numbers.py` strips URLs and code tokens, extracts every currency figure (`$`, `€`), percentage (`%`), basis-point spread (`bps`), and multiple (`x`) from the Markdown draft, and verifies each one against a dynamically generated whitelist built from `analysis_packet.json`, `data/credit_deals.json`, and a curated table of primary regulatory constants (e.g., ERCOT Batch Zero `180,072 MW`, Dominion `$1.5M/MW` and `70%`, PJM capacity prices).

If the prose prints `52.76%` when the packet contains `28.66%`, the build fails immediately with the exact line number and offending token.

### Stage 4: Blind Dual-Extraction & Full-Source Red-Teaming

Quote-locking, deterministic math, and prose linting solve hallucination, bad math, and uncited causality. They still leave **one fundamental gap: omissions.**

If Model A never noticed that Galaxy's 8-K names CoreWeave as the tenant, or never extracted the `1.35x` DSCR covenant on CoreWeave DDTL 5.5, nothing in Stages 1–3 can catch it—because Model A didn't put a wrong value in the file; it left the field blank or out of scope.

Stage 4 closes that gap using `scripts/build_redteam_bundle.py` and `scripts/diff_extractions.py`:

1. **Full-Source Packaging:** `build_redteam_bundle.py` verifies all Stages 1–3 gates and writes a self-contained folder (`redteam_bundle/`) containing:
   - `00_REDTEAM_INSTRUCTIONS.md` (explicit 3-pass protocol)
   - `01_draft_report.md`
   - `02_analysis_packet.json` & `03_quote_audit_report.json`
   - `04_blind_extraction_template.json` (a blank schema for all 17 deals × 19 core fields)
   - `05_all_17_sec_filings_full.txt` (**all 19 full raw SEC filings and exhibits**—never cherry-picked quotes)
   - `06_regulatory_primary_extracts.txt` (full text extracts of primary utility orders and compliance tariffs)
   - `manifest.json` (machine-readable summary of all mechanical gate counts)
2. **Three-Pass Independent Review (Second Model, e.g., Claude):**
   - **Pass A — Blind Extraction:** Before reading `01_draft_report.md`, the second model populates `04_blind_extraction_template.json` strictly from `05_all_17_sec_filings_full.txt`. Then `scripts/diff_extractions.py` diffs the primary dataset against the second model's JSON across every deal and field, classifying mismatches into `OMISSION_PRIMARY`, `OMISSION_SECONDARY`, and `VALUE_CONFLICT`.
   - **Pass B — Descriptive Confirmation:** The second model checks the `descriptive_confirmation_queue` from `03_quote_audit_report.json` (categorical fields like guarantee type, tenant characterization, and collateral bucket) against the full raw filings.
   - **Pass C — Full-Source Editorial & Factual Audit:** Only *after* blind extraction does the second model read `01_draft_report.md` against the full filings to challenge framing, hidden omissions, or unstated caveats.
3. **Human Author Sign-Off:** After resolving every mechanical diff and red-team note, the human author reviews the final framing, edits the prose into their own voice, removes the `DRAFT` banner, and adds their byline.

---

## 4. Live Results: Test Case #1 (\$51.49B of 2026 AI Credit Filings)

We put the harness through a complete end-to-end cycle on our first research memo, iterating from the unverified Draft v1 to Draft v3.1 across **17 SEC filings** (`11` issuers, `19` full SEC files including Nebius Ex. 99.1 and Core Scientific's 2025 10-K) and primary utility tariffs in Virginia, Texas, PJM, and the Pacific Northwest.

### Gate Progression (v1 → v3.1)

| Verification Dimension | Draft v1 (Pre-Harness) | Draft v2 (Harness v1) | Draft v3.1 (Harness v2 + Blind Dual-Extraction) |
|---|---:|---:|---:|
| Verbatim SEC Quote Lock (`audit_quotes.py` Layer 1) | Not run | `120 / 120` | **`120 / 120`** |
| Value-vs-Quote Consistency (`audit_quotes.py` Layer 2) | Not run | `72 / 72` | **`71 / 71`** *(1 removed after NBIS parent-borrower cleanup)* |
| Uncited Causal Claims in Prose & Headings (`lint_report.py`) | Multiple (uncaught) | `1` heading (`"anchors"`) | **`0`** |
| Unbacked Numbers in Prose (`check_report_numbers.py`) | Multiple (uncaught) | `1` (`52.76%` base-mix) | **`0`** |
| Local `file:///` Links or Premature `"Verified"` Stamps | Present | `file:///` present | **`0`** |
| Full-Source SEC Files Packaged for Red Team | None | `19` | **`19`** |
| Automated Test Suite (`unittest` + `node --test` + `validate.py --strict`) | Partial | Passing | **`39` Python + `6` JS + `0` strict warnings** |

### What Blind Dual-Extraction Caught in Practice

In Stage 4 Pass A, Claude independently extracted **19 fields across all 17 SEC filings (`323` total field comparisons)** strictly from `05_all_17_sec_filings_full.txt` without seeing our structured dataset or draft report. Running `scripts/diff_extractions.py` produced **33 flagged cells** out of 323:

- **0 load-bearing factual errors** across all 17 filings (every dollar amount, issue price, coupon, spread, DSCR covenant, tenant identity, and ERCOT classification matched 100%).
- **28 pure schema-convention differences** (e.g., `2` vs. `"semi-annual"` for `coupon_frequency`, mapped ISO `grid_region` vs. `null` when an 8-K names a Texas county without printing the acronym `"ERCOT"`, `"none"` vs. `"not_stated"`, and IREN's `5.96%` notes tranche stored at the tranche level vs. top level).
- **5 genuine precision improvements**, all caught mechanically and fixed in commit [`28a8850`](https://github.com/dfriedman/compute-power-regwatch/commit/28a8850):
  1. **3 unstated maturity placeholders cleared (`maturityDate` → `null`):** TeraWulf's 20-year lease wrap (`"2048-06-30"`), Oracle's preliminary unpriced 424B2 (`"2046-11-15"`), and Nebius's preliminary 6-K convertible announcement (`"2034-08-15"` and `coupon_frequency: 2`) carried estimated dates not stated verbatim in the filings.
  2. **2 parent-guarantee classifications tightened (`"unconditional"` → `"not_stated"`):** On Hut 8's corporate revolver and Nebius's GPU bridge loan, the parent entity is itself the borrower or co-borrower (with upstream subsidiary guarantees), not an external parent guarantor of an SPV. Both `credit_deals.json` and the Section 4 credit table in the report were corrected accordingly.

Notice what this proves about the architecture: **Stage 1 quote-locking couldn't catch the 3 unstated maturity placeholders because dates aren't always quote-locked, and couldn't flag the parent-is-borrower nuance.** Blind second-model extraction caught all five in one pass.

---

## 5. Design Principles for Building Similar Systems

If you are building an AI-assisted research workflow in finance, law, policy, or technical analysis, five design choices made this harness practical rather than bureaucratic:

1. **Keep the toolchain boring and self-contained.** Every verification script uses Python's standard library—no fragile framework wrappers, no database servers, and no third-party packages to rot over time. Any researcher can clone the repo and re-run the full audit locally in seconds.
2. **Treat every failure as a regression test.** Every error found during review became a permanent mechanical rule: the `"anchors"` heading added heading-level framing verbs to `lint_report.py`; the `52.76%` base-mixing error created `check_report_numbers.py`; the `file:///` leak added a local-path gate; and a regex edge case on `"Inc."` and URL-encoded `%21` links got unit tests in `tests/test_pipeline.py`.
3. **Separate auditability from visual clutter.** Readers should never have to wade through `[Q:deal-2026-07-28-glxy-helios-ii-3507m:tenant]` inline. Pairing standard clickable primary-source links with hidden HTML-comment Claim IDs (`<!-- [Q:...] -->`) keeps rendered prose clean while preserving 100% machine traceability.
4. **Never send a red team your summary—send it the raw files.** A red-team prompt that only reviews a summary table or excerpted quotes is structurally blind to omissions. Bundling the complete primary filings alongside a blank extraction schema turns the second model into an independent auditor rather than a copy editor.
5. **Persist the workflow into repository rules and agent skills.** So future reports never silently slip back to unverified drafting, the entire 4-stage contract is codified in [`AGENTS.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/AGENTS.md) and [`docs/RESEARCH_AUDIT_CHECKLIST.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/RESEARCH_AUDIT_CHECKLIST.md).

---

## 6. What This System Does *Not* Do

Mechanical verification raises the floor dramatically, but it does not replace human judgment. Four things remain squarely outside the harness:

1. **Thesis and Framing:** After Draft v1's errors were stripped away, the original headline thesis (*"credit markets are pricing grid risk directly into bond spreads"*) no longer had evidence behind it. The data instead supported a sharper claim: *credit markets are pricing counterparty and guarantor risk in spreads, while grid risk shows up in structural escrows and forward tariff conditions.* Scripts can flag an uncited causal verb; only a human analyst can decide what the evidence actually argues.
2. **Source Completeness Outside the Filing Set:** If an important private debt deal was never filed with the SEC, or a relevant utility tariff amendment lives in a separate docket nobody cached, the harness can only verify the universe of documents you gave it.
3. **Materiality and Editorial Prioritization:** Knowing that `120/120` quotes match tells you the facts are accurate—not which two facts belong in the executive summary and which ten belong in an appendix.
4. **Voice and Accountability:** A model cannot sign a research memo. The harness enforces a hard rule: drafts remain labeled `DRAFT` with no author byline until a human reads the output, edits the prose into their own voice, and accepts responsibility for the conclusions.

---

## 7. How to Invoke the Harness (and What Generalizes)

Because Compute & Power RegWatch is hosted as a static GitHub Pages site (HTML/CSS/JS with no backend server), the verification harness is **not** a live button on the website—it is a local CLI and agent workflow built into the public repository.

### What Generalizes Immediately vs. What Is Dataset-Specific

- **Reusable on any Markdown report or quote-locked dataset:**
  - [`scripts/lint_report.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/lint_report.py) works on any Markdown draft (checking headings and prose for uncited causal/framing verbs, `HYPOTHESIS` fences, local `file:///` paths, AI-fluff words, and premature `"Verified"` or byline stamps).
  - [`scripts/audit_quotes.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/audit_quotes.py) and [`scripts/diff_extractions.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/diff_extractions.py) are schema-driven and work on any JSON dataset pairing structured fields with `source_quotes` and cached primary filings.
- **Tailored to the credit tape (and easily adapted for new topics):**
  - [`scripts/analyze_credit_tape.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/analyze_credit_tape.py) computes credit-specific metrics (YTM ladders, ex-Oracle shares, strict ERCOT buckets, and Dominion tariff collateral). For a new research domain (such as a PJM capacity-auction report or a CFTC compute-derivatives memo), an analyst writes a small Stage 2 Python calculator for that dataset while reusing Stages 1, 3, and 4.
  - [`scripts/check_report_numbers.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/check_report_numbers.py) accepts any `--report` and `--packet` JSON, with a regulatory constants whitelist that can be extended per study.

### Automatic vs. Explicit Invocation

- **Inside an AI coding agent working in the repository:** Because the 4-stage protocol is codified in [`AGENTS.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/AGENTS.md) and [`docs/RESEARCH_AUDIT_CHECKLIST.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/RESEARCH_AUDIT_CHECKLIST.md), agents operating on the repository invoke the pipeline automatically whenever asked to draft or update a RegWatch research report.
- **For any external researcher or analyst (explicit CLI invocation):** Because every script uses only Python 3.11's standard library (zero third-party installs), anyone can clone the repository and run the four stages directly from a terminal:

```bash
git clone https://github.com/dfriedman/compute-power-regwatch.git
cd compute-power-regwatch
```

1. **Stage 1 — Fetch primary SEC EDGAR filings and run quote + value audits:**
   ```bash
   python scripts/audit_quotes.py --fetch --report-out .cache/filings/quote_audit_report.json
   ```
   *(Raw filings in `.cache/filings/` are gitignored to keep the repository lightweight; `--fetch` downloads the primary SEC filings locally and checks every verbatim quote and numeric/entity field.)*

2. **Stage 2 — Generate the deterministic analysis packet:**
   ```bash
   python scripts/analyze_credit_tape.py --out .cache/filings/analysis_packet.json
   ```

3. **Stage 3 — Lint the draft report and verify every prose number:**
   ```bash
   python scripts/lint_report.py --report path/to/report.md --extract-hypotheses
   python scripts/check_report_numbers.py --report path/to/report.md --packet .cache/filings/analysis_packet.json
   ```

4. **Stage 4 — Package the full-source red-team bundle and diff a second model's blind extraction:**
   ```bash
   python scripts/build_redteam_bundle.py --report path/to/report.md --out-dir redteam_bundle
   ```
   Hand `redteam_bundle/` (starting with `00_REDTEAM_INSTRUCTIONS.md`, `04_blind_extraction_template.json`, and `05_all_17_sec_filings_full.txt`) to an independent second model (e.g., Claude), then diff its blind JSON output against the primary dataset:
   ```bash
   python scripts/diff_extractions.py --primary data/credit_deals.json --secondary second_model_extraction.json --md-out diff_report.md
   ```

---

## Reference Links

- **Live Tracker:** [Compute & Power RegWatch](https://dfriedman.github.io/compute-power-regwatch/)
- **Source Repository:** [github.com/dfriedman/compute-power-regwatch](https://github.com/dfriedman/compute-power-regwatch)
- **Verification Checklist:** [`docs/RESEARCH_AUDIT_CHECKLIST.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/RESEARCH_AUDIT_CHECKLIST.md)
- **Project Guardrails:** [`AGENTS.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/AGENTS.md)
- **Structured Dataset (v2.1):** [`data/credit_deals.json`](https://github.com/dfriedman/compute-power-regwatch/blob/main/data/credit_deals.json)
- **Verification Scripts:** [`audit_quotes.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/audit_quotes.py) · [`analyze_credit_tape.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/analyze_credit_tape.py) · [`lint_report.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/lint_report.py) · [`check_report_numbers.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/check_report_numbers.py) · [`build_redteam_bundle.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/build_redteam_bundle.py) · [`diff_extractions.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/diff_extractions.py)
