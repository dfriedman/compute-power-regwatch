/**
 * Compute & Power RegWatch — Integrated Issuer Research Page (Phase 3.1).
 *
 * Pilot focus: CoreWeave (`#issuer/coreweave`), built on top of the Phase 3.0
 * bitemporal legal-entity / obligation / evidence graph (`data/entity_relationships.json`
 * queried strictly via `js/entity_relationships.js`) and live Phase 2.5 datasets.
 *
 * Guardrails:
 * - Zero consolidated debt total or universal `totalExposure` across distinct legal
 *   entities or mixed balance measures.
 * - Research group is strictly for discovery; roles of related companies are never
 *   attributed to another legal entity.
 * - All diagram labels, amounts, pricing, maturities, and recourse edges are derived
 *   strictly from authoritative records (zero hardcoded legal claims).
 * - Proposed assertions and candidate BDC mappings are strictly separated under
 *   Pending Editorial Review and never presented as confirmed affirmative legal claims;
 *   accepted items automatically render in confirmed tables.
 * - Analytical BDC cohort metrics are strictly separated from legal facility attribution.
 * - Dataset loading/error states propagate honestly; failed loads never silently render
 *   as zero counts or complete populations.
 * - Model profile links are navigation-only and never create legal edges or cash flows.
 * - Strictly XSS-safe DOM (createElement / createElementNS / textContent only; zero raw HTML).
 */

import {
  entityRoles,
  explain,
  groupContext,
  instrumentContext,
  positionResolution,
} from "./entity_relationships.js?v=20261231e";
import { matchesSearch } from "./filters.js?v=20261231e";
import {
  ISSUER_REGISTRY,
  classifyCreditDealMatch,
  dedupeRecordsById,
  parseSearchQuery,
} from "./issuers.js?v=20261231e";
import { renderMethodologySurface } from "./methodology_render.js?v=20261231e";
import { getPublicResearchMemos, getPublicResearchReports } from "./research_ui.js?v=20261231e";
import { createShareButton } from "./share.js?v=20261231e";
import { isWatched, toggleWatchItem } from "./watchlist.js?v=20261231e";
import { fmtUsdM } from "./overview_ui.js?v=20261231e";

const SVG_NS = "http://www.w3.org/2000/svg";

export const ISSUER_TABS = [
  { id: "structure", label: "Legal Structure & Entities" },
  { id: "credit", label: "Financing Tape" },
  { id: "bdc", label: "BDC Holdings & Attribution" },
  { id: "context", label: "Stress, Insurers & Deadlines" },
];

export const SUPPORTED_ISSUER_DOSSIERS = new Set(["coreweave"]);

const PREDICATE_LABELS = {
  borrower_under: "Borrower",
  issuer_under: "Direct Issuer",
  owes: "Owes Obligation",
  guarantees: "Unconditional Guarantee",
  provides_conditional_support_for: "Conditional / Limited Support",
  pledges_collateral_for: "Equity / Collateral Pledge",
  agent_under: "Administrative / Collateral Agent",
  holds_position_in: "Confirmed Position Holder",
  owns_interest_in: "Equity Ownership (Non-Recourse Context)",
  tenant_under: "Lease Tenant",
};

const MEASURE_LABELS = {
  commitment: "Facility Commitment",
  issued_principal: "Issued Principal",
  funded_par: "Funded Par (Reported)",
  unfunded_commitment: "Unfunded Commitment",
  fair_value: "Fair Value (ASC 820)",
  cost: "Amortized Cost",
};

const ENTITY_TYPE_LABELS = {
  corporation: "Parent Corporation",
  spv_llc: "Borrower SPV (LLC)",
  spv_holdco_llc: "SPV Holdco (LLC)",
  bdc_fund: "BDC Fund",
  bank_agent: "Bank / Agent",
};

const INSTRUMENT_KIND_LABELS = {
  facility: "Credit Facility",
  notes: "Senior Notes",
  support_agreement: "Credit Support Agreement",
  lease: "Data-Center Lease",
};

const AMOUNT_STATUS_LABELS = {
  known: "Documented",
  undisclosed: "Undisclosed in filing",
  not_applicable: "Not applicable",
  estimated: "Estimated",
};

const LIMIT_STATUS_LABELS = {
  documented_no_hard_cap: "Documented (no hard dollar cap)",
  limited_to_pledged_collateral: "Limited to pledged SPV equity collateral",
  capped: "Subject to hard dollar cap",
  undisclosed: "Limit undisclosed in filing",
};

const REVIEW_BASIS_LABELS = {
  contemporaneous: "Point-in-time review",
  retrospective: "Retrospective review",
};

const COHORT_DISPLAY_LABELS = {
  DDTL_VV_550: "DDTL V-V (SOFR + 550 bps)",
  DDTL_V_450: "DDTL V (SOFR + 450 bps)",
  CCAC_IV: "CCAC IV (SOFR + 600 bps)",
  CCAC_II: "CCAC II",
  CRWV_UNSEC_2032: "CoreWeave Unsecured Notes due 2032",
};

