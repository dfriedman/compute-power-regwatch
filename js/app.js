/**
 * Compute & Power RegWatch — Main client application.
 * Implements hash-encoded filters, Promise.allSettled partial loading,
 * new-since-last-visit detection, staleness banners, CSV/JSON export,
 * mobile collapsible filters, and accessible focus management.
 */

import { filterDeadlines, filterDockets, filterEvents } from "./filters.js";
import {
  renderAboutView,
  renderDeadlinesView,
  renderDocketsView,
  renderFeedView,
  renderLoadError,
  renderMatrixView,
  renderSkeletons,
} from "./render.js";

const state = {
  view: "feed",
  focusDocketId: null,
  page: 1,
  lastVisitIso: null,
  filters: {
    query: "",
    sector: "all",
    agency: "all",
    impact: "all",
    onlyNew: false,
  },
  loaded: {
    dockets: false,
    events: false,
    deadlines: false,
    matrix: false,
  },
  errors: {},
  data: {
    schema: null,
    dockets: [],
    docketsById: new Map(),
    events: [],
    deadlines: [],
    matrix: {},
    meta: {},
    changelog: [],
  },
};

let metaAnnounceTimer = null;
let searchDebounceTimer = null;

function safeStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    // ignore private browsing / storage quota errors
  }
}

function parseHash() {
  const raw = (window.location.hash || "#feed").replace(/^#/, "");
  const [pathPart, queryPart] = raw.split("?");
  const segments = pathPart.split("/").filter(Boolean);
  const view = segments[0] || "feed";
  const validViews = new Set(["feed", "dockets", "deadlines", "matrix", "about"]);
  state.view = validViews.has(view) ? view : "feed";
  state.focusDocketId = state.view === "dockets" && segments[1] ? decodeURIComponent(segments[1]) : null;

  // P1-26: Deep link to specific docket clears filters so target is visible
  if (state.focusDocketId) {
    state.filters = { query: "", sector: "all", agency: "all", impact: "all", onlyNew: false };
    syncFilterInputsFromState();
    return;
  }

  if (queryPart) {
    const params = new URLSearchParams(queryPart);
    state.filters.query = params.get("q") || "";
    state.filters.sector = params.get("sector") || "all";
    state.filters.agency = params.get("agency") || "all";
    state.filters.impact = params.get("impact") || "all";
    state.filters.onlyNew = params.get("new") === "1";
    syncFilterInputsFromState();
  }
}

function writeFiltersToHash() {
  if (state.focusDocketId) return;
  const params = new URLSearchParams();
  if (state.filters.query.trim()) params.set("q", state.filters.query.trim());
  if (state.filters.sector !== "all") params.set("sector", state.filters.sector);
  if (state.filters.agency !== "all") params.set("agency", state.filters.agency);
  if (state.filters.impact !== "all") params.set("impact", state.filters.impact);
  if (state.filters.onlyNew) params.set("new", "1");
  const qs = params.toString();
  const nextHash = `#${state.view}${qs ? "?" + qs : ""}`;
  if (window.location.hash !== nextHash) {
    history.replaceState(null, "", nextHash);
  }
}

function syncFilterInputsFromState() {
  const searchInput = document.getElementById("search-input");
  const agencySelect = document.getElementById("agency-select");
  const impactSelect = document.getElementById("impact-select");
  if (searchInput) searchInput.value = state.filters.query;
  if (agencySelect) agencySelect.value = state.filters.agency;
  if (impactSelect) impactSelect.value = state.filters.impact;
  for (const c of document.querySelectorAll(".chip[data-sector]")) {
    const active = c.dataset.sector === state.filters.sector;
    c.classList.toggle("active", active);
    c.setAttribute("aria-pressed", active ? "true" : "false");
  }
  updateMobileFilterCount();
}

function updateMobileFilterCount() {
  const btn = document.getElementById("mobile-filters-toggle");
  if (!btn) return;
  let activeCount = 0;
  if (state.filters.sector !== "all") activeCount += 1;
  if (state.filters.agency !== "all") activeCount += 1;
  if (state.filters.impact !== "all") activeCount += 1;
  if (state.filters.onlyNew) activeCount += 1;
  btn.textContent = activeCount > 0 ? `Filters (${activeCount})` : "Filters";
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  const isDark = theme === "dark";
  const btn = document.getElementById("theme-toggle");
  if (btn) {
    btn.textContent = isDark ? "☀ Light" : "☾ Dark";
    btn.setAttribute("aria-pressed", isDark ? "true" : "false");
  }
  const mBtn = document.getElementById("mobile-theme-toggle");
  if (mBtn) {
    mBtn.textContent = isDark ? "Switch to Light Mode" : "Switch to Dark Mode";
  }
}

function initTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(current);
  const toggle = () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    safeStorageSet("cprw-theme", next);
  };
  document.getElementById("theme-toggle")?.addEventListener("click", toggle);
  document.getElementById("mobile-theme-toggle")?.addEventListener("click", () => {
    toggle();
    closeAllPopovers();
  });
}

