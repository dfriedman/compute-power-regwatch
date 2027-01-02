import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCatalystSnapshots } from "./catalyst_fixture.mjs";

import { matchesSearch } from "../js/filters.js";
import { classifyCreditDealMatch, dedupeRecordsById, parseSearchQuery } from "../js/issuers.js";
import { buildSignalActionLinks } from "../js/stress_radar.js";
import { deriveDynamicDocketStatus, docketStageIndex } from "../js/render.js";
import { matchesWatchlistDeadline, matchesWatchlistDocket, matchesWatchlistEvent } from "../js/watchlist.js";
import { buildMultiDeadlineIcsContent } from "../js/ics.js";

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

test("P1.1: live catalysts reconcile to eligible deadlines and active deals at feed asOf", () => {
  const radar = loadJson("stress_radar.json");
  const { deadlines } = loadJson("deadlines.json");
  const { deals } = loadJson("credit_deals.json");
  const { bridges2026 } = loadJson("dc_loans_comps.json");
  const inactive = new Set(["retired", "inactive", "repaid", "terminated", "cancelled", "extinguished"]);
  const retired = (row) => inactive.has((row.lifecycleStatus || "").toLowerCase());
  const retiredIds = new Set(bridges2026.filter(retired).map((b) => b.facilityId).filter(Boolean));
  const active = deals.filter((d) => !retired(d) && !retiredIds.has(d.facilityId));

  // Match by deadline, since several dates can share the same docket.
  const start = Date.parse(radar.asOf);
  assert.equal(new Date(start).toISOString().slice(0, 10), radar.asOf);
  const expected = [];
  const signals = radar.signals.filter((s) => s.bucket === "reg_catalysts");
  for (const dl of deadlines) {
    const days = (Date.parse(dl.date) - start) / 86400000;
    if (!(days >= 0 && days <= 90) || dl.reviewStatus === "rejected" ||
        !["upcoming", "extended"].includes(dl.status) || !dl.docketId) continue;
    const linked = active.filter((d) => d.relatedDocketId === dl.docketId);
    if (!linked.length) continue;
    const id = `sig-cat-${dl.id}`;
    expected.push(id);
    const signal = signals.find((s) => s.id === id);
    assert.ok(signal, `Missing eligible catalyst ${id}`);
    assert.equal(signal.scheduledDate, dl.date);
    assert.equal(signal.calculatedAt, radar.asOf);
    assert.equal(signal.docketId, dl.docketId);
    const ref = signal.targetRef;
    assert.equal(ref.kind, "docket");
    assert.equal(ref.docketId, dl.docketId);
    assert.deepEqual([...ref.dealIds].sort(), linked.map((d) => d.id).sort());
    const principal = linked.filter((d) => d.amountUsdM > 0).length;
    const other = linked.length - principal;
    assert.equal(ref.dealCount, linked.length);
    assert.equal(ref.principalDealCount, principal);
    assert.equal(ref.nonPrincipalCount, other);
    if (other) {
      assert.ok(signal.metric.startsWith(`${principal} amount-bearing financing`));
      assert.ok(signal.metric.endsWith(`+ ${other} ${other === 1 ? "lease/backstop" : "leases/backstops"} (no principal)`));
    }
    const [proceeding, records] = buildSignalActionLinks(signal);
    assert.equal(proceeding.href, `#dockets/${encodeURIComponent(dl.docketId)}`);
    assert.equal(records.href, `#exposure?mode=credit&ids=${encodeURIComponent(ref.dealIds.join(","))}`);
    const noun = other ? "record" : "financing";
    assert.equal(records.label, `View ${linked.length} linked ${noun}${linked.length === 1 ? "" : "s"}`);
  }
  assert.deepEqual(signals.map((s) => s.id).sort(), expected.sort());
  assert.equal(radar.summary.imminentCatalystsCount, expected.length);
});

