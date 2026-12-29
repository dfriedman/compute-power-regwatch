# RegWatch Financial Model Verification & UX Harness Checklist (v1.1)

This document defines the **5-Stage Verification & UX Harness (Stages 1–3 automated math/parity, Stage 3.5 fresh-context red-team, Stage 4 blind cross-model audit, and Stage 5 Progressive-Disclosure UX Standard + live browser usability gate)** required for every executable financial model (Python research engine + live interactive JavaScript site module) built from Compute & Power RegWatch datasets. It pairs with [`docs/RESEARCH_AUDIT_CHECKLIST.md`](RESEARCH_AUDIT_CHECKLIST.md) (which governs prose research reports) and [`docs/model_verification_harness_explainer.md`](model_verification_harness_explainer.md) (the public explainer).

---

## The 5-Stage Pipeline for Executable Financial Models

### Stage 1 — Primary-Source Filing, Unit, Currency & Covenant Fidelity
1. **Primary-source capture & 10-Q coverage disclosure:** Cache every primary SEC EDGAR Form 8-K, Form 10-Q, Form 10-K, credit-agreement exhibit, and utility compliance tariff / commission order PDF consumed by the model. Explicitly log in the dataset and Stage 4 manifest which issuers have cached quarterly 10-Q balance-sheet coverage vs. Form 8-K credit-agreement coverage only. Never cite a press release when a commission order or compliance tariff governs, and verify every clickable SEC 8-K / 10-Q URL points to the exact facility described.
2. **Strict `null` for unquantified legal/regulatory rules (Zero `$0` Leakage):** Whenever a regulator imposes security or collateral obligations whose dollar formula is redacted, contested, or unquantified (e.g., WI PSCW `6630-TE-113` May 2026 order; OR OPUC HB 3546), the engine MUST emit `null` (never `$0`) across all dependent outputs, charts, KPI cards, CSV columns, and JSON exports, paired with an explicit `unquantified` status flag.
3. **Unit & basis separation:** Never conflate `Critical IT MW` (which sizes CapEx and NNN lease revenue) with `Gross Contracted Utility MW` (`Critical IT MW × PUE`, which sizes utility tariff collateral) or apparent power `MVA` (`Utility MW / power_factor`). Never apply filing SPV debt-per-MW ratios as total development CapEx-per-MW without explicit adjustment.
4. **Currency & benchmark hygiene:** Strictly segregate currencies (`USD` vs. `EUR` vs. `GBP`) when building yield or spread takeout ladders. Compute benchmark YTMs as the median of per-deal YTMs (never the YTM of a synthetic "median coupon at median issue price," which decouples OID from coupon).
5. **Covenant, cap & earmark accounting:** Model both headline post-stabilization capacity and covenant/earmark-adjusted availability (pre-commencement dollar caps, committed utility collateral claims, earmarked replacement L/Cs, standalone L/C facilities vs. revolver sublimits, and revolver-counted L/C rules). Earmarked L/Cs and binding caps MUST both reduce remaining headroom AND count toward facility utilization (`0` remaining headroom with positive demand ⇒ `100.0%` utilization and never `"Sufficient"`).

### Stage 2 — Mathematical, Conservation & Economic Sanity Invariants
1. **Full-grid deterministic sweeps:** Across the full matrix of modeled entities × jurisdictions × headroom/basis toggles × scale grid, mechanically assert:
   - **Conservation identities:** e.g., `absorbed_lc + lc_overflow == eligible_collateral`, `mandatory_cash + overflow_cash == total_upfront_cash`, `debt + base_equity == total_capex`, `base_equity + financing_friction == sponsor_equity_ex_collateral`, and `sponsor_equity_ex_collateral + upfront_cash == total_equity_incl_cash`.
   - **Monotonicity & boundary identities:** Collateral overflow is non-decreasing and remaining headroom is non-increasing with project scale; `0%` LTC reproduces exact unlevered yield with zero debt service; numerical capacity solvers (`max_mw`) hold at the solved ceiling and trigger overflow immediately above it.
   - **Zero-headroom utilization lock:** Whenever remaining headroom equals `0` on a positive collateral demand, utilization MUST equal `100.0%` and status MUST NOT read `"Sufficient"`.
