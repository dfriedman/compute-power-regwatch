import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildMethodologyEvidenceHref,
  buildMethodologyExportCsv,
  buildMethodologyExportObject,
  renderMethodologySurface,
} from "../js/methodology_render.js";
import { runGlobalSearch } from "../js/global_search.js";
import { buildSignalActionLinks } from "../js/stress_radar.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "data");

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), "utf8"));
}

// Independent reviewed expectations (not generated from production renderers)
const REVIEWED = {
  ruleId: "coupon_gap_v1",
  ruleVersion: "1.0.0",
  snapshot: "2026-12-27",
  measure: "coupon_gap",
  unit: "bp",
  basis: "subject minus unweighted peer mean",
  value: 371.45,
  displayRoundedBp: 371,
  subjectCouponPct: 9.875,
  peerMeanPct: 6.1605,
  subjectId: "deal-2026-07-28-glxy-helios-ii-3507m",
  peerIds: [
    "deal-2026-06-10-hut-beacon-point-4250m",
    "deal-2026-05-01-hut-river-bend-3250m",
  ],
  searchTitle: "Galaxy vs. two Hut 8 issues · 371 bp coupon gap",
  cardHeadline: "Galaxy Helios II vs. Hut 8 Beacon Point and Hut 8 River Bend · 371 bp coupon gap",
  cardMetric: "371.45 bp coupon gap (9.875% vs. 6.1605% peer mean)",
};

function assertValidConsumers({ searchTitle, cardHeadline, cardMetric, cardDetail, evidenceHref, exportObj }) {
  assert.equal(searchTitle, REVIEWED.searchTitle, "Search headline drifted from reviewed coupon_gap_v1 format");
  assert.ok(!/tenant.{0,15}penalty|premium/i.test(searchTitle), "Search headline must not assert tenant penalty/premium");

  assert.equal(cardHeadline, REVIEWED.cardHeadline, "Card headline drifted from reviewed format");
  assert.equal(cardMetric, REVIEWED.cardMetric, "Card metric drifted from reviewed format");
  assert.ok(cardDetail.includes("Reported maturities differ"), "Card detail missing maturity qualification");
  assert.ok(cardDetail.includes("cannot isolate the effect of tenant credit"), "Card detail missing causal limitation");
  assert.ok(cardDetail.includes("ytm_gap_ercot_2deal_v1"), "Card detail missing Report 01 separation note");

  const qs = new URLSearchParams(evidenceHref.split("?")[1] || "");
  assert.equal(qs.get("mode"), "credit");
  assert.deepEqual(
    (qs.get("ids") || "").split(",").filter(Boolean),
    [REVIEWED.subjectId, ...REVIEWED.peerIds],
    "Evidence URL must carry the exact 3 source deal IDs"
  );
  assert.equal(qs.get("subject"), REVIEWED.subjectId, "Evidence URL must explicitly identify Subject");
  assert.equal(qs.get("rule"), REVIEWED.ruleId, "Evidence URL must carry ruleId");

  assert.equal(exportObj.ruleId, REVIEWED.ruleId);
  assert.equal(exportObj.snapshot, REVIEWED.snapshot);
  assert.equal(exportObj.measure, REVIEWED.measure);
  assert.equal(exportObj.unit, REVIEWED.unit);
  assert.equal(exportObj.basis, REVIEWED.basis);
  assert.equal(exportObj.value, REVIEWED.value);
  assert.equal(exportObj.subjectId, REVIEWED.subjectId);
  assert.deepEqual(exportObj.peerIds, REVIEWED.peerIds);
  assert.equal(exportObj.evidenceLinks.length, 3);
  assert.ok(exportObj.limitations.length >= 3);
  assert.equal(Object.hasOwn(exportObj, "premium"), false, "Export must never emit a bare 'premium' field");
  assert.equal(Object.hasOwn(exportObj, "penalty"), false, "Export must never emit a bare 'penalty' field");
}

