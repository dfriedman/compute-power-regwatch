import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildCatalystSnapshots } from "./catalyst_fixture.mjs";

import {
  ISSUER_TABS,
  buildFinancingCardMeta,
  buildIssuerDossierModel,
  classifyStressSignalTier,
  deriveStructureDiagramModel,
  getEnabledIssuerDossiers,
  getIssuerDisplayConfig,
  indexInstrumentsByDeal,
  isIssuerDossierEnabled,
  renderIssuerDossierView,
} from "../js/issuer_page_ui.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT_DIR, "data");

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), "utf8"));
}

function loadLiveData() {
  const dockets = loadJson("dockets.json").dockets || [];
  return {
    schema: loadJson("schema.json"),
    dockets,
    docketsById: new Map(dockets.map((d) => [d.id, d])),
    events: (loadJson("events.json").events || []).filter((e) => e.reviewStatus !== "rejected"),
    deadlines: (loadJson("deadlines.json").deadlines || []).filter((d) => d.reviewStatus !== "rejected"),
    matrix: loadJson("matrix.json"),
    creditDeals: loadJson("credit_deals.json"),
    bdcPrivateCredit: loadJson("bdc_private_credit.json"),
    insurerScheduleD: loadJson("insurer_schedule_d.json"),
    dcLoansComps: loadJson("dc_loans_comps.json"),
    stressRadar: loadJson("stress_radar.json"),
    research: loadJson("research.json"),
    briefs: loadJson("briefs.json"),
    entityRelationships: loadJson("entity_relationships.json"),
  };
}

function makeAllLoadedFlags() {
  return {
    booted: true,
    dockets: true,
    events: true,
    deadlines: true,
    matrix: true,
    stressRadar: true,
    bdcPrivateCredit: true,
    creditDeals: true,
    insurerScheduleD: true,
    dcLoansComps: true,
    entityRelationships: true,
    research: true,
    briefs: true,
  };
}

/**
 * Minimal zero-dependency DOM shim for testing actual rendered DOM output,
 * click events, scrollIntoView, and attribute/text invariants in Node.
 */