function closeAllPopovers() {
  for (const [btnId, popId] of [
    ["updates-btn", "updates-popover"],
    ["mobile-menu-btn", "mobile-menu"],
  ]) {
    const btn = document.getElementById(btnId);
    const pop = document.getElementById(popId);
    if (pop) pop.classList.add("hidden");
    if (btn) btn.setAttribute("aria-expanded", "false");
  }
}

function wirePopovers() {
  for (const [btnId, popId] of [
    ["updates-btn", "updates-popover"],
    ["mobile-menu-btn", "mobile-menu"],
  ]) {
    const btn = document.getElementById(btnId);
    const pop = document.getElementById(popId);
    if (!btn || !pop) continue;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = pop.classList.contains("hidden");
      closeAllPopovers();
      if (willOpen) {
        pop.classList.remove("hidden");
        btn.setAttribute("aria-expanded", "true");
      }
    });
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".popover-anchor")) closeAllPopovers();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAllPopovers();
  });
}

function daysAgo(isoDate) {
  if (!isoDate) return null;
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(0, Math.round((today - target) / 86400000));
}

function populateStatsAndAgencies() {
  const { dockets, events, deadlines, meta } = state.data;
  const todayIso = new Date().toISOString().slice(0, 10);
  const upcomingCount = deadlines.filter((d) => (d.status === "upcoming" || d.status === "extended") && d.date >= todayIso).length;
  const bridgeCount = events.filter((e) => e.crossMarket === true).length;

  document.getElementById("stat-dockets").textContent = String(dockets.length);
  document.getElementById("stat-events").textContent = String(events.length);
  document.getElementById("stat-bridge").textContent = `${bridgeCount} of ${events.length}`;
  document.getElementById("stat-deadlines").textContent = String(upcomingCount);

  const latestDev = events.length ? events[0].publishedDate : meta.latestDevelopmentDate || "";
  if (latestDev) {
    const ago = daysAgo(latestDev);
    document.getElementById("stat-latest").textContent = ago === 0 ? `${latestDev} (today)` : `${latestDev} (${ago}d ago)`;
  } else {
    document.getElementById("stat-latest").textContent = "—";
  }

  const lastRun = meta.lastPipelineRun;
  if (lastRun) {
    const formatted = lastRun.replace("T", " ").slice(0, 16) + " UTC";
    document.getElementById("stat-checked").textContent = formatted;
    // P1-17: Staleness banner if > 48 hours old
    const ageHours = (Date.now() - Date.parse(lastRun)) / 3600000;
    const staleBanner = document.getElementById("stale-banner");
    if (ageHours > 48 && staleBanner) {
      staleBanner.textContent = `Data may be stale — last successful check ${formatted}.`;
      staleBanner.classList.remove("hidden");
    }
  } else {
    document.getElementById("stat-checked").textContent = "Not yet run";
  }

  // P1-26: Build agency select from dockets, events, and deadlines
  const agencies = Array.from(
    new Set([...dockets.map((d) => d.agency), ...events.map((e) => e.agency), ...deadlines.map((dl) => dl.agency)])
  )
    .filter(Boolean)
    .sort();
  const select = document.getElementById("agency-select");
  const curVal = select.value;
  select.replaceChildren();
  const allOpt = document.createElement("option");
  allOpt.value = "all";
  allOpt.textContent = "All Agencies";
  select.appendChild(allOpt);
  for (const agency of agencies) {
    const opt = document.createElement("option");
    opt.value = agency;
    opt.textContent = agency;
    select.appendChild(opt);
  }
  select.value = agencies.includes(curVal) ? curVal : "all";
}

