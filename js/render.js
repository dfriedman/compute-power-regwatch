/**
 * XSS-safe DOM rendering helpers for all 4 views (Feed, Dockets, Deadlines, Matrix).
 */

import { downloadDeadlineIcs } from "./ics.js";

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

function sectorBadge(sector) {
  return el(
    "span",
    `badge ${sector === "compute" ? "badge-compute" : "badge-power"}`,
    sector === "compute" ? "Compute Derivatives" : "Power Markets"
  );
}

function impactBadge(level) {
  const label = level === "high" ? "High Impact" : level === "medium" ? "Medium Impact" : "Low Impact";
  return el("span", `badge badge-${level || "low"}`, label);
}

function reviewBadge(status) {
  if (status === "verified") return el("span", "badge badge-verified", "Verified");
  return el("span", "badge badge-ai", "AI Summary");
}

function renderEmpty(message) {
  const box = el("div", "empty-state");
  box.appendChild(el("p", "", message));
  return box;
}

export function renderFeedView(events, docketsById) {
  if (!events.length) {
    return renderEmpty("No regulatory events match the current filters. Try clearing your search or widening filters.");
  }

  const list = el("div", "card-list");
  for (const ev of events) {
    const card = el("article", "card");

    const metaRow = el("div", "card-meta-row");
    const badges = el("div", "badge-row");
    badges.appendChild(el("span", "badge badge-agency", ev.agency));
    badges.appendChild(sectorBadge(ev.sector));
    if (ev.crossMarket) badges.appendChild(el("span", "badge badge-bridge", "Cross-Market Bridge"));
    badges.appendChild(impactBadge(ev.impact));
    badges.appendChild(reviewBadge(ev.reviewStatus));

    metaRow.appendChild(badges);
    metaRow.appendChild(el("span", "date-stamp", `${ev.publishedDate} · ${ev.eventType}`));
    card.appendChild(metaRow);

    card.appendChild(el("h2", "card-title", ev.title));
    card.appendChild(el("p", "card-summary", ev.summary));

    if (Array.isArray(ev.keyTakeaways) && ev.keyTakeaways.length) {
      const ul = el("ul", "takeaways-list");
      for (const item of ev.keyTakeaways) {
        ul.appendChild(el("li", "", item));
      }
      card.appendChild(ul);
    }

    if (ev.whyItMatters) {
      const callout = el("div", `callout-box${ev.crossMarket ? " bridge-callout" : ""}`);
      callout.appendChild(el("span", "callout-label", "Why It Matters:"));
      callout.appendChild(document.createTextNode(ev.whyItMatters));
      card.appendChild(callout);
    }

    const footer = el("div", "card-footer");
    const tagsWrap = el("div", "tag-list");
    for (const tag of ev.tags || []) {
      tagsWrap.appendChild(el("span", "tag", `#${tag}`));
    }
    footer.appendChild(tagsWrap);

    const links = el("div", "card-links");
    if (ev.docketId && docketsById.has(ev.docketId)) {
      const docket = docketsById.get(ev.docketId);
      const dLink = el("a", "", `Docket: ${docket.docketNumber}`);
      dLink.href = `#dockets/${encodeURIComponent(docket.id)}`;
      links.appendChild(dLink);
    }
    links.appendChild(safeExternalLink(ev.sourceUrl, `Primary Source (${ev.sourceName}) ↗`));
    footer.appendChild(links);

    card.appendChild(footer);
    list.appendChild(card);
  }
  return list;
}

