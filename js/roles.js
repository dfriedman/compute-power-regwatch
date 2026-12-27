/**
 * Compute & Power RegWatch — 6 Jurisdiction-Neutral Role Playbooks.
 * Single source of truth used by:
 *   1. The Quick Guide (? Guide) & Spotlight Tour Step 6 ("Start by role")
 *   2. The "How to Use RegWatch by Role" Playbook Grid on About (#about/roles)
 *
 * Strictly XSS-safe (createElement / textContent only — zero innerHTML).
 */

export const ROLE_PLAYBOOKS = [
  {
    id: "lender",
    shortLabel: "Project Finance & Credit",
    title: "Project Finance & Private Credit Lenders",
    audience: "Infrastructure debt funds, bank project-finance teams, GPU-backed credit desks",
    meta: "Credit · Exposure Matrix (Lender lens)",
    tone: "accent",
    watching:
      "Which grid-access fees, large-load tariffs, or connection-security rules create fixed, debt-like liabilities, collateral calls, or exit penalties—and what contract terms determine whether the borrower or a rated counterparty actually bears them.",
    workflow: [
      "Open the Neocloud Stress Radar under Credit to scan HoldCo vs. SPV spreads, BDC mark dispersion, L/C sublimits, 2027 bridge walls, NAIC migrations, and GPU loan contract-tail triggers—then jump straight into the GPU Hedge & DSCR Simulator to stress-test re-rent rates.",
      "Open the Lender lens on Exposure Matrix — or switch to the Collateral Calculator — to quantify MW collateral, IG vs. Non-IG credit gaps, and $/GPU-hr floors.",
      "Click through to Power Markets & Tariffs for exact security formulas, minimum-demand floors, and primary regulator PDFs across tracked jurisdictions.",
    ],
    example:
      "Comparing grid-security regimes across markets: Great Britain's proposed commitment fee would require £23.8M–£71.3M per 100 MW from connection offer acceptance plus credit-support and compute-offtaker milestones; Virginia's accepted large-load tariff sets $1.5M/MVA collateral ($450k/MVA only if the utility customer qualifies via rating, parent guaranty, or liquidity—not an unaffiliated tenant's rating alone).",
    exampleLabel: "Compare UK Ofgem Curate commitment fee →",
    exampleHref: "#dockets/uk-ofgem-demand-connections-curate",
    ctaLabel: "Open Lender lens →",
    href: "#exposure?lens=lender",
    target: { view: "exposure", lens: "lender" },
  },
  {
    id: "neocloud",
    shortLabel: "Neocloud & Site Dev",
    title: "Neocloud Operators & Data-Center Developers",
    audience: "Independent GPU clouds, colocation builders, energy-procurement & siting leads",
    meta: "Exposure Matrix · Neocloud lens",
    tone: "power",
    watching:
      "Which grid-connection and planning rules affect time to power, which upfront security deposits, progression milestones, or curtailment rules alter site economics, and which grid-reliability standards apply to large compute campuses.",
    workflow: [
      "Open the Neocloud lens on Exposure Matrix, run the 6-jurisdiction Collateral Calculator, or test GPU re-contracting and curtailment math in the GPU Hedge & DSCR Simulator.",
      "Filter The Wire by Region or Affected Market with Primary only enabled to isolate official filings across US, UK, Canada, EU/Nordics, Australia, and APAC build zones.",
      "Subscribe to per-proceeding RSS or .ics feeds on Proceedings for the jurisdictions where you are developing or operating capacity.",
    ],
    example:
      "Headline grid queues rarely equal near-term buildable power: Great Britain's Dec 7 queue audit maps 75.8 GW of data-centre requests but only 8.2 GW scheduled by 2030 and 8 projects in construction; in Texas, site-specific transmission upgrades can push connection security for a 200 MW campus from a $10M floor up to $80M+ before cash construction charges.",
    exampleLabel: "Inspect UK 75.8 GW queue analysis →",
    exampleHref: "#feed/evt-2026-12-07-ofgem-dc-queue-analysis",
    ctaLabel: "Open Neocloud lens →",
    href: "#exposure?lens=neocloud",
    target: { view: "exposure", lens: "neocloud" },
  },
  {
    id: "derivatives",
    shortLabel: "Derivatives & Exchanges",
    title: "Derivatives Exchanges, Index Providers & Trading Desks",
    audience: "Derivatives exchanges, GPU benchmark providers, commodities & compute structuring desks",
    meta: "Exposure Matrix · Derivatives lens",
    tone: "compute",
    watching:
      "Which compute derivatives are clearing regulatory review, how exchange listing and position-limit frameworks operate across jurisdictions, how linear futures compare against binary event contracts, and which post-hedge risks break naive revenue hedges.",
    workflow: [
      "Open the Derivatives lens on Exposure Matrix alongside the 6-category Post-Hedge Risk Key (Price basis, Volume, Availability, Timing, Counterparty, Liquidity).",
      "Compare contract units (linear monthly futures vs. binary event contracts) and regulatory approval pathways on Venues & Tariffs.",
      "Subscribe to the Compute and Cross-Market Bridge RSS feeds to catch product-review extensions, venue-governance rule changes, and grid-curtailment shocks.",
    ],
    example:
      "Mandatory grid curtailment creates quantity/availability mismatch in any market even with zero price basis: if an operator shorts 100k GPU-hrs at $2/hr ($200k) and curtailment cuts output to 70k GPU-hrs while spot and index both rise to $3/hr, net revenue is $210k spot minus $100k hedge settlement = $110k—$30k less than hedging only the 70k delivered hours ($140k), separate from any fixed power floor.",
    exampleLabel: "Inspect FCA UK commodity derivatives venue reform →",
    exampleHref: "#dockets/uk-fca-ps25-1-commodity-derivatives",
    ctaLabel: "Open Derivatives lens →",
    href: "#exposure?lens=derivatives",
    target: { view: "exposure", lens: "derivatives", market: "compute" },
  },
  {
    id: "counsel",
    shortLabel: "Hyperscaler & Counsel",
    title: "Hyperscaler Energy Teams & Regulatory Counsel",
    audience: "Hyperscaler grid-policy teams, energy & financial regulatory counsel, grid-operator stakeholder leads",
    meta: "Deadlines · Live .ics & proceedings",
    tone: "accent",
    watching:
      "Which tariff filings, grid-code modifications, reliability standards, and government consultations just published—and which timed comment or consultation windows close next across your jurisdictions.",
    workflow: [
      "Subscribe to the live .ics Deadlines Calendar (Deadlines or Get updates) with timed UTC cutoffs converted automatically from each regulator's local timezone alongside date-only milestones.",
      "Use Proceedings for 4-stage procedural steppers, bidirectional links between related proceedings, and direct primary PDFs.",
      "Export filtered CSV or JSON from Get updates (including region, proceeding IDs, cutoffs, status, and evidence depth) to populate internal regulatory trackers or client alerts.",
    ],
    example:
      "Cross-border consultation and comment cutoffs tracked in one calendar: the UK consultation on England's Draft National Policy Statement for Data Centres closes Jan 8, 2027 (11:59 p.m. GMT), alongside timed US comment cutoffs on proposed computational-load reliability standards and wholesale large-load tariff filings.",
    exampleLabel: "Inspect UK Draft Data Centre NPS consultation →",
    exampleHref: "#dockets/uk-dsit-nps-data-centres-nsip",
    ctaLabel: "Open Deadlines calendar →",
    href: "#deadlines",
    target: { view: "deadlines", market: "power", sector: "hub", agency: "all", impact: "all", query: "" },
  },
  {
    id: "analyst",
    shortLabel: "Analysts & Journalists",
    title: "Macro, Utilities & AI Infrastructure Analysts / Journalists",
    audience: "Public-market utilities & AI CapEx analysts, credit researchers, financial press",
    meta: "The Wire · Cross-Market Bridge",
    tone: "bridge",
    watching:
      "What actually changed in primary regulator filings this week across covered jurisdictions—separated cleanly from secondary press coverage and conditional economic framing—and where second-order market stories live.",
    workflow: [
      "Scan Next Catalysts at the top of The Wire in 60 seconds, check the Neocloud Stress Radar for live credit signals, or filter by Region and subscribe to regional RSS feeds.",
      "Filter to Cross-Market Bridge and expand cards to read primary facts alongside separated Analytical Framing (Mechanism + Counterargument).",
      "Check Evidence Depth pills (Full document vs. Extracted passage vs. Headline only) and click through to primary PDFs before citing.",
    ],
    example:
      "Primary PDFs routinely contradict headline queue totals across both continents: official audit tables break Texas's 180.1 GW headline queue down to 107.3 GW still needing study and allocation, while Great Britain's 75.8 GW queue narrows to 8.2 GW scheduled by 2030 and just 8 projects in construction.",
    exampleLabel: "Open Dec 10 grid audit reconciliation →",
    exampleHref: "#feed/evt-2026-12-10-tx-ercot-audit-scheduled",
    ctaLabel: "Open Cross-Market Bridge →",
    href: "#feed?sector=bridge",
    target: { view: "feed", sector: "bridge", agency: "all", impact: "all", query: "" },
  },
  {
    id: "research",
    shortLabel: "Institutional Research",
    title: "Credit & Power-Market Research Readers",
    audience: "Credit committees, buy-side analysts, infrastructure investors, Substack readers",
    meta: "Research · Reports 01–07, Research Note 01 & Open Data",
    tone: "accent",
    watching:
      "Deep-dive empirical studies audited against primary SEC EDGAR filings, BDC Schedules of Investments, and binding utility tariffs—available in both Executive Brief and Full Institutional Dossier reading modes.",
    workflow: [
      "Open Research to read Reports 01–07 (Executive Brief + Full Institutional Dossier toggle) and focused single-edition Research Note 01 with primary filing links and exact tables.",
      "Cross-check report figures interactively on Credit Tape, Stress Radar, Private-Credit BDC Tape, Insurer Schedule D Tape, Issuer Comps, and the Collateral Calculator.",
      "Use Open Data to download unauthenticated static JSON endpoints (including stress_radar.json & source_catalog.json), Excel-ready CSVs, and Python/Jupyter notebook templates.",
    ],
    example:
      "Report 06 audits 49 USD private-credit debt slices across 24 Q3 2026 BDC Form 10-Qs, showing how raw Fair-Value-to-Par screens misread par loans due to total-commitment reporting and fee capitalization.",
    exampleLabel: "Open Private-Credit BDC Tape →",
    exampleHref: "#exposure?mode=bdc",
    ctaLabel: "Open Research Reports →",
    href: "#research",
    target: { view: "research" },
  },
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function renderRolePlaybooksSection(onLaunchRole) {
  const sec = el("section", "matrix-section role-playbooks-section");
  sec.id = "role-playbooks-section";
  sec.setAttribute("tabindex", "-1");

  sec.appendChild(el("h3", "section-heading", "How to Use RegWatch by Role"));
  sec.appendChild(
    el(
      "p",
      "matrix-intro",
      "Six jurisdiction-neutral workflows showing how lenders, operators, derivatives desks, regulatory counsel, analysts, and research readers use the tracker across covered markets. Pick your role to jump straight into its filtered view."
    )
  );

  const grid = el("div", "role-playbook-grid");
  for (const role of ROLE_PLAYBOOKS) {
    const card = el("article", "role-playbook-card");
    card.dataset.roleId = role.id;

    const head = el("div", "role-playbook-head");
    const titleWrap = el("div");
    titleWrap.appendChild(el("h4", "role-playbook-title", role.title));
    titleWrap.appendChild(el("p", "role-playbook-audience", role.audience));
    head.appendChild(titleWrap);
    card.appendChild(head);

    const watchP = el("p", "role-playbook-watching");
    watchP.appendChild(el("strong", "", "Core question: "));
    watchP.appendChild(document.createTextNode(role.watching));
    card.appendChild(watchP);

    const stepsList = el("ol", "role-workflow-list");
    for (const step of role.workflow) {
      stepsList.appendChild(el("li", "", step));
    }
    card.appendChild(stepsList);

    const exBox = el("div", "role-example-box");
    const exText = el("p", "role-example-text");
    exText.appendChild(el("strong", "", "Live example on site: "));
    exText.appendChild(document.createTextNode(role.example));
    exBox.appendChild(exText);
    if (role.exampleHref && role.exampleLabel) {
      const exLink = el("a", "role-example-link", role.exampleLabel);
      exLink.href = role.exampleHref;
      exBox.appendChild(exLink);
    }
    card.appendChild(exBox);

    const foot = el("div", "role-playbook-footer");
    const cta = el("a", "btn btn-outline btn-sm role-launch-btn", role.ctaLabel);
    cta.href = role.href;
    cta.dataset.roleId = role.id;
    if (typeof onLaunchRole === "function") {
      cta.addEventListener("click", (e) => {
        e.preventDefault();
        onLaunchRole(role.target);
      });
    }
    foot.appendChild(cta);
    card.appendChild(foot);

    grid.appendChild(card);
  }
  sec.appendChild(grid);
  return sec;
}
