/**
 * Compute & Power RegWatch — Model #2: GPU SPV Amortization, Contract-Tail &
 * Residual-Value Waterfall Model (v1.2 — Post Stage 4 Red-Team Hardening).
 *
 * Pure ES Module (zero external dependencies). Bit-for-bit numerical & text parity
 * with scripts/model_gpu_spv.py (verified via scripts/model_audit_harness.py --model gpu_spv).
 */

const HOURS_PER_QUARTER = 2190.0;
const STRICT_DEC_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

export function roundHalfAway(value, digits = 2) {
  const v = Number(value);
  const factor = Math.pow(10, digits);
  const scaled = Math.abs(v) * factor;
  const rounded = Math.floor(scaled + 1e-12 + 0.5) / factor;
  if (rounded === 0) return 0;
  return v < 0 ? -rounded : rounded;
}

export function roundHalfUpInt(value) {
  return Math.floor(Number(value) + 0.5 + 1e-12);
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, Number(value)));
}

function parseStrictNumber(val) {
  if (val === null || val === undefined || typeof val === "boolean") return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val === "string") {
    const s = val.trim();
    if (!s || !STRICT_DEC_RE.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseStrictBool(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return Number.isFinite(val) ? val !== 0 : fallback;
  if (typeof val === "string") {
    const s = val.trim().toLowerCase();
    if (s === "true" || s === "1" || s === "yes") return true;
    if (s === "false" || s === "0" || s === "no") return false;
  }
  return fallback;
}

function medianSorted(values) {
  if (!values || !values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const mid = Math.floor(n / 2);
  if (n % 2 === 1) return s[mid];
  return (s[mid - 1] + s[mid]) / 2.0;
}

export const FACILITY_PROFILES = {
  crwv_ddtl_55: {
    id: "crwv_ddtl_55",
    dealId: "deal-2026-08-10-crwv-ddtl-55-2600m",
    ticker: "CRWV",
    shortLabel: "CoreWeave DDTL 5.5 ($2.6B)",
    issuer: "CoreWeave, Inc. (DDTL V-V, LLC)",
    filed: {
      principalM: 2600.0,
      benchmark: "term_sofr",
      benchmarkLabel: "Term SOFR (0.00% floor) + 550 bps",
      spreadBps: 550.0,
      fixedCouponPct: null,
      ddtlSharePct: 100.0,
      fixedSharePct: 0.0,
      stepUpBpsPerQtr: 0.0,
      maxSpreadBps: 550.0,
      undrawnFeePct: 0.50,
      sofrFloorDisclosed: true,
      maturityDate: "2031-09-01",
      legalTenorQuarters: 20,
      amortQuartersFiled: 18,
      amortScheduleNote: "Schedule 2.08 (percentage schedule of Adjusted Loan Amount) is omitted from Ex. 10.1; Q3 2026 10-Q (outside 8-K cache) cites 54 monthly payments Feb 2027-Jul 2031 (Ex. 10.1 s.2.08 & Monthly Payment Date point to Jan 2027 if commitments end Dec 31, 2026; Debt Service definition also contemplates a possible maturity bullet).",
      contractTermYrsFiled: 3.0,
      contractTermNote: "~3 yrs average anchor contract per CoreWeave Aug 2026 release (outside 8-K cache; contract tenors redacted in Ex. 10.1), creating an ~2-year renewal tail.",
      minDscrFiled: 1.35,
      mandatoryPrepayDscrFiled: 1.35,
      cashTrapPcvrFiled: 2.40,
      equitySweepFloorFiledM: 1300.0,
      maxLtcFiledPct: 70.0,
      maxLtcCapType: "draw_date_cap",
      maxLtcNote: "Ex. 10.1 s.4.02(j): Draw-date cap at Funding Date GPU Amount (70% of Funding Date Capital Expenditures; draw-date test, not maintenance LTC covenant).",
      minLiquidityFiledNote: "Ex. 10.1 s.6.12(b): $112.5M months 0-6, then max(10% of outstanding principal, $112.5M) ($260.0M at full $2.6B draw), stepping down per s.2.20(e)(i) excess release as debt amortizes and to 2 months projected scheduled P+I in final 12 months.",
      hedgeReqNote: "Ex. 10.1 s.5.23: 95%-100% of projected outstanding principal must be interest-rate hedged starting 45 days post-Commitment Termination Date (modeled SOFR stress shows unhedged sensitivity; quarterly rate/4 convention used vs. Ex. 10.1 actual/360 and 2.00% default interest).",
      parentGuarantee: "unconditional",
      parentGuaranteeLabel: "Unconditional CoreWeave, Inc. Parent Guarantee & Pledge (called as due & on s.2.09(b)(iii) renewal resizing)",
      gaapUsefulLifeYrs: 6.0,
      gaapLifeSourceNote: "6-year straight-line useful life stated directly in Ex. 10.1 ('GPU Depreciated Amount').",
      disclosureStatus: "ex101_and_10q",
      disclosureNote: "8-K + Ex. 10.1 (s.4.02(j) 70% Funding Date GPU Amount draw cap; s.6.12(a) 1.35x trailing DSCR Event of Default w/ s.7.03 Equity Cure; s.2.09(b)(iii) renewal resizing prepayment; s.2.09(b)(i)(B) $1.3B Minimum DDTL Amount ordinary ECF sweep; s.6.12(b) Liquidity w/ s.2.20(e)(i)/(b) step-down routed through Available Cash Account; s.5.23 95%-100% hedge; 6-yr GPU Depreciated Amount). Model enforces the 1.35x Projected Tail DSCR leg only — Ex. 10.1's 2.40x PCVR leg is NOT modeled because 'Total Projected Contract Value' ([*]) is redacted. Both Borrower-directed/pro-rata resizing (s.2.09(a)(ii)) and the mandatory inverse-order alternative (s.2.09(b)(vi)) are shown; counsel should confirm legal reading. Schedule 2.08 percentages are omitted from Ex. 10.1; 54-mo window & ~3-yr contract avg come from Q3 10-Q / Aug 2026 release outside this cache.",
      pcvrFormulaRedacted: true,
      sourceUrl: "https://www.sec.gov/Archives/edgar/data/1769628/000176962826000357/crwv-20260807.htm",
      agreementUrl: "https://www.sec.gov/Archives/edgar/data/1769628/000176962826000357/ex101creditagreement.htm",
    },
    defaults: {
      ltcPct: 70.0,
      amortProfile: "level_debt_service",
      balloonPct: 0.0,
      amortQuarters: 18,
      anchorContractQuarters: 12,
      energizationDelayQuarters: 0,
      prepaymentPctCapex: 10.0,
      contractedRatePerGpuHr: 3.05,
      tailRateHaircutPct: 45.0,
      anchorUtilPct: 90.0,
      tailUtilPct: 75.0,
      ebitdaMarginPct: 68.0,
      allInCostPerGpuUsd: 50000.0,
      dsraQuarters: 1,
      useFiledLiquidityReserve: true,
      siliconEconomicLifeYrs: 4.0,
      secondaryMarketHaircutPct: 35.0,
      enableCashSweep: true,
      irenTrancheTerminated: false,
    },
  },
  crwv_ddtl_45: {
    id: "crwv_ddtl_45",
    dealId: "deal-2026-12-14-crwv-ddtl-45-4347m",
    ticker: "CRWV",
    shortLabel: "CoreWeave DDTL 4.5 ($4.35B)",
    issuer: "CoreWeave, Inc. (DDTL IV-V, LLC)",
    filed: {
      principalM: 4347.0,
      benchmark: "daily_compounded_sofr",
      benchmarkLabel: "Daily Compounded SOFR (0.00% floor) + 300 bps",
      spreadBps: 300.0,
      fixedCouponPct: null,
      ddtlSharePct: 100.0,
      fixedSharePct: 0.0,
      stepUpBpsPerQtr: 0.0,
      maxSpreadBps: 300.0,
      undrawnFeePct: null,
      sofrFloorDisclosed: true,
      maturityDate: "2032-12-11",
      legalTenorQuarters: 24,
      amortQuartersFiled: null,
      amortScheduleNote: "Amortization schedule and renewal mechanics not disclosed in Dec 14, 2026 Form 8-K Item 1.01 summary (Ex. 10.1 not ingested in cache; draws available through Sep 30, 2027). Modeled via illustrative 20-quarter schedule below.",
      contractTermYrsFiled: null,
      contractTermNote: "Customer contract tenor not disclosed in Form 8-K Item 1.01 summary (illustrative 14-quarter anchor modeled below; sensitivity is high — a 16Q anchor or 24Q amort eliminates maturity lender loss).",
      minDscrFiled: 1.15,
      mandatoryPrepayDscrFiled: null,
      cashTrapPcvrFiled: null,
      equitySweepFloorFiledM: null,
      maxLtcFiledPct: null,
      maxLtcCapType: null,
      maxLtcNote: null,
      minLiquidityFiledNote: null,
      hedgeReqNote: null,
      parentGuarantee: "limited_bad_acts",
      parentGuaranteeLabel: "Limited-Recourse Parent Guarantee ('bad acts' only; non-recourse SPV)",
      gaapUsefulLifeYrs: 6.0,
      gaapLifeSourceNote: "6-year CoreWeave server useful life per Q3 2026 10-Q (outside 8-K cache) and DDTL 5.5 Ex. 10.1.",
      disclosureStatus: "partial_8k_only",
      disclosureNote: "Dec 14, 2026 Form 8-K Item 1.01 summary discloses $4.347B size, Daily Compounded SOFR+300 bps (0.00% floor), Dec 11, 2032 maturity, bad-acts-only guarantee, and 1.15x 3-month trailing DSCR. Contract length (illustrative 14Q), amortization schedule (illustrative 20Q), and cash-trap rules are undisclosed in the 8-K summary (Ex. 10.1 not ingested).",
      pcvrFormulaRedacted: false,
      sourceUrl: "https://www.sec.gov/Archives/edgar/data/1769628/000176962826000496/crwv-20261211.htm",
      agreementUrl: "https://www.sec.gov/Archives/edgar/data/1769628/000176962826000496/crwv-20261211.htm",
    },
    defaults: {
      ltcPct: 75.0,
      amortProfile: "level_debt_service",
      balloonPct: 0.0,
      amortQuarters: 20,
      anchorContractQuarters: 14,
      energizationDelayQuarters: 0,
      prepaymentPctCapex: 10.0,
      contractedRatePerGpuHr: 2.85,
      tailRateHaircutPct: 45.0,
      anchorUtilPct: 90.0,
      tailUtilPct: 75.0,
      ebitdaMarginPct: 68.0,
      allInCostPerGpuUsd: 50000.0,
      dsraQuarters: 1,
      useFiledLiquidityReserve: false,
      siliconEconomicLifeYrs: 4.0,
      secondaryMarketHaircutPct: 35.0,
      enableCashSweep: true,
      irenTrancheTerminated: false,
    },
  },
  iren_hw3: {
    id: "iren_hw3",
    dealId: "deal-2026-06-01-iren-hardware3-3600m",
    ticker: "IREN",
    shortLabel: "IREN Hardware 3 ($3.6B)",
    issuer: "IREN Ltd (IE US Hardware 3 LLC)",
    filed: {
      principalM: 3600.0,
      benchmark: "mixed_fixed_floating",
      benchmarkLabel: "$1.5B Term SOFR + 225 bps (0.40% undrawn) + $2.1B 5.96% Fixed Notes",
      spreadBps: 225.0,
      fixedCouponPct: 5.96,
      ddtlSharePct: 41.6666666667,
      fixedSharePct: 58.3333333333,
      stepUpBpsPerQtr: 0.0,
      maxSpreadBps: 225.0,
      undrawnFeePct: 0.40,
      sofrFloorDisclosed: false,
      maturityDate: "2031-12-31",
      legalTenorQuarters: 22,
      amortQuartersFiled: null,
      amortScheduleNote: "Exact amortization schedule not disclosed in Jun 1, 2026 Form 8-K (agreements deferred to FY26 Form 10-K); illustrative 20-quarter matched schedule modeled below.",
      contractTermYrsFiled: null,
      contractTermNote: "Microsoft Corporation Childress, TX contract end date not disclosed in Form 8-K (illustrative 20-quarter matched anchor). Toggle 'Microsoft Tranche Non-Acceptance / Termination' explicitly to test the Limited Parent Remarketing Guarantee.",
      minDscrFiled: 1.05,
      mandatoryPrepayDscrFiled: 1.10,
      cashTrapPcvrFiled: null,
      equitySweepFloorFiledM: null,
      maxLtcFiledPct: 65.0,
      maxLtcCapType: "mandatory_prepay_trigger",
      maxLtcNote: "Jun 1, 2026 Form 8-K: Credit Agreement mandatory prepayment trigger if loan-to-cost ratio exceeds 65%.",
      minLiquidityFiledNote: null,
      hedgeReqNote: "85%-105% of expected DDTL amortizing notional interest-rate hedged + power hedge with JPMorgan & J. Aron/Goldman Sachs (SOFR floor not stated in 8-K).",
      parentGuarantee: "limited_remarketing",
      parentGuaranteeLabel: "Non-Recourse SPV + Limited Parent Remarketing Guarantee (only if Microsoft does not accept or terminates a tranche, net of GPU resale)",
      gaapUsefulLifeYrs: 5.0,
      gaapLifeSourceNote: "5-year IREN server useful life per Q1 FY27 10-Q (outside 8-K cache).",
      disclosureStatus: "partial_8k_only",
      disclosureNote: "Jun 1, 2026 Form 8-K discloses ~$1.5B DDTL (SOFR+225, 0.40% undrawn) + $2.1B 5.96% Notes, 65% LTC mandatory prepay trigger, 1.05x quarterly min DSCR (equity cure), 1.10x 6-mo (2Q) consecutive mandatory prepay, 1.20x Tranche 3-4 projected DSCR, 85%-105% rate/power hedges, and Limited Parent Remarketing Guarantee. Exact amort schedule & contract length are not disclosed in the 8-K.",
      pcvrFormulaRedacted: false,
      sourceUrl: "https://www.sec.gov/Archives/edgar/data/1878848/000114036126023427/ef20075181_8k.htm",
      agreementUrl: "https://www.sec.gov/Archives/edgar/data/1878848/000114036126023427/ef20075181_8k.htm",
    },
    defaults: {
      ltcPct: 65.0,
      amortProfile: "level_debt_service",
      balloonPct: 0.0,
      amortQuarters: 20,
      anchorContractQuarters: 20,
      energizationDelayQuarters: 0,
      prepaymentPctCapex: 15.0,
      contractedRatePerGpuHr: 2.45,
      tailRateHaircutPct: 45.0,
      anchorUtilPct: 92.0,
      tailUtilPct: 75.0,
      ebitdaMarginPct: 70.0,
      allInCostPerGpuUsd: 50000.0,
      dsraQuarters: 1,
      useFiledLiquidityReserve: false,
      siliconEconomicLifeYrs: 4.0,
      secondaryMarketHaircutPct: 35.0,
      enableCashSweep: true,
      irenTrancheTerminated: false,
    },
  },
  nbis_bridge: {
    id: "nbis_bridge",
    dealId: "deal-2026-10-22-nbis-gpu-term-loan",
    ticker: "NBIS",
    shortLabel: "Nebius GPU Bridge ($3.5B)",
    issuer: "Nebius Group N.V.",
    filed: {
      principalM: 3500.0,
      benchmark: "term_sofr_step_up",
      benchmarkLabel: "Term SOFR + 275 bps (+25 bps per 90d up to +350 bps)",
      spreadBps: 275.0,
      fixedCouponPct: null,
      ddtlSharePct: 100.0,
      fixedSharePct: 0.0,
      stepUpBpsPerQtr: 25.0,
      maxSpreadBps: 350.0,
      undrawnFeePct: null,
      sofrFloorDisclosed: false,
      maturityDate: "2027-10-16",
      legalTenorQuarters: 4,
      amortQuartersFiled: 4,
      amortScheduleNote: "1-year bullet corporate bridge maturing Oct 16, 2027 (100% balloon refinancing wall; step-up margin 275 -> 300 -> 325 -> 350 bps). Form 6-K is silent on interim amortization.",
      contractTermYrsFiled: null,
      contractTermNote: "Direct corporate senior secured bridge (Nebius Group N.V., Nebius Inc., Nebius B.V. as co-borrowers; not an SPV); no standalone customer contract schedule disclosed in Form 6-K.",
      minDscrFiled: null,
      mandatoryPrepayDscrFiled: null,
      cashTrapPcvrFiled: null,
      equitySweepFloorFiledM: null,
      maxLtcFiledPct: null,
      maxLtcCapType: null,
      maxLtcNote: null,
      minLiquidityFiledNote: "Minimum liquidity covenant disclosed in Form 6-K (dollar threshold not disclosed).",
      hedgeReqNote: null,
      parentGuarantee: "corporate_all_assets",
      parentGuaranteeLabel: "Direct Corporate Co-Borrowers (Nebius Group N.V. + US/Dutch Subsidiaries; Senior Secured All-Assets)",
      gaapUsefulLifeYrs: 5.0,
      gaapLifeSourceNote: "5-year Nebius server useful life per Q3 2026 6-K (outside this cache).",
      disclosureStatus: "partial_6k_only",
      disclosureNote: "Oct 22, 2026 Form 6-K discloses $3.5B 1-yr corporate bridge (not an SPV), SOFR+275 bps stepping up +25 bps per 90d to +350 bps, Oct 16, 2027 maturity, and minimum liquidity covenant (no DSCR covenant or SOFR floor disclosed; Corporate Refi Gap equals unpaid maturity claim net of distressed hardware resale).",
      pcvrFormulaRedacted: false,
      sourceUrl: "https://www.sec.gov/Archives/edgar/data/1513845/000110465926117978/tm2628078d1_6k.htm",
      agreementUrl: "https://www.sec.gov/Archives/edgar/data/1513845/000110465926117978/tm2628078d1_6k.htm",
    },
    defaults: {
      ltcPct: 75.0,
      amortProfile: "partial_balloon",
      balloonPct: 100.0,
      amortQuarters: 4,
      anchorContractQuarters: 4,
      energizationDelayQuarters: 0,
      prepaymentPctCapex: 10.0,
      contractedRatePerGpuHr: 2.85,
      tailRateHaircutPct: 45.0,
      anchorUtilPct: 90.0,
      tailUtilPct: 75.0,
      ebitdaMarginPct: 68.0,
      allInCostPerGpuUsd: 50000.0,
      dsraQuarters: 0,
      useFiledLiquidityReserve: false,
      siliconEconomicLifeYrs: 4.0,
      secondaryMarketHaircutPct: 35.0,
      enableCashSweep: false,
      irenTrancheTerminated: false,
    },
  },
};

export const FACILITY_ORDER = ["crwv_ddtl_55", "crwv_ddtl_45", "iren_hw3", "nbis_bridge"];

export const DEFAULT_GPU_SPV_INPUTS = {
  facilityId: "crwv_ddtl_55",
  sofrPct: 4.25,
  ...FACILITY_PROFILES.crwv_ddtl_55.defaults,
};

export function extractBdcCliffBenchmark(bdcDoc) {
  const positions = (bdcDoc && Array.isArray(bdcDoc.positions)) ? bdcDoc.positions : [];
  const allDdtl55 = positions.filter((p) => p && p.tranche === "DDTL_VV_550");
  const spvDdtl55 = allDdtl55.filter((p) => typeof p.fvPctFundedPar === "number");
  const holdcoUnsec = positions.filter(
    (p) => p && p.tranche === "CRWV_UNSEC_2032" && typeof p.fvPctFundedPar === "number"
  );
  const allCrwvSpv = positions.filter(
    (p) => p && p.borrower === "CoreWeave" && p.tier === "gpu_spv" && typeof p.fvPctFundedPar === "number"
  );

  const ddtl55Pxs = spvDdtl55.map((p) => Number(p.fvPctFundedPar));
  const holdcoPxs = holdcoUnsec.map((p) => Number(p.fvPctFundedPar));
  const allSpvPxs = allCrwvSpv.map((p) => Number(p.fvPctFundedPar));

  const ddtl55Med = medianSorted(ddtl55Pxs);
  const holdcoMed = medianSorted(holdcoPxs);
  const cliffMedPts = (ddtl55Med !== null && holdcoMed !== null) ? (ddtl55Med - holdcoMed) : null;

  const summary = (bdcDoc && bdcDoc.summary) || {};
  return {
    asOfDate: "2026-09-30",
    ddtl55TotalPositionCount: allDdtl55.length,
    ddtl55PositionCount: spvDdtl55.length,
    ddtl55FundedParM: roundHalfAway(spvDdtl55.reduce((s, p) => s + Number(p.fundedParM || 0), 0), 2),
    ddtl55UnfundedM: roundHalfAway(allDdtl55.reduce((s, p) => s + Number(p.unfundedM || 0), 0), 2),
    ddtl55MinPx: ddtl55Pxs.length ? roundHalfAway(Math.min(...ddtl55Pxs), 2) : null,
    ddtl55MedianPx: ddtl55Med !== null ? roundHalfAway(ddtl55Med, 2) : null,
    ddtl55MaxPx: ddtl55Pxs.length ? roundHalfAway(Math.max(...ddtl55Pxs), 2) : null,
    allCrwvSpvCount: allCrwvSpv.length,
    allCrwvSpvMedianPx: allSpvPxs.length ? roundHalfAway(medianSorted(allSpvPxs), 2) : null,
    holdcoUnsecCount: holdcoUnsec.length,
    holdcoUnsecPx: holdcoMed !== null ? roundHalfAway(holdcoMed, 2) : null,
    observedCliffMedianPts: cliffMedPts !== null ? roundHalfAway(cliffMedPts, 2) : null,
    geccCliffMinPts: summary.geccGapMinPts !== undefined && summary.geccGapMinPts !== null
      ? roundHalfAway(Number(summary.geccGapMinPts), 2)
      : null,
    geccCliffMaxPts: summary.geccGapMaxPts !== undefined && summary.geccGapMaxPts !== null
      ? roundHalfAway(Number(summary.geccGapMaxPts), 2)
      : null,
  };
}

export function resolveFacility(facilityId, dealsDoc) {
  const fid = (typeof facilityId === "string" && Object.prototype.hasOwnProperty.call(FACILITY_PROFILES, facilityId))
    ? facilityId
    : "crwv_ddtl_55";
  const prof = FACILITY_PROFILES[fid];
  const filed = { ...prof.filed };
  if (dealsDoc && Array.isArray(dealsDoc.deals)) {
    const deal = dealsDoc.deals.find((d) => d && d.id === prof.dealId);
    if (deal) {
      if (typeof deal.amountUsdM === "number" && deal.amountUsdM > 0) {
        filed.principalM = Number(deal.amountUsdM);
      }
      if (typeof deal.spread_bps_initial === "number" && deal.spread_bps_initial >= 0) {
        filed.spreadBps = Number(deal.spread_bps_initial);
      }
      if (typeof deal.spread_bps_max === "number" && deal.spread_bps_max >= 0) {
        filed.maxSpreadBps = Number(deal.spread_bps_max);
      }
      const spI = Math.trunc(roundHalfAway(filed.spreadBps, 0));
      const spM = Math.trunc(roundHalfAway(filed.maxSpreadBps !== null && filed.maxSpreadBps !== undefined ? filed.maxSpreadBps : filed.spreadBps, 0));
      if (filed.benchmark === "term_sofr") {
        filed.benchmarkLabel = `Term SOFR (0.00% floor) + ${spI} bps`;
      } else if (filed.benchmark === "daily_compounded_sofr") {
        filed.benchmarkLabel = `Daily Compounded SOFR (0.00% floor) + ${spI} bps`;
      } else if (filed.benchmark === "term_sofr_step_up") {
        const stepI = Math.trunc(roundHalfAway(filed.stepUpBpsPerQtr || 0.0, 0));
        filed.benchmarkLabel = `Term SOFR + ${spI} bps (+${stepI} bps per 90d up to +${spM} bps)`;
      } else if (filed.benchmark === "mixed_fixed_floating") {
        const undrawnS = filed.undrawnFeePct !== null && filed.undrawnFeePct !== undefined
          ? ` / ${Number(filed.undrawnFeePct).toFixed(2)}% undrawn`
          : "";
        const ddtlB = (Number(filed.principalM) * (Number(filed.ddtlSharePct) / 100.0)) / 1000.0;
        const fixedB = (Number(filed.principalM) * (Number(filed.fixedSharePct) / 100.0)) / 1000.0;
        filed.benchmarkLabel = `Blended: $${ddtlB.toFixed(1)}B DDTL (SOFR+${spI} bps) / $${fixedB.toFixed(1)}B Fixed (${Number(filed.fixedCouponPct).toFixed(2)}%)${undrawnS}`;
      }
      if (deal.maturityDate) filed.maturityDate = String(deal.maturityDate);
      if (deal.sourceUrl) filed.sourceUrl = String(deal.sourceUrl);
      if (deal.contractTail && typeof deal.contractTail === "object" && deal.contractTail.agreementUrl) {
        filed.agreementUrl = String(deal.contractTail.agreementUrl);
      } else if (deal.sourceUrl) {
        filed.agreementUrl = String(deal.sourceUrl);
      }
      if (typeof deal.min_dscr === "number") filed.minDscrFiled = Number(deal.min_dscr);
    }
  }
  return {
    id: prof.id,
    dealId: prof.dealId,
    ticker: prof.ticker,
    shortLabel: prof.shortLabel,
    issuer: prof.issuer,
    filed,
    defaults: { ...prof.defaults },
  };
}

export function normalizeGpuSpvInputs(raw, facility) {
  const src = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
  const defs = facility.defaults;

  const getF = (key, lo, hi) => {
    let num = parseStrictNumber(src[key]);
    if (num === null) {
      num = Number(defs[key] !== undefined ? defs[key] : (DEFAULT_GPU_SPV_INPUTS[key] !== undefined ? DEFAULT_GPU_SPV_INPUTS[key] : lo));
    }
    return clamp(num, lo, hi);
  };

  const getI = (key, lo, hi) => {
    let num = parseStrictNumber(src[key]);
    if (num === null) {
      num = Number(defs[key] !== undefined ? defs[key] : (DEFAULT_GPU_SPV_INPUTS[key] !== undefined ? DEFAULT_GPU_SPV_INPUTS[key] : lo));
    }
    return Math.trunc(clamp(roundHalfUpInt(num), lo, hi));
  };

  const rawProf = src.amortProfile;
  let amortProfile = typeof rawProf === "string" ? rawProf.trim() : String(defs.amortProfile || "level_debt_service");
  if (!["straight_line", "level_debt_service", "partial_balloon"].includes(amortProfile)) {
    amortProfile = String(defs.amortProfile || "level_debt_service");
  }

  const rawBalloon = getF("balloonPct", 0.0, 100.0);
  const effectiveBalloon = amortProfile === "partial_balloon" ? rawBalloon : 0.0;

  const amortQ = getI("amortQuarters", 4, 28);
  const anchorQ = getI("anchorContractQuarters", 1, 28);
  let delayQ = getI("energizationDelayQuarters", 0, 6);
  delayQ = Math.min(delayQ, Math.max(0, amortQ - 1));

  const enableSweep = parseStrictBool(src.enableCashSweep, Boolean(defs.enableCashSweep !== undefined ? defs.enableCashSweep : true));
  let useFiledLiq = parseStrictBool(src.useFiledLiquidityReserve, Boolean(defs.useFiledLiquidityReserve));
  if (facility.id !== "crwv_ddtl_55") useFiledLiq = false;

  let irenTerm = parseStrictBool(src.irenTrancheTerminated, Boolean(defs.irenTrancheTerminated));
  if (facility.id !== "iren_hw3") irenTerm = false;

  return {
    facilityId: facility.id,
    sofrPct: getF("sofrPct", 0.0, 15.0),
    ltcPct: getF("ltcPct", 20.0, 95.0),
    amortProfile,
    balloonPct: effectiveBalloon,
    amortQuarters: amortQ,
    anchorContractQuarters: anchorQ,
    energizationDelayQuarters: delayQ,
    prepaymentPctCapex: getF("prepaymentPctCapex", 0.0, 35.0),
    contractedRatePerGpuHr: getF("contractedRatePerGpuHr", 0.50, 10.0),
    tailRateHaircutPct: getF("tailRateHaircutPct", 0.0, 90.0),
    anchorUtilPct: getF("anchorUtilPct", 30.0, 100.0),
    tailUtilPct: getF("tailUtilPct", 10.0, 100.0),
    ebitdaMarginPct: getF("ebitdaMarginPct", 20.0, 90.0),
    allInCostPerGpuUsd: getF("allInCostPerGpuUsd", 20000.0, 100000.0),
    dsraQuarters: getI("dsraQuarters", 0, 4),
    useFiledLiquidityReserve: useFiledLiq,
    siliconEconomicLifeYrs: getF("siliconEconomicLifeYrs", 2.0, 8.0),
    secondaryMarketHaircutPct: getF("secondaryMarketHaircutPct", 0.0, 80.0),
    enableCashSweep: enableSweep,
    irenTrancheTerminated: irenTerm,
  };
}

export function effectiveAnnualRatePct(filed, sofrPct, quarterIdx) {
  const sofrFloored = Math.max(0.0, Number(sofrPct));
  const bench = filed.benchmark;
  if (bench === "mixed_fixed_floating") {
    const ddtlShare = Number(filed.ddtlSharePct) / 100.0;
    const fixedShare = Number(filed.fixedSharePct) / 100.0;
    const ddtlRate = sofrFloored + Number(filed.spreadBps) / 100.0;
    const fixedRate = Number(filed.fixedCouponPct);
    return ddtlShare * ddtlRate + fixedShare * fixedRate;
  }
  if (bench === "term_sofr_step_up") {
    const step = Number(filed.stepUpBpsPerQtr || 0.0);
    const maxSp = Number(filed.maxSpreadBps !== null && filed.maxSpreadBps !== undefined ? filed.maxSpreadBps : filed.spreadBps);
    const curSp = Math.min(maxSp, Number(filed.spreadBps) + step * Math.max(0, quarterIdx - 1));
    return sofrFloored + curSp / 100.0;
  }
  return sofrFloored + Number(filed.spreadBps) / 100.0;
}

function levelAnnuityFractions(amortQ, q1R) {
  if (amortQ <= 0) return [];
  if (q1R <= 1e-12) {
    return Array.from({ length: amortQ }, () => 1.0 / amortQ);
  }
  const pmtFrac = q1R / (1.0 - Math.pow(1.0 + q1R, -amortQ));
  const base = pmtFrac - q1R;
  const out = [];
  for (let q = 1; q <= amortQ; q += 1) {
    out.push(base * Math.pow(1.0 + q1R, q - 1));
  }
  return out;
}

function computeContractualTailPeakDs(
  startDebtM,
  amortProfile,
  balloonTargetM,
  amortizableM,
  principalM,
  cumPrepayM,
  amortQ,
  tailStartQ,
  filed,
  sofrPct,
  levelFracs
) {
  if (startDebtM <= 1e-9 || tailStartQ > amortQ) return 0.0;
  let d = startDebtM;
  let peakDs = 0.0;
  const adjLoanM = Math.max(0.0, principalM - cumPrepayM);
  const adjAmortSlice = Math.max(0.0, amortizableM - cumPrepayM) / amortQ;
  for (let q = tailStartQ; q <= amortQ; q += 1) {
    if (d <= 1e-12) break;
    const qR = effectiveAnnualRatePct(filed, sofrPct, q) / 400.0;
    const intM = d * qR;
    let prinM;
    if (amortProfile === "level_debt_service") {
      prinM = q === amortQ ? d : Math.min(d, adjLoanM * levelFracs[q - 1]);
    } else if (q < amortQ) {
      prinM = Math.min(d, adjAmortSlice);
    } else if (amortProfile === "partial_balloon" && balloonTargetM > 1e-9) {
      prinM = Math.min(d, adjAmortSlice);
    } else {
      prinM = d;
    }
    const dsM = intM + prinM;
    if (dsM > peakDs) peakDs = dsM;
    d = Math.max(0.0, d - prinM);
  }
  return peakDs;
}

function computeInverseOrderTailPeakDs(
  startDebtM,
  prepayM,
  amortProfile,
  balloonTargetM,
  amortizableM,
  principalM,
  cumSweepM,
  amortQ,
  tailStartQ,
  filed,
  sofrPct,
  levelFracs
) {
  const remDebtStart = Math.max(0.0, startDebtM - prepayM);
  if (remDebtStart <= 1e-9 || tailStartQ > amortQ) return 0.0;
  const adjLoanM = Math.max(0.0, principalM - cumSweepM);
  const adjAmortSlice = Math.max(0.0, amortizableM - cumSweepM) / amortQ;
  const slices = [];
  let dTmp = startDebtM;
  for (let q = tailStartQ; q <= amortQ; q += 1) {
    let pQ;
    if (amortProfile === "level_debt_service") {
      pQ = q === amortQ ? dTmp : Math.min(dTmp, adjLoanM * levelFracs[q - 1]);
    } else if (q < amortQ || (amortProfile === "partial_balloon" && balloonTargetM > 1e-9)) {
      pQ = Math.min(dTmp, adjAmortSlice);
    } else {
      pQ = dTmp;
    }
    slices.push(pQ);
    dTmp = Math.max(0.0, dTmp - pQ);
  }
  const balloonTail = dTmp;
  let remP = prepayM;
  const trimB = Math.min(balloonTail, remP);
  remP -= trimB;
  const postSlices = slices.slice();
  for (let idx = postSlices.length - 1; idx >= 0; idx -= 1) {
    if (remP <= 1e-12) break;
    const trimS = Math.min(postSlices[idx], remP);
    postSlices[idx] -= trimS;
    remP -= trimS;
  }

  let d = remDebtStart;
  let peakDs = 0.0;
  for (let i = 0, q = tailStartQ; q <= amortQ; i += 1, q += 1) {
    if (d <= 1e-12) break;
    const qR = effectiveAnnualRatePct(filed, sofrPct, q) / 400.0;
    const prinM = Math.min(d, postSlices[i]);
    const dsM = d * qR + prinM;
    if (dsM > peakDs) peakDs = dsM;
    d = Math.max(0.0, d - prinM);
  }
  return peakDs;
}

function solveRenewalPrepayBisect(evalPeakDsFn, startDebtM, targetDsM) {
  if (startDebtM <= 1e-9) return 0.0;
  if (evalPeakDsFn(0.0) <= targetDsM + 1e-9) return 0.0;
  if (evalPeakDsFn(startDebtM) > targetDsM) return startDebtM;
  let lo = 0.0;
  let hi = startDebtM;
  for (let iter = 0; iter < 36; iter += 1) {
    const mid = 0.5 * (lo + hi);
    if (evalPeakDsFn(mid) > targetDsM) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return hi;
}

export function computeGpuSpvModel(dealsDoc = null, bdcDoc = null, rawInputs = null) {
  const reqFid = (rawInputs && typeof rawInputs === "object" && !Array.isArray(rawInputs)) ? rawInputs.facilityId : "crwv_ddtl_55";
  const facility = resolveFacility(reqFid, dealsDoc);
  const filed = facility.filed;
  const inp = normalizeGpuSpvInputs(rawInputs, facility);

  const principalM = Number(filed.principalM);
  const ltcFrac = inp.ltcPct / 100.0;
  const grossCapexM = principalM / ltcFrac;
  const initialBufferM = grossCapexM - principalM;
  const rawPrepayM = grossCapexM * (inp.prepaymentPctCapex / 100.0);
  const prepayCapBound = rawPrepayM > initialBufferM + 1e-6;
  const customerPrepayM = Math.min(initialBufferM, rawPrepayM);
  const sponsorCapexEquityM = Math.max(0.0, initialBufferM - customerPrepayM);

  const gpuCount = (grossCapexM * 1_000_000.0) / inp.allInCostPerGpuUsd;
  const amortQ = inp.amortQuarters;
  const anchorQ = inp.anchorContractQuarters;
  const delayQ = inp.energizationDelayQuarters;

  const anchorEndQ = Math.min(amortQ, anchorQ);
  const activeAnchorQ = Math.max(0, anchorEndQ - delayQ);
  const tailStartQ = Math.max(delayQ, anchorEndQ) + 1;
  const tailQ = Math.max(0, amortQ - Math.max(delayQ, anchorEndQ));

  const anchorGrossRevQM = (
    gpuCount * inp.contractedRatePerGpuHr * (inp.anchorUtilPct / 100.0) * HOURS_PER_QUARTER
  ) / 1_000_000.0;
  const tailRatePerGpuHr = inp.contractedRatePerGpuHr * (1.0 - inp.tailRateHaircutPct / 100.0);
  const tailGrossRevQM = (
    gpuCount * tailRatePerGpuHr * (inp.tailUtilPct / 100.0) * HOURS_PER_QUARTER
  ) / 1_000_000.0;

  const prepayDenomQ = activeAnchorQ > 0 ? Math.max(1, anchorQ - delayQ) : 0;
  const nonCashDefRevQM = activeAnchorQ > 0 ? (customerPrepayM / prepayDenomQ) : 0.0;
  const cumDefRevAmortM = activeAnchorQ * nonCashDefRevQM;
  const uncreditedPrepayLiabilityM = Math.max(0.0, customerPrepayM - cumDefRevAmortM);
  const ebitdaMargin = inp.ebitdaMarginPct / 100.0;

  const balloonTargetM = inp.amortProfile === "partial_balloon" ? principalM * (inp.balloonPct / 100.0) : 0.0;
  const amortizableM = Math.max(0.0, principalM - balloonTargetM);

  const q1RatePct = effectiveAnnualRatePct(filed, inp.sofrPct, 1);
  const q1R = q1RatePct / 400.0;
  const levelFracs = levelAnnuityFractions(amortQ, q1R);
  let q1SchedPrinM = 0.0;
  if (inp.amortProfile === "level_debt_service") {
    q1SchedPrinM = principalM * levelFracs[0];
  } else {
    q1SchedPrinM = amortizableM / amortQ;
  }

  const q1SchedDsM = principalM * q1R + q1SchedPrinM;
  const initialDsraM = (inp.useFiledLiquidityReserve && facility.id === "crwv_ddtl_55")
    ? Math.max(0.10 * principalM, 112.5)
    : (inp.dsraQuarters * q1SchedDsM);
  const totalSponsorEquityM = sponsorCapexEquityM + initialDsraM;

  const minDscrCovenant = filed.minDscrFiled;
  const mandatoryPrepayDscr = filed.mandatoryPrepayDscrFiled;
  const pcvrFloor = filed.cashTrapPcvrFiled;
  const pcvrRedacted = Boolean(filed.pcvrFormulaRedacted);
  const equitySweepFloorM = filed.equitySweepFloorFiledM;
  const maxLtcCovenant = filed.maxLtcFiledPct;
  const ltcCovenantBreach = Boolean(maxLtcCovenant !== null && inp.ltcPct > maxLtcCovenant + 1e-9);
  const pg = filed.parentGuarantee;

  let begDebtM = principalM;
  let dsraBalM = initialDsraM;
  let unpaidInterestBalM = 0.0;
  let principalArrearsBalM = 0.0;

  let cumInterestPaidM = 0.0;
  let cumSchedPrinPaidM = 0.0;
  let cumSweepPrepayM = 0.0;
  let cumRenewalPrepayM = 0.0;
  let cumInterimHoldcoCallsM = 0.0;
  let cumEquityDistM = 0.0;
  let cumNewCashShortfallM = 0.0;
  let cumUnfundedOpexM = 0.0;
  let cumCfadsM = 0.0;
  let cumGaapEbitdaM = 0.0;
  let cumDsraDrawsM = 0.0;

  let firstCovenantBreachQ = null;
  let firstCashTrapQ = null;
  let firstPaymentShortfallQ = null;
  let dscrBreachQuarters = 0;
  let ordinaryFloorSweepQuarters = 0;
  let cashTrapQuarters = 0;
  let shortfallQuarters = 0;
  let consecBelowPrepayDscr = 0;

  let debtAtExpiryPreRenewalM = begDebtM;
  let debtAtContractExpiryM = begDebtM;
  let unpaidInterestAtExpiryM = 0.0;
  let dsraAtContractExpiryM = dsraBalM;
  let cumSweepAtExpiryM = 0.0;
  let renewalPrepayRequiredM = 0.0;
  let renewalCashFlowAppliedM = 0.0;
  let renewalResizingCallM = 0.0;
  let renewalReserveAppliedM = 0.0;
  let renewalPrepayInverseOrderM = 0.0;
  let renewalInverseHoldcoCallM = 0.0;
  let projectedTailDscrAtRenewal = null;

  let minOperatingDscr = null;
  let minTailDscr = null;
  const anchorDscrs = [];
  const tailDscrs = [];

  const schedule = [];

  for (let q = 1; q <= amortQ; q += 1) {
    const ratePct = effectiveAnnualRatePct(filed, inp.sofrPct, q);
    const qR = ratePct / 400.0;
    const interestM = begDebtM * qR;
    const prevTotalArrearsM = unpaidInterestBalM + principalArrearsBalM;

    let phase;
    let grossRevM;
    let defRevAmortM;
    let gaapEbitdaM;
    let cfadsM;
    if (q <= delayQ) {
      phase = "delay";
      grossRevM = 0.0;
      defRevAmortM = 0.0;
      gaapEbitdaM = 0.0;
      cfadsM = 0.0;
    } else if (q <= anchorEndQ) {
      phase = "anchor";
      grossRevM = anchorGrossRevQM;
      defRevAmortM = nonCashDefRevQM;
      gaapEbitdaM = grossRevM * ebitdaMargin;
      cfadsM = gaapEbitdaM - defRevAmortM;
    } else {
      phase = "tail";
      grossRevM = tailGrossRevQM;
      defRevAmortM = 0.0;
      gaapEbitdaM = grossRevM * ebitdaMargin;
      cfadsM = gaapEbitdaM;
    }

    const remQ = amortQ - q + 1;
    const unArrearedDebtM = Math.max(0.0, begDebtM - principalArrearsBalM);
    let regularAmortM;
    if (unArrearedDebtM <= 1e-12) {
      regularAmortM = 0.0;
    } else if (inp.amortProfile === "level_debt_service") {
      const adjLoanM = Math.max(0.0, principalM - cumSweepPrepayM - cumRenewalPrepayM);
      regularAmortM = q === amortQ ? unArrearedDebtM : Math.min(unArrearedDebtM, adjLoanM * levelFracs[q - 1]);
    } else {
      const adjAmortizableM = Math.max(0.0, amortizableM - cumSweepPrepayM - cumRenewalPrepayM);
      if (q < amortQ) {
        regularAmortM = Math.min(unArrearedDebtM, adjAmortizableM / amortQ);
      } else if (inp.amortProfile === "partial_balloon" && balloonTargetM > 1e-9) {
        regularAmortM = Math.min(unArrearedDebtM, adjAmortizableM / amortQ);
      } else {
        regularAmortM = unArrearedDebtM;
      }
    }

    const currentPeriodDsM = interestM + regularAmortM;
    const totalInterestDueM = interestM + unpaidInterestBalM;
    const totalPrincipalDueM = Math.min(begDebtM, regularAmortM + principalArrearsBalM);
    const totalObligationsDueM = totalInterestDueM + totalPrincipalDueM;

    const opDscr = currentPeriodDsM > 1e-9 ? (cfadsM / currentPeriodDsM) : null;

    const remAnchorQs = q <= anchorEndQ ? Math.max(0, anchorEndQ - Math.max(q, delayQ + 1) + 1) : 0;
    const remContractedRevM = remAnchorQs * anchorGrossRevQM;
    const illusRevToDebt = begDebtM > 1e-9 ? (remContractedRevM / begDebtM) : null;
    const pcvrTrap = (pcvrRedacted || pcvrFloor === null || illusRevToDebt === null)
      ? null
      : Boolean(illusRevToDebt < pcvrFloor - 1e-9);

    const dscrBreach = Boolean(minDscrCovenant !== null && opDscr !== null && opDscr < minDscrCovenant - 1e-9);

    if (
      mandatoryPrepayDscr !== null &&
      (minDscrCovenant === null || mandatoryPrepayDscr > minDscrCovenant + 1e-9) &&
      opDscr !== null &&
      opDscr < mandatoryPrepayDscr - 1e-9
    ) {
      consecBelowPrepayDscr += 1;
    } else {
      consecBelowPrepayDscr = 0;
    }
    const mandatoryPrepayDscrTriggered = consecBelowPrepayDscr >= 2;

    const proFormaPostSchedDebtM = Math.max(0.0, begDebtM - totalPrincipalDueM);
    const eqFloorSweep = Boolean(
      equitySweepFloorM !== null && proFormaPostSchedDebtM > equitySweepFloorM + 1e-9
    );
    const tailSweep = phase === "tail";
    const hasArrears = prevTotalArrearsM > 1e-9;

    const fullSweep = Boolean(
      inp.enableCashSweep &&
      proFormaPostSchedDebtM > 1e-9 &&
      (dscrBreach || mandatoryPrepayDscrTriggered || tailSweep || hasArrears)
    );
    const floorOnlySweep = Boolean(
      inp.enableCashSweep && !fullSweep && eqFloorSweep
    );
    const sweepActive = Boolean(fullSweep || floorOnlySweep);

    if (dscrBreach) {
      dscrBreachQuarters += 1;
      if (firstCovenantBreachQ === null) firstCovenantBreachQ = q;
    }
    if (eqFloorSweep && inp.enableCashSweep) {
      ordinaryFloorSweepQuarters += 1;
    }
    if (begDebtM > 1e-9 && (dscrBreach || mandatoryPrepayDscrTriggered || hasArrears)) {
      cashTrapQuarters += 1;
      if (firstCashTrapQ === null) firstCashTrapQ = q;
    }

    if (opDscr !== null) {
      if (minOperatingDscr === null || opDscr < minOperatingDscr) minOperatingDscr = opDscr;
      if (phase === "anchor") {
        anchorDscrs.push(opDscr);
      } else if (phase === "tail") {
        tailDscrs.push(opDscr);
        if (minTailDscr === null || opDscr < minTailDscr) minTailDscr = opDscr;
      }
    }

    let targetReserveM;
    if (inp.useFiledLiquidityReserve && facility.id === "crwv_ddtl_55") {
      if (proFormaPostSchedDebtM <= 1e-9) {
        targetReserveM = 0.0;
      } else if (remQ <= 4) {
        targetReserveM = (2.0 / 3.0) * currentPeriodDsM;
      } else {
        targetReserveM = Math.max(0.10 * proFormaPostSchedDebtM, 112.5);
      }
    } else {
      targetReserveM = proFormaPostSchedDebtM > 1e-9 ? initialDsraM : 0.0;
    }

    let dsraDrawM = 0.0;
    let interimHoldcoCallM = 0.0;
    let unfundedOpexM = 0.0;
    let newShortfallM = 0.0;
    let interestPaidM = 0.0;
    let schedPrinPaidM = 0.0;
    let sweepPrepayM = 0.0;
    let equityDistM = 0.0;

    if (cfadsM >= totalObligationsDueM) {
      interestPaidM = totalInterestDueM;
      unpaidInterestBalM = 0.0;
      schedPrinPaidM = totalPrincipalDueM;
      principalArrearsBalM = 0.0;
      const excessM = cfadsM - totalObligationsDueM;
      const debtAfterSchedM = Math.max(0.0, begDebtM - schedPrinPaidM);
      const dsraTopupM = debtAfterSchedM > 1e-9
        ? Math.min(excessM, Math.max(0.0, targetReserveM - dsraBalM))
        : 0.0;
      dsraBalM += dsraTopupM;
      const postDsraExcessM = excessM - dsraTopupM;
      if (fullSweep) {
        sweepPrepayM = Math.min(postDsraExcessM, debtAfterSchedM);
        equityDistM = postDsraExcessM - sweepPrepayM;
      } else if (floorOnlySweep && equitySweepFloorM !== null) {
        const sweepCapM = Math.max(0.0, debtAfterSchedM - equitySweepFloorM);
        sweepPrepayM = Math.min(postDsraExcessM, sweepCapM);
        equityDistM = postDsraExcessM - sweepPrepayM;
      } else {
        equityDistM = postDsraExcessM;
      }
    } else {
      const deficitM = totalObligationsDueM - cfadsM;
      dsraDrawM = Math.min(dsraBalM, deficitM);
      dsraBalM -= dsraDrawM;
      const unfundedGapM = Math.max(0.0, deficitM - dsraDrawM);

      if (pg === "unconditional" && unfundedGapM > 1e-9) {
        interimHoldcoCallM = unfundedGapM;
        const availForDsM = Math.max(0.0, cfadsM + dsraDrawM + interimHoldcoCallM);
        interestPaidM = Math.min(totalInterestDueM, availForDsM);
        unpaidInterestBalM = Math.max(0.0, totalInterestDueM - interestPaidM);
        schedPrinPaidM = Math.min(totalPrincipalDueM, Math.max(0.0, availForDsM - interestPaidM));
        principalArrearsBalM = Math.max(0.0, totalPrincipalDueM - schedPrinPaidM);
        newShortfallM = interimHoldcoCallM;
      } else {
        const availForDsM = Math.max(0.0, cfadsM + dsraDrawM);
        interestPaidM = Math.min(totalInterestDueM, availForDsM);
        unpaidInterestBalM = Math.max(0.0, totalInterestDueM - interestPaidM);
        schedPrinPaidM = Math.min(totalPrincipalDueM, Math.max(0.0, availForDsM - interestPaidM));
        principalArrearsBalM = Math.max(0.0, totalPrincipalDueM - schedPrinPaidM);
        const currTotalArrearsM = unpaidInterestBalM + principalArrearsBalM;
        unfundedOpexM = Math.max(0.0, -(cfadsM + dsraDrawM));
        newShortfallM = Math.max(0.0, (currTotalArrearsM - prevTotalArrearsM) + unfundedOpexM);
      }
    }

    if (newShortfallM > 1e-6) {
      shortfallQuarters += 1;
      if (firstPaymentShortfallQ === null) firstPaymentShortfallQ = q;
    }

    let endDebtM = Math.max(0.0, begDebtM - schedPrinPaidM - sweepPrepayM);
    cumSweepPrepayM += sweepPrepayM;
    cumInterimHoldcoCallsM += interimHoldcoCallM;
    cumUnfundedOpexM += unfundedOpexM;

    if (
      inp.useFiledLiquidityReserve &&
      facility.id === "crwv_ddtl_55" &&
      unpaidInterestBalM <= 1e-9 &&
      principalArrearsBalM <= 1e-9
    ) {
      const reqRes = (dVal) => {
        if (dVal <= 1e-9) return 0.0;
        if (remQ <= 4) return (2.0 / 3.0) * currentPeriodDsM;
        return Math.max(0.10 * dVal, 112.5);
      };

      if (fullSweep && endDebtM > 1e-9) {
        if (remQ > 4 && endDebtM > 1125.0 + 1e-9) {
          const xFp = Math.max(0.0, (dsraBalM - 0.10 * endDebtM) / 0.9);
          const x1 = Math.min(xFp, Math.max(0.0, endDebtM - 1125.0));
          if (x1 > 1e-9) {
            dsraBalM -= x1;
            sweepPrepayM += x1;
            cumSweepPrepayM += x1;
            endDebtM = Math.max(0.0, endDebtM - x1);
          }
        }
        if (endDebtM > 1e-9) {
          if (dsraBalM >= endDebtM - 1e-9) {
            const x2 = endDebtM;
            dsraBalM = Math.max(0.0, dsraBalM - x2);
            sweepPrepayM += x2;
            cumSweepPrepayM += x2;
            endDebtM = 0.0;
          } else {
            const reqNow = reqRes(endDebtM);
            if (dsraBalM > reqNow + 1e-9) {
              const x2 = Math.min(dsraBalM - reqNow, endDebtM);
              dsraBalM -= x2;
              sweepPrepayM += x2;
              cumSweepPrepayM += x2;
              endDebtM = Math.max(0.0, endDebtM - x2);
            }
          }
        }
        if (endDebtM <= 1e-9 && dsraBalM > 1e-9) {
          equityDistM += dsraBalM;
          dsraBalM = 0.0;
        }
      } else if (floorOnlySweep && equitySweepFloorM !== null && endDebtM > equitySweepFloorM + 1e-9) {
        const xFp = remQ > 4
          ? Math.max(0.0, (dsraBalM - 0.10 * endDebtM) / 0.9)
          : Math.max(0.0, dsraBalM - reqRes(endDebtM));
        const roomToFloor = Math.max(0.0, endDebtM - equitySweepFloorM);
        const extraSwM = Math.min(xFp, roomToFloor);
        if (extraSwM > 1e-9) {
          dsraBalM = Math.max(0.0, dsraBalM - extraSwM);
          sweepPrepayM += extraSwM;
          cumSweepPrepayM += extraSwM;
          endDebtM = Math.max(0.0, endDebtM - extraSwM);
        }
        if (endDebtM <= equitySweepFloorM + 1e-9) {
          const reqAtFloor = reqRes(endDebtM);
          if (dsraBalM > reqAtFloor + 1e-9) {
            const remRel = dsraBalM - reqAtFloor;
            dsraBalM = reqAtFloor;
            equityDistM += remRel;
          }
        }
      } else {
        const reqNow = reqRes(endDebtM);
        if (dsraBalM > reqNow + 1e-9) {
          const releaseM = dsraBalM - reqNow;
          dsraBalM = reqNow;
          equityDistM += releaseM;
        }
      }
    }

    let renewalPrepayThisQM = 0.0;
    if (q === anchorEndQ) {
      debtAtExpiryPreRenewalM = endDebtM;
      unpaidInterestAtExpiryM = unpaidInterestBalM;
      dsraAtContractExpiryM = dsraBalM;
      cumSweepAtExpiryM = cumSweepPrepayM;

      if (facility.id === "crwv_ddtl_55" && tailQ > 0 && endDebtM > 1e-9) {
        const tailCfadsQM = tailGrossRevQM * ebitdaMargin;
        const peakTailDsQM = computeContractualTailPeakDs(
          endDebtM, inp.amortProfile, balloonTargetM, amortizableM,
          principalM, cumSweepPrepayM, amortQ, tailStartQ, filed, inp.sofrPct, levelFracs
        );
        if (peakTailDsQM > 1e-9) {
          projectedTailDscrAtRenewal = tailCfadsQM / peakTailDsQM;
          const targetDscr = Number(filed.mandatoryPrepayDscrFiled || 1.35);
          const targetDsM = tailCfadsQM / targetDscr;
          if (peakTailDsQM > targetDsM + 1e-6) {
            const neededM = solveRenewalPrepayBisect(
              (p) => computeContractualTailPeakDs(
                Math.max(0.0, endDebtM - p), inp.amortProfile, balloonTargetM, amortizableM,
                principalM, cumSweepPrepayM + p, amortQ, tailStartQ, filed, inp.sofrPct, levelFracs
              ),
              endDebtM,
              targetDsM
            );
            const neededInvM = solveRenewalPrepayBisect(
              (p) => computeInverseOrderTailPeakDs(
                endDebtM, p, inp.amortProfile, balloonTargetM, amortizableM,
                principalM, cumSweepPrepayM, amortQ, tailStartQ, filed, inp.sofrPct, levelFracs
              ),
              endDebtM,
              targetDsM
            );
            renewalPrepayInverseOrderM = neededInvM;
            const invPostDebtM = Math.max(0.0, endDebtM - neededInvM);
            const invPostReqM = (inp.useFiledLiquidityReserve && invPostDebtM > 1e-9)
              ? (remQ > 4 ? Math.max(0.10 * invPostDebtM, 112.5) : (2.0 / 3.0) * currentPeriodDsM)
              : (invPostDebtM <= 1e-9 ? 0.0 : targetReserveM);
            const invExcessResM = Math.max(0.0, dsraBalM - invPostReqM);
            renewalInverseHoldcoCallM = Math.max(0.0, neededInvM - equityDistM - invExcessResM);

            if (neededM > 1e-6) {
              renewalPrepayRequiredM = neededM;
              renewalCashFlowAppliedM = Math.min(neededM, equityDistM);
              equityDistM -= renewalCashFlowAppliedM;
              const remAfterCfM = neededM - renewalCashFlowAppliedM;
              const postResizeDebtM = Math.max(0.0, endDebtM - neededM);
              const postResizeReqM = (inp.useFiledLiquidityReserve && postResizeDebtM > 1e-9)
                ? (remQ > 4 ? Math.max(0.10 * postResizeDebtM, 112.5) : (2.0 / 3.0) * currentPeriodDsM)
                : (postResizeDebtM <= 1e-9 ? 0.0 : targetReserveM);
              const excessResM = Math.max(0.0, dsraBalM - postResizeReqM);
              renewalReserveAppliedM = Math.min(remAfterCfM, excessResM);
              dsraBalM -= renewalReserveAppliedM;
              renewalResizingCallM = Math.max(0.0, remAfterCfM - renewalReserveAppliedM);
              renewalPrepayThisQM = neededM;
              endDebtM = postResizeDebtM;
              cumRenewalPrepayM += neededM;
            }
          }
        }
      }

      debtAtContractExpiryM = endDebtM;
    }

    if (endDebtM <= 1e-9 && unpaidInterestBalM <= 1e-9 && principalArrearsBalM <= 1e-9 && dsraBalM > 1e-9) {
      equityDistM += dsraBalM;
      dsraBalM = 0.0;
    }

    const inServiceYrs = Math.max(0.0, (q - delayQ) / 4.0);
    const calendarYrs = q / 4.0;
    const gaapNbvM = grossCapexM * Math.max(0.0, 1.0 - inServiceYrs / Number(filed.gaapUsefulLifeYrs));
    const econNbvM = grossCapexM * Math.max(0.0, 1.0 - calendarYrs / inp.siliconEconomicLifeYrs);
    const liqValM = econNbvM * (1.0 - inp.secondaryMarketHaircutPct / 100.0);

    cumInterestPaidM += interestPaidM;
    cumSchedPrinPaidM += schedPrinPaidM;
    cumEquityDistM += equityDistM;
    cumNewCashShortfallM += newShortfallM;
    cumCfadsM += cfadsM;
    cumGaapEbitdaM += gaapEbitdaM;
    cumDsraDrawsM += dsraDrawM;

    schedule.push({
      quarter: q,
      year: roundHalfAway(q / 4.0, 2),
      phase,
      ratePct: roundHalfAway(ratePct, 2),
      begDebtM: roundHalfAway(begDebtM, 2),
      grossRevM: roundHalfAway(grossRevM, 2),
      deferredRevAmortM: roundHalfAway(defRevAmortM, 2),
      gaapEbitdaM: roundHalfAway(gaapEbitdaM, 2),
      cfadsM: roundHalfAway(cfadsM, 2),
      interestDueM: roundHalfAway(totalInterestDueM, 2),
      schedPrinDueM: roundHalfAway(totalPrincipalDueM, 2),
      opDebtServiceM: roundHalfAway(currentPeriodDsM, 2),
      operatingDscr: opDscr !== null ? roundHalfAway(opDscr, 2) : null,
      illustrativeContractRevToDebt: illusRevToDebt !== null ? roundHalfAway(illusRevToDebt, 2) : null,
      dsraDrawM: roundHalfAway(dsraDrawM, 2),
      dsraBalM: roundHalfAway(dsraBalM, 2),
      sweepPrepayM: roundHalfAway(sweepPrepayM, 2),
      renewalPrepayM: roundHalfAway(renewalPrepayThisQM, 2),
      interimHoldcoCallM: roundHalfAway(interimHoldcoCallM, 2),
      renewalHoldcoCallM: roundHalfAway(q === anchorEndQ ? renewalResizingCallM : 0.0, 2),
      equityDistM: roundHalfAway(equityDistM, 2),
      newShortfallM: roundHalfAway(newShortfallM, 2),
      unpaidInterestBalM: roundHalfAway(unpaidInterestBalM, 2),
      principalArrearsBalM: roundHalfAway(principalArrearsBalM, 2),
      endDebtM: roundHalfAway(endDebtM, 2),
      gaapNbvM: roundHalfAway(gaapNbvM, 2),
      econNbvM: roundHalfAway(econNbvM, 2),
      liquidationValM: roundHalfAway(liqValM, 2),
      dscrBreach,
      pcvrTrap,
      sweepActive,
    });
    begDebtM = endDebtM;
  }

  const horizonYrs = amortQ / 4.0;
  const expiryYrs = anchorEndQ / 4.0;
  const expiryInServiceYrs = Math.max(0.0, (anchorEndQ - delayQ) / 4.0);
  const horizonInServiceYrs = Math.max(0.0, (amortQ - delayQ) / 4.0);

  const gaapNbvExpiryM = grossCapexM * Math.max(0.0, 1.0 - expiryInServiceYrs / Number(filed.gaapUsefulLifeYrs));
  const econNbvExpiryM = grossCapexM * Math.max(0.0, 1.0 - expiryYrs / inp.siliconEconomicLifeYrs);
  const liqValExpiryM = econNbvExpiryM * (1.0 - inp.secondaryMarketHaircutPct / 100.0);

  const gaapNbvMatM = grossCapexM * Math.max(0.0, 1.0 - horizonInServiceYrs / Number(filed.gaapUsefulLifeYrs));
  const econNbvMatM = grossCapexM * Math.max(0.0, 1.0 - horizonYrs / inp.siliconEconomicLifeYrs);
  const liqValMatM = econNbvMatM * (1.0 - inp.secondaryMarketHaircutPct / 100.0);

  const remainingDebtMatM = begDebtM;
  const unpaidClaimM = remainingDebtMatM + unpaidInterestBalM;
  const dsraAppliedM = Math.min(unpaidClaimM, dsraBalM);
  const siliconRecoveryM = Math.min(Math.max(0.0, unpaidClaimM - dsraAppliedM), liqValMatM);
  const collateralRecoveryM = dsraAppliedM + siliconRecoveryM;
  const grossShortfallAfterCollateralM = Math.max(0.0, unpaidClaimM - collateralRecoveryM);

  const remarketingActive = Boolean(pg === "limited_remarketing" && inp.irenTrancheTerminated);
  let maturityHoldcoCallM;
  let spvLenderLossM;
  let lossBearer;
  if (pg === "unconditional" || remarketingActive) {
    maturityHoldcoCallM = grossShortfallAfterCollateralM;
    spvLenderLossM = 0.0;
    lossBearer = pg === "unconditional" ? "HoldCo Parent Guarantee" : "Parent Remarketing Guarantee (Tranche Terminated)";
  } else if (pg === "corporate_all_assets") {
    maturityHoldcoCallM = grossShortfallAfterCollateralM;
    spvLenderLossM = 0.0;
    lossBearer = "Corporate All-Assets Borrowers";
  } else {
    maturityHoldcoCallM = 0.0;
    spvLenderLossM = grossShortfallAfterCollateralM;
    lossBearer = "SPV Lenders (Non-Recourse)";
  }

  const totalHoldcoCallsM = cumInterimHoldcoCallsM + renewalResizingCallM + maturityHoldcoCallM;

  const expiryClaimM = debtAtExpiryPreRenewalM + unpaidInterestAtExpiryM;
  const expiryDsraAppliedM = Math.min(expiryClaimM, dsraAtContractExpiryM);
  const expirySiliconRecM = Math.min(Math.max(0.0, expiryClaimM - expiryDsraAppliedM), liqValExpiryM);
  const expiryCollateralRecM = expiryDsraAppliedM + expirySiliconRecM;
  const expiryCushionM = (dsraAtContractExpiryM + liqValExpiryM) - expiryClaimM;
  const expiryShortfallM = Math.max(0.0, expiryClaimM - expiryCollateralRecM);
  const expirySpvRecoveryPct = expiryClaimM > 1e-9 ? (100.0 * expiryCollateralRecM / expiryClaimM) : 100.0;
  let expiryHoldcoCallM;
  let expirySpvLossM;
  if (pg === "unconditional" || pg === "corporate_all_assets" || remarketingActive) {
    expiryHoldcoCallM = expiryShortfallM;
    expirySpvLossM = 0.0;
  } else {
    expiryHoldcoCallM = 0.0;
    expirySpvLossM = expiryShortfallM;
  }

  const contractualPeakTailDsM = computeContractualTailPeakDs(
    debtAtExpiryPreRenewalM,
    inp.amortProfile,
    balloonTargetM,
    amortizableM,
    principalM,
    cumSweepAtExpiryM,
    amortQ,
    tailStartQ,
    filed,
    inp.sofrPct,
    levelFracs
  );
  const denomGpuQM = (gpuCount * (inp.tailUtilPct / 100.0) * HOURS_PER_QUARTER * ebitdaMargin) / 1_000_000.0;
  let beTailRate100x = null;
  let beTailRateCov = null;
  let beTailStatus = "no_tail";
  if (tailQ === 0) {
    beTailStatus = "no_tail";
  } else if (contractualPeakTailDsM <= 1e-9) {
    beTailStatus = "debt_paid_off";
  } else if (denomGpuQM > 1e-9) {
    beTailRate100x = contractualPeakTailDsM / denomGpuQM;
    beTailRateCov = minDscrCovenant !== null ? ((contractualPeakTailDsM * minDscrCovenant) / denomGpuQM) : null;
    beTailStatus = "ok";
  }

  const beResalePctCapexExpiry = grossCapexM > 1e-9
    ? (100.0 * Math.max(0.0, expiryClaimM - dsraAtContractExpiryM) / grossCapexM)
    : 0.0;

  const residualEquityValueM = Math.max(0.0, (dsraBalM - dsraAppliedM) + (liqValMatM - siliconRecoveryM));
  const totalEquityInflowsM = cumEquityDistM + residualEquityValueM;
  const totalEquityInvestedM = totalSponsorEquityM + totalHoldcoCallsM;
  const netEquityProfitM = totalEquityInflowsM - totalEquityInvestedM;
  let equityMoic = null;
  let equityMoicStatus = "zero_sponsor_equity";
  if (totalEquityInvestedM > 1e-9) {
    equityMoic = totalEquityInflowsM / totalEquityInvestedM;
    equityMoicStatus = "ok";
  }

  const spvLoss2dp = roundHalfAway(spvLenderLossM, 2);
  const calls2dp = roundHalfAway(totalHoldcoCallsM, 2);
  const renReq2dp = roundHalfAway(renewalPrepayRequiredM, 2);
  let stressStatus;
  let stressLabel;
  if (spvLenderLossM > 1e-3) {
    stressStatus = "spv_lender_loss";
    stressLabel = `SPV Lender Loss ($${roundHalfAway(spvLoss2dp, 1).toFixed(1)}M)`;
  } else if (totalHoldcoCallsM > 1e-3) {
    if (pg === "corporate_all_assets") {
      stressStatus = "corporate_refi_shortfall";
      stressLabel = `Corporate Refi Gap ($${roundHalfAway(calls2dp, 1).toFixed(1)}M)`;
    } else {
      stressStatus = "holdco_guarantee_call";
      stressLabel = `HoldCo Guarantee Call ($${roundHalfAway(calls2dp, 1).toFixed(1)}M)`;
    }
  } else if (firstPaymentShortfallQ !== null) {
    stressStatus = "payment_shortfall";
    stressLabel = `Debt Service Shortfall (Q${firstPaymentShortfallQ})`;
  } else if (ltcCovenantBreach) {
    stressStatus = "ltc_breach";
    const capWord = filed.maxLtcCapType === "draw_date_cap" ? "Draw Cap" : "LTC Covenant";
    stressLabel = `${capWord} Breach (>${Number(maxLtcCovenant).toFixed(0)}%)`;
  } else if (firstCovenantBreachQ !== null) {
    stressStatus = "dscr_event_of_default";
    stressLabel = `DSCR Event of Default (Q${firstCovenantBreachQ})`;
  } else if (renewalPrepayRequiredM > 1e-3) {
    stressStatus = "renewal_prepay_triggered";
    stressLabel = `Renewal Prepay Triggered ($${roundHalfAway(renReq2dp, 1).toFixed(1)}M)`;
  } else if (firstCashTrapQ !== null) {
    stressStatus = "cash_trap";
    stressLabel = `Cash Trap / Sweep Active (Q${firstCashTrapQ})`;
  } else if (ordinaryFloorSweepQuarters > 0) {
    stressStatus = "performing";
    stressLabel = "Performing (Min. DDTL Sweep)";
  } else {
    stressStatus = "performing";
    stressLabel = "Performing (Full Paydown)";
  }

  const avgAnchorDscr = anchorDscrs.length ? (anchorDscrs.reduce((a, b) => a + b, 0) / anchorDscrs.length) : null;
  const avgTailDscr = tailDscrs.length ? (tailDscrs.reduce((a, b) => a + b, 0) / tailDscrs.length) : null;
  const standaloneMatRecoveryPct = unpaidClaimM > 1e-9 ? (100.0 * collateralRecoveryM / unpaidClaimM) : 100.0;
  const totalPrincipalRepaidM = cumSchedPrinPaidM + cumSweepPrepayM + cumRenewalPrepayM;

  const bdcCliff = extractBdcCliffBenchmark(bdcDoc);

  return {
    modelVersion: "1.4",
    facility: {
      id: facility.id,
      dealId: facility.dealId,
      ticker: facility.ticker,
      shortLabel: facility.shortLabel,
      issuer: facility.issuer,
      filed,
    },
    inputs: inp,
    sizing: {
      principalM: roundHalfAway(principalM, 2),
      grossCapexM: roundHalfAway(grossCapexM, 2),
      customerPrepaymentM: roundHalfAway(customerPrepayM, 2),
      cumDeferredRevAmortM: roundHalfAway(cumDefRevAmortM, 2),
      uncreditedPrepaymentLiabilityM: roundHalfAway(uncreditedPrepayLiabilityM, 2),
      prepaymentCapBound: prepayCapBound,
      sponsorCapexEquityM: roundHalfAway(sponsorCapexEquityM, 2),
      initialDsraM: roundHalfAway(initialDsraM, 2),
      totalSponsorEquityM: roundHalfAway(totalSponsorEquityM, 2),
      gpuCount: roundHalfUpInt(gpuCount),
      q1EffectiveRatePct: roundHalfAway(q1RatePct, 2),
      anchorGrossRevPerQtrM: roundHalfAway(anchorGrossRevQM, 2),
      nonCashDefRevPerQtrM: roundHalfAway(nonCashDefRevQM, 2),
      tailRatePerGpuHr: roundHalfAway(tailRatePerGpuHr, 2),
      tailGrossRevPerQtrM: roundHalfAway(tailGrossRevQM, 2),
      activeAnchorQuarters: activeAnchorQ,
      tailQuarters: tailQ,
      anchorEndQuarter: anchorEndQ,
      ltcCovenantBreach,
    },
    waterfallSummary: {
      stressStatus,
      stressLabel,
      lossBearer,
      avgAnchorDscr: avgAnchorDscr !== null ? roundHalfAway(avgAnchorDscr, 2) : null,
      avgTailDscr: avgTailDscr !== null ? roundHalfAway(avgTailDscr, 2) : null,
      minOperatingDscr: minOperatingDscr !== null ? roundHalfAway(minOperatingDscr, 2) : null,
      minTailDscr: minTailDscr !== null ? roundHalfAway(minTailDscr, 2) : null,
      firstCashTrapQuarter: firstCashTrapQ,
      firstCovenantBreachQuarter: firstCovenantBreachQ,
      firstPaymentShortfallQuarter: firstPaymentShortfallQ,
      ordinaryFloorSweepQuarters,
      cashTrapQuarters,
      dscrBreachQuarters,
      shortfallQuarters,
      cumGaapEbitdaM: roundHalfAway(cumGaapEbitdaM, 2),
      cumCfadsM: roundHalfAway(cumCfadsM, 2),
      cumInterestPaidM: roundHalfAway(cumInterestPaidM, 2),
      endingUnpaidInterestM: roundHalfAway(unpaidInterestBalM, 2),
      endingPrincipalArrearsM: roundHalfAway(principalArrearsBalM, 2),
      cumSchedPrincipalPaidM: roundHalfAway(cumSchedPrinPaidM, 2),
      cumSweepPrepayM: roundHalfAway(cumSweepPrepayM, 2),
      cumRenewalPrepayM: roundHalfAway(cumRenewalPrepayM, 2),
      totalPrincipalRepaidM: roundHalfAway(totalPrincipalRepaidM, 2),
      remainingDebtAtMaturityM: roundHalfAway(remainingDebtMatM, 2),
      cumEquityDistM: roundHalfAway(cumEquityDistM, 2),
      cumDsraDrawsM: roundHalfAway(cumDsraDrawsM, 2),
      endingDsraBalM: roundHalfAway(dsraBalM, 2),
      cumNewCashShortfallM: roundHalfAway(cumNewCashShortfallM, 2),
      cumUnfundedOpexM: roundHalfAway(cumUnfundedOpexM, 2),
      cumInterimHoldcoCallsM: roundHalfAway(cumInterimHoldcoCallsM, 2),
      renewalResizingCallM: roundHalfAway(renewalResizingCallM, 2),
      maturityHoldcoCallM: roundHalfAway(maturityHoldcoCallM, 2),
      totalHoldcoCallsM: roundHalfAway(totalHoldcoCallsM, 2),
      netEquityProfitM: roundHalfAway(netEquityProfitM, 2),
      equityMoic: equityMoic !== null ? roundHalfAway(equityMoic, 2) : null,
      equityMoicStatus,
    },
    contractExpirySnapshot: {
      expiryQuarter: anchorEndQ,
      expiryYears: roundHalfAway(expiryYrs, 2),
      debtAtExpiryPreRenewalM: roundHalfAway(debtAtExpiryPreRenewalM, 2),
      debtAtExpiryM: roundHalfAway(debtAtContractExpiryM, 2),
      unpaidInterestAtExpiryM: roundHalfAway(unpaidInterestAtExpiryM, 2),
      totalClaimAtExpiryM: roundHalfAway(expiryClaimM, 2),
      debtAtExpiryPctPrincipal: principalM > 1e-9 ? roundHalfAway(100.0 * debtAtExpiryPreRenewalM / principalM, 1) : 0.0,
      dsraAtExpiryM: roundHalfAway(dsraAtContractExpiryM, 2),
      gaapNbvAtExpiryM: roundHalfAway(gaapNbvExpiryM, 2),
      econNbvAtExpiryM: roundHalfAway(econNbvExpiryM, 2),
      liquidationValAtExpiryM: roundHalfAway(liqValExpiryM, 2),
      gaapVsLiqGapM: roundHalfAway(gaapNbvExpiryM - liqValExpiryM, 2),
      expiryCollateralCushionM: roundHalfAway(expiryCushionM, 2),
      walkAwayCollateralRecM: roundHalfAway(expiryCollateralRecM, 2),
      walkAwayHoldcoCallM: roundHalfAway(expiryHoldcoCallM, 2),
      walkAwaySpvLossM: roundHalfAway(expirySpvLossM, 2),
      walkAwaySpvRecoveryPct: roundHalfAway(expirySpvRecoveryPct, 1),
      projectedTailDscrAtRenewal: projectedTailDscrAtRenewal !== null ? roundHalfAway(projectedTailDscrAtRenewal, 2) : null,
      renewalPrepayRequiredM: roundHalfAway(renewalPrepayRequiredM, 2),
      renewalCashFlowAppliedM: roundHalfAway(renewalCashFlowAppliedM, 2),
      renewalReserveAppliedM: roundHalfAway(renewalReserveAppliedM, 2),
      renewalResizingCallM: roundHalfAway(renewalResizingCallM, 2),
      renewalPrepayInverseOrderM: roundHalfAway(renewalPrepayInverseOrderM, 2),
      renewalInverseHoldcoCallM: roundHalfAway(renewalInverseHoldcoCallM, 2),
      breakevenResalePctCapex: roundHalfAway(beResalePctCapexExpiry, 1),
    },
    maturityRecovery: {
      horizonQuarters: amortQ,
      horizonYears: roundHalfAway(horizonYrs, 2),
      unpaidClaimM: roundHalfAway(unpaidClaimM, 2),
      dsraAppliedM: roundHalfAway(dsraAppliedM, 2),
      gaapNbvAtMaturityM: roundHalfAway(gaapNbvMatM, 2),
      econNbvAtMaturityM: roundHalfAway(econNbvMatM, 2),
      liquidationValAtMaturityM: roundHalfAway(liqValMatM, 2),
      siliconRecoveryM: roundHalfAway(siliconRecoveryM, 2),
      collateralRecoveryM: roundHalfAway(collateralRecoveryM, 2),
      holdcoGuaranteeCallM: roundHalfAway(maturityHoldcoCallM, 2),
      totalHoldcoCallsM: roundHalfAway(totalHoldcoCallsM, 2),
      spvLenderLossM: roundHalfAway(spvLenderLossM, 2),
      standaloneRecoveryPct: roundHalfAway(standaloneMatRecoveryPct, 1),
      contractualPeakTailDsM: roundHalfAway(contractualPeakTailDsM, 2),
      breakevenTailStatus: beTailStatus,
      breakevenTailRate100x: beTailRate100x !== null ? roundHalfAway(beTailRate100x, 2) : null,
      breakevenTailRateCovenant: beTailRateCov !== null ? roundHalfAway(beTailRateCov, 2) : null,
    },
    bdcBenchmark: bdcCliff,
    schedule,
  };
}

function comparisonRowFromResult(res, rowBasis) {
  const f = res.facility.filed;
  const s = res.sizing;
  const w = res.waterfallSummary;
  const e = res.contractExpirySnapshot;
  const m = res.maturityRecovery;
  return {
    facilityId: res.facility.id,
    shortLabel: res.facility.shortLabel,
    ticker: res.facility.ticker,
    rowBasis,
    principalM: s.principalM,
    q1RatePct: s.q1EffectiveRatePct,
    parentGuarantee: f.parentGuarantee,
    parentGuaranteeLabel: f.parentGuaranteeLabel,
    minDscrFiled: f.minDscrFiled,
    disclosureStatus: f.disclosureStatus,
    tailQuarters: s.tailQuarters,
    debtAtExpiryM: e.debtAtExpiryPreRenewalM,
    totalClaimAtExpiryM: e.totalClaimAtExpiryM,
    debtAtExpiryPctPrincipal: e.debtAtExpiryPctPrincipal,
    walkAwaySpvRecoveryPct: e.walkAwaySpvRecoveryPct,
    walkAwayHoldcoCallM: e.walkAwayHoldcoCallM,
    walkAwaySpvLossM: e.walkAwaySpvLossM,
    minTailDscr: w.minTailDscr,
    remainingDebtAtMaturityM: w.remainingDebtAtMaturityM,
    totalHoldcoCallsM: m.totalHoldcoCallsM,
    spvLenderLossM: m.spvLenderLossM,
    breakevenTailRate100x: m.breakevenTailRate100x,
    stressStatus: w.stressStatus,
    stressLabel: w.stressLabel,
  };
}

export function runFacilityComparison(dealsDoc = null, bdcDoc = null, overrideInputs = null, activeResult = null) {
  const macroKeys = ["sofrPct", "tailRateHaircutPct", "tailUtilPct", "energizationDelayQuarters", "siliconEconomicLifeYrs", "secondaryMarketHaircutPct"];
  const activeFid = (activeResult && activeResult.facility)
    ? activeResult.facility.id
    : (overrideInputs && overrideInputs.facilityId ? overrideInputs.facilityId : null);
  const rows = [];
  for (const fid of FACILITY_ORDER) {
    if (activeResult && fid === activeFid) {
      rows.push(comparisonRowFromResult(activeResult, "active_scenario"));
      continue;
    }
    if (!activeResult && overrideInputs && fid === activeFid) {
      const res = computeGpuSpvModel(dealsDoc, bdcDoc, overrideInputs);
      rows.push(comparisonRowFromResult(res, "active_scenario"));
      continue;
    }
    const patch = { facilityId: fid };
    if (overrideInputs) {
      for (const k of macroKeys) {
        if (overrideInputs[k] !== undefined && overrideInputs[k] !== null) {
          patch[k] = overrideInputs[k];
        }
      }
    }
    const res = computeGpuSpvModel(dealsDoc, bdcDoc, patch);
    rows.push(comparisonRowFromResult(res, "defaults_plus_macro"));
  }
  return rows;
}

export function buildResidualSensitivityGrid(dealsDoc = null, bdcDoc = null, baseInputs = null) {
  const haircuts = [0.0, 30.0, 50.0, 70.0];
  const lives = [3.0, 4.0, 5.0, 6.0];
  const cells = [];
  for (const hc of haircuts) {
    for (const life of lives) {
      const merged = { ...(baseInputs || {}), tailRateHaircutPct: hc, siliconEconomicLifeYrs: life };
      const res = computeGpuSpvModel(dealsDoc, bdcDoc, merged);
      cells.push({
        tailRateHaircutPct: hc,
        siliconEconomicLifeYrs: life,
        minTailDscr: res.waterfallSummary.minTailDscr,
        walkAwaySpvRecoveryPct: res.contractExpirySnapshot.walkAwaySpvRecoveryPct,
        walkAwayHoldcoCallM: res.contractExpirySnapshot.walkAwayHoldcoCallM,
        walkAwaySpvLossM: res.contractExpirySnapshot.walkAwaySpvLossM,
        totalHoldcoCallsM: res.maturityRecovery.totalHoldcoCallsM,
        spvLenderLossM: res.maturityRecovery.spvLenderLossM,
        stressStatus: res.waterfallSummary.stressStatus,
      });
    }
  }
  return cells;
}

function csvCell(v) {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "True" : "False";
  const s = String(v);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function scheduleToCsv(result) {
  const cols = [
    "quarter", "year", "phase", "ratePct", "begDebtM", "grossRevM",
    "deferredRevAmortM", "gaapEbitdaM", "cfadsM", "interestDueM",
    "schedPrinDueM", "opDebtServiceM", "operatingDscr", "illustrativeContractRevToDebt",
    "dsraDrawM", "dsraBalM", "sweepPrepayM", "renewalPrepayM", "interimHoldcoCallM", "renewalHoldcoCallM",
    "equityDistM", "newShortfallM", "unpaidInterestBalM", "principalArrearsBalM",
    "endDebtM", "gaapNbvM", "econNbvM", "liquidationValM",
    "dscrBreach", "pcvrTrap", "sweepActive",
  ];
  const lines = [cols.join(",")];
  for (const row of result.schedule) {
    lines.push(cols.map((c) => csvCell(row[c])).join(","));
  }
  return `${lines.join("\n")}\n`;
}

export function comparisonToCsv(rows) {
  const cols = [
    "facilityId", "shortLabel", "ticker", "rowBasis", "principalM", "q1RatePct",
    "parentGuarantee", "minDscrFiled", "disclosureStatus", "tailQuarters",
    "debtAtExpiryM", "totalClaimAtExpiryM", "debtAtExpiryPctPrincipal",
    "walkAwaySpvRecoveryPct", "walkAwayHoldcoCallM", "walkAwaySpvLossM",
    "minTailDscr", "remainingDebtAtMaturityM", "totalHoldcoCallsM",
    "spvLenderLossM", "breakevenTailRate100x", "stressStatus",
  ];
  const lines = [cols.join(",")];
  for (const row of rows) {
    lines.push(cols.map((c) => csvCell(row[c])).join(","));
  }
  return `${lines.join("\n")}\n`;
}
