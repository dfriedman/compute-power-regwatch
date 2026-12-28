/**
 * Compute & Power RegWatch — Primary-PDF-Grounded Data-Center Tariff & Credit Liability Stress-Tester Engine.
 * Pure ES module (zero DOM dependencies) for deterministic browser calculation and Node unit testing.
 *
 * Every mandated coefficient traces verbatim to verified primary filings tracked in data/matrix.json & data/dockets.json.
 * User-editable site/market assumptions (reference power rate $/MWh, allocated upgrades, LOC bps, GPU density) are
 * strictly separated from mandated tariff formulas.
 */

export const REVOLVER_LC_BENCHMARKS = [
  {
    id: "ig_reit",
    label: "IG REIT (77.5 bps)",
    detail: "EQIX / DLR unsecured revolver initial margin",
    bps: 77.5,
    creditProfile: "ig",
  },
  {
    id: "dev_grid_low",
    label: "HPC Dev Floor (125 bps)",
    detail: "WULF / CIFR 1st-lien revolver grid low",
    bps: 125,
    creditProfile: "non_ig",
  },
  {
    id: "dev_init",
    label: "HPC Dev Initial (175 bps)",
    detail: "CORZ / WULF / CIFR 1st-lien initial spread",
    bps: 175,
    creditProfile: "non_ig",
  },
  {
    id: "dev_high",
    label: "HPC Dev High (225 bps)",
    detail: "APLD secured revolver margin",
    bps: 225,
    creditProfile: "non_ig",
  },
  {
    id: "stress_300",
    label: "Stress Default (300 bps)",
    detail: "High-stress / bespoke non-IG LOC carry",
    bps: 300,
    creditProfile: "non_ig",
  },
];

export const GPU_PROFILES = {
  h100: {
    id: "h100",
    label: "H100 SXM Cluster",
    kwPerGpuAllIn: 1.15, // ~0.92 kW IT/GPU incl. host overhead × 1.25 PUE ≈ 1.15 kW/GPU (~870 GPUs/MW)
    pue: 1.25,
    defaultCapexPerGpuUsd: 30000,
    defaultSpotGpuHrUsd: 2.2,
    note: "Illustrative ~870 GPUs/MW all-in (1.15 kW/GPU incl. server/network overhead at 1.25 PUE)",
  },
  b200: {
    id: "b200",
    label: "B200 NVL72 Cluster",
    kwPerGpuAllIn: 1.65, // ~1.38 kW IT/GPU incl. NVLink/rack overhead × 1.20 liquid-cooled PUE ≈ 1.65 kW/GPU (~606 GPUs/MW)
    pue: 1.2,
    defaultCapexPerGpuUsd: 42000,
    defaultSpotGpuHrUsd: 3.4,
    note: "Illustrative ~606 GPUs/MW all-in (1.65 kW/GPU incl. NVL72 rack overhead at 1.20 liquid-cooled PUE)",
  },
};

export const HEDGE_SHOCK_PRESETS = {
  base: {
    id: "base",
    label: "Base Case",
    spotShockPct: 0,
    curtailmentPct: 0,
    macDowngrade: false,
    desc: "Normal grid availability, unchanged spot GPU rental benchmark, and baseline credit status.",
  },
  spot_crash: {
    id: "spot_crash",
    label: "GPU Spot Crash (-40%)",
    spotShockPct: -40,
    curtailmentPct: 0,
    macDowngrade: false,
    desc: "Spot GPU rental index falls 40% while physical availability holds — tests how short NYMEX 730 GPU-hr futures defend DSCR.",
  },
  curtailment_rally: {
    id: "curtailment_rally",
    label: "Curtailment + Spot Rally",
    spotShockPct: 50,
    curtailmentPct: 30,
    macDowngrade: false,
    desc: "Mandatory grid curtailment cuts deliverable GPU-hours by 30% while spot & index rally +50% — isolates excess-short loss and variation margin against fixed power floors.",
  },
  mac_downgrade_rally: {
    id: "mac_downgrade_rally",
    label: "MAC Downgrade + Rally",
    spotShockPct: 35,
    curtailmentPct: 10,
    macDowngrade: true,
    desc: "Utility MAC downgrade collateral call (e.g. Dominion +$1.05M/MVA) hits simultaneously with a +35% GPU futures variation-margin call.",
  },
};

