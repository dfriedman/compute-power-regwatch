# User Guide: Powered-Shell Liquidity Waterfall & L/C Squeeze Model

**Live Interactive Tool:** [Compute & Power RegWatch — Powered-Shell Model](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=shell_model)  
**Verification Methodology:** [`docs/model_verification_harness_explainer.md`](model_verification_harness_explainer.md) · [`docs/MODEL_AUDIT_CHECKLIST.md`](MODEL_AUDIT_CHECKLIST.md)

---

## 1. What This Model Does (In 30 Seconds)

Before a utility builds transmission and substations for a large AI data center, new post-2026 tariffs (in Virginia, Texas, Ohio, Oregon, Wisconsin, and Great Britain) require the developer to post **`$50M–$300M+` in upfront collateral**—usually as bank Letters of Credit (L/Cs) or cash.

Investment-grade data-center REITs (like Equinix or Digital Realty) have multi-billion-dollar unsecured revolvers and qualify for lower IG collateral tiers. Sub-investment-grade HPC developers (like Applied Digital, Core Scientific, Cipher, Hut 8, TeraWulf, or Galaxy) have much smaller secured revolvers—often with pre-commencement caps, earmarked L/Cs, or no corporate revolver at all.

This model answers four practical questions for any of **9 public data-center issuers** across **6 power grids**:

1. **How big is the utility's collateral bill?** (Sized on *gross utility MW*, not just IT load.)
2. **Can the issuer's actual SEC-filed bank revolver absorb it?** (Or at what campus size does its L/C headroom hit a wall, forcing upfront cash?)
3. **What does the permanent financing stack look like?** (Comparing 2026 USD 144A project bonds vs. bank construction loans, including 364-day bridge loans and post-closing construction escrows.)
4. **How much does the collateral + financing friction cut into project debt coverage and equity yield?**

```mermaid
flowchart LR
    A["1. Campus Load<br/>IT MW × PUE = Gross Utility MW"] --> B["2. Utility Tariff Bill<br/>Mandated L/C + Cash Collateral"]
    B --> C["3. Bank Revolver Waterfall<br/>SEC L/C Headroom -> Overflow to Cash"]
    C --> D["4. Bridge-to-144A Pro Forma<br/>All-In Debt Cost, DSCR & Equity Yield"]
```

---

## 2. 60-Second Quickstart (Try These 3 Clicks First)

If you are visiting for the first time, ignore the *Advanced Assumptions* drawer and try these three steps:

1. **Click Preset #1 (`APLD builds 150 IT MW in Dominion VA`)** at the top of the page.
   - Watch the top 4 KPI cards: Dominion Virginia requires **`$296.1M`** in collateral for a 150 IT MW (`187.5` gross utility MW) non-IG campus. Applied Digital has **`$106.6M`** of remaining L/C headroom on its revolver, so its revolver maxes out at **`54.0 IT MW`**, forcing **`$189.4M` of upfront cash** and shaving **`171 bps`** off Year-1 equity yield.
2. **Change *Public Issuer* from `APLD` to `EQIX` (Equinix).**
   - Same 150 IT MW campus, same Virginia grid—completely different world. As an IG REIT, Equinix's collateral drops to **`$88.8M`** against **`$1.49B`** of L/C headroom (`6.3%` utilized, **`$0` cash**).
3. **Click Preset #3 (`CORZ tests 200 util. MW Ohio`)** and toggle **Revolver Headroom Basis**.
   - Under **Pre-Commencement Cap & Earmark-Adjusted** (the realistic default), Core Scientific's `$500M` L/C facility has `~$300M` earmarked to replace existing utility escrows, leaving **`$200.0M`** net headroom—so AEP Ohio's `$178.7M` bill pushes facility utilization to **`95.7%` (`Tight`)**. Toggle to **Headline** to see why reading only headline revolver totals hides the squeeze.

---

## 3. Start Here: The 4 Main Controls

You only need four controls to run almost any scenario:

| Control | What It Does | Tip for First-Time Users |
|---|---|---|
| **Public Issuer (SEC 10-Q Baseline)** | Loads that company's Q3 2026 bank revolver commitment, L/C sublimit or standalone L/C facility, already-issued L/Cs, caps, and spreads. | Includes 3 REITs (`EQIX`, `DLR`, `IRM`) and 6 HPC developers (`APLD`, `CIFR`, `CORZ`, `GLXY`, `HUT`, `WULF`). |
| **Utility Tariff Jurisdiction** | Applies the real tariff collateral formula for one of 6 grids: Dominion VA, ERCOT TX, AEP Ohio, Oregon PGE, Wisconsin We Energies, or UK Ofgem. | Wisconsin and Oregon require security without a published dollar formula, so the model reports **`Unquantified`** (never a fake `$0`). |
| **Critical IT Load (MW)** | Sets the data-center IT capacity you want to build (`10–1,000 IT MW`). | **Key distinction:** CapEx and NNN lease rent scale on **Critical IT MW**, while utility tariffs scale on **Gross Utility MW = IT MW × PUE** (shown right underneath the slider). |
| **Revolver Headroom Basis & Takeout Path** | Switches between **Pre-Commencement Cap & Earmark-Adjusted** vs. **Headline** L/C room, and selects which USD 2026 debt benchmark refinances the build. | Keep **Pre-Commencement Cap & Earmark-Adjusted** on for realistic pre-stabilization stress testing. |

