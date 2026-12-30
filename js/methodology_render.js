/**
 * Compute & Power RegWatch — Enforceable Research Methodology Surface Renderer
 * & Destination Evidence Verifier.
 *
 * Pilot rule: `coupon_gap_v1` (Galaxy Helios II vs. Hut 8 Beacon Point & River Bend).
 * Presentation surfaces select strictly from preapproved formats derived from the
 * versioned structured result emitted by `scripts/methodology_rules.py` — no caller
 * may pass a free-text override for the metric name, selection, or evidentiary status.
 */

export const SUPPORTED_RULE_IDS = new Set(["coupon_gap_v1"]);

function isStrictFiniteNumber(val) {
  return typeof val === "number" && Number.isFinite(val);
}

export function validateMethodologyResult(result) {
  if (!result || typeof result !== "object") {
    throw new Error("Missing methodologyResult object.");
  }
  if (result.status !== "ok") {
    throw new Error(`Methodology result is not active (status=${result.status || "unknown"}).`);
  }
  if (!SUPPORTED_RULE_IDS.has(result.ruleId)) {
    throw new Error(`Unsupported methodology ruleId: ${String(result.ruleId || "")}`);
  }
  if (!result.snapshot || !result.subjectId || !Array.isArray(result.peerIds) || !result.peerIds.length) {
    throw new Error(`Incomplete methodologyResult metadata for ${result.ruleId}.`);
  }
  if (
    !isStrictFiniteNumber(result.value) ||
    !isStrictFiniteNumber(result.displayRoundedBp) ||
    !isStrictFiniteNumber(result.subjectCouponPct) ||
    !isStrictFiniteNumber(result.peerMeanPct)
  ) {
    throw new Error(`Non-numeric or blank numeric metric field in ${result.ruleId}.`);
  }
  if (Array.isArray(result.peers)) {
    for (const peer of result.peers) {
      if (!peer || !isStrictFiniteNumber(peer.couponPct)) {
        throw new Error(`Non-numeric peer couponPct in ${result.ruleId}.`);
      }
    }
  }
  if (!Array.isArray(result.limitations) || !result.limitations.length) {
    throw new Error(`Missing required limitations in ${result.ruleId}.`);
  }
  return result;
}

/**
 * Build deterministic Credit Tape evidence URL strictly from the exact observation IDs
 * that supplied the calculation, explicitly tagging Subject, Rule ID, Version, and Snapshot.
 */
export function buildMethodologyEvidenceHref(result) {
  validateMethodologyResult(result);
  const obsIds = Array.isArray(result.observationIds) && result.observationIds.length
    ? result.observationIds
    : [result.subjectId, ...result.peerIds];
  const p = new URLSearchParams();
  p.set("mode", "credit");
  p.set("ids", obsIds.join(","));
  p.set("subject", result.subjectId);
  p.set("rule", result.ruleId);
  if (result.ruleVersion) p.set("ver", String(result.ruleVersion));
  if (result.snapshot) p.set("snap", String(result.snapshot));
  return `#exposure?${p.toString()}`;
}

function buildObservationRecords(result) {
  const gapByPeerId = new Map();
  if (Array.isArray(result.individualGaps)) {
    for (const g of result.individualGaps) {
      if (g && g.peerId) gapByPeerId.set(g.peerId, g);
    }
  }
  const out = [];
  if (result.subject && typeof result.subject === "object") {
    const s = result.subject;
    out.push({
      id: s.id || result.subjectId,
      role: "subject",
      name: s.name || result.subjectId,
      ticker: s.ticker || "",
      couponPct: s.couponPct,
      issueDate: s.issueDate || (result.applicableIssueDates && result.applicableIssueDates[s.id]) || "",
      filingDate: s.filingDate || s.date || (result.applicableFilingDates && result.applicableFilingDates[s.id]) || "",
      maturityDate: s.maturityDate || "",
      formType: s.formType || "",
      accessionNumber: s.accessionNumber || "",
      sourceUrl: s.sourceUrl || "",
      gapBpExact: null,
      gapBpRounded: null,
    });
  }
  if (Array.isArray(result.peers)) {
    for (const p of result.peers) {
      const ig = gapByPeerId.get(p.id);
      const gapExact = isStrictFiniteNumber(p.gapBpExact)
        ? p.gapBpExact
        : ig && isStrictFiniteNumber(ig.gapBpExact)
          ? ig.gapBpExact
          : null;
      const gapRounded = isStrictFiniteNumber(p.gapBpRounded)
        ? p.gapBpRounded
        : ig && isStrictFiniteNumber(ig.gapBpRounded)
          ? ig.gapBpRounded
          : null;
      out.push({
        id: p.id,
        role: "peer",
        name: p.name || p.id,
        ticker: p.ticker || "",
        couponPct: p.couponPct,
        issueDate: p.issueDate || (result.applicableIssueDates && result.applicableIssueDates[p.id]) || "",
        filingDate: p.filingDate || p.date || (result.applicableFilingDates && result.applicableFilingDates[p.id]) || "",
        maturityDate: p.maturityDate || "",
        formType: p.formType || "",
        accessionNumber: p.accessionNumber || "",
        sourceUrl: p.sourceUrl || "",
        gapBpExact: gapExact,
        gapBpRounded: gapRounded,
      });
    }
  }
  return out;
}

