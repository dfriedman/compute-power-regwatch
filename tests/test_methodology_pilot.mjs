/**
 * Cross-view, destination-verification, visible-row, export-citation, Active-or-Held
 * live publication, and deliberate-corruption tests for the `coupon_gap_v1` pilot.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildMethodologyEvidenceHref,
  buildMethodologyExportCsv,
  buildMethodologyExportObject,
  renderMethodologySurface,
  validateMethodologyResult,
  verifyMethodologyEvidenceState,
  verifyVisibleMethodologyRows,
} from "../js/methodology_render.js";
import { buildCsv } from "../js/csv.js";
import { buildSignalActionLinks } from "../js/stress_radar.js";
import { runGlobalSearch } from "../js/global_search.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const DATA_DIR = path.join(ROOT, "data");
const FIXTURE_PATH = path.join(ROOT, "tests", "fixtures", "coupon_gap_v1_2026_12_27.json");

const SUBJECT_ID = "deal-2026-07-28-glxy-helios-ii-3507m";
const PEER_BEACON_ID = "deal-2026-06-10-hut-beacon-point-4250m";
const PEER_RIVER_ID = "deal-2026-05-01-hut-river-bend-3250m";
const EXPECTED_IDS = [SUBJECT_ID, PEER_BEACON_ID, PEER_RIVER_ID];

function loadJson(file) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), "utf8"));
}

function loadFixture() {
  return JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8"));
}

function parseCsvRows(csvText) {
  const clean = String(csvText || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      continue;
    } else if (ch === "\n") {
      row.push(field);
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length) {
    row.push(field);
    if (row.some((cell) => cell !== "")) rows.push(row);
  }
  const [headers, ...dataRows] = rows;
  return dataRows.map((r) => Object.fromEntries(headers.map((h, idx) => [h, r[idx] ?? ""])));
}

/**
 * Independently classify live `credit_deals.json` into expected Active vs. Held state.
 */
function deriveExpectedLiveState(dealsDoc) {
  const cutoff = String((dealsDoc && dealsDoc.lastUpdated) || "").trim();
  if (!cutoff) return { expectedState: "held", holdCode: "missing_snapshot", cutoff: "" };
  const deals = Array.isArray(dealsDoc.deals) ? dealsDoc.deals : [];
  const byId = new Map();
  for (const rid of EXPECTED_IDS) {
    const hits = deals.filter((d) => d && d.id === rid);
    if (hits.length === 0) return { expectedState: "held", holdCode: "missing_record", cutoff };
    if (hits.length > 1) return { expectedState: "held", holdCode: "duplicate_record", cutoff };
    const d = hits[0];
    if (typeof d.coupon_rate_pct !== "number" || !Number.isFinite(d.coupon_rate_pct)) {
      return { expectedState: "held", holdCode: "missing_coupon", cutoff };
    }
    if (!d.maturityDate) return { expectedState: "held", holdCode: "missing_metadata", cutoff };
    if (!d.date || !d.sourceUrl) return { expectedState: "held", holdCode: "missing_evidence", cutoff };
    if (!d.issue_date) return { expectedState: "held", holdCode: "missing_issue_date", cutoff };
    byId.set(rid, d);
  }
  return { expectedState: "active", holdCode: "", cutoff, byId };
}

/**
 * Build a complete fixture-backed active signal + radar + deals snapshot so fixture tests
 * never depend on whether the live tape is currently Active or Held.
 */
