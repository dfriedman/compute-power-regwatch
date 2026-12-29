import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeAepOhioFloorMw,
  computeAllJurisdictionsComparison,
  computeHedgeSensitivityCurve,
  computeJurisdictionStressTest,
  computeNeocloudHedgeSimulation,
  computeRevolverCarryComparison,
} from "../js/calculator.js";
import {
  computeAllIssuersSqueezeTable,
  computeBondYtmPct,
  computePoweredShellModel,
  deriveCreditTapeBenchmarks,
} from "../js/powered_shell_model.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "data");

test("Dominion Virginia PUR-2025-00058 collateral & MAC downgrade shock", () => {
  // 100 MW at PF=1.0 -> 100 MVA -> $150M Non-IG, $45M IG, +$105M downgrade shock
  const nonIg = computeJurisdictionStressTest({
    jurisdiction: "va_dominion",
    mw: 100,
    powerFactor: 1.0,
    creditProfile: "non_ig",
  });
  assert.equal(nonIg.collateralUsd, 150_000_000);
  assert.equal(nonIg.collateralIgUsd, 45_000_000);
  assert.equal(nonIg.downgradeShockUsd, 0);
  assert.equal(nonIg.termYears, 14);
  assert.equal(nonIg.minFloorPct, 0.725);

  const ig = computeJurisdictionStressTest({
    jurisdiction: "va_dominion",
    mw: 100,
    powerFactor: 1.0,
    creditProfile: "ig",
  });
  assert.equal(ig.collateralUsd, 45_000_000);
  assert.equal(ig.downgradeShockUsd, 105_000_000);
});

test("ERCOT 16 TAC §25.194 max($50k/MW, upgrades) + cash CIAC + 20% withdrawal drawdown", () => {
  const lowUpgrades = computeJurisdictionStressTest({
    jurisdiction: "tx_ercot",
    mw: 200,
    ercotUpgradesM: 6,
    ercotCiacM: 0,
  });
  // max($50k * 200 = $10M, $6M) = $10M; 20% drawdown = $2M
  assert.equal(lowUpgrades.collateralUsd, 10_000_000);
  assert.equal(lowUpgrades.exitExposureUsd, 2_000_000);

  const highUpgrades = computeJurisdictionStressTest({
    jurisdiction: "tx_ercot",
    mw: 200,
    ercotUpgradesM: 80,
    ercotCiacM: 12,
  });
  // max($10M, $80M) + $12M CIAC = $92M; exit = 20% of $80M ($16M) + $12M CIAC = $28M
  assert.equal(highUpgrades.collateralUsd, 92_000_000);
  assert.equal(highUpgrades.exitExposureUsd, 28_000_000);
});

test("AEP Ohio Schedule DCT Sheet 223-4 exact piecewise floor & affiliated stacking", () => {
  assert.equal(computeAepOhioFloorMw(20), 0);
  assert.equal(computeAepOhioFloorMw(25), 15);
  assert.equal(computeAepOhioFloorMw(50), 36.25); // 72.5%
  assert.equal(computeAepOhioFloorMw(75), 57.5);
  assert.equal(computeAepOhioFloorMw(100), 82.5);
  assert.equal(computeAepOhioFloorMw(200), 170); // 85% cap

  const stacked = computeJurisdictionStressTest({
    jurisdiction: "oh_aep",
    mw: 100,
    ohioAffiliatedSites: 2,
  });
  assert.equal(stacked.minBillingMw, 82.5);
  assert.equal(stacked.stackingPenaltyMw, 10); // 82.5 - (2 * 36.25) = +10 MW
  // 50% of 8-yr post-ramp minimum charges: 0.5 * (82.5 * 8760 * 65 * 8) = $187,902,000
  assert.equal(stacked.collateralUsd, stacked.nominalMinCommitmentUsd * 0.5);

  // BBB-/Baa3 IG profile is NOT exempt in Ohio without A-/A3 + >10x liquidity
  const bbbIg = computeJurisdictionStressTest({
    jurisdiction: "oh_aep",
    mw: 100,
    creditProfile: "ig",
    ohioExemptA3: false,
  });
  assert.equal(bbbIg.collateralUsd, bbbIg.nominalMinCommitmentUsd * 0.5);
  assert.equal(bbbIg.downgradeShockUsd, 0);

  // Explicit A-/A3 + >10x liquidity waives collateral to $0, creating 50% downgrade exposure
  const a3Exempt = computeJurisdictionStressTest({
    jurisdiction: "oh_aep",
    mw: 100,
    creditProfile: "ig",
    ohioExemptA3: true,
  });
  assert.equal(a3Exempt.collateralUsd, 0);
  assert.equal(a3Exempt.downgradeShockUsd, a3Exempt.nominalMinCommitmentUsd * 0.5);
});

