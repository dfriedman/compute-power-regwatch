/**
 * Compute & Power RegWatch — Main client application (hash router, state, data loader).
 */

import { filterDeadlines, filterDockets, filterEvents } from "./filters.js";
import { renderDeadlinesView, renderDocketsView, renderFeedView, renderMatrixView } from "./render.js";

const state = {
  view: "feed",
  focusDocketId: null,
  filters: {
    query: "",
    sector: "all",
    agency: "all",
    impact: "all",
  },
  data: {
    dockets: [],
    docketsById: new Map(),
    events: [],
    deadlines: [],
    matrix: {},
    meta: {},
  },
};

function parseHash() {
  const raw = (window.location.hash || "#feed").replace(/^#/, "");
  const [pathPart] = raw.split("?");
  const segments = pathPart.split("/").filter(Boolean);
  const view = segments[0] || "feed";
  const validViews = new Set(["feed", "dockets", "deadlines", "matrix"]);
  state.view = validViews.has(view) ? view : "feed";
  state.focusDocketId = state.view === "dockets" && segments[1] ? decodeURIComponent(segments[1]) : null;
}

function initTheme() {
  const saved = localStorage.getItem("cprw-theme");
  const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = saved || (prefersDark ? "dark" : "light");
  applyTheme(theme);

  const btn = document.getElementById("theme-toggle");
  btn.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    localStorage.setItem("cprw-theme", next);
  });
}

function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  const btn = document.getElementById("theme-toggle");
  if (btn) btn.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
}

function populateStatsAndAgencies() {
  const { dockets, events, deadlines, meta } = state.data;
  const todayIso = new Date().toISOString().slice(0, 10);
  const upcomingCount = deadlines.filter((d) => d.status === "upcoming" && d.date >= todayIso).length;
  const bridgeCount = events.filter((e) => e.crossMarket).length;

  document.getElementById("stat-dockets").textContent = String(dockets.length);
  document.getElementById("stat-events").textContent = String(events.length);
  document.getElementById("stat-bridge").textContent = String(bridgeCount);
  document.getElementById("stat-deadlines").textContent = String(upcomingCount);

  const updatedRaw = meta.lastPipelineRun || meta.generatedAt || "";
  document.getElementById("stat-updated").textContent = updatedRaw ? updatedRaw.slice(0, 10) : "—";

  const agencies = Array.from(new Set([...dockets.map((d) => d.agency), ...events.map((e) => e.agency)])).sort();
  const select = document.getElementById("agency-select");
  for (const agency of agencies) {
    const opt = document.createElement("option");
    opt.value = agency;
    opt.textContent = agency;
    select.appendChild(opt);
  }
}

function syncTabs() {
  for (const tab of document.querySelectorAll(".nav-tab")) {
    const active = tab.dataset.view === state.view;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
  }
  const filterBar = document.getElementById("filter-bar");
  filterBar.classList.toggle("hidden", state.view === "matrix");
}

function render() {
  syncTabs();
  const container = document.getElementById("view-container");
  const metaLine = document.getElementById("results-meta");
  container.replaceChildren();

  if (state.view === "feed") {
    const filtered = filterEvents(state.data.events, state.data.docketsById, state.filters);
    metaLine.textContent = `Showing ${filtered.length} of ${state.data.events.length} regulatory developments`;
    container.appendChild(renderFeedView(filtered, state.data.docketsById));
  } else if (state.view === "dockets") {
    const filtered = filterDockets(state.data.dockets, state.filters);
    metaLine.textContent = `Showing ${filtered.length} of ${state.data.dockets.length} tracked proceedings`;
    container.appendChild(renderDocketsView(filtered, state.data.events, state.focusDocketId));
    if (state.focusDocketId) {
      const target = document.getElementById(`docket-${state.focusDocketId}`);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  } else if (state.view === "deadlines") {
    const filtered = filterDeadlines(state.data.deadlines, state.filters);
    metaLine.textContent = `Showing ${filtered.length} of ${state.data.deadlines.length} tracked milestones & deadlines`;
    container.appendChild(renderDeadlinesView(filtered, state.data.docketsById));
  } else if (state.view === "matrix") {
    container.appendChild(renderMatrixView(state.data.matrix, state.data.docketsById));
  }
}

function wireControls() {
  const searchInput = document.getElementById("search-input");
  const agencySelect = document.getElementById("agency-select");
  const impactSelect = document.getElementById("impact-select");
  const resetBtn = document.getElementById("reset-filters-btn");
  const exportBtn = document.getElementById("export-json-btn");

  searchInput.addEventListener("input", () => {
    state.filters.query = searchInput.value;
    render();
  });

  for (const chip of document.querySelectorAll(".chip[data-sector]")) {
    chip.addEventListener("click", () => {
      state.filters.sector = chip.dataset.sector;
      for (const c of document.querySelectorAll(".chip[data-sector]")) {
        c.classList.toggle("active", c === chip);
      }
      render();
    });
  }

  agencySelect.addEventListener("change", () => {
    state.filters.agency = agencySelect.value;
    render();
  });

  impactSelect.addEventListener("change", () => {
    state.filters.impact = impactSelect.value;
    render();
  });

  resetBtn.addEventListener("click", () => {
    state.filters = { query: "", sector: "all", agency: "all", impact: "all" };
    searchInput.value = "";
    agencySelect.value = "all";
    impactSelect.value = "all";
    for (const c of document.querySelectorAll(".chip[data-sector]")) {
      c.classList.toggle("active", c.dataset.sector === "all");
    }
    render();
  });

  exportBtn.addEventListener("click", () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      filters: state.filters,
      events: filterEvents(state.data.events, state.data.docketsById, state.filters),
      dockets: filterDockets(state.data.dockets, state.filters),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `compute-power-regwatch-export-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  window.addEventListener("hashchange", () => {
    parseHash();
    render();
  });
}

async function fetchJson(path) {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw new Error(`Failed to fetch ${path}: HTTP ${res.status}`);
  return res.json();
}

async function boot() {
  initTheme();
  wireControls();
  parseHash();

  try {
    const [docketsDoc, eventsDoc, deadlinesDoc, matrixDoc, metaDoc] = await Promise.all([
      fetchJson("data/dockets.json"),
      fetchJson("data/events.json"),
      fetchJson("data/deadlines.json"),
      fetchJson("data/matrix.json"),
      fetchJson("data/meta.json").catch(() => ({})),
    ]);

    state.data.dockets = docketsDoc.dockets || [];
    state.data.docketsById = new Map(state.data.dockets.map((d) => [d.id, d]));
    state.data.events = (eventsDoc.events || []).sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
    state.data.deadlines = deadlinesDoc.deadlines || [];
    state.data.matrix = matrixDoc || {};
    state.data.meta = metaDoc || {};

    populateStatsAndAgencies();
    render();
  } catch (err) {
    const container = document.getElementById("view-container");
    const box = document.createElement("div");
    box.className = "empty-state";
    box.textContent = `Unable to load regulatory data (${err.message}). If opening locally, serve via 'python -m http.server 8000'.`;
    container.replaceChildren(box);
  }
}

boot();
