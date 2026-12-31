import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  applyHw3October1Events,
  entityRoles,
  evaluateHw3CovenantRule,
  evaluateHw3RemarketingRule,
  groupContext,
  instrumentContext,
  reconcileHw3Funding,
} from "../js/entity_relationships.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const LIVE_SNAP = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "entity_relationships.json"), "utf8"));
const EXPECTED = JSON.parse(
  fs.readFileSync(path.join(ROOT, "tests", "fixtures", "entity_relationships", "frozen_iren_hw3_expected_s1_s8.json"), "utf8")
);

test("IREN HW3 (JS): A01–A11 reconciliation, October 1 idempotent replay, remarketing/covenant boundaries, and bit-for-bit Python↔JS parity", () => {
  // 1. Live snapshot reconciles exact Sep 30 numbers and exposes two Oct 1 subsequent events separately
  const rec = reconcileHw3Funding(LIVE_SNAP);
  assert.equal(rec.status, "ok");
  assert.equal(rec.rows.contractual_capacity.ddtl, EXPECTED.september30_2026.contractualCapacityUsdM.ddtl);
  assert.equal(rec.rows.contractual_capacity.uspp, EXPECTED.september30_2026.contractualCapacityUsdM.uspp);
  assert.equal(rec.rows.contractual_capacity.package, EXPECTED.september30_2026.contractualCapacityUsdM.package);
  assert.equal(rec.rows.cumulative_funded_or_issued.package, EXPECTED.september30_2026.cumulativeFundedOrIssuedUsdM.package);
  assert.equal(rec.rows.remaining_commitment.package, EXPECTED.september30_2026.remainingCommitmentsUsdM.package);
  assert.equal(rec.rows.outstanding_principal.package, EXPECTED.september30_2026.outstandingPrincipalUsdM.package);
  assert.equal(rec.rows.escrow_restricted_proceeds.ddtl, null);
  assert.equal(rec.rows.escrow_restricted_proceeds.uspp, EXPECTED.september30_2026.restrictedEscrowUsdM.uspp);
  assert.equal(rec.rows.funded_less_principal_derived.package, EXPECTED.september30_2026.fundedLessPrincipalDerivedUsdM.package);
  assert.equal(rec.subsequentEvents.length, 2);

  // 2. Idempotent Oct 1 replay (A05)
  const octOnce = applyHw3October1Events(rec, rec.subsequentEvents);
  const octTwice = applyHw3October1Events(rec, [...rec.subsequentEvents, ...rec.subsequentEvents]);
  assert.equal(octOnce.escrowReleasedUsdM, 525);
  assert.equal(octOnce.postEventRestrictedEscrowUsdM, 525);
  assert.equal(octOnce.newUsppIssuedPrincipalUsdM, 0);
  assert.equal(octOnce.newDdtlBorrowingUsdM, 388);
  assert.equal(octOnce.octoberTotalPrincipalUsdM, null);
  assert.equal(octTwice.escrowReleasedUsdM, 525);
  assert.equal(octTwice.newDdtlBorrowingUsdM, 388);
  assert.equal(octTwice.skippedDuplicateEventKeys.length, 2);

  // 3. High-value reader test (A08) & Tranche/Hedge/MSA isolation (A09)
  const readerQ = evaluateHw3RemarketingRule({ trancheId: "T2", notesInEscrowOnly: true });
  assert.equal(readerQ.verdict, "insufficient_evidence");
  assert.equal(readerQ.debtLimbTriggered, false);
  assert.equal(readerQ.refundLimbTriggered, false);
  assert.equal(readerQ.estimatedDollarLossUsdM, null);

  const t1Acc = evaluateHw3RemarketingRule({ trancheId: "T1", trancheAccepted: true, hedgeTransferredTranches: ["T1"], managerServiceFailure: true });
  assert.equal(t1Acc.verdict, "released_for_tranche_only");
  assert.equal(t1Acc.otherTranches.T2, "unchanged_separate_state");
  assert.equal(t1Acc.hedgeSupportStateByTranche.T1, "transferred_to_secured_structure");
  assert.equal(t1Acc.hedgeSupportStateByTranche.T2, "interim_parent_support_unconfirmed_transfer");
  assert.equal(t1Acc.msaDebtGuaranteeCreated, false);

  // 4. Strict covenant boundaries (A10)
  assert.equal(evaluateHw3CovenantRule({ rule: "dscr_min_105", dscr: 1.05 }).triggered, false);
  assert.equal(evaluateHw3CovenantRule({ rule: "dscr_min_105", dscr: 1.049 }).triggered, true);
  assert.equal(evaluateHw3CovenantRule({ rule: "cash_trap", dscr: 1.08, consecutiveMonths: 1 }).cashTrapPrepaymentEventTriggered, false);
  assert.equal(evaluateHw3CovenantRule({ rule: "cash_trap", dscr: 1.08, consecutiveMonths: 6 }).cashTrapPrepaymentEventTriggered, true);
  assert.equal(evaluateHw3CovenantRule({ rule: "resizing_120", projectedDscr: 1.2 }).triggered, false);
  assert.equal(evaluateHw3CovenantRule({ rule: "ltc_65", aggregateDebtUsdM: 520, infraCapexUsdM: 1000, gpuDepreciatedAmountUsdM: 200 }).triggered, false);

  // 5. Bit-for-bit Python <-> JS parity on IREN Hardware 3 selectors, mixed-period guard, & full Ex. 10.38 rule matrix
  const scenarios = [
    { trancheId: "T2", notesInEscrowOnly: true },
    { trancheId: "T1", trancheAccepted: true, hedgeTransferredTranches: ["T1"], managerServiceFailure: true },
    { trancheId: "T4", trancheAccepted: true, hedgeTransferredTranches: ["T1"] },
    { trancheId: "T2", dischargeOfSecuredObligations: true },
    { trancheId: "T3", allTranchesReleased: true },
    { trancheId: "T1", paymentAvoidedOrReturned: true, avoidedPaymentAmountUsdM: 85.0 },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, upfrontAmountAlreadyRepaid: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, upfrontAmountDueUnderContract: true, unpaidUpfrontAmountDueUsdM: 150.0 },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, upfrontAmountDueUnderContract: true, unpaidUpfrontAmountDueUsdM: 150.0, collateralAgentEnforcedDuringRemarketing: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, upfrontAmountDueUnderContract: true, unpaidUpfrontAmountDueUsdM: 150.0, collateralAgentEnforcedAfterRemarketingPeriod: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, disposalConsummated: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 300.0, appliedEquityProceedsUsdM: 50.0, writtenDemandDelivered: false },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, disposalConsummated: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 300.0, appliedEquityProceedsUsdM: 50.0, writtenDemandDelivered: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, disposalConsummated: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 300.0, appliedEquityProceedsUsdM: 50.0, writtenDemandDelivered: true, demandDeliveredAfter4pmSydney: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, disposalConsummated: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 300.0, appliedEquityProceedsUsdM: 50.0, automaticStayInEffect: true, remarketingPeriodEnded: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, disposalConsummated: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 300.0, appliedEquityProceedsUsdM: 50.0, automaticStayInEffect: true, firstBusinessDayAfterRemarketingPeriodReached: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, disposalConsummated: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 300.0, appliedEquityProceedsUsdM: 50.0, automaticStayPreventsNotice: true, remarketingPeriodEnded: true, firstBusinessDayAfterRemarketingPeriodReached: false },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, remarketingPeriodExpiredUnmet: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 300.0, appliedEquityProceedsUsdM: 50.0, automaticStayInEffect: true, stayAppliesToNoticeDelivery: false, firstBusinessDayAfterRemarketingPeriodReached: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, remarketingPeriodExpiredUnmet: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 300.0, appliedEquityProceedsUsdM: 50.0, automaticStayPreventsNotice: true, firstBusinessDayAfterRemarketingPeriodReached: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, remarketingPeriodExpiredUnmet: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 300.0, appliedEquityProceedsUsdM: 50.0, automaticStayInEffect: true, stayAppliesToNoticeDelivery: true, firstBusinessDayAfterRemarketingPeriodReached: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, disposalConsummated: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 450.0, appliedEquityProceedsUsdM: 50.0, writtenDemandDelivered: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, disposalConsummated: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 450.0, appliedEquityProceedsUsdM: 50.0, writtenDemandDelivered: false, upfrontAmountDueUnderContract: true, unpaidUpfrontAmountDueUsdM: 120.0, appliedRefundEquityProceedsUsdM: 0.0, collateralAgentEnforcedDuringRemarketing: false },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, disposalConsummated: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 450.0, appliedEquityProceedsUsdM: 50.0, upfrontAmountDueUnderContract: true, unpaidUpfrontAmountDueUsdM: 120.0, appliedRefundEquityProceedsUsdM: 0.0, collateralAgentEnforcedDuringRemarketing: true },
    { trancheId: "T2", borrowingOccurred: true, trancheTerminated: true, disposalConsummated: true, trancheDebtAllocatedUsdM: 500.0, dispositionNetProceedsUsdM: 300.0, appliedEquityProceedsUsdM: 50.0, writtenDemandDelivered: true, upfrontAmountDueUnderContract: true, unpaidUpfrontAmountDueUsdM: 120.0, appliedRefundEquityProceedsUsdM: 20.0, collateralAgentEnforcedAfterRemarketingPeriod: true },
  ];

  // Mixed-period synthetic snapshot (remove Sep 30 USPP principal, keep Jun 30 $525M)
  const mixedSnap = JSON.parse(JSON.stringify(LIVE_SNAP));
  mixedSnap.observations = mixedSnap.observations.filter(
    (o) => !(o.observationId === "obs-iren-hw3-uspp-prin" && o.observedOn === "2026-09-30")
  );
  const recMixedJs = reconcileHw3Funding(mixedSnap);
  assert.equal(recMixedJs.status, "incomplete_reconciliation");
  assert.equal(recMixedJs.rows.outstanding_principal.ddtl, 409);
  assert.equal(recMixedJs.rows.outstanding_principal.uspp, null);
  assert.equal(recMixedJs.rows.outstanding_principal.usppStaleObservation.value, 525);
  assert.equal(recMixedJs.rows.outstanding_principal.package, null);
  assert.equal(recMixedJs.rows.funded_less_principal_derived.ddtl, 4);
  assert.equal(recMixedJs.rows.funded_less_principal_derived.uspp, null);
  assert.equal(recMixedJs.rows.funded_less_principal_derived.package, null);

  const pyOut = execFileSync(
    "python",
    [
      "-c",
      `
import copy, json, sys
from pathlib import Path
from scripts.entity_relationships import (
    group_context, entity_roles, instrument_context,
    reconcile_hw3_funding, apply_hw3_october1_events,
    evaluate_hw3_remarketing_rule, evaluate_hw3_covenant_rule,
)
scenarios = json.loads(sys.argv[1])
snap = json.loads(Path("data/entity_relationships.json").read_text(encoding="utf-8"))
rec = reconcile_hw3_funding(snap)
mixed = copy.deepcopy(snap)
mixed["observations"] = [o for o in mixed["observations"] if not (o.get("observationId") == "obs-iren-hw3-uspp-prin" and o.get("observedOn") == "2026-09-30")]
out = {
    "grp": group_context(snap, "iren"),
    "parent": entity_roles(snap, "ent-iren-limited"),
    "spv": entity_roles(snap, "ent-iren-hw3-llc"),
    "ddtl": instrument_context(snap, "ins-iren-hw3-ddtl"),
    "uspp": instrument_context(snap, "ins-iren-hw3-uspp"),
    "remkt": instrument_context(snap, "ins-iren-hw3-guar-remarketing"),
    "rec": rec,
    "recMixed": reconcile_hw3_funding(mixed),
    "oct": apply_hw3_october1_events(rec, rec["subsequentEvents"] + rec["subsequentEvents"]),
    "rmkScenarios": [evaluate_hw3_remarketing_rule(s) for s in scenarios],
    "covRule": evaluate_hw3_covenant_rule({"rule": "cash_trap", "dscr": 1.08, "consecutiveMonths": 1}),
}
print(json.dumps(out, sort_keys=True))
`,
      JSON.stringify(scenarios),
    ],
    { cwd: ROOT, encoding: "utf8" }
  );
  const py = JSON.parse(pyOut);
  const jsOut = {
    grp: groupContext(LIVE_SNAP, "iren"),
    parent: entityRoles(LIVE_SNAP, "ent-iren-limited"),
    spv: entityRoles(LIVE_SNAP, "ent-iren-hw3-llc"),
    ddtl: instrumentContext(LIVE_SNAP, "ins-iren-hw3-ddtl"),
    uspp: instrumentContext(LIVE_SNAP, "ins-iren-hw3-uspp"),
    remkt: instrumentContext(LIVE_SNAP, "ins-iren-hw3-guar-remarketing"),
    rec,
    recMixed: recMixedJs,
    oct: octTwice,
    rmkScenarios: scenarios.map((s) => evaluateHw3RemarketingRule(s)),
    covRule: evaluateHw3CovenantRule({ rule: "cash_trap", dscr: 1.08, consecutiveMonths: 1 }),
  };

  assert.deepEqual(jsOut, py, "Python and Node IREN Hardware 3 selectors, mixed-period reconciliation, and Ex. 10.38 rule matrix must match bit-for-bit");
});

