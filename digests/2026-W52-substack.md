# Compute & Power Monday Institutional Brief (2026-W52)

*Week of 2026-12-20 to 2026-12-27 · 4-minute desk brief across primary power tariffs, GPU compute markets & AI infrastructure credit.*

---

## 1. The Lead: What Actually Mattered This Week

The end of the year is fast approaching. There have been no new SEC AI-infrastructure credit filings over the holiday week—and regulatory activity slowed to a trickle after Dec. 23—but five binding deadlines hit before people are back at their desks on Jan. 8:

- **Dec. 28 (FERC):** Comment deadline on [PJM Transmission Owners' large-load cost-allocation amendment](https://dfriedman.github.io/compute-power-regwatch/#dockets/ferc-er27-520-pjm-tos-cost-allocation) (`ER27-520-001`) — intersects **$8.63B** of tracked credit (`CORZ, DLR, EQIX, IRM, WULF`).
- **Dec. 31 (BIS):** [Approved Integrated Circuit (IC) Designer application deadline](https://dfriedman.github.io/compute-power-regwatch/#dockets/bis-2026-approved-ic-designer-deadline) (`91 FR 17851`) — intersects **$24.00B** (`CRWV, IREN, NBIS`).
- **Jan. 1 (VA SCC):** [Dominion Virginia's GS-5 rate class and Section XXVII $1.5M/MVA collateral rules](https://dfriedman.github.io/compute-power-regwatch/#dockets/va-scc-pur-2025-00058-dominion-gs5) take legal effect (**$8.63B** tape; [model in Collateral Calculator](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=calculator)).
- **Jan. 1 (Germany):** [EnEfG § 11(5) 100% renewable electricity balance mandate](https://dfriedman.github.io/compute-power-regwatch/#dockets/eu-de-enefg-data-centre-mandates) takes effect for data centers (**$2.10B** tape: `DLR, EQIX, IRM`).
- **Jan. 8 (CFTC):** [Review window ends for NYMEX / Silicon Data GPU futures](https://dfriedman.github.io/compute-power-regwatch/#dockets/cftc-nymex-silicon-data-gpu-futures) — directly relevant to how neoclouds and lenders price GPU re-rental risk (**$24.00B** tape; [full RegWatch report](https://dfriedman.github.io/compute-power-regwatch/reports/nymex-jan8-cftc-gpu-futures.html)).

## 2. Filing (or Clause) of the Week

### CoreWeave DDTL 5.5 (`Exhibit 10.1`, Section 2.09(b)(iii)): Where Re-Rental Risk Hits HoldCo First

First-lien GPU SPV loans tend to trade near par while their initial customer contracts are running—across 11 tracked BDCs as of Q3 2026, CoreWeave's DDTL 5.5 still marks between **100.0% and 101.4%**. The harder credit test arrives when the first contract expires and the hardware has to be re-leased into a spot or term market two or three years older.

CoreWeave's **$2.6B DDTL 5.5** (SOFR + 550 bps, maturing Sept. 1, 2031) is the clearest public example of that gap. Unlike earlier matched-term facilities, CoreWeave disclosed an average customer contract length of roughly **three years** against a **five-year** loan—explicitly asking lenders to underwrite a **~2-year re-contracting tail** (with 54 monthly payments running Feb. 2027–Jul. 2031 per the Q3 10-Q; exact Schedule 2.08 percentages and contract end dates are omitted from the filed exhibit).

**Section 2.09(b)(iii)** of the [filed credit agreement](https://www.sec.gov/Archives/edgar/data/1769628/000176962826000357/ex101creditagreement.htm) spells out the mechanism when a contract rolls off: the borrower must renew or replace it (minimum 6-month replacement tenor) by a redacted Renewal Deadline at rates that keep **Projected DSCR ≥ 1.35x** and **Projected Contract Value Ratio ≥ 2.40x**. Miss either test, and the borrower must **prepay enough principal within five business days** to cure both ratios. Crucially, unlike CoreWeave's December DDTL 4.5 (SOFR + 300 bps, "bad acts" only), DDTL 5.5 carries an **unconditional CoreWeave, Inc. parent guarantee**. Weak re-rent pricing therefore shows up as a cash call on the parent—where unsecured HoldCo debt already marks at **85.1%**—long before the SPV loan mark looks impaired.

| Clause / Metric | CoreWeave DDTL 5.5 (Aug. 2026) | CoreWeave DDTL 4.5 (Dec. 2026) |
| --- | --- | --- |
| **Size & Pricing** | $2.60B · Term SOFR + 550 bps | $4.35B · Daily SOFR + 300 bps |
| **Maturity vs. Contracts** | ~5 yrs (Sep. 2031) vs. ~3 yrs avg (~2-yr tail) | 6 yrs (Dec. 2032) · Contract term not disclosed |
| **Re-Contracting Cure** | **1.35x** Projected DSCR & **2.40x** CVR; **5-bus.-day** mandatory prepayment | **1.15x** 3-mo trailing DSCR (full agreement not filed) |
| **Cash Trap / Floor** | Trap < 2.40x CVR (sweep after 3 mos); **$1.3B** min DDTL balance before SPV distributions | Not disclosed in 8-K |
| **Parent Recourse** | **Unconditional CoreWeave, Inc. guarantee & pledge** | Limited recourse ("bad acts" only) |

*Explore the full comparison on the [Neocloud Stress Radar](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=stress) or stress-test re-rent rates in the [GPU Hedge Simulator](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=calculator&sub=hedge&market=compute).*

---

## 3. Credit & Stress Radar Delta

**Radar Baseline:** **12 Elevated** · **15 Watch** · HoldCo/SPV gap **13.9–17.9 pts** · Peak BDC dispersion **401 bps** · 2027 refi wall **$4.62B** · Insurer NAIC 3+ **$164.3M** ([Open Live Stress Radar](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=stress))

- **Primary SEC Credit Tape:** No new AI-infrastructure financings filed in the past 7 days ([Credit Tape](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=credit) · [BDC Tape](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=bdc) · [Insurer Schedule D](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=insurers)).
- **Regulatory → Credit Hit (2027-01-08 · CFTC):** CFTC review of NYMEX GPU futures ends (subject to early termination triggers) — intersects **6 deal(s) / $24.00B** (`CRWV, IREN, NBIS`) ([source](https://www.cftc.gov/filings/documents/2026/orgdcmnymexvolexten261105.pdf))
- **Regulatory → Credit Hit (2027-01-01 · VA SCC):** Dominion GS-5 rate class & Section XXVII $1.5M/MVA collateral rules take effect — intersects **7 deal(s) / $8.63B** (`CORZ, DLR, EQIX, IRM, WULF`) ([source](https://www.scc.virginia.gov/docketsearch/DOCS/8f5h01%21.PDF#page=4))
- **Regulatory → Credit Hit (2027-01-01 · DE Federal Law):** Germany EnEfG § 11(5): 100% renewable electricity balance mandate takes effect for data centres — intersects **2 deal(s) / $2.10B** (`DLR, EQIX, IRM`) ([source](https://www.gesetze-im-internet.de/enefg/__11.html))

### Neocloud Stress Watch (Key Active Flags)

- **[Contract Tail] CRWV DDTL 5.5 ($2.60B): ~2-yr contract tail with 2.40x Contract Value / 1.35x DSCR prepayment trigger & parent recourse** — `2.40x CVR · 1.35x DSCR · $1.3B floor` ([source](https://www.sec.gov/Archives/edgar/data/1769628/000176962826000357/ex101creditagreement.htm))
- **[Pricing & OID] HoldCo unsecured bond marked at 85.1% vs. 99.0%–103.0% on 1st-lien GPU SPVs** — `13.9–17.9 pt structural gap` ([source](https://www.sec.gov/Archives/edgar/data/1675033/000119312526443697/gecc-20260930.htm))
- **[L/C & Collateral] CIFR: 81.2% of $50.0M L/C capacity used ($40.6M); $3.00B market-cap borrowing gate** — `81.2% L/C sublimit used` ([source](https://www.sec.gov/Archives/edgar/data/1819989/000095010326004609/dp244113_8k.htm))
- **[2027 Refi Wall] CORZ active $1.12B step-up bridge ($925.0M drawn)** — `SOFR + 350 → 475 bps (+25/50/50 step-ups)` ([source](https://www.sec.gov/Archives/edgar/data/1839341/000183934126000033/core-20261123.htm))

---

## 4. Primary Regulatory Tape (Power & Compute)

### Power Markets

- **[FERC] (ER26-3650-001): Tariff Amendment: Deficiency Response to IRR for Large Loads (eff. 12/4/2026)** (`2026-12-23`) — FERC set a January 8, 2027 comment deadline for MISO's deficiency response on large loads. ([Primary PDF](https://www.federalregister.gov/documents/2026/12/23/2026-26214/combined-notice-of-filings-1) · [RegWatch](https://dfriedman.github.io/compute-power-regwatch/#feed/evt-2026-12-23-ferc-ferc-filing-er26-3650-001-tariff-ame))
- **[PJM] PJM Capacity Auction Underscores Urgent Need for New Electricity Supply** (`2026-12-22`) — PJM published its 2029/2030 Base Residual Auction results securing 131,466 MW of UCAP and Demand Response while highlighting a growing capacity shortfall. ([Primary PDF](https://insidelines.pjm.com/pjm-capacity-auction-underscores-urgent-need-for-new-electricity-supply/) · [RegWatch](https://dfriedman.github.io/compute-power-regwatch/#feed/evt-2026-12-22-pjm-pjm-capacity-auction-underscores-urg))

### Compute Markets

- **[BIS] Additions and Revisions to the Entity List** (`2026-12-22`) — On December 18, 2026, BIS added 47 entities to the Entity List and modified three existing entries under Docket No. 271217-0005. ([Primary PDF](https://www.federalregister.gov/documents/2026/12/22/2026-26009/additions-and-revisions-to-the-entity-list) · [RegWatch](https://dfriedman.github.io/compute-power-regwatch/#feed/evt-2026-12-22-bis-additions-and-revisions-to-the-entit))

### Also Worth Noting (Trade Press)

- **[AESO Tightens Rules Ahead Of First BYOG Window - Legal 500](https://news.google.com/rss/articles/CBMivAFBVV95cUxNTjFHdC0yaXMyM2xaZDgtYTRLUFE3cnc5VV94QlltdE1FamFCWDFRYk44b1M4dnhGMHdtcmppSW5Rb1diQ3hQUV94ekVTRkQwRktRMHZtMjk4dFV4VVRBSl9HLXh2Zm56c0toaWxFWFVDdnF3OHFlWmhTRTlKWkFsNDFENWZuV2dtUlJKWVlfSTFOME96SEhaeXdZdnFPZGxXUzVaQW5QUi1aU29peEctRkUzWGZZbTJDT1BXMQ?oc=5)** (`2026-12-26`) — Alberta AESO tightened rules ahead of its first BYOG window. ([RegWatch](https://dfriedman.github.io/compute-power-regwatch/#feed/evt-2026-12-26-other-aeso-tightens-rules-ahead-of-first-b))
- **[Federal regulators approve Wisconsin utility’s plan to bill Microsoft for data center grid upgrades - Wisconsin Watch](https://news.google.com/rss/articles/CBMizwFBVV95cUxQM1VxNHAtWWlIVmFrSnRPRFBnLTNFQndhZUl5Z0VGdWgzeDBpc0xVOUpHcWpJSXo2bi1UR1JqWmVTX3dwZG5iTTJQWjJKcVFzbnpLV2x3bkVBZTVJYkxDc0daNV9HY0NPYzN1UWVhX1ViLWdybDlsUGE1RUw4TkdDWmVhc3FibUU4R1RWQ1R4R19nVFktdk8zbTFLMjdtY2FNTkJ6ZTFpRERYZEI2ZjdLMDFCb0lENXVWTTVOVW1SV08xY0dyQ2luby03bmgyODQ?oc=5)** (`2026-12-23`) — Federal regulators approved a Wisconsin utility plan to bill Microsoft for data center grid upgrades. ([RegWatch](https://dfriedman.github.io/compute-power-regwatch/#feed/evt-2026-12-23-other-federal-regulators-approve-wisconsin))
- **[PJM Delays Vote on Large Load Registry Manual Language](https://www.rtoinsider.com/153832-pjm-pushes-back-endorsement-large-load-registry-manual-language/)** (`2026-12-22`) — PJM pushed its endorsement vote on large-load registry manual language back by one month, presenting a second read instead. ([RegWatch](https://dfriedman.github.io/compute-power-regwatch/#feed/evt-2026-12-22-other-pjm-delays-vote-on-large-load-regist))

---

## 5. Next 14 Days: Binding Catalysts & Exposed Credit

| Date | Agency | Binding Milestone | Exposed Tape | Links |
| --- | --- | --- | --- | --- |
| `2026-12-28` | FERC | Comments due on PJM TOs large-load cost allocation amendment (ER27-520-001) | `CORZ, DLR, EQIX, IRM, WULF` ($8.63B) | [Docket](https://dfriedman.github.io/compute-power-regwatch/#dockets/ferc-er27-520-pjm-tos-cost-allocation) · [PDF](https://www.federalregister.gov/documents/2026/12/09/2026-24951/combined-notice-of-filings-1) |
| `2026-12-31` | BIS | BIS Approved Integrated Circuit (IC) Designer application deadline (91 FR 17851) | `CRWV, IREN, NBIS` ($24.00B) | [Docket](https://dfriedman.github.io/compute-power-regwatch/#dockets/bis-2026-approved-ic-designer-deadline) · [PDF](https://www.federalregister.gov/documents/2026/04/09/2026-06851/extension-of-authorized-integrated-circuit-ic-designer-status-and-application-deadline-to-become-an) |
| `2027-01-01` | DE Federal Law | Germany EnEfG § 11(5): 100% renewable electricity balance mandate takes effect for data centres | `DLR, EQIX, IRM` ($2.10B) | [Docket](https://dfriedman.github.io/compute-power-regwatch/#dockets/eu-de-enefg-data-centre-mandates) · [PDF](https://www.gesetze-im-internet.de/enefg/__11.html) |
| `2027-01-01` | VA SCC | Dominion GS-5 rate class & Section XXVII $1.5M/MVA collateral rules take effect | `CORZ, DLR, EQIX, IRM, WULF` ($8.63B) | [Docket](https://dfriedman.github.io/compute-power-regwatch/#dockets/va-scc-pur-2025-00058-dominion-gs5) · [PDF](https://www.scc.virginia.gov/docketsearch/DOCS/8f5h01%21.PDF#page=4) |
| `2027-01-04` | FERC | Comment Deadline: NYISO Large-Load Integration Tariff Amendment (FERC ER27-529-001) | — | [Docket](https://dfriedman.github.io/compute-power-regwatch/#deadlines) · [PDF](https://www.federalregister.gov/documents/2026/12/17/2026-25689/combined-notice-of-filings-1) |
| `~2027-01-06` | AESO | Alberta AESO opens Bring Your Own Generation intake window (BYOG1) | — | [Docket](https://dfriedman.github.io/compute-power-regwatch/#dockets/ca-aeso-large-load-byog) · [PDF](https://www.aeso.ca/grid/connecting-to-the-grid/large-load-projects/large-load-integration-phase-2a-byog-update-and-connection-process-changes/) |
| `2027-01-07` | PUCO | PUCO stakeholder meeting: data-center curtailment inquiry | — | [Docket](https://dfriedman.github.io/compute-power-regwatch/#dockets/oh-puco-26-1227-curtailment-coi) · [PDF](https://content.govdelivery.com/accounts/OHPUC/bulletins/434e01c) |
| `2027-01-08` | CFTC | CFTC review of NYMEX GPU futures ends (subject to early termination triggers) | `CRWV, IREN, NBIS` ($24.00B) | [Docket](https://dfriedman.github.io/compute-power-regwatch/#dockets/cftc-nymex-silicon-data-gpu-futures) · [PDF](https://www.cftc.gov/filings/documents/2026/orgdcmnymexvolexten261105.pdf) |

---

*Live datasets & downloads on [Compute & Power RegWatch](https://dfriedman.github.io/compute-power-regwatch/): [Stress Radar](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=stress) · [Credit Tape](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=credit) · [Insurer Schedule D](https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=insurers) · [Open Data CSVs](https://dfriedman.github.io/compute-power-regwatch/#research?sub=data) · [Source Directory](https://dfriedman.github.io/compute-power-regwatch/#about/directory) · [Calendar (.ics)](https://dfriedman.github.io/compute-power-regwatch/feeds/deadlines.ics).*
