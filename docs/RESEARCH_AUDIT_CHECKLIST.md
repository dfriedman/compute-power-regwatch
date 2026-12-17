# RegWatch Research Verification Harness & Red-Team Checklist

This document defines the **4-Stage Verification Process** required for every analytical research report, credit memo, or interactive dashboard generated from Compute & Power RegWatch datasets.

---

## The 4-Stage Pipeline

### Stage 1 — Primary-Source Capture & Quote Lock (Mechanical)
1. Every deal or regulatory instrument in the underlying dataset (`data/credit_deals.json`, regulatory dockets) must be read directly from its primary SEC EDGAR filing (including relevant exhibits such as Exhibit 99.1) or official regulatory PDF/order — never solely from secondary summaries.
2. Every populated analytical field (`issue_price`, `tenant_name`, `tenant_rating_disclosed`, `site_locations`, `it_mw`, `utility_mw`, `parent_guarantee`, `min_dscr`, `use_of_proceeds_quote`, special covenants) must carry its exact verbatim supporting passage in `source_quotes`.
3. **Never fill missing fields with defaults:** If a filing omits issue price, tenant identity, MW capacity, or site location, set the field to `null` / `"undisclosed"`. Never assume par (`100%`), a hyperscaler tenant, ERCOT geography, or a specific use of proceeds.
4. Run the mechanical quote auditor before any analysis:
   ```bash
   python scripts/audit_quotes.py --fetch --report-out .cache/filings/quote_audit_report.json
   ```
   **Gate:** Must exit `0` with `100%` of quotes matched verbatim inside the primary filing text.

### Stage 2 — Pure-Code Deterministic Computation (Zero Prose Math)
1. All counts, totals, subtotals, percentages, yields-to-maturity, spread differentials, and collateral calculations must be computed strictly in Python from structured JSON:
   ```bash
   python scripts/analyze_credit_tape.py --out .cache/filings/analysis_packet.json
   ```
2. **Strict currency & unit guards:**
   - Never mix `EUR` and `USD` yields in a single spread span.
   - Never compute YTM when `issue_price` is `null` (display `"issue price not disclosed"`).
   - Never equate `it_mw` (critical IT load) with `utility_mw` (contracted meter demand) or `MVA` (apparent power). Any conversion must display the explicit `PUE` ratio and `power_factor` used.
   - Never classify corporate convertibles, general corporate revolvers, or multi-region facilities as single-site ERCOT project debt.
   - Never compare convertible cash coupons directly to straight-debt yields without explicitly disclosing embedded equity-option value and capped-call cost.

### Stage 3 — Draft Generation with Fact-vs-Hypothesis Separation
1. Every factual number in the report or dashboard must come verbatim from `analysis_packet.json` or a quote verified in `quote_audit_report.json`.
2. **Causal discipline:** Any explanatory claim ("X happened because Y") must either quote the primary source stating Y, or be explicitly labeled **`[Hypothesis]`** or **`[Open Question]`** with competing explanations listed fairly.
3. **Jurisdiction & effective-date discipline:** Before linking a regulatory tariff or order to a financing deal, confirm the deal's `grid_region` matches the regulation's jurisdiction and note the rule's effective date.
4. **No self-certification & no premature byline:**
   - Stamp every model-generated draft prominently: `DRAFT — UNVERIFIED MODEL OUTPUT (PENDING RED-TEAM & AUTHOR REVIEW)`.
   - Never stamp `"Verified"`, `"Primary-Source Verified"`, or `"Confirmed Verbatim"` on a draft unless citing the exact mechanical check run.
   - Do **not** put `By Dave Friedman` on an unreviewed draft; the author adds their byline only after Stage 4 sign-off.

### Stage 4 — Adversarial Second-Model Red-Team & Author Sign-Off
Hand the draft report, `analysis_packet.json`, and `quote_audit_report.json` to an **independent second model** (e.g., Claude) with the exact audit prompt below. Resolve every confirmed issue before publishing or adding a byline.

---

## Copy-Paste Red-Team Audit Prompt (Stage 4)

```markdown
You are acting as an adversarial institutional credit & regulatory red-team auditor.
I am giving you:
1. A draft research memo (`DRAFT — UNVERIFIED MODEL OUTPUT`)
2. Its deterministic `analysis_packet.json`
3. Its mechanical `quote_audit_report.json`

Audit the draft ruthlessly against the primary SEC EDGAR filings and regulatory orders linked in the draft. Check all 8 rules:

1. **Primary-Source Fact Check:** Spot-check issue prices, coupon frequencies, maturities, tenant names, parent guarantees, DSCR covenants, MW figures, and regulatory order/tariff citations against the linked primary filings. Flag any fact not supported by a verbatim quote.
2. **Causal & Explanatory Discipline:** Flag every sentence that asserts "X caused Y" or "spreads compressed because Z" without either a verbatim filing quote or an explicit `[Hypothesis]` / `[Open Question]` label. Check whether covenant/guarantee directionality (tighter vs. looser for lenders) is reversed anywhere.
3. **Zero Silent Defaults:** Flag any undisclosed issue price treated as par, any unnamed tenant called a hyperscaler, any multi-region or corporate facility attributed to a single ISO/RTO, or any general-purpose facility assigned an unsupported use of proceeds.
4. **Code-Only Math Consistency:** Verify every number in prose and tables matches `analysis_packet.json` exactly (issuer count, deal count, subtotals, percentages, yields, spreads).
5. **Jurisdiction & Effective-Date Alignment:** Flag any argument linking a state tariff or future effective date to deals in a different grid footprint or prior period without explicit comparative framing.
6. **Unit & Currency Integrity:** Flag any silent mixing of `IT MW` vs. `utility MW` vs. `MVA`, `$/MW` vs. `$/MVA`, `USD` vs. `EUR` yields, or convertible cash coupons vs. straight-debt yields.
7. **No Unbacked Verification Claims:** Flag any premature "Verified" badges or unsupported superlatives.
8. **Voice & Framing:** Confirm the draft stays clearly marked as a model draft pending author review and does not overclaim beyond the evidence.

Return your findings grouped into:
- Part 1: Factual Errors (with exact filing URL & verbatim correction)
- Part 2: Regulatory / Unit Discrepancies
- Part 3: Unsupported Causal Claims / Framing Issues
- Part 4: Pass / Revise Verdict
```
