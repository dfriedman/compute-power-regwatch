/**
 * Compute & Power RegWatch — Zero-dependency Social & Link Sharing Component.
 * Provides a single floating, WCAG-accessible share popover (Copy link, X,
 * LinkedIn, Bluesky, Email, plus native Web Share API where supported) shared
 * across the main SPA views and all standalone reports/*.html pages.
 * Strictly XSS-safe DOM construction (createElement / textContent / safe SVG).
 */

import { initFigureLightbox } from "./lightbox.js?v=20261230m";

export const CANONICAL_SITE_URL = "https://dfriedman.github.io/compute-power-regwatch/";
export const DEFAULT_X_VIA = "friedmandave";

const SVG_NS = "http://www.w3.org/2000/svg";

function cleanText(str, maxLen = 200) {
  const s = String(str || "").replace(/\s+/g, " ").trim();
  if (!maxLen || s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

/**
 * Resolve a relative path, hash deep-link, or absolute URL into a shareable URL.
 * Pure function so Node unit tests can exercise it without a DOM.
 */
export function resolveShareUrl(rawUrl, locationHref = CANONICAL_SITE_URL) {
  const baseHref =
    typeof locationHref === "string" && /^https?:\/\//i.test(locationHref)
      ? locationHref
      : CANONICAL_SITE_URL;
  const raw = String(rawUrl || "").trim();
  if (!raw) return baseHref;
  if (/^https?:\/\//i.test(raw)) return raw;
  try {
    if (raw.startsWith("#")) {
      const u = new URL(baseHref);
      u.hash = raw;
      return u.href;
    }
    return new URL(raw, baseHref).href;
  } catch {
    return CANONICAL_SITE_URL;
  }
}

/**
 * Build pure URL-intent share targets (zero third-party SDKs, zero tracking).
 */
export function buildShareLinks({ url, title, text, via = DEFAULT_X_VIA } = {}, locationHref) {
  const resolvedUrl = resolveShareUrl(url, locationHref);
  const cleanTitle = cleanText(title || "Compute & Power RegWatch", 140);
  const cleanSummary = cleanText(text || cleanTitle, 210);

  const xParams = new URLSearchParams();
  xParams.set("text", cleanSummary);
  xParams.set("url", resolvedUrl);
  if (via) xParams.set("via", String(via).replace(/^@/, ""));

  const liParams = new URLSearchParams();
  liParams.set("url", resolvedUrl);

  const bskyText = cleanText(`${cleanSummary} ${resolvedUrl}`, 295);
  const bskyParams = new URLSearchParams();
  bskyParams.set("text", bskyText);

  const mailSubject = encodeURIComponent(cleanTitle);
  const mailBody = encodeURIComponent(`${cleanSummary}\n\n${resolvedUrl}`);

  return {
    url: resolvedUrl,
    title: cleanTitle,
    text: cleanSummary,
    x: `https://x.com/intent/tweet?${xParams.toString()}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?${liParams.toString()}`,
    bluesky: `https://bsky.app/intent/compose?${bskyParams.toString()}`,
    email: `mailto:?subject=${mailSubject}&body=${mailBody}`,
  };
}

function makeIcon(paths, viewBox = "0 0 16 16") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("share-icon");
  for (const spec of paths) {
    const node = document.createElementNS(SVG_NS, spec.tag || "path");
    for (const [k, v] of Object.entries(spec)) {
      if (k === "tag") continue;
      node.setAttribute(k, v);
    }
    svg.appendChild(node);
  }
  return svg;
}

const ICONS = {
  share: () =>
    makeIcon([
      { d: "M10.5 3.5L13.5 6.5L10.5 9.5" },
      { d: "M13.5 6.5H6.5C4.3 6.5 2.5 8.3 2.5 10.5V12.5" },
    ]),
  copy: () =>
    makeIcon([
      { tag: "rect", x: "5.5", y: "5.5", width: "8", height: "8", rx: "1.5" },
      { d: "M10.5 5.5V3.5C10.5 2.9 10.1 2.5 9.5 2.5H3.5C2.9 2.5 2.5 2.9 2.5 3.5V9.5C2.5 10.1 2.9 10.5 3.5 10.5H5.5" },
    ]),
  check: () => makeIcon([{ d: "M3 8.5L6.5 12L13 4.5" }]),
  x: () =>
    makeIcon([
      { d: "M3 2.5L13 13.5" },
      { d: "M13 2.5L3 13.5" },
    ]),
  linkedin: () =>
    makeIcon([
      { tag: "rect", x: "2", y: "2", width: "12", height: "12", rx: "2" },
      { d: "M5 7V11" },
      { d: "M5 5V5.01" },
      { d: "M8 11V7" },
      { d: "M8 8.5C8 7.6 8.7 7 9.5 7C10.4 7 11 7.6 11 8.5V11" },
    ]),
  bluesky: () =>
    makeIcon([
      { d: "M8 8.5C6.8 6 4.2 3.5 2.7 3.5C2 3.5 1.8 4.6 2 6.2C2.3 8.1 3.5 9.4 5.2 9.7C3.8 10 2.9 11.1 3.7 12.2C4.5 13.2 6.6 12.6 8 10.5C9.4 12.6 11.5 13.2 12.3 12.2C13.1 11.1 12.2 10 10.8 9.7C12.5 9.4 13.7 8.1 14 6.2C14.2 4.6 14 3.5 13.3 3.5C11.8 3.5 9.2 6 8 8.5Z" },
    ]),
  email: () =>
    makeIcon([
      { tag: "rect", x: "2", y: "3.5", width: "12", height: "9", rx: "1.5" },
      { d: "M2.5 4.5L8 9L13.5 4.5" },
    ]),
  native: () =>
    makeIcon([
      { d: "M8 2.5V9.5" },
      { d: "M5 5.5L8 2.5L11 5.5" },
      { d: "M3 9.5V12.5C3 13.1 3.4 13.5 4 13.5H12C12.6 13.5 13 13.1 13 12.5V9.5" },
    ]),
};

async function copyTextToClipboard(text) {
  if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to execCommand fallback
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return Boolean(ok);
  } catch {
    return false;
  }
}

let activePopover = null;
let activeTrigger = null;
let listenersBound = false;

function closeSharePopover(restoreFocus = false) {
  if (!activePopover) return;
  activePopover.classList.add("hidden");
  const prevTrigger = activeTrigger;
  if (prevTrigger) {
    prevTrigger.setAttribute("aria-expanded", "false");
  }
  activeTrigger = null;
  if (restoreFocus && prevTrigger && typeof prevTrigger.focus === "function") {
    prevTrigger.focus();
  }
}

function ensurePopoverEl() {
  if (activePopover && document.body.contains(activePopover)) return activePopover;
  const pop = document.createElement("div");
  pop.id = "cprw-share-popover";
  pop.className = "share-popover hidden";
  pop.setAttribute("role", "menu");
  pop.setAttribute("aria-label", "Share link options");
  document.body.appendChild(pop);
  activePopover = pop;

  if (!listenersBound) {
    listenersBound = true;
    document.addEventListener("click", (e) => {
      if (!activePopover || activePopover.classList.contains("hidden")) return;
      if (activePopover.contains(e.target)) return;
      if (activeTrigger && activeTrigger.contains(e.target)) return;
      closeSharePopover(false);
    });
    document.addEventListener("keydown", (e) => {
      if (!activePopover || activePopover.classList.contains("hidden")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeSharePopover(true);
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = Array.from(activePopover.querySelectorAll('[role="menuitem"]'));
        if (!items.length) return;
        e.preventDefault();
        const idx = items.indexOf(document.activeElement);
        const nextIdx =
          e.key === "ArrowDown"
            ? (idx + 1) % items.length
            : (idx - 1 + items.length) % items.length;
        items[nextIdx].focus();
      }
    });
    window.addEventListener("resize", () => closeSharePopover(false));
  }
  return pop;
}

function positionPopover(pop, trigger) {
  const rect = trigger.getBoundingClientRect();
  const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
  const vh = window.innerHeight || document.documentElement.clientHeight || 768;
  const scrollX = window.scrollX || window.pageXOffset || 0;
  const scrollY = window.scrollY || window.pageYOffset || 0;

  // Temporarily reveal offscreen to measure accurately
  pop.style.visibility = "hidden";
  pop.classList.remove("hidden");
  const popW = pop.offsetWidth || 210;
  const popH = pop.offsetHeight || 220;

  let left = rect.right - popW;
  if (left < 10) left = Math.max(10, rect.left);
  if (left + popW > vw - 10) left = Math.max(10, vw - popW - 10);

  const spaceBelow = vh - rect.bottom;
  const top =
    spaceBelow >= popH + 10 || spaceBelow >= rect.top
      ? rect.bottom + 6 + scrollY
      : Math.max(10 + scrollY, rect.top - popH - 6 + scrollY);

  pop.style.left = `${Math.round(left + scrollX)}px`;
  pop.style.top = `${Math.round(top)}px`;
  pop.style.visibility = "";
}

export function openSharePopover(trigger, payload) {
  if (typeof document === "undefined" || !trigger) return;
  const pop = ensurePopoverEl();

  // Toggle closed if clicking the same active trigger
  if (activeTrigger === trigger && !pop.classList.contains("hidden")) {
    closeSharePopover(false);
    return;
  }
  if (activeTrigger && activeTrigger !== trigger) {
    activeTrigger.setAttribute("aria-expanded", "false");
  }

  const data = typeof payload === "function" ? payload() : payload || {};
  const links = buildShareLinks(data, window.location.href);

  pop.replaceChildren();

  const header = document.createElement("div");
  header.className = "share-popover-head";
  header.textContent = cleanText(links.title, 60);
  pop.appendChild(header);

  const list = document.createElement("div");
  list.className = "share-popover-list";

  // 1. Copy link
  const copyItem = document.createElement("button");
  copyItem.type = "button";
  copyItem.className = "share-menu-item";
  copyItem.setAttribute("role", "menuitem");
  copyItem.dataset.shareAction = "copy";
  const copyIconWrap = document.createElement("span");
  copyIconWrap.className = "share-item-icon";
  copyIconWrap.appendChild(ICONS.copy());
  const copyLabel = document.createElement("span");
  copyLabel.textContent = "Copy link";
  copyItem.append(copyIconWrap, copyLabel);
  copyItem.addEventListener("click", async () => {
    const ok = await copyTextToClipboard(links.url);
    copyIconWrap.replaceChildren(ICONS.check());
    copyLabel.textContent = ok ? "Link copied!" : "Copy failed";
    copyItem.classList.add("is-copied");
    setTimeout(() => closeSharePopover(true), 700);
  });
  list.appendChild(copyItem);

  // 2. Social & Email links
  const targets = [
    { key: "x", label: "Post on X", href: links.x, icon: ICONS.x, external: true },
    { key: "linkedin", label: "Share on LinkedIn", href: links.linkedin, icon: ICONS.linkedin, external: true },
    { key: "bluesky", label: "Share on Bluesky", href: links.bluesky, icon: ICONS.bluesky, external: true },
    { key: "email", label: "Send via Email", href: links.email, icon: ICONS.email, external: false },
  ];

  for (const t of targets) {
    const a = document.createElement("a");
    a.className = "share-menu-item";
    a.setAttribute("role", "menuitem");
    a.dataset.shareAction = t.key;
    a.href = t.href;
    if (t.external) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    const iw = document.createElement("span");
    iw.className = "share-item-icon";
    iw.appendChild(t.icon());
    const lbl = document.createElement("span");
    lbl.textContent = t.label;
    a.append(iw, lbl);
    a.addEventListener("click", () => {
      setTimeout(() => closeSharePopover(false), 80);
    });
    list.appendChild(a);
  }

  // 3. Native Web Share API (mobile / supported OS share sheets)
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    const nativeBtn = document.createElement("button");
    nativeBtn.type = "button";
    nativeBtn.className = "share-menu-item share-menu-item-sep";
    nativeBtn.setAttribute("role", "menuitem");
    nativeBtn.dataset.shareAction = "native";
    const iw = document.createElement("span");
    iw.className = "share-item-icon";
    iw.appendChild(ICONS.native());
    const lbl = document.createElement("span");
    lbl.textContent = "More apps…";
    nativeBtn.append(iw, lbl);
    nativeBtn.addEventListener("click", async () => {
      try {
        await navigator.share({ title: links.title, text: links.text, url: links.url });
      } catch {
        // user cancelled native sheet
      }
      closeSharePopover(false);
    });
    list.appendChild(nativeBtn);
  }

  pop.appendChild(list);
  activeTrigger = trigger;
  trigger.setAttribute("aria-expanded", "true");
  trigger.setAttribute("aria-controls", pop.id);
  positionPopover(pop, trigger);
}

