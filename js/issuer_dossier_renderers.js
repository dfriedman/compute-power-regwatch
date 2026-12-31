/**
 * Compute & Power RegWatch — Shared Issuer Dossier DOM Renderers (Phase 3.1.1).
 *
 * Strictly XSS-safe (`createElement` / `createElementNS` / `textContent` only;
 * zero raw HTML), issuer-agnostic UI renderers shared across all issuer research
 * dossiers (CoreWeave, future Hardware 3 / IREN, and generic test-only issuers).
 *
 * Guardrails:
 * - Never recomputes dispersion, infers support, parses display labels, or promotes records.
 * - Uses `js/methodology_render.js` for all methodology-backed signals and cohorts.
 * - Contains zero hardcoded CoreWeave or single-issuer assumptions.
 */

import {
  AMOUNT_STATUS_LABELS,
  ENTITY_TYPE_LABELS,
  LIMIT_STATUS_LABELS,
  MEASURE_LABELS,
  METHODOLOGY_GOVERNED_COHORTS,
  RELATION_DISPLAY_LABELS,
  buildFinancingCardMeta,
  deriveInstrumentDisplayTitle,
  entityRoles,
  explain,
  formatCapacity,
  formatCohortName,
  formatInstrumentKind,
  formatMeasureAmount,
  formatOperativeStatus,
  formatPredicate,
  formatResolutionBadge,
  formatReviewStatusLabel,
  formatSourceLabel,
  getMonetaryDimensionError,
  instrumentContext,
  resolveHumanTargetName,
} from "./issuer_dossier_model.js?v=20261231f";
import { getEnabledIssuerDossiers } from "./issuer_dossier_registry.js?v=20261231f";
import { renderMethodologySurface } from "./methodology_render.js?v=20261231f";
import { fmtUsdM } from "./overview_ui.js?v=20261231f";

const SVG_NS = "http://www.w3.org/2000/svg";

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

export function safeExternalUrl(raw) {
  const s = String(raw || "").trim();
  return /^https?:\/\//i.test(s) ? s : null;
}

export function safeRelativeOrHashHref(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s.startsWith("#")) return s;
  if (/^https?:\/\//i.test(s)) return s;
  if (!s.includes("://") && !/^javascript:/i.test(s) && !/^data:/i.test(s)) return s;
  return null;
}

