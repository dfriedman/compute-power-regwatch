/**
 * Compute & Power RegWatch — Live 9-Issuer Data-Center Consolidated Debt, Bank Revolvers & 2026 Bridge Comps.
 * Grounded in primary SEC EDGAR 10-Q / 8-K filings (Report 04 living dataset: data/dc_loans_comps.json).
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesSearch } from "./filters.js?v=20261231f";
import { triggerCsvDownload, triggerDownload } from "./csv.js?v=20261231f";
import { createShareButton } from "./share.js?v=20261231f";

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
  const n = Number(val);
  if (!Number.isFinite(n) || n === 0) return "$0";
  if (Math.abs(n) >= 1000) return `$${(n / 1000).toFixed(2)}B`;
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 1 })}M`;
}

function fmtPct(num, den) {
  const n = Number(num) || 0;
  const d = Number(den) || 0;
  if (d <= 0) return "0.0%";
  return `${((n / d) * 100).toFixed(1)}%`;
}

function cohortBadgeClass(cohort) {
  if (cohort === "IG REIT") return "status-adopted";
  if (cohort === "HY REIT") return "status-compliance";
  return "status-pending";
}

export function renderDcLoansCompsView(compsDoc, opts = {}) {
  const section = el("section", "matrix-section credit-tape-section dc-comps-section");
  section.id = "dc-comps-section";

  const issuers = Array.isArray(compsDoc && compsDoc.issuers) ? compsDoc.issuers : [];
  const bridges = Array.isArray(compsDoc && compsDoc.bridges2026) ? compsDoc.bridges2026 : [];
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];

  const headRow = el("div", "calc-head-row");
  const headText = el("div");
  headText.appendChild(
    el("h2", "section-heading", "Public Data-Center Debt, Bank Revolvers & 2026 Bridges")
  );
  headText.appendChild(
    el(
      "p",
      "matrix-intro",
      `Quarterly SEC Form 10-Q/8-K comparison of consolidated gross debt, bank revolver L/C engines, and 364-day bridge financings across ${issuers.length} public data-center issuers (as of ${compsDoc?.asOf || "2026-09-30"}; APLD Aug 31).`
    )
  );
  headRow.appendChild(headText);

  const headActions = el("div", "calc-head-actions");
  const modelLink = el("a", "btn btn-primary btn-sm", "Open L/C Squeeze Model →");
  modelLink.href = "#exposure?mode=shell_model";
  headActions.appendChild(modelLink);
  if (compsDoc?.reportPath && !String(compsDoc.reportPath).includes("://")) {
    const repLink = el("a", "btn btn-outline btn-sm", "Read Report 04 →");
    repLink.href = compsDoc.reportPath;
    headActions.appendChild(repLink);
  }
  headActions.appendChild(
    createShareButton({
      label: "Share comps",
      className: "btn btn-outline btn-sm share-trigger-btn",
      ariaLabel: "Share comps: Public Data-Center Issuer Comps",
      getShareData: () => ({
        url: window.location.href,
        title: "Public Data-Center Debt & Bank Revolver Comps — Compute & Power RegWatch",
        text: `Consolidated gross debt, bank revolvers, and 2026 bridges across ${issuers.length} public data-center issuers on Compute & Power RegWatch`,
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
        `Scope: SEC EDGAR issuer comps track US-listed data-center REITs and HPC developers. Your ${selectedRegions.join(" + ")} geography filter is preserved for geographically scoped views.`
      )
    );
  }

  const initP = opts.initialParams || {};
  const validTabs = new Set(["stack", "revolvers", "bridges"]);
  let activeTab = validTabs.has(initP.tab) ? initP.tab : "stack";
  const validCohorts = new Set(["all", "REIT", "HPC Developer"]);
  let activeCohort = validCohorts.has(initP.cohort) ? initP.cohort : "all";
  let focusedIssuer = String(initP.issuer || "").trim().toUpperCase();
  let focusedFacilityId = String(initP.facility || "").trim();
  let focusedIssuers = Array.isArray(initP.issuers)
    ? initP.issuers.map((x) => String(x).trim().toUpperCase()).filter(Boolean)
    : typeof initP.issuers === "string" && initP.issuers.trim()
      ? initP.issuers.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean)
      : [];
  let searchQuery = String(initP.q || "");
  const validSortCols = new Set([
    "ticker",
    "cohort",
    "grossTotalDebtM",
    "unsecuredNotesM",
    "spvProjectBondsM",
    "singleSiteDcLoansM",
    "convertiblesM",
    "revolverCommitM",
    "q3LcsM",
  ]);
  let sortState = {
    col: validSortCols.has(initP.sort) ? initP.sort : "grossTotalDebtM",
    dir: initP.dir === "asc" ? "asc" : "desc",
  };
  let lastFiltered = issuers;

  const emitParams = (replaceOnly = false) => {
    if (typeof opts.onParamsChange === "function") {
      opts.onParamsChange(
        {
          tab: activeTab !== "stack" ? activeTab : "",
          cohort: activeCohort !== "all" ? activeCohort : "",
          issuer: focusedIssuer || "",
          issuers: focusedIssuers.length ? focusedIssuers.join(",") : "",
          facility: activeTab === "bridges" && focusedFacilityId ? focusedFacilityId : "",
          q: searchQuery.trim(),
          sort: sortState.col !== "grossTotalDebtM" ? sortState.col : "",
          dir: sortState.col !== "grossTotalDebtM" || sortState.dir !== "desc" ? sortState.dir : "",
        },
        { replace: replaceOnly }
      );
    }
  };

  const alertHost = el("div", "comps-alert-host");
  const focusHost = el("div", "comps-focus-host");
  section.append(alertHost, focusHost);

  // View Switcher + Cohort + Search + Export Toolbar
  const wbBar = el("div", "workbench-toolbar comps-toolbar");

  const viewGroup = el("div", "segmented-toggle");
  viewGroup.setAttribute("role", "group");
  viewGroup.setAttribute("aria-label", "Select issuer comp view");
  const viewBtns = [];
  for (const [vid, vlabel] of [
    ["stack", "Capital Stack"],
    ["revolvers", "Revolvers & L/Cs"],
    ["bridges", `2026 Bridges (${bridges.length})`],
  ]) {
    const b = el("button", `segmented-btn${activeTab === vid ? " active" : ""}`, vlabel);
    b.type = "button";
    b.dataset.compsView = vid;
    b.setAttribute("aria-pressed", activeTab === vid ? "true" : "false");
    b.addEventListener("click", () => {
      activeTab = vid;
      for (const btn of viewBtns) {
        const on = btn.dataset.compsView === activeTab;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      }
      emitParams(false);
      renderTable();
    });
    viewBtns.push(b);
    viewGroup.appendChild(b);
  }

  const cohortGroup = el("div", "segmented-toggle");
  cohortGroup.setAttribute("role", "group");
  cohortGroup.setAttribute("aria-label", "Filter issuers by cohort");
  const cohortBtns = [];
  const reitCount = issuers.filter((i) => String(i.cohort).includes("REIT")).length;
  const devCount = issuers.filter((i) => i.cohort === "HPC Developer").length;
  for (const [cid, clabel] of [
    ["all", `All (${issuers.length})`],
    ["REIT", `REITs (${reitCount})`],
    ["HPC Developer", `HPC Devs (${devCount})`],
  ]) {
    const b = el("button", `segmented-btn${activeCohort === cid ? " active" : ""}`, clabel);
    b.type = "button";
    b.dataset.compsCohort = cid;
    b.setAttribute("aria-pressed", activeCohort === cid ? "true" : "false");
    b.addEventListener("click", () => {
      activeCohort = cid;
      focusedIssuer = "";
      focusedIssuers = [];
      for (const btn of cohortBtns) {
        const on = btn.dataset.compsCohort === activeCohort;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      }
      emitParams(false);
      renderTable();
    });
    cohortBtns.push(b);
    cohortGroup.appendChild(b);
  }

  const sLbl = el("label", "sr-only", "Filter these data-center issuer comps");
  sLbl.htmlFor = "comps-search-input";
  const sInp = document.createElement("input");
  sInp.id = "comps-search-input";
  sInp.type = "search";
  sInp.className = "workbench-search";
  sInp.placeholder = "Filter these issuers (ticker, covenant, SOFR, ERCOT…)";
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
  countMeta.id = "comps-count-meta";

  const exportCsvBtn = el("button", "btn btn-outline btn-sm", "Export CSV");
  exportCsvBtn.type = "button";
  exportCsvBtn.id = "export-comps-csv-btn";
  exportCsvBtn.addEventListener("click", () => {
    const today = new Date().toISOString().slice(0, 10);
    if (activeTab === "bridges") {
      const headers = [
        "ticker",
        "issuer",
        "facility",
        "closeDate",
        "commitmentM",
        "peakDrawnM",
        "spreadLabel",
        "extinguishmentLossM",
        "parentSupport",
        "status",
        "takeoutSource",
        "sourceUrl",
      ];
      const rows = bridges.map((b) => [
        b.ticker,
        b.issuer,
        b.facility,
        b.closeDate,
        b.commitmentM ?? "",
        b.peakDrawnM ?? "",
        b.spreadLabel,
        b.extinguishmentLossM ?? "",
        b.parentSupport,
        b.status,
        b.takeoutSource,
        b.sourceUrl,
      ]);
      triggerCsvDownload(headers, rows, `regwatch-dc-2026-bridges-${today}.csv`);
      return;
    }
    const headers = [
      "ticker",
      "issuer",
      "cohort",
      "periodEnd",
      "filingDate",
      "grossTotalDebtM",
      "unsecuredNotesM",
      "spvProjectBondsM",
      "singleSiteDcLoansM",
      "corpBankLoansRevDrawnM",
      "convertiblesM",
      "securedOtherM",
      "revolverCommitM",
      "revolverLcCapacityM",
      "revolverSecurity",
      "revolverSpreadLabel",
      "revolverInitSpreadBps",
      "q3CashDrawnM",
      "q3LcsM",
      "separateCashCollatLcsM",
      "marketCapGateM",
      "keyCovenant",
      "jvNote",
      "sourceUrl",
    ];
    const rows = lastFiltered.map((r) => [
      r.ticker,
      r.issuer,
      r.cohort,
      r.periodEnd,
      r.filingDate,
      r.grossTotalDebtM,
      r.unsecuredNotesM,
      r.spvProjectBondsM,
      r.singleSiteDcLoansM,
      r.corpBankLoansRevDrawnM,
      r.convertiblesM,
      r.securedOtherM,
      r.revolverCommitM,
      r.revolverLcCapacityM ?? "",
      r.revolverSecurity,
      r.revolverSpreadLabel,
      r.revolverInitSpreadBps ?? "",
      r.q3CashDrawnM,
      r.q3LcsM,
      r.separateCashCollatLcsM,
      r.marketCapGateM ?? "",
      r.keyCovenant,
      r.jvNote,
      r.sourceUrl,
    ]);
    triggerCsvDownload(headers, rows, `regwatch-dc-issuer-comps-${today}.csv`);
  });

  const exportJsonBtn = el("button", "btn btn-outline btn-sm", "Export JSON");
  exportJsonBtn.type = "button";
  exportJsonBtn.id = "export-comps-json-btn";
  exportJsonBtn.addEventListener("click", () => {
    const today = new Date().toISOString().slice(0, 10);
    const payload = {
      source: "Compute & Power RegWatch (https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=comps)",
      exportedAt: new Date().toISOString(),
      asOf: compsDoc?.asOf || "2026-09-30",
      basisNote: compsDoc?.basisNote || "",
      issuers: lastFiltered,
      bridges2026: bridges,
    };
    triggerDownload(JSON.stringify(payload, null, 2), `regwatch-dc-issuer-comps-${today}.json`, "application/json");
  });

  rightBox.append(countMeta, exportCsvBtn, exportJsonBtn);
  wbBar.append(viewGroup, cohortGroup, sLbl, sInp, rightBox);
  section.appendChild(wbBar);

  const tableHost = el("div", "table-wrap");
  tableHost.setAttribute("tabindex", "0");
  section.appendChild(tableHost);

  const filterIssuers = () => {
    const validFocused = focusedIssuer && issuers.some((i) => String(i.ticker || "").toUpperCase() === focusedIssuer);
    const multiSet = focusedIssuers.length ? new Set(focusedIssuers) : null;
    const matched = issuers.filter((r) => {
      const tk = String(r.ticker || "").toUpperCase();
      if (validFocused && tk !== focusedIssuer) return false;
      if (multiSet && !multiSet.has(tk)) return false;
      if (activeCohort === "REIT" && !String(r.cohort).includes("REIT")) return false;
      if (activeCohort === "HPC Developer" && r.cohort !== "HPC Developer") return false;
      return matchesSearch(
        [
          r.ticker,
          r.issuer,
          r.cohort,
          r.revolverSecurity,
          r.revolverSpreadLabel,
          r.keyCovenant,
          r.jvNote,
          ...(r.gridRegions || []),
        ],
        searchQuery
      );
    });
    const mult = sortState.dir === "asc" ? 1 : -1;
    matched.sort((a, b) => {
      const col = sortState.col;
      if (col === "ticker" || col === "cohort") {
        return String(a[col] || "").localeCompare(String(b[col] || "")) * mult;
      }
      return ((Number(a[col]) || 0) - (Number(b[col]) || 0)) * mult;
    });
    return matched;
  };

  const makeSortTh = (label, colKey) => {
    const th = el("th");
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
      if (sortState.col === colKey) sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
      else sortState = { col: colKey, dir: colKey === "ticker" || colKey === "cohort" ? "asc" : "desc" };
      emitParams(false);
      renderTable();
    });
    th.appendChild(btn);
    return th;
  };

  const renderFocusAndAlerts = () => {
    alertHost.replaceChildren();
    focusHost.replaceChildren();
    if (activeTab === "bridges" && focusedFacilityId) {
      const matchedFac = bridges.find((b) => String(b.facilityId || "") === focusedFacilityId);
      if (!matchedFac) {
        const alert = el("div", "banner banner-amber");
        alert.id = "comps-missing-alert";
        alert.setAttribute("role", "alert");
        alert.appendChild(el("span", "", `Bridge facility "${focusedFacilityId}" is not in the 2026 Bridges table.`));
        const clr = el("button", "btn btn-outline btn-sm", "Show all 2026 bridges");
        clr.type = "button";
        clr.addEventListener("click", () => {
          focusedFacilityId = "";
          focusedIssuer = "";
          emitParams(false);
          renderTable();
        });
        alert.appendChild(clr);
        alertHost.appendChild(alert);
        return;
      }
      const bar = el("div", "evidence-focus-bar");
      bar.id = "comps-focus-bar";
      bar.dataset.verifiedFacilityId = matchedFac.facilityId;
      const info = el("div", "evidence-focus-info");
      info.appendChild(el("strong", "", `Focused bridge: ${matchedFac.ticker} — ${matchedFac.facility} (${matchedFac.facilityId})`));
      info.appendChild(
        el(
          "span",
          "evidence-focus-meta",
          `Closed ${matchedFac.closeDate} · Matures ${matchedFac.maturityDate || "—"} · ${matchedFac.status}`
        )
      );
      const actions = el("div", "evidence-focus-actions");
      actions.appendChild(safeExternalLink(matchedFac.sourceUrl, "Opening 8-K ↗", "btn btn-outline btn-sm"));
      if (matchedFac.latestSourceUrl && matchedFac.latestSourceUrl !== matchedFac.sourceUrl) {
        actions.appendChild(safeExternalLink(matchedFac.latestSourceUrl, "Latest 8-K ↗", "btn btn-outline btn-sm"));
      }
      const clr = el("button", "btn btn-subtle btn-sm", "Show all bridges ×");
      clr.type = "button";
      clr.addEventListener("click", () => {
        focusedFacilityId = "";
        focusedIssuer = "";
        emitParams(false);
        renderTable();
      });
      actions.appendChild(clr);
      bar.append(info, actions);
      focusHost.appendChild(bar);
      return;
    }
    if (focusedIssuer) {
      const existsInIssuers = issuers.some((i) => String(i.ticker || "").toUpperCase() === focusedIssuer);
      const existsInBridges = bridges.some((b) => String(b.ticker || "").toUpperCase() === focusedIssuer);
      if ((activeTab === "bridges" && !existsInBridges) || (activeTab !== "bridges" && !existsInIssuers)) {
        const alert = el("div", "banner banner-amber");
        alert.id = "comps-missing-alert";
        alert.setAttribute("role", "alert");
        alert.appendChild(el("span", "", `Issuer "${focusedIssuer}" is not in this ${activeTab} table.`));
        const clr = el("button", "btn btn-outline btn-sm", "Show all issuers");
        clr.type = "button";
        clr.addEventListener("click", () => {
          focusedIssuer = "";
          emitParams(false);
          renderTable();
        });
        alert.appendChild(clr);
        alertHost.appendChild(alert);
        return;
      }
      const bar = el("div", "evidence-focus-bar");
      bar.id = "comps-focus-bar";
      const info = el("div", "evidence-focus-info");
      info.appendChild(el("strong", "", `Focused issuer: ${focusedIssuer}`));
      const actions = el("div", "evidence-focus-actions");
      const modelA = el("a", "btn btn-outline btn-sm", `Model ${focusedIssuer} L/C squeeze`);
      modelA.href = `#exposure?mode=shell_model&issuer=${encodeURIComponent(focusedIssuer)}`;
      const clr = el("button", "btn btn-subtle btn-sm", "Show all 9 issuers ×");
      clr.type = "button";
      clr.addEventListener("click", () => {
        focusedIssuer = "";
        emitParams(false);
        renderTable();
      });
      actions.append(modelA, clr);
      bar.append(info, actions);
      focusHost.appendChild(bar);
    } else if (focusedIssuers.length) {
      const bar = el("div", "evidence-focus-bar");
      bar.id = "comps-focus-bar";
      const info = el("div", "evidence-focus-info");
      info.appendChild(el("strong", "", `Focused issuers: ${focusedIssuers.join(", ")}`));
      const clr = el("button", "btn btn-subtle btn-sm", "Show all ×");
      clr.type = "button";
      clr.addEventListener("click", () => {
        focusedIssuers = [];
        emitParams(false);
        renderTable();
      });
      bar.append(info, clr);
      focusHost.appendChild(bar);
    }
  };

  const renderTable = () => {
    renderFocusAndAlerts();
    tableHost.replaceChildren();
    lastFiltered = filterIssuers();

    const tbl = el("table", "matrix-table credit-table comps-table");
    tbl.id = "dc-comps-table";
    const thead = el("thead");
    const hr = el("tr");
    const tbody = el("tbody");

    if (activeTab === "bridges") {
      const multiSet = focusedIssuers.length ? new Set(focusedIssuers) : null;
      const validFocusFac = focusedFacilityId && bridges.some((b) => String(b.facilityId || "") === focusedFacilityId);
      const validFocusBridge = focusedIssuer && bridges.some((b) => String(b.ticker || "").toUpperCase() === focusedIssuer);
      const matchedBridges = bridges.filter((b) => {
        const tk = String(b.ticker || "").toUpperCase();
        if (validFocusFac && String(b.facilityId || "") !== focusedFacilityId) return false;
        if (!validFocusFac && validFocusBridge && tk !== focusedIssuer) return false;
        if (multiSet && !multiSet.has(tk)) return false;
        return matchesSearch([b.facilityId, b.ticker, b.issuer, b.facility, b.spreadLabel, b.parentSupport, b.status, b.takeoutSource], searchQuery);
      });
      countMeta.textContent = `${matchedBridges.length} of ${bridges.length} 2026 bridge facilities`;
      hr.append(
        el("th", "", "Issuer"),
        el("th", "", "Facility & Close Date"),
        el("th", "", "Commit / Peak Drawn"),
        el("th", "", "Spread"),
        el("th", "", "Parent Support"),
        el("th", "", "Status & Takeout"),
        el("th", "", "Filing")
      );
      thead.appendChild(hr);
      for (const b of matchedBridges) {
        const isFocusedRow = Boolean(validFocusFac && String(b.facilityId || "") === focusedFacilityId);
        const tr = el("tr", `credit-summary-row${isFocusedRow ? " highlight-row" : ""}`);
        if (b.facilityId) tr.dataset.facilityId = b.facilityId;
        const tdIss = el("td");
        tdIss.append(el("strong", "", b.ticker), el("div", "calc-row-status", b.issuer));
        const tdFac = el("td");
        tdFac.append(el("div", "", b.facility), el("div", "calc-row-status", `Closed ${b.closeDate}`));
        const tdAmt = el("td");
        const commitStr = b.commitmentM ? fmtUsdM(b.commitmentM) : "n/d";
        tdAmt.append(el("strong", "", fmtUsdM(b.peakDrawnM)), el("div", "calc-row-status", `Commit: ${commitStr}`));
        const tdSpr = el("td");
        tdSpr.append(
          el("div", "", b.spreadLabel),
          b.extinguishmentLossM ? el("div", "calc-row-status", `Exting. loss: ${fmtUsdM(b.extinguishmentLossM)}`) : el("span", "", "")
        );
        const tdPar = el("td", "", b.parentSupport);
        const tdSt = el("td");
        tdSt.append(el("div", "", b.status), el("div", "calc-row-status", b.takeoutSource));
        const tdSrc = el("td");
        const srcWrap = el("div", "credit-action-cell");
        srcWrap.appendChild(safeExternalLink(b.sourceUrl, "SEC ↗", "btn btn-subtle btn-sm"));
        if (b.latestSourceUrl && b.latestSourceUrl !== b.sourceUrl) {
          srcWrap.appendChild(safeExternalLink(b.latestSourceUrl, "Latest 8-K ↗", "btn btn-subtle btn-sm"));
        }
        if (b.extinguishmentSourceUrl && b.extinguishmentSourceUrl !== b.sourceUrl) {
          srcWrap.appendChild(safeExternalLink(b.extinguishmentSourceUrl, "Exting. 10-Q ↗", "btn btn-subtle btn-sm"));
        }
        tdSrc.appendChild(srcWrap);
        tr.append(tdIss, tdFac, tdAmt, tdSpr, tdPar, tdSt, tdSrc);
        tbody.appendChild(tr);
      }
      tbl.append(thead, tbody);
      tableHost.appendChild(tbl);
      return;
    }

    const filteredDebtM = lastFiltered.reduce((a, r) => a + (Number(r.grossTotalDebtM) || 0), 0);
    countMeta.textContent = `${lastFiltered.length} of ${issuers.length} public issuers (${fmtUsdM(filteredDebtM)} gross debt)`;

    if (activeTab === "revolvers") {
      hr.append(
        makeSortTh("Issuer", "ticker"),
        makeSortTh("Revolver Commit", "revolverCommitM"),
        el("th", "", "L/C Capacity"),
        el("th", "", "Spread / Pricing Grid"),
        makeSortTh("Q3 Cash / L/Cs", "q3LcsM"),
        el("th", "", "Security & Covenants"),
        el("th", "", "Filing")
      );
    } else {
      hr.append(
        makeSortTh("Issuer", "ticker"),
        makeSortTh("Gross Debt", "grossTotalDebtM"),
        makeSortTh("Unsec. Notes", "unsecuredNotesM"),
        makeSortTh("SPV Bonds", "spvProjectBondsM"),
        makeSortTh("DC Loans", "singleSiteDcLoansM"),
        makeSortTh("Converts / Other", "convertiblesM"),
        el("th", "", "Details")
      );
    }
    thead.appendChild(hr);

    for (const r of lastFiltered) {
      const tr = el("tr", "credit-summary-row");
      const detailId = `comps-detail-${r.ticker.toLowerCase()}`;

      const tdIss = el("td");
      const issTop = el("div", "credit-issuer-cell");
      issTop.appendChild(el("strong", "", r.ticker));
      issTop.appendChild(el("span", `status-pill ${cohortBadgeClass(r.cohort)}`, r.cohort));
      tdIss.append(issTop, el("div", "calc-row-status", `${r.issuer} · as of ${r.periodEnd}`));

      if (activeTab === "revolvers") {
        const tdCom = el("td");
        tdCom.append(
          el("strong", "", r.revolverCommitM > 0 ? fmtUsdM(r.revolverCommitM) : "None disclosed"),
          el("div", "calc-row-status", r.revolverSecurity)
        );
        const tdLc = el("td");
        tdLc.textContent =
          r.revolverLcCapacityM !== null && r.revolverLcCapacityM !== undefined
            ? `${fmtUsdM(r.revolverLcCapacityM)}${r.revolverCommitM > 0 ? ` (${fmtPct(r.revolverLcCapacityM, r.revolverCommitM)})` : ""}`
            : r.revolverCommitM > 0
              ? "Included (cap n/d)"
              : "—";
        const tdSpr = el("td");
        tdSpr.append(el("div", "", r.revolverSpreadLabel), el("div", "calc-row-status", r.revolverFeeNote || ""));
        const tdUse = el("td");
        tdUse.append(
          el("div", "", `L/Cs: ${fmtUsdM(r.q3LcsM)}${r.separateCashCollatLcsM > 0 ? ` (+${fmtUsdM(r.separateCashCollatLcsM)} cash-collat.)` : ""}`),
          el("div", "calc-row-status", `Cash drawn: ${fmtUsdM(r.q3CashDrawnM)}`)
        );
        const tdCov = el("td");
        tdCov.append(
          el("div", "", r.keyCovenant),
          r.marketCapGateM ? el("div", "calc-row-status", `Mkt-cap gate: ${fmtUsdM(r.marketCapGateM)}`) : el("span", "", "")
        );
        const tdSrc = el("td");
        tdSrc.appendChild(safeExternalLink(r.revolverSourceUrl || r.sourceUrl, "SEC ↗", "btn btn-subtle btn-sm"));
        tr.append(tdIss, tdCom, tdLc, tdSpr, tdUse, tdCov, tdSrc);
        tbody.appendChild(tr);
      } else {
        const tdTot = el("td");
        tdTot.append(el("strong", "", fmtUsdM(r.grossTotalDebtM)), el("div", "calc-row-status", `10-Q ${r.filingDate}`));

        const tdUnsec = el("td");
        tdUnsec.append(
          el("div", "", fmtUsdM(r.unsecuredNotesM)),
          el("div", "calc-row-status", fmtPct(r.unsecuredNotesM, r.grossTotalDebtM))
        );

        const tdSpv = el("td");
        tdSpv.append(
          el("div", "", fmtUsdM(r.spvProjectBondsM)),
          el("div", "calc-row-status", fmtPct(r.spvProjectBondsM, r.grossTotalDebtM))
        );

        const tdLoan = el("td");
        tdLoan.append(
          el("div", "", fmtUsdM(r.singleSiteDcLoansM)),
          el("div", "calc-row-status", fmtPct(r.singleSiteDcLoansM, r.grossTotalDebtM))
        );

        const tdConv = el("td");
        const otherSum = (Number(r.corpBankLoansRevDrawnM) || 0) + (Number(r.securedOtherM) || 0);
        tdConv.append(
          el("div", "", `Conv: ${fmtUsdM(r.convertiblesM)}`),
          el("div", "calc-row-status", `Corp bank/other: ${fmtUsdM(otherSum)}`)
        );

        const tdAct = el("td");
        const actWrap = el("div", "credit-action-cell");
        const expBtn = el("button", "btn btn-outline btn-sm credit-expand-btn", "Details");
        expBtn.type = "button";
        expBtn.setAttribute("aria-expanded", "false");
        expBtn.setAttribute("aria-controls", detailId);
        actWrap.append(expBtn, safeExternalLink(r.sourceUrl, "10-Q ↗", "btn btn-subtle btn-sm"));
        tdAct.appendChild(actWrap);

        tr.append(tdIss, tdTot, tdUnsec, tdSpv, tdLoan, tdConv, tdAct);
        tbody.appendChild(tr);

        const detailTr = el("tr", "venue-detail-row hidden");
        detailTr.id = detailId;
        const detailTd = el("td");
        detailTd.colSpan = 7;
        const dBox = el("div", "venue-detail-box");
        const dGrid = el("div", "venue-detail-grid");

        const addField = (lbl, val) => {
          const item = el("div", "venue-detail-item");
          item.append(el("span", "venue-detail-label", lbl), el("p", "venue-detail-val", val));
          dGrid.appendChild(item);
        };
        addField(
          "Revolver & Spread",
          r.revolverCommitM > 0
            ? `${fmtUsdM(r.revolverCommitM)} (${r.revolverSecurity}) · ${r.revolverSpreadLabel} · ${r.revolverFeeNote}`
            : `${r.revolverSecurity} · ${r.revolverSpreadLabel}`
        );
        addField("Key Covenants & Collateral Structure", r.keyCovenant);
        addField("Off-Balance-Sheet JVs & Post-Q3 Notes", r.jvNote);
        addField(
          "Tracked Grid Exposure",
          Array.isArray(r.gridRegions) && r.gridRegions.length ? r.gridRegions.join(", ") : "US"
        );
        dBox.appendChild(dGrid);
        detailTd.appendChild(dBox);
        detailTr.appendChild(detailTd);
        tbody.appendChild(detailTr);

        expBtn.addEventListener("click", () => {
          const nowHidden = detailTr.classList.toggle("hidden");
          expBtn.setAttribute("aria-expanded", nowHidden ? "false" : "true");
          expBtn.textContent = nowHidden ? "Details" : "Hide";
        });
      }
    }

    tbl.append(thead, tbody);
    tableHost.appendChild(tbl);
  };

  renderTable();

  if (compsDoc?.basisNote) {
    section.appendChild(el("p", "research-scope-note", `Basis & Scope: ${compsDoc.basisNote}`));
  }

  return section;
}
