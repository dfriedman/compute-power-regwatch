# Compute & Power RegWatch — Data Sources & Agency Directory

> **Auto-generated reference guide** built from `data/agencies.json`, `data/sources.json`, and `data/schema.json` via `python scripts/build_source_catalog.py`.
> Live interactive version: [About → Source Directory](https://dfriedman.github.io/compute-power-regwatch/#about/directory)

## At a Glance

- **Agencies & Grid/Market Organizations Tracked:** **75** across **6 regions** (US, UK, Canada, EU & Nordics, Australia, Asia-Pacific)
- **Active Official API / RSS / Filing Collectors:** **36** (plus 3 explicitly disabled WAF/404 endpoints)
- **SEC EDGAR Public Issuers Polled:** **36** (AI-infrastructure / DC REITs, US regulated utilities & IPPs, and hyperscalers / hardware & power OEMs)
- **Labeled Secondary Feeds:** **4** energy/legal trade RSS feeds + **24** scoped news-monitor queries
- **Ingestion Cadence:** Twice daily at `12:00 UTC` and `22:00 UTC` via GitHub Actions, plus weekly Monday Brief and quarterly credit/BDC/insurer roll-forwards

---

## 1. Datasets & Refresh Cadence

| Dataset | Files | Refresh Cadence | Provenance | Current Scale |
| --- | --- | --- | --- | --- |
| **Regulatory Feed (The Wire) & Deadlines** | `data/events.json`, `data/dockets.json`, `data/deadlines.json` | Twice daily (12:00 & 22:00 UTC via GitHub Actions) | Official APIs, agency RSS, SEC EDGAR + labeled secondary news | 139 developments · 60 proceedings · 46 milestones |
| **Tariff, Derivative Venue & Exposure Matrices** | `data/matrix.json`, `data/market_signals.json` | Curated on regulatory orders & tariff adoptions | Primary PUC orders, RTO tariffs, exchange rulebooks, and FERC dockets | 27 tariffs · 7 venues · 22 exposure rows |
| **AI Infrastructure Credit, BDC Private Credit & Life-Insurer Schedule D Tapes** | `data/credit_deals.json`, `data/dc_loans_comps.json`, `data/bdc_private_credit.json`, `data/insurer_schedule_d.json` | Event-driven (8-K/424B) + quarterly 10-Q/10-K/NAIC roll-forward | Primary SEC EDGAR filings, BDC Schedules of Investments, NAIC statutory Schedule D | 30 credit deals · 49 BDC positions · 3 life insurers |
| **Neocloud Stress Radar & GPU Loan Contract-Tail Terms** | `data/stress_radar.json` | Rebuilt automatically on every daily run & credit-tape update | Deterministic Python rules across audited SEC, BDC, NAIC & catalyst datasets (no LLM) | 27 signals (12 elevated) · 7 buckets · 3 GPU contract-tail deals |
| **Monday Filing-to-Credit Cross-Reference Brief** | `data/weekly_digest.json`, `digests/` | Weekly (Mondays via GitHub Actions) | Deterministic cross-reference of Wire filings against tracked credit/tariff books | Automated Substack draft, social pack & full technical radar |
| **Audited Research Reports & Scenario Memos** | `data/research.json`, `reports/` | Published on completion of 4-stage verification harness | Primary SEC/regulatory filings audited with Python math & cross-model red-teaming | 8 published reports · 1 scenario memo |
| **Open Feeds & Calendar Subscriptions** | `feeds/*.xml`, `feeds/deadlines.ics`, `data/*.json` | Rebuilt on every content publish | Zero-auth RSS 2.0 (by market, region & docket) and RFC 5545 .ics calendars | All/Compute/Power/Bridge + 6 regional + per-docket RSS & ICS |

---

## 2. Agency & Organization Directory

### US Federal & National (12)

| Agency / Organization | Level & Market | Core Function | Why It Matters for Compute & Power | How RegWatch Collects It |
| --- | --- | --- | --- | --- |
| [**CFTC**](https://www.cftc.gov/) — Commodity Futures Trading Commission | Federal · Compute | US federal derivatives regulator overseeing Designated Contract Markets (DCMs), clearinghouses, swaps, and Part 40 product self-certifications and approvals. | Governs exchange-listed GPU and compute-index futures (NYMEX, ICE, Nodal, prediction venues), margin rules, and benchmark-manipulation oversight. | Official Federal Register API; Official Regulations.gov API v4 (optional key); Official Agency RSS; Official CFTC DCM Product Filings Table; Secondary News Monitor; Curated Proceedings / Tariffs |
| [**FERC**](https://www.ferc.gov/) — Federal Energy Regulatory Commission | Federal · Power | US federal regulator of interstate electricity transmission, wholesale power markets, RTO/ISO tariffs (Section 205/206), and NERC reliability standards. | Sets binding precedent on co-located data centers, large-load interconnection tariffs, cost allocation, and six-RTO reliability show-cause orders. | Official Federal Register API; Official Federal Register Docket Search; Secondary News Monitor; Curated Proceedings / Tariffs |
| [**NERC**](https://www.nerc.com/) — North American Electric Reliability Corporation | Federal / ERO · Power | FERC-certified Electric Reliability Organization that develops and enforces mandatory Bulk Power System reliability standards across North America. | Drafts large computational-load standards (CLO-001/002/003), ride-through/fault-response rules, and resource adequacy assessments affecting data-center grid connection. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**White House / Governors**](https://www.whitehouse.gov/) — White House & PJM State Governors | Executive / Multistate · Power | Federal executive office and multistate gubernatorial coalitions issuing energy-emergency directives and joint grid-procurement principles. | Drives federal siting fast-tracks, emergency procurement directives, and coordinated PJM capacity-market reform pressure. | Curated Proceedings / Tariffs |
| [**DOE**](https://www.energy.gov/) — U.S. Department of Energy | Federal · Power | US cabinet department administering Federal Power Act Section 202(c) emergency orders, federal land siting, loan guarantees, and grid studies. | Can keep retiring plants online under Section 202(c), designate transmission corridors, and publish authoritative US data-center load forecasts. | Official Federal Register API |
| [**EIA**](https://www.eia.gov/) — U.S. Energy Information Administration | Federal · Power | Independent statistical and analytical agency within DOE publishing Form EIA-860M capacity inventories, hourly grid data (EIA-930), and energy outlooks. | Provides ground-truth planned generation and battery storage additions to stress-test utility load-growth claims and regional reserve margins. | Official Agency RSS; Official EIA Open Data API v2 (optional key); Secondary News Monitor |
| [**NRC**](https://www.nrc.gov/) — U.S. Nuclear Regulatory Commission | Federal · Power | US federal agency licensing and regulating commercial nuclear reactors, power uprates, license renewals, and small modular reactors (SMRs). | Controls timelines for nuclear restarts, uprates, and co-located baseload deals backing Constellation, Vistra, Talen, and hyperscale AI campuses. | Official Federal Register API; Secondary News Monitor |
| [**EPA**](https://www.epa.gov/) — U.S. Environmental Protection Agency | Federal · Power | US federal environmental regulator administering Clean Air Act Title V / PSD permitting rules and New Source Performance Standards for combustion turbines and gensets. | Air-permitting rules and state-delegated PSD approvals govern how fast behind-the-meter gas turbines and diesel backup generators can deploy. | Official Federal Register API; Secondary News Monitor |
| [**USDM**](https://droughtmonitor.unl.edu/) — U.S. Drought Monitor (NDMC / NOAA / USDA) | Federal / National · Power | Weekly authoritative US drought classification dataset (D0–D4 severity) produced jointly by NOAA, USDA, and the National Drought Mitigation Center. | Quantifies severe water scarcity across key data-center cooling corridors (AZ, NV, TX, VA, CA) where municipal water limits increasingly veto campuses. | Official U.S. Drought Monitor REST API; Secondary News Monitor |
| [**BPA**](https://www.bpa.gov/) — Bonneville Power Administration (DOE PMA) | Federal PMA · Power | Federal power marketing administration operating ~75% of high-voltage transmission in the Pacific Northwest and marketing federal hydro/nuclear power. | Its TC-27R/BP-27R transmission tariffs, SPRINT open seasons, and PLAID non-firm curtailment products govern Pacific Northwest data-center expansion. | Official Federal Register API; Secondary News Monitor; Curated Proceedings / Tariffs |
| [**BIS**](https://www.bis.gov/) — Bureau of Industry and Security | Federal · Compute | US Department of Commerce agency administering the Export Administration Regulations (EAR) for dual-use advanced semiconductors and compute hardware. | Controls ECCN 3A090/4A090 AI chip exports, HBM restrictions, remote cloud-access rules, and sovereign GPU supply shocks that move forward compute curves. | Official Federal Register API; Secondary News Monitor; Curated Proceedings / Tariffs |
| [**SEC**](https://www.sec.gov/) — Securities and Exchange Commission | Federal · Compute | US federal securities regulator maintaining the EDGAR public-filing repository for corporate disclosures, debt indentures, and material contracts. | Primary source for 8-K/6-K/424B AI-infra debt facilities, GPU-backed SPV terms, hyperscaler lease backstops, and utility/IPP large-load PPAs. | Official SEC EDGAR Submissions API; Official SEC EDGAR ABS-15G (EFTS API); Secondary News Monitor |

### US Grid Operators (RTO / ISO) (8)

| Agency / Organization | Level & Market | Core Function | Why It Matters for Compute & Power | How RegWatch Collects It |
| --- | --- | --- | --- | --- |
| [**PJM**](https://www.pjm.com/) — PJM Interconnection | RTO/ISO · Power | Regional transmission organization operating the wholesale electricity grid and capacity market (Base Residual Auction) across 13 Mid-Atlantic/Midwest states and DC. | Covers Northern Virginia and Central Ohio data-center hubs; its capacity auction clears, co-location rules, and expedited generation tracks directly drive power costs and timelines. | Official Agency RSS; Secondary News Monitor; Curated Proceedings / Tariffs |
| [**ERCOT**](https://www.ercot.com/) — Electric Reliability Council of Texas | RTO/ISO · Power | Independent system operator managing the Texas electricity grid (~90% of state load) outside federal FERC wholesale jurisdiction. | Administers Texas large-load interconnection queues (Batch Zero / PGRR 145), voltage ride-through compliance, and curtailment obligations for hyperscale sites. | Official ERCOT News Releases; Secondary News Monitor; Curated Proceedings / Tariffs |
| [**ERCOT/PUCT**](https://www.puc.texas.gov/) — ERCOT & Public Utility Commission of Texas | RTO/State PUC · Power | Joint state-level regulatory and grid-operator proceedings pairing PUCT rulemaking with ERCOT protocol implementation in Texas. | Executes Texas SB 6 large-load interconnection reforms, collateral/CIAC requirements, and load-forecast audits across the fastest-growing US power queue. | Secondary News Monitor |
| [**SPP**](https://www.spp.org/) — Southwest Power Pool | RTO/ISO · Power | Regional transmission organization managing wholesale power and transmission planning across 14 central US states. | Develops High Impact Large Load (HILL) interconnection tariffs and expedited resource-adequacy rules for Plains and Midwest data-center campuses. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**MISO**](https://www.misoenergy.org/) — Midcontinent Independent System Operator | RTO/ISO · Power | Regional transmission organization operating wholesale electricity and capacity markets across 15 Midwest/South US states and Manitoba. | Implements the Expedited Resource Addition Study (ERAS) and large-load forecasting reforms critical to hyperscale builds in IA, IL, IN, MI, MN, LA, and MS. | Official MISO GI Queue JSON API; Secondary News Monitor |
| [**CAISO**](https://www.caiso.com/) — California Independent System Operator | RTO/ISO · Power | Independent system operator managing California's high-voltage transmission grid and Western Energy Imbalance Market. | Oversees transmission planning, interconnection queue cluster reforms, and resource adequacy affecting Silicon Valley and Western data centers. | Secondary News Monitor |
| [**NYISO**](https://www.nyiso.com/) — New York Independent System Operator | RTO/ISO · Power | Independent system operator administering wholesale electricity markets, capacity auctions, and reliability planning across New York State. | Sets interconnection timelines, clean-energy siting constraints, and zone-level capacity pricing for Upstate and Metro NY compute sites. | Secondary News Monitor |
| [**ISO-NE**](https://www.iso-ne.com/) — ISO New England | RTO/ISO · Power | Regional transmission organization managing bulk power generation, transmission, and wholesale electricity markets across six New England states. | Publishes regional load forecasts, capacity-market reforms, and winter gas-electric reliability assessments affecting Northeast data centers. | Official Agency RSS; Secondary News Monitor |

### US State Regulators & Executive (22)

| Agency / Organization | Level & Market | Core Function | Why It Matters for Compute & Power | How RegWatch Collects It |
| --- | --- | --- | --- | --- |
| [**PUCT**](https://www.puc.texas.gov/) — Public Utility Commission of Texas | State PUC · Power | Texas state utility regulator overseeing ERCOT protocols, transmission cost recovery, and retail/interconnection rulemakings. | Sets binding Texas large-load rules (16 TAC §25.194, Project No. 58481 / SB 6), financial security postings, and curtailment frameworks. | Official PUCT PDF News Releases; Secondary News Monitor; Curated Proceedings / Tariffs |
| [**VA SCC**](https://scc.virginia.gov/) — Virginia State Corporation Commission | State PUC · Power | Virginia state regulator with authority over electric utility rate cases, large-load tariffs, transmission siting, and integrated resource plans. | Regulates Dominion Energy in Data Center Alley (Northern Virginia), including Schedule GS-5 minimum-demand floors, Section XXVII, and Rider T-1 CIAC collateral. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**PUCO**](https://puco.ohio.gov/) — Public Utilities Commission of Ohio | State PUC · Power | Ohio state utility regulator overseeing distribution tariffs, standard service offers, and retail reliability inquiries. | Approved AEP Ohio's landmark Schedule DCT (85% minimum demand, 50% full-term collateral, A-/A3 credit gate) and opened Ohio's data-center curtailment inquiry. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**GA PSC**](https://psc.ga.gov/) — Georgia Public Service Commission | State PUC · Power | Georgia state utility regulator approving Georgia Power rate cases, integrated resource plans, and large-load billing terms. | Established >100 MW large-load billing rules, minimum contract terms, and transmission-upgrade cost protections in the Atlanta metro corridor. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**PA PUC**](https://www.puc.pa.gov/) — Pennsylvania Public Utility Commission | State PUC · Power | Pennsylvania state regulator overseeing electric distribution companies, default-service tariffs, and large-load model frameworks. | Develops statewide large-load model tariff terms (Docket M-2025-3054271) for nuclear-adjacent and PJM-connected Pennsylvania data centers. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**IURC**](https://www.in.gov/iurc/) — Indiana Utility Regulatory Commission | State PUC · Power | Indiana state utility commission approving electric rate cases, special contracts, and resource-adequacy settlements. | Approved Indiana Michigan Power's large-load settlement (Cause No. 46097), a closely copied template for 12-year terms, exit fees, and collateral. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**LPSC**](https://www.lpsc.louisiana.gov/) — Louisiana Public Service Commission | State PUC · Power | Louisiana state regulator overseeing Entergy Louisiana generation builds, transmission certificates, and large-load riders. | Reviews multi-GW gas generation and hyperscale tariff structures (e.g., Docket U-37425) backing major AI campuses in MISO South. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**CPUC**](https://www.cpuc.ca.gov/) — California Public Utilities Commission | State PUC · Power | California state regulator overseeing investor-owned utilities (PG&E, SCE, SDG&E), interconnection Rule 30, and resource adequacy. | Sets Electric Rule 30 transmission-level upfront financing and cost-allocation rules for California large-load clusters. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**ACC**](https://www.azcc.gov/) — Arizona Corporation Commission | State PUC · Power | Arizona constitutional utility regulator overseeing APS and Tucson Electric Power rates, siting, and large-load service rules. | Governs large-load tariff design, clean-energy riders, and grid-upgrade cost recovery in the Phoenix data-center hub. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**OPUC**](https://www.oregon.gov/puc/) — Public Utility Commission of Oregon | State PUC · Power | Oregon state regulator implementing utility rate classes, clean-energy mandates, and HB 3546 (POWER Act) large-load rules. | Oversees Portland General Electric Schedule 96 (>=100 MW surcharges and minimum bills) and ring-fencing protections for Pacific Northwest data centers. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**PSCW**](https://psc.wi.gov/) — Public Service Commission of Wisconsin | State PUC · Power | Wisconsin state utility regulator approving generation certificates, transmission lines, and Very Large Customer (VLC) tariffs. | Reviews 100%-dedicated bespoke-resource tariffs (e.g., We Energies 6630-TE-113) shielding retail ratepayers from hyperscale capex. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**PUCN**](https://puc.nv.gov/) — Public Utilities Commission of Nevada | State PUC · Power | Nevada state regulator overseeing NV Energy integrated resource plans, large-customer exit rules, and Clean Transition Tariffs. | Sets power procurement, collateral, and transmission rules for major AI campuses in Reno/Tahoe and Las Vegas. | Secondary News Monitor |
| [**MPSC**](https://www.psc.ms.gov/) — Mississippi Public Service Commission | State PUC · Power | Mississippi state regulator overseeing Entergy Mississippi and Mississippi Power generation approvals and large-load contracts. | Approves dedicated natural-gas generation and special-contract rate structures supporting multi-billion-dollar hyperscale campuses in MISO South. | Secondary News Monitor |
| [**WUTC**](https://www.utc.wa.gov/) — Washington Utilities and Transportation Commission | State PUC · Power | Washington state regulator overseeing investor-owned electric utilities (PSE, Avista, PacifiCorp) and clean-energy compliance. | Governs large-load rate structures, clean-electricity compliance, and interconnection cost sharing alongside BPA in the Pacific Northwest. | Secondary News Monitor |
| [**NCUC**](https://www.ncuc.gov/) — North Carolina Utilities Commission | State PUC · Power | North Carolina state regulator overseeing Duke Energy Carolinas/Progress rates, Carbon Plan IRPs, and large-load service terms. | Controls Duke Energy's large-load tariff protections, generation buildouts, and interconnection timelines across the Southeast corridor. | Secondary News Monitor |
| [**NDPSC**](https://www.psc.nd.gov/) — North Dakota Public Service Commission | State PUC · Power | North Dakota state regulator overseeing electric utility siting, transmission permits, and industrial rate proceedings. | Regulates grid siting and utility service around Ellendale and western North Dakota—directly tied to Applied Digital (APLD) AI-HPC campuses. | Secondary News Monitor |
| [**ICC**](https://www.icc.illinois.gov/) — Illinois Commerce Commission | State PUC · Power | Illinois state utility regulator overseeing ComEd and Ameren Illinois distribution tariffs, grid plans, and large-load cost allocation. | Governs Northern Illinois (PJM / ComEd)—one of the largest US hyperscale data-center markets facing acute capacity-auction and transmission pressure. | Secondary News Monitor |
| [**IUC**](https://iuc.iowa.gov/) — Iowa Utilities Commission | State PUC · Power | Iowa state utility regulator overseeing MidAmerican Energy and Alliant Energy rate cases, generation siting, and large-load tariffs. | Oversees major MISO Midwest hyperscale clusters (Meta, Google, Microsoft) competing for wind, gas, and transmission capacity. | Secondary News Monitor |
| [**NY PSC**](https://dps.ny.gov/) — New York State Public Service Commission | State PUC · Power | New York state regulator overseeing electric utilities (ConEd, National Grid, NYSEG), clean-energy mandates, and large-load service rules. | Complements NYISO wholesale rules by governing utility interconnection deposits, retail tariffs, and Upstate/Metro NY data-center load approvals. | Secondary News Monitor |
| [**UPSC**](https://psc.utah.gov/) — Utah Public Service Commission | State PUC · Power | Utah state regulator overseeing Rocky Mountain Power (PacifiCorp) rate cases, large-load schedules, and integrated resource plans. | Sets large-load rate classes, customer-funded transmission terms, and clean-energy procurement options for Silicon Slopes AI campuses. | Secondary News Monitor |
| [**PSCSC**](https://www.psc.sc.gov/) — Public Service Commission of South Carolina | State PUC · Power | South Carolina utility regulator overseeing Duke Energy and Dominion Energy South Carolina tariffs, IRPs, and generation siting. | Controls Southeast data-center tariff protections and multi-GW generation expansions across Duke Carolinas and Dominion SC. | Secondary News Monitor |
| [**TX Gov / TCEQ**](https://www.tceq.texas.gov/) — Texas Governor / TCEQ | State Executive · Power | Texas executive branch and Texas Commission on Environmental Quality overseeing state energy directives and air/generator permitting. | Issues air-quality permits for behind-the-meter gas turbines/backup gensets and directs PUCT/ERCOT large-load queue audits. | Secondary News Monitor; Curated Proceedings / Tariffs |

### United Kingdom (5)

| Agency / Organization | Level & Market | Core Function | Why It Matters for Compute & Power | How RegWatch Collects It |
| --- | --- | --- | --- | --- |
| [**Ofgem**](https://www.ofgem.gov.uk/) — Office of Gas and Electricity Markets (Great Britain) | UK Regulator · Power | Great Britain's independent energy regulator overseeing transmission/distribution network codes, price controls, and connection queue reforms. | Designs GB data-centre connection reforms (Curate consultation, Data Centre Commitment Fee, milestone security, and queue-clearing rules). | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**NESO**](https://www.neso.energy/) — National Energy System Operator (Great Britain) | UK System Operator · Power | Great Britain's public-sector independent system operator managing electricity grid balancing, Future Energy Scenarios, and connection-queue gates. | Executes TMO4+ / Gate 2 connections reform and publishes the TEC Register and demand-connection queue data determining which GB projects energize. | Official NESO Open Data CKAN API; Secondary News Monitor; Curated Proceedings / Tariffs |
| [**DESNZ**](https://www.gov.uk/government/organisations/department-for-energy-security-and-net-zero) — UK Department for Energy Security and Net Zero | UK Government · Power | UK ministerial department setting national energy policy, transmission planning policy, and grid-connections legislation. | Co-leads the UK AI Energy Council, National Policy Statements, and statutory powers accelerating transmission buildout for large loads. | Official GOV.UK Search JSON API; Secondary News Monitor |
| [**DSIT**](https://www.gov.uk/government/organisations/department-for-science-innovation-and-technology) — UK Department for Science, Innovation and Technology | UK Government · Power | UK ministerial department responsible for digital infrastructure, AI compute strategy, and Critical National Infrastructure (CNI) designation. | Designates AI Growth Zones, streamlines Nationally Significant Infrastructure Project (NSIP) planning for data centres, and oversees UK sovereign compute. | Official GOV.UK Search JSON API; Secondary News Monitor; Curated Proceedings / Tariffs |
| [**FCA**](https://www.fca.org.uk/) — UK Financial Conduct Authority | UK Financial Regulator · Compute | UK financial conduct and markets regulator supervising Recognized Investment Exchanges, commodity-derivatives position limits (MAR 10), and market integrity. | Governs UK commodity-derivatives position management and reporting (PS25/1) relevant to any UK-listed compute or power derivatives venue. | Official Agency RSS; Secondary News Monitor; Curated Proceedings / Tariffs |

### Canada (6)

| Agency / Organization | Level & Market | Core Function | Why It Matters for Compute & Power | How RegWatch Collects It |
| --- | --- | --- | --- | --- |
| [**AESO**](https://www.aeso.ca/) — Alberta Electric System Operator | Canadian System Operator · Power | Independent system operator managing Alberta's deregulated energy-only electricity market and transmission-connection queue. | Administers Alberta's large-load allocation limits and Bring-Your-Own-Generation (BYOG) rules for transmission-connected data centres. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**IESO**](https://www.ieso.ca/) — Independent Electricity System Operator (Ontario) | Canadian System Operator · Power | Ontario's grid operator and wholesale market administrator responsible for reliability, market rules, and long-term electricity procurement. | Proposes technical market rules for large computational loads (>10 MW, MR-00497-R00), including ramp-rate caps and telemetry requirements. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**Ontario Energy**](https://www.ontario.ca/) — Ontario Ministry of Energy and Mines / MEDJCT | Canadian Provincial Ministry · Power | Provincial ministries setting Ontario's statutory energy policy, industrial electricity intake rules, and data-centre economic siting criteria. | Administers Ontario's >50 MW provincial data-centre intake test and provincial grid-allocation priorities. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**Hydro-Québec**](https://www.hydroquebec.com/) — Hydro-Québec (Régie de l'énergie Filings) | Canadian Provincial Utility · Power | Québec's provincially owned hydro utility filing electricity tariffs, curtailment rates, and industrial block allocations with the Régie de l'énergie. | Proposes dedicated data-centre rates (Tarif CD / R-4333-2026) and strict allocation caps on low-cost Québec hydropower. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**BC Hydro**](https://www.bchydro.com/) — BC Hydro (British Columbia) | Canadian Provincial Utility · Power | British Columbia's crown electric utility managing hydropower generation, transmission interconnections, and emerging-industry load calls. | Runs competitive electricity allocation frameworks and intake windows for AI/data-centre loads under BC's updated utility rules. | Secondary News Monitor |
| [**BC Energy**](https://www2.gov.bc.ca/) — B.C. Ministry of Energy and Climate Solutions | Canadian Provincial Ministry · Power | British Columbia provincial ministry issuing energy legislation (Bill 31) and statutory allocation regulations for large industrial electricity users. | Sets the legal priority order between AI data centres, crypto mining, and industrial electrification competing for BC Hydro supply. | Official Agency RSS; Secondary News Monitor; Curated Proceedings / Tariffs |

### European Union & Nordics (13)

| Agency / Organization | Level & Market | Core Function | Why It Matters for Compute & Power | How RegWatch Collects It |
| --- | --- | --- | --- | --- |
| [**EC DG Energy**](https://energy.ec.europa.eu/) — European Commission Directorate-General for Energy | EU Institution · Power | European Commission directorate drafting EU-wide energy directives, Energy Efficiency Directive (EED) delegated acts, and European Grids Package policy. | Establishes mandatory EU data-centre reporting (>=500 kW), EU sustainability rating schemes (2024/1364), and minimum performance standards. | Official Agency RSS; Secondary News Monitor; Curated Proceedings / Tariffs |
| [**ENTSO-E**](https://www.entsoe.eu/) — European Network of Transmission System Operators for Electricity | EU Grid Operator Association · Power | Statutory association of 40 European TSOs publishing Ten-Year Network Development Plans (TYNDP), adequacy assessments, and cross-border network codes. | Tracks pan-European grid congestion, adequacy shortfalls, and transmission bottlenecks constraining FLAP-D and emerging EU compute hubs. | Official Agency RSS; Secondary News Monitor |
| [**ACER**](https://www.acer.europa.eu/) — EU Agency for the Cooperation of Energy Regulators | EU Regulator · Power | EU agency coordinating national energy regulators, monitoring wholesale power markets (REMIT), and approving cross-border grid-code rules. | Influences harmonized EU grid-connection rules, congestion management, and wholesale power market integrity affecting large European loads. | Secondary News Monitor |
| [**CRU**](https://www.cru.ie/) — Commission for Regulation of Utilities (Ireland) | EU Member-State Regulator · Power | Ireland's independent energy regulator setting electricity grid-connection policy for Large Energy Users (LEUs) and network tariffs. | Issued Decision CRU2025236 requiring Dublin/Irish data centres to bring derated dispatchable generation/storage plus renewable additionality. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**EirGrid**](https://www.eirgrid.ie/) — EirGrid (Ireland TSO) | EU Transmission System Operator · Power | Ireland's state-owned transmission system operator managing high-voltage grid operations, generation adequacy, and connection queues. | Implements CRU's Large Energy User connection rules and manages severe Dublin transmission constraints (~20%+ of national electricity demand). | Secondary News Monitor |
| [**ACM**](https://www.acm.nl/en) — Netherlands Authority for Consumers and Markets | EU Member-State Regulator · Power | Dutch regulator establishing grid-code prioritization frameworks (prioriteringskader), congestion rules, and alternative transmission contracts. | Governs non-firm / time-dependent transmission rights (TDTR / ATR85) and queue-priority tiers in congested Dutch/Amsterdam grids. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**TenneT**](https://www.tennet.eu/) — TenneT (Netherlands & Germany TSO) | EU Transmission System Operator · Power | Cross-border transmission system operator running the high-voltage grid across the Netherlands and a major portion of Germany. | Administers grid-congestion queues, flexible connection contracts, and multi-billion-euro expansion plans across Amsterdam and German hubs. | Secondary News Monitor |
| [**DE Federal Law**](https://www.gesetze-im-internet.de/enefg/) — German Federal Energy Efficiency Act (EnEfG) | EU Member-State Statute · Power | German statutory law imposing binding PUE ceilings, waste-heat reuse percentages, and 100% renewable-electricity mandates on data centres. | Creates Europe's strictest statutory compliance costs for Frankfurt and German AI data-centre builds and retrofits. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**BNetzA**](https://www.bundesnetzagentur.de/EN/Home/home_node.html) — Bundesnetzagentur (German Federal Network Agency) | EU Member-State Regulator · Power | Germany's federal grid regulator overseeing transmission expansion plans (Netzentwicklungsplan), grid-fee reform (AgNes), and flexible load rules. | Reforms German network-fee structures and large-load grid-connection rules directly affecting Frankfurt data-center operating costs. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**Statnett**](https://www.statnett.no/en/) — Statnett (Norway TSO) | Nordic Transmission System Operator · Power | Norway's state-owned transmission system operator managing the national power grid, hydro interconnectors, and large-load maturity queues. | Controls grid-connection access to low-cost Nordic hydropower, a primary overflow destination for grid-constrained FLAP-D AI workloads. | Official Agency RSS; Secondary News Monitor |
| [**Svenska kraftnät**](https://www.svk.se/en/) — Svenska kraftnät (Sweden TSO) | Nordic Transmission System Operator · Power | Sweden's state-owned transmission system operator managing national grid reliability, regional transmission capacity, and connection queues. | Allocates high-voltage capacity for hyperscale AI facilities across northern and central Sweden. | Secondary News Monitor |
| [**Fingrid**](https://www.fingrid.fi/en/) — Fingrid (Finland TSO) | Nordic Transmission System Operator · Power | Finland's electricity transmission system operator managing grid connections, adequacy, and Nordic-Baltic interconnectors. | Handles surging gigawatt-scale data-centre connection requests across Finland's low-carbon nuclear/wind power grid. | Secondary News Monitor |
| [**ESMA**](https://www.esma.europa.eu/) — European Securities and Markets Authority | EU Financial Regulator · Compute | EU securities markets authority drafting MiFID II / MiFIR technical standards (RTS 21a) on commodity-derivatives position limits and weekly reporting. | Sets the EU venue-level regulatory perimeter for any European exchange listing compute or power-linked derivatives. | Official Agency RSS; Secondary News Monitor; Curated Proceedings / Tariffs |

### Australia (4)

| Agency / Organization | Level & Market | Core Function | Why It Matters for Compute & Power | How RegWatch Collects It |
| --- | --- | --- | --- | --- |
| [**AEMC**](https://www.aemc.gov.au/) — Australian Energy Market Commission | Australian Rule Maker · Power | Rule-making body for Australia's National Electricity Market (NEM) amending National Electricity Rules on access standards and connections. | Determines NEM inverter-based large-load access standards (ERC0448/ERC0456) governing Sydney and Melbourne hyperscale interconnections. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**AEMO**](https://www.aemo.com.au/) — Australian Energy Market Operator | Australian System Operator · Power | System and market operator for Australia's NEM and Western Australia's WEM, publishing the Integrated System Plan and demand forecasts. | Quantifies Australian data-centre load growth and enforces grid-connection technical standards for large inverter-based loads. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**NSW Energy**](https://www.nsw.gov.au/) — New South Wales Government (Energy & Infrastructure) | Australian State Government · Power | NSW state government administering the Electricity Infrastructure Roadmap, Renewable Energy Zones, and state planning guidelines. | Sets PUE/WUE efficiency conditions and grid-planning pathways for Sydney—Australia's largest AI data-centre cluster. | Secondary News Monitor; Curated Proceedings / Tariffs |
| [**ASIC**](https://www.asic.gov.au/) — Australian Securities and Investments Commission | Australian Financial Regulator · Compute | Australia's corporate, markets, and financial-services regulator supervising licensed derivatives markets (RG 265/266) and market integrity rules. | Oversees Australian exchange rule changes (e.g., CP 392) governing listed energy and emerging compute/commodity derivatives. | Secondary News Monitor; Curated Proceedings / Tariffs |

### Asia-Pacific (SG, MY, JP) (5)

| Agency / Organization | Level & Market | Core Function | Why It Matters for Compute & Power | How RegWatch Collects It |
| --- | --- | --- | --- | --- |
| [**EMA**](https://www.ema.gov.sg/) — Energy Market Authority (Singapore) | APAC Energy Regulator · Power | Singapore's electricity and gas regulator managing power-system reliability, cross-border green electricity imports, and data-centre energy pathways. | Co-administers Singapore's tight data-centre power allocation caps and low-carbon import rules that drive spillover into Johor and Batam. | Secondary News Monitor |
| [**IMDA**](https://www.imda.gov.sg/) — Infocomm Media Development Authority (Singapore) | APAC Digital Regulator · Compute | Singapore's digital infrastructure authority administering the Data Centre Call for Application (DC-CFA) and Green Data Centre Roadmap. | Controls tropical PUE thresholds, compute-capacity quotas, and sovereign AI infrastructure allocations in Asia's primary connectivity hub. | Secondary News Monitor |
| [**ST Malaysia**](https://www.st.gov.my/) — Suruhanjaya Tenaga (Energy Commission of Malaysia) | APAC Energy Regulator · Power | Malaysia's federal energy regulator overseeing Tenaga Nasional Berhad (TNB) grid tariffs, generation capacity, and data-centre electricity rate tiers. | Sets tariff structures and grid-upgrade cost recovery for Johor—Southeast Asia's fastest-growing hyperscale AI spillover hub. | Secondary News Monitor |
| [**METI**](https://www.meti.go.jp/english/) — Ministry of Economy, Trade and Industry (Japan) | APAC Government Ministry · Power | Japan's national industrial and energy ministry overseeing the Strategic Energy Plan, nuclear restarts, semiconductor subsidies, and Watt-Bit Collaboration. | Coordinates Tokyo/Osaka grid buildout, nuclear baseload restarts, and national AI compute infrastructure policy. | Secondary News Monitor |
| [**OCCTO**](https://www.occto.or.jp/en/) — Organization for Cross-regional Coordination of Transmission Operators (Japan) | APAC Grid Coordinator · Power | Japan's nationwide grid-coordination body managing inter-regional transmission planning, capacity markets, and long-term electricity demand forecasts. | Publishes official Japanese data-center load-growth projections and regional transmission interconnection bottlenecks. | Secondary News Monitor |

### Secondary / Cross-Cutting (1)

| Agency / Organization | Level & Market | Core Function | Why It Matters for Compute & Power | How RegWatch Collects It |
| --- | --- | --- | --- | --- |
| [**Other**](https://www.federalregister.gov/) — Secondary / Other Regulatory Source | Other · Power | Catch-all bucket assigned automatically to labeled secondary trade press and legal-alert items when the article URL is not hosted on an official agency domain. | Surfaces breaking state-PUC, muni-bond, rating-agency, and exchange news while preserving strict Primary vs. Secondary separation on the Wire. | Secondary News Monitor |

---

## 3. SEC EDGAR Tracked Public Issuers

Polled via the official SEC EDGAR Submissions API (`data.sec.gov/submissions/CIK*.json`) for material `8-K` (Items 1.01/2.03), `6-K`, `424B2`/`424B5`, and periodic `10-Q`/`10-K` lease & purchase-obligation filings.

| Ticker | Issuer | Cohort | Collector | EDGAR Portal |
| --- | --- | --- | --- | --- |
| `CRWV` | CoreWeave, Inc. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001769628](https://www.sec.gov/edgar/browse/?CIK=0001769628) |
| `NBIS` | Nebius Group N.V. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001513845](https://www.sec.gov/edgar/browse/?CIK=0001513845) |
| `IREN` | IREN Ltd | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001878848](https://www.sec.gov/edgar/browse/?CIK=0001878848) |
| `APLD` | Applied Digital Corp. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001144879](https://www.sec.gov/edgar/browse/?CIK=0001144879) |
| `WULF` | TeraWulf Inc. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001083301](https://www.sec.gov/edgar/browse/?CIK=0001083301) |
| `CIFR` | Cipher Digital Inc. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001819989](https://www.sec.gov/edgar/browse/?CIK=0001819989) |
| `CORZ` | Core Scientific, Inc. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001839341](https://www.sec.gov/edgar/browse/?CIK=0001839341) |
| `HUT` | Hut 8 Corp. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001964789](https://www.sec.gov/edgar/browse/?CIK=0001964789) |
| `GLXY` | Galaxy Digital Inc. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001859392](https://www.sec.gov/edgar/browse/?CIK=0001859392) |
| `EQIX` | Equinix, Inc. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001101239](https://www.sec.gov/edgar/browse/?CIK=0001101239) |
| `DLR` | Digital Realty Trust, Inc. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001297996](https://www.sec.gov/edgar/browse/?CIK=0001297996) |
| `IRM` | Iron Mountain Incorporated | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001020569](https://www.sec.gov/edgar/browse/?CIK=0001020569) |
| `ORCL` | Oracle Corp. | AI Infrastructure / Neocloud / DC REIT | `sec-edgar-ai-credit` | [CIK 0001341439](https://www.sec.gov/edgar/browse/?CIK=0001341439) |
| `D` | Dominion Energy, Inc. | US Regulated Utility / IPP | `sec-edgar-utility-ipp-credit` | [CIK 0000715957](https://www.sec.gov/edgar/browse/?CIK=0000715957) |
| `AEP` | American Electric Power Co., Inc. | US Regulated Utility / IPP | `sec-edgar-utility-ipp-credit` | [CIK 0000004904](https://www.sec.gov/edgar/browse/?CIK=0000004904) |
| `SO` | Southern Company | US Regulated Utility / IPP | `sec-edgar-utility-ipp-credit` | [CIK 0000092122](https://www.sec.gov/edgar/browse/?CIK=0000092122) |
| `ETR` | Entergy Corp. | US Regulated Utility / IPP | `sec-edgar-utility-ipp-credit` | [CIK 0000065984](https://www.sec.gov/edgar/browse/?CIK=0000065984) |
| `DUK` | Duke Energy Corp. | US Regulated Utility / IPP | `sec-edgar-utility-ipp-credit` | [CIK 0001326160](https://www.sec.gov/edgar/browse/?CIK=0001326160) |
| `NEE` | NextEra Energy, Inc. | US Regulated Utility / IPP | `sec-edgar-utility-ipp-credit` | [CIK 0000753308](https://www.sec.gov/edgar/browse/?CIK=0000753308) |
| `EXC` | Exelon Corp. | US Regulated Utility / IPP | `sec-edgar-utility-ipp-credit` | [CIK 0001109357](https://www.sec.gov/edgar/browse/?CIK=0001109357) |
| `VST` | Vistra Corp. | US Regulated Utility / IPP | `sec-edgar-utility-ipp-credit` | [CIK 0001692819](https://www.sec.gov/edgar/browse/?CIK=0001692819) |
| `CEG` | Constellation Energy Corp. | US Regulated Utility / IPP | `sec-edgar-utility-ipp-credit` | [CIK 0001868275](https://www.sec.gov/edgar/browse/?CIK=0001868275) |
| `TLN` | Talen Energy Corp. | US Regulated Utility / IPP | `sec-edgar-utility-ipp-credit` | [CIK 0001622536](https://www.sec.gov/edgar/browse/?CIK=0001622536) |
| `MSFT` | Microsoft Corp. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0000789019](https://www.sec.gov/edgar/browse/?CIK=0000789019) |
| `META` | Meta Platforms, Inc. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001326801](https://www.sec.gov/edgar/browse/?CIK=0001326801) |
| `AMZN` | Amazon.com, Inc. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001018724](https://www.sec.gov/edgar/browse/?CIK=0001018724) |
| `GOOGL` | Alphabet Inc. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001652044](https://www.sec.gov/edgar/browse/?CIK=0001652044) |
| `NVDA` | NVIDIA Corp. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001045810](https://www.sec.gov/edgar/browse/?CIK=0001045810) |
| `AVGO` | Broadcom Inc. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001730168](https://www.sec.gov/edgar/browse/?CIK=0001730168) |
| `AMD` | Advanced Micro Devices, Inc. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0000002488](https://www.sec.gov/edgar/browse/?CIK=0000002488) |
| `TSM` | Taiwan Semiconductor Manufacturing Co. Ltd. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001046179](https://www.sec.gov/edgar/browse/?CIK=0001046179) |
| `DELL` | Dell Technologies Inc. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001571996](https://www.sec.gov/edgar/browse/?CIK=0001571996) |
| `SMCI` | Super Micro Computer, Inc. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001375365](https://www.sec.gov/edgar/browse/?CIK=0001375365) |
| `GEV` | GE Vernova Inc. | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001996810](https://www.sec.gov/edgar/browse/?CIK=0001996810) |
| `VRT` | Vertiv Holdings Co | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001674101](https://www.sec.gov/edgar/browse/?CIK=0001674101) |
| `ETN` | Eaton Corp plc | Hyperscaler / AI Hardware & Power OEM | `sec-edgar-hyperscalers-oems` | [CIK 0001551182](https://www.sec.gov/edgar/browse/?CIK=0001551182) |

---

## 4. Automated Collector Inventory

### Official APIs, RSS Feeds & Filing Tables

| Collector ID | Status | Region | Agency | Type | Description |
| --- | --- | --- | --- | --- | --- |
| `federal-register-cftc` | Enabled | US | CFTC | Official Federal Register API | Official Federal Register API notices, proposed rules, and final rules from CFTC. |
| `federal-register-ferc` | Enabled | US | FERC | Official Federal Register API | Official Federal Register API FERC Rule, Proposed Rule, and Notice documents filtered to large-load/co-location topics. |
| `federal-register-docket-search` | Enabled | US | FERC | Official Federal Register Docket Search | Federal Register docket search covering watched FERC dockets. |
| `federal-register-doe` | Enabled | US | DOE | Official Federal Register API | Official Federal Register API notices and orders from the U.S. Department of Energy on data-center load and grid reliability. |
| `federal-register-nrc` | Enabled | US | NRC | Official Federal Register API | Official Federal Register API notices and licensing actions from the U.S. Nuclear Regulatory Commission (power uprates, restarts, SMRs, and baseload nuclear supply). |
| `federal-register-epa` | Enabled | US | EPA | Official Federal Register API | Official Federal Register API rules and notices from the U.S. EPA covering combustion turbines, PSD/Title V air permitting, and backup generation for data centers. |
| `federal-register-bpa` | Enabled | US | BPA | Official Federal Register API | Official Federal Register API notices for Bonneville Power Administration (BPA) transmission tariff, rate case (BP-27R/TC-27R), and large-load interconnection proceedings. |
| `federal-register-bis` | Enabled | US | BIS | Official Federal Register API | Official Federal Register API rules and notices from the Bureau of Industry and Security (BIS) on advanced AI semiconductors, remote compute access, and EAR export controls. |
| `sec-edgar-ai-credit` | Enabled | US | SEC | Official SEC EDGAR Submissions API | Official SEC EDGAR Submissions API polling 8-K/6-K/424B AI-infrastructure credit facilities, GPU-backed term loans, data-center bank loans, SPV notes, and hyperscaler lease backstops across 13 public issuers. |
| `sec-edgar-utility-ipp-credit` | Enabled | US | SEC | Official SEC EDGAR Submissions API | Official SEC EDGAR Submissions API polling 8-K/424B power-utility and IPP financings, large-load PPAs, nuclear/co-location agreements, and grid-capex debt issuances across 10 major US power issuers. |
| `sec-edgar-hyperscalers-oems` | Enabled | US | SEC | Official SEC EDGAR Submissions API | Official SEC EDGAR Submissions API polling 8-K/6-K/10-Q/10-K filings across 13 hyperscalers, AI chip/foundry leaders (incl. TSMC monthly 6-Ks), and power/cooling OEMs (GE Vernova, Vertiv, Eaton). |
| `sec-edgar-dc-abs15g` | Enabled | US | SEC | Official SEC EDGAR ABS-15G (EFTS API) | Official SEC EDGAR Full-Text Search (EFTS) API polling Form ABS-15G data-center asset-backed securitization (ABS / SASB CMBS) due-diligence filings. |
| `miso-gi-queue-api` | Enabled | US | MISO | Official MISO GI Queue JSON API | Official MISO Generator Interconnection Queue live JSON API tracking newly queued >=200 MW generation and battery storage projects across MISO Midwest and South. |
| `usdm-drought-api` | Enabled | US | USDM | Official U.S. Drought Monitor REST API | Official U.S. Drought Monitor REST API monitoring weekly Severe-to-Exceptional drought (D2–D4 >= 35%) across AZ, NV, TX, VA, and CA data-center cooling corridors. |
| `eia-today-in-energy-rss` | Enabled | US | EIA | Official Agency RSS | Official U.S. Energy Information Administration Today in Energy briefings covering electricity demand growth, planned generation/storage capacity, and grid constraints. |
| `eia-press-rss` | Enabled | US | EIA | Official Agency RSS | Official U.S. Energy Information Administration press releases on Short-Term Energy Outlook, Electric Power Monthly, and capacity forecasts. |
| `eia-open-data` | Enabled | US | EIA | Official EIA Open Data API v2 (optional key) | Official EIA Open Data API v2 Form 860M planned generation and storage capacity tracker across major US data-center states (activates when EIA_API_KEY is set). |
| `regulations-gov-cftc` | Enabled | US |  | Official Regulations.gov API v4 (optional key) | Regulations.gov API v4 open comment periods and dockets for CFTC (activates when REGULATIONS_GOV_API_KEY is set). |
| `cftc-press-rss` | Enabled | US | CFTC | Official Agency RSS | Official CFTC Press Releases and Regulatory Announcements. |
| `cftc-speeches-rss` | Enabled | US | CFTC | Official Agency RSS | Official CFTC Commissioner speeches, statements, and congressional testimony. |
| `cftc-enforcement-rss` | Enabled | US | CFTC | Official Agency RSS | Official CFTC enforcement actions and litigation releases. |
| `cftc-general-rss` | Enabled | US | CFTC | Official Agency RSS | Official CFTC general site feed covering policy statements, advisories, and releases. |
| `cftc-dcm-product-filings` | Enabled | US | CFTC | Official CFTC DCM Product Filings Table | Official CFTC Trading Organization Products table covering DCM self-certifications and Regulation 40.3 product filings (NYMEX, ICE, QCX/Polymarket, Kalshi, Nodal). |
| `cftc-org-rules` | Disabled | US | CFTC | Official Agency Filing List | Disabled pending verified CFTC URL (returned HTTP 404 on live runner). |
| `ferc-news-html` | Disabled | US | FERC | Official FERC News Releases | Disabled on GitHub Actions runners (ferc.gov returns HTTP 403 WAF block to datacenter IPs; Federal Register FERC collectors remain active). |
| `pjm-rss-news` | Enabled | US | PJM | Official Agency RSS | Official PJM news and capacity auction updates. |
| `ercot-news-releases` | Enabled | US | ERCOT | Official ERCOT News Releases | Official ERCOT news releases covering large-load rules, Batch Zero, and load forecasts. |
| `puct-news-releases` | Enabled | US | PUCT | Official PUCT PDF News Releases | Official Public Utility Commission of Texas PDF news releases and rulemaking announcements. |
| `isone-rss-news` | Enabled | US | ISO-NE | Official Agency RSS | Official ISO New England news feed covering grid reliability, capacity markets, and large-load forecasts. |
| `gov-uk-desnz-dsit` | Enabled | UK | DSIT | Official GOV.UK Search JSON API | Official GOV.UK Search JSON API covering DSIT & DESNZ publications and consultations on UK data centres, NSIP planning, AI Growth Zones, and grid connections. |
| `neso-connections-api` | Enabled | UK | NESO | Official NESO Open Data CKAN API | Official UK National Energy System Operator (NESO) Open Data Portal CKAN API polling updates to Connections Reform (TMO4+ / Gate 2), TEC Register, and Future Energy Scenarios datasets. |
| `fca-news-rss` | Enabled | UK | FCA | Official Agency RSS | Official UK Financial Conduct Authority news feed covering commodity derivatives, UK trading venues, and MAR 10 market-structure updates. |
| `fca-publications-rss` | Enabled | UK | FCA | Official Agency RSS | Official UK Financial Conduct Authority policy statements, consultations, and market-structure publications. |
| `bc-gov-news-rss` | Enabled | CA | BC Energy | Official Agency RSS | Official Government of British Columbia newsroom RSS covering BC Hydro electricity allocation calls, Bill 31 regulations, and energy-sector policy. |
| `ec-dg-energy-rss` | Enabled | EU | EC DG Energy | Official Agency RSS | Official European Commission DG Energy news feed covering EED data centre rating/MPS rules, European Grids Package, and TEN-E infrastructure policy. |
| `entsoe-news-rss` | Enabled | EU | ENTSO-E | Official Agency RSS | Official ENTSO-E news feed covering European grid adequacy, TYNDP congestion assessments, and cross-border transmission capacity. |
| `statnett-news-rss` | Enabled | EU | Statnett | Official Agency RSS | Official Norwegian TSO (Statnett) RSS feed covering Nordic grid connection queues, data-center demand growth, and grid investment plans. |
| `esma-news-rss` | Enabled | EU | ESMA | Official Agency RSS | Official European Securities and Markets Authority RSS covering MiFID II / MiFIR commodity derivatives position limits, position reporting, and EU venue rules. |
| `aemc-news-rss` | Disabled | AU | AEMC | Official Agency RSS | Disabled (AEMC does not expose a public RSS feed; /rss.xml returns HTTP 403 Forbidden from GitHub Actions). Australian coverage continues via news-monitor (au-aemc-aemo-nsw-asic-news). |

### Secondary Trade Press RSS Feeds

| Collector ID | Status | Source | Description |
| --- | --- | --- | --- |
| `utility-dive-rss` | Enabled | Utility Dive (secondary) | Secondary energy trade press RSS covering FERC, NERC, RTO capacity markets, and state PUC large-load tariffs. |
| `troutman-energy-rss` | Enabled | Troutman Energy Report (secondary) | Secondary energy regulatory law firm blog RSS covering FERC, NERC, DOE, and RTO proceedings. |
| `rto-insider-rss` | Enabled | RTO Insider (secondary) | Secondary RTO/ISO specialist trade press RSS covering PJM, ERCOT, MISO, SPP, ISO-NE, NYISO, FERC, and NERC. |
| `canary-media-rss` | Enabled | Canary Media (secondary) | Secondary grid & clean-energy trade press RSS covering utility rate cases, state PUCs, and data-center power policy. |
| `appa-publicpower-rss` | Disabled | APPA Public Power (secondary) | Disabled (publicpower.org/rss.xml returns HTTP 403 Forbidden from GitHub Actions; US FERC/NERC/wholesale coverage is already covered by Federal Register, Utility Dive, RTO Insider, Troutman Energy, Canary Media & news-monitor). |

### Scoped Secondary News-Monitor Queries

| Query ID | Region | Jurisdiction | Market Hint |
| --- | --- | --- | --- |
| `compute-derivatives-news` | US | Federal (US) | compute |
| `puct-ercot-news` | US | Texas / ERCOT | power |
| `va-scc-news` | US | Virginia (PJM) | power |
| `oh-puco-news` | US | Ohio (PJM) | power |
| `ga-pa-in-nerc-news` | US | US State / NERC | power |
| `la-ca-az-or-wi-pucs-news` | US | US State PUCs (LA, CA, AZ, OR, WI) | power |
| `nerc-ferc-discovery-news` | US | Federal (US) | power |
| `rto-puc-discovery-news` | US | US State / RTO | power |
| `uk-ofgem-neso-dsit-news` | UK | United Kingdom | power |
| `ca-aeso-ieso-hq-bc-news` | CA | Canada | power |
| `eu-ec-cru-acm-bnetza-esma-news` | EU | European Union | power |
| `au-aemc-aemo-nsw-asic-news` | AU | Australia | power |
| `muni-public-power-credit-news` | US | US Public Power / Muni | power |
| `rating-agency-power-compute-credit-news` | US | Federal (US) | compute |
| `miso-spp-eras-hill-news` | US | US RTO/ISO (MISO, SPP, CAISO, NYISO) | power |
| `nv-ms-wa-nc-pucs-news` | US | US State PUCs (NV, MS, WA, NC) | power |
| `exchange-notices-compute-news` | US | Federal (US) | compute |
| `gpu-benchmarks-bis-supply-news` | US | Federal (US) | compute |
| `eu-nordics-tso-eed-news` | EU | European Union & Nordics | power |
| `dc-abs-insurer-trace-credit-news` | US | Federal (US) | compute |
| `nrc-queue-air-permits-news` | US | Federal / State Permitting | power |
| `power-hubs-water-cooling-news` | US | US Power Hubs & Water | power |
| `nd-il-ia-ny-ut-sc-pucs-news` | US | US State PUCs (ND, IL, IA, NY, UT, SC) | power |
| `apac-sg-my-jp-compute-power-news` | APAC | Asia-Pacific (SG, MY, JP) | power |

---

## 5. Provenance & Scope Guardrails

- Primary vs. Secondary separation: Only official regulator, Federal Register, SEC EDGAR, and exchange domains receive the 'Primary' badge; trade press and law-firm blogs are labeled 'Secondary' and excluded when 'Primary only' is toggled.
- Strict collector grounding: URLs, titles, and published dates are sourced strictly from collectors and never invented by the LLM. Extracted deadline dates are discarded unless the exact date appears verbatim in the source text.
- No commercial index scraping: Per repository policy (commit e16c689), proprietary third-party GPU spot price databases are linked directly to official index publishers rather than scraped.
- Optional API-key collectors: Regulations.gov v4 (REGULATIONS_GOV_API_KEY) and EIA Form 860M Open Data API v2 (EIA_API_KEY) skip cleanly without error until keys are configured in GitHub Secrets.
- Disabled WAF/404 endpoints: Endpoints that block GitHub Actions datacenter IPs (e.g., ferc.gov HTML, aemc.gov.au RSS, publicpower.org RSS) remain explicitly documented as disabled while coverage continues via Federal Register APIs and labeled secondary news.
