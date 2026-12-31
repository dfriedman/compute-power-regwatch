/**
 * Compute & Power RegWatch — Model #3: Life Insurer Statutory RBC, NAIC Migration &
 * Extension-Wall Stress Model UI (v1.0 — Stage 5 Progressive-Disclosure Standard).
 *
 * Strictly XSS-safe (createElement / createElementNS / textContent only; zero innerHTML).
 * Bit-for-bit numerical parity with scripts/model_insurer_rbc.py via js/insurer_rbc_model.js.
 * Hydrates all 127 YE 2025 Schedule D Part 1 CUSIPs, statutory surplus/AVR denominators, and
 * MetLife Q3 2026 Part 3 observed migrations directly from data/insurer_schedule_d.json.
 */

import {
  BUCKET_LABELS,
  BUCKET_ORDER,
  DEFAULT_INSURER_RBC_INPUTS,
  NAIC_FACTOR_SCHEDULE,
  POST_ARD_AMORT_MODES,
  SCENARIO_PRESETS,
  SHOCK_SCOPES,
  TAX_BASES,
  buildMigrationSpreadMatrix,
  computeInsurerRbcModel,
  insurerComparisonToCsv,
  normalizeInsurerRbcInputs,
  positionsToCsv,
} from "./insurer_rbc_model.js?v=20261231b";
import { renderHorizontalBarChart } from "./charts.js?v=20261231b";
import { triggerDownload } from "./csv.js?v=20261231b";
import { createShareButton } from "./share.js?v=20261231b";

const SVG_NS = "http://www.w3.org/2000/svg";

function buildInsurerOptions(safeDoc) {
  const insurers = Array.isArray(safeDoc.insurers) ? safeDoc.insurers : [];
  const positions = Array.isArray(safeDoc.positions) ? safeDoc.positions : [];
  const totalBacv = positions.reduce((acc, p) => acc + Number(p.bacvM || 0), 0);
  const out = [
    {
      id: "all_sample",
      label: `All ${insurers.length || 3} Insurers Combined (${positions.length} CUSIPs · ${fmtUsdM(totalBacv)})`,
    },
  ];
  for (const ins of insurers) {
    out.push({
      id: ins.id,
      label: `${ins.shortName} (${ins.positionCount} CUSIPs · ${fmtUsdM(ins.bacvM)})`,
    });
  }
  return out;
}

