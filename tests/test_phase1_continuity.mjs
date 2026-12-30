import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { matchesSearch } from "../js/filters.js";
import { dedupeRecordsById, parseSearchQuery } from "../js/issuers.js";
import { buildSignalActionLinks } from "../js/stress_radar.js";
import { deriveDynamicDocketStatus, docketStageIndex } from "../js/render.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "..", "data");

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), "utf8"));
}

test("P1.3 / A04: CRWV and CoreWeave return identical non-empty record ID sets across datasets", () => {
  const credit = loadJson("credit_deals.json").deals || [];
  const bdc = loadJson("bdc_private_credit.json").positions || [];
  const ins = loadJson("insurer_schedule_d.json").positions || [];
  const researchDoc = loadJson("research.json");
  const research = [
    ...(researchDoc.reports || []).filter((r) => r && r.visibility !== "hidden"),
    ...(researchDoc.memos || []).filter((m) => m && m.visibility !== "hidden"),
  ];
  const deadlines = (loadJson("deadlines.json").deadlines || []).filter((d) => d.reviewStatus !== "rejected");
  const stress = loadJson("stress_radar.json").signals || [];

  const datasets = [
    {
      name: "Credit Tape",
      rows: credit,
      idFn: (d) => d.id,
      fieldsFn: (d) => [d.id, d.ticker, d.issuer, d.instrumentType, d.collateralSummary, d.creditBackstop, d.tenant_name, d.summary],
    },
    {
      name: "BDC Tape",
      rows: bdc,
      idFn: (p) => p.id,
      fieldsFn: (p) => [p.borrower, p.fund, p.fundLabel, p.tranche, p.spv, p.tierLabel, p.seniority],
    },
    {
      name: "Insurer Schedule D",
      rows: ins,
      idFn: (p) => `${p.insurerId}:${p.cusip}`,
      fieldsFn: (p) => [p.insurer, p.cusip, p.description, p.bucketLabel, p.naicDesignation],
    },
    {
      name: "Research",
      rows: research,
      idFn: (r) => r.id,
      fieldsFn: (r) => [r.title, r.subtitle, r.summary, r.category, r.number],
    },
    {
      name: "Deadlines",
      rows: deadlines,
      idFn: (d) => d.id,
      fieldsFn: (d) => [d.title, d.notes, d.agency, d.docketId, d.date],
    },
    {
      name: "Stress Radar",
      rows: stress,
      idFn: (s) => s.id,
      fieldsFn: (s) => [s.id, s.issuer, s.ticker, s.headline, s.detail, s.targetRef?.tranche, s.targetRef?.borrower],
    },
  ];

  for (const ds of datasets) {
    const idsCrwv = dedupeRecordsById(
      ds.rows.filter((r) => matchesSearch(ds.fieldsFn(r), "CRWV")),
      ds.idFn
    )
      .map(ds.idFn)
      .sort();
    const idsName = dedupeRecordsById(
      ds.rows.filter((r) => matchesSearch(ds.fieldsFn(r), "CoreWeave")),
      ds.idFn
    )
      .map(ds.idFn)
      .sort();

    assert.deepEqual(idsCrwv, idsName, `${ds.name}: CRWV and CoreWeave must match identical record IDs`);
    assert.ok(idsCrwv.length > 0, `${ds.name}: expected non-empty matches for CRWV / CoreWeave`);
  }
});

test("P1.3 / A04: Vehicle-specific queries (CCAC IV / CRWV CCAC IV) retain narrow scope and tickers match whole tokens only", () => {
  const bdc = loadJson("bdc_private_credit.json").positions || [];
  const fieldsFn = (p) => [p.borrower, p.fund, p.fundLabel, p.tranche, p.spv, p.tierLabel];

  const allCrwv = bdc.filter((p) => matchesSearch(fieldsFn(p), "CRWV"));
  const ccacOnly = bdc.filter((p) => matchesSearch(fieldsFn(p), "CCAC IV"));
  const combined = bdc.filter((p) => matchesSearch(fieldsFn(p), "CRWV CCAC IV"));

  assert.ok(allCrwv.length > ccacOnly.length, "All CoreWeave positions should exceed CCAC IV alone");
  assert.equal(ccacOnly.length, 4, "CCAC IV must match exactly 4 contributing fund positions");
  assert.deepEqual(
    ccacOnly.map((p) => p.id).sort(),
    combined.map((p) => p.id).sort(),
    "CRWV CCAC IV must stay narrowed to the exact 4 CCAC IV positions"
  );
  const obsFv = ccacOnly.reduce((sum, p) => sum + Number(p.fvM || 0), 0);
  assert.ok(Math.abs(obsFv - 29.181) < 0.2, `Expected ~$29.2M observed FV for CCAC IV, got ${obsFv}`);

  // Whole-token ticker guard: short tickers must never match inside unrelated English words
  assert.equal(matchesSearch(["Grid shutdown mitigation order"], "HUT"), false);
  assert.equal(matchesSearch(["Confirm compliance filing date"], "IRM"), false);
  assert.equal(matchesSearch(["Metadata schema specification"], "META"), false);
  assert.equal(matchesSearch(["PUR-2025-00058 Dominion GS-5"], "PUR-2025-00058"), true);

  const parsedVehicle = parseSearchQuery("CRWV CCAC IV");
  assert.equal(parsedVehicle.matchedIssuers.length, 1);
  assert.equal(parsedVehicle.matchedIssuers[0].id, "coreweave");
  assert.deepEqual(parsedVehicle.residualTokens, ["ccac", "iv"]);
});