/**
 * Build canonical structured JSON export object carrying full methodology provenance
 * and every individual observation so a reader can recompute the result offline.
 * Deliberately excludes bare ambiguous fields such as "premium" or "penalty".
 */
export function buildMethodologyExportObject(result) {
  validateMethodologyResult(result);
  const observations = buildObservationRecords(result);
  return {
    ruleId: result.ruleId,
    ruleVersion: result.ruleVersion || "1.0.0",
    exportSchemaVersion: result.exportSchemaVersion || "2.0",
    snapshot: result.snapshot,
    measure: result.measure,
    selectionMode: result.selectionMode || "fixed_historical_illustration",
    value: result.value,
    displayRoundedBp: result.displayRoundedBp,
    unit: result.unit,
    basis: result.basis,
    subjectId: result.subjectId,
    peerIds: [...result.peerIds],
    subjectCouponPct: result.subjectCouponPct,
    peerMeanPct: result.peerMeanPct,
    individualGaps: Array.isArray(result.individualGaps)
      ? result.individualGaps.map((g) => ({ ...g }))
      : [],
    observations,
    applicableDates: { ...(result.applicableFilingDates || result.applicableDates || {}) },
    applicableDatesBasis: result.applicableDatesBasis || "filing_date_deprecated",
    applicableIssueDates: { ...(result.applicableIssueDates || {}) },
    applicableFilingDates: { ...(result.applicableFilingDates || {}) },
    evidenceLinks: Array.isArray(result.evidenceLinks) ? result.evidenceLinks.map((x) => ({ ...x })) : [],
    evidenceHref: buildMethodologyEvidenceHref(result),
    limitations: [...result.limitations],
    interpretationReviewStatus: result.interpretationReviewStatus || "observation_only",
    separateRelatedMeasure: result.separateRelatedMeasure ? { ...result.separateRelatedMeasure } : null,
  };
}

/**
 * Build self-recomputable observation-level CSV headers and rows for a methodology result.
 * Emits one row per observation (subject + each peer) so every coupon, date, and source URL
 * is directly usable offline without consulting external files.
 */
export function buildMethodologyExportCsv(result) {
  const exp = buildMethodologyExportObject(result);
  const headers = [
    "ruleId",
    "ruleVersion",
    "exportSchemaVersion",
    "snapshot",
    "measure",
    "selectionMode",
    "value",
    "unit",
    "basis",
    "subjectId",
    "peerIds",
    "subjectCouponPct",
    "peerMeanPct",
    "observationRole",
    "observationId",
    "observationName",
    "observationTicker",
    "observationCouponPct",
    "observationIssueDate",
    "observationFilingDate",
    "observationMaturityDate",
    "observationAccessionNumber",
    "observationSourceUrl",
    "individualGapBpExact",
    "limitations",
    "interpretationReviewStatus",
  ];
  const obsList = exp.observations.length
    ? exp.observations
    : exp.evidenceLinks.map((e) => ({
        role: e.role || "",
        id: e.id || "",
        name: e.name || "",
        ticker: e.ticker || "",
        couponPct: isStrictFiniteNumber(e.couponPct) ? e.couponPct : null,
        issueDate: e.issueDate || "",
        filingDate: e.filingDate || e.date || "",
        maturityDate: e.maturityDate || "",
        accessionNumber: e.accessionNumber || "",
        sourceUrl: e.sourceUrl || "",
        gapBpExact: null,
      }));
  const rows = obsList.map((obs) => [
    exp.ruleId,
    exp.ruleVersion,
    exp.exportSchemaVersion,
    exp.snapshot,
    exp.measure,
    exp.selectionMode,
    exp.value.toFixed(2),
    exp.unit,
    exp.basis,
    exp.subjectId,
    exp.peerIds.join("; "),
    exp.subjectCouponPct.toFixed(3),
    exp.peerMeanPct.toFixed(4),
    obs.role,
    obs.id,
    obs.name,
    obs.ticker,
    isStrictFiniteNumber(obs.couponPct) ? obs.couponPct.toFixed(3) : "",
    obs.issueDate,
    obs.filingDate,
    obs.maturityDate,
    obs.accessionNumber,
    obs.sourceUrl,
    isStrictFiniteNumber(obs.gapBpExact) ? obs.gapBpExact.toFixed(2) : "",
    exp.limitations.join(" "),
    exp.interpretationReviewStatus,
  ]);
  return { headers, rows };
}

