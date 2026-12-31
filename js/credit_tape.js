/**
 * Compute & Power RegWatch — Live AI Infrastructure Credit & Financing Deal Tape (SEC EDGAR).
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesSearch } from "./filters.js?v=20261231f";
import { classifyCreditDealMatch, getIssuerByKey, parseSearchQuery } from "./issuers.js?v=20261231f";
import { isIssuerDossierEnabled } from "./issuer_dossier_registry.js?v=20261231f";
import { triggerCsvDownload, triggerDownload } from "./csv.js?v=20261231f";
import { createShareButton } from "./share.js?v=20261231f";
import { createWatchButton } from "./watchlist.js?v=20261231f";
import { mountVisualStrip, renderHorizontalBarChart } from "./charts.js?v=20261231f";
import { renderStressRadarBanner } from "./stress_radar.js?v=20261231f";
import {
  buildMethodologyExportCsv,
  buildMethodologyExportObject,
  findCreditSupportRecord,
  findPublishedCreditSupportResult,
  findPublishedRefiResult,
  renderMethodologySurface,
  verifyCreditSupportEvidenceState,
  verifyMethodologyEvidenceState,
  verifyVisibleMethodologyRows,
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

function fmtSizeM(amtM) {
  const n = Number(amtM) || 0;
  if (n <= 0) return "Lease / Backstop";
  if (n >= 1000) {
    const roundedB = Math.round(n / 10 + 1e-9) / 100;
    return `$${roundedB.toFixed(2)}B`;
  }
  return `$${n.toLocaleString("en-US")}M`;
}

export function extractBackstopTag(deal) {
  if (deal && deal.id === "deal-2026-11-04-wulf-anthropic-google-backstop") {
    return { label: "Conditional Google Support", cls: "status-pending" };
  }
  if (deal && deal.id === "deal-2026-10-23-wulf-revolver-upsize-400m") {
    return { label: "Subsidiary Guaranteed", cls: "status-compliance" };
  }
  if (deal && deal.id === "deal-2026-11-30-corz-bridge-ddtl") {
    return { label: "Parent + Sub. Guarantee", cls: "status-adopted" };
  }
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

function isPreliminaryDeal(d) {
  if (!d) return false;
  return (
    String(d.formType || "").toUpperCase() === "424B2" ||
    /preliminary/i.test(String(d.summary || ""))
  );
}

export function buildOrdinaryCreditTapeExport(deals, stressRadar = null) {
  const list = Array.isArray(deals) ? deals : [];
  const csRes = stressRadar ? findPublishedCreditSupportResult(stressRadar) : null;
  const headers = [
    "date",
    "issue_date",
    "ticker",
    "issuer",
    "issuerCategory",
    "instrumentType",
    "instrument_type",
    "debt_principal_applicability",
    "currency",
    "principal_local_m",
    "amountUsdM",
    "aggregation_principal_usd_m",
    "drawn_cash_usd_m",
    "issued_lcs_usd_m",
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
    "contractTailLoanTerm",
    "contractTailDisclosedTerm",
    "contractTailExposure",
    "contractTailRecontractingTest",
    "contractTailCashTrap",
    "contractTailParentRecourse",
    "contractTailAgreementUrl",
    "formType",
    "accessionNumber",
    "sourceUrl",
  ];
  const jsonDeals = [];
  const rows = [];
  for (const d of list) {
    const isNonPrincipal =
      d.instrument_type === "lease_credit_support" || !(Number(d.amountUsdM) > 0);
    const applicability = isNonPrincipal ? "not_applicable" : "applicable";
    const principalLocal = isNonPrincipal ? null : (d.principal_local_m ?? d.amountUsdM);
    const amountUsd = isNonPrincipal ? null : d.amountUsdM;
    const aggPrincipalUsd = isNonPrincipal ? 0 : (Number(d.amountUsdM) || 0);
    const csRec =
      csRes && csRes.status === "ok" && Array.isArray(csRes.records)
        ? csRes.records.find((r) => r && r.dealId === d.id) || null
        : null;
    const csAmt = (csRec && csRec.amount) || (d.creditSupport && d.creditSupport.amount) || null;
    const drawnCashUsdM =
      csAmt && typeof csAmt.drawnCashUsdM === "number" && Number.isFinite(csAmt.drawnCashUsdM)
        ? csAmt.drawnCashUsdM
        : null;
    const issuedLcsUsdM =
      csAmt && typeof csAmt.issuedLcsUsdM === "number" && Number.isFinite(csAmt.issuedLcsUsdM)
        ? csAmt.issuedLcsUsdM
        : null;
    const effectiveBackstop = csRec ? csRec.shortLabel : (d.creditBackstop || "");

    rows.push([
      d.date,
      d.issue_date || "",
      d.ticker,
      d.issuer,
      d.issuerCategory,
      d.instrumentType,
      d.instrument_type || "",
      applicability,
      d.currency || "USD",
      principalLocal === null ? "" : principalLocal,
      amountUsd === null ? "" : amountUsd,
      aggPrincipalUsd,
      drawnCashUsdM === null ? "" : drawnCashUsdM,
      issuedLcsUsdM === null ? "" : issuedLcsUsdM,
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
      effectiveBackstop,
      d.contractTail?.loanTermLabel || "",
      d.contractTail?.disclosedContractTerm || "",
      d.contractTail?.tailExposure || "",
      d.contractTail?.recontractingTest || "",
      d.contractTail?.cashTrapAndFloor || "",
      d.contractTail?.parentRecourse || "",
      d.contractTail?.agreementUrl || "",
      d.formType,
      d.accessionNumber,
      d.sourceUrl,
    ]);

    const clone = {
      ...d,
      debt_principal_applicability: applicability,
      principal_local_m: principalLocal,
      amountUsdM: amountUsd,
      aggregation_principal_usd_m: aggPrincipalUsd,
      drawn_cash_usd_m: drawnCashUsdM,
      issued_lcs_usd_m: issuedLcsUsdM,
    };
    if (csRec) {
      clone.creditBackstop = csRec.shortLabel;
      clone.creditSupport = csRec;
    }
    jsonDeals.push(clone);
  }
  return { headers, rows, jsonDeals };
}

export function renderCreditTapeView(creditDoc, docketsById, opts = {}) {
  const section = el("section", "matrix-section credit-tape-section");
  section.id = "credit-tape-section";

  const deals = Array.isArray(creditDoc && creditDoc.deals) ? creditDoc.deals : [];
  const reviewedThrough = String((creditDoc && creditDoc.lastUpdated) || "").trim();
  const wireEvents = Array.isArray(opts.events) ? opts.events : [];
  const postCutoffSecEvents = reviewedThrough
    ? wireEvents.filter(
        (ev) =>
          ev &&
          String(ev.agency || "").toUpperCase() === "SEC" &&
          String(ev.publishedDate || "") > reviewedThrough
      )
    : [];
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];

  const totalIssuers = new Set(deals.map((d) => d.ticker)).size;
  const principalTotalCount = deals.filter((d) => Number(d.amountUsdM) > 0).length;
  const nonPrincipalTotalCount = deals.length - principalTotalCount;
  const headRow = el("div", "calc-head-row");
  const headText = el("div");
  headText.appendChild(el("h2", "section-heading", "AI Infrastructure Credit & Financing Deal Tape (SEC EDGAR)"));
  headText.appendChild(
    el(
      "p",
      "matrix-intro",
      `Reviewed SEC EDGAR 8-K, 6-K, and 424B2 records across ${totalIssuers} public AI-infra issuers (${principalTotalCount} amount-bearing filings${nonPrincipalTotalCount ? ` + ${nonPrincipalTotalCount} non-principal lease/backstop` : ""}${reviewedThrough ? ` · Credit Tape snapshot ${reviewedThrough}` : ""}). Gross totals reflect filed facility/offering amounts (not net outstanding debt or contractual backstop caps).`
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
        `Scope: SEC EDGAR filings track US-listed public issuers. Your ${selectedRegions.join(" + ")} geography filter is preserved for geographically scoped views.`
      )
    );
  }

  // Neocloud Stress Radar summary card (compact live signal strip)
  const stressBanner = renderStressRadarBanner(opts.stressRadar, {
    onOpenStressTab: opts.onOpenStressTab,
  });
  if (stressBanner) {
    section.appendChild(stressBanner);
  }

  // Missing-record alert, active focus bar & post-cutoff Wire notice
  const alertHost = el("div", "credit-alert-host");
  const focusHost = el("div", "credit-focus-host");
  const postCutoffHost = el("div", "credit-post-cutoff-host");
  section.append(alertHost, focusHost, postCutoffHost);

  // Interactive Issuer Volume Bar Chart (click any bar to filter Credit Tape)
  const chartHost = el("div", "visual-strip-card");
  chartHost.id = "credit-visual-chart";
  section.appendChild(chartHost);

  // Filters Toolbar (URL-reproducible)
  const initP = opts.initialParams || {};
  const validCats = new Set(["all", "Neocloud", "AI-HPC", "DC REIT", "Hyperscaler"]);
  let activeCategory = validCats.has(initP.cat) ? initP.cat : "all";
  let activeCollateral = String(initP.col || "all");
  let focusedDealId = String(initP.deal || "").trim();
  let focusedDealIds = Array.isArray(initP.ids)
    ? initP.ids.filter(Boolean)
    : typeof initP.ids === "string" && initP.ids.trim()
      ? initP.ids.split(",").map((x) => x.trim()).filter(Boolean)
      : [];
  let focusedSubjectId = String(initP.subject || "").trim();
  let focusedRuleId = String(initP.rule || "").trim();
  let focusedRuleVersion = String(initP.ver || "").trim();
  let focusedCutoff = String(initP.cutoff || "").trim();
  let focusedSnapshot = String(initP.snap || "").trim();
  let searchQuery = String(initP.q || "");
  const validSortCols = new Set(["date", "issuer", "amountUsdM"]);
  let sortState = {
    col: validSortCols.has(initP.sort) ? initP.sort : "date",
    dir: initP.dir === "asc" ? "asc" : "desc",
  };
  let lastFiltered = [];
  let isCurrentVintageMismatched = false;
  const catBtns = [];
  const sortThs = [];

  const clearFocusedComparison = () => {
    focusedDealId = "";
    focusedDealIds = [];
    focusedSubjectId = "";
    focusedRuleId = "";
    focusedRuleVersion = "";
    focusedCutoff = "";
    focusedSnapshot = "";
  };

  const emitParams = (replaceOnly = false) => {
    if (typeof opts.onParamsChange === "function") {
      const hasRuleScope = Boolean(focusedDealIds.length || focusedDealId) && Boolean(focusedRuleId);
      opts.onParamsChange(
        {
          cat: activeCategory !== "all" ? activeCategory : "",
          col: activeCollateral !== "all" ? activeCollateral : "",
          deal: focusedDealId || "",
          ids: focusedDealIds.length ? focusedDealIds.join(",") : "",
          subject: focusedDealIds.length && focusedSubjectId ? focusedSubjectId : "",
          rule: hasRuleScope ? focusedRuleId : "",
          ver: hasRuleScope && focusedRuleVersion ? focusedRuleVersion : "",
          cutoff: hasRuleScope && focusedCutoff ? focusedCutoff : "",
          snap: hasRuleScope && focusedSnapshot ? focusedSnapshot : "",
          q: searchQuery.trim(),
          sort: sortState.col !== "date" ? sortState.col : "",
          dir: sortState.col !== "date" || sortState.dir !== "desc" ? sortState.dir : "",
        },
        { replace: replaceOnly }
      );
    }
  };

  const catCounts = new Map();
  for (const d of deals) {
    catCounts.set(d.issuerCategory, (catCounts.get(d.issuerCategory) || 0) + 1);
  }

  const wbBar = el("div", "workbench-toolbar");
  const sLbl = el("label", "sr-only", "Filter these SEC EDGAR credit deals");
  sLbl.htmlFor = "credit-search-input";
  const sInp = document.createElement("input");
  sInp.id = "credit-search-input";
  sInp.type = "search";
  sInp.className = "workbench-search";
  sInp.placeholder = "Filter these deals (issuer, ticker, spread, tenant…)";
  sInp.autocomplete = "off";
  sInp.value = searchQuery;
  let searchTimer = null;
  sInp.addEventListener("input", () => {
    searchQuery = sInp.value;
    renderRows();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => emitParams(true), 180);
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
      clearFocusedComparison();
      for (const btn of catBtns) {
        const on = btn.dataset.creditCat === activeCategory;
        btn.classList.toggle("active", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      }
      emitParams(false);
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
  colSel.value = Array.from(colSel.options).some((o) => o.value === activeCollateral) ? activeCollateral : "all";
  activeCollateral = colSel.value;
  colSel.addEventListener("change", () => {
    activeCollateral = colSel.value;
    clearFocusedComparison();
    emitParams(false);
    renderRows();
  });

  const rightBox = el("div", "workbench-toolbar-right");
  const countMeta = el("span", "exposure-lens-meta");
  countMeta.id = "credit-count-meta";
  const exportBtn = el("button", "btn btn-outline btn-sm", "Export CSV");
  exportBtn.type = "button";
  exportBtn.id = "export-credit-csv-btn";
  exportBtn.addEventListener("click", () => {
    if (isCurrentVintageMismatched) return;
    const { headers, rows } = buildOrdinaryCreditTapeExport(lastFiltered, opts.stressRadar);
    triggerCsvDownload(headers, rows, `regwatch-ai-credit-tape-${new Date().toISOString().slice(0, 10)}.csv`);
  });
  const exportJsonBtn = el("button", "btn btn-outline btn-sm", "Export JSON");
  exportJsonBtn.type = "button";
  exportJsonBtn.id = "export-credit-json-btn";
  exportJsonBtn.addEventListener("click", () => {
    if (isCurrentVintageMismatched) return;
    const today = new Date().toISOString().slice(0, 10);
    const { jsonDeals } = buildOrdinaryCreditTapeExport(lastFiltered, opts.stressRadar);
    const payload = {
      source: "Compute & Power RegWatch (https://dfriedman.github.io/compute-power-regwatch/#exposure?mode=credit)",
      exportedAt: new Date().toISOString(),
      dealCount: jsonDeals.length,
      deals: jsonDeals,
    };
    triggerDownload(JSON.stringify(payload, null, 2), `regwatch-ai-credit-tape-${today}.json`, "application/json");
  });
  rightBox.append(countMeta, exportBtn, exportJsonBtn);
  wbBar.append(sLbl, sInp, catGroup, colLbl, colSel, rightBox);
  section.appendChild(wbBar);

  // Table
  const wrap = el("div", "table-wrap");
  wrap.setAttribute("tabindex", "0");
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
      emitParams(false);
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
      chartHost.replaceChildren();
      chartHost.classList.add("hidden");
      return;
    }
    chartHost.classList.remove("hidden");

    const parsedQ = parseSearchQuery(searchQuery);
    const activeKey = searchQuery.trim()
      ? (
          items.find((it) => {
            if (it.key.toLowerCase() === searchQuery.trim().toLowerCase()) return true;
            if (parsedQ.matchedIssuers.length === 1) {
              return (parsedQ.matchedIssuers[0].tickers || []).some(
                (t) => t.toLowerCase() === it.key.toLowerCase()
              );
            }
            return false;
          }) || {}
        ).key || null
      : null;

    const svg = renderHorizontalBarChart(items, {
      width: 780,
      leftPad: 185,
      rightPad: 125,
      rowHeight: 24,
      title: "Gross SEC EDGAR credit filing volume by public issuer",
      activeKey,
      onSelect: (it) => {
        searchQuery = searchQuery.trim().toLowerCase() === it.key.toLowerCase() ? "" : it.key;
        clearFocusedComparison();
        sInp.value = searchQuery;
        emitParams(false);
        renderRows();
      },
    });
    mountVisualStrip(chartHost, {
      chartKey: "credit-tape",
      title: "Gross SEC Filing Volume by Issuer ($B)",
      legendNodes: [
        el("span", "legend-pill legend-soon", "Neocloud"),
        el("span", "legend-pill legend-compute", "AI-HPC"),
        el("span", "legend-pill legend-muted", "REIT / Hyperscaler"),
        el("span", "visual-strip-hint", "Click any bar to filter"),
      ],
      chartEl: svg,
    });
  };

  const evaluateEvidenceState = () => {
    if (!focusedRuleId) {
      return { state: "none", ruleId: "", mismatchCode: "", vintageStatus: "", reason: "", result: null, verifiedHref: null };
    }
    if (focusedRuleId === "credit_support_v1") {
      return verifyCreditSupportEvidenceState({
        stressRadar: opts.stressRadar,
        deals,
        requestedIds: focusedDealIds,
        requestedDealId: focusedDealId,
        requestedVersion: focusedRuleVersion,
        requestedCutoff: focusedCutoff,
        requestedSnapshot: focusedSnapshot,
      });
    }
    return verifyMethodologyEvidenceState({
      ruleId: focusedRuleId,
      requestedIds: focusedDealIds,
      requestedSubjectId: focusedSubjectId,
      requestedVersion: focusedRuleVersion,
      requestedSnapshot: focusedSnapshot,
      deals,
      stressRadar: opts.stressRadar,
    });
  };

  const resetAllDeals = () => {
    clearFocusedComparison();
    activeCategory = "all";
    activeCollateral = "all";
    searchQuery = "";
    sInp.value = "";
    colSel.value = "all";
    for (const btn of catBtns) {
      const on = btn.dataset.creditCat === "all";
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
    }
    emitParams(false);
    renderRows();
  };

  const renderFocusAndAlerts = (evidenceState) => {
    alertHost.replaceChildren();
    focusHost.replaceChildren();
    const dealById = new Map(deals.map((d) => [d.id, d]));

    if (focusedDealId && !dealById.has(focusedDealId)) {
      const alert = el("div", "banner banner-amber");
      alert.id = "credit-missing-alert";
      alert.setAttribute("role", "alert");
      alert.appendChild(
        el("span", "", `Deal record "${focusedDealId}" is not in the current Credit Tape. Showing remaining matching deals below.`)
      );
      const clr = el("button", "btn btn-outline btn-sm", "Show all deals");
      clr.type = "button";
      clr.dataset.action = "show-all-deals";
      clr.addEventListener("click", resetAllDeals);
      alert.appendChild(clr);
      alertHost.appendChild(alert);
      return;
    }

    if (focusedRuleId && (evidenceState.state === "mismatch" || evidenceState.state === "held")) {
      const alert = el("div", "banner banner-amber");
      alert.id = "credit-methodology-mismatch-alert";
      alert.dataset.evidenceState = evidenceState.state;
      alert.dataset.mismatchCode = evidenceState.mismatchCode || "";
      alert.dataset.ruleId = focusedRuleId;
      alert.setAttribute("role", "alert");
      alert.appendChild(el("span", "", evidenceState.reason));
      const actions = el("div", "evidence-focus-actions");
      if (evidenceState.verifiedHref) {
        const isCs = focusedRuleId === "credit_support_v1";
        const openVerified = el("a", "btn btn-primary btn-sm", isCs ? "Open current calculation" : "Open verified comparison");
        openVerified.href = evidenceState.verifiedHref;
        openVerified.dataset.action = isCs ? "open-current-calculation" : "open-verified-comparison";
        actions.appendChild(openVerified);
      }
      const clr = el("button", "btn btn-outline btn-sm", "Show all deals");
      clr.type = "button";
      clr.dataset.action = "show-all-deals";
      clr.addEventListener("click", resetAllDeals);
      actions.appendChild(clr);
      alert.appendChild(actions);
      alertHost.appendChild(alert);
      return;
    }

    if (focusedDealIds.length) {
      const uniqueExisting = [];
      const seenExisting = new Set();
      for (const id of focusedDealIds) {
        if (dealById.has(id) && !seenExisting.has(id)) {
          seenExisting.add(id);
          uniqueExisting.push(id);
        }
      }
      if (!uniqueExisting.length) {
        const alert = el("div", "banner banner-amber");
        alert.id = "credit-missing-alert";
        alert.setAttribute("role", "alert");
        alert.appendChild(el("span", "", "Requested deal records are unavailable in the current Credit Tape."));
        const clr = el("button", "btn btn-outline btn-sm", "Show all deals");
        clr.type = "button";
        clr.dataset.action = "show-all-deals";
        clr.addEventListener("click", resetAllDeals);
        alert.appendChild(clr);
        alertHost.appendChild(alert);
        return;
      }
      const bar = el("div", "evidence-focus-bar");
      bar.id = "credit-focus-bar";
      const info = el("div", "evidence-focus-info");
      const csPubForBar = findPublishedCreditSupportResult(opts.stressRadar);
      const isPairAB =
        uniqueExisting.length === 2 &&
        uniqueExisting.includes("deal-2026-11-04-wulf-anthropic-google-backstop") &&
        uniqueExisting.includes("deal-2026-10-23-wulf-revolver-upsize-400m");
      if (evidenceState.state === "verified" && evidenceState.result && evidenceState.ruleId === "credit_support_v1") {
        const mres = evidenceState.result;
        bar.dataset.evidenceState = "verified";
        bar.dataset.ruleId = "credit_support_v1";
        if (isPairAB && mres.pairSummaryAB) {
          bar.dataset.csPairAb = "true";
          info.appendChild(
            el("strong", "", "Rule credit_support_v1 — WULF Scoped Pair (1 $400M Debt Facility + 1 Lease-Support Record)")
          );
          info.appendChild(el("span", "evidence-focus-meta", mres.pairSummaryAB.summary));
        } else {
          info.appendChild(
            el("strong", "", `Rule credit_support_v1 (${uniqueExisting.length} scoped SEC ${uniqueExisting.length === 1 ? "record" : "records"})`)
          );
          info.appendChild(
            el("span", "evidence-focus-meta", `Credit-support evidence reviewed through ${mres.reviewedThrough} · v${mres.ruleVersion} · Credit Tape snapshot ${mres.snapshot}`)
          );
        }
      } else if (evidenceState.state === "verified" && evidenceState.result) {
        const mres = evidenceState.result;
        const subjDeal = dealById.get(mres.subjectId);
        const peerCount = mres.peerIds.length;
        bar.dataset.evidenceState = "verified";
        bar.dataset.vintageStatus = evidenceState.vintageStatus;
        info.appendChild(
          el(
            "strong",
            "",
            `Rule ${mres.ruleId}: Subject (${subjDeal.ticker} · ${subjDeal.issuer}) vs. ${peerCount} ${peerCount === 1 ? "peer" : "peers"}`
          )
        );
        const metaText =
          evidenceState.vintageStatus === "exact_vintage"
            ? `Showing the exact ${mres.observationIds.length} source filings that supplied this calculation · v${mres.ruleVersion} · Snapshot ${mres.snapshot}`
            : `Showing current published evidence for ${mres.ruleId} (v${mres.ruleVersion} · Snapshot ${mres.snapshot}; original link vintage not specified)`;
        info.appendChild(el("span", "evidence-focus-meta", metaText));
      } else {
        info.appendChild(
          el("strong", "", `Focused deal comparison (${uniqueExisting.length} ${uniqueExisting.length === 1 ? "deal" : "deals"})`)
        );
        if (isPairAB && csPubForBar && csPubForBar.status === "ok" && csPubForBar.pairSummaryAB) {
          bar.dataset.csPairAb = "true";
          info.appendChild(el("span", "evidence-focus-meta", csPubForBar.pairSummaryAB.summary));
        }
      }
      const clr = el("button", "btn btn-subtle btn-sm", "Show all deals ×");
      clr.type = "button";
      clr.dataset.action = "show-all-deals";
      clr.addEventListener("click", resetAllDeals);
      bar.append(info, clr);
      focusHost.appendChild(bar);
      return;
    }

    if (focusedDealId) {
      const d = dealById.get(focusedDealId);
      const bar = el("div", "evidence-focus-bar");
      bar.id = "credit-focus-bar";
      const info = el("div", "evidence-focus-info");
      info.appendChild(el("strong", "", `Focused deal: ${d.ticker} — ${d.issuer}`));
      info.appendChild(el("span", "evidence-focus-meta", `${fmtSizeM(d.amountUsdM)} · ${d.couponOrSpread} · ${d.date}`));
      const actions = el("div", "evidence-focus-actions");
      if (d.ticker) {
        const issBtn = el("button", "btn btn-outline btn-sm", `All ${d.ticker} deals`);
        issBtn.type = "button";
        issBtn.addEventListener("click", () => {
          clearFocusedComparison();
          searchQuery = d.ticker;
          sInp.value = searchQuery;
          emitParams(false);
          renderRows();
        });
        actions.appendChild(issBtn);
      }
      const clr = el("button", "btn btn-subtle btn-sm", "Show all deals ×");
      clr.type = "button";
      clr.dataset.action = "show-all-deals";
      clr.addEventListener("click", resetAllDeals);
      actions.appendChild(clr);
      bar.append(info, actions);
      focusHost.appendChild(bar);
    }
  };

  const renderRows = () => {
    tbody.replaceChildren();
    const idSet = focusedDealIds.length ? new Set(focusedDealIds) : null;
    const validFocusedDeal = focusedDealId && deals.some((d) => d.id === focusedDealId);
    const parsedQuery = parseSearchQuery(searchQuery);
    const matchInfoById = new Map();
    const matched = deals.filter((d) => {
      if (validFocusedDeal && d.id !== focusedDealId) return false;
      if (idSet && !idSet.has(d.id)) return false;
      if (activeCategory !== "all" && d.issuerCategory !== activeCategory) return false;
      if (activeCollateral !== "all" && d.collateralType !== activeCollateral) return false;
      const m = classifyCreditDealMatch(d, parsedQuery);
      if (!m) return false;
      matchInfoById.set(d.id, m);
      return true;
    });

    // Verify both URL provenance AND the final visible rows after all active filters
    const baseEvidenceState = evaluateEvidenceState();
    const evidenceState =
      baseEvidenceState.ruleId === "credit_support_v1"
        ? baseEvidenceState
        : verifyVisibleMethodologyRows(baseEvidenceState, matched);
    const isVerifiedEvidence = evidenceState.state === "verified" && Boolean(evidenceState.result);
    const verifiedSubjectId = isVerifiedEvidence && evidenceState.result.subjectId ? evidenceState.result.subjectId : "";
    const csResultLive = findPublishedCreditSupportResult(opts.stressRadar);
    const csVintageMismatched =
      focusedRuleId === "credit_support_v1" && (evidenceState.state === "mismatch" || evidenceState.state === "held");
    isCurrentVintageMismatched = csVintageMismatched;
    // Prevent generic table exports from silently exporting a mismatched historical vintage view
    exportBtn.hidden = csVintageMismatched;
    exportBtn.disabled = csVintageMismatched;
    exportBtn.classList.toggle("hidden", csVintageMismatched);
    exportJsonBtn.hidden = csVintageMismatched;
    exportJsonBtn.disabled = csVintageMismatched;
    exportJsonBtn.classList.toggle("hidden", csVintageMismatched);
    renderFocusAndAlerts(evidenceState);
    renderCreditVisual();

    const mult = sortState.dir === "asc" ? 1 : -1;
    matched.sort((a, b) => {
      // Only pin Subject row first when destination evidence verification passed on visible rows
      if (isVerifiedEvidence && verifiedSubjectId && idSet) {
        const sa = a.id === verifiedSubjectId ? 0 : 1;
        const sb = b.id === verifiedSubjectId ? 0 : 1;
        if (sa !== sb) return sa - sb;
      }
      // Keep borrower-group deals grouped ahead of tenant/related deals when an issuer query is active
      if (parsedQuery.matchedIssuers.length > 0) {
        const ra = matchInfoById.get(a.id)?.role === "borrower" ? 0 : 1;
        const rb = matchInfoById.get(b.id)?.role === "borrower" ? 0 : 1;
        if (ra !== rb) return ra - rb;
      }
      if (sortState.col === "amountUsdM") return ((Number(a.amountUsdM) || 0) - (Number(b.amountUsdM) || 0)) * mult;
      return String(a[sortState.col] || "").localeCompare(String(b[sortState.col] || "")) * mult;
    });

    lastFiltered = matched;
    const fmtVol = (sumM) => {
      const n = Number(sumM) || 0;
      if (n >= 1000) {
        const roundedB = Math.round(n / 10 + 1e-9) / 100;
        return `$${roundedB.toFixed(2)}B`;
      }
      return `$${Math.round(n)}M`;
    };
    const describeDealBucket = (list, { prefix = "", backstopOnly = false } = {}) => {
      const withPrin = list.filter((d) => Number(d.amountUsdM) > 0);
      const noPrin = list.filter((d) => !(Number(d.amountUsdM) > 0));
      const volM = withPrin.reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
      const prelimDeals = withPrin.filter(isPreliminaryDeal);
      const prelimM = prelimDeals.reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
      const subParts = [];
      if (withPrin.length) {
        const prelimNote = prelimM > 0 ? ` incl. ${fmtVol(prelimM)} prelim. 424B2` : "";
        const backstopNote = backstopOnly ? " — separate obligor, not contractual support cap" : "";
        subParts.push(
          `${withPrin.length} ${prefix ? `${prefix} ` : ""}${withPrin.length === 1 ? "debt filing" : "debt filings"} (${fmtVol(volM)}${prelimNote}${backstopNote})`
        );
      }
      if (noPrin.length) {
        subParts.push(
          `${noPrin.length} ${noPrin.length === 1 ? "lease/backstop" : "leases/backstops"} (no debt principal)`
        );
      }
      return subParts.join(" + ");
    };

    const cutoffSuffix = reviewedThrough ? ` · Reviewed through ${reviewedThrough}` : "";
    if (parsedQuery.matchedIssuers.length > 0) {
      const borrowerDeals = matched.filter((d) => matchInfoById.get(d.id)?.role === "borrower");
      const relatedDeals = matched.filter((d) => matchInfoById.get(d.id)?.role !== "borrower");
      const issLabel = parsedQuery.matchedIssuers[0].name;
      const parts = [];
      if (borrowerDeals.length) {
        parts.push(describeDealBucket(borrowerDeals, { prefix: `${issLabel} borrower` }));
      }
      if (relatedDeals.length) {
        const allBackstop = relatedDeals.every((d) => matchInfoById.get(d.id)?.role === "backstop");
        parts.push(
          describeDealBucket(relatedDeals, {
            prefix: allBackstop ? "backstop-linked" : "tenant/related",
            backstopOnly: allBackstop,
          })
        );
      }
      countMeta.textContent = parts.length
        ? `Showing ${matched.length} ${matched.length === 1 ? "record" : "records"}: ${parts.join(" · ")}${cutoffSuffix}`
        : `Showing 0 of ${deals.length} records${cutoffSuffix}`;
    } else {
      const withPrin = matched.filter((d) => Number(d.amountUsdM) > 0);
      const noPrin = matched.filter((d) => !(Number(d.amountUsdM) > 0));
      const filtVolM = withPrin.reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
      const prelimM = withPrin
        .filter(isPreliminaryDeal)
        .reduce((acc, d) => acc + (Number(d.amountUsdM) || 0), 0);
      const prelimNote = prelimM > 0 ? `, incl. ${fmtVol(prelimM)} prelim. 424B2` : "";
      const noPrinNote = noPrin.length
        ? ` + ${noPrin.length} ${noPrin.length === 1 ? "lease/backstop" : "leases/backstops"} (no principal)`
        : "";
      countMeta.textContent = `Showing ${matched.length} of ${deals.length} records (${withPrin.length} amount-bearing: ${fmtVol(filtVolM)}${prelimNote}${noPrinNote})${cutoffSuffix}`;
    }

    // Surface verified post-cutoff SEC Wire filings separately without adding unreviewed gross debt to totals (QA retest #4)
    postCutoffHost.replaceChildren();
    if (postCutoffSecEvents.length) {
      const relevantPost = searchQuery.trim()
        ? postCutoffSecEvents.filter((ev) =>
            matchesSearch([ev.title, ev.summary, ev.whyItMatters, ev.agency, ...(ev.tags || [])], parsedQuery)
          )
        : !focusedDealId && !focusedDealIds.length && activeCategory === "all" && activeCollateral === "all"
          ? postCutoffSecEvents
          : [];
      if (relevantPost.length) {
        const notice = el("div", "banner banner-info");
        notice.id = "credit-post-cutoff-wire-notice";
        notice.setAttribute("role", "status");
        const msgWrap = el("div");
        msgWrap.appendChild(
          el(
            "strong",
            "",
            `Newer SEC Wire ${relevantPost.length === 1 ? "filing" : "filings"} after ${reviewedThrough} tape cutoff (not in reviewed totals): `
          )
        );
        relevantPost.slice(0, 3).forEach((ev, idxEv) => {
          if (idxEv > 0) msgWrap.appendChild(document.createTextNode(" · "));
          const a = el("a", "related-docket-link", `${ev.publishedDate}: ${ev.title} →`);
          a.href = `#feed/${encodeURIComponent(ev.id)}`;
          msgWrap.appendChild(a);
        });
        msgWrap.appendChild(
          el(
            "div",
            "calc-row-status",
            "Excluded from reviewed Credit Tape totals until issuing entity separation (e.g., Raylan Finance LLC vs. Raylan Data LLC), refinancing/use of proceeds, and non-duplication against prior bridges are verified."
          )
        );
        notice.appendChild(msgWrap);
        postCutoffHost.appendChild(notice);
      }
    }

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

      const isAutoOpen = Boolean(validFocusedDeal && d.id === focusedDealId);
      const tr = el("tr", `credit-summary-row${isAutoOpen ? " highlight-row" : ""}`);
      tr.dataset.dealId = d.id;

      const tdDate = el("td", "date-stamp", d.date);
      tdDate.dataset.label = "Date";
      tr.appendChild(tdDate);

      const tdIss = el("td");
      tdIss.dataset.label = "Issuer / Vehicle";
      const issTop = el("div", "credit-issuer-top");
      issTop.appendChild(el("span", "badge badge-agency", d.ticker));
      issTop.appendChild(el("span", "calc-row-status", d.issuerCategory));
      if (isVerifiedEvidence && verifiedSubjectId && idSet && idSet.has(d.id)) {
        const isSubj = d.id === verifiedSubjectId;
        const roleBadge = el("span", `badge ${isSubj ? "status-adopted" : "status-compliance"}`, isSubj ? "Subject" : "Peer");
        roleBadge.dataset.comparisonRole = isSubj ? "subject" : "peer";
        issTop.appendChild(roleBadge);
      }
      const matchInfo = matchInfoById.get(d.id);
      if (matchInfo && matchInfo.roleLabel && parsedQuery.matchedIssuers.length > 0) {
        const roleCls = matchInfo.role === "borrower" ? "status-adopted" : "status-pending";
        issTop.appendChild(el("span", `badge ${roleCls}`, matchInfo.roleLabel));
      }
      if (d.ticker) {
        issTop.appendChild(createWatchButton({ kind: "issuers", id: d.ticker, label: `${d.issuer} (${d.ticker})` }));
      }
      tdIss.appendChild(issTop);
      tdIss.appendChild(el("div", "venue-name", d.issuer));
      tr.appendChild(tdIss);

      const tdAmt = el("td", "date-stamp credit-amt-cell");
      tdAmt.dataset.label = "Size";
      tdAmt.appendChild(el("div", "", fmtSizeM(d.amountUsdM)));
      if (!(Number(d.amountUsdM) > 0)) {
        tdAmt.appendChild(el("div", "calc-row-status", "No debt principal"));
      } else if (isPreliminaryDeal(d)) {
        tdAmt.appendChild(el("div", "calc-row-status", "Preliminary 424B2"));
      }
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
      const csRecRow = csResultLive && csResultLive.status === "ok" ? findCreditSupportRecord(opts.stressRadar, d.id) : null;
      if (csRecRow) {
        const csShortEl = el(
          "div",
          "calc-row-status cs-short-label",
          renderMethodologySurface(csResultLive, "short_label", d.id)
        );
        csShortEl.dataset.csShortLabel = "true";
        csShortEl.dataset.ruleId = "credit_support_v1";
        tdWrap.appendChild(csShortEl);
      }
      tr.appendChild(tdWrap);

      const tdCol = el("td");
      tdCol.dataset.label = "Collateral";
      tdCol.appendChild(el("span", "calc-row-status", d.collateralType));
      tr.appendChild(tdCol);

      const tdAct = el("td", "venue-action-cell");
      tdAct.dataset.label = "Filing";
      const actStack = el("div", "credit-act-stack");
      const matchedDossierIss = getIssuerByKey(d.ticker);
      if (matchedDossierIss && isIssuerDossierEnabled(matchedDossierIss.id)) {
        const dLink = el("a", "credit-edgar-link", "Dossier →");
        dLink.href = `#issuer/${encodeURIComponent(matchedDossierIss.id)}`;
        dLink.title = `Open ${matchedDossierIss.name} Issuer Research Dossier`;
        actStack.appendChild(dLink);
      }
      actStack.appendChild(safeExternalLink(d.sourceUrl, "EDGAR ↗", "credit-edgar-link"));
      const expBtn = el("button", "card-expand-btn credit-expand-btn", isAutoOpen ? "Hide ▴" : "Details ▾");
      expBtn.type = "button";
      expBtn.setAttribute("aria-expanded", isAutoOpen ? "true" : "false");
      expBtn.setAttribute("aria-controls", detailId);
      actStack.appendChild(expBtn);
      tdAct.appendChild(actStack);
      tr.appendChild(tdAct);

      // Expandable details row
      const detailTr = el("tr", isAutoOpen ? "venue-detail-row" : "venue-detail-row hidden");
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
      const refiResLive = findPublishedRefiResult(opts.stressRadar);
      const refiFacLive =
        refiResLive && refiResLive.status === "ok" && d.facilityId
          ? (refiResLive.facilities || []).find((f) => f.facilityId === d.facilityId) || null
          : null;

      addItem(
        csRecRow
          ? (d.latestFilingDate && d.latestFilingDate !== d.date
              ? `Filing Summary (opening ${d.date}; latest update ${d.latestFilingDate})`
              : `Opening Filing Summary (as of ${d.date})`)
          : "Transaction Summary",
        d.summary
      );
      if (refiFacLive) {
        const fmtB = (m) => {
          const n = Number(m);
          if (!Number.isFinite(n)) return "unconfirmed";
          if (Math.abs(n) >= 1000) {
            const b = (n / 1000).toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
            return `$${b}B`;
          }
          return `$${n.toLocaleString("en-US", { maximumFractionDigits: 1 })}M`;
        };
        const latestBalText =
          refiFacLive.balanceStatus === "verified"
            ? `${fmtB(refiFacLive.currentPrincipalM)} verified principal outstanding as of ${refiFacLive.balanceAsOfDate} (latest filing ${refiFacLive.latestFilingDate || d.latestFilingDate || d.date}; reviewed through ${refiFacLive.reviewedThrough || refiResLive.reviewedThrough}). ${refiFacLive.remainingCapacityNote}`
            : `Utilization unconfirmed through ${refiFacLive.reviewedThrough || refiResLive.reviewedThrough} (${fmtB(refiFacLive.commitmentAtSigningM)} committed at signing; maturity ${refiFacLive.maturityDate}). ${refiFacLive.utilizationReviewNote || "No cited SEC filing quantifies drawn principal."}`;
        addItem("Current Verified Balance & Remaining Capacity (refinancing_exposure_v1)", latestBalText);
      }
      if (d.dateDiscrepancyNote) {
        addItem("Filing Date Discrepancy Note", d.dateDiscrepancyNote);
      }
      addItem("Collateral & Covenant Structure (Opening Terms)", d.collateralSummary);
      if (!csRecRow) {
        addItem("Credit Backstop / Lead Arrangers", d.creditBackstop);
      }
      addItem("SEC Filing Reference", `Form ${d.formType} · Accession ${d.accessionNumber} · CIK ${d.cik}`);
      if (d.contractTail && typeof d.contractTail === "object") {
        addItem(
          "Contract Tail & Re-Contracting",
          `${d.contractTail.loanTermLabel} · Contracts: ${d.contractTail.disclosedContractTerm} · ${d.contractTail.recontractingTest}`
        );
        if (d.contractTail.cashTrapAndFloor && d.contractTail.cashTrapAndFloor !== "Not disclosed in Form 8-K") {
          addItem("Cash Trap & Distribution Floor", d.contractTail.cashTrapAndFloor);
        }
      }

      const linkRow = el("div", "venue-detail-links");
      const seenLinkUrls = new Set();
      // If credit_support_v1 renders primary clause citations with proper exhibit titles, avoid duplicating them below
      if (csRecRow && Array.isArray(csRecRow.linkedEvidence)) {
        for (const ev of csRecRow.linkedEvidence) {
          if (ev && ev.sourceUrl) seenLinkUrls.add(ev.sourceUrl);
        }
      }
      linkRow.appendChild(el("span", "badge badge-primary-doc", `SEC EDGAR ${d.formType}`));
      const addDedupSecLink = (url, label) => {
        if (!url || !String(url).startsWith("https://") || seenLinkUrls.has(url)) return;
        seenLinkUrls.add(url);
        linkRow.appendChild(safeExternalLink(url, label));
      };
      // Always keep one primary filing anchor in linkRow (even if also cited with clause details in csPanel)
      if (d.sourceUrl && String(d.sourceUrl).startsWith("https://")) {
        seenLinkUrls.add(d.sourceUrl);
        linkRow.appendChild(
          safeExternalLink(
            d.sourceUrl,
            d.latestSourceUrl && d.latestSourceUrl !== d.sourceUrl
              ? `Open Opening ${d.formType} (${d.date}) ↗`
              : "Open Primary SEC Filing ↗"
          )
        );
      }
      if (d.latestSourceUrl && d.latestSourceUrl !== d.sourceUrl) {
        addDedupSecLink(d.latestSourceUrl, `Open Latest ${d.formType} (${d.latestFilingDate || "update"}) ↗`);
      }
      // Prefer explicit supplementalEvidence labels before falling back to generic "Exhibit 10.1 Credit Agreement"
      if (Array.isArray(d.supplementalEvidence)) {
        for (const se of d.supplementalEvidence) {
          if (se && se.sourceUrl) {
            const seLbl = se.label
              ? `${se.label}${se.filedDate ? ` (${se.filedDate})` : ""} ↗`
              : `Supplemental Filing (${se.filedDate || "SEC"}) ↗`;
            addDedupSecLink(se.sourceUrl, seLbl);
          }
        }
      }
      if (d.agreementUrl && d.agreementUrl !== d.sourceUrl) {
        addDedupSecLink(d.agreementUrl, "Exhibit 10.1 Credit Agreement ↗");
      } else if (d.contractTail && d.contractTail.agreementUrl && d.contractTail.agreementUrl !== d.sourceUrl) {
        addDedupSecLink(d.contractTail.agreementUrl, "Exhibit 10.1 Credit Agreement ↗");
      }
      if (d.relatedDocketId && docketsById && docketsById.has(d.relatedDocketId)) {
        const dk = docketsById.get(d.relatedDocketId);
        const relPrefix = dk.sector === "power" ? "Related Grid Docket" : "Related proceeding";
        const dkA = el("a", "", `${relPrefix}: ${dk.docketNumber} →`);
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

      if (csRecRow && csResultLive && csResultLive.status === "ok") {
        const csPanel = el("div", "cs-evidence-panel");
        csPanel.dataset.ruleId = "credit_support_v1";
        csPanel.dataset.dealId = d.id;

        // 1. ACTUAL EVIDENCE STATUS FIRST
        const actualBox = el("div", "cs-actual-section");
        actualBox.dataset.csSection = "actual-evidence";
        const actualHead = el("div", "cs-section-head");
        actualHead.appendChild(el("strong", "", `Actual Evidence Status (credit_support_v1 · v${csResultLive.ruleVersion})`));
        if (csVintageMismatched) {
          const curBadge = el(
            "span",
            "badge status-pending",
            `Current calculation (reviewed through ${csResultLive.reviewedThrough} — requested vintage unavailable)`
          );
          curBadge.dataset.currentVintageLabel = "true";
          actualHead.appendChild(curBadge);
        }
        actualHead.appendChild(
          el(
            "span",
            "calc-row-status",
            `Economic effective: ${csRecRow.economicEffectiveDate} · Evidence available: ${csRecRow.evidenceAvailableDate} · Credit-support evidence reviewed through: ${csRecRow.reviewedThrough} · Calculated: ${csRecRow.calculatedAt}`
          )
        );
        actualBox.appendChild(actualHead);

        // Separate Evidence, Operative Status, and Amount dimensions cleanly
        const dimRow = el("div", "cs-dimension-chips");
        const firstClaim = (csRecRow.claims || [])[0] || {};
        const opStatuses = Array.from(new Set((csRecRow.claims || []).map((c) => c.operativeStatus).filter(Boolean)));
        dimRow.appendChild(el("span", "badge badge-primary-doc", `Evidence: ${firstClaim.evidenceStatus || "documented_present"}`));
        dimRow.appendChild(
          el(
            "span",
            `badge ${opStatuses.includes("in_force") ? "status-adopted" : "status-pending"}`,
            `Operative: ${opStatuses.join(", ") || "unknown"}`
          )
        );
        if (firstClaim.collateralReleaseOperativeStatus) {
          dimRow.appendChild(
            el(
              "span",
              "badge status-exploratory",
              `§4(a) Collateral Release: ${firstClaim.collateralReleaseOperativeStatus} (${firstClaim.collateralReleaseEvidenceStatus})`
            )
          );
        }
        dimRow.appendChild(
          el("span", "badge status-compliance", `Amount: ${(csRecRow.amount && csRecRow.amount.status) || "unknown"}`)
        );
        actualBox.appendChild(dimRow);

        if (csRecRow.creditImplication) {
          const impBox = el("div", "cs-implication-callout");
          impBox.dataset.csImplication = "true";
          impBox.appendChild(el("div", "cs-implication-label", "Credit Implication (Plain English)"));
          impBox.appendChild(el("div", "", csRecRow.creditImplication));
          actualBox.appendChild(impBox);
        }

        actualBox.appendChild(el("p", "cs-actual-summary", csRecRow.actualEvidenceSummary));

        // Key Parties & Per-Obligation / Per-Lease Status
        const partyList = el("div", "cs-party-grid");
        const addParty = (k, v) => {
          if (!v) return;
          const pItem = el("div", "cs-party-item");
          pItem.appendChild(el("span", "venue-detail-label", k));
          pItem.appendChild(el("span", "venue-detail-val", v));
          partyList.appendChild(pItem);
        };
        const pObj = csRecRow.parties || {};
        addParty("Obligor", pObj.obligor);
        addParty("Support Provider", pObj.supportProvider);
        addParty("Beneficiary", pObj.beneficiary);
        if (pObj.masterLandlord) addParty("Master Landlord", pObj.masterLandlord);
        if (pObj.landlordGuarantor) addParty("Landlord Guarantor (Reverse Direction)", pObj.landlordGuarantor);
        if (pObj.financingIssuer) addParty("Distinct Financing Issuer", pObj.financingIssuer);
        addParty("Enforcement Agent", pObj.enforcementAgent);
        addParty("Payment Recipient", pObj.paymentRecipient);
        if (Array.isArray(pObj.guarantors) && pObj.guarantors.length) {
          addParty(`Named Guarantors (${pObj.guarantors.length})`, pObj.guarantors.join(", "));
        }
        if (csRecRow.amount && csRecRow.amount.guaranteedObligationsBasis) {
          addParty("Amount / Cap Basis", csRecRow.amount.guaranteedObligationsBasis);
        }
        actualBox.appendChild(partyList);

        // Per-lease status strip for Hawesville (CB-1, CB-2, CB-3 tracked separately)
        if ((csRecRow.claims || []).length > 1) {
          const leaseStrip = el("div", "cs-lease-strip");
          leaseStrip.dataset.csPerLeaseStatus = "true";
          for (const cl of csRecRow.claims) {
            const chip = el("div", "cs-lease-chip");
            chip.appendChild(el("strong", "", cl.leaseCode || cl.obligationId));
            chip.appendChild(
              el(
                "span",
                "calc-row-status",
                ` · Evidence: ${cl.evidenceStatus} · §4 Operative: ${cl.operativeStatus} · Trigger: ${cl.triggerStatus}`
              )
            );
            leaseStrip.appendChild(chip);
          }
          actualBox.appendChild(leaseStrip);
        }

        // Direct SEC Clause Links with explicit evidenceType tier
        if (Array.isArray(csRecRow.linkedEvidence) && csRecRow.linkedEvidence.length) {
          const evBlock = el("div", "cs-clause-links");
          evBlock.appendChild(el("div", "venue-detail-label", "Primary SEC Clause Citations (by Evidence Tier)"));
          const evUl = el("ul", "cs-clause-list");
          for (const ev of csRecRow.linkedEvidence) {
            const li = el("li", "cs-clause-li");
            li.appendChild(el("span", "badge badge-agency", ev.evidenceType));
            li.appendChild(document.createTextNode(" "));
            li.appendChild(safeExternalLink(ev.sourceUrl, `${ev.label} (${ev.filedDate}) ↗`, "credit-edgar-link"));
            if (ev.clauseRef) {
              li.appendChild(el("span", "calc-row-status", ` — ${ev.clauseRef}`));
            }
            evUl.appendChild(li);
          }
          evBlock.appendChild(evUl);
          actualBox.appendChild(evBlock);
        }

        if (Array.isArray(csRecRow.missingInstruments) && csRecRow.missingInstruments.length) {
          const missBox = el("div", "cs-missing-box");
          missBox.appendChild(el("div", "venue-detail-label", "Omitted Schedules & Undisclosed Instruments"));
          const missUl = el("ul", "cs-clause-list");
          for (const mTxt of csRecRow.missingInstruments) {
            missUl.appendChild(el("li", "calc-row-status", mTxt));
          }
          missBox.appendChild(missUl);
          actualBox.appendChild(missBox);
        }

        // Scoped Credit Support Exports (withheld entirely on requested vintage mismatch!)
        if (!csVintageMismatched) {
          const csExportRow = el("div", "cs-export-actions");
          const dealSlug = `${csResultLive.ruleId}-${d.id}-${csResultLive.cutoffDate}`;
          const allSlug = `${csResultLive.ruleId}-scoped-${csResultLive.cutoffDate}`;
          const mkCsExpBtn = (label, fmt, scopeDid, slug) => {
            const btn = el("button", "btn btn-subtle btn-sm", label);
            btn.type = "button";
            btn.dataset.methodologyExport = fmt;
            btn.dataset.ruleId = "credit_support_v1";
            btn.dataset.exportScope = scopeDid ? "deal" : "all";
            btn.addEventListener("click", () => {
              if (fmt === "json") {
                triggerDownload(
                  JSON.stringify(buildMethodologyExportObject(csResultLive, scopeDid), null, 2),
                  `regwatch-${slug}.json`,
                  "application/json"
                );
              } else {
                const { headers, rows } = buildMethodologyExportCsv(csResultLive, scopeDid);
                triggerCsvDownload(headers, rows, `regwatch-${slug}.csv`);
              }
            });
            return btn;
          };
          csExportRow.append(
            mkCsExpBtn("Export credit support (JSON)", "json", d.id, dealSlug),
            mkCsExpBtn(`Export credit support (CSV, ${(csRecRow.claims || []).length})`, "csv", d.id, dealSlug),
            mkCsExpBtn("Export all 3 scoped deals (JSON)", "json", "", allSlug),
            mkCsExpBtn(`Export all 3 scoped deals (CSV, ${(csResultLive.claims || []).length})`, "csv", "", allSlug)
          );
          actualBox.appendChild(csExportRow);
        }
        csPanel.appendChild(actualBox);

        // 2. SEPARATELY LABELED HYPOTHETICAL / CONTRACTUAL BRANCH MECHANICS
        if (Array.isArray(csRecRow.hypotheticalBranches) && csRecRow.hypotheticalBranches.length) {
          const hypDetails = document.createElement("details");
          hypDetails.className = "cs-hypothetical-details";
          hypDetails.dataset.csSection = "hypothetical-branches";
          const hypSum = document.createElement("summary");
          hypSum.className = "cs-hypothetical-summary";
          hypSum.textContent = "Contractual Mechanics & Hypothetical Trigger Branches (Not Occurred Operational Events)";
          hypDetails.appendChild(hypSum);
          hypDetails.appendChild(
            el(
              "p",
              "calc-row-status",
              "Hypothetical outcomes below summarize contractual clauses only; missing operational data is never treated as fulfillment of a condition."
            )
          );
          const hypUl = el("ul", "cs-clause-list");
          for (const branchTxt of csRecRow.hypotheticalBranches) {
            hypUl.appendChild(el("li", "venue-detail-val", branchTxt));
          }
          hypDetails.appendChild(hypUl);
          csPanel.appendChild(hypDetails);
        }

        detailTd.append(csPanel, grid, linkRow);
      } else {
        detailTd.append(grid, linkRow);
      }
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
