/**
 * Compute & Power RegWatch — Neocloud & AI-Infrastructure Stress Radar.
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesSearch } from "./filters.js?v=20261231f";
import { triggerCsvDownload, triggerDownload } from "./csv.js?v=20261231f";
import { createShareButton } from "./share.js?v=20261231f";
import {
  buildMethodologyEvidenceHref,
  buildMethodologyExportCsv,
  buildMethodologyExportObject,
  findPublishedRefiResult,
  renderMethodologySurface,
  verifyRefiEvidenceState,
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
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n >= 1000) {
    const roundedB = Math.round(n / 10 + 1e-9) / 100;
    return `$${roundedB.toFixed(2)}B`;
  }
  const roundedM = Math.round(n * 10 + 1e-9) / 10;
  return `$${roundedM.toLocaleString("en-US", { maximumFractionDigits: 1 })}M`;
}

const MODE_LABELS = {
  bdc: "Broader search in BDC Tape →",
  comps: "Broader search in Issuer Comps →",
  insurers: "Broader search in Insurer Schedule D →",
  credit: "Broader search in Credit Tape →",
  dockets: "Open Proceedings →",
  calculator_hedge: "Model Re-Rent Shock →",
};

/**
 * Build deterministic destination links (real <a href> targets) from a signal's targetRef.
 * Never silently drops filters; falls back to an explicitly labeled broader search only if unmapped.
 */
