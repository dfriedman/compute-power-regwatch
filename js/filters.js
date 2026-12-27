/**
 * Pure filtering, search, landing-page, primary-document, and market-vs-agency helpers
 * backed by data/schema.json.
 */

export function isLandingPageUrl(url, schema) {
  if (typeof url !== "string" || !url) return false;
  try {
    const parsed = new URL(url);
    const path = parsed.pathname || "";
    if (path === "" || path === "/") return true;
    const patterns = (schema && schema.landingPagePatterns) || [];
    return patterns.some((pat) => {
      const re = new RegExp(pat, "i");
      return re.test(url) || re.test(path);
    });
  } catch {
    return false;
  }
}

export function isPrimaryDomain(url, schema) {
  if (typeof url !== "string" || !url.startsWith("https://")) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    const domains = (schema && schema.primaryDomains) || [];
    return domains.some((dom) => {
      const d = dom.toLowerCase();
      return host === d || host.endsWith(`.${d}`);
    });
  } catch {
    return false;
  }
}

/**
 * Direct primary document URL: official regulator/exchange domain AND not a generic landing page.
 */
export function isPrimaryDocumentUrl(url, schema) {
  return isPrimaryDomain(url, schema) && !isLandingPageUrl(url, schema);
}

export function matchesSearch(haystackParts, query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return true;
  const combined = haystackParts.filter(Boolean).join(" ").toLowerCase();
  return q.split(/\s+/).every((token) => combined.includes(token));
}

export function matchesRegion(record, filterRegions) {
  if (!filterRegions || filterRegions === "all") return true;
  const recRegion = String((record && record.region) || "US").toUpperCase();
  if (Array.isArray(filterRegions)) {
    if (!filterRegions.length) return true;
    return filterRegions.some((r) => String(r).toUpperCase() === recRegion);
  }
  return recRegion === String(filterRegions).toUpperCase();
}

/**
 * Pure market-scope matcher supporting:
 * - Multi-valued `record.markets` arrays (research.json, exposureMatrix)
 * - Regulatory `record.sector` ("compute" | "power") + `record.crossMarket` boolean
 * - Fallback `docketsById` inheritance when a deadline/record lacks explicit `crossMarket`
 * Option 2A: `includeBridge = true` includes cross-market Bridge items inside both hubs;
 * toggling `Direct only` passes `includeBridge = false`.
 */
export function matchesMarket(record, market, { includeBridge = true, bridgeOnly = false, docketsById = null } = {}) {
  if (!record || typeof record !== "object") return false;
  const linkedDocket = record.docketId && docketsById && typeof docketsById.get === "function"
    ? docketsById.get(record.docketId)
    : null;
  const hasExplicitCm = typeof record.crossMarket === "boolean";
  const isCrossMarket = hasExplicitCm
    ? record.crossMarket
    : Boolean(
        (linkedDocket && linkedDocket.crossMarket === true) ||
          (Array.isArray(record.markets) && record.markets.includes("compute") && record.markets.includes("power"))
      );

  if (bridgeOnly) {
    return isCrossMarket;
  }
  if (!market || market === "all") return true;
  const m = String(market).toLowerCase();

  if (Array.isArray(record.markets) && record.markets.length) {
    if (includeBridge) {
      return record.markets.includes(m);
    }
    return record.markets.length === 1 && record.markets[0] === m;
  }

  const direct = String(record.sector || "").toLowerCase() === m;
  if (direct) return true;
  // Asymmetric Bridge rule: Compute Markets includes cross-market Power Bridge items (ERCOT, Dominion, PJM)
  // because grid tariffs & queues directly affect GPU clusters; Power Markets stays clean of pure Compute
  // filings (e.g., BIS semiconductor export controls, NYMEX GPU futures).
  return Boolean(m === "compute" && includeBridge && isCrossMarket);
}

/**
 * Maps Credit Tape deals & BDC positions to "compute" vs "power" market lenses.
 * Powered-shell / AI-HPC / DC REIT instruments are Bridge (match both when includeBridge=true).
 */
export function matchesCreditMarket(item, market, { includeBridge = true } = {}) {
  if (!market || market === "all") return true;
  if (!item || typeof item !== "object") return false;
  const m = String(market).toLowerCase();
  const isComputeDirect =
    item.issuerCategory === "Neocloud" ||
    item.collateralType === "GPU Hardware" ||
    item.tier === "gpu_spv" ||
    item.tier === "private_neocloud_fixed" ||
    item.tier === "unsecured_parent_bond";
  if (m === "compute") {
    return isComputeDirect || includeBridge;
  }
  if (m === "power") {
    // Pure GPU / Neocloud corporate instruments are Compute-only; powered-shell / DC real estate / hyperscaler deals are Bridge
    return !isComputeDirect;
  }
  return true;
}

