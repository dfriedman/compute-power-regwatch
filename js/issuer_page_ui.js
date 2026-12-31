/**
 * Compute & Power RegWatch — Shared Integrated Issuer Research Dossier Orchestrator (Phase 3.1.1).
 *
 * Composes:
 * - `js/issuer_dossier_registry.js` (single issuer registration driving routes, tabs, discovery)
 * - `js/issuer_dossier_model.js` (pure view-model builder, multi-instrument deal indexing, selection validation)
 * - `js/issuer_dossier_renderers.js` (XSS-safe shared UI renderers with zero CoreWeave hardcoding)
 * - `js/issuer_diagrams_coreweave.js` (CoreWeave-specific legal-structure diagram geometry)
 *
 * Preserves all existing public exports for full backwards compatibility.
 */

import {
  DEFAULT_ISSUER_TABS,
  SUPPORTED_ISSUER_DOSSIERS,
  getEnabledIssuerDossiers,
  getIssuerDisplayConfig,
  getIssuerTabs,
  getRegisteredIssuerDossier,
  isIssuerDossierEnabled,
} from "./issuer_dossier_registry.js?v=20261231f";
import {
  buildFinancingCardMeta,
  buildIssuerDossierModel as buildSharedIssuerDossierModel,
  classifyStressSignalTier,
  formatReviewBasis,
  indexInstrumentsByDeal,
  validateDossierSelection,
} from "./issuer_dossier_model.js?v=20261231f";
import {
  el,
  makeNavLink,
  prefersReducedMotion,
  renderBdcTab,
  renderContextTab,
  renderCreditTab,
  renderIssuerSelector,
  renderSelectionRecoveryBanner,
  renderStructureTab,
  renderUnavailableNotice,
} from "./issuer_dossier_renderers.js?v=20261231f";
import {
  buildCoreWeaveStructureSvg,
  deriveStructureDiagramModel,
} from "./issuer_diagrams_coreweave.js?v=20261231f";
import {
  buildIrenHw3StructureSvg,
  deriveIrenStructureDiagramModel,
  renderIrenEvidenceRegister,
  renderIrenInstrumentsAndCovenantsPanel,
  renderIrenOpeningBriefAndReconciliation,
  renderIrenParentSupportPanel,
} from "./issuer_diagrams_iren.js?v=20261231f";
import { createShareButton } from "./share.js?v=20261231f";
import { isWatched, toggleWatchItem } from "./watchlist.js?v=20261231f";

export const ISSUER_TABS = DEFAULT_ISSUER_TABS;

export {
  SUPPORTED_ISSUER_DOSSIERS,
  buildFinancingCardMeta,
  classifyStressSignalTier,
  deriveIrenStructureDiagramModel,
  deriveStructureDiagramModel,
  getEnabledIssuerDossiers,
  getIssuerDisplayConfig,
  getIssuerTabs,
  getRegisteredIssuerDossier,
  indexInstrumentsByDeal,
  isIssuerDossierEnabled,
  validateDossierSelection,
};

const DIAGRAM_RENDERERS = new Map([
  ["coreweave_structure_v1", buildCoreWeaveStructureSvg],
  ["iren_hw3_structure_v1", buildIrenHw3StructureSvg],
]);

/**
 * Pure, testable dossier view-model builder (backwards-compatible wrapper that
 * attaches issuer-specific diagram derivations when registered).
 */
export function buildIssuerDossierModel(groupId, data = {}, opts = {}) {
  const model = buildSharedIssuerDossierModel(groupId, data, opts);
  if (model.status !== "error" && model.status !== "unavailable") {
    if (model.dossierConfig?.diagramId === "coreweave_structure_v1") {
      model.structureDiagram = deriveStructureDiagramModel(model);
    } else if (model.dossierConfig?.diagramId === "iren_hw3_structure_v1") {
      model.structureDiagram = deriveIrenStructureDiagramModel(model);
    }
  }
  return model;
}

/**
 * Main SPA View Renderer for `#issuer/<groupId>`.
 */
