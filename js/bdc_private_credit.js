/**
 * Compute & Power RegWatch — Private-Credit BDC AI Infrastructure Debt Tape.
 * Grounded in 24 primary Q3 2026 BDC & credit fund Form 10-Q filings (Report 06 living dataset: data/bdc_private_credit.json).
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesSearch } from "./filters.js?v=20261223d";
import { triggerCsvDownload, triggerDownload } from "./csv.js?v=20261223d";
import { createShareButton } from "./share.js?v=20261223d";
import { renderHorizontalBarChart } from "./charts.js?v=20261223d";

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
  if (Math.abs(n) >= 1000) return `$${(n / 1000).toFixed(2)}B`;
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 1 })}M`;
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

export function renderBdcPrivateCreditView(bdcDoc, opts = {}) {
  const section = el("section", "matrix-section credit-tape-section bdc-credit-section");
  section.id = "bdc-credit-section";

  const positions = Array.isArray(bdcDoc && bdcDoc.positions) ? bdcDoc.positions : [];
  const tranches = Array.isArray(bdcDoc && bdcDoc.trancheSummary) ? bdcDoc.trancheSummary : [];
  const funds = Array.isArray(bdcDoc && bdcDoc.funds) ? bdcDoc.funds : [];
  const overlap = Array.isArray(bdcDoc && bdcDoc.sameCorpusOverlap) ? bdcDoc.sameCorpusOverlap : [];
  const audits = Array.isArray(bdcDoc && bdcDoc.accountingAudits) ? bdcDoc.accountingAudits : [];
  const alerts = Array.isArray(bdcDoc && bdcDoc.refreshAlerts) ? bdcDoc.refreshAlerts : [];
  const summary = (bdcDoc && bdcDoc.summary) || {};
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];

  const headRow = el("div", "calc-head-row");
  const headText = el("div");
  headText.appendChild(
    el("h2", "section-heading", "Private-Credit BDC AI Infrastructure Tape (Living Quarterly Tape)")
  );
  headText.appendChild(
    el(
      "p",
      "matrix-intro",
      `Observed USD debt slices across ${summary.borrowerCount || 8} AI data-center & neocloud borrowers in ${funds.length} Q3 2026 SEC Form 10-Qs (as of ${bdcDoc?.asOf || "2026-09-30"}). Tracks gross vs. pro-rata JV exposure, ASC 820 dispersion, accounting distortions, and quarterly roll-forward filings.`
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
        `Note: The Private-Credit BDC Tape tracks US SEC-reporting BDCs and credit funds (region filter ${selectedRegions.join(" + ")} does not exclude US SEC filings).`
      )
    );
  }

  // Reactive 4-card KPI strip
  const kpiGrid = el("div", "calc-kpi-grid credit-kpi-grid");
  section.appendChild(kpiGrid);

  // Interactive Stacked Bar Chart: Pro-Rata Funded FV + Net-Available Unfunded by Borrower
  const bdcChartHost = el("div", "visual-strip-card");
  bdcChartHost.id = "bdc-visual-chart";
  section.appendChild(bdcChartHost);

  const renderKpis = (filteredPos) => {
    kpiGrid.replaceChildren();
    const grossFv = filteredPos.reduce((a, p) => a + (Number(p.fvM) || 0), 0);
    const proRataFv = filteredPos.reduce((a, p) => a + (Number(p.fvM) || 0) * ((Number(p.jvOwnershipPct) || 100) / 100), 0);
    const grossUnf = filteredPos.reduce((a, p) => a + (Number(p.unfundedM) || 0), 0);
    const netProRataUnf = filteredPos.reduce((a, p) => {
      const avail = Math.max(0, (Number(p.unfundedM) || 0) - (Number(p.unavailableUnfundedM) || 0));
      return a + avail * ((Number(p.jvOwnershipPct) || 100) / 100);
    }, 0);
    const distinctFunds = new Set(filteredPos.map((p) => p.docId)).size;

    const addKpi = (label, val, sub) => {
      const card = el("article", "calc-kpi-card");
      card.appendChild(el("div", "calc-kpi-label", label));
      card.appendChild(el("div", "calc-kpi-val", val));
      card.appendChild(el("div", "calc-kpi-sub", sub));
      kpiGrid.appendChild(card);
    };

    addKpi(
      "Filtered Fair Value (Gross / Pro-Rata)",
      `${fmtUsdM(grossFv)} / ${fmtUsdM(proRataFv)}`,
      `${filteredPos.length} of ${positions.length} USD slices · ${distinctFunds} funds (75% BCRED / 80% FBCC JVs)`
    );
    addKpi(
      "Net-Avail. Unfunded (Pro-Rata)",
      fmtUsdM(netProRataUnf),
      `${fmtUsdM(grossUnf)} gross unfunded · excludes $11.9M covenant-unavailable Apollo QTS Ram`
    );
    addKpi(
      "CoreWeave Mark Dispersion",
      `${summary.ccac4DispersionBps || 401} / ${summary.ddtlVvDispersionBps || 143} bps`,
      `Level 3 CCAC IV vs. non-L3 DDTL V-V · GECC gap ${summary.geccGapMinPts || 15.55}–${summary.geccGapMaxPts || 17.9} pts`
    );
    addKpi(
      "Quarterly SEC Roll-Forward",
      `${funds.length} CIKs (${bdcDoc?.asOf || "2026-09-30"})`,
      alerts.length
        ? `${alerts.length} newer 10-Q/10-K roll-forward alert(s) queued for Stage 1 audit`
        : "0 newer 10-Q/10-K periods filed since Q3 2026 baseline"
    );
  };

  let activeTab = "positions"; // "positions" | "tranches" | "audits" | "funds"
  let activeBorrower = "all";
  let searchQuery = "";
  let sortState = { col: "fvM", dir: "desc" };
  let lastFiltered = positions;

  // Toolbar: Sub-view switcher + Borrower filter + Search + Exports
  const wbBar = el("div", "workbench-toolbar comps-toolbar");

  const viewGroup = el("div", "segmented-toggle");
  viewGroup.setAttribute("role", "group");
  viewGroup.setAttribute("aria-label", "Select private-credit BDC tape view");
  const viewBtns = [];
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
      for (const btn of viewBtns) {
        const on = btn.dataset.bdcView === activeTab;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      }
      borrowerSelect.style.display = activeTab === "positions" || activeTab === "tranches" ? "" : "none";
      renderTable();
    });
    viewBtns.push(b);
    viewGroup.appendChild(b);
  }

  const borrowerSelect = document.createElement("select");
  borrowerSelect.id = "bdc-borrower-filter";
  borrowerSelect.className = "filter-select";
  borrowerSelect.setAttribute("aria-label", "Filter private-credit tape by borrower");
  const borrowerNames = Array.from(new Set(positions.map((p) => p.borrower))).sort();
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
  borrowerSelect.addEventListener("change", () => {
    activeBorrower = borrowerSelect.value;
    renderTable();
  });

  const sLbl = el("label", "sr-only", "Search private-credit BDC positions");
  sLbl.htmlFor = "bdc-search-input";
  const sInp = document.createElement("input");
  sInp.id = "bdc-search-input";
  sInp.type = "search";
  sInp.className = "workbench-search";
  sInp.placeholder = "Search fund, borrower, SPV, Level 3, SOFR…";
  sInp.autocomplete = "off";
  sInp.addEventListener("input", () => {
    searchQuery = sInp.value;
    renderTable();
  });

  const rightBox = el("div", "workbench-toolbar-right");
  const countMeta = el("span", "exposure-lens-meta");
  countMeta.id = "bdc-count-meta";

  const exportCsvBtn = el("button", "btn btn-outline btn-sm", "Export CSV");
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
        "fundCount",
        "observedFvM",
        "observedUnfundedM",
        "minFvPct",
        "maxFvPct",
        "weightedFvPct",
        "dispersionBps",
      ];
      const rows = tranches.map((t) => [
        t.tranche,
        t.borrower,
        t.label,
        t.rateLabel,
        t.maturityLabel,
        t.asc820Summary,
        t.fundCount,
        t.observedFvM,
        t.observedUnfundedM,
        t.minFvPct ?? "",
        t.maxFvPct ?? "",
        t.weightedFvPct ?? "",
        t.dispersionBps,
      ]);
      triggerCsvDownload(headers, rows, `regwatch-bdc-tranche-dispersion-${today}.csv`);
      return;
    }
    if (activeTab === "funds") {
      const headers = ["label", "cik", "latestForm", "latestPeriodEnd", "positionCount", "observedFvM", "observedUnfundedM", "borrowers", "sourceUrl"];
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
      asOf: bdcDoc?.asOf || "2026-09-30",
      basisNote: bdcDoc?.basisNote || "",
      summary,
      positions: lastFiltered,
      trancheSummary: tranches,
      sameCorpusOverlap: overlap,
      accountingAudits: audits,
      funds,
    };
    triggerDownload(JSON.stringify(payload, null, 2), `regwatch-bdc-private-credit-${today}.json`, "application/json");
  });

  rightBox.append(countMeta, exportCsvBtn, exportJsonBtn);
  wbBar.append(viewGroup, borrowerSelect, sLbl, sInp, rightBox);
  section.appendChild(wbBar);

  const tableHost = el("div", "table-wrap");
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
    btn.append(arrow);
    btn.addEventListener("click", () => {
      if (sortState.col === colKey) {
        sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
      } else {
        sortState = { col: colKey, dir: isNum ? "desc" : "asc" };
      }
      renderTable();
    });
    th.appendChild(btn);
    return th;
  };

  const getFilteredPositions = () => {
    const matched = positions.filter((p) => {
      if (activeBorrower !== "all" && p.borrower !== activeBorrower) return false;
      return matchesSearch(
        [p.fund, p.fundLabel, p.borrower, p.tranche, p.spv, p.tierLabel, p.seniority, p.asc820, p.maturity],
        searchQuery
      );
    });
    const mult = sortState.dir === "asc" ? 1 : -1;
    matched.sort((a, b) => {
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

  const renderPositionsTable = (rows) => {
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
      el("th", "", "Filing")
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
        const tr = el("tr", "credit-summary-row");

        const tdFund = el("td");
        tdFund.appendChild(el("strong", "", p.fund));
        if (p.vehicle === "unconsolidated_jv") {
          tdFund.appendChild(el("div", "calc-row-status", `${p.jvOwnershipPct}% JV slice`));
        } else {
          tdFund.appendChild(el("div", "calc-row-status", p.fundLabel));
        }
        tr.appendChild(tdFund);

        const tdBorr = el("td");
        tdBorr.appendChild(el("strong", "", p.borrower));
        tdBorr.appendChild(el("div", "calc-row-status", `${p.spv} · ${p.seniority}`));
        tr.appendChild(tdBorr);

        const tdRate = el("td");
        tdRate.appendChild(el("span", "", fmtRate(p)));
        tdRate.appendChild(el("div", "calc-row-status", p.tierLabel));
        tr.appendChild(tdRate);

        tr.appendChild(el("td", "", p.maturity || "—"));

        const tdAsc = el("td");
        tdAsc.appendChild(el("span", `status-pill ${ascBadgeClass(p.asc820)}`, fmtAscLabel(p.asc820)));
        tr.appendChild(tdAsc);

        const tdFv = el("td", "num");
        tdFv.appendChild(el("strong", "", fmtUsdM(p.fvM)));
        if (p.nineMoParChangePct !== null && p.nineMoParChangePct !== undefined) {
          const sign = p.nineMoParChangePct > 0 ? "+" : "";
          tdFv.appendChild(el("div", "calc-row-status", `9M par: ${sign}${p.nineMoParChangePct.toFixed(1)}%`));
        }
        tr.appendChild(tdFv);

        const tdUnf = el("td", "num");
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
        tdFvPar.appendChild(el("strong", "", p.fvPctFundedPar !== null ? fmtPctVal(p.fvPctFundedPar) : "Excl.*"));
        tr.appendChild(tdFvPar);

        tr.appendChild(el("td", "num", fmtPctVal(p.fvPctCost)));

        const tdLink = el("td");
        tdLink.appendChild(safeExternalLink(p.sourceUrl, "10-Q ↗", "btn btn-subtle btn-sm"));
        tr.appendChild(tdLink);

        tbody.appendChild(tr);
      }
    }
    tbl.appendChild(tbody);
    return tbl;
  };

  const renderTranchesTable = () => {
    const filtered = tranches.filter((t) => {
      if (activeBorrower !== "all" && t.borrower !== activeBorrower) return false;
      return matchesSearch([t.borrower, t.label, t.tranche, t.rateLabel, t.asc820Summary], searchQuery);
    });
    filtered.sort((a, b) => (b.dispersionBps - a.dispersionBps) || (b.observedFvM - a.observedFvM));
    countMeta.textContent = `Showing ${filtered.length} of ${tranches.length} tranches`;

    const tbl = el("table", "matrix-table credit-table comps-table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.append(
      el("th", "", "Tranche"),
      el("th", "", "Borrower"),
      el("th", "", "Rate / Spread"),
      el("th", "", "ASC 820"),
      el("th", "num", "Funds"),
      el("th", "num", "Observed FV"),
      el("th", "num", "Unfunded"),
      el("th", "num", "Min–Max FV/Par"),
      el("th", "num", "Weighted FV/Par"),
      el("th", "num", "Dispersion")
    );
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const t of filtered) {
      const tr = el("tr", "credit-summary-row");
      const tdLbl = el("td");
      tdLbl.appendChild(el("strong", "", t.label));
      tdLbl.appendChild(el("div", "calc-row-status", `Maturity: ${t.maturityLabel}`));
      tr.appendChild(tdLbl);
      tr.appendChild(el("td", "", t.borrower));
      tr.appendChild(el("td", "", t.rateLabel));
      tr.appendChild(el("td", "", t.asc820Summary));
      tr.appendChild(el("td", "num", `${t.fundCount} (${t.normalizedMarkCount})`));
      tr.appendChild(el("td", "num", fmtUsdM(t.observedFvM)));
      tr.appendChild(el("td", "num", fmtUsdM(t.observedUnfundedM)));
      const rangeStr = t.minFvPct === t.maxFvPct ? fmtPctVal(t.minFvPct) : `${fmtPctVal(t.minFvPct)}–${fmtPctVal(t.maxFvPct)}`;
      tr.appendChild(el("td", "num", rangeStr));
      tr.appendChild(el("td", "num", fmtPctVal(t.weightedFvPct)));

      const tdDisp = el("td", "num");
      const dispBadge = t.dispersionBps >= 100 ? "status-pending" : (t.dispersionBps > 0 ? "status-adopted" : "status-compliance");
      tdDisp.appendChild(el("span", `status-pill ${dispBadge}`, t.fundCount > 1 ? `${t.dispersionBps} bps` : "n = 1"));
      tr.appendChild(tdDisp);
      tbody.appendChild(tr);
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
      tdL.appendChild(safeExternalLink(a.sourceUrl, "10-Q ↗", "btn btn-subtle btn-sm"));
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
      tdL.appendChild(safeExternalLink(o.sourceUrl, "10-Q ↗", "btn btn-subtle btn-sm"));
      tr.appendChild(tdL);
      tbO.appendChild(tr);
    }
    tblO.appendChild(tbO);
    wrap.appendChild(tblO);

    return wrap;
  };

  const renderFundsTable = () => {
    const filtered = funds.filter((f) =>
      matchesSearch([f.label, f.cik, f.docId, ...(f.borrowers || [])], searchQuery)
    );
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
      tdL.appendChild(safeExternalLink(f.sourceUrl, "10-Q ↗", "btn btn-subtle btn-sm"));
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

    const head = el("div", "visual-strip-head");
    head.appendChild(el("h3", "visual-strip-title", "Pro-Rata Funded FV & Net-Available Unfunded by Borrower ($M)"));
    const legend = el("div", "visual-strip-legend");
    legend.append(
      el("span", "legend-pill legend-compute", "Funded FV"),
      el("span", "legend-pill legend-secondary", "Net-Avail. Unfunded"),
      el("span", "visual-strip-hint", "Click any borrower to filter")
    );
    head.appendChild(legend);
    bdcChartHost.appendChild(head);

    bdcChartHost.appendChild(
      renderHorizontalBarChart(items, {
        width: 740,
        leftPad: 130,
        rightPad: 138,
        rowHeight: 28,
        title: "Pro-rata funded fair value and net-available unfunded commitments by borrower",
        activeKey: activeBorrower === "all" ? null : activeBorrower,
        onSelect: (it) => {
          activeBorrower = activeBorrower === it.key ? "all" : it.key;
          borrowerSelect.value = activeBorrower;
          renderTable();
        },
      })
    );
  };

  const renderTable = () => {
    renderBdcVisual();
    lastFiltered = getFilteredPositions();
    renderKpis(lastFiltered);
    tableHost.replaceChildren();
    if (activeTab === "positions") {
      countMeta.textContent = `Showing ${lastFiltered.length} of ${positions.length} USD slices`;
      tableHost.appendChild(renderPositionsTable(lastFiltered));
    } else if (activeTab === "tranches") {
      tableHost.appendChild(renderTranchesTable());
    } else if (activeTab === "audits") {
      tableHost.appendChild(renderAuditsAndOverlap());
    } else {
      tableHost.appendChild(renderFundsTable());
    }
  };

  renderTable();

  if (bdcDoc?.basisNote) {
    section.appendChild(el("p", "research-scope-note", `Basis & Limits: ${bdcDoc.basisNote}`));
  }

  return section;
}