export const JURISDICTION_MODELS = [
  {
    id: "va_dominion",
    region: "US",
    shortName: "Virginia (Dominion)",
    fullName: "Virginia — Dominion Energy GS-5 & Sec. XXVII (PJM)",
    regulator: "VA SCC",
    docket: "PUR-2025-00058",
    docketId: "va-scc-pur-2025-00058-dominion-gs5",
    legalStatus: "Adopted (eff. Jan 1, 2027)",
    isProposed: false,
    thresholdMw: 25,
    currency: "USD",
    sourceName: "VA SCC Tariff — Sec. XXVII Collateral (PDF p. 4)",
    sourceUrl: "https://www.scc.virginia.gov/docketsearch/DOCS/8f5h01%21.PDF#page=4",
    companionUrl: "https://www.scc.virginia.gov/docketsearch/DOCS/8f5h01%21.PDF#page=164",
    companionLabel: "Schedule GS-5 (PDF p. 164)",
  },
  {
    id: "tx_ercot",
    region: "US",
    shortName: "Texas (ERCOT)",
    fullName: "Texas — ERCOT / PUCT Large Load Security (16 TAC §25.194)",
    regulator: "PUCT / ERCOT",
    docket: "PUCT 58481 / 16 TAC §25.194",
    docketId: "puct-58481-ercot-large-load-sb6",
    legalStatus: "Adopted (Oct 2, 2026)",
    isProposed: false,
    thresholdMw: 75,
    currency: "USD",
    sourceName: "Texas Register (16 TAC §25.194)",
    sourceUrl:
      "https://www.sos.texas.gov/sites/default/files/register/issue-edd7a0be-2026-10-02/html/October22026/Adopted%20Rules/16.ECONOMIC%20REGULATION.html#66",
  },
  {
    id: "oh_aep",
    region: "US",
    shortName: "Ohio (AEP Ohio)",
    fullName: "Ohio — AEP Ohio Schedule DCT (Sheets 223-1 to 223-8)",
    regulator: "PUCO",
    docket: "24-0508-EL-ATA",
    docketId: "oh-puco-24-0508-aep-datacenter-tariff",
    legalStatus: "In Force · Under Appeal",
    isProposed: false,
    thresholdMw: 25,
    currency: "USD",
    sourceName: "AEP Ohio Tariff Book (Schedule DCT, Sheets 223-1 to 223-8)",
    sourceUrl: "https://www.aepohio.com/lib/docs/ratesandtariffs/Ohio/December_2026_Ohio_Power_Tariff_Book.pdf#page=116",
  },
  {
    id: "or_pge",
    region: "US",
    shortName: "Oregon (PGE Sch. 96)",
    fullName: "Oregon — PGE Schedule 96 / POWER Act (HB 3546)",
    regulator: "OPUC",
    docket: "UM 2377 / HB 3546",
    docketId: "or-opuc-um2377-hb3546-power-act",
    legalStatus: "Adopted (PGE) · Pending (PacifiCorp)",
    isProposed: false,
    thresholdMw: 20,
    currency: "USD",
    sourceName: "OPUC Release PR-202609 (PDF)",
    sourceUrl: "https://www.oregon.gov/puc/news-events/Documents/PR-202609.pdf",
  },
  {
    id: "wi_we_energies",
    region: "US",
    shortName: "Wisconsin (We Energies)",
    fullName: "Wisconsin — We Energies Very Large Customer (VLC) Tariff",
    regulator: "PSCW",
    docket: "6630-TE-113",
    docketId: "wi-pscw-6630-te-113-we-energies-vlc",
    legalStatus: "Adopted (May 2026 Final Order · Under Court Challenge)",
    isProposed: false,
    thresholdMw: 100,
    currency: "USD",
    sourceName: "PSCW Press Release (Apr 24, 2026)",
    sourceUrl: "https://psc.wi.gov/Documents/PressReleases/04.24.2026PressRelease.PDF",
  },
  {
    id: "uk_ofgem",
    region: "UK",
    shortName: "Great Britain (Ofgem)",
    fullName: "Great Britain — Ofgem Proposed Curate Option 1A (DCCF)",
    regulator: "Ofgem",
    docket: "Demand Connections Reform (Curate)",
    docketId: "uk-ofgem-demand-connections-curate",
    legalStatus: "Proposed · Awaiting Decision",
    isProposed: true,
    thresholdMw: 40,
    currency: "GBP",
    sourceName: "Ofgem Curate Consultation PDF (p. 6)",
    sourceUrl:
      "https://www.ofgem.gov.uk/sites/default/files/2026-07/Proposed-data-centre-connection-reforms-curate-consultation-document.pdf#page=6",
  },
];

