import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { RESEARCH_QUESTIONS } from "../js/overview_ui.js";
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