function loadLiveConsumers() {
  const sr = loadJson("stress_radar.json");
  const sig = sr.signals.find((s) => s.id === "sig-coupon-gap-glxy-hut-v1");
  assert.ok(sig && sig.methodologyResult, "Live stress_radar.json missing sig-coupon-gap-glxy-hut-v1 methodologyResult");
  const mres = sig.methodologyResult;

  const data = {
    stressRadar: sr,
    creditDeals: loadJson("credit_deals.json"),
    bdcPrivateCredit: loadJson("bdc_private_credit.json"),
    insurerScheduleD: loadJson("insurer_schedule_d.json"),
    dcLoansComps: loadJson("dc_loans_comps.json"),
    matrix: loadJson("matrix.json"),
    research: loadJson("research.json"),
    briefs: loadJson("briefs.json"),
    dockets: loadJson("dockets.json").dockets || [],
    deadlines: loadJson("deadlines.json").deadlines || [],
    events: loadJson("events.json").events || [],
  };
  const loaded = { booted: true, stressRadar: true, dockets: true, deadlines: true, events: true };
  const gs = runGlobalSearch("GLXY", data, loaded);
  const stressGrp = gs.groups.find((g) => g.id === "stress");
  assert.ok(stressGrp, "Expected Stress Radar group in Global Search for GLXY");
  const searchSample = stressGrp.samples.find((s) => s.href.includes("sig-coupon-gap-glxy-hut-v1"));
  assert.ok(searchSample, "Expected coupon_gap_v1 signal in Global Search results for GLXY");

  const actionLinks = buildSignalActionLinks(sig);
  assert.equal(actionLinks.length, 1);

  return {
    sig,
    mres,
    searchTitle: searchSample.title,
    cardHeadline: renderMethodologySurface(mres, "card_headline"),
    cardMetric: renderMethodologySurface(mres, "card_metric"),
    cardDetail: renderMethodologySurface(mres, "card_detail"),
    evidenceHref: actionLinks[0].href,
    exportObj: buildMethodologyExportObject(mres),
    exportCsv: buildMethodologyExportCsv(mres),
  };
}

test("coupon_gap_v1 pilot: all live consumers (Search, Stress Radar, Evidence URL, JSON/CSV exports) agree with reviewed definition", () => {
  const live = loadLiveConsumers();
  assertValidConsumers(live);
  assert.equal(live.evidenceHref, buildMethodologyEvidenceHref(live.mres));
  assert.equal(live.exportCsv.rows.length, 1);
  assert.ok(live.exportCsv.headers.includes("ruleId") && live.exportCsv.headers.includes("limitations"));
  assert.ok(!live.exportCsv.headers.includes("premium"), "CSV export must not contain bare 'premium' column");
});

test("coupon_gap_v1 pilot: deliberate one-consumer-at-a-time corruption fails integration assertions", () => {
  const live = loadLiveConsumers();

  // 1. Corrupt ONLY Search headline (correct number, wrong attribution)
  assert.throws(() =>
    assertValidConsumers({
      ...live,
      searchTitle: live.searchTitle.replace("coupon gap", "tenant penalty"),
    })
  );

  // 2. Corrupt ONLY Evidence URL (drop one peer ID)
  assert.throws(() =>
    assertValidConsumers({
      ...live,
      evidenceHref: "#exposure?mode=credit&ids=deal-2026-07-28-glxy-helios-ii-3507m,deal-2026-06-10-hut-beacon-point-4250m&subject=deal-2026-07-28-glxy-helios-ii-3507m&rule=coupon_gap_v1",
    })
  );

  // 3. Corrupt ONLY Evidence URL (omit subject identifier)
  assert.throws(() =>
    assertValidConsumers({
      ...live,
      evidenceHref: live.evidenceHref.replace(/&subject=[^&]+/, ""),
    })
  );

  // 4. Corrupt ONLY Exported unit or add bare 'premium' key
  assert.throws(() =>
    assertValidConsumers({
      ...live,
      exportObj: { ...live.exportObj, unit: "% yield" },
    })
  );
  assert.throws(() =>
    assertValidConsumers({
      ...live,
      exportObj: { ...live.exportObj, premium: 371.45 },
    })
  );

  // 5. Corrupt ONLY Card detail (strip causal qualification)
  assert.throws(() =>
    assertValidConsumers({
      ...live,
      cardDetail: "Fixed 3-deal sample: 9.875% vs 6.1605%.",
    })
  );
});
