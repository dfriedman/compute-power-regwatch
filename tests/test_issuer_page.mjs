import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ISSUER_TABS,
  buildIssuerDossierModel,
  getIssuerDisplayConfig,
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

test("Phase 3.1: CoreWeave dossier preserves scope isolation, zero consolidated debt, and proposed review transparency", () => {
  const data = loadLiveData();
  const model = buildIssuerDossierModel("coreweave", data);

  assert.equal(model.groupId, "coreweave");
  assert.equal(model.display.displayName, "CoreWeave");
  assert.equal(model.display.primaryTicker, "CRWV");
  assert.equal(model.status, "partial", "Live snapshot with proposed items & unresolved BDC mappings must report status=partial");
  assert.equal("totalExposure" in model, false, "Must never emit consolidated totalExposure");
  assert.equal("consolidatedDebt" in model, false, "Must never emit consolidatedDebt");

  // 6 distinct CoreWeave legal entities & 5 instruments
  assert.equal(model.memberEntities.length, 6);
  assert.equal(model.instruments.length, 5);
  assert.equal(model.entityEnvelopes.size, 6);
  assert.equal(model.instrumentEnvelopes.size, 5);

  // Review transparency on live proposed snapshot
  assert.equal(model.reviewSummary.acceptedLegalRoles, 0, "Live snapshot has 0 accepted CoreWeave legal assertions");
  assert.ok(model.reviewSummary.pendingLegalRoles >= 12, `Expected proposed legal assertions, got ${model.reviewSummary.pendingLegalRoles}`);
  assert.equal(model.reviewSummary.confirmedBdcLinks, 0, "Live snapshot has 0 confirmed BDC links");
  assert.equal(model.reviewSummary.pendingBdcCandidates, 7, "Expected 7 proposed DDTL_VV_550 BDC candidates");
  assert.equal(model.reviewSummary.unresolvedBdcRows, 14, "Expected 14 unresolved scoped BDC rows");
  assert.equal(model.reviewSummary.conflictBdcRows, 1, "Expected 1 conflicted/held BDC row (Nuveen bdc-pos-14)");
  assert.equal(model.reviewSummary.outOfPilotBdcRows, 4, "Expected 4 out-of-pilot CoreWeave BDC rows (CCAC_II + CRWV_UNSEC_2032)");

  // CoreWeave Defining Test: parent guarantee on DDTL 5.5 vs limited bad-acts support on DDTL 4.5, never SPV borrower
  const parentEnv = model.entityEnvelopes.get("ent-coreweave-inc");
  assert.ok(parentEnv);
  assert.equal(parentEnv.records.directRoles.length, 0);
  const parentPending = parentEnv.pendingReview;
  assert.ok(
    parentPending.some((r) => r.predicate === "guarantees" && r.instrumentId === "ins-crwv-ddtl-55"),
    "CoreWeave, Inc. must show pending unconditional guarantee on DDTL 5.5"
  );
  assert.ok(
    parentPending.some((r) => r.predicate === "provides_conditional_support_for" && r.instrumentId === "ins-crwv-ddtl-45"),
    "CoreWeave, Inc. must show pending limited bad-acts support on DDTL 4.5"
  );
  assert.ok(
    parentPending.some((r) => r.predicate === "issuer_under" && r.instrumentId === "ins-crwv-converts-2033"),
    "CoreWeave, Inc. must show pending direct issuance of 2.875% Converts"
  );
  assert.equal(
    parentPending.some((r) => r.predicate === "borrower_under"),
    false,
    "CoreWeave, Inc. must NEVER appear as borrower_under SPV DDTL facilities"
  );

  // Credit Tape strictly separates 3 direct borrower/issuer deals from 1 Galaxy Helios II tenant deal
  assert.equal(model.credit.directBorrowerDeals.length, 3);
  assert.equal(model.credit.tenantRelatedDeals.length, 1);
  assert.equal(model.credit.tenantRelatedDeals[0].deal.id, "deal-2026-07-28-glxy-helios-ii-3507m");
  assert.equal(model.credit.tenantRelatedDeals[0].match.role, "tenant");

  // BDC attribution honors public redaction & published bdc_population_v1 cohorts
  assert.equal(model.bdc.scopedPositions.length, 22);
  const candRows = model.bdc.scopedPositions.filter((p) => p.record.resolution === "candidate");
  assert.equal(candRows.length, 7);
  for (const row of candRows) {
    assert.equal(row.record.candidatesRedacted, true, "Public snapshot must redact candidateIds");
    assert.deepEqual(row.record.candidateIds, [], "Public snapshot candidateIds must remain empty");
  }
  const pubTranches = new Set(model.bdc.publishedCohorts.map((c) => c.tranche));
  assert.ok(pubTranches.has("DDTL_VV_550"));
  assert.ok(pubTranches.has("CCAC_IV"));

  // Navigation-only GPU SPV model crosswalk links
  assert.equal(model.modelLinks.length, 2);
  assert.ok(model.modelLinks.every((m) => m.navigationOnly === true));

  // Cross-dataset joins: Stress Radar, Insurer Schedule D, SEC Deadlines, Research
  assert.ok(model.stressSignals.length >= 4);
  assert.equal(model.insurers.positions.length, 2);
  assert.equal(model.insurers.migrations.length, 1);
  assert.equal(model.deadlines.length, 2);
  assert.ok(model.research.items.length + model.research.briefs.length >= 2);
});

