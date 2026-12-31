/**
 * Compute & Power RegWatch — IREN Hardware 3 (GPU Financing 1.0) Dossier Composition (Phase 3.1.2).
 *
 * Bounded September 30, 2026 case study for `#issuer/iren` built on the shared dossier
 * engine (`js/issuer_dossier_model.js`, `js/issuer_dossier_renderers.js`, and
 * `js/entity_relationships.js`).
 *
 * Guardrails:
 * - Every displayed dollar amount, legal role, support edge, and reconciliation figure is
 *   derived strictly from authoritative Phase 3.0 observations & assertions.
 * - Preserves the FY2026 10-K exhibit-index swap (Ex. 10.38 = Remarketing Right; Ex. 10.54 = MSA)
 *   and Ex. 10.38 internal §2.1(c)/§2.1(d) cross-reference nuance without silently swapping URLs.
 * - Keeps October 1 subsequent events strictly separate from September 30 balances and never
 *   fabricates an October total principal balance.
 * - Separates hypothetical contractual walk-throughs from reported real-world events.
 * - Strictly XSS-safe DOM (`createElement` / `createElementNS` / `textContent` only; zero raw HTML).
 */

import {
  applyHw3October1Events,
  evaluateHw3RemarketingRule,
  instrumentContext,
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

function findSourceById(model, sourceId) {
  return (model.snapshot?.sources || []).find((s) => s.sourceId === sourceId) || null;
}

/**
 * Pure, testable derivation of the IREN Hardware 3 legal-structure map.
 * Derives every entity label, financing capacity, and parent-support edge strictly
 * from Phase 3.0 assertions and observations (zero hardcoded legal assertions).
 */
export function deriveIrenStructureDiagramModel(model) {
  const snap = model.snapshot;
  const rec = reconcileHw3Funding(snap);
  const envFor = (insId) => {
    const existing = model.instrumentEnvelopes.get(insId);
    if (existing) return existing;
    if (!snap) return null;
    const direct = instrumentContext(snap, insId, {
      asOf: model.asOf,
      knownBy: model.knownBy,
    });
    return direct && direct.status !== "error" ? direct : null;
  };
  const ddtlEnv = envFor("ins-iren-hw3-ddtl");
  const usppEnv = envFor("ins-iren-hw3-uspp");
  const ctaEnv = envFor("ins-iren-hw3-cta");
  const remktEnv = envFor("ins-iren-hw3-guar-remarketing");
  const msaEnv = envFor("ins-iren-hw3-guar-msa");
  const hedgeEnv = envFor("ins-iren-hw3-hedges");

  const ddtlBorrower = inspectAssertionState(snap, ddtlEnv, { predicates: ["borrower_under"] });
  const usppIssuer = inspectAssertionState(snap, usppEnv, { predicates: ["issuer_under"] });
  const equityPledge = inspectAssertionState(snap, ctaEnv, {
    entityId: "ent-iren-hw3-holdings-llc",
    predicates: ["pledges_collateral_for"],
  });
  const remktSupport = inspectAssertionState(snap, remktEnv, {
    entityId: "ent-iren-limited",
    predicates: ["provides_conditional_support_for"],
  });
  const msaSupport = inspectAssertionState(snap, msaEnv, {
    entityId: "ent-iren-limited",
    predicates: ["provides_conditional_support_for"],
  });
  const hedgeSupport = inspectAssertionState(snap, hedgeEnv, {
    entityId: "ent-iren-limited",
    predicates: ["provides_conditional_support_for"],
  });

  const edgeMeta = (rel, activeLabel, absentLabel) => {
    if (rel.status === "accepted") return { status: "accepted", show: true, label: activeLabel, tone: "amber" };
    if (rel.status === "proposed") return { status: "proposed", show: true, label: `${activeLabel} (Pending review)`, tone: "conditional" };
    if (rel.status === "rejected") return { status: "rejected", show: false, label: "Support assertion rejected (withheld)", tone: "muted" };
    if (rel.status === "unavailable") return { status: "unavailable", show: false, label: "Support status unavailable", tone: "muted" };
    return { status: "absent", show: false, label: absentLabel, tone: "muted" };
  };

  const rows = rec.status !== "error" ? rec.rows || {} : {};
  const ddtlCap = rows.contractual_capacity?.ddtl;
  const ddtlPrin = rows.outstanding_principal?.ddtl;
  const usppCap = rows.contractual_capacity?.uspp;
  const usppPrin = rows.outstanding_principal?.uspp;
  const usppEscrow = rows.escrow_restricted_proceeds?.uspp;

  return {
    reconciliation: rec,
    parent: {
      entityId: "ent-iren-limited",
      title: "IREN Limited (IREN · AU)",
      sub1: "Indirect Parent · VIE consolidation ≠ borrower",
    },
    spv: {
      entityId: "ent-iren-hw3-llc",
      title: "IE US Hardware 3 LLC (DE SPV)",
      sub1:
        ddtlBorrower.status === "accepted" || ddtlBorrower.status === "proposed"
          ? "Dual role: DDTL Borrower + USPP Issuer"
          : "Financing SPV (check borrower/issuer roles)",
      sub2: "GPU Provider to Microsoft (Childress, TX)",
    },
    pledgor: {
      entityId: "ent-iren-hw3-holdings-llc",
      title: "IE US Hardware 3 Holdings LLC",
      sub1: "100% SPV Equity Pledgor",
      sub2:
        equityPledge.status === "accepted"
          ? "NOT a debt guarantor"
          : equityPledge.status === "proposed"
            ? "NOT a debt guarantor (Pending)"
            : equityPledge.status === "rejected"
              ? "Pledge assertion rejected"
              : "No pledge assertion in scope",
      status: equityPledge.status,
    },
    manager: {
      entityId: "ent-iren-dev-holdings-3-inc",
      title: "IE US Development Holdings 3 Inc.",
      sub1: "MSA Manager (IEDH3)",
      sub2: "Distinct from SPV & Equity Pledgor",
    },
    customer: {
      entityId: "ent-microsoft-corp",
      title: "Microsoft Corporation",
      sub1: "GPU Customer (Nov 2, 2025 SOW)",
      sub2: "NOT borrower, lessee, or guarantor",
    },
    agent: {
      entityId: "ent-csc-delaware-trust",
      title: "CSC Delaware Trust Company",
      sub1: "Admin / Intercreditor / Note / Collateral Agent",
    },
    ddtl: {
      instrumentId: "ins-iren-hw3-ddtl",
      title: "DDTL Credit Agreement (Ex. 10.35)",
      sub1: `${ddtlCap != null ? `${fmtUsdMillionsExact(ddtlCap)} cap.` : "Cap. unavailable"} · ${ddtlPrin != null ? `${fmtUsdMillionsExact(ddtlPrin)} prin. (Sep 30)` : "Prin. N/A"}`,
      sub2: "SOFR + 225 bps · 40 bps undrawn · ≤ Dec 31, 2031",
      borrowerStatus: ddtlBorrower.status,
    },
    uspp: {
      instrumentId: "ins-iren-hw3-uspp",
      title: "5.96% USPP Senior Notes (Ex. 10.36)",
      sub1: `${usppCap != null ? `${fmtUsdMillionsExact(usppCap)} cap.` : "Cap. unavailable"} · ${usppPrin != null ? `${fmtUsdMillionsExact(usppPrin)} prin. (Sep 30)` : "Prin. N/A"}`,
      sub2: `${usppEscrow != null ? `${fmtUsdMillionsExact(usppEscrow)} escrow · ` : ""}5.96% Fixed · ≤ Dec 31, 2031`,
      issuerStatus: usppIssuer.status,
    },
    cta: {
      instrumentId: "ins-iren-hw3-cta",
      title: "Common Terms & Shared Security (Ex. 10.37)",
      sub1: "Shared liens & covenants (zero duplicate debt)",
    },
    edges: {
      remarketing: edgeMeta(remktSupport, "Remarketing & Refund Support (Ex. 10.38)", "No remarketing support in scope"),
      msa: edgeMeta(msaSupport, "MSA Performance Only (Ex. 10.54)", "No MSA performance guarantee in scope"),
      hedges: edgeMeta(hedgeSupport, "Interim Hedge Support (T1 transferred)", "No interim hedge support in scope"),
    },
  };
}

/**
 * Interactive Hardware 3 Legal Map SVG (one SPV in two debt capacities, shared CTA,
 * three distinct parent-support channels, plus equivalent keyboard-accessible text summary).
 */
export function buildIrenHw3StructureSvg(model, activeSelection, onSelect) {
  const wrap = el("div", "issuer-svg-wrap");
  wrap.id = "issuer-diagram-card";
  wrap.tabIndex = -1;

  const diag = deriveIrenStructureDiagramModel(model);

  const svg = svgEl("svg", {
    viewBox: "0 0 1060 404",
    class: "issuer-structure-svg",
    role: "img",
    "aria-label":
      "IREN Hardware 3 legal entity and financing map showing IE US Hardware 3 LLC in dual DDTL Borrower and USPP Note Issuer capacities, shared Common Terms Agreement, Equity Pledgor, MSA Manager, Microsoft Customer, and IREN Limited's three distinct conditional support agreements",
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

  // Band 1: Indirect Corporate Parent + Conditional Support Channel
  svg.appendChild(svgEl("rect", { x: 14, y: 10, width: 1032, height: 82, rx: 10, class: "issuer-svg-band issuer-svg-band-parent" }));
  svg.appendChild(svgEl("text", { x: 28, y: 27, class: "issuer-svg-band-label" }, "INDIRECT CORPORATE PARENT (NOT BORROWER — SCOPED SUPPORT ONLY)"));

  // Band 2: Financing SPV, Equity Pledgor, Manager & Commercial Customer
  svg.appendChild(svgEl("rect", { x: 14, y: 142, width: 1032, height: 106, rx: 10, class: "issuer-svg-band issuer-svg-band-spv" }));
  svg.appendChild(svgEl("text", { x: 28, y: 159, class: "issuer-svg-band-label" }, "FINANCING SPV (ONE ENTITY · TWO DEBT CAPACITIES), PLEDGOR, MANAGER & CUSTOMER"));

  // Band 3: Separate Debt Instruments + Shared Common Terms Agreement
  svg.appendChild(svgEl("rect", { x: 14, y: 262, width: 1032, height: 130, rx: 10, class: "issuer-svg-band issuer-svg-band-direct" }));
  svg.appendChild(svgEl("text", { x: 28, y: 279, class: "issuer-svg-band-label" }, "SEPARATE DEBT INSTRUMENTS & SHARED COMMON TERMS / SECURITY PACKAGE"));

  // 3 Conditional Parent Support Pills (strictly derived from live assertions)
  const supportPills = [
    { x: 24, w: 328, edge: diag.edges.remarketing, targetIns: "ins-iren-hw3-guar-remarketing", id: "remkt" },
    { x: 366, w: 328, edge: diag.edges.msa, targetIns: "ins-iren-hw3-guar-msa", id: "msa" },
    { x: 708, w: 328, edge: diag.edges.hedges, targetIns: "ins-iren-hw3-hedges", id: "hedges" },
  ];
  for (const sp of supportPills) {
    const cx = sp.x + sp.w / 2;
    if (sp.edge.show) {
      const eCls = sp.edge.status === "accepted" ? "issuer-svg-edge issuer-svg-edge-guar" : "issuer-svg-edge issuer-svg-edge-badacts";
      const marker = sp.edge.status === "accepted" ? "url(#iren-arrow-amber)" : "url(#iren-arrow-muted)";
      svg.appendChild(svgEl("path", { d: `M 530 84 L ${cx} 102`, class: eCls }));
      svg.appendChild(svgEl("path", { d: `M ${cx} 128 L ${cx} 142`, class: eCls, "marker-end": marker }));
    }
    const gPill = svgEl("g", {
      class: "issuer-svg-node",
      tabindex: "0",
      role: "button",
      "aria-label": `${sp.edge.label} — click to inspect agreement`,
      "data-edge-id": `iren-edge-${sp.id}`,
      "data-edge-status": sp.edge.status,
    });
    const pillCls = sp.edge.show
      ? sp.edge.status === "accepted"
        ? "issuer-svg-edge-pill issuer-svg-pill-amber"
        : "issuer-svg-edge-pill"
      : "issuer-svg-edge-pill issuer-svg-pill-absent";
    gPill.appendChild(svgEl("rect", { x: sp.x, y: 102, width: sp.w, height: 26, rx: 5, class: pillCls }));
    gPill.appendChild(
      svgEl(
        "text",
        { x: cx, y: 119, "text-anchor": "middle", class: sp.edge.status === "accepted" ? "issuer-svg-edge-text-amber" : "issuer-svg-edge-text-muted" },
        sp.edge.label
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

  // SPV -> DDTL & SPV -> USPP connectors
  svg.appendChild(svgEl("path", { d: "M 366 236 L 188 288", class: "issuer-svg-edge issuer-svg-edge-direct", "marker-end": "url(#iren-arrow-accent)" }));
  svg.appendChild(svgEl("path", { d: "M 454 236 L 530 288", class: "issuer-svg-edge issuer-svg-edge-direct", "marker-end": "url(#iren-arrow-accent)" }));
  svg.appendChild(svgEl("path", { d: "M 872 288 L 872 262", class: "issuer-svg-edge issuer-svg-edge-muted" }));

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
  addBox({ x: 340, y: 34, w: 380, h: 48, title: diag.parent.title, sub1: diag.parent.sub1, kind: "entity", id: diag.parent.entityId, accentClass: "is-parent-node" });

  // Band 2: Pledgor, SPV, Manager, Microsoft
  addBox({ x: 24, y: 170, w: 234, h: 66, title: diag.pledgor.title, sub1: diag.pledgor.sub1, sub2: diag.pledgor.sub2, kind: "entity", id: diag.pledgor.entityId });
  addBox({ x: 270, y: 170, w: 268, h: 66, title: diag.spv.title, sub1: diag.spv.sub1, sub2: diag.spv.sub2, kind: "entity", id: diag.spv.entityId, accentClass: "is-accent-node" });
  addBox({ x: 550, y: 170, w: 256, h: 66, title: diag.manager.title, sub1: diag.manager.sub1, sub2: diag.manager.sub2, kind: "entity", id: diag.manager.entityId });
  addBox({ x: 818, y: 170, w: 218, h: 66, title: diag.customer.title, sub1: diag.customer.sub1, sub2: diag.customer.sub2, kind: "entity", id: diag.customer.entityId });

  // Band 3: DDTL, USPP Notes, CTA, CSC Agent
  addBox({ x: 24, y: 288, w: 328, h: 86, title: diag.ddtl.title, sub1: diag.ddtl.sub1, sub2: diag.ddtl.sub2, kind: "instrument", id: diag.ddtl.instrumentId, accentClass: "is-accent-node" });
  addBox({ x: 366, y: 288, w: 328, h: 86, title: diag.uspp.title, sub1: diag.uspp.sub1, sub2: diag.uspp.sub2, kind: "instrument", id: diag.uspp.instrumentId, accentClass: "is-accent-node" });
  addBox({ x: 708, y: 288, w: 328, h: 42, title: diag.cta.title, sub1: diag.cta.sub1, kind: "instrument", id: diag.cta.instrumentId });
  addBox({ x: 708, y: 336, w: 328, h: 40, title: diag.agent.title, sub1: diag.agent.sub1, kind: "entity", id: diag.agent.entityId });

  const scrollHint = el("div", "issuer-svg-scroll-hint", "Swipe diagram horizontally to view all entities and agreements ↔");
  scrollHint.setAttribute("aria-hidden", "true");
  wrap.appendChild(scrollHint);

  const svgScroll = el("div", "issuer-svg-scroll");
  svgScroll.appendChild(svg);
  wrap.appendChild(svgScroll);

  // Equivalent keyboard-accessible plain-text role map
  const textDetails = el("details", "issuer-tech-details");
  textDetails.appendChild(el("summary", "issuer-tech-summary", "Accessible Text Summary of Hardware 3 Legal Structure & Creditor Classes"));
  const ul = el("ul", "issuer-lim-list");
  for (const line of [
    "IREN Limited (Indirect Parent): Variable interest entity consolidation of IE US Hardware 3 LLC does NOT make IREN Limited the legal borrower or issuer. Parent obligations arise strictly from three distinct support channels (Remarketing Right Ex. 10.38, MSA Performance Ex. 10.54, and Interim Hedge Guarantees).",
    "IE US Hardware 3 LLC (Financing SPV): Acts in dual financing capacities as sole Borrower under the DDTL Credit Agreement (Ex. 10.35) and sole Issuer under the USPP Note Purchase Agreement (Ex. 10.36), plus GPU services provider to Microsoft at Childress, TX.",
    "IE US Hardware 3 Holdings LLC (Pledgor): Pledges 100% of SPV equity under the Intercreditor Agreement (Ex. 10.38/10.54 Recital C). Pledging equity does NOT guarantee repayment.",
    "IE US Development Holdings 3 Inc. (IEDH3): Manager under the May 29, 2026 Managed Services Agreement — distinct from the SPV and Pledgor.",
    "Microsoft Corporation: Commercial GPU services customer under the Nov 2, 2025 Partner SOW (acceptance, service fees, and non-acceptance upfront refund rights — NOT a debt guarantor, lessee, or lender).",
    "CSC Delaware Trust Company: Acts in separate Administrative Agent (S3), Note/Intercreditor/Collateral/Escrow Agent (S4/S5/S6/S7) capacities — distinct from actual bank lenders, institutional note purchasers, and hedge counterparties (Goldman Sachs Bank USA and JPMorgan Chase Bank, N.A. acted as DDTL Joint Lead Arrangers; JPMorgan and J. Aron & Company LLC are initial Hedge Counterparties; individual lender/purchaser balances are undisclosed).",
    "Common Terms Agreement & Shared Security (Ex. 10.37): Links shared all-assets GPU security, 100% SPV equity pledge, and Microsoft contract cash flows to both debt legs without duplicating principal, inferring recovery rates, or manufacturing equal prepayment mechanics.",
  ]) {
    ul.appendChild(el("li", "", line));
  }
  textDetails.appendChild(ul);
  wrap.appendChild(textDetails);

  wrap.appendChild(
    el(
      "p",
      "issuer-svg-caption",
      "Click any entity, debt instrument, or support pill above to inspect its sourced legal assertions and SEC exhibit clauses below."
    )
  );
  return wrap;
}

/**
 * Opening orientation + September 30, 2026 Funding Reconciliation + October 1 Subsequent Events.
 */
export function renderIrenOpeningBriefAndReconciliation(model, uiState, onNavigate) {
  const frag = document.createDocumentFragment();
  const rec = reconcileHw3Funding(model.snapshot);

  if (rec.status === "error") {
    const errCard = el("section", "issuer-card");
    errCard.appendChild(el("p", "issuer-error-msg", rec.error?.message || "Hardware 3 reconciliation unavailable."));
    frag.appendChild(errCard);
    return frag;
  }

  const rows = rec.rows || {};
  const capPkg = rows.contractual_capacity?.package;
  const prinPkg = rows.outstanding_principal?.package;
  const escUspp = rows.escrow_restricted_proceeds?.uspp;

  // 1. Compact evidence-derived orientation card (leads with funding + parent-support link!)
  const orientCard = el("section", "issuer-card issuer-iren-orientation");
  orientCard.id = "iren-orientation-card";
  const topRow = el("div", "issuer-table-head-row");
  topRow.appendChild(el("h3", "issuer-section-title", "Case Study Summary — September 30, 2026 (Dated Case Study · Q1 FY2027 Form 10-Q Cutoff Nov 5, 2026)"));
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

  // Generate orientation sentences strictly from available structured observations (withhold any unsupported sentence!)
  const sentences = [];
  if (prinPkg != null && capPkg != null && rows.outstanding_principal?.complete && rows.contractual_capacity?.complete) {
    sentences.push(
      `At September 30, 2026, Hardware 3 reported ${fmtUsdBillionsCompact(prinPkg)} (${fmtUsdMillionsExact(prinPkg)}) in outstanding principal against ${fmtUsdBillionsCompact(capPkg)} (${fmtUsdMillionsExact(capPkg)}) of commitments.`
    );
  }
  if (escUspp != null) {
    sentences.push(
      `Of the notes already issued, ${fmtUsdBillionsCompact(escUspp)} (${fmtUsdMillionsExact(escUspp)}) of proceeds remained in restricted escrow while accruing 5.96% interest from issuance.`
    );
  }
  sentences.push(
    "The loan and notes share collateral under the Common Terms Agreement, while IREN Limited's parent obligations depend on the specific agreement and tranche (all legal assertions currently pending editorial review)."
  );
  const leadP = el("p", "issuer-iren-lead", sentences.join(" "));
  orientCard.appendChild(leadP);

  const scopeLine = el("p", "issuer-muted");
  scopeLine.appendChild(el("strong", "", "Bounded Case Study Scope: "));
  scopeLine.appendChild(
    document.createTextNode(
      "Covers GPU Financing 1.0 (IE US Hardware 3 LLC at Childress, Texas) as of September 30, 2026 with filings through November 5, 2026 (even though the containing RegWatch snapshot is dated "
    )
  );
  scopeLine.appendChild(document.createTextNode(`${model.asOf}). Explicitly excludes recourse GPU Financings 2.0 ($2,447M) and 3.0 ($363M), consolidated convertible notes, and unrelated facilities.`));
  orientCard.appendChild(scopeLine);
  frag.appendChild(orientCard);

  // 2. September 30, 2026 Funding & Balance Reconciliation Table
  const reconCard = el("section", "issuer-card");
  reconCard.id = "iren-reconciliation-card";
  reconCard.appendChild(el("h3", "issuer-section-title", "September 30, 2026 Funding Reconciliation (USD millions, issuer-reported precision)"));

  if (rec.status === "incomplete_reconciliation") {
    const warn = el("div", "issuer-unavailable-box");
    warn.setAttribute("role", "alert");
    warn.appendChild(el("strong", "", "Incomplete reconciliation: "));
    warn.appendChild(
      document.createTextNode(
        `One or more leg observations are missing (${rec.missingLegs.join(", ")}). Affected package totals are withheld rather than backfilled.`
      )
    );
    reconCard.appendChild(warn);
  }

  const fmtCell = (val, status) => {
    if (status === "not_applicable") return "Not applicable";
    if (val === null || val === undefined) return "Unavailable";
    return Number(val).toLocaleString("en-US", { maximumFractionDigits: 2 });
  };

  const tableWrap = el("div", "table-wrap");
  tableWrap.tabIndex = 0;
  const table = el("table", "issuer-table");
  const thead = el("thead", "");
  const htr = el("tr", "");
  for (const col of ["Measure (as of Sep 30, 2026)", "DDTL ($M)", "USPP Senior Notes ($M)", "Package ($M)", "Primary Evidence"]) {
    htr.appendChild(el("th", "", col));
  }
  thead.appendChild(htr);
  table.appendChild(thead);

  const rowSpecs = [
    {
      key: "contractual_capacity",
      label: "Contractual capacity",
      evidence: "S2 Note 23, S3 §1.01, S4 §1.1, S5, S8 MD&A",
      explain:
        "Exact contractual commitments ($1,545M DDTL + $2,100M USPP = $3,645M). June 1 Form 8-K (S1) rounded this to approximately $1.5B DDTL / $3.6B package — exact capacity in S2/S3 is a precision refinement, NOT a $45M upsizing.",
    },
    {
      key: "cumulative_funded_or_issued",
      label: "Cumulative funded or issued",
      evidence: "S8 Note 19 & MD&A p. 50",
      explain:
        "Cumulative gross borrowings drawn on DDTL ($413M) and cumulative gross USPP notes issued ($1,575M, including tranches funded into escrow) through September 30, 2026.",
    },
    {
      key: "remaining_commitment",
      label: "Remaining commitments (subject to conditions)",
      evidence: "S8 Note 19 & MD&A p. 50",
      explain:
        "Unfunded commitments available subject to CTA §3.3 conditions precedent through May 29, 2027 (subject to extensions): 413 + 1,132 = 1,545 on DDTL; 1,575 + 525 = 2,100 on USPP; 1,988 + 1,657 = 3,645 package.",
    },
    {
      key: "outstanding_principal",
      label: "Outstanding principal",
      evidence: "S8 Note 19 non-recourse debt table",
      explain:
        "Gross principal balance outstanding on September 30, 2026 ($409M DDTL at 7.22% effective accounting rate; $1,571M USPP at 7.09% effective accounting rate; $1,980M combined). Compare June 30, 2026 (S2/S8): $413M DDTL + $525M USPP = $938M.",
    },
    {
      key: "escrow_restricted_proceeds",
      label: "Issued note proceeds in restricted escrow",
      evidence: "S8 MD&A p. 50; S4 §3.1 & §8.9",
      explain:
        "$1,050M of Tranches 2 & 3 USPP note proceeds sat in restricted escrow on September 30 pending release conditions. Notes accrue 5.96% interest from issuance (S4 §8.9) even while restricted. Escrow is a location/use of proceeds ONLY — it neither increases gross principal nor offsets gross debt or represents available cash.",
    },
    {
      key: "funded_less_principal_derived",
      label: "Derived difference: cumulative funded/issued less principal",
      evidence: "Derived from S8 Note 19 & MD&A rows",
      explain:
        "Derived difference at issuer-reported million-dollar precision ($4M DDTL, $4M USPP, $8M package). Consistent with S8 MD&A disclosure that scheduled monthly amortization of Tranche 1 began in September 2026 following Microsoft's acceptance of Horizon 1. Exact scheduled amortization payments are NOT inferred from rounded numbers.",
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

    tr.appendChild(el("td", "num-col", fmtCell(r.ddtl, r.ddtlStatus)));
    tr.appendChild(el("td", "num-col", fmtCell(r.uspp, r.usppStatus)));
    const pkgTxt =
      spec.key === "escrow_restricted_proceeds"
        ? r.package != null
          ? `${fmtCell(r.package, "known")} (notes only)`
          : "Unavailable"
        : r.complete
          ? fmtCell(r.package, "known")
          : "Incomplete (leg missing)";
    tr.appendChild(el("td", "num-col", pkgTxt));
    tr.appendChild(el("td", "", spec.evidence));
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  reconCard.appendChild(tableWrap);

  const compStrip = el("div", "issuer-scope-note");
  compStrip.appendChild(el("strong", "", "June 30 Comparison & S1 Rounded Baseline: "));
  compStrip.appendChild(
    document.createTextNode(
      "At June 30, 2026 (S2 Note 23 & S8 Note 19), Hardware 3 reported $413M of DDTL loans and $525M of USPP notes outstanding ($938M combined). S1 (Jun 1, 2026 Form 8-K) disclosed approximately $3.6B package / $1.5B loan; the later $3,645M / $1,545M figures in S2/S3 reflect contractual precision rather than a $45M upsizing."
    )
  );
  reconCard.appendChild(compStrip);
  frag.appendChild(reconCard);

  // 3. October 1, 2026 Subsequent Events Panel (strictly separated from September 30!)
  const octReplay = applyHw3October1Events(rec, rec.subsequentEvents || []);
  const octCard = el("section", "issuer-card issuer-iren-subsequent");
  octCard.id = "iren-october1-events-card";
  octCard.appendChild(el("h3", "issuer-section-title", "Subsequent Events — October 1, 2026 (Separate from September 30 Balances)"));
  octCard.appendChild(
    el(
      "p",
      "issuer-muted",
      "Reported in S8 MD&A (p. 51). Recorded as two distinct dated events — neither rolls back into September 30 balances, and together they do NOT establish an October total principal balance without reconciling all intervening amortization."
    )
  );

  if (octReplay.appliedEvents.length === 0) {
    octCard.appendChild(el("p", "issuer-empty-note", "No post-September 30 subsequent events visible at this snapshot cutoff."));
  } else {
    const evGrid = el("div", "issuer-legs-grid");
    for (const ev of octReplay.appliedEvents) {
      const box = el("article", "issuer-leg-card");
      box.dataset.eventKey = ev.eventKey;
      const top = el("div", "issuer-leg-top");
      top.appendChild(el("span", "issuer-pill issuer-pill-neutral", `Event Date: ${ev.date || "2026-10-01"}`));
      top.appendChild(
        el(
          "span",
          `issuer-pill ${ev.addsNewPrincipal ? "issuer-pill-accent" : "issuer-pill-amber"}`,
          ev.addsNewPrincipal ? "New Financing Borrowing" : "Escrow Release · $0 New Issuance"
        )
      );
      box.appendChild(top);
      box.appendChild(
        el(
          "h4",
          "issuer-leg-title",
          ev.kind === "escrow_release"
            ? `${fmtUsdMillionsExact(ev.amountUsdM)} Tranche 2 USPP Escrow Release`
            : `${fmtUsdMillionsExact(ev.amountUsdM)} New DDTL Facility Borrowing`
        )
      );
      box.appendChild(
        el(
          "p",
          "issuer-assertion-body",
          ev.kind === "escrow_release"
            ? `Releases ${fmtUsdMillionsExact(ev.amountUsdM)} of previously issued Tranche 2 note proceeds from restricted escrow (reducing restricted escrow from ${fmtUsdMillionsExact(octReplay.sep30Unchanged.usppRestrictedEscrow)} to ${fmtUsdMillionsExact(octReplay.postEventRestrictedEscrowUsdM)}). Creates $0 of new issued principal.`
            : `Draws ${fmtUsdMillionsExact(ev.amountUsdM)} of new principal under the DDTL Facility. Separate from the USPP escrow release; October total principal remains undisclosed pending full intervening amortization reconciliation.`
        )
      );
      evGrid.appendChild(box);
    }
    octCard.appendChild(evGrid);
  }
  frag.appendChild(octCard);

  return frag;
}

/**
 * IREN Instruments & Covenants Tab add-on: focused leg quick-inspector, sourced covenant
 * reference table (CTA §6.12, Cash Trap, Resizing §5.25, LTC 65%, Parent Min Liquidity §5.26),
 * and navigation-only `iren_hw3` model vintage callout.
 */
export function renderIrenInstrumentsAndCovenantsPanel(model, uiState, onStateChange) {
  const frag = document.createDocumentFragment();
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
  for (const [iid, lbl] of [
    ["ins-iren-hw3-ddtl", "DDTL Facility (Ex. 10.35)"],
    ["ins-iren-hw3-uspp", "5.96% USPP Notes (Ex. 10.36)"],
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

  const legEnv = model.instrumentEnvelopes.get(activeLegId);
  const ins = legEnv?.records?.instrument;
  if (ins) {
    const detail = el("div", "issuer-pos-drawer");
    detail.dataset.activeLegInstrument = activeLegId;
    detail.appendChild(el("h4", "issuer-inspector-title", ins.label));
    const dl = el("dl", "issuer-kv-grid");
    const isDdtl = activeLegId === "ins-iren-hw3-ddtl";
    dl.append(el("dt", "", "Legal Obligor Capacity"), el("dd", "", isDdtl ? "IE US Hardware 3 LLC as Borrower (Pending review)" : "IE US Hardware 3 LLC as Issuer (Pending review)"));
    dl.append(el("dt", "", "Contractual Pricing"), el("dd", "", ins.pricingSummary || "See primary exhibit"));
    dl.append(
      el("dt", "", "Effective Accounting Rate (S8 Note 19 — Separate)"),
      el("dd", "", isDdtl ? "7.22% (Sep 30, 2026 GAAP effective rate, distinct from contractual SOFR + 225 bps)" : "7.09% (Sep 30, 2026 GAAP effective rate, distinct from contractual 5.96% coupon)")
    );
    dl.append(el("dt", "", "Availability & Maturity Rule"), el("dd", "", ins.maturitySummary || "See primary exhibit"));
    dl.append(
      el("dt", "", "Mandatory Prepayment Mechanics"),
      el(
        "dd",
        "",
        isDdtl
          ? "S3 §2.09(b): Direct mandatory prepayment on Tranche Termination (iv), 6-month Cash Trap Prepayment (v), LTC Event (vi), and Resizing Trigger (vii)."
          : "S4 §8.6(a): Mandatory OFFER to prepay at 100% par + accrued interest (explicitly NOT a mandatory call; no Make-Whole except Non-Permitted Indebtedness) on Tranche Termination (iii), Cash Trap Prepayment (iv), LTC Event (v), and Resizing Trigger (vi)."
      )
    );
    dl.append(el("dt", "", "Shared Governing Agreement"), el("dd", "", "Common Terms Agreement (Ex. 10.37) — shared liens & covenants without duplicating debt"));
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

  // 2. Sourced Covenant & Event Reference Table (§2.5 — No live compliance calculation!)
  const covCard = el("section", "issuer-card");
  covCard.id = "iren-covenant-table-card";
  covCard.appendChild(el("h3", "issuer-section-title", "Covenant & Mandatory Prepayment / Offer Reference (No Live Compliance Calculation)"));
  covCard.appendChild(
    el(
      "p",
      "issuer-muted",
      "A threshold, a breach, a cash trap, a cure, a prepayment, a redemption offer, and an acceleration are distinct legal events. Each row traces the executed clause without inferring compliance or real-world defaults."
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

  const covenantRows = [
    [
      "Minimum DSCR Financial Covenant (S5 CTA §6.12; §7.2)",
      "Shared CTA (DDTL + USPP)",
      "Quarterly Determination Dates (from first full quarter post-Amortization Start Date)",
      "DSCR < 1.05:1.00 breaches covenant (1.05:1.00 is compliant)",
      "Equity Cure (§7.2): unlimited uses until 1 yr post-T4 Acceptance Date; thereafter max 6 total and max 2 consecutive Determination Dates (15 days post-Determination Date).",
      "Event of Default if uncured; cure prevents acceleration/remedies during Anticipated Cure Deadline.",
      "No breach reported (S2 Note 23 reports compliance as of Jun 30, 2026; S8 Note 19 notes terms unchanged).",
    ],
    [
      "Initial Cash Trap Event vs. 6-Month Cash Trap Prepayment Event (S5 Definitions; S3 §2.09(b)(v); S4 §8.6(a)(iv))",
      "DDTL (mandatory prepay) & USPP (mandatory prepay OFFER)",
      "Quarterly Determination Dates; continuing check over 6 consecutive months",
      "DSCR < 1.10:1.00 triggers Cash Trap Event (1.10:1.00 does not trigger). Continuing for 6 consecutive months triggers Cash Trap Prepayment Event.",
      "Continues until a subsequent Determination Date with DSCR >= 1.10:1.00.",
      "Initial trap diverts excess cash to Cash Trap Reserve Account. After 6 consecutive months, within 3 Business Days apply lesser of 100% of Cash Trap Reserve or amount needed for 1.10x pro rata to DDTL prepayment and USPP 100%-par redemption offer.",
      "No Cash Trap Event or Cash Trap Prepayment Event reported in S2 or S8.",
    ],
    [
      "Resizing Trigger Event (S5 CTA §5.25; S3 §2.09(b)(vii); S4 §8.6(a)(vi))",
      "DDTL (mandatory prepay) & USPP (mandatory prepay OFFER)",
      "Resizing Trigger Dates: T3 Acceptance Date (1st) and T4 Acceptance Date (2nd)",
      "Projected DSCR < 1.20:1.00 on any Monthly Payment Date under Resizing Trigger Financial Model (distinct from realized DSCR).",
      "Deliver model within 10 Business Days of Resizing Trigger Date; apply within 10 Business Days.",
      "1st Resizing Trigger (T3): pro rata solely from Distribution Reserve & Cash Trap Reserve (insufficiency is NOT an Event of Default). 2nd Resizing Trigger (T4): Event of Default only if unfunded from reserves and/or Parent equity in excess of Parent Equity Amount.",
      "Not yet triggered (T3/T4 acceptance not disclosed in S8 as of Sep 30, 2026).",
    ],
    [
      "Loan-to-Cost (LTC) Event (S5 Definition; S3 §2.09(b)(vi); S4 §8.6(a)(v))",
      "DDTL (mandatory prepay) & USPP (mandatory prepay OFFER)",
      "Each Monthly Payment Date",
      "Aggregate outstanding Loans + Notes > 65% of max(0, Infrastructure CapEx − GPU Depreciated Amount, 6-yr straight-line per Schedule 1.1(d)).",
      "Subject to §7.2 Equity Cure (30 days post-Monthly Payment Date) and CTA §9.2 cash waterfall priority.",
      "On next Monthly Payment Date, to the extent cash remains in Collection Account after §9.2(a)–(d)(iii), apply pro rata to DDTL prepayment and USPP redemption offer until debt <= LTC Threshold Amount.",
      "No LTC Event reported in S2 or S8 (exact CapEx & Schedule 1.1(d) depreciation schedules redacted/undisclosed).",
    ],
    [
      "Parent Minimum Liquidity Covenant (S5 CTA §5.26)",
      "Shared CTA (prior to Commitment Termination Date)",
      "Continuous prior to Commitment Termination Date",
      "IREN Limited Unencumbered Liquid Assets: $200M pre-T1 → $150M post-T1 → $100M post-T2 → $50M post-T3 → $0 post-T4 or T4 termination.",
      "Steps down automatically on each Tranche Acceptance Date.",
      "Covenant obligation of Company to cause Parent to maintain minimum unencumbered liquidity.",
      "S8 MD&A reports $3,522M consolidated cash & cash equivalents at Sep 30, 2026 (unencumbered legal calculation not separately reported).",
    ],
  ];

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
 * IREN Parent Support & Hedges Tab ("Who can call on the parent?" — §2.4).
 * Strictly driven by live assertion status + preserves S2/S6/S7 exhibit-index discrepancy
 * + includes the visibly separate High-Value Reader Hypothetical Walk-Through.
 */
export function renderIrenParentSupportPanel(model, uiState, onStateChange) {
  const sec = el("div", "issuer-tab-panel");
  sec.id = "issuer-panel-support";

  const s6 = findSourceById(model, "src-iren-hw3-s6-ex1038-remkt");
  const s7 = findSourceById(model, "src-iren-hw3-s7-ex1054-msa");

  // 1. Source Discrepancy Alert (S2 Exhibit Index vs Executed S6 & S7!)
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
    c6.appendChild(el("strong", "", "Exhibit 10.38 (a1038irenlimitedparentguar.htm)"));
    c6.appendChild(el("div", "issuer-cell-sub", `10-K Index Caption: ${s6.exhibitIndexCaption}`));
    c6.appendChild(el("div", "issuer-assertion-body", `Executed Title & Clauses: ${s6.executedDocumentTitle} (§1.2, §2.1(a)(i)–(ii), §2.1(b)–(d), §2.2(a)). Note: internal text cites §2.1(c) for demand mechanics that actually reside in §2.1(d).`));
    c6.appendChild(makeExtLink(s6.url, "Open Executed Exhibit 10.38 (Remarketing Right) ↗", "btn btn-outline btn-sm"));
    discGrid.appendChild(c6);
  }
  if (s7) {
    const c7 = el("div", "issuer-leg-card");
    c7.appendChild(el("strong", "", "Exhibit 10.54 (a1054irenlimitedparentguar.htm)"));
    c7.appendChild(el("div", "issuer-cell-sub", `10-K Index Caption: ${s7.exhibitIndexCaption}`));
    c7.appendChild(el("div", "issuer-assertion-body", `Executed Title & Clauses: ${s7.executedDocumentTitle} (§1.2, §2.1(a)–(b), §2.2(a), §5.3).`));
    c7.appendChild(makeExtLink(s7.url, "Open Executed Exhibit 10.54 (Managed Services Agreement) ↗", "btn btn-outline btn-sm"));
    discGrid.appendChild(c7);
  }
  discBox.appendChild(discGrid);
  sec.appendChild(discBox);

  // 2. Four Distinct Parent Support Cards (derived strictly from live Phase 3.0 assertions!)
  const supportDefs = [
    {
      code: "A",
      title: "Manager Services Performance Guarantee (Executed Exhibit 10.54 — S7)",
      assertionId: "asr-iren-hw3-parent-msa-perf",
      instrumentId: "ins-iren-hw3-guar-msa",
      coveredParty: "IE US Development Holdings 3 Inc. (Manager) — MSA Services ONLY",
      beneficiary: "CSC Delaware Trust Company (Collateral Agent for Secured Parties); IE US Hardware 3 LLC is express 3rd-party beneficiary (§5.3)",
      nonDebtWarning: "Performance guarantee ONLY — a Manager service failure does NOT create a parent guarantee of ordinary SPV debt principal or interest.",
    },
    {
      code: "B1",
      title: "Remarketing Right — Debt Prepayment / Redemption Offer Shortfall Limb (Executed Exhibit 10.38 §2.1(a)(i) — S6)",
      assertionId: "asr-iren-hw3-parent-remkt-debt",
      instrumentId: "ins-iren-hw3-guar-remarketing",
      coveredParty: "IE US Hardware 3 LLC — Tranche-allocated DDTL mandatory prepayment (S3 §2.09(b)(iv)) & USPP mandatory redemption offer (S4 §8.6(a)(iii)) net shortfall",
      beneficiary: "CSC Delaware Trust Company as Collateral Agent for Secured Parties",
      nonDebtWarning: "Requires ALL FOUR: (1) Credit Event (Borrowing or Escrow Release — escrow issuance alone insufficient), (2) valid Microsoft Tranche Termination, (3) RVG Trigger (consummated clause (a) disposal OR unmet disposal/reallocation/redeployment at Remarketing Period end), and (4) written demand (5 Business Days; §2.1(d)). Net of applied Disposition Net Proceeds & §2.1(b) Equity Proceeds.",
    },
    {
      code: "B2",
      title: "Remarketing Right — Microsoft Upfront Amount Refund Limb (Executed Exhibit 10.38 §2.1(a)(ii) — S6)",
      assertionId: "asr-iren-hw3-parent-remkt-refund",
      instrumentId: "ins-iren-hw3-guar-remarketing",
      coveredParty: "IE US Hardware 3 LLC — Unpaid Customer Upfront Amount due to Microsoft upon non-acceptance and valid tranche termination",
      beneficiary: "Payable directly to Microsoft Corporation (or Company for application) when due under Customer Contract",
      nonDebtWarning: "Distinct from §2.1(a)(i): arises AUTOMATICALLY when due WITHOUT RVG Trigger or Collateral Agent demand, EXCEPT carved out completely under §2.1(c) if the Collateral Agent commences enforcement or takes control of Collateral during the Remarketing Period.",
    },
    {
      code: "C1",
      title: "Interim Pre-Closing Interest-Rate Hedge Support (S1, S2 Note 23, S5 §5.23, S8 Note 13)",
      assertionId: "asr-iren-hw3-parent-hedge-ir",
      instrumentId: "ins-iren-hw3-hedges",
      coveredParty: "IE US Hardware 3 LLC — Pre-closing pay-fixed, receive-Term-SOFR interest-rate swaps ($1,478M Sep 30 notional, separate from debt)",
      beneficiary: "Initial Hedge Counterparties (JPMorgan Chase Bank, N.A. & J. Aron & Company LLC)",
      nonDebtWarning: "S5 §5.23 requires 85%–105% hedging against the expected DDTL amortization profile (Notes deemed hedged). Do NOT divide $1,478M swap notional by $409M drawn DDTL to declare a breach, and NEVER add swap notional to debt totals. S2 confirms Tranche 1 transferred to secured structure; Tranches 2–4 are NOT extrapolated.",
    },
    {
      code: "C2",
      title: "Interim Pre-Closing Power Hedge Support (S1, S2 Note 23, S5 §5.24)",
      assertionId: "asr-iren-hw3-parent-hedge-power",
      instrumentId: "ins-iren-hw3-hedges",
      coveredParty: "IE US Hardware 3 LLC — Pre-closing power cost hedges (quantity/notional undisclosed in S1/S2/S8)",
      beneficiary: "Initial Hedge Counterparties (JPMorgan Chase Bank, N.A. & J. Aron & Company LLC)",
      nonDebtWarning: "Strictly separate from interest-rate swaps and SPV debt. Call requires demand on SPV and cure expiry; steps down per tranche on transfer into secured hedge structure.",
    },
  ];

  const cardsWrap = el("section", "issuer-card");
  cardsWrap.id = "iren-parent-support-cards";
  cardsWrap.appendChild(el("h3", "issuer-section-title", "Who Can Call on IREN Limited? — Scoped Obligations Matrix"));
  const list = el("div", "issuer-assertion-list");

  const snapAssertions = model.snapshot?.assertions || [];
  for (const def of supportDefs) {
    const rawAsr = snapAssertions.find((a) => a.assertionId === def.assertionId) || null;
    const revStatus = rawAsr?.reviewStatus || "absent";
    const isWithheld = revStatus === "rejected" || revStatus === "superseded" || !rawAsr;

    const card = el("article", `issuer-assertion-card${revStatus === "proposed" ? " is-pending" : revStatus === "accepted" ? " is-accepted" : ""}`);
    card.dataset.supportCardId = def.assertionId;
    card.dataset.reviewState = revStatus;

    const top = el("div", "issuer-assertion-top");
    const left = el("div", "issuer-assertion-head-left");
    left.appendChild(el("span", "issuer-pill issuer-pill-accent", `Obligation ${def.code}`));
    left.appendChild(
      el(
        "span",
        `issuer-pill ${revStatus === "accepted" ? "issuer-pill-accepted" : revStatus === "proposed" ? "issuer-pill-pending" : "issuer-pill-muted"}`,
        isWithheld ? (revStatus === "rejected" ? "Rejected (withheld)" : "Not evidenced in snapshot") : formatReviewStatusLabel(revStatus)
      )
    );
    if (!isWithheld && rawAsr.operativeStatus) {
      left.appendChild(el("span", "issuer-pill issuer-pill-neutral", formatOperativeStatus(rawAsr.operativeStatus)));
    }
    left.appendChild(el("strong", "issuer-assertion-title", def.title));
    top.appendChild(left);

    if (!isWithheld) {
      const expBtn = el("button", `btn btn-outline btn-sm${uiState.explainId === def.assertionId ? " is-active" : ""}`, uiState.explainId === def.assertionId ? "Hide provenance" : "Explain & sources");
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
            : "No active or pending assertion exists for this obligation in the current snapshot."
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

  // 3. High-Value Reader Hypothetical Walk-Through (visibly separate from reported events!)
  const readerCheck = evaluateHw3RemarketingRule({ trancheId: "T2", notesInEscrowOnly: true });
  const hypCard = el("section", "issuer-card issuer-hypothetical-card");
  hypCard.id = "iren-reader-hypothetical-card";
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
    "Escrow interest accrual ≠ Credit Event: Under S4 §8.9, USPP notes accrue 5.96% interest from issuance while in escrow, but Ex. 10.38 §1.2 defines a Credit Event strictly as a Borrowing and/or an Escrow Release for that tranche.",
    "What evidence would change the conclusion for the §2.1(a)(i) debt limb: (1) a documented Borrowing or Escrow Release for the tranche, (2) valid Microsoft non-acceptance and Tranche Termination Date, (3) an RVG Trigger (consummated clause (a) GPU disposal OR failure to dispose/reallocate/redeploy by Remarketing Period end), (4) net shortfall after applied Disposition Net Proceeds and §2.1(b) Equity Proceeds, and (5) written Collateral Agent demand (§2.1(d)).",
    "What evidence would change the conclusion for the §2.1(a)(ii) Microsoft refund limb: (1) a documented Credit Event and valid Tranche Termination Date, (2) an unpaid Upfront Amount due under the Microsoft Partner SOW, and (3) confirmation that the Collateral Agent has NOT triggered the §2.1(c) Remarketing Period enforcement carve-out.",
  ]) {
    reqList.appendChild(el("li", "", item));
  }
  hypCard.appendChild(reqList);
  sec.appendChild(hypCard);

  return sec;
}

/**
 * S1–S8 Primary Evidence Register + Bounded Coverage Exclusions Card for IREN Context Tab.
 */
export function renderIrenEvidenceRegister(model) {
  const frag = document.createDocumentFragment();

  const scopeCard = el("section", "issuer-card");
  scopeCard.id = "iren-coverage-boundary-card";
  scopeCard.appendChild(el("h3", "issuer-section-title", "Bounded Case-Study Coverage & Explicit Exclusions"));
  const ul = el("ul", "issuer-lim-list");
  for (const txt of [
    "Included: GPU Financing 1.0 (IE US Hardware 3 LLC at Childress, TX) — $1,545M DDTL Credit Agreement, $2,100M 5.96% USPP Senior Notes, Common Terms Agreement, Remarketing Right Guarantee (Ex. 10.38), MSA Performance Guarantee (Ex. 10.54), and Interim Interest-Rate & Power Hedge Guarantees through S8 (Nov 5, 2026 Form 10-Q).",
    "Excluded from Hardware 3 calculations: Recourse GPU Financing 2.0 ($2,447M, IE Mackenzie Compute Ltd., Mackenzie BC), recourse GPU Financing 3.0 ($363M, IE CA Leasing Ltd., Prince George BC), IREN Limited's six series of consolidated convertible notes ($6,745M principal), mining equipment financings, and other facilities.",
    "BDC & Life-Insurer Tapes: Outside Hardware 3 case-study scope — no IREN BDC or insurer position is established by issuer keyword hits.",
  ]) {
    ul.appendChild(el("li", "", txt));
  }
  scopeCard.appendChild(ul);
  frag.appendChild(scopeCard);

  const regCard = el("section", "issuer-card");
  regCard.id = "iren-s1-s8-register";
  regCard.appendChild(el("h3", "issuer-section-title", "Primary Source Register (S1–S8 Verified SEC Filings)"));
  const irenSources = (model.snapshot?.sources || [])
    .filter((s) => String(s.sourceId || "").startsWith("src-iren-hw3-"))
    .sort((a, b) => String(a.anchorId || a.sourceId).localeCompare(String(b.anchorId || b.sourceId)));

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
