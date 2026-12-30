/**
 * Compute & Power RegWatch — First-time Quick Guide & Interactive Spotlight Tour.
 * Zero-dependency, XSS-safe (textContent/createElement only), keyboard-accessible.
 *
 * To move the clickable goal presets between the beginning and end of BOTH
 * the inline Quick Guide and the Interactive Spotlight Tour, flip
 * ONBOARDING_CONFIG.goalPresetsPosition between "start" and "end".
 */

import { ROLE_PLAYBOOKS } from "./roles.js?v=20261230c";

export const ONBOARDING_CONFIG = {
  goalPresetsPosition: "end", // "start" | "end"
  storageKeyDismissed: "cprw-guide-dismissed",
};

export const GOAL_PRESETS = ROLE_PLAYBOOKS.map((role) => ({
  id: role.id,
  label: role.shortLabel,
  meta: role.meta,
  tone: role.tone,
  target: role.target,
}));

const SITE_MAP_ITEMS = [
  {
    view: "overview",
    title: "Overview",
    desc: "Live credit stress indicators, 8 research questions, and recent primary research & regulatory developments.",
  },
  {
    view: "feed",
    market: "power",
    title: "Power",
    desc: "Power Wire, Proceedings, Deadlines, 27 Power Tariffs, 12-Hub Siting & Queues & Exposure Matrix.",
  },
  {
    view: "feed",
    market: "compute",
    title: "Compute",
    desc: "Compute Wire, Proceedings, Deadlines, Trading Venues, Hedge Simulator & Exposure Matrix.",
  },
  {
    view: "exposure",
    exposureMode: "stress",
    title: "Credit",
    desc: "Stress Radar, Financing Deals (EDGAR Credit Tape), BDC Holdings, Insurer Holdings (Schedule D), Issuer Comparisons & Exposure Matrix.",
  },
  {
    view: "exposure",
    exposureMode: "shell_model",
    title: "Models",
    desc: "Powered Shell, GPU SPV, GPU Hedge & DSCR, Utility Collateral & Insurer RBC interactive financial models.",
  },
  {
    view: "research",
    title: "Research",
    desc: "Reports & Scenarios, Research Notes, Monday Briefs, Open Data & Methodology.",
  },
];

const SPOTLIGHT_STOPS = [
  {
    id: "views",
    view: "overview",
    selector: ".primary-nav",
    dialogBelowSelector: "#sub-nav",
    scrollTop: true,
    title: "Six pillars: Overview, Power, Compute, Credit, Models & Research",
    body: "Start on Overview for live credit stress indicators and research questions, or jump directly to Power, Compute, Credit, Models, or Research. Press / anywhere to open Search RegWatch.",
  },
  {
    id: "wire",
    view: "feed",
    requiresFeed: true,
    selector: "#filter-bar",
    expandMobileFilters: true,
    title: "Scoped Briefing, Direct-Compute toggle & source-verified Wire",
    body: "Each market hub includes cross-market bridge items by default—switch to Compute Markets and click Direct Compute only for strict compute filings, press / to search, or filter by Agency, Impact, Recency, or Primary only.",
  },
  {
    id: "compute",
    view: "matrix",
    market: "compute",
    matrixMode: "venues",
    selector: "#sub-nav",
    scrollTop: true,
    title: "Compute Markets: venues, GPU Hedge Sim & filings",
    body: "Compare regulated compute derivatives venues across CFTC, FCA, ESMA & ASIC, model GPU futures hedges on GPU Hedge Sim, or switch to Power Markets for 27 large-load utility tariffs and 12-hub siting.",
  },
  {
    id: "credit",
    view: "exposure",
    exposureMode: "credit",
    selector: "#sub-nav",
    scrollTop: true,
    title: "Credit & Models: primary tapes, stress radar & live models",
    body: "Credit houses the EDGAR Credit Tape, Neocloud Stress Radar, Private-Credit BDC Tape (49 positions), Insurer Schedule D (127 CUSIPs / $4.24B BACV), Issuer Comps, and Exposure Matrix—while Models houses the Powered-Shell, GPU SPV, and Insurer RBC financial models plus the Collateral Calculator.",
  },
  {
    id: "research",
    view: "research",
    selector: "#updates-btn",
    scrollTop: true,
    title: "Research reports, Open Data, Source Directory & updates",
    body: "Read Reports 01–07 (Executive Brief + Full Dossier toggle) and Research Note 01, explore all 75 agencies & 36 collectors in About → Source Directory, or grab raw JSON/CSV/RSS feeds in Open Data and Get updates.",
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
        ? "This tracker pairs US, UK, Canada, EU/Nordics, Australia & APAC compute derivatives (CFTC, FCA, ESMA, ASIC) and BIS export controls with the power-market rules shaping data-center supply. Pick a shortcut below to jump right in, or click Start tour for a 60-second walkthrough."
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
        "Tracks US, UK, Canada, EU/Nordics, Australia & APAC compute derivatives, BIS export controls, SEC AI credit filings, Neocloud Stress Radar, and data-center power-market rules (75 agencies in About → Source Directory)."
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
    presetsSection.appendChild(el("div", "guide-section-label", "Start by role"));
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
        onNavigateView(item.view, {
          market: item.market,
          matrixMode: item.matrixMode,
          exposureMode: item.exposureMode,
        });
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

    // Collapsed by default on first visit so visitors hit Next Catalysts & The Wire immediately
    setGuideVisible(false, { persist: false });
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
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    const pad = 6;
    const top = Math.max(4, rect.top - pad);
    const left = Math.max(4, rect.left - pad);
    const width = Math.min(vw - left - 4, rect.width + pad * 2);
    const height = Math.min(vh - top - 4, rect.height + pad * 2);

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

    let anchorBottom = rect.bottom;
    if (step.dialogBelowSelector) {
      const belowNode = document.querySelector(step.dialogBelowSelector);
      if (belowNode) {
        const belowRect = belowNode.getBoundingClientRect();
        if (belowRect.height > 0 && belowRect.bottom > anchorBottom) {
          anchorBottom = belowRect.bottom;
        }
      }
    }

    let dTop = anchorBottom + margin;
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
    if (step.view && typeof onNavigateView === "function") {
      onNavigateView(step.view, {
        exposureMode: step.exposureMode || null,
        matrixMode: step.matrixMode || null,
        market: step.market || null,
      });
    } else if (step.requiresFeed && typeof onEnsureFeedView === "function") {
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
          behavior: "auto",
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
    if (typeof onClosePopovers === "function") onClosePopovers();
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