function withFakeDom(fn) {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLocalStorage = globalThis.localStorage;

  const store = new Map();
  const scrollCalls = [];

  class FakeClassList {
    constructor(el) {
      this._el = el;
    }
    _tokens() {
      return String(this._el.className || "").split(/\s+/).filter(Boolean);
    }
    add(...cls) {
      const s = new Set(this._tokens());
      for (const c of cls) if (c) s.add(c);
      this._el.className = Array.from(s).join(" ");
    }
    remove(...cls) {
      const s = new Set(this._tokens());
      for (const c of cls) s.delete(c);
      this._el.className = Array.from(s).join(" ");
    }
    toggle(c, force) {
      const s = new Set(this._tokens());
      const next = force !== undefined ? Boolean(force) : !s.has(c);
      if (next) s.add(c);
      else s.delete(c);
      this._el.className = Array.from(s).join(" ");
      return next;
    }
    contains(c) {
      return this._tokens().includes(c);
    }
  }

  class FakeNode {
    constructor(tagName) {
      this.tagName = String(tagName || "").toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = {};
      this.dataset = {};
      this.listeners = new Map();
      this._text = "";
      this.className = "";
      this.id = "";
      this.href = "";
      this.type = "";
      this.tabIndex = 0;
      this.classList = new FakeClassList(this);
    }
    get textContent() {
      if (this.tagName === "#TEXT") return this._text;
      return this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      if (this.tagName === "#TEXT") {
        this._text = String(v ?? "");
      } else {
        this.children = [];
        if (v !== null && v !== undefined && String(v) !== "") {
          this.appendChild(makeTextNode(String(v)));
        }
      }
    }
    appendChild(child) {
      if (!child) return child;
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === "string") this.appendChild(makeTextNode(n));
        else if (n) this.appendChild(n);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    setAttribute(k, v) {
      const sv = String(v);
      this.attrs[k] = sv;
      if (k === "id") this.id = sv;
      if (k === "class") this.className = sv;
      if (k === "href") this.href = sv;
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = sv;
      }
    }
    getAttribute(k) {
      if (k === "id") return this.id || this.attrs.id || null;
      if (k === "class") return this.className || this.attrs.class || null;
      if (k === "href") return this.href || this.attrs.href || null;
      if (Object.prototype.hasOwnProperty.call(this.attrs, k)) return this.attrs[k];
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        if (Object.prototype.hasOwnProperty.call(this.dataset, camel)) return String(this.dataset[camel]);
      }
      return null;
    }
    addEventListener(ev, handler) {
      if (!this.listeners.has(ev)) this.listeners.set(ev, []);
      this.listeners.get(ev).push(handler);
    }
    click() {
      const hs = this.listeners.get("click") || [];
      for (const h of hs) h({ preventDefault() {}, stopPropagation() {}, target: this });
    }
    scrollIntoView(opts) {
      scrollCalls.push({ id: this.id, tag: this.tagName, opts });
    }
    focus() {}
    querySelectorAll(selector) {
      const out = [];
      const match = (node) => {
        if (node.tagName === "#TEXT") return false;
        if (selector.startsWith("#")) return node.id === selector.slice(1);
        if (selector.startsWith(".")) return node.classList.contains(selector.slice(1));
        const tagAttrM = selector.match(/^([a-zA-Z0-9_-]*)\[([^=\]]+)(?:="([^"]*)")?\]$/);
        if (tagAttrM) {
          const [, tagPart, attrName, attrVal] = tagAttrM;
          if (tagPart && node.tagName !== tagPart.toUpperCase()) return false;
          const val = node.getAttribute(attrName);
          if (attrVal === undefined) return val !== null;
          return val === attrVal;
        }
        return node.tagName === selector.toUpperCase();
      };
      const walk = (node) => {
        for (const c of node.children) {
          if (match(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  function makeTextNode(text) {
    const n = new FakeNode("#TEXT");
    n._text = String(text ?? "");
    return n;
  }

  const rootBody = new FakeNode("BODY");
  const fakeDoc = {
    body: rootBody,
    createElement: (tag) => new FakeNode(tag),
    createElementNS: (_ns, tag) => new FakeNode(tag),
    createTextNode: (t) => makeTextNode(t),
    getElementById: (id) => rootBody.querySelector(`#${id}`),
    querySelectorAll: (sel) => rootBody.querySelectorAll(sel),
    querySelector: (sel) => rootBody.querySelector(sel),
  };

  globalThis.document = fakeDoc;
  globalThis.window = {
    location: { hash: "#issuer/coreweave", href: "https://example.test/#issuer/coreweave" },
    matchMedia: () => ({ matches: false }),
    dispatchEvent: () => {},
  };
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  try {
    return fn({ document: fakeDoc, body: rootBody, scrollCalls });
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.localStorage = prevLocalStorage;
  }
}

/**
 * Helper to collect visible text EXCLUDING collapsed `<details>` technical metadata blocks.
 */
function visibleTextExcludingDetails(node) {
  if (!node) return "";
  if (node.tagName === "#TEXT") return node._text || "";
  if (node.tagName === "DETAILS") {
    const summary = node.children.find((c) => c.tagName === "SUMMARY");
    return summary ? summary.textContent : "";
  }
  return (node.children || []).map(visibleTextExcludingDetails).join(" ");
}

test("Phase 3.1: the January 8 NYMEX catalyst is market context only while active", () => {
  const data = loadLiveData();
  // Pin constituent dates as well as signals for the dossier's knownBy filter.
  data.creditDeals = JSON.parse(fs.readFileSync(
    path.join(__dirname, "fixtures", "catalysts_2027_01_01", "credit_deals.json"), "utf8"
  ));
  const [onDeadline, expired] = buildCatalystSnapshots("2027-01-08", "2027-01-09");
  const dossier = (stressRadar) => buildIssuerDossierModel("coreweave", { ...data, stressRadar }, { loaded: makeAllLoadedFlags() });
  const model = dossier(onDeadline);
  assert.ok(
    model.stressSignalTiers.marketContext.some((s) => s.id === "sig-cat-dl-2027-01-08-cftc-nymex-review-ends"),
    "CFTC NYMEX catalyst must live in broader market context tier"
  );
  assert.ok(!dossier(expired).stressSignals.some((s) => s.id === "sig-cat-dl-2027-01-08-cftc-nymex-review-ends"));
});

test("Phase 3.1: CoreWeave dossier preserves scope isolation, zero consolidated debt, signal tiers, and proposed review transparency", () => {
  const data = loadLiveData();
  const model = buildIssuerDossierModel("coreweave", data, { loaded: makeAllLoadedFlags() });

  assert.equal(model.groupId, "coreweave");
  assert.equal(model.display.displayName, "CoreWeave");
  assert.equal(model.display.primaryTicker, "CRWV");
  assert.equal(model.status, "partial");
  assert.equal("totalExposure" in model, false, "Must never emit consolidated totalExposure");
  assert.equal("consolidatedDebt" in model, false, "Must never emit consolidatedDebt");
  assert.deepEqual(model.unavailableDatasets, []);

  assert.equal(model.memberEntities.length, 6);
  assert.equal(model.instruments.length, 5);
  assert.equal(model.reviewSummary.acceptedLegalRoles, 0);
  assert.ok(model.reviewSummary.pendingLegalRoles >= 12);
  assert.equal(model.reviewSummary.pendingEntityRoles, 11);
  assert.equal(model.reviewSummary.confirmedBdcLinks, 0);
  assert.equal(model.reviewSummary.pendingBdcCandidates, 7);
  assert.equal(model.reviewSummary.unresolvedBdcRows, 14);
  assert.equal(model.reviewSummary.conflictBdcRows, 1);
  assert.equal(model.reviewSummary.outOfPilotBdcRows, 4);

  // Signal tier separation (#11)
  assert.ok(model.stressSignalTiers.direct.length >= 4, "Expected direct CoreWeave stress signals");
  assert.ok(
    model.stressSignalTiers.related.some((s) => s.id === "sig-coupon-gap-glxy-hut-v1"),
    "Galaxy Helios II vs. Hut 8 coupon gap must live in related transactions tier"
  );
  // Check for missing eligible CoreWeave catalysts too, even if the dossier dropped them all.
  const byId = new Map(data.creditDeals.deals.map((d) => [d.id, d]));
  for (const s of data.stressRadar.signals.filter((s) => s.bucket === "reg_catalysts")) {
    const linked = s.targetRef.dealIds.map((id) => byId.get(id));
    if (linked.some((d) => d.ticker === "CRWV") && linked.every((d) => !model.knownBy || d.date <= model.knownBy)) {
      assert.ok(model.stressSignalTiers.marketContext.some((row) => row.id === s.id), s.id);
    }
  }
  for (const signal of model.stressSignals.filter((s) => s.bucket === "reg_catalysts")) {
    assert.ok(model.stressSignalTiers.marketContext.includes(signal), signal.id);
  }
  assert.equal(
    model.stressSignalTiers.direct.some((s) => s.id === "sig-coupon-gap-glxy-hut-v1"),
    false,
    "Tenant counterparty coupon gap must not be classified as a direct CoreWeave signal"
  );

  // Research reportPath anchors exist on disk (#6)
  const reportItems = model.research.items.filter((r) => r.kind === "Report");
  assert.ok(reportItems.length >= 3, `Expected at least 3 CoreWeave reports, got ${reportItems.length}`);
  for (const r of reportItems) {
    assert.ok(r.href.startsWith("reports/") && r.href.endsWith(".html"), `Report ${r.id} must use reportPath, got ${r.href}`);
    assert.ok(fs.existsSync(path.join(ROOT_DIR, r.href)), `Report file must exist on disk: ${r.href}`);
  }
  assert.ok(model.research.briefs.length >= 1);
  assert.ok(model.research.briefs[0].href.startsWith("briefs/"));
  assert.ok(fs.existsSync(path.join(ROOT_DIR, model.research.briefs[0].href)));
});

test("QA #1: Synthetic removed-guarantee and rejected-guarantee fixtures remove affirmative DDTL 5.5 guarantee from SVG", () => {
  const live = loadLiveData();

  // Case A: Remove DDTL 5.5 parent guarantee assertion completely
  const snapRemoved = JSON.parse(JSON.stringify(live.entityRelationships));
  snapRemoved.assertions = snapRemoved.assertions.filter((a) => a.assertionId !== "asr-crwv-ddtl55-parent-guar");
  const modelRemoved = buildIssuerDossierModel("coreweave", { ...live, entityRelationships: snapRemoved }, { loaded: makeAllLoadedFlags() });
  const diagRemoved = deriveStructureDiagramModel(modelRemoved);

  assert.equal(diagRemoved.instruments.ddtl55.edge.status, "absent");
  assert.equal(diagRemoved.instruments.ddtl55.edge.showAffirmativeEdge, false);
  assert.ok(diagRemoved.instruments.ddtl55.edge.edgeLabel.toLowerCase().includes("no parent guarantee"));

  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView("coreweave", { ...live, entityRelationships: snapRemoved }, { loaded: makeAllLoadedFlags() });
    body.appendChild(view);
    const svg = view.querySelector(".issuer-structure-svg");
    assert.ok(svg, "Expected rendered structure SVG");
    assert.equal(
      svg.querySelector('[data-edge-id="edge-ddtl55-parent-support"]'),
      null,
      "Removed guarantee must NOT render an affirmative guarantee arrow in SVG"
    );
    const svgTxt = svg.textContent;
    assert.equal(/Unconditional Parent Guarantee/i.test(svgTxt), false, "Removed guarantee must not claim Unconditional Parent Guarantee");
    assert.equal(/Full Parent Guarantee/i.test(svgTxt), false, "Removed guarantee must not claim Full Parent Guarantee");
    assert.ok(/No parent guarantee/i.test(svgTxt), "SVG must reflect absence of parent guarantee");

    // Item 3: Also verify Tab 2 Financing Tape card does NOT reassert the removed guarantee via static prose!
    view.querySelector('[data-tab-id="credit"]').click();
    const ddtl55Card = view.querySelector('[data-deal-id="deal-2026-08-10-crwv-ddtl-55-2600m"]');
    assert.ok(ddtl55Card, "Expected DDTL 5.5 card on Tab 2");
    const c55Txt = ddtl55Card.textContent;
    assert.equal(/Unconditional.*guarantee/i.test(c55Txt), false, "Removed guarantee must NOT reappear in Financing Tape card or Contract Tail prose");
    assert.equal(/unconditionally guaranteed/i.test(c55Txt), false, "Removed guarantee must NOT reappear via collateralSummary fallback");
    assert.ok(/No parent guarantee or credit support documented/i.test(c55Txt));
  });

  // Case B: Explicitly rejected DDTL 5.5 parent guarantee assertion
  const snapRejected = JSON.parse(JSON.stringify(live.entityRelationships));
  for (const a of snapRejected.assertions) {
    if (a.assertionId === "asr-crwv-ddtl55-parent-guar") a.reviewStatus = "rejected";
  }
  const modelRejected = buildIssuerDossierModel("coreweave", { ...live, entityRelationships: snapRejected }, { loaded: makeAllLoadedFlags() });
  const diagRejected = deriveStructureDiagramModel(modelRejected);
  assert.equal(diagRejected.instruments.ddtl55.edge.status, "rejected");
  assert.equal(diagRejected.instruments.ddtl55.edge.showAffirmativeEdge, false);
  assert.ok(/rejected/i.test(diagRejected.instruments.ddtl55.edge.edgeLabel));

  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView("coreweave", { ...live, entityRelationships: snapRejected }, { loaded: makeAllLoadedFlags() });
    body.appendChild(view);
    view.querySelector('[data-tab-id="credit"]').click();
    const ddtl55Card = view.querySelector('[data-deal-id="deal-2026-08-10-crwv-ddtl-55-2600m"]');
    const c55Txt = ddtl55Card.textContent;
    assert.equal(/Unconditional.*guarantee/i.test(c55Txt), false, "Rejected guarantee must NOT reappear on Financing Tape card");
    assert.ok(/Parent credit support assertion rejected \(withheld\)/i.test(c55Txt));
  });

  // Case C: Missing borrower assertion must NOT fall back to ambiguous parent-company display string;
  // Rejected Converts issuer assertion must NOT be overridden by instrument_type === "convertible"!
  const snapBorrowerIssues = JSON.parse(JSON.stringify(live.entityRelationships));
  snapBorrowerIssues.assertions = snapBorrowerIssues.assertions.filter((a) => a.assertionId !== "asr-crwv-ddtl55-borrower");
  for (const a of snapBorrowerIssues.assertions) {
    if (a.assertionId === "asr-crwv-converts-issuer") a.reviewStatus = "rejected";
  }
  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView("coreweave", { ...live, entityRelationships: snapBorrowerIssues }, { loaded: makeAllLoadedFlags() });
    body.appendChild(view);
    const svgTxt = view.querySelector(".issuer-structure-svg").textContent;
    assert.ok(/Direct issuance assertion rejected/i.test(svgTxt), "Rejected Converts issuer must reflect in SVG");

    view.querySelector('[data-tab-id="credit"]').click();
    const ddtl55Card = view.querySelector('[data-deal-id="deal-2026-08-10-crwv-ddtl-55-2600m"]');
    assert.ok(ddtl55Card.textContent.includes("Not evidenced in current relationship snapshot"));
    assert.equal(ddtl55Card.textContent.includes("CoreWeave, Inc. (DDTL V-V, LLC)"), false, "Missing borrower must never fall back to ambiguous parenthetical display string");

    const convCard = view.querySelector('[data-deal-id="deal-2026-09-22-crwv-converts-4200m"]');
    assert.ok(convCard.textContent.includes("Borrower / issuer assertion rejected (withheld)"));
    assert.equal(convCard.textContent.includes("CoreWeave, Inc. (Direct Issuer)"), false, "Rejected Converts issuer must NOT be overridden by instrument_type");
  });
});

