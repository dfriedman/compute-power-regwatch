/**
 * Compute & Power RegWatch — Interactive Powered-Shell Liquidity Waterfall,
 * L/C Squeeze & Bridge-to-144A Project Finance UI (v2.0 — Post Stage 3.5 Red-Team Hardening).
 *
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 * Reads live filing datasets from data/dc_loans_comps.json & data/credit_deals.json.
 */

import { JURISDICTION_MODELS } from "./calculator.js?v=20261230o";
import {
  DEFAULT_SHELL_INPUTS,
  SWEEP_CSV_FIELDS,
  computeAllIssuersSqueezeTable,
  computePoweredShellModel,
  normalizeShellInputs,
} from "./powered_shell_model.js?v=20261230o";
import {
  renderHorizontalBarChart,
  renderWaterfallChart,
} from "./charts.js?v=20261230o";
import { triggerCsvDownload, triggerDownload } from "./csv.js?v=20261230o";
import { createShareButton } from "./share.js?v=20261230o";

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
  const n = Number(val) || 0;
  if (Math.abs(n) < 1e-6) return "$0";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(2)}B`;
  return `${sign}$${abs.toFixed(decimals)}M`;
}

function fmtYieldDragBps(val, status = "positive_cf") {
  if (status === "unquantified_collateral") return "Unquantified";
  if (val === null || val === undefined || status === "negative_cf") {
    return "N/A (DSCR < 1.0x)";
  }
  const n = Number(val) || 0;
  if (Math.abs(n) < 0.5) return "0 bps";
  return n > 0 ? `-${Math.round(n)} bps` : `+${Math.round(Math.abs(n))} bps`;
}

function statusBadgeClass(status) {
  if (status === "exhausted") return "status-alert";
  if (status === "unquantified_collateral" || status === "no_revolver" || status === "tight") return "status-pending";
  if (status === "no_collateral") return "status-muted";
  return "status-adopted";
}

function fmtMaxItMw(val, thresholdMw = 25, isUnquantified = false) {
  if (isUnquantified) return "N/A (Undisclosed)";
  if (val === null || val === undefined) return "No Quantified Cap";
  if (val >= 2000) return "2,000+ IT MW";
  if (val <= 0) return `0 IT MW (<${thresholdMw} MW util.)`;
  return `${Number(val).toFixed(1)} IT MW`;
}

const EXEC_PRESETS = [
  {
    id: "apld_va_150",
    kicker: "Cross-Grid Stress Test",
    question: "APLD builds 150 IT MW in Dominion VA (w/ 66.4% escrow)",
    patch: {
      ticker: "APLD",
      jurisdiction: "va_dominion",
      criticalItMw: 150,
      pue: 1.25,
      headroomBasis: "covenant_capped",
      creditProfile: "auto",
      macDowngrade: false,
      takeoutTier: "spv_wide_usd",
      escrowHoldPct: 66.38,
      escrowMonths: 12,
    },
  },
  {
    id: "wulf_precomm_va",
    kicker: "Cap + KY Power Claims",
    question: "WULF ($150M cap + $395.3M KY claims -> $0 free) tests 150 IT MW VA",
    patch: {
      ticker: "WULF",
      jurisdiction: "va_dominion",
      criticalItMw: 150,
      pue: 1.25,
      headroomBasis: "covenant_capped",
      creditProfile: "auto",
      macDowngrade: false,
      takeoutTier: "spv_wide_usd",
      escrowHoldPct: 0,
    },
  },
  {
    id: "corz_ohio_200",
    kicker: "Earmark + Ohio Demand Rate",
    question: "CORZ ($200M net L/C after $300M earmark) tests 200 util. MW Ohio",
    patch: {
      ticker: "CORZ",
      jurisdiction: "oh_aep",
      criticalItMw: 160,
      pue: 1.25,
      headroomBasis: "covenant_capped",
      creditProfile: "auto",
      ohioAffiliatedSites: 1,
      ohioExemptA3: false,
      ohioDemandRateMwh: 30,
      bridgeSpreadBps: 350,
      takeoutTier: "spv_wide_usd",
      escrowHoldPct: 0,
    },
  },
  {
    id: "glxy_helios_ercot",
    kicker: "Filed Helios II Bond Terms",
    question: "GLXY Helios II: 260 IT / 400 util. MW ERCOT (9.875% @ 99.50)",
    patch: {
      ticker: "GLXY",
      jurisdiction: "tx_ercot",
      criticalItMw: 260,
      pue: 1.538,
      capexPerItMwM: 18.0,
      projectLtcPct: 75.0,
      headroomBasis: "covenant_capped",
      creditProfile: "auto",
      ercotUpgradesM: 40,
      ercotCiacM: 10,
      takeoutTier: "custom",
      customCouponPct: 9.875,
      customIssuePrice: 99.5,
      takeoutTenorYrs: 5.0,
      escrowHoldPct: 0,
    },
  },
];

export function renderPoweredShellModelView(compsDoc, dealsDoc, opts = {}) {
  const section = el("section", "matrix-section calc-section shell-model-section");
  section.id = "powered-shell-model-section";

  const issuers = Array.isArray(compsDoc && compsDoc.issuers) ? compsDoc.issuers : [];
  if (!issuers.length) {
    section.appendChild(
      el("p", "empty-state", "Issuer revolver data (data/dc_loans_comps.json) is unavailable.")
    );
    return section;
  }

  let inputs = normalizeShellInputs(opts.initialInputs || {}, issuers);
  let lastResult = null;
  let lastSweep = [];

  const emitChange = () => {
    if (typeof opts.onParamsChange === "function") {
      opts.onParamsChange({ ...inputs });
    }
  };

  // Header & Actions
  const headRow = el("div", "calc-head-row");
  const headText = el("div");
  headText.appendChild(
    el("h2", "section-heading", "Powered-Shell Liquidity Waterfall & L/C Squeeze Model")
  );
  headText.appendChild(
    el(
      "p",
      "matrix-intro",
      `Cross-references live Q3 2026 bank revolver L/C headroom (${issuers.length} public SEC issuers) against mandated utility tariff collateral across 6 grids (sized on gross utility MW = IT MW × PUE) and USD-only 2026 Bridge-to-144A project finance pricing. Model output only; not investment advice.`
    )
  );

  const headActions = el("div", "calc-head-actions");
  const exportCsvBtn = el("button", "btn btn-outline btn-sm", "Export 9-Issuer CSV");
  exportCsvBtn.type = "button";
  exportCsvBtn.id = "shell-export-csv-btn";

  const exportJsonBtn = el("button", "btn btn-outline btn-sm", "Export Model JSON");
  exportJsonBtn.type = "button";
  exportJsonBtn.id = "shell-export-json-btn";

  const shareBtn = createShareButton({
    id: "shell-share-btn",
    label: "Share scenario",
    className: "btn btn-outline btn-sm share-trigger-btn",
    ariaLabel: "Share Powered-Shell Liquidity Model scenario",
    getShareData: () => {
      const jur = JURISDICTION_MODELS.find((j) => j.id === inputs.jurisdiction);
      return {
        url: window.location.href,
        title: `Powered-Shell L/C Squeeze: ${inputs.ticker} ${inputs.criticalItMw} IT MW (${jur ? jur.shortName : inputs.jurisdiction})`,
        text: `Modeled ${inputs.ticker} adding a ${inputs.criticalItMw} IT MW (${inputs.utilityContractMw} util. MW) campus in ${jur ? jur.shortName : inputs.jurisdiction} on Compute & Power RegWatch`,
      };
    },
  });

  const resetBtn = el("button", "btn btn-subtle btn-sm", "Reset defaults");
  resetBtn.type = "button";
  resetBtn.id = "shell-reset-btn";

  const methLink = safeExternalLink(
    "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/model_verification_harness_explainer.md",
    "Verification Methodology ↗",
    "btn btn-subtle btn-sm"
  );
  methLink.id = "shell-methodology-link";

  headActions.append(exportCsvBtn, exportJsonBtn, shareBtn, methLink, resetBtn);
  headRow.append(headText, headActions);
  section.appendChild(headRow);

  // P2.4: Return link when launched from an expanded regulatory proceeding
  if (opts.fromDocket && opts.fromDocket.id) {
    const retBar = el("div", "model-return-bar");
    retBar.id = "shell-return-docket-bar";
    const retLink = el(
      "a",
      "btn btn-outline btn-sm",
      `← Back to ${opts.fromDocket.docketNumber || opts.fromDocket.id} proceeding`
    );
    retLink.href = `#dockets/${encodeURIComponent(opts.fromDocket.id)}`;
    retBar.appendChild(retLink);
    if (opts.fromDocket.title) {
      retBar.appendChild(el("span", "calc-row-status", opts.fromDocket.title));
    }
    section.appendChild(retBar);
  }

  // P2.5: In-page section jump navigation (only for sections rendered in this model)
  const secNav = el("nav", "model-section-nav");
  secNav.id = "shell-section-nav";
  secNav.setAttribute("aria-label", "Powered-Shell model sections");
  for (const [secId, secLabel] of [
    ["shell-sec-assumptions", "Assumptions"],
    ["shell-sec-liquidity", "Liquidity"],
    ["shell-sec-financing", "Financing"],
    ["shell-sec-compare", "Compare issuers"],
    ["shell-sec-sources", "Source filings"],
    ["shell-sec-methodology", "Methodology"],
  ]) {
    const btn = el("button", "model-section-link", secLabel);
    btn.type = "button";
    btn.dataset.sectionTarget = secId;
    btn.addEventListener("click", () => {
      const target = document.getElementById(secId);
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
    secNav.appendChild(btn);
  }
  section.appendChild(secNav);

  // P2.5: Compact Sticky Scenario Summary Strip (visible once main inputs scroll out of view)
  const stickyBar = el("div", "model-sticky-summary hidden");
  stickyBar.id = "shell-sticky-summary";
  stickyBar.setAttribute("role", "region");
  stickyBar.setAttribute("aria-label", "Active scenario summary");
  const stickyItems = el("div", "model-sticky-items");
  const makeStickyMetric = (id, lbl) => {
    const box = el("div", "model-sticky-item");
    box.appendChild(el("span", "model-sticky-label", lbl));
    const val = el("strong", "model-sticky-val", "—");
    val.id = id;
    box.appendChild(val);
    return { box, val };
  };
  const smIssuer = makeStickyMetric("shell-sticky-issuer", "Issuer");
  const smGrid = makeStickyMetric("shell-sticky-grid", "Grid");
  const smIt = makeStickyMetric("shell-sticky-itmw", "IT Load");
  const smUtil = makeStickyMetric("shell-sticky-utilmw", "Utility Load");
  const smCash = makeStickyMetric("shell-sticky-cash", "Upfront Cash");
  stickyItems.append(smIssuer.box, smGrid.box, smIt.box, smUtil.box, smCash.box);
  const editAssumpBtn = el("button", "btn btn-outline btn-sm", "Edit assumptions");
  editAssumpBtn.type = "button";
  editAssumpBtn.id = "shell-sticky-edit-btn";
  editAssumpBtn.addEventListener("click", () => {
    const target = document.getElementById("shell-sec-assumptions");
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    const sel = document.getElementById("shell-issuer-select");
    if (sel && typeof sel.focus === "function") sel.focus();
  });
  stickyBar.append(stickyItems, editAssumpBtn);
  section.appendChild(stickyBar);

  // Collapsible First-Time Visitor Quickstart Guide (closed by default so power users go straight to controls)
  const guideBox = el("details", "report-details-box shell-quickstart-guide");
  guideBox.id = "shell-quickstart-guide";
  guideBox.appendChild(el("summary", "", "New here? How this model works & 60-second quickstart"));

  guideBox.appendChild(
    el(
      "p",
      "matrix-intro",
      "Post-2026 utility tariffs require large AI data centers to post $50M–$300M+ in upfront letters of credit (L/Cs) or cash before energization. This tool checks whether a public developer's actual SEC-filed bank revolver can absorb that collateral bill—or whether it hits an L/C wall and has to post cash—and shows how that friction hits debt coverage and equity returns."
    )
  );

  const stepsList = el("ol", "takeaways-list");
  const s1 = el("li");
  s1.appendChild(el("strong", "", "1. Start with a preset card below: "));
  s1.appendChild(
    document.createTextNode(
      "Click Preset #1 (APLD in Dominion VA) to see a non-IG developer hit its L/C wall at 54 IT MW, then switch Public Issuer to EQIX (Equinix) to compare an investment-grade REIT on the exact same 150 IT MW campus."
    )
  );
  const s2 = el("li");
  s2.appendChild(el("strong", "", "2. Read the 4 KPI cards & waterfall: "));
  s2.appendChild(
    document.createTextNode(
      "Utility tariffs scale on Gross Utility MW (IT MW × PUE), while CapEx and rent scale on Critical IT MW. Any collateral above Active L/C Headroom spills into Upfront Cash Required; Max IT MW Before L/C Wall shows the largest campus the revolver supports without cash."
    )
  );
  const s3 = el("li");
  s3.appendChild(el("strong", "", "3. Compare financing & peers: "));
  s3.appendChild(
    document.createTextNode(
      "Scroll to compare USD 144A project bonds vs. bank loans, click any ticker in the 9-Issuer League Table to switch issuers instantly, or open Advanced Assumptions to edit CapEx, rent, bridge loans, or escrows."
    )
  );
  stepsList.append(s1, s2, s3);
  guideBox.appendChild(stepsList);

  const keyP = el("p", "table-footnote");
  keyP.appendChild(el("strong", "", "Filed vs. illustrative & special labels: "));
  keyP.appendChild(
    document.createTextNode(
      "Revolver limits, caps, earmarks, USD bond benchmarks, and tariff formulas come from primary Q3 2026 SEC filings and utility orders; default $16M/IT MW CapEx and $195/kW-mo rent are illustrative (editable) assumptions. 'Unquantified' (WI/OR) means the regulator requires security without a published dollar formula (never $0); 'N/A (DSCR < 1.0x)' suppresses equity yield when cash flow is negative."
    )
  );
  guideBox.appendChild(keyP);

  const guideActions = el("div", "card-links");
  guideActions.append(
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/POWERED_SHELL_MODEL_GUIDE.md",
      "Read Full User Guide (Worked Example & Glossary) ↗",
      "btn btn-outline btn-sm"
    ),
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/model_verification_harness_explainer.md",
      "How This Model Is Verified ↗",
      "btn btn-subtle btn-sm"
    )
  );
  guideBox.appendChild(guideActions);
  section.appendChild(guideBox);

  // Executive Question Preset Cards (Metrics computed dynamically from live engine — zero stale numbers)
  const presetStrip = el("div", "calc-exec-presets shell-exec-presets");
  presetStrip.id = "shell-exec-presets";
  const presetBtns = [];
  for (const p of EXEC_PRESETS) {
    const preview = computePoweredShellModel(compsDoc, dealsDoc, p.patch);
    const pw = preview.waterfall;
    const pb = preview.baseline;
    const dynamicMetric =
      `${fmtUsdM(pb.incrementalLcHeadroomM)} headroom vs. ${fmtUsdM(pw.totalCollateralRequiredM)} req. · ` +
      `${fmtUsdM(pw.totalUpfrontCashRequiredM)} cash` +
      (p.patch.escrowHoldPct > 0 ? ` · ${p.patch.escrowHoldPct.toFixed(1)}% escrow` : "");

    const b = el("button", "calc-preset-card");
    b.type = "button";
    b.dataset.shellPreset = p.id;
    b.appendChild(el("span", "calc-preset-kicker", p.kicker));
    b.appendChild(el("span", "calc-preset-q", p.question));
    b.appendChild(el("span", "calc-preset-metric", dynamicMetric));
    presetBtns.push({ btn: b, preset: p });
    presetStrip.appendChild(b);
  }
  section.appendChild(presetStrip);

  // Inputs Card
  const inputsCard = el("div", "calc-inputs-card");
  inputsCard.id = "shell-sec-assumptions";
  const primaryGrid = el("div", "calc-inputs-grid");

  // 1. Issuer Select
  const issuerField = el("div", "calc-field");
  const issuerLbl = el("label", "calc-label", "Public Issuer (SEC 10-Q Baseline)");
  issuerLbl.htmlFor = "shell-issuer-select";
  const issuerSel = el("select", "calc-select");
  issuerSel.id = "shell-issuer-select";
  for (const iss of issuers) {
    const opt = document.createElement("option");
    opt.value = iss.ticker;
    opt.textContent = `${iss.ticker} — ${iss.issuer} (${iss.cohort})`;
    issuerSel.appendChild(opt);
  }
  issuerField.append(issuerLbl, issuerSel);

  // 2. Jurisdiction Select
  const jurField = el("div", "calc-field");
  const jurLbl = el("label", "calc-label", "Utility Tariff Jurisdiction");
  jurLbl.htmlFor = "shell-jur-select";
  const jurSel = el("select", "calc-select");
  jurSel.id = "shell-jur-select";
  for (const j of JURISDICTION_MODELS) {
    const opt = document.createElement("option");
    opt.value = j.id;
    opt.textContent = `${j.shortName} · ${j.docket}`;
    jurSel.appendChild(opt);
  }
  jurField.append(jurLbl, jurSel);

  // 3. Critical IT Load (MW) + live Gross Utility Load indicator
  const mwField = el("div", "calc-field");
  const mwLblRow = el("div", "calc-label-row");
  const mwLbl = el("label", "calc-label", "Critical IT Load (MW)");
  mwLbl.htmlFor = "shell-mw-range";
  const mwNum = document.createElement("input");
  mwNum.id = "shell-mw-num";
  mwNum.type = "number";
  mwNum.className = "calc-num-inline";
  mwNum.min = "10";
  mwNum.max = "1000";
  mwNum.step = "10";
  mwNum.setAttribute("aria-label", "Critical IT load in megawatts");
  mwLblRow.append(mwLbl, mwNum);
  const mwRange = document.createElement("input");
  mwRange.id = "shell-mw-range";
  mwRange.type = "range";
  mwRange.className = "calc-range";
  mwRange.min = "10";
  mwRange.max = "600";
  mwRange.step = "5";
  const utilMwSub = el("div", "table-subnote", "");
  utilMwSub.id = "shell-util-mw-sub";
  mwField.append(mwLblRow, mwRange, utilMwSub);

  // 4. Takeout Financing Path (USD-only verified benchmarks)
  const tierField = el("div", "calc-field");
  const tierLbl = el("label", "calc-label", "Permanent Takeout Path (USD-Only)");
  tierLbl.htmlFor = "shell-tier-select";
  const tierSel = el("select", "calc-select");
  tierSel.id = "shell-tier-select";
  for (const [tid, tlabel] of [
    ["spv_wide_usd", "HPC SPV 144A — Wide Tier (>6.5% USD Med. YTM)"],
    ["spv_tight_usd", "HPC SPV 144A — Tight Tier (<=6.5% USD Med. YTM)"],
    ["bank_term_loan", "Bank Construction Loan (SOFR+475 · 2.5% Floor)"],
    ["hy_reit_usd", "HY REIT Unsecured Notes (IRM 6.25% USD)"],
    ["custom", "Custom Coupon & OID (USD)"],
  ]) {
    const opt = document.createElement("option");
    opt.value = tid;
    opt.textContent = tlabel;
    tierSel.appendChild(opt);
  }
  tierField.append(tierLbl, tierSel);

  // 5. Headroom Basis, Utility Credit Profile & MAC Shock Toggle
  const credField = el("div", "calc-field");
  const credLbl = el("label", "calc-label", "Headroom Basis & Utility Credit Profile");
  credLbl.htmlFor = "shell-basis-select";
  const basisSel = el("select", "calc-select");
  basisSel.id = "shell-basis-select";
  for (const [bid, blabel] of [
    ["covenant_capped", "Pre-Commencement Cap & Earmark-Adjusted"],
    ["headline", "Headline Revolver Headroom (Post-Stabilization / Unadjusted)"],
  ]) {
    const opt = document.createElement("option");
    opt.value = bid;
    opt.textContent = blabel;
    basisSel.appendChild(opt);
  }
  const credSel = el("select", "calc-select");
  credSel.id = "shell-credit-select";
  credSel.setAttribute("aria-label", "Utility credit profile override");
  credSel.style.marginTop = "0.4rem";
  for (const [cid, clabel] of [
    ["auto", "Credit: Auto by Cohort (IG REIT = IG; Others = Non-IG)"],
    ["non_ig", "Credit: Force Non-IG / Standard Collateral"],
    ["ig", "Credit: Force IG / Qualifying Parent Guaranty"],
  ]) {
    const opt = document.createElement("option");
    opt.value = cid;
    opt.textContent = clabel;
    credSel.appendChild(opt);
  }
  const macWrap = el("label", "shell-check-row");
  const macChk = document.createElement("input");
  macChk.type = "checkbox";
  macChk.id = "shell-mac-chk";
  const macSpan = el("span", "", "Trigger MAC downgrade collateral call (+$1.05M/MVA in VA)");
  macWrap.append(macChk, macSpan);
  credField.append(credLbl, basisSel, credSel, macWrap);

  primaryGrid.append(issuerField, jurField, mwField, tierField, credField);
  inputsCard.appendChild(primaryGrid);

  // Advanced Collapsible Assumptions (All active parameters exposed transparently)
  const advDetails = document.createElement("details");
  advDetails.className = "calc-advanced";
  const advSummary = el(
    "summary",
    "calc-advanced-summary",
    "Turnkey Project Finance, PUE, Amortization & Jurisdiction Assumptions (Editable)"
  );
  advDetails.appendChild(advSummary);

  const advGrid = el("div", "calc-adv-grid");

  function makeNumField(id, labelText, min, max, step) {
    const wrap = el("div", "calc-field");
    const lbl = el("label", "calc-label", labelText);
    lbl.htmlFor = id;
    const inp = document.createElement("input");
    inp.id = id;
    inp.type = "number";
    inp.className = "calc-num-input";
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    wrap.append(lbl, inp);
    return { wrap, inp };
  }

  const fPue = makeNumField("shell-pue", "Site PUE (Utility MW / IT MW)", 1.05, 1.65, 0.05);
  const fPf = makeNumField("shell-pf", "Power Factor (MW / MVA)", 0.85, 1.0, 0.01);
  const fCapex = makeNumField("shell-capex-mw", "All-In Dev CapEx ($M/IT MW · incl. IDC/DSRA)", 3, 30, 0.5);
  const fLtc = makeNumField("shell-ltc", "Project Loan-to-Cost (%)", 0, 90, 5);
  const fRent = makeNumField("shell-rent", "Illustrative NNN Rent ($/IT kW-mo · ~1.16x DSCR)", 50, 350, 5);
  const fMargin = makeNumField("shell-margin", "NNN Landlord NOI Margin (%)", 40, 98, 1);
  const fAmort = makeNumField("shell-amort", "SPV Mandatory Amort. (%/yr)", 0, 15, 0.5);
  const fTenor = makeNumField("shell-tenor", "SPV 144A Bond Tenor (Yrs)", 1, 30, 1);
  const fSofr = makeNumField("shell-sofr", "Benchmark SOFR (%)", 0.5, 12, 0.25);
  const fBridgePct = makeNumField("shell-bridge-pct", "Bridge Size (% of Project Debt)", 0, 100, 5);
  const fBridgeMos = makeNumField("shell-bridge-mos", "Bridge Duration (Mos)", 0, 24, 1);
  const fBridgeBps = makeNumField("shell-bridge-bps", "364-Day Bridge Spread (bps)", 50, 900, 25);
  const fBridgeFee = makeNumField("shell-bridge-fee", "Bridge Upfront Fee (% of Drawn)", 0, 5, 0.1);
  const fEscrowPct = makeNumField("shell-escrow-pct", "144A Face Principal in Escrow (%)", 0, 100, 5);
  const fEscrowMos = makeNumField("shell-escrow-mos", "Post-Close Escrow Duration (Mos)", 0, 36, 1);
  const fEscrowYield = makeNumField("shell-escrow-yield", "Escrow Cash Yield (%)", 0, 10, 0.25);
  const fCashCollat = makeNumField("shell-cash-ratio", "Cash Deposit Ratio (100% Direct · 103% Bank L/C)", 100, 115, 0.5);
  const fFrontBps = makeNumField("shell-front-bps", "L/C Fronting Proxy (bps/yr)", 0, 100, 2.5);
  const fCashOpp = makeNumField("shell-cash-opp", "Cash Opportunity Cost (%)", 0, 20, 0.5);
  const fDepYield = makeNumField("shell-dep-yield", "Refundable Deposit Yield (%)", 0, 10, 0.25);
  const fPowerRate = makeNumField("shell-power-rate", "Tariff Rate Proxy ($/MWh)", 15, 250, 5);
  const fOhioDemand = makeNumField("shell-ohio-demand", "AEP Ohio Demand/T&D Rate ($/MWh)", 15, 120, 2);
  const fErcotUpg = makeNumField("shell-ercot-upg", "ERCOT Allocated Upgrades ($M)", 0, 500, 5);
  const fErcotCiac = makeNumField("shell-ercot-ciac", "ERCOT Non-Ref. Cash CIAC ($M)", 0, 250, 2);
  const fUkDccf = makeNumField("shell-uk-dccf", "Ofgem Proposed DCCF (% of £9.5M/MW)", 2.5, 7.5, 0.5);
  const fGbpUsd = makeNumField("shell-gbp-usd", "GBP / USD FX Rate", 0.8, 2.0, 0.01);
  const fCustomCpn = makeNumField("shell-custom-cpn", "Custom Takeout Coupon (%)", 1, 20, 0.125);
  const fCustomOid = makeNumField("shell-custom-oid", "Custom Issue Price (% Par)", 75, 105, 0.25);

  // Conditional Ohio Controls (2-site stacking & A-/A3 exempt)
  const ohioSitesWrap = el("div", "calc-field");
  const ohioSitesLbl = el("label", "calc-label", "Ohio Affiliated Sites (Sheet 223-4)");
  ohioSitesLbl.htmlFor = "shell-ohio-sites";
  const ohioSitesSel = el("select", "calc-select");
  ohioSitesSel.id = "shell-ohio-sites";
  for (const [val, txt] of [
    ["1", "1 Single Site"],
    ["2", "2 Affiliated Sites (Stacked)"],
  ]) {
    const o = document.createElement("option");
    o.value = val;
    o.textContent = txt;
    ohioSitesSel.appendChild(o);
  }
  const ohioExLbl = el("label", "shell-check-row");
  const ohioExChk = document.createElement("input");
  ohioExChk.type = "checkbox";
  ohioExChk.id = "shell-ohio-exempt";
  ohioExLbl.append(ohioExChk, el("span", "", "A-/A3 + >10x cash exempt (IG only)"));
  ohioSitesWrap.append(ohioSitesLbl, ohioSitesSel, ohioExLbl);

  advGrid.append(
    fPue.wrap,
    fPf.wrap,
    fCapex.wrap,
    fLtc.wrap,
    fRent.wrap,
    fMargin.wrap,
    fAmort.wrap,
    fTenor.wrap,
    fSofr.wrap,
    fBridgePct.wrap,
    fBridgeMos.wrap,
    fBridgeBps.wrap,
    fBridgeFee.wrap,
    fEscrowPct.wrap,
    fEscrowMos.wrap,
    fEscrowYield.wrap,
    fCashCollat.wrap,
    fFrontBps.wrap,
    fCashOpp.wrap,
    fDepYield.wrap,
    fPowerRate.wrap,
    fOhioDemand.wrap,
    fErcotUpg.wrap,
    fErcotCiac.wrap,
    ohioSitesWrap,
    fUkDccf.wrap,
    fGbpUsd.wrap,
    fCustomCpn.wrap,
    fCustomOid.wrap
  );
  advDetails.appendChild(advGrid);
  inputsCard.appendChild(advDetails);
  section.appendChild(inputsCard);

  // Dynamic Output Mount
  const outputMount = el("div", "shell-output-mount");
  outputMount.id = "shell-output-mount";
  section.appendChild(outputMount);

  function syncControlsFromInputs() {
    issuerSel.value = inputs.ticker;
    jurSel.value = inputs.jurisdiction;
    mwNum.value = String(inputs.criticalItMw);
    mwRange.value = String(Math.min(600, Math.max(10, inputs.criticalItMw)));
    utilMwSub.textContent = `Gross utility load: ${inputs.utilityContractMw.toFixed(1)} MW (at ${inputs.pue.toFixed(2)} PUE)`;
    tierSel.value = inputs.takeoutTier;
    basisSel.value = inputs.headroomBasis;
    credSel.value = inputs.creditProfile;
    macChk.checked = Boolean(inputs.macDowngrade);

    fPue.inp.value = String(inputs.pue);
    fPf.inp.value = String(inputs.powerFactor);
    fCapex.inp.value = String(inputs.capexPerItMwM);
    fLtc.inp.value = String(inputs.projectLtcPct);
    fRent.inp.value = String(inputs.leaseRentKwMo);
    fMargin.inp.value = String(inputs.ebitdaMarginPct);
    fAmort.inp.value = String(inputs.spvAnnualAmortPct);
    fTenor.inp.value = String(inputs.takeoutTenorYrs);
    fSofr.inp.value = String(inputs.sofrPct);
    fBridgePct.inp.value = String(inputs.bridgePctOfDebt);
    fBridgeMos.inp.value = String(inputs.bridgeMonths);
    fBridgeBps.inp.value = String(inputs.bridgeSpreadBps);
    fBridgeFee.inp.value = String(inputs.bridgeUpfrontFeePct);
    fEscrowPct.inp.value = String(inputs.escrowHoldPct);
    fEscrowMos.inp.value = String(inputs.escrowMonths);
    fEscrowYield.inp.value = String(inputs.escrowYieldPct);
    fCashCollat.inp.value = String(inputs.cashCollatRatioPct);
    fFrontBps.inp.value = String(inputs.lcFrontingBps);
    fCashOpp.inp.value = String(inputs.cashOpportunityRatePct);
    fDepYield.inp.value = String(inputs.depositYieldPct);
    fPowerRate.inp.value = String(inputs.powerRateMwh);
    fOhioDemand.inp.value = String(inputs.ohioDemandRateMwh);
    fErcotUpg.inp.value = String(inputs.ercotUpgradesM);
    fErcotCiac.inp.value = String(inputs.ercotCiacM);
    fUkDccf.inp.value = String(inputs.ukDccfRatePct);
    fGbpUsd.inp.value = String(inputs.gbpUsdRate);
    fCustomCpn.inp.value = String(inputs.customCouponPct);
    fCustomOid.inp.value = String(inputs.customIssuePrice);
    ohioSitesSel.value = String(inputs.ohioAffiliatedSites);
    ohioExChk.checked = Boolean(inputs.ohioExemptA3);

    const isCustom = inputs.takeoutTier === "custom";
    fCustomCpn.wrap.classList.toggle("hidden", !isCustom);
    fCustomOid.wrap.classList.toggle("hidden", !isCustom);
    const isErcot = inputs.jurisdiction === "tx_ercot";
    fErcotUpg.wrap.classList.toggle("hidden", !isErcot);
    fErcotCiac.wrap.classList.toggle("hidden", !isErcot);
    const isOhio = inputs.jurisdiction === "oh_aep";
    ohioSitesWrap.classList.toggle("hidden", !isOhio);
    fOhioDemand.wrap.classList.toggle("hidden", !isOhio);
    fPowerRate.wrap.classList.toggle("hidden", isOhio);
    const isUk = inputs.jurisdiction === "uk_ofgem";
    fUkDccf.wrap.classList.toggle("hidden", !isUk);
    fGbpUsd.wrap.classList.toggle("hidden", !isUk);
  }

  function renderOutputs() {
    lastResult = computePoweredShellModel(compsDoc, dealsDoc, inputs);
    // Sync auto-cleared macDowngrade before running 9-issuer sweep so EQIX/DLR never inherit stale flag
    if (inputs.macDowngrade !== lastResult.inputs.macDowngrade) {
      inputs = { ...inputs, macDowngrade: Boolean(lastResult.inputs.macDowngrade) };
      macChk.checked = inputs.macDowngrade;
      emitChange();
    }
    lastSweep = computeAllIssuersSqueezeTable(compsDoc, dealsDoc, inputs);

    const b = lastResult.baseline;
    const w = lastResult.waterfall;
    const t = lastResult.tariff;
    const pf = lastResult.proForma;

    // Gate MAC downgrade checkbox cleanly when active issuer is Non-IG or jurisdiction has no MAC cliff
    macChk.disabled = !w.macApplicable;
    macSpan.textContent = w.macApplicable
      ? "Trigger MAC downgrade collateral call (+$1.05M/MVA in VA)"
      : "MAC downgrade trigger applies only to IG / Exempt credit profiles";

    outputMount.replaceChildren();

    const unquant = Boolean(t.collateralUnquantified);

    // P2.5: Keep sticky scenario summary strip synchronized with exact engine output
    smIssuer.val.textContent = b.ticker;
    smGrid.val.textContent = t.shortName;
    smIt.val.textContent = `${inputs.criticalItMw} IT MW`;
    smUtil.val.textContent = `${inputs.utilityContractMw.toFixed(1)} util. MW`;
    smCash.val.textContent = unquant ? "Unquantified" : fmtUsdM(w.totalUpfrontCashRequiredM);

    // 1. Status Banner
    const banner = el("div", `calc-status-banner shell-status-${w.squeezeStatus}`);
    banner.id = "shell-sec-liquidity";
    const bLeft = el("div", "shell-banner-main");
    bLeft.appendChild(el("span", `badge ${statusBadgeClass(w.squeezeStatus)}`, w.squeezeLabel));
    bLeft.appendChild(
      el(
        "span",
        "shell-banner-text",
        unquant
          ? `${b.ticker} (${b.cohort}) · ${inputs.criticalItMw} IT MW (${inputs.utilityContractMw.toFixed(1)} util. MW) in ${t.shortName}: security required, but formula is not quantified in this model (available headroom: ${fmtUsdM(b.incrementalLcHeadroomM)}).`
          : `${b.ticker} (${b.cohort}) · ${inputs.criticalItMw} IT MW (${inputs.utilityContractMw.toFixed(1)} util. MW @ ${inputs.pue} PUE) in ${t.shortName} (${w.effectiveCreditProfile.toUpperCase()}): ` +
              `${fmtUsdM(w.totalCollateralRequiredM)} tariff collateral vs. ${fmtUsdM(b.incrementalLcHeadroomM)} ${b.headroomBasis === "covenant_capped" ? "pre-commencement cap & earmark-adjusted" : "headline"} L/C headroom.`
      )
    );
    banner.appendChild(bLeft);
    const bLinks = el("div", "shell-banner-links");
    if (b.sourceUrl) bLinks.appendChild(safeExternalLink(b.sourceUrl, `${b.ticker} 10-Q ↗`, "source-link"));
    // Stage 4 [M11]: Resolve exact verified revolver 8-K URL & accurate document label per issuer
    const dealsList = Array.isArray(dealsDoc && dealsDoc.deals) ? dealsDoc.deals : [];
    const revDeal = dealsList.find((d) => String(d.ticker || "").toUpperCase() === b.ticker && d.instrument_type === "revolver");
    if (revDeal && revDeal.sourceUrl && revDeal.sourceUrl !== b.sourceUrl) {
      bLinks.appendChild(safeExternalLink(revDeal.sourceUrl, "Revolver 8-K ↗", "source-link"));
    }
    if (b.revolverSourceUrl && b.revolverSourceUrl !== b.sourceUrl && (!revDeal || b.revolverSourceUrl !== revDeal.sourceUrl)) {
      const docLabel =
        b.ticker === "CORZ"
          ? "Bridge 8-K ↗"
          : b.ticker === "IRM"
            ? "EUR Term Loan 8-K ↗"
            : b.ticker === "GLXY"
              ? "Helios II Notes 8-K ↗"
              : "Credit 8-K ↗";
      bLinks.appendChild(safeExternalLink(b.revolverSourceUrl, docLabel, "source-link"));
    }
    if (t.sourceUrl) bLinks.appendChild(safeExternalLink(t.sourceUrl, `${t.docket} Tariff ↗`, "source-link"));
    banner.appendChild(bLinks);
    outputMount.appendChild(banner);

    // Explicit warning notice for unquantified-security jurisdictions (WI & OR)
    if (unquant && t.collateralStatusNote) {
      const uqNote = el("div", "calc-credit-callout");
      uqNote.style.marginBottom = "0.75rem";
      uqNote.append(
        el("strong", "", `${t.shortName} — Unquantified Financial Security Notice: `),
        document.createTextNode(t.collateralStatusNote)
      );
      outputMount.appendChild(uqNote);
    }

    // 2. KPI Strip (4 Cards)
    const kpiGrid = el("div", "calc-kpi-grid");

    const k1 = el("div", `calc-kpi-card${!unquant && w.lcOverflowM > 0 ? " calc-kpi-accent" : ""}`);
    k1.appendChild(el("div", "calc-kpi-label", "L/C Overflow (Unfunded Gap)"));
    k1.appendChild(el("div", "calc-kpi-val", unquant ? "Unquantified" : fmtUsdM(w.lcOverflowM)));
    k1.appendChild(
      el(
        "div",
        "calc-kpi-sub",
        unquant
          ? `Security required under ${t.docket}; active L/C headroom: ${fmtUsdM(b.incrementalLcHeadroomM)}`
          : `Absorbed on revolver: ${fmtUsdM(w.revolverLcAbsorbedM)} · Rem. headroom: ${fmtUsdM(w.postCampusLcHeadroomM)}`
      )
    );

    const k2 = el("div", "calc-kpi-card");
    k2.appendChild(el("div", "calc-kpi-label", "Total Upfront Cash Required"));
    k2.appendChild(el("div", "calc-kpi-val", unquant ? "Unquantified" : fmtUsdM(w.totalUpfrontCashRequiredM)));
    k2.appendChild(
      el(
        "div",
        "calc-kpi-sub",
        unquant
          ? "Cannot be evaluated without filed site security formula"
          : `Non-ref. CIAC ${fmtUsdM(w.mandatoryCashCollateralM)} + ${inputs.cashCollatRatioPct}% ref. deposit (${fmtUsdM(w.overflowCashDepositM)})`
      )
    );

    const k3 = el("div", "calc-kpi-card");
    k3.appendChild(el("div", "calc-kpi-label", "Max Covered Campus Before Squeeze"));
    k3.appendChild(el("div", "calc-kpi-val", fmtMaxItMw(w.maxItMwBeforeSqueeze, t.thresholdMw, unquant)));
    k3.appendChild(
      el(
        "div",
        "calc-kpi-sub",
        unquant
          ? "Not computed — do not assume unlimited L/C capacity"
          : `Binding post-campus util: ${w.bindingUtilPct.toFixed(1)}% (L/C ${w.postCampusLcUtilPct.toFixed(1)}% · Rev ${w.postCampusRevolverUtilPct.toFixed(1)}%)`
      )
    );

    const k4 = el("div", "calc-kpi-card");
    k4.appendChild(el("div", "calc-kpi-label", "All-In Debt Cost & Yr-1 Cash DSCR"));
    const k4DebtStr =
      pf.allInDebtCostPct !== null
        ? `${pf.allInDebtCostPct.toFixed(2)}%`
        : `${pf.allInDebtCostExLcPct.toFixed(2)}% ex-L/C`;
    k4.appendChild(
      el(
        "div",
        "calc-kpi-val",
        `${k4DebtStr} · ${pf.cashDscrX !== null ? pf.cashDscrX.toFixed(2) + "x" : "—"}`
      )
    );
    const k4SubStr =
      pf.equityYieldStatus === "negative_cf"
        ? `YTM ${pf.takeoutYtmPct.toFixed(2)}% · Deficit ${fmtUsdM(pf.leveredCfPostCollatM ?? pf.leveredCfPreCollatM)}/yr (DSCR < 1.0x)`
        : pf.equityYieldStatus === "unquantified_collateral"
          ? `YTM ${pf.takeoutYtmPct.toFixed(2)}% · Pre-collat. yield ${pf.leveredYieldPreCollatPct.toFixed(1)}% · Post-collat.: Unquantified`
          : `YTM ${pf.takeoutYtmPct.toFixed(2)}% · Yr-1 Eq. yield ${pf.leveredYieldPreCollatPct.toFixed(1)}% → ${pf.leveredYieldPostCollatPct.toFixed(1)}% (${fmtYieldDragBps(pf.equityYieldDragBps, pf.equityYieldStatus)})`;
    k4.appendChild(el("div", "calc-kpi-sub", k4SubStr));

    kpiGrid.append(k1, k2, k3, k4);
    outputMount.appendChild(kpiGrid);

    // 3. Visual Charts Grid
    const chartsGrid = el("div", "shell-charts-grid");

    // Chart A: Liquidity Waterfall (or explicit notice when tariff security is unquantified [N1])
    const wfCard = el("div", "calc-breakdown-card");
    const wfHead = el("div", "calc-breakdown-head");
    wfHead.appendChild(
      el("h3", "calc-subhead", `${b.ticker} L/C Liquidity Waterfall (${inputs.criticalItMw} IT / ${inputs.utilityContractMw.toFixed(0)} Util. MW)`)
    );
    wfHead.appendChild(
      el(
        "span",
        "calc-lc-bench-sub",
        unquant
          ? "Security formula unquantified — waterfall suppressed"
          : "Negative net bar = cash collateral / SPV funding required"
      )
    );
    wfCard.appendChild(wfHead);

    if (unquant) {
      const uqBox = el("div", "calc-credit-callout");
      uqBox.append(
        el("strong", "", `Waterfall Not Plotted (${t.shortName}): `),
        document.createTextNode(
          `Financial security is required under ${t.docket}, but no uniform $/MW collateral formula is quantified in this model. ` +
            `${b.ticker}'s active L/C headroom before this campus is ${fmtUsdM(b.incrementalLcHeadroomM)} (${b.headroomBasis === "covenant_capped" ? "pre-commencement cap & earmark-adjusted" : "headline"}).`
        )
      );
      wfCard.appendChild(uqBox);
    } else {
      const wfSteps = [
        {
          label: "L/C Headroom",
          subLabel: b.headroomBasis === "covenant_capped" ? "Cap & earmark" : "Headline Q3",
          start: 0,
          end: b.incrementalLcHeadroomM * 1e6,
          delta: b.incrementalLcHeadroomM * 1e6,
          kind: "delta",
        },
        {
          label: "Tariff L/C Need",
          subLabel: `${inputs.utilityContractMw.toFixed(0)} MW util.`,
          start: b.incrementalLcHeadroomM * 1e6,
          end: (b.incrementalLcHeadroomM - w.lcEligibleCollateralM) * 1e6,
          delta: -w.lcEligibleCollateralM * 1e6,
          kind: "delta",
        },
        {
          label: w.lcOverflowM > 0 ? "L/C Deficit" : "Rem. Headroom",
          subLabel: w.lcOverflowM > 0 ? "Overflow gap" : "Buffer left",
          start: 0,
          end: (b.incrementalLcHeadroomM - w.lcEligibleCollateralM) * 1e6,
          delta: (b.incrementalLcHeadroomM - w.lcEligibleCollateralM) * 1e6,
          kind: "total",
        },
      ];
      wfCard.appendChild(
        renderWaterfallChart(wfSteps, {
          title: `${b.ticker} Revolver L/C Headroom vs. ${t.shortName} Collateral Waterfall`,
          desc: `Starts at ${fmtUsdM(b.incrementalLcHeadroomM)} headroom, deducts ${fmtUsdM(w.lcEligibleCollateralM)} L/C-eligible collateral.`,
          width: 520,
          height: 235,
        })
      );
    }
    chartsGrid.appendChild(wfCard);

    // Chart B: Dynamic 9-Issuer Chart ([N1] muted tone when unquantified; [n2] key/activeKey selection highlight)
    const anyOverflow = !unquant && lastSweep.some((r) => (Number(r.lcOverflowM) || 0) > 0);
    const barCard = el("div", "calc-breakdown-card");
    const barHead = el("div", "calc-breakdown-head");
    barHead.appendChild(
      el(
        "h3",
        "calc-subhead",
        unquant
          ? `All 9 Issuers — Active L/C Headroom (${t.shortName} Security Unquantified)`
          : anyOverflow
            ? `All 9 Issuers — L/C Overflow at ${inputs.utilityContractMw.toFixed(0)} Util. MW (${t.shortName})`
            : `All 9 Issuers — Incremental L/C Headroom (${b.headroomBasis === "covenant_capped" ? "Cap & Earmark-Adjusted" : "Headline"})`
      )
    );
    barHead.appendChild(
      el("span", "calc-lc-bench-sub", "Click any issuer bar to load its balance sheet")
    );
    barCard.appendChild(barHead);

    const barItems = lastSweep.map((r) => ({
      key: r.ticker,
      id: r.ticker,
      label: `${r.ticker} (${r.cohort === "HPC Developer" ? "HPC" : r.cohort})`,
      value: anyOverflow ? Number(r.lcOverflowM) || 0 : r.incrementalLcHeadroomM,
      valueLabel: unquant
        ? `${fmtUsdM(r.incrementalLcHeadroomM)} avail.`
        : anyOverflow
          ? (Number(r.lcOverflowM) || 0) > 0
            ? `${fmtUsdM(r.lcOverflowM)} gap`
            : `OK (${fmtUsdM(r.postCampusLcHeadroomM)} left)`
          : `${fmtUsdM(r.incrementalLcHeadroomM)} cap`,
      tone: unquant
        ? "muted"
        : r.squeezeStatus === "exhausted"
          ? "alert"
          : r.squeezeStatus === "no_revolver" || r.squeezeStatus === "tight"
            ? "accent"
            : "good",
    }));
    barCard.appendChild(
      renderHorizontalBarChart(barItems, {
        title: unquant
          ? `Active L/C Headroom across 9 public data-center issuers (tariff security unquantified)`
          : anyOverflow
            ? `L/C Overflow across 9 public data-center issuers at ${inputs.utilityContractMw.toFixed(0)} utility MW`
            : `Incremental L/C Headroom across 9 public data-center issuers`,
        width: 540,
        leftPad: 138,
        rightPad: 118,
        rowHeight: 30,
        activeKey: inputs.ticker,
        onSelect: (item) => {
          inputs = normalizeShellInputs({ ...inputs, ticker: item.key || item.id }, issuers);
          syncControlsFromInputs();
          emitChange();
          renderOutputs();
        },
      })
    );
    chartsGrid.appendChild(barCard);
    outputMount.appendChild(chartsGrid);

    // 4. Filing-Grounded Revolver & Structural Scope Callout
    const callout = el("div", "calc-credit-callout");
    callout.id = "shell-sec-sources";
    const cTitle = el("strong", "", `${b.ticker} Revolver & Earmark Baseline (Period End ${b.periodEnd}): `);
    const cBody = document.createTextNode(
      `${fmtUsdM(b.revolverCommitM)} commit (${b.revolverSecurity || "N/A"}) · ` +
        `${b.lcSublimitUndisclosed ? "L/C sublimit undisclosed (upper bound = available commit)" : `${fmtUsdM(b.effectiveLcCapM)} L/C cap`} · ` +
        `Headline headroom: ${fmtUsdM(b.headlineLcHeadroomM)}` +
        (b.preCommencementCapM !== null
          ? ` · Pre-comm. cap: $${b.preCommencementCapM}M`
          : "") +
        (b.committedUtilityCollatM !== null
          ? ` · Committed KY Power claims: up to $${b.committedUtilityCollatM}M (parent guaranty may satisfy LOA portion) -> adjusted free headroom: ${fmtUsdM(b.covenantCappedLcHeadroomM)}`
          : "") +
        (b.earmarkedUtilityLcM !== null
          ? ` · Net after ~$${b.earmarkedUtilityLcM}M earmarked utility escrows: ${fmtUsdM(b.covenantCappedLcHeadroomM)}`
          : "") +
        (b.minLiquidityTestM !== null
          ? ` · Q1 2027 min liquidity test: $${b.minLiquidityTestM}M (not deducted from L/C headroom)`
          : "") +
        ` · Q3 drawn: ${fmtUsdM(b.q3CashDrawnM)} cash + ${fmtUsdM(b.revolverCountedLcsM)} rev.-counted L/Cs` +
        (b.q3LcsM !== b.revolverCountedLcsM ? ` (${fmtUsdM(b.q3LcsM)} total L/Cs disclosed)` : "") +
        (b.separateCashCollatLcsM > 0 ? ` + ${fmtUsdM(b.separateCashCollatLcsM)} separate cash-collat L/Cs` : "") +
        ` · Fee proxy: ${b.allInLcFeeBps.toFixed(1)} bps (${b.spreadSourceNote} + ${inputs.lcFrontingBps} bps fronting). ` +
        (b.covenantCapNote ? `${b.covenantCapNote} ` : "") +
        "Scope note: isolates parent bank-revolver L/C headroom (not a liquidity-covenant simulator); excludes unrestricted balance-sheet cash, equity lines, uncommitted accordions, and SPV-level financing or tenant parental guaranties."
    );
    callout.append(cTitle, cBody);
    outputMount.appendChild(callout);

    // Conditional Virginia Surety Bond Note ([M4])
    if (inputs.jurisdiction === "va_dominion") {
      const vaNotice = el("div", "calc-credit-callout");
      vaNotice.style.marginTop = "0.5rem";
      vaNotice.append(
        el("strong", "", "Virginia Dominion Sec. XXVII.D Surety Bond Option: "),
        document.createTextNode(
          "Dominion Sec. XXVII.D accepts surety bonds alongside bank L/Cs and cash deposits. Cash overflow above reflects a cash-deposit stress bound when revolver L/C headroom is exhausted and surety bond capacity is unavailable or unpriced."
        )
      );
      outputMount.appendChild(vaNotice);
    }

    // Conditional AEP Ohio Demand-Only vs. Bundled Proxy Notice
    if (inputs.jurisdiction === "oh_aep") {
      const ohNotice = el("div", "calc-credit-callout");
      ohNotice.style.marginTop = "0.5rem";
      const oh65 = computePoweredShellModel(compsDoc, dealsDoc, { ...inputs, ohioDemandRateMwh: 65 });
      ohNotice.append(
        el("strong", "", "AEP Ohio Schedule DCT Demand-Charge Basis: "),
        document.createTextNode(
          `Schedule DCT's 50% collateral applies to filed transmission & distribution demand charges (default $${inputs.ohioDemandRateMwh}/MWh proxy -> ${fmtUsdM(w.totalCollateralRequiredM)}), ` +
            `not bundled retail energy (a $65/MWh bundled upper bound would produce ${fmtUsdM(oh65.waterfall.totalCollateralRequiredM)}). Adjust AEP Ohio Demand/T&D Rate in Advanced Assumptions.`
        )
      );
      outputMount.appendChild(ohNotice);
    }

    // 5. Bridge-to-144A Turnkey Project Pro Forma Comparison Table
    const pfCard = el("div", "calc-breakdown-card");
    pfCard.id = "shell-sec-financing";
    const pfHead = el("div", "calc-breakdown-head");
    pfHead.appendChild(
      el(
        "h3",
        "calc-subhead",
        `Bridge-to-144A Turnkey Project Pro Forma (${inputs.criticalItMw} IT MW · ${fmtUsdM(pf.totalCapexM)} CapEx · ${inputs.projectLtcPct}% LTC = $${pf.debtPerItMwM.toFixed(2)}M/IT MW Debt)`
      )
    );
    pfHead.appendChild(
      el(
        "span",
        "calc-lc-bench-sub",
        `Filing Median SPV Debt/IT MW: $${lastResult.benchmarks.medianDebtPerItMwM.toFixed(2)}M · Stabilized Yr-1 NOI: ${fmtUsdM(pf.annualNoiM)} (${inputs.leaseRentKwMo} $/IT kW-mo @ ${inputs.ebitdaMarginPct}% margin)`
      )
    );
    pfCard.appendChild(pfHead);

    const pfWrap = el("div", "table-wrap");
    pfWrap.tabIndex = 0;
    const pfTable = el("table", "data-table");
    const pfThead = document.createElement("thead");
    const pfHr = document.createElement("tr");
    for (const h of [
      "Financing Path (USD-Only)",
      "Coupon / Px",
      "Bond YTM",
      "Bridge + Escrow",
      "All-In Debt Cost*",
      "NOI / Int.",
      "Cash DSCR",
      "Yr-1 Eq. Yield (Post)†",
      "Collat. Drag",
    ]) {
      pfHr.appendChild(el("th", "", h));
    }
    pfThead.appendChild(pfHr);
    pfTable.appendChild(pfThead);

    const pfTbody = document.createElement("tbody");
    const pfRows =
      inputs.takeoutTier === "custom"
        ? [...lastResult.tierComparison, pf]
        : lastResult.tierComparison;
    for (const r of pfRows) {
      const tr = document.createElement("tr");
      if (r.tierId === inputs.takeoutTier) tr.className = "calc-comp-row-active";
      const tdName = document.createElement("td");
      tdName.appendChild(el("strong", "", r.label));
      if (r.isCrossCohortBenchmark) {
        tdName.appendChild(
          el("div", "table-subnote", "Cross-cohort REIT reference (excludes active developer's L/C overflow wall)")
        );
      }
      tdName.appendChild(el("div", "table-subnote", r.benchmarkNote));
      tr.appendChild(tdName);
      tr.appendChild(el("td", "num", `${r.couponPct.toFixed(3)}% @ ${r.issuePrice.toFixed(2)}`));
      tr.appendChild(el("td", "num", `${r.takeoutYtmPct.toFixed(2)}%`));
      tr.appendChild(el("td", "num", fmtUsdM(r.totalBridgeDragM + r.escrowNegCarryM)));
      tr.appendChild(el("td", "num", r.allInDebtCostPct !== null ? `${r.allInDebtCostPct.toFixed(2)}%` : `${r.allInDebtCostExLcPct.toFixed(2)}% (ex-L/C)`));
      tr.appendChild(el("td", "num", r.interestCoverageX !== null ? `${r.interestCoverageX.toFixed(2)}x` : "—"));
      tr.appendChild(el("td", "num", r.cashDscrX !== null ? `${r.cashDscrX.toFixed(2)}x` : "—"));
      const eqLabel =
        r.equityYieldStatus === "unquantified_collateral"
          ? "Unquantified"
          : r.equityYieldStatus === "negative_cf"
            ? `N/A (${fmtUsdM(r.leveredCfPostCollatM ?? r.leveredCfPreCollatM)}/yr)`
            : `${r.leveredYieldPostCollatPct.toFixed(2)}%`;
      tr.appendChild(el("td", "num", eqLabel));
      tr.appendChild(
        el(
          "td",
          "num",
          r.isCrossCohortBenchmark
            ? "N/A (Ref.)"
            : unquant
              ? "Unquantified"
              : fmtYieldDragBps(r.equityYieldDragBps, r.equityYieldStatus)
        )
      );
      pfTbody.appendChild(tr);
    }
    pfTable.appendChild(pfTbody);
    pfWrap.appendChild(pfTable);
    pfCard.appendChild(pfWrap);
    pfCard.appendChild(
      el(
        "p",
        "table-footnote",
        `*All-In Debt Cost is a straight-line amortization approximation adding upfront bridge/escrow carry + bank L/C fees onto semi-annual YTM (not a dated-cash-flow XIRR solver; excludes imputed equity opportunity cost). ` +
          `†Stabilized Yr-1 Cash-on-Cost Equity Yield treats CapEx as all-in (must include construction-period capitalized interest & initial DSRA if modeling Day-1 bond draws) and deducts interest, mandatory SPV amortization (${inputs.spvAnnualAmortPct}%/yr on 144A SPVs), and bank L/C fees. ` +
          `Rent basis note: default $195/IT kW-mo (90% NNN margin) is an illustrative input calibrated for ~1.16x Cash DSCR at $16M/IT MW CapEx; filed legacy WULF leases (Q3 10-Q Note 8: ~$116–$125/kW-mo) imply ~0.7x DSCR at $16M/IT MW or require ~$10.8M/IT MW CapEx for 1.10x coverage.`
      )
    );
    outputMount.appendChild(pfCard);

    // 6. All-9-Issuer L/C Squeeze League Table
    const leagueCard = el("div", "calc-breakdown-card");
    leagueCard.id = "shell-sec-compare";
    const leagueHead = el("div", "calc-breakdown-head");
    leagueHead.appendChild(
      el(
        "h3",
        "calc-subhead",
        `All-9-Issuer L/C Squeeze League Table (${inputs.criticalItMw} IT / ${inputs.utilityContractMw.toFixed(0)} Util. MW · ${t.shortName})`
      )
    );
    leagueHead.appendChild(
      el(
        "span",
        "calc-lc-bench-sub",
        `Active basis: ${inputs.headroomBasis === "covenant_capped" ? "Pre-Commencement Cap & Earmark-Adjusted" : "Headline (Post-Stabilization)"} · Auto credit by cohort`
      )
    );
    leagueCard.appendChild(leagueHead);

    const lWrap = el("div", "table-wrap");
    lWrap.tabIndex = 0;
    const lTable = el("table", "data-table");
    const lThead = document.createElement("thead");
    const lHr = document.createElement("tr");
    for (const h of [
      "Issuer",
      "Cohort",
      "Active L/C Headroom",
      "Tariff Collateral",
      "L/C Overflow",
      "Upfront Cash Req.",
      "Max IT MW",
      "Bank L/C + Net Dep. Carry",
      "Status",
    ]) {
      lHr.appendChild(el("th", "", h));
    }
    lThead.appendChild(lHr);
    lTable.appendChild(lThead);

    const lTbody = document.createElement("tbody");
    for (const r of lastSweep) {
      const tr = document.createElement("tr");
      if (r.ticker === inputs.ticker) tr.className = "calc-comp-row-active";
      const tdIss = document.createElement("td");
      const pickBtn = el("button", "calc-row-select-btn", r.ticker);
      pickBtn.type = "button";
      pickBtn.title = `Select ${r.ticker} (${r.issuer})`;
      pickBtn.addEventListener("click", () => {
        inputs = normalizeShellInputs({ ...inputs, ticker: r.ticker }, issuers);
        syncControlsFromInputs();
        emitChange();
        renderOutputs();
      });
      tdIss.appendChild(pickBtn);
      if (r.ticker === "WULF") {
        tdIss.appendChild(el("div", "table-subnote", `Cap $150M + $395.3M KY claims`));
      } else if (r.preCommencementCapM !== null) {
        tdIss.appendChild(el("div", "table-subnote", `Pre-comm. cap: $${r.preCommencementCapM}M`));
      } else if (r.ticker === "CORZ") {
        tdIss.appendChild(el("div", "table-subnote", `~$300M earmarked utility L/Cs`));
      } else if (r.ticker === "HUT") {
        tdIss.appendChild(el("div", "table-subnote", `Min liq: $428M (Mar 31, 2027)`));
      } else if (r.marketCapGateM) {
        tdIss.appendChild(el("div", "table-subnote", `Gate: ${fmtUsdM(r.marketCapGateM)} mkt cap`));
      }
      tr.appendChild(tdIss);
      tr.appendChild(el("td", "", `${r.cohort} (${r.effectiveCreditProfile.toUpperCase()})`));
      tr.appendChild(el("td", "num", fmtUsdM(r.incrementalLcHeadroomM)));
      tr.appendChild(el("td", "num", unquant ? "Unquantified" : fmtUsdM(r.totalCollateralRequiredM)));
      tr.appendChild(el("td", "num", unquant ? "Unquantified" : fmtUsdM(r.lcOverflowM)));
      tr.appendChild(el("td", "num", unquant ? "Unquantified" : fmtUsdM(r.totalUpfrontCashRequiredM)));
      tr.appendChild(el("td", "num", fmtMaxItMw(r.maxItMwBeforeSqueeze, t.thresholdMw, unquant)));
      tr.appendChild(el("td", "num", unquant ? "Unquantified" : `${fmtUsdM(r.totalAnnualCollateralDragM, 2)}/yr`));
      const tdSt = document.createElement("td");
      tdSt.appendChild(el("span", `badge ${statusBadgeClass(r.squeezeStatus)}`, r.squeezeLabel));
      tr.appendChild(tdSt);
      lTbody.appendChild(tr);
    }
    lTable.appendChild(lTbody);
    lWrap.appendChild(lTable);
    leagueCard.appendChild(lWrap);
    outputMount.appendChild(leagueCard);

    // 7. Issuer Disclosed 2026 Bridges
    if (lastResult.issuerBridges.length) {
      const brCard = el("div", "calc-breakdown-card");
      brCard.appendChild(
        el("h3", "calc-subhead", `${b.ticker} Disclosed 2026 364-Day Construction Bridges (SEC Filings)`)
      );
      const ul = el("ul", "calc-formula-list");
      for (const br of lastResult.issuerBridges) {
        const li = el("li", "calc-formula-item");
        li.appendChild(el("strong", "", `${br.facility} (${br.closeDate}): `));
        li.appendChild(
          document.createTextNode(
            `Commit ${br.commitmentM !== null ? fmtUsdM(br.commitmentM) : "Undisclosed"} · Peak Drawn ${fmtUsdM(br.peakDrawnM)} · ` +
              `${br.spreadLabel} · ${br.status} · Takeout: ${br.takeoutSource} `
          )
        );
        if (br.sourceUrl) li.appendChild(safeExternalLink(br.sourceUrl, "Filing ↗", "source-link"));
        ul.appendChild(li);
      }
      brCard.appendChild(ul);
      outputMount.appendChild(brCard);
    }
  }

  // Event Bindings
  function applyPatch(patch) {
    inputs = normalizeShellInputs({ ...inputs, ...patch }, issuers);
    syncControlsFromInputs();
    emitChange();
    renderOutputs();
  }

  // Stage 4 [M12]: Apply presets over DEFAULT_SHELL_INPUTS so preset card metrics always match rendered page
  for (const { btn, preset } of presetBtns) {
    btn.addEventListener("click", () => {
      inputs = normalizeShellInputs({ ...DEFAULT_SHELL_INPUTS, ...preset.patch }, issuers);
      syncControlsFromInputs();
      emitChange();
      renderOutputs();
    });
  }

  issuerSel.addEventListener("change", () => applyPatch({ ticker: issuerSel.value }));
  jurSel.addEventListener("change", () => applyPatch({ jurisdiction: jurSel.value }));
  tierSel.addEventListener("change", () => applyPatch({ takeoutTier: tierSel.value }));
  basisSel.addEventListener("change", () => applyPatch({ headroomBasis: basisSel.value }));
  credSel.addEventListener("change", () => applyPatch({ creditProfile: credSel.value }));
  macChk.addEventListener("change", () => applyPatch({ macDowngrade: macChk.checked }));
  ohioSitesSel.addEventListener("change", () => applyPatch({ ohioAffiliatedSites: Number(ohioSitesSel.value) }));
  ohioExChk.addEventListener("change", () => applyPatch({ ohioExemptA3: ohioExChk.checked }));
  mwRange.addEventListener("input", () => applyPatch({ criticalItMw: Number(mwRange.value) }));
  mwNum.addEventListener("change", () => applyPatch({ criticalItMw: Number(mwNum.value) }));

  const numBindings = [
    [fPue.inp, "pue"],
    [fPf.inp, "powerFactor"],
    [fCapex.inp, "capexPerItMwM"],
    [fLtc.inp, "projectLtcPct"],
    [fRent.inp, "leaseRentKwMo"],
    [fMargin.inp, "ebitdaMarginPct"],
    [fAmort.inp, "spvAnnualAmortPct"],
    [fTenor.inp, "takeoutTenorYrs"],
    [fSofr.inp, "sofrPct"],
    [fBridgePct.inp, "bridgePctOfDebt"],
    [fBridgeMos.inp, "bridgeMonths"],
    [fBridgeBps.inp, "bridgeSpreadBps"],
    [fBridgeFee.inp, "bridgeUpfrontFeePct"],
    [fEscrowPct.inp, "escrowHoldPct"],
    [fEscrowMos.inp, "escrowMonths"],
    [fEscrowYield.inp, "escrowYieldPct"],
    [fCashCollat.inp, "cashCollatRatioPct"],
    [fFrontBps.inp, "lcFrontingBps"],
    [fCashOpp.inp, "cashOpportunityRatePct"],
    [fDepYield.inp, "depositYieldPct"],
    [fPowerRate.inp, "powerRateMwh"],
    [fOhioDemand.inp, "ohioDemandRateMwh"],
    [fErcotUpg.inp, "ercotUpgradesM"],
    [fErcotCiac.inp, "ercotCiacM"],
    [fUkDccf.inp, "ukDccfRatePct"],
    [fGbpUsd.inp, "gbpUsdRate"],
    [fCustomCpn.inp, "customCouponPct"],
    [fCustomOid.inp, "customIssuePrice"],
  ];
  for (const [inpNode, key] of numBindings) {
    inpNode.addEventListener("change", () => applyPatch({ [key]: Number(inpNode.value) }));
  }

  resetBtn.addEventListener("click", () => {
    inputs = normalizeShellInputs(DEFAULT_SHELL_INPUTS, issuers);
    syncControlsFromInputs();
    emitChange();
    renderOutputs();
  });

  exportCsvBtn.addEventListener("click", () => {
    const today = new Date().toISOString().slice(0, 10);
    const rows = lastSweep.map((r) => SWEEP_CSV_FIELDS.map((h) => r[h] ?? ""));
    triggerCsvDownload(
      SWEEP_CSV_FIELDS,
      rows,
      `regwatch-powered-shell-lc-squeeze-${inputs.jurisdiction}-${inputs.criticalItMw}itmw-${today}.csv`
    );
  });

  exportJsonBtn.addEventListener("click", () => {
    const today = new Date().toISOString().slice(0, 10);
    triggerDownload(
      JSON.stringify({ model: lastResult, issuerSweep: lastSweep }, null, 2),
      `regwatch-powered-shell-model-${inputs.ticker}-${inputs.criticalItMw}itmw-${today}.json`,
      "application/json"
    );
  });

  syncControlsFromInputs();
  renderOutputs();

  // Persistent Methodology & Verification Harness Footer (mirrors Research Report footer)
  const harnessCard = el("div", "calc-breakdown-card shell-harness-footer");
  harnessCard.id = "shell-sec-methodology";
  const harnessHead = el("div", "calc-breakdown-head");
  harnessHead.appendChild(el("h3", "calc-subhead", "Model Verification Methodology & Audit Trail"));
  harnessHead.appendChild(
    el("span", "calc-lc-bench-sub", "5-Stage Financial Model Verification & UX Harness · Zero-Dependency Python + JS")
  );
  harnessCard.appendChild(harnessHead);
  harnessCard.appendChild(
    el(
      "p",
      "matrix-intro",
      "Every financial model on RegWatch runs through a four-stage mechanical audit (primary-source filing & covenant fidelity, full-grid conservation & economic sanity invariants, randomized Python ↔ JavaScript fuzz parity across numeric and text fields, and a blind cross-model Stage 4 code & filing audit). Model outputs are analytical tools only; confirm contractual figures against the linked primary SEC and tariff filings."
    )
  );
  const harnessLinks = el("div", "card-links");
  harnessLinks.append(
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/POWERED_SHELL_MODEL_GUIDE.md",
      "Model User Guide ↗",
      "btn btn-outline btn-sm"
    ),
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/model_verification_harness_explainer.md",
      "Financial Model Verification Harness ↗",
      "btn btn-outline btn-sm"
    ),
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/MODEL_AUDIT_CHECKLIST.md",
      "Model Audit Checklist ↗",
      "btn btn-subtle btn-sm"
    ),
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/model_powered_shell.py",
      "Python Engine ↗",
      "btn btn-subtle btn-sm"
    ),
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/scripts/model_audit_harness.py",
      "Fuzz & Invariant Harness ↗",
      "btn btn-subtle btn-sm"
    )
  );
  harnessCard.appendChild(harnessLinks);
  section.appendChild(harnessCard);

  // Observe assumptions card to reveal compact sticky summary once inputs scroll out of view
  if (typeof IntersectionObserver === "function") {
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const scrolledPast = !entry.isIntersecting && entry.boundingClientRect.bottom < 120;
          stickyBar.classList.toggle("hidden", !scrolledPast);
        }
      },
      { threshold: 0, rootMargin: "-90px 0px 0px 0px" }
    );
    obs.observe(inputsCard);
  }

  return section;
}
