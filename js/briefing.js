/**
 * Direction #3 ("Intelligence Briefing") visual anchors:
 * 1. Top 3 Signals This Week (homepage hero — auto-selected from primary high-impact filings)
 * 2. Upcoming Catalysts Timeline (homepage horizontal ruler — clicks open the exact proceeding directly!)
 * 3. Jurisdiction Activity Pulse (rendered on About & Changelog — clicks filter The Wire by affected market)
 *
 * Strictly XSS-safe (createElement / textContent only).
 */

import { isPrimaryDocumentUrl, matchesAgencyOrMarket } from "./filters.js?v=20261226f";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function daysBetweenIso(fromIso, toIso) {
  if (!fromIso || !toIso) return null;
  const [y1, m1, d1] = fromIso.slice(0, 10).split("-").map(Number);
  const [y2, m2, d2] = toIso.slice(0, 10).split("-").map(Number);
  if (!y1 || !y2) return null;
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

function formatShortDate(isoDate) {
  if (!isoDate) return "—";
  try {
    const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(
      new Date(Date.UTC(y, m - 1, d))
    );
  } catch {
    return isoDate.slice(0, 10);
  }
}

function shortDeadlineAction(dl) {
  const t = (dl.title || "").toLowerCase();
  if (t.includes("byog1") && t.includes("opens")) return "BYOG1 intake opens";
  if (t.includes("bra") && t.includes("results")) return "2029/30 BRA results";
  if (t.includes("results")) return "results due";
  if (t.includes("amendment") && t.includes("comment")) return "amendment comments due";
  if (t.includes("comment")) return "comments due";
  if (t.includes("opens") || t.includes("intake")) return "intake opens";
  if (t.includes("bidding") || t.includes("closes")) return "window closes";
  if (t.includes("review")) return "review deadline";
  if (t.includes("takes effect") || t.includes("effective")) return "effective date";
  if (t.includes("meeting")) return "public meeting";
  if (t.includes("answer")) return "answers due";
  return (dl.deadlineType || "deadline").toLowerCase();
}

function truncateText(text, maxLen) {
  const clean = (text || "").trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1).replace(/\s+\S*$/, "") + "…";
}

export function extractSignalStat(ev, linkedDeadline, todayIso) {
  const combined = `${ev.title || ""} ${ev.whyItMatters || ""} ${ev.summary || ""}`;

  // 1. If a hard deadline on this docket is imminent (<= 14 days), lead with that catalyst date
  if (linkedDeadline) {
    const dLeft = daysBetweenIso(todayIso, linkedDeadline.date);
    if (dLeft !== null && dLeft >= 0 && dLeft <= 14) {
      const filedTag = ev.publishedDate ? ` · Filed ${formatShortDate(ev.publishedDate)}` : "";
      return {
        stat: formatShortDate(linkedDeadline.date),
        unit: shortDeadlineAction(linkedDeadline),
        tag: (dLeft === 0 ? "Due today" : `Due in ${dLeft}d`) + filedTag,
        urgent: dLeft <= 10,
        accent: false,
      };
    }
  }

  // 2. Pull a grounded headline figure directly from the filing text
  const gwMatch = combined.match(/\b(\d[\d,.]*\s*GW)\b/i);
  if (gwMatch) {
    return {
      stat: gwMatch[1].replace(/\s+/g, " "),
      unit: combined.toLowerCase().includes("cleared") ? "cleared capacity" : "load volume",
      tag: `${formatShortDate(ev.publishedDate)}${ev.crossMarket ? " · Bridge" : ""}`,
      urgent: false,
      accent: true,
    };
  }

  const priceMatch = combined.match(/(\$\d[\d,.]*)\s*\/\s*(MW-day|MWh)/i);
  if (priceMatch) {
    return {
      stat: priceMatch[1],
      unit: `/${priceMatch[2]}`,
      tag: `${formatShortDate(ev.publishedDate)} · ${ev.eventType}`,
      urgent: false,
      accent: true,
    };
  }

  // 3. Upcoming deadline within 35 days (e.g. Dec 28 ER27-520-001, Jan 8 NYMEX, Jan 15 ER27-531)
  if (linkedDeadline) {
    const dLeft = daysBetweenIso(todayIso, linkedDeadline.date);
    if (dLeft !== null && dLeft >= 0 && dLeft <= 35) {
      const filedTag = ev.publishedDate ? ` · Notice ${formatShortDate(ev.publishedDate)}` : "";
      return {
        stat: formatShortDate(linkedDeadline.date),
        unit: shortDeadlineAction(linkedDeadline),
        tag: `In ${dLeft}d${filedTag}`,
        urgent: false,
        accent: true,
      };
    }
  }

  const mwMatch = combined.match(/\b(\d[\d,.]*\s*MW\+?)\b/i);
  if (mwMatch) {
    return {
      stat: mwMatch[1].replace(/\s+/g, " "),
      unit: "threshold",
      tag: `${formatShortDate(ev.publishedDate)}${ev.crossMarket ? " · Bridge" : ""}`,
      urgent: false,
      accent: false,
    };
  }

  return {
    stat: formatShortDate(ev.publishedDate),
    unit: ev.eventType || "Primary filing",
    tag: ev.crossMarket ? "Compute × Power" : ev.jurisdiction || "",
    urgent: false,
    accent: false,
  };
}