function buildFixtureActiveBundle() {
  const fx = loadFixture();
  const byId = new Map(fx.deals.map((d) => [d.id, d]));
  const subj = byId.get(SUBJECT_ID);
  const p1 = byId.get(PEER_BEACON_ID);
  const p2 = byId.get(PEER_RIVER_ID);
  const mres = {
    status: "ok",
    ruleId: "coupon_gap_v1",
    ruleVersion: "1.0.0",
    exportSchemaVersion: "2.0",
    snapshot: fx.reviewedSnapshot,
    measure: "coupon_gap",
    selectionMode: "fixed_historical_illustration",
    basis: "subject minus unweighted peer mean",
    unit: "bp",
    value: 371.45,
    displayRoundedBp: 371,
    subjectCouponPct: subj.coupon_rate_pct,
    peerMeanPct: 6.1605,
    subjectId: SUBJECT_ID,
    peerIds: [PEER_BEACON_ID, PEER_RIVER_ID],
    observationIds: EXPECTED_IDS,
    subject: {
      id: subj.id,
      ticker: subj.ticker,
      name: "Galaxy Helios II",
      compactName: "Galaxy Helios II",
      issuer: subj.issuer,
      amountUsdM: subj.amountUsdM,
      couponPct: subj.coupon_rate_pct,
      issuePrice: subj.issue_price,
      issueDate: subj.issue_date,
      filingDate: subj.date,
      date: subj.date,
      maturityDate: subj.maturityDate,
      maturityYm: subj.maturityDate.slice(0, 7),
      maturityYear: subj.maturityDate.slice(0, 4),
      formType: subj.formType,
      accessionNumber: subj.accessionNumber,
      sourceUrl: subj.sourceUrl,
    },
    peers: [
      {
        id: p1.id,
        ticker: p1.ticker,
        name: "Hut 8 Beacon Point",
        compactName: "Beacon Point",
        issuer: p1.issuer,
        amountUsdM: p1.amountUsdM,
        couponPct: p1.coupon_rate_pct,
        issuePrice: p1.issue_price,
        issueDate: p1.issue_date,
        filingDate: p1.date,
        date: p1.date,
        maturityDate: p1.maturityDate,
        maturityYm: p1.maturityDate.slice(0, 7),
        maturityYear: p1.maturityDate.slice(0, 4),
        formType: p1.formType,
        accessionNumber: p1.accessionNumber,
        sourceUrl: p1.sourceUrl,
        gapBpExact: 374.6,
        gapBpRounded: 375,
      },
      {
        id: p2.id,
        ticker: p2.ticker,
        name: "Hut 8 River Bend",
        compactName: "River Bend",
        issuer: p2.issuer,
        amountUsdM: p2.amountUsdM,
        couponPct: p2.coupon_rate_pct,
        issuePrice: p2.issue_price,
        issueDate: p2.issue_date,
        filingDate: p2.date,
        date: p2.date,
        maturityDate: p2.maturityDate,
        maturityYm: p2.maturityDate.slice(0, 7),
        maturityYear: p2.maturityDate.slice(0, 4),
        formType: p2.formType,
        accessionNumber: p2.accessionNumber,
        sourceUrl: p2.sourceUrl,
        gapBpExact: 368.3,
        gapBpRounded: 368,
      },
    ],
    individualGaps: [
      { peerId: p1.id, peerName: "Hut 8 Beacon Point", peerCompactName: "Beacon Point", peerTicker: p1.ticker, peerCouponPct: p1.coupon_rate_pct, gapBpExact: 374.6, gapBpRounded: 375 },
      { peerId: p2.id, peerName: "Hut 8 River Bend", peerCompactName: "River Bend", peerTicker: p2.ticker, peerCouponPct: p2.coupon_rate_pct, gapBpExact: 368.3, gapBpRounded: 368 },
    ],
    shortLabel: "Galaxy vs. two Hut 8 issues",
    fullLabel: "Galaxy Helios II vs. Hut 8 Beacon Point and Hut 8 River Bend",
    maturitiesDiffer: true,
    issueDatesDiffer: true,
    filingDatesDiffer: true,
    samePeerSponsor: true,
    applicableDates: { [subj.id]: subj.date, [p1.id]: p1.date, [p2.id]: p2.date },
    applicableDatesBasis: "filing_date_deprecated",
    applicableIssueDates: { [subj.id]: subj.issue_date, [p1.id]: p1.issue_date, [p2.id]: p2.issue_date },
    applicableFilingDates: { [subj.id]: subj.date, [p1.id]: p1.date, [p2.id]: p2.date },
    evidenceLinks: [
      { id: subj.id, role: "subject", name: "Galaxy Helios II", ticker: subj.ticker, couponPct: subj.coupon_rate_pct, issueDate: subj.issue_date, filingDate: subj.date, date: subj.date, maturityDate: subj.maturityDate, formType: subj.formType, accessionNumber: subj.accessionNumber, sourceUrl: subj.sourceUrl },
      { id: p1.id, role: "peer", name: "Hut 8 Beacon Point", ticker: p1.ticker, couponPct: p1.coupon_rate_pct, issueDate: p1.issue_date, filingDate: p1.date, date: p1.date, maturityDate: p1.maturityDate, formType: p1.formType, accessionNumber: p1.accessionNumber, sourceUrl: p1.sourceUrl },
      { id: p2.id, role: "peer", name: "Hut 8 River Bend", ticker: p2.ticker, couponPct: p2.coupon_rate_pct, issueDate: p2.issue_date, filingDate: p2.date, date: p2.date, maturityDate: p2.maturityDate, formType: p2.formType, accessionNumber: p2.accessionNumber, sourceUrl: p2.sourceUrl },
    ],
    limitations: [
      "Both comparisons use the same peer sponsor.",
      "Galaxy Helios II matures in 2031 and both Hut 8 issues in 2042.",
      "Timing, amortization and credit support also differ, so these transactions cannot establish how much of the gap reflects tenant credit.",
    ],
    limitationText:
      "Both comparisons use the same peer sponsor. Galaxy Helios II matures in 2031 and both Hut 8 issues in 2042. Timing, amortization and credit support also differ, so these transactions cannot establish how much of the gap reflects tenant credit.",
    interpretationReviewStatus: "observation_only",
  };
  mres.evidenceHref = buildMethodologyEvidenceHref(mres);
  const sig = {
    id: "sig-coupon-gap-glxy-hut-v1",
    legacyId: "sig-nonig-tenant-penalty",
    bucket: "pricing_oid",
    bucketLabel: "Pricing & OID",
    severity: "watch",
    issuer: "Galaxy Digital / Hut 8 / CoreWeave",
    ticker: "GLXY / HUT",
    headline: renderMethodologySurface(mres, "card_headline"),
    metric: renderMethodologySurface(mres, "card_metric"),
    detail: renderMethodologySurface(mres, "card_detail"),
    targetMode: "credit",
    methodologyResult: mres,
    targetRef: { kind: "credit_deals", dealIds: EXPECTED_IDS, subjectId: SUBJECT_ID, ruleId: "coupon_gap_v1", label: "Inspect 3 source filings" },
    sourceLabel: "SEC 8-K (GLXY Helios II)",
    sourceUrl: subj.sourceUrl,
  };
  const dealsDoc = { lastUpdated: fx.reviewedSnapshot, deals: fx.deals };
  const sr = { signals: [sig], heldMetrics: [] };
  return collectConsumerSnapshot(dealsDoc, sr);
}

