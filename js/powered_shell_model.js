/**
 * Compute & Power RegWatch — Powered-Shell Liquidity Waterfall, L/C Squeeze &
 * Bridge-to-144A Project Finance Engine (v2.0 — Post Stage 3.5 Red-Team Hardening).
 *
 * Pure ES module (zero DOM dependencies) designed for deterministic browser calculation,
 * Node unit testing, and exact numerical parity with scripts/model_powered_shell.py.
 */

import {
  JURISDICTION_MODELS,
  computeJurisdictionStressTest,
} from "./calculator.js?v=20261228j";

export const UNQUANTIFIED_COLLATERAL_JURISDICTIONS = {
  wi_we_energies:
    "PSCW 6630-TE-113 May 2026 Final Order imposed financial security / collateral requirements (challenged in court by Oracle), but the tariff formula is not yet extracted from the final compliance tariff into this model. Do NOT treat as $0.",
  or_pge:
    "HB 3546 / Schedule 96 sets customer-specific credit and security terms by individual contract; primary OPUC release does not state a uniform $/MW collateral formula. Do NOT treat as $0.",
};

export const ISSUER_COVENANT_CAPS = {
  WULF: {
    preCommencementCapM: 150.0,
    committedUtilityCollatM: 395.3,
    accordionM: 150.0,
    note: "Oct 23, 2026 8-K & Q3 10-Q Note 3: pre-commencement cap lifted from $75M to $150M ($75.8M pre-commit headroom; +$150M accordion). Note 3 also discloses up to $395.3M further KY Power Muskie collateral ($270.2M rem. LOA through Q3 2028, which may be met via parent guaranty, + $125.1M amended SA contingent on Kentucky regulator approval), reducing earmark-adjusted free headroom to $0M.",
  },
  CIFR: {
    preCommencementCapM: 50.0,
    accordionM: 50.0,
    note: "Mar 23, 2026 8-K: total availability capped at $50M prior to Stabilization Date (equals L/C sublimit); $100M–$200M min liquidity; $3.0B mkt-cap borrowing gate (+$50M accordion).",
  },
  HUT: {
    preCommencementCapM: null,
    minLiquidityTestM: 428.0,
    accordionM: null,
    note: "Sep 24, 2026 8-K & Q3 10-Q: no hard pre-commencement L/C cap disclosed; 40% of gross commitments ($428M) min liquidity covenant begins Mar 31, 2027 (25% post-stab; exact liquidity definition in Ex. 10.1; $3.9M post-Q3 L/C issued).",
  },
  CORZ: {
    preCommencementCapM: null,
    standaloneLcFacilityM: 500.0,
    earmarkedUtilityLcM: 300.0,
    cashRevolverCommitM: 100.0,
    accordionM: null,
    note: "Aug 25, 2026 8-K & Q3 10-Q: separate $500M utility L/C facility (Q3 10-Q / comps note ~$300M earmarked to release existing utility cash escrows, leaving ~$200M net incremental capacity under Pre-Commencement Cap & Earmark basis) + $100M cash revolver ($3.0B mkt-cap gate applies to cash revolver borrowings; $150M min liquidity). 8-K cites 'quarterly fronting fee equal to 0.125%' (modeled at 12.5 bps/yr market convention pending Ex. 10.1).",
  },
  APLD: {
    preCommencementCapM: null,
    accordionM: 120.0,
    note: "Jun 26, 2026 8-K: $430M 100% L/C-eligible revolver (+$120M uncommitted accordion; separate $2.0B Series G Preferred equity facility also disclosed).",
  },
  IRM: {
    preCommencementCapM: null,
    revolverCountedLcsM: 12.3,
    accordionM: null,
    note: "Q3 2026 10-Q: only $12.3M of $61.3M total L/Cs count against the $2,750M secured revolver; L/C sublimit undisclosed (upper bound = available commit); 175 bps reflects Term Loan A spread fallback.",
  },
  DLR: {
    preCommencementCapM: null,
    accordionM: null,
    note: "Q3 2026 10-Q: L/C sublimit undisclosed (upper bound = available revolver commit).",
  },
};

export const DEFAULT_TAKEOUT_TIERS = {
  hy_reit_usd: {
    id: "hy_reit_usd",
    label: "HY REIT Unsecured Notes (IRM 6.25% USD)",
    currency: "USD",
    isCrossCohortBenchmark: true,
    couponPct: 6.25,
    issuePrice: 100.0,
    medianYtmPct: 6.25,
    tenorYrs: 8.5,
    defaultAmortPct: 0.0,
    usesBridge: false,
    benchmarkNote: "IRM Jun 2026 $1.5B 6.250% USD senior notes due Jan 2035 @ par (no USD IG REIT fixed-rate note in 2026 tape; DLR 5.125% EUR note excluded)",
  },
  spv_tight_usd: {
    id: "spv_tight_usd",
    label: "HPC SPV 144A — Tight Tier (<=6.5% USD)",
    currency: "USD",
    isCrossCohortBenchmark: false,
    couponPct: 6.127,
    issuePrice: 100.0,
    medianYtmPct: 6.127,
    tenorYrs: 5.0,
    defaultAmortPct: 7.0,
    usesBridge: true,
    benchmarkNote: "Live per-deal median YTM of USD <=6.5% 2026 SPV project notes (HUT Beacon Point/River Bend, CIFR Black Pearl/Stingray; note: backstopped leases also appear in the >6.5% tier, e.g., WULF 7.75% & APLD Meta 8.50%)",
  },
  spv_wide_usd: {
    id: "spv_wide_usd",
    label: "HPC SPV 144A — Wide / Higher-Yield Tier (>6.5% USD)",
    currency: "USD",
    isCrossCohortBenchmark: false,
    couponPct: 8.125,
    issuePrice: 97.39,
    medianYtmPct: 8.784,
    tenorYrs: 5.0,
    defaultAmortPct: 7.0,
    usesBridge: true,
    benchmarkNote: "Live per-deal median YTM of USD >6.5% 2026 SPV project notes (APLD ComputeCo 3/4 [Meta], CORZ Finance I, GLXY Helios II [CRWV])",
  },
  bank_term_loan: {
    id: "bank_term_loan",
    label: "Single-Site Bank Construction Loan (SOFR+475 · 2.5% Floor)",
    currency: "USD",
    isCrossCohortBenchmark: false,
    couponPct: 9.0,
    spreadBps: 475.0,
    sofrFloorPct: 2.5,
    issuePrice: 100.0,
    medianYtmPct: 9.0,
    tenorYrs: 3.0,
    defaultAmortPct: 0.0,
    usesBridge: false,
    benchmarkNote: "GLXY Helios I DB construction loan benchmark (USD max(2.5%, SOFR) + 475 bps; 0% assumed OID — floating-rate DDTL simplified as full-draw)",
  },
};

export const DEFAULT_SHELL_INPUTS = {
  ticker: "APLD",
  jurisdiction: "va_dominion",
  criticalItMw: 150,
  pue: 1.25,
  headroomBasis: "covenant_capped",
  creditProfile: "auto",
  macDowngrade: false,
  powerFactor: 0.95,
  powerRateMwh: 65,
  ohioDemandRateMwh: 30,
  ercotUpgradesM: 40,
  ercotCiacM: 10,
  ohioAffiliatedSites: 1,
  ohioExemptA3: false,
  ukDccfRatePct: 5.0,
  gbpUsdRate: 1.27,
  lcFrontingBps: 12.5,
  cashCollatRatioPct: 100.0,
  cashOpportunityRatePct: 8.5,
  depositYieldPct: 4.0,
  capexPerItMwM: 16.0,
  projectLtcPct: 75.0,
  sofrPct: 4.25,
  bridgePctOfDebt: 30.0,
  bridgeMonths: 6.0,
  bridgeSpreadBps: 350.0,
  bridgeUpfrontFeePct: 1.25,
  takeoutTier: "spv_wide_usd",
  customCouponPct: 8.5,
  customIssuePrice: 95.607,
  takeoutTenorYrs: 5.0,
  spvAnnualAmortPct: 7.0,
  escrowHoldPct: 0.0,
  escrowMonths: 12.0,
  escrowYieldPct: 4.0,
  leaseRentKwMo: 195.0,
  ebitdaMarginPct: 90.0,
};