/**
 * Parses a human-readable threshold string (e.g. "25 MW+", ">=500 kW", ">=10 MVA", "100 MW+")
 * into an approximate numeric MW value for sorting; non-numeric strings sort to the end.
 */
export function parseThresholdMw(raw) {
  const s = String(raw || "");
  const kwMatch = s.match(/(\d+(?:[.,]\d+)?)\s*kW\b/i);
  if (kwMatch) return parseFloat(kwMatch[1].replace(/,/g, "")) / 1000;
  const mwMatch = s.match(/(\d+(?:[.,]\d+)?)\s*(?:MW|MVA)\b/i);
  if (mwMatch) return parseFloat(mwMatch[1].replace(/,/g, ""));
  return Number.POSITIVE_INFINITY;
}

/**
 * Classifies statusCategory into "in_force" (adopted, compliance, appeal) vs "pending" (pending, exploratory).
 * Note: "appeal" (e.g., AEP Ohio Schedule DCT) is in-force while under judicial appeal.
 */
export function isInForceStatus(statusCategory) {
  const c = String(statusCategory || "").toLowerCase();
  return c === "adopted" || c === "compliance" || c === "appeal";
}

export function matchesRecencyDays(isoDate, daysFilter) {
  const n = Number(daysFilter);
  if (!n || Number.isNaN(n) || n <= 0) return true;
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(isoDate)) return false;
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const diffDays = Math.round((today - target) / 86400000);
  return diffDays >= 0 && diffDays <= n;
}

/**
 * Supports both issuing-agency filtering (e.g. "PJM", "FERC") and affected-market groups
 * (e.g. "market:pjm" returns PJM + FERC/state proceedings affecting PJM).
 */
