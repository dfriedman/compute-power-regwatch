/**
 * Compute & Power RegWatch — Physical Grid Benchmarks, Official Queue Realization Audits
 * & Global AI Compute Siting Scorecard (#matrix?mode=signals).
 * Phase 2 progressive disclosure: Siting Scorecard leads (sortable + friction badges + compact BIS tags),
 * followed by PJM BRA & methodology-scoped Official Queue Audits.
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesRegion, matchesSearch } from "./filters.js?v=20261230l";
import { triggerCsvDownload } from "./csv.js?v=20261230l";
import { renderHorizontalBarChart, renderVerticalBarChart } from "./charts.js?v=20261230l";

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

function parseFrictionBadge(text) {
  const s = String(text || "");
  if (/^very high/i.test(s)) return { tier: "Very High", cls: "status-appeal", rest: s.replace(/^very high\s*/i, "") };
  if (/^high/i.test(s)) return { tier: "High", cls: "status-pending", rest: s.replace(/^high\s*/i, "") };
  if (/^medium/i.test(s)) return { tier: "Medium", cls: "status-exploratory", rest: s.replace(/^medium\s*/i, "") };
  if (/^low/i.test(s)) return { tier: "Low", cls: "status-adopted", rest: s.replace(/^low\s*/i, "") };
  return { tier: "", cls: "", rest: s };
}

