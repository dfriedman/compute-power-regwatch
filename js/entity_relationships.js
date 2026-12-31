/**
 * Compute & Power RegWatch — Phase 3.0 Entity Relationships Pure JS Selectors.
 *
 * Thin, deterministic ES module over a supplied generated snapshot
 * (`data/entity_relationships.json`).
 *
 * Guardrails:
 * - Zero page initialization, zero implicit fetch, zero DOM access, zero legal calculations.
 * - Rejects requests for dates different from the supplied snapshot (`snapshot_date_mismatch`)
 *   and instructs callers to request an offline rebuild; never silently substitutes latest data.
 * - Unknown IDs yield a typed `unknown_id` error, never a fallback to the group.
 * - Proposed, rejected, superseded, conflicted, and unreviewed items never appear in
 *   affirmative public claims; proposed items are separated under `pendingReview`.
 * - Pure vanilla ES module; zero external dependencies.
 */

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SUPPORT_PREDICATES = new Set([
  "guarantees",
  "provides_conditional_support_for",
  "pledges_collateral_for",
]);

function isValidIsoDate(val) {
  if (typeof val !== "string" || !ISO_DATE_RE.test(val)) return false;
  const [y, m, d] = val.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function cmpStr(a, b) {
  const sa = String(a ?? "");
  const sb = String(b ?? "");
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function cmpTuple(a, b) {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const c = cmpStr(a[i], b[i]);
    if (c !== 0) return c;
  }
  return a.length - b.length;
}

function deepClone(obj) {
  return obj === null || obj === undefined ? obj : JSON.parse(JSON.stringify(obj));
}

function makeEnvelope(query, scope, asOf, knownBy, versions, extra = {}) {
  return {
    query,
    scope,
    asOf,
    knownBy,
    versions,
    status: extra.status ?? "ok",
    error: extra.error ?? null,
    records: extra.records !== undefined ? extra.records : null,
    pendingReview: extra.pendingReview ?? [],
    unresolved: extra.unresolved ?? [],
    held: extra.held ?? [],
    issues: extra.issues ?? [],
    limitations: extra.limitations ?? [],
    evidenceRefs: extra.evidenceRefs ?? [],
    matchPaths: extra.matchPaths ?? [],
  };
}

function resolveRevisions(items, idField, asOf, knownBy, visibleSourceIds, allSourceIds, isObservation) {
  const byFact = new Map();
  for (const it of items || []) {
    const k = String(it[idField]);
    if (!byFact.has(k)) byFact.set(k, []);
    byFact.get(k).push(it);
  }

  const active = [];
  const pendingReview = [];
  const held = [];
  const sortedKeys = Array.from(byFact.keys()).sort(cmpStr);

  for (const factId of sortedKeys) {
    const revs = byFact.get(factId);
    const visibleRevs = [];
    const missingSourceRevs = [];
    for (const r of revs) {
      if (String(r.availableOn || "") > knownBy) continue;
      const srefs = r.sourceRefs || [];
      const missingTotally = srefs.filter((s) => !allSourceIds.has(s));
      if (missingTotally.length > 0) {
        missingSourceRevs.push([r, missingTotally]);
        continue;
      }
      if (srefs.some((s) => !visibleSourceIds.has(s))) continue;
      visibleRevs.push(r);
    }

    if (visibleRevs.length === 0) {
      if (missingSourceRevs.length > 0) {
        const [r0, mrefs] = missingSourceRevs[0];
        held.push({
          factType: isObservation ? "observation" : "assertion",
          factId,
          subject: r0.subject ?? null,
          object: r0.object ?? null,
          governingInstrumentId: r0.governingInstrumentId ?? null,
          balanceKey: r0.balanceKey ?? null,
          revisionId: r0.revisionId ?? null,
          reasonCode: "missing_required_source",
          reason: `Required source reference(s) missing from snapshot: ${mrefs.join(", ")}.`,
        });
      }
      continue;
    }

    if (isObservation) {
      const econEligible = visibleRevs.filter((r) => String(r.observedOn || "") <= asOf);
      if (econEligible.length === 0) continue;
      const superseded = new Set(econEligible.filter((r) => r.supersedesRevisionId).map((r) => String(r.supersedesRevisionId)));
      const leaves = econEligible.filter((r) => !superseded.has(String(r.revisionId)));
      if (leaves.length === 1) {
        active.push(leaves[0]);
      } else if (leaves.length > 1) {
        let maxObs = "";
        for (const r of leaves) {
          const o = String(r.observedOn || "");
          if (o > maxObs) maxObs = o;
        }
        const latest = leaves.filter((r) => String(r.observedOn || "") === maxObs);
        if (latest.length === 1) {
          active.push(latest[0]);
        } else {
          held.push({
            factType: "observation",
            factId,
            subject: latest[0].subject ?? null,
            balanceKey: latest[0].balanceKey ?? null,
            revisionIds: latest.map((r) => String(r.revisionId)).sort(cmpStr),
            reasonCode: "conflicting_competing_revisions",
            reason: `Multiple equally applicable observation revisions exist for '${factId}' on ${maxObs}.`,
          });
        }
      }
    } else {
      const eligibleRevs = visibleRevs.filter((r) => r.reviewStatus !== "rejected" && r.reviewStatus !== "superseded");
      if (eligibleRevs.length === 0) continue;
      const superseded = new Set(eligibleRevs.filter((r) => r.supersedesRevisionId).map((r) => String(r.supersedesRevisionId)));
      const leaves = eligibleRevs.filter((r) => !superseded.has(String(r.revisionId)));

      const matching = [];
      for (const r of leaves) {
        if (r.predicate === "holds_position_in" && r.temporalBasis === "reported_position_as_of_date") {
          const repDt = String(r.reportedAsOfDate || r.effectiveFrom || "");
          if (repDt && repDt <= asOf) {
            const proj = deepClone(r);
            if (asOf === repDt) {
              proj.operativeStatus = "in_force";
            } else {
              proj.operativeStatus = "unknown";
              const lims = Array.isArray(proj.limitations) ? [...proj.limitations] : [];
              const note = `Reported position as of ${repDt}; does not establish current ownership as of ${asOf}.`;
              if (!lims.includes(note)) lims.push(note);
              proj.limitations = lims;
            }
            matching.push(proj);
          }
        } else {
          const effFrom = String(r.effectiveFrom || "");
          const effTo = r.effectiveTo;
          if (effFrom <= asOf && (effTo === null || effTo === undefined || asOf < String(effTo))) {
            matching.push(r);
          }
        }
      }

      if (matching.length > 1) {
        held.push({
          factType: "assertion",
          factId,
          subject: matching[0].subject ?? null,
          object: matching[0].object ?? null,
          governingInstrumentId: matching[0].governingInstrumentId ?? null,
          revisionIds: matching.map((r) => String(r.revisionId)).sort(cmpStr),
          reasonCode: "conflicting_competing_revisions",
          reason: `Multiple competing active revisions exist for assertion '${factId}' on ${asOf}.`,
        });
      } else if (matching.length === 1) {
        const r = matching[0];
        if (r.reviewStatus === "accepted") {
          active.push(r);
        } else if (r.reviewStatus === "proposed") {
          pendingReview.push(r);
        }
      }
    }
  }

  return { active, pendingReview, held };
}

function selectSnapshotState(snapshot, opts = {}) {
  if (!snapshot || typeof snapshot !== "object") {
    return {
      state: null,
      error: { code: "invalid_snapshot", message: "A loaded entity_relationships snapshot object is required." },
    };
  }
  const snapAsOf = String(snapshot.asOf || "");
  const snapKnownBy = String(snapshot.knownBy || "");
  const reqAsOf = opts.asOf !== undefined && opts.asOf !== null ? String(opts.asOf) : snapAsOf;
  const reqKnownBy = opts.knownBy !== undefined && opts.knownBy !== null ? String(opts.knownBy) : snapKnownBy;

  if (!isValidIsoDate(reqAsOf) || !isValidIsoDate(reqKnownBy)) {
    return {
      state: null,
      error: { code: "invalid_date", message: `Invalid ISO date: asOf='${reqAsOf}', knownBy='${reqKnownBy}'.` },
    };
  }
  if (reqAsOf > reqKnownBy) {
    return {
      state: null,
      error: {
        code: "invalid_date_range",
        message: `asOf (${reqAsOf}) must be <= knownBy (${reqKnownBy}); future scenarios belong outside historical queries.`,
      },
    };
  }
  if (reqAsOf !== snapAsOf || reqKnownBy !== snapKnownBy) {
    return {
      state: null,
      error: {
        code: "snapshot_date_mismatch",
        message:
          `Requested dates (asOf=${reqAsOf}, knownBy=${reqKnownBy}) do not match supplied snapshot ` +
          `(asOf=${snapAsOf}, knownBy=${snapKnownBy}). Run an offline rebuild with ` +
          `scripts/build_entity_relationships.py --as-of ${reqAsOf} --known-by ${reqKnownBy}.`,
      },
    };
  }

  const allSources = new Map();
  const visSources = new Map();
  for (const s of snapshot.sources || []) {
    allSources.set(s.sourceId, s);
    if (String(s.availableOn || "") <= reqKnownBy) {
      visSources.set(s.sourceId, s);
    }
  }
  const allSourceIds = new Set(allSources.keys());
  const visSourceIds = new Set(visSources.keys());

  const asrRes = resolveRevisions(
    snapshot.assertions || [],
    "assertionId",
    reqAsOf,
    reqKnownBy,
    visSourceIds,
    allSourceIds,
    false
  );
  const obsRes = resolveRevisions(
    snapshot.observations || [],
    "observationId",
    reqAsOf,
    reqKnownBy,
    visSourceIds,
    allSourceIds,
    true
  );

  let activeObs = obsRes.active;
  const heldAll = [...asrRes.held, ...obsRes.held];
  const byBkey = new Map();
  for (const o of activeObs) {
    if (!o.balanceKey) continue;
    const bk = String(o.balanceKey);
    if (!byBkey.has(bk)) byBkey.set(bk, []);
    byBkey.get(bk).push(o);
  }
  const conflictedObsIds = new Set();
  for (const [bk, olist] of byBkey.entries()) {
    if (olist.length <= 1) continue;
    let maxDt = "";
    for (const o of olist) {
      const dt = String(o.observedOn || "");
      if (dt > maxDt) maxDt = dt;
    }
    const atMax = olist.filter((o) => String(o.observedOn || "") === maxDt);
    const sigs = new Set(
      atMax.map((o) => `${o.amountStatus}|${typeof o.value === "number" && Number.isFinite(o.value) ? Number(o.value) : "null"}`)
    );
    if (sigs.size > 1) {
      for (const o of atMax) conflictedObsIds.add(String(o.observationId));
      heldAll.push({
        factType: "balance",
        balanceKey: bk,
        observationIds: atMax.map((o) => String(o.observationId)).sort(cmpStr),
        reasonCode: "conflicting_balance_observations",
        reason: `Conflicting balance observations on balanceKey '${bk}' at ${maxDt}; held pending reconciliation.`,
      });
    }
  }
  if (conflictedObsIds.size > 0) {
    activeObs = activeObs.filter((o) => !conflictedObsIds.has(String(o.observationId)));
  }

  const visMappings = (snapshot.mappings || []).filter(
    (m) => String(m.availableOn || "") <= reqKnownBy && (m.sourceRefs || []).every((s) => visSourceIds.has(s))
  );
  const visIssues = (snapshot.issues || []).filter(
    (i) => String(i.availableOn || "") <= reqKnownBy && (i.sourceRefs || []).every((s) => visSourceIds.has(s))
  );

  const activeMembersByGroup = new Map();
  for (const a of asrRes.active) {
    if (a.predicate === "member_of" && a.subject?.type === "entity" && a.object?.type === "group") {
      if (!activeMembersByGroup.has(a.object.id)) activeMembersByGroup.set(a.object.id, new Set());
      activeMembersByGroup.get(a.object.id).add(a.subject.id);
    }
  }

  return {
    state: {
      asOf: reqAsOf,
      knownBy: reqKnownBy,
      groups: new Map((snapshot.groups || []).map((g) => [g.groupId, g])),
      activeMembersByGroup,
      entities: new Map((snapshot.entities || []).map((e) => [e.entityId, e])),
      instruments: new Map((snapshot.instruments || []).map((i) => [i.instrumentId, i])),
      obligations: new Map((snapshot.obligations || []).map((o) => [o.obligationId, o])),
      sources: visSources,
      assertions: asrRes.active,
      pendingReviewAssertions: asrRes.pendingReview,
      observations: activeObs,
      mappings: visMappings,
      issues: visIssues,
      held: heldAll,
      versions: {
        schemaVersion: snapshot.schemaVersion,
        registryVersion: snapshot.registryVersion,
        sourceVersions: snapshot.sourceVersions,
        reviewedAsOf: snapshot.reviewedAsOf || reqKnownBy,
        reviewBasis: snapshot.reviewBasis || "contemporaneous",
      },
      methodologyReferences: snapshot.methodologyReferences || {},
      modelProfileCrosswalk: snapshot.modelProfileCrosswalk || [],
    },
    error: null,
  };
}

function collectSources(sourceIds, visSources) {
  return Array.from(sourceIds)
    .sort(cmpStr)
    .filter((sid) => visSources.has(sid))
    .map((sid) => visSources.get(sid));
}

function resolveRedirect(snapshot, targetId) {
  const rmap = new Map((snapshot.redirects || []).map((r) => [String(r.fromId), String(r.toId)]));
  let cur = targetId;
  const seen = new Set();
  while (rmap.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    cur = rmap.get(cur);
  }
  return cur;
}

function formatPartyAssertion(asr, entities, linkType = "direct", underlyingObligationId = null) {
  const { subject: subj, object: obj, predicate: pred } = asr;
  const ent = subj.type === "entity" ? entities.get(subj.id) : null;
  const entry = {
    assertionId: asr.assertionId,
    revisionId: asr.revisionId,
    entityId: subj.id,
    legalName: ent ? ent.legalName : subj.id,
    predicate: pred,
    capacity: asr.capacity ?? null,
    objectType: obj.type,
    objectId: obj.id,
    governingInstrumentId: asr.governingInstrumentId ?? null,
    linkType,
    underlyingObligationId,
    evidenceStatus: asr.evidenceStatus,
    operativeStatus: asr.operativeStatus,
    reviewStatus: asr.reviewStatus,
    scope: asr.scope ?? null,
    effectiveFrom: asr.effectiveFrom ?? null,
    effectiveTo: asr.effectiveTo ?? null,
    availableOn: asr.availableOn ?? null,
    sourceRefs: asr.sourceRefs || [],
    limitations: asr.limitations || [],
  };
  if (pred === "holds_position_in") {
    entry.mappingId = asr.mappingId ?? null;
    entry.positionMeta = asr.positionMeta ?? null;
  }
  return entry;
}

export function groupContext(snapshot, groupId, opts = {}) {
  const { state, error } = selectSnapshotState(snapshot, opts);
  if (error) {
    return makeEnvelope("groupContext", { groupId }, String(opts.asOf || ""), String(opts.knownBy || ""), {}, { status: "error", error });
  }
  const grp = state.groups.get(groupId);
  if (!grp) {
    return makeEnvelope("groupContext", { groupId }, state.asOf, state.knownBy, state.versions, {
      status: "error",
      error: { code: "unknown_id", message: `Unknown groupId '${groupId}' (refusing to broaden scope).` },
    });
  }

  const memberIds = Array.from(state.activeMembersByGroup.get(groupId) || new Set()).sort(cmpStr);
  const memberSet = new Set(memberIds);
  const memberEntities = memberIds.filter((eid) => state.entities.has(eid)).map((eid) => state.entities.get(eid));

  const insReasons = new Map();
  const pendingItems = [];
  const matchPaths = [];
  const usedSources = new Set();

  for (const asr of state.assertions) {
    if (asr.predicate === "member_of") {
      if (asr.object.id === groupId) {
        for (const s of asr.sourceRefs || []) usedSources.add(s);
      }
      continue;
    }
    const { subject: subj, object: obj } = asr;
    if (subj.type === "entity" && memberSet.has(subj.id)) {
      if (obj.type === "instrument") {
        if (!insReasons.has(obj.id)) insReasons.set(obj.id, []);
        insReasons.get(obj.id).push({
          entityId: subj.id,
          predicate: asr.predicate,
          capacity: asr.capacity ?? null,
          assertionId: asr.assertionId,
        });
        matchPaths.push([groupId, subj.id, asr.predicate, obj.id]);
        for (const s of asr.sourceRefs || []) usedSources.add(s);
      } else if (obj.type === "obligation") {
        const obl = state.obligations.get(obj.id);
        if (obl) {
          const insId = obl.instrumentId;
          if (!insReasons.has(insId)) insReasons.set(insId, []);
          insReasons.get(insId).push({
            entityId: subj.id,
            predicate: asr.predicate,
            obligationId: obj.id,
            capacity: asr.capacity ?? null,
            assertionId: asr.assertionId,
          });
          matchPaths.push([groupId, subj.id, asr.predicate, obj.id, insId]);
          for (const s of asr.sourceRefs || []) usedSources.add(s);
        }
      }
    }
  }

  const pendingInsIds = new Set();
  for (const asr of state.pendingReviewAssertions) {
    const { subject: subj, object: obj } = asr;
    if (subj.type === "entity" && memberSet.has(subj.id)) {
      const insId = obj.type === "instrument" ? obj.id : state.obligations.get(obj.id)?.instrumentId ?? null;
      if (insId) pendingInsIds.add(insId);
      const govId = asr.governingInstrumentId;
      if (govId && state.instruments.has(govId) && !state.instruments.get(govId).parentInstrumentId) {
        pendingInsIds.add(govId);
      }
      pendingItems.push(formatPartyAssertion(asr, state.entities));
      for (const s of asr.sourceRefs || []) usedSources.add(s);
    }
  }

  for (const asr of state.assertions) {
    const subj = asr.subject;
    if (subj.type === "entity" && memberSet.has(subj.id) && asr.predicate !== "member_of") {
      const govId = asr.governingInstrumentId;
      if (govId && state.instruments.has(govId) && !state.instruments.get(govId).parentInstrumentId && !insReasons.has(govId)) {
        insReasons.set(govId, [
          {
            entityId: subj.id,
            predicate: asr.predicate,
            capacity: asr.capacity ?? null,
            assertionId: asr.assertionId,
          },
        ]);
      }
    }
  }

  for (const iid of Array.from(new Set([...insReasons.keys(), ...pendingInsIds]))) {
    const insObj = state.instruments.get(iid);
    for (const shId of insObj?.sharedAgreementIds || []) {
      if (state.instruments.has(shId) && !insReasons.has(shId)) {
        pendingInsIds.add(shId);
      }
    }
  }

  const allInsIds = Array.from(new Set([...insReasons.keys(), ...pendingInsIds])).sort(cmpStr);
  const connectedInstruments = [];
  for (const iid of allInsIds) {
    const ins = state.instruments.get(iid);
    if (!ins) continue;
    const govRefs = ins.governingSourceRefs || [];
    if (govRefs.length > 0 && !govRefs.some((s) => state.sources.has(s))) continue;
    for (const s of govRefs) usedSources.add(s);
    connectedInstruments.push({
      instrumentId: iid,
      kind: ins.kind,
      label: ins.label,
      dealIds: ins.dealIds || [],
      modelProfileIds: ins.modelProfileIds || [],
      matchedVia: [...(insReasons.get(iid) || [])].sort((a, b) =>
        cmpTuple([a.entityId, a.predicate, a.assertionId], [b.entityId, b.predicate, b.assertionId])
      ),
      hasPendingReviewAssertions: pendingInsIds.has(iid),
    });
  }

  const groupInsSet = new Set(connectedInstruments.map((x) => x.instrumentId));
  const resolvedMappings = [];
  const unresolvedMappings = [];
  for (const m of state.mappings) {
    const isGroupBdc = m.dataset === "bdc_private_credit" && groupId === "coreweave";
    const isGroupDeal = groupInsSet.has(m.targetId);
    if (!isGroupBdc && !isGroupDeal) continue;
    for (const s of m.sourceRefs || []) usedSources.add(s);
    if (m.resolution === "confirmed" && m.reviewStatus === "accepted") resolvedMappings.push(m);
    else unresolvedMappings.push(m);
  }

  const unresMapIds = new Set(unresolvedMappings.map((m) => m.mappingId));
  const relIssues = state.issues.filter(
    (i) =>
      (i.affectedType === "group" && i.affectedId === groupId) ||
      (i.affectedType === "instrument" && groupInsSet.has(i.affectedId)) ||
      (i.affectedType === "mapping" && unresMapIds.has(i.affectedId))
  );
  for (const iss of relIssues) {
    for (const s of iss.sourceRefs || []) usedSources.add(s);
  }

  const limitations = [
    "Group context is for discovery only; a research grouping has no capacity to owe money or guarantee debt.",
    "No consolidated debt figure or universal totalExposure is computed across distinct legal entities or mixed measures.",
  ];
  if (pendingItems.length > 0) {
    limitations.push(
      `Review pending: ${pendingItems.length} proposed legal assertion(s) await analyst acceptance and are excluded from confirmed affirmative claims.`
    );
  }
  const status =
    state.held.length > 0
      ? "held"
      : unresolvedMappings.length > 0 || relIssues.length > 0 || pendingItems.length > 0
        ? "partial"
        : "ok";
  const scopedGrp = { ...grp, memberEntityIds: memberIds };
  return makeEnvelope("groupContext", { groupId, authority: grp.authority }, state.asOf, state.knownBy, state.versions, {
    status,
    records: {
      group: scopedGrp,
      memberEntities,
      instruments: connectedInstruments,
      counts: {
        memberEntities: memberEntities.length,
        instruments: connectedInstruments.length,
        resolvedMappings: resolvedMappings.length,
        unresolvedMappings: unresolvedMappings.length,
        pendingReviewAssertions: pendingItems.length,
      },
      resolvedMappings,
    },
    pendingReview: [...pendingItems].sort((a, b) => cmpTuple([a.assertionId, a.revisionId], [b.assertionId, b.revisionId])),
    unresolved: unresolvedMappings,
    held: state.held,
    issues: relIssues,
    limitations,
    evidenceRefs: collectSources(usedSources, state.sources),
    matchPaths: [...matchPaths].sort(cmpTuple),
  });
}

export function entityRoles(snapshot, entityId, opts = {}) {
  const { state, error } = selectSnapshotState(snapshot, opts);
  if (error) {
    return makeEnvelope("entityRoles", { entityId }, String(opts.asOf || ""), String(opts.knownBy || ""), {}, { status: "error", error });
  }
  const canonicalId = resolveRedirect(snapshot, entityId);
  const ent = state.entities.get(canonicalId);
  if (!ent) {
    return makeEnvelope("entityRoles", { entityId }, state.asOf, state.knownBy, state.versions, {
      status: "error",
      error: { code: "unknown_id", message: `Unknown entityId '${entityId}' (refusing to fallback to group).` },
    });
  }

  const directRoles = [];
  const pendingRoles = [];
  const groupMemberships = [];
  const relatedContext = [];
  const usedSources = new Set();
  const matchPaths = [];

  const toRoleEntry = (asr) => {
    const obj = asr.object;
    return {
      assertionId: asr.assertionId,
      revisionId: asr.revisionId,
      predicate: asr.predicate,
      capacity: asr.capacity ?? null,
      objectType: obj.type,
      objectId: obj.id,
      governingInstrumentId: asr.governingInstrumentId ?? null,
      instrumentId: obj.type === "instrument" ? obj.id : state.obligations.get(obj.id)?.instrumentId ?? null,
      evidenceStatus: asr.evidenceStatus,
      operativeStatus: asr.operativeStatus,
      reviewStatus: asr.reviewStatus,
      scope: asr.scope ?? null,
      effectiveFrom: asr.effectiveFrom ?? null,
      effectiveTo: asr.effectiveTo ?? null,
      availableOn: asr.availableOn ?? null,
      sourceRefs: asr.sourceRefs || [],
      limitations: asr.limitations || [],
    };
  };

  for (const asr of state.assertions) {
    const { subject: subj, object: obj, predicate: pred } = asr;
    if (subj.type === "entity" && subj.id === canonicalId) {
      if (pred === "member_of") {
        groupMemberships.push(obj.id);
        continue;
      }
      if (pred === "owns_interest_in") {
        relatedContext.push({
          relation: "owns_interest_in",
          direction: "outgoing",
          relatedEntityId: obj.id,
          relatedLegalName: state.entities.get(obj.id)?.legalName ?? null,
          capacity: asr.capacity ?? null,
          scope: asr.scope ?? null,
          assertionId: asr.assertionId,
          revisionId: asr.revisionId,
          note: "Ownership context only; never establishes payment recourse or expands direct roles.",
        });
        for (const s of asr.sourceRefs || []) usedSources.add(s);
        continue;
      }
      directRoles.push(toRoleEntry(asr));
      for (const s of asr.sourceRefs || []) usedSources.add(s);
      matchPaths.push([canonicalId, pred, obj.id]);
    } else if (obj.type === "entity" && obj.id === canonicalId && pred === "owns_interest_in") {
      relatedContext.push({
        relation: "owned_by",
        direction: "incoming",
        relatedEntityId: subj.id,
        relatedLegalName: state.entities.get(subj.id)?.legalName ?? null,
        capacity: asr.capacity ?? null,
        scope: asr.scope ?? null,
        assertionId: asr.assertionId,
        revisionId: asr.revisionId,
        note: "Ownership context only; never implies parent or owner guarantee.",
      });
      for (const s of asr.sourceRefs || []) usedSources.add(s);
    }
  }

  for (const asr of state.pendingReviewAssertions) {
    if (asr.subject?.type === "entity" && asr.subject.id === canonicalId && asr.predicate !== "member_of") {
      pendingRoles.push(toRoleEntry(asr));
      for (const s of asr.sourceRefs || []) usedSources.add(s);
    }
  }

  const sortedGroups = Array.from(new Set(groupMemberships)).sort(cmpStr);
  for (const gid of sortedGroups) {
    for (const otherId of Array.from(state.activeMembersByGroup.get(gid) || new Set()).sort(cmpStr)) {
      if (otherId !== canonicalId && state.entities.has(otherId)) {
        relatedContext.push({
          relation: "same_research_group_context",
          groupId: gid,
          relatedEntityId: otherId,
          relatedLegalName: state.entities.get(otherId).legalName,
          note: "Same discovery group only; roles of related companies are NEVER attributed to this entity.",
        });
      }
    }
  }

  const roleAsrIds = new Set(directRoles.map((r) => r.assertionId));
  const relHeld = state.held.filter(
    (h) =>
      (h.subject && h.subject.type === "entity" && h.subject.id === canonicalId) ||
      roleAsrIds.has(h.factId)
  );
  const relIssues = state.issues.filter((i) => i.affectedType === "entity" && i.affectedId === canonicalId);
  const limitations = [
    "Direct roles reflect only accepted documented legal assertions naming this exact legal entity; related group companies are listed separately as non-legal context without automatic expansion.",
    "Absence of returned support or borrowing records does not establish absence of unmodeled obligations outside pilot scope.",
  ];
  if (pendingRoles.length > 0) {
    limitations.push(
      `Review pending: ${pendingRoles.length} proposed role assertion(s) for this entity await analyst acceptance and are separated under pendingReview.`
    );
  }

  const status = relHeld.length > 0 ? "held" : relIssues.length > 0 || pendingRoles.length > 0 ? "partial" : "ok";
  return makeEnvelope(
    "entityRoles",
    { entityId: canonicalId, requestedId: entityId },
    state.asOf,
    state.knownBy,
    state.versions,
    {
      status,
      records: {
        entity: ent,
        groups: sortedGroups,
        directRoles: [...directRoles].sort((a, b) =>
          cmpTuple([a.instrumentId || "", a.predicate, a.assertionId], [b.instrumentId || "", b.predicate, b.assertionId])
        ),
        relatedCompanyContext: [...relatedContext].sort((a, b) =>
          cmpTuple([a.relation, a.relatedEntityId || ""], [b.relation, b.relatedEntityId || ""])
        ),
      },
      pendingReview: [...pendingRoles].sort((a, b) =>
        cmpTuple([a.instrumentId || "", a.predicate, a.assertionId], [b.instrumentId || "", b.predicate, b.assertionId])
      ),
      unresolved: [],
      held: relHeld,
      issues: relIssues,
      limitations,
      evidenceRefs: collectSources(usedSources, state.sources),
      matchPaths: [...matchPaths].sort(cmpTuple),
    }
  );
}

export function instrumentContext(snapshot, instrumentId, opts = {}) {
  const { state, error } = selectSnapshotState(snapshot, opts);
  if (error) {
    return makeEnvelope("instrumentContext", { instrumentId }, String(opts.asOf || ""), String(opts.knownBy || ""), {}, { status: "error", error });
  }
  const ins = state.instruments.get(instrumentId);
  if (!ins) {
    return makeEnvelope("instrumentContext", { instrumentId }, state.asOf, state.knownBy, state.versions, {
      status: "error",
      error: { code: "unknown_id", message: `Unknown instrumentId '${instrumentId}'.` },
    });
  }

  const govRefs = ins.governingSourceRefs || [];
  if (govRefs.length > 0 && !govRefs.some((s) => state.sources.has(s))) {
    return makeEnvelope("instrumentContext", { instrumentId }, state.asOf, state.knownBy, state.versions, {
      status: "partial",
      records: { instrument: null, note: "Instrument not yet publicly disclosed as of knownBy." },
      limitations: [`No governing public source for '${instrumentId}' was available on or before ${state.knownBy}.`],
    });
  }

  const usedSources = new Set(govRefs.filter((s) => state.sources.has(s)));
  const matchPaths = [];

  const childInsIds = [];
  for (const [iid, obj] of state.instruments.entries()) {
    if (
      obj.parentInstrumentId === instrumentId &&
      ((obj.governingSourceRefs || []).length === 0 || obj.governingSourceRefs.some((s) => state.sources.has(s)))
    ) {
      childInsIds.push(iid);
    }
  }
  childInsIds.sort(cmpStr);
  const scopedInsIds = new Set([instrumentId, ...childInsIds]);

  const insObligations = Array.from(state.obligations.values())
    .filter(
      (o) =>
        scopedInsIds.has(o.instrumentId) &&
        ((o.sourceRefs || []).length === 0 || o.sourceRefs.some((s) => state.sources.has(s)))
    )
    .sort((a, b) => cmpStr(a.obligationId, b.obligationId));
  const insOblIds = new Set(insObligations.map((o) => o.obligationId));
  for (const o of insObligations) {
    for (const s of o.sourceRefs || []) {
      if (state.sources.has(s)) usedSources.add(s);
    }
  }

  // Bidirectional discovery via explicit underlyingObligationIds
  const linkedSupportObls = new Map();
  for (const [oid, obl] of state.obligations.entries()) {
    if (insOblIds.has(oid)) continue;
    if ((obl.sourceRefs || []).length > 0 && !obl.sourceRefs.some((s) => state.sources.has(s))) continue;
    const matchedUoids = (obl.underlyingObligationIds || []).filter((u) => insOblIds.has(u)).sort(cmpStr);
    if (matchedUoids.length > 0) {
      linkedSupportObls.set(oid, [obl, matchedUoids[0]]);
      for (const s of obl.sourceRefs || []) {
        if (state.sources.has(s)) usedSources.add(s);
      }
    }
  }

  const underlyingOblsMeta = [];
  const seenUobl = new Set();
  for (const o of insObligations) {
    for (const uoid of o.underlyingObligationIds || []) {
      if (state.obligations.has(uoid) && !seenUobl.has(uoid)) {
        seenUobl.add(uoid);
        const uObj = state.obligations.get(uoid);
        underlyingOblsMeta.push({
          obligationId: uoid,
          instrumentId: uObj.instrumentId,
          label: uObj.label,
          note: "Underlying obligation context only; debt balances belong to the underlying instrument and are not duplicated here.",
        });
      }
    }
  }

  const matchAssertion = (asr) => {
    const { subject: subj, object: obj, predicate: pred } = asr;
    if (pred === "member_of") return null;
    if (obj.type === "instrument" && scopedInsIds.has(obj.id)) {
      return ["direct", null, [instrumentId, pred, subj.id]];
    }
    if (subj.type === "instrument" && scopedInsIds.has(subj.id) && pred === "governs") {
      return ["governs_instrument", null, [instrumentId, pred, obj.id]];
    }
    if (obj.type === "obligation" && insOblIds.has(obj.id)) {
      return ["direct", null, [instrumentId, obj.id, pred, subj.id]];
    }
    if (scopedInsIds.has(asr.governingInstrumentId)) {
      const uoid = obj.type === "obligation" ? obj.id : null;
      if (uoid && state.obligations.has(uoid) && !seenUobl.has(uoid)) {
        seenUobl.add(uoid);
        const uObj = state.obligations.get(uoid);
        underlyingOblsMeta.push({
          obligationId: uoid,
          instrumentId: uObj.instrumentId,
          label: uObj.label,
          note: "Underlying obligation covered by this governing agreement; debt balances remain on the underlying instrument.",
        });
      }
      return ["governing_instrument", uoid, [instrumentId, "governs", asr.assertionId, pred, subj.id]];
    }
    if (obj.type === "obligation" && linkedSupportObls.has(obj.id)) {
      const [, uoid] = linkedSupportObls.get(obj.id);
      return ["via_underlying_obligation", uoid, [instrumentId, uoid, "supported_by", obj.id, pred, subj.id]];
    }
    return null;
  };

  const partiesMap = new Map();
  const scopedSupport = [];
  const confirmedHoldings = [];
  const pendingReviewItems = [];
  const seenActivePairs = new Set();
  const seenPendingPairs = new Set();

  for (const asr of state.assertions) {
    const m = matchAssertion(asr);
    if (!m) continue;
    const pairKey = `${asr.assertionId}||${asr.revisionId}`;
    if (seenActivePairs.has(pairKey)) continue;
    seenActivePairs.add(pairKey);
    const [linkType, uoid, mpath] = m;
    const entry = formatPartyAssertion(asr, state.entities, linkType, uoid);
    const pred = asr.predicate;
    if (pred === "holds_position_in") {
      confirmedHoldings.push(entry);
    } else if (SUPPORT_PREDICATES.has(pred)) {
      scopedSupport.push(entry);
      if (!partiesMap.has(pred)) partiesMap.set(pred, []);
      partiesMap.get(pred).push(entry);
    } else {
      if (!partiesMap.has(pred)) partiesMap.set(pred, []);
      partiesMap.get(pred).push(entry);
    }
    for (const s of asr.sourceRefs || []) usedSources.add(s);
    matchPaths.push(mpath);
  }

  for (const asr of state.pendingReviewAssertions) {
    const m = matchAssertion(asr);
    if (!m) continue;
    const pairKey = `${asr.assertionId}||${asr.revisionId}`;
    if (seenPendingPairs.has(pairKey)) continue;
    seenPendingPairs.add(pairKey);
    const [linkType, uoid] = m;
    pendingReviewItems.push(formatPartyAssertion(asr, state.entities, linkType, uoid));
    for (const s of asr.sourceRefs || []) usedSources.add(s);
  }

  const partiesByRole = {};
  for (const k of Array.from(partiesMap.keys()).sort(cmpStr)) {
    partiesByRole[k] = [...partiesMap.get(k)].sort((a, b) => cmpTuple([a.entityId, a.assertionId], [b.entityId, b.assertionId]));
  }

  const insObs = state.observations
    .filter((o) => o.subject.type === "instrument" && scopedInsIds.has(o.subject.id))
    .sort((a, b) => cmpTuple([a.measure, a.observationId], [b.measure, b.observationId]));
  const amountsMap = new Map();
  for (const o of insObs) {
    if (!amountsMap.has(o.measure)) amountsMap.set(o.measure, []);
    amountsMap.get(o.measure).push(o);
    for (const s of o.sourceRefs || []) usedSources.add(s);
  }
  const amountsByMeasure = {};
  for (const k of Array.from(amountsMap.keys()).sort(cmpStr)) {
    amountsByMeasure[k] = amountsMap.get(k);
  }

  const modelLinks = state.modelProfileCrosswalk.filter(
    (mp) => mp.instrumentId === instrumentId || (Array.isArray(mp.instrumentIds) && mp.instrumentIds.includes(instrumentId))
  );

  const unresolvedItems = [];
  for (const m of state.mappings) {
    if (m.resolution === "confirmed" && m.reviewStatus === "accepted") continue;
    if (instrumentId === "ins-crwv-ddtl-55" && m.cohort === "DDTL_VV_550") {
      if (m.resolution === "candidate" && m.reviewStatus === "proposed") {
        pendingReviewItems.push({
          itemType: "mapping_candidate",
          mappingId: m.mappingId,
          positionKey: m.positionKey,
          holderEntityId: m.holderEntityId,
          holderFund: m.holderFund,
          rawLabel: m.rawLabel,
          reviewStatus: m.reviewStatus,
          resolution: m.resolution,
          reason: m.reason,
        });
      } else {
        unresolvedItems.push(m);
      }
      for (const s of m.sourceRefs || []) usedSources.add(s);
    }
  }
  const unresIds = new Set(unresolvedItems.map((m) => m.mappingId));

  const relHeld = state.held.filter(
    (h) =>
      (h.balanceKey && Array.from(scopedInsIds).some((sid) => String(h.balanceKey).startsWith(`${sid}|`))) ||
      scopedInsIds.has(h.governingInstrumentId) ||
      (h.object &&
        ((h.object.type === "instrument" && scopedInsIds.has(h.object.id)) ||
          (h.object.type === "obligation" && insOblIds.has(h.object.id)))) ||
      (h.subject && h.subject.type === "instrument" && scopedInsIds.has(h.subject.id))
  );
  const relIssues = state.issues.filter(
    (i) =>
      (i.affectedType === "instrument" && scopedInsIds.has(i.affectedId)) ||
      (i.affectedType === "mapping" && unresIds.has(i.affectedId))
  );
  for (const iss of relIssues) {
    for (const s of iss.sourceRefs || []) usedSources.add(s);
  }

  const limitations = [
    "Amounts are reported strictly by measure, balanceKey, and observation date; guarantees, co-borrowers, and lender slices never multiply facility principal.",
  ];
  if (modelLinks.length > 0) {
    limitations.push(
      "Linked model profiles are navigation references only; modeled funding requirements and scenario assumptions never establish legal obligations or actual cash flows."
    );
  }
  const hawIns = state.instruments.get("cs-wulf-hawesville-google-lease-support");
  const hawVisible = Boolean(
    hawIns && ((hawIns.governingSourceRefs || []).length === 0 || hawIns.governingSourceRefs.some((s) => state.sources.has(s)))
  );
  if (instrumentId === "fac-wulf-2026-revolver-400m" && hawVisible) {
    limitations.push("Google LLC Hawesville lease credit support does NOT apply to TeraWulf Inc.'s corporate revolving credit facility.");
  }
  if (pendingReviewItems.length > 0) {
    limitations.push(
      `Review pending: ${pendingReviewItems.length} proposed assertion(s) / mapping candidate(s) await analyst review and are excluded from confirmed affirmative claims.`
    );
  }

  const status =
    relHeld.length > 0
      ? "held"
      : unresolvedItems.length > 0 || relIssues.length > 0 || pendingReviewItems.length > 0
        ? "partial"
        : "ok";
  return makeEnvelope("instrumentContext", { instrumentId }, state.asOf, state.knownBy, state.versions, {
    status,
    records: {
      instrument: ins,
      childInstruments: childInsIds.map((cid) => state.instruments.get(cid)),
      obligations: insObligations,
      underlyingObligations: [...underlyingOblsMeta].sort((a, b) => cmpStr(a.obligationId, b.obligationId)),
      partiesByRole,
      scopedSupport: [...scopedSupport].sort((a, b) =>
        cmpTuple([a.predicate, a.entityId, a.assertionId], [b.predicate, b.entityId, b.assertionId])
      ),
      amountsByMeasure,
      confirmedHoldings: [...confirmedHoldings].sort((a, b) => cmpTuple([a.entityId, a.assertionId], [b.entityId, b.assertionId])),
      modelProfiles: modelLinks,
    },
    pendingReview: [...pendingReviewItems].sort((a, b) =>
      cmpTuple([a.assertionId || a.mappingId || "", a.revisionId || ""], [b.assertionId || b.mappingId || "", b.revisionId || ""])
    ),
    unresolved: unresolvedItems,
    held: relHeld,
    issues: relIssues,
    limitations,
    evidenceRefs: collectSources(usedSources, state.sources),
    matchPaths: [...matchPaths].sort(cmpTuple),
  });
}

export function positionResolution(snapshot, positionKey, opts = {}) {
  const { state, error } = selectSnapshotState(snapshot, opts);
  if (error) {
    return makeEnvelope("positionResolution", { positionKey }, String(opts.asOf || ""), String(opts.knownBy || ""), {}, { status: "error", error });
  }
  const mp = state.mappings.find((m) => m.positionKey === positionKey);
  if (!mp) {
    const existsLater = (snapshot.mappings || []).some((m) => m.positionKey === positionKey);
    if (existsLater) {
      return makeEnvelope("positionResolution", { positionKey }, state.asOf, state.knownBy, state.versions, {
        status: "partial",
        records: null,
        limitations: [`Position '${positionKey}' was not yet publicly filed on or before knownBy=${state.knownBy}.`],
      });
    }
    return makeEnvelope("positionResolution", { positionKey }, state.asOf, state.knownBy, state.versions, {
      status: "error",
      error: { code: "unknown_id", message: `Unknown namespaced positionKey '${positionKey}'.` },
    });
  }

  const posObs = state.observations
    .filter((o) => o.positionMeta && o.positionMeta.positionKey === positionKey)
    .sort((a, b) => cmpStr(a.measure, b.measure));
  const obsByMeasure = {};
  const usedSources = new Set(mp.sourceRefs || []);
  for (const o of posObs) {
    obsByMeasure[o.measure] = o;
    for (const s of o.sourceRefs || []) usedSources.add(s);
  }

  const relIssues = state.issues.filter((i) => i.affectedType === "mapping" && i.affectedId === mp.mappingId);
  for (const iss of relIssues) {
    for (const s of iss.sourceRefs || []) usedSources.add(s);
  }

  const cohort = mp.cohort;
  const cohortRef = state.methodologyReferences[`bdc_population_v1:${cohort}:${mp.period}`] ?? null;

  const isConfirmedAccepted = mp.resolution === "confirmed" && mp.reviewStatus === "accepted";
  const pending = mp.resolution === "candidate" && mp.reviewStatus === "proposed" ? [mp] : [];
  const heldEntries =
    mp.resolution === "conflict"
      ? [
          {
            factType: "mapping",
            mappingId: mp.mappingId,
            positionKey,
            reasonCode: "conflicting_decision_or_evidence",
            reason: mp.reason,
          },
        ]
      : [];
  const unresolved = !isConfirmedAccepted && pending.length === 0 && heldEntries.length === 0 ? [mp] : [];
  const status = isConfirmedAccepted ? "ok" : mp.resolution === "conflict" ? "held" : "partial";
  const limitations = [
    "Analytical cohort membership (bdc_population_v1) is strictly separate from legal facility attribution.",
    `Reported BDC position as of ${mp.period}; quarterly Schedule of Investments does not establish ownership on later dates.`,
  ];
  if (mp.candidatesRedacted) {
    limitations.push("Unaccepted/unconfirmed candidate instrument IDs are withheld from the public snapshot; inspect via offline analyst --ledger mode.");
  }
  if (pending.length > 0) {
    limitations.push("Review pending: proposed facility attribution awaits analyst acceptance before becoming an affirmative holding.");
  }

  return makeEnvelope("positionResolution", { positionKey }, state.asOf, state.knownBy, state.versions, {
    status,
    records: {
      positionKey,
      sourcePositionId: mp.sourceKey,
      period: mp.period,
      holderEntityId: mp.holderEntityId,
      holderFund: mp.holderFund,
      holderVehicle: mp.holderVehicle,
      holdingBasis: mp.holdingBasis,
      jvOwnershipPct: mp.jvOwnershipPct,
      rawSpv: mp.rawLabel,
      reportedSpreadBps: mp.reportedSpreadBps,
      reportedMaturity: mp.reportedMaturity,
      maturityPrecision: mp.maturityPrecision ?? null,
      cohort,
      comparisonEligible: mp.comparisonEligible,
      comparisonExclusionReason: mp.comparisonExclusionReason,
      cohortMethodologyRef: cohortRef,
      resolution: mp.resolution,
      reviewStatus: mp.reviewStatus,
      targetType: mp.targetType,
      targetId: mp.targetId,
      candidateIds: mp.candidateIds || [],
      candidatesRedacted: Boolean(mp.candidatesRedacted),
      discrepancies: mp.discrepancies || [],
      priorReviewedBasis: mp.priorReviewedBasis ?? null,
      incomingSourceBasis: mp.incomingSourceBasis ?? null,
      decisionHistory: mp.decisionHistory || [],
      reason: mp.reason,
      observations: obsByMeasure,
    },
    pendingReview: pending,
    unresolved,
    held: heldEntries,
    issues: relIssues,
    limitations,
    evidenceRefs: collectSources(usedSources, state.sources),
    matchPaths: [[positionKey, mp.mappingId, mp.targetId || mp.resolution]],
  });
}

export function explain(snapshot, assertionId, revisionId = null, opts = {}) {
  const { state, error } = selectSnapshotState(snapshot, opts);
  if (error) {
    return makeEnvelope(
      "explain",
      { assertionId, revisionId },
      String(opts.asOf || ""),
      String(opts.knownBy || ""),
      {},
      { status: "error", error }
    );
  }

  const allRevs = (snapshot.assertions || []).filter(
    (a) =>
      a.assertionId === assertionId &&
      String(a.availableOn || "") <= state.knownBy &&
      (a.sourceRefs || []).every((s) => state.sources.has(s))
  );
  if (allRevs.length === 0) {
    const mp = state.mappings.find((m) => m.mappingId === assertionId || m.positionKey === assertionId);
    if (mp) {
      const usedSources = new Set(mp.sourceRefs || []);
      const lims = [];
      if (mp.reviewStatus === "proposed") {
        lims.push("Review pending: this mapping decision is tagged reviewStatus='proposed' and does not emit an affirmative public holding.");
      }
      if (mp.reviewStatus === "rejected") {
        lims.push("Mapping rejected: attributed facility holding is withheld.");
      }
      if (mp.reviewStatus === "superseded") {
        lims.push("Mapping superseded: requires a new reviewed decision before attribution.");
      }
      if ((mp.discrepancies || []).length > 0) {
        lims.push("Reopened due to documentary basis discrepancy; prior reviewed evidence and incoming source terms are both preserved.");
      }
      const st =
        mp.resolution === "conflict"
          ? "held"
          : mp.resolution === "confirmed" && mp.reviewStatus === "accepted"
            ? "ok"
            : "partial";
      return makeEnvelope("explain", { assertionId, revisionId }, state.asOf, state.knownBy, state.versions, {
        status: st,
        records: {
          recordType: "mapping",
          mapping: mp,
          resolution: mp.resolution,
          reviewStatus: mp.reviewStatus,
          targetId: mp.targetId,
          reason: mp.reason,
          discrepancies: mp.discrepancies || [],
          priorReviewedBasis: mp.priorReviewedBasis ?? null,
          incomingSourceBasis: mp.incomingSourceBasis ?? null,
          decisionHistory: mp.decisionHistory || [],
        },
        pendingReview: mp.resolution === "candidate" && mp.reviewStatus === "proposed" ? [mp] : [],
        unresolved: ["unresolved", "conflict", "rejected"].includes(mp.resolution) ? [mp] : [],
        held: [],
        issues: [],
        limitations: lims,
        evidenceRefs: collectSources(usedSources, state.sources),
        matchPaths: [[mp.mappingId, mp.targetId || mp.resolution]],
      });
    }
    return makeEnvelope("explain", { assertionId, revisionId }, state.asOf, state.knownBy, state.versions, {
      status: "error",
      error: {
        code: "unknown_id",
        message: `Assertion or mapping '${assertionId}' not found or not publicly available by ${state.knownBy}.`,
      },
    });
  }

  let target = null;
  if (revisionId) {
    target = allRevs.find((a) => a.revisionId === revisionId) || null;
    if (!target) {
      return makeEnvelope("explain", { assertionId, revisionId }, state.asOf, state.knownBy, state.versions, {
        status: "error",
        error: {
          code: "unknown_id",
          message: `Revision '${revisionId}' of assertion '${assertionId}' not visible by ${state.knownBy}.`,
        },
      });
    }
  } else {
    target =
      state.assertions.find((a) => a.assertionId === assertionId) ||
      state.pendingReviewAssertions.find((a) => a.assertionId === assertionId) ||
      allRevs[allRevs.length - 1];
  }

  const supersededBy = allRevs
    .filter((a) => a.supersedesRevisionId === target.revisionId)
    .map((a) => a.revisionId)
    .sort(cmpStr);
  const usedSources = new Set(target.sourceRefs || []);
  const lims = [...(target.limitations || [])];
  if (target.reviewStatus === "proposed") {
    lims.push("Review pending: this assertion is tagged reviewStatus='proposed' and is excluded from public affirmative legal claims.");
  }

  return makeEnvelope(
    "explain",
    { assertionId, revisionId: target.revisionId },
    state.asOf,
    state.knownBy,
    state.versions,
    {
      status: target.reviewStatus === "proposed" ? "partial" : "ok",
      records: {
        assertion: target,
        supersedesRevisionId: target.supersedesRevisionId ?? null,
        visibleSupersededBy: supersededBy,
        rationale: target.rationale ?? null,
        evidenceStatus: target.evidenceStatus,
        operativeStatus: target.operativeStatus,
        reviewStatus: target.reviewStatus,
        dates: {
          effectiveFrom: target.effectiveFrom ?? null,
          effectiveTo: target.effectiveTo ?? null,
          availableOn: target.availableOn ?? null,
          recordedOn: target.recordedOn ?? null,
          reviewedThrough: target.reviewedThrough ?? null,
        },
      },
      pendingReview: target.reviewStatus === "proposed" ? [target] : [],
      unresolved: [],
      held: [],
      issues: [],
      limitations: lims,
      evidenceRefs: collectSources(usedSources, state.sources),
      matchPaths: [[assertionId, target.revisionId]],
    }
  );
}

function isFiniteNum(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function roundScaled(n) {
  return Math.round(n * 1000000) / 1000000;
}

/**
 * Deterministic Hardware 3 (DDTL + USPP Notes) funding reconciliation strictly from selected observations.
 * Mirrors Python `reconcile_hw3_funding` bit-for-bit, enforcing exact reporting-date alignment on
 * point-in-time balance measures so older period balances are NEVER mixed into a later date.
 */
export function reconcileHw3Funding(snapshot, opts = {}) {
  const { state, error } = selectSnapshotState(snapshot, opts);
  if (error) return { status: "error", error };

  const ddtlId = "ins-iren-hw3-ddtl";
  const usppId = "ins-iren-hw3-uspp";
  const ctaId = "ins-iren-hw3-cta";
  const hedgeId = "ins-iren-hw3-hedges";
  const pointInTimeMeasures = new Set([
    "cumulative_funded_or_issued",
    "remaining_commitment",
    "outstanding_principal",
    "escrow_restricted_proceeds",
  ]);

  let targetReportingDate;
  if (opts && opts.reportingDate !== undefined && opts.reportingDate !== null) {
    if (!isValidIsoDate(opts.reportingDate)) {
      return {
        status: "error",
        error: { code: "invalid_reporting_date", message: `Invalid reportingDate: ${opts.reportingDate}` },
      };
    }
    targetReportingDate = String(opts.reportingDate);
  } else {
    const pitDates = Array.from(
      new Set(
        state.observations
          .filter(
            (o) =>
              o.subject.type === "instrument" &&
              (o.subject.id === ddtlId || o.subject.id === usppId) &&
              pointInTimeMeasures.has(o.measure) &&
              isValidIsoDate(o.observedOn)
          )
          .map((o) => String(o.observedOn))
      )
    ).sort(cmpStr);
    if (pitDates.length > 0) {
      targetReportingDate = pitDates[pitDates.length - 1];
    } else {
      const capDates = Array.from(
        new Set(
          state.observations
            .filter(
              (o) =>
                o.subject.type === "instrument" &&
                (o.subject.id === ddtlId || o.subject.id === usppId) &&
                o.measure === "contractual_capacity" &&
                isValidIsoDate(o.observedOn)
            )
            .map((o) => String(o.observedOn))
        )
      ).sort(cmpStr);
      targetReportingDate = capDates.length > 0 ? capDates[capDates.length - 1] : state.asOf;
    }
  }

  const obsCandidates = (insId, measure) => {
    const hits = state.observations.filter(
      (o) =>
        o.subject.type === "instrument" &&
        o.subject.id === insId &&
        o.measure === measure &&
        String(o.observedOn || "") <= targetReportingDate
    );
    hits.sort((a, b) => cmpTuple([b.observedOn || "", b.observationId || ""], [a.observedOn || "", a.observationId || ""]));
    return hits;
  };

  const getContinuingObs = (insId, measure) => obsCandidates(insId, measure)[0] || null;

  const getExactDateObs = (insId, measure) => {
    const hits = obsCandidates(insId, measure);
    const exact = hits.find((o) => String(o.observedOn || "") === targetReportingDate) || null;
    const prior = hits.find((o) => String(o.observedOn || "") < targetReportingDate) || null;
    return [exact, prior];
  };

  const valNum = (obs) => (obs && obs.amountStatus === "known" && isFiniteNum(obs.value) ? Number(obs.value) : null);
  const staleMeta = (obs) =>
    obs && obs.amountStatus === "known" && isFiniteNum(obs.value)
      ? { value: Number(obs.value), observedOn: obs.observedOn ?? null, observationId: obs.observationId ?? null }
      : null;

  const measures = [
    "contractual_capacity",
    "cumulative_funded_or_issued",
    "remaining_commitment",
    "outstanding_principal",
    "escrow_restricted_proceeds",
  ];
  const rows = {};
  const missingLegs = [];

  for (const m of measures) {
    const isPit = pointInTimeMeasures.has(m);
    const [oD, staleD] = isPit ? getExactDateObs(ddtlId, m) : [getContinuingObs(ddtlId, m), null];
    const [oU, staleU] = isPit ? getExactDateObs(usppId, m) : [getContinuingObs(usppId, m), null];
    const vD = valNum(oD);
    const vU = valNum(oU);

    if (m === "escrow_restricted_proceeds") {
      rows[m] = {
        ddtl: null,
        ddtlStatus: oD?.amountStatus || "not_applicable",
        uspp: vU,
        usppStatus: oU?.amountStatus || "unavailable",
        usppStaleObservation: vU === null ? staleMeta(staleU) : null,
        package: vU,
        packageScope: "notes_only",
        complete: vU !== null,
        observedOn: oU?.observedOn ?? null,
        dateAlignment: "exact_reporting_date",
      };
      continue;
    }

    const complete = vD !== null && vU !== null;
    if (!complete && (vD !== null || vU !== null || staleD !== null || staleU !== null)) {
      if (vD === null && (vU !== null || staleD !== null)) missingLegs.push(`${m}:ddtl`);
      if (vU === null && (vD !== null || staleU !== null)) missingLegs.push(`${m}:uspp`);
    }
    const pkg = complete ? roundScaled(vD + vU) : null;
    const rowObj = {
      ddtl: vD,
      ddtlStatus: oD?.amountStatus || (isPit ? "unavailable" : "unknown"),
      ddtlObservedOn: oD?.observedOn ?? null,
      ddtlStaleObservation: isPit && vD === null ? staleMeta(staleD) : null,
      uspp: vU,
      usppStatus: oU?.amountStatus || (isPit ? "unavailable" : "unknown"),
      usppObservedOn: oU?.observedOn ?? null,
      usppStaleObservation: isPit && vU === null ? staleMeta(staleU) : null,
      package: pkg,
      complete,
      dateAlignment: isPit ? "exact_reporting_date" : "continuing_contractual",
      precisionNote: oD?.precisionNote ?? oU?.precisionNote ?? null,
    };
    if (m === "outstanding_principal") {
      const [repAggObs] = getExactDateObs(ctaId, "reported_package_outstanding_principal");
      const repVal = valNum(repAggObs);
      if (repVal !== null) {
        let recSt = "mismatch_with_computed_sum";
        if (pkg !== null && Math.abs(pkg - repVal) < 1e-6) recSt = "reconciled";
        else if (pkg === null) recSt = "unreconciled_missing_leg";
        rowObj.reportedAggregate = {
          value: repVal,
          observedOn: repAggObs?.observedOn ?? null,
          sourceRefs: [...(repAggObs?.sourceRefs || [])],
          reconciliationStatus: recSt,
        };
      }
    }
    rows[m] = rowObj;
  }

  const [cfDObs] = getExactDateObs(ddtlId, "cumulative_funded_or_issued");
  const [opDObs] = getExactDateObs(ddtlId, "outstanding_principal");
  const [cfUObs] = getExactDateObs(usppId, "cumulative_funded_or_issued");
  const [opUObs] = getExactDateObs(usppId, "outstanding_principal");
  const cfD = valNum(cfDObs);
  const opD = valNum(opDObs);
  const cfU = valNum(cfUObs);
  const opU = valNum(opUObs);
  const diffD = cfD !== null && opD !== null ? roundScaled(cfD - opD) : null;
  const diffU = cfU !== null && opU !== null ? roundScaled(cfU - opU) : null;
  const diffPkg = diffD !== null && diffU !== null ? roundScaled(diffD + diffU) : null;
  rows.funded_less_principal_derived = {
    ddtl: diffD,
    ddtlStatus: diffD !== null ? "known" : "unavailable",
    uspp: diffU,
    usppStatus: diffU !== null ? "known" : "unavailable",
    package: diffPkg,
    complete: diffPkg !== null,
    derived: true,
    reportingDate: targetReportingDate,
    note: "Derived difference at issuer-reported precision for matching reporting-date observations; never mixes prior-period balances or infers an exact amortization schedule from rounded numbers.",
  };

  const capD = valNum(getContinuingObs(ddtlId, "contractual_capacity"));
  const [remDObs] = getExactDateObs(ddtlId, "remaining_commitment");
  const remD = valNum(remDObs);
  const capU = valNum(getContinuingObs(usppId, "contractual_capacity"));
  const [remUObs] = getExactDateObs(usppId, "remaining_commitment");
  const remU = valNum(remUObs);
  const checks = {
    ddtlCapacityReconciles: cfD !== null && remD !== null && capD !== null ? Math.abs(cfD + remD - capD) < 1e-6 : null,
    usppCapacityReconciles: cfU !== null && remU !== null && capU !== null ? Math.abs(cfU + remU - capU) < 1e-6 : null,
    packageCapacityReconciles:
      cfD !== null && cfU !== null && remD !== null && remU !== null && capD !== null && capU !== null
        ? Math.abs(cfD + cfU + remD + remU - (capD + capU)) < 1e-6
        : null,
  };

  const ddtlSpreadObs = getContinuingObs(ddtlId, "contractual_spread");
  const ddtlUndrawnObs = getContinuingObs(ddtlId, "undrawn_fee_rate");
  const usppCouponObs = getContinuingObs(usppId, "contractual_coupon");
  const [ddtlEffObs, ddtlEffStale] = getExactDateObs(ddtlId, "effective_accounting_rate");
  const [usppEffObs, usppEffStale] = getExactDateObs(usppId, "effective_accounting_rate");
  const [swapObs, swapStale] = getExactDateObs(hedgeId, "swap_notional");

  const pricing = {
    ddtlSpreadBps: valNum(ddtlSpreadObs),
    ddtlBenchmark: ddtlSpreadObs?.benchmark ?? null,
    ddtlRatingGrid: ddtlSpreadObs?.ratingGrid ?? null,
    ddtlUndrawnFeePct: valNum(ddtlUndrawnObs),
    usppCouponPct: valNum(usppCouponObs),
    ddtlEffectiveRatePct: valNum(ddtlEffObs),
    ddtlEffectiveRateObservedOn: ddtlEffObs?.observedOn ?? null,
    ddtlEffectiveRateStale: ddtlEffObs === null ? staleMeta(ddtlEffStale) : null,
    usppEffectiveRatePct: valNum(usppEffObs),
    usppEffectiveRateObservedOn: usppEffObs?.observedOn ?? null,
    usppEffectiveRateStale: usppEffObs === null ? staleMeta(usppEffStale) : null,
    swapNotionalUsdM: valNum(swapObs),
    swapNotionalObservedOn: swapObs?.observedOn ?? null,
    swapNotionalStale: swapObs === null ? staleMeta(swapStale) : null,
  };

  const subsequentEvents = state.observations
    .filter(
      (o) =>
        o.subject.type === "instrument" &&
        (o.subject.id === ddtlId || o.subject.id === usppId) &&
        (o.measure === "escrow_release" || o.measure === "borrowing_draw") &&
        String(o.observedOn || "") > targetReportingDate
    )
    .sort((a, b) => cmpTuple([a.observedOn || "", a.observationId || ""], [b.observedOn || "", b.observationId || ""]));

  const uniqMissing = Array.from(new Set(missingLegs)).sort(cmpStr);
  return {
    status: uniqMissing.length > 0 ? "incomplete_reconciliation" : "ok",
    asOf: state.asOf,
    knownBy: state.knownBy,
    reportingDate: targetReportingDate,
    rows,
    pricing,
    checks,
    missingLegs: uniqMissing,
    subsequentEvents,
  };
}

/**
 * Idempotent replay of October 1 subsequent events without rolling them into September 30 or fabricating October principal.
 */
export function applyHw3October1Events(sep30Reconciliation, events) {
  const rows = sep30Reconciliation?.rows || {};
  const sep30EscrowRaw = rows.escrow_restricted_proceeds?.uspp ?? null;
  const sep30Escrow = isFiniteNum(sep30EscrowRaw) ? sep30EscrowRaw : null;
  const sep30UsppIssuedRaw = rows.cumulative_funded_or_issued?.uspp ?? null;
  const sep30DdtlFundedRaw = rows.cumulative_funded_or_issued?.ddtl ?? null;

  const seenKeys = new Set();
  const appliedEvents = [];
  const skippedDuplicates = [];
  let escrowReleased = 0;
  let newDdtlBorrowing = 0;
  const newUsppIssued = 0;

  for (const ev of events || []) {
    if (!ev || typeof ev !== "object") continue;
    const ek = String(ev.eventKey || ev.observationId || "");
    if (!ek) continue;
    if (seenKeys.has(ek)) {
      skippedDuplicates.push(ek);
      continue;
    }
    seenKeys.add(ek);
    const val = isFiniteNum(ev.value) ? ev.value : 0;
    if (ev.measure === "escrow_release") {
      escrowReleased = roundScaled(escrowReleased + val);
      appliedEvents.push({
        eventKey: ek,
        date: ev.observedOn ?? null,
        kind: "escrow_release",
        amountUsdM: val,
        addsNewPrincipal: false,
      });
    } else if (ev.measure === "borrowing_draw") {
      newDdtlBorrowing = roundScaled(newDdtlBorrowing + val);
      appliedEvents.push({
        eventKey: ek,
        date: ev.observedOn ?? null,
        kind: "new_borrowing",
        amountUsdM: val,
        addsNewPrincipal: true,
      });
    }
  }

  const postEscrow = sep30Escrow !== null ? roundScaled(sep30Escrow - escrowReleased) : null;
  return {
    sep30Unchanged: {
      ddtlOutstandingPrincipal: rows.outstanding_principal?.ddtl ?? null,
      usppOutstandingPrincipal: rows.outstanding_principal?.uspp ?? null,
      usppRestrictedEscrow: sep30EscrowRaw,
    },
    appliedEvents,
    skippedDuplicateEventKeys: skippedDuplicates,
    escrowReleasedUsdM: escrowReleased,
    postEventRestrictedEscrowUsdM: postEscrow,
    newUsppIssuedPrincipalUsdM: newUsppIssued,
    newDdtlBorrowingUsdM: newDdtlBorrowing,
    octoberTotalPrincipalUsdM: null,
    octoberPrincipalStatus: "unknown",
    octoberPrincipalReason:
      "October 1 events do not establish an October total principal balance without reconciling all intervening monthly amortization and activity.",
    sep30UsppIssuedUsdM: sep30UsppIssuedRaw,
    sep30DdtlFundedUsdM: sep30DdtlFundedRaw,
  };
}

/**
 * Pure contractual rule evaluator for Ex. 10.38 (Remarketing Right), Ex. 10.54 (MSA), and Interim Hedge Guarantees.
 * Mirrors Python `evaluate_hw3_remarketing_rule` bit-for-bit across §§1.2, 2.1(a)–(d), 2.2(a)–(b).
 */
export function evaluateHw3RemarketingRule(scenario = {}) {
  const sc = scenario || {};
  const trancheId = String(sc.trancheId || "T2");
  const allTranches = (sc.allTranches || ["T1", "T2", "T3", "T4"]).map(String);
  const hedgeTransferred = new Set((sc.hedgeTransferredTranches || []).map(String));
  const hedgeState = {};
  for (const t of allTranches) {
    hedgeState[t] = hedgeTransferred.has(t)
      ? "transferred_to_secured_structure"
      : "interim_parent_support_unconfirmed_transfer";
  }
  const managerServiceFailure = Boolean(sc.managerServiceFailure);

  const notesInEscrowOnly = Boolean(sc.notesInEscrowOnly);
  const borrowingOccurred = Boolean(sc.borrowingOccurred);
  const escrowReleased = Boolean(sc.escrowReleased);
  const creditEvent = (borrowingOccurred || escrowReleased) && !notesInEscrowOnly;
  const trancheTerminated = Boolean(sc.trancheTerminated);
  const disposalConsummated = Boolean(sc.disposalConsummated);
  const remarketingPeriodExpiredUnmet = Boolean(sc.remarketingPeriodExpiredUnmet);
  const rvgTrigger = disposalConsummated || remarketingPeriodExpiredUnmet;
  const agentEnforcedDuringRemarketing = Boolean(sc.collateralAgentEnforcedDuringRemarketing);
  const agentEnforcedAfterRemarketing = Boolean(sc.collateralAgentEnforcedAfterRemarketingPeriod);

  const trancheAccepted = Boolean(sc.trancheAccepted);
  const t4Accepted = Boolean(sc.t4Accepted) || (trancheId === "T4" && trancheAccepted);
  const dischargeSecured = Boolean(sc.dischargeOfSecuredObligations);
  const allTranchesReleased = Boolean(sc.allTranchesReleased);
  const terminatedTrancheFullySettled = Boolean(
    trancheTerminated &&
      sc.ddtlPrepaidForTranche &&
      sc.usppRedemptionOfferMadeForTranche &&
      sc.upfrontAmountRepaidForTranche
  );
  const paymentAvoided = Boolean(sc.paymentAvoidedOrReturned);
  const avoidedAmt = sc.avoidedPaymentAmountUsdM;

  const makeOther = (val) => {
    const out = {};
    for (const t of allTranches) {
      if (t !== trancheId) out[t] = val;
    }
    return out;
  };

  const econLossNote =
    "Contractual shortfall is an arithmetic payment-formula output, not an estimate of ultimate economic loss or post-subrogation recovery (§2.2(c)).";

  // 1. Reinstatement (§2.2(b))
  if (paymentAvoided) {
    const reinstatedVal = isFiniteNum(avoidedAmt) ? Number(avoidedAmt) : null;
    return {
      hypothetical: true,
      trancheId,
      verdict: "reinstated_avoided_payment",
      terminationScope: "reinstated_for_avoided_payment",
      guaranteeTerminated: false,
      guaranteeTerminationBasis: null,
      trancheReleased: false,
      reinstatementTriggered: true,
      reinstatedAmountUsdM: reinstatedVal,
      creditEventOccurred: creditEvent,
      validTrancheTermination: trancheTerminated,
      rvgTriggerOccurred: rvgTrigger,
      debtLimbEligible: false,
      debtLimbTriggered: false,
      calculatedContractualShortfallUsdM: null,
      shortfallAmountStatus: "not_applicable",
      debtPaymentObligationEstablished: false,
      debtPaymentObligationStatus: "reinstated_per_section_2_2_b",
      writtenDemandStatus: "reinstated_collateral_agent_rights",
      debtPaymentTiming: "immediate_reinstated_rights_per_section_2_2_b",
      refundLimbEligible: false,
      refundLimbTriggered: false,
      refundLimbCarvedOutByEnforcement: false,
      refundEvidenceStatus: "reinstated_if_upfront_payment_avoided",
      refundPaymentObligationEstablished: false,
      refundPayableUsdM: null,
      missingInputs: reinstatedVal !== null ? [] : ["avoidedPaymentAmountUsdM"],
      missingRefundInputs: [],
      estimatedDollarLossUsdM: null,
      ultimateEconomicLossUsdM: null,
      economicLossMethodologyStatus: "unavailable_not_modeled",
      economicLossNote: econLossNote,
      amountStatus: reinstatedVal !== null ? "known" : "formula_missing_inputs",
      otherTranches: makeOther("unchanged_separate_state"),
      hedgeSupportStateByTranche: hedgeState,
      msaServicePerformanceNoticeOnly: managerServiceFailure,
      msaDebtGuaranteeCreated: false,
      msaScopeIndependent: true,
      reason:
        "Under Ex. 10.38 §2.2(b), any payment of Guaranteed Obligations avoided, rescinded, or returned upon Company insolvency/bankruptcy reinstates Guarantor's obligations with respect to that payment notwithstanding prior release or termination.",
    };
  }

  // 2. Guarantee-Wide Termination (§1.2 Guarantee Termination Date & §2.2(a))
  let guaranteeTermBasis = null;
  if (dischargeSecured) guaranteeTermBasis = "discharge_of_secured_obligations";
  else if (t4Accepted) guaranteeTermBasis = "t4_acceptance_date";
  else if (allTranchesReleased) guaranteeTermBasis = "all_tranches_released";

  if (guaranteeTermBasis !== null) {
    const basisDesc = {
      discharge_of_secured_obligations: "Discharge of Secured Obligations (§1.2(a))",
      t4_acceptance_date: "T4 Acceptance Date (§1.2(b))",
      all_tranches_released: "Tranche Release Date for all Tranches (§1.2(c))",
    }[guaranteeTermBasis];
    return {
      hypothetical: true,
      trancheId,
      verdict: "guarantee_terminated_wide",
      terminationScope: "guarantee_wide",
      guaranteeTerminated: true,
      guaranteeTerminationBasis: guaranteeTermBasis,
      trancheReleased: true,
      reinstatementTriggered: false,
      reinstatedAmountUsdM: null,
      creditEventOccurred: creditEvent,
      validTrancheTermination: trancheTerminated,
      rvgTriggerOccurred: rvgTrigger,
      debtLimbEligible: false,
      debtLimbTriggered: false,
      calculatedContractualShortfallUsdM: null,
      shortfallAmountStatus: "not_applicable",
      debtPaymentObligationEstablished: false,
      debtPaymentObligationStatus: "terminated_guarantee_wide",
      writtenDemandStatus: "not_applicable",
      debtPaymentTiming: null,
      refundLimbEligible: false,
      refundLimbTriggered: false,
      refundLimbCarvedOutByEnforcement: false,
      refundEvidenceStatus: "terminated_guarantee_wide",
      refundPaymentObligationEstablished: false,
      refundPayableUsdM: null,
      missingInputs: [],
      missingRefundInputs: [],
      estimatedDollarLossUsdM: null,
      ultimateEconomicLossUsdM: null,
      economicLossMethodologyStatus: "unavailable_not_modeled",
      economicLossNote: econLossNote,
      amountStatus: "not_applicable",
      otherTranches: makeOther("released_by_guarantee_termination"),
      hedgeSupportStateByTranche: hedgeState,
      msaServicePerformanceNoticeOnly: managerServiceFailure,
      msaDebtGuaranteeCreated: false,
      msaScopeIndependent: true,
      reason: `Ex. 10.38 Guarantee Termination Date occurred via ${basisDesc}: the ENTIRE Remarketing Right Guarantee is automatically released, discharged, and of no further force or effect across ALL tranches (§2.2(a), subject only to §2.2(b) insolvency reinstatement). Ex. 10.54 MSA Guarantee and Interim Hedge Guarantees remain independently governed.`,
    };
  }

  // 3. Individual Tranche Release (§1.2 Tranche Release Date & §2.2(a))
  if (trancheAccepted || terminatedTrancheFullySettled) {
    const relBasis = trancheAccepted ? "customer_acceptance" : "termination_full_settlement";
    return {
      hypothetical: true,
      trancheId,
      verdict: "released_for_tranche_only",
      terminationScope: "tranche_only",
      guaranteeTerminated: false,
      guaranteeTerminationBasis: null,
      trancheReleased: true,
      trancheReleaseBasis: relBasis,
      reinstatementTriggered: false,
      reinstatedAmountUsdM: null,
      creditEventOccurred: creditEvent,
      validTrancheTermination: trancheTerminated,
      rvgTriggerOccurred: rvgTrigger,
      debtLimbEligible: false,
      debtLimbTriggered: false,
      calculatedContractualShortfallUsdM: null,
      shortfallAmountStatus: "not_applicable",
      debtPaymentObligationEstablished: false,
      debtPaymentObligationStatus: "released_for_tranche",
      writtenDemandStatus: "not_applicable",
      debtPaymentTiming: null,
      refundLimbEligible: false,
      refundLimbTriggered: false,
      refundLimbCarvedOutByEnforcement: false,
      refundEvidenceStatus: "released_for_tranche",
      refundPaymentObligationEstablished: false,
      refundPayableUsdM: null,
      missingInputs: [],
      missingRefundInputs: [],
      estimatedDollarLossUsdM: null,
      ultimateEconomicLossUsdM: null,
      economicLossMethodologyStatus: "unavailable_not_modeled",
      economicLossNote: econLossNote,
      amountStatus: "not_applicable",
      otherTranches: makeOther("unchanged_separate_state"),
      hedgeSupportStateByTranche: hedgeState,
      msaServicePerformanceNoticeOnly: managerServiceFailure,
      msaDebtGuaranteeCreated: false,
      msaScopeIndependent: true,
      reason: `Ex. 10.38 §1.2 & §2.2(a) auto-releases ONLY ${trancheId} (${relBasis}); remaining tranches retain their own separate states (subject to §2.2(b) reinstatement).`,
    };
  }

  // 4. Active Evaluation: §2.1(a)(i) Debt Shortfall Limb vs §2.1(a)(ii) Refund Limb
  const debtLimbEligible = Boolean(creditEvent && trancheTerminated && rvgTrigger);
  const demandSent = Boolean(sc.writtenDemandDelivered);

  // Under §2.1(d), deemed delivery requires BOTH stay preventing notice delivery AND first Business Day post-Remarketing Period reached
  const stayRaw =
    sc.automaticStayPreventsNotice !== undefined && sc.automaticStayPreventsNotice !== null
      ? sc.automaticStayPreventsNotice
      : sc.automaticStayInEffect;
  const stayAppliesToNotice = sc.stayAppliesToNoticeDelivery !== false;
  const stayPreventsNotice = Boolean(stayRaw) && stayAppliesToNotice;
  const firstBdPostRmk =
    sc.firstBusinessDayAfterRemarketingPeriodReached !== undefined && sc.firstBusinessDayAfterRemarketingPeriodReached !== null
      ? sc.firstBusinessDayAfterRemarketingPeriodReached
      : sc.remarketingPeriodEnded;
  const deemedDateReached = Boolean(firstBdPostRmk);

  const missingDebtNumeric = [];
  if (debtLimbEligible) {
    if (!isFiniteNum(sc.trancheDebtAllocatedUsdM)) missingDebtNumeric.push("trancheDebtAllocatedUsdM");
    if (!isFiniteNum(sc.dispositionNetProceedsUsdM)) missingDebtNumeric.push("dispositionNetProceedsUsdM");
    if (!isFiniteNum(sc.appliedEquityProceedsUsdM)) missingDebtNumeric.push("appliedEquityProceedsUsdM");
  }

  let shortfallVal = null;
  let shortfallStatus = "not_applicable";
  if (debtLimbEligible) {
    if (missingDebtNumeric.length === 0) {
      shortfallVal = Math.max(0, roundScaled(sc.trancheDebtAllocatedUsdM - sc.dispositionNetProceedsUsdM - sc.appliedEquityProceedsUsdM));
      shortfallStatus = "known";
    } else {
      shortfallStatus = "formula_missing_inputs";
    }
  }

  const zeroShortfall = Boolean(debtLimbEligible && shortfallVal !== null && shortfallVal === 0);

  let writtenDemandStatus;
  let debtPaymentStatus;
  let debtTiming;
  let debtPaymentEstablished;
  if (!debtLimbEligible || zeroShortfall) {
    writtenDemandStatus = "not_required_yet";
    debtTiming = null;
    debtPaymentStatus = zeroShortfall ? "zero_net_shortfall_no_payment_due" : "not_eligible";
    debtPaymentEstablished = false;
  } else if (demandSent) {
    writtenDemandStatus = "delivered";
    debtTiming = "within_5_business_days_post_demand_sydney_4pm_cutoff";
    debtPaymentStatus = missingDebtNumeric.length > 0 ? "eligible_inputs_missing" : "payable_within_5_business_days";
    debtPaymentEstablished = missingDebtNumeric.length === 0;
  } else if (stayPreventsNotice && deemedDateReached) {
    writtenDemandStatus = "deemed_delivered_automatic_stay";
    debtTiming = "deemed_first_business_day_post_remarketing_period_plus_5_business_days";
    debtPaymentStatus = missingDebtNumeric.length > 0 ? "eligible_inputs_missing" : "payable_within_5_business_days";
    debtPaymentEstablished = missingDebtNumeric.length === 0;
  } else if (stayPreventsNotice && !deemedDateReached) {
    writtenDemandStatus = "pending_deemed_delivery_post_remarketing_period";
    debtTiming = "pending_first_business_day_post_remarketing_period_then_5_business_days";
    debtPaymentStatus =
      missingDebtNumeric.length > 0 ? "eligible_inputs_missing" : "eligible_pending_deemed_delivery_post_remarketing_period";
    debtPaymentEstablished = false;
  } else {
    writtenDemandStatus = "pending_written_demand";
    debtTiming = "within_5_business_days_post_demand_sydney_4pm_cutoff";
    debtPaymentStatus = missingDebtNumeric.length > 0 ? "eligible_inputs_missing" : "eligible_pending_written_demand";
    debtPaymentEstablished = false;
  }

  const missingInputs = [...missingDebtNumeric];
  if (debtLimbEligible && !zeroShortfall) {
    if (writtenDemandStatus === "pending_written_demand") missingInputs.push("writtenDemandDelivered");
    else if (writtenDemandStatus === "pending_deemed_delivery_post_remarketing_period") {
      missingInputs.push("firstBusinessDayAfterRemarketingPeriodReached");
    }
  }

  const refundCarvedOut = Boolean(agentEnforcedDuringRemarketing);
  const refundLimbEligible = Boolean(creditEvent && trancheTerminated && !refundCarvedOut);
  const upfrontAlreadyRepaid = Boolean(sc.upfrontAmountAlreadyRepaid);
  const upfrontDueUnderContract = sc.upfrontAmountDueUnderContract;
  const unpaidUpfrontRaw = sc.unpaidUpfrontAmountDueUsdM;
  const refundEquity = isFiniteNum(sc.appliedRefundEquityProceedsUsdM) ? Number(sc.appliedRefundEquityProceedsUsdM) : 0;

  const missingRefundInputs = [];
  let refundPayable = null;
  let refundPaymentEstablished = false;
  let refundEvidenceStatus;

  if (!creditEvent || !trancheTerminated) {
    refundEvidenceStatus = "not_eligible";
  } else if (refundCarvedOut) {
    refundEvidenceStatus = "carved_out_by_enforcement";
    refundPayable = 0;
  } else if (upfrontAlreadyRepaid || (isFiniteNum(unpaidUpfrontRaw) && Number(unpaidUpfrontRaw) === 0)) {
    refundEvidenceStatus = "none_already_repaid";
    refundPayable = 0;
  } else {
    if (upfrontDueUnderContract !== true) missingRefundInputs.push("upfrontAmountDueUnderContract");
    if (!isFiniteNum(unpaidUpfrontRaw) || Number(unpaidUpfrontRaw) < 0) missingRefundInputs.push("unpaidUpfrontAmountDueUsdM");
    if (missingRefundInputs.length === 0) {
      refundPayable = Math.max(0, roundScaled(Number(unpaidUpfrontRaw) - refundEquity));
      refundPaymentEstablished = refundPayable > 0;
      refundEvidenceStatus = refundPaymentEstablished
        ? "payable_when_due_without_demand"
        : "offset_in_full_by_equity_proceeds";
    } else {
      refundEvidenceStatus = "insufficient_evidence";
    }
  }

  let verdict;
  let reason;
  if (!creditEvent) {
    verdict = "insufficient_evidence";
    reason =
      "Note issuance into escrow alone does NOT constitute a Credit Event under Ex. 10.38 §1.2 (requires Borrowing and/or Escrow Release for the tranche).";
  } else if (!trancheTerminated) {
    verdict = "insufficient_evidence";
    reason =
      "A Credit Event alone without valid Customer non-acceptance and Tranche Termination Date establishes zero parent payment obligation.";
  } else if (!rvgTrigger) {
    if (refundPaymentEstablished) {
      verdict = "refund_payable_without_demand_debt_limb_not_triggered";
      reason =
        "§2.1(a)(i) debt limb is NOT triggered without an RVG Trigger. §2.1(a)(ii) Microsoft Upfront Amount refund obligation is established and payable automatically when due without Collateral Agent demand (no §2.1(c) Remarketing Period enforcement carve-out).";
    } else if (refundEvidenceStatus === "none_already_repaid") {
      verdict = "no_refund_due_debt_limb_not_triggered";
      reason =
        "§2.1(a)(i) debt limb is NOT triggered without an RVG Trigger, and §2.1(a)(ii) creates no refund obligation because the Upfront Amount was already repaid by the Company.";
    } else if (refundCarvedOut) {
      verdict = "refund_carved_out_debt_limb_not_triggered";
      reason =
        "§2.1(a)(i) debt limb is NOT triggered without an RVG Trigger, and §2.1(a)(ii) refund liability is completely carved out under §2.1(c) because the Collateral Agent enforced/took control during the Remarketing Period.";
    } else {
      verdict = "refund_limb_eligible_insufficient_evidence_debt_limb_not_triggered";
      reason =
        "§2.1(a)(i) debt limb is NOT triggered without an RVG Trigger. Although §2.1(a)(ii) refund limb eligibility is met, Credit Event + termination alone do NOT establish a refund payment obligation without evidence of an actual unpaid Upfront Amount due under the Customer Contract.";
    }
  } else if (zeroShortfall) {
    verdict = "zero_net_shortfall_no_payment_due";
    reason =
      "§2.1(a)(i) triggers occurred, but Disposition Net Proceeds and §2.1(b) Equity Proceeds fully cover the tranche debt allocation (net contractual shortfall = $0; no parent payment required).";
  } else if (missingDebtNumeric.length > 0) {
    verdict = "conditional_triggers_met_inputs_missing";
    reason =
      "Contractual triggers for §2.1(a)(i) debt limb satisfied; calculating contractual shortfall requires tranche debt allocation, applied disposition Net Proceeds, and §2.1(b) Equity Proceeds credits.";
  } else if (writtenDemandStatus === "pending_written_demand") {
    verdict = "debt_shortfall_computed_pending_written_demand";
    reason =
      "Arithmetic §2.1(a)(i) contractual shortfall computed, but procedural written demand (§2.1(d), payable within 5 Business Days; 4:00 p.m. Sydney cutoff) has not been delivered; payment is not yet due and economic loss is not modeled.";
  } else if (writtenDemandStatus === "pending_deemed_delivery_post_remarketing_period") {
    verdict = "debt_shortfall_computed_pending_deemed_delivery";
    reason =
      "Arithmetic §2.1(a)(i) contractual shortfall computed and stay prevents notice delivery, but under §2.1(d) deemed presentation occurs only on the first Business Day after the end of the Remarketing Period.";
  } else {
    verdict = "conditional_triggers_met";
    reason =
      "Contractual triggers and written demand (or §2.1(d) post-Remarketing-Period automatic-stay deemed delivery) satisfied; contractual shortfall payable within 5 Business Days (distinct from ultimate economic loss/recovery).";
  }

  return {
    hypothetical: true,
    trancheId,
    verdict,
    terminationScope: "none",
    guaranteeTerminated: false,
    guaranteeTerminationBasis: null,
    trancheReleased: false,
    reinstatementTriggered: false,
    reinstatedAmountUsdM: null,
    creditEventOccurred: creditEvent,
    validTrancheTermination: trancheTerminated,
    rvgTriggerOccurred: rvgTrigger,
    debtLimbEligible,
    debtLimbTriggered: debtLimbEligible,
    calculatedContractualShortfallUsdM: shortfallVal,
    shortfallAmountStatus: shortfallStatus,
    debtPaymentObligationEstablished: debtPaymentEstablished,
    debtPaymentObligationStatus: debtPaymentStatus,
    writtenDemandStatus,
    debtPaymentTiming: debtTiming,
    refundLimbEligible,
    refundLimbTriggered: refundPaymentEstablished,
    refundLimbCarvedOutByEnforcement: refundCarvedOut,
    postRemarketingEnforcementCarveOutInapplicable: Boolean(agentEnforcedAfterRemarketing && !refundCarvedOut),
    refundEvidenceStatus,
    refundPaymentObligationEstablished: refundPaymentEstablished,
    refundPayableUsdM: refundPayable,
    missingInputs,
    missingRefundInputs,
    estimatedDollarLossUsdM: null,
    ultimateEconomicLossUsdM: null,
    economicLossMethodologyStatus: "unavailable_not_modeled",
    economicLossNote: econLossNote,
    amountStatus: shortfallStatus,
    otherTranches: makeOther("unchanged_separate_state"),
    hedgeSupportStateByTranche: hedgeState,
    msaServicePerformanceNoticeOnly: managerServiceFailure,
    msaDebtGuaranteeCreated: false,
    msaScopeIndependent: true,
    reason,
  };
}

/**
 * Pure rule-boundary evaluator for CTA §6.12, Cash Trap, Resizing §5.25, and LTC Event (strictly hypothetical).
 */
export function evaluateHw3CovenantRule(scenario = {}) {
  const sc = scenario || {};
  const rule = String(sc.rule || "");
  if (rule === "dscr_min_105") {
    const breach = Number(sc.dscr) < 1.05;
    return {
      hypothetical: true,
      observedRealWorldBreach: false,
      rule,
      clause: "CTA §6.12 / §7.2",
      threshold: 1.05,
      triggered: breach,
      equityCureAvailable: breach,
      note: "Strict inequality: DSCR < 1.05:1.00 breaches Financial Covenant (subject to §7.2 Equity Cure); exact 1.05:1.00 is compliant.",
    };
  }
  if (rule === "cash_trap") {
    const months = Number.parseInt(sc.consecutiveMonths ?? 1, 10);
    const cashTrap = Number(sc.dscr) < 1.1;
    const prepayEvent = cashTrap && months >= 6;
    return {
      hypothetical: true,
      observedRealWorldBreach: false,
      rule,
      clause: "CTA Definitions; S3 §2.09(b)(v); S4 §8.6(a)(iv)",
      threshold: 1.1,
      cashTrapEventTriggered: cashTrap,
      cashTrapPrepaymentEventTriggered: prepayEvent,
      consecutiveMonths: months,
      note: "Strict inequality: DSCR < 1.10:1.00 triggers initial Cash Trap Event; continuing for 6 consecutive months triggers Cash Trap Prepayment Event (exact 1.10:1.00 does not trigger).",
    };
  }
  if (rule === "resizing_120") {
    const triggered = Number(sc.projectedDscr) < 1.2;
    return {
      hypothetical: true,
      observedRealWorldBreach: false,
      rule,
      clause: "CTA §5.25; S3 §2.09(b)(vii); S4 §8.6(a)(vi)",
      threshold: 1.2,
      triggered,
      note: "Strict inequality: Projected DSCR < 1.20:1.00 at T3 or T4 Resizing Trigger Date triggers Resizing Trigger Event (exact 1.20:1.00 is compliant).",
    };
  }
  if (rule === "ltc_65") {
    const netBase = Math.max(0, roundScaled(Number(sc.infraCapexUsdM) - Number(sc.gpuDepreciatedAmountUsdM)));
    const thresholdAmt = roundScaled(0.65 * netBase);
    const triggered = Number(sc.aggregateDebtUsdM) > thresholdAmt;
    return {
      hypothetical: true,
      observedRealWorldBreach: false,
      rule,
      clause: "CTA Definition (LTC Event); S3 §2.09(b)(vi); S4 §8.6(a)(v)",
      thresholdPct: 65.0,
      ltcThresholdAmountUsdM: thresholdAmt,
      triggered,
      note: "Strict inequality: aggregate Loans + Notes > 65% of max(0, Infrastructure CapEx - GPU Depreciated Amount) triggers LTC Event (exact 65.0% does not trigger).",
    };
  }
  throw new Error(`Unknown HW3 covenant rule: ${rule}`);
}
