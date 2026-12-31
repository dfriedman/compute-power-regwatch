/**
 * Compute & Power RegWatch — Overview Landing Page (Phase 2 · P2.1).
 *
 * Surfaces live credit stress indicators, 8 research questions, and recent primary
 * research & regulatory developments within 30 seconds for first-time visitors,
 * reusing existing datasets verbatim (zero custom math or hardcoded constants).
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { isPrimaryDocumentUrl, matchesMarket } from "./filters.js?v=20261231e";
import { getEnabledIssuerDossiers } from "./issuer_dossier_registry.js?v=20261231e";
import { getPublicResearchReports } from "./research_ui.js?v=20261231e";
import { findPublishedRefiResult, renderMethodologySurface } from "./methodology_render.js?v=20261231e";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function fmtUsdM(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return "—";
  if (n === 0) return "$0";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1000) {
    const roundedB = Math.round(abs / 10 + 1e-9) / 100;
    return `${sign}$${roundedB.toFixed(2)}B`;
  }
  const roundedM = Math.round(abs * 10 + 1e-9) / 10;
  return `${sign}$${roundedM.toLocaleString("en-US", { maximumFractionDigits: 1 })}M`;
}

export const RESEARCH_QUESTIONS = [
  {
    id: "q-credit-stress",
    question: "Where is AI infrastructure credit showing stress?",
    dest: "Stress Radar",
    href: "#exposure?mode=stress",
  },
  {
    id: "q-bdc-marks",
    question: "How do lenders value the same GPU-backed loan?",
    dest: "BDC Holdings · Tranche Dispersion",
    href: "#exposure?mode=bdc&view=tranches",
  },
  {
    id: "q-collateral-cliff",
    question: "What happens if a developer loses its collateral exemption?",
    dest: "Utility Collateral · Dominion VA",
    href: "#exposure?mode=calculator&jur=va_dominion&credit=non_ig",
  },
  {
    id: "q-gpu-spv",
    question: "Can a GPU-backed loan withstand falling rental rates?",
    dest: "GPU SPV Model",
    href: "#exposure?mode=gpu_spv",
  },
  {
    id: "q-grid-obligations",
    question: "Which grids impose the largest financial obligations?",
    dest: "Power Tariffs · 6-Grid Board",
    href: "#matrix",
  },
  {
    id: "q-hedge-risk",
    question: "Which risks remain after hedging GPU rental prices?",
    dest: "GPU Hedge & DSCR Simulator",
    href: "#exposure?mode=calculator&sub=hedge&from=models",
  },
  {
    id: "q-insurers",
    question: "Which insurers hold AI infrastructure debt?",
    dest: "Insurer Holdings (Schedule D)",
    href: "#exposure?mode=insurers",
  },
  {
    id: "q-deadlines",
    question: "Which regulatory decisions are approaching?",
    dest: "Power & Grid Deadlines",
    href: "#deadlines?market=power",
  },
];

function deriveRefiYear(stressRadar) {
  const sigs = Array.isArray(stressRadar?.signals) ? stressRadar.signals : [];
  for (const s of sigs) {
    if (s.bucket === "refi_wall") {
      const m = String(s.bucketLabel || s.headline || "").match(/\b(202\d|203\d)\b/);
      if (m) return m[1];
    }
  }
  return "2027";
}

function buildIndicatorCard({ id, label, value, unavailable, detail, href, actionLabel, onRetry }) {
  if (unavailable) {
    const card = el("div", "overview-kpi-card is-unavailable");
    card.id = id;
    card.appendChild(el("div", "overview-kpi-label", label));
    card.appendChild(el("div", "overview-kpi-val is-unavail-text", "Unavailable"));
    card.appendChild(el("div", "overview-kpi-sub", detail || "Dataset failed to load."));
    if (typeof onRetry === "function") {
      const retryBtn = el("button", "btn btn-outline btn-sm", "Retry load");
      retryBtn.type = "button";
      retryBtn.addEventListener("click", onRetry);
      card.appendChild(retryBtn);
    }
    return card;
  }

  const card = el("a", "overview-kpi-card");
  card.id = id;
  card.href = href;
  card.appendChild(el("div", "overview-kpi-label", label));
  card.appendChild(el("div", "overview-kpi-val", value));
  card.appendChild(el("div", "overview-kpi-sub", detail));
  card.appendChild(el("div", "overview-kpi-action", `${actionLabel} →`));
  return card;
}

export function renderOverviewView(data, loaded, opts = {}) {
  const wrap = el("div", "overview-page");
  wrap.id = "overview-section";

  const todayIso = opts.todayIso || new Date().toISOString().slice(0, 10);
  const startPref = opts.preferredStartView || "overview";

  // 1. Compact Identity + Start-View Preference (no splash hero or blocking modal)
  const intro = el("section", "overview-intro");
  intro.id = "overview-intro";
  const introTop = el("div", "overview-intro-top");
  const introCopy = el("div", "overview-intro-copy");
  introCopy.appendChild(
    el(
      "p",
      "overview-lead",
      "Explore how power tariffs, grid constraints, financing structures, and compute markets affect the economics and creditworthiness of AI infrastructure providers."
    )
  );
  introTop.appendChild(introCopy);

  // Subtle device-local Preferred Start View control
  const prefBox = el("div", "overview-start-pref");
  const prefLbl = el("label", "overview-pref-label", "Start page:");
  prefLbl.htmlFor = "overview-start-view-select";
  const prefSel = document.createElement("select");
  prefSel.id = "overview-start-view-select";
  prefSel.className = "overview-pref-select";
  for (const [val, lbl] of [
    ["overview", "Overview (default)"],
    ["power", "Power Wire"],
    ["stress", "Stress Radar"],
  ]) {
    const o = document.createElement("option");
    o.value = val;
    o.textContent = lbl;
    prefSel.appendChild(o);
  }
  prefSel.value = ["overview", "power", "stress"].includes(startPref) ? startPref : "overview";
  prefSel.addEventListener("change", () => {
    if (typeof opts.onPreferredStartViewChange === "function") {
      opts.onPreferredStartViewChange(prefSel.value);
    }
  });
  prefBox.append(prefLbl, prefSel);
  if (prefSel.value !== "overview") {
    const resetPref = el("button", "btn btn-subtle btn-sm", "Reset");
    resetPref.type = "button";
    resetPref.id = "overview-reset-start-pref";
    resetPref.addEventListener("click", () => {
      prefSel.value = "overview";
      if (typeof opts.onPreferredStartViewChange === "function") {
        opts.onPreferredStartViewChange("overview");
      }
    });
    prefBox.appendChild(resetPref);
  }
  introTop.appendChild(prefBox);
  intro.appendChild(introTop);

  // Quick search prompt linking directly to masthead Search RegWatch
  if (typeof opts.onFocusGlobalSearch === "function") {
    const searchPrompt = el("div", "overview-search-cta");
    const searchBtn = el("button", "overview-search-trigger", "Search issuers, tickers, facilities, dockets and research…");
    searchBtn.type = "button";
    searchBtn.id = "overview-search-trigger";
    const kbd = el("kbd", "search-kbd-hint", "/");
    searchBtn.appendChild(kbd);
    searchBtn.addEventListener("click", () => opts.onFocusGlobalSearch());
    searchPrompt.appendChild(searchBtn);
    intro.appendChild(searchPrompt);
  }
  const enabledDossiers = getEnabledIssuerDossiers();
  if (enabledDossiers.length > 0) {
    const dossierStrip = el("div", "overview-dossier-strip");
    dossierStrip.appendChild(
      el("span", "overview-dossier-label", enabledDossiers.length === 1 ? "Issuer Dossier:" : "Issuer Dossiers:")
    );
    for (const cfg of enabledDossiers) {
      const dLink = el("a", "overview-dossier-link", cfg.overviewLinkLabel || `${cfg.navLabel} →`);
      dLink.href = `#issuer/${encodeURIComponent(cfg.groupId)}`;
      dossierStrip.appendChild(dLink);
    }
    intro.appendChild(dossierStrip);
  }
  wrap.appendChild(intro);

  // 2. Four Clickable Live Indicators
  const indSec = el("section", "overview-block");
  indSec.id = "overview-indicators";
  indSec.setAttribute("aria-labelledby", "overview-indicators-heading");
  const indHead = el("div", "overview-block-head");
  const indTitle = el("h2", "overview-section-title", "Live Indicators");
  indTitle.id = "overview-indicators-heading";
  indHead.appendChild(indTitle);
  indHead.appendChild(
    el("span", "overview-block-meta", "Derived directly from primary SEC, NAIC, FERC & state PUC datasets")
  );
  indSec.appendChild(indHead);

  const kpiGrid = el("div", "overview-kpi-grid");

  // Indicator 1: Elevated credit signals
  const sr = data.stressRadar;
  const srLoaded = Boolean(loaded.stressRadar && sr && sr.summary);
  if (srLoaded) {
    const s = sr.summary;
    const elev = Number(s.elevatedSignals ?? 0);
    const total = Number(s.totalSignals ?? 0);
    const watch = Number(s.watchSignals ?? 0);
    kpiGrid.appendChild(
      buildIndicatorCard({
        id: "overview-kpi-stress",
        label: "Elevated Credit Signals",
        value: String(elev),
        unavailable: false,
        detail: `of ${total} active signals (${watch} watch) · Calculated ${sr.asOf || "—"}`,
        href: "#exposure?mode=stress&sev=elevated",
        actionLabel: "Inspect elevated signals",
      })
    );
  } else {
    kpiGrid.appendChild(
      buildIndicatorCard({
        id: "overview-kpi-stress",
        label: "Elevated Credit Signals",
        unavailable: true,
        detail: "Stress Radar dataset unavailable.",
        onRetry: opts.onRetry,
      })
    );
  }

  // Indicator 2: Peak cross-BDC dispersion
  const bdc = data.bdcPrivateCredit;
  const bdcLoaded = Boolean(loaded.bdcPrivateCredit && bdc && Array.isArray(bdc.trancheSummary));
  if (bdcLoaded) {
    const sortedTranches = [...bdc.trancheSummary].sort(
      (a, b) => (Number(b.dispersionBps) || 0) - (Number(a.dispersionBps) || 0)
    );
    const topTr = sortedTranches[0] || null;
    if (topTr) {
      const p = new URLSearchParams({
        mode: "bdc",
        view: "tranches",
        borrower: topTr.borrower,
        tranche: topTr.tranche,
      });
      if (bdc.asOf) p.set("period", bdc.asOf);
      const normCount = Number(topTr.normalizedMarkCount ?? topTr.fundCount ?? 0);
      kpiGrid.appendChild(
        buildIndicatorCard({
          id: "overview-kpi-dispersion",
          label: "Peak Cross-BDC Dispersion",
          value: `${Math.round(Number(topTr.dispersionBps) || 0)} bps`,
          unavailable: false,
          detail: `${topTr.borrower} ${topTr.label} (${topTr.fundCount} funds) · Observed ${bdc.asOf || "—"}`,
          href: `#exposure?${p.toString()}`,
          actionLabel: `Compare ${normCount} ${normCount === 1 ? "mark" : "marks"}`,
        })
      );
    } else {
      kpiGrid.appendChild(
        buildIndicatorCard({
          id: "overview-kpi-dispersion",
          label: "Peak Cross-BDC Dispersion",
          value: "0 bps",
          unavailable: false,
          detail: `No multi-fund tranches observed · Cutoff ${bdc.asOf || "—"}`,
          href: "#exposure?mode=bdc&view=tranches",
          actionLabel: "Open BDC Holdings",
        })
      );
    }
  } else {
    kpiGrid.appendChild(
      buildIndicatorCard({
        id: "overview-kpi-dispersion",
        label: "Peak Cross-BDC Dispersion",
        unavailable: true,
        detail: "BDC Holdings dataset unavailable.",
        onRetry: opts.onRetry,
      })
    );
  }

  // Indicator 3: Calendar-year refinancing exposure (rule-backed; never blends verified draw + unconfirmed commitment)
  if (srLoaded) {
    const refiRes = findPublishedRefiResult(sr);
    const refiYear = refiRes?.targetYear || deriveRefiYear(sr);
    const committedAmt = Number(
      refiRes?.totalCommittedAtSigningUsdM ?? sr.summary.refiWall2027CommittedAtSigningUsdM ?? 0
    );
    const verifiedSub = Number(
      refiRes?.verifiedPrincipalDueInYearSubtotalUsdM ?? sr.summary.refiWall2027VerifiedPrincipalSubtotalUsdM ?? 0
    );
    const combinedDue =
      refiRes?.combinedPrincipalDueInYearUsdM ?? sr.summary.refiWall2027CombinedPrincipalDueUsdM ?? null;
    const prospectiveN = Number(refiRes?.prospectiveFacilityCount ?? sr.summary.prospectiveRefiCount ?? 0);
    const verifiedN = Number(refiRes?.verifiedBalanceFacilityCount ?? sr.summary.refiWall2027VerifiedFacilityCount ?? 0);
    const histDragM = Number(refiRes?.historicalExtinguishmentFeesUsdM ?? sr.summary.historicalBridgeDragUsdM ?? 0);
    const valStr =
      refiRes && refiRes.status === "ok"
        ? renderMethodologySurface(refiRes, "kpi_value")
        : combinedDue != null
          ? fmtUsdM(combinedDue)
          : `${fmtUsdM(committedAmt)} committed`;
    let detailStr;
    if (refiRes && refiRes.status === "ok") {
      detailStr = renderMethodologySurface(refiRes, "kpi_detail");
    } else {
      const detailBits =
        combinedDue != null
          ? [`${prospectiveN} prospective ${prospectiveN === 1 ? "facility" : "facilities"} · verified principal due`, `${fmtUsdM(committedAmt)} committed`]
          : [
              `${prospectiveN} prospective ${prospectiveN === 1 ? "facility" : "facilities"} (${verifiedN}/${prospectiveN} balances verified: ${fmtUsdM(verifiedSub)})`,
              "combined principal due unverified",
            ];
      if (histDragM > 0) {
        detailBits.push(`excl. ${fmtUsdM(histDragM)} 2026 takeout drag`);
      }
      detailStr = detailBits.join(" · ");
    }
    const finalDetailStr = `${detailStr} · Cutoff ${refiRes?.cutoffDate || sr.asOf || "—"}`;
    kpiGrid.appendChild(
      buildIndicatorCard({
        id: "overview-kpi-refi",
        label: `Tracked ${refiYear} Refi & Step-Up Wall`,
        value: valStr,
        unavailable: Boolean(refiRes && refiRes.status === "held"),
        detail: finalDetailStr,
        href: "#exposure?mode=stress&bucket=refi_wall",
        actionLabel: `View ${refiYear} refi signals`,
      })
    );
  } else {
    kpiGrid.appendChild(
      buildIndicatorCard({
        id: "overview-kpi-refi",
        label: "Tracked Refi & Step-Up Wall",
        unavailable: true,
        detail: "Stress Radar dataset unavailable.",
        onRetry: opts.onRetry,
      })
    );
  }

  // Indicator 4: Upcoming power deadlines (explicit all-regions destination so saved regional filter never hides global count)
  const dlLoaded = Boolean(loaded.deadlines && Array.isArray(data.deadlines));
  if (dlLoaded) {
    const powerUpcoming = data.deadlines
      .filter(
        (dl) =>
          (dl.status === "upcoming" || dl.status === "extended") &&
          dl.date >= todayIso &&
          matchesMarket(dl, "power", { includeBridge: true, docketsById: data.docketsById })
      )
      .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
    const nextDl = powerUpcoming[0] || null;
    kpiGrid.appendChild(
      buildIndicatorCard({
        id: "overview-kpi-deadlines",
        label: "Upcoming Power Deadlines",
        value: String(powerUpcoming.length),
        unavailable: false,
        detail: nextDl
          ? `Next: ${nextDl.date} (${nextDl.agency}) · All regions · Power Markets`
          : `0 upcoming deadlines from ${todayIso} · All regions · Power Markets`,
        href: "#deadlines?market=power&region=all",
        actionLabel: "Open Power Deadlines",
      })
    );
  } else {
    kpiGrid.appendChild(
      buildIndicatorCard({
        id: "overview-kpi-deadlines",
        label: "Upcoming Power Deadlines",
        unavailable: true,
        detail: "Deadlines dataset unavailable.",
        onRetry: opts.onRetry,
      })
    );
  }

  indSec.appendChild(kpiGrid);
  wrap.appendChild(indSec);

  // 3. Research Questions (8 compact clickable links + Role Playbooks link)
  const qSec = el("section", "overview-block");
  qSec.id = "overview-questions";
  const qHead = el("div", "overview-block-head");
  qHead.appendChild(el("h2", "overview-section-title", "Start With a Question"));
  const playbooksLink = el("a", "overview-head-link", "Role Playbooks →");
  playbooksLink.href = "#about/roles";
  qHead.appendChild(playbooksLink);
  qSec.appendChild(qHead);

  const qGrid = el("div", "overview-question-grid");
  for (const item of RESEARCH_QUESTIONS) {
    const a = el("a", "overview-question-card");
    a.id = item.id;
    a.href = item.href;
    a.appendChild(el("span", "overview-question-text", item.question));
    a.appendChild(el("span", "overview-question-dest", `${item.dest} →`));
    qGrid.appendChild(a);
  }
  qSec.appendChild(qGrid);
  wrap.appendChild(qSec);

  // 4. Recent Research & Developments (2 columns desktop, stacked mobile)
  const recSec = el("section", "overview-block");
  recSec.id = "overview-recent";
  const recHead = el("div", "overview-block-head");
  recHead.appendChild(el("h2", "overview-section-title", "Recent Research & Developments"));
  recHead.appendChild(el("span", "overview-block-meta", "Ordered chronologically by publication or deadline date"));
  recSec.appendChild(recHead);

  const twoCol = el("div", "overview-two-col");

  // Left Column: Latest Research Report, Research Note, and Monday Brief
  const leftCol = el("div", "overview-col");
  const leftHead = el("div", "overview-col-head");
  leftHead.appendChild(el("h3", "overview-col-title", "Research & Briefs"));
  const leftLinks = el("div", "overview-col-links");
  const allRepA = el("a", "overview-head-link", "All reports →");
  allRepA.href = "#research";
  const allBriefA = el("a", "overview-head-link", "Monday Briefs →");
  allBriefA.href = "#research?sub=briefs";
  leftLinks.append(allRepA, allBriefA);
  leftHead.appendChild(leftLinks);
  leftCol.appendChild(leftHead);

  const resList = el("div", "overview-feed-list");
  const allPublicReports = getPublicResearchReports(data.research).sort((a, b) =>
    String(b.publishedDate || "").localeCompare(String(a.publishedDate || ""))
  );
  const latestNote = allPublicReports.find((r) => /^Research Note/i.test(String(r.number || ""))) || null;
  const latestReport = allPublicReports.find((r) => !/^Research Note/i.test(String(r.number || ""))) || null;
  const allBriefs = Array.isArray(data.briefs?.briefs)
    ? [...data.briefs.briefs].sort((a, b) => String(b.publishedDate || "").localeCompare(String(a.publishedDate || "")))
    : [];
  const latestBrief = allBriefs[0] || null;

  const researchCards = [];
  if (latestBrief && latestBrief.briefPath) {
    researchCards.push({
      kicker: "Monday Brief",
      date: latestBrief.publishedDate || "",
      title: latestBrief.title,
      summary: latestBrief.leadSummary || latestBrief.subtitle || "",
      href: latestBrief.briefPath,
    });
  }
  if (latestNote && latestNote.reportPath) {
    researchCards.push({
      kicker: latestNote.number || "Research Note",
      date: latestNote.publishedDate || "",
      title: latestNote.title,
      summary: latestNote.subtitle || latestNote.summary || "",
      href: latestNote.reportPath,
    });
  }
  if (latestReport && latestReport.reportPath) {
    researchCards.push({
      kicker: latestReport.number || "Report",
      date: latestReport.publishedDate || "",
      title: latestReport.title,
      summary: latestReport.subtitle || latestReport.summary || "",
      href: latestReport.reportPath,
    });
  }

  if (!researchCards.length) {
    resList.appendChild(el("p", "date-stamp", "No published research items available."));
  } else {
    for (const rc of researchCards) {
      const a = el("a", "overview-item-card");
      a.href = rc.href;
      const meta = el("div", "overview-item-meta");
      meta.appendChild(el("span", "badge badge-research-num", rc.kicker));
      if (rc.date) meta.appendChild(el("span", "date-stamp", rc.date));
      a.appendChild(meta);
      a.appendChild(el("div", "overview-item-title", rc.title));
      if (rc.summary) {
        const cleanSum = rc.summary.length > 155 ? `${rc.summary.slice(0, 152)}…` : rc.summary;
        a.appendChild(el("p", "overview-item-sub", cleanSum));
      }
      resList.appendChild(a);
    }
  }
  leftCol.appendChild(resList);

  // Right Column: Latest Primary Filings & Next Hard Deadlines
  const rightCol = el("div", "overview-col");
  const rightHead = el("div", "overview-col-head");
  rightHead.appendChild(el("h3", "overview-col-title", "Primary Filings & Upcoming Decisions"));
  const rightLinks = el("div", "overview-col-links");
  const pWireA = el("a", "overview-head-link", "Power Wire →");
  pWireA.href = "#feed?market=power";
  const cWireA = el("a", "overview-head-link", "Compute Wire →");
  cWireA.href = "#feed?market=compute";
  rightLinks.append(pWireA, cWireA);
  rightHead.appendChild(rightLinks);
  rightCol.appendChild(rightHead);

  const devList = el("div", "overview-feed-list");
  const primaryEvents = (data.events || [])
    .filter((ev) => isPrimaryDocumentUrl(ev.sourceUrl, data.schema))
    .sort((a, b) => String(b.publishedDate || "").localeCompare(String(a.publishedDate || "")))
    .slice(0, 2);

  for (const ev of primaryEvents) {
    const a = el("a", "overview-item-card");
    a.href = `#feed/${encodeURIComponent(ev.id)}`;
    const meta = el("div", "overview-item-meta");
    meta.appendChild(el("span", "badge badge-primary-doc", `Primary · ${ev.agency || "Filing"}`));
    meta.appendChild(el("span", "date-stamp", ev.publishedDate || ""));
    a.appendChild(meta);
    a.appendChild(el("div", "overview-item-title", ev.title));
    devList.appendChild(a);
  }

  const nextDeadlines = (data.deadlines || [])
    .filter((dl) => (dl.status === "upcoming" || dl.status === "extended") && dl.date >= todayIso)
    .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")))
    .slice(0, 3);

  for (const dl of nextDeadlines) {
    const a = el("a", "overview-item-card overview-deadline-item");
    a.href = dl.docketId ? `#dockets/${encodeURIComponent(dl.docketId)}` : "#deadlines?market=power";
    const meta = el("div", "overview-item-meta");
    meta.appendChild(el("span", "badge status-pending", `Deadline · ${dl.agency || ""}`));
    meta.appendChild(el("span", "date-stamp", dl.date || ""));
    a.appendChild(meta);
    a.appendChild(el("div", "overview-item-title", dl.title));
    devList.appendChild(a);
  }

  if (!devList.childElementCount) {
    devList.appendChild(
      el(
        "p",
        "date-stamp",
        loaded.events || loaded.deadlines ? "No recent filings or upcoming deadlines." : "Regulatory feeds unavailable."
      )
    );
  }
  rightCol.appendChild(devList);

  twoCol.append(leftCol, rightCol);
  recSec.appendChild(twoCol);
  wrap.appendChild(recSec);

  return wrap;
}