test("P1.1: catalysts enter at 90 days and leave the day after their UTC deadline", () => {
  const va = "sig-cat-dl-2027-01-01-va-gs5-effective";
  const cftc = "sig-cat-dl-2027-01-08-cftc-nymex-review-ends";
  const ferc = "sig-cat-dl-2027-01-15-ferc-er27-531-pjm-fast-energization-comments";
  const cases = {
    "2026-10-02": [],
    "2026-10-03": [va],
    "2027-01-01": [va, cftc, ferc],
    "2027-01-02": [cftc, ferc],
    "2027-01-08": [cftc, ferc],
    "2027-01-09": [ferc],
    "2027-01-15": [ferc],
    "2027-01-16": [],
  };
  const dates = Object.keys(cases);
  const snapshots = buildCatalystSnapshots(...dates);
  for (const [index, date] of dates.entries()) {
    const snapshot = snapshots[index];
    assert.equal(snapshot.asOf, date);
    const ids = snapshot.signals.filter((s) => s.bucket === "reg_catalysts").map((s) => s.id);
    assert.deepEqual(ids.sort(), [...cases[date]].sort(), date);
    assert.equal(snapshot.summary.imminentCatalystsCount, ids.length);
  }

  const sr = snapshots[dates.indexOf("2027-01-01")];
  // Specific Dominion & FERC catalyst assertions (B6 + Retest #5 non-principal separation)
  const vaCat = sr.signals.find((s) => s.docketId === "va-scc-pur-2025-00058-dominion-gs5");
  assert.ok(vaCat, "Expected Virginia Dominion catalyst signal");
  const vaLinks = buildSignalActionLinks(vaCat);
  assert.equal(vaLinks[0].href, "#dockets/va-scc-pur-2025-00058-dominion-gs5");
  assert.ok(vaLinks[1].label.includes("linked financings"), `Expected 'linked financings' CTA, got ${vaLinks[1].label}`);

  const fercCat = sr.signals.find((s) => s.docketId === "ferc-er27-531-pjm-fast-energization");
  assert.ok(fercCat, "Expected FERC ER27-531 catalyst signal");
  assert.ok(
    fercCat.metric.includes("1 amount-bearing financing") && fercCat.metric.includes("1 lease/backstop (no principal)"),
    `FERC catalyst must separate revolver vs. lease/backstop, got: ${fercCat.metric}`
  );
  const fercLinks = buildSignalActionLinks(fercCat);
  assert.equal(fercLinks[1].label, "View 2 linked records");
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
    if (sig.bucket === "reg_catalysts") {
      assert.ok(sig.scheduledDate, `Catalyst signal ${sig.id} missing scheduledDate`);
      assert.equal(sig.observedDate, null, `Future catalyst ${sig.id} must not set observedDate`);
      assert.ok(
        !String(sig.metric || "").toLowerCase().includes("exposed"),
        `Catalyst ${sig.id} metric must not claim dollar amounts are 'exposed'`
      );
      assert.ok(
        String(sig.metric || "").includes("aggregate deal size"),
        `Catalyst ${sig.id} metric should state aggregate deal size`
      );
    } else {
      assert.ok(sig.observedDate, `Signal ${sig.id} missing observedDate`);
    }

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

  // Specific A01 / A02 / B7 CCAC IV & DDTL V-V assertions
  const ccacSig = sr.signals.find((s) => s.id === "sig-disp-ccac-iv");
  assert.ok(ccacSig, "Expected sig-disp-ccac-iv");
  assert.equal(ccacSig.targetRef.medianFvPct, 100.89);
  assert.equal(ccacSig.targetRef.weightedFvPct, 99.49);
  assert.equal(ccacSig.targetRef.exOutlierDispersionBps, 379, "CCAC IV must expose 379 bps ex-GECC sensitivity");
  assert.ok(
    !String(ccacSig.detail || "").toLowerCase().includes("identical tranche"),
    "CCAC IV must not claim 'identical tranche' given GECC May 2030 vs. May 2029 maturity discrepancy"
  );
  assert.ok(
    /\b379 bps?\b/.test(String(ccacSig.qualificationNote || "")) &&
      String(ccacSig.qualificationNote || "").includes("2030-05-16"),
    "CCAC IV must carry Report 06 maturity-discrepancy caveat"
  );
  const ccacLinks = buildSignalActionLinks(ccacSig);
  assert.equal(ccacLinks.length, 2);
  assert.equal(ccacLinks[0].label, "Compare 4 marks");
  assert.ok(
    ccacLinks[0].href.includes("view=positions") &&
      ccacLinks[0].href.includes("tranche=CCAC_IV") &&
      ccacLinks[0].href.includes("rule=bdc_population_v1") &&
      ccacLinks[0].href.includes("scope=eligible_marks")
  );
  assert.equal(ccacLinks[1].label, "Open tranche view");
  assert.ok(
    ccacLinks[1].href.includes("view=tranches") &&
      ccacLinks[1].href.includes("tranche=CCAC_IV") &&
      ccacLinks[1].href.includes("rule=bdc_population_v1")
  );

  const ddtlVvSig = sr.signals.find((s) => s.id === "sig-disp-ddtl-vv-550");
  assert.ok(ddtlVvSig, "Expected sig-disp-ddtl-vv-550");
  assert.equal(ddtlVvSig.targetRef.positionCount, 11);
  assert.equal(ddtlVvSig.targetRef.normalizedMarkCount, 10);
  const ddtlVvLinks = buildSignalActionLinks(ddtlVvSig);
  assert.equal(ddtlVvLinks[0].label, "Compare 10 marks", "DDTL V-V must compare 10 normalized marks");
  assert.ok(ddtlVvLinks[0].href.includes("scope=eligible_marks") && ddtlVvLinks[0].href.includes("rule=bdc_population_v1"));
  assert.equal(ddtlVvLinks[1].label, "View 11 positions", "DDTL V-V must view all 11 positions");
  assert.ok(ddtlVvLinks[1].href.includes("scope=all_observed") && ddtlVvLinks[1].href.includes("rule=bdc_population_v1"));

  // Specific Refinancing Exposure v1 reconciliation (retires legacy $4.425B / refiWall2027UsdM)
  assert.equal(sr.summary.prospectiveRefiCount, 2);
  assert.equal(sr.summary.refiWallBucketCardCount, 3);
  assert.equal(sr.summary.refiWall2027CommittedUsdM, 4625.0);
  assert.equal(sr.summary.refiWall2027CommittedAtSigningUsdM, 4625.0);
  assert.equal(sr.summary.refiWall2027VerifiedPrincipalSubtotalUsdM, 1125.0);
  assert.equal(sr.summary.refiWall2027CombinedPrincipalDueUsdM, null);
  assert.equal(sr.summary.refiWall2027CombinedPrincipalStatus, "unverified");
  assert.equal(sr.summary.refiWall2027DrawnOrMaturingUsdM, undefined);
  assert.equal(sr.summary.refiWall2027UsdM, undefined);
  assert.equal(sr.summary.historicalBridgeDragUsdM, 12.6);
  const corzSig = sr.signals.find((s) => s.id === "sig-bridge-corz-active");
  assert.ok(corzSig && corzSig.headline.includes("$1.125B"), `CORZ $1,125M must format exact $1.125B, got: ${corzSig?.headline}`);
  const corzLinks = buildSignalActionLinks(corzSig);
  assert.equal(
    corzLinks[0].href,
    "#exposure?mode=comps&tab=bridges&issuer=CORZ&facility=fac-corz-2026-nov-bridge-1125m",
    `CORZ stress card must route to exact November bridge by facilityId, got: ${corzLinks[0].href}`
  );
  const dragSig = sr.signals.find((s) => s.id === "sig-bridge-extinguishment-drag");
  assert.ok(dragSig && dragSig.detail.includes("$4.625B") && dragSig.headline.includes("$12.6M"), `Refi drag card must reflect $4.625B committed and $12.6M exact-summed extinguishment, got: ${dragSig?.headline}`);

  // Specific Retest #3 Pricing & OID evidentiary standard assertions
  const gapSig = sr.signals.find((s) => s.id === "sig-crwv-holdco-spv-gap");
  assert.ok(gapSig && gapSig.metric.includes("13.9–17.9 pt observed price gap") && gapSig.metric.includes("15.55–17.90 pts"));
  const gapLinks = buildSignalActionLinks(gapSig);
  assert.ok(gapLinks.some((l) => l.label === "Inspect cross-fund marks"), "Must include cross-fund marks CTA");
  assert.ok(gapLinks.some((l) => l.label === "Inspect GECC marks" && l.href.includes("q=GECC")), "Must include within-GECC CTA");

  const cpnSig = sr.signals.find((s) => s.id === "sig-coupon-gap-glxy-hut-v1");
  const cpnHeld = (sr.heldMetrics || []).find((h) => h && h.ruleId === "coupon_gap_v1");
  if (cpnSig) {
    assert.ok(cpnSig.methodologyResult && cpnSig.methodologyResult.ruleId === "coupon_gap_v1");
    assert.ok(cpnSig.headline.includes("371 bp coupon gap"));
    assert.ok(cpnSig.detail.includes("cannot establish how much of the gap reflects tenant credit"));
    assert.ok(
      cpnSig.methodologyResult.separateRelatedMeasure?.reconciliationNote?.includes("387.53 bp"),
      "coupon_gap_v1 must carry Report 01 two-step YTM reconciliation"
    );
  } else {
    assert.ok(cpnHeld && cpnHeld.status === "held" && cpnHeld.holdReason, "Omitted coupon_gap_v1 must record a heldMetrics entry");
  }

  const apldOid = sr.signals.find((s) => s.id === "sig-oid-deal-2026-12-14-apld-computeco4-notes");
  assert.ok(apldOid && apldOid.metric.includes("4.393 pt OID discount"));
  assert.ok(apldOid.detail.includes("hypothesis") && apldOid.detail.includes("undisclosed parent support is distinct from confirmed absence"));
});