2. **No leverage or negative-cash-flow pathologies:**
   - **Debt-cost purity:** Never inject imputed equity opportunity cost into `allInDebtCostPct` (doing so creates a perverse pathology where lowering leverage increases reported debt cost).
   - **Negative-cash-flow ratio guard:** When pre-collateral levered cash flow is `<= 0` (e.g., `Cash DSCR < 1.0x`), adding locked-up cash collateral shrinks the magnitude of a negative `%` equity yield and fabricates a fake "yield gain." Both post-collateral equity yield and yield drag MUST return `null` with an explicit `negative_cf` status whenever pre-collateral cash flow `<= 0`.
   - **Cross-cohort benchmark isolation:** Reference rows (e.g., IG REIT corporate benchmarks) MUST NOT inherit an active sub-IG developer's L/C cash overflow wall.
3. **Economic plausibility & illustrative-input disclosure:** Verify default project assumptions produce economically coherent coverage (`Cash DSCR >= 1.10x` unless explicitly demonstrating distress) and clearly disclose illustrative/calibrated defaults alongside primary-filed comparables (e.g., filed legacy lease rents vs. illustrative stabilized rent).
4. **Empirical filing backtest & sensitivity:** Backtest modeled debt pricing, bridge spreads, and collateral outputs against real 2026 SEC filings (flagging material misses explicitly rather than labeling `>100 bps` gaps `"consistent"`), and run tornado sensitivity across key rate, cost, and demand assumptions.

### Stage 3 — Randomized Python ↔ JS Fuzz Parity, UI State Hygiene & Exports
1. **Cross-runtime rounding rules:** Python `round()` uses banker's rounding (round-half-to-even) while JavaScript `Math.round()` uses round-half-up. Every dual-engine model MUST use identical explicit rounding helpers in both Python and JavaScript:
   - Half-away-from-zero for decimal outputs: `floor(abs(x) * factor + 1e-12 + 0.5) / factor` (preserving sign).
   - Half-up integer period rounding for fractional tenors (e.g., quarter-year periods): `floor(x + 0.5 + 1e-12)`.
2. **Randomized Python ↔ JS fuzz parity gate:** Run the shared harness across at least `1,000` (recommended `2,000+`) randomized scenarios—explicitly exercising fractional tenors (`X.25` / `X.75`), negative-cash-flow regimes, unquantified jurisdictions, zero LTC, earmark/covenant toggles, and edge bounds—and assert **exact recursive equality on both numeric AND text/status fields**:
   ```bash
   python scripts/model_audit_harness.py --model <model_id> --fuzz 2000
   ```
   - **Gate:** Must exit `0` (`0` invariant failures, `0` filing/covenant hygiene failures, `0` null-leakage failures, `0` negative-CF sign-reversal failures, `0` Python↔JS numeric or text mismatches, `0` CSV/JSON schema mismatches).
3. **UI state hygiene & XSS-safe DOM:**
   - Every preset card MUST reset over `DEFAULT_*` inputs so prior custom edits never bleed across presets and preset summary metrics always match the rendered page.
   - Any conditional checkbox or toggle (such as an IG-only `macDowngrade` toggle) MUST be cleared or normalized on the active input state *before* passing inputs to multi-issuer sweep tables and CSV/JSON exports.
   - Chart renderers (`js/charts.js`) MUST receive explicit unquantified / empty states when a jurisdiction's collateral is `null`—never plotting fake `$0` bars or green `"Buffer left"` bars underneath a warning banner.
   - All DOM nodes MUST be built strictly via `createElement` / `textContent` (zero `innerHTML` with untrusted or data-driven strings) and meet WCAG 2.1 AA contrast in both Light and Dark themes.
   - Public UI MUST NOT stamp `"Verified"` / `"Unreviewed"` human-verification badges (per `AGENTS.md` Section 2).

