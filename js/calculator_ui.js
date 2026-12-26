/**
 * Compute & Power RegWatch — Interactive Data-Center Tariff & Credit Liability Stress-Tester UI.
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import {
  DEFAULT_INPUTS,
  GPU_PROFILES,
  HEDGE_SHOCK_PRESETS,
  JURISDICTION_MODELS,
  REVOLVER_LC_BENCHMARKS,
  computeAllJurisdictionsComparison,
  computeHedgeSensitivityCurve,
  computeJurisdictionStressTest,
  computeNeocloudHedgeSimulation,
  computeRevolverCarryComparison,
  normalizeInputs,
} from "./calculator.js?v=20261226j";
import {
  renderHorizontalBarChart,
  renderLineChart,
  renderWaterfallChart,
} from "./charts.js?v=20261226j";
import { triggerCsvDownload } from "./csv.js?v=20261226j";
import { createShareButton } from "./share.js?v=20261226j";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function safeExternalLink(url, label) {
  const a = document.createElement("a");
  a.href = typeof url === "string" && url.startsWith("https://") ? url : "#";
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = label;
  return a;
}

function fmtUsdCompact(amount) {
  const n = Number(amount) || 0;
  if (n === 0) return "$0";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(0)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

function fmtGbpCompact(amount) {
  const n = Number(amount) || 0;
  if (n === 0) return "£0";
  const abs = Math.abs(n);
  if (abs >= 1e9) return `£${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `£${(abs / 1e6).toFixed(1)}M`;
  return `£${(abs / 1e3).toFixed(0)}k`;
}

function fmtGpuHr(val) {
  const n = Number(val) || 0;
  return `$${n.toFixed(3)}`;
}

export function renderStressTesterView(docketsById, opts = {}) {
  const section = el("section", "matrix-section calc-section");
  section.id = "stress-tester-section";

  const computePrices = opts.computePrices || null;
  const liveSpotFor = (profile) => {
    const lat = computePrices && computePrices.latest;
    if (!lat) return GPU_PROFILES[profile === "h100" ? "h100" : "b200"].defaultSpotGpuHrUsd;
    const rec = profile === "h100" ? lat.h100 : lat.b200;
    const p = rec && Number(rec.price);
    return Number.isFinite(p) && p > 0 ? p : GPU_PROFILES[profile === "h100" ? "h100" : "b200"].defaultSpotGpuHrUsd;
  };

  const initRaw = opts.initialInputs || {};
  const initProfile = initRaw.gpuProfile === "h100" ? "h100" : "b200";
  const seedInputs =
    initRaw.spotGpuHr === undefined && computePrices && computePrices.latest
      ? { ...initRaw, spotGpuHr: liveSpotFor(initProfile) }
      : initRaw;
  let inputs = normalizeInputs(seedInputs);
  let activeSubTab =
    initRaw.sub === "hedge" ||
    initRaw.shockPreset ||
    initRaw.hedgeRatioPct !== undefined ||
    initRaw.debtLtvPct !== undefined
      ? "hedge"
      : "tariff";

  const emitChange = () => {
    if (typeof opts.onParamsChange === "function") {
      opts.onParamsChange({ ...inputs, sub: activeSubTab });
    }
  };

  // Header & Actions (crisp 1-line intro)
  const headRow = el("div", "calc-head-row");
  const headText = el("div");
  const isHedgeRoute = activeSubTab === "hedge";
  headText.appendChild(
    el("h2", "section-heading", isHedgeRoute ? "GPU Hedge & DSCR Simulator (Direct Route)" : "Collateral Calculator")
  );
  headText.appendChild(
    el(
      "p",
      "matrix-intro",
      isHedgeRoute
        ? "Direct-link sensitivity model comparing utility tariff collateral against hypothetical NYMEX 730 GPU-hr futures stress. Model output only; not investment, trading or hedging advice."
        : "Pick a scenario below or adjust load, grid, and credit profile to quantify primary-PDF utility collateral, MAC triggers, and take-or-pay floors across 6 jurisdictions."
    )
  );

  const headActions = el("div", "calc-head-actions");
  const copyBtn = createShareButton({
    id: "calc-copy-link-btn",
    label: "Share scenario",
    className: "btn btn-outline btn-sm share-trigger-btn",
    ariaLabel: "Share scenario: Collateral Calculator",
    getShareData: () => {
      const jur = JURISDICTION_MODELS[inputs.jurisdiction];
      const jurName = jur ? jur.name : inputs.jurisdiction;
      const cred = inputs.creditProfile === "ig" ? "IG" : "Non-IG";
      return {
        url: window.location.href,
        title: `Collateral Calculator: ${inputs.mw} MW ${jurName} (${cred})`,
        text: `Modeled ${inputs.mw} MW ${cred} data-center collateral & tariff floor in ${jurName} on Compute & Power RegWatch`,
      };
    },
  });

  const exportBtn = el("button", "btn btn-outline btn-sm", "Export 6-Jurisdiction CSV");
  exportBtn.type = "button";
  exportBtn.id = "calc-export-csv-btn";

  const resetBtn = el("button", "btn btn-subtle btn-sm", "Reset defaults");
  resetBtn.type = "button";
  resetBtn.id = "calc-reset-btn";

  headActions.append(exportBtn, copyBtn, resetBtn);
  headRow.append(headText, headActions);
  section.appendChild(headRow);

  // One-Click Executive Question Presets (only collateral presets on default Collateral Calculator; hedge presets only when accessed directly on &sub=hedge)
  const TARIFF_EXEC_PRESETS = [
    {
      id: "va_non_ig",
      kicker: "Credit-Gate Cliff",
      question: "What does a 100 MW non-IG neocloud post in Virginia?",
      metric: "$157.9M collateral (+$110.5M vs. IG) · $0 MAC call · $577.9M floor",
      subTab: "tariff",
      patch: { jurisdiction: "va_dominion", mw: 100, creditProfile: "non_ig", ohioAffiliatedSites: 1 },
    },
    {
      id: "oh_stack",
      kicker: "Affiliated Stacking",
      question: "Does splitting 100 MW across 2 Ohio sites dodge DCT?",
      metric: "$187.9M collateral (50% min) · +10.0 MW stacked floor",
      subTab: "tariff",
      patch: { jurisdiction: "oh_aep", mw: 100, creditProfile: "non_ig", ohioAffiliatedSites: 2, ohioExemptA3: false },
    },
    {
      id: "six_grid",
      kicker: "6-Grid Benchmark",
      question: "Where is 100 MW cheapest vs. most punitive across 6 grids?",
      metric: "$0–$187.9M collateral · $0–$854.1M floors",
      subTab: "tariff",
      patch: { jurisdiction: "wi_we_energies", mw: 100, creditProfile: "non_ig", ohioAffiliatedSites: 1, ohioExemptA3: false },
    },
  ];
  const HEDGE_EXEC_PRESETS = [
    {
      id: "va_mac",
      kicker: "Downgrade Shock",
      question: "What if a 100 MW Virginia neocloud loses IG status?",
      metric: "+$110.5M MAC call · $480.1M peak liquidity",
      subTab: "hedge",
      patch: { jurisdiction: "va_dominion", mw: 100, creditProfile: "ig", shockPreset: "mac_downgrade_rally", hedgeRatioPct: 60 },
    },
    {
      id: "oh_curt",
      kicker: "Curtailment Trap",
      question: "What if Ohio curtails a 100%-hedged cluster in a rally?",
      metric: "1.46x hedged DSCR (vs 2.93x) · -$230.1M mismatch",
      subTab: "hedge",
      patch: { jurisdiction: "oh_aep", mw: 100, creditProfile: "non_ig", shockPreset: "curtailment_rally", hedgeRatioPct: 100 },
    },
    ...TARIFF_EXEC_PRESETS.slice(1),
  ];
  const EXEC_PRESETS = isHedgeRoute ? HEDGE_EXEC_PRESETS : TARIFF_EXEC_PRESETS;
  const presetStrip = el("div", "calc-exec-presets");
  presetStrip.id = "calc-exec-presets";
  const presetBtns = [];
  for (const p of EXEC_PRESETS) {
    const b = el("button", "calc-preset-card");
    b.type = "button";
    b.dataset.execPreset = p.id;
    b.appendChild(el("span", "calc-preset-kicker", p.kicker));
    b.appendChild(el("span", "calc-preset-q", p.question));
    b.appendChild(el("span", "calc-preset-metric", p.metric));
    presetBtns.push({ btn: b, preset: p });
    presetStrip.appendChild(b);
  }
  section.appendChild(presetStrip);

  // Inputs Panel
  const inputsCard = el("div", "calc-inputs-card");
  const primaryGrid = el("div", "calc-inputs-grid");

  // 1. Jurisdiction select
  const jurWrap = el("div", "calc-field");
  const jurLabel = el("label", "calc-label", "Spotlight Jurisdiction");
  jurLabel.htmlFor = "calc-jur-select";
  const jurSelect = document.createElement("select");
  jurSelect.id = "calc-jur-select";
  jurSelect.className = "calc-select";
  for (const j of JURISDICTION_MODELS) {
    const opt = document.createElement("option");
    opt.value = j.id;
    opt.textContent = `${j.shortName} — ${j.docket}${j.isProposed ? " [Proposed]" : ""}`;
    jurSelect.appendChild(opt);
  }
  jurSelect.value = inputs.jurisdiction;
  jurSelect.addEventListener("change", () => {
    inputs = normalizeInputs({ ...inputs, jurisdiction: jurSelect.value });
    emitChange();
    renderOutputs();
  });
  jurWrap.append(jurLabel, jurSelect);

  // 2. Contracted MW slider + number input
  const mwWrap = el("div", "calc-field");
  const mwHead = el("div", "calc-label-row");
  const mwLabel = el("label", "calc-label", "Contracted Load (MW)");
  mwLabel.htmlFor = "calc-mw-input";
  const mwNum = document.createElement("input");
  mwNum.id = "calc-mw-input";
  mwNum.type = "number";
  mwNum.className = "calc-num-inline";
  mwNum.min = "10";
  mwNum.max = "1000";
  mwNum.step = "5";
  mwNum.value = String(inputs.mw);
  mwHead.append(mwLabel, mwNum);

  const mwRange = document.createElement("input");
  mwRange.id = "calc-mw-range";
  mwRange.type = "range";
  mwRange.className = "calc-range";
  mwRange.min = "25";
  mwRange.max = "500";
  mwRange.step = "5";
  mwRange.value = String(Math.min(500, Math.max(25, inputs.mw)));
  mwRange.setAttribute("aria-label", "Contracted load in megawatts");

  mwRange.addEventListener("input", () => {
    inputs = normalizeInputs({ ...inputs, mw: Number(mwRange.value) });
    mwNum.value = String(inputs.mw);
    emitChange();
    renderOutputs();
  });
  mwNum.addEventListener("input", () => {
    const parsed = Number(mwNum.value);
    if (!Number.isFinite(parsed) || parsed < 10) return;
    inputs = normalizeInputs({ ...inputs, mw: parsed });
    mwRange.value = String(Math.min(500, Math.max(25, inputs.mw)));
    emitChange();
    renderOutputs();
  });
  mwWrap.append(mwHead, mwRange);

  // 3. Credit Profile toggle
  const credWrap = el("div", "calc-field");
  credWrap.appendChild(el("span", "calc-label", "Utility Customer Credit Profile"));
  const credToggle = el("div", "segmented-toggle calc-full-toggle");
  credToggle.setAttribute("role", "group");
  credToggle.setAttribute("aria-label", "Utility customer credit profile");
  const credNonIgBtn = el("button", "segmented-btn", "Non-IG Neocloud / SPV");
  credNonIgBtn.type = "button";
  credNonIgBtn.id = "calc-credit-non-ig";
  const credIgBtn = el("button", "segmented-btn", "IG (BBB-/Baa3 or Guaranty)");
  credIgBtn.type = "button";
  credIgBtn.id = "calc-credit-ig";
  const syncCreditBtns = () => {
    const isIg = inputs.creditProfile === "ig";
    credNonIgBtn.classList.toggle("active", !isIg);
    credNonIgBtn.setAttribute("aria-pressed", !isIg ? "true" : "false");
    credIgBtn.classList.toggle("active", isIg);
    credIgBtn.setAttribute("aria-pressed", isIg ? "true" : "false");
  };
  credNonIgBtn.addEventListener("click", () => {
    inputs = normalizeInputs({ ...inputs, creditProfile: "non_ig" });
    syncCreditBtns();
    emitChange();
    renderOutputs();
  });
  credIgBtn.addEventListener("click", () => {
    inputs = normalizeInputs({ ...inputs, creditProfile: "ig" });
    syncCreditBtns();
    emitChange();
    renderOutputs();
  });
  syncCreditBtns();
  credToggle.append(credNonIgBtn, credIgBtn);
  const credOhioHint = el("div", "calc-row-status hidden", "Ohio Schedule DCT requires BOTH A-/A3 AND >10x cash liquidity (BBB-/Baa3 is not exempt).");
  credWrap.append(credToggle, credOhioHint);

  // 4. GPU Cluster Profile toggle
  const gpuWrap = el("div", "calc-field");
  gpuWrap.appendChild(el("span", "calc-label", "GPU Cluster Profile"));
  const gpuToggle = el("div", "segmented-toggle calc-full-toggle");
  gpuToggle.setAttribute("role", "group");
  gpuToggle.setAttribute("aria-label", "GPU cluster hardware profile");
  const gpuB200Btn = el("button", "segmented-btn", "B200 NVL72 (~606/MW)");
  gpuB200Btn.type = "button";
  gpuB200Btn.id = "calc-gpu-b200";
  const gpuH100Btn = el("button", "segmented-btn", "H100 SXM (~870/MW)");
  gpuH100Btn.type = "button";
  gpuH100Btn.id = "calc-gpu-h100";
  const syncGpuBtns = () => {
    const isH100 = inputs.gpuProfile === "h100";
    gpuB200Btn.classList.toggle("active", !isH100);
    gpuB200Btn.setAttribute("aria-pressed", !isH100 ? "true" : "false");
    gpuH100Btn.classList.toggle("active", isH100);
    gpuH100Btn.setAttribute("aria-pressed", isH100 ? "true" : "false");
  };
  gpuB200Btn.addEventListener("click", () => {
    inputs = normalizeInputs({ ...inputs, gpuProfile: "b200", spotGpuHr: liveSpotFor("b200") });
    if (hedgeSpotInput) hedgeSpotInput.value = String(inputs.spotGpuHr);
    syncGpuBtns();
    emitChange();
    renderOutputs();
  });
  gpuH100Btn.addEventListener("click", () => {
    inputs = normalizeInputs({ ...inputs, gpuProfile: "h100", spotGpuHr: liveSpotFor("h100") });
    if (hedgeSpotInput) hedgeSpotInput.value = String(inputs.spotGpuHr);
    syncGpuBtns();
    emitChange();
    renderOutputs();
  });
  syncGpuBtns();
  gpuToggle.append(gpuB200Btn, gpuH100Btn);
  gpuWrap.appendChild(gpuToggle);

  primaryGrid.append(jurWrap, mwWrap, credWrap);
  inputsCard.appendChild(primaryGrid);

  // Jurisdiction-specific contextual controls row
  const ctxRow = el("div", "calc-context-row");
  inputsCard.appendChild(ctxRow);

  // Collapsible Advanced Assumptions (includes GPU Cluster Profile + 6 site/market assumptions)
  const advDetails = el("details", "calc-advanced");
  advDetails.id = "calc-advanced-assumptions";
  advDetails.appendChild(el("summary", "calc-advanced-summary", "Customize GPU profile, power rate, PF, LOC bps & utilization"));
  const advGrid = el("div", "calc-adv-grid");
  advGrid.appendChild(gpuWrap);

  const makeAdvNum = (id, labelText, key, min, max, step) => {
    const box = el("div", "calc-field");
    const lbl = el("label", "calc-label", labelText);
    lbl.htmlFor = id;
    const inp = document.createElement("input");
    inp.id = id;
    inp.type = "number";
    inp.className = "calc-num-input";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(inputs[key]);
    inp.addEventListener("input", () => {
      const val = Number(inp.value);
      if (!Number.isFinite(val)) return;
      inputs = normalizeInputs({ ...inputs, [key]: val });
      emitChange();
      renderOutputs();
    });
    box.append(lbl, inp);
    return { box, inp, key };
  };

  const advControls = [
    makeAdvNum("calc-power-rate", "Reference Power Rate ($/MWh)", "powerRateMwh", 20, 250, 5),
    makeAdvNum("calc-pf", "Power Factor (MW ÷ MVA)", "powerFactor", 0.85, 1.0, 0.01),
    makeAdvNum("calc-loc-ig", "IG Credit Carry (bps/yr)", "locFeeBpsIg", 0, 1500, 25),
    makeAdvNum("calc-loc-nonig", "Non-IG LOC Carry (bps/yr)", "locFeeBpsNonIg", 0, 1500, 25),
    makeAdvNum("calc-util-base", "Base GPU Utilization (%)", "baseUtilPct", 20, 100, 5),
    makeAdvNum("calc-util-stress", "Stress GPU Utilization (%)", "stressUtilPct", 15, 95, 5),
  ];
  for (const c of advControls) advGrid.appendChild(c.box);
  advDetails.appendChild(advGrid);
  inputsCard.appendChild(advDetails);
  section.appendChild(inputsCard);

  // Output containers split cleanly into Tariff Pane (Answer -> 6-Grid Compare -> Collapsed Formulas) vs. Hedge Pane
  const tariffPane = el("div", activeSubTab === "tariff" ? "calc-pane" : "calc-pane hidden");
  tariffPane.id = "calc-tariff-pane";
  const statusBanner = el("div", "calc-status-banner hidden");
  const kpiGrid = el("div", "calc-kpi-grid");
  const lcBenchCard = el("div", "calc-lc-bench-card hidden");
  lcBenchCard.id = "calc-lc-benchmark-card";
  const compSection = el("div", "calc-comparison-wrap");
  const breakdownDetails = el("details", "calc-advanced calc-formula-details");
  breakdownDetails.id = "calc-formula-details";
  const breakdownSummary = el("summary", "calc-advanced-summary", "Show exact tariff formulas, credit-gate rules & primary PDF citations");
  const breakdownCard = el("div", "calc-breakdown-card");
  breakdownDetails.append(breakdownSummary, breakdownCard);
  tariffPane.append(statusBanner, kpiGrid, lcBenchCard, compSection, breakdownDetails);

  const hedgeSimSection = el("section", activeSubTab === "hedge" ? "hedge-sim-section" : "hedge-sim-section hidden");
  hedgeSimSection.id = "hedge-simulator-section";
  section.append(tariffPane, hedgeSimSection);

  const syncSubTabs = () => {
    const isTariff = activeSubTab === "tariff";
    tariffPane.classList.toggle("hidden", !isTariff);
    hedgeSimSection.classList.toggle("hidden", isTariff);
    if (typeof opts.onSubChange === "function") opts.onSubChange(activeSubTab);
  };

  // Build focused controls for Neocloud DSCR & NYMEX GPU Futures Hedge Simulator (2 primary controls + collapsed debt drawer)
  hedgeSimSection.appendChild(el("h3", "section-heading", "Neocloud DSCR & NYMEX GPU Futures Hedge Simulator"));
  hedgeSimSection.appendChild(
    el(
      "p",
      "matrix-intro",
      "Pick a shock scenario and hedge ratio below to test how NYMEX 730 GPU-hr linear futures behave alongside your selected grid tariff."
    )
  );

  const shockBar = el("div", "hedge-shock-bar");
  shockBar.setAttribute("role", "group");
  shockBar.setAttribute("aria-label", "Select market or grid stress scenario");
  const shockBtns = [];
  for (const preset of Object.values(HEDGE_SHOCK_PRESETS)) {
    const sb = el("button", `chip hedge-shock-btn${inputs.shockPreset === preset.id ? " active" : ""}`, preset.label);
    sb.type = "button";
    sb.dataset.shockId = preset.id;
    sb.setAttribute("aria-pressed", inputs.shockPreset === preset.id ? "true" : "false");
    sb.title = preset.desc;
    sb.addEventListener("click", () => {
      inputs = normalizeInputs({ ...inputs, shockPreset: preset.id });
      syncShockBtns();
      emitChange();
      renderHedgeOutputs();
    });
    shockBtns.push(sb);
    shockBar.appendChild(sb);
  }
  const syncShockBtns = () => {
    for (const b of shockBtns) {
      const on = b.dataset.shockId === inputs.shockPreset;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    }
  };
  const shockDescEl = el("p", "hedge-shock-desc");
  hedgeSimSection.append(shockBar, shockDescEl);

  const hedgeInputsGrid = el("div", "hedge-inputs-grid");
  const makeHedgeNum = (id, label, key, min, max, step) => {
    const box = el("div", "calc-field");
    const lbl = el("label", "calc-label", label);
    lbl.htmlFor = id;
    const inp = document.createElement("input");
    inp.id = id;
    inp.type = "number";
    inp.className = "calc-num-input";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(inputs[key]);
    inp.addEventListener("input", () => {
      const v = Number(inp.value);
      if (!Number.isFinite(v)) return;
      inputs = normalizeInputs({ ...inputs, [key]: v });
      emitChange();
      renderHedgeOutputs();
    });
    box.append(lbl, inp);
    return { box, inp, key };
  };

  const hedgeLtvCtrl = makeHedgeNum("hedge-ltv-input", "GPU Debt LTV (%)", "debtLtvPct", 0, 85, 5);
  const hedgeRateCtrl = makeHedgeNum("hedge-rate-input", "Debt Interest Rate (%)", "debtRatePct", 2, 22, 0.5);
  const hedgeSpotCtrl = makeHedgeNum("hedge-spot-input", "Entry Spot Rate ($/GPU-hr)", "spotGpuHr", 0.5, 15, 0.1);
  const hedgeSpotInput = hedgeSpotCtrl.inp;

  const hrBox = el("div", "calc-field");
  const hrHead = el("div", "calc-label-row");
  const hrLbl = el("label", "calc-label", "NYMEX Futures Hedge Ratio (%)");
  hrLbl.htmlFor = "hedge-ratio-range";
  const hrValEl = el("span", "docket-number", `${inputs.hedgeRatioPct}%`);
  hrHead.append(hrLbl, hrValEl);
  const hrRange = document.createElement("input");
  hrRange.id = "hedge-ratio-range";
  hrRange.type = "range";
  hrRange.className = "calc-range";
  hrRange.min = "0";
  hrRange.max = "100";
  hrRange.step = "5";
  hrRange.value = String(inputs.hedgeRatioPct);
  hrRange.addEventListener("input", () => {
    inputs = normalizeInputs({ ...inputs, hedgeRatioPct: Number(hrRange.value) });
    hrValEl.textContent = `${inputs.hedgeRatioPct}%`;
    emitChange();
    renderHedgeOutputs();
  });
  hrBox.append(hrHead, hrRange);

  const hedgePrimaryRow = el("div", "hedge-primary-row");
  hedgePrimaryRow.appendChild(hrBox);
  hedgeSimSection.appendChild(hedgePrimaryRow);

  const hedgeAdvDetails = el("details", "calc-advanced");
  hedgeAdvDetails.id = "hedge-debt-assumptions";
  const hedgeAdvSummary = el(
    "summary",
    "calc-advanced-summary",
    `Customize debt & spot assumptions (${inputs.debtLtvPct}% LTV · ${inputs.debtRatePct}% rate · $${inputs.spotGpuHr.toFixed(2)}/GPU-hr)`
  );
  hedgeInputsGrid.append(hedgeLtvCtrl.box, hedgeRateCtrl.box, hedgeSpotCtrl.box);
  hedgeAdvDetails.append(hedgeAdvSummary, hedgeInputsGrid);
  hedgeSimSection.appendChild(hedgeAdvDetails);

  if (computePrices && computePrices.latest) {
    const hLat = computePrices.latest.h100 || {};
    const bLat = computePrices.latest.b200 || {};
    const liveNote = el("div", "hedge-live-spot-note");
    liveNote.id = "hedge-live-spot-note";
    const parts = [];
    if (hLat.price) parts.push(`H100 $${Number(hLat.price).toFixed(2)}/hr`);
    if (bLat.price) parts.push(`B200 $${Number(bLat.price).toFixed(2)}/hr`);
    liveNote.appendChild(
      el("span", "", `Live Silicon Data spot (${computePrices.asOfDate || "latest"}): ${parts.join(" · ")}`)
    );
    const resetSpotBtn = el("button", "btn btn-subtle btn-sm", "Use live spot");
    resetSpotBtn.type = "button";
    resetSpotBtn.addEventListener("click", () => {
      inputs = normalizeInputs({ ...inputs, spotGpuHr: liveSpotFor(inputs.gpuProfile) });
      if (hedgeSpotInput) hedgeSpotInput.value = String(inputs.spotGpuHr);
      emitChange();
      renderOutputs(false);
    });
    liveNote.appendChild(resetSpotBtn);
    hedgeSimSection.appendChild(liveNote);
  }

  const hedgeKpiGrid = el("div", "calc-kpi-grid");
  const hedgeChartsGrid = el("div", "hedge-charts-grid");
  const hedgeLiqWrap = el("div", "hedge-liq-card");
  hedgeSimSection.append(hedgeKpiGrid, hedgeChartsGrid, hedgeLiqWrap);

  const renderHedgeOutputs = () => {
    const sim = computeNeocloudHedgeSimulation(inputs);
    const curve = computeHedgeSensitivityCurve(inputs);

    shockDescEl.textContent = `${sim.preset.label}: ${sim.preset.desc} (CapEx ${fmtUsdCompact(sim.totalCapexUsd)} · Debt ${fmtUsdCompact(sim.debtPrincipalUsd)} @ ${inputs.debtRatePct}% / ${inputs.debtTermYrs} yrs = ${fmtUsdCompact(sim.annualDebtServiceUsd)}/yr debt service).`;
    hedgeAdvSummary.textContent = `Customize debt & spot assumptions (${inputs.debtLtvPct}% LTV · ${inputs.debtRatePct}% rate · $${Number(inputs.spotGpuHr).toFixed(2)}/GPU-hr)`;

    hedgeKpiGrid.replaceChildren();
    const addHKpi = (id, label, val, sub, accent = false) => {
      const c = el("article", `calc-kpi-card${accent ? " calc-kpi-accent" : ""}`);
      c.id = id;
      c.appendChild(el("div", "calc-kpi-label", label));
      c.appendChild(el("div", "calc-kpi-val", val));
      c.appendChild(el("div", "calc-kpi-sub", sub));
      hedgeKpiGrid.appendChild(c);
    };

    const dscrState =
      sim.hedgedDscr >= 1.25 ? "Healthy (>=1.25x)" : sim.hedgedDscr >= 1.0 ? "Tight (1.0x–1.25x)" : "Covenant Breach (<1.0x)";
    addHKpi(
      "hedge-kpi-dscr",
      "Hedged vs. Unhedged DSCR",
      `${sim.hedgedDscr.toFixed(2)}x (vs. ${sim.unhedgedDscr.toFixed(2)}x)`,
      `${dscrState} · Hedged EBITDA ${fmtUsdCompact(sim.hedgedEbitdaUsd)} vs. ${fmtUsdCompact(sim.annualDebtServiceUsd)} debt service`,
      sim.hedgedDscr < 1.0
    );
    addHKpi(
      "hedge-kpi-pnl",
      "Annual NYMEX Futures P&L",
      `${sim.futuresPnlUsd >= 0 ? "+" : ""}${fmtUsdCompact(sim.futuresPnlUsd)}`,
      sim.quantityMismatchLossUsd > 0
        ? `Includes ${fmtUsdCompact(sim.quantityMismatchLossUsd)} excess-short curtailment mismatch loss`
        : `Entry $${sim.spotEntry.toFixed(2)} → Realized $${sim.realizedSpot.toFixed(2)}/GPU-hr`,
      sim.futuresPnlUsd < 0
    );
    addHKpi(
      "hedge-kpi-liq",
      "Peak Liquidity / Margin Call",
      fmtUsdCompact(sim.peakLiquidityRequiredUsd),
      `Utility collateral ${fmtUsdCompact(sim.tariff.collateralUsd)} + MAC ${fmtUsdCompact(sim.macShockUsd)} + VM ${fmtUsdCompact(sim.variationMarginCallUsd)}`,
      sim.peakLiquidityRequiredUsd >= 150_000_000
    );
    addHKpi(
      "hedge-kpi-contracts",
      "NYMEX Contracts / Month",
      `${sim.nymexMonthlyContracts.toLocaleString("en-US")} lots`,
      `730 GPU-hr monthly linear unit (${inputs.hedgeRatioPct}% of ${(sim.expectedAnnualGpuHrs / 1e6).toFixed(1)}M baseline GPU-hrs/yr)`,
      false
    );

    // Chart 1: Cash-Flow & DSCR Waterfall SVG
    hedgeChartsGrid.replaceChildren();
    const wfCard = el("div", "chart-card");
    wfCard.appendChild(el("h4", "chart-card-title", `Annual Cash-Flow Waterfall (${sim.preset.label})`));
    const rev = sim.physicalRevenueUsd;
    const pnl = sim.futuresPnlUsd;
    const pwr = -sim.billedPowerUsd;
    const opx = -(sim.annualOpexUsd + sim.tariff.annualCarryUsd);
    const s1 = rev;
    const s2 = s1 + pnl;
    const s3 = s2 + pwr;
    const s4 = s3 + opx;
    wfCard.appendChild(
      renderWaterfallChart(
        [
          { label: "Physical Rev", subLabel: `$${sim.realizedSpot.toFixed(2)}/hr`, start: 0, end: s1, delta: rev, kind: "step" },
          { label: "Futures P&L", subLabel: `${inputs.hedgeRatioPct}% short`, start: s1, end: s2, delta: pnl, kind: "step" },
          { label: "Billed Power", subLabel: `${(sim.tariff.minFloorPct * 100).toFixed(0)}% floor`, start: s2, end: s3, delta: pwr, kind: "step" },
          { label: "OpEx & Carry", subLabel: "Site + LOC", start: s3, end: s4, delta: opx, kind: "step" },
          { label: "Hedged EBITDA", subLabel: `${sim.hedgedDscr.toFixed(2)}x DSCR`, start: 0, end: s4, delta: s4, kind: "total" },
        ],
        {
          title: `Annual Neocloud Cash-Flow Waterfall under ${sim.preset.label}`,
          desc: `Physical revenue ${fmtUsdCompact(rev)}, futures P&L ${fmtUsdCompact(pnl)}, power ${fmtUsdCompact(pwr)}, resulting in ${fmtUsdCompact(s4)} EBITDA vs ${fmtUsdCompact(sim.annualDebtServiceUsd)} debt service.`,
          debtServiceLine: sim.annualDebtServiceUsd,
        }
      )
    );

    // Chart 2: 0% -> 100% Hedge Ratio DSCR Sensitivity Curve
    const sensCard = el("div", "chart-card");
    sensCard.appendChild(el("h4", "chart-card-title", "Hedge Ratio Sensitivity: Spot Crash vs. Curtailment Rally"));
    sensCard.appendChild(
      renderLineChart(
        [
          {
            label: "Spot Crash (-40%)",
            values: curve.spotCrashDscr,
            lineClass: "chart-line-good",
            dotClass: "chart-dot-good",
            legendClass: "chart-bar-good",
          },
          {
            label: "Curtailment + Rally",
            values: curve.curtailmentRallyDscr,
            lineClass: "chart-line-alert",
            dotClass: "chart-dot-alert",
            legendClass: "chart-bar-alert",
          },
        ],
        {
          title: "DSCR sensitivity across 0% to 100% NYMEX GPU futures hedge ratios",
          desc: "Shows how increasing short hedge ratio lifts DSCR in a pure spot crash while lowering DSCR if grid curtailment coincides with a spot rally.",
          xLabels: curve.ratios.map((r) => `${r}%`),
          xTitle: "NYMEX 730 GPU-hr Futures Short Hedge Ratio",
          refLine: 1.0,
          refLabel: "1.0x Debt Service Breakeven",
        }
      )
    );
    hedgeChartsGrid.append(wfCard, sensCard);

    // Chart 3: Peak Liquidity & Collateral Stress Stack
    hedgeLiqWrap.replaceChildren();
    hedgeLiqWrap.appendChild(el("h4", "chart-card-title", `Peak Credit-Support & Margin Liquidity Stack (${sim.tariff.meta.shortName})`));
    hedgeLiqWrap.appendChild(
      renderHorizontalBarChart(
        [
          {
            label: "Utility Upfront Collateral",
            value: sim.tariff.collateralUsd,
            valueLabel: fmtUsdCompact(sim.tariff.collateralUsd),
            tone: "accent",
          },
          {
            label: "MAC Downgrade Call",
            value: sim.macShockUsd,
            valueLabel: fmtUsdCompact(sim.macShockUsd),
            tone: sim.macShockUsd > 0 ? "alert" : "muted",
          },
          {
            label: "Futures Variation Margin",
            value: sim.variationMarginCallUsd,
            valueLabel: fmtUsdCompact(sim.variationMarginCallUsd),
            tone: sim.variationMarginCallUsd > 0 ? "alert" : "muted",
          },
          {
            label: "Total Peak Liquidity Line",
            value: sim.peakLiquidityRequiredUsd,
            valueLabel: fmtUsdCompact(sim.peakLiquidityRequiredUsd),
            tone: sim.peakLiquidityRequiredUsd >= 150_000_000 ? "alert" : "good",
          },
        ],
        {
          title: "Peak liquidity line components combining utility collateral, MAC calls, and futures variation margin",
          leftPad: 170,
          dimZero: true,
        }
      )
    );
  };

  const renderContextualControls = () => {
    ctxRow.replaceChildren();
    if (inputs.jurisdiction === "tx_ercot") {
      const upBox = el("div", "calc-field");
      const upLbl = el("label", "calc-label", "ERCOT Allocated System Upgrades ($M)");
      upLbl.htmlFor = "calc-ercot-upgrades";
      const upInp = document.createElement("input");
      upInp.id = "calc-ercot-upgrades";
      upInp.type = "number";
      upInp.className = "calc-num-input";
      upInp.min = "0";
      upInp.max = "500";
      upInp.step = "5";
      upInp.value = String(inputs.ercotUpgradesM);
      upInp.addEventListener("input", () => {
        const v = Number(upInp.value);
        if (!Number.isFinite(v) || v < 0) return;
        inputs = normalizeInputs({ ...inputs, ercotUpgradesM: v });
        emitChange();
        renderOutputs(false);
      });
      upBox.append(upLbl, upInp);

      const ciacBox = el("div", "calc-field");
      const ciacLbl = el("label", "calc-label", "ERCOT Direct-Assign Cash CIAC ($M)");
      ciacLbl.htmlFor = "calc-ercot-ciac";
      const ciacInp = document.createElement("input");
      ciacInp.id = "calc-ercot-ciac";
      ciacInp.type = "number";
      ciacInp.className = "calc-num-input";
      ciacInp.min = "0";
      ciacInp.max = "250";
      ciacInp.step = "2";
      ciacInp.value = String(inputs.ercotCiacM);
      ciacInp.addEventListener("input", () => {
        const v = Number(ciacInp.value);
        if (!Number.isFinite(v) || v < 0) return;
        inputs = normalizeInputs({ ...inputs, ercotCiacM: v });
        emitChange();
        renderOutputs(false);
      });
      ciacBox.append(ciacLbl, ciacInp);
      ctxRow.append(upBox, ciacBox);
      ctxRow.classList.remove("hidden");
    } else if (inputs.jurisdiction === "oh_aep") {
      const stBox = el("div", "calc-field");
      stBox.appendChild(el("span", "calc-label", "AEP Ohio Sheet 223-4 Affiliated New Load Stacking"));
      const stToggle = el("div", "segmented-toggle");
      stToggle.id = "calc-ohio-stacking";
      stToggle.setAttribute("role", "group");
      stToggle.setAttribute("aria-label", "AEP Ohio affiliated load stacking");
      const b1 = el("button", `segmented-btn${inputs.ohioAffiliatedSites === 1 ? " active" : ""}`, "Single Campus");
      b1.type = "button";
      b1.setAttribute("aria-pressed", inputs.ohioAffiliatedSites === 1 ? "true" : "false");
      const b2 = el(
        "button",
        `segmented-btn${inputs.ohioAffiliatedSites === 2 ? " active" : ""}`,
        `2 Affiliated Sites (${(inputs.mw / 2).toFixed(0)} MW each)`
      );
      b2.type = "button";
      b2.setAttribute("aria-pressed", inputs.ohioAffiliatedSites === 2 ? "true" : "false");
      b1.addEventListener("click", () => {
        inputs = normalizeInputs({ ...inputs, ohioAffiliatedSites: 1 });
        emitChange();
        renderOutputs();
      });
      b2.addEventListener("click", () => {
        inputs = normalizeInputs({ ...inputs, ohioAffiliatedSites: 2 });
        emitChange();
        renderOutputs();
      });
      stToggle.append(b1, b2);
      stBox.appendChild(stToggle);

      const exBox = el("div", "calc-field");
      exBox.appendChild(el("span", "calc-label", "AEP Ohio Credit Exemption (A-/A3 + >10x Liquidity)"));
      const exToggle = el("div", "segmented-toggle");
      exToggle.id = "calc-ohio-exempt";
      exToggle.setAttribute("role", "group");
      exToggle.setAttribute("aria-label", "AEP Ohio A-/A3 and 10x liquidity collateral exemption");
      const exNo = el("button", `segmented-btn${!inputs.ohioExemptA3 ? " active" : ""}`, "Not Exempt (incl. BBB-/Baa3)");
      exNo.type = "button";
      exNo.setAttribute("aria-pressed", !inputs.ohioExemptA3 ? "true" : "false");
      const exYes = el("button", `segmented-btn${inputs.ohioExemptA3 ? " active" : ""}`, "Exempt (A-/A3 & >10x Cash)");
      exYes.type = "button";
      exYes.setAttribute("aria-pressed", inputs.ohioExemptA3 ? "true" : "false");
      exNo.addEventListener("click", () => {
        inputs = normalizeInputs({ ...inputs, ohioExemptA3: false });
        emitChange();
        renderOutputs();
      });
      exYes.addEventListener("click", () => {
        inputs = normalizeInputs({ ...inputs, ohioExemptA3: true });
        emitChange();
        renderOutputs();
      });
      exToggle.append(exNo, exYes);
      exBox.appendChild(exToggle);

      ctxRow.append(stBox, exBox);
      ctxRow.classList.remove("hidden");
    } else if (inputs.jurisdiction === "uk_ofgem") {
      const rateBox = el("div", "calc-field");
      const rateLbl = el("label", "calc-label", `Ofgem Proposed DCCF Rate (${inputs.ukDccfRatePct.toFixed(1)}% of £9.5M/MW)`);
      rateLbl.htmlFor = "calc-uk-dccf";
      const rateRange = document.createElement("input");
      rateRange.id = "calc-uk-dccf";
      rateRange.type = "range";
      rateRange.className = "calc-range";
      rateRange.min = "2.5";
      rateRange.max = "7.5";
      rateRange.step = "0.5";
      rateRange.value = String(inputs.ukDccfRatePct);
      rateRange.addEventListener("input", () => {
        inputs = normalizeInputs({ ...inputs, ukDccfRatePct: Number(rateRange.value) });
        rateLbl.textContent = `Ofgem Proposed DCCF Rate (${inputs.ukDccfRatePct.toFixed(1)}% of £9.5M/MW)`;
        emitChange();
        renderOutputs(false);
      });
      rateBox.append(rateLbl, rateRange);

      const fxBox = el("div", "calc-field");
      const fxLbl = el("label", "calc-label", "GBP / USD FX Rate");
      fxLbl.htmlFor = "calc-gbp-usd";
      const fxInp = document.createElement("input");
      fxInp.id = "calc-gbp-usd";
      fxInp.type = "number";
      fxInp.className = "calc-num-input";
      fxInp.min = "0.8";
      fxInp.max = "2.0";
      fxInp.step = "0.01";
      fxInp.value = String(inputs.gbpUsdRate);
      fxInp.addEventListener("input", () => {
        const v = Number(fxInp.value);
        if (!Number.isFinite(v) || v < 0.8) return;
        inputs = normalizeInputs({ ...inputs, gbpUsdRate: v });
        emitChange();
        renderOutputs(false);
      });
      fxBox.append(fxLbl, fxInp);
      ctxRow.append(rateBox, fxBox);
      ctxRow.classList.remove("hidden");
    } else {
      ctxRow.classList.add("hidden");
    }
  };

  let lastComparison = [];

  const renderOutputs = (refreshCtx = true) => {
    if (refreshCtx) renderContextualControls();
    credOhioHint.classList.toggle("hidden", inputs.jurisdiction !== "oh_aep");
    const res = computeJurisdictionStressTest(inputs);
    const allRows = computeAllJurisdictionsComparison(inputs);
    lastComparison = allRows;

    // Status Banner (Proposed / Below Threshold warning)
    statusBanner.replaceChildren();
    if (res.belowThreshold) {
      statusBanner.className = "banner banner-amber calc-status-banner";
      statusBanner.textContent = `Below tariff threshold: ${inputs.mw} MW is below ${res.meta.shortName}'s ${res.meta.thresholdMw} MW applicability threshold (${res.meta.docket}). Increase MW above ${res.meta.thresholdMw} MW to stress-test covered liabilities.`;
    } else if (res.meta.isProposed) {
      statusBanner.className = "banner banner-amber calc-status-banner";
      statusBanner.textContent = `Proposed Rule (${res.meta.legalStatus}): ${res.meta.fullName} reflects Ofgem's consultation Option 1A range (£237.5k–£712.5k/MW) and is not yet final law.`;
    } else {
      statusBanner.className = "calc-status-banner hidden";
    }

    // 4-Card KPI Strip
    kpiGrid.replaceChildren();
    const addKpi = (id, label, value, sub, accent = false) => {
      const card = el("article", `calc-kpi-card${accent ? " calc-kpi-accent" : ""}`);
      card.id = id;
      card.appendChild(el("div", "calc-kpi-label", label));
      card.appendChild(el("div", "calc-kpi-val", value));
      card.appendChild(el("div", "calc-kpi-sub", sub));
      kpiGrid.appendChild(card);
    };

    // Card 1: Collateral
    let colVal = fmtUsdCompact(res.collateralUsd);
    let colSub = `Annual carry (${(res.locBps / 100).toFixed(2)}%): ${fmtUsdCompact(res.annualCarryUsd)}/yr`;
    if (res.meta.id === "uk_ofgem" && res.collateralNativeGbp !== null) {
      colVal = `${fmtGbpCompact(res.collateralNativeGbp)} (${fmtUsdCompact(res.collateralUsd)})`;
      colSub = `100% CUSC Sec. 15 secured · Returned at energisation`;
    } else if (res.meta.id === "va_dominion" && !res.belowThreshold) {
      colSub =
        inputs.creditProfile === "ig"
          ? `70% exempt ($450k/MVA) · MAC downgrade call: +${fmtUsdCompact(res.downgradeShockUsd)}`
          : `Non-exempt ($1.5M/MVA) · +${fmtUsdCompact(res.collateralNonIgUsd - res.collateralIgUsd)} vs. IG customer`;
    } else if (res.meta.id === "oh_aep" && !res.belowThreshold) {
      if (inputs.ohioExemptA3) {
        colVal = "$0 (A-/A3 + >10x exempt)";
        colSub = `Waived via BOTH A-/A3 rating & >10x audited cash · Loss of exemption triggers +${fmtUsdCompact(res.downgradeShockUsd)} (50% min)`;
      } else {
        colSub = `50% of 8-yr post-ramp min charges (ramp excl.) · Annual carry (${(res.locBps / 100).toFixed(2)}%): ${fmtUsdCompact(res.annualCarryUsd)}/yr · BBB-/Baa3 not exempt (A-/A3 + >10x req.; no surety bonds)`;
      }
    } else if (res.collateralUsd === 0 && !res.belowThreshold) {
      colVal = "Tariff floor (no $/MW formula)";
      colSub = "Primary credit exposure sits in contracted minimum billing & exit fees";
    }
    addKpi("calc-kpi-collateral", "Upfront Credit Support / Collateral", colVal, colSub, res.collateralUsd >= 50_000_000);

    // Card 2: Minimum Contracted Obligation
    const minVal =
      res.nominalMinCommitmentUsd > 0
        ? fmtUsdCompact(res.nominalMinCommitmentUsd)
        : res.meta.id === "tx_ercot"
          ? "No retail floor (§25.194)"
          : res.meta.id === "uk_ofgem"
            ? ">=20% / 1-yr offtaker gate"
            : "$0 (below threshold)";
    const minSub =
      res.nominalMinCommitmentUsd > 0
        ? `${res.minBillingMw.toFixed(1)} MW floor (${(res.minFloorPct * 100).toFixed(1)}%) × ${res.termYears}-yr term @ $${res.effectiveRateMwh.toFixed(1)}/MWh`
        : res.meta.id === "tx_ercot"
          ? "24-mo energization window (separate §25.193 min-bill rules)"
          : res.meta.id === "uk_ofgem"
            ? "M6.Dc binding compute offtaker gate for lease/sale sites"
            : "Increase load to modeled threshold";
    addKpi("calc-kpi-minbill", "Nominal Contracted Min. Floor", minVal, minSub, false);

    // Card 3: Exit / Withdrawal Exposure
    addKpi(
      "calc-kpi-exit",
      "Exit / Withdrawal Exposure",
      fmtUsdCompact(res.exitExposureUsd),
      res.exitExposureLabel,
      false
    );

    // Card 4: Implied Fixed Power + Carry Floor ($/GPU-hr)
    const stressDelta = res.gpuStress.total - res.gpuBase.total;
    addKpi(
      "calc-kpi-gpuhr",
      `Power + Carry Floor (${res.gpu.id.toUpperCase()})`,
      `${fmtGpuHr(res.gpuBase.total)} → ${fmtGpuHr(res.gpuStress.total)} /GPU-hr`,
      `${inputs.baseUtilPct}% base vs. ${inputs.stressUtilPct}% stress (+${fmtGpuHr(stressDelta)}/hr unhedged volume squeeze · ${Math.round(res.totalGpus).toLocaleString("en-US")} GPUs)`,
      stressDelta >= 0.03
    );

    // SEC EDGAR Revolver L/C Fee-Drag Benchmark Strip (Report 04 primary-filing spreads)
    lcBenchCard.replaceChildren();
    if (!res.belowThreshold && res.collateralUsd > 0) {
      const carryComp = computeRevolverCarryComparison(res);
      lcBenchCard.classList.remove("hidden");

      const lcHead = el("div", "calc-lc-bench-head");
      const lcTitleWrap = el("div");
      lcTitleWrap.appendChild(
        el("h3", "calc-subhead", `Bank Revolver L/C Fee-Drag Benchmarks (${fmtUsdCompact(res.collateralUsd)} Collateral)`)
      );
      lcTitleWrap.appendChild(
        el(
          "p",
          "calc-lc-bench-sub",
          `Apply verified 2026 SEC EDGAR revolver spreads (Report 04) to compare annual L/C carry: IG REIT (77.5 bps on ${fmtUsdCompact(res.collateralIgUsd)}) = ${fmtUsdCompact(carryComp.igReitAnnualUsd)}/yr vs. HPC Dev (175–225 bps on ${fmtUsdCompact(res.collateralNonIgUsd)}) = ${fmtUsdCompact(carryComp.dev175AnnualUsd)}–${fmtUsdCompact(carryComp.dev225AnnualUsd)}/yr.`
        )
      );
      const lcLinks = el("div", "card-links");
      const compsLink = el("a", "btn btn-subtle btn-sm", "Compare 9-Issuer Comps →");
      compsLink.href = "#exposure?mode=comps";
      const rep4Link = el("a", "btn btn-subtle btn-sm", "Report 04 →");
      rep4Link.href = "reports/dc-loans-powered-shell.html";
      lcLinks.append(compsLink, rep4Link);
      lcHead.append(lcTitleWrap, lcLinks);
      lcBenchCard.appendChild(lcHead);

      const pillRow = el("div", "calc-lc-bench-pills");
      pillRow.setAttribute("role", "group");
      pillRow.setAttribute("aria-label", "Apply verified bank revolver L/C fee benchmark");
      for (const bm of REVOLVER_LC_BENCHMARKS) {
        const isCurrent =
          inputs.creditProfile === bm.creditProfile &&
          Math.abs((bm.creditProfile === "ig" ? inputs.locFeeBpsIg : inputs.locFeeBpsNonIg) - bm.bps) < 0.01;
        const btn = el("button", `chip calc-lc-pill${isCurrent ? " active" : ""}`, bm.label);
        btn.type = "button";
        btn.dataset.lcBench = bm.id;
        btn.setAttribute("aria-pressed", isCurrent ? "true" : "false");
        btn.title = bm.detail;
        btn.addEventListener("click", () => {
          const patch =
            bm.creditProfile === "ig"
              ? { creditProfile: "ig", locFeeBpsIg: bm.bps }
              : { creditProfile: "non_ig", locFeeBpsNonIg: bm.bps };
          inputs = normalizeInputs({ ...inputs, ...patch });
          syncCreditBtns();
          for (const c of advControls) c.inp.value = String(inputs[c.key]);
          emitChange();
          renderOutputs(false);
        });
        pillRow.appendChild(btn);
      }
      lcBenchCard.appendChild(pillRow);
    } else {
      lcBenchCard.classList.add("hidden");
    }

    // Formula Breakdown & Citations Card
    breakdownCard.replaceChildren();
    const bTop = el("div", "calc-breakdown-head");
    const bTitle = el("h3", "calc-subhead", `${res.meta.fullName} — Formula Breakdown & Primary Citations`);
    const bLinks = el("div", "card-links");
    if (res.meta.docketId && docketsById && docketsById.has(res.meta.docketId)) {
      const dA = el("a", "", `Open docket (${res.meta.docket}) →`);
      dA.href = `#dockets/${encodeURIComponent(res.meta.docketId)}`;
      bLinks.appendChild(dA);
    }
    bLinks.appendChild(safeExternalLink(res.meta.sourceUrl, `${res.meta.sourceName} ↗`));
    if (res.meta.companionUrl) {
      bLinks.appendChild(safeExternalLink(res.meta.companionUrl, `${res.meta.companionLabel} ↗`));
    }
    bTop.append(bTitle, bLinks);
    breakdownCard.appendChild(bTop);

    const fList = el("ul", "calc-formula-list");
    for (const fl of res.formulaLines) {
      const li = el("li", "calc-formula-item");
      const badgeCls = fl.kind === "mandated" ? "badge badge-primary-doc" : "badge badge-secondary";
      const badgeTxt = fl.kind === "mandated" ? "Tariff rule" : "Assumption";
      li.appendChild(el("span", badgeCls, badgeTxt));
      li.appendChild(el("strong", "", ` ${fl.label}: `));
      li.appendChild(document.createTextNode(fl.detail));
      fList.appendChild(li);
    }
    breakdownCard.appendChild(fList);

    if (res.creditGateNote) {
      const noteBox = el("div", "callout-box calc-credit-callout");
      noteBox.appendChild(el("span", "callout-label", "Credit & Underwriting Note:"));
      noteBox.appendChild(document.createTextNode(res.creditGateNote));
      breakdownCard.appendChild(noteBox);
    }

    // 6-Jurisdiction Side-by-Side Comparison Table
    compSection.replaceChildren();
    compSection.appendChild(
      el(
        "h3",
        "calc-subhead",
        `6-Jurisdiction Side-by-Side Comparison (${inputs.mw} MW · ${inputs.creditProfile === "ig" ? "Investment-Grade" : "Non-IG Neocloud / SPV"} · ${res.gpu.label})`
      )
    );
    compSection.appendChild(
      el(
        "p",
        "matrix-intro",
        "Click any jurisdiction row to spotlight its full formula breakdown and primary citations above."
      )
    );

    const tWrap = el("div", "table-wrap");
    const tbl = el("table", "matrix-table calc-comp-table");
    tbl.id = "calc-comparison-table";
    const thead = el("thead");
    const hr = el("tr");
    for (const h of [
      "Jurisdiction & Status",
      "Threshold",
      "Upfront Collateral",
      "Min. Floor & Term",
      "Exit / Forfeiture",
      `$/GPU-hr (${inputs.baseUtilPct}% → ${inputs.stressUtilPct}%)`,
    ]) {
      hr.appendChild(el("th", "", h));
    }
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = el("tbody");
    for (const row of allRows) {
      const isSelected = row.meta.id === inputs.jurisdiction;
      const tr = el("tr", `calc-comp-row${isSelected ? " is-active" : ""}`);
      tr.dataset.jurId = row.meta.id;

      const tdJur = el("td");
      tdJur.dataset.label = "Jurisdiction & Status";
      const jBtn = el("button", "calc-row-select-btn", row.meta.shortName);
      jBtn.type = "button";
      jBtn.setAttribute("aria-pressed", isSelected ? "true" : "false");
      jBtn.addEventListener("click", () => {
        inputs = normalizeInputs({ ...inputs, jurisdiction: row.meta.id });
        jurSelect.value = inputs.jurisdiction;
        emitChange();
        renderOutputs();
      });
      tdJur.appendChild(jBtn);
      tdJur.appendChild(
        el("div", "calc-row-status", `${row.meta.docket} · ${row.meta.legalStatus}`)
      );
      tr.appendChild(tdJur);

      const tdThr = el("td", "date-stamp", `${row.meta.thresholdMw} MW+`);
      tdThr.dataset.label = "Threshold";
      tr.appendChild(tdThr);

      const tdCol = el("td", "date-stamp");
      tdCol.dataset.label = "Upfront Collateral";
      if (row.belowThreshold) {
        tdCol.textContent = "Below threshold";
      } else if (row.meta.id === "uk_ofgem" && row.collateralNativeGbp !== null) {
        tdCol.textContent = `${fmtGbpCompact(row.collateralNativeGbp)} (${fmtUsdCompact(row.collateralUsd)})`;
      } else if (row.meta.id === "oh_aep") {
        tdCol.textContent =
          row.collateralUsd > 0
            ? `${fmtUsdCompact(row.collateralUsd)}${inputs.creditProfile === "ig" && !inputs.ohioExemptA3 ? " (A-/A3 req.)" : ""}`
            : "$0 (A-/A3 + >10x exempt)";
      } else if (row.collateralUsd > 0) {
        tdCol.textContent = fmtUsdCompact(row.collateralUsd);
      } else {
        tdCol.textContent = "— (min-bill tariff)";
      }
      tr.appendChild(tdCol);

      const tdFloor = el("td");
      tdFloor.dataset.label = "Min. Floor & Term";
      if (row.belowThreshold) {
        tdFloor.textContent = "Below threshold";
      } else if (row.nominalMinCommitmentUsd > 0) {
        tdFloor.textContent = `${(row.minFloorPct * 100).toFixed(1)}% · ${row.termYears} yrs (${fmtUsdCompact(row.nominalMinCommitmentUsd)})`;
      } else if (row.meta.id === "tx_ercot") {
        tdFloor.textContent = "24-mo energization window";
      } else {
        tdFloor.textContent = ">=20% / 1-yr offtaker gate";
      }
      tr.appendChild(tdFloor);

      const tdExit = el("td", "date-stamp", row.belowThreshold ? "—" : fmtUsdCompact(row.exitExposureUsd));
      tdExit.dataset.label = "Exit / Forfeiture";
      tr.appendChild(tdExit);

      const tdGpu = el("td", "date-stamp");
      tdGpu.dataset.label = `$/GPU-hr (${inputs.baseUtilPct}% → ${inputs.stressUtilPct}%)`;
      const delta = row.gpuStress.total - row.gpuBase.total;
      tdGpu.textContent = `${fmtGpuHr(row.gpuBase.total)} → ${fmtGpuHr(row.gpuStress.total)} (+${fmtGpuHr(delta)})`;
      tr.appendChild(tdGpu);

      tbody.appendChild(tr);
    }

    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    compSection.appendChild(tWrap);

    renderHedgeOutputs();
  };

  exportBtn.addEventListener("click", () => {
    const headers = [
      "jurisdiction",
      "region",
      "docket",
      "legalStatus",
      "contractedMw",
      "creditProfile",
      "gpuProfile",
      "thresholdMw",
      "belowThreshold",
      "upfrontCollateralUsd",
      "upfrontCollateralGbp",
      "downgradeShockUsd",
      "minFloorPct",
      "termYears",
      "nominalMinCommitmentUsd",
      "exitExposureUsd",
      "baseUtilPct",
      "basePowerCarryPerGpuHrUsd",
      "stressUtilPct",
      "stressPowerCarryPerGpuHrUsd",
      "sourceUrl",
    ];
    const rows = lastComparison.map((r) => [
      r.meta.fullName,
      r.meta.region,
      r.meta.docket,
      r.meta.legalStatus,
      inputs.mw,
      inputs.creditProfile,
      inputs.gpuProfile,
      r.meta.thresholdMw,
      r.belowThreshold,
      Math.round(r.collateralUsd),
      r.collateralNativeGbp !== null ? Math.round(r.collateralNativeGbp) : "",
      Math.round(r.downgradeShockUsd),
      Number((r.minFloorPct * 100).toFixed(2)),
      r.termYears,
      Math.round(r.nominalMinCommitmentUsd),
      Math.round(r.exitExposureUsd),
      inputs.baseUtilPct,
      r.gpuBase.total.toFixed(4),
      inputs.stressUtilPct,
      r.gpuStress.total.toFixed(4),
      r.meta.sourceUrl,
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(
      headers,
      rows,
      `regwatch-stress-test-${inputs.mw}mw-${inputs.creditProfile}-${stamp}.csv`
    );
  });

  resetBtn.addEventListener("click", () => {
    inputs = normalizeInputs({ ...DEFAULT_INPUTS });
    jurSelect.value = inputs.jurisdiction;
    mwNum.value = String(inputs.mw);
    mwRange.value = String(inputs.mw);
    syncCreditBtns();
    syncGpuBtns();
    syncShockBtns();
    hedgeLtvCtrl.inp.value = String(inputs.debtLtvPct);
    hedgeRateCtrl.inp.value = String(inputs.debtRatePct);
    hedgeSpotCtrl.inp.value = String(inputs.spotGpuHr);
    hrRange.value = String(inputs.hedgeRatioPct);
    hrValEl.textContent = `${inputs.hedgeRatioPct}%`;
    for (const c of advControls) c.inp.value = String(inputs[c.key]);
    emitChange();
    renderOutputs();
  });

  for (const { btn, preset } of presetBtns) {
    btn.addEventListener("click", () => {
      inputs = normalizeInputs({ ...DEFAULT_INPUTS, ...preset.patch });
      jurSelect.value = inputs.jurisdiction;
      mwNum.value = String(inputs.mw);
      mwRange.value = String(Math.min(500, Math.max(25, inputs.mw)));
      syncCreditBtns();
      syncGpuBtns();
      syncShockBtns();
      hedgeLtvCtrl.inp.value = String(inputs.debtLtvPct);
      hedgeRateCtrl.inp.value = String(inputs.debtRatePct);
      hedgeSpotCtrl.inp.value = String(inputs.spotGpuHr);
      hrRange.value = String(inputs.hedgeRatioPct);
      hrValEl.textContent = `${inputs.hedgeRatioPct}%`;
      activeSubTab = preset.subTab;
      syncSubTabs();
      for (const pb of presetBtns) {
        pb.btn.classList.toggle("is-active", pb.preset.id === preset.id);
      }
      emitChange();
      renderOutputs();
    });
  }

  renderOutputs();
  return section;
}
