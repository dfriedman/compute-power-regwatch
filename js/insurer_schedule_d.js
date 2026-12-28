/**
 * Compute & Power RegWatch — Life-Insurer NAIC Schedule D AI & Data-Center Credit Tape.
 * Grounded in 127 primary YE 2025 Schedule D Part 1 CUSIPs ($4.24B BACV across Corebridge AGL,
 * MetLife MLIC, and Prudential PICA) + MetLife Q3 2026 Part 3 migration watch (Report 07).
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesSearch } from "./filters.js?v=20261228h";
import { triggerCsvDownload, triggerDownload } from "./csv.js?v=20261228h";
import { createShareButton } from "./share.js?v=20261228h";
import { mountVisualStrip, renderHorizontalBarChart } from "./charts.js?v=20261228h";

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
  if (val === null || val === undefined || val === "") return "—";
  const n = Number(val);
  if (!Number.isFinite(n)) return "—";
  if (n === 0) return "$0";
  if (Math.abs(n) >= 1000) return `$${(n / 1000).toFixed(2)}B`;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M`;
}

function fmtPct(val, digits = 1) {
  if (val === null || val === undefined || val === "") return "—";
  const n = Number(val);
  if (!Number.isFinite(n)) return "—";
  return `${n.toFixed(digits)}%`;
}

function naicBadgeClass(tier, isPlr) {
  if (tier >= 3) return "status-pending";
  if (isPlr) return "status-compliance";
  if (tier === 1) return "status-adopted";
  return "status-exploratory";
}

function bucketBadgeClass(bucket) {
  if (bucket === "neocloud_gpu") return "badge-compute";
  if (bucket === "hyperscaler_spv_project") return "badge-bridge";
  return "badge-power";
}

export function renderInsurerScheduleDView(schedDoc) {
  const section = el("section", "matrix-section credit-tape-section insurer-sched-section");
  section.id = "insurer-schedule-d-section";

  const positions = Array.isArray(schedDoc && schedDoc.positions) ? schedDoc.positions : [];
  const insurers = Array.isArray(schedDoc && schedDoc.insurers) ? schedDoc.insurers : [];
  const naicBreakdown = Array.isArray(schedDoc && schedDoc.naicBreakdown) ? schedDoc.naicBreakdown : [];
  const bucketBreakdown = Array.isArray(schedDoc && schedDoc.bucketBreakdown) ? schedDoc.bucketBreakdown : [];
  const migrationWatch = Array.isArray(schedDoc && schedDoc.migrationWatch) ? schedDoc.migrationWatch : [];
  const summary = (schedDoc && schedDoc.summary) || {};

  const headRow = el("div", "calc-head-row");
  const headText = el("div");
  headText.appendChild(
    el("h2", "section-heading", "Life-Insurer Schedule D AI & Data-Center Tape")
  );
  headText.appendChild(
    el(
      "p",
      "matrix-intro",
      `${summary.positionCount || positions.length} primary NAIC Schedule D Part 1 CUSIPs (${fmtUsdM(summary.bacvM)} carrying value, ${fmtPct(summary.realEstateBackedPct)} real-estate/lease-backed vs. ${fmtPct(summary.neocloudGpuPct, 2)} neocloud GPU, ${fmtUsdM(summary.plrBacvM)} Private Letter Rated) across Corebridge (AGL), MetLife (MLIC), and Prudential (PICA), plus Q3 2026 NAIC migration watch.`
    )
  );
  const headActions = el("div", "calc-head-actions");
  const reportLink = el("a", "btn btn-outline btn-sm", "Read Report 07 →");
  reportLink.href = (schedDoc && schedDoc.reportRef) || "reports/ai-credit-ledgers.html";
  const shareBtn = createShareButton({
    id: "insurer-share-btn",
    label: "Share tape",
    className: "btn btn-outline btn-sm share-trigger-btn",
    ariaLabel: "Share tape: Life-Insurer Schedule D AI & Data-Center Tape",
    getShareData: () => {
      const cnt = summary.positionCount || positions.length;
      const bacvStr = fmtUsdM(summary.bacvM);
      const plrStr = fmtUsdM(summary.plrBacvM);
      const rePct = Number(summary.realEstatePct ?? 98.9).toFixed(1);
      const neoPct = Number(summary.neocloudPct ?? 1.1).toFixed(1);
      const wallPct = Number(summary.mat2045PlusPct ?? 85.0).toFixed(1);
      return {
        url: "#exposure?mode=insurers",
        title: "Life-Insurer Schedule D AI & Data-Center Tape — Compute & Power RegWatch",
        text: `${cnt} primary NAIC Schedule D CUSIPs (${bacvStr} BACV) across ${insurers.length} life insurers: ${rePct}% real estate, ${neoPct}% neocloud GPU, ${plrStr} PLR, ${wallPct}% 2045+ wall.`,
      };
    },
  });
  const csvBtn = el("button", "btn btn-outline btn-sm", "Export CSV");
  csvBtn.type = "button";
  csvBtn.id = "export-insurers-csv-btn";
  const jsonBtn = el("button", "btn btn-outline btn-sm", "Export JSON");
  jsonBtn.type = "button";
  jsonBtn.id = "export-insurers-json-btn";
  headActions.append(reportLink, shareBtn, csvBtn, jsonBtn);
  headRow.append(headText, headActions);
  section.appendChild(headRow);

  // State
  let activeSubView = "positions"; // "positions" | "insurers" | "naic" | "migrations"
  let activeChartMode = "bucket"; // "bucket" | "insurer"
  let activeInsurer = "all";
  let activeBucket = "all";
  let activeNaic = "all"; // "all" | "1" | "2" | "3plus" | "plr"
  let wallOnly = false;
  let searchQuery = "";
  let sortCol = "bacvM";
  let sortDir = "desc";

  // Collapsible Interactive Bar Chart (zero KPI boxes; click any bar to cross-filter)
  const chartCard = el("div", "visual-strip-card");
  chartCard.id = "insurer-visual-chart";
  section.appendChild(chartCard);

  // Sub-view switcher
  const viewSwitch = el("div", "credit-filter-row bdc-subview-row");
  viewSwitch.setAttribute("role", "group");
  viewSwitch.setAttribute("aria-label", "Insurer Schedule D ledger view");
  const subViews = [
    { id: "positions", label: `CUSIP Ledger (${positions.length})` },
    { id: "insurers", label: `By Insurer (${insurers.length})` },
    { id: "naic", label: `NAIC & PLR Breakdown (${naicBreakdown.length})` },
    { id: "migrations", label: `Q3 2026 Migration Watch (${migrationWatch.length})` },
  ];
  const viewBtns = new Map();
  for (const sv of subViews) {
    const b = el("button", `chip${sv.id === activeSubView ? " active" : ""}`, sv.label);
    b.type = "button";
    b.dataset.insurerView = sv.id;
    b.setAttribute("aria-pressed", sv.id === activeSubView ? "true" : "false");
    b.addEventListener("click", () => {
      activeSubView = sv.id;
      for (const [id, node] of viewBtns.entries()) {
        node.classList.toggle("active", id === activeSubView);
        node.setAttribute("aria-pressed", id === activeSubView ? "true" : "false");
      }
      renderBody();
    });
    viewBtns.set(sv.id, b);
    viewSwitch.appendChild(b);
  }
  section.appendChild(viewSwitch);

  // Filter toolbar (for CUSIP Ledger)
  const filterRow = el("div", "credit-filter-row bdc-filter-row");
  filterRow.id = "insurer-filter-row";

  const searchInput = el("input", "credit-search-input");
  searchInput.type = "search";
  searchInput.id = "insurer-search-input";
  searchInput.placeholder = "Filter CUSIP, issuer, QTS, Vantage, CoreWeave, Beignet…";
  searchInput.setAttribute("aria-label", "Filter insurer Schedule D positions");
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    renderBody();
  });

  const insSelect = el("select", "credit-select");
  insSelect.id = "insurer-entity-filter";
  insSelect.setAttribute("aria-label", "Filter by life insurer");
  insSelect.appendChild(new Option(`All Insurers (${insurers.length})`, "all"));
  for (const ins of insurers) {
    insSelect.appendChild(new Option(`${ins.shortName} (${ins.positionCount})`, ins.id));
  }
  insSelect.addEventListener("change", () => {
    activeInsurer = insSelect.value;
    renderChart();
    renderBody();
  });

  const bucketSelect = el("select", "credit-select");
  bucketSelect.id = "insurer-bucket-filter";
  bucketSelect.setAttribute("aria-label", "Filter by collateral bucket");
  bucketSelect.appendChild(new Option("All Collateral Buckets", "all"));
  for (const bk of bucketBreakdown) {
    bucketSelect.appendChild(new Option(`${bk.short} (${bk.positionCount})`, bk.bucket));
  }
  bucketSelect.addEventListener("change", () => {
    activeBucket = bucketSelect.value;
    renderChart();
    renderBody();
  });

  const naicSelect = el("select", "credit-select");
  naicSelect.id = "insurer-naic-filter";
  naicSelect.setAttribute("aria-label", "Filter by NAIC rating or PLR");
  for (const [val, lbl] of [
    ["all", "All NAIC Ratings"],
    ["1", "NAIC 1 (A– / AAA)"],
    ["2", "NAIC 2 (BBB)"],
    ["3plus", "NAIC 3+ (Sub-IG)"],
    ["plr", `Private Letter Rated (PL · ${summary.plrCount || 16})`],
  ]) {
    naicSelect.appendChild(new Option(lbl, val));
  }
  naicSelect.addEventListener("change", () => {
    activeNaic = naicSelect.value;
    renderBody();
  });

  const wallBtn = el("button", "chip", "2045+ Wall");
  wallBtn.type = "button";
  wallBtn.id = "insurer-wall-btn";
  wallBtn.setAttribute("aria-pressed", "false");
  wallBtn.title = "Filter to bonds with legal final maturity in 2045 or later (extension-risk wall)";
  wallBtn.addEventListener("click", () => {
    wallOnly = !wallOnly;
    wallBtn.classList.toggle("active", wallOnly);
    wallBtn.setAttribute("aria-pressed", wallOnly ? "true" : "false");
    renderBody();
  });

  filterRow.append(searchInput, insSelect, bucketSelect, naicSelect, wallBtn);
  section.appendChild(filterRow);

  const metaLine = el("div", "credit-results-meta");
  metaLine.id = "insurer-results-meta";
  section.appendChild(metaLine);

  const bodyHost = el("div", "bdc-body-host");
  section.appendChild(bodyHost);

  const getFilteredPositions = () => {
    const matched = positions.filter((p) => {
      if (activeInsurer !== "all" && p.insurerId !== activeInsurer) return false;
      if (activeBucket !== "all" && p.bucket !== activeBucket) return false;
      if (activeNaic === "1" && p.naicTier !== 1) return false;
      if (activeNaic === "2" && p.naicTier !== 2) return false;
      if (activeNaic === "3plus" && p.naicTier < 3) return false;
      if (activeNaic === "plr" && !p.isPlr) return false;
      if (wallOnly && !p.isExtensionWall) return false;
      return matchesSearch(
        [p.insurer, p.cusip, p.description, p.bucketLabel, p.naicDesignation, p.section, p.maturityDate],
        searchQuery
      );
    });
    const mult = sortDir === "asc" ? 1 : -1;
    matched.sort((a, b) => {
      if (["bacvM", "fairValueM", "parM", "couponPct", "maturityYear", "fvToParPct"].includes(sortCol)) {
        return ((Number(a[sortCol]) || 0) - (Number(b[sortCol]) || 0)) * mult;
      }
      return String(a[sortCol] || "").localeCompare(String(b[sortCol] || "")) * mult;
    });
    return matched;
  };

  const renderChart = () => {
    chartCard.replaceChildren();
    const toggleWrap = el("div", "segmented-toggle");
    toggleWrap.setAttribute("role", "group");
    toggleWrap.setAttribute("aria-label", "Chart breakdown dimension");
    for (const [id, lbl] of [
      ["bucket", "By Collateral"],
      ["insurer", "By Insurer"],
    ]) {
      const btn = el("button", `segmented-btn${activeChartMode === id ? " active" : ""}`, lbl);
      btn.type = "button";
      btn.setAttribute("aria-pressed", activeChartMode === id ? "true" : "false");
      btn.addEventListener("click", () => {
        activeChartMode = id;
        renderChart();
      });
      toggleWrap.appendChild(btn);
    }

    const items =
      activeChartMode === "bucket"
        ? bucketBreakdown.map((b) => ({
            key: b.bucket,
            label: b.short,
            value: b.bacvM,
            valueLabel: `${fmtUsdM(b.bacvM)} (${b.sharePct.toFixed(1)}%) · ${b.positionCount} ${b.positionCount === 1 ? "CUSIP" : "CUSIPs"}`,
            tone: b.bucket === "neocloud_gpu" ? "alert" : "accent",
          }))
        : insurers.map((ins) => ({
            key: ins.id,
            label: ins.shortName,
            value: ins.bacvM,
            valueLabel: `${fmtUsdM(ins.bacvM)} · ${ins.positionCount} ${ins.positionCount === 1 ? "CUSIP" : "CUSIPs"}${ins.pctOfSurplus ? ` · ${ins.pctOfSurplus}% surplus` : ""}`,
            tone: "accent",
          }));

    const svgChart = renderHorizontalBarChart(items, {
      title:
        activeChartMode === "bucket"
          ? "Life-insurer Schedule D carrying value by collateral bucket"
          : "Life-insurer Schedule D carrying value by insurer",
      width: 780,
      rowHeight: 34,
      leftPad: 145,
      rightPad: 230,
      activeKey: activeChartMode === "bucket" ? (activeBucket === "all" ? null : activeBucket) : (activeInsurer === "all" ? null : activeInsurer),
      onSelect: (row) => {
        if (activeChartMode === "bucket") {
          activeBucket = activeBucket === row.key ? "all" : row.key;
          bucketSelect.value = activeBucket;
        } else {
          activeInsurer = activeInsurer === row.key ? "all" : row.key;
          insSelect.value = activeInsurer;
        }
        activeSubView = "positions";
        for (const [id, node] of viewBtns.entries()) {
          node.classList.toggle("active", id === activeSubView);
          node.setAttribute("aria-pressed", id === activeSubView ? "true" : "false");
        }
        renderChart();
        renderBody();
      },
    });

    mountVisualStrip(chartCard, {
      chartKey: "insurer-sched-d",
      title:
        activeChartMode === "bucket"
          ? "Schedule D Carrying Value by Collateral Type ($M BACV)"
          : "Schedule D Carrying Value by Life Insurer ($M BACV)",
      legendNodes: [toggleWrap, el("span", "visual-strip-hint", "Click any bar to filter ledger")],
      chartEl: svgChart,
    });
  };

  const renderPositionsTable = () => {
    const rows = getFilteredPositions();
    const sumBacv = rows.reduce((acc, r) => acc + (Number(r.bacvM) || 0), 0);
    const sumFv = rows.reduce((acc, r) => acc + (Number(r.fairValueM) || 0), 0);
    const sumPlr = rows.filter((r) => r.isPlr).reduce((acc, r) => acc + (Number(r.bacvM) || 0), 0);
    metaLine.textContent = `Showing ${rows.length} of ${positions.length} ${rows.length === 1 ? "CUSIP" : "CUSIPs"} · ${fmtUsdM(sumBacv)} carrying value (BACV) · ${fmtUsdM(sumFv)} fair value · ${fmtUsdM(sumPlr)} PLR`;

    if (!rows.length) {
      bodyHost.appendChild(el("p", "empty-state", "No Schedule D positions match the current filters."));
      return;
    }

    const wrap = el("div", "table-wrap");
    wrap.setAttribute("tabindex", "0");
    const table = el("table", "matrix-table credit-table bdc-table");
    table.id = "insurer-positions-table";

    const thead = el("thead");
    const hr = el("tr");
    const cols = [
      { key: "insurer", label: "Insurer" },
      { key: "description", label: "Issuer / Security (CUSIP)" },
      { key: "bucketLabel", label: "Collateral" },
      { key: "naicDesignation", label: "NAIC" },
      { key: "couponPct", label: "Coupon" },
      { key: "maturityYear", label: "Maturity" },
      { key: "bacvM", label: "BACV ($M)" },
      { key: "fairValueM", label: "Fair Value" },
      { key: "source", label: "Filing" },
    ];
    for (const c of cols) {
      const th = el("th");
      if (c.key === "source") {
        th.textContent = c.label;
      } else {
        const sb = el("button", "sort-th-btn", c.label);
        sb.type = "button";
        if (sortCol === c.key) {
          th.setAttribute("aria-sort", sortDir === "asc" ? "ascending" : "descending");
          sb.textContent = `${c.label} ${sortDir === "asc" ? "▲" : "▼"}`;
        }
        sb.addEventListener("click", () => {
          if (sortCol === c.key) sortDir = sortDir === "asc" ? "desc" : "asc";
          else {
            sortCol = c.key;
            sortDir = ["bacvM", "fairValueM", "couponPct", "maturityYear"].includes(c.key) ? "desc" : "asc";
          }
          renderBody();
        });
        th.appendChild(sb);
      }
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = el("tbody");
    for (const p of rows) {
      const tr = el("tr", "credit-summary-row");

      const tdIns = el("td", "credit-issuer-cell");
      tdIns.dataset.label = "Insurer";
      tdIns.appendChild(el("strong", "", p.insurer));
      tdIns.appendChild(el("div", "credit-sub", p.section));

      const tdDesc = el("td");
      tdDesc.dataset.label = "Security (CUSIP)";
      tdDesc.appendChild(el("div", "credit-inst", p.description));
      tdDesc.appendChild(el("div", "credit-sub mono-cell", `CUSIP ${p.cusip}${p.acquiredDate ? ` · Acq ${p.acquiredDate}` : ""}`));

      const tdBk = el("td");
      tdBk.dataset.label = "Collateral";
      tdBk.appendChild(el("span", `badge ${bucketBadgeClass(p.bucket)}`, p.bucketLabel));

      const tdNaic = el("td");
      tdNaic.dataset.label = "NAIC";
      tdNaic.appendChild(el("span", `badge ${naicBadgeClass(p.naicTier, p.isPlr)}`, p.naicDesignation));

      const tdCpn = el("td", "mono-cell");
      tdCpn.dataset.label = "Coupon";
      tdCpn.textContent = p.couponPct !== null && p.couponPct !== undefined ? `${Number(p.couponPct).toFixed(2)}%` : "—";

      const tdMat = el("td", "mono-cell");
      tdMat.dataset.label = "Maturity";
      tdMat.textContent = p.maturityDate || (p.maturityYear ? String(p.maturityYear) : "—");
      if (p.isExtensionWall) {
        tdMat.appendChild(el("div", "credit-sub", "2045+ wall"));
      }

      const tdBacv = el("td", "mono-cell");
      tdBacv.dataset.label = "BACV";
      tdBacv.appendChild(el("strong", "", fmtUsdM(p.bacvM)));
      tdBacv.appendChild(el("div", "credit-sub", `Par ${fmtUsdM(p.parM)}`));

      const tdFv = el("td", "mono-cell");
      tdFv.dataset.label = "Fair Value";
      tdFv.textContent = fmtUsdM(p.fairValueM);
      if (p.fvToParPct !== null && p.fvToParPct !== undefined) {
        tdFv.appendChild(el("div", "credit-sub", `${Number(p.fvToParPct).toFixed(1)}% par`));
      }

      const tdSrc = el("td");
      tdSrc.dataset.label = "Filing";
      tdSrc.appendChild(safeExternalLink(p.sourceUrl, `PDF p. ${p.page} ↗`, "source-link"));

      tr.append(tdIns, tdDesc, tdBk, tdNaic, tdCpn, tdMat, tdBacv, tdFv, tdSrc);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    bodyHost.appendChild(wrap);
  };

  const renderInsurersTable = () => {
    metaLine.textContent = `${insurers.length} flagship U.S. life-insurer general accounts (YE 2025 NAIC Annual Statements) · ${fmtUsdM(summary.bacvM)} combined specialized AI/DC carrying value`;
    const wrap = el("div", "table-wrap");
    wrap.setAttribute("tabindex", "0");
    const table = el("table", "matrix-table credit-table");
    const thead = el("thead");
    const hr = el("tr");
    for (const h of ["Insurer (NAIC #)", "CUSIPs", "BACV ($M)", "% Surplus / +AVR", "DC ABS / Single-Site", "Beignet / Neocloud", "PLR ($M)", "2045+ Wall", "Primary PDF"]) {
      hr.appendChild(el("th", "", h));
    }
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = el("tbody");
    for (const ins of insurers) {
      const tr = el("tr", "credit-summary-row");
      const td0 = el("td");
      td0.dataset.label = "Insurer";
      td0.appendChild(el("strong", "", ins.shortName));
      td0.appendChild(el("div", "credit-sub", `${ins.legalName} · NAIC #${ins.naicCode}`));

      const td1 = el("td", "mono-cell", String(ins.positionCount));
      td1.dataset.label = "CUSIPs";
      const td2 = el("td", "mono-cell", fmtUsdM(ins.bacvM));
      td2.dataset.label = "BACV";
      const td3 = el("td", "mono-cell", ins.pctOfSurplus ? `${ins.pctOfSurplus}% / ${ins.pctOfSurplusPlusAvr}%` : "Vol. 2 only");
      td3.dataset.label = "% Surplus / +AVR";
      const td4 = el("td", "mono-cell", `${fmtUsdM(ins.dcAbsBacvM)} / ${fmtUsdM(ins.singleSiteBacvM)}`);
      td4.dataset.label = "ABS / Single-Site";
      const td5 = el("td", "mono-cell", `${fmtUsdM(ins.beignetBacvM)} / ${fmtUsdM(ins.neocloudBacvM)}`);
      td5.dataset.label = "Beignet / Neocloud";
      const td6 = el("td", "mono-cell", fmtUsdM(ins.plrBacvM));
      td6.dataset.label = "PLR";
      const td7 = el("td", "mono-cell", `${fmtPct(ins.mat2045PlusPct)} (${fmtPct(ins.mat2045PlusExBeignetPct)} ex-B)`);
      td7.dataset.label = "2045+ Wall";
      const td8 = el("td");
      td8.dataset.label = "Filing";
      td8.appendChild(safeExternalLink(ins.filingUrl, "YE 2025 PDF ↗", "source-link"));
      tr.append(td0, td1, td2, td3, td4, td5, td6, td7, td8);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    bodyHost.appendChild(wrap);
  };

  const renderNaicTable = () => {
    metaLine.textContent = `NAIC sub-designation distribution across ${summary.positionCount || positions.length} CUSIPs: ${fmtPct(summary.naic1Pct)} NAIC 1 · ${fmtPct(summary.naic12Pct)} NAIC 1–2 · ${fmtPct(summary.naic3PlusPct)} NAIC 3+ · ${fmtUsdM(summary.plrBacvM)} PLR`;
    const wrap = el("div", "table-wrap");
    wrap.setAttribute("tabindex", "0");
    const table = el("table", "matrix-table credit-table");
    const thead = el("thead");
    const hr = el("tr");
    for (const h of ["NAIC Sub-Designation", "Tier", "CUSIPs", "BACV ($M)", "Share of Book", "Of Which PLR ($M)"]) {
      hr.appendChild(el("th", "", h));
    }
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = el("tbody");
    for (const row of naicBreakdown) {
      const tr = el("tr", "credit-summary-row");
      const td0 = el("td");
      td0.dataset.label = "Sub-Designation";
      td0.appendChild(el("span", `badge ${naicBadgeClass(row.tier, row.plrBacvM > 0)}`, row.subtier));
      const td1 = el("td", "mono-cell", `NAIC ${row.tier}`);
      td1.dataset.label = "Tier";
      const td2 = el("td", "mono-cell", String(row.positionCount));
      td2.dataset.label = "CUSIPs";
      const td3 = el("td", "mono-cell", fmtUsdM(row.bacvM));
      td3.dataset.label = "BACV";
      const td4 = el("td", "mono-cell", `${Number(row.sharePct).toFixed(2)}%`);
      td4.dataset.label = "Share";
      const td5 = el("td", "mono-cell", row.plrBacvM > 0 ? fmtUsdM(row.plrBacvM) : "—");
      td5.dataset.label = "PLR";
      tr.append(td0, td1, td2, td3, td4, td5);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    bodyHost.appendChild(wrap);
  };

  const renderMigrationsTable = () => {
    metaLine.textContent = "MetLife (MLIC) Q3 2026 Schedule D Part 3 acquisitions & downward NAIC rating migrations from YE 2025 provisional (IF) marks";
    const wrap = el("div", "table-wrap");
    wrap.setAttribute("tabindex", "0");
    const table = el("table", "matrix-table credit-table");
    const thead = el("thead");
    const hr = el("tr");
    for (const h of ["Event Type", "Issuer / Security", "NAIC Shift", "Par ($M)", "Statutory Filing Detail", "Source"]) {
      hr.appendChild(el("th", "", h));
    }
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = el("tbody");
    for (const m of migrationWatch) {
      const tr = el("tr", "credit-summary-row");
      const td0 = el("td");
      td0.dataset.label = "Event";
      const cls = m.eventType.includes("Downgrade") ? "status-pending" : "badge-compute";
      td0.appendChild(el("span", `badge ${cls}`, m.eventType));
      const td1 = el("td");
      td1.dataset.label = "Issuer";
      td1.appendChild(el("strong", "", m.issuer));
      td1.appendChild(el("div", "credit-sub mono-cell", `${m.insurer} · ${m.cusip}`));
      const td2 = el("td", "mono-cell", m.priorNaic && m.priorNaic !== "—" ? `${m.priorNaic} → ${m.newNaic}` : m.newNaic);
      td2.dataset.label = "NAIC Shift";
      const td3 = el("td", "mono-cell", fmtUsdM(m.parM));
      td3.dataset.label = "Par";
      const td4 = el("td", "", m.deltaNote);
      td4.dataset.label = "Detail";
      const td5 = el("td");
      td5.dataset.label = "Source";
      td5.appendChild(safeExternalLink(m.sourceUrl, `Q3 PDF p. ${m.sourcePage} ↗`, "source-link"));
      tr.append(td0, td1, td2, td3, td4, td5);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    bodyHost.appendChild(wrap);
  };

  const renderBody = () => {
    filterRow.classList.toggle("hidden", activeSubView !== "positions");
    bodyHost.replaceChildren();
    if (activeSubView === "insurers") renderInsurersTable();
    else if (activeSubView === "naic") renderNaicTable();
    else if (activeSubView === "migrations") renderMigrationsTable();
    else renderPositionsTable();
  };

  csvBtn.addEventListener("click", () => {
    const rows = getFilteredPositions();
    const header = [
      "insurer", "naicCode", "periodEnd", "section", "page", "cusip", "description",
      "bucket", "naicDesignation", "naicTier", "isPlr", "couponPct", "acquiredDate",
      "maturityDate", "maturityYear", "isExtensionWall", "parM", "costM", "bacvM",
      "fairValueM", "fvToParPct", "sourceUrl",
    ];
    const dataRows = rows.map((p) => header.map((k) => (p[k] === null || p[k] === undefined ? "" : p[k])));
    triggerCsvDownload(header, dataRows, `regwatch-insurer-schedule-d-${new Date().toISOString().slice(0, 10)}.csv`);
  });

  jsonBtn.addEventListener("click", () => {
    triggerDownload(
      JSON.stringify(schedDoc, null, 2),
      `regwatch-insurer-schedule-d-${new Date().toISOString().slice(0, 10)}.json`,
      "application/json"
    );
  });

  renderChart();
  renderBody();
  return section;
}