export function renderDocketsView(dockets, events, focusDocketId = null) {
  if (!dockets.length) {
    return renderEmpty("No proceedings match the current filters.");
  }

  const eventsByDocket = new Map();
  for (const ev of events) {
    if (!ev.docketId) continue;
    if (!eventsByDocket.has(ev.docketId)) eventsByDocket.set(ev.docketId, []);
    eventsByDocket.get(ev.docketId).push(ev);
  }

  const list = el("div", "card-list");
  for (const d of dockets) {
    const isFocused = focusDocketId && d.id === focusDocketId;
    const card = el("article", `card${isFocused ? " highlight-target" : ""}`);
    card.id = `docket-${d.id}`;

    const metaRow = el("div", "card-meta-row");
    const badges = el("div", "badge-row");
    badges.appendChild(el("span", "badge badge-agency", d.agency));
    badges.appendChild(sectorBadge(d.sector));
    if (d.crossMarket) badges.appendChild(el("span", "badge badge-bridge", "Cross-Market Bridge"));
    badges.appendChild(el("span", "badge badge-low", d.status));
    metaRow.appendChild(badges);
    metaRow.appendChild(el("span", "docket-number", `${d.docketNumber} · ${d.jurisdiction}`));
    card.appendChild(metaRow);

    card.appendChild(el("h2", "card-title", d.title));
    card.appendChild(el("p", "card-summary", d.summary));

    if (d.crossMarketNote) {
      const callout = el("div", "callout-box bridge-callout");
      callout.appendChild(el("span", "callout-label", "Compute ↔ Power Link:"));
      callout.appendChild(document.createTextNode(d.crossMarketNote));
      card.appendChild(callout);
    }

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
        item.appendChild(safeExternalLink(ev.sourceUrl, `${ev.sourceName} ↗`));
        timeline.appendChild(item);
      }
      card.appendChild(timeline);
    }

    const footer = el("div", "card-footer");
    const tagsWrap = el("div", "tag-list");
    for (const tag of d.tags || []) {
      tagsWrap.appendChild(el("span", "tag", `#${tag}`));
    }
    footer.appendChild(tagsWrap);

    const links = el("div", "card-links");
    links.appendChild(el("span", "date-stamp", `Updated ${d.lastUpdated}`));
    links.appendChild(safeExternalLink(d.primaryUrl, "Official Docket / Primary Filing ↗"));
    footer.appendChild(links);

    card.appendChild(footer);
    list.appendChild(card);
  }
  return list;
}

function daysUntil(dateStr) {
  const today = new Date();
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const [y, m, d] = dateStr.split("-").map(Number);
  const targetUtc = Date.UTC(y, m - 1, d);
  return Math.round((targetUtc - todayUtc) / 86400000);
}

