/**
 * Compute & Power RegWatch — First-time Quick Guide & Interactive Spotlight Tour.
 * Zero-dependency, XSS-safe (textContent/createElement only), keyboard-accessible.
 *
 * To move the clickable goal presets between the beginning and end of BOTH
 * the inline Quick Guide and the Interactive Spotlight Tour, flip
 * ONBOARDING_CONFIG.goalPresetsPosition between "start" and "end".
 */

export const ONBOARDING_CONFIG = {
  goalPresetsPosition: "end", // "start" | "end"
  storageKeyDismissed: "cprw-guide-dismissed",
};

export const GOAL_PRESETS = [
  {
    id: "compute-futures",
    label: "Follow CFTC compute futures",
    meta: "Feed · Compute Derivatives",
    tone: "compute",
    target: { view: "feed", sector: "compute", agency: "all", impact: "all", query: "" },
  },
  {
    id: "major-power-rules",
    label: "Track major power rules",
    meta: "Feed · Power · High impact",
    tone: "power",
    target: { view: "feed", sector: "power", agency: "all", impact: "high", query: "" },
  },
  {
    id: "compute-power-overlap",
    label: "See compute–power overlap",
    meta: "Feed · Cross-Market Bridge",
    tone: "bridge",
    target: { view: "feed", sector: "bridge", agency: "all", impact: "all", query: "" },
  },
  {
    id: "upcoming-dates",
    label: "Check upcoming dates",
    meta: "Deadlines · Filing & auction calendar",
    tone: "accent",
    target: { view: "deadlines", sector: "all", agency: "all", impact: "all", query: "" },
  },
];

const SITE_MAP_ITEMS = [
  {
    view: "feed",
    title: "Regulatory Feed",
    desc: "Latest orders, filings & notices by market or agency.",
  },
  {
    view: "dockets",
    title: "Proceedings & Dockets",
    desc: "Grouped case histories with per-docket RSS & .ics.",
  },
  {
    view: "deadlines",
    title: "Deadlines",
    desc: "Filing & auction dates (hard vs. target) + calendar.",
  },
  {
    view: "matrix",
    title: "Venue & Tariff Board",
    desc: "Side-by-side compute venues & utility tariffs.",
  },
];

