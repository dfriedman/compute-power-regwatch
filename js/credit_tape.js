/**
 * Compute & Power RegWatch — Live AI Infrastructure Credit & Financing Deal Tape (SEC EDGAR).
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesSearch } from "./filters.js?v=20261214c";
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

function fmtSizeM(amtM) {
  const n = Number(amtM) || 0;
  if (n <= 0) return "Lease / Backstop";
  if (n >= 1000) return `$${(n / 1000).toFixed(2)}B`;
  return `$${n.toLocaleString("en-US")}M`;
}

export function renderCreditTapeView(creditDoc, docketsById) {
  const section = el("section", "matrix-section credit-tape-section");
  section.id = "credit-tape-section";

  const deals = Array.isArray(creditDoc && creditDoc.deals) ? creditDoc.deals : [];

  section.appendChild(el("h2", "section-heading", "AI Infrastructure Credit & Financing Deal Tape (SEC EDGAR)"));
  section.appendChild(
    el(
      "p",
      "matrix-intro",
      "Primary-source capital structure tape compiled directly from SEC EDGAR 8-K, 6-K, and 424B filings across public neoclouds, AI-HPC builders, data-center REITs, and hyperscalers. Click Details on any transaction for collateral structure, hyperscaler credit wraps, direct SEC EDGAR filings, and Stress-Tester links."
    )
  );

  // 4-Card Summary KPI Strip
  const totalVolM = deals.reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
  const securedSpvM = deals
    .filter((d) => d.instrumentType === "GPU-Backed Term Loan" || d.instrumentType === "Project Finance / SPV")
    .reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
  const uniqueIssuers = new Set(deals.map((d) => d.ticker)).size;
  const latestDate = deals.length ? deals.map((d) => d.date).sort().reverse()[0] : "—";

  const kpiGrid = el("div", "calc-kpi-grid credit-kpi-grid");
  const addKpi = (label, val, sub) => {
    const card = el("article", "calc-kpi-card");
    card.appendChild(el("div", "calc-kpi-label", label));
    card.appendChild(el("div", "calc-kpi-val", val));
    card.appendChild(el("div", "calc-kpi-sub", sub));
    kpiGrid.appendChild(card);
  };
  addKpi("Tracked SEC Deal Volume", `$${(totalVolM / 1000).toFixed(1)}B`, `${deals.length} primary EDGAR filings (2026 tape)`);
  addKpi(
    "GPU-Backed & Project SPV Debt",
    `$${(securedSpvM / 1000).toFixed(1)}B`,
    `${totalVolM > 0 ? Math.round((securedSpvM / totalVolM) * 100) : 0}% of tracked dollar volume`
  );
  addKpi("Spread Spectrum (2026 SPVs)", "5.96% – 9.88%", "AA-/Microsoft wraps ~6.0% vs. unbacked SPVs 8.5%–9.9%");
  addKpi("Public Issuers Tracked", `${uniqueIssuers} active`, `Latest SEC filing: ${latestDate}`);
  section.appendChild(kpiGrid);

  // Filters Toolbar
  let activeCategory = "all";
  let activeCollateral = "all";
  let searchQuery = "";
  let sortState = { col: "date", dir: "desc" };
  let lastFiltered = [];
  const catBtns = [];
  const sortThs = [];

  const wbBar = el("div", "workbench-toolbar");
  const sLbl = el("label", "sr-only", "Search SEC EDGAR credit deals");
  sLbl.htmlFor = "credit-search-input";
  const sInp = document.createElement("input");
  sInp.id = "credit-search-input";
  sInp.type = "search";
  sInp.className = "workbench-search";
  sInp.placeholder = "Search issuer, ticker, spread, tenant, Texas…";
  sInp.autocomplete = "off";
  sInp.addEventListener("input", () => {
    searchQuery = sInp.value;
    renderRows();
  });

  const catGroup = el("div", "segmented-toggle");
  catGroup.setAttribute("role", "group");
  catGroup.setAttribute("aria-label", "Filter credit deals by issuer category");
  for (const [cid, clabel] of [
    ["all", "All issuers"],
    ["Neocloud", "Neocloud"],
    ["AI-HPC", "AI-HPC"],
    ["DC REIT", "DC REIT"],
    ["Hyperscaler", "Hyperscaler"],
  ]) {
    const b = el("button", `segmented-btn${activeCategory === cid ? " active" : ""}`, clabel);
    b.type = "button";
    b.dataset.creditCat = cid;
    b.setAttribute("aria-pressed", activeCategory === cid ? "true" : "false");
    b.addEventListener("click", () => {
      activeCategory = cid;
      for (const btn of catBtns) {
        const on = btn.dataset.creditCat === activeCategory;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      }
      renderRows();
    });
    catBtns.push(b);
    catGroup.appendChild(b);
  }

  const colLbl = el("label", "sr-only", "Filter by collateral type");
  colLbl.htmlFor = "credit-collateral-select";
  const colSel = document.createElement("select");
  colSel.id = "credit-collateral-select";
  colSel.className = "calc-select credit-col-select";
  for (const [val, lbl] of [
    ["all", "All Collateral"],
    ["GPU Hardware", "GPU Hardware"],
    ["Hyperscaler Lease-Backed", "Hyperscaler Lease-Backed"],
    ["Data-Center Real Estate", "Data-Center Real Estate"],
    ["Corporate / Unsecured", "Corporate / Unsecured"],
  ]) {
    const o = document.createElement("option");
    o.value = val;
    o.textContent = lbl;
    colSel.appendChild(o);
  }
  colSel.addEventListener("change", () => {
    activeCollateral = colSel.value;
    renderRows();
  });

  const rightBox = el("div", "workbench-toolbar-right");
  const countMeta = el("span", "exposure-lens-meta");
  countMeta.id = "credit-count-meta";
  const exportBtn = el("button", "btn btn-outline btn-sm", "Export CSV");
  exportBtn.type = "button";
  exportBtn.id = "export-credit-csv-btn";
  exportBtn.addEventListener("click", () => {
    const headers = [
      "date",
      "ticker",
      "issuer",
      "issuerCategory",
      "instrumentType",
      "amountUsdM",
      "couponOrSpread",
      "maturityDate",
      "collateralType",
      "collateralSummary",
      "creditBackstop",
      "formType",
      "accessionNumber",
      "sourceUrl",
    ];
    const rows = lastFiltered.map((d) => [
      d.date || "",
      d.ticker || "",
      d.issuer || "",
      d.issuerCategory || "",
      d.instrumentType || "",
      d.amountUsdM ?? "",
      d.couponOrSpread || "",
      d.maturityDate || "",
      d.collateralType || "",
      d.collateralSummary || "",
      d.creditBackstop || "",
      d.formType || "",
      d.accessionNumber || "",
      d.sourceUrl || "",
    ]);
    triggerCsvDownload(headers, rows, `regwatch-ai-credit-tape-${new Date().toISOString().slice(0, 10)}.csv`);
  });
  rightBox.append(countMeta, exportBtn);

  wbBar.append(sLbl, sInp, catGroup, colLbl, colSel, rightBox);
  section.appendChild(wbBar);

  // Table
  const wrap = el("div", "table-wrap");
  const tbl = el("table", "matrix-table credit-table");
  tbl.id = "credit-tape-table";
  const thead = el("thead");
  const hr = el("tr");

  const makeSortTh = (label, colKey) => {
    const th = el("th");
    const btn = el("button", "sort-th-btn");
    btn.type = "button";
    btn.dataset.sortCol = colKey;
    const sp = el("span", "", label);
    const ar = el("span", "sort-th-arrow", "↕");
    ar.setAttribute("aria-hidden", "true");
    btn.append(sp, ar);
    const sync = () => {
      if (sortState.col === colKey) {
        th.setAttribute("aria-sort", sortState.dir === "asc" ? "ascending" : "descending");
        ar.textContent = sortState.dir === "asc" ? "↑" : "↓";
        btn.classList.add("is-sorted");
      } else {
        th.setAttribute("aria-sort", "none");
        ar.textContent = "↕";
        btn.classList.remove("is-sorted");
      }
    };
    btn.addEventListener("click", () => {
      if (sortState.col === colKey) sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
      else sortState = { col: colKey, dir: colKey === "date" || colKey === "amountUsdM" ? "desc" : "asc" };
      for (const t of sortThs) t._sync();
      renderRows();
    });
    th._sync = sync;
    sync();
    th.appendChild(btn);
    sortThs.push(th);
    return th;
  };

  hr.append(
    makeSortTh("Date", "date"),
    makeSortTh("Issuer / Vehicle", "issuer"),
    makeSortTh("Size", "amountUsdM"),
    el("th", "", "Pricing / Structure"),
    el("th", "", "Collateral"),
    makeSortTh("Maturity", "maturityDate"),
    el("th", "", "Filing")
  );
  thead.appendChild(hr);
  tbl.appendChild(thead);

  const tbody = el("tbody");
  tbl.appendChild(tbody);
  wrap.appendChild(tbl);
  section.appendChild(wrap);

  const renderRows = () => {
    tbody.replaceChildren();
    const matched = deals.filter((d) => {
      if (activeCategory !== "all" && d.issuerCategory !== activeCategory) return false;
      if (activeCollateral !== "all" && d.collateralType !== activeCollateral) return false;
      return matchesSearch(
        [
          d.ticker,
          d.issuer,
          d.issuerCategory,
          d.instrumentType,
          d.couponOrSpread,
          d.collateralType,
          d.collateralSummary,
          d.creditBackstop,
          d.summary,
          d.formType,
          d.accessionNumber,
        ],
        searchQuery
      );
    });

    const mult = sortState.dir === "asc" ? 1 : -1;
    matched.sort((a, b) => {
      if (sortState.col === "amountUsdM") return ((Number(a.amountUsdM) || 0) - (Number(b.amountUsdM) || 0)) * mult;
      return String(a[sortState.col] || "").localeCompare(String(b[sortState.col] || "")) * mult;
    });

    lastFiltered = matched;
    const filtVolM = matched.reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
    countMeta.textContent = `Showing ${matched.length} of ${deals.length} deals ($${(filtVolM / 1000).toFixed(1)}B)`;

    if (!matched.length) {
      const emptyTr = el("tr");
      const emptyTd = el("td", "date-stamp", "No SEC EDGAR credit deals match the current filters.");
      emptyTd.colSpan = 7;
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
      return;
    }

    let idx = 0;
    for (const d of matched) {
      const detailId = `credit-detail-${idx}`;
      idx += 1;

      const tr = el("tr", "credit-summary-row");

      const tdDate = el("td", "date-stamp", d.date);
      tdDate.dataset.label = "Date";
      tr.appendChild(tdDate);

      const tdIss = el("td");
      tdIss.dataset.label = "Issuer / Vehicle";
      const issTop = el("div", "credit-issuer-top");
      issTop.appendChild(el("span", "badge badge-agency", d.ticker));
      issTop.appendChild(el("span", "badge badge-secondary", d.issuerCategory));
      tdIss.appendChild(issTop);
      tdIss.appendChild(el("div", "venue-name", d.issuer));
      tr.appendChild(tdIss);

      const tdAmt = el("td", "date-stamp credit-amt-cell", fmtSizeM(d.amountUsdM));
      tdAmt.dataset.label = "Size";
      tr.appendChild(tdAmt);

      const tdPrice = el("td");
      tdPrice.dataset.label = "Pricing / Structure";
      tdPrice.appendChild(el("div", "credit-price-main", d.couponOrSpread));
      tdPrice.appendChild(el("div", "calc-row-status", d.instrumentType));
      tr.appendChild(tdPrice);

      const tdCol = el("td");
      tdCol.dataset.label = "Collateral";
      const colCls =
        d.collateralType === "GPU Hardware"
          ? "status-pending"
          : d.collateralType === "Hyperscaler Lease-Backed"
            ? "status-adopted"
            : "status-exploratory";
      tdCol.appendChild(el("span", `badge ${colCls}`, d.collateralType));
      tr.appendChild(tdCol);

      const tdMat = el("td", "date-stamp", d.maturityDate ? d.maturityDate.slice(0, 7) : "—");
      tdMat.dataset.label = "Maturity";
      tr.appendChild(tdMat);

      const tdAct = el("td", "venue-action-cell");
      tdAct.dataset.label = "Filing";
      const expBtn = el("button", "card-expand-btn credit-expand-btn", "Details ▾");
      expBtn.type = "button";
      expBtn.setAttribute("aria-expanded", "false");
      expBtn.setAttribute("aria-controls", detailId);
      tdAct.appendChild(expBtn);
      tr.appendChild(tdAct);

      // Expandable details row
      const detailTr = el("tr", "venue-detail-row hidden");
      detailTr.id = detailId;
      const detailTd = el("td", "venue-detail-cell");
      detailTd.colSpan = 7;

      const grid = el("div", "venue-detail-grid");
      const addItem = (lbl, txt) => {
        if (!txt) return;
        const box = el("div", "venue-detail-item");
        box.appendChild(el("div", "venue-detail-label", lbl));
        box.appendChild(el("div", "venue-detail-val", txt));
        grid.appendChild(box);
      };
      addItem("Transaction Summary", d.summary);
      addItem("Collateral & Covenant Structure", d.collateralSummary);
      addItem("Credit Backstop / Lead Arrangers", d.creditBackstop);
      addItem("SEC Filing Reference", `Form ${d.formType} · Accession ${d.accessionNumber} · CIK ${d.cik}`);

      const linkRow = el("div", "venue-detail-links");
      linkRow.appendChild(el("span", "badge badge-primary-doc", `SEC EDGAR ${d.formType}`));
      linkRow.appendChild(safeExternalLink(d.sourceUrl, "Open Primary SEC Filing ↗"));
      if (d.relatedDocketId && docketsById && docketsById.has(d.relatedDocketId)) {
        const dk = docketsById.get(d.relatedDocketId);
        const dkA = el("a", "", `Related Grid Docket: ${dk.docketNumber} →`);
        dkA.href = `#dockets/${encodeURIComponent(d.relatedDocketId)}`;
        linkRow.appendChild(dkA);
      }
      if (d.stressJurisdiction) {
        const stA = el("a", "tariff-stress-link", "Stress-test in Simulator →");
        const credParam = d.issuerCategory === "Hyperscaler" || d.issuerCategory === "DC REIT" ? "ig" : "non_ig";
        stA.href = `#exposure?mode=calculator&jur=${encodeURIComponent(d.stressJurisdiction)}&credit=${credParam}`;
        linkRow.appendChild(stA);
      }

      detailTd.append(grid, linkRow);
      detailTr.appendChild(detailTd);

      expBtn.addEventListener("click", () => {
        const willOpen = detailTr.classList.contains("hidden");
        detailTr.classList.toggle("hidden", !willOpen);
        expBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
        expBtn.textContent = willOpen ? "Hide ▴" : "Details ▾";
      });

      tbody.append(tr, detailTr);
    }
  };

  renderRows();
  return section;
}
