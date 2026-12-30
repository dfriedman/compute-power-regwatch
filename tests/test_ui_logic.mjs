import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseFixedCouponRange, extractBackstopTag } from "../js/credit_tape.js";
import {
  matchesAgencyOrMarket,
  matchesMarket,
  matchesCreditMarket,
  filterEvents,
  filterDeadlines,
  extractKeyFigures,
  extractCompactLead,
} from "../js/filters.js";
import { selectTopSignals, extractSignalStat, selectWeeklyDigest } from "../js/briefing.js";
import { deriveDynamicDocketStatus } from "../js/render.js";
import { resolveShareUrl, buildShareLinks } from "../js/share.js";
import {
  encodeWatchlistParam,
  decodeWatchlistParam,
  matchesWatchlistEvent,
  matchesWatchlistDeadline,
} from "../js/watchlist.js";
import { buildMultiDeadlineIcsContent } from "../js/ics.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "data");

const creditDeals = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "credit_deals.json"), "utf8")).deals;
const events = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "events.json"), "utf8")).events;
const dockets = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "dockets.json"), "utf8")).dockets;
const docketsById = new Map(dockets.map((d) => [d.id, d]));
const deadlines = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "deadlines.json"), "utf8")).deadlines;
const schema = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "schema.json"), "utf8"));

test("parseFixedCouponRange includes 0.00% & 0.50% converts and excludes SOFR/effective rates", () => {
  // 1. Pinned synthetic edge-case check (0.00% convert, 9.875% fixed, SOFR/eff. exclusions)
  const synthRange = parseFixedCouponRange([
    { benchmark: "fixed", coupon_rate_pct: 0.0, couponOrSpread: "0.00% Convertible" },
    { benchmark: "fixed", coupon_rate_pct: 9.875, couponOrSpread: "9.875% Fixed (99.5% OID)" },
    { benchmark: "term_sofr", coupon_rate_pct: null, couponOrSpread: "Term SOFR + 5.50%" },
  ]);
  assert.equal(synthRange, "0.00% – 9.88%", `Unexpected synthetic fixed coupon range: ${synthRange}`);

  // 2. Live tape: independently compute min/max across fixed/mixed numeric coupons
  const liveFixed = creditDeals
    .filter((d) => (d.benchmark === "fixed" || d.benchmark === "mixed_fixed_floating") && typeof d.coupon_rate_pct === "number")
    .map((d) => d.coupon_rate_pct);
  const expectedLive = `${Math.min(...liveFixed).toFixed(2)}% – ${Math.max(...liveFixed).toFixed(2)}%`;
  const fullRange = parseFixedCouponRange(creditDeals);
  assert.equal(fullRange, expectedLive, `Unexpected live tape fixed coupon range: ${fullRange}`);

  const irmDeals = creditDeals.filter((d) => d.ticker === "IRM");
  const irmRange = parseFixedCouponRange(irmDeals);
  assert.equal(irmRange, "6.25% – 6.30%", `Iron Mountain range must exclude EURIBOR+2.50%, SOFR+3.00%, and 6.9% eff.: got ${irmRange}`);

  // Floating-only deals return null
  const floatingOnly = creditDeals.filter((d) => d.benchmark === "term_sofr" || d.benchmark === "daily_compounded_sofr");
  assert.equal(parseFixedCouponRange(floatingOnly), null);
});

test("extractBackstopTag has zero HY/IG or Secured/Unsecured contradictions across all 30 deals", () => {
  for (const d of creditDeals) {
    const tag = extractBackstopTag(d);
    assert.ok(tag && tag.label && !tag.label.includes("undefined"), `Invalid backstop tag on ${d.id}: ${JSON.stringify(tag)}`);

    if (d.ticker === "IRM") {
      assert.equal(tag.label, "HY REIT", `Iron Mountain (${d.id}) must never be tagged Corporate IG`);
    }
    if (d.instrument_type === "convertible" && d.collateralType === "Corporate / Unsecured") {
      assert.equal(tag.label, "Unsecured Convertible", `Unsecured convertible (${d.id}) had contradictory tag: ${tag.label}`);
    }
    if (d.id === "deal-2026-10-22-nbis-gpu-term-loan") {
      assert.equal(tag.label, "Corporate Secured", `Nebius $3.5B bridge must be Corporate Secured, not GPU-Backed SPV`);
    }
  }
});