function formatPeerGroupPhrase(result) {
  const peers = Array.isArray(result.peers) ? result.peers : [];
  const tickers = peers.map((p) => String(p.ticker || ""));
  if (peers.length === 2 && tickers[0] === "HUT" && tickers[1] === "HUT") {
    return "two Hut 8 issues";
  }
  const n = peers.length || (Array.isArray(result.peerIds) ? result.peerIds.length : 0);
  return n === 1 ? "1 peer issue" : `${n} peer issues`;
}

function formatIndividualGapsSentence(result) {
  const gaps = Array.isArray(result.individualGaps) ? result.individualGaps : [];
  if (!gaps.length) return "";
  const parts = gaps.map(
    (g) => `${g.gapBpRounded} ${result.unit} against ${g.peerCompactName || g.peerName || g.peerId}`
  );
  if (parts.length === 1) return `The individual gap was ${parts[0]}.`;
  if (parts.length === 2) return `The individual gaps were ${parts[0]} and ${parts[1]}.`;
  return `The individual gaps were ${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}.`;
}

/**
 * Render a preapproved display string for a named surface without free-text overrides.
 */
export function renderMethodologySurface(result, surface) {
  validateMethodologyResult(result);
  const bpRounded = result.displayRoundedBp;
  const bpExact = result.value.toFixed(2);
  const subjPct = result.subjectCouponPct.toFixed(3);
  const peerMean = result.peerMeanPct.toFixed(4);
  const limText = result.limitationText || result.limitations.join(" ");

  switch (surface) {
    case "search":
      return `${result.shortLabel} · ${bpRounded} ${result.unit} coupon gap`;
    case "card_headline":
      return `${result.fullLabel} · ${bpRounded} ${result.unit} coupon gap`;
    case "card_metric":
      return `${bpExact} ${result.unit} coupon gap (${subjPct}% vs. ${peerMean}% peer mean)`;
    case "card_detail": {
      const subjName = (result.subject && result.subject.name) || result.subjectId;
      const peerPhrase = formatPeerGroupPhrase(result);
      const gapSent = formatIndividualGapsSentence(result);
      const lead = `${subjName}’s ${subjPct}% coupon was ${bpRounded} ${result.unit} above the simple average of ${peerPhrase}.`;
      const pieces = [lead];
      if (gapSent) pieces.push(gapSent);
      if (limText) pieces.push(limText);
      return pieces.join(" ");
    }
    case "evidence_href":
      return buildMethodologyEvidenceHref(result);
    case "export_json":
      return JSON.stringify(buildMethodologyExportObject(result), null, 2);
    default:
      throw new Error(`Unknown methodology surface: ${String(surface)}`);
  }
}

/**
 * Verify a Credit Tape evidence URL (`rule`, `ids`, `subject`, optional `ver` and `snap`)
 * against the published `stress_radar.json` methodology result and live `credit_deals.json` rows.
 *
 * Returns a deterministic state object:
 * - `state: "verified"` — active rule, exact subject + unordered peer set (no duplicates),
 *   all expected rows present once in the tape, and matching `ver`/`snap` when supplied.
 * - `state: "held"` — rule is held or unavailable in `stress_radar.json`.
 * - `state: "mismatch"` — URL parameters do not match the published comparison.
 */