---

## 4. What Is Filed From Primary Sources vs. What Is Adjustable

The model deliberately separates **filed facts** from **user-tunable assumptions** so you always know what comes from SEC EDGAR / tariff PDFs versus illustrative inputs:

| Category | Filed From Primary Sources (SEC 10-Q / 8-K & Tariffs) | User-Adjustable Defaults (Illustrative — Edit Anytime) |
|---|---|---|
| **Issuer Liquidity** | Revolver commitments, L/C sublimits, Q3 draws & L/Cs, pre-commencement caps (`WULF $150M`), committed claims (`WULF $395.3M` KY Power), earmarked L/Cs (`CORZ ~$300M`), standalone facilities, and spread grids. | Cash collateralization ratio (`100%`), L/C fronting fee (`25 bps` default), cash opportunity cost, and deposit interest yield. |
| **Utility Tariffs** | Statutory/filed collateral rules, MW thresholds, IG vs. non-IG multipliers, and MAC downgrade triggers across 6 grids. | Site PUE (`1.25`), power factor (`0.95`), Ohio demand-charge proxy (`$30/MWh`), ERCOT upgrade/CIAC dollar estimates, and UK DCCF `%`. |
| **Debt Benchmarks** | **USD-only** 2026 144A SPV wide/tight medians (computed as median of per-deal YTMs; EUR notes excluded) and bank construction loan SOFR floor (`2.5%`). | Custom coupon/OID, project LTC (`75%`), SPV amortization (`3.5%/yr`), bridge share/months, and construction escrow holdback `%`. |
| **Project Economics** | Legacy WULF filed lease rents (`~$116–$125/kW-mo`, Q3 10-Q Note 8) are disclosed in the footnotes for comparison. | CapEx (`$16M/IT MW`), NNN rent (`$195/IT kW-mo`, calibrated for `~1.16x` illustrative Cash DSCR at `$16M/MW`), and EBITDA margin (`90%`). |

---

## 5. How to Read Every Output Panel

### A. Status Banner & Top 4 KPI Cards
- **Status Banner:** Summarizes the headline verdict in one sentence—whether the issuer's revolver absorbs the bill (`Sufficient`), nears exhaustion (`Tight` at `>=80%` utilization), breaks (`Exhausted` / `Cash Wall`), has `No Revolver` (`GLXY`), or faces an `Unquantified` state rule (`WI` / `OR`).
- **Card 1 — Utility Collateral Required:** Total upfront security demanded by the utility, split into L/C-eligible collateral vs. mandatory cash (such as ERCOT CIAC).
- **Card 2 — Active L/C Headroom & Max IT MW:** Available L/C capacity on the selected basis, plus **Max IT MW Before L/C Wall**—the exact maximum campus size this issuer can sign in this grid before running out of L/C room.
- **Card 3 — Upfront Cash Required:** Mandatory cash plus any L/C overflow that must be funded in cash (with the annual L/C fee + net cash deposit carry beneath it).
- **Card 4 — All-In Debt Cost & Yr-1 Equity Yield:** Effective financing cost (straight-line approximation of semi-annual bond YTM + amortized bridge/escrow carry + L/C fees) alongside stabilized **Cash DSCR** and **Year-1 Cash-on-Cost Equity Yield**.

### B. Visual Charts
1. **L/C Liquidity Waterfall:** Shows the collateral bill stepping down against revolver L/C absorption into either remaining green **Buffer Left** or red **Cash Overflow**. (Automatically displays an unquantified notice for Wisconsin and Oregon rather than plotting fake `$0` bars.)
2. **All-9-Issuer L/C Headroom vs. Collateral Bill:** Side-by-side comparison showing how every tracked REIT and developer stacks up against the exact same campus collateral requirement.

### C. Bridge-to-144A Takeout Comparison Table
Compares all four USD debt paths side-by-side (`HPC SPV 144A Wide`, `HPC SPV 144A Tight`, `Bank Construction Loan`, and `IG REIT Unsecured`).
- **Why does `IG REIT Unsecured` say `N/A (Ref.)` for Collateral Drag?** It is a cross-cohort benchmark showing what an investment-grade REIT pays in the corporate bond market; it does *not* inherit an active sub-IG developer's L/C cash wall.
- **NOI / Int. vs. Cash DSCR:** `NOI / Int.` measures interest-only coverage; **Cash DSCR** also deducts mandatory SPV principal amortization (`3.5%/yr` default) and bank L/C fees.