function collectConsumerSnapshot(dealsDoc, sr) {
  const cutoff = String(dealsDoc.lastUpdated || "").trim();
  const sig = sr.signals.find((s) => s.id === "sig-coupon-gap-glxy-hut-v1");
  assert.ok(sig && sig.methodologyResult, "Active coupon_gap_v1 signal missing");
  const mres = sig.methodologyResult;
  assert.equal(mres.snapshot, cutoff, "Published methodologyResult.snapshot must equal tape cutoff");

  const searchData = {
    events: [],
    dockets: [],
    deadlines: [],
    creditDeals: dealsDoc,
    bdcPrivateCredit: { positions: [] },
    insurerScheduleD: { holdings: [] },
    dcLoansComps: { issuers: [] },
    stressRadar: sr,
    research: { reports: [] },
    briefs: { briefs: [] },
    sources: { sources: [] },
  };
  const searchResult = runGlobalSearch("GLXY", searchData);
  const stressGroup = (searchResult.groups || []).find((g) => g.id === "stress");
  const searchItem = (stressGroup?.samples || []).find((it) => it.href.includes("sig-coupon-gap-glxy-hut-v1"));

  const card = {
    headline: renderMethodologySurface(mres, "card_headline"),
    metric: renderMethodologySurface(mres, "card_metric"),
    detail: renderMethodologySurface(mres, "card_detail"),
  };
  assert.equal(card.headline, sig.headline, "JS card_headline must match Python-generated stress_radar.json");
  assert.equal(card.metric, sig.metric, "JS card_metric must match Python-generated stress_radar.json");
  assert.equal(card.detail, sig.detail, "JS card_detail must match Python-generated stress_radar.json");

  const links = buildSignalActionLinks(sig);
  const evidenceHref = links[0]?.href || "";
  const exportObj = buildMethodologyExportObject(mres);
  const { headers, rows } = buildMethodologyExportCsv(mres);
  const csvText = buildCsv(headers, rows);
  const sourceById = new Map((dealsDoc.deals || []).map((d) => [d.id, d]));

  return {
    dealsDoc,
    sr,
    sig,
    mres,
    sourceById,
    searchItem,
    card,
    evidenceHref,
    exportObj,
    csvText,
    expectedSnapshot: cutoff,
    expectedIds: EXPECTED_IDS,
    expectedSubjectId: SUBJECT_ID,
  };
}