export function makeExtLink(href, label, className = "issuer-ext-link") {
  const safe = safeExternalUrl(href);
  if (!safe) return el("span", className, label);
  const a = el("a", className, label);
  a.href = safe;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

export function makeNavLink(href, label, className = "btn btn-outline btn-sm") {
  const safe = safeRelativeOrHashHref(href);
  const a = el("a", className, label);
  a.href = safe || "#overview";
  return a;
}

export function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function renderUnavailableNotice(title, message, onRetry) {
  const box = el("div", "issuer-unavailable-box");
  box.setAttribute("role", "alert");
  const copy = el("div", "issuer-unavailable-copy");
  copy.appendChild(el("strong", "", `${title} unavailable: `));
  copy.appendChild(document.createTextNode(message || "This dataset failed to load."));
  box.appendChild(copy);
  if (typeof onRetry === "function") {
    const btn = el("button", "btn btn-outline btn-sm", "Retry load");
    btn.type = "button";
    btn.addEventListener("click", onRetry);
    box.appendChild(btn);
  }
  return box;
}

/**
 * Render an explicit recovery banner when a URL requests an unknown or incompatible
 * entity, instrument, transaction, position, or tab for the active issuer.
 */
export function renderSelectionRecoveryBanner(model, warnings, onResetSelection) {
  if (!Array.isArray(warnings) || warnings.length === 0) return null;
  const box = el("div", "issuer-unavailable-box issuer-selection-warning");
  box.id = "issuer-selection-warning";
  box.setAttribute("role", "alert");
  const copy = el("div", "issuer-unavailable-copy");
  copy.appendChild(el("strong", "", "Requested selection unavailable: "));
  copy.appendChild(document.createTextNode(warnings.map((w) => w.message).join(" ")));
  box.appendChild(copy);
  if (typeof onResetSelection === "function") {
    const btn = el("button", "btn btn-outline btn-sm", `Reset to ${model.display.displayName} overview`);
    btn.type = "button";
    btn.addEventListener("click", onResetSelection);
    box.appendChild(btn);
  }
  return box;
}

/**
 * Render an issuer dossier selector strip whenever 2+ dossiers are enabled.
 */
export function renderIssuerSelector(currentGroupId, onSwitchIssuer) {
  const enabled = getEnabledIssuerDossiers();
  if (enabled.length < 2) return null;
  const nav = el("nav", "issuer-switcher-bar");
  nav.setAttribute("aria-label", "Switch issuer dossier");
  nav.appendChild(el("span", "issuer-switcher-bar-label", "Issuer Dossiers:"));
  for (const cfg of enabled) {
    const active = cfg.groupId === currentGroupId;
    const href = `#issuer/${encodeURIComponent(cfg.groupId)}`;
    const a = el("a", `issuer-switcher-pill${active ? " is-active" : ""}`, cfg.navLabel || cfg.groupId);
    a.href = href;
    a.dataset.issuerGroup = cfg.groupId;
    if (active) a.setAttribute("aria-current", "page");
    if (typeof onSwitchIssuer === "function") {
      a.addEventListener("click", (e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        onSwitchIssuer(cfg.groupId);
      });
    }
    nav.appendChild(a);
  }
  return nav;
}

/**
 * Inline Explain & Evidence Provenance Drawer (preserves full technical IDs inside expandable details).
 */
export function renderExplainPanel(model, targetId, opts, onClose) {
  const res = explain(model.snapshot, targetId, null, opts);
  const box = el("div", "issuer-explain-drawer");
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", "Primary evidence and provenance");

  const head = el("div", "issuer-explain-head");
  const titleWrap = el("div", "issuer-explain-title-wrap");
  titleWrap.appendChild(el("span", "issuer-explain-kicker", "Primary Evidence & Provenance"));
  head.appendChild(titleWrap);

  const closeBtn = el("button", "btn btn-subtle btn-sm", "Close ✕");
  closeBtn.type = "button";
  closeBtn.addEventListener("click", onClose);
  head.appendChild(closeBtn);
  box.appendChild(head);

  if (res.status === "error") {
    box.appendChild(el("p", "issuer-muted", res.error?.message || "Unable to load explanation."));
    return box;
  }

  const rec = res.records || {};
  const metaGrid = el("dl", "issuer-kv-grid");
  const addKv = (k, v) => {
    if (v === undefined || v === null || v === "") return;
    metaGrid.appendChild(el("dt", "", k));
    metaGrid.appendChild(el("dd", "", String(v)));
  };

  if (rec.recordType === "mapping") {
    addKv("Attribution Status", formatResolutionBadge(rec.resolution, rec.reviewStatus).label);
    addKv("Review Status", formatReviewStatusLabel(rec.reviewStatus));
    addKv(
      "Attributed Facility",
      rec.targetId ? model.names.instruments.get(rec.targetId) || rec.targetId : "None (unattributed publicly)"
    );
    if (rec.reason) addKv("Documentary Basis", rec.reason);
  } else {
    const asr = rec.assertion || {};
    addKv("Legal Role", formatPredicate(asr.predicate));
    addKv("Review Status", formatReviewStatusLabel(rec.reviewStatus));
    addKv("Operative Status", formatOperativeStatus(rec.operativeStatus));
    if (rec.dates?.effectiveFrom) {
      addKv("Effective Window", `${rec.dates.effectiveFrom} → ${rec.dates.effectiveTo || "open"}`);
    }
    if (rec.dates?.availableOn) addKv("Publicly Disclosed On", rec.dates.availableOn);
    if (rec.rationale) addKv("Documented Rationale", rec.rationale);
    if (asr.scope?.covered) addKv("Covered Scope", asr.scope.covered);
    if (asr.scope?.conditions) addKv("Conditions & Triggers", asr.scope.conditions);
    if (asr.scope?.release) addKv("Release Terms", asr.scope.release);
    if (asr.scope?.savingsClause) addKv("Savings / Cap Clause", asr.scope.savingsClause);
  }
  box.appendChild(metaGrid);

  if (Array.isArray(res.evidenceRefs) && res.evidenceRefs.length > 0) {
    const srcWrap = el("div", "issuer-explain-sources");
    srcWrap.appendChild(el("div", "issuer-sub-label", "Primary Source Filings"));
    const ul = el("ul", "issuer-source-list");
    for (const s of res.evidenceRefs) {
      const li = el("li", "");
      const title = formatSourceLabel(s);
      li.appendChild(makeExtLink(s.url, `${title} ↗`, "issuer-source-link"));
      const subParts = [];
      if (s.filingDate) subParts.push(`Filed ${s.filingDate}`);
      if (s.accessionNumber) subParts.push(`Accession ${s.accessionNumber}`);
      if (subParts.length) li.appendChild(el("span", "issuer-source-meta", ` (${subParts.join(" · ")})`));
      if (s.discrepancyNote) {
        li.appendChild(el("div", "issuer-cell-warn", `Index discrepancy preserved: ${s.discrepancyNote}`));
      }
      ul.appendChild(li);
    }
    srcWrap.appendChild(ul);
    box.appendChild(srcWrap);
  }

  if (Array.isArray(res.limitations) && res.limitations.length > 0) {
    const limWrap = el("div", "issuer-explain-lims");
    limWrap.appendChild(el("div", "issuer-sub-label", "Scope & Limitations"));
    const ul = el("ul", "issuer-lim-list");
    for (const lim of res.limitations) {
      ul.appendChild(el("li", "", lim));
    }
    limWrap.appendChild(ul);
    box.appendChild(limWrap);
  }

  const techDetails = el("details", "issuer-tech-details");
  techDetails.appendChild(el("summary", "issuer-tech-summary", "Technical Identifiers & Snapshot Metadata"));
  const techGrid = el("dl", "issuer-kv-grid issuer-tech-kv");
  const addTech = (k, v) => {
    if (v === undefined || v === null || v === "") return;
    techGrid.appendChild(el("dt", "", k));
    techGrid.appendChild(el("dd", "", String(v)));
  };
  addTech("Record ID", targetId);
  if (res.scope?.revisionId) addTech("Revision ID", res.scope.revisionId);
  if (rec.assertion?.predicate) addTech("Predicate", rec.assertion.predicate);
  if (rec.reviewStatus) addTech("reviewStatus", rec.reviewStatus);
  if (rec.evidenceStatus) addTech("evidenceStatus", rec.evidenceStatus);
  if (rec.assertion?.object?.id) addTech("Object ID", `${rec.assertion.object.type}:${rec.assertion.object.id}`);
  if (rec.assertion?.governingInstrumentId) addTech("Governing Instrument ID", rec.assertion.governingInstrumentId);
  if (rec.targetId) addTech("Target ID", rec.targetId);
  addTech("Snapshot", `asOf=${res.asOf} · knownBy=${res.knownBy}`);
  techDetails.appendChild(techGrid);
  box.appendChild(techDetails);

  return box;
}

/**
 * Renders a list of role / assertion cards.
 */
export function renderAssertionList(items, model, sourcesById, opts, { isPending, onExplainToggle, activeExplainId }) {
  const list = el("div", "issuer-assertion-list");
  for (const item of items) {
    const isMappingCand = item.itemType === "mapping_candidate";
    const card = el("article", `issuer-assertion-card${isPending ? " is-pending" : " is-accepted"}`);

    const top = el("div", "issuer-assertion-top");
    const left = el("div", "issuer-assertion-head-left");
    if (isMappingCand) {
      left.appendChild(el("span", "issuer-pill issuer-pill-pending", "Candidate BDC Link · Pending Review"));
      left.appendChild(
        el(
          "strong",
          "issuer-assertion-title",
          `${item.holderFund || item.holderEntityId}: ${item.rawLabel || "Reported BDC holding"}`
        )
      );
    } else {
      const predBadgeClass =
        item.predicate === "guarantees"
          ? "issuer-pill-amber"
          : item.predicate === "provides_conditional_support_for"
            ? "issuer-pill-muted"
            : "issuer-pill-accent";
      left.appendChild(el("span", `issuer-pill ${predBadgeClass}`, formatPredicate(item.predicate)));
      if (isPending) {
        left.appendChild(el("span", "issuer-pill issuer-pill-pending", "Pending editorial review"));
      }
      if (item.operativeStatus) {
        left.appendChild(el("span", "issuer-pill issuer-pill-neutral", formatOperativeStatus(item.operativeStatus)));
      }
      const actorTitle =
        item.legalName ||
        (item.entityId ? model.names.entities.get(item.entityId) : null) ||
        resolveHumanTargetName(item.objectType, item.objectId, model.names);
      left.appendChild(el("strong", "issuer-assertion-title", actorTitle));
    }
    top.appendChild(left);

    const explainTarget = isMappingCand ? item.mappingId : item.assertionId;
    if (explainTarget) {
      const expBtn = el(
        "button",
        `btn btn-outline btn-sm${activeExplainId === explainTarget ? " is-active" : ""}`,
        activeExplainId === explainTarget ? "Hide provenance" : "Explain & sources"
      );
      expBtn.type = "button";
      expBtn.addEventListener("click", () => onExplainToggle(explainTarget));
      top.appendChild(expBtn);
    }
    card.appendChild(top);

    if (isMappingCand) {
      if (item.reason) card.appendChild(el("p", "issuer-assertion-body", item.reason));
    } else {
      const metaBits = [];
      if (item.capacity) metaBits.push(`Role: ${formatCapacity(item.capacity)}`);
      if (item.objectId) {
        metaBits.push(`Applies to: ${resolveHumanTargetName(item.objectType, item.objectId, model.names)}`);
      }
      if (item.governingInstrumentId && item.governingInstrumentId !== item.objectId) {
        metaBits.push(
          `Agreement: ${model.names.instruments.get(item.governingInstrumentId) || item.governingInstrumentId}`
        );
      }
      if (item.effectiveFrom) metaBits.push(`Effective ${item.effectiveFrom}`);
      if (metaBits.length) {
        card.appendChild(el("div", "issuer-assertion-meta", metaBits.join(" · ")));
      }
      if (item.scope?.covered) {
        card.appendChild(el("p", "issuer-assertion-body", item.scope.covered));
      }
      if (item.scope?.conditions) {
        const condP = el("p", "issuer-assertion-sub");
        condP.appendChild(el("strong", "", "Conditions: "));
        condP.appendChild(document.createTextNode(item.scope.conditions));
        card.appendChild(condP);
      }
      if (item.scope?.limitStatus && item.scope.limitStatus !== "not_applicable") {
        const limP = el("p", "issuer-assertion-sub");
        limP.appendChild(el("strong", "", "Recourse / Cap Limit: "));
        const capTxt =
          item.scope.hardCapUsdM != null
            ? `${fmtUsdM(item.scope.hardCapUsdM)} hard cap`
            : LIMIT_STATUS_LABELS[item.scope.limitStatus] || String(item.scope.limitStatus).replace(/_/g, " ");
        limP.appendChild(document.createTextNode(capTxt));
        if (item.scope.savingsClause) {
          limP.appendChild(document.createTextNode(` — ${item.scope.savingsClause}`));
        }
        card.appendChild(limP);
      }
      if (Array.isArray(item.sourceRefs) && item.sourceRefs.length > 0) {
        const srcRow = el("div", "issuer-inline-sources");
        srcRow.appendChild(el("span", "issuer-inline-sources-lbl", "Sources:"));
        for (const sid of item.sourceRefs) {
          const s = sourcesById.get(sid);
          if (s) {
            srcRow.appendChild(makeExtLink(s.url, `${formatSourceLabel(s)} ↗`, "issuer-inline-source-chip"));
          }
        }
        card.appendChild(srcRow);
      }
    }

    list.appendChild(card);
    if (activeExplainId && activeExplainId === explainTarget) {
      list.appendChild(renderExplainPanel(model, explainTarget, opts, () => onExplainToggle(null)));
    }
  }
  return list;
}

/**
 * Shared Tab: Legal Structure & Entities (optional bespoke diagram + generic switcher + inspector).
 */
export function renderStructureTab(model, uiState, onStateChange, { renderDiagram = null } = {}) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-structure";

  const hasDiagram = typeof renderDiagram === "function";
  if (hasDiagram) {
    const diagNode = renderDiagram(
      model,
      { kind: uiState.scopeKind, id: uiState.scopeId },
      (kind, id) => {
        onStateChange({ scopeKind: kind, scopeId: id, explainId: null }, { scrollToInspector: true });
      }
    );
    if (diagNode) sec.appendChild(diagNode);
  }

  // Scope Switcher Bar (Entities & Instruments — always works generically for any issuer!)
  const switcherCard = el("section", "issuer-card issuer-switcher-card");
  if (model.dossierConfig?.scopeNoteText) {
    const scopeNote = el("div", "issuer-scope-note");
    if (model.dossierConfig.scopeNoteTitle) {
      scopeNote.appendChild(el("strong", "", `${model.dossierConfig.scopeNoteTitle} `));
    }
    scopeNote.appendChild(document.createTextNode(model.dossierConfig.scopeNoteText));
    switcherCard.appendChild(scopeNote);
  }
  const swGrid = el("div", "issuer-switcher-grid");

  const entCol = el("div", "issuer-switcher-col");
  entCol.appendChild(el("h3", "issuer-mini-heading", `Legal Entities (${model.memberEntities.length})`));
  const entPills = el("div", "issuer-pill-group");
  for (const ent of model.memberEntities) {
    const active = uiState.scopeKind === "entity" && uiState.scopeId === ent.entityId;
    const btn = el("button", `issuer-scope-btn${active ? " is-active" : ""}`);
    btn.type = "button";
    btn.dataset.scopeKind = "entity";
    btn.dataset.scopeId = ent.entityId;
    btn.setAttribute("aria-pressed", active ? "true" : "false");
    btn.appendChild(el("span", "issuer-scope-btn-name", ent.legalName));
    btn.appendChild(
      el("span", "issuer-scope-btn-sub", ENTITY_TYPE_LABELS[ent.entityType] || ent.entityType || "Entity")
    );
    btn.addEventListener("click", () => onStateChange({ scopeKind: "entity", scopeId: ent.entityId, explainId: null }));
    entPills.appendChild(btn);
  }
  entCol.appendChild(entPills);

  const insCol = el("div", "issuer-switcher-col");
  insCol.appendChild(el("h3", "issuer-mini-heading", `Instruments & Support Agreements (${model.instruments.length})`));
  const insPills = el("div", "issuer-pill-group");
  for (const ins of model.instruments) {
    const active = uiState.scopeKind === "instrument" && uiState.scopeId === ins.instrumentId;
    const btn = el("button", `issuer-scope-btn${active ? " is-active" : ""}`);
    btn.type = "button";
    btn.dataset.scopeKind = "instrument";
    btn.dataset.scopeId = ins.instrumentId;
    btn.setAttribute("aria-pressed", active ? "true" : "false");
    const liveTitle = model.names.instruments.get(ins.instrumentId) || ins.label;
    btn.appendChild(el("span", "issuer-scope-btn-name", liveTitle));
    btn.appendChild(el("span", "issuer-scope-btn-sub", formatInstrumentKind(ins.kind)));
    btn.addEventListener("click", () =>
      onStateChange({ scopeKind: "instrument", scopeId: ins.instrumentId, explainId: null })
    );
    insPills.appendChild(btn);
  }
  insCol.appendChild(insPills);

  swGrid.append(entCol, insCol);
  switcherCard.appendChild(swGrid);
  sec.appendChild(switcherCard);

  // Selected Scope Inspector
  const inspector = el("section", "issuer-card issuer-inspector-card");
  inspector.id = "issuer-scope-inspector";
  inspector.tabIndex = -1;

  const onExplainToggle = (targetId) => {
    const next = uiState.explainId === targetId ? null : targetId;
    onStateChange({ explainId: next });
  };

  const makeBackToDiagramBtn = () => {
    if (!hasDiagram) return null;
    const btn = el("button", "btn btn-subtle btn-sm issuer-back-diagram-btn", "↑ Back to structure diagram");
    btn.type = "button";
    btn.id = "issuer-back-to-diagram-btn";
    btn.addEventListener("click", () => {
      const diagEl = document.getElementById("issuer-diagram-card");
      if (diagEl) {
        diagEl.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
        if (typeof diagEl.focus === "function") {
          try {
            diagEl.focus({ preventScroll: true });
          } catch {
            // ignore
          }
        }
      }
    });
    return btn;
  };

  if (uiState.scopeKind === "entity") {
    const env = model.entityEnvelopes.get(uiState.scopeId) || entityRoles(model.snapshot, uiState.scopeId);
    const sourcesById = new Map((env.evidenceRefs || []).map((s) => [s.sourceId, s]));

    if (env.status === "error") {
      inspector.appendChild(el("p", "issuer-error-msg", env.error?.message || "Unknown entity."));
      sec.appendChild(inspector);
      return sec;
    }

    const ent = env.records.entity;
    const head = el("div", "issuer-inspector-head");
    const headLeft = el("div", "");
    headLeft.appendChild(
      el("span", "issuer-kicker", `Legal Entity Scope · ${ENTITY_TYPE_LABELS[ent.entityType] || ent.entityType}`)
    );
    headLeft.appendChild(el("h3", "issuer-inspector-title", ent.legalName));
    const subBits = [];
    if (ent.jurisdiction) subBits.push(`Jurisdiction: ${ent.jurisdiction}`);
    if (ent.cik) subBits.push(`SEC CIK: ${ent.cik}`);
    if (subBits.length) headLeft.appendChild(el("div", "issuer-inspector-sub-plain", subBits.join(" · ")));
    head.appendChild(headLeft);

    const headRight = el("div", "issuer-inspector-actions");
    const backBtn = makeBackToDiagramBtn();
    if (backBtn) headRight.appendChild(backBtn);
    head.appendChild(headRight);
    inspector.appendChild(head);

    const directRoles = env.records.directRoles || [];
    const directSec = el("div", "issuer-subsection");
    directSec.appendChild(el("h4", "issuer-sub-heading", `Confirmed Direct Legal Roles (${directRoles.length})`));
    if (directRoles.length === 0) {
      directSec.appendChild(
        el(
          "p",
          "issuer-empty-note",
          env.pendingReview.length > 0
            ? "0 confirmed affirmative legal roles in the current public snapshot. Proposed primary-sourced assertions for this exact entity are listed under Pending Editorial Review below."
            : "No direct financing or credit-support roles are recorded for this exact legal entity in current scope."
        )
      );
    } else {
      directSec.appendChild(
        renderAssertionList(directRoles, model, sourcesById, {}, {
          isPending: false,
          onExplainToggle,
          activeExplainId: uiState.explainId,
        })
      );
    }
    inspector.appendChild(directSec);

    if (env.pendingReview && env.pendingReview.length > 0) {
      const pendSec = el("div", "issuer-subsection issuer-pending-section");
      const totalDossierPending = model.reviewSummary?.pendingLegalRoles;
      const scopeSuffix =
        totalDossierPending && totalDossierPending > env.pendingReview.length
          ? ` for this entity · ${totalDossierPending} total dossier assertions`
          : "";
      pendSec.appendChild(
        el("h4", "issuer-sub-heading", `Pending Editorial Review (${env.pendingReview.length}${scopeSuffix})`)
      );
      pendSec.appendChild(
        el(
          "p",
          "issuer-pending-note",
          "These primary-sourced legal assertions are awaiting editorial sign-off and are excluded from confirmed affirmative claims until accepted."
        )
      );
      pendSec.appendChild(
        renderAssertionList(env.pendingReview, model, sourcesById, {}, {
          isPending: true,
          onExplainToggle,
          activeExplainId: uiState.explainId,
        })
      );
      inspector.appendChild(pendSec);
    }

    const relCtx = env.records.relatedCompanyContext || [];
    if (relCtx.length > 0) {
      const relSec = el("div", "issuer-subsection");
      relSec.appendChild(
        el("h4", "issuer-sub-heading", `Related Group Companies — Discovery Context Only (${relCtx.length})`)
      );
      relSec.appendChild(
        el(
          "p",
          "issuer-muted",
          "Related entities share the discovery group only. Debt obligations and guarantees of related entities are never attributed to this legal entity."
        )
      );
      const relList = el("div", "issuer-related-grid");
      for (const r of relCtx) {
        const chip = el("button", "issuer-related-chip");
        chip.type = "button";
        chip.appendChild(el("span", "issuer-related-name", r.relatedLegalName || r.relatedEntityId));
        chip.appendChild(
          el(
            "span",
            "issuer-related-rel",
            RELATION_DISPLAY_LABELS[r.relation] || String(r.relation || "").replace(/_/g, " ")
          )
        );
        chip.addEventListener("click", () => {
          if (model.entityEnvelopes.has(r.relatedEntityId)) {
            onStateChange({ scopeKind: "entity", scopeId: r.relatedEntityId, explainId: null });
          }
        });
        relList.appendChild(chip);
      }
      relSec.appendChild(relList);
      inspector.appendChild(relSec);
    }

    const techDetails = el("details", "issuer-tech-details");
    techDetails.appendChild(el("summary", "issuer-tech-summary", "Technical Identifier Reference"));
    const dl = el("dl", "issuer-kv-grid issuer-tech-kv");
    dl.append(el("dt", "", "Entity ID"), el("dd", "", ent.entityId));
    if (ent.cik) dl.append(el("dt", "", "SEC CIK"), el("dd", "", ent.cik));
    techDetails.appendChild(dl);
    inspector.appendChild(techDetails);
  } else {
    const env = model.instrumentEnvelopes.get(uiState.scopeId) || instrumentContext(model.snapshot, uiState.scopeId);
    const sourcesById = new Map((env.evidenceRefs || []).map((s) => [s.sourceId, s]));

    if (env.status === "error" || !env.records?.instrument) {
      inspector.appendChild(el("p", "issuer-error-msg", env.error?.message || "Instrument unavailable at snapshot date."));
      sec.appendChild(inspector);
      return sec;
    }

    const ins = env.records.instrument;
    const head = el("div", "issuer-inspector-head");
    const headLeft = el("div", "");
    headLeft.appendChild(el("span", "issuer-kicker", `Instrument Scope · ${formatInstrumentKind(ins.kind)}`));
    headLeft.appendChild(el("h3", "issuer-inspector-title", deriveInstrumentDisplayTitle(ins, env)));
    head.appendChild(headLeft);

    const headRight = el("div", "issuer-inspector-actions");
    const backBtn = makeBackToDiagramBtn();
    if (backBtn) headRight.appendChild(backBtn);
    for (const did of ins.dealIds || []) {
      headRight.appendChild(
        makeNavLink(`#exposure?mode=credit&deal=${encodeURIComponent(did)}`, "View in Financing Tape →")
      );
    }
    for (const mp of env.records.modelProfiles || []) {
      const mLink = makeNavLink(
        `#exposure?mode=gpu_spv&fac=${encodeURIComponent(mp.profileId)}`,
        "Open GPU SPV Scenario Model →",
        "btn btn-primary btn-sm"
      );
      mLink.title = mp.note || "Navigation-only scenario model link";
      headRight.appendChild(mLink);
    }
    head.appendChild(headRight);
    inspector.appendChild(head);

    if ((env.records.modelProfiles || []).length > 0) {
      for (const mp of env.records.modelProfiles) {
        const noteBox = el("div", "issuer-nav-only-callout");
        noteBox.appendChild(el("strong", "", "Navigation-only model link: "));
        noteBox.appendChild(document.createTextNode(mp.note));
        inspector.appendChild(noteBox);
      }
    }

    const amtMap = env.records.amountsByMeasure || {};
    const measureKeys = Object.keys(amtMap);
    if (measureKeys.length > 0) {
      const amtSec = el("div", "issuer-subsection");
      amtSec.appendChild(
        el("h4", "issuer-sub-heading", "Documented Amounts by Measure (Never Summed Across Instruments)")
      );
      const amtGrid = el("div", "issuer-amount-grid");
      for (const mk of measureKeys) {
        for (const obs of amtMap[mk]) {
          const box = el("div", "issuer-amount-box");
          const dimErr = getMonetaryDimensionError(obs);
          box.appendChild(el("div", "issuer-amount-label", MEASURE_LABELS[mk] || mk));
          box.appendChild(el("div", "issuer-amount-val", formatMeasureAmount(obs)));
          const statusLabel = dimErr
            ? `Incompatible dimension (${dimErr.code.replace(/_/g, " ")})`
            : obs.amountStatus
              ? AMOUNT_STATUS_LABELS[obs.amountStatus] || obs.amountStatus
              : null;
          const metaLine = [obs.observedOn ? `Observed ${obs.observedOn}` : null, statusLabel]
            .filter(Boolean)
            .join(" · ");
          box.appendChild(el("div", "issuer-amount-meta", metaLine));
          if (obs.notes) box.appendChild(el("div", "issuer-amount-note", obs.notes));
          amtGrid.appendChild(box);
        }
      }
      amtSec.appendChild(amtGrid);
      inspector.appendChild(amtSec);
    }

    const underObls = env.records.underlyingObligations || [];
    if (underObls.length > 0) {
      const uSec = el("div", "issuer-subsection");
      uSec.appendChild(el("h4", "issuer-sub-heading", "Underlying Obligation Context (Balances Not Duplicated Here)"));
      for (const u of underObls) {
        const uCard = el("div", "issuer-underlying-card");
        uCard.appendChild(el("strong", "", u.label || u.obligationId));
        uCard.appendChild(el("p", "issuer-muted", u.note));
        if (u.instrumentId && model.instrumentEnvelopes.has(u.instrumentId)) {
          const targetLabel = model.names.instruments.get(u.instrumentId) || u.instrumentId;
          const jump = el("button", "btn btn-outline btn-sm", `Inspect ${targetLabel} →`);
          jump.type = "button";
          jump.addEventListener("click", () =>
            onStateChange({ scopeKind: "instrument", scopeId: u.instrumentId, explainId: null })
          );
          uCard.appendChild(jump);
        }
        uSec.appendChild(uCard);
      }
      inspector.appendChild(uSec);
    }

    const acceptedParties = [];
    for (const list of Object.values(env.records.partiesByRole || {})) {
      for (const item of list) acceptedParties.push(item);
    }
    const confSec = el("div", "issuer-subsection");
    confSec.appendChild(el("h4", "issuer-sub-heading", `Confirmed Parties & Credit Support (${acceptedParties.length})`));
    if (acceptedParties.length === 0) {
      confSec.appendChild(
        el(
          "p",
          "issuer-empty-note",
          env.pendingReview.length > 0
            ? "0 confirmed affirmative assertions in the current public snapshot. Proposed primary-sourced parties, guarantees, and candidate links are listed under Pending Editorial Review below."
            : "No confirmed party assertions recorded for this instrument."
        )
      );
    } else {
      confSec.appendChild(
        renderAssertionList(acceptedParties, model, sourcesById, {}, {
          isPending: false,
          onExplainToggle,
          activeExplainId: uiState.explainId,
        })
      );
    }
    inspector.appendChild(confSec);

    const confHoldings = env.records.confirmedHoldings || [];
    if (confHoldings.length > 0) {
      const chSec = el("div", "issuer-subsection");
      chSec.appendChild(el("h4", "issuer-sub-heading", `Confirmed Reported BDC Holdings (${confHoldings.length})`));
      chSec.appendChild(
        renderAssertionList(confHoldings, model, sourcesById, {}, {
          isPending: false,
          onExplainToggle,
          activeExplainId: uiState.explainId,
        })
      );
      inspector.appendChild(chSec);
    }

    if (env.pendingReview && env.pendingReview.length > 0) {
      const pendSec = el("div", "issuer-subsection issuer-pending-section");
      const totalDossierPending = model.reviewSummary?.pendingLegalRoles;
      const scopeSuffix =
        totalDossierPending && totalDossierPending > env.pendingReview.length
          ? ` for this instrument · ${totalDossierPending} total dossier assertions`
          : "";
      pendSec.appendChild(
        el("h4", "issuer-sub-heading", `Pending Editorial Review (${env.pendingReview.length}${scopeSuffix})`)
      );
      pendSec.appendChild(
        el(
          "p",
          "issuer-pending-note",
          "Primary-sourced legal assertions and candidate links awaiting editorial sign-off. Excluded from confirmed affirmative claims until accepted."
        )
      );
      pendSec.appendChild(
        renderAssertionList(env.pendingReview, model, sourcesById, {}, {
          isPending: true,
          onExplainToggle,
          activeExplainId: uiState.explainId,
        })
      );
      inspector.appendChild(pendSec);
    }

    if (env.unresolved && env.unresolved.length > 0) {
      const unSec = el("div", "issuer-subsection");
      unSec.appendChild(el("h4", "issuer-sub-heading", `Unresolved Mapping Rows (${env.unresolved.length})`));
      const ul = el("ul", "issuer-lim-list");
      for (const m of env.unresolved) {
        const li = el("li", "");
        li.appendChild(el("strong", "", `${m.holderFund}: `));
        li.appendChild(document.createTextNode(`${m.rawLabel} — ${m.reason}`));
        ul.appendChild(li);
      }
      unSec.appendChild(ul);
      inspector.appendChild(unSec);
    }

    const techDetails = el("details", "issuer-tech-details");
    techDetails.appendChild(el("summary", "issuer-tech-summary", "Technical Identifier Reference"));
    const dl = el("dl", "issuer-kv-grid issuer-tech-kv");
    dl.append(el("dt", "", "Instrument ID"), el("dd", "", ins.instrumentId));
    if (ins.parentInstrumentId) dl.append(el("dt", "", "Parent Instrument ID"), el("dd", "", ins.parentInstrumentId));
    if ((ins.dealIds || []).length) dl.append(el("dt", "", "Linked Deal IDs"), el("dd", "", ins.dealIds.join(", ")));
    if ((ins.modelProfileIds || []).length) {
      dl.append(el("dt", "", "Model Profile IDs"), el("dd", "", ins.modelProfileIds.join(", ")));
    }
    techDetails.appendChild(dl);
    inspector.appendChild(techDetails);
  }

  sec.appendChild(inspector);
  return sec;
}

