/**
 * Compute & Power RegWatch — IREN Hardware 3 (GPU Financing 1.0) Dossier Composition (Phase 3.1.2).
 *
 * Bounded case study for `#issuer/iren` built on the shared dossier engine
 * (`js/issuer_dossier_model.js`, `js/issuer_dossier_renderers.js`, `js/entity_relationships.js`).
 *
 * Guardrails (QA-hardened):
 * - Single-source-of-truth rendering: ZERO hardcoded mutable coupons, spreads, fees, accounting rates,
 *   dollar balances, or entity roles in prose, diagram labels, or explanations. Every figure and legal
 *   role is derived dynamically from the snapshot's selected observations and review-state-aware assertions.
 * - Cutoff purity: on historical snapshots (e.g., 2026-06-01), ZERO post-cutoff filings, exhibits,
 *   effective accounting rates, swap notionals, or precision updates leak into rendered output.
 * - Exact reporting-date alignment: never silently substitutes an older period balance (e.g. June 30)
 *   into a later reporting date; surfaces prior observations transparently as separate prior context.
 * - Preserves the FY2026 10-K exhibit-index swap (Ex. 10.38 = Remarketing Right; Ex. 10.54 = MSA)
 *   and Ex. 10.38 internal §2.1(c)/§2.1(d) cross-reference discrepancy when S6/S7 are visible.
 * - Strictly XSS-safe DOM (`createElement` / `createElementNS` / `textContent` only; zero raw HTML).
 */

import {
  applyHw3October1Events,
  evaluateHw3RemarketingRule,
  instrumentContext,
  isExplicitUsdMillions,
  reconcileHw3Funding,
} from "./entity_relationships.js?v=20261231f";
import {
  formatOperativeStatus,
  formatReviewStatusLabel,
  formatSourceLabel,
  inspectAssertionState,
} from "./issuer_dossier_model.js?v=20261231f";
import {
  el,
  makeExtLink,
  makeNavLink,
  renderExplainPanel,
  svgEl,
} from "./issuer_dossier_renderers.js?v=20261231f";

function fmtUsdMillionsExact(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return "Unavailable";
  const n = Number(val);
  const rounded = Math.round(n * 100) / 100;
  return `$${rounded.toLocaleString("en-US", { maximumFractionDigits: 2 })}M`;
}

function fmtUsdBillionsCompact(valM) {
  if (valM === null || valM === undefined || !Number.isFinite(Number(valM))) return null;
  const bn = Number(valM) / 1000;
  const str = Number(bn.toFixed(3)).toString();
  return `$${str}bn`;
}

function fmtPct(val, digits = 2) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return null;
  return `${Number(val).toFixed(digits)}%`;
}