export function renderDeadlinesView(deadlines, docketsById) {
  if (!deadlines.length) {
    return renderEmpty("No deadlines match the current filters.");
  }

  const wrap = el("div");
  const upcoming = deadlines
    .filter((d) => d.status === "upcoming" && daysUntil(d.date) >= 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const passed = deadlines
    .filter((d) => d.status !== "upcoming" || daysUntil(d.date) < 0)
    .sort((a, b) => b.date.localeCompare(a.date));

  const renderGroup = (headingText, items, isPast) => {
    if (!items.length) return;
    const section = el("section", "matrix-section");
    section.appendChild(el("h2", "section-heading", `${headingText} (${items.length})`));
    const list = el("div", "card-list");

    for (const dl of items) {
      const card = el("article", "card deadline-card");
      const left = el("div");

      const badges = el("div", "badge-row");
      badges.appendChild(el("span", "badge badge-agency", dl.agency));
      badges.appendChild(sectorBadge(dl.sector));
      badges.appendChild(el("span", "badge badge-low", dl.deadlineType));

      const diff = daysUntil(dl.date);
      const countdownClass = isPast
        ? "countdown-passed"
        : diff <= 21
          ? "countdown-soon"
          : "countdown-upcoming";
      const countdownText = isPast
        ? `${dl.date} (Passed)`
        : diff === 0
          ? `${dl.date} · Today`
          : `${dl.date} · in ${diff}d`;
      badges.appendChild(el("span", `deadline-countdown ${countdownClass}`, countdownText));

      left.appendChild(badges);
      const titleEl = el("h3", "card-title", dl.title);
      titleEl.style.marginTop = "0.5rem";
      left.appendChild(titleEl);
      if (dl.notes) left.appendChild(el("p", "card-summary", dl.notes));

      const links = el("div", "card-links");
      if (dl.docketId && docketsById.has(dl.docketId)) {
        const dLink = el("a", "", `View Docket: ${docketsById.get(dl.docketId).docketNumber}`);
        dLink.href = `#dockets/${encodeURIComponent(dl.docketId)}`;
        links.appendChild(dLink);
      }
      links.appendChild(safeExternalLink(dl.sourceUrl, "Primary Source ↗"));
      left.appendChild(links);

      const right = el("div");
      const icsBtn = el("button", "btn btn-outline", "+ Add to Calendar (.ics)");
      icsBtn.type = "button";
      icsBtn.addEventListener("click", () => downloadDeadlineIcs(dl));
      right.appendChild(icsBtn);

      card.appendChild(left);
      card.appendChild(right);
      list.appendChild(card);
    }

    section.appendChild(list);
    wrap.appendChild(section);
  };

  renderGroup("Upcoming Deadlines & Regulatory Milestones", upcoming, false);
  renderGroup("Recent Passed Deadlines", passed, true);
  return wrap;
}

export function renderMatrixView(matrixData, docketsById) {
  const wrap = el("div");

  // Table 1: Compute Derivatives Landscape
  const computeSec = el("section", "matrix-section");
  computeSec.appendChild(el("h2", "section-heading", "US Compute Derivatives & Benchmark Regulatory Status"));
  computeSec.appendChild(
    el(
      "p",
      "matrix-intro",
      `Side-by-side status of CFTC-regulated venues, GPU rental index futures, and federal compute derivative policy (reviewed ${matrixData.lastReviewed || "recently"}).`
    )
  );

  const cWrap = el("div", "table-wrap");
  const cTable = el("table", "matrix-table");
  const cHead = el("thead");
  const cHeadRow = el("tr");
  for (const h of ["Venue / Initiative", "Product / Scope", "Underlying Benchmark", "Settlement", "Regulator", "Status", "Links"]) {
    cHeadRow.appendChild(el("th", "", h));
  }
  cHead.appendChild(cHeadRow);
  cTable.appendChild(cHead);

  const cBody = el("tbody");
  for (const row of matrixData.computeDerivativesMatrix || []) {
    const tr = el("tr");
    tr.appendChild(el("td", "", row.venue));
    tr.appendChild(el("td", "", row.product));
    tr.appendChild(el("td", "", row.benchmark));
    tr.appendChild(el("td", "", row.settlement));
    tr.appendChild(el("td", "", row.regulator));
    const statusTd = el("td");
    statusTd.appendChild(el("span", "badge badge-compute", row.status));
    tr.appendChild(statusTd);

    const linkTd = el("td");
    const linkStack = el("div", "card-links");
    if (row.docketId && docketsById.has(row.docketId)) {
      const a = el("a", "", "Docket");
      a.href = `#dockets/${encodeURIComponent(row.docketId)}`;
      linkStack.appendChild(a);
    }
    linkStack.appendChild(safeExternalLink(row.sourceUrl, "Source ↗"));
    linkTd.appendChild(linkStack);
    tr.appendChild(linkTd);
    cBody.appendChild(tr);
  }
  cTable.appendChild(cBody);
  cWrap.appendChild(cTable);
  computeSec.appendChild(cWrap);
  wrap.appendChild(computeSec);

  // Table 2: Key State PUC & ISO Large-Load Tariffs
  const powerSec = el("section", "matrix-section");
  powerSec.appendChild(el("h2", "section-heading", "Key US Power Market & State PUC Large-Load Tariff Tracker"));
  powerSec.appendChild(
    el(
      "p",
      "matrix-intro",
      "Comparison of large-load interconnection, minimum demand, co-location, and curtailment frameworks across major US AI data center jurisdictions."
    )
  );

  const pWrap = el("div", "table-wrap");
  const pTable = el("table", "matrix-table");
  const pHead = el("thead");
  const pHeadRow = el("tr");
  for (const h of [
    "Jurisdiction",
    "Regulator",
    "Key Docket",
    "MW Threshold",
    "Minimum Demand / Security",
    "Curtailment & Co-Location",
    "Status",
    "Links",
  ]) {
    pHeadRow.appendChild(el("th", "", h));
  }
  pHead.appendChild(pHeadRow);
  pTable.appendChild(pHead);

  const pBody = el("tbody");
  for (const row of matrixData.powerTariffsMatrix || []) {
    const tr = el("tr");
    tr.appendChild(el("td", "", row.jurisdiction));
    tr.appendChild(el("td", "", row.regulator));
    tr.appendChild(el("td", "docket-number", row.docket));
    tr.appendChild(el("td", "", row.thresholdMw));
    tr.appendChild(el("td", "", row.minimumDemand));
    tr.appendChild(el("td", "", row.curtailmentColocation));
    const statusTd = el("td");
    statusTd.appendChild(el("span", "badge badge-power", row.status));
    tr.appendChild(statusTd);

    const linkTd = el("td");
    const linkStack = el("div", "card-links");
    if (row.docketId && docketsById.has(row.docketId)) {
      const a = el("a", "", "Docket");
      a.href = `#dockets/${encodeURIComponent(row.docketId)}`;
      linkStack.appendChild(a);
    }
    linkStack.appendChild(safeExternalLink(row.sourceUrl, "Source ↗"));
    linkTd.appendChild(linkStack);
    tr.appendChild(linkTd);
    pBody.appendChild(tr);
  }
  pTable.appendChild(pBody);
  pWrap.appendChild(pTable);
  powerSec.appendChild(pWrap);
  wrap.appendChild(powerSec);

  return wrap;
}