test("P1.1 / A01-A02: Every Stress Radar signal maps deterministically to verified underlying records", () => {
  const sr = loadJson("stress_radar.json");
  const bdc = loadJson("bdc_private_credit.json");
  const credit = loadJson("credit_deals.json").deals || [];
  const dockets = loadJson("dockets.json").dockets || [];

  const dealIds = new Set(credit.map((d) => d.id));
  const docketIds = new Set(dockets.map((d) => d.id));
  const bdcPosIds = new Set((bdc.positions || []).map((p) => p.id));

  assert.ok(sr.signals.length >= 20, "Expected live Stress Radar signals");
  for (const sig of sr.signals) {
    assert.ok(sig.targetRef && sig.targetRef.kind, `Signal ${sig.id} missing deterministic targetRef`);
    assert.ok(sig.calculatedAt, `Signal ${sig.id} missing calculatedAt`);
    assert.ok(sig.observedDate, `Signal ${sig.id} missing observedDate`);

    const actions = buildSignalActionLinks(sig);
    assert.ok(actions.length >= 1, `Signal ${sig.id} produced no action links`);
    assert.equal(actions[0].exact, true, `Signal ${sig.id} primary link should be exact`);

    if (sig.targetRef.kind === "credit_deal") {
      assert.ok(dealIds.has(sig.targetRef.dealId), `Missing dealId ${sig.targetRef.dealId} for ${sig.id}`);
    }
    if (sig.targetRef.kind === "docket") {
      assert.ok(docketIds.has(sig.targetRef.docketId), `Missing docketId ${sig.targetRef.docketId} for ${sig.id}`);
    }
    if (sig.targetRef.kind === "bdc_tranche") {
      for (const pid of sig.targetRef.positionIds || []) {
        assert.ok(bdcPosIds.has(pid), `Missing BDC position ${pid} for ${sig.id}`);
      }
      assert.ok(
        !String(sig.sourceLabel || "").toLowerCase().includes("cross-manager"),
        `Single-fund filing link on ${sig.id} must not be labeled Cross-Manager`
      );
    }
  }

  // Specific A01 / A02 CCAC IV assertion
  const ccacSig = sr.signals.find((s) => s.id === "sig-disp-ccac-iv");
  assert.ok(ccacSig, "Expected sig-disp-ccac-iv");
  assert.equal(ccacSig.targetRef.medianFvPct, 100.89);
  assert.equal(ccacSig.targetRef.weightedFvPct, 99.49);
  const ccacLinks = buildSignalActionLinks(ccacSig);
  assert.equal(ccacLinks.length, 2);
  assert.equal(ccacLinks[0].label, "Compare 4 marks");
  assert.ok(ccacLinks[0].href.includes("view=tranches") && ccacLinks[0].href.includes("tranche=CCAC_IV"));
  assert.equal(ccacLinks[1].label, "View 4 positions");
  assert.ok(ccacLinks[1].href.includes("view=positions") && ccacLinks[1].href.includes("tranche=CCAC_IV"));

  // Specific Dominion catalyst assertion
  const vaCat = sr.signals.find((s) => s.docketId === "va-scc-pur-2025-00058-dominion-gs5");
  assert.ok(vaCat, "Expected Virginia Dominion catalyst signal");
  const vaLinks = buildSignalActionLinks(vaCat);
  assert.equal(vaLinks[0].href, "#dockets/va-scc-pur-2025-00058-dominion-gs5");
});

test("P1.4: Future effective dates distinguish Pending Effective from Effective / Live", () => {
  const rawStatus = "Tariff Accepted (Effective Jan 1, 2027)";
  const dec29Status = deriveDynamicDocketStatus(rawStatus, "2026-12-29");
  assert.ok(dec29Status.includes("Pending Effective Jan 1, 2027"), `Got: ${dec29Status}`);
  assert.equal(docketStageIndex(dec29Status, "2026-12-29"), 2, "Before Jan 1, 2027 must be stage 2 (Pending Effective), not stage 3 (Effective / Live)");

  const jan2Status = deriveDynamicDocketStatus(rawStatus, "2027-01-02");
  assert.ok(jan2Status.includes("In Effect (since Jan 1, 2027)"), `Got: ${jan2Status}`);
  assert.equal(docketStageIndex(jan2Status, "2027-01-02"), 3, "On/after Jan 1, 2027 should advance to stage 3 (Effective / Live)");
});
