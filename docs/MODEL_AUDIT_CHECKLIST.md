# RegWatch Financial Model Verification Harness & Red-Team Checklist (v1.0)

This document defines the **4-Stage Verification Harness (with Stage 3.5 Fresh-Context Code Red-Team and Stage 4 Blind Cross-Model Audit)** required for every executable financial model (Python research engine + live interactive JavaScript site module) built from Compute & Power RegWatch datasets. It pairs with [`docs/RESEARCH_AUDIT_CHECKLIST.md`](RESEARCH_AUDIT_CHECKLIST.md) (which governs prose research reports) and [`docs/model_verification_harness_explainer.md`](model_verification_harness_explainer.md) (the public explainer).

---

## The 4-Stage Pipeline for Executable Financial Models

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
3. Iterate until Stage 4 returns **PASS** (`0` Critical, `0` Major). Only after Stage 4 PASS and full repo pre-push checks (`unittest`, `node --test`, `validate.py --strict`, `check_site_consistency.py`) does the human author sign off and publish.
