/**
 * Compute & Power RegWatch — Live AI Infrastructure Credit & Financing Deal Tape (SEC EDGAR).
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

function fmtSizeM(amtM) {
  const n = Number(amtM) || 0;
  if (n <= 0) return "Lease / Backstop";
  if (n >= 1000) return `$${(n / 1000).toFixed(2)}B`;
  return `$${n.toLocaleString("en-US")}M`;
}

export function extractBackstopTag(deal) {
  const tenant = String(deal.tenant_name || "").toLowerCase();
  const rating = String(deal.tenant_rating_disclosed || "").toLowerCase();
  const raw = `${deal.creditBackstop || ""} ${deal.summary || ""}`.toLowerCase();
  if (tenant.includes("microsoft")) return { label: "Microsoft Contract", cls: "status-adopted" };
  if (raw.includes("google") || raw.includes("alphabet")) return { label: "Google Backstop", cls: "status-adopted" };
  if (tenant.includes("meta")) return { label: "Meta Sub. Lease", cls: "status-adopted" };
  if (rating.includes("aa-")) return { label: "AA- Tenant Lease", cls: "status-adopted" };
  if (tenant.includes("coreweave")) return { label: "CoreWeave Lease", cls: "status-pending" };
  if (deal.collateralType === "Lease-Backed (Other / Undisclosed)") return { label: "Tenant Undisclosed", cls: "status-exploratory" };
  if (deal.issuerCategory === "Hyperscaler") {
    return { label: "Corporate IG", cls: "status-compliance" };
  }
  if (deal.issuerCategory === "DC REIT") {
    if (String(deal.ticker || "").toUpperCase() === "IRM") {
      return { label: "HY REIT", cls: "status-pending" };
    }
    return { label: "Corporate IG", cls: "status-compliance" };
  }
  if (deal.collateralType === "GPU Hardware") return { label: "GPU-Backed SPV", cls: "status-pending" };
  if (deal.collateralType === "Corporate / All-Assets Secured") return { label: "Corporate Secured", cls: "status-exploratory" };
  if (deal.collateralType === "Corporate / Unsecured") {
    if (deal.instrument_type === "convertible") {
      return { label: "Unsecured Convertible", cls: "status-exploratory" };
    }
    return { label: "Corporate Unsecured", cls: "status-exploratory" };
  }
  return { label: "Secured Facility", cls: "status-exploratory" };
}

export function parseFixedCouponRange(list) {
  const rates = [];
  for (const d of list) {
    const bench = String(d.benchmark || "").toLowerCase();
    // Skip floating-rate and non-debt facilities (never treat SOFR/Euribor spreads or effective rates as fixed coupons)
    if (
      bench === "term_sofr" ||
      bench === "daily_compounded_sofr" ||
      bench === "floating_other" ||
      bench === "not_applicable"
    ) {
      continue;
    }
    if (
      typeof d.coupon_rate_pct === "number" &&
      Number.isFinite(d.coupon_rate_pct) &&
      d.coupon_rate_pct >= 0 &&
      d.coupon_rate_pct <= 25
    ) {
      rates.push(d.coupon_rate_pct);
      continue;
    }
    const txt = String(d.couponOrSpread || "");
    if (bench === "fixed") {
      const cleaned = txt.replace(/\([^)]*(?:oid|par|eff)[^)]*\)/gi, "");
      const matches = cleaned.match(/(\d+(?:\.\d+)?)\s*%/g);
      if (matches) {
        for (const m of matches) {
          const v = parseFloat(m);
          if (Number.isFinite(v) && v >= 0 && v <= 25) rates.push(v);
        }
      }
    } else if (bench === "mixed_fixed_floating") {
      const cleaned = txt
        .replace(/(?:sofr|euribor)\s*\+\s*\d+(?:\.\d+)?\s*%/gi, "")
        .replace(/\([^)]*(?:oid|par|eff)[^)]*\)/gi, "");
      const matches = cleaned.match(/(\d+(?:\.\d+)?)\s*%/g);
      if (matches) {
        for (const m of matches) {
          const v = parseFloat(m);
          if (Number.isFinite(v) && v >= 0 && v <= 25) rates.push(v);
        }
      }
    }
  }
  if (!rates.length) return null;
  const lo = Math.min(...rates);
  const hi = Math.max(...rates);
  return lo === hi ? `${lo.toFixed(2)}%` : `${lo.toFixed(2)}% – ${hi.toFixed(2)}%`;
}

export function renderCreditTapeView(creditDoc, docketsById, opts = {}) {
  const section = el("section", "matrix-section credit-tape-section");
  section.id = "credit-tape-section";

  const deals = Array.isArray(creditDoc && creditDoc.deals) ? creditDoc.deals : [];
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];

  const totalIssuers = new Set(deals.map((d) => d.ticker)).size;
  const headRow = el("div", "calc-head-row");
  const headText = el("div");
  headText.appendChild(el("h2", "section-heading", "AI Infrastructure Credit & Financing Deal Tape (SEC EDGAR)"));
  headText.appendChild(
    el(
      "p",
      "matrix-intro",
      `Primary SEC EDGAR 8-K, 6-K, and 424B2 financings across ${totalIssuers} public AI-infra issuers. Compare tenant credit quality, OID pricing, parent guarantees, and DSCR covenants directly against primary filings.`
    )
  );
  const headActions = el("div", "calc-head-actions");
  headActions.appendChild(
    createShareButton({
      label: "Share tape",
      className: "btn btn-outline btn-sm share-trigger-btn",
      ariaLabel: "Share tape: AI Infrastructure Credit Tape",
      getShareData: () => ({
        url: window.location.href,
        title: "AI Infrastructure Credit & Financing Deal Tape — Compute & Power RegWatch",
        text: `Live SEC EDGAR AI infrastructure credit tape across ${totalIssuers} public issuers on Compute & Power RegWatch`,
      }),
    })
  );
  headRow.append(headText, headActions);
  section.appendChild(headRow);
  if (selectedRegions.length && !selectedRegions.includes("US")) {
    section.appendChild(
      el(
        "p",
        "research-scope-note",
        `Note: SEC EDGAR filings track US-listed public issuers (region filter ${selectedRegions.join(" + ")} does not filter US SEC filings).`
      )
    );
  }

  // Reactive 4-Card Summary KPI Strip
  const kpiGrid = el("div", "calc-kpi-grid credit-kpi-grid");
  section.appendChild(kpiGrid);

  // Interactive Issuer Volume Bar Chart (click any bar to filter Credit Tape)
  const chartHost = el("div", "visual-strip-card");
  chartHost.id = "credit-visual-chart";
  section.appendChild(chartHost);

  const renderKpis = (filtered) => {
    kpiGrid.replaceChildren();
    const totalVolM = filtered.reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
    const unpricedM = filtered
      .filter((d) => d.formType === "424B2" || /preliminary/i.test(String(d.couponOrSpread || "")))
      .reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
    const revolverM = filtered
      .filter((d) => d.instrument_type === "revolver")
      .reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
    const repaidBridgeM = filtered
      .filter((d) => /repaid\s*(?:&|\/)\s*terminated/i.test(`${d.collateralSummary || ""} ${d.summary || ""}`))
      .reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
    const securedSpvM = filtered
      .filter((d) => d.instrumentType === "GPU-Backed Term Loan" || d.instrumentType === "Project Finance / SPV")
      .reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
    const uniqueIssuers = new Set(filtered.map((d) => d.ticker)).size;
    const latestDate = filtered.length ? filtered.map((d) => d.date).sort().reverse()[0] : "—";
    const rangeStr = parseFixedCouponRange(filtered) || "Floating / Lease";

    const volCaveats = [];
    if (unpricedM > 0) volCaveats.push(`$${(unpricedM / 1000).toFixed(1)}B unpriced 424B2`);
    if (revolverM > 0) volCaveats.push(`$${(revolverM / 1000).toFixed(1)}B revolvers`);
    if (repaidBridgeM > 0) volCaveats.push(`$${(repaidBridgeM / 1000).toFixed(1)}B repaid bridge`);
    const volSub = volCaveats.length
      ? `${filtered.length} of ${deals.length} filings (incl. ${volCaveats.join(", ")})`
      : `${filtered.length} of ${deals.length} SEC EDGAR filings`;

    const addKpi = (label, val, sub) => {
      const card = el("article", "calc-kpi-card");
      card.appendChild(el("div", "calc-kpi-label", label));
      card.appendChild(el("div", "calc-kpi-val", val));
      card.appendChild(el("div", "calc-kpi-sub", sub));
      kpiGrid.appendChild(card);
    };
    addKpi("Gross SEC Filings Volume", `$${(totalVolM / 1000).toFixed(1)}B`, volSub);
    addKpi(
      "GPU-Backed & Project SPVs",
      `$${(securedSpvM / 1000).toFixed(1)}B`,
      `${totalVolM > 0 ? Math.round((securedSpvM / totalVolM) * 100) : 0}% of filtered dollar volume`
    );
    addKpi("Fixed Coupon Range", rangeStr, "Straight fixed notes & convertibles (see Details for OID / currency)");
    addKpi("Public Issuers", `${uniqueIssuers} active`, `Latest SEC filing: ${latestDate}`);
  };

  // Filters Toolbar
  let activeCategory = "all";
  let activeCollateral = "all";
  let searchQuery = "";
  let sortState = { col: "date", dir: "desc" };
  let lastFiltered = [];
  const catBtns = [];
  const sortThs = [];

  const catCounts = new Map();
  for (const d of deals) {
    catCounts.set(d.issuerCategory, (catCounts.get(d.issuerCategory) || 0) + 1);
  }

  const wbBar = el("div", "workbench-toolbar");
  const sLbl = el("label", "sr-only", "Search SEC EDGAR credit deals");
  sLbl.htmlFor = "credit-search-input";
  const sInp = document.createElement("input");
  sInp.id = "credit-search-input";
  sInp.type = "search";
  sInp.className = "workbench-search";
  sInp.placeholder = "Search issuer, ticker, spread, Microsoft, Meta…";
  sInp.autocomplete = "off";
  sInp.addEventListener("input", () => {
    searchQuery = sInp.value;
    renderRows();
  });

  const catGroup = el("div", "segmented-toggle");
  catGroup.setAttribute("role", "group");
  catGroup.setAttribute("aria-label", "Filter credit deals by issuer category");
  for (const [cid, clabel] of [
    ["all", `All (${deals.length})`],
    ["Neocloud", `Neocloud (${catCounts.get("Neocloud") || 0})`],
    ["AI-HPC", `AI-HPC (${catCounts.get("AI-HPC") || 0})`],
    ["DC REIT", `DC REIT (${catCounts.get("DC REIT") || 0})`],
    ["Hyperscaler", `Hyperscaler (${catCounts.get("Hyperscaler") || 0})`],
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
    ["Lease-Backed (Other / Undisclosed)", "Lease-Backed (Other / Undisclosed)"],
    ["Data-Center Real Estate", "Data-Center Real Estate"],
    ["Corporate / All-Assets Secured", "Corporate / All-Assets Secured"],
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
      "issue_date",
      "ticker",
      "issuer",
      "issuerCategory",
      "instrumentType",
      "instrument_type",
      "currency",
      "principal_local_m",
      "amountUsdM",
      "issue_price",
      "couponOrSpread",
      "benchmark",
      "maturityDate",
      "collateralType",
      "tenant_name",
      "tenant_disclosure",
      "grid_region",
      "it_mw",
      "utility_mw",
      "parent_guarantee",
      "min_dscr",
      "collateralSummary",
      "creditBackstop",
      "formType",
      "accessionNumber",
      "sourceUrl",
    ];
    const rows = lastFiltered.map((d) => [
      d.date,
      d.issue_date || "",
      d.ticker,
      d.issuer,
      d.issuerCategory,
      d.instrumentType,
      d.instrument_type || "",
      d.currency || "USD",
      d.principal_local_m ?? d.amountUsdM,
      d.amountUsdM,
      d.issue_price ?? "not_disclosed",
      d.couponOrSpread,
      d.benchmark || "",
      d.maturityDate || "",
      d.collateralType,
      d.tenant_name || "",
      d.tenant_disclosure || "",
      d.grid_region || "",
      d.it_mw ?? "",
      d.utility_mw ?? "",
      d.parent_guarantee || "",
      d.min_dscr ?? "",
      d.collateralSummary,
      d.creditBackstop || "",
      d.formType,
      d.accessionNumber,
      d.sourceUrl,
    ]);
    triggerCsvDownload(headers, rows, `regwatch-ai-credit-tape-${new Date().toISOString().slice(0, 10)}.csv`);
  });
  const exportJsonBtn = el("button", "btn btn-outline btn-sm", "Export JSON");
  exportJsonBtn.type = "button";
  exportJsonBtn.id = "export-credit-json-btn";
  exportJsonBtn.addEventListener("click", () => {
    const today = new Date().toISOString().slice(0, 10);
    const payload = {
      source: "Compute & Power RegWatch (https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=credit)",
      exportedAt: new Date().toISOString(),
      dealCount: lastFiltered.length,
      deals: lastFiltered,
    };
    triggerDownload(JSON.stringify(payload, null, 2), `regwatch-ai-credit-tape-${today}.json`, "application/json");
  });
  rightBox.append(countMeta, exportBtn, exportJsonBtn);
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
    el("th", "", "Pricing & Maturity"),
    el("th", "", "Credit Wrap / Backstop"),
    el("th", "", "Collateral"),
    el("th", "", "Filing")
  );
  thead.appendChild(hr);
  tbl.appendChild(thead);

  const tbody = el("tbody");
  tbl.appendChild(tbody);
  wrap.appendChild(tbl);
  section.appendChild(wrap);

  const renderCreditVisual = () => {
    chartHost.replaceChildren();
    const scoped = deals.filter((d) => {
      if (activeCategory !== "all" && d.issuerCategory !== activeCategory) return false;
      if (activeCollateral !== "all" && d.collateralType !== activeCollateral) return false;
      return true;
    });
    const byIssuer = new Map();
    for (const d of scoped) {
      const key = d.ticker || d.issuer;
      const cur = byIssuer.get(key) || { key, label: `${d.issuer} (${d.ticker})`, volM: 0, count: 0, cat: d.issuerCategory };
      cur.volM += Number(d.amountUsdM) || 0;
      cur.count += 1;
      byIssuer.set(key, cur);
    }
    const items = Array.from(byIssuer.values())
      .filter((x) => x.volM > 0)
      .sort((a, b) => b.volM - a.volM)
      .slice(0, 8)
      .map((x) => ({
        key: x.key,
        label: x.label.length > 26 ? `${x.label.slice(0, 25)}…` : x.label,
        value: x.volM,
        valueLabel: `$${(x.volM / 1000).toFixed(1)}B (${x.count})`,
        tone: x.cat === "Neocloud" ? "alert" : x.cat === "AI-HPC" ? "accent" : "muted",
      }));

    if (items.length < 2) {
      chartHost.classList.add("hidden");
      return;
    }
    chartHost.classList.remove("hidden");
    const head = el("div", "visual-strip-head");
    head.appendChild(el("h3", "visual-strip-title", "Gross SEC Filing Volume by Issuer ($B)"));
    const legend = el("div", "visual-strip-legend");
    legend.append(
      el("span", "legend-pill legend-soon", "Neocloud"),
      el("span", "legend-pill legend-compute", "AI-HPC"),
      el("span", "legend-pill legend-muted", "REIT / Hyperscaler"),
      el("span", "visual-strip-hint", "Click any bar to filter")
    );
    head.appendChild(legend);
    chartHost.appendChild(head);

    const activeKey = searchQuery.trim()
      ? (items.find((it) => it.key.toLowerCase() === searchQuery.trim().toLowerCase()) || {}).key || null
      : null;

    chartHost.appendChild(
      renderHorizontalBarChart(items, {
        width: 740,
        leftPad: 175,
        rightPad: 110,
        rowHeight: 28,
        title: "Gross SEC EDGAR credit filing volume by public issuer",
        activeKey,
        onSelect: (it) => {
          searchQuery = searchQuery.trim().toLowerCase() === it.key.toLowerCase() ? "" : it.key;
          sInp.value = searchQuery;
          renderRows();
        },
      })
    );
  };

  const renderRows = () => {
    renderCreditVisual();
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
    renderKpis(matched);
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
      issTop.appendChild(el("span", "calc-row-status", d.issuerCategory));
      tdIss.appendChild(issTop);
      tdIss.appendChild(el("div", "venue-name", d.issuer));
      tr.appendChild(tdIss);

      const tdAmt = el("td", "date-stamp credit-amt-cell", fmtSizeM(d.amountUsdM));
      tdAmt.dataset.label = "Size";
      tr.appendChild(tdAmt);

      const tdPrice = el("td");
      tdPrice.dataset.label = "Pricing & Maturity";
      tdPrice.appendChild(el("div", "credit-price-main", d.couponOrSpread));
      const matStr = d.maturityDate ? ` · due ${d.maturityDate.slice(0, 7)}` : "";
      tdPrice.appendChild(el("div", "calc-row-status", `${d.instrumentType}${matStr}`));
      tr.appendChild(tdPrice);

      const tdWrap = el("td");
      tdWrap.dataset.label = "Credit Wrap / Backstop";
      const wrapTag = extractBackstopTag(d);
      tdWrap.appendChild(el("span", `badge ${wrapTag.cls}`, wrapTag.label));
      tr.appendChild(tdWrap);

      const tdCol = el("td");
      tdCol.dataset.label = "Collateral";
      tdCol.appendChild(el("span", "calc-row-status", d.collateralType));
      tr.appendChild(tdCol);

      const tdAct = el("td", "venue-action-cell");
      tdAct.dataset.label = "Filing";
      const actStack = el("div", "credit-act-stack");
      actStack.appendChild(safeExternalLink(d.sourceUrl, "EDGAR ↗", "credit-edgar-link"));
      const expBtn = el("button", "card-expand-btn credit-expand-btn", "Details ▾");
      expBtn.type = "button";
      expBtn.setAttribute("aria-expanded", "false");
      expBtn.setAttribute("aria-controls", detailId);
      actStack.appendChild(expBtn);
      tdAct.appendChild(actStack);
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
        const stA = el("a", "tariff-stress-link", "Open in Collateral Calculator →");
        const isIgIssuer =
          d.issuerCategory === "Hyperscaler" ||
          (d.issuerCategory === "DC REIT" && String(d.ticker || "").toUpperCase() !== "IRM");
        const credParam = isIgIssuer ? "ig" : "non_ig";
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