import { renderIssuerDossierView } from "../js/issuer_page_ui.js";

function withDom(fn) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLs = globalThis.localStorage;
  const store = new Map();
  class CL {
    constructor(n) { this._n = n; }
    _t() { return String(this._n.className || "").split(/\s+/).filter(Boolean); }
    add(...c) { const s = new Set(this._t()); c.forEach((x) => x && s.add(x)); this._n.className = [...s].join(" "); }
    remove(...c) { const s = new Set(this._t()); c.forEach((x) => s.delete(x)); this._n.className = [...s].join(" "); }
    toggle(c, f) { const s = new Set(this._t()); const on = f !== undefined ? Boolean(f) : !s.has(c); if (on) s.add(c); else s.delete(c); this._n.className = [...s].join(" "); return on; }
    contains(c) { return this._t().includes(c); }
  }
  class N {
    constructor(tag) {
      this.tagName = String(tag || "").toUpperCase();
      this.children = [];
      this.attrs = {};
      this.dataset = {};
      this.listeners = new Map();
      this._text = "";
      this.className = "";
      this.id = "";
      this.href = "";
      this.type = "";
      this.tabIndex = 0;
      this.classList = new CL(this);
    }
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join("") : this._text; }
    set textContent(v) { this.children = []; this._text = v == null ? "" : String(v); }
    appendChild(c) {
      if (c && c.tagName === "#FRAGMENT") {
        for (const ch of c.children) this.appendChild(ch);
        return c;
      }
      this.children.push(c);
      return c;
    }
    append(...xs) { xs.forEach((x) => this.appendChild(typeof x === "string" ? { textContent: x, children: [] } : x)); }
    replaceChildren(...xs) { this.children = []; this._text = ""; this.append(...xs); }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === "class") this.className = String(v); if (k === "id") this.id = String(v); }
    getAttribute(k) {
      if (k === "class") return this.className;
      if (k === "id") return this.id;
      if (Object.prototype.hasOwnProperty.call(this.attrs, k)) return this.attrs[k];
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        if (Object.prototype.hasOwnProperty.call(this.dataset, camel)) return String(this.dataset[camel]);
      }
      return null;
    }
    addEventListener(ev, cb) { if (!this.listeners.has(ev)) this.listeners.set(ev, []); this.listeners.get(ev).push(cb); }
    click() { for (const cb of this.listeners.get("click") || []) cb({ preventDefault() {}, stopPropagation() {} }); }
    scrollIntoView() {}
    focus() {}
    _match(sel) {
      if (sel.startsWith("#")) return this.id === sel.slice(1);
      if (sel.startsWith(".")) return this.classList.contains(sel.slice(1));
      const m = sel.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
      if (m) {
        const [, k, v] = m;
        const val = k.startsWith("data-")
          ? this.dataset[k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())] ?? this.attrs[k]
          : this.attrs[k];
        return v === undefined ? val !== undefined : String(val) === v;
      }
      return this.tagName === sel.toUpperCase();
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => { for (const c of n.children || []) { if (c instanceof N) { if (c._match(sel)) out.push(c); walk(c); } } };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }
  const body = new N("body");
  globalThis.document = {
    body,
    createElement: (t) => new N(t),
    createElementNS: (_ns, t) => new N(t),
    createTextNode: (t) => ({ textContent: String(t ?? ""), children: [] }),
    createDocumentFragment: () => new N("#FRAGMENT"),
    getElementById: (id) => body.querySelector(`#${id}`),
  };
  globalThis.window = { location: { hash: "#issuer/iren", href: "https://example.test/#issuer/iren" }, matchMedia: () => ({ matches: false }) };
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  try { return fn({ body }); } finally { globalThis.document = prevDoc; globalThis.window = prevWin; globalThis.localStorage = prevLs; }
}