function fmtIsoDateLong(iso) {
  if (!iso || typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "Unknown date";
  const [y, m, d] = iso.split("-").map(Number);
  const months = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  return `${months[m - 1] || m} ${d}, ${y}`;
}

function fmtIsoDateShort(iso) {
  if (!iso || typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || "—";
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${months[m - 1] || m} ${d}, ${y}`;
}

function findSourceById(model, sourceId) {
  return (model.snapshot?.sources || []).find((s) => s.sourceId === sourceId) || null;
}

function getEnvFor(model, insId) {
  const existing = model.instrumentEnvelopes.get(insId);
  if (existing) return existing;
  if (!model.snapshot) return null;
  const direct = instrumentContext(model.snapshot, insId, {
    asOf: model.asOf,
    knownBy: model.knownBy,
  });
  return direct && direct.status !== "error" ? direct : null;
}

/**
 * Single authoritative derived view-facts object for all IREN Hardware 3 rendered surfaces.
 * Eliminates duplicated hardcoded coupons, spreads, fees, accounting rates, balances, and legal roles.
 */
export function deriveIrenViewFacts(model) {
  const snap = model.snapshot;
  const rec = reconcileHw3Funding(snap, { asOf: model.asOf, knownBy: model.knownBy });
  const rows = rec.status !== "error" ? rec.rows || {} : {};
  const pricing = rec.status !== "error" ? rec.pricing || {} : {};
  const reportingDate = rec.status !== "error" ? rec.reportingDate || model.asOf : model.asOf;

  const s1 = findSourceById(model, "src-iren-hw3-s1-8k");
  const s2 = findSourceById(model, "src-iren-hw3-s2-10k-n23");
  const s3 = findSourceById(model, "src-iren-hw3-s3-ex1035-ca");
  const s4 = findSourceById(model, "src-iren-hw3-s4-ex1036-npa");
  const s5 = findSourceById(model, "src-iren-hw3-s5-ex1037-cta");
  const s6 = findSourceById(model, "src-iren-hw3-s6-ex1038-remkt");
  const s7 = findSourceById(model, "src-iren-hw3-s7-ex1054-msa");
  const s8 = findSourceById(model, "src-iren-hw3-s8-10q-q1fy27");

  const visibleSources = (snap?.sources || []).filter((s) => String(s.sourceId || "").startsWith("src-iren-hw3-"));
  const latestCutoff = visibleSources
    .map((s) => s.filingDate || s.availableOn || "")
    .filter(Boolean)
    .sort()
    .slice(-1)[0] || model.knownBy;

  const ddtlSpreadStr =
    pricing.ddtlSpreadBps != null
      ? `${pricing.ddtlBenchmark || "Term SOFR"} + ${Math.round(pricing.ddtlSpreadBps)} bps`
      : "Contractual spread unavailable";
  const ddtlUndrawnStr =
    pricing.ddtlUndrawnFeePct != null ? `${fmtPct(pricing.ddtlUndrawnFeePct)} undrawn` : null;
  const usppCouponStr = pricing.usppCouponPct != null ? fmtPct(pricing.usppCouponPct) : null;
  const ddtlEffStr = pricing.ddtlEffectiveRatePct != null ? fmtPct(pricing.ddtlEffectiveRatePct) : null;
  const usppEffStr = pricing.usppEffectiveRatePct != null ? fmtPct(pricing.usppEffectiveRatePct) : null;

  // Historical rounded Form 8-K baseline vs subsequently established contractual precision (requires explicit USD millions!)
  const allObs = snap?.observations || [];
  const roundedCapD = allObs.find(
    (o) =>
      o.subject?.id === "ins-iren-hw3-ddtl" &&
      o.measure === "contractual_capacity" &&
      o.precisionNote === "rounded_initial_disclosure"
  );
  const roundedCapU = allObs.find(
    (o) =>
      o.subject?.id === "ins-iren-hw3-uspp" &&
      o.measure === "contractual_capacity" &&
      (o.availableOn === "2026-06-01" || (o.sourceRefs || []).includes("src-iren-hw3-s1-8k"))
  );
  const roundedCapDimsValid = isExplicitUsdMillions(roundedCapD) && isExplicitUsdMillions(roundedCapU);
  const isPrecisionRefined =
    roundedCapDimsValid &&
    rows.contractual_capacity?.ddtl != null &&
    Number(rows.contractual_capacity.ddtl) !== Number(roundedCapD.value);

  // Prior-period comparison principal (e.g., June 30 when reportingDate is September 30) — check dimensions before summation!
  const priorPrinObsD = allObs
    .filter(
      (o) =>
        o.subject?.id === "ins-iren-hw3-ddtl" &&
        o.measure === "outstanding_principal" &&
        o.amountStatus === "known" &&
        String(o.observedOn || "") < reportingDate
    )
    .sort((a, b) => String(b.observedOn || "").localeCompare(String(a.observedOn || "")))[0] || null;
  const priorPrinObsU = allObs
    .filter(
      (o) =>
        o.subject?.id === "ins-iren-hw3-uspp" &&
        o.measure === "outstanding_principal" &&
        o.amountStatus === "known" &&
        String(o.observedOn || "") < reportingDate
    )
    .sort((a, b) => String(b.observedOn || "").localeCompare(String(a.observedOn || "")))[0] || null;
  const priorComparison =
    priorPrinObsD &&
    priorPrinObsU &&
    priorPrinObsD.observedOn === priorPrinObsU.observedOn &&
    isExplicitUsdMillions(priorPrinObsD) &&
    isExplicitUsdMillions(priorPrinObsU)
      ? {
          observedOn: priorPrinObsD.observedOn,
          ddtl: Number(priorPrinObsD.value),
          uspp: Number(priorPrinObsU.value),
          combined: Math.round((Number(priorPrinObsD.value) + Number(priorPrinObsU.value)) * 100) / 100,
        }
      : null;

  // Review-state-aware legal role states across all entities and support agreements
  const ddtlEnv = getEnvFor(model, "ins-iren-hw3-ddtl");
  const usppEnv = getEnvFor(model, "ins-iren-hw3-uspp");
  const ctaEnv = getEnvFor(model, "ins-iren-hw3-cta");
  const remktEnv = getEnvFor(model, "ins-iren-hw3-guar-remarketing");
  const msaEnv = getEnvFor(model, "ins-iren-hw3-guar-msa");
  const hedgeEnv = getEnvFor(model, "ins-iren-hw3-hedges");
  const msaSvcEnv = getEnvFor(model, "ins-iren-hw3-msa");
  const msftEnv = getEnvFor(model, "ins-iren-hw3-msft-contract");

  const roles = {
    ddtlBorrower: inspectAssertionState(snap, ddtlEnv, {
      entityId: "ent-iren-hw3-llc",
      predicates: ["borrower_under"],
    }),
    usppIssuer: inspectAssertionState(snap, usppEnv, {
      entityId: "ent-iren-hw3-llc",
      predicates: ["issuer_under"],
    }),
    equityPledge: inspectAssertionState(snap, ctaEnv, {
      entityId: "ent-iren-hw3-holdings-llc",
      predicates: ["pledges_collateral_for"],
    }),
    manager: inspectAssertionState(snap, msaSvcEnv, {
      entityId: "ent-iren-dev-holdings-3-inc",
      predicates: ["manager_under"],
    }),
    customer: inspectAssertionState(snap, msftEnv, {
      entityId: "ent-microsoft-corp",
      predicates: ["customer_under"],
    }),
    agent: inspectAssertionState(snap, ctaEnv, {
      entityId: "ent-csc-delaware-trust",
      predicates: ["agent_under"],
    }),
    remktSupport: inspectAssertionState(snap, remktEnv, {
      entityId: "ent-iren-limited",
      predicates: ["provides_conditional_support_for"],
    }),
    msaSupport: inspectAssertionState(snap, msaEnv, {
      entityId: "ent-iren-limited",
      predicates: ["provides_conditional_support_for"],
    }),
    hedgeSupport: inspectAssertionState(snap, hedgeEnv, {
      entityId: "ent-iren-limited",
      predicates: ["provides_conditional_support_for"],
    }),
  };

  return {
    rec,
    rows,
    pricing,
    reportingDate,
    reportingDateLong: fmtIsoDateLong(reportingDate),
    reportingDateShort: fmtIsoDateShort(reportingDate),
    latestCutoff,
    latestCutoffLong: fmtIsoDateLong(latestCutoff),
    sources: { s1, s2, s3, s4, s5, s6, s7, s8, visibleSources },
    ddtlSpreadStr,
    ddtlUndrawnStr,
    usppCouponStr,
    ddtlEffStr,
    usppEffStr,
    roundedBaseline: roundedCapDimsValid
      ? {
          ddtl: Number(roundedCapD.value),
          uspp: Number(roundedCapU.value),
          package: Math.round((Number(roundedCapD.value) + Number(roundedCapU.value)) * 100) / 100,
          isPrecisionRefined,
        }
      : null,
    priorComparison,
    envs: { ddtlEnv, usppEnv, ctaEnv, remktEnv, msaEnv, hedgeEnv, msaSvcEnv, msftEnv },
    roles,
  };
}

function inspectSingleAssertionState(snap, assertionId) {
  if (!snap || !Array.isArray(snap.assertions)) return { status: "unavailable", assertion: null };
  const revs = snap.assertions.filter((a) => a && a.assertionId === assertionId);
  if (revs.length === 0) return { status: "absent", assertion: null };
  const supersededIds = new Set(revs.map((a) => a.supersedesRevisionId).filter(Boolean));
  const leaves = revs.filter((a) => !supersededIds.has(a.revisionId));
  const target = (leaves.length > 0 ? leaves : revs).sort((a, b) =>
    String(b.availableOn || "").localeCompare(String(a.availableOn || "")) ||
    String(b.revisionId || "").localeCompare(String(a.revisionId || ""))
  )[0];
  const st = String(target.reviewStatus || "absent");
  if (st === "accepted" || st === "proposed" || st === "rejected" || st === "superseded") {
    return { status: st, assertion: target };
  }
  return { status: "absent", assertion: target };
}

function buildCompositeSupportEdge(obligationSpecs, { titleBoth, titleSinglePrefix, absentTitle, exhibitSuffix = "" }) {
  const eligible = [];
  const withheld = [];
  for (const spec of obligationSpecs) {
    if (spec.state.status === "accepted" || spec.state.status === "proposed") {
      eligible.push(spec);
    } else {
      withheld.push(spec);
    }
  }

  if (eligible.length === 0) {
    const statuses = new Set(withheld.map((w) => w.state.status));
    const status = statuses.has("rejected")
      ? "rejected"
      : statuses.has("superseded")
        ? "superseded"
        : statuses.has("unavailable")
          ? "unavailable"
          : "absent";
    const label =
      status === "rejected"
        ? `${titleSinglePrefix} support rejected (withheld)`
        : status === "superseded"
          ? `${titleSinglePrefix} support superseded`
          : status === "unavailable"
            ? `${titleSinglePrefix} support unavailable`
            : absentTitle;
    const targetNote =
      status === "rejected"
        ? "All obligations rejected (withheld)"
        : status === "superseded"
          ? "All obligations superseded"
          : "No eligible obligation at cutoff";
    return {
      status,
      show: false,
      label,
      targetNote,
      tone: "muted",
      eligibleObligations: [],
      withheldObligations: withheld.map((w) => ({ assertionId: w.assertionId, key: w.key, status: w.state.status })),
    };
  }

  const allAccepted = eligible.every((e) => e.state.status === "accepted");
  const anyAccepted = eligible.some((e) => e.state.status === "accepted");
  const status = allAccepted ? "accepted" : anyAccepted ? "mixed_accepted_proposed" : "proposed";
  const revTag = allAccepted ? "" : anyAccepted ? " (Mixed review)" : " (Pending)";

  let label;
  let targetNote;
  if (eligible.length === obligationSpecs.length) {
    label = `${titleBoth}${exhibitSuffix}${revTag}`;
    const coveredText = eligible
      .map((e) => (anyAccepted && !allAccepted ? `${e.shortCover} (${e.state.status === "accepted" ? "Confirmed" : "Pending"})` : e.shortCover))
      .join(" & ");
    targetNote = `Covers: ${coveredText}`;
  } else {
    const onlyNames = eligible.map((e) => e.shortTitle).join(" & ");
    const onlyCovers = eligible.map((e) => e.shortCover).join(" & ");
    const withheldSummary = withheld.map((w) => `${w.shortWithheld} ${w.state.status}`).join(", ");
    label = `${onlyNames} Only${exhibitSuffix}${revTag}`;
    targetNote = `Covers: ${onlyCovers} only (${withheldSummary})`;
  }

  return {
    status,
    show: true,
    label,
    targetNote,
    tone: allAccepted ? "amber" : "conditional",
    eligibleObligations: eligible.map((e) => ({ assertionId: e.assertionId, key: e.key, status: e.state.status })),
    withheldObligations: withheld.map((w) => ({ assertionId: w.assertionId, key: w.key, status: w.state.status })),
  };
}

/**
 * Pure, testable derivation of the IREN Hardware 3 legal-structure map.
 * Derives EVERY entity label, financing capacity, coupon/spread, principal figure, and
 * obligation-specific parent-support edge strictly from Phase 3.0 assertions & observations.
 */
export function deriveIrenStructureDiagramModel(model) {
  const f = deriveIrenViewFacts(model);
  const { rec, rows, roles, sources, usppCouponStr, ddtlSpreadStr, ddtlUndrawnStr, reportingDateShort } = f;
  const snap = model.snapshot;

  // Obligation-specific parent support edges (each underlying assertion evaluated independently!)
  const remktDebtState = inspectSingleAssertionState(snap, "asr-iren-hw3-parent-remkt-debt");
  const remktRefundState = inspectSingleAssertionState(snap, "asr-iren-hw3-parent-remkt-refund");
  const msaPerfState = inspectSingleAssertionState(snap, "asr-iren-hw3-parent-msa-perf");
  const hedgeIrState = inspectSingleAssertionState(snap, "asr-iren-hw3-parent-hedge-ir");
  const hedgePowerState = inspectSingleAssertionState(snap, "asr-iren-hw3-parent-hedge-power");

  const remktEdge = buildCompositeSupportEdge(
    [
      {
        key: "debt_shortfall",
        assertionId: "asr-iren-hw3-parent-remkt-debt",
        state: remktDebtState,
        shortTitle: "Remarketing Debt Shortfall",
        shortCover: "SPV Debt Shortfall",
        shortWithheld: "Debt shortfall",
      },
      {
        key: "msft_refund",
        assertionId: "asr-iren-hw3-parent-remkt-refund",
        state: remktRefundState,
        shortTitle: "MSFT Upfront Refund",
        shortCover: "MSFT Refund",
        shortWithheld: "Refund",
      },
    ],
    {
      titleBoth: "Remarketing & Refund",
      titleSinglePrefix: "Remarketing",
      absentTitle: "No remarketing support evidenced at cutoff",
      exhibitSuffix: sources.s6 ? " (Ex. 10.38)" : "",
    }
  );

  const msaEdge = buildCompositeSupportEdge(
    [
      {
        key: "msa_services",
        assertionId: "asr-iren-hw3-parent-msa-perf",
        state: msaPerfState,
        shortTitle: "MSA Performance",
        shortCover: "Manager MSA Services ONLY",
        shortWithheld: "MSA performance",
      },
    ],
    {
      titleBoth: "MSA Performance Only",
      titleSinglePrefix: "MSA",
      absentTitle: "No MSA guarantee evidenced at cutoff",
      exhibitSuffix: sources.s7 ? " (Ex. 10.54)" : "",
    }
  );

  const hedgesEdge = buildCompositeSupportEdge(
    [
      {
        key: "ir_swaps",
        assertionId: "asr-iren-hw3-parent-hedge-ir",
        state: hedgeIrState,
        shortTitle: "Interim IR Swaps",
        shortCover: "SPV IR Swaps",
        shortWithheld: "IR swaps",
      },
      {
        key: "power_hedges",
        assertionId: "asr-iren-hw3-parent-hedge-power",
        state: hedgePowerState,
        shortTitle: "Interim Power Hedges",
        shortCover: "SPV Power Hedges",
        shortWithheld: "Power hedges",
      },
    ],
    {
      titleBoth: sources.s2 ? "Interim Hedges (T1 transferred)" : "Interim Hedge Support",
      titleSinglePrefix: "Interim hedge",
      absentTitle: "No interim hedge support in scope",
      exhibitSuffix: "",
    }
  );

  // Review-state-aware SPV dual-capacity description (checks BOTH DDTL borrower AND USPP issuer!)
  const bActive = roles.ddtlBorrower.status === "accepted" || roles.ddtlBorrower.status === "proposed";
  const iActive = roles.usppIssuer.status === "accepted" || roles.usppIssuer.status === "proposed";
  let spvSub1;
  if (bActive && iActive) {
    spvSub1 = "Dual role: DDTL Borrower + USPP Issuer";
  } else if (bActive && roles.usppIssuer.status === "rejected") {
    spvSub1 = "DDTL Borrower · USPP issuer rejected";
  } else if (bActive) {
    spvSub1 = "DDTL Borrower · USPP issuer unavailable";
  } else if (iActive && roles.ddtlBorrower.status === "rejected") {
    spvSub1 = "USPP Issuer · DDTL borrower rejected";
  } else if (iActive) {
    spvSub1 = "USPP Issuer · DDTL borrower unavailable";
  } else if (roles.ddtlBorrower.status === "rejected" || roles.usppIssuer.status === "rejected") {
    spvSub1 = "Borrower/issuer assertions rejected";
  } else {
    spvSub1 = "Financing SPV (roles unavailable)";
  }

  // Review-state-aware Equity Pledgor description (NEVER asserts pledgor when rejected or absent!)
  let pledgorSub1;
  let pledgorSub2;
  if (roles.equityPledge.status === "accepted") {
    pledgorSub1 = "100% SPV Equity Pledgor";
    pledgorSub2 = "NOT a debt guarantor";
  } else if (roles.equityPledge.status === "proposed") {
    pledgorSub1 = "100% SPV Equity Pledgor (Pending)";
    pledgorSub2 = "NOT a debt guarantor";
  } else if (roles.equityPledge.status === "rejected") {
    pledgorSub1 = "Equity pledge assertion rejected";
    pledgorSub2 = "Role withheld from diagram";
  } else {
    pledgorSub1 = "Holdings entity";
    pledgorSub2 = "No equity pledge evidenced at cutoff";
  }

  // Review-state-aware Manager & Customer descriptions
  const mgrActive = roles.manager.status === "accepted" || roles.manager.status === "proposed";
  const mgrSub1 = mgrActive
    ? "MSA Manager" + (roles.manager.status === "proposed" ? " (Pending)" : "")
    : roles.manager.status === "rejected"
      ? "Manager assertion rejected"
      : "Manager role unavailable";
  const mgrSub2 = mgrActive ? "Distinct from SPV & Equity Pledgor" : "Withheld / not evidenced";

  const custActive = roles.customer.status === "accepted" || roles.customer.status === "proposed";
  const custSub1 = custActive
    ? `GPU Customer (${sources.s6 ? "Nov 2, 2025 SOW" : "Nov 2, 2025 contract"})`
    : roles.customer.status === "rejected"
      ? "Customer assertion rejected"
      : "Customer role unavailable";
  const custSub2 = custActive ? "NOT borrower, lessee, or guarantor" : "Role withheld";

  const ddtlCap = rows.contractual_capacity?.ddtl;
  const ddtlPrin = rows.outstanding_principal?.ddtl;
  const usppCap = rows.contractual_capacity?.uspp;
  const usppPrin = rows.outstanding_principal?.uspp;
  const usppEscrow = rows.escrow_restricted_proceeds?.uspp;
  const capRoundedTag = rows.contractual_capacity?.precisionNote === "rounded_initial_disclosure" ? " (rounded 8-K)" : "";

  const ddtlSub1 = `${ddtlCap != null ? `${fmtUsdMillionsExact(ddtlCap)} cap.${capRoundedTag}` : "Cap. unavailable"} · ${ddtlPrin != null ? `${fmtUsdMillionsExact(ddtlPrin)} prin. (${reportingDateShort})` : `Prin. unavailable (${reportingDateShort})`}`;
  const ddtlSub2 = `${ddtlSpreadStr}${ddtlUndrawnStr ? ` · ${ddtlUndrawnStr}` : ""} · ≤ Dec 31, 2031`;

  const usppTitle = `${usppCouponStr ? `${usppCouponStr} ` : ""}USPP Senior Notes${sources.s4 ? " (Ex. 10.36)" : ""}`;
  const usppSub1 = `${usppCap != null ? `${fmtUsdMillionsExact(usppCap)} cap.` : "Cap. unavailable"} · ${usppPrin != null ? `${fmtUsdMillionsExact(usppPrin)} prin. (${reportingDateShort})` : `Prin. unavailable (${reportingDateShort})`}`;
  const usppSub2 = `${usppEscrow != null ? `${fmtUsdMillionsExact(usppEscrow)} escrow · ` : ""}${usppCouponStr ? `${usppCouponStr} Fixed` : "Fixed coupon N/A"} · ≤ Dec 31, 2031`;

  return {
    facts: f,
    reconciliation: rec,
    parent: {
      entityId: "ent-iren-limited",
      title: "IREN Limited (IREN · AU)",
      sub1: "Indirect Parent · Not legal borrower or note issuer",
    },
    spv: {
      entityId: "ent-iren-hw3-llc",
      title: "IE US Hardware 3 LLC (DE SPV)",
      sub1: spvSub1,
      sub2: "GPU Provider to Microsoft (Childress, TX)",
      borrowerStatus: roles.ddtlBorrower.status,
      issuerStatus: roles.usppIssuer.status,
    },
    pledgor: {
      entityId: "ent-iren-hw3-holdings-llc",
      title: "IE US Hardware 3 Holdings LLC",
      sub1: pledgorSub1,
      sub2: pledgorSub2,
      status: roles.equityPledge.status,
      visibleAtCutoff: Boolean(model.snapshot?.entities?.some((e) => e.entityId === "ent-iren-hw3-holdings-llc")),
    },
    manager: {
      entityId: "ent-iren-dev-holdings-3-inc",
      title: "IE US Development Holdings 3 Inc.",
      sub1: mgrSub1,
      sub2: mgrSub2,
      status: roles.manager.status,
    },
    customer: {
      entityId: "ent-microsoft-corp",
      title: "Microsoft Corporation",
      sub1: custSub1,
      sub2: custSub2,
      status: roles.customer.status,
    },
    agent: {
      entityId: "ent-csc-delaware-trust",
      title: "CSC Delaware Trust Company",
      sub1:
        roles.agent.status === "accepted" || roles.agent.status === "proposed"
          ? "Admin / Intercreditor / Note / Collateral Agent"
          : "Agent role withheld / unavailable",
      status: roles.agent.status,
    },
    ddtl: {
      instrumentId: "ins-iren-hw3-ddtl",
      title: `DDTL Credit Agreement${sources.s3 ? " (Ex. 10.35)" : ""}`,
      sub1: ddtlSub1,
      sub2: ddtlSub2,
      borrowerStatus: roles.ddtlBorrower.status,
    },
    uspp: {
      instrumentId: "ins-iren-hw3-uspp",
      title: usppTitle,
      sub1: usppSub1,
      sub2: usppSub2,
      issuerStatus: roles.usppIssuer.status,
    },
    cta: {
      instrumentId: "ins-iren-hw3-cta",
      title: `Common Terms & Shared Security${sources.s5 ? " (Ex. 10.37)" : ""}`,
      sub1: "Shared liens & covenants (zero duplicate debt)",
    },
    edges: {
      remarketing: remktEdge,
      msa: msaEdge,
      hedges: hedgesEdge,
    },
  };
}

/**
 * Interactive Hardware 3 Legal Map SVG (one SPV in two debt capacities, shared CTA,
 * targeted connections from each parent-support obligation to its exact covered party/instruments,
 * zero overlapping arrows over band headers, plus accessible text summary).
 */
export function buildIrenHw3StructureSvg(model, activeSelection, onSelect) {
  const wrap = el("div", "issuer-svg-wrap");
  wrap.id = "issuer-diagram-card";
  wrap.tabIndex = -1;

  const diag = deriveIrenStructureDiagramModel(model);
  const { sources, usppCouponStr } = diag.facts;

  const svg = svgEl("svg", {
    viewBox: "0 0 1060 448",
    class: "issuer-structure-svg",
    role: "img",
    "aria-label":
      "IREN Hardware 3 legal entity and financing map showing IE US Hardware 3 LLC, Equity Pledgor, MSA Manager, Microsoft Customer, debt instruments, Common Terms Agreement, and targeted conditional parent support channels",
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
  addMarker("iren-arrow-accent", "issuer-svg-arrow-accent");
  addMarker("iren-arrow-muted", "issuer-svg-arrow-muted");
  addMarker("iren-arrow-amber", "issuer-svg-arrow-amber");
  svg.appendChild(defs);

  // Band 1: Indirect Corporate Parent
  svg.appendChild(svgEl("rect", { x: 14, y: 10, width: 1032, height: 78, rx: 10, class: "issuer-svg-band issuer-svg-band-parent" }));
  svg.appendChild(svgEl("text", { x: 28, y: 27, class: "issuer-svg-band-label" }, "INDIRECT CORPORATE PARENT (NOT BORROWER — SCOPED SUPPORT ONLY)"));

  // Band 2: Financing SPV, Equity Pledgor, Manager & Commercial Customer (right-aligned label clears x=356, x=454, x=678 arrows!)
  svg.appendChild(svgEl("rect", { x: 14, y: 174, width: 1032, height: 104, rx: 10, class: "issuer-svg-band issuer-svg-band-spv" }));
  svg.appendChild(svgEl("text", { x: 1032, y: 191, "text-anchor": "end", class: "issuer-svg-band-label" }, "PLEDGOR, FINANCING SPV, MANAGER & CUSTOMER"));

  // Band 3: Separate Debt Instruments + Shared Common Terms Agreement (right-aligned label clears x=188 & x=530 arrows!)
  svg.appendChild(svgEl("rect", { x: 14, y: 306, width: 1032, height: 130, rx: 10, class: "issuer-svg-band issuer-svg-band-direct" }));
  svg.appendChild(svgEl("text", { x: 1032, y: 323, "text-anchor": "end", class: "issuer-svg-band-label" }, "SEPARATE DEBT INSTRUMENTS & SHARED COMMON TERMS"));

  // 3 Conditional Parent Support Pills with explicit targeted arrows to the exact covered party!
  // Pill 1 (Remarketing & Refund) -> SPV (x=360, y=202)
  // Pill 2 (Interim Hedges) -> SPV (x=456, y=202)
  // Pill 3 (MSA Performance) -> Manager IE US Development Holdings 3 Inc. (x=678, y=202)
  const supportPills = [
    { x: 24, w: 326, edge: diag.edges.remarketing, targetIns: "ins-iren-hw3-guar-remarketing", id: "remkt", targetX: 356 },
    { x: 366, w: 326, edge: diag.edges.hedges, targetIns: "ins-iren-hw3-hedges", id: "hedges", targetX: 454 },
    { x: 708, w: 328, edge: diag.edges.msa, targetIns: "ins-iren-hw3-guar-msa", id: "msa", targetX: 678 },
  ];
  for (const sp of supportPills) {
    const cx = sp.x + sp.w / 2;
    if (sp.edge.show) {
      const eCls = sp.edge.status === "accepted" ? "issuer-svg-edge issuer-svg-edge-guar" : "issuer-svg-edge issuer-svg-edge-badacts";
      const marker = sp.edge.status === "accepted" ? "url(#iren-arrow-amber)" : "url(#iren-arrow-muted)";
      // Parent (530, 80) -> Pill top (cx, 102)
      svg.appendChild(svgEl("path", { d: `M 530 80 L ${cx} 102`, class: eCls }));
      // Pill bottom (cx, 144) -> clean elbow in gutter (y=158) -> exact covered entity box top (targetX, 202)
      svg.appendChild(
        svgEl("path", {
          d: `M ${cx} 144 L ${cx} 158 L ${sp.targetX} 158 L ${sp.targetX} 200`,
          class: eCls,
          "marker-end": marker,
        })
      );
    }
    const gPill = svgEl("g", {
      class: "issuer-svg-node",
      tabindex: "0",
      role: "button",
      "aria-label": `${sp.edge.label} — ${sp.edge.targetNote} — click to inspect agreement`,
      "data-edge-id": `iren-edge-${sp.id}`,
      "data-edge-status": sp.edge.status,
      "data-eligible-obligations": (sp.edge.eligibleObligations || []).map((o) => o.assertionId).join(","),
      "data-withheld-obligations": (sp.edge.withheldObligations || []).map((o) => `${o.assertionId}:${o.status}`).join(","),
    });
    const pillCls = sp.edge.show
      ? sp.edge.status === "accepted"
        ? "issuer-svg-edge-pill issuer-svg-pill-amber"
        : "issuer-svg-edge-pill"
      : "issuer-svg-edge-pill issuer-svg-pill-absent";
    gPill.appendChild(svgEl("rect", { x: sp.x, y: 102, width: sp.w, height: 42, rx: 6, class: pillCls }));
    gPill.appendChild(
      svgEl(
        "text",
        { x: cx, y: 119, "text-anchor": "middle", class: sp.edge.status === "accepted" ? "issuer-svg-edge-text-amber" : "issuer-svg-edge-text-muted" },
        sp.edge.label
      )
    );
    gPill.appendChild(
      svgEl(
        "text",
        { x: cx, y: 135, "text-anchor": "middle", class: "issuer-svg-node-meta" },
        sp.edge.targetNote
      )
    );
    const trigger = () => onSelect("instrument", sp.targetIns);
    gPill.addEventListener("click", trigger);
    gPill.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        trigger();
      }
    });
    svg.appendChild(gPill);
  }

  // Clean elbow connectors in the 28px gutter (y=278..306) so ZERO arrows cross the Band 3 header!
  // SPV -> DDTL (only accent-drawn when DDTL borrower assertion is accepted/proposed)
  const ddtlEdgeActive = diag.ddtl.borrowerStatus === "accepted" || diag.ddtl.borrowerStatus === "proposed";
  const usppEdgeActive = diag.uspp.issuerStatus === "accepted" || diag.uspp.issuerStatus === "proposed";
  if (ddtlEdgeActive) {
    svg.appendChild(
      svgEl("path", {
        d: "M 366 268 L 366 290 L 188 290 L 188 332",
        class: "issuer-svg-edge issuer-svg-edge-direct",
        "marker-end": "url(#iren-arrow-accent)",
      })
    );
  }
  if (usppEdgeActive) {
    svg.appendChild(
      svgEl("path", {
        d: "M 454 268 L 454 290 L 530 290 L 530 332",
        class: "issuer-svg-edge issuer-svg-edge-direct",
        "marker-end": "url(#iren-arrow-accent)",
      })
    );
  }
  // Equity Pledgor -> SPV (drawn only when equity pledge assertion is accepted/proposed)
  if (diag.pledgor.status === "accepted" || diag.pledgor.status === "proposed") {
    svg.appendChild(
      svgEl("path", {
        d: "M 258 235 L 270 235",
        class: "issuer-svg-edge issuer-svg-edge-muted",
        "marker-end": "url(#iren-arrow-muted)",
      })
    );
  }
  // CTA -> Band 3 / shared security link
  svg.appendChild(svgEl("path", { d: "M 708 355 L 694 355", class: "issuer-svg-edge issuer-svg-edge-muted" }));

  const addBox = ({ x, y, w, h, title, sub1, sub2, kind, id, accentClass = "" }) => {
    const isSel = activeSelection.kind === kind && activeSelection.id === id;
    const g = svgEl("g", {
      class: `issuer-svg-node${isSel ? " is-selected" : ""}${accentClass ? ` ${accentClass}` : ""}`,
      tabindex: "0",
      role: "button",
      "aria-pressed": isSel ? "true" : "false",
      "aria-label": `${title}${sub1 ? ` — ${sub1}` : ""}${sub2 ? ` (${sub2})` : ""}`,
      "data-node-kind": kind,
      "data-node-id": id,
    });
    g.appendChild(svgEl("rect", { x, y, width: w, height: h, rx: 8, class: "issuer-svg-node-box" }));
    g.appendChild(svgEl("text", { x: x + 10, y: y + 19, class: "issuer-svg-node-title" }, title));
    if (sub1) g.appendChild(svgEl("text", { x: x + 10, y: y + 36, class: "issuer-svg-node-sub" }, sub1));
    if (sub2) g.appendChild(svgEl("text", { x: x + 10, y: y + 52, class: "issuer-svg-node-meta" }, sub2));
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

  // Parent
  addBox({ x: 340, y: 34, w: 380, h: 46, title: diag.parent.title, sub1: diag.parent.sub1, kind: "entity", id: diag.parent.entityId, accentClass: "is-parent-node" });

  // Band 2: Pledgor, SPV, Manager, Microsoft
  addBox({ x: 24, y: 202, w: 234, h: 66, title: diag.pledgor.title, sub1: diag.pledgor.sub1, sub2: diag.pledgor.sub2, kind: "entity", id: diag.pledgor.entityId });
  addBox({ x: 270, y: 202, w: 268, h: 66, title: diag.spv.title, sub1: diag.spv.sub1, sub2: diag.spv.sub2, kind: "entity", id: diag.spv.entityId, accentClass: "is-accent-node" });
  addBox({ x: 550, y: 202, w: 256, h: 66, title: diag.manager.title, sub1: diag.manager.sub1, sub2: diag.manager.sub2, kind: "entity", id: diag.manager.entityId });
  addBox({ x: 818, y: 202, w: 218, h: 66, title: diag.customer.title, sub1: diag.customer.sub1, sub2: diag.customer.sub2, kind: "entity", id: diag.customer.entityId });

  // Band 3: DDTL, USPP Notes, CTA, CSC Agent
  addBox({ x: 24, y: 334, w: 328, h: 86, title: diag.ddtl.title, sub1: diag.ddtl.sub1, sub2: diag.ddtl.sub2, kind: "instrument", id: diag.ddtl.instrumentId, accentClass: "is-accent-node" });
  addBox({ x: 366, y: 334, w: 328, h: 86, title: diag.uspp.title, sub1: diag.uspp.sub1, sub2: diag.uspp.sub2, kind: "instrument", id: diag.uspp.instrumentId, accentClass: "is-accent-node" });
  addBox({ x: 708, y: 334, w: 328, h: 42, title: diag.cta.title, sub1: diag.cta.sub1, kind: "instrument", id: diag.cta.instrumentId });
  addBox({ x: 708, y: 382, w: 328, h: 40, title: diag.agent.title, sub1: diag.agent.sub1, kind: "entity", id: diag.agent.entityId });

  const scrollHint = el("div", "issuer-svg-scroll-hint", "Swipe diagram horizontally to view all entities and agreements ↔");
  scrollHint.setAttribute("aria-hidden", "true");
  wrap.appendChild(scrollHint);

  const svgScroll = el("div", "issuer-svg-scroll");
  svgScroll.appendChild(svg);
  wrap.appendChild(svgScroll);

  // Equivalent keyboard-accessible plain-text role map (strictly derived from live model state!)
  const textDetails = el("details", "issuer-tech-details");
  textDetails.appendChild(el("summary", "issuer-tech-summary", "Accessible Text Summary of Hardware 3 Legal Structure & Creditor Classes"));
  const ul = el("ul", "issuer-lim-list");
  for (const line of [
    `IREN Limited (Indirect Parent): ${diag.parent.sub1}. Parent obligations arise strictly from eligible scoped support agreements — Remarketing: ${diag.edges.remarketing.label} (${diag.edges.remarketing.targetNote}); MSA: ${diag.edges.msa.label} (${diag.edges.msa.targetNote}); Hedges: ${diag.edges.hedges.label} (${diag.edges.hedges.targetNote}).`,
    `IE US Hardware 3 LLC (Financing SPV): ${diag.spv.sub1}; ${diag.spv.sub2}.`,
    `IE US Hardware 3 Holdings LLC: ${diag.pledgor.sub1} — ${diag.pledgor.sub2}.`,
    `IE US Development Holdings 3 Inc.: ${diag.manager.sub1} (${diag.manager.sub2}).`,
    `Microsoft Corporation: ${diag.customer.sub1} (${diag.customer.sub2}).`,
    `CSC Delaware Trust Company: ${diag.agent.sub1} — distinct from actual bank lenders, institutional note purchasers, and hedge counterparties.`,
    `${diag.ddtl.title}: ${diag.ddtl.sub1}; ${diag.ddtl.sub2}.`,
    `${diag.uspp.title}: ${diag.uspp.sub1}; ${diag.uspp.sub2}.${usppCouponStr && sources.s4 ? ` Notes accrue ${usppCouponStr} fixed interest from Escrow Funding Date.` : ""}`,
  ]) {
    ul.appendChild(el("li", "", line));
  }
  textDetails.appendChild(ul);
  wrap.appendChild(textDetails);

  wrap.appendChild(
    el(
      "p",
      "issuer-svg-caption",
      "Click any entity, debt instrument, or support pill above to inspect its sourced legal assertions and SEC filing clauses below."
    )
  );
  return wrap;
}

/**
 * Opening orientation + Date-Aligned Funding Reconciliation + Separate Subsequent Events.
 */
export function renderIrenOpeningBriefAndReconciliation(model, uiState, onNavigate) {
  const frag = document.createDocumentFragment();
  const f = deriveIrenViewFacts(model);
  const { rec, rows, pricing, sources, usppCouponStr, ddtlEffStr, usppEffStr, roundedBaseline, priorComparison } = f;

  if (rec.status === "error") {
    const errCard = el("section", "issuer-card");
    errCard.appendChild(el("p", "issuer-error-msg", rec.error?.message || "Hardware 3 reconciliation unavailable."));
    frag.appendChild(errCard);
    return frag;
  }

  const capPkg = rows.contractual_capacity?.package;
  const prinPkg = rows.outstanding_principal?.package;
  const escUspp = rows.escrow_restricted_proceeds?.uspp;

  // 1. Compact evidence-derived orientation card (strictly derived from selected cutoff observations!)
  const orientCard = el("section", "issuer-card issuer-iren-orientation");
  orientCard.id = "iren-orientation-card";
  const topRow = el("div", "issuer-table-head-row");
  topRow.appendChild(
    el(
      "h3",
      "issuer-section-title",
      `Case Study Summary — ${f.reportingDateLong} (Dated Case Study · Filings through ${f.latestCutoffLong})`
    )
  );
  const quickBtns = el("div", "issuer-card-actions");
  const ddtlBtn = el("button", "btn btn-outline btn-sm", "Inspect DDTL Leg →");
  ddtlBtn.type = "button";
  ddtlBtn.addEventListener("click", () => onNavigate({ tab: "credit", scopeKind: "instrument", scopeId: "ins-iren-hw3-ddtl" }));
  const usppBtn = el("button", "btn btn-outline btn-sm", "Inspect USPP Notes Leg →");
  usppBtn.type = "button";
  usppBtn.addEventListener("click", () => onNavigate({ tab: "credit", scopeKind: "instrument", scopeId: "ins-iren-hw3-uspp" }));
  const suppBtn = el("button", "btn btn-primary btn-sm", "Who can call on IREN Limited? →");
  suppBtn.type = "button";
  suppBtn.addEventListener("click", () => onNavigate({ tab: "support" }));
  quickBtns.append(ddtlBtn, usppBtn, suppBtn);
  topRow.appendChild(quickBtns);
  orientCard.appendChild(topRow);

  const sentences = [];
  if (prinPkg != null && capPkg != null && rows.outstanding_principal?.complete && rows.contractual_capacity?.complete) {
    sentences.push(
      `At ${f.reportingDateLong}, Hardware 3 reported ${fmtUsdBillionsCompact(prinPkg)} (${fmtUsdMillionsExact(prinPkg)}) in outstanding principal against ${fmtUsdBillionsCompact(capPkg)} (${fmtUsdMillionsExact(capPkg)}) of commitments.`
    );
  } else if (capPkg != null && rows.contractual_capacity?.complete) {
    const capQual = rows.contractual_capacity?.precisionNote === "rounded_initial_disclosure" ? " (initial Form 8-K rounded disclosure)" : "";
    const prinReason =
      rec.status === "dimension_mismatch"
        ? "withheld due to incompatible currency or unit dimensions"
        : "unavailable at this cutoff";
    sentences.push(
      `At ${f.reportingDateLong}, Hardware 3 contractual capacity was ${fmtUsdBillionsCompact(capPkg)} (${fmtUsdMillionsExact(capPkg)})${capQual}; combined USD outstanding principal across both legs is ${prinReason}.`
    );
  }
  if (escUspp != null) {
    sentences.push(
      `Of the notes already issued, ${fmtUsdBillionsCompact(escUspp)} (${fmtUsdMillionsExact(escUspp)}) of proceeds remained in restricted escrow${usppCouponStr ? ` while accruing ${usppCouponStr} fixed interest from issuance` : ""}.`
    );
  }
  sentences.push(
    "The loan and notes share collateral under the Common Terms Agreement, while IREN Limited's parent obligations depend on the specific agreement and tranche (all legal assertions currently pending editorial review)."
  );
  orientCard.appendChild(el("p", "issuer-iren-lead", sentences.join(" ")));

  if (rec.status === "dimension_mismatch" || rec.status === "reconciliation_discrepancy") {
    const headAlert = el("div", "issuer-unavailable-box");
    headAlert.id = "iren-headline-reconciliation-alert";
    headAlert.setAttribute("role", "alert");
    if (rec.status === "dimension_mismatch") {
      headAlert.appendChild(el("strong", "", "Reconciliation halted (incompatible currency or unit): "));
      headAlert.appendChild(
        document.createTextNode(
          `${(rec.dimensionErrors || []).map((e) => e.message).join(" ")} Affected USD totals are withheld below.`
        )
      );
    } else {
      headAlert.appendChild(el("strong", "", "Reconciliation discrepancy flagged: "));
      headAlert.appendChild(
        document.createTextNode(
          `Reported figures are preserved separately from the failed check: ${(rec.reconciliationDiscrepancies || []).map((d) => d.message).join(" ")}`
        )
      );
    }
    orientCard.appendChild(headAlert);
  }

  const scopeLine = el("p", "issuer-muted");
  scopeLine.appendChild(el("strong", "", "Bounded Case Study Scope: "));
  const exclusionsNote = sources.s8
    ? "Explicitly excludes recourse GPU Financings 2.0 ($2,447M) and 3.0 ($363M), consolidated convertible notes, and unrelated facilities."
    : "Bounded strictly to GPU Financing 1.0 (IE US Hardware 3 LLC at Childress, Texas) and excludes unrelated parent or affiliate facilities.";
  scopeLine.appendChild(
    document.createTextNode(
      `Covers GPU Financing 1.0 (IE US Hardware 3 LLC at Childress, Texas) as of ${f.reportingDateLong} with filings through ${f.latestCutoffLong} (snapshot date ${model.asOf}). ${exclusionsNote}`
    )
  );
  orientCard.appendChild(scopeLine);
  frag.appendChild(orientCard);

  // 2. Date-Aligned Funding & Balance Reconciliation Table
  const reconCard = el("section", "issuer-card");
  reconCard.id = "iren-reconciliation-card";
  reconCard.appendChild(
    el(
      "h3",
      "issuer-section-title",
      `${f.reportingDateLong} Funding Reconciliation (USD millions, issuer-reported precision)`
    )
  );

  if ((rec.dimensionErrors || []).length > 0) {
    const warn = el("div", "issuer-unavailable-box");
    warn.id = "iren-reconciliation-dimension-alert";
    warn.setAttribute("role", "alert");
    warn.appendChild(el("strong", "", "Incompatible currency or unit rejected: "));
    warn.appendChild(
      document.createTextNode(
        `${rec.dimensionErrors.map((e) => e.message).join(" ")} Affected USD millions cells, package totals, and derived differences are withheld rather than summing incompatible dimensions.`
      )
    );
    reconCard.appendChild(warn);
  }

  if ((rec.reconciliationDiscrepancies || []).length > 0) {
    const warn = el("div", "issuer-unavailable-box");
    warn.id = "iren-reconciliation-discrepancy-alert";
    warn.setAttribute("role", "alert");
    warn.appendChild(el("strong", "", "Reconciliation discrepancy detected (reported figures shown separately from failed check): "));
    warn.appendChild(document.createTextNode(rec.reconciliationDiscrepancies.map((d) => d.message).join(" ")));
    reconCard.appendChild(warn);
  }

  if (rec.status === "incomplete_reconciliation" || (rec.missingLegs || []).length > 0) {
    const warn = el("div", "issuer-unavailable-box");
    warn.setAttribute("role", "alert");
    warn.appendChild(el("strong", "", "Incomplete reconciliation: "));
    warn.appendChild(
      document.createTextNode(
        `One or more leg observations on ${rec.reportingDate} are missing (${rec.missingLegs.join(", ")}). Affected package totals and derived differences are withheld rather than backfilled from earlier periods.`
      )
    );
    reconCard.appendChild(warn);
  }

  const fmtCellWithStale = (val, status, staleObs, incompatObs) => {
    const fragCell = document.createDocumentFragment();
    if (status === "not_applicable") {
      fragCell.appendChild(document.createTextNode("Not applicable"));
      return fragCell;
    }
    if (status === "incompatible_currency" || status === "incompatible_unit") {
      const label = status === "incompatible_currency" ? "Withheld (incompatible currency)" : "Withheld (incompatible unit)";
      fragCell.appendChild(document.createTextNode(label));
      if (incompatObs) {
        const rawParts = [
          incompatObs.value != null ? String(incompatObs.value) : null,
          incompatObs.currency || null,
          incompatObs.unit || null,
        ].filter(Boolean);
        fragCell.appendChild(
          el("div", "issuer-cell-sub", `Rejected input: ${rawParts.join(" ")} (not mixed into USD $M)`)
        );
      }
      return fragCell;
    }
    if (val === null || val === undefined) {
      fragCell.appendChild(document.createTextNode("Unavailable"));
      if (staleObs && staleObs.value != null && staleObs.observedOn) {
        fragCell.appendChild(
          el(
            "div",
            "issuer-cell-sub",
            `Prior only: ${fmtUsdMillionsExact(staleObs.value)} on ${staleObs.observedOn} (not mixed)`
          )
        );
      }
      return fragCell;
    }
    fragCell.appendChild(document.createTextNode(Number(val).toLocaleString("en-US", { maximumFractionDigits: 2 })));
    return fragCell;
  };

  const tableWrap = el("div", "table-wrap");
  tableWrap.tabIndex = 0;
  const table = el("table", "issuer-table");
  const thead = el("thead", "");
  const htr = el("tr", "");
  for (const col of [`Measure (as of ${f.reportingDateShort})`, "DDTL ($M)", "USPP Senior Notes ($M)", "Package ($M)", "Primary Evidence"]) {
    htr.appendChild(el("th", "", col));
  }
  thead.appendChild(htr);
  table.appendChild(thead);

  const capRow = rows.contractual_capacity || {};
  const cfRow = rows.cumulative_funded_or_issued || {};
  const remRow = rows.remaining_commitment || {};
  const prinRow = rows.outstanding_principal || {};
  const escRow = rows.escrow_restricted_proceeds || {};
  const derRow = rows.funded_less_principal_derived || {};

  const capEvidence = [sources.s1 && "S1", sources.s2 && "S2 Note 23", sources.s3 && "S3 §1.01", sources.s4 && "S4 §1.1", sources.s8 && "S8 MD&A"].filter(Boolean).join(", ");
  const balEvidence = sources.s8 ? "S8 Note 19 & MD&A" : sources.s2 ? "S2 Note 23" : "Not yet disclosed at cutoff";

  const rowSpecs = [
    {
      key: "contractual_capacity",
      label: capRow.precisionNote === "rounded_initial_disclosure" ? "Contractual capacity (rounded Form 8-K)" : "Contractual capacity (executed precision)",
      evidence: capEvidence || "Primary SEC filing",
      explain:
        roundedBaseline && roundedBaseline.isPrecisionRefined
          ? `Executed contractual commitments (${fmtUsdMillionsExact(capRow.ddtl)} DDTL + ${fmtUsdMillionsExact(capRow.uspp)} USPP = ${fmtUsdMillionsExact(capRow.package)}). Separate from the historical Jun 1, 2026 Form 8-K rounded disclosure (${fmtUsdMillionsExact(roundedBaseline.ddtl)} DDTL / ${fmtUsdMillionsExact(roundedBaseline.package)} package) — exact capacity reflects contractual precision, NOT a $45M upsizing.`
          : `Initial Form 8-K rounded commitments (${fmtUsdMillionsExact(capRow.ddtl)} DDTL + ${fmtUsdMillionsExact(capRow.uspp)} USPP = ${fmtUsdMillionsExact(capRow.package)}).`,
    },
    {
      key: "cumulative_funded_or_issued",
      label: "Cumulative funded or issued",
      evidence: balEvidence,
      explain: `Cumulative gross DDTL borrowings (${fmtUsdMillionsExact(cfRow.ddtl)}) and cumulative gross USPP notes issued (${fmtUsdMillionsExact(cfRow.uspp)}) strictly as of ${f.reportingDateLong}.`,
    },
    {
      key: "remaining_commitment",
      label: "Remaining commitments (subject to conditions)",
      evidence: balEvidence,
      explain: `Unfunded commitments strictly as of ${f.reportingDateLong}: ${fmtUsdMillionsExact(remRow.ddtl)} DDTL and ${fmtUsdMillionsExact(remRow.uspp)} USPP (subject to conditions precedent through May 29, 2027, subject to extensions).`,
    },
    {
      key: "outstanding_principal",
      label: "Outstanding principal",
      evidence: sources.s8 ? "S8 Note 19 debt table" : sources.s2 ? "S2 Note 23 debt table" : "Not yet disclosed at cutoff",
      explain: `Gross principal balance strictly as of ${f.reportingDateLong}: DDTL ${fmtUsdMillionsExact(prinRow.ddtl)}${ddtlEffStr ? ` (${ddtlEffStr} GAAP effective rate)` : ""}; USPP ${fmtUsdMillionsExact(prinRow.uspp)}${usppEffStr ? ` (${usppEffStr} GAAP effective rate)` : ""}; combined ${prinRow.complete ? fmtUsdMillionsExact(prinRow.package) : "incomplete (missing leg; prior-period balances are never mixed)"}.`,
    },
    {
      key: "escrow_restricted_proceeds",
      label: "Issued note proceeds in restricted escrow",
      evidence: sources.s8 ? "S8 MD&A p. 50; S4 §3.1 & §8.9" : sources.s4 ? "S4 §3.1 & §8.9 (balance not yet disclosed)" : "Not disclosed at cutoff",
      explain:
        escRow.uspp != null
          ? `${fmtUsdMillionsExact(escRow.uspp)} of issued USPP note proceeds sat in restricted escrow on ${f.reportingDateLong} pending release conditions${usppCouponStr ? ` while accruing ${usppCouponStr} fixed interest from issuance` : ""}. Escrow is a location/use of proceeds ONLY — it neither increases gross principal nor offsets gross debt or represents unrestricted cash.`
          : `No restricted USPP escrow balance is disclosed as of ${f.reportingDateLong}.`,
    },
    {
      key: "funded_less_principal_derived",
      label: "Derived difference: cumulative funded/issued less principal",
      evidence: derRow.complete ? `Derived from ${f.reportingDateShort} rows` : "Unavailable (matching leg inputs missing)",
      explain:
        derRow.complete
          ? `Derived difference at issuer-reported precision (${fmtUsdMillionsExact(derRow.ddtl)} DDTL, ${fmtUsdMillionsExact(derRow.uspp)} USPP, ${fmtUsdMillionsExact(derRow.package)} package) on ${f.reportingDateLong}. Never inferred from mixed-date inputs or used to fabricate an exact amortization schedule.`
          : "Derived difference requires both cumulative funded/issued and outstanding principal on the exact same reporting date; withheld where either input is unavailable.",
    },
  ];

  const tbody = el("tbody", "");
  for (const spec of rowSpecs) {
    const r = rows[spec.key] || {};
    const tr = el("tr", spec.key === "funded_less_principal_derived" ? "issuer-row-derived" : "");
    tr.dataset.measureKey = spec.key;
    const tdLbl = el("td", "");
    tdLbl.appendChild(el("strong", "", spec.label));
    const det = el("details", "issuer-inline-explain");
    det.appendChild(el("summary", "", "Explain measure"));
    det.appendChild(el("p", "issuer-muted", spec.explain));
    tdLbl.appendChild(det);
    tr.appendChild(tdLbl);

    const tdD = el("td", "num-col");
    tdD.appendChild(fmtCellWithStale(r.ddtl, r.ddtlStatus, r.ddtlStaleObservation, r.ddtlIncompatibleObservation));
    tr.appendChild(tdD);

    const tdU = el("td", "num-col");
    tdU.appendChild(fmtCellWithStale(r.uspp, r.usppStatus, r.usppStaleObservation, r.usppIncompatibleObservation));
    tr.appendChild(tdU);

    const tdP = el("td", "num-col");
    if ((r.dimensionErrors || []).length > 0) {
      tdP.textContent = "Withheld (dimension mismatch)";
      if (r.reportedAggregate && r.reportedAggregate.value != null) {
        tdP.appendChild(
          el(
            "div",
            "issuer-cell-sub",
            `Reported aggregate: ${fmtUsdMillionsExact(r.reportedAggregate.value)} (${r.reportedAggregate.reconciliationStatus})`
          )
        );
      }
    } else if (spec.key === "escrow_restricted_proceeds") {
      tdP.textContent = r.package != null ? `${Number(r.package).toLocaleString("en-US", { maximumFractionDigits: 2 })} (notes only)` : "Unavailable";
    } else if (r.complete && r.package != null) {
      tdP.textContent = Number(r.package).toLocaleString("en-US", { maximumFractionDigits: 2 });
    } else {
      tdP.textContent = "Incomplete (leg missing)";
      if (r.reportedAggregate && r.reportedAggregate.value != null) {
        tdP.appendChild(
          el(
            "div",
            "issuer-cell-sub",
            `Reported aggregate: ${fmtUsdMillionsExact(r.reportedAggregate.value)} (${r.reportedAggregate.reconciliationStatus})`
          )
        );
      }
    }
    tr.appendChild(tdP);
    tr.appendChild(el("td", "", spec.evidence));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  reconCard.appendChild(tableWrap);

  // Separate Historical Rounded vs Executed Precision + Prior-Period Comparison Strip (strictly cutoff-clean!)
  if (priorComparison || (roundedBaseline && roundedBaseline.isPrecisionRefined)) {
    const compStrip = el("div", "issuer-scope-note");
    compStrip.id = "iren-historical-precision-strip";
    const parts = [];
    if (priorComparison) {
      parts.push(
        `Prior reporting date (${fmtIsoDateLong(priorComparison.observedOn)}): ${fmtUsdMillionsExact(priorComparison.ddtl)} DDTL + ${fmtUsdMillionsExact(priorComparison.uspp)} USPP = ${fmtUsdMillionsExact(priorComparison.combined)} combined principal (kept separate from ${f.reportingDateShort}).`
      );
    }
    if (roundedBaseline && roundedBaseline.isPrecisionRefined) {
      parts.push(
        `Historical Rounded vs. Executed Precision: Jun 1, 2026 Form 8-K (S1) rounded capacity to ~${fmtUsdBillionsCompact(roundedBaseline.package)} (~${fmtUsdBillionsCompact(roundedBaseline.ddtl)} DDTL + ${fmtUsdBillionsCompact(roundedBaseline.uspp)} USPP); executed exhibits (Aug 27, 2026) establish exact ${fmtUsdMillionsExact(capRow.package)} (${fmtUsdMillionsExact(capRow.ddtl)} DDTL + ${fmtUsdMillionsExact(capRow.uspp)} USPP) — a precision refinement, not an upsizing.`
      );
    }
    compStrip.appendChild(el("strong", "", "Period Separation & Contractual Precision: "));
    compStrip.appendChild(document.createTextNode(parts.join(" ")));
    reconCard.appendChild(compStrip);
  }
  frag.appendChild(reconCard);

  // 3. Subsequent Events Panel (only shown when post-reporting-date subsequent events exist at this cutoff!)
  const octReplay = applyHw3October1Events(rec, rec.subsequentEvents || []);
  if (octReplay.appliedEvents.length > 0) {
    const octCard = el("section", "issuer-card issuer-iren-subsequent");
    octCard.id = "iren-october1-events-card";
    octCard.appendChild(
      el("h3", "issuer-section-title", `Subsequent Events — Post-${f.reportingDateLong} (Separate from ${f.reportingDateShort} Balances)`)
    );
    octCard.appendChild(
      el(
        "p",
        "issuer-muted",
        `Recorded as distinct dated events — neither rolls back into ${f.reportingDateLong} balances, and together they do NOT establish a post-event total principal balance without reconciling all intervening amortization.`
      )
    );
    const evGrid = el("div", "issuer-legs-grid");
    for (const ev of octReplay.appliedEvents) {
      const box = el("article", "issuer-leg-card");
      box.dataset.eventKey = ev.eventKey;
      const top = el("div", "issuer-leg-top");
      top.appendChild(el("span", "issuer-pill issuer-pill-neutral", `Event Date: ${ev.date || "—"}`));
      top.appendChild(
        el(
          "span",
          `issuer-pill ${ev.addsNewPrincipal ? "issuer-pill-accent" : "issuer-pill-amber"}`,
          ev.addsNewPrincipal ? "New Financing Borrowing" : "Escrow Release · $0 New Issuance"
        )
      );
      box.appendChild(top);
      const isKnownAmt = ev.amountUsdM !== null && ev.amountUsdM !== undefined;
      box.dataset.amountStatus = ev.amountStatus || (isKnownAmt ? "known" : "unknown");
      box.appendChild(
        el(
          "h4",
          "issuer-leg-title",
          ev.kind === "escrow_release"
            ? isKnownAmt
              ? `${fmtUsdMillionsExact(ev.amountUsdM)} Tranche 2 USPP Escrow Release`
              : "Tranche 2 USPP Escrow Release — Amount Unavailable (Withheld)"
            : isKnownAmt
              ? `${fmtUsdMillionsExact(ev.amountUsdM)} New DDTL Facility Borrowing`
              : "New DDTL Facility Borrowing — Amount Unavailable (Withheld)"
        )
      );
      let evBody;
      if (ev.kind === "escrow_release") {
        if (isKnownAmt && octReplay.postEventRestrictedEscrowUsdM !== null) {
          evBody = `Releases ${fmtUsdMillionsExact(ev.amountUsdM)} of previously issued Tranche 2 note proceeds from restricted escrow (reducing restricted escrow from ${fmtUsdMillionsExact(octReplay.sep30Unchanged.usppRestrictedEscrow)} to ${fmtUsdMillionsExact(octReplay.postEventRestrictedEscrowUsdM)}). Creates $0 of new issued principal.`;
        } else if (isKnownAmt) {
          evBody = `Releases ${fmtUsdMillionsExact(ev.amountUsdM)} of previously issued Tranche 2 note proceeds from restricted escrow (post-release restricted escrow balance unavailable). Creates $0 of new issued principal.`;
        } else {
          evBody = `Escrow release amount is unavailable (${ev.amountReason || ev.amountStatus || "unknown"}); both the release amount and post-release restricted escrow balance are withheld rather than assuming $0 released or carrying forward ${fmtUsdMillionsExact(octReplay.sep30Unchanged.usppRestrictedEscrow)} unchanged. Creates $0 of new issued principal.`;
        }
      } else {
        evBody = isKnownAmt
          ? `Draws ${fmtUsdMillionsExact(ev.amountUsdM)} of new principal under the DDTL Facility. Separate from the USPP escrow release; post-event total principal remains undisclosed pending full intervening amortization reconciliation.`
          : `New DDTL borrowing draw amount is unavailable (${ev.amountReason || ev.amountStatus || "unknown"}); withheld rather than assuming $0 drawn. Separate from the USPP escrow release; post-event total principal remains undisclosed.`;
      }
      box.appendChild(el("p", "issuer-assertion-body", evBody));
      evGrid.appendChild(box);
    }
    octCard.appendChild(evGrid);
    frag.appendChild(octCard);
  }

  return frag;
}

/**
 * IREN Instruments & Covenants Tab add-on: focused leg quick-inspector (strictly derived from live
 * observations & review-state assertions), sourced covenant reference table, and navigation-only
 * `iren_hw3` model vintage callout.
 */
export function renderIrenInstrumentsAndCovenantsPanel(model, uiState, onStateChange) {
  const frag = document.createDocumentFragment();
  const f = deriveIrenViewFacts(model);
  const { pricing, roles, sources, usppCouponStr, ddtlSpreadStr, ddtlUndrawnStr, ddtlEffStr, usppEffStr } = f;

  const activeLegId =
    uiState.scopeId === "ins-iren-hw3-uspp" || uiState.scopeId === "ins-iren-hw3-ddtl"
      ? uiState.scopeId
      : "ins-iren-hw3-ddtl";

  // 1. Direct Debt-Leg Switcher & Terms Card (supports deep links ?tab=credit&instrument=ins-iren-hw3-ddtl / uspp)
  const legCard = el("section", "issuer-card");
  legCard.id = "iren-debt-legs-card";
  const headRow = el("div", "issuer-table-head-row");
  headRow.appendChild(el("h3", "issuer-section-title", "Hardware 3 Debt Instruments — Separate Legal Terms"));
  const swRow = el("div", "issuer-card-actions");
  const ddtlBtnLabel = `DDTL Facility${sources.s3 ? " (Ex. 10.35)" : ""}`;
  const usppBtnLabel = `${usppCouponStr ? `${usppCouponStr} ` : ""}USPP Notes${sources.s4 ? " (Ex. 10.36)" : ""}`;
  for (const [iid, lbl] of [
    ["ins-iren-hw3-ddtl", ddtlBtnLabel],
    ["ins-iren-hw3-uspp", usppBtnLabel],
  ]) {
    const b = el("button", `btn btn-sm ${activeLegId === iid ? "btn-primary" : "btn-outline"}`, lbl);
    b.type = "button";
    b.dataset.legSelect = iid;
    b.setAttribute("aria-pressed", activeLegId === iid ? "true" : "false");
    b.addEventListener("click", () => onStateChange({ scopeKind: "instrument", scopeId: iid }));
    swRow.appendChild(b);
  }
  headRow.appendChild(swRow);
  legCard.appendChild(headRow);

  const legEnv = getEnvFor(model, activeLegId);
  const ins = legEnv?.records?.instrument;
  if (ins) {
    const detail = el("div", "issuer-pos-drawer");
    detail.dataset.activeLegInstrument = activeLegId;
    const isDdtl = activeLegId === "ins-iren-hw3-ddtl";
    detail.appendChild(
      el("h4", "issuer-inspector-title", isDdtl ? ins.label : `${ins.label}${usppCouponStr ? ` — ${usppCouponStr} Fixed` : ""}`)
    );

    // Review-state-aware Legal Obligor Capacity (NEVER hardcodes Borrower/Issuer when rejected!)
    const roleState = isDdtl ? roles.ddtlBorrower : roles.usppIssuer;
    const roleName = isDdtl ? "Borrower" : "Issuer";
    let obligorText;
    if (roleState.status === "accepted") obligorText = `IE US Hardware 3 LLC as ${roleName} (Confirmed)`;
    else if (roleState.status === "proposed") obligorText = `IE US Hardware 3 LLC as ${roleName} (Pending editorial review)`;
    else if (roleState.status === "rejected") obligorText = `${roleName} assertion rejected (withheld)`;
    else obligorText = `${roleName} status unavailable`;

    const contractualPricingText = isDdtl
      ? `${ddtlSpreadStr}${ddtlUndrawnStr ? ` (${ddtlUndrawnStr}${sources.s3 ? " per Ex. 10.35 §2.10(c)" : ""})` : ""}${pricing.ddtlRatingGrid ? `; rating grid ${pricing.ddtlRatingGrid}` : ""}`
      : `${usppCouponStr ? `${usppCouponStr} Fixed` : "Fixed coupon unavailable"}${sources.s4 ? " (accrues from Escrow Funding Date including while proceeds sit in restricted escrow per Ex. 10.36 §3.1 & §8.9)" : ""}`;

    const effVal = isDdtl ? ddtlEffStr : usppEffStr;
    const effDate = isDdtl ? pricing.ddtlEffectiveRateObservedOn : pricing.usppEffectiveRateObservedOn;
    const effText = effVal
      ? `${effVal} (${fmtIsoDateShort(effDate)} GAAP effective accounting rate, distinct from contractual ${isDdtl ? ddtlSpreadStr : `${usppCouponStr || "fixed"} coupon`})`
      : `Unavailable at ${f.reportingDateShort} cutoff (not disclosed in filings visible on ${model.knownBy})`;

    const prepayText = isDdtl
      ? sources.s3
        ? "Ex. 10.35 §2.09(b): Direct mandatory prepayment on Tranche Termination (iv), 6-month Cash Trap Prepayment (v), LTC Event (vi), and Resizing Trigger (vii)."
        : "Form 8-K summary: Mandatory prepayment triggers on 6-month DSCR < 1.10x, T3/T4 projected DSCR < 1.20x, and LTC > 65% (executed exhibit not yet filed at cutoff)."
      : sources.s4
        ? "Ex. 10.36 §8.6(a): Mandatory OFFER to prepay at 100% par + accrued interest (explicitly NOT a mandatory call; no Make-Whole except Non-Permitted Indebtedness) on Tranche Termination (iii), Cash Trap Prepayment (iv), LTC Event (v), and Resizing Trigger (vi)."
        : "Form 8-K summary: Customary mandatory and optional prepayment rights under the Note Purchase Agreement (executed exhibit not yet filed at cutoff).";

    const dl = el("dl", "issuer-kv-grid");
    dl.append(el("dt", "", "Legal Obligor Capacity"), el("dd", "", obligorText));
    dl.append(el("dt", "", "Contractual Pricing (Dated Observation)"), el("dd", "", contractualPricingText));
    dl.append(el("dt", "", "Effective Accounting Rate (Separate GAAP Measure)"), el("dd", "", effText));
    dl.append(el("dt", "", "Availability & Maturity Rule"), el("dd", "", ins.maturitySummary || "See primary exhibit"));
    dl.append(el("dt", "", "Mandatory Prepayment Mechanics"), el("dd", "", prepayText));
    dl.append(
      el("dt", "", "Shared Governing Agreement"),
      el("dd", "", `Common Terms Agreement${sources.s5 ? " (Ex. 10.37)" : ""} — shared liens & covenants without duplicating debt`)
    );
    detail.appendChild(dl);

    const srcRow = el("div", "issuer-inline-sources");
    srcRow.appendChild(el("span", "issuer-inline-sources-lbl", "Primary Clauses:"));
    for (const s of legEnv.evidenceRefs || []) {
      srcRow.appendChild(makeExtLink(s.url, `${formatSourceLabel(s)} ↗`, "issuer-inline-source-chip"));
    }
    detail.appendChild(srcRow);
    legCard.appendChild(detail);
  }

  // Navigation-only `iren_hw3` GPU SPV Model Callout
  const modelLink = (model.modelLinks || []).find((m) => m.profileId === "iren_hw3");
  if (modelLink) {
    const mBox = el("div", "issuer-nav-only-callout");
    mBox.id = "iren-model-vintage-callout";
    const mCopy = el("div", "");
    mCopy.appendChild(el("strong", "", "Illustrative GPU SPV Model Link (Navigation Only — Jun 1, 2026 Rounded $3,600M Vintage): "));
    mCopy.appendChild(document.createTextNode(modelLink.note));
    mBox.appendChild(mCopy);
    const mAct = el("div", "issuer-card-actions");
    mAct.appendChild(
      makeNavLink(
        `#exposure?mode=gpu_spv&fac=${encodeURIComponent(modelLink.profileId)}`,
        "Open Illustrative GPU SPV Model (iren_hw3) →",
        "btn btn-outline btn-sm"
      )
    );
    mBox.appendChild(mAct);
    legCard.appendChild(mBox);
  }
  frag.appendChild(legCard);

  // 2. Sourced Covenant & Event Reference Table (strictly cutoff-aware — no S2/S5/S8 citations on Jun 1!)
  const covCard = el("section", "issuer-card");
  covCard.id = "iren-covenant-table-card";
  covCard.appendChild(el("h3", "issuer-section-title", "Covenant & Mandatory Prepayment / Offer Reference (No Live Compliance Calculation)"));
  covCard.appendChild(
    el(
      "p",
      "issuer-muted",
      "A threshold, a breach, a cash trap, a cure, a prepayment, a redemption offer, and an acceleration are distinct legal events. Each row traces the visible primary disclosure without inferring compliance or real-world defaults."
    )
  );

  const tw = el("div", "table-wrap");
  tw.tabIndex = 0;
  const t = el("table", "issuer-table");
  const th = el("thead", "");
  const hr = el("tr", "");
  for (const c of [
    "Provision & Clause",
    "Applicable Instrument",
    "Test Date",
    "Threshold (Strict Inequality)",
    "Duration & Cure",
    "Required Action",
    "Evidence of Occurrence",
  ]) {
    hr.appendChild(el("th", "", c));
  }
  th.appendChild(hr);
  t.appendChild(th);

  const hasExec = Boolean(sources.s5);
  const covenantRows = [
    [
      hasExec ? "Minimum DSCR Financial Covenant (S5 CTA §6.12; §7.2)" : "Minimum DSCR Financial Covenant (S1 Form 8-K)",
      "Shared CTA (DDTL + USPP)",
      "Quarterly Determination Dates",
      "DSCR < 1.05:1.00 breaches covenant (1.05:1.00 is compliant)",
      hasExec
        ? "Equity Cure (§7.2): unlimited uses until 1 yr post-T4 Acceptance Date; thereafter max 6 total and max 2 consecutive Determination Dates (15 days post-Determination Date)."
        : "Subject to equity cure rights disclosed in Form 8-K (executed CTA not yet filed at cutoff).",
      "Event of Default if uncured; cure prevents acceleration/remedies during Anticipated Cure Deadline.",
      sources.s8
        ? "No breach reported (S2 Note 23 reports compliance at Jun 30, 2026; S8 Note 19 notes terms unchanged)."
        : sources.s2
          ? "No breach reported (S2 Note 23 reports compliance at Jun 30, 2026)."
          : "Closing disclosure only (no quarterly test date yet elapsed at cutoff).",
    ],
    [
      hasExec
        ? "Initial Cash Trap Event vs. 6-Month Cash Trap Prepayment Event (S5 Definitions; S3 §2.09(b)(v); S4 §8.6(a)(iv))"
        : "6-Month Cash Trap Prepayment Trigger (S1 Form 8-K)",
      hasExec ? "DDTL (mandatory prepay) & USPP (mandatory prepay OFFER)" : "Shared CTA / Credit Agreement",
      "Quarterly Determination Dates; continuing check over 6 consecutive months",
      "DSCR < 1.10:1.00 triggers Cash Trap Event (1.10:1.00 does not trigger). Continuing for 6 consecutive months triggers Cash Trap Prepayment Event.",
      hasExec ? "Continues until a subsequent Determination Date with DSCR >= 1.10:1.00." : "Executed exhibit terms not yet filed at cutoff.",
      hasExec
        ? "Initial trap diverts excess cash to Cash Trap Reserve Account. After 6 consecutive months, apply lesser of 100% of Cash Trap Reserve or amount needed for 1.10x pro rata to DDTL prepayment and USPP 100%-par redemption offer."
        : "Mandatory prepayment trigger if DSCR falls below 1.10:1.00 for 6 consecutive months.",
      sources.s2 || sources.s8 ? "No Cash Trap Event or Cash Trap Prepayment Event reported in visible filings." : "Closing disclosure only.",
    ],
    [
      hasExec
        ? "Resizing Trigger Event (S5 CTA §5.25; S3 §2.09(b)(vii); S4 §8.6(a)(vi))"
        : "Tranches 3 & 4 Projected DSCR Prepayment Trigger (S1 Form 8-K)",
      hasExec ? "DDTL (mandatory prepay) & USPP (mandatory prepay OFFER)" : "Shared CTA / Credit Agreement",
      hasExec ? "Resizing Trigger Dates: T3 Acceptance Date (1st) and T4 Acceptance Date (2nd)" : "Tranches 3 & 4 evaluation dates",
      "Projected DSCR < 1.20:1.00 (distinct from realized DSCR).",
      hasExec ? "Deliver model within 10 Business Days of Resizing Trigger Date; apply within 10 Business Days." : "Executed exhibit terms not yet filed at cutoff.",
      hasExec
        ? "1st Resizing Trigger (T3): pro rata solely from Distribution & Cash Trap Reserves (insufficiency is NOT an Event of Default). 2nd Resizing Trigger (T4): Event of Default only if unfunded from reserves and/or Parent equity above Parent Equity Amount."
        : "Mandatory prepayment trigger when projected DSCR for 3rd and 4th tranches is below 1.20:1.00.",
      "Not triggered in visible filings.",
    ],
    [
      hasExec ? "Loan-to-Cost (LTC) Event (S5 Definition; S3 §2.09(b)(vi); S4 §8.6(a)(v))" : "Loan-to-Cost (LTC) Prepayment Trigger (S1 Form 8-K)",
      hasExec ? "DDTL (mandatory prepay) & USPP (mandatory prepay OFFER)" : "Shared CTA / Credit Agreement",
      hasExec ? "Each Monthly Payment Date" : "Ongoing facility test",
      hasExec
        ? "Aggregate outstanding Loans + Notes > 65% of max(0, Infrastructure CapEx − GPU Depreciated Amount, 6-yr straight-line per Schedule 1.1(d))."
        : "Loan-to-cost ratio > 65% (exact 65.0% does not trigger).",
      hasExec ? "Subject to §7.2 Equity Cure (30 days post-Monthly Payment Date) and CTA §9.2 cash waterfall priority." : "Executed exhibit terms not yet filed at cutoff.",
      hasExec
        ? "Apply available Collection Account cash after §9.2(a)–(d)(iii) pro rata to DDTL prepayment and USPP redemption offer until debt <= LTC Threshold Amount."
        : "Mandatory prepayment right when LTC exceeds 65%.",
      hasExec ? "No LTC Event reported in visible filings (Schedule 1.1(d) redacted/undisclosed)." : "Closing disclosure only.",
    ],
  ];
  if (hasExec) {
    covenantRows.push([
      "Parent Minimum Liquidity Covenant (S5 CTA §5.26)",
      "Shared CTA (prior to Commitment Termination Date)",
      "Continuous prior to Commitment Termination Date",
      "IREN Limited Unencumbered Liquid Assets: $200M pre-T1 → $150M post-T1 → $100M post-T2 → $50M post-T3 → $0 post-T4 or T4 termination.",
      "Steps down automatically on each Tranche Acceptance Date.",
      "Covenant obligation of Company to cause Parent to maintain minimum unencumbered liquidity.",
      sources.s8
        ? "S8 MD&A reports $3,522M consolidated cash & cash equivalents at Sep 30, 2026 (unencumbered legal calculation not separately reported)."
        : "Unencumbered legal liquidity calculation not separately reported in visible filings.",
    ]);
  }

  const tb = el("tbody", "");
  for (const r of covenantRows) {
    const tr = el("tr", "");
    for (const cell of r) tr.appendChild(el("td", "", cell));
    tb.appendChild(tr);
  }
  t.appendChild(tb);
  tw.appendChild(t);
  covCard.appendChild(tw);
  frag.appendChild(covCard);

  return frag;
}