test("Oregon PGE Schedule 96 >=100 MW 1-cent/kWh surcharge & Wisconsin 100% VLC", () => {
  const or100 = computeJurisdictionStressTest({
    jurisdiction: "or_pge",
    mw: 100,
    powerRateMwh: 65,
  });
  assert.equal(or100.termYears, 10);
  assert.equal(or100.extraAnnualSurchargeUsdAt100, 8_760_000); // 100 MW * 8760h * $10/MWh
  assert.ok(Math.abs(or100.effectiveRateMwh - 83.85) < 0.01);

  const or50 = computeJurisdictionStressTest({
    jurisdiction: "or_pge",
    mw: 50,
  });
  assert.equal(or50.extraAnnualSurchargeUsdAt100, 0);

  const wi100 = computeJurisdictionStressTest({
    jurisdiction: "wi_we_energies",
    mw: 100,
  });
  assert.equal(wi100.belowThreshold, false);
  assert.equal(wi100.termYears, 15);
  assert.equal(wi100.minFloorPct, 1.0);
  assert.ok(wi100.gpuStress.floorPenalty > 0, "60% stress utilization vs 100% floor must create positive $/GPU-hr floor penalty");
});

test("UK Ofgem Curate Option 1A DCCF bounds & 6-jurisdiction comparison", () => {
  const ukLow = computeJurisdictionStressTest({
    jurisdiction: "uk_ofgem",
    mw: 100,
    ukDccfRatePct: 2.5,
    gbpUsdRate: 1.25,
  });
  assert.equal(ukLow.collateralNativeGbp, 23_750_000);
  assert.equal(ukLow.collateralUsd, 29_687_500);
  assert.equal(ukLow.meta.isProposed, true);

  const ukHigh = computeJurisdictionStressTest({
    jurisdiction: "uk_ofgem",
    mw: 100,
    ukDccfRatePct: 7.5,
  });
  assert.equal(ukHigh.collateralNativeGbp, 71_250_000);

  const all = computeAllJurisdictionsComparison({ mw: 100, creditProfile: "non_ig" });
  assert.equal(all.length, 6);
  assert.ok(all.every((r) => r.gpuStress.total >= r.gpuBase.total));
});

