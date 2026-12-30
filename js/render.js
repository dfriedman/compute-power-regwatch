/**
 * XSS-safe DOM rendering helpers for all 5 views:
 * Feed, Proceedings & Dockets, Deadlines, Venue & Tariff Board, and About & Changelog.
 */

import {
  extractCompactLead,
  isInForceStatus,
  isLandingPageUrl,
  isPrimaryDocumentUrl,
  isPrimaryDomain,
  matchesRegion,
  matchesSearch,
  parseThresholdMw,
} from "./filters.js?v=20261230o";
import { mountVisualStrip, renderHorizontalBarChart } from "./charts.js?v=20261230o";
import { triggerCsvDownload } from "./csv.js?v=20261230o";
import { downloadDeadlineIcs } from "./ics.js?v=20261230o";
import { appendWithGlossary } from "./glossary.js?v=20261230o";
import { renderActivityPulsePanel } from "./briefing.js?v=20261230o";
import { renderRolePlaybooksSection } from "./roles.js?v=20261230o";
import { renderStressTesterView } from "./calculator_ui.js?v=20261230o";
import { renderCreditTapeView } from "./credit_tape.js?v=20261230o";
import { renderStressRadarView } from "./stress_radar.js?v=20261230o";
import { renderDcLoansCompsView } from "./dc_loans_comps.js?v=20261230o";
import { renderPoweredShellModelView } from "./powered_shell_ui.js?v=20261230o";
import { renderGpuSpvModelView } from "./gpu_spv_ui.js?v=20261230o";
import { renderInsurerRbcModelView } from "./insurer_rbc_ui.js?v=20261230o";
import { renderBdcPrivateCreditView } from "./bdc_private_credit.js?v=20261230o";
import { renderInsurerScheduleDView } from "./insurer_schedule_d.js?v=20261230o";
import { renderMarketSignalsView } from "./signals_ui.js?v=20261230o";
import { createShareButton } from "./share.js?v=20261230o";
import { createWatchButton } from "./watchlist.js?v=20261230o";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function safeExternalLink(url, label, className = "") {
  const a = document.createElement("a");
  if (typeof url === "string" && url.startsWith("https://")) {
    a.href = url;
  } else {
    a.href = "#";
  }
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  if (className) a.className = className;
  a.textContent = label;
  return a;
}

function agencyBadge(agency, agenciesById) {
  const badge = el("span", "badge badge-agency", agency);
  const info = agenciesById && agenciesById.get(agency);
  if (info && info.name) badge.title = info.name;
  return badge;
}

function regionBadge(record) {
  const reg = String((record && record.region) || "US").toUpperCase();
  if (reg === "UK") {
    const b = el("span", "badge badge-region-uk", "UK");
    b.title = "United Kingdom regulatory filing";
    return b;
  }
  if (reg === "CA") {
    const b = el("span", "badge badge-region-ca", "CA");
    b.title = "Canada regulatory filing";
    return b;
  }
  if (reg === "EU") {
    const b = el("span", "badge badge-region-eu", "EU");
    b.title = "European Union regulatory filing";
    return b;
  }
  if (reg === "AU") {
    const b = el("span", "badge badge-region-au", "AU");
    b.title = "Australia regulatory filing";
    return b;
  }
  if (reg === "APAC") {
    const b = el("span", "badge badge-region-apac", "APAC");
    b.title = "Asia-Pacific (SG, MY, JP) regulatory filing";
    return b;
  }
  return null;
}

function createSortableTh(label, colKey, getSortState, onToggle) {
  const th = el("th");
  const btn = el("button", "sort-th-btn");
  btn.type = "button";
  btn.dataset.sortCol = colKey;
  const labelSpan = el("span", "", label);
  const arrowSpan = el("span", "sort-th-arrow", "↕");
  arrowSpan.setAttribute("aria-hidden", "true");
  btn.append(labelSpan, arrowSpan);

  const syncAria = () => {
    const st = getSortState();
    if (st.col === colKey) {
      th.setAttribute("aria-sort", st.dir === "asc" ? "ascending" : "descending");
      arrowSpan.textContent = st.dir === "asc" ? "↑" : "↓";
      btn.classList.add("is-sorted");
    } else {
      th.setAttribute("aria-sort", "none");
      arrowSpan.textContent = "↕";
      btn.classList.remove("is-sorted");
    }
  };
  btn.addEventListener("click", () => onToggle(colKey));
  th._syncSortAria = syncAria;
  syncAria();
  th.appendChild(btn);
  return th;
}

function sectorIndicator(sector, record = null) {
  const wrap = el("span", "sector-indicator");
  wrap.appendChild(el("span", `sector-dot sector-dot-${sector === "compute" ? "compute" : "power"}`));
  let label = "Power Markets";
  if (sector === "compute") {
    const agency = String(record?.agency || "").toUpperCase();
    if (agency === "SEC") label = "Compute financing";
    else if (agency === "BIS") label = "Compute policy";
    else label = "Compute Derivatives";
  }
  wrap.appendChild(document.createTextNode(label));
  return wrap;
}

/**
 * Evidence-based source provenance badge (replaces redundant Automated vs. AI summary labels;
 * sitewide banner & footer disclose that summaries are AI-drafted).
 */
export function reviewBadge(record, url = "", schema = null) {
  const targetUrl = url || (record && (record.sourceUrl || record.primaryUrl)) || "";
  if (targetUrl && isPrimaryDocumentUrl(targetUrl, schema)) {
    const b = el("span", "badge badge-primary-doc", "Primary filing");
    b.title = "Links directly to an official regulator, Federal Register, or exchange document. Summary drafted by AI; inspect the linked primary source directly.";
    return b;
  }
  if (targetUrl && isPrimaryDomain(targetUrl, schema) && isLandingPageUrl(targetUrl, schema)) {
    const b = el("span", "badge badge-portal-pending", "Official portal · doc pending");
    b.title = "Links to an official agency portal while a direct document URL is pending. Summary drafted by AI.";
    return b;
  }
  const b = el("span", "badge badge-secondary", "Secondary coverage");
  b.title = "Secondary news or law-firm reporting rather than a direct regulator or exchange filing. Summary drafted by AI.";
  return b;
}

const EVIDENCE_DEPTH_META = {
  full_document: {
    label: "Full document",
    title: "Evidence depth: summarized from the full primary filing or codified rule text (describes source input scope, not independent human verification).",
  },
  extracted_passage: {
    label: "Extracted passage",
    title: "Evidence depth: summarized from an extracted Federal Register notice block, abstract, or official filing table row.",
  },
  rss_excerpt: {
    label: "RSS excerpt",
    title: "Evidence depth: summarized from an RSS feed description excerpt rather than the full linked article.",
  },
  headline_only: {
    label: "Headline only",
    title: "Evidence depth: captured from a feed headline and metadata only — open the linked source for full context.",
  },
  unrecorded: {
    label: "Depth unrecorded",
    title: "Evidence depth was not recorded for this earlier entry; open the linked source directly.",
  },
};

function evidenceDepthBadge(record) {
  const raw = record && record.evidenceDepth;
  const depth = raw && EVIDENCE_DEPTH_META[raw] ? raw : "unrecorded";
  const info = EVIDENCE_DEPTH_META[depth];
  const b = el("span", `badge badge-depth badge-depth-${depth}`, info.label);
  b.title = info.title;
  return b;
}

function wireProvenanceMeta(ev, schema) {
  const targetUrl = (ev && (ev.sourceUrl || ev.primaryUrl)) || "";
  const rawDepth = ev && ev.evidenceDepth;
  const depthKey = rawDepth && EVIDENCE_DEPTH_META[rawDepth] ? rawDepth : "unrecorded";
  const depthLabels = {
    full_document: "Full text",
    extracted_passage: "Extracted passage",
    rss_excerpt: "RSS excerpt",
    headline_only: "Headline only",
    unrecorded: "",
  };

  let pubLabel = "Secondary";
  let pubClass = "wire-prov-secondary";
  if (targetUrl && isPrimaryDocumentUrl(targetUrl, schema)) {
    pubLabel = "Primary";
    pubClass = "wire-prov-primary";
  } else if (targetUrl && isPrimaryDomain(targetUrl, schema) && isLandingPageUrl(targetUrl, schema)) {
    pubLabel = "Official portal";
    pubClass = "wire-prov-caution";
  }

  const depthText = depthLabels[depthKey] || "";
  const combined = depthText ? `${pubLabel} · ${depthText}` : pubLabel;
  const isCaution = depthKey === "headline_only" || pubClass === "wire-prov-caution";
  const span = el("span", `wire-provenance ${isCaution ? "wire-prov-caution" : pubClass}`, combined);
  span.dataset.depth = depthKey;
  span.title =
    depthKey !== "unrecorded"
      ? `${pubLabel} source. ${EVIDENCE_DEPTH_META[depthKey].title}`
      : `${pubLabel} source. Summary drafted by AI; verify against the linked primary source.`;
  return span;
}

function appendCompanionLinks(container, record) {
  if (!record || !Array.isArray(record.companionLinks) || !record.companionLinks.length) return;
  for (const item of record.companionLinks) {
    if (item && typeof item.url === "string" && item.url.startsWith("https://") && item.label) {
      container.appendChild(safeExternalLink(item.url, `${item.label} ↗`));
    }
  }
}

/**
 * R0-6: Honest source link labelling using sourceName (fallback "Source").
 */
function buildSourceLinkGroup(url, sourceName, documentId, schema, { includeSecondaryBadge = false } = {}) {
  const wrap = document.createDocumentFragment();
  if (documentId) {
    wrap.appendChild(el("span", "doc-id-pill", documentId));
  }
  if (!url || !url.startsWith("https://")) {
    wrap.appendChild(el("span", "date-stamp", "Source link pending"));
    return wrap;
  }
  if (includeSecondaryBadge && !isPrimaryDomain(url, schema)) {
    wrap.appendChild(el("span", "badge badge-secondary", "Secondary"));
  }
  const landing = isLandingPageUrl(url, schema);
  const label = landing
    ? "Agency portal ↗ (doc link pending)"
    : `${sourceName || "Source"} ↗`;
  wrap.appendChild(safeExternalLink(url, label));
  return wrap;
}

function statusBadgeClass(category, statusText) {
  const cat = (category || "").toLowerCase();
  if (cat === "adopted") return "status-adopted";
  if (cat === "compliance") return "status-compliance";
  if (cat === "pending") return "status-pending";
  if (cat === "appeal") return "status-appeal";
  if (cat === "exploratory") return "status-exploratory";
  const low = (statusText || "").toLowerCase();
  if (low.includes("appeal")) return "status-appeal";
  if (low.includes("adopted") || low.includes("final") || low.includes("enforcement") || low.includes("live") || low.includes("approved") || low.includes("accepted")) {
    return "status-adopted";
  }
  if (low.includes("compliance") || low.includes("implementation")) return "status-compliance";
  if (low.includes("pending") || low.includes("review") || low.includes("extended") || low.includes("rulemaking") || low.includes("inquiry") || low.includes("active") || low.includes("scheduled")) {
    return "status-pending";
  }
  return "status-exploratory";
}

function renderBridgeAnalysis(record, seenTerms) {
  if (!record.bridgeMechanism && !record.bridgeCounterargument) return null;
  const box = el("div", "bridge-analysis-box");
  const head = el("div", "bridge-analysis-head");
  head.appendChild(el("span", "bridge-analysis-kicker", "Analytical Framing · Compute ↔ Power Mechanism"));
  head.appendChild(el("span", "bridge-analysis-caveat", "Conditional interpretation (not stated in filing)"));
  box.appendChild(head);

  if (record.bridgeMechanism) {
    const p1 = el("p", "bridge-analysis-row");
    p1.appendChild(el("strong", "", "Economic mechanism: "));
    appendWithGlossary(p1, record.bridgeMechanism, seenTerms);
    box.appendChild(p1);
  }
  if (record.bridgeCounterargument) {
    const p2 = el("p", "bridge-analysis-row");
    p2.appendChild(el("strong", "", "Counterargument / risk owner: "));
    appendWithGlossary(p2, record.bridgeCounterargument, seenTerms);
    box.appendChild(p2);
  }
  return box;
}

function renderAnalystNote(record) {
  if (!record.analystNote || record.reviewStatus !== "verified") return null;
  const box = el("div", "callout-box analyst-note");
  box.appendChild(el("span", "callout-label", "Analyst note — Dave Friedman:"));
  box.appendChild(document.createTextNode(record.analystNote));
  return box;
}

function renderRelatedPosts(record) {
  if (!Array.isArray(record.relatedPosts) || !record.relatedPosts.length) return null;
  const row = el("div", "card-links");
  row.style.marginBottom = "0.6rem";
  row.appendChild(el("span", "callout-label", "Related analysis:"));
  for (const post of record.relatedPosts) {
    if (post && post.url && post.title) {
      row.appendChild(safeExternalLink(post.url, `${post.title} ↗`));
    }
  }
  return row;
}

function renderAdditionalSources(record) {
  const extras = (record.sources || []).filter(
    (s) => s && typeof s.url === "string" && s.url.startsWith("https://") && s.url !== record.sourceUrl
  );
  if (!extras.length) return null;
  const row = el("div", "also-reported");
  row.appendChild(el("span", "", "Also reported by:"));
  for (const s of extras) {
    row.appendChild(safeExternalLink(s.url, `${s.label || "Source"} ↗`));
  }
  return row;
}

export function renderSkeletons(count = 3) {
  const list = el("div", "card-list");
  for (let i = 0; i < count; i += 1) {
    list.appendChild(el("div", "skeleton-card"));
  }
  return list;
}

export function renderLoadError(message, onRetry, showLocalhostHint) {
  const box = el("div", "empty-state");
  box.appendChild(el("p", "", message));
  if (showLocalhostHint) {
    box.appendChild(el("p", "date-stamp", "Local preview tip: serve via 'python -m http.server 8000'."));
  }
  const btn = el("button", "btn btn-outline", "Retry");
  btn.type = "button";
  btn.addEventListener("click", onRetry);
  box.appendChild(btn);
  return box;
}

function renderEmpty(message) {
  const box = el("div", "empty-state");
  box.appendChild(el("p", "", message));
  return box;
}

function formatUtcStamp(isoStr) {
  if (!isoStr || typeof isoStr !== "string") return "—";
  if (isoStr.length >= 16 && isoStr.includes("T")) {
    return isoStr.replace("T", " ").slice(0, 16) + " UTC";
  }
  return isoStr;
}

/**
 * View 1: Regulatory Feed
 */
export function renderFeedView(events, docketsById, schema, options = {}) {
  const frag = document.createDocumentFragment();
  frag.appendChild(el("h2", "sr-only", "Regulatory Feed"));

  if (options.focusEventId && !events.some((e) => e.id === options.focusEventId)) {
    const notice = el("div", "banner banner-amber");
    notice.id = "not-found-alert";
    notice.setAttribute("role", "alert");
    notice.setAttribute("tabindex", "-1");
    notice.textContent = `Event not found (${options.focusEventId}). Showing matching developments below.`;
    frag.appendChild(notice);
  }

  if (!events.length) {
    frag.appendChild(renderEmpty("No regulatory events match the current filters. Try clearing your search or widening filters."));
    return frag;
  }

  const pageSize = 50;
  const page = options.page || 1;
  const totalPages = Math.max(1, Math.ceil(events.length / pageSize));
  const slice = events.slice((page - 1) * pageSize, page * pageSize);

  const compactMode = (options.density || "compact") === "compact";
  const list = el("div", compactMode ? "wire-list card-list-compact" : "wire-list");
  for (const ev of slice) {
    const isFocused = options.focusEventId && ev.id === options.focusEventId;
    const isCompactCard = compactMode && !isFocused;
    const impactCls = ev.impact === "high" ? " impact-high" : "";
    const card = el(
      "article",
      `card${impactCls}${isCompactCard ? " card-compact" : ""}${isFocused ? " highlight-target" : ""}`
    );
    card.id = `event-${ev.id}`;
    if (isFocused) card.setAttribute("tabindex", "-1");

    const grid = el("div", "wire-grid");

    // Left editorial rail: date, clean mono agency/region eyebrow, event type
    const rail = el("div", "wire-rail");
    rail.appendChild(el("span", "wire-date", ev.publishedDate));
    const agencyInfo = options.agenciesById && options.agenciesById.get(ev.agency);
    const eyebrowText = ev.region && ev.region !== "US" ? `${ev.region} · ${ev.agency}` : ev.agency;
    const eyebrow = el("span", "wire-eyebrow", eyebrowText);
    if (agencyInfo && agencyInfo.name) {
      eyebrow.title = agencyInfo.level ? `${agencyInfo.name} (${agencyInfo.level})` : agencyInfo.name;
    }
    rail.appendChild(eyebrow);
    rail.appendChild(el("span", "wire-type", ev.eventType));
    grid.appendChild(rail);

    // Right editorial body
    const body = el("div", "wire-body");

    const topLine = el("div", "card-top-line");
    const leftMeta = el("div", "badge-row");
    leftMeta.appendChild(sectorIndicator(ev.sector, ev));
    if (ev.crossMarket) leftMeta.appendChild(el("span", "badge badge-bridge", "Cross-Market Bridge"));
    if (options.showNewMarks && options.lastVisitIso && ev.firstSeen && ev.firstSeen > options.lastVisitIso) {
      leftMeta.appendChild(el("span", "badge badge-new", "NEW"));
    }
    if (ev.status === "corrected") {
      leftMeta.appendChild(el("span", "badge badge-corrected", `Corrected ${ev.updatedAt || ev.publishedDate}`));
    }
    topLine.appendChild(leftMeta);
    body.appendChild(topLine);

    body.appendChild(el("h3", "card-title", ev.title));
    const seenTerms = new Set();

    const leadText = ev.whyItMatters || ev.summary || "";
    if (leadText) {
      const leadP = el("p", "card-lead");
      appendWithGlossary(leadP, leadText, seenTerms);
      body.appendChild(leadP);
    }

    const detailsWrap = el("div", isCompactCard ? "card-details hidden" : "card-details");
    const detailsId = `details-${ev.id}`;
    detailsWrap.id = detailsId;

    const noteEl = renderAnalystNote(ev);
    if (noteEl) detailsWrap.appendChild(noteEl);

    if (ev.summary && ev.summary !== leadText) {
      const summaryP = el("p", "card-summary");
      appendWithGlossary(summaryP, ev.summary, seenTerms);
      detailsWrap.appendChild(summaryP);
    }

    if (Array.isArray(ev.keyTakeaways) && ev.keyTakeaways.length) {
      const ul = el("ul", "takeaways-list");
      for (const item of ev.keyTakeaways.slice(0, 2)) {
        const li = el("li");
        appendWithGlossary(li, item, seenTerms);
        ul.appendChild(li);
      }
      detailsWrap.appendChild(ul);
      if (ev.keyTakeaways.length > 2) {
        const extra = ev.keyTakeaways.slice(2);
        const det = el("details", "more-takeaways");
        det.appendChild(el("summary", "", `+${extra.length} more takeaway${extra.length > 1 ? "s" : ""}`));
        const ulExtra = el("ul", "takeaways-list");
        for (const item of extra) {
          const li = el("li");
          appendWithGlossary(li, item, seenTerms);
          ulExtra.appendChild(li);
        }
        det.appendChild(ulExtra);
        detailsWrap.appendChild(det);
      }
    }

    const bridgeEl = renderBridgeAnalysis(ev, seenTerms);
    if (bridgeEl) detailsWrap.appendChild(bridgeEl);

    const alsoEl = renderAdditionalSources(ev);
    if (alsoEl) detailsWrap.appendChild(alsoEl);

    const relEl = renderRelatedPosts(ev);
    if (relEl) detailsWrap.appendChild(relEl);

    if (ev.documentId || (Array.isArray(ev.companionLinks) && ev.companionLinks.length)) {
      const docMetaRow = el("div", "wire-detail-docs");
      if (ev.documentId) {
        docMetaRow.appendChild(el("span", "doc-id-pill", ev.documentId));
      }
      appendCompanionLinks(docMetaRow, ev);
      detailsWrap.appendChild(docMetaRow);
    }

    const hasDetails = detailsWrap.childElementCount > 0;
    if (hasDetails) {
      body.appendChild(detailsWrap);
    }

    const footer = el("div", "card-footer");
    const footerLeft = el("div", "card-footer-left");

    if (isCompactCard && hasDetails) {
      const expandBtn = el("button", "card-expand-btn", "Details ▾");
      expandBtn.type = "button";
      expandBtn.setAttribute("aria-expanded", "false");
      expandBtn.setAttribute("aria-controls", detailsId);
      expandBtn.addEventListener("click", () => {
        const isHidden = detailsWrap.classList.toggle("hidden");
        expandBtn.setAttribute("aria-expanded", isHidden ? "false" : "true");
        expandBtn.textContent = isHidden ? "Details ▾" : "Less ▴";
        card.classList.toggle("is-expanded", !isHidden);
      });
      footerLeft.appendChild(expandBtn);
    } else if (Array.isArray(ev.tags) && ev.tags.length) {
      const tagsWrap = el("div", "tag-list");
      for (const tag of ev.tags) tagsWrap.appendChild(el("span", "tag", `#${tag}`));
      footerLeft.appendChild(tagsWrap);
    }

    footer.appendChild(footerLeft);

    const links = el("div", "card-links");
    if (ev.docketId && docketsById.has(ev.docketId)) {
      const docket = docketsById.get(ev.docketId);
      const dLink = el("a", "", `Docket: ${docket.docketNumber}`);
      dLink.href = `#dockets/${encodeURIComponent(docket.id)}`;
      links.appendChild(dLink);
    }
    if (Array.isArray(ev.secondaryDocketIds)) {
      for (const secId of ev.secondaryDocketIds) {
        if (secId === ev.docketId || !docketsById.has(secId)) continue;
        const secDocket = docketsById.get(secId);
        const secLink = el("a", "", `Also: ${secDocket.docketNumber}`);
        secLink.href = `#dockets/${encodeURIComponent(secDocket.id)}`;
        links.appendChild(secLink);
      }
    }
    links.appendChild(wireProvenanceMeta(ev, schema));
    links.appendChild(buildSourceLinkGroup(ev.sourceUrl, ev.sourceName, null, schema));
    links.appendChild(
      createShareButton({
        url: `#feed/${encodeURIComponent(ev.id)}`,
        title: ev.title,
        text: `${ev.agency ? `${ev.agency}: ` : ""}${ev.title}`,
        className: "share-trigger-inline",
        ariaLabel: `Share ${ev.title}`,
      })
    );
    footer.appendChild(links);

    body.appendChild(footer);
    grid.appendChild(body);
    card.appendChild(grid);
    list.appendChild(card);
  }
  frag.appendChild(list);

  if (totalPages > 1 && options.onPageChange) {
    const pager = el("div", "pagination-bar");
    const prevBtn = el("button", "btn btn-outline", "← Previous");
    prevBtn.type = "button";
    prevBtn.disabled = page <= 1;
    prevBtn.addEventListener("click", () => options.onPageChange(page - 1));
    const nextBtn = el("button", "btn btn-outline", "Next →");
    nextBtn.type = "button";
    nextBtn.disabled = page >= totalPages;
    nextBtn.addEventListener("click", () => options.onPageChange(page + 1));
    pager.append(prevBtn, el("span", "date-stamp", `Page ${page} of ${totalPages}`), nextBtn);
    frag.appendChild(pager);
  }

  return frag;
}