/**
 * Shared Tab: Financing Tape (supports single-leg and multi-leg transactions).
 */
export function renderCreditTab(model, onRetry, { onSelectInstrument = null } = {}) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-credit";
  const issuerName = model.display?.displayName || model.groupId;

  if (!model.credit.available) {
    sec.appendChild(
      renderUnavailableNotice(
        "Financing Tape (SEC Credit Deals)",
        model.datasetHealth.creditDeals.error,
        onRetry
      )
    );
    return sec;
  }

  const renderDealCard = (deal, match, isTenantRole) => {
    const metaInfo = buildFinancingCardMeta(deal, model, isTenantRole);
    const card = el("article", `issuer-deal-card${isTenantRole ? " is-tenant-role" : ""}`);
    card.dataset.dealId = deal.id;

    const top = el("div", "issuer-deal-top");
    const left = el("div", "");
    const badgeRow = el("div", "issuer-assertion-head-left");
    badgeRow.appendChild(
      el(
        "span",
        `issuer-pill ${isTenantRole ? "issuer-pill-amber" : "issuer-pill-accent"}`,
        isTenantRole
          ? `Tenant / Counterparty Only — NOT ${issuerName} Debt`
          : match.roleLabel || "Direct Borrower / Issuer"
      )
    );
    if (metaInfo.reviewStatusLabel) {
      const pillTone =
        metaInfo.reviewStatusState === "accepted"
          ? "issuer-pill-accepted"
          : metaInfo.reviewStatusState === "proposed"
            ? "issuer-pill-pending"
            : "issuer-pill-muted";
      badgeRow.appendChild(el("span", `issuer-pill ${pillTone}`, metaInfo.reviewStatusLabel));
    }
    left.appendChild(badgeRow);
    left.appendChild(el("h4", "issuer-deal-title", metaInfo.title));
    top.appendChild(left);

    const right = el("div", "issuer-deal-amt");
    right.appendChild(el("div", "issuer-deal-measure-tag", metaInfo.measureLabel));
    right.appendChild(el("div", "issuer-deal-size", metaInfo.amountFormatted));
    if (metaInfo.drawnBalanceLabel) {
      right.appendChild(el("div", "issuer-deal-drawn", `Drawn balance: ${metaInfo.drawnBalanceLabel}`));
    }
    right.appendChild(el("div", "issuer-deal-date", `Filed ${deal.date || "—"} (${deal.formType || "8-K"})`));
    top.appendChild(right);
    card.appendChild(top);

    const meta = el("div", "issuer-deal-facts");
    const facts = [...metaInfo.structuredFacts];
    if (deal.it_mw != null || deal.utility_mw != null) {
      facts.push([
        "Data-Center Capacity",
        `${deal.it_mw ?? "—"} IT MW / ${deal.utility_mw ?? "—"} Utility MW (${deal.grid_region || "—"})`,
      ]);
    }
    for (const [k, v] of facts) {
      if (!v) continue;
      const row = el("div", "issuer-fact-row");
      row.appendChild(el("span", "issuer-fact-k", k));
      row.appendChild(el("span", "issuer-fact-v", String(v)));
      meta.appendChild(row);
    }
    card.appendChild(meta);

    // Multi-leg sub-panel: renders EVERY attached primary financing instrument distinctly (never dropping a 2nd leg!)
    if (metaInfo.multiLeg && metaInfo.legs.length > 1) {
      const legsWrap = el("div", "issuer-legs-grid");
      legsWrap.dataset.dealLegs = deal.id;
      for (const leg of metaInfo.legs) {
        const legCard = el("div", "issuer-leg-card");
        legCard.dataset.instrumentId = leg.instrumentId;
        const lTop = el("div", "issuer-leg-top");
        lTop.appendChild(el("span", "issuer-pill issuer-pill-neutral", leg.kindLabel));
        if (leg.legalObligorStatus) {
          const lt =
            leg.reviewStatusState === "accepted"
              ? "issuer-pill-accepted"
              : leg.reviewStatusState === "proposed"
                ? "issuer-pill-pending"
                : "issuer-pill-muted";
          lTop.appendChild(el("span", `issuer-pill ${lt}`, leg.legalObligorStatus));
        }
        legCard.appendChild(lTop);
        legCard.appendChild(el("h5", "issuer-leg-title", leg.title));
        const lFacts = el("dl", "issuer-kv-grid");
        lFacts.append(el("dt", "", "Legal Obligor"), el("dd", "", leg.legalObligor));
        lFacts.append(
          el("dt", "", leg.measureInfo.fullMeasureLabel),
          el("dd", "", leg.measureInfo.formattedValue)
        );
        if (leg.drawnBalanceLabel) {
          lFacts.append(el("dt", "", "Drawn / Outstanding"), el("dd", "", leg.drawnBalanceLabel));
        }
        lFacts.append(el("dt", "", "Pricing"), el("dd", "", leg.pricing));
        lFacts.append(el("dt", "", "Maturity"), el("dd", "", leg.maturity));
        lFacts.append(
          el("dt", "", "Credit Support"),
          el(
            "dd",
            "",
            leg.supportDesc.statusLabel ? `${leg.supportDesc.text} (${leg.supportDesc.statusLabel})` : leg.supportDesc.text
          )
        );
        legCard.appendChild(lFacts);
        if (typeof onSelectInstrument === "function") {
          const inspectBtn = el("button", "btn btn-outline btn-sm", "Inspect instrument & sources →");
          inspectBtn.type = "button";
          inspectBtn.addEventListener("click", () => onSelectInstrument(leg.instrumentId));
          legCard.appendChild(inspectBtn);
        } else {
          legCard.appendChild(
            makeNavLink(
              `#issuer/${encodeURIComponent(model.groupId)}?tab=structure&instrument=${encodeURIComponent(leg.instrumentId)}`,
              "Inspect instrument & sources →"
            )
          );
        }
        legsWrap.appendChild(legCard);
      }
      card.appendChild(legsWrap);
    }

    if (metaInfo.summaryText) {
      card.appendChild(el("p", "issuer-deal-summary", metaInfo.summaryText));
    }
    if (metaInfo.historicalAmountNote) {
      card.appendChild(el("p", "issuer-assertion-sub", metaInfo.historicalAmountNote));
    }
    if (metaInfo.contractTailText) {
      const tailBox = el("div", "issuer-tail-box");
      tailBox.appendChild(el("strong", "", "Contract Tail & Recourse Terms: "));
      tailBox.appendChild(document.createTextNode(metaInfo.contractTailText));
      card.appendChild(tailBox);
    }

    const actions = el("div", "issuer-card-actions");
    actions.appendChild(
      makeNavLink(`#exposure?mode=credit&deal=${encodeURIComponent(deal.id)}`, "Inspect in Financing Tape →")
    );
    if (metaInfo.extraSources && metaInfo.extraSources.length > 0) {
      for (const s of metaInfo.extraSources) {
        actions.appendChild(makeExtLink(s.url, `${s.label} ↗`, "btn btn-subtle btn-sm"));
      }
    } else if (deal.sourceUrl) {
      actions.appendChild(makeExtLink(deal.sourceUrl, "SEC Filing ↗", "btn btn-subtle btn-sm"));
    }
    const matchingModel = model.modelLinks.find((m) => m.dealId === deal.id);
    if (matchingModel) {
      actions.appendChild(
        makeNavLink(
          `#exposure?mode=gpu_spv&fac=${encodeURIComponent(matchingModel.profileId)}`,
          "GPU SPV Model (Navigation Only) →",
          "btn btn-outline btn-sm"
        )
      );
    }
    card.appendChild(actions);
    return card;
  };

  const directSec = el("section", "issuer-card");
  directSec.appendChild(
    el("h3", "issuer-section-title", `Direct Borrower & Issuer Financings (${model.credit.directBorrowerDeals.length})`)
  );
  directSec.appendChild(
    el(
      "p",
      "issuer-muted",
      `Primary SEC filings where ${issuerName} or a scoped ${issuerName} financing vehicle is the direct issuer or borrower. Commitments, issued principal, and undisclosed drawn balances are labeled separately and never summed across obligors.`
    )
  );
  if (model.credit.directBorrowerDeals.length === 0) {
    directSec.appendChild(el("p", "issuer-empty-note", "No direct financing records matched in current Credit Tape."));
  } else {
    const directList = el("div", "issuer-deal-list");
    for (const { deal, match } of model.credit.directBorrowerDeals) {
      directList.appendChild(renderDealCard(deal, match, false));
    }
    directSec.appendChild(directList);
  }
  sec.appendChild(directSec);

  if (model.credit.tenantRelatedDeals.length > 0 || model.groupId === "coreweave") {
    const relSec = el("section", "issuer-card issuer-tenant-section");
    relSec.appendChild(
      el(
        "h3",
        "issuer-section-title",
        `Tenant & Related Counterparty Financings — Not ${issuerName} Debt (${model.credit.tenantRelatedDeals.length})`
      )
    );
    relSec.appendChild(
      el(
        "p",
        "issuer-muted",
        `Financings issued by third-party developers where ${issuerName} is the named data-center tenant or commercial counterparty. Displayed separately so landlord SPV debt is never misattributed to ${issuerName}.`
      )
    );
    if (model.credit.tenantRelatedDeals.length === 0) {
      relSec.appendChild(el("p", "issuer-empty-note", "No tenant-role counterparty deals tracked."));
    } else {
      const relList = el("div", "issuer-deal-list");
      for (const { deal, match } of model.credit.tenantRelatedDeals) {
        relList.appendChild(renderDealCard(deal, match, true));
      }
      relSec.appendChild(relList);
    }
    sec.appendChild(relSec);
  }

  return sec;
}