test("QA #1 & #3: Synthetic changed commitment, pricing, and maturity fixtures propagate cleanly across SVG, switcher, inspector, and Financing Tape without stale amounts", () => {
  const live = loadLiveData();
  const snapMod = JSON.parse(JSON.stringify(live.entityRelationships));
  const dealsMod = JSON.parse(JSON.stringify(live.creditDeals));

  for (const obs of snapMod.observations) {
    if (obs.observationId === "obs-crwv-ddtl55-commitment") obs.value = 3150.0;
  }
  for (const d of dealsMod.deals) {
    if (d.id === "deal-2026-08-10-crwv-ddtl-55-2600m") {
      d.amountUsdM = 3150;
      d.spread_bps_initial = 475;
      d.couponOrSpread = "Term SOFR + 4.75%";
      d.maturityDate = "2034-06-30";
    }
  }

  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView(
      "coreweave",
      { ...live, entityRelationships: snapMod, creditDeals: dealsMod },
      { loaded: makeAllLoadedFlags() }
    );
    body.appendChild(view);
    const svgText = view.querySelector(".issuer-structure-svg").textContent;
    assert.ok(svgText.includes("$3.15B Commitment"), `SVG must reflect updated $3.15B commitment, got: ${svgText}`);
    assert.ok(svgText.includes("SOFR + 475 bps"), `SVG must reflect updated SOFR + 475 bps spread, got: ${svgText}`);
    assert.ok(svgText.includes("Due 2034-06-30"), `SVG must reflect updated 2034-06-30 maturity, got: ${svgText}`);
    assert.equal(svgText.includes("$2.60B"), false, "Old hardcoded $2.60B must not persist in SVG");

    // Check Scope Switcher & Scope Inspector heading do not retain stale "$2.6B"
    const insBtn = view.querySelector('[data-scope-id="ins-crwv-ddtl-55"]');
    assert.ok(insBtn.textContent.includes("$3.15B"));
    assert.equal(insBtn.textContent.includes("$2.6B"), false, "Switcher button must not retain stale $2.6B");
    insBtn.click();
    const inspTitle = view.querySelector(".issuer-inspector-title").textContent;
    assert.ok(inspTitle.includes("$3.15B"));
    assert.equal(inspTitle.includes("$2.6B"), false, "Inspector heading must not retain stale $2.6B");

    // Check Tab 2 Financing Tape card heading & summary do not retain stale "$2.6B"
    view.querySelector('[data-tab-id="credit"]').click();
    const ddtl55Card = view.querySelector('[data-deal-id="deal-2026-08-10-crwv-ddtl-55-2600m"]');
    assert.ok(ddtl55Card.textContent.includes("$3.15B"));
    assert.equal(ddtl55Card.textContent.includes("$2.6B"), false, "Financing Tape card must not coexist with stale $2.6B prose");
  });
});

test("QA Final #1 & #2: Galaxy Helios II legal roles (all 6 entities, zero sole-debt-obligor, zero parenthetical parsing) and accurate issue-price / OID wording across APLD, GLXY, CIFR, CORZ", () => {
  const live = loadLiveData();

  // Check all 4 affected issue-price / OID records in credit_deals.json
  const oidExpectations = [
    ["deal-2026-12-14-apld-computeco4-notes", 95.607, "95.607% issue price · 4.393% OID"],
    ["deal-2026-07-28-glxy-helios-ii-3507m", 99.5, "99.500% issue price · 0.500% OID"],
    ["deal-2026-06-15-cifr-stingray-810m", 99.75, "99.750% issue price · 0.250% OID"],
    ["deal-2026-05-06-corz-finance1-3300m", 99.25, "99.250% issue price · 0.750% OID"],
  ];
  for (const [id, expectedIp, expectedPhrase] of oidExpectations) {
    const deal = live.creditDeals.deals.find((d) => d.id === id);
    assert.ok(deal, `Missing expected deal ${id}`);
    assert.equal(deal.issue_price, expectedIp, `Numeric issue_price must be preserved on ${id}`);
    assert.ok(deal.couponOrSpread.includes(expectedPhrase), `Expected '${expectedPhrase}' in couponOrSpread for ${id}, got '${deal.couponOrSpread}'`);
    assert.equal(/\b9[5-9]\.\d+% OID\b/i.test(deal.couponOrSpread), false, `Must never label issue price as OID on ${id}`);
  }

  // Verify rendered Galaxy Helios II legal structure on Tab 1 Tenant Callout AND Tab 2 Financing Tape card
  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView("coreweave", live, { loaded: makeAllLoadedFlags() });
    body.appendChild(view);

    const callout = view.querySelector("#issuer-tenant-callout");
    assert.ok(callout);
    const ct = callout.textContent;
    for (const requiredRole of [
      "Galaxy Helios Data Centers II LLC",
      "Galaxy Helios II LLC",
      "Galaxy Helios II Qualified Opportunity Zone Business, LLC",
      "Galaxy Digital Holdings LP",
      "Galaxy Digital Inc.",
      "CoreWeave, Inc.",
      "99.500% issue price · 0.500% OID",
      "Pending editorial review",
    ]) {
      assert.ok(ct.includes(requiredRole), `Tenant callout missing '${requiredRole}'`);
    }
    assert.equal(/sole debt obligor/i.test(ct), false, "Inaccurate 'sole debt obligor' assertion must be removed");
    assert.ok(callout.querySelector('a[href="https://www.sec.gov/Archives/edgar/data/1859392/000185939226000079/closing8-kxex41indenture.htm"]'));

    view.querySelector('[data-tab-id="credit"]').click();
    const glxyCard = view.querySelector('[data-deal-id="deal-2026-07-28-glxy-helios-ii-3507m"]');
    assert.ok(glxyCard);
    const gt = glxyCard.textContent;
    for (const requiredRole of [
      "Galaxy Helios Data Centers II LLC",
      "Galaxy Helios II LLC",
      "Galaxy Helios II Qualified Opportunity Zone Business, LLC",
      "Galaxy Digital Holdings LP",
      "Galaxy Digital Inc.",
      "CoreWeave, Inc.",
      "99.500% issue price · 0.500% OID",
    ]) {
      assert.ok(gt.includes(requiredRole), `Galaxy Financing Tape card missing '${requiredRole}'`);
    }
    assert.equal(/sole debt obligor/i.test(gt), false);
    assert.ok(glxyCard.querySelector('a[href="https://www.sec.gov/Archives/edgar/data/1859392/000185939226000079/closing8-kxex41indenture.htm"]'));
  });

  // Synthetic test: removing legalStructure must NOT fall back to parenthetical parsing of deal.issuer!
  const dealsNoLs = JSON.parse(JSON.stringify(live.creditDeals));
  for (const d of dealsNoLs.deals) {
    if (d.id === "deal-2026-07-28-glxy-helios-ii-3507m") delete d.legalStructure;
  }
  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView("coreweave", { ...live, creditDeals: dealsNoLs }, { loaded: makeAllLoadedFlags() });
    body.appendChild(view);
    view.querySelector('[data-tab-id="credit"]').click();
    const glxyCard = view.querySelector('[data-deal-id="deal-2026-07-28-glxy-helios-ii-3507m"]');
    assert.ok(glxyCard.textContent.includes("Entity roles not disaggregated in filing summary"));
    assert.equal(glxyCard.textContent.includes("Helios Data Centers II LLC —"), false, "Must not parse parentheticals from deal.issuer");
  });
});

