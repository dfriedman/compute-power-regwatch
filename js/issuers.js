/**
 * Compute & Power RegWatch — Shared Canonical Issuer & Ticker Index (Phase 1 · P1.3).
 *
 * Single source of truth for resolving issuer names, tickers, and verified financing
 * vehicles consistently across The Wire, Proceedings, Deadlines, Stress Radar,
 * Credit Tape, BDC Tape, Insurer Schedule D, Issuer Comps, and Research.
 *
 * Guardrails:
 * - Tickers match strictly as whole tokens (never substrings inside longer words).
 * - Vehicle-specific queries (e.g. "CRWV CCAC IV" or "CCAC IV") retain their narrow scope.
 * - Legal relationships (obligor / borrower / tenant / sponsor / guarantor) stay distinct;
 *   a shared canonical group identifier NEVER implies a parent guarantee or recourse.
 * - Zero external dependencies; pure vanilla ES module.
 */

export const ISSUER_REGISTRY = [
  {
    id: "coreweave",
    name: "CoreWeave",
    tickers: ["CRWV"],
    aliases: ["CoreWeave", "CoreWeave, Inc.", "CoreWeave Inc."],
    vehicles: [
      "CoreWeave Compute Acquisition",
      "CoreWeave Financing",
      "CCAC II",
      "CCAC IV",
      "DDTL IV-V",
      "DDTL V-V",
      "DDTL V LLC",
      "DDTL_V_450",
      "DDTL_VV_550",
      "DDTL 4.5",
      "DDTL 5.5",
      "CRWV_UNSEC_2032",
    ],
  },
  {
    id: "applied_digital",
    name: "Applied Digital",
    tickers: ["APLD"],
    aliases: ["Applied Digital", "Applied Digital Corp.", "Applied Digital Corporation"],
    vehicles: ["APLD ComputeCo", "APLD Compute", "APLD Intermediate HoldCo", "APLD_FIXED_2031"],
  },
  {
    id: "terawulf",
    name: "TeraWulf",
    tickers: ["WULF"],
    aliases: ["TeraWulf", "TeraWulf Inc."],
    vehicles: ["Raylan Finance", "Raylan Data", "Lake Mariner"],
  },
  {
    id: "core_scientific",
    name: "Core Scientific",
    tickers: ["CORZ"],
    aliases: ["Core Scientific", "Core Scientific, Inc."],
    vehicles: ["Core Scientific Finance"],
  },
  {
    id: "galaxy_digital",
    name: "Galaxy Digital",
    tickers: ["GLXY"],
    aliases: ["Galaxy Digital", "Galaxy Digital Inc."],
    vehicles: ["Helios Data Centers", "Helios II"],
  },
  {
    id: "hut_8",
    name: "Hut 8",
    tickers: ["HUT"],
    aliases: ["Hut 8", "Hut 8 Corp.", "Hut8"],
    vehicles: ["Hut 8 DC", "HUT8_DC_2042", "Beacon Point DC"],
  },
  {
    id: "iren",
    name: "IREN",
    tickers: ["IREN"],
    aliases: ["IREN", "IREN Ltd", "IREN Limited", "Iris Energy"],
    vehicles: ["IE US Hardware"],
  },
  {
    id: "cipher",
    name: "Cipher Digital",
    tickers: ["CIFR"],
    aliases: ["Cipher Digital", "Cipher Digital Inc.", "Cipher Mining"],
    vehicles: ["Black Pearl Compute", "Stingray Compute"],
  },
  {
    id: "equinix",
    name: "Equinix",
    tickers: ["EQIX"],
    aliases: ["Equinix", "Equinix, Inc."],
    vehicles: ["Equinix Europe", "xScale"],
  },
  {
    id: "digital_realty",
    name: "Digital Realty",
    tickers: ["DLR"],
    aliases: ["Digital Realty", "Digital Realty Trust", "Digital Realty Trust, Inc."],
    vehicles: ["Digital Euro Finco"],
  },
  {
    id: "iron_mountain",
    name: "Iron Mountain",
    tickers: ["IRM"],
    aliases: ["Iron Mountain", "Iron Mountain Incorporated"],
    vehicles: ["Iron Mountain Information Management", "IMIM", "Data Centers Virginia 3", "Data Centers Virginia 9"],
  },
  {
    id: "nebius",
    name: "Nebius",
    tickers: ["NBIS"],
    aliases: ["Nebius", "Nebius Group", "Nebius Group N.V."],
    vehicles: [],
  },
  {
    id: "oracle",
    name: "Oracle",
    tickers: ["ORCL"],
    aliases: ["Oracle", "Oracle Corp.", "Oracle Corporation"],
    vehicles: [],
  },
  {
    id: "microsoft",
    name: "Microsoft",
    tickers: ["MSFT"],
    aliases: ["Microsoft", "Microsoft Corporation"],
    vehicles: [],
  },
  {
    id: "alphabet",
    name: "Google / Alphabet",
    tickers: ["GOOGL", "GOOG"],
    aliases: ["Alphabet", "Google", "Google LLC"],
    vehicles: [],
  },
  {
    id: "meta",
    name: "Meta",
    tickers: ["META"],
    aliases: ["Meta Platforms", "Meta Platforms, Inc.", "Meta"],
    vehicles: ["Beignet Investor", "Beignet"],
  },
  {
    id: "amazon",
    name: "Amazon / AWS",
    tickers: ["AMZN"],
    aliases: ["Amazon", "Amazon.com", "AWS", "Amazon Web Services"],
    vehicles: [],
  },
  {
    id: "nvidia",
    name: "NVIDIA",
    tickers: ["NVDA"],
    aliases: ["NVIDIA", "Nvidia Corporation"],
    vehicles: [],
  },
  {
    id: "vantage",
    name: "Vantage Data Centers",
    tickers: [],
    aliases: ["Vantage", "Vantage Data Centers"],
    vehicles: ["Retained Vantage", "VDC Wisco", "VANTAGE_HOLDCO_950", "VANTAGE_OPCO_250"],
  },
  {
    id: "qts",
    name: "QTS",
    tickers: [],
    aliases: ["QTS", "QTS Realty", "QTS Realty Trust"],
    vehicles: ["QTS Thunder", "QTS Fayetteville", "QTS Richmond", "QTS Project Ram", "QTS Cedar Rapids"],
  },
  {
    id: "cyrusone",
    name: "CyrusOne",
    tickers: [],
    aliases: ["CyrusOne", "CyrusOne Holdco"],
    vehicles: ["CYRUSONE_HOLDCO_400", "CYRUSONE_WAREHOUSE_295"],
  },
  {
    id: "edgeconnex",
    name: "EdgeConneX",
    tickers: [],
    aliases: ["EdgeConneX"],
    vehicles: ["EDGECONNEX_MCN_600"],
  },
  {
    id: "crusoe",
    name: "Crusoe",
    tickers: [],
    aliases: ["Crusoe", "Crusoe Energy", "Crusoe Energy Systems"],
    vehicles: ["CRUSOE_T2", "CRUSOE_T3"],
  },
  {
    id: "switch",
    name: "Switch",
    tickers: [],
    aliases: ["Switch", "Switch, Ltd."],
    vehicles: [],
  },
  {
    id: "compass",
    name: "Compass Datacenters",
    tickers: [],
    aliases: ["Compass Datacenters"],
    vehicles: ["CMDC_25-1", "CMDC_25-2"],
  },
  {
    id: "tierpoint",
    name: "TierPoint",
    tickers: [],
    aliases: ["TierPoint"],
    vehicles: ["TPDC_23-2"],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    tickers: [],
    aliases: ["Anthropic", "Anthropic, PBC"],
    vehicles: [],
  },
  {
    id: "fluidstack",
    name: "Fluidstack",
    tickers: [],
    aliases: ["Fluidstack", "Fluidstack USA"],
    vehicles: [],
  },
  {
    id: "lambda",
    name: "Lambda",
    tickers: [],
    aliases: ["Lambda Compute", "Lambda Labs"],
    vehicles: ["Lambda Compute II"],
  },
];