function loadAllData() {
  const j = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", f), "utf8"));
  const dockets = j("dockets.json").dockets || [];
  return {
    schema: j("schema.json"),
    dockets,
    docketsById: new Map(dockets.map((d) => [d.id, d])),
    events: (j("events.json").events || []).filter((e) => e.reviewStatus !== "rejected"),
    deadlines: (j("deadlines.json").deadlines || []).filter((d) => d.reviewStatus !== "rejected"),
    matrix: j("matrix.json"),
    creditDeals: j("credit_deals.json"),
    bdcPrivateCredit: j("bdc_private_credit.json"),
    insurerScheduleD: j("insurer_schedule_d.json"),
    dcLoansComps: j("dc_loans_comps.json"),
    stressRadar: j("stress_radar.json"),
    research: j("research.json"),
    briefs: j("briefs.json"),
    entityRelationships: LIVE_SNAP,
  };
}

const ALL_LOADED = {
  booted: true, dockets: true, events: true, deadlines: true, matrix: true, stressRadar: true,
  bdcPrivateCredit: true, creditDeals: true, insurerScheduleD: true, dcLoansComps: true,
  entityRelationships: true, research: true, briefs: true,
};

test("IREN HW3 (DOM): A11–A14 rendered opening screen, both leg deep-links, parent support & exhibit discrepancy, reader test, dataset failures, and incompatible-selection recovery", () => {
  const data = loadAllData();

  // 1. Opening screen (#issuer/iren): heading, Sep 30 reconciliation, Oct 1 events, bespoke SVG, multi-issuer selector
  withDom(({ body }) => {
    const view = renderIssuerDossierView("iren", data, { loaded: ALL_LOADED });
    body.appendChild(view);
    const txt = view.textContent;
    assert.ok(txt.includes("IREN | Hardware 3 GPU financing"), "Must render exact IREN Hardware 3 heading");
    assert.ok(txt.includes("$1.98bn") && txt.includes("$3.645bn") && txt.includes("$1.05bn"), "Orientation must derive Sep 30 figures");
    assert.ok(view.querySelector("#iren-reconciliation-card"), "Sep 30 reconciliation table must lead on opening screen");
    assert.ok(view.querySelector("#iren-october1-events-card"), "Oct 1 subsequent events must render separately");
    assert.ok(view.querySelector("#iren-october1-events-card").textContent.includes("$525M Tranche 2 USPP Escrow Release"));
    assert.ok(view.querySelector("#iren-october1-events-card").textContent.includes("$388M New DDTL Facility Borrowing"));
    assert.ok(view.querySelector(".issuer-structure-svg"), "Bespoke IREN Hardware 3 SVG must render");
    assert.ok(view.querySelector('[data-issuer-group="coreweave"]'), "Multi-issuer switcher must link CoreWeave");
    assert.ok(view.querySelector('[data-issuer-group="iren"]'), "Multi-issuer switcher must link IREN");

    // Parent Support tab: exhibit discrepancy, 5 support cards, High-Value Reader Hypothetical Walk-Through
    view.querySelector('[data-tab-id="support"]').click();
    assert.ok(view.querySelector("#iren-exhibit-discrepancy-notice"), "Exhibit 10.38 vs 10.54 discrepancy notice must render");
    assert.ok(view.querySelector("#iren-exhibit-discrepancy-notice").textContent.includes("a1038irenlimitedparentguar.htm"));
    assert.ok(view.querySelector("#iren-exhibit-discrepancy-notice").textContent.includes("a1054irenlimitedparentguar.htm"));
    assert.ok(view.querySelector("#iren-reader-hypothetical-card").textContent.includes("Insufficient evidence"));
    assert.ok(view.querySelector('[data-support-card-id="asr-iren-hw3-parent-remkt-debt"]'));
    assert.ok(view.querySelector('[data-support-card-id="asr-iren-hw3-parent-remkt-refund"]'));
    assert.ok(view.querySelector('[data-support-card-id="asr-iren-hw3-parent-msa-perf"]'));

    // Context tab: S1-S8 register & bounded scope, NO empty CoreWeave-only BDC/Insurer sections
    view.querySelector('[data-tab-id="context"]').click();
    assert.ok(view.querySelector("#iren-s1-s8-register"), "S1-S8 evidence register must render");
    assert.equal(view.querySelector('[data-tab-id="bdc"]'), null, "IREN must not fabricate an empty BDC tab for symmetry");
    assert.equal(view.textContent.includes("Life-Insurer NAIC Schedule D"), false, "IREN must not fabricate empty Insurer Schedule D section");
  });

  // 2. A12: Deep-links for BOTH legs (#issuer/iren?tab=credit&instrument=ins-iren-hw3-ddtl and ins-iren-hw3-uspp)
  for (const [legId, expectedPhrase] of [
    ["ins-iren-hw3-ddtl", "1M Term SOFR + 225 bps"],
    ["ins-iren-hw3-uspp", "5.96% Fixed"],
  ]) {
    withDom(({ body }) => {
      const view = renderIssuerDossierView("iren", data, {
        loaded: ALL_LOADED,
        params: { tab: "credit", instrument: legId },
      });
      body.appendChild(view);
      const legPanel = view.querySelector(`[data-active-leg-instrument="${legId}"]`);
      assert.ok(legPanel, `Deep link must select ${legId}`);
      assert.ok(legPanel.textContent.includes(expectedPhrase));
      const modelCallout = view.querySelector("#iren-model-vintage-callout");
      assert.ok(modelCallout && modelCallout.textContent.includes("iren_hw3"));
      const covTable = view.querySelector("#iren-covenant-table-card");
      assert.ok(covTable && covTable.textContent.includes("1.05:1.00") && covTable.textContent.includes("1.10:1.00") && covTable.textContent.includes("1.20:1.00") && covTable.textContent.includes("65%"));
      // Both legs render on the shared multi-leg Financing Tape card
      assert.ok(view.querySelector('[data-instrument-id="ins-iren-hw3-ddtl"]'));
      assert.ok(view.querySelector('[data-instrument-id="ins-iren-hw3-uspp"]'));
    });
  }

  // 3. A11: Rejected support assertion never leaks affirmatively in SVG or Parent Support tab
  const snapRej = JSON.parse(JSON.stringify(LIVE_SNAP));
  for (const a of snapRej.assertions) {
    if (a.assertionId === "asr-iren-hw3-parent-remkt-debt" || a.assertionId === "asr-iren-hw3-parent-remkt-refund") {
      a.reviewStatus = "rejected";
    }
  }
  withDom(({ body }) => {
    const view = renderIssuerDossierView("iren", { ...data, entityRelationships: snapRej }, { loaded: ALL_LOADED });
    body.appendChild(view);
    const remktEdge = view.querySelector('[data-edge-id="iren-edge-remkt"]');
    assert.equal(remktEdge.getAttribute("data-edge-status"), "rejected");
    assert.ok(remktEdge.textContent.includes("rejected"));
    view.querySelector('[data-tab-id="support"]').click();
    const debtCard = view.querySelector('[data-support-card-id="asr-iren-hw3-parent-remkt-debt"]');
    assert.equal(debtCard.getAttribute("data-review-state"), "rejected");
    assert.ok(debtCard.textContent.includes("withheld"));
  });

  // 4. A12: Incompatible cross-issuer instrument param shows explicit recovery warning (never silent CoreWeave fallback)
  withDom(({ body }) => {
    const view = renderIssuerDossierView("iren", data, {
      loaded: ALL_LOADED,
      params: { instrument: "ins-crwv-ddtl-55" },
    });
    body.appendChild(view);
    const warn = view.querySelector("#issuer-selection-warning");
    assert.ok(warn && warn.textContent.includes("ins-crwv-ddtl-55"));
  });

  // 5. A13: Independent supporting dataset failure keeps reconciliation & legal structure intact while flagging unavailable feed
  withDom(({ body }) => {
    const view = renderIssuerDossierView(
      "iren",
      { ...data, creditDeals: null, stressRadar: null },
      { loaded: { ...ALL_LOADED, creditDeals: false, stressRadar: false }, errors: { creditDeals: "HTTP 503", stressRadar: "HTTP 503" } }
    );
    body.appendChild(view);
    assert.ok(view.querySelector("#iren-reconciliation-card").textContent.includes("3,645"), "Reconciliation must survive Credit Tape / Stress Radar outage");
    assert.ok(view.textContent.includes("Partial Data Notice"));
    view.querySelector('[data-tab-id="credit"]').click();
    assert.ok(view.textContent.includes("Financing Tape (SEC Credit Deals) unavailable"));
  });
});

