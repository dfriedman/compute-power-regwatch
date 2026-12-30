import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildMethodologyEvidenceHref,
  buildMethodologyExportCsv,
  buildMethodologyExportObject,
  findCreditSupportRecord,
  findPublishedCreditSupportResult,
  renderMethodologySurface,
  validateCreditSupportConsumerText,
  validateMethodologyResult,
  verifyCreditSupportEvidenceState,
} from "../js/methodology_render.js";
import { runGlobalSearch } from "../js/global_search.js";
import { extractBackstopTag } from "../js/credit_tape.js";
import { buildCsv } from "../js/csv.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const stressRadar = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "stress_radar.json"), "utf8"));
const creditDeals = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "credit_deals.json"), "utf8"));
const bdcData = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "bdc_private_credit.json"), "utf8"));
const compsData = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "dc_loans_comps.json"), "utf8"));
const insurerData = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "insurer_schedule_d.json"), "utf8"));

function parseCsvRows(csvText) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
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
    } else if (ch === "\n") {
      row.push(field);
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

test("credit_support_v1: published result validates and exposes 3 records / 5 normalized claims", () => {
  const csRes = findPublishedCreditSupportResult(stressRadar);
  assert.ok(csRes, "credit_support_v1 must be published in stress_radar.methodologyResults");
  validateMethodologyResult(csRes);
  assert.equal(csRes.recordCount, 3);
  assert.equal(csRes.claimCount, 5);
  assert.equal(
    renderMethodologySurface(csRes, "short_label", "deal-2026-11-04-wulf-anthropic-google-backstop"),
    "Conditional Google lease support · final-hall commencement required per lease."
  );
  assert.equal(csRes.pairSummaryAB.linkedRecordCount, 2);
  assert.equal(csRes.pairSummaryAB.debtFacilityCommitmentUsdM, 400);
  assert.equal(csRes.pairSummaryAB.leaseSupportDebtPrincipalUsdM, null);
  assert.equal(csRes.pairSummaryAB.googleAppliesToRevolver, false);
});

test("credit_support_v1: Global Search and Credit Tape isolate Google lease support from WULF $400M revolver", () => {
  const csRes = findPublishedCreditSupportResult(stressRadar);
  const dataBag = {
    stressRadar,
    creditDeals,
    bdcPrivateCredit: bdcData,
    dcLoansComps: compsData,
    insurerScheduleD: insurerData,
  };

  // Searching "Google" matches Hawesville lease support and NEVER matches WULF $400M revolver!
  const googleRes = runGlobalSearch("Google", dataBag, { booted: true, stressRadar: true });
  const googleCredit = googleRes.groups.find((g) => g.id === "credit");
  assert.ok(googleCredit, "Expected Credit Tape results for Google");
  assert.ok(
    googleCredit.samples.every((s) => !s.href.includes("deal-2026-10-23-wulf-revolver-upsize-400m")),
    "Searching Google must NEVER return TeraWulf's $400M corporate revolver"
  );

  // Searching "WULF" returns both deals with strictly scoped snippets passing consumer validation
  const wulfRes = runGlobalSearch("WULF", dataBag, { booted: true, stressRadar: true });
  const wulfCredit = wulfRes.groups.find((g) => g.id === "credit");
  assert.ok(wulfCredit, "Expected Credit Tape results for WULF");
  const revSample = wulfCredit.samples.find((s) => s.href.includes("deal-2026-10-23-wulf-revolver-upsize-400m"));
  assert.ok(revSample, "Expected WULF revolver in WULF search results");
  validateCreditSupportConsumerText(csRes, "deal-2026-10-23-wulf-revolver-upsize-400m", "global_search.WULF", `${revSample.title} ${revSample.sub}`);
  assert.ok(!/google|alphabet/i.test(`${revSample.title} ${revSample.sub}`), "WULF revolver search snippet must not mention Google");

  const leaseSample = wulfCredit.samples.find((s) => s.href.includes("deal-2026-11-04-wulf-anthropic-google-backstop"));
  assert.ok(leaseSample, "Expected Hawesville lease support in WULF search results");
  assert.ok(
    leaseSample.sub.includes("Conditional Google lease support · final-hall commencement required per lease."),
    "Hawesville search snippet must render the approved short label"
  );

  // Credit Tape backstop badge tags also preserve exact legal scope
  const leaseDeal = creditDeals.deals.find((d) => d.id === "deal-2026-11-04-wulf-anthropic-google-backstop");
  const revDeal = creditDeals.deals.find((d) => d.id === "deal-2026-10-23-wulf-revolver-upsize-400m");
  const corzDeal = creditDeals.deals.find((d) => d.id === "deal-2026-11-30-corz-bridge-ddtl");
  assert.equal(extractBackstopTag(leaseDeal).label, "Conditional Google Support");
  assert.equal(extractBackstopTag(revDeal).label, "Subsidiary Guaranteed");
  assert.equal(extractBackstopTag(corzDeal).label, "Parent + Sub. Guarantee");
});

test("credit_support_v1: Acceptance Test #9 — mutating ONLY a search snippet fails that consumer even when full record is valid", () => {
  const csRes = findPublishedCreditSupportResult(stressRadar);
  const fullRec = findCreditSupportRecord(stressRadar, "deal-2026-10-23-wulf-revolver-upsize-400m");
  assert.ok(fullRec && fullRec.googleLeaseSupportApplies === false, "Underlying full record must remain valid");

  // Mutate ONLY the search snippet consumer output -> MUST FAIL!
  assert.throws(
    () =>
      validateCreditSupportConsumerText(
        csRes,
        "deal-2026-10-23-wulf-revolver-upsize-400m",
        "global_search.snippet",
        "Google guarantees TeraWulf's $400M revolver"
      ),
    /violated legal scope isolation/i
  );

  // Repair consumer back to renderMethodologySurface -> PASSES!
  const repaired = renderMethodologySurface(csRes, "search", "deal-2026-10-23-wulf-revolver-upsize-400m");
  assert.equal(
    validateCreditSupportConsumerText(csRes, "deal-2026-10-23-wulf-revolver-upsize-400m", "global_search.snippet", repaired),
    true
  );
});

test("credit_support_v1: parsed JSON and CSV exports preserve every scoped legal relationship offline", () => {
  const csRes = findPublishedCreditSupportResult(stressRadar);
  const jsonText = JSON.stringify(buildMethodologyExportObject(csRes), null, 2);
  const parsedJson = JSON.parse(jsonText);
  assert.equal(parsedJson.ruleId, "credit_support_v1");
  assert.equal(parsedJson.recordCount, 3);
  assert.equal(parsedJson.claimCount, 5);
  assert.equal(parsedJson.pairSummaryAB.googleAppliesToRevolver, false);

  // Serialize to real RFC-4180 CSV via js/csv.js and re-parse offline
  const { headers, rows } = buildMethodologyExportCsv(csRes);
  const csvText = buildCsv(headers, rows).replace(/^\uFEFF/, "");
  const parsedCsv = parseCsvRows(csvText);
  assert.equal(parsedCsv.length, 6, "Expected 1 header row + 5 normalized claim rows in CSV");
  const idx = (col) => parsedCsv[0].indexOf(col);
  const dataRows = parsedCsv.slice(1);

  const cbRows = dataRows.filter((r) => r[idx("transactionId")] === "deal-2026-11-04-wulf-anthropic-google-backstop");
  assert.equal(cbRows.length, 3, "Expected 3 separate Hawesville lease rows (CB-1, CB-2, CB-3)");
  assert.deepEqual(
    cbRows.map((r) => r[idx("leaseCode")]),
    ["CB-1", "CB-2", "CB-3"]
  );
  for (const r of cbRows) {
    assert.equal(r[idx("operativeStatus")], "pending_conditions");
    assert.equal(r[idx("amountStatus")], "formula_missing_inputs");
    assert.equal(r[idx("terminationFeeUsdM")], "", "Hawesville CSV must not invent a numeric termination fee");
    assert.equal(r[idx("hardCapUsdM")], "", "Hawesville CSV must not invent a numeric debt cap");
  }

  const revRow = dataRows.find((r) => r[idx("transactionId")] === "deal-2026-10-23-wulf-revolver-upsize-400m");
  assert.ok(revRow, "Expected WULF revolver row in CSV");
  assert.equal(revRow[idx("googleLeaseSupportApplies")], "false");
  assert.equal(revRow[idx("operativeStatus")], "in_force");
  assert.equal(revRow[idx("collateralReleaseEvidenceStatus")], "explicit_absence_within_scope");
  assert.equal(revRow[idx("collateralReleaseOperativeStatus")], "pending_conditions");
  assert.equal(revRow[idx("commitmentUsdM")], "400.000");
  assert.equal(revRow[idx("drawnCashUsdM")], "0.000");
  assert.equal(revRow[idx("issuedLcsUsdM")], "74.200");
  assert.equal(revRow[idx("balanceAsOfDate")], "2026-09-30");
  assert.equal(revRow[idx("uncommittedAccordionUsdM")], "150.000");
  assert.ok(!/google|alphabet/i.test(revRow[idx("supportProvider")]), "WULF revolver CSV supportProvider must not cite Google");

  const corzRow = dataRows.find((r) => r[idx("transactionId")] === "deal-2026-11-30-corz-bridge-ddtl");
  assert.ok(corzRow, "Expected CORZ bridge row in CSV");
  assert.equal(corzRow[idx("operativeStatus")], "in_force");
  assert.equal(corzRow[idx("commitmentUsdM")], "1125.000");
  assert.equal(corzRow[idx("drawnPrincipalUsdM")], "1125.000");
  assert.equal(corzRow[idx("balanceAsOfDate")], "2026-12-18");
  assert.equal(corzRow[idx("balanceSourceRule")], "refinancing_exposure_v1");
  assert.equal(corzRow[idx("hardCapUsdM")], "", "CORZ CSV must not infer a hard dollar cap from drawn balance");

  assert.ok(
    cbRows[0][idx("creditImplication")].includes("100% of the proceeds"),
    "Hawesville CSV must include plain-English creditImplication"
  );

  // Also check evidenceHref builds valid hash route
  const href = buildMethodologyEvidenceHref(csRes, "pair_ab");
  assert.ok(href.includes("ids=deal-2026-11-04-wulf-anthropic-google-backstop%2Cdeal-2026-10-23-wulf-revolver-upsize-400m"));
  assert.ok(href.includes("rule=credit_support_v1"));
});

test("credit_support_v1: URL vintage verifier blocks Dec 15 cutoff, stale version, stale snapshot & unscoped deals", () => {
  const csRes = findPublishedCreditSupportResult(stressRadar);
  const baseArgs = {
    stressRadar,
    deals: creditDeals.deals,
    requestedIds: csRes.scopedDealIds,
    requestedVersion: csRes.ruleVersion,
    requestedCutoff: csRes.cutoffDate,
    requestedSnapshot: csRes.snapshot,
  };

  const okExact = verifyCreditSupportEvidenceState(baseArgs);
  assert.equal(okExact.state, "verified");
  assert.equal(okExact.vintageStatus, "exact_vintage");

  const staleCut = verifyCreditSupportEvidenceState({ ...baseArgs, requestedCutoff: "2026-12-15" });
  assert.equal(staleCut.state, "mismatch");
  assert.equal(staleCut.mismatchCode, "stale_cutoff");
  assert.ok(staleCut.verifiedHref.includes(`cutoff=${csRes.cutoffDate}`));

  const staleVer = verifyCreditSupportEvidenceState({ ...baseArgs, requestedVersion: "0.9.0" });
  assert.equal(staleVer.state, "mismatch");
  assert.equal(staleVer.mismatchCode, "stale_version");

  const staleSnap = verifyCreditSupportEvidenceState({ ...baseArgs, requestedSnapshot: "2026-12-20" });
  assert.equal(staleSnap.state, "mismatch");
  assert.equal(staleSnap.mismatchCode, "stale_snapshot");

  const badScope = verifyCreditSupportEvidenceState({
    ...baseArgs,
    requestedIds: ["deal-2026-07-28-glxy-helios-ii-3507m"],
  });
  assert.equal(badScope.state, "mismatch");
  assert.equal(badScope.mismatchCode, "invalid_deal_scope");
});
