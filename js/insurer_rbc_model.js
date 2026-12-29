/**
 * Compute & Power RegWatch — Model #3: Life Insurer Statutory RBC, NAIC Migration &
 * Extension-Wall Stress Model (v1.1 — Post Stage 4 Red-Team Hardening).
 *
 * Pure ES Module (zero external dependencies). Bit-for-bit numerical & text parity with
 * scripts/model_insurer_rbc.py (verified via scripts/model_audit_harness.py --model insurer_rbc).
 *
 * Primary Sources:
 *   - Corebridge (AGL, NAIC #60488): YE 2025 NAIC Annual Statement pp. 2-3 & Schedule D Part 1
 *   - MetLife (MLIC, NAIC #65978): YE 2025 pp. 2-3 & Schedule D Part 1 + Q3 2026 Part 3 migrations
 *   - Prudential (PICA, NAIC #68241): YE 2025 Vol. 1 pp. 2-3 & Vol. 2 Schedule D Part 1
 *   - NAIC Life RBC LR002 20-Designation C-1 Bond Base Factors & LR030 Tax Factors (0.1680 NAIC 1-5 & BSF; 0.2100 NAIC 6 base)
 */

export const MODEL_VERSION = "1.1";
const SIZE_FACTOR_TAX_FACTOR = 0.1680;
const STRICT_DEC_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

// ---------------------------------------------------------------------------
// Cross-Runtime Identical Parsing, Date & Rounding Helpers (matches Python)
// ---------------------------------------------------------------------------

export function roundHalfAway(value, digits = 2) {
  const factor = Math.pow(10, digits);
  const scaled = Math.abs(Number(value)) * factor;
  const rounded = Math.floor(scaled + 1e-12 + 0.5) / factor;
  if (rounded === 0) return 0;
  return Number(value) < 0 ? -rounded : rounded;
}

export function roundHalfUpInt(value) {
  return Math.floor(Number(value) + 0.5 + 1e-12);
}

export function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, Number(value)));
}

export function parseStrictNumber(val) {
  if (val === null || val === undefined || typeof val === "boolean") return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val === "string") {
    const s = val.trim();
    if (!s || !STRICT_DEC_RE.test(s)) return null;
    const f = Number(s);
    return Number.isFinite(f) ? f : null;
  }
  return null;
}

export function parseStrictBool(val, defaultVal) {
  if (val === null || val === undefined) return defaultVal;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0;
  if (typeof val === "string") {
    const s = val.trim().toLowerCase();
    if (s === "true" || s === "1" || s === "yes") return true;
    if (s === "false" || s === "0" || s === "no") return false;
  }
  return defaultVal;
}