export const SWEEP_CSV_FIELDS = [
  "ticker",
  "issuer",
  "cohort",
  "headroomBasis",
  "effectiveCreditProfile",
  "criticalItMw",
  "utilityContractMw",
  "revolverCommitM",
  "effectiveLcCapM",
  "revolverCountedLcsM",
  "separateCashCollatLcsM",
  "headlineLcHeadroomM",
  "covenantCappedLcHeadroomM",
  "incrementalLcHeadroomM",
  "totalCollateralRequiredM",
  "revolverLcAbsorbedM",
  "lcOverflowM",
  "totalUpfrontCashRequiredM",
  "postCampusLcHeadroomM",
  "maxItMwBeforeSqueeze",
  "allInLcFeeBps",
  "totalAnnualCollateralDragM",
  "marketCapGateM",
  "squeezeStatus",
  "squeezeLabel",
];

const TIER_ALIASES = {
  ig_reit: "hy_reit_usd",
  reit_corp_usd: "hy_reit_usd",
  hpc_ig_tenant: "spv_tight_usd",
  hpc_neocloud: "spv_wide_usd",
};

function clampNum(val, lo, hi, fallback) {
  if (val === null || val === undefined || val === "") return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

function roundTo(val, decimals) {
  const n = Number(val);
  const factor = Math.pow(10, decimals);
  const rounded = Math.floor(Math.abs(n) * factor + 1e-12 + 0.5) / factor;
  return n < 0 && rounded !== 0 ? -rounded : rounded;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

function roundHalfUpInt(val) {
  return Math.floor(Number(val) + 0.5 + 1e-12);
}

export function computeBondYtmPct(couponPct, issuePrice, tenorYrs, freq = 2) {
  const cpn = Number(couponPct);
  const px = Number(issuePrice);
  const t = Number(tenorYrs);
  if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(px) || px <= 0) return cpn;
  if (Math.abs(px - 100) < 1e-9) return cpn;
  const nPeriods = Math.max(1, roundHalfUpInt(t * freq));
  const c = ((cpn / 100) * 100) / freq;

  const pv = (yAnn) => {
    const r = yAnn / freq;
    if (Math.abs(r) < 1e-12) return c * nPeriods + 100;
    const disc = Math.pow(1 + r, -nPeriods);
    return (c * (1 - disc)) / r + 100 * disc;
  };

  let lo = -0.05;
  let hi = 1.5;
  for (let i = 0; i < 90; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (pv(mid) > px) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return roundTo(0.5 * (lo + hi) * 100, 4);
}

export function computeBondPriceForYtm(couponPct, ytmPct, tenorYrs, freq = 2) {
  const t = Number(tenorYrs);
  if (!Number.isFinite(t) || t <= 0) return 100.0;
  const nPeriods = Math.max(1, roundHalfUpInt(t * freq));
  const c = ((Number(couponPct) / 100) * 100) / freq;
  const r = Number(ytmPct) / 100 / freq;
  if (Math.abs(r) < 1e-12) return roundTo(c * nPeriods + 100, 3);
  const disc = Math.pow(1 + r, -nPeriods);
  return roundTo((c * (1 - disc)) / r + 100 * disc, 3);
}

function dealTenorYears(deal, defaultYrs = 5.0) {
  const iss = String(deal.issue_date || deal.date || "");
  const mat = String(deal.maturityDate || "");
  if (iss.length >= 10 && mat.length >= 10) {
    const y1 = Number(iss.slice(0, 4));
    const m1 = Number(iss.slice(5, 7));
    const d1 = Number(iss.slice(8, 10));
    const y2 = Number(mat.slice(0, 4));
    const m2 = Number(mat.slice(5, 7));
    const d2 = Number(mat.slice(8, 10));
    const yrs = (y2 - y1) + (m2 - m1) / 12 + (d2 - d1) / 365.25;
    if (Number.isFinite(yrs) && yrs >= 1.0 && yrs <= 40.0) {
      return roundTo(yrs, 2);
    }
  }
  return defaultYrs;
}

export function deriveCreditTapeBenchmarks(dealsDoc) {
  const deals = Array.isArray(dealsDoc && dealsDoc.deals) ? dealsDoc.deals : [];
  const tightDeals = [];
  const wideDeals = [];
  const reitUsdDeals = [];
  const mwIntensities = [];
  const excludedNonUsd = [];

  for (const d of deals) {
    const itype = d.instrument_type;
    const tk = String(d.ticker || "").toUpperCase();
    const cur = String(d.currency || "USD").toUpperCase();
    const cpn = d.coupon_rate_pct;
    const px = d.issue_price;
    const amt = d.amountUsdM;
    const itMw = d.it_mw;

    if (cur !== "USD") {
      if ((itype === "corporate_notes" || itype === "project_notes") && cpn !== null && cpn !== undefined) {
        excludedNonUsd.push(`${tk} ${cpn}% (${cur})`);
      }
      continue;
    }

    if (itype === "project_notes" && amt && itMw && Number(itMw) > 0) {
      mwIntensities.push({
        id: d.id,
        ticker: tk,
        amountUsdM: Number(amt),
        itMw: Number(itMw),
        debtPerItMwM: roundTo(Number(amt) / Number(itMw), 2),
        couponPct: cpn !== null && cpn !== undefined ? Number(cpn) : null,
        issuePrice: px !== null && px !== undefined ? Number(px) : null,
      });
    }

    if (cpn === null || cpn === undefined) continue;
    const cpnNum = Number(cpn);
    const pxNum = px !== null && px !== undefined ? Number(px) : 100.0;
    const tenorNum = dealTenorYears(d, itype === "corporate_notes" ? 8.5 : 5.0);
    const ytmNum = computeBondYtmPct(cpnNum, pxNum, tenorNum);
    const rec = { couponPct: cpnNum, issuePrice: pxNum, tenorYrs: tenorNum, ytmPct: ytmNum };

    if (itype === "corporate_notes" && (tk === "DLR" || tk === "EQIX" || tk === "IRM")) {
      reitUsdDeals.push(rec);
    } else if (itype === "project_notes") {
      if (cpnNum <= 6.5) {
        tightDeals.push(rec);
      } else {
        wideDeals.push(rec);
      }
    }
  }

  const mwVals = mwIntensities.map((x) => x.debtPerItMwM);
  const medianDebtPerItMwM = mwVals.length ? roundTo(median(mwVals), 2) : 12.07;
  const meanDebtPerItMwM = mwVals.length ? roundTo(mean(mwVals), 2) : 11.87;

  const tiers = {
    hy_reit_usd: { ...DEFAULT_TAKEOUT_TIERS.hy_reit_usd },
    spv_tight_usd: { ...DEFAULT_TAKEOUT_TIERS.spv_tight_usd },
    spv_wide_usd: { ...DEFAULT_TAKEOUT_TIERS.spv_wide_usd },
    bank_term_loan: { ...DEFAULT_TAKEOUT_TIERS.bank_term_loan },
  };

  const exclNote = excludedNonUsd.length ? `; excluded non-USD: ${excludedNonUsd.join(", ")}` : "";

  if (reitUsdDeals.length) {
    const medC = roundTo(median(reitUsdDeals.map((x) => x.couponPct)), 3);
    const medY = roundTo(median(reitUsdDeals.map((x) => x.ytmPct)), 3);
    const medT = roundTo(median(reitUsdDeals.map((x) => x.tenorYrs)), 1);
    const impliedPx = computeBondPriceForYtm(medC, medY, medT);
    tiers.hy_reit_usd.couponPct = medC;
    tiers.hy_reit_usd.medianYtmPct = medY;
    tiers.hy_reit_usd.tenorYrs = medT;
    tiers.hy_reit_usd.issuePrice = impliedPx;
    tiers.hy_reit_usd.benchmarkNote = `Live USD HY REIT note(s) in credit_deals.json (${reitUsdDeals.length} deal: ${medC.toFixed(3)}% coupon / ${medY.toFixed(2)}% YTM, ${medT}yr; no USD IG REIT fixed note in tape${exclNote})`;
  }

  if (tightDeals.length) {
    const medC = roundTo(median(tightDeals.map((x) => x.couponPct)), 3);
    const medY = roundTo(median(tightDeals.map((x) => x.ytmPct)), 3);
    const impliedPx = computeBondPriceForYtm(medC, medY, 5.0);
    tiers.spv_tight_usd.couponPct = medC;
    tiers.spv_tight_usd.medianYtmPct = medY;
    tiers.spv_tight_usd.issuePrice = impliedPx;
    tiers.spv_tight_usd.benchmarkNote = `Live per-deal median YTM of ${tightDeals.length} USD <=6.5% 2026 SPV notes (${medC.toFixed(3)}% med. coupon / ${medY.toFixed(2)}% med. YTM)`;
  }

  if (wideDeals.length) {
    const medC = roundTo(median(wideDeals.map((x) => x.couponPct)), 3);
    const medY = roundTo(median(wideDeals.map((x) => x.ytmPct)), 3);
    const impliedPx = computeBondPriceForYtm(medC, medY, 5.0);
    tiers.spv_wide_usd.couponPct = medC;
    tiers.spv_wide_usd.medianYtmPct = medY;
    tiers.spv_wide_usd.issuePrice = impliedPx;
    tiers.spv_wide_usd.benchmarkNote = `Live per-deal median YTM of ${wideDeals.length} USD >6.5% 2026 SPV notes (APLD ComputeCo 3/4 [Meta], CORZ Finance I, GLXY Helios II [CRWV]: ${medC.toFixed(3)}% med. coupon / ${medY.toFixed(2)}% med. YTM; implied px ${impliedPx.toFixed(2)})`;
  }

  return {
    tiers,
    disclosedProjectMwComps: mwIntensities,
    medianDebtPerItMwM,
    meanDebtPerItMwM,
    tightSpvCount: tightDeals.length,
    wideSpvCount: wideDeals.length,
    excludedNonUsdDeals: excludedNonUsd,
  };
}

export function normalizeShellInputs(raw = {}, issuers = []) {
  const r = raw || {};
  const d = DEFAULT_SHELL_INPUTS;
  const validTickers = new Set((issuers || []).map((i) => String(i.ticker || "").toUpperCase()));
  const rawTk = String(r.ticker || d.ticker).toUpperCase();
  const ticker = !validTickers.size || validTickers.has(rawTk) ? rawTk : d.ticker;

  const jurValid = JURISDICTION_MODELS.some((j) => j.id === r.jurisdiction);
  const jurisdiction = jurValid ? r.jurisdiction : d.jurisdiction;

  const hbRaw = String(r.headroomBasis || d.headroomBasis).toLowerCase();
  const headroomBasis = hbRaw === "headline" ? "headline" : "covenant_capped";

  const cpRaw = String(r.creditProfile || d.creditProfile).toLowerCase();
  const creditProfile = cpRaw === "ig" || cpRaw === "non_ig" ? cpRaw : "auto";

  const rawTier = String(r.takeoutTier || d.takeoutTier).toLowerCase();
  const mappedTier = TIER_ALIASES[rawTier] || rawTier;
  const takeoutTier = ["hy_reit_usd", "spv_tight_usd", "spv_wide_usd", "bank_term_loan", "custom"].includes(mappedTier)
    ? mappedTier
    : d.takeoutTier;

  const rawItMw = r.criticalItMw !== undefined && r.criticalItMw !== null ? r.criticalItMw : r.campusMw;
  const rawCapex = r.capexPerItMwM !== undefined && r.capexPerItMwM !== null ? r.capexPerItMwM : r.capexPerMwM;

  const criticalItMw = clampNum(rawItMw, 10, 1000, d.criticalItMw);
  const pue = clampNum(r.pue, 1.05, 1.65, d.pue);

  return {
    ticker,
    jurisdiction,
    criticalItMw,
    pue,
    utilityContractMw: roundTo(criticalItMw * pue, 2),
    headroomBasis,
    creditProfile,
    macDowngrade: r.macDowngrade === true || r.macDowngrade === "true" || r.macDowngrade === "1" || r.macDowngrade === 1,
    powerFactor: clampNum(r.powerFactor, 0.85, 1.0, d.powerFactor),
    powerRateMwh: clampNum(r.powerRateMwh, 15, 250, d.powerRateMwh),
    ohioDemandRateMwh: clampNum(r.ohioDemandRateMwh, 15, 120, d.ohioDemandRateMwh),
    ercotUpgradesM: clampNum(r.ercotUpgradesM, 0, 500, d.ercotUpgradesM),
    ercotCiacM: clampNum(r.ercotCiacM, 0, 250, d.ercotCiacM),
    ohioAffiliatedSites: Number(r.ohioAffiliatedSites) === 2 ? 2 : 1,
    ohioExemptA3: r.ohioExemptA3 === true || r.ohioExemptA3 === "true" || r.ohioExemptA3 === "1" || r.ohioExemptA3 === 1,
    ukDccfRatePct: clampNum(r.ukDccfRatePct, 2.5, 7.5, d.ukDccfRatePct),
    gbpUsdRate: clampNum(r.gbpUsdRate, 0.8, 2.0, d.gbpUsdRate),
    lcFrontingBps: clampNum(r.lcFrontingBps, 0, 100, d.lcFrontingBps),
    cashCollatRatioPct: clampNum(r.cashCollatRatioPct, 100, 115, d.cashCollatRatioPct),
    cashOpportunityRatePct: clampNum(r.cashOpportunityRatePct, 0, 20, d.cashOpportunityRatePct),
    depositYieldPct: clampNum(r.depositYieldPct, 0, 10, d.depositYieldPct),
    capexPerItMwM: clampNum(rawCapex, 3, 30, d.capexPerItMwM),
    projectLtcPct: clampNum(r.projectLtcPct, 0, 90, d.projectLtcPct),
    sofrPct: clampNum(r.sofrPct, 0.5, 12, d.sofrPct),
    bridgePctOfDebt: clampNum(r.bridgePctOfDebt, 0, 100, d.bridgePctOfDebt),
    bridgeMonths: clampNum(r.bridgeMonths, 0, 24, d.bridgeMonths),
    bridgeSpreadBps: clampNum(r.bridgeSpreadBps, 50, 900, d.bridgeSpreadBps),
    bridgeUpfrontFeePct: clampNum(r.bridgeUpfrontFeePct, 0, 5, d.bridgeUpfrontFeePct),
    takeoutTier,
    customCouponPct: clampNum(r.customCouponPct, 1, 20, d.customCouponPct),
    customIssuePrice: clampNum(r.customIssuePrice, 75, 105, d.customIssuePrice),
    takeoutTenorYrs: clampNum(r.takeoutTenorYrs, 1, 30, d.takeoutTenorYrs),
    spvAnnualAmortPct: clampNum(r.spvAnnualAmortPct, 0, 15, d.spvAnnualAmortPct),
    escrowHoldPct: clampNum(r.escrowHoldPct, 0, 100, d.escrowHoldPct),
    escrowMonths: clampNum(r.escrowMonths, 0, 36, d.escrowMonths),
    escrowYieldPct: clampNum(r.escrowYieldPct, 0, 10, d.escrowYieldPct),
    leaseRentKwMo: clampNum(r.leaseRentKwMo, 50, 350, d.leaseRentKwMo),
    ebitdaMarginPct: clampNum(r.ebitdaMarginPct, 40, 98, d.ebitdaMarginPct),
  };
}

function resolveIssuerBaseline(issuer, lcFrontingBps, headroomBasis = "covenant_capped") {
  const tk = String(issuer.ticker || "").toUpperCase();
  const capInfo = ISSUER_COVENANT_CAPS[tk] || {};
  const commitM = Number(issuer.revolverCommitM) || 0;
  const rawLcCap = issuer.revolverLcCapacityM;
  const lcSublimitUndisclosed = (rawLcCap === null || rawLcCap === undefined) && commitM > 0;
  const effectiveLcCapM = rawLcCap === null || rawLcCap === undefined ? commitM : Number(rawLcCap);
  const cashDrawnM = Number(issuer.q3CashDrawnM) || 0;
  const totalQ3LcsM = Number(issuer.q3LcsM) || 0;
  const revolverCountedLcsM =
    capInfo.revolverCountedLcsM !== undefined && capInfo.revolverCountedLcsM !== null
      ? Number(capInfo.revolverCountedLcsM)
      : totalQ3LcsM;
  const sepCashCollatM = Number(issuer.separateCashCollatLcsM) || 0;
  const standaloneLcFacM = capInfo.standaloneLcFacilityM ?? null;
  const hasStandaloneLcFacility = standaloneLcFacM !== null;

  let totalRevAvailM;
  let lcSublimitRemM;
  let headlineLcHeadroomM;
  if (hasStandaloneLcFacility) {
    totalRevAvailM = Math.max(0, (Number(capInfo.cashRevolverCommitM) || 0) - cashDrawnM);
    lcSublimitRemM = Math.max(0, Number(standaloneLcFacM) - revolverCountedLcsM);
    headlineLcHeadroomM = lcSublimitRemM;
  } else {
    totalRevAvailM = Math.max(0, commitM - cashDrawnM - revolverCountedLcsM);
    lcSublimitRemM = Math.max(0, effectiveLcCapM - revolverCountedLcsM);
    headlineLcHeadroomM = Math.min(totalRevAvailM, lcSublimitRemM);
  }

  const preCommencementCapM = capInfo.preCommencementCapM ?? null;
  const earmarkedUtilityLcM = capInfo.earmarkedUtilityLcM ?? null;
  const committedUtilityCollatM = capInfo.committedUtilityCollatM ?? null;
  const minLiquidityTestM = capInfo.minLiquidityTestM ?? null;
  const covenantCapNote = capInfo.note || "";
  let covenantCappedLcHeadroomM = headlineLcHeadroomM;
  if (preCommencementCapM !== null) {
    covenantCappedLcHeadroomM = Math.min(
      covenantCappedLcHeadroomM,
      Math.max(0, Number(preCommencementCapM) - cashDrawnM - revolverCountedLcsM)
    );
  }
  if (earmarkedUtilityLcM !== null) {
    covenantCappedLcHeadroomM = Math.max(0, covenantCappedLcHeadroomM - Number(earmarkedUtilityLcM));
  }
  if (committedUtilityCollatM !== null) {
    covenantCappedLcHeadroomM = Math.max(0, covenantCappedLcHeadroomM - Number(committedUtilityCollatM));
  }
  const activeHeadroomM =
    headroomBasis === "covenant_capped" ? covenantCappedLcHeadroomM : headlineLcHeadroomM;

  const revUtilPct =
    commitM > 0
      ? ((cashDrawnM + (hasStandaloneLcFacility ? 0 : revolverCountedLcsM)) / commitM) * 100
      : null;
  const lcUtilPct = effectiveLcCapM > 0 ? (revolverCountedLcsM / effectiveLcCapM) * 100 : null;

  const initSpread = issuer.revolverInitSpreadBps;
  const minSpread = issuer.revolverSpreadMinBps;
  let baseSpreadBps = 0;
  let spreadSourceNote = "No parent bank revolver disclosed";
  if (commitM > 0) {
    if (initSpread !== null && initSpread !== undefined) {
      baseSpreadBps = Number(initSpread);
      spreadSourceNote = `Market-convention L/C proxy (filing SOFR margin ${baseSpreadBps} bps)`;
    } else if (minSpread !== null && minSpread !== undefined) {
      baseSpreadBps = Number(minSpread);
      spreadSourceNote = `Market-convention L/C proxy (TLA / grid floor ${baseSpreadBps} bps)`;
    } else {
      baseSpreadBps = 175;
      spreadSourceNote = "HPC developer benchmark proxy (175 bps)";
    }
  }

  const allInLcFeeBps = commitM > 0 ? baseSpreadBps + lcFrontingBps : 0;

  return {
    ticker: issuer.ticker,
    issuer: issuer.issuer,
    cohort: issuer.cohort,
    periodEnd: issuer.periodEnd,
    grossTotalDebtM: Number(issuer.grossTotalDebtM) || 0,
    spvProjectBondsM: Number(issuer.spvProjectBondsM) || 0,
    singleSiteDcLoansM: Number(issuer.singleSiteDcLoansM) || 0,
    hasParentRevolver: commitM > 0,
    hasStandaloneLcFacility,
    revolverCommitM: commitM,
    revolverLcCapacityM: rawLcCap ?? null,
    effectiveLcCapM,
    lcSublimitUndisclosed,
    q3CashDrawnM: cashDrawnM,
    q3LcsM: totalQ3LcsM,
    revolverCountedLcsM,
    separateCashCollatLcsM: sepCashCollatM,
    revolverTotalAvailableM: roundTo(totalRevAvailM, 3),
    lcSublimitRemainingM: roundTo(lcSublimitRemM, 3),
    headlineLcHeadroomM: roundTo(headlineLcHeadroomM, 3),
    preCommencementCapM,
    earmarkedUtilityLcM,
    committedUtilityCollatM,
    minLiquidityTestM,
    accordionM: capInfo.accordionM ?? null,
    covenantCappedLcHeadroomM: roundTo(covenantCappedLcHeadroomM, 3),
    covenantCapNote,
    headroomBasis,
    incrementalLcHeadroomM: roundTo(activeHeadroomM, 3),
    revolverUtilizationPct: revUtilPct !== null ? roundTo(revUtilPct, 2) : null,
    lcUtilizationPct: lcUtilPct !== null ? roundTo(lcUtilPct, 2) : null,
    revolverBaseSpreadBps: baseSpreadBps,
    allInLcFeeBps,
    spreadSourceNote,
    marketCapGateM: issuer.marketCapGateM ?? null,
    revolverSecurity: issuer.revolverSecurity || "",
    revolverSpreadLabel: issuer.revolverSpreadLabel || "",
    revolverFeeNote: issuer.revolverFeeNote || "",
    keyCovenant: issuer.keyCovenant || "",
    sourceUrl: issuer.sourceUrl || "",
    revolverSourceUrl: issuer.revolverSourceUrl || "",
  };
}

function evalTariffAtUtilityMw(utilityMw, jurisdiction, effectiveCreditProfile, inp) {
  const isIg = effectiveCreditProfile === "ig";
  const effectiveOhioExempt = Boolean(inp.ohioExemptA3 && isIg);
  const effectiveRate = jurisdiction === "oh_aep" ? inp.ohioDemandRateMwh : inp.powerRateMwh;
  const collateralFormulaStatus = Object.prototype.hasOwnProperty.call(UNQUANTIFIED_COLLATERAL_JURISDICTIONS, jurisdiction)
    ? "unquantified_security"
    : "quantified";

  if (utilityMw <= 1000 && effectiveRate >= 20) {
    const res = computeJurisdictionStressTest({
      jurisdiction,
      mw: utilityMw,
      creditProfile: effectiveCreditProfile,
      powerFactor: inp.powerFactor,
      powerRateMwh: effectiveRate,
      ercotUpgradesM: inp.ercotUpgradesM,
      ercotCiacM: inp.ercotCiacM,
      ohioAffiliatedSites: inp.ohioAffiliatedSites,
      ohioExemptA3: effectiveOhioExempt,
      ukDccfRatePct: inp.ukDccfRatePct,
      gbpUsdRate: inp.gbpUsdRate,
    });
    const mandatoryCashM =
      jurisdiction === "tx_ercot" && !res.belowThreshold ? inp.ercotCiacM : 0;
    return {
      ...res,
      collateralFormulaStatus,
      collateralUnquantified: collateralFormulaStatus === "unquantified_security" && !res.belowThreshold,
      collateralStatusNote: UNQUANTIFIED_COLLATERAL_JURISDICTIONS[jurisdiction] || "",
      collateralM: res.collateralUsd / 1e6,
      downgradeShockM: res.downgradeShockUsd / 1e6,
      mandatoryCashM,
      nominalMinCommitmentM: res.nominalMinCommitmentUsd / 1e6,
      exitExposureM: res.exitExposureUsd / 1e6,
    };
  }

  // Exact analytical evaluation (supports >1000 MW utility loads and <$20/MWh demand proxies)
  const meta = JURISDICTION_MODELS.find((j) => j.id === jurisdiction) || JURISDICTION_MODELS[0];
  const belowThreshold = utilityMw < meta.thresholdMw;
  const mva = utilityMw / inp.powerFactor;
  const hoursPerYear = 8760;
  let collateralM = 0;
  let downgradeShockM = 0;
  let mandatoryCashM = 0;
  let nominalMinCommitmentM = 0;
  let exitExposureM = 0;
  let termYears = 0;
  let minFloorPct = 0;
  let stackingPenaltyMw = 0;

  if (meta.id === "va_dominion") {
    const nonIg = belowThreshold ? 0 : mva * 1.5;
    const ig = belowThreshold ? 0 : mva * 0.45;
    collateralM = isIg ? ig : nonIg;
    downgradeShockM = !belowThreshold && isIg ? nonIg - ig : 0;
    termYears = belowThreshold ? 0 : 14;
    minFloorPct = belowThreshold ? 0 : 0.725;
    nominalMinCommitmentM = (utilityMw * minFloorPct * hoursPerYear * inp.powerRateMwh * termYears) / 1e6;
    exitExposureM = nominalMinCommitmentM;
  } else if (meta.id === "tx_ercot") {
    const slliaSecM = belowThreshold ? 0 : Math.max(utilityMw * 0.05, inp.ercotUpgradesM);
    mandatoryCashM = belowThreshold ? 0 : inp.ercotCiacM;
    collateralM = slliaSecM + mandatoryCashM;
    termYears = belowThreshold ? 0 : 2;
    exitExposureM = belowThreshold ? 0 : slliaSecM * 0.2 + mandatoryCashM;
  } else if (meta.id === "oh_aep") {
    const aepFloor = (c) => (c < 25 ? 0 : c <= 75 ? 15 + 0.85 * (c - 25) : Math.min(57.5 + (c - 75), 0.85 * c));
    const floorMw = aepFloor(utilityMw);
    minFloorPct = utilityMw > 0 ? floorMw / utilityMw : 0;
    termYears = belowThreshold ? 0 : 8;
    nominalMinCommitmentM = (floorMw * hoursPerYear * inp.ohioDemandRateMwh * termYears) / 1e6;
    exitExposureM = belowThreshold ? 0 : (utilityMw * hoursPerYear * inp.ohioDemandRateMwh * termYears) / 1e6;
    const fullCollatM = belowThreshold ? 0 : nominalMinCommitmentM * 0.5;
    collateralM = effectiveOhioExempt ? 0 : fullCollatM;
    downgradeShockM = !belowThreshold && effectiveOhioExempt ? fullCollatM : 0;
    if (!belowThreshold && inp.ohioAffiliatedSites === 2 && utilityMw >= 50) {
      stackingPenaltyMw = Math.max(0, floorMw - 2 * aepFloor(utilityMw / 2));
    }
  } else if (meta.id === "or_pge") {
    termYears = belowThreshold ? 0 : 10;
    const effRate = belowThreshold ? inp.powerRateMwh : inp.powerRateMwh * 1.29;
    const extraSurcharge = utilityMw >= 100 ? utilityMw * hoursPerYear * 10 : 0;
    minFloorPct = belowThreshold ? 0 : 0.8;
    nominalMinCommitmentM =
      ((utilityMw * minFloorPct * hoursPerYear * effRate + extraSurcharge * minFloorPct) * termYears) / 1e6;
    exitExposureM = nominalMinCommitmentM;
  } else if (meta.id === "wi_we_energies") {
    termYears = belowThreshold ? 0 : 15;
    minFloorPct = belowThreshold ? 0 : 1.0;
    nominalMinCommitmentM = (utilityMw * minFloorPct * hoursPerYear * inp.powerRateMwh * termYears) / 1e6;
    exitExposureM = nominalMinCommitmentM;
  } else if (meta.id === "uk_ofgem") {
    collateralM = belowThreshold ? 0 : utilityMw * 9.5 * (inp.ukDccfRatePct / 100) * inp.gbpUsdRate;
    termYears = 1;
    exitExposureM = collateralM;
  }

  return {
    meta,
    belowThreshold,
    collateralFormulaStatus,
    collateralUnquantified: collateralFormulaStatus === "unquantified_security" && !belowThreshold,
    collateralStatusNote: UNQUANTIFIED_COLLATERAL_JURISDICTIONS[meta.id] || "",
    mva,
    collateralM,
    downgradeShockM,
    mandatoryCashM,
    nominalMinCommitmentM,
    exitExposureM,
    termYears,
    minFloorPct,
    stackingPenaltyMw,
  };
}

export function solveMaxItMwBeforeSqueeze(incrementalLcHeadroomM, jurisdiction, effectiveCreditProfile, inp) {
  if (Object.prototype.hasOwnProperty.call(UNQUANTIFIED_COLLATERAL_JURISDICTIONS, jurisdiction)) {
    return null;
  }
  const pue = inp.pue;
  const lcNeedForItMw = (itMwTest) => {
    const t = evalTariffAtUtilityMw(itMwTest * pue, jurisdiction, effectiveCreditProfile, inp);
    const macM = inp.macDowngrade ? t.downgradeShockM : 0;
    return Math.max(0, t.collateralM + macM - t.mandatoryCashM);
  };

  const maxNeed = lcNeedForItMw(2000);
  if (maxNeed <= 1e-9) return null;
  if (maxNeed <= incrementalLcHeadroomM + 1e-9) return 2000.0;

  const meta = JURISDICTION_MODELS.find((j) => j.id === jurisdiction) || JURISDICTION_MODELS[0];
  const thresholdItMw = meta.thresholdMw / pue;
  if (lcNeedForItMw(thresholdItMw + 1e-6) > incrementalLcHeadroomM + 1e-9) {
    return 0.0;
  }

  let lo = thresholdItMw;
  let hi = 2000.0;
  for (let i = 0; i < 50; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (lcNeedForItMw(mid) <= incrementalLcHeadroomM + 1e-9) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return roundTo(lo, 1);
}

function computeProFormaForTier(
  tierId,
  tierCfg,
  inp,
  totalUpfrontCashM,
  annualRevolverLcFeeM,
  useCrossCohortZeroWall = false
) {
  const itMw = inp.criticalItMw;
  const totalCapexM = itMw * inp.capexPerItMwM;
  const projectDebtM = totalCapexM * (inp.projectLtcPct / 100);
  const baseEquityM = totalCapexM - projectDebtM;

  const collatUnquant =
    (totalUpfrontCashM === null || totalUpfrontCashM === undefined || annualRevolverLcFeeM === null || annualRevolverLcFeeM === undefined) &&
    !useCrossCohortZeroWall;
  const tierUpfrontCashM = useCrossCohortZeroWall ? 0.0 : totalUpfrontCashM;
  const tierLcFeeM = useCrossCohortZeroWall ? 0.0 : annualRevolverLcFeeM;

  let couponPct;
  let issuePrice;
  let tenorYrs;
  let escrowPct;
  let usesBridge;
  let amortPct;

  if (tierId === "bank_term_loan") {
    const sofrEff = Math.max(Number(tierCfg.sofrFloorPct ?? 2.5), inp.sofrPct);
    couponPct = sofrEff + (Number(tierCfg.spreadBps) || 475) / 100;
    issuePrice = Number(tierCfg.issuePrice ?? 100.0);
    tenorYrs = Number(tierCfg.tenorYrs ?? 3.0);
    escrowPct = 0.0;
    usesBridge = false;
    amortPct = 0.0;
  } else if (tierId === "custom") {
    couponPct = inp.customCouponPct;
    issuePrice = inp.customIssuePrice;
    tenorYrs = inp.takeoutTenorYrs;
    escrowPct = inp.escrowHoldPct;
    usesBridge = true;
    amortPct = inp.spvAnnualAmortPct;
  } else {
    couponPct = Number(tierCfg.couponPct);
    issuePrice = Number(tierCfg.issuePrice);
    tenorYrs = tierId === "hy_reit_usd" ? Number(tierCfg.tenorYrs ?? 8.5) : inp.takeoutTenorYrs;
    escrowPct = tierId === "spv_tight_usd" || tierId === "spv_wide_usd" ? inp.escrowHoldPct : 0.0;
    usesBridge = tierCfg.usesBridge !== undefined ? Boolean(tierCfg.usesBridge) : tierId !== "hy_reit_usd";
    amortPct = tierId === "hy_reit_usd" ? 0.0 : inp.spvAnnualAmortPct;
  }

  const takeoutYtmPct = computeBondYtmPct(couponPct, issuePrice, tenorYrs);
  const oidDiscountM = projectDebtM * Math.max(0, 1 - issuePrice / 100);

  let bridgePrincipalM = 0;
  let bridgeRatePct = 0;
  let bridgeInterestM = 0;
  let bridgeFeesM = 0;

  if (usesBridge && inp.bridgeMonths > 0 && inp.bridgePctOfDebt > 0) {
    bridgePrincipalM = projectDebtM * (inp.bridgePctOfDebt / 100);
    bridgeRatePct = inp.sofrPct + inp.bridgeSpreadBps / 100;
    bridgeInterestM = bridgePrincipalM * (bridgeRatePct / 100) * (inp.bridgeMonths / 12);
    bridgeFeesM = bridgePrincipalM * (inp.bridgeUpfrontFeePct / 100);
  }

  const totalBridgeDragM = bridgeInterestM + bridgeFeesM;
  const escrowNegCarryM =
    projectDebtM *
    (escrowPct / 100) *
    Math.max(0, (couponPct - inp.escrowYieldPct) / 100) *
    (inp.escrowMonths / 12);

  const annualizedUpfrontDragM = (totalBridgeDragM + escrowNegCarryM) / Math.max(1, tenorYrs);
  const allInDebtCostExLcPct =
    projectDebtM > 0 ? takeoutYtmPct + (annualizedUpfrontDragM / projectDebtM) * 100 : 0;
  const allInDebtCostPct = collatUnquant
    ? null
    : projectDebtM > 0
      ? takeoutYtmPct + ((annualizedUpfrontDragM + (Number(tierLcFeeM) || 0)) / projectDebtM) * 100
      : 0;

  const financingFrictionEquityM = oidDiscountM + totalBridgeDragM + escrowNegCarryM;
  const totalSponsorEquityExCollatM = baseEquityM + financingFrictionEquityM;
  const totalEquityInclCashM = collatUnquant
    ? null
    : totalSponsorEquityExCollatM + (Number(tierUpfrontCashM) || 0);

  const annualGrossRentM = (itMw * 1000 * inp.leaseRentKwMo * 12) / 1e6;
  const annualNoiM = annualGrossRentM * (inp.ebitdaMarginPct / 100);
  const annualInterestM = projectDebtM * (couponPct / 100);
  const annualPrincipalAmortM = projectDebtM * (amortPct / 100);
  const totalAnnualDebtServiceM = annualInterestM + annualPrincipalAmortM;

  const interestCoverageX = annualInterestM > 0 ? annualNoiM / annualInterestM : null;
  const cashDscrX = totalAnnualDebtServiceM > 0 ? annualNoiM / totalAnnualDebtServiceM : null;

  const unleveredYieldPct = totalCapexM > 0 ? (annualNoiM / totalCapexM) * 100 : 0;
  const leveredCfPreCollatM = annualNoiM - totalAnnualDebtServiceM;
  const leveredCfPostCollatM = collatUnquant ? null : leveredCfPreCollatM - (Number(tierLcFeeM) || 0);

  const leveredYieldPreCollatPct =
    totalSponsorEquityExCollatM > 0 ? (leveredCfPreCollatM / totalSponsorEquityExCollatM) * 100 : 0;

  let equityYieldStatus;
  let leveredYieldPostCollatPct;
  let equityYieldDragBps;
  if (leveredCfPreCollatM <= 0) {
    equityYieldStatus = "negative_cf";
    leveredYieldPostCollatPct = null;
    equityYieldDragBps = null;
  } else if (collatUnquant) {
    equityYieldStatus = "unquantified_collateral";
    leveredYieldPostCollatPct = null;
    equityYieldDragBps = null;
  } else {
    equityYieldStatus = "positive_cf";
    const rawPost = totalEquityInclCashM > 0 ? (leveredCfPostCollatM / totalEquityInclCashM) * 100 : 0;
    leveredYieldPostCollatPct = roundTo(rawPost, 2);
    equityYieldDragBps = roundTo((leveredYieldPreCollatPct - rawPost) * 100, 1);
  }

  return {
    tierId,
    label: tierCfg.label || "Custom Takeout (USD)",
    benchmarkNote: tierCfg.benchmarkNote || "User-specified custom USD coupon and OID",
    isCrossCohortBenchmark: Boolean(useCrossCohortZeroWall),
    usesBridge,
    totalCapexM: roundTo(totalCapexM, 2),
    projectDebtM: roundTo(projectDebtM, 2),
    debtPerItMwM: itMw > 0 ? roundTo(projectDebtM / itMw, 2) : 0.0,
    baseEquityM: roundTo(baseEquityM, 2),
    financingFrictionEquityM: roundTo(financingFrictionEquityM, 2),
    totalSponsorEquityExCollatM: roundTo(totalSponsorEquityExCollatM, 2),
    totalEquityInclCashCollatM: totalEquityInclCashM !== null ? roundTo(totalEquityInclCashM, 2) : null,
    couponPct: roundTo(couponPct, 3),
    issuePrice: roundTo(issuePrice, 3),
    tenorYrs: roundTo(tenorYrs, 1),
    annualAmortPct: roundTo(amortPct, 2),
    takeoutYtmPct: roundTo(takeoutYtmPct, 3),
    oidDiscountM: roundTo(oidDiscountM, 2),
    bridgePrincipalM: roundTo(bridgePrincipalM, 2),
    bridgeRatePct: roundTo(bridgeRatePct, 3),
    bridgeInterestM: roundTo(bridgeInterestM, 2),
    bridgeFeesM: roundTo(bridgeFeesM, 2),
    totalBridgeDragM: roundTo(totalBridgeDragM, 2),
    escrowHoldPct: roundTo(escrowPct, 2),
    escrowNegCarryM: roundTo(escrowNegCarryM, 2),
    allInDebtCostExLcPct: roundTo(allInDebtCostExLcPct, 3),
    allInDebtCostPct: allInDebtCostPct !== null ? roundTo(allInDebtCostPct, 3) : null,
    annualGrossRentM: roundTo(annualGrossRentM, 2),
    annualNoiM: roundTo(annualNoiM, 2),
    annualInterestM: roundTo(annualInterestM, 2),
    annualPrincipalAmortM: roundTo(annualPrincipalAmortM, 2),
    totalAnnualDebtServiceM: roundTo(totalAnnualDebtServiceM, 2),
    interestCoverageX: interestCoverageX !== null ? roundTo(interestCoverageX, 2) : null,
    cashDscrX: cashDscrX !== null ? roundTo(cashDscrX, 2) : null,
    unleveredYieldPct: roundTo(unleveredYieldPct, 2),
    leveredCfPreCollatM: roundTo(leveredCfPreCollatM, 2),
    leveredCfPostCollatM: leveredCfPostCollatM !== null ? roundTo(leveredCfPostCollatM, 2) : null,
    leveredYieldPreCollatPct: roundTo(leveredYieldPreCollatPct, 2),
    leveredYieldPostCollatPct,
    equityYieldStatus,
    equityYieldDragBps,
  };
}

export function computePoweredShellModel(compsDoc, dealsDoc = null, rawInputs = {}) {
  const issuers = Array.isArray(compsDoc && compsDoc.issuers) ? compsDoc.issuers : [];
  const bridges = Array.isArray(compsDoc && compsDoc.bridges2026) ? compsDoc.bridges2026 : [];
  const inp = normalizeShellInputs(rawInputs, issuers);

  let issuerObj = issuers.find((i) => String(i.ticker || "").toUpperCase() === inp.ticker);
  if (!issuerObj && issuers.length) {
    issuerObj = issuers[0];
    inp.ticker = String(issuerObj.ticker || "").toUpperCase();
  }
  if (!issuerObj) {
    throw new Error("No issuers available in dc_loans_comps.json");
  }

  const benchmarks = deriveCreditTapeBenchmarks(dealsDoc);
  const baseline = resolveIssuerBaseline(issuerObj, inp.lcFrontingBps, inp.headroomBasis);

  const effectiveCreditProfile =
    inp.creditProfile === "auto"
      ? String(issuerObj.cohort || "").toUpperCase() === "IG REIT"
        ? "ig"
        : "non_ig"
      : inp.creditProfile;

  const tariff = evalTariffAtUtilityMw(inp.utilityContractMw, inp.jurisdiction, effectiveCreditProfile, inp);

  const macApplicable = Boolean(
    (inp.jurisdiction === "va_dominion" && effectiveCreditProfile === "ig" && !tariff.belowThreshold) ||
      (inp.jurisdiction === "oh_aep" && effectiveCreditProfile === "ig" && inp.ohioExemptA3 && !tariff.belowThreshold)
  );
  if (!macApplicable) {
    inp.macDowngrade = false;
  }

  const unquant = Boolean(tariff.collateralUnquantified);
  const headroomM = baseline.incrementalLcHeadroomM;
  let totalUpfrontCashForPf = null;
  let annualRevLcFeeForPf = null;
  let waterfall;

  if (unquant) {
    waterfall = {
      effectiveCreditProfile,
      macApplicable: false,
      baseCollateralM: null,
      macShockM: null,
      totalCollateralRequiredM: null,
      mandatoryCashCollateralM: null,
      lcEligibleCollateralM: null,
      revolverLcAbsorbedM: null,
      lcOverflowM: null,
      overflowCashDepositM: null,
      totalUpfrontCashRequiredM: null,
      postCampusLcUsedM: null,
      postCampusLcHeadroomM: null,
      postCampusLcUtilPct: null,
      postCampusRevolverUtilPct: null,
      bindingUtilPct: null,
      annualRevolverLcFeeM: null,
      annualNetDepositCarryM: null,
      totalAnnualCollateralDragM: null,
      maxItMwBeforeSqueeze: null,
      maxUtilityMwBeforeSqueeze: null,
      squeezeStatus: "unquantified_collateral",
      squeezeLabel: "Security Required — Formula Not Quantified",
      nominalMinCommitmentM: roundTo(tariff.nominalMinCommitmentM, 1),
      exitExposureM: roundTo(tariff.exitExposureM, 1),
      termYears: tariff.termYears,
      minFloorPct: roundTo(tariff.minFloorPct * 100, 1),
    };
  } else {
    const baseCollatM = tariff.collateralM;
    const macShockM = inp.macDowngrade ? tariff.downgradeShockM : 0;
    const totalCollatReqM = baseCollatM + macShockM;
    const mandatoryCashCiacM = tariff.mandatoryCashM;
    const lcEligibleCollatM = Math.max(0, totalCollatReqM - mandatoryCashCiacM);

    const revolverLcAbsorbedM = Math.min(lcEligibleCollatM, headroomM);
    const lcOverflowM = Math.max(0, lcEligibleCollatM - revolverLcAbsorbedM);
    const overflowCashDepositM = lcOverflowM * (inp.cashCollatRatioPct / 100);
    const totalUpfrontCashM = mandatoryCashCiacM + overflowCashDepositM;
    const postCampusLcHeadroomM = Math.max(0, headroomM - revolverLcAbsorbedM);

    const earmarkedUsedM =
      inp.headroomBasis === "covenant_capped" ? Number(baseline.earmarkedUtilityLcM) || 0 : 0;
    const committedClaimM =
      inp.headroomBasis === "covenant_capped" ? Number(baseline.committedUtilityCollatM) || 0 : 0;

    const postCampusLcUsedM = baseline.revolverCountedLcsM + earmarkedUsedM + revolverLcAbsorbedM;
    const postCampusLcUtilPct =
      baseline.effectiveLcCapM > 0
        ? Math.min(100, (postCampusLcUsedM / baseline.effectiveLcCapM) * 100)
        : lcEligibleCollatM > 0
          ? 100
          : 0;

    let postCampusRevUsedM;
    let postCampusRevUtilPct;
    if (baseline.hasStandaloneLcFacility) {
      postCampusRevUtilPct =
        baseline.revolverCommitM > baseline.effectiveLcCapM
          ? (baseline.q3CashDrawnM / Math.max(1, baseline.revolverCommitM - baseline.effectiveLcCapM)) * 100
          : 0;
      postCampusRevUsedM = postCampusLcUsedM;
    } else {
      postCampusRevUsedM = baseline.q3CashDrawnM + postCampusLcUsedM + committedClaimM;
      postCampusRevUtilPct =
        baseline.revolverCommitM > 0
          ? Math.min(100, (postCampusRevUsedM / baseline.revolverCommitM) * 100)
          : lcEligibleCollatM > 0
            ? 100
            : 0;
    }

    const preCap = baseline.preCommencementCapM;
    const postCampusCappedUtilPct =
      inp.headroomBasis === "covenant_capped" && preCap !== null && Number(preCap) > 0
        ? Math.min(100, (postCampusRevUsedM / Number(preCap)) * 100)
        : 0;
    let bindingUtilPct = Math.max(postCampusLcUtilPct, postCampusRevUtilPct, postCampusCappedUtilPct);
    if (postCampusLcHeadroomM <= 1e-9 && (lcEligibleCollatM > 1e-9 || headroomM <= 1e-9)) {
      bindingUtilPct = 100.0;
    }

    const annualRevLcFeeM = revolverLcAbsorbedM * (baseline.allInLcFeeBps / 10000);
    const netDepositSpreadPct = Math.max(0, inp.cashOpportunityRatePct - inp.depositYieldPct);
    const annualNetDepositCarryM = overflowCashDepositM * (netDepositSpreadPct / 100);
    const totalAnnualCollatDragM = annualRevLcFeeM + annualNetDepositCarryM;

    let squeezeStatus;
    let squeezeLabel;
    if (lcEligibleCollatM <= 1e-9 && mandatoryCashCiacM <= 1e-9) {
      squeezeStatus = "no_collateral";
      squeezeLabel = "Below Tariff Threshold ($0 Collateral)";
    } else if (!baseline.hasParentRevolver && lcEligibleCollatM > 1e-9) {
      squeezeStatus = "no_revolver";
      squeezeLabel = "No Parent Revolver — Cash / SPV Funding";
    } else if (lcOverflowM > 1e-9) {
      squeezeStatus = "exhausted";
      squeezeLabel = "L/C Exhausted — Cash / Bridge Required";
    } else if (bindingUtilPct >= 85.0) {
      squeezeStatus = "tight";
      squeezeLabel = "Tight Headroom (>=85% Facility Used)";
    } else {
      squeezeStatus = "sufficient";
      squeezeLabel = "Revolver L/C Headroom Sufficient";
    }

    const maxItMwBeforeSqueeze = solveMaxItMwBeforeSqueeze(
      headroomM,
      inp.jurisdiction,
      effectiveCreditProfile,
      inp
    );
    totalUpfrontCashForPf = totalUpfrontCashM;
    annualRevLcFeeForPf = annualRevLcFeeM;

    waterfall = {
      effectiveCreditProfile,
      macApplicable,
      baseCollateralM: roundTo(baseCollatM, 2),
      macShockM: roundTo(macShockM, 2),
      totalCollateralRequiredM: roundTo(totalCollatReqM, 2),
      mandatoryCashCollateralM: roundTo(mandatoryCashCiacM, 2),
      lcEligibleCollateralM: roundTo(lcEligibleCollatM, 2),
      revolverLcAbsorbedM: roundTo(revolverLcAbsorbedM, 2),
      lcOverflowM: roundTo(lcOverflowM, 2),
      overflowCashDepositM: roundTo(overflowCashDepositM, 2),
      totalUpfrontCashRequiredM: roundTo(totalUpfrontCashM, 2),
      postCampusLcUsedM: roundTo(postCampusLcUsedM, 2),
      postCampusLcHeadroomM: roundTo(postCampusLcHeadroomM, 2),
      postCampusLcUtilPct: roundTo(postCampusLcUtilPct, 1),
      postCampusRevolverUtilPct: roundTo(postCampusRevUtilPct, 1),
      bindingUtilPct: roundTo(bindingUtilPct, 1),
      annualRevolverLcFeeM: roundTo(annualRevLcFeeM, 3),
      annualNetDepositCarryM: roundTo(annualNetDepositCarryM, 3),
      totalAnnualCollateralDragM: roundTo(totalAnnualCollatDragM, 3),
      maxItMwBeforeSqueeze,
      maxUtilityMwBeforeSqueeze:
        maxItMwBeforeSqueeze !== null ? roundTo(maxItMwBeforeSqueeze * inp.pue, 1) : null,
      squeezeStatus,
      squeezeLabel,
      nominalMinCommitmentM: roundTo(tariff.nominalMinCommitmentM, 1),
      exitExposureM: roundTo(tariff.exitExposureM, 1),
      termYears: tariff.termYears,
      minFloorPct: roundTo(tariff.minFloorPct * 100, 1),
    };
  }

  const tiers = benchmarks.tiers;
  const isHpcDev = String(issuerObj.cohort || "") === "HPC Developer";
  const activeTierCfg =
    inp.takeoutTier === "custom"
      ? { id: "custom", label: "Custom Takeout (USD)", benchmarkNote: "User-edited USD coupon & OID" }
      : tiers[inp.takeoutTier];

  const activeProForma = computeProFormaForTier(
    inp.takeoutTier,
    activeTierCfg,
    inp,
    totalUpfrontCashForPf,
    annualRevLcFeeForPf,
    inp.takeoutTier === "hy_reit_usd" && isHpcDev
  );

  const tierComparison = ["hy_reit_usd", "spv_tight_usd", "spv_wide_usd", "bank_term_loan"].map((tid) =>
    computeProFormaForTier(
      tid,
      tiers[tid],
      inp,
      totalUpfrontCashForPf,
      annualRevLcFeeForPf,
      tid === "hy_reit_usd" && isHpcDev
    )
  );

  const issuerBridges = bridges.filter(
    (b) => String(b.ticker || "").toUpperCase() === inp.ticker
  );

  return {
    asOf: compsDoc.asOf || null,
    inputs: inp,
    baseline,
    tariff: {
      jurisdictionId: tariff.meta.id,
      shortName: tariff.meta.shortName,
      fullName: tariff.meta.fullName,
      regulator: tariff.meta.regulator,
      docket: tariff.meta.docket,
      legalStatus: tariff.meta.legalStatus,
      collateralFormulaStatus: tariff.collateralFormulaStatus,
      collateralUnquantified: tariff.collateralUnquantified,
      collateralStatusNote: tariff.collateralStatusNote || "",
      thresholdMw: tariff.meta.thresholdMw,
      sourceName: tariff.meta.sourceName,
      sourceUrl: tariff.meta.sourceUrl,
      belowThreshold: tariff.belowThreshold,
      utilityContractMw: inp.utilityContractMw,
      mva: roundTo(tariff.mva, 2),
      stackingPenaltyMw: roundTo(tariff.stackingPenaltyMw, 2),
    },
    waterfall,
    proForma: activeProForma,
    tierComparison,
    issuerBridges,
    benchmarks,
  };
}

export function computeAllIssuersSqueezeTable(compsDoc, dealsDoc = null, rawInputs = {}) {
  const issuers = Array.isArray(compsDoc && compsDoc.issuers) ? compsDoc.issuers : [];
  return issuers.map((iss) => {
    const res = computePoweredShellModel(compsDoc, dealsDoc, {
      ...rawInputs,
      ticker: iss.ticker,
      creditProfile: "auto",
    });
    const b = res.baseline;
    const w = res.waterfall;
    const inp = res.inputs;
    return {
      ticker: b.ticker,
      issuer: b.issuer,
      cohort: b.cohort,
      headroomBasis: b.headroomBasis,
      effectiveCreditProfile: w.effectiveCreditProfile,
      criticalItMw: inp.criticalItMw,
      utilityContractMw: inp.utilityContractMw,
      revolverCommitM: b.revolverCommitM,
      effectiveLcCapM: b.effectiveLcCapM,
      lcSublimitUndisclosed: b.lcSublimitUndisclosed,
      q3LcsM: b.q3LcsM,
      revolverCountedLcsM: b.revolverCountedLcsM,
      separateCashCollatLcsM: b.separateCashCollatLcsM,
      headlineLcHeadroomM: b.headlineLcHeadroomM,
      covenantCappedLcHeadroomM: b.covenantCappedLcHeadroomM,
      preCommencementCapM: b.preCommencementCapM,
      incrementalLcHeadroomM: b.incrementalLcHeadroomM,
      totalCollateralRequiredM: w.totalCollateralRequiredM,
      revolverLcAbsorbedM: w.revolverLcAbsorbedM,
      lcOverflowM: w.lcOverflowM,
      totalUpfrontCashRequiredM: w.totalUpfrontCashRequiredM,
      postCampusLcHeadroomM: w.postCampusLcHeadroomM,
      maxItMwBeforeSqueeze: w.maxItMwBeforeSqueeze,
      allInLcFeeBps: b.allInLcFeeBps,
      totalAnnualCollateralDragM: w.totalAnnualCollateralDragM,
      marketCapGateM: b.marketCapGateM,
      squeezeStatus: w.squeezeStatus,
      squeezeLabel: w.squeezeLabel,
      sourceUrl: b.sourceUrl,
    };
  });
}
