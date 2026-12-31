/**
 * Compute & Power RegWatch — CoreWeave Structure Diagram Composition (Phase 3.1.1).
 *
 * Issuer-specific graph geometry for `#issuer/coreweave`.
 * Derives every entity name, pledge role, commitment/principal figure, pricing, maturity,
 * recourse relationship status (`accepted` | `proposed` | `rejected` | `absent` | `unavailable`),
 * and tenant strip strictly from authoritative records via the shared dossier model.
 * Never embeds hardcoded legal conclusions, dollar figures, review badges, or pricing.
 */

import {
  extractExplicitLegalStructure,
  formatDealPricing,
  inspectAssertionState,
  summarizeInstrumentMeasure,
} from "./issuer_dossier_model.js?v=20261231f";
import { el, makeExtLink, makeNavLink, svgEl } from "./issuer_dossier_renderers.js?v=20261231f";
import { fmtUsdM } from "./overview_ui.js?v=20261231f";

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
        title:
          convDeal?.coupon_rate_pct != null && convDeal?.maturityDate
            ? `${convDeal.coupon_rate_pct}% Converts due ${convDeal.maturityDate.slice(0, 4)}`
            : (convEnv?.records?.instrument?.label || "Convertible Senior Notes")
                .replace(/^CoreWeave, Inc\.\s+/i, "")
                .replace(/\s*\([^)]*\)$/, ""),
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
 * Render the CoreWeave conceptual legal-structure SVG + unclipped Separate Tenant callout.
 */
export function buildCoreWeaveStructureSvg(model, activeSelection, onSelect) {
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
    accentClass:
      instruments.ddtl55.edge.tone === "amber" && instruments.ddtl55.edge.showAffirmativeEdge ? "is-amber-node" : "",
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

  const tenantBox = el("div", "issuer-tenant-callout");
  tenantBox.id = "issuer-tenant-callout";
  if (!tenantSection.available) {
    tenantBox.appendChild(
      el("div", "issuer-tenant-callout-title", "SEPARATE TENANT RELATIONSHIPS (FINANCING TAPE UNAVAILABLE)")
    );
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
