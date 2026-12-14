/**
 * Compute & Power RegWatch — Interactive Data-Center Tariff & Credit Liability Stress-Tester UI.
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import {
  DEFAULT_INPUTS,
  GPU_PROFILES,
  JURISDICTION_MODELS,
  computeAllJurisdictionsComparison,
  computeJurisdictionStressTest,
  normalizeInputs,
} from "./calculator.js?v=20261214d";
import { triggerCsvDownload } from "./csv.js?v=20261214c";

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

  let inputs = normalizeInputs(opts.initialInputs || {});

  const emitChange = () => {
    if (typeof opts.onParamsChange === "function") {
      opts.onParamsChange({ ...inputs });
    }
  };

  // Header & Actions
  const headRow = el("div", "calc-head-row");
  const headText = el("div");
  headText.appendChild(el("h2", "section-heading", "Data-Center Tariff & Credit Liability Stress-Tester"));
  headText.appendChild(
    el(
      "p",
      "matrix-intro",
      "Primary-PDF-grounded underwriting calculator translating adopted (and proposed UK) utility tariffs into upfront collateral, contracted minimum-billing floors, exit liabilities, and implied fixed power floors per delivered GPU-hour. Mandated tariff rules are explicitly separated from user-adjustable site and market assumptions — illustrative analysis, not legal or investment advice."
    )
  );

  const headActions = el("div", "calc-head-actions");
  const copyBtn = el("button", "btn btn-outline btn-sm", "Copy scenario link");
  copyBtn.type = "button";
  copyBtn.id = "calc-copy-link-btn";
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      copyBtn.textContent = "Scenario copied";
      setTimeout(() => {
        copyBtn.textContent = "Copy scenario link";
      }, 1800);
    } catch {
      copyBtn.textContent = "Link ready in URL";
      setTimeout(() => {
        copyBtn.textContent = "Copy scenario link";
      }, 1800);
    }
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
  credWrap.appendChild(credToggle);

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
    inputs = normalizeInputs({ ...inputs, gpuProfile: "b200" });
    syncGpuBtns();
    emitChange();
    renderOutputs();
  });
  gpuH100Btn.addEventListener("click", () => {
    inputs = normalizeInputs({ ...inputs, gpuProfile: "h100" });
    syncGpuBtns();
    emitChange();
    renderOutputs();
  });
  syncGpuBtns();
  gpuToggle.append(gpuB200Btn, gpuH100Btn);
  gpuWrap.appendChild(gpuToggle);

  primaryGrid.append(jurWrap, mwWrap, credWrap, gpuWrap);
  inputsCard.appendChild(primaryGrid);

  // Jurisdiction-specific contextual controls row
  const ctxRow = el("div", "calc-context-row");
  inputsCard.appendChild(ctxRow);

  // Collapsible Advanced Assumptions
  const advDetails = el("details", "calc-advanced");
  advDetails.id = "calc-advanced-assumptions";
  advDetails.appendChild(el("summary", "calc-advanced-summary", "Edit Site & Market Assumptions (Power rate, PF, LOC fee bps, Utilization)"));
  const advGrid = el("div", "calc-adv-grid");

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

  // Output containers
  const statusBanner = el("div", "calc-status-banner hidden");
  const kpiGrid = el("div", "calc-kpi-grid");
  const breakdownCard = el("div", "calc-breakdown-card");
  const compSection = el("div", "calc-comparison-wrap");
  section.append(statusBanner, kpiGrid, breakdownCard, compSection);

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
      ctxRow.appendChild(stBox);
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
    for (const c of advControls) c.inp.value = String(inputs[c.key]);
    emitChange();
    renderOutputs();
  });

  renderOutputs();
  return section;
}