/**
 * Shared Tab: Private-Credit BDC Holdings, Analytical Cohorts & Legal Facility Attribution.
 */
export function renderBdcTab(model, uiState, onStateChange, onRetry) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-bdc";
  const issuerName = model.display?.displayName || model.groupId;
  const searchTk = model.display?.primaryTicker || issuerName;

  if (!model.bdc.available) {
    sec.appendChild(
      renderUnavailableNotice(
        "Live BDC Private-Credit Holdings",
        `${model.datasetHealth.bdcPrivateCredit.error} Showing legal-attribution rows from the relationship snapshot only; market marks and out-of-scope BDC rows are incomplete.`,
        onRetry
      )
    );
  }
  if (!model.bdc.stressCohortsAvailable) {
    sec.appendChild(
      renderUnavailableNotice(
        "Published BDC Valuation Dispersion Cohorts",
        `${model.datasetHealth.stressRadar.error} Cross-manager dispersion ranges are suppressed because validated methodology results are unavailable. Underlying reported holdings remain visible below.`,
        onRetry
      )
    );
  }

  const guard = el("div", "issuer-guard-banner");
  const g1 = el("p", "");
  g1.appendChild(el("strong", "", "Analytical Cohort vs. Legal Facility Attribution: "));
  g1.appendChild(
    document.createTextNode(
      `Published BDC mark-dispersion cohorts (as of ${model.bdc.asOf}) measure cross-manager valuation spreads on reported Schedules of Investments and do NOT establish legal facility identity or current ownership after ${model.bdc.asOf}.`
    )
  );
  guard.appendChild(g1);
  if (model.groupId === "coreweave") {
    const g2 = el("p", "");
    g2.appendChild(el("strong", "", "DDTL V vs. DDTL 4.5 Naming Guardrail: "));
    g2.appendChild(
      document.createTextNode(
        "The Q3 2026 BDC DDTL V (SOFR + 450 bps, Nov 2031 / Jun 2033 maturities) cohort is distinct from the Dec 11, 2026 DDTL 4.5 Credit Agreement (CoreWeave Financing DDTL IV-V, LLC, Daily Compounded SOFR + 300 bps, due Dec 11, 2032) and is never joined to it."
      )
    );
    guard.appendChild(g2);
  }
  sec.appendChild(guard);

  const cohortSec = el("section", "issuer-card");
  cohortSec.appendChild(el("h3", "issuer-section-title", `Analytical BDC Cohorts (Q3 2026 · ${model.bdc.asOf})`));
  const cohortGrid = el("div", "issuer-cohort-grid");

  const discoveredCohorts = Array.from(
    new Set((model.bdc.scopedPositions || []).map((p) => p.record.cohort).filter(Boolean))
  );
  const cohortOrder =
    model.groupId === "coreweave"
      ? ["ALL", "DDTL_VV_550", "DDTL_V_450", "CCAC_IV", "OUT_OF_PILOT"]
      : ["ALL", ...discoveredCohorts, ...(model.bdc.outOfPilotPositions.length > 0 ? ["OUT_OF_PILOT"] : [])];

  const pubByTranche = new Map(model.bdc.publishedCohorts.map((m) => [m.tranche, m]));
  const sumByTranche = new Map(model.bdc.trancheSummaries.map((t) => [t.tranche, t]));

  // Detect loaded Stress Radar feed that omits an expected governed methodology result (A13!)
  if (model.bdc.stressCohortsAvailable) {
    const missingGoverned = cohortOrder.filter(
      (cid) => METHODOLOGY_GOVERNED_COHORTS.has(cid) && (!pubByTranche.has(cid) || pubByTranche.get(cid)?.status !== "ok")
    );
    if (missingGoverned.length > 0) {
      cohortSec.appendChild(
        renderUnavailableNotice(
          "Validated Dispersion Methodology Result",
          `Validated methodology output for ${missingGoverned.map(formatCohortName).join(", ")} is missing or held in the loaded Stress Radar feed; raw tranche-summary dispersion is suppressed.`,
          onRetry
        )
      );
    }
  }

  const countByCohort = (cid) => {
    if (cid === "ALL") return model.bdc.scopedPositions.length + model.bdc.outOfPilotPositions.length;
    if (cid === "OUT_OF_PILOT") return model.bdc.outOfPilotPositions.length;
    return model.bdc.scopedPositions.filter((p) => p.record.cohort === cid).length;
  };

  for (const cid of cohortOrder) {
    const active = (uiState.cohort || "ALL") === cid;
    const btn = el("button", `issuer-cohort-card${active ? " is-active" : ""}`);
    btn.type = "button";
    btn.dataset.cohort = cid;
    btn.setAttribute("aria-pressed", active ? "true" : "false");

    const pub = pubByTranche.get(cid);
    const sum = sumByTranche.get(cid);

    let title = formatCohortName(cid);
    let stat = `${countByCohort(cid)} positions`;
    let detail = "";
    if (cid === "ALL") {
      title = `All ${issuerName} BDC Rows`;
      stat = model.bdc.available
        ? `${countByCohort(cid)} positions`
        : `${model.bdc.scopedPositions.length} attributed rows (live tape unavailable)`;
      detail = model.bdc.available
        ? `${model.bdc.scopedPositions.length} in legal-attribution scope · ${model.bdc.outOfPilotPositions.length} analytical tape only`
        : "Out-of-scope BDC rows unavailable while BDC dataset is offline";
    } else if (cid === "OUT_OF_PILOT") {
      title = "Outside Legal-Attribution Scope";
      stat = model.bdc.available ? `${countByCohort(cid)} positions` : "Unavailable";
      detail = model.bdc.available
        ? "Reported on analytical BDC tape only"
        : "Live BDC tape failed to load";
    } else if (pub && pub.status === "ok") {
      title = formatCohortName(cid);
      stat = `${pub.dispersionBps} bp range · ${pub.eligibleFundCount}/${pub.allObservedCount} eligible marks`;
      if (cid === "CCAC_IV" && pub.maturitySensitivity && typeof pub.maturitySensitivity.dispersionBps === "number") {
        const ms = pub.maturitySensitivity;
        const spreadDaysNote =
          ms.remainingDateSpreadDays != null
            ? `; remaining ${ms.majorityYear || "2029"} dates still differ by ${ms.remainingDateSpreadDays} days`
            : "";
        detail = `${ms.dispersionBps} bp ${ms.majorityYear || "2029"} sensitivity (ex-GECC 2030-05-16${spreadDaysNote})`;
      } else {
        detail = `${pub.distinctManagerCount} distinct managers · ${pub.excludedCount} excluded from mark range`;
      }
    } else if (!model.bdc.stressCohortsAvailable || METHODOLOGY_GOVERNED_COHORTS.has(cid)) {
      title = formatCohortName(cid);
      stat = `${countByCohort(cid)} positions · Dispersion unavailable`;
      detail =
        cid === "DDTL_V_450"
          ? "SOFR + 450 bps · Distinct from Dec 2026 DDTL 4.5 (SOFR + 300 bps)"
          : "Validated cohort dispersion suppressed while methodology results are unavailable";
    } else if (sum) {
      title = formatCohortName(cid);
      stat = `${countByCohort(cid)} positions${sum.dispersionBps != null ? ` · ${sum.dispersionBps} bp range` : ""}`;
      detail =
        cid === "DDTL_V_450"
          ? "SOFR + 450 bps · Distinct from Dec 2026 DDTL 4.5 (SOFR + 300 bps)"
          : `${sum.fundCount || countByCohort(cid)} reporting funds`;
    } else {
      detail = `${countByCohort(cid)} positions in legal-attribution scope`;
    }

    btn.appendChild(el("div", "issuer-cohort-title", title));
    btn.appendChild(el("div", "issuer-cohort-stat", stat));
    if (detail) btn.appendChild(el("div", "issuer-cohort-detail", detail));
    btn.addEventListener("click", () => onStateChange({ cohort: cid, posKey: null }));
    cohortGrid.appendChild(btn);
  }
  cohortSec.appendChild(cohortGrid);

  const activeCohort = uiState.cohort || "ALL";
  const relevantPublished =
    activeCohort === "ALL"
      ? model.bdc.publishedCohorts
      : model.bdc.publishedCohorts.filter((p) => p.tranche === activeCohort);

  for (const pub of relevantPublished) {
    if (pub.status !== "ok") continue;
    const mBox = el("div", "issuer-methodology-box");
    mBox.dataset.methodologyTranche = pub.tranche;
    mBox.appendChild(el("div", "issuer-methodology-head", renderMethodologySurface(pub, "card_headline")));
    mBox.appendChild(el("div", "issuer-methodology-metric", renderMethodologySurface(pub, "card_metric")));
    if (pub.tranche === "CCAC_IV" && pub.maturitySensitivity && typeof pub.maturitySensitivity.dispersionBps === "number") {
      const ms = pub.maturitySensitivity;
      const sensP = el("p", "issuer-methodology-sens");
      sensP.appendChild(el("strong", "", `${ms.dispersionBps} bp ${ms.label || "2029 maturity sensitivity"}: `));
      sensP.appendChild(
        document.createTextNode(
          `${ms.excludedReason || ""} Across the ${ms.markCount} remaining ${ms.majorityYear || "2029"} marks, maturity dates still differ by ${ms.remainingDateSpreadDays ?? 6} days (reported all-in rates also differ across managers).`
        )
      );
      mBox.appendChild(sensP);
    }
    const det = el("details", "issuer-tech-details");
    det.appendChild(el("summary", "issuer-tech-summary", "Cohort Methodology Limitations & Evidence Link"));
    det.appendChild(el("p", "issuer-methodology-lim", pub.limitationText || (pub.limitations || []).join(" ")));
    const evRow = el("div", "issuer-card-actions");
    evRow.appendChild(makeNavLink(renderMethodologySurface(pub, "evidence_href"), "Open exact BDC cohort evidence →"));
    evRow.appendChild(
      el("span", "issuer-source-meta", `Rule ${pub.ruleId} v${pub.ruleVersion || "1.0.0"} · Snapshot ${pub.snapshot || model.asOf}`)
    );
    det.appendChild(evRow);
    mBox.appendChild(det);
    cohortSec.appendChild(mBox);
  }

  sec.appendChild(cohortSec);

  const tableCard = el("section", "issuer-card");
  const showScoped =
    activeCohort === "ALL"
      ? model.bdc.scopedPositions
      : activeCohort === "OUT_OF_PILOT"
        ? []
        : model.bdc.scopedPositions.filter((p) => p.record.cohort === activeCohort);
  const showOut =
    activeCohort === "ALL" || activeCohort === "OUT_OF_PILOT" ? model.bdc.outOfPilotPositions : [];

  const tHead = el("div", "issuer-table-head-row");
  tHead.appendChild(
    el("h3", "issuer-section-title", `Position-Level Attribution & Marks (${showScoped.length + showOut.length})`)
  );
  tHead.appendChild(makeNavLink(`#exposure?mode=bdc&q=${encodeURIComponent(searchTk)}`, "Open Full BDC Tape →"));
  tableCard.appendChild(tHead);

  if (activeCohort === "OUT_OF_PILOT" && !model.bdc.available) {
    tableCard.appendChild(
      renderUnavailableNotice("Out-of-Scope BDC Positions", model.datasetHealth.bdcPrivateCredit.error, onRetry)
    );
    sec.appendChild(tableCard);
    return sec;
  }

  const tableWrap = el("div", "table-wrap");
  tableWrap.tabIndex = 0;
  const table = el("table", "issuer-table");
  const thead = el("thead", "");
  const htr = el("tr", "");
  for (const col of [
    "Fund & Holding Basis",
    "Cohort",
    "Reported SPV String",
    "Spread & Maturity",
    "Funded Par",
    "Fair Value / Mark",
    "Legal Attribution Status",
    "Details",
  ]) {
    htr.appendChild(el("th", "", col));
  }
  thead.appendChild(htr);
  table.appendChild(thead);

  const tbody = el("tbody", "");

  for (const entry of showScoped) {
    const rec = entry.record;
    const live = entry.liveRow || {};
    const badge = formatResolutionBadge(rec.resolution, rec.reviewStatus);
    const isSelected = uiState.posKey === rec.positionKey;
    const isJvHolding = Boolean(rec.holdingBasis && rec.holdingBasis !== "direct");

    const tr = el("tr", isSelected ? "is-row-selected" : "");
    tr.dataset.positionKey = rec.positionKey;

    const tdFund = el("td", "");
    tdFund.appendChild(el("strong", "", rec.holderFund || live.fund || "—"));
    if (rec.holderVehicle && rec.holderVehicle !== rec.holderFund) {
      tdFund.appendChild(el("div", "issuer-cell-sub", rec.holderVehicle));
    }
    if (isJvHolding) {
      const pctText = rec.jvOwnershipPct != null ? ` (${rec.jvOwnershipPct}% look-through)` : "";
      tdFund.appendChild(el("div", "issuer-cell-jv", `Unconsolidated JV holding${pctText}`));
    } else {
      tdFund.appendChild(el("div", "issuer-cell-sub", "Direct fund holding"));
    }
    tr.appendChild(tdFund);

    const tdCoh = el("td", "");
    tdCoh.appendChild(el("span", "issuer-code-sm", rec.cohort));
    if (rec.comparisonEligible === false) {
      tdCoh.appendChild(el("div", "issuer-cell-warn", "Excluded from mark range*"));
    }
    tr.appendChild(tdCoh);

    tr.appendChild(el("td", "", rec.rawSpv || live.spv || "—"));

    const tdTerms = el("td", "");
    const spTxt =
      rec.reportedSpreadBps != null
        ? `SOFR + ${rec.reportedSpreadBps} bps`
        : live.couponPct != null
          ? `${live.couponPct}%`
          : "—";
    tdTerms.appendChild(el("div", "", spTxt));
    const matTxt = rec.reportedMaturity || live.maturity || "—";
    const matLine = el("div", "issuer-cell-sub", matTxt);
    if (rec.maturityPrecision === "month_only") {
      matLine.appendChild(document.createTextNode(" "));
      matLine.appendChild(el("span", "issuer-mini-tag", "month-only"));
    }
    tdTerms.appendChild(matLine);
    tr.appendChild(tdTerms);

    const parObs = rec.observations?.funded_par;
    const parTxt =
      parObs && parObs.amountStatus === "known" && parObs.value != null
        ? fmtUsdM(parObs.value)
        : live.fundedParM != null
          ? fmtUsdM(live.fundedParM)
          : "Undisclosed";
    tr.appendChild(el("td", "num-col", parTxt));

    const tdFv = el("td", "num-col");
    const fvVal = rec.observations?.fair_value?.value ?? live.fvM;
    tdFv.appendChild(el("div", "", fvVal != null ? fmtUsdM(fvVal) : "—"));
    if (live.fvPctFundedPar != null) {
      tdFv.appendChild(el("div", "issuer-cell-sub", `${Number(live.fvPctFundedPar).toFixed(2)}% FV/par`));
    } else if (rec.comparisonEligible === false) {
      tdFv.appendChild(el("div", "issuer-cell-sub", "FV/par N/A"));
    } else if (!model.bdc.available) {
      tdFv.appendChild(el("div", "issuer-cell-sub", "Mark unavailable"));
    }
    tr.appendChild(tdFv);

    const tdSt = el("td", "");
    tdSt.appendChild(el("span", `issuer-pill issuer-pill-${badge.tone}`, badge.label));
    if (rec.targetId && rec.resolution === "confirmed" && rec.reviewStatus === "accepted") {
      const targetName = model.names.instruments.get(rec.targetId) || rec.targetId;
      tdSt.appendChild(el("div", "issuer-cell-sub", `→ ${targetName}`));
    } else if (rec.candidatesRedacted) {
      tdSt.appendChild(el("div", "issuer-cell-sub", "Candidate link withheld pending review"));
    }
    tr.appendChild(tdSt);

    const tdAct = el("td", "");
    const btn = el("button", `btn btn-outline btn-sm${isSelected ? " is-active" : ""}`, isSelected ? "Hide" : "Inspect");
    btn.type = "button";
    btn.addEventListener("click", () => onStateChange({ posKey: isSelected ? null : rec.positionKey }));
    tdAct.appendChild(btn);
    tr.appendChild(tdAct);

    tbody.appendChild(tr);

    if (isSelected) {
      const detTr = el("tr", "issuer-detail-row");
      const detTd = el("td", "");
      detTd.colSpan = 8;
      const box = el("div", "issuer-pos-drawer");
      const dHead = el("div", "issuer-explain-head");
      const dLeft = el("div", "");
      dLeft.appendChild(el("span", "issuer-explain-kicker", "BDC Facility Attribution Detail"));
      dLeft.appendChild(el("div", "issuer-inspector-sub-plain", `${rec.holderFund} · ${rec.rawSpv} (${rec.period})`));
      dHead.appendChild(dLeft);
      const bdcHref = `#exposure?mode=bdc&view=positions&borrower=${encodeURIComponent(live.borrower || issuerName)}&tranche=${encodeURIComponent(rec.cohort)}&focus=${encodeURIComponent(rec.sourcePositionId)}`;
      dHead.appendChild(makeNavLink(bdcHref, "Focus row in BDC Tape →"));
      box.appendChild(dHead);

      if (rec.reason) box.appendChild(el("p", "issuer-assertion-body", rec.reason));
      if (rec.comparisonExclusionReason) {
        const exP = el("p", "issuer-assertion-sub");
        exP.appendChild(el("strong", "", "Mark-range exclusion: "));
        exP.appendChild(document.createTextNode(rec.comparisonExclusionReason));
        box.appendChild(exP);
      }

      if (Array.isArray(entry.envelope.evidenceRefs) && entry.envelope.evidenceRefs.length > 0) {
        const sRow = el("div", "issuer-inline-sources");
        sRow.appendChild(el("span", "issuer-inline-sources-lbl", "Filing:"));
        for (const s of entry.envelope.evidenceRefs) {
          sRow.appendChild(makeExtLink(s.url, `${formatSourceLabel(s)} ↗`, "issuer-inline-source-chip"));
        }
        box.appendChild(sRow);
      }

      if (Array.isArray(entry.envelope.limitations) && entry.envelope.limitations.length > 0) {
        const ul = el("ul", "issuer-lim-list");
        for (const l of entry.envelope.limitations) ul.appendChild(el("li", "", l));
        box.appendChild(ul);
      }

      const techDet = el("details", "issuer-tech-details");
      techDet.appendChild(el("summary", "issuer-tech-summary", "Technical Attribution Metadata"));
      const dl = el("dl", "issuer-kv-grid issuer-tech-kv");
      dl.append(el("dt", "", "Position Key"), el("dd", "", rec.positionKey));
      dl.append(el("dt", "", "Source Row ID"), el("dd", "", rec.sourcePositionId || "—"));
      dl.append(el("dt", "", "Holding Basis"), el("dd", "", rec.holdingBasis || "direct"));
      dl.append(el("dt", "", "Resolution / Review"), el("dd", "", `${rec.resolution} / ${rec.reviewStatus}`));
      techDet.appendChild(dl);
      box.appendChild(techDet);

      detTd.appendChild(box);
      detTr.appendChild(detTd);
      tbody.appendChild(detTr);
    }
  }

  for (const p of showOut) {
    const tr = el("tr", "issuer-row-out-of-pilot");
    const isOutJv = Boolean(p.jvOwnershipPct != null && Number(p.jvOwnershipPct) < 100);
    const tdFund = el("td", "");
    tdFund.appendChild(el("strong", "", p.fund || "—"));
    if (p.vehicle && p.vehicle !== p.fund) tdFund.appendChild(el("div", "issuer-cell-sub", p.vehicle));
    if (isOutJv) {
      tdFund.appendChild(el("div", "issuer-cell-jv", `Unconsolidated JV holding (${p.jvOwnershipPct}% look-through)`));
    } else {
      tdFund.appendChild(el("div", "issuer-cell-sub", "Direct fund holding"));
    }
    tr.appendChild(tdFund);

    const tdCoh = el("td", "");
    tdCoh.appendChild(el("span", "issuer-code-sm", p.tranche || "—"));
    tr.appendChild(tdCoh);

    tr.appendChild(el("td", "", p.spv || p.borrower || "—"));

    const tdTerms = el("td", "");
    const rateTxt = p.spreadBps != null ? `SOFR + ${p.spreadBps} bps` : p.couponPct != null ? `${p.couponPct}% fixed` : "—";
    tdTerms.appendChild(el("div", "", rateTxt));
    tdTerms.appendChild(el("div", "issuer-cell-sub", p.maturity || "—"));
    tr.appendChild(tdTerms);

    tr.appendChild(el("td", "num-col", p.fundedParM != null ? fmtUsdM(p.fundedParM) : "Undisclosed"));

    const tdFv = el("td", "num-col");
    tdFv.appendChild(el("div", "", p.fvM != null ? fmtUsdM(p.fvM) : "—"));
    if (p.fvPctFundedPar != null) {
      tdFv.appendChild(el("div", "issuer-cell-sub", `${Number(p.fvPctFundedPar).toFixed(2)}% FV/par`));
    }
    tr.appendChild(tdFv);

    const tdSt = el("td", "");
    tdSt.appendChild(el("span", "issuer-pill issuer-pill-muted", "Outside legal-attribution scope"));
    tdSt.appendChild(el("div", "issuer-cell-sub", "Analytical BDC tape only"));
    tr.appendChild(tdSt);

    const tdAct = el("td", "");
    const href = `#exposure?mode=bdc&view=positions&borrower=${encodeURIComponent(p.borrower || issuerName)}&tranche=${encodeURIComponent(p.tranche || "")}&focus=${encodeURIComponent(p.id || "")}`;
    tdAct.appendChild(makeNavLink(href, "BDC Tape →", "btn btn-subtle btn-sm"));
    tr.appendChild(tdAct);

    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  tableWrap.appendChild(table);
  tableCard.appendChild(tableWrap);
  sec.appendChild(tableCard);

  return sec;
}

