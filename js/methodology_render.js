/**
 * Compute & Power RegWatch — Enforceable Research Methodology Surface Renderer
 * & Destination Evidence Verifier.
 *
 * Supported rules:
 * - `coupon_gap_v1` (Galaxy Helios II vs. Hut 8 Beacon Point & River Bend)
 * - `bdc_population_v1` (Cross-fund BDC tranche valuation population: DDTL V-V & CCAC IV)
 *
 * Presentation surfaces select strictly from preapproved formats derived from the
 * versioned structured results emitted by `scripts/methodology_rules.py` — no caller
 * may pass a free-text override for the metric name, selection, or evidentiary status.
 */

export const SUPPORTED_RULE_IDS = new Set([
  "coupon_gap_v1",
  "bdc_population_v1",
  "refinancing_exposure_v1",
  "credit_support_v1",
]);

function fmtUsdRefi(amountM) {
  if (!isStrictFiniteNumber(amountM)) return "Unverified";
  if (Math.abs(amountM) >= 1000) {
    const b = amountM / 1000;
    let s = b.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
    if (!s.includes(".")) s += ".0";
    else if (s.split(".")[1].length < 2 && Math.abs(b - Math.round(b * 10) / 10) > 1e-6) {
      s = b.toFixed(2);
    }
    return `$${s}B`;
  }
  if (Math.abs(amountM - Math.round(amountM)) < 1e-6) {
    return `$${Math.round(amountM).toLocaleString("en-US")}M`;
  }
  return `$${(Math.round(amountM * 10) / 10).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M`;
}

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
  if (!Array.isArray(result.limitations) || !result.limitations.length) {
    throw new Error(`Missing required limitations in ${result.ruleId}.`);
  }

  if (result.ruleId === "coupon_gap_v1") {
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
    return result;
  }

  if (result.ruleId === "credit_support_v1") {
    if (!result.cutoffDate || !result.reviewedThrough || !result.snapshot) {
      throw new Error("Incomplete credit_support_v1 metadata (cutoffDate/reviewedThrough/snapshot).");
    }
    if (!Array.isArray(result.records) || !result.records.length) {
      throw new Error("Missing records array in credit_support_v1.");
    }
    if (!Array.isArray(result.claims) || !result.claims.length) {
      throw new Error("Missing claims array in credit_support_v1.");
    }
    for (const r of result.records) {
      if (!r || !r.dealId || !r.shortLabel || !r.actualEvidenceSummary) {
        throw new Error("Invalid record in credit_support_v1.");
      }
      if (r.dealId === "deal-2026-10-23-wulf-revolver-upsize-400m") {
        if (r.googleLeaseSupportApplies !== false) {
          throw new Error("WULF corporate revolver must keep googleLeaseSupportApplies=false.");
        }
        if (/\b(?:google|alphabet)\b/i.test(`${r.shortLabel} ${r.actualEvidenceSummary}`)) {
          throw new Error("Cross-deal contamination: Google/Alphabet text found on WULF corporate revolver.");
        }
      }
      if (r.dealId === "deal-2026-11-04-wulf-anthropic-google-backstop") {
        if (r.amount && (r.amount.terminationFeeUsdM !== null || r.amount.hardCapUsdM !== null)) {
          throw new Error("Hawesville CSA must not invent a numeric terminationFeeUsdM or hardCapUsdM without Schedule C-1.");
        }
      }
      if (r.dealId === "deal-2026-11-30-corz-bridge-ddtl") {
        if (r.amount && r.amount.hardCapUsdM !== null) {
          throw new Error("CORZ bridge guarantee must keep hardCapUsdM=null (never infer a cap from drawn balance).");
        }
      }
    }
    for (const c of result.claims) {
      if (!c || !c.claimKey || !c.transactionId || !c.obligationId) {
        throw new Error("Invalid claim row in credit_support_v1.");
      }
      if (!c.primarySourceUrl || !String(c.primarySourceUrl).startsWith("https://")) {
        throw new Error(`credit_support_v1 claim ${c.claimKey} missing HTTPS primarySourceUrl.`);
      }
    }
    return result;
  }

  if (result.ruleId === "refinancing_exposure_v1") {
    if (!isStrictFiniteNumber(result.targetYear) || !result.cutoffDate || !result.snapshot) {
      throw new Error("Incomplete refinancing_exposure_v1 metadata (targetYear/cutoffDate/snapshot).");
    }
    if (
      !isStrictFiniteNumber(result.prospectiveFacilityCount) ||
      !isStrictFiniteNumber(result.verifiedBalanceFacilityCount) ||
      !isStrictFiniteNumber(result.unconfirmedBalanceFacilityCount) ||
      !isStrictFiniteNumber(result.totalCommittedAtSigningUsdM) ||
      !isStrictFiniteNumber(result.verifiedPrincipalDueInYearSubtotalUsdM) ||
      !isStrictFiniteNumber(result.historicalExtinguishmentFeesUsdM)
    ) {
      throw new Error("Non-numeric or blank numeric total in refinancing_exposure_v1.");
    }
    if (!Array.isArray(result.facilities)) {
      throw new Error("Missing facilities array in refinancing_exposure_v1.");
    }
    if (
      (result.unconfirmedBalanceFacilityCount > 0 || (Array.isArray(result.unconfirmedPastDueInstallments) && result.unconfirmedPastDueInstallments.length > 0)) &&
      result.combinedPrincipalDueInYearUsdM !== null &&
      result.combinedPrincipalDueInYearUsdM !== undefined
    ) {
      throw new Error("refinancing_exposure_v1 must keep combinedPrincipalDueInYearUsdM=null when any facility balance or past-due settlement is unconfirmed.");
    }
    if (
      result.unconfirmedBalanceFacilityCount === 0 &&
      !(Array.isArray(result.unconfirmedPastDueInstallments) && result.unconfirmedPastDueInstallments.length > 0) &&
      !isStrictFiniteNumber(result.combinedPrincipalDueInYearUsdM)
    ) {
      throw new Error("refinancing_exposure_v1 must provide finite combinedPrincipalDueInYearUsdM when all facility balances are verified.");
    }
    let rebComm = 0;
    let rebVerSub = 0;
    for (const f of result.facilities) {
      if (!f || !f.facilityId || !isStrictFiniteNumber(f.commitmentAtSigningM)) {
        throw new Error("Invalid facility entry in refinancing_exposure_v1.");
      }
      if (!f.sourceUrl || !String(f.sourceUrl).startsWith("https://") || !f.accessionNumber) {
        throw new Error(`Facility ${f.facilityId} missing primary HTTPS sourceUrl or accessionNumber.`);
      }
      rebComm += f.commitmentAtSigningM;
      if (f.balanceStatus === "verified") {
        if (!isStrictFiniteNumber(f.principalDueInYearM)) {
          throw new Error(`Verified facility ${f.facilityId} missing finite principalDueInYearM.`);
        }
        rebVerSub += f.principalDueInYearM;
      } else if (isStrictFiniteNumber(f.principalDueInYearM)) {
        if (f.maturityInTargetYear) {
          throw new Error(`Unconfirmed facility ${f.facilityId} must not populate balloon principalDueInYearM.`);
        }
        // Separately evidenced non-maturing scheduled installment (e.g. 2028 maturity with documented 2027 payment)
        rebVerSub += f.principalDueInYearM;
      }
    }
    if (Math.abs(Math.round(rebComm * 1000) / 1000 - result.totalCommittedAtSigningUsdM) > 0.01) {
      throw new Error(`refinancing_exposure_v1 totalCommittedAtSigningUsdM (${result.totalCommittedAtSigningUsdM}) != rebuilt (${rebComm}).`);
    }
    if (Math.abs(Math.round(rebVerSub * 1000) / 1000 - result.verifiedPrincipalDueInYearSubtotalUsdM) > 0.01) {
      throw new Error(`refinancing_exposure_v1 verifiedPrincipalDueInYearSubtotalUsdM (${result.verifiedPrincipalDueInYearSubtotalUsdM}) != rebuilt (${rebVerSub}).`);
    }
    if (Array.isArray(result.historicalExtinguishmentRecords) && result.historicalExtinguishmentRecords.length) {
      const rebHistExact = result.historicalExtinguishmentRecords.reduce(
        (acc, h) => acc + (isStrictFiniteNumber(h.extinguishmentLossExactM) ? h.extinguishmentLossExactM : Number(h.extinguishmentLossM || 0)),
        0
      );
      const rebHist1d = Math.round((rebHistExact + 1e-9) * 10) / 10;
      if (Math.abs(rebHist1d - result.historicalExtinguishmentFeesUsdM) > 0.05) {
        throw new Error(`refinancing_exposure_v1 historicalExtinguishmentFeesUsdM (${result.historicalExtinguishmentFeesUsdM}) != rebuilt (${rebHist1d}).`);
      }
    }
    return result;
  }

  // bdc_population_v1 validation
  if (!result.period || !result.snapshot || !result.tranche || !result.borrower) {
    throw new Error("Incomplete bdc_population_v1 metadata (period/snapshot/tranche/borrower).");
  }
  if (
    !isStrictFiniteNumber(result.allObservedCount) ||
    !isStrictFiniteNumber(result.eligibleFundCount) ||
    !isStrictFiniteNumber(result.grossObservedFvM) ||
    !isStrictFiniteNumber(result.proRataObservedFvM) ||
    !isStrictFiniteNumber(result.eligibleFvM) ||
    !isStrictFiniteNumber(result.eligibleFundedParM)
  ) {
    throw new Error("Non-numeric or blank numeric population total in bdc_population_v1.");
  }
  if (!Array.isArray(result.allObservedIds) || !result.allObservedIds.length) {
    throw new Error("Missing allObservedIds in bdc_population_v1.");
  }
  if (!Array.isArray(result.observations) || !result.observations.length) {
    throw new Error("Missing observations in bdc_population_v1.");
  }
  if (result.eligibleFundCount > 0) {
    if (
      !isStrictFiniteNumber(result.weightedFvPct) ||
      !isStrictFiniteNumber(result.medianFvPct) ||
      !isStrictFiniteNumber(result.minFvPct) ||
      !isStrictFiniteNumber(result.maxFvPct)
    ) {
      throw new Error("Non-numeric or blank mark statistic in bdc_population_v1.");
    }
  }
  if (result.dispersionStatus === "ok" && !isStrictFiniteNumber(result.dispersionBps)) {
    throw new Error("Non-numeric dispersionBps in active bdc_population_v1 result.");
  }
  // Rebuild gross, eligible numerator, and eligible denominator directly from observations before checking rounded ratio
  let rebuiltGrossFv = 0;
  let rebuiltEligFv = 0;
  let rebuiltEligPar = 0;
  for (const obs of result.observations) {
    if (!obs || !obs.id || !isStrictFiniteNumber(obs.fvM)) {
      throw new Error("Invalid observation in bdc_population_v1.");
    }
    rebuiltGrossFv += obs.fvM;
    if (obs.eligibilityStatus === "eligible") {
      if (!isStrictFiniteNumber(obs.fundedParM) || obs.fundedParM <= 0 || !isStrictFiniteNumber(obs.markPct)) {
        throw new Error(`Eligible BDC observation ${obs.id} missing finite fundedParM or markPct.`);
      }
      rebuiltEligFv += obs.fvM;
      rebuiltEligPar += obs.fundedParM;
    }
  }
  const rebGrossR = Math.round(rebuiltGrossFv * 1000) / 1000;
  const rebEligFvR = Math.round(rebuiltEligFv * 1000) / 1000;
  const rebEligParR = Math.round(rebuiltEligPar * 1000) / 1000;
  if (Math.abs(rebGrossR - result.grossObservedFvM) > 0.001) {
    throw new Error(`bdc_population_v1 grossObservedFvM (${result.grossObservedFvM}) != rebuilt gross FV (${rebGrossR}).`);
  }
  if (Math.abs(rebEligFvR - result.eligibleFvM) > 0.001) {
    throw new Error(`bdc_population_v1 eligibleFvM (${result.eligibleFvM}) != rebuilt eligible FV (${rebEligFvR}).`);
  }
  if (Math.abs(rebEligParR - result.eligibleFundedParM) > 0.001) {
    throw new Error(`bdc_population_v1 eligibleFundedParM (${result.eligibleFundedParM}) != rebuilt eligible par (${rebEligParR}).`);
  }
  if (result.eligibleFundCount > 0 && rebEligParR > 0) {
    const expectedWeighted = Math.round(((rebEligFvR / rebEligParR) * 100 + 1e-9) * 100) / 100;
    if (Math.abs(result.weightedFvPct - expectedWeighted) > 0.01) {
      throw new Error(
        `Invalid bdc_population_v1 weightedFvPct (${result.weightedFvPct}) != rebuilt eligible FV/par (${expectedWeighted}).`
      );
    }
  }
  return result;
}

