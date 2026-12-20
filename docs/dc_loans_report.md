> [!WARNING]
> **DRAFT — UNVERIFIED MODEL OUTPUT.** Drafted from primary 2026 SEC EDGAR filings under the Compute & Power RegWatch 4-Stage Verification Harness; revised following two cross-model Stage 4 audit rounds and awaiting final human sign-off.

# Who Lends to the Powered Shell? Bank Credit, L/C Engines, and Project Bonds Across \$98.1B of Consolidated Debt at Nine Public Data-Center Issuers

**Date:** December 20, 2026 | **Status:** Model Draft | **Live Tracker:** [Compute & Power RegWatch](https://dfriedman.github.io/compute-power-regwatch/)

---

## Executive Summary

At Q3 2026 quarter-end, separately disclosed single-site data-center project loans were \$2.57B (2.6%) of \$98.1B in consolidated debt across nine issuers—or **up to 4.3% (\$4.19B)** including Digital Realty's \$1.62B secured debt line. Snapshots also miss bank flow: developers repaid **\$1.4B** of short-term bridge borrowings before September 30 and drew **\$925M** in November.

1. **IG REITs rely on unsecured bonds (88.5% straight; 91.2% with Digital Realty's \$1.15B exchangeables), though buyouts and subsidiaries bring asset-level debt on-book.** Digital Realty holds \$2.1B in pro-rata unconsolidated secured JV debt (lender undisclosed), while its \$1.62B secured line includes \$726M (fair value) of assumed Carver JV debt and Absa-led Teraco bank loans.
2. **HPC developers use 144A bonds 22-to-1 over multi-year project loans, using banks for L/Cs and short-term bridges.** Across six developers (\$37.5B), 144A bonds are 75% (\$28.1B) versus 3.4% (\$1.28B) in project loans; four of six give completion guarantees. Revolvers (\$2.7B, 90.7% L/C-eligible, 125–225 bps grids) held \$355.8M in L/Cs (Aug 31/Sep 30), with \$3.0B draw gates on \$800M (29.6%).
3. **Paired comparisons expose confounders.** Iron Mountain's Virginia 9 JV loan (no parent guarantee disclosed; `SOFR + 300 bps`) prices +100 bps over guaranteed Term Loan B (`SOFR + 200 bps`), though older Virginia loans priced +50 bps over; at Helios, Deutsche Bank's 3-year loan (`10.63%` Q3 incurred) sits beside 5-year 144A notes (`~10.0%` incurred; `10.00%` YTM) at 2.5x size across different dates and rate bases.

---

## 1. Scope, Basis & Limits

This report examines consolidated debt, revolvers, 364-day bridges, and disclosed unconsolidated JV debt across three REITs (`EQIX`, `DLR`, `IRM`) and six AI/HPC developers (`APLD`, `HUT`, `WULF`, `CIFR`, `CORZ`, `GLXY`) from 21 primary 2026 SEC filings ([Verification Harness](https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/verification_harness_explainer.md)).

**Scope & Limits:** The \$98.1B total is consolidated company debt (including Iron Mountain records debt, Galaxy exchangeables, and developer converts), not pure data-center debt. Figures use gross principal at September 30, 2026 (August 31 for Applied Digital [10-Q](https://www.sec.gov/Archives/edgar/data/1144879/000114487926000059/apld-20260831.htm)<!-- [REG:apld_10q_q1fy27:total_principal] -->) and exclude separately disclosed finance leases (Iron Mountain Note 5 bundles financing leases—\$527.2M FY25 [10-K](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000013/irm-20251231.htm)<!-- [REG:irm_10k_fy25:fy25_leases_breakdown] -->—in its \$819.8M line and carries ~\$9M Term B OID). Open-term crypto lines (Galaxy's \$210.5M trading loans [10-Q](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000112/glxy-20260930.htm)<!-- [REG:glxy_10q_q3_26:trading_loans] -->) are excluded; fixed-maturity term debt (Hut 8's April 2027 \$200M FalconX loan [10-Q](https://www.sec.gov/Archives/edgar/data/1964789/000119312526446146/hut-20260930.htm)<!-- [REG:hut_10q_q3_26:falconx_loan] -->) is retained. Q4 deals and JV debt are segregated; non-USD debt stays in native currency; Equinix aggregate JV debt and private issuers are omitted.

---

## 2. The \$98.1B Consolidated Balance-Sheet Map

| Issuer | Cohort | Gross Debt (\$M) | Corp. Unsec. Notes (\$M) | 144A Project Bonds (\$M) | Single-Site DC Loans (\$M) | Corp. Bank / Rev. Drawn (\$M) | Converts / Exch. (\$M) | Secured / Other (\$M) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `EQIX` | IG REIT | 22,839.0 | 22,820.0 | 0.0 | 0.0 | 5.0 | 0.0 | 14.0 |
| `DLR`† | IG REIT | 19,619.0 | 14,766.0 | 0.0 | 0.0 | 2,080.4 | 1,150.0 | 1,622.5 |
| `IRM`‡ | Hybrid REIT | 18,096.4 | 12,136.2 | 0.0 | 1,283.3 | 3,449.2 | 0.0 | 1,227.8 |
| `APLD`* | HPC Dev | 6,721.6 | 0.0 | 6,090.0 | 0.0 | 140.9 | 450.0 | 40.7 |
| `HUT` | HPC Dev | 7,726.4 | 0.0 | 7,500.0 | 0.0 | 0.0 | 0.0 | 226.4 |
| `WULF` | HPC Dev | 5,725.0 | 0.0 | 3,200.0 | 0.0 | 0.0 | 2,525.0 | 0.0 |
| `CIFR` | HPC Dev | 6,016.3 | 0.0 | 4,543.0 | 0.0 | 0.0 | 1,472.5 | 0.8 |
| `CORZ` | HPC Dev | 4,385.0 | 0.0 | 3,300.0 | 0.0 | 0.0 | 1,085.0 | 0.0 |
| `GLXY` | HPC Dev | 6,937.9 | 0.0 | 3,507.0 | 1,283.4 | 0.0 | 2,147.5 | 0.0 |
| **Total** | **9 Issuers** | **98,066.6** | **49,722.1** | **28,140.0** | **2,566.7** | **5,675.5** | **8,830.0** | **3,132.3** |

*\*Aug 31 (`APLD`); Sep 30 others. †`DLR` segregates \$1,150.0M 1.875% Exchangeables [10-Q](https://www.sec.gov/Archives/edgar/data/1297996/000110465926120710/dlr-20260930x10q.htm)<!-- [REG:dlr_10q_q3_26:exchangeable_notes_2029] -->; Secured/Other holds Carver JV and Teraco debt (upper bound: 4.3% all-9 / 3.8% IG REITs). ‡`IRM` VA lenders undisclosed; Secured = \$819.8M mortgages/leases + \$408.0M A/R. `APLD` Bank = FNBO (\$82.4M) + Texas Capital (\$58.5M). `HUT` Secured = FalconX (\$200.0M) + TZRC (\$26.4M).*

### 2.1 IG REITs: Unsecured Debt, JV Buyouts, and Unconsolidated Entities

Equinix holds \$22.8B of unsecured notes [10-Q](https://www.sec.gov/Archives/edgar/data/1101239/000110123926000180/eqix-20260930.htm)<!-- [REG:eqix_10q_q3_26:senior_notes_total] --> and \$19M of mortgages/loans (0.08%) after retiring its £500M 2022 term loan (\$673M YE25 net carrying value) [10-Q](https://www.sec.gov/Archives/edgar/data/1101239/000110123926000180/eqix-20260930.htm)<!-- [REG:eqix_10q_q3_26:term_loan_gbp] -->.

Digital Realty holds \$14.77B (75.3%) straight unsecured notes and \$1.15B (5.9%) 1.875% exchangeables (2.60% swap-adjusted unsecured average), plus \$1.66B revolvers (3.05%) and \$425M Euro term loans (3.29%); 62.4% of total debt is euro-denominated [10-Q](https://www.sec.gov/Archives/edgar/data/1297996/000110465926120710/dlr-20260930x10q.htm)<!-- [REG:dlr_10q_q3_26:eur_share] -->.

Its \$1.62B (8.3%) secured line (7.61%) includes \$726M (ASC 805-50 fair value) assumed June 30 in buying out its pre-stabilization Carver Dulles 9 and Brickyard JVs [10-Q](https://www.sec.gov/Archives/edgar/data/1297996/000110465926120710/dlr-20260930x10q.htm)<!-- [REG:dlr_10q_q3_26:carver_newly_developed] --> plus Absa-led Teraco bank loans (\$657.3M at 10.15% FY25 [10-K](https://www.sec.gov/Archives/edgar/data/1297996/000110465926015365/dlr-20251231x10k.htm)<!-- [REG:dlr_10k_fy25:secured_breakdown] -->). On December 3, Digital Realty guaranteed Teraco's R19.506B bank facilities: default plus a security trigger (incl. losing Baa3/BBB- at two agencies) enables enforcement; a trigger alone adds security and tighter tests; a trigger or rating loss raises margins [8-K](https://www.sec.gov/Archives/edgar/data/1297996/000119312526492021/d158533d8k.htm)<!-- [REG:dlr_8k_20261209:teraco_trigger_consequences] -->.

- **Digital Realty JVs:** \$3.81B equity (Ascenty, Digital Core REIT, funds) [10-Q](https://www.sec.gov/Archives/edgar/data/1297996/000110465926120710/dlr-20260930x10q.htm)<!-- [REG:dlr_10q_q3_26:jv_equity_total] --> and **\$2.1B** pro-rata unconsolidated secured debt (\$1.9B FY25 [10-K](https://www.sec.gov/Archives/edgar/data/1297996/000110465926015365/dlr-20251231x10k.htm)<!-- [REG:dlr_10k_fy25:fy25_jv_debt] -->; 10.7% of consolidated debt; generally non-recourse; lender undisclosed) [10-Q](https://www.sec.gov/Archives/edgar/data/1297996/000110465926120710/dlr-20260930x10q.htm)<!-- [REG:dlr_10q_q3_26:jv_non_recourse] -->.
- **Equinix JVs:** Aggregate debt undisclosed. VIE equity (\$1,517M) splits between **\$654M xScale VIEs** (\$687M xScale less \$33M non-VIE EMEA 1 [10-Q](https://www.sec.gov/Archives/edgar/data/1101239/000110123926000180/eqix-20260930.htm)<!-- [REG:eqix_10q_q3_26:emea1_non_vie] -->) and **\$847M atNorth** (34% Nordic colocation JV: \$831M 12% preferred, \$16M common) [10-Q](https://www.sec.gov/Archives/edgar/data/1101239/000110123926000180/eqix-20260930.htm)<!-- [REG:eqix_10q_q3_26:atnorth_split] -->. VIE max loss (\$2.56B) splits into **\$2.16B recognized asset exposure** (not JV debt—incl. \$329M net drawn on Equinix's \$392M 10% AMER 2 loan [10-Q](https://www.sec.gov/Archives/edgar/data/1101239/000110123926000180/eqix-20260930.htm)<!-- [REG:eqix_10q_q3_26:amer2_loan_drawn] -->) and **\$397M unrecognized commitments/guarantees** (\$278M equity, \$63M undrawn AMER 2, \$56M max guarantee on EMEA 2's \$492M facility due Oct 2027, \$11M AMER 1 [10-Q](https://www.sec.gov/Archives/edgar/data/1101239/000110123926000180/eqix-20260930.htm)<!-- [REG:eqix_10q_q3_26:amer1_guarantee_alloc] -->).

### 2.2 HPC Developers: 75% 144A Bonds and Parent Support

Across six developers (\$37.5B), **75%** (\$28.1B) sits in 144A SPV bonds (banks named as initial purchasers at Galaxy and Applied Digital) and **20.5%** (\$7.68B) in convertibles/exchangeables (0.00%–3.00%). Multi-year single-site loans represent **3.4%** (\$1.28B; **21.9-to-1**)—solely Galaxy's Helios I loan [10-Q](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000112/glxy-20260930.htm)<!-- [REG:glxy_10q_q3_26:helios1_terms] -->.

**Four of six** developers give SPV completion guarantees—**uncapped** at Galaxy [10-Q](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000112/glxy-20260930.htm)<!-- [REG:glxy_10q_q3_26:helios2_mw_guarantee] --> and Core Scientific [10-Q](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000030/core-20260930.htm)<!-- [REG:corz_10q_q3_26:uncapped_completion_guar] -->, **customary** at Applied Digital (ComputeCo 3 [10-Q](https://www.sec.gov/Archives/edgar/data/1144879/000114487926000059/apld-20260831.htm)<!-- [REG:apld_10q_q1fy27:computeco3_completion_guar] -->) and TeraWulf (Wulf Compute [10-Q](https://www.sec.gov/Archives/edgar/data/1083301/000162828026071671/wulf-20260930.htm)<!-- [REG:wulf_10q_q3_26:wulf_completion_guar] -->). Hut 8 states its notes are not parent-guaranteed [10-Q](https://www.sec.gov/Archives/edgar/data/1964789/000119312526446146/hut-20260930.htm)<!-- [REG:hut_10q_q3_26:river_bend_non_recourse] -->; Cipher's 10-Q is silent. TeraWulf exited Abernathy JV (\$1.3B JV Notes) July 5 [10-Q](https://www.sec.gov/Archives/edgar/data/1083301/000162828026071671/wulf-20260930.htm)<!-- [REG:wulf_10q_q3_26:abernathy_jv_notes] -->; post-Q3, Applied Digital issued \$1.49B of ComputeCo 4 notes (\$989M escrowed pending an "ESA Condition") [8-K](https://www.sec.gov/Archives/edgar/data/1144879/000149315226056589/form8-k.htm)<!-- [REG:apld_8k_20261214:escrow] -->.

<!-- HYPOTHESIS_START -->
> **[Hypothesis — Why 144A Bonds Outscale Multi-Year Project Loans 22-to-1]**  
> Multi-hundred-MW AI campuses need \$1.5B–\$4.25B per SPV and 5-to-16-year fixed schedules matched to hyperscaler leases (e.g., Hut 8's 2042 notes), favoring 144A buyers over bank balance sheets.
<!-- HYPOTHESIS_END -->

---

## 3. L/C-Heavy Bank Revolvers & 364-Day Bridges

Five HPC developers closed or upsized secured revolvers totaling **\$2.7B** post-October (\$2.55B Q3).

| Issuer | Cohort | Commit. (\$M) | L/C Cap. (\$M) | Security | Spread / Grid (bps) | Q3 Cash (\$M) | Q3 L/Cs (\$M) | Key Gate / Covenant |
| :--- | :--- | ---: | ---: | :--- | ---: | ---: | ---: | :--- |
| `EQIX` | IG REIT | 5,500.0 | 1,500.0 | Unsecured | 77.5 (55.5–117.5) | 0.0 | 6.0 | Max 6.50x Net Debt / EBITDA |
| `DLR`† | IG REIT | 4,470.0 | n/d | Unsecured | 77.5 | 1,655.6 | 100.8 | Unencumbered / coverage ratios |
| `IRM` | Hybrid REIT | 2,750.0 | n/d | Secured (Sub Equity) | n/d (5.7% eff.) | 519.5 | 61.3§ | \$12.3M L/Cs vs. revolver |
| `HUT` | HPC Dev | 1,070.0 | 1,070.0 | 1st-Lien Assets | 150–200* | 0.0 | 0.0* | 40% (\$428M) liq. from Mar 31, 2027 |
| `CORZ` | HPC Dev | 600.0 | 500.0 | 1st-Lien Assets | 175.0 | 0.0 | 0.0 | \$150M liq.; \$3.0B gate (cash) |
| `APLD` | HPC Dev | 430.0 | 430.0 | Secured (Loan Parties) | 225.0 | 82.4 | 241.0 | Aug 31: 75.2% util.; sep. \$2.0B daily |
| `WULF` | HPC Dev | 400.0‡ | 400.0‡ | Secured (Parent/Subs) | 175.0 (125–175) | 0.0 | 74.2‖ | Cap \$75M→\$150M; +\$286.7M cash L/Cs |
| `CIFR` | HPC Dev | 200.0 | 50.0 | 1st-Lien Assets | 175.0 (125–175) | 0.0 | 40.6 | 81.2% of \$50M L/C cap; \$3.0B gate |

*\*`HUT` closed Sep 24; initial tier undisclosed; \$3.9M post-Q3 L/Cs. †`DLR` = \$4.2B Global (77.5 bps + 15 bps facility fee) + \$270M Yen (45 bps + 10 bps unused). ‡`WULF` upsized \$250M→\$400M Oct 23. §`IRM` \$61.3M L/Cs (\$12.3M vs. revolver). ‖`WULF` Note 10: \$74.2M; commitments note: \$74.0M (\$360.7M total).*

- **Collateral boundaries and selective market-cap gates.** IG REITs pay **77.5 bps** unsecured plus full-commitment fees (7–20 bps Equinix [8-K](https://www.sec.gov/Archives/edgar/data/1101239/000110123926000148/eqix-20260727.htm)<!-- [REG:eqix_8k_20260729:facility_fee] -->; 15 bps Digital Realty [10-K](https://www.sec.gov/Archives/edgar/data/1297996/000110465926015365/dlr-20251231x10k.htm)<!-- [REG:dlr_10k_fy25:global_facility_fee] -->) on \$4.2B–\$5.5B lines. Developers pay **125–225 bps** across grids (**+47.5 to +147.5 bps**; 175–225 bps initial) plus 25–50 bps unused fees on \$200M–\$1.07B lines. Applied Digital's agreement accommodates separate project-entity financing [8-K](https://www.sec.gov/Archives/edgar/data/1144879/000149315226030333/form8-k.htm)<!-- [REG:apld_8k_20260626:spv_carveout] -->, and ring-fenced SPV assets secure project notes elsewhere; revolver collateral thus excludes ring-fenced SPVs (unquantified), subordinating equity pledges behind SPV debt while still reaching unencumbered parent assets where held (e.g., Hut 8's Bitcoin, Core Scientific's unpledged sites). Cash-draw **\$3.0B market-cap gates** cover \$800M (29.6%: Core Scientific cash [10-Q](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000030/core-20260930.htm)<!-- [REG:corz_10q_q3_26:covenants] --> and Cipher [8-K](https://www.sec.gov/Archives/edgar/data/1819989/000095010326004609/dp244113_8k.htm)<!-- [REG:cifr_8k_20260325:min_market_cap] -->, with a liquidity equity cure [8-K](https://www.sec.gov/Archives/edgar/data/1819989/000095010326004609/dp244113_8k.htm)<!-- [REG:cifr_8k_20260325:equity_cure] -->), exempting Core Scientific's \$500M L/C line. Applied Digital's \$58.5M Texas Capital Bank loan (`SOFR + 275 bps`, 2031) adds a **\$2.0B daily close test**, market-cap-linked liquidity test, and cross-defaults [10-Q](https://www.sec.gov/Archives/edgar/data/1144879/000114487926000059/apld-20260831.htm)<!-- [REG:apld_10q_q1fy27:texas_capital_mkt_cap] -->.
- **L/C-heavy usage—utility collateral where disclosed.** Across \$2.7B, **90.7%** (\$2.45B) is L/C-eligible; revolver L/Cs totaled **\$355.8M** (>4x \$82.4M cash; Aug 31/Sep 30 mixed). Utility purpose is disclosed at TeraWulf—**\$360.7M** per commitments note (\$74.0M revolver / \$74.2M Note 10, plus \$286.7M cash-collateralized by \$295.3M restricted cash for Kentucky Power ESA/LOA [10-Q](https://www.sec.gov/Archives/edgar/data/1083301/000162828026071671/wulf-20260930.htm)<!-- [REG:wulf_10q_q3_26:lcs_commit_note] -->)—and Core Scientific (closed Aug 25 targeting ~\$300M escrow release [10-Q](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000030/core-20260930.htm)<!-- [REG:corz_10q_q3_26:escrow_release_target] -->). Applied Digital (\$241.0M L/Cs, 75.2% util. [10-Q](https://www.sec.gov/Archives/edgar/data/1144879/000114487926000059/apld-20260831.htm)<!-- [REG:apld_10q_q1fy27:revolver_lcs_drawn] -->) and Cipher (\$40.6M = 81.2% of \$50M L/C sublimit [10-Q](https://www.sec.gov/Archives/edgar/data/1819989/000181998926000050/cifr-20260930.htm)<!-- [REG:cifr_10q_q3_26:revolver_cap_lc] -->) do not state purpose. REIT L/C usage is minimal (`EQIX` 0.11%; `DLR` 2.26%).
- **364-day bridges: \$1.4B repaid pre-Q3; parent guarantees at APLD and CORZ (Nov), parent covenants at WULF.**

| Issuer | 2026 364-Day Facility | Commit. (\$M) | Spread (bps) | Parent Support & Status | Loss (\$M) |
| :--- | :--- | ---: | :--- | :--- | ---: |
| `WULF` | MS Hawesville Bridge (Mar 13) | 500.0 | SOFR + 275 | Parent liq./neg. covenants (no guar.); \$100M repaid Apr 16 | 7.1 |
| `CORZ` | Mar Term Loan Facility | 1,000.0 | SOFR + 250 | Guarantors undisclosed; \$1.0B drawn, repaid May 2026 | 5.4 |
| `APLD` | ComputeCo 3 Bridge (unnamed) | n/d* | SOFR + 275 | Parent-guaranteed; \$300M repaid Jun via notes | n/d |
| `CORZ` | MS Step-Up Bridge (Nov 23) | 1,125.0 | SOFR + 350→475 | Full parent guar./lien; \$925M drawn post-Q3 | n/a |

*\*`APLD` had \$300M drawn May 31 and \$0 Aug 31 [10-Q](https://www.sec.gov/Archives/edgar/data/1144879/000114487926000059/apld-20260831.htm)<!-- [REG:apld_10q_q1fy27:bridge_parent_guar] -->; repaid a Nov 20 bridge via ComputeCo 4 [8-K](https://www.sec.gov/Archives/edgar/data/1144879/000149315226056589/form8-k.htm)<!-- [REG:apld_8k_20261214:bridge_repay] -->.*

Both bridges with disclosed guarantors (`APLD` ComputeCo 3, `CORZ` Nov 23) carry parent guarantees. TeraWulf's March 13 Morgan Stanley bridge bound parent to \$100M liquidity (incl. proceeds [8-K](https://www.sec.gov/Archives/edgar/data/1083301/000095014226000720/eh260751501_8k.htm)<!-- [REG:wulf_8k_20260316:bridge_liquidity] -->) and negative covenants (no guarantee/lien disclosed), booking a \$7.1M loss on \$7.3M fees in 34 days (payoff unlinked [10-Q](https://www.sec.gov/Archives/edgar/data/1083301/000162828026071671/wulf-20260930.htm)<!-- [REG:wulf_10q_q3_26:bridge_repaid] -->). Core Scientific's March facility (guarantors undisclosed) was fully drawn at \$1.0B per MD&A [10-Q](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000030/core-20260930.htm)<!-- [REG:corz_10q_q3_26:mar2026_bridge_full_draw] --> and repaid in May (\$5.4M loss). Its November bridge adds a parent guarantee and first lien [8-K](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000033/core-20261123.htm)<!-- [REG:corz_8k_20261130:bridge_parent_recourse] -->, a **100% cash sweep** (sales, debt, termination fees [8-K](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000033/core-20261123.htm)<!-- [REG:corz_8k_20261130:bridge_sweep] -->), a **50% Pecos cap** [8-K](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000033/core-20261123.htm)<!-- [REG:corz_8k_20261130:bridge_pecos_cap] -->, step-ups to `SOFR + 475 bps`, and up to **\$15.19M** in fees plus delayed syndication fees [8-K](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000033/core-20261123.htm)<!-- [REG:corz_8k_20261130:bridge_fees] -->.

---

## 4. Two Paired Comparisons: Project Loans vs. Corporate Debt & 144A Bonds

| Instrument (`IRM` / `GLXY`) | Scope | Size (\$M) | Maturity | Rate / Cost | Structural Terms |
| :--- | :--- | ---: | :--- | :--- | :--- |
| `IRM` Virginia 9 Loan | Northern VA JV | 298.0* | Jun 2029 (+2×1y) | SOFR + 300 bps (6.9% eff.) | 90 bps undrawn; SPV lien (no guar. disclosed) |
| `IRM` USD Term Loan B | Corp. Secured | 2,007.0 | Jan 2031 | SOFR + 200 bps | Sub-guaranteed Credit Agreement |
| `IRM` Virginia 3 / 4–5 | Northern VA SPV | 433.0 / 208.2 | 2031 / 2030 | 6.3% wtd. avg. / 5.60% fixed | VA 3 refi'd 6.2% loan; VA 4/5 fixed |
| `IRM` Corp. Senior Notes | Corporate Unsec. | 1,500.0 | Jan 2035 (8.6 yr) | 6.250% fixed (par) | Unsecured; sub. to Credit Agmt |
| `GLXY` Helios I Loan (DB) | Dickens Co., TX | 1,400.0† | Aug 2028 (3 yr) | SOFR + 475 bps (10.63% Q3)‡ | 1.40x DSCR; 80% LTC; comp. guar. |
| `GLXY` Helios II Notes | Dickens Co., TX | 3,507.0 | Aug 2031 (5 yr) | 9.875% (~10.0% Q3‡; 10.00% YTM) | 99.500% OID; 260 MW IT; uncapped guar. |

*\*\$138.6M drawn Q3; VA lenders undisclosed. †Closed Aug 15, 2025; \$1,283.4M Q3. ‡Annualized Q3 incurred interest (\$34.1M ÷ \$1,283.4M × 4 Helios I; \$62.0M ÷ \$3,507M over 65–64d = 9.93%–10.08% Helios II).*

**Iron Mountain (JV SPV Loans vs. Corporate Credit):** Iron Mountain holds **\$1.28B** (7.1%) across five Northern Virginia SPVs (lenders undisclosed; Virginia 3 is mortgage/mezzanine [10-Q](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000084/irm-20260930.htm)<!-- [REG:irm_10q_q3_26:va3_2031_terms] -->). Virginia 9 (`SOFR + 300 bps`, 6.9%, 90 bps undrawn [10-Q](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000084/irm-20260930.htm)<!-- [REG:irm_10q_q3_26:va9_terms] -->) sits **+100 bps** over USD secured Term Loan B (`SOFR + 200 bps`, due January 31, 2031 [10-K](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000013/irm-20251231.htm)<!-- [REG:irm_10k_fy25:tlb_maturity] -->), +125 bps over Term Loan A (`SOFR + 175 bps`), and +65 bps over 8.6-year 6.25% unsecured notes [8-K](https://www.sec.gov/Archives/edgar/data/1020569/000110465926078307/tm2618739d1_8k.htm)<!-- [REG:irm_8k_20260626:notes_issuance] --> (post-Q3 €900M EUR Term B: `EURIBOR + 250 bps` [8-K](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000090/irm-20261202.htm)<!-- [REG:irm_8k_20261202:eur_term_b] -->). **Confounders:** Virginia 9 is a JV SPV loan (\$49.9M NCI [10-Q](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000084/irm-20260930.htm)<!-- [REG:irm_10q_q3_26:va9_jv_nci] -->) with no parent guarantee disclosed, compared to guaranteed corporate debt across dates and tenors. Virginia 7 and prior Virginia 3 (`SOFR + 250 bps`, **6.2%** YE25 [10-K](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000013/irm-20251231.htm)<!-- [REG:irm_10k_fy25:va3_prior_rate] -->) priced only **+50 bps** over Term Loan B (Virginia 6: `SOFR + 275 bps`); Virginia 3's \$433M refinancing priced at **6.3%** (fixed/floating undisclosed)—no tighter than 6.2%—while Virginia 4/5 due 2030 is **5.60% fixed** [10-K](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000013/irm-20251231.htm)<!-- [REG:irm_10k_fy25:va45_terms] -->.

**Galaxy Digital (Bank Loan vs. 144A Bond):** Serving two 15-year CoreWeave leases (**April 2025** Helios I [10-Q](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000112/glxy-20260930.htm)<!-- [REG:glxy_10q_q3_26:coreweave_tenant] -->; **August 8, 2025** Helios II [8-K](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000079/glxy-20260728.htm)<!-- [REG:glxy_8k_20260728:helios2_lease_date] -->), Deutsche Bank's \$1.4B 3-year Helios I loan (`SOFR + 475 bps`, 2.5% floor = 7.25% min, **1.40x DSCR**, **80% LTC** [10-Q](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000112/glxy-20260930.htm)<!-- [REG:glxy_10q_q3_26:helios1_covenants] -->) recorded **\$34.1M Q3 interest incurred** (**10.63%** annualized on period-end principal [10-Q](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000112/glxy-20260930.htm)<!-- [REG:glxy_10q_q3_26:helios1_q3_interest] -->). Helios II (260 MW IT / 400 MW utility) raised \$3.5B in 5-year notes at 9.875% (99.500% OID = **10.00% YTM** [8-K](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000079/glxy-20260728.htm)<!-- [REG:glxy_8k_20260728:exact_principal] -->) and incurred **\$62.0M** from July 28 to September 30 (**9.93%–10.08%** annualized [10-Q](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000112/glxy-20260930.htm)<!-- [REG:glxy_10q_q3_26:helios2_q3_interest] -->). **Confounders:** priced 11 months apart across floating vs. fixed bases and separate leases; filings do not split incurred cost into coupon vs. fee/hedge items.

<!-- HYPOTHESIS_START -->
> **[Hypothesis — The Helios I vs. Helios II Trade-Off]**  
> On like-for-like Q3 incurred interest (10.63% vs. ~10.0%), Deutsche Bank's floating loan ran slightly above the 144A notes while capping size at \$1.4B, shortening maturity to 3 years, and enforcing 80% LTC and 1.40x DSCR tests—whereas 144A notes unlocked 2.5x scale (\$3.5B) and 5-year fixed duration with no LTC test disclosed.
<!-- HYPOTHESIS_END -->

---

## 5. Credit Diligence Checklist

Complementing [Report 03](https://dfriedman.github.io/compute-power-regwatch/reports/gpu-debt-useful-life.html), five checks target public data-center bank risk:

1. **Request JV maturity ladders and buyout triggers.** Buyouts (like Digital Realty's \$726M Carver deal) pull JV debt on-book; split Equinix's \$654M xScale VIEs from \$847M atNorth and track \$397M unrecognized commitments.
2. **Audit total L/Cs, including cash-collateralized lines.** Applied Digital's \$241.0M L/Cs drove 75.2% utilization; TeraWulf posted \$286.7M cash-collateralized Kentucky Power L/Cs outside its cap.
3. **Map parent guarantees and collateral carve-outs.** Four of six developers give SPV completion guarantees, two bridges (`APLD`, `CORZ` Nov) carry parent guarantees, and revolvers exclude ring-fenced SPVs; separate \$3.0B draw gates (`CORZ`, `CIFR`) from Applied Digital's \$2.0B daily close test (with cross-defaults).
4. **Price bridge churn and sweeps.** Fee write-offs (\$7.1M TeraWulf), step-ups (`SOFR + 475 bps`), \$15.19M fees, and 100% cash sweeps at Core Scientific penalize delayed takeouts.
5. **Match recourse, JV structure, and interest basis.** Adjust for VA9 (no parent guarantee disclosed) vs. guaranteed corporate debt at Iron Mountain, and compare incurred interest to incurred interest at Helios rather than mixing GAAP cost with YTM.

---

## Appendix: Primary SEC Filings

All 21 audited filings (`172/172` verbatim quotes, `256/256` value checks—*mechanical match only; excludes classification/meaning*) are tracked on [RegWatch](https://dfriedman.github.io/compute-power-regwatch/): `EQIX` ([10-Q](https://www.sec.gov/Archives/edgar/data/1101239/000110123926000180/eqix-20260930.htm), [8-K](https://www.sec.gov/Archives/edgar/data/1101239/000110123926000148/eqix-20260727.htm)); `DLR` ([10-Q](https://www.sec.gov/Archives/edgar/data/1297996/000110465926120710/dlr-20260930x10q.htm), [10-K](https://www.sec.gov/Archives/edgar/data/1297996/000110465926015365/dlr-20251231x10k.htm), [8-K](https://www.sec.gov/Archives/edgar/data/1297996/000119312526492021/d158533d8k.htm)); `IRM` ([10-Q](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000084/irm-20260930.htm), [10-K](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000013/irm-20251231.htm), [Jun 8-K](https://www.sec.gov/Archives/edgar/data/1020569/000110465926078307/tm2618739d1_8k.htm), [Dec 8-K](https://www.sec.gov/Archives/edgar/data/1020569/000102056926000090/irm-20261202.htm)); `APLD` ([10-Q](https://www.sec.gov/Archives/edgar/data/1144879/000114487926000059/apld-20260831.htm), [Jun 8-K](https://www.sec.gov/Archives/edgar/data/1144879/000149315226030333/form8-k.htm), [Dec 8-K](https://www.sec.gov/Archives/edgar/data/1144879/000149315226056589/form8-k.htm)); `HUT` ([10-Q](https://www.sec.gov/Archives/edgar/data/1964789/000119312526446146/hut-20260930.htm)); `WULF` ([Mar 8-K](https://www.sec.gov/Archives/edgar/data/1083301/000095014226000720/eh260751501_8k.htm), [10-Q](https://www.sec.gov/Archives/edgar/data/1083301/000162828026071671/wulf-20260930.htm)); `CIFR` ([10-Q](https://www.sec.gov/Archives/edgar/data/1819989/000181998926000050/cifr-20260930.htm), [8-K](https://www.sec.gov/Archives/edgar/data/1819989/000095010326004609/dp244113_8k.htm)); `CORZ` ([10-Q](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000030/core-20260930.htm), [8-K](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000033/core-20261123.htm)); `GLXY` ([10-Q](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000112/glxy-20260930.htm), [8-K](https://www.sec.gov/Archives/edgar/data/1859392/000185939226000079/glxy-20260728.htm)).
