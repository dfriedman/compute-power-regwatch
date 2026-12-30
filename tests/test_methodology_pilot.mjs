/**
 * Cross-view, destination-verification, export-recomputation, and deliberate-corruption
 * tests for the `coupon_gap_v1` pilot.
 *
 * Separates:
 * 1. Pinned historical fixture checks (`tests/fixtures/coupon_gap_v1_2026_12_27.json`)
 * 2. Live publication reconciliation (snapshot matches live `credit_deals.json.lastUpdated`)
 * 3. Strict numeric validation (rejects null / blank / NaN before Number coercion)
 * 4. Offline recomputation directly from exported JSON and parsed CSV files
 * 5. Destination evidence verification across all 11 valid/tampered/held URL states
 * 6. One-consumer-at-a-time corruption proofs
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
} from "../js/methodology_render.js";
import { buildCsv } from "../js/csv.js";
import { buildSignalActionLinks } from "../js/stress_radar.js";
import { runGlobalSearch } from "../js/global_search.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const DATA_DIR = path.join(ROOT, "data");
const FIXTURE_PATH = path.join(ROOT, "tests", "fixtures", "coupon_gap_v1_2026_12_27.json");

function loadJson(file) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), "utf8"));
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

function assertValidConsumers(snapshot) {
  const { searchItem, card, evidenceHref, exportObj, csvText, expectedSnapshot, expectedIds, expectedSubjectId } = snapshot;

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

  // 3. Evidence URL matches exact 3-deal sample + Subject + Rule + Version + Snapshot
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

  // 4. Structured JSON export is self-recomputable & free of bare premium/penalty keys
  assert.equal(exportObj.ruleId, "coupon_gap_v1");
  assert.equal(exportObj.ruleVersion, "1.0.0");
  assert.equal(exportObj.snapshot, expectedSnapshot);
  assert.equal(exportObj.unit, "bp");
  assert.equal(exportObj.value, 371.45);
  assert.deepEqual([exportObj.subjectId, ...exportObj.peerIds], expectedIds);
  assert.ok(Array.isArray(exportObj.observations) && exportObj.observations.length === 3, "JSON export must carry all 3 observations");
  assert.ok(!("premium" in exportObj) && !("penalty" in exportObj), "Export must not expose bare premium/penalty key");
  const jsonSubj = exportObj.observations.find((o) => o.role === "subject");
  const jsonPeers = exportObj.observations.filter((o) => o.role === "peer");
  assert.ok(jsonSubj && jsonPeers.length === 2);
  const jsonRecomputed = Math.round((jsonSubj.couponPct - jsonPeers.reduce((a, p) => a + p.couponPct, 0) / jsonPeers.length) * 100 * 100) / 100;
  assert.equal(jsonRecomputed, exportObj.value, "JSON export must recompute exact value offline");
  for (const obs of exportObj.observations) {
    assert.ok(obs.id && obs.issueDate && obs.filingDate && obs.maturityDate && obs.sourceUrl.startsWith("https://"));
  }

  // 5. Parsed CSV export is self-recomputable offline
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
    assert.equal(r.snapshot, expectedSnapshot);
    assert.equal(r.unit, "bp");
    assert.ok(r.observationIssueDate && r.observationFilingDate && r.observationSourceUrl.startsWith("https://"));
  }
}

function collectLiveSnapshot() {
  const dealsDoc = loadJson("credit_deals.json");
  const sr = loadJson("stress_radar.json");
  const liveCutoff = String(dealsDoc.lastUpdated || "").trim();
  assert.ok(liveCutoff, "Live credit_deals.json must specify lastUpdated");

  const sig = sr.signals.find((s) => s.id === "sig-coupon-gap-glxy-hut-v1");
  assert.ok(sig && sig.methodologyResult, "Active coupon_gap_v1 signal missing from stress_radar.json");
  const mres = sig.methodologyResult;
  assert.equal(mres.snapshot, liveCutoff, "Published methodologyResult.snapshot must equal live credit_deals.json cutoff");

  // Search consumer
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

  // Card consumer (verify exact Python <-> JS surface parity!)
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

  return {
    dealsDoc,
    sr,
    sig,
    mres,
    searchItem,
    card,
    evidenceHref,
    exportObj,
    csvText,
    expectedSnapshot: liveCutoff,
    expectedIds: [
      "deal-2026-07-28-glxy-helios-ii-3507m",
      "deal-2026-06-10-hut-beacon-point-4250m",
      "deal-2026-05-01-hut-river-bend-3250m",
    ],
    expectedSubjectId: "deal-2026-07-28-glxy-helios-ii-3507m",
  };
}

test("coupon_gap_v1 pilot: pinned historical fixture matches reviewed 371.45 bp calculation", () => {
  const fx = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8"));
  const subj = fx.deals.find((d) => d.id === "deal-2026-07-28-glxy-helios-ii-3507m");
  const peers = fx.deals.filter((d) => d.id !== subj.id);
  const peerMean = peers.reduce((a, p) => a + p.coupon_rate_pct, 0) / peers.length;
  const gapBp = Math.round((subj.coupon_rate_pct - peerMean) * 100 * 100) / 100;
  assert.equal(gapBp, fx.expected.value);
  assert.equal(Math.round(gapBp), fx.expected.displayRoundedBp);
  assert.equal(subj.issue_date, "2026-07-28");
  assert.equal(peers[0].issue_date, "2026-06-09");
  assert.equal(peers[1].issue_date, "2026-04-30");
});

test("coupon_gap_v1 pilot: all live consumers agree with live tape cutoff and offline recomputable exports", () => {
  const snap = collectLiveSnapshot();
  assertValidConsumers(snap);
});

test("coupon_gap_v1 pilot: strict numeric validation rejects null, blank strings, and NaN before conversion", () => {
  const { mres } = collectLiveSnapshot();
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

test("coupon_gap_v1 pilot: destination evidence verifier covers all valid, tampered, stale, and held cases", () => {
  const { dealsDoc, sr, mres, expectedIds, expectedSubjectId, expectedSnapshot } = collectLiveSnapshot();
  const deals = dealsDoc.deals;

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

  // 2. Valid reordered rows (order-independent set equality)
  const okReordered = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: [...expectedIds].reverse(),
    requestedSubjectId: expectedSubjectId,
    requestedVersion: mres.ruleVersion,
    requestedSnapshot: expectedSnapshot,
    deals,
    stressRadar: sr,
  });
  assert.equal(okReordered.state, "verified");

  // 3. Valid legacy link without ver/snap -> labeled current_evidence
  const okLegacy = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds,
    requestedSubjectId: expectedSubjectId,
    requestedVersion: "",
    requestedSnapshot: "",
    deals,
    stressRadar: sr,
  });
  assert.equal(okLegacy.state, "verified");
  assert.equal(okLegacy.vintageStatus, "current_evidence");

  // 4. Missing peer (2-row URL)
  const missingPeer = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds.slice(0, 2),
    requestedSubjectId: expectedSubjectId,
    deals,
    stressRadar: sr,
  });
  assert.equal(missingPeer.state, "mismatch");
  assert.equal(missingPeer.mismatchCode, "missing_peer");
  assert.equal(missingPeer.verifiedHref, buildMethodologyEvidenceHref(mres));

  // 5. Duplicated peer
  const dupPeer = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: [expectedIds[0], expectedIds[1], expectedIds[1]],
    requestedSubjectId: expectedSubjectId,
    deals,
    stressRadar: sr,
  });
  assert.equal(dupPeer.state, "mismatch");
  assert.equal(dupPeer.mismatchCode, "duplicate_requested_id");

  // 6. Wrong subject
  const wrongSubj = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds,
    requestedSubjectId: expectedIds[1],
    deals,
    stressRadar: sr,
  });
  assert.equal(wrongSubj.state, "mismatch");
  assert.equal(wrongSubj.mismatchCode, "wrong_subject");

  // 7. Swapped peer
  const otherDeal = deals.find((d) => !expectedIds.includes(d.id));
  const swappedPeer = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: [expectedIds[0], expectedIds[1], otherDeal.id],
    requestedSubjectId: expectedSubjectId,
    deals,
    stressRadar: sr,
  });
  assert.equal(swappedPeer.state, "mismatch");
  assert.equal(swappedPeer.mismatchCode, "swapped_peer");

  // 8. Missing source row in Credit Tape
  const tapeMissingRow = deals.filter((d) => d.id !== expectedIds[2]);
  const missingRowRes = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds,
    requestedSubjectId: expectedSubjectId,
    deals: tapeMissingRow,
    stressRadar: sr,
  });
  assert.equal(missingRowRes.state, "mismatch");
  assert.equal(missingRowRes.mismatchCode, "missing_source_row");
  assert.equal(missingRowRes.verifiedHref, null);

  // 9. Stale snapshot
  const staleSnap = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds,
    requestedSubjectId: expectedSubjectId,
    requestedVersion: mres.ruleVersion,
    requestedSnapshot: "2026-12-01",
    deals,
    stressRadar: sr,
  });
  assert.equal(staleSnap.state, "mismatch");
  assert.equal(staleSnap.mismatchCode, "stale_snapshot");
  assert.equal(staleSnap.verifiedHref, buildMethodologyEvidenceHref(mres));

  // 10. Stale rule version
  const staleVer = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds,
    requestedSubjectId: expectedSubjectId,
    requestedVersion: "0.9.0",
    requestedSnapshot: expectedSnapshot,
    deals,
    stressRadar: sr,
  });
  assert.equal(staleVer.state, "mismatch");
  assert.equal(staleVer.mismatchCode, "stale_version");

  // 11. Held metric suppresses verification and returns state='held'
  const heldRadar = {
    signals: sr.signals.filter((s) => s.id !== "sig-coupon-gap-glxy-hut-v1"),
    heldMetrics: [
      {
        status: "held",
        ruleId: "coupon_gap_v1",
        holdCode: "missing_record",
        holdReason: "Required record 'deal-2026-05-01-hut-river-bend-3250m' is missing.",
      },
    ],
  };
  const heldRes = verifyMethodologyEvidenceState({
    ruleId: "coupon_gap_v1",
    requestedIds: expectedIds,
    requestedSubjectId: expectedSubjectId,
    deals,
    stressRadar: heldRadar,
  });
  assert.equal(heldRes.state, "held");
  assert.equal(heldRes.mismatchCode, "missing_record");
  assert.equal(heldRes.verifiedHref, null);
});

test("coupon_gap_v1 pilot: deliberate one-consumer-at-a-time corruption fails integration assertions", () => {
  const base = collectLiveSnapshot();

  // Case A: Corrupt ONLY the Search headline
  const corruptSearch = structuredClone(base);
  corruptSearch.searchItem.title = "Sub-IG tenant debt pays +371 bps tenant penalty";
  assert.throws(() => assertValidConsumers(corruptSearch), /Search|coupon gap|tenant penalty/i);

  // Case B: Corrupt ONLY the Evidence URL (drop 2nd peer)
  const corruptEvidence = structuredClone(base);
  corruptEvidence.evidenceHref =
    `#exposure?mode=credit&ids=deal-2026-07-28-glxy-helios-ii-3507m,deal-2026-06-10-hut-beacon-point-4250m&subject=deal-2026-07-28-glxy-helios-ii-3507m&rule=coupon_gap_v1&ver=1.0.0&snap=${base.expectedSnapshot}`;
  assert.throws(() => assertValidConsumers(corruptEvidence), /exact 3-deal sample/i);

  // Case C: Corrupt ONLY the Evidence URL subject tag
  const corruptSubject = structuredClone(base);
  corruptSubject.evidenceHref = corruptSubject.evidenceHref.replace(
    "subject=deal-2026-07-28-glxy-helios-ii-3507m",
    "subject=deal-2026-06-10-hut-beacon-point-4250m"
  );
  assert.throws(() => assertValidConsumers(corruptSubject));

  // Case D: Corrupt ONLY the JSON export (change unit or introduce bare "premium")
  const corruptExportUnit = structuredClone(base);
  corruptExportUnit.exportObj.unit = "%";
  assert.throws(() => assertValidConsumers(corruptExportUnit));

  const corruptExportBare = structuredClone(base);
  corruptExportBare.exportObj.premium = 371.45;
  assert.throws(() => assertValidConsumers(corruptExportBare), /bare premium\/penalty/i);

  // Case E: Corrupt ONLY the CSV export coupon so offline recomputation diverges
  const corruptCsv = structuredClone(base);
  corruptCsv.csvText = corruptCsv.csvText.replace("6.129", "6.229");
  assert.throws(() => assertValidConsumers(corruptCsv), /recompute 371\.45 bp/i);

  // Case F: Corrupt ONLY the Card detail (strip causal limitation)
  const corruptCard = structuredClone(base);
  corruptCard.card.detail = "Galaxy Helios II paid 371 bp attributable to tenant credit.";
  assert.throws(() => assertValidConsumers(corruptCard), /Card detail/i);
});
