/**
 * Compute & Power RegWatch — Zero-Backend "My Watchlist" (localStorage + Shareable URL).
 * Stores starred Dockets, Power Tariffs, and Credit Issuers purely client-side.
 * Strictly XSS-safe (createElement / textContent only; zero innerHTML).
 */

import { matchesCanonicalSearch } from "./issuers.js?v=20261231b";

export const WATCHLIST_STORAGE_KEY = "cprw-watchlist-v1";

export function emptyWatchlist() {
  return { dockets: [], tariffs: [], issuers: [] };
}

export function normalizeWatchlist(raw) {
  const base = emptyWatchlist();
  if (!raw || typeof raw !== "object") return base;
  for (const key of ["dockets", "tariffs", "issuers"]) {
    const arr = Array.isArray(raw[key]) ? raw[key] : [];
    base[key] = Array.from(
      new Set(
        arr
          .map((v) => String(v || "").trim())
          .filter((v) => v.length > 0 && v.length <= 120)
      )
    ).slice(0, 60);
  }
  return base;
}

export function loadWatchlist() {
  try {
    const raw = localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return emptyWatchlist();
    return normalizeWatchlist(JSON.parse(raw));
  } catch {
    return emptyWatchlist();
  }
}

export function saveWatchlist(wl) {
  const clean = normalizeWatchlist(wl);
  try {
    localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
  return clean;
}

export function clearWatchlist() {
  return saveWatchlist(emptyWatchlist());
}

export function countWatchlist(wl) {
  const clean = normalizeWatchlist(wl);
  return clean.dockets.length + clean.tariffs.length + clean.issuers.length;
}

export function isWatched(kind, id, wl = null) {
  const list = wl ? normalizeWatchlist(wl) : loadWatchlist();
  if (!list[kind]) return false;
  return list[kind].includes(String(id || "").trim());
}

export function toggleWatchItem(kind, id) {
  const list = loadWatchlist();
  const key = String(id || "").trim();
  if (!list[kind] || !key) return { watchlist: list, watched: false };
  const idx = list[kind].indexOf(key);
  let watched;
  if (idx >= 0) {
    list[kind].splice(idx, 1);
    watched = false;
  } else {
    list[kind].push(key);
    watched = true;
  }
  const saved = saveWatchlist(list);
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent("cprw-watchlist-changed", { detail: { kind, id: key, watched, watchlist: saved } }));
  }
  return { watchlist: saved, watched };
}

export function mergeWatchlists(a, b) {
  const na = normalizeWatchlist(a);
  const nb = normalizeWatchlist(b);
  return normalizeWatchlist({
    dockets: [...na.dockets, ...nb.dockets],
    tariffs: [...na.tariffs, ...nb.tariffs],
    issuers: [...na.issuers, ...nb.issuers],
  });
}

/**
 * Compact URL encoder: d:<id>,t:<id>,i:<ticker>
 */
export function encodeWatchlistParam(wl) {
  const clean = normalizeWatchlist(wl);
  const tokens = [
    ...clean.dockets.map((id) => `d:${id}`),
    ...clean.tariffs.map((id) => `t:${id}`),
    ...clean.issuers.map((id) => `i:${id}`),
  ];
  return tokens.join(",");
}

export function decodeWatchlistParam(raw) {
  const out = emptyWatchlist();
  if (!raw || typeof raw !== "string") return out;
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("d:")) out.dockets.push(trimmed.slice(2));
    else if (trimmed.startsWith("t:")) out.tariffs.push(trimmed.slice(2));
    else if (trimmed.startsWith("i:")) out.issuers.push(trimmed.slice(2));
  }
  return normalizeWatchlist(out);
}

function matchesAnyIssuer(haystack, issuers) {
  if (!issuers || !issuers.length) return false;
  return issuers.some((iss) => {
    const q = String(iss || "").trim();
    return q.length >= 2 && matchesCanonicalSearch([haystack], q);
  });
}

export function matchesWatchlistEvent(ev, docketsById, wl) {
  const clean = normalizeWatchlist(wl);
  if (countWatchlist(clean) === 0) return true;
  const docketSet = new Set([...clean.dockets, ...clean.tariffs]);
  if (ev.docketId && docketSet.has(ev.docketId)) return true;
  if (Array.isArray(ev.secondaryDocketIds) && ev.secondaryDocketIds.some((id) => docketSet.has(id))) return true;
  if (clean.issuers.length) {
    const blob = [ev.title, ev.summary, ev.whyItMatters, ...(ev.tags || [])].join(" ");
    if (matchesAnyIssuer(blob, clean.issuers)) return true;
  }
  return false;
}

export function matchesWatchlistDocket(dk, wl) {
  const clean = normalizeWatchlist(wl);
  if (countWatchlist(clean) === 0) return true;
  const docketSet = new Set([...clean.dockets, ...clean.tariffs]);
  if (dk.id && docketSet.has(dk.id)) return true;
  if (clean.issuers.length) {
    const blob = [dk.title, dk.summary, dk.docketNumber, ...(dk.tags || [])].join(" ");
    if (matchesAnyIssuer(blob, clean.issuers)) return true;
  }
  return false;
}

export function matchesWatchlistDeadline(dl, docketsById, wl) {
  const clean = normalizeWatchlist(wl);
  if (countWatchlist(clean) === 0) return true;
  const docketSet = new Set([...clean.dockets, ...clean.tariffs]);
  if (dl.docketId && docketSet.has(dl.docketId)) return true;
  if (clean.issuers.length) {
    const linked = dl.docketId && docketsById && typeof docketsById.get === "function" ? docketsById.get(dl.docketId) : null;
    const blob = [dl.title, dl.notes, linked ? linked.title : ""].join(" ");
    if (matchesAnyIssuer(blob, clean.issuers)) return true;
  }
  return false;
}

/**
 * Creates an accessible ☆ Watch / ★ Watching toggle button synced across all instances of (kind, id).
 */
export function createWatchButton({ kind, id, label = "", className = "watch-toggle-btn" }) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  btn.dataset.watchKind = kind;
  btn.dataset.watchId = String(id || "");

  const sync = (watched) => {
    btn.classList.toggle("is-watched", watched);
    btn.setAttribute("aria-pressed", watched ? "true" : "false");
    btn.textContent = watched ? "★ Watching" : "☆ Watch";
    const subject = label || id;
    btn.setAttribute("aria-label", watched ? `Watching ${subject} — click to remove from watchlist` : `Watch ${subject}`);
    btn.title = watched ? `Remove ${subject} from My Watchlist` : `Add ${subject} to My Watchlist`;
  };

  sync(isWatched(kind, id));

  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const res = toggleWatchItem(kind, id);
    sync(res.watched);
  });

  return btn;
}
