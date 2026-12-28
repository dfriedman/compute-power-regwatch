/**
 * Compute & Power RegWatch — Neocloud & AI-Infrastructure Stress Radar.
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { createShareButton } from "./share.js?v=20261228h";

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
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n >= 1000) return `$${(n / 1000).toFixed(2)}B`;
  return `$${n.toLocaleString("en-US", { maximumFractionDigits: 1 })}M`;
}

const MODE_LABELS = {
  bdc: "Open BDC Tape →",
  comps: "Open Issuer Comps →",
  insurers: "Open Insurer Schedule D →",
  credit: "Open Credit Tape →",
  calculator_hedge: "Model Re-Rent Shock →",
};

/**
 * Compact Neocloud Stress Radar summary card embedded at the top of the Credit Tape view.
 */
export function renderStressRadarBanner(stressData, { onOpenStressTab } = {}) {
  if (!stressData || !Array.isArray(stressData.signals) || !stressData.signals.length) {
    return null;
  }
  const s = stressData.summary || {};
  const elevated = stressData.signals.filter((sig) => sig.severity === "elevated");

  const card = el("aside", "stress-radar-banner");
  card.id = "neocloud-stress-radar-card";
  card.setAttribute("aria-label", "Neocloud Stress Radar summary");

  const topRow = el("div", "stress-banner-head");
  const titleWrap = el("div");
  const titleLine = el("div", "stress-banner-title-line");
  titleLine.appendChild(el("h3", "stress-banner-title", "Neocloud Stress Radar"));
  titleLine.appendChild(
    el("span", "badge stress-badge-elevated", `${s.elevatedSignals ?? elevated.length} Elevated`)
  );
  titleLine.appendChild(
    el("span", "badge stress-badge-watch", `${s.watchSignals ?? 0} Watch`)
  );
  titleWrap.appendChild(titleLine);
  titleWrap.appendChild(
    el(
      "p",
      "stress-banner-sub",
      "Live deterministic cross-check across BDC ASC 820 marks, 144A OIDs, utility L/C capacity, 2027 step-up bridges, NAIC migrations, and imminent regulatory catalysts."
    )
  );
  topRow.appendChild(titleWrap);

  if (typeof onOpenStressTab === "function") {
    const openBtn = el("button", "btn btn-primary btn-sm", `Open Stress Radar (${s.totalSignals ?? stressData.signals.length}) →`);
    openBtn.type = "button";
    openBtn.addEventListener("click", () => onOpenStressTab());
    topRow.appendChild(openBtn);
  }
  card.appendChild(topRow);

  const kpiRow = el("div", "stress-banner-kpis");
  const gapStr =
    s.holdcoSpvGapMinPts != null && s.holdcoSpvGapMaxPts != null
      ? `${Number(s.holdcoSpvGapMinPts).toFixed(1)}–${Number(s.holdcoSpvGapMaxPts).toFixed(1)} pts`
      : "—";
  for (const [val, lbl] of [
    [gapStr, "CRWV HoldCo vs. SPV gap"],
    [`${s.maxBdcDispersionBps ?? 0} bps`, "Max BDC tranche dispersion"],
    [fmtUsdM(s.refiWall2027UsdM), "2027 step-up / refi wall"],
    [fmtUsdM(s.insurerNaic3PlusBacvM), "Insurer sub-IG (NAIC 3+)"],
  ]) {
    const item = el("div", "stress-banner-kpi");
    item.appendChild(el("div", "stress-banner-kpi-val", val));
    item.appendChild(el("div", "stress-banner-kpi-lbl", lbl));
    kpiRow.appendChild(item);
  }
  card.appendChild(kpiRow);

  if (elevated.length) {
    const list = el("ul", "stress-banner-list");
    for (const sig of elevated.slice(0, 3)) {
      const li = el("li");
      li.appendChild(el("span", "badge badge-secondary", sig.bucketLabel || sig.bucket));
      li.appendChild(document.createTextNode(" "));
      li.appendChild(el("strong", "", `${sig.headline}`));
      if (sig.metric) {
        li.appendChild(document.createTextNode(` — ${sig.metric}`));
      }
      list.appendChild(li);
    }
    card.appendChild(list);
  }

  return card;
}

/**
 * Full Neocloud Stress Radar panel under Credit (#exposure?mode=stress).
 */