function assertValidConsumers(snapshot) {
  const { searchItem, card, evidenceHref, exportObj, csvText, sourceById, expectedSnapshot, expectedIds, expectedSubjectId } = snapshot;

  // 1. Search result
  assert.ok(searchItem, "Search result for coupon_gap_v1 missing");
  assert.match(searchItem.title, /Galaxy vs\. two Hut 8 issues · 371 bp coupon gap/);
  assert.ok(!/tenant penalty/i.test(searchItem.title), "Search title must not claim tenant penalty");

  // 2. Stress Radar card
  assert.ok(card, "Stress Radar card missing");
  assert.equal(card.headline, "Galaxy Helios II vs. Hut 8 Beacon Point and Hut 8 River Bend · 371 bp coupon gap");
  assert.equal(card.metric, "371.45 bp coupon gap (9.875% vs. 6.1605% peer mean)");
  assert.ok(card.detail.includes("375 bp against Beacon Point and 368 bp against River Bend"), "Card detail missing individual gaps");
  assert.ok(card.detail.includes("Both comparisons use the same peer sponsor."), "Card detail missing same-sponsor note");
  assert.ok(card.detail.includes("2031") && card.detail.includes("2042"), "Card detail missing maturity years");
  assert.ok(card.detail.includes("cannot establish how much of the gap reflects tenant credit"), "Card detail missing causal limitation");
  assert.ok(!/tenant penalty/i.test(card.headline + " " + card.detail), "Card text must not claim tenant penalty");

  // 3. Evidence URL
  const qIdx = evidenceHref.indexOf("?");
  assert.ok(qIdx >= 0, "Evidence URL missing query string");
  const params = new URLSearchParams(evidenceHref.slice(qIdx + 1));
  assert.equal(params.get("mode"), "credit");
  assert.equal(params.get("rule"), "coupon_gap_v1");
  assert.equal(params.get("ver"), "1.0.0");
  assert.equal(params.get("snap"), expectedSnapshot);
  assert.equal(params.get("subject"), expectedSubjectId);
  const urlIds = (params.get("ids") || "").split(",").filter(Boolean);
  assert.deepEqual(urlIds, expectedIds, "Evidence URL IDs must match exact 3-deal sample");

  // 4. Structured JSON export — per-observation cross-check by ID against source deals
  assert.equal(exportObj.ruleId, "coupon_gap_v1");
  assert.equal(exportObj.ruleVersion, "1.0.0");
  assert.equal(exportObj.exportSchemaVersion, "2.0");
  assert.equal(exportObj.snapshot, expectedSnapshot);
  assert.equal(exportObj.unit, "bp");
  assert.equal(exportObj.value, 371.45);
  assert.deepEqual([exportObj.subjectId, ...exportObj.peerIds], expectedIds);
  assert.equal(exportObj.applicableDatesBasis, "filing_date_deprecated");
  assert.deepEqual(exportObj.applicableDates, exportObj.applicableFilingDates);
  assert.ok(Array.isArray(exportObj.observations) && exportObj.observations.length === 3);
  assert.ok(!("premium" in exportObj) && !("penalty" in exportObj), "Export must not expose bare premium/penalty key");

  const jsonSubj = exportObj.observations.find((o) => o.role === "subject");
  const jsonPeers = exportObj.observations.filter((o) => o.role === "peer");
  assert.ok(jsonSubj && jsonPeers.length === 2);
  const jsonRecomputed = Math.round((jsonSubj.couponPct - jsonPeers.reduce((a, p) => a + p.couponPct, 0) / jsonPeers.length) * 100 * 100) / 100;
  assert.equal(jsonRecomputed, exportObj.value, "JSON export must recompute exact value offline");
  for (const obs of exportObj.observations) {
    const src = sourceById.get(obs.id);
    assert.ok(src, `Source deal missing for exported observation ${obs.id}`);
    assert.equal(obs.couponPct, src.coupon_rate_pct, `JSON observation ${obs.id} coupon mismatch`);
    assert.equal(obs.issueDate, src.issue_date, `JSON observation ${obs.id} issueDate mismatch`);
    assert.equal(obs.filingDate, src.date, `JSON observation ${obs.id} filingDate mismatch`);
    assert.equal(obs.maturityDate, src.maturityDate, `JSON observation ${obs.id} maturityDate mismatch`);
    assert.equal(obs.accessionNumber, src.accessionNumber, `JSON observation ${obs.id} accessionNumber mismatch`);
    assert.equal(obs.sourceUrl, src.sourceUrl, `JSON observation ${obs.id} sourceUrl mismatch (crossed citation check)`);
  }

  // 5. Parsed CSV export — offline recomputation + per-observation cross-check by ID against source deals
  const csvRows = parseCsvRows(csvText);
  assert.equal(csvRows.length, 3, "CSV export must have 1 row per observation (3 total)");
  const csvSubj = csvRows.find((r) => r.observationRole === "subject");
  const csvPeers = csvRows.filter((r) => r.observationRole === "peer");
  assert.ok(csvSubj && csvPeers.length === 2);
  const csvRecomputed = Math.round(
    (Number(csvSubj.observationCouponPct) -
      csvPeers.reduce((acc, r) => acc + Number(r.observationCouponPct), 0) / csvPeers.length) *
      100 *
      100
  ) / 100;
  assert.equal(csvRecomputed, 371.45, "CSV export must recompute 371.45 bp directly from observationCouponPct");
  for (const r of csvRows) {
    assert.equal(r.ruleId, "coupon_gap_v1");
    assert.equal(r.exportSchemaVersion, "2.0");
    assert.equal(r.snapshot, expectedSnapshot);
    assert.equal(r.unit, "bp");
    const src = sourceById.get(r.observationId);
    assert.ok(src, `Source deal missing for CSV row ${r.observationId}`);
    assert.equal(Number(r.observationCouponPct), src.coupon_rate_pct, `CSV ${r.observationId} coupon mismatch`);
    assert.equal(r.observationIssueDate, src.issue_date, `CSV ${r.observationId} issueDate mismatch`);
    assert.equal(r.observationFilingDate, src.date, `CSV ${r.observationId} filingDate mismatch`);
    assert.equal(r.observationMaturityDate, src.maturityDate, `CSV ${r.observationId} maturityDate mismatch`);
    assert.equal(r.observationAccessionNumber, src.accessionNumber, `CSV ${r.observationId} accession mismatch`);
    assert.equal(r.observationSourceUrl, src.sourceUrl, `CSV ${r.observationId} sourceUrl mismatch (crossed citation check)`);
  }
}

