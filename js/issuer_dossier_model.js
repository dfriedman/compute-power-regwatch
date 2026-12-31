/**
 * Compute & Power RegWatch — Shared Issuer Dossier View-Model Builder (Phase 3.1.1).
 *
 * Pure, DOM-free, deterministic view-model layer that:
 * - Queries Phase 3.0 legal entities, instruments, obligations, observations, and
 *   attribution mappings strictly via `js/entity_relationships.js`.
 * - Indexes ALL primary financing legs per transaction (`dealId`) without ever
 *   stopping at the first match, keeping shared/common-terms agreements and credit
 *   support agreements distinct and deduplicated deterministically.
 * - Derives legal obligors, credit support, amounts, pricing, and methodology results
 *   strictly from structured evidence (zero hardcoded CoreWeave assumptions, zero
 *   percentage tolerance on stale prose, zero literal `null`/`undefined`).
 * - Validates URL deep-link selections against the active issuer scope and returns
 *   explicit recovery diagnostics for unknown or incompatible combinations.
 */

import {
  checkUsdMillionsObservation,
  entityRoles,
  explain,
  groupContext,
  instrumentContext,
  isExplicitUsdMillions,
  positionResolution,
} from "./entity_relationships.js?v=20261231f";
import { matchesSearch } from "./filters.js?v=20261231f";
import {
  classifyCreditDealMatch,
  dedupeRecordsById,
  parseSearchQuery,
} from "./issuers.js?v=20261231f";
import {
  getIssuerDisplayConfig,
  resolveIssuerDossierConfig,
} from "./issuer_dossier_registry.js?v=20261231f";
import { getPublicResearchMemos, getPublicResearchReports } from "./research_ui.js?v=20261231f";
import { fmtUsdM } from "./overview_ui.js?v=20261231f";

export const PREDICATE_LABELS = {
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
  landlord_under: "Landlord",
  beneficiary_of: "Beneficiary",
  may_enforce: "Enforcement Party",
  receives_payment_under: "Payment Recipient",
  service_provider_under: "Service Provider",
  customer_under: "Customer",
  manager_under: "Manager",
  hedge_counterparty_under: "Hedge Counterparty",
  governs: "Shared Governing Terms",
};

export const MEASURE_LABELS = {
  commitment: "Facility Commitment",
  contractual_capacity: "Contractual Capacity",
  issued_principal: "Issued Principal",
  cumulative_funded_or_issued: "Cumulative Funded / Issued",
  remaining_commitment: "Remaining Commitment",
  outstanding_principal: "Outstanding Principal",
  escrow_restricted_proceeds: "Proceeds in Restricted Escrow",
  escrow_release: "Escrow Release",
  borrowing_draw: "New Borrowing Draw",
  swap_notional: "Interest-Rate Swap Notional",
  funded_par: "Funded Par (Reported)",
  drawn_balance: "Drawn Balance",
  unfunded_commitment: "Unfunded Commitment",
  fair_value: "Fair Value (ASC 820)",
  cost: "Amortized Cost",
};

export const ENTITY_TYPE_LABELS = {
  corporation: "Parent Corporation",
  spv_llc: "Borrower / Issuer SPV (LLC)",
  spv_holdco_llc: "SPV Holdco / Equity Pledgor (LLC)",
  subsidiary_llc: "Subsidiary (LLC)",
  subsidiary_corporation: "Subsidiary Corporation",
  manager_corporation: "Manager Corporation",
  customer_corporation: "Customer Corporation",
  bdc_fund: "BDC Fund",
  interval_fund: "Interval Fund",
  unconsolidated_jv: "Unconsolidated JV",
  bank_agent: "Bank / Arranger / Agent",
  trust_collateral_agent: "Trust / Collateral / Administrative Agent",
  hedge_counterparty: "Hedge Counterparty",
  llc: "Limited Liability Company",
  public_benefit_corporation: "Public Benefit Corporation",
};

export const INSTRUMENT_KIND_LABELS = {
  facility: "Credit Facility",
  tranche: "Financing Tranche",
  notes: "Senior Notes",
  support_agreement: "Credit Support Agreement",
  security_agreement: "Security / Pledge Agreement",
  common_terms: "Common Terms Agreement",
  shared_agreement: "Shared Governing Agreement",
  service_agreement: "Commercial Services Agreement",
  hedge_agreement: "Hedge Agreement",
  lease: "Data-Center Lease",
};

export const AMOUNT_STATUS_LABELS = {
  known: "Documented",
  unknown: "Undisclosed in filing",
  undisclosed: "Undisclosed in filing",
  formula_missing_inputs: "Formula inputs missing",
  not_applicable: "Not applicable",
  estimated: "Estimated",
};

export const LIMIT_STATUS_LABELS = {
  documented_no_hard_cap: "Documented (no hard dollar cap)",
  limited_to_pledged_collateral: "Limited to pledged SPV equity collateral",
  capped: "Subject to hard dollar cap",
  tranche_scoped_conditional: "Tranche-scoped conditional obligation",
  undisclosed: "Limit undisclosed in filing",
  not_applicable: "Not applicable",
};

export const REVIEW_BASIS_LABELS = {
  contemporaneous: "Point-in-time review",
  retrospective: "Retrospective review",
  retrospective_review: "Retrospective review",
};

export const COHORT_DISPLAY_LABELS = {
  DDTL_VV_550: "DDTL V-V (SOFR + 550 bps)",
  DDTL_V_450: "DDTL V (SOFR + 450 bps)",
  CCAC_IV: "CCAC IV (SOFR + 600 bps)",
  CCAC_II: "CCAC II",
  CRWV_UNSEC_2032: "CoreWeave Unsecured Notes due 2032",
};

export const RELATION_DISPLAY_LABELS = {
  same_research_group_context: "Same discovery group (no automatic recourse)",
  owns_interest_in: "Equity ownership (non-recourse context)",
  owned_by: "Parent / equity holder (no automatic guarantee)",
};

export const METHODOLOGY_GOVERNED_COHORTS = new Set(["DDTL_VV_550", "CCAC_IV"]);

const FINANCING_LEG_KINDS = new Set(["facility", "notes", "tranche"]);
const SHARED_AGREEMENT_KINDS = new Set(["common_terms", "shared_agreement", "security_agreement"]);
const SUPPORT_AGREEMENT_KINDS = new Set(["support_agreement", "lease", "service_agreement", "hedge_agreement"]);

const FINANCING_KIND_SORT_ORDER = {
  facility: 10,
  notes: 20,
  tranche: 30,
};

function fmtUsdMExact(valM) {
  if (valM === null || valM === undefined || !Number.isFinite(Number(valM))) return "Unavailable";
  const n = Math.round(Number(valM) * 100) / 100;
  const mStr = `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}M`;
  if (Math.abs(n) >= 1000) {
    const bn = Number((n / 1000).toFixed(3));
    return `${mStr} ($${bn}B)`;
  }
  return mStr;
}

function isIsoOnOrBefore(dt, cutoff) {
  if (!cutoff || !dt) return true;
  const s = String(dt).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return true;
  return s <= String(cutoff);
}

function isStressSignalEligibleAtKnownBy(sig, knownBy, rawDealDateById, docketEarliestDate) {
  if (!knownBy || !sig) return true;
  const winLatest = sig.constituentDisclosureWindow?.latest;
  if (winLatest && !isIsoOnOrBefore(winLatest, knownBy)) return false;

  const dealIds = Array.isArray(sig.targetRef?.dealIds) ? sig.targetRef.dealIds : [];
  if (dealIds.length > 0) {
    for (const did of dealIds) {
      const dDate = rawDealDateById.get(did);
      if (dDate && !isIsoOnOrBefore(dDate, knownBy)) return false;
    }
  }
  if (sig.targetRef?.dealId) {
    const dDate = rawDealDateById.get(sig.targetRef.dealId);
    if (dDate && !isIsoOnOrBefore(dDate, knownBy)) return false;
  }
  if (sig.filedDate && !isIsoOnOrBefore(sig.filedDate, knownBy)) return false;
  if (sig.bucket !== "reg_catalysts" && sig.asOf && !isIsoOnOrBefore(sig.asOf, knownBy)) return false;
  if (sig.bucket === "reg_catalysts" && dealIds.length === 0) {
    const dkId = sig.docketId || sig.targetRef?.docketId;
    const dkDate = dkId ? docketEarliestDate.get(dkId) : null;
    if (dkDate && !isIsoOnOrBefore(dkDate, knownBy)) return false;
  }
  return true;
}

