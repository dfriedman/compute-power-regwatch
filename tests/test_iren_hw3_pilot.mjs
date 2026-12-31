import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  applyHw3October1Events,
  entityRoles,
  evaluateHw3CovenantRule,
  evaluateHw3RemarketingRule,
  groupContext,
  instrumentContext,
  reconcileHw3Funding,
} from "../js/entity_relationships.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const LIVE_SNAP = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "entity_relationships.json"), "utf8"));
const EXPECTED = JSON.parse(
  fs.readFileSync(path.join(ROOT, "tests", "fixtures", "entity_relationships", "frozen_iren_hw3_expected_s1_s8.json"), "utf8")
);

test("IREN HW3 (JS): A01–A11 reconciliation, October 1 idempotent replay, remarketing/covenant boundaries, and bit-for-bit Python↔JS parity", () => {
  // 1. Live snapshot reconciles exact Sep 30 numbers and exposes two Oct 1 subsequent events separately
  const rec = reconcileHw3Funding(LIVE_SNAP);
  assert.equal(rec.status, "ok");
  assert.equal(rec.rows.contractual_capacity.ddtl, EXPECTED.september30_2026.contractualCapacityUsdM.ddtl);
  assert.equal(rec.rows.contractual_capacity.uspp, EXPECTED.september30_2026.contractualCapacityUsdM.uspp);
  assert.equal(rec.rows.contractual_capacity.package, EXPECTED.september30_2026.contractualCapacityUsdM.package);
  assert.equal(rec.rows.cumulative_funded_or_issued.package, EXPECTED.september30_2026.cumulativeFundedOrIssuedUsdM.package);
  assert.equal(rec.rows.remaining_commitment.package, EXPECTED.september30_2026.remainingCommitmentsUsdM.package);
  assert.equal(rec.rows.outstanding_principal.package, EXPECTED.september30_2026.outstandingPrincipalUsdM.package);
  assert.equal(rec.rows.escrow_restricted_proceeds.ddtl, null);
  assert.equal(rec.rows.escrow_restricted_proceeds.uspp, EXPECTED.september30_2026.restrictedEscrowUsdM.uspp);
  assert.equal(rec.rows.funded_less_principal_derived.package, EXPECTED.september30_2026.fundedLessPrincipalDerivedUsdM.package);
  assert.equal(rec.subsequentEvents.length, 2);

  // 2. Idempotent Oct 1 replay (A05)
  const octOnce = applyHw3October1Events(rec, rec.subsequentEvents);
  const octTwice = applyHw3October1Events(rec, [...rec.subsequentEvents, ...rec.subsequentEvents]);
  assert.equal(octOnce.escrowReleasedUsdM, 525);
  assert.equal(octOnce.postEventRestrictedEscrowUsdM, 525);
  assert.equal(octOnce.newUsppIssuedPrincipalUsdM, 0);
  assert.equal(octOnce.newDdtlBorrowingUsdM, 388);
  assert.equal(octOnce.octoberTotalPrincipalUsdM, null);
  assert.equal(octTwice.escrowReleasedUsdM, 525);
  assert.equal(octTwice.newDdtlBorrowingUsdM, 388);
  assert.equal(octTwice.skippedDuplicateEventKeys.length, 2);

  // 3. High-value reader test (A08) & Tranche/Hedge/MSA isolation (A09)
  const readerQ = evaluateHw3RemarketingRule({ trancheId: "T2", notesInEscrowOnly: true });
  assert.equal(readerQ.verdict, "insufficient_evidence");
  assert.equal(readerQ.debtLimbTriggered, false);
  assert.equal(readerQ.refundLimbTriggered, false);
  assert.equal(readerQ.estimatedDollarLossUsdM, null);

  const t1Acc = evaluateHw3RemarketingRule({ trancheId: "T1", trancheAccepted: true, hedgeTransferredTranches: ["T1"], managerServiceFailure: true });
  assert.equal(t1Acc.verdict, "released_for_tranche_only");
  assert.equal(t1Acc.otherTranches.T2, "unchanged_separate_state");
  assert.equal(t1Acc.hedgeSupportStateByTranche.T1, "transferred_to_secured_structure");
  assert.equal(t1Acc.hedgeSupportStateByTranche.T2, "interim_parent_support_unconfirmed_transfer");
  assert.equal(t1Acc.msaDebtGuaranteeCreated, false);

  // 4. Strict covenant boundaries (A10)
  assert.equal(evaluateHw3CovenantRule({ rule: "dscr_min_105", dscr: 1.05 }).triggered, false);
  assert.equal(evaluateHw3CovenantRule({ rule: "dscr_min_105", dscr: 1.049 }).triggered, true);
  assert.equal(evaluateHw3CovenantRule({ rule: "cash_trap", dscr: 1.08, consecutiveMonths: 1 }).cashTrapPrepaymentEventTriggered, false);
  assert.equal(evaluateHw3CovenantRule({ rule: "cash_trap", dscr: 1.08, consecutiveMonths: 6 }).cashTrapPrepaymentEventTriggered, true);
  assert.equal(evaluateHw3CovenantRule({ rule: "resizing_120", projectedDscr: 1.2 }).triggered, false);
  assert.equal(evaluateHw3CovenantRule({ rule: "ltc_65", aggregateDebtUsdM: 520, infraCapexUsdM: 1000, gpuDepreciatedAmountUsdM: 200 }).triggered, false);

  // 5. Bit-for-bit Python <-> JS parity on IREN Hardware 3 selectors & evaluators
  const pyOut = execFileSync(
    "python",
    [
      "-c",
      `
import json
from pathlib import Path
from scripts.entity_relationships import (
    group_context, entity_roles, instrument_context,
    reconcile_hw3_funding, apply_hw3_october1_events,
    evaluate_hw3_remarketing_rule, evaluate_hw3_covenant_rule,
)
snap = json.loads(Path("data/entity_relationships.json").read_text(encoding="utf-8"))
rec = reconcile_hw3_funding(snap)
out = {
    "grp": group_context(snap, "iren"),
    "parent": entity_roles(snap, "ent-iren-limited"),
    "spv": entity_roles(snap, "ent-iren-hw3-llc"),
    "ddtl": instrument_context(snap, "ins-iren-hw3-ddtl"),
    "uspp": instrument_context(snap, "ins-iren-hw3-uspp"),
    "remkt": instrument_context(snap, "ins-iren-hw3-guar-remarketing"),
    "rec": rec,
    "oct": apply_hw3_october1_events(rec, rec["subsequentEvents"] + rec["subsequentEvents"]),
    "rmkRule": evaluate_hw3_remarketing_rule({"trancheId": "T2", "notesInEscrowOnly": True}),
    "covRule": evaluate_hw3_covenant_rule({"rule": "cash_trap", "dscr": 1.08, "consecutiveMonths": 1}),
}
print(json.dumps(out, sort_keys=True))
`,
    ],
    { cwd: ROOT, encoding: "utf8" }
  );
  const py = JSON.parse(pyOut);
  const jsOut = {
    grp: groupContext(LIVE_SNAP, "iren"),
    parent: entityRoles(LIVE_SNAP, "ent-iren-limited"),
    spv: entityRoles(LIVE_SNAP, "ent-iren-hw3-llc"),
    ddtl: instrumentContext(LIVE_SNAP, "ins-iren-hw3-ddtl"),
    uspp: instrumentContext(LIVE_SNAP, "ins-iren-hw3-uspp"),
    remkt: instrumentContext(LIVE_SNAP, "ins-iren-hw3-guar-remarketing"),
    rec,
    oct: octTwice,
    rmkRule: readerQ,
    covRule: evaluateHw3CovenantRule({ rule: "cash_trap", dscr: 1.08, consecutiveMonths: 1 }),
  };

  assert.deepEqual(jsOut, py, "Python and Node IREN Hardware 3 selectors and evaluators must match bit-for-bit");
});
