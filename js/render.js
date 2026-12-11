/**
 * XSS-safe DOM rendering helpers for all 5 views:
 * Feed, Proceedings & Dockets, Deadlines, Venue & Tariff Board, and About & Changelog.
 */

import { isLandingPageUrl, isPrimaryDocumentUrl, isPrimaryDomain } from "./filters.js";
import { downloadDeadlineIcs } from "./ics.js";
import { appendWithGlossary } from "./glossary.js";
import { renderActivityPulsePanel } from "./briefing.js";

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

function sectorIndicator(sector) {
  const wrap = el("span", "sector-indicator");
  wrap.appendChild(el("span", `sector-dot sector-dot-${sector === "compute" ? "compute" : "power"}`));
  wrap.appendChild(document.createTextNode(sector === "compute" ? "Compute Derivatives" : "Power Markets"));
  return wrap;
}

/**
 * Evidence-based source provenance badge (replaces redundant Automated vs. AI summary labels;
 * sitewide banner & footer disclose that summaries are AI-drafted).
 */
export function reviewBadge(record, url = "", schema = null) {
  const targetUrl = url || (record && (record.sourceUrl || record.primaryUrl)) || "";
  if (record && record.reviewStatus === "verified") {
    const parts = ["Verified"];
    if (record.verifiedBy) parts.push(record.verifiedBy);
    if (record.verifiedAt) parts.push(record.verifiedAt);
    return el("span", "badge badge-verified", parts.join(" · "));
  }
  if (targetUrl && isPrimaryDocumentUrl(targetUrl, schema)) {
    const b = el("span", "badge badge-primary-doc", "Primary filing");
    b.title = "Links directly to an official regulator, Federal Register, or exchange document. Summary drafted by AI; verify against the linked source.";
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

    // Left editorial rail: date, agency, event type
    const rail = el("div", "wire-rail");
    rail.appendChild(el("span", "wire-date", ev.publishedDate));
    rail.appendChild(agencyBadge(ev.agency, options.agenciesById));
    rail.appendChild(el("span", "wire-type", ev.eventType));
    grid.appendChild(rail);

    // Right editorial body
    const body = el("div", "wire-body");

    const topLine = el("div", "card-top-line");
    const leftMeta = el("div", "badge-row");
    leftMeta.appendChild(sectorIndicator(ev.sector));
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
      if (ev.whyItMatters) {
        leadP.appendChild(el("span", "callout-label", "Why it matters:"));
      }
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
    links.appendChild(reviewBadge(ev, ev.sourceUrl, schema));
    links.appendChild(buildSourceLinkGroup(ev.sourceUrl, ev.sourceName, ev.documentId, schema));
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

function docketStageIndex(statusText) {
  const low = (statusText || "").toLowerCase();
  if (
    low.includes("live") ||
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

function renderDocketStepper(statusText) {
  const activeIdx = docketStageIndex(statusText);
  const track = el("div", "docket-stepper");
  track.setAttribute("role", "group");
  track.setAttribute(
    "aria-label",
    `Proceeding stage: ${DOCKET_STAGES[activeIdx]} (step ${activeIdx + 1} of ${DOCKET_STAGES.length})`
  );
  DOCKET_STAGES.forEach((label, idx) => {
    const cls = idx < activeIdx ? "docket-step is-done" : idx === activeIdx ? "docket-step is-current" : "docket-step";
    const step = el("div", cls);
    step.appendChild(el("span", "docket-step-dot"));
    step.appendChild(el("span", "docket-step-label", label));
    track.appendChild(step);
  });
  return track;
}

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
  for (const ev of events) {
    if (!ev.docketId) continue;
    if (!eventsByDocket.has(ev.docketId)) eventsByDocket.set(ev.docketId, []);
    eventsByDocket.get(ev.docketId).push(ev);
  }

  const list = el("div", "card-list");
  for (const d of dockets) {
    const isFocused = focusDocketId && d.id === focusDocketId;
    const impactCls = d.significance === "high" ? " impact-high" : "";
    const card = el("article", `card${impactCls}${isFocused ? " highlight-target" : ""}`);
    card.id = `docket-${d.id}`;
    if (isFocused) card.setAttribute("tabindex", "-1");

    const topLine = el("div", "card-top-line");
    const badges = el("div", "badge-row");
    badges.appendChild(agencyBadge(d.agency, agenciesById));
    badges.appendChild(sectorIndicator(d.sector));
    if (d.crossMarket) badges.appendChild(el("span", "badge badge-bridge", "Cross-Market Bridge"));
    // R1-6: Docket status badge uses statusBadgeClass
    badges.appendChild(el("span", `badge ${statusBadgeClass(null, d.status)}`, d.status));
    topLine.appendChild(badges);
    topLine.appendChild(el("span", "docket-number", `${d.docketNumber} · ${d.jurisdiction}`));
    card.appendChild(topLine);

    const docketSeen = new Set();
    card.appendChild(el("h3", "card-title", d.title));
    card.appendChild(renderDocketStepper(d.status));
    const docketSummary = el("p", "card-summary");
    appendWithGlossary(docketSummary, d.summary, docketSeen);
    card.appendChild(docketSummary);

    if (d.crossMarketNote) {
      const callout = el("div", "callout-box bridge-callout");
      callout.appendChild(el("span", "callout-label", "Compute ↔ Power Link:"));
      appendWithGlossary(callout, d.crossMarketNote, docketSeen);
      card.appendChild(callout);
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
      if (relRow.childElementCount > 1) card.appendChild(relRow);
    }

    const noteEl = renderAnalystNote(d);
    if (noteEl) card.appendChild(noteEl);

    const linkedEvents = (eventsByDocket.get(d.id) || []).sort((a, b) =>
      b.publishedDate.localeCompare(a.publishedDate)
    );
    if (linkedEvents.length) {
      const timeline = el("div", "timeline");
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
      card.appendChild(timeline);
    }

    const footer = el("div", "card-footer");
    const followLinks = el("div", "card-links");
    followLinks.appendChild(el("span", "date-stamp", "Follow this docket:"));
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
    footer.appendChild(links);

    card.appendChild(footer);
    list.appendChild(card);
  }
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

/**
 * View 3: Deadlines Calendar
 */
export function renderDeadlinesView(deadlines, docketsById, schema, agenciesById) {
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

  const renderGroup = (headingText, items, isPastGroup) => {
    if (!items.length) return;
    const section = el("section", "matrix-section");
    section.appendChild(el("h3", "section-heading", `${headingText} (${items.length})`));
    const list = el("div", "card-list");

    for (const dl of items) {
      const card = el("article", "card deadline-card");
      const left = el("div");

      const badges = el("div", "badge-row");
      badges.appendChild(agencyBadge(dl.agency, agenciesById));
      badges.appendChild(sectorIndicator(dl.sector));
      badges.appendChild(el("span", "badge status-exploratory", dl.deadlineType));

      const diff = daysUntil(dl.date);
      const certainty = dl.dateCertainty || "hard";
      const isSoft = certainty === "target" || certainty === "estimated";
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
        pillText = `${dl.date} · Extended`;
      } else if (isPastGroup || dl.status === "passed" || diff < 0) {
        pillClass = "countdown-passed";
        pillText = `${dl.date} · Passed`;
      } else if (isSoft) {
        pillClass = "countdown-soft";
        pillText = `~${dl.date} · ${certainty}`;
      } else {
        pillClass = diff <= 14 ? "countdown-hard-soon" : "countdown-hard-upcoming";
        pillText = diff === 0 ? `${dl.date} · Today (hard)` : `${dl.date} · in ${diff}d`;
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
      links.appendChild(reviewBadge(dl, dl.sourceUrl, schema));
      links.appendChild(buildSourceLinkGroup(dl.sourceUrl, dl.sourceName, dl.documentId, schema));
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
    frag.appendChild(section);
  };

  renderGroup("Upcoming Deadlines & Dated Catalysts", upcoming, false);
  renderGroup("Completed & Closed Milestones", inactive, true);
  return frag;
}

/**
 * View 4: Compute Venue & Benchmark Status Board + Narrowed Power Tariff Board
 */
export function renderMatrixView(matrixData, docketsById, schema) {
  const frag = document.createDocumentFragment();
  frag.appendChild(el("h2", "sr-only", "Compute Venue Status Board and Power Tariff Board"));

  const provenanceStamp = matrixData.lastManualReview
    ? `Reviewed ${matrixData.lastManualReview}`
    : `Auto-compiled ${matrixData.autoCompiledAt || "recently"}`;

  // Board 1: Compute Venue & Benchmark Status Board (R0-6: only rows on primaryDomains)
  const cSec = el("section", "matrix-section");
  cSec.appendChild(el("h3", "section-heading", "US Compute Derivatives Venue & Benchmark Status Board"));
  cSec.appendChild(
    el(
      "p",
      "matrix-intro",
      `One row per tracked contract or benchmark backed by a primary filing or exchange notice (${provenanceStamp}). Venues without a primary-domain source stay in the review queue.`
    )
  );

  const cWrap = el("div", "table-wrap");
  const cTable = el("table", "matrix-table");
  const cHead = el("thead");
  const cHr = el("tr");
  for (const h of [
    "Venue",
    "Instrument & Payoff",
    "Contract Unit",
    "Product & Benchmark",
    "Pathway & Status",
    "Next Checkpoint",
    "Notes",
    "Source",
  ]) {
    cHr.appendChild(el("th", "", h));
  }
  cHead.appendChild(cHr);
  cTable.appendChild(cHead);

  const cBody = el("tbody");
  for (const row of matrixData.computeDerivativesMatrix || []) {
    if (!isPrimaryDomain(row.sourceUrl, schema)) continue;
    const tr = el("tr");

    const tdVenue = el("td", "", row.venue);
    tdVenue.dataset.label = "Venue";
    tr.appendChild(tdVenue);

    const tdInst = el("td");
    tdInst.dataset.label = "Instrument & Payoff";
    const isBinary = (row.instrumentType || "").toLowerCase().includes("binary");
    tdInst.appendChild(
      el("span", `badge ${isBinary ? "status-pending" : "status-compliance"}`, row.instrumentType || "Futures")
    );
    tr.appendChild(tdInst);

    const tdUnit = el("td", "date-stamp", row.contractUnit || "—");
    tdUnit.dataset.label = "Contract Unit";
    tr.appendChild(tdUnit);

    const tdProd = el("td", "", `${row.product} · ${row.benchmark} (${row.settlement})`);
    tdProd.dataset.label = "Product & Benchmark";
    tr.appendChild(tdProd);

    const tdStatus = el("td");
    tdStatus.dataset.label = "Pathway & Status";
    tdStatus.appendChild(el("span", `badge ${statusBadgeClass(row.statusCategory, row.status)}`, row.status));
    if (row.pathway) {
      const pDiv = el("div", "date-stamp", row.pathway);
      pDiv.style.marginTop = "0.28rem";
      pDiv.style.whiteSpace = "normal";
      tdStatus.appendChild(pDiv);
    }
    tr.appendChild(tdStatus);

    const tdNext = el("td", "date-stamp", row.nextCheckpoint || "TBD");
    tdNext.dataset.label = "Next Checkpoint";
    tr.appendChild(tdNext);

    const tdNotes = el("td");
    tdNotes.dataset.label = "Notes";
    if (row.notes) tdNotes.appendChild(el("div", "", row.notes));
    tr.appendChild(tdNotes);

    const tdSrc = el("td");
    tdSrc.dataset.label = "Source";
    const linkStack = el("div", "card-links");
    if (row.docketId && docketsById.has(row.docketId)) {
      const a = el("a", "", "Docket");
      a.href = `#dockets/${encodeURIComponent(row.docketId)}`;
      linkStack.appendChild(a);
    }
    linkStack.appendChild(reviewBadge(row, row.sourceUrl, schema));
    linkStack.appendChild(buildSourceLinkGroup(row.sourceUrl, row.sourceName, row.documentId, schema));
    tdSrc.appendChild(linkStack);
    tr.appendChild(tdSrc);

    cBody.appendChild(tr);
  }
  cTable.appendChild(cBody);
  cWrap.appendChild(cTable);
  cSec.appendChild(cWrap);
  frag.appendChild(cSec);

  // Board 2: Compute Market Exposure Matrix (with Lender / Neocloud / Derivatives role lenses)
  const exposureRows = Array.isArray(matrixData.exposureMatrix) ? matrixData.exposureMatrix : [];
  if (exposureRows.length) {
    const eSec = el("section", "matrix-section");
    eSec.id = "exposure-matrix-section";
    eSec.appendChild(el("h3", "section-heading", "Compute Market Exposure Matrix"));
    eSec.appendChild(
      el(
        "p",
        "matrix-intro",
        "Directional assessment of how tracked regulatory regimes affect compute-infrastructure CapEx, time to power, fixed costs, utilization, and hedge basis risk. Conditional analytical framing—not legal advice or outcomes established by the filings."
      )
    );

    const LENSES = [
      { id: "all", label: "All Exposures", hint: "Full cross-market view" },
      { id: "lender", label: "Lender / Project Finance", hint: "Fixed costs, CapEx & failure-to-energize" },
      { id: "neocloud", label: "Neocloud / Operator", hint: "Time to power, utilization & curtailment" },
      { id: "derivatives", label: "Derivatives / Exchange", hint: "Hedge basis risk & pricing benchmarks" },
    ];

    const lensBar = el("div", "exposure-lens-bar");
    lensBar.setAttribute("role", "group");
    lensBar.setAttribute("aria-label", "Filter exposure matrix by market participant lens");

    const lensMeta = el("span", "exposure-lens-meta");
    const eWrap = el("div", "table-wrap");
    const eTable = el("table", "matrix-table exposure-table");
    const eHead = el("thead");
    const eHr = el("tr");
    for (const h of [
      "Development",
      "Capital Req.",
      "Time to Power",
      "Fixed Costs",
      "Utilization Risk",
      "Hedge Basis Risk",
      "Confidence",
      "Mechanism & Counterargument",
    ]) {
      eHr.appendChild(el("th", "", h));
    }
    eHead.appendChild(eHr);
    eTable.appendChild(eHead);
    const eBody = el("tbody");
    eTable.appendChild(eBody);
    eWrap.appendChild(eTable);

    const exposurePillClass = (val) => {
      const low = (val || "").toLowerCase();
      if (!low || low === "—") return "exp-none";
      if (low === "higher") return "exp-higher";
      if (low.includes("shorter")) return "exp-favorable";
      return "exp-neutral";
    };

    let activeLens = "all";
    const lensButtons = [];

    const renderExposureRows = () => {
      eBody.replaceChildren();
      const matched = exposureRows.filter(
        (r) => activeLens === "all" || (Array.isArray(r.lenses) && r.lenses.includes(activeLens))
      );
      const lensObj = LENSES.find((l) => l.id === activeLens);
      lensMeta.textContent = `Showing ${matched.length} of ${exposureRows.length} regulatory regimes${lensObj && activeLens !== "all" ? ` · ${lensObj.hint}` : ""}`;

      for (const row of matched) {
        const tr = el("tr");

        const tdDev = el("td");
        tdDev.dataset.label = "Development";
        if (row.docketId && docketsById.has(row.docketId)) {
          const a = el("a", "", row.development);
          a.href = `#dockets/${encodeURIComponent(row.docketId)}`;
          tdDev.appendChild(a);
        } else {
          tdDev.textContent = row.development;
        }
        tr.appendChild(tdDev);

        const dims = [
          ["Capital Req.", row.capitalReq],
          ["Time to Power", row.timeToPower],
          ["Fixed Costs", row.fixedCosts],
          ["Utilization Risk", row.utilizationRisk],
          ["Hedge Basis Risk", row.hedgeBasisRisk],
        ];
        for (const [label, val] of dims) {
          const td = el("td");
          td.dataset.label = label;
          const cls = exposurePillClass(val);
          if (cls === "exp-none") {
            td.appendChild(el("span", "exp-dash", "—"));
          } else {
            td.appendChild(el("span", `badge ${cls}`, val));
          }
          tr.appendChild(td);
        }

        const tdConf = el("td");
        tdConf.dataset.label = "Confidence";
        tdConf.appendChild(el("span", "badge badge-secondary", row.confidence || "Medium"));
        tr.appendChild(tdConf);

        const tdNotes = el("td");
        tdNotes.dataset.label = "Mechanism & Counterargument";
        if (row.rationale) {
          const rDiv = el("div", "exp-rationale");
          rDiv.appendChild(el("strong", "", "Mechanism: "));
          rDiv.appendChild(document.createTextNode(row.rationale));
          tdNotes.appendChild(rDiv);
        }
        if (row.counterargument) {
          const cDiv = el("div", "exp-counter");
          cDiv.appendChild(el("strong", "", "Counterargument: "));
          cDiv.appendChild(document.createTextNode(row.counterargument));
          tdNotes.appendChild(cDiv);
        }
        tr.appendChild(tdNotes);

        eBody.appendChild(tr);
      }
    };

    for (const lens of LENSES) {
      const btn = el("button", `chip exposure-lens-btn${lens.id === "all" ? " active" : ""}`, lens.label);
      btn.type = "button";
      btn.dataset.lensId = lens.id;
      btn.setAttribute("aria-pressed", lens.id === "all" ? "true" : "false");
      btn.title = lens.hint;
      btn.addEventListener("click", () => {
        activeLens = lens.id;
        for (const b of lensButtons) {
          const isAct = b.dataset.lensId === activeLens;
          b.classList.toggle("active", isAct);
          b.setAttribute("aria-pressed", isAct ? "true" : "false");
        }
        renderExposureRows();
      });
      lensButtons.push(btn);
      lensBar.appendChild(btn);
    }

    const lensRow = el("div", "exposure-lens-row");
    lensRow.append(lensBar, lensMeta);
    eSec.append(lensRow, eWrap);
    renderExposureRows();
    frag.appendChild(eSec);
  }

  // Board 3: Narrowed Power Tariffs Matrix + External Survey Links
  const pSec = el("section", "matrix-section");
  pSec.appendChild(el("h3", "section-heading", "Compute-Relevant Power & Large-Load Tariff Board"));
  const pIntro = el("p", "matrix-intro");
  pIntro.appendChild(document.createTextNode("For comprehensive state large-load tariff coverage, see the "));
  pIntro.appendChild(
    safeExternalLink("https://sepapower.org/large-load-tariffs-database/what-is-a-large-load-tariff/", "SEPA/NCCETC DELTa database")
  );
  pIntro.appendChild(document.createTextNode(", the "));
  pIntro.appendChild(
    safeExternalLink("https://www.steptoe.com/en/data-center-regulation-tracker.html", "Steptoe Data Center Regulation Tracker")
  );
  pIntro.appendChild(document.createTextNode(" and the "));
  pIntro.appendChild(
    safeExternalLink(
      "https://www.gtlaw.com/ar/general/large-load-data-center-electric-cost-allocation-tariffs-50-state-survey",
      "Greenberg Traurig 50-state survey"
    )
  );
  pIntro.appendChild(document.createTextNode(`. Below are proceedings tracked specifically for compute impact (${provenanceStamp}).`));
  pSec.appendChild(pIntro);

  const pWrap = el("div", "table-wrap");
  const pTable = el("table", "matrix-table");
  const pHead = el("thead");
  const pHr = el("tr");
  for (const h of ["Jurisdiction", "Status", "Docket", "Last Change", "Threshold", "Financial Security / Minimum Demand", "Interconnection / Co-Location", "Source"]) {
    pHr.appendChild(el("th", "", h));
  }
  pHead.appendChild(pHr);
  pTable.appendChild(pHead);

  const pBody = el("tbody");
  const powerRows = (matrixData.powerTariffsMatrix || []).filter((r) => r.trackForCompute !== false);
  for (const row of powerRows) {
    const tr = el("tr");

    const tdJur = el("td", "", `${row.jurisdiction} (${row.regulator})`);
    tdJur.dataset.label = "Jurisdiction";
    tr.appendChild(tdJur);

    const tdSt = el("td");
    tdSt.dataset.label = "Status";
    tdSt.appendChild(el("span", `badge ${statusBadgeClass(row.statusCategory, row.status)}`, row.status));
    tr.appendChild(tdSt);

    const tdDock = el("td", "docket-number");
    tdDock.dataset.label = "Docket";
    if (row.docketId && docketsById.has(row.docketId)) {
      const a = el("a", "", row.docket);
      a.href = `#dockets/${encodeURIComponent(row.docketId)}`;
      tdDock.appendChild(a);
    } else {
      tdDock.textContent = row.docket;
    }
    tr.appendChild(tdDock);

    const tdChg = el("td", "date-stamp", row.lastChange || "—");
    tdChg.dataset.label = "Last Change";
    tr.appendChild(tdChg);

    const tdMw = el("td", "", row.thresholdMw);
    tdMw.dataset.label = "Threshold";
    tr.appendChild(tdMw);

    const tdMin = el("td", "", row.minimumDemand);
    tdMin.dataset.label = "Security / Min. Demand";
    tr.appendChild(tdMin);

    const tdCur = el("td", "", row.curtailmentColocation);
    tdCur.dataset.label = "Interconnection / Co-Location";
    tr.appendChild(tdCur);

    const tdSrc = el("td");
    tdSrc.dataset.label = "Source";
    const linkStack = el("div", "card-links");
    linkStack.appendChild(reviewBadge(row, row.sourceUrl, schema));
    linkStack.appendChild(buildSourceLinkGroup(row.sourceUrl, row.sourceName, row.documentId, schema));
    tdSrc.appendChild(linkStack);
    tr.appendChild(tdSrc);

    pBody.appendChild(tr);
  }
  pTable.appendChild(pBody);
  pWrap.appendChild(pTable);
  pSec.appendChild(pWrap);
  frag.appendChild(pSec);

  return frag;
}

/**
 * View 5: About, Methodology, Source Health (from status.json), Data & API, and Public Changelog
 * R0-8: Bio card hidden until Dave supplies text (zero public TODO strings).
 */
export function renderAboutView(
  statusData,
  changelogEntries,
  { onOpenGuide, onStartTour, onOpenGlossary, events, filters, onApplyMarketFilter } = {}
) {
  const frag = document.createDocumentFragment();
  frag.appendChild(el("h2", "sr-only", "About, Methodology, Source Health, and Changelog"));

  const grid = el("div", "about-grid");

  // Sources & Grounding
  const methCard = el("section", "about-card");
  methCard.appendChild(el("h3", "", "Sources, Cadence & Grounding Rules"));
  methCard.appendChild(
    el(
      "p",
      "",
      "An automated GitHub Actions pipeline polls official federal APIs (Federal Register for CFTC, FERC, and DOE; Regulations.gov), CFTC DCM Product Filings and CFTC RSS feeds, PJM Inside Lines, ERCOT News Releases, PUCT News Releases, ISO Newswire, and secondary news searches daily at 12:00 UTC (7:00 AM EST / 8:00 AM EDT). Summaries are drafted automatically by Google Gemini from the linked source documents; always check the primary filing for legal or trading decisions."
    )
  );
  methCard.appendChild(
    el(
      "p",
      "",
      "Grounding rule: URLs, titles, and published dates come strictly from collectors—never generated by Gemini. Deadline dates extracted by the LLM are capped at 'estimated' and discarded unless the exact calendar date appears verbatim in the source text."
    )
  );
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

  if (typeof onOpenGuide === "function" || typeof onStartTour === "function" || typeof onOpenGlossary === "function") {
    const guideRow = el("div", "about-guide-actions");
    if (typeof onOpenGuide === "function") {
      const openBtn = el("button", "btn btn-outline btn-sm", "Open Quick Guide");
      openBtn.type = "button";
      openBtn.addEventListener("click", () => onOpenGuide());
      guideRow.appendChild(openBtn);
    }
    if (typeof onStartTour === "function") {
      const tourBtn = el("button", "btn btn-primary btn-sm", "Take 60-sec tour");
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
  provCard.appendChild(el("h3", "", "Source Provenance & Impact Rubric"));
  const ul = el("ul", "takeaways-list");
  const p1 = el("li");
  p1.appendChild(el("span", "badge badge-primary-doc", "Primary filing"));
  p1.appendChild(
    document.createTextNode(" — Links directly to an official regulator, Federal Register, or exchange document (included in 'Primary only').")
  );
  const p2 = el("li");
  p2.appendChild(el("span", "badge badge-portal-pending", "Official portal · doc pending"));
  p2.appendChild(
    document.createTextNode(" — Links to an official agency portal while a direct document URL is pending (excluded from 'Primary only').")
  );
  const p3 = el("li");
  p3.appendChild(el("span", "badge badge-secondary", "Secondary coverage"));
  p3.appendChild(
    document.createTextNode(" — Law-firm alert or energy/finance trade press rather than an official agency or exchange filing.")
  );
  ul.append(p1, p2, p3);
  provCard.appendChild(ul);

  const rubricHead = el("p", "");
  rubricHead.style.marginTop = "0.75rem";
  rubricHead.appendChild(el("strong", "", "Impact levels: "));
  rubricHead.appendChild(
    document.createTextNode(
      "High = binding orders, major tariff/rate-class approvals, new federal reliability standards, capacity auction results, or active CFTC product reviews; Medium = open investigations, model-tariff guidance, stakeholder filings, or exchange notices; Low = procedural orders, early policy statements, or background milestones."
    )
  );
  provCard.appendChild(rubricHead);
  grid.appendChild(provCard);

  // Data & API
  const apiCard = el("section", "about-card");
  apiCard.appendChild(el("h3", "", "Data & API"));
  apiCard.appendChild(el("p", "", "All underlying datasets, schema enums, RSS feeds, and ICS calendars are publicly accessible:"));
  const links = el("div", "card-links");
  for (const [href, label] of [
    ["data/dockets.json", "dockets.json"],
    ["data/events.json", "events.json"],
    ["data/deadlines.json", "deadlines.json"],
    ["data/matrix.json", "matrix.json"],
    ["data/schema.json", "schema.json"],
    ["data/status.json", "status.json"],
    ["data/changelog.json", "changelog.json"],
    ["feeds/all.xml", "RSS: All"],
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
  apiCard.appendChild(links);
  grid.appendChild(apiCard);

  frag.appendChild(grid);

  // Coverage Distribution / Activity Pulse (moved from homepage to About to keep Feed tight)
  if (Array.isArray(events) && events.length) {
    const pulseWrap = el("div", "about-pulse-wrap");
    pulseWrap.appendChild(renderActivityPulsePanel(events, filters, onApplyMarketFilter));
    frag.appendChild(pulseWrap);
  }

  // Source Health Table (read from status.json per R0-1)
  const healthSec = el("section", "matrix-section");
  healthSec.appendChild(el("h3", "section-heading", "Collector Source Health"));
  const health = (statusData && statusData.collectorHealth) || {};
  const healthKeys = Object.keys(health);
  if (!healthKeys.length) {
    healthSec.appendChild(
      el("p", "matrix-intro", "No live automated pipeline run has been recorded yet. Collector status will populate after the first GitHub Actions run.")
    );
  } else {
    const hWrap = el("div", "table-wrap");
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

  // Corrections Policy & Public Changelog
  const clSec = el("section", "matrix-section");
  clSec.id = "changelog";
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
    for (const entry of changelogEntries) {
      const card = el("article", "card");
      const top = el("div", "card-top-line");
      const badges = el("div", "badge-row");
      badges.appendChild(el("span", "badge badge-corrected", entry.changeType || "updated"));
      badges.appendChild(el("span", "doc-id-pill", entry.recordId || ""));
      top.appendChild(badges);
      top.appendChild(el("span", "date-stamp", entry.date || ""));
      card.appendChild(top);
      card.appendChild(el("p", "card-summary", entry.description || ""));
      if (entry.previousWording) {
        card.appendChild(el("p", "strike-old", `Previous wording: ${entry.previousWording}`));
      }
      list.appendChild(card);
    }
    clSec.appendChild(list);
  }
  frag.appendChild(clSec);

  return frag;
}