/**
 * Build deterministic evidence URL strictly from the exact observation IDs
 * that supplied the calculation, tagging Rule ID, Version, and Snapshot.
 */
export function buildMethodologyEvidenceHref(result, scopeOverride = "") {
  validateMethodologyResult(result);
  if (result.ruleId === "credit_support_v1") {
    const p = new URLSearchParams();
    p.set("mode", "credit");
    if (scopeOverride && String(scopeOverride).startsWith("deal-")) {
      p.set("deal", String(scopeOverride));
    } else if (scopeOverride === "pair_ab" && result.pairSummaryAB && Array.isArray(result.pairSummaryAB.dealIds)) {
      p.set("ids", result.pairSummaryAB.dealIds.join(","));
    } else if (Array.isArray(result.scopedDealIds) && result.scopedDealIds.length) {
      p.set("ids", result.scopedDealIds.join(","));
    }
    p.set("rule", result.ruleId);
    if (result.ruleVersion) p.set("ver", result.ruleVersion);
    if (result.cutoffDate) p.set("cutoff", result.cutoffDate);
    if (result.snapshot) p.set("snap", result.snapshot);
    return `#exposure?${p.toString()}`;
  }
  if (result.ruleId === "refinancing_exposure_v1") {
    const p = new URLSearchParams();
    p.set("mode", "stress");
    p.set("bucket", "refi_wall");
    p.set("rule", result.ruleId);
    p.set("year", String(result.targetYear));
    if (result.ruleVersion) p.set("ver", result.ruleVersion);
    if (result.cutoffDate) p.set("cutoff", result.cutoffDate);
    if (result.snapshot) p.set("snap", result.snapshot);
    return `#exposure?${p.toString()}`;
  }
  if (result.ruleId === "bdc_population_v1") {
    const scope = scopeOverride || (result.excludedCount > 0 ? "eligible_marks" : "all_observed");
    const ids =
      scope === "eligible_marks"
        ? (result.eligibleMarkIds || [])
        : (result.allObservedIds || []);
    const p = new URLSearchParams();
    p.set("mode", "bdc");
    p.set("view", scope === "tranches" ? "tranches" : "positions");
    if (result.borrower) p.set("borrower", result.borrower);
    p.set("tranche", result.tranche);
    p.set("period", result.period);
    if (scope !== "tranches" && ids.length) p.set("ids", ids.join(","));
    p.set("rule", result.ruleId);
    p.set("scope", scope === "tranches" ? "all_observed" : scope);
    if (result.ruleVersion) p.set("ver", String(result.ruleVersion));
    if (result.snapshot) p.set("snap", String(result.snapshot));
    return `#exposure?${p.toString()}`;
  }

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

function buildCouponObservationRecords(result) {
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
 */
export function buildMethodologyExportObject(result, contextId = "") {
  validateMethodologyResult(result);
  if (result.ruleId === "credit_support_v1") {
    const cleanDid = String(contextId || "").trim();
    const filteredRecords = cleanDid
      ? (result.records || []).filter((r) => r.dealId === cleanDid)
      : (result.records || []);
    const filteredClaims = cleanDid
      ? (result.claims || []).filter((c) => c.transactionId === cleanDid)
      : (result.claims || []);
    return {
      ruleId: result.ruleId,
      ruleVersion: result.ruleVersion || "1.0.0",
      exportSchemaVersion: result.exportSchemaVersion || "2.0",
      measure: result.measure,
      selectionMode: result.selectionMode || "scoped_legal_instruments",
      question: result.question,
      cutoffDate: result.cutoffDate,
      reviewedThrough: result.reviewedThrough,
      calculatedAt: result.calculatedAt,
      snapshot: result.snapshot,
      exportedDealScope: cleanDid || "all_scoped_deals",
      scopedDealIds: cleanDid ? [cleanDid] : [...(result.scopedDealIds || [])],
      recordCount: filteredRecords.length,
      claimCount: filteredClaims.length,
      pairSummaryAB: cleanDid ? null : result.pairSummaryAB ? { ...result.pairSummaryAB } : null,
      records: filteredRecords.map((r) => ({ ...r })),
      claims: filteredClaims.map((c) => ({ ...c })),
      evidenceHref: buildMethodologyEvidenceHref(result, cleanDid),
      limitations: [...result.limitations],
      interpretationReviewStatus: result.interpretationReviewStatus || "pending_dave_review",
    };
  }
  if (result.ruleId === "refinancing_exposure_v1") {
    return {
      ruleId: result.ruleId,
      ruleVersion: result.ruleVersion || "1.0.0",
      exportSchemaVersion: result.exportSchemaVersion || "2.0",
      measure: result.measure,
      selectionMode: result.selectionMode || "calendar_year_payment_window",
      publicationStatus: result.publicationStatus || "valid",
      alertActive: Boolean(result.alertActive),
      targetYear: result.targetYear,
      windowStart: result.windowStart,
      windowEnd: result.windowEnd,
      cutoffDate: result.cutoffDate,
      reviewedThrough: result.reviewedThrough || result.cutoffDate,
      calculatedAt: result.calculatedAt || result.cutoffDate,
      snapshot: result.snapshot,
      minFacilityUsdM: result.minFacilityUsdM,
      prospectiveFacilityCount: result.prospectiveFacilityCount,
      bucketCardCount: result.bucketCardCount,
      verifiedBalanceFacilityCount: result.verifiedBalanceFacilityCount,
      unconfirmedBalanceFacilityCount: result.unconfirmedBalanceFacilityCount,
      includedFacilityIds: [...(result.includedFacilityIds || [])],
      excludedFacilityIds: [...(result.excludedFacilityIds || [])],
      historicalCostFacilityIds: [...(result.historicalCostFacilityIds || [])],
      totalCommittedAtSigningUsdM: result.totalCommittedAtSigningUsdM,
      verifiedScheduledInstallmentsInYearUsdM: result.verifiedScheduledInstallmentsInYearUsdM,
      verifiedBalloonInYearUsdM: result.verifiedBalloonInYearUsdM,
      verifiedPrincipalDueInYearSubtotalUsdM: result.verifiedPrincipalDueInYearSubtotalUsdM,
      combinedPrincipalDueInYearUsdM: result.combinedPrincipalDueInYearUsdM,
      combinedPrincipalStatus: result.combinedPrincipalStatus,
      historicalExtinguishmentFeesUsdM: result.historicalExtinguishmentFeesUsdM,
      historicalExtinguishmentFeesExactUsdM: result.historicalExtinguishmentFeesExactUsdM ?? null,
      historicalExtinguishmentFeesExactUsd: result.historicalExtinguishmentFeesExactUsd ?? null,
      facilities: (result.facilities || []).map((f) => ({ ...f })),
      excludedFacilities: (result.excludedFacilities || []).map((e) => ({ ...e })),
      historicalExtinguishmentRecords: (result.historicalExtinguishmentRecords || []).map((h) => ({ ...h })),
      refinancingReplacements: (result.refinancingReplacements || []).map((r) => ({ ...r })),
      unresolvedRefinancingOverlaps: (result.unresolvedRefinancingOverlaps || []).map((u) => ({ ...u })),
      unconfirmedPastDueInstallments: (result.unconfirmedPastDueInstallments || []).map((p) => ({ ...p })),
      coverageNotes: [...(result.coverageNotes || [])],
      evidenceHref: buildMethodologyEvidenceHref(result),
      limitations: [...result.limitations],
    };
  }
  if (result.ruleId === "bdc_population_v1") {
    return {
      ruleId: result.ruleId,
      ruleVersion: result.ruleVersion || "1.0.0",
      exportSchemaVersion: result.exportSchemaVersion || "2.0",
      measure: result.measure,
      selectionMode: result.selectionMode || "period_tranche_population",
      period: result.period,
      snapshot: result.snapshot,
      borrower: result.borrower,
      tranche: result.tranche,
      trancheLabel: result.trancheLabel,
      rateLabel: result.rateLabel || "",
      maturityLabel: result.maturityLabel || "",
      unit: result.unit || "bp",
      weightedBasis: "100 * sum(eligible fair value) / sum(eligible funded par)",
      dispersionBasis: "100 * (max eligible fund mark - min eligible fund mark)",
      dispersionStatus: result.dispersionStatus,
      publicationStatus: result.publicationStatus || (result.dispersionStatus === "ok" ? "valid" : "insufficient_coverage"),
      alertThresholdBps: result.alertThresholdBps ?? 100,
      alertActive: Boolean(result.alertActive),
      singleFundAlertSensitivity: result.singleFundAlertSensitivity ? { ...result.singleFundAlertSensitivity } : null,
      allObservedCount: result.allObservedCount,
      eligibleFundCount: result.eligibleFundCount,
      eligiblePositionCount: result.eligiblePositionCount ?? (result.eligibleMarkIds || []).length,
      excludedCount: result.excludedCount ?? (result.excludedIds || []).length,
      distinctManagerCount: result.distinctManagerCount ?? null,
      distinctManagers: Array.isArray(result.distinctManagers) ? [...result.distinctManagers] : [],
      independentValuationSourceCount: result.independentValuationSourceCount || "unknown",
      allObservedIds: [...(result.allObservedIds || [])],
      eligibleMarkIds: [...(result.eligibleMarkIds || [])],
      excludedIds: [...(result.excludedIds || [])],
      grossObservedFvM: result.grossObservedFvM,
      proRataObservedFvM: result.proRataObservedFvM,
      excludedFvM: result.excludedFvM ?? 0,
      eligibleFvM: result.eligibleFvM,
      eligibleFundedParM: result.eligibleFundedParM,
      grossUnfundedM: result.grossUnfundedM ?? 0,
      netAvailableUnfundedM: result.netAvailableUnfundedM ?? 0,
      weightedFvPct: result.weightedFvPct,
      medianFvPct: result.medianFvPct,
      minFvPct: result.minFvPct,
      maxFvPct: result.maxFvPct,
      dispersionBps: result.dispersionBps,
      dispersionBpsExact: result.dispersionBpsExact ?? null,
      hasMaturityDiscrepancy: Boolean(result.hasMaturityDiscrepancy),
      maturitySensitivity: result.maturitySensitivity ? { ...result.maturitySensitivity } : null,
      exactDateClusters: Array.isArray(result.exactDateClusters) ? result.exactDateClusters.map((c) => ({ ...c })) : [],
      hasRateDiscrepancy: Boolean(result.hasRateDiscrepancy),
      reportedAllInRates: Array.isArray(result.reportedAllInRates) ? result.reportedAllInRates.map((r) => ({ ...r })) : [],
      namingVariants: Array.isArray(result.namingVariants) ? result.namingVariants.map((v) => ({ ...v })) : [],
      observations: (result.observations || []).map((o) => ({ ...o })),
      excludedObservations: (result.excludedObservations || []).map((o) => ({ ...o })),
      positionsEvidenceHref: buildMethodologyEvidenceHref(result, "all_observed"),
      marksEvidenceHref: buildMethodologyEvidenceHref(result, "eligible_marks"),
      trancheEvidenceHref: buildMethodologyEvidenceHref(result, "tranches"),
      limitations: [...result.limitations],
      interpretationReviewStatus: result.interpretationReviewStatus || "observation_only",
    };
  }

  const observations = buildCouponObservationRecords(result);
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
 */
export function buildMethodologyExportCsv(result, contextId = "") {
  const exp = buildMethodologyExportObject(result, contextId);
  if (exp.ruleId === "credit_support_v1") {
    const headers = [
      "ruleId",
      "ruleVersion",
      "exportSchemaVersion",
      "cutoffDate",
      "reviewedThrough",
      "calculatedAt",
      "snapshot",
      "claimKey",
      "legalEntity",
      "transactionId",
      "facilityId",
      "obligationId",
      "obligationLabel",
      "leaseCode",
      "ticker",
      "economicEffectiveDate",
      "evidenceAvailableDate",
      "obligor",
      "supportProvider",
      "beneficiary",
      "enforcementAgent",
      "paymentRecipient",
      "googleLeaseSupportApplies",
      "evidenceStatus",
      "operativeStatus",
      "collateralReleaseEvidenceStatus",
      "collateralReleaseOperativeStatus",
      "triggerStatus",
      "electionStatus",
      "amountStatus",
      "commitmentUsdM",
      "drawnPrincipalUsdM",
      "drawnCashUsdM",
      "issuedLcsUsdM",
      "balanceAsOfDate",
      "balanceSourceRule",
      "uncommittedAccordionUsdM",
      "hardCapUsdM",
      "terminationFeeUsdM",
      "capBasis",
      "creditImplication",
      "trigger",
      "conditions",
      "options",
      "timing",
      "scope",
      "exclusions",
      "release",
      "clauseRefs",
      "primarySourceUrl",
      "primaryAgreementUrl",
      "limitations",
      "interpretationReviewStatus",
    ];
    const limText = exp.limitations.join(" ");
    const rows = (exp.claims || []).map((c) => {
      const a = c.amount || {};
      return [
        exp.ruleId,
        exp.ruleVersion,
        exp.exportSchemaVersion,
        exp.cutoffDate,
        exp.reviewedThrough,
        exp.calculatedAt,
        exp.snapshot,
        c.claimKey || "",
        c.legalEntity || "",
        c.transactionId || "",
        c.facilityId || "",
        c.obligationId || "",
        c.obligationLabel || "",
        c.leaseCode || "",
        c.ticker || "",
        c.economicEffectiveDate || "",
        c.evidenceAvailableDate || "",
        c.obligor || "",
        c.supportProvider || "",
        c.beneficiary || "",
        c.enforcementAgent || "",
        c.paymentRecipient || "",
        c.googleLeaseSupportApplies === false ? "false" : c.googleLeaseSupportApplies === true ? "true" : "",
        c.evidenceStatus || "",
        c.operativeStatus || "",
        c.collateralReleaseEvidenceStatus || "",
        c.collateralReleaseOperativeStatus || "",
        c.triggerStatus || "",
        c.electionStatus || "",
        a.status || "",
        isStrictFiniteNumber(a.commitmentUsdM) ? a.commitmentUsdM.toFixed(3) : "",
        isStrictFiniteNumber(a.drawnPrincipalUsdM) ? a.drawnPrincipalUsdM.toFixed(3) : "",
        isStrictFiniteNumber(a.drawnCashUsdM) ? a.drawnCashUsdM.toFixed(3) : "",
        isStrictFiniteNumber(a.issuedLcsUsdM) ? a.issuedLcsUsdM.toFixed(3) : "",
        a.balanceAsOfDate || a.utilizationAsOfDate || "",
        a.balanceSourceRule || "",
        isStrictFiniteNumber(a.uncommittedAccordionUsdM) ? a.uncommittedAccordionUsdM.toFixed(3) : "",
        isStrictFiniteNumber(a.hardCapUsdM) ? a.hardCapUsdM.toFixed(3) : "",
        isStrictFiniteNumber(a.terminationFeeUsdM) ? a.terminationFeeUsdM.toFixed(3) : "",
        c.capBasis || "",
        c.creditImplication || "",
        c.trigger || "",
        c.conditions || "",
        c.options || "",
        c.timing || "",
        c.scope || "",
        c.exclusions || "",
        c.release || "",
        c.clauseRefs || "",
        c.primarySourceUrl || "",
        c.primaryAgreementUrl || "",
        limText,
        exp.interpretationReviewStatus,
      ];
    });
    return { headers, rows };
  }
  if (exp.ruleId === "refinancing_exposure_v1") {
    const headers = [
      "ruleId",
      "ruleVersion",
      "exportSchemaVersion",
      "targetYear",
      "cutoffDate",
      "reviewedThrough",
      "calculatedAt",
      "snapshot",
      "rowKind",
      "facilityId",
      "ticker",
      "issuer",
      "facilityName",
      "lifecycleStatus",
      "signingDate",
      "openingFiledDate",
      "maturityDate",
      "commitmentAtSigningM",
      "peakDrawnM",
      "currentPrincipalM",
      "balanceAsOfDate",
      "latestFilingDate",
      "balanceStatus",
      "scheduledInstallmentsInYearM",
      "balloonAtMaturityInYearM",
      "principalDueInYearM",
      "historicalExtinguishmentLossExactUsd",
      "historicalExtinguishmentLossExactM",
      "historicalExtinguishmentLossM",
      "totalCommittedAtSigningUsdM",
      "verifiedPrincipalDueInYearSubtotalUsdM",
      "combinedPrincipalDueInYearUsdM",
      "combinedPrincipalStatus",
      "historicalExtinguishmentFeesExactUsdM",
      "historicalExtinguishmentFeesUsdM",
      "accessionNumber",
      "sourceUrl",
      "latestAccessionNumber",
      "latestSourceUrl",
      "limitations",
    ];
    const limText = exp.limitations.join(" ");
    const exactHistTotStr = isStrictFiniteNumber(exp.historicalExtinguishmentFeesExactUsdM)
      ? exp.historicalExtinguishmentFeesExactUsdM.toFixed(3)
      : exp.historicalExtinguishmentFeesUsdM.toFixed(3);
    const rows = [];
    for (const f of exp.facilities) {
      rows.push([
        exp.ruleId,
        exp.ruleVersion,
        exp.exportSchemaVersion,
        String(exp.targetYear),
        exp.cutoffDate,
        exp.reviewedThrough || exp.cutoffDate,
        exp.calculatedAt || exp.cutoffDate,
        exp.snapshot,
        "prospective_facility",
        f.facilityId,
        f.ticker,
        f.issuer,
        f.facilityName,
        f.lifecycleStatus,
        f.signingDate || "",
        f.openingFiledDate || "",
        f.maturityDate || "",
        f.commitmentAtSigningM.toFixed(3),
        isStrictFiniteNumber(f.peakDrawnM) ? f.peakDrawnM.toFixed(3) : "",
        isStrictFiniteNumber(f.currentPrincipalM) ? f.currentPrincipalM.toFixed(3) : "",
        f.balanceAsOfDate || "",
        f.latestFilingDate || "",
        f.balanceStatus,
        isStrictFiniteNumber(f.scheduledInstallmentsInYearM) ? f.scheduledInstallmentsInYearM.toFixed(3) : "0.000",
        isStrictFiniteNumber(f.balloonAtMaturityInYearM) ? f.balloonAtMaturityInYearM.toFixed(3) : "",
        isStrictFiniteNumber(f.principalDueInYearM) ? f.principalDueInYearM.toFixed(3) : "",
        "",
        "",
        "",
        exp.totalCommittedAtSigningUsdM.toFixed(3),
        exp.verifiedPrincipalDueInYearSubtotalUsdM.toFixed(3),
        isStrictFiniteNumber(exp.combinedPrincipalDueInYearUsdM) ? exp.combinedPrincipalDueInYearUsdM.toFixed(3) : "",
        exp.combinedPrincipalStatus,
        exactHistTotStr,
        exp.historicalExtinguishmentFeesUsdM.toFixed(1),
        f.accessionNumber || "",
        f.sourceUrl || "",
        f.latestAccessionNumber || f.accessionNumber || "",
        f.latestSourceUrl || f.sourceUrl || "",
        limText,
      ]);
    }
    for (const h of exp.historicalExtinguishmentRecords) {
      const hExactM = isStrictFiniteNumber(h.extinguishmentLossExactM)
        ? h.extinguishmentLossExactM.toFixed(3)
        : Number(h.extinguishmentLossM || 0).toFixed(3);
      rows.push([
        exp.ruleId,
        exp.ruleVersion,
        exp.exportSchemaVersion,
        String(exp.targetYear),
        exp.cutoffDate,
        exp.reviewedThrough || exp.cutoffDate,
        exp.calculatedAt || exp.cutoffDate,
        exp.snapshot,
        "historical_extinguishment_cost",
        h.facilityId,
        h.ticker,
        h.issuer,
        h.facilityName,
        h.lifecycleStatus,
        "",
        h.extinguishmentFiledDate || "",
        h.extinguishedDate || "",
        "",
        "",
        "",
        "",
        h.extinguishmentFiledDate || "",
        "excluded_historical_cost",
        "",
        "",
        "",
        isStrictFiniteNumber(h.extinguishmentLossExactUsd) ? String(Math.round(h.extinguishmentLossExactUsd)) : "",
        hExactM,
        h.extinguishmentLossM.toFixed(1),
        exp.totalCommittedAtSigningUsdM.toFixed(3),
        exp.verifiedPrincipalDueInYearSubtotalUsdM.toFixed(3),
        isStrictFiniteNumber(exp.combinedPrincipalDueInYearUsdM) ? exp.combinedPrincipalDueInYearUsdM.toFixed(3) : "",
        exp.combinedPrincipalStatus,
        exactHistTotStr,
        exp.historicalExtinguishmentFeesUsdM.toFixed(1),
        h.accessionNumber || "",
        h.sourceUrl || "",
        h.accessionNumber || "",
        h.sourceUrl || "",
        limText,
      ]);
    }
    return { headers, rows };
  }
  if (exp.ruleId === "bdc_population_v1") {
    const headers = [
      "ruleId",
      "ruleVersion",
      "exportSchemaVersion",
      "period",
      "snapshot",
      "borrower",
      "tranche",
      "allObservedCount",
      "eligibleFundCount",
      "excludedCount",
      "grossObservedFvM",
      "proRataObservedFvM",
      "excludedFvM",
      "eligibleFvM",
      "eligibleFundedParM",
      "weightedFvPct",
      "medianFvPct",
      "dispersionBps",
      "dispersionStatus",
      "observationId",
      "fund",
      "manager",
      "spv",
      "vehicle",
      "jvOwnershipPct",
      "parBasis",
      "eligibilityStatus",
      "exclusionCode",
      "exclusionReason",
      "reportedParM",
      "fundedParM",
      "unfundedM",
      "fvM",
      "proRataFvM",
      "sourceUnit",
      "sourceFundedParUsd",
      "sourceFvUsd",
      "markPct",
      "markPctExact",
      "markOrigin",
      "maturity",
      "maturityPrecision",
      "asc820",
      "accessionNumber",
      "sourceUrl",
      "limitations",
      "interpretationReviewStatus",
    ];
    const rows = exp.observations.map((obs) => [
      exp.ruleId,
      exp.ruleVersion,
      exp.exportSchemaVersion,
      exp.period,
      exp.snapshot,
      exp.borrower,
      exp.tranche,
      String(exp.allObservedCount),
      String(exp.eligibleFundCount),
      String(exp.excludedCount),
      exp.grossObservedFvM.toFixed(3),
      exp.proRataObservedFvM.toFixed(3),
      exp.excludedFvM.toFixed(3),
      exp.eligibleFvM.toFixed(3),
      exp.eligibleFundedParM.toFixed(3),
      isStrictFiniteNumber(exp.weightedFvPct) ? exp.weightedFvPct.toFixed(2) : "",
      isStrictFiniteNumber(exp.medianFvPct) ? exp.medianFvPct.toFixed(2) : "",
      isStrictFiniteNumber(exp.dispersionBps) ? String(exp.dispersionBps) : "",
      exp.dispersionStatus,
      obs.id,
      obs.fund,
      obs.manager || "",
      obs.spv || "",
      obs.vehicle || "",
      isStrictFiniteNumber(obs.jvOwnershipPct) ? String(obs.jvOwnershipPct) : "",
      obs.parBasis || "",
      obs.eligibilityStatus,
      obs.exclusionCode || "",
      obs.exclusionReason || "",
      isStrictFiniteNumber(obs.reportedParM) ? obs.reportedParM.toFixed(3) : "",
      isStrictFiniteNumber(obs.fundedParM) ? obs.fundedParM.toFixed(3) : "",
      isStrictFiniteNumber(obs.unfundedM) ? obs.unfundedM.toFixed(3) : "",
      obs.fvM.toFixed(3),
      isStrictFiniteNumber(obs.proRataFvM) ? obs.proRataFvM.toFixed(3) : "",
      obs.sourceUnit || "",
      isStrictFiniteNumber(obs.sourceFundedParUsd) ? String(obs.sourceFundedParUsd) : "",
      isStrictFiniteNumber(obs.sourceFvUsd) ? String(obs.sourceFvUsd) : "",
      isStrictFiniteNumber(obs.markPct) ? obs.markPct.toFixed(2) : "",
      isStrictFiniteNumber(obs.markPctExact) ? obs.markPctExact.toFixed(4) : "",
      obs.markOrigin || "",
      obs.maturity || "",
      obs.maturityPrecision || "",
      obs.asc820 || "",
      obs.accessionNumber || "",
      obs.sourceUrl || "",
      exp.limitations.join(" "),
      exp.interpretationReviewStatus,
    ]);
    return { headers, rows };
  }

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

function renderBdcPopulationSurface(result, surface) {
  const tr = result.tranche;
  const borr = result.borrower;
  const shortLbl = result.shortLabel || `${borr} ${result.trancheLabel || tr}`;
  const nObs = result.allObservedCount;
  const nElig = result.eligibleFundCount;
  const dispOk = result.dispersionStatus === "ok" && isStrictFiniteNumber(result.dispersionBps);
  const dispStr = dispOk ? `${result.dispersionBps} bp` : "insufficient mark coverage";
  const limText = result.limitationText || result.limitations.join(" ");

  const groupNoun =
    tr === "CCAC_IV"
      ? (nElig === 4 ? "four fund marks grouped as CCAC IV" : `${nElig} fund marks grouped as CCAC IV`)
      : (nElig !== nObs ? `${nElig} eligible marks (${nObs} reported positions)` : `${nElig} fund marks`);

  const cardHl =
    tr === "CCAC_IV"
      ? `${borr} CCAC IV: ${dispStr} mark range across ${groupNoun}`
      : `${shortLbl}: ${dispStr} mark range across ${groupNoun}`;

  const searchHl =
    tr === "CCAC_IV"
      ? `${shortLbl} · ${dispStr} range (${nElig} grouped marks)`
      : (nElig !== nObs
          ? `${shortLbl} · ${dispStr} range (${nElig} marks / ${nObs} positions)`
          : `${shortLbl} · ${dispStr} range (${nElig} marks)`);

  let metricLine;
  if (dispOk) {
    metricLine = `${result.minFvPct.toFixed(2)}%–${result.maxFvPct.toFixed(2)}% (${dispStr}) · Weighted ${result.weightedFvPct.toFixed(2)}% · Median ${result.medianFvPct.toFixed(2)}% (${nElig} marks / ${nObs} positions)`;
  } else if (isStrictFiniteNumber(result.weightedFvPct)) {
    metricLine = `Insufficient coverage for cross-fund dispersion (${nElig} eligible mark / ${nObs} positions; weighted ${result.weightedFvPct.toFixed(2)}%)`;
  } else {
    metricLine = `Insufficient coverage for cross-fund dispersion (0 eligible marks / ${nObs} positions)`;
  }

  switch (surface) {
    case "search":
      return searchHl;
    case "card_headline":
      return cardHl;
    case "card_metric":
      return metricLine;
    case "card_detail": {
      let lead;
      if (tr === "CCAC_IV") {
        lead = `Across ${groupNoun} ($${result.eligibleFvM.toFixed(3)}M FV on $${result.eligibleFundedParM.toFixed(3)}M funded par, as of ${result.period}), marks span ${result.minFvPct.toFixed(2)}% to ${result.maxFvPct.toFixed(2)}% (${dispStr}; weighted ${result.weightedFvPct.toFixed(2)}%, unweighted median ${result.medianFvPct.toFixed(2)}%).`;
      } else {
        lead =
          `Across ${nObs} reported ${shortLbl} positions ($${result.grossObservedFvM.toFixed(3)}M gross FV as of ${result.period}), ${nElig} eligible fund marks ($${result.eligibleFvM.toFixed(3)}M FV on $${result.eligibleFundedParM.toFixed(3)}M funded par) ` +
          (dispOk
            ? `span ${result.minFvPct.toFixed(2)}% to ${result.maxFvPct.toFixed(2)}% (${dispStr}; weighted ${result.weightedFvPct.toFixed(2)}%, unweighted median ${result.medianFvPct.toFixed(2)}%).`
            : "provide insufficient coverage for cross-fund dispersion.");
      }
      return `${lead} ${limText}`.trim();
    }
    case "evidence_href":
      return buildMethodologyEvidenceHref(result);
    case "export_json":
      return JSON.stringify(buildMethodologyExportObject(result), null, 2);
    default:
      throw new Error(`Unknown bdc_population_v1 surface: ${String(surface)}`);
  }
}

function renderRefinancingExposureSurface(result, surface, facilityId = "") {
  const yr = result.targetYear;
  const nFac = result.prospectiveFacilityCount;
  const nVer = result.verifiedBalanceFacilityCount;
  const nUnconf = result.unconfirmedBalanceFacilityCount;
  const commStr = fmtUsdRefi(result.totalCommittedAtSigningUsdM);
  const verSubStr = fmtUsdRefi(result.verifiedPrincipalDueInYearSubtotalUsdM);
  const combDue = result.combinedPrincipalDueInYearUsdM;
  const histStr = fmtUsdRefi(result.historicalExtinguishmentFeesUsdM);
  const words = { 0: "Zero", 1: "One", 2: "Two", 3: "Three", 4: "Four", 5: "Five" };
  const nWord = words[nFac] || String(nFac);
  const facNoun = nFac === 1 ? "facility" : "facilities";
  const facs = Array.isArray(result.facilities) ? result.facilities : [];

  if (surface === "summary_headline") {
    if (
      nFac === 2 &&
      nVer === 1 &&
      nUnconf === 1 &&
      facs.some((f) => f.ticker === "CORZ" && f.currentPrincipalM === 925 && f.balanceAsOfDate === f.signingDate) &&
      facs.some((f) => f.ticker === "NBIS" && f.balanceStatus === "unconfirmed")
    ) {
      return `${nWord} tracked ${facNoun} with ${yr} maturities totaled ${commStr} at signing. Core Scientific drew $925M at closing. Nebius utilization is unconfirmed in the cited disclosure. Combined principal due remains unverified.`;
    }
    if (isStrictFiniteNumber(combDue) && result.combinedPrincipalStatus === "verified") {
      return `${nWord} tracked ${facNoun} with ${yr} maturities totaled ${commStr} at signing. Combined ${yr} verified principal due is ${fmtUsdRefi(combDue)} across ${nVer} of ${nFac} ${facNoun} (cutoff ${result.cutoffDate}).`;
    }
    const verDetails = facs
      .filter((f) => f.balanceStatus === "verified" && isStrictFiniteNumber(f.principalDueInYearM))
      .map((f) => `${String(f.issuer || f.ticker).split(",")[0]} ${fmtUsdRefi(f.principalDueInYearM)} verified as of ${f.balanceAsOfDate}`)
      .join("; ");
    const unconfNames = facs
      .filter((f) => f.balanceStatus !== "verified")
      .map((f) => String(f.issuer || f.ticker).split(" ")[0])
      .join(", ");
    return `${nWord} tracked ${facNoun} with ${yr} maturities totaled ${commStr} at signing. Verified ${yr} principal subtotal is ${verSubStr} across ${nVer} of ${nFac} ${facNoun}${verDetails ? ` (${verDetails})` : ""}. ${unconfNames} utilization is unconfirmed through ${result.cutoffDate}. Combined principal due remains unverified.`;
  }

  if (surface === "kpi_value") {
    return isStrictFiniteNumber(combDue) ? fmtUsdRefi(combDue) : `${commStr} committed`;
  }
  if (surface === "kpi_label") {
    return isStrictFiniteNumber(combDue)
      ? `${yr} Verified Principal Due (${nFac} ${facNoun} · ${commStr} committed)`
      : `${yr} Refi Facilities (${nFac} ${facNoun} · ${verSubStr} verified in ${nVer}/${nFac} · total due unverified)`;
  }
  if (surface === "kpi_detail") {
    const bits = isStrictFiniteNumber(combDue)
      ? [`${nFac} prospective ${facNoun} · verified principal due`, `${commStr} committed`]
      : [
          `${nFac} prospective ${facNoun} (${nVer}/${nFac} balances verified: ${verSubStr})`,
          "combined principal due unverified",
        ];
    if (result.historicalExtinguishmentFeesUsdM > 0) {
      bits.push(`excl. ${histStr} 2026 takeout drag`);
    }
    return bits.join(" · ");
  }

  if (facilityId) {
    const fac = facs.find((f) => f.facilityId === facilityId);
    if (!fac) throw new Error(`Unknown facilityId '${facilityId}' in refinancing_exposure_v1.`);
    const fComm = fmtUsdRefi(fac.commitmentAtSigningM);
    if (fac.balanceStatus === "verified") {
      const fBal = fmtUsdRefi(fac.currentPrincipalM);
      const fDue = fmtUsdRefi(fac.principalDueInYearM);
      if (surface === "search") return `${fac.ticker} ${fComm} bridge (${fBal} verified drawn · due ${fac.maturityDate})`;
      if (surface === "card_headline") return `${fac.ticker} ${fComm} committed bridge maturing ${fac.maturityDate} (${fBal} verified drawn as of ${fac.balanceAsOfDate})`;
      if (surface === "card_metric") return `${fComm} committed · ${fDue} verified due in ${yr} (as of ${fac.balanceAsOfDate}) · ${fac.spreadLabel}`;
      if (surface === "card_detail") {
        let evDesc = "";
        if (Array.isArray(fac.drawEvents) && fac.drawEvents.length >= 2) {
          evDesc = ` Dated ledger through ${result.cutoffDate}: ${fac.drawEvents.map((e) => `${fmtUsdRefi(e.amountM)} ${e.kind} on ${e.date}`).join(", ")}.`;
        }
        return `${fac.facilityName} (signed ${fac.signingDate}, matures ${fac.maturityDate}): ${fComm} committed at signing; ${fBal} verified principal outstanding as of ${fac.balanceAsOfDate}.${evDesc} ${fac.remainingCapacityNote} Scheduled maturity establishes principal due, not an external funding shortfall.`;
      }
    } else {
      if (surface === "search") return `${fac.ticker} ${fComm} facility due ${fac.maturityDate} (utilization unconfirmed)`;
      if (surface === "card_headline") return `${fac.ticker} ${fComm} committed facility maturing ${fac.maturityDate} (utilization unconfirmed)`;
      if (surface === "card_metric") return `${fComm} committed at signing · Drawn balance unconfirmed · Due ${fac.maturityDate} · ${fac.spreadLabel}`;
      if (surface === "card_detail") {
        const note = fac.utilizationReviewNote || `No SEC filing through ${result.cutoffDate} quantifies drawn principal.`;
        return `${fac.facilityName} (signed ${fac.signingDate}, matures ${fac.maturityDate}): ${fComm} facility commitment at signing. Utilization and principal outstanding remain unconfirmed (${note}). Do not assume $0 or full draw; excluded from verified principal subtotal.`;
      }
    }
  }

  if (surface === "search") {
    return `${yr} Refi Wall · ${commStr} committed (${nVer}/${nFac} balances verified; ${isStrictFiniteNumber(combDue) ? `${fmtUsdRefi(combDue)} due` : "total due unverified"})`;
  }
  if (surface === "historical_headline") {
    return `${histStr} in historical 2026 bridge extinguishment costs (excluded from ${yr} prospective principal)`;
  }
  if (surface === "evidence_href") {
    return buildMethodologyEvidenceHref(result);
  }
  if (surface === "export_json") {
    return JSON.stringify(buildMethodologyExportObject(result), null, 2);
  }
  throw new Error(`Unknown refinancing_exposure_v1 surface: ${String(surface)}`);
}

/**
 * Look up the published refinancing_exposure_v1 result independent of alert status.
 */
export function findPublishedRefiResult(stressRadar) {
  if (!stressRadar) return null;
  const pubResults = Array.isArray(stressRadar.methodologyResults) ? stressRadar.methodologyResults : [];
  const direct = pubResults.find((r) => r && r.ruleId === "refinancing_exposure_v1");
  if (direct) return direct;
  const heldList = Array.isArray(stressRadar.heldMetrics) ? stressRadar.heldMetrics : [];
  return heldList.find((h) => h && h.ruleId === "refinancing_exposure_v1") || null;
}

/**
 * Verify URL-requested refinancing_exposure_v1 parameters (rule, year, ver, cutoff, snap)
 * against the published calculation. If an exact historical/requested vintage is unavailable,
 * report a transparent mismatch so exports are withheld and "Open current calculation" is offered.
 */
export function verifyRefiEvidenceState(stressRadar, requested = {}) {
  const mres = findPublishedRefiResult(stressRadar);
  const cleanRule = String(requested.rule || "").trim();
  const cleanYear = String(requested.year || "").trim();
  const cleanVer = String(requested.ver || "").trim();
  const cleanCutoff = String(requested.cutoff || "").trim();
  const cleanSnap = String(requested.snap || "").trim();
  const hasAnyRequest = Boolean(cleanRule || cleanYear || cleanVer || cleanCutoff || cleanSnap);

  if (!mres) {
    return {
      state: hasAnyRequest ? "mismatch" : "none",
      mismatchCode: hasAnyRequest ? "missing_published_result" : "",
      reason: hasAnyRequest ? "No published refinancing_exposure_v1 calculation is available." : "",
      result: null,
      verifiedHref: "#exposure?mode=stress&bucket=refi_wall",
    };
  }
  if (mres.status === "held") {
    return {
      state: "held",
      mismatchCode: mres.holdCode || "held",
      reason: mres.holdReason || "refinancing_exposure_v1 is currently held pending verification.",
      result: mres,
      verifiedHref: "#exposure?mode=stress&bucket=refi_wall",
    };
  }
  validateMethodologyResult(mres);
  const verifiedHref = buildMethodologyEvidenceHref(mres);
  if (!hasAnyRequest) {
    return {
      state: "current",
      mismatchCode: "",
      reason: "",
      result: mres,
      verifiedHref,
    };
  }

  const mismatches = [];
  let mismatchCode = "";
  if (cleanRule && cleanRule !== mres.ruleId) {
    mismatchCode = mismatchCode || "unsupported_rule";
    mismatches.push(`rule=${cleanRule} (published: ${mres.ruleId})`);
  }
  if (cleanYear && cleanYear !== String(mres.targetYear)) {
    mismatchCode = mismatchCode || "stale_year";
    mismatches.push(`year=${cleanYear} (published: ${mres.targetYear})`);
  }
  if (cleanVer && cleanVer !== String(mres.ruleVersion || "1.0.0")) {
    mismatchCode = mismatchCode || "stale_version";
    mismatches.push(`ver=${cleanVer} (published: ${mres.ruleVersion || "1.0.0"})`);
  }
  if (cleanCutoff && cleanCutoff !== String(mres.cutoffDate || "")) {
    mismatchCode = mismatchCode || "stale_cutoff";
    mismatches.push(`cutoff=${cleanCutoff} (published: ${mres.cutoffDate})`);
  }
  if (cleanSnap && cleanSnap !== String(mres.snapshot || "")) {
    mismatchCode = mismatchCode || "stale_snapshot";
    mismatches.push(`snap=${cleanSnap} (published: ${mres.snapshot})`);
  }

  if (mismatches.length) {
    return {
      state: "mismatch",
      mismatchCode,
      reason: `Requested vintage (${mismatches.join("; ")}) does not match the published calculation (v${mres.ruleVersion}, year ${mres.targetYear}, cutoff ${mres.cutoffDate}, snapshot ${mres.snapshot}). Exact historical archive for that vintage is not published here; exports for the requested vintage are withheld.`,
      requested: { rule: cleanRule, year: cleanYear, ver: cleanVer, cutoff: cleanCutoff, snap: cleanSnap },
      result: mres,
      verifiedHref,
    };
  }

  return {
    state: "verified",
    mismatchCode: "",
    reason: "",
    result: mres,
    verifiedHref,
  };
}

/**
 * Render a preapproved display string for a named surface without free-text overrides.
 */
export function renderMethodologySurface(result, surface, contextId = "") {
  validateMethodologyResult(result);
  if (result.ruleId === "credit_support_v1") {
    return renderCreditSupportSurface(result, surface, contextId);
  }
  if (result.ruleId === "bdc_population_v1") {
    return renderBdcPopulationSurface(result, surface);
  }
  if (result.ruleId === "refinancing_exposure_v1") {
    return renderRefinancingExposureSurface(result, surface, contextId);
  }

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

/**
 * Look up a published bdc_population_v1 result independent of Stress Radar alert thresholds.
 * Reads canonical stressRadar.methodologyResults[] first, falling back to heldMetrics/signals.
 */
export function findPublishedBdcResult(stressRadar, tranche) {
  const cleanTr = String(tranche || "").trim();
  if (!cleanTr || !stressRadar) return null;
  const pubResults = Array.isArray(stressRadar.methodologyResults) ? stressRadar.methodologyResults : [];
  const direct = pubResults.find((r) => r && r.ruleId === "bdc_population_v1" && r.tranche === cleanTr);
  if (direct) return direct;
  const heldList = Array.isArray(stressRadar.heldMetrics) ? stressRadar.heldMetrics : [];
  const held = heldList.find((h) => h && h.ruleId === "bdc_population_v1" && h.tranche === cleanTr);
  if (held) return held;
  const signals = Array.isArray(stressRadar.signals) ? stressRadar.signals : [];
  const sig = signals.find(
    (s) => s && s.methodologyResult && s.methodologyResult.ruleId === "bdc_population_v1" && s.methodologyResult.tranche === cleanTr
  );
  return sig ? sig.methodologyResult : null;
}

/**
 * Verify a BDC Tape evidence URL (`rule=bdc_population_v1`, `tranche`, `scope`, `ids`,
 * optional `ver`, `period`, `snap`) against published `stress_radar.json` methodologyResults[]
 * (independent of alert thresholds) and live `bdc_private_credit.json` positions.
 */
export function verifyBdcEvidenceState({
  ruleId,
  tranche = "",
  scope = "all_observed",
  requestedIds = [],
  requestedVersion = "",
  requestedPeriod = "",
  requestedSnapshot = "",
  positions = [],
  stressRadar = null,
}) {
  const cleanRuleId = String(ruleId || "").trim();
  const cleanTranche = String(tranche || "").trim();
  if (cleanRuleId !== "bdc_population_v1" || !cleanTranche) {
    return { state: "none", ruleId: cleanRuleId, tranche: cleanTranche, scope, mismatchCode: "", vintageStatus: "", reason: "", result: null, verifiedHref: null };
  }

  const published = findPublishedBdcResult(stressRadar, cleanTranche);
  if (!published) {
    return {
      state: "held",
      ruleId: cleanRuleId,
      tranche: cleanTranche,
      scope,
      mismatchCode: "rule_unavailable",
      vintageStatus: "",
      reason: `No published bdc_population_v1 result found for tranche "${cleanTranche}".`,
      result: null,
      verifiedHref: null,
    };
  }
  if (published.status === "held") {
    return {
      state: "held",
      ruleId: cleanRuleId,
      tranche: cleanTranche,
      scope,
      mismatchCode: published.holdCode || "rule_held",
      vintageStatus: "",
      reason: `Rule ${cleanRuleId} (${cleanTranche}) is currently held (${published.holdReason || "input validation hold"}). Exact population tags are suppressed.`,
      result: null,
      verifiedHref: null,
    };
  }

  let mres;
  try {
    mres = validateMethodologyResult(published);
  } catch (err) {
    return {
      state: "held",
      ruleId: cleanRuleId,
      tranche: cleanTranche,
      scope,
      mismatchCode: "invalid_published_result",
      vintageStatus: "",
      reason: `Published bdc_population_v1 result for "${cleanTranche}" failed validation (${err.message}).`,
      result: null,
      verifiedHref: null,
    };
  }

  const cleanScope = scope === "eligible_marks" ? "eligible_marks" : "all_observed";
  const expectedIds = cleanScope === "eligible_marks" ? [...mres.eligibleMarkIds] : [...mres.allObservedIds];
  const verifiedHref = buildMethodologyEvidenceHref(mres, cleanScope);

  // Confirm every expected ID exists once in the live BDC tape
  const tapeCounts = new Map();
  for (const p of Array.isArray(positions) ? positions : []) {
    if (p && p.id) tapeCounts.set(p.id, (tapeCounts.get(p.id) || 0) + 1);
  }
  const missingInTape = expectedIds.filter((id) => (tapeCounts.get(id) || 0) === 0);
  const dupInTape = expectedIds.filter((id) => (tapeCounts.get(id) || 0) > 1);
  if (missingInTape.length || dupInTape.length) {
    return {
      state: "mismatch",
      ruleId: cleanRuleId,
      tranche: cleanTranche,
      scope: cleanScope,
      mismatchCode: missingInTape.length ? "missing_source_row" : "duplicate_source_row",
      vintageStatus: "",
      reason: `Cannot verify exact BDC population for ${cleanTranche} (${missingInTape.length ? `missing ${missingInTape.join(", ")}` : `duplicate ${dupInTape.join(", ")}`}).`,
      result: mres,
      verifiedHref: null,
    };
  }

  // When explicit IDs are supplied, require exact unordered set equality with zero duplicates
  const reqList = Array.isArray(requestedIds)
    ? requestedIds.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
  if (reqList.length) {
    const reqSet = new Set(reqList);
    if (reqSet.size !== reqList.length) {
      return {
        state: "mismatch",
        ruleId: cleanRuleId,
        tranche: cleanTranche,
        scope: cleanScope,
        mismatchCode: "duplicate_requested_id",
        vintageStatus: "",
        reason: `URL lists duplicate BDC position IDs for ${cleanTranche}.`,
        result: mres,
        verifiedHref,
      };
    }
    const expSet = new Set(expectedIds);
    const missingReq = expectedIds.filter((id) => !reqSet.has(id));
    const extraReq = [...reqSet].filter((id) => !expSet.has(id));
    if (missingReq.length || extraReq.length) {
      return {
        state: "mismatch",
        ruleId: cleanRuleId,
        tranche: cleanTranche,
        scope: cleanScope,
        mismatchCode: missingReq.length && extraReq.length ? "swapped_position" : missingReq.length ? "missing_position" : "extra_position",
        vintageStatus: "",
        reason: `URL position list does not match the ${cleanScope === "eligible_marks" ? "mark-eligible" : "full observed"} ${cleanTranche} population.`,
        result: mres,
        verifiedHref,
      };
    }
  }

  const cleanVer = String(requestedVersion || "").trim();
  const cleanPer = String(requestedPeriod || "").trim();
  const cleanSnap = String(requestedSnapshot || "").trim();
  if (cleanVer && cleanVer !== String(mres.ruleVersion || "")) {
    return {
      state: "mismatch",
      ruleId: cleanRuleId,
      tranche: cleanTranche,
      scope: cleanScope,
      mismatchCode: "stale_version",
      vintageStatus: "",
      reason: `URL requests bdc_population_v1 v${cleanVer}, but published version is v${mres.ruleVersion}.`,
      result: mres,
      verifiedHref,
    };
  }
  if (cleanPer && cleanPer !== String(mres.period || "")) {
    return {
      state: "mismatch",
      ruleId: cleanRuleId,
      tranche: cleanTranche,
      scope: cleanScope,
      mismatchCode: "stale_period",
      vintageStatus: "",
      reason: `URL requests reporting period ${cleanPer}, but published ${cleanTranche} result is ${mres.period}.`,
      result: mres,
      verifiedHref,
    };
  }
  if (cleanSnap && cleanSnap !== String(mres.snapshot || "")) {
    return {
      state: "mismatch",
      ruleId: cleanRuleId,
      tranche: cleanTranche,
      scope: cleanScope,
      mismatchCode: "stale_snapshot",
      vintageStatus: "",
      reason: `URL requests snapshot ${cleanSnap}, but published ${cleanTranche} snapshot is ${mres.snapshot}.`,
      result: mres,
      verifiedHref,
    };
  }

  const vintageStatus = cleanVer && cleanSnap ? "exact_vintage" : "current_evidence";
  return {
    state: "verified",
    ruleId: cleanRuleId,
    tranche: cleanTranche,
    scope: cleanScope,
    mismatchCode: "",
    vintageStatus,
    reason: "",
    result: mres,
    verifiedHref,
    expectedIds,
  };
}

/**
 * Verify final visible BDC rows after borrower/tranche/ids/search filters.
 * If any filter hides contributors from the claimed population, suppress the
 * full-sample claim and emit a transparent filtered-subset explanation + recovery URL.
 */
export function verifyVisibleBdcRows(evidenceState, visiblePositions = []) {
  if (!evidenceState || evidenceState.state !== "verified" || !evidenceState.result) {
    return evidenceState;
  }
  const mres = evidenceState.result;
  const expectedIds = evidenceState.expectedIds || mres.allObservedIds;
  const expectedSet = new Set(expectedIds);
  const visibleArr = Array.isArray(visiblePositions) ? visiblePositions : [];
  const visibleIds = visibleArr.map((p) => (p && typeof p === "object" ? p.id : String(p || ""))).filter(Boolean);
  const visibleSet = new Set(visibleIds);

  const exactMatch =
    visibleIds.length === expectedIds.length &&
    visibleSet.size === expectedIds.length &&
    expectedIds.every((id) => visibleSet.has(id));
  if (exactMatch) {
    return evidenceState;
  }

  const fundById = new Map((mres.observations || []).map((o) => [o.id, o.fund || o.id]));
  const hiddenIds = expectedIds.filter((id) => !visibleSet.has(id));
  const hiddenFunds = hiddenIds.map((id) => fundById.get(id) || id);
  const extraIds = [...visibleSet].filter((id) => !expectedSet.has(id));
  const subsetFvM = Math.round(visibleArr.reduce((acc, p) => acc + (Number(p?.fvM) || 0), 0) * 1000) / 1000;
  const popNoun = evidenceState.scope === "eligible_marks" ? "mark contributors" : "reported positions";

  let reason;
  if (hiddenIds.length && !extraIds.length) {
    reason = `Filtered subset (${visibleSet.size} of ${expectedIds.length} ${popNoun}, $${subsetFvM.toFixed(3)}M FV): this filter hides ${formatNameList(hiddenFunds)}. Full-sample marks and population badges are suppressed.`;
  } else {
    reason = `Displayed rows (${visibleSet.size}) do not match the ${expectedIds.length} ${popNoun} for ${mres.shortLabel || mres.tranche}. Full-sample marks and population badges are suppressed.`;
  }

  return {
    ...evidenceState,
    state: "mismatch",
    mismatchCode: "filter_hides_evidence",
    hiddenIds,
    hiddenFunds,
    visibleCount: visibleSet.size,
    expectedCount: expectedIds.length,
    subsetFvM,
    reason,
    verifiedHref: buildMethodologyEvidenceHref(mres, evidenceState.scope),
  };
}

/**
 * Verify final visible rows on the Tranche Dispersion tab.
 * If the active filter hides the focused pilot tranche (e.g., 0 matching tranches),
 * suppress the full-sample banner and rule downloads and offer recovery.
 */
export function verifyVisibleBdcTranches(evidenceState, visibleTranches = [], searchQuery = "") {
  if (!evidenceState || evidenceState.state !== "verified" || !evidenceState.result) {
    return evidenceState;
  }
  const mres = evidenceState.result;
  const rows = Array.isArray(visibleTranches) ? visibleTranches : [];
  const hasTranche = rows.some((t) => t && t.tranche === mres.tranche);
  if (hasTranche) {
    return evidenceState;
  }
  const qTxt = String(searchQuery || "").trim();
  const reason = qTxt
    ? `Active tranche filter ("${qTxt}") hides ${mres.shortLabel || mres.tranche} (Showing ${rows.length} matching tranches). Full-sample banner and rule exports are suppressed.`
    : `Active filters hide ${mres.shortLabel || mres.tranche} (Showing ${rows.length} matching tranches). Full-sample banner and rule exports are suppressed.`;
  return {
    ...evidenceState,
    state: "mismatch",
    mismatchCode: "filter_hides_evidence",
    visibleCount: rows.length,
    expectedCount: 1,
    reason,
    verifiedHref: buildMethodologyEvidenceHref(mres, "tranches"),
  };
}

/**
 * Look up the published credit_support_v1 result independent of Stress Radar alert thresholds.
 */
export function findPublishedCreditSupportResult(stressRadar) {
  if (!stressRadar) return null;
  const pubResults = Array.isArray(stressRadar.methodologyResults) ? stressRadar.methodologyResults : [];
  const direct = pubResults.find((r) => r && r.ruleId === "credit_support_v1");
  if (direct) return direct;
  const heldList = Array.isArray(stressRadar.heldMetrics) ? stressRadar.heldMetrics : [];
  return heldList.find((h) => h && h.ruleId === "credit_support_v1") || null;
}

/**
 * Look up a single deal's reviewed credit_support_v1 record by dealId.
 */
export function findCreditSupportRecord(stressRadar, dealId) {
  const cleanId = String(dealId || "").trim();
  if (!cleanId) return null;
  const res = findPublishedCreditSupportResult(stressRadar);
  if (!res || res.status !== "ok" || !Array.isArray(res.records)) return null;
  return res.records.find((r) => r && r.dealId === cleanId) || null;
}

/**
 * Verify URL-requested credit_support_v1 parameters (rule, ids/deal, ver, cutoff, snap)
 * against the published calculation. Compares EVERY requested value against the returned
 * result; if an exact historical vintage or scope is unavailable, returns state="mismatch"
 * so exports are withheld, current context is clearly labeled, and "Open current calculation"
 * is offered.
 */
export function verifyCreditSupportEvidenceState({
  stressRadar = null,
  deals = [],
  requestedIds = [],
  requestedDealId = "",
  requestedVersion = "",
  requestedCutoff = "",
  requestedSnapshot = "",
} = {}) {
  const mres = findPublishedCreditSupportResult(stressRadar);
  if (!mres) {
    return {
      state: "held",
      ruleId: "credit_support_v1",
      mismatchCode: "rule_unavailable",
      vintageStatus: "",
      reason: "No published credit_support_v1 calculation is available.",
      result: null,
      verifiedHref: "#exposure?mode=credit",
    };
  }
  if (mres.status === "held") {
    return {
      state: "held",
      ruleId: "credit_support_v1",
      mismatchCode: mres.holdCode || "rule_held",
      vintageStatus: "",
      reason: mres.holdReason || "credit_support_v1 is currently held pending verification.",
      result: null,
      verifiedHref: "#exposure?mode=credit",
    };
  }

  let validRes;
  try {
    validRes = validateMethodologyResult(mres);
  } catch (err) {
    return {
      state: "held",
      ruleId: "credit_support_v1",
      mismatchCode: "invalid_published_result",
      vintageStatus: "",
      reason: `Published credit_support_v1 result failed validation (${err.message}).`,
      result: null,
      verifiedHref: "#exposure?mode=credit",
    };
  }

  const scopedSet = new Set(validRes.scopedDealIds || []);
  const cleanDeal = String(requestedDealId || "").trim();
  const reqIds = Array.isArray(requestedIds)
    ? requestedIds.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
  const cleanVer = String(requestedVersion || "").trim();
  const cleanCutoff = String(requestedCutoff || "").trim();
  const cleanSnap = String(requestedSnapshot || "").trim();

  // Build exact recovery href preserving valid single-deal or pair_ab scope if requested
  const isPairAB =
    reqIds.length === 2 &&
    reqIds.includes("deal-2026-11-04-wulf-anthropic-google-backstop") &&
    reqIds.includes("deal-2026-10-23-wulf-revolver-upsize-400m");
  const recoveryScope = cleanDeal && scopedSet.has(cleanDeal) ? cleanDeal : isPairAB ? "pair_ab" : "";
  const verifiedHref = buildMethodologyEvidenceHref(validRes, recoveryScope);

  // Confirm all expected scoped deals exist in live Credit Tape
  const tapeIds = new Set((Array.isArray(deals) ? deals : []).map((d) => d && d.id).filter(Boolean));
  const missingInTape = (validRes.scopedDealIds || []).filter((id) => !tapeIds.has(id));
  if (missingInTape.length) {
    return {
      state: "mismatch",
      ruleId: "credit_support_v1",
      mismatchCode: "missing_source_row",
      vintageStatus: "",
      reason: `Cannot verify credit_support_v1: missing source row(s) in Credit Tape (${missingInTape.join(", ")}).`,
      result: validRes,
      verifiedHref: "#exposure?mode=credit",
    };
  }

  const mismatches = [];
  let mismatchCode = "";

  if (cleanDeal && !scopedSet.has(cleanDeal)) {
    mismatchCode = mismatchCode || "invalid_deal_scope";
    mismatches.push(`deal=${cleanDeal} is outside the 3 reviewed credit_support_v1 transactions`);
  }
  if (reqIds.length) {
    const reqSet = new Set(reqIds);
    if (reqSet.size !== reqIds.length) {
      mismatchCode = mismatchCode || "duplicate_requested_id";
      mismatches.push("duplicate deal IDs requested");
    }
    const unknownIds = [...reqSet].filter((id) => !scopedSet.has(id));
    if (unknownIds.length) {
      mismatchCode = mismatchCode || "invalid_deal_scope";
      mismatches.push(`unscoped deal ID(s): ${unknownIds.join(", ")}`);
    }
  }
  if (cleanVer && cleanVer !== String(validRes.ruleVersion || "1.0.0")) {
    mismatchCode = mismatchCode || "stale_version";
    mismatches.push(`ver=${cleanVer} (published: ${validRes.ruleVersion})`);
  }
  if (cleanCutoff && cleanCutoff !== String(validRes.cutoffDate || "")) {
    mismatchCode = mismatchCode || "stale_cutoff";
    mismatches.push(`cutoff=${cleanCutoff} (published: ${validRes.cutoffDate})`);
  }
  if (cleanSnap && cleanSnap !== String(validRes.snapshot || "")) {
    mismatchCode = mismatchCode || "stale_snapshot";
    mismatches.push(`snap=${cleanSnap} (published: ${validRes.snapshot})`);
  }

  if (mismatches.length) {
    return {
      state: "mismatch",
      ruleId: "credit_support_v1",
      mismatchCode,
      vintageStatus: "",
      reason: `Requested credit_support_v1 vintage (${mismatches.join("; ")}) does not match the published calculation (v${validRes.ruleVersion}, cutoff ${validRes.cutoffDate}, snapshot ${validRes.snapshot}). An exact historical archive for that vintage is not published here; exports for this view are withheld.`,
      requested: {
        deal: cleanDeal,
        ids: reqIds,
        ver: cleanVer,
        cutoff: cleanCutoff,
        snap: cleanSnap,
      },
      result: validRes,
      verifiedHref,
    };
  }

  const vintageStatus = cleanVer && cleanCutoff && cleanSnap ? "exact_vintage" : "current_evidence";
  return {
    state: "verified",
    ruleId: "credit_support_v1",
    mismatchCode: "",
    vintageStatus,
    reason: "",
    result: validRes,
    verifiedHref,
    expectedIds: reqIds.length ? reqIds : cleanDeal ? [cleanDeal] : [...(validRes.scopedDealIds || [])],
  };
}

function renderCreditSupportSurface(result, surface, dealId = "") {
  const recs = Array.isArray(result.records) ? result.records : [];
  const cleanId = String(dealId || "").trim();
  if (cleanId) {
    const rec = recs.find((r) => r && r.dealId === cleanId);
    if (!rec) throw new Error(`Unknown dealId '${cleanId}' in credit_support_v1.`);
    if (surface === "short_label" || surface === "search") return String(rec.shortLabel || "");
    if (surface === "detail_actual") return String(rec.actualEvidenceSummary || "");
    if (surface === "evidence_href") return buildMethodologyEvidenceHref(result, cleanId);
    if (surface === "export_json") return JSON.stringify(buildMethodologyExportObject(result, cleanId), null, 2);
    throw new Error(`Unknown credit_support_v1 deal surface: ${String(surface)}`);
  }
  if (surface === "pair_ab") return String((result.pairSummaryAB && result.pairSummaryAB.summary) || "");
  if (surface === "evidence_href") return buildMethodologyEvidenceHref(result);
  if (surface === "export_json") return JSON.stringify(buildMethodologyExportObject(result), null, 2);
  throw new Error(`Unknown credit_support_v1 surface: ${String(surface)}`);
}

/**
 * Validate that a single consumer's rendered snippet (search, Credit Tape, Stress Radar,
 * summary, or export) respects credit_support_v1 legal scope boundaries.
 * Fails that consumer even when the underlying full record is valid.
 */
export function validateCreditSupportConsumerText(result, dealId, consumerName, text) {
  validateMethodologyResult(result);
  const cleanId = String(dealId || "").trim();
  const rec = (result.records || []).find((r) => r && r.dealId === cleanId);
  if (!rec) {
    throw new Error(`[credit_support_v1] Unknown dealId '${cleanId}' for consumer '${consumerName}'.`);
  }
  const s = String(text || "").trim();
  if (!s) {
    throw new Error(`[credit_support_v1] Empty output on consumer '${consumerName}' for '${cleanId}'.`);
  }
  if (cleanId === "deal-2026-10-23-wulf-revolver-upsize-400m") {
    if (/\b(?:google|alphabet)\b/i.test(s)) {
      throw new Error(
        `[credit_support_v1] Consumer '${consumerName}' violated legal scope isolation for '${cleanId}': Google/Alphabet lease support MUST NEVER appear on TeraWulf's $400M corporate revolver (text: ${JSON.stringify(s)}).`
      );
    }
    if (/\$?650\s*M\b/i.test(s)) {
      throw new Error(
        `[credit_support_v1] Consumer '${consumerName}' double-counted prior $250M + amended $400M revolver commitments ($650M).`
      );
    }
  } else if (cleanId === "deal-2026-11-04-wulf-anthropic-google-backstop") {
    if (/\bunconditional\s+google\s+guarantee\b/i.test(s) || /\bgoogle\s+guarantees?\s+(?:the\s+)?\$?5\.25b/i.test(s)) {
      throw new Error(
        `[credit_support_v1] Consumer '${consumerName}' overstated Hawesville lease support as an unconditional debt guarantee (${JSON.stringify(s)}).`
      );
    }
  } else if (cleanId === "deal-2026-11-30-corz-bridge-ddtl") {
    if (/\bcapped\s+at\s+\$?1\.125/i.test(s) || /\bhard\s+cap\s+of\s+\$?1\.125/i.test(s)) {
      throw new Error(
        `[credit_support_v1] Consumer '${consumerName}' falsely inferred a hard guarantee cap from CORZ's $1.125B drawn balance (${JSON.stringify(s)}).`
      );
    }
  }
  return true;
}
