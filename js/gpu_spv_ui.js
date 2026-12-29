/**
 * Compute & Power RegWatch — Interactive GPU SPV Amortization, Contract-Tail &
 * Residual-Value Waterfall UI (v1.4 — Post Stage 4 v1.3 Verification).
 *
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 * Hydrates facility sizes, spreads, maturities, min DSCRs & URLs from data/credit_deals.json
 * and Q3 2026 (Sep 30) ASC 820 BDC marks from data/bdc_private_credit.json.
 */

import {
  DEFAULT_GPU_SPV_INPUTS,
  FACILITY_ORDER,
  FACILITY_PROFILES,
  buildResidualSensitivityGrid,
  comparisonToCsv,
  computeGpuSpvModel,
  normalizeGpuSpvInputs,
  resolveFacility,
  runFacilityComparison,
  scheduleToCsv,
} from "./gpu_spv_model.js?v=20261229b";
import {
  renderHorizontalBarChart,
  renderWaterfallChart,
} from "./charts.js?v=20261229b";
import { triggerDownload } from "./csv.js?v=20261229b";
import { createShareButton } from "./share.js?v=20261229b";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function safeExternalLink(url, label, className = "") {
  const a = document.createElement("a");
  if (className) a.className = className;
  a.href = typeof url === "string" && url.startsWith("https://") ? url : "#";
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  a.textContent = label;
  return a;
}

