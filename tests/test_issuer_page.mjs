import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ISSUER_TABS,
  buildIssuerDossierModel,
  classifyStressSignalTier,
  deriveStructureDiagramModel,
  getIssuerDisplayConfig,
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
  assert.ok(
    model.stressSignalTiers.marketContext.some((s) => s.id === "sig-cat-dl-2027-01-08-cftc-nymex-review-ends"),
    "CFTC NYMEX catalyst must live in broader market context tier"
  );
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
});

test("QA #1: Synthetic changed commitment, pricing, and maturity fixtures propagate dynamically to SVG and Financing Tape", () => {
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
    assert.equal(svgText.includes("$2.60B"), false, "Old hardcoded $2.60B must not persist");
  });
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
    assert.ok(tenantCallout.textContent.includes("Galaxy Digital Inc. (Helios Data Centers II LLC)"));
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

test("Phase 3.1: js/issuer_page_ui.js enforces strict XSS safety and Option A badge policy", () => {
  const rawSrc = fs.readFileSync(path.join(ROOT_DIR, "js", "issuer_page_ui.js"), "utf8");
  const codeOnly = rawSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.equal(/\binnerHTML\b/.test(codeOnly), false, "js/issuer_page_ui.js must never use innerHTML");
  assert.equal(/\bouterHTML\b/.test(codeOnly), false, "js/issuer_page_ui.js must never use outerHTML");
  assert.equal(/\binsertAdjacentHTML\b/.test(codeOnly), false, "js/issuer_page_ui.js must never use insertAdjacentHTML");
  assert.equal(/\beval\s*\(/.test(codeOnly), false, "js/issuer_page_ui.js must never use eval()");
  assert.equal(/\bUnreviewed\b/.test(codeOnly), false, "Public UI must not emit 'Unreviewed' human-verification badges");
});