function cmpStr(a, b) {
  const sa = String(a ?? "");
  const sb = String(b ?? "");
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

const NONMONETARY_RATE_UNITS = new Set(["percent", "pct", "percent_of_par", "bps"]);

export function getMonetaryDimensionError(obs) {
  if (!obs || typeof obs !== "object") return null;
  if (obs.amountStatus && obs.amountStatus !== "known") return null;
  const unit = String(obs.unit || "").toLowerCase();
  if (NONMONETARY_RATE_UNITS.has(unit) && !obs.currency) return null;
  return checkUsdMillionsObservation(obs);
}

export function formatMeasureAmount(obs) {
  if (!obs) return "—";
  if (obs.amountStatus && obs.amountStatus !== "known") {
    return AMOUNT_STATUS_LABELS[obs.amountStatus] || String(obs.amountStatus).replace(/_/g, " ");
  }
  if (obs.value === null || obs.value === undefined || !Number.isFinite(Number(obs.value))) {
    return "Undisclosed";
  }
  const unit = String(obs.unit || "").toLowerCase();
  const n = Number(obs.value);
  if (NONMONETARY_RATE_UNITS.has(unit) && !obs.currency) {
    if (unit === "percent" || unit === "pct") return `${n.toFixed(2)}%`;
    if (unit === "percent_of_par") return `${n.toFixed(2)}% of par`;
    if (unit === "bps") return `${Math.round(n)} bps`;
  }
  const dimErr = checkUsdMillionsObservation(obs);
  if (!dimErr) return fmtUsdM(n);
  const curRaw = obs.currency ? String(obs.currency).toUpperCase() : null;
  if (dimErr.code === "incompatible_currency") {
    if (curRaw) {
      const unitSuffix = unit === "million" || unit === "usd_m" ? "M" : obs.unit ? ` ${obs.unit}` : "";
      return `${curRaw} ${n.toLocaleString("en-US")}${unitSuffix} (non-USD)`;
    }
    return "Withheld (missing currency)";
  }
  if (!obs.unit) return "Withheld (missing unit)";
  return `Withheld (incompatible unit: ${obs.unit})`;
}

export function formatPredicate(pred) {
  return PREDICATE_LABELS[pred] || String(pred || "").replace(/_/g, " ");
}

export function formatCapacity(cap) {
  if (!cap) return "";
  return String(cap)
    .replace(/_/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function formatOperativeStatus(op) {
  const map = {
    in_force: "In force",
    pending_conditions: "Triggered only upon specified conditions",
    expired: "Expired",
    terminated: "Terminated",
    unknown: "Historical snapshot only",
    not_applicable: "Not applicable",
  };
  return map[op] || String(op || "—").replace(/_/g, " ");
}

export function formatReviewStatusLabel(revStatus) {
  const map = {
    accepted: "Confirmed",
    proposed: "Pending editorial review",
    rejected: "Rejected (withheld)",
    superseded: "Superseded",
  };
  return map[revStatus] || String(revStatus || "Unknown");
}

export function formatResolutionBadge(res, revStatus) {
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

export function formatCohortName(code) {
  return COHORT_DISPLAY_LABELS[code] || String(code || "—");
}

export function formatInstrumentKind(kind) {
  return INSTRUMENT_KIND_LABELS[kind] || String(kind || "").replace(/_/g, " ");
}

export function formatSourceLabel(s) {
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

export function formatReviewBasis(basis) {
  return REVIEW_BASIS_LABELS[basis] || String(basis || "point-in-time review");
}

export function resolveHumanTargetName(objType, objId, names) {
  if (objType === "instrument") return names.instruments.get(objId) || objId;
  if (objType === "obligation") return names.obligations.get(objId) || objId;
  if (objType === "entity") return names.entities.get(objId) || objId;
  return objId || "—";
}

export function buildDatasetHealth(data, opts = {}) {
  const loaded = opts.loaded && typeof opts.loaded === "object" ? opts.loaded : null;
  const errors = opts.errors && typeof opts.errors === "object" ? opts.errors : {};

  const check = (key, label, presentFn) => {
    const explicitlyFailed =
      loaded !== null && Object.prototype.hasOwnProperty.call(loaded, key) && loaded[key] === false;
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
    entityRelationships: check(
      "entityRelationships",
      "Legal Relationship Graph",
      (v) => Boolean(v && typeof v === "object")
    ),
    creditDeals: check("creditDeals", "Financing Tape (SEC Credit Deals)", (v) =>
      Boolean(v && Array.isArray(v.deals))
    ),
    bdcPrivateCredit: check("bdcPrivateCredit", "BDC Private-Credit Holdings", (v) =>
      Boolean(v && Array.isArray(v.positions))
    ),
    stressRadar: check("stressRadar", "Stress Radar", (v) => Boolean(v && Array.isArray(v.signals))),
    insurerScheduleD: check("insurerScheduleD", "Life-Insurer Schedule D", (v) =>
      Boolean(v && Array.isArray(v.positions))
    ),
    deadlines: check("deadlines", "SEC Contractual Deadlines", (v) => Array.isArray(v)),
    research: check("research", "Research Reports & Scenarios", (v) =>
      Boolean(v && typeof v === "object" && (Array.isArray(v.reports) || Array.isArray(v.memos)))
    ),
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

  if (s.bucket === "reg_catalysts" || targetKind === "docket") {
    return "marketContext";
  }
  if (s.bucket === "insurer_naic" || targetKind === "insurer_positions") {
    return "marketContext";
  }
  if (
    id === "sig-bdc-unavailable-unfunded" ||
    (targetKind === "bdc_positions" && targetBorrower && !targetBorrower.includes(nameLower))
  ) {
    return "marketContext";
  }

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

/**
 * Inspect the 5-state lifecycle (`accepted` | `proposed` | `rejected` | `absent` | `unavailable`)
 * for matching assertions on an instrument envelope + snapshot.
 * Returns both the primary assertion and all matching assertions in deterministic order.
 */
export function inspectAssertionState(snapshot, instrumentEnv, { entityId = null, predicates = [] } = {}) {
  if (!snapshot) return { status: "unavailable", assertion: null, assertions: [] };
  if (!instrumentEnv || instrumentEnv.status === "error") {
    return { status: "unavailable", assertion: null, assertions: [] };
  }

  const predSet = new Set(predicates);
  const matchesFilter = (a) =>
    a && predSet.has(a.predicate) && (!entityId || a.entityId === entityId || a.subject?.id === entityId);

  const dedupeAssertions = (arr) => {
    const seen = new Set();
    const out = [];
    for (const a of arr) {
      const k = `${a.assertionId || ""}||${a.revisionId || ""}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(a);
    }
    return out.sort(
      (a, b) =>
        cmpStr(a.predicate, b.predicate) ||
        cmpStr(a.entityId || a.subject?.id, b.entityId || b.subject?.id) ||
        cmpStr(a.assertionId, b.assertionId)
    );
  };

  // 1. Accepted / confirmed assertions
  const acceptedPool = [
    ...(instrumentEnv.records?.scopedSupport || []),
    ...Object.values(instrumentEnv.records?.partiesByRole || {}).flat(),
  ];
  const acceptedHits = dedupeAssertions(acceptedPool.filter(matchesFilter));
  if (acceptedHits.length > 0) {
    return { status: "accepted", assertion: acceptedHits[0], assertions: acceptedHits };
  }

  // 2. Pending editorial review assertions
  const pendingHits = dedupeAssertions(
    (instrumentEnv.pendingReview || []).filter((a) => !a.itemType && matchesFilter(a))
  );
  if (pendingHits.length > 0) {
    return { status: "proposed", assertion: pendingHits[0], assertions: pendingHits };
  }

  // 3. Rejected assertions visible by knownBy
  const scopedInsIds = new Set(
    [
      instrumentEnv.records?.instrument?.instrumentId,
      ...(instrumentEnv.records?.childInstruments || []).map((c) => c.instrumentId),
    ].filter(Boolean)
  );
  const scopedOblIds = new Set((instrumentEnv.records?.obligations || []).map((o) => o.obligationId));
  const knownBy = String(snapshot.knownBy || "");

  const rejectedHits = dedupeAssertions(
    (snapshot.assertions || []).filter((a) => {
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
    })
  );
  if (rejectedHits.length > 0) {
    return { status: "rejected", assertion: rejectedHits[0], assertions: rejectedHits };
  }

  return { status: "absent", assertion: null, assertions: [] };
}

export function formatDealPricing(deal) {
  if (!deal) return "Pricing undisclosed";
  const ip = deal.issue_price;
  if (typeof ip === "number" && Number.isFinite(ip) && ip < 100 && deal.coupon_rate_pct != null) {
    const oidPct = Math.round((100 - ip) * 1000) / 1000;
    return `${Number(deal.coupon_rate_pct).toFixed(3)}% Fixed (${ip.toFixed(3)}% issue price · ${oidPct.toFixed(3)}% OID)`;
  }
  return deal.couponOrSpread || "Pricing undisclosed";
}

export function extractExplicitLegalStructure(deal) {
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

function isUsdMillionsObs(obs) {
  return isExplicitUsdMillions(obs);
}

export function summarizeInstrumentMeasure(instrumentEnv) {
  const amtMap = instrumentEnv?.records?.amountsByMeasure || {};
  const priorityOrder = [
    ["contractual_capacity", "Contractual Capacity", "Contractual Capacity"],
    ["commitment", "Commitment", "Facility Commitment"],
    ["issued_principal", "Issued Principal", "Issued Principal"],
    ["outstanding_principal", "Outstanding Principal", "Outstanding Principal"],
    ["cumulative_funded_or_issued", "Cumulative Funded / Issued", "Cumulative Funded / Issued"],
  ];
  for (const [key, shortLbl, fullLbl] of priorityOrder) {
    if (amtMap[key] && amtMap[key].length > 0) {
      const obs = amtMap[key][0];
      const dimOk = !obs.amountStatus || obs.amountStatus !== "known" ? true : isUsdMillionsObs(obs);
      const useExactCap =
        dimOk &&
        key === "contractual_capacity" &&
        (!obs.amountStatus || obs.amountStatus === "known") &&
        obs.value !== null &&
        obs.value !== undefined &&
        Number.isFinite(Number(obs.value));
      return {
        measure: key,
        measureLabel: shortLbl,
        fullMeasureLabel: fullLbl,
        formattedValue: !dimOk
          ? `Withheld (incompatible ${obs.currency || "missing currency"}/${obs.unit || "missing unit"})`
          : useExactCap
            ? fmtUsdMExact(obs.value)
            : formatMeasureAmount(obs),
        rawValueM: dimOk && typeof obs.value === "number" && Number.isFinite(obs.value) ? obs.value : null,
        observedOn: obs.observedOn || null,
        amountStatus: !dimOk ? "incompatible_dimension" : obs.amountStatus || "known",
      };
    }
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

export function deriveInstrumentDisplayTitle(ins, env) {
  const rawLabel = ins?.label || env?.records?.instrument?.label || ins?.instrumentId || "Instrument";
  const measureInfo = summarizeInstrumentMeasure(env);
  const stripped = rawLabel.replace(/\s*\(\$\s*[\d.,]+\s*[BMK][^)]*\)\s*$/i, "").trim();
  if (measureInfo.measure && measureInfo.amountStatus === "known" && measureInfo.rawValueM != null) {
    return `${stripped} (${measureInfo.formattedValue} ${measureInfo.fullMeasureLabel})`;
  }
  return stripped || rawLabel;
}

/**
 * Deterministic multi-instrument deal index.
 * Indexes EVERY primary financing instrument attached to each `dealId`,
 * separates shared governing agreements and support agreements from debt legs,
 * deduplicates by stable `instrumentId` (recording diagnostics on duplicate links),
 * and produces identical ordered collections regardless of input array order.
 */
export function indexInstrumentsByDeal(instruments, instrumentEnvelopes, knownDealIds = null) {
  const byDeal = new Map();
  const duplicateLinkDiagnostics = [];
  const unresolvedDealLinks = [];

  const ensureBucket = (dealId) => {
    if (!byDeal.has(dealId)) {
      byDeal.set(dealId, {
        dealId,
        financingLegs: [],
        sharedAgreements: [],
        supportAgreements: [],
        _seenIds: new Set(),
      });
    }
    return byDeal.get(dealId);
  };

  const sortInstrumentsDeterministic = (arr) =>
    [...arr].sort((a, b) => {
      const ra = FINANCING_KIND_SORT_ORDER[a.kind] ?? 50;
      const rb = FINANCING_KIND_SORT_ORDER[b.kind] ?? 50;
      return ra - rb || cmpStr(a.instrumentId, b.instrumentId);
    });

  // 1. Collect direct dealIds across all instruments
  for (const ins of instruments || []) {
    if (!ins || !ins.instrumentId) continue;
    const rawDealIds = Array.isArray(ins.dealIds) ? ins.dealIds : [];
    const seenOnThisIns = new Set();
    for (const did of rawDealIds) {
      if (!did) continue;
      if (seenOnThisIns.has(did)) {
        duplicateLinkDiagnostics.push({
          code: "duplicate_deal_link",
          dealId: did,
          instrumentId: ins.instrumentId,
          message: `Duplicate deal link '${did}' on instrument '${ins.instrumentId}' was deduplicated.`,
        });
        continue;
      }
      seenOnThisIns.add(did);

      if (knownDealIds && !knownDealIds.has(did)) {
        unresolvedDealLinks.push({
          code: "unresolved_deal_link",
          dealId: did,
          instrumentId: ins.instrumentId,
          message: `Instrument '${ins.instrumentId}' references deal '${did}', which is absent from the loaded Credit Tape.`,
        });
      }

      const bucket = ensureBucket(did);
      if (bucket._seenIds.has(ins.instrumentId)) {
        duplicateLinkDiagnostics.push({
          code: "duplicate_instrument_for_deal",
          dealId: did,
          instrumentId: ins.instrumentId,
          message: `Duplicate instrument entry '${ins.instrumentId}' on deal '${did}' was deduplicated.`,
        });
        continue;
      }
      bucket._seenIds.add(ins.instrumentId);

      const env = instrumentEnvelopes?.get(ins.instrumentId) || null;
      const entry = {
        instrument: ins,
        envelope: env,
        instrumentId: ins.instrumentId,
        kind: ins.kind || "facility",
      };

      if (SHARED_AGREEMENT_KINDS.has(ins.kind)) {
        bucket.sharedAgreements.push(entry);
      } else if (SUPPORT_AGREEMENT_KINDS.has(ins.kind) || ins.parentInstrumentId) {
        bucket.supportAgreements.push(entry);
      } else if (FINANCING_LEG_KINDS.has(ins.kind)) {
        bucket.financingLegs.push(entry);
      } else {
        bucket.supportAgreements.push(entry);
      }
    }
  }

  // 2. Attach related support agreements and shared agreements linked via parentInstrumentId or sharedAgreementIds
  const insById = new Map((instruments || []).map((i) => [i.instrumentId, i]));
  for (const bucket of byDeal.values()) {
    const legIds = new Set(bucket.financingLegs.map((l) => l.instrumentId));
    for (const ins of instruments || []) {
      if (!ins || !ins.instrumentId || bucket._seenIds.has(ins.instrumentId)) continue;
      if (ins.parentInstrumentId && legIds.has(ins.parentInstrumentId)) {
        bucket._seenIds.add(ins.instrumentId);
        const env = instrumentEnvelopes?.get(ins.instrumentId) || null;
        const entry = { instrument: ins, envelope: env, instrumentId: ins.instrumentId, kind: ins.kind || "support_agreement" };
        if (SHARED_AGREEMENT_KINDS.has(ins.kind)) bucket.sharedAgreements.push(entry);
        else bucket.supportAgreements.push(entry);
      }
    }
    for (const leg of bucket.financingLegs) {
      const sharedIds = Array.isArray(leg.instrument?.sharedAgreementIds) ? leg.instrument.sharedAgreementIds : [];
      for (const sid of sharedIds) {
        if (bucket._seenIds.has(sid)) continue;
        const sharedIns = insById.get(sid);
        if (!sharedIns) continue;
        bucket._seenIds.add(sid);
        bucket.sharedAgreements.push({
          instrument: sharedIns,
          envelope: instrumentEnvelopes?.get(sid) || null,
          instrumentId: sid,
          kind: sharedIns.kind || "common_terms",
        });
      }
    }

    bucket.financingLegs = sortInstrumentsDeterministic(bucket.financingLegs);
    bucket.sharedAgreements = sortInstrumentsDeterministic(bucket.sharedAgreements);
    bucket.supportAgreements = sortInstrumentsDeterministic(bucket.supportAgreements);
    delete bucket._seenIds;
  }

  return {
    byDeal,
    duplicateLinkDiagnostics,
    unresolvedDealLinks,
  };
}

/**
 * Describe support assertions generically from structured evidence (never hardcoding
 * CoreWeave's binary payment-guarantee vs. bad-acts assumption).
 */
export function describeSupportAssertions(supportRel, { isDirectParentDebt = false, parentLegalName = null } = {}) {
  if (isDirectParentDebt) {
    return {
      text: "Direct parent obligation (no separate parent guarantee)",
      statusLabel: null,
      state: "not_applicable",
      items: [],
    };
  }
  if (supportRel.status === "accepted" || supportRel.status === "proposed") {
    const revLabel = formatReviewStatusLabel(supportRel.status);
    const items = (supportRel.assertions || []).map((a) => {
      const actor = a.legalName || a.entityId || "Guarantor / Support Provider";
      const predLabel = formatPredicate(a.predicate);
      const scopeHint = a.scope?.shortLabel || a.scope?.covered || null;
      let label;
      if (a.predicate === "guarantees") {
        label = scopeHint ? `${actor} — ${predLabel}: ${scopeHint}` : `${actor} — Unconditional payment guarantee`;
      } else if (a.predicate === "provides_conditional_support_for") {
        label = scopeHint
          ? `${actor} — ${predLabel}: ${scopeHint}`
          : `${actor} — Conditional / limited credit support (subject to contractual triggers)`;
      } else {
        label = scopeHint ? `${actor} — ${predLabel}: ${scopeHint}` : `${actor} — ${predLabel}`;
      }
      return {
        assertionId: a.assertionId,
        actor,
        predicate: a.predicate,
        operativeStatus: a.operativeStatus,
        reviewStatus: a.reviewStatus,
        label,
      };
    });
    const text =
      items.length === 1
        ? items[0].label
        : `${items.length} scoped support / pledge assertions (${items.map((x) => `${x.actor}: ${formatPredicate(x.predicate)}`).join("; ")})`;
    return {
      text,
      statusLabel: revLabel,
      state: supportRel.status,
      items,
    };
  }
  if (supportRel.status === "rejected") {
    return {
      text: "Parent credit support assertion rejected (withheld)",
      statusLabel: "Rejected (withheld)",
      state: "rejected",
      items: [],
    };
  }
  if (supportRel.status === "unavailable") {
    return {
      text: "Unavailable (relationship graph offline)",
      statusLabel: "Unavailable",
      state: "unavailable",
      items: [],
    };
  }
  return {
    text: "No parent guarantee or credit support documented in current snapshot",
    statusLabel: "Absent from snapshot",
    state: "absent",
    items: [],
  };
}

/**
 * Resolve structured metadata for one Financing Tape transaction card, supporting
 * BOTH single-instrument and multi-instrument transactions (never dropping a 2nd leg).
 * Strictly consistent with Phase 3.0 assertion & observation states; zero percentage
 * tolerance on stale prose; zero hardcoded CoreWeave assumptions.
 */
export function buildFinancingCardMeta(deal, model, isTenantRole) {
  const dealBucket = model.dealInstrumentIndex?.byDeal?.get(deal.id) || null;
  const financingLegs = dealBucket?.financingLegs || [];
  const sharedAgreements = dealBucket?.sharedAgreements || [];
  const supportAgreements = dealBucket?.supportAgreements || [];

  // Identify primary parent entity of this issuer group (generic, derived from snapshot)
  const parentEntity =
    (model.memberEntities || []).find((e) => e.entityType === "corporation") ||
    model.memberEntities?.[0] ||
    null;
  const parentEntityId = parentEntity?.entityId || null;
  const parentLegalName = parentEntity?.legalName || model.display?.displayName || "Corporate Parent";

  const formattedPricing = formatDealPricing(deal);

  // Tenant / related counterparty financing — strictly uses explicit source-backed legalStructure
  if (isTenantRole) {
    const ls = extractExplicitLegalStructure(deal);
    const measureInfo = {
      measure: deal.instrument_type === "ddtl" || deal.instrument_type === "revolver" ? "commitment" : "issued_principal",
      fullMeasureLabel:
        deal.instrument_type === "ddtl" || deal.instrument_type === "revolver"
          ? "Facility Commitment"
          : "Issued Principal",
      formattedValue: deal.amountUsdM != null ? fmtUsdM(deal.amountUsdM) : "Undisclosed",
    };

    if (ls.status === "accepted" || ls.status === "proposed") {
      const revLabel = formatReviewStatusLabel(ls.reviewStatus);
      return {
        isTenantRole: true,
        multiLeg: false,
        legs: [],
        sharedAgreements: [],
        supportAgreements: [],
        title: `${ls.noteIssuer || "Counterparty Note Issuer (Unspecified)"} — ${deal.instrumentType || "Senior Secured Notes"}`,
        measureLabel: measureInfo.fullMeasureLabel,
        amountFormatted: measureInfo.formattedValue,
        drawnBalanceLabel: null,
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
      multiLeg: false,
      legs: [],
      sharedAgreements: [],
      supportAgreements: [],
      title: `Counterparty Project Financing (${deal.ticker || "Related"})`,
      measureLabel: measureInfo.fullMeasureLabel,
      amountFormatted: measureInfo.formattedValue,
      drawnBalanceLabel: null,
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

  // For multi-leg deals, compute the shared target reporting date across all legs' point-in-time balance observations
  const pointInTimeMeasures = ["outstanding_principal", "cumulative_funded_or_issued", "remaining_commitment", "escrow_restricted_proceeds"];
  let multiLegTargetReportingDate = null;
  if (financingLegs.length > 1) {
    const pitDates = [];
    for (const legEntry of financingLegs) {
      const amtMap = legEntry.envelope?.records?.amountsByMeasure || {};
      for (const m of pointInTimeMeasures) {
        for (const o of amtMap[m] || []) {
          if (o?.observedOn && /^\d{4}-\d{2}-\d{2}$/.test(String(o.observedOn))) {
            pitDates.push(String(o.observedOn));
          }
        }
      }
    }
    if (pitDates.length > 0) {
      pitDates.sort(cmpStr);
      multiLegTargetReportingDate = pitDates[pitDates.length - 1];
    }
  }

  // Helper to resolve one financing leg strictly from Phase 3.0 assertions & observations
  const resolveLeg = (legEntry) => {
    const ins = legEntry.instrument;
    const env = legEntry.envelope;
    const measureInfo = summarizeInstrumentMeasure(env);
    const borrowerRel = inspectAssertionState(model.snapshot, env, {
      predicates: ["borrower_under", "issuer_under"],
    });
    const supportRel = inspectAssertionState(model.snapshot, env, {
      entityId: parentEntityId,
      predicates: ["guarantees", "provides_conditional_support_for"],
    });

    const hasActiveBorrower = borrowerRel.status === "accepted" || borrowerRel.status === "proposed";
    const isDirectParentDebt = Boolean(
      hasActiveBorrower && parentEntityId && borrowerRel.assertion?.entityId === parentEntityId
    );

    let legalObligor;
    let legalObligorStatus = null;
    let parentCompany;
    if (hasActiveBorrower) {
      legalObligor = borrowerRel.assertion.legalName || borrowerRel.assertion.entityId;
      legalObligorStatus = formatReviewStatusLabel(borrowerRel.status);
      const roleNoun = borrowerRel.assertion?.predicate === "issuer_under" ? "issuer" : "borrower";
      parentCompany = isDirectParentDebt
        ? `${parentLegalName} (Direct Issuer)`
        : `${parentLegalName} (Parent — NOT the legal ${roleNoun})`;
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

    const supportDesc = describeSupportAssertions(supportRel, {
      isDirectParentDebt,
      parentLegalName,
    });

    const amtMap = env?.records?.amountsByMeasure || {};
    const isCommitment = measureInfo.measure === "commitment" || measureInfo.measure === "contractual_capacity";
    const allPrinObs = [
      ...(amtMap.outstanding_principal || []),
      ...(amtMap.drawn_balance || []),
      ...(amtMap.funded_par || []),
    ].filter((o) => o && o.amountStatus === "known");

    let drawnBalanceLabel = null;
    if (isCommitment) {
      if (multiLegTargetReportingDate) {
        const exactObs = allPrinObs.find((o) => String(o.observedOn || "") === multiLegTargetReportingDate) || null;
        if (exactObs) {
          if (!isUsdMillionsObs(exactObs)) {
            const curLbl = exactObs.currency || "missing currency";
            const unitLbl = exactObs.unit || "missing unit";
            drawnBalanceLabel = `Withheld for ${multiLegTargetReportingDate} (incompatible ${curLbl} / ${unitLbl} — not mixed into USD $M)`;
          } else {
            drawnBalanceLabel = `${fmtUsdMExact(exactObs.value)} (${exactObs.observedOn})`;
          }
        } else {
          const priorObs =
            allPrinObs
              .filter((o) => String(o.observedOn || "") < multiLegTargetReportingDate && isUsdMillionsObs(o))
              .sort((a, b) => cmpStr(b.observedOn, a.observedOn))[0] || null;
          drawnBalanceLabel = priorObs
            ? `Unavailable for ${multiLegTargetReportingDate} (prior only: ${fmtUsdMExact(priorObs.value)} on ${priorObs.observedOn} — not mixed)`
            : `Unavailable for ${multiLegTargetReportingDate}`;
        }
      } else {
        const knownPrincipalObs = allPrinObs[0] || null;
        drawnBalanceLabel = knownPrincipalObs
          ? !isUsdMillionsObs(knownPrincipalObs)
            ? `Withheld (incompatible ${knownPrincipalObs.currency || "missing currency"} / ${knownPrincipalObs.unit || "missing unit"})`
            : `${formatMeasureAmount(knownPrincipalObs)}${knownPrincipalObs.observedOn ? ` (${knownPrincipalObs.observedOn})` : ""}`
          : "Undisclosed in primary filing";
      }
    }

    // Derive leg pricing strictly from dated pricing observations when present (never stale static prose!)
    const spreadObs = amtMap.contractual_spread?.find((o) => o.amountStatus === "known") || null;
    const undrawnObs = amtMap.undrawn_fee_rate?.find((o) => o.amountStatus === "known") || null;
    const couponObs = amtMap.contractual_coupon?.find((o) => o.amountStatus === "known") || null;
    let legPricing;
    if (couponObs && couponObs.value != null) {
      const pct = `${Number(couponObs.value).toFixed(2)}% Fixed`;
      const baseNote = ins.pricingSummary || env?.records?.instrument?.pricingSummary || "";
      const qual = baseNote && !/\d+\.\d+%/.test(baseNote) ? ` (${baseNote.replace(/^Fixed coupon\s*/i, "").trim()})` : "";
      legPricing = `${pct}${qual}`;
    } else if (spreadObs && spreadObs.value != null) {
      const sp = `${spreadObs.benchmark || "Term SOFR"} + ${Math.round(Number(spreadObs.value))} bps`;
      const uf = undrawnObs && undrawnObs.value != null ? ` (${Number(undrawnObs.value).toFixed(2)}% p.a. undrawn fee)` : "";
      const grid = spreadObs.ratingGrid ? `; rating grid ${spreadObs.ratingGrid}` : "";
      legPricing = `${sp}${uf}${grid}`;
    } else {
      legPricing =
        ins.pricingSummary ||
        env?.records?.instrument?.pricingSummary ||
        (financingLegs.length === 1 ? formattedPricing : "See instrument terms");
    }
    const legMaturity =
      ins.maturitySummary ||
      env?.records?.instrument?.maturitySummary ||
      deal.maturityDate ||
      "—";

    return {
      instrumentId: ins.instrumentId,
      kind: ins.kind,
      kindLabel: formatInstrumentKind(ins.kind),
      title: deriveInstrumentDisplayTitle(ins, env),
      measureInfo,
      drawnBalanceLabel,
      borrowerRel,
      supportRel,
      hasActiveBorrower,
      isDirectParentDebt,
      legalObligor,
      legalObligorStatus,
      parentCompany,
      supportDesc,
      pricing: legPricing,
      hasObservationPricing: Boolean(couponObs || spreadObs),
      maturity: legMaturity,
      amountsByMeasure: amtMap,
      reviewStatusState: borrowerRel.status,
    };
  };

  const resolvedLegs = financingLegs.map(resolveLeg);

  // Multi-leg transaction (e.g. IREN Hardware 3 DDTL + USPP Notes, or synthetic 2-leg deal)
  if (resolvedLegs.length > 1) {
    const allSameKnownMeasure =
      resolvedLegs.every((l) => l.measureInfo.amountStatus === "known" && l.measureInfo.rawValueM != null) &&
      new Set(resolvedLegs.map((l) => l.measureInfo.measure)).size === 1;
    const combinedValM = allSameKnownMeasure
      ? resolvedLegs.reduce((acc, l) => acc + l.measureInfo.rawValueM, 0)
      : null;
    const primaryMeasureLabel = allSameKnownMeasure
      ? resolvedLegs[0].measureInfo.fullMeasureLabel
      : "Multi-Leg Package";
    const amountFormatted =
      combinedValM != null
        ? fmtUsdMExact(combinedValM)
        : deal.amountUsdM != null
          ? `${fmtUsdMExact(deal.amountUsdM)} (Initial Filing)`
          : "See legs below";

    const reviewStates = new Set(resolvedLegs.map((l) => l.reviewStatusState));
    const reviewStatusState =
      reviewStates.size === 1
        ? resolvedLegs[0].reviewStatusState
        : reviewStates.has("rejected")
          ? "rejected"
          : reviewStates.has("proposed")
            ? "proposed"
            : "absent";
    const reviewStatusLabel = `Legal roles (${resolvedLegs.length} legs): ${formatReviewStatusLabel(reviewStatusState)}`;

    const uniqueObligors = Array.from(new Set(resolvedLegs.map((l) => l.legalObligor)));
    const amountChanged = Boolean(
      combinedValM != null && deal.amountUsdM != null && Math.abs(combinedValM - Number(deal.amountUsdM)) > 0.001
    );

    const historicalAmountNote = amountChanged
      ? `Historical Rounded vs. Executed Precision (${deal.date || "initial filing"}): Initial Form ${deal.formType || "8-K"} disclosed rounded ${fmtUsdMExact(deal.amountUsdM)} package; subsequently filed executed agreements establish ${fmtUsdMExact(combinedValM)} exact contractual capacity (precision refinement, not an upsizing).`
      : null;

    const multiLegPricing = resolvedLegs.some((l) => l.hasObservationPricing)
      ? resolvedLegs.map((l) => `${l.kindLabel}: ${l.pricing}`).join(" · ")
      : formattedPricing;

    const structuredFacts = [
      ["Financing Structure", `${resolvedLegs.length} distinct debt instruments (${resolvedLegs.map((l) => l.kindLabel).join(" + ")})`],
      ["Legal Obligor(s)", uniqueObligors.join(" · ")],
      ["Parent Company", resolvedLegs[0].parentCompany],
      ["Shared Governing Agreements", sharedAgreements.length > 0 ? sharedAgreements.map((s) => model.names.instruments.get(s.instrumentId) || s.instrument.label).join("; ") : "None linked"],
      ["Pricing (Sourced per Leg)", multiLegPricing],
      ["Maturity", deal.maturityDate],
      ["Collateral", deal.collateralType],
    ];
    if (deal.tenant_name) {
      structuredFacts.push(["Commercial Customer / Tenant", deal.tenant_name]);
    }

    return {
      isTenantRole: false,
      multiLeg: true,
      legs: resolvedLegs,
      sharedAgreements,
      supportAgreements,
      title: `${deal.issuer || model.display?.displayName} — ${resolvedLegs.length}-Leg Financing Package (${amountFormatted})`,
      measureLabel: primaryMeasureLabel,
      amountFormatted,
      drawnBalanceLabel: null,
      formattedPricing: multiLegPricing,
      reviewStatusLabel,
      reviewStatusState,
      structuredFacts,
      summaryText: `${amountFormatted} ${primaryMeasureLabel} across ${resolvedLegs.length} distinct financing instruments. Inspect each leg individually below for its obligor, terms, balances, and scoped credit support.`,
      historicalAmountNote,
      contractTailText: null,
      extraSources: [],
    };
  }

  // Single-leg or unlinked financing deal
  const singleLeg = resolvedLegs.length === 1 ? resolvedLegs[0] : null;
  const measureInfo = singleLeg
    ? singleLeg.measureInfo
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

  const hasActiveBorrower = singleLeg ? singleLeg.hasActiveBorrower : false;
  const isDirectParentDebt = singleLeg ? singleLeg.isDirectParentDebt : false;
  const legalObligor = singleLeg
    ? singleLeg.legalObligor
    : model.snapshot
      ? "Not evidenced in current relationship snapshot"
      : "Unavailable (relationship graph offline)";
  const legalObligorStatus = singleLeg
    ? singleLeg.legalObligorStatus
    : model.snapshot
      ? "Absent from snapshot"
      : "Unavailable";
  const parentCompany = singleLeg
    ? singleLeg.parentCompany
    : model.snapshot
      ? "Parent relationship not evidenced in current snapshot"
      : "Unavailable (relationship graph offline)";
  const supportDesc = singleLeg
    ? singleLeg.supportDesc
    : describeSupportAssertions({ status: model.snapshot ? "absent" : "unavailable", assertions: [] }, { parentLegalName });
  const drawnBalanceLabel = singleLeg
    ? singleLeg.drawnBalanceLabel
    : measureInfo.measure === "commitment"
      ? "Undisclosed in primary filing"
      : null;

  // Exact zero-percentage-tolerance check for stale amounts in descriptive prose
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
    (!isDirectParentDebt &&
      (supportDesc.state === "absent" || supportDesc.state === "rejected" || supportDesc.state === "unavailable"));

  let summaryText = null;
  let historicalAmountNote = null;
  if (legalStateRestricted || amountChanged || summaryHasStaleAmount) {
    summaryText = `${measureInfo.formattedValue} ${measureInfo.fullMeasureLabel}${measureInfo.observedOn ? ` (observed ${measureInfo.observedOn})` : ""} · ${deal.instrumentType || "Financing"} · ${deal.collateralType || "Collateral per filing"}.`;
    if (amountChanged && !legalStateRestricted) {
      historicalAmountNote = `Dated historical filing observation (${deal.date || "initial filing"}): Initial Form ${deal.formType || "8-K"} reported ${fmtUsdM(deal.amountUsdM)}; current snapshot observation (${measureInfo.observedOn || "updated"}) is ${measureInfo.formattedValue}.`;
    }
  } else {
    summaryText = deal.collateralSummary || null;
  }

  const contractTailText =
    deal.contractTail && deal.contractTail.tailExposure
      ? `${deal.contractTail.tailExposure} · Parent support: ${supportDesc.text}${supportDesc.statusLabel ? ` (${supportDesc.statusLabel})` : ""}`
      : null;

  const title = singleLeg
    ? singleLeg.title
    : `${deal.instrumentType || "Financing"} (${measureInfo.formattedValue} ${measureInfo.fullMeasureLabel})`;

  const structuredFacts = [
    ["Legal Borrower / Direct Issuer", legalObligor],
    ["Parent Company", parentCompany],
    [
      "Guarantor / Credit Support",
      supportDesc.statusLabel ? `${supportDesc.text} (${supportDesc.statusLabel})` : supportDesc.text,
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
    multiLeg: false,
    legs: resolvedLegs,
    sharedAgreements,
    supportAgreements,
    title,
    measureLabel: measureInfo.fullMeasureLabel,
    amountFormatted: measureInfo.formattedValue,
    drawnBalanceLabel,
    formattedPricing,
    reviewStatusLabel: legalObligorStatus ? `Legal role: ${legalObligorStatus}` : null,
    reviewStatusState: singleLeg ? singleLeg.reviewStatusState : model.snapshot ? "absent" : "unavailable",
    structuredFacts,
    summaryText,
    historicalAmountNote,
    contractTailText,
    extraSources: [],
  };
}

/**
 * Validate URL / navigation params against the resolved issuer model.
 * Never silently falls back to another issuer or silently drops invalid selections —
 * returns explicit `selectionWarning` when an unknown or incompatible entity,
 * instrument, deal, tab, or position is requested.
 */
export function validateDossierSelection(model, params = {}) {
  const tabs = model.dossierConfig?.tabs || [];
  const validTabIds = new Set(tabs.map((t) => t.id));
  const defaultTab = model.dossierConfig?.defaultTab || tabs[0]?.id || "structure";
  const reqTab = String(params.tab || "").trim().toLowerCase();
  const warnings = [];

  let tab = defaultTab;
  if (reqTab) {
    if (validTabIds.has(reqTab)) {
      tab = reqTab;
    } else {
      warnings.push({
        code: "invalid_tab",
        requested: reqTab,
        message: `Section "${reqTab}" is not available on the ${model.display.displayName} dossier.`,
      });
    }
  }

  let scopeKind = "entity";
  let scopeId = model.memberEntities[0]?.entityId || "";
  if (params.instrument) {
    if (model.instrumentEnvelopes.has(params.instrument)) {
      scopeKind = "instrument";
      scopeId = params.instrument;
    } else {
      warnings.push({
        code: "unavailable_instrument",
        requested: params.instrument,
        message: `Instrument "${params.instrument}" is not part of the ${model.display.displayName} dossier in the ${model.asOf} snapshot.`,
      });
    }
  } else if (params.entity) {
    if (model.entityEnvelopes.has(params.entity)) {
      scopeKind = "entity";
      scopeId = params.entity;
    } else {
      warnings.push({
        code: "unavailable_entity",
        requested: params.entity,
        message: `Legal entity "${params.entity}" is not part of the ${model.display.displayName} dossier in the ${model.asOf} snapshot.`,
      });
    }
  }

  let dealId = null;
  if (params.deal) {
    const knownDeals = new Set([
      ...(model.credit.directBorrowerDeals || []).map((x) => x.deal.id),
      ...(model.credit.tenantRelatedDeals || []).map((x) => x.deal.id),
    ]);
    if (knownDeals.has(params.deal)) {
      dealId = params.deal;
    } else {
      warnings.push({
        code: "unavailable_deal",
        requested: params.deal,
        message: `Transaction "${params.deal}" is not linked to the ${model.display.displayName} dossier.`,
      });
    }
  }

  let posKey = null;
  if (params.pos) {
    const hasPos = (model.bdc.scopedPositions || []).some((p) => p.record.positionKey === params.pos);
    if (hasPos) {
      posKey = params.pos;
    } else {
      warnings.push({
        code: "unavailable_position",
        requested: params.pos,
        message: `Position "${params.pos}" is not part of the ${model.display.displayName} dossier.`,
      });
    }
  }

  return {
    tab,
    scopeKind,
    scopeId,
    dealId,
    tranche: params.tranche ? String(params.tranche).trim() : null,
    cohort: params.cohort ? String(params.cohort).trim() : "ALL",
    posKey,
    warnings,
    hasUnavailableSelection: warnings.length > 0,
  };
}

/**
 * Pure, DOM-free shared dossier view-model builder.
 */
export function buildIssuerDossierModel(groupId, data = {}, opts = {}) {
  const cleanId = String(groupId || "").trim().toLowerCase();
  const display = getIssuerDisplayConfig(cleanId);
  const dossierConfig = resolveIssuerDossierConfig(cleanId, display, opts.dossierConfig || null);
  const datasetHealth = buildDatasetHealth(data, opts);
  const snapshot = datasetHealth.entityRelationships.available ? data.entityRelationships : null;

  if (!snapshot) {
    return {
      status: "unavailable",
      groupId: cleanId,
      display,
      dossierConfig,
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
      dossierConfig,
      datasetHealth,
      error: grpEnv.error,
      envelope: grpEnv,
    };
  }

  // Fallback display name to snapshot group displayName if group isn't in js/issuers.js (e.g., temporary test-only issuer)
  if (!display.canonical && grpEnv.records?.group?.displayName) {
    display.displayName = grpEnv.records.group.displayName;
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

  const registerInstrument = (insObj) => {
    if (!insObj || !insObj.instrumentId || seenInsIds.has(insObj.instrumentId)) return null;
    seenInsIds.add(insObj.instrumentId);
    const env = instrumentContext(snapshot, insObj.instrumentId, selectorOpts);
    instrumentEnvelopes.set(insObj.instrumentId, env);
    const fullIns = env.records?.instrument || insObj;
    const normalized = {
      ...insObj,
      instrumentId: insObj.instrumentId,
      kind: fullIns.kind || insObj.kind,
      label: fullIns.label || insObj.label,
      parentInstrumentId: fullIns.parentInstrumentId || insObj.parentInstrumentId || null,
      sharedAgreementIds: fullIns.sharedAgreementIds || insObj.sharedAgreementIds || [],
      pricingSummary: fullIns.pricingSummary || insObj.pricingSummary || null,
      maturitySummary: fullIns.maturitySummary || insObj.maturitySummary || null,
      dealIds: fullIns.dealIds || insObj.dealIds || [],
      modelProfileIds: fullIns.modelProfileIds || insObj.modelProfileIds || [],
      matchedVia: insObj.matchedVia || [],
      hasPendingReviewAssertions: (env.pendingReview || []).length > 0,
    };
    instruments.push(normalized);
    return env;
  };

  for (const ins of primaryInstruments) {
    const env = registerInstrument(ins);
    if (!env) continue;
    for (const child of env.records?.childInstruments || []) {
      if (!child || !child.instrumentId || seenInsIds.has(child.instrumentId)) continue;
      registerInstrument({
        ...child,
        parentInstrumentId: child.parentInstrumentId || ins.instrumentId,
      });
    }
    const fullIns = env.records?.instrument;
    for (const sharedId of fullIns?.sharedAgreementIds || []) {
      if (!sharedId || seenInsIds.has(sharedId)) continue;
      const sharedRaw = (snapshot.instruments || []).find((x) => x.instrumentId === sharedId);
      if (sharedRaw) registerInstrument(sharedRaw);
    }
  }

  // Deterministic ordering of instruments (independent of input array order)
  instruments.sort((a, b) => {
    const ra = FINANCING_KIND_SORT_ORDER[a.kind] ?? 50;
    const rb = FINANCING_KIND_SORT_ORDER[b.kind] ?? 50;
    return ra - rb || cmpStr(a.instrumentId, b.instrumentId);
  });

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

  // Group-level review & confirmation summary (exact 3-way disjoint reconciliation: entity + instrument-link + third-party = total!)
  const memberEntityIdSet = new Set(memberEntities.map((e) => e.entityId));
  const rawAsrById = new Map();
  for (const a of snapshot.assertions || []) {
    if (a.assertionId) rawAsrById.set(a.assertionId, a);
  }
  const seenAcceptedAsr = new Set();
  const seenPendingIds = new Set();
  for (const env of instrumentEnvelopes.values()) {
    const pbr = env.records?.partiesByRole || {};
    for (const list of Object.values(pbr)) {
      for (const item of list || []) {
        if (item.assertionId) seenAcceptedAsr.add(item.assertionId);
      }
    }
    for (const item of env.pendingReview || []) {
      if (item.assertionId) seenPendingIds.add(item.assertionId);
    }
  }
  const grpPendingIds = new Set();
  for (const item of grpEnv.pendingReview || []) {
    if (item.assertionId) {
      grpPendingIds.add(item.assertionId);
      seenPendingIds.add(item.assertionId);
    }
  }
  let pendingEntityRoleCount = 0;
  let pendingInstrumentLinkCount = 0;
  let pendingThirdPartyRoleCount = 0;
  for (const aid of seenPendingIds) {
    const raw = rawAsrById.get(aid);
    const st = raw?.subject?.type;
    const sid = raw?.subject?.id;
    const ot = raw?.object?.type;
    const oid = raw?.object?.id;
    if (
      grpPendingIds.has(aid) ||
      (st === "entity" && memberEntityIdSet.has(sid)) ||
      (ot === "entity" && memberEntityIdSet.has(oid))
    ) {
      pendingEntityRoleCount += 1;
    } else if (st === "instrument") {
      pendingInstrumentLinkCount += 1;
    } else {
      pendingThirdPartyRoleCount += 1;
    }
  }
  const acceptedLegalRoleCount = seenAcceptedAsr.size;
  const pendingLegalRoleCount = seenPendingIds.size;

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
    const cCmp = cmpStr(a.record.cohort, b.record.cohort);
    if (cCmp !== 0) return cCmp;
    return cmpStr(a.record.holderFund, b.record.holderFund) || cmpStr(a.record.sourcePositionId, b.record.sourcePositionId);
  });

  const activeKnownBy = grpEnv.knownBy || null;

  const searchQuery = display.displayName || cleanId;
  const parsedIssuer = parseSearchQuery(searchQuery);
  const bdcFeedCutoff = data.bdcPrivateCredit?.asOf || "2026-09-30";
  const outOfPilotBdcPositions =
    bdcAvailable && dossierConfig.showBdcTab !== false
      ? bdcRawPositions
          .filter((p) => {
            if (scopedBdcSourceIds.has(p.id)) return false;
            if (!isIsoOnOrBefore(p.filedDate || p.period || bdcFeedCutoff, activeKnownBy)) return false;
            return matchesSearch([p.borrower, p.tranche, p.spv], parsedIssuer);
          })
          .sort((a, b) => cmpStr(a.tranche, b.tranche) || cmpStr(a.fund, b.fund))
      : [];

  // Analytical cohort summaries from Phase 2.5 Stress Radar + BDC trancheSummary (strictly gated by activeKnownBy)
  const stressAvailable = datasetHealth.stressRadar.available;
  const stressMethodology =
    stressAvailable && Array.isArray(data.stressRadar.methodologyResults)
      ? data.stressRadar.methodologyResults.filter((m) =>
          isIsoOnOrBefore(m?.availableOn || m?.latestFiledDate || m?.asOf, activeKnownBy)
        )
      : [];
  const publishedBdcCohorts = stressMethodology.filter(
    (m) =>
      m &&
      m.ruleId === "bdc_population_v1" &&
      matchesSearch([m.borrower, m.tranche, m.trancheLabel], parsedIssuer)
  );
  const bdcTrancheSummaries =
    bdcAvailable && Array.isArray(data.bdcPrivateCredit.trancheSummary) && isIsoOnOrBefore(bdcFeedCutoff, activeKnownBy)
      ? data.bdcPrivateCredit.trancheSummary.filter((t) =>
          matchesSearch([t.borrower, t.tranche, t.trancheLabel], parsedIssuer)
        )
      : [];

  // Financing Deals (Credit Tape) — strictly separated into Direct Borrower/Issuer vs. Tenant/Related & gated by knownBy
  const creditAvailable = datasetHealth.creditDeals.available;
  const allRawCreditDeals = creditAvailable ? data.creditDeals.deals : [];
  const rawDealDateById = new Map();
  for (const d of allRawCreditDeals) {
    if (d && d.id && d.date) rawDealDateById.set(d.id, String(d.date));
  }
  const creditDeals = allRawCreditDeals.filter((d) => d && isIsoOnOrBefore(d.date, activeKnownBy));
  const directBorrowerDeals = [];
  const tenantRelatedDeals = [];
  const seenDealIds = new Set();

  // Also include deals explicitly referenced by this group's instruments (supports temporary test-only issuers not in js/issuers.js!)
  const explicitGroupDealIds = new Set();
  for (const ins of instruments) {
    for (const did of ins.dealIds || []) explicitGroupDealIds.add(did);
  }

  for (const d of creditDeals) {
    if (!d || (d.id && seenDealIds.has(d.id))) continue;
    const match = classifyCreditDealMatch(d, parsedIssuer);
    const isExplicitlyLinked = Boolean(d.id && explicitGroupDealIds.has(d.id));
    if (!match && !isExplicitlyLinked) continue;
    if (d.id) seenDealIds.add(d.id);
    if (isExplicitlyLinked || (match && match.role === "borrower")) {
      directBorrowerDeals.push({
        deal: d,
        match: match || { matched: true, role: "borrower", roleLabel: "Borrower / Obligor", issuerName: display.displayName },
      });
    } else if (match && (match.role === "tenant" || match.role === "backstop")) {
      tenantRelatedDeals.push({ deal: d, match });
    }
  }
  directBorrowerDeals.sort((a, b) => cmpStr(b.deal.date, a.deal.date) || cmpStr(a.deal.id, b.deal.id));
  tenantRelatedDeals.sort((a, b) => cmpStr(b.deal.date, a.deal.date) || cmpStr(a.deal.id, b.deal.id));

  const knownCreditDealIds = creditAvailable ? new Set(creditDeals.map((d) => d.id).filter(Boolean)) : null;
  const dealInstrumentIndex = indexInstrumentsByDeal(instruments, instrumentEnvelopes, knownCreditDealIds);

  // Build docket earliest-event map for point-in-time gating of regulatory deadlines & catalysts
  const docketEarliestDate = new Map();
  for (const ev of Array.isArray(data.events) ? data.events : []) {
    if (!ev?.docketId || !ev?.date) continue;
    const prev = docketEarliestDate.get(ev.docketId);
    if (!prev || String(ev.date) < prev) docketEarliestDate.set(ev.docketId, String(ev.date));
  }

  // Stress Radar signals — strictly gated by knownBy (including ALL constituent deal disclosure dates!)
  const allSignals = stressAvailable ? data.stressRadar.signals : [];
  const stressSignals = dedupeRecordsById(
    allSignals.filter(
      (s) =>
        isStressSignalEligibleAtKnownBy(s, activeKnownBy, rawDealDateById, docketEarliestDate) &&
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

  // Insurer Schedule D (NAIC statutory scope, gated by knownBy)
  const insAvailable = datasetHealth.insurerScheduleD.available;
  const insEligible = insAvailable && isIsoOnOrBefore(data.insurerScheduleD.asOfDate || "2026-09-30", activeKnownBy);
  const insPositions =
    insEligible && dossierConfig.showInsurerSection !== false
      ? data.insurerScheduleD.positions.filter((p) =>
          matchesSearch([p.description, p.insurer, p.bucketLabel, p.cusip], parsedIssuer)
        )
      : [];
  const insMigrations =
    insEligible && dossierConfig.showInsurerSection !== false && Array.isArray(data.insurerScheduleD.migrationWatch)
      ? data.insurerScheduleD.migrationWatch.filter((m) =>
          matchesSearch([m.issuer, m.insurer, m.deltaNote], parsedIssuer)
        )
      : [];

  // SEC Deadlines (gated by knownBy via availableOn / filedDate / earliest docket event date)
  const dlAvailable = datasetHealth.deadlines.available;
  const deadlines = dlAvailable
    ? dedupeRecordsById(
        data.deadlines.filter((dl) => {
          const discDt = dl.availableOn || dl.filedDate || (dl.docketId ? docketEarliestDate.get(dl.docketId) : null);
          if (discDt && !isIsoOnOrBefore(discDt, activeKnownBy)) return false;
          return matchesSearch([dl.title, dl.notes, dl.agency, dl.docketId], parsedIssuer);
        })
      ).sort((a, b) => cmpStr(a.date, b.date))
    : [];

  // Research reports, memos & briefs (strictly gated by knownBy publication date!)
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
      ].filter(
        (r) =>
          isIsoOnOrBefore(r.publishedDate || r.date, activeKnownBy) &&
          matchesSearch([r.title, r.subtitle, r.summary, r.category, r.number], parsedIssuer)
      )
    : [];

  const briefsAvailable = datasetHealth.briefs.available;
  const briefs = briefsAvailable
    ? data.briefs.briefs
        .filter(
          (b) =>
            isIsoOnOrBefore(b.publishedDate || b.date, activeKnownBy) &&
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
  const modelLinks = (snapshot.modelProfileCrosswalk || []).filter(
    (mp) =>
      instrumentEnvelopes.has(mp.instrumentId) ||
      (Array.isArray(mp.instrumentIds) && mp.instrumentIds.some((iid) => instrumentEnvelopes.has(iid)))
  );

  const unavailableDatasets = Object.values(datasetHealth)
    .filter((d) => !d.available)
    .map((d) => d.label);

  return {
    status: grpEnv.status,
    groupId: cleanId,
    display,
    dossierConfig,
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
    dealInstrumentIndex,
    reviewSummary: {
      acceptedLegalRoles: acceptedLegalRoleCount,
      pendingLegalRoles: pendingLegalRoleCount,
      pendingEntityRoles: pendingEntityRoleCount,
      pendingInstrumentLinks: pendingInstrumentLinkCount,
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
}

export { entityRoles, explain, instrumentContext };