const SPOTLIGHT_STOPS = [
  {
    id: "views",
    selector: ".primary-nav",
    title: "Five ways to slice the tracker",
    body: "Use the tabs to switch between the live Regulatory Feed, grouped Proceedings & Dockets, dated Deadlines, the side-by-side Venue & Tariff Board, and About & Changelog.",
  },
  {
    id: "filters",
    selector: "#filter-bar",
    requiresFeed: true,
    expandMobileFilters: true,
    title: "Market lenses & shareable filters",
    body: "Filter by Compute Derivatives, Power Markets, or Cross-Market Bridge, or toggle Primary filings only to hide secondary news. Every filter updates the URL so you can bookmark or share any view.",
  },
  {
    id: "card",
    selector: "#view-container .card",
    requiresFeed: true,
    title: "Reading a card & source labels",
    body: "Each card links directly to its source. Badges distinguish Automated summary items from human-Verified records and Secondary news coverage. Click the Docket link on a card to open the full case history.",
  },
  {
    id: "kpis",
    selector: "#kpi-grid",
    scrollTop: true,
    title: "Clickable summary shortcuts",
    body: "The top summary bar isn't just stats — click Tracked Cases, Compute + Power Overlap, or Upcoming Deadlines to jump straight to those views, or click the freshness stamp for collector health.",
  },
  {
    id: "updates",
    selector: "#updates-btn",
    scrollTop: true,
    title: "Stay current automatically",
    body: "Open Get updates to subscribe to Dave Friedman's Substack analysis, grab topic-specific RSS feeds, add the live .ics deadlines calendar, or export filtered JSON and CSV data.",
  },
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function safeStorageGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

function safeStorageRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

function buildTourSteps() {
  const presetsStep = {
    id: "presets",
    isPresetsStep: true,
    selector: null,
    title:
      ONBOARDING_CONFIG.goalPresetsPosition === "start"
        ? "Welcome to Compute & Power RegWatch"
        : "Jump straight to what you track",
    body:
      ONBOARDING_CONFIG.goalPresetsPosition === "start"
        ? "This tracker pairs US compute derivatives (CFTC) with the power-market rules shaping data-center supply (FERC, NERC, PJM, ERCOT, PUCs). Pick a shortcut below to jump right in, or click Start tour for a 60-second walkthrough."
        : "You're all set. Pick one of these shortcuts to jump straight into a filtered view, or click Done to keep browsing.",
  };

  if (ONBOARDING_CONFIG.goalPresetsPosition === "end") {
    return [...SPOTLIGHT_STOPS, presetsStep];
  }
  return [presetsStep, ...SPOTLIGHT_STOPS];
}

export function initOnboarding({ onApplyPreset, onNavigateView, onEnsureFeedView, onClosePopovers }) {
  const guideHost = document.getElementById("onboarding-guide");
  const guideToggleBtn = document.getElementById("guide-toggle");
  const mobileGuideBtn = document.getElementById("mobile-guide-btn");
  const mobileTourBtn = document.getElementById("mobile-tour-btn");

  let activePresetId = null;
  let tourOpen = false;
  let stepIndex = 0;
  let steps = buildTourSteps();
  let returnFocusEl = null;
  let expandedMobileFiltersDuringTour = false;
  let rafRepositionId = null;

  // Persistent DOM elements for the Spotlight Tour
  const backdrop = el("div", "tour-backdrop hidden");
  const spotlight = el("div", "tour-spotlight hidden");
  spotlight.setAttribute("aria-hidden", "true");

  const dialog = el("div", "tour-dialog hidden");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "tour-dialog-title");
  dialog.setAttribute("aria-describedby", "tour-dialog-body");
  dialog.tabIndex = -1;

  document.body.append(backdrop, spotlight, dialog);

  function setGuideVisible(visible, { persist = false, scrollIntoView = false, expandMobile = false } = {}) {
    if (!guideHost) return;
    guideHost.classList.toggle("hidden", !visible);
    if (guideToggleBtn) {
      guideToggleBtn.setAttribute("aria-expanded", visible ? "true" : "false");
    }
    if (visible && expandMobile) {
      const body = document.getElementById("guide-body");
      const expandBtn = document.getElementById("guide-mobile-expand");
      if (body) body.classList.remove("mobile-collapsed");
      if (expandBtn) {
        expandBtn.setAttribute("aria-expanded", "true");
        expandBtn.textContent = "Hide details ▴";
      }
    }
    if (persist) {
      if (visible) safeStorageRemove(ONBOARDING_CONFIG.storageKeyDismissed);
      else safeStorageSet(ONBOARDING_CONFIG.storageKeyDismissed, "1");
    }
    if (visible && scrollIntoView) {
      guideHost.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "nearest" });
    }
  }

  function renderPresetButtons(container, { inTour = false } = {}) {
    const grid = el("div", inTour ? "preset-grid preset-grid-tour" : "preset-grid");
    for (const preset of GOAL_PRESETS) {
      const btn = el("button", `preset-btn preset-tone-${preset.tone}`);
      btn.type = "button";
      btn.dataset.presetId = preset.id;
      if (!inTour && activePresetId === preset.id) {
        btn.classList.add("is-active");
      }

      const labelRow = el("span", "preset-label-row");
      labelRow.appendChild(el("span", "preset-dot"));
      labelRow.appendChild(el("span", "preset-label", preset.label));

      const meta = el("span", "preset-meta", preset.meta);
      btn.append(labelRow, meta);

      btn.addEventListener("click", () => {
        activePresetId = preset.id;
        if (inTour) {
          closeTour({ restoreFocus: false });
        }
        onApplyPreset(preset.target);
        updateActivePresetHighlight();
        const targetAnchor = document.getElementById("filter-bar");
        const scrollEl = targetAnchor && !targetAnchor.classList.contains("hidden")
          ? targetAnchor
          : document.getElementById("view-container");
        if (scrollEl) {
          scrollEl.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
        }
      });

      grid.appendChild(btn);
    }
    container.appendChild(grid);
  }

  function updateActivePresetHighlight() {
    if (!guideHost) return;
    for (const btn of guideHost.querySelectorAll(".preset-btn[data-preset-id]")) {
      btn.classList.toggle("is-active", btn.dataset.presetId === activePresetId);
    }
  }

  function buildQuickGuide() {
    if (!guideHost) return;
    guideHost.replaceChildren();

    const header = el("div", "guide-header");
    const intro = el("div", "guide-intro");
    intro.appendChild(el("h2", "guide-title", "New to Compute & Power RegWatch?"));
    intro.appendChild(
      el(
        "p",
        "guide-subtitle",
        "Tracks US compute derivatives (CFTC) alongside the power-market rules shaping data-center supply (FERC, NERC, PJM, ERCOT, PUCs)."
      )
    );

    const actions = el("div", "guide-actions");
    const tourBtn = el("button", "btn btn-primary btn-sm", "Take 60-sec tour");
    tourBtn.type = "button";
    tourBtn.id = "guide-start-tour-btn";
    tourBtn.addEventListener("click", () => startTour(tourBtn));

    const mobileExpandBtn = el("button", "btn btn-outline btn-sm mobile-only", "Explore guide ▾");
    mobileExpandBtn.type = "button";
    mobileExpandBtn.id = "guide-mobile-expand";
    mobileExpandBtn.setAttribute("aria-expanded", "false");
    mobileExpandBtn.setAttribute("aria-controls", "guide-body");

    const hideBtn = el("button", "btn btn-subtle btn-sm", "Hide");
    hideBtn.type = "button";
    hideBtn.setAttribute("aria-label", "Hide site guide");
    hideBtn.addEventListener("click", () => {
      setGuideVisible(false, { persist: true });
      guideToggleBtn?.focus();
    });

    actions.append(tourBtn, mobileExpandBtn, hideBtn);
    header.append(intro, actions);

    // Section A: Clickable Goal Presets
    const presetsSection = el("div", "guide-section");
    presetsSection.appendChild(el("div", "guide-section-label", "Start with a goal"));
    renderPresetButtons(presetsSection, { inTour: false });

    // Section B: 4-View Site Map
    const mapSection = el("div", "guide-section");
    mapSection.appendChild(el("div", "guide-section-label", "How the site is organized"));
    const mapGrid = el("div", "guide-map-grid");
    for (const item of SITE_MAP_ITEMS) {
      const cardBtn = el("button", "guide-map-card");
      cardBtn.type = "button";
      cardBtn.appendChild(el("span", "guide-map-title", item.title));
      cardBtn.appendChild(el("span", "guide-map-desc", item.desc));
      cardBtn.addEventListener("click", () => {
        activePresetId = null;
        updateActivePresetHighlight();
        onNavigateView(item.view);
        const viewEl = document.getElementById("view-container");
        if (viewEl) {
          viewEl.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
        }
      });
      mapGrid.appendChild(cardBtn);
    }
    mapSection.appendChild(mapGrid);

    const bodyWrap = el("div", "guide-body mobile-collapsed");
    bodyWrap.id = "guide-body";
    const orderedSections =
      ONBOARDING_CONFIG.goalPresetsPosition === "end"
        ? [mapSection, presetsSection]
        : [presetsSection, mapSection];
    bodyWrap.append(...orderedSections);

    mobileExpandBtn.addEventListener("click", () => {
      const collapsed = bodyWrap.classList.toggle("mobile-collapsed");
      mobileExpandBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
      mobileExpandBtn.textContent = collapsed ? "Explore guide ▾" : "Hide details ▴";
    });

    guideHost.append(header, bodyWrap);

    const wasDismissed = safeStorageGet(ONBOARDING_CONFIG.storageKeyDismissed) === "1";
    setGuideVisible(!wasDismissed, { persist: false });
  }

  function restoreMobileFiltersIfNeeded() {
    if (!expandedMobileFiltersDuringTour) return;
    const panel = document.getElementById("filter-controls-panel");
    const toggle = document.getElementById("mobile-filters-toggle");
    if (panel) panel.classList.add("mobile-collapsed");
    if (toggle) toggle.setAttribute("aria-expanded", "false");
    expandedMobileFiltersDuringTour = false;
  }

  function getTargetElement(step) {
    if (!step || !step.selector) return null;
    const node = document.querySelector(step.selector);
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    return node;
  }

  function positionSpotlightAndDialog(step) {
    const isMobile = window.innerWidth <= 640;
    const target = getTargetElement(step);

    dialog.classList.remove("tour-dialog-centered", "tour-dialog-sheet");
    dialog.style.top = "";
    dialog.style.left = "";

    if (!target) {
      spotlight.classList.add("hidden");
      backdrop.classList.add("tour-backdrop-dim");
      if (isMobile) {
        dialog.classList.add("tour-dialog-sheet");
      } else {
        dialog.classList.add("tour-dialog-centered");
      }
      return;
    }

    backdrop.classList.remove("tour-backdrop-dim");
    const rect = target.getBoundingClientRect();
    const pad = 6;
    const top = Math.max(4, rect.top - pad);
    const left = Math.max(4, rect.left - pad);
    const width = Math.min(window.innerWidth - left - 4, rect.width + pad * 2);
    const height = Math.min(window.innerHeight - top - 4, rect.height + pad * 2);

    spotlight.style.top = `${top}px`;
    spotlight.style.left = `${left}px`;
    spotlight.style.width = `${Math.max(0, width)}px`;
    spotlight.style.height = `${Math.max(0, height)}px`;
    spotlight.classList.remove("hidden");

    if (isMobile) {
      dialog.classList.add("tour-dialog-sheet");
      return;
    }

    // Measure dialog and place below or above target cleanly within viewport
    const dRect = dialog.getBoundingClientRect();
    const margin = 14;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let dTop = rect.bottom + margin;
    if (dTop + dRect.height > vh - margin) {
      const aboveTop = rect.top - dRect.height - margin;
      dTop = aboveTop >= margin ? aboveTop : Math.max(margin, vh - dRect.height - margin);
    }

    let dLeft = rect.left;
    if (dLeft + dRect.width > vw - margin) {
      dLeft = vw - dRect.width - margin;
    }
    dLeft = Math.max(margin, dLeft);

    dialog.style.top = `${Math.round(dTop)}px`;
    dialog.style.left = `${Math.round(dLeft)}px`;
  }

  function scheduleReposition() {
    if (!tourOpen) return;
    if (rafRepositionId) cancelAnimationFrame(rafRepositionId);
    rafRepositionId = requestAnimationFrame(() => {
      rafRepositionId = null;
      if (!tourOpen) return;
      positionSpotlightAndDialog(steps[stepIndex]);
    });
  }

  function renderTourStep() {
    const step = steps[stepIndex];
    if (!step) {
      closeTour({ restoreFocus: true });
      return;
    }

    // Ensure required view and mobile controls are visible before measuring
    if (step.requiresFeed && typeof onEnsureFeedView === "function") {
      onEnsureFeedView();
    }

    if (step.expandMobileFilters && window.innerWidth <= 640) {
      const panel = document.getElementById("filter-controls-panel");
      const toggle = document.getElementById("mobile-filters-toggle");
      if (panel && panel.classList.contains("mobile-collapsed")) {
        panel.classList.remove("mobile-collapsed");
        if (toggle) toggle.setAttribute("aria-expanded", "true");
        expandedMobileFiltersDuringTour = true;
      }
    } else {
      restoreMobileFiltersIfNeeded();
    }

    dialog.replaceChildren();

    const topBar = el("div", "tour-top-bar");
    topBar.appendChild(el("span", "tour-step-count", `Step ${stepIndex + 1} of ${steps.length}`));
    const closeBtn = el("button", "btn btn-subtle btn-sm tour-close-btn", "Close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close walkthrough");
    closeBtn.addEventListener("click", () => closeTour({ restoreFocus: true }));
    topBar.appendChild(closeBtn);

    const titleEl = el("h2", "tour-title", step.title);
    titleEl.id = "tour-dialog-title";

    const bodyEl = el("p", "tour-body", step.body);
    bodyEl.id = "tour-dialog-body";

    dialog.append(topBar, titleEl, bodyEl);

    if (step.isPresetsStep) {
      renderPresetButtons(dialog, { inTour: true });
    }

    // Progress dots + Back / Next controls
    const footer = el("div", "tour-footer");
    const dots = el("div", "tour-dots");
    dots.setAttribute("aria-label", "Walkthrough progress");
    steps.forEach((s, idx) => {
      const dot = el("button", `tour-dot${idx === stepIndex ? " active" : ""}`);
      dot.type = "button";
      dot.setAttribute("aria-label", `Go to step ${idx + 1}: ${s.title}`);
      if (idx === stepIndex) dot.setAttribute("aria-current", "step");
      dot.addEventListener("click", () => {
        stepIndex = idx;
        renderTourStep();
      });
      dots.appendChild(dot);
    });

    const navBtns = el("div", "tour-nav-btns");
    if (stepIndex > 0) {
      const backBtn = el("button", "btn btn-outline btn-sm", "← Back");
      backBtn.type = "button";
      backBtn.addEventListener("click", () => {
        stepIndex -= 1;
        renderTourStep();
      });
      navBtns.appendChild(backBtn);
    }

    const isLast = stepIndex === steps.length - 1;
    const nextLabel = isLast
      ? "Done"
      : step.isPresetsStep
        ? "Start tour →"
        : "Next →";
    const nextBtn = el("button", "btn btn-primary btn-sm", nextLabel);
    nextBtn.type = "button";
    nextBtn.addEventListener("click", () => {
      if (isLast) {
        closeTour({ restoreFocus: true });
      } else {
        stepIndex += 1;
        renderTourStep();
      }
    });
    navBtns.appendChild(nextBtn);

    footer.append(dots, navBtns);
    dialog.appendChild(footer);

    // Scroll target cleanly into view before positioning
    const target = getTargetElement(step);
    if (step.scrollTop) {
      window.scrollTo({ top: 0, behavior: "auto" });
    } else if (target) {
      const isMobile = window.innerWidth <= 640;
      const rect = target.getBoundingClientRect();
      const stickyOffset = 60;
      const bottomSafe = isMobile ? window.innerHeight * 0.52 : window.innerHeight - 140;
      const outOfView = rect.top < stickyOffset || rect.bottom > bottomSafe;
      if (outOfView) {
        const targetY = Math.max(0, window.scrollY + rect.top - stickyOffset - 8);
        window.scrollTo({
          top: targetY,
          behavior: isMobile || prefersReducedMotion() ? "auto" : "smooth",
        });
      }
    }

    positionSpotlightAndDialog(step);
    requestAnimationFrame(() => {
      if (tourOpen) positionSpotlightAndDialog(step);
    });
    setTimeout(scheduleReposition, prefersReducedMotion() ? 30 : 320);
    nextBtn.focus({ preventScroll: true });
  }

  function startTour(triggerEl) {
    if (typeof onClosePopovers === "function") onClosePopovers();
    returnFocusEl = triggerEl || document.activeElement;
    steps = buildTourSteps();
    stepIndex = 0;
    tourOpen = true;
    backdrop.classList.remove("hidden");
    dialog.classList.remove("hidden");
    renderTourStep();
  }

  function closeTour({ restoreFocus = true } = {}) {
    if (!tourOpen) return;
    tourOpen = false;
    backdrop.classList.add("hidden");
    backdrop.classList.remove("tour-backdrop-dim");
    spotlight.classList.add("hidden");
    dialog.classList.add("hidden");
    restoreMobileFiltersIfNeeded();
    if (restoreFocus && returnFocusEl && typeof returnFocusEl.focus === "function") {
      returnFocusEl.focus();
    }
    returnFocusEl = null;
  }

  function handleKeydown(e) {
    if (!tourOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeTour({ restoreFocus: true });
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      if (stepIndex < steps.length - 1) {
        stepIndex += 1;
        renderTourStep();
      }
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (stepIndex > 0) {
        stepIndex -= 1;
        renderTourStep();
      }
      return;
    }
    if (e.key === "Tab") {
      const focusables = dialog.querySelectorAll(
        'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      );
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
  }

  backdrop.addEventListener("click", () => closeTour({ restoreFocus: true }));
  window.addEventListener("resize", scheduleReposition);
  window.addEventListener("scroll", scheduleReposition, true);
  document.addEventListener("keydown", handleKeydown);

  // Wire header & mobile triggers
  guideToggleBtn?.addEventListener("click", () => {
    const isHidden = guideHost?.classList.contains("hidden");
    setGuideVisible(Boolean(isHidden), { persist: true, scrollIntoView: Boolean(isHidden) });
  });

  mobileGuideBtn?.addEventListener("click", () => {
    if (typeof onClosePopovers === "function") onClosePopovers();
    setGuideVisible(true, { persist: true, scrollIntoView: true, expandMobile: true });
  });

  mobileTourBtn?.addEventListener("click", () => {
    startTour(mobileTourBtn);
  });

  buildQuickGuide();

  return {
    startTour,
    openGuide: () => setGuideVisible(true, { persist: true, scrollIntoView: true }),
    clearActivePreset: () => {
      activePresetId = null;
      updateActivePresetHighlight();
    },
  };
}