const DOCKET_STAGES = [
  "Filed / Opened",
  "Review / Comment",
  "Order / Compliance",
  "Effective / Live",
];

function hasFutureEffectiveDate(statusText, todayIso = new Date().toISOString().slice(0, 10)) {
  const m = String(statusText || "").match(
    /\b(?:pending\s+effective|effective|takes\s+effect|commences)\s+((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})\b/i
  );
  if (!m) return false;
  const iso = parseMonthDayYearIso(m[1]);
  return Boolean(iso && iso > todayIso);
}

export function docketStageIndex(statusText, todayIso = new Date().toISOString().slice(0, 10)) {
  const low = (statusText || "").toLowerCase();
  if (hasFutureEffectiveDate(statusText, todayIso)) {
    return 2;
  }
  if (
    low.includes("live") ||
    low.includes("in effect") ||
    low.includes("effective") ||
    low.includes("adopted") ||
    low.includes("final order") ||
    low.includes("approved") ||
    low.includes("enacted") ||
    low.includes("enforcement")
  ) {
    return 3;
  }
  if (
    low.includes("compliance") ||
    low.includes("implementation") ||
    low.includes("suspended") ||
    low.includes("appeal") ||
    low.includes("rehearing") ||
    low.includes("accepted") ||
    low.includes("rejected") ||
    low.includes("audit")
  ) {
    return 2;
  }
  if (
    low.includes("pending") ||
    low.includes("comment") ||
    low.includes("review") ||
    low.includes("extended") ||
    low.includes("rulemaking") ||
    low.includes("inquiry") ||
    low.includes("active") ||
    low.includes("scheduled") ||
    low.includes("open")
  ) {
    return 1;
  }
  return 0;
}

function renderDocketStepper(statusText, todayIso = new Date().toISOString().slice(0, 10)) {
  const futureEff = hasFutureEffectiveDate(statusText, todayIso);
  const stages = futureEff
    ? ["Filed / Opened", "Review / Comment", "Order / Pending Effective", "Effective / Live"]
    : DOCKET_STAGES;
  const activeIdx = docketStageIndex(statusText, todayIso);
  const track = el("div", "docket-stepper");
  track.setAttribute("role", "group");
  track.setAttribute(
    "aria-label",
    `Proceeding stage: ${stages[activeIdx]} (step ${activeIdx + 1} of ${stages.length})`
  );
  stages.forEach((label, idx) => {
    const cls = idx < activeIdx ? "docket-step is-done" : idx === activeIdx ? "docket-step is-current" : "docket-step";
    const step = el("div", cls);
    step.appendChild(el("span", "docket-step-dot"));
    step.appendChild(el("span", "docket-step-label", label));
    track.appendChild(step);
  });
  return track;
}

const MONTH_MAP = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function parseMonthDayYearIso(datePhrase) {
  const m = String(datePhrase || "").match(
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/i
  );
  if (!m) return null;
  const mo = MONTH_MAP[m[1].toLowerCase().slice(0, 3)];
  const day = Number(m[2]);
  const yr = Number(m[3]);
  if (!mo || day < 1 || day > 31) return null;
  return `${String(yr).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Automatically updates future-tense dated clauses inside docket status strings once their date passes.
 */
export function deriveDynamicDocketStatus(rawStatus, todayIso = new Date().toISOString().slice(0, 10)) {
  if (!rawStatus) return "";
  let s = String(rawStatus);
  const dateRe = "((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d{1,2},?\\s+\\d{4})";

  s = s.replace(
    new RegExp(`(Answers\\s*&\\s*Comments|Comments?|Results)\\s+Due\\s+${dateRe}`, "gi"),
    (full, kind, dt) => {
      const iso = parseMonthDayYearIso(dt);
      if (!iso || iso >= todayIso) return full;
      if (/results/i.test(kind)) return `${kind} Date Passed (${dt})`;
      return `${kind} Closed ${dt}`;
    }
  );
  s = s.replace(
    new RegExp(`(Consultation\\s+open;\\s*)?\\b(closes|opens|takes\\s+effect)\\s+${dateRe}`, "gi"),
    (full, prefix, verb, dt) => {
      const iso = parseMonthDayYearIso(dt);
      if (!iso || iso >= todayIso) return full;
      const vLow = verb.toLowerCase();
      if (vLow === "closes") return `${prefix ? "Consultation " : ""}closed ${dt}`;
      if (vLow === "opens") return `${prefix || ""}opened ${dt}`;
      return `${prefix || ""}took effect ${dt}`;
    }
  );
  s = s.replace(
    new RegExp(`\\bEffective\\s+${dateRe}`, "gi"),
    (full, dt) => {
      const iso = parseMonthDayYearIso(dt);
      if (!iso) return full;
      if (iso > todayIso) return `Pending Effective ${dt}`;
      return `In Effect (since ${dt})`;
    }
  );
  return s;
}

const DOCKET_TO_MODEL_LINKS = {
  "va-scc-pur-2025-00058-dominion-gs5": {
    jur: "va_dominion",
    calcLabel: "Calculate Virginia collateral",
    shellLabel: "Model issuer liquidity",
    note: "Editable defaults: 100 MW non-IG load under Dominion GS-5 / Sec. XXVII (Effective Jan 1, 2027).",
  },
  "oh-puco-24-0508-aep-datacenter-tariff": {
    jur: "oh_aep",
    calcLabel: "Calculate Ohio collateral",
    shellLabel: "Model issuer liquidity",
    note: "Editable defaults: 100 MW non-IG load under AEP Ohio Schedule DCT (Sheet 223-4).",
  },
  "puct-58481-ercot-large-load-sb6": {
    jur: "tx_ercot",
    calcLabel: "Calculate ERCOT collateral",
    shellLabel: "Model issuer liquidity",
    note: "Editable defaults: 100 MW load under Texas SB 6 / 16 TAC §25.194 ($50k/MW floor or upgrades).",
  },
  "wi-pscw-6630-te-113-we-energies-vlc": {
    jur: "wi_we_energies",
    calcLabel: "Inspect Wisconsin tariff terms",
    shellLabel: "Model issuer liquidity",
    note: "Editable defaults: We Energies VLC tariff (site-specific security formula unquantified in model).",
  },
  "or-opuc-um2377-hb3546-power-act": {
    jur: "or_pge",
    calcLabel: "Calculate Oregon surcharge",
    shellLabel: "Model issuer liquidity",
    note: "Editable defaults: 100 MW load under OPUC UM 2377 / PGE Schedule 96.",
  },
  "uk-ofgem-demand-connections-curate": {
    jur: "uk_ofgem",
    calcLabel: "Calculate UK DCCF collateral",
    shellLabel: "Model issuer liquidity",
    note: "Editable defaults: 100 MW load under proposed Ofgem Curate Option 1A DCCF (2.5%–7.5%).",
  },
};

/**
 * View 2: Proceedings & Dockets
 */
export function renderDocketsView(dockets, events, schema, meta, agenciesById, focusDocketId = null, allDocketsById = null) {
  const frag = document.createDocumentFragment();
  frag.appendChild(el("h2", "sr-only", "Proceedings and Dockets"));

  if (focusDocketId && !dockets.some((d) => d.id === focusDocketId)) {
    const notice = el("div", "banner banner-amber");
    notice.id = "not-found-alert";
    notice.setAttribute("role", "alert");
    notice.setAttribute("tabindex", "-1");
    notice.textContent = `Proceeding not found (${focusDocketId}). Showing all tracked proceedings below.`;
    frag.appendChild(notice);
  }

  if (!dockets.length) {
    frag.appendChild(renderEmpty("No proceedings match the current filters."));
    return frag;
  }

  const icsSet = new Set((meta && meta.docketIcsIds) || []);
  const eventsByDocket = new Map();
  const pushDocketEvent = (did, ev) => {
    if (!did) return;
    if (!eventsByDocket.has(did)) eventsByDocket.set(did, []);
    const arr = eventsByDocket.get(did);
    if (!arr.some((x) => x.id === ev.id)) arr.push(ev);
  };
  for (const ev of events) {
    pushDocketEvent(ev.docketId, ev);
    if (Array.isArray(ev.secondaryDocketIds)) {
      for (const secId of ev.secondaryDocketIds) pushDocketEvent(secId, ev);
    }
  }

  const docketToolbar = el("div", "dockets-toolbar");
  const docketExpandAllBtn = el("button", "btn btn-subtle btn-sm", "Expand all details");
  docketExpandAllBtn.type = "button";
  docketExpandAllBtn.id = "dockets-expand-all-btn";
  docketExpandAllBtn.setAttribute("aria-pressed", "false");
  docketToolbar.appendChild(docketExpandAllBtn);
  frag.appendChild(docketToolbar);

  const docketToggleControllers = [];
  const list = el("div", "card-list");
  for (const d of dockets) {
    const isFocused = Boolean(focusDocketId && d.id === focusDocketId);
    const impactCls = d.significance === "high" ? " impact-high" : "";
    const card = el("article", `card docket-card${impactCls}${isFocused ? " highlight-target is-expanded" : ""}`);
    card.id = `docket-${d.id}`;
    if (isFocused) card.setAttribute("tabindex", "-1");

    const topLine = el("div", "card-top-line");
    const badges = el("div", "badge-row");
    const regB = regionBadge(d);
    if (regB) badges.appendChild(regB);
    badges.appendChild(agencyBadge(d.agency, agenciesById));
    badges.appendChild(sectorIndicator(d.sector, d));
    if (d.crossMarket) badges.appendChild(el("span", "badge badge-bridge", "Cross-Market Bridge"));
    // R1-6: Docket status badge uses statusBadgeClass with date-derived auto-expiration
    const displayStatus = deriveDynamicDocketStatus(d.status);
    badges.appendChild(el("span", `badge ${statusBadgeClass(null, displayStatus)}`, displayStatus));
    topLine.appendChild(badges);
    topLine.appendChild(el("span", "docket-number", `${d.docketNumber} · ${d.jurisdiction}`));
    card.appendChild(topLine);

    const docketSeen = new Set();
    card.appendChild(el("h3", "card-title", d.title));

    const compactLead = extractCompactLead(d.summary, 165);
    if (compactLead) {
      const leadP = el("p", "card-lead");
      appendWithGlossary(leadP, compactLead, docketSeen);
      card.appendChild(leadP);
    }

    // Progressive disclosure: stepper, full summary, cross-market note, analyst note & related dockets tucked under Details
    const detailsId = `docket-details-${d.id}`;
    const detailsWrap = el("div", isFocused ? "card-details" : "card-details hidden");
    detailsWrap.id = detailsId;
    detailsWrap.appendChild(renderDocketStepper(displayStatus));
    if (d.summary && d.summary.trim() !== compactLead) {
      const docketSummary = el("p", "card-summary");
      appendWithGlossary(docketSummary, d.summary, docketSeen);
      detailsWrap.appendChild(docketSummary);
    }

    if (d.crossMarketNote) {
      const callout = el("div", "callout-box bridge-callout");
      callout.appendChild(el("span", "callout-label", "Compute ↔ Power Link:"));
      appendWithGlossary(callout, d.crossMarketNote, docketSeen);
      detailsWrap.appendChild(callout);
    }

    const modelMap = DOCKET_TO_MODEL_LINKS[d.id];
    if (modelMap) {
      const modelBox = el("div", "docket-model-links");
      modelBox.id = `docket-model-links-${d.id}`;
      const btnRow = el("div", "docket-model-btn-row");
      const calcA = el("a", "btn btn-primary btn-sm", `${modelMap.calcLabel} →`);
      calcA.href = `#exposure?mode=calculator&jur=${encodeURIComponent(modelMap.jur)}&fromDocket=${encodeURIComponent(d.id)}`;
      calcA.dataset.docketModelAction = "calculator";
      const shellA = el("a", "btn btn-outline btn-sm", `${modelMap.shellLabel} →`);
      shellA.href = `#exposure?mode=shell_model&jur=${encodeURIComponent(modelMap.jur)}&fromDocket=${encodeURIComponent(d.id)}`;
      shellA.dataset.docketModelAction = "shell_model";
      btnRow.append(calcA, shellA);
      modelBox.append(btnRow, el("span", "calc-row-status", modelMap.note));
      detailsWrap.appendChild(modelBox);
    }

    if (Array.isArray(d.relatedDockets) && d.relatedDockets.length && allDocketsById) {
      const relRow = el("div", "related-dockets-row");
      relRow.appendChild(el("span", "related-dockets-label", "Related / successor proceedings:"));
      for (const relId of d.relatedDockets) {
        const relDoc = allDocketsById.get(relId);
        if (!relDoc) continue;
        const a = el("a", "related-docket-link", relDoc.docketNumber);
        a.href = `#dockets/${encodeURIComponent(relDoc.id)}`;
        a.title = relDoc.title;
        relRow.appendChild(a);
      }
      if (relRow.childElementCount > 1) detailsWrap.appendChild(relRow);
    }

    const noteEl = renderAnalystNote(d);
    if (noteEl) detailsWrap.appendChild(noteEl);
    card.appendChild(detailsWrap);

    const linkedEvents = (eventsByDocket.get(d.id) || []).sort((a, b) =>
      b.publishedDate.localeCompare(a.publishedDate)
    );
    if (linkedEvents.length) {
      const tlId = `docket-timeline-${d.id}`;
      const startOpen = Boolean(isFocused);
      const tlToggle = el(
        "button",
        "card-expand-btn docket-timeline-toggle",
        startOpen
          ? `Hide ${linkedEvents.length} filing${linkedEvents.length === 1 ? "" : "s"} ▴`
          : `Show ${linkedEvents.length} filing${linkedEvents.length === 1 ? "" : "s"} in docket ▾`
      );
      tlToggle.type = "button";
      tlToggle.setAttribute("aria-expanded", startOpen ? "true" : "false");
      tlToggle.setAttribute("aria-controls", tlId);

      const timeline = el("div", startOpen ? "timeline" : "timeline hidden");
      timeline.id = tlId;
      for (const ev of linkedEvents) {
        const item = el("div", "timeline-item");
        const hdr = el("div", "timeline-header");
        hdr.appendChild(el("span", "date-stamp", ev.publishedDate));
        hdr.appendChild(el("span", "timeline-title", ev.title));
        item.appendChild(hdr);
        item.appendChild(el("p", "timeline-summary", ev.summary));
        const linkRow = el("div", "card-links");
        linkRow.appendChild(buildSourceLinkGroup(ev.sourceUrl, ev.sourceName, ev.documentId, schema));
        item.appendChild(linkRow);
        timeline.appendChild(item);
      }
      tlToggle.addEventListener("click", () => {
        const isHidden = timeline.classList.toggle("hidden");
        tlToggle.setAttribute("aria-expanded", isHidden ? "false" : "true");
        tlToggle.textContent = isHidden
          ? `Show ${linkedEvents.length} filing${linkedEvents.length === 1 ? "" : "s"} in docket ▾`
          : `Hide ${linkedEvents.length} filing${linkedEvents.length === 1 ? "" : "s"} ▴`;
      });
      card.append(tlToggle, timeline);
    }

    const footer = el("div", "card-footer");
    const followLinks = el("div", "card-links");
    const expandBtn = el("button", "card-expand-btn", isFocused ? "Less ▴" : "Details ▾");
    expandBtn.type = "button";
    expandBtn.setAttribute("aria-expanded", isFocused ? "true" : "false");
    expandBtn.setAttribute("aria-controls", detailsId);
    const setExpanded = (open) => {
      detailsWrap.classList.toggle("hidden", !open);
      expandBtn.setAttribute("aria-expanded", open ? "true" : "false");
      expandBtn.textContent = open ? "Less ▴" : "Details ▾";
      card.classList.toggle("is-expanded", open);
    };
    expandBtn.addEventListener("click", () => {
      setExpanded(detailsWrap.classList.contains("hidden"));
    });
    docketToggleControllers.push(setExpanded);
    followLinks.appendChild(expandBtn);
    followLinks.appendChild(createWatchButton({ kind: "dockets", id: d.id, label: d.docketNumber || d.title }));

    followLinks.appendChild(el("span", "date-stamp", "Follow:"));
    const rssA = el("a", "", "RSS");
    rssA.href = `feeds/dockets/${encodeURIComponent(d.id)}.xml`;
    rssA.target = "_blank";
    rssA.rel = "noopener noreferrer";
    followLinks.appendChild(rssA);
    if (icsSet.has(d.id)) {
      const icsA = el("a", "", "Calendar (.ics)");
      icsA.href = `feeds/dockets/${encodeURIComponent(d.id)}.ics`;
      followLinks.appendChild(icsA);
    }
    footer.appendChild(followLinks);

    const links = el("div", "card-links");
    links.appendChild(el("span", "date-stamp", `Updated ${d.lastUpdated}`));
    links.appendChild(reviewBadge(d, d.primaryUrl, schema));
    links.appendChild(buildSourceLinkGroup(d.primaryUrl, d.sourceName, d.documentId, schema));
    appendCompanionLinks(links, d);
    links.appendChild(
      createShareButton({
        url: `#dockets/${encodeURIComponent(d.id)}`,
        title: `${d.agency ? `${d.agency} ` : ""}${d.docketNumber || d.title}`,
        text: `${d.agency ? `${d.agency} ` : ""}${d.docketNumber ? `${d.docketNumber} — ` : ""}${d.title}`,
        className: "share-trigger-inline",
        ariaLabel: `Share docket ${d.docketNumber || d.title}`,
      })
    );
    footer.appendChild(links);

    card.appendChild(footer);
    list.appendChild(card);
  }
  let allDocketsExpanded = false;
  docketExpandAllBtn.addEventListener("click", () => {
    allDocketsExpanded = !allDocketsExpanded;
    for (const setOpen of docketToggleControllers) setOpen(allDocketsExpanded);
    docketExpandAllBtn.textContent = allDocketsExpanded ? "Collapse all details" : "Expand all details";
    docketExpandAllBtn.setAttribute("aria-pressed", allDocketsExpanded ? "true" : "false");
  });
  frag.appendChild(list);
  return frag;
}

function daysUntil(dateStr) {
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const [y, m, d] = dateStr.split("-").map(Number);
  const targetUtc = Date.UTC(y, m - 1, d);
  return Math.round((targetUtc - todayUtc) / 86400000);
}

const TZ_LABELS = {
  "America/New_York": "ET",
  "America/Toronto": "ET",
  "America/Chicago": "CT",
  "America/Denver": "MT",
  "America/Edmonton": "MT",
  "America/Los_Angeles": "PT",
  "America/Vancouver": "PT",
  "Europe/London": "GMT",
  "Europe/Dublin": "GMT",
  "Europe/Brussels": "CET",
  "Europe/Berlin": "CET",
  "Europe/Amsterdam": "CET",
  "Europe/Paris": "CET",
  "Australia/Sydney": "AEST",
  "Australia/Melbourne": "AEST",
  "Asia/Singapore": "SGT",
  "Asia/Kuala_Lumpur": "MYT",
  "Asia/Tokyo": "JST",
  UTC: "UTC",
};