test("Milestone 5: Neocloud DSCR & NYMEX 730 GPU-hr Futures Hedge Simulator", () => {
  // Spot crash (-40%): short futures must lift Hedged DSCR above Unhedged DSCR
  const crash = computeNeocloudHedgeSimulation({
    jurisdiction: "va_dominion",
    mw: 100,
    gpuProfile: "b200",
    debtLtvPct: 65,
    debtRatePct: 10,
    spotGpuHr: 3.4,
    hedgeRatioPct: 70,
    shockPreset: "spot_crash",
  });
  assert.ok(crash.nymexMonthlyContracts > 30000, `Expected >30k NYMEX 730-hr monthly contracts, got ${crash.nymexMonthlyContracts}`);
  assert.ok(crash.futuresPnlUsd > 0, "Short futures must generate positive P&L in a -40% spot crash");
  assert.ok(crash.hedgedDscr > crash.unhedgedDscr, "Short futures must improve DSCR in a spot crash");
  assert.equal(crash.variationMarginCallUsd, 0);

  // Grid curtailment (-30% hrs) + spot rally (+50%): 100% short hedge triggers quantity mismatch + variation margin call
  const curt = computeNeocloudHedgeSimulation({
    jurisdiction: "oh_aep",
    mw: 100,
    gpuProfile: "b200",
    hedgeRatioPct: 100,
    shockPreset: "curtailment_rally",
  });
  assert.ok(curt.excessShortHours > 0, "100% hedge with 30% curtailment must create excess short hours");
  assert.ok(curt.quantityMismatchLossUsd > 0, "Excess short hours during a +50% rally must create quantity-mismatch loss");
  assert.ok(curt.variationMarginCallUsd > 0, "Rallying spot must trigger variation margin liquidity call");
  assert.ok(curt.hedgedDscr < curt.unhedgedDscr, "Over-hedging lowers DSCR during a curtailment + spot rally");

  // MAC Downgrade + Rally in Virginia triggers Dominion +$1.05M/MVA MAC shock + variation margin
  const mac = computeNeocloudHedgeSimulation({
    jurisdiction: "va_dominion",
    mw: 100,
    powerFactor: 1.0,
    creditProfile: "ig",
    hedgeRatioPct: 60,
    shockPreset: "mac_downgrade_rally",
  });
  assert.equal(mac.macShockUsd, 105_000_000);
  assert.ok(mac.peakLiquidityRequiredUsd > 150_000_000);

  // Sensitivity curve across 0% -> 100%
  const curve = computeHedgeSensitivityCurve({ mw: 100, jurisdiction: "va_dominion" });
  assert.equal(curve.ratios.length, 6);
  assert.ok(curve.spotCrashDscr[5] > curve.spotCrashDscr[0], "Higher hedge ratio lifts Spot Crash DSCR");
  assert.ok(curve.curtailmentRallyDscr[5] < curve.curtailmentRallyDscr[0], "Higher hedge ratio lowers Curtailment Rally DSCR");
});

test("Report 04 Bank Revolver L/C Fee-Drag Benchmark Comparison", () => {
  const dom = computeJurisdictionStressTest({
    jurisdiction: "va_dominion",
    mw: 100,
    powerFactor: 1.0,
    creditProfile: "non_ig",
    locFeeBpsNonIg: 175,
  });
  const cmp = computeRevolverCarryComparison(dom);
  // IG REIT: 77.5 bps on $45M = $348,750/yr; HPC Dev 175 bps on $150M = $2,625,000/yr; 225 bps = $3,375,000/yr
  assert.equal(cmp.igReitAnnualUsd, 348_750);
  assert.equal(cmp.dev175AnnualUsd, 2_625_000);
  assert.equal(cmp.dev225AnnualUsd, 3_375_000);
  assert.equal(cmp.rows.length, 5);
  assert.ok(cmp.dev225AnnualUsd > cmp.igReitAnnualUsd);
});