test("QA Final Polish #1–#4: Zero 2% tolerance on DDTL 4.5 ($4.347B->$4.387B), no literal null on missing legalStructure fields, archived OID wording fixes, and conditional DIRECT PARENT DEBT SVG heading", () => {
  const live = loadLiveData();

  // #1: Sub-2% commitment change on DDTL 4.5 ($4.347B -> $4.387B, +0.92%) must NOT leave stale "$4.347B" prose
  const snap45 = JSON.parse(JSON.stringify(live.entityRelationships));
  const deals45 = JSON.parse(JSON.stringify(live.creditDeals));
  for (const obs of snap45.observations) {
    if (obs.observationId === "obs-crwv-ddtl45-commitment") obs.value = 4387.0;
  }
  for (const d of deals45.deals) {
    if (d.id === "deal-2026-12-14-crwv-ddtl-45-4347m") d.amountUsdM = 4387;
  }
  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView(
      "coreweave",
      { ...live, entityRelationships: snap45, creditDeals: deals45 },
      { loaded: makeAllLoadedFlags() }
    );
    body.appendChild(view);
    assert.ok(view.querySelector(".issuer-structure-svg").textContent.includes("$4.39B Commitment"));
    view.querySelector('[data-tab-id="credit"]').click();
    const ddtl45Card = view.querySelector('[data-deal-id="deal-2026-12-14-crwv-ddtl-45-4347m"]');
    assert.ok(ddtl45Card);
    assert.ok(ddtl45Card.textContent.includes("$4.39B"), "DDTL 4.5 card must reflect updated $4.39B commitment");
    assert.equal(ddtl45Card.textContent.includes("$4.347B"), false, "Sub-2% commitment change must NOT leave stale $4.347B in descriptive prose");
  });

  // #2: Individually missing legalStructure fields (e.g., removing completionGuarantor) must NEVER render literal "null" or "undefined"
  const dealsMissingField = JSON.parse(JSON.stringify(live.creditDeals));
  for (const d of dealsMissingField.deals) {
    if (d.id === "deal-2026-07-28-glxy-helios-ii-3507m") {
      delete d.legalStructure.completionGuarantor;
      d.legalStructure.directParent = null;
    }
  }
  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView(
      "coreweave",
      { ...live, creditDeals: dealsMissingField },
      { loaded: makeAllLoadedFlags() }
    );
    body.appendChild(view);
    const calloutTxt = view.querySelector("#issuer-tenant-callout").textContent;
    assert.equal(/\bnull\b/i.test(calloutTxt), false, `Tenant callout must never display literal null: ${calloutTxt}`);
    assert.equal(/\bundefined\b/i.test(calloutTxt), false, `Tenant callout must never display literal undefined: ${calloutTxt}`);
    assert.ok(calloutTxt.includes("Not specified in record"));

    view.querySelector('[data-tab-id="credit"]').click();
    const glxyTxt = view.querySelector('[data-deal-id="deal-2026-07-28-glxy-helios-ii-3507m"]').textContent;
    assert.equal(/\bnull\b/i.test(glxyTxt), false, `Galaxy Financing card must never display literal null: ${glxyTxt}`);
    assert.equal(/\bundefined\b/i.test(glxyTxt), false, `Galaxy Financing card must never display literal undefined: ${glxyTxt}`);
    assert.ok(glxyTxt.includes("Not specified in record"));
  });

  // #3: Remaining issue-price / OID terminology fixed across Report 04, Scenario Memo 01, scenarios feed, and weekly digests
  const pubFiles = [
    "reports/dc-loans-powered-shell.html",
    "data/research.json",
    "feeds/scenarios.json",
    "digests/2026-W51.md",
    "digests/2026-W52.md",
    "digests/2026-W53.md",
  ];
  for (const rel of pubFiles) {
    const txt = fs.readFileSync(path.join(ROOT_DIR, rel), "utf8");
    assert.equal(/\b95\.607% OID\b/i.test(txt), false, `${rel} must not contain mislabeled '95.607% OID'`);
    assert.equal(/\b99\.500% OID\b/i.test(txt), false, `${rel} must not contain mislabeled '99.500% OID'`);
  }
  assert.ok(fs.readFileSync(path.join(ROOT_DIR, "reports/dc-loans-powered-shell.html"), "utf8").includes("Correction (2026-12-31)"));
  assert.ok(fs.readFileSync(path.join(ROOT_DIR, "data/changelog.json"), "utf8").includes("issue-price-oid-terminology-correction"));

  // #4: DIRECT PARENT DEBT SVG band heading must be conditional on underlying convertible issuer assertion
  const snapRejectedConv = JSON.parse(JSON.stringify(live.entityRelationships));
  for (const a of snapRejectedConv.assertions) {
    if (a.assertionId === "asr-crwv-converts-issuer") a.reviewStatus = "rejected";
  }
  withFakeDom(({ body }) => {
    const viewRej = renderIssuerDossierView(
      "coreweave",
      { ...live, entityRelationships: snapRejectedConv },
      { loaded: makeAllLoadedFlags() }
    );
    body.appendChild(viewRej);
    const bandLbl = viewRej.querySelector('[data-band-label="converts"]');
    assert.ok(bandLbl);
    assert.equal(bandLbl.textContent, "NOTES (ISSUER REJECTED)");
    assert.equal(viewRej.querySelector(".issuer-structure-svg").textContent.includes("DIRECT PARENT DEBT"), false, "Rejected convertible issuer must NOT display DIRECT PARENT DEBT");
  });

  const snapAcceptedConv = JSON.parse(JSON.stringify(live.entityRelationships));
  for (const a of snapAcceptedConv.assertions) {
    if (a.assertionId === "asr-crwv-converts-issuer") a.reviewStatus = "accepted";
  }
  withFakeDom(({ body }) => {
    const viewAcc = renderIssuerDossierView(
      "coreweave",
      { ...live, entityRelationships: snapAcceptedConv },
      { loaded: makeAllLoadedFlags() }
    );
    body.appendChild(viewAcc);
    assert.equal(viewAcc.querySelector('[data-band-label="converts"]').textContent, "DIRECT PARENT DEBT");
  });
});

test("QA Final #4 & #5: Each supporting dataset failure is tested independently; Stress Radar failure suppresses raw 143 bp / 401 bp BDC dispersion while keeping holdings visible; SVG layout & scroll affordance present", () => {
  const live = loadLiveData();

  // 1. Stress Radar ONLY fails (bdcPrivateCredit still loaded!) -> MUST suppress raw 143 bp & 401 bp fallbacks!
  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView(
      "coreweave",
      { ...live, stressRadar: null },
      { loaded: { ...makeAllLoadedFlags(), stressRadar: false }, errors: { stressRadar: "Stress Radar 503" }, onRetry: () => {} }
    );
    body.appendChild(view);

    // SVG layout check (#5): DDTL 5.5 box widened to 280 & mobile horizontal-scroll hint present
    assert.ok(view.querySelector(".issuer-svg-scroll-hint"), "Mobile horizontal-scroll affordance must be rendered");
    const ddtl55Node = view.querySelector('[data-node-id="ins-crwv-ddtl-55"]');
    const ddtl55Box = ddtl55Node ? ddtl55Node.querySelector("rect") : null;
    assert.ok(ddtl55Box && ddtl55Box.getAttribute("width") === "280");

    // Tab 3 BDC Holdings: 143 bp and 401 bp MUST NOT reappear via trancheSummary fallback!
    view.querySelector('[data-tab-id="bdc"]').click();
    const bdcPanel = view.querySelector("#issuer-panel-bdc");
    const bdcTxt = bdcPanel.textContent;
    assert.equal(bdcTxt.includes("143 bp"), false, "143 bp DDTL V-V dispersion must be suppressed when Stress Radar fails");
    assert.equal(bdcTxt.includes("401 bp"), false, "401 bp CCAC IV dispersion must be suppressed when Stress Radar fails");
    assert.ok(bdcTxt.includes("Dispersion unavailable"), "Cohort cards must mark dispersion unavailable");
    assert.ok(bdcTxt.includes("Stress Radar 503"), "Must display availability notice with error");
    // Underlying holdings remain visible!
    assert.ok(bdcPanel.querySelector('[data-position-key="bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"]'), "Underlying BDC holdings must stay visible");
    assert.ok(bdcPanel.querySelector('[data-position-key="bdc:2026-09-30:fbcc_10q_q3_2026:bdc-pos-25"]'), "Underlying JV BDC holdings must stay visible");
  });

  // 2. Test each remaining supporting dataset failing individually
  const singleFeedCases = [
    { key: "creditDeals", patch: { creditDeals: { deals: [] } }, tab: "credit", expect: "Financing Tape (SEC Credit Deals) unavailable" },
    { key: "bdcPrivateCredit", patch: { bdcPrivateCredit: { positions: [], funds: [], trancheSummary: [] } }, tab: "bdc", expect: "Live BDC Private-Credit Holdings unavailable" },
    { key: "insurerScheduleD", patch: { insurerScheduleD: { positions: [], migrationWatch: [] } }, tab: "context", expect: "Life-Insurer Schedule D unavailable" },
    { key: "deadlines", patch: { deadlines: [] }, tab: "context", expect: "SEC Contractual Deadlines unavailable" },
    { key: "research", patch: { research: { reports: [], memos: [] } }, tab: "context", expect: "Research Reports & Scenarios unavailable" },
    { key: "briefs", patch: { briefs: { briefs: [] } }, tab: "context", expect: "Monday Institutional Briefs unavailable" },
  ];
  for (const tc of singleFeedCases) {
    withFakeDom(({ body }) => {
      const view = renderIssuerDossierView(
        "coreweave",
        { ...live, ...tc.patch },
        { loaded: { ...makeAllLoadedFlags(), [tc.key]: false }, errors: { [tc.key]: `${tc.key} error` }, onRetry: () => {} }
      );
      body.appendChild(view);
      view.querySelector(`[data-tab-id="${tc.tab}"]`).click();
      assert.ok(view.textContent.includes(tc.expect), `Expected '${tc.expect}' when ${tc.key} fails`);
      assert.ok(view.textContent.includes(`${tc.key} error`), `Expected error message for ${tc.key}`);
    });
  }
});