/**
 * Renders a single Stress Radar signal card using shared methodology presentation.
 */
export function renderSignalCard(s, model) {
  const row = el("article", "issuer-signal-row");
  row.dataset.signalId = s.id;
  const searchTk = model?.display?.primaryTicker || model?.display?.displayName || "";

  const hasMeth = Boolean(s.methodologyResult && s.methodologyResult.status === "ok");
  const m = hasMeth ? s.methodologyResult : null;

  let headlineText = s.headline;
  let metricText = s.metric || "";
  let detailText = s.detail || "";
  let evidenceHref = null;
  if (m) {
    try {
      headlineText = renderMethodologySurface(m, "card_headline");
      metricText = renderMethodologySurface(m, "card_metric");
      detailText = renderMethodologySurface(m, "card_detail");
      evidenceHref = renderMethodologySurface(m, "evidence_href");
    } catch {
      headlineText = s.headline;
      metricText = s.metric || "";
      detailText = s.detail || "";
    }
  }

  const top = el("div", "issuer-signal-top");
  top.appendChild(
    el(
      "span",
      `issuer-pill ${s.severity === "elevated" ? "issuer-pill-conflict" : "issuer-pill-amber"}`,
      s.severity === "elevated" ? "Elevated" : "Watch"
    )
  );
  if (s.bucketLabel) top.appendChild(el("span", "issuer-pill issuer-pill-neutral", s.bucketLabel));
  if (metricText) top.appendChild(el("span", "issuer-signal-metric", metricText));
  row.appendChild(top);

  row.appendChild(el("h4", "issuer-signal-title", headlineText));

  const methLim = m ? m.limitationText || (Array.isArray(m.limitations) ? m.limitations.join(" ") : "") : "";
  if (methLim) {
    const limP = el("p", "issuer-signal-limitation");
    limP.appendChild(el("strong", "", "Methodology limitation: "));
    limP.appendChild(document.createTextNode(methLim));
    row.appendChild(limP);
  }
  if (s.qualificationNote && (!methLim || !methLim.includes(s.qualificationNote))) {
    row.appendChild(el("p", "issuer-assertion-sub", s.qualificationNote));
  } else if (!methLim && detailText) {
    row.appendChild(el("p", "issuer-assertion-sub", detailText));
  }

  const act = el("div", "issuer-card-actions");
  const stressHref = searchTk
    ? `#exposure?mode=stress&q=${encodeURIComponent(searchTk)}&sig=${encodeURIComponent(s.id)}`
    : `#exposure?mode=stress&sig=${encodeURIComponent(s.id)}`;
  act.appendChild(makeNavLink(stressHref, "Inspect signal →"));
  if (evidenceHref) {
    act.appendChild(makeNavLink(evidenceHref, "Open methodology evidence →", "btn btn-outline btn-sm"));
  }
  if (s.sourceUrl) {
    act.appendChild(makeExtLink(s.sourceUrl, `${s.sourceLabel || "Source filing"} ↗`, "btn btn-subtle btn-sm"));
  }
  row.appendChild(act);

  if (m) {
    const tech = el("details", "issuer-tech-details");
    tech.appendChild(el("summary", "issuer-tech-summary", "Methodology Provenance"));
    const dl = el("dl", "issuer-kv-grid issuer-tech-kv");
    dl.append(el("dt", "", "Rule"), el("dd", "", `${m.ruleId} v${m.ruleVersion || "1.0.0"}`));
    if (m.snapshot) dl.append(el("dt", "", "Snapshot"), el("dd", "", m.snapshot));
    if (m.selectionMode) dl.append(el("dt", "", "Selection Mode"), el("dd", "", m.selectionMode));
    tech.appendChild(dl);
    row.appendChild(tech);
  }

  return row;
}

