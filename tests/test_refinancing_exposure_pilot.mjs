/**
 * Cross-consumer parity, offline CSV/JSON export recomputation, frozen opening-disclosure
 * verification, and deliberate one-consumer-at-a-time $4.425B / $4.43B corruption tests
 * for `refinancing_exposure_v1` (Phase 2.5).
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildMethodologyEvidenceHref,
  buildMethodologyExportCsv,
  buildMethodologyExportObject,
  findPublishedRefiResult,
  renderMethodologySurface,
  validateMethodologyResult,
  verifyRefiEvidenceState,
} from "../js/methodology_render.js";
import { buildCsv } from "../js/csv.js";
import { buildSignalActionLinks } from "../js/stress_radar.js";
import { runGlobalSearch } from "../js/global_search.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const DATA_DIR = path.join(ROOT, "data");
const OPENING_FIXTURE_PATH = path.join(ROOT, "tests", "fixtures", "refinancing_exposure_v1_opening_2026_12_30.json");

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

const UNSUPPORTED_REFI_RE = /\$4\.425B|\$4\.43B|4,425/;

function collectRefiConsumers(sr, compsDoc, dealsDoc) {
  const mres = findPublishedRefiResult(sr);
  assert.ok(mres && mres.status === "ok", "Published refinancing_exposure_v1 result missing from stress_radar.json");

  const corzSig = sr.signals.find((s) => s.id === "sig-bridge-corz-active");
  const nbisSig = sr.signals.find((s) => s.id === "sig-mat-deal-2026-10-22-nbis-gpu-term-loan");
  const dragSig = sr.signals.find((s) => s.id === "sig-bridge-extinguishment-drag");
  assert.ok(corzSig && nbisSig && dragSig, "Expected all 3 refi_wall Stress Radar cards (2 prospective + 1 historical drag)");

  // Simulate all UI consumers identically to overview_ui.js, stress_radar.js, and global_search.js
  const overviewKpi = {
    value: renderMethodologySurface(mres, "kpi_value"),
    detail: `${renderMethodologySurface(mres, "kpi_detail")} · Cutoff ${mres.cutoffDate}`,
  };
  const stressTopKpi = {
    value: renderMethodologySurface(mres, "kpi_value"),
    label: renderMethodologySurface(mres, "kpi_label"),
  };
  const wireBannerKpi = {
    value: renderMethodologySurface(mres, "kpi_value"),
    label: renderMethodologySurface(mres, "kpi_label"),
  };
  const refiBanner = {
    headline: renderMethodologySurface(mres, "summary_headline"),
    countMeta: `${mres.prospectiveFacilityCount} prospective facilities · ${sr.summary.refiWallBucketCardCount} Stress Radar cards`,
  };
  const corzCard = {
    headline: renderMethodologySurface(mres, "card_headline", "fac-corz-2026-nov-bridge-1125m"),
    metric: renderMethodologySurface(mres, "card_metric", "fac-corz-2026-nov-bridge-1125m"),
    detail: renderMethodologySurface(mres, "card_detail", "fac-corz-2026-nov-bridge-1125m"),
    links: buildSignalActionLinks(corzSig),
  };
  const nbisCard = {
    headline: renderMethodologySurface(mres, "card_headline", "fac-nbis-2026-oct-bridge-3500m"),
    metric: renderMethodologySurface(mres, "card_metric", "fac-nbis-2026-oct-bridge-3500m"),
    detail: renderMethodologySurface(mres, "card_detail", "fac-nbis-2026-oct-bridge-3500m"),
    links: buildSignalActionLinks(nbisSig),
  };

  const searchCorz = runGlobalSearch("CORZ", {
    events: [],
    dockets: [],
    deadlines: [],
    creditDeals: dealsDoc,
    bdcPrivateCredit: { positions: [] },
    insurerScheduleD: { holdings: [] },
    dcLoansComps: compsDoc,
    stressRadar: sr,
    research: { reports: [] },
    briefs: { briefs: [] },
    sources: { sources: [] },
  });
  const stressHitsCorz = (searchCorz.groups || []).find((g) => g.id === "stress")?.samples || [];
  const searchCorzHit = stressHitsCorz.find((h) => h.href.includes("sig-bridge-corz-active"));

  const searchNbis = runGlobalSearch("NBIS", {
    events: [],
    dockets: [],
    deadlines: [],
    creditDeals: dealsDoc,
    bdcPrivateCredit: { positions: [] },
    insurerScheduleD: { holdings: [] },
    dcLoansComps: compsDoc,
    stressRadar: sr,
    research: { reports: [] },
    briefs: { briefs: [] },
    sources: { sources: [] },
  });
  const stressHitsNbis = (searchNbis.groups || []).find((g) => g.id === "stress")?.samples || [];
  const searchNbisHit = stressHitsNbis.find((h) => h.href.includes("sig-mat-deal-2026-10-22-nbis-gpu-term-loan"));

  const exportObj = buildMethodologyExportObject(mres);
  const { headers, rows } = buildMethodologyExportCsv(mres);
  const csvText = buildCsv(headers, rows);

  return {
    sr,
    mres,
    corzSig,
    nbisSig,
    dragSig,
    overviewKpi,
    stressTopKpi,
    wireBannerKpi,
    refiBanner,
    corzCard,
    nbisCard,
    searchCorzHit,
    searchNbisHit,
    exportObj,
    csvText,
  };
}

function assertConsumerNoUnsupportedSum(label, text) {
  assert.ok(
    !UNSUPPORTED_REFI_RE.test(String(text || "")),
    `Consumer '${label}' contains retired unsupported $4.425B/$4.43B sum: ${String(text || "")}`
  );
}

function assertValidRefiConsumers(snap) {
  const {
    sr,
    mres,
    corzSig,
    nbisSig,
    dragSig,
    overviewKpi,
    stressTopKpi,
    wireBannerKpi,
    refiBanner,
    corzCard,
    nbisCard,
    searchCorzHit,
    searchNbisHit,
    exportObj,
    csvText,
  } = snap;

  // 1. Validate methodology result contract (throws on any violation)
  validateMethodologyResult(mres);
  assert.equal(sr.summary.refiWall2027DrawnOrMaturingUsdM, undefined, "Legacy drawn+maturing field must be retired");
  assert.equal(sr.summary.refiWall2027UsdM, undefined, "Legacy refiWall2027UsdM field must be retired");

  // 2. Every single consumer checked independently for retired $4.425B/$4.43B sum & exact canonical wording
  assertConsumerNoUnsupportedSum("overviewKpi.value", overviewKpi.value);
  assertConsumerNoUnsupportedSum("overviewKpi.detail", overviewKpi.detail);
  assert.equal(overviewKpi.value, "$4.625B committed");
  assert.ok(overviewKpi.detail.includes("2 prospective facilities (1/2 balances verified: $1.125B)"));
  assert.ok(overviewKpi.detail.includes("combined principal due unverified"));

  assertConsumerNoUnsupportedSum("stressTopKpi.value", stressTopKpi.value);
  assertConsumerNoUnsupportedSum("stressTopKpi.label", stressTopKpi.label);
  assert.equal(stressTopKpi.value, "$4.625B committed");
  assert.ok(stressTopKpi.label.includes("$1.125B verified in 1/2"));

  assertConsumerNoUnsupportedSum("wireBannerKpi.value", wireBannerKpi.value);
  assertConsumerNoUnsupportedSum("wireBannerKpi.label", wireBannerKpi.label);
  assert.equal(wireBannerKpi.value, stressTopKpi.value);
  assert.equal(wireBannerKpi.label, stressTopKpi.label);

  assertConsumerNoUnsupportedSum("refiBanner.headline", refiBanner.headline);
  assert.ok(refiBanner.headline.includes("$4.625B at signing"));
  assert.ok(refiBanner.headline.includes("$1.125B"));
  assert.ok(refiBanner.headline.includes("Combined principal due remains unverified."));
  assert.equal(refiBanner.countMeta, "2 prospective facilities · 3 Stress Radar cards");

  // Python <-> JS parity on cards
  assertConsumerNoUnsupportedSum("corzCard.headline", corzCard.headline);
  assertConsumerNoUnsupportedSum("corzCard.metric", corzCard.metric);
  assertConsumerNoUnsupportedSum("corzCard.detail", corzCard.detail);
  assert.equal(corzCard.headline, corzSig.headline);
  assert.equal(corzCard.metric, corzSig.metric);
  assert.equal(corzCard.detail, corzSig.detail);
  assert.equal(
    corzCard.links[0].href,
    "#exposure?mode=comps&tab=bridges&issuer=CORZ&facility=fac-corz-2026-nov-bridge-1125m",
    "CORZ Stress Radar card must link directly to exact November bridge by facilityId"
  );

  assertConsumerNoUnsupportedSum("nbisCard.headline", nbisCard.headline);
  assertConsumerNoUnsupportedSum("nbisCard.metric", nbisCard.metric);
  assertConsumerNoUnsupportedSum("nbisCard.detail", nbisCard.detail);
  assert.equal(nbisCard.headline, nbisSig.headline);
  assert.equal(nbisCard.metric, nbisSig.metric);
  assert.equal(nbisCard.detail, nbisSig.detail);

  assertConsumerNoUnsupportedSum("dragSig.headline", dragSig.headline);
  assertConsumerNoUnsupportedSum("dragSig.detail", dragSig.detail);

  // Global Search hits
  assert.ok(searchCorzHit, "Global Search for CORZ must return Stress Radar refi card");
  assert.ok(searchNbisHit, "Global Search for NBIS must return Stress Radar refi card");
  assertConsumerNoUnsupportedSum("searchCorzHit", `${searchCorzHit.title} ${searchCorzHit.subtitle}`);
  assertConsumerNoUnsupportedSum("searchNbisHit", `${searchNbisHit.title} ${searchNbisHit.subtitle}`);
  assert.ok(searchCorzHit.title.includes("$1.125B verified drawn"));
  assert.ok(searchNbisHit.title.includes("utilization unconfirmed"));

  // JSON export offline recomputation
  assertConsumerNoUnsupportedSum("exportObj", JSON.stringify(exportObj));
  assert.equal(exportObj.ruleId, "refinancing_exposure_v1");
  assert.equal(exportObj.combinedPrincipalDueInYearUsdM, null);
  assert.equal(exportObj.combinedPrincipalStatus, "unverified");
  const jsonCommitSum = exportObj.facilities.reduce((a, f) => a + Number(f.commitmentAtSigningM), 0);
  const jsonVerifiedSum = exportObj.facilities
    .filter((f) => f.balanceStatus === "verified" && f.principalDueInYearM !== null)
    .reduce((a, f) => a + Number(f.principalDueInYearM), 0);
  const jsonHistSum = exportObj.historicalExtinguishmentRecords.reduce((a, h) => a + Number(h.extinguishmentLossExactM ?? h.extinguishmentLossM), 0);
  assert.equal(Math.round(jsonCommitSum * 1000) / 1000, exportObj.totalCommittedAtSigningUsdM);
  assert.equal(Math.round(jsonVerifiedSum * 1000) / 1000, exportObj.verifiedPrincipalDueInYearSubtotalUsdM);
  assert.equal(Math.round(jsonHistSum * 1000) / 1000, exportObj.historicalExtinguishmentFeesExactUsdM);
  assert.equal(Math.round((jsonHistSum + 1e-9) * 10) / 10, exportObj.historicalExtinguishmentFeesUsdM);

  // CSV export offline recomputation (including exact source dollars -> $12.551M -> $12.6M)
  assertConsumerNoUnsupportedSum("csvText", csvText);
  const parsed = parseCsvRows(csvText);
  assert.equal(parsed.length, 4, "CSV export must have 2 prospective facilities + 2 historical extinguishment records");
  const csvProsp = parsed.filter((r) => r.rowKind === "prospective_facility");
  const csvHist = parsed.filter((r) => r.rowKind === "historical_extinguishment_cost");
  assert.equal(csvProsp.length, 2);
  assert.equal(csvHist.length, 2);

  const csvCommitSum = csvProsp.reduce((a, r) => a + Number(r.commitmentAtSigningM), 0);
  const csvVerifiedSum = csvProsp
    .filter((r) => r.balanceStatus === "verified" && r.principalDueInYearM !== "")
    .reduce((a, r) => a + Number(r.principalDueInYearM), 0);
  const csvHistExactUsd = csvHist.reduce((a, r) => a + Number(r.historicalExtinguishmentLossExactUsd), 0);
  const csvHistExactM = csvHist.reduce((a, r) => a + Number(r.historicalExtinguishmentLossExactM), 0);
  assert.equal(Math.round(csvCommitSum * 1000) / 1000, 4625.0);
  assert.equal(Math.round(csvVerifiedSum * 1000) / 1000, 1125.0);
  assert.equal(csvHistExactUsd, 12551000);
  assert.equal(Math.round(csvHistExactM * 1000) / 1000, 12.551);
  assert.equal(Math.round((csvHistExactM + 1e-9) * 10) / 10, 12.6);

  const nbisCsvRow = csvProsp.find((r) => r.facilityId === "fac-nbis-2026-oct-bridge-3500m");
  assert.ok(nbisCsvRow);
  assert.equal(nbisCsvRow.currentPrincipalM, "", "NBIS unconfirmed balance must serialize as empty cell, never 0 or commitment");
  assert.equal(nbisCsvRow.principalDueInYearM, "", "NBIS unconfirmed principal due must serialize as empty cell");
  for (const r of parsed) {
    assert.equal(r.combinedPrincipalDueInYearUsdM, "", `Unverified combined total must serialize as empty cell on ${r.facilityId}`);
  }
}

test("refinancing_exposure_v1: live Dec 30 consumers agree and exports recompute offline", () => {
  const sr = loadJson("stress_radar.json");
  const compsDoc = loadJson("dc_loans_comps.json");
  const dealsDoc = loadJson("credit_deals.json");
  const snap = collectRefiConsumers(sr, compsDoc, dealsDoc);
  assertValidRefiConsumers(snap);
  const href = buildMethodologyEvidenceHref(snap.mres);
  assert.ok(href.includes("#exposure?mode=stress") && href.includes("bucket=refi_wall") && href.includes("rule=refinancing_exposure_v1"));
});

test("refinancing_exposure_v1: JS renderer matches frozen opening-disclosure fixture headline verbatim", () => {
  const fx = JSON.parse(fs.readFileSync(OPENING_FIXTURE_PATH, "utf8"));
  const openingResult = {
    status: "ok",
    publicationStatus: "valid",
    alertActive: true,
    ruleId: "refinancing_exposure_v1",
    ruleVersion: "1.0.0",
    targetYear: 2027,
    cutoffDate: "2026-11-30",
    snapshot: "2026-11-30",
    prospectiveFacilityCount: 2,
    verifiedBalanceFacilityCount: 1,
    unconfirmedBalanceFacilityCount: 1,
    includedFacilityIds: ["fac-corz-2026-nov-bridge-1125m", "fac-nbis-2026-oct-bridge-3500m"],
    excludedFacilities: [],
    totalCommittedAtSigningUsdM: 4625.0,
    verifiedPrincipalDueInYearSubtotalUsdM: 925.0,
    combinedPrincipalDueInYearUsdM: null,
    combinedPrincipalStatus: "unverified",
    historicalExtinguishmentFeesExactUsd: 12551000,
    historicalExtinguishmentFeesExactUsdM: 12.551,
    historicalExtinguishmentFeesUsdM: 12.6,
    facilities: [
      {
        facilityId: "fac-corz-2026-nov-bridge-1125m",
        ticker: "CORZ",
        issuer: "Core Scientific, Inc.",
        facilityName: "$1,125M Delayed-Draw Step-Up Bridge",
        lifecycleStatus: "active",
        signingDate: "2026-11-23",
        maturityDate: "2027-11-22",
        commitmentAtSigningM: 1125.0,
        peakDrawnM: 925.0,
        currentPrincipalM: 925.0,
        balanceAsOfDate: "2026-11-23",
        balanceStatus: "verified",
        scheduledInstallmentsInYearM: 0.0,
        balloonAtMaturityInYearM: 925.0,
        principalDueInYearM: 925.0,
        remainingCapacityM: null,
        remainingCapacityNote: "$200M delayed-draw tranche conditionally available at closing.",
        spreadLabel: "SOFR + 350 → 475 bps (+25/50/50 step-ups)",
        accessionNumber: "0001839341-26-000033",
        sourceUrl: "https://www.sec.gov/Archives/edgar/data/1839341/000183934126000033/core-20261123.htm",
      },
      {
        facilityId: "fac-nbis-2026-oct-bridge-3500m",
        ticker: "NBIS",
        issuer: "Nebius Group N.V.",
        facilityName: "$3,500M Senior Secured Bridge Facility",
        lifecycleStatus: "active",
        signingDate: "2026-10-17",
        maturityDate: "2027-10-16",
        commitmentAtSigningM: 3500.0,
        peakDrawnM: null,
        currentPrincipalM: null,
        balanceAsOfDate: null,
        balanceStatus: "unconfirmed",
        scheduledInstallmentsInYearM: 0.0,
        balloonAtMaturityInYearM: null,
        principalDueInYearM: null,
        remainingCapacityM: null,
        remainingCapacityNote: "Utilization is unconfirmed in cited disclosures.",
        spreadLabel: "Term SOFR + 2.75% (steps to 3.50%)",
        accessionNumber: "0001104659-26-117978",
        sourceUrl: "https://www.sec.gov/Archives/edgar/data/1513845/000110465926117978/tm2628078d1_6k.htm",
      },
    ],
    historicalExtinguishmentRecords: [
      {
        facilityId: "fac-wulf-2026-mar-bridge-500m",
        ticker: "WULF",
        issuer: "TeraWulf Inc.",
        facilityName: "$500M Bridge",
        lifecycleStatus: "retired",
        extinguishedDate: "2026-04-16",
        extinguishmentLossM: 7.1,
        extinguishmentLossExactM: 7.116,
        extinguishmentLossExactUsd: 7116000,
        accessionNumber: "0001628280-26-071671",
        sourceUrl: "https://www.sec.gov/Archives/edgar/data/1083301/000162828026071671/wulf-20260930.htm",
      },
      {
        facilityId: "fac-corz-2026-mar-bridge-1000m",
        ticker: "CORZ",
        issuer: "Core Scientific, Inc.",
        facilityName: "$1.0B Bridge",
        lifecycleStatus: "retired",
        extinguishedDate: "2026-05-06",
        extinguishmentLossM: 5.4,
        extinguishmentLossExactM: 5.435,
        extinguishmentLossExactUsd: 5435000,
        accessionNumber: "0001839341-26-000030",
        sourceUrl: "https://www.sec.gov/Archives/edgar/data/1839341/000183934126000030/core-20260930.htm",
      },
    ],
    limitations: [
      "Combined 2027 principal due remains unverified because Nebius utilization is unconfirmed in the cited disclosure.",
    ],
  };
  validateMethodologyResult(openingResult);
  assert.equal(renderMethodologySurface(openingResult, "summary_headline"), fx.expected.headline);
});

test("refinancing_exposure_v1: strict validator rejects combined total when any facility is unconfirmed", () => {
  const sr = loadJson("stress_radar.json");
  const bad = structuredClone(findPublishedRefiResult(sr));
  bad.combinedPrincipalDueInYearUsdM = 4425.0;
  assert.throws(
    () => validateMethodologyResult(bad),
    /combinedPrincipalDueInYearUsdM=null/i
  );
});

test("refinancing_exposure_v1: Mutation 8 — restoring $4.425B / $4.43B in JUST ONE consumer fails that consumer", () => {
  const sr = loadJson("stress_radar.json");
  const compsDoc = loadJson("dc_loans_comps.json");
  const dealsDoc = loadJson("credit_deals.json");
  const clean = collectRefiConsumers(sr, compsDoc, dealsDoc);

  const singleConsumerMutations = [
    ["overviewKpi.value", (s) => { s.overviewKpi.value = "$4.425B"; }],
    ["stressTopKpi.value", (s) => { s.stressTopKpi.value = "$4.43B"; }],
    ["wireBannerKpi.value", (s) => { s.wireBannerKpi.value = "$4.425B"; }],
    ["refiBanner.headline", (s) => { s.refiBanner.headline = "2027 refi wall totals $4.425B across two facilities."; }],
    ["corzCard.detail", (s) => { s.corzCard.detail += " Combined 2027 wall $4.425B."; }],
    ["nbisCard.headline", (s) => { s.nbisCard.headline = "NBIS $3.5B bridge pushes 2027 wall to $4.425B"; }],
    ["searchCorzHit.title", (s) => { s.searchCorzHit.title = "CORZ bridge ($4.425B 2027 wall)"; }],
    ["exportObj.combinedPrincipalDueInYearUsdM", (s) => { s.exportObj.combinedPrincipalDueInYearUsdM = 4425.0; }],
    ["csvText (reintroduced 4425.000)", (s) => {
      const before = s.csvText;
      s.csvText = s.csvText.replace(',"","unverified",', ',"4425.000","unverified",');
      assert.notEqual(s.csvText, before, "CSV mutation must modify csvText");
    }],
    ["csvText (omitted NBIS row)", (s) => { s.csvText = s.csvText.split("\n").filter((ln) => !ln.includes("fac-nbis-2026-oct-bridge-3500m")).join("\n"); }],
  ];

  for (const [label, mutate] of singleConsumerMutations) {
    const mutated = structuredClone(clean);
    mutate(mutated);
    assert.throws(
      () => assertValidRefiConsumers(mutated),
      (err) => err instanceof assert.AssertionError,
      `Expected single-consumer corruption '${label}' to fail verification`
    );
  }
});

test("refinancing_exposure_v1: URL vintage verifier flags year, version, cutoff & snapshot mismatches & passes current vintage", () => {
  const sr = loadJson("stress_radar.json");
  const mres = findPublishedRefiResult(sr);
  const mismatchCases = [
    ["stale_year", { rule: "refinancing_exposure_v1", year: "2026", ver: mres.ruleVersion, cutoff: mres.cutoffDate, snap: mres.snapshot }],
    ["stale_version", { rule: "refinancing_exposure_v1", year: String(mres.targetYear), ver: "0.9.0", cutoff: mres.cutoffDate, snap: mres.snapshot }],
    ["stale_cutoff", { rule: "refinancing_exposure_v1", year: String(mres.targetYear), ver: mres.ruleVersion, cutoff: "2026-12-19", snap: "2026-12-27" }],
    ["stale_snapshot", { rule: "refinancing_exposure_v1", year: String(mres.targetYear), ver: mres.ruleVersion, cutoff: mres.cutoffDate, snap: "2026-12-27" }],
  ];
  for (const [expectedCode, req] of mismatchCases) {
    const res = verifyRefiEvidenceState(sr, req);
    assert.equal(res.state, "mismatch", `Expected mismatch for ${expectedCode}`);
    assert.equal(res.mismatchCode, expectedCode);
    assert.ok(res.verifiedHref.includes(`cutoff=${mres.cutoffDate}`) && res.verifiedHref.includes(`snap=${mres.snapshot}`));
  }

  const current = verifyRefiEvidenceState(sr, {
    rule: mres.ruleId,
    year: String(mres.targetYear),
    ver: mres.ruleVersion,
    cutoff: mres.cutoffDate,
    snap: mres.snapshot,
  });
  assert.equal(current.state, "verified");
});

test("refinancing_exposure_v1: JS validator agrees with Python on 2028 maturity + $100M 2027 installment + unknown total balance", () => {
  const partial2028 = {
    status: "ok",
    publicationStatus: "valid",
    alertActive: true,
    ruleId: "refinancing_exposure_v1",
    ruleVersion: "1.0.0",
    targetYear: 2027,
    cutoffDate: "2026-12-30",
    reviewedThrough: "2026-12-30",
    calculatedAt: "2026-12-30",
    snapshot: "2026-12-30",
    prospectiveFacilityCount: 1,
    verifiedBalanceFacilityCount: 0,
    unconfirmedBalanceFacilityCount: 1,
    includedFacilityIds: ["fac-2028-partial-100m"],
    excludedFacilities: [],
    totalCommittedAtSigningUsdM: 800.0,
    verifiedScheduledInstallmentsInYearUsdM: 100.0,
    verifiedBalloonInYearUsdM: 0.0,
    verifiedPrincipalDueInYearSubtotalUsdM: 100.0,
    combinedPrincipalDueInYearUsdM: null,
    combinedPrincipalStatus: "unverified",
    historicalExtinguishmentFeesUsdM: 0.0,
    historicalExtinguishmentFeesExactUsdM: 0.0,
    historicalExtinguishmentRecords: [],
    facilities: [
      {
        facilityId: "fac-2028-partial-100m",
        ticker: "PART",
        issuer: "Partial Installment Corp.",
        facilityName: "PART Term Loan",
        lifecycleStatus: "active",
        signingDate: "2026-09-01",
        maturityDate: "2028-09-01",
        maturityInTargetYear: false,
        commitmentAtSigningM: 800.0,
        peakDrawnM: null,
        currentPrincipalM: null,
        balanceAsOfDate: null,
        balanceStatus: "unconfirmed",
        scheduledInstallmentsInYearM: 100.0,
        balloonAtMaturityInYearM: 0.0,
        principalDueInYearM: 100.0,
        accessionNumber: "0008888888-26-000001",
        sourceUrl: "https://www.sec.gov/Archives/edgar/data/8888888/000888888826000001/part.htm",
      },
    ],
    limitations: ["Total balance is unknown while the $100M scheduled 2027 installment is separately evidenced."],
  };
  validateMethodologyResult(partial2028);
  const exp = buildMethodologyExportObject(partial2028);
  assert.equal(exp.verifiedPrincipalDueInYearSubtotalUsdM, 100.0);
  assert.equal(exp.combinedPrincipalDueInYearUsdM, null);
  assert.equal(exp.facilities[0].currentPrincipalM, null);
  assert.equal(exp.facilities[0].principalDueInYearM, 100.0);
});
