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
    aliases: ["Reg 40.3", "Reg. 40.3", "Regulation 40.3"],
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
    aliases: ["VA SCC"],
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
    aliases: ["BYOG1"],
    category: "power",
    expansion: "Bring Your Own Generation (Alberta AESO)",
    definition: "AESO Phase 2A framework requiring >=20 MW Alberta data centres to tether to underutilized, mothballed, or new generation with 0 MW grid bridging in BYOG1.",
  },
  {
    term: "UGU",
    aliases: ["UGU/MGU", "UGUs/MGUs"],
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

  // Additional Compute, Derivatives & Exchange Terms
  {
    term: "NYMEX",
    aliases: ["CME"],
    category: "compute",
    expansion: "New York Mercantile Exchange (CME Group)",
    definition: "CFTC-regulated DCM that filed Submission 26-370 under Reg. 40.3 to list Silicon Data H100 (GPU1) and B200 (GPU2) monthly linear GPU rental index futures (730 GPU-hours per contract).",
  },
  {
    term: "ICE",
    category: "compute",
    expansion: "ICE Futures U.S.",
    definition: "CFTC-regulated DCM proposing Ornn OCPI H100 (HPR) and B200 (BKL) linear monthly compute futures sized to the exact hours in each calendar month.",
  },
  {
    term: "QCX",
    category: "compute",
    expansion: "QCX LLC (Polymarket US)",
    definition: "CFTC-regulated DCM that self-certified $1.00 fully collateralized binary event contracts (CIVC) settling on Ornn GPU (OCPI) and token (OTPI) price indexes.",
  },
  {
    term: "CIVC",
    category: "compute",
    expansion: "Compute Index Value Contracts (QCX / Polymarket US)",
    definition: "$1.00 binary event contracts self-certified by QCX/Polymarket US that pay out based on daily Ornn compute and token index thresholds rather than linear monthly GPU-hour strips.",
  },
  {
    term: "OTPI",
    category: "compute",
    expansion: "Ornn Token Price Index",
    definition: "AI inference token-pricing benchmark published by Ornn and referenced alongside OCPI in QCX/Polymarket US binary event contracts.",
  },
  {
    term: "GPU1",
    aliases: ["GPU2"],
    category: "compute",
    expansion: "NYMEX Silicon Data H100 / B200 Futures Tickers",
    definition: "Proposed NYMEX monthly linear GPU rental index futures contracts (GPU1 for H100, GPU2 for B200), each sized to a fixed 730 GPU-hours.",
  },
  {
    term: "HPR",
    aliases: ["BKL"],
    category: "compute",
    expansion: "ICE Ornn OCPI H100 / B200 Futures Tickers",
    definition: "Proposed ICE Futures U.S. monthly linear GPU index futures (HPR for Hopper H100, BKL for Blackwell B200), sized to exact calendar-month hours.",
  },
  {
    term: "OTC",
    category: "compute",
    expansion: "Over-the-Counter Derivatives",
    definition: "Privately negotiated bilateral swaps or forward contracts traded off-exchange (outside a CFTC-regulated DCM), carrying bilateral counterparty risk rather than clearinghouse margining.",
  },
  {
    term: "MiFID II",
    aliases: ["MiFIR"],
    category: "compute",
    expansion: "EU Markets in Financial Instruments Directive II / Regulation",
    definition: "Core European Union financial-markets framework administered by ESMA governing regulated trading venues, commodity derivatives position limits (RTS 21a), and weekly position reporting.",
  },
  {
    term: "KYC",
    category: "compute",
    expansion: "Know Your Customer (BIS Compute / Foundry Compliance)",
    definition: "Customer due-diligence and end-user verification mandates proposed or enforced by BIS for advanced semiconductor foundries and remote-access AI compute providers.",
  },
  {
    term: "Self-Certification",
    aliases: ["Reg 40.2", "Reg. 40.2"],
    category: "compute",
    modalOnly: true,
    expansion: "CFTC Regulation 40.2 Exchange Product Listing",
    definition: "Expedited 1-business-day CFTC filing path allowing a DCM to list a new contract on its own certification of Commodity Exchange Act compliance, contrasted with voluntary 45-day Reg. 40.3 approval.",
  },
  {
    term: "Core Principle 3",
    category: "compute",
    modalOnly: true,
    expansion: "CEA DCM Core Principle 3 (Anti-Manipulation)",
    definition: "Statutory Commodity Exchange Act requirement mandating that exchanges list only contracts whose underlying index or delivery mechanism is not readily susceptible to manipulation.",
  },
  {
    term: "Compute Spark Spread",
    aliases: ["Spark Spread"],
    category: "compute",
    modalOnly: true,
    expansion: "Compute Revenue Minus Power Input Cost",
    definition: "Analogy borrowed from power markets comparing GPU rental revenue against electricity cost; variable power is ~4% of GPU rent while fixed utility tariffs act as access gates, breaking simple two-leg spread hedges.",
  },
  {
    term: "Variation Margin",
    aliases: ["VM"],
    category: "compute",
    modalOnly: true,
    expansion: "Daily Mark-to-Market Futures Cash Settlement",
    definition: "Cash collateral posted daily to a clearinghouse when open futures move against a hedger; for a merchant operator short GPU futures, a spot rally triggers immediate liquidity calls before receivables arrive.",
  },
  {
    term: "Wrong-Way Risk",
    category: "compute",
    modalOnly: true,
    expansion: "Adverse Correlation Between Hedge Liability & Operational Stress",
    definition: "Structural risk that a derivative loss or margin call spikes at the exact moment physical cash flow or creditworthiness deteriorates (e.g., mandatory curtailment cutting GPU output during a spot rally).",
  },
  {
    term: "Basis Risk",
    aliases: ["Price basis"],
    category: "compute",
    modalOnly: true,
    expansion: "Index-to-Physical Price Divergence",
    definition: "Risk that a hedged operator's realized GPU rental rate (by cluster spec, region, or SLA tier) diverges from the benchmark futures index (Silicon Data or Ornn OCPI), leaving residual P&L mismatch.",
  },
  {
    term: "Quantity Mismatch",
    aliases: ["Availability mismatch", "excess-short"],
    category: "compute",
    modalOnly: true,
    expansion: "Over-Hedged Volume Risk Under Curtailment",
    definition: "Shortfall that arises when grid curtailment or hardware outage cuts deliverable GPU-hours below a fixed short futures position, turning the excess short leg into an unhedged loss if spot prices rally.",
  },

  // Additional Power, Utility Tariff & Interconnection Terms
  {
    term: "MW",
    aliases: ["GW"],
    category: "power",
    modalOnly: true,
    expansion: "Megawatt (and Gigawatt = 1,000 MW)",
    definition: "Unit of real electrical power measuring data-center load and grid capacity; tariff thresholds (e.g., 25 MW, 75 MW, 100 MW) determine which campuses face large-load collateral and minimum-bill rules.",
  },
  {
    term: "MVA",
    category: "power",
    expansion: "Megavolt-Ampere (Apparent Power)",
    definition: "Unit of total electrical capacity (real power MW divided by Power Factor); utilities such as Dominion Energy size substation equipment and upfront collateral ($1.5M/MVA) on MVA rather than MW.",
  },
  {
    term: "Critical IT MW",
    aliases: ["IT MW"],
    category: "power",
    expansion: "Critical IT Load vs. Metered Utility MW",
    definition: "Electrical power delivered strictly to servers and compute hardware (Critical IT MW), distinct from total Utility/Facility MW, which multiplies Critical IT MW by PUE to include cooling and distribution losses.",
  },
  {
    term: "Power Factor",
    category: "power",
    modalOnly: true,
    expansion: "Ratio of Real Power (MW) to Apparent Power (MVA)",
    definition: "Electrical efficiency metric (typically 0.90–0.98 for data centers) converting contracted MW into billed MVA (MVA = MW / Power Factor), directly increasing MVA-denominated utility collateral bills.",
  },
  {
    term: "Load Factor",
    category: "power",
    modalOnly: true,
    expansion: "Average Load Divided by Peak Demand",
    definition: "Ratio of a campus's average electricity consumption to peak contracted demand; tariffs like Dominion Schedule GS-5 (>=75% load factor) use high load-factor thresholds to isolate data centers.",
  },
  {
    term: "MAC",
    category: "power",
    expansion: "Material Adverse Change (Utility Collateral Trigger)",
    definition: "Tariff or credit-agreement clause (e.g., Dominion Section XXVII.D) allowing a utility to demand immediate full replacement collateral—under threat of disconnection—if a customer or guarantor loses IG status.",
  },
  {
    term: "ESA",
    aliases: ["ESAs"],
    category: "power",
    expansion: "Electric Service Agreement / Energy Supply Agreement",
    definition: "Bilateral long-term utility contract (often 10–15 years) locking in contracted MW, ramp schedules, minimum-demand floors, collateral, and exit fees for a large-load data-center campus.",
  },
  {
    term: "SLLIA",
    aliases: ["SLLIAs"],
    category: "power",
    expansion: "Standard Large Load Interconnection Agreement (Texas / ERCOT)",
    definition: "Standardized Texas utility interconnection contract under PUCT 16 TAC §25.194 governing >=75 MW ERCOT loads, upfront financial security (max($50k/MW, allocated upgrades)), and 24-month forfeiture rules.",
  },
  {
    term: "Batch Zero",
    category: "power",
    expansion: "ERCOT Initial Large-Load Cluster Study Batch (PGRR 145)",
    definition: "ERCOT's inaugural transition batch auditing and grouping existing >=75 MW interconnection requests (344 qualified loads / 180.1 GW headline) to separate viable projects from speculative queue inflation.",
  },
  {
    term: "Schedule GS-5",
    aliases: ["GS-5"],
    category: "power",
    expansion: "Dominion Energy Virginia Large-Load Rate Class (PUR-2025-00058)",
    definition: "Virginia SCC-approved tariff effective Jan 1, 2027 for >=25 MW, >=75% load-factor customers, imposing 14-year contracts, 85% T&D / 60% generation minimum bills, and Section XXVII collateral.",
  },
  {
    term: "Section XXVII",
    aliases: ["Sec. XXVII"],
    category: "power",
    expansion: "Dominion Energy Virginia High-Load Collateral & Terms",
    definition: "General terms paired with Schedule GS-5 applying $1.5M/MVA upfront security (70% exemption for BBB-/Baa3 customers or qualifying parental guaranties), MAC downgrade calls, and remaining-minimum exit fees.",
  },
  {
    term: "Schedule DCT",
    category: "power",
    expansion: "AEP Ohio Data Center Tariff (Sheet 223-4)",
    definition: "PUCO-approved Ohio tariff setting tiered post-ramp minimum demand floors up to 85% of contract capacity, 11-month demand ratchets, affiliated load stacking, and 8-year post-ramp terms for >=25 MW loads.",
  },
  {
    term: "Demand Ratchet",
    category: "power",
    modalOnly: true,
    expansion: "Peak-Demand Minimum Billing Floor",
    definition: "Utility billing rule (e.g., AEP Ohio's 11-month 85% ratchet) locking monthly demand charges to a high share of a site's highest recorded peak over the prior year even if utilization drops.",
  },
  {
    term: "Ramp Schedule",
    aliases: ["ramp period"],
    category: "power",
    modalOnly: true,
    expansion: "Phased Contract Capacity Build-Up",
    definition: "Multi-year glide path (typically up to 4 years under GS-5 or Schedule DCT) allowing a new data center to phase in contracted MW before full post-ramp take-or-pay minimum billing floors begin.",
  },
  {
    term: "Take-or-Pay",
    aliases: ["minimum demand floor", "minimum-bill"],
    category: "power",
    modalOnly: true,
    expansion: "Minimum Monthly Utility Billing Floor",
    definition: "Contractual obligation requiring a data-center customer to pay for a fixed percentage (typically 60%–100%) of contracted capacity regardless of actual usage, turning power bills into debt-like fixed liabilities.",
  },
  {
    term: "BPA",
    category: "power",
    expansion: "Bonneville Power Administration",
    definition: "Federal Power Marketing Administration operating the Pacific Northwest high-voltage transmission backbone (47.8 GW active load queue) and running the Grid Access Transformation (GAT) / BP-27R & TC-27R proceedings.",
  },
  {
    term: "GAT",
    category: "power",
    expansion: "Grid Access Transformation (BPA)",
    definition: "Bonneville Power Administration's overarching reform initiative (encompassing SPRINT, PLAID, and TOS) redesigning Pacific Northwest transmission access for large loads.",
  },
  {
    term: "RAPID",
    category: "power",
    expansion: "Rapid Process for Interconnection Determinations (BPA)",
    definition: "BPA initiative paired with GAT/SPRINT aimed at streamlining large-load transmission interconnection studies and queue determinations in the Pacific Northwest.",
  },
  {
    term: "SPRINT",
    category: "power",
    expansion: "Speed to Power Request for Interim Non-Firm Transmission (BPA)",
    definition: "BPA's proposed open-season mechanism offering rapid interim non-firm transmission (LT-NF-PTP) to Pacific Northwest large loads ahead of long-term network upgrades.",
  },
  {
    term: "PLAID",
    category: "power",
    expansion: "Paired Load and Integrated Dispatch (BPA)",
    definition: "BPA's proposed co-located generation pathway pairing large loads with dedicated power plants or dispatchable resources to relieve transmission congestion.",
  },
  {
    term: "LT-NF-PTP",
    category: "power",
    expansion: "Long-Term Non-Firm Point-to-Point Transmission (BPA)",
    definition: "Proposed BPA interruptible transmission product ($2.043/kW-month) for SPRINT/PLAID large loads carrying NERC Priority 5 curtailment risk and no redirect or deferral rights.",
  },
  {
    term: "NERC Priority 5",
    aliases: ["Priority 5"],
    category: "power",
    expansion: "Interruptible Transmission Curtailment Priority Tier",
    definition: "NERC transmission-loading-relief priority tier assigned to long-term non-firm transmission (such as BPA's LT-NF-PTP), meaning flows curtail ahead of firm network and point-to-point service during congestion.",
  },
  {
    term: "TOS",
    category: "power",
    expansion: "Transmission Open Season (BPA)",
    definition: "BPA's long-term transmission allocation process establishing a pathway from interim non-firm access (SPRINT) to permanent firm transmission service.",
  },
  {
    term: "SPP",
    category: "power",
    expansion: "Southwest Power Pool",
    definition: "Regional transmission organization operating wholesale power markets and transmission across 14 central U.S. states, administering the HILL and Conditional HILL Service (CHILLS) large-load frameworks.",
  },
  {
    term: "CHILLS",
    category: "power",
    expansion: "Conditional HILL Service (SPP)",
    definition: "Proposed SPP conditional/curtailable large-load interconnection tier evaluated alongside HILL in FERC's EL26-68 show-cause proceeding.",
  },
  {
    term: "MISO",
    category: "power",
    expansion: "Midcontinent Independent System Operator",
    definition: "Multi-state U.S. grid operator covering 15 Midwest/South states (including Louisiana and Wisconsin), overseeing transmission queues and resource adequacy for major AI campuses.",
  },
  {
    term: "CAISO",
    category: "power",
    expansion: "California Independent System Operator",
    definition: "Grid operator managing ~80% of California's high-voltage transmission system and wholesale power markets alongside CPUC retail tariffs such as PG&E Rule 30.",
  },
  {
    term: "WECC",
    category: "power",
    expansion: "Western Electricity Coordinating Council",
    definition: "Regional NERC reliability entity overseeing the Western Interconnection across 14 western U.S. states, British Columbia, and Alberta.",
  },
  {
    term: "FPA",
    aliases: ["Section 205", "Section 206"],
    category: "power",
    expansion: "Federal Power Act",
    definition: "Core U.S. federal electricity statute under which utilities and RTOs submit voluntary tariff filings (Section 205) and FERC investigates unjust or unreasonable rates via show-cause orders (Section 206).",
  },
  {
    term: "Ride-Through",
    category: "power",
    expansion: "Fault & Voltage Ride-Through Standard",
    definition: "Reliability standard (under NERC CLO rules, ERCOT SB 6, and Australia AEMC Package 2) requiring large data centers to stay connected during brief grid voltage or frequency disturbances instead of tripping offline.",
  },
  {
    term: "BTM",
    aliases: ["behind-the-meter"],
    category: "power",
    expansion: "Behind-the-Meter / Co-Located Load",
    definition: "Arrangement connecting a data center directly to an adjacent power plant without taking standard retail grid delivery, raising FERC and state disputes over transmission cost allocation and backup service.",
  },
  {
    term: "Curate",
    category: "power",
    expansion: "Ofgem Demand Connections Reform Consultation (Great Britain)",
    definition: "Ofgem's July 2026 consultation proposing forfeitable Data Centre Commitment Fees (DCCF) for >=40 MW sites and binding queue progression milestones (M0.5.Dc, M2.Dc, M6.Dc) for >=10 MW data centres.",
  },
  {
    term: "Gate 2",
    aliases: ["Gate 1"],
    category: "power",
    expansion: "NESO TMO4+ Grid Queue Readiness Gates (Great Britain)",
    definition: "Two-stage British grid-connection filter replacing first-come-first-served queues: Gate 1 grants an indicative slot, while Gate 2 requires land rights and project readiness to lock a firm connection date.",
  },
  {
    term: "CUSC",
    aliases: ["M6.Dc"],
    category: "power",
    expansion: "Connection and Use of System Code (Great Britain)",
    definition: "Contractual grid-access code governing GB transmission connections; Section 15 sets security instruments (bank L/Cs, cash, parent bonds) and proposed milestone M6.Dc adds BBB-/Baa3 credit and offtaker gates.",
  },
  {
    term: "DTS",
    category: "power",
    expansion: "Demand Transmission Service (Alberta AESO)",
    definition: "Standard firm transmission delivery tariff in Alberta; AESO capped non-tethered data-centre DTS allocations at 1,200 MW and paused new DTS contracts pending BYOG rollout.",
  },
  {
    term: "LEU",
    aliases: ["LEUs"],
    category: "power",
    expansion: "Large Energy User (Ireland CRU)",
    definition: "Irish regulatory category under CRU2025236 for >=1 MVA and >=10 MVA grid connections requiring data centres to bring dispatchable generation/BESS participating in the SEM plus 80% additional Irish renewables.",
  },
  {
    term: "BESS",
    category: "power",
    expansion: "Battery Energy Storage System",
    definition: "Utility-scale battery storage paired with data centers or substations to provide backup power, peak shaving, or mandatory dispatchable capacity (e.g., Ireland CRU LEU policy and Germany AgNes reform).",
  },
  {
    term: "TCEQ",
    category: "power",
    expansion: "Texas Commission on Environmental Quality",
    definition: "Texas environmental permitting agency overseeing air and backup-generator permits for data-center campuses and behind-the-meter generation.",
  },
  {
    term: "IURC",
    category: "power",
    expansion: "Indiana Utility Regulatory Commission",
    definition: "Indiana state utility regulator overseeing Indiana Michigan Power (I&M) large-load tariff settlements (Cause No. 46097).",
  },
  {
    term: "GA PSC",
    category: "power",
    expansion: "Georgia Public Service Commission",
    definition: "Georgia utility regulator overseeing Georgia Power large-load contracting, cost-causation rules, and Integrated Resource Plan (IRP) capacity certifications.",
  },
  {
    term: "PA PUC",
    category: "power",
    expansion: "Pennsylvania Public Utility Commission",
    definition: "Pennsylvania utility regulator overseeing large-load model tariff frameworks (M-2025-3054271) in the PJM footprint.",
  },
  {
    term: "OATT",
    category: "power",
    expansion: "Open Access Transmission Tariff",
    definition: "FERC-regulated tariff setting non-discriminatory terms, interconnection procedures, and rates for high-voltage transmission service across U.S. utilities and RTOs.",
  },
  {
    term: "PPA",
    aliases: ["PPAs"],
    category: "power",
    expansion: "Power Purchase Agreement",
    definition: "Long-term contract to buy electricity from a specific generator or portfolio at a negotiated fixed or indexed price, distinct from regulated utility transmission delivery tariffs.",
  },
  {
    term: "SLA",
    aliases: ["SLAs"],
    category: "power",
    expansion: "Service-Level Agreement",
    definition: "Contractual uptime and power-availability guarantee between a data-center landlord, neocloud, and customer, typically backed by rent credits or termination rights on repeated outages.",
  },
  {
    term: "TSO",
    aliases: ["TSOs"],
    category: "power",
    expansion: "Transmission System Operator",
    definition: "Entity owning and operating high-voltage electricity transmission grids (standard European and UK term, e.g., TenneT, 50Hertz, EirGrid).",
  },
  {
    term: "HVDC",
    category: "power",
    expansion: "High-Voltage Direct Current",
    definition: "Long-distance bulk electricity transmission technology used to move wind and renewable power across regions (central to Germany's BNetzA NEP grid expansion).",
  },
  {
    term: "ISP",
    category: "power",
    expansion: "Integrated System Plan (Australia AEMO)",
    definition: "AEMO's biennial 20-year roadmap for transmission, generation, and storage build-out across Australia's National Electricity Market, incorporating hyperscale data-centre load scenarios.",
  },
  {
    term: "NPS",
    category: "power",
    expansion: "National Policy Statement for Data Centres (UK DSIT)",
    definition: "UK planning policy framework enabling large data centres in England to opt into central-government NSIP consenting (Development Consent Orders).",
  },
  {
    term: "OIV",
    category: "power",
    expansion: "Operational Integration and Visibility (Australia AEMC)",
    definition: "AEMC consultation paired with Package 2 examining real-time operational telemetry, visibility, and control rules for >=30 MW inverter-based loads (data centres) in Australia's NEM.",
  },

  // AI Credit, Project Finance & Private Credit (SEC EDGAR / BDCs)
  {
    term: "BDC",
    aliases: ["BDCs"],
    category: "credit",
    expansion: "Business Development Company",
    definition: "SEC-registered closed-end investment fund (filing quarterly Form 10-Q schedules of investments) that lends directly to middle-market and AI infrastructure borrowers.",
  },
  {
    term: "ASC 820",
    category: "credit",
    expansion: "Accounting Standards Codification Topic 820 (Fair Value Measurement)",
    definition: "U.S. GAAP standard governing how BDCs and funds estimate quarterly loan fair value across a three-tier input hierarchy (Level 1 quoted, Level 2 observable, Level 3 unobservable).",
  },
  {
    term: "Level 2",
    category: "credit",
    expansion: "ASC 820 Level 2 Fair Value",
    definition: "Fair-value classification for debt valued using observable market inputs such as broker quotes or comparable-loan spreads rather than purely internal models.",
  },
  {
    term: "Level 3",
    aliases: ["L3"],
    category: "credit",
    expansion: "ASC 820 Level 3 Fair Value",
    definition: "Fair-value classification for illiquid private-credit loans valued via unobservable internal assumptions (e.g., discounted cash-flow models), where cross-fund mark dispersion is typically widest.",
  },
  {
    term: "DDTL",
    aliases: ["DDTLs"],
    category: "credit",
    expansion: "Delayed-Draw Term Loan",
    definition: "Committed term loan drawn in tranches over time as hardware deliveries, data-center build milestones, or customer contracts are met (widely used by CoreWeave and private-credit lenders).",
  },
  {
    term: "SOFR",
    category: "credit",
    expansion: "Secured Overnight Financing Rate",
    definition: "Primary U.S. dollar floating-rate benchmark replacing LIBOR; floating-rate AI infrastructure debt is typically quoted as SOFR plus a credit spread in basis points (e.g., SOFR + 400 bps).",
  },
  {
    term: "EURIBOR",
    category: "credit",
    expansion: "Euro Interbank Offered Rate",
    definition: "European benchmark interest rate used to price euro-denominated data-center term loans and revolving credit facilities.",
  },
  {
    term: "SPV",
    aliases: ["SPVs"],
    category: "credit",
    expansion: "Special-Purpose Vehicle",
    definition: "Ring-fenced subsidiary created to hold specific GPUs, data-center real estate, or customer contracts and issue asset-backed or project-finance debt isolated from the parent balance sheet.",
  },
  {
    term: "DSCR",
    category: "credit",
    expansion: "Debt Service Coverage Ratio",
    definition: "Ratio of net operating cash flow (or EBITDA) to scheduled principal and interest payments; lenders enforce minimum DSCR covenants (e.g., 1.15x–1.35x) to trap cash or block distributions if coverage falls.",
  },
  {
    term: "DSRA",
    category: "credit",
    expansion: "Debt Service Reserve Account",
    definition: "Restricted cash reserve (typically 3–6 months of principal and interest) funded inside a project SPV to cover debt service during lease ramps, outages, or temporary cash-flow shortfalls.",
  },
  {
    term: "OID",
    category: "credit",
    expansion: "Original Issue Discount",
    definition: "Difference between a bond or loan's stated principal (par) and its lower initial issue price (e.g., 95.6% of par), which lifts effective yield to maturity above the stated coupon.",
  },
  {
    term: "YTM",
    category: "credit",
    expansion: "Yield to Maturity",
    definition: "Total annualized return on a fixed-rate bond held to maturity, incorporating both coupon payments and any original issue discount (OID) or premium.",
  },
  {
    term: "LTC",
    category: "credit",
    expansion: "Loan-to-Cost Ratio",
    definition: "Ratio of project-finance debt principal to total construction or hardware acquisition cost, measuring lender equity cushion during build-out.",
  },
  {
    term: "LTV",
    category: "credit",
    expansion: "Loan-to-Value Ratio",
    definition: "Ratio of debt principal to the appraised or market value of underlying GPU hardware or data-center real estate collateral.",
  },
  {
    term: "L/C",
    aliases: ["L/Cs", "LOC", "LOCs"],
    category: "credit",
    expansion: "Letter of Credit",
    definition: "Bank guarantee issued under a revolving credit facility to satisfy utility interconnection collateral, construction escrows, or lease security deposits without tying up balance-sheet cash.",
  },
  {
    term: "Revolver",
    aliases: ["RCF"],
    category: "credit",
    modalOnly: true,
    expansion: "Revolving Credit Facility",
    definition: "Committed bank credit line allowing a borrower to draw cash or issue Letters of Credit (L/Cs) up to a set limit, typically priced at SOFR plus a spread plus an unused commitment fee.",
  },
  {
    term: "Bridge Loan",
    aliases: ["364-day bridge"],
    category: "credit",
    modalOnly: true,
    expansion: "Short-Term Bridge Facility",
    definition: "Temporary financing (often 364-day bank debt with step-up spreads and cash sweeps) used to fund site acquisition or early construction until permanent Rule 144A bonds or project debt close.",
  },
  {
    term: "Rule 144A",
    aliases: ["144A"],
    category: "credit",
    expansion: "SEC Rule 144A Private Placement",
    definition: "SEC safe harbor allowing issuers to sell unregistered corporate or project-finance bonds quickly to Qualified Institutional Buyers without a full public registration statement.",
  },
  {
    term: "IG",
    aliases: ["Non-IG"],
    category: "credit",
    expansion: "Investment-Grade Credit Rating (BBB-/Baa3 or Higher)",
    definition: "Credit rating tier (BBB- or above at S&P/Fitch; Baa3 or above at Moody's) that unlocks tighter revolver spreads and major utility collateral exemptions (such as Dominion's 70% discount); borrowers below this cutoff are Non-IG.",
  },
  {
    term: "HY",
    category: "credit",
    expansion: "High-Yield (Below Investment Grade)",
    definition: "Debt or issuers rated below BBB-/Baa3 (BB+/Ba1 or lower), carrying higher credit spreads and tighter collateral or covenant requirements than investment-grade peers.",
  },
  {
    term: "REIT",
    aliases: ["REITs"],
    category: "credit",
    expansion: "Real Estate Investment Trust",
    definition: "Publicly traded real-estate company (such as Equinix, Digital Realty, or Iron Mountain) that owns income-producing data centers and typically funds portfolios via unsecured corporate debt.",
  },
  {
    term: "HoldCo",
    aliases: ["HoldCos"],
    category: "credit",
    expansion: "Holding Company",
    definition: "Parent or intermediate entity owning equity in operating or project subsidiaries; HoldCo debt is structurally subordinated to subsidiary-level OpCo or SPV debt.",
  },
  {
    term: "OpCo",
    aliases: ["OpCos"],
    category: "credit",
    expansion: "Operating Company",
    definition: "Direct asset-owning or revenue-generating subsidiary holding data-center real estate, hardware, or customer leases; OpCo lenders have a senior claim on site cash flows ahead of HoldCo creditors.",
  },
  {
    term: "Structural Subordination",
    category: "credit",
    modalOnly: true,
    expansion: "Subsidiary-Over-Parent Claim Priority",
    definition: "Ranking disadvantage of parent-level unsecured bondholders behind secured lenders at asset-holding SPVs or OpCos, who must be paid in full from subsidiary collateral before residual value flows upstream.",
  },
  {
    term: "Non-Recourse",
    category: "credit",
    modalOnly: true,
    expansion: "Non-Recourse Project Debt",
    definition: "Financing secured strictly by a specific SPV's hardware, real estate, or customer contracts, limiting lender recovery to those ring-fenced assets rather than the parent company's balance sheet.",
  },
  {
    term: "Bad-Acts Guaranty",
    aliases: ["Bad-Acts"],
    category: "credit",
    expansion: "Non-Recourse Carve-Out Guaranty",
    definition: "Limited parent guarantee on non-recourse SPV debt that triggers parent liability only for specified misconduct (e.g., fraud, misappropriation, or voluntary bankruptcy), not ordinary project default.",
  },
  {
    term: "Springing Guaranty",
    category: "credit",
    modalOnly: true,
    expansion: "Trigger-Activated Parent Guarantee",
    definition: "Conditional parent guarantee or maturity acceleration clause that remains dormant unless a defined credit, construction, or refinancing trigger occurs.",
  },
  {
    term: "Pari Passu",
    category: "credit",
    modalOnly: true,
    expansion: "Equal-Ranking Creditor Priority",
    definition: "Debt tranches or deficiency claims that share equal priority on borrower assets or cash flows, receiving pro-rata recoveries alongside one another in a restructuring.",
  },
  {
    term: "RPO",
    aliases: ["RPOs"],
    category: "credit",
    expansion: "Remaining Performance Obligations",
    definition: "GAAP disclosure of contracted future customer revenue not yet recognized (both billed deferred revenue and unbilled backlog), tracked against debt maturities to measure contract roll-off risk.",
  },
  {
    term: "Deferred Revenue",
    category: "credit",
    modalOnly: true,
    expansion: "Prepaid Unearned Customer Cash",
    definition: "Upfront customer prepayments booked as a liability until compute or colocation services are delivered; spending prepaid cash on CapEx leaves future delivery obligations without matching cash inflow.",
  },
  {
    term: "Unfunded Commitment",
    category: "credit",
    modalOnly: true,
    expansion: "Undrawn Committed Credit Exposure",
    definition: "Committed portion of a DDTL or revolver not yet drawn by the borrower; in BDC filings, unfunded commitments represent future funding obligations that may be restricted by borrowing-base or covenant limits.",
  },
  {
    term: "Mark Dispersion",
    category: "credit",
    modalOnly: true,
    expansion: "Cross-Fund Valuation Spread",
    definition: "Difference in basis points between the highest and lowest fair-value-to-par (FV/Par) marks assigned to the exact same debt tranche across different BDCs on the same reporting date.",
  },
  {
    term: "Fee Capitalization",
    category: "credit",
    modalOnly: true,
    expansion: "Capitalized Upfront Loan Fees",
    definition: "Accounting convention in which upfront commitment fees across a full credit facility are netted into the smaller funded cost basis, making a par loan appear discounted on naive FV/Par screens.",
  },
  {
    term: "Capped Calls",
    category: "credit",
    modalOnly: true,
    expansion: "Convertible Bond Anti-Dilution Hedge",
    definition: "Call-option spread bought alongside convertible senior notes to raise the effective equity conversion price and cap share dilution on the upside, without aiding principal repayment if shares stay out of the money.",
  },
  {
    term: "ATM",
    category: "credit",
    expansion: "At-the-Market Equity Program",
    definition: "Shelf equity-issuance facility allowing a public issuer to sell newly issued shares incrementally into the open market at prevailing prices to raise liquidity.",
  },
  {
    term: "FV",
    aliases: ["FV/Par", "FV/Cost"],
    category: "credit",
    expansion: "Fair Value (vs. Funded Par & Cost)",
    definition: "Estimated quarterly exit price of a BDC loan under ASC 820; compared against funded principal (FV/Par) and amortized cost (FV/Cost) to separate credit distress from OID or fee-accounting conventions.",
  },
  {
    term: "JV",
    aliases: ["JVs"],
    category: "credit",
    expansion: "Joint Venture",
    definition: "Co-owned investment or development vehicle (e.g., BDC lending JVs or REIT hyperscale xScale JVs) whose debt and fair value must be normalized on both gross and pro-rata ownership bases.",
  },
  {
    term: "EBITDA",
    category: "credit",
    expansion: "Earnings Before Interest, Taxes, Depreciation & Amortization",
    definition: "Operating cash-flow proxy used in interest-coverage ratios and leverage covenants; useful-life depreciation extensions lift GAAP operating income without changing EBITDA or cash DSCR.",
  },
  {
    term: "MOIC",
    category: "credit",
    expansion: "Multiple on Invested Capital",
    definition: "Ratio of an equity investment's current fair value to its original cost basis (e.g., 3.19x on Blue Owl's Nscale preferred equity stakes in Q3 2026 BDC filings).",
  },
  {
    term: "Powered Shell",
    category: "credit",
    modalOnly: true,
    expansion: "Core Data-Center Building & Grid Power Without IT Fit-Out",
    definition: "Base real-estate structure, substation, and utility power allocation leased to a hyperscaler or neocloud tenant that supplies its own servers, racks, and silicon refresh.",
  },
  {
    term: "Neocloud",
    aliases: ["Neoclouds"],
    category: "credit",
    modalOnly: true,
    expansion: "Specialized AI GPU Cloud Operator",
    definition: "Dedicated AI compute cloud provider (such as CoreWeave, Nebius, IREN, or Crusoe) financing large-scale GPU clusters via hardware-backed SPV debt, convertibles, and multi-year customer contracts.",
  },
  {
    term: "HPC",
    aliases: ["AI-HPC"],
    category: "credit",
    expansion: "High-Performance Computing / AI Data-Center Developer",
    definition: "Power-dense compute workloads and public infrastructure developers (such as Applied Digital, Hut 8, TeraWulf, Cipher, Core Scientific, and Galaxy) converting or building large-load campuses for AI.",
  },
  {
    term: "OEM",
    aliases: ["OEMs"],
    category: "credit",
    expansion: "Original Equipment Manufacturer (Vendor Financing)",
    definition: "Server, networking, or GPU hardware manufacturer providing direct vendor financing or equipment-lease facilities alongside bank and bond debt (e.g., CoreWeave's $7.7B OEM/software stack).",
  },
  {
    term: "Market-Cap Gate",
    category: "credit",
    modalOnly: true,
    expansion: "Equity-Value Revolver Draw Condition",
    definition: "Credit-facility covenant requiring a developer to maintain a minimum public market capitalization (e.g., $2.0B–$3.0B) to draw cash under its secured bank revolver.",
  },
  {
    term: "EDGAR",
    aliases: ["CIK"],
    category: "credit",
    expansion: "SEC Electronic Data Gathering, Analysis, and Retrieval (Central Index Key)",
    definition: "Official SEC primary-filing database (indexed by issuer CIK) from which RegWatch sources 8-K, 6-K, 10-Q, 10-K, and 424B2 AI infrastructure credit disclosures.",
  },
  {
    term: "IOSCO",
    category: "compute",
    expansion: "International Organization of Securities Commissions",
    definition: "Global standard-setter for securities and derivatives markets whose Principles for Financial Benchmarks govern settlement indices used in regulated GPU rental futures.",
  },
  {
    term: "NYISO",
    category: "power",
    expansion: "New York Independent System Operator",
    definition: "Grid operator and wholesale electricity market administrator for New York State, managing interconnection queues, capacity zones, and large-load tariffs.",
  },
  {
    term: "ISO-NE",
    category: "power",
    expansion: "ISO New England",
    definition: "Regional transmission organization operating the six-state New England bulk power grid and capacity market, including Bring Your Own New Capacity (BYONC) large-load rules.",
  },
  {
    term: "EIA",
    category: "power",
    expansion: "U.S. Energy Information Administration",
    definition: "Independent U.S. Department of Energy statistical agency publishing Form 860M generator interconnection/commissioning data, electricity pricing, and demand forecasts.",
  },
  {
    term: "NRC",
    category: "power",
    expansion: "U.S. Nuclear Regulatory Commission",
    definition: "Federal agency licensing commercial nuclear reactors, uprates, restarts, SMRs, and co-located data-center behind-the-meter nuclear power arrangements.",
  },
  {
    term: "EPA",
    category: "power",
    expansion: "U.S. Environmental Protection Agency",
    definition: "Federal environmental regulator governing Clean Air Act PSD/NSR permits, gas-turbine emissions, and backup diesel generator caps for AI campuses.",
  },
  {
    term: "USDM",
    category: "power",
    expansion: "U.S. Drought Monitor",
    definition: "Federal/academic weekly drought severity tracker (D0–D4) monitored across water-constrained data-center corridors such as Arizona, Texas, Nevada, and Utah.",
  },
  {
    term: "UCAP",
    category: "power",
    expansion: "Unforced Capacity",
    definition: "Derated generation capacity adjusted for forced outage rates and ELCC accreditation—the clearing unit in PJM Base Residual Auctions ($/MW-day UCAP).",
  },
  {
    term: "SMR",
    category: "power",
    expansion: "Small Modular Reactor",
    definition: "Factory-fabricated nuclear fission reactor (typically 50–300 MW per module) targeted by hyperscalers and data-center developers for firm zero-carbon baseload power.",
  },
  {
    term: "ENTSO-E",
    category: "power",
    expansion: "European Network of Transmission System Operators for Electricity",
    definition: "Pan-European association of national electricity TSOs coordinating grid adequacy assessments, cross-border capacity, and network codes across Europe.",
  },
  {
    term: "ACER",
    category: "power",
    expansion: "EU Agency for the Cooperation of Energy Regulators",
    definition: "European Union agency overseeing cross-border electricity market integration, grid congestion frameworks, and EU-wide transmission tariff rules.",
  },
  {
    term: "EMA",
    category: "power",
    expansion: "Energy Market Authority (Singapore)",
    definition: "Singapore's electricity and gas market regulator overseeing power generation capacity, grid planning, and energy approvals for green data-center allocations.",
  },
  {
    term: "IMDA",
    category: "compute",
    expansion: "Infocomm Media Development Authority (Singapore)",
    definition: "Singapore's digital infrastructure regulator administering the DC-CFA (Data Centre Call for Application) green capacity allocation and PUE/sustainability framework.",
  },
  {
    term: "METI",
    category: "power",
    expansion: "Ministry of Economy, Trade and Industry (Japan)",
    definition: "Japanese ministry setting national energy policy, AI data-center siting incentives, and electricity market reforms alongside OCCTO.",
  },
  {
    term: "OCCTO",
    category: "power",
    expansion: "Organization for Cross-regional Coordination of Transmission Operators (Japan)",
    definition: "Japan's national grid coordination body publishing multi-year electricity demand forecasts and inter-regional transmission expansion plans driven by AI data centers.",
  },
  {
    term: "NAIC",
    category: "credit",
    expansion: "National Association of Insurance Commissioners",
    definition: "U.S. insurance standard-setter whose SVO assigns NAIC 1–6 credit designations (1–2 IG; 3+ sub-IG) driving life-insurer statutory RBC capital charges on Schedule D holdings.",
  },
  {
    term: "AVR",
    category: "credit",
    expansion: "Asset Valuation Reserve",
    definition: "Statutory life-insurer balance-sheet reserve cushioning credit and equity losses on invested assets; often combined with capital & surplus when measuring concentration risk.",
  },
  {
    term: "BACV",
    category: "credit",
    expansion: "Book/Adjusted Carrying Value",
    definition: "Statutory accounting carrying value reported on life-insurer NAIC Schedule D Part 1 bond filings (typically amortized cost for NAIC 1–5 bonds unless impaired).",
  },
  {
    term: "PLR",
    aliases: ["PL"],
    category: "credit",
    expansion: "Private Letter Rating (NAIC PL)",
    definition: "Non-public rating from an NAIC-approved Credit Rating Provider used to assign NAIC designations to private placements and off-balance-sheet data-center SPVs.",
  },
  {
    term: "FE",
    category: "credit",
    modalOnly: true,
    expansion: "Filing Exempt (NAIC FE)",
    definition: "NAIC Securities Valuation Office designation suffix indicating a security's credit designation was mapped automatically from a public rating by an NAIC-approved Credit Rating Provider.",
  },
  {
    term: "RBC",
    category: "credit",
    expansion: "Risk-Based Capital",
    definition: "NAIC statutory capital adequacy framework imposing progressively steeper C-1 asset risk charges when insurer bonds migrate from NAIC 1/2 (IG) into NAIC 3+ (sub-IG).",
  },
  {
    term: "CUSIP",
    category: "credit",
    expansion: "Committee on Uniform Securities Identification Procedures",
    definition: "Nine-character alphanumeric identifier uniquely identifying North American bond tranches and private placements across NAIC Schedule D and SEC filings.",
  },
  {
    term: "ABS-15G",
    category: "credit",
    expansion: "SEC Form ABS-15G (Asset-Backed Securitizer Filing)",
    definition: "SEC disclosure filing containing third-party due-diligence reports (Rule 15Ga-2) that reveal upcoming 144A data-center ABS and CMBS securitizations before pricing.",
  },
  {
    term: "CVR",
    category: "credit",
    expansion: "Projected Contract Value Ratio",
    definition: "GPU-backed loan re-contracting covenant (e.g., ≥ 2.40x in CoreWeave DDTL 5.5) comparing contracted customer cash flows against remaining debt principal to trigger cash traps or mandatory prepayments.",
  },
  {
    term: "CMBS",
    category: "credit",
    expansion: "Commercial Mortgage-Backed Securities",
    definition: "Securitized commercial real-estate loans—including Single-Asset Single-Borrower (SASB) deals—used to finance stabilized hyperscale and colocation data-center campuses.",
  },
  {
    term: "SASB",
    category: "credit",
    expansion: "Single-Asset Single-Borrower Securitization",
    definition: "Commercial mortgage securitization backed by a single large data-center campus or single-sponsor portfolio rather than a diversified conduit pool.",
  },
];

