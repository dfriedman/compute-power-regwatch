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
 * - Proposed assertions and candidate BDC mappings (`reviewStatus: "proposed"`) are
 *   strictly separated under Pending Editorial Review and never presented as confirmed
 *   affirmative legal claims; accepted items automatically render in confirmed tables.
 * - Analytical BDC cohort metrics (`bdc_population_v1`) are strictly separated from
 *   legal facility attribution.
 * - Model profile links (`crwv_ddtl_55`, `crwv_ddtl_45`) are navigation-only and never
 *   create legal edges or represent actual cash flows.
 * - Strictly XSS-safe DOM (createElement / createElementNS / textContent only; zero innerHTML).
 */

import {
  entityRoles,
  explain,
  groupContext,
  instrumentContext,
  positionResolution,
} from "./entity_relationships.js?v=20261231b";
import { matchesSearch } from "./filters.js?v=20261231b";
import {
  ISSUER_REGISTRY,
  classifyCreditDealMatch,
  dedupeRecordsById,
  parseSearchQuery,
} from "./issuers.js?v=20261231b";
import { getPublicResearchMemos, getPublicResearchReports } from "./research_ui.js?v=20261231b";
import { createShareButton } from "./share.js?v=20261231b";
import { isWatched, toggleWatchItem } from "./watchlist.js?v=20261231b";
import { fmtUsdM } from "./overview_ui.js?v=20261231b";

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
  guarantees: "Guarantees (Unconditional)",
  provides_conditional_support_for: "Conditional / Limited Support",
  pledges_collateral_for: "Pledges Collateral",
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