test("IREN HW3 QA Remediation (DOM): QA #1 Jun 1 cutoff purity, QA #2 mixed-period guard, QA #5 single-source coupon/role mutations, QA #7 20-vs-10 breakdown", () => {
  const data = loadAllData();

  // QA #1: Render full 4-tab IREN dossier from a real 2026-06-01 snapshot -> ZERO future leakage in rendered DOM!
  const snapJun1 = JSON.parse(
    execFileSync(
      "python",
      [
        "-c",
        `
import json
from pathlib import Path
from scripts.entity_relationships import build_entity_relationships_snapshot
r = Path(".")
j = lambda p: json.loads((r / p).read_text(encoding="utf-8"))
s = build_entity_relationships_snapshot(
    registry_doc=j("research/entity_registry.json"),
    evidence_doc=j("research/relationship_evidence.json"),
    deals_doc=j("data/credit_deals.json"),
    bdc_doc=j("data/bdc_private_credit.json"),
    comps_doc=j("data/dc_loans_comps.json"),
    as_of="2026-06-01",
    known_by="2026-06-01",
)
print(json.dumps(s))
`,
      ],
      { cwd: ROOT, encoding: "utf8" }
    )
  );
  withDom(({ body }) => {
    const view = renderIssuerDossierView("iren", { ...data, entityRelationships: snapJun1 }, { loaded: ALL_LOADED, asOf: "2026-06-01", knownBy: "2026-06-01" });
    body.appendChild(view);
    let allTabText = view.textContent;
    for (const tabId of ["credit", "support", "context"]) {
      view.querySelector(`[data-tab-id="${tabId}"]`).click();
      allTabText += "\n" + view.textContent;
    }
    for (const bad of ["7.22%", "7.09%", "7.12%", "7.05%", "$1,545M", "$3,645M", "$1,478M", "Exhibit 10.38", "Exhibit 10.54", "September 30, 2026", "October 1", "Tranche 1 transferred"]) {
      assert.equal(allTabText.includes(bad), false, `Jun 1 rendered IREN DOM must NOT leak future token: ${bad}`);
    }
    assert.ok(allTabText.includes("rounded Form 8-K") || allTabText.includes("$3.6bn"), "Jun 1 DOM must show initial Form 8-K rounded terms");
  });

  // QA #2: Mixed-period rendering (remove Sep 30 USPP principal while keeping Jun 30 $525M)
  const snapMixed = JSON.parse(JSON.stringify(LIVE_SNAP));
  snapMixed.observations = snapMixed.observations.filter(
    (o) => !(o.observationId === "obs-iren-hw3-uspp-prin" && o.observedOn === "2026-09-30")
  );
  withDom(({ body }) => {
    const view = renderIssuerDossierView("iren", { ...data, entityRelationships: snapMixed }, { loaded: ALL_LOADED });
    body.appendChild(view);
    const txt = view.textContent;
    assert.equal(txt.includes("934"), false, "Rendered DOM must NEVER display mixed-period $934M principal");
    assert.ok(txt.includes("Incomplete reconciliation"), "Must render incomplete reconciliation alert");
    assert.ok(txt.includes("Prior only: $525M on 2026-06-30 (not mixed)"), "Must transparently preserve prior observation without mixing");
    const svg = view.querySelector(".issuer-structure-svg");
    assert.ok(svg.textContent.includes("Prin. unavailable"), "SVG must reflect unavailable Sep 30 USPP principal");
  });

  // QA #5a: Mutating USPP contractual_coupon observation to 6.25% propagates to ALL analytical surfaces (zero stale 5.96%!)
  const snap625 = JSON.parse(JSON.stringify(LIVE_SNAP));
  for (const o of snap625.observations) {
    if (o.observationId === "obs-iren-hw3-uspp-coupon") {
      o.value = 6.25;
    }
  }
  withDom(({ body }) => {
    const view = renderIssuerDossierView("iren", { ...data, entityRelationships: snap625 }, { loaded: ALL_LOADED });
    body.appendChild(view);
    // Structure tab: orientation, reconciliation table, SVG
    const structText =
      view.querySelector("#iren-orientation-card").textContent +
      view.querySelector("#iren-reconciliation-card").textContent +
      view.querySelector(".issuer-structure-svg").textContent;
    assert.ok(structText.includes("6.25%"), "Mutated 6.25% coupon must render on Structure tab & SVG");
    assert.equal(structText.includes("5.96%"), false, "Stale 5.96% must NOT remain on Structure tab or SVG");

    // Credit tab: debt-leg switcher, debt-leg card, multi-leg Financing Tape card
    view.querySelector('[data-tab-id="credit"]').click();
    view.querySelector('[data-leg-select="ins-iren-hw3-uspp"]').click();
    const creditText = view.querySelector("#issuer-panel-credit").textContent;
    assert.ok(creditText.includes("6.25%"), "Mutated 6.25% coupon must render in Debt-Leg card & Financing Tape");
    assert.equal(creditText.includes("5.96%"), false, "Stale 5.96% must NOT remain in Instruments & Covenants tab");

    // Support tab: hypothetical walkthrough
    view.querySelector('[data-tab-id="support"]').click();
    const hypText = view.querySelector("#iren-reader-hypothetical-card").textContent;
    assert.ok(hypText.includes("6.25%"), "Mutated 6.25% coupon must render in Hypothetical Walk-Through");
    assert.equal(hypText.includes("5.96%"), false, "Stale 5.96% must NOT remain in Hypothetical Walk-Through");

    // Context tab: coverage boundary card
    view.querySelector('[data-tab-id="context"]').click();
    const covText = view.querySelector("#iren-coverage-boundary-card").textContent;
    assert.ok(covText.includes("6.25%"), "Mutated 6.25% coupon must render in Coverage Boundary card");
    assert.equal(covText.includes("5.96%"), false, "Stale 5.96% must NOT remain in Coverage Boundary card");
  });

  // QA #5b: Rejecting pledgor & USPP issuer assertions removes affirmative roles from SVG AND Debt-Leg card
  const snapRejRoles = JSON.parse(JSON.stringify(LIVE_SNAP));
  for (const a of snapRejRoles.assertions) {
    if (a.assertionId === "asr-iren-hw3-holdings-pledgor" || a.assertionId === "asr-iren-hw3-uspp-issuer") {
      a.reviewStatus = "rejected";
    }
  }
  withDom(({ body }) => {
    const view = renderIssuerDossierView("iren", { ...data, entityRelationships: snapRejRoles }, { loaded: ALL_LOADED });
    body.appendChild(view);
    const svgText = view.querySelector(".issuer-structure-svg").textContent;
    assert.equal(svgText.includes("100% SPV Equity Pledgor"), false, "Rejected pledgor assertion must NOT remain affirmatively in SVG");
    assert.ok(svgText.includes("Equity pledge assertion rejected"), "SVG must state equity pledge assertion rejected");
    assert.equal(svgText.includes("Dual role: DDTL Borrower + USPP Issuer"), false, "Rejected USPP issuer must NOT show dual role in SVG");
    assert.ok(svgText.includes("USPP issuer rejected"), "SVG must explicitly state USPP issuer rejected");

    view.querySelector('[data-tab-id="credit"]').click();
    view.querySelector('[data-leg-select="ins-iren-hw3-uspp"]').click();
    const usppLeg = view.querySelector('[data-active-leg-instrument="ins-iren-hw3-uspp"]');
    assert.ok(usppLeg.textContent.includes("Issuer assertion rejected (withheld)"), "USPP debt-leg card must withhold rejected issuer role");
  });

  // QA #7: Exact 3-way 20-vs-10 pending assertion reconciliation & historical rounded vs contractual precision
  withDom(({ body }) => {
    const view = renderIssuerDossierView("iren", data, { loaded: ALL_LOADED });
    body.appendChild(view);
    const headerText = view.querySelector(".issuer-header-card").textContent;
    assert.ok(headerText.includes("10 group-entity"), "Header must break out 10 group-entity assertions");
    assert.ok(headerText.includes("2 instrument"), "Header must break out 2 instrument-to-instrument assertions");
    assert.ok(headerText.includes("8 "), "Header must break out 8 third-party/agent assertions");
    assert.ok(headerText.includes("20"), "Header must show exact 20 total pending assertions");
    assert.ok(view.querySelector("#iren-historical-precision-strip").textContent.includes("Historical Rounded vs. Executed Precision"));
  });
});