function deriveIndependentCrwvPairs(deals) {
  const pairs = [];
  for (const d of deals) {
    const ticker = String(d.ticker || "").toUpperCase();
    const issuer = String(d.issuer || "");
    const tenant = String(d.tenant_name || "");
    const backstop = String(d.creditBackstop || "");
    if (ticker === "CRWV" || /\bcoreweave\b/i.test(issuer)) {
      pairs.push([d.id, "borrower"]);
    } else if (/\bcoreweave\b/i.test(tenant)) {
      pairs.push([d.id, "tenant"]);
    } else if (/\bcoreweave\b/i.test(backstop) && !/tighter than coreweave/i.test(backstop)) {
      pairs.push([d.id, "backstop"]);
    }
  }
  return pairs.sort((a, b) => a[0].localeCompare(b[0]));
}

test("QA A1: Unified Credit Tape selector matches dated historical fixture (3 borrower + 1 tenant, drops IREN false positive) and reconciles live tape independently", () => {
  // 1. Dated historical fixture: 3 borrower + 1 Galaxy tenant + IREN false-positive exclusion
  const fxPath = path.join(__dirname, "fixtures", "crwv_search_2026_12_27.json");
  const fx = JSON.parse(fs.readFileSync(fxPath, "utf8"));
  const fxCrwv = fx.deals
    .map((d) => ({ deal: d, m: classifyCreditDealMatch(d, "CRWV") }))
    .filter((x) => x.m)
    .map((x) => [x.deal.id, x.m.role])
    .sort((a, b) => a[0].localeCompare(b[0]));
  const fxName = fx.deals
    .map((d) => ({ deal: d, m: classifyCreditDealMatch(d, "CoreWeave") }))
    .filter((x) => x.m)
    .map((x) => [x.deal.id, x.m.role])
    .sort((a, b) => a[0].localeCompare(b[0]));

  assert.deepEqual(fxCrwv, fx.expectedCrwvPairs, "Fixture CRWV pairs must match historical 3 borrower + 1 tenant expectation");
  assert.deepEqual(fxName, fx.expectedCrwvPairs, "Fixture CoreWeave pairs must match historical 3 borrower + 1 tenant expectation");
  assert.ok(
    !fxCrwv.some(([id]) => id.includes("iren")),
    "IREN Microsoft hardware loan must NOT falsely match CoreWeave/CRWV via editorial commentary"
  );

  // 2. Live tape: independently derive expected (dealId, role) pairs from structured source fields
  const deals = loadJson("credit_deals.json").deals || [];
  const expectedLivePairs = deriveIndependentCrwvPairs(deals);
  const liveCrwvPairs = deals
    .map((d) => ({ deal: d, m: classifyCreditDealMatch(d, "CRWV") }))
    .filter((x) => x.m)
    .map((x) => [x.deal.id, x.m.role])
    .sort((a, b) => a[0].localeCompare(b[0]));
  const liveNamePairs = deals
    .map((d) => ({ deal: d, m: classifyCreditDealMatch(d, "CoreWeave") }))
    .filter((x) => x.m)
    .map((x) => [x.deal.id, x.m.role])
    .sort((a, b) => a[0].localeCompare(b[0]));

  assert.deepEqual(liveCrwvPairs, expectedLivePairs, "Live CRWV (dealId, role) pairs must match independent source classification");
  assert.deepEqual(liveNamePairs, expectedLivePairs, "Live CoreWeave (dealId, role) pairs must match independent source classification");
  assert.ok(
    !liveCrwvPairs.some(([id]) => id.includes("iren")),
    "Live IREN Microsoft hardware loan must NOT falsely match CoreWeave/CRWV"
  );

  // Non-CoreWeave issuer verification (Google backstop & Microsoft tenant)
  const wulfMatches = deals
    .map((d) => ({ deal: d, m: classifyCreditDealMatch(d, "WULF") }))
    .filter((x) => x.m);
  const teraMatches = deals
    .map((d) => ({ deal: d, m: classifyCreditDealMatch(d, "TeraWulf") }))
    .filter((x) => x.m);
  assert.deepEqual(
    wulfMatches.map((x) => [x.deal.id, x.m.role]).sort((a, b) => a[0].localeCompare(b[0])),
    teraMatches.map((x) => [x.deal.id, x.m.role]).sort((a, b) => a[0].localeCompare(b[0])),
    "WULF and TeraWulf must match identical Credit Tape (dealId, role) pairs"
  );
  assert.ok(wulfMatches.length >= 2 && wulfMatches.every((x) => x.m.role === "borrower"));

  const msftMatches = deals
    .map((d) => ({ deal: d, m: classifyCreditDealMatch(d, "MSFT") }))
    .filter((x) => x.m);
  assert.ok(
    msftMatches.some((x) => x.deal.ticker === "IREN" && x.m.role === "tenant"),
    "MSFT query should identify IREN Hardware 3 as a Microsoft tenant-related deal"
  );
});