function fmtUsdM(val, decimals = 1) {
  if (val === null || val === undefined) return "N/A";
  const n = Number(val);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-6) return "$0";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(2)}B`;
  return `${sign}$${abs.toFixed(decimals)}M`;
}

function fmtSignedUsdM(val, decimals = 1) {
  if (val === null || val === undefined) return "N/A";
  const n = Number(val);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-6) return "$0";
  return n > 0 ? `+${fmtUsdM(n, decimals)}` : fmtUsdM(n, decimals);
}

function fmtDscr(val) {
  if (val === null || val === undefined) return "N/A";
  return `${Number(val).toFixed(2)}x`;
}

function fmtTailRateHr(val, status = "ok") {
  if (status === "debt_paid_off") return "N/A (Debt Paid Off)";
  if (val === null || val === undefined || status === "no_tail") return "N/A (No Tail)";
  return `$${Number(val).toFixed(2)}/GPU-hr`;
}

function statusBadgeClass(status) {
  if (
    status === "spv_lender_loss" ||
    status === "holdco_guarantee_call" ||
    status === "corporate_refi_shortfall" ||
    status === "payment_shortfall" ||
    status === "dscr_event_of_default"
  ) {
    return "status-alert";
  }
  if (status === "ltc_breach" || status === "cash_trap" || status === "renewal_prepay_triggered") {
    return "status-pending";
  }
  return "status-adopted";
}

const GPU_SPV_PRESETS = [
  {
    id: "crwv_ddtl55_base",
    kicker: "2-Yr Tail + Sec. 2.09(b)(iii) Resize",
    question: "CoreWeave DDTL 5.5 ($2.6B): Filed 70% Cap, s.6.12(b) Step-Down Reserve & 2-Yr Tail (-45%)",
    patch: {
      facilityId: "crwv_ddtl_55",
      sofrPct: 4.25,
      ...FACILITY_PROFILES.crwv_ddtl_55.defaults,
    },
  },
  {
    id: "crwv_ddtl55_shock",
    kicker: "Delay + As-Due HoldCo Calls",
    question: "CoreWeave DDTL 5.5: +2Q Energization Delay + 3-Yr Silicon Life (-60% Tail)",
    patch: {
      facilityId: "crwv_ddtl_55",
      sofrPct: 4.25,
      ...FACILITY_PROFILES.crwv_ddtl_55.defaults,
      energizationDelayQuarters: 2,
      tailRateHaircutPct: 60.0,
      siliconEconomicLifeYrs: 3.0,
      secondaryMarketHaircutPct: 45.0,
    },
  },
  {
    id: "crwv_ddtl45_nonrecourse",
    kicker: "Bad-Acts-Only (Illustrative 14Q Anchor)",
    question: "CoreWeave DDTL 4.5 ($4.35B): Non-Recourse SPV — Illustrative 14Q Anchor / 20Q Amort",
    patch: {
      facilityId: "crwv_ddtl_45",
      sofrPct: 4.25,
      ...FACILITY_PROFILES.crwv_ddtl_45.defaults,
    },
  },
  {
    id: "iren_hw3_termination",
    kicker: "Limited Remarketing Guarantee Active",
    question: "IREN Hardware 3 ($3.6B): Microsoft Tranche Termination Stress (Q12 Exit)",
    patch: {
      facilityId: "iren_hw3",
      sofrPct: 4.25,
      ...FACILITY_PROFILES.iren_hw3.defaults,
      anchorContractQuarters: 12,
      tailRateHaircutPct: 55.0,
      siliconEconomicLifeYrs: 3.5,
      irenTrancheTerminated: true,
    },
  },
];

export function renderGpuSpvModelView(dealsDoc, bdcDoc, opts = {}) {
  const section = el("section", "matrix-section calc-section shell-model-section");
  section.id = "gpu-spv-model-section";

  const rawInitFid = opts.initialInputs && opts.initialInputs.facilityId;
  const initialFid = (typeof rawInitFid === "string" && Object.prototype.hasOwnProperty.call(FACILITY_PROFILES, rawInitFid))
    ? rawInitFid
    : "crwv_ddtl_55";

  let inputs = normalizeGpuSpvInputs(
    {
      sofrPct: DEFAULT_GPU_SPV_INPUTS.sofrPct,
      ...FACILITY_PROFILES[initialFid].defaults,
      ...(opts.initialInputs || {}),
      facilityId: initialFid,
    },
    resolveFacility(initialFid, dealsDoc)
  );
  let lastResult = null;
  let lastComparison = [];

  const emitChange = () => {
    if (typeof opts.onParamsChange === "function") {
      opts.onParamsChange({ ...inputs });
    }
  };

  // Header
  const head = el("div", "calc-header-row");
  const titleWrap = el("div", "calc-title-wrap");
  const h2 = el("h2", "section-title", "GPU SPV Amortization, Contract-Tail & Residual-Value Waterfall");
  const sub = el(
    "p",
    "section-sub",
    "Interactive quarterly debt-service, arrears-priority, renewal-resizing, and Year 4–6 silicon residual recovery model across four filed 2026 GPU credit facilities (CoreWeave DDTL 5.5 & 4.5, IREN Hardware 3, Nebius Corporate Bridge) alongside Q3 2026 (Sep 30) ASC 820 BDC reference marks."
  );
  titleWrap.append(h2, sub);

  const actionsWrap = el("div", "calc-header-actions");
  actionsWrap.appendChild(
    createShareButton({
      id: "gpu-spv-share-btn",
      label: "Copy scenario link",
      className: "btn btn-subtle btn-sm share-trigger-btn",
      ariaLabel: "Copy GPU SPV Waterfall scenario link",
      getShareData: () => ({
        url: window.location.href,
        title: `GPU SPV Waterfall: ${lastResult ? lastResult.facility.shortLabel : inputs.facilityId}`,
        text: lastResult
          ? `Modeled ${lastResult.facility.shortLabel}: ${lastResult.waterfallSummary.stressLabel} (Q${lastResult.contractExpirySnapshot.expiryQuarter} claim ${fmtUsdM(lastResult.contractExpirySnapshot.totalClaimAtExpiryM)}) on Compute & Power RegWatch`
          : "GPU SPV Amortization, Contract-Tail & Residual-Value Waterfall on Compute & Power RegWatch",
      }),
    })
  );
  const csvBtn = el("button", "btn btn-subtle btn-sm", "Export Waterfall CSV");
  csvBtn.type = "button";
  csvBtn.id = "gpu-spv-export-waterfall-btn";
  csvBtn.addEventListener("click", () => {
    if (!lastResult) return;
    triggerDownload(
      "\uFEFF" + scheduleToCsv(lastResult),
      `gpu-spv-waterfall-${inputs.facilityId}.csv`,
      "text/csv;charset=utf-8"
    );
  });
  const compCsvBtn = el("button", "btn btn-subtle btn-sm", "Export 4-Facility CSV");
  compCsvBtn.type = "button";
  compCsvBtn.id = "gpu-spv-export-comp-btn";
  compCsvBtn.addEventListener("click", () => {
    if (!lastComparison.length) return;
    triggerDownload(
      "\uFEFF" + comparisonToCsv(lastComparison),
      "gpu-spv-4facility-comparison.csv",
      "text/csv;charset=utf-8"
    );
  });
  const jsonBtn = el("button", "btn btn-subtle btn-sm", "Export JSON");
  jsonBtn.type = "button";
  jsonBtn.id = "gpu-spv-export-json-btn";
  jsonBtn.addEventListener("click", () => {
    if (!lastResult) return;
    triggerDownload(
      JSON.stringify({ result: lastResult, comparison: lastComparison }, null, 2),
      `gpu-spv-model-${inputs.facilityId}.json`,
      "application/json"
    );
  });
  actionsWrap.append(csvBtn, compCsvBtn, jsonBtn);
  head.append(titleWrap, actionsWrap);
  section.appendChild(head);

  // Quickstart Drawer
  const guideBox = el("details", "shell-guide-drawer");
  const guideSummary = el("summary", "shell-guide-summary", "New to this model? Read the 60-second guide (what it tests & how to read it)");
  const guideBody = el("div", "shell-guide-body");
  guideBody.appendChild(
    el(
      "p",
      "shell-guide-lead",
      "GPU-backed credit facilities borrow billions against frontier clusters whose anchor customer contracts can expire 1–2 years before final loan maturity. This model tests arrears priority, DDTL 5.5's Section 2.09(b)(iii) renewal resizing prepayment, and who bears Year 4–6 silicon residual losses when rental rates drop or energization slips."
    )
  );
  const guideGrid = el("div", "shell-guide-grid");
  const guideSteps = [
    ["1. Pick a Filed Facility or Preset", "Compare CoreWeave DDTL 5.5 (70% draw cap, $260M s.6.12(b) reserve, s.2.09(b)(iii) renewal call, unconditional HoldCo guarantee) vs. DDTL 4.5 (bad-acts-only non-recourse SPV, 1.15x DSCR) vs. IREN Hardware 3 (65% LTC trigger, explicit Remarketing Guarantee toggle) vs. Nebius $3.5B direct corporate 1-yr bridge."],
    ["2. Stress the Contract Tail & Delay", "Energization delays permanently eat into the fixed anchor contract window ($0 revenue during delay while interest & principal accrue). Full customer prepayments amortize across active anchor quarters (zero vanishing forfeiture; any uncredited balance if delay >= anchor is tracked in uncreditedPrepaymentLiabilityM)."],
    ["3. Trace Recourse vs. Silicon Residual", "Compare pre-renewal claims at contract expiry against 5–6 yr GAAP NBV vs. 3–4 yr economic silicon resale value. See whether losses hit SPV Lenders (DDTL 4.5 / non-terminated IREN), trigger HoldCo calls (DDTL 5.5 / terminated IREN), or create a Corporate Refi Gap (Nebius)."],
  ];
  for (const [stTitle, stDesc] of guideSteps) {
    const card = el("div", "shell-guide-card");
    card.append(el("strong", "shell-guide-card-title", stTitle), el("p", "shell-guide-card-desc", stDesc));
    guideGrid.appendChild(card);
  }
  guideBody.appendChild(guideGrid);
  guideBox.append(guideSummary, guideBody);
  section.appendChild(guideBox);

  // Preset Cards
  const presetStrip = el("div", "shell-preset-strip");
  for (const p of GPU_SPV_PRESETS) {
    const btn = el("button", "shell-preset-card");
    btn.type = "button";
    const preview = computeGpuSpvModel(dealsDoc, bdcDoc, p.patch);
    const kick = el("span", "shell-preset-kicker", p.kicker);
    const qEl = el("strong", "shell-preset-q", p.question);
    const stat = el(
      "span",
      "shell-preset-stat",
      `Claim @ Expiry: ${fmtUsdM(preview.contractExpirySnapshot.totalClaimAtExpiryM)} · ${preview.waterfallSummary.stressLabel}`
    );
    btn.append(kick, qEl, stat);
    btn.addEventListener("click", () => {
      inputs = normalizeGpuSpvInputs(
        {
          sofrPct: DEFAULT_GPU_SPV_INPUTS.sofrPct,
          ...FACILITY_PROFILES[p.patch.facilityId].defaults,
          ...p.patch,
        },
        resolveFacility(p.patch.facilityId, dealsDoc)
      );
      syncControlsFromInputs();
      emitChange();
      renderOutputs();
    });
    presetStrip.appendChild(btn);
  }
  section.appendChild(presetStrip);

  // Controls Grid
  const controlsPanel = el("div", "calc-controls-panel shell-controls-panel");
  const controlsMap = {};
  let tailUtilHintEl = null;
  let prepayHintEl = null;

  const makeField = (labelText, inputEl, hintText = "") => {
    const wrap = el("label", "calc-field");
    wrap.appendChild(el("span", "calc-field-label", labelText));
    wrap.appendChild(inputEl);
    const hintNode = hintText ? el("span", "calc-field-hint", hintText) : null;
    if (hintNode) wrap.appendChild(hintNode);
    return { wrap, hintNode };
  };

  const commitNormalizedInputs = () => {
    inputs = normalizeGpuSpvInputs(inputs, resolveFacility(inputs.facilityId, dealsDoc));
    syncControlsFromInputs();
    emitChange();
    renderOutputs();
  };

  // Row 1: Facility & Structure
  const row1 = el("div", "calc-controls-grid");

  const facSel = el("select", "calc-input");
  for (const fid of FACILITY_ORDER) {
    const opt = document.createElement("option");
    opt.value = fid;
    opt.textContent = FACILITY_PROFILES[fid].shortLabel;
    facSel.appendChild(opt);
  }
  facSel.addEventListener("change", () => {
    const nextFid = facSel.value;
    inputs = {
      sofrPct: inputs.sofrPct,
      ...FACILITY_PROFILES[nextFid].defaults,
      facilityId: nextFid,
    };
    commitNormalizedInputs();
  });
  controlsMap.facilityId = facSel;
  row1.appendChild(makeField("Filed Facility", facSel, "Resets to facility-specific filed/default terms").wrap);

  const amortSel = el("select", "calc-input");
  for (const [val, lbl] of [
    ["level_debt_service", "Level-Annuity % of Adjusted Loan (s.2.08 Proxy)"],
    ["straight_line", "Straight-Line (Adjusted Loan Amount)"],
    ["partial_balloon", "Partial / Full Bullet Balloon"],
  ]) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = lbl;
    amortSel.appendChild(opt);
  }
  amortSel.addEventListener("change", () => {
    inputs.amortProfile = amortSel.value;
    if (inputs.amortProfile !== "partial_balloon") {
      inputs.balloonPct = 0.0;
    } else if (inputs.balloonPct === 0) {
      const defBal = FACILITY_PROFILES[inputs.facilityId].defaults.balloonPct;
      inputs.balloonPct = defBal > 0 ? defBal : 40.0;
    }
    commitNormalizedInputs();
  });
  controlsMap.amortProfile = amortSel;
  row1.appendChild(makeField("Amortization Shape", amortSel, "Illustrative shape (Schedule 2.08 % omitted)").wrap);

  const makeNumInput = (key, min, max, step, isInt = false) => {
    const inp = el("input", "calc-input");
    inp.type = "number";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.addEventListener("change", () => {
      const parsed = isInt ? parseInt(inp.value, 10) : parseFloat(inp.value);
      if (Number.isFinite(parsed)) {
        inputs[key] = parsed;
      }
      commitNormalizedInputs();
    });
    controlsMap[key] = inp;
    return inp;
  };

  row1.appendChild(makeField("Balloon % (if Balloon)", makeNumInput("balloonPct", 0, 100, 5), "Active only under Partial/Bullet Balloon").wrap);
  row1.appendChild(makeField("SOFR (%)", makeNumInput("sofrPct", 0, 15, 0.25), "4.25% illus. default (Q3 BDC-implied ~3.76%); unhedged").wrap);
  row1.appendChild(makeField("Facility LTC (%)", makeNumInput("ltcPct", 20, 95, 2.5), "DDTL 5.5 s.4.02(j) draw cap: 70% · IREN trigger: 65%").wrap);
  controlsPanel.appendChild(row1);

  // Row 2: Contract Tail, Delay & Deferred Revenue
  const row2 = el("div", "calc-controls-grid");
  row2.appendChild(makeField("Loan Amort Quarters", makeNumInput("amortQuarters", 4, 28, 1, true), "DDTL 5.5 10-Q: 18Q (54 mo); Nebius: 4Q").wrap);
  row2.appendChild(makeField("Anchor Contract Quarters", makeNumInput("anchorContractQuarters", 1, 28, 1, true), "Fixed calendar expiry; delay eats active anchor").wrap);
  row2.appendChild(makeField("Energization Delay (Qtrs)", makeNumInput("energizationDelayQuarters", 0, 6, 1, true), "$0 rev during delay; depreciation starts in-service").wrap);
  const prepayField = makeField("Upfront Prepay (% CapEx)", makeNumInput("prepaymentPctCapex", 0, 35, 2.5), "Capped at equity buffer (100% - LTC%)");
  prepayHintEl = prepayField.hintNode;
  row2.appendChild(prepayField.wrap);
  row2.appendChild(makeField("Initial DSRA (Qtrs DS)", makeNumInput("dsraQuarters", 0, 4, 1, true), "Used when Filed Liquidity Reserve is unchecked").wrap);
  controlsPanel.appendChild(row2);

  // Row 3: GPU Economics & Silicon Residual
  const row3 = el("div", "calc-controls-grid");
  row3.appendChild(makeField("Anchor Rate ($/GPU-hr)", makeNumInput("contractedRatePerGpuHr", 0.5, 10, 0.05), "Illustrative committed cluster rate").wrap);
  row3.appendChild(makeField("Tail Rate Haircut (%)", makeNumInput("tailRateHaircutPct", 0, 90, 5), "Year 4–6 re-contracting price drop").wrap);
  const tailUtilField = makeField("Tail Utilization (%)", makeNumInput("tailUtilPct", 10, 100, 5), "Post-expiry utilization (anchor util. in Advanced)");
  tailUtilHintEl = tailUtilField.hintNode;
  row3.appendChild(tailUtilField.wrap);
  row3.appendChild(makeField("Economic Silicon Life (Yr)", makeNumInput("siliconEconomicLifeYrs", 2, 8, 0.5), "Compare 3–4 yr economic vs. 5–6 yr GAAP").wrap);
  row3.appendChild(makeField("Resale Haircut (%)", makeNumInput("secondaryMarketHaircutPct", 0, 80, 5), "Distressed remarketing discount off econ. NBV").wrap);
  controlsPanel.appendChild(row3);

  // Collapsible Advanced Unit Economics Drawer
  const advBox = el("details", "shell-guide-drawer");
  advBox.appendChild(el("summary", "shell-guide-summary", "Advanced GPU Unit Economics (Anchor Utilization, EBITDA Margin, $/GPU Cluster Cost)"));
  const advGrid = el("div", "calc-controls-grid");
  advGrid.appendChild(makeField("Anchor Utilization (%)", makeNumInput("anchorUtilPct", 30, 100, 1), "Committed contract billing utilization").wrap);
  advGrid.appendChild(makeField("SPV EBITDA Margin (%)", makeNumInput("ebitdaMarginPct", 20, 90, 1), "Net of power, colocation lease, and ops").wrap);
  advGrid.appendChild(makeField("All-In Cost ($/GPU)", makeNumInput("allInCostPerGpuUsd", 20000, 100000, 2500), "GPU + HGX/NVL72 server + InfiniBand + rack").wrap);
  advBox.appendChild(advGrid);
  controlsPanel.appendChild(advBox);

  // Row 4: Toggles & Reset
  const toggleRow = el("div", "calc-toggle-row");

  const sweepLbl = el("label", "calc-checkbox-label");
  const sweepChk = document.createElement("input");
  sweepChk.type = "checkbox";
  sweepChk.addEventListener("change", () => {
    inputs.enableCashSweep = sweepChk.checked;
    commitNormalizedInputs();
  });
  controlsMap.enableCashSweep = sweepChk;
  sweepLbl.append(sweepChk, document.createTextNode(" Enable Excess Cash Sweep (Filed $1.3B DDTL 5.5 floor + illustrative DSCR/tail sweep)"));

  const fliqLbl = el("label", "calc-checkbox-label");
  const fliqChk = document.createElement("input");
  fliqChk.type = "checkbox";
  fliqChk.addEventListener("change", () => {
    inputs.useFiledLiquidityReserve = fliqChk.checked;
    commitNormalizedInputs();
  });
  controlsMap.useFiledLiquidityReserve = fliqChk;
  fliqLbl.append(fliqChk, document.createTextNode(" Use DDTL 5.5 Filed s.6.12(b) Liquidity Reserve ($260M -> max 10%, $112.5M)"));

  const irenTermLbl = el("label", "calc-checkbox-label");
  const irenTermChk = document.createElement("input");
  irenTermChk.type = "checkbox";
  irenTermChk.addEventListener("change", () => {
    inputs.irenTrancheTerminated = irenTermChk.checked;
    commitNormalizedInputs();
  });
  controlsMap.irenTrancheTerminated = irenTermChk;
  irenTermLbl.append(irenTermChk, document.createTextNode(" IREN Only: Microsoft Tranche Non-Acceptance / Termination (Remarketing Guarantee Active)"));

  const resetBtn = el("button", "btn btn-subtle btn-sm", "Reset Facility Defaults");
  resetBtn.type = "button";
  resetBtn.addEventListener("click", () => {
    inputs = {
      sofrPct: DEFAULT_GPU_SPV_INPUTS.sofrPct,
      ...FACILITY_PROFILES[inputs.facilityId].defaults,
      facilityId: inputs.facilityId,
    };
    commitNormalizedInputs();
  });
  toggleRow.append(sweepLbl, fliqLbl, irenTermLbl, resetBtn);
  controlsPanel.appendChild(toggleRow);
  section.appendChild(controlsPanel);

  // Dynamic Containers
  const disclosureHost = el("div", "shell-disclosure-host");
  const kpiGrid = el("div", "kpi-grid shell-kpi-grid");
  const chartsRow = el("div", "shell-charts-grid");
  const sensSection = el("div", "shell-table-block");
  const compSection = el("div", "shell-table-block");
  const schedSection = el("div", "shell-table-block");
  const footSection = el("div", "calc-methodology-foot");

  section.append(disclosureHost, kpiGrid, chartsRow, sensSection, compSection, schedSection, footSection);

  function syncControlsFromInputs() {
    controlsMap.facilityId.value = inputs.facilityId;
    controlsMap.amortProfile.value = inputs.amortProfile;
    controlsMap.balloonPct.value = String(inputs.balloonPct);
    controlsMap.balloonPct.disabled = inputs.amortProfile !== "partial_balloon";
    controlsMap.sofrPct.value = String(inputs.sofrPct);
    controlsMap.ltcPct.value = String(inputs.ltcPct);
    controlsMap.amortQuarters.value = String(inputs.amortQuarters);
    controlsMap.anchorContractQuarters.value = String(inputs.anchorContractQuarters);
    controlsMap.energizationDelayQuarters.value = String(inputs.energizationDelayQuarters);
    controlsMap.prepaymentPctCapex.value = String(inputs.prepaymentPctCapex);
    controlsMap.dsraQuarters.value = String(inputs.dsraQuarters);
    controlsMap.dsraQuarters.disabled = Boolean(inputs.useFiledLiquidityReserve && inputs.facilityId === "crwv_ddtl_55");
    controlsMap.contractedRatePerGpuHr.value = String(inputs.contractedRatePerGpuHr);
    controlsMap.tailRateHaircutPct.value = String(inputs.tailRateHaircutPct);
    controlsMap.tailUtilPct.value = String(inputs.tailUtilPct);
    controlsMap.anchorUtilPct.value = String(inputs.anchorUtilPct);
    controlsMap.ebitdaMarginPct.value = String(inputs.ebitdaMarginPct);
    controlsMap.allInCostPerGpuUsd.value = String(inputs.allInCostPerGpuUsd);
    controlsMap.siliconEconomicLifeYrs.value = String(inputs.siliconEconomicLifeYrs);
    controlsMap.secondaryMarketHaircutPct.value = String(inputs.secondaryMarketHaircutPct);
    controlsMap.enableCashSweep.checked = Boolean(inputs.enableCashSweep);
    controlsMap.useFiledLiquidityReserve.checked = Boolean(inputs.useFiledLiquidityReserve);
    controlsMap.useFiledLiquidityReserve.disabled = inputs.facilityId !== "crwv_ddtl_55";
    controlsMap.irenTrancheTerminated.checked = Boolean(inputs.irenTrancheTerminated);
    controlsMap.irenTrancheTerminated.disabled = inputs.facilityId !== "iren_hw3";
    if (tailUtilHintEl) {
      tailUtilHintEl.textContent = `Post-expiry utilization (anchor util.: ${inputs.anchorUtilPct}%)`;
    }
  }

  function renderOutputs() {
    const res = computeGpuSpvModel(dealsDoc, bdcDoc, inputs);
    lastResult = res;
    // C4 fix: pass active result directly so highlighted active row ALWAYS matches headline KPIs
    const comp = runFacilityComparison(dealsDoc, bdcDoc, inputs, res);
    lastComparison = comp;
    const sensGrid = buildResidualSensitivityGrid(dealsDoc, bdcDoc, inputs);

    const f = res.facility;
    const filed = f.filed;
    const s = res.sizing;
    const w = res.waterfallSummary;
    const e = res.contractExpirySnapshot;
    const m = res.maturityRecovery;
    const b = res.bdcBenchmark;
    const isCorp = filed.parentGuarantee === "corporate_all_assets";

    if (prepayHintEl) {
      prepayHintEl.textContent = s.prepaymentCapBound
        ? `Capped at equity buffer (${(100 - res.inputs.ltcPct).toFixed(1)}% of CapEx = ${fmtUsdM(s.customerPrepaymentM)})`
        : `Capped at equity buffer (${(100 - res.inputs.ltcPct).toFixed(1)}% of CapEx)`;
    }

    // 1. Disclosure Honesty Banner (surfaces contractTermNote, amortScheduleNote, liquidity, hedge & PCVR note)
    disclosureHost.replaceChildren();
    const isWarning = filed.disclosureStatus === "partial_8k_only" || filed.disclosureStatus === "partial_6k_only" || filed.pcvrFormulaRedacted;
    const banner = el("div", isWarning ? "shell-alert-banner is-warning" : "shell-alert-banner is-info");
    const bTitle = el("strong", "", `Filing Disclosure Scope (${f.shortLabel}): `);
    const notes = [filed.disclosureNote, filed.contractTermNote, filed.amortScheduleNote];
    if (filed.minLiquidityFiledNote) notes.push(`Liquidity: ${filed.minLiquidityFiledNote}`);
    if (filed.hedgeReqNote) notes.push(`Hedge & Basis: ${filed.hedgeReqNote}`);
    if (filed.pcvrFormulaRedacted) {
      notes.push("Note: 'Total Projected Contract Value' is redacted ([*]) in Ex. 10.1; the CSV/JSON column illustrativeContractRevToDebt shows remaining anchor revenue/debt only (~1.9x-2.1x at Q1) and cannot replicate the redacted 2.40x numerator.");
    }
    if (s.uncreditedPrepaymentLiabilityM > 0.01) {
      notes.push(`Uncredited Customer Prepayment Liability: ${fmtUsdM(s.uncreditedPrepaymentLiabilityM)} (delay/horizon left upfront customer prepayment unamortized; not included in debt loss).`);
    }
    if (w.cumUnfundedOpexM > 0.01) {
      notes.push(`Unfunded SPV Operating Deficit: ${fmtUsdM(w.cumUnfundedOpexM)} (negative CFADS beyond reserve on non-unconditional facility; not included in debt principal loss).`);
    }
    const bText = document.createTextNode(`${notes.filter(Boolean).join(" ")} `);
    const link1 = safeExternalLink(filed.sourceUrl, "Primary SEC Form 8-K/6-K ↗", "inline-source-link");
    banner.append(bTitle, bText, link1);
    if (filed.agreementUrl && filed.agreementUrl !== filed.sourceUrl) {
      banner.append(document.createTextNode(" · "), safeExternalLink(filed.agreementUrl, "Credit Agreement Ex. 10.1 ↗", "inline-source-link"));
    }
    disclosureHost.appendChild(banner);

    // 2. KPI Cards
    kpiGrid.replaceChildren();
    const callBreakParts = [];
    if (w.cumInterimHoldcoCallsM > 0) callBreakParts.push(`Interim ${fmtUsdM(w.cumInterimHoldcoCallsM)}`);
    if (w.renewalResizingCallM > 0) callBreakParts.push(`Renewal s.2.09(b)(iii) ${fmtUsdM(w.renewalResizingCallM)}`);
    if (w.maturityHoldcoCallM > 0) callBreakParts.push(`Maturity ${fmtUsdM(w.maturityHoldcoCallM)}`);
    const callSub = callBreakParts.length
      ? `${w.lossBearer} (${callBreakParts.join(" + ")})`
      : `${w.lossBearer} · Q1 Rate ${s.q1EffectiveRatePct.toFixed(2)}%`;

    const kpis = [
      {
        label: "Stress Verdict & Loss Bearer",
        value: w.stressLabel,
        sub: callSub,
        badgeClass: statusBadgeClass(w.stressStatus),
      },
      {
        label: `Pre-Renewal Claim @ Expiry (Q${e.expiryQuarter})`,
        value: `${fmtUsdM(e.totalClaimAtExpiryM)} (${e.debtAtExpiryPctPrincipal.toFixed(1)}%)`,
        sub: e.renewalPrepayRequiredM > 0
          ? `s.2.09(b)(iii) Pro-Rata Resize ${fmtUsdM(e.renewalPrepayRequiredM)} (Call ${fmtUsdM(e.renewalResizingCallM)}) · Inv.-Order Alt. ${fmtUsdM(e.renewalPrepayInverseOrderM)} (Call ${fmtUsdM(e.renewalInverseHoldcoCallM)}) -> Post-Resize ${fmtUsdM(e.debtAtExpiryM)}`
          : `GAAP NBV ${fmtUsdM(e.gaapNbvAtExpiryM)} vs. Resale ${fmtUsdM(e.liquidationValAtExpiryM)}`,
      },
      {
        label: "Anchor vs. Tail DSCR",
        value: `${fmtDscr(w.avgAnchorDscr)} → ${fmtDscr(w.minTailDscr)}`,
        sub: `Filed min DSCR: ${filed.minDscrFiled !== null ? `${filed.minDscrFiled.toFixed(2)}x` : "Undisclosed in filing"}`,
      },
      {
        label: isCorp ? "Walk-Away Collateral Rec. @ Expiry" : "Walk-Away SPV Recovery @ Expiry",
        value: `${e.walkAwaySpvRecoveryPct.toFixed(1)}% ${isCorp ? "Coll. Rec." : "SPV Rec."}`,
        sub: `Cushion ${fmtSignedUsdM(e.expiryCollateralCushionM)} · BE Resale ${e.breakevenResalePctCapex.toFixed(1)}% CapEx`,
      },
      {
        label: "Contractual Tail Break-Even GPU Rate",
        value: fmtTailRateHr(m.breakevenTailRate100x, m.breakevenTailStatus),
        sub: m.breakevenTailStatus === "ok" && m.breakevenTailRateCovenant !== null
          ? `Covenant (${filed.minDscrFiled.toFixed(2)}x): ${fmtTailRateHr(m.breakevenTailRateCovenant, "ok")} · Modeled tail: $${s.tailRatePerGpuHr.toFixed(2)}/hr`
          : `Modeled tail rate: $${s.tailRatePerGpuHr.toFixed(2)}/GPU-hr (${s.tailQuarters}Q tail)`,
      },
      {
        label: "CoreWeave BDC Reference Cliff (Sep 30, 2026)",
        value: b.observedCliffMedianPts !== null ? `${b.observedCliffMedianPts.toFixed(2)} pts` : "N/A",
        sub: b.ddtl55MedianPx !== null && b.holdcoUnsecPx !== null
          ? `ASC 820: ${b.ddtl55PositionCount}/${b.ddtl55TotalPositionCount} CRWV DDTL 5.5 ($${b.ddtl55FundedParM.toFixed(1)}M fund. / $${b.ddtl55UnfundedM.toFixed(1)}M unf.) vs. ${b.holdcoUnsecCount} HoldCo bond (GECC ${b.holdcoUnsecPx.toFixed(1)}; reflects security/rate, not recourse alone)`
          : "Q3 2026 BDC private credit benchmark",
      },
    ];
    for (const k of kpis) {
      const card = el("div", "kpi-card");
      card.appendChild(el("div", "kpi-label", k.label));
      const valEl = el("div", "kpi-value", k.value);
      if (k.badgeClass) valEl.classList.add(k.badgeClass);
      card.append(valEl, el("div", "kpi-sub", k.sub));
      kpiGrid.appendChild(card);
    }

    // 3. Inline SVG Charts
    chartsRow.replaceChildren();

    // Chart A: Contract-Expiry Claim vs. Silicon Book & Resale Value
    const chartACard = el("div", "visual-strip shell-chart-card");
    chartACard.appendChild(el("h3", "visual-strip-title", `Pre-Renewal Claim vs. Silicon Collateral at Expiry (Q${e.expiryQuarter} / Yr ${e.expiryYears.toFixed(2)})`));
    const barItems = [
      { label: `Claim @ Expiry (Q${e.expiryQuarter})`, value: e.totalClaimAtExpiryM, valueLabel: fmtUsdM(e.totalClaimAtExpiryM), tone: e.expiryCollateralCushionM < 0 ? "alert" : "accent" },
      { label: `GAAP Book (${filed.gaapUsefulLifeYrs.toFixed(0)} yr)`, value: e.gaapNbvAtExpiryM, valueLabel: fmtUsdM(e.gaapNbvAtExpiryM), tone: "muted" },
      { label: `Econ. Value (${res.inputs.siliconEconomicLifeYrs.toFixed(1)} yr)`, value: e.econNbvAtExpiryM, valueLabel: fmtUsdM(e.econNbvAtExpiryM), tone: "accent" },
      { label: `Resale (-${res.inputs.secondaryMarketHaircutPct.toFixed(0)}% cut)`, value: e.liquidationValAtExpiryM, valueLabel: fmtUsdM(e.liquidationValAtExpiryM), tone: "muted" },
      { label: "Reserve + Resale", value: e.liquidationValAtExpiryM + e.dsraAtExpiryM, valueLabel: fmtUsdM(e.liquidationValAtExpiryM + e.dsraAtExpiryM), tone: e.expiryCollateralCushionM >= 0 ? "good" : "alert" },
    ];
    chartACard.appendChild(
      renderHorizontalBarChart(barItems, {
        title: `Contract Expiry Claim vs Silicon Value (${f.shortLabel})`,
        leftPad: 164,
      })
    );
    chartsRow.appendChild(chartACard);

    // Chart B: Maturity / Walk-Away Loss Attribution Waterfall
    const chartBCard = el("div", "visual-strip shell-chart-card");
    const useMaturityClaim = m.unpaidClaimM > 1e-3;
    const wfTitle = useMaturityClaim
      ? `Maturity Recovery & Recourse Split (Unpaid Claim ${fmtUsdM(m.unpaidClaimM)})`
      : `Walk-Away Recovery at Contract Expiry (Claim ${fmtUsdM(e.totalClaimAtExpiryM)})`;
    chartBCard.appendChild(el("h3", "visual-strip-title", wfTitle));

    const claimVal = useMaturityClaim ? m.unpaidClaimM : e.totalClaimAtExpiryM;
    const collRec = useMaturityClaim ? m.collateralRecoveryM : e.walkAwayCollateralRecM;
    const holdcoCall = useMaturityClaim ? m.holdcoGuaranteeCallM : e.walkAwayHoldcoCallM;
    const spvLoss = useMaturityClaim ? m.spvLenderLossM : e.walkAwaySpvLossM;

    if (claimVal <= 1e-3) {
      chartBCard.appendChild(
        el("p", "empty-state", "Debt and interest are fully retired ($0 claim) at this milestone — zero residual loss.")
      );
    } else {
      const afterColl = Math.max(0, claimVal - collRec);
      const afterHoldco = Math.max(0, afterColl - holdcoCall);
      const wfSteps = [
        {
          label: "Unpaid Claim",
          kind: "total",
          start: 0,
          end: claimVal,
          delta: claimVal,
          tone: "accent",
          valueLabel: fmtUsdM(claimVal),
        },
        {
          label: "Reserve + Silicon",
          kind: "delta",
          start: claimVal,
          end: afterColl,
          delta: -collRec,
          tone: "good",
          valueLabel: collRec > 1e-6 ? `-${fmtUsdM(collRec)}` : "$0",
        },
      ];
      if (holdcoCall > 1e-3) {
        wfSteps.push({
          label: isCorp ? "Corp Refi Gap" : "HoldCo Call",
          kind: "delta",
          start: afterColl,
          end: afterHoldco,
          delta: -holdcoCall,
          tone: "warn",
          valueLabel: `-${fmtUsdM(holdcoCall)}`,
        });
      }
      wfSteps.push({
        label: isCorp ? "Uncovered Bal." : "SPV Loss",
        kind: "total",
        start: 0,
        end: spvLoss,
        delta: spvLoss,
        tone: spvLoss > 1e-3 ? "alert" : "good",
        valueLabel: fmtUsdM(spvLoss),
      });
      chartBCard.appendChild(
        renderWaterfallChart(wfSteps, {
          title: wfTitle,
          formatY: (v) => fmtUsdM(v, 0),
        })
      );
    }
    chartsRow.appendChild(chartBCard);

    // 4. 4x4 Silicon Residual & Tail Haircut Sensitivity Surface (M11: flag BOTH maturity AND walk-away expiry losses!)
    sensSection.replaceChildren();
    sensSection.appendChild(el("h3", "subsection-title", "Year 4–6 Silicon Residual & Tail-Haircut Sensitivity Matrix"));
    sensSection.appendChild(
      el(
        "p",
        "section-sub",
        "Each cell shows Min Tail DSCR / Outcome (Total HoldCo/Corp Calls, Maturity SPV Loss, or Walk-Away Expiry Recovery %). Cells turn red whenever EITHER maturity loss/call > $0 OR walk-away expiry recovery < 100%."
      )
    );
    const sensWrap = el("div", "table-scroll-wrap");
    sensWrap.tabIndex = 0;
    const sensTbl = el("table", "data-table");
    const sensHead = document.createElement("thead");
    const shRow = document.createElement("tr");
    shRow.appendChild(el("th", "", "Tail Rate Haircut \\ Econ. Life"));
    for (const life of [3.0, 4.0, 5.0, 6.0]) {
      shRow.appendChild(el("th", "num", `${life.toFixed(0)}-Yr Silicon Life`));
    }
    sensHead.appendChild(shRow);
    sensTbl.appendChild(sensHead);
    const sensBody = document.createElement("tbody");
    for (const hc of [0.0, 30.0, 50.0, 70.0]) {
      const tr = document.createElement("tr");
      tr.appendChild(el("td", "mono", `-${hc.toFixed(0)}% Tail Rate`));
      for (const life of [3.0, 4.0, 5.0, 6.0]) {
        const cell = sensGrid.find((c) => c.tailRateHaircutPct === hc && c.siliconEconomicLifeYrs === life);
        const td = el("td", "num");
        if (cell) {
          const hasExpiryLoss = cell.walkAwaySpvRecoveryPct < 99.95;
          const lossTxt = cell.spvLenderLossM > 0
            ? `SPV Loss ${fmtUsdM(cell.spvLenderLossM)}`
            : cell.totalHoldcoCallsM > 0
              ? `${isCorp ? "Corp" : "HoldCo"} ${fmtUsdM(cell.totalHoldcoCallsM)}`
              : hasExpiryLoss
                ? `Exp. Rec ${cell.walkAwaySpvRecoveryPct.toFixed(0)}% (${fmtUsdM(cell.walkAwayHoldcoCallM + cell.walkAwaySpvLossM)} gap)`
                : "Rec 100%";
          td.textContent = `${fmtDscr(cell.minTailDscr)} · ${lossTxt}`;
          if (cell.spvLenderLossM > 0 || cell.totalHoldcoCallsM > 0 || hasExpiryLoss) {
            td.classList.add("cell-alert");
          }
        }
        tr.appendChild(td);
      }
      sensBody.appendChild(tr);
    }
    sensTbl.appendChild(sensBody);
    sensWrap.appendChild(sensTbl);
    sensSection.appendChild(sensWrap);

    // 5. 4-Facility Structural Comparison Table (C4: active row == live headline; peers clearly labeled defaults + macro)
    compSection.replaceChildren();
    compSection.appendChild(el("h3", "subsection-title", "4-Facility Structural Comparison"));
    compSection.appendChild(
      el(
        "p",
        "section-sub",
        "Highlighted row matches your exact live scenario inputs. Peer rows run each peer's baseline defaults (e.g., illustrative 14Q anchor / 20Q amort on DDTL 4.5) plus your active macro shocks."
      )
    );
    const compWrap = el("div", "table-scroll-wrap");
    compWrap.tabIndex = 0;
    const compTbl = el("table", "data-table");
    const cHead = document.createElement("thead");
    const chRow = document.createElement("tr");
    for (const h of [
      "Facility", "Basis", "Size", "Q1 Rate", "Parent Recourse", "Filed Min DSCR",
      "Tail Qtrs", "Claim @ Expiry", "Walk-Away Rec.", "Total HoldCo/Corp Calls", "SPV Loss", "Status",
    ]) {
      chRow.appendChild(el("th", "", h));
    }
    cHead.appendChild(chRow);
    compTbl.appendChild(cHead);
    const cBody = document.createElement("tbody");
    for (const r of comp) {
      const tr = document.createElement("tr");
      if (r.facilityId === inputs.facilityId) tr.classList.add("is-active-row");
      const nameTd = el("td", "");
      const labelTxt = r.facilityId === "crwv_ddtl_45" ? `${r.shortLabel} (illus. 14Q)` : r.shortLabel;
      const pickBtn = el("button", "link-btn", labelTxt);
      pickBtn.type = "button";
      pickBtn.addEventListener("click", () => {
        inputs = {
          sofrPct: inputs.sofrPct,
          ...FACILITY_PROFILES[r.facilityId].defaults,
          facilityId: r.facilityId,
        };
        commitNormalizedInputs();
      });
      nameTd.appendChild(pickBtn);
      tr.append(
        nameTd,
        el("td", "mono", r.rowBasis === "active_scenario" ? "Live inputs" : "Defaults + macro"),
        el("td", "num", fmtUsdM(r.principalM, 0)),
        el("td", "num", `${r.q1RatePct.toFixed(2)}%`),
        el("td", "", r.parentGuarantee),
        el("td", "num", r.minDscrFiled !== null ? `${r.minDscrFiled.toFixed(2)}x` : "Undisclosed"),
        el("td", "num", String(r.tailQuarters)),
        el("td", "num", `${fmtUsdM(r.totalClaimAtExpiryM)} (${r.debtAtExpiryPctPrincipal.toFixed(0)}%)`),
        el("td", "num", `${r.walkAwaySpvRecoveryPct.toFixed(1)}%`),
        el("td", "num", fmtUsdM(r.totalHoldcoCallsM)),
        el("td", r.spvLenderLossM > 0 ? "num cell-alert" : "num", fmtUsdM(r.spvLenderLossM)),
        el("td", statusBadgeClass(r.stressStatus), r.stressLabel)
      );
      cBody.appendChild(tr);
    }
    compTbl.appendChild(cBody);
    compWrap.appendChild(compTbl);
    compSection.appendChild(compWrap);

    // 6. Quarterly Cash-Flow & Debt Waterfall Table
    schedSection.replaceChildren();
    schedSection.appendChild(el("h3", "subsection-title", `Quarterly Cash-Flow, Arrears & Collateral Schedule (${res.schedule.length} Quarters)`));
    const schedWrap = el("div", "table-scroll-wrap");
    schedWrap.tabIndex = 0;
    const schedTbl = el("table", "data-table");
    const qHead = document.createElement("thead");
    const qhRow = document.createElement("tr");
    for (const h of [
      "Qtr", "Phase", "Beg Debt", "GAAP EBITDA", "Def. Rev Lag", "Cash CFADS",
      "Curr. Debt Svc", "DSCR", "Sweep / Resize", "HoldCo Call (Int.+Ren.)", "Reserve Bal",
      "Prin. Arrears", "New Shortfall", "End Debt", "Resale Val",
    ]) {
      qhRow.appendChild(el("th", "", h));
    }
    qHead.appendChild(qhRow);
    schedTbl.appendChild(qHead);
    const qBody = document.createElement("tbody");
    for (const row of res.schedule) {
      const tr = document.createElement("tr");
      if (row.phase === "tail") tr.classList.add("row-tail-phase");
      const qHoldcoCall = row.interimHoldcoCallM + (row.quarter === e.expiryQuarter ? e.renewalResizingCallM : 0);
      if (row.newShortfallM > 0 || row.renewalPrepayM > 0 || qHoldcoCall > 0) tr.classList.add("row-shortfall");
      const prepayTot = row.sweepPrepayM + row.renewalPrepayM;
      tr.append(
        el("td", "mono", `Q${row.quarter} (Y${row.year.toFixed(2)})`),
        el("td", "", row.phase),
        el("td", "num", fmtUsdM(row.begDebtM)),
        el("td", "num", fmtUsdM(row.gaapEbitdaM)),
        el("td", "num", row.deferredRevAmortM > 0 ? `-${fmtUsdM(row.deferredRevAmortM)}` : "$0"),
        el("td", "num", fmtUsdM(row.cfadsM)),
        el("td", "num", fmtUsdM(row.opDebtServiceM)),
        el("td", row.dscrBreach ? "num cell-alert" : "num", fmtDscr(row.operatingDscr)),
        el("td", "num", fmtUsdM(prepayTot)),
        el("td", qHoldcoCall > 0 ? "num cell-alert" : "num", fmtUsdM(qHoldcoCall)),
        el("td", "num", fmtUsdM(row.dsraBalM)),
        el("td", row.principalArrearsBalM > 0 ? "num cell-alert" : "num", fmtUsdM(row.principalArrearsBalM)),
        el("td", row.newShortfallM > 0 ? "num cell-alert" : "num", fmtUsdM(row.newShortfallM)),
        el("td", "num", fmtUsdM(row.endDebtM)),
        el("td", "num", fmtUsdM(row.liquidationValM))
      );
      qBody.appendChild(tr);
    }
    schedTbl.appendChild(qBody);
    schedWrap.appendChild(schedTbl);
    schedSection.appendChild(schedWrap);

    // 7. Accurate Methodology & Verification Harness Footnote (M10)
    footSection.replaceChildren();
    const footP = el("p", "calc-methodology-note");
    footP.append(
      document.createTextNode("Methodology & Sourcing (v1.4): Facility sizes, initial spreads, maturities, minimum DSCR covenants, and filing URLs are hydrated from "),
      el("code", "", "data/credit_deals.json"),
      document.createTextNode("; Q3 2026 (Sep 30) ASC 820 BDC marks come from "),
      el("code", "", "data/bdc_private_credit.json"),
      document.createTextNode(". Detailed credit-agreement provisions (DDTL 5.5 Ex. 10.1 s.4.02(j) 70% draw cap, s.2.08 Adjusted Loan Amount schedule proxy, s.2.09(b)(iii)/(vi) renewal resizing — both pro-rata/voluntary and mandatory inverse-order alternative shown, 1.35x DSCR leg only because 2.40x PCVR numerator is redacted, s.6.12(b)/s.2.20(e)(i)/(b) step-down liquidity reserve routed through Available Cash Account, IREN 65% LTC / Remarketing Guarantee, Nebius step-up) are encoded from the audited primary SEC Form 8-K/6-K/Ex. 10.1 filings cached in the Stage 4 bundle. Interest uses quarterly rate/4 (vs. actual/360) and illustrative 4.25% default SOFR; on balloon loans with the cash sweep enabled, delay-triggered arrears can activate the sweep earlier and slightly reduce maturity shortfall by retaining equity cash. Audited under the "),
      safeExternalLink(
        "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/model_verification_harness_explainer.md",
        "4-Stage Financial Model Verification Harness ↗",
        "inline-source-link"
      ),
      document.createTextNode(" · "),
      safeExternalLink(
        "https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/model_gpu_spv.py",
        "Standalone Python Engine (scripts/model_gpu_spv.py) ↗",
        "inline-source-link"
      ),
      document.createTextNode(".")
    );
    footSection.appendChild(footP);
  }

  syncControlsFromInputs();
  renderOutputs();
  return section;
}