test("QA #2, #3, #4, #6, #7, #8, #9, #10, #11: Rendered DOM verifies Financing Tape roles, CCAC IV 379 bp sensitivity, coupon_gap_v1 limitations, JV-only labels, scroll/back-to-diagram, unclipped tenant callout, reader-friendly copy, and working research anchors", () => {
  const live = loadLiveData();

  withFakeDom(({ body, scrollCalls }) => {
    // 1. Structure tab + diagram click -> scrollIntoView + back-to-diagram + unclipped tenant callout + reader-friendly text
    const view = renderIssuerDossierView("coreweave", live, { loaded: makeAllLoadedFlags() });
    body.appendChild(view);

    // Tenant callout sits outside SVG so it never clips
    const tenantCallout = view.querySelector("#issuer-tenant-callout");
    assert.ok(tenantCallout, "Separate Tenant callout must render as responsive HTML below SVG");
    assert.ok(tenantCallout.textContent.includes("Galaxy Helios Data Centers II LLC"));
    assert.ok(tenantCallout.textContent.includes("Galaxy Helios II LLC"));
    assert.ok(tenantCallout.textContent.includes("$3.51B"));
    assert.ok(tenantCallout.querySelector('a[href="#exposure?mode=credit&deal=deal-2026-07-28-glxy-helios-ii-3507m"]'));

    // Click DDTL 5.5 box in SVG -> triggers scrollIntoView on #issuer-scope-inspector + offers back-to-diagram button
    const ddtl55Node = view.querySelector('[data-node-id="ins-crwv-ddtl-55"]');
    assert.ok(ddtl55Node);
    ddtl55Node.click();
    assert.ok(
      scrollCalls.some((c) => c.id === "issuer-scope-inspector"),
      "Clicking diagram node must scroll #issuer-scope-inspector into view"
    );
    const backBtn = view.querySelector("#issuer-back-to-diagram-btn");
    assert.ok(backBtn, "Inspector must include Return-to-Diagram button");
    backBtn.click();
    assert.ok(
      scrollCalls.some((c) => c.id === "issuer-diagram-card"),
      "Clicking Back to structure diagram must scroll #issuer-diagram-card into view"
    );

    // Visible text outside <details> must avoid developer slugs (#10)
    const surfTxt = visibleTextExcludingDetails(view);
    assert.equal(surfTxt.includes('reviewStatus: "proposed"'), false, "Surface text must not expose reviewStatus slug");
    assert.equal(surfTxt.includes("ins-crwv-ddtl-55"), false, "Surface text must not expose raw ins-crwv-ddtl-55 slug");
    assert.equal(surfTxt.includes("ent-coreweave-inc"), false, "Surface text must not expose raw ent-coreweave-inc slug");
    assert.equal(surfTxt.includes("src-crwv-"), false, "Surface text must format SEC exhibits/locators instead of raw src-crwv-* IDs");

    // Technical IDs remain preserved inside expandable <details>
    const detailsBlocks = view.querySelectorAll("details");
    assert.ok(detailsBlocks.length >= 1);
    assert.ok(detailsBlocks.some((d) => d.textContent.includes("ins-crwv-ddtl-55")));

    // 2. Tab 2: Financing Tape (#2)
    const tabCredit = view.querySelector('[data-tab-id="credit"]');
    tabCredit.click();
    const ddtl55Card = view.querySelector('[data-deal-id="deal-2026-08-10-crwv-ddtl-55-2600m"]');
    assert.ok(ddtl55Card);
    const c55Text = ddtl55Card.textContent;
    assert.ok(c55Text.includes("Facility Commitment"), "DDTL 5.5 card must explicitly label Facility Commitment");
    assert.ok(c55Text.includes("Drawn balance: Undisclosed in primary filing"), "DDTL 5.5 card must state undisclosed drawn balance");
    assert.ok(c55Text.includes("CoreWeave Financing DDTL V-V, LLC"), "Must show exact SPV legal borrower");
    assert.ok(c55Text.includes("CoreWeave, Inc. (Parent — NOT the legal borrower)"), "Must separate parent from borrower");
    assert.ok(c55Text.includes("Pending editorial review"), "Must preserve review status on card");

    const convCard = view.querySelector('[data-deal-id="deal-2026-09-22-crwv-converts-4200m"]');
    assert.ok(convCard);
    assert.ok(convCard.textContent.includes("Issued Principal"), "Converts card must explicitly label Issued Principal");
    assert.equal(convCard.textContent.includes("Drawn balance:"), false, "Issued notes should not show DDTL drawn balance");

    // 3. Tab 3: BDC Holdings — CCAC IV 379 bp sensitivity (#3) & JV-only labels (#7)
    const tabBdc = view.querySelector('[data-tab-id="bdc"]');
    tabBdc.click();
    const ccacCard = view.querySelector('[data-cohort="CCAC_IV"]');
    assert.ok(ccacCard);
    assert.ok(ccacCard.textContent.includes("401 bp"), "CCAC IV card must display 401 bp all-mark range");
    assert.ok(ccacCard.textContent.includes("379 bp"), "CCAC IV card must display 379 bp 2029 maturity sensitivity");
    assert.ok(ccacCard.textContent.includes("6 days"), "CCAC IV card must display remaining 6-day maturity-date qualification");

    // Direct vs. JV holding labels
    const aciRow = view.querySelector('[data-position-key="bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"]');
    const fbccRow = view.querySelector('[data-position-key="bdc:2026-09-30:fbcc_10q_q3_2026:bdc-pos-25"]');
    assert.ok(aciRow && fbccRow);
    assert.ok(aciRow.textContent.includes("Direct fund holding"), "Direct BDC position must label as Direct fund holding");
    assert.equal(/JV/i.test(aciRow.textContent), false, "Direct BDC position must NEVER display JV ownership");
    assert.ok(fbccRow.textContent.includes("Unconsolidated JV holding (80% look-through)"), "Actual JV position must display 80% JV look-through");

    const bdcSurfTxt = visibleTextExcludingDetails(view);
    assert.equal(bdcSurfTxt.includes("bdc_population_v1"), false, "Surface text must not expose raw bdc_population_v1 identifier");

    // 4. Tab 4: Stress Radar tiers (#11), coupon_gap_v1 limitations (#4), working Research anchors (#6)
    const tabCtx = view.querySelector('[data-tab-id="context"]');
    tabCtx.click();
    assert.ok(view.querySelector('[data-signal-tier="direct"]'), "Direct signals section must render");
    assert.ok(view.querySelector('[data-signal-tier="related"]'), "Related transactions section must render");
    assert.ok(view.querySelector('[data-signal-tier="marketContext"]'), "Broader market context section must render");

    const couponSig = view.querySelector('[data-signal-id="sig-coupon-gap-glxy-hut-v1"]');
    assert.ok(couponSig, "coupon_gap_v1 signal must render");
    assert.ok(
      couponSig.textContent.includes("Both comparisons use the same peer sponsor. Galaxy Helios II matures in 2031"),
      "coupon_gap_v1 card must render full methodologyResult.limitationText"
    );

    const resCard = view.querySelector("#issuer-research-card");
    const anchors = resCard.querySelectorAll("a");
    assert.ok(anchors.length >= 4, `Expected clickable research & brief anchors, got ${anchors.length}`);
    const reportHrefs = anchors.map((a) => a.getAttribute("href")).filter((h) => h && h.startsWith("reports/"));
    assert.ok(reportHrefs.length >= 3, `Expected at least 3 working reports/*.html anchors, got ${JSON.stringify(reportHrefs)}`);
    for (const href of reportHrefs) {
      assert.ok(fs.existsSync(path.join(ROOT_DIR, href)), `Linked report must exist: ${href}`);
    }
  });
});

test("QA #5: Missing or failed datasets never silently render as zero counts or complete populations", () => {
  const live = loadLiveData();
  const degradedData = {
    ...live,
    creditDeals: { deals: [] },
    bdcPrivateCredit: { positions: [], funds: [], trancheSummary: [] },
    stressRadar: null,
    insurerScheduleD: { positions: [], migrationWatch: [] },
    deadlines: [],
    research: { reports: [], memos: [] },
    briefs: { briefs: [] },
  };
  const failedFlags = {
    ...makeAllLoadedFlags(),
    creditDeals: false,
    bdcPrivateCredit: false,
    stressRadar: false,
    insurerScheduleD: false,
    deadlines: false,
    research: false,
    briefs: false,
  };

  const model = buildIssuerDossierModel("coreweave", degradedData, {
    loaded: failedFlags,
    errors: { creditDeals: "HTTP 503", stressRadar: "Network timeout" },
  });
  assert.equal(model.credit.available, false);
  assert.equal(model.bdc.available, false);
  assert.equal(model.insurers.available, false);
  assert.equal(model.research.available, false);
  assert.ok(model.unavailableDatasets.length >= 6);

  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView("coreweave", degradedData, {
      loaded: failedFlags,
      errors: { creditDeals: "HTTP 503", stressRadar: "Network timeout" },
      onRetry: () => {},
    });
    body.appendChild(view);

    // KPI strip must show Unavailable, never "0 direct · 0 tenant"
    assert.equal(view.textContent.includes("0 direct · 0 tenant"), false, "Failed Credit Tape must not show 0 direct · 0 tenant");
    assert.ok(view.textContent.includes("Partial Data Notice"));
    assert.ok(view.textContent.includes("Financing Tape failed to load"));

    // Tab 2 shows unavailable box
    view.querySelector('[data-tab-id="credit"]').click();
    assert.ok(view.textContent.includes("HTTP 503"));
    assert.equal(view.textContent.includes("Direct Borrower & Issuer Financings (0)"), false);

    // Tab 3 flags incomplete BDC population
    view.querySelector('[data-tab-id="bdc"]').click();
    assert.ok(view.textContent.includes("Live BDC Private-Credit Holdings unavailable"));

    // Tab 4 flags Stress Radar, Insurers, Deadlines, Research unavailable (never "(0)")
    view.querySelector('[data-tab-id="context"]').click();
    assert.ok(view.textContent.includes("Network timeout"));
    assert.equal(view.textContent.includes("Stress Radar Signals (0)"), false);
    assert.equal(view.textContent.includes("SEC Contractual Deadlines (0)"), false);
  });
});

