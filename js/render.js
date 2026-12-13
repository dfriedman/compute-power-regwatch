/**
 * XSS-safe DOM rendering helpers for all 5 views:
 * Feed, Proceedings & Dockets, Deadlines, Venue & Tariff Board, and About & Changelog.
 */

import { isLandingPageUrl, isPrimaryDocumentUrl, isPrimaryDomain, matchesRegion } from "./filters.js?v=20261213i";
import { downloadDeadlineIcs } from "./ics.js?v=20261213i";
import { appendWithGlossary } from "./glossary.js?v=20261213i";
import { renderActivityPulsePanel } from "./briefing.js?v=20261213j";
import { renderRolePlaybooksSection } from "./roles.js?v=20261213d";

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
  return null;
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
    const regB = regionBadge(ev);
    if (regB) leftMeta.appendChild(regB);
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
    if (Array.isArray(ev.secondaryDocketIds)) {
      for (const secId of ev.secondaryDocketIds) {
        if (secId === ev.docketId || !docketsById.has(secId)) continue;
        const secDocket = docketsById.get(secId);
        const secLink = el("a", "", `Also: ${secDocket.docketNumber}`);
        secLink.href = `#dockets/${encodeURIComponent(secDocket.id)}`;
        links.appendChild(secLink);
      }
    }
    links.appendChild(reviewBadge(ev, ev.sourceUrl, schema));
    const depthBadge = evidenceDepthBadge(ev);
    if (depthBadge) links.appendChild(depthBadge);
    links.appendChild(buildSourceLinkGroup(ev.sourceUrl, ev.sourceName, ev.documentId, schema));
    appendCompanionLinks(links, ev);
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

  const list = el("div", "card-list");
  for (const d of dockets) {
    const isFocused = focusDocketId && d.id === focusDocketId;
    const impactCls = d.significance === "high" ? " impact-high" : "";
    const card = el("article", `card${impactCls}${isFocused ? " highlight-target" : ""}`);
    card.id = `docket-${d.id}`;
    if (isFocused) card.setAttribute("tabindex", "-1");

    const topLine = el("div", "card-top-line");
    const badges = el("div", "badge-row");
    const regB = regionBadge(d);
    if (regB) badges.appendChild(regB);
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
    appendCompanionLinks(links, d);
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
      const regB = regionBadge(dl);
      if (regB) badges.appendChild(regB);
      badges.appendChild(agencyBadge(dl.agency, agenciesById));
      badges.appendChild(sectorIndicator(dl.sector));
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
    frag.appendChild(section);
  };

  renderGroup("Upcoming Deadlines & Dated Catalysts", upcoming, false);
  renderGroup("Completed & Closed Milestones", inactive, true);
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
  const exposureRows = Array.isArray(matrixData.exposureMatrix) ? matrixData.exposureMatrix : [];

  const eSec = el("section", "matrix-section");
  eSec.id = "exposure-matrix-section";
  eSec.appendChild(el("h2", "section-heading", "Compute Market Exposure Matrix"));
  eSec.appendChild(
    el(
      "p",
      "matrix-intro",
      "Conditional analytical framing of how tracked power and derivatives regimes transmit into compute-infrastructure CapEx, time to power, fixed costs, utilization, and post-hedge risk. Regulatory Certainty reflects the filing's legal status; Analytical Confidence reflects how directly the economic mechanism is established—not legal or investment advice."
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

  const taxStrip = el("div", "risk-taxonomy-strip");
  taxStrip.setAttribute("aria-label", "Post-hedge residual risk taxonomy");
  const taxTitle = el("span", "risk-taxonomy-title", "Post-hedge risk key:");
  taxStrip.appendChild(taxTitle);
  for (const [term, def] of RISK_TAXONOMY) {
    const item = el("span", "risk-taxonomy-item");
    item.appendChild(el("strong", "", term));
    item.appendChild(document.createTextNode(` — ${def}`));
    taxStrip.appendChild(item);
  }
  eSec.appendChild(taxStrip);

  const lensBar = el("div", "exposure-lens-bar");
  lensBar.setAttribute("role", "group");
  lensBar.setAttribute("aria-label", "Filter exposure matrix by market participant lens");

  const lensRight = el("div", "exposure-lens-right");
  const lensMeta = el("span", "exposure-lens-meta");
  const copyLinkBtn = el("button", "btn btn-outline btn-sm", "Copy view link");
  copyLinkBtn.type = "button";
  copyLinkBtn.id = "copy-exposure-link-btn";
  copyLinkBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      copyLinkBtn.textContent = "Link copied";
      setTimeout(() => {
        copyLinkBtn.textContent = "Copy view link";
      }, 1800);
    } catch {
      copyLinkBtn.textContent = window.location.hash || "#exposure";
      setTimeout(() => {
        copyLinkBtn.textContent = "Copy view link";
      }, 2000);
    }
  });
  lensRight.append(lensMeta, copyLinkBtn);

  const eWrap = el("div", "table-wrap");
  const eTable = el("table", "matrix-table exposure-table");
  const eHead = el("thead");
  const eHr = el("tr");
  for (const h of [
    "Development & Certainty",
    "Risk Owner",
    "Directional Impact",
    "Post-Hedge Risk",
    "Analysis & Counterargument",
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
    if (low === "higher" || low === "lower") return "exp-higher";
    if (low.includes("shorter")) return "exp-favorable";
    return "exp-neutral";
  };

  let activeLens = ["all", "lender", "neocloud", "derivatives"].includes(opts.activeLens)
    ? opts.activeLens
    : "all";
  const selectedRegions = Array.isArray(opts.selectedRegions) ? opts.selectedRegions : [];
  const lensButtons = [];

  const renderExposureRows = () => {
    eBody.replaceChildren();
    const matched = exposureRows.filter((r) => {
      const lensOk = activeLens === "all" || (Array.isArray(r.lenses) && r.lenses.includes(activeLens));
      const regOk = matchesRegion(r, selectedRegions);
      return lensOk && regOk;
    });
    const lensObj = LENSES.find((l) => l.id === activeLens) || LENSES[0];
    const regNote = selectedRegions.length ? ` · ${selectedRegions.join(" + ")}` : "";
    lensMeta.textContent = `Showing ${matched.length} of ${exposureRows.length} regimes${regNote}${activeLens !== "all" ? ` · ${lensObj.hint}` : ""}`;

    if (!matched.length) {
      const emptyTr = el("tr");
      const emptyTd = el("td", "date-stamp", `No exposure regimes match the current lens and jurisdiction filter (${selectedRegions.join(" + ") || "All"}).`);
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
        const regWrap = el("div", "exp-cert-line");
        regWrap.appendChild(el("span", "exp-cert-label", "Rule:"));
        regWrap.appendChild(
          el(
            "span",
            `badge ${statusBadgeClass(row.regulatoryCertaintyCategory, row.regulatoryCertainty)}`,
            row.regulatoryCertainty
          )
        );
        certStack.appendChild(regWrap);
      }
      const confVal = row.analyticalConfidence || row.confidence || "Medium";
      const confWrap = el("div", "exp-cert-line");
      confWrap.appendChild(el("span", "exp-cert-label", "Analysis:"));
      confWrap.appendChild(el("span", "badge badge-secondary", `${confVal} confidence`));
      certStack.appendChild(confWrap);
      tdDev.appendChild(certStack);
      tr.appendChild(tdDev);

      // Col 2: Risk Owner (Initial Obligor -> Ultimate Risk Bearer)
      const tdOwner = el("td");
      tdOwner.dataset.label = "Risk Owner";
      const ownerBox = el("div", "exp-owner-box");
      if (row.initialObligor) {
        const initDiv = el("div", "exp-owner-line");
        initDiv.appendChild(el("span", "exp-owner-kicker", "Initial obligor: "));
        initDiv.appendChild(document.createTextNode(row.initialObligor));
        ownerBox.appendChild(initDiv);
      }
      if (row.ultimateRiskBearer) {
        const ultDiv = el("div", "exp-owner-line exp-owner-ultimate");
        ultDiv.appendChild(el("span", "exp-owner-kicker", "Potential downstream bearer (contract-dependent): "));
        ultDiv.appendChild(document.createTextNode(row.ultimateRiskBearer));
        ownerBox.appendChild(ultDiv);
      }
      tdOwner.appendChild(ownerBox);
      tr.appendChild(tdOwner);

      // Col 3: Compact Directional Impact signals (omits empty dashes)
      const tdImpact = el("td");
      tdImpact.dataset.label = "Directional Impact";
      const sigList = el("div", "exp-signal-list");
      const dims = [
        ["Capital", row.capitalReq],
        ["Power speed", row.timeToPower],
        ["Fixed costs", row.fixedCosts],
        ["Break-even util.", row.breakEvenUtilization],
        ["Available hours", row.availableHours],
      ];
      let hasAnySig = false;
      for (const [label, val] of dims) {
        const cls = exposurePillClass(val);
        if (cls === "exp-none") continue;
        hasAnySig = true;
        const item = el("div", "exp-signal-item");
        item.appendChild(el("span", "exp-signal-dim", label));
        item.appendChild(el("span", `badge ${cls}`, val));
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

      // Col 5: Audience-Specific Analysis + Counterargument
      const tdNotes = el("td");
      tdNotes.dataset.label = "Analysis & Counterargument";
      const audienceText =
        activeLens !== "all" && row.lensAnalysis && row.lensAnalysis[activeLens]
          ? row.lensAnalysis[activeLens]
          : row.rationale;
      if (audienceText) {
        const rDiv = el("div", `exp-rationale${activeLens !== "all" ? " exp-rationale-lens" : ""}`);
        rDiv.appendChild(el("strong", "", `${lensObj.kicker}: `));
        rDiv.appendChild(document.createTextNode(audienceText));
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
  eSec.append(lensRow, eWrap);

  const crossLink = el("p", "matrix-crosslink");
  crossLink.appendChild(document.createTextNode("Need contract specifications or regional tariff & connection-fee formulas? "));
  const linkA = el("a", "", "Open Venues & Tariffs →");
  linkA.href = "#matrix";
  crossLink.appendChild(linkA);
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
  const provenanceStamp = matrixData.lastManualReview
    ? `Reviewed ${matrixData.lastManualReview}`
    : `Auto-compiled ${matrixData.autoCompiledAt || "recently"}`;

  const crossBanner = el("div", "matrix-promo-bar");
  const promoText = el("span", "", "Looking for directional market impact by Lender, Neocloud, or Derivatives lens?");
  const promoLink = el("a", "btn btn-outline btn-sm", "Open Exposure Matrix →");
  promoLink.href = "#exposure";
  crossBanner.append(promoText, promoLink);
  frag.appendChild(crossBanner);

  // Board 1: Compact 5-column Compute Derivatives Venue Board with Expandable Rows
  const cSec = el("section", "matrix-section");
  cSec.id = "venue-board-section";
  cSec.appendChild(el("h2", "section-heading", "Compute Derivatives Venue & Regulatory Status Board"));
  cSec.appendChild(
    el(
      "p",
      "matrix-intro",
      "Compact comparison of regulated compute derivative venues, distinguishing $1.00 binary event contracts from linear monthly futures. Click Details on any venue row for settlement specs, regulatory pathway, qualifications, and primary filings."
    )
  );

  const cWrap = el("div", "table-wrap");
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
  let venueIdx = 0;
  const venueRows = (matrixData.computeDerivativesMatrix || []).filter(
    (row) => isPrimaryDomain(row.sourceUrl, schema) && matchesRegion(row, selectedRegions)
  );
  if (!venueRows.length) {
    const emptyTr = el("tr");
    const emptyTd = el("td", "date-stamp");
    emptyTd.colSpan = 6;
    emptyTd.appendChild(
      document.createTextNode(
        `No active GPU compute-derivatives venues currently listed in ${selectedRegions.join(" + ") || "selected jurisdictions"}. `
      )
    );
    if (selectedRegions.includes("UK") && docketsById.has("uk-fca-ps25-1-commodity-derivatives")) {
      const fcaA = el("a", "", "See UK FCA PS25/1 (MAR 10) venue framework →");
      fcaA.href = "#dockets/uk-fca-ps25-1-commodity-derivatives";
      emptyTd.appendChild(fcaA);
    } else {
      emptyTd.appendChild(document.createTextNode("Switch Jurisdictions to All above to view US venues."));
    }
    emptyTr.appendChild(emptyTd);
    cBody.appendChild(emptyTr);
  }
  for (const row of venueRows) {
    const detailId = `venue-detail-${venueIdx}`;
    venueIdx += 1;

    const tr = el("tr", "venue-summary-row");

    const tdVenue = el("td");
    tdVenue.dataset.label = "Venue";
    tdVenue.appendChild(el("div", "venue-name", row.venue));
    if (row.nextCheckpoint && row.nextCheckpoint !== "TBD") {
      tdVenue.appendChild(el("div", "venue-checkpoint", row.nextCheckpoint));
    }
    tr.appendChild(tdVenue);

    const tdInst = el("td");
    tdInst.dataset.label = "Instrument";
    const isBinary = (row.instrumentType || "").toLowerCase().includes("binary");
    tdInst.appendChild(
      el("span", `badge ${isBinary ? "status-pending" : "status-compliance"}`, row.instrumentType || "Linear futures")
    );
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
  cTable.appendChild(cBody);
  cWrap.appendChild(cTable);
  cSec.appendChild(cWrap);
  frag.appendChild(cSec);

  // Board 2: Narrowed Power Tariffs Matrix + External Survey Links
  const pSec = el("section", "matrix-section");
  pSec.appendChild(el("h2", "section-heading", "Compute-Relevant Power & Large-Load Tariff Board"));
  const pIntro = el("p", "matrix-intro");
  pIntro.appendChild(document.createTextNode("For comprehensive US state large-load tariff coverage, see the "));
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
  const powerRows = (matrixData.powerTariffsMatrix || []).filter(
    (r) => r.trackForCompute !== false && matchesRegion(r, selectedRegions)
  );
  for (const row of powerRows) {
    const tr = el("tr");

    const tdJur = el("td");
    tdJur.dataset.label = "Jurisdiction";
    const regB = regionBadge(row);
    if (regB) {
      tdJur.appendChild(regB);
      tdJur.appendChild(document.createTextNode(" "));
    }
    tdJur.appendChild(document.createTextNode(`${row.jurisdiction} (${row.regulator})`));
    tr.appendChild(tdJur);

    const tdSt = el("td");
    tdSt.dataset.label = "Status";
    tdSt.appendChild(el("span", `badge ${statusBadgeClass(row.statusCategory, row.status)}`, row.status));
    tr.appendChild(tdSt);

    const tdDock = el("td", "docket-number");
    tdDock.dataset.label = "Docket";
    if (Array.isArray(row.docketLinks) && row.docketLinks.length) {
      const dockStack = el("div", "matrix-docket-links");
      for (const dlk of row.docketLinks) {
        if (dlk.docketId && docketsById.has(dlk.docketId)) {
          const a = el("a", "", dlk.label);
          a.href = `#dockets/${encodeURIComponent(dlk.docketId)}`;
          dockStack.appendChild(a);
        } else if (dlk.label) {
          dockStack.appendChild(el("span", "", dlk.label));
        }
      }
      tdDock.appendChild(dockStack);
    } else if (row.docketId && docketsById.has(row.docketId)) {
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
    appendCompanionLinks(linkStack, row);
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
  { onOpenGuide, onStartTour, onOpenGlossary, events, filters, onApplyMarketFilter, onLaunchRole } = {}
) {
  const frag = document.createDocumentFragment();
  frag.appendChild(el("h2", "sr-only", "About, Role Playbooks, Methodology, Source Health, and Changelog"));

  // Compact in-page jump bar so all 5 About sections are 1 click away without scrolling 3,000px
  const jumpNav = el("nav", "about-jump-bar");
  jumpNav.setAttribute("aria-label", "About page sections");
  jumpNav.appendChild(el("span", "about-jump-label", "Jump to:"));
  for (const [href, label] of [
    ["#about/roles", "Role Playbooks"],
    ["#about/sources", "Methodology & Labels"],
    ["#about/pulse", "Coverage Pulse"],
    ["#about/health", "Source Health"],
    ["#about/changelog", "Changelog"],
  ]) {
    const a = el("a", "about-jump-link", label);
    a.href = href;
    jumpNav.appendChild(a);
  }
  frag.appendChild(jumpNav);

  // Role Playbooks Grid (directly linkable via #about/roles)
  frag.appendChild(renderRolePlaybooksSection(onLaunchRole));

  const grid = el("div", "about-grid");

  // Sources & Grounding
  const methCard = el("section", "about-card");
  methCard.appendChild(el("h3", "", "Sources, Cadence & Grounding Rules"));
  methCard.appendChild(
    el(
      "p",
      "",
      "Scope: United States (federal & state), United Kingdom, Canada (Alberta, Ontario, Québec & British Columbia), and European Union (EU-wide, Ireland, Netherlands & Germany) regulatory filings. An automated GitHub Actions pipeline polls official US APIs (Federal Register for CFTC, FERC, and DOE; Regulations.gov), CFTC DCM Product Filings and CFTC RSS feeds, PJM Inside Lines, ERCOT News Releases, PUCT News Releases, ISO Newswire, official UK sources (GOV.UK Search API for DSIT & DESNZ, FCA News & Publications RSS), official Canadian sources (BC Gov News RSS alongside curated AESO, IESO, Ontario Energy, Hydro-Québec & BC Hydro filings), official EU feeds (European Commission DG Energy RSS & ESMA News RSS alongside curated CRU, ACM, EnEfG & BNetzA filings), and secondary energy-trade RSS / news feeds daily at 12:00 UTC (7:00 AM EST / 12:00 PM GMT / 1:00 PM CET). Automated summaries are drafted by Google Gemini from the collected source text (an official filing, extracted Federal Register, GOV.UK, EU, or provincial passage, RSS excerpt, or headline—not always the full linked article); always verify against the primary filing for legal or trading decisions."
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
  provCard.id = "about-sources";
  provCard.setAttribute("tabindex", "-1");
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
  rubricHead.appendChild(el("strong", "", "Evidence depth (shown separately from publisher): "));
  rubricHead.appendChild(
    document.createTextNode(
      "Full document = summarized from the full primary filing or codified rule text (describes input scope, not human verification); Extracted passage = parsed from a Federal Register filing block, abstract, or official filing table; RSS excerpt = summarized from a feed description snippet; Headline only = captured from headline/metadata only (secondary RSS/headline entries cannot auto-publish Cross-Market Bridge claims); Depth unrecorded = earlier entry recorded before depth tagging was added."
    )
  );
  provCard.appendChild(rubricHead);

  const impactHead = el("p", "");
  impactHead.style.marginTop = "0.55rem";
  impactHead.appendChild(el("strong", "", "Impact levels: "));
  impactHead.appendChild(
    document.createTextNode(
      "High = binding orders, major tariff/rate-class approvals, new reliability standards, capacity auction results, major connection-fee consultations, or active derivatives product reviews; Medium = open inquiries, model-tariff or siting guidance, stakeholder filings, or exchange notices; Low = procedural orders, early policy statements, or background milestones."
    )
  );
  provCard.appendChild(impactHead);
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
    ["feeds/us.xml", "RSS: US"],
    ["feeds/uk.xml", "RSS: UK"],
    ["feeds/ca.xml", "RSS: Canada"],
    ["feeds/eu.xml", "RSS: EU"],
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