export const DEFAULT_INPUTS = {
  jurisdiction: "va_dominion",
  mw: 100,
  creditProfile: "non_ig", // "ig" | "non_ig"
  gpuProfile: "b200", // "h100" | "b200"
  powerRateMwh: 65,
  powerFactor: 0.95,
  ercotUpgradesM: 40,
  ercotCiacM: 10,
  ohioAffiliatedSites: 1, // 1 | 2
  ohioExemptA3: false, // true ONLY if customer/guarantor meets BOTH A-/A3 ratings AND >10x liquidity
  ukDccfRatePct: 5.0, // 2.5 .. 7.5% of £9.5M/MW
  gbpUsdRate: 1.27,
  locFeeBpsIg: 75, // 0.75% p.a.
  locFeeBpsNonIg: 300, // 3.00% p.a.
  baseUtilPct: 85,
  stressUtilPct: 60,
  // Milestone 5: Neocloud DSCR & NYMEX GPU Futures Hedge Simulator inputs
  shockPreset: "spot_crash",
  debtLtvPct: 65,
  debtRatePct: 10.0,
  debtTermYrs: 4,
  spotGpuHr: 3.4,
  hedgeRatioPct: 60,
  nonPowerOpexMwYrUsd: 350000,
};

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeInputs(raw = {}) {
  const jurValid = JURISDICTION_MODELS.some((j) => j.id === raw.jurisdiction);
  const gpuValid = Object.prototype.hasOwnProperty.call(GPU_PROFILES, raw.gpuProfile);
  const shockValid = Object.prototype.hasOwnProperty.call(HEDGE_SHOCK_PRESETS, raw.shockPreset);
  const gpuId = gpuValid ? raw.gpuProfile : DEFAULT_INPUTS.gpuProfile;
  const defaultSpot = GPU_PROFILES[gpuId].defaultSpotGpuHrUsd;
  return {
    jurisdiction: jurValid ? raw.jurisdiction : DEFAULT_INPUTS.jurisdiction,
    mw: clampNum(raw.mw, 10, 1000, DEFAULT_INPUTS.mw),
    creditProfile: raw.creditProfile === "ig" ? "ig" : "non_ig",
    gpuProfile: gpuId,
    powerRateMwh: clampNum(raw.powerRateMwh, 20, 250, DEFAULT_INPUTS.powerRateMwh),
    powerFactor: clampNum(raw.powerFactor, 0.85, 1.0, DEFAULT_INPUTS.powerFactor),
    ercotUpgradesM: clampNum(raw.ercotUpgradesM, 0, 500, DEFAULT_INPUTS.ercotUpgradesM),
    ercotCiacM: clampNum(raw.ercotCiacM, 0, 250, DEFAULT_INPUTS.ercotCiacM),
    ohioAffiliatedSites: Number(raw.ohioAffiliatedSites) === 2 ? 2 : 1,
    ohioExemptA3: raw.ohioExemptA3 === true || raw.ohioExemptA3 === "true" || raw.ohioExemptA3 === "1",
    ukDccfRatePct: clampNum(raw.ukDccfRatePct, 2.5, 7.5, DEFAULT_INPUTS.ukDccfRatePct),
    gbpUsdRate: clampNum(raw.gbpUsdRate, 0.8, 2.0, DEFAULT_INPUTS.gbpUsdRate),
    locFeeBpsIg: clampNum(raw.locFeeBpsIg, 0, 1500, DEFAULT_INPUTS.locFeeBpsIg),
    locFeeBpsNonIg: clampNum(raw.locFeeBpsNonIg, 0, 1500, DEFAULT_INPUTS.locFeeBpsNonIg),
    baseUtilPct: clampNum(raw.baseUtilPct, 20, 100, DEFAULT_INPUTS.baseUtilPct),
    stressUtilPct: clampNum(raw.stressUtilPct, 15, 95, DEFAULT_INPUTS.stressUtilPct),
    shockPreset: shockValid ? raw.shockPreset : DEFAULT_INPUTS.shockPreset,
    debtLtvPct: clampNum(raw.debtLtvPct, 0, 85, DEFAULT_INPUTS.debtLtvPct),
    debtRatePct: clampNum(raw.debtRatePct, 2, 22, DEFAULT_INPUTS.debtRatePct),
    debtTermYrs: clampNum(raw.debtTermYrs, 2, 10, DEFAULT_INPUTS.debtTermYrs),
    spotGpuHr: clampNum(raw.spotGpuHr, 0.5, 15, defaultSpot),
    hedgeRatioPct: clampNum(raw.hedgeRatioPct, 0, 100, DEFAULT_INPUTS.hedgeRatioPct),
    nonPowerOpexMwYrUsd: clampNum(raw.nonPowerOpexMwYrUsd, 50000, 2000000, DEFAULT_INPUTS.nonPowerOpexMwYrUsd),
  };
}

/**
 * Exact piecewise post-ramp minimum demand formula from AEP Ohio Schedule DCT (Sheet 223-4):
 * - Below 25 MW: not covered by Schedule DCT
 * - 25 MW to 75 MW: 15 MW + 85% of contract capacity above 25 MW (e.g., 50 MW -> 36.25 MW = 72.5%)
 * - Above 75 MW: 57.5 MW + 100% of contract capacity above 75 MW, capped at 85% of contract capacity
 *   (e.g., 100 MW -> 82.5 MW; 200 MW -> 170 MW = 85%)
 */
export function computeAepOhioFloorMw(contractMw) {
  const c = Number(contractMw);
  if (!Number.isFinite(c) || c < 25) return 0;
  if (c <= 75) return 15 + 0.85 * (c - 25);
  return Math.min(57.5 + (c - 75), 0.85 * c);
}

/**
 * Computes tariff-mandated credit liabilities + implied $/GPU-hr floors for a single jurisdiction.
 */