test("Phase 3.1: Synthetic accepted snapshot automatically promotes legal assertions and BDC holdings into confirmed tables", () => {
  const data = loadLiveData();
  const snap = JSON.parse(JSON.stringify(data.entityRelationships));

  for (const a of snap.assertions) {
    if (String(a.assertionId || "").startsWith("asr-crwv-") || a.predicate === "member_of") {
      a.reviewStatus = "accepted";
    }
  }
  for (const m of snap.mappings) {
    if (m.cohort === "DDTL_VV_550" && m.resolution === "candidate") {
      m.resolution = "confirmed";
      m.reviewStatus = "accepted";
      m.targetType = "instrument";
      m.targetId = "ins-crwv-ddtl-55";
      m.candidatesRedacted = false;
    }
  }

  const model = buildIssuerDossierModel("coreweave", { ...data, entityRelationships: snap }, { loaded: makeAllLoadedFlags() });
  assert.ok(model.reviewSummary.acceptedLegalRoles >= 12);
  assert.equal(model.reviewSummary.pendingLegalRoles, 0);
  assert.equal(model.reviewSummary.confirmedBdcLinks, 7);
  assert.equal(model.reviewSummary.pendingBdcCandidates, 0);

  const diag = deriveStructureDiagramModel(model);
  assert.equal(diag.instruments.ddtl55.edge.status, "accepted");
  assert.equal(diag.instruments.ddtl55.edge.edgeLabel, "Unconditional Parent Guarantee");
  assert.equal(diag.instruments.ddtl45.edge.status, "accepted");
  assert.equal(diag.instruments.ddtl45.edge.edgeLabel, "Limited 'Bad Acts' Support Only");
});

test("Phase 3.1: Unknown issuer groupId returns typed error without falling back; missing snapshot returns unavailable", () => {
  const data = loadLiveData();

  const errModel = buildIssuerDossierModel("unknown-issuer-xyz", data, { loaded: makeAllLoadedFlags() });
  assert.equal(errModel.status, "error");
  assert.equal(errModel.error.code, "unknown_id");

  const unavailModel = buildIssuerDossierModel("coreweave", { ...data, entityRelationships: null }, { loaded: { ...makeAllLoadedFlags(), entityRelationships: false } });
  assert.equal(unavailModel.status, "unavailable");
  assert.equal(unavailModel.error.code, "snapshot_unavailable");

  assert.equal(getIssuerDisplayConfig("coreweave").primaryTicker, "CRWV");
  assert.equal(ISSUER_TABS.length, 4);
  assert.equal(classifyStressSignalTier({ id: "sig-crwv-test", ticker: "CRWV" }, "coreweave", { primaryTicker: "CRWV", displayName: "CoreWeave" }), "direct");
});