const RELATION_DISPLAY_LABELS = {
  same_research_group_context: "Same discovery group (no automatic recourse)",
  owns_interest_in: "Equity ownership (non-recourse context)",
  owned_by: "Parent / equity holder (no automatic guarantee)",
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function safeExternalUrl(raw) {
  const s = String(raw || "").trim();
  return /^https?:\/\//i.test(s) ? s : null;
}

function safeRelativeOrHashHref(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s.startsWith("#")) return s;
  if (/^https?:\/\//i.test(s)) return s;
  if (!s.includes("://") && !/^javascript:/i.test(s) && !/^data:/i.test(s)) return s;
  return null;
}

function makeExtLink(href, label, className = "issuer-ext-link") {
  const safe = safeExternalUrl(href);
  if (!safe) return el("span", className, label);
  const a = el("a", className, label);
  a.href = safe;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

function makeNavLink(href, label, className = "btn btn-outline btn-sm") {
  const safe = safeRelativeOrHashHref(href);
  const a = el("a", className, label);
  a.href = safe || "#overview";
  return a;
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function formatMeasureAmount(obs) {
  if (!obs) return "—";
  if (obs.amountStatus && obs.amountStatus !== "known") {
    return AMOUNT_STATUS_LABELS[obs.amountStatus] || String(obs.amountStatus).replace(/_/g, " ");
  }
  if (obs.value === null || obs.value === undefined || !Number.isFinite(Number(obs.value))) {
    return "Undisclosed";
  }
  const unit = String(obs.unit || "").toLowerCase();
  const n = Number(obs.value);
  if (unit === "million" || unit === "usd_m") return fmtUsdM(n);
  if (unit === "percent" || unit === "pct") return `${n.toFixed(2)}%`;
  if (unit === "bps") return `${Math.round(n)} bps`;
  return `${n.toLocaleString("en-US")} ${obs.unit || ""}`.trim();
}

function formatPredicate(pred) {
  return PREDICATE_LABELS[pred] || String(pred || "").replace(/_/g, " ");
}

function formatCapacity(cap) {
  if (!cap) return "";
  return String(cap)
    .replace(/_/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function formatOperativeStatus(op) {
  const map = {
    in_force: "In force",
    pending_conditions: "Triggered only upon specified conditions",
    terminated: "Terminated",
    unknown: "Historical snapshot only",
  };
  return map[op] || String(op || "—").replace(/_/g, " ");
}

function formatReviewStatusLabel(revStatus) {
  const map = {
    accepted: "Confirmed",
    proposed: "Pending editorial review",
    rejected: "Rejected (withheld)",
    superseded: "Superseded",
  };
  return map[revStatus] || String(revStatus || "Unknown");
}

function formatResolutionBadge(res, revStatus) {
  if (res === "confirmed" && revStatus === "accepted") {
    return { label: "Confirmed facility link", tone: "accepted" };
  }
  if (res === "candidate" && revStatus === "proposed") {
    return { label: "Pending review (candidate)", tone: "pending" };
  }
  if (res === "conflict") {
    return { label: "Conflict (Held)", tone: "conflict" };
  }
  if (res === "rejected") {
    return { label: "Rejected", tone: "muted" };
  }
  return { label: "Unresolved", tone: "unresolved" };
}

function formatCohortName(code) {
  return COHORT_DISPLAY_LABELS[code] || String(code || "—");
}

function formatInstrumentKind(kind) {
  return INSTRUMENT_KIND_LABELS[kind] || String(kind || "").replace(/_/g, " ");
}

function formatSourceLabel(s) {
  if (!s || typeof s !== "object") return "Primary Filing";
  if (s.title) return s.title;
  const parts = [];
  if (s.exhibit) parts.push(s.exhibit);
  if (s.locator) parts.push(s.locator);
  if (parts.length > 0) {
    return s.availableOn ? `${parts.join(" · ")} (${s.availableOn})` : parts.join(" · ");
  }
  return s.documentId || s.sourceId || "Primary Filing";
}

function formatReviewBasis(basis) {
  return REVIEW_BASIS_LABELS[basis] || String(basis || "point-in-time review");
}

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

function buildDatasetHealth(data, opts = {}) {
  const loaded = opts.loaded && typeof opts.loaded === "object" ? opts.loaded : null;
  const errors = opts.errors && typeof opts.errors === "object" ? opts.errors : {};

  const check = (key, label, presentFn) => {
    const explicitlyFailed = loaded !== null && Object.prototype.hasOwnProperty.call(loaded, key) && loaded[key] === false;
    const missingData = !presentFn(data[key]);
    const available = !explicitlyFailed && !missingData;
    const defaultReason = `${label} dataset failed to load or is unavailable.`;
    return {
      key,
      label,
      available,
      error: available ? null : errors[key] || defaultReason,
    };
  };

  return {
    entityRelationships: check("entityRelationships", "Legal Relationship Graph", (v) => Boolean(v && typeof v === "object")),
    creditDeals: check("creditDeals", "Financing Tape (SEC Credit Deals)", (v) => Boolean(v && Array.isArray(v.deals))),
    bdcPrivateCredit: check("bdcPrivateCredit", "BDC Private-Credit Holdings", (v) => Boolean(v && Array.isArray(v.positions))),
    stressRadar: check("stressRadar", "Stress Radar", (v) => Boolean(v && Array.isArray(v.signals))),
    insurerScheduleD: check("insurerScheduleD", "Life-Insurer Schedule D", (v) => Boolean(v && Array.isArray(v.positions))),
    deadlines: check("deadlines", "SEC Contractual Deadlines", (v) => Array.isArray(v)),
    research: check("research", "Research Reports & Scenarios", (v) => Boolean(v && typeof v === "object" && (Array.isArray(v.reports) || Array.isArray(v.memos)))),
    briefs: check("briefs", "Monday Institutional Briefs", (v) => Boolean(v && Array.isArray(v.briefs))),
  };
}

/**
 * Classify a matched Stress Radar signal into:
 * - `direct`: directly about this issuer's own debt, tranches, or facilities
 * - `related`: counterparty transaction or cross-issuer comparison naming this issuer
 * - `marketContext`: broader sector, multi-insurer, or regulatory catalyst context
 */
export function classifyStressSignalTier(signal, groupId, display) {
  const s = signal || {};
  const id = String(s.id || "").toLowerCase();
  const tk = String(s.ticker || "").toUpperCase();
  const iss = String(s.issuer || "").toLowerCase();
  const targetKind = String(s.targetRef?.kind || "").toLowerCase();
  const targetBorrower = String(s.targetRef?.borrower || "").toLowerCase();
  const primaryTk = String(display?.primaryTicker || "").toUpperCase();
  const nameLower = String(display?.displayName || groupId || "").toLowerCase();

  // Market-wide catalysts & multi-issuer structural buckets
  if (s.bucket === "reg_catalysts" || targetKind === "docket") {
    return "marketContext";
  }
  if (s.bucket === "insurer_naic" || targetKind === "insurer_positions") {
    return "marketContext";
  }
  if (id === "sig-bdc-unavailable-unfunded" || (targetKind === "bdc_positions" && targetBorrower && !targetBorrower.includes(nameLower))) {
    return "marketContext";
  }

  // Direct issuer signals: single-issuer ticker match or explicit borrower match
  if (
    (primaryTk && tk === primaryTk) ||
    (nameLower && targetBorrower === nameLower) ||
    (groupId === "coreweave" &&
      (id.startsWith("sig-crwv-") ||
        id.startsWith("sig-disp-ccac-") ||
        id.startsWith("sig-disp-ddtl-vv-") ||
        id.startsWith("sig-contract-tail-crwv-")))
  ) {
    return "direct";
  }

  // Related transactions & peer comparisons (e.g., Galaxy Helios II vs. Hut 8 coupon gap, GPU SPV spread comparison)
  if (
    s.methodologyResult?.ruleId === "coupon_gap_v1" ||
    id.includes("spread-recourse") ||
    (primaryTk && tk.includes(primaryTk)) ||
    (nameLower && iss.includes(nameLower))
  ) {
    return "related";
  }

  return "marketContext";
}

function resolveHumanTargetName(objType, objId, names) {
  if (objType === "instrument") return names.instruments.get(objId) || objId;
  if (objType === "obligation") return names.obligations.get(objId) || objId;
  if (objType === "entity") return names.entities.get(objId) || objId;
  return objId || "—";
}

function inspectAssertionState(snapshot, instrumentEnv, { entityId, predicates }) {
  if (!snapshot) return { status: "unavailable", assertion: null };
  if (!instrumentEnv || instrumentEnv.status === "error") return { status: "unavailable", assertion: null };

  const predSet = new Set(predicates);

  // 1. Confirmed / accepted in instrumentContext
  const acceptedPool = [
    ...(instrumentEnv.records?.scopedSupport || []),
    ...Object.values(instrumentEnv.records?.partiesByRole || {}).flat(),
  ];
  const acceptedHit = acceptedPool.find(
    (a) => predSet.has(a.predicate) && (!entityId || a.entityId === entityId)
  );
  if (acceptedHit) {
    return { status: "accepted", assertion: acceptedHit };
  }

  // 2. Pending editorial review in instrumentContext
  const pendingHit = (instrumentEnv.pendingReview || []).find(
    (a) => !a.itemType && predSet.has(a.predicate) && (!entityId || a.entityId === entityId)
  );
  if (pendingHit) {
    return { status: "proposed", assertion: pendingHit };
  }

  // 3. Check raw snapshot for an explicitly rejected assertion on this instrument/obligations
  const scopedInsIds = new Set([
    instrumentEnv.records?.instrument?.instrumentId,
    ...(instrumentEnv.records?.childInstruments || []).map((c) => c.instrumentId),
  ].filter(Boolean));
  const scopedOblIds = new Set((instrumentEnv.records?.obligations || []).map((o) => o.obligationId));
  const knownBy = String(snapshot.knownBy || "");

  const rejectedHit = (snapshot.assertions || []).find((a) => {
    if (!a || a.reviewStatus !== "rejected") return false;
    if (String(a.availableOn || "") > knownBy) return false;
    if (!predSet.has(a.predicate)) return false;
    if (entityId && a.subject?.id !== entityId) return false;
    const objId = a.object?.id;
    return (
      (a.object?.type === "instrument" && scopedInsIds.has(objId)) ||
      (a.object?.type === "obligation" && scopedOblIds.has(objId)) ||
      scopedInsIds.has(a.governingInstrumentId)
    );
  });
  if (rejectedHit) {
    return { status: "rejected", assertion: rejectedHit };
  }

  return { status: "absent", assertion: null };
}

const METHODOLOGY_GOVERNED_COHORTS = new Set(["DDTL_VV_550", "CCAC_IV"]);

function formatDealPricing(deal) {
  if (!deal) return "Pricing undisclosed";
  const ip = deal.issue_price;
  if (typeof ip === "number" && Number.isFinite(ip) && ip < 100 && deal.coupon_rate_pct != null) {
    const oidPct = Math.round((100 - ip) * 1000) / 1000;
    return `${Number(deal.coupon_rate_pct).toFixed(3)}% Fixed (${ip.toFixed(3)}% issue price · ${oidPct.toFixed(3)}% OID)`;
  }
  return deal.couponOrSpread || "Pricing undisclosed";
}

function extractExplicitLegalStructure(deal) {
  const ls = deal && typeof deal.legalStructure === "object" && deal.legalStructure ? deal.legalStructure : null;
  if (!ls) {
    return {
      status: "absent",
      reviewStatus: null,
      noteIssuer: null,
      landlordAndSubsidiaryGuarantor: null,
      directParent: null,
      completionGuarantor: null,
      completionGuaranteeScope: null,
      indirectCorporateParent: null,
      tenant: deal?.tenant_name || null,
      sources: [],
    };
  }
  const rev = ls.reviewStatus || "proposed";
  if (rev === "rejected") {
    return {
      status: "rejected",
      reviewStatus: "rejected",
      noteIssuer: null,
      landlordAndSubsidiaryGuarantor: null,
      directParent: null,
      completionGuarantor: null,
      completionGuaranteeScope: null,
      indirectCorporateParent: null,
      tenant: null,
      sources: Array.isArray(ls.sources) ? ls.sources : [],
    };
  }
  return {
    status: rev === "accepted" ? "accepted" : "proposed",
    reviewStatus: rev,
    noteIssuer: ls.noteIssuer || null,
    landlordAndSubsidiaryGuarantor: ls.landlordAndSubsidiaryGuarantor || null,
    directParent: ls.directParent || null,
    completionGuarantor: ls.completionGuarantor || null,
    completionGuaranteeScope: ls.completionGuaranteeScope || null,
    indirectCorporateParent: ls.indirectCorporateParent || null,
    tenant: ls.tenant || deal?.tenant_name || null,
    sources: Array.isArray(ls.sources) ? ls.sources : [],
  };
}

function deriveInstrumentDisplayTitle(ins, env) {
  const rawLabel = ins?.label || env?.records?.instrument?.label || ins?.instrumentId || "Instrument";
  const measureInfo = summarizeInstrumentMeasure(env);
  // Strip any static parenthetical dollar figure (e.g. "($2.6B GPU-Backed DDTL)" or "($4.2B)") when live observation exists
  const stripped = rawLabel.replace(/\s*\(\$\s*[\d.,]+\s*[BMK][^)]*\)\s*$/i, "").trim();
  if (measureInfo.measure && measureInfo.amountStatus === "known" && measureInfo.rawValueM != null) {
    return `${stripped} (${measureInfo.formattedValue} ${measureInfo.fullMeasureLabel})`;
  }
  return stripped || rawLabel;
}

function summarizeInstrumentMeasure(instrumentEnv) {
  const amtMap = instrumentEnv?.records?.amountsByMeasure || {};
  if (amtMap.commitment && amtMap.commitment.length > 0) {
    const obs = amtMap.commitment[0];
    return {
      measure: "commitment",
      measureLabel: "Commitment",
      fullMeasureLabel: "Facility Commitment",
      formattedValue: formatMeasureAmount(obs),
      rawValueM: typeof obs.value === "number" && Number.isFinite(obs.value) ? obs.value : null,
      observedOn: obs.observedOn || null,
      amountStatus: obs.amountStatus || "known",
    };
  }
  if (amtMap.issued_principal && amtMap.issued_principal.length > 0) {
    const obs = amtMap.issued_principal[0];
    return {
      measure: "issued_principal",
      measureLabel: "Issued Principal",
      fullMeasureLabel: "Issued Principal",
      formattedValue: formatMeasureAmount(obs),
      rawValueM: typeof obs.value === "number" && Number.isFinite(obs.value) ? obs.value : null,
      observedOn: obs.observedOn || null,
      amountStatus: obs.amountStatus || "known",
    };
  }
  const firstKey = Object.keys(amtMap)[0];
  if (firstKey && amtMap[firstKey]?.length) {
    const obs = amtMap[firstKey][0];
    return {
      measure: firstKey,
      measureLabel: MEASURE_LABELS[firstKey] || firstKey,
      fullMeasureLabel: MEASURE_LABELS[firstKey] || firstKey,
      formattedValue: formatMeasureAmount(obs),
      rawValueM: typeof obs.value === "number" && Number.isFinite(obs.value) ? obs.value : null,
      observedOn: obs.observedOn || null,
      amountStatus: obs.amountStatus || "known",
    };
  }
  return {
    measure: null,
    measureLabel: "Amount",
    fullMeasureLabel: "Amount",
    formattedValue: "Undisclosed",
    rawValueM: null,
    observedOn: null,
    amountStatus: "undisclosed",
  };
}

function findLinkedDealForInstrument(model, instrumentId) {
  if (!model.datasetHealth.creditDeals.available) return null;
  const env = model.instrumentEnvelopes.get(instrumentId);
  const dealIds = new Set(env?.records?.instrument?.dealIds || []);
  for (const entry of model.credit.directBorrowerDeals || []) {
    if (dealIds.has(entry.deal.id)) return entry.deal;
  }
  return null;
}

/**
 * Pure, testable derivation of the CoreWeave conceptual legal-structure diagram.
 * Every entity name, pledge role, commitment/principal figure, pricing, maturity,
 * recourse relationship status (`accepted` | `proposed` | `rejected` | `absent` | `unavailable`),
 * and tenant strip is derived strictly from authoritative records.
 */
export function deriveStructureDiagramModel(model) {
  const snap = model.snapshot;
  const creditAvail = model.datasetHealth.creditDeals.available;

  const parentEnt = model.entityEnvelopes.get("ent-coreweave-inc")?.records?.entity || null;
  const vvHoldcoEnt = model.entityEnvelopes.get("ent-crwv-ddtl-vv-holdco-llc")?.records?.entity || null;
  const ivvHoldcoEnt = model.entityEnvelopes.get("ent-crwv-ddtl-ivv-holdco-llc")?.records?.entity || null;

  const ddtl55Env = model.instrumentEnvelopes.get("ins-crwv-ddtl-55") || null;
  const ddtl45Env = model.instrumentEnvelopes.get("ins-crwv-ddtl-45") || null;
  const convEnv = model.instrumentEnvelopes.get("ins-crwv-converts-2033") || null;

  const ddtl55Deal = findLinkedDealForInstrument(model, "ins-crwv-ddtl-55");
  const ddtl45Deal = findLinkedDealForInstrument(model, "ins-crwv-ddtl-45");
  const convDeal = findLinkedDealForInstrument(model, "ins-crwv-converts-2033");

  const ddtl55Amt = summarizeInstrumentMeasure(ddtl55Env);
  const ddtl45Amt = summarizeInstrumentMeasure(ddtl45Env);
  const convAmt = summarizeInstrumentMeasure(convEnv);

  const ddtl55Borrower = inspectAssertionState(snap, ddtl55Env, { predicates: ["borrower_under"] });
  const ddtl45Borrower = inspectAssertionState(snap, ddtl45Env, { predicates: ["borrower_under"] });
  const ddtl55Pledge = inspectAssertionState(snap, ddtl55Env, {
    entityId: "ent-crwv-ddtl-vv-holdco-llc",
    predicates: ["pledges_collateral_for"],
  });
  const ddtl45Pledge = inspectAssertionState(snap, ddtl45Env, {
    entityId: "ent-crwv-ddtl-ivv-holdco-llc",
    predicates: ["pledges_collateral_for"],
  });

  // Parent recourse / issuance relationships (5-state: accepted, proposed, rejected, absent, unavailable)
  const ddtl55Recourse = inspectAssertionState(snap, ddtl55Env, {
    entityId: "ent-coreweave-inc",
    predicates: ["guarantees", "provides_conditional_support_for"],
  });
  const ddtl45Recourse = inspectAssertionState(snap, ddtl45Env, {
    entityId: "ent-coreweave-inc",
    predicates: ["provides_conditional_support_for", "guarantees"],
  });
  const convDirect = inspectAssertionState(snap, convEnv, {
    entityId: "ent-coreweave-inc",
    predicates: ["issuer_under"],
  });

  const formatEdgeDescriptor = (rel, kind) => {
    const isUnconditional = rel.assertion?.predicate === "guarantees";
    const isConditional = rel.assertion?.predicate === "provides_conditional_support_for";
    const isIssuer = rel.assertion?.predicate === "issuer_under";

    if (rel.status === "unavailable") {
      return {
        status: "unavailable",
        showAffirmativeEdge: false,
        tone: "muted",
        edgeLabel: "Relationship status unavailable",
        boxMeta: "Relationship unavailable",
      };
    }
    if (rel.status === "rejected") {
      return {
        status: "rejected",
        showAffirmativeEdge: false,
        tone: "muted",
        edgeLabel:
          kind === "converts"
            ? "Direct issuance assertion rejected"
            : "Parent support assertion rejected (withheld)",
        boxMeta: kind === "converts" ? "Issuance assertion rejected" : "Parent support rejected",
      };
    }
    if (rel.status === "absent") {
      return {
        status: "absent",
        showAffirmativeEdge: false,
        tone: "muted",
        edgeLabel:
          kind === "converts"
            ? "No direct parent issuance assertion"
            : "No parent guarantee in current snapshot",
        boxMeta: kind === "converts" ? "No parent issuer assertion" : "No parent guarantee in scope",
      };
    }

    const suffix = rel.status === "proposed" ? " (Pending review)" : "";
    if (isUnconditional) {
      return {
        status: rel.status,
        showAffirmativeEdge: true,
        tone: "amber",
        edgeLabel: `Unconditional Parent Guarantee${suffix}`,
        boxMeta: rel.status === "accepted" ? "Parent guarantee (confirmed)" : "Parent guarantee (pending)",
      };
    }
    if (isConditional) {
      return {
        status: rel.status,
        showAffirmativeEdge: true,
        tone: "conditional",
        edgeLabel: `Limited 'Bad Acts' Support Only${suffix}`,
        boxMeta: rel.status === "accepted" ? "Limited 'bad acts' support" : "Limited 'bad acts' (pending)",
      };
    }
    if (isIssuer) {
      return {
        status: rel.status,
        showAffirmativeEdge: true,
        tone: "accent",
        edgeLabel: `Direct Unsecured Parent Issuer${suffix}`,
        boxMeta: rel.status === "accepted" ? "Direct parent notes" : "Parent notes (pending)",
      };
    }
    return {
      status: rel.status,
      showAffirmativeEdge: false,
      tone: "muted",
      edgeLabel: "No documented parent support",
      boxMeta: "No parent support",
    };
  };

  const ddtl55Edge = formatEdgeDescriptor(ddtl55Recourse, "ddtl55");
  const ddtl45Edge = formatEdgeDescriptor(ddtl45Recourse, "ddtl45");
  const convEdge = formatEdgeDescriptor(convDirect, "converts");

  const compactSpread = (deal) => {
    if (!creditAvail) return "Pricing unavailable";
    if (!deal) return "Pricing undisclosed";
    if (deal.spread_bps_initial != null) return `SOFR + ${deal.spread_bps_initial} bps`;
    if (deal.coupon_rate_pct != null) return `${deal.coupon_rate_pct}% Fixed`;
    return deal.couponOrSpread || "Pricing undisclosed";
  };

  const compactMaturity = (deal) => {
    if (!creditAvail) return "Maturity unavailable";
    if (!deal || !deal.maturityDate) return "Maturity undisclosed";
    return `Due ${deal.maturityDate}`;
  };

  const pledgeSub = (pledgeRel) => {
    if (pledgeRel.status === "accepted") return "Equity Pledgor (100% SPV equity)";
    if (pledgeRel.status === "proposed") return "Equity Pledgor (pending review)";
    if (pledgeRel.status === "rejected") return "Pledge assertion rejected";
    if (pledgeRel.status === "unavailable") return "Pledge status unavailable";
    return "SPV Holdco (no pledge assertion in scope)";
  };

  const parentAnyBorrower = [ddtl55Env, ddtl45Env].some((env) => {
    const all = [
      ...(env?.records?.partiesByRole?.borrower_under || []),
      ...(env?.pendingReview || []).filter((r) => r.predicate === "borrower_under"),
    ];
    return all.some((r) => r.entityId === "ent-coreweave-inc");
  });

  const ddtl55ShortBorrower = ddtl55Borrower.assertion?.legalName
    ? ddtl55Borrower.assertion.legalName.replace(/^CoreWeave Financing\s+/i, "")
    : "SPV Borrower";
  const ddtl45ShortBorrower = ddtl45Borrower.assertion?.legalName
    ? ddtl45Borrower.assertion.legalName.replace(/^CoreWeave Financing\s+/i, "")
    : "SPV Borrower";

  const convertsBandHeading =
    convEdge.status === "accepted"
      ? "DIRECT PARENT DEBT"
      : convEdge.status === "proposed"
        ? "DIRECT PARENT DEBT (PENDING REVIEW)"
        : convEdge.status === "rejected"
          ? "NOTES (ISSUER REJECTED)"
          : convEdge.status === "unavailable"
            ? "NOTES (ISSUER UNAVAILABLE)"
            : "NOTES (ISSUER NOT IN SCOPE)";

  return {
    bands: {
      convertsHeading: convertsBandHeading,
    },
    parent: {
      entityId: "ent-coreweave-inc",
      title: `${parentEnt?.legalName || "CoreWeave, Inc."}${model.display.primaryTicker ? ` (${model.display.primaryTicker})` : ""}`,
      sub1: `${parentEnt?.jurisdiction || "US-DE"} Parent Corporation · ${parentAnyBorrower ? "Check SPV borrower roles" : "Not an SPV borrower"}`,
    },
    holdcos: {
      ddtl55: {
        entityId: "ent-crwv-ddtl-vv-holdco-llc",
        title: vvHoldcoEnt?.legalName || "CW Financing DDTL V-V Holdco, LLC",
        sub1: pledgeSub(ddtl55Pledge),
        status: ddtl55Pledge.status,
      },
      ddtl45: {
        entityId: "ent-crwv-ddtl-ivv-holdco-llc",
        title: ivvHoldcoEnt?.legalName || "CW Financing DDTL IV-V Holdco, LLC",
        sub1: pledgeSub(ddtl45Pledge),
        status: ddtl45Pledge.status,
      },
    },
    instruments: {
      ddtl55: {
        instrumentId: "ins-crwv-ddtl-55",
        title: `DDTL 5.5 · ${ddtl55ShortBorrower}`,
        sub1: `${ddtl55Amt.formattedValue} ${ddtl55Amt.measureLabel} · ${compactSpread(ddtl55Deal)}`,
        sub2: `${compactMaturity(ddtl55Deal)} · ${ddtl55Edge.boxMeta}`,
        amount: ddtl55Amt,
        edge: ddtl55Edge,
      },
      ddtl45: {
        instrumentId: "ins-crwv-ddtl-45",
        title: `DDTL 4.5 · ${ddtl45ShortBorrower}`,
        sub1: `${ddtl45Amt.formattedValue} ${ddtl45Amt.measureLabel} · ${compactSpread(ddtl45Deal)}`,
        sub2: `${compactMaturity(ddtl45Deal)} · ${ddtl45Edge.boxMeta}`,
        amount: ddtl45Amt,
        edge: ddtl45Edge,
      },
      converts: {
        instrumentId: "ins-crwv-converts-2033",
        title: convDeal?.coupon_rate_pct != null && convDeal?.maturityDate
          ? `${convDeal.coupon_rate_pct}% Converts due ${convDeal.maturityDate.slice(0, 4)}`
          : (convEnv?.records?.instrument?.label || "Convertible Senior Notes").replace(/^CoreWeave, Inc\.\s+/i, "").replace(/\s*\([^)]*\)$/, ""),
        sub1: `${convAmt.formattedValue} ${convAmt.measureLabel} · ${compactSpread(convDeal)}`,
        sub2: `${compactMaturity(convDeal)} · ${convEdge.boxMeta}`,
        amount: convAmt,
        edge: convEdge,
      },
    },
    tenantSection: {
      available: creditAvail,
      error: model.datasetHealth.creditDeals.error,
      deals: (model.credit.tenantRelatedDeals || []).map(({ deal }) => {
        const ls = extractExplicitLegalStructure(deal);
        return {
          id: deal.id,
          amountFormatted: deal.amountUsdM != null ? fmtUsdM(deal.amountUsdM) : "Undisclosed",
          pricing: formatDealPricing(deal),
          maturityDate: deal.maturityDate || "—",
          gridRegion: deal.grid_region || null,
          legalStructure: ls,
          fallbackSummaryName: ls.noteIssuer || deal.issuer,
          href: `#exposure?mode=credit&deal=${encodeURIComponent(deal.id)}`,
        };
      }),
    },
  };
}

/**
 * Pure, DOM-free dossier view-model builder.
 * Exercises the exact Phase 3.0 selectors (`groupContext`, `entityRoles`,
 * `instrumentContext`, `positionResolution`, `explain`) and joins live Phase 2.5
 * datasets with strict scope isolation, dataset health tracking, and zero
 * consolidated debt figures.
 */
export function buildIssuerDossierModel(groupId, data = {}, opts = {}) {
  const cleanId = String(groupId || "").trim().toLowerCase();
  const display = getIssuerDisplayConfig(cleanId);
  const datasetHealth = buildDatasetHealth(data, opts);
  const snapshot = datasetHealth.entityRelationships.available ? data.entityRelationships : null;

  if (!snapshot) {
    return {
      status: "unavailable",
      groupId: cleanId,
      display,
      datasetHealth,
      error: {
        code: "snapshot_unavailable",
        message: datasetHealth.entityRelationships.error || "Legal relationship snapshot is not loaded.",
      },
    };
  }

  const selectorOpts = {};
  if (opts.asOf !== undefined) selectorOpts.asOf = opts.asOf;
  if (opts.knownBy !== undefined) selectorOpts.knownBy = opts.knownBy;

  const grpEnv = groupContext(snapshot, cleanId, selectorOpts);
  if (grpEnv.status === "error") {
    return {
      status: "error",
      groupId: cleanId,
      display,
      datasetHealth,
      error: grpEnv.error,
      envelope: grpEnv,
    };
  }

  const memberEntities = grpEnv.records?.memberEntities || [];
  const primaryInstruments = grpEnv.records?.instruments || [];

  const entityEnvelopes = new Map();
  for (const ent of memberEntities) {
    entityEnvelopes.set(ent.entityId, entityRoles(snapshot, ent.entityId, selectorOpts));
  }

  const instrumentEnvelopes = new Map();
  const instruments = [];
  const seenInsIds = new Set();
  for (const ins of primaryInstruments) {
    const env = instrumentContext(snapshot, ins.instrumentId, selectorOpts);
    instrumentEnvelopes.set(ins.instrumentId, env);
    if (!seenInsIds.has(ins.instrumentId)) {
      seenInsIds.add(ins.instrumentId);
      instruments.push(ins);
    }
    for (const child of env.records?.childInstruments || []) {
      if (!child || !child.instrumentId || seenInsIds.has(child.instrumentId)) continue;
      seenInsIds.add(child.instrumentId);
      const childEnv = instrumentContext(snapshot, child.instrumentId, selectorOpts);
      instrumentEnvelopes.set(child.instrumentId, childEnv);
      instruments.push({
        instrumentId: child.instrumentId,
        kind: child.kind,
        label: child.label,
        parentInstrumentId: child.parentInstrumentId || ins.instrumentId,
        dealIds: child.dealIds || [],
        modelProfileIds: child.modelProfileIds || [],
        matchedVia: [],
        hasPendingReviewAssertions: (childEnv.pendingReview || []).length > 0,
      });
    }
  }

  // Human-readable name registries (derived live so changed amounts never leave stale titles)
  const instrumentNames = new Map();
  for (const i of snapshot.instruments || []) {
    const env = instrumentEnvelopes.get(i.instrumentId) || null;
    instrumentNames.set(i.instrumentId, env ? deriveInstrumentDisplayTitle(i, env) : i.label);
  }
  const names = {
    entities: new Map((snapshot.entities || []).map((e) => [e.entityId, e.legalName])),
    instruments: instrumentNames,
    obligations: new Map((snapshot.obligations || []).map((o) => [o.obligationId, o.label])),
    sources: new Map((snapshot.sources || []).map((s) => [s.sourceId, formatSourceLabel(s)])),
  };

  // Group-level review & confirmation summary
  const seenAcceptedAsr = new Set();
  const seenPendingAsr = new Set();
  for (const env of instrumentEnvelopes.values()) {
    const pbr = env.records?.partiesByRole || {};
    for (const list of Object.values(pbr)) {
      for (const item of list || []) {
        if (item.assertionId) seenAcceptedAsr.add(item.assertionId);
      }
    }
    for (const item of env.pendingReview || []) {
      if (item.assertionId) seenPendingAsr.add(item.assertionId);
    }
  }
  const acceptedLegalRoleCount = seenAcceptedAsr.size;
  const pendingLegalRoleCount = seenPendingAsr.size;
  const pendingEntityRoleCount = (grpEnv.pendingReview || []).length;
  const pendingThirdPartyRoleCount = Math.max(0, pendingLegalRoleCount - pendingEntityRoleCount);

  // BDC attribution ledger from Phase 3.0 mappings + Phase 2.5 live BDC dataset
  const allGroupMappings = [
    ...(grpEnv.records?.resolvedMappings || []),
    ...(grpEnv.unresolved || []),
  ].filter((m) => m.dataset === "bdc_private_credit");

  const bdcAvailable = datasetHealth.bdcPrivateCredit.available;
  const bdcRawPositions = bdcAvailable ? data.bdcPrivateCredit.positions : [];
  const bdcById = new Map(bdcRawPositions.map((p) => [p.id, p]));

  const positionResolutions = [];
  const scopedBdcSourceIds = new Set();
  let confirmedBdcCount = 0;
  let pendingBdcCandidateCount = 0;
  let unresolvedBdcCount = 0;
  let conflictBdcCount = 0;

  for (const mp of allGroupMappings) {
    const pEnv = positionResolution(snapshot, mp.positionKey, selectorOpts);
    if (pEnv.status === "error" || !pEnv.records) continue;
    const rec = pEnv.records;
    const liveRow = bdcById.get(rec.sourcePositionId) || null;
    if (rec.sourcePositionId) scopedBdcSourceIds.add(rec.sourcePositionId);

    if (rec.resolution === "confirmed" && rec.reviewStatus === "accepted") confirmedBdcCount += 1;
    else if (rec.resolution === "candidate" && rec.reviewStatus === "proposed") pendingBdcCandidateCount += 1;
    else if (rec.resolution === "conflict") conflictBdcCount += 1;
    else unresolvedBdcCount += 1;

    positionResolutions.push({
      envelope: pEnv,
      record: rec,
      liveRow,
      inPilot: true,
    });
  }

  positionResolutions.sort((a, b) => {
    const cCmp = String(a.record.cohort || "").localeCompare(String(b.record.cohort || ""));
    if (cCmp !== 0) return cCmp;
    return (
      String(a.record.holderFund || "").localeCompare(String(b.record.holderFund || "")) ||
      String(a.record.sourcePositionId || "").localeCompare(String(b.record.sourcePositionId || ""))
    );
  });

  const searchQuery = display.displayName || cleanId;
  const parsedIssuer = parseSearchQuery(searchQuery);
  const outOfPilotBdcPositions = bdcAvailable
    ? bdcRawPositions
        .filter((p) => {
          if (scopedBdcSourceIds.has(p.id)) return false;
          return matchesSearch([p.borrower, p.tranche, p.spv], parsedIssuer);
        })
        .sort(
          (a, b) =>
            String(a.tranche || "").localeCompare(String(b.tranche || "")) ||
            String(a.fund || "").localeCompare(String(b.fund || ""))
        )
    : [];

  // Analytical cohort summaries from Phase 2.5 Stress Radar + BDC trancheSummary
  const stressAvailable = datasetHealth.stressRadar.available;
  const stressMethodology =
    stressAvailable && Array.isArray(data.stressRadar.methodologyResults)
      ? data.stressRadar.methodologyResults
      : [];
  const publishedBdcCohorts = stressMethodology.filter(
    (m) =>
      m &&
      m.ruleId === "bdc_population_v1" &&
      matchesSearch([m.borrower, m.tranche, m.trancheLabel], parsedIssuer)
  );
  const bdcTrancheSummaries =
    bdcAvailable && Array.isArray(data.bdcPrivateCredit.trancheSummary)
      ? data.bdcPrivateCredit.trancheSummary.filter((t) =>
          matchesSearch([t.borrower, t.tranche, t.trancheLabel], parsedIssuer)
        )
      : [];

  // Financing Deals (Credit Tape) — strictly separated into Direct Borrower/Issuer vs. Tenant/Related
  const creditAvailable = datasetHealth.creditDeals.available;
  const creditDeals = creditAvailable ? data.creditDeals.deals : [];
  const directBorrowerDeals = [];
  const tenantRelatedDeals = [];
  const seenDealIds = new Set();
  for (const d of creditDeals) {
    if (!d || (d.id && seenDealIds.has(d.id))) continue;
    const match = classifyCreditDealMatch(d, parsedIssuer);
    if (!match) continue;
    if (d.id) seenDealIds.add(d.id);
    if (match.role === "borrower") {
      directBorrowerDeals.push({ deal: d, match });
    } else if (match.role === "tenant" || match.role === "backstop") {
      tenantRelatedDeals.push({ deal: d, match });
    }
  }
  directBorrowerDeals.sort((a, b) => String(b.deal.date || "").localeCompare(String(a.deal.date || "")));
  tenantRelatedDeals.sort((a, b) => String(b.deal.date || "").localeCompare(String(a.deal.date || "")));

  // Stress Radar signals — separated into Direct, Related Transactions, and Broader Market Context
  const allSignals = stressAvailable ? data.stressRadar.signals : [];
  const stressSignals = dedupeRecordsById(
    allSignals.filter((s) =>
      matchesSearch(
        [s.id, s.issuer, s.ticker, s.headline, s.detail, s.targetRef?.tranche, s.targetRef?.borrower],
        parsedIssuer
      )
    )
  ).sort((a, b) => (a.severity === "elevated" ? 0 : 1) - (b.severity === "elevated" ? 0 : 1));

  const stressSignalTiers = {
    direct: [],
    related: [],
    marketContext: [],
  };
  for (const sig of stressSignals) {
    const tier = classifyStressSignalTier(sig, cleanId, display);
    stressSignalTiers[tier].push(sig);
  }

  // Insurer Schedule D (NAIC statutory scope)
  const insAvailable = datasetHealth.insurerScheduleD.available;
  const insPositions = insAvailable
    ? data.insurerScheduleD.positions.filter((p) =>
        matchesSearch([p.description, p.insurer, p.bucketLabel, p.cusip], parsedIssuer)
      )
    : [];
  const insMigrations =
    insAvailable && Array.isArray(data.insurerScheduleD.migrationWatch)
      ? data.insurerScheduleD.migrationWatch.filter((m) =>
          matchesSearch([m.issuer, m.insurer, m.deltaNote], parsedIssuer)
        )
      : [];

  // SEC Deadlines
  const dlAvailable = datasetHealth.deadlines.available;
  const deadlines = dlAvailable
    ? dedupeRecordsById(
        data.deadlines.filter((dl) => matchesSearch([dl.title, dl.notes, dl.agency, dl.docketId], parsedIssuer))
      ).sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")))
    : [];

  // Research reports, memos & briefs (using canonical reportPath & briefPath conventions)
  const researchAvailable = datasetHealth.research.available;
  const researchItems = researchAvailable
    ? [
        ...getPublicResearchReports(data.research).map((r) => ({
          ...r,
          kind: /^Research Note/i.test(String(r.number || "")) ? "Research Note" : "Report",
          href:
            typeof r.reportPath === "string" && !r.reportPath.includes("://")
              ? r.reportPath
              : `#research?q=${encodeURIComponent(r.title || "")}&region=all`,
        })),
        ...getPublicResearchMemos(data.research).map((m) => ({
          ...m,
          kind: "Scenario Memo",
          href: `#research?q=${encodeURIComponent(m.title || "")}&region=all`,
        })),
      ].filter((r) => matchesSearch([r.title, r.subtitle, r.summary, r.category, r.number], parsedIssuer))
    : [];

  const briefsAvailable = datasetHealth.briefs.available;
  const briefs = briefsAvailable
    ? data.briefs.briefs
        .filter((b) =>
          matchesSearch(
            [
              b.title,
              b.subtitle,
              b.leadSummary,
              b.summary,
              ...(b.highlights || []),
              ...(b.keyMetrics || []).map((m) =>
                typeof m === "string" ? m : [m?.label, m?.value, m?.note, m?.detail].filter(Boolean).join(" ")
              ),
            ],
            parsedIssuer
          )
        )
        .map((b) => ({
          ...b,
          href:
            typeof b.briefPath === "string" && !b.briefPath.includes("://")
              ? b.briefPath
              : "#research?sub=briefs",
        }))
    : [];

  // Navigation-only GPU SPV model crosswalk links
  const modelLinks = (snapshot.modelProfileCrosswalk || []).filter((mp) =>
    instrumentEnvelopes.has(mp.instrumentId)
  );

  const unavailableDatasets = Object.values(datasetHealth)
    .filter((d) => !d.available)
    .map((d) => d.label);

  const model = {
    status: grpEnv.status,
    groupId: cleanId,
    display,
    asOf: grpEnv.asOf,
    knownBy: grpEnv.knownBy,
    versions: grpEnv.versions,
    datasetHealth,
    unavailableDatasets,
    names,
    groupEnvelope: grpEnv,
    memberEntities,
    instruments,
    entityEnvelopes,
    instrumentEnvelopes,
    reviewSummary: {
      acceptedLegalRoles: acceptedLegalRoleCount,
      pendingLegalRoles: pendingLegalRoleCount,
      pendingEntityRoles: pendingEntityRoleCount,
      pendingThirdPartyRoles: pendingThirdPartyRoleCount,
      confirmedBdcLinks: confirmedBdcCount,
      pendingBdcCandidates: pendingBdcCandidateCount,
      unresolvedBdcRows: unresolvedBdcCount,
      conflictBdcRows: conflictBdcCount,
      outOfPilotBdcRows: bdcAvailable ? outOfPilotBdcPositions.length : null,
    },
    credit: {
      available: creditAvailable,
      directBorrowerDeals,
      tenantRelatedDeals,
    },
    bdc: {
      available: bdcAvailable,
      stressCohortsAvailable: stressAvailable,
      asOf: bdcAvailable ? data.bdcPrivateCredit.asOf || "2026-09-30" : "2026-09-30",
      scopedPositions: positionResolutions,
      outOfPilotPositions: outOfPilotBdcPositions,
      publishedCohorts: publishedBdcCohorts,
      trancheSummaries: bdcTrancheSummaries,
    },
    stressSignals,
    stressSignalTiers,
    insurers: {
      available: insAvailable,
      asOfDate: insAvailable ? data.insurerScheduleD.asOfDate || null : null,
      q3UpdateDate: insAvailable ? data.insurerScheduleD.q3UpdateDate || null : null,
      positions: insPositions,
      migrations: insMigrations,
    },
    deadlines,
    research: {
      available: researchAvailable,
      briefsAvailable,
      items: researchItems,
      briefs,
    },
    modelLinks,
    limitations: grpEnv.limitations || [],
    issues: grpEnv.issues || [],
    held: grpEnv.held || [],
    snapshot,
  };

  if (cleanId === "coreweave") {
    model.structureDiagram = deriveStructureDiagramModel(model);
  }
  return model;
}

function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

function renderUnavailableNotice(title, message, onRetry) {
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
 * Fully data-driven CoreWeave Conceptual Legal-Structure Diagram.
 * Preserves the 3-band layout while deriving every box, amount, pricing, maturity,
 * and parent recourse relationship strictly from authoritative records, with an
 * unclipped responsive Separate Tenant callout directly below the SVG.
 */
function buildCoreWeaveStructureSvg(model, activeSelection, onSelect) {
  const wrap = el("div", "issuer-svg-wrap");
  wrap.id = "issuer-diagram-card";
  wrap.tabIndex = -1;

  const diag = model.structureDiagram || deriveStructureDiagramModel(model);
  const { parent, holdcos, instruments, tenantSection } = diag;

  const svg = svgEl("svg", {
    viewBox: "0 0 920 326",
    class: "issuer-structure-svg",
    role: "img",
    "aria-label":
      "Conceptual CoreWeave legal entity and financing structure derived from primary filings, separating parent corporation, ring-fenced SPVs, and direct parent notes",
  });

  const defs = svgEl("defs");
  const addMarker = (id, cls) => {
    const m = svgEl("marker", {
      id,
      viewBox: "0 0 10 10",
      refX: "8",
      refY: "5",
      markerWidth: "6",
      markerHeight: "6",
      orient: "auto-start-reverse",
    });
    m.appendChild(svgEl("path", { d: "M 0 1 L 10 5 L 0 9 z", class: cls }));
    defs.appendChild(m);
  };
  addMarker("cw-arrow-accent", "issuer-svg-arrow-accent");
  addMarker("cw-arrow-muted", "issuer-svg-arrow-muted");
  addMarker("cw-arrow-amber", "issuer-svg-arrow-amber");
  svg.appendChild(defs);

  // Tier background bands with dedicated connector channel (y=94..136)
  svg.appendChild(
    svgEl("rect", { x: 14, y: 12, width: 892, height: 80, rx: 10, class: "issuer-svg-band issuer-svg-band-parent" })
  );
  svg.appendChild(svgEl("text", { x: 28, y: 30, class: "issuer-svg-band-label" }, "PARENT CORPORATION (HOLDCO)"));

  svg.appendChild(
    svgEl("rect", { x: 14, y: 138, width: 620, height: 176, rx: 10, class: "issuer-svg-band issuer-svg-band-spv" })
  );
  svg.appendChild(
    svgEl("text", { x: 28, y: 157, class: "issuer-svg-band-label" }, "RING-FENCED BORROWER SPV VEHICLES (NON-PARENT OBLIGORS)")
  );

  svg.appendChild(
    svgEl("rect", { x: 648, y: 138, width: 258, height: 176, rx: 10, class: "issuer-svg-band issuer-svg-band-direct" })
  );
  svg.appendChild(
    svgEl(
      "text",
      { x: 662, y: 157, class: "issuer-svg-band-label", "data-band-label": "converts" },
      diag.bands?.convertsHeading || "NOTES (ISSUER NOT IN SCOPE)"
    )
  );

  // Helper to style edge pills & arrows purely from derived status
  const pillStyle = (edge) => {
    if (edge.tone === "amber" && edge.showAffirmativeEdge) {
      return {
        pillCls: "issuer-svg-edge-pill issuer-svg-pill-amber",
        textCls: "issuer-svg-edge-text-amber",
        edgeCls: edge.status === "proposed" ? "issuer-svg-edge issuer-svg-edge-guar-pending" : "issuer-svg-edge issuer-svg-edge-guar",
        marker: "url(#cw-arrow-amber)",
      };
    }
    if (edge.tone === "accent" && edge.showAffirmativeEdge) {
      return {
        pillCls: "issuer-svg-edge-pill issuer-svg-pill-accent",
        textCls: "issuer-svg-edge-text-accent",
        edgeCls: edge.status === "proposed" ? "issuer-svg-edge issuer-svg-edge-direct-pending" : "issuer-svg-edge issuer-svg-edge-direct",
        marker: "url(#cw-arrow-accent)",
      };
    }
    if (edge.tone === "conditional" && edge.showAffirmativeEdge) {
      return {
        pillCls: "issuer-svg-edge-pill",
        textCls: "issuer-svg-edge-text-muted",
        edgeCls: "issuer-svg-edge issuer-svg-edge-badacts",
        marker: "url(#cw-arrow-muted)",
      };
    }
    return {
      pillCls: "issuer-svg-edge-pill issuer-svg-pill-absent",
      textCls: "issuer-svg-edge-text-muted",
      edgeCls: null,
      marker: null,
    };
  };

  // 1) Parent -> DDTL 5.5 relationship (only draws affirmative guarantee arrow if accepted or proposed!)
  const e55 = pillStyle(instruments.ddtl55.edge);
  if (instruments.ddtl55.edge.showAffirmativeEdge && e55.edgeCls) {
    svg.appendChild(svgEl("path", { d: "M 320 60 C 163 60, 163 78, 163 103", class: e55.edgeCls }));
    svg.appendChild(
      svgEl("path", {
        d: "M 30 115 L 22 115 L 22 266 L 30 266",
        class: e55.edgeCls,
        "marker-end": e55.marker,
        "data-edge-id": "edge-ddtl55-parent-support",
      })
    );
  }
  svg.appendChild(
    svgEl("rect", {
      x: 30,
      y: 103,
      width: 266,
      height: 24,
      rx: 5,
      class: e55.pillCls,
      "data-edge-status": instruments.ddtl55.edge.status,
    })
  );
  svg.appendChild(
    svgEl(
      "text",
      { x: 163, y: 119, "text-anchor": "middle", class: e55.textCls, "data-edge-label": "ddtl55" },
      instruments.ddtl55.edge.edgeLabel
    )
  );

  // 2) Parent -> DDTL 4.5 relationship
  const e45 = pillStyle(instruments.ddtl45.edge);
  if (instruments.ddtl45.edge.showAffirmativeEdge && e45.edgeCls) {
    svg.appendChild(svgEl("path", { d: "M 460 84 L 460 103", class: e45.edgeCls }));
    svg.appendChild(
      svgEl("path", {
        d: "M 614 115 L 622 115 L 622 266 L 606 266",
        class: e45.edgeCls,
        "marker-end": e45.marker,
        "data-edge-id": "edge-ddtl45-parent-support",
      })
    );
  }
  svg.appendChild(
    svgEl("rect", {
      x: 332,
      y: 103,
      width: 282,
      height: 24,
      rx: 5,
      class: e45.pillCls,
      "data-edge-status": instruments.ddtl45.edge.status,
    })
  );
  svg.appendChild(
    svgEl(
      "text",
      { x: 473, y: 119, "text-anchor": "middle", class: e45.textCls, "data-edge-label": "ddtl45" },
      instruments.ddtl45.edge.edgeLabel
    )
  );

  // 3) Parent -> 2.875% Converts relationship
  const eConv = pillStyle(instruments.converts.edge);
  if (instruments.converts.edge.showAffirmativeEdge && eConv.edgeCls) {
    svg.appendChild(svgEl("path", { d: "M 600 60 C 777 60, 777 78, 777 103", class: eConv.edgeCls }));
    svg.appendChild(
      svgEl("path", {
        d: "M 836 127 L 836 208",
        class: eConv.edgeCls,
        "marker-end": eConv.marker,
        "data-edge-id": "edge-converts-parent-issuer",
      })
    );
  }
  svg.appendChild(
    svgEl("rect", {
      x: 650,
      y: 103,
      width: 254,
      height: 24,
      rx: 5,
      class: eConv.pillCls,
      "data-edge-status": instruments.converts.edge.status,
    })
  );
  svg.appendChild(
    svgEl(
      "text",
      { x: 777, y: 119, "text-anchor": "middle", class: eConv.textCls, "data-edge-label": "converts" },
      instruments.converts.edge.edgeLabel
    )
  );

  // Holdco -> SPV short vertical connectors (only drawn when pledge/holdco link exists)
  if (holdcos.ddtl55.status === "accepted" || holdcos.ddtl55.status === "proposed") {
    svg.appendChild(
      svgEl("line", {
        x1: 165,
        y1: 212,
        x2: 165,
        y2: 232,
        class: "issuer-svg-edge issuer-svg-edge-muted",
        "marker-end": "url(#cw-arrow-muted)",
      })
    );
  }
  if (holdcos.ddtl45.status === "accepted" || holdcos.ddtl45.status === "proposed") {
    svg.appendChild(
      svgEl("line", {
        x1: 466,
        y1: 212,
        x2: 466,
        y2: 232,
        class: "issuer-svg-edge issuer-svg-edge-muted",
        "marker-end": "url(#cw-arrow-muted)",
      })
    );
  }

  const addInteractiveBox = ({ x, y, w, h, title, sub1, sub2, kind, id, accentClass = "" }) => {
    const isSel = activeSelection.kind === kind && activeSelection.id === id;
    const g = svgEl("g", {
      class: `issuer-svg-node${isSel ? " is-selected" : ""}${accentClass ? ` ${accentClass}` : ""}`,
      tabindex: "0",
      role: "button",
      "aria-pressed": isSel ? "true" : "false",
      "aria-label": `${title}${sub1 ? ` — ${sub1}` : ""}`,
      "data-node-kind": kind,
      "data-node-id": id,
    });
    g.appendChild(svgEl("rect", { x, y, width: w, height: h, rx: 8, class: "issuer-svg-node-box" }));
    g.appendChild(svgEl("text", { x: x + 12, y: y + 20, class: "issuer-svg-node-title" }, title));
    if (sub1) {
      g.appendChild(svgEl("text", { x: x + 12, y: y + 36, class: "issuer-svg-node-sub" }, sub1));
    }
    if (sub2) {
      g.appendChild(svgEl("text", { x: x + 12, y: y + 52, class: "issuer-svg-node-meta" }, sub2));
    }
    const trigger = () => onSelect(kind, id);
    g.addEventListener("click", trigger);
    g.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        trigger();
      }
    });
    svg.appendChild(g);
  };

  addInteractiveBox({
    x: 320,
    y: 36,
    w: 280,
    h: 48,
    title: parent.title,
    sub1: parent.sub1,
    kind: "entity",
    id: parent.entityId,
    accentClass: "is-parent-node",
  });

  addInteractiveBox({
    x: 28,
    y: 168,
    w: 280,
    h: 44,
    title: holdcos.ddtl55.title,
    sub1: holdcos.ddtl55.sub1,
    kind: "entity",
    id: holdcos.ddtl55.entityId,
  });
  addInteractiveBox({
    x: 28,
    y: 232,
    w: 280,
    h: 70,
    title: instruments.ddtl55.title,
    sub1: instruments.ddtl55.sub1,
    sub2: instruments.ddtl55.sub2,
    kind: "instrument",
    id: instruments.ddtl55.instrumentId,
    accentClass: instruments.ddtl55.edge.tone === "amber" && instruments.ddtl55.edge.showAffirmativeEdge ? "is-amber-node" : "",
  });

  addInteractiveBox({
    x: 326,
    y: 168,
    w: 280,
    h: 44,
    title: holdcos.ddtl45.title,
    sub1: holdcos.ddtl45.sub1,
    kind: "entity",
    id: holdcos.ddtl45.entityId,
  });
  addInteractiveBox({
    x: 326,
    y: 232,
    w: 280,
    h: 70,
    title: instruments.ddtl45.title,
    sub1: instruments.ddtl45.sub1,
    sub2: instruments.ddtl45.sub2,
    kind: "instrument",
    id: instruments.ddtl45.instrumentId,
  });

  addInteractiveBox({
    x: 658,
    y: 208,
    w: 238,
    h: 74,
    title: instruments.converts.title,
    sub1: instruments.converts.sub1,
    sub2: instruments.converts.sub2,
    kind: "instrument",
    id: instruments.converts.instrumentId,
    accentClass: instruments.converts.edge.showAffirmativeEdge ? "is-accent-node" : "",
  });

  const scrollHint = el("div", "issuer-svg-scroll-hint", "Swipe diagram horizontally to view all entities ↔");
  scrollHint.setAttribute("aria-hidden", "true");
  wrap.appendChild(scrollHint);

  const svgScroll = el("div", "issuer-svg-scroll");
  svgScroll.appendChild(svg);
  wrap.appendChild(svgScroll);

  // Responsive, unclipped Separate Tenant callout directly below the SVG (explicit source-backed roles!)
  const tenantBox = el("div", "issuer-tenant-callout");
  tenantBox.id = "issuer-tenant-callout";
  if (!tenantSection.available) {
    tenantBox.appendChild(el("div", "issuer-tenant-callout-title", "SEPARATE TENANT RELATIONSHIPS (FINANCING TAPE UNAVAILABLE)"));
    tenantBox.appendChild(
      el(
        "p",
        "issuer-tenant-callout-body",
        tenantSection.error || "Financing Tape failed to load; tenant-role counterparty transactions cannot be displayed."
      )
    );
  } else if (tenantSection.deals.length > 0) {
    tenantBox.appendChild(
      el("div", "issuer-tenant-callout-title", "SEPARATE TENANT ROLE (NOT A COREWEAVE DEBT OBLIGATION)")
    );
    for (const td of tenantSection.deals) {
      const ls = td.legalStructure;
      const p = el("p", "issuer-tenant-callout-body");
      const regionPart = td.gridRegion ? `, ${td.gridRegion}` : "";
      if (ls.status === "accepted" || ls.status === "proposed") {
        const revLabel = ls.status === "accepted" ? "Confirmed" : "Pending editorial review";
        const parts = [];
        parts.push(
          ls.noteIssuer
            ? `${ls.noteIssuer} (Note Issuer; ${td.amountFormatted} · ${td.pricing}, due ${td.maturityDate}${regionPart}).`
            : `Counterparty note issuer not specified in record (${td.amountFormatted} · ${td.pricing}, due ${td.maturityDate}${regionPart}).`
        );
        parts.push(
          `Landlord & subsidiary note guarantor: ${ls.landlordAndSubsidiaryGuarantor || "Not specified in record"}.`
        );
        parts.push(`Issuer's direct parent: ${ls.directParent || "Not specified in record"}.`);
        parts.push(
          ls.completionGuarantor
            ? `Project completion guarantee: ${ls.completionGuarantor}${ls.completionGuaranteeScope ? ` (${ls.completionGuaranteeScope})` : ""}.`
            : "Project completion guarantee: Not specified in record."
        );
        parts.push(`Indirect corporate parent: ${ls.indirectCorporateParent || "Not specified in record"}.`);
        parts.push(
          ls.tenant
            ? `Tenant: ${ls.tenant} (tenant only — NOT note issuer or guarantor; role attribution: ${revLabel}).`
            : `Tenant: Not specified in record (role attribution: ${revLabel}).`
        );
        p.appendChild(document.createTextNode(`${parts.join(" ")} `));
      } else if (ls.status === "rejected") {
        p.appendChild(
          document.createTextNode(
            `Counterparty project financing (${td.amountFormatted} · ${td.pricing}, due ${td.maturityDate}${regionPart}) — legal entity structure record rejected (withheld). `
          )
        );
      } else {
        p.appendChild(
          document.createTextNode(
            `Counterparty project financing (${td.amountFormatted} · ${td.pricing}, due ${td.maturityDate}${regionPart}) — entity roles not disaggregated in filing summary; CoreWeave is named tenant only. `
          )
        );
      }
      p.appendChild(makeNavLink(td.href, "Inspect in Financing Tape →", "issuer-tenant-link"));
      tenantBox.appendChild(p);
      if (ls.sources && ls.sources.length > 0) {
        const srcRow = el("div", "issuer-inline-sources");
        srcRow.appendChild(el("span", "issuer-inline-sources-lbl", "Primary sources:"));
        for (const s of ls.sources) {
          srcRow.appendChild(makeExtLink(s.url, `${s.label} ↗`, "issuer-inline-source-chip"));
        }
        tenantBox.appendChild(srcRow);
      }
    }
  }
  if (!tenantSection.available || tenantSection.deals.length > 0) {
    wrap.appendChild(tenantBox);
  }

  wrap.appendChild(
    el(
      "p",
      "issuer-svg-caption",
      "Click any entity or instrument box above to inspect its documented legal assertions, primary SEC exhibit clauses, and balance observations below. Distinct obligors and mixed measures (commitments vs. issued principal) are never summed."
    )
  );
  return wrap;
}

/**
 * Inline Explain & Evidence Provenance Drawer (preserves full technical IDs inside expandable details).
 */
function renderExplainPanel(model, targetId, opts, onClose) {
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

  // Expandable technical identifier reference (keeps slugs out of main copy while preserving auditability)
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
 * Renders a list of role / assertion cards (reader-friendly labels on surface; technical IDs inside Explain drawer).
 */
function renderAssertionList(items, model, sourcesById, opts, { isPending, onExplainToggle, activeExplainId }) {
  const list = el("div", "issuer-assertion-list");
  for (const item of items) {
    const isMappingCand = item.itemType === "mapping_candidate";
    const card = el("article", `issuer-assertion-card${isPending ? " is-pending" : " is-accepted"}`);

    const top = el("div", "issuer-assertion-top");
    const left = el("div", "issuer-assertion-head-left");
    if (isMappingCand) {
      left.appendChild(el("span", "issuer-pill issuer-pill-pending", "Candidate BDC Link · Pending Review"));
      left.appendChild(
        el("strong", "issuer-assertion-title", `${item.holderFund || item.holderEntityId}: ${item.rawLabel || "Reported BDC holding"}`)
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
 * Renders Tab 1: Legal Structure & Entities (Data-driven SVG + Scope Switcher + Inspector).
 */
function renderStructureTab(model, uiState, onStateChange) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-structure";

  if (model.groupId === "coreweave") {
    sec.appendChild(
      buildCoreWeaveStructureSvg(
        model,
        { kind: uiState.scopeKind, id: uiState.scopeId },
        (kind, id) => {
          onStateChange({ scopeKind: kind, scopeId: id, explainId: null }, { scrollToInspector: true });
        }
      )
    );
  }

  // Scope Switcher Bar (Entities & Instruments)
  const switcherCard = el("section", "issuer-card issuer-switcher-card");
  if (model.groupId === "coreweave") {
    const scopeNote = el("div", "issuer-scope-note");
    scopeNote.appendChild(el("strong", "", "Pilot Coverage Scope: "));
    scopeNote.appendChild(
      document.createTextNode(
        "The legal-entity graph currently maps CoreWeave's mid/late-2026 SEC Form 8-K financings (DDTL 5.5, DDTL 4.5, and 2.875% Converts due 2033). Earlier pre-August 2026 facilities (including DDTL 1.0–3.0, the earlier DDTL V SOFR+450 tranche, and CCAC II / IV credit agreements) are not yet ingested into this legal graph — where reported by BDCs or insurers, they appear on the BDC Holdings and Stress, Insurers & Deadlines tabs."
      )
    );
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
    if (model.groupId !== "coreweave") return null;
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
    headLeft.appendChild(el("span", "issuer-kicker", `Legal Entity Scope · ${ENTITY_TYPE_LABELS[ent.entityType] || ent.entityType}`));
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
      pendSec.appendChild(el("h4", "issuer-sub-heading", `Pending Editorial Review (${env.pendingReview.length})`));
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
          el("span", "issuer-related-rel", RELATION_DISPLAY_LABELS[r.relation] || String(r.relation || "").replace(/_/g, " "))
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
      headRight.appendChild(makeNavLink(`#exposure?mode=credit&deal=${encodeURIComponent(did)}`, "View in Financing Tape →"));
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
      amtSec.appendChild(el("h4", "issuer-sub-heading", "Documented Amounts by Measure (Never Summed Across Instruments)"));
      const amtGrid = el("div", "issuer-amount-grid");
      for (const mk of measureKeys) {
        for (const obs of amtMap[mk]) {
          const box = el("div", "issuer-amount-box");
          box.appendChild(el("div", "issuer-amount-label", MEASURE_LABELS[mk] || mk));
          box.appendChild(el("div", "issuer-amount-val", formatMeasureAmount(obs)));
          const metaLine = [
            obs.observedOn ? `Observed ${obs.observedOn}` : null,
            obs.amountStatus ? AMOUNT_STATUS_LABELS[obs.amountStatus] || obs.amountStatus : null,
          ]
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
            ? "0 confirmed affirmative assertions in the current public snapshot. Proposed primary-sourced parties, guarantees, and candidate BDC links are listed under Pending Editorial Review below."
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
      pendSec.appendChild(el("h4", "issuer-sub-heading", `Pending Editorial Review (${env.pendingReview.length})`));
      pendSec.appendChild(
        el(
          "p",
          "issuer-pending-note",
          "Primary-sourced legal assertions and candidate BDC links awaiting editorial sign-off. Excluded from confirmed affirmative claims until accepted."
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
      unSec.appendChild(el("h4", "issuer-sub-heading", `Unresolved BDC Mapping Rows (${env.unresolved.length})`));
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
 * Resolve structured borrower/parent/guarantor/tenant, measure, and guarded prose
 * for a Financing Tape card — strictly consistent with Phase 3.0 assertion & observation states.
 * Never parses parentheticals from display strings, never overrides rejected/absent assertions,
 * and never emits stale commitment amounts or ghost guarantee descriptions.
 */
function buildFinancingCardMeta(deal, model, isTenantRole) {
  let linkedEnv = null;
  let linkedIns = null;
  for (const ins of model.instruments || []) {
    if (ins.parentInstrumentId) continue;
    if ((ins.dealIds || []).includes(deal.id)) {
      linkedIns = ins;
      linkedEnv = model.instrumentEnvelopes.get(ins.instrumentId) || null;
      break;
    }
  }

  const measureInfo = linkedEnv
    ? summarizeInstrumentMeasure(linkedEnv)
    : {
        measure: deal.instrument_type === "ddtl" || deal.instrument_type === "revolver" ? "commitment" : "issued_principal",
        fullMeasureLabel:
          deal.instrument_type === "ddtl" || deal.instrument_type === "revolver"
            ? "Facility Commitment"
            : "Issued Principal",
        formattedValue: deal.amountUsdM != null ? fmtUsdM(deal.amountUsdM) : "Undisclosed",
        rawValueM: typeof deal.amountUsdM === "number" && Number.isFinite(deal.amountUsdM) ? deal.amountUsdM : null,
        observedOn: deal.issue_date || deal.date || null,
        amountStatus: deal.amountUsdM != null ? "known" : "undisclosed",
      };

  const isCommitment = measureInfo.measure === "commitment";
  const hasKnownDrawn = Boolean(
    linkedEnv?.records?.amountsByMeasure?.funded_par?.some((o) => o.amountStatus === "known") ||
      linkedEnv?.records?.amountsByMeasure?.drawn_balance?.some((o) => o.amountStatus === "known")
  );
  const drawnBalanceLabel = isCommitment
    ? hasKnownDrawn
      ? "Documented drawn balance"
      : "Undisclosed in primary filing"
    : null;

  const formattedPricing = formatDealPricing(deal);

  // Tenant / related counterparty financing — strictly uses explicit source-backed legalStructure (zero parenthetical parsing!)
  if (isTenantRole) {
    const ls = extractExplicitLegalStructure(deal);
    if (ls.status === "accepted" || ls.status === "proposed") {
      const revLabel = formatReviewStatusLabel(ls.reviewStatus);
      return {
        isTenantRole: true,
        title: `${ls.noteIssuer || "Counterparty Note Issuer (Unspecified)"} — ${deal.instrumentType || "Senior Secured Notes"}`,
        measureLabel: measureInfo.fullMeasureLabel,
        amountFormatted: measureInfo.formattedValue,
        drawnBalanceLabel,
        formattedPricing,
        reviewStatusLabel: `Legal structure: ${revLabel}`,
        reviewStatusState: ls.status,
        structuredFacts: [
          ["Note Issuer", ls.noteIssuer ? `${ls.noteIssuer} (${revLabel})` : `Not specified in record (${revLabel})`],
          [
            "Landlord & Subsidiary Note Guarantor",
            ls.landlordAndSubsidiaryGuarantor
              ? `${ls.landlordAndSubsidiaryGuarantor} (Indenture §11.01)`
              : "Not specified in record",
          ],
          ["Issuer's Direct Parent", ls.directParent || "Not specified in record"],
          [
            "Project Completion Guarantee",
            ls.completionGuarantor
              ? `${ls.completionGuarantor}${ls.completionGuaranteeScope ? ` — ${ls.completionGuaranteeScope}` : ""}`
              : "Not specified in record",
          ],
          ["Indirect Corporate Parent", ls.indirectCorporateParent || "Not specified in record"],
          [
            "Tenant",
            ls.tenant ? `${ls.tenant} (Tenant only — NOT note issuer or guarantor)` : "Not specified in record",
          ],
          ["Pricing", formattedPricing],
          ["Maturity", deal.maturityDate],
          ["Collateral", deal.collateralType],
        ],
        summaryText: deal.collateralSummary || null,
        historicalAmountNote: null,
        contractTailText: null,
        extraSources: ls.sources || [],
      };
    }
    const unavailableReason =
      ls.status === "rejected"
        ? "Legal structure record rejected (withheld)"
        : "Entity roles not disaggregated in filing summary";
    return {
      isTenantRole: true,
      title: `Counterparty Project Financing (${deal.ticker || "Related"})`,
      measureLabel: measureInfo.fullMeasureLabel,
      amountFormatted: measureInfo.formattedValue,
      drawnBalanceLabel,
      formattedPricing,
      reviewStatusLabel: ls.status === "rejected" ? "Legal structure: Rejected (withheld)" : null,
      reviewStatusState: ls.status,
      structuredFacts: [
        ["Legal Entity Structure", unavailableReason],
        ["Tenant", deal.tenant_name ? `${deal.tenant_name} (Tenant only)` : "Not disclosed"],
        ["Pricing", formattedPricing],
        ["Maturity", deal.maturityDate],
        ["Collateral", deal.collateralType],
      ],
      summaryText:
        ls.status === "rejected"
          ? `${measureInfo.formattedValue} ${measureInfo.fullMeasureLabel} · ${formattedPricing} · Maturity ${deal.maturityDate || "—"}.`
          : deal.collateralSummary || null,
      historicalAmountNote: null,
      contractTailText: null,
      extraSources: ls.sources || [],
    };
  }

  // Direct CoreWeave borrower / issuer financing — strictly governed by Phase 3.0 assertion & observation states
  const borrowerRel = linkedEnv
    ? inspectAssertionState(model.snapshot, linkedEnv, { predicates: ["borrower_under", "issuer_under"] })
    : { status: model.snapshot ? "absent" : "unavailable", assertion: null };
  const supportRel = linkedEnv
    ? inspectAssertionState(model.snapshot, linkedEnv, {
        entityId: "ent-coreweave-inc",
        predicates: ["guarantees", "provides_conditional_support_for"],
      })
    : { status: model.snapshot ? "absent" : "unavailable", assertion: null };

  const hasActiveBorrower = borrowerRel.status === "accepted" || borrowerRel.status === "proposed";
  const isDirectParentDebt = Boolean(hasActiveBorrower && borrowerRel.assertion?.entityId === "ent-coreweave-inc");

  let legalObligor;
  let legalObligorStatus = null;
  let parentCompany;
  if (hasActiveBorrower) {
    legalObligor = borrowerRel.assertion.legalName;
    legalObligorStatus = formatReviewStatusLabel(borrowerRel.status);
    parentCompany = isDirectParentDebt
      ? "CoreWeave, Inc. (Direct Issuer)"
      : "CoreWeave, Inc. (Parent — NOT the legal borrower)";
  } else if (borrowerRel.status === "rejected") {
    legalObligor = "Borrower / issuer assertion rejected (withheld)";
    legalObligorStatus = "Rejected (withheld)";
    parentCompany = "Not confirmed (borrower / issuer assertion rejected)";
  } else if (borrowerRel.status === "unavailable") {
    legalObligor = "Unavailable (relationship graph offline)";
    legalObligorStatus = "Unavailable";
    parentCompany = "Unavailable (relationship graph offline)";
  } else {
    legalObligor = "Not evidenced in current relationship snapshot";
    legalObligorStatus = "Absent from snapshot";
    parentCompany = "Parent relationship not evidenced in current snapshot";
  }

  let guarantorSupport;
  let guarantorStatus = null;
  if (isDirectParentDebt) {
    guarantorSupport = "Direct parent unsecured obligation (no separate parent guarantee)";
  } else if (supportRel.status === "accepted" || supportRel.status === "proposed") {
    guarantorSupport =
      supportRel.assertion?.predicate === "guarantees"
        ? "CoreWeave, Inc. — Unconditional payment guarantee"
        : "CoreWeave, Inc. — Limited 'bad acts' support only (does not guarantee ordinary debt service)";
    guarantorStatus = formatReviewStatusLabel(supportRel.status);
  } else if (supportRel.status === "rejected") {
    guarantorSupport = "Parent credit support assertion rejected (withheld)";
    guarantorStatus = "Rejected (withheld)";
  } else if (supportRel.status === "unavailable") {
    guarantorSupport = "Unavailable (relationship graph offline)";
    guarantorStatus = "Unavailable";
  } else {
    guarantorSupport = "No parent guarantee or credit support documented in current snapshot";
    guarantorStatus = "Absent from snapshot";
  }

  // Detect any divergence between authoritative Phase 3.0 observations/assertions and static Form 8-K summary text (zero percentage tolerance!)
  const amountChanged = Boolean(
    measureInfo.rawValueM != null &&
      deal.amountUsdM != null &&
      Math.abs(measureInfo.rawValueM - Number(deal.amountUsdM)) > 0.001
  );
  let summaryHasStaleAmount = false;
  if (measureInfo.rawValueM != null && deal.collateralSummary) {
    const mAmt = String(deal.collateralSummary).match(/\$\s*([\d.,]+)\s*([BM])\b/i);
    if (mAmt) {
      const parsedVal = Number(mAmt[1].replace(/,/g, ""));
      const parsedM = mAmt[2].toUpperCase() === "B" ? parsedVal * 1000 : parsedVal;
      if (Number.isFinite(parsedM) && Math.abs(parsedM - measureInfo.rawValueM) > 0.001) {
        summaryHasStaleAmount = true;
      }
    }
  }
  const legalStateRestricted =
    !hasActiveBorrower ||
    (!isDirectParentDebt && (supportRel.status === "absent" || supportRel.status === "rejected" || supportRel.status === "unavailable"));

  let summaryText = null;
  let historicalAmountNote = null;
  if (legalStateRestricted || amountChanged || summaryHasStaleAmount) {
    summaryText = `${measureInfo.formattedValue} ${measureInfo.fullMeasureLabel}${measureInfo.observedOn ? ` (observed ${measureInfo.observedOn})` : ""} · ${deal.instrumentType || "Financing"} · ${deal.collateralType || "Collateral per filing"}.`;
    if (amountChanged && !legalStateRestricted) {
      historicalAmountNote = `Dated historical filing observation (${deal.date || "initial filing"}): Initial Form 8-K reported ${fmtUsdM(deal.amountUsdM)}; current snapshot observation (${measureInfo.observedOn || "updated"}) is ${measureInfo.formattedValue}.`;
    }
  } else {
    summaryText = deal.collateralSummary || null;
  }

  // Contract tail text NEVER reads static `deal.contractTail.parentRecourse` — always pairs tailExposure with live derived support status!
  const contractTailText =
    deal.contractTail && deal.contractTail.tailExposure
      ? `${deal.contractTail.tailExposure} · Parent support: ${guarantorSupport}${guarantorStatus ? ` (${guarantorStatus})` : ""}`
      : null;

  const title = linkedIns
    ? deriveInstrumentDisplayTitle(linkedIns, linkedEnv)
    : `${deal.instrumentType || "Financing"} (${measureInfo.formattedValue} ${measureInfo.fullMeasureLabel})`;

  const structuredFacts = [
    ["Legal Borrower / Direct Issuer", legalObligor],
    ["Parent Company", parentCompany],
    [
      "Guarantor / Credit Support",
      guarantorStatus ? `${guarantorSupport} (${guarantorStatus})` : guarantorSupport,
    ],
    ["Pricing", formattedPricing],
    ["Maturity", deal.maturityDate],
    ["Collateral", deal.collateralType],
  ];
  if (deal.tenant_name) {
    structuredFacts.push(["Named Tenant", deal.tenant_name]);
  } else if (deal.tenant_disclosure === "undisclosed") {
    structuredFacts.push(["Named Tenant", "Customer / tenant undisclosed in Form 8-K"]);
  }

  return {
    isTenantRole: false,
    title,
    measureLabel: measureInfo.fullMeasureLabel,
    amountFormatted: measureInfo.formattedValue,
    drawnBalanceLabel,
    formattedPricing,
    reviewStatusLabel: legalObligorStatus ? `Legal role: ${legalObligorStatus}` : null,
    reviewStatusState: borrowerRel.status,
    structuredFacts,
    summaryText,
    historicalAmountNote,
    contractTailText,
    extraSources: [],
  };
}

/**
 * Renders Tab 2: Financing Tape (Exact Legal Borrower vs. Parent/Guarantor/Tenant + Commitment vs. Principal).
 */
function renderCreditTab(model, onRetry) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-credit";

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
        isTenantRole ? "Tenant / Counterparty Only — NOT CoreWeave Debt" : match.roleLabel || "Direct Borrower / Issuer"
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
    actions.appendChild(makeNavLink(`#exposure?mode=credit&deal=${encodeURIComponent(deal.id)}`, "Inspect in Financing Tape →"));
    if (metaInfo.extraSources && metaInfo.extraSources.length > 0) {
      for (const s of metaInfo.extraSources) {
        actions.appendChild(makeExtLink(s.url, `${s.label} ↗`, "btn btn-subtle btn-sm"));
      }
    } else if (deal.sourceUrl) {
      actions.appendChild(makeExtLink(deal.sourceUrl, "SEC 8-K Filing ↗", "btn btn-subtle btn-sm"));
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
      "Primary SEC Form 8-K financings where CoreWeave, Inc. or a CoreWeave Financing SPV LLC is the direct issuer or borrower. Commitments, issued principal, and undisclosed drawn balances are labeled separately and never summed across obligors."
    )
  );
  const directList = el("div", "issuer-deal-list");
  for (const { deal, match } of model.credit.directBorrowerDeals) {
    directList.appendChild(renderDealCard(deal, match, false));
  }
  directSec.appendChild(directList);
  sec.appendChild(directSec);

  const relSec = el("section", "issuer-card issuer-tenant-section");
  relSec.appendChild(
    el(
      "h3",
      "issuer-section-title",
      `Tenant & Related Counterparty Financings — Not CoreWeave Debt (${model.credit.tenantRelatedDeals.length})`
    )
  );
  relSec.appendChild(
    el(
      "p",
      "issuer-muted",
      "Financings issued by third-party developers where CoreWeave, Inc. is the named data-center tenant or commercial counterparty. Displayed separately so landlord SPV debt is never misattributed to CoreWeave."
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

  return sec;
}

/**
 * Renders Tab 3: Private-Credit BDC Holdings, Analytical Cohorts (fixed CCAC IV 379 bp sensitivity!),
 * JV-only ownership display, and Legal Facility Attribution.
 */
function renderBdcTab(model, uiState, onStateChange, onRetry) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-bdc";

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
        `${model.datasetHealth.stressRadar.error} Cross-manager dispersion ranges (including DDTL V-V and CCAC IV) are suppressed because validated methodology results are unavailable. Underlying reported holdings remain visible below.`,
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
  const g2 = el("p", "");
  g2.appendChild(el("strong", "", "DDTL V vs. DDTL 4.5 Naming Guardrail: "));
  g2.appendChild(
    document.createTextNode(
      "The Q3 2026 BDC DDTL V (SOFR + 450 bps, Nov 2031 / Jun 2033 maturities) cohort is distinct from the Dec 11, 2026 DDTL 4.5 Credit Agreement (CoreWeave Financing DDTL IV-V, LLC, Daily Compounded SOFR + 300 bps, due Dec 11, 2032) and is never joined to it."
    )
  );
  guard.append(g1, g2);
  sec.appendChild(guard);

  // Analytical Cohort Summary Strip
  const cohortSec = el("section", "issuer-card");
  cohortSec.appendChild(el("h3", "issuer-section-title", `Analytical BDC Cohorts (Q3 2026 · ${model.bdc.asOf})`));
  const cohortGrid = el("div", "issuer-cohort-grid");

  const cohortOrder = ["ALL", "DDTL_VV_550", "DDTL_V_450", "CCAC_IV", "OUT_OF_PILOT"];
  const pubByTranche = new Map(model.bdc.publishedCohorts.map((m) => [m.tranche, m]));
  const sumByTranche = new Map(model.bdc.trancheSummaries.map((t) => [t.tranche, t]));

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
      title = "All CoreWeave BDC Rows";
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
        ? "CCAC II (3) & Unsecured 2032 Notes (1) — analytical BDC tape only"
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
      // Never leak unqualified raw trancheSummary dispersion ranges when validated methodology results are unavailable/held!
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

  // Published methodology notes & CCAC IV qualification callout using shared methodology surface!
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

  // Position-level Attribution Table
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
  tHead.appendChild(makeNavLink("#exposure?mode=bdc&q=CRWV", "Open Full BDC Tape →"));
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

    // Fund & Holding Basis (ONLY displays JV ownership for actual JV holdings!)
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

    // Cohort
    const tdCoh = el("td", "");
    tdCoh.appendChild(el("span", "issuer-code-sm", rec.cohort));
    if (rec.comparisonEligible === false) {
      tdCoh.appendChild(el("div", "issuer-cell-warn", "Excluded from mark range*"));
    }
    tr.appendChild(tdCoh);

    // Reported SPV
    tr.appendChild(el("td", "", rec.rawSpv || live.spv || "—"));

    // Spread & Maturity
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

    // Funded Par (null-safe; reader-friendly "Undisclosed")
    const parObs = rec.observations?.funded_par;
    const parTxt =
      parObs && parObs.amountStatus === "known" && parObs.value != null
        ? fmtUsdM(parObs.value)
        : live.fundedParM != null
          ? fmtUsdM(live.fundedParM)
          : "Undisclosed";
    tr.appendChild(el("td", "num-col", parTxt));

    // Fair Value / Mark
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

    // Resolution Status
    const tdSt = el("td", "");
    tdSt.appendChild(el("span", `issuer-pill issuer-pill-${badge.tone}`, badge.label));
    if (rec.targetId && rec.resolution === "confirmed" && rec.reviewStatus === "accepted") {
      const targetName = model.names.instruments.get(rec.targetId) || rec.targetId;
      tdSt.appendChild(el("div", "issuer-cell-sub", `→ ${targetName}`));
    } else if (rec.candidatesRedacted) {
      tdSt.appendChild(el("div", "issuer-cell-sub", "Candidate link withheld pending review"));
    }
    tr.appendChild(tdSt);

    // Actions
    const tdAct = el("td", "");
    const btn = el("button", `btn btn-outline btn-sm${isSelected ? " is-active" : ""}`, isSelected ? "Hide" : "Inspect");
    btn.type = "button";
    btn.addEventListener("click", () => onStateChange({ posKey: isSelected ? null : rec.positionKey }));
    tdAct.appendChild(btn);
    tr.appendChild(tdAct);

    tbody.appendChild(tr);

    // Inline attribution detail drawer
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
      const bdcHref = `#exposure?mode=bdc&view=positions&borrower=${encodeURIComponent(live.borrower || "CoreWeave")}&tranche=${encodeURIComponent(rec.cohort)}&focus=${encodeURIComponent(rec.sourcePositionId)}`;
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
    const href = `#exposure?mode=bdc&view=positions&borrower=${encodeURIComponent(p.borrower || "CoreWeave")}&tranche=${encodeURIComponent(p.tranche || "")}&focus=${encodeURIComponent(p.id || "")}`;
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
 * Renders a single Stress Radar signal card using shared methodology presentation
 * (`renderMethodologySurface` + mandatory `methodologyResult.limitationText`).
 */
function renderSignalCard(s) {
  const row = el("article", "issuer-signal-row");
  row.dataset.signalId = s.id;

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
      // Fallback to published signal fields if a custom fixture omits optional surface fields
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

  // Mandatory methodology limitation text (restores coupon_gap_v1 and audits all methodology-backed signals!)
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
  act.appendChild(makeNavLink(`#exposure?mode=stress&q=CRWV&sig=${encodeURIComponent(s.id)}`, "Inspect signal →"));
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
 * Renders Tab 4: Stress Signals (3 tiers), Life-Insurer Schedule D, SEC Deadlines & Research.
 */
function renderContextTab(model, onRetry) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-context";

  // 1. Stress Radar Signals — explicitly separated into Direct, Related, and Broader Market Context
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
  srHead.appendChild(makeNavLink("#exposure?mode=stress&q=CRWV", "Open in Stress Radar →"));
  srCard.appendChild(srHead);

  if (!model.datasetHealth.stressRadar.available) {
    srCard.appendChild(renderUnavailableNotice("Stress Radar", model.datasetHealth.stressRadar.error, onRetry));
  } else if (model.stressSignals.length === 0) {
    srCard.appendChild(el("p", "issuer-empty-note", "No active Stress Radar signals matched."));
  } else {
    const tierDefs = [
      {
        key: "direct",
        heading: "Direct CoreWeave Signals",
        sub: "Signals directly measuring CoreWeave debt instruments, BDC tranche marks, or contract-tail terms.",
      },
      {
        key: "related",
        heading: "Related Transactions & Peer Comparisons",
        sub: "Counterparty landlord financings where CoreWeave is tenant, or cross-issuer GPU SPV spread comparisons.",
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
      for (const s of list) srList.appendChild(renderSignalCard(s));
      tierWrap.appendChild(srList);
      srCard.appendChild(tierWrap);
    }
  }
  sec.appendChild(srCard);

  // 2. Life-Insurer NAIC Schedule D (Statutory Scope)
  const insCard = el("section", "issuer-card");
  const insHead = el("div", "issuer-table-head-row");
  insHead.appendChild(
    el(
      "h3",
      "issuer-section-title",
      model.insurers.available
        ? `Life-Insurer NAIC Schedule D (${model.insurers.positions.length} YE holdings · ${model.insurers.migrations.length} Q3 acquisition)`
        : "Life-Insurer NAIC Schedule D"
    )
  );
  insHead.appendChild(makeNavLink("#exposure?mode=insurers&q=CRWV", "Open Insurer Schedule D →"));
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
    dlCard.appendChild(renderUnavailableNotice("SEC Contractual Deadlines", model.datasetHealth.deadlines.error, onRetry));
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
        body.appendChild(makeExtLink(dl.sourceUrl, "SEC 8-K ↗", "issuer-inline-source-chip"));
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
      model.research.available || model.research.briefsAvailable
        ? `Research & Briefs (${resTotal})`
        : "Research & Briefs"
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
    act.appendChild(makeNavLink("#issuer/coreweave", "Open CoreWeave Issuer Dossier →", "btn btn-primary btn-sm"));
    act.appendChild(makeNavLink("#exposure?mode=stress", "Back to Stress Radar", "btn btn-outline btn-sm"));
    box.appendChild(act);
    wrap.appendChild(box);
    return wrap;
  }

  const initParams = opts.params || {};
  const validTabIds = new Set(ISSUER_TABS.map((t) => t.id));
  const initialTab = validTabIds.has(initParams.tab) ? initParams.tab : "structure";
  let initialScopeKind = "entity";
  let initialScopeId = model.memberEntities[0]?.entityId || "";
  if (initParams.instrument && model.instrumentEnvelopes.has(initParams.instrument)) {
    initialScopeKind = "instrument";
    initialScopeId = initParams.instrument;
  } else if (initParams.entity && model.entityEnvelopes.has(initParams.entity)) {
    initialScopeKind = "entity";
    initialScopeId = initParams.entity;
  }

  const uiState = {
    tab: initialTab,
    scopeKind: initialScopeKind,
    scopeId: initialScopeId,
    explainId: null,
    cohort: initParams.cohort || "ALL",
    posKey: initParams.pos || null,
  };

  // 1. Dossier Header & Scope Guardrail
  const header = el("section", "issuer-header-card");
  const headTop = el("div", "issuer-header-top");
  const titleBlock = el("div", "issuer-title-block");

  const eyebrowRow = el("div", "issuer-eyebrow-row");
  eyebrowRow.appendChild(el("span", "issuer-kicker", "Integrated Issuer Research Dossier"));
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
  titleBlock.appendChild(el("h2", "issuer-title", model.display.displayName || model.groupId));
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
        text: `Legal entity structure, parent recourse comparison, BDC attribution, and SEC filings for ${model.display.displayName}.`,
      }),
      className: "btn btn-outline btn-sm share-trigger-btn",
    })
  );
  headTop.appendChild(actions);
  header.appendChild(headTop);

  // KPI Summary Strip (strictly counts & honest unavailable markers — zero summed debt!)
  const rs = model.reviewSummary;
  const kpiStrip = el("div", "issuer-kpi-strip");
  const kpis = [
    { label: "Legal Entities", val: String(model.memberEntities.length), sub: "Parent + SPV borrowers/holdcos" },
    { label: "Instruments & Support", val: String(model.instruments.length), sub: "Commitments & notes kept separate" },
    {
      label: "Legal Assertions",
      val: rs.acceptedLegalRoles > 0 ? `${rs.acceptedLegalRoles} confirmed` : "0 confirmed",
      sub:
        rs.pendingLegalRoles > 0
          ? rs.pendingThirdPartyRoles > 0
            ? `${rs.pendingLegalRoles} pending (${rs.pendingEntityRoles} group-entity · ${rs.pendingThirdPartyRoles} agent/party)`
            : `${rs.pendingLegalRoles} pending editorial review`
          : "All primary-sourced assertions reviewed",
    },
    {
      label: "BDC Facility Links",
      val: rs.confirmedBdcLinks > 0 ? `${rs.confirmedBdcLinks} confirmed` : "0 confirmed",
      sub: model.bdc.available
        ? `${rs.pendingBdcCandidates} pending · ${rs.unresolvedBdcRows} unresolved · ${rs.conflictBdcRows} held`
        : `${rs.pendingBdcCandidates} pending · live BDC tape unavailable`,
    },
    {
      label: "Financing Tape Split",
      val: model.credit.available
        ? `${model.credit.directBorrowerDeals.length} direct · ${model.credit.tenantRelatedDeals.length} tenant`
        : "Unavailable",
      sub: model.credit.available
        ? "Landlord SPV debt strictly isolated"
        : "Financing Tape failed to load",
      unavailable: !model.credit.available,
    },
  ];
  for (const k of kpis) {
    const kEl = el("div", `issuer-kpi-cell${k.unavailable ? " is-unavailable" : ""}`);
    kEl.appendChild(el("div", "issuer-kpi-label", k.label));
    kEl.appendChild(el("div", "issuer-kpi-val", k.val));
    kEl.appendChild(el("div", "issuer-kpi-sub", k.sub));
    kpiStrip.appendChild(kEl);
  }
  header.appendChild(kpiStrip);

  // Dataset degradation banner if any joined feed failed to load
  if (model.unavailableDatasets.length > 0) {
    header.appendChild(
      renderUnavailableNotice(
        "Partial Data Notice",
        `Some supporting datasets failed to load (${model.unavailableDatasets.join(", ")}). Affected counts and panels are marked Unavailable rather than zero.`,
        opts.onRetry
      )
    );
  }

  // Transparent Review Status Banner (reader-friendly copy; no raw developer slugs)
  if (rs.pendingLegalRoles > 0 || rs.pendingBdcCandidates > 0 || rs.conflictBdcRows > 0) {
    const banner = el("div", "issuer-review-banner");
    banner.setAttribute("role", "note");
    banner.appendChild(el("strong", "", "Editorial Review Status: "));
    const scopeBreakout =
      rs.pendingThirdPartyRoles > 0
        ? ` (${rs.pendingEntityRoles} group-entity roles plus ${rs.pendingThirdPartyRoles} instrument agent/counterparty roles)`
        : "";
    banner.appendChild(
      document.createTextNode(
        `In the ${model.asOf} public snapshot, ${rs.pendingLegalRoles} primary-sourced legal assertion${rs.pendingLegalRoles === 1 ? "" : "s"}${scopeBreakout} and ${rs.pendingBdcCandidates} candidate BDC facility mapping${rs.pendingBdcCandidates === 1 ? "" : "s"} remain pending editorial review, alongside ${rs.unresolvedBdcRows} unresolved and ${rs.conflictBdcRows} conflicted/held BDC position${rs.conflictBdcRows === 1 ? "" : "s"}. Proposed items are shown transparently in Pending Editorial Review panels with primary SEC links and automatically move into confirmed legal tables once accepted.`
      )
    );
    header.appendChild(banner);
  }

  wrap.appendChild(header);

  // 2. Sub-Tab Navigation
  const tabBar = el("div", "issuer-tab-bar");
  tabBar.setAttribute("role", "tablist");
  tabBar.setAttribute("aria-label", `${model.display.displayName} dossier sections`);

  const panelHost = el("div", "issuer-panel-host");

  const emitParams = (replace = false) => {
    if (typeof opts.onParamsChange !== "function") return;
    const next = {};
    if (uiState.tab && uiState.tab !== "structure") next.tab = uiState.tab;
    if (uiState.tab === "structure") {
      if (uiState.scopeKind === "instrument" && uiState.scopeId) next.instrument = uiState.scopeId;
      else if (uiState.scopeKind === "entity" && uiState.scopeId && uiState.scopeId !== model.memberEntities[0]?.entityId) {
        next.entity = uiState.scopeId;
      }
    } else if (uiState.tab === "bdc") {
      if (uiState.cohort && uiState.cohort !== "ALL") next.cohort = uiState.cohort;
      if (uiState.posKey) next.pos = uiState.posKey;
    }
    opts.onParamsChange(next, { replace });
  };

  const renderActivePanel = (renderOpts = {}) => {
    for (const btn of tabBar.querySelectorAll(".issuer-tab-btn")) {
      const isAct = btn.dataset.tabId === uiState.tab;
      btn.classList.toggle("is-active", isAct);
      btn.setAttribute("aria-selected", isAct ? "true" : "false");
    }
    panelHost.replaceChildren();
    const onStateChange = (patch, changeOpts = {}) => {
      Object.assign(uiState, patch);
      emitParams(true);
      renderActivePanel(changeOpts);
    };
    if (uiState.tab === "credit") {
      panelHost.appendChild(renderCreditTab(model, opts.onRetry));
    } else if (uiState.tab === "bdc") {
      panelHost.appendChild(renderBdcTab(model, uiState, onStateChange, opts.onRetry));
    } else if (uiState.tab === "context") {
      panelHost.appendChild(renderContextTab(model, opts.onRetry));
    } else {
      panelHost.appendChild(renderStructureTab(model, uiState, onStateChange));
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

  for (const t of ISSUER_TABS) {
    const btn = el("button", `issuer-tab-btn${uiState.tab === t.id ? " is-active" : ""}`, t.label);
    btn.type = "button";
    btn.role = "tab";
    btn.dataset.tabId = t.id;
    btn.setAttribute("aria-selected", uiState.tab === t.id ? "true" : "false");
    btn.addEventListener("click", () => {
      if (uiState.tab === t.id) return;
      uiState.tab = t.id;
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
    for (const lim of model.limitations) ul.appendChild(el("li", "", lim));
    foot.appendChild(ul);

    const metaDet = el("details", "issuer-tech-details");
    metaDet.appendChild(el("summary", "issuer-tech-summary", "Snapshot & Registry Technical Metadata"));
    const dl = el("dl", "issuer-kv-grid issuer-tech-kv");
    dl.append(el("dt", "", "Group ID"), el("dd", "", model.groupId));
    dl.append(el("dt", "", "Snapshot Dates"), el("dd", "", `asOf=${model.asOf} · knownBy=${model.knownBy}`));
    if (model.versions?.reviewedAsOf) {
      dl.append(el("dt", "", "Review Basis"), el("dd", "", `${model.versions.reviewBasis || "contemporaneous"} (reviewedAsOf=${model.versions.reviewedAsOf})`));
    }
    if (model.versions?.schemaVersion) {
      dl.append(el("dt", "", "Schema / Registry"), el("dd", "", `v${model.versions.schemaVersion} / v${model.versions.registryVersion || "1.0.0"}`));
    }
    metaDet.appendChild(dl);
    foot.appendChild(metaDet);

    wrap.appendChild(foot);
  }

  renderActivePanel();
  return wrap;
}