test("coupon_gap_v1 pilot: pinned historical fixture matches reviewed 371.45 bp and date contracts", () => {
  const fx = loadFixture();
  const subj = fx.deals.find((d) => d.id === SUBJECT_ID);
  const peers = fx.deals.filter((d) => d.id !== SUBJECT_ID);
  const peerMean = peers.reduce((a, p) => a + p.coupon_rate_pct, 0) / peers.length;
  const gapBp = Math.round((subj.coupon_rate_pct - peerMean) * 100 * 100) / 100;
  assert.equal(gapBp, fx.expected.value);
  assert.equal(Math.round(gapBp), fx.expected.displayRoundedBp);
  assert.equal(subj.issue_date, "2026-07-28");
  assert.equal(peers[0].issue_date, "2026-06-09");
  assert.equal(peers[0].date, "2026-06-10");
  assert.equal(peers[1].issue_date, "2026-04-30");
  assert.equal(peers[1].date, "2026-05-01");
});

test("coupon_gap_v1 pilot: live publication reconciles strictly to Active or Held state", () => {
  const dealsDoc = loadJson("credit_deals.json");
  const sr = loadJson("stress_radar.json");
  const exp = deriveExpectedLiveState(dealsDoc);

  const activeSigs = sr.signals.filter(
    (s) => s.id === "sig-coupon-gap-glxy-hut-v1" || s.methodologyResult?.ruleId === "coupon_gap_v1"
  );
  const heldEntries = (sr.heldMetrics || []).filter((h) => h && h.ruleId === "coupon_gap_v1");

  if (exp.expectedState === "active") {
    assert.equal(activeSigs.length, 1, "Expected 1 active coupon_gap_v1 signal on live Active tape");
    assert.equal(heldEntries.length, 0, "Expected 0 heldMetrics for coupon_gap_v1 on live Active tape");
    const snap = collectConsumerSnapshot(dealsDoc, sr);
    assertValidConsumers(snap);
  } else {
    assert.equal(activeSigs.length, 0, "Expected 0 active coupon_gap_v1 signals when live tape requires Hold");
    assert.equal(heldEntries.length, 1, "Expected 1 heldMetrics entry when live tape requires Hold");
    assert.equal(heldEntries[0].holdCode, exp.holdCode);
    assert.ok(String(heldEntries[0].holdReason || "").trim().length > 0);
    // Global search must emit zero active coupon_gap_v1 hits during a hold
    const searchRes = runGlobalSearch("coupon_gap_v1", {
      events: [],
      dockets: [],
      deadlines: [],
      creditDeals: dealsDoc,
      bdcPrivateCredit: { positions: [] },
      insurerScheduleD: { holdings: [] },
      dcLoansComps: { issuers: [] },
      stressRadar: sr,
      research: { reports: [] },
      briefs: { briefs: [] },
      sources: { sources: [] },
    });
    const stressHits = (searchRes.groups || []).find((g) => g.id === "stress")?.samples || [];
    assert.equal(
      stressHits.filter((h) => h.href.includes("sig-coupon-gap-glxy-hut-v1")).length,
      0,
      "Held metric must not appear as an active search hit"
    );
    // Old evidence link must resolve to explicit held state with no verifiedHref
    const oldLinkCheck = verifyMethodologyEvidenceState({
      ruleId: "coupon_gap_v1",
      requestedIds: EXPECTED_IDS,
      requestedSubjectId: SUBJECT_ID,
      deals: dealsDoc.deals,
      stressRadar: sr,
    });
    assert.equal(oldLinkCheck.state, "held");
    assert.equal(oldLinkCheck.verifiedHref, null);
    assert.ok(sr.signals.length >= 20, "Unrelated signals must remain available during a hold");
  }
});