test("Phase 3.1.1: Shared dossier modules enforce strict XSS safety and Option A badge policy", () => {
  const files = [
    "issuer_page_ui.js",
    "issuer_dossier_registry.js",
    "issuer_dossier_model.js",
    "issuer_dossier_renderers.js",
    "issuer_diagrams_coreweave.js",
    "issuer_diagrams_iren.js",
  ];
  for (const fname of files) {
    const rawSrc = fs.readFileSync(path.join(ROOT_DIR, "js", fname), "utf8");
    const codeOnly = rawSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.equal(/\binnerHTML\b/.test(codeOnly), false, `js/${fname} must never use innerHTML`);
    assert.equal(/\bouterHTML\b/.test(codeOnly), false, `js/${fname} must never use outerHTML`);
    assert.equal(/\binsertAdjacentHTML\b/.test(codeOnly), false, `js/${fname} must never use insertAdjacentHTML`);
    assert.equal(/\beval\s*\(/.test(codeOnly), false, `js/${fname} must never use eval()`);
    assert.equal(/\bUnreviewed\b/.test(codeOnly), false, `js/${fname} must not emit 'Unreviewed' human-verification badges`);
  }
});

test("Phase 3.1.1/3.1.2: Registry enables CoreWeave & IREN; temporary test-only multi-leg issuer renders generically with zero CoreWeave strings and array-reversal determinism", () => {
  // 1. Registry gate for 3.1.2b: CoreWeave & IREN enabled via single registration
  assert.equal(isIssuerDossierEnabled("coreweave"), true);
  assert.equal(isIssuerDossierEnabled("iren"), true);
  assert.deepEqual(
    getEnabledIssuerDossiers().map((c) => c.groupId),
    ["coreweave", "iren"]
  );

  // 2. Build a synthetic, unfamiliar test-only issuer (`test_acme`) with 1 deal, 2 financing legs, 1 shared CTA, 1 support agreement, and a duplicate deal link
  const buildSyntheticAcmeData = (reverseInstruments = false) => {
    const baseInstruments = [
      {
        instrumentId: "ins-acme-leg-ddtl",
        kind: "facility",
        label: "Acme SPV Delayed Draw Term Loan ($1.2B)",
        dealIds: ["deal-acme-pkg-2026", "deal-acme-pkg-2026"], // deliberate duplicate link to verify A01 dedupe + diagnostic
        sharedAgreementIds: ["ins-acme-cta"],
        pricingSummary: "1M Term SOFR + 250 bps (40 bps undrawn)",
        maturitySummary: "2031-12-31",
        governingSourceRefs: ["src-acme-8k"],
      },
      {
        instrumentId: "ins-acme-leg-notes",
        kind: "notes",
        label: "Acme SPV 6.10% Senior Notes ($1.8B)",
        dealIds: ["deal-acme-pkg-2026"],
        sharedAgreementIds: ["ins-acme-cta"],
        pricingSummary: "6.10% Fixed",
        maturitySummary: "2031-12-31",
        governingSourceRefs: ["src-acme-8k"],
      },
      {
        instrumentId: "ins-acme-cta",
        kind: "common_terms",
        label: "Acme Common Terms Agreement",
        dealIds: ["deal-acme-pkg-2026"],
        governingSourceRefs: ["src-acme-8k"],
      },
      {
        instrumentId: "ins-acme-support-remkt",
        kind: "support_agreement",
        label: "Acme Parent Remarketing Support Agreement",
        parentInstrumentId: "ins-acme-leg-ddtl",
        dealIds: ["deal-acme-pkg-2026"],
        governingSourceRefs: ["src-acme-8k"],
      },
    ];
    const instruments = reverseInstruments ? [...baseInstruments].reverse() : baseInstruments;

    const snapshot = {
      schemaVersion: "1.0.0",
      registryVersion: "1.0.0",
      asOf: "2026-09-30",
      knownBy: "2026-11-15",
      reviewedAsOf: "2026-11-15",
      reviewBasis: "contemporaneous",
      sourceVersions: {},
      groups: [
        {
          groupId: "test_acme",
          displayName: "Acme Compute Holdings",
          authority: "test_fixture",
          memberEntityIds: ["ent-acme-parent", "ent-acme-spv"],
        },
      ],
      entities: [
        { entityId: "ent-acme-parent", legalName: "Acme Holdings Ltd.", entityType: "corporation", jurisdiction: "US-DE" },
        { entityId: "ent-acme-spv", legalName: "Acme Compute SPV LLC", entityType: "spv_llc", jurisdiction: "US-DE" },
      ],
      redirects: [],
      instruments,
      obligations: [
        { obligationId: "obl-acme-ddtl-debt", instrumentId: "ins-acme-leg-ddtl", label: "Acme DDTL Debt Obligations", sourceRefs: ["src-acme-8k"] },
        { obligationId: "obl-acme-notes-debt", instrumentId: "ins-acme-leg-notes", label: "Acme Notes Debt Obligations", sourceRefs: ["src-acme-8k"] },
      ],
      sources: [
        {
          sourceId: "src-acme-8k",
          title: "Acme Holdings Form 8-K (2026-06-01)",
          filingDate: "2026-06-01",
          availableOn: "2026-06-01",
          url: "https://www.sec.gov/Archives/edgar/data/9999999/000999999926000001/acme-8k.htm",
        },
      ],
      assertions: [
        {
          assertionId: "asr-acme-mem-1",
          revisionId: "r1",
          predicate: "member_of",
          subject: { type: "entity", id: "ent-acme-parent" },
          object: { type: "group", id: "test_acme" },
          evidenceStatus: "documented",
          operativeStatus: "in_force",
          reviewStatus: "accepted",
          effectiveFrom: "2026-06-01",
          availableOn: "2026-06-01",
          sourceRefs: ["src-acme-8k"],
        },
        {
          assertionId: "asr-acme-mem-2",
          revisionId: "r1",
          predicate: "member_of",
          subject: { type: "entity", id: "ent-acme-spv" },
          object: { type: "group", id: "test_acme" },
          evidenceStatus: "documented",
          operativeStatus: "in_force",
          reviewStatus: "accepted",
          effectiveFrom: "2026-06-01",
          availableOn: "2026-06-01",
          sourceRefs: ["src-acme-8k"],
        },
        {
          assertionId: "asr-acme-ddtl-borr",
          revisionId: "r1",
          predicate: "borrower_under",
          subject: { type: "entity", id: "ent-acme-spv" },
          object: { type: "instrument", id: "ins-acme-leg-ddtl" },
          evidenceStatus: "documented",
          operativeStatus: "in_force",
          reviewStatus: "proposed",
          effectiveFrom: "2026-06-01",
          availableOn: "2026-06-01",
          sourceRefs: ["src-acme-8k"],
        },
        {
          assertionId: "asr-acme-notes-iss",
          revisionId: "r1",
          predicate: "issuer_under",
          subject: { type: "entity", id: "ent-acme-spv" },
          object: { type: "instrument", id: "ins-acme-leg-notes" },
          evidenceStatus: "documented",
          operativeStatus: "in_force",
          reviewStatus: "proposed",
          effectiveFrom: "2026-06-01",
          availableOn: "2026-06-01",
          sourceRefs: ["src-acme-8k"],
        },
        {
          assertionId: "asr-acme-remkt-supp",
          revisionId: "r1",
          predicate: "provides_conditional_support_for",
          subject: { type: "entity", id: "ent-acme-parent" },
          object: { type: "obligation", id: "obl-acme-ddtl-debt" },
          governingInstrumentId: "ins-acme-support-remkt",
          evidenceStatus: "documented",
          operativeStatus: "pending_conditions",
          reviewStatus: "proposed",
          effectiveFrom: "2026-06-01",
          availableOn: "2026-06-01",
          scope: {
            shortLabel: "Tranche-scoped remarketing shortfall support only",
            covered: "Covers defined remarketing shortfall after qualifying disposal.",
          },
          sourceRefs: ["src-acme-8k"],
        },
      ],
      observations: [
        {
          observationId: "obs-acme-ddtl-cap",
          revisionId: "r1",
          subject: { type: "instrument", id: "ins-acme-leg-ddtl" },
          measure: "contractual_capacity",
          unit: "million",
          value: 1200,
          amountStatus: "known",
          observedOn: "2026-09-30",
          availableOn: "2026-11-10",
          balanceKey: "ins-acme-leg-ddtl|contractual_capacity",
          sourceRefs: ["src-acme-8k"],
        },
        {
          observationId: "obs-acme-notes-cap",
          revisionId: "r1",
          subject: { type: "instrument", id: "ins-acme-leg-notes" },
          measure: "contractual_capacity",
          unit: "million",
          value: 1800,
          amountStatus: "known",
          observedOn: "2026-09-30",
          availableOn: "2026-11-10",
          balanceKey: "ins-acme-leg-notes|contractual_capacity",
          sourceRefs: ["src-acme-8k"],
        },
      ],
      mappings: [],
      issues: [],
      methodologyReferences: {},
      modelProfileCrosswalk: [],
    };

    return {
      entityRelationships: snapshot,
      creditDeals: {
        deals: [
          {
            id: "deal-acme-pkg-2026",
            date: "2026-06-01",
            formType: "8-K",
            issuer: "Acme Holdings Ltd. (Acme Compute SPV LLC)",
            ticker: "ACME",
            instrumentType: "Hybrid GPU Financing",
            instrument_type: "ddtl",
            amountUsdM: 3000,
            couponOrSpread: "$1.2B SOFR + 250 bps DDTL + $1.8B 6.10% Notes",
            maturityDate: "2031-12-31",
            collateralType: "GPU Hardware",
            collateralSummary: "Initial 8-K summary for Acme package.",
            sourceUrl: "https://www.sec.gov/Archives/edgar/data/9999999/000999999926000001/acme-8k.htm",
          },
        ],
      },
      bdcPrivateCredit: { positions: [], trancheSummary: [] },
      stressRadar: { signals: [], methodologyResults: [] },
      insurerScheduleD: { positions: [], migrationWatch: [] },
      deadlines: [],
      research: { reports: [], memos: [] },
      briefs: { briefs: [] },
    };
  };

  const fwdData = buildSyntheticAcmeData(false);
  const revData = buildSyntheticAcmeData(true);

  const fwdModel = buildIssuerDossierModel("test_acme", fwdData, { loaded: makeAllLoadedFlags() });
  const revModel = buildIssuerDossierModel("test_acme", revData, { loaded: makeAllLoadedFlags() });

  // Multi-leg deal index: 1 deal -> 2 unique financing legs + 1 shared CTA + 1 support agreement, duplicate link diagnosed
  const fwdBucket = fwdModel.dealInstrumentIndex.byDeal.get("deal-acme-pkg-2026");
  const revBucket = revModel.dealInstrumentIndex.byDeal.get("deal-acme-pkg-2026");
  assert.equal(fwdBucket.financingLegs.length, 2);
  assert.deepEqual(
    fwdBucket.financingLegs.map((l) => l.instrumentId),
    revBucket.financingLegs.map((l) => l.instrumentId),
    "Reversing same-deal instruments must produce identical ordered financing legs"
  );
  assert.equal(fwdBucket.sharedAgreements.length, 1);
  assert.equal(fwdBucket.supportAgreements.length, 1);
  assert.ok(
    fwdModel.dealInstrumentIndex.duplicateLinkDiagnostics.some((d) => d.code === "duplicate_deal_link"),
    "Duplicate dealId link must produce diagnostic"
  );

  // Generic rendering: zero CoreWeave strings, zero CoreWeave SVG, both legs rendered, generic support text (not 'bad acts')
  let fwdCreditText = "";
  let revCreditText = "";
  withFakeDom(({ body }) => {
    const viewFwd = renderIssuerDossierView("test_acme", fwdData, { loaded: makeAllLoadedFlags() });
    body.appendChild(viewFwd);
    assert.equal(viewFwd.querySelector(".issuer-structure-svg"), null, "Generic issuer must not render bespoke CoreWeave SVG");
    assert.equal(/CoreWeave|CRWV|DDTL 5\.5|bad acts/i.test(viewFwd.textContent), false, "Generic issuer must contain zero CoreWeave strings");

    viewFwd.querySelector('[data-tab-id="credit"]').click();
    const dealCard = viewFwd.querySelector('[data-deal-id="deal-acme-pkg-2026"]');
    assert.ok(dealCard);
    assert.ok(dealCard.querySelector('[data-instrument-id="ins-acme-leg-ddtl"]'), "First leg must render");
    assert.ok(dealCard.querySelector('[data-instrument-id="ins-acme-leg-notes"]'), "Second leg must NOT disappear");
    assert.ok(dealCard.textContent.includes("Tranche-scoped remarketing shortfall support only"), "Generic support label must derive from assertion scope");
    assert.equal(/CoreWeave|CRWV|bad acts/i.test(dealCard.textContent), false, "Multi-leg card must not hardcode CoreWeave or bad-acts strings");
    fwdCreditText = dealCard.textContent;
  });

  withFakeDom(({ body }) => {
    const viewRev = renderIssuerDossierView("test_acme", revData, { loaded: makeAllLoadedFlags() });
    body.appendChild(viewRev);
    viewRev.querySelector('[data-tab-id="credit"]').click();
    revCreditText = viewRev.querySelector('[data-deal-id="deal-acme-pkg-2026"]').textContent;
  });
  assert.equal(fwdCreditText, revCreditText, "Reversing same-deal instruments must produce identical rendered Financing Tape text");
});

test("Phase 3.1.1: Loaded Stress Radar feed missing a single methodology result suppresses raw dispersion; incompatible deep-link params show explicit recovery banner", () => {
  const live = loadLiveData();

  // 1. Stress Radar loads (loaded.stressRadar = true), but CCAC_IV methodology result is omitted -> raw 401 bp must NOT reappear!
  const partialStress = JSON.parse(JSON.stringify(live.stressRadar));
  partialStress.methodologyResults = (partialStress.methodologyResults || []).filter(
    (m) => !(m.ruleId === "bdc_population_v1" && m.tranche === "CCAC_IV")
  );
  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView(
      "coreweave",
      { ...live, stressRadar: partialStress },
      { loaded: makeAllLoadedFlags() }
    );
    body.appendChild(view);
    view.querySelector('[data-tab-id="bdc"]').click();
    const ccacCard = view.querySelector('[data-cohort="CCAC_IV"]');
    assert.ok(ccacCard);
    assert.ok(ccacCard.textContent.includes("Dispersion unavailable"));
    assert.equal(ccacCard.textContent.includes("401 bp"), false, "Missing individual methodology result must suppress raw 401 bp fallback");
    assert.ok(view.textContent.includes("Validated Dispersion Methodology Result unavailable"));
  });

  // 2. Incompatible deep-link params (e.g. unknown instrument ID) render explicit recovery warning instead of silently dropping
  withFakeDom(({ body }) => {
    const view = renderIssuerDossierView("coreweave", live, {
      loaded: makeAllLoadedFlags(),
      params: { instrument: "ins-does-not-exist" },
    });
    body.appendChild(view);
    const warn = view.querySelector("#issuer-selection-warning");
    assert.ok(warn, "Unknown instrument param must display explicit #issuer-selection-warning banner");
    assert.ok(warn.textContent.includes("ins-does-not-exist"));
  });
});

// #12. Discovery reproduces named defects on cb3e29ca. Run with
// REGWATCH_STRICT_REGRESSIONS=1 for desired behavior. With each repair,
// delete the corresponding baseline expectation and enforce the strict one.
const strictRegressions = process.env.REGWATCH_STRICT_REGRESSIONS === "1";

// Frozen Q3 2026 public availability from the 22 documentary mappings.
// Kept independent of the historical selector under test and separate from
// the four rows without a legal mapping in this pilot.
const filingDates = new Map();
for (const [day, ids] of [
  ["02", [4, 9]], ["04", [17, 18, 21]], ["05", [6, 10, 16, 19]],
  ["06", [8, 11, 15, 23]], ["12", [5, 13, 14, 22, 24, 25]], ["13", [7, 12, 20]],
]) {
  for (const id of ids) filingDates.set("bdc-pos-" + String(id).padStart(2, "0"), "2026-11-" + day);
}