### Stage 3.5 — Fresh-Context Same-Model Code & Assumption Red-Team
1. Launch a fresh, isolated `research` subagent with zero memory of the model-building session.
2. Provide ONLY the Python engine, JS engine, UI module, `js/charts.js`, automated audit report, input JSON datasets, and cached primary filings.
3. Instruct the subagent to attack: (i) unit/scale/currency conflation, (ii) financial-formula pathologies (debt cost, YTM bisection, bridge/escrow double-counting, DSCR vs. interest coverage, negative-CF yield reversals), (iii) covenant/earmark blind spots, (iv) misleading default assumptions or UI copy, and (v) filing omissions across cited 8-Ks/10-Qs.
4. Resolve every Critical and Major finding, add permanent regression assertions to the model's automated verifier, and re-run `scripts/model_audit_harness.py`.

### Stage 4 — Blind Cross-Model Full-Source Audit & Human Sign-Off
1. Package a complete, blindness-checked Stage 4 red-team bundle (including full Python & JS source code, UI + `charts.js`, deterministic JSON/MD/CSV outputs, automated audit + fuzz report, blank Pass A extraction template, full cached primary SEC/regulatory filings, input datasets, SHA-256 `MANIFEST.json`, and companion `.zip` archive):
   ```bash
   python scripts/build_model_redteam_bundle.py \
       --model <model_id> \
       --out-dir .cache/redteam_bundle_<model_id>
   ```
   - `build_model_redteam_bundle.py` enforces `check_instructions_blindness()` (`0` target dollar/MW/bps leaks in `00_REDTEAM_INSTRUCTIONS.md` prior to Pass A) and aborts if the automated verification harness does not pass.
2. Hand the `.zip` archive to an **independent second model family** (e.g., Claude) for three passes:
   - **Pass A (Blind Filing Extraction):** Populate `04_blind_extraction_template.json` strictly from `05_all_sec_filings_combined.txt` *before* opening code, outputs, or datasets. Flag any issuers whose quarter-end balances require Form 10-Q text outside the bundle.
   - **Pass B (Engine, Formula & Parity Audit):** Audit Python and JS engines line-by-line, run an independent randomized parity sweep across fractional tenors and edge regimes, and verify CSV/JSON outputs regenerate exactly.
   - **Pass C (Output Plausibility, UI Honesty & Practitioner Pushback):** Inspect simulated or rendered UI states, charts, preset cards, footnote citations, and filing omissions; classify all findings (**CRITICAL**, **MAJOR**, **MINOR**) and issue an explicit **PASS** or **REVISE** verdict.
3. Iterate until Stage 4 returns **PASS** (`0` Critical, `0` Major). Ensure the packaged `01_model_code/model_audit_harness.py` executes standalone directly inside the unzipped Stage 4 bundle with zero stand-ins.

### Stage 5 — Progressive-Disclosure UX Standard & Live Browser Usability Gate
Passing Stage 4 guarantees mathematical and filing integrity, **not** human clarity. Before shipping any new financial model to `main`, it MUST conform to the **RegWatch Progressive-Disclosure UX Standard** and pass a dedicated **Live Browser UX/UI Agent Audit**:

#### 5A. Standardized Model Layout & Clarity Rules
1. **Collapsible 60-Second Quickstart Guide (`.shell-guide-drawer` / `.shell-quickstart-guide`):** Place a collapsed-by-default `<details>` drawer directly below the header (`"New to this model? Read the 60-second guide (what it tests & how to read it)"`) with a 1-sentence orientation and 3 concise step cards explaining what the model tests, how to use the core stress levers, and how to read the outputs—enforced mechanically by `check_ui_hygiene_static()`.
2. **Question-Driven Presets (`.is-selected`):** Present 3–4 preset cards phrased as real questions a practitioner asks, showing live preview stats and highlighting the active matching preset.
3. **Above-the-Fold Plain-English Verdict ("The Bottom Line"):** Place a dynamic 2-sentence plain-English executive summary card directly beneath the presets (above the controls) so first-time desktop visitors see the headline takeaway immediately—followed by a collapsible **Filing Scope & Legal Caveats** bullet drawer with clickable `white-space: nowrap` primary SEC/tariff links visible even while collapsed.
4. **3–4 Core Stress Levers on Top / Structural Knobs Collapsed:** Surface only the primary entity/facility selector and the 3–4 highest-leverage stress sliders (paired range + numeric inputs) above the fold. Tuck remaining credit-agreement, tariff, and unit-economics parameters under labeled sub-sections inside a collapsible **Advanced Drawer** with a clearly styled `Reset` button.
   - **Inactive-lever feedback:** Whenever a slider has zero effect under current settings (e.g., `0Q` uncontracted tail on a bullet bridge), visually disable it and explain why in the helper hint rather than leaving a "dead" control.
   - **Cap write-back:** Whenever a cap binds (e.g., prepayment capped at `100% - LTC%`), write the normalized capped value back to the input box and URL hash.