function initNewSinceLastVisit() {
  const prevVisit = safeStorageGet("cprw-lastVisit");
  const nowIso = new Date().toISOString();
  safeStorageSet("cprw-lastVisit", nowIso);

  if (!prevVisit) return; // First visit: show no NEW marks (P1-17)
  state.lastVisitIso = prevVisit;

  const newEventsCount = state.data.events.filter((e) => e.firstSeen && e.firstSeen > prevVisit).length;
  const newDeadlinesCount = state.data.deadlines.filter((d) => d.firstSeen && d.firstSeen > prevVisit).length;
  if (newEventsCount === 0 && newDeadlinesCount === 0) return;

  const banner = document.getElementById("new-since-banner");
  if (!banner) return;
  banner.replaceChildren();
  const span = document.createElement("span");
  span.textContent = `${newEventsCount} new developments and ${newDeadlinesCount} new deadlines since your last visit on ${prevVisit.slice(0, 10)}.`;
  banner.appendChild(span);

  const actions = document.createElement("div");
  actions.className = "card-links";
  const showBtn = document.createElement("button");
  showBtn.type = "button";
  showBtn.className = "btn btn-outline btn-sm";
  showBtn.textContent = "Show only new";
  showBtn.addEventListener("click", () => {
    state.filters.onlyNew = !state.filters.onlyNew;
    showBtn.textContent = state.filters.onlyNew ? "Show all" : "Show only new";
    writeFiltersToHash();
    render();
  });
  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "btn btn-subtle btn-sm";
  dismissBtn.textContent = "Dismiss";
  dismissBtn.addEventListener("click", () => banner.classList.add("hidden"));
  actions.append(showBtn, dismissBtn);
  banner.appendChild(actions);
  banner.classList.remove("hidden");
}

function announceMeta(text) {
  clearTimeout(metaAnnounceTimer);
  metaAnnounceTimer = setTimeout(() => {
    const el = document.getElementById("results-meta");
    if (el) el.textContent = text;
  }, 300);
}

function syncNavAndDisabledControls() {
  for (const tab of document.querySelectorAll(".nav-tab")) {
    const active = tab.dataset.view === state.view;
    tab.classList.toggle("active", active);
    if (active) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }

  const filterBar = document.getElementById("filter-bar");
  const hideFilters = state.view === "matrix" || state.view === "about";
  filterBar.classList.toggle("hidden", hideFilters);

  // P1-26: Disable inapplicable controls on Deadlines (impact and bridge)
  const isDeadlines = state.view === "deadlines";
  const impactSelect = document.getElementById("impact-select");
  const bridgeChip = document.querySelector('.chip[data-sector="bridge"]');
  if (impactSelect) {
    impactSelect.disabled = isDeadlines;
    impactSelect.setAttribute("aria-disabled", isDeadlines ? "true" : "false");
    impactSelect.title = isDeadlines ? "Not applicable here" : "";
  }
  if (bridgeChip) {
    bridgeChip.disabled = isDeadlines;
    bridgeChip.setAttribute("aria-disabled", isDeadlines ? "true" : "false");
    bridgeChip.title = isDeadlines ? "Not applicable here" : "";
    if (isDeadlines && state.filters.sector === "bridge") {
      state.filters.sector = "all";
      syncFilterInputsFromState();
    }
  }
}

