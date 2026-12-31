import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  entityRoles,
  explain,
  groupContext,
  instrumentContext,
  positionResolution,
} from "../js/entity_relationships.js";
import { ISSUERS_BY_ID, classifyCreditDealMatch, matchesCanonicalSearch } from "../js/issuers.js";
import { FACILITY_PROFILES } from "../js/gpu_spv_model.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const liveSnapshot = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "entity_relationships.json"), "utf8"));
const registryDoc = JSON.parse(fs.readFileSync(path.join(ROOT, "research", "entity_registry.json"), "utf8"));

function runPythonFrozenBatch() {
  const pyCode = `
import json
from pathlib import Path
from scripts.entity_relationships import (
    build_entity_relationships_snapshot,
    group_context,
    entity_roles,
    instrument_context,
    position_resolution,
    explain,
)
fx = json.loads(Path("tests/fixtures/entity_relationships/frozen_pilot_inputs_2026_12_30.json").read_text(encoding="utf-8"))
snap = build_entity_relationships_snapshot(
    registry_doc=fx["registryDoc"],
    evidence_doc=fx["evidenceDoc"],
    deals_doc=fx["dealsDoc"],
    bdc_doc=fx["bdcDoc"],
    comps_doc=fx["compsDoc"],
    as_of="2026-12-30",
    known_by="2026-12-30",
    public_redaction=True,
)
out = {
    "snapshot": snap,
    "queries": {
        "group_coreweave": group_context(snap, "coreweave"),
        "group_terawulf": group_context(snap, "terawulf"),
        "group_core_scientific": group_context(snap, "core_scientific"),
        "entity_crwv_parent": entity_roles(snap, "ent-coreweave-inc"),
        "entity_google": entity_roles(snap, "ent-google-llc"),
        "entity_terawulf": entity_roles(snap, "ent-terawulf-inc"),
        "ins_ddtl55": instrument_context(snap, "ins-crwv-ddtl-55"),
        "ins_ddtl45": instrument_context(snap, "ins-crwv-ddtl-45"),
        "ins_wulf_hawesville": instrument_context(snap, "cs-wulf-hawesville-google-lease-support"),
        "ins_wulf_revolver": instrument_context(snap, "fac-wulf-2026-revolver-400m"),
        "ins_corz_bridge": instrument_context(snap, "fac-corz-2026-nov-bridge-1125m"),
        "pos_15_confirmed": position_resolution(snap, "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"),
        "pos_21_unresolved": position_resolution(snap, "bdc:2026-09-30:psbd_10q_q3_2026:bdc-pos-21"),
        "pos_14_conflict": position_resolution(snap, "bdc:2026-09-30:ncpif_10q_q3_2026:bdc-pos-14"),
        "pos_25_excluded_null_par": position_resolution(snap, "bdc:2026-09-30:fbcc_10q_q3_2026:bdc-pos-25"),
        "explain_ddtl55_guar": explain(snap, "asr-crwv-ddtl55-parent-guar"),
        "unknown_entity": entity_roles(snap, "ent-does-not-exist"),
    },
}
print(json.dumps(out))
`;
  const stdout = execFileSync("python", ["-c", pyCode], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

test("T16: Python and Node selectors produce bit-for-bit identical outputs across all 5 query types", () => {
  const py = runPythonFrozenBatch();
  const snap = py.snapshot;

  const jsQueries = {
    group_coreweave: groupContext(snap, "coreweave"),
    group_terawulf: groupContext(snap, "terawulf"),
    group_core_scientific: groupContext(snap, "core_scientific"),
    entity_crwv_parent: entityRoles(snap, "ent-coreweave-inc"),
    entity_google: entityRoles(snap, "ent-google-llc"),
    entity_terawulf: entityRoles(snap, "ent-terawulf-inc"),
    ins_ddtl55: instrumentContext(snap, "ins-crwv-ddtl-55"),
    ins_ddtl45: instrumentContext(snap, "ins-crwv-ddtl-45"),
    ins_wulf_hawesville: instrumentContext(snap, "cs-wulf-hawesville-google-lease-support"),
    ins_wulf_revolver: instrumentContext(snap, "fac-wulf-2026-revolver-400m"),
    ins_corz_bridge: instrumentContext(snap, "fac-corz-2026-nov-bridge-1125m"),
    pos_15_confirmed: positionResolution(snap, "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"),
    pos_21_unresolved: positionResolution(snap, "bdc:2026-09-30:psbd_10q_q3_2026:bdc-pos-21"),
    pos_14_conflict: positionResolution(snap, "bdc:2026-09-30:ncpif_10q_q3_2026:bdc-pos-14"),
    pos_25_excluded_null_par: positionResolution(snap, "bdc:2026-09-30:fbcc_10q_q3_2026:bdc-pos-25"),
    explain_ddtl55_guar: explain(snap, "asr-crwv-ddtl55-parent-guar"),
    unknown_entity: entityRoles(snap, "ent-does-not-exist"),
  };

  for (const [label, pyRes] of Object.entries(py.queries)) {
    assert.deepStrictEqual(
      jsQueries[label],
      pyRes,
      `Python vs Node parity mismatch on query '${label}'`
    );
  }
});

test("T14 (JS): JS selectors strictly reject mismatched snapshot dates and never substitute latest snapshot", () => {
  const mismatchAsOf = instrumentContext(liveSnapshot, "fac-corz-2026-nov-bridge-1125m", {
    asOf: "2026-12-20",
    knownBy: liveSnapshot.knownBy,
  });
  assert.equal(mismatchAsOf.status, "error");
  assert.equal(mismatchAsOf.error.code, "snapshot_date_mismatch");
  assert.equal(mismatchAsOf.records, null);

  const mismatchKnown = entityRoles(liveSnapshot, "ent-coreweave-inc", {
    asOf: "2026-12-20",
    knownBy: "2026-12-20",
  });
  assert.equal(mismatchKnown.status, "error");
  assert.equal(mismatchKnown.error.code, "snapshot_date_mismatch");

  const futureRange = groupContext(liveSnapshot, "coreweave", {
    asOf: "2027-01-15",
    knownBy: "2026-12-30",
  });
  assert.equal(futureRange.status, "error");
  assert.equal(futureRange.error.code, "invalid_date_range");
});

test("Registry crosswalk alignment: groupIds match js/issuers.js and model profiles match js/gpu_spv_model.js", () => {
  for (const grp of registryDoc.groups) {
    assert.ok(
      ISSUERS_BY_ID.has(grp.groupId),
      `entity_registry groupId '${grp.groupId}' must exist in js/issuers.js ISSUER_REGISTRY`
    );
  }
  for (const mp of registryDoc.modelProfileCrosswalk) {
    if (mp.modelId === "gpu_spv") {
      assert.ok(
        Object.prototype.hasOwnProperty.call(FACILITY_PROFILES, mp.profileId),
        `modelProfileCrosswalk profileId '${mp.profileId}' must exist in js/gpu_spv_model.js FACILITY_PROFILES`
      );
      assert.equal(FACILITY_PROFILES[mp.profileId].dealId, mp.dealId);
      assert.equal(mp.navigationOnly, true);
    }
  }
});

test("T17 (JS): Existing Phase 2.5 canonical search for CRWV, CCAC IV, and Google remains strictly scoped", () => {
  const deals = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "credit_deals.json"), "utf8")).deals;
  const bdc = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "bdc_private_credit.json"), "utf8"));

  const crwvIds = deals.filter((d) => classifyCreditDealMatch(d, "CRWV")).map((d) => d.id);
  const coreweaveIds = deals.filter((d) => classifyCreditDealMatch(d, "CoreWeave")).map((d) => d.id);
  assert.deepStrictEqual(crwvIds, coreweaveIds);
  assert.ok(crwvIds.includes("deal-2026-08-10-crwv-ddtl-55-2600m"));

  const googleIds = deals.filter((d) => classifyCreditDealMatch(d, "Google")).map((d) => d.id);
  assert.ok(googleIds.includes("deal-2026-11-04-wulf-anthropic-google-backstop"));
  assert.ok(!googleIds.includes("deal-2026-10-23-wulf-revolver-upsize-400m"));

  const ccac4Ids = bdc.positions
    .filter((p) => matchesCanonicalSearch([p.borrower, p.tranche, p.spv, p.fund, p.fundLabel], "CCAC IV"))
    .map((p) => p.id);
  assert.equal(ccac4Ids.length, 4);
});
