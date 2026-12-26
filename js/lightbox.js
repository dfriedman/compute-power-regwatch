/**
 * Compute & Power RegWatch — Accessible Full-Screen Chart Lightbox.
 * Auto-enhances every .report-figure-frame img on standalone report pages with
 * a crisp top-right "Expand" magnification button and click-to-zoom full-viewport
 * modal (with Fit / 100% Native Zoom toggle, Escape/backdrop close, focus trap,
 * and WCAG 2.1 AA high-contrast styling).
 * Strictly XSS-safe DOM construction (createElement / textContent / safe SVG).
 */

const SVG_NS = "http://www.w3.org/2000/svg";

let lightboxEl = null;
let lastTriggerEl = null;
let isZoomed100 = false;

function makeSvgIcon(paths, size = 15, viewBox = "0 0 20 20") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", viewBox);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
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

function makeMagnifyIcon() {
  return makeSvgIcon([
    { tag: "circle", cx: "8.8", cy: "8.8", r: "5.8" },
    { d: "M13.2 13.2L17.5 17.5" },
    { d: "M8.8 6.4V11.2" },
    { d: "M6.4 8.8H11.2" },
  ]);
}

function makeCloseIcon() {
  return makeSvgIcon([
    { d: "M5 5L15 15" },
    { d: "M15 5L5 15" },
  ]);
}

function extractFigureMeta(img) {
  const figure = img.closest("figure");
  const figcaption = figure ? figure.querySelector("figcaption") : null;
  const captionText = figcaption ? figcaption.textContent.replace(/\s+/g, " ").trim() : "";
  const strong = figcaption ? figcaption.querySelector("strong") : null;
  let titleText = strong ? strong.textContent.replace(/\s+/g, " ").trim().replace(/\.$/, "") : "";
  if (!titleText) {
    const alt = (img.getAttribute("alt") || "").trim();
    titleText = alt ? alt.slice(0, 72) : "Expanded Chart";
  }
  return {
    src: img.currentSrc || img.getAttribute("src") || "",
    alt: img.getAttribute("alt") || titleText,
    title: titleText,
    caption: captionText,
  };
}

function getFocusableInside(container) {
  return Array.from(
    container.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])')
  ).filter((el) => el.offsetParent !== null);
}

function setZoomMode(zoomed) {
  if (!lightboxEl) return;
  isZoomed100 = Boolean(zoomed);
  const stage = lightboxEl.querySelector(".cprw-lb-stage");
  const zoomBtn = lightboxEl.querySelector("[data-lb-zoom]");
  if (stage) {
    stage.classList.toggle("is-zoomed", isZoomed100);
    stage.scrollTop = 0;
    stage.scrollLeft = 0;
  }
  if (zoomBtn) {
    zoomBtn.textContent = isZoomed100 ? "Fit to screen" : "100% Zoom";
    zoomBtn.setAttribute("aria-pressed", isZoomed100 ? "true" : "false");
  }
}

export function closeFigureLightbox(restoreFocus = true) {
  if (!lightboxEl || lightboxEl.classList.contains("hidden")) return;
  lightboxEl.classList.add("hidden");
  document.documentElement.classList.remove("cprw-lb-open");
  setZoomMode(false);
  const trigger = lastTriggerEl;
  lastTriggerEl = null;
  if (restoreFocus && trigger && typeof trigger.focus === "function") {
    trigger.focus();
  }
}