5. **One Signature Conceptual Diagram:** Include a clear, zero-`NaN` conceptual SVG diagram illustrating the core structural tension (e.g., Three-Clock Mismatch Timeline, L/C Headroom Waterfall, Statutory RBC Stack) with an explicit color legend and horizontal scroll (`min-width: 560px`) on phones (`<640px`).
6. **URL-Persisted Output Sub-Tabs & Scannable Tables:** Split dense lower outputs into clean ARIA sub-tabs (e.g., `Overview & Charts` | `Sensitivity Matrix` | `Detailed Ledger`) persisted via `&tab=...` in the URL hash. Wide multi-period tables MUST use sticky `<thead>` headers, a sticky first identifier column, and a subtle horizontal scroll cue.
7. **Display Hygiene & Jargon Glosses:**
   - Never leak raw internal `snake_case` enum strings (`limited_bad_acts`, `unquantified_collateral`) into visible tables—map every enum to human-readable labels.
   - Format `>= $1,000M` consistently as `$X.XXB` across badges, Verdict copy, KPI cards, and tables.
   - Explicitly stamp evaluation milestones (`@ Q12 Expiry` vs. `@ Q20 Maturity`) whenever two adjacent charts or cards show collateral at different dates.
   - Add lightweight `<abbr>` hover tooltips for domain acronyms (`DSCR`, `CFADS`, `ASC 820`, `BE Resale`) and clearly label peer-company benchmark cards as `"Market Comp"` when viewing another issuer.

#### 5B. Automated Stage 5 Mechanical Checks (`scripts/model_audit_harness.py`)
1. **Static UI hygiene & 60-second quickstart gate (`check_ui_hygiene_static`):** Enforces zero `innerHTML`, zero public `"Verified"` badges, a methodology link to `model_verification_harness_explainer.md`, and a collapsible `<details>` 60-second quickstart guide drawer.
2. **Exact-boundary CSS class audit (`check_ui_css_coverage`):** Every CSS class referenced in `js/<model>_ui.js` MUST exist in `styles.css` using exact class-boundary matching (never substring/prefix matching).
3. **Live Node DOM export & share click gate:** Render the UI module in Node, click every CSV/JSON export button and the Share button, and assert exact filenames, MIME types, UTF-8 BOM CSV headers, and valid JSON payloads.

#### 5C. Live Browser UX/UI Agent Audit (Post-Stage 4, Pre-Push)
1. Serve the site locally and dispatch a dedicated `browser` subagent (`UX & Usability Auditor`) to systematically exercise:
   - Every preset card, every modeled entity/facility (including ones without presets), and every top slider to its min/max extremes;
   - All advanced-drawer controls, conditional toggles, out-of-range clamping, and extreme edge regimes (e.g., `0Q` tail, `delay >= anchor`, negative CFADS, `Reset`);
   - All output sub-tabs, URL deep-link reload restoration, export/share controls, Light & Dark modes, and Desktop (`1440×900`) + Mobile (`390×844`) viewports.
2. Compile prioritized P0 / P1 / P2 usability findings and resolve all **P0 and P1** defects (strictly within the UI/CSS/routing layer so Stage 4-verified math engines remain unchanged).
3. Only after Stage 4 Math PASS, Stage 5 UX/UI clearance, and full repo pre-push checks (`unittest`, `node --test`, `validate.py --strict`, `check_site_consistency.py`) does the human author sign off and publish.