function isEuropeDstDate(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const [y, m, d] = isoDate.split("-").map(Number);
  const mar31 = new Date(Date.UTC(y, 2, 31));
  const dstStartDay = 31 - mar31.getUTCDay();
  const oct31 = new Date(Date.UTC(y, 9, 31));
  const dstEndDay = 31 - oct31.getUTCDay();
  const cur = Date.UTC(y, m - 1, d, 12);
  return cur >= Date.UTC(y, 2, dstStartDay, 1) && cur < Date.UTC(y, 9, dstEndDay, 1);
}

function formatCutoffTime(cutoffTime, cutoffTimezone, cutoffKind = "", isoDate = "") {
  if (!cutoffTime || !cutoffTimezone) return "";
  const m = String(cutoffTime).match(/^(\d{2}):(\d{2})$/);
  if (!m) return "";
  const hh = Number(m[1]);
  const mm = m[2];
  const period = hh >= 12 ? "p.m." : "a.m.";
  const hr12 = hh % 12 === 0 ? 12 : hh % 12;
  const euSummer = isEuropeDstDate(isoDate);
  let tzLabel = TZ_LABELS[cutoffTimezone] || cutoffTimezone;
  if (cutoffTimezone === "Europe/London") tzLabel = euSummer ? "BST" : "GMT";
  else if (cutoffTimezone === "Europe/Dublin") tzLabel = euSummer ? "IST" : "GMT";
  else if (["Europe/Brussels", "Europe/Berlin", "Europe/Amsterdam", "Europe/Paris"].includes(cutoffTimezone)) {
    tzLabel = euSummer ? "CEST" : "CET";
  }
  const base = `${hr12}:${mm} ${period} ${tzLabel}`;
  if (cutoffKind === "watch") return `Watch after ${base}`;
  if (cutoffKind === "meeting") return `${base} meeting`;
  if (cutoffKind === "filing_cutoff") return `${base} cutoff`;
  return base;
}

const US_STATE_PUC_AGENCIES = new Set([
  "VA SCC",
  "PUCO",
  "GA PSC",
  "PA PUC",
  "IURC",
  "LPSC",
  "CPUC",
  "ACC",
  "OPUC",
  "PSCW",
  "PUCN",
  "MPSC",
  "WUTC",
  "NCUC",
  "NDPSC",
  "ICC",
  "IUC",
  "NY PSC",
  "UPSC",
  "PSCSC",
]);

function classifyDeadlineLane(dl) {
  if (dl.sector === "compute") return "compute";
  const reg = String(dl.region || "US").toUpperCase();
  if (reg === "UK") return "uk";
  if (reg === "CA") return "ca";
  if (reg === "EU") return "eu";
  if (reg === "AU") return "au";
  if (reg === "APAC") return "apac";
  if (US_STATE_PUC_AGENCIES.has(dl.agency)) return "us_pucs";
  return "us_fed";
}

function classifyHorizonBucket(diffDays) {
  if (diffDays <= 30) return "d30";
  if (diffDays <= 90) return "d90";
  if (diffDays <= 180) return "d180";
  return "d180p";
}

/**
 * View 3: Deadlines Calendar (List | Swimlane Timeline)
 */
