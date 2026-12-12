/**
 * Compute & Power RegWatch — Refined 5-Role Playbooks.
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
      "Which utility tariffs create senior, debt-like fixed liabilities, collateral calls, or exit fees—and what contract terms determine whether the borrower or a rated counterparty actually bears them.",
    workflow: [
      "Open the Lender lens on Exposure Matrix to scan collateral, break-even utilization, and contract-dependent downstream bearers.",
      "Click through to Venues & Tariffs for exact tariff formulas and primary PDFs (Dominion Section XXVII, AEP Ohio Sheet 223-4, Texas 16 TAC §25.194).",
      "Track binding effective dates and FERC cost-allocation comment windows on Deadlines.",
    ],
    example:
      "Dominion's accepted Section XXVII.D tariff (PUR-2025-00058, eff. Jan 1, 2027) sets $1.5M/MVA collateral ($450k/MVA only if the utility customer qualifies via BBB-/Baa3 rating, ultimate-parent/affiliate Parental Guaranty, or >10x liquidity) plus a MAC downgrade trigger—an unaffiliated investment-grade tenant does not automatically qualify the borrower.",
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
      "Where time-to-power queues are compressing, which site-specific upgrade security or curtailment rules alter project economics, and how NERC CLO reliability rules affect 50 MW+ sites.",
    workflow: [
      "Open the Neocloud lens on Exposure Matrix to compare Power speed, Break-even util., and Available hours across PJM, ERCOT, Ohio, and Virginia.",
      "Filter Regulatory Feed by Affected Market (PJM Footprint or Texas / ERCOT) with Primary only enabled.",
      "Subscribe to per-docket RSS or .ics feeds on Proceedings for your active build jurisdictions.",
    ],
    example:
      "Under Texas 16 TAC §25.194, intermediate security is $50k/MW, but SLLIA execution requires max($50k/MW, allocated system upgrade costs) plus 100% cash CIAC and a 20% withdrawal/24-month delay deduction—so two identical 200 MW Texas sites can face vastly different credit support.",
    ctaLabel: "Open Neocloud lens →",
    href: "#exposure?lens=neocloud",
    target: { view: "exposure", lens: "neocloud" },
  },
  {
    id: "derivatives",
    shortLabel: "Derivatives & Exchanges",
    title: "Derivatives Exchanges, Index Providers & Trading Desks",
    audience: "DCMs, GPU benchmark providers, commodities & compute structuring desks",
    meta: "Exposure Matrix · Derivatives lens",
    tone: "compute",
    watching:
      "Which GPU contracts are clearing CFTC review, how linear futures compare against $1 binary event contracts, and which residual post-hedge risks break naive revenue hedges.",
    workflow: [
      "Open the Derivatives lens on Exposure Matrix alongside the 6-category Post-Hedge Risk Key (Price basis, Volume, Availability, Timing, Counterparty, Liquidity).",
      "Compare contract units (730 GPU-hrs vs. calendar-month hours vs. $1 binary) and CFTC pathways on Venues & Tariffs.",
      "Subscribe to feeds/compute.xml and feeds/bridge.xml to catch CFTC extensions (NYMEX Jan 8) and power curtailment shocks.",
    ],
    example:
      "Ohio's curtailment inquiry (PUCO 26-1227) highlights operational availability vs. price basis risk: a curtailed operator loses deliverable GPU-hours while a short futures position can owe variation margin if the rental index rises.",
    ctaLabel: "Open Derivatives lens →",
    href: "#exposure?lens=derivatives",
    target: { view: "exposure", lens: "derivatives" },
  },
  {
    id: "counsel",
    shortLabel: "Hyperscaler & Counsel",
    title: "Hyperscaler Energy Teams & Regulatory Counsel",
    audience: "Hyperscaler grid-policy teams, FERC/CFTC/PUC legal counsel, RTO stakeholder leads",
    meta: "Deadlines · Live .ics & dockets",
    tone: "accent",
    watching:
      "Which FERC Section 205/206 filings, NERC reliability petitions, and state PUC orders just hit the Federal Register or docket—and which comment windows close next.",
    workflow: [
      "Subscribe to the live .ics Deadlines Calendar (Deadlines or Get updates) so hard comment, filing, and auction dates sync automatically.",
      "Use Proceedings for 4-stage procedural steppers, bidirectional related-docket links (EL26-67 ↔ ER27-531/522/520), and primary PDFs.",
      "Export filtered CSV or JSON from Get updates to populate internal docket trackers or client alerts.",
    ],
    example:
      "PJM's Nov 16 Section 205 package (ER27-531, ER27-522, ER27-520, plus Dec 4 amendment ER27-520-001) suspended EL26-67 show-cause answers for filing respondents while opening live comment deadlines on Dec 28, 2026 and Jan 15, 2027.",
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
      "What actually changed in primary filings this week—separated cleanly from secondary press coverage and conditional economic framing—and where second-order market stories live.",
    workflow: [
      "Scan Top 3 Signals and Upcoming Catalysts at the top of Regulatory Feed in 60 seconds.",
      "Filter to Cross-Market Bridge and expand cards to read primary facts alongside separated Analytical Framing (Mechanism + Counterargument).",
      "Check Evidence Depth pills (Full document vs. Extracted passage vs. Headline only) and click through to primary PDFs before citing.",
    ],
    example:
      "ERCOT's Dec 10 release shows 234 of 252 Batch Zero projects (155.6 GW) advancing into January 2027 studies, flagged alongside secondary press citing 180 GW so analysts spot unresolved scope discrepancies immediately.",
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
      "Five concrete workflows showing how lenders, operators, derivatives desks, regulatory counsel, and analysts use the live tracker. Pick your role to jump straight into its filtered view."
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
    exBox.appendChild(el("strong", "", "Live example on site: "));
    exBox.appendChild(document.createTextNode(role.example));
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
    foot.appendChild(el("span", "date-stamp", role.href));
    card.appendChild(foot);

    grid.appendChild(card);
  }
  sec.appendChild(grid);
  return sec;
}
