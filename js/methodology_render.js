/**
 * Compute & Power RegWatch — Enforceable Research Methodology Surface Renderer.
 *
 * Pilot rule: `coupon_gap_v1` (Galaxy Helios II vs. Hut 8 Beacon Point & River Bend).
 * Presentation surfaces select strictly from preapproved formats derived from the
 * versioned structured result emitted by `scripts/methodology_rules.py` — no caller
 * may pass a free-text override for the metric name, selection, or evidentiary status.
 */

export const SUPPORTED_RULE_IDS = new Set(["coupon_gap_v1"]);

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
  if (!Number.isFinite(Number(result.value)) || !Number.isFinite(Number(result.peerMeanPct))) {
    throw new Error(`Non-numeric value or peerMeanPct in ${result.ruleId}.`);
  }
  if (!Array.isArray(result.limitations) || !result.limitations.length) {
    throw new Error(`Missing required limitations in ${result.ruleId}.`);
  }
  return result;
}

/**
 * Build deterministic Credit Tape evidence URL strictly from the exact observation IDs
 * that supplied the calculation, explicitly tagging the Subject and Rule ID.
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
  return `#exposure?${p.toString()}`;
}

/**
 * Build canonical structured JSON export object carrying full methodology provenance.
 * Deliberately excludes bare ambiguous fields such as "premium" or "penalty".
 */
export function buildMethodologyExportObject(result) {
  validateMethodologyResult(result);
  return {
    ruleId: result.ruleId,
    ruleVersion: result.ruleVersion || "1.0.0",
    snapshot: result.snapshot,
    measure: result.measure,
    selectionMode: result.selectionMode || "fixed_historical_illustration",
    value: Number(result.value),
    displayRoundedBp: Number(result.displayRoundedBp),
    unit: result.unit,
    basis: result.basis,
    subjectId: result.subjectId,
    peerIds: [...result.peerIds],
    subjectCouponPct: Number(result.subjectCouponPct),
    peerMeanPct: Number(result.peerMeanPct),
    applicableDates: { ...(result.applicableDates || {}) },
    evidenceLinks: Array.isArray(result.evidenceLinks) ? result.evidenceLinks.map((x) => ({ ...x })) : [],
    evidenceHref: buildMethodologyEvidenceHref(result),
    limitations: [...result.limitations],
    interpretationReviewStatus: result.interpretationReviewStatus || "observation_only",
    separateRelatedMeasure: result.separateRelatedMeasure ? { ...result.separateRelatedMeasure } : null,
  };
}

/**
 * Build structured CSV headers and single-row payload for a methodology result.
 */
export function buildMethodologyExportCsv(result) {
  const exp = buildMethodologyExportObject(result);
  const headers = [
    "ruleId",
    "ruleVersion",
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
    "applicableDates",
    "evidenceLinks",
    "limitations",
    "interpretationReviewStatus",
  ];
  const rows = [
    [
      exp.ruleId,
      exp.ruleVersion,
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
      Object.entries(exp.applicableDates)
        .map(([k, v]) => `${k}:${v}`)
        .join("; "),
      exp.evidenceLinks.map((e) => `${e.role}:${e.id}:${e.sourceUrl}`).join(" | "),
      exp.limitations.join(" "),
      exp.interpretationReviewStatus,
    ],
  ];
  return { headers, rows };
}

/**
 * Render a preapproved display string for a named surface without free-text overrides.
 */
export function renderMethodologySurface(result, surface) {
  validateMethodologyResult(result);
  const bpRounded = Number(result.displayRoundedBp);
  const bpExact = Number(result.value).toFixed(2);
  const subjPct = Number(result.subjectCouponPct).toFixed(3);
  const peerMean = Number(result.peerMeanPct).toFixed(4);
  const limText = result.limitationText || result.limitations.join(" ");

  switch (surface) {
    case "search":
      return `${result.shortLabel} · ${bpRounded} ${result.unit} coupon gap`;
    case "card_headline":
      return `${result.fullLabel} · ${bpRounded} ${result.unit} coupon gap`;
    case "card_metric":
      return `${bpExact} ${result.unit} coupon gap (${subjPct}% vs. ${peerMean}% peer mean)`;
    case "card_detail": {
      const peersStr = Array.isArray(result.peers)
        ? result.peers.map((p) => `${p.name} (${Number(p.couponPct).toFixed(3)}%)`).join(", ")
        : result.peerIds.join(", ");
      const subjName = result.subject?.name || result.subjectId;
      const nObs = Array.isArray(result.observationIds) ? result.observationIds.length : 1 + result.peerIds.length;
      return `Fixed ${nObs}-deal sample (${result.basis}): ${subjName} (${subjPct}%) vs. unweighted mean (${peerMean}%) of ${peersStr}. ${limText}`;
    }
    case "evidence_href":
      return buildMethodologyEvidenceHref(result);
    case "export_json":
      return JSON.stringify(buildMethodologyExportObject(result), null, 2);
    default:
      throw new Error(`Unknown methodology surface: ${String(surface)}`);
  }
}