test("matchesAgencyOrMarket includes ERCOT secondary-news items tagged agency='Other'", () => {
  const ercotMatches = events.filter(
    (ev) => ev.reviewStatus !== "rejected" && matchesAgencyOrMarket(ev, "ERCOT")
  );
  const ercotSearchPlusAgency = filterEvents(
    events.filter((ev) => ev.reviewStatus !== "rejected"),
    docketsById,
    { sector: "all", agency: "ERCOT", impact: "all", query: "ERCOT", regions: [], days: "all", primaryOnly: false },
    schema
  );
  const otherNewsMatched = ercotSearchPlusAgency.filter((ev) => ev.agency === "Other");
  assert.ok(ercotMatches.length >= 5, `Expected >= 5 ERCOT matches, got ${ercotMatches.length}`);
  assert.ok(ercotSearchPlusAgency.length >= 5, `Expected >= 5 ERCOT search+agency matches, got ${ercotSearchPlusAgency.length}`);
  assert.ok(otherNewsMatched.length >= 1, "ERCOT agency filter should include ERCOT news items tagged agency='Other'");
});

test("selectTopSignals deduplicates by docketId so newest amendment gets upcoming deadline", () => {
  const syntheticEvents = [
    {
      id: "evt-nov16-orig",
      title: "PJM TOs File Original Cost Allocation (ER27-520)",
      agency: "FERC",
      publishedDate: "2026-11-16",
      docketId: "ferc-er27-520-pjm-tos-cost-allocation",
      impact: "high",
      relevanceScore: 95,
      sourceUrl: "https://www.federalregister.gov/documents/2026/11/23/2026-23765/combined-notice-of-filings-1",
    },
    {
      id: "evt-dec04-amend",
      title: "PJM TOs File Dec 4 Amendment (ER27-520-001)",
      agency: "FERC",
      publishedDate: "2026-12-04",
      docketId: "ferc-er27-520-pjm-tos-cost-allocation",
      impact: "high",
      relevanceScore: 95,
      sourceUrl: "https://www.federalregister.gov/documents/2026/12/09/2026-24951/combined-notice-of-filings-1",
    },
  ];
  const syntheticDeadlines = [
    {
      id: "dl-dec28",
      title: "FERC ER27-520-001 Amendment Comment Deadline",
      date: "2026-12-28",
      status: "upcoming",
      docketId: "ferc-er27-520-pjm-tos-cost-allocation",
    },
  ];
  const picked = selectTopSignals(syntheticEvents, syntheticDeadlines, schema, "2026-12-22");
  assert.equal(picked.length, 1);
  assert.equal(picked[0].ev.id, "evt-dec04-amend", "Dec 28 deadline must pair with Dec 4 amendment, not Nov 16 filing");

  const stat = extractSignalStat(picked[0].ev, picked[0].linkedDl, "2026-12-22");
  assert.equal(stat.stat, "Dec 28");
  assert.equal(stat.unit, "amendment comments due");

  // Also verify live dataset produces 3 valid Top Signals with no undefined text
  const livePicked = selectTopSignals(events, deadlines, schema, "2026-12-22");
  assert.equal(livePicked.length, 3);
  for (const item of livePicked) {
    const s = extractSignalStat(item.ev, item.linkedDl, "2026-12-22");
    assert.ok(s.stat && !String(s.stat).includes("undefined"));
    assert.ok(s.unit && !String(s.unit).includes("undefined"));
  }
});

test("deriveDynamicDocketStatus automatically expires past-dated status clauses", () => {
  assert.equal(
    deriveDynamicDocketStatus("Comments Due Dec 17, 2026", "2026-12-22"),
    "Comments Closed Dec 17, 2026"
  );
  assert.equal(
    deriveDynamicDocketStatus("Answers & Comments Due Dec 21, 2026", "2026-12-22"),
    "Answers & Comments Closed Dec 21, 2026"
  );
  assert.equal(
    deriveDynamicDocketStatus("Results Due Dec 22, 2026", "2026-12-23"),
    "Results Date Passed (Dec 22, 2026)"
  );
  // Future dates stay untouched
  assert.equal(
    deriveDynamicDocketStatus("Comments Due Jan 15, 2027", "2026-12-22"),
    "Comments Due Jan 15, 2027"
  );
  // Effective dates flip once on or past date
  assert.equal(
    deriveDynamicDocketStatus("Effective Dec 11, 2026", "2026-12-22"),
    "In Effect (since Dec 11, 2026)"
  );
});

