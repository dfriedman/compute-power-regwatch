/**
 * Compute & Power RegWatch — Cross-Sector Acronym Glossary & Inline Hover/Tap Tooltips.
 * Zero-dependency, XSS-safe (textContent/createElement only), keyboard-accessible.
 */

export const GLOSSARY_ENTRIES = [
  // Compute & Derivatives
  {
    term: "CFTC",
    category: "compute",
    expansion: "Commodity Futures Trading Commission",
    definition: "Federal agency regulating US futures, swaps, options, and commodity derivatives venues.",
  },
  {
    term: "DCM",
    category: "compute",
    expansion: "Designated Contract Market",
    definition: "CFTC-regulated futures exchange (such as NYMEX, ICE Futures U.S., or QCX/Polymarket US).",
  },
  {
    term: "40.3",
    aliases: ["Reg 40.3", "Regulation 40.3"],
    category: "compute",
    expansion: "CFTC Regulation 40.3",
    definition: "Voluntary CFTC prior-approval review for new derivatives contracts (45-day clock, extendable for novel or complex issues).",
  },
  {
    term: "RFC",
    category: "compute",
    expansion: "Request for Comment",
    definition: "Formal agency notice inviting public and industry feedback before drafting or revising rules.",
  },
  {
    term: "OCPI",
    category: "compute",
    expansion: "Ornn Compute Price Index",
    definition: "GPU spot/rental benchmark index referenced by ICE Futures U.S. and Polymarket US compute contracts.",
  },
  {
    term: "RIN",
    category: "compute",
    expansion: "Regulation Identifier Number",
    definition: "Federal tracking identifier assigned to a formal rulemaking proceeding.",
  },
  {
    term: "FCA",
    category: "compute",
    expansion: "UK Financial Conduct Authority",
    definition: "United Kingdom financial regulator overseeing UK trading venues, commodity derivatives position limits (MAR 10 / PS25/1), and market conduct.",
  },
  {
    term: "MAR 10",
    category: "compute",
    expansion: "FCA Market Conduct Sourcebook Chapter 10",
    definition: "UK commodity derivatives position-limit and position-management rules reformed under FCA Policy Statement PS25/1 (in force July 2026).",
  },
  {
    term: "ESMA",
    category: "compute",
    expansion: "European Securities and Markets Authority",
    definition: "EU financial markets regulator overseeing MiFID II/MiFIR trading venues, commodity derivatives position limits (RTS 21a), and weekly position reporting (XML v2.0).",
  },
  {
    term: "RTS 21a",
    category: "compute",
    expansion: "MiFID II Commodity Derivatives Position-Limits Technical Standard",
    definition: "EU Commission Delegated Regulation (EU) 2022/1302 targeting position limits to agricultural and critical/significant (>=300,000 lots) commodity derivatives alongside venue position-management controls.",
  },
  {
    term: "BIS",
    category: "compute",
    expansion: "U.S. Bureau of Industry and Security (Department of Commerce)",
    definition: "Federal agency administering Export Administration Regulations (EAR) controls on advanced computing semiconductors, AI accelerators, foundry due diligence, and remote compute access.",
  },
  {
    term: "EAR",
    category: "compute",
    expansion: "Export Administration Regulations (15 CFR Parts 730–774)",
    definition: "U.S. Commerce Department export-control rules governing dual-use items including ECCN 3A090/4A090 advanced computing chips, HBM, and overseas data-center remote access.",
  },
  {
    term: "3A090",
    aliases: ["ECCN 3A090"],
    category: "compute",
    expansion: "Export Control Classification Number 3A090",
    definition: "EAR classification covering high-performance advanced computing integrated circuits (AI GPUs/accelerators) based on Total Processing Performance (TPP) and performance density thresholds.",
  },
  {
    term: "HBM",
    category: "compute",
    expansion: "High-Bandwidth Memory",
    definition: "Stacked DRAM memory essential for AI training and inference accelerators, subject to BIS semiconductor export-control rules.",
  },
  {
    term: "IFR",
    category: "compute",
    expansion: "Interim Final Rule",
    definition: "A federal rule that takes legal effect immediately upon publication (or shortly thereafter) while still opening a post-publication public comment period for potential revisions.",
  },

  // Power & Grid Markets
  {
    term: "FERC",
    category: "power",
    expansion: "Federal Energy Regulatory Commission",
    definition: "Federal agency regulating interstate electricity transmission, wholesale power markets, and RTO/ISO tariffs.",
  },
  {
    term: "NERC",
    category: "power",
    expansion: "North American Electric Reliability Corporation",
    definition: "FERC-certified reliability organization setting mandatory bulk-power-system standards and load registration rules.",
  },
  {
    term: "CLO",
    category: "power",
    expansion: "Computational Load Owner / CLO Standards",
    definition: "NERC entity category and reliability standards family (CLO-001-1, CLO-002-1, CLO-003-1) governing 50 MW+ data centers connected at 100 kV+.",
  },
  {
    term: "CLOP",
    category: "power",
    expansion: "Computational Load Operator",
    definition: "NERC functional entity category for the operator of a 50 MW+ computational load / AI data-center site connected at 100 kV+.",
  },
  {
    term: "RTO",
    category: "power",
    expansion: "Regional Transmission Organization",
    definition: "Independent grid operator running wholesale electricity markets and transmission planning across a multi-state footprint (e.g. PJM, SPP).",
  },
  {
    term: "ISO",
    category: "power",
    expansion: "Independent System Operator",
    definition: "Independent grid operator coordinating wholesale power dispatch and reliability (e.g. ERCOT, MISO, CAISO).",
  },
  {
    term: "ERCOT",
    category: "power",
    expansion: "Electric Reliability Council of Texas",
    definition: "Independent grid operator managing ~90% of Texas's electric load and large-load interconnection queue.",
  },
  {
    term: "PJM",
    category: "power",
    expansion: "PJM Interconnection",
    definition: "Largest US regional transmission organization, operating the wholesale grid and capacity market across 13 mid-Atlantic/Midwest states and DC (including Northern Virginia).",
  },
  {
    term: "BRA",
    category: "power",
    expansion: "Base Residual Auction",
    definition: "PJM's primary annual forward capacity auction, setting capacity clearing prices that shape data-center power costs.",
  },
  {
    term: "IRAS",
    category: "power",
    expansion: "Interim Reliability Assurance Service",
    definition: "PJM's proposed (and FERC-rejected in ER26-3515) interim interconnection and reliability framework for large loads.",
  },
  {
    term: "BYONC",
    category: "power",
    expansion: "Bring Your Own New Capacity",
    definition: "Proposal requiring new large data-center loads to bring matching new generation capacity onto the grid.",
  },
  {
    term: "HILL",
    category: "power",
    expansion: "High-Impact Large Load",
    definition: "SPP's dedicated interconnection study and service process for large loads such as AI data centers (ER26-247).",
  },
  {
    term: "CIAC",
    category: "power",
    expansion: "Contribution in Aid of Construction",
    definition: "Upfront customer payment or financial security funding transmission and grid upgrade costs.",
  },
  {
    term: "SSO",
    category: "power",
    expansion: "Standard Service Offer",
    definition: "Default retail electric generation service rate offered by regulated Ohio utilities.",
  },
  {
    term: "COI",
    category: "power",
    expansion: "Commission-Ordered Investigation",
    definition: "Formal state utility commission fact-finding docket (e.g. Ohio PUCO 26-1227-EL-COI on data-center curtailment).",
  },
  {
    term: "SB 6",
    category: "power",
    expansion: "Texas Senate Bill 6",
    definition: "2025 Texas law governing large-load interconnection, financial commitments, backup generation, and curtailment in ERCOT.",
  },
  {
    term: "PGRR",
    category: "power",
    expansion: "Planning Guide Revision Request",
    definition: "ERCOT stakeholder rule-change proposal updating transmission planning and interconnection study procedures.",
  },
  {
    term: "IRP",
    category: "power",
    expansion: "Integrated Resource Plan",
    definition: "Long-term state-reviewed utility plan detailing new power plants, storage, and grid capacity additions.",
  },
  {
    term: "T&D",
    category: "power",
    expansion: "Transmission & Distribution",
    definition: "High-voltage transmission lines and local distribution substations delivering electricity to end-use sites.",
  },
  {
    term: "PUCT",
    category: "power",
    expansion: "Public Utility Commission of Texas",
    definition: "Texas state regulator overseeing ERCOT and electric utility large-load rules.",
  },
  {
    term: "PUCO",
    category: "power",
    expansion: "Public Utilities Commission of Ohio",
    definition: "Ohio state regulator overseeing AEP Ohio and other utility data-center tariffs and curtailment rules.",
  },
  {
    term: "SCC",
    category: "power",
    expansion: "Virginia State Corporation Commission",
    definition: "Virginia utility regulator overseeing Dominion Energy data-center rate classes (such as GS-5).",
  },
  {
    term: "LPSC",
    category: "power",
    expansion: "Louisiana Public Service Commission",
    definition: "Louisiana utility regulator overseeing Entergy Louisiana generation/transmission approvals (U-37425), Non-Binding Large-Load Guidelines (X-37921), and private-network rulemaking (R-37905).",
  },
  {
    term: "CPUC",
    category: "power",
    expansion: "California Public Utilities Commission",
    definition: "California investor-owned utility regulator overseeing PG&E's Electric Rule No. 30 transmission-level retail service proceeding (A.24-11-007).",
  },
  {
    term: "Rule 30",
    category: "power",
    expansion: "PG&E Electric Rule No. 30 (CPUC A.24-11-007)",
    definition: "PG&E transmission-level retail electric service tariff governing upfront interconnection funding and permanent cost-allocation/refund terms for Northern California large loads.",
  },
  {
    term: "ACC",
    category: "power",
    expansion: "Arizona Corporation Commission",
    definition: "Arizona utility regulator overseeing the generic data-center rate inquiry (E-00000A-25-0069), TEP data-center Energy Supply Agreements, and APS rate cases.",
  },
  {
    term: "OPUC",
    category: "power",
    expansion: "Public Utility Commission of Oregon",
    definition: "Oregon utility regulator implementing the 2025 POWER Act (HB 3546) through PGE Schedule 96 (UM 2377) and Pacific Power's pending UE 463 large-load tariff.",
  },
  {
    term: "LEUF",
    category: "power",
    expansion: "Large Energy Use Facility (Oregon HB 3546)",
    definition: "Statutory Oregon customer class (>=20 MW, NAICS 518210) requiring a separate tariff schedule and >=10-year minimum-billing contracts under the POWER Act.",
  },
  {
    term: "PSCW",
    category: "power",
    expansion: "Public Service Commission of Wisconsin",
    definition: "Wisconsin utility regulator overseeing We Energies' Very Large Customer (VLC) and Bespoke Resources tariffs (Docket 6630-TE-113).",
  },
  {
    term: "VLC",
    category: "power",
    expansion: "Very Large Customer Tariff (Wisconsin We Energies)",
    definition: "PSCW-modified rate class in Docket 6630-TE-113 covering >=100 MW loads with a 15-year minimum term and 100% Full-Benefits generation cost responsibility.",
  },
  {
    term: "Ofgem",
    category: "power",
    expansion: "Office of Gas and Electricity Markets (Great Britain)",
    definition: "Great Britain's energy regulator overseeing transmission/distribution network codes, TMO4+ connections reform, and data-centre commitment fees.",
  },
  {
    term: "NESO",
    category: "power",
    expansion: "National Energy System Operator (Great Britain)",
    definition: "Great Britain's independent public electricity and gas system operator administering the transmission connections queue and Gate 2 offers.",
  },
  {
    term: "DCCF",
    category: "power",
    expansion: "Data Centre Commitment Fee (Ofgem Curate)",
    definition: "Proposed forfeitable upfront security (2.5%–7.5% of £9.5M/MW = £237.5k–£712.5k/MW) for >=40 MW GB data centres from Gate 2 acceptance through energisation.",
  },
  {
    term: "TMO4+",
    category: "power",
    expansion: "Target Model Option 4+ (GB Connections Reform)",
    definition: "Ofgem/NESO code reform package (CMP434 & CMP435) replacing Great Britain's first-come-first-served grid queue with Gate 1 / Gate 2 readiness checks.",
  },
  {
    term: "NSIP",
    category: "power",
    expansion: "Nationally Significant Infrastructure Project (England)",
    definition: "UK central-government consenting track (Development Consent Orders) for major directed infrastructure, including England's Draft National Policy Statement for Data Centres.",
  },
  {
    term: "DSIT",
    category: "power",
    expansion: "UK Dept. for Science, Innovation and Technology",
    definition: "UK government department leading the Draft National Policy Statement for Data Centres, AI Growth Zones, and Data Centre Covenant.",
  },
  {
    term: "DESNZ",
    category: "power",
    expansion: "UK Dept. for Energy Security and Net Zero",
    definition: "UK government department overseeing national energy policy, Clean Power 2030, and grid infrastructure coordination alongside Ofgem and NESO.",
  },
  {
    term: "AESO",
    category: "power",
    expansion: "Alberta Electric System Operator",
    definition: "Independent grid operator managing Alberta's wholesale power market, the 1,200 MW interim large-load cap, and the Bring Your Own Generation (BYOG) integration framework.",
  },
  {
    term: "BYOG",
    category: "power",
    expansion: "Bring Your Own Generation (Alberta AESO)",
    definition: "AESO Phase 2A framework requiring >=20 MW Alberta data centres to tether to underutilized, mothballed, or new generation with 0 MW grid bridging in BYOG1.",
  },
  {
    term: "UGU",
    aliases: ["UGU/MGU"],
    category: "power",
    expansion: "Underutilized / Mothballed Generating Unit",
    definition: "Existing Alberta generation units eligible for BYOG1 data-centre tethering under AESO's 1,250 MW system-wide cap.",
  },
  {
    term: "IESO",
    category: "power",
    expansion: "Independent Electricity System Operator (Ontario)",
    definition: "Ontario's grid operator administering Connection Assessments (CAA/DCCA) and Technical Requirements for Large Computational Loads.",
  },
  {
    term: "DCCA",
    category: "power",
    expansion: "Data Centre Connection Assessment (Ontario)",
    definition: "IESO technical system-impact review paired with Ontario's Strategic Priority Assessment (SPA) for >50 MW data-centre connection requests.",
  },
  {
    term: "SPA",
    category: "power",
    expansion: "Strategic Priority Assessment (Ontario)",
    definition: "Ontario Ministry of Economic Development, Job Creation and Trade (MEDJCT) evaluation required alongside IESO's DCCA for >50 MW data-centre ministerial approval.",
  },
  {
    term: "Régie",
    aliases: ["Régie de l'énergie"],
    category: "power",
    expansion: "Régie de l'énergie du Québec",
    definition: "Québec's independent energy regulator reviewing Hydro-Québec's proposed >5 MW data-centre rate (~13¢ CAD/kWh) and blockchain tariff adjustments.",
  },
  {
    term: "BC Hydro",
    category: "power",
    expansion: "British Columbia Hydro and Power Authority",
    definition: "BC's provincial Crown electric utility administering competitive power allocation calls (300 MW AI + 100 MW conventional data centres) under Bill 31.",
  },
  {
    term: "EED",
    category: "power",
    expansion: "EU Energy Efficiency Directive (EU 2023/1791)",
    definition: "EU framework mandating European data-centre KPI reporting (>=500 kW IT demand under Reg. (EU) 2024/1364), a common rating scheme, and upcoming Minimum Performance Standards.",
  },
  {
    term: "CRU",
    category: "power",
    expansion: "Commission for Regulation of Utilities (Ireland)",
    definition: "Ireland's energy regulator that issued the Dec 2025 Large Energy Users (LEU) Connection Policy (CRU2025236) requiring >=10 MVA data centres to bring dispatchable generation/storage and 80% additional Irish renewables.",
  },
  {
    term: "MIC",
    category: "power",
    expansion: "Maximum Import Capacity",
    definition: "Contracted maximum electrical power a data centre may draw from the grid (used by Ireland's CRU to set the 1 MVA and 10 MVA LEU thresholds).",
  },
  {
    term: "SEM",
    category: "power",
    expansion: "Single Electricity Market (Ireland)",
    definition: "All-island wholesale electricity market in which dispatchable generation/storage paired with >=10 MVA Irish data centres must actively participate under CRU2025236.",
  },
  {
    term: "ACM",
    category: "power",
    expansion: "Authority for Consumers and Markets (Netherlands)",
    definition: "Dutch energy regulator overseeing the Grid Congestion Prioritization Framework (eff. Jan 1, 2026), Alternative Transmission Rights (ATRs), and UIOLI/GOTORK clawback rules.",
  },
  {
    term: "ATR",
    aliases: ["ATRs", "TDTR"],
    category: "power",
    expansion: "Alternative Transmission Rights (Netherlands)",
    definition: "Non-firm Dutch grid-access contracts (including off-peak and time-duration-bound TDTR contracts) granting discounted transmission access outside congested peak hours.",
  },
  {
    term: "GOTORK",
    aliases: ["UIOLI/GOTORK", "UIOLI"],
    category: "power",
    expansion: "Gebruik Op Tijd Of Raak het Kwijt (Use-It-Or-Lose-It)",
    definition: "Dutch grid-code rule enabling system operators to reduce unused reserved MV/HV transport capacity in congested areas (2-year utilization benchmark).",
  },
  {
    term: "EnEfG",
    category: "power",
    expansion: "German Energy Efficiency Act (Energieeffizienzgesetz)",
    definition: "German federal statute (§§ 11-13) mandating PUE <=1.2 & 10%-20% waste-heat reuse for new data centres, 100% renewable electricity from Jan 1, 2027, and PUE <=1.5 for existing sites from Jul 1, 2027.",
  },
  {
    term: "BNetzA",
    category: "power",
    expansion: "Bundesnetzagentur (German Federal Network Agency)",
    definition: "Germany's energy regulator overseeing the Electricity Network Development Plan (NEP 2025-2037/2045) and the AgNes network-tariff overhaul (GBK-25-01-1#3).",
  },
  {
    term: "AgNes",
    category: "power",
    expansion: "Allgemeine Netzentgeltsystematik Strom (BNetzA)",
    definition: "German network-tariff framework proceeding (GBK-25-01-1#3) replacing StromNEV from 2029, evaluating capacity pricing, standing charges, and storage tariffs.",
  },
  {
    term: "PUE",
    category: "power",
    expansion: "Power Usage Effectiveness",
    definition: "Ratio of total data-centre facility energy to IT equipment energy (1.0 is theoretical ideal; German EnEfG mandates <=1.2 for new builds and <=1.5 for existing sites from Jul 2027).",
  },
  {
    term: "AEMC",
    category: "power",
    expansion: "Australian Energy Market Commission",
    definition: "Australia's independent energy market rule maker governing the National Electricity Rules, including Package 2 (>=30 MW inverter-based load standards) and ERC0448/ERC0456 network cost-recovery reforms.",
  },
  {
    term: "AEMO",
    category: "power",
    expansion: "Australian Energy Market Operator",
    definition: "Australia's independent grid and market operator for the NEM and WEM, publishing the 2026 ESOO & ISP projecting NEM data-centre demand to rise from 5 TWh to 34 TWh by 2035-36.",
  },
  {
    term: "NEM",
    category: "power",
    expansion: "National Electricity Market (Australia)",
    definition: "Eastern and south-eastern Australian interconnected wholesale electricity market spanning NSW, Victoria, Queensland, South Australia, Tasmania, and the ACT.",
  },
  {
    term: "IBL",
    aliases: ["IBLs"],
    category: "power",
    expansion: "Inverter-Based Load (Australia NEM)",
    definition: "Large power-electronics load (such as a >=30 MW data centre) subject to AEMC Package 2 fault ride-through standards and cumulative cluster impact studies.",
  },
  {
    term: "ESOO",
    category: "power",
    expansion: "Electricity Statement of Opportunities (AEMO)",
    definition: "Annual 10-year reliability and load-forecast report published by AEMO quantifying emerging NEM demand drivers including hyperscale AI data centres.",
  },
  {
    term: "ASIC",
    category: "compute",
    expansion: "Australian Securities and Investments Commission",
    definition: "Australia's financial markets regulator overseeing securities/futures Market Integrity Rules (including 2028 AI/automated trading controls) and the Digital Assets Framework (CP 392).",
  },
];