// Separately observed document dates, NOT additional legal mappings.
// The issuer's raw position must point to the very same filed document.
const unmappedDocuments = [
  ["bdc-pos-01", "gecc", "2026-11-02"],
  ["bdc-pos-02", "cgbd", "2026-11-05"],
  ["bdc-pos-03", "cars", "2026-11-13"],
  ["bdc-pos-26", "gecc", "2026-11-02"],
];

function historicalBdc(day) {
  const live = loadLiveData();
  for (const [id, fund, filed] of unmappedDocuments) {
    const source = live.entityRelationships.sources.find((s) => s.sourceId === "src-bdc-" + fund + "_10q_q3_2026");
    const row = live.bdcPrivateCredit.positions.find((p) => p.id === id);
    assert.equal(row.borrower, "CoreWeave");
    assert.match(row.sourceUrl, /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\//);
    assert.equal(row.sourceUrl, source.url);
    assert.equal(source.availableOn, filed);
  }
  const mappingDates = live.entityRelationships.mappings
    .filter((m) => m.dataset === "bdc_private_credit" && m.period === "2026-09-30")
    .map((m) => [m.positionKey.split(":").at(-1), m.availableOn]);
  assert.equal(mappingDates.length, 22);
  assert.deepEqual(new Map(mappingDates), filingDates);
  // Supply a real redacted historical snapshot and deliberately leave the
  // auxiliary feeds current, as a reader would encounter them.
  live.entityRelationships = JSON.parse(execFileSync("python", ["-c", [
    "import json, sys",
    "from scripts.build_entity_relationships import build_from_repo",
    "print(json.dumps(build_from_repo(as_of=sys.argv[1], known_by=sys.argv[1])))",
  ].join("\n"), day], { cwd: ROOT_DIR, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }));
  const opts = { loaded: makeAllLoadedFlags() };
  const model = buildIssuerDossierModel("coreweave", live, opts);
  assert.equal(model.knownBy, day);
  assert.equal(model.bdc.available, true);
  assert.equal(model.bdc.stressCohortsAvailable, true);
  const eligible = [...filingDates.keys()].filter((id) => filingDates.get(id) <= day).sort();
  const scoped = model.bdc.scopedPositions.map((p) => p.record.sourcePositionId).sort();
  assert.deepEqual(scoped, eligible, "legal selector must include all and only then-public rows");
  const fallback = model.bdc.outOfPilotPositions.map((p) => p.id).sort();
  return withFakeDom(({ body }) => {
    const view = renderIssuerDossierView("coreweave", live, opts);
    body.appendChild(view);
    view.querySelector('[data-tab-id="bdc"]').click();
    const panel = view.querySelector("#issuer-panel-bdc");
    const rendered = panel.querySelectorAll("[data-position-key]").map((row) => row.dataset.positionKey.split(":").at(-1));
    assert.deepEqual(rendered.sort(), eligible);
    const rows = panel.querySelectorAll(".issuer-row-out-of-pilot");
    const renderedFallback = rows.map((row) => {
      const link = row.querySelector("a");
      const id = new URLSearchParams(link.href.split("?")[1]).get("focus");
      assert.ok(id, "a fallback row must be traceable");
      return id;
    }).sort();
    const cohorts = model.bdc.publishedCohorts.map((m) => [m.tranche, m.snapshot]).sort();
    const summaries = model.bdc.trancheSummaries.map((m) => [m.tranche, m.dispersionBps]).sort();
    return { eligible, fallback, renderedFallback, cohorts, summaries, text: panel.textContent };
  });
}

// Each measurement is immutable across the assertions for its cutoff. Avoid
// rebuilding identical multi-MB inputs for each independent failure case.
const observations = new Map();
function at(day) {
  if (!observations.has(day)) observations.set(day, historicalBdc(day));
  return observations.get(day);
}

const decemberCohorts = [["CCAC_IV", "2026-12-21"], ["DDTL_VV_550", "2026-12-21"]];
const q3Summaries = [
  ["CCAC_II", 199], ["CCAC_IV", 401], ["CRWV_UNSEC_2032", 0], ["DDTL_VV_550", 143], ["DDTL_V_450", 32],
];
const decemberAgreement = /\bDDTL\s*(?:4\.5|IV[-–‑ ]V)\b/i;
function hasRange(text, bp) {
  return new RegExp("\\b" + bp + "\\s*(?:bps?|basis points?)\\b", "i").test(text);
}

for (const [day, count] of [["2026-10-15", 0], ["2026-11-06", 13], ["2026-12-30", 22]]) {
  test("Package 2: mapped holdings and fallback rows at " + day, () => {
    const bdc = at(day);
    assert.equal(bdc.eligible.length, count);
    const future = [...filingDates.keys()].filter((id) => filingDates.get(id) > day).sort();
    const mapped = (ids) => ids.filter((id) => filingDates.has(id));
    const expected = strictRegressions ? [] : future;
    assert.deepEqual({ model: mapped(bdc.fallback), rendered: mapped(bdc.renderedFallback) },
                     { model: expected, rendered: expected }, "RW-STRICT mapped-" + day);
  });

  test("Package 2: document-dated unmapped holdings at " + day, () => {
    const bdc = at(day);
    const unmapped = (ids) => ids.filter((id) => !filingDates.has(id));
    const expected = unmappedDocuments.filter(([, , filed]) => !strictRegressions || filed <= day)
      .map(([id]) => id);
    assert.deepEqual({ model: unmapped(bdc.fallback), rendered: unmapped(bdc.renderedFallback) },
                     { model: expected, rendered: expected }, "RW-STRICT unmapped-" + day);
  });

  if (day === "2026-12-30") continue;
  test("Package 2: future published cohorts at " + day, () => {
    const bdc = at(day);
    const ranges = [143, 401].filter((bp) => hasRange(bdc.text, bp));
    assert.deepEqual({ cohorts: bdc.cohorts, ranges }, strictRegressions
      ? { cohorts: [], ranges: [] }
      : { cohorts: decemberCohorts, ranges: [143, 401] }, "RW-STRICT cohorts-" + day);
  });

  test("Package 2: future tranche summaries at " + day, () => {
    const bdc = at(day);
    assert.deepEqual({ summaries: bdc.summaries, range32: hasRange(bdc.text, 32) }, strictRegressions
      ? { summaries: [], range32: false }
      : { summaries: q3Summaries, range32: true }, "RW-STRICT summaries-" + day);
  });

  test("Package 2: future credit agreement at " + day, () => {
    assert.equal(decemberAgreement.test(at(day).text), !strictRegressions, "RW-STRICT agreement-" + day);
  });
}

test("Package 2: late snapshot still displays valid summaries and credit context", () => {
  const bdc = at("2026-12-30");
  assert.deepEqual(bdc.cohorts, decemberCohorts);
  assert.deepEqual(bdc.summaries, q3Summaries);
  for (const bp of [32, 143, 401]) assert.ok(hasRange(bdc.text, bp));
  assert.match(bdc.text, decemberAgreement);
});

const irenHeading = /Who Can Call on IREN Limited\?/;
const irenOnly = /\bIREN\b|Hardware 3|IE US Development Holdings 3|CSC Delaware Trust|Exhibit 10\.(?:38|54)/i;
function supportPanel(groupId, entry) {
  const data = loadLiveData();
  const synthetic = groupId === "test_acme";
  if (synthetic) {
    data.entityRelationships.groups.push({
      groupId, displayName: "Acme Compute Holdings", authority: "test_fixture", memberEntityIds: ["ent-acme-parent"],
    });
    data.entityRelationships.entities.push({
      entityId: "ent-acme-parent", legalName: "Acme Holdings Ltd.", entityType: "corporation", jurisdiction: "US-DE",
    });
  }
  return withFakeDom(({ body }) => {
    const params = { tab: entry === "direct" ? "support" : "structure" };
    const dossierConfig = synthetic ? {
      tabs: [{ id: "structure", label: "Structure" }, { id: "support", label: "Support" }],
    } : undefined;
    const view = renderIssuerDossierView(groupId, data, { loaded: makeAllLoadedFlags(), dossierConfig, params });
    body.appendChild(view);
    const panel = view.querySelector(".issuer-panel-host");
    const tab = view.querySelector('[data-tab-id="support"]');
    if (synthetic) assert.match(view.textContent, /Acme Compute Holdings/);
    if (entry === "click") {
      assert.doesNotMatch(panel.textContent, irenOnly);
      tab.click();
    }
    assert.equal(tab.getAttribute("aria-selected"), "true");
    const text = panel.textContent.trim();
    assert.ok(text.length > 10, "a placeholder cannot demonstrate issuer isolation");
    return text;
  });
}

test("Package 2: genuine IREN support remains accessible", () => {
  assert.match(supportPanel("iren", "direct"), irenHeading);
});
for (const entry of ["click", "direct"]) {
  test("Package 2: synthetic issuer support via " + entry, () => {
    const text = supportPanel("test_acme", entry);
    if (strictRegressions) {
      assert.equal(irenOnly.test(text), false, "RW-STRICT support-" + entry);
      assert.match(text, /\bAcme\b/i);
      assert.match(text, /support|guarantee|recourse/i);
      assert.doesNotMatch(text, /\berror\b|failed to load/i);
    } else {
      assert.match(text, irenHeading);
    }
  });
}
