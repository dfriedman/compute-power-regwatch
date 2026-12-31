/**
 * Compute & Power RegWatch — Private-Credit BDC AI Infrastructure Debt Tape.
 * Grounded in 24 primary Q3 2026 BDC & credit fund Form 10-Q filings (Report 06 dataset: data/bdc_private_credit.json).
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesSearch } from "./filters.js?v=20261231f";
import { getIssuerByKey, normalizeTokenText } from "./issuers.js?v=20261231f";
import { triggerCsvDownload, triggerDownload } from "./csv.js?v=20261231f";
import { createShareButton } from "./share.js?v=20261231f";
import { mountVisualStrip, renderHorizontalBarChart } from "./charts.js?v=20261231f";
import {
  buildMethodologyEvidenceHref,
  buildMethodologyExportCsv,
  buildMethodologyExportObject,
  verifyBdcEvidenceState,
  verifyVisibleBdcRows,
  verifyVisibleBdcTranches,
} from "./methodology_render.js?v=20261231f";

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

function fmtUsdM(val) {
  if (val === null || val === undefined || val === "") return "Undisclosed";
  const n = Number(val);
  if (!Number.isFinite(n)) return "—";
  if (n === 0) return "$0";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1000) {
    const roundedB = Math.round(abs / 10 + 1e-9) / 100;
    return `${sign}$${roundedB.toFixed(2)}B`;
  }
  const roundedM = Math.round(abs * 10 + 1e-9) / 10;
  return `${sign}$${roundedM.toLocaleString("en-US", { maximumFractionDigits: 1 })}M`;
}

function fmtPctVal(val) {
  if (val === null || val === undefined || val === "") return "—";
  const n = Number(val);
  if (!Number.isFinite(n)) return "—";
  return `${n.toFixed(2)}%`;
}

function fmtRate(pos) {
  if (pos.spreadBps !== null && pos.spreadBps !== undefined) {
    const base = `SOFR + ${pos.spreadBps} bps`;
    return pos.allInPct ? `${base} (${Number(pos.allInPct).toFixed(2)}%)` : base;
  }
  if (pos.couponPct !== null && pos.couponPct !== undefined) {
    return `${Number(pos.couponPct).toFixed(2)}% fixed`;
  }
  if (pos.allInPct !== null && pos.allInPct !== undefined) {
    return `${Number(pos.allInPct).toFixed(2)}%`;
  }
  return "—";
}

function ascBadgeClass(level) {
  const s = String(level || "").toLowerCase();
  if (s.includes("level 2") && !s.includes("level 3")) return "status-adopted";
  if (s.includes("level 3")) return "status-pending";
  return "status-compliance";
}

function fmtAscLabel(level) {
  const s = String(level || "");
  if (s === "not_level3_flagged") return "Non-L3";
  if (s === "not_disclosed_inline") return "Not inline";
  return s || "—";
}

function resolveTrancheKey(rawTranche, tranches, positions) {
  const raw = String(rawTranche || "").trim();
  if (!raw) return "";
  const normTarget = normalizeTokenText(raw);
  const directT = tranches.find(
    (t) => t.tranche === raw || normalizeTokenText(t.tranche) === normTarget || normalizeTokenText(t.label) === normTarget
  );
  if (directT) return directT.tranche;
  const directP = positions.find((p) => p.tranche === raw || normalizeTokenText(p.tranche) === normTarget);
  if (directP) return directP.tranche;
  return raw;
}

function resolveBorrowerValue(rawBorrower, borrowerNames) {
  const raw = String(rawBorrower || "").trim();
  if (!raw || raw.toLowerCase() === "all") return "all";
  const exact = borrowerNames.find((b) => b.toLowerCase() === raw.toLowerCase());
  if (exact) return exact;
  const iss = getIssuerByKey(raw);
  if (iss) {
    const byIss = borrowerNames.find(
      (b) => normalizeTokenText(b) === normalizeTokenText(iss.name) || iss.aliasNorms.includes(normalizeTokenText(b))
    );
    if (byIss) return byIss;
  }
  return "all";
}

export function renderBdcPrivateCreditView(bdcDoc, opts = {}) {
  const section = el("section", "matrix-section credit-tape-section bdc-credit-section");
  section.id = "bdc-credit-section";

  const positions = Array.isArray(bdcDoc && bdcDoc.positions) ? bdcDoc.positions : [];
  const tranches = Array.isArray(bdcDoc && bdcDoc.trancheSummary) ? bdcDoc.trancheSummary : [];
  const funds = Array.isArray(bdcDoc && bdcDoc.funds) ? bdcDoc.funds : [];
  const overlap = Array.isArray(bdcDoc && bdcDoc.sameCorpusOverlap) ? bdcDoc.sameCorpusOverlap : [];
  const audits = Array.isArray(bdcDoc && bdcDoc.accountingAudits) ? bdcDoc.accountingAudits : [];
  const summary = (bdcDoc && bdcDoc.summary) || {};
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];
  const currentPeriod = bdcDoc?.asOf || "2026-09-30";
  const stressRadar = opts.stressRadar || null;
  const bdcRulesByTranche = new Map();
  const bdcHeldByTranche = new Map();
  if (stressRadar) {
    const pubResults = Array.isArray(stressRadar.methodologyResults) ? stressRadar.methodologyResults : [];
    for (const m of pubResults) {
      if (m && m.ruleId === "bdc_population_v1" && m.tranche) {
        if (m.status === "ok") bdcRulesByTranche.set(m.tranche, m);
        else if (m.status === "held") bdcHeldByTranche.set(m.tranche, m);
      }
    }
    if (bdcRulesByTranche.size === 0 && Array.isArray(stressRadar.signals)) {
      for (const s of stressRadar.signals) {
        const m = s && s.methodologyResult;
        if (m && m.status === "ok" && m.ruleId === "bdc_population_v1" && m.tranche) {
          bdcRulesByTranche.set(m.tranche, m);
        }
      }
    }
    if (Array.isArray(stressRadar.heldMetrics)) {
      for (const h of stressRadar.heldMetrics) {
        if (h && h.status === "held" && h.ruleId === "bdc_population_v1" && h.tranche && !bdcHeldByTranche.has(h.tranche)) {
          bdcHeldByTranche.set(h.tranche, h);
        }
      }
    }
  }

  const headRow = el("div", "calc-head-row");
  const headText = el("div");
  headText.appendChild(el("h2", "section-heading", "Private-Credit BDC AI Infrastructure Tape"));
  headText.appendChild(
    el(
      "p",
      "matrix-intro",
      `Quarterly SEC Form 10-Q tape of observed USD debt slices across ${summary.borrowerCount || 8} AI data-center & neocloud borrowers in ${funds.length} reporting funds (observed as of ${currentPeriod}). Tracks gross vs. pro-rata JV exposure, cross-manager ASC 820 dispersion, and footnote accounting normalizations.`
    )
  );
  headRow.appendChild(headText);

  const headActions = el("div", "calc-head-actions");
  if (bdcDoc?.reportPath && !String(bdcDoc.reportPath).includes("://")) {
    const repLink = el("a", "btn btn-outline btn-sm", "Read Report 06 →");
    repLink.href = bdcDoc.reportPath;
    headActions.appendChild(repLink);
  }
  headActions.appendChild(
    createShareButton({
      label: "Share tape",
      className: "btn btn-outline btn-sm share-trigger-btn",
      ariaLabel: "Share tape: Private-Credit BDC Tape",
      getShareData: () => ({
        url: window.location.href,
        title: "Private-Credit BDC AI Infrastructure Tape — Compute & Power RegWatch",
        text: `Observed AI data-center & neocloud debt slices across ${funds.length} Q3 2026 BDC Form 10-Qs on Compute & Power RegWatch`,
      }),
    })
  );
  headRow.appendChild(headActions);
  section.appendChild(headRow);

  if (selectedRegions.length && !selectedRegions.includes("US")) {
    section.appendChild(
      el(
        "p",
        "research-scope-note",
        `Scope: The Private-Credit BDC Tape covers US SEC-reporting BDCs and credit funds. Your ${selectedRegions.join(" + ")} geography filter is preserved for geographically scoped views.`
      )
    );
  }

  // Initial URL state hydration
  const initP = opts.initialParams || {};
  const borrowerNames = Array.from(new Set(positions.map((p) => p.borrower))).sort();
  const rawView = String(initP.view || "positions").toLowerCase();
  let activeTab =
    rawView === "dispersion" || rawView === "tranches"
      ? "tranches"
      : ["positions", "audits", "funds"].includes(rawView)
        ? rawView
        : "positions";
  let activeBorrower = resolveBorrowerValue(initP.borrower, borrowerNames);
  let activeTranche = resolveTrancheKey(initP.tranche, tranches, positions);
  let activeIds = Array.isArray(initP.ids)
    ? initP.ids.filter(Boolean)
    : typeof initP.ids === "string" && initP.ids.trim()
      ? initP.ids.split(",").map((x) => x.trim()).filter(Boolean)
      : [];
  let focusPositionId = String(initP.focus || "").trim();
  let activeRuleId = String(initP.rule || "").trim();
  let activeScope = String(initP.scope || "").trim();
  let activeRuleVersion = String(initP.ver || "").trim();
  let activeSnapshot = String(initP.snap || "").trim();
  const requestedPeriod = String(initP.period || "").trim();
  let searchQuery = String(initP.q || "");
  const validSortCols = new Set(["fund", "borrower", "tranche", "maturity", "asc820", "fvM", "unfundedM", "fvPctFundedPar"]);
  let sortState = {
    col: validSortCols.has(initP.sort) ? initP.sort : "fvM",
    dir: initP.dir === "asc" ? "asc" : "desc",
  };
  let lastFiltered = positions;

  // If tranche is matched and borrower wasn't explicitly set, infer borrower for crisp focus UX
  const matchedTrancheObj = activeTranche ? tranches.find((t) => t.tranche === activeTranche) : null;
  if (matchedTrancheObj && activeBorrower === "all" && !initP.borrower) {
    activeBorrower = matchedTrancheObj.borrower;
  }

  const clearBdcRuleFocus = () => {
    activeIds = [];
    focusPositionId = "";
    activeRuleId = "";
    activeScope = "";
    activeRuleVersion = "";
    activeSnapshot = "";
  };

  const emitParams = (replaceOnly = false) => {
    if (typeof opts.onParamsChange === "function") {
      opts.onParamsChange(
        {
          view: activeTab !== "positions" ? activeTab : "",
          borrower: activeBorrower !== "all" ? activeBorrower : "",
          tranche: activeTranche || "",
          period: activeTranche || activeIds.length || focusPositionId || activeRuleId ? currentPeriod : "",
          ids: activeIds.length ? activeIds.join(",") : "",
          focus: focusPositionId || "",
          rule: activeRuleId || "",
          scope: activeRuleId && activeScope ? activeScope : "",
          ver: activeRuleId && activeRuleVersion ? activeRuleVersion : "",
          snap: activeRuleId && activeSnapshot ? activeSnapshot : "",
          q: searchQuery.trim(),
          sort: sortState.col !== "fvM" ? sortState.col : "",
          dir: sortState.col !== "fvM" || sortState.dir !== "desc" ? sortState.dir : "",
        },
        { replace: replaceOnly }
      );
    }
  };

  // Period mismatch info banner (only when shared URL explicitly asked for another period)
  if (requestedPeriod && requestedPeriod !== currentPeriod) {
    const pBanner = el("div", "banner banner-info");
    pBanner.setAttribute("role", "status");
    pBanner.appendChild(
      el(
        "span",
        "",
        `Shared link requested observation period ${requestedPeriod}; showing the currently available cutoff (${currentPeriod}).`
      )
    );
    section.appendChild(pBanner);
  }

  // Missing/retired record banner container + Active focus bar container
  const alertHost = el("div", "bdc-alert-host");
  const focusBarHost = el("div", "bdc-focus-host");
  section.append(alertHost, focusBarHost);

  // Interactive Stacked Bar Chart: Pro-Rata Funded FV + Net-Available Unfunded by Borrower
  const bdcChartHost = el("div", "visual-strip-card");
  bdcChartHost.id = "bdc-visual-chart";
  section.appendChild(bdcChartHost);

  // Toolbar: Sub-view switcher + Borrower filter + Search + Exports
  const wbBar = el("div", "workbench-toolbar comps-toolbar");

  const viewGroup = el("div", "segmented-toggle");
  viewGroup.setAttribute("role", "group");
  viewGroup.setAttribute("aria-label", "Select private-credit BDC tape view");
  const viewBtns = [];
  const syncViewButtons = () => {
    for (const btn of viewBtns) {
      const on = btn.dataset.bdcView === activeTab;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
    borrowerSelect.style.display = activeTab === "positions" || activeTab === "tranches" ? "" : "none";
  };

  for (const [vid, vlabel] of [
    ["positions", `Positions (${positions.length})`],
    ["tranches", `Tranche Dispersion (${tranches.length})`],
    ["audits", `Accounting & Overlap (${audits.length + overlap.length})`],
    ["funds", `Tracked Funds (${funds.length})`],
  ]) {
    const b = el("button", `segmented-btn${activeTab === vid ? " active" : ""}`, vlabel);
    b.type = "button";
    b.dataset.bdcView = vid;
    b.setAttribute("aria-pressed", activeTab === vid ? "true" : "false");
    b.addEventListener("click", () => {
      activeTab = vid;
      syncViewButtons();
      emitParams(false);
      renderTable();
    });
    viewBtns.push(b);
    viewGroup.appendChild(b);
  }

  const borrowerSelect = document.createElement("select");
  borrowerSelect.id = "bdc-borrower-filter";
  borrowerSelect.className = "filter-select";
  borrowerSelect.setAttribute("aria-label", "Filter private-credit tape by borrower");
  const optAll = document.createElement("option");
  optAll.value = "all";
  optAll.textContent = `All Borrowers (${borrowerNames.length})`;
  borrowerSelect.appendChild(optAll);
  for (const bn of borrowerNames) {
    const o = document.createElement("option");
    o.value = bn;
    o.textContent = `${bn} (${positions.filter((p) => p.borrower === bn).length})`;
    borrowerSelect.appendChild(o);
  }
  borrowerSelect.value = activeBorrower;
  borrowerSelect.addEventListener("change", () => {
    activeBorrower = borrowerSelect.value;
    if (activeTranche) {
      const tr = tranches.find((t) => t.tranche === activeTranche);
      if (tr && activeBorrower !== "all" && tr.borrower !== activeBorrower) {
        activeTranche = "";
      }
    }
    clearBdcRuleFocus();
    emitParams(false);
    renderTable();
  });

  const sLbl = el("label", "sr-only", "Filter these private-credit BDC positions");
  sLbl.htmlFor = "bdc-search-input";
  const sInp = document.createElement("input");
  sInp.id = "bdc-search-input";
  sInp.type = "search";
  sInp.className = "workbench-search";
  sInp.placeholder = "Filter these positions (fund, borrower, ticker, tranche, SPV…)";
  sInp.autocomplete = "off";
  sInp.value = searchQuery;
  let searchTimer = null;
  sInp.addEventListener("input", () => {
    searchQuery = sInp.value;
    renderTable();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => emitParams(true), 180);
  });

  const rightBox = el("div", "workbench-toolbar-right");
  const countMeta = el("span", "exposure-lens-meta");
  countMeta.id = "bdc-count-meta";

  const exportCsvBtn = el("button", "btn btn-outline btn-sm", "Export visible rows");
  exportCsvBtn.type = "button";
  exportCsvBtn.id = "export-bdc-csv-btn";
  exportCsvBtn.addEventListener("click", () => {
    const today = new Date().toISOString().slice(0, 10);
    if (activeTab === "tranches") {
      const headers = [
        "tranche",
        "borrower",
        "label",
        "rateLabel",
        "maturityLabel",
        "asc820Summary",
        "allObservedPositions",
        "eligibleMarkCount",
        "excludedPositionCount",
        "grossObservedFvM",
        "eligibleFvM",
        "eligibleFundedParM",
        "observedUnfundedM",
        "minFvPct",
        "maxFvPct",
        "medianFvPct",
        "weightedFvPct",
        "dispersionBps",
        "ruleStatus",
      ];
      const rows = getFilteredTranches().map((t) => {
        const heldRule = bdcHeldByTranche.get(t.tranche);
        if (heldRule) {
          return [
            t.tranche,
            t.borrower,
            t.label,
            t.rateLabel,
            t.maturityLabel,
            t.asc820Summary,
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            "",
            `held:${heldRule.holdCode || "validation_hold"}`,
          ];
        }
        const mRule = bdcRulesByTranche.get(t.tranche);
        if (mRule) {
          return [
            t.tranche,
            mRule.borrower,
            mRule.trancheLabel || t.label,
            mRule.rateLabel || t.rateLabel,
            mRule.maturityLabel || t.maturityLabel,
            t.asc820Summary,
            mRule.allObservedCount,
            mRule.eligibleFundCount,
            mRule.excludedCount,
            mRule.grossObservedFvM,
            mRule.eligibleFvM,
            mRule.eligibleFundedParM,
            mRule.grossUnfundedM,
            mRule.minFvPct ?? "",
            mRule.maxFvPct ?? "",
            mRule.medianFvPct ?? "",
            mRule.weightedFvPct ?? "",
            mRule.dispersionBps ?? "",
            mRule.publicationStatus || "valid",
          ];
        }
        const trPos = positions.filter((p) => p.tranche === t.tranche);
        const eligPos = trPos.filter((p) => p.fvPctFundedPar !== null && p.fvPctFundedPar !== undefined && p.fundedParM > 0);
        const grossFv = Math.round(trPos.reduce((s, p) => s + (Number(p.fvM) || 0), 0) * 1000) / 1000;
        const eligFv = Math.round(eligPos.reduce((s, p) => s + (Number(p.fvM) || 0), 0) * 1000) / 1000;
        const eligPar = Math.round(eligPos.reduce((s, p) => s + (Number(p.fundedParM) || 0), 0) * 1000) / 1000;
        return [
          t.tranche,
          t.borrower,
          t.label,
          t.rateLabel,
          t.maturityLabel,
          t.asc820Summary,
          trPos.length || t.fundCount,
          eligPos.length,
          Math.max(0, trPos.length - eligPos.length),
          grossFv || t.observedFvM,
          eligFv,
          eligPar,
          t.observedUnfundedM,
          t.minFvPct ?? "",
          t.maxFvPct ?? "",
          t.medianFvPct ?? "",
          t.weightedFvPct ?? "",
          t.dispersionBps,
          "unruled_tape_summary",
        ];
      });
      triggerCsvDownload(headers, rows, `regwatch-bdc-tranche-dispersion-${today}.csv`);
      return;
    }
    if (activeTab === "funds") {
      const headers = [
        "label",
        "cik",
        "latestForm",
        "latestPeriodEnd",
        "positionCount",
        "observedFvM",
        "observedUnfundedM",
        "borrowers",
        "sourceUrl",
      ];
      const rows = funds.map((f) => [
        f.label,
        f.cik,
        f.latestForm,
        f.latestPeriodEnd,
        f.positionCount,
        f.observedFvM,
        f.observedUnfundedM,
        (f.borrowers || []).join("; "),
        f.sourceUrl,
      ]);
      triggerCsvDownload(headers, rows, `regwatch-bdc-tracked-funds-${today}.csv`);
      return;
    }
    const headers = [
      "id",
      "fund",
      "fundLabel",
      "cik",
      "vehicle",
      "jvOwnershipPct",
      "borrower",
      "tranche",
      "spv",
      "tierLabel",
      "seniority",
      "spreadBps",
      "couponPct",
      "allInPct",
      "maturity",
      "asc820",
      "fundedParM",
      "unfundedM",
      "unavailableUnfundedM",
      "costM",
      "fvM",
      "fvPctFundedPar",
      "fvPctCost",
      "nineMoParChangePct",
      "sourceUrl",
    ];
    const rows = lastFiltered.map((p) => [
      p.id,
      p.fund,
      p.fundLabel,
      p.cik,
      p.vehicle,
      p.jvOwnershipPct,
      p.borrower,
      p.tranche,
      p.spv,
      p.tierLabel,
      p.seniority,
      p.spreadBps ?? "",
      p.couponPct ?? "",
      p.allInPct ?? "",
      p.maturity || "",
      p.asc820 || "",
      p.fundedParM ?? "",
      p.unfundedM ?? "",
      p.unavailableUnfundedM ?? 0,
      p.costM,
      p.fvM,
      p.fvPctFundedPar ?? "",
      p.fvPctCost ?? "",
      p.nineMoParChangePct ?? "",
      p.sourceUrl,
    ]);
    triggerCsvDownload(headers, rows, `regwatch-bdc-private-credit-positions-${today}.csv`);
  });

  const exportJsonBtn = el("button", "btn btn-outline btn-sm", "Export JSON");
  exportJsonBtn.type = "button";
  exportJsonBtn.id = "export-bdc-json-btn";
  exportJsonBtn.addEventListener("click", () => {
    const today = new Date().toISOString().slice(0, 10);
    const payload = {
      source: "Compute & Power RegWatch (https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=bdc)",
      exportedAt: new Date().toISOString(),
      asOf: currentPeriod,
      basisNote: bdcDoc?.basisNote || "",
      summary,
      positions: lastFiltered,
      trancheSummary: getFilteredTranches(),
      sameCorpusOverlap: overlap,
      accountingAudits: audits,
      funds,
    };
    triggerDownload(JSON.stringify(payload, null, 2), `regwatch-bdc-private-credit-${today}.json`, "application/json");
  });

  rightBox.append(countMeta, exportCsvBtn, exportJsonBtn);
  wbBar.append(viewGroup, borrowerSelect, sLbl, sInp, rightBox);
  section.appendChild(wbBar);
  syncViewButtons();

  const tableHost = el("div", "table-wrap");
  tableHost.setAttribute("tabindex", "0");
  section.appendChild(tableHost);

  const makeSortableTh = (label, colKey, isNum = false) => {
    const th = el("th", isNum ? "num" : "");
    const btn = el("button", "sort-th-btn");
    btn.type = "button";
    btn.dataset.sortCol = colKey;
    const isAct = sortState.col === colKey;
    th.setAttribute("aria-sort", isAct ? (sortState.dir === "asc" ? "ascending" : "descending") : "none");
    if (isAct) btn.classList.add("is-sorted");
    btn.append(el("span", "", label));
    const arrow = el("span", "sort-arrow", isAct ? (sortState.dir === "asc" ? "▲" : "▼") : "⇅");
    arrow.setAttribute("aria-hidden", "true");
    btn.appendChild(arrow);
    btn.addEventListener("click", () => {
      if (sortState.col === colKey) {
        sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
      } else {
        sortState = { col: colKey, dir: isNum ? "desc" : "asc" };
      }
      emitParams(false);
      renderTable();
    });
    th.appendChild(btn);
    return th;
  };

  const getFilteredPositions = () => {
    const idSet = activeIds.length ? new Set(activeIds) : null;
    const matched = positions.filter((p) => {
      if (idSet && !idSet.has(p.id)) return false;
      if (activeTranche && p.tranche !== activeTranche) return false;
      if (activeBorrower !== "all" && p.borrower !== activeBorrower) return false;
      return matchesSearch(
        [p.fund, p.fundLabel, p.borrower, p.tranche, p.spv, p.tierLabel, p.seniority, p.asc820, p.maturity],
        searchQuery
      );
    });
    const mult = sortState.dir === "asc" ? 1 : -1;
    matched.sort((a, b) => {
      if (focusPositionId) {
        if (a.id === focusPositionId && b.id !== focusPositionId) return -1;
        if (b.id === focusPositionId && a.id !== focusPositionId) return 1;
      }
      const col = sortState.col;
      if (["fund", "borrower", "tranche", "maturity", "asc820"].includes(col)) {
        return String(a[col] || "").localeCompare(String(b[col] || "")) * mult;
      }
      const va = a[col] === null || a[col] === undefined ? -1e9 : Number(a[col]);
      const vb = b[col] === null || b[col] === undefined ? -1e9 : Number(b[col]);
      return (va - vb) * mult;
    });
    return matched;
  };

  const getFilteredTranches = () => {
    const fundsByTranche = new Map();
    for (const p of positions) {
      if (!p || !p.tranche) continue;
      if (!fundsByTranche.has(p.tranche)) fundsByTranche.set(p.tranche, []);
      fundsByTranche.get(p.tranche).push(p.fund, p.fundLabel, p.spv, p.id);
    }
    const filtered = tranches.filter((t) => {
      if (activeTranche && t.tranche !== activeTranche) return false;
      if (activeBorrower !== "all" && t.borrower !== activeBorrower) return false;
      const constituentTokens = fundsByTranche.get(t.tranche) || [];
      return matchesSearch(
        [t.borrower, t.label, t.tranche, t.rateLabel, t.asc820Summary, ...constituentTokens],
        searchQuery
      );
    });
    const sortDisp = (t) => {
      if (bdcHeldByTranche.has(t.tranche)) return -2;
      const r = bdcRulesByTranche.get(t.tranche);
      if (r) return r.dispersionBps != null ? Number(r.dispersionBps) : -1;
      return Number(t.dispersionBps || 0);
    };
    const sortFv = (t) => {
      const r = bdcRulesByTranche.get(t.tranche);
      return r ? Number(r.grossObservedFvM || 0) : Number(t.observedFvM || 0);
    };
    filtered.sort((a, b) => sortDisp(b) - sortDisp(a) || sortFv(b) - sortFv(a));
    return filtered;
  };

  const describeTrancheQualification = (trancheKey) => {
    const trPositions = positions.filter((p) => p.tranche === trancheKey);
    const normPos = trPositions.filter((p) => p.fvPctFundedPar !== null && p.fvPctFundedPar !== undefined);
    const exclPos = trPositions.filter((p) => p.fvPctFundedPar === null || p.fvPctFundedPar === undefined);
    const normFvM = normPos.reduce((s, p) => s + (Number(p.fvM) || 0), 0);
    const totalFvM = trPositions.reduce((s, p) => s + (Number(p.fvM) || 0), 0);

    const byYear = new Map();
    for (const p of normPos) {
      const yr = String(p.maturity || "").slice(0, 4);
      if (!yr) continue;
      if (!byYear.has(yr)) byYear.set(yr, []);
      byYear.get(yr).push(p);
    }
    let hasMaturityDiscrepancy = false;
    let exOutlierBps = null;
    let maturityNote = "";
    if (byYear.size > 1) {
      hasMaturityDiscrepancy = true;
      const groups = Array.from(byYear.entries()).sort((a, b) => b[1].length - a[1].length);
      const [majYr, majList] = groups[0];
      const outList = groups.slice(1).flatMap((g) => g[1]);
      if (majList.length >= 2 && outList.length) {
        const marks = majList.map((p) => Number(p.fvPctFundedPar));
        const minM = Math.min(...marks);
        const maxM = Math.max(...marks);
        exOutlierBps = Math.round((maxM - minM) * 100);
        const outDesc = outList.map((p) => `${p.fund} (${p.maturity}, ${Number(p.fvPctFundedPar).toFixed(2)}%)`).join(", ");
        maturityNote = `Report 06 caveat: ${outDesc} reports a different maturity than the ${majList.length} ${majYr} marks (${minM.toFixed(2)}%–${maxM.toFixed(2)}%); excluding outlier maturity, dispersion is ${exOutlierBps} bps.`;
      }
    }

    let basisNote = "";
    if (exclPos.length) {
      const exclNames = exclPos.map((p) => p.fund).filter(Boolean).join(", ");
      basisNote = `${fmtUsdM(normFvM)} normalized FV (${normPos.length} marks) vs. ${fmtUsdM(totalFvM)} total FV (${trPositions.length} positions; ${exclNames} excluded from FV/par).`;
    }

    return {
      totalPositions: trPositions.length,
      normalizedMarkCount: normPos.length,
      normFvM,
      totalFvM,
      hasMaturityDiscrepancy,
      exOutlierBps,
      maturityNote,
      basisNote,
    };
  };

  const resetFullBdcTape = () => {
    activeTranche = "";
    activeBorrower = "all";
    searchQuery = "";
    borrowerSelect.value = "all";
    sInp.value = "";
    clearBdcRuleFocus();
    emitParams(false);
    renderTable();
  };

  const evaluateBdcEvidence = (visibleRows, visibleTranches = []) => {
    const inferredRule =
      activeRuleId ||
      (activeTranche && (bdcRulesByTranche.has(activeTranche) || bdcHeldByTranche.has(activeTranche))
        ? "bdc_population_v1"
        : "");
    if (inferredRule !== "bdc_population_v1" || !activeTranche) {
      return { state: "none", ruleId: "", tranche: "", scope: "", mismatchCode: "", vintageStatus: "", reason: "", result: null, verifiedHref: null };
    }
    const baseState = verifyBdcEvidenceState({
      ruleId: "bdc_population_v1",
      tranche: activeTranche,
      scope: activeScope || "all_observed",
      requestedIds: activeIds,
      requestedVersion: activeRuleVersion,
      requestedPeriod: requestedPeriod,
      requestedSnapshot: activeSnapshot,
      positions,
      stressRadar,
    });
    if (activeTab === "positions") {
      return verifyVisibleBdcRows(baseState, visibleRows);
    }
    if (activeTab === "tranches") {
      return verifyVisibleBdcTranches(baseState, visibleTranches, searchQuery);
    }
    return baseState;
  };

  const renderFocusAndAlerts = (bdcEvidenceState) => {
    alertHost.replaceChildren();
    focusBarHost.replaceChildren();

    // Missing/retired record check
    const missingItems = [];
    if (activeTranche && !tranches.some((t) => t.tranche === activeTranche) && !positions.some((p) => p.tranche === activeTranche)) {
      missingItems.push(`tranche "${activeTranche}"`);
    }
    if (activeIds.length) {
      const existing = new Set(positions.map((p) => p.id));
      const missingIds = activeIds.filter((id) => !existing.has(id));
      if (missingIds.length === activeIds.length) {
        missingItems.push(`position record(s) ${missingIds.slice(0, 3).join(", ")}`);
      }
    }
    if (focusPositionId && !positions.some((p) => p.id === focusPositionId)) {
      missingItems.push(`position "${focusPositionId}"`);
    }

    if (missingItems.length) {
      const alert = el("div", "banner banner-amber");
      alert.id = "bdc-missing-alert";
      alert.setAttribute("role", "alert");
      const msg = el(
        "span",
        "",
        `Record unavailable in the ${currentPeriod} dataset: ${missingItems.join("; ")}. Preserving valid filters below.`
      );
      const actWrap = el("div", "card-links");
      if (activeBorrower !== "all") {
        const expBorr = el("button", "btn btn-outline btn-sm", `Show all ${activeBorrower} records`);
        expBorr.type = "button";
        expBorr.addEventListener("click", () => {
          activeTranche = "";
          clearBdcRuleFocus();
          emitParams(false);
          renderTable();
        });
        actWrap.appendChild(expBorr);
      }
      const clrAll = el("button", "btn btn-subtle btn-sm", "Show full BDC Tape");
      clrAll.type = "button";
      clrAll.dataset.action = "show-full-bdc-tape";
      clrAll.addEventListener("click", resetFullBdcTape);
      actWrap.appendChild(clrAll);
      alert.append(msg, actWrap);
      alertHost.appendChild(alert);
      return;
    }

    // bdc_population_v1 mismatch / filtered-subset / held alert (suppresses full-sample banner & role badges!)
    if (bdcEvidenceState && (bdcEvidenceState.state === "mismatch" || bdcEvidenceState.state === "held")) {
      const alert = el("div", "banner banner-amber");
      alert.id = "bdc-methodology-mismatch-alert";
      alert.dataset.evidenceState = bdcEvidenceState.state;
      alert.dataset.mismatchCode = bdcEvidenceState.mismatchCode || "";
      alert.setAttribute("role", "alert");
      alert.appendChild(el("span", "", bdcEvidenceState.reason));
      const actions = el("div", "evidence-focus-actions");
      if (bdcEvidenceState.verifiedHref) {
        const openVerified = el("a", "btn btn-primary btn-sm", "Open verified comparison");
        openVerified.href = bdcEvidenceState.verifiedHref;
        openVerified.dataset.action = "open-verified-comparison";
        actions.appendChild(openVerified);
      }
      const showAll = el("button", "btn btn-outline btn-sm", "Show full BDC Tape");
      showAll.type = "button";
      showAll.dataset.action = "show-full-bdc-tape";
      showAll.addEventListener("click", resetFullBdcTape);
      actions.appendChild(showAll);
      alert.appendChild(actions);
      alertHost.appendChild(alert);
      return;
    }

    // Active Focus Selection Bar (removable + expand options)
    if (activeTranche || activeIds.length || focusPositionId) {
      const bar = el("div", "evidence-focus-bar");
      bar.id = "bdc-focus-bar";

      const info = el("div", "evidence-focus-info");
      if (bdcEvidenceState && bdcEvidenceState.state === "verified" && bdcEvidenceState.result) {
        const mres = bdcEvidenceState.result;
        bar.dataset.evidenceState = "verified";
        bar.dataset.vintageStatus = bdcEvidenceState.vintageStatus;
        bar.dataset.populationScope = bdcEvidenceState.scope;
        const scopeTag =
          bdcEvidenceState.scope === "eligible_marks"
            ? `${mres.eligibleFundCount} mark contributors ($${mres.eligibleFvM.toFixed(3)}M FV / $${mres.eligibleFundedParM.toFixed(3)}M par)`
            : `${mres.allObservedCount} reported positions ($${mres.grossObservedFvM.toFixed(3)}M gross FV · ${mres.eligibleFundCount} mark contributors)`;
        const ccacCountWord = mres.eligibleFundCount === 4 ? "Four" : String(mres.eligibleFundCount);
        const titlePrefix =
          mres.tranche === "CCAC_IV"
            ? `Rule ${mres.ruleId}: ${ccacCountWord} fund marks grouped as CCAC IV`
            : `Rule ${mres.ruleId}: ${mres.shortLabel}`;
        info.appendChild(el("strong", "", `${titlePrefix} — ${scopeTag}`));
        const dispTxt = mres.dispersionStatus === "ok" && mres.dispersionBps != null ? `${mres.dispersionBps} bp range` : "insufficient mark coverage";
        const metaParts = [
          `Period ${mres.period}`,
          `Weighted ${fmtPctVal(mres.weightedFvPct)}`,
          `Median ${fmtPctVal(mres.medianFvPct)}`,
          dispTxt,
        ];
        if (mres.maturitySensitivity) {
          metaParts.push(`${mres.maturitySensitivity.majorityYear} sensitivity: ${mres.maturitySensitivity.dispersionBps} bp (${mres.maturitySensitivity.markCount} marks)`);
        }
        metaParts.push(
          bdcEvidenceState.vintageStatus === "exact_vintage"
            ? `v${mres.ruleVersion} · Snapshot ${mres.snapshot}`
            : `current published evidence (v${mres.ruleVersion} · Snapshot ${mres.snapshot})`
        );
        info.appendChild(el("span", "evidence-focus-meta", metaParts.join(" · ")));
        info.appendChild(el("div", "calc-row-status", mres.limitationText));
      } else if (activeTranche) {
        const trObj = tranches.find((t) => t.tranche === activeTranche);
        const trPositions = positions.filter((p) => p.tranche === activeTranche);
        const qual = describeTrancheQualification(activeTranche);
        const obsFv = trPositions.reduce((sum, p) => sum + (Number(p.fvM) || 0), 0);
        const titleStr = trObj ? `${trObj.borrower} · ${trObj.label}` : activeTranche;
        info.appendChild(
          el("strong", "", qual.hasMaturityDiscrepancy ? `Positions grouped as ${titleStr}` : `Focused tranche: ${titleStr}`)
        );
        const countStr =
          qual.normalizedMarkCount !== trPositions.length
            ? `${trPositions.length} positions · ${qual.normalizedMarkCount} normalized marks`
            : `${trPositions.length} ${trPositions.length === 1 ? "fund position" : "fund positions"}`;
        const metaParts = [`Observed ${currentPeriod}`, countStr, `${fmtUsdM(obsFv)} observed FV`];
        if (trObj && trObj.medianFvPct != null) metaParts.push(`Median ${fmtPctVal(trObj.medianFvPct)}`);
        if (trObj && trObj.weightedFvPct != null) metaParts.push(`Weighted ${fmtPctVal(trObj.weightedFvPct)}`);
        if (trObj && trObj.dispersionBps > 0) metaParts.push(`${trObj.dispersionBps} bps dispersion`);
        if (qual.exOutlierBps != null) metaParts.push(`Ex-outlier maturity: ${qual.exOutlierBps} bps`);
        info.appendChild(el("span", "evidence-focus-meta", metaParts.join(" · ")));
        if (qual.maturityNote || qual.basisNote) {
          info.appendChild(
            el("div", "calc-row-status", [qual.maturityNote, qual.basisNote].filter(Boolean).join(" "))
          );
        }
      } else if (activeIds.length) {
        const matchedPos = positions.filter((p) => activeIds.includes(p.id));
        const obsFv = matchedPos.reduce((sum, p) => sum + (Number(p.fvM) || 0), 0);
        info.appendChild(
          el("strong", "", `Focused evidence subset (${matchedPos.length} ${matchedPos.length === 1 ? "position" : "positions"})`)
        );
        info.appendChild(el("span", "evidence-focus-meta", `Observed ${currentPeriod} · ${fmtUsdM(obsFv)} observed FV`));
      } else if (focusPositionId) {
        const pObj = positions.find((p) => p.id === focusPositionId);
        info.appendChild(
          el("strong", "", `Highlighted position: ${pObj ? `${pObj.fund} — ${pObj.borrower} (${pObj.tranche})` : focusPositionId}`)
        );
        info.appendChild(el("span", "evidence-focus-meta", `Observed ${currentPeriod}`));
      }

      const actions = el("div", "evidence-focus-actions");
      if (bdcEvidenceState && bdcEvidenceState.state === "verified" && bdcEvidenceState.result) {
        const mres = bdcEvidenceState.result;
        if (activeTab === "tranches") {
          const posLink = el(
            "a",
            "btn btn-primary btn-sm",
            `View ${mres.allObservedCount} ${mres.allObservedCount === 1 ? "position" : "positions"}`
          );
          posLink.href = buildMethodologyEvidenceHref(mres, "all_observed");
          posLink.id = "bdc-focus-view-positions";
          posLink.dataset.action = "view-all-observed";
          actions.appendChild(posLink);
        } else {
          if (mres.excludedCount > 0) {
            const toggleScope = bdcEvidenceState.scope === "eligible_marks" ? "all_observed" : "eligible_marks";
            const toggleLbl =
              toggleScope === "all_observed"
                ? `View ${mres.allObservedCount} positions`
                : `Compare ${mres.eligibleFundCount} marks`;
            const toggleLink = el("a", "btn btn-outline btn-sm", toggleLbl);
            toggleLink.href = buildMethodologyEvidenceHref(mres, toggleScope);
            toggleLink.dataset.action = toggleScope === "all_observed" ? "view-all-observed" : "compare-eligible-marks";
            actions.appendChild(toggleLink);
          } else {
            const trLink = el("a", "btn btn-outline btn-sm", "Open tranche view");
            trLink.href = buildMethodologyEvidenceHref(mres, "tranches");
            trLink.id = "bdc-focus-compare-tranche";
            trLink.dataset.action = "open-tranche-view";
            actions.appendChild(trLink);
          }
        }
        const fileSlug = `${mres.ruleId}-${String(mres.tranche).toLowerCase()}-${mres.period}`;
        const jBtn = el("button", "btn btn-subtle btn-sm", "Export full calculation (JSON)");
        jBtn.type = "button";
        jBtn.dataset.bdcRuleExport = "json";
        jBtn.addEventListener("click", () => {
          triggerDownload(JSON.stringify(buildMethodologyExportObject(mres), null, 2), `regwatch-${fileSlug}.json`, "application/json");
        });
        const cBtn = el("button", "btn btn-subtle btn-sm", `Export full calculation (CSV, ${mres.allObservedCount})`);
        cBtn.type = "button";
        cBtn.dataset.bdcRuleExport = "csv";
        cBtn.addEventListener("click", () => {
          const { headers, rows } = buildMethodologyExportCsv(mres);
          triggerCsvDownload(headers, rows, `regwatch-${fileSlug}.csv`);
        });
        actions.append(jBtn, cBtn);
      } else if (activeTranche) {
        const trObj = tranches.find((t) => t.tranche === activeTranche);
        const trPositions = positions.filter((p) => p.tranche === activeTranche);
        const borr = trObj ? trObj.borrower : activeBorrower !== "all" ? activeBorrower : "";
        if (activeTab === "tranches") {
          const pUrl = new URLSearchParams({ mode: "bdc", view: "positions", tranche: activeTranche, period: currentPeriod });
          if (borr) pUrl.set("borrower", borr);
          const posLink = el(
            "a",
            "btn btn-primary btn-sm",
            `View ${trPositions.length} ${trPositions.length === 1 ? "position" : "positions"}`
          );
          posLink.href = `#exposure?${pUrl.toString()}`;
          posLink.id = "bdc-focus-view-positions";
          actions.appendChild(posLink);
        } else if (activeTab === "positions") {
          const tUrl = new URLSearchParams({ mode: "bdc", view: "tranches", tranche: activeTranche, period: currentPeriod });
          if (borr) tUrl.set("borrower", borr);
          const cmpLink = el("a", "btn btn-outline btn-sm", "Compare tranche marks");
          cmpLink.href = `#exposure?${tUrl.toString()}`;
          cmpLink.id = "bdc-focus-compare-tranche";
          actions.appendChild(cmpLink);
        }
        if (borr) {
          const expandBtn = el(
            "button",
            "btn btn-outline btn-sm",
            activeTab === "tranches" ? `All ${borr} tranches` : `All ${borr} positions`
          );
          expandBtn.type = "button";
          expandBtn.id = "bdc-focus-expand-borrower";
          expandBtn.addEventListener("click", () => {
            activeTranche = "";
            clearBdcRuleFocus();
            activeBorrower = borr;
            borrowerSelect.value = borr;
            emitParams(false);
            renderTable();
          });
          actions.appendChild(expandBtn);
        }
      }

      const clearBtn = el("button", "btn btn-subtle btn-sm", "Show full BDC Tape");
      clearBtn.type = "button";
      clearBtn.id = "bdc-focus-clear";
      clearBtn.dataset.action = "show-full-bdc-tape";
      clearBtn.addEventListener("click", resetFullBdcTape);
      actions.appendChild(clearBtn);

      bar.append(info, actions);
      focusBarHost.appendChild(bar);
    }
  };

  const renderPositionsTable = (rows, bdcEvidenceState) => {
    const isVerifiedPop = Boolean(bdcEvidenceState && bdcEvidenceState.state === "verified" && bdcEvidenceState.result);
    const eligIdSet = isVerifiedPop ? new Set(bdcEvidenceState.result.eligibleMarkIds || []) : null;
    const exclIdSet = isVerifiedPop ? new Set(bdcEvidenceState.result.excludedIds || []) : null;
    const tbl = el("table", "matrix-table credit-table comps-table");
    tbl.id = "bdc-positions-table";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(
      makeSortableTh("Fund", "fund"),
      makeSortableTh("Borrower / Vehicle", "borrower"),
      el("th", "", "Rate / Spread"),
      makeSortableTh("Maturity", "maturity"),
      makeSortableTh("ASC 820", "asc820"),
      makeSortableTh("Fair Value", "fvM", true),
      makeSortableTh("Unfunded", "unfundedM", true),
      makeSortableTh("FV / Par", "fvPctFundedPar", true),
      el("th", "num", "FV / Cost"),
      el("th", "", "Fund Filing")
    );
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = document.createElement("tbody");
    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = el("td", "calc-row-status", "No private-credit positions match the active filter.");
      td.colSpan = 10;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const p of rows) {
        const isFocusedRow = Boolean(focusPositionId && p.id === focusPositionId);
        const tr = el("tr", `credit-summary-row${isFocusedRow ? " highlight-row" : ""}`);
        tr.id = `bdc-pos-row-${p.id}`;
        tr.dataset.positionId = p.id;
        tr.dataset.tranche = p.tranche || "";
        if (isFocusedRow) {
          tr.tabIndex = -1;
        }

        const tdFund = el("td");
        tdFund.dataset.label = "Fund / Vehicle";
        tdFund.appendChild(el("strong", "", p.fund));
        if (isVerifiedPop && eligIdSet && eligIdSet.has(p.id)) {
          const rb = el("span", "badge status-adopted", "Mark contributor");
          rb.dataset.bdcRole = "mark_contributor";
          rb.style.marginLeft = "0.4rem";
          tdFund.appendChild(rb);
        } else if (isVerifiedPop && exclIdSet && exclIdSet.has(p.id)) {
          const rb = el("span", "badge status-pending", "Excl. from marks");
          rb.dataset.bdcRole = "excluded_from_marks";
          rb.style.marginLeft = "0.4rem";
          tdFund.appendChild(rb);
        }
        if (p.vehicle === "unconsolidated_jv") {
          tdFund.appendChild(el("div", "calc-row-status", `${p.jvOwnershipPct}% JV slice · ${currentPeriod}`));
        } else {
          tdFund.appendChild(el("div", "calc-row-status", `${p.fundLabel} · ${currentPeriod}`));
        }
        tr.appendChild(tdFund);

        const tdBorr = el("td");
        tdBorr.dataset.label = "Borrower / SPV";
        tdBorr.appendChild(el("strong", "", p.borrower));
        tdBorr.appendChild(el("div", "calc-row-status", `${p.spv} · ${p.seniority}`));
        tr.appendChild(tdBorr);

        const tdRate = el("td");
        tdRate.dataset.label = "Rate & Tier";
        tdRate.appendChild(el("span", "", fmtRate(p)));
        tdRate.appendChild(el("div", "calc-row-status", p.tierLabel));
        tr.appendChild(tdRate);

        const tdMat = el("td", "", p.maturity || "—");
        tdMat.dataset.label = "Maturity";
        tr.appendChild(tdMat);

        const tdAsc = el("td");
        tdAsc.dataset.label = "ASC 820";
        tdAsc.appendChild(el("span", `status-pill ${ascBadgeClass(p.asc820)}`, fmtAscLabel(p.asc820)));
        tr.appendChild(tdAsc);

        const tdFv = el("td", "num");
        tdFv.dataset.label = "Observed Fair Value";
        tdFv.appendChild(el("strong", "", fmtUsdM(p.fvM)));
        if (p.nineMoParChangePct !== null && p.nineMoParChangePct !== undefined) {
          const sign = p.nineMoParChangePct > 0 ? "+" : "";
          tdFv.appendChild(el("div", "calc-row-status", `9M par: ${sign}${p.nineMoParChangePct.toFixed(1)}%`));
        }
        tr.appendChild(tdFv);

        const tdUnf = el("td", "num");
        tdUnf.dataset.label = "Unfunded";
        if (p.unfundedM === null) {
          tdUnf.appendChild(el("span", "calc-row-status", "Undisclosed*"));
        } else {
          tdUnf.appendChild(el("span", "", fmtUsdM(p.unfundedM)));
          if (p.unavailableUnfundedM > 0) {
            tdUnf.appendChild(el("div", "calc-row-status", "100% unavail."));
          }
        }
        tr.appendChild(tdUnf);

        const tdFvPar = el("td", "num");
        tdFvPar.dataset.label = "FV / Par";
        tdFvPar.appendChild(el("strong", "", p.fvPctFundedPar !== null ? fmtPctVal(p.fvPctFundedPar) : "Excl.*"));
        tr.appendChild(tdFvPar);

        const tdFvCost = el("td", "num", fmtPctVal(p.fvPctCost));
        tdFvCost.dataset.label = "FV / Cost";
        tr.appendChild(tdFvCost);

        const tdLink = el("td");
        tdLink.dataset.label = "Fund Filing";
        const fLink = safeExternalLink(p.sourceUrl, `${p.fund} 10-Q ↗`, "btn btn-subtle btn-sm");
        fLink.title = `Primary SEC Form 10-Q filing for ${p.fundLabel} (period ended ${currentPeriod})`;
        tdLink.appendChild(fLink);
        tr.appendChild(tdLink);

        tbody.appendChild(tr);
      }
    }
    tbl.appendChild(tbody);
    return tbl;
  };

  const renderTranchesTable = () => {
    const filtered = getFilteredTranches();
    countMeta.textContent = `Showing ${filtered.length} of ${tranches.length} tranches (observed ${currentPeriod})`;

    const tbl = el("table", "matrix-table credit-table comps-table");
    tbl.id = "bdc-tranches-table";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(
      el("th", "", "Tranche"),
      el("th", "", "Borrower"),
      el("th", "", "Rate / Spread"),
      el("th", "", "ASC 820"),
      el("th", "num", "Positions / Marks"),
      el("th", "num", "Observed FV"),
      el("th", "num", "Min–Max FV/Par"),
      el("th", "num", "Median FV/Par"),
      el("th", "num", "Weighted FV/Par"),
      el("th", "num", "Dispersion"),
      el("th", "", "Evidence")
    );
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = document.createElement("tbody");
    if (!filtered.length) {
      const tr = document.createElement("tr");
      const td = el("td", "calc-row-status", "No BDC tranches match the active filter.");
      td.colSpan = 11;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const t of filtered) {
        const heldRule = bdcHeldByTranche.get(t.tranche);
        const trRule = bdcRulesByTranche.get(t.tranche);
        const qual = describeTrancheQualification(t.tranche);
        const isFocusedTranche = Boolean(activeTranche && t.tranche === activeTranche);
        const tr = el("tr", `credit-summary-row${isFocusedTranche ? " highlight-row" : ""}`);
        tr.dataset.tranche = t.tranche;
        const tdLbl = el("td");
        tdLbl.dataset.label = "Tranche";
        tdLbl.appendChild(el("strong", "", qual.hasMaturityDiscrepancy ? `Positions grouped as ${t.label}` : t.label));
        tdLbl.appendChild(el("div", "calc-row-status", `Maturity: ${t.maturityLabel} · Period: ${currentPeriod}`));
        if (heldRule) {
          tdLbl.appendChild(el("div", "calc-row-status", `Held (${heldRule.holdCode || "validation_hold"}): ${heldRule.holdReason || "Summary statistics suppressed."}`));
        } else if (trRule) {
          tdLbl.appendChild(el("div", "calc-row-status", trRule.limitationText));
        } else {
          if (qual.maturityNote) {
            tdLbl.appendChild(el("div", "calc-row-status", qual.maturityNote));
          }
          if (qual.basisNote) {
            tdLbl.appendChild(el("div", "calc-row-status", qual.basisNote));
          }
        }
        tr.appendChild(tdLbl);

        const tdBorr = el("td", "", t.borrower);
        tdBorr.dataset.label = "Borrower";
        tr.appendChild(tdBorr);

        const tdRate = el("td", "", t.rateLabel);
        tdRate.dataset.label = "Rate / Spread";
        tr.appendChild(tdRate);

        const tdAsc = el("td", "", t.asc820Summary);
        tdAsc.dataset.label = "ASC 820";
        tr.appendChild(tdAsc);

        if (heldRule) {
          for (const lbl of ["Positions / Marks", "Observed FV", "Min–Max FV/Par", "Unweighted Median FV/Par", "Weighted FV/Par"]) {
            const tdSup = el("td", "num", "Held");
            tdSup.dataset.label = lbl;
            tr.appendChild(tdSup);
          }
          const tdDisp = el("td", "num");
          tdDisp.dataset.label = "Dispersion";
          tdDisp.appendChild(el("span", "status-pill status-pending", "Held"));
          tr.appendChild(tdDisp);
        } else {
          const posN = trRule ? Number(trRule.allObservedCount) : Number(t.fundCount || 0);
          const markN = trRule ? Number(trRule.eligibleFundCount) : Number(t.normalizedMarkCount ?? posN);
          const obsFvVal = trRule ? trRule.grossObservedFvM : t.observedFvM;
          const minV = trRule ? trRule.minFvPct : t.minFvPct;
          const maxV = trRule ? trRule.maxFvPct : t.maxFvPct;
          const medV = trRule ? trRule.medianFvPct : t.medianFvPct;
          const wgtV = trRule ? trRule.weightedFvPct : t.weightedFvPct;
          const dispV = trRule ? trRule.dispersionBps : t.dispersionBps;

          const tdFunds = el(
            "td",
            "num",
            `${posN} ${posN === 1 ? "position" : "positions"} · ${markN} ${markN === 1 ? "mark" : "marks"}`
          );
          tdFunds.dataset.label = "Positions / Marks";
          tdFunds.title = `${posN} reported BDC positions; ${markN} normalized FV/par marks`;
          tr.appendChild(tdFunds);

          const tdFv = el("td", "num", fmtUsdM(obsFvVal));
          tdFv.dataset.label = "Observed FV";
          tr.appendChild(tdFv);

          const rangeStr = minV === maxV ? fmtPctVal(minV) : `${fmtPctVal(minV)}–${fmtPctVal(maxV)}`;
          const tdRange = el("td", "num", rangeStr);
          tdRange.dataset.label = "Min–Max FV/Par";
          tr.appendChild(tdRange);

          const tdMed = el("td", "num", fmtPctVal(medV));
          tdMed.dataset.label = "Unweighted Median FV/Par";
          tr.appendChild(tdMed);

          const tdWgt = el("td", "num", fmtPctVal(wgtV));
          tdWgt.dataset.label = "Weighted FV/Par";
          tr.appendChild(tdWgt);

          const tdDisp = el("td", "num");
          tdDisp.dataset.label = "Dispersion";
          const dispText =
            trRule && trRule.dispersionStatus === "insufficient_coverage"
              ? "Insufficient"
              : markN > 1 && dispV != null
                ? `${dispV} bps`
                : "n = 1";
          const dispBadge = dispV != null && dispV >= 100 ? "status-pending" : dispV != null && dispV > 0 ? "status-adopted" : "status-compliance";
          tdDisp.appendChild(el("span", `status-pill ${dispBadge}`, dispText));
          tr.appendChild(tdDisp);
        }

        const tdEv = el("td");
        tdEv.dataset.label = "Evidence";
        if (heldRule) {
          tdEv.appendChild(el("span", "calc-row-status", "Suppressed"));
        } else if (trRule) {
          const evWrap = el("div", "card-links");
          const cmpA = el(
            "a",
            "btn btn-primary btn-sm",
            `Compare ${trRule.eligibleFundCount} ${trRule.eligibleFundCount === 1 ? "mark" : "marks"}`
          );
          cmpA.href = buildMethodologyEvidenceHref(trRule, "eligible_marks");
          evWrap.appendChild(cmpA);
          if (trRule.excludedCount > 0) {
            const posA = el(
              "a",
              "btn btn-outline btn-sm",
              `View ${trRule.allObservedCount} positions`
            );
            posA.href = buildMethodologyEvidenceHref(trRule, "all_observed");
            evWrap.appendChild(posA);
          }
          tdEv.appendChild(evWrap);
        } else {
          const posParams = new URLSearchParams({
            mode: "bdc",
            view: "positions",
            borrower: t.borrower,
            tranche: t.tranche,
            period: currentPeriod,
          });
          const posA = el(
            "a",
            "btn btn-outline btn-sm",
            `View ${t.fundCount} ${t.fundCount === 1 ? "position" : "positions"}`
          );
          posA.href = `#exposure?${posParams.toString()}`;
          tdEv.appendChild(posA);
        }
        tr.appendChild(tdEv);

        tbody.appendChild(tr);
      }
    }
    tbl.appendChild(tbody);
    return tbl;
  };

  const renderAuditsAndOverlap = () => {
    const wrap = el("div", "bdc-dual-panel");
    countMeta.textContent = `${audits.length} accounting audits · ${overlap.length} same-corpus overlap & segregated items`;

    const h1 = el("h3", "open-data-subhead", "Footnote Accounting Normalization Audits (Apparent Distress vs. Normalized Marks)");
    h1.style.margin = "0.5rem 0 0.75rem";
    wrap.appendChild(h1);
    const tblA = el("table", "matrix-table credit-table comps-table");
    const thA = document.createElement("thead");
    const hrA = document.createElement("tr");
    hrA.append(
      el("th", "", "Fund & Tranche"),
      el("th", "", "Accounting Convention"),
      el("th", "num", "Naive FV/Par"),
      el("th", "", "Normalized Mark"),
      el("th", "", "Footnote Reconciliation"),
      el("th", "", "Filing")
    );
    thA.appendChild(hrA);
    tblA.appendChild(thA);
    const tbA = document.createElement("tbody");
    for (const a of audits) {
      const tr = el("tr", "credit-summary-row");
      const tdF = el("td");
      tdF.appendChild(el("strong", "", a.fund));
      tdF.appendChild(el("div", "calc-row-status", a.tranche));
      tr.appendChild(tdF);
      tr.appendChild(el("td", "", a.convention));
      const tdNaive = el("td", "num");
      tdNaive.appendChild(el("span", "status-pill status-pending", fmtPctVal(a.naiveFvParPct)));
      tr.appendChild(tdNaive);
      const tdNorm = el("td");
      tdNorm.appendChild(el("strong", "", a.normalizedMarkLabel));
      tr.appendChild(tdNorm);
      tr.appendChild(el("td", "", a.explanation));
      const tdL = el("td");
      tdL.appendChild(safeExternalLink(a.sourceUrl, `${a.fund} 10-Q ↗`, "btn btn-subtle btn-sm"));
      tr.appendChild(tdL);
      tbA.appendChild(tr);
    }
    tblA.appendChild(tbA);
    wrap.appendChild(tblA);

    const h2 = el("h3", "open-data-subhead", "Same-Corpus Pricing Overlap, EUR Debt & Segregated Equity");
    h2.style.margin = "1.5rem 0 0.75rem";
    wrap.appendChild(h2);
    const tblO = el("table", "matrix-table credit-table comps-table");
    const thO = document.createElement("thead");
    const hrO = document.createElement("tr");
    hrO.append(
      el("th", "", "Borrower / Asset"),
      el("th", "", "Fund Complex"),
      el("th", "", "Rate / MOIC"),
      el("th", "num", "Observed Size"),
      el("th", "", "Why Segregated / Overlap Significance"),
      el("th", "", "Filing")
    );
    thO.appendChild(hrO);
    tblO.appendChild(thO);
    const tbO = document.createElement("tbody");
    for (const o of overlap) {
      const tr = el("tr", "credit-summary-row");
      const tdB = el("td");
      tdB.appendChild(el("strong", "", o.borrower));
      tdB.appendChild(el("div", "calc-row-status", o.instrument));
      tr.appendChild(tdB);
      tr.appendChild(el("td", "", o.fund));
      tr.appendChild(el("td", "", o.rateLabel));
      tr.appendChild(el("td", "num", o.observedCommitOrFvM !== null ? fmtUsdM(o.observedCommitOrFvM) : "Not inline"));
      tr.appendChild(el("td", "", o.note));
      const tdL = el("td");
      tdL.appendChild(safeExternalLink(o.sourceUrl, `${o.fund} 10-Q ↗`, "btn btn-subtle btn-sm"));
      tr.appendChild(tdL);
      tbO.appendChild(tr);
    }
    tblO.appendChild(tbO);
    wrap.appendChild(tblO);

    return wrap;
  };

  const renderFundsTable = () => {
    const filtered = funds.filter((f) => matchesSearch([f.label, f.cik, f.docId, ...(f.borrowers || [])], searchQuery));
    countMeta.textContent = `Showing ${filtered.length} of ${funds.length} tracked SEC CIKs`;

    const tbl = el("table", "matrix-table credit-table comps-table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(
      el("th", "", "BDC / Private-Credit Fund"),
      el("th", "", "SEC CIK"),
      el("th", "", "Latest Audited Period"),
      el("th", "num", "USD Pos."),
      el("th", "num", "Observed FV"),
      el("th", "num", "Unfunded"),
      el("th", "", "Tracked Borrowers Held"),
      el("th", "", "Filing")
    );
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const f of filtered) {
      const tr = el("tr", "credit-summary-row");
      tr.appendChild(el("td", "", f.label));
      tr.appendChild(el("td", "", f.cik));
      tr.appendChild(el("td", "", `${f.latestForm} · ${f.latestPeriodEnd}`));
      tr.appendChild(el("td", "num", String(f.positionCount)));
      tr.appendChild(el("td", "num", fmtUsdM(f.observedFvM)));
      tr.appendChild(el("td", "num", fmtUsdM(f.observedUnfundedM)));
      tr.appendChild(el("td", "", (f.borrowers || []).join(", ")));
      const tdL = el("td");
      tdL.appendChild(safeExternalLink(f.sourceUrl, `${f.latestForm || "10-Q"} ↗`, "btn btn-subtle btn-sm"));
      tr.appendChild(tdL);
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    return tbl;
  };

  const renderBdcVisual = () => {
    bdcChartHost.replaceChildren();
    const byBorr = new Map();
    for (const p of positions) {
      const share = (Number(p.jvOwnershipPct) || 100) / 100;
      const fv = (Number(p.fvM) || 0) * share;
      const netUnf = Math.max(0, (Number(p.unfundedM) || 0) - (Number(p.unavailableUnfundedM) || 0)) * share;
      const cur = byBorr.get(p.borrower) || { key: p.borrower, label: p.borrower, fv: 0, unf: 0 };
      cur.fv += fv;
      cur.unf += netUnf;
      byBorr.set(p.borrower, cur);
    }
    const items = Array.from(byBorr.values())
      .sort((a, b) => b.fv + b.unf - (a.fv + a.unf))
      .map((x) => ({
        key: x.key,
        label: x.label,
        value: x.fv,
        secondaryValue: x.unf,
        valueLabel: `${fmtUsdM(x.fv)}${x.unf >= 0.5 ? ` + ${fmtUsdM(x.unf)}` : ""}`,
        tone: "accent",
        secondaryClass: "chart-bar-secondary",
      }));
    if (!items.length) return;

    const svg = renderHorizontalBarChart(items, {
      width: 780,
      leftPad: 138,
      rightPad: 162,
      rowHeight: 24,
      title: "Pro-rata funded fair value and net-available unfunded commitments by borrower",
      activeKey: activeBorrower === "all" ? null : activeBorrower,
      onSelect: (it) => {
        activeBorrower = activeBorrower === it.key ? "all" : it.key;
        activeTranche = "";
        clearBdcRuleFocus();
        borrowerSelect.value = activeBorrower;
        emitParams(false);
        renderTable();
      },
    });
    mountVisualStrip(bdcChartHost, {
      chartKey: "bdc-tape",
      title: "Pro-Rata Funded FV & Net-Available Unfunded by Borrower ($M)",
      legendNodes: [
        el("span", "legend-pill legend-compute", "Funded FV"),
        el("span", "legend-pill legend-secondary", "Net-Avail. Unfunded"),
        el("span", "visual-strip-hint", "Click any borrower to filter"),
      ],
      chartEl: svg,
    });
  };

  const renderTable = () => {
    lastFiltered = getFilteredPositions();
    const lastFilteredTranches = getFilteredTranches();
    const bdcEvidenceState = evaluateBdcEvidence(lastFiltered, lastFilteredTranches);
    renderFocusAndAlerts(bdcEvidenceState);
    renderBdcVisual();
    tableHost.replaceChildren();
    if (activeTab === "positions") {
      exportCsvBtn.textContent = `Export visible rows (${lastFiltered.length})`;
      const obsFv = lastFiltered.reduce((a, p) => a + (Number(p.fvM) || 0), 0);
      const proRataFv = lastFiltered.reduce(
        (a, p) => a + (Number(p.fvM) || 0) * ((Number(p.jvOwnershipPct) || 100) / 100),
        0
      );
      const fvLabel =
        Math.abs(obsFv - proRataFv) > 0.05
          ? `${fmtUsdM(obsFv)} observed FV · ${fmtUsdM(proRataFv)} pro-rata`
          : `${fmtUsdM(obsFv)} observed FV`;
      countMeta.textContent = `Showing ${lastFiltered.length} of ${positions.length} USD slices (${fvLabel})`;
      tableHost.appendChild(renderPositionsTable(lastFiltered, bdcEvidenceState));
    } else if (activeTab === "tranches") {
      exportCsvBtn.textContent = `Export visible rows (${lastFilteredTranches.length})`;
      tableHost.appendChild(renderTranchesTable());
    } else if (activeTab === "audits") {
      exportCsvBtn.textContent = `Export visible rows (${lastFiltered.length})`;
      tableHost.appendChild(renderAuditsAndOverlap());
    } else {
      exportCsvBtn.textContent = `Export visible rows (${funds.length})`;
      tableHost.appendChild(renderFundsTable());
    }
  };

  renderTable();

  // Scroll & focus specifically targeted BDC position row below pinned nav once chart & table render (QA retest #2)
  if (focusPositionId && activeTab === "positions") {
    const targetRowId = `bdc-pos-row-${focusPositionId}`;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const targetRow = document.getElementById(targetRowId);
        if (!targetRow) return;
        const navBottom =
          (document.getElementById("sub-nav")?.getBoundingClientRect().bottom ||
            document.querySelector(".primary-nav")?.getBoundingClientRect().bottom ||
            110) + 16;
        const rowRect = targetRow.getBoundingClientRect();
        const targetTop = Math.max(0, Math.round(window.scrollY + rowRect.top - navBottom));
        window.scrollTo({ top: targetTop, behavior: "auto" });
        if (!targetRow.hasAttribute("tabindex")) targetRow.tabIndex = -1;
        try {
          targetRow.focus({ preventScroll: true });
        } catch {
          // Ignore
        }
      })
    );
  }

  if (bdcDoc?.basisNote) {
    section.appendChild(el("p", "research-scope-note", `Basis & Limits: ${bdcDoc.basisNote}`));
  }

  return section;
}