export function renderDeadlinesView(deadlines, docketsById, schema, agenciesById, opts = {}) {
  const frag = document.createDocumentFragment();
  frag.appendChild(el("h2", "sr-only", "Deadlines Calendar"));

  if (!deadlines.length) {
    frag.appendChild(renderEmpty("No deadlines match the current filters."));
    return frag;
  }

  const upcoming = deadlines
    .filter((d) => (d.status === "upcoming" || d.status === "extended") && daysUntil(d.date) >= 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const inactive = deadlines
    .filter((d) => d.status === "completed_early" || d.status === "passed" || d.status === "cancelled" || daysUntil(d.date) < 0)
    .sort((a, b) => b.date.localeCompare(a.date));

  let activeLayout = opts.layout === "timeline" ? "timeline" : "list";

  const topRow = el("div", "deadlines-header-row");
  const topLeft = el("div", "deadlines-header-left");
  topLeft.appendChild(el("span", "deadlines-header-meta", "View:"));
  const layoutGroup = el("div", "segmented-toggle");
  layoutGroup.setAttribute("role", "group");
  layoutGroup.setAttribute("aria-label", "Deadlines view layout");

  const listBtn = el("button", `segmented-btn${activeLayout === "list" ? " active" : ""}`, "List");
  listBtn.type = "button";
  listBtn.id = "deadlines-layout-list";
  listBtn.setAttribute("aria-pressed", activeLayout === "list" ? "true" : "false");

  const tlBtn = el("button", `segmented-btn${activeLayout === "timeline" ? " active" : ""}`, "Swimlane Timeline");
  tlBtn.type = "button";
  tlBtn.id = "deadlines-layout-timeline";
  tlBtn.setAttribute("aria-pressed", activeLayout === "timeline" ? "true" : "false");

  layoutGroup.append(listBtn, tlBtn);
  topRow.append(topLeft, layoutGroup);
  frag.appendChild(topRow);

  const bodyHost = el("div", "deadlines-body-host");
  frag.appendChild(bodyHost);

  const renderGroup = (headingText, items, isPastGroup) => {
    if (!items.length) return null;
    const section = el("section", "matrix-section");
    section.appendChild(el("h3", "section-heading", `${headingText} (${items.length})`));
    const list = el("div", "card-list");

    for (const dl of items) {
      const card = el("article", "card deadline-card");
      card.id = `deadline-${dl.id}`;
      const left = el("div");

      const badges = el("div", "badge-row");
      const regB = regionBadge(dl);
      if (regB) badges.appendChild(regB);
      badges.appendChild(agencyBadge(dl.agency, agenciesById));
      badges.appendChild(sectorIndicator(dl.sector, dl));
      badges.appendChild(el("span", "badge status-exploratory", dl.deadlineType));

      const diff = daysUntil(dl.date);
      const certainty = dl.dateCertainty || "hard";
      const isSoft = certainty === "target" || certainty === "estimated";
      const cutoffStr = formatCutoffTime(dl.cutoffTime, dl.cutoffTimezone, dl.cutoffKind, dl.date);
      const dateStamp = cutoffStr ? `${dl.date} · ${cutoffStr}` : dl.date;
      let pillClass = "countdown-hard-upcoming";
      let pillText = "";

      if (dl.status === "completed_early") {
        pillClass = "countdown-completed-early";
        pillText = dl.completedDate ? `${dl.date} · Satisfied early (${dl.completedDate})` : `${dl.date} · Satisfied early`;
      } else if (dl.status === "cancelled") {
        pillClass = "countdown-passed";
        pillText = `${dl.date} · Cancelled`;
      } else if (dl.status === "extended") {
        pillClass = "countdown-soft";
        pillText = `${dateStamp} · Extended`;
      } else if (isPastGroup || dl.status === "passed" || diff < 0) {
        pillClass = "countdown-passed";
        pillText = `${dateStamp} · Passed`;
      } else if (isSoft) {
        pillClass = "countdown-soft";
        pillText = `~${dateStamp} · ${certainty}`;
      } else {
        pillClass = diff <= 14 ? "countdown-hard-soon" : "countdown-hard-upcoming";
        pillText = diff === 0 ? `${dateStamp} · Today (hard)` : `${dateStamp} · in ${diff}d`;
      }
      badges.appendChild(el("span", `deadline-countdown ${pillClass}`, pillText));

      left.appendChild(badges);
      const titleEl = el("h4", "card-title", dl.title);
      titleEl.style.marginTop = "0.45rem";
      left.appendChild(titleEl);
      if (dl.notes) {
        const notesP = el("p", "card-summary");
        appendWithGlossary(notesP, dl.notes, new Set());
        left.appendChild(notesP);
      }

      const links = el("div", "card-links");
      if (dl.docketId && docketsById.has(dl.docketId)) {
        const dLink = el("a", "", `Docket: ${docketsById.get(dl.docketId).docketNumber}`);
        dLink.href = `#dockets/${encodeURIComponent(dl.docketId)}`;
        links.appendChild(dLink);
      }
      if (Array.isArray(dl.secondaryDocketIds)) {
        for (const secId of dl.secondaryDocketIds) {
          if (secId === dl.docketId || !docketsById.has(secId)) continue;
          const secLink = el("a", "", `Also: ${docketsById.get(secId).docketNumber}`);
          secLink.href = `#dockets/${encodeURIComponent(secId)}`;
          links.appendChild(secLink);
        }
      }
      links.appendChild(reviewBadge(dl, dl.sourceUrl, schema));
      links.appendChild(buildSourceLinkGroup(dl.sourceUrl, dl.sourceName, dl.documentId, schema));
      appendCompanionLinks(links, dl);
      left.appendChild(links);

      const right = el("div");
      if (!isPastGroup && dl.status !== "passed" && dl.status !== "cancelled" && dl.status !== "completed_early") {
        const icsBtn = el("button", "btn btn-outline btn-sm", "+ Add to Calendar (.ics)");
        icsBtn.type = "button";
        icsBtn.addEventListener("click", () => downloadDeadlineIcs(dl));
        right.appendChild(icsBtn);
      }

      card.append(left, right);
      list.appendChild(card);
    }

    section.appendChild(list);
    return section;
  };

  const renderSwimlaneSection = () => {
    const section = el("section", "matrix-section swimlane-board");
    section.id = "deadlines-swimlane-board";
    section.appendChild(el("h3", "section-heading", `Upcoming Deadlines Swimlane (${upcoming.length})`));
    section.appendChild(
      el(
        "p",
        "matrix-intro",
        "Upcoming regulatory milestones grouped by market/jurisdiction track and time horizon. Click any proceeding link to open the full docket or download an .ics calendar reminder."
      )
    );

    if (!upcoming.length) {
      section.appendChild(renderEmpty("No upcoming deadlines match the current filters."));
      return section;
    }

    const LANES = [
      { id: "compute", label: "Compute Derivatives & Venues" },
      { id: "us_fed", label: "US Federal & RTOs" },
      { id: "us_pucs", label: "US State PUCs" },
      { id: "uk", label: "United Kingdom" },
      { id: "ca", label: "Canada" },
      { id: "eu", label: "European Union" },
      { id: "au", label: "Australia" },
      { id: "apac", label: "Asia-Pacific (SG/MY/JP)" },
    ];
    const BUCKETS = [
      { id: "d30", label: "Next 30 Days" },
      { id: "d90", label: "31–90 Days" },
      { id: "d180", label: "91–180 Days" },
      { id: "d180p", label: "6+ Months" },
    ];

    const grouped = new Map();
    for (const lane of LANES) {
      const bMap = new Map(BUCKETS.map((b) => [b.id, []]));
      grouped.set(lane.id, bMap);
    }
    for (const dl of upcoming) {
      const laneId = classifyDeadlineLane(dl);
      const bucketId = classifyHorizonBucket(daysUntil(dl.date));
      const bMap = grouped.get(laneId);
      if (bMap && bMap.has(bucketId)) bMap.get(bucketId).push(dl);
    }

    const grid = el("div", "swimlane-grid");
    const headRow = el("div", "swimlane-row swimlane-head-row");
    headRow.appendChild(el("div", "swimlane-label swimlane-head-cell", "Track / Jurisdiction"));
    for (const b of BUCKETS) {
      headRow.appendChild(el("div", "swimlane-cell swimlane-head-cell", b.label));
    }
    grid.appendChild(headRow);

    for (const lane of LANES) {
      const bMap = grouped.get(lane.id);
      const laneTotal = Array.from(bMap.values()).reduce((acc, arr) => acc + arr.length, 0);
      if (!laneTotal) continue;

      const row = el("div", "swimlane-row");
      row.dataset.laneId = lane.id;
      const laneLabel = el("div", "swimlane-label");
      laneLabel.appendChild(el("div", "swimlane-lane-title", lane.label));
      laneLabel.appendChild(el("div", "swimlane-lane-count", `${laneTotal} upcoming`));
      row.appendChild(laneLabel);

      for (const b of BUCKETS) {
        const cell = el("div", "swimlane-cell");
        cell.dataset.bucketLabel = b.label;
        const items = bMap.get(b.id) || [];
        if (!items.length) {
          cell.appendChild(el("span", "swimlane-empty-dash", "—"));
        } else {
          for (const dl of items) {
            const diff = daysUntil(dl.date);
            const certainty = dl.dateCertainty || "hard";
            const isSoft = certainty === "target" || certainty === "estimated";
            const pill = el("article", `swimlane-pill${!isSoft && diff <= 14 ? " swimlane-pill-urgent" : ""}`);

            const pTop = el("div", "swimlane-pill-top");
            const dateStr = isSoft ? `~${dl.date}` : dl.date;
            pTop.appendChild(el("span", "swimlane-pill-date", `${dateStr} (${diff === 0 ? "today" : `in ${diff}d`})`));
            pTop.appendChild(agencyBadge(dl.agency, agenciesById));
            pill.appendChild(pTop);

            const pTitle = el("div", "swimlane-pill-title");
            if (dl.docketId && docketsById.has(dl.docketId)) {
              const a = el("a", "", dl.title);
              a.href = `#dockets/${encodeURIComponent(dl.docketId)}`;
              pTitle.appendChild(a);
            } else {
              pTitle.textContent = dl.title;
            }
            pill.appendChild(pTitle);

            const pFoot = el("div", "swimlane-pill-foot");
            pFoot.appendChild(el("span", "swimlane-pill-type", dl.deadlineType));
            const icsMini = el("button", "swimlane-ics-btn", "+ .ics");
            icsMini.type = "button";
            icsMini.title = `Add "${dl.title}" to calendar`;
            icsMini.addEventListener("click", () => downloadDeadlineIcs(dl));
            pFoot.appendChild(icsMini);
            pill.appendChild(pFoot);

            cell.appendChild(pill);
          }
        }
        row.appendChild(cell);
      }
      grid.appendChild(row);
    }

    section.appendChild(grid);
    return section;
  };

  const renderTimelineVisualStrip = () => {
    const monNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const horizonItems = upcoming
      .map((dl) => {
        const diff = daysUntil(dl.date);
        const dtParts = String(dl.date || "").split("-");
        const dateLabel =
          dtParts.length === 3 ? `${monNames[Number(dtParts[1]) - 1] || dtParts[1]} ${Number(dtParts[2])}` : dl.date;
        return {
          id: dl.id,
          daysAway: diff,
          dateLabel,
          agency: dl.agency || "Filing",
          fullTitle: dl.title,
          tone: diff <= 14 ? "soon" : dl.sector === "compute" ? "compute" : "power",
        };
      })
      .filter((x) => x.daysAway >= 0 && x.daysAway <= 180);

    if (!horizonItems.length) return null;
    const card = el("section", "visual-strip-card");
    card.id = "deadlines-visual-strip";

    const buckets = [
      { id: "d14", label: "Next 14 Days", items: horizonItems.filter((x) => x.daysAway <= 14) },
      { id: "d30", label: "15–30 Days", items: horizonItems.filter((x) => x.daysAway > 14 && x.daysAway <= 30) },
      { id: "d90", label: "31–90 Days", items: horizonItems.filter((x) => x.daysAway > 30 && x.daysAway <= 90) },
      { id: "d180", label: "91–180 Days", items: horizonItems.filter((x) => x.daysAway > 90 && x.daysAway <= 180) },
    ];
    const maxCount = Math.max(1, ...buckets.map((b) => b.items.length));

    const grid = el("div", "horizon-glance-grid");
    for (const b of buckets) {
      const col = el("div", "horizon-col");
      const colHead = el("div", "horizon-col-head");
      colHead.append(el("span", "horizon-col-label", b.label), el("span", "horizon-col-count", String(b.items.length)));
      col.appendChild(colHead);

      const barTrack = el("div", "horizon-bar-track");
      const barFill = el("div", `horizon-bar-fill${b.id === "d14" && b.items.length ? " is-soon" : ""}`);
      barFill.style.width = `${Math.round((b.items.length / maxCount) * 100)}%`;
      barTrack.appendChild(barFill);
      col.appendChild(barTrack);

      if (!b.items.length) {
        col.appendChild(el("div", "horizon-empty", "None scheduled"));
      } else {
        const pillWrap = el("div", "horizon-pill-list");
        for (const it of b.items) {
          const btn = el("button", `horizon-pill chart-timeline-node is-${it.tone}`);
          btn.type = "button";
          btn.title = `${it.dateLabel} · ${it.agency}: ${it.fullTitle}`;
          btn.append(
            el("span", "horizon-pill-dot"),
            el("span", "horizon-pill-date", it.dateLabel),
            el("span", "horizon-pill-agency", it.agency)
          );
          btn.addEventListener("click", () => {
            const target = document.getElementById(`deadline-${it.id}`);
            if (!target) return;
            target.scrollIntoView({ behavior: "smooth", block: "center" });
            target.classList.add("highlight-target");
            setTimeout(() => target.classList.remove("highlight-target"), 2200);
          });
          pillWrap.appendChild(btn);
        }
        col.appendChild(pillWrap);
      }
      grid.appendChild(col);
    }

    mountVisualStrip(card, {
      chartKey: "deadlines-timeline",
      title: `Next 180 Days at a Glance (${horizonItems.length} milestone${horizonItems.length === 1 ? "" : "s"})`,
      legendNodes: [
        el("span", "legend-pill legend-soon", "≤14d Hard"),
        el("span", "legend-pill legend-compute", "Compute"),
        el("span", "legend-pill legend-power", "Power"),
        el("span", "visual-strip-hint", "Click any item to jump to card"),
      ],
      chartEl: grid,
    });
    return card;
  };

  const paintBody = () => {
    bodyHost.replaceChildren();
    if (activeLayout === "timeline") {
      bodyHost.appendChild(renderSwimlaneSection());
    } else {
      const strip = renderTimelineVisualStrip();
      if (strip) bodyHost.appendChild(strip);
      const upSec = renderGroup("Upcoming Deadlines & Dated Catalysts", upcoming, false);
      if (upSec) bodyHost.appendChild(upSec);
    }
    const pastSec = renderGroup("Completed & Closed Milestones", inactive, true);
    if (pastSec) bodyHost.appendChild(pastSec);
  };

  const setLayout = (nextLayout) => {
    if (activeLayout === nextLayout) return;
    activeLayout = nextLayout;
    listBtn.classList.toggle("active", activeLayout === "list");
    listBtn.setAttribute("aria-pressed", activeLayout === "list" ? "true" : "false");
    tlBtn.classList.toggle("active", activeLayout === "timeline");
    tlBtn.setAttribute("aria-pressed", activeLayout === "timeline" ? "true" : "false");
    if (typeof opts.onLayoutChange === "function") opts.onLayoutChange(activeLayout);
    paintBody();
  };

  listBtn.addEventListener("click", () => setLayout("list"));
  tlBtn.addEventListener("click", () => setLayout("timeline"));

  paintBody();
  return frag;
}

/**
 * View 4: Standalone Compute Market Exposure Matrix (#exposure?lens=...)
 * Separates Regulatory Certainty from Analytical Confidence, shows Risk Owner
 * (initial obligor -> ultimate bearer), post-hedge risk taxonomy, and swaps
 * row-level analysis dynamically by audience lens.
 */
export function renderExposureView(matrixData, docketsById, opts = {}) {
  const frag = document.createDocumentFragment();
  const activeMode = ["matrix", "calculator", "credit", "stress", "bdc", "insurers", "comps", "shell_model", "gpu_spv", "insurer_rbc"].includes(opts.mode) ? opts.mode : "matrix";

  if (activeMode === "insurer_rbc") {
    frag.appendChild(
      renderInsurerRbcModelView(opts.insurerScheduleD || { insurers: [], positions: [], migrationWatch: [] }, {
        initialInputs: opts.insurerRbcParams || {},
        onParamsChange: opts.onInsurerRbcParamsChange,
      })
    );
    return frag;
  }

  if (activeMode === "shell_model") {
    const fromDk = opts.fromDocketId && docketsById ? docketsById.get(opts.fromDocketId) || { id: opts.fromDocketId } : null;
    frag.appendChild(
      renderPoweredShellModelView(opts.dcLoansComps || { issuers: [], bridges2026: [] }, opts.creditDeals || { deals: [] }, {
        initialInputs: opts.shellParams || {},
        onParamsChange: opts.onShellParamsChange,
        fromDocket: fromDk,
      })
    );
    return frag;
  }

  if (activeMode === "gpu_spv") {
    frag.appendChild(
      renderGpuSpvModelView(opts.creditDeals || { deals: [] }, opts.bdcPrivateCredit || { positions: [], summary: {} }, {
        initialInputs: opts.gpuSpvParams || {},
        onParamsChange: opts.onGpuSpvParamsChange,
      })
    );
    return frag;
  }

  if (activeMode === "calculator") {
    const fromDk = opts.fromDocketId && docketsById ? docketsById.get(opts.fromDocketId) || { id: opts.fromDocketId } : null;
    frag.appendChild(
      renderStressTesterView(docketsById, {
        initialInputs: opts.calcParams || {},
        onParamsChange: opts.onCalcParamsChange,
        onSubChange: opts.onCalcSubChange,
        fromDocket: fromDk,
      })
    );
    return frag;
  }

  if (activeMode === "credit") {
    frag.appendChild(
      renderCreditTapeView(opts.creditDeals || { deals: [] }, docketsById, {
        selectedRegions: opts.selectedRegions || [],
        events: opts.events || [],
        stressRadar: opts.stressRadar || null,
        initialParams: opts.creditParams || {},
        onParamsChange: opts.onCreditParamsChange,
        onOpenStressTab: typeof opts.onModeChange === "function" ? () => opts.onModeChange("stress") : null,
      })
    );
    return frag;
  }

  if (activeMode === "stress") {
    frag.appendChild(
      renderStressRadarView(opts.stressRadar || null, {
        onNavigateMode: opts.onModeChange,
        initialParams: opts.stressParams || {},
        onParamsChange: opts.onStressParamsChange,
      })
    );
    return frag;
  }

  if (activeMode === "bdc") {
    frag.appendChild(
      renderBdcPrivateCreditView(opts.bdcPrivateCredit || { positions: [], funds: [], trancheSummary: [] }, {
        selectedRegions: opts.selectedRegions || [],
        stressRadar: opts.stressRadar || null,
        initialParams: opts.bdcParams || {},
        onParamsChange: opts.onBdcParamsChange,
      })
    );
    return frag;
  }

  if (activeMode === "insurers") {
    frag.appendChild(
      renderInsurerScheduleDView(
        opts.insurerScheduleD || { positions: [], insurers: [], naicBreakdown: [], bucketBreakdown: [], migrationWatch: [] },
        {
          selectedRegions: opts.selectedRegions || [],
          initialParams: opts.insurerParams || {},
          onParamsChange: opts.onInsurerParamsChange,
        }
      )
    );
    return frag;
  }

  if (activeMode === "comps") {
    frag.appendChild(
      renderDcLoansCompsView(opts.dcLoansComps || { issuers: [], bridges2026: [] }, {
        selectedRegions: opts.selectedRegions || [],
        initialParams: opts.compsParams || {},
        onParamsChange: opts.onCompsParamsChange,
      })
    );
    return frag;
  }

  const exposureRows = Array.isArray(matrixData.exposureMatrix) ? matrixData.exposureMatrix : [];

  const eSec = el("section", "matrix-section");
  eSec.id = "exposure-matrix-section";
  eSec.appendChild(el("h2", "section-heading", "Compute Market Exposure Matrix"));
  eSec.appendChild(
    el(
      "p",
      "matrix-intro",
      "How tracked power, export-control, and derivatives regimes transmit into CapEx, time to power, fixed costs, and post-hedge risk. Hover any risk chip for definitions; click Full analysis on a row for complete mechanism & counterarguments."
    )
  );

  const LENSES = [
    { id: "all", label: "All Exposures", hint: "Full cross-market view", kicker: "Mechanism" },
    { id: "lender", label: "Lender / Project Finance", hint: "Debt-like power floors, collateral & liquidity events", kicker: "Lender lens" },
    { id: "neocloud", label: "Neocloud / Operator", hint: "Time to power, breakeven utilization & curtailment", kicker: "Neocloud lens" },
    { id: "derivatives", label: "Derivatives / Exchange", hint: "Price basis, volume/availability mismatch & margin liquidity", kicker: "Derivatives lens" },
  ];

  const RISK_TAXONOMY = [
    ["Price basis", "Cluster rental price diverges from index"],
    ["Volume", "Fewer GPU-hours sold than hedged"],
    ["Availability", "Power interruption blocks GPU delivery"],
    ["Timing", "Energization delayed past hedge start"],
    ["Counterparty", "Customer or guarantor credit default"],
    ["Liquidity", "Margin or collateral calls precede cash flow"],
  ];

  let activeLens = ["all", "lender", "neocloud", "derivatives"].includes(opts.activeLens)
    ? opts.activeLens
    : "all";
  let activeStatus = ["all", "in_force", "pending"].includes(opts.statusFilter) ? opts.statusFilter : "all";
  let activeRisk = typeof opts.riskFilter === "string" ? opts.riskFilter.toLowerCase() : "";
  let searchQuery = "";
  let sortState = { col: null, dir: "asc" };
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];
  const lensButtons = [];
  const riskButtons = [];
  const statusButtons = [];
  const sortThs = [];

  const taxStrip = el("div", "risk-taxonomy-strip risk-taxonomy-compact");
  taxStrip.setAttribute("aria-label", "Filter by post-hedge residual risk");
  const taxTitle = el("span", "risk-taxonomy-title", "Post-hedge risk:");
  taxStrip.appendChild(taxTitle);
  for (const [term, def] of RISK_TAXONOMY) {
    const key = term.toLowerCase();
    const isAct = activeRisk === key;
    const rBtn = el("button", `risk-filter-pill${isAct ? " active" : ""}`, term);
    rBtn.type = "button";
    rBtn.dataset.riskKey = key;
    rBtn.setAttribute("aria-pressed", isAct ? "true" : "false");
    rBtn.title = `${term} — ${def} (click to filter)`;
    rBtn.addEventListener("click", () => {
      activeRisk = activeRisk === key ? "" : key;
      for (const b of riskButtons) {
        const on = b.dataset.riskKey === activeRisk;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      }
      if (typeof opts.onFilterChange === "function") {
        opts.onFilterChange({ status: activeStatus, risk: activeRisk });
      }
      renderExposureRows();
    });
    riskButtons.push(rBtn);
    taxStrip.appendChild(rBtn);
  }
  eSec.appendChild(taxStrip);

  const lensBar = el("div", "exposure-lens-bar");
  lensBar.setAttribute("role", "group");
  lensBar.setAttribute("aria-label", "Filter exposure matrix by market participant lens");

  const lensRight = el("div", "exposure-lens-right");
  const lensMeta = el("span", "exposure-lens-meta");
  const copyLinkBtn = createShareButton({
    id: "copy-exposure-link-btn",
    label: "Share view",
    className: "btn btn-outline btn-sm share-trigger-btn",
    ariaLabel: "Share view: Exposure Matrix",
    getShareData: () => ({
      url: window.location.href,
      title: "Compute & Power RegWatch — Exposure Matrix",
      text: "Comparing large-load data-center tariff & credit exposure regimes on Compute & Power RegWatch",
    }),
  });
  const exportExpBtn = el("button", "btn btn-outline btn-sm", "Export CSV");
  exportExpBtn.type = "button";
  exportExpBtn.id = "export-exposure-csv-btn";
  lensRight.append(lensMeta, exportExpBtn, copyLinkBtn);

  // Workbench toolbar: quick search + Rule Status toggle
  const wbBar = el("div", "workbench-toolbar");
  const expSearchLabel = el("label", "sr-only", "Filter exposure regimes");
  expSearchLabel.htmlFor = "exposure-search-input";
  const expSearch = document.createElement("input");
  expSearch.id = "exposure-search-input";
  expSearch.type = "search";
  expSearch.className = "workbench-search";
  expSearch.placeholder = "Filter regimes, obligors, analysis…";
  expSearch.autocomplete = "off";
  expSearch.addEventListener("input", () => {
    searchQuery = expSearch.value;
    renderExposureRows();
  });

  const expStatusGroup = el("div", "segmented-toggle");
  expStatusGroup.setAttribute("role", "group");
  expStatusGroup.setAttribute("aria-label", "Filter exposure regimes by legal status");
  for (const [stId, stLabel] of [
    ["all", "All rules"],
    ["in_force", "In-Force / Adopted"],
    ["pending", "Pending / Proposed"],
  ]) {
    const sb = el("button", `segmented-btn${activeStatus === stId ? " active" : ""}`, stLabel);
    sb.type = "button";
    sb.dataset.expStatus = stId;
    sb.setAttribute("aria-pressed", activeStatus === stId ? "true" : "false");
    sb.addEventListener("click", () => {
      activeStatus = stId;
      for (const b of statusButtons) {
        const on = b.dataset.expStatus === activeStatus;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      }
      if (typeof opts.onFilterChange === "function") {
        opts.onFilterChange({ status: activeStatus, risk: activeRisk });
      }
      renderExposureRows();
    });
    statusButtons.push(sb);
    expStatusGroup.appendChild(sb);
  }
  wbBar.append(expSearchLabel, expSearch, expStatusGroup);

  const eWrap = el("div", "table-wrap");
  eWrap.setAttribute("tabindex", "0");
  const eTable = el("table", "matrix-table exposure-table");
  const eHead = el("thead");
  const eHr = el("tr");

  const onExposureSort = (colKey) => {
    if (sortState.col === colKey) {
      sortState.dir = sortState.dir === "asc" ? "desc" : "asc";
    } else {
      sortState = { col: colKey, dir: "asc" };
    }
    for (const th of sortThs) th._syncSortAria();
    renderExposureRows();
  };

  const thDev = createSortableTh("Development & Certainty", "development", () => sortState, onExposureSort);
  const thOwner = createSortableTh("Risk Owner", "initialObligor", () => sortState, onExposureSort);
  sortThs.push(thDev, thOwner);
  eHr.append(thDev, thOwner, el("th", "", "Directional Impact"), el("th", "", "Post-Hedge Risk"), el("th", "", "Analysis & Counterargument"));
  eHead.appendChild(eHr);
  eTable.appendChild(eHead);
  const eBody = el("tbody");
  eTable.appendChild(eBody);
  eWrap.appendChild(eTable);

  const exposurePillClass = (val) => {
    const low = (val || "").toLowerCase();
    if (!low || low === "—") return "exp-none";
    if (low === "higher" || low === "lower") return "exp-higher";
    if (low.includes("shorter")) return "exp-favorable";
    return "exp-neutral";
  };

  let lastMatchedExposure = [];

  const getFilteredExposure = () => {
    const matched = exposureRows.filter((r) => {
      const lensOk = activeLens === "all" || (Array.isArray(r.lenses) && r.lenses.includes(activeLens));
      const regOk = matchesRegion(r, selectedRegions);
      const inForce = isInForceStatus(r.regulatoryCertaintyCategory);
      const statusOk = activeStatus === "all" || (activeStatus === "in_force" ? inForce : !inForce);
      const riskStr = String(r.residualHedgeRisk || r.hedgeBasisRisk || "").toLowerCase();
      const riskOk = !activeRisk || riskStr.includes(activeRisk);
      const activeText =
        activeLens !== "all" && r.lensAnalysis && r.lensAnalysis[activeLens] ? r.lensAnalysis[activeLens] : r.rationale;
      const searchOk = matchesSearch(
        [
          r.development,
          r.regulatoryCertainty,
          r.initialObligor,
          r.ultimateRiskBearer,
          r.residualHedgeRisk,
          activeText,
          r.counterargument,
          r.region,
        ],
        searchQuery
      );
      return lensOk && regOk && statusOk && riskOk && searchOk;
    });

    if (sortState.col) {
      const mult = sortState.dir === "asc" ? 1 : -1;
      matched.sort((a, b) => {
        const av = String(a[sortState.col] || "").toLowerCase();
        const bv = String(b[sortState.col] || "").toLowerCase();
        return av.localeCompare(bv) * mult;
      });
    }
    return matched;
  };

  exportExpBtn.addEventListener("click", () => {
    const lensObj = LENSES.find((l) => l.id === activeLens) || LENSES[0];
    const headers = [
      "region",
      "id",
      "development",
      "regulatoryCertainty",
      "regulatoryCertaintyCategory",
      "analyticalConfidence",
      "initialObligor",
      "ultimateRiskBearer",
      "capitalReq",
      "timeToPower",
      "fixedCosts",
      "breakEvenUtilization",
      "availableHours",
      "residualHedgeRisk",
      "activeLens",
      "analysis",
      "counterargument",
      "docketId",
    ];
    const rows = lastMatchedExposure.map((r) => {
      const txt =
        activeLens !== "all" && r.lensAnalysis && r.lensAnalysis[activeLens]
          ? r.lensAnalysis[activeLens]
          : r.rationale || "";
      return [
        r.region || "US",
        r.id || "",
        r.development || "",
        r.regulatoryCertainty || "",
        r.regulatoryCertaintyCategory || "",
        r.analyticalConfidence || "",
        r.initialObligor || "",
        r.ultimateRiskBearer || "",
        r.capitalReq || "",
        r.timeToPower || "",
        r.fixedCosts || "",
        r.breakEvenUtilization || "",
        r.availableHours || "",
        r.residualHedgeRisk || "",
        lensObj.label,
        txt,
        r.counterargument || "",
        r.docketId || "",
      ];
    });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(headers, rows, `regwatch-exposure-matrix-${activeLens}-${stamp}.csv`);
  });

  const renderExposureRows = () => {
    eBody.replaceChildren();
    const matched = getFilteredExposure();
    lastMatchedExposure = matched;
    const lensObj = LENSES.find((l) => l.id === activeLens) || LENSES[0];
    const regNote = selectedRegions.length ? ` · ${selectedRegions.join(" + ")}` : "";
    const riskNote = activeRisk ? ` · Risk: ${activeRisk}` : "";
    lensMeta.textContent = `Showing ${matched.length} of ${exposureRows.length} ${matched.length === 1 ? "regime" : "regimes"}${regNote}${riskNote}${activeLens !== "all" ? ` · ${lensObj.hint}` : ""}`;

    if (!matched.length) {
      const emptyTr = el("tr");
      const emptyTd = el("td", "date-stamp", `No exposure regimes match the current filters (${selectedRegions.join(" + ") || "All jurisdictions"}).`);
      emptyTd.colSpan = 5;
      emptyTr.appendChild(emptyTd);
      eBody.appendChild(emptyTr);
      return;
    }

    for (const row of matched) {
      const tr = el("tr");

      // Col 1: Development + Separated Regulatory Certainty & Analytical Confidence
      const tdDev = el("td");
      tdDev.dataset.label = "Development & Certainty";
      const devTitle = el("div", "exp-dev-title");
      const regB = regionBadge(row);
      if (regB) {
        const regWrap = el("div", "exp-region-row");
        regWrap.appendChild(regB);
        devTitle.appendChild(regWrap);
      }
      if (Array.isArray(row.devLinks) && row.devLinks.length) {
        devTitle.appendChild(el("div", "", row.development));
        const subLinks = el("div", "exp-dev-links");
        for (const dlk of row.devLinks) {
          if (dlk.docketId && docketsById.has(dlk.docketId)) {
            const a = el("a", "", dlk.label);
            a.href = `#dockets/${encodeURIComponent(dlk.docketId)}`;
            subLinks.appendChild(a);
          } else if (dlk.url && dlk.url.startsWith("https://")) {
            subLinks.appendChild(safeExternalLink(dlk.url, `${dlk.label} ↗`));
          }
        }
        if (subLinks.childElementCount) devTitle.appendChild(subLinks);
      } else if (row.docketId && docketsById.has(row.docketId)) {
        const a = el("a", "", row.development);
        a.href = `#dockets/${encodeURIComponent(row.docketId)}`;
        devTitle.appendChild(a);
      } else {
        devTitle.textContent = row.development;
      }
      tdDev.appendChild(devTitle);

      const certStack = el("div", "exp-certainty-stack");
      if (row.regulatoryCertainty) {
        certStack.appendChild(
          el(
            "span",
            `badge ${statusBadgeClass(row.regulatoryCertaintyCategory, row.regulatoryCertainty)}`,
            row.regulatoryCertainty
          )
        );
      }
      const confVal = row.analyticalConfidence || row.confidence || "Medium";
      certStack.appendChild(el("span", "exp-conf-muted", `${confVal} confidence`));
      tdDev.appendChild(certStack);
      tr.appendChild(tdDev);

      // Col 2: Risk Owner (Initial Obligor -> Downstream Bearer)
      const tdOwner = el("td");
      tdOwner.dataset.label = "Risk Owner";
      const ownerBox = el("div", "exp-owner-box");
      if (row.initialObligor) {
        const initDiv = el("div", "exp-owner-line");
        initDiv.appendChild(el("span", "exp-owner-kicker", "Initial: "));
        initDiv.appendChild(document.createTextNode(row.initialObligor));
        ownerBox.appendChild(initDiv);
      }
      if (row.ultimateRiskBearer) {
        const ultDiv = el("div", "exp-owner-line exp-owner-ultimate");
        ultDiv.appendChild(el("span", "exp-owner-kicker", "Downstream: "));
        ultDiv.appendChild(document.createTextNode(row.ultimateRiskBearer));
        ownerBox.appendChild(ultDiv);
      }
      tdOwner.appendChild(ownerBox);
      tr.appendChild(tdOwner);

      // Col 3: Clean Typographic Directional Impact signals (no box borders)
      const tdImpact = el("td");
      tdImpact.dataset.label = "Directional Impact";
      const sigList = el("div", "exp-signal-list");
      const dims = [
        ["Capital", row.capitalReq],
        ["Power speed", row.timeToPower],
        ["Fixed costs", row.fixedCosts],
        ["Break-even", row.breakEvenUtilization],
        ["Hours", row.availableHours],
      ];
      let hasAnySig = false;
      for (const [label, val] of dims) {
        const cls = exposurePillClass(val);
        if (cls === "exp-none") continue;
        hasAnySig = true;
        const item = el("div", "exp-signal-item");
        item.appendChild(el("span", "exp-signal-dim", label));
        item.appendChild(el("span", `exp-sig-txt ${cls}-txt`, val));
        sigList.appendChild(item);
      }
      if (!hasAnySig) {
        sigList.appendChild(el("span", "exp-dash", "Revenue-hedge channel"));
      }
      tdImpact.appendChild(sigList);
      tr.appendChild(tdImpact);

      // Col 4: Post-Hedge Risk taxonomy
      const tdRisk = el("td");
      tdRisk.dataset.label = "Post-Hedge Risk";
      const rawRisk = row.residualHedgeRisk || row.hedgeBasisRisk || "—";
      if (!rawRisk || rawRisk === "—") {
        tdRisk.appendChild(el("span", "exp-dash", "—"));
      } else {
        const riskStack = el("div", "exp-risk-stack");
        for (const part of rawRisk.split("·").map((s) => s.trim()).filter(Boolean)) {
          riskStack.appendChild(el("span", "badge exp-risk-pill", part));
        }
        tdRisk.appendChild(riskStack);
      }
      tr.appendChild(tdRisk);

      // Col 5: Concise 1-line lens takeaway + expandable full mechanism & counterargument drawer
      const tdNotes = el("td");
      tdNotes.dataset.label = "Analysis & Counterargument";
      const audienceText =
        activeLens !== "all" && row.lensAnalysis && row.lensAnalysis[activeLens]
          ? row.lensAnalysis[activeLens]
          : row.rationale;
      const isLong = Boolean((audienceText && audienceText.length > 130) || row.counterargument);
      const previewText = audienceText && audienceText.length > 130 ? `${audienceText.slice(0, 127).trimEnd()}…` : audienceText;
      if (audienceText) {
        const rDiv = el("div", `exp-rationale${activeLens !== "all" ? " exp-rationale-lens" : ""}`);
        rDiv.appendChild(el("strong", "", `${lensObj.kicker}: `));
        const txtSpan = el("span", "exp-rat-text", isLong ? previewText : audienceText);
        rDiv.appendChild(txtSpan);
        tdNotes.appendChild(rDiv);

        if (isLong) {
          const fullDrawer = el("div", "exp-full-drawer hidden");
          const fullP = el("p", "exp-drawer-p", audienceText);
          fullDrawer.appendChild(fullP);
          if (row.counterargument) {
            const cDiv = el("div", "exp-counter");
            cDiv.appendChild(el("strong", "", "Counterargument: "));
            cDiv.appendChild(document.createTextNode(row.counterargument));
            fullDrawer.appendChild(cDiv);
          }
          const toggleA = el("button", "exp-more-btn", "Full analysis ▾");
          toggleA.type = "button";
          toggleA.setAttribute("aria-expanded", "false");
          toggleA.addEventListener("click", () => {
            const opening = fullDrawer.classList.contains("hidden");
            fullDrawer.classList.toggle("hidden", !opening);
            txtSpan.classList.toggle("hidden", opening);
            toggleA.setAttribute("aria-expanded", opening ? "true" : "false");
            toggleA.textContent = opening ? "Hide analysis ▴" : "Full analysis ▾";
          });
          tdNotes.append(fullDrawer, toggleA);
        }
      }
      tr.appendChild(tdNotes);

      eBody.appendChild(tr);
    }
  };

  for (const lens of LENSES) {
    const btn = el("button", `chip exposure-lens-btn${lens.id === activeLens ? " active" : ""}`, lens.label);
    btn.type = "button";
    btn.dataset.lensId = lens.id;
    btn.setAttribute("aria-pressed", lens.id === activeLens ? "true" : "false");
    btn.title = lens.hint;
    btn.addEventListener("click", () => {
      activeLens = lens.id;
      for (const b of lensButtons) {
        const isAct = b.dataset.lensId === activeLens;
        b.classList.toggle("active", isAct);
        b.setAttribute("aria-pressed", isAct ? "true" : "false");
      }
      if (typeof opts.onLensChange === "function") opts.onLensChange(activeLens);
      renderExposureRows();
    });
    lensButtons.push(btn);
    lensBar.appendChild(btn);
  }

  const lensRow = el("div", "exposure-lens-row");
  lensRow.append(lensBar, lensRight);
  eSec.append(lensRow, wbBar, eWrap);

  const crossLink = el("p", "matrix-crosslink");
  crossLink.appendChild(document.createTextNode("Need contract specifications or regional tariff & connection-fee formulas? "));
  const linkTariffs = el("a", "", "Open Power Tariffs →");
  linkTariffs.href = "#matrix";
  crossLink.appendChild(linkTariffs);
  crossLink.appendChild(document.createTextNode(" · "));
  const linkVenues = el("a", "", "Compute Venues →");
  linkVenues.href = "#matrix?sub=venues";
  crossLink.appendChild(linkVenues);
  eSec.appendChild(crossLink);

  renderExposureRows();
  frag.appendChild(eSec);
  return frag;
}

