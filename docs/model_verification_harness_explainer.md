# Inside the Compute & Power RegWatch Financial Model Verification Harness

Executable financial models built from SEC filings and utility tariffs fail in different ways than prose research reports. A model can cite every filing accurately yet silently default an unquantified state collateral rule to `$0`, reverse the sign of equity yield drag when cash flow is negative, inject equity opportunity cost into debt cost, drift across `990` of `4,000` quarter-year tenors because Python and JavaScript round ties differently, or leak a greyed-out UI toggle into a CSV export.

For interactive and standalone financial models on [Compute & Power RegWatch](https://dfriedman.github.io/compute-power-regwatch/), we pair our prose research harness ([`docs/verification_harness_explainer.md`](verification_harness_explainer.md)) with a dedicated **five-stage Financial Model Verification & UX Harness** (zero-dependency Python 3.11 stdlib + Node.js parity & DOM testing). Deterministic scripts verify primary-source covenant and currency hygiene, full-grid conservation invariants, null-leakage and negative-cash-flow guards, exact-boundary CSS coverage, live export/share click tests, and randomized Python-vs.-JavaScript fuzz parity across thousands of scenarios; a separate model family audits the full source code, outputs, UI, and raw filings blind in Stage 4; a dedicated live browser UX/UI testing agent audits real-world usability across desktop and mobile in Stage 5; and the human author owns assumptions, framing, and final sign-off.

## 1. Five Failure Modes From Model #1 (v1 → v2.2)

Our first live financial model—the [Powered-Shell Liquidity Waterfall, L/C Squeeze & Bridge-to-144A Model](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=shell_model) (`9` public SEC issuers, `6` power jurisdictions, `USD`-only 2026 credit tape)—surfaced five distinct model failure classes across Stage 3.5 and two rounds of independent Stage 4 cross-model audits:

| Failure Mode | Example Caught During Audit | Permanent Harness Guard |
|---|---|---|
| Unquantified rules defaulted to `$0` | Wisconsin (`6630-TE-113`, May 2026 order) and Oregon (`HB 3546`) impose collateral with unquantified formulas; v2.0 emitted `$0` and v2.1 still plotted `+$0` bars in charts/CSV. | Strict `null` emission across engines, charts, CSV, and JSON; automated null-leakage sweep. |
| Negative-CF sign reversal & leverage pathology | When default `Cash DSCR` was `0.84x`, locking up cash collateral shrank a negative `%` yield and printed a fake positive "yield gain"; v1 also injected equity opportunity cost into debt cost. | Debt-cost purity invariant + `negative_cf` guard returning `null` yield/drag when pre-collateral CF `<= 0`. |
| Cross-runtime rounding drift | Python `round()` (banker's rounding) vs. JS `Math.round()` (half-up) diverged on `990 / 4,000` quarter-year tenors (`X.25` / `X.75`) and half-cent ties (`26.625%`). | Shared half-away-from-zero decimals & half-up integer period rounding; randomized Python↔JS fuzz parity check across numeric **and** text fields. |
| Covenant/earmark & basis blind spots | Core Scientific's `$300M` earmarked L/Cs were omitted from utilization (`35.7%` "Sufficient" vs. `95.7%` "Tight"); TeraWulf's `$395M` KY Power claims left `$0` free; v1 blended `EUR` notes into `USD` takeout ladders and used median-of-coupons/prices. | Uniform covenant/earmark headroom + `0` remaining headroom ⇒ `100.0%` utilization invariant; strict `USD`-only per-deal YTM medians. |
| UI state bleed & disclosure gaps | Presets inherited earlier custom edits; an IG-only `macDowngrade` toggle stayed checked when switching to a sub-IG developer and leaked into CSV sweeps; illustrative `$195/kW-mo` rent needed explicit comparison to filed `$116–$125/kW-mo` leases. | Presets reset over `DEFAULT_*`; inapplicable flags cleared before sweeps/exports; illustrative assumptions labeled beside filed comps. |

## 2. Pipeline Architecture and Stage Scope

Every stage writes a machine-readable artifact and exits non-zero on failure. Everything runs on Python 3.11's standard library plus Node.js (zero third-party runtime packages or frontend build steps). The full protocol is codified in [`AGENTS.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/AGENTS.md) and [`docs/MODEL_AUDIT_CHECKLIST.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/MODEL_AUDIT_CHECKLIST.md).

```mermaid
flowchart TD
    S0["Primary Filings & Tariffs: SEC 8-K/10-Q/10-K + Utility Orders/Tariffs"] --> S1
    S1["Stage 1: Filing, Unit, Currency & Covenant Fidelity (null for unquantified rules)"] -->|"Exit 0"| S2
    S2["Stage 2: Full-Grid Conservation, Monotonicity & Economic Sanity Invariants"] -->|"Exit 0"| S3
    S3["Stage 3: Randomized Python <-> JS Fuzz Parity + CSV/UI State Audit (model_audit_harness.py)"] -->|"Exit 0"| S35
    S35["Stage 3.5: Fresh-Context Same-Model Code & Assumption Red-Team"] --> S4
    S4["Stage 4: Blind Cross-Model Extraction + Full Code/UI Audit (build_model_redteam_bundle.py)"] -->|"PASS (0 Crit / 0 Maj)"| S5
    S5["Stage 5: Progressive-Disclosure UX Standard + Automated CSS/Click Gate + Live Browser Usability Agent"] --> S6
    S6["Human Author Review: Assumptions, Framing & Final Sign-Off"]
```

### Stage 1: Primary-Source Filing, Unit, Currency & Covenant Fidelity

Inputs come from cached primary SEC filings (8-K credit agreements, 10-Q debt/commitment footnotes) and primary utility tariff compliance filings, with explicit logging of which issuers have cached 10-Q coverage vs. 8-K-only coverage. Engines enforce strict separation of `Critical IT MW` vs. `Gross Contracted Utility MW` (`IT MW × PUE`) vs. `MVA`, `USD`-only per-deal YTM ladders, covenant/earmark reductions on both headroom and utilization, and strict `null` outputs whenever a state rule is unquantified or contested.

- Catches: `EUR`/`USD` yield blending, median-of-coupons OID drift, unit conflation (`IT MW` vs. `Utility MW`), `$0` leakage on unquantified tariffs, and omitted pre-commencement caps or earmarked L/Cs.
- Doesn't catch: quarter-end balance changes disclosed in newer 10-Qs not yet fetched into the cache, or unfiled private credit amendments.

### Stage 2: Full-Grid Mathematical, Conservation & Economic Sanity Invariants

Model-specific verifiers (such as [`scripts/verify_powered_shell_model.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/verify_powered_shell_model.py)) sweep the full entity × jurisdiction × basis × scale grid (`864+` deterministic states for Model #1) to assert conservation identities (L/C absorbed + overflow, cash collateral, CapEx, sponsor equity), monotonicity, solver boundary accuracy, `0%` LTC identity, `0` remaining headroom ⇒ `100.0%` utilization, debt-cost purity (no leverage pathology), negative-cash-flow yield-drag gating, cross-cohort benchmark isolation, tornado sensitivities, and empirical backtests against real 2026 filings.

- Catches: broken accounting identities, non-monotonic cliffs, solver off-by-one boundaries, debt-cost leverage pathologies, fake yield gains when `DSCR < 1.0x`, and backtest pricing misses disguised as `"consistent"`.
- Doesn't catch: an economically coherent formula built on an overly optimistic user-adjustable default, or visual layout issues in the browser.

### Stage 3: Randomized Python ↔ JS Fuzz Parity, UI Hygiene & Exports

[`scripts/model_audit_harness.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/model_audit_harness.py) runs a shared randomized fuzz suite (default `1,000–2,000+` scenarios with deterministic seeding) across both the Python engine and the browser ES module via Node.js—explicitly sampling fractional tenors (`X.25`/`X.75`), negative-CF regimes, unquantified rules, zero LTC, earmark/covenant toggles, and extreme bounds—and asserts exact recursive equality on **every numeric and text field**, alongside CSV/JSON regeneration and null/sign-reversal sweeps.

- Catches: Python banker's rounding vs. JS `Math.round` drift, subtle string/status divergences between backend and browser, CSV column/value mismatches, and leaked `$0` or fake yield gains in corner states.
- Doesn't catch: shared conceptual bugs coded identically in both Python and JavaScript, or visual CSS/contrast regressions on a real screen.

### Stage 3.5: Fresh-Context Same-Model Code & Assumption Red-Team

Before external review, an isolated subagent with zero memory of building the model reads only the Python engine, JS engine, UI file, `charts.js`, automated audit report, datasets, and raw cached filings to challenge formulas, covenant readings, default assumptions, and UI wording.

- Catches: author-blindness errors such as applying SPV debt-per-MW (`$12.07M`) as total CapEx-per-MW, mixing equity opportunity cost into debt cost, or misreading revolver-counted L/C rules.
- Doesn't catch: blind spots shared within the same model family; this is a pre-screen ahead of Stage 4.

### Stage 4: Blind Cross-Model Full-Source Audit & Human Sign-Off

[`scripts/build_model_redteam_bundle.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/build_model_redteam_bundle.py) packages the full model code (`scripts/` + `js/`, including `charts.js`), deterministic JSON/MD/CSV outputs, the automated invariant and fuzz report, a blank Pass A filing extraction template, blindness-checked instructions (`0` leaked target numbers prior to Pass A), full cached SEC filings and regulatory tariff extracts, input datasets, and a SHA-256 `MANIFEST.json` into a single `.zip` bundle. An independent second model family (such as Claude) runs Pass A (blind filing extraction before opening code or outputs), Pass B (line-by-line engine audit + independent randomized parity fuzzing), and Pass C (output plausibility, simulated UI checks, and practitioner pushback), iterating until **PASS** (`0` Critical, `0` Major).

- Catches: single-model filing omissions, chart/UI data-passing bugs, unquantified state-order changes, fractional-period rounding drift, and overly optimistic defaults lacking market-comp disclosure.
- Doesn't catch: filings omitted from the cached bundle, live pixel/color/mobile layout usability, or investment judgment on whether a project is financeable.

### Stage 5: Progressive-Disclosure UX Standard & Live Browser Usability Gate

Passing Stage 4 proves a model's math matches the filings—not that a first-time reader can grasp the story in 10 seconds. Stage 5 pairs four mechanical harness gates (`check_ui_hygiene_static()` enforcing zero `innerHTML` and a collapsible **60-second quickstart guide drawer**, `check_ui_css_coverage()` exact-boundary CSS verification, live Node DOM export/share click tests, and standalone bundle execution) with the **RegWatch Progressive-Disclosure UX Standard** (collapsible 60-second guide, question-driven presets, above-the-fold Plain-English Verdict card, collapsible bulleted legal caveats, 3–4 primary stress levers with inactive-state explanations, a signature conceptual SVG diagram, and URL-persisted output sub-tabs with sticky ledgers) and a **dedicated live browser UX/UI testing agent** that exercises every control, facility, edge state, Light/Dark theme, and desktop (`1440×900`) + mobile (`390×844`) viewport before shipping.

- Catches: missing CSS rules masked by prefix matching, broken export/share button wiring, raw `snake_case` enum leaks, inconsistent `$M`/`$B` display scaling, "dead" sliders on zero-tail facilities, expiry-vs.-maturity timestamp confusion, lost active tab on URL reload, and mobile header/SVG squishing.
- Doesn't catch: underlying financial-formula errors (already locked in Stage 4) or editorial judgment on which scenarios deserve headline emphasis.

## 3. Live Test Cases — Model #1 & Model #2

### Test Case #1 — Powered-Shell Liquidity Waterfall & L/C Squeeze Model (`v1 → v2.2`)

**Model #1 (`9` SEC issuers, `6` power jurisdictions, `23` cached primary SEC filings):**

- **v1 → v2.0 (Stage 3.5 Fresh-Context Red-Team):** Caught `8` Critical and `10` Major flaws before external review—including `IT MW` vs. `Utility MW` conflation, `$12.07M/MW` debt mislabeled as CapEx, `EUR` notes blended into `USD` ladders, median-of-coupons OID understatement (`50 bps`), equity opportunity cost inside debt cost, Iron Mountain's `$12.3M` revolver-counted L/C rule, Core Scientific's standalone `$500M` L/C facility, and TeraWulf's `$150M` pre-commencement cap.
- **v2.0 → v2.1 (Stage 4 Claude Audit Round 1 — `REVISE`):** Claude's Pass A blind extraction matched every cached filing value, while Pass B/C caught `3` Critical and `12` Major defects: Wisconsin & Oregon showing `$0` collateral despite contested/unquantified state rules, default `Cash DSCR` of `0.84x`, negative-CF sign reversal fabricating a "yield gain," Core Scientific's `$300M` earmarked L/Cs, Ohio's demand-rate proxy, Galaxy's `+122 bps` backtest miss labeled `"consistent"`, and `990 / 4,000` quarter-year tenor rounding divergences.
- **v2.1 → v2.2 (Stage 4 Claude Audit Round 2 — `REVISE`):** `0` Critical remained; Claude caught `4` residual and `9` carried-over Major items: charts and CSV/JSON still leaking `$0` for Wisconsin/Oregon, Core Scientific utilization ignoring the `$300M` earmark (`35.7%` "Sufficient" vs. `95.7%` "Tight"), TeraWulf's `$395M` Kentucky Power claims leaving `$0` free headroom, illustrative `$195/kW-mo` rent needing filed `$116–$125/kW-mo` lease context, and presets inheriting prior edits.
- **v2.2 (Stage 4 Claude Audit Round 3 — `PASS`):** `0` Critical and `0` Major defects; `12,000 / 12,000` independent randomized Python-vs.-JS scenarios matched exactly (numeric and text fields), all CSV/JSON outputs regenerated identically, and `130` simulated UI states rendered cleanly—followed by `3` final minor fixes (`macDowngrade` carryover cleared before sweep/CSV, TeraWulf lease footnote corrected to Note 8, banner wording aligned) shipped in [`4ba4865`](https://github.com/dfriedman/compute-power-regwatch/commit/4ba4865).

### Test Case #2 — GPU SPV Amortization, Contract-Tail & Residual-Value Waterfall (`v1.0 → v1.4 PASS + v1.6 UX`)

**Model #2 (`4` filed 2026 GPU credit facilities: CoreWeave DDTL 5.5 & 4.5, IREN Hardware 3, Nebius Bridge; full `538 KB` Ex. 10.1 credit agreement cached):**

- **v1.0 → v1.1 (Stage 3.5 Fresh-Context Red-Team):** Caught broken `NaN` waterfall SVG coordinates, unpaid-interest cure priority, negative-CFADS double-counting, and an IREN 8-K URL/undisclosed-term fix before external review.
- **v1.1 → v1.4 (Stage 4 Claude Audit Rounds 1–4 — `PASS`):** Because Python and JS shared the same multi-period waterfall logic, Stage 4 independent auditing caught critical stateful bugs parity testing could not see—principal arrears leaking equity distributions, stressed shortfalls distorting break-even GPU rates, DDTL 5.5's `70%` draw cap (`s.4.02(j)`), `s.2.09(b)(iii)/(vi)` renewal resizing (both pro-rata and inverse-order), `s.6.12(b)/s.2.20(e)(i)/(b)` reserve step-down routing through the Available Cash Account, prepayment conservation under energization delay, broken export button arguments, and unstyled alert classes. By v1.4, Claude's independent clean-room rebuild matched every base figure to the penny (`$637.51M` Q12 pre-renewal debt, `$330.62M` pro-rata resize, `$188.89M` HoldCo call, `23,907 / 23,907` exact Python↔JS cases, `0` Critical / `0` Major) and shipped in [`0d76f2a`](https://github.com/dfriedman/compute-power-regwatch/commit/0d76f2a).
- **v1.5 → v1.6 (Stage 5 Progressive-Disclosure Redesign & Live Browser UX Agent Audit):** Redesigned the interface around question-driven presets, an above-the-fold Plain-English Verdict, a 3-Track Mismatch Timeline SVG, 3 primary stress sliders + grouped Advanced Drawer, and URL-persisted sub-tabs—then ran a dedicated browser UX testing agent that surfaced and closed 10 additional P0–P2 usability issues (raw `snake_case` recourse labels, `$M`/`$B` scale mismatch, zero-tail slider & matrix feedback, expiry-vs.-maturity timestamp clarity, sticky Quarterly Ledger headers, prepayment cap write-back, and mobile header/SVG sizing) in [`a31279a`](https://github.com/dfriedman/compute-power-regwatch/commit/a31279a).

## 4. What Remains Human-Owned and How to Run It

Four responsibilities stay outside the harness: deciding which modeling questions matter, verifying whether newer quarterly 10-Qs or unfiled amendments change an issuer's liquidity picture, setting editorial caveats on what an illustrative model does (and does not) claim about financeability, and reviewing live visual presentation in a real browser.

Because RegWatch is a static GitHub Pages site, the harness runs locally via CLI. Both `scripts/model_audit_harness.py` and `scripts/build_model_redteam_bundle.py` use a shared model registry (`MODEL_REGISTRY`) so every future financial model plugs into the same fuzz parity, null-leakage, negative-CF, and Stage 4 packaging gates. Full CLI commands live in [`README.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/README.md#financial-model-verification-harness-cli).

## Reference Links

- [Compute & Power RegWatch](https://dfriedman.github.io/compute-power-regwatch/) · [Live Powered-Shell Model](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=shell_model) · [Source Repository](https://github.com/dfriedman/compute-power-regwatch) · [`README.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/README.md#financial-model-verification-harness-cli)
- [`docs/MODEL_AUDIT_CHECKLIST.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/MODEL_AUDIT_CHECKLIST.md) · [`docs/verification_harness_explainer.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/verification_harness_explainer.md) · [`AGENTS.md`](https://github.com/dfriedman/compute-power-regwatch/blob/main/AGENTS.md)
- [`model_audit_harness.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/model_audit_harness.py) · [`build_model_redteam_bundle.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/build_model_redteam_bundle.py) · [`verify_powered_shell_model.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/verify_powered_shell_model.py) · [`model_powered_shell.py`](https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/model_powered_shell.py) · [`powered_shell_model.js`](https://github.com/dfriedman/compute-power-regwatch/blob/main/js/powered_shell_model.js)