test("resolveShareUrl and buildShareLinks generate valid zero-SDK social intent URLs", () => {
  const base = "https://dfriedman.github.io/compute-power-regwatch/#feed";
  assert.equal(
    resolveShareUrl("reports/ai-credit-ledgers.html", base),
    "https://dfriedman.github.io/compute-power-regwatch/reports/ai-credit-ledgers.html"
  );
  assert.equal(
    resolveShareUrl("#feed/ev-2026-ercot", base),
    "https://dfriedman.github.io/compute-power-regwatch/#feed/ev-2026-ercot"
  );

  const links = buildShareLinks(
    {
      url: "reports/ai-credit-ledgers.html",
      title: "Opening the Ledgers Behind the AI Credit Buildout",
      text: "Testing Josh Wolfe's AI credit framework against NAIC Schedule D filings and BDC 10-Qs.",
    },
    base
  );
  assert.ok(links.x.startsWith("https://x.com/intent/tweet?"));
  assert.ok(links.x.includes("via=friedmandave"));
  assert.ok(links.x.includes(encodeURIComponent("reports/ai-credit-ledgers.html")));
  assert.ok(links.linkedin.startsWith("https://www.linkedin.com/sharing/share-offsite/?url="));
  assert.ok(links.bluesky.startsWith("https://bsky.app/intent/compose?text="));
  assert.ok(links.email.startsWith("mailto:?subject="));
  for (const [k, v] of Object.entries(links)) {
    assert.ok(v && !String(v).includes("undefined"), `Share link ${k} must not contain undefined: ${v}`);
  }
});

test("extractKeyFigures and extractCompactLead pull concise scannable metrics and 1-sentence leads", () => {
  const ev = {
    title: "LPSC Approves Entergy $16B Meta Data-Center Plan",
    whyItMatters: "LPSC voted 4-1 on Dec 16 in U-37882 to approve $16 billion of generation and transmission for 150 MW+ hyperscale loads.",
    summary: "First full sentence with details. Second sentence that should stay hidden in compact mode.",
  };
  const chips = extractKeyFigures(ev, 3);
  assert.ok(chips.length >= 2 && chips.length <= 3, `Expected 2-3 chips, got ${JSON.stringify(chips)}`);
  assert.ok(chips.some((c) => c.includes("$16B")), `Expected $16B chip in ${JSON.stringify(chips)}`);
  assert.ok(chips.some((c) => c.includes("150 MW")), `Expected 150 MW chip in ${JSON.stringify(chips)}`);

  // Explicit keyFigures takes priority
  const explicit = extractKeyFigures({ ...ev, keyFigures: ["$50k/MW", "75 MW+", "Apr 9, 2027"] }, 3);
  assert.deepEqual(explicit, ["$50k/MW", "75 MW+", "Apr 9, 2027"]);

  const lead = extractCompactLead("Dominion Virginia requires $1.5M/MVA collateral on new high-load ESAs. Additional legal commentary follows here.", 120);
  assert.equal(lead, "Dominion Virginia requires $1.5M/MVA collateral on new high-load ESAs.");
});

test("selectWeeklyDigest picks 4 distinct recent filings excluded from Top 3 Signals", () => {
  const top = selectTopSignals(events, deadlines, schema, "2026-12-23");
  const topIds = new Set(top.map((t) => t.ev.id));
  const digest = selectWeeklyDigest(events, topIds, "2026-12-23", 4);
  assert.equal(digest.length, 4, `Expected 4 weekly digest items, got ${digest.length}`);
  for (const ev of digest) {
    assert.ok(!topIds.has(ev.id), `Weekly digest must not duplicate Top Signal ${ev.id}`);
    assert.ok(ev.title && !ev.title.includes("undefined"));
  }
});