function safeHref(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s.startsWith("#") || /^https?:\/\//i.test(s)) return s;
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

function makeHashLink(href, label, className = "btn btn-outline btn-sm") {
  const safe = safeHref(href);
  const a = el("a", className, label);
  a.href = safe || "#overview";
  return a;
}

function formatMeasureAmount(obs) {
  if (!obs) return "—";
  if (obs.amountStatus && obs.amountStatus !== "known") {
    return obs.amountStatus.replace(/_/g, " ");
  }
  if (obs.value === null || obs.value === undefined || !Number.isFinite(Number(obs.value))) {
    return "Undisclosed (null)";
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
  return String(cap).replace(/_/g, " ");
}

function formatOperativeStatus(op) {
  const map = {
    in_force: "In force",
    pending_conditions: "Pending trigger conditions",
    terminated: "Terminated",
    unknown: "Historical snapshot only",
  };
  return map[op] || String(op || "—").replace(/_/g, " ");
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
 * Pure, DOM-free dossier view-model builder.
 * Exercises the exact Phase 3.0 selectors (`groupContext`, `entityRoles`,
 * `instrumentContext`, `positionResolution`, `explain`) and joins live Phase 2.5
 * datasets with strict scope isolation and zero consolidated debt figures.
 */
export function buildIssuerDossierModel(groupId, data = {}, opts = {}) {
  const cleanId = String(groupId || "").trim().toLowerCase();
  const snapshot = data.entityRelationships || null;
  const display = getIssuerDisplayConfig(cleanId);

  if (!snapshot) {
    return {
      status: "unavailable",
      groupId: cleanId,
      display,
      error: {
        code: "snapshot_unavailable",
        message: "Entity relationships snapshot (data/entity_relationships.json) is not loaded.",
      },
    };
  }

  const grpEnv = groupContext(snapshot, cleanId, opts);
  if (grpEnv.status === "error") {
    return {
      status: "error",
      groupId: cleanId,
      display,
      error: grpEnv.error,
      envelope: grpEnv,
    };
  }

  const memberEntities = grpEnv.records?.memberEntities || [];
  const primaryInstruments = grpEnv.records?.instruments || [];

  // Query each member entity and instrument strictly through Phase 3.0 selectors
  const entityEnvelopes = new Map();
  for (const ent of memberEntities) {
    entityEnvelopes.set(ent.entityId, entityRoles(snapshot, ent.entityId, opts));
  }

  const instrumentEnvelopes = new Map();
  const instruments = [];
  const seenInsIds = new Set();
  for (const ins of primaryInstruments) {
    const env = instrumentContext(snapshot, ins.instrumentId, opts);
    instrumentEnvelopes.set(ins.instrumentId, env);
    if (!seenInsIds.has(ins.instrumentId)) {
      seenInsIds.add(ins.instrumentId);
      instruments.push(ins);
    }
    for (const child of env.records?.childInstruments || []) {
      if (!child || !child.instrumentId || seenInsIds.has(child.instrumentId)) continue;
      seenInsIds.add(child.instrumentId);
      const childEnv = instrumentContext(snapshot, child.instrumentId, opts);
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

  // Group-level review & confirmation summary (never conflates proposed with accepted)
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

  const bdcRawPositions = Array.isArray(data.bdcPrivateCredit?.positions) ? data.bdcPrivateCredit.positions : [];
  const bdcById = new Map(bdcRawPositions.map((p) => [p.id, p]));

  const positionResolutions = [];
  const scopedBdcSourceIds = new Set();
  let confirmedBdcCount = 0;
  let pendingBdcCandidateCount = 0;
  let unresolvedBdcCount = 0;
  let conflictBdcCount = 0;

  for (const mp of allGroupMappings) {
    const pEnv = positionResolution(snapshot, mp.positionKey, opts);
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
    return String(a.record.holderFund || "").localeCompare(String(b.record.holderFund || "")) ||
      String(a.record.sourcePositionId || "").localeCompare(String(b.record.sourcePositionId || ""));
  });

  // Out-of-pilot CoreWeave BDC rows (e.g., CCAC_II, CRWV_UNSEC_2032) stay explicitly labeled outside Phase 3.0 pilot
  const searchQuery = display.displayName || cleanId;
  const parsedIssuer = parseSearchQuery(searchQuery);
  const outOfPilotBdcPositions = bdcRawPositions
    .filter((p) => {
      if (scopedBdcSourceIds.has(p.id)) return false;
      return matchesSearch([p.borrower, p.tranche, p.spv], parsedIssuer);
    })
    .sort((a, b) => String(a.tranche || "").localeCompare(String(b.tranche || "")) || String(a.fund || "").localeCompare(String(b.fund || "")));

  // Analytical cohort summaries from Phase 2.5 Stress Radar (`bdc_population_v1`) + BDC trancheSummary
  const stressMethodology = Array.isArray(data.stressRadar?.methodologyResults)
    ? data.stressRadar.methodologyResults
    : [];
  const publishedBdcCohorts = stressMethodology.filter(
    (m) =>
      m &&
      m.ruleId === "bdc_population_v1" &&
      matchesSearch([m.borrower, m.tranche, m.trancheLabel], parsedIssuer)
  );
  const bdcTrancheSummaries = Array.isArray(data.bdcPrivateCredit?.trancheSummary)
    ? data.bdcPrivateCredit.trancheSummary.filter((t) => matchesSearch([t.borrower, t.tranche, t.trancheLabel], parsedIssuer))
    : [];

  // Financing Deals (Credit Tape) — strictly separated into Direct Borrower/Issuer vs. Tenant/Related
  const creditDeals = Array.isArray(data.creditDeals?.deals) ? data.creditDeals.deals : [];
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

  // Stress Radar signals
  const allSignals = Array.isArray(data.stressRadar?.signals) ? data.stressRadar.signals : [];
  const stressSignals = dedupeRecordsById(
    allSignals.filter((s) =>
      matchesSearch(
        [s.id, s.issuer, s.ticker, s.headline, s.detail, s.targetRef?.tranche, s.targetRef?.borrower],
        parsedIssuer
      )
    )
  ).sort((a, b) => (a.severity === "elevated" ? 0 : 1) - (b.severity === "elevated" ? 0 : 1));

  // Insurer Schedule D (NAIC statutory scope — separate from Phase 3.0 SEC credit-agreement graph)
  const insPositions = Array.isArray(data.insurerScheduleD?.positions)
    ? data.insurerScheduleD.positions.filter((p) =>
        matchesSearch([p.description, p.insurer, p.bucketLabel, p.cusip], parsedIssuer)
      )
    : [];
  const insMigrations = Array.isArray(data.insurerScheduleD?.migrationWatch)
    ? data.insurerScheduleD.migrationWatch.filter((m) =>
        matchesSearch([m.issuer, m.insurer, m.deltaNote], parsedIssuer)
      )
    : [];

  // SEC Deadlines
  const allDeadlines = Array.isArray(data.deadlines) ? data.deadlines : [];
  const deadlines = dedupeRecordsById(
    allDeadlines.filter((dl) => matchesSearch([dl.title, dl.notes, dl.agency, dl.docketId], parsedIssuer))
  ).sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));

  // Research reports, memos & briefs
  const researchItems = [
    ...getPublicResearchReports(data.research).map((r) => ({ ...r, kind: "Report" })),
    ...getPublicResearchMemos(data.research).map((m) => ({ ...m, kind: "Scenario Memo" })),
  ].filter((r) => matchesSearch([r.title, r.subtitle, r.summary, r.category, r.number], parsedIssuer));

  const briefs = (Array.isArray(data.briefs?.briefs) ? data.briefs.briefs : []).filter((b) =>
    matchesSearch([b.title, b.summary, ...(b.highlights || [])], parsedIssuer)
  );

  // Navigation-only GPU SPV model crosswalk links
  const modelLinks = (snapshot.modelProfileCrosswalk || []).filter((mp) =>
    instrumentEnvelopes.has(mp.instrumentId)
  );

  // Explicitly ensure no consolidated totalExposure is ever constructed
  return {
    status: grpEnv.status,
    groupId: cleanId,
    display,
    asOf: grpEnv.asOf,
    knownBy: grpEnv.knownBy,
    versions: grpEnv.versions,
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
      outOfPilotBdcRows: outOfPilotBdcPositions.length,
    },
    credit: {
      directBorrowerDeals,
      tenantRelatedDeals,
    },
    bdc: {
      asOf: data.bdcPrivateCredit?.asOf || "2026-09-30",
      scopedPositions: positionResolutions,
      outOfPilotPositions: outOfPilotBdcPositions,
      publishedCohorts: publishedBdcCohorts,
      trancheSummaries: bdcTrancheSummaries,
    },
    stressSignals,
    insurers: {
      asOfDate: data.insurerScheduleD?.asOfDate || null,
      q3UpdateDate: data.insurerScheduleD?.q3UpdateDate || null,
      positions: insPositions,
      migrations: insMigrations,
    },
    deadlines,
    research: {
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

/**
 * Helper to create an SVG element in SVG_NS.
 */
function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

/**
 * Conceptual Legal-Structure SVG Diagram for CoreWeave.
 * Visually separates CoreWeave, Inc. (Parent) from SPV Holdcos / Borrower SPVs,
 * contrasts DDTL 5.5 unconditional parent guarantee vs. DDTL 4.5 limited 'bad acts'
 * support vs. direct parent Converts, and isolates Galaxy Helios II tenant role.
 */
function buildCoreWeaveStructureSvg(model, activeSelection, onSelect) {
  const wrap = el("div", "issuer-svg-wrap");

  const ddtl55Env = model.instrumentEnvelopes.get("ins-crwv-ddtl-55");
  const ddtl45Env = model.instrumentEnvelopes.get("ins-crwv-ddtl-45");
  const convEnv = model.instrumentEnvelopes.get("ins-crwv-converts-2033");

  const ddtl55Accepted = Boolean(
    ddtl55Env?.records?.scopedSupport?.some((s) => s.predicate === "guarantees" && s.entityId === "ent-coreweave-inc")
  );
  const ddtl45Accepted = Boolean(
    ddtl45Env?.records?.scopedSupport?.some(
      (s) => s.predicate === "provides_conditional_support_for" && s.entityId === "ent-coreweave-inc"
    )
  );
  const convAccepted = Boolean(
    convEnv?.records?.partiesByRole?.issuer_under?.some((s) => s.entityId === "ent-coreweave-inc")
  );

  const svg = svgEl("svg", {
    viewBox: "0 0 920 390",
    class: "issuer-structure-svg",
    role: "img",
    "aria-label":
      "Conceptual CoreWeave legal entity and financing structure separating CoreWeave, Inc. parent from DDTL V-V SPV, DDTL IV-V SPV, and Galaxy Helios II tenant relationship",
  });

  // Marker definitions for directional arrows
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

  // Subtle tier background bands with a dedicated connector lane (y=94..136) so edge labels never overlap headers
  svg.appendChild(
    svgEl("rect", { x: 14, y: 12, width: 892, height: 80, rx: 10, class: "issuer-svg-band issuer-svg-band-parent" })
  );
  svg.appendChild(svgEl("text", { x: 28, y: 30, class: "issuer-svg-band-label" }, "PARENT CORPORATION (HOLDCO)"));

  svg.appendChild(
    svgEl("rect", { x: 14, y: 138, width: 620, height: 178, rx: 10, class: "issuer-svg-band issuer-svg-band-spv" })
  );
  svg.appendChild(
    svgEl("text", { x: 28, y: 157, class: "issuer-svg-band-label" }, "RING-FENCED BORROWER SPV VEHICLES (NON-PARENT OBLIGORS)")
  );

  svg.appendChild(
    svgEl("rect", { x: 648, y: 138, width: 258, height: 178, rx: 10, class: "issuer-svg-band issuer-svg-band-direct" })
  );
  svg.appendChild(svgEl("text", { x: 662, y: 157, class: "issuer-svg-band-label" }, "DIRECT PARENT DEBT"));

  // Bottom isolated tenant callout strip
  svg.appendChild(
    svgEl("rect", { x: 14, y: 330, width: 892, height: 48, rx: 8, class: "issuer-svg-tenant-bar" })
  );
  svg.appendChild(
    svgEl(
      "text",
      { x: 28, y: 350, class: "issuer-svg-tenant-title" },
      "SEPARATE TENANT ROLE (NOT A COREWEAVE DEBT OBLIGATION):"
    )
  );
  svg.appendChild(
    svgEl(
      "text",
      { x: 28, y: 367, class: "issuer-svg-tenant-sub" },
      "Galaxy Digital Helios Data Centers II LLC ($3.51B 9.875% SPV Notes due 2031-08-01, ERCOT) — CoreWeave, Inc. is data-center tenant only; Galaxy Digital SPV is sole debt obligor."
    )
  );

  // Connector arrows BEFORE boxes so boxes sit cleanly on top
  // 1) Parent -> DDTL 5.5 unconditional guarantee (routed cleanly via connector lane + left gutter, zero text crossing)
  svg.appendChild(
    svgEl("path", {
      d: "M 320 60 C 163 60, 163 78, 163 103",
      class: "issuer-svg-edge issuer-svg-edge-guar",
    })
  );
  svg.appendChild(
    svgEl("path", {
      d: "M 30 115 L 22 115 L 22 266 L 30 266",
      class: "issuer-svg-edge issuer-svg-edge-guar",
      "marker-end": "url(#cw-arrow-amber)",
    })
  );
  // Label pill on DDTL 5.5 guarantee edge (inside dedicated y=103..127 connector lane)
  svg.appendChild(svgEl("rect", { x: 30, y: 103, width: 266, height: 24, rx: 5, class: "issuer-svg-edge-pill issuer-svg-pill-amber" }));
  svg.appendChild(
    svgEl(
      "text",
      { x: 163, y: 119, "text-anchor": "middle", class: "issuer-svg-edge-text-amber" },
      `Unconditional Parent Guarantee · Ex. 10.2${ddtl55Accepted ? "" : " (Pending)"}`
    )
  );

  // 2) Parent -> DDTL 4.5 limited 'bad acts' support (routed cleanly via connector lane + right SPV gutter)
  svg.appendChild(
    svgEl("path", {
      d: "M 460 84 L 460 103",
      class: "issuer-svg-edge issuer-svg-edge-badacts",
    })
  );
  svg.appendChild(
    svgEl("path", {
      d: "M 614 115 L 622 115 L 622 266 L 606 266",
      class: "issuer-svg-edge issuer-svg-edge-badacts",
      "marker-end": "url(#cw-arrow-muted)",
    })
  );
  svg.appendChild(svgEl("rect", { x: 332, y: 103, width: 282, height: 24, rx: 5, class: "issuer-svg-edge-pill" }));
  svg.appendChild(
    svgEl(
      "text",
      { x: 473, y: 119, "text-anchor": "middle", class: "issuer-svg-edge-text-muted" },
      `Limited 'Bad Acts' Support Only · Ex. 10.2${ddtl45Accepted ? "" : " (Pending)"}`
    )
  );

  // 3) Parent -> 2.875% Converts direct issuance (routed cleanly past DIRECT PARENT DEBT title)
  svg.appendChild(
    svgEl("path", {
      d: "M 600 60 C 777 60, 777 78, 777 103",
      class: "issuer-svg-edge issuer-svg-edge-direct",
    })
  );
  svg.appendChild(
    svgEl("path", {
      d: "M 836 127 L 836 208",
      class: "issuer-svg-edge issuer-svg-edge-direct",
      "marker-end": "url(#cw-arrow-accent)",
    })
  );
  svg.appendChild(svgEl("rect", { x: 668, y: 103, width: 218, height: 24, rx: 5, class: "issuer-svg-edge-pill issuer-svg-pill-accent" }));
  svg.appendChild(
    svgEl(
      "text",
      { x: 777, y: 119, "text-anchor": "middle", class: "issuer-svg-edge-text-accent" },
      `Direct Unsecured Issuer${convAccepted ? "" : " (Pending)"}`
    )
  );

  // Holdco -> SPV short vertical connectors
  svg.appendChild(svgEl("line", { x1: 165, y1: 212, x2: 165, y2: 232, class: "issuer-svg-edge issuer-svg-edge-muted", "marker-end": "url(#cw-arrow-muted)" }));
  svg.appendChild(svgEl("line", { x1: 466, y1: 212, x2: 466, y2: 232, class: "issuer-svg-edge issuer-svg-edge-muted", "marker-end": "url(#cw-arrow-muted)" }));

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

  // Parent node
  addInteractiveBox({
    x: 320,
    y: 36,
    w: 280,
    h: 48,
    title: "CoreWeave, Inc. (CRWV)",
    sub1: "US-DE Parent Corporation · Never SPV borrower",
    kind: "entity",
    id: "ent-coreweave-inc",
    accentClass: "is-parent-node",
  });

  // DDTL 5.5 Holdco + Borrower + Instrument
  addInteractiveBox({
    x: 30,
    y: 168,
    w: 270,
    h: 44,
    title: "CW Financing DDTL V-V Holdco, LLC",
    sub1: "Equity Pledgor (100% SPV equity)",
    kind: "entity",
    id: "ent-crwv-ddtl-vv-holdco-llc",
  });
  addInteractiveBox({
    x: 30,
    y: 232,
    w: 270,
    h: 70,
    title: "DDTL 5.5 · DDTL V-V, LLC",
    sub1: "$2.60B Commitment · SOFR + 550 bps",
    sub2: "Due 2031-09-01 · Full Parent Guarantee",
    kind: "instrument",
    id: "ins-crwv-ddtl-55",
    accentClass: "is-amber-node",
  });

  // DDTL 4.5 Holdco + Borrower + Instrument
  addInteractiveBox({
    x: 326,
    y: 168,
    w: 280,
    h: 44,
    title: "CW Financing DDTL IV-V Holdco, LLC",
    sub1: "Equity Pledgor (100% SPV equity)",
    kind: "entity",
    id: "ent-crwv-ddtl-ivv-holdco-llc",
  });
  addInteractiveBox({
    x: 326,
    y: 232,
    w: 280,
    h: 70,
    title: "DDTL 4.5 · DDTL IV-V, LLC",
    sub1: "$4.35B Commitment · SOFR + 300 bps",
    sub2: "Due 2032-12-11 · Bad-Acts Support Only",
    kind: "instrument",
    id: "ins-crwv-ddtl-45",
  });

  // Direct Converts Instrument
  addInteractiveBox({
    x: 662,
    y: 208,
    w: 230,
    h: 74,
    title: "2.875% Converts due 2033",
    sub1: "$4.20B Issued Principal · Fixed",
    sub2: "Direct Unsecured Parent Notes",
    kind: "instrument",
    id: "ins-crwv-converts-2033",
    accentClass: "is-accent-node",
  });

  wrap.appendChild(svg);
  wrap.appendChild(
    el(
      "p",
      "issuer-svg-caption",
      "Click any entity or instrument box above to inspect its exact Phase 3.0 legal assertions, primary SEC exhibit clauses, and balance observations below. Distinct obligors and mixed measures (commitments vs. issued principal) are never summed."
    )
  );
  return wrap;
}

/**
 * Renders an inline Explain Drawer calling `explain(snapshot, id)` for an assertion or mapping.
 */
function renderExplainPanel(snapshot, targetId, opts, onClose) {
  const res = explain(snapshot, targetId, null, opts);
  const box = el("div", "issuer-explain-drawer");
  box.setAttribute("role", "region");
  box.setAttribute("aria-label", `Evidence provenance for ${targetId}`);

  const head = el("div", "issuer-explain-head");
  const titleWrap = el("div", "issuer-explain-title-wrap");
  titleWrap.appendChild(el("span", "issuer-explain-kicker", "Primary Evidence & Provenance"));
  titleWrap.appendChild(el("code", "issuer-code-id", targetId));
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
    addKv("Resolution", rec.resolution);
    addKv("Review Status", rec.reviewStatus);
    addKv("Target ID", rec.targetId || "None (unattributed publicly)");
    if (rec.reason) addKv("Basis / Reason", rec.reason);
  } else {
    const asr = rec.assertion || {};
    addKv("Predicate", formatPredicate(asr.predicate));
    addKv("Review Status", rec.reviewStatus);
    addKv("Operative Status", formatOperativeStatus(rec.operativeStatus));
    addKv("Evidence Status", rec.evidenceStatus);
    if (rec.dates?.effectiveFrom) {
      addKv("Effective Window", `${rec.dates.effectiveFrom} → ${rec.dates.effectiveTo || "open"}`);
    }
    if (rec.dates?.availableOn) addKv("Publicly Available On", rec.dates.availableOn);
    if (rec.rationale) addKv("Documented Rationale", rec.rationale);
    if (asr.scope?.covered) addKv("Covered Scope", asr.scope.covered);
    if (asr.scope?.conditions) addKv("Conditions / Triggers", asr.scope.conditions);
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
      const title = s.title || s.sourceId;
      li.appendChild(makeExtLink(s.url, `${title} ↗`, "issuer-source-link"));
      const subParts = [];
      if (s.filingDate) subParts.push(`Filed ${s.filingDate}`);
      if (s.availableOn) subParts.push(`Available ${s.availableOn}`);
      if (s.formType) subParts.push(s.formType);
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

  return box;
}

/**
 * Renders a list of role / assertion cards (used for both Accepted and Pending Review sections).
 */
function renderAssertionList(items, snapshot, sourcesById, opts, { isPending, onExplainToggle, activeExplainId, explainHost }) {
  const list = el("div", "issuer-assertion-list");
  for (const item of items) {
    const isMappingCand = item.itemType === "mapping_candidate";
    const card = el("article", `issuer-assertion-card${isPending ? " is-pending" : " is-accepted"}`);

    const top = el("div", "issuer-assertion-top");
    const left = el("div", "issuer-assertion-head-left");
    if (isMappingCand) {
      left.appendChild(el("span", "issuer-pill issuer-pill-pending", "Candidate BDC Link (Pending Review)"));
      left.appendChild(el("strong", "issuer-assertion-title", `${item.holderFund || item.holderEntityId}: ${item.rawLabel || item.positionKey}`));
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
      const actorTitle = item.legalName || item.entityId || item.objectId || item.assertionId;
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

    // Scope details
    if (isMappingCand) {
      if (item.reason) card.appendChild(el("p", "issuer-assertion-body", item.reason));
    } else {
      const metaBits = [];
      if (item.capacity) metaBits.push(`Capacity: ${formatCapacity(item.capacity)}`);
      if (item.objectId) metaBits.push(`Target: ${item.objectId}`);
      if (item.governingInstrumentId && item.governingInstrumentId !== item.objectId) {
        metaBits.push(`Governed by: ${item.governingInstrumentId}`);
      }
      if (item.effectiveFrom) metaBits.push(`Effective: ${item.effectiveFrom}`);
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
            : String(item.scope.limitStatus).replace(/_/g, " ");
        limP.appendChild(document.createTextNode(capTxt));
        if (item.scope.savingsClause) {
          limP.appendChild(document.createTextNode(` — ${item.scope.savingsClause}`));
        }
        card.appendChild(limP);
      }
      // Inline primary source links
      if (Array.isArray(item.sourceRefs) && item.sourceRefs.length > 0) {
        const srcRow = el("div", "issuer-inline-sources");
        srcRow.appendChild(el("span", "issuer-inline-sources-lbl", "Sources:"));
        for (const sid of item.sourceRefs) {
          const s = sourcesById.get(sid);
          if (s) {
            srcRow.appendChild(makeExtLink(s.url, `${s.title || sid} ↗`, "issuer-inline-source-chip"));
          }
        }
        card.appendChild(srcRow);
      }
    }

    list.appendChild(card);
    if (activeExplainId && activeExplainId === explainTarget && explainHost === card) {
      // handled cleanly via inline drawer immediately below the matching card
    }
    if (activeExplainId && activeExplainId === explainTarget) {
      list.appendChild(renderExplainPanel(snapshot, explainTarget, opts, () => onExplainToggle(null)));
    }
  }
  return list;
}

/**
 * Renders Tab 1: Legal Structure & Entities (SVG + 3-Scope Entity/Instrument Inspector).
 */
function renderStructureTab(model, uiState, onStateChange) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-structure";

  // 1. Conceptual SVG Diagram (for CoreWeave)
  if (model.groupId === "coreweave") {
    sec.appendChild(
      buildCoreWeaveStructureSvg(
        model,
        { kind: uiState.scopeKind, id: uiState.scopeId },
        (kind, id) => {
          onStateChange({ scopeKind: kind, scopeId: id, explainId: null });
        }
      )
    );
  }

  // 2. Scope Switcher Bar (Entities & Instruments)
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

  // Column A: Legal Entities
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

  // Column B: Financing & Support Instruments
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
    btn.appendChild(el("span", "issuer-scope-btn-name", ins.label));
    btn.appendChild(el("span", "issuer-scope-btn-sub", String(ins.kind || "").replace(/_/g, " ")));
    btn.addEventListener("click", () => onStateChange({ scopeKind: "instrument", scopeId: ins.instrumentId, explainId: null }));
    insPills.appendChild(btn);
  }
  insCol.appendChild(insPills);

  swGrid.append(entCol, insCol);
  switcherCard.appendChild(swGrid);
  sec.appendChild(switcherCard);

  // 3. Selected Scope Inspector (strictly backed by entityRoles or instrumentContext)
  const inspector = el("section", "issuer-card issuer-inspector-card");
  inspector.id = "issuer-scope-inspector";

  const onExplainToggle = (targetId) => {
    const next = uiState.explainId === targetId ? null : targetId;
    onStateChange({ explainId: next });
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
    const subBits = [ent.entityId];
    if (ent.jurisdiction) subBits.push(`Jurisdiction: ${ent.jurisdiction}`);
    if (ent.cik) subBits.push(`SEC CIK: ${ent.cik}`);
    headLeft.appendChild(el("div", "issuer-inspector-sub", subBits.join(" · ")));
    head.appendChild(headLeft);
    inspector.appendChild(head);

    // Direct accepted roles
    const directRoles = env.records.directRoles || [];
    const directSec = el("div", "issuer-subsection");
    directSec.appendChild(
      el("h4", "issuer-sub-heading", `Confirmed Direct Legal Roles (${directRoles.length})`)
    );
    if (directRoles.length === 0) {
      directSec.appendChild(
        el(
          "p",
          "issuer-empty-note",
          env.pendingReview.length > 0
            ? "0 confirmed affirmative legal roles in the current public snapshot. Proposed primary-sourced assertions for this exact entity are listed under Pending Editorial Review below."
            : "No direct financing or credit-support roles are recorded for this exact legal entity in pilot scope."
        )
      );
    } else {
      directSec.appendChild(
        renderAssertionList(directRoles, model.snapshot, sourcesById, {}, {
          isPending: false,
          onExplainToggle,
          activeExplainId: uiState.explainId,
        })
      );
    }
    inspector.appendChild(directSec);

    // Pending Editorial Review roles
    if (env.pendingReview && env.pendingReview.length > 0) {
      const pendSec = el("div", "issuer-subsection issuer-pending-section");
      pendSec.appendChild(
        el("h4", "issuer-sub-heading", `Pending Editorial Review (${env.pendingReview.length})`)
      );
      pendSec.appendChild(
        el(
          "p",
          "issuer-pending-note",
          "These primary-sourced legal assertions are currently tagged proposed and are excluded from confirmed affirmative claims until editorial sign-off."
        )
      );
      pendSec.appendChild(
        renderAssertionList(env.pendingReview, model.snapshot, sourcesById, {}, {
          isPending: true,
          onExplainToggle,
          activeExplainId: uiState.explainId,
        })
      );
      inspector.appendChild(pendSec);
    }

    // Related company context (strictly non-legal discovery context)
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
          "Related entities share the CoreWeave discovery group only. Debt obligations and guarantees of related entities are never attributed to this legal entity."
        )
      );
      const relList = el("div", "issuer-related-grid");
      for (const r of relCtx) {
        const chip = el("button", "issuer-related-chip");
        chip.type = "button";
        chip.appendChild(el("span", "issuer-related-name", r.relatedLegalName || r.relatedEntityId));
        chip.appendChild(el("span", "issuer-related-rel", String(r.relation || "").replace(/_/g, " ")));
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
  } else {
    // Instrument Scope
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
    headLeft.appendChild(el("span", "issuer-kicker", `Instrument Scope · ${String(ins.kind || "").replace(/_/g, " ")}`));
    headLeft.appendChild(el("h3", "issuer-inspector-title", ins.label));
    headLeft.appendChild(el("div", "issuer-inspector-sub", ins.instrumentId));
    head.appendChild(headLeft);

    const headRight = el("div", "issuer-inspector-actions");
    // Credit Tape deal link(s)
    for (const did of ins.dealIds || []) {
      headRight.appendChild(makeHashLink(`#exposure?mode=credit&deal=${encodeURIComponent(did)}`, "View in Credit Tape →"));
    }
    // Navigation-only GPU SPV model link(s)
    for (const mp of env.records.modelProfiles || []) {
      const mLink = makeHashLink(
        `#exposure?mode=gpu_spv&fac=${encodeURIComponent(mp.profileId)}`,
        "Open GPU SPV Scenario Model →",
        "btn btn-primary btn-sm"
      );
      mLink.title = mp.note || "Navigation-only scenario model link";
      headRight.appendChild(mLink);
    }
    head.appendChild(headRight);
    inspector.appendChild(head);

    // Navigation-only model disclaimer if present
    if ((env.records.modelProfiles || []).length > 0) {
      for (const mp of env.records.modelProfiles) {
        const noteBox = el("div", "issuer-nav-only-callout");
        noteBox.appendChild(el("strong", "", "Navigation-only model link: "));
        noteBox.appendChild(document.createTextNode(mp.note));
        inspector.appendChild(noteBox);
      }
    }

    // Amounts strictly by measure & observation date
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
            obs.amountStatus ? `Status: ${obs.amountStatus}` : null,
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

    // Underlying obligations context (on support agreements like parent guarantee / bad acts guarantee)
    const underObls = env.records.underlyingObligations || [];
    if (underObls.length > 0) {
      const uSec = el("div", "issuer-subsection");
      uSec.appendChild(el("h4", "issuer-sub-heading", "Underlying Obligation Context (Balances Not Duplicated Here)"));
      for (const u of underObls) {
        const uCard = el("div", "issuer-underlying-card");
        uCard.appendChild(el("strong", "", u.label || u.obligationId));
        uCard.appendChild(el("p", "issuer-muted", u.note));
        if (u.instrumentId && model.instrumentEnvelopes.has(u.instrumentId)) {
          const jump = el("button", "btn btn-outline btn-sm", `Inspect ${u.instrumentId} →`);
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

    // Confirmed parties & scoped support
    const acceptedParties = [];
    for (const list of Object.values(env.records.partiesByRole || {})) {
      for (const item of list) acceptedParties.push(item);
    }
    const confSec = el("div", "issuer-subsection");
    confSec.appendChild(
      el("h4", "issuer-sub-heading", `Confirmed Parties & Credit Support (${acceptedParties.length})`)
    );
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
        renderAssertionList(acceptedParties, model.snapshot, sourcesById, {}, {
          isPending: false,
          onExplainToggle,
          activeExplainId: uiState.explainId,
        })
      );
    }
    inspector.appendChild(confSec);

    // Confirmed BDC Holdings (appears automatically once Dave marks BDC candidates accepted!)
    const confHoldings = env.records.confirmedHoldings || [];
    if (confHoldings.length > 0) {
      const chSec = el("div", "issuer-subsection");
      chSec.appendChild(
        el("h4", "issuer-sub-heading", `Confirmed Reported BDC Holdings (${confHoldings.length})`)
      );
      chSec.appendChild(
        renderAssertionList(confHoldings, model.snapshot, sourcesById, {}, {
          isPending: false,
          onExplainToggle,
          activeExplainId: uiState.explainId,
        })
      );
      inspector.appendChild(chSec);
    }

    // Pending Editorial Review assertions & candidate links
    if (env.pendingReview && env.pendingReview.length > 0) {
      const pendSec = el("div", "issuer-subsection issuer-pending-section");
      pendSec.appendChild(
        el("h4", "issuer-sub-heading", `Pending Editorial Review (${env.pendingReview.length})`)
      );
      pendSec.appendChild(
        el(
          "p",
          "issuer-pending-note",
          "Primary-sourced legal assertions and candidate BDC links awaiting editorial sign-off. Excluded from confirmed affirmative claims until accepted."
        )
      );
      pendSec.appendChild(
        renderAssertionList(env.pendingReview, model.snapshot, sourcesById, {}, {
          isPending: true,
          onExplainToggle,
          activeExplainId: uiState.explainId,
        })
      );
      inspector.appendChild(pendSec);
    }

    // Unresolved mappings attached to this instrument (e.g., DDTL 5.5 unresolved BDC positions)
    if (env.unresolved && env.unresolved.length > 0) {
      const unSec = el("div", "issuer-subsection");
      unSec.appendChild(
        el("h4", "issuer-sub-heading", `Unresolved BDC Mapping Rows (${env.unresolved.length})`)
      );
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
  }

  sec.appendChild(inspector);
  return sec;
}

/**
 * Renders Tab 2: Financing Tape (Direct Borrower/Issuer vs. Tenant/Related Separation).
 */
function renderCreditTab(model) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-credit";

  const renderDealCard = (deal, match, isTenantRole) => {
    const card = el("article", `issuer-deal-card${isTenantRole ? " is-tenant-role" : ""}`);
    const top = el("div", "issuer-deal-top");
    const left = el("div", "");
    left.appendChild(
      el(
        "span",
        `issuer-pill ${isTenantRole ? "issuer-pill-amber" : "issuer-pill-accent"}`,
        isTenantRole ? "Tenant / Counterparty Only — NOT CoreWeave Debt" : match.roleLabel || "Direct Borrower / Issuer"
      )
    );
    left.appendChild(el("h4", "issuer-deal-title", `${deal.ticker} · ${deal.issuer}`));
    top.appendChild(left);

    const right = el("div", "issuer-deal-amt");
    right.appendChild(el("div", "issuer-deal-size", fmtUsdM(deal.amountUsdM)));
    right.appendChild(el("div", "issuer-deal-date", `Filed ${deal.date || "—"} (${deal.formType || "8-K"})`));
    top.appendChild(right);
    card.appendChild(top);

    const meta = el("div", "issuer-deal-facts");
    const facts = [
      ["Instrument", deal.instrumentType],
      ["Pricing", deal.couponOrSpread],
      ["Maturity", deal.maturityDate],
      ["Collateral", deal.collateralType],
      ["Parent Recourse / Backstop", deal.creditBackstop],
    ];
    if (deal.it_mw != null || deal.utility_mw != null) {
      facts.push(["Capacity", `${deal.it_mw ?? "—"} IT MW / ${deal.utility_mw ?? "—"} Utility MW (${deal.grid_region || "—"})`]);
    }
    for (const [k, v] of facts) {
      if (!v) continue;
      const row = el("div", "issuer-fact-row");
      row.appendChild(el("span", "issuer-fact-k", k));
      row.appendChild(el("span", "issuer-fact-v", String(v)));
      meta.appendChild(row);
    }
    card.appendChild(meta);

    if (deal.collateralSummary) {
      card.appendChild(el("p", "issuer-deal-summary", deal.collateralSummary));
    }

    if (deal.contractTail && deal.contractTail.tailExposure) {
      const tailBox = el("div", "issuer-tail-box");
      tailBox.appendChild(el("strong", "", "Contract Tail & Recourse Terms: "));
      tailBox.appendChild(
        document.createTextNode(
          `${deal.contractTail.tailExposure} · ${deal.contractTail.parentRecourse || ""}`
        )
      );
      card.appendChild(tailBox);
    }

    const actions = el("div", "issuer-card-actions");
    actions.appendChild(makeHashLink(`#exposure?mode=credit&deal=${encodeURIComponent(deal.id)}`, "Inspect in Credit Tape →"));
    if (deal.sourceUrl) {
      actions.appendChild(makeExtLink(deal.sourceUrl, "SEC 8-K Filing ↗", "btn btn-subtle btn-sm"));
    }
    const matchingModel = model.modelLinks.find((m) => m.dealId === deal.id);
    if (matchingModel) {
      actions.appendChild(
        makeHashLink(
          `#exposure?mode=gpu_spv&fac=${encodeURIComponent(matchingModel.profileId)}`,
          "GPU SPV Model (Navigation Only) →",
          "btn btn-outline btn-sm"
        )
      );
    }
    card.appendChild(actions);
    return card;
  };

  // Section A: Direct Borrower / Issuer deals
  const directSec = el("section", "issuer-card");
  directSec.appendChild(
    el("h3", "issuer-section-title", `Direct Borrower & Issuer Financings (${model.credit.directBorrowerDeals.length})`)
  );
  directSec.appendChild(
    el(
      "p",
      "issuer-muted",
      "Primary SEC Form 8-K financings where CoreWeave, Inc. or a CoreWeave Financing SPV LLC is the direct issuer or borrower. Amounts reflect distinct legal obligors and mixed commitment vs. principal measures — never summed into a consolidated debt total."
    )
  );
  const directList = el("div", "issuer-deal-list");
  for (const { deal, match } of model.credit.directBorrowerDeals) {
    directList.appendChild(renderDealCard(deal, match, false));
  }
  directSec.appendChild(directList);
  sec.appendChild(directSec);

  // Section B: Tenant / Related counterparty deals (strictly isolated)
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
 * Renders Tab 3: Private-Credit BDC Holdings, Analytical Cohorts & Legal Facility Attribution.
 */
function renderBdcTab(model, uiState, onStateChange) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-bdc";

  // Mandatory separation + naming-trap warning banner
  const guard = el("div", "issuer-guard-banner");
  const g1 = el("p", "");
  g1.appendChild(el("strong", "", "Analytical Cohort vs. Legal Facility Attribution: "));
  g1.appendChild(
    document.createTextNode(
      `Published BDC mark-dispersion cohorts (bdc_population_v1, as of ${model.bdc.asOf}) measure cross-manager valuation spreads on reported Schedules of Investments and do NOT establish legal facility identity or current ownership after ${model.bdc.asOf}.`
    )
  );
  const g2 = el("p", "");
  g2.appendChild(el("strong", "", "DDTL_V_450 Naming Guardrail: "));
  g2.appendChild(
    document.createTextNode(
      "The Q3 2026 BDC DDTL_V_450 cohort (SOFR + 450 bps, Nov 2031 / Jun 2033 maturities) is distinct from the Dec 11, 2026 DDTL 4.5 Credit Agreement (CoreWeave Financing DDTL IV-V, LLC, Daily Compounded SOFR + 300 bps, due Dec 11, 2032) and is never joined to it."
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

    let title = cid;
    let stat = `${countByCohort(cid)} positions`;
    let detail = "";
    if (cid === "ALL") {
      title = "All CoreWeave BDC Rows";
      detail = `${model.bdc.scopedPositions.length} in Phase 3.0 attribution pilot · ${model.bdc.outOfPilotPositions.length} analytical only`;
    } else if (cid === "OUT_OF_PILOT") {
      title = "Outside Phase 3.0 Pilot";
      detail = "CCAC_II (3) & CRWV_UNSEC_2032 (1) — analytical BDC tape only";
    } else if (pub) {
      title = `${cid} (bdc_population_v1)`;
      stat = `${pub.dispersionBps} bps range · ${pub.eligibleFundCount}/${pub.allObservedCount} eligible`;
      detail =
        cid === "CCAC_IV" && pub.maturitySensitivity?.exOutlierDispersionBps != null
          ? `${pub.distinctManagerCount} managers · ${pub.maturitySensitivity.exOutlierDispersionBps} bps ex-GECC May 2030 maturity`
          : `${pub.distinctManagerCount} distinct managers · ${pub.excludedCount} excluded from mark range`;
    } else if (sum) {
      title = cid;
      stat = `${countByCohort(cid)} positions · ${sum.dispersionBps != null ? `${sum.dispersionBps} bps range` : "unmatched cohort"}`;
      detail =
        cid === "DDTL_V_450"
          ? "SOFR+450 · Distinct from Dec 2026 DDTL 4.5 (SOFR+300)"
          : `${sum.fundCount || countByCohort(cid)} reporting funds`;
    }

    btn.appendChild(el("div", "issuer-cohort-title", title));
    btn.appendChild(el("div", "issuer-cohort-stat", stat));
    if (detail) btn.appendChild(el("div", "issuer-cohort-detail", detail));
    btn.addEventListener("click", () => onStateChange({ cohort: cid, posKey: null }));
    cohortGrid.appendChild(btn);
  }
  cohortSec.appendChild(cohortGrid);
  sec.appendChild(cohortSec);

  // Position-level Attribution Table
  const tableCard = el("section", "issuer-card");
  const activeCohort = uiState.cohort || "ALL";
  const showScoped = activeCohort === "ALL" ? model.bdc.scopedPositions : activeCohort === "OUT_OF_PILOT" ? [] : model.bdc.scopedPositions.filter((p) => p.record.cohort === activeCohort);
  const showOut = activeCohort === "ALL" || activeCohort === "OUT_OF_PILOT" ? model.bdc.outOfPilotPositions : [];

  const tHead = el("div", "issuer-table-head-row");
  tHead.appendChild(
    el("h3", "issuer-section-title", `Position-Level Attribution & Marks (${showScoped.length + showOut.length})`)
  );
  tHead.appendChild(
    makeHashLink("#exposure?mode=bdc&q=CRWV", "Open Full BDC Tape →")
  );
  tableCard.appendChild(tHead);

  const tableWrap = el("div", "table-wrap");
  tableWrap.tabIndex = 0;
  const table = el("table", "issuer-table");
  const thead = el("thead", "");
  const htr = el("tr", "");
  for (const col of [
    "Fund / Vehicle",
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

    const tr = el("tr", isSelected ? "is-row-selected" : "");
    // Fund
    const tdFund = el("td", "");
    tdFund.appendChild(el("strong", "", rec.holderFund || live.fund || "—"));
    if (rec.holderVehicle && rec.holderVehicle !== rec.holderFund) {
      tdFund.appendChild(el("div", "issuer-cell-sub", rec.holderVehicle));
    }
    if (rec.jvOwnershipPct != null) {
      tdFund.appendChild(el("div", "issuer-cell-sub", `JV ownership: ${rec.jvOwnershipPct}%`));
    }
    tr.appendChild(tdFund);

    // Cohort
    const tdCoh = el("td", "");
    tdCoh.appendChild(el("code", "issuer-code-sm", rec.cohort));
    if (rec.comparisonEligible === false) {
      tdCoh.appendChild(el("div", "issuer-cell-warn", "Excl. from mark range*"));
    }
    tr.appendChild(tdCoh);

    // Reported SPV
    tr.appendChild(el("td", "", rec.rawSpv || live.spv || "—"));

    // Spread & Maturity
    const tdTerms = el("td", "");
    const spTxt = rec.reportedSpreadBps != null ? `SOFR+${rec.reportedSpreadBps}` : live.couponPct != null ? `${live.couponPct}%` : "—";
    tdTerms.appendChild(el("div", "", spTxt));
    const matTxt = rec.reportedMaturity || live.maturity || "—";
    const matLine = el("div", "issuer-cell-sub", matTxt);
    if (rec.maturityPrecision === "month_only") {
      matLine.appendChild(document.createTextNode(" "));
      matLine.appendChild(el("span", "issuer-mini-tag", "month-only"));
    }
    tdTerms.appendChild(matLine);
    tr.appendChild(tdTerms);

    // Funded Par (strictly null-safe — never coerces null to $0!)
    const parObs = rec.observations?.funded_par;
    const parTxt =
      parObs && parObs.amountStatus === "known" && parObs.value != null
        ? fmtUsdM(parObs.value)
        : live.fundedParM != null
          ? fmtUsdM(live.fundedParM)
          : "Null (undisclosed)";
    tr.appendChild(el("td", "num-col", parTxt));

    // Fair Value / Mark
    const tdFv = el("td", "num-col");
    const fvVal = rec.observations?.fair_value?.value ?? live.fvM;
    tdFv.appendChild(el("div", "", fvVal != null ? fmtUsdM(fvVal) : "—"));
    if (live.fvPctFundedPar != null) {
      tdFv.appendChild(el("div", "issuer-cell-sub", `${Number(live.fvPctFundedPar).toFixed(2)}% FV/par`));
    } else if (rec.comparisonEligible === false) {
      tdFv.appendChild(el("div", "issuer-cell-sub", "FV/par N/A"));
    }
    tr.appendChild(tdFv);

    // Resolution Status
    const tdSt = el("td", "");
    tdSt.appendChild(el("span", `issuer-pill issuer-pill-${badge.tone}`, badge.label));
    if (rec.targetId && rec.resolution === "confirmed" && rec.reviewStatus === "accepted") {
      tdSt.appendChild(el("div", "issuer-cell-sub", `→ ${rec.targetId}`));
    } else if (rec.candidatesRedacted) {
      tdSt.appendChild(el("div", "issuer-cell-sub", "Candidate ID withheld publicly"));
    }
    tr.appendChild(tdSt);

    // Actions
    const tdAct = el("td", "");
    const btn = el("button", `btn btn-outline btn-sm${isSelected ? " is-active" : ""}`, isSelected ? "Hide" : "Inspect");
    btn.type = "button";
    btn.addEventListener("click", () =>
      onStateChange({ posKey: isSelected ? null : rec.positionKey })
    );
    tdAct.appendChild(btn);
    tr.appendChild(tdAct);

    tbody.appendChild(tr);

    // Inline positionResolution drawer
    if (isSelected) {
      const detTr = el("tr", "issuer-detail-row");
      const detTd = el("td", "");
      detTd.colSpan = 8;
      const box = el("div", "issuer-pos-drawer");
      const dHead = el("div", "issuer-explain-head");
      const dLeft = el("div", "");
      dLeft.appendChild(el("span", "issuer-explain-kicker", "Position Resolution Detail (positionResolution)"));
      dLeft.appendChild(el("code", "issuer-code-id", rec.positionKey));
      dHead.appendChild(dLeft);
      const bdcHref = `#exposure?mode=bdc&view=positions&borrower=${encodeURIComponent(live.borrower || "CoreWeave")}&tranche=${encodeURIComponent(rec.cohort)}&focus=${encodeURIComponent(rec.sourcePositionId)}`;
      dHead.appendChild(makeHashLink(bdcHref, "Focus row in BDC Tape →"));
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
          sRow.appendChild(makeExtLink(s.url, `${s.title || s.sourceId} ↗`, "issuer-inline-source-chip"));
        }
        box.appendChild(sRow);
      }

      if (Array.isArray(entry.envelope.limitations) && entry.envelope.limitations.length > 0) {
        const ul = el("ul", "issuer-lim-list");
        for (const l of entry.envelope.limitations) ul.appendChild(el("li", "", l));
        box.appendChild(ul);
      }

      detTd.appendChild(box);
      detTr.appendChild(detTd);
      tbody.appendChild(detTr);
    }
  }

  for (const p of showOut) {
    const tr = el("tr", "issuer-row-out-of-pilot");
    const tdFund = el("td", "");
    tdFund.appendChild(el("strong", "", p.fund || "—"));
    if (p.vehicle) tdFund.appendChild(el("div", "issuer-cell-sub", p.vehicle));
    tr.appendChild(tdFund);

    const tdCoh = el("td", "");
    tdCoh.appendChild(el("code", "issuer-code-sm", p.tranche || "—"));
    tr.appendChild(tdCoh);

    tr.appendChild(el("td", "", p.spv || p.borrower || "—"));

    const tdTerms = el("td", "");
    const rateTxt = p.spreadBps != null ? `SOFR+${p.spreadBps}` : p.couponPct != null ? `${p.couponPct}% fixed` : "—";
    tdTerms.appendChild(el("div", "", rateTxt));
    tdTerms.appendChild(el("div", "issuer-cell-sub", p.maturity || "—"));
    tr.appendChild(tdTerms);

    tr.appendChild(el("td", "num-col", p.fundedParM != null ? fmtUsdM(p.fundedParM) : "—"));

    const tdFv = el("td", "num-col");
    tdFv.appendChild(el("div", "", p.fvM != null ? fmtUsdM(p.fvM) : "—"));
    if (p.fvPctFundedPar != null) {
      tdFv.appendChild(el("div", "issuer-cell-sub", `${Number(p.fvPctFundedPar).toFixed(2)}% FV/par`));
    }
    tr.appendChild(tdFv);

    const tdSt = el("td", "");
    tdSt.appendChild(el("span", "issuer-pill issuer-pill-muted", "Outside Phase 3.0 pilot"));
    tdSt.appendChild(el("div", "issuer-cell-sub", "Analytical BDC tape only"));
    tr.appendChild(tdSt);

    const tdAct = el("td", "");
    const href = `#exposure?mode=bdc&view=positions&borrower=${encodeURIComponent(p.borrower || "CoreWeave")}&tranche=${encodeURIComponent(p.tranche || "")}&focus=${encodeURIComponent(p.id || "")}`;
    tdAct.appendChild(makeHashLink(href, "BDC Tape →", "btn btn-subtle btn-sm"));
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
 * Renders Tab 4: Stress Radar, Insurer Schedule D, SEC Deadlines & Research.
 */
function renderContextTab(model) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-context";

  // 1. Stress Radar Signals
  const srCard = el("section", "issuer-card");
  const srHead = el("div", "issuer-table-head-row");
  srHead.appendChild(el("h3", "issuer-section-title", `Stress Radar Signals (${model.stressSignals.length})`));
  srHead.appendChild(makeHashLink("#exposure?mode=stress&q=CRWV", "Open in Stress Radar →"));
  srCard.appendChild(srHead);

  if (model.stressSignals.length === 0) {
    srCard.appendChild(el("p", "issuer-empty-note", "No active Stress Radar signals matched."));
  } else {
    const srList = el("div", "issuer-signal-list");
    for (const s of model.stressSignals) {
      const row = el("article", "issuer-signal-row");
      const top = el("div", "issuer-signal-top");
      top.appendChild(
        el(
          "span",
          `issuer-pill ${s.severity === "elevated" ? "issuer-pill-conflict" : "issuer-pill-amber"}`,
          s.severity === "elevated" ? "Elevated" : "Watch"
        )
      );
      if (s.bucketLabel) top.appendChild(el("span", "issuer-pill issuer-pill-neutral", s.bucketLabel));
      if (s.metric) top.appendChild(el("span", "issuer-signal-metric", s.metric));
      row.appendChild(top);
      row.appendChild(el("h4", "issuer-signal-title", s.headline));
      if (s.qualificationNote) {
        row.appendChild(el("p", "issuer-assertion-sub", s.qualificationNote));
      }
      const act = el("div", "issuer-card-actions");
      act.appendChild(makeHashLink(`#exposure?mode=stress&q=CRWV&sig=${encodeURIComponent(s.id)}`, "Inspect signal →"));
      if (s.sourceUrl) {
        act.appendChild(makeExtLink(s.sourceUrl, `${s.sourceLabel || "Source filing"} ↗`, "btn btn-subtle btn-sm"));
      }
      row.appendChild(act);
      srList.appendChild(row);
    }
    srCard.appendChild(srList);
  }
  sec.appendChild(srCard);

  // 2. Life-Insurer NAIC Schedule D (Statutory Scope)
  const insCard = el("section", "issuer-card");
  const insHead = el("div", "issuer-table-head-row");
  insHead.appendChild(
    el(
      "h3",
      "issuer-section-title",
      `Life-Insurer NAIC Schedule D (${model.insurers.positions.length} YE holdings · ${model.insurers.migrations.length} Q3 acquisition)`
    )
  );
  insHead.appendChild(makeHashLink("#exposure?mode=insurers&q=CRWV", "Open Insurer Schedule D →"));
  insCard.appendChild(insHead);
  insCard.appendChild(
    el(
      "p",
      "issuer-muted",
      "NAIC statutory filings report CUSIP-level holdings separately from the Phase 3.0 SEC credit-agreement relationship graph and are not joined into credit-agreement legal assertions."
    )
  );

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
  sec.appendChild(insCard);

  // 3. SEC Contractual Deadlines & Research Grid
  const splitGrid = el("div", "issuer-context-split");

  // Deadlines
  const dlCard = el("section", "issuer-card");
  dlCard.appendChild(el("h3", "issuer-section-title", `SEC Contractual Deadlines (${model.deadlines.length})`));
  if (model.deadlines.length === 0) {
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

  // Research & Briefs
  const resCard = el("section", "issuer-card");
  const resTotal = model.research.items.length + model.research.briefs.length;
  resCard.appendChild(el("h3", "issuer-section-title", `Research & Briefs (${resTotal})`));
  if (resTotal === 0) {
    resCard.appendChild(el("p", "issuer-empty-note", "No linked research items."));
  } else {
    const ul = el("ul", "issuer-dl-list");
    for (const r of model.research.items) {
      const li = el("li", "issuer-dl-item");
      li.appendChild(el("span", "issuer-pill issuer-pill-neutral", r.kind));
      const body = el("div", "issuer-dl-body");
      if (r.url) {
        const a = el("a", "issuer-ext-link", r.title);
        a.href = r.url;
        body.appendChild(a);
      } else {
        body.appendChild(el("strong", "", r.title));
      }
      li.appendChild(body);
      ul.appendChild(li);
    }
    for (const b of model.research.briefs) {
      const li = el("li", "issuer-dl-item");
      li.appendChild(el("span", "issuer-pill issuer-pill-neutral", "Monday Brief"));
      const body = el("div", "issuer-dl-body");
      body.appendChild(makeHashLink("#research?sub=briefs", b.title, "issuer-ext-link"));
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

  const model = buildIssuerDossierModel(groupId, data);

  // Unavailable snapshot state
  if (model.status === "unavailable") {
    const box = el("section", "issuer-card issuer-error-card");
    box.id = "issuer-error-state";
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

  // Unknown groupId error state (strictly NO fallback to CoreWeave!)
  if (model.status === "error") {
    const box = el("section", "issuer-card issuer-error-card");
    box.id = "issuer-error-state";
    box.setAttribute("role", "alert");
    box.appendChild(el("span", "issuer-kicker", "Unknown Issuer Dossier"));
    box.appendChild(el("h2", "issuer-title", `No issuer dossier found for "${groupId}"`));
    box.appendChild(el("p", "issuer-muted", model.error?.message || "Requested groupId is not registered."));
    const act = el("div", "issuer-card-actions");
    act.appendChild(makeHashLink("#issuer/coreweave", "Open CoreWeave Issuer Dossier →", "btn btn-primary btn-sm"));
    act.appendChild(makeHashLink("#exposure?mode=stress", "Back to Stress Radar", "btn btn-outline btn-sm"));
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
      `Snapshot as of ${model.asOf} · Known by ${model.knownBy} · ${model.versions?.reviewBasis || "contemporaneous"} review`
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

  // KPI Summary Strip (strictly counts & scope — zero summed debt!)
  const rs = model.reviewSummary;
  const kpiStrip = el("div", "issuer-kpi-strip");
  const kpis = [
    { label: "Legal Entities", val: String(model.memberEntities.length), sub: "Parent + SPV borrowers/holdcos" },
    { label: "Instruments & Support", val: String(model.instruments.length), sub: "Commitments & notes kept separate" },
    {
      label: "Legal Assertions",
      val: rs.acceptedLegalRoles > 0 ? `${rs.acceptedLegalRoles} accepted` : `0 accepted`,
      sub:
        rs.pendingLegalRoles > 0
          ? rs.pendingThirdPartyRoles > 0
            ? `${rs.pendingLegalRoles} pending (${rs.pendingEntityRoles} group-entity · ${rs.pendingThirdPartyRoles} agent/party)`
            : `${rs.pendingLegalRoles} pending editorial review`
          : "All primary-sourced assertions reviewed",
    },
    {
      label: "BDC Facility Links",
      val: rs.confirmedBdcLinks > 0 ? `${rs.confirmedBdcLinks} confirmed` : `0 confirmed`,
      sub: `${rs.pendingBdcCandidates} pending · ${rs.unresolvedBdcRows} unresolved · ${rs.conflictBdcRows} held`,
    },
    {
      label: "Credit Tape Role Split",
      val: `${model.credit.directBorrowerDeals.length} direct · ${model.credit.tenantRelatedDeals.length} tenant`,
      sub: "Landlord SPV debt strictly isolated",
    },
  ];
  for (const k of kpis) {
    const kEl = el("div", "issuer-kpi-cell");
    kEl.appendChild(el("div", "issuer-kpi-label", k.label));
    kEl.appendChild(el("div", "issuer-kpi-val", k.val));
    kEl.appendChild(el("div", "issuer-kpi-sub", k.sub));
    kpiStrip.appendChild(kEl);
  }
  header.appendChild(kpiStrip);

  // Transparent Review Status Banner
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
        `In the ${model.asOf} public snapshot, ${rs.pendingLegalRoles} primary-sourced legal assertion${rs.pendingLegalRoles === 1 ? "" : "s"}${scopeBreakout} and ${rs.pendingBdcCandidates} candidate BDC facility mapping${rs.pendingBdcCandidates === 1 ? "" : "s"} remain pending editorial review (` +
          `reviewStatus: "proposed"` +
          `), alongside ${rs.unresolvedBdcRows} unresolved and ${rs.conflictBdcRows} conflicted/held BDC position${rs.conflictBdcRows === 1 ? "" : "s"}. Proposed items are shown transparently in Pending Editorial Review panels with primary SEC links and automatically move into confirmed legal tables once accepted.`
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

  const renderActivePanel = () => {
    // Sync tab buttons
    for (const btn of tabBar.querySelectorAll(".issuer-tab-btn")) {
      const isAct = btn.dataset.tabId === uiState.tab;
      btn.classList.toggle("is-active", isAct);
      btn.setAttribute("aria-selected", isAct ? "true" : "false");
    }
    panelHost.replaceChildren();
    const onStateChange = (patch) => {
      Object.assign(uiState, patch);
      emitParams(true);
      renderActivePanel();
    };
    if (uiState.tab === "credit") {
      panelHost.appendChild(renderCreditTab(model));
    } else if (uiState.tab === "bdc") {
      panelHost.appendChild(renderBdcTab(model, uiState, onStateChange));
    } else if (uiState.tab === "context") {
      panelHost.appendChild(renderContextTab(model));
    } else {
      panelHost.appendChild(renderStructureTab(model, uiState, onStateChange));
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

  // 3. Footer Scope & Limitations Box
  if (model.limitations.length > 0) {
    const foot = el("section", "issuer-limitations-card");
    foot.appendChild(el("h3", "issuer-mini-heading", "Dossier Scope & Methodology Guardrails"));
    const ul = el("ul", "issuer-lim-list");
    for (const lim of model.limitations) ul.appendChild(el("li", "", lim));
    foot.appendChild(ul);
    wrap.appendChild(foot);
  }

  renderActivePanel();
  return wrap;
}