test("Powered-Shell Liquidity Waterfall, L/C Squeeze & Bridge-to-144A Pro Forma (v2.0)", () => {
  const compsDoc = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "dc_loans_comps.json"), "utf8"));
  const dealsDoc = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "credit_deals.json"), "utf8"));

  // Dynamic USD-only credit-tape benchmark derivation
  const bm = deriveCreditTapeBenchmarks(dealsDoc);
  assert.ok(bm.disclosedProjectMwComps.length >= 5, "Expected >=5 disclosed $/IT MW project note comps");
  assert.ok(bm.excludedNonUsdDeals.some((x) => x.includes("EUR")), "DLR EUR notes must be excluded from USD benchmarks");
  assert.equal(bm.tiers.hy_reit_usd.couponPct, 6.25);
  assert.ok(Math.abs(bm.tiers.spv_wide_usd.medianYtmPct - 8.784) < 0.05);
  assert.ok(Math.abs(computeBondYtmPct(8.5, 95.607, 5) - 9.63) < 0.05);

  // APLD 150 IT MW @ 1.25 PUE (= 187.5 util. MW) Dominion VA squeeze
  const apld = computePoweredShellModel(compsDoc, dealsDoc, {
    ticker: "APLD",
    jurisdiction: "va_dominion",
    criticalItMw: 150,
    pue: 1.25,
  });
  assert.equal(apld.inputs.utilityContractMw, 187.5);
  assert.equal(apld.baseline.incrementalLcHeadroomM, 106.61);
  assert.equal(apld.waterfall.revolverLcAbsorbedM, 106.61);
  assert.equal(apld.waterfall.lcOverflowM, 189.44);
  assert.equal(apld.waterfall.totalUpfrontCashRequiredM, 189.44);
  assert.equal(apld.waterfall.squeezeStatus, "exhausted");
  assert.equal(apld.waterfall.maxItMwBeforeSqueeze, 54.0);
  assert.equal(apld.proForma.debtPerItMwM, 12.0);
  assert.ok(apld.proForma.cashDscrX < apld.proForma.interestCoverageX);
  assert.equal(apld.tierComparison.length, 4);

  // All 9 issuers sweep (default covenant_capped basis)
  const sweep = computeAllIssuersSqueezeTable(compsDoc, dealsDoc, {
    jurisdiction: "va_dominion",
    criticalItMw: 150,
  });
  assert.equal(sweep.length, 9);
  const wulf = sweep.find((r) => r.ticker === "WULF");
  const glxy = sweep.find((r) => r.ticker === "GLXY");
  const irm = sweep.find((r) => r.ticker === "IRM");
  const eqix = sweep.find((r) => r.ticker === "EQIX");
  assert.equal(wulf.squeezeStatus, "exhausted");
  assert.equal(glxy.squeezeStatus, "no_revolver");
  assert.equal(irm.incrementalLcHeadroomM, 2218.2);
  assert.equal(eqix.squeezeStatus, "sufficient");

  // Stage 4 red-team regression guards: CORZ $300M earmark + utilization, WULF $395.3M KY claims, WI/OR null collateral, bankable DSCR & negative-CF guard
  const corz = sweep.find((r) => r.ticker === "CORZ");
  assert.equal(corz.incrementalLcHeadroomM, 200.0);
  assert.equal(corz.squeezeStatus, "exhausted");
  assert.equal(wulf.incrementalLcHeadroomM, 0.0);
  const corzOh = computePoweredShellModel(compsDoc, dealsDoc, { ticker: "CORZ", jurisdiction: "oh_aep", criticalItMw: 160, pue: 1.25 });
  assert.equal(corzOh.waterfall.squeezeStatus, "tight");
  assert.equal(corzOh.waterfall.bindingUtilPct, 95.7);
  assert.ok(apld.proForma.cashDscrX >= 1.1, `Expected bankable default Cash DSCR >= 1.10x, got ${apld.proForma.cashDscrX}`);
  assert.ok(apld.proForma.equityYieldDragBps > 0, "Positive CF collateral lockup must create positive yield drag");

  const wi = computePoweredShellModel(compsDoc, dealsDoc, { ticker: "APLD", jurisdiction: "wi_we_energies", criticalItMw: 150 });
  assert.equal(wi.waterfall.squeezeStatus, "unquantified_collateral");
  assert.equal(wi.waterfall.totalCollateralRequiredM, null);
  assert.equal(wi.waterfall.lcOverflowM, null);
  assert.equal(wi.waterfall.maxItMwBeforeSqueeze, null);
  assert.equal(wi.proForma.leveredYieldPostCollatPct, null);

  const negCf = computePoweredShellModel(compsDoc, dealsDoc, {
    ticker: "GLXY",
    jurisdiction: "va_dominion",
    criticalItMw: 150,
    leaseRentKwMo: 120,
    ebitdaMarginPct: 85,
  });
  assert.equal(negCf.proForma.equityYieldStatus, "negative_cf");
  assert.equal(negCf.proForma.leveredYieldPostCollatPct, null);
  assert.equal(negCf.proForma.equityYieldDragBps, null);
});

