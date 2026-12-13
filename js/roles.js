/**
 * Compute & Power RegWatch — Refined 5-Role Playbooks (Jurisdiction-Neutral).
 * Single source of truth used by:
 *   1. The Quick Guide (? Guide) & Spotlight Tour Step 5 ("Start by role")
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
    meta: "Exposure Matrix · Lender lens",
    tone: "accent",
    watching:
      "Which grid-access fees, large-load tariffs, or connection-security rules create fixed, debt-like liabilities, collateral calls, or exit penalties—and what contract terms determine whether the borrower or a rated counterparty actually bears them.",
    workflow: [
      "Open the Lender lens on Exposure Matrix (filtered by All Regions, US, or UK) to scan capital requirements, break-even utilization, and contract-dependent downstream bearers.",
      "Click through to Venues & Tariffs for exact security formulas, minimum-demand floors, and primary regulator PDFs across jurisdictions.",
      "Track binding effective dates and timed consultation or comment cutoffs (in local ET or GMT/BST time) on Deadlines.",
    ],
    example:
      "US vs. UK security benchmarks: in Great Britain, Ofgem's proposed Curate commitment fee (Option 1A) would require £237.5k–£712.5k/MW (£23.8M–£71.3M per 100 MW) from Gate 2 acceptance plus BBB-/Baa3 credit support and a >=20% / 1-yr binding compute offtaker at M6.Dc. In Virginia, Dominion's accepted Section XXVII.D tariff (eff. Jan 1, 2027) sets $1.5M/MVA collateral ($450k/MVA only if the utility customer qualifies via BBB-/Baa3 rating, qualifying Parental Guaranty, or >10x liquidity)—an unaffiliated investment-grade tenant does not automatically qualify the borrower.",
    exampleLabel: "Inspect Virginia Dominion PUR-2025-00058 proceeding →",
    exampleHref: "#dockets/va-scc-pur-2025-00058-dominion-gs5",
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
      "Which grid-connection and planning rules affect time to power, which site-specific security deposits, queue milestones, or curtailment rules alter project economics, and which grid-reliability standards apply to large compute campuses.",
    workflow: [
      "Open the Neocloud lens on Exposure Matrix and toggle Region pills (All Regions, US, UK) to compare Power speed, Break-even util., and Available hours across power markets.",
      "Filter Regulatory Feed by Region or Affected Market (e.g., United Kingdom, PJM Footprint, Texas / ERCOT) with Primary only enabled.",
      "Subscribe to per-docket RSS or .ics feeds on Proceedings for your active build jurisdictions.",
    ],
    example:
      "In Great Britain, Ofgem's Dec 7 Queue Analysis maps 75.8 GW across 373 data-centre projects (only 8.2 GW scheduled by 2030 and 8 in construction), anchoring proposed forfeitable commitment fees and M6.Dc offtaker milestones. In Texas, 16 TAC §25.194 sets $50k/MW intermediate security, rising at SLLIA to max($50k/MW, allocated system upgrade costs) plus 100% cash CIAC—so two 200 MW sites can face $10M vs. $80M in SLLIA security depending on substation headroom.",
    exampleLabel: "Inspect UK Ofgem Curate / DCCF proceeding →",
    exampleHref: "#dockets/uk-ofgem-demand-connections-curate",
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
      "Which GPU contracts are clearing regulatory review, how exchange position-limit and listing frameworks operate across jurisdictions (e.g., US CFTC Part 40 vs. UK FCA MAR 10), how linear futures compare against binary event contracts, and which post-hedge risks break naive revenue hedges.",
    workflow: [
      "Open the Derivatives lens on Exposure Matrix alongside the 6-category Post-Hedge Risk Key (Price basis, Volume, Availability, Timing, Counterparty, Liquidity).",
      "Compare contract units (730 GPU-hrs vs. calendar-month hours vs. $1 binary) and regulatory approval pathways on Venues & Tariffs.",
      "Subscribe to feeds/compute.xml and feeds/bridge.xml to catch product-review extensions, venue-governance changes, and power-curtailment shocks.",
    ],
    example:
      "Curtailment creates quantity/availability mismatch in any market even with zero price basis (illustrated by Ohio's curtailment inquiry, PUCO 26-1227): if an operator shorts 100k GPU-hrs at $2/hr ($200k) and grid curtailment cuts output to 70k GPU-hrs while spot and index both rise to $3/hr, net revenue is $210k spot minus $100k hedge settlement = $110k—$30k less than hedging only the 70k delivered hours ($140k), separate from any fixed grid billing floor.",
    exampleLabel: "Inspect Ohio PUCO 26-1227 curtailment inquiry →",
    exampleHref: "#dockets/oh-puco-26-1227-curtailment-coi",
    ctaLabel: "Open Derivatives lens →",
    href: "#exposure?lens=derivatives",
    target: { view: "exposure", lens: "derivatives" },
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
      "Subscribe to the live .ics Deadlines Calendar (Deadlines or Get updates) with timed UTC cutoffs converted from local regulator clocks (e.g., 5:00 p.m. ET, 11:59 p.m. GMT/BST) alongside date-only milestones.",
      "Use Proceedings for 4-stage procedural steppers, bidirectional linked proceedings (e.g., TMO4+ ↔ Ofgem Curate; EL26-67 ↔ ER27-531/522/520), and direct primary PDFs.",
      "Export filtered CSV or JSON from Get updates (including region, proceeding IDs, cutoffs, status, and evidence depth) to populate internal docket trackers or client alerts.",
    ],
    example:
      "Cross-border timed cutoffs tracked in one calendar: UK DSIT's Draft National Policy Statement for Data Centres (NSIP consenting) closes Jan 8, 2027 at 11:59 p.m. GMT; in the US, three separate FERC 5:00 p.m. ET comment windows cover proposed NERC computational-load standards (RD27-3, Dec 17), PJM TOs' cost-allocation amendment (ER27-520-001, Dec 28), and PJM's Fast Energization filing (ER27-531, Jan 15).",
    exampleLabel: "Inspect UK Draft Data Centre NPS proceeding →",
    exampleHref: "#dockets/uk-dsit-nps-data-centres-nsip",
    ctaLabel: "Open Deadlines calendar →",
    href: "#deadlines",
    target: { view: "deadlines", sector: "all", agency: "all", impact: "all", query: "" },
  },
  {
    id: "analyst",
    shortLabel: "Analysts & Journalists",
    title: "Macro, Utilities & AI Infrastructure Analysts / Journalists",
    audience: "Public-market utilities & AI CapEx analysts, credit researchers, financial press",
    meta: "Feed · Cross-Market Bridge",
    tone: "bridge",
    watching:
      "What actually changed in primary regulator filings this week across covered jurisdictions—separated cleanly from secondary press coverage and conditional economic framing—and where second-order market stories live.",
    workflow: [
      "Scan Top 3 Signals and Upcoming Catalysts at the top of Regulatory Feed in 60 seconds, or filter by Region (All Regions, US, UK) and regional RSS feeds (feeds/us.xml, feeds/uk.xml).",
      "Filter to Cross-Market Bridge and expand cards to read primary facts alongside separated Analytical Framing (Mechanism + Counterargument).",
      "Check Evidence Depth pills (Full document vs. Extracted passage vs. Headline only) and click through to primary PDFs before citing.",
    ],
    example:
      "Primary PDFs routinely contradict headline queue totals: ERCOT's Dec 10 Batch Zero Audit PDF (Table 1) reconciles 180.1 GW qualified into 24.5 GW already energized, 48.3 GW non-energized base load, and 107.3 GW still needing study; similarly, Ofgem's Dec 7 GB Queue Analysis PDF breaks 75.8 GW of data-centre requests down to just 8.2 GW scheduled by 2030 and 8 projects in construction.",
    exampleLabel: "Open Dec 10 ERCOT Audit reconciliation →",
    exampleHref: "#feed/evt-2026-12-10-tx-ercot-audit-scheduled",
    ctaLabel: "Open Cross-Market Bridge →",
    href: "#feed?sector=bridge",
    target: { view: "feed", sector: "bridge", agency: "all", impact: "all", query: "" },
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
      "Five jurisdiction-agnostic workflows showing how lenders, operators, derivatives desks, regulatory counsel, and analysts use the tracker across US and UK proceedings. Pick your role to jump straight into its filtered view."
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