test("IREN HW3 Second QA Remediation (DOM): QA2 #1 4-cutoff point-in-time enforcement, QA2 #3 obligation-specific diagram edges, QA2 #4 financing card harmonization & exact precision", () => {
  const data = loadAllData();

  const buildSnapshotFor = (asOf, knownBy) =>
    JSON.parse(
      execFileSync(
        "python",
        [
          "-c",
          `
import json, sys
from pathlib import Path
from scripts.entity_relationships import build_entity_relationships_snapshot
r = Path(".")
j = lambda p: json.loads((r / p).read_text(encoding="utf-8"))
s = build_entity_relationships_snapshot(
    registry_doc=j("research/entity_registry.json"),
    evidence_doc=j("research/relationship_evidence.json"),
    deals_doc=j("data/credit_deals.json"),
    bdc_doc=j("data/bdc_private_credit.json"),
    comps_doc=j("data/dc_loans_comps.json"),
    as_of=sys.argv[1],
    known_by=sys.argv[2],
)
print(json.dumps(s))
`,
          asOf,
          knownBy,
        ],
        { cwd: ROOT, encoding: "utf8" }
      )
    );

  // QA2 #1: Point-in-time enforcement across ALL 4 cutoffs (Jun 1, Aug 27, Nov 5, Dec 30) and ALL 4 rendered tabs
  const cutoffs = [
    {
      date: "2026-06-01",
      expectS6Walkthrough: false,
      expectSpreadSignal: false,
      expectSourceCount: 1,
      forbiddenPatterns: [/Ex\.?\s*10\.38/i, /Ex\.?\s*10\.54/i, /§1\.2/, /§2\.1/, /§2\.2/, /RVG Trigger/i, /Partner SOW/i, /2026-12-14/, /sig-contract-tail-spread-recourse/, /span 325 bps/i, /7\.22%/, /7\.09%/],
    },
    {
      date: "2026-08-27",
      expectS6Walkthrough: true,
      expectSpreadSignal: false, // Dec 14 constituent still unavailable!
      expectSourceCount: 7,
      forbiddenPatterns: [/2026-12-14/, /span 325 bps/i, /7\.22%/, /7\.09%/, /October 1/i, /\$1,478M/],
    },
    {
      date: "2026-11-05",
      expectS6Walkthrough: true,
      expectSpreadSignal: false, // Dec 14 constituent still unavailable!
      expectSourceCount: 8,
      forbiddenPatterns: [/2026-12-14/, /span 325 bps/i],
    },
    {
      date: "2026-12-30",
      expectS6Walkthrough: true,
      expectSpreadSignal: true, // All 3 constituents (Jun 1, Aug 10, Dec 14) <= Dec 30!
      expectSourceCount: 8,
      forbiddenPatterns: [],
    },
  ];

  for (const cfg of cutoffs) {
    const snap = cfg.date === "2026-12-30" ? LIVE_SNAP : buildSnapshotFor(cfg.date, cfg.date);
    withDom(({ body }) => {
      const view = renderIssuerDossierView("iren", { ...data, entityRelationships: snap }, { loaded: ALL_LOADED, asOf: cfg.date, knownBy: cfg.date });
      body.appendChild(view);
      let combinedText = view.textContent;

      view.querySelector('[data-tab-id="credit"]').click();
      combinedText += "\n" + view.textContent;

      view.querySelector('[data-tab-id="support"]').click();
      const hyp = view.querySelector("#iren-reader-hypothetical-card");
      assert.ok(hyp, `Hypothetical card container must exist at ${cfg.date}`);
      assert.equal(hyp.getAttribute("data-cutoff-withheld"), cfg.expectS6Walkthrough ? "false" : "true", `S6 walkthrough gating at ${cfg.date}`);
      combinedText += "\n" + view.textContent;

      view.querySelector('[data-tab-id="context"]').click();
      const srcRows = view.querySelectorAll("[data-source-id]");
      assert.equal(srcRows.length, cfg.expectSourceCount, `Visible S1-S8 sources at ${cfg.date}`);
      const ctxText = view.textContent;
      assert.equal(ctxText.includes("span 325 bps"), cfg.expectSpreadSignal, `3-facility spread comparison visibility at ${cfg.date}`);
      combinedText += "\n" + ctxText;

      for (const re of cfg.forbiddenPatterns) {
        assert.equal(re.test(combinedText), false, `Cutoff ${cfg.date} rendered 4-tab DOM must NOT match ${re}`);
      }
    });
  }

  // QA2 #3: Obligation-specific diagram support edges across rejected, accepted, proposed, superseded, absent combinations
  const cloneLive = () => JSON.parse(JSON.stringify(LIVE_SNAP));
  const setStatus = (snap, aid, status) => {
    for (const a of snap.assertions) {
      if (a.assertionId === aid) a.reviewStatus = status;
    }
  };
  const removeAsr = (snap, aid) => {
    snap.assertions = snap.assertions.filter((a) => a.assertionId !== aid);
  };

  // 3a. Reject ONLY asr-iren-hw3-parent-remkt-refund -> diagram MUST NOT affirmatively claim MSFT Refund!
  {
    const s = cloneLive();
    setStatus(s, "asr-iren-hw3-parent-remkt-refund", "rejected");
    withDom(({ body }) => {
      const view = renderIssuerDossierView("iren", { ...data, entityRelationships: s }, { loaded: ALL_LOADED });
      body.appendChild(view);
      const pill = view.querySelector('[data-edge-id="iren-edge-remkt"]');
      assert.equal(pill.getAttribute("data-eligible-obligations"), "asr-iren-hw3-parent-remkt-debt");
      assert.equal(pill.getAttribute("data-withheld-obligations"), "asr-iren-hw3-parent-remkt-refund:rejected");
      assert.ok(pill.textContent.includes("SPV Debt Shortfall only"), "Pill must narrow to Debt Shortfall only");
      assert.equal(pill.textContent.includes("SPV Debt Shortfall & MSFT Refund"), false, "Pill must NOT claim both obligations");
      assert.equal(view.querySelector(".issuer-tech-details").textContent.includes("SPV Debt Shortfall & MSFT Refund"), false, "Accessible text must agree with SVG pill");
      view.querySelector('[data-tab-id="support"]').click();
      assert.equal(view.querySelector('[data-support-card-id="asr-iren-hw3-parent-remkt-refund"]').getAttribute("data-review-state"), "rejected");
      assert.equal(view.querySelector('[data-support-card-id="asr-iren-hw3-parent-remkt-debt"]').getAttribute("data-review-state"), "proposed");
    });
  }

  // 3b. Reject ONLY asr-iren-hw3-parent-remkt-debt -> diagram MUST NOT affirmatively claim SPV Debt Shortfall!
  {
    const s = cloneLive();
    setStatus(s, "asr-iren-hw3-parent-remkt-debt", "rejected");
    withDom(({ body }) => {
      const view = renderIssuerDossierView("iren", { ...data, entityRelationships: s }, { loaded: ALL_LOADED });
      body.appendChild(view);
      const pill = view.querySelector('[data-edge-id="iren-edge-remkt"]');
      assert.equal(pill.getAttribute("data-eligible-obligations"), "asr-iren-hw3-parent-remkt-refund");
      assert.ok(pill.textContent.includes("MSFT Refund only"), "Pill must narrow to MSFT Refund only");
      assert.equal(pill.textContent.includes("SPV Debt Shortfall & MSFT Refund"), false);
    });
  }

  // 3c. Mixed accepted + proposed, superseded, and absent states on Remarketing & Hedge obligations
  {
    const s = cloneLive();
    setStatus(s, "asr-iren-hw3-parent-remkt-debt", "accepted");
    setStatus(s, "asr-iren-hw3-parent-hedge-power", "rejected");
    withDom(({ body }) => {
      const view = renderIssuerDossierView("iren", { ...data, entityRelationships: s }, { loaded: ALL_LOADED });
      body.appendChild(view);
      const remktPill = view.querySelector('[data-edge-id="iren-edge-remkt"]');
      assert.equal(remktPill.getAttribute("data-edge-status"), "mixed_accepted_proposed");
      assert.ok(remktPill.textContent.includes("SPV Debt Shortfall (Confirmed) & MSFT Refund (Pending)"));
      const hedgePill = view.querySelector('[data-edge-id="iren-edge-hedges"]');
      assert.equal(hedgePill.getAttribute("data-eligible-obligations"), "asr-iren-hw3-parent-hedge-ir");
      assert.ok(hedgePill.textContent.includes("SPV IR Swaps only"));
      assert.equal(hedgePill.textContent.includes("IR & Power"), false);
    });
  }
  {
    const s = cloneLive();
    setStatus(s, "asr-iren-hw3-parent-remkt-debt", "superseded");
    removeAsr(s, "asr-iren-hw3-parent-remkt-refund");
    setStatus(s, "asr-iren-hw3-parent-hedge-ir", "rejected");
    setStatus(s, "asr-iren-hw3-parent-hedge-power", "rejected");
    withDom(({ body }) => {
      const view = renderIssuerDossierView("iren", { ...data, entityRelationships: s }, { loaded: ALL_LOADED });
      body.appendChild(view);
      assert.equal(view.querySelector('[data-edge-id="iren-edge-remkt"]').getAttribute("data-edge-status"), "superseded");
      assert.equal(view.querySelector('[data-edge-id="iren-edge-hedges"]').getAttribute("data-edge-status"), "rejected");
    });
  }

  // QA2 #4: Shared Financing Card harmonizes reporting dates for BOTH legs & uses exact $3,645M ($3.645B) precision (never "$3.65B exact"!)
  for (const [removedObsId, affectedInsId, priorAmtStr, intactInsId, intactAmtStr] of [
    ["obs-iren-hw3-uspp-prin", "ins-iren-hw3-uspp", "$525M", "ins-iren-hw3-ddtl", "$409M (2026-09-30)"],
    ["obs-iren-hw3-ddtl-prin", "ins-iren-hw3-ddtl", "$413M", "ins-iren-hw3-uspp", "$1,571M ($1.571B) (2026-09-30)"],
  ]) {
    const s = cloneLive();
    s.observations = s.observations.filter((o) => !(o.observationId === removedObsId && o.observedOn === "2026-09-30"));
    withDom(({ body }) => {
      const view = renderIssuerDossierView("iren", { ...data, entityRelationships: s }, { loaded: ALL_LOADED });
      body.appendChild(view);
      view.querySelector('[data-tab-id="credit"]').click();
      const dealCard = view.querySelector('[data-deal-id="deal-2026-06-01-iren-hardware3-3600m"]');
      assert.ok(dealCard);
      // Exact contractual capacity prose and leg cards must show $3,645M ($3.645B) = $1,545M ($1.545B) + $2,100M ($2.1B)
      assert.ok(dealCard.textContent.includes("$3,645M ($3.645B)"), "Financing card must show exact $3,645M ($3.645B)");
      assert.ok(dealCard.textContent.includes("$1,545M ($1.545B)"), "DDTL sub-card must show exact $1,545M ($1.545B) contractual capacity");
      assert.ok(dealCard.textContent.includes("$2,100M ($2.1B)"), "USPP sub-card must show exact $2,100M ($2.1B) contractual capacity");
      assert.equal(dealCard.textContent.includes("$3.65B exact"), false, "Financing card must NEVER label rounded $3.65B as exact");
      const affectedLeg = dealCard.querySelector(`[data-instrument-id="${affectedInsId}"]`);
      const intactLeg = dealCard.querySelector(`[data-instrument-id="${intactInsId}"]`);
      assert.ok(affectedLeg.textContent.includes(`Unavailable for 2026-09-30 (prior only: ${priorAmtStr} on 2026-06-30 — not mixed)`), `Affected leg ${affectedInsId} must separate prior balance`);
      assert.ok(intactLeg.textContent.includes(intactAmtStr), `Intact leg ${intactInsId} must preserve Sep 30 balance`);
    });
  }

  // QA3 #1: Rendered Parent Support B1 card & walkthrough separate substantive liability from procedural enforcement
  withDom(({ body }) => {
    const view = renderIssuerDossierView("iren", { ...data, entityRelationships: cloneLive() }, { loaded: ALL_LOADED });
    body.appendChild(view);
    view.querySelector('[data-tab-id="support"]').click();
    const b1Card = view.querySelector('[data-support-card-id="asr-iren-hw3-parent-remkt-debt"]');
    assert.ok(b1Card, "Obligation B1 support card must render");
    assert.equal(b1Card.textContent.includes("Requires ALL FOUR"), false, "Support card must NOT say 'Requires ALL FOUR'");
    assert.ok(b1Card.textContent.includes("Written demand governs enforcement"), "Support card must separate written demand enforcement");
    assert.ok(b1Card.textContent.includes("liability exists or has matured"), "Support card must preserve §2.1(d) liability/maturity rule");
    assert.ok(b1Card.textContent.includes("§2.1(c)"), "Support card must preserve §2.1(c)/§2.1(d) internal cross-reference discrepancy");
    const hyp = view.querySelector("#iren-reader-hypothetical-card");
    assert.ok(hyp && hyp.textContent.includes("liability exists or has matured"), "Hypothetical walkthrough must separate liability from demand");
  });

  // QA3 #3: Rendered DOM propagates dimension mismatch (EUR / thousand), capacity discrepancy ($1,131M), and unknown Oct 1 release
  for (const mode of ["currency", "unit", "capacity", "unknown_release"]) {
    const s = cloneLive();
    if (mode === "currency") {
      const obs = s.observations.find((o) => o.observationId === "obs-iren-hw3-ddtl-prin" && o.observedOn === "2026-09-30");
      obs.currency = "EUR";
      obs.balanceKey = obs.balanceKey.replace("USD", "EUR");
    } else if (mode === "unit") {
      const obs = s.observations.find((o) => o.observationId === "obs-iren-hw3-ddtl-prin" && o.observedOn === "2026-09-30");
      obs.unit = "thousand";
    } else if (mode === "capacity") {
      const obs = s.observations.find((o) => o.observationId === "obs-iren-hw3-ddtl-rem" && o.observedOn === "2026-09-30");
      obs.value = 1131;
    } else if (mode === "unknown_release") {
      const obs = s.observations.find((o) => o.observationId === "obs-iren-hw3-oct1-escrow-release");
      obs.value = null;
      obs.amountStatus = "unknown";
      obs.amountReason = "Amount unavailable in synthetic test";
    }

    withDom(({ body }) => {
      const view = renderIssuerDossierView("iren", { ...data, entityRelationships: s }, { loaded: ALL_LOADED });
      body.appendChild(view);
      const orient = view.querySelector("#iren-orientation-card");
      const recon = view.querySelector("#iren-reconciliation-card");
      const prinRow = recon.querySelector('[data-measure-key="outstanding_principal"]');
      const octCard = view.querySelector("#iren-october1-events-card");

      if (mode === "currency" || mode === "unit") {
        assert.ok(orient.querySelector("#iren-headline-reconciliation-alert"), `Headline must flag ${mode} mismatch`);
        assert.ok(recon.querySelector("#iren-reconciliation-dimension-alert"), `Table must flag ${mode} mismatch`);
        assert.equal(orient.textContent.includes("$1,980M"), false, `Headline must withhold $1,980M on ${mode} mismatch`);
        assert.ok(prinRow.textContent.includes("Withheld (dimension mismatch)"), `Package cell must withhold on ${mode} mismatch`);
        // Also verify Financing Tape card withholds incompatible dimension
        view.querySelector('[data-tab-id="credit"]').click();
        const ddtlLeg = view.querySelector('[data-instrument-id="ins-iren-hw3-ddtl"]');
        assert.ok(ddtlLeg.textContent.includes("Withheld for 2026-09-30"), `Financing card must withhold ${mode} mismatch`);
      } else if (mode === "capacity") {
        assert.ok(orient.querySelector("#iren-headline-reconciliation-alert"), "Headline must flag capacity discrepancy");
        const discAlert = recon.querySelector("#iren-reconciliation-discrepancy-alert");
        assert.ok(discAlert && discAlert.textContent.includes("$1M"), "Table alert must flag the $1M capacity discrepancy");
        // Reported figures remain visible separately from failed check
        assert.ok(prinRow.textContent.includes("1,980"), "Reported principal remains visible separately from failed capacity check");
      } else if (mode === "unknown_release") {
        const relBox = octCard.querySelector('[data-event-key="evt-iren-hw3-2026-10-01-tranche2-escrow-release"]');
        const drawBox = octCard.querySelector('[data-event-key="evt-iren-hw3-2026-10-01-ddtl-borrowing"]');
        assert.ok(relBox.textContent.includes("Amount Unavailable (Withheld)"), "Unknown release must withhold release amount");
        assert.equal(relBox.textContent.includes("$0M Tranche 2"), false, "Unknown release must NEVER render $0M released");
        assert.ok(relBox.textContent.includes("Creates $0 of new issued principal"), "Zero new note issuance preserved separately");
        assert.ok(drawBox.textContent.includes("$388M New DDTL Facility Borrowing"), "Distinct $388M borrowing must remain intact");
      }
    });
  }
});