test("GPU SPV Waterfall UI (v1.4): export & share button click tests + CSS class coverage", async () => {
  const dealsDoc = JSON.parse(fs.readFileSync(new URL("../data/credit_deals.json", import.meta.url), "utf8"));
  const bdcDoc = JSON.parse(fs.readFileSync(new URL("../data/bdc_private_credit.json", import.meta.url), "utf8"));
  const cssText = fs.readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.ok(cssText.includes(".cell-alert"), "styles.css must define .cell-alert");
  assert.ok(cssText.includes(".status-alert"), "styles.css must define .status-alert");

  const downloads = [];
  const blobs = new Map();
  let seq = 0;
  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = "";
      this.id = "";
      this.type = "";
      this.dataset = {};
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.textContent = "";
      this.children = [];
      this.listeners = {};
      this.attributes = {};
      this.style = {};
      this.download = "";
      this.href = "";
      this.classList = {
        add: (...c) => { this.className = `${this.className} ${c.join(" ")}`.trim(); },
        remove: () => {},
        toggle: () => {},
        contains: (c) => this.className.split(/\s+/).includes(c),
      };
    }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    getAttribute(k) { return this.attributes[k] ?? null; }
    appendChild(c) { if (c) this.children.push(c); return c; }
    append(...cs) { for (const c of cs) if (c) this.children.push(c); }
    removeChild(c) { this.children = this.children.filter((x) => x !== c); }
    replaceChildren(...cs) { this.children = cs.filter(Boolean); }
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
    click() {
      if (this.tagName === "A" && this.download) {
        downloads.push({ filename: this.download, blob: blobs.get(this.href) });
      }
      for (const fn of (this.listeners.click || [])) {
        fn({ preventDefault() {}, stopPropagation() {}, currentTarget: this, target: this });
      }
    }
    allText() {
      return [this.textContent, ...this.children.map((c) => (c && c.allText ? c.allText() : (c && c.textContent) || ""))].join(" ").trim();
    }
    getBoundingClientRect() { return { top: 40, left: 40, bottom: 72, right: 180, width: 140, height: 32 }; }
    focus() {}
    contains(n) { return n === this || this.children.some((c) => c && c.contains && c.contains(n)); }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    queryById(id) {
      if (this.id === id) return this;
      for (const c of this.children) {
        if (c && c.queryById) {
          const hit = c.queryById(id);
          if (hit) return hit;
        }
      }
      return null;
    }
  }

  const origBlob = globalThis.Blob;
  const origURL = globalThis.URL;
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  try {
    globalThis.Blob = class FakeBlob {
      constructor(parts, opts) {
        this.text = parts.join("");
        this.type = (opts && opts.type) || "";
      }
    };
    globalThis.URL = Object.assign(function (...a) { return new origURL(...a); }, {
      createObjectURL: (b) => { const u = `blob:${++seq}`; blobs.set(u, b); return u; },
      revokeObjectURL: () => {},
    });
    globalThis.document = {
      body: new FakeEl("body"),
      documentElement: new FakeEl("html"),
      readyState: "complete",
      createElement: (t) => new FakeEl(t),
      createElementNS: (_ns, t) => new FakeEl(t),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      addEventListener: () => {},
      querySelectorAll: () => [],
      querySelector: () => null,
    };
    globalThis.window = {
      innerWidth: 1280,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 0,
      location: { href: "https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=gpu_spv" },
      addEventListener: () => {},
    };
    globalThis.requestAnimationFrame = (cb) => cb();

    const { renderGpuSpvModelView } = await import("../js/gpu_spv_ui.js");
    const root = renderGpuSpvModelView(dealsDoc, bdcDoc, {});
    const shareBtn = root.queryById("gpu-spv-share-btn");
    const wfBtn = root.queryById("gpu-spv-export-waterfall-btn");
    const cpBtn = root.queryById("gpu-spv-export-comp-btn");
    const jsBtn = root.queryById("gpu-spv-export-json-btn");
    assert.ok(shareBtn && shareBtn.allText().includes("Copy scenario link"));
    assert.ok(wfBtn && cpBtn && jsBtn);

    shareBtn.click();
    wfBtn.click();
    cpBtn.click();
    jsBtn.click();
    assert.equal(downloads.length, 3);
    assert.equal(downloads[0].filename, "gpu-spv-waterfall-crwv_ddtl_55.csv");
    assert.ok(downloads[0].blob.text.startsWith("\uFEFFquarter,year,phase"));
    assert.equal(downloads[1].filename, "gpu-spv-4facility-comparison.csv");
    assert.ok(downloads[1].blob.text.startsWith("\uFEFFfacilityId,shortLabel"));
    assert.equal(downloads[2].filename, "gpu-spv-model-crwv_ddtl_55.json");
    assert.equal(downloads[2].blob.type, "application/json");
    const parsed = JSON.parse(downloads[2].blob.text);
    assert.equal(parsed.result.modelVersion, "1.4");
    assert.equal(parsed.comparison.length, 4);
  } finally {
    globalThis.Blob = origBlob;
    globalThis.URL = origURL;
    globalThis.document = origDoc;
    globalThis.window = origWin;
  }
});