test("Phase 3.1: Synthetic accepted snapshot automatically promotes legal assertions and BDC holdings into confirmed tables", () => {
  const data = loadLiveData();
  const snap = JSON.parse(JSON.stringify(data.entityRelationships));

  for (const a of snap.assertions) {
    if (
      String(a.assertionId || "").startsWith("asr-crwv-") ||
      a.predicate === "member_of"
    ) {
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

  const model = buildIssuerDossierModel("coreweave", { ...data, entityRelationships: snap });
  assert.ok(model.reviewSummary.acceptedLegalRoles >= 12, "Accepted assertions must move into acceptedLegalRoles");
  assert.equal(model.reviewSummary.pendingLegalRoles, 0, "No CoreWeave legal assertions should remain pending");
  assert.equal(model.reviewSummary.confirmedBdcLinks, 7, "7 accepted DDTL_VV_550 links must report as confirmed");
  assert.equal(model.reviewSummary.pendingBdcCandidates, 0);

  const ddtl55 = model.instrumentEnvelopes.get("ins-crwv-ddtl-55");
  const ddtl45 = model.instrumentEnvelopes.get("ins-crwv-ddtl-45");
  assert.ok(
    ddtl55.records.scopedSupport.some((s) => s.entityId === "ent-coreweave-inc" && s.predicate === "guarantees"),
    "DDTL 5.5 confirmed scopedSupport must show CoreWeave, Inc. unconditional guarantee"
  );
  assert.ok(
    ddtl45.records.scopedSupport.some(
      (s) => s.entityId === "ent-coreweave-inc" && s.predicate === "provides_conditional_support_for"
    ),
    "DDTL 4.5 confirmed scopedSupport must show CoreWeave, Inc. conditional bad-acts support"
  );
  assert.equal(
    ddtl45.records.scopedSupport.some((s) => s.predicate === "guarantees"),
    false,
    "DDTL 4.5 must NEVER show an unconditional parent guarantee"
  );
});

test("Phase 3.1: Unknown issuer groupId returns typed error without falling back to CoreWeave; missing snapshot returns unavailable", () => {
  const data = loadLiveData();

  const errModel = buildIssuerDossierModel("unknown-issuer-xyz", data);
  assert.equal(errModel.status, "error");
  assert.equal(errModel.error.code, "unknown_id");
  assert.equal(errModel.groupId, "unknown-issuer-xyz");

  const unavailModel = buildIssuerDossierModel("coreweave", { ...data, entityRelationships: null });
  assert.equal(unavailModel.status, "unavailable");
  assert.equal(unavailModel.error.code, "snapshot_unavailable");

  const disp = getIssuerDisplayConfig("coreweave");
  assert.equal(disp.primaryTicker, "CRWV");
  assert.equal(ISSUER_TABS.length, 4);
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