export function renderStressRadarView(stressData, { onNavigateMode } = {}) {
  const sec = el("section", "matrix-section stress-radar-section");
  sec.id = "stress-radar-section";

  const headRow = el("div", "calc-head-row");
  const headText = el("div");
  headText.appendChild(el("h2", "section-heading", "Neocloud & AI-Infrastructure Stress Radar"));
  headText.appendChild(
    el(
      "p",
      "matrix-intro",
      "Deterministic early-warning panel synthesized from RegWatch's audited BDC private-credit marks, SEC 144A credit tape, 9-issuer revolver/L/C comps, life-insurer Schedule D NAIC migrations, and upcoming regulatory deadlines."
    )
  );
  const headActions = el("div", "calc-head-actions");
  headActions.appendChild(
    createShareButton({
      label: "Share radar",
      className: "btn btn-outline btn-sm share-trigger-btn",
      ariaLabel: "Share radar: Neocloud Stress Radar",
      getShareData: () => ({
        url: window.location.href,
        title: "Neocloud & AI-Infrastructure Stress Radar — Compute & Power RegWatch",
        text: "Live deterministic stress indicators across BDC marks, 144A OIDs, utility L/C capacity, 2027 bridges, and NAIC migrations",
      }),
    })
  );
  const rawLink = el("a", "btn btn-outline btn-sm", "JSON ↗");
  rawLink.href = "data/stress_radar.json";
  rawLink.target = "_blank";
  rawLink.rel = "noopener noreferrer";
  headActions.appendChild(rawLink);
  headRow.append(headText, headActions);
  sec.appendChild(headRow);

  if (!stressData || !Array.isArray(stressData.signals) || !stressData.signals.length) {
    sec.appendChild(el("p", "empty-state", "Stress radar data is unavailable. Run python scripts/build_stress_radar.py."));
    return sec;
  }

  const s = stressData.summary || {};
  const srcAsOf = stressData.sourceAsOf || {};
  const asOfLine = el(
    "p",
    "research-scope-note",
    `Computed as of ${stressData.asOf || "—"} · Source cutoffs: BDC Tape ${srcAsOf.bdcPrivateCredit || "—"} · Issuer Comps ${srcAsOf.dcLoansComps || "—"} · Credit Tape ${srcAsOf.creditDeals || "—"} · Insurer Schedule D ${srcAsOf.insurerScheduleD || "—"}.`
  );
  sec.appendChild(asOfLine);

  // Top KPI strip
  const kpiBar = el("div", "source-dir-kpis");
  const gapStr =
    s.holdcoSpvGapMinPts != null && s.holdcoSpvGapMaxPts != null
      ? `${Number(s.holdcoSpvGapMinPts).toFixed(1)}–${Number(s.holdcoSpvGapMaxPts).toFixed(1)} pts`
      : "—";
  for (const [val, lbl] of [
    [`${s.elevatedSignals ?? 0} Elevated · ${s.watchSignals ?? 0} Watch`, "Active Signals Firing"],
    [gapStr, "HoldCo vs. SPV Valuation Gap"],
    [`${s.maxBdcDispersionBps ?? 0} bps`, "Peak Cross-BDC Dispersion"],
    [`${s.lcSqueezeIssuers ?? 0} HPC Issuers`, "L/C or Collateral Choke Flags"],
    [fmtUsdM(s.refiWall2027UsdM), "Tracked 2027 Step-Up / Refi Wall"],
    [`${fmtUsdM(s.insurerNaic3PlusBacvM)} (${s.insurerDowngradesCount ?? 0} ↓)`, "Insurer Sub-IG & NAIC Migrations"],
  ]) {
    const box = el("div", "source-dir-kpi");
    box.appendChild(el("div", "source-dir-kpi-val", val));
    box.appendChild(el("div", "source-dir-kpi-lbl", lbl));
    kpiBar.appendChild(box);
  }
  sec.appendChild(kpiBar);

  // Interactive bucket pills + severity filter + search
  let activeBucket = "all";
  let elevatedOnly = false;
  let searchQuery = "";

  const pillBar = el("div", "stress-pill-bar");
  pillBar.setAttribute("role", "group");
  pillBar.setAttribute("aria-label", "Stress signal categories");

  const bucketDefs = [
    { id: "all", label: "All Signals", count: stressData.signals.length },
    ...(stressData.buckets || []),
  ];
  const pillButtons = [];

  const controls = el("div", "source-dir-controls");
  const sevBtn = el("button", "btn btn-outline btn-sm", "Elevated only");
  sevBtn.type = "button";
  sevBtn.setAttribute("aria-pressed", "false");

  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.id = "stress-search-input";
  searchInput.className = "search-input source-dir-search";
  searchInput.placeholder = "Filter by ticker, issuer, facility, or docket…";
  searchInput.setAttribute("aria-label", "Search stress signals");

  const countLabel = el("span", "source-dir-count", "");
  controls.append(sevBtn, searchInput, countLabel);

  const cardsHost = el("div", "stress-radar-grid");

  const renderSignals = () => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = stressData.signals.filter((sig) => {
      if (activeBucket !== "all" && sig.bucket !== activeBucket) return false;
      if (elevatedOnly && sig.severity !== "elevated") return false;
      if (q) {
        const hay = [
          sig.issuer,
          sig.ticker,
          sig.bucketLabel,
          sig.headline,
          sig.metric,
          sig.detail,
          sig.docketId || "",
        ]
          .join(" ")
          .toLowerCase();
        if (!q.split(/\s+/).every((tok) => hay.includes(tok))) return false;
      }
      return true;
    });

    // Sort elevated before watch, preserving deterministic order within severity
    filtered.sort((a, b) => {
      const sa = a.severity === "elevated" ? 0 : 1;
      const sb = b.severity === "elevated" ? 0 : 1;
      return sa - sb;
    });

    countLabel.textContent = `Showing ${filtered.length} of ${stressData.signals.length} ${filtered.length === 1 ? "signal" : "signals"}`;
    cardsHost.replaceChildren();

    if (!filtered.length) {
      cardsHost.appendChild(el("p", "empty-state", "No stress signals match your current filters."));
      return;
    }

    for (const sig of filtered) {
      const card = el("article", `card stress-card stress-card-${sig.severity}`);
      const top = el("div", "card-top-line");
      const badges = el("div", "badge-row");
      badges.appendChild(
        el(
          "span",
          `badge ${sig.severity === "elevated" ? "stress-badge-elevated" : "stress-badge-watch"}`,
          sig.severity === "elevated" ? "Elevated" : "Watch"
        )
      );
      badges.appendChild(el("span", "badge badge-secondary", sig.bucketLabel || sig.bucket));
      if (sig.ticker) {
        badges.appendChild(el("span", "doc-id-pill", sig.ticker));
      }
      top.appendChild(badges);
      if (sig.asOf) {
        top.appendChild(el("span", "date-stamp", sig.asOf));
      }
      card.appendChild(top);

      card.appendChild(el("h3", "stress-card-headline", sig.headline));
      if (sig.metric) {
        card.appendChild(el("div", "stress-metric-pill", sig.metric));
      }
      if (sig.detail) {
        card.appendChild(el("p", "card-summary", sig.detail));
      }

      const footer = el("div", "stress-card-footer");
      if (sig.sourceUrl && sig.sourceUrl.startsWith("https://")) {
        footer.appendChild(safeExternalLink(sig.sourceUrl, `${sig.sourceLabel || "Primary source"} ↗`, "stress-source-link"));
      } else if (sig.sourceLabel) {
        footer.appendChild(el("span", "date-stamp", sig.sourceLabel));
      }

      if (sig.targetMode && typeof onNavigateMode === "function") {
        const jumpBtn = el("button", "btn btn-outline btn-sm", MODE_LABELS[sig.targetMode] || "Inspect dataset →");
        jumpBtn.type = "button";
        jumpBtn.addEventListener("click", () => onNavigateMode(sig.targetMode));
        footer.appendChild(jumpBtn);
      }
      card.appendChild(footer);
      cardsHost.appendChild(card);
    }
  };

  for (const b of bucketDefs) {
    const btn = el("button", `stress-pill${b.id === "all" ? " active" : ""}`, `${b.label} (${b.count ?? 0})`);
    btn.type = "button";
    btn.setAttribute("aria-pressed", b.id === "all" ? "true" : "false");
    btn.addEventListener("click", () => {
      activeBucket = b.id;
      for (const pb of pillButtons) {
        const isAct = pb.dataset.bucket === b.id;
        pb.classList.toggle("active", isAct);
        pb.setAttribute("aria-pressed", isAct ? "true" : "false");
      }
      renderSignals();
    });
    btn.dataset.bucket = b.id;
    pillButtons.push(btn);
    pillBar.appendChild(btn);
  }

  sevBtn.addEventListener("click", () => {
    elevatedOnly = !elevatedOnly;
    sevBtn.classList.toggle("btn-primary", elevatedOnly);
    sevBtn.classList.toggle("btn-outline", !elevatedOnly);
    sevBtn.setAttribute("aria-pressed", elevatedOnly ? "true" : "false");
    renderSignals();
  });

  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    renderSignals();
  });

  sec.append(pillBar, controls, cardsHost);
  renderSignals();

  // GPU Loan Contract-Tail & Re-Contracting Comparison Matrix (primary-filing verbatim terms)
  if (Array.isArray(stressData.contractTailDeals) && stressData.contractTailDeals.length) {
    const tailSec = el("div", "source-dir-group");
    const tailHead = el("div", "source-dir-header");
    const tailTitleWrap = el("div");
    tailTitleWrap.appendChild(
      el("h3", "source-dir-group-head", "GPU Loan Contract-Tail & Re-Contracting Terms (Primary SEC Filings)")
    );
    tailTitleWrap.appendChild(
      el(
        "p",
        "matrix-intro",
        "Tracks disclosed maturity gaps, re-contracting prepayment tests, cash-trap floors, and parent recourse verbatim from SEC credit agreements and 8-Ks—explicitly marking omitted schedules as 'Not disclosed'. Use the GPU Hedge & DSCR Simulator to stress-test your own re-rental rate assumptions."
      )
    );
    tailHead.appendChild(tailTitleWrap);
    if (typeof onNavigateMode === "function") {
      const simBtn = el("button", "btn btn-primary btn-sm", "Model Re-Rent Shock in GPU Hedge Sim →");
      simBtn.id = "stress-tail-sim-btn";
      simBtn.type = "button";
      simBtn.addEventListener("click", () => onNavigateMode("calculator_hedge"));
      tailHead.appendChild(simBtn);
    }
    tailSec.appendChild(tailHead);

    const wrap = el("div", "table-wrap");
    wrap.setAttribute("tabindex", "0");
    const tbl = el("table", "matrix-table");
    tbl.id = "stress-contract-tail-table";
    const thead = el("thead");
    const hr = el("tr");
    for (const h of [
      "Facility & Spread",
      "Loan Term vs. Disclosed Contract Term",
      "Re-Contracting & Cash-Trap Triggers",
      "Parent Recourse & Amortization",
    ]) {
      hr.appendChild(el("th", "", h));
    }
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = el("tbody");
    for (const row of stressData.contractTailDeals) {
      const tr = el("tr");

      const tdFac = el("td");
      tdFac.dataset.label = "Facility & Spread";
      const facTop = el("div", "source-dir-agency-name");
      if (row.agreementUrl && row.agreementUrl.startsWith("https://")) {
        facTop.appendChild(safeExternalLink(row.agreementUrl, `${row.ticker} · ${fmtUsdM(row.amountUsdM)} ↗`));
      } else {
        facTop.appendChild(el("strong", "", `${row.ticker} · ${fmtUsdM(row.amountUsdM)}`));
      }
      tdFac.appendChild(facTop);
      tdFac.appendChild(el("div", "source-dir-agency-full", row.issuer || ""));
      if (row.couponOrSpread) {
        const spBadge = el("div", "badge-row");
        spBadge.style.marginTop = "0.3rem";
        spBadge.appendChild(el("span", "badge badge-secondary", row.couponOrSpread));
        if (row.minDscr != null) {
          spBadge.appendChild(el("span", "badge badge-primary-doc", `Min DSCR ${row.minDscr}x`));
        }
        tdFac.appendChild(spBadge);
      }

      const tdTerm = el("td");
      tdTerm.dataset.label = "Loan vs. Contract Term";
      tdTerm.appendChild(el("strong", "", row.loanTermLabel || "Not disclosed"));
      tdTerm.appendChild(el("div", "source-dir-agency-full", `Contracts: ${row.disclosedContractTerm || "Not disclosed"}`));
      tdTerm.appendChild(el("div", "source-dir-agency-full", `Gap: ${row.tailExposure || "Not disclosed"}`));

      const tdTest = el("td");
      tdTest.dataset.label = "Re-Contracting & Cash Trap";
      tdTest.appendChild(el("div", "", row.recontractingTest || "Not disclosed"));
      if (row.cashTrapAndFloor && row.cashTrapAndFloor !== "Not disclosed") {
        tdTest.appendChild(el("div", "source-dir-agency-full", `Cash Trap / Floor: ${row.cashTrapAndFloor}`));
      }

      const tdRec = el("td");
      tdRec.dataset.label = "Parent Recourse & Amortization";
      tdRec.appendChild(el("div", "", row.parentRecourse || "Not disclosed"));
      tdRec.appendChild(el("div", "source-dir-agency-full", `Amortization: ${row.amortizationSchedule || "Not disclosed"}`));

      tr.append(tdFac, tdTerm, tdTest, tdRec);
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
    tailSec.appendChild(wrap);
    sec.appendChild(tailSec);
  }

  return sec;
}
