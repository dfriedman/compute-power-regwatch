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
      const superseded = new Set(visibleRevs.filter((r) => r.supersedesRevisionId).map((r) => String(r.supersedesRevisionId)));
      const leaves = visibleRevs.filter((r) => !superseded.has(String(r.revisionId)));
      if (leaves.length > 1) {
        held.push({
          factType: "assertion",
          factId,
          subject: leaves[0].subject ?? null,
          object: leaves[0].object ?? null,
          governingInstrumentId: leaves[0].governingInstrumentId ?? null,
          revisionIds: leaves.map((r) => String(r.revisionId)).sort(cmpStr),
          reasonCode: "conflicting_competing_revisions",
          reason: `Multiple competing active revisions exist for assertion '${factId}'.`,
        });
      } else if (leaves.length === 1) {
        const r = leaves[0];
        const effFrom = String(r.effectiveFrom || "");
        const effTo = r.effectiveTo;
        if (effFrom <= asOf && (effTo === null || effTo === undefined || asOf < String(effTo))) {
          active.push(r);
        }
      }
    }
  }

  return { active, held };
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
  // Strict browser/JS snapshot-date lock (§4 item 4, T14): NEVER silently substitute latest snapshot!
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

  // Detect conflicting observations sharing balanceKey at latest observedOn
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

  return {
    state: {
      asOf: reqAsOf,
      knownBy: reqKnownBy,
      groups: new Map((snapshot.groups || []).map((g) => [g.groupId, g])),
      entities: new Map((snapshot.entities || []).map((e) => [e.entityId, e])),
      instruments: new Map((snapshot.instruments || []).map((i) => [i.instrumentId, i])),
      obligations: new Map((snapshot.obligations || []).map((o) => [o.obligationId, o])),
      sources: visSources,
      assertions: asrRes.active,
      observations: activeObs,
      mappings: visMappings,
      issues: visIssues,
      held: heldAll,
      versions: {
        schemaVersion: snapshot.schemaVersion,
        registryVersion: snapshot.registryVersion,
        sourceVersions: snapshot.sourceVersions,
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

  const memberIds = Array.from(new Set(grp.memberEntityIds || [])).sort(cmpStr);
  const memberSet = new Set(memberIds);
  const memberEntities = memberIds.filter((eid) => state.entities.has(eid)).map((eid) => state.entities.get(eid));

  const insReasons = new Map();
  const matchPaths = [];
  const usedSources = new Set();

  for (const asr of state.assertions) {
    if (asr.predicate === "member_of") continue;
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

  const connectedInstruments = [];
  for (const iid of Array.from(insReasons.keys()).sort(cmpStr)) {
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
      matchedVia: [...insReasons.get(iid)].sort((a, b) =>
        cmpTuple([a.entityId, a.predicate, a.assertionId], [b.entityId, b.predicate, b.assertionId])
      ),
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
    if (m.resolution === "confirmed") resolvedMappings.push(m);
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
  const status = unresolvedMappings.length > 0 || relIssues.length > 0 ? "partial" : "ok";
  return makeEnvelope("groupContext", { groupId, authority: grp.authority }, state.asOf, state.knownBy, state.versions, {
    status,
    records: {
      group: grp,
      memberEntities,
      instruments: connectedInstruments,
      counts: {
        memberEntities: memberEntities.length,
        instruments: connectedInstruments.length,
        resolvedMappings: resolvedMappings.length,
        unresolvedMappings: unresolvedMappings.length,
      },
      resolvedMappings,
    },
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
  const groupMemberships = [];
  const relatedContext = [];
  const usedSources = new Set();
  const matchPaths = [];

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
      const instrumentId =
        obj.type === "instrument" ? obj.id : state.obligations.get(obj.id)?.instrumentId ?? null;
      directRoles.push({
        assertionId: asr.assertionId,
        revisionId: asr.revisionId,
        predicate: pred,
        capacity: asr.capacity ?? null,
        objectType: obj.type,
        objectId: obj.id,
        governingInstrumentId: asr.governingInstrumentId ?? null,
        instrumentId,
        evidenceStatus: asr.evidenceStatus,
        operativeStatus: asr.operativeStatus,
        reviewStatus: asr.reviewStatus,
        scope: asr.scope ?? null,
        effectiveFrom: asr.effectiveFrom ?? null,
        effectiveTo: asr.effectiveTo ?? null,
        availableOn: asr.availableOn ?? null,
        sourceRefs: asr.sourceRefs || [],
        limitations: asr.limitations || [],
      });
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

  const sortedGroups = Array.from(new Set(groupMemberships)).sort(cmpStr);
  for (const gid of sortedGroups) {
    const grp = state.groups.get(gid);
    if (!grp) continue;
    for (const otherId of grp.memberEntityIds || []) {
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
    "Direct roles reflect only documented legal assertions naming this exact legal entity; related group companies are listed separately as non-legal context without automatic expansion.",
    "Absence of returned support or borrowing records does not establish absence of unmodeled obligations outside pilot scope.",
  ];
  if (directRoles.some((r) => r.reviewStatus === "proposed")) {
    limitations.push("Includes assertions tagged reviewStatus='proposed' pending Dave's review.");
  }

  const status = relHeld.length > 0 ? "held" : relIssues.length > 0 ? "partial" : "ok";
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

  const partiesMap = new Map();
  const scopedSupport = [];
  const confirmedHoldings = [];

  for (const asr of state.assertions) {
    const { subject: subj, object: obj, predicate: pred } = asr;
    const matchesIns = obj.type === "instrument" && scopedInsIds.has(obj.id);
    const matchesObl = obj.type === "obligation" && insOblIds.has(obj.id);
    if (!matchesIns && !matchesObl) continue;
    const ent = subj.type === "entity" ? state.entities.get(subj.id) : null;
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
    matchPaths.push([instrumentId, pred, subj.id]);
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

  const modelLinks = state.modelProfileCrosswalk.filter((mp) => mp.instrumentId === instrumentId);

  const unresolvedItems = [];
  for (const m of state.mappings) {
    if (m.resolution === "confirmed") continue;
    if (instrumentId === "ins-crwv-ddtl-55" && m.cohort === "DDTL_VV_550") {
      unresolvedItems.push(m);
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
  if (instrumentId === "fac-wulf-2026-revolver-400m") {
    limitations.push("Google LLC Hawesville lease credit support does NOT apply to TeraWulf Inc.'s corporate revolving credit facility.");
  }

  const status = relHeld.length > 0 ? "held" : unresolvedItems.length > 0 || relIssues.length > 0 ? "partial" : "ok";
  return makeEnvelope("instrumentContext", { instrumentId }, state.asOf, state.knownBy, state.versions, {
    status,
    records: {
      instrument: ins,
      childInstruments: childInsIds.map((cid) => state.instruments.get(cid)),
      obligations: insObligations,
      partiesByRole,
      scopedSupport: [...scopedSupport].sort((a, b) =>
        cmpTuple([a.predicate, a.entityId, a.assertionId], [b.predicate, b.entityId, b.assertionId])
      ),
      amountsByMeasure,
      confirmedHoldings: [...confirmedHoldings].sort((a, b) => cmpTuple([a.entityId, a.assertionId], [b.entityId, b.assertionId])),
      modelProfiles: modelLinks,
    },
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

  const cohort = mp.cohort ?? null;
  const cohortRef = state.methodologyReferences[`bdc_population_v1:${cohort}:${mp.period}`] ?? null;
  const unresolved = mp.resolution !== "confirmed" ? [mp] : [];
  const status = mp.resolution === "confirmed" ? "ok" : mp.resolution === "conflict" ? "held" : "partial";
  const limitations = ["Analytical cohort membership (bdc_population_v1) is strictly separate from legal facility attribution."];
  if (mp.candidatesRedacted) {
    limitations.push("Unconfirmed candidate instrument IDs are withheld from the public snapshot; inspect via offline analyst --ledger mode.");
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
      reason: mp.reason,
      observations: obsByMeasure,
    },
    unresolved,
    held: [],
    issues: relIssues,
    limitations,
    evidenceRefs: collectSources(usedSources, state.sources),
    matchPaths: [[positionKey, mp.mappingId, mp.targetId || mp.resolution]],
  });
}

export function explain(snapshot, assertionId, revisionId = null, opts = {}) {
  const { state, error } = selectSnapshotState(snapshot, opts);
  if (error) {
    return makeEnvelope("explain", { assertionId, revisionId }, String(opts.asOf || ""), String(opts.knownBy || ""), {}, { status: "error", error });
  }
  const allRevs = (snapshot.assertions || []).filter(
    (a) =>
      a.assertionId === assertionId &&
      String(a.availableOn || "") <= state.knownBy &&
      (a.sourceRefs || []).every((s) => state.sources.has(s))
  );
  if (allRevs.length === 0) {
    return makeEnvelope("explain", { assertionId, revisionId }, state.asOf, state.knownBy, state.versions, {
      status: "error",
      error: {
        code: "unknown_id",
        message: `Assertion '${assertionId}' not found or not publicly available by ${state.knownBy}.`,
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
    target = state.assertions.find((a) => a.assertionId === assertionId) || allRevs[allRevs.length - 1];
  }

  const supersededBy = allRevs
    .filter((a) => a.supersedesRevisionId === target.revisionId)
    .map((a) => a.revisionId)
    .sort(cmpStr);
  const usedSources = new Set(target.sourceRefs || []);
  return makeEnvelope("explain", { assertionId, revisionId: target.revisionId }, state.asOf, state.knownBy, state.versions, {
    status: "ok",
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
    unresolved: [],
    held: [],
    issues: [],
    limitations: [...(target.limitations || [])],
    evidenceRefs: collectSources(usedSources, state.sources),
    matchPaths: [[assertionId, target.revisionId]],
  });
}