/**
 * View 5: Venues & Tariffs Board (#matrix)
 * Compact 5-column Compute Derivatives Venue table with expandable spec drawers
 * (0px horizontal overflow) + Power & Large-Load Tariff Board.
 */
export function renderMatrixView(matrixData, docketsById, schema, opts = {}) {
  const frag = document.createDocumentFragment();
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];
  const activeMode = ["tariffs", "venues", "signals"].includes(opts.mode) ? opts.mode : "tariffs";

  if (activeMode === "signals") {
    frag.appendChild(renderMarketSignalsView(opts.marketSignals || {}, docketsById, { selectedRegions }));
    return frag;
  }

  const provenanceStamp = matrixData.lastManualReview
    ? `Reviewed ${matrixData.lastManualReview}`
    : `Auto-compiled ${matrixData.autoCompiledAt || "recently"}`;

  if (activeMode === "venues") {
    // Board 1: Compact 5-column Compute Derivatives Venue & Framework Board with Expandable Rows
  const cSec = el("section", "matrix-section");
  cSec.id = "venue-board-section";
  cSec.appendChild(el("h2", "section-heading", "Compute Derivatives Venue & Regulatory Status Board"));
  cSec.appendChild(
    el(
      "p",
      "matrix-intro",
      "Compact comparison of regulated compute derivative venues and international venue-oversight frameworks (US CFTC, UK FCA, EU ESMA, Australia ASIC), distinguishing $1.00 binary event contracts, linear monthly futures, and regulatory frameworks. Click Details on any row for settlement specs, regulatory pathway, and primary filings."
    )
  );

  // Outbound benchmark provider reference strip (direct links to official index publishers; no redistributed series)
  const benchBar = el("div", "benchmark-links-bar");
  benchBar.id = "compute-benchmark-links";
  benchBar.appendChild(el("span", "benchmark-links-label", "Official GPU index publishers:"));
  const benchLinks = el("div", "benchmark-links-items");
  benchLinks.append(
    safeExternalLink("https://www.silicondata.com/products/silicon-index/h100", "Silicon Data H100 (SDH100RT) ↗", "source-link"),
    safeExternalLink("https://www.silicondata.com/products/silicon-index/b200", "Silicon Data B200 (SDB200RT) ↗", "source-link"),
    safeExternalLink("https://www.ornn.ai/", "Ornn Compute Index (OCPI) ↗", "source-link")
  );
  const simCta = el("a", "btn btn-outline btn-sm", "GPU Hedge Sim →");
  simCta.href = "#exposure?mode=calculator&sub=hedge&market=compute";
  benchBar.append(benchLinks, simCta);
  cSec.appendChild(benchBar);

  let activeVenueKind = "all";
  const allVenueRows = (matrixData.computeDerivativesMatrix || []).filter(
    (row) => isPrimaryDomain(row.sourceUrl, schema) && matchesRegion(row, selectedRegions)
  );
  let lastVenueRows = [];

  const vToolbar = el("div", "workbench-toolbar");
  const vKindGroup = el("div", "segmented-toggle");
  vKindGroup.setAttribute("role", "group");
  vKindGroup.setAttribute("aria-label", "Filter venues by contracts or regulatory frameworks");
  const vKindBtns = [];
  for (const [kId, kLabel] of [
    ["all", "All entries"],
    ["contract", "Contracts"],
    ["framework", "Venue frameworks"],
  ]) {
    const kb = el("button", `segmented-btn${activeVenueKind === kId ? " active" : ""}`, kLabel);
    kb.type = "button";
    kb.dataset.venueKind = kId;
    kb.setAttribute("aria-pressed", activeVenueKind === kId ? "true" : "false");
    kb.addEventListener("click", () => {
      activeVenueKind = kId;
      for (const b of vKindBtns) {
        const on = b.dataset.venueKind === activeVenueKind;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      }
      renderVenueRows();
    });
    vKindBtns.push(kb);
    vKindGroup.appendChild(kb);
  }
  const vRight = el("div", "workbench-toolbar-right");
  const vCountMeta = el("span", "exposure-lens-meta");
  const vExportBtn = el("button", "btn btn-outline btn-sm", "Export CSV");
  vExportBtn.type = "button";
  vExportBtn.id = "export-venues-csv-btn";
  vExportBtn.addEventListener("click", () => {
    const headers = [
      "region",
      "venue",
      "entryKind",
      "instrumentType",
      "product",
      "benchmark",
      "contractUnit",
      "settlement",
      "pathway",
      "regulator",
      "status",
      "statusCategory",
      "nextCheckpoint",
      "lastChange",
      "notes",
      "sourceName",
      "sourceUrl",
    ];
    const rows = lastVenueRows.map((r) => [
      r.region || "US",
      r.venue || "",
      r.entryKind || "contract",
      r.instrumentType || "",
      r.product || "",
      r.benchmark || "",
      r.contractUnit || "",
      r.settlement || "",
      r.pathway || "",
      r.regulator || "",
      r.status || "",
      r.statusCategory || "",
      r.nextCheckpoint || "",
      r.lastChange || "",
      r.notes || "",
      r.sourceName || "",
      r.sourceUrl || "",
    ]);
    triggerCsvDownload(headers, rows, `regwatch-compute-venues-${new Date().toISOString().slice(0, 10)}.csv`);
  });
  vRight.append(vCountMeta, vExportBtn);
  vToolbar.append(vKindGroup, vRight);
  cSec.appendChild(vToolbar);

  const cWrap = el("div", "table-wrap");
  cWrap.setAttribute("tabindex", "0");
  const cTable = el("table", "matrix-table venue-table");
  const cHead = el("thead");
  const cHr = el("tr");
  for (const h of [
    "Venue",
    "Instrument",
    "Benchmark",
    "Contract Unit",
    "Status",
    "Specs",
  ]) {
    cHr.appendChild(el("th", "", h));
  }
  cHead.appendChild(cHr);
  cTable.appendChild(cHead);

  const cBody = el("tbody");

  const renderVenueRows = () => {
    cBody.replaceChildren();
    const venueRows = allVenueRows.filter((row) => {
      const kind = row.entryKind === "framework" ? "framework" : "contract";
      return activeVenueKind === "all" || activeVenueKind === kind;
    });
    lastVenueRows = venueRows;
    vCountMeta.textContent = `Showing ${venueRows.length} of ${allVenueRows.length}`;

    if (!venueRows.length) {
      const emptyTr = el("tr");
      const emptyTd = el("td", "date-stamp");
      emptyTd.colSpan = 6;
      emptyTd.appendChild(
        document.createTextNode(
          `No matching compute-derivatives entries in ${selectedRegions.join(" + ") || "selected jurisdictions"}. Switch Jurisdictions to All above or toggle All entries to view global venues.`
        )
      );
      emptyTr.appendChild(emptyTd);
      cBody.appendChild(emptyTr);
      return;
    }

    let venueIdx = 0;
    for (const row of venueRows) {
      const detailId = `venue-detail-${venueIdx}`;
      venueIdx += 1;

      const tr = el("tr", "venue-summary-row");

      const tdVenue = el("td");
      tdVenue.dataset.label = "Venue";
      const vNameWrap = el("div", "venue-name");
      const regB = regionBadge(row);
      if (regB) {
        vNameWrap.appendChild(regB);
        vNameWrap.appendChild(document.createTextNode(" "));
      }
      vNameWrap.appendChild(document.createTextNode(row.venue));
      tdVenue.appendChild(vNameWrap);
      if (row.nextCheckpoint && row.nextCheckpoint !== "TBD") {
        tdVenue.appendChild(el("div", "venue-checkpoint", row.nextCheckpoint));
      }
      tr.appendChild(tdVenue);

      const tdInst = el("td");
      tdInst.dataset.label = "Instrument";
      const isBinary = (row.instrumentType || "").toLowerCase().includes("binary");
      const isFramework = row.entryKind === "framework" || (row.instrumentType || "").toLowerCase().includes("framework");
      const instBadgeCls = isFramework ? "status-exploratory" : isBinary ? "status-pending" : "status-compliance";
      tdInst.appendChild(el("span", `badge ${instBadgeCls}`, row.instrumentType || "Linear futures"));
      tr.appendChild(tdInst);

      const tdBench = el("td", "venue-bench-cell", row.benchmark || "—");
      tdBench.dataset.label = "Benchmark";
      tr.appendChild(tdBench);

      const tdUnit = el("td", "venue-unit-cell", row.contractUnit || "—");
      tdUnit.dataset.label = "Contract Unit";
      tr.appendChild(tdUnit);

      const tdStatus = el("td");
      tdStatus.dataset.label = "Status";
      tdStatus.appendChild(el("span", `badge ${statusBadgeClass(row.statusCategory, row.status)}`, row.status));
      tr.appendChild(tdStatus);

      const tdAction = el("td", "venue-action-cell");
      tdAction.dataset.label = "Specs";
      const expandBtn = el("button", "card-expand-btn venue-expand-btn", "Details ▾");
      expandBtn.type = "button";
      expandBtn.setAttribute("aria-expanded", "false");
      expandBtn.setAttribute("aria-controls", detailId);
      tdAction.appendChild(expandBtn);
      tr.appendChild(tdAction);

      // Expandable detail drawer row
      const detailTr = el("tr", "venue-detail-row hidden");
      detailTr.id = detailId;
      const detailTd = el("td", "venue-detail-cell");
      detailTd.colSpan = 6;

      const grid = el("div", "venue-detail-grid");
      const addDetail = (label, text) => {
        if (!text) return;
        const box = el("div", "venue-detail-item");
        box.appendChild(el("div", "venue-detail-label", label));
        box.appendChild(el("div", "venue-detail-val", text));
        grid.appendChild(box);
      };
      addDetail("Product & Settlement", `${row.product || "—"} (${row.settlement || "—"})`);
      addDetail("Regulatory Pathway", row.pathway || "—");
      addDetail("Next Checkpoint", row.nextCheckpoint || "TBD");
      addDetail("Notes & Qualifications", row.notes || "—");

      const srcRow = el("div", "venue-detail-links");
      if (row.docketId && docketsById.has(row.docketId)) {
        const a = el("a", "", "Open full docket →");
        a.href = `#dockets/${encodeURIComponent(row.docketId)}`;
        srcRow.appendChild(a);
      }
      srcRow.appendChild(reviewBadge(row, row.sourceUrl, schema));
      srcRow.appendChild(buildSourceLinkGroup(row.sourceUrl, row.sourceName, row.documentId, schema));

      detailTd.append(grid, srcRow);
      detailTr.appendChild(detailTd);

      expandBtn.addEventListener("click", () => {
        const willOpen = detailTr.classList.contains("hidden");
        detailTr.classList.toggle("hidden", !willOpen);
        expandBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
        expandBtn.textContent = willOpen ? "Hide ▴" : "Details ▾";
      });

      cBody.append(tr, detailTr);
    }
  };

  renderVenueRows();
  cTable.appendChild(cBody);
  cWrap.appendChild(cTable);
  cSec.appendChild(cWrap);
  frag.appendChild(cSec);
  return frag;
  }

  // Board 2: Compact Power Tariffs Board with Expandable Detail Drawers
  const pSec = el("section", "matrix-section");
  pSec.id = "power-tariff-section";
  pSec.appendChild(el("h2", "section-heading", "Compute-Relevant Power & Large-Load Tariff Board"));
  const basePowerRows = (matrixData.powerTariffsMatrix || []).filter(
    (r) => r.trackForCompute !== false && matchesRegion(r, selectedRegions)
  );
  pSec.appendChild(
    el(
      "p",
      "matrix-intro",
      `Large-load tariff proceedings tracked for compute credit & siting impact (${provenanceStamp}). Click Details on any row for full clauses and primary PDFs.`
    )
  );
  let pStatusFilter = ["all", "in_force", "pending"].includes(opts.statusFilter) ? opts.statusFilter : "all";
  let pSearchQuery = "";
  let pSortState = { col: null, dir: "asc" };
  let lastPowerRows = [];
  const pStatusBtns = [];
  const pSortThs = [];

  const pChartHost = el("div", "visual-strip-card");
  pChartHost.id = "tariff-visual-chart";
  pSec.appendChild(pChartHost);

  const pToolbar = el("div", "workbench-toolbar");
  const pSearchLabel = el("label", "sr-only", "Filter power and large-load tariffs");
  pSearchLabel.htmlFor = "tariff-search-input";
  const pSearch = document.createElement("input");
  pSearch.id = "tariff-search-input";
  pSearch.type = "search";
  pSearch.className = "workbench-search";
  pSearch.placeholder = "Search jurisdiction, regulator, docket, threshold…";
  pSearch.autocomplete = "off";
  pSearch.addEventListener("input", () => {
    pSearchQuery = pSearch.value;
    renderPowerRows();
  });

  const pStatusGroup = el("div", "segmented-toggle");
  pStatusGroup.setAttribute("role", "group");
  pStatusGroup.setAttribute("aria-label", "Filter tariffs by adoption status");
  for (const [stId, stLabel] of [
    ["all", "All rules"],
    ["in_force", "In-Force / Adopted"],
    ["pending", "Pending / Proposed"],
  ]) {
    const sb = el("button", `segmented-btn${pStatusFilter === stId ? " active" : ""}`, stLabel);
    sb.type = "button";
    sb.dataset.tariffStatus = stId;
    sb.setAttribute("aria-pressed", pStatusFilter === stId ? "true" : "false");
    sb.addEventListener("click", () => {
      pStatusFilter = stId;
      for (const b of pStatusBtns) {
        const on = b.dataset.tariffStatus === pStatusFilter;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      }
      if (typeof opts.onStatusChange === "function") opts.onStatusChange(pStatusFilter);
      renderPowerRows();
    });
    pStatusBtns.push(sb);
    pStatusGroup.appendChild(sb);
  }

  const pRight = el("div", "workbench-toolbar-right");
  const pCountMeta = el("span", "exposure-lens-meta");
  pCountMeta.id = "tariff-count-meta";
  const pExportBtn = el("button", "btn btn-outline btn-sm", "Export CSV");
  pExportBtn.type = "button";
  pExportBtn.id = "export-tariffs-csv-btn";
  pExportBtn.addEventListener("click", () => {
    const headers = [
      "region",
      "jurisdiction",
      "regulator",
      "docket",
      "status",
      "statusCategory",
      "lastChange",
      "thresholdMw",
      "minimumDemand",
      "curtailmentColocation",
      "sourceName",
      "sourceUrl",
    ];
    const rows = lastPowerRows.map((r) => [
      r.region || "US",
      r.jurisdiction || "",
      r.regulator || "",
      r.docket || "",
      r.status || "",
      r.statusCategory || "",
      r.lastChange || "",
      r.thresholdMw || "",
      r.minimumDemand || "",
      r.curtailmentColocation || "",
      r.sourceName || "",
      r.sourceUrl || "",
    ]);
    triggerCsvDownload(headers, rows, `regwatch-power-tariffs-${new Date().toISOString().slice(0, 10)}.csv`);
  });
  pRight.append(pCountMeta, pExportBtn);
  pToolbar.append(pSearchLabel, pSearch, pStatusGroup, pRight);
  pSec.appendChild(pToolbar);

  const pWrap = el("div", "table-wrap");
  pWrap.setAttribute("tabindex", "0");
  const pTable = el("table", "matrix-table tariff-table");
  const pHead = el("thead");
  const pHr = el("tr");

  const onPowerSort = (colKey) => {
    if (pSortState.col === colKey) {
      pSortState.dir = pSortState.dir === "asc" ? "desc" : "asc";
    } else {
      pSortState = { col: colKey, dir: colKey === "lastChange" ? "desc" : "asc" };
    }
    for (const th of pSortThs) th._syncSortAria();
    renderPowerRows();
  };

  const thJur = createSortableTh("Jurisdiction", "jurisdiction", () => pSortState, onPowerSort);
  const thSt = createSortableTh("Status", "status", () => pSortState, onPowerSort);
  const thChg = createSortableTh("Last Change", "lastChange", () => pSortState, onPowerSort);
  const thMw = createSortableTh("Threshold", "thresholdMw", () => pSortState, onPowerSort);
  pSortThs.push(thJur, thSt, thChg, thMw);
  pHr.append(
    thJur,
    thSt,
    thMw,
    el("th", "", "Key Collateral / Floor Rule"),
    thChg,
    el("th", "", "Actions")
  );
  pHead.appendChild(pHr);
  pTable.appendChild(pHead);

  const pBody = el("tbody");

  const STRESS_TEST_MAP = {
    "va-scc-pur-2025-00058-dominion-gs5": "va_dominion",
    "puct-58481-ercot-large-load-sb6": "tx_ercot",
    "oh-puco-24-0508-aep-datacenter-tariff": "oh_aep",
    "or-opuc-um2377-hb3546-power-act": "or_pge",
    "wi-pscw-6630-te-113-we-energies-vlc": "wi_we_energies",
    "uk-ofgem-demand-connections-curate": "uk_ofgem",
  };

  const renderTariffVisual = () => {
    const statusFiltered = basePowerRows.filter((row) => {
      const inForce = isInForceStatus(row.statusCategory);
      return pStatusFilter === "all" || (pStatusFilter === "in_force" ? inForce : !inForce);
    });
    const chartRows = statusFiltered
      .map((row) => {
        const mw = parseThresholdMw(row.thresholdMw);
        if (!Number.isFinite(mw) || mw <= 0 || mw >= 999999) return null;
        const shortName = String(row.jurisdiction || "").replace(/\s*\([^)]*\)\s*/g, "").trim();
        const minDem = String(row.minimumDemand || "");
        const termMatch = minDem.match(/(\d{1,2})-(?:yr|year)/i);
        const floorMatch = minDem.match(/(\d{2,3})%\s*(?:T&D|minimum|min\b|floor|Full-Benefits|during\s+ramp)/i);
        const extra = [termMatch ? `${termMatch[1]}-yr` : "", floorMatch ? `${floorMatch[1]}% floor` : ""].filter(Boolean).join(" · ");
        return {
          key: shortName,
          label: shortName.length > 26 ? `${shortName.slice(0, 25)}…` : shortName,
          value: mw,
          valueLabel: `${mw >= 1 ? Math.round(mw) : mw} MW${extra ? ` · ${extra}` : ""}`,
          tone: isInForceStatus(row.statusCategory) ? "accent" : "muted",
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.value - a.value)
      .slice(0, 12);

    if (chartRows.length < 2) {
      pChartHost.replaceChildren();
      pChartHost.classList.add("hidden");
      return;
    }
    pChartHost.classList.remove("hidden");

    const activeKey = pSearchQuery.trim()
      ? (chartRows.find((r) => r.key.toLowerCase() === pSearchQuery.trim().toLowerCase()) || {}).key || null
      : null;

    const svg = renderHorizontalBarChart(chartRows, {
      width: 780,
      leftPad: 190,
      rightPad: 175,
      rowHeight: 24,
      title: "Large-load tariff trigger thresholds in megawatts",
      activeKey,
      onSelect: (item) => {
        pSearchQuery = pSearchQuery.trim().toLowerCase() === item.key.toLowerCase() ? "" : item.key;
        pSearch.value = pSearchQuery;
        renderPowerRows();
      },
    });
    mountVisualStrip(pChartHost, {
      chartKey: "power-tariffs",
      title: "Large-Load Trigger Thresholds (MW) Across Tracked Tariffs",
      legendNodes: [
        el("span", "legend-pill legend-compute", "In Force"),
        el("span", "legend-pill legend-muted", "Pending / Proposed"),
        el("span", "visual-strip-hint", "Click any bar to filter table"),
      ],
      chartEl: svg,
    });
  };

  const renderPowerRows = () => {
    renderTariffVisual();
    pBody.replaceChildren();
    const filtered = basePowerRows.filter((row) => {
      const inForce = isInForceStatus(row.statusCategory);
      const statusOk = pStatusFilter === "all" || (pStatusFilter === "in_force" ? inForce : !inForce);
      const searchOk = matchesSearch(
        [
          row.jurisdiction,
          row.regulator,
          row.docket,
          row.status,
          row.thresholdMw,
          row.minimumDemand,
          row.curtailmentColocation,
          row.region,
        ],
        pSearchQuery
      );
      return statusOk && searchOk;
    });

    if (pSortState.col) {
      const mult = pSortState.dir === "asc" ? 1 : -1;
      filtered.sort((a, b) => {
        if (pSortState.col === "thresholdMw") {
          const na = parseThresholdMw(a.thresholdMw);
          const nb = parseThresholdMw(b.thresholdMw);
          if (na !== nb) return (na - nb) * mult;
          return String(a.jurisdiction || "").localeCompare(String(b.jurisdiction || ""));
        }
        const av = String(a[pSortState.col] || "").toLowerCase();
        const bv = String(b[pSortState.col] || "").toLowerCase();
        return av.localeCompare(bv) * mult;
      });
    }

    lastPowerRows = filtered;
    pCountMeta.textContent = `Showing ${filtered.length} of ${basePowerRows.length} ${filtered.length === 1 ? "tariff" : "tariffs"}`;

    if (!filtered.length) {
      const emptyTr = el("tr");
      const emptyTd = el("td", "date-stamp", "No tariff proceedings match the current search and status filters.");
      emptyTd.colSpan = 6;
      emptyTr.appendChild(emptyTd);
      pBody.appendChild(emptyTr);
      return;
    }

    let tIdx = 0;
    for (const row of filtered) {
      const detailId = `tariff-detail-${tIdx}`;
      tIdx += 1;
      const tr = el("tr", "tariff-summary-row");

      const tdJur = el("td");
      tdJur.dataset.label = "Jurisdiction";
      const jurTop = el("div", "venue-name");
      const regPrefix = row.region && row.region !== "US" ? `${row.region} · ` : "";
      jurTop.textContent = `${regPrefix}${row.jurisdiction} (${row.regulator})`;
      tdJur.appendChild(jurTop);
      const dockLine = el("div", "calc-row-status");
      if (row.docketId && docketsById.has(row.docketId)) {
        const a = el("a", "", row.docket);
        a.href = `#dockets/${encodeURIComponent(row.docketId)}`;
        dockLine.appendChild(a);
      } else {
        dockLine.textContent = row.docket || "";
      }
      tdJur.appendChild(dockLine);
      tr.appendChild(tdJur);

      const tdSt = el("td");
      tdSt.dataset.label = "Status";
      tdSt.appendChild(el("span", `badge ${statusBadgeClass(row.statusCategory, row.status)}`, row.status));
      tr.appendChild(tdSt);

      const tdMw = el("td", "tariff-threshold-cell", row.thresholdMw || "—");
      tdMw.dataset.label = "Threshold";
      tr.appendChild(tdMw);

      const tdRule = el("td");
      tdRule.dataset.label = "Key Collateral / Floor Rule";
      const rawRule = row.minimumDemand || row.curtailmentColocation || "—";
      tdRule.textContent = rawRule.length > 98 ? `${rawRule.slice(0, 95).trimEnd()}…` : rawRule;
      tr.appendChild(tdRule);

      const tdChg = el("td", "date-stamp", row.lastChange || "—");
      tdChg.dataset.label = "Updated";
      tr.appendChild(tdChg);

      const tdAct = el("td", "venue-action-cell");
      tdAct.dataset.label = "Actions";
      const actStack = el("div", "credit-act-stack");
      const stJur = STRESS_TEST_MAP[row.docketId];
      if (stJur) {
        const stLink = el("a", "tariff-stress-link", "Calculator →");
        stLink.href = `#exposure?mode=calculator&jur=${encodeURIComponent(stJur)}`;
        actStack.appendChild(stLink);
      }
      const expBtn = el("button", "card-expand-btn tariff-expand-btn", "Details ▾");
      expBtn.type = "button";
      expBtn.setAttribute("aria-expanded", "false");
      expBtn.setAttribute("aria-controls", detailId);
      actStack.appendChild(expBtn);
      actStack.appendChild(
        createWatchButton({
          kind: "tariffs",
          id: row.docketId || row.docket || row.jurisdiction,
          label: `${row.jurisdiction} tariff`,
        })
      );
      tdAct.appendChild(actStack);
      tr.appendChild(tdAct);

      // Expandable full tariff clause drawer
      const detailTr = el("tr", "venue-detail-row hidden");
      detailTr.id = detailId;
      const detailTd = el("td", "venue-detail-cell");
      detailTd.colSpan = 6;

      const dGrid = el("div", "venue-detail-grid");
      const addDItem = (lbl, txt) => {
        if (!txt) return;
        const box = el("div", "venue-detail-item");
        box.appendChild(el("div", "venue-detail-label", lbl));
        box.appendChild(el("div", "venue-detail-val", txt));
        dGrid.appendChild(box);
      };
      addDItem("Financial Security / Minimum Demand", row.minimumDemand);
      addDItem("Interconnection / Co-Location & Curtailment", row.curtailmentColocation);

      const linkRow = el("div", "venue-detail-links");
      if (Array.isArray(row.docketLinks) && row.docketLinks.length) {
        for (const dlk of row.docketLinks) {
          if (dlk.docketId && docketsById.has(dlk.docketId)) {
            const a = el("a", "", `${dlk.label} →`);
            a.href = `#dockets/${encodeURIComponent(dlk.docketId)}`;
            linkRow.appendChild(a);
          }
        }
      }
      linkRow.appendChild(reviewBadge(row, row.sourceUrl, schema));
      linkRow.appendChild(buildSourceLinkGroup(row.sourceUrl, row.sourceName, row.documentId, schema));
      appendCompanionLinks(linkRow, row);

      detailTd.append(dGrid, linkRow);
      detailTr.appendChild(detailTd);

      expBtn.addEventListener("click", () => {
        const willOpen = detailTr.classList.contains("hidden");
        detailTr.classList.toggle("hidden", !willOpen);
        expBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
        expBtn.textContent = willOpen ? "Hide ▴" : "Details ▾";
      });

      pBody.append(tr, detailTr);
    }
  };

  renderPowerRows();
  pTable.appendChild(pBody);
  pWrap.appendChild(pTable);
  pSec.appendChild(pWrap);

  const extRef = el("p", "matrix-crosslink");
  extRef.appendChild(document.createTextNode("External 50-state tariff surveys: "));
  extRef.appendChild(
    safeExternalLink("https://sepapower.org/large-load-tariffs-database/what-is-a-large-load-tariff/", "SEPA/NCCETC DELTa ↗")
  );
  extRef.appendChild(document.createTextNode(" · "));
  extRef.appendChild(
    safeExternalLink("https://www.steptoe.com/en/data-center-regulation-tracker.html", "Steptoe Tracker ↗")
  );
  extRef.appendChild(document.createTextNode(" · "));
  extRef.appendChild(
    safeExternalLink(
      "https://www.gtlaw.com/ar/general/large-load-data-center-electric-cost-allocation-tariffs-50-state-survey",
      "Greenberg Traurig 50-State Survey ↗"
    )
  );
  pSec.appendChild(extRef);

  frag.appendChild(pSec);

  return frag;
}