/**
 * IREN Parent Support & Hedges Tab ("Who can call on the parent?").
 * Strictly driven by live assertion status + cutoff-aware exhibit discrepancy notice +
 * visibly separate High-Value Reader Hypothetical Walk-Through.
 */
export function renderIrenParentSupportPanel(model, uiState, onStateChange) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-support";

  const f = deriveIrenViewFacts(model);
  const { sources, pricing, usppCouponStr } = f;
  const s6 = sources.s6;
  const s7 = sources.s7;

  // 1. Source Discrepancy Alert (rendered ONLY when S6/S7 executed exhibits are visible at cutoff!)
  if (s6 || s7) {
    const discBox = el("section", "issuer-card issuer-discrepancy-card");
    discBox.id = "iren-exhibit-discrepancy-notice";
    discBox.appendChild(el("h3", "issuer-section-title", "Preserved Filing Discrepancy: FY2026 10-K Exhibit Index vs. Executed Guarantees"));
    discBox.appendChild(
      el(
        "p",
        "issuer-assertion-body",
        "IREN Limited's FY2026 Form 10-K Exhibit Index captions Exhibit 10.38 as 'Limited Parent Guarantee (MSA)' and Exhibit 10.54 as 'Limited Parent Guarantee (Remarketing Right)'. However, the actual linked executed agreements carry the opposite titles and operative terms. RegWatch binds each legal obligation strictly to the executed document text and preserves both original links and captions without silent swapping."
      )
    );
    const discGrid = el("div", "issuer-legs-grid");
    if (s6) {
      const c6 = el("div", "issuer-leg-card");
      c6.appendChild(el("strong", "", `Exhibit 10.38 (${s6.documentId})`));
      c6.appendChild(el("div", "issuer-cell-sub", `10-K Index Caption: ${s6.exhibitIndexCaption}`));
      c6.appendChild(
        el(
          "div",
          "issuer-assertion-body",
          `Executed Title & Clauses: ${s6.executedDocumentTitle} (${s6.locator}). Note: internal text cites §2.1(c) for demand mechanics that actually reside in §2.1(d).`
        )
      );
      c6.appendChild(makeExtLink(s6.url, "Open Executed Exhibit 10.38 (Remarketing Right) ↗", "btn btn-outline btn-sm"));
      discGrid.appendChild(c6);
    }
    if (s7) {
      const c7 = el("div", "issuer-leg-card");
      c7.appendChild(el("strong", "", `Exhibit 10.54 (${s7.documentId})`));
      c7.appendChild(el("div", "issuer-cell-sub", `10-K Index Caption: ${s7.exhibitIndexCaption}`));
      c7.appendChild(
        el("div", "issuer-assertion-body", `Executed Title & Clauses: ${s7.executedDocumentTitle} (${s7.locator}).`)
      );
      c7.appendChild(makeExtLink(s7.url, "Open Executed Exhibit 10.54 (Managed Services Agreement) ↗", "btn btn-outline btn-sm"));
      discGrid.appendChild(c7);
    }
    discBox.appendChild(discGrid);
    sec.appendChild(discBox);
  }

  // 2. Five Scoped Parent Support Cards (derived strictly from live Phase 3.0 assertions & observations!)
  const swapDesc =
    pricing.swapNotionalUsdM != null
      ? `${fmtUsdMillionsExact(pricing.swapNotionalUsdM)} notional as of ${fmtIsoDateShort(pricing.swapNotionalObservedOn)}, separate from debt`
      : "notional undisclosed at this cutoff, separate from debt";

  const supportDefs = [
    {
      code: "A",
      title: s7
        ? "Manager Services Performance Guarantee (Executed Exhibit 10.54 — S7)"
        : "Limited Parent Guarantee (Managed Services Agreement — Executed Agreement Not Yet Filed)",
      assertionId: "asr-iren-hw3-parent-msa-perf",
      coveredParty: "IE US Development Holdings 3 Inc. (Manager) — MSA Services ONLY",
      beneficiary: s7
        ? "CSC Delaware Trust Company (Collateral Agent for Secured Parties); IE US Hardware 3 LLC is express 3rd-party beneficiary (§5.3)"
        : "CSC Delaware Trust Company (Collateral Agent)",
      nonDebtWarning:
        "Performance guarantee ONLY — a Manager service failure does NOT create a parent guarantee of ordinary SPV debt principal or interest.",
    },
    {
      code: "B1",
      title: s6
        ? "Remarketing Right — Debt Prepayment / Redemption Offer Shortfall Limb (Executed Exhibit 10.38 §2.1(a)(i) — S6)"
        : "Limited Parent Guarantee (Remarketing Shortfall — Executed Agreement Not Yet Filed)",
      assertionId: "asr-iren-hw3-parent-remkt-debt",
      coveredParty: "IE US Hardware 3 LLC — Tranche-allocated DDTL mandatory prepayment & USPP mandatory redemption offer net shortfall",
      beneficiary: "CSC Delaware Trust Company as Collateral Agent for Secured Parties",
      nonDebtWarning:
        "A qualifying borrowing or escrow release, a valid tranche termination and an RVG Trigger can leave IREN responsible for the covered debt shortfall. Calculate that amount after qualifying credits (§2.1(b)). Written demand governs enforcement and starts a five-business-day payment window (§2.1(d), 4:00 p.m. Sydney cutoff; internally mis-cited as §2.1(c)). Its absence alone does not settle whether liability exists or has matured. The agreement also specifies when notice can be deemed delivered (requiring evidence both that an injunction or stay prevented notice delivery and that the first Business Day after the end of the Remarketing Period has arrived). A contractual shortfall tells us neither the amount paid nor the ultimate loss. Terminates guarantee-wide on Discharge, T4 Acceptance Date, or release of all tranches (§1.2 & §2.2(a)), subject to §2.2(b) insolvency reinstatement.",
    },
    {
      code: "B2",
      title: s6
        ? "Remarketing Right — Microsoft Upfront Amount Refund Limb (Executed Exhibit 10.38 §2.1(a)(ii) — S6)"
        : "Limited Parent Guarantee (Separate Customer Refund Limb — Executed Agreement Not Yet Filed)",
      assertionId: "asr-iren-hw3-parent-remkt-refund",
      coveredParty: "IE US Hardware 3 LLC — Unpaid Customer Upfront Amount due to Microsoft upon non-acceptance and valid tranche termination",
      beneficiary: "Payable directly to Microsoft Corporation (or Company for application) when due under Customer Contract",
      nonDebtWarning:
        "Distinct from §2.1(a)(i): arises automatically when due WITHOUT RVG Trigger or demand ONLY to the extent an actual unpaid Upfront Amount is due and not already repaid by the Company, EXCEPT carved out under §2.1(c) if the Collateral Agent enforces or takes control during the Remarketing Period.",
    },
    {
      code: "C1",
      title: `Interim Pre-Closing Interest-Rate Hedge Support (${[sources.s1 && "S1", sources.s2 && "S2", sources.s5 && "S5 §5.23", sources.s8 && "S8 Note 13"].filter(Boolean).join(", ")})`,
      assertionId: "asr-iren-hw3-parent-hedge-ir",
      coveredParty: `IE US Hardware 3 LLC — Pre-closing interest-rate swaps (${swapDesc})`,
      beneficiary: "Initial Hedge Counterparties (JPMorgan Chase Bank, N.A. & J. Aron & Company LLC)",
      nonDebtWarning:
        `Requires 85%–105% hedging against the expected DDTL amortization profile (Notes deemed hedged). NEVER add swap notional to debt totals.${sources.s2 ? " FY2026 10-K confirms Tranche 1 transferred to secured structure; Tranches 2–4 are NOT extrapolated." : ""}`,
    },
    {
      code: "C2",
      title: `Interim Pre-Closing Power Hedge Support (${[sources.s1 && "S1", sources.s2 && "S2", sources.s5 && "S5 §5.24"].filter(Boolean).join(", ")})`,
      assertionId: "asr-iren-hw3-parent-hedge-power",
      coveredParty: "IE US Hardware 3 LLC — Pre-closing power cost hedges (quantity/notional undisclosed in visible filings)",
      beneficiary: "Initial Hedge Counterparties (JPMorgan Chase Bank, N.A. & J. Aron & Company LLC)",
      nonDebtWarning:
        "Strictly separate from interest-rate swaps and SPV debt. Steps down per tranche on transfer into secured hedge structure.",
    },
  ];

  const cardsWrap = el("section", "issuer-card");
  cardsWrap.id = "iren-parent-support-cards";
  cardsWrap.appendChild(el("h3", "issuer-section-title", "Who Can Call on IREN Limited? — Scoped Obligations Matrix"));
  const list = el("div", "issuer-assertion-list");

  for (const def of supportDefs) {
    const resolved = inspectSingleAssertionState(model.snapshot, def.assertionId);
    const rawAsr = resolved.assertion;
    const revStatus = resolved.status;
    const isWithheld = revStatus !== "accepted" && revStatus !== "proposed";

    const card = el(
      "article",
      `issuer-assertion-card${revStatus === "proposed" ? " is-pending" : revStatus === "accepted" ? " is-accepted" : ""}`
    );
    card.dataset.supportCardId = def.assertionId;
    card.dataset.reviewState = revStatus;

    const top = el("div", "issuer-assertion-top");
    const left = el("div", "issuer-assertion-head-left");
    left.appendChild(el("span", "issuer-pill issuer-pill-accent", `Obligation ${def.code}`));
    left.appendChild(
      el(
        "span",
        `issuer-pill ${revStatus === "accepted" ? "issuer-pill-accepted" : revStatus === "proposed" ? "issuer-pill-pending" : "issuer-pill-muted"}`,
        isWithheld
          ? revStatus === "rejected"
            ? "Rejected (withheld)"
            : "Not evidenced at snapshot cutoff"
          : formatReviewStatusLabel(revStatus)
      )
    );
    if (!isWithheld && rawAsr.operativeStatus) {
      left.appendChild(el("span", "issuer-pill issuer-pill-neutral", formatOperativeStatus(rawAsr.operativeStatus)));
    }
    left.appendChild(el("strong", "issuer-assertion-title", def.title));
    top.appendChild(left);

    if (!isWithheld) {
      const expBtn = el(
        "button",
        `btn btn-outline btn-sm${uiState.explainId === def.assertionId ? " is-active" : ""}`,
        uiState.explainId === def.assertionId ? "Hide provenance" : "Explain & sources"
      );
      expBtn.type = "button";
      expBtn.addEventListener("click", () => onStateChange({ explainId: uiState.explainId === def.assertionId ? null : def.assertionId }));
      top.appendChild(expBtn);
    }
    card.appendChild(top);

    if (isWithheld) {
      card.appendChild(
        el(
          "p",
          "issuer-empty-note",
          revStatus === "rejected"
            ? "This support assertion was rejected and is withheld from affirmative display."
            : "No active or pending assertion exists for this obligation in the current snapshot cutoff."
        )
      );
    } else {
      const dl = el("dl", "issuer-kv-grid");
      dl.append(el("dt", "", "Covered Party & Obligation"), el("dd", "", def.coveredParty));
      dl.append(el("dt", "", "Agent / Beneficiary"), el("dd", "", def.beneficiary));
      if (rawAsr.scope?.conditions) dl.append(el("dt", "", "Activation, Triggers & Mechanics"), el("dd", "", rawAsr.scope.conditions));
      if (rawAsr.scope?.savingsClause) dl.append(el("dt", "", "Limits, Credits & Carve-Outs"), el("dd", "", rawAsr.scope.savingsClause));
      if (rawAsr.scope?.release) dl.append(el("dt", "", "Release & Termination"), el("dd", "", rawAsr.scope.release));
      dl.append(el("dt", "", "Evidence Date"), el("dd", "", `Disclosed ${rawAsr.availableOn || "—"} (Effective ${rawAsr.effectiveFrom || "—"})`));
      card.appendChild(dl);
      card.appendChild(el("p", "issuer-assertion-sub", def.nonDebtWarning));
    }

    list.appendChild(card);
    if (!isWithheld && uiState.explainId === def.assertionId) {
      list.appendChild(renderExplainPanel(model, def.assertionId, {}, () => onStateChange({ explainId: null })));
    }
  }
  cardsWrap.appendChild(list);
  sec.appendChild(cardsWrap);

  // 3. High-Value Reader Hypothetical Walk-Through — strictly gated on executed S6 availability at knownBy!
  const hypCard = el("section", "issuer-card issuer-hypothetical-card");
  hypCard.id = "iren-reader-hypothetical-card";
  if (!s6) {
    hypCard.dataset.cutoffWithheld = "true";
    const hTop = el("div", "issuer-assertion-head-left");
    hTop.appendChild(el("span", "issuer-pill issuer-pill-muted", `Clause-Level Walkthrough Unavailable as of ${model.knownBy}`));
    hypCard.appendChild(hTop);
    hypCard.appendChild(
      el(
        "h3",
        "issuer-section-title",
        "Executed Remarketing Guarantee Clauses Not Yet Publicly Filed"
      )
    );
    hypCard.appendChild(
      el(
        "p",
        "issuer-muted",
        `As of ${model.knownBy}, only the initial Form 8-K closing summary${sources.s1?.filingDate ? ` (filed ${sources.s1.filingDate})` : ""} is publicly available. Clause-level remarketing guarantee mechanics are withheld until the executed guarantee agreement is filed.`
      )
    );
  } else {
    const readerCheck = evaluateHw3RemarketingRule({ trancheId: "T2", notesInEscrowOnly: true });
    hypCard.dataset.cutoffWithheld = "false";
    const hTop = el("div", "issuer-assertion-head-left");
    hTop.appendChild(el("span", "issuer-pill issuer-pill-amber", "Hypothetical Contractual Walk-Through · Not a Reported Event"));
    hypCard.appendChild(hTop);
    hypCard.appendChild(
      el(
        "h3",
        "issuer-section-title",
        "Contractual Test: \"Microsoft has yet to accept a service tranche, and the notes have been issued into escrow. Does that establish a parent payment obligation today?\""
      )
    );
    const verdictP = el("p", "issuer-iren-lead");
    verdictP.appendChild(el("strong", "", "Answer: Insufficient evidence — NO parent payment obligation is established today. "));
    verdictP.appendChild(document.createTextNode(readerCheck.reason));
    hypCard.appendChild(verdictP);

    const reqList = el("ul", "issuer-lim-list");
    for (const item of [
      `Escrow interest accrual ≠ Credit Event: USPP notes accrue ${usppCouponStr || "contractual fixed"} interest from issuance while in escrow${sources.s4 ? " (Ex. 10.36 §8.9)" : ""}, but Ex. 10.38 §1.2 defines a Credit Event strictly as a Borrowing and/or an Escrow Release for that tranche.`,
      "What evidence governs the §2.1(a)(i) debt limb: substantive coverage requires (1) a documented Borrowing or Escrow Release for the tranche, (2) valid Microsoft non-acceptance and Tranche Termination Date, and (3) an RVG Trigger (consummated clause (a) GPU disposal OR failure to dispose/reallocate/redeploy by Remarketing Period end), with the covered shortfall calculated net of qualifying Disposition Net Proceeds and §2.1(b) Equity Proceeds. Separately, written demand (§2.1(d), internally mis-cited as §2.1(c)) governs Collateral Agent enforcement and starts a five-business-day payment window (4:00 p.m. Sydney cutoff; automatic-stay deemed delivery requires evidence both that a stay prevented notice delivery and that the first Business Day after the Remarketing Period has arrived), and its absence alone does not settle whether liability exists or has matured. A contractual shortfall tells us neither actual payment nor ultimate economic loss.",
      "What evidence would change the conclusion for the §2.1(a)(ii) Microsoft refund limb: (1) a documented Credit Event and valid Tranche Termination Date, (2) proof of an actual unpaid Upfront Amount due under the Microsoft Partner SOW (not already repaid by the Company), and (3) confirmation that the Collateral Agent has NOT triggered the §2.1(c) Remarketing Period enforcement carve-out.",
      "Guarantee-wide termination vs. single-tranche release (§1.2 & §2.2(a)): Customer acceptance of T1/T2/T3 releases ONLY that tranche, whereas T4 Acceptance Date, Discharge of Secured Obligations, or release of all tranches terminates the entire Remarketing Guarantee across all tranches (subject to §2.2(b) insolvency reinstatement).",
    ]) {
      reqList.appendChild(el("li", "", item));
    }
    hypCard.appendChild(reqList);
  }
  sec.appendChild(hypCard);

  return sec;
}