function render() {
  syncNavAndDisabledControls();
  const container = document.getElementById("view-container");
  container.replaceChildren();
  const isLocalhost = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";

  if (state.view === "feed") {
    if (!state.loaded.events) {
      document.getElementById("results-meta").textContent = "";
      container.appendChild(
        renderLoadError(`Unable to load regulatory events (${state.errors.events || "network error"}).`, () => boot(), isLocalhost)
      );
      return;
    }
    const filtered = filterEvents(state.data.events, state.data.docketsById, {
      ...state.filters,
      lastVisitIso: state.lastVisitIso,
    });
    announceMeta(`Showing ${filtered.length} of ${state.data.events.length} regulatory developments`);
    container.appendChild(
      renderFeedView(filtered, state.data.docketsById, state.data.schema, {
        page: state.page,
        lastVisitIso: state.lastVisitIso,
        onPageChange: (nextPage) => {
          state.page = nextPage;
          render();
          window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
        },
      })
    );
  } else if (state.view === "dockets") {
    if (!state.loaded.dockets) {
      document.getElementById("results-meta").textContent = "";
      container.appendChild(
        renderLoadError(`Unable to load proceedings (${state.errors.dockets || "network error"}).`, () => boot(), isLocalhost)
      );
      return;
    }
    const filtered = filterDockets(state.data.dockets, state.filters);
    announceMeta(`Showing ${filtered.length} of ${state.data.dockets.length} tracked proceedings`);
    container.appendChild(renderDocketsView(filtered, state.data.events, state.data.schema, state.focusDocketId));
    if (state.focusDocketId) {
      const target = document.getElementById(`docket-${state.focusDocketId}`);
      if (target) {
        target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
        target.focus({ preventScroll: true });
      }
    }
  } else if (state.view === "deadlines") {
    if (!state.loaded.deadlines) {
      document.getElementById("results-meta").textContent = "";
      container.appendChild(
        renderLoadError(`Unable to load deadlines (${state.errors.deadlines || "network error"}).`, () => boot(), isLocalhost)
      );
      return;
    }
    const filtered = filterDeadlines(state.data.deadlines, state.filters);
    announceMeta(`Showing ${filtered.length} of ${state.data.deadlines.length} tracked deadlines`);
    container.appendChild(renderDeadlinesView(filtered, state.data.docketsById, state.data.schema));
  } else if (state.view === "matrix") {
    if (!state.loaded.matrix) {
      container.appendChild(
        renderLoadError(`Unable to load venue & tariff board (${state.errors.matrix || "network error"}).`, () => boot(), isLocalhost)
      );
      return;
    }
    container.appendChild(renderMatrixView(state.data.matrix, state.data.docketsById, state.data.schema));
  } else if (state.view === "about") {
    container.appendChild(renderAboutView(state.data.meta, state.data.changelog));
  }
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function exportJson() {
  const payload = {
    exportedAt: new Date().toISOString(),
    filters: state.filters,
    events: filterEvents(state.data.events, state.data.docketsById, state.filters),
    dockets: filterDockets(state.data.dockets, state.filters),
    deadlines: filterDeadlines(state.data.deadlines, state.filters),
    matrix: state.data.matrix,
  };
  triggerDownload(
    JSON.stringify(payload, null, 2),
    `compute-power-regwatch-${new Date().toISOString().slice(0, 10)}.json`,
    "application/json"
  );
  closeAllPopovers();
}

function csvCell(v) {
  const s = String(v ?? "").replace(/"/g, '""');
  return `"${s}"`;
}

function exportCsv() {
  const events = filterEvents(state.data.events, state.data.docketsById, state.filters);
  const header = ["id", "publishedDate", "agency", "sector", "crossMarket", "eventType", "impact", "reviewStatus", "title", "whyItMatters", "sourceUrl"];
  const rows = [header.join(",")];
  for (const ev of events) {
    rows.push(header.map((col) => csvCell(ev[col])).join(","));
  }
  triggerDownload(
    rows.join("\r\n") + "\r\n",
    `compute-power-regwatch-events-${new Date().toISOString().slice(0, 10)}.csv`,
    "text/csv;charset=utf-8"
  );
  closeAllPopovers();
}

function triggerDownload(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function wireControls() {
  const searchInput = document.getElementById("search-input");
  const agencySelect = document.getElementById("agency-select");
  const impactSelect = document.getElementById("impact-select");
  const resetBtn = document.getElementById("reset-filters-btn");
  const mobileFilterBtn = document.getElementById("mobile-filters-toggle");
  const filterPanel = document.getElementById("filter-controls-panel");

  // Default collapsed on mobile so first card appears in viewport (P1-25)
  if (filterPanel) filterPanel.classList.add("mobile-collapsed");
  mobileFilterBtn?.addEventListener("click", () => {
    const collapsed = filterPanel.classList.toggle("mobile-collapsed");
    mobileFilterBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
  });

  // P2-6: 200ms search debounce
  searchInput.addEventListener("input", () => {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      state.filters.query = searchInput.value;
      state.page = 1;
      writeFiltersToHash();
      render();
    }, 200);
  });

  for (const chip of document.querySelectorAll(".chip[data-sector]")) {
    chip.addEventListener("click", () => {
      if (chip.disabled) return;
      state.filters.sector = chip.dataset.sector;
      state.page = 1;
      syncFilterInputsFromState();
      writeFiltersToHash();
      render();
    });
  }

  agencySelect.addEventListener("change", () => {
    state.filters.agency = agencySelect.value;
    state.page = 1;
    updateMobileFilterCount();
    writeFiltersToHash();
    render();
  });

  impactSelect.addEventListener("change", () => {
    state.filters.impact = impactSelect.value;
    state.page = 1;
    updateMobileFilterCount();
    writeFiltersToHash();
    render();
  });

  resetBtn.addEventListener("click", () => {
    state.filters = { query: "", sector: "all", agency: "all", impact: "all", onlyNew: false };
    state.page = 1;
    syncFilterInputsFromState();
    writeFiltersToHash();
    render();
  });

  document.getElementById("export-json-btn")?.addEventListener("click", exportJson);
  document.getElementById("mobile-export-json")?.addEventListener("click", exportJson);
  document.getElementById("export-csv-btn")?.addEventListener("click", exportCsv);
  document.getElementById("mobile-export-csv")?.addEventListener("click", exportCsv);

  window.addEventListener("hashchange", () => {
    parseHash();
    state.page = 1;
    render();
  });
}

async function fetchJson(path) {
  const res = await fetch(path, { cache: "no-cache" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function boot() {
  const container = document.getElementById("view-container");
  container.replaceChildren(renderSkeletons(3));

  const results = await Promise.allSettled([
    fetchJson("data/schema.json"),
    fetchJson("data/dockets.json"),
    fetchJson("data/events.json"),
    fetchJson("data/deadlines.json"),
    fetchJson("data/matrix.json"),
    fetchJson("data/meta.json"),
    fetchJson("data/changelog.json"),
  ]);

  const [schemaR, docketsR, eventsR, deadlinesR, matrixR, metaR, changelogR] = results;

  if (schemaR.status === "fulfilled") state.data.schema = schemaR.value;

  if (docketsR.status === "fulfilled") {
    state.data.dockets = docketsR.value.dockets || [];
    state.data.docketsById = new Map(state.data.dockets.map((d) => [d.id, d]));
    state.loaded.dockets = true;
  } else {
    state.loaded.dockets = false;
    state.errors.dockets = docketsR.reason?.message || "Failed";
  }

  if (eventsR.status === "fulfilled") {
    state.data.events = (eventsR.value.events || []).sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
    state.loaded.events = true;
  } else {
    state.loaded.events = false;
    state.errors.events = eventsR.reason?.message || "Failed";
  }

  if (deadlinesR.status === "fulfilled") {
    state.data.deadlines = deadlinesR.value.deadlines || [];
    state.loaded.deadlines = true;
  } else {
    state.loaded.deadlines = false;
    state.errors.deadlines = deadlinesR.reason?.message || "Failed";
  }

  if (matrixR.status === "fulfilled") {
    state.data.matrix = matrixR.value || {};
    state.loaded.matrix = true;
  } else {
    state.loaded.matrix = false;
    state.errors.matrix = matrixR.reason?.message || "Failed";
  }

  if (metaR.status === "fulfilled") state.data.meta = metaR.value || {};
  if (changelogR.status === "fulfilled") state.data.changelog = changelogR.value.entries || [];

  populateStatsAndAgencies();
  parseHash();
  initNewSinceLastVisit();
  render();
}

initTheme();
wirePopovers();
wireControls();
boot();