export function computeJurisdictionStressTest(rawInputs = {}) {
  const inp = normalizeInputs(rawInputs);
  const meta = JURISDICTION_MODELS.find((j) => j.id === inp.jurisdiction) || JURISDICTION_MODELS[0];
  const gpu = GPU_PROFILES[inp.gpuProfile] || GPU_PROFILES.b200;
  const isIg = inp.creditProfile === "ig";
  const hoursPerYear = 8760;

  const mw = inp.mw;
  const mva = mw / inp.powerFactor;
  const belowThreshold = mw < meta.thresholdMw;

  let collateralUsd = 0;
  let collateralIgUsd = 0;
  let collateralNonIgUsd = 0;
  let collateralNativeGbp = null;
  let downgradeShockUsd = 0;
  let termYears = 0;
  let minFloorPct = 0;
  let minBillingMw = 0;
  let effectiveRateMwh = inp.powerRateMwh;
  let extraAnnualSurchargeUsdAt100 = 0;
  let nominalMinCommitmentUsd = 0;
  let exitExposureUsd = 0;
  let exitExposureLabel = "";
  let creditGateNote = "";
  let stackingNote = "";
  let stackingPenaltyMw = 0;
  let formulaLines = [];

  if (meta.id === "va_dominion") {
    collateralNonIgUsd = belowThreshold ? 0 : mva * 1_500_000;
    collateralIgUsd = belowThreshold ? 0 : mva * 450_000;
    collateralUsd = isIg ? collateralIgUsd : collateralNonIgUsd;
    downgradeShockUsd = !belowThreshold && isIg ? collateralNonIgUsd - collateralIgUsd : 0;
    termYears = belowThreshold ? 0 : 14;
    // Exact tariff rules: 85% T&D and 60% Generation minimums (72.5% blended illustrative midpoint assuming 50/50 split)
    minFloorPct = belowThreshold ? 0 : 0.725;
    minBillingMw = mw * minFloorPct;
    const annualMin = minBillingMw * hoursPerYear * inp.powerRateMwh;
    nominalMinCommitmentUsd = annualMin * termYears;
    exitExposureUsd = nominalMinCommitmentUsd;
    exitExposureLabel = belowThreshold
      ? "Below 25 MW GS-5 / Sec. XXVII threshold"
      : "Nominal remaining minimums over 14-yr term (20% 1-time cut w/ 36-mo notice)";
    creditGateNote =
      "70% collateral exemption ($450k/MVA vs $1.5M/MVA) requires BBB-/Baa3 customer rating, qualifying ultimate-parent/affiliate Parental Guaranty, or >10x liquidity; unaffiliated IG tenants do not automatically qualify the utility customer.";
    formulaLines = [
      {
        kind: "mandated",
        label: "Sec. XXVII.D Upfront Collateral",
        detail: `${mva.toFixed(1)} MVA (${mw} MW ÷ ${inp.powerFactor} PF) × ${isIg ? "$450k/MVA (70% IG/guaranty exemption)" : "$1.5M/MVA (standard non-exempt)"}; releases 1/14 annually.`,
      },
      {
        kind: "mandated",
        label: "MAC Downgrade Trigger",
        detail: isIg
          ? `Loss of qualifying IG/guaranty status triggers +$1.05M/MVA (+$${((collateralNonIgUsd - collateralIgUsd) / 1e6).toFixed(1)}M) replacement collateral under threat of disconnection.`
          : `Not applicable to non-IG customers ($0 MAC call; already posting full $1.5M/MVA). Applies only if a qualifying IG/guaranty customer loses exempt status (+$1.05M/MVA / +$${((collateralNonIgUsd - collateralIgUsd) / 1e6).toFixed(1)}M).`,
      },
      {
        kind: "mandated",
        label: "GS-5 Minimum Billing & Term",
        detail: "14-year contract term (<=4-yr ramp); 85% T&D and 60% Generation monthly demand minimums; exit fee equals nominal remaining minimums.",
      },
      {
        kind: "assumption",
        label: "Illustrative Dollar Conversion (All-In Proxy)",
        detail: `Uses 72.5% blended T&D/Gen midpoint × $${inp.powerRateMwh}/MWh user-editable all-in proxy rate to translate MW floors into nominal USD commitment and $/GPU-hr. Caution: an all-in $/MWh rate can overstate GS-5 minimums that apply strictly to T&D and generation demand components.`,
      },
    ];
  } else if (meta.id === "tx_ercot") {
    const intermed = belowThreshold ? 0 : mw * 50_000;
    const upgradesUsd = belowThreshold ? 0 : inp.ercotUpgradesM * 1_000_000;
    const slliaSec = Math.max(intermed, upgradesUsd);
    const ciacUsd = belowThreshold ? 0 : inp.ercotCiacM * 1_000_000;
    collateralNonIgUsd = slliaSec + ciacUsd;
    collateralIgUsd = slliaSec + ciacUsd; // Same total security; IG reduces cash drag via BBB-/Baa3 parent guaranty on SLLIA security
    collateralUsd = slliaSec + ciacUsd;
    downgradeShockUsd = 0;
    termYears = belowThreshold ? 0 : 2; // 24-month energization milestone window under §25.194
    minFloorPct = 0; // Competitive ERCOT retail market; §25.194 governs interconnection security rather than retail min-bill
    minBillingMw = 0;
    nominalMinCommitmentUsd = 0;
    exitExposureUsd = belowThreshold ? 0 : slliaSec * 0.2 + ciacUsd;
    exitExposureLabel = belowThreshold
      ? "Below 75 MW SB 6 / §25.194 large-load threshold"
      : "20% forfeiture drawdown on SLLIA security + non-refundable cash CIAC";
    creditGateNote =
      "BBB-/Baa3 parent guaranty can satisfy SLLIA security (avoiding LOC drag), but CIAC remains 100% cash and separate §25.193 minimum-billing security may apply.";
    formulaLines = [
      {
        kind: "mandated",
        label: "16 TAC §25.194 SLLIA Security",
        detail: `max($50k/MW × ${mw} MW = $${(intermed / 1e6).toFixed(1)}M, Allocated System Upgrades $${inp.ercotUpgradesM.toFixed(1)}M) = $${(slliaSec / 1e6).toFixed(1)}M + $${inp.ercotCiacM.toFixed(1)}M cash CIAC.`,
      },
      {
        kind: "mandated",
        label: "24-Month Energization Forfeiture",
        detail: `Withdrawal or missing the 24-month energization milestone forfeits 20% of SLLIA security ($${((slliaSec * 0.2) / 1e6).toFixed(1)}M) before staged 20% returns.`,
      },
      {
        kind: "assumption",
        label: "Site-Specific Upgrade & CIAC Inputs",
        detail: `Allocated upgrades ($${inp.ercotUpgradesM}M) and cash CIAC ($${inp.ercotCiacM}M) are user-adjustable site inputs; retail energy billed at $${inp.powerRateMwh}/MWh (no statewide retail take-or-pay floor in §25.194).`,
      },
    ];
  } else if (meta.id === "oh_aep") {
    const floorMw = computeAepOhioFloorMw(mw);
    minBillingMw = floorMw;
    minFloorPct = mw > 0 ? floorMw / mw : 0;
    termYears = belowThreshold ? 0 : 8; // ramp (up to 4 yrs) + 8-yr initial post-ramp minimum term
    const annualMin = minBillingMw * hoursPerYear * inp.powerRateMwh;
    nominalMinCommitmentUsd = annualMin * termYears;
    exitExposureUsd = belowThreshold ? 0 : mw * hoursPerYear * inp.powerRateMwh * termYears;
    exitExposureLabel = belowThreshold
      ? "Below 25 MW Schedule DCT threshold"
      : "Failure to energize bills on 100% full contracted capacity over 8-yr initial term";
    // Schedule DCT (Sheets 223-1 to 223-8): Collateral = 50% of total minimum charges over the full contract term,
    // waived ONLY if customer or co-signing guarantor holds BOTH A- (S&P) / A3 (Moody's) AND audited cash >10x collateral.
    // BBB-/Baa3 alone does NOT qualify; surety bonds are explicitly excluded.
    const fullTermCollateralUsd = belowThreshold ? 0 : nominalMinCommitmentUsd * 0.5;
    collateralNonIgUsd = fullTermCollateralUsd;
    collateralIgUsd = inp.ohioExemptA3 ? 0 : fullTermCollateralUsd;
    collateralUsd = inp.ohioExemptA3 ? 0 : fullTermCollateralUsd;
    downgradeShockUsd = !belowThreshold && inp.ohioExemptA3 ? fullTermCollateralUsd : 0;
    if (!belowThreshold && inp.ohioAffiliatedSites === 2 && mw >= 50) {
      const perSite = mw / 2;
      const standaloneSum = 2 * computeAepOhioFloorMw(perSite);
      stackingPenaltyMw = Math.max(0, floorMw - standaloneSum);
      stackingNote = `Sheet 223-4 affiliated stacking: two ${perSite.toFixed(0)} MW affiliated new loads stack in energization order to ${floorMw.toFixed(2)} MW vs. ${standaloneSum.toFixed(2)} MW standalone (+${stackingPenaltyMw.toFixed(2)} MW jump).`;
    }
    creditGateNote =
      "Schedule DCT (in force while under Ohio Supreme Court appeal No. 2025-1458) requires collateral equal to 50% of total full-term minimum charges unless the customer or co-signing guarantor holds BOTH A-/A3 credit ratings AND audited GAAP cash & equivalents >10x the collateral requirement. BBB-/Baa3 alone is NOT exempt, and surety bonds are not accepted (cash, LOC, or qualifying parental guaranty only).";
    formulaLines = [
      {
        kind: "mandated",
        label: "Schedule DCT 50% Collateral Requirement",
        detail: belowThreshold
          ? "Below 25 MW Schedule DCT applicability threshold."
          : `50% of total minimum charges over full contract term (modeled on 8-yr post-ramp term = $${(fullTermCollateralUsd / 1e6).toFixed(1)}M; ramp-period minimums excluded). Waived ONLY with BOTH A-/A3 ratings AND audited cash >10x collateral (${inp.ohioExemptA3 ? "exempt selected -> $0 posted" : "non-exempt; BBB-/Baa3 does not qualify"}). Surety bonds not accepted.`,
      },
      {
        kind: "mandated",
        label: "Sheet 223-4 Tiered Post-Ramp Floor",
        detail: `${mw} MW contracted -> ${floorMw.toFixed(2)} MW (${(minFloorPct * 100).toFixed(1)}%) post-ramp minimum demand floor (15 MW + 85% of 25–75 MW; 57.5 MW + >75 MW capped at 85%), subject to 11-month 85% peak ratchet.`,
      },
      {
        kind: "mandated",
        label: "Contract Term & Failure-to-Energize",
        detail: "Ramp (up to 4 yrs) + 8-yr minimum term; failure to energize triggers billing on 100% of full contracted capacity over the initial term.",
      },
      ...(stackingNote
        ? [{ kind: "mandated", label: "Affiliated New Load Aggregation", detail: stackingNote }]
        : []),
      {
        kind: "assumption",
        label: "Illustrative Dollar Conversion (All-In Proxy)",
        detail: `Uses $${inp.powerRateMwh}/MWh user-editable all-in proxy rate across the 8-yr post-ramp minimum term (excludes up to 4-yr ramp period; full-term collateral including ramp charges would be higher). Caution: an all-in $/MWh rate can overstate Schedule DCT minimum demand/transmission charges.`,
      },
    ];
  } else if (meta.id === "or_pge") {
    termYears = belowThreshold ? 0 : 10;
    effectiveRateMwh = belowThreshold ? inp.powerRateMwh : inp.powerRateMwh * 1.29; // ~29% average PGE Schedule 96 DC rate increase
    extraAnnualSurchargeUsdAt100 = mw >= 100 ? mw * hoursPerYear * 10 : 0; // $0.01/kWh = $10/MWh surcharge on >=100 MW
    minFloorPct = belowThreshold ? 0 : 0.8; // Illustrative minimum projected-usage billing floor under HB 3546 >=10-yr contracts
    minBillingMw = mw * minFloorPct;
    const annualMin = minBillingMw * hoursPerYear * effectiveRateMwh + extraAnnualSurchargeUsdAt100 * minFloorPct;
    nominalMinCommitmentUsd = annualMin * termYears;
    exitExposureUsd = nominalMinCommitmentUsd;
    exitExposureLabel = belowThreshold
      ? "Below 20 MW HB 3546 / Schedule 96 threshold"
      : "Statutory >=10-yr minimum projected-usage billing obligation (clean-energy gate applies)";
    creditGateNote =
      "HB 3546 mandates >=10-year contracts with minimum projected-usage billing and clean-energy resource availability before taking service; >=100 MW PGE campuses incur an additional 1¢/kWh ($10/MWh) surcharge.";
    formulaLines = [
      {
        kind: "mandated",
        label: "HB 3546 & PGE Schedule 96 Rate Step-Up",
        detail: `Average ~29% data-center rate increase ($${inp.powerRateMwh} -> $${effectiveRateMwh.toFixed(1)}/MWh) plus ${mw >= 100 ? "$0.01/kWh ($10/MWh) >=100 MW surcharge ($" + (extraAnnualSurchargeUsdAt100 / 1e6).toFixed(2) + "M/yr at 100% LF)" : "no >=100 MW surcharge (below 100 MW)"}.`,
      },
      {
        kind: "mandated",
        label: "Statutory Contract Term",
        detail: ">=10-year minimum contract term with predictable under-utilization charges and clean-energy availability gating.",
      },
      {
        kind: "assumption",
        label: "Illustrative Minimum-Usage Floor",
        detail: "Uses 80% illustrative minimum projected-usage floor (exact % set in customer-specific Schedule 96 contract).",
      },
    ];
  } else if (meta.id === "wi_we_energies") {
    termYears = belowThreshold ? 0 : 15;
    minFloorPct = belowThreshold ? 0 : 1.0; // 100% Full-Benefits generation cost responsibility (eliminated proposed 75% capacity-only option)
    minBillingMw = mw * minFloorPct;
    const annualMin = minBillingMw * hoursPerYear * inp.powerRateMwh;
    nominalMinCommitmentUsd = annualMin * termYears;
    exitExposureUsd = nominalMinCommitmentUsd;
    const rejected75Annual = mw * 0.75 * hoursPerYear * inp.powerRateMwh;
    const stepUpAnnual = annualMin - rejected75Annual;
    exitExposureLabel = belowThreshold
      ? "Below 100 MW We Energies VLC threshold (lowered from 500 MW)"
      : "15-yr 100% Full-Benefits cost-causation commitment (+33.3% vs. rejected 75% option)";
    creditGateNote =
      "PSCW Apr 24, 2026 order lowered VLC applicability from 500 MW to 100 MW, mandated a 15-yr minimum term, and eliminated the 75% capacity-only discount in favor of 100% Full-Benefits responsibility.";
    formulaLines = [
      {
        kind: "mandated",
        label: "PSCW 6630-TE-113 100% Full-Benefits Rule",
        detail: belowThreshold
          ? `Site (${mw} MW) sits below the 100 MW VLC threshold (lowered from 500 MW in Apr 2026).`
          : `100% Full-Benefits generation responsibility over 15 years — adds +$${(stepUpAnnual / 1e6).toFixed(1)}M/yr (+33.3%) vs. We Energies' rejected 75% capacity-only proposal.`,
      },
      {
        kind: "assumption",
        label: "Illustrative Dollar Conversion",
        detail: `Uses $${inp.powerRateMwh}/MWh reference tariff rate to express the 15-yr 100% Full-Benefits commitment.`,
      },
    ];
  } else if (meta.id === "uk_ofgem") {
    const dccfPerMwGbp = 9_500_000 * (inp.ukDccfRatePct / 100);
    collateralNativeGbp = belowThreshold ? 0 : mw * dccfPerMwGbp;
    collateralUsd = collateralNativeGbp * inp.gbpUsdRate;
    collateralIgUsd = collateralUsd;
    collateralNonIgUsd = collateralUsd;
    downgradeShockUsd = 0;
    termYears = 1; // M6.Dc >=20% / 1-yr binding offtaker gate for lease/sale pathway
    minFloorPct = 0; // DCCF is a connection commitment fee returned at energisation, not an ongoing retail power floor
    minBillingMw = 0;
    nominalMinCommitmentUsd = 0;
    exitExposureUsd = collateralUsd;
    exitExposureLabel = belowThreshold
      ? "Below 40 MW DCCF threshold (>=10 MW milestones still apply)"
      : `100% forfeitable on termination or capacity reduction (£${(collateralNativeGbp / 1e6).toFixed(1)}M; returned at energisation)`;
    creditGateNote =
      "PROPOSED (awaiting Ofgem final decision). M6.Dc requires BBB-/Baa3 rating or CUSC Sec. 15 credit support (6-mo downgrade cure) plus >=20% / 1-yr binding compute offtaker contract for lease/sale builds.";
    formulaLines = [
      {
        kind: "mandated",
        label: "Proposed Option 1A DCCF (2.5%–7.5% of £9.5M/MW)",
        detail: belowThreshold
          ? `Below 40 MW DCCF threshold (milestones apply >=10 MW IT load).`
          : `${inp.ukDccfRatePct.toFixed(1)}% × £9.5M/MW = £${(dccfPerMwGbp / 1000).toFixed(1)}k/MW × ${mw} MW = £${(collateralNativeGbp / 1e6).toFixed(2)}M ($${(collateralUsd / 1e6).toFixed(2)}M at ${inp.gbpUsdRate} $/£). 100% forfeitable on exit.`,
      },
      {
        kind: "mandated",
        label: "M6.Dc Financial & Offtaker Gate",
        detail: "Requires BBB-/Baa3 rating or credit support (6-mo downgrade cure) + binding >=20% / 1-yr compute offtaker contract for non-hyperscaler lease/sale sites.",
      },
      {
        kind: "assumption",
        label: "Proposed Fee Slider & FX Conversion",
        detail: `Selected fee rate (${inp.ukDccfRatePct.toFixed(1)}% within Ofgem's 2.5%–7.5% consultation band) and GBP/USD FX (${inp.gbpUsdRate}) are user-adjustable assumptions.`,
      },
    ];
  }

  // GPU-Hour Economics Bridge
  const gpusPerMw = 1000 / gpu.kwPerGpuAllIn;
  const totalGpus = mw * gpusPerMw;
  const annualMaxGpuHrs = totalGpus * hoursPerYear;
  const locBps = isIg ? inp.locFeeBpsIg : inp.locFeeBpsNonIg;
  // For TX ERCOT, CIAC is cash (cost of capital not doubled as LOC); keep transparent LOC carry on total credit support
  const annualCarryUsd = collateralUsd * (locBps / 10000);

  const calcPerGpuHr = (utilPct) => {
    const u = utilPct / 100;
    const deliveredHrs = annualMaxGpuHrs * u;
    if (deliveredHrs <= 0) return { total: 0, variableOnly: 0, floorPenalty: 0, carry: 0 };
    const billedFactor = Math.max(u, minFloorPct);
    const annualVariableEnergyUsd = mw * hoursPerYear * u * effectiveRateMwh + extraAnnualSurchargeUsdAt100 * u;
    const annualBilledEnergyUsd = mw * hoursPerYear * billedFactor * effectiveRateMwh + extraAnnualSurchargeUsdAt100 * billedFactor;
    const floorPenaltyUsd = Math.max(0, annualBilledEnergyUsd - annualVariableEnergyUsd);
    return {
      total: (annualBilledEnergyUsd + annualCarryUsd) / deliveredHrs,
      variableOnly: annualVariableEnergyUsd / deliveredHrs,
      floorPenalty: floorPenaltyUsd / deliveredHrs,
      carry: annualCarryUsd / deliveredHrs,
    };
  };

  const gpuBase = calcPerGpuHr(inp.baseUtilPct);
  const gpuStress = calcPerGpuHr(inp.stressUtilPct);

  return {
    meta,
    inputs: inp,
    gpu,
    belowThreshold,
    mva,
    totalGpus,
    collateralUsd,
    collateralIgUsd,
    collateralNonIgUsd,
    collateralNativeGbp,
    downgradeShockUsd,
    annualCarryUsd,
    locBps,
    termYears,
    minFloorPct,
    minBillingMw,
    effectiveRateMwh,
    extraAnnualSurchargeUsdAt100,
    nominalMinCommitmentUsd,
    exitExposureUsd,
    exitExposureLabel,
    creditGateNote,
    stackingNote,
    stackingPenaltyMw,
    formulaLines,
    gpuBase,
    gpuStress,
  };
}