// Consumer tests for the same USD rules as the IREN reconciliation.
// Run on a cloned snapshot so each mutation affects just one input.
function renderIrenAmountCase(edit, inspect) {
  const data = loadAllData();
  const snap = data.entityRelationships = structuredClone(LIVE_SNAP);
  const get = (suffix) => {
    const item = snap.observations.find(o => o.revisionId === "obs-iren-hw3-" + suffix);
    assert.ok(item, "Missing pinned observation " + suffix);
    return item;
  };
  edit(get);
  withDom(({ body }) => {
    const view = renderIssuerDossierView("iren", data, {
      loaded: ALL_LOADED,
      params: { tab: "structure", instrument: "ins-iren-hw3-ddtl" },
    });
    body.appendChild(view);
    const inspector = view.querySelector("#issuer-scope-inspector");
    const history = view.querySelector("#iren-historical-precision-strip");
    const amounts = inspector.querySelectorAll(".issuer-amount-box");
    const principal = amounts.find(box =>
      box.querySelector(".issuer-amount-label")?.textContent === "Outstanding Principal" &&
      box.querySelector(".issuer-amount-meta")?.textContent.includes("2026-09-30"));
    const inspectValue = principal?.querySelector(".issuer-amount-val")?.textContent ?? "";
    const historyText = history?.textContent ?? "";
    view.querySelector('[data-tab-id="credit"]').click();
    const leg = view.querySelector('[data-instrument-id="ins-iren-hw3-ddtl"]');
    assert.ok(leg);
    inspect({ inspectValue, historyText, legText: leg.textContent, rec: reconcileHw3Funding(snap) });
  });
}