/**
 * Create a styled, accessible Share trigger button for SPA views.
 */
export function createShareButton({
  url,
  title,
  text,
  getShareData,
  label = "Share",
  className = "btn btn-subtle btn-sm share-trigger-btn",
  id = "",
  ariaLabel = "",
} = {}) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = className;
  if (id) btn.id = id;
  btn.setAttribute("aria-haspopup", "menu");
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-label", ariaLabel || (title ? `Share ${title}` : "Share link"));
  btn.dataset.shareTrigger = "true";

  const icon = ICONS.share();
  const span = document.createElement("span");
  span.textContent = label;
  btn.append(icon, span);

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const payload =
      typeof getShareData === "function"
        ? getShareData()
        : { url, title, text };
    openSharePopover(btn, payload);
  });

  return btn;
}

/**
 * Bind declarative [data-share-trigger] buttons (used on standalone reports/*.html).
 */
export function initDeclarativeShareButtons(root = typeof document !== "undefined" ? document : null) {
  if (!root) return;
  const triggers = root.querySelectorAll("[data-share-trigger]:not([data-share-bound])");
  for (const btn of triggers) {
    btn.dataset.shareBound = "true";
    btn.setAttribute("aria-haspopup", "menu");
    btn.setAttribute("aria-expanded", "false");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const canonical =
        btn.dataset.shareUrl ||
        document.querySelector('link[rel="canonical"]')?.getAttribute("href") ||
        window.location.href;
      const title =
        btn.dataset.shareTitle ||
        document.querySelector('meta[property="og:title"]')?.getAttribute("content") ||
        document.title;
      const text =
        btn.dataset.shareText ||
        document.querySelector('meta[property="og:description"]')?.getAttribute("content") ||
        title;
      openSharePopover(btn, { url: canonical, title, text });
    });
  }
}

if (typeof document !== "undefined") {
  const bootSharedReportUi = () => {
    initDeclarativeShareButtons();
    initFigureLightbox();
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootSharedReportUi);
  } else {
    bootSharedReportUi();
  }
}
