import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { RESEARCH_QUESTIONS, fmtUsdM } from "../js/overview_ui.js";
import { NAMED_MODEL_PRESETS, runGlobalSearch } from "../js/global_search.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "data");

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
  };
}

test("P2.1: Overview exposes all 8 research questions with valid hash routes", () => {
  assert.equal(RESEARCH_QUESTIONS.length, 8);
  for (const q of RESEARCH_QUESTIONS) {
    assert.ok(q.id && q.question && q.dest, `Incomplete question item: ${JSON.stringify(q)}`);
    assert.ok(q.href.startsWith("#"), `Question href must be internal hash route, got ${q.href}`);
  }
});

test("P2.3 / A04: Global Search returns identical group counts for CoreWeave and CRWV across all datasets + model presets", () => {
  const data = loadLiveData();
  const loaded = {
    booted: true,
    dockets: true,
    events: true,
    deadlines: true,
    stressRadar: true,
  };

  const resName = runGlobalSearch("CoreWeave", data, loaded);
  const resTicker = runGlobalSearch("CRWV", data, loaded);

  assert.equal(resName.totalMatches, resTicker.totalMatches, "CoreWeave and CRWV total matches must agree");
  assert.ok(resName.totalMatches > 30, `Expected broad matches across datasets, got ${resName.totalMatches}`);
  const countsName = Object.fromEntries(resName.groups.map((g) => [g.id, g.count]));
  const countsTicker = Object.fromEntries(resTicker.groups.map((g) => [g.id, g.count]));
  assert.deepEqual(countsTicker, countsName, "Every dataset group count must match identically between CRWV and CoreWeave");
  assert.ok(countsName.stress > 0, "Expected Stress Radar group matches");
  assert.ok(countsName.credit > 0, "Expected Credit Tape group matches");
  assert.ok(countsName.bdc > 0, "Expected BDC Holdings group matches");
  assert.ok(countsName.insurers > 0, "Expected Insurer Holdings group matches");
  assert.ok(countsName.models > 0, "Expected Financial Models & Presets matches");
  assert.ok(countsName.research > 0, "Expected Research & Briefs matches");
});

test("P2.3: Global Search preserves narrow CCAC IV scope and distinguishes unavailable datasets from zero matches", () => {
  const data = loadLiveData();
  const loaded = { booted: true, dockets: true, events: true, deadlines: true, stressRadar: true };

  const resCcac = runGlobalSearch("CRWV CCAC IV", data, loaded);
  const bdcGrp = resCcac.groups.find((g) => g.id === "bdc");
  assert.ok(bdcGrp, "Expected BDC group for CRWV CCAC IV");
  assert.equal(bdcGrp.count, 4, "CRWV CCAC IV must match exactly 4 BDC positions");

  const resMissing = runGlobalSearch("CRWV", { ...data, stressRadar: null }, { ...loaded, stressRadar: false });
  assert.ok(resMissing.unavailableDatasets.includes("Stress Radar"), "Must flag unavailable Stress Radar explicitly");
  assert.ok(NAMED_MODEL_PRESETS.length >= 8, "Expected named model presets for global search");
});

test("QA A1 & A3: Global Search matches independently derived live CRWV Credit Tape population, focuses individual hits, and uses exact View-all destinations", () => {
  const data = loadLiveData();
  const loaded = { booted: true, dockets: true, events: true, deadlines: true, stressRadar: true };

  // Independently derive expected CRWV Credit Tape count and role breakdown from structured source fields
  const liveDeals = data.creditDeals.deals || [];
  let expectedBorrower = 0;
  let expectedRelated = 0;
  for (const d of liveDeals) {
    const ticker = String(d.ticker || "").toUpperCase();
    const issuer = String(d.issuer || "");
    const tenant = String(d.tenant_name || "");
    const backstop = String(d.creditBackstop || "");
    if (ticker === "CRWV" || /\bcoreweave\b/i.test(issuer)) {
      expectedBorrower += 1;
    } else if (/\bcoreweave\b/i.test(tenant) || (/\bcoreweave\b/i.test(backstop) && !/tighter than coreweave/i.test(backstop))) {
      expectedRelated += 1;
    }
  }
  const expectedTotal = expectedBorrower + expectedRelated;
  const expectedScope =
    expectedBorrower > 0 && expectedRelated > 0
      ? `${expectedBorrower} borrower · ${expectedRelated} tenant/related`
      : "SEC EDGAR";

  const res = runGlobalSearch("CRWV", data, loaded);
  const creditGrp = res.groups.find((g) => g.id === "credit");
  assert.ok(creditGrp, "Expected credit group");
  assert.equal(creditGrp.count, expectedTotal, "Global Search CRWV deal count must match independently derived live Credit Tape population");
  assert.equal(creditGrp.scope, expectedScope);

  // Models & Presets uses inline expansion instead of routing 'View all' to a single unrelated preset
  const modelsGrp = res.groups.find((g) => g.id === "models");
  assert.ok(modelsGrp, "Expected models group");
  assert.equal(modelsGrp.allHref, null, "Models group must not have a misleading single-preset allHref");
  assert.equal(modelsGrp.inlineExpand, true);
  assert.equal(modelsGrp.allSamples.length, modelsGrp.count);

  // Research & Briefs 'View all' carries the search query + explicit region=all (Retest #1)
  const researchGrp = res.groups.find((g) => g.id === "research");
  assert.ok(researchGrp, "Expected research group");
  assert.equal(researchGrp.allHref, "#research?q=CRWV&region=all");

  // Retest #1: All geographically-scoped Global Search destinations carry region=all so saved UK/APAC filters never drop hits
  for (const gid of ["dockets", "deadlines", "feed", "research", "matrix"]) {
    const g = res.groups.find((x) => x.id === gid);
    if (g && g.allHref) {
      assert.ok(g.allHref.includes("region=all"), `Global Search group '${gid}' must include region=all in allHref: ${g.allHref}`);
    }
  }

  // Individual Stress Radar hits have distinct &sig=<id> URLs
  const stressGrp = res.groups.find((g) => g.id === "stress");
  assert.ok(stressGrp && stressGrp.samples.length >= 2);
  const stressHrefs = new Set(stressGrp.samples.map((s) => s.href));
  assert.equal(stressHrefs.size, stressGrp.samples.length, "Each Stress Radar hit must have a distinct &sig= URL");
  assert.ok(stressGrp.samples.every((s) => s.href.includes("&sig=")));

  // Individual BDC hits have distinct &focus=<posId> URLs
  const bdcGrp = res.groups.find((g) => g.id === "bdc");
  assert.ok(bdcGrp && bdcGrp.samples.length >= 2);
  const bdcHrefs = new Set(bdcGrp.samples.map((s) => s.href));
  assert.equal(bdcHrefs.size, bdcGrp.samples.length, "Each BDC hit must have a distinct &focus= URL");
  assert.ok(bdcGrp.samples.every((s) => s.href.includes("&focus=")));
});

test("QA B8: Half-up USD billions formatting matches Python Decimal ROUND_HALF_UP across .xx5 boundaries", () => {
  assert.equal(fmtUsdM(1125), "$1.13B");
  assert.equal(fmtUsdM(4425), "$4.43B");
  assert.equal(fmtUsdM(4625), "$4.63B");
  assert.equal(fmtUsdM(925), "$925M");
});