function ensureLightboxEl() {
  if (lightboxEl && document.body.contains(lightboxEl)) return lightboxEl;

  const overlay = document.createElement("div");
  overlay.id = "cprw-lightbox";
  overlay.className = "cprw-lb-backdrop hidden";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "cprw-lb-title");

  const shell = document.createElement("div");
  shell.className = "cprw-lb-shell";

  const bar = document.createElement("div");
  bar.className = "cprw-lb-bar";

  const titleEl = document.createElement("div");
  titleEl.id = "cprw-lb-title";
  titleEl.className = "cprw-lb-title";

  const actions = document.createElement("div");
  actions.className = "cprw-lb-actions";

  const zoomBtn = document.createElement("button");
  zoomBtn.type = "button";
  zoomBtn.className = "cprw-lb-btn";
  zoomBtn.dataset.lbZoom = "true";
  zoomBtn.setAttribute("aria-pressed", "false");
  zoomBtn.textContent = "100% Zoom";
  zoomBtn.addEventListener("click", () => setZoomMode(!isZoomed100));

  const openLink = document.createElement("a");
  openLink.className = "cprw-lb-btn";
  openLink.dataset.lbOpen = "true";
  openLink.target = "_blank";
  openLink.rel = "noopener noreferrer";
  openLink.textContent = "Open PNG \u2197";

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "cprw-lb-btn cprw-lb-close";
  closeBtn.dataset.lbClose = "true";
  closeBtn.setAttribute("aria-label", "Close expanded chart");
  closeBtn.append(makeCloseIcon(), document.createTextNode("Close"));
  closeBtn.addEventListener("click", () => closeFigureLightbox(true));

  actions.append(zoomBtn, openLink, closeBtn);
  bar.append(titleEl, actions);

  const stage = document.createElement("div");
  stage.className = "cprw-lb-stage";
  stage.setAttribute("tabindex", "0");
  stage.setAttribute("aria-label", "Expanded chart image container");

  const imgEl = document.createElement("img");
  imgEl.className = "cprw-lb-img";
  imgEl.alt = "";
  imgEl.addEventListener("click", () => setZoomMode(!isZoomed100));
  stage.appendChild(imgEl);

  const captionEl = document.createElement("p");
  captionEl.className = "cprw-lb-caption";

  shell.append(bar, stage, captionEl);
  overlay.appendChild(shell);

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) {
      closeFigureLightbox(true);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (!lightboxEl || lightboxEl.classList.contains("hidden")) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeFigureLightbox(true);
      return;
    }
    if (e.key === "Tab") {
      const focusables = getFocusableInside(lightboxEl);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  document.body.appendChild(overlay);
  lightboxEl = overlay;
  return overlay;
}

export function openFigureLightbox(img, triggerEl = null) {
  if (typeof document === "undefined" || !img) return;
  const overlay = ensureLightboxEl();
  const meta = extractFigureMeta(img);
  if (!meta.src) return;

  lastTriggerEl = triggerEl || document.activeElement;
  setZoomMode(false);

  const titleEl = overlay.querySelector("#cprw-lb-title");
  const imgEl = overlay.querySelector(".cprw-lb-img");
  const captionEl = overlay.querySelector(".cprw-lb-caption");
  const openLink = overlay.querySelector("[data-lb-open]");
  const closeBtn = overlay.querySelector("[data-lb-close]");

  if (titleEl) titleEl.textContent = meta.title;
  if (imgEl) {
    imgEl.src = meta.src;
    imgEl.alt = meta.alt;
  }
  if (openLink) openLink.href = meta.src;
  if (captionEl) {
    captionEl.textContent = meta.caption;
    captionEl.classList.toggle("hidden", !meta.caption);
  }

  overlay.classList.remove("hidden");
  document.documentElement.classList.add("cprw-lb-open");
  if (closeBtn) closeBtn.focus();
}

/**
 * Auto-enhance all .report-figure-frame img elements on the page.
 */
export function initFigureLightbox(root = typeof document !== "undefined" ? document : null) {
  if (!root) return;
  const frames = root.querySelectorAll(".report-figure-frame:not([data-lb-bound])");
  for (const frame of frames) {
    const img = frame.querySelector("img");
    if (!img) continue;
    frame.dataset.lbBound = "true";

    const meta = extractFigureMeta(img);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "figure-zoom-btn";
    btn.setAttribute("aria-label", `Expand ${meta.title} to full screen`);
    btn.append(makeMagnifyIcon(), document.createTextNode("Expand"));

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openFigureLightbox(img, btn);
    });

    img.classList.add("figure-zoomable-img");
    img.addEventListener("click", () => openFigureLightbox(img, btn));

    frame.appendChild(btn);
  }
}