export function selectTopSignals(events, deadlines, schema, todayIso) {
  const upcomingByDocket = new Map();
  for (const dl of deadlines || []) {
    if (dl.reviewStatus === "rejected") continue;
    if (dl.status !== "upcoming" && dl.status !== "extended") continue;
    if (!dl.date || dl.date < todayIso) continue;
    if (!dl.docketId) continue;
    const prev = upcomingByDocket.get(dl.docketId);
    if (!prev || dl.date < prev.date) {
      upcomingByDocket.set(dl.docketId, dl);
    }
  }

  // Keep only the latest primary filing per docketId (unless explicitly featured) so an older filing
  // never steals a newer amendment's or milestone's upcoming deadline.
  const latestPrimaryByDocket = new Map();
  const eligible = [];
  for (const ev of events || []) {
    if (ev.reviewStatus === "rejected") continue;
    if (ev.status === "superseded" || ev.status === "retracted") continue;
    if (ev.demotedFromTopSignals === true) continue;
    if (!isPrimaryDocumentUrl(ev.sourceUrl, schema)) continue;
    if (!ev.docketId || ev.featured === true) {
      eligible.push(ev);
      continue;
    }
    const prev = latestPrimaryByDocket.get(ev.docketId);
    if (!prev || String(ev.publishedDate || "") > String(prev.publishedDate || "")) {
      latestPrimaryByDocket.set(ev.docketId, ev);
    }
  }
  for (const ev of latestPrimaryByDocket.values()) eligible.push(ev);

  const scored = [];
  for (const ev of eligible) {
    const age = daysBetweenIso(ev.publishedDate, todayIso);
    const linkedDl = ev.docketId ? upcomingByDocket.get(ev.docketId) || null : null;
    const dlDays = linkedDl ? daysBetweenIso(todayIso, linkedDl.date) : null;

    let score = 0;
    if (ev.featured === true) score += 1000;
    if (age !== null && age <= 7) score += 34;
    else if (age !== null && age <= 21) score += 22;
    else if (age !== null && age <= 45) score += 12;
    if (dlDays !== null && dlDays >= 0 && dlDays <= 21) score += 36;
    else if (dlDays !== null && dlDays > 21 && dlDays <= 35) score += 24;
    if (ev.impact === "high") score += 25;
    if (ev.crossMarket) score += 12;
    score += Math.round((Number(ev.relevanceScore) || 0) / 10);

    scored.push({ ev, linkedDl, score });
  }

  // Rank strictly by objective primary-source relevance, deadline proximity, and recency
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.ev.publishedDate.localeCompare(a.ev.publishedDate)
  );

  const picked = [];
  const usedAgencies = new Set();
  for (const item of scored) {
    if (picked.length >= 3) break;
    if (usedAgencies.has(item.ev.agency) && scored.length >= 4) continue;
    usedAgencies.add(item.ev.agency);
    picked.push(item);
  }
  for (const item of scored) {
    if (picked.length >= 3) break;
    if (!picked.includes(item)) picked.push(item);
  }
  return picked;
}