export function matchesAgencyOrMarket(record, filterAgency) {
  if (!filterAgency || filterAgency === "all") return true;
  const agency = record.agency || "";
  const jur = (record.jurisdiction || "").toLowerCase();
  const tags = Array.isArray(record.tags) ? record.tags.map((t) => String(t).toLowerCase()) : [];
  const hay = `${record.title || ""} ${record.docketId || ""} ${jur} ${tags.join(" ")}`.toLowerCase();

  if (filterAgency === "market:uk") {
    return (
      ["Ofgem", "NESO", "DESNZ", "DSIT", "FCA"].includes(agency) ||
      String(record.region || "").toUpperCase() === "UK"
    );
  }
  if (filterAgency === "market:ca") {
    return (
      ["AESO", "IESO", "Ontario Energy", "Hydro-Québec", "BC Hydro", "BC Energy"].includes(agency) ||
      String(record.region || "").toUpperCase() === "CA"
    );
  }
  if (filterAgency === "market:eu") {
    return (
      [
        "EC DG Energy",
        "ENTSO-E",
        "ACER",
        "CRU",
        "EirGrid",
        "ACM",
        "TenneT",
        "DE Federal Law",
        "BNetzA",
        "Statnett",
        "Svenska kraftnät",
        "Fingrid",
        "ESMA",
      ].includes(agency) ||
      String(record.region || "").toUpperCase() === "EU"
    );
  }
  if (filterAgency === "market:au") {
    return (
      ["AEMC", "AEMO", "NSW Energy", "ASIC"].includes(agency) ||
      String(record.region || "").toUpperCase() === "AU"
    );
  }
  if (filterAgency === "market:apac") {
    return (
      ["EMA", "IMDA", "ST Malaysia", "METI", "OCCTO"].includes(agency) ||
      String(record.region || "").toUpperCase() === "APAC"
    );
  }
  if (filterAgency === "market:pjm") {
    return agency === "PJM" || jur.includes("pjm") || tags.includes("pjm") || (agency === "Other" && /\bpjm\b/i.test(hay));
  }
  if (filterAgency === "market:ercot") {
    return (
      agency === "ERCOT" ||
      agency === "ERCOT/PUCT" ||
      agency === "PUCT" ||
      agency === "TX Gov / TCEQ" ||
      jur.includes("ercot") ||
      jur.includes("texas") ||
      tags.includes("ercot") ||
      tags.includes("puct") ||
      (agency === "Other" && /\bercot\b|\bpuct\b|texas\s+puc/i.test(hay))
    );
  }
  if (filterAgency === "market:ferc-nerc") {
    return (
      agency === "FERC" ||
      agency === "NERC" ||
      agency === "DOE" ||
      agency === "EIA" ||
      agency === "NRC" ||
      agency === "EPA" ||
      agency === "USDM" ||
      agency === "BPA" ||
      (agency === "Other" && /\bferc\b|\bnerc\b|\beia\b|\bnrc\b|\bepa\b/i.test(hay))
    );
  }
  if (filterAgency === "market:state-pucs") {
    return [
      "VA SCC",
      "PUCO",
      "GA PSC",
      "PA PUC",
      "IURC",
      "LPSC",
      "CPUC",
      "ACC",
      "OPUC",
      "PSCW",
      "PUCN",
      "MPSC",
      "WUTC",
      "NCUC",
      "NDPSC",
      "ICC",
      "IUC",
      "NY PSC",
      "UPSC",
      "PSCSC",
    ].includes(agency);
  }
  if (filterAgency.includes(",")) {
    const allowed = filterAgency.split(",").map((s) => s.trim());
    return allowed.includes(agency);
  }
  if (agency === filterAgency) return true;
  // Secondary news items carry agency="Other"; match them when filtering by an agency explicitly named in their metadata/title
  if (agency === "Other") {
    const fLow = filterAgency.toLowerCase();
    if (fLow === "ercot") {
      return /\bercot\b|batch[\s-]zero/i.test(hay) || (record.docketId || "").includes("ercot");
    }
    if (fLow === "puct") {
      return /\bpuct\b|texas\s+puc/i.test(hay) || (record.docketId || "").includes("puct");
    }
    if (fLow.length >= 3 && /^[a-z0-9-]+$/.test(fLow)) {
      return new RegExp(`\\b${fLow.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(hay);
    }
  }
  return false;
}

function passesMonitorMarketFilter(record, filters, docketsById = null) {
  if (filters.sector === "bridge") {
    return matchesMarket(record, "all", { bridgeOnly: true, docketsById });
  }
  if (filters.sector === "compute" || filters.sector === "power") {
    return matchesMarket(record, filters.sector, { includeBridge: false, docketsById });
  }
  if (filters.sector === "all" && filters.marketScopeOverride === "all") {
    return true;
  }
  if (filters.market && filters.market !== "all") {
    return matchesMarket(record, filters.market, {
      includeBridge: !filters.directOnly,
      docketsById,
    });
  }
  return true;
}

export function filterEvents(events, docketsById, filters, schema) {
  return events.filter((ev) => {
    if (filters.onlyNew && filters.lastVisitIso && (!ev.firstSeen || ev.firstSeen <= filters.lastVisitIso)) {
      return false;
    }
    if (!matchesRegion(ev, filters.regions !== undefined ? filters.regions : filters.region)) return false;
    if (filters.days && filters.days !== "all" && !matchesRecencyDays(ev.publishedDate, filters.days)) return false;
    if (filters.primaryOnly && !isPrimaryDocumentUrl(ev.sourceUrl, schema)) return false;
    if (!passesMonitorMarketFilter(ev, filters, docketsById)) return false;
    if (!matchesAgencyOrMarket(ev, filters.agency)) return false;
    if (filters.impact !== "all" && ev.impact !== filters.impact) return false;

    const docket = ev.docketId ? docketsById.get(ev.docketId) : null;
    return matchesSearch(
      [
        ev.id,
        ev.title,
        ev.summary,
        ev.whyItMatters,
        ev.agency,
        ev.jurisdiction,
        ev.eventType,
        ev.sourceName,
        ev.documentId,
        ...(ev.keyTakeaways || []),
        ...(ev.tags || []),
        docket ? docket.docketNumber : "",
        docket ? docket.title : "",
      ],
      filters.query
    );
  });
}

export function filterDockets(dockets, filters, schema) {
  return dockets.filter((d) => {
    if (!matchesRegion(d, filters.regions !== undefined ? filters.regions : filters.region)) return false;
    if (filters.primaryOnly && !isPrimaryDocumentUrl(d.primaryUrl, schema)) return false;
    if (!passesMonitorMarketFilter(d, filters, null)) return false;
    if (!matchesAgencyOrMarket(d, filters.agency)) return false;
    if (filters.impact !== "all" && d.significance !== filters.impact) return false;

    return matchesSearch(
      [
        d.id,
        d.title,
        d.docketNumber,
        d.documentId,
        d.summary,
        d.crossMarketNote,
        d.agency,
        d.jurisdiction,
        d.status,
        ...(d.tags || []),
      ],
      filters.query
    );
  });
}

export function filterDeadlines(deadlines, filters, schema, docketsById = null) {
  return deadlines.filter((dl) => {
    if (filters.onlyNew && filters.lastVisitIso && (!dl.firstSeen || dl.firstSeen <= filters.lastVisitIso)) {
      return false;
    }
    if (!matchesRegion(dl, filters.regions !== undefined ? filters.regions : filters.region)) return false;
    if (filters.primaryOnly && !isPrimaryDocumentUrl(dl.sourceUrl, schema)) return false;
    if (!passesMonitorMarketFilter(dl, filters, docketsById)) return false;
    if (!matchesAgencyOrMarket(dl, filters.agency)) return false;

    return matchesSearch([dl.title, dl.agency, dl.deadlineType, dl.notes, dl.date, dl.documentId], filters.query);
  });
}

/**
 * Extract up to `maxChips` concise, high-signal metric chips (dollar figures, MW/GW thresholds,
 * spreads/rates/terms, or dates) from an event or docket so readers can scan dense filings in 3 seconds.
 * Prefers explicit `item.keyFigures` when present.
 */
export function extractKeyFigures(item, maxChips = 3) {
  if (!item || typeof item !== "object") return [];
  if (Array.isArray(item.keyFigures) && item.keyFigures.length) {
    const clean = [];
    const seen = new Set();
    for (const raw of item.keyFigures) {
      const s = String(raw || "").replace(/\s+/g, " ").trim();
      if (!s || s.length > 36) continue;
      const k = s.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      clean.push(s);
      if (clean.length >= maxChips) break;
    }
    if (clean.length) return clean;
  }

  const blob = [item.title, item.whyItMatters, item.summary].filter(Boolean).join(" ");
  if (!blob) return [];

  const patterns = [
    // 1. Dollar / currency figures & per-MW/MVA/kWh unit rates
    /(?:[$£€]\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:B|M|k|T|billion|million))?(?:\s?\/\s?(?:MW-day|MW|MVA|kWh|GPU-hr|kW-month))?)/gi,
    // 2. Power capacity / load thresholds (MW, GW, MVA, TWh)
    /(?:(?:>=|≥|>|<=|≤)?\s?\d[\d,]*(?:\.\d+)?\s?(?:GW|MW|MVA|TWh)\+?)/g,
    // 3. Spreads & key contract terms / percentage floors
    /\b(?:SOFR|EURIBOR)\s*\+\s*\d+(?:\.\d+)?(?:\s?(?:bps|%))?\b/gi,
    /\b\d+(?:\.\d+)?\s?%(?:\s?(?:min(?:imum)?|floor|demand|exempt|collateral|renewable|forfeit(?:able)?))?\b/gi,
    /\b\d{1,2}-(?:yr|year)\s+(?:term|min(?:imum)?|contract|ESA|lease|notes|ramp)\b/gi,
    // 4. Fallback: explicit Month Day(, Year) date
    /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{1,2}(?:,\s*20\d{2})?\b/g,
  ];

  const chips = [];
  const seenNorm = new Set();
  for (const pat of patterns) {
    const matches = blob.match(pat) || [];
    for (let m of matches) {
      m = m.replace(/\s+/g, " ").trim();
      if (m.length < 3 || m.length > 30) continue;
      // Normalize phrasing like "$16 billion" -> "$16B" for chip compactness
      m = m
        .replace(/\bbillion\b/gi, "B")
        .replace(/\bmillion\b/gi, "M")
        .replace(/([$£€])\s+(\d)/g, "$1$2")
        .replace(/(\d)\s+([BM])\b/g, "$1$2");
      const norm = m.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!norm || seenNorm.has(norm)) continue;
      // Avoid near-duplicates like "$50k" vs "$50k/MW"
      if (Array.from(seenNorm).some((prev) => prev.includes(norm) || norm.includes(prev))) continue;
      seenNorm.add(norm);
      chips.push(m);
      if (chips.length >= maxChips) return chips;
    }
  }
  return chips;
}

/**
 * Return the first crisp sentence (capped cleanly on word boundaries) for compact card leads.
 */
export function extractCompactLead(text, maxChars = 155) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  // Split at first sentence boundary (. ! ?) followed by space + uppercase or end
  const m = clean.match(/^(.{25,}?[.!?])(?:\s+[A-Z0-9($]|$)/);
  const firstSent = m ? m[1] : clean;
  if (firstSent.length <= maxChars) return firstSent;
  const clipped = firstSent.slice(0, maxChars - 1).replace(/\s+\S*$/, "").replace(/[,;:\-]+$/, "");
  return `${clipped || firstSent.slice(0, maxChars - 1)}…`;
}