// Vehicle abbreviation pairs so e.g. "CCAC IV" matches both "CCAC_IV" and "CoreWeave Compute Acquisition Co. IV"
const VEHICLE_SYNONYM_GROUPS = [
  ["ccac iv", "coreweave compute acquisition co iv", "coreweave compute acquisition company iv"],
  ["ccac ii", "coreweave compute acquisition co ii", "coreweave compute acquisition company ii"],
  ["ddtl 5 5", "ddtl v v", "ddtl vv 550", "ddtl 55"],
  ["ddtl 4 5", "ddtl iv v", "ddtl v 450"],
];

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Normalize text for token-safe matching: lowercase, collapse punctuation/underscores/hyphens to spaces.
 */
export function normalizeTokenText(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/[_\-–—/.,:;()\[\]{}'"`]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasWholePhrase(normText, normPhrase) {
  if (!normText || !normPhrase) return false;
  const re = new RegExp(`(?:^|\\s)${escapeRegExp(normPhrase)}(?:$|\\s)`);
  return re.test(normText);
}

// Precompile normalized match phrases per issuer for fast deterministic lookups
const COMPILED_ISSUERS = ISSUER_REGISTRY.map((entry) => {
  const tickerNorms = (entry.tickers || []).map((t) => normalizeTokenText(t)).filter(Boolean);
  const aliasNorms = (entry.aliases || []).map((a) => normalizeTokenText(a)).filter(Boolean);
  const vehicleNorms = (entry.vehicles || []).map((v) => normalizeTokenText(v)).filter(Boolean);
  // Sort query-consumable phrases longest-first so "Applied Digital Corp" consumes before "Applied Digital"
  const primaryPhrases = Array.from(new Set([...aliasNorms, ...tickerNorms])).sort((a, b) => b.length - a.length);
  const allRecordPhrases = Array.from(new Set([...aliasNorms, ...tickerNorms, ...vehicleNorms])).sort(
    (a, b) => b.length - a.length
  );
  return {
    ...entry,
    tickerNorms,
    aliasNorms,
    vehicleNorms,
    primaryPhrases,
    allRecordPhrases,
  };
});

export const ISSUERS_BY_ID = new Map(COMPILED_ISSUERS.map((e) => [e.id, e]));

/**
 * Resolve an issuer by canonical ID, ticker, or exact alias.
 */
export function getIssuerByKey(key) {
  const norm = normalizeTokenText(key);
  if (!norm) return null;
  if (ISSUERS_BY_ID.has(norm)) return ISSUERS_BY_ID.get(norm);
  for (const iss of COMPILED_ISSUERS) {
    if (iss.tickerNorms.includes(norm) || iss.aliasNorms.includes(norm)) return iss;
  }
  return null;
}

/**
 * Parse a user search query into canonical matched issuers plus any residual filter terms.
 *
 * Examples:
 * - "CRWV"           -> matchedIssuers: [coreweave], residualTokens: []
 * - "CoreWeave"      -> matchedIssuers: [coreweave], residualTokens: []
 * - "CRWV CCAC IV"   -> matchedIssuers: [coreweave], residualTokens: ["ccac", "iv"], isVehicleSpecific: true
 * - "CCAC IV"        -> matchedIssuers: [],          residualTokens: ["ccac", "iv"], isVehicleSpecific: true
 * - "PUR-2025-00058" -> matchedIssuers: [],          residualTokens: ["pur", "2025", "00058"]
 */
export function parseSearchQuery(rawQuery) {
  const raw = String(rawQuery || "").trim();
  const norm = normalizeTokenText(raw);
  if (!norm) {
    return {
      raw,
      norm: "",
      matchedIssuers: [],
      residualTokens: [],
      residualPhrase: "",
      isVehicleSpecific: false,
    };
  }

  let remaining = norm;
  const matchedIssuers = [];
  const seenIds = new Set();

  // Only consume explicit canonical names / tickers from the query (NOT financing vehicle tokens),
  // so vehicle-specific queries like "CCAC IV" stay strictly scoped to that vehicle.
  for (const iss of COMPILED_ISSUERS) {
    for (const phrase of iss.primaryPhrases) {
      if (!phrase) continue;
      // Avoid consuming overly generic single English words unless they are the whole query or paired with a ticker
      if ((phrase === "switch" || phrase === "meta" || phrase === "lambda") && remaining !== phrase) {
        continue;
      }
      if (hasWholePhrase(remaining, phrase)) {
        if (!seenIds.has(iss.id)) {
          seenIds.add(iss.id);
          matchedIssuers.push(iss);
        }
        const re = new RegExp(`(?:^|\\s)${escapeRegExp(phrase)}(?=$|\\s)`, "g");
        remaining = remaining.replace(re, " ").replace(/\s+/g, " ").trim();
        break;
      }
    }
  }

  const residualTokens = remaining ? remaining.split(" ").filter(Boolean) : [];
  const residualPhrase = remaining;
  const isVehicleSpecific =
    residualTokens.length > 0 &&
    (matchedIssuers.length > 0 ||
      VEHICLE_SYNONYM_GROUPS.some((grp) => grp.some((p) => hasWholePhrase(norm, p))));

  return {
    raw,
    norm,
    matchedIssuers,
    residualTokens,
    residualPhrase,
    isVehicleSpecific,
  };
}

/**
 * Determine if a normalized record text matches a given canonical issuer entry.
 * Tickers and short aliases match strictly as whole tokens; longer multi-word or distinctive
 * aliases/vehicles match as whole phrases.
 */
export function textMatchesIssuer(normText, issuerEntry) {
  if (!normText || !issuerEntry) return false;
  for (const phrase of issuerEntry.allRecordPhrases) {
    if (hasWholePhrase(normText, phrase)) return true;
  }
  return false;
}

/**
 * Check if residual tokens (e.g. ["ccac", "iv"] or ["100", "mw"]) match a record's raw & normalized text.
 */
function matchesResidualTerms(rawCombinedLower, normText, residualTokens, residualPhrase) {
  if (!residualTokens.length) return true;

  // Check verified vehicle synonym groups first (e.g. "ccac iv" <-> "coreweave compute acquisition co iv")
  if (residualPhrase) {
    for (const grp of VEHICLE_SYNONYM_GROUPS) {
      if (grp.some((syn) => residualPhrase === syn || hasWholePhrase(residualPhrase, syn))) {
        if (grp.some((syn) => hasWholePhrase(normText, syn))) {
          // Verify any tokens outside the matched synonym also match
          const matchedSyn = grp.find((syn) => residualPhrase === syn || hasWholePhrase(residualPhrase, syn));
          const leftover = residualPhrase
            .replace(new RegExp(`(?:^|\\s)${escapeRegExp(matchedSyn)}(?=$|\\s)`, "g"), " ")
            .trim();
          if (!leftover) return true;
          return leftover.split(/\s+/).every((tok) => normText.includes(tok) || rawCombinedLower.includes(tok));
        }
      }
    }
  }

  return residualTokens.every((tok) => {
    // Short 1-2 char tokens (like "iv", "ii", "v") match as whole tokens to avoid false hits inside ordinary words
    if (tok.length <= 2 && /^[a-z]+$/.test(tok)) {
      return hasWholePhrase(normText, tok);
    }
    return normText.includes(tok) || rawCombinedLower.includes(tok);
  });
}

/**
 * Canonical issuer-aware search matcher usable across every dataset on RegWatch.
 *
 * - `CRWV` and `CoreWeave` produce identical boolean results for any record referencing
 *   CoreWeave, CRWV, or a verified CoreWeave financing vehicle.
 * - `CRWV CCAC IV` matches only CoreWeave records that also match `CCAC IV`.
 * - `CCAC IV` matches only `CCAC IV` records (never broadening to all CoreWeave records).
 * - Non-issuer free text and docket IDs (e.g., `PUR-2025-00058`, `curtailment`) behave like
 *   normalized multi-term substring search.
 */
export function matchesCanonicalSearch(haystackParts, rawQuery, opts = {}) {
  const parsed = typeof rawQuery === "object" && rawQuery !== null && "norm" in rawQuery
    ? rawQuery
    : parseSearchQuery(rawQuery);
  if (!parsed.norm) return true;

  const rawCombinedLower = (Array.isArray(haystackParts) ? haystackParts : [haystackParts])
    .filter((x) => x !== null && x !== undefined && x !== "")
    .join(" ")
    .toLowerCase();
  if (!rawCombinedLower) return false;
  const normText = normalizeTokenText(rawCombinedLower);

  // If explicit canonical issuer(s) were detected in the query, require ALL matched issuers
  // (e.g. "GLXY CRWV" finds Galaxy Helios II leased to CoreWeave) plus all residual terms.
  if (parsed.matchedIssuers.length > 0) {
    const explicitIds = Array.isArray(opts.issuerIds) ? opts.issuerIds : null;
    for (const iss of parsed.matchedIssuers) {
      const hit =
        (explicitIds && explicitIds.includes(iss.id)) ||
        textMatchesIssuer(normText, iss);
      if (!hit) return false;
    }
    return matchesResidualTerms(rawCombinedLower, normText, parsed.residualTokens, parsed.residualPhrase);
  }

  // No canonical issuer in query: evaluate residual terms (preserving docket IDs, vehicle queries, free text)
  return matchesResidualTerms(rawCombinedLower, normText, parsed.residualTokens, parsed.residualPhrase);
}

/**
 * Return plausible issuer disambiguation choices when a query partially matches multiple issuers.
 */
export function getDisambiguationChoices(rawQuery, limit = 5) {
  const norm = normalizeTokenText(rawQuery);
  if (!norm || norm.length < 2) return [];
  const parsed = parseSearchQuery(rawQuery);
  if (parsed.matchedIssuers.length === 1 && !parsed.residualTokens.length) return [];
  const matches = [];
  for (const iss of COMPILED_ISSUERS) {
    const hit =
      iss.name.toLowerCase().includes(norm) ||
      iss.tickerNorms.some((t) => t.startsWith(norm)) ||
      iss.aliasNorms.some((a) => a.includes(norm));
    if (hit) matches.push(iss);
    if (matches.length >= limit) break;
  }
  return matches.length > 1 ? matches : [];
}

/**
 * Deduplicate an array of records by stable primary record ID while preserving order.
 */
export function dedupeRecordsById(records, keyFn = (r) => r && r.id) {
  if (!Array.isArray(records)) return [];
  const seen = new Set();
  const out = [];
  for (const r of records) {
    const k = keyFn(r);
    if (k === null || k === undefined || k === "") {
      out.push(r);
      continue;
    }
    const sk = String(k);
    if (seen.has(sk)) continue;
    seen.add(sk);
    out.push(r);
  }
  return out;
}

/**
 * Extract explicit legal entity and relationship role metadata without implying recourse.
 */
export function describeRecordEntityRole(record, datasetKind) {
  if (!record || typeof record !== "object") {
    return { legalEntity: "", role: "Record" };
  }
  if (datasetKind === "credit") {
    const obligor = record.issuer || record.ticker || "";
    const tenant = record.tenant_name || "";
    return {
      legalEntity: obligor,
      role: tenant ? `Issuer/Obligor · Tenant: ${tenant}` : "Issuer / Obligor",
      tenant: tenant || null,
      parentGuarantee: record.parent_guarantee || null,
    };
  }
  if (datasetKind === "bdc") {
    return {
      legalEntity: record.spv || record.borrower || "",
      role: record.tier === "unsecured_parent_bond" ? "Parent Unsecured Obligor" : "SPV / Facility Borrower",
      borrower: record.borrower || "",
    };
  }
  if (datasetKind === "insurers") {
    return {
      legalEntity: record.description || record.issuer || "",
      role: "Schedule D Obligor",
    };
  }
  if (datasetKind === "comps") {
    return {
      legalEntity: record.issuer || record.ticker || "",
      role: "Public Issuer (Consolidated)",
    };
  }
  return {
    legalEntity: record.issuer || record.title || "",
    role: "Referenced Entity",
  };
}

/**
 * Single source of truth for matching and classifying Credit Tape deals across
 * Global Search, Site-wide search strip, and the Credit Tape table (QA A1).
 *
 * Separates borrower-group transactions (ticker/issuer obligor) from tenant,
 * guarantor, or credit-backstop relationships, and excludes editorial cross-deal
 * comparison commentary (e.g. `contractTail.tailExposure`) so unrelated issuers
 * (like IREN's "325 bps tighter than DDTL 5.5") are never falsely matched.
 *
 * Returns `null` if no match, or `{ matched: true, role: "borrower" | "tenant" | "backstop" | "text", roleLabel: string, issuerName: string | null }`.
 */
export function classifyCreditDealMatch(deal, rawQuery) {
  if (!deal || typeof deal !== "object") return null;
  const parsed =
    typeof rawQuery === "object" && rawQuery !== null && "norm" in rawQuery
      ? rawQuery
      : parseSearchQuery(rawQuery);
  if (!parsed.norm) {
    return { matched: true, role: "all", roleLabel: "", issuerName: null };
  }

  // Structured non-editorial fields for residual/free-text checks
  const structuredFields = [
    deal.id,
    deal.ticker,
    deal.issuer,
    deal.issuerCategory,
    deal.instrumentType,
    deal.couponOrSpread,
    deal.collateralType,
    deal.collateralSummary,
    deal.creditBackstop,
    deal.tenant_name,
    deal.grid_region,
    deal.contractTail?.loanTermLabel,
    deal.contractTail?.recontractingTest,
    deal.contractTail?.cashTrapAndFloor,
    deal.contractTail?.parentRecourse,
    deal.summary,
    deal.formType,
    deal.accessionNumber,
  ];

  if (parsed.matchedIssuers.length > 0) {
    // 1. Check whether the deal's legal obligor / borrower group matches all requested canonical issuers
    const obligorFields = [deal.ticker, deal.issuer];
    const residualOnlyParsed = parsed.residualTokens.length
      ? { ...parsed, matchedIssuers: [] }
      : null;
    const residualPasses = !residualOnlyParsed || matchesCanonicalSearch(structuredFields, residualOnlyParsed);
    if (!residualPasses) return null;

    const issuersOnlyParsed = { ...parsed, residualTokens: [], residualPhrase: "" };
    if (matchesCanonicalSearch(obligorFields, issuersOnlyParsed)) {
      return {
        matched: true,
        role: "borrower",
        roleLabel: "Borrower / Obligor",
        issuerName: parsed.matchedIssuers[0].name,
      };
    }

    // 2. Check structured tenant relationship (e.g. GLXY Helios II leased to CoreWeave, IREN leased to Microsoft)
    if (deal.tenant_name && matchesCanonicalSearch([deal.tenant_name], issuersOnlyParsed)) {
      return {
        matched: true,
        role: "tenant",
        roleLabel: `Tenant: ${deal.tenant_name}`,
        issuerName: parsed.matchedIssuers[0].name,
      };
    }

    // 3. Check structured credit backstop / guarantor field (e.g. Google backstop on WULF/CIFR)
    if (deal.creditBackstop && matchesCanonicalSearch([deal.creditBackstop], issuersOnlyParsed)) {
      return {
        matched: true,
        role: "backstop",
        roleLabel: "Credit Backstop / Counterparty",
        issuerName: parsed.matchedIssuers[0].name,
      };
    }

    // 4. For multi-issuer queries like "GLXY CRWV", check if obligor + tenant/backstop together satisfy all matched issuers
    if (
      parsed.matchedIssuers.length > 1 &&
      matchesCanonicalSearch([deal.ticker, deal.issuer, deal.tenant_name, deal.creditBackstop], issuersOnlyParsed)
    ) {
      return {
        matched: true,
        role: "tenant",
        roleLabel: deal.tenant_name ? `Obligor + Tenant: ${deal.tenant_name}` : "Multi-Entity Counterparty",
        issuerName: parsed.matchedIssuers[0].name,
      };
    }

    return null;
  }

  // Free-text or non-issuer query (e.g. "144A", "SOFR", "ERCOT", "DDTL 5.5")
  if (matchesCanonicalSearch(structuredFields, parsed)) {
    return { matched: true, role: "text", roleLabel: "", issuerName: null };
  }
  return null;
}