export function selectWeeklyDigest(events, excludeIds = new Set(), todayIso = null, limit = 4) {
  const refIso = todayIso || new Date().toISOString().slice(0, 10);
  const candidates = [];
  for (const ev of events || []) {
    if (!ev || !ev.id) continue;
    if (ev.reviewStatus === "rejected") continue;
    if (ev.status === "superseded" || ev.status === "retracted") continue;
    if (excludeIds && excludeIds.has(ev.id)) continue;
    const age = daysBetweenIso(ev.publishedDate, refIso);
    const recentBoost = age !== null && age <= 7 ? 40 : age !== null && age <= 14 ? 25 : age !== null && age <= 30 ? 10 : 0;
    const impactBoost = ev.impact === "high" ? 24 : ev.impact === "medium" ? 12 : 0;
    const score = recentBoost + impactBoost + Math.round((Number(ev.relevanceScore) || 0) / 10);
    candidates.push({ ev, age, score });
  }
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      String(b.ev.publishedDate || "").localeCompare(String(a.ev.publishedDate || ""))
  );
  const picked = [];
  const usedAgencies = new Set();
  for (const c of candidates) {
    if (picked.length >= limit) break;
    if (usedAgencies.has(c.ev.agency) && candidates.length > limit) continue;
    usedAgencies.add(c.ev.agency);
    picked.push(c.ev);
  }
  for (const c of candidates) {
    if (picked.length >= limit) break;
    if (!picked.includes(c.ev)) picked.push(c.ev);
  }
  return picked;
}

export const PULSE_BUCKETS = [
  {
    id: "compute",
    label: "Compute Markets & BIS",
    sub: "CFTC, BIS export controls, FCA, ESMA & ASIC",
    matchEvent: (ev) => ev.sector === "compute",
    filterPatch: { regions: [], sector: "compute", agency: "all" },
    isActive: (f) => f.sector === "compute" && f.agency === "all",
  },
  {
    id: "ferc-nerc",
    label: "FERC / NERC / DOE",
    sub: "Federal grid & CLO standards",
    matchEvent: (ev) => matchesAgencyOrMarket(ev, "market:ferc-nerc"),
    filterPatch: { sector: "all", agency: "market:ferc-nerc" },
    isActive: (f) => f.agency === "market:ferc-nerc",
  },
  {
    id: "pjm",
    label: "PJM Footprint (All)",
    sub: "PJM + FERC & state PJM orders",
    matchEvent: (ev) => matchesAgencyOrMarket(ev, "market:pjm"),
    filterPatch: { sector: "all", agency: "market:pjm" },
    isActive: (f) => f.agency === "market:pjm",
  },
  {
    id: "ercot",
    label: "Texas / ERCOT",
    sub: "ERCOT, PUCT & SB 6",
    matchEvent: (ev) => matchesAgencyOrMarket(ev, "market:ercot"),
    filterPatch: { sector: "all", agency: "market:ercot" },
    isActive: (f) => f.agency === "market:ercot",
  },
  {
    id: "state-pucs",
    label: "State PUCs",
    sub: "VA, OH, GA, PA, IN, LA, CA, AZ, OR, WI",
    matchEvent: (ev) => matchesAgencyOrMarket(ev, "market:state-pucs"),
    filterPatch: { regions: [], sector: "all", agency: "market:state-pucs" },
    isActive: (f) => f.agency === "market:state-pucs",
  },
  {
    id: "uk",
    label: "United Kingdom (All)",
    sub: "Ofgem, NESO, DSIT, DESNZ & FCA",
    matchEvent: (ev) => String(ev.region || "US").toUpperCase() === "UK",
    filterPatch: { regions: ["UK"], sector: "all", agency: "all" },
    isActive: (f) => Array.isArray(f.regions) && f.regions.length === 1 && f.regions[0] === "UK",
  },
  {
    id: "ca",
    label: "Canada (All)",
    sub: "AESO, IESO, Hydro-Québec & BC Hydro",
    matchEvent: (ev) => String(ev.region || "US").toUpperCase() === "CA",
    filterPatch: { regions: ["CA"], sector: "all", agency: "all" },
    isActive: (f) => Array.isArray(f.regions) && f.regions.length === 1 && f.regions[0] === "CA",
  },
  {
    id: "eu",
    label: "European Union (All)",
    sub: "EC, CRU, ACM, EnEfG, BNetzA & ESMA",
    matchEvent: (ev) => String(ev.region || "US").toUpperCase() === "EU",
    filterPatch: { regions: ["EU"], sector: "all", agency: "all" },
    isActive: (f) => Array.isArray(f.regions) && f.regions.length === 1 && f.regions[0] === "EU",
  },
  {
    id: "au",
    label: "Australia (All)",
    sub: "AEMC, AEMO, NSW Energy & ASIC",
    matchEvent: (ev) => String(ev.region || "US").toUpperCase() === "AU",
    filterPatch: { regions: ["AU"], sector: "all", agency: "all" },
    isActive: (f) => Array.isArray(f.regions) && f.regions.length === 1 && f.regions[0] === "AU",
  },
];