test("Insurer RBC Model (v1.1): Filed Vol. 1 balance sheets, synthetic null guard, post-ARD sweep & UI export/share click test", async () => {
  const schedDoc = JSON.parse(fs.readFileSync(new URL("../data/insurer_schedule_d.json", import.meta.url), "utf8"));
  const { computeInsurerRbcModel, normalizeSubtier } = await import("../js/insurer_rbc_model.js");

  const pica = computeInsurerRbcModel(schedDoc, {
    insurerScope: "prudential_pica",
    migrationNotches: 2,
    spreadWideningBps: 150,
  });
  assert.equal(pica.balanceSheetContext.surplusM, 15909.28);
  assert.equal(pica.balanceSheetContext.avrM, 5247.16);

  const synthDoc = structuredClone(schedDoc);
  const picaMeta = synthDoc.insurers.find((i) => i.id === "prudential_pica");
  picaMeta.surplusM = null;
  picaMeta.surplusPlusAvrM = null;
  picaMeta.totalBondsM = null;
  const synthPica = computeInsurerRbcModel(synthDoc, {
    insurerScope: "prudential_pica",
    migrationNotches: 2,
    spreadWideningBps: 150,
  });
  assert.equal(synthPica.balanceSheetContext.surplusM, null);
  assert.equal(synthPica.balanceSheetContext.tacDrainPctOfSurplus, null);
  assert.throws(() => normalizeSubtier("5*GI"));

  const amort15 = computeInsurerRbcModel(schedDoc, {
    insurerScope: "all_sample",
    migrationNotches: 2,
    spreadWideningBps: 150,
    extensionSharePct: 100,
    postArdAmortMode: "amort_15yr",
  });
  const bullet = computeInsurerRbcModel(schedDoc, {
    insurerScope: "all_sample",
    migrationNotches: 2,
    spreadWideningBps: 150,
    extensionSharePct: 100,
    postArdAmortMode: "bullet_upper_bound",
  });
  assert.ok(amort15.economicMtm.extensionPenaltyMtmM < bullet.economicMtm.extensionPenaltyMtmM);

  const zeroSpreadExt = computeInsurerRbcModel(schedDoc, {
    insurerScope: "all_sample",
    migrationNotches: 0,
    spreadWideningBps: 0,
    extensionSharePct: 100,
    applyObservedQ3Migrations: false,
  });
  assert.ok(zeroSpreadExt.economicMtm.extensionPenaltyMtmM >= 0, "YTW extension penalty must never be negative");

  const downloads = [];
  const blobs = new Map();
  let seq = 0;
  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.className = "";
      this.id = "";
      this.type = "";
      this.dataset = {};
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.textContent = "";
      this.children = [];
      this.listeners = {};
      this.attributes = {};
      this.style = {};
      this.download = "";
      this.href = "";
      this.classList = {
        add: (...c) => { this.className = `${this.className} ${c.join(" ")}`.trim(); },
        remove: () => {},
        toggle: () => {},
        contains: (c) => this.className.split(/\s+/).includes(c),
      };
    }
    get firstChild() { return this.children[0] || null; }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    getAttribute(k) { return this.attributes[k] ?? null; }
    appendChild(c) { if (c) this.children.push(c); return c; }
    append(...cs) { for (const c of cs) if (c) this.children.push(c); }
    removeChild(c) { this.children = this.children.filter((x) => x !== c); }
    replaceChildren(...cs) { this.children = cs.filter(Boolean); }
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
    click() {
      if (this.tagName === "A" && this.download) {
        downloads.push({ filename: this.download, blob: blobs.get(this.href) });
      }
      for (const fn of (this.listeners.click || [])) {
        fn({ preventDefault() {}, stopPropagation() {}, currentTarget: this, target: this });
      }
    }
    allText() {
      return [this.textContent, ...this.children.map((c) => (c && c.allText ? c.allText() : (c && c.textContent) || ""))].join(" ").trim();
    }
    getBoundingClientRect() { return { top: 40, left: 40, bottom: 72, right: 180, width: 140, height: 32 }; }
    focus() {}
    contains(n) { return n === this || this.children.some((c) => c && c.contains && c.contains(n)); }
    querySelector() { return null; }
    querySelectorAll() { return []; }
    queryById(id) {
      if (this.id === id) return this;
      for (const c of this.children) {
        if (c && c.queryById) {
          const hit = c.queryById(id);
          if (hit) return hit;
        }
      }
      return null;
    }
  }

  const origBlob = globalThis.Blob;
  const origURL = globalThis.URL;
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  try {
    globalThis.Blob = class FakeBlob {
      constructor(parts, opts) {
        this.text = parts.join("");
        this.type = (opts && opts.type) || "";
      }
    };
    globalThis.URL = Object.assign(function (...a) { return new origURL(...a); }, {
      createObjectURL: (b) => { const u = `blob:${++seq}`; blobs.set(u, b); return u; },
      revokeObjectURL: () => {},
    });
    globalThis.document = {
      body: new FakeEl("body"),
      documentElement: new FakeEl("html"),
      readyState: "complete",
      createElement: (t) => new FakeEl(t),
      createElementNS: (_ns, t) => new FakeEl(t),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
      addEventListener: () => {},
      querySelectorAll: () => [],
      querySelector: () => null,
    };
    globalThis.window = {
      innerWidth: 1280,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 0,
      location: { href: "https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=insurer_rbc" },
      addEventListener: () => {},
    };
    globalThis.requestAnimationFrame = (cb) => cb();

    const { renderInsurerRbcModelView } = await import("../js/insurer_rbc_ui.js");
    const root = renderInsurerRbcModelView(schedDoc, {});
    const shareBtn = root.queryById("insurer-rbc-share-btn");
    const posBtn = root.queryById("insurer-rbc-export-positions-btn");
    const cpBtn = root.queryById("insurer-rbc-export-comp-btn");
    const jsBtn = root.queryById("insurer-rbc-export-json-btn");
    assert.ok(shareBtn && shareBtn.allText().includes("Copy scenario link"));
    assert.ok(posBtn && cpBtn && jsBtn);

    shareBtn.click();
    posBtn.click();
    cpBtn.click();
    jsBtn.click();
    assert.equal(downloads.length, 3);
    assert.equal(downloads[0].filename, "insurer-rbc-positions-all_sample.csv");
    assert.ok(downloads[0].blob.text.startsWith("\uFEFFinsurerId,insurer,cusip"));
    assert.equal(downloads[1].filename, "insurer-rbc-3insurer-comparison.csv");
    assert.ok(downloads[1].blob.text.startsWith("\uFEFFinsurerId,shortLabel,positionCount"));
    assert.equal(downloads[2].filename, "insurer-rbc-model-all_sample.json");
    assert.equal(downloads[2].blob.type, "application/json");
    const parsed = JSON.parse(downloads[2].blob.text);
    assert.equal(parsed.result.modelVersion, "1.1");
    assert.equal(parsed.result.positionCount, 127);
  } finally {
    globalThis.Blob = origBlob;
    globalThis.URL = origURL;
    globalThis.document = origDoc;
    globalThis.window = origWin;
  }
});