test("coupon_gap_v1 pilot: strict numeric validation rejects null, blank strings, and NaN before conversion", () => {
  const { mres } = buildFixtureActiveBundle();
  for (const field of ["value", "displayRoundedBp", "subjectCouponPct", "peerMeanPct"]) {
    for (const badVal of [null, "", "371.45", undefined, Number.NaN, true]) {
      const broken = structuredClone(mres);
      broken[field] = badVal;
      assert.throws(
        () => validateMethodologyResult(broken),
        /Non-numeric|blank numeric/i,
        `Expected validateMethodologyResult to reject ${field}=${JSON.stringify(badVal)}`
      );
    }
  }
  const badPeer = structuredClone(mres);
  badPeer.peers[0].couponPct = null;
  assert.throws(() => validateMethodologyResult(badPeer), /Non-numeric peer couponPct/i);
});

test("coupon_gap_v1 pilot: destination evidence verifier and visible-row filter guard cover all states", () => {
  const { dealsDoc, sr, mres, expectedIds, expectedSubjectId, expectedSnapshot } = buildFixtureActiveBundle();
  const deals = [...dealsDoc.deals, { id: "deal-2026-12-14-apld-computeco4-notes" }];

  // 1. Valid exact-vintage URL
  const okExact = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds,
    requestedSubjectId: expectedSubjectId,
    requestedVersion: mres.ruleVersion,
    requestedSnapshot: expectedSnapshot,
    deals,
    stressRadar: sr,
  });
  assert.equal(okExact.state, "verified");
  assert.equal(okExact.vintageStatus, "exact_vintage");

  // 1b. Visible-row filter guard: full 3 rows pass; hiding Galaxy Helios II suppresses exact claim
  assert.equal(verifyVisibleMethodologyRows(okExact, dealsDoc.deals).state, "verified");
  const filteredPeersOnly = dealsDoc.deals.filter((d) => d.id !== SUBJECT_ID);
  const hiddenSubj = verifyVisibleMethodologyRows(okExact, filteredPeersOnly);
  assert.equal(hiddenSubj.state, "mismatch");
  assert.equal(hiddenSubj.mismatchCode, "filter_hides_evidence");
  assert.equal(hiddenSubj.reason, "This filter hides Galaxy Helios II. Showing 2 of 3 filings.");
  assert.equal(hiddenSubj.verifiedHref, buildMethodologyEvidenceHref(mres));

  const filteredSingleDeal = dealsDoc.deals.filter((d) => d.id === SUBJECT_ID);
  const hiddenPeers = verifyVisibleMethodologyRows(okExact, filteredSingleDeal);
  assert.equal(hiddenPeers.state, "mismatch");
  assert.equal(hiddenPeers.mismatchCode, "filter_hides_evidence");
  assert.equal(hiddenPeers.reason, "This filter hides Hut 8 Beacon Point and Hut 8 River Bend. Showing 1 of 3 filings.");

  // 2. Valid reordered rows
  assert.equal(
    verifyMethodologyEvidenceState({
      ruleId: "coupon_gap_v1",
      requestedIds: [...expectedIds].reverse(),
      requestedSubjectId: expectedSubjectId,
      requestedVersion: mres.ruleVersion,
      requestedSnapshot: expectedSnapshot,
      deals,
      stressRadar: sr,
    }).state,
    "verified"
  );

  // 3. Valid legacy link without ver/snap -> current_evidence
  const okLegacy = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds,
    requestedSubjectId: expectedSubjectId,
    deals,
    stressRadar: sr,
  });
  assert.equal(okLegacy.state, "verified");
  assert.equal(okLegacy.vintageStatus, "current_evidence");

  // 4. Missing peer
  const missingPeer = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds.slice(0, 2),
    requestedSubjectId: expectedSubjectId,
    deals,
    stressRadar: sr,
  });
  assert.equal(missingPeer.state, "mismatch");
  assert.equal(missingPeer.mismatchCode, "missing_peer");

  // 5. Duplicated peer
  assert.equal(
    verifyMethodologyEvidenceState({
      ruleId: "coupon_gap_v1",
      requestedIds: [expectedIds[0], expectedIds[1], expectedIds[1]],
      requestedSubjectId: expectedSubjectId,
      deals,
      stressRadar: sr,
    }).mismatchCode,
    "duplicate_requested_id"
  );

  // 6. Wrong subject
  assert.equal(
    verifyMethodologyEvidenceState({
      ruleId: "coupon_gap_v1",
      requestedIds: expectedIds,
      requestedSubjectId: expectedIds[1],
      deals,
      stressRadar: sr,
    }).mismatchCode,
    "wrong_subject"
  );

  // 7. Swapped peer
  assert.equal(
    verifyMethodologyEvidenceState({
      ruleId: "coupon_gap_v1",
      requestedIds: [expectedIds[0], expectedIds[1], "deal-2026-12-14-apld-computeco4-notes"],
      requestedSubjectId: expectedSubjectId,
      deals,
      stressRadar: sr,
    }).mismatchCode,
    "swapped_peer"
  );

  // 8. Missing source row in Credit Tape
  const missingRowRes = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds,
    requestedSubjectId: expectedSubjectId,
    deals: deals.filter((d) => d.id !== expectedIds[2]),
    stressRadar: sr,
  });
  assert.equal(missingRowRes.mismatchCode, "missing_source_row");
  assert.equal(missingRowRes.verifiedHref, null);

  // 9. Stale snapshot & stale version
  assert.equal(
    verifyMethodologyEvidenceState({
      ruleId: "coupon_gap_v1",
      requestedIds: expectedIds,
      requestedSubjectId: expectedSubjectId,
      requestedVersion: mres.ruleVersion,
      requestedSnapshot: "2026-12-01",
      deals,
      stressRadar: sr,
    }).mismatchCode,
    "stale_snapshot"
  );
  assert.equal(
    verifyMethodologyEvidenceState({
      ruleId: "coupon_gap_v1",
      requestedIds: expectedIds,
      requestedSubjectId: expectedSubjectId,
      requestedVersion: "0.9.0",
      requestedSnapshot: expectedSnapshot,
      deals,
      stressRadar: sr,
    }).mismatchCode,
    "stale_version"
  );

  // 10. Held metric suppresses verification and returns state='held'
  const heldRes = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds,
    requestedSubjectId: expectedSubjectId,
    deals,
    stressRadar: {
      signals: [],
      heldMetrics: [{ status: "held", ruleId: "coupon_gap_v1", holdCode: "missing_record", holdReason: "Missing River Bend." }],
    },
  });
  assert.equal(heldRes.state, "held");
  assert.equal(heldRes.verifiedHref, null);
});