export function renderMarketSignalsView(signalsDoc, docketsById, opts = {}) {
  const frag = document.createDocumentFragment();
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];

  const root = el("div", "signals-workspace");
  root.id = "market-signals-section";

  // Section 1 (FIRST): Global AI Compute Siting & Regulatory Friction Scorecard
  const allHubs = Array.isArray(signalsDoc && signalsDoc.sitingScorecard) ? signalsDoc.sitingScorecard : [];
  const scopedHubs = allHubs.filter((h) => matchesRegion(h, selectedRegions));

  const scSec = el("section", "matrix-section");
  scSec.id = "siting-scorecard-section";
  const scHeading = selectedRegions.length
    ? `AI Compute Siting & Regulatory Friction Scorecard (${selectedRegions.join(" + ")})`
    : `${allHubs.length}-Hub Global AI Compute Siting & Regulatory Friction Scorecard`;
  scSec.appendChild(el("h2", "section-heading", scHeading));
  scSec.appendChild(
    el(
      "p",
      "matrix-intro",
      "Side-by-side comparison of upfront collateral, contracted minimum-billing floors, curtailment/BYOG gates, and queue realism across major AI build hubs."
    )
  );

  let searchQuery = "";
  let sortState = { col: null, dir: "asc" };
  let lastFilteredHubs = [];
  const sortThs = [];

  const wbBar = el("div", "workbench-toolbar");
  const sLbl = el("label", "sr-only", "Filter siting hubs");
  sLbl.htmlFor = "siting-search-input";
  const sInp = document.createElement("input");
  sInp.id = "siting-search-input";
  sInp.type = "search";
  sInp.className = "workbench-search";
  sInp.placeholder = "Filter hub, grid, collateral, curtailment…";
  sInp.autocomplete = "off";
  sInp.addEventListener("input", () => {
    searchQuery = sInp.value;
    renderHubRows();
  });

  const rightBox = el("div", "workbench-toolbar-right");
  const countMeta = el("span", "exposure-lens-meta");
  const exportBtn = el("button", "btn btn-outline btn-sm", "Export CSV");
  exportBtn.type = "button";
  exportBtn.id = "export-siting-csv-btn";
  exportBtn.addEventListener("click", () => {
    const headers = [
      "region",
      "hub",
      "grid",
      "collateralFriction",
      "minBillTerm",
      "curtailmentGate",
      "queueRealism",
      "exportControlNote",
      "docketId",
    ];
    const rows = lastFilteredHubs.map((h) => [
      h.region,
      h.hub,
      h.grid,
      h.collateralFriction,
      h.minBillTerm,
      h.curtailmentGate,
      h.queueRealism,
      h.exportControlNote,
      h.docketId || "",
    ]);
    triggerCsvDownload(headers, rows, `regwatch-siting-scorecard-${new Date().toISOString().slice(0, 10)}.csv`);
  });
  rightBox.append(countMeta, exportBtn);
  wbBar.append(sLbl, sInp, rightBox);
  scSec.appendChild(wbBar);

  const tWrap = el("div", "table-wrap");
  tWrap.setAttribute("tabindex", "0");
  const tbl = el("table", "matrix-table");
  tbl.id = "siting-scorecard-table";
  const thead = el("thead");
  const hr = el("tr");

  const makeSortTh = (label, colKey) => {
    const th = el("th");
    const btn = el("button", "sort-th-btn");
    btn.type = "button";
    btn.dataset.sortCol = colKey;
    const lblSpan = el("span", "", label);
    const arrow = el("span", "sort-arrow", "");
    arrow.setAttribute("aria-hidden", "true");
    btn.append(lblSpan, arrow);
    const sync = () => {
      const isAct = sortState.col === colKey;
      th.setAttribute("aria-sort", isAct ? (sortState.dir === "asc" ? "ascending" : "descending") : "none");
      btn.classList.toggle("is-sorted", isAct);
      arrow.textContent = isAct ? (sortState.dir === "asc" ? "▲" : "▼") : "⇅";
    };
    btn.addEventListener("click", () => {
      if (sortState.col === colKey) sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
      else sortState = { col: colKey, dir: "asc" };
      for (const t of sortThs) t._sync();
      renderHubRows();
    });
    th._sync = sync;
    sync();
    th.appendChild(btn);
    sortThs.push(th);
    return th;
  };

  hr.append(
    makeSortTh("Build Hub & Grid", "hub"),
    makeSortTh("Collateral / CapEx Friction", "collateralFriction"),
    makeSortTh("Min-Bill / Contract Term", "minBillTerm"),
    el("th", "", "Curtailment / BYOG Gate"),
    el("th", "", "Queue Realism"),
    el("th", "", "Links")
  );
  thead.appendChild(hr);
  tbl.appendChild(thead);
  const tbody = el("tbody");
  tbl.appendChild(tbody);
  tWrap.appendChild(tbl);
  scSec.appendChild(tWrap);

  const renderHubRows = () => {
    tbody.replaceChildren();
    const matched = scopedHubs.filter((h) =>
      matchesSearch(
        [h.hub, h.region, h.grid, h.collateralFriction, h.minBillTerm, h.curtailmentGate, h.queueRealism, h.exportControlNote],
        searchQuery
      )
    );
    if (sortState.col) {
      const mult = sortState.dir === "asc" ? 1 : -1;
      matched.sort((a, b) => String(a[sortState.col] || "").localeCompare(String(b[sortState.col] || "")) * mult);
    }
    lastFilteredHubs = matched;
    countMeta.textContent = `Showing ${matched.length} of ${scopedHubs.length} ${scopedHubs.length === 1 && matched.length === 1 ? "hub" : matched.length === 1 ? "hub" : "hubs"}`;

    if (!matched.length) {
      const tr = el("tr");
      const td = el("td", "date-stamp", "No build hubs match the current search and jurisdiction filter.");
      td.colSpan = 6;
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const h of matched) {
      const tr = el("tr");

      const tdHub = el("td");
      tdHub.dataset.label = "Build Hub & Grid";
      tdHub.appendChild(el("div", "venue-name", h.hub));
      const bisTag =
        h.region === "US"
          ? "US Domestic"
          : h.region === "APAC"
            ? "APAC · BIS Export Screening"
            : "Allied · BIS KYC";
      tdHub.appendChild(el("div", "calc-row-status", `${h.region} · ${h.grid} · ${bisTag}`));
      tr.appendChild(tdHub);

      const tdCol = el("td");
      tdCol.dataset.label = "Collateral / CapEx Friction";
      const fInfo = parseFrictionBadge(h.collateralFriction);
      if (fInfo.tier) {
        tdCol.appendChild(el("span", `badge ${fInfo.cls}`, fInfo.tier));
        if (fInfo.rest) tdCol.appendChild(el("div", "calc-row-status", fInfo.rest));
      } else {
        tdCol.textContent = h.collateralFriction;
      }
      tr.appendChild(tdCol);

      const tdTerm = el("td", "", h.minBillTerm);
      tdTerm.dataset.label = "Min-Bill / Contract Term";
      tr.appendChild(tdTerm);

      const tdCur = el("td", "", h.curtailmentGate);
      tdCur.dataset.label = "Curtailment / BYOG Gate";
      tr.appendChild(tdCur);

      const tdQ = el("td", "", h.queueRealism);
      tdQ.dataset.label = "Queue Realism";
      tr.appendChild(tdQ);

      const tdAct = el("td", "venue-action-cell");
      tdAct.dataset.label = "Links";
      const links = el("div", "credit-act-stack");
      if (h.stressJurisdiction) {
        const sA = el("a", "tariff-stress-link", "Calculator →");
        sA.href = `#exposure?mode=calculator&jur=${encodeURIComponent(h.stressJurisdiction)}`;
        links.appendChild(sA);
      }
      if (h.docketId && docketsById && docketsById.has(h.docketId)) {
        const dA = el("a", "", "Docket →");
        dA.href = `#dockets/${encodeURIComponent(h.docketId)}`;
        links.appendChild(dA);
      }
      tdAct.appendChild(links);
      tr.appendChild(tdAct);

      tbody.appendChild(tr);
    }
  };

  renderHubRows();
  root.appendChild(scSec);

  // Section 2: PJM Base Residual Auction Clearing Price History (shown when US or All regions active)
  const pjm = signalsDoc && signalsDoc.pjmBra;
  const showPjm = !selectedRegions.length || selectedRegions.includes("US");
  if (showPjm && pjm && Array.isArray(pjm.series) && pjm.series.length) {
    const pjmSec = el("section", "matrix-section");
    pjmSec.id = "pjm-bra-chart-section";
    pjmSec.appendChild(el("h2", "section-heading", pjm.title));
    pjmSec.appendChild(el("p", "matrix-intro", pjm.subtitle));

    const chartCard = el("div", "chart-card signals-bra-card");
    const items = pjm.series.map((s) => ({
      label: s.deliveryYear,
      subLabel: s.note,
      value: s.priceUsdMwDay,
      valueLabel: `$${s.priceUsdMwDay.toFixed(2)}`,
      tone: s.atCap ? "alert" : "accent",
    }));
    const firstYr = pjm.series[0]?.deliveryYear || "2024/25";
    const lastYr = pjm.series[pjm.series.length - 1]?.deliveryYear || "2028/29";
    chartCard.appendChild(
      renderVerticalBarChart(items, {
        title: `PJM Base Residual Auction clearing prices in dollars per megawatt-day from ${firstYr} to ${lastYr}`,
        desc: pjm.subtitle,
        height: 240,
        formatY: (v) => `$${Math.round(v)}`,
      })
    );

    const braFoot = el("div", "signals-card-foot");
    const notePrefix = pjm.noteLabel || "Latest";
    const watchSpan = el("span", "signals-watch-note", `${notePrefix}: ${pjm.nextAuctionNote}`);
    const links = el("div", "card-links");
    if (pjm.docketId && docketsById && docketsById.has(pjm.docketId)) {
      const dA = el("a", "", "Open PJM BRA docket →");
      dA.href = `#dockets/${encodeURIComponent(pjm.docketId)}`;
      links.appendChild(dA);
    }
    links.appendChild(safeExternalLink(pjm.sourceUrl, `${pjm.sourceName} ↗`));
    if (pjm.companionUrl) {
      links.appendChild(safeExternalLink(pjm.companionUrl, pjm.companionLabel || "2029/30 BRA Results (Dec 22, 2026) ↗"));
    }
    braFoot.append(watchSpan, links);
    chartCard.appendChild(braFoot);
    pjmSec.appendChild(chartCard);
    root.appendChild(pjmSec);
  }

  // Section 3: Official Queue Realization Audits (separate cards per ISO/regulator; 1-col when 1 audit matches)
  const allAudits = Array.isArray(signalsDoc && signalsDoc.queueAudits) ? signalsDoc.queueAudits : [];
  const audits = allAudits.filter((a) => matchesRegion(a, selectedRegions));
  if (audits.length) {
    const qSec = el("section", "matrix-section");
    qSec.id = "queue-audits-section";
    qSec.appendChild(el("h2", "section-heading", "Official Grid Queue Realization Audits (Primary Disclosures)"));
    qSec.appendChild(
      el(
        "p",
        "matrix-intro",
        "Each card reports a single regulator's official audit breakdown on its own methodology — never summed across incompatible ISO/RTO queue definitions."
      )
    );

    const qGrid = el("div", audits.length === 1 ? "signals-audit-grid signals-audit-grid-single" : "signals-audit-grid");
    for (const aud of audits) {
      const card = el("article", "chart-card signals-audit-card");
      card.dataset.auditId = aud.id;
      const top = el("div", "signals-audit-head");
      top.appendChild(el("h3", "chart-card-title", aud.title));
      top.appendChild(el("span", "badge badge-secondary", aud.region));
      card.appendChild(top);
      card.appendChild(el("p", "signals-audit-note", aud.methodologyNote));
      card.appendChild(
        renderHorizontalBarChart(aud.bars || [], {
          title: aud.title,
          desc: aud.methodologyNote,
          leftPad: 150,
        })
      );
      const foot = el("div", "card-links signals-audit-links");
      if (aud.docketId && docketsById && docketsById.has(aud.docketId)) {
        const dA = el("a", "", "Open proceeding →");
        dA.href = `#dockets/${encodeURIComponent(aud.docketId)}`;
        foot.appendChild(dA);
      }
      foot.appendChild(safeExternalLink(aud.sourceUrl, `${aud.sourceName} ↗`));
      card.appendChild(foot);
      qGrid.appendChild(card);
    }
    qSec.appendChild(qGrid);
    root.appendChild(qSec);
  }

  frag.appendChild(root);
  return frag;
}
