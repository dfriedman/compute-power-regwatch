/**
 * Compute & Power RegWatch — Shared Issuer Dossier Registry & Configuration (Phase 3.1.1).
 *
 * Single source of truth for registered issuer research dossiers:
 * - Reuses `js/issuers.js` canonical group IDs, tickers, aliases, and discovery tokens.
 * - Drives routing, allowed tabs, section order, search discovery links, coverage notes,
 *   layout references, and foregrounded research questions from one registration.
 * - Must NEVER decide who owes, pledges, or guarantees anything (legal facts come strictly
 *   from `data/entity_relationships.json` via `js/entity_relationships.js`).
 */

import { ISSUER_REGISTRY } from "./issuers.js?v=20261231f";

export const DEFAULT_ISSUER_TABS = [
  { id: "structure", label: "Legal Structure & Entities" },
  { id: "credit", label: "Financing Tape" },
  { id: "bdc", label: "BDC Holdings & Attribution" },
  { id: "context", label: "Stress, Insurers & Deadlines" },
];

export const GENERIC_ISSUER_TABS = [
  { id: "structure", label: "Legal Structure & Entities" },
  { id: "credit", label: "Financing Tape" },
  { id: "context", label: "Evidence, Signals & Research" },
];

export const IREN_ISSUER_TABS = [
  { id: "structure", label: "Funding & Structure" },
  { id: "credit", label: "Instruments & Covenants" },
  { id: "support", label: "Parent Support & Hedges" },
  { id: "context", label: "Evidence & Related Research" },
];

const COREWEAVE_DOSSIER_CONFIG = {
  groupId: "coreweave",
  enabled: true,
  navId: "sub-issuer-crwv",
  navLabel: "CoreWeave Dossier",
  navTitle: "Integrated CoreWeave Legal Structure, Credit & BDC Dossier",
  overviewLinkLabel: "CoreWeave (CRWV) — Legal Entities, Parent Recourse & BDC Attribution →",
  headerKicker: "Integrated Issuer Research Dossier",
  headingOverride: null,
  scopeNoteTitle: "Pilot Coverage Scope:",
  scopeNoteText:
    "The legal-entity graph currently maps CoreWeave's mid/late-2026 SEC Form 8-K financings (DDTL 5.5, DDTL 4.5, and 2.875% Converts due 2033). Earlier pre-August 2026 facilities (including DDTL 1.0–3.0, the earlier DDTL V SOFR+450 tranche, and CCAC II / IV credit agreements) are not yet ingested into this legal graph — where reported by BDCs or insurers, they appear on the BDC Holdings and Stress, Insurers & Deadlines tabs.",
  diagramId: "coreweave_structure_v1",
  defaultTab: "structure",
  tabs: DEFAULT_ISSUER_TABS,
  showBdcTab: true,
  showInsurerSection: true,
  showKpiStrip: true,
  questionPrompts: [],
};

const IREN_DOSSIER_CONFIG = {
  groupId: "iren",
  enabled: true,
  navId: "sub-issuer-iren",
  navLabel: "IREN Hardware 3 Dossier",
  navTitle: "IREN Hardware 3 (GPU Financing 1.0) — Funding Reconciliation, Legal Map & Parent Support",
  overviewLinkLabel: "IREN (IREN) — Hardware 3 GPU Financing, Escrow & Parent Support →",
  headerKicker: "Bounded Case Study · Reporting Date Sep 30, 2026 (Filings Through Nov 5, 2026)",
  headingOverride: "IREN | Hardware 3 GPU financing",
  scopeNoteTitle: "Hardware 3 Case-Study Scope:",
  scopeNoteText:
    "Bounded to GPU Financing 1.0 (IE US Hardware 3 LLC at Childress, Texas) as of September 30, 2026 with October 1 subsequent events separated. Excludes recourse GPU Financings 2.0 and 3.0, consolidated convertible notes, and unrelated facilities.",
  diagramId: "iren_hw3_structure_v1",
  defaultTab: "structure",
  tabs: IREN_ISSUER_TABS,
  showBdcTab: false,
  showInsurerSection: false,
  showKpiStrip: false,
  questionPrompts: [
    "How much financing was committed, funded/issued, and outstanding on Sep 30, 2026?",
    "How could $1.05B of note proceeds sit in escrow while accruing interest, and what changed on Oct 1?",
    "Which obligations can reach IREN Limited if Microsoft declines a tranche vs. stay with IE US Hardware 3 LLC?",
  ],
};