/**
 * Shared Tab: Stress Signals (3 tiers), Optional Insurer Schedule D, Deadlines & Research.
 */
export function renderContextTab(model, onRetry) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-context";
  const issuerName = model.display?.displayName || model.groupId;
  const searchTk = model.display?.primaryTicker || issuerName;

  // 1. Stress Radar Signals
  const srCard = el("section", "issuer-card");
  const srHead = el("div", "issuer-table-head-row");
  srHead.appendChild(
    el(
      "h3",
      "issuer-section-title",
      model.datasetHealth.stressRadar.available
        ? `Stress Radar Signals (${model.stressSignals.length})`
        : "Stress Radar Signals"
    )
  );
  srHead.appendChild(makeNavLink(`#exposure?mode=stress&q=${encodeURIComponent(searchTk)}`, "Open in Stress Radar →"));
  srCard.appendChild(srHead);

  if (!model.datasetHealth.stressRadar.available) {
    srCard.appendChild(renderUnavailableNotice("Stress Radar", model.datasetHealth.stressRadar.error, onRetry));
  } else if (model.stressSignals.length === 0) {
    srCard.appendChild(el("p", "issuer-empty-note", "No active Stress Radar signals matched."));
  } else {
    const tierDefs = [
      {
        key: "direct",
        heading: `Direct ${issuerName} Signals`,
        sub: `Signals directly measuring ${issuerName} debt instruments, tranche marks, or facility terms.`,
      },
      {
        key: "related",
        heading: "Related Transactions & Peer Comparisons",
        sub: `Counterparty financings naming ${issuerName}, or cross-issuer GPU SPV spread comparisons.`,
      },
      {
        key: "marketContext",
        heading: "Broader Market & Regulatory Context",
        sub: "Sector-wide regulatory catalysts, multi-insurer statutory summaries, or broader private-credit market indicators.",
      },
    ];
    for (const t of tierDefs) {
      const list = model.stressSignalTiers[t.key] || [];
      if (list.length === 0) continue;
      const tierWrap = el("div", "issuer-signal-tier");
      tierWrap.dataset.signalTier = t.key;
      tierWrap.appendChild(el("h4", "issuer-sub-heading", `${t.heading} (${list.length})`));
      tierWrap.appendChild(el("p", "issuer-muted", t.sub));
      const srList = el("div", "issuer-signal-list");
      for (const s of list) srList.appendChild(renderSignalCard(s, model));
      tierWrap.appendChild(srList);
      srCard.appendChild(tierWrap);
    }
  }
  sec.appendChild(srCard);

  // 2. Life-Insurer NAIC Schedule D (shown only when configured or when matched holdings exist)
  if (model.dossierConfig?.showInsurerSection !== false || model.insurers.positions.length > 0 || model.insurers.migrations.length > 0) {
    const insCard = el("section", "issuer-card");
    const insHead = el("div", "issuer-table-head-row");
    insHead.appendChild(
      el(
        "h3",
        "issuer-section-title",
        model.insurers.available
          ? `Life-Insurer NAIC Schedule D (${model.insurers.positions.length} YE holdings · ${model.insurers.migrations.length} Q3 activity)`
          : "Life-Insurer NAIC Schedule D"
      )
    );
    insHead.appendChild(
      makeNavLink(`#exposure?mode=insurers&q=${encodeURIComponent(searchTk)}`, "Open Insurer Schedule D →")
    );
    insCard.appendChild(insHead);
    insCard.appendChild(
      el(
        "p",
        "issuer-muted",
        "NAIC statutory filings report CUSIP-level holdings separately from the SEC credit-agreement relationship graph and are not joined into credit-agreement legal assertions."
      )
    );

    if (!model.insurers.available) {
      insCard.appendChild(
        renderUnavailableNotice("Life-Insurer Schedule D", model.datasetHealth.insurerScheduleD.error, onRetry)
      );
    } else if (model.insurers.positions.length === 0 && model.insurers.migrations.length === 0) {
      insCard.appendChild(
        el("p", "issuer-empty-note", `No NAIC Schedule D statutory holdings matched for ${issuerName} in current coverage.`)
      );
    } else {
      if (model.insurers.positions.length > 0) {
        const tw = el("div", "table-wrap");
        tw.tabIndex = 0;
        const t = el("table", "issuer-table");
        const th = el("thead", "");
        const hr = el("tr", "");
        for (const c of ["Insurer", "CUSIP", "Statutory Description", "NAIC", "Coupon / Mat.", "Par", "BACV / FV"]) {
          hr.appendChild(el("th", "", c));
        }
        th.appendChild(hr);
        t.appendChild(th);
        const tb = el("tbody", "");
        for (const p of model.insurers.positions) {
          const tr = el("tr", "");
          tr.appendChild(el("td", "", p.insurer));
          tr.appendChild(el("td", "", p.cusip));
          tr.appendChild(el("td", "", p.description));
          tr.appendChild(el("td", "", p.naicDesignation || "—"));
          tr.appendChild(el("td", "", `${p.couponPct != null ? `${p.couponPct}%` : "—"} · ${p.maturityDate || "—"}`));
          tr.appendChild(el("td", "num-col", p.parM != null ? fmtUsdM(p.parM) : "—"));
          tr.appendChild(
            el(
              "td",
              "num-col",
              `${p.bacvM != null ? fmtUsdM(p.bacvM) : "—"} / ${p.fairValueM != null ? fmtUsdM(p.fairValueM) : "—"}`
            )
          );
          tb.appendChild(tr);
        }
        t.appendChild(tb);
        tw.appendChild(t);
        insCard.appendChild(tw);
      }

      for (const mig of model.insurers.migrations) {
        const mBox = el("div", "issuer-tail-box");
        mBox.appendChild(el("strong", "", `${mig.period || "Q3 2026"} · ${mig.insurer} (${mig.eventType}): `));
        mBox.appendChild(
          document.createTextNode(
            `${mig.issuer} — ${mig.parM != null ? fmtUsdM(mig.parM) : "—"} par · NAIC ${mig.newNaic}. ${mig.deltaNote || ""}`
          )
        );
        if (mig.sourceUrl) {
          mBox.appendChild(document.createTextNode(" "));
          mBox.appendChild(makeExtLink(mig.sourceUrl, "Statutory PDF ↗", "issuer-inline-source-chip"));
        }
        insCard.appendChild(mBox);
      }
    }
    sec.appendChild(insCard);
  }

  // 3. SEC Contractual Deadlines & Research Grid
  const splitGrid = el("div", "issuer-context-split");

  const dlCard = el("section", "issuer-card");
  dlCard.appendChild(
    el(
      "h3",
      "issuer-section-title",
      model.datasetHealth.deadlines.available
        ? `SEC Contractual Deadlines (${model.deadlines.length})`
        : "SEC Contractual Deadlines"
    )
  );
  if (!model.datasetHealth.deadlines.available) {
    dlCard.appendChild(
      renderUnavailableNotice("SEC Contractual Deadlines", model.datasetHealth.deadlines.error, onRetry)
    );
  } else if (model.deadlines.length === 0) {
    dlCard.appendChild(el("p", "issuer-empty-note", "No contractual deadlines tracked."));
  } else {
    const ul = el("ul", "issuer-dl-list");
    for (const dl of model.deadlines) {
      const li = el("li", "issuer-dl-item");
      li.appendChild(el("span", "issuer-dl-date", dl.date || "—"));
      const body = el("div", "issuer-dl-body");
      body.appendChild(el("strong", "", dl.title));
      if (dl.sourceUrl) {
        body.appendChild(document.createTextNode(" "));
        body.appendChild(makeExtLink(dl.sourceUrl, "SEC Filing ↗", "issuer-inline-source-chip"));
      }
      li.appendChild(body);
      ul.appendChild(li);
    }
    dlCard.appendChild(ul);
  }
  splitGrid.appendChild(dlCard);

  const resCard = el("section", "issuer-card");
  resCard.id = "issuer-research-card";
  const resTotal = model.research.items.length + model.research.briefs.length;
  resCard.appendChild(
    el(
      "h3",
      "issuer-section-title",
      model.research.available || model.research.briefsAvailable ? `Research & Briefs (${resTotal})` : "Research & Briefs"
    )
  );
  if (!model.research.available) {
    resCard.appendChild(
      renderUnavailableNotice("Research Reports & Scenarios", model.datasetHealth.research.error, onRetry)
    );
  }
  if (!model.research.briefsAvailable) {
    resCard.appendChild(
      renderUnavailableNotice("Monday Institutional Briefs", model.datasetHealth.briefs.error, onRetry)
    );
  }
  if (resTotal === 0 && model.research.available && model.research.briefsAvailable) {
    resCard.appendChild(el("p", "issuer-empty-note", "No linked research items."));
  } else if (resTotal > 0) {
    const ul = el("ul", "issuer-dl-list");
    for (const r of model.research.items) {
      const li = el("li", "issuer-dl-item");
      li.appendChild(el("span", "issuer-pill issuer-pill-neutral", r.number || r.kind));
      const body = el("div", "issuer-dl-body");
      const a = makeNavLink(r.href, `${r.title} →`, "issuer-research-link");
      a.dataset.researchId = r.id;
      body.appendChild(a);
      li.appendChild(body);
      ul.appendChild(li);
    }
    for (const b of model.research.briefs) {
      const li = el("li", "issuer-dl-item");
      li.appendChild(el("span", "issuer-pill issuer-pill-neutral", "Monday Brief"));
      const body = el("div", "issuer-dl-body");
      const a = makeNavLink(b.href, `${b.title} →`, "issuer-research-link");
      a.dataset.briefId = b.id;
      body.appendChild(a);
      li.appendChild(body);
      ul.appendChild(li);
    }
    resCard.appendChild(ul);
  }
  splitGrid.appendChild(resCard);

  sec.appendChild(splitGrid);
  return sec;
}