// Build lookup map & single compiled regex (longest tokens first; modalOnly entries skip inline auto-highlighting)
const ENTRY_BY_KEY = new Map();
const MATCH_TOKENS = [];

for (const entry of GLOSSARY_ENTRIES) {
  const keys = [entry.term, ...(entry.aliases || [])];
  for (const k of keys) {
    ENTRY_BY_KEY.set(k.toLowerCase(), entry);
    if (!entry.modalOnly) {
      MATCH_TOKENS.push(k);
    }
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
    el(
      "p",
      "glossary-modal-sub",
      `${GLOSSARY_ENTRIES.length} terms across Compute, Power & AI Credit. Hover or tap any dotted-underlined acronym on a card for an inline definition.`
    )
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
  searchInput.placeholder = "Filter terms (e.g., BRA, BDC, DDTL, SLLIA, 40.3, CIAC)…";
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
        item.definition.toLowerCase().includes(q) ||
        (item.aliases || []).some((alias) => alias.toLowerCase().includes(q))
      );
    });

    if (!matches.length) {
      listWrap.appendChild(el("p", "glossary-empty", `No glossary terms match "${query}".`));
      return;
    }

    for (const [cat, heading] of [
      ["compute", "Compute, Export Controls & Derivatives (CFTC / FCA / ESMA / ASIC / BIS / IMDA)"],
      ["power", "Power & Grid Markets (US, UK, Canada, EU/Nordics, Australia & APAC)"],
      ["credit", "AI Credit, Project Finance, Private Credit & Life Insurers (SEC EDGAR / BDCs / NAIC)"],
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
