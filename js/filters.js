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
      ["EC DG Energy", "CRU", "ACM", "DE Federal Law", "BNetzA", "ESMA"].includes(agency) ||
      String(record.region || "").toUpperCase() === "EU"
    );
  }
  if (filterAgency === "market:au") {
    return (
      ["AEMC", "AEMO", "NSW Energy", "ASIC"].includes(agency) ||
      String(record.region || "").toUpperCase() === "AU"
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
      (agency === "Other" && /\bferc\b|\bnerc\b/i.test(hay))
    );
  }
  if (filterAgency === "market:state-pucs") {
    return ["VA SCC", "PUCO", "GA PSC", "PA PUC", "IURC", "LPSC", "CPUC", "ACC", "OPUC", "PSCW"].includes(agency);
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

export function filterEvents(events, docketsById, filters, schema) {
  return events.filter((ev) => {
    if (filters.onlyNew && filters.lastVisitIso && (!ev.firstSeen || ev.firstSeen <= filters.lastVisitIso)) {
      return false;
    }
    if (!matchesRegion(ev, filters.regions !== undefined ? filters.regions : filters.region)) return false;
    if (filters.days && filters.days !== "all" && !matchesRecencyDays(ev.publishedDate, filters.days)) return false;
    if (filters.primaryOnly && !isPrimaryDocumentUrl(ev.sourceUrl, schema)) return false;
    if (filters.sector === "compute" && ev.sector !== "compute") return false;
    if (filters.sector === "power" && ev.sector !== "power") return false;
    if (filters.sector === "bridge" && !ev.crossMarket) return false;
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
    if (filters.sector === "compute" && d.sector !== "compute") return false;
    if (filters.sector === "power" && d.sector !== "power") return false;
    if (filters.sector === "bridge" && !d.crossMarket) return false;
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

export function filterDeadlines(deadlines, filters, schema) {
  return deadlines.filter((dl) => {
    if (filters.onlyNew && filters.lastVisitIso && (!dl.firstSeen || dl.firstSeen <= filters.lastVisitIso)) {
      return false;
    }
    if (!matchesRegion(dl, filters.regions !== undefined ? filters.regions : filters.region)) return false;
    if (filters.primaryOnly && !isPrimaryDocumentUrl(dl.sourceUrl, schema)) return false;
    if (filters.sector === "compute" && dl.sector !== "compute") return false;
    if (filters.sector === "power" && dl.sector !== "power") return false;
    if (!matchesAgencyOrMarket(dl, filters.agency)) return false;

    return matchesSearch([dl.title, dl.agency, dl.deadlineType, dl.notes, dl.date, dl.documentId], filters.query);
  });
}