/**
 * View 5: About, Methodology, Source Health (from status.json), Data & API, and Public Changelog
 * R0-8: Bio card hidden until Dave supplies text (zero public TODO strings).
 */
/**
 * Open Data, Python (pandas) & Excel Access Panel (hosted under Research & Data -> #research?sub=data, aliased from #about/data).
 */
export function renderOpenDataView(data = {}) {
  const frag = document.createDocumentFragment();
  const dataSec = el("section", "matrix-section open-data-panel");
  dataSec.id = "about-data";
  dataSec.setAttribute("tabindex", "-1");
  dataSec.appendChild(el("h2", "section-heading", "Open Data, Python (pandas) & Excel Access"));
  dataSec.appendChild(
    el(
      "p",
      "matrix-intro",
      "Every underlying dataset, tariff matrix, SEC credit tape, RSS feed, and .ics calendar is served as static JSON/XML over HTTPS with zero authentication or rate limits — updated twice daily at 12:00 & 22:00 UTC."
    )
  );

  const matrix = data.matrix || {};
  const powerCount = (matrix.powerTariffsMatrix || []).filter((r) => r.trackForCompute !== false).length;
  const exposureCount = (matrix.exposureMatrix || []).length;
  const venueCount = (matrix.computeDerivativesMatrix || []).length;
  const dealCount = (data.creditDeals?.deals || []).length;
  const compsCount = (data.dcLoansComps?.issuers || []).length;
  const queueCount = (data.marketSignals?.queueAudits || []).length;
  const hubCount = (data.marketSignals?.sitingScorecard || []).length;

  const matrixDesc = powerCount && exposureCount
    ? `Structured computeDerivativesMatrix (${venueCount} entries), powerTariffsMatrix (${powerCount} rows), and exposureMatrix (${exposureCount} regimes).`
    : "Structured computeDerivativesMatrix, powerTariffsMatrix, and exposureMatrix tables.";
  const creditDesc = dealCount
    ? `Primary SEC EDGAR 8-K/6-K/424B AI-infrastructure credit & GPU financing deal tape (${dealCount} filings).`
    : "Primary SEC EDGAR 8-K/6-K/424B AI-infrastructure credit & GPU financing deal tape.";
  const compsDesc = compsCount
    ? `Living Q3/rolling public data-center capital stack, bank revolver L/C grids & 2026 bridge comps (${compsCount} issuers).`
    : "Living public data-center capital stack, bank revolver L/C grids & 2026 bridge comps.";
  const signalsDesc = queueCount && hubCount
    ? `Official PJM BRA clearing prices, ${queueCount} primary ISO queue realization audits & ${hubCount}-hub siting scorecard.`
    : "Official PJM BRA clearing prices, primary ISO queue realization audits & global siting scorecard.";

  const dataGrid = el("div", "open-data-grid");

  // Left: Direct Endpoints + One-Click CSV Downloads + Schema Table
  const endpointsCard = el("div", "about-card");
  endpointsCard.appendChild(el("h3", "open-data-subhead", "Direct JSON, RSS & Calendar Endpoints"));
  const links = el("div", "card-links");
  for (const [href, label] of [
    ["data/dockets.json", "dockets.json"],
    ["data/events.json", "events.json"],
    ["data/deadlines.json", "deadlines.json"],
    ["data/matrix.json", "matrix.json"],
    ["data/credit_deals.json", "credit_deals.json"],
    ["data/bdc_private_credit.json", "bdc_private_credit.json"],
    ["data/insurer_schedule_d.json", "insurer_schedule_d.json"],
    ["data/dc_loans_comps.json", "dc_loans_comps.json"],
    ["data/stress_radar.json", "stress_radar.json"],
    ["data/weekly_digest.json", "weekly_digest.json"],
    ["data/market_signals.json", "market_signals.json"],
    ["feeds/scenarios.json", "scenarios.json (public)"],
    ["https://github.com/dfriedman/compute-power-regwatch/tree/main/notebooks", "Jupyter Notebooks ↗"],
    ["data/agencies.json", "agencies.json"],
    ["data/source_catalog.json", "source_catalog.json"],
    ["https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/DATA_SOURCES_GUIDE.md", "Data Sources Guide (Markdown) ↗"],
    ["https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/verification_harness_explainer.md", "Research Verification Harness ↗"],
    ["https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/model_verification_harness_explainer.md", "Financial Model Verification Harness ↗"],
    ["data/schema.json", "schema.json"],
    ["data/status.json", "status.json"],
    ["data/changelog.json", "changelog.json"],
    ["feeds/all.xml", "RSS: All"],
    ["feeds/us.xml", "RSS: US"],
    ["feeds/uk.xml", "RSS: UK"],
    ["feeds/ca.xml", "RSS: Canada"],
    ["feeds/eu.xml", "RSS: EU"],
    ["feeds/au.xml", "RSS: Australia"],
    ["feeds/apac.xml", "RSS: Asia-Pacific"],
    ["feeds/compute.xml", "RSS: Compute"],
    ["feeds/power.xml", "RSS: Power"],
    ["feeds/bridge.xml", "RSS: Bridge"],
    ["feeds/deadlines.ics", "Calendar (.ics)"],
  ]) {
    const a = el("a", "", label);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    links.appendChild(a);
  }
  endpointsCard.appendChild(links);

  // One-click spreadsheet-ready CSV exports
  const csvWrap = el("div", "open-data-csv-bar");
  csvWrap.appendChild(el("div", "open-data-csv-label", "One-Click Analyst CSV Downloads (Excel-ready with primary source URLs)"));
  const csvBtns = el("div", "card-links");
  const todayIso = new Date().toISOString().slice(0, 10);

  const csvCreditBtn = el("button", "btn btn-outline btn-sm", `AI Credit Tape CSV (${dealCount || 0})`);
  csvCreditBtn.type = "button";
  csvCreditBtn.id = "opendata-csv-credit";
  csvCreditBtn.addEventListener("click", () => {
    const deals = Array.isArray(data.creditDeals?.deals) ? data.creditDeals.deals : [];
    const headers = [
      "date", "ticker", "issuer", "issuerCategory", "instrumentType", "currency",
      "amountUsdM", "issue_price", "couponOrSpread", "maturityDate", "collateralType",
      "tenant_name", "grid_region", "it_mw", "parent_guarantee", "min_dscr",
      "contractTailLoanTerm", "contractTailDisclosedTerm", "contractTailExposure",
      "contractTailRecontractingTest", "contractTailCashTrap", "contractTailParentRecourse",
      "contractTailAgreementUrl", "formType", "sourceUrl",
    ];
    const rows = deals.map((d) => [
      d.date, d.ticker, d.issuer, d.issuerCategory, d.instrumentType, d.currency || "USD",
      d.amountUsdM, d.issue_price ?? "not_disclosed", d.couponOrSpread, d.maturityDate || "",
      d.collateralType, d.tenant_name || "", d.grid_region || "", d.it_mw ?? "",
      d.parent_guarantee || "", d.min_dscr ?? "",
      d.contractTail?.loanTermLabel || "", d.contractTail?.disclosedContractTerm || "",
      d.contractTail?.tailExposure || "", d.contractTail?.recontractingTest || "",
      d.contractTail?.cashTrapAndFloor || "", d.contractTail?.parentRecourse || "",
      d.contractTail?.agreementUrl || "", d.formType, d.sourceUrl,
    ]);
    triggerCsvDownload(headers, rows, `regwatch-ai-credit-tape-${todayIso}.csv`);
  });

  const csvCompsBtn = el("button", "btn btn-outline btn-sm", `DC Issuer Comps CSV (${compsCount || 0})`);
  csvCompsBtn.type = "button";
  csvCompsBtn.id = "opendata-csv-comps";
  csvCompsBtn.addEventListener("click", () => {
    const issuers = Array.isArray(data.dcLoansComps?.issuers) ? data.dcLoansComps.issuers : [];
    const headers = [
      "ticker", "issuer", "cohort", "periodEnd", "grossTotalDebtM", "unsecuredNotesM",
      "spvProjectBondsM", "singleSiteDcLoansM", "corpBankLoansRevDrawnM", "convertiblesM",
      "securedOtherM", "revolverCommitM", "revolverLcCapacityM", "revolverSpreadLabel",
      "q3CashDrawnM", "q3LcsM", "separateCashCollatLcsM", "keyCovenant", "sourceUrl",
    ];
    const rows = issuers.map((r) => [
      r.ticker, r.issuer, r.cohort, r.periodEnd, r.grossTotalDebtM, r.unsecuredNotesM,
      r.spvProjectBondsM, r.singleSiteDcLoansM, r.corpBankLoansRevDrawnM, r.convertiblesM,
      r.securedOtherM, r.revolverCommitM, r.revolverLcCapacityM ?? "", r.revolverSpreadLabel,
      r.q3CashDrawnM, r.q3LcsM, r.separateCashCollatLcsM, r.keyCovenant, r.sourceUrl,
    ]);
    triggerCsvDownload(headers, rows, `regwatch-dc-issuer-comps-${todayIso}.csv`);
  });

  const csvTariffsBtn = el("button", "btn btn-outline btn-sm", `Power Tariffs CSV (${powerCount || 0})`);
  csvTariffsBtn.type = "button";
  csvTariffsBtn.id = "opendata-csv-tariffs";
  csvTariffsBtn.addEventListener("click", () => {
    const tariffs = (matrix.powerTariffsMatrix || []).filter((r) => r.trackForCompute !== false);
    const headers = [
      "region", "jurisdiction", "regulator", "docket", "status",
      "statusCategory", "lastChange", "thresholdMw", "minimumDemand",
      "curtailmentColocation", "sourceName", "sourceUrl",
    ];
    const rows = tariffs.map((t) => [
      t.region || "US", t.jurisdiction || "", t.regulator || "",
      t.docket || "", t.status || "", t.statusCategory || "",
      t.lastChange || "", t.thresholdMw || "", t.minimumDemand || "",
      t.curtailmentColocation || "", t.sourceName || "", t.sourceUrl || "",
    ]);
    triggerCsvDownload(headers, rows, `regwatch-power-tariffs-${todayIso}.csv`);
  });

  const insurerPosCount = Array.isArray(data.insurerScheduleD?.positions) ? data.insurerScheduleD.positions.length : 0;
  const csvInsurersBtn = el("button", "btn btn-outline btn-sm", `Insurer Schedule D CSV (${insurerPosCount || 0})`);
  csvInsurersBtn.type = "button";
  csvInsurersBtn.id = "opendata-csv-insurers";
  csvInsurersBtn.addEventListener("click", () => {
    const pos = Array.isArray(data.insurerScheduleD?.positions) ? data.insurerScheduleD.positions : [];
    const headers = [
      "insurer", "naicCode", "periodEnd", "section", "page", "cusip", "description",
      "bucket", "naicDesignation", "naicTier", "isPlr", "couponPct", "acquiredDate",
      "maturityDate", "maturityYear", "isExtensionWall", "parM", "costM", "bacvM",
      "fairValueM", "fvToParPct", "sourceUrl",
    ];
    const rows = pos.map((p) => headers.map((k) => (p[k] === null || p[k] === undefined ? "" : p[k])));
    triggerCsvDownload(headers, rows, `regwatch-insurer-schedule-d-${todayIso}.csv`);
  });

  csvBtns.append(csvCreditBtn, csvCompsBtn, csvInsurersBtn, csvTariffsBtn);
  csvWrap.appendChild(csvBtns);
  endpointsCard.appendChild(csvWrap);

  const bdcPosN = Array.isArray(data.bdcPrivateCredit?.positions) ? data.bdcPrivateCredit.positions.length : 49;
  const bdcFundN = Array.isArray(data.bdcPrivateCredit?.funds) ? data.bdcPrivateCredit.funds.length : 24;
  const bdcBorN = Array.isArray(data.bdcPrivateCredit?.borrowers) ? data.bdcPrivateCredit.borrowers.length : 8;
  const insBacvB = data.insurerScheduleD?.summary?.bacvM ? `$${(Number(data.insurerScheduleD.summary.bacvM) / 1000).toFixed(2)}B` : "$4.24B";
  const insEntityN = Array.isArray(data.insurerScheduleD?.insurers) ? data.insurerScheduleD.insurers.length : 3;

  const schemaList = el("ul", "open-data-schema-list");
  for (const [file, desc] of [
    ["data/events.json", "Chronological filings & news (region, agency, sector, crossMarket, impact, evidenceDepth, sourceUrl)."],
    ["data/dockets.json", "Tracked regulatory proceedings with procedural status, openedDate, relatedDockets, and primary PDFs."],
    ["data/deadlines.json", "Hard & target regulatory catalysts with local cutoffTime, cutoffTimezone, and calendar-ready dates."],
    ["data/matrix.json", matrixDesc],
    ["data/credit_deals.json", creditDesc],
    ["data/bdc_private_credit.json", `Quarterly Private-Credit BDC AI Infrastructure Tape: ${bdcPosN} USD positions across ${bdcBorN} borrowers & ${bdcFundN} BDC/credit fund 10-Qs with ASC 820 dispersion & footnote audits.`],
    ["data/insurer_schedule_d.json", `Life-Insurer NAIC Schedule D AI & Data-Center Tape: ${insurerPosCount || 127} primary YE 2025 CUSIPs (${insBacvB} BACV) across ${insEntityN} flagship life insurers plus Q3 2026 NAIC migration watch.`],
    ["data/dc_loans_comps.json", compsDesc],
    ["data/stress_radar.json", "Deterministic Neocloud Stress Radar signals across 7 categories (HoldCo vs. SPV, BDC dispersion, 144A OID, L/C squeeze, 2027 refi wall, NAIC downgrades, and GPU loan contract-tail terms)."],
    ["data/source_catalog.json", "Auto-generated directory of all tracked agencies, official API/RSS collectors, SEC EDGAR issuers, datasets, and provenance guardrails."],
    ["data/weekly_digest.json", "Automated weekly Filing-to-Credit cross-reference radar, Neocloud Stress Watch, candidate research leads & comp-table refresh triggers."],
    ["data/market_signals.json", signalsDesc],
    ["feeds/scenarios.json", "Public scenario analysis entries paired with reproducible Python notebooks in notebooks/."],
  ]) {
    const li = el("li");
    li.appendChild(el("code", "open-data-code-inline", file));
    li.appendChild(document.createTextNode(` — ${desc}`));
    schemaList.appendChild(li);
  }
  endpointsCard.appendChild(schemaList);

  // Right: Copy-paste Python (pandas) Quickstart
  const pyCard = el("div", "about-card");
  const pyHead = el("div", "open-data-py-head");
  pyHead.appendChild(el("h3", "open-data-subhead", "Python (pandas) Quickstart"));
  const pySnippet = [
    "import pandas as pd, requests",
    "",
    'BASE = "https://dfriedman.github.io/compute-power-regwatch/data"',
    'deals = pd.DataFrame(requests.get(f"{BASE}/credit_deals.json").json()["deals"])',
    'bdc   = pd.DataFrame(requests.get(f"{BASE}/bdc_private_credit.json").json()["positions"])',
    'comps = pd.DataFrame(requests.get(f"{BASE}/dc_loans_comps.json").json()["issuers"])',
    'digest = requests.get(f"{BASE}/weekly_digest.json").json()',
    "",
    '# 9-issuer consolidated debt by cohort ($M)',
    'print(comps.groupby("cohort")[["grossTotalDebtM", "spvProjectBondsM", "singleSiteDcLoansM"]].sum())',
    '# Latest weekly filing-to-credit leads',
    'for lead in digest["candidateLeads"]: print(lead["headline"], "—", lead["angle"])',
  ].join("\n");

  const copyPyBtn = el("button", "btn btn-outline btn-sm", "Copy Python snippet");
  copyPyBtn.type = "button";
  copyPyBtn.id = "copy-python-snippet-btn";
  copyPyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(pySnippet);
      copyPyBtn.textContent = "Snippet copied";
      setTimeout(() => {
        copyPyBtn.textContent = "Copy Python snippet";
      }, 1800);
    } catch {
      copyPyBtn.textContent = "Select & copy below";
      setTimeout(() => {
        copyPyBtn.textContent = "Copy Python snippet";
      }, 1800);
    }
  });
  pyHead.appendChild(copyPyBtn);
  pyCard.appendChild(pyHead);

  const pre = el("pre", "open-data-pre");
  pre.setAttribute("tabindex", "0");
  pre.setAttribute("role", "region");
  pre.setAttribute("aria-label", "Python pandas quickstart code");
  const code = el("code", "", pySnippet);
  pre.appendChild(code);
  pyCard.appendChild(pre);

  dataGrid.append(endpointsCard, pyCard);
  dataSec.appendChild(dataGrid);
  frag.appendChild(dataSec);
  return frag;
}