### D. All-9-Issuer L/C Squeeze League Table
Ranks all 9 tracked issuers for your active campus size and grid.
- **Interactive tip:** Click any ticker (`EQIX`, `APLD`, `CORZ`, `WULF`, etc.) in the leftmost column to immediately switch the entire model to that issuer.

### E. Special Labels You May Encounter
- **`Unquantified` (Wisconsin & Oregon):** Both states impose security obligations whose dollar formulas are contested or not publicly codified. The model intentionally emits `null` rather than guessing `$0`.
- **`N/A (DSCR < 1.0x)` (Equity Yield / Collateral Drag):** If you lower rent or raise debt cost until levered cash flow turns negative (`Cash DSCR < 1.0x`), adding locked-up cash would mathematically shrink a negative percentage and create a fake "yield gain." The model suppresses post-collateral yield and yield drag whenever pre-collateral cash flow is `<= 0`.
- **`No Revolver` (Galaxy Digital):** Galaxy has no disclosed corporate bank L/C revolver in the tracked Q3 2026 filings, so 100% of utility collateral falls directly to cash or project-level support.

---

## 6. Worked Example: 150 IT MW in Dominion Virginia

Suppose two companies—**Applied Digital (`APLD`)** and **Equinix (`EQIX`)**—each want to build a **150 IT MW** campus (`187.5` gross utility MW at `1.25` PUE) in Dominion Virginia (`PUR-2025-00058` / GS-5):

| Metric | Applied Digital (`APLD` · Non-IG) | Equinix (`EQIX` · IG REIT) |
|---|---|---|
| **Gross Utility Load (`150 × 1.25`)** | `187.5 MW` (`197.4 MVA` @ `0.95` PF) | `187.5 MW` (`197.4 MVA` @ `0.95` PF) |
| **Dominion VA Collateral Bill** | **`$296.1M`** (`$1.5M/MVA` non-IG tier) | **`$88.8M`** (`$450k/MVA` IG tier) |
| **Active Revolver L/C Headroom** | `$106.6M` (net of Q3 draws/L/Cs) | `$1,494.0M` (`$1.5B` sublimit) |
| **Revolver L/C Utilized** | `100.0%` (`Exhausted`) | `6.3%` (`Sufficient`) |
| **Upfront Cash Overflow** | **`$189.4M`** | **`$0`** |
| **Max IT MW Before L/C Wall** | **`54.0 IT MW`** | **`2,000+ IT MW`** |
| **Year-1 Equity Yield Drag** | **`-171 bps`** | **`-12 bps`** |

Now try toggling **`IG MAC Downgrade Shock`** on while viewing `EQIX`: Equinix's collateral jumps immediately from `$88.8M` to `$296.1M` (`+$207.2M` call)—still easily absorbed by its `$1.50B` L/C sublimit (`20.1%` utilized).

---

## 7. Exporting, Sharing & Running in Python

- **Share scenario:** Copies a direct URL encoding your exact issuer, grid, MW, and slider settings so someone else opens the identical view.
- **Export 9-Issuer CSV / Export Model JSON:** Downloads the full 9-issuer sweep table or complete model output packet directly from your browser.
- **Standalone Python 3.11 CLI (exact parity with the browser engine):**
  ```bash
  # Run default APLD 150 IT MW Dominion VA model and print Markdown summary
  python scripts/model_powered_shell.py --ticker APLD --jurisdiction va_dominion --it-mw 150 --format md

  # Run full 4-stage model audit + 2,000 randomized Python <-> JS parity scenarios
  python scripts/model_audit_harness.py --model powered_shell --fuzz 2000
  ```

---

## 8. Scope & Limits

- **Analytical tool only — not investment, credit, or legal advice.** Passing internal consistency and cross-model audits confirms the math and filing links are honest; it is *not* a claim that a default project is financeable. (For example, on Galaxy's filed Helios II bond terms, the illustrative default rent yields `1.03x` Cash DSCR, and on TeraWulf's filed legacy lease rents it drops to `~0.7x` at `$16M/IT MW`.)
- **Quarterly 10-Q coverage:** Full Q3 2026 Form 10-Q debt/commitment notes were cross-checked directly for `IRM`, `HUT`, and `WULF`; other issuers reflect tracked Form 8-K credit agreements plus Q3 balance-sheet tables compiled in `data/dc_loans_comps.json`. Always verify live covenant headroom against the latest SEC filings linked in each table.