export function verifyMethodologyEvidenceState({
  ruleId,
  requestedIds = [],
  requestedSubjectId = "",
  requestedVersion = "",
  requestedSnapshot = "",
  deals = [],
  stressRadar = null,
}) {
  const cleanRuleId = String(ruleId || "").trim();
  if (!cleanRuleId) {
    return { state: "none", ruleId: "", mismatchCode: "", vintageStatus: "", reason: "", result: null, verifiedHref: null };
  }

  const signals = Array.isArray(stressRadar && stressRadar.signals) ? stressRadar.signals : [];
  const heldList = Array.isArray(stressRadar && stressRadar.heldMetrics) ? stressRadar.heldMetrics : [];

  const heldEntry = heldList.find((h) => h && h.ruleId === cleanRuleId);
  if (heldEntry) {
    return {
      state: "held",
      ruleId: cleanRuleId,
      mismatchCode: heldEntry.holdCode || "rule_held",
      vintageStatus: "",
      reason: `Rule ${cleanRuleId} is currently held (${heldEntry.holdReason || "input validation hold"}). Exact evidence tags are suppressed.`,
      result: null,
      verifiedHref: null,
    };
  }

  const activeSig = signals.find(
    (s) => s && s.methodologyResult && s.methodologyResult.ruleId === cleanRuleId && s.methodologyResult.status === "ok"
  );
  if (!activeSig) {
    return {
      state: "held",
      ruleId: cleanRuleId,
      mismatchCode: "rule_unavailable",
      vintageStatus: "",
      reason: `No active published calculation was found for rule "${cleanRuleId}". Exact evidence tags are suppressed.`,
      result: null,
      verifiedHref: null,
    };
  }

  let mres;
  try {
    mres = validateMethodologyResult(activeSig.methodologyResult);
  } catch (err) {
    return {
      state: "held",
      ruleId: cleanRuleId,
      mismatchCode: "invalid_published_result",
      vintageStatus: "",
      reason: `Published result for rule "${cleanRuleId}" failed validation (${err.message}).`,
      result: null,
      verifiedHref: null,
    };
  }

  const verifiedHref = buildMethodologyEvidenceHref(mres);
  const expectedSubjectId = mres.subjectId;
  const expectedPeerIds = [...mres.peerIds];
  const expectedObsIds = [expectedSubjectId, ...expectedPeerIds];

  // 1. Check that every expected row exists exactly once in the live Credit Tape
  const tapeCounts = new Map();
  for (const d of Array.isArray(deals) ? deals : []) {
    if (d && d.id) tapeCounts.set(d.id, (tapeCounts.get(d.id) || 0) + 1);
  }
  const missingInTape = expectedObsIds.filter((id) => (tapeCounts.get(id) || 0) === 0);
  const dupInTape = expectedObsIds.filter((id) => (tapeCounts.get(id) || 0) > 1);
  if (missingInTape.length || dupInTape.length) {
    const detail = missingInTape.length
      ? `missing required source row(s): ${missingInTape.join(", ")}`
      : `duplicate source row(s) in Credit Tape: ${dupInTape.join(", ")}`;
    return {
      state: "mismatch",
      ruleId: cleanRuleId,
      mismatchCode: missingInTape.length ? "missing_source_row" : "duplicate_source_row",
      vintageStatus: "",
      reason: `Cannot verify exact evidence for ${cleanRuleId} (${detail}).`,
      result: mres,
      verifiedHref: null,
    };
  }

  // 2. Check subject match
  const cleanSubject = String(requestedSubjectId || "").trim();
  if (cleanSubject !== expectedSubjectId) {
    return {
      state: "mismatch",
      ruleId: cleanRuleId,
      mismatchCode: "wrong_subject",
      vintageStatus: "",
      reason: `URL subject "${cleanSubject || "(none)"}" does not match the published ${cleanRuleId} subject (${expectedSubjectId}).`,
      result: mres,
      verifiedHref,
    };
  }

  // 3. Check requested IDs for duplicates and exact unordered set equality
  const reqList = Array.isArray(requestedIds)
    ? requestedIds.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
  const reqUnique = new Set(reqList);
  if (reqUnique.size !== reqList.length) {
    return {
      state: "mismatch",
      ruleId: cleanRuleId,
      mismatchCode: "duplicate_requested_id",
      vintageStatus: "",
      reason: `URL lists duplicate deal IDs for ${cleanRuleId}. Exact evidence requires 1 subject and ${expectedPeerIds.length} distinct peers.`,
      result: mres,
      verifiedHref,
    };
  }

  const expectedSet = new Set(expectedObsIds);
  const missingReq = expectedObsIds.filter((id) => !reqUnique.has(id));
  const extraReq = [...reqUnique].filter((id) => !expectedSet.has(id));
  if (missingReq.length || extraReq.length) {
    const code =
      missingReq.length && extraReq.length
        ? "swapped_peer"
        : missingReq.length
          ? "missing_peer"
          : "extra_deal";
    const parts = [];
    if (missingReq.length) parts.push(`omits ${missingReq.length} required filing(s)`);
    if (extraReq.length) parts.push(`includes ${extraReq.length} non-sample filing(s)`);
    return {
      state: "mismatch",
      ruleId: cleanRuleId,
      mismatchCode: code,
      vintageStatus: "",
      reason: `URL deal set does not match ${cleanRuleId} (${parts.join(" and ")}). Exact-evidence banner and role tags are suppressed.`,
      result: mres,
      verifiedHref,
    };
  }

  // 4. Check rule version and snapshot vintage when supplied in the URL
  const cleanVer = String(requestedVersion || "").trim();
  const cleanSnap = String(requestedSnapshot || "").trim();
  if (cleanVer && cleanVer !== String(mres.ruleVersion || "")) {
    return {
      state: "mismatch",
      ruleId: cleanRuleId,
      mismatchCode: "stale_version",
      vintageStatus: "",
      reason: `URL requests ${cleanRuleId} v${cleanVer}, but the current published version is v${mres.ruleVersion}.`,
      result: mres,
      verifiedHref,
    };
  }
  if (cleanSnap && cleanSnap !== String(mres.snapshot || "")) {
    return {
      state: "mismatch",
      ruleId: cleanRuleId,
      mismatchCode: "stale_snapshot",
      vintageStatus: "",
      reason: `URL requests snapshot ${cleanSnap}, but current published ${cleanRuleId} evidence is snapshot ${mres.snapshot}.`,
      result: mres,
      verifiedHref,
    };
  }

  const vintageStatus = cleanVer && cleanSnap ? "exact_vintage" : "current_evidence";
  return {
    state: "verified",
    ruleId: cleanRuleId,
    mismatchCode: "",
    vintageStatus,
    reason: "",
    result: mres,
    verifiedHref,
    expectedIds: expectedObsIds,
    subjectId: expectedSubjectId,
  };
}