function renderHowItsBuiltSection({ meta = {}, sources = {}, rawEvents = [], rawDeadlines = [], schema = null, onOpenDirectory = null }) {
  const sec = el("section", "matrix-section how-built-section");
  sec.id = "about-how-its-built";
  sec.setAttribute("tabindex", "-1");
  sec.appendChild(el("h2", "section-heading", "How this is built"));
  sec.appendChild(
    el(
      "p",
      "matrix-intro",
      "Automated collectors aggregate primary regulatory filings and draft summaries; Dave Friedman curates the scope, tariff models, and analytical framing so readers can inspect and judge each primary source directly."
    )
  );

  const grid = el("div", "how-built-grid");

  // Left column: Section 1 (The Pipeline)
  const pipeCard = el("section", "about-card");
  pipeCard.appendChild(el("h3", "", "1. The Daily Pipeline"));

  const enabledCollectors = Array.isArray(sources?.collectors)
    ? sources.collectors.filter((c) => c && c.enabled !== false)
    : [];
  const isSecondaryCollector = (c) =>
    c.type === "news_monitor" ||
    c.type === "google_news_rss" ||
    c.agency === "Other" ||
    /^secondary\b/i.test(String(c.description || ""));
  const COLLECTOR_LABELS = {
    "federal-register-cftc": "Federal Register (CFTC)",
    "federal-register-ferc": "Federal Register (FERC)",
    "federal-register-docket-search": "Federal Register (FERC watched dockets)",
    "federal-register-doe": "Federal Register (DOE)",
    "federal-register-nrc": "Federal Register (NRC Nuclear)",
    "federal-register-epa": "Federal Register (EPA Air/Turbines)",
    "federal-register-bpa": "Federal Register (BPA)",
    "federal-register-bis": "Federal Register (BIS)",
    "sec-edgar-ai-credit": "SEC EDGAR (AI credit)",
    "sec-edgar-utility-ipp-credit": "SEC EDGAR (Utilities & IPPs)",
    "sec-edgar-hyperscalers-oems": "SEC EDGAR (Hyperscalers & OEMs)",
    "sec-edgar-dc-abs15g": "SEC EDGAR (DC ABS-15G)",
    "miso-gi-queue-api": "MISO GI Queue API",
    "usdm-drought-api": "U.S. Drought Monitor API",
    "eia-today-in-energy-rss": "EIA Today in Energy",
    "eia-press-rss": "EIA Press Releases",
    "eia-open-data": "EIA Form 860M (API v2)",
    "regulations-gov-cftc": "Regulations.gov (CFTC)",
    "cftc-press-rss": "CFTC Press",
    "cftc-speeches-rss": "CFTC Speeches",
    "cftc-enforcement-rss": "CFTC Enforcement",
    "cftc-general-rss": "CFTC General",
    "cftc-dcm-product-filings": "CFTC DCM Product Filings",
    "pjm-rss-news": "PJM Inside Lines",
    "ercot-news-releases": "ERCOT News",
    "puct-news-releases": "Texas PUCT",
    "isone-rss-news": "ISO-NE",
    "gov-uk-desnz-dsit": "GOV.UK (DSIT/DESNZ)",
    "neso-connections-api": "UK NESO Data Portal",
    "fca-news-rss": "UK FCA News",
    "fca-publications-rss": "UK FCA Publications",
    "bc-gov-news-rss": "BC Gov News",
    "ec-dg-energy-rss": "EC DG Energy",
    "entsoe-news-rss": "ENTSO-E News",
    "statnett-news-rss": "Statnett (Norway TSO)",
    "esma-news-rss": "ESMA",
    "aemc-news-rss": "AEMC",
  };
  const labelCollector = (c) =>
    c.name ||
    COLLECTOR_LABELS[c.id] ||
    (c.agency && c.agency !== "Other" ? `${c.agency} (${c.id})` : c.id || "collector");

  const primaryCollectors = enabledCollectors.filter((c) => !isSecondaryCollector(c));
  const secondaryCollectors = enabledCollectors.filter((c) => isSecondaryCollector(c));
  // Highlight a representative cross-section across federal/energy/credit/grid/international APIs
  const HIGHLIGHT_IDS = [
    "federal-register-ferc",
    "federal-register-nrc",
    "federal-register-epa",
    "sec-edgar-ai-credit",
    "sec-edgar-hyperscalers-oems",
    "sec-edgar-dc-abs15g",
    "eia-open-data",
    "miso-gi-queue-api",
    "usdm-drought-api",
    "neso-connections-api",
    "entsoe-news-rss",
    "cftc-dcm-product-filings",
  ];
  const byId = new Map(primaryCollectors.map((c) => [c.id, c]));
  const highlighted = HIGHLIGHT_IDS.map((id) => byId.get(id)).filter(Boolean);
  const previewList = highlighted.length >= 8 ? highlighted : primaryCollectors.slice(0, 12);
  const collectorPreview = previewList
    .map(labelCollector)
    .filter(Boolean)
    .join(", ");
  const extraCount = Math.max(0, primaryCollectors.length - previewList.length);
  const modelName = (meta && meta.pipelineModel) || "gemini-3.5-flash-lite";
  const publishBranch = (meta && meta.publishBranch) || "auto/regwatch-pending";

  const ol = el("ol", "how-built-ol");

  const li1 = el("li");
  li1.appendChild(
    document.createTextNode(
      `Collectors poll ${primaryCollectors.length || "official"} official APIs and agency feeds twice daily at 12:00 & 22:00 UTC across 6 regions (US, UK, CA, EU/Nordics, AU, APAC), plus ${secondaryCollectors.length || "labeled"} secondary news monitor${secondaryCollectors.length === 1 ? "" : "s"}.`
    )
  );
  if (collectorPreview) {
    const prevDiv = el(
      "div",
      "how-built-collectors",
      `Enabled official collectors (${primaryCollectors.length}): ${collectorPreview}${extraCount > 0 ? `, plus ${extraCount} more` : ""}. `
    );
    if (typeof onOpenDirectory === "function") {
      const dirLink = el("button", "btn btn-outline btn-sm", "Browse full Source Directory →");
      dirLink.type = "button";
      dirLink.style.marginTop = "0.45rem";
      dirLink.addEventListener("click", () => onOpenDirectory());
      const btnWrap = el("div");
      btnWrap.appendChild(dirLink);
      prevDiv.appendChild(btnWrap);
    }
    li1.appendChild(prevDiv);
  }
  ol.appendChild(li1);

  const li2 = el("li");
  li2.appendChild(document.createTextNode("An LLM ("));
  li2.appendChild(el("code", "open-data-code-inline", modelName));
  li2.appendChild(
    document.createTextNode(
      ") triages relevance and drafts summaries. URLs, titles, and published dates come strictly from collectors; extracted dates are discarded unless they appear verbatim in the source."
    )
  );
  ol.appendChild(li2);

  const li3 = el("li");
  li3.appendChild(document.createTextNode("Modified datasets are strictly schema-validated in memory ("));
  li3.appendChild(el("code", "open-data-code-inline", "scripts/validate.py --strict"));
  li3.appendChild(document.createTextNode(") and unit-tested before publishing to "));
  li3.appendChild(el("code", "open-data-code-inline", "main"));
  li3.appendChild(document.createTextNode(" (or staged on "));
  li3.appendChild(el("code", "open-data-code-inline", publishBranch));
  li3.appendChild(document.createTextNode(" when PR-review mode is enabled)."));
  ol.appendChild(li3);

  const li4 = el("li");
  li4.appendChild(
    document.createTextNode(
      "RegWatch aggregates and indexes primary research resources rather than certifying individual filings — every item links straight to its underlying agency PDF or news source so readers can inspect and judge it directly."
    )
  );
  ol.appendChild(li4);

  const li5 = el("li");
  li5.appendChild(
    document.createTextNode(
      "The static site publishes on GitHub Pages with clear Primary vs. Secondary source labels, open JSON/RSS/ICS endpoints, and zero client build step."
    )
  );
  ol.appendChild(li5);

  pipeCard.appendChild(ol);

  // Section 4 placeholder (HTML comment only — no drafted text in Dave's voice)
  const daveNoteHost = el("div", "how-built-dave-note");
  daveNoteHost.appendChild(document.createComment(" DAVE: 2–3 sentences on why this exists and how to use it "));
  pipeCard.appendChild(daveNoteHost);

  // Right column: Section 2 (Human vs. Model) + Section 3 (Live Source Mix)
  const rightCol = el("div", "how-built-right");

  const splitCard = el("section", "about-card");
  splitCard.appendChild(el("h3", "", "2. What Is Human and What Is Not"));
  const tbl = el("table", "how-built-table");
  const thead = el("thead");
  const thr = el("tr");
  thr.append(el("th", "", "Component"), el("th", "", "Owner / Generator"));
  thead.appendChild(thr);
  tbl.appendChild(thead);

  const tbody = el("tbody");
  for (const [comp, owner] of [
    ["Site code & collectors", "Built with Gemini Neon in Antigravity"],
    ["Automated feed summaries", `Model (${modelName})`],
    ["Neocloud Stress Radar & Source Directory", "Deterministic Python engines over audited tapes & sources.json (zero LLM generation)"],
    ["Source selection, tariffs & editorial moderation", "Dave Friedman"],
    ["Research Reports (01–07) & Research Note 01", "AI-drafted (Gemini) under 4-stage verification harness + cross-model audit; framing, edits & sign-off by Dave Friedman"],
    ["Interactive Financial Models (Powered-Shell & GPU SPV)", "Deterministic Python + JS engines under 5-stage financial model & UX harness (invariants, randomized Python↔JS fuzz parity, blind cross-model code audit & live browser usability gate); assumptions & sign-off by Dave Friedman"],
    ["Scenario Analysis", "Per-memo authorship badge (model-generated drafts until reviewed)"],
    ["Framing & product direction", "Dave Friedman"],
  ]) {
    const tr = el("tr");
    tr.append(el("td", "", comp), el("td", "", owner));
    tbody.appendChild(tr);
  }
  tbl.appendChild(tbody);
  splitCard.appendChild(tbl);

  const analyticsNote = el(
    "p",
    "how-built-collectors",
    "Analytics: Cloudflare Web Analytics (static.cloudflareinsights.com) is the site's only analytics script — measuring visits, page views, and load times without cookies or ad tracking."
  );
  splitCard.appendChild(analyticsNote);

  const harnessLinksRow = el("div", "about-guide-actions");
  harnessLinksRow.append(
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/verification_harness_explainer.md",
      "Research Verification Harness ↗",
      "btn btn-outline btn-sm"
    ),
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/model_verification_harness_explainer.md",
      "Financial Model Verification Harness ↗",
      "btn btn-outline btn-sm"
    )
  );
  splitCard.appendChild(harnessLinksRow);

  const statsCard = el("section", "about-card");
  statsCard.style.marginTop = "1rem";
  statsCard.appendChild(el("h3", "", "3. Live Source Mix"));
  const activeEv = (rawEvents || []).filter((e) => e.reviewStatus !== "rejected");
  const activeDl = (rawDeadlines || []).filter((d) => d.reviewStatus !== "rejected");
  const primaryEvCount = activeEv.filter((e) => isPrimaryDocumentUrl(e.sourceUrl, schema)).length;
  const secondaryEvCount = activeEv.length - primaryEvCount;
  const upcomingDl = activeDl.filter((d) => d.status === "upcoming" || d.status === "extended");
  const hardDlCount = upcomingDl.filter((d) => d.dateCertainty === "hard").length;
  const softDlCount = upcomingDl.length - hardDlCount;

  const statsGrid = el("div", "review-stats-grid");

  const evBox = el("div", "review-stat-box");
  evBox.appendChild(el("div", "review-stat-title", `Events (The Wire · ${activeEv.length})`));
  const evPills = el("div", "review-stat-pills");
  evPills.appendChild(el("span", "badge badge-primary-doc", `Primary filings: ${primaryEvCount}`));
  evPills.appendChild(el("span", "badge badge-secondary", `Secondary / portal: ${secondaryEvCount}`));
  evBox.appendChild(evPills);
  statsGrid.appendChild(evBox);

  const dlBox = el("div", "review-stat-box");
  dlBox.appendChild(el("div", "review-stat-title", `Upcoming Deadlines (${upcomingDl.length})`));
  const dlPills = el("div", "review-stat-pills");
  dlPills.appendChild(el("span", "badge badge-primary-doc", `Hard dates: ${hardDlCount}`));
  dlPills.appendChild(el("span", "badge badge-secondary", `Target / est.: ${softDlCount}`));
  dlBox.appendChild(dlPills);
  statsGrid.appendChild(dlBox);

  statsCard.appendChild(statsGrid);
  statsCard.appendChild(
    el(
      "p",
      "how-built-collectors",
      "Use the 'Primary filings only' toggle on the Wire to filter strictly to direct regulator, Federal Register, SEC, and exchange documents."
    )
  );

  rightCol.append(splitCard, statsCard);
  grid.append(pipeCard, rightCol);
  sec.appendChild(grid);
  return sec;
}

/**
 * Interactive Data Sources & Agency Directory (backed by data/source_catalog.json).
 */