export function daysFromCivil(year, month, day) {
  const y = year - (month <= 2 ? 1 : 0);
  const era = Math.floor((y >= 0 ? y : y - 399) / 400);
  const yoe = y - era * 400;
  const mAdj = month + (month <= 2 ? 9 : -3);
  const doy = Math.floor((153 * mAdj + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

export function parseDateToDays(dateStr) {
  if (!dateStr || typeof dateStr !== "string") return null;
  const s = dateStr.trim();
  const mIso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (mIso) {
    return daysFromCivil(Number(mIso[1]), Number(mIso[2]), Number(mIso[3]));
  }
  const mUs = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (mUs) {
    return daysFromCivil(Number(mUs[3]), Number(mUs[1]), Number(mUs[2]));
  }
  return null;
}

// ---------------------------------------------------------------------------
// Official NAIC Life RBC 20-Designation C-1 Bond Factor Schedule (LR002/LR030)
// ---------------------------------------------------------------------------

export const NAIC_FACTOR_SCHEDULE = [
  { subtier: "1.A", tier: 1, nrsro: "AAA",  preTaxPct: 0.158,  taxFactor: 0.1680 },
  { subtier: "1.B", tier: 1, nrsro: "AA+",  preTaxPct: 0.271,  taxFactor: 0.1680 },
  { subtier: "1.C", tier: 1, nrsro: "AA",   preTaxPct: 0.419,  taxFactor: 0.1680 },
  { subtier: "1.D", tier: 1, nrsro: "AA-",  preTaxPct: 0.523,  taxFactor: 0.1680 },
  { subtier: "1.E", tier: 1, nrsro: "A+",   preTaxPct: 0.657,  taxFactor: 0.1680 },
  { subtier: "1.F", tier: 1, nrsro: "A",    preTaxPct: 0.816,  taxFactor: 0.1680 },
  { subtier: "1.G", tier: 1, nrsro: "A-",   preTaxPct: 1.016,  taxFactor: 0.1680 },
  { subtier: "2.A", tier: 2, nrsro: "BBB+", preTaxPct: 1.261,  taxFactor: 0.1680 },
  { subtier: "2.B", tier: 2, nrsro: "BBB",  preTaxPct: 1.523,  taxFactor: 0.1680 },
  { subtier: "2.C", tier: 2, nrsro: "BBB-", preTaxPct: 2.168,  taxFactor: 0.1680 },
  { subtier: "3.A", tier: 3, nrsro: "BB+",  preTaxPct: 3.151,  taxFactor: 0.1680 },
  { subtier: "3.B", tier: 3, nrsro: "BB",   preTaxPct: 4.537,  taxFactor: 0.1680 },
  { subtier: "3.C", tier: 3, nrsro: "BB-",  preTaxPct: 6.017,  taxFactor: 0.1680 },
  { subtier: "4.A", tier: 4, nrsro: "B+",   preTaxPct: 7.386,  taxFactor: 0.1680 },
  { subtier: "4.B", tier: 4, nrsro: "B",    preTaxPct: 9.535,  taxFactor: 0.1680 },
  { subtier: "4.C", tier: 4, nrsro: "B-",   preTaxPct: 12.428, taxFactor: 0.1680 },
  { subtier: "5.A", tier: 5, nrsro: "CCC+", preTaxPct: 16.942, taxFactor: 0.1680 },
  { subtier: "5.B", tier: 5, nrsro: "CCC",  preTaxPct: 23.798, taxFactor: 0.1680 },
  { subtier: "5.C", tier: 5, nrsro: "CCC-", preTaxPct: 30.000, taxFactor: 0.1680 },
  { subtier: "6",   tier: 6, nrsro: "CC/D", preTaxPct: 30.000, taxFactor: 0.2100 },
];

export const NAIC_INDEX_BY_SUBTIER = Object.fromEntries(
  NAIC_FACTOR_SCHEDULE.map((row, idx) => [row.subtier, idx])
);

export const INSURER_SCOPES = [
  "all_sample",
  "corebridge_agl",
  "metlife_mlic",
  "prudential_pica",
];

export const SHOCK_SCOPES = {
  all_positions: "All Specialized AI/DC Holdings",
  dc_abs_only: "Multi-Site Data-Center ABS Only",
  plr_only: "Private Letter Rated (PL) Holdings Only",
  single_site_and_neocloud: "Single-Site / JV & Neocloud GPU Debt",
  extension_wall_ex_beignet: "2045+ ARD Extension-Wall ABS Only",
  naic2_fallen_angel: "NAIC 2 (2.A–2.C) Fallen-Angel Cohort",
};

export const TAX_BASES = {
  after_tax: "NAIC LR030 After-Tax C-1 (83.2% NAIC 1–5; 79.0% NAIC 6 base)",
  pre_tax: "NAIC LR002 Gross Pre-Tax C-1 Base Factors",
};

export const POST_ARD_AMORT_MODES = {
  bullet_upper_bound: "Bullet to Legal Final (Upper Bound — No Post-ARD Sweep)",
  amort_30yr: "Equal-Principal Post-ARD Sweep (Up to 30 yrs, capped at Legal Final)",
  amort_20yr: "Equal-Principal Post-ARD Sweep (Up to 20 yrs, capped at Legal Final)",
  amort_15yr: "Equal-Principal Post-ARD Sweep (Up to 15 yrs, capped at Legal Final)",
  amort_10yr: "Equal-Principal Post-ARD Sweep (Up to 10 yrs, capped at Legal Final)",
};

export const POST_ARD_AMORT_YEARS = {
  bullet_upper_bound: null,
  amort_30yr: 30.0,
  amort_20yr: 20.0,
  amort_15yr: 15.0,
  amort_10yr: 10.0,
};

export const BUCKET_ORDER = [
  "dc_abs_lease_backed",
  "dc_single_site_or_jv",
  "hyperscaler_spv_project",
  "neocloud_gpu",
];

export const BUCKET_LABELS = {
  dc_abs_lease_backed: "Data-Center ABS",
  dc_single_site_or_jv: "Single-Site / Project Loan",
  hyperscaler_spv_project: "Hyperscaler Off-BS SPV (Beignet)",
  neocloud_gpu: "Neocloud GPU Debt",
};

export const DEFAULT_INSURER_RBC_INPUTS = {
  insurerScope: "all_sample",
  migrationNotches: 2,
  shockScope: "all_positions",
  plrExtraNotches: 0,
  applyObservedQ3Migrations: true,
  spreadWideningBps: 150.0,
  extensionSharePct: 100.0,
  postArdAmortMode: "bullet_upper_bound",
  illustrativeArdYears: 5.0,
  taxBasis: "after_tax",
  bsfMultiplier: 1.0,
  targetRbcPct: 400.0,
  reinsuranceCessionPct: 0.0,
};

export const SCENARIO_PRESETS = {
  two_notch_extension: {
    id: "two_notch_extension",
    title: "What if ratings slip 2 notches & 2045+ ABS extend?",
    subtitle: "All 3 insurers · +2 notches · +150 bps · 100% bullet extension upper bound · incl. Q3 migrations",
    inputs: {
      insurerScope: "all_sample",
      migrationNotches: 2,
      shockScope: "all_positions",
      plrExtraNotches: 0,
      applyObservedQ3Migrations: true,
      spreadWideningBps: 150.0,
      extensionSharePct: 100.0,
      postArdAmortMode: "bullet_upper_bound",
      illustrativeArdYears: 5.0,
      taxBasis: "after_tax",
      bsfMultiplier: 1.0,
      targetRbcPct: 400.0,
      reinsuranceCessionPct: 0.0,
    },
  },
  agl_fallen_angel: {
    id: "agl_fallen_angel",
    title: "What if Corebridge's NAIC 2 book falls to NAIC 3?",
    subtitle: "Corebridge AGL ($3.09B) · NAIC 2 fallen-angel +2 notches · +1 PLR haircut · +200 bps",
    inputs: {
      insurerScope: "corebridge_agl",
      migrationNotches: 2,
      shockScope: "naic2_fallen_angel",
      plrExtraNotches: 1,
      applyObservedQ3Migrations: false,
      spreadWideningBps: 200.0,
      extensionSharePct: 100.0,
      postArdAmortMode: "bullet_upper_bound",
      illustrativeArdYears: 5.0,
      taxBasis: "after_tax",
      bsfMultiplier: 1.0,
      targetRbcPct: 400.0,
      reinsuranceCessionPct: 0.0,
    },
  },
  plr_svo_challenge: {
    id: "plr_svo_challenge",
    title: "What if NAIC SVO haircuts Private Letter Ratings by 3 notches?",
    subtitle: "All 3 insurers · 16 PLR CUSIPs ($488.5M) down 3 notches · +125 bps · 50% extension",
    inputs: {
      insurerScope: "all_sample",
      migrationNotches: 0,
      shockScope: "all_positions",
      plrExtraNotches: 3,
      applyObservedQ3Migrations: true,
      spreadWideningBps: 125.0,
      extensionSharePct: 50.0,
      postArdAmortMode: "bullet_upper_bound",
      illustrativeArdYears: 5.0,
      taxBasis: "after_tax",
      bsfMultiplier: 1.0,
      targetRbcPct: 400.0,
      reinsuranceCessionPct: 0.0,
    },
  },
  severe_ai_bust: {
    id: "severe_ai_bust",
    title: "Severe AI Bust: 3-notch slide + 350 bps + full 2045–55 extension",
    subtitle: "Corebridge AGL · +3 notches (+1 extra PLR) · +350 bps spread shock · 100% bullet extension",
    inputs: {
      insurerScope: "corebridge_agl",
      migrationNotches: 3,
      shockScope: "all_positions",
      plrExtraNotches: 1,
      applyObservedQ3Migrations: true,
      spreadWideningBps: 350.0,
      extensionSharePct: 100.0,
      postArdAmortMode: "bullet_upper_bound",
      illustrativeArdYears: 5.0,
      taxBasis: "after_tax",
      bsfMultiplier: 1.0,
      targetRbcPct: 400.0,
      reinsuranceCessionPct: 0.0,
    },
  },
};

// ---------------------------------------------------------------------------
// Exact Semi-Annual Bond Pricing, Implied Yield & Modified Duration
// ---------------------------------------------------------------------------

export function bondPriceRatio(couponRate, ytm, years) {
  const nPeriods = Math.max(0.01, Number(years)) * 2.0;
  const r = Number(ytm) / 2.0;
  const cSemi = Number(couponRate) / 2.0;
  if (r <= 1e-9) {
    return 1.0 + cSemi * nPeriods;
  }
  const df = Math.pow(1.0 + r, -nPeriods);
  return cSemi * ((1.0 - df) / r) + df;
}

export function solveImpliedYtm(couponRate, targetPriceRatio, years) {
  let lo = 0.0005;
  let hi = 0.40;
  const pLo = bondPriceRatio(couponRate, lo, years);
  const pHi = bondPriceRatio(couponRate, hi, years);
  if (targetPriceRatio >= pLo) return lo;
  if (targetPriceRatio <= pHi) return hi;
  for (let i = 0; i < 60; i += 1) {
    const mid = 0.5 * (lo + hi);
    const pMid = bondPriceRatio(couponRate, mid, years);
    if (pMid > targetPriceRatio) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

export function modifiedDurationAtYtm(couponRate, ytm, years) {
  const h = 0.0001;
  const yUp = ytm + h;
  const yDn = Math.max(0.0001, ytm - h);
  const p0 = bondPriceRatio(couponRate, ytm, years);
  if (p0 <= 1e-9) return 0.0;
  const pUp = bondPriceRatio(couponRate, yUp, years);
  const pDn = bondPriceRatio(couponRate, yDn, years);
  return Math.max(0.0, (pDn - pUp) / ((yUp - yDn) * p0));
}

export function postArdPriceRatio(couponRate, ytm, tArd, tStressed, amortYears) {
  if (amortYears === null || amortYears === undefined || tStressed <= tArd + 1e-9) {
    return bondPriceRatio(couponRate, ytm, tStressed);
  }
  const tEnd = Math.min(Number(tStressed), Number(tArd) + Number(amortYears));
  if (tEnd <= tArd + 1e-9) {
    return bondPriceRatio(couponRate, ytm, tArd);
  }
  const r = Number(ytm) / 2.0;
  const cSemi = Number(couponRate) / 2.0;
  const nIo = Math.max(0.0, Number(tArd)) * 2.0;
  const pvIo = r <= 1e-9 ? cSemi * nIo : cSemi * ((1.0 - Math.pow(1.0 + r, -nIo)) / r);

  const nSteps = Math.max(1, roundHalfUpInt((tEnd - tArd) * 2.0));
  const dt = (tEnd - tArd) / nSteps;
  const prinSlice = 1.0 / nSteps;
  let pvAmort = 0.0;
  for (let k = 1; k <= nSteps; k += 1) {
    const tK = tArd + k * dt;
    const balStart = 1.0 - (k - 1) * prinSlice;
    const cf = balStart * (Number(couponRate) * dt) + prinSlice;
    const df = r <= 1e-9 ? 1.0 : Math.pow(1.0 + r, -2.0 * tK);
    pvAmort += cf * df;
  }
  return pvIo + pvAmort;
}

export function postArdModifiedDuration(couponRate, ytm, tArd, tStressed, amortYears) {
  const h = 0.0001;
  const yUp = ytm + h;
  const yDn = Math.max(0.0001, ytm - h);
  const p0 = postArdPriceRatio(couponRate, ytm, tArd, tStressed, amortYears);
  if (p0 <= 1e-9) return 0.0;
  const pUp = postArdPriceRatio(couponRate, yUp, tArd, tStressed, amortYears);
  const pDn = postArdPriceRatio(couponRate, yDn, tArd, tStressed, amortYears);
  return Math.max(0.0, (pDn - pUp) / ((yUp - yDn) * p0));
}

// ---------------------------------------------------------------------------
// Input Normalization & NAIC Helpers
// ---------------------------------------------------------------------------

export function normalizeSubtier(raw) {
  const s = String(raw || "").trim().toUpperCase();
  if (Object.prototype.hasOwnProperty.call(NAIC_INDEX_BY_SUBTIER, s)) return s;
  if (/^6\.?(?:\s*\*+|\s+(?:FE|PL|YE|IF|Z))?$/.test(s)) return "6";
  const tok = s.split(" ")[0].replace(/\*+$/, "");
  if (Object.prototype.hasOwnProperty.call(NAIC_INDEX_BY_SUBTIER, tok)) return tok;
  if (tok === "6" || tok === "6.") return "6";
  throw new Error(`Unrecognized NAIC designation subtier: ${JSON.stringify(raw)}`);
}

export function shiftNaicSubtier(subtier, notches) {
  const idx = NAIC_INDEX_BY_SUBTIER[normalizeSubtier(subtier)];
  const newIdx = Math.trunc(clamp(idx + Math.trunc(notches), 0, NAIC_FACTOR_SCHEDULE.length - 1));
  return NAIC_FACTOR_SCHEDULE[newIdx].subtier;
}

export function naicFactorInfo(subtier) {
  return NAIC_FACTOR_SCHEDULE[NAIC_INDEX_BY_SUBTIER[normalizeSubtier(subtier)]];
}

export function normalizeInsurerRbcInputs(raw = {}) {
  const src = raw && typeof raw === "object" ? raw : {};
  const d = DEFAULT_INSURER_RBC_INPUTS;

  let insurerScope = String(src.insurerScope || d.insurerScope).trim();
  if (!INSURER_SCOPES.includes(insurerScope)) insurerScope = d.insurerScope;

  let shockScope = String(src.shockScope || d.shockScope).trim();
  if (!Object.prototype.hasOwnProperty.call(SHOCK_SCOPES, shockScope)) shockScope = d.shockScope;

  let taxBasis = String(src.taxBasis || d.taxBasis).trim();
  if (!Object.prototype.hasOwnProperty.call(TAX_BASES, taxBasis)) taxBasis = d.taxBasis;

  let postArdAmortMode = String(src.postArdAmortMode || d.postArdAmortMode).trim();
  if (!Object.prototype.hasOwnProperty.call(POST_ARD_AMORT_MODES, postArdAmortMode)) {
    postArdAmortMode = d.postArdAmortMode;
  }

  const migNum = parseStrictNumber(src.migrationNotches);
  const migrationNotches = Math.trunc(clamp(migNum !== null ? roundHalfUpInt(migNum) : d.migrationNotches, 0, 6));

  const plrNum = parseStrictNumber(src.plrExtraNotches);
  const plrExtraNotches = Math.trunc(clamp(plrNum !== null ? roundHalfUpInt(plrNum) : d.plrExtraNotches, 0, 4));

  const spreadNum = parseStrictNumber(src.spreadWideningBps);
  const spreadWideningBps = roundHalfAway(clamp(spreadNum !== null ? spreadNum : d.spreadWideningBps, 0.0, 600.0), 1);

  const extNum = parseStrictNumber(src.extensionSharePct);
  const extensionSharePct = roundHalfAway(clamp(extNum !== null ? extNum : d.extensionSharePct, 0.0, 100.0), 1);

  const ardNum = parseStrictNumber(src.illustrativeArdYears);
  const illustrativeArdYears = roundHalfAway(clamp(ardNum !== null ? ardNum : d.illustrativeArdYears, 2.0, 10.0), 2);

  const bsfNum = parseStrictNumber(src.bsfMultiplier);
  const bsfMultiplier = roundHalfAway(clamp(bsfNum !== null ? bsfNum : d.bsfMultiplier, 0.82, 1.30), 3);

  const rbcNum = parseStrictNumber(src.targetRbcPct);
  const targetRbcPct = roundHalfAway(clamp(rbcNum !== null ? rbcNum : d.targetRbcPct, 200.0, 600.0), 1);

  const cessNum = parseStrictNumber(src.reinsuranceCessionPct);
  const reinsuranceCessionPct = roundHalfAway(clamp(cessNum !== null ? cessNum : d.reinsuranceCessionPct, 0.0, 50.0), 1);

  const applyObservedQ3Migrations = parseStrictBool(src.applyObservedQ3Migrations, d.applyObservedQ3Migrations);

  return {
    insurerScope,
    migrationNotches,
    shockScope,
    plrExtraNotches,
    applyObservedQ3Migrations,
    spreadWideningBps,
    extensionSharePct,
    postArdAmortMode,
    illustrativeArdYears,
    taxBasis,
    bsfMultiplier,
    targetRbcPct,
    reinsuranceCessionPct,
  };
}

function matchesShockScope(pos, shockScope, effectiveBaseTier) {
  if (shockScope === "all_positions") return true;
  if (shockScope === "dc_abs_only") return pos.bucket === "dc_abs_lease_backed";
  if (shockScope === "plr_only") return Boolean(pos.isPlr);
  if (shockScope === "single_site_and_neocloud") {
    return pos.bucket === "dc_single_site_or_jv" || pos.bucket === "neocloud_gpu";
  }
  if (shockScope === "extension_wall_ex_beignet") {
    return pos.bucket === "dc_abs_lease_backed" && Boolean(pos.isExtensionWall);
  }
  if (shockScope === "naic2_fallen_angel") return effectiveBaseTier === 2;
  return false;
}

function extractQ3MigrationMap(scheduleDDoc) {
  const out = {};
  for (const item of scheduleDDoc.migrationWatch || []) {
    if (item.eventType !== "NAIC Downgrade Migration") continue;
    const cusip = String(item.cusip || "").trim();
    const newSub = normalizeSubtier(item.newNaic);
    if (cusip && Object.prototype.hasOwnProperty.call(out, cusip)) continue;
    if (cusip && Object.prototype.hasOwnProperty.call(NAIC_INDEX_BY_SUBTIER, newSub)) {
      out[cusip] = {
        cusip,
        insurer: item.insurer,
        issuer: item.issuer,
        priorNaic: item.priorNaic,
        newSubtier: newSub,
        period: item.period,
        sourcePage: item.sourcePage,
        sourceUrl: item.sourceUrl,
      };
    }
  }
  return out;
}

function classifyStressStatus({
  tacDrainPctSurplus,
  mtmLossPctSurplus,
  naic3PlusAfterPct,
  stressedC1PctBacv,
  mtmLossPctFv,
  deltaC1M,
  totalMtmLossM,
  naic6WritedownM,
}) {
  if (Math.abs(deltaC1M) < 1e-6 && Math.abs(totalMtmLossM) < 1e-6 && Math.abs(naic6WritedownM) < 1e-6) {
    return ["baseline_filed", "Filed YE 2025 Baseline (No Shock)"];
  }
  const severe =
    (tacDrainPctSurplus !== null && tacDrainPctSurplus >= 3.0) ||
    (mtmLossPctSurplus !== null && mtmLossPctSurplus >= 5.0) ||
    naic3PlusAfterPct >= 50.0 ||
    (tacDrainPctSurplus === null && (stressedC1PctBacv >= 4.0 || mtmLossPctFv >= 25.0));
  if (severe) return ["severe_capital_stress", "Severe RBC / Extension Stress"];
  const elevated =
    (tacDrainPctSurplus !== null && tacDrainPctSurplus >= 1.0) ||
    (mtmLossPctSurplus !== null && mtmLossPctSurplus >= 2.0) ||
    deltaC1M >= 25.0 ||
    mtmLossPctFv >= 8.0;
  if (elevated) return ["elevated_rbc_extension_stress", "Elevated RBC / Duration Stress"];
  return ["moderate_migration_drift", "Moderate Migration / Spread Drift"];
}

function computeScopeCore(scheduleDDoc, inputs, scopeOverride = null) {
  const effScope = scopeOverride !== null ? scopeOverride : inputs.insurerScope;
  const asOfDate = String(scheduleDDoc.asOfDate || "2025-12-31");
  const asOfDays = parseDateToDays(asOfDate) ?? daysFromCivil(2025, 12, 31);

  const insurersById = {};
  for (const ins of scheduleDDoc.insurers || []) {
    insurersById[ins.id] = ins;
  }
  const q3Map = extractQ3MigrationMap(scheduleDDoc);

  const allPositions = scheduleDDoc.positions || [];
  const scopedPositions =
    effScope === "all_sample"
      ? allPositions
      : allPositions.filter((p) => p.insurerId === effScope);

  const bsf = inputs.bsfMultiplier;
  const taxBasis = inputs.taxBasis;
  const spreadDec = inputs.spreadWideningBps / 10000.0;
  const extShare = inputs.extensionSharePct / 100.0;
  const postArdAmortYrs = POST_ARD_AMORT_YEARS[inputs.postArdAmortMode];
  const ardYrs = inputs.illustrativeArdYears;
  const tacMult = inputs.targetRbcPct / 200.0;
  const retention = 1.0 - inputs.reinsuranceCessionPct / 100.0;

  const positionRows = [];
  let q3AppliedCount = 0;
  let anomalousCouponCount = 0;

  let totPar = 0.0;
  let totBacv = 0.0;
  let totFv = 0.0;
  let totBaseC1Pre = 0.0;
  let totBaseC1Post = 0.0;
  let totStressC1Pre = 0.0;
  let totStressC1Post = 0.0;
  let totNaic6Wd = 0.0;
  let totStressedCarriedBacv = 0.0;
  let totStressedFv = 0.0;
  let totBaseSpreadMtm = 0.0;
  let totExtPenaltyMtm = 0.0;
  let totMtmLoss = 0.0;
  let totBaseDurWeighted = 0.0;
  let totStressDurWeighted = 0.0;
  let totWallBacv = 0.0;
  let totPlrBacv = 0.0;

  let discBacv = 0.0;
  let discBaseC1Post = 0.0;
  let discStressC1Post = 0.0;
  let discBaseC1Pre = 0.0;
  let discStressC1Pre = 0.0;
  let discNaic6Wd = 0.0;
  let discMtmLoss = 0.0;

  let naic1Base = 0.0;
  let naic2Base = 0.0;
  let naic3pBase = 0.0;
  let naic1After = 0.0;
  let naic2After = 0.0;
  let naic3pAfter = 0.0;
  let naic6After = 0.0;
  let fallenAngelsBacv = 0.0;
  let fallenAngelsCount = 0;
  let downgradedCount = 0;
  let extendedCount = 0;

  const bucketAgg = {};
  for (const b of BUCKET_ORDER) {
    bucketAgg[b] = {
      bucket: b,
      label: BUCKET_LABELS[b],
      positionCount: 0,
      bacvM: 0.0,
      fairValueM: 0.0,
      baselineC1PreM: 0.0,
      baselineC1PostM: 0.0,
      stressedC1PreM: 0.0,
      stressedC1PostM: 0.0,
      naic6CarryWritedownM: 0.0,
      baseSpreadMtmLossM: 0.0,
      extensionPenaltyMtmM: 0.0,
      totalMtmLossM: 0.0,
    };
  }

  const tierBeforeAgg = { 1: 0.0, 2: 0.0, 3: 0.0, 4: 0.0, 5: 0.0, 6: 0.0 };
  const tierAfterAgg = { 1: 0.0, 2: 0.0, 3: 0.0, 4: 0.0, 5: 0.0, 6: 0.0 };

  for (const pos of scopedPositions) {
    const bacv = Number(pos.bacvM);
    const fv = Number(pos.fairValueM);
    const par = Number(pos.parM);
    const cpnPct = Number(pos.couponPct);
    const cpnRate = cpnPct / 100.0;
    const baseSub = normalizeSubtier(pos.naicSubtier);
    const baseInfo = naicFactorInfo(baseSub);

    const q3Entry =
      inputs.applyObservedQ3Migrations && pos.insurerId === "metlife_mlic"
        ? q3Map[pos.cusip] || null
        : null;
    const q3Sub = q3Entry ? q3Entry.newSubtier : baseSub;
    const q3Notches = NAIC_INDEX_BY_SUBTIER[q3Sub] - NAIC_INDEX_BY_SUBTIER[baseSub];
    if (q3Notches > 0) q3AppliedCount += 1;
    const q3Tier = naicFactorInfo(q3Sub).tier;

    const inScope = matchesShockScope(pos, inputs.shockScope, q3Tier);
    const scopeNotches = inScope ? inputs.migrationNotches : 0;
    const plrAdd = pos.isPlr ? inputs.plrExtraNotches : 0;
    const totalShockNotches = q3Notches + scopeNotches + plrAdd;
    const stressedSub = shiftNaicSubtier(baseSub, totalShockNotches);
    const stressedInfo = naicFactorInfo(stressedSub);
    const actualNotchesMoved = NAIC_INDEX_BY_SUBTIER[stressedSub] - NAIC_INDEX_BY_SUBTIER[baseSub];
    if (actualNotchesMoved > 0) downgradedCount += 1;

    let matDays = parseDateToDays(pos.maturityDate);
    if (matDays === null) {
      const matYr = Math.trunc(Number(pos.maturityYear || 2030));
      matDays = daysFromCivil(matYr, 12, 31);
    }
    const legalYrs = Math.max(0.25, (matDays - asOfDays) / 365.25);

    const isArdAbs = pos.bucket === "dc_abs_lease_backed" && Boolean(pos.isExtensionWall);
    const baseLifeYrs = isArdAbs ? Math.min(ardYrs, legalYrs) : legalYrs;
    const stressedLifeYrs = isArdAbs
      ? baseLifeYrs + extShare * Math.max(0.0, legalYrs - baseLifeYrs)
      : legalYrs;
    if (isArdAbs && stressedLifeYrs > baseLifeYrs + 1e-9) extendedCount += 1;

    const basePxRatio = par > 1e-9 ? fv / par : 1.0;
    const impliedYtm = solveImpliedYtm(cpnRate, basePxRatio, baseLifeYrs);
    const stressedYtm = impliedYtm + spreadDec;

    const isAnomalousCoupon =
      Boolean(pos.isPlr) &&
      ((baseInfo.tier >= 3 && impliedYtm < 0.045) || cpnPct < 3.0);
    if (isAnomalousCoupon) anomalousCouponCount += 1;

    const baseModDur = modifiedDurationAtYtm(cpnRate, impliedYtm, baseLifeYrs);
    let pxBaseLifeStressed = bondPriceRatio(cpnRate, stressedYtm, baseLifeYrs) * par;
    let pxExtLifeStressed = isArdAbs
      ? postArdPriceRatio(cpnRate, stressedYtm, baseLifeYrs, stressedLifeYrs, postArdAmortYrs) * par
      : bondPriceRatio(cpnRate, stressedYtm, stressedLifeYrs) * par;
    if (Math.abs(spreadDec) < 1e-12) {
      pxBaseLifeStressed = fv;
    }
    if (Math.abs(stressedLifeYrs - baseLifeYrs) < 1e-12) {
      pxExtLifeStressed = pxBaseLifeStressed;
    }

    const stressedFv = Math.min(fv, pxBaseLifeStressed, pxExtLifeStressed);
    const pxBaseClamped = Math.min(fv, pxBaseLifeStressed);

    const baseSpreadMtmLoss = Math.max(0.0, fv - pxBaseClamped);
    const extPenaltyMtmLoss = Math.max(0.0, pxBaseClamped - stressedFv);
    const totalPosMtmLoss = baseSpreadMtmLoss + extPenaltyMtmLoss;

    const extBinds = pxExtLifeStressed < pxBaseLifeStressed - 1e-9;
    let stressedModDur;
    if (extBinds && isArdAbs) {
      stressedModDur = postArdModifiedDuration(cpnRate, stressedYtm, baseLifeYrs, stressedLifeYrs, postArdAmortYrs);
    } else {
      const effectiveDurLife = extBinds ? stressedLifeYrs : baseLifeYrs;
      stressedModDur = modifiedDurationAtYtm(cpnRate, stressedYtm, effectiveDurLife);
    }

    const baseC1NoBsf = bacv * (baseInfo.preTaxPct / 100.0);
    const baseC1Pre = baseC1NoBsf * bsf;
    const baseC1Post =
      baseC1NoBsf * (1.0 - baseInfo.taxFactor) +
      baseC1NoBsf * (bsf - 1.0) * (1.0 - SIZE_FACTOR_TAX_FACTOR);

    let stressedCarriedBacv = bacv;
    let naic6Wd = 0.0;
    if (stressedInfo.tier === 6) {
      stressedCarriedBacv = Math.min(bacv, stressedFv);
      naic6Wd = Math.max(0.0, bacv - stressedCarriedBacv);
    }

    const stressC1NoBsf = stressedCarriedBacv * (stressedInfo.preTaxPct / 100.0);
    const stressC1Pre = stressC1NoBsf * bsf;
    const stressC1Post =
      stressC1NoBsf * (1.0 - stressedInfo.taxFactor) +
      stressC1NoBsf * (bsf - 1.0) * (1.0 - SIZE_FACTOR_TAX_FACTOR);

    const isFallenAngel = baseInfo.tier <= 2 && stressedInfo.tier >= 3;
    if (isFallenAngel) {
      fallenAngelsBacv += bacv;
      fallenAngelsCount += 1;
    }

    totPar += par;
    totBacv += bacv;
    totFv += fv;
    totBaseC1Pre += baseC1Pre;
    totBaseC1Post += baseC1Post;
    totStressC1Pre += stressC1Pre;
    totStressC1Post += stressC1Post;
    totNaic6Wd += naic6Wd;
    totStressedCarriedBacv += stressedCarriedBacv;
    totStressedFv += stressedFv;
    totBaseSpreadMtm += baseSpreadMtmLoss;
    totExtPenaltyMtm += extPenaltyMtmLoss;
    totMtmLoss += totalPosMtmLoss;
    totBaseDurWeighted += fv * baseModDur;
    totStressDurWeighted += fv * stressedModDur;
    if (isArdAbs) totWallBacv += bacv;
    if (pos.isPlr) totPlrBacv += bacv;

    const insMeta = insurersById[pos.insurerId] || {};
    if (insMeta.surplusM !== null && insMeta.surplusM !== undefined) {
      discBacv += bacv;
      discBaseC1Post += baseC1Post;
      discStressC1Post += stressC1Post;
      discBaseC1Pre += baseC1Pre;
      discStressC1Pre += stressC1Pre;
      discNaic6Wd += naic6Wd;
      discMtmLoss += totalPosMtmLoss;
    }

    tierBeforeAgg[baseInfo.tier] += bacv;
    tierAfterAgg[stressedInfo.tier] += bacv;
    if (baseInfo.tier === 1) naic1Base += bacv;
    else if (baseInfo.tier === 2) naic2Base += bacv;
    else naic3pBase += bacv;

    if (stressedInfo.tier === 1) naic1After += bacv;
    else if (stressedInfo.tier === 2) naic2After += bacv;
    else {
      naic3pAfter += bacv;
      if (stressedInfo.tier === 6) naic6After += bacv;
    }

    const bRec = bucketAgg[pos.bucket];
    bRec.positionCount += 1;
    bRec.bacvM += bacv;
    bRec.fairValueM += fv;
    bRec.baselineC1PreM += baseC1Pre;
    bRec.baselineC1PostM += baseC1Post;
    bRec.stressedC1PreM += stressC1Pre;
    bRec.stressedC1PostM += stressC1Post;
    bRec.naic6CarryWritedownM += naic6Wd;
    bRec.baseSpreadMtmLossM += baseSpreadMtmLoss;
    bRec.extensionPenaltyMtmM += extPenaltyMtmLoss;
    bRec.totalMtmLossM += totalPosMtmLoss;

    const baseC1Disp = taxBasis === "after_tax" ? baseC1Post : baseC1Pre;
    const stressC1Disp = taxBasis === "after_tax" ? stressC1Post : stressC1Pre;

    positionRows.push({
      id: pos.id,
      insurerId: pos.insurerId,
      insurer: pos.insurer,
      cusip: pos.cusip,
      description: pos.description,
      bucket: pos.bucket,
      bucketLabel: BUCKET_LABELS[pos.bucket],
      isPlr: Boolean(pos.isPlr),
      isArdExtensionWall: isArdAbs,
      isExtensionWallFiled: Boolean(pos.isExtensionWall),
      q3MigrationApplied: q3Notches > 0,
      isAnomalousCoupon,
      couponPct: roundHalfAway(cpnPct, 3),
      maturityDate: pos.maturityDate,
      maturityYear: Math.trunc(Number(pos.maturityYear)),
      legalYearsToMat: roundHalfAway(legalYrs, 2),
      baseLifeYrs: roundHalfAway(baseLifeYrs, 2),
      stressedLifeYrs: roundHalfAway(stressedLifeYrs, 2),
      baseModDur: roundHalfAway(baseModDur, 2),
      stressedModDur: roundHalfAway(stressedModDur, 2),
      parM: roundHalfAway(par, 4),
      bacvM: roundHalfAway(bacv, 4),
      fairValueM: roundHalfAway(fv, 4),
      stressedCarriedBacvM: roundHalfAway(stressedCarriedBacv, 4),
      stressedFairValueM: roundHalfAway(stressedFv, 4),
      baseSubtier: baseSub,
      baseDesignation: pos.naicDesignation,
      stressedSubtier: stressedSub,
      notchesMoved: actualNotchesMoved,
      isFallenAngel,
      baselineC1PreM: roundHalfAway(baseC1Pre, 4),
      baselineC1PostM: roundHalfAway(baseC1Post, 4),
      stressedC1PreM: roundHalfAway(stressC1Pre, 4),
      stressedC1PostM: roundHalfAway(stressC1Post, 4),
      baselineC1M: roundHalfAway(baseC1Disp, 4),
      stressedC1M: roundHalfAway(stressC1Disp, 4),
      deltaC1M: roundHalfAway(stressC1Disp - baseC1Disp, 4),
      naic6CarryWritedownM: roundHalfAway(naic6Wd, 4),
      baseSpreadMtmLossM: roundHalfAway(baseSpreadMtmLoss, 4),
      extensionPenaltyMtmM: roundHalfAway(extPenaltyMtmLoss, 4),
      totalMtmLossM: roundHalfAway(totalPosMtmLoss, 4),
      mtmLossPctOfFv: roundHalfAway(fv > 1e-9 ? (totalPosMtmLoss / fv) * 100.0 : 0.0, 2),
      sourceUrl: pos.sourceUrl ?? null,
    });
  }

  positionRows.sort((a, b) => {
    if (b.bacvM !== a.bacvM) return b.bacvM - a.bacvM;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  let surplusM = null;
  let surplusPlusAvrM = null;
  let avrM = null;
  let totalBondsM = null;
  let ratioScopeLabel = "";
  let ratioNumDeltaC1Post = 0.0;
  let ratioNumDeltaC1Pre = 0.0;
  let ratioNumNaic6Wd = 0.0;
  let ratioNumMtm = 0.0;
  let ratioNumBacv = 0.0;
  let insurerLabel = "";
  let shortLabel = "";
  let filingUrl = null;

  if (effScope === "all_sample") {
    const allIns = scheduleDDoc.insurers || [];
    const disclosed = allIns.filter((i) => i.surplusM !== null && i.surplusM !== undefined);
    const undisclosed = allIns.filter((i) => i.surplusM === null || i.surplusM === undefined);
    if (disclosed.length > 0) {
      surplusM = disclosed.reduce((acc, i) => acc + Number(i.surplusM), 0.0);
      surplusPlusAvrM = disclosed.reduce((acc, i) => acc + Number(i.surplusPlusAvrM), 0.0);
      avrM = surplusPlusAvrM - surplusM;
      totalBondsM = disclosed.reduce((acc, i) => acc + Number(i.totalBondsM), 0.0);
      if (undisclosed.length === 0) {
        ratioScopeLabel = `All ${disclosed.length} insurers' filed YE 2025 statutory surplus & AVR (AGL + MLIC + PICA Vol. 1)`;
      } else {
        const discNames = disclosed.map((i) => String(i.shortName || i.id)).join(" + ");
        const undiscNames = undisclosed.map((i) => String(i.shortName || i.id)).join(", ");
        ratioScopeLabel = `${discNames} only (${undiscNames} surplus undisclosed)`;
      }
    } else {
      ratioScopeLabel = "Statutory surplus & AVR undisclosed for all scoped insurers";
    }
    ratioNumDeltaC1Post = discStressC1Post - discBaseC1Post;
    ratioNumDeltaC1Pre = discStressC1Pre - discBaseC1Pre;
    ratioNumNaic6Wd = discNaic6Wd;
    ratioNumMtm = discMtmLoss;
    ratioNumBacv = discBacv;
    insurerLabel = "All 3 Insurers Combined (AGL + MLIC + PICA)";
    shortLabel = "All 3 Insurers";
    filingUrl = null;
  } else {
    const insMeta = insurersById[effScope];
    surplusM = insMeta.surplusM !== null && insMeta.surplusM !== undefined ? Number(insMeta.surplusM) : null;
    surplusPlusAvrM =
      insMeta.surplusPlusAvrM !== null && insMeta.surplusPlusAvrM !== undefined
        ? Number(insMeta.surplusPlusAvrM)
        : null;
    avrM = surplusM !== null && surplusPlusAvrM !== null ? surplusPlusAvrM - surplusM : null;
    totalBondsM =
      insMeta.totalBondsM !== null && insMeta.totalBondsM !== undefined ? Number(insMeta.totalBondsM) : null;
    ratioScopeLabel =
      surplusM !== null
        ? `${insMeta.shortName} filed YE 2025 statutory surplus & AVR`
        : `Undisclosed (${insMeta.shortName} statutory surplus not in dataset)`;
    ratioNumDeltaC1Post = totStressC1Post - totBaseC1Post;
    ratioNumDeltaC1Pre = totStressC1Pre - totBaseC1Pre;
    ratioNumNaic6Wd = totNaic6Wd;
    ratioNumMtm = totMtmLoss;
    ratioNumBacv = totBacv;
    insurerLabel = `${insMeta.shortName} — ${insMeta.legalName} (NAIC #${insMeta.naicCode})`;
    shortLabel = insMeta.shortName;
    filingUrl = insMeta.filingUrl ?? null;
  }

  const baseC1Sel = taxBasis === "after_tax" ? totBaseC1Post : totBaseC1Pre;
  const stressC1Sel = taxBasis === "after_tax" ? totStressC1Post : totStressC1Pre;
  const deltaC1Sel = stressC1Sel - baseC1Sel;
  const deltaC1Post = totStressC1Post - totBaseC1Post;
  const deltaC1Pre = totStressC1Pre - totBaseC1Pre;

  const tacBaseM = totBaseC1Post * tacMult;
  const tacStressM = totStressC1Post * tacMult + totNaic6Wd;
  const tacDrainM = deltaC1Post * tacMult + totNaic6Wd;

  const netBaseC1Sel = baseC1Sel * retention;
  const netStressC1Sel = stressC1Sel * retention;
  const netDeltaC1Sel = deltaC1Sel * retention;
  const netDeltaC1Post = deltaC1Post * retention;
  const netTacDrainM = tacDrainM * retention;
  const netBaseSpreadMtmM = totBaseSpreadMtm * retention;
  const netExtPenaltyMtmM = totExtPenaltyMtm * retention;
  const netMtmLossM = totMtmLoss * retention;

  const ratioTacDrainNet = (ratioNumDeltaC1Post * tacMult + ratioNumNaic6Wd) * retention;
  const ratioDeltaC1SelNet =
    (taxBasis === "after_tax" ? ratioNumDeltaC1Post : ratioNumDeltaC1Pre) * retention;
  const ratioMtmNet = ratioNumMtm * retention;

  const safePct = (num, den, digits = 2) => {
    if (den === null || den === undefined || den <= 1e-9) return null;
    return roundHalfAway((num / den) * 100.0, digits);
  };

  const bookPctSurplus = safePct(ratioNumBacv, surplusM, 2);
  const bookPctSurplusAvr = safePct(ratioNumBacv, surplusPlusAvrM, 2);
  const bookPctBonds = safePct(ratioNumBacv, totalBondsM, 2);

  const deltaC1PctSurplus = safePct(ratioDeltaC1SelNet, surplusM, 2);
  const tacDrainPctSurplus = safePct(ratioTacDrainNet, surplusM, 2);
  const tacDrainPctAvr = safePct(ratioTacDrainNet, avrM, 2);
  const tacDrainPctSurplusAvr = safePct(ratioTacDrainNet, surplusPlusAvrM, 2);
  const mtmLossPctSurplus = safePct(ratioMtmNet, surplusM, 2);
  const mtmLossPctAvr = safePct(ratioMtmNet, avrM, 2);
  const mtmLossPctSurplusAvr = safePct(ratioMtmNet, surplusPlusAvrM, 2);

  const baseC1PctBacv = roundHalfAway(totBacv > 1e-9 ? (baseC1Sel / totBacv) * 100.0 : 0.0, 3);
  const stressC1PctBacv = roundHalfAway(totBacv > 1e-9 ? (stressC1Sel / totBacv) * 100.0 : 0.0, 3);
  const stressC1PostPctBacv = roundHalfAway(totBacv > 1e-9 ? (totStressC1Post / totBacv) * 100.0 : 0.0, 3);
  const mtmLossPctFv = roundHalfAway(totFv > 1e-9 ? (totMtmLoss / totFv) * 100.0 : 0.0, 2);
  const netMtmLossPctGrossFv = roundHalfAway(totFv > 1e-9 ? (netMtmLossM / totFv) * 100.0 : 0.0, 2);
  const naic3PlusAfterPct = roundHalfAway(totBacv > 1e-9 ? (naic3pAfter / totBacv) * 100.0 : 0.0, 2);

  const avgBaseDur = roundHalfAway(totFv > 1e-9 ? totBaseDurWeighted / totFv : 0.0, 2);
  const avgStressDur = roundHalfAway(totFv > 1e-9 ? totStressDurWeighted / totFv : 0.0, 2);

  const [statusCode, statusLabel] = classifyStressStatus({
    tacDrainPctSurplus,
    mtmLossPctSurplus,
    naic3PlusAfterPct,
    stressedC1PctBacv: stressC1PostPctBacv,
    mtmLossPctFv: netMtmLossPctGrossFv,
    deltaC1M: netDeltaC1Post,
    totalMtmLossM: netMtmLossM,
    naic6WritedownM: totNaic6Wd * retention,
  });

  const bucketRows = BUCKET_ORDER.map((b) => {
    const rec = bucketAgg[b];
    const bBase = taxBasis === "after_tax" ? rec.baselineC1PostM : rec.baselineC1PreM;
    const bStress = taxBasis === "after_tax" ? rec.stressedC1PostM : rec.stressedC1PreM;
    return {
      bucket: b,
      label: rec.label,
      positionCount: rec.positionCount,
      bacvM: roundHalfAway(rec.bacvM, 2),
      sharePct: roundHalfAway(totBacv > 1e-9 ? (rec.bacvM / totBacv) * 100.0 : 0.0, 2),
      fairValueM: roundHalfAway(rec.fairValueM, 2),
      baselineC1M: roundHalfAway(bBase, 2),
      stressedC1M: roundHalfAway(bStress, 2),
      deltaC1M: roundHalfAway(bStress - bBase, 2),
      naic6CarryWritedownM: roundHalfAway(rec.naic6CarryWritedownM, 2),
      baseSpreadMtmLossM: roundHalfAway(rec.baseSpreadMtmLossM, 2),
      extensionPenaltyMtmM: roundHalfAway(rec.extensionPenaltyMtmM, 2),
      totalMtmLossM: roundHalfAway(rec.totalMtmLossM, 2),
    };
  });

  const tierMigration = [1, 2, 3, 4, 5, 6].map((t) => ({
    tier: t,
    label: `NAIC ${t}`,
    beforeBacvM: roundHalfAway(tierBeforeAgg[t], 2),
    afterBacvM: roundHalfAway(tierAfterAgg[t], 2),
    deltaBacvM: roundHalfAway(tierAfterAgg[t] - tierBeforeAgg[t], 2),
  }));

  return {
    insurerScope: effScope,
    insurerLabel,
    shortLabel,
    filingUrl,
    positionCount: positionRows.length,
    downgradedCount,
    fallenAngelsCount,
    fallenAngelsBacvM: roundHalfAway(fallenAngelsBacv, 2),
    extendedCount,
    q3MigrationsAppliedCount: q3AppliedCount,
    portfolio: {
      parM: roundHalfAway(totPar, 2),
      bacvM: roundHalfAway(totBacv, 2),
      fairValueM: roundHalfAway(totFv, 2),
      stressedCarriedBacvM: roundHalfAway(totStressedCarriedBacv, 2),
      stressedFairValueM: roundHalfAway(totStressedFv, 2),
      unrealizedVsBacvAfterM: roundHalfAway(totStressedFv - totBacv, 2),
      ardExtensionWallBacvM: roundHalfAway(totWallBacv, 2),
      ardExtensionWallSharePct: roundHalfAway(totBacv > 1e-9 ? (totWallBacv / totBacv) * 100.0 : 0.0, 2),
      plrBacvM: roundHalfAway(totPlrBacv, 2),
      plrSharePct: roundHalfAway(totBacv > 1e-9 ? (totPlrBacv / totBacv) * 100.0 : 0.0, 2),
      naic1BeforePct: roundHalfAway(totBacv > 1e-9 ? (naic1Base / totBacv) * 100.0 : 0.0, 2),
      naic2BeforePct: roundHalfAway(totBacv > 1e-9 ? (naic2Base / totBacv) * 100.0 : 0.0, 2),
      naic3PlusBeforePct: roundHalfAway(totBacv > 1e-9 ? (naic3pBase / totBacv) * 100.0 : 0.0, 2),
      naic1AfterPct: roundHalfAway(totBacv > 1e-9 ? (naic1After / totBacv) * 100.0 : 0.0, 2),
      naic2AfterPct: roundHalfAway(totBacv > 1e-9 ? (naic2After / totBacv) * 100.0 : 0.0, 2),
      naic3PlusAfterPct,
      naic6AfterBacvM: roundHalfAway(naic6After, 2),
      anomalousCouponCount,
    },
    statutoryCapital: {
      taxBasis,
      taxBasisLabel: TAX_BASES[taxBasis],
      bsfMultiplier: bsf,
      targetRbcPct: inputs.targetRbcPct,
      reinsuranceCessionPct: inputs.reinsuranceCessionPct,
      baselineC1PreM: roundHalfAway(totBaseC1Pre, 2),
      stressedC1PreM: roundHalfAway(totStressC1Pre, 2),
      deltaC1PreM: roundHalfAway(deltaC1Pre, 2),
      baselineC1PostM: roundHalfAway(totBaseC1Post, 2),
      stressedC1PostM: roundHalfAway(totStressC1Post, 2),
      deltaC1PostM: roundHalfAway(deltaC1Post, 2),
      baselineC1M: roundHalfAway(baseC1Sel, 2),
      stressedC1M: roundHalfAway(stressC1Sel, 2),
      deltaC1M: roundHalfAway(deltaC1Sel, 2),
      netBaselineC1M: roundHalfAway(netBaseC1Sel, 2),
      netStressedC1M: roundHalfAway(netStressC1Sel, 2),
      netDeltaC1M: roundHalfAway(netDeltaC1Sel, 2),
      baselineC1PctOfBacv: baseC1PctBacv,
      stressedC1PctOfBacv: stressC1PctBacv,
      c1Multiplier: roundHalfAway(baseC1Sel > 1e-9 ? stressC1Sel / baseC1Sel : 1.0, 2),
      naic6CarryWritedownM: roundHalfAway(totNaic6Wd, 2),
      netNaic6CarryWritedownM: roundHalfAway(totNaic6Wd * retention, 2),
      tacBaselineAtTargetM: roundHalfAway(tacBaseM, 2),
      tacStressedAtTargetM: roundHalfAway(tacStressM, 2),
      tacDrainAtTargetM: roundHalfAway(tacDrainM, 2),
      netTacDrainAtTargetM: roundHalfAway(netTacDrainM, 2),
    },
    economicMtm: {
      postArdAmortMode: inputs.postArdAmortMode,
      postArdAmortLabel: POST_ARD_AMORT_MODES[inputs.postArdAmortMode],
      baseModDurationYrs: avgBaseDur,
      stressedModDurationYrs: avgStressDur,
      durationJumpYrs: roundHalfAway(avgStressDur - avgBaseDur, 2),
      baseSpreadMtmLossM: roundHalfAway(totBaseSpreadMtm, 2),
      extensionPenaltyMtmM: roundHalfAway(totExtPenaltyMtm, 2),
      totalMtmLossM: roundHalfAway(totMtmLoss, 2),
      netBaseSpreadMtmLossM: roundHalfAway(netBaseSpreadMtmM, 2),
      netExtensionPenaltyMtmM: roundHalfAway(netExtPenaltyMtmM, 2),
      netTotalMtmLossM: roundHalfAway(netMtmLossM, 2),
      mtmLossPctOfFv: mtmLossPctFv,
      netMtmLossPctOfGrossFv: netMtmLossPctGrossFv,
      extensionShareOfMtmPct: roundHalfAway(
        totMtmLoss > 1e-9 ? (totExtPenaltyMtm / totMtmLoss) * 100.0 : 0.0,
        1
      ),
    },
    balanceSheetContext: {
      surplusM: surplusM !== null ? roundHalfAway(surplusM, 2) : null,
      avrM: avrM !== null ? roundHalfAway(avrM, 2) : null,
      surplusPlusAvrM: surplusPlusAvrM !== null ? roundHalfAway(surplusPlusAvrM, 2) : null,
      totalBondsM: totalBondsM !== null ? roundHalfAway(totalBondsM, 2) : null,
      ratioScopeNote: ratioScopeLabel,
      disclosedSurplusBookBacvM: surplusM !== null ? roundHalfAway(ratioNumBacv, 2) : null,
      bookPctOfSurplus: bookPctSurplus,
      bookPctOfSurplusPlusAvr: bookPctSurplusAvr,
      bookPctOfTotalBonds: bookPctBonds,
      deltaC1PctOfSurplus: deltaC1PctSurplus,
      tacDrainPctOfSurplus: tacDrainPctSurplus,
      tacDrainPctOfAvr: tacDrainPctAvr,
      tacDrainPctOfSurplusPlusAvr: tacDrainPctSurplusAvr,
      mtmLossPctOfSurplus: mtmLossPctSurplus,
      mtmLossPctOfAvr: mtmLossPctAvr,
      mtmLossPctOfSurplusPlusAvr: mtmLossPctSurplusAvr,
    },
    verdict: {
      status: statusCode,
      statusLabel,
    },
    bucketBreakdown: bucketRows,
    tierMigration,
    positions: positionRows,
  };
}

export function computeInsurerRbcModel(scheduleDDoc, rawInputs = {}) {
  const inputs = normalizeInsurerRbcInputs(rawInputs);
  const core = computeScopeCore(scheduleDDoc, inputs, inputs.insurerScope);

  const insurerComparison = ["corebridge_agl", "metlife_mlic", "prudential_pica"].map((insId) => {
    const sub = inputs.insurerScope === insId ? core : computeScopeCore(scheduleDDoc, inputs, insId);
    return {
      insurerId: insId,
      shortLabel: sub.shortLabel,
      positionCount: sub.positionCount,
      bacvM: sub.portfolio.bacvM,
      fairValueM: sub.portfolio.fairValueM,
      ardExtensionWallSharePct: sub.portfolio.ardExtensionWallSharePct,
      plrSharePct: sub.portfolio.plrSharePct,
      baselineC1M: sub.statutoryCapital.baselineC1M,
      stressedC1M: sub.statutoryCapital.stressedC1M,
      deltaC1M: sub.statutoryCapital.deltaC1M,
      netBaselineC1M: sub.statutoryCapital.netBaselineC1M,
      netStressedC1M: sub.statutoryCapital.netStressedC1M,
      netDeltaC1M: sub.statutoryCapital.netDeltaC1M,
      naic6CarryWritedownM: sub.statutoryCapital.naic6CarryWritedownM,
      netTacDrainAtTargetM: sub.statutoryCapital.netTacDrainAtTargetM,
      baseModDurationYrs: sub.economicMtm.baseModDurationYrs,
      stressedModDurationYrs: sub.economicMtm.stressedModDurationYrs,
      netTotalMtmLossM: sub.economicMtm.netTotalMtmLossM,
      netExtensionPenaltyMtmM: sub.economicMtm.netExtensionPenaltyMtmM,
      extensionPenaltyMtmM: sub.economicMtm.extensionPenaltyMtmM,
      surplusM: sub.balanceSheetContext.surplusM,
      avrM: sub.balanceSheetContext.avrM,
      tacDrainPctOfSurplus: sub.balanceSheetContext.tacDrainPctOfSurplus,
      mtmLossPctOfSurplus: sub.balanceSheetContext.mtmLossPctOfSurplus,
      naic3PlusAfterPct: sub.portfolio.naic3PlusAfterPct,
      status: sub.verdict.status,
      statusLabel: sub.verdict.statusLabel,
      isActiveScope: inputs.insurerScope === insId,
    };
  });

  return {
    modelId: "insurer_rbc",
    modelVersion: MODEL_VERSION,
    asOfDate: String(scheduleDDoc.asOfDate || "2025-12-31"),
    q3UpdateDate: String(scheduleDDoc.q3UpdateDate || "2026-09-30"),
    inputs,
    scopeLabel: core.insurerLabel,
    shortLabel: core.shortLabel,
    filingUrl: core.filingUrl,
    positionCount: core.positionCount,
    downgradedCount: core.downgradedCount,
    fallenAngelsCount: core.fallenAngelsCount,
    fallenAngelsBacvM: core.fallenAngelsBacvM,
    extendedCount: core.extendedCount,
    q3MigrationsAppliedCount: core.q3MigrationsAppliedCount,
    portfolio: core.portfolio,
    statutoryCapital: core.statutoryCapital,
    economicMtm: core.economicMtm,
    balanceSheetContext: core.balanceSheetContext,
    verdict: core.verdict,
    bucketBreakdown: core.bucketBreakdown,
    tierMigration: core.tierMigration,
    insurerComparison,
    positions: core.positions,
    methodologyCaveats: [
      "Statutory carrying values (BACV), NAIC designations, and balance-sheet denominators (Net Admitted Bonds p.2 Line 1, AVR p.3 Line 24.01, Capital & Surplus p.3 Line 38) are drawn directly from YE 2025 NAIC Annual Statements for Corebridge AGL, MetLife MLIC (+ Q3 2026 Part 3 migrations), and Prudential PICA (Vol. 1 pp. 2–3 & Vol. 2 Schedule D).",
      "If an insurer's statutory surplus or AVR is absent in a dataset (strict-null path), surplus/AVR ratios emit strict null (never $0) and combined ratios strictly match numerator and denominator to disclosed-surplus insurers only.",
      "NAIC Life RBC C-1 charges apply official YE 2021–present 20-designation pre-tax base factors (LR002: 0.158% for 1.A to 30.000% for 5.C/6) and LR030 tax factors (0.1680 for NAIC 1–5 and Bond Size Factor increment; 0.2100 for NAIC 6 base). Default BSF = 1.00x is an unscaled standalone baseline; mega-insurers with >1,300 issuers sit near ~0.86x–0.90x under adopted 2021+ life BSF tiers (50 / 50 / 100 / 300 / 500+), which proportionally lowers C-1 and TAC (e.g., 0.86x reduces C-1/TAC by 14%). The NAIC Asset Concentration Factor (top-10 company-wide single-issuer exposures) is omitted because full company-wide bond schedules are outside this AI-screened dataset.",
      "Target-RBC Total Adjusted Capital (TAC) equivalent is standalone pre-covariance ((targetRbcPct / 200) * after-tax delta C-1 + pre-tax NAIC 6 carry write-down, conservatively assuming no SSAP 101 DTA admission); note that LR030's 0.2100 NAIC 6 base tax factor can slightly lower individual-lot post-tax C-1 vs. 5.C on short-dated near-par bonds, and actual company covariance slightly dampens marginal C-1o.",
      "Per NAIC SSAP No. 26 (Bonds) and SSAP No. 43 (Asset-Backed Securities), NAIC 1–5 bonds carry at amortized cost (BACV) for AVR filers, so economic mark-to-market (MTM) losses from spread widening or ARD extension do not hit statutory surplus unless sold, impaired (OTTI), or downgraded to NAIC 6 (lower of BACV or FV, flowing through AVR under SSAP No. 7).",
      "Schedule D Part 1 prints legal final maturities (2045–2055) rather than per-CUSIP Anticipated Repayment Dates (ARDs) or post-ARD amortization indentures. The default 5.0-year ARD and bullet-to-legal-final mode represent an upper bound on extension duration risk: in practice, data-center ABS normally enters a full excess-cash-flow turbo sweep after a missed ARD (modeled via the Post-ARD Amortization selector: 10/15/20/30-yr equal-principal sweep). Beignet Investor LLC (2049 sinking-fund note) and Vantage Jersey (2039 non-wall ABS) are excluded from ARD extension and priced on filed legal final maturity; two filed USD private placements with unusually low stated coupons (CoreWeave 21881#-AA-4 at 3.985% 3.A PL and Switch Bighorn 87106*-AA-8 at 2.281% 1.F PL) are flagged in the CUSIP ledger.",
      "Schedule D reports gross general-account holdings before reinsurance cessions (funds-held coinsurance / ModCo). The Reinsurance Cession slider is an illustrative portfolio-level sensitivity because CUSIP-level cessions are not publicly disclosed.",
    ],
  };
}

export function buildMigrationSpreadMatrix(
  scheduleDDoc,
  rawInputs = {},
  notchSteps = [0, 1, 2, 3],
  spreadSteps = [0.0, 100.0, 200.0, 350.0]
) {
  const baseInputs = normalizeInsurerRbcInputs(rawInputs);
  const rows = notchSteps.map((n) => ({
    migrationNotches: Math.trunc(n),
    cells: spreadSteps.map((s) => {
      const cellInp = { ...baseInputs, migrationNotches: Math.trunc(n), spreadWideningBps: Number(s) };
      const res = computeScopeCore(scheduleDDoc, cellInp, baseInputs.insurerScope);
      return {
        migrationNotches: Math.trunc(n),
        spreadWideningBps: roundHalfAway(Number(s), 1),
        netDeltaC1M: res.statutoryCapital.netDeltaC1M,
        netTacDrainAtTargetM: res.statutoryCapital.netTacDrainAtTargetM,
        netTotalMtmLossM: res.economicMtm.netTotalMtmLossM,
        tacDrainPctOfSurplus: res.balanceSheetContext.tacDrainPctOfSurplus,
        mtmLossPctOfSurplus: res.balanceSheetContext.mtmLossPctOfSurplus,
        status: res.verdict.status,
      };
    }),
  }));

  return {
    insurerScope: baseInputs.insurerScope,
    notchSteps: notchSteps.map((x) => Math.trunc(x)),
    spreadSteps: spreadSteps.map((x) => roundHalfAway(Number(x), 1)),
    rows,
  };
}

// ---------------------------------------------------------------------------
// RFC 4180 CSV Exporters (bit-for-bit parity with Python)
// ---------------------------------------------------------------------------

function csvCell(val) {
  if (val === null || val === undefined) return "";
  const s = typeof val === "boolean" ? (val ? "true" : "false") : String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function positionsToCsv(result) {
  const cols = [
    "insurerId",
    "insurer",
    "cusip",
    "description",
    "bucket",
    "isPlr",
    "isArdExtensionWall",
    "q3MigrationApplied",
    "couponPct",
    "maturityDate",
    "maturityYear",
    "baseLifeYrs",
    "stressedLifeYrs",
    "baseModDur",
    "stressedModDur",
    "parM",
    "bacvM",
    "fairValueM",
    "stressedCarriedBacvM",
    "stressedFairValueM",
    "baseSubtier",
    "stressedSubtier",
    "notchesMoved",
    "isFallenAngel",
    "baselineC1M",
    "stressedC1M",
    "deltaC1M",
    "naic6CarryWritedownM",
    "baseSpreadMtmLossM",
    "extensionPenaltyMtmM",
    "totalMtmLossM",
    "mtmLossPctOfFv",
  ];
  const lines = [cols.join(",")];
  for (const row of result.positions) {
    lines.push(cols.map((c) => csvCell(row[c])).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function insurerComparisonToCsv(result) {
  const cols = [
    "insurerId",
    "shortLabel",
    "positionCount",
    "bacvM",
    "fairValueM",
    "ardExtensionWallSharePct",
    "plrSharePct",
    "baselineC1M",
    "stressedC1M",
    "deltaC1M",
    "netBaselineC1M",
    "netStressedC1M",
    "netDeltaC1M",
    "naic6CarryWritedownM",
    "netTacDrainAtTargetM",
    "baseModDurationYrs",
    "stressedModDurationYrs",
    "netTotalMtmLossM",
    "netExtensionPenaltyMtmM",
    "extensionPenaltyMtmM",
    "surplusM",
    "avrM",
    "tacDrainPctOfSurplus",
    "mtmLossPctOfSurplus",
    "naic3PlusAfterPct",
    "status",
    "statusLabel",
  ];
  const lines = [cols.join(",")];
  for (const row of result.insurerComparison) {
    lines.push(cols.map((c) => csvCell(row[c])).join(","));
  }
  return `${lines.join("\n")}\n`;
}