const PRESET_ORDER = [
  "two_notch_extension",
  "agl_fallen_angel",
  "plr_svo_challenge",
  "severe_ai_bust",
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function abbrEl(term, titleText) {
  const node = document.createElement("abbr");
  node.className = "gpu-abbr";
  node.title = titleText;
  node.textContent = term;
  return node;
}

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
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
  if (val === null || val === undefined) return "Undisclosed";
  const n = Number(val);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-6) return "$0";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(2)}B`;
  return `${sign}$${abs.toFixed(decimals)}M`;
}

function fmtSignedUsdM(val, decimals = 1) {
  if (val === null || val === undefined) return "Undisclosed";
  const n = Number(val);
  if (!Number.isFinite(n) || Math.abs(n) < 1e-6) return "$0";
  return n > 0 ? `+${fmtUsdM(n, decimals)}` : fmtUsdM(n, decimals);
}

function fmtPct(val, decimals = 2) {
  if (val === null || val === undefined) return "N/A";
  return `${Number(val).toFixed(decimals)}%`;
}

function statusBadgeClass(status) {
  if (status === "severe_capital_stress") return "status-alert";
  if (status === "elevated_rbc_extension_stress" || status === "moderate_migration_drift") {
    return "status-pending";
  }
  return "status-adopted";
}

function verdictToneClass(status) {
  const cls = statusBadgeClass(status);
  if (cls === "status-alert") return "is-alert";
  if (cls === "status-pending") return "is-warn";
  return "is-ok";
}

const BUCKET_SHORT_LABELS = {
  dc_abs_lease_backed: "DC ABS",
  dc_single_site_or_jv: "Single-Site / JV",
  hyperscaler_spv_project: "Beignet Meta SPV",
  neocloud_gpu: "Neocloud GPU",
};

function possessive(name) {
  const s = String(name || "");
  return s.endsWith("s") ? `${s}'` : `${s}'s`;
}

function buildPlainEnglishVerdict(res) {
  const inp = res.inputs;
  const sc = res.statutoryCapital;
  const mtm = res.economicMtm;
  const bs = res.balanceSheetContext;
  const port = res.portfolio;
  const isUndisclosed = bs.surplusM === null;
  const hasCess = inp.reinsuranceCessionPct > 0;
  const netTag = hasCess ? ` net of ${inp.reinsuranceCessionPct.toFixed(0)}% ceded` : "";

  if (res.verdict.status === "baseline_filed") {
    const surpClause = isUndisclosed
      ? `Statutory surplus and AVR are not disclosed for ${res.shortLabel} in this dataset.`
      : `At ${inp.targetRbcPct.toFixed(0)}% ACL target RBC, baseline holdings require ${fmtUsdM(sc.tacBaselineAtTargetM * (1 - inp.reinsuranceCessionPct / 100))} of standalone pre-covariance Total Adjusted Capital${netTag} against ${fmtUsdM(bs.surplusM)} statutory surplus (${bs.ratioScopeNote}).`;
    return `At filed YE 2025 ratings with zero migration or spread shock, ${possessive(res.shortLabel)} ${res.positionCount} specialized AI/DC bonds (${fmtUsdM(port.bacvM)} gross BACV) carry a ${fmtUsdM(sc.netBaselineC1M)} ${sc.taxBasis === "after_tax" ? "LR030 after-tax" : "LR002 pre-tax"} C-1 charge${netTag} (${sc.baselineC1PctOfBacv.toFixed(2)}% of BACV). ${surpClause}`;
  }

  const surpPart = isUndisclosed
    ? "surplus/AVR % undisclosed"
    : `${fmtPct(bs.tacDrainPctOfSurplus)} of statutory surplus, ${fmtPct(bs.tacDrainPctOfAvr)} of AVR`;

  const s1 = `Under this scenario, ${possessive(res.shortLabel)} ${sc.taxBasis === "after_tax" ? "after-tax" : "pre-tax"} statutory C-1 RBC charge rises ${sc.c1Multiplier.toFixed(2)}x from ${fmtUsdM(sc.netBaselineC1M)} to ${fmtUsdM(sc.netStressedC1M)} (+${fmtUsdM(sc.netDeltaC1M)}${netTag}), requiring ${fmtUsdM(sc.netTacDrainAtTargetM)} in incremental standalone Total Adjusted Capital at ${inp.targetRbcPct.toFixed(0)}% ACL (${surpPart}).`;

  const sweepYrs = inp.postArdAmortMode.startsWith("amort_")
    ? inp.postArdAmortMode.replace("amort_", "").replace("yr", "-yr")
    : "";
  const modeTag = inp.postArdAmortMode === "bullet_upper_bound"
    ? "bullet-to-legal-final upper bound"
    : `${sweepYrs} equal-principal post-ARD sweep`;
  const extPart = mtm.netExtensionPenaltyMtmM > 0.05
    ? `${fmtUsdM(mtm.netExtensionPenaltyMtmM)} (${mtm.extensionShareOfMtmPct.toFixed(0)}%) comes from 2045–2055 ARD extension (${modeTag}) stretching average Modified Duration from ${mtm.baseModDurationYrs.toFixed(2)} yrs to ${mtm.stressedModDurationYrs.toFixed(2)} yrs`
    : `average Modified Duration sits at ${mtm.stressedModDurationYrs.toFixed(2)} yrs with $0 ARD extension penalty`;

  const fvPctClause = hasCess
    ? `${mtm.mtmLossPctOfFv.toFixed(1)}% of retained FV / ${mtm.netMtmLossPctOfGrossFv.toFixed(1)}% of gross FV${netTag}`
    : `${mtm.mtmLossPctOfFv.toFixed(1)}% of fair value`;

  const s2 = `By contrast, economic mark-to-market loss is ${fmtUsdM(mtm.netTotalMtmLossM)} (${fvPctClause})—of which ${extPart}—highlighting how NAIC 1–5 amortized-cost carry (SSAP No. 26/43) shields statutory surplus from unrealized duration repricing unless bonds are sold, OTTI-impaired, or downgraded to NAIC 6.`;

  return `${s1} ${s2}`;
}

/**
 * Signature Stage 5 Conceptual SVG Diagram:
 * Statutory Capital Hit vs. Economic MTM Gap (2-panel side-by-side bar diagram)
 * + NAIC 1 -> NAIC 2 -> NAIC 3+ Portfolio Migration Shift Bar.
 */
function renderStatutoryVsMtmDiagram(res) {
  const sc = res.statutoryCapital;
  const mtm = res.economicMtm;
  const port = res.portfolio;

  const W = 760;
  const H = 178;
  const leftX = 166;
  const rightPad = 24;
  const trackW = W - leftX - rightPad;

  const netBaseC1 = sc.netBaselineC1M;
  const netDeltaC1 = sc.netDeltaC1M;
  const netStressC1 = sc.netStressedC1M;
  const netTacDrain = sc.netTacDrainAtTargetM;
  const netNaic6Wd = sc.netNaic6CarryWritedownM;
  const netSpreadMtm = mtm.netBaseSpreadMtmLossM;
  const netExtMtm = mtm.netExtensionPenaltyMtmM;
  const netTotalMtm = mtm.netTotalMtmLossM;

  const maxDollar = Math.max(50, netTotalMtm, netTacDrain, netStressC1) * 1.24;
  const wOf = (val) => Math.max(0, (Math.max(0, val) / maxDollar) * trackW);

  const svg = svgEl("svg", {
    viewBox: `0 0 ${W} ${H}`,
    class: "gpu-timeline-svg",
    role: "img",
    "aria-label": `Statutory RBC capital impact (${fmtUsdM(netTacDrain)} TAC drain) versus economic MTM loss (${fmtUsdM(netTotalMtm)}) and NAIC credit tier shift`,
  });

  // Top subtle scale ticks
  const tickCount = 4;
  for (let i = 0; i <= tickCount; i += 1) {
    const val = (maxDollar / tickCount) * i;
    const x = leftX + (trackW / tickCount) * i;
    svg.appendChild(svgEl("line", {
      x1: x.toFixed(1),
      y1: 22,
      x2: x.toFixed(1),
      y2: 118,
      stroke: "currentColor",
      "stroke-opacity": "0.10",
      "stroke-width": "1",
    }));
    svg.appendChild(svgEl("text", {
      x: x.toFixed(1),
      y: 16,
      "text-anchor": i === 0 ? "start" : i === tickCount ? "end" : "middle",
      class: "gpu-tl-axis",
    }, fmtUsdM(val, 0)));
  }

  function appendSmartBarLabel(barW, yText, textStr) {
    const barEnd = leftX + barW;
    const placeInside = barW > trackW * 0.56;
    svg.appendChild(svgEl("text", {
      x: (placeInside ? barEnd - 8 : barEnd + 8).toFixed(1),
      y: yText,
      "text-anchor": placeInside ? "end" : "start",
      class: placeInside ? "gpu-tl-bar-text" : "gpu-tl-outside-text",
    }, textStr));
  }

  // Row 1: Statutory C-1 RBC Charge (Base -> Delta)
  svg.appendChild(svgEl("text", { x: 8, y: 44, class: "gpu-tl-label" }, "Statutory C-1 Charge"));
  const baseC1W = wOf(netBaseC1);
  const deltaC1W = wOf(netDeltaC1);
  if (baseC1W > 1) {
    svg.appendChild(svgEl("rect", {
      x: leftX,
      y: 28,
      width: baseC1W.toFixed(1),
      height: 22,
      rx: 4,
      class: "gpu-tl-bar-loan",
    }));
  }
  if (deltaC1W > 1) {
    svg.appendChild(svgEl("rect", {
      x: (leftX + baseC1W).toFixed(1),
      y: 28,
      width: deltaC1W.toFixed(1),
      height: 22,
      rx: 4,
      class: "gpu-tl-bar-tail",
    }));
  }
  appendSmartBarLabel(baseC1W + deltaC1W, 43, `${fmtUsdM(netBaseC1)} base + ${fmtUsdM(netDeltaC1)} delta`);

  // Row 2: Statutory TAC Drain @ Target RBC (+ NAIC 6 Write-Down)
  svg.appendChild(svgEl("text", { x: 8, y: 76, class: "gpu-tl-label" }, `TAC Drain @ ${res.inputs.targetRbcPct.toFixed(0)}% ACL`));
  const tacOnlyC1W = wOf(Math.max(0, netTacDrain - netNaic6Wd));
  const wdW = wOf(netNaic6Wd);
  if (tacOnlyC1W > 1) {
    svg.appendChild(svgEl("rect", {
      x: leftX,
      y: 60,
      width: tacOnlyC1W.toFixed(1),
      height: 22,
      rx: 4,
      class: "gpu-tl-bar-econ",
    }));
  }
  if (wdW > 1) {
    svg.appendChild(svgEl("rect", {
      x: (leftX + tacOnlyC1W).toFixed(1),
      y: 60,
      width: wdW.toFixed(1),
      height: 22,
      rx: 4,
      class: "gpu-tl-bar-delay",
    }));
  }
  const tacText = netNaic6Wd > 0.05
    ? `${fmtUsdM(netTacDrain)} (incl. ${fmtUsdM(netNaic6Wd)} NAIC 6 WD)`
    : `${fmtUsdM(netTacDrain)} (hits RBC ratio immediately)`;
  appendSmartBarLabel(tacOnlyC1W + wdW, 75, tacText);

  // Row 3: Economic MTM Valuation Loss (Spread Widening + ARD Extension Penalty)
  svg.appendChild(svgEl("text", { x: 8, y: 108, class: "gpu-tl-label" }, "Economic MTM Loss"));
  const spW = wOf(netSpreadMtm);
  const extW = wOf(netExtMtm);
  if (spW > 1) {
    svg.appendChild(svgEl("rect", {
      x: leftX,
      y: 92,
      width: spW.toFixed(1),
      height: 22,
      rx: 4,
      class: "gpu-tl-bar-tail",
    }));
  }
  if (extW > 1) {
    svg.appendChild(svgEl("rect", {
      x: (leftX + spW).toFixed(1),
      y: 92,
      width: extW.toFixed(1),
      height: 22,
      rx: 4,
      class: "gpu-tl-bar-delay",
    }));
  }
  appendSmartBarLabel(spW + extW, 107, `${fmtUsdM(netTotalMtm)} (${fmtUsdM(netSpreadMtm)} spread + ${fmtUsdM(netExtMtm)} ARD ext.)`);

  // Row 4: Post-Shock NAIC 1 / NAIC 2 / NAIC 3+ Credit Composition Bar (0-100%)
  svg.appendChild(svgEl("text", { x: 8, y: 152, class: "gpu-tl-label" }, "Post-Shock NAIC Mix"));
  const n1W = (port.naic1AfterPct / 100) * trackW;
  const n2W = (port.naic2AfterPct / 100) * trackW;
  const n3W = Math.max(0, trackW - n1W - n2W);
  if (n1W > 0.5) {
    svg.appendChild(svgEl("rect", {
      x: leftX,
      y: 136,
      width: n1W.toFixed(1),
      height: 22,
      rx: 4,
      class: "gpu-tl-bar-anchor",
    }));
    if (n1W > 70) {
      svg.appendChild(svgEl("text", { x: (leftX + n1W / 2).toFixed(1), y: 151, "text-anchor": "middle", class: "gpu-tl-bar-text" }, `NAIC 1: ${port.naic1AfterPct.toFixed(1)}%`));
    }
  }
  if (n2W > 0.5) {
    svg.appendChild(svgEl("rect", {
      x: (leftX + n1W).toFixed(1),
      y: 136,
      width: n2W.toFixed(1),
      height: 22,
      rx: 4,
      class: "gpu-tl-bar-tail",
    }));
    if (n2W > 70) {
      svg.appendChild(svgEl("text", { x: (leftX + n1W + n2W / 2).toFixed(1), y: 151, "text-anchor": "middle", class: "gpu-tl-bar-text" }, `NAIC 2: ${port.naic2AfterPct.toFixed(1)}%`));
    }
  }
  if (n3W > 0.5) {
    svg.appendChild(svgEl("rect", {
      x: (leftX + n1W + n2W).toFixed(1),
      y: 136,
      width: n3W.toFixed(1),
      height: 22,
      rx: 4,
      class: "gpu-tl-bar-delay",
    }));
    if (n3W > 75) {
      svg.appendChild(svgEl("text", { x: (leftX + n1W + n2W + n3W / 2).toFixed(1), y: 151, "text-anchor": "middle", class: "gpu-tl-bar-text" }, `NAIC 3+: ${port.naic3PlusAfterPct.toFixed(1)}%`));
    }
  }

  return svg;
}

export function renderInsurerRbcModelView(scheduleDDoc, opts = {}) {
  const section = el("section", "matrix-section calc-section shell-model-section");
  section.id = "insurer-rbc-model-section";

  const safeDoc = scheduleDDoc && Array.isArray(scheduleDDoc.positions)
    ? scheduleDDoc
    : { asOfDate: "2025-12-31", insurers: [], positions: [], migrationWatch: [] };

  let inputs = normalizeInsurerRbcInputs({
    ...DEFAULT_INSURER_RBC_INPUTS,
    ...(opts.initialInputs || {}),
  });

  const rawInitTab = opts.initialInputs && opts.initialInputs.activeTab;
  let activeTab = rawInitTab === "matrix" || rawInitTab === "ledger" ? rawInitTab : "overview";
  let ledgerSearch = "";
  let ledgerBucket = "all";
  let ledgerFallenOnly = false;
  let ledgerPlrOnly = false;
  let lastResult = null;

  const emitChange = () => {
    if (typeof opts.onParamsChange === "function") {
      opts.onParamsChange({ ...inputs, activeTab });
    }
  };

  const totalPosCount = safeDoc.positions.length;
  const totalBookBacv = safeDoc.positions.reduce((acc, p) => acc + Number(p.bacvM || 0), 0);
  const plrPositions = safeDoc.positions.filter((p) => p.isPlr);
  const plrTotalBacv = plrPositions.reduce((acc, p) => acc + Number(p.bacvM || 0), 0);
  const insurerOptions = buildInsurerOptions(safeDoc);

  // Header & Export/Share Bar
  const head = el("div", "calc-header-row");
  const titleWrap = el("div", "calc-title-wrap");
  titleWrap.append(
    el("h2", "section-title", "Life Insurer Statutory RBC, NAIC Migration & Extension-Wall Model"),
    el(
      "p",
      "section-sub",
      `How much statutory RBC C-1 capital vs. unrealized mark-to-market duration loss hits U.S. life insurers if AI data-center ABS, single-site loans, and Private Letter Rated bonds migrate downward or fail to refinance at ARD and extend to 2045–2055? Built on ${totalPosCount} filed YE 2025 Schedule D CUSIPs (${fmtUsdM(totalBookBacv)}).`
    )
  );

  const actionsWrap = el("div", "calc-header-actions");
  actionsWrap.appendChild(
    createShareButton({
      id: "insurer-rbc-share-btn",
      label: "Copy scenario link",
      className: "btn btn-subtle btn-sm share-trigger-btn",
      ariaLabel: "Copy Insurer RBC Model scenario link",
      getShareData: () => ({
        url: window.location.href,
        title: `Insurer RBC Model: ${lastResult ? lastResult.shortLabel : inputs.insurerScope}`,
        text: lastResult
          ? `Modeled ${lastResult.shortLabel}: +${fmtUsdM(lastResult.statutoryCapital.netDeltaC1M)} C-1 RBC delta, ${fmtUsdM(lastResult.statutoryCapital.netTacDrainAtTargetM)} TAC drain @ ${lastResult.inputs.targetRbcPct.toFixed(0)}% ACL vs. ${fmtUsdM(lastResult.economicMtm.netTotalMtmLossM)} economic MTM loss on Compute & Power RegWatch`
          : "Life Insurer Statutory RBC, NAIC Migration & Extension-Wall Model on Compute & Power RegWatch",
      }),
    })
  );

  const posCsvBtn = el("button", "btn btn-subtle btn-sm", "Export CUSIP Ledger CSV");
  posCsvBtn.type = "button";
  posCsvBtn.id = "insurer-rbc-export-positions-btn";
  posCsvBtn.addEventListener("click", () => {
    if (!lastResult) return;
    triggerDownload(
      `\uFEFF${positionsToCsv(lastResult)}`,
      `insurer-rbc-positions-${lastResult.inputs.insurerScope}.csv`,
      "text/csv;charset=utf-8"
    );
  });

  const compCsvBtn = el("button", "btn btn-subtle btn-sm", "Export 3-Insurer CSV");
  compCsvBtn.type = "button";
  compCsvBtn.id = "insurer-rbc-export-comp-btn";
  compCsvBtn.addEventListener("click", () => {
    if (!lastResult) return;
    triggerDownload(
      `\uFEFF${insurerComparisonToCsv(lastResult)}`,
      "insurer-rbc-3insurer-comparison.csv",
      "text/csv;charset=utf-8"
    );
  });

  const jsonBtn = el("button", "btn btn-subtle btn-sm", "Export Scenario JSON");
  jsonBtn.type = "button";
  jsonBtn.id = "insurer-rbc-export-json-btn";
  jsonBtn.addEventListener("click", () => {
    if (!lastResult) return;
    const payload = {
      modelId: "insurer_rbc",
      modelVersion: lastResult.modelVersion,
      result: lastResult,
      matrix: buildMigrationSpreadMatrix(safeDoc, inputs),
    };
    triggerDownload(
      `${JSON.stringify(payload, null, 2)}\n`,
      `insurer-rbc-model-${lastResult.inputs.insurerScope}.json`,
      "application/json"
    );
  });

  actionsWrap.append(posCsvBtn, compCsvBtn, jsonBtn);
  head.append(titleWrap, actionsWrap);
  section.appendChild(head);

  // Collapsible 60-Second Quickstart Guide (matches Models #1 and #2)
  const guideBox = el("details", "shell-guide-drawer");
  guideBox.id = "insurer-rbc-quickstart-guide";
  const guideSummary = el(
    "summary",
    "shell-guide-summary",
    "New to this model? Read the 60-second guide (what it tests & how to read it)"
  );
  const guideBody = el("div", "shell-guide-body");
  guideBody.appendChild(
    el(
      "p",
      "shell-guide-lead",
      "Pick one of the 4 scenario cards below, read the Plain-English Verdict right underneath, then drag the 3 core stress sliders (NAIC downgrade notches, credit spread widening, and 2045+ ARD extension share). Open Advanced Assumptions or switch tabs when you want the 4×4 matrix or all 127 filed CUSIPs."
    )
  );
  const guideGrid = el("div", "shell-guide-grid");
  const guideSteps = [
    [
      "1. Pick an Insurer or Scenario Question",
      "Stress all 3 flagship general accounts combined ($4.24B across 127 YE 2025 Schedule D CUSIPs) or isolate Corebridge AGL ($3.09B; 24.7% of statutory surplus), MetLife MLIC ($901M + 2 real Q3 2026 Part 3 downgrades), or Prudential PICA ($252M; 100% NAIC 1).",
    ],
    [
      "2. Move the 3 Core Stress Levers",
      "Base NAIC Downgrade shifts bonds down the official 20-tier LR002/LR030 C-1 bond ladder; Credit Spread Shock reprices every bond via semi-annual Yield-to-Worst; 2045+ ARD Extension stretches multi-site DC ABS past their illustrative 5-year ARD toward 2045–2055 legal final (with an equal-principal sweep toggle in Advanced Assumptions).",
    ],
    [
      "3. Compare Statutory Capital vs. Economic MTM",
      "Under NAIC SSAP No. 26/43, NAIC 1–5 bonds carry at amortized cost (BACV), so statutory C-1 / TAC drain hits RBC ratios immediately while unrealized duration & extension MTM losses stay off statutory surplus unless bonds are sold, impaired (OTTI), or downgraded to NAIC 6. Use the 4×4 Matrix and CUSIP Ledger tabs to inspect individual lots.",
    ],
  ];
  for (const [stTitle, stDesc] of guideSteps) {
    const card = el("div", "shell-guide-card");
    card.append(
      el("strong", "shell-guide-card-title", stTitle),
      el("p", "shell-guide-card-desc", stDesc)
    );
    guideGrid.appendChild(card);
  }
  guideBody.appendChild(guideGrid);
  guideBox.append(guideSummary, guideBody);
  section.appendChild(guideBox);

  // 4 Question-Driven Preset Cards
  const presetStrip = el("div", "shell-preset-strip");
  const presetCards = {};
  for (const pid of PRESET_ORDER) {
    const p = SCENARIO_PRESETS[pid];
    const card = el("button", "shell-preset-card");
    card.type = "button";
    card.dataset.presetId = pid;
    const kickerMap = {
      two_notch_extension: "All 3 Insurers · Base Stress",
      agl_fallen_angel: "Corebridge AGL · Fallen Angel",
      plr_svo_challenge: "NAIC SVO · PLR Challenge",
      severe_ai_bust: "Severe AI Bust · 350 bps + Ext.",
    };
    card.append(
      el("span", "shell-preset-kicker", kickerMap[pid] || pid),
      el("span", "shell-preset-q", p.title),
      el("span", "shell-preset-stat", p.subtitle)
    );
    card.addEventListener("click", () => {
      inputs = normalizeInsurerRbcInputs({ ...p.inputs });
      syncControlsFromInputs();
      recomputeAndRender();
      emitChange();
    });
    presetCards[pid] = card;
    presetStrip.appendChild(card);
  }
  section.appendChild(presetStrip);

  // Above-the-Fold Plain-English Verdict Host & Collapsible Legal Caveats Host
  const verdictHost = el("div", "gpu-verdict-host");
  const caveatsHost = el("div", "shell-disclosure-host");
  section.append(verdictHost, caveatsHost);

  // Core Controls Panel (4 Primary Levers + Grouped Advanced Drawer)
  const controlsCard = el("div", "calc-inputs-card");
  const primaryGrid = el("div", "gpu-primary-controls");

  // Control 1: Insurer Scope Select
  const scopeField = el("div", "calc-field");
  const scopeLbl = el("label", "calc-field-label", "Insurer Portfolio Scope");
  scopeLbl.setAttribute("for", "rbc-insurer-select");
  const scopeSel = el("select", "calc-select");
  scopeSel.id = "rbc-insurer-select";
  for (const optDef of insurerOptions) {
    const o = el("option", "", optDef.label);
    o.value = optDef.id;
    scopeSel.appendChild(o);
  }
  const scopeHint = el("span", "calc-field-hint", "YE 2025 Schedule D Part 1 general-account holdings.");
  scopeSel.addEventListener("change", () => {
    inputs = normalizeInsurerRbcInputs({ ...inputs, insurerScope: scopeSel.value });
    syncControlsFromInputs();
    recomputeAndRender();
    emitChange();
  });
  scopeField.append(scopeLbl, scopeSel, scopeHint);
  primaryGrid.appendChild(scopeField);

  const sliderRefs = {};
  function makePairedSlider({ id, key, labelText, unit, min, max, step, hintText }) {
    const wrap = el("div", "calc-field");
    const headRow = el("div", "gpu-slider-head");
    const lbl = el("label", "calc-field-label", labelText);
    lbl.setAttribute("for", `${id}-num`);
    const numWrap = el("span", "gpu-slider-num-wrap");
    const numInput = el("input", "calc-input gpu-slider-num");
    numInput.type = "number";
    numInput.id = `${id}-num`;
    numInput.min = String(min);
    numInput.max = String(max);
    numInput.step = String(step);
    numWrap.append(numInput, el("span", "gpu-slider-unit", unit));
    headRow.append(lbl, numWrap);

    const range = el("input", "gpu-range-slider");
    range.type = "range";
    range.id = `${id}-range`;
    range.min = String(min);
    range.max = String(max);
    range.step = String(step);
    range.setAttribute("aria-label", labelText);

    const hint = el("span", "calc-field-hint", hintText);

    const onUpdate = (rawVal) => {
      inputs = normalizeInsurerRbcInputs({ ...inputs, [key]: rawVal });
      syncControlsFromInputs();
      recomputeAndRender();
      emitChange();
    };
    range.addEventListener("input", () => onUpdate(range.value));
    numInput.addEventListener("change", () => onUpdate(numInput.value));

    wrap.append(headRow, range, hint);
    sliderRefs[key] = { range, numInput, hint };
    return wrap;
  }

  primaryGrid.append(
    makePairedSlider({
      id: "rbc-notches",
      key: "migrationNotches",
      labelText: "Base NAIC Downgrade",
      unit: "notches",
      min: 0,
      max: 6,
      step: 1,
      hintText: "Shifts in-scope bonds down the 20-tier NAIC C-1 ladder.",
    }),
    makePairedSlider({
      id: "rbc-spread",
      key: "spreadWideningBps",
      labelText: "Credit Spread Shock",
      unit: "bps",
      min: 0,
      max: 600,
      step: 25,
      hintText: "Widens YTM across scoped bonds (YTW semi-annual repricing).",
    }),
    makePairedSlider({
      id: "rbc-ext",
      key: "extensionSharePct",
      labelText: "2045+ ARD Extension",
      unit: "%",
      min: 0,
      max: 100,
      step: 10,
      hintText: "Share of ARD-to-legal-final tail realized by 2045+ DC ABS.",
    })
  );
  controlsCard.appendChild(primaryGrid);

  // Grouped Advanced Assumptions Drawer
  const advDetails = el("details", "shell-alert-banner is-info gpu-legal-drawer gpu-advanced-drawer");
  const advSummary = el(
    "summary",
    "gpu-legal-summary",
    "Advanced Assumptions: Shock Scope, PLR SVO Haircut, Q3 Migrations, LR030 Tax Basis, BSF, Target RBC & Reinsurance Cession"
  );
  const advBody = el("div", "gpu-advanced-body");

  // Group A: Migration & Rating Controls
  advBody.appendChild(el("div", "gpu-adv-group-title", "Rating Migration & Extension-Wall Controls"));
  const grpA = el("div", "calc-inputs-grid gpu-adv-grid-4");

  const shockScopeWrap = el("div", "calc-field");
  const shockLbl = el("label", "calc-field-label", "Migration Shock Scope");
  shockLbl.setAttribute("for", "rbc-shock-scope");
  const shockSel = el("select", "calc-select");
  shockSel.id = "rbc-shock-scope";
  for (const [k, label] of Object.entries(SHOCK_SCOPES)) {
    const o = el("option", "", label);
    o.value = k;
    shockSel.appendChild(o);
  }
  shockSel.addEventListener("change", () => {
    inputs = normalizeInsurerRbcInputs({ ...inputs, shockScope: shockSel.value });
    syncControlsFromInputs();
    recomputeAndRender();
    emitChange();
  });
  shockScopeWrap.append(shockLbl, shockSel, el("span", "calc-field-hint", "Which holdings receive Base NAIC Downgrade notches."));

  const plrField = makePairedSlider({
    id: "rbc-plr-notches",
    key: "plrExtraNotches",
    labelText: "PLR Extra SVO Haircut",
    unit: "notches",
    min: 0,
    max: 4,
    step: 1,
    hintText: `Additional downgrade on ${plrPositions.length} Private Letter Rated (PL) CUSIPs (${fmtUsdM(plrTotalBacv)}).`,
  });

  const postArdWrap = el("div", "calc-field");
  const postArdLbl = el("label", "calc-field-label", "Post-ARD Amortization");
  postArdLbl.setAttribute("for", "rbc-post-ard-mode");
  const postArdSel = el("select", "calc-select");
  postArdSel.id = "rbc-post-ard-mode";
  for (const [k, label] of Object.entries(POST_ARD_AMORT_MODES)) {
    const o = el("option", "", label);
    o.value = k;
    postArdSel.appendChild(o);
  }
  postArdSel.addEventListener("change", () => {
    inputs = normalizeInsurerRbcInputs({ ...inputs, postArdAmortMode: postArdSel.value });
    syncControlsFromInputs();
    recomputeAndRender();
    emitChange();
  });
  const postArdHint = el(
    "span",
    "calc-field-hint",
    "Bullet is an upper bound; DC ABS normally sweeps excess cash flow after a missed ARD."
  );
  postArdWrap.append(postArdLbl, postArdSel, postArdHint);

  const ardField = makePairedSlider({
    id: "rbc-ard-yrs",
    key: "illustrativeArdYears",
    labelText: "Illustrative Baseline ARD",
    unit: "yrs",
    min: 2,
    max: 10,
    step: 0.5,
    hintText: "Assumed years-to-ARD for 2045+ DC ABS (Schedule D prints legal final only).",
  });

  grpA.append(shockScopeWrap, plrField, postArdWrap, ardField);
  advBody.appendChild(grpA);

  // Group B: Statutory RBC Parameters
  advBody.appendChild(el("div", "gpu-adv-group-title", "NAIC Statutory RBC & Reinsurance Parameters (LR002 / LR030)"));
  const grpB = el("div", "calc-inputs-grid gpu-adv-grid-4");

  const taxWrap = el("div", "calc-field");
  const taxLbl = el("label", "calc-field-label", "C-1 Display Tax Basis");
  taxLbl.setAttribute("for", "rbc-tax-basis");
  const taxSel = el("select", "calc-select");
  taxSel.id = "rbc-tax-basis";
  for (const [k, label] of Object.entries(TAX_BASES)) {
    const o = el("option", "", label);
    o.value = k;
    taxSel.appendChild(o);
  }
  taxSel.addEventListener("change", () => {
    inputs = normalizeInsurerRbcInputs({ ...inputs, taxBasis: taxSel.value });
    syncControlsFromInputs();
    recomputeAndRender();
    emitChange();
  });
  taxWrap.append(taxLbl, taxSel, el("span", "calc-field-hint", "TAC Drain always uses statutory LR030 after-tax basis."));

  const bsfField = makePairedSlider({
    id: "rbc-bsf",
    key: "bsfMultiplier",
    labelText: "Bond Size Factor (BSF)",
    unit: "x",
    min: 0.82,
    max: 1.30,
    step: 0.02,
    hintText: "1.00x standalone base; mega-insurers (>1,300 issuers) sit ~0.86x–0.90x.",
  });

  const targetRbcField = makePairedSlider({
    id: "rbc-target-pct",
    key: "targetRbcPct",
    labelText: "Target RBC Ratio (% ACL)",
    unit: "%",
    min: 200,
    max: 600,
    step: 25,
    hintText: "400% ACL = 2.0x CAL (each $1 post-tax C-1 requires $2.00 TAC).",
  });

  const cessField = makePairedSlider({
    id: "rbc-cession",
    key: "reinsuranceCessionPct",
    labelText: "Reinsurance Cession",
    unit: "%",
    min: 0,
    max: 50,
    step: 5,
    hintText: "Illustrative net-retained sensitivity (CUSIP-level cessions undisclosed).",
  });

  grpB.append(taxWrap, bsfField, targetRbcField, cessField);
  advBody.appendChild(grpB);

  // Toggle Row + Reset Button
  const toggleRow = el("div", "calc-toggle-row");
  const q3Label = el("label", "calc-checkbox-label");
  const q3Check = document.createElement("input");
  q3Check.type = "checkbox";
  q3Check.id = "rbc-q3-toggle";
  const q3Text = el("span", "", "Apply filed Q3 2026 MetLife Part 3 migrations (QTS Fayetteville 2.A→3.A & QTS Richmond III 2.A→2.C)");
  q3Check.addEventListener("change", () => {
    inputs = normalizeInsurerRbcInputs({ ...inputs, applyObservedQ3Migrations: q3Check.checked });
    syncControlsFromInputs();
    recomputeAndRender();
    emitChange();
  });
  q3Label.append(q3Check, q3Text);

  const resetBtn = el("button", "btn btn-outline btn-sm gpu-reset-btn", "Reset to default scenario");
  resetBtn.type = "button";
  resetBtn.addEventListener("click", () => {
    inputs = normalizeInsurerRbcInputs({ ...DEFAULT_INSURER_RBC_INPUTS });
    syncControlsFromInputs();
    recomputeAndRender();
    emitChange();
  });
  toggleRow.append(q3Label, resetBtn);
  const q3InactiveNote = el("span", "calc-field-hint");
  advBody.append(toggleRow, q3InactiveNote);

  advDetails.append(advSummary, advBody);
  controlsCard.appendChild(advDetails);
  section.appendChild(controlsCard);

  // 4-Card KPI Strip
  const kpiGrid = el("div", "shell-kpi-grid");
  section.appendChild(kpiGrid);

  // 3 URL-Persisted Sub-Tabs
  const tabsBar = el("div", "gpu-subtabs");
  tabsBar.setAttribute("role", "tablist");
  const tabDefs = [
    { id: "overview", label: "Overview & Charts" },
    { id: "matrix", label: "Migration × Spread Matrix (4×4)" },
    { id: "ledger", label: "CUSIP Stress Ledger" },
  ];
  const tabButtons = {};
  const tabPanels = {};

  for (const td of tabDefs) {
    const btn = el("button", "gpu-subtab-btn", td.label);
    btn.type = "button";
    btn.setAttribute("role", "tab");
    btn.dataset.tabId = td.id;
    btn.addEventListener("click", () => {
      activeTab = td.id;
      syncTabs();
      emitChange();
    });
    tabButtons[td.id] = btn;
    tabsBar.appendChild(btn);

    const panel = el("div", "gpu-tabpanel");
    panel.setAttribute("role", "tabpanel");
    tabPanels[td.id] = panel;
  }
  section.appendChild(tabsBar);

  // Tab 1: Overview & Charts
  const diagramHost = el("div", "gpu-timeline-host");
  const chartsStrip = el("div", "visual-strip");
  const c1ChartCard = el("div", "shell-chart-card");
  const mtmChartCard = el("div", "shell-chart-card");
  chartsStrip.append(c1ChartCard, mtmChartCard);
  const compTableHost = el("div", "shell-table-block");
  tabPanels.overview.append(diagramHost, chartsStrip, compTableHost);

  // Tab 2: Migration × Spread Matrix + NAIC 1–6 Tier Migration Table
  const matrixHost = el("div", "shell-table-block");
  const tierHost = el("div", "shell-table-block");
  tabPanels.matrix.append(matrixHost, tierHost);

  // Tab 3: Filterable Sticky CUSIP Stress Ledger
  const ledgerControls = el("div", "rbc-ledger-filters");
  const searchInput = el("input", "calc-input rbc-search-input");
  searchInput.type = "search";
  searchInput.placeholder = "Filter by CUSIP, issuer, or description…";
  searchInput.setAttribute("aria-label", "Filter CUSIP stress ledger");
  searchInput.addEventListener("input", () => {
    ledgerSearch = searchInput.value.trim().toLowerCase();
    renderLedgerTable();
  });

  const bucketFilter = el("select", "calc-select rbc-bucket-select");
  bucketFilter.setAttribute("aria-label", "Filter by collateral bucket");
  bucketFilter.appendChild(el("option", "", "All Collateral Buckets"));
  bucketFilter.firstChild.value = "all";
  for (const b of BUCKET_ORDER) {
    const o = el("option", "", BUCKET_LABELS[b]);
    o.value = b;
    bucketFilter.appendChild(o);
  }
  bucketFilter.addEventListener("change", () => {
    ledgerBucket = bucketFilter.value;
    renderLedgerTable();
  });

  const fallenLbl = el("label", "calc-checkbox-label");
  const fallenChk = document.createElement("input");
  fallenChk.type = "checkbox";
  fallenChk.addEventListener("change", () => {
    ledgerFallenOnly = fallenChk.checked;
    renderLedgerTable();
  });
  fallenLbl.append(fallenChk, el("span", "", "Fallen Angels Only"));

  const plrFilterLbl = el("label", "calc-checkbox-label");
  const plrFilterChk = document.createElement("input");
  plrFilterChk.type = "checkbox";
  plrFilterChk.addEventListener("change", () => {
    ledgerPlrOnly = plrFilterChk.checked;
    renderLedgerTable();
  });
  plrFilterLbl.append(plrFilterChk, el("span", "", "PLR Only"));

  ledgerControls.append(searchInput, bucketFilter, fallenLbl, plrFilterLbl);
  const ledgerHost = el("div", "shell-table-block");
  tabPanels.ledger.append(ledgerControls, ledgerHost);

  section.append(tabPanels.overview, tabPanels.matrix, tabPanels.ledger);

  // Footer
  const foot = el("div", "calc-methodology-foot");
  const footP = el("p", "calc-methodology-note");
  footP.append(
    document.createTextNode("Primary sources: YE 2025 NAIC Annual Statement pp. 2–3 & Schedule D Part 1 filings for Corebridge AGL (NAIC #60488), MetLife MLIC (#65978 + Q3 2026 Part 3), and Prudential PICA (#68241 Vol. 1 & Vol. 2) via "),
    el("code", "", "data/insurer_schedule_d.json"),
    document.createTextNode(". NAIC C-1 factors reflect official YE 2021–present 20-designation LR002 base factors and LR030 tax factors (0.1680 NAIC 1–5 & BSF; 0.2100 NAIC 6 base), pinned against "),
    el("code", "", "data/naic_rbc_reference.json"),
    document.createTextNode(". Illustrative ARD, post-ARD amortization, and reinsurance cession assumptions are explicitly labeled. Audited under the "),
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/model_verification_harness_explainer.md",
      "5-Stage Financial Model Verification & UX Harness ↗",
      "inline-source-link"
    ),
    document.createTextNode(" · "),
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/model_insurer_rbc.py",
      "Standalone Python Engine (scripts/model_insurer_rbc.py) ↗",
      "inline-source-link"
    ),
    document.createTextNode(". Not investment, actuarial, or regulatory advice.")
  );
  foot.appendChild(footP);
  section.appendChild(foot);

  function syncTabs() {
    for (const td of tabDefs) {
      const isAct = activeTab === td.id;
      tabButtons[td.id].classList.toggle("is-active", isAct);
      tabButtons[td.id].setAttribute("aria-selected", isAct ? "true" : "false");
      tabPanels[td.id].classList.toggle("is-hidden", !isAct);
    }
  }

  function syncControlsFromInputs() {
    scopeSel.value = inputs.insurerScope;
    shockSel.value = inputs.shockScope;
    postArdSel.value = inputs.postArdAmortMode;
    taxSel.value = inputs.taxBasis;
    q3Check.checked = Boolean(inputs.applyObservedQ3Migrations);

    for (const [key, ref] of Object.entries(sliderRefs)) {
      ref.range.value = String(inputs[key]);
      ref.numInput.value = String(inputs[key]);
    }

    // Active preset highlight
    for (const pid of PRESET_ORDER) {
      const pInp = SCENARIO_PRESETS[pid].inputs;
      const matches = Object.keys(pInp).every((k) => inputs[k] === pInp[k]);
      presetCards[pid].classList.toggle("is-selected", matches);
    }

    // Inactive-lever & scope-interaction feedback
    const q3Active = inputs.insurerScope === "all_sample" || inputs.insurerScope === "metlife_mlic";
    q3Check.disabled = !q3Active;
    if (!q3Active) {
      q3InactiveNote.textContent =
        "Inactive for this insurer: the two filed Q3 2026 Part 3 migrations belong to MetLife (MLIC) only.";
    } else if (inputs.applyObservedQ3Migrations && inputs.shockScope === "naic2_fallen_angel") {
      q3InactiveNote.textContent =
        "Active: QTS Fayetteville settles to 3.A in Q3 (already NAIC 3, skipped by NAIC 2 shock), while QTS Richmond III settles to 2.C then takes the NAIC 2 shock.";
    } else {
      q3InactiveNote.textContent =
        "Replays observed Q3 2026 MetLife Part 3 downgrades before scenario shocks.";
    }

    if (inputs.shockScope === "plr_only" && inputs.plrExtraNotches > 0) {
      sliderRefs.migrationNotches.hint.textContent =
        `Applies to PLR holdings and stacks additively with +${inputs.plrExtraNotches} PLR SVO haircut (total +${inputs.migrationNotches + inputs.plrExtraNotches} notches, capped at NAIC 6).`;
    } else {
      sliderRefs.migrationNotches.hint.textContent =
        `Applies to: ${SHOCK_SCOPES[inputs.shockScope]}.`;
    }
    const extIsZero = inputs.extensionSharePct === 0;
    postArdSel.disabled = extIsZero;
    if (extIsZero) {
      sliderRefs.extensionSharePct.hint.textContent =
        "0% extension: 2045+ DC ABS refinance on time at illustrative ARD.";
      postArdHint.textContent =
        "Inactive at 0% ARD extension (increase 2045+ ARD Extension above 0% to test post-ARD sweep modes).";
    } else if (inputs.postArdAmortMode === "bullet_upper_bound") {
      sliderRefs.extensionSharePct.hint.textContent =
        `Extends 2045+ DC ABS ${inputs.extensionSharePct.toFixed(0)}% of the way from ${inputs.illustrativeArdYears.toFixed(1)}-yr ARD to 2045–2055 legal final (bullet upper bound).`;
      postArdHint.textContent =
        "Upper bound (no post-ARD principal paydown); switch to an equal-principal sweep to model excess-cash-flow turbo amortization.";
    } else {
      const yrsTag = inputs.postArdAmortMode.replace("amort_", "").replace("yr", "-yr");
      sliderRefs.extensionSharePct.hint.textContent =
        `Extends 2045+ DC ABS ${inputs.extensionSharePct.toFixed(0)}% past ${inputs.illustrativeArdYears.toFixed(1)}-yr ARD with an equal-principal sweep (up to ${yrsTag}, capped at legal final).`;
      postArdHint.textContent =
        `Active: equal semi-annual principal paydowns over up to ${yrsTag} after ARD (capped at extended maturity).`;
    }
  }

  function renderLedgerTable() {
    ledgerHost.replaceChildren();
    if (!lastResult) return;

    const filtered = lastResult.positions.filter((r) => {
      if (ledgerBucket !== "all" && r.bucket !== ledgerBucket) return false;
      if (ledgerFallenOnly && !r.isFallenAngel) return false;
      if (ledgerPlrOnly && !r.isPlr) return false;
      if (ledgerSearch) {
        const hay = `${r.cusip} ${r.description} ${r.insurer} ${r.baseSubtier} ${r.stressedSubtier}`.toLowerCase();
        if (!hay.includes(ledgerSearch)) return false;
      }
      return true;
    });

    const headBar = el("div", "gpu-ledger-head");
    const cessCue = inputs.reinsuranceCessionPct > 0
      ? " · Gross pre-cession Schedule D lot figures (CUSIP-level cessions undisclosed)"
      : "";
    headBar.append(
      el("h3", "subsection-title", `CUSIP-Level Stress Ledger (${filtered.length} of ${lastResult.positionCount} holdings)`),
      el("span", "gpu-scroll-cue", `Scroll horizontally & vertically · CUSIP column stays pinned${cessCue}`)
    );
    ledgerHost.appendChild(headBar);

    const wrap = el("div", "table-scroll-wrap ledger-table-wrap");
    const tbl = el("table", "data-table ledger-table");
    const thead = el("thead");
    const htr = el("tr");
    const cols = [
      { label: "CUSIP / Issuer", num: false },
      { label: "Insurer", num: false },
      { label: "Bucket", num: false },
      { label: "NAIC Move", num: false },
      { label: "BACV", num: true },
      { label: "Life (Base→Ext)", num: true },
      { label: "Mod. Dur.", num: true },
      { label: "Base C-1", num: true },
      { label: "Stress C-1", num: true },
      { label: "Δ C-1", num: true },
      { label: "Spread MTM", num: true },
      { label: "Ext. MTM", num: true },
      { label: "Total MTM", num: true },
    ];
    for (const c of cols) {
      htr.appendChild(el("th", c.num ? "num" : "", c.label));
    }
    thead.appendChild(htr);
    tbl.appendChild(thead);

    const tbody = el("tbody");
    for (const r of filtered) {
      const tr = el("tr", r.naic6CarryWritedownM > 0 || r.isFallenAngel ? "row-shortfall" : "");
      const stickyTd = el("td", "ledger-sticky-col");
      const cusipNode = r.sourceUrl
        ? safeExternalLink(r.sourceUrl, r.cusip, "inline-source-link mono")
        : el("span", "mono", r.cusip);
      stickyTd.append(cusipNode, document.createElement("br"), el("span", "calc-field-hint", r.description.slice(0, 34)));
      tr.appendChild(stickyTd);

      tr.appendChild(el("td", "", r.insurer));
      tr.appendChild(el("td", "", r.bucketLabel));

      const moveText = r.notchesMoved > 0
        ? `${r.baseSubtier} → ${r.stressedSubtier} (+${r.notchesMoved})`
        : r.baseSubtier;
      const moveTd = el("td", r.isFallenAngel ? "cell-alert mono" : "mono", moveText);
      if (r.isPlr) {
        moveTd.appendChild(document.createTextNode(" · PL"));
      }
      if (r.q3MigrationApplied) {
        moveTd.appendChild(document.createTextNode(" · Q3"));
      }
      if (r.isAnomalousCoupon) {
        moveTd.appendChild(document.createTextNode(" · Low cpn*"));
      }
      tr.appendChild(moveTd);

      tr.appendChild(el("td", "num", fmtUsdM(r.bacvM, 2)));
      tr.appendChild(el("td", "num", `${r.baseLifeYrs.toFixed(1)}y → ${r.stressedLifeYrs.toFixed(1)}y`));
      tr.appendChild(el("td", "num", `${r.baseModDur.toFixed(1)}y → ${r.stressedModDur.toFixed(1)}y`));
      tr.appendChild(el("td", "num", fmtUsdM(r.baselineC1M, 2)));
      tr.appendChild(el("td", "num", fmtUsdM(r.stressedC1M, 2)));
      tr.appendChild(el("td", r.deltaC1M >= 2.0 ? "num cell-alert" : "num", fmtSignedUsdM(r.deltaC1M, 2)));
      tr.appendChild(el("td", "num", fmtUsdM(r.baseSpreadMtmLossM, 2)));
      tr.appendChild(el("td", "num", fmtUsdM(r.extensionPenaltyMtmM, 2)));
      tr.appendChild(el("td", r.mtmLossPctOfFv >= 20.0 ? "num cell-alert" : "num", `${fmtUsdM(r.totalMtmLossM, 2)} (${r.mtmLossPctOfFv.toFixed(1)}%)`));

      tbody.appendChild(tr);
    }
    if (filtered.length === 0) {
      const emptyTr = el("tr");
      const emptyTd = el("td", "", "No Schedule D positions match the current filter.");
      emptyTd.colSpan = cols.length;
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
    }
    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
    ledgerHost.appendChild(wrap);
    if (lastResult.portfolio.anomalousCouponCount > 0) {
      ledgerHost.appendChild(
        el(
          "p",
          "calc-field-hint",
          "*Low cpn denotes filed USD Private Letter Rated holdings with unusually low printed coupons vs. rating tier (CoreWeave 21881#-AA-4 at 3.985% 3.A PL and Switch Bighorn 87106*-AA-8 at 2.281% 1.F PL, printed verbatim from Schedule D)."
        )
      );
    }
  }

  function recomputeAndRender() {
    const res = computeInsurerRbcModel(safeDoc, inputs);
    lastResult = res;
    const sc = res.statutoryCapital;
    const mtm = res.economicMtm;
    const bs = res.balanceSheetContext;
    const port = res.portfolio;

    // Update Ledger Tab Count
    tabButtons.ledger.textContent = `CUSIP Stress Ledger (${res.positionCount})`;

    // 1. Plain-English Verdict Card
    verdictHost.replaceChildren();
    const vCard = el("div", `gpu-verdict-card ${verdictToneClass(res.verdict.status)}`);
    const vTop = el("div", "gpu-verdict-top");
    vTop.append(
      el("span", "gpu-verdict-kicker", `${res.scopeLabel} · ${res.positionCount} CUSIPs`),
      el("span", `gpu-verdict-badge ${statusBadgeClass(res.verdict.status)}`, res.verdict.statusLabel)
    );
    vCard.append(vTop, el("p", "gpu-verdict-text", buildPlainEnglishVerdict(res)));

    if (bs.surplusM === null) {
      vCard.appendChild(
        el(
          "p",
          "gpu-verdict-extra-alert",
          `Undisclosed Statutory Denominator: Statutory surplus, AVR, and total bonds are not disclosed for ${res.shortLabel} in this dataset and are emitted strictly as N/A (never $0).`
        )
      );
    } else if (sc.netNaic6CarryWritedownM > 0.05) {
      vCard.appendChild(
        el(
          "p",
          "gpu-verdict-extra-alert",
          `SSAP No. 26/43 NAIC 6 Carry Write-Down Active: ${fmtUsdM(port.naic6AfterBacvM)} of holdings hit NAIC 6, forcing ${fmtUsdM(sc.netNaic6CarryWritedownM)} in immediate lower-of-cost-or-fair-value surplus charges.`
        )
      );
    }
    verdictHost.appendChild(vCard);

    // 2. Collapsible Legal & Statutory Caveats Drawer
    caveatsHost.replaceChildren();
    const cDet = el("details", "shell-alert-banner is-info gpu-legal-drawer");
    cDet.appendChild(
      el("summary", "gpu-legal-summary", "Statutory Accounting Scope, Primary Schedule D Links & Illustrative Assumptions (Click to inspect)")
    );
    const ul = el("ul", "gpu-legal-list");
    for (const cav of res.methodologyCaveats) {
      ul.appendChild(el("li", "", cav));
    }
    const linksLi = el("li");
    linksLi.append(el("strong", "", "Primary Filings: "));
    const insList = safeDoc.insurers || [];
    insList.forEach((ins, idx) => {
      if (idx > 0) linksLi.append(document.createTextNode(" · "));
      if (ins.filingUrl) {
        linksLi.append(safeExternalLink(ins.filingUrl, `${ins.shortName} YE25 Sched D PDF ↗`, "inline-source-link"));
      }
      if (ins.vol1FilingUrl) {
        linksLi.append(document.createTextNode(" / "), safeExternalLink(ins.vol1FilingUrl, "PICA Vol. 1 Balance Sheet PDF ↗", "inline-source-link"));
      }
      if (ins.q3FilingUrl) {
        linksLi.append(document.createTextNode(" / "), safeExternalLink(ins.q3FilingUrl, "MLIC Q3 2026 PDF ↗", "inline-source-link"));
      }
    });
    ul.appendChild(linksLi);
    cDet.appendChild(ul);
    caveatsHost.appendChild(cDet);

    // 3. 4-Card KPI Strip
    kpiGrid.replaceChildren();
    const hasCess = inputs.reinsuranceCessionPct > 0;
    const netSuffix = hasCess ? ` (net of ${inputs.reinsuranceCessionPct.toFixed(0)}% ceded)` : "";

    const k1 = el("div", "kpi-card");
    const k1Lbl = el("div", "kpi-label");
    k1Lbl.append(
      document.createTextNode("Statutory "),
      abbrEl("C-1 RBC", "NAIC Life Risk-Based Capital C-1o asset default capital charge for bonds (Schedule LR002 / LR030)."),
      document.createTextNode(` (${sc.taxBasis === "after_tax" ? "After-Tax" : "Pre-Tax"})`)
    );
    k1.append(
      k1Lbl,
      el("div", `kpi-value ${sc.netDeltaC1M >= 25 ? "status-alert" : ""}`, `${fmtUsdM(sc.netBaselineC1M)} → ${fmtUsdM(sc.netStressedC1M)}`),
      el("div", "kpi-sub", `${fmtSignedUsdM(sc.netDeltaC1M)} delta${netSuffix} (${sc.c1Multiplier.toFixed(2)}x) · ${sc.baselineC1PctOfBacv.toFixed(2)}% → ${sc.stressedC1PctOfBacv.toFixed(2)}% of BACV`)
    );

    const k2 = el("div", "kpi-card");
    const k2Lbl = el("div", "kpi-label");
    k2Lbl.append(
      abbrEl("TAC Drain", "Standalone pre-covariance Total Adjusted Capital required to hold the Target RBC % of Authorized Control Level (ACL = 0.5 × CAL), plus any NAIC 6 carry write-down."),
      document.createTextNode(` @ ${inputs.targetRbcPct.toFixed(0)}% ACL`)
    );
    const k2Sub = bs.surplusM === null
      ? "Surplus & AVR undisclosed"
      : `${fmtPct(bs.tacDrainPctOfSurplus)} of surplus · ${fmtPct(bs.tacDrainPctOfAvr)} of AVR (${bs.ratioScopeNote})`;
    k2.append(
      k2Lbl,
      el("div", `kpi-value ${bs.tacDrainPctOfSurplus !== null && bs.tacDrainPctOfSurplus >= 3 ? "status-alert" : ""}`, fmtUsdM(sc.netTacDrainAtTargetM)),
      el("div", "kpi-sub", k2Sub)
    );

    const k3 = el("div", "kpi-card");
    const k3Lbl = el("div", "kpi-label");
    k3Lbl.append(
      document.createTextNode("Economic "),
      abbrEl("MTM Loss", "Yield-to-Worst semi-annual mark-to-market valuation drop from spread widening and ARD extension. Unrealized on NAIC 1–5 statutory carry under SSAP No. 26/43."),
      document.createTextNode(" (YTW)")
    );
    const k3SurpNote = bs.mtmLossPctOfSurplus !== null
      ? ` · ${fmtPct(bs.mtmLossPctOfSurplus)} of surplus`
      : "";
    k3.append(
      k3Lbl,
      el("div", `kpi-value ${mtm.netMtmLossPctOfGrossFv >= 15 ? "status-alert" : ""}`, `${fmtUsdM(mtm.netTotalMtmLossM)} (${mtm.mtmLossPctOfFv.toFixed(1)}% FV)`),
      el("div", "kpi-sub", `Spread ${fmtUsdM(mtm.netBaseSpreadMtmLossM)} + ARD ext. ${fmtUsdM(mtm.netExtensionPenaltyMtmM)}${netSuffix}${k3SurpNote}`)
    );

    const k4 = el("div", "kpi-card");
    const k4Lbl = el("div", "kpi-label");
    k4Lbl.append(
      abbrEl("Mod. Duration", "Fair-value-weighted Modified Duration (price sensitivity per +100 bps yield shift)."),
      document.createTextNode(" & Fallen Angels")
    );
    const durSign = mtm.durationJumpYrs > 0 ? "+" : "";
    const durWord = mtm.durationJumpYrs > 0 ? "extension jump" : "duration shift";
    k4.append(
      k4Lbl,
      el("div", "kpi-value", `${mtm.baseModDurationYrs.toFixed(2)}y → ${mtm.stressedModDurationYrs.toFixed(2)}y`),
      el("div", "kpi-sub", `${durSign}${mtm.durationJumpYrs.toFixed(2)}y ${durWord} · ${res.fallenAngelsCount} fallen angels (${fmtUsdM(res.fallenAngelsBacvM)})`)
    );

    kpiGrid.append(k1, k2, k3, k4);

    // 4. Tab 1 — Signature Conceptual SVG Diagram
    diagramHost.replaceChildren();
    const diagCard = el("div", "shell-chart-card gpu-timeline-card");
    const diagHead = el("div", "gpu-timeline-head");
    diagHead.append(
      el("h3", "subsection-title", "Statutory RBC Capital Hit vs. Economic Extension-Wall MTM Gap"),
      el("span", "gpu-timeline-sub", "Compares immediate statutory RBC capital charge against unrealized YTW mark-to-market duration loss")
    );
    const diagScroll = el("div", "gpu-timeline-scroll");
    diagScroll.appendChild(renderStatutoryVsMtmDiagram(res));
    const diagLegend = el("div", "gpu-timeline-legend");
    const legendItems = [
      ["swatch-loan", "Baseline C-1 Charge"],
      ["swatch-tail", "Migration C-1 Delta / Spread MTM / NAIC 2"],
      ["swatch-econ", "TAC Needed @ Target RBC"],
      ["swatch-delay", "ARD Extension Penalty / NAIC 6 WD / NAIC 3+"],
      ["swatch-anchor", "Post-Shock NAIC 1"],
    ];
    for (const [swCls, txt] of legendItems) {
      const item = el("span", "gpu-tl-legend-item");
      item.append(el("span", `gpu-tl-swatch ${swCls}`), document.createTextNode(txt));
      diagLegend.appendChild(item);
    }
    diagCard.append(diagHead, diagScroll, diagLegend);
    diagramHost.appendChild(diagCard);

    // 5. Tab 1 — 2-Column Horizontal Bar Charts (C-1 Delta vs. Economic MTM by Bucket)
    const chartBasisNote = hasCess
      ? `Gross Schedule D bucket totals before ${inputs.reinsuranceCessionPct.toFixed(0)}% portfolio cession sensitivity.`
      : `Gross ${sc.taxBasis === "after_tax" ? "LR030 after-tax" : "LR002 pre-tax"} C-1 charge after migration shocks.`;
    c1ChartCard.replaceChildren();
    c1ChartCard.append(
      el("h3", "subsection-title", "Stressed Statutory C-1 Charge by Collateral Bucket ($M)"),
      el("p", "gpu-chart-subnote", chartBasisNote),
      renderHorizontalBarChart(
        res.bucketBreakdown.map((b) => ({
          label: `${BUCKET_SHORT_LABELS[b.bucket] || b.label} (${b.positionCount})`,
          value: b.stressedC1M,
          formatted: `${fmtUsdM(b.stressedC1M)} (+${fmtUsdM(b.deltaC1M)})`,
          color: b.bucket === "dc_abs_lease_backed" ? "#2563eb" : b.bucket === "dc_single_site_or_jv" ? "#d97706" : b.bucket === "neocloud_gpu" ? "#dc2626" : "#059669",
        })),
        { maxVal: Math.max(1, ...res.bucketBreakdown.map((b) => b.stressedC1M)) }
      )
    );

    mtmChartCard.replaceChildren();
    mtmChartCard.append(
      el("h3", "subsection-title", "Economic MTM Loss by Collateral Bucket ($M)"),
      el("p", "gpu-chart-subnote", `Gross YTW spread widening + 2045–2055 ARD extension penalty${hasCess ? " (pre-cession)" : ""} (unrealized on NAIC 1–5 carry).`),
      renderHorizontalBarChart(
        res.bucketBreakdown.map((b) => ({
          label: `${BUCKET_SHORT_LABELS[b.bucket] || b.label} (${b.positionCount})`,
          value: b.totalMtmLossM,
          formatted: `${fmtUsdM(b.totalMtmLossM)} (Ext ${fmtUsdM(b.extensionPenaltyMtmM)})`,
          color: b.extensionPenaltyMtmM > 0 ? "#dc2626" : "#d97706",
        })),
        { maxVal: Math.max(1, ...res.bucketBreakdown.map((b) => b.totalMtmLossM)) }
      )
    );

    // 6. Tab 1 — 3-Insurer Side-by-Side Comparison Table
    compTableHost.replaceChildren();
    compTableHost.appendChild(el("h3", "subsection-title", `3-Insurer Statutory Capital & Extension Comparison${hasCess ? ` (Net of ${inputs.reinsuranceCessionPct.toFixed(0)}% Ceded · Click row to isolate)` : " (Click row to isolate insurer)"}`));
    const compWrap = el("div", "table-scroll-wrap");
    const compTbl = el("table", "data-table comp-table");
    const cThead = el("thead");
    const cHtr = el("tr");
    for (const [lbl, num] of [
      ["Insurer", false],
      ["CUSIPs", true],
      ["Gross BACV", true],
      ["2045+ ABS", true],
      ["PLR %", true],
      [hasCess ? "Net Base → Stress C-1" : "Base → Stress C-1", true],
      ["Net TAC Drain", true],
      ["% Surplus", true],
      ["Duration Jump", true],
      ["Net MTM Loss", true],
      ["Status", false],
    ]) {
      cHtr.appendChild(el("th", num ? "num" : "", lbl));
    }
    cThead.appendChild(cHtr);
    compTbl.appendChild(cThead);

    const cTbody = el("tbody");
    for (const row of res.insurerComparison) {
      const tr = el("tr", row.isActiveScope ? "is-active-row" : "");
      const nameTd = el("td");
      const btn = el("button", "link-btn", row.shortLabel);
      btn.type = "button";
      btn.addEventListener("click", () => {
        inputs = normalizeInsurerRbcInputs({ ...inputs, insurerScope: row.insurerId });
        syncControlsFromInputs();
        recomputeAndRender();
        emitChange();
      });
      nameTd.appendChild(btn);
      tr.appendChild(nameTd);
      tr.appendChild(el("td", "num", String(row.positionCount)));
      tr.appendChild(el("td", "num", fmtUsdM(row.bacvM)));
      tr.appendChild(el("td", "num", `${row.ardExtensionWallSharePct.toFixed(1)}%`));
      tr.appendChild(el("td", "num", `${row.plrSharePct.toFixed(1)}%`));
      tr.appendChild(el("td", "num", `${fmtUsdM(row.netBaselineC1M)} → ${fmtUsdM(row.netStressedC1M)}`));
      tr.appendChild(el("td", "num", fmtUsdM(row.netTacDrainAtTargetM)));
      tr.appendChild(
        el(
          "td",
          row.tacDrainPctOfSurplus !== null && row.tacDrainPctOfSurplus >= 3 ? "num cell-alert" : "num",
          row.tacDrainPctOfSurplus === null ? "Undisclosed" : `${row.tacDrainPctOfSurplus.toFixed(2)}%`
        )
      );
      tr.appendChild(el("td", "num", `${row.baseModDurationYrs.toFixed(1)}y → ${row.stressedModDurationYrs.toFixed(1)}y`));
      tr.appendChild(el("td", "num", fmtUsdM(row.netTotalMtmLossM)));
      tr.appendChild(el("td", statusBadgeClass(row.status), row.statusLabel));
      cTbody.appendChild(tr);
    }
    compTbl.appendChild(cTbody);
    compWrap.appendChild(compTbl);
    compTableHost.appendChild(compWrap);

    // 7. Tab 2 — 4×4 Migration × Spread Matrix
    matrixHost.replaceChildren();
    const matrix = buildMigrationSpreadMatrix(safeDoc, inputs);
    const matScopeNote = inputs.insurerScope === "all_sample"
      ? ` Surplus % reflects ${bs.ratioScopeNote}.`
      : "";
    matrixHost.append(
      el("h3", "subsection-title", `4×4 Migration × Spread Sensitivity Matrix (${res.shortLabel})`),
      el("p", "gpu-chart-subnote", `Each cell shows Net TAC Drain @ Target RBC / Economic MTM Loss. Click any cell to apply its notch & spread shock.${matScopeNote}`)
    );
    const mWrap = el("div", "table-scroll-wrap");
    const mTbl = el("table", "data-table");
    const mThead = el("thead");
    const mHtr = el("tr");
    mHtr.appendChild(el("th", "", "Downgrade \\ Spread"));
    for (const sp of matrix.spreadSteps) {
      mHtr.appendChild(el("th", "num", `+${sp.toFixed(0)} bps`));
    }
    mThead.appendChild(mHtr);
    mTbl.appendChild(mThead);

    const mTbody = el("tbody");
    for (const r of matrix.rows) {
      const tr = el("tr");
      tr.appendChild(el("td", "mono", `+${r.migrationNotches} ${r.migrationNotches === 1 ? "notch" : "notches"}`));
      for (const c of r.cells) {
        const isCurrent = c.migrationNotches === inputs.migrationNotches && Math.abs(c.spreadWideningBps - inputs.spreadWideningBps) < 1e-6;
        const cls = ["num"];
        if (c.status === "severe_capital_stress") cls.push("cell-alert");
        if (isCurrent) cls.push("is-active-row");
        const td = el("td", cls.join(" "));
        const cellBtn = el("button", "link-btn", `TAC ${fmtUsdM(c.netTacDrainAtTargetM)} / MTM ${fmtUsdM(c.netTotalMtmLossM)}`);
        cellBtn.type = "button";
        cellBtn.addEventListener("click", () => {
          inputs = normalizeInsurerRbcInputs({
            ...inputs,
            migrationNotches: c.migrationNotches,
            spreadWideningBps: c.spreadWideningBps,
          });
          syncControlsFromInputs();
          recomputeAndRender();
          emitChange();
        });
        td.appendChild(cellBtn);
        if (c.tacDrainPctOfSurplus !== null) {
          td.append(document.createElement("br"), el("span", "calc-field-hint", `${c.tacDrainPctOfSurplus.toFixed(2)}% surp. TAC · ${c.mtmLossPctOfSurplus.toFixed(2)}% surp. MTM`));
        }
        tr.appendChild(td);
      }
      mTbody.appendChild(tr);
    }
    mTbl.appendChild(mTbody);
    mWrap.appendChild(mTbl);
    matrixHost.appendChild(mWrap);

    // 8. Tab 2 — NAIC 1–6 Tier Migration Breakdown + Official Factor Schedule Reference
    tierHost.replaceChildren();
    tierHost.appendChild(el("h3", "subsection-title", "NAIC Tier Migration Distribution & Official LR002 / LR030 C-1 Factor Schedule"));
    const tWrap = el("div", "table-scroll-wrap");
    const tTbl = el("table", "data-table");
    const tThead = el("thead");
    const tHtr = el("tr");
    for (const [lbl, num] of [
      ["NAIC Tier", false],
      ["NRSRO Equiv.", false],
      ["Pre-Tax Factor (LR002)", true],
      ["After-Tax Factor (LR030)", true],
      ["Before BACV", true],
      ["After BACV", true],
      ["Net Migration Shift", true],
    ]) {
      tHtr.appendChild(el("th", num ? "num" : "", lbl));
    }
    tThead.appendChild(tHtr);
    tTbl.appendChild(tThead);

    const tTbody = el("tbody");
    for (const tm of res.tierMigration) {
      const subRows = NAIC_FACTOR_SCHEDULE.filter((x) => x.tier === tm.tier);
      const lo = subRows[0];
      const hi = subRows[subRows.length - 1];
      const preRange = lo.subtier === hi.subtier
        ? `${lo.preTaxPct.toFixed(3)}%`
        : `${lo.preTaxPct.toFixed(3)}%–${hi.preTaxPct.toFixed(3)}%`;
      const postLo = lo.preTaxPct * (1 - lo.taxFactor);
      const postHi = hi.preTaxPct * (1 - hi.taxFactor);
      const postRange = lo.subtier === hi.subtier
        ? `${postLo.toFixed(3)}%`
        : `${postLo.toFixed(3)}%–${postHi.toFixed(3)}%`;
      const nrsroRange = lo.nrsro === hi.nrsro ? lo.nrsro : `${lo.nrsro} to ${hi.nrsro}`;

      const tr = el("tr", tm.tier >= 3 && tm.afterBacvM > 0 ? "row-tail-phase" : "");
      tr.appendChild(el("td", "mono", tm.label));
      tr.appendChild(el("td", "", nrsroRange));
      tr.appendChild(el("td", "num mono", preRange));
      tr.appendChild(el("td", "num mono", postRange));
      tr.appendChild(el("td", "num", fmtUsdM(tm.beforeBacvM)));
      tr.appendChild(el("td", "num", fmtUsdM(tm.afterBacvM)));
      tr.appendChild(el("td", tm.tier >= 3 && tm.deltaBacvM > 0 ? "num cell-alert" : "num", fmtSignedUsdM(tm.deltaBacvM)));
      tTbody.appendChild(tr);
    }
    tTbl.appendChild(tTbody);
    tWrap.appendChild(tTbl);
    tierHost.appendChild(tWrap);

    // 9. Tab 3 — Filterable Sticky CUSIP Ledger
    renderLedgerTable();
  }

  syncControlsFromInputs();
  syncTabs();
  recomputeAndRender();

  return section;
}