test("IREN control | current principal and prior comparison remain visible in USD millions", () => {
  renderIrenAmountCase(() => {}, ({ inspectValue, historyText, legText, rec }) => {
    assert.equal(rec.rows.outstanding_principal.package, 1980);
    assert.match(inspectValue, /\$409M/);
    assert.match(historyText, /\$938M/);
    assert.match(legText, /\$409M/);
  });
});

test("IREN | the inspector cannot label EUR principal as dollars", () => {
  renderIrenAmountCase(get => {
    const leg = get("ddtl-prin-r2");
    leg.currency = "EUR";
    leg.balanceKey = leg.balanceKey.replace("USD", "EUR");
    leg.notes = "Synthetic EUR amount.";
  }, ({ inspectValue, rec }) => {
    assert.equal(rec.rows.outstanding_principal.package, null);
    assert.doesNotMatch(inspectValue, /\$409M|USD\s*409/i);
    assert.match(inspectValue, /EUR|withheld|unavailable|incompatible/i);
  });
});

test("IREN | the prior comparison cannot sum thousands as millions", () => {
  renderIrenAmountCase(get => {
    const leg = get("ddtl-prin-r1");
    leg.unit = "thousand";
    leg.notes = "Synthetic amount in USD thousands.";
  }, ({ historyText, rec }) => {
    assert.equal(rec.rows.outstanding_principal.package, 1980);
    assert.doesNotMatch(historyText, /\$413M|\$938M/);
  });
});