function formatNameList(names) {
  if (!names.length) return "one or more required filings";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

/**
 * Verify that the final rows actually visible to the reader (after collateral,
 * category, single-deal, and search filters) match the verified subject + peer set.
 * If any filter hides required filings (or adds non-sample rows), suppress the
 * exact-evidence claim and role badges while keeping the user's filter intact.
 */
export function verifyVisibleMethodologyRows(evidenceState, visibleDeals = []) {
  if (!evidenceState || evidenceState.state !== "verified" || !evidenceState.result) {
    return evidenceState;
  }
  const mres = evidenceState.result;
  const expectedIds = Array.isArray(evidenceState.expectedIds) && evidenceState.expectedIds.length
    ? evidenceState.expectedIds
    : [mres.subjectId, ...mres.peerIds];
  const expectedSet = new Set(expectedIds);
  const visibleIds = (Array.isArray(visibleDeals) ? visibleDeals : [])
    .map((d) => (d && typeof d === "object" ? d.id : String(d || "")))
    .filter(Boolean);
  const visibleSet = new Set(visibleIds);

  const exactMatch =
    visibleIds.length === expectedIds.length &&
    visibleSet.size === expectedIds.length &&
    expectedIds.every((id) => visibleSet.has(id));
  if (exactMatch) {
    return evidenceState;
  }

  const nameById = new Map();
  if (mres.subject && mres.subject.id) {
    nameById.set(mres.subject.id, mres.subject.name || mres.subject.id);
  }
  if (Array.isArray(mres.peers)) {
    for (const p of mres.peers) {
      if (p && p.id) nameById.set(p.id, p.name || p.id);
    }
  }
  const hiddenIds = expectedIds.filter((id) => !visibleSet.has(id));
  const hiddenNames = hiddenIds.map((id) => nameById.get(id) || id);
  const extraIds = [...visibleSet].filter((id) => !expectedSet.has(id));

  let reason;
  if (hiddenIds.length && !extraIds.length) {
    reason = `This filter hides ${formatNameList(hiddenNames)}. Showing ${visibleSet.size} of ${expectedIds.length} filings.`;
  } else if (extraIds.length && !hiddenIds.length) {
    reason = `Displayed table includes ${extraIds.length} additional filing(s) outside ${mres.ruleId}. Showing ${visibleSet.size} filings.`;
  } else {
    reason = `Displayed table rows do not match ${mres.ruleId} (hides ${formatNameList(hiddenNames)}). Showing ${visibleSet.size} of ${expectedIds.length} filings.`;
  }

  return {
    ...evidenceState,
    state: "mismatch",
    mismatchCode: "filter_hides_evidence",
    hiddenIds,
    hiddenNames,
    visibleCount: visibleSet.size,
    expectedCount: expectedIds.length,
    reason,
    verifiedHref: buildMethodologyEvidenceHref(mres),
  };
}