const REGISTERED_DOSSIERS = new Map([
  [COREWEAVE_DOSSIER_CONFIG.groupId, COREWEAVE_DOSSIER_CONFIG],
  [IREN_DOSSIER_CONFIG.groupId, IREN_DOSSIER_CONFIG],
]);

/**
 * Canonical issuer display metadata sourced strictly from `js/issuers.js`.
 */
export function getIssuerDisplayConfig(groupId) {
  const id = String(groupId || "").trim().toLowerCase();
  const canonical = ISSUER_REGISTRY.find((x) => x.id === id) || null;
  return {
    groupId: id,
    displayName: canonical ? canonical.name : id,
    primaryTicker: canonical && canonical.tickers && canonical.tickers.length ? canonical.tickers[0] : "",
    tickers: canonical && Array.isArray(canonical.tickers) ? canonical.tickers : [],
    canonical,
  };
}

/**
 * Build a generic, CoreWeave-free fallback dossier configuration for any unregistered
 * or temporary test-only issuer group present in a snapshot.
 */
export function buildGenericDossierConfig(groupId, display) {
  const id = String(groupId || "").trim().toLowerCase();
  const name = display?.displayName || id || "Issuer";
  return {
    groupId: id,
    enabled: false,
    isGenericFallback: true,
    navId: `sub-issuer-${id}`,
    navLabel: `${name} Dossier`,
    navTitle: `Integrated ${name} Legal Structure & Financing Dossier`,
    overviewLinkLabel: `${name} — Legal Entities & Financing Structure →`,
    headerKicker: "Issuer Research Dossier",
    headingOverride: null,
    scopeNoteTitle: null,
    scopeNoteText: null,
    diagramId: null,
    defaultTab: "structure",
    tabs: GENERIC_ISSUER_TABS,
    showBdcTab: false,
    showInsurerSection: false,
    showKpiStrip: true,
    questionPrompts: [],
  };
}

/**
 * Return the registered dossier configuration for `groupId`, or `null` if unregistered.
 */
export function getRegisteredIssuerDossier(groupId) {
  const id = String(groupId || "").trim().toLowerCase();
  return REGISTERED_DOSSIERS.get(id) || null;
}

/**
 * Return either the registered dossier config, an explicit test override, or a generic
 * fallback config (never returning another issuer's configuration).
 */
export function resolveIssuerDossierConfig(groupId, display, overrideConfig = null) {
  if (overrideConfig && typeof overrideConfig === "object") {
    return { ...buildGenericDossierConfig(groupId, display), ...overrideConfig, groupId: String(groupId || "").trim().toLowerCase() };
  }
  const registered = getRegisteredIssuerDossier(groupId);
  if (registered) return registered;
  return buildGenericDossierConfig(groupId, display);
}

/**
 * Return all currently enabled issuer dossiers in deterministic registration order.
 */
export function getEnabledIssuerDossiers() {
  return Array.from(REGISTERED_DOSSIERS.values()).filter((c) => c.enabled);
}

/**
 * Check whether an issuer group has an enabled public dossier route.
 */
export function isIssuerDossierEnabled(groupId) {
  const cfg = getRegisteredIssuerDossier(groupId);
  return Boolean(cfg && cfg.enabled);
}

/**
 * Return the allowed tabs for a dossier group.
 */
export function getIssuerTabs(groupId, overrideConfig = null) {
  const cfg = resolveIssuerDossierConfig(groupId, getIssuerDisplayConfig(groupId), overrideConfig);
  return Array.isArray(cfg.tabs) && cfg.tabs.length > 0 ? cfg.tabs : GENERIC_ISSUER_TABS;
}

/**
 * Backward-compatible Set of enabled issuer dossier group IDs.
 */
export const SUPPORTED_ISSUER_DOSSIERS = new Set(getEnabledIssuerDossiers().map((c) => c.groupId));
