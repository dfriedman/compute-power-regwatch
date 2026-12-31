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

function runPythonParityScenarios() {
  const pyCode = `
import copy, json
from pathlib import Path
from scripts.entity_relationships import (
    build_entity_relationships_snapshot,
    classify_maturity_precision,
    format_accession,
    make_position_key,
    normalize_cik,
    normalize_spv_label,
    group_context,
    entity_roles,
    instrument_context,
    position_resolution,
    explain,
)
from scripts.build_entity_relationships import _load_inputs
fx = dict(zip(["registryDoc", "evidenceDoc", "dealsDoc", "bdcDoc", "compsDoc"], _load_inputs(Path("."))))

def make_reviewed(base_fx):
    r = copy.deepcopy(base_fx)
    for a in r["evidenceDoc"].get("assertions") or []:
        if a.get("reviewStatus") == "proposed":
            a["reviewStatus"] = "accepted"
            a["reviewedOn"] = str(a.get("availableOn") or "2026-12-30")
    for d in r["dealsDoc"].get("deals") or []:
        if isinstance(d.get("creditSupport"), dict):
            d["creditSupport"]["reviewStatus"] = "accepted"
            d["creditSupport"]["reviewedOn"] = str(d.get("date") or "2026-12-30")
    funds_by_doc = {f["docId"]: f for f in (r["bdcDoc"].get("funds") or [])}
    xwalk = r["registryDoc"].get("bdcFundEntityCrosswalk") or {}
    rows_by_key = {
        make_position_key(str(p.get("period") or r["bdcDoc"].get("asOf")), str(p["docId"]), str(p["id"])): p
        for p in (r["bdcDoc"].get("positions") or [])
    }
    for k, dec in (r["evidenceDoc"].get("bdcPositionDecisions") or {}).items():
        if dec.get("resolution") == "confirmed" and dec.get("reviewStatus") == "proposed":
            dec["reviewStatus"] = "accepted"
            dec["decidedOn"] = "2026-12-30"
            row = rows_by_key.get(k)
            if row:
                fd = funds_by_doc.get(row["docId"], {})
                veh = str(row.get("vehicle") or "direct_bdc")
                dec["reviewedSourceBasis"] = {
                    "positionKey": k,
                    "sourcePositionId": row["id"],
                    "docId": row["docId"],
                    "accessionNumber": format_accession(fd.get("latestAccession") or ""),
                    "sourceUrl": str(fd.get("sourceUrl") or row.get("sourceUrl") or ""),
                    "filingCik": normalize_cik(fd.get("cik") or row.get("cik")),
                    "period": str(row.get("period") or r["bdcDoc"].get("asOf")),
                    "holderEntityId": xwalk.get(row.get("fund")),
                    "holderFund": row.get("fund"),
                    "vehicle": veh,
                    "holdingBasis": "look_through_unconsolidated_jv" if veh == "unconsolidated_jv" else "direct",
                    "jvOwnershipPct": float(row.get("jvOwnershipPct", 100)),
                    "normalizedObligor": normalize_spv_label(str(row.get("spv") or "")),
                    "tranche": row.get("tranche"),
                    "seniority": row.get("seniority"),
                    "rateType": row.get("rateType"),
                    "spreadBps": row.get("spreadBps"),
                    "maturity": row.get("maturity"),
                    "maturityPrecision": classify_maturity_precision(row.get("maturity")),
                }
                if dec.get("targetId"):
                    dec["reviewedTargetBasis"] = {
                        "targetType": dec.get("targetType") or "instrument",
                        "targetId": dec["targetId"],
                        "targetKind": "facility",
                        "targetProfileId": dec["targetId"],
                    }
    return r

def build_it(f, as_of="2026-12-30", known_by=None):
    return build_entity_relationships_snapshot(
        registry_doc=f["registryDoc"],
        evidence_doc=f["evidenceDoc"],
        deals_doc=f["dealsDoc"],
        bdc_doc=f["bdcDoc"],
        comps_doc=f["compsDoc"],
        as_of=as_of,
        known_by=known_by or as_of,
        public_redaction=True,
    )

def std_queries(s):
    return {
        "group_coreweave": group_context(s, "coreweave"),
        "group_terawulf": group_context(s, "terawulf"),
        "group_core_scientific": group_context(s, "core_scientific"),
        "entity_crwv_parent": entity_roles(s, "ent-coreweave-inc"),
        "entity_google": entity_roles(s, "ent-google-llc"),
        "entity_terawulf": entity_roles(s, "ent-terawulf-inc"),
        "entity_bdc_aci": entity_roles(s, "ent-bdc-aci"),
        "ins_ddtl55": instrument_context(s, "ins-crwv-ddtl-55"),
        "ins_ddtl55_parent_guar": instrument_context(s, "ins-crwv-ddtl-55-parent-guar"),
        "ins_ddtl45": instrument_context(s, "ins-crwv-ddtl-45"),
        "ins_ddtl45_ltd_guar": instrument_context(s, "ins-crwv-ddtl-45-ltd-guar"),
        "ins_wulf_hawesville": instrument_context(s, "cs-wulf-hawesville-google-lease-support"),
        "ins_wulf_cb1": instrument_context(s, "ins-wulf-hawesville-lease-cb1"),
        "ins_wulf_revolver": instrument_context(s, "fac-wulf-2026-revolver-400m"),
        "ins_corz_bridge": instrument_context(s, "fac-corz-2026-nov-bridge-1125m"),
        "pos_15": position_resolution(s, "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"),
        "pos_21": position_resolution(s, "bdc:2026-09-30:psbd_10q_q3_2026:bdc-pos-21"),
        "pos_14": position_resolution(s, "bdc:2026-09-30:ncpif_10q_q3_2026:bdc-pos-14"),
        "pos_25": position_resolution(s, "bdc:2026-09-30:fbcc_10q_q3_2026:bdc-pos-25"),
        "explain_ddtl55_guar": explain(s, "asr-crwv-ddtl55-parent-guar"),
        "explain_map_pos15": explain(s, "map-bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"),
        "unknown_entity": entity_roles(s, "ent-does-not-exist"),
    }

rev = make_reviewed(fx)
snap_live = build_it(fx)
snap_rev = build_it(rev)
snap_rev_sep30 = build_it(rev, as_of="2026-09-30", known_by="2026-12-30")

# QA-2: accepted -> rejected
rev_rej = copy.deepcopy(rev)
rev_rej["evidenceDoc"]["bdcPositionDecisions"]["bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"]["reviewStatus"] = "rejected"
snap_rej = build_it(rev_rej)

# QA-1: accepted -> revised spreadBps=450
rev_reopen = copy.deepcopy(rev)
next(p for p in rev_reopen["bdcDoc"]["positions"] if p["id"] == "bdc-pos-15")["spreadBps"] = 450
snap_reopen = build_it(rev_reopen)

# QA-4: Oct 23 WULF revolver cutoff
snap_oct23 = build_it(rev, as_of="2026-10-23", known_by="2026-10-23")

# QA-4 + QA2-3: Hawesville Dec 15 event disclosed Dec 16 WITH dated synthetic source
rev_dec15 = copy.deepcopy(rev)
lease = next(d for d in rev_dec15["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop")["creditSupport"]["leases"][0]
lease.update(
    firstHallDelivered=True,
    finalHallCommenced=True,
    operativeStatus="in_force",
    csaEffectiveDate="2026-12-15",
    csaEffectiveDisclosedOn="2026-12-16",
    csaEffectiveSource={
        "sourceId": "src-wulf-cb1-final-dec16",
        "url": "https://www.sec.gov/Archives/edgar/data/1083301/000162828026091616/wulf-20261216.htm",
        "accessionNumber": "0001628280-26-091616",
        "exhibit": "Form 8-K (Synthetic CB-1 Final Hall)",
        "locator": "Item 8.01",
        "filedDate": "2026-12-16",
        "excerpt": "Final data hall under CB-1 commenced December 15, 2026.",
        "eventBinding": {
            "leaseCode": "CB-1",
            "leaseInstrumentId": "ins-wulf-hawesville-lease-cb1",
            "eventType": "final_hall_commenced",
            "eventDate": "2026-12-15",
            "disclosedOn": "2026-12-16",
            "clauseOrLocator": "Item 8.01 / Lease CB-1 §3.2",
            "excerpt": "Final data hall under CB-1 commenced December 15, 2026.",
            "reviewStatus": "accepted",
            "reviewedOn": "2026-12-16",
        },
    },
)
snap_haw_dec1 = build_it(rev_dec15, as_of="2026-12-01", known_by="2026-12-01")
snap_haw_dec14 = build_it(rev_dec15, as_of="2026-12-14", known_by="2026-12-16")
snap_haw_dec15 = build_it(rev_dec15, as_of="2026-12-15", known_by="2026-12-16")

# QA2-2: Revisioned decisionHistory accepted Dec 10 -> rejected Dec 20 (queried Dec 15 vs Dec 25)
rev_seq = copy.deepcopy(rev)
k15 = "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"
rev_seq["evidenceDoc"]["bdcPositionDecisions"][k15]["decisionHistory"] = [
    {"decisionId": f"dec-{k15}", "revisionId": f"dec-{k15}-r1", "supersedesRevisionId": None, "decidedOn": "2026-12-10", "resolution": "confirmed", "reviewStatus": "accepted", "targetType": "instrument", "targetId": "ins-crwv-ddtl-55", "basis": "initial_acceptance"},
    {"decisionId": f"dec-{k15}", "revisionId": f"dec-{k15}-r2", "supersedesRevisionId": f"dec-{k15}-r1", "decidedOn": "2026-12-20", "resolution": "rejected", "reviewStatus": "rejected", "targetType": None, "targetId": None, "basis": "subsequent_rejection"},
]
snap_seq_dec15 = build_it(rev_seq, as_of="2026-12-15", known_by="2026-12-15")
snap_seq_dec25 = build_it(rev_seq, as_of="2026-12-25", known_by="2026-12-25")

# QA2-1: Wrong holder, wrong facility, missing basis, future review
rev_wh = copy.deepcopy(rev)
next(p for p in rev_wh["bdcDoc"]["positions"] if p["id"] == "bdc-pos-15")["fund"] = "OCIC"
snap_wh = build_it(rev_wh)
rev_wf = copy.deepcopy(rev)
rev_wf["evidenceDoc"]["bdcPositionDecisions"][k15]["targetId"] = "ins-crwv-converts-2033"
snap_wf = build_it(rev_wf)
rev_fut = copy.deepcopy(rev)
rev_fut["evidenceDoc"]["bdcPositionDecisions"][k15]["decidedOn"] = "2027-01-15"
snap_fut = build_it(rev_fut)

# QA3-3: competing non-superseding decision leaves + Hawesville future reviewedOn
rev_conf = copy.deepcopy(rev)
rev_conf["evidenceDoc"]["bdcPositionDecisions"][k15]["decisionHistory"] = [
    {"decisionId": f"dec-{k15}", "revisionId": f"dec-{k15}-r1a", "supersedesRevisionId": None, "decidedOn": "2026-12-15", "resolution": "rejected", "reviewStatus": "rejected", "targetType": None, "targetId": None, "basis": "branch_a"},
    {"decisionId": f"dec-{k15}", "revisionId": f"dec-{k15}-r1b", "supersedesRevisionId": None, "decidedOn": "2026-12-15", "resolution": "confirmed", "reviewStatus": "accepted", "targetType": "instrument", "targetId": "ins-crwv-ddtl-55", "basis": "branch_b"},
]
snap_conf = build_it(rev_conf)

fx_haw_fut = copy.deepcopy(fx)
hd = next(d for d in fx_haw_fut["dealsDoc"]["deals"] if d["id"] == "deal-2026-11-04-wulf-anthropic-google-backstop")
hd["creditSupport"]["reviewStatus"] = "accepted"
hd["creditSupport"]["reviewedOn"] = "2027-01-15"
snap_haw_fut = build_it(fx_haw_fut)

# QA-4: CORZ bitemporal cutoffs
snap_corz_20_20 = build_it(rev, as_of="2026-12-20", known_by="2026-12-20")
snap_corz_20_21 = build_it(rev, as_of="2026-12-20", known_by="2026-12-21")
snap_corz_17_21 = build_it(rev, as_of="2026-12-17", known_by="2026-12-21")

out = {
    "live_proposed": {"snapshot": snap_live, "queries": std_queries(snap_live)},
    "reviewed_accepted": {"snapshot": snap_rev, "queries": std_queries(snap_rev)},
    "reviewed_sep30": {
        "snapshot": snap_rev_sep30,
        "queries": {
            "ins_ddtl55": instrument_context(snap_rev_sep30, "ins-crwv-ddtl-55"),
            "entity_bdc_aci": entity_roles(snap_rev_sep30, "ent-bdc-aci"),
        },
    },
    "accepted_to_rejected": {
        "snapshot": snap_rej,
        "queries": {
            "pos_15": position_resolution(snap_rej, "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"),
            "ins_ddtl55": instrument_context(snap_rej, "ins-crwv-ddtl-55"),
            "entity_bdc_aci": entity_roles(snap_rej, "ent-bdc-aci"),
            "group_coreweave": group_context(snap_rej, "coreweave"),
            "explain_map_pos15": explain(snap_rej, "map-bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"),
        },
    },
    "accepted_to_reopened": {
        "snapshot": snap_reopen,
        "queries": {
            "pos_15": position_resolution(snap_reopen, "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"),
            "ins_ddtl55": instrument_context(snap_reopen, "ins-crwv-ddtl-55"),
            "entity_bdc_aci": entity_roles(snap_reopen, "ent-bdc-aci"),
            "group_coreweave": group_context(snap_reopen, "coreweave"),
            "explain_map_pos15": explain(snap_reopen, "map-bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15"),
        },
    },
    "oct23_wulf": {
        "snapshot": snap_oct23,
        "queries": {
            "ins_wulf_revolver": instrument_context(snap_oct23, "fac-wulf-2026-revolver-400m"),
            "entity_terawulf": entity_roles(snap_oct23, "ent-terawulf-inc"),
            "group_terawulf": group_context(snap_oct23, "terawulf"),
        },
    },
    "hawesville_dec1": {
        "snapshot": snap_haw_dec1,
        "queries": {
            "ins_wulf_cb1": instrument_context(snap_haw_dec1, "ins-wulf-hawesville-lease-cb1"),
            "ins_wulf_hawesville": instrument_context(snap_haw_dec1, "cs-wulf-hawesville-google-lease-support"),
        },
    },
    "hawesville_dec14_post_disc": {
        "snapshot": snap_haw_dec14,
        "queries": {
            "ins_wulf_cb1": instrument_context(snap_haw_dec14, "ins-wulf-hawesville-lease-cb1"),
            "ins_wulf_hawesville": instrument_context(snap_haw_dec14, "cs-wulf-hawesville-google-lease-support"),
        },
    },
    "hawesville_dec15_post_disc": {
        "snapshot": snap_haw_dec15,
        "queries": {
            "ins_wulf_cb1": instrument_context(snap_haw_dec15, "ins-wulf-hawesville-lease-cb1"),
            "ins_wulf_hawesville": instrument_context(snap_haw_dec15, "cs-wulf-hawesville-google-lease-support"),
        },
    },
    "corz_20_20": {"snapshot": snap_corz_20_20, "queries": {"ins_corz_bridge": instrument_context(snap_corz_20_20, "fac-corz-2026-nov-bridge-1125m")}},
    "corz_20_21": {"snapshot": snap_corz_20_21, "queries": {"ins_corz_bridge": instrument_context(snap_corz_20_21, "fac-corz-2026-nov-bridge-1125m")}},
    "corz_17_21": {"snapshot": snap_corz_17_21, "queries": {"ins_corz_bridge": instrument_context(snap_corz_17_21, "fac-corz-2026-nov-bridge-1125m")}},
    "qa2_seq_dec15": {
        "snapshot": snap_seq_dec15,
        "queries": {
            "pos_15": position_resolution(snap_seq_dec15, k15),
            "ins_ddtl55": instrument_context(snap_seq_dec15, "ins-crwv-ddtl-55"),
            "entity_bdc_aci": entity_roles(snap_seq_dec15, "ent-bdc-aci"),
            "group_coreweave": group_context(snap_seq_dec15, "coreweave"),
            "explain_map_pos15": explain(snap_seq_dec15, f"map-{k15}"),
        },
    },
    "qa2_seq_dec25": {
        "snapshot": snap_seq_dec25,
        "queries": {
            "pos_15": position_resolution(snap_seq_dec25, k15),
            "ins_ddtl55": instrument_context(snap_seq_dec25, "ins-crwv-ddtl-55"),
            "entity_bdc_aci": entity_roles(snap_seq_dec25, "ent-bdc-aci"),
            "group_coreweave": group_context(snap_seq_dec25, "coreweave"),
            "explain_map_pos15": explain(snap_seq_dec25, f"map-{k15}"),
        },
    },
    "qa2_wrong_holder": {"snapshot": snap_wh, "queries": {"pos_15": position_resolution(snap_wh, k15), "ins_ddtl55": instrument_context(snap_wh, "ins-crwv-ddtl-55")}},
    "qa2_wrong_facility": {"snapshot": snap_wf, "queries": {"pos_15": position_resolution(snap_wf, k15), "ins_ddtl55": instrument_context(snap_wf, "ins-crwv-ddtl-55")}},
    "qa2_future_review": {"snapshot": snap_fut, "queries": {"pos_15": position_resolution(snap_fut, k15), "ins_ddtl55": instrument_context(snap_fut, "ins-crwv-ddtl-55")}},
    "qa3_competing_decision_leaves": {"snapshot": snap_conf, "queries": {"pos_15": position_resolution(snap_conf, k15), "ins_ddtl55": instrument_context(snap_conf, "ins-crwv-ddtl-55")}},
    "qa3_hawesville_future_review": {"snapshot": snap_haw_fut, "queries": {"ins_wulf_hawesville": instrument_context(snap_haw_fut, "cs-wulf-hawesville-google-lease-support")}},
}
print(json.dumps(out))
`;
  const stdout = execFileSync("python", ["-c", pyCode], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 40 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

function runJsQuery(snap, label) {
  switch (label) {
    case "group_coreweave": return groupContext(snap, "coreweave");
    case "group_terawulf": return groupContext(snap, "terawulf");
    case "group_core_scientific": return groupContext(snap, "core_scientific");
    case "entity_crwv_parent": return entityRoles(snap, "ent-coreweave-inc");
    case "entity_google": return entityRoles(snap, "ent-google-llc");
    case "entity_terawulf": return entityRoles(snap, "ent-terawulf-inc");
    case "entity_bdc_aci": return entityRoles(snap, "ent-bdc-aci");
    case "ins_ddtl55": return instrumentContext(snap, "ins-crwv-ddtl-55");
    case "ins_ddtl55_parent_guar": return instrumentContext(snap, "ins-crwv-ddtl-55-parent-guar");
    case "ins_ddtl45": return instrumentContext(snap, "ins-crwv-ddtl-45");
    case "ins_ddtl45_ltd_guar": return instrumentContext(snap, "ins-crwv-ddtl-45-ltd-guar");
    case "ins_wulf_hawesville": return instrumentContext(snap, "cs-wulf-hawesville-google-lease-support");
    case "ins_wulf_cb1": return instrumentContext(snap, "ins-wulf-hawesville-lease-cb1");
    case "ins_wulf_revolver": return instrumentContext(snap, "fac-wulf-2026-revolver-400m");
    case "ins_corz_bridge": return instrumentContext(snap, "fac-corz-2026-nov-bridge-1125m");
    case "pos_15": return positionResolution(snap, "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15");
    case "pos_21": return positionResolution(snap, "bdc:2026-09-30:psbd_10q_q3_2026:bdc-pos-21");
    case "pos_14": return positionResolution(snap, "bdc:2026-09-30:ncpif_10q_q3_2026:bdc-pos-14");
    case "pos_25": return positionResolution(snap, "bdc:2026-09-30:fbcc_10q_q3_2026:bdc-pos-25");
    case "explain_ddtl55_guar": return explain(snap, "asr-crwv-ddtl55-parent-guar");
    case "explain_map_pos15": return explain(snap, "map-bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15");
    case "unknown_entity": return entityRoles(snap, "ent-does-not-exist");
    default: throw new Error(`Unknown query label: ${label}`);
  }
}

const scenarios = runPythonParityScenarios();

test("T16 + QA1-QA4: Python and Node selectors produce bit-for-bit identical outputs across all scenarios", () => {
  for (const [scenName, scen] of Object.entries(scenarios)) {
    for (const [qLabel, pyRes] of Object.entries(scen.queries)) {
      const jsRes = runJsQuery(scen.snapshot, qLabel);
      assert.deepStrictEqual(
        jsRes,
        pyRes,
        `Python vs Node parity mismatch on scenario '${scenName}' query '${qLabel}'`
      );
    }
  }
});

test("QA-2 & QA-3 (JS): Live proposed snapshot withholds affirmative claims and internal decision trails, while reviewed snapshot discovers support bidirectionally", () => {
  // Public allowlist: liveSnapshot must leak ZERO decisionHistory, priorReviewedBasis, proposedTargetId, or ins-crwv-ddtl-55 on non-confirmed rows
  for (const m of liveSnapshot.mappings) {
    if (!(m.resolution === "confirmed" && m.reviewStatus === "accepted")) {
      assert.equal(Object.prototype.hasOwnProperty.call(m, "decisionHistory"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(m, "priorReviewedBasis"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(m, "proposedTargetId"), false);
      assert.deepStrictEqual(m.candidateIds, []);
      assert.equal(m.targetId, null);
      assert.ok(!JSON.stringify(m).toLowerCase().includes("ins-crwv-ddtl-55"));
    }
  }
  const livePos15 = positionResolution(liveSnapshot, "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15");
  assert.deepStrictEqual(livePos15.records.decisionHistory, []);
  assert.ok(!JSON.stringify(livePos15.records).toLowerCase().includes("ins-crwv-ddtl-55"));
  const liveExp15 = explain(liveSnapshot, "map-bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15");
  assert.deepStrictEqual(liveExp15.records.decisionHistory, []);
  assert.ok(!JSON.stringify(liveExp15.records).toLowerCase().includes("ins-crwv-ddtl-55"));

  // Successive-date accepted (Dec 10) -> rejected (Dec 20) checked in JS at Dec 15 vs Dec 25
  const seq15Pos = positionResolution(scenarios.qa2_seq_dec15.snapshot, "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15");
  assert.equal(seq15Pos.records.resolution, "confirmed");
  const seq25Pos = positionResolution(scenarios.qa2_seq_dec25.snapshot, "bdc:2026-09-30:aci_10q_q3_2026:bdc-pos-15");
  assert.equal(seq25Pos.records.resolution, "rejected");
  assert.equal(seq25Pos.records.targetId, null);

  const live55 = instrumentContext(liveSnapshot, "ins-crwv-ddtl-55");
  assert.equal(live55.status, "partial");
  assert.deepStrictEqual(live55.records.confirmedHoldings, []);
  assert.ok(live55.pendingReview.length >= 1);

  for (const id of ["ins-crwv-ddtl-55-parent-guar", "ins-crwv-ddtl-45-ltd-guar", "ins-wulf-hawesville-lease-cb1"]) {
    const qLive = instrumentContext(liveSnapshot, id);
    assert.equal(qLive.status, "partial");
    assert.deepStrictEqual(qLive.records.scopedSupport, []);
    assert.ok(qLive.pendingReview.length >= 1);
  }

  // Reviewed accepted snapshot discovers support from guarantee & lease ends without leakage
  const revSnap = scenarios.reviewed_accepted.snapshot;
  const g55 = instrumentContext(revSnap, "ins-crwv-ddtl-55-parent-guar");
  assert.ok(g55.records.scopedSupport.some((a) => a.entityId === "ent-coreweave-inc" && a.linkType === "governing_instrument"));
  assert.equal(g55.records.amountsByMeasure.commitment, undefined);

  const g45 = instrumentContext(revSnap, "ins-crwv-ddtl-45-ltd-guar");
  assert.ok(g45.records.scopedSupport.some((a) => a.entityId === "ent-coreweave-inc" && a.predicate === "provides_conditional_support_for"));

  const cb1 = instrumentContext(revSnap, "ins-wulf-hawesville-lease-cb1");
  assert.ok(cb1.records.scopedSupport.some((a) => a.entityId === "ent-google-llc" && a.linkType === "via_underlying_obligation"));
  const cb1Blob = JSON.stringify(cb1.records);
  assert.ok(!cb1Blob.includes("hawesville-cb2-lease-support"));
  assert.ok(!cb1Blob.includes("fac-wulf-2026-revolver-400m"));
});

test("QA-4 (JS): Oct 23 WULF revolver has zero Google/Hawesville/Raylan leaks and Dec 1 Hawesville is not backdated", () => {
  const octRev = instrumentContext(scenarios.oct23_wulf.snapshot, "fac-wulf-2026-revolver-400m");
  const econBlob = JSON.stringify({
    records: octRev.records,
    limitations: octRev.limitations,
    evidenceRefs: octRev.evidenceRefs,
    issues: octRev.issues,
  }).toLowerCase();
  assert.ok(!econBlob.includes("google"));
  assert.ok(!econBlob.includes("hawesville"));
  assert.ok(!econBlob.includes("raylan"));

  const dec1Cb1 = instrumentContext(scenarios.hawesville_dec1.snapshot, "ins-wulf-hawesville-lease-cb1");
  assert.equal(dec1Cb1.records.partiesByRole.owes[0].operativeStatus, "pending_conditions");
  const dec15Haw = instrumentContext(scenarios.hawesville_dec15_post_disc.snapshot, "cs-wulf-hawesville-google-lease-support");
  const byObl = Object.fromEntries(dec15Haw.records.scopedSupport.map((a) => [a.objectId, a.operativeStatus]));
  assert.equal(byObl["hawesville-cb1-lease-support"], "in_force");
  assert.equal(byObl["hawesville-cb2-lease-support"], "pending_conditions");
  assert.equal(byObl["hawesville-cb3-lease-support"], "pending_conditions");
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