test("matchesMarket & filterDeadlines enforce Pattern B + Option 2A (Bridge-inclusive vs Direct-only)", () => {
  const powerDirect = { id: "p1", sector: "power", crossMarket: false };
  const powerBridge = { id: "pb1", sector: "power", crossMarket: true };
  const computeDirect = { id: "c1", sector: "compute", crossMarket: false };
  const computeBridge = { id: "cb1", sector: "compute", crossMarket: true };

  // Compute hub default (Bridge-inclusive) includes compute + cross-market power Bridge, excludes pure Power
  assert.equal(matchesMarket(computeDirect, "compute", { includeBridge: true }), true);
  assert.equal(matchesMarket(computeBridge, "compute", { includeBridge: true }), true);
  assert.equal(matchesMarket(powerBridge, "compute", { includeBridge: true }), true);
  assert.equal(matchesMarket(powerDirect, "compute", { includeBridge: true }), false);

  // Asymmetric Bridge rule: Power Markets stays strictly Power (never leaks Compute filings like BIS/NYMEX)
  assert.equal(matchesMarket(powerDirect, "power", { includeBridge: true }), true);
  assert.equal(matchesMarket(powerBridge, "power", { includeBridge: true }), true);
  assert.equal(matchesMarket(computeDirect, "power", { includeBridge: true }), false);
  assert.equal(matchesMarket(computeBridge, "power", { includeBridge: true }), false);

  // Direct Compute only excludes Bridge power items
  assert.equal(matchesMarket(computeDirect, "compute", { includeBridge: false }), true);
  assert.equal(matchesMarket(powerBridge, "compute", { includeBridge: false }), false);

  // Bridge-only mode matches only crossMarket === true
  assert.equal(matchesMarket(powerBridge, "compute", { bridgeOnly: true }), true);
  assert.equal(matchesMarket(computeDirect, "compute", { bridgeOnly: true }), false);

  // Multi-tag markets array (research.json & exposureMatrix)
  const reportComputeOnly = { id: "r3", markets: ["compute"] };
  const reportBridge = { id: "r1", markets: ["compute", "power"] };
  assert.equal(matchesMarket(reportComputeOnly, "compute", { includeBridge: false }), true);
  assert.equal(matchesMarket(reportBridge, "compute", { includeBridge: false }), false);
  assert.equal(matchesMarket(reportBridge, "compute", { includeBridge: true }), true);
  assert.equal(matchesMarket(reportComputeOnly, "power", { includeBridge: true }), false);

  // Live datasets: Compute+Bridge Wire > Direct Compute Wire; Bridge-only Deadlines works
  const activeEvents = events.filter((e) => e.reviewStatus !== "rejected");
  const computeWithBridge = activeEvents.filter((e) => matchesMarket(e, "compute", { includeBridge: true }));
  const computeStrict = activeEvents.filter((e) => matchesMarket(e, "compute", { includeBridge: false }));
  assert.ok(computeWithBridge.length > computeStrict.length, `Expected Bridge-inclusive Compute (${computeWithBridge.length}) > Direct Compute (${computeStrict.length})`);
  assert.ok(computeStrict.length >= 10, `Expected >= 10 Direct Compute events, got ${computeStrict.length}`);

  const bridgeDeadlines = filterDeadlines(
    deadlines.filter((d) => d.reviewStatus !== "rejected"),
    { market: "power", sector: "bridge", agency: "all", query: "", regions: [], primaryOnly: false },
    schema,
    docketsById
  );
  assert.ok(bridgeDeadlines.length >= 15 && bridgeDeadlines.length < deadlines.length, `Expected filtered Bridge deadlines, got ${bridgeDeadlines.length}/${deadlines.length}`);

  // matchesCreditMarket isolates pure GPU/Neocloud deals on Compute vs powered-shell/REIT Bridge on both
  const crwvDeal = creditDeals.find((d) => d.issuerCategory === "Neocloud");
  const reitDeal = creditDeals.find((d) => d.issuerCategory === "DC REIT");
  assert.ok(crwvDeal && reitDeal, "Expected both Neocloud and DC REIT deals in credit_deals.json");
  assert.equal(matchesCreditMarket(crwvDeal, "compute", { includeBridge: false }), true);
  assert.equal(matchesCreditMarket(crwvDeal, "power", { includeBridge: true }), false);
  assert.equal(matchesCreditMarket(reitDeal, "power", { includeBridge: true }), true);
  assert.equal(matchesCreditMarket(reitDeal, "compute", { includeBridge: true }), true);
  assert.equal(matchesCreditMarket(reitDeal, "compute", { includeBridge: false }), false);
});

test("watchlist encode/decode, matching, and multi-deadline RFC 5545 .ics generation work cleanly", () => {
  const wl = {
    dockets: ["va-scc-pur-2025-00058-dominion-gs5", "cftc-nymex-silicon-data-gpu-futures"],
    tariffs: ["puct-58481-ercot-large-load-sb6"],
    issuers: ["CRWV"],
  };
  const encoded = encodeWatchlistParam(wl);
  const decoded = decodeWatchlistParam(encoded);
  assert.deepEqual(decoded, wl, `Round-trip watchlist encoding failed: ${encoded}`);

  const matchedEvs = events.filter((e) => e.reviewStatus !== "rejected" && matchesWatchlistEvent(e, docketsById, wl));
  const matchedDls = deadlines.filter((d) => d.reviewStatus !== "rejected" && matchesWatchlistDeadline(d, docketsById, wl));
  assert.ok(matchedEvs.length >= 4, `Expected >= 4 watched events, got ${matchedEvs.length}`);
  assert.ok(matchedDls.length >= 2, `Expected >= 2 watched deadlines, got ${matchedDls.length}`);

  const ics = buildMultiDeadlineIcsContent(matchedDls.slice(0, 3), "Test Watchlist");
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.includes("X-WR-CALNAME:Test Watchlist\r\n"));
  const veventCount = (ics.match(/BEGIN:VEVENT\r\n/g) || []).length;
  assert.equal(veventCount, Math.min(3, matchedDls.length), `Expected ${Math.min(3, matchedDls.length)} VEVENT blocks, got ${veventCount}`);
  assert.ok(ics.trimEnd().endsWith("END:VCALENDAR"));
});