// Build lookup map & single compiled regex (longest tokens first)
const ENTRY_BY_KEY = new Map();
const MATCH_TOKENS = [];

for (const entry of GLOSSARY_ENTRIES) {
  const keys = [entry.term, ...(entry.aliases || [])];
  for (const k of keys) {
    ENTRY_BY_KEY.set(k.toLowerCase(), entry);
    MATCH_TOKENS.push(k);
  }
}

MATCH_TOKENS.sort((a, b) => b.length - a.length);

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Match tokens with clean non-alphanumeric boundaries so "40.3", "T&D", and "SB 6" work accurately
const GLOSSARY_RE = new RegExp(
  `(?<![A-Za-z0-9])(${MATCH_TOKENS.map(escapeRegex).join("|")})(?![A-Za-z0-9])`,
  "g"
);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

/**
 * Append plain text to `parent`, wrapping the first occurrence of any glossary term
 * in an accessible `<abbr class="glossary-term">` node (zero innerHTML).
 */
export function appendWithGlossary(parent, text, seenTerms = null) {
  if (!text || typeof text !== "string") return;
  const seen = seenTerms || new Set();
  GLOSSARY_RE.lastIndex = 0;

  let lastIdx = 0;
  let match;
  while ((match = GLOSSARY_RE.exec(text)) !== null) {
    const matchedText = match[1];
    const entry = ENTRY_BY_KEY.get(matchedText.toLowerCase());
    if (!entry) continue;

    if (seen.has(entry.term)) continue;
    seen.add(entry.term);

    if (match.index > lastIdx) {
      parent.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
    }

    const abbr = document.createElement("abbr");
    abbr.className = "glossary-term";
    abbr.tabIndex = 0;
    abbr.dataset.term = entry.term;
    abbr.title = `${entry.expansion} — ${entry.definition}`;
    abbr.textContent = matchedText;
    parent.appendChild(abbr);

    lastIdx = match.index + matchedText.length;
  }

  if (lastIdx < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
}

export function initGlossary({ onClosePopovers } = {}) {
  // 1. Lightweight floating hover/focus/tap tooltip for inline .glossary-term elements
  const tooltip = el("div", "glossary-tooltip hidden");
  tooltip.id = "glossary-floating-tooltip";
  tooltip.setAttribute("role", "tooltip");
  document.body.appendChild(tooltip);

  let activeTermEl = null;
  let lastShownAt = 0;

  function hideTooltip() {
    if (activeTermEl) {
      activeTermEl.removeAttribute("aria-describedby");
      activeTermEl = null;
    }
    tooltip.classList.add("hidden");
  }

  function positionTooltip(termEl) {
    const rect = termEl.getBoundingClientRect();
    const tRect = tooltip.getBoundingClientRect();
    const margin = 10;
    let top = rect.bottom + 8;
    if (top + tRect.height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - tRect.height - 8);
    }
    let left = rect.left;
    if (left + tRect.width > window.innerWidth - margin) {
      left = window.innerWidth - tRect.width - margin;
    }
    left = Math.max(margin, left);

    tooltip.style.top = `${Math.round(top)}px`;
    tooltip.style.left = `${Math.round(left)}px`;
  }

  function showTooltip(termEl) {
    const entry = ENTRY_BY_KEY.get((termEl.dataset.term || "").toLowerCase());
    if (!entry) return;
    if (activeTermEl && activeTermEl !== termEl) {
      activeTermEl.removeAttribute("aria-describedby");
    }
    activeTermEl = termEl;
    lastShownAt = Date.now();
    termEl.setAttribute("aria-describedby", tooltip.id);

    tooltip.replaceChildren();
    const head = el("div", "glossary-tooltip-head");
    head.appendChild(el("strong", "", entry.term));
    head.appendChild(el("span", "glossary-tooltip-exp", entry.expansion));
    tooltip.append(head, el("p", "glossary-tooltip-def", entry.definition));
    tooltip.classList.remove("hidden");
    positionTooltip(termEl);
  }

  document.addEventListener("mouseover", (e) => {
    const term = e.target.closest?.(".glossary-term");
    if (term) showTooltip(term);
  });

  document.addEventListener("mouseout", (e) => {
    const term = e.target.closest?.(".glossary-term");
    if (term && term === activeTermEl) hideTooltip();
  });

  document.addEventListener("focusin", (e) => {
    const term = e.target.closest?.(".glossary-term");
    if (term) showTooltip(term);
    else if (activeTermEl) hideTooltip();
  });

  document.addEventListener("click", (e) => {
    const term = e.target.closest?.(".glossary-term");
    if (term) {
      e.preventDefault();
      e.stopPropagation();
      if (activeTermEl === term && !tooltip.classList.contains("hidden")) hideTooltip();
      else showTooltip(term);
      return;
    }
    if (activeTermEl && !e.target.closest?.("#glossary-floating-tooltip")) {
      hideTooltip();
    }
  });

  window.addEventListener(
    "scroll",
    () => {
      if (!activeTermEl || tooltip.classList.contains("hidden")) return;
      if (Date.now() - lastShownAt < 250) {
        positionTooltip(activeTermEl);
      } else {
        hideTooltip();
      }
    },
    true
  );
  window.addEventListener("resize", hideTooltip);

  // 2. Searchable Glossary Modal
  const backdrop = el("div", "glossary-modal-backdrop hidden");
  const modal = el("div", "glossary-modal hidden");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-labelledby", "glossary-modal-title");
  modal.tabIndex = -1;

  const modalHeader = el("div", "glossary-modal-header");
  const titleWrap = el("div");
  const titleEl = el("h2", "glossary-modal-title", "Cross-Sector Acronym Glossary");
  titleEl.id = "glossary-modal-title";
  titleWrap.append(
    titleEl,
    el("p", "glossary-modal-sub", "Hover or tap any dotted-underlined acronym on a card for an inline definition.")
  );
  const closeBtn = el("button", "btn btn-subtle btn-sm", "Close");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close acronym glossary");
  modalHeader.append(titleWrap, closeBtn);

  const searchWrap = el("div", "glossary-search-wrap");
  const searchLabel = el("label", "sr-only", "Filter glossary acronyms");
  searchLabel.htmlFor = "glossary-search-input";
  const searchInput = el("input", "glossary-search-input");
  searchInput.id = "glossary-search-input";
  searchInput.type = "search";
  searchInput.placeholder = "Filter terms (e.g., BRA, 40.3, CIAC, DCM)…";
  searchInput.autocomplete = "off";
  searchWrap.append(searchLabel, searchInput);

  const listWrap = el("div", "glossary-list-wrap");
  modal.append(modalHeader, searchWrap, listWrap);
  document.body.append(backdrop, modal);

  let modalOpen = false;
  let returnFocusEl = null;

  function renderGlossaryList(query = "") {
    listWrap.replaceChildren();
    const q = query.trim().toLowerCase();
    const matches = GLOSSARY_ENTRIES.filter((item) => {
      if (!q) return true;
      return (
        item.term.toLowerCase().includes(q) ||
        item.expansion.toLowerCase().includes(q) ||
        item.definition.toLowerCase().includes(q)
      );
    });

    if (!matches.length) {
      listWrap.appendChild(el("p", "glossary-empty", `No glossary terms match "${query}".`));
      return;
    }

    for (const [cat, heading] of [
      ["compute", "Compute, Export Controls & Derivatives (CFTC / FCA / ESMA / ASIC / BIS)"],
      ["power", "Power & Grid Markets (US, UK, Canada, EU & Australia)"],
    ]) {
      const group = matches.filter((m) => m.category === cat);
      if (!group.length) continue;
      const sec = el("section", "glossary-group");
      sec.appendChild(el("h3", "glossary-group-heading", heading));
      const dl = el("dl", "glossary-dl");
      for (const item of group) {
        const row = el("div", "glossary-row");
        const dt = el("dt", "glossary-dt");
        dt.appendChild(el("span", `glossary-pill glossary-pill-${cat}`, item.term));
        dt.appendChild(el("span", "glossary-exp", item.expansion));
        const dd = el("dd", "glossary-dd", item.definition);
        row.append(dt, dd);
        dl.appendChild(row);
      }
      sec.appendChild(dl);
      listWrap.appendChild(sec);
    }
  }

  function openGlossary(triggerEl) {
    if (typeof onClosePopovers === "function") onClosePopovers();
    hideTooltip();
    returnFocusEl = triggerEl || document.activeElement;
    modalOpen = true;
    searchInput.value = "";
    renderGlossaryList("");
    backdrop.classList.remove("hidden");
    modal.classList.remove("hidden");
    searchInput.focus();
  }

  function closeGlossary() {
    if (!modalOpen) return;
    modalOpen = false;
    backdrop.classList.add("hidden");
    modal.classList.add("hidden");
    if (returnFocusEl && typeof returnFocusEl.focus === "function") {
      returnFocusEl.focus();
    }
    returnFocusEl = null;
  }

  searchInput.addEventListener("input", () => renderGlossaryList(searchInput.value));
  closeBtn.addEventListener("click", closeGlossary);
  backdrop.addEventListener("click", closeGlossary);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (modalOpen) {
        e.preventDefault();
        closeGlossary();
        return;
      }
      if (activeTermEl) {
        hideTooltip();
      }
    }
    if (modalOpen && e.key === "Tab") {
      const focusables = modal.querySelectorAll('button:not([disabled]), input, a[href], [tabindex]:not([tabindex="-1"])');
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  document.getElementById("glossary-btn")?.addEventListener("click", (e) => openGlossary(e.currentTarget));
  document.getElementById("mobile-glossary-btn")?.addEventListener("click", (e) => openGlossary(e.currentTarget));

  return { openGlossary, closeGlossary };
}
