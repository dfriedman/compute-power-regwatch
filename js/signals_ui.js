/**
 * Compute & Power RegWatch — Physical Grid Benchmarks, Official Queue Realization Audits
 * & 12-Hub Global AI Compute Siting Scorecard (#matrix?mode=signals).
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesRegion, matchesSearch } from "./filters.js?v=20261214c";
import { triggerCsvDownload } from "./csv.js?v=20261214c";
import { renderHorizontalBarChart, renderVerticalBarChart } from "./charts.js?v=20261214h";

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

export function renderMarketSignalsView(signalsDoc, docketsById, opts = {}) {
  const frag = document.createDocumentFragment();
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];

  const root = el("div", "signals-workspace");
  root.id = "market-signals-section";

  // Section 1: PJM Base Residual Auction Clearing Price History
  const pjm = signalsDoc && signalsDoc.pjmBra;
  if (pjm && Array.isArray(pjm.series) && pjm.series.length) {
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
    chartCard.appendChild(
      renderVerticalBarChart(items, {
        title: "PJM Base Residual Auction clearing prices in dollars per megawatt-day from 2024/25 to 2028/29",
        desc: pjm.subtitle,
        height: 240,
        formatY: (v) => `$${Math.round(v)}`,
      })
    );

    const braFoot = el("div", "signals-card-foot");
    const watchSpan = el("span", "signals-watch-note", `Watch: ${pjm.nextAuctionNote}`);
    const links = el("div", "card-links");
    if (pjm.docketId && docketsById && docketsById.has(pjm.docketId)) {
      const dA = el("a", "", "Open PJM BRA docket →");
      dA.href = `#dockets/${encodeURIComponent(pjm.docketId)}`;
      links.appendChild(dA);
    }
    links.appendChild(safeExternalLink(pjm.sourceUrl, `${pjm.sourceName} ↗`));
    if (pjm.companionUrl) {
      links.appendChild(safeExternalLink(pjm.companionUrl, "2029/30 BRA Opening Notice ↗"));
    }
    braFoot.append(watchSpan, links);
    chartCard.appendChild(braFoot);
    pjmSec.appendChild(chartCard);
    root.appendChild(pjmSec);
  }

  // Section 2: Official Queue Realization Audits (separate cards per ISO/regulator)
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

    const qGrid = el("div", "signals-audit-grid");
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

  // Section 3: 12-Hub Global AI Compute Siting Scorecard
  const allHubs = Array.isArray(signalsDoc && signalsDoc.sitingScorecard) ? signalsDoc.sitingScorecard : [];
  const scopedHubs = allHubs.filter((h) => matchesRegion(h, selectedRegions));

  const scSec = el("section", "matrix-section");
  scSec.id = "siting-scorecard-section";
  scSec.appendChild(el("h2", "section-heading", "12-Hub Global AI Compute Siting & Regulatory Friction Scorecard"));
  scSec.appendChild(
    el(
      "p",
      "matrix-intro",
      "Side-by-side comparison of upfront collateral intensity, contracted minimum-billing terms, curtailment/BYOG gates, queue realism, and BIS export-control posture across major AI build hubs."
    )
  );

  let searchQuery = "";
  let lastFilteredHubs = [];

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
  const tbl = el("table", "matrix-table");
  tbl.id = "siting-scorecard-table";
  const thead = el("thead");
  const hr = el("tr");
  for (const h of [
    "Build Hub & Grid",
    "Collateral / CapEx Friction",
    "Min-Bill / Contract Term",
    "Curtailment / BYOG Gate",
    "Queue Realism",
    "BIS / Export Posture & Links",
  ]) {
    hr.appendChild(el("th", "", h));
  }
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
    lastFilteredHubs = matched;
    countMeta.textContent = `Showing ${matched.length} of ${scopedHubs.length} hubs`;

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
      tdHub.appendChild(el("div", "calc-row-status", `${h.region} · ${h.grid}`));
      tr.appendChild(tdHub);

      const tdCol = el("td", "", h.collateralFriction);
      tdCol.dataset.label = "Collateral / CapEx Friction";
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

      const tdExp = el("td");
      tdExp.dataset.label = "BIS / Export Posture & Links";
      tdExp.appendChild(el("div", "", h.exportControlNote));
      const links = el("div", "card-links");
      links.style.marginTop = "0.28rem";
      if (h.docketId && docketsById && docketsById.has(h.docketId)) {
        const dA = el("a", "", "Docket →");
        dA.href = `#dockets/${encodeURIComponent(h.docketId)}`;
        links.appendChild(dA);
      }
      if (h.stressJurisdiction) {
        const sA = el("a", "tariff-stress-link", "Stress-test →");
        sA.href = `#exposure?mode=calculator&jur=${encodeURIComponent(h.stressJurisdiction)}`;
        links.appendChild(sA);
      }
      tdExp.appendChild(links);
      tr.appendChild(tdExp);

      tbody.appendChild(tr);
    }
  };

  renderHubRows();
  root.appendChild(scSec);
  frag.appendChild(root);
  return frag;
}
