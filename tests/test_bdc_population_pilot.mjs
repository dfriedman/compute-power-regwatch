/**
 * Cross-view, destination-verification, visible-row filter guard, offline export
 * recomputation, citation cross-check, and deliberate one-consumer-at-a-time
 * corruption tests for `bdc_population_v1` (DDTL_VV_550 & CCAC_IV).
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildMethodologyEvidenceHref,
  buildMethodologyExportCsv,
  buildMethodologyExportObject,
  findPublishedBdcResult,
  renderMethodologySurface,
  validateMethodologyResult,
  verifyBdcEvidenceState,
  verifyVisibleBdcRows,
  verifyVisibleBdcTranches,
} from "../js/methodology_render.js";
import { buildCsv } from "../js/csv.js";
import { buildSignalActionLinks } from "../js/stress_radar.js";
import { runGlobalSearch } from "../js/global_search.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const DATA_DIR = path.join(ROOT, "data");
const FIXTURE_PATH = path.join(ROOT, "tests", "fixtures", "bdc_population_v1_2026_09_30.json");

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

function collectBdcConsumers(tranche, bdcDoc, sr) {
  const sig = sr.signals.find((s) => s.methodologyResult?.ruleId === "bdc_population_v1" && s.methodologyResult?.tranche === tranche);
  assert.ok(sig && sig.methodologyResult, `Active bdc_population_v1 signal missing for ${tranche}`);
  const mres = sig.methodologyResult;
  const searchRes = runGlobalSearch(tranche === "CCAC_IV" ? "CCAC_IV" : "DDTL_VV_550", {
    events: [],
    dockets: [],
    deadlines: [],
    creditDeals: { deals: [] },
    bdcPrivateCredit: bdcDoc,
    insurerScheduleD: { holdings: [] },
    dcLoansComps: { issuers: [] },
    stressRadar: sr,
    research: { reports: [] },
    briefs: { briefs: [] },
    sources: { sources: [] },
  });
  const stressGroup = (searchRes.groups || []).find((g) => g.id === "stress");
  const searchItem = (stressGroup?.samples || []).find((it) => it.href.includes(sig.id));

  const card = {
    headline: renderMethodologySurface(mres, "card_headline"),
    metric: renderMethodologySurface(mres, "card_metric"),
    detail: renderMethodologySurface(mres, "card_detail"),
  };
  assert.equal(card.headline, sig.headline, `JS card_headline must match Python output for ${tranche}`);
  assert.equal(card.metric, sig.metric, `JS card_metric must match Python output for ${tranche}`);
  assert.equal(card.detail, sig.detail, `JS card_detail must match Python output for ${tranche}`);

  const actionLinks = buildSignalActionLinks(sig);
  const exportObj = buildMethodologyExportObject(mres);
  const { headers, rows } = buildMethodologyExportCsv(mres);
  const csvText = buildCsv(headers, rows);
  const sourceById = new Map((bdcDoc.positions || []).map((p) => [p.id, p]));
  const fundByDocId = new Map((bdcDoc.funds || []).map((f) => [f.docId, f]));

  return { sig, mres, searchItem, card, actionLinks, exportObj, csvText, sourceById, fundByDocId };
}

function assertValidBdcConsumers(snap) {
  const { mres, searchItem, card, actionLinks, exportObj, csvText, sourceById, fundByDocId } = snap;
  const tr = mres.tranche;

  // 1. Search consumer
  assert.ok(searchItem, `Search item missing for ${tr}`);
  assert.ok(searchItem.title.includes(`${mres.dispersionBps} bp`), `Search title missing ${mres.dispersionBps} bp`);
  assert.ok(!/NaN/.test(searchItem.title + " " + searchItem.sub), "Search text must never contain NaN");

  // 2. Card consumer
  assert.ok(card.headline.includes(`${mres.dispersionBps} bp`));
  if (tr === "CCAC_IV") {
    const expectedGroup =
      mres.eligibleFundCount === 4
        ? "four fund marks grouped as CCAC IV"
        : `${mres.eligibleFundCount} fund marks grouped as CCAC IV`;
    assert.ok(card.headline.includes(expectedGroup), `CCAC IV headline must use approved grouping copy (${expectedGroup})`);
    assert.ok(!/exact same loan/i.test(card.headline + " " + card.detail));
  }
  assert.ok(card.metric.includes(`Weighted ${mres.weightedFvPct.toFixed(2)}%`));
  assert.ok(card.metric.includes(`Median ${mres.medianFvPct.toFixed(2)}%`));

  // 3. Action links: Compare marks must carry exact eligibleMarkIds; View positions (when exclusions exist) carries allObservedIds
  const cmpLink = actionLinks.find((l) => l.kind === "compare_marks");
  assert.ok(cmpLink, `Compare marks link missing for ${tr}`);
  const cmpParams = new URLSearchParams(cmpLink.href.slice(cmpLink.href.indexOf("?") + 1));
  assert.equal(cmpParams.get("rule"), "bdc_population_v1");
  assert.equal(cmpParams.get("scope"), "eligible_marks");
  assert.deepEqual((cmpParams.get("ids") || "").split(",").filter(Boolean), mres.eligibleMarkIds);

  if (mres.excludedCount > 0) {
    const posLink = actionLinks.find((l) => l.kind === "view_positions");
    assert.ok(posLink, `View positions link missing for ${tr}`);
    const posParams = new URLSearchParams(posLink.href.slice(posLink.href.indexOf("?") + 1));
    assert.equal(posParams.get("scope"), "all_observed");
    assert.deepEqual((posParams.get("ids") || "").split(",").filter(Boolean), mres.allObservedIds);
  }

  // 4. JSON export offline recomputation + per-observation citation check
  assert.equal(exportObj.ruleId, "bdc_population_v1");
  assert.equal(exportObj.exportSchemaVersion, "2.0");
  assert.equal(exportObj.observations.length, mres.allObservedCount);
  const jsonGrossFv = Math.round(exportObj.observations.reduce((a, o) => a + o.fvM, 0) * 1000) / 1000;
  assert.equal(jsonGrossFv, exportObj.grossObservedFvM, "JSON grossObservedFvM must recompute offline");
  const jsonElig = exportObj.observations.filter((o) => o.eligibilityStatus === "eligible");
  const jsonEligFv = Math.round(jsonElig.reduce((a, o) => a + o.fvM, 0) * 1000) / 1000;
  const jsonEligPar = Math.round(jsonElig.reduce((a, o) => a + o.fundedParM, 0) * 1000) / 1000;
  const jsonWeighted = Math.round((jsonEligFv / jsonEligPar) * 100 * 100) / 100;
  assert.equal(jsonEligFv, exportObj.eligibleFvM, "JSON eligibleFvM must recompute offline");
  assert.equal(jsonEligPar, exportObj.eligibleFundedParM, "JSON eligibleFundedParM must recompute offline");
  assert.equal(jsonWeighted, exportObj.weightedFvPct, "JSON weightedFvPct must recompute strictly from eligible rows");
  for (const obs of exportObj.observations) {
    const src = sourceById.get(obs.id);
    assert.ok(src, `Source position missing for JSON observation ${obs.id}`);
    const fundRec = fundByDocId.get(src.docId) || {};
    assert.equal(obs.sourceUrl, src.sourceUrl, `JSON observation ${obs.id} sourceUrl mismatch (crossed citation check)`);
    assert.equal(obs.accessionNumber, fundRec.latestAccession, `JSON observation ${obs.id} accession mismatch`);
  }

  // 5. Parsed CSV export offline recomputation + exact contributor coverage + citation check
  const csvRows = parseCsvRows(csvText);
  assert.equal(csvRows.length, mres.allObservedCount, `CSV export must include all ${mres.allObservedCount} observations (missing contributor check)`);
  const csvIds = new Set(csvRows.map((r) => r.observationId));
  for (const eid of mres.allObservedIds) {
    assert.ok(csvIds.has(eid), `CSV export omitted contributor ${eid}`);
  }
  const csvGrossFv = Math.round(csvRows.reduce((a, r) => a + Number(r.fvM), 0) * 1000) / 1000;
  assert.equal(csvGrossFv, mres.grossObservedFvM, "CSV grossObservedFvM must recompute offline");
  const csvElig = csvRows.filter((r) => r.eligibilityStatus === "eligible");
  assert.equal(csvElig.length, mres.eligibleMarkIds.length);
  const csvEligFv = Math.round(csvElig.reduce((a, r) => a + Number(r.fvM), 0) * 1000) / 1000;
  const csvEligPar = Math.round(csvElig.reduce((a, r) => a + Number(r.fundedParM), 0) * 1000) / 1000;
  const csvWeighted = Math.round((csvEligFv / csvEligPar) * 100 * 100) / 100;
  assert.equal(csvWeighted, mres.weightedFvPct, "CSV weightedFvPct must recompute offline from eligible rows");
  for (const r of csvRows) {
    assert.equal(r.exportSchemaVersion, "2.0");
    const src = sourceById.get(r.observationId);
    assert.ok(src, `Source position missing for CSV row ${r.observationId}`);
    assert.equal(r.sourceUrl, src.sourceUrl, `CSV row ${r.observationId} sourceUrl mismatch (crossed citation check)`);
  }
}

test("bdc_population_v1: live DDTL V-V and CCAC IV consumers agree and exports recompute offline", () => {
  const bdcDoc = loadJson("bdc_private_credit.json");
  const sr = loadJson("stress_radar.json");

  for (const tr of ["DDTL_VV_550", "CCAC_IV"]) {
    const snap = collectBdcConsumers(tr, bdcDoc, sr);
    assertValidBdcConsumers(snap);
  }
});

test("bdc_population_v1: strict validator rejects null/blank numbers and misleading 102.30% ratio", () => {
  const bdcDoc = loadJson("bdc_private_credit.json");
  const sr = loadJson("stress_radar.json");
  const { mres } = collectBdcConsumers("DDTL_VV_550", bdcDoc, sr);

  for (const fld of ["grossObservedFvM", "eligibleFvM", "eligibleFundedParM", "weightedFvPct", "medianFvPct", "dispersionBps"]) {
    for (const badVal of [null, "", Number.NaN, true]) {
      const broken = structuredClone(mres);
      broken[fld] = badVal;
      assert.throws(() => validateMethodologyResult(broken), /Non-numeric|blank/i);
    }
  }
  // Test misleading 102.30% ratio rejection via rebuilt numerator/denominator check
  const naive = structuredClone(mres);
  naive.weightedFvPct = 102.3;
  assert.throws(() => validateMethodologyResult(naive), /rebuilt eligible FV\/par/i);

  // Tiny $0.001M excluded JV: both 79.324/78.657 and 79.325/78.657 round to 100.85% — MUST PASS!
  const tinyExcl = structuredClone(mres);
  const exclObs = tinyExcl.observations.find((o) => o.eligibilityStatus !== "eligible");
  if (exclObs) {
    const oldExclFv = exclObs.fvM;
    exclObs.fvM = 0.001;
    tinyExcl.excludedFvM = 0.001;
    tinyExcl.grossObservedFvM = Math.round((tinyExcl.grossObservedFvM - oldExclFv + 0.001) * 1000) / 1000;
    assert.equal(validateMethodologyResult(tinyExcl).weightedFvPct, mres.weightedFvPct);
  }

  // Whole-dollar offline range rebuild from parsed Rule CSV
  const { headers, rows } = buildMethodologyExportCsv(mres);
  const csvRows = parseCsvRows(buildCsv(headers, rows));
  const eligCsv = csvRows.filter((r) => r.eligibilityStatus === "eligible");
  const rebuiltMarks = eligCsv.map((r) => {
    const sFv = Number(r.sourceFvUsd);
    const sPar = Number(r.sourceFundedParUsd);
    if (r.sourceFvUsd !== "" && r.sourceFundedParUsd !== "" && sPar > 0) {
      return Math.round(((sFv / sPar) * 100 + 1e-9) * 100) / 100;
    }
    return Math.round(((Number(r.fvM) / Number(r.fundedParM)) * 100 + 1e-9) * 100) / 100;
  });
  const rebuiltRange = Math.round((Math.max(...rebuiltMarks) - Math.min(...rebuiltMarks)) * 100);
  assert.equal(rebuiltRange, mres.dispersionBps, "Offline whole-dollar CSV range rebuild must match published dispersionBps");
});

test("bdc_population_v1: destination verifier and visible-row filter guard catch hidden contributors", () => {
  const bdcDoc = loadJson("bdc_private_credit.json");
  const sr = loadJson("stress_radar.json");
  const { mres } = collectBdcConsumers("DDTL_VV_550", bdcDoc, sr);

  // Valid all_observed & eligible_marks states
  const okAll = verifyBdcEvidenceState({
    ruleId: "bdc_population_v1",
    tranche: "DDTL_VV_550",
    scope: "all_observed",
    requestedIds: mres.allObservedIds,
    requestedVersion: mres.ruleVersion,
    requestedPeriod: mres.period,
    requestedSnapshot: mres.snapshot,
    positions: bdcDoc.positions,
    stressRadar: sr,
  });
  assert.equal(okAll.state, "verified");
  assert.equal(okAll.vintageStatus, "exact_vintage");

  const okMarks = verifyBdcEvidenceState({
    ruleId: "bdc_population_v1",
    tranche: "DDTL_VV_550",
    scope: "eligible_marks",
    requestedIds: mres.eligibleMarkIds,
    requestedVersion: mres.ruleVersion,
    requestedPeriod: mres.period,
    requestedSnapshot: mres.snapshot,
    positions: bdcDoc.positions,
    stressRadar: sr,
  });
  assert.equal(okMarks.state, "verified");

  // Filter hides all but 1 row -> suppresses full-sample claim & reports hidden funds
  const onlyOne = bdcDoc.positions.filter((p) => p.id === mres.allObservedIds[0]);
  const filteredRes = verifyVisibleBdcRows(okAll, onlyOne);
  assert.equal(filteredRes.state, "mismatch");
  assert.equal(filteredRes.mismatchCode, "filter_hides_evidence");
  assert.ok(filteredRes.reason.includes(`Filtered subset (1 of ${mres.allObservedCount} reported positions`));
  assert.equal(filteredRes.verifiedHref, buildMethodologyEvidenceHref(mres, "all_observed"));

  // Stale period & missing position URL
  assert.equal(
    verifyBdcEvidenceState({
      ruleId: "bdc_population_v1",
      tranche: "DDTL_VV_550",
      scope: "eligible_marks",
      requestedIds: mres.eligibleMarkIds,
      requestedPeriod: "2026-06-30",
      positions: bdcDoc.positions,
      stressRadar: sr,
    }).mismatchCode,
    "stale_period"
  );
  assert.equal(
    verifyBdcEvidenceState({
      ruleId: "bdc_population_v1",
      tranche: "DDTL_VV_550",
      scope: "eligible_marks",
      requestedIds: mres.eligibleMarkIds.slice(0, mres.eligibleMarkIds.length - 1),
      positions: bdcDoc.positions,
      stressRadar: sr,
    }).mismatchCode,
    "missing_position"
  );
});

test("bdc_population_v1: deliberate one-consumer-at-a-time corruption (including CSV omitted contributor & swapped URL) fails", () => {
  const bdcDoc = loadJson("bdc_private_credit.json");
  const sr = loadJson("stress_radar.json");
  const base = collectBdcConsumers("DDTL_VV_550", bdcDoc, sr);
  assertValidBdcConsumers(base);

  // 1. Corrupt ONLY Search title
  const badSearch = structuredClone(base);
  const wrongBps = base.mres.dispersionBps + 4;
  badSearch.searchItem.title = `CoreWeave DDTL V-V · ${wrongBps} bp range`;
  assert.throws(() => assertValidBdcConsumers(badSearch), new RegExp(`${base.mres.dispersionBps} bp`));

  // 2. Omit ONE contributor ONLY from CSV export (Mutation #6)
  const omittedCsv = structuredClone(base);
  const lines = omittedCsv.csvText.trim().split(/\r?\n/);
  omittedCsv.csvText = [...lines.slice(0, 3), ...lines.slice(4)].join("\r\n") + "\r\n";
  assert.throws(
    () => assertValidBdcConsumers(omittedCsv),
    new RegExp(`CSV export must include all ${base.mres.allObservedCount} observations`)
  );

  // 3. Swap ONLY two filing URLs inside CSV export
  const swappedCsv = structuredClone(base);
  const idA = base.mres.allObservedIds[0];
  const idB = base.mres.allObservedIds.find((id) => base.sourceById.get(id)?.sourceUrl !== base.sourceById.get(idA)?.sourceUrl);
  assert.ok(idA && idB, "Expected two distinct source URLs for swap test");
  const u1 = base.sourceById.get(idA).sourceUrl;
  const u2 = base.sourceById.get(idB).sourceUrl;
  swappedCsv.csvText = swappedCsv.csvText.replace(u1, "__TMP__").replace(u2, u1).replace("__TMP__", u2);
  assert.throws(() => assertValidBdcConsumers(swappedCsv), /crossed citation/i);

  // 4. Corrupt ONLY Compare marks link (append an extra non-eligible ID)
  const badLink = structuredClone(base);
  const cmp = badLink.actionLinks.find((l) => l.kind === "compare_marks");
  const lastId = base.mres.eligibleMarkIds[base.mres.eligibleMarkIds.length - 1];
  cmp.href = cmp.href.replace(lastId, `${lastId}%2Cbdc-pos-extra-fake`);
  assert.throws(() => assertValidBdcConsumers(badLink));
});

test("bdc_population_v1: quiet tranche (<100 bp) stays verifiable from methodologyResults[] and tranche filter guard works", () => {
  const bdcDoc = loadJson("bdc_private_credit.json");
  const sr = loadJson("stress_radar.json");
  const ddtl = findPublishedBdcResult(sr, "DDTL_VV_550");
  assert.ok(ddtl && ddtl.status === "ok", "findPublishedBdcResult must locate DDTL_VV_550 in methodologyResults[]");

  // Simulate Nuveen removed (9 marks, 81 bp, absent from signals[], present in methodologyResults[])
  const quietObs = ddtl.observations.filter((o) => o.id !== "bdc-pos-24");
  const quietElig = quietObs.filter((o) => o.eligibilityStatus === "eligible");
  const quietRes = {
    ...structuredClone(ddtl),
    alertActive: false,
    allObservedCount: quietObs.length,
    eligibleFundCount: quietElig.length,
    allObservedIds: quietObs.map((o) => o.id),
    eligibleMarkIds: quietElig.map((o) => o.id),
    observationIds: quietObs.map((o) => o.id),
    grossObservedFvM: Math.round(quietObs.reduce((a, o) => a + o.fvM, 0) * 1000) / 1000,
    eligibleFvM: Math.round(quietElig.reduce((a, o) => a + o.fvM, 0) * 1000) / 1000,
    eligibleFundedParM: Math.round(quietElig.reduce((a, o) => a + o.fundedParM, 0) * 1000) / 1000,
    minFvPct: 100.62,
    dispersionBps: 81,
    observations: quietObs,
  };
  const quietSr = {
    ...structuredClone(sr),
    signals: sr.signals.filter((s) => s.id !== "sig-disp-ddtl-vv-550"),
    methodologyResults: sr.methodologyResults.map((r) => (r.tranche === "DDTL_VV_550" ? quietRes : r)),
  };
  const quietPositions = bdcDoc.positions.filter((p) => p.id !== "bdc-pos-24");

  // Valid 9-mark URL verifies even though no alert exists in signals[]!
  const vQuiet = verifyBdcEvidenceState({
    ruleId: "bdc_population_v1",
    tranche: "DDTL_VV_550",
    scope: "eligible_marks",
    requestedIds: quietRes.eligibleMarkIds,
    requestedVersion: quietRes.ruleVersion,
    requestedPeriod: quietRes.period,
    requestedSnapshot: quietRes.snapshot,
    positions: quietPositions,
    stressRadar: quietSr,
  });
  assert.equal(vQuiet.state, "verified");
  assert.equal(vQuiet.result.dispersionBps, 81);

  // Stale 10-mark URL (still listing removed Nuveen bdc-pos-24) offers recovery to the new 9-mark comparison!
  const staleTen = verifyBdcEvidenceState({
    ruleId: "bdc_population_v1",
    tranche: "DDTL_VV_550",
    scope: "eligible_marks",
    requestedIds: ddtl.eligibleMarkIds,
    positions: quietPositions,
    stressRadar: quietSr,
  });
  assert.equal(staleTen.state, "mismatch");
  assert.ok(staleTen.verifiedHref && !staleTen.verifiedHref.includes("bdc-pos-24"));

  // Tranche Dispersion visible-row guard: hiding focused tranche (0 rows) suppresses banner & offers recovery
  const ccac = findPublishedBdcResult(sr, "CCAC_IV");
  const ccacBase = verifyBdcEvidenceState({
    ruleId: "bdc_population_v1",
    tranche: "CCAC_IV",
    scope: "all_observed",
    positions: bdcDoc.positions,
    stressRadar: sr,
  });
  assert.equal(ccacBase.state, "verified");
  const hiddenTr = verifyVisibleBdcTranches(ccacBase, [], "ZZZUNMATCHED");
  assert.equal(hiddenTr.state, "mismatch");
  assert.equal(hiddenTr.mismatchCode, "filter_hides_evidence");
  assert.ok(hiddenTr.verifiedHref.includes("view=tranches") && hiddenTr.verifiedHref.includes("tranche=CCAC_IV"));
  const keptTr = verifyVisibleBdcTranches(ccacBase, [{ tranche: ccac.tranche }], "GECC");
  assert.equal(keptTr.state, "verified");
});