export function buildSignalActionLinks(sig) {
  const ref = sig && typeof sig.targetRef === "object" ? sig.targetRef : null;
  const enc = encodeURIComponent;
  const links = [];

  if (sig && sig.methodologyResult && sig.methodologyResult.status === "ok" && sig.methodologyResult.ruleId === "bdc_population_v1") {
    const mres = sig.methodologyResult;
    const markN = Number(mres.eligibleFundCount || 0);
    const posN = Number(mres.allObservedCount || 0);
    links.push({
      href: buildMethodologyEvidenceHref(mres, "eligible_marks"),
      label: `Compare ${markN} ${markN === 1 ? "mark" : "marks"}`,
      primary: true,
      exact: true,
      kind: "compare_marks",
    });
    if (posN !== markN) {
      links.push({
        href: buildMethodologyEvidenceHref(mres, "all_observed"),
        label: `View ${posN} ${posN === 1 ? "position" : "positions"}`,
        primary: false,
        exact: true,
        kind: "view_positions",
      });
    } else {
      links.push({
        href: buildMethodologyEvidenceHref(mres, "tranches"),
        label: "Open tranche view",
        primary: false,
        exact: true,
        kind: "view_tranche",
      });
    }
    return links;
  }

  if (ref && ref.kind === "bdc_tranche" && ref.tranche) {
    const posCount = Number(ref.positionCount || ref.fundCount || 0);
    const markCount = Number(ref.normalizedMarkCount || posCount);
    const markNoun = markCount === 1 ? "mark" : "marks";
    const posNoun = posCount === 1 ? "position" : "positions";
    const base = new URLSearchParams();
    base.set("mode", "bdc");
    if (ref.borrower) base.set("borrower", ref.borrower);
    base.set("tranche", ref.tranche);
    if (ref.period) base.set("period", ref.period);

    const cmpParams = new URLSearchParams(base);
    cmpParams.set("view", "tranches");
    links.push({
      href: `#exposure?${cmpParams.toString()}`,
      label: markCount > 0 ? `Compare ${markCount} ${markNoun}` : "Compare marks",
      primary: true,
      exact: true,
      kind: "compare_marks",
    });

    const posParams = new URLSearchParams(base);
    posParams.set("view", "positions");
    links.push({
      href: `#exposure?${posParams.toString()}`,
      label: posCount > 0 ? `View ${posCount} ${posNoun}` : "View positions",
      primary: false,
      exact: true,
      kind: "view_positions",
    });
    return links;
  }

  if (ref && ref.kind === "bdc_borrower_gap" && ref.borrower) {
    const p1 = new URLSearchParams({ mode: "bdc", view: "positions", borrower: ref.borrower });
    if (ref.focusPositionId) p1.set("focus", ref.focusPositionId);
    if (ref.period) p1.set("period", ref.period);
    links.push({
      href: `#exposure?${p1.toString()}`,
      label: "Inspect cross-fund marks",
      primary: true,
      exact: true,
    });
    if (ref.withinFund) {
      const pFund = new URLSearchParams({
        mode: "bdc",
        view: "positions",
        borrower: ref.borrower,
        q: ref.withinFund,
      });
      if (ref.focusPositionId) pFund.set("focus", ref.focusPositionId);
      if (ref.period) pFund.set("period", ref.period);
      links.push({
        href: `#exposure?${pFund.toString()}`,
        label: `Inspect ${ref.withinFund} marks`,
        primary: false,
        exact: true,
      });
    }
    const p2 = new URLSearchParams({ mode: "bdc", view: "tranches", borrower: ref.borrower });
    if (ref.period) p2.set("period", ref.period);
    links.push({
      href: `#exposure?${p2.toString()}`,
      label: `Compare ${ref.borrower} tranches`,
      primary: false,
      exact: true,
    });
    return links;
  }

  if (ref && ref.kind === "bdc_positions" && Array.isArray(ref.positionIds) && ref.positionIds.length) {
    const p = new URLSearchParams({ mode: "bdc", view: "positions" });
    if (ref.borrower) p.set("borrower", ref.borrower);
    p.set("ids", ref.positionIds.join(","));
    if (ref.period) p.set("period", ref.period);
    const n = ref.positionIds.length;
    links.push({
      href: `#exposure?${p.toString()}`,
      label: ref.label || `View ${n} ${n === 1 ? "position" : "positions"}`,
      primary: true,
      exact: true,
    });
    return links;
  }

  if (ref && ref.kind === "credit_deal" && ref.dealId) {
    const p = new URLSearchParams({ mode: "credit", deal: ref.dealId });
    links.push({
      href: `#exposure?${p.toString()}`,
      label: ref.ticker ? `Inspect ${ref.ticker} deal` : "Inspect deal",
      primary: true,
      exact: true,
    });
    return links;
  }

  if (ref && ref.kind === "comps_issuer" && ref.ticker) {
    const tab = ref.tab === "bridges" ? "bridges" : "revolvers";
    const p = new URLSearchParams({ mode: "comps", tab, issuer: ref.ticker });
    if (tab === "bridges" && ref.facilityId) {
      p.set("facility", ref.facilityId);
    }
    links.push({
      href: `#exposure?${p.toString()}`,
      label: `Inspect ${ref.ticker} ${tab === "bridges" ? "bridge" : "revolver"}`,
      primary: true,
      exact: true,
    });
    if (tab === "revolvers") {
      links.push({
        href: `#exposure?mode=shell_model&issuer=${enc(ref.ticker)}`,
        label: `Model ${ref.ticker} L/C squeeze`,
        primary: false,
        exact: true,
      });
    }
    return links;
  }

  if (sig && sig.methodologyResult && sig.methodologyResult.status === "ok" && sig.methodologyResult.ruleId === "coupon_gap_v1") {
    const mres = sig.methodologyResult;
    const nObs = Array.isArray(mres.observationIds) ? mres.observationIds.length : 1 + (mres.peerIds || []).length;
    links.push({
      href: buildMethodologyEvidenceHref(mres),
      label: ref?.label || `Inspect ${nObs} source filings`,
      primary: true,
      exact: true,
      kind: "methodology_evidence",
    });
    return links;
  }

  if (ref && ref.kind === "credit_deals" && Array.isArray(ref.dealIds) && ref.dealIds.length) {
    const p = new URLSearchParams({ mode: "credit", ids: ref.dealIds.join(",") });
    if (ref.subjectId) p.set("subject", ref.subjectId);
    if (ref.ruleId) p.set("rule", ref.ruleId);
    links.push({
      href: `#exposure?${p.toString()}`,
      label: ref.label || `Compare ${ref.dealIds.length} deals`,
      primary: true,
      exact: true,
    });
    return links;
  }

  if (ref && ref.kind === "comps_bridges") {
    const p = new URLSearchParams({ mode: "comps", tab: "bridges" });
    if (Array.isArray(ref.tickers) && ref.tickers.length) {
      p.set("issuers", ref.tickers.join(","));
    }
    links.push({
      href: `#exposure?${p.toString()}`,
      label: "Inspect 2026 bridges",
      primary: true,
      exact: true,
    });
    return links;
  }

  if (ref && ref.kind === "insurer_migration" && ref.migrationId) {
    const p = new URLSearchParams({ mode: "insurers", sub: "migrations", focus: ref.migrationId });
    links.push({
      href: `#exposure?${p.toString()}`,
      label: "Inspect NAIC migration",
      primary: true,
      exact: true,
    });
    return links;
  }

  if (ref && ref.kind === "insurer_positions") {
    const p = new URLSearchParams({ mode: "insurers", sub: "positions" });
    if (ref.naic) p.set("naic", ref.naic);
    if (ref.wallOnly) p.set("wall", "1");
    if (Array.isArray(ref.cusips) && ref.cusips.length) p.set("cusips", ref.cusips.join(","));
    links.push({
      href: `#exposure?${p.toString()}`,
      label: ref.label || "View insurer holdings",
      primary: true,
      exact: true,
    });
    return links;
  }

  if (ref && ref.kind === "contract_tail_deal" && ref.dealId) {
    links.push({
      href: `#exposure?mode=credit&deal=${enc(ref.dealId)}`,
      label: `Inspect ${ref.ticker || "GPU"} deal`,
      primary: true,
      exact: true,
    });
    if (ref.facilityId) {
      links.push({
        href: `#exposure?mode=gpu_spv&fac=${enc(ref.facilityId)}`,
        label: "Model in GPU SPV",
        primary: false,
        exact: true,
      });
    }
    return links;
  }

  if ((ref && ref.kind === "docket" && ref.docketId) || sig?.docketId) {
    const did = (ref && ref.docketId) || sig.docketId;
    links.push({
      href: `#dockets/${enc(did)}`,
      label: "Open proceeding",
      primary: true,
      exact: true,
    });
    if (ref && Array.isArray(ref.dealIds) && ref.dealIds.length) {
      const n = ref.dealIds.length;
      const hasNonPrincipal = Number(ref.nonPrincipalCount || 0) > 0;
      const noun = hasNonPrincipal
        ? n === 1
          ? "record"
          : "records"
        : n === 1
          ? "financing"
          : "financings";
      links.push({
        href: `#exposure?mode=credit&ids=${enc(ref.dealIds.join(","))}`,
        label: `View ${n} linked ${noun}`,
        primary: false,
        exact: true,
      });
    }
    return links;
  }

  // Honest broader-search fallback when no exact deterministic mapping exists
  if (sig && sig.targetMode) {
    const fallbackParams = new URLSearchParams();
    if (sig.targetMode === "calculator_hedge") {
      fallbackParams.set("mode", "calculator");
      fallbackParams.set("sub", "hedge");
    } else {
      fallbackParams.set("mode", sig.targetMode);
      const broadQ = sig.ticker || sig.issuer || "";
      if (broadQ) fallbackParams.set("q", broadQ);
    }
    links.push({
      href: `#exposure?${fallbackParams.toString()}`,
      label: MODE_LABELS[sig.targetMode] || "Broader search →",
      primary: false,
      exact: false,
    });
  }
  return links;
}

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

  const openLink = el(
    "a",
    "btn btn-primary btn-sm",
    `Open Stress Radar (${s.totalSignals ?? stressData.signals.length}) →`
  );
  openLink.href = "#exposure?mode=stress";
  if (typeof onOpenStressTab === "function") {
    openLink.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      onOpenStressTab();
    });
  }
  topRow.appendChild(openLink);
  card.appendChild(topRow);

  const kpiRow = el("div", "stress-banner-kpis");
  const gapStr =
    s.holdcoSpvGapMinPts != null && s.holdcoSpvGapMaxPts != null
      ? `${Number(s.holdcoSpvGapMinPts).toFixed(1)}–${Number(s.holdcoSpvGapMaxPts).toFixed(1)} pts`
      : "—";
  const refiResBanner = findPublishedRefiResult(stressData);
  const bannerRefiVal =
    refiResBanner && refiResBanner.status === "ok"
      ? renderMethodologySurface(refiResBanner, "kpi_value")
      : `${fmtUsdM(s.refiWall2027CommittedAtSigningUsdM)} committed`;
  const bannerRefiLbl =
    refiResBanner && refiResBanner.status === "ok"
      ? renderMethodologySurface(refiResBanner, "kpi_label")
      : "2027 Refi Facilities (principal due unverified)";
  for (const [val, lbl] of [
    [gapStr, "CRWV HoldCo vs. SPV gap"],
    [`${s.maxBdcDispersionBps ?? 0} bps`, "Max BDC tranche dispersion"],
    [bannerRefiVal, bannerRefiLbl],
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
export function renderStressRadarView(stressData, { onNavigateMode, initialParams = {}, onParamsChange } = {}) {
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
    `${s.totalSignals ?? stressData.signals.length} total signals (${s.elevatedSignals ?? 0} elevated · ${s.watchSignals ?? 0} watch) · Calculated ${stressData.asOf || "—"} · Source cutoffs: BDC Tape ${srcAsOf.bdcPrivateCredit || "—"} · Issuer Comps ${srcAsOf.dcLoansComps || "—"} · Credit Tape ${srcAsOf.creditDeals || "—"} · Insurer Schedule D ${srcAsOf.insurerScheduleD || "—"}.`
  );
  sec.appendChild(asOfLine);

  const heldMetrics = Array.isArray(stressData.heldMetrics) ? stressData.heldMetrics : [];
  if (heldMetrics.length) {
    const heldBanner = el("div", "banner banner-amber");
    heldBanner.id = "stress-held-metrics-banner";
    heldBanner.setAttribute("role", "status");
    const heldTxt = heldMetrics
      .map((h) => `${h.ruleId || "metric"} held (${h.holdReason || h.holdCode || "validation hold"})`)
      .join("; ");
    heldBanner.appendChild(el("span", "", `Held methodology metrics: ${heldTxt}`));
    sec.appendChild(heldBanner);
  }

  // Top KPI strip
  const kpiBar = el("div", "source-dir-kpis");
  const gapStr =
    s.holdcoSpvGapMinPts != null && s.holdcoSpvGapMaxPts != null
      ? `${Number(s.holdcoSpvGapMinPts).toFixed(1)}–${Number(s.holdcoSpvGapMaxPts).toFixed(1)} pts`
      : "—";
  const refiResTop = findPublishedRefiResult(stressData);
  const refiTopVal =
    refiResTop && refiResTop.status === "ok"
      ? renderMethodologySurface(refiResTop, "kpi_value")
      : `${fmtUsdM(s.refiWall2027CommittedAtSigningUsdM)} committed`;
  const refiTopLbl =
    refiResTop && refiResTop.status === "ok"
      ? renderMethodologySurface(refiResTop, "kpi_label")
      : "Tracked 2027 Refi Facilities (total due unverified)";
  for (const [val, lbl] of [
    [`${s.elevatedSignals ?? 0} Elevated · ${s.watchSignals ?? 0} Watch`, `Active Signals (${s.totalSignals ?? stressData.signals.length} Total)`],
    [gapStr, "HoldCo vs. SPV Valuation Gap"],
    [`${s.maxBdcDispersionBps ?? 0} bps`, "Peak Cross-BDC Dispersion"],
    [`${s.lcSqueezeIssuers ?? 0} HPC Issuers`, "L/C or Collateral Choke Flags"],
    [refiTopVal, refiTopLbl],
    [`${fmtUsdM(s.insurerNaic3PlusBacvM)} (${s.insurerDowngradesCount ?? 0} ↓)`, "Insurer Sub-IG & NAIC Migrations"],
  ]) {
    const box = el("div", "source-dir-kpi");
    box.appendChild(el("div", "source-dir-kpi-val", val));
    box.appendChild(el("div", "source-dir-kpi-lbl", lbl));
    kpiBar.appendChild(box);
  }
  sec.appendChild(kpiBar);

  // URL-reproducible state
  const validBuckets = new Set(["all", ...(stressData.buckets || []).map((b) => b.id)]);
  let activeBucket = validBuckets.has(initialParams.bucket) ? initialParams.bucket : "all";
  let elevatedOnly = initialParams.sev === "elevated";
  let searchQuery = String(initialParams.q || "");
  let focusedSignalId = String(initialParams.sig || "").trim();
  let requestedRule = String(initialParams.rule || "").trim();
  let requestedYear = String(initialParams.year || "").trim();
  let requestedVer = String(initialParams.ver || "").trim();
  let requestedCutoff = String(initialParams.cutoff || "").trim();
  let requestedSnap = String(initialParams.snap || "").trim();

  const emitParams = (replaceOnly = false) => {
    if (typeof onParamsChange === "function") {
      const keepRefiVintage = activeBucket === "refi_wall" && requestedRule === "refinancing_exposure_v1";
      onParamsChange(
        {
          bucket: activeBucket !== "all" ? activeBucket : "",
          sev: elevatedOnly ? "elevated" : "",
          q: searchQuery.trim(),
          sig: focusedSignalId || "",
          rule: keepRefiVintage ? requestedRule : "",
          year: keepRefiVintage ? requestedYear : "",
          ver: keepRefiVintage ? requestedVer : "",
          cutoff: keepRefiVintage ? requestedCutoff : "",
          snap: keepRefiVintage ? requestedSnap : "",
        },
        { replace: replaceOnly }
      );
    }
  };

  const pillBar = el("div", "stress-pill-bar");
  pillBar.setAttribute("role", "group");
  pillBar.setAttribute("aria-label", "Stress signal categories");

  const bucketDefs = [
    { id: "all", label: "All Signals", count: stressData.signals.length },
    ...(stressData.buckets || []),
  ];
  const pillButtons = [];

  const controls = el("div", "source-dir-controls");
  const sevBtn = el("button", `btn ${elevatedOnly ? "btn-primary" : "btn-outline"} btn-sm`, "Elevated only");
  sevBtn.type = "button";
  sevBtn.id = "stress-elevated-only-btn";
  sevBtn.setAttribute("aria-pressed", elevatedOnly ? "true" : "false");

  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.id = "stress-search-input";
  searchInput.className = "search-input source-dir-search";
  searchInput.placeholder = "Filter these signals by ticker, issuer, facility, or docket…";
  searchInput.setAttribute("aria-label", "Filter stress signals");
  searchInput.value = searchQuery;

  const countLabel = el("span", "source-dir-count", "");
  countLabel.id = "stress-count-label";
  controls.append(sevBtn, searchInput, countLabel);

  const cardsHost = el("div", "stress-radar-grid");

  const renderSignals = () => {
    const filtered = stressData.signals.filter((sig) => {
      if (activeBucket !== "all" && sig.bucket !== activeBucket) return false;
      if (elevatedOnly && sig.severity !== "elevated") return false;
      return matchesSearch(
        [
          sig.id,
          sig.issuer,
          sig.ticker,
          sig.bucketLabel,
          sig.headline,
          sig.metric,
          sig.detail,
          sig.docketId || "",
          sig.targetRef?.tranche || "",
          sig.targetRef?.trancheLabel || "",
          sig.targetRef?.borrower || "",
        ],
        searchQuery
      );
    });

    // Sort elevated before watch, preserving deterministic order within severity
    filtered.sort((a, b) => {
      const sa = a.severity === "elevated" ? 0 : 1;
      const sb = b.severity === "elevated" ? 0 : 1;
      return sa - sb;
    });

    countLabel.textContent = `Showing ${filtered.length} of ${stressData.signals.length} ${filtered.length === 1 ? "signal" : "signals"}`;
    cardsHost.replaceChildren();

    // Evaluate refinancing_exposure_v1 URL vintage eligibility ONCE for both banner AND cards!
    const refiEvState = refiResTop
      ? verifyRefiEvidenceState(stressData, {
          rule: requestedRule,
          year: requestedYear,
          ver: requestedVer,
          cutoff: requestedCutoff,
          snap: requestedSnap,
        })
      : null;
    const refiVintageMismatched = Boolean(refiEvState && refiEvState.state === "mismatch");

    // When viewing the 2027 Refi Wall bucket (or whenever a refinancing_exposure_v1 vintage mismatch is requested),
    // show the mismatch alert + withhold ALL refinancing exports across banner and cards.
    if (refiResTop && (activeBucket === "refi_wall" || refiVintageMismatched)) {
      if (refiVintageMismatched) {
        const mismatchAlert = el("div", "banner banner-amber");
        mismatchAlert.id = "refi-methodology-mismatch-alert";
        mismatchAlert.setAttribute("role", "alert");
        mismatchAlert.dataset.evidenceState = "mismatch";
        mismatchAlert.dataset.mismatchCode = refiEvState.mismatchCode || "vintage_mismatch";
        const mInfo = el("div");
        mInfo.appendChild(el("strong", "", "Requested refinancing_exposure_v1 vintage unavailable: "));
        mInfo.appendChild(document.createTextNode(refiEvState.reason));
        const openCurA = el("a", "btn btn-primary btn-sm", "Open current calculation");
        openCurA.href = refiEvState.verifiedHref;
        openCurA.dataset.action = "open-current-calculation";
        openCurA.addEventListener("click", (ev) => {
          ev.preventDefault();
          requestedRule = refiResTop.ruleId;
          requestedYear = String(refiResTop.targetYear);
          requestedVer = String(refiResTop.ruleVersion || "1.0.0");
          requestedCutoff = String(refiResTop.cutoffDate || "");
          requestedSnap = String(refiResTop.snapshot || "");
          emitParams(false);
          renderSignals();
        });
        mismatchAlert.append(mInfo, openCurA);
        cardsHost.appendChild(mismatchAlert);
      } else {
        const refiBanner = el("div", "evidence-focus-bar");
        refiBanner.id = "refi-wall-methodology-banner";
        const rInfo = el("div", "evidence-focus-info");
        if (refiResTop.status === "ok") {
          refiBanner.dataset.evidenceState = "verified";
          refiBanner.dataset.combinedPrincipalStatus = refiResTop.combinedPrincipalStatus;
          rInfo.appendChild(el("strong", "", renderMethodologySurface(refiResTop, "summary_headline")));
          const nHist = (refiResTop.historicalExtinguishmentRecords || []).length;
          const cardNote = nHist
            ? `${refiResTop.prospectiveFacilityCount} prospective ${refiResTop.targetYear} facilities · ${refiResTop.bucketCardCount} Stress Radar cards (${refiResTop.prospectiveFacilityCount} prospective + 1 historical 2026 cost card)`
            : `${refiResTop.prospectiveFacilityCount} prospective ${refiResTop.targetYear} facilities`;
          const revStr = refiResTop.reviewedThrough || refiResTop.cutoffDate;
          const calcStr = refiResTop.calculatedAt || refiResTop.cutoffDate;
          rInfo.appendChild(
            el(
              "span",
              "evidence-focus-meta",
              `Rule ${refiResTop.ruleId} (v${refiResTop.ruleVersion}) · Window ${refiResTop.windowStart}–${refiResTop.windowEnd} · Reviewed through ${revStr} · Cutoff ${refiResTop.cutoffDate} · Calculated ${calcStr} · ${cardNote}`
            )
          );
          rInfo.appendChild(el("div", "calc-row-status", refiResTop.limitationText));
          const rActions = el("div", "evidence-focus-actions");
          const slug = `${refiResTop.ruleId}-${refiResTop.targetYear}-${refiResTop.cutoffDate}`;
          const jBtn = el("button", "btn btn-subtle btn-sm", "Export full calculation (JSON)");
          jBtn.type = "button";
          jBtn.dataset.refiRuleExport = "json";
          jBtn.dataset.ruleId = refiResTop.ruleId;
          jBtn.addEventListener("click", () => {
            triggerDownload(JSON.stringify(buildMethodologyExportObject(refiResTop), null, 2), `regwatch-${slug}.json`, "application/json");
          });
          const totalCsvRows = (refiResTop.facilities || []).length + (refiResTop.historicalExtinguishmentRecords || []).length;
          const cBtn = el("button", "btn btn-subtle btn-sm", `Export full calculation (CSV, ${totalCsvRows})`);
          cBtn.type = "button";
          cBtn.dataset.refiRuleExport = "csv";
          cBtn.dataset.ruleId = refiResTop.ruleId;
          cBtn.addEventListener("click", () => {
            const { headers, rows } = buildMethodologyExportCsv(refiResTop);
            triggerCsvDownload(headers, rows, `regwatch-${slug}.csv`);
          });
          rActions.append(jBtn, cBtn);
          refiBanner.append(rInfo, rActions);
        } else {
          refiBanner.dataset.evidenceState = "held";
          rInfo.appendChild(el("strong", "", `Rule ${refiResTop.ruleId} held (${refiResTop.holdCode || "validation_hold"})`));
          rInfo.appendChild(el("span", "evidence-focus-meta", refiResTop.holdReason || "Refinancing exposure calculation held."));
          refiBanner.appendChild(rInfo);
        }
        cardsHost.appendChild(refiBanner);
      }
    }

    if (!filtered.length) {
      const emptyBox = el("div", "empty-state");
      emptyBox.appendChild(el("p", "", "No stress signals match your current filters."));
      const resetFiltersBtn = el("button", "btn btn-outline btn-sm", "Clear stress filters");
      resetFiltersBtn.type = "button";
      resetFiltersBtn.addEventListener("click", () => {
        activeBucket = "all";
        elevatedOnly = false;
        searchQuery = "";
        searchInput.value = "";
        sevBtn.classList.remove("btn-primary");
        sevBtn.classList.add("btn-outline");
        sevBtn.setAttribute("aria-pressed", "false");
        for (const pb of pillButtons) {
          const isAct = pb.dataset.bucket === "all";
          pb.classList.toggle("active", isAct);
          pb.setAttribute("aria-pressed", isAct ? "true" : "false");
        }
        emitParams(false);
        renderSignals();
      });
      emptyBox.appendChild(resetFiltersBtn);
      cardsHost.appendChild(emptyBox);
      return;
    }

    for (const sig of filtered) {
      const mres = sig.methodologyResult && sig.methodologyResult.status === "ok" ? sig.methodologyResult : null;
      const isFocusedSig = Boolean(focusedSignalId && (sig.id === focusedSignalId || sig.legacyId === focusedSignalId));
      const card = el("article", `card stress-card stress-card-${sig.severity}${isFocusedSig ? " highlight-row" : ""}`);
      card.id = `signal-${sig.id}`;
      card.dataset.signalId = sig.id;
      if (mres) card.dataset.methodologyRule = mres.ruleId;
      card.tabIndex = -1;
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
      if (mres) {
        badges.appendChild(el("span", "doc-id-pill", `Rule: ${mres.ruleId}`));
      }
      if (refiVintageMismatched && (sig.bucket === "refi_wall" || (mres && mres.ruleId === "refinancing_exposure_v1"))) {
        const curBadge = el("span", "badge status-pending", `Current calculation (${refiResTop.cutoffDate})`);
        curBadge.dataset.currentVintageLabel = "true";
        badges.appendChild(curBadge);
      }
      top.appendChild(badges);

      if (sig.scheduledDate) {
        top.appendChild(el("span", "date-stamp", `Scheduled ${sig.scheduledDate}`));
      } else if (sig.observedDate || sig.asOf) {
        const obsDate = sig.observedDate || sig.asOf || "";
        const dtLabel = sig.bucket === "reg_catalysts" ? `Scheduled ${obsDate}` : `Observed ${obsDate}`;
        top.appendChild(el("span", "date-stamp", dtLabel));
      }
      card.appendChild(top);

      card.appendChild(
        el("h3", "stress-card-headline", mres ? renderMethodologySurface(mres, "card_headline", sig.facilityId || "") : sig.headline)
      );
      const metricText = mres ? renderMethodologySurface(mres, "card_metric", sig.facilityId || "") : sig.metric;
      if (metricText) {
        card.appendChild(el("div", "stress-metric-pill", metricText));
      }

      // Show both unweighted median and weighted FV/par explicitly on BDC dispersion signals
      if (
        sig.targetRef &&
        sig.targetRef.kind === "bdc_tranche" &&
        sig.targetRef.medianFvPct != null &&
        sig.targetRef.weightedFvPct != null
      ) {
        const fvRow = el("div", "stress-fv-breakdown");
        fvRow.appendChild(
          el("span", "stress-fv-chip", `Unweighted median: ${Number(sig.targetRef.medianFvPct).toFixed(2)}%`)
        );
        fvRow.appendChild(
          el("span", "stress-fv-chip", `Weighted FV/par: ${Number(sig.targetRef.weightedFvPct).toFixed(2)}%`)
        );
        if (sig.targetRef.exOutlierDispersionBps != null) {
          fvRow.appendChild(
            el("span", "stress-fv-chip", `Ex-outlier maturity: ${sig.targetRef.exOutlierDispersionBps} bps`)
          );
        }
        card.appendChild(fvRow);
      }

      const detailText = mres ? renderMethodologySurface(mres, "card_detail", sig.facilityId || "") : sig.detail;
      if (detailText) {
        card.appendChild(el("p", "card-summary", detailText));
      }

      if (mres && mres.separateRelatedMeasure && mres.separateRelatedMeasure.reportPath) {
        const sep = mres.separateRelatedMeasure;
        const recRow = el("p", "research-scope-note stress-reconciliation-note");
        const recLink = el(
          "a",
          "related-docket-link",
          `Why Report 01 shows ${sep.approximateHistoricalBp || 388} bp →`
        );
        recLink.href = sep.reportPath;
        recRow.appendChild(recLink);
        if (sep.reconciliationNote) {
          recRow.appendChild(document.createTextNode(` — ${sep.reconciliationNote}`));
        }
        card.appendChild(recRow);
      }

      const qualNote =
        mres && mres.ruleId === "bdc_population_v1"
          ? ""
          : sig.qualificationNote || sig.targetRef?.qualificationNote || "";
      if (qualNote) {
        card.appendChild(el("p", "research-scope-note", qualNote));
      }

      // Evidence provenance line (Scheduled / Observed / Filed / Calculated / Rule snapshot)
      const provParts = [];
      if (mres) {
        const perPart = mres.period ? ` · Period ${mres.period}` : "";
        provParts.push(`Rule ${mres.ruleId} (v${mres.ruleVersion})${perPart} · Snapshot ${mres.snapshot}`);
      }
      if (sig.scheduledDate) provParts.push(`Scheduled ${sig.scheduledDate}`);
      else if (sig.observedDate) provParts.push(`Observed ${sig.observedDate}`);
      if (sig.filedDate) provParts.push(`Filed ${sig.filedDate}`);
      if (sig.calculatedAt) provParts.push(`Calculated ${sig.calculatedAt}`);
      if (provParts.length) {
        card.appendChild(el("div", "stress-provenance-line", provParts.join(" · ")));
      }

      const footer = el("div", "stress-card-footer");
      if (sig.sourceUrl && sig.sourceUrl.startsWith("https://")) {
        footer.appendChild(safeExternalLink(sig.sourceUrl, `${sig.sourceLabel || "Primary source"} ↗`, "stress-source-link"));
      } else if (sig.sourceLabel) {
        footer.appendChild(el("span", "date-stamp", sig.sourceLabel));
      }

      const actionsWrap = el("div", "stress-card-actions");
      const actionLinks = buildSignalActionLinks(sig);
      for (const act of actionLinks) {
        const a = el("a", `btn ${act.primary ? "btn-primary" : "btn-outline"} btn-sm`, act.label);
        a.href = act.href;
        if (act.kind) a.dataset.signalAction = act.kind;
        if (!act.exact) {
          a.title = "Exact record mapping unavailable — opens a broader filtered view";
        }
        actionsWrap.appendChild(a);
      }
      const cardExportAllowed = Boolean(mres) && !(mres.ruleId === "refinancing_exposure_v1" && refiVintageMismatched);
      if (cardExportAllowed) {
        const fileSlug = mres.tranche
          ? `${mres.ruleId}-${String(mres.tranche).toLowerCase()}-${mres.period || mres.snapshot}`
          : mres.ruleId === "refinancing_exposure_v1"
            ? `${mres.ruleId}-${mres.targetYear}-${mres.cutoffDate || mres.snapshot}`
            : `${mres.ruleId}-${mres.snapshot}`;
        const obsCount = Array.isArray(mres.observations)
          ? mres.observations.length
          : mres.ruleId === "refinancing_exposure_v1"
            ? (mres.facilities || []).length + (mres.historicalExtinguishmentRecords || []).length
            : Array.isArray(mres.observationIds)
              ? mres.observationIds.length
              : 0;
        const jsonBtn = el("button", "btn btn-subtle btn-sm", "Export full calculation (JSON)");
        jsonBtn.type = "button";
        jsonBtn.dataset.methodologyExport = "json";
        jsonBtn.dataset.ruleId = mres.ruleId;
        jsonBtn.title = `Export full calculation (${mres.ruleId}) with full provenance as JSON`;
        jsonBtn.addEventListener("click", () => {
          triggerDownload(
            JSON.stringify(buildMethodologyExportObject(mres), null, 2),
            `regwatch-${fileSlug}.json`,
            "application/json"
          );
        });
        const csvLabel = obsCount > 0 ? `Export full calculation (CSV, ${obsCount})` : "Export full calculation (CSV)";
        const csvBtn = el("button", "btn btn-subtle btn-sm", csvLabel);
        csvBtn.type = "button";
        csvBtn.dataset.methodologyExport = "csv";
        csvBtn.dataset.ruleId = mres.ruleId;
        csvBtn.title = `Export full calculation (${mres.ruleId}, ${obsCount} observation rows) as CSV`;
        csvBtn.addEventListener("click", () => {
          const { headers, rows } = buildMethodologyExportCsv(mres);
          triggerCsvDownload(headers, rows, `regwatch-${fileSlug}.csv`);
        });
        actionsWrap.append(jsonBtn, csvBtn);
      }
      if (actionsWrap.childElementCount) {
        footer.appendChild(actionsWrap);
      }
      card.appendChild(footer);
      cardsHost.appendChild(card);
    }
  };

  for (const b of bucketDefs) {
    const isAct = activeBucket === b.id;
    const btn = el("button", `stress-pill${isAct ? " active" : ""}`, `${b.label} (${b.count ?? 0})`);
    btn.type = "button";
    btn.setAttribute("aria-pressed", isAct ? "true" : "false");
    btn.addEventListener("click", () => {
      activeBucket = b.id;
      focusedSignalId = "";
      for (const pb of pillButtons) {
        const on = pb.dataset.bucket === b.id;
        pb.classList.toggle("active", on);
        pb.setAttribute("aria-pressed", on ? "true" : "false");
      }
      emitParams(false);
      renderSignals();
    });
    btn.dataset.bucket = b.id;
    pillButtons.push(btn);
    pillBar.appendChild(btn);
  }

  sevBtn.addEventListener("click", () => {
    elevatedOnly = !elevatedOnly;
    focusedSignalId = "";
    sevBtn.classList.toggle("btn-primary", elevatedOnly);
    sevBtn.classList.toggle("btn-outline", !elevatedOnly);
    sevBtn.setAttribute("aria-pressed", elevatedOnly ? "true" : "false");
    emitParams(false);
    renderSignals();
  });

  let searchTimer = null;
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    focusedSignalId = "";
    renderSignals();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => emitParams(true), 180);
  });

  sec.append(pillBar, controls, cardsHost);
  renderSignals();

  if (focusedSignalId) {
    requestAnimationFrame(() => {
      const resolvedSig = stressData.signals.find(
        (s) => s.id === focusedSignalId || s.legacyId === focusedSignalId
      );
      const targetId = resolvedSig ? `signal-${resolvedSig.id}` : `signal-${focusedSignalId}`;
      const targetCard = document.getElementById(targetId);
      if (targetCard) {
        targetCard.scrollIntoView({ behavior: "auto", block: "center" });
        try {
          targetCard.focus({ preventScroll: true });
        } catch {
          // Ignore
        }
      }
    });
  }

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
        "Tracks disclosed maturity gaps, re-contracting prepayment tests, cash-trap floors, and parent recourse verbatim from SEC credit agreements and 8-Ks—explicitly marking omitted schedules as 'Not disclosed'. Use the GPU SPV Model for contract-expiry & re-leasing waterfalls, or the GPU Hedge & DSCR Simulator for spot-price & curtailment risk."
      )
    );
    tailHead.appendChild(tailTitleWrap);
    const tailActions = el("div", "calc-head-actions");
    const gpuSpvLink = el("a", "btn btn-primary btn-sm", "Model Contract Expiry & Re-Leasing (GPU SPV) →");
    gpuSpvLink.id = "stress-tail-gpu-spv-btn";
    gpuSpvLink.href = "#exposure?mode=gpu_spv&fac=crwv_ddtl_55";
    const simLink = el("a", "btn btn-outline btn-sm", "Model Spot-Price & Curtailment Risk (Hedge Sim) →");
    simLink.id = "stress-tail-sim-btn";
    simLink.href = "#exposure?mode=calculator&sub=hedge&from=models";
    if (typeof onNavigateMode === "function") {
      simLink.addEventListener("click", (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onNavigateMode("calculator_hedge");
      });
    }
    tailActions.append(gpuSpvLink, simLink);
    tailHead.appendChild(tailActions);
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
        if (row.dealId) {
          const dealA = el("a", "related-docket-link", "Inspect deal");
          dealA.href = `#exposure?mode=credit&deal=${encodeURIComponent(row.dealId)}`;
          spBadge.appendChild(dealA);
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