test("coupon_gap_v1 pilot: deliberate one-consumer-at-a-time corruption (including swapped peer URLs) fails", () => {
  const base = buildFixtureActiveBundle();
  assertValidConsumers(base);

  // Case A: Corrupt ONLY the Search headline
  const corruptSearch = structuredClone(base);
  corruptSearch.searchItem.title = "Sub-IG tenant debt pays +371 bps tenant penalty";
  assert.throws(() => assertValidConsumers(corruptSearch), /Search|coupon gap|tenant penalty/i);

  // Case B: Corrupt ONLY the Evidence URL (drop 2nd peer)
  const corruptEvidence = structuredClone(base);
  corruptEvidence.evidenceHref =
    `#exposure?mode=credit&ids=${SUBJECT_ID},${PEER_BEACON_ID}&subject=${SUBJECT_ID}&rule=coupon_gap_v1&ver=1.0.0&snap=${base.expectedSnapshot}`;
  assert.throws(() => assertValidConsumers(corruptEvidence), /exact 3-deal sample/i);

  // Case C: Corrupt ONLY the Evidence URL subject tag
  const corruptSubject = structuredClone(base);
  corruptSubject.evidenceHref = corruptSubject.evidenceHref.replace(`subject=${SUBJECT_ID}`, `subject=${PEER_BEACON_ID}`);
  assert.throws(() => assertValidConsumers(corruptSubject));

  // Case D: Corrupt ONLY the JSON export (change unit or introduce bare "premium")
  const corruptExportUnit = structuredClone(base);
  corruptExportUnit.exportObj.unit = "%";
  assert.throws(() => assertValidConsumers(corruptExportUnit));

  const corruptExportBare = structuredClone(base);
  corruptExportBare.exportObj.premium = 371.45;
  assert.throws(() => assertValidConsumers(corruptExportBare), /bare premium\/penalty/i);

  // Case E: Swap ONLY the two peer sourceUrls inside JSON export observations (arithmetic untouched!)
  const swappedJsonUrls = structuredClone(base);
  const jp = swappedJsonUrls.exportObj.observations.filter((o) => o.role === "peer");
  [jp[0].sourceUrl, jp[1].sourceUrl] = [jp[1].sourceUrl, jp[0].sourceUrl];
  assert.throws(() => assertValidConsumers(swappedJsonUrls), /crossed citation/i);

  // Case F: Corrupt ONLY the CSV export coupon so offline recomputation diverges
  const corruptCsv = structuredClone(base);
  corruptCsv.csvText = corruptCsv.csvText.replace("6.129", "6.229");
  assert.throws(() => assertValidConsumers(corruptCsv), /recompute 371\.45 bp/i);

  // Case G: Swap ONLY the two peer sourceUrls inside CSV export (arithmetic untouched!)
  const swappedCsv = structuredClone(base);
  const url1 = base.sourceById.get(PEER_BEACON_ID).sourceUrl;
  const url2 = base.sourceById.get(PEER_RIVER_ID).sourceUrl;
  swappedCsv.csvText = swappedCsv.csvText
    .replace(url1, "__TMP_URL__")
    .replace(url2, url1)
    .replace("__TMP_URL__", url2);
  assert.throws(() => assertValidConsumers(swappedCsv), /crossed citation/i);

  // Case H: Corrupt ONLY the Card detail (strip causal limitation)
  const corruptCard = structuredClone(base);
  corruptCard.card.detail = "Galaxy Helios II paid 371 bp attributable to tenant credit.";
  assert.throws(() => assertValidConsumers(corruptCard), /Card detail/i);
});