function renderSourceDirectorySection(sourceCatalog) {
  const sec = el("section", "matrix-section");
  sec.id = "about-directory";
  sec.setAttribute("tabindex", "-1");

  const headerRow = el("div", "source-dir-header");
  const titleWrap = el("div");
  titleWrap.appendChild(el("h3", "section-heading", "Data Sources & Agency Directory"));
  titleWrap.appendChild(
    el(
      "p",
      "matrix-intro",
      "Auto-generated map of every agency, grid operator, exchange venue, SEC EDGAR issuer, and dataset tracked by RegWatch—what each entity regulates, why it matters to compute and power markets, and how RegWatch collects it."
    )
  );
  headerRow.appendChild(titleWrap);

  const docLinks = el("div", "card-links");
  docLinks.appendChild(
    safeExternalLink(
      "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/DATA_SOURCES_GUIDE.md",
      "Read Markdown Guide ↗"
    )
  );
  const rawJsonLink = el("a", "", "source_catalog.json ↗");
  rawJsonLink.href = "data/source_catalog.json";
  rawJsonLink.target = "_blank";
  rawJsonLink.rel = "noopener noreferrer";
  docLinks.appendChild(rawJsonLink);
  headerRow.appendChild(docLinks);
  sec.appendChild(headerRow);

  if (!sourceCatalog || !Array.isArray(sourceCatalog.agencies)) {
    sec.appendChild(renderEmpty("Source catalog is loading or unavailable. See data/source_catalog.json."));
    return sec;
  }

  const s = sourceCatalog.summary || {};
  const kpiBar = el("div", "source-dir-kpis");
  for (const [val, lbl] of [
    [String(s.totalAgencies ?? sourceCatalog.agencies.length), "Named Agencies & Organizations"],
    [String(s.enabledOfficialCollectors ?? 0), "Official API / RSS Collectors"],
    [String(s.secIssuersTracked ?? 0), "SEC EDGAR Public Issuers"],
    [
      `${s.enabledSecondaryRss ?? 0} RSS · ${s.newsMonitorQueries ?? 0} queries`,
      "Labeled Secondary Feeds",
    ],
  ]) {
    const box = el("div", "source-dir-kpi");
    box.appendChild(el("div", "source-dir-kpi-val", val));
    box.appendChild(el("div", "source-dir-kpi-lbl", lbl));
    kpiBar.appendChild(box);
  }
  sec.appendChild(kpiBar);

  // Filter controls
  const controls = el("div", "source-dir-controls");
  const regionSelect = document.createElement("select");
  regionSelect.className = "filter-select";
  regionSelect.setAttribute("aria-label", "Filter agencies by region");
  const allRegOpt = document.createElement("option");
  allRegOpt.value = "ALL";
  allRegOpt.textContent = `All Regions (${(sourceCatalog.regions || []).length || 6})`;
  regionSelect.appendChild(allRegOpt);
  for (const r of sourceCatalog.regions || []) {
    const opt = document.createElement("option");
    opt.value = r.code;
    opt.textContent = `${r.label} (${r.code})`;
    regionSelect.appendChild(opt);
  }

  const marketSelect = document.createElement("select");
  marketSelect.className = "filter-select";
  marketSelect.setAttribute("aria-label", "Filter agencies by market");
  for (const [val, lbl] of [
    ["all", "All Markets"],
    ["power", "Power Markets"],
    ["compute", "Compute Markets"],
  ]) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = lbl;
    marketSelect.appendChild(opt);
  }

  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.id = "source-dir-search-input";
  searchInput.className = "search-input source-dir-search";
  searchInput.placeholder = "Search agency, regulator function, tariff, or collector…";
  searchInput.setAttribute("aria-label", "Search agencies and sources");

  const matchCountEl = el("span", "source-dir-count", "");
  controls.append(regionSelect, marketSelect, searchInput, matchCountEl);
  sec.appendChild(controls);

  const directoryHost = el("div", "source-dir-groups");
  sec.appendChild(directoryHost);

  const renderAgencyGroups = () => {
    const regVal = regionSelect.value;
    const mktVal = marketSelect.value;
    const q = (searchInput.value || "").trim().toLowerCase();

    const filtered = (sourceCatalog.agencies || []).filter((ag) => {
      if (regVal !== "ALL" && String(ag.region || "").toUpperCase() !== regVal) return false;
      if (mktVal !== "all" && String(ag.sector || "").toLowerCase() !== mktVal) return false;
      if (q) {
        const hay = [
          ag.id,
          ag.name,
          ag.level,
          ag.region,
          ag.group,
          ag.function,
          ag.whyItMatters,
          ...(ag.collectionMethods || []),
          ...(ag.officialCollectorIds || []),
        ]
          .join(" ")
          .toLowerCase();
        if (!q.split(/\s+/).every((tok) => hay.includes(tok))) return false;
      }
      return true;
    });

    const totalEntries = (sourceCatalog.agencies || []).length;
    const hasSecondaryRow = (sourceCatalog.agencies || []).some((a) => a.id === "Other");
    matchCountEl.textContent = `Showing ${filtered.length} of ${totalEntries}${hasSecondaryRow ? " entries (incl. Secondary)" : ""}`;
    directoryHost.replaceChildren();

    if (!filtered.length) {
      directoryHost.appendChild(renderEmpty("No agencies match your current filters."));
      return;
    }

    const byGroup = new Map();
    for (const ag of filtered) {
      const grp = ag.group || "Other";
      if (!byGroup.has(grp)) byGroup.set(grp, []);
      byGroup.get(grp).push(ag);
    }

    const order = sourceCatalog.groupOrder || Array.from(byGroup.keys());
    for (const grp of order) {
      const rows = byGroup.get(grp);
      if (!rows || !rows.length) continue;

      const grpWrap = el("div", "source-dir-group");
      grpWrap.appendChild(el("h4", "source-dir-group-head", `${grp} (${rows.length})`));

      const wrap = el("div", "table-wrap");
      wrap.setAttribute("tabindex", "0");
      const table = el("table", "matrix-table");
      const thead = el("thead");
      const hr = el("tr");
      for (const h of ["Agency / Organization", "Core Function", "Why It Matters for Compute & Power", "Collection Method"]) {
        hr.appendChild(el("th", "", h));
      }
      thead.appendChild(hr);
      table.appendChild(thead);

      const tbody = el("tbody");
      for (const ag of rows) {
        const tr = el("tr");

        const tdAgency = el("td");
        tdAgency.dataset.label = "Agency / Organization";
        const nameLine = el("div", "source-dir-agency-name");
        if (ag.url) {
          nameLine.appendChild(safeExternalLink(ag.url, `${ag.id} ↗`));
        } else {
          nameLine.appendChild(el("strong", "", ag.id));
        }
        tdAgency.appendChild(nameLine);
        if (ag.name && ag.name !== ag.id) {
          tdAgency.appendChild(el("div", "source-dir-agency-full", ag.name));
        }
        const metaRow = el("div", "badge-row");
        metaRow.style.marginTop = "0.3rem";
        if (ag.level) metaRow.appendChild(el("span", "badge badge-secondary", ag.level));
        metaRow.appendChild(
          el(
            "span",
            `badge ${ag.sector === "compute" ? "badge-compute" : "badge-power"}`,
            ag.sector === "compute" ? "Compute" : "Power"
          )
        );
        tdAgency.appendChild(metaRow);

        const tdFn = el("td", "", ag.function || "—");
        tdFn.dataset.label = "Core Function";

        const tdWhy = el("td", "", ag.whyItMatters || "—");
        tdWhy.dataset.label = "Why It Matters";

        const tdMethods = el("td");
        tdMethods.dataset.label = "Collection Method";
        const mList = el("div", "source-dir-method-list");
        for (const m of ag.collectionMethods || []) {
          const isPrimaryMethod = m.startsWith("Official ");
          mList.appendChild(
            el("span", `badge ${isPrimaryMethod ? "badge-primary-doc" : "badge-secondary"}`, m)
          );
        }
        tdMethods.appendChild(mList);

        tr.append(tdAgency, tdFn, tdWhy, tdMethods);
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
      grpWrap.appendChild(wrap);
      directoryHost.appendChild(grpWrap);
    }
  };

  regionSelect.addEventListener("change", renderAgencyGroups);
  marketSelect.addEventListener("change", renderAgencyGroups);
  searchInput.addEventListener("input", renderAgencyGroups);
  renderAgencyGroups();

  // Datasets & Refresh Cadence
  if (Array.isArray(sourceCatalog.datasets) && sourceCatalog.datasets.length) {
    const dsWrap = el("div", "source-dir-group");
    dsWrap.appendChild(el("h4", "source-dir-group-head", "Datasets & Refresh Cadence"));
    const wrap = el("div", "table-wrap");
    wrap.setAttribute("tabindex", "0");
    const tbl = el("table", "matrix-table");
    const thead = el("thead");
    const hr = el("tr");
    for (const h of ["Dataset", "Refresh Cadence", "Provenance", "Current Scale"]) {
      hr.appendChild(el("th", "", h));
    }
    thead.appendChild(hr);
    tbl.appendChild(thead);
    const tbody = el("tbody");
    for (const ds of sourceCatalog.datasets) {
      const tr = el("tr");
      const tdName = el("td");
      tdName.dataset.label = "Dataset";
      tdName.appendChild(el("strong", "", ds.name));
      if (Array.isArray(ds.files) && ds.files.length) {
        tdName.appendChild(el("div", "source-dir-agency-full", ds.files.join(" · ")));
      }
      const tdCad = el("td", "", ds.cadence || "");
      tdCad.dataset.label = "Refresh Cadence";
      const tdProv = el("td", "", ds.provenance || "");
      tdProv.dataset.label = "Provenance";
      const tdScale = el("td", "", ds.recordSummary || "");
      tdScale.dataset.label = "Current Scale";
      tr.append(tdName, tdCad, tdProv, tdScale);
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
    dsWrap.appendChild(wrap);
    sec.appendChild(dsWrap);
  }

  // SEC EDGAR Tracked Public Issuers
  if (Array.isArray(sourceCatalog.secIssuers) && sourceCatalog.secIssuers.length) {
    const issWrap = el("div", "source-dir-group");
    issWrap.appendChild(
      el("h4", "source-dir-group-head", `SEC EDGAR Tracked Public Issuers (${sourceCatalog.secIssuers.length})`)
    );
    const wrap = el("div", "table-wrap");
    wrap.setAttribute("tabindex", "0");
    const tbl = el("table", "matrix-table");
    const thead = el("thead");
    const hr = el("tr");
    for (const h of ["Ticker", "Issuer", "Cohort", "Collector", "EDGAR Filings"]) {
      hr.appendChild(el("th", "", h));
    }
    thead.appendChild(hr);
    tbl.appendChild(thead);
    const tbody = el("tbody");
    for (const iss of sourceCatalog.secIssuers) {
      const tr = el("tr");
      const tdTk = el("td", "docket-number", iss.ticker);
      tdTk.dataset.label = "Ticker";
      const tdNm = el("td", "", iss.name);
      tdNm.dataset.label = "Issuer";
      const tdCo = el("td", "", iss.cohort);
      tdCo.dataset.label = "Cohort";
      const tdCid = el("td", "docket-number", iss.collectorId);
      tdCid.dataset.label = "Collector";
      const tdLink = el("td");
      tdLink.dataset.label = "EDGAR Filings";
      if (iss.edgarUrl) {
        tdLink.appendChild(safeExternalLink(iss.edgarUrl, `CIK ${iss.cik} ↗`));
      } else {
        tdLink.textContent = iss.cik || "";
      }
      tr.append(tdTk, tdNm, tdCo, tdCid, tdLink);
      tbody.appendChild(tr);
    }
    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
    issWrap.appendChild(wrap);
    sec.appendChild(issWrap);
  }

  // Provenance & Scope Guardrails
  if (Array.isArray(sourceCatalog.scopeGuardrails) && sourceCatalog.scopeGuardrails.length) {
    const guardCard = el("section", "about-card");
    guardCard.style.marginTop = "1.25rem";
    guardCard.appendChild(el("h4", "", "Provenance & Scope Guardrails"));
    const ul = el("ul", "takeaways-list");
    for (const rule of sourceCatalog.scopeGuardrails) {
      ul.appendChild(el("li", "", rule));
    }
    guardCard.appendChild(ul);
    sec.appendChild(guardCard);
  }

  return sec;
}

/**
 * Utility About View (tabbed via #sub-nav: How it's built | Playbooks | Methodology & Labels | Source Directory | Source Health & Pulse | Changelog).
 */
export function renderAboutView(
  statusData,
  changelogEntries,
  {
    activeTab = "how-its-built",
    meta = {},
    sources = {},
    sourceCatalog = null,
    rawEvents = [],
    rawDeadlines = [],
    schema = null,
    onOpenGuide,
    onStartTour,
    onOpenGlossary,
    onOpenDirectory,
    events,
    filters,
    onApplyMarketFilter,
    onLaunchRole,
  } = {}
) {
  const frag = document.createDocumentFragment();
  const tab = ["how-its-built", "roles", "sources", "directory", "health", "changelog"].includes(activeTab)
    ? activeTab
    : "how-its-built";
  frag.appendChild(el("h2", "sr-only", "About Compute & Power RegWatch"));

  if (tab === "how-its-built") {
    frag.appendChild(renderHowItsBuiltSection({ meta, sources, rawEvents, rawDeadlines, schema, onOpenDirectory }));
    return frag;
  }

  if (tab === "roles") {
    frag.appendChild(renderRolePlaybooksSection(onLaunchRole));
    return frag;
  }

  if (tab === "directory") {
    frag.appendChild(renderSourceDirectorySection(sourceCatalog));
    return frag;
  }

  if (tab === "sources") {
    const grid = el("div", "about-grid");

    // Sources & Grounding
    const methCard = el("section", "about-card");
    methCard.appendChild(el("h3", "", "Sources, Cadence & Grounding Rules"));
    methCard.appendChild(
      el(
        "p",
        "",
        "Scope: US (federal incl. NRC/EPA/EIA/USDM, 21 state jurisdictions, BIS export controls, SEC EDGAR across 36 public AI-infra, utility/IPP, hyperscaler & OEM issuers plus ABS-15G), UK (Ofgem, NESO Data Portal, DSIT/DESNZ, FCA), Canada (AB, ON, QC, BC), EU & Nordics (EC, ENTSO-E, ACER, ESMA, IE/EirGrid, NL/TenneT, DE, Statnett/Svk/Fingrid), Australia (AEMC, AEMO, NSW Energy, ASIC), and Asia-Pacific (Singapore EMA/IMDA, Malaysia ST, Japan METI/OCCTO). An automated GitHub Actions pipeline polls official APIs and RSS feeds twice daily at 12:00 & 22:00 UTC."
      )
    );
    methCard.appendChild(
      el(
        "p",
        "",
        "Grounding rule: URLs, titles, and published dates come strictly from collectors—never generated by Gemini. Automated summaries are drafted from collected source passages; always verify against the primary filing for legal or trading decisions. Deadline dates extracted by the LLM are capped at 'estimated' unless the exact calendar date appears verbatim in the source text."
      )
    );
    const harnessP = el("p");
    harnessP.appendChild(el("strong", "", "Verification harnesses: "));
    harnessP.appendChild(
      document.createTextNode(
        "Analytical reports and executable financial models follow separate 4-stage mechanical audit pipelines plus blind cross-model review — "
      )
    );
    harnessP.appendChild(
      safeExternalLink(
        "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/verification_harness_explainer.md",
        "Research Reports Harness ↗"
      )
    );
    harnessP.appendChild(document.createTextNode(" ("));
    harnessP.appendChild(
      safeExternalLink(
        "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/RESEARCH_AUDIT_CHECKLIST.md",
        "Checklist ↗"
      )
    );
    harnessP.appendChild(document.createTextNode(") · "));
    harnessP.appendChild(
      safeExternalLink(
        "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/model_verification_harness_explainer.md",
        "Financial Models Harness ↗"
      )
    );
    harnessP.appendChild(document.createTextNode(" ("));
    harnessP.appendChild(
      safeExternalLink(
        "https://github.com/dfriedman/compute-power-regwatch/blob/main/docs/MODEL_AUDIT_CHECKLIST.md",
        "Checklist ↗"
      )
    );
    harnessP.appendChild(document.createTextNode(")."));
    methCard.appendChild(harnessP);
    const subP = el("p");
    subP.appendChild(document.createTextNode("More analysis: "));
    subP.appendChild(safeExternalLink("https://davefriedman.substack.com", "Buy the Rumor; Sell the News ↗"));
    subP.appendChild(document.createTextNode(" · Contact: "));
    const mailLink = el("a", "", "dave@davefriedman.co");
    mailLink.href = "mailto:dave@davefriedman.co";
    subP.appendChild(mailLink);
    subP.appendChild(document.createTextNode(" · "));
    const tipLink = el("a", "", "Tip / Suggest a filing ↗");
    tipLink.href =
      "mailto:dave@davefriedman.co?subject=RegWatch%20Tip%3A%20Filing%20or%20Docket%20Suggestion&body=Docket%20or%20Agency%3A%0ALink%20to%20primary%20filing%3A%0AWhy%20it%20matters%3A";
    subP.appendChild(tipLink);
    methCard.appendChild(subP);

    if (typeof onOpenGuide === "function" || typeof onStartTour === "function" || typeof onOpenGlossary === "function" || typeof onOpenDirectory === "function") {
      const guideRow = el("div", "about-guide-actions");
      if (typeof onOpenDirectory === "function") {
        const dirBtn = el("button", "btn btn-primary btn-sm", "Browse Source Directory");
        dirBtn.type = "button";
        dirBtn.addEventListener("click", () => onOpenDirectory());
        guideRow.appendChild(dirBtn);
      }
      if (typeof onOpenGuide === "function") {
        const openBtn = el("button", "btn btn-outline btn-sm", "Open Quick Guide");
        openBtn.type = "button";
        openBtn.addEventListener("click", () => onOpenGuide());
        guideRow.appendChild(openBtn);
      }
      if (typeof onStartTour === "function") {
        const tourBtn = el("button", "btn btn-outline btn-sm", "Take 60-sec tour");
        tourBtn.type = "button";
        tourBtn.addEventListener("click", () => onStartTour(tourBtn));
        guideRow.appendChild(tourBtn);
      }
      if (typeof onOpenGlossary === "function") {
        const glossBtn = el("button", "btn btn-outline btn-sm", "Acronym Glossary");
        glossBtn.type = "button";
        glossBtn.addEventListener("click", () => onOpenGlossary(glossBtn));
        guideRow.appendChild(glossBtn);
      }
      methCard.appendChild(guideRow);
    }

    grid.appendChild(methCard);

    // Source & Provenance Labels
    const provCard = el("section", "about-card");
    provCard.id = "about-sources";
    provCard.setAttribute("tabindex", "-1");
    provCard.appendChild(el("h3", "", "Source Provenance & Impact Rubric"));
    const ul = el("ul", "takeaways-list");
    const p1 = el("li");
    p1.appendChild(el("span", "badge badge-primary-doc", "Primary"));
    p1.appendChild(
      document.createTextNode(" — Links directly to an official regulator, Federal Register, SEC EDGAR, or exchange document (included in 'Primary only').")
    );
    const p2 = el("li");
    p2.appendChild(el("span", "badge badge-portal-pending", "Official portal"));
    p2.appendChild(
      document.createTextNode(" — Links to an official agency portal while a direct document URL is pending (excluded from 'Primary only').")
    );
    const p3 = el("li");
    p3.appendChild(el("span", "badge badge-secondary", "Secondary"));
    p3.appendChild(
      document.createTextNode(" — Law-firm alert or energy/finance trade press rather than an official agency or exchange filing.")
    );
    ul.append(p1, p2, p3);
    provCard.appendChild(ul);

    const rubricHead = el("p", "");
    rubricHead.style.marginTop = "0.75rem";
    rubricHead.appendChild(el("strong", "", "Evidence depth: "));
    rubricHead.appendChild(
      document.createTextNode(
        "Full text = summarized from the full primary filing; Extracted passage = parsed from an official notice block or filing table; RSS excerpt = feed description snippet; Headline only = captured from headline/metadata only (secondary headline entries cannot auto-publish Cross-Market Bridge claims)."
      )
    );
    provCard.appendChild(rubricHead);

    const impactHead = el("p", "");
    impactHead.style.marginTop = "0.55rem";
    impactHead.appendChild(el("strong", "", "Impact levels: "));
    impactHead.appendChild(
      document.createTextNode(
        "High = binding orders, major tariff/rate-class approvals, new reliability standards, capacity auction results, major connection-fee consultations, or active derivatives product reviews; Medium = open inquiries, siting guidance, or exchange notices; Low = procedural orders or background milestones."
      )
    );
    provCard.appendChild(impactHead);
    grid.appendChild(provCard);

    frag.appendChild(grid);
    return frag;
  }

  if (tab === "health") {
    // Coverage Distribution / Activity Pulse
    if (Array.isArray(events) && events.length) {
      const pulseWrap = el("div", "about-pulse-wrap");
      const pulsePanel = renderActivityPulsePanel(events, filters, onApplyMarketFilter);
      pulsePanel.setAttribute("tabindex", "-1");
      pulseWrap.appendChild(pulsePanel);
      frag.appendChild(pulseWrap);
    }

    // Source Health Table (read from status.json per R0-1)
    const healthSec = el("section", "matrix-section");
    healthSec.id = "about-health";
    healthSec.setAttribute("tabindex", "-1");
    healthSec.appendChild(el("h3", "section-heading", "Collector Source Health"));
    const health = (statusData && statusData.collectorHealth) || {};
    const healthKeys = Object.keys(health);
    if (!healthKeys.length) {
      healthSec.appendChild(
        el("p", "matrix-intro", "No live automated pipeline run has been recorded yet. Collector status will populate after the first GitHub Actions run.")
      );
    } else {
      const hWrap = el("div", "table-wrap");
      hWrap.setAttribute("tabindex", "0");
      const hTable = el("table", "matrix-table");
      const hHead = el("thead");
      const hHr = el("tr");
      for (const h of ["Collector", "Status", "Last Success (UTC)", "Items Last Run", "Detail"]) {
        hHr.appendChild(el("th", "", h));
      }
      hHead.appendChild(hHr);
      hTable.appendChild(hHead);
      const hBody = el("tbody");
      for (const key of healthKeys) {
        const info = health[key] || {};
        const tr = el("tr");
        const td1 = el("td", "docket-number", key);
        td1.dataset.label = "Collector";
        const td2 = el("td", "", info.status || "unknown");
        td2.dataset.label = "Status";
        const td3 = el("td", "date-stamp", formatUtcStamp(info.lastSuccess));
        td3.dataset.label = "Last Success";
        const td4 = el("td", "date-stamp", String(info.itemsLastRun ?? 0));
        td4.dataset.label = "Items Last Run";
        const td5 = el("td", "", info.lastError || "");
        td5.dataset.label = "Detail";
        tr.append(td1, td2, td3, td4, td5);
        hBody.appendChild(tr);
      }
      hTable.appendChild(hBody);
      hWrap.appendChild(hTable);
      healthSec.appendChild(hWrap);
    }
    frag.appendChild(healthSec);
    return frag;
  }

  // tab === "changelog": Corrections Policy & Public Changelog
  const clSec = el("section", "matrix-section");
  clSec.id = "about-changelog";
  clSec.setAttribute("tabindex", "-1");
  clSec.appendChild(el("h3", "section-heading", "Corrections Policy & Public Changelog"));
  const clIntro = el("p", "matrix-intro");
  clIntro.appendChild(
    document.createTextNode(
      "Material factual errors, date corrections, and retractions are logged below with previous wording struck through. To report an error, email "
    )
  );
  const errMail = el("a", "", "dave@davefriedman.co");
  errMail.href = "mailto:dave@davefriedman.co";
  clIntro.appendChild(errMail);
  clIntro.appendChild(document.createTextNode("."));
  clSec.appendChild(clIntro);

  if (!changelogEntries || !changelogEntries.length) {
    clSec.appendChild(renderEmpty("No changelog entries recorded yet."));
  } else {
    const list = el("div", "card-list");
    changelogEntries.forEach((entry, idx) => {
      const card = el("article", "card");
      const top = el("div", "card-top-line");
      const badges = el("div", "badge-row");
      badges.appendChild(el("span", "badge badge-corrected", entry.changeType || entry.category || "updated"));
      if (entry.recordId) badges.appendChild(el("span", "doc-id-pill", entry.recordId));
      top.appendChild(badges);
      top.appendChild(el("span", "date-stamp", entry.date || ""));
      card.appendChild(top);

      const hasFullDetails = Boolean(entry.summary && entry.description && entry.description !== entry.summary) || Boolean(entry.previousWording);
      const summaryRow = el("div", "changelog-summary-row");
      summaryRow.appendChild(el("p", "card-summary", entry.summary || entry.description || ""));

      if (hasFullDetails) {
        const detailId = `changelog-detail-${idx}`;
        const toggleBtn = el("button", "exp-more-btn changelog-details-btn", "Details ▾");
        toggleBtn.type = "button";
        toggleBtn.setAttribute("aria-expanded", "false");
        toggleBtn.setAttribute("aria-controls", detailId);

        const detailBox = el("div", "changelog-details-body hidden");
        detailBox.id = detailId;
        if (entry.description && entry.description !== entry.summary) {
          detailBox.appendChild(el("p", "card-summary", entry.description));
        }
        if (entry.previousWording) {
          detailBox.appendChild(el("p", "strike-old", `Previous wording: ${entry.previousWording}`));
        }
        toggleBtn.addEventListener("click", () => {
          const opening = detailBox.classList.contains("hidden");
          detailBox.classList.toggle("hidden", !opening);
          toggleBtn.setAttribute("aria-expanded", opening ? "true" : "false");
          toggleBtn.textContent = opening ? "Hide details ▴" : "Details ▾";
        });
        summaryRow.appendChild(toggleBtn);
        card.append(summaryRow, detailBox);
      } else {
        card.appendChild(summaryRow);
      }
      list.appendChild(card);
    });
    clSec.appendChild(list);
  }
  frag.appendChild(clSec);

  return frag;
}