/**
 * Primary Evidence Register + Bounded Coverage Exclusions Card for IREN Context Tab.
 * Derives all figures strictly from visible observations and sources at the active snapshot cutoff.
 */
export function renderIrenEvidenceRegister(model) {
  const frag = document.createDocumentFragment();
  const f = deriveIrenViewFacts(model);
  const { rows, sources, usppCouponStr } = f;

  const ddtlCapStr = rows.contractual_capacity?.ddtl != null ? fmtUsdMillionsExact(rows.contractual_capacity.ddtl) : "DDTL";
  const usppCapStr = rows.contractual_capacity?.uspp != null ? fmtUsdMillionsExact(rows.contractual_capacity.uspp) : "USPP";

  const scopeCard = el("section", "issuer-card");
  scopeCard.id = "iren-coverage-boundary-card";
  scopeCard.appendChild(el("h3", "issuer-section-title", "Bounded Case-Study Coverage & Explicit Exclusions"));
  const ul = el("ul", "issuer-lim-list");
  const scopeBullets = [
    `Included: GPU Financing 1.0 (IE US Hardware 3 LLC at Childress, TX) — ${ddtlCapStr} DDTL Credit Agreement, ${usppCapStr} ${usppCouponStr ? `${usppCouponStr} ` : ""}USPP Senior Notes, Common Terms Agreement, Remarketing & MSA Limited Parent Guarantees, and Interim Interest-Rate & Power Hedge Guarantees across visible filings through ${f.latestCutoffLong}.`,
  ];
  if (sources.s8) {
    scopeBullets.push(
      "Excluded from Hardware 3 calculations: Recourse GPU Financing 2.0 ($2,447M, IE Mackenzie Compute Ltd., Mackenzie BC), recourse GPU Financing 3.0 ($363M, IE CA Leasing Ltd., Prince George BC), IREN Limited's six series of consolidated convertible notes ($6,745M principal), mining equipment financings, and other facilities."
    );
  } else {
    scopeBullets.push("Excluded from Hardware 3 calculations: Unrelated IREN Limited corporate debt, affiliate financings, and other equipment leases.");
  }
  scopeBullets.push(
    "BDC & Life-Insurer Tapes: Outside Hardware 3 case-study scope — no IREN BDC or insurer position is established by issuer keyword hits."
  );
  for (const txt of scopeBullets) {
    ul.appendChild(el("li", "", txt));
  }
  scopeCard.appendChild(ul);
  frag.appendChild(scopeCard);

  const regCard = el("section", "issuer-card");
  regCard.id = "iren-s1-s8-register";
  regCard.appendChild(
    el("h3", "issuer-section-title", `Primary Source Register (${sources.visibleSources.length} Verified SEC Filing${sources.visibleSources.length === 1 ? "" : "s"} at Cutoff)`)
  );
  const irenSources = [...sources.visibleSources].sort((a, b) =>
    String(a.anchorId || a.sourceId).localeCompare(String(b.anchorId || b.sourceId))
  );

  const tw = el("div", "table-wrap");
  tw.tabIndex = 0;
  const t = el("table", "issuer-table");
  const th = el("thead", "");
  const hr = el("tr", "");
  for (const c of ["Anchor", "Filed Date", "Document & Locator", "Key Evidence & Discrepancy Notes", "Link"]) {
    hr.appendChild(el("th", "", c));
  }
  th.appendChild(hr);
  t.appendChild(th);
  const tb = el("tbody", "");
  for (const s of irenSources) {
    const tr = el("tr", "");
    tr.dataset.sourceId = s.sourceId;
    tr.appendChild(el("td", "", s.anchorId || "—"));
    tr.appendChild(el("td", "", s.filingDate || s.availableOn || "—"));
    const tdDoc = el("td", "");
    tdDoc.appendChild(el("strong", "", s.title || s.exhibit || s.documentId));
    if (s.locator) tdDoc.appendChild(el("div", "issuer-cell-sub", s.locator));
    tr.appendChild(tdDoc);
    const tdNotes = el("td", "");
    tdNotes.appendChild(el("div", "", s.excerpt || "—"));
    if (s.discrepancyNote) {
      tdNotes.appendChild(el("div", "issuer-cell-warn", `Discrepancy preserved: ${s.discrepancyNote}`));
    }
    tr.appendChild(tdNotes);
    const tdLink = el("td", "");
    tdLink.appendChild(makeExtLink(s.url, "SEC EDGAR ↗", "btn btn-subtle btn-sm"));
    tr.appendChild(tdLink);
    tb.appendChild(tr);
  }
  t.appendChild(tb);
  tw.appendChild(t);
  regCard.appendChild(tw);
  frag.appendChild(regCard);

  return frag;
}