/**
 * Homepage Briefing Band: Top 3 Signals + Upcoming Catalysts Timeline (Activity Pulse lives on About).
 */
export function renderBriefingBand(container, {
  events,
  deadlines,
  schema,
  selectedRegions = [],
  selectedMarket = "all",
  directOnly = false,
  onSelectEvent,
  onSelectDocket,
  onViewDeadlines,
}) {
  if (!container) return;
  container.replaceChildren();
  const todayIso = new Date().toISOString().slice(0, 10);
  const marketTag =
    selectedMarket === "compute"
      ? directOnly ? "Compute (Direct)" : "Compute Markets"
      : selectedMarket === "power"
        ? directOnly ? "Power (Direct)" : "Power Markets"
        : "";
  const regionTag = Array.isArray(selectedRegions) && selectedRegions.length ? selectedRegions.join(" + ") : "";
  const scopeLabel = [marketTag, regionTag].filter(Boolean).join(" · ");

  let isCollapsed = false;
  try {
    isCollapsed = localStorage.getItem("cprw-briefing-collapsed") === "1";
  } catch {
    isCollapsed = false;
  }

  // 1. TOP 3 SIGNALS HERO BAND (collapsible briefing drawer)
  const topSignals = selectTopSignals(events, deadlines, schema, todayIso);
  const upcomingAll = (deadlines || [])
    .filter((d) => d.reviewStatus !== "rejected" && (d.status === "upcoming" || d.status === "extended") && d.date >= todayIso)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (!topSignals.length && !upcomingAll.length) return;

  const kickerRow = el("div", "briefing-kicker-row");
  kickerRow.appendChild(
    el("h2", "briefing-kicker", scopeLabel ? `Top Signals This Week · ${scopeLabel}` : "Top Signals This Week")
  );

  const kickerRight = el("div", "briefing-kicker-actions");
  if (upcomingAll.length) {
    const allDlLink = el("a", "briefing-panel-link", `All ${upcomingAll.length} upcoming →`);
    allDlLink.href = "#deadlines";
    allDlLink.addEventListener("click", (e) => {
      e.preventDefault();
      onViewDeadlines();
    });
    kickerRight.appendChild(allDlLink);
  }
  const collapseBtn = el("button", "briefing-collapse-btn", isCollapsed ? "Show brief ▾" : "Hide brief ▴");
  collapseBtn.type = "button";
  collapseBtn.id = "briefing-collapse-btn";
  collapseBtn.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
  collapseBtn.setAttribute("aria-controls", "briefing-body-wrap");
  kickerRight.appendChild(collapseBtn);
  kickerRow.appendChild(kickerRight);
  container.appendChild(kickerRow);

  const bodyWrap = el("div", isCollapsed ? "briefing-body-wrap hidden" : "briefing-body-wrap");
  bodyWrap.id = "briefing-body-wrap";

  collapseBtn.addEventListener("click", () => {
    const nextHidden = bodyWrap.classList.toggle("hidden");
    collapseBtn.setAttribute("aria-expanded", nextHidden ? "false" : "true");
    collapseBtn.textContent = nextHidden ? "Show brief ▾" : "Hide brief ▴";
    try {
      localStorage.setItem("cprw-briefing-collapsed", nextHidden ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  });

  const signalDocketIds = new Set();
  if (topSignals.length) {
    const signalsSec = el("div", "signals-section");
    const grid = el("div", "signals-grid");
    for (const { ev, linkedDl } of topSignals) {
      if (ev.docketId) signalDocketIds.add(ev.docketId);
      if (linkedDl && linkedDl.docketId) signalDocketIds.add(linkedDl.docketId);
      const info = extractSignalStat(ev, linkedDl, todayIso);
      const card = el("article", "signal-card");

      const top = el("div");
      const meta = el("div", "signal-meta");
      meta.appendChild(
        el("span", "signal-agency", ev.region && ev.region !== "US" ? `${ev.region} · ${ev.agency}` : ev.agency)
      );
      meta.appendChild(el("span", info.urgent ? "signal-tag signal-tag-urgent" : "signal-tag", info.tag));
      top.appendChild(meta);

      const statRow = el("div", "signal-stat-row");
      statRow.appendChild(el("span", info.accent ? "signal-stat signal-stat-accent" : "signal-stat", info.stat));
      statRow.appendChild(el("span", "signal-stat-unit", info.unit));
      top.appendChild(statRow);

      const h3 = el("h3", "signal-title");
      const titleLink = el("a", "signal-title-link", truncateText(ev.title, 92));
      titleLink.href = `#feed/${encodeURIComponent(ev.id)}`;
      titleLink.addEventListener("click", (e) => {
        e.preventDefault();
        onSelectEvent(ev.id);
      });
      h3.appendChild(titleLink);
      top.appendChild(h3);

      const whyText = ev.whyItMatters || ev.summary || "";
      if (whyText) {
        top.appendChild(el("p", "signal-why", truncateText(whyText, 128)));
      }
      card.append(top);
      grid.appendChild(card);
    }
    signalsSec.appendChild(grid);
    bodyWrap.appendChild(signalsSec);
  }

  // 2. UPCOMING CATALYSTS TIMELINE (deduplicated against Top Signals where >5 deadlines exist, open hairline style)
  if (upcomingAll.length) {
    const distinct = upcomingAll.filter((dl) => !dl.docketId || !signalDocketIds.has(dl.docketId));
    const chosen = distinct.slice(0, 5);
    if (chosen.length < 5) {
      const seen = new Set(chosen.map((d) => d.id));
      for (const dl of upcomingAll) {
        if (chosen.length >= 5) break;
        if (!seen.has(dl.id)) {
          chosen.push(dl);
          seen.add(dl.id);
        }
      }
    }
    const shown = chosen.sort((a, b) => a.date.localeCompare(b.date));
    const panel = el("div", "catalyst-section");

    const head = el("div", "catalyst-head");
    head.appendChild(el("h3", "briefing-kicker", "Next Catalysts"));
    const icsLink = el("a", "briefing-panel-link", "Calendar (.ics)");
    icsLink.href = "webcal://dfriedman.github.io/compute-power-regwatch/feeds/deadlines.ics";
    head.appendChild(icsLink);
    panel.appendChild(head);

    const scrollWrap = el("div", "catalyst-scroll");
    const track = el("div", "catalyst-track");
    track.style.setProperty("--catalyst-cols", String(shown.length));
    track.appendChild(el("div", "catalyst-rail"));

    for (const dl of shown) {
      const dLeft = daysBetweenIso(todayIso, dl.date);
      const isUrgent = dl.dateCertainty === "hard" && dLeft !== null && dLeft <= 10;
      const isSoft = dl.dateCertainty !== "hard";

      const btn = el("button", "catalyst-milestone");
      btn.type = "button";
      btn.dataset.deadlineId = dl.id;
      if (dl.docketId) btn.dataset.docketId = dl.docketId;
      btn.title = `${dl.date} · ${dl.agency}: ${dl.title} — click to open proceeding`;

      const dotCls = isUrgent ? "catalyst-dot catalyst-dot-urgent" : isSoft ? "catalyst-dot catalyst-dot-soft" : "catalyst-dot";
      btn.appendChild(el("span", dotCls));
      btn.appendChild(el("span", "catalyst-date", `${formatShortDate(dl.date)}${dLeft !== null && dLeft <= 14 ? ` (${dLeft}d)` : ""}`));
      btn.appendChild(el("span", "catalyst-title", truncateText(dl.title, 44)));
      btn.appendChild(el("span", "catalyst-agency", `${dl.agency} · ${dl.deadlineType}`));

      btn.addEventListener("click", () => {
        if (dl.docketId && typeof onSelectDocket === "function") {
          onSelectDocket(dl.docketId);
        } else if (typeof onViewDeadlines === "function") {
          onViewDeadlines();
        }
      });

      track.appendChild(btn);
    }

    scrollWrap.appendChild(track);
    panel.appendChild(scrollWrap);
    bodyWrap.appendChild(panel);
  }

  // 3. THIS WEEK IN 60 SECONDS — Compact 4-bullet digest deduplicated against Top 3 Signals
  const signalIds = new Set(topSignals.map((s) => s.ev.id));
  const digestEvents = selectWeeklyDigest(events, signalIds, todayIso, 4);
  if (digestEvents.length) {
    const det = el("details", "weekly-digest");
    det.id = "weekly-digest-panel";
    if (typeof window === "undefined" || (window.innerWidth || 1024) >= 860) {
      det.open = true;
    }
    const sum = el("summary", "weekly-digest-summary");
    const sumLeft = el("span", "weekly-digest-kicker", "This Week in 60 Seconds");
    const sumRight = el(
      "span",
      "weekly-digest-meta",
      `${digestEvents.length} additional notable filing${digestEvents.length === 1 ? "" : "s"} · click to expand/hide`
    );
    sum.append(sumLeft, sumRight);
    det.appendChild(sum);

    const ul = el("ul", "weekly-digest-list");
    for (const ev of digestEvents) {
      const li = el("li", "weekly-digest-item");
      const meta = el("span", "weekly-digest-tag", `${formatShortDate(ev.publishedDate)} · ${ev.agency}`);
      const a = el("a", "weekly-digest-link", truncateText(ev.title, 108));
      a.href = `#feed/${encodeURIComponent(ev.id)}`;
      a.addEventListener("click", (e) => {
        e.preventDefault();
        onSelectEvent(ev.id);
      });
      li.append(meta, a);
      ul.appendChild(li);
    }
    det.appendChild(ul);
    bodyWrap.appendChild(det);
  }

  container.appendChild(bodyWrap);
}

/**
 * Jurisdiction Activity Pulse Panel (mounted on About & Changelog so the homepage stays tight).
 */
export function renderActivityPulsePanel(events, filters, onApplyFilter) {
  const counts = PULSE_BUCKETS.map((b) => ({
    bucket: b,
    count: (events || []).filter(b.matchEvent).length,
  }));

  const panel = el("section", "briefing-panel pulse-panel");
  panel.id = "activity-pulse-panel";
  const head = el("div", "briefing-panel-head");
  const headLeft = el("div");
  headLeft.appendChild(el("h3", "section-heading", "Coverage Distribution by Market & Jurisdiction"));
  headLeft.appendChild(
    el(
      "p",
      "briefing-panel-sub",
      "Tracked Regulatory Feed items per market or jurisdiction (US market buckets overlap where federal or state orders affect a regional grid) — click any card to open the filtered Wire."
    )
  );
  head.appendChild(headLeft);
  panel.appendChild(head);

  const grid = el("div", "pulse-grid");
  for (const { bucket, count } of counts) {
    const active = filters ? bucket.isActive(filters) : false;
    const card = el("button", `pulse-card${active ? " is-active" : ""}`);
    card.type = "button";
    card.dataset.pulseId = bucket.id;
    card.setAttribute("aria-pressed", active ? "true" : "false");

    const topRow = el("div", "pulse-card-top");
    topRow.appendChild(el("span", "pulse-label", bucket.label));
    topRow.appendChild(el("span", "pulse-count", `${count} ${count === 1 ? "item" : "items"}`));
    card.appendChild(topRow);

    card.appendChild(el("span", "pulse-sub", bucket.sub));

    card.addEventListener("click", () => {
      if (typeof onApplyFilter === "function") {
        onApplyFilter(bucket.filterPatch);
      }
    });

    grid.appendChild(card);
  }

  panel.appendChild(grid);
  return panel;
}