/**
 * Runs the active MW, credit profile, and market assumptions across all 6 jurisdictions simultaneously.
 */
export function computeAllJurisdictionsComparison(rawInputs = {}) {
  const base = normalizeInputs(rawInputs);
  return JURISDICTION_MODELS.map((j) =>
    computeJurisdictionStressTest({
      ...base,
      jurisdiction: j.id,
    })
  );
}

/**
 * Milestone 5: Full Neocloud DSCR & NYMEX 730 GPU-hr Linear Futures Hedge Simulator.
 * Combines GPU-backed debt service, verified utility tariff take-or-pay floors/collateral,
 * and short linear GPU futures P&L + variation-margin liquidity calls under market/grid shocks.
 */
export function computeNeocloudHedgeSimulation(rawInputs = {}) {
  const inp = normalizeInputs(rawInputs);
  const tariff = computeJurisdictionStressTest(inp);
  const preset = HEDGE_SHOCK_PRESETS[inp.shockPreset] || HEDGE_SHOCK_PRESETS.spot_crash;
  const hoursPerYear = 8760;

  const capexPerGpuUsd = tariff.gpu.defaultCapexPerGpuUsd || 42000;
  const totalCapexUsd = tariff.totalGpus * capexPerGpuUsd;
  const debtPrincipalUsd = totalCapexUsd * (inp.debtLtvPct / 100);
  const r = inp.debtRatePct / 100;
  const n = inp.debtTermYrs;
  const annualDebtServiceUsd =
    debtPrincipalUsd <= 0
      ? 0
      : r <= 0
        ? debtPrincipalUsd / n
        : (debtPrincipalUsd * r) / (1 - Math.pow(1 + r, -n));

  const expectedAnnualGpuHrs = tariff.totalGpus * hoursPerYear * (inp.baseUtilPct / 100);
  const hedgedGpuHours = expectedAnnualGpuHrs * (inp.hedgeRatioPct / 100);
  // NYMEX Silicon Data GPU Rental Index Futures contract unit = 730 GPU-hours / month
  const nymexMonthlyContracts = Math.round(hedgedGpuHours / 12 / 730);

  const realizedUtil = (inp.baseUtilPct / 100) * (1 - preset.curtailmentPct / 100);
  const deliveredGpuHours = tariff.totalGpus * hoursPerYear * realizedUtil;
  const spotEntry = inp.spotGpuHr;
  const realizedSpot = spotEntry * (1 + preset.spotShockPct / 100);

  const physicalRevenueUsd = deliveredGpuHours * realizedSpot;
  // Short linear futures settle on (Entry - Realized Spot) × Hedged GPU-Hours
  const futuresPnlUsd = hedgedGpuHours * (spotEntry - realizedSpot);
  const variationMarginCallUsd = Math.max(0, -futuresPnlUsd);

  // Quantity-mismatch loss: excess hedged hours above delivered hours × adverse price move
  const excessShortHours = Math.max(0, hedgedGpuHours - deliveredGpuHours);
  const quantityMismatchLossUsd =
    realizedSpot > spotEntry ? excessShortHours * (realizedSpot - spotEntry) : 0;

  const billedFactor = Math.max(realizedUtil, tariff.minFloorPct);
  const billedPowerUsd =
    inp.mw * hoursPerYear * billedFactor * tariff.effectiveRateMwh +
    tariff.extraAnnualSurchargeUsdAt100 * billedFactor;
  const annualOpexUsd = inp.mw * inp.nonPowerOpexMwYrUsd;

  const unhedgedEbitdaUsd = physicalRevenueUsd - billedPowerUsd - annualOpexUsd - tariff.annualCarryUsd;
  const hedgedEbitdaUsd = unhedgedEbitdaUsd + futuresPnlUsd;

  const unhedgedDscr = annualDebtServiceUsd > 0 ? unhedgedEbitdaUsd / annualDebtServiceUsd : 0;
  const hedgedDscr = annualDebtServiceUsd > 0 ? hedgedEbitdaUsd / annualDebtServiceUsd : 0;

  const macShockUsd =
    preset.macDowngrade && !tariff.belowThreshold
      ? tariff.meta.id === "va_dominion"
        ? Math.max(tariff.downgradeShockUsd, tariff.collateralNonIgUsd - tariff.collateralIgUsd)
        : tariff.downgradeShockUsd
      : 0;
  const peakLiquidityRequiredUsd = tariff.collateralUsd + macShockUsd + variationMarginCallUsd;

  return {
    inputs: inp,
    preset,
    tariff,
    totalCapexUsd,
    debtPrincipalUsd,
    annualDebtServiceUsd,
    expectedAnnualGpuHrs,
    deliveredGpuHours,
    hedgedGpuHours,
    nymexMonthlyContracts,
    spotEntry,
    realizedSpot,
    realizedUtilPct: realizedUtil * 100,
    physicalRevenueUsd,
    futuresPnlUsd,
    variationMarginCallUsd,
    excessShortHours,
    quantityMismatchLossUsd,
    billedPowerUsd,
    annualOpexUsd,
    unhedgedEbitdaUsd,
    hedgedEbitdaUsd,
    unhedgedDscr,
    hedgedDscr,
    macShockUsd,
    peakLiquidityRequiredUsd,
  };
}