test("IREN | the financing card cannot assume a missing principal unit is millions", () => {
  renderIrenAmountCase(get => {
    const leg = get("ddtl-prin-r2");
    delete leg.unit;
    leg.notes = "Synthetic amount without a unit.";
  }, ({ legText, rec }) => {
    assert.equal(rec.rows.outstanding_principal.package, null);
    assert.doesNotMatch(legText, /\$409M/);
    assert.match(legText, /withheld|unavailable|incompatible/i);
  });
});

test("IREN | an absent October release cannot establish a zero release or an unchanged balance", () => {
  const rec = reconcileHw3Funding(LIVE_SNAP);
  const partial = rec.subsequentEvents.filter(o => o.measure !== "escrow_release");
  const replay = applyHw3October1Events({ ...rec, subsequentEvents: partial }, partial);
  assert.equal(replay.newDdtlBorrowingUsdM, 388);
  assert.equal(replay.newDdtlBorrowingStatus, "known");
  assert.equal(replay.escrowReleasedUsdM, null);
  assert.equal(replay.escrowReleaseStatus, "absent");
  assert.equal(replay.postEventRestrictedEscrowUsdM, null);
  assert.equal(replay.newUsppIssuedPrincipalUsdM, 0);
});

test("IREN | an absent October borrowing draw preserves the release and Python↔JS parity holds for absent/zero events", () => {
  const rec = reconcileHw3Funding(LIVE_SNAP);
  const noDraw = rec.subsequentEvents.filter(o => o.measure !== "borrowing_draw");
  const replayNoDraw = applyHw3October1Events({ ...rec, subsequentEvents: noDraw }, noDraw);
  assert.equal(replayNoDraw.newDdtlBorrowingUsdM, null);
  assert.equal(replayNoDraw.newDdtlBorrowingStatus, "absent");
  assert.equal(replayNoDraw.escrowReleasedUsdM, 525);
  assert.equal(replayNoDraw.escrowReleaseStatus, "known");
  assert.equal(replayNoDraw.postEventRestrictedEscrowUsdM, 525);
  assert.equal(replayNoDraw.newUsppIssuedPrincipalUsdM, 0);

  // Empty event list (earlier cutoff) produces absent/null on both, never fabricated $0
  const replayEmpty = applyHw3October1Events(rec, []);
  assert.equal(replayEmpty.escrowReleasedUsdM, null);
  assert.equal(replayEmpty.escrowReleaseStatus, "absent");
  assert.equal(replayEmpty.postEventRestrictedEscrowUsdM, null);
  assert.equal(replayEmpty.newDdtlBorrowingUsdM, null);
  assert.equal(replayEmpty.newDdtlBorrowingStatus, "absent");

  // Explicit documented zero is preserved (with duplicate protection intact)
  const docZeroEvents = rec.subsequentEvents.map((e) =>
    e.measure === "escrow_release" ? { ...e, value: 0, amountStatus: "known" } : e
  );
  const replayZero = applyHw3October1Events(rec, [...docZeroEvents, ...docZeroEvents]);
  assert.equal(replayZero.escrowReleasedUsdM, 0);
  assert.equal(replayZero.escrowReleaseStatus, "known");
  assert.equal(replayZero.postEventRestrictedEscrowUsdM, 1050);
  assert.equal(replayZero.newDdtlBorrowingUsdM, 388);
  assert.equal(replayZero.skippedDuplicateEventKeys.length, 2);

  // Bit-for-bit Python <-> JS parity across absent release, absent draw, empty cutoff, and documented zero
  const pyOut = JSON.parse(
    execFileSync(
      "python",
      [
        "-c",
        `
import json
from pathlib import Path
from scripts.entity_relationships import reconcile_hw3_funding, apply_hw3_october1_events
snap = json.loads(Path("data/entity_relationships.json").read_text(encoding="utf-8"))
rec = reconcile_hw3_funding(snap)
evs = rec["subsequentEvents"]
no_rel = [e for e in evs if e["measure"] != "escrow_release"]
no_draw = [e for e in evs if e["measure"] != "borrowing_draw"]
zero_rel = [{**e, "value": 0, "amountStatus": "known"} if e["measure"] == "escrow_release" else e for e in evs]
print(json.dumps({
    "noRel": apply_hw3_october1_events(rec, no_rel),
    "noDraw": apply_hw3_october1_events(rec, no_draw),
    "empty": apply_hw3_october1_events(rec, []),
    "zeroRel": apply_hw3_october1_events(rec, zero_rel + zero_rel),
}, sort_keys=True))
`,
      ],
      { cwd: ROOT, encoding: "utf8" }
    )
  );
  const noRel = rec.subsequentEvents.filter(o => o.measure !== "escrow_release");
  assert.deepEqual(
    {
      noRel: applyHw3October1Events(rec, noRel),
      noDraw: replayNoDraw,
      empty: replayEmpty,
      zeroRel: replayZero,
    },
    pyOut,
    "Python and JS must match bit-for-bit across absent release, absent draw, empty events, and documented zero"
  );
});

test("IREN | prior-only principal label requires explicit USD millions when the current leg is missing", () => {
  for (const [currency, unit, expected] of [
    ["USD", "million", true], ["EUR", "million", false], ["USD", "thousand", false], ["USD", null, false],
  ]) {
    const snap = structuredClone(LIVE_SNAP);
    snap.observations = snap.observations.filter(o => o.revisionId !== "obs-iren-hw3-ddtl-prin-r2");
    const prior = snap.observations.find(o => o.revisionId === "obs-iren-hw3-ddtl-prin-r1");
    Object.assign(prior, { currency, unit, balanceKey: prior.balanceKey.replace("USD", currency) });
    const row = reconcileHw3Funding(snap).rows.outstanding_principal;
    assert.equal(row.package, null);
    assert.equal(row.uspp, 1571);
    withDom(({ body }) => {
      const view = renderIssuerDossierView("iren", { ...loadAllData(), entityRelationships: snap }, { loaded: ALL_LOADED });
      body.appendChild(view);
      const text = view.querySelector('[data-measure-key="outstanding_principal"]').textContent;
      assert.equal(text.includes("Prior only: $413M"), expected, currency + "/" + unit + " " + text);
    });
  }
});