export function renderIssuerDossierView(groupId, data, opts = {}) {
  const wrap = el("div", "issuer-page");
  wrap.id = "issuer-dossier-page";

  const model = buildIssuerDossierModel(groupId, data, {
    loaded: opts.loaded,
    errors: opts.errors,
    asOf: opts.asOf,
    knownBy: opts.knownBy,
    dossierConfig: opts.dossierConfig,
  });

  if (model.status === "unavailable") {
    const box = el("section", "issuer-card issuer-error-card");
    box.id = "issuer-error-state";
    box.setAttribute("role", "alert");
    box.appendChild(el("h2", "issuer-title", "Issuer Relationship Graph Unavailable"));
    box.appendChild(el("p", "issuer-muted", model.error.message));
    if (typeof opts.onRetry === "function") {
      const btn = el("button", "btn btn-primary btn-sm", "Retry load");
      btn.type = "button";
      btn.addEventListener("click", opts.onRetry);
      box.appendChild(btn);
    }
    wrap.appendChild(box);
    return wrap;
  }

  if (model.status === "error") {
    const box = el("section", "issuer-card issuer-error-card");
    box.id = "issuer-error-state";
    box.setAttribute("role", "alert");
    box.appendChild(el("span", "issuer-kicker", "Unknown Issuer Dossier"));
    box.appendChild(el("h2", "issuer-title", `No issuer dossier found for "${groupId}"`));
    box.appendChild(el("p", "issuer-muted", model.error?.message || "Requested issuer is not registered."));
    const act = el("div", "issuer-card-actions");
    for (const cfg of getEnabledIssuerDossiers()) {
      act.appendChild(
        makeNavLink(`#issuer/${encodeURIComponent(cfg.groupId)}`, `Open ${cfg.navLabel} →`, "btn btn-primary btn-sm")
      );
    }
    act.appendChild(makeNavLink("#exposure?mode=stress", "Back to Stress Radar", "btn btn-outline btn-sm"));
    box.appendChild(act);
    wrap.appendChild(box);
    return wrap;
  }

  const tabs = model.dossierConfig?.tabs || DEFAULT_ISSUER_TABS;
  const initSelection = validateDossierSelection(model, opts.params || {});

  const uiState = {
    tab: initSelection.tab,
    scopeKind: initSelection.scopeKind,
    scopeId: initSelection.scopeId,
    dealId: initSelection.dealId,
    tranche: initSelection.tranche,
    explainId: null,
    cohort: initSelection.cohort,
    posKey: initSelection.posKey,
    selectionWarnings: initSelection.warnings,
  };

  // Optional multi-issuer selector bar (auto-renders once 2+ dossiers are enabled,
  // excluding unregistered/generic fallback dossiers so test-only fixtures remain isolated)
  if (!model.dossierConfig?.isGenericFallback) {
    const switcherBar = renderIssuerSelector(model.groupId, opts.onSwitchIssuer);
    if (switcherBar) wrap.appendChild(switcherBar);
  }

  // 1. Dossier Header & Scope Guardrail
  const header = el("section", "issuer-header-card");
  const headTop = el("div", "issuer-header-top");
  const titleBlock = el("div", "issuer-title-block");

  const eyebrowRow = el("div", "issuer-eyebrow-row");
  eyebrowRow.appendChild(
    el("span", "issuer-kicker", model.dossierConfig?.headerKicker || "Integrated Issuer Research Dossier")
  );
  if (model.display.primaryTicker) {
    eyebrowRow.appendChild(el("span", "issuer-ticker-badge", model.display.primaryTicker));
  }
  eyebrowRow.appendChild(
    el(
      "span",
      "issuer-vintage-badge",
      `Snapshot as of ${model.asOf} · Public filings through ${model.knownBy} · ${formatReviewBasis(model.versions?.reviewBasis)}`
    )
  );
  titleBlock.appendChild(eyebrowRow);
  titleBlock.appendChild(
    el("h2", "issuer-title", model.dossierConfig?.headingOverride || model.display.displayName || model.groupId)
  );
  titleBlock.appendChild(
    el(
      "p",
      "issuer-subtitle",
      `Discovery grouping across ${model.memberEntities.length} distinct legal entities and ${model.instruments.length} financing/support instruments. No consolidated debt figure is computed across separate obligors or mixed balance measures.`
    )
  );
  headTop.appendChild(titleBlock);

  const actions = el("div", "issuer-header-actions");
  if (model.display.primaryTicker) {
    const tk = model.display.primaryTicker;
    const watched = isWatched("issuers", tk);
    const watchBtn = el(
      "button",
      `btn btn-outline btn-sm watch-toggle-btn${watched ? " is-watched" : ""}`,
      watched ? `★ Watching ${tk}` : `☆ Watch ${tk}`
    );
    watchBtn.type = "button";
    watchBtn.dataset.watchKind = "issuers";
    watchBtn.dataset.watchId = tk;
    watchBtn.setAttribute("aria-pressed", watched ? "true" : "false");
    watchBtn.addEventListener("click", () => {
      const res = toggleWatchItem("issuers", tk);
      watchBtn.classList.toggle("is-watched", res.watched);
      watchBtn.setAttribute("aria-pressed", res.watched ? "true" : "false");
      watchBtn.textContent = res.watched ? `★ Watching ${tk}` : `☆ Watch ${tk}`;
    });
    actions.appendChild(watchBtn);
  }

  actions.appendChild(
    createShareButton({
      getShareData: () => ({
        url: typeof window !== "undefined" ? window.location.hash || `#issuer/${model.groupId}` : `#issuer/${model.groupId}`,
        title: `${model.display.displayName} Issuer Research Dossier — Compute & Power RegWatch`,
        text: `Legal entity structure, scoped credit support, and primary SEC filings for ${model.display.displayName}.`,
      }),
      className: "btn btn-outline btn-sm share-trigger-btn",
    })
  );
  headTop.appendChild(actions);
  header.appendChild(headTop);

  // KPI Summary Strip (counts & honest unavailable markers — zero summed debt!)
  const rs = model.reviewSummary;
  if (model.dossierConfig?.showKpiStrip !== false) {
    const kpiStrip = el("div", "issuer-kpi-strip");
    const kpis = [
      { label: "Legal Entities", val: String(model.memberEntities.length), sub: "Distinct obligors & related entities" },
      { label: "Instruments & Support", val: String(model.instruments.length), sub: "Commitments & notes kept separate" },
      {
        label: "Legal Assertions",
        val: rs.acceptedLegalRoles > 0 ? `${rs.acceptedLegalRoles} confirmed` : "0 confirmed",
        sub:
          rs.pendingLegalRoles > 0
            ? rs.pendingInstrumentLinks > 0 || rs.pendingThirdPartyRoles > 0
              ? `${rs.pendingLegalRoles} total pending (${rs.pendingEntityRoles} group-entity${rs.pendingInstrumentLinks > 0 ? ` · ${rs.pendingInstrumentLinks} instrument-link` : ""}${rs.pendingThirdPartyRoles > 0 ? ` · ${rs.pendingThirdPartyRoles} counterparty/agent` : ""})`
              : `${rs.pendingLegalRoles} pending editorial review`
            : "All primary-sourced assertions reviewed",
      },
    ];
    if (model.dossierConfig?.showBdcTab !== false || model.bdc.scopedPositions.length > 0) {
      kpis.push({
        label: "BDC Facility Links",
        val: rs.confirmedBdcLinks > 0 ? `${rs.confirmedBdcLinks} confirmed` : "0 confirmed",
        sub: model.bdc.available
          ? `${rs.pendingBdcCandidates} pending · ${rs.unresolvedBdcRows} unresolved · ${rs.conflictBdcRows} held`
          : `${rs.pendingBdcCandidates} pending · live BDC tape unavailable`,
      });
    }
    kpis.push({
      label: "Financing Tape Split",
      val: model.credit.available
        ? `${model.credit.directBorrowerDeals.length} direct · ${model.credit.tenantRelatedDeals.length} tenant`
        : "Unavailable",
      sub: model.credit.available
        ? "Counterparty debt strictly isolated"
        : "Financing Tape failed to load",
      unavailable: !model.credit.available,
    });
    for (const k of kpis) {
      const kEl = el("div", `issuer-kpi-cell${k.unavailable ? " is-unavailable" : ""}`);
      kEl.appendChild(el("div", "issuer-kpi-label", k.label));
      kEl.appendChild(el("div", "issuer-kpi-val", k.val));
      kEl.appendChild(el("div", "issuer-kpi-sub", k.sub));
      kpiStrip.appendChild(kEl);
    }
    header.appendChild(kpiStrip);
  }

  // Dataset degradation banner
  if (model.unavailableDatasets.length > 0) {
    header.appendChild(
      renderUnavailableNotice(
        "Partial Data Notice",
        `Some supporting datasets failed to load (${model.unavailableDatasets.join(", ")}). Affected counts and panels are marked Unavailable rather than zero.`,
        opts.onRetry
      )
    );
  }

  // Transparent Review Status Banner
  if (rs.pendingLegalRoles > 0 || rs.pendingBdcCandidates > 0 || rs.conflictBdcRows > 0) {
    const banner = el("div", "issuer-review-banner");
    banner.setAttribute("role", "note");
    banner.appendChild(el("strong", "", "Editorial Review Status: "));
    const breakoutParts = [`${rs.pendingEntityRoles} group-entity`];
    if (rs.pendingInstrumentLinks > 0) breakoutParts.push(`${rs.pendingInstrumentLinks} instrument-to-instrument`);
    if (rs.pendingThirdPartyRoles > 0) breakoutParts.push(`${rs.pendingThirdPartyRoles} third-party/agent/counterparty`);
    const scopeBreakout =
      rs.pendingInstrumentLinks > 0 || rs.pendingThirdPartyRoles > 0
        ? ` (${breakoutParts.join(" + ")} = ${rs.pendingLegalRoles} total across all scoped entities & instruments)`
        : "";
    const bdcClause =
      rs.pendingBdcCandidates > 0 || rs.unresolvedBdcRows > 0 || rs.conflictBdcRows > 0
        ? ` and ${rs.pendingBdcCandidates} candidate BDC facility mapping${rs.pendingBdcCandidates === 1 ? "" : "s"} remain pending editorial review, alongside ${rs.unresolvedBdcRows} unresolved and ${rs.conflictBdcRows} conflicted/held BDC position${rs.conflictBdcRows === 1 ? "" : "s"}.`
        : " remain pending editorial review.";
    banner.appendChild(
      document.createTextNode(
        `In the ${model.asOf} public snapshot, ${rs.pendingLegalRoles} primary-sourced legal assertion${rs.pendingLegalRoles === 1 ? "" : "s"}${scopeBreakout}${bdcClause} Proposed items are shown transparently in Pending Editorial Review panels with primary SEC links and automatically move into confirmed legal tables once accepted.`
      )
    );
    header.appendChild(banner);
  }

  wrap.appendChild(header);

  // Explicit selection-recovery banner host (for unknown/incompatible deep-link params)
  const warnHost = el("div", "issuer-warning-host");
  wrap.appendChild(warnHost);

  // 2. Sub-Tab Navigation
  const tabBar = el("div", "issuer-tab-bar");
  tabBar.setAttribute("role", "tablist");
  tabBar.setAttribute("aria-label", `${model.display.displayName} dossier sections`);

  const panelHost = el("div", "issuer-panel-host");

  const defaultTabId = model.dossierConfig?.defaultTab || tabs[0]?.id || "structure";
  const emitParams = (replace = false) => {
    if (typeof opts.onParamsChange !== "function") return;
    const next = {};
    if (uiState.tab && uiState.tab !== defaultTabId) next.tab = uiState.tab;
    if (uiState.scopeKind === "instrument" && uiState.scopeId) next.instrument = uiState.scopeId;
    else if (
      uiState.tab === "structure" &&
      uiState.scopeKind === "entity" &&
      uiState.scopeId &&
      uiState.scopeId !== model.memberEntities[0]?.entityId
    ) {
      next.entity = uiState.scopeId;
    }
    if (uiState.dealId) next.deal = uiState.dealId;
    if (uiState.tranche) next.tranche = uiState.tranche;
    if (uiState.tab === "bdc") {
      if (uiState.cohort && uiState.cohort !== "ALL") next.cohort = uiState.cohort;
      if (uiState.posKey) next.pos = uiState.posKey;
    }
    opts.onParamsChange(next, { replace });
  };

  const renderSelectionWarnings = () => {
    warnHost.replaceChildren();
    if (uiState.selectionWarnings && uiState.selectionWarnings.length > 0) {
      const banner = renderSelectionRecoveryBanner(model, uiState.selectionWarnings, () => {
        uiState.selectionWarnings = [];
        uiState.tab = defaultTabId;
        uiState.scopeKind = "entity";
        uiState.scopeId = model.memberEntities[0]?.entityId || "";
        uiState.dealId = null;
        uiState.tranche = null;
        uiState.posKey = null;
        emitParams(true);
        renderActivePanel();
      });
      if (banner) warnHost.appendChild(banner);
    }
  };

  const diagramRenderer = model.dossierConfig?.diagramId
    ? DIAGRAM_RENDERERS.get(model.dossierConfig.diagramId) || null
    : null;

  const renderActivePanel = (renderOpts = {}) => {
    renderSelectionWarnings();
    for (const btn of tabBar.querySelectorAll(".issuer-tab-btn")) {
      const isAct = btn.dataset.tabId === uiState.tab;
      btn.classList.toggle("is-active", isAct);
      btn.setAttribute("aria-selected", isAct ? "true" : "false");
    }
    panelHost.replaceChildren();
    const onStateChange = (patch, changeOpts = {}) => {
      Object.assign(uiState, patch);
      uiState.selectionWarnings = [];
      emitParams(true);
      renderActivePanel(changeOpts);
    };
    if (uiState.tab === "credit") {
      if (model.dossierConfig?.diagramId === "iren_hw3_structure_v1") {
        panelHost.appendChild(renderIrenInstrumentsAndCovenantsPanel(model, uiState, onStateChange));
      }
      panelHost.appendChild(
        renderCreditTab(model, opts.onRetry, {
          onSelectInstrument: (insId) => {
            uiState.tab = model.dossierConfig?.diagramId === "iren_hw3_structure_v1" ? "credit" : "structure";
            uiState.scopeKind = "instrument";
            uiState.scopeId = insId;
            uiState.explainId = null;
            uiState.selectionWarnings = [];
            emitParams(false);
            renderActivePanel({ scrollToInspector: true });
          },
        })
      );
    } else if (uiState.tab === "support") {
      panelHost.appendChild(renderIrenParentSupportPanel(model, uiState, onStateChange));
    } else if (uiState.tab === "bdc") {
      panelHost.appendChild(renderBdcTab(model, uiState, onStateChange, opts.onRetry));
    } else if (uiState.tab === "context") {
      if (model.dossierConfig?.diagramId === "iren_hw3_structure_v1") {
        panelHost.appendChild(renderIrenEvidenceRegister(model));
      }
      panelHost.appendChild(renderContextTab(model, opts.onRetry));
    } else {
      if (model.dossierConfig?.diagramId === "iren_hw3_structure_v1") {
        panelHost.appendChild(
          renderIrenOpeningBriefAndReconciliation(model, uiState, (navPatch) => {
            Object.assign(uiState, navPatch);
            uiState.selectionWarnings = [];
            emitParams(false);
            renderActivePanel();
          })
        );
      }
      panelHost.appendChild(renderStructureTab(model, uiState, onStateChange, { renderDiagram: diagramRenderer }));
      if (renderOpts.scrollToInspector) {
        const insp = panelHost.querySelector("#issuer-scope-inspector");
        if (insp && typeof insp.scrollIntoView === "function") {
          insp.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
          if (typeof insp.focus === "function") {
            try {
              insp.focus({ preventScroll: true });
            } catch {
              // ignore
            }
          }
        }
      }
    }
  };

  for (const t of tabs) {
    const btn = el("button", `issuer-tab-btn${uiState.tab === t.id ? " is-active" : ""}`, t.label);
    btn.type = "button";
    btn.role = "tab";
    btn.dataset.tabId = t.id;
    btn.setAttribute("aria-selected", uiState.tab === t.id ? "true" : "false");
    btn.addEventListener("click", () => {
      if (uiState.tab === t.id) return;
      uiState.tab = t.id;
      uiState.selectionWarnings = [];
      emitParams(false);
      renderActivePanel();
    });
    tabBar.appendChild(btn);
  }

  wrap.appendChild(tabBar);
  wrap.appendChild(panelHost);

  // 3. Footer Scope & Limitations Box + Expandable Snapshot Metadata
  if (model.limitations.length > 0) {
    const foot = el("section", "issuer-limitations-card");
    foot.appendChild(el("h3", "issuer-mini-heading", "Dossier Scope & Methodology Guardrails"));
    const ul = el("ul", "issuer-lim-list");
    for (const lim of model.limitations) {
      let txt = lim;
      if (
        /^Review pending:/i.test(String(lim || "")) &&
        rs.pendingLegalRoles > rs.pendingEntityRoles
      ) {
        txt = `${lim} (Group-entity scope: ${rs.pendingEntityRoles}; full dossier total across all scoped entities, instruments & counterparties: ${rs.pendingLegalRoles} = ${rs.pendingEntityRoles} group-entity + ${rs.pendingInstrumentLinks} instrument-link + ${rs.pendingThirdPartyRoles} counterparty/agent.)`;
      }
      ul.appendChild(el("li", "", txt));
    }
    foot.appendChild(ul);

    const metaDet = el("details", "issuer-tech-details");
    metaDet.appendChild(el("summary", "issuer-tech-summary", "Snapshot & Registry Technical Metadata"));
    const dl = el("dl", "issuer-kv-grid issuer-tech-kv");
    dl.append(el("dt", "", "Group ID"), el("dd", "", model.groupId));
    dl.append(el("dt", "", "Snapshot Dates"), el("dd", "", `asOf=${model.asOf} · knownBy=${model.knownBy}`));
    if (model.versions?.reviewedAsOf) {
      dl.append(
        el("dt", "", "Review Basis"),
        el("dd", "", `${model.versions.reviewBasis || "contemporaneous"} (reviewedAsOf=${model.versions.reviewedAsOf})`)
      );
    }
    if (model.versions?.schemaVersion) {
      dl.append(
        el("dt", "", "Schema / Registry"),
        el("dd", "", `v${model.versions.schemaVersion} / v${model.versions.registryVersion || "1.0.0"}`)
      );
    }
    metaDet.appendChild(dl);
    foot.appendChild(metaDet);

    wrap.appendChild(foot);
  }

  renderActivePanel();
  return wrap;
}