/**
 * Evaluates annual L/C credit-support fee drag across Report 04's verified SEC EDGAR bank revolver spreads.
 */
export function computeRevolverCarryComparison(stressResult) {
  const collateralUsd = Number(stressResult && stressResult.collateralUsd) || 0;
  const igCollateralUsd = Number(stressResult && stressResult.collateralIgUsd) || collateralUsd;
  const nonIgCollateralUsd = Number(stressResult && stressResult.collateralNonIgUsd) || collateralUsd;
  const igReitAnnualUsd = Math.round((igCollateralUsd * 77.5) / 100) / 100;
  const rows = REVOLVER_LC_BENCHMARKS.map((bm) => {
    const baseCol = bm.creditProfile === "ig" ? igCollateralUsd : nonIgCollateralUsd;
    const annualFeeUsd = Math.round((baseCol * bm.bps) / 100) / 100;
    return {
      ...bm,
      collateralUsd: baseCol,
      annualFeeUsd,
      deltaVsIgReitUsd: Math.round((annualFeeUsd - igReitAnnualUsd) * 100) / 100,
    };
  });
  return {
    activeCollateralUsd: collateralUsd,
    activeBps: Number(stressResult && stressResult.locBps) || 0,
    activeAnnualFeeUsd: Number(stressResult && stressResult.annualCarryUsd) || 0,
    igReitAnnualUsd,
    dev175AnnualUsd: Math.round((nonIgCollateralUsd * 175) / 100) / 100,
    dev225AnnualUsd: Math.round((nonIgCollateralUsd * 225) / 100) / 100,
    rows,
  };
}

/**
 * Evaluates Hedged DSCR across 0%, 20%, 40%, 60%, 80%, 100% NYMEX hedge ratios for Spot Crash vs. Curtailment Rally.
 */
export function computeHedgeSensitivityCurve(rawInputs = {}) {
  const ratios = [0, 20, 40, 60, 80, 100];
  const base = normalizeInputs(rawInputs);
  return {
    ratios,
    spotCrashDscr: ratios.map(
      (hr) => computeNeocloudHedgeSimulation({ ...base, shockPreset: "spot_crash", hedgeRatioPct: hr }).hedgedDscr
    ),
    curtailmentRallyDscr: ratios.map(
      (hr) => computeNeocloudHedgeSimulation({ ...base, shockPreset: "curtailment_rally", hedgeRatioPct: hr }).hedgedDscr
    ),
  };
}