test("QA A2: Watchlist canonical issuer matching finds CoreWeave deadlines and populates .ics export", () => {
  const dockets = loadJson("dockets.json").dockets || [];
  const docketsById = new Map(dockets.map((d) => [d.id, d]));
  const deadlines = (loadJson("deadlines.json").deadlines || []).filter((d) => d.reviewStatus !== "rejected");
  const events = (loadJson("events.json").events || []).filter((e) => e.reviewStatus !== "rejected");

  const wlCrwv = { dockets: [], tariffs: [], issuers: ["CRWV"] };
  const matchedDl = deadlines.filter((dl) => matchesWatchlistDeadline(dl, docketsById, wlCrwv));
  const matchedDates = matchedDl.map((d) => d.date).sort();
  assert.ok(matchedDates.includes("2027-09-30"), `Watching CRWV must match 2027-09-30 DDTL 4.5 deadline; got ${matchedDates}`);
  assert.ok(matchedDates.includes("2032-12-11"), `Watching CRWV must match 2032-12-11 DDTL 4.5 maturity; got ${matchedDates}`);

  const ics = buildMultiDeadlineIcsContent(matchedDl);
  assert.ok(ics.includes("20270930"), "Exported .ics must include 2027-09-30 deadline");
  assert.ok(ics.includes("20321211"), "Exported .ics must include 2032-12-11 deadline");

  // Retest docket and tariff watches remain intact
  const wlDocket = { dockets: ["va-scc-pur-2025-00058-dominion-gs5"], tariffs: [], issuers: [] };
  assert.ok(dockets.some((dk) => matchesWatchlistDocket(dk, wlDocket)));
  assert.ok(events.some((ev) => matchesWatchlistEvent(ev, docketsById, wlDocket)));
  assert.ok(deadlines.some((dl) => matchesWatchlistDeadline(dl, docketsById, wlDocket)));

  const wlTariff = { dockets: [], tariffs: ["va-scc-pur-2025-00058-dominion-gs5"], issuers: [] };
  assert.ok(deadlines.some((dl) => matchesWatchlistDeadline(dl, docketsById, wlTariff)));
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
