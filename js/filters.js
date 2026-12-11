/**
 * Pure filtering, search, landing-page, and primary-domain helpers backed by data/schema.json.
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

export function matchesSearch(haystackParts, query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return true;
  const combined = haystackParts.filter(Boolean).join(" ").toLowerCase();
  return q.split(/\s+/).every((token) => combined.includes(token));
}

function matchesAgencyFilter(recordAgency, filterAgency) {
  if (!filterAgency || filterAgency === "all") return true;
  if (filterAgency.includes(",")) {
    const allowed = filterAgency.split(",").map((s) => s.trim());
    return allowed.includes(recordAgency);
  }
  return recordAgency === filterAgency;
}

export function filterEvents(events, docketsById, filters, schema) {
  return events.filter((ev) => {
    if (filters.onlyNew && filters.lastVisitIso && (!ev.firstSeen || ev.firstSeen <= filters.lastVisitIso)) {
      return false;
    }
    if (filters.primaryOnly && !isPrimaryDomain(ev.sourceUrl, schema)) return false;
    if (filters.sector === "compute" && ev.sector !== "compute") return false;
    if (filters.sector === "power" && ev.sector !== "power") return false;
    if (filters.sector === "bridge" && !ev.crossMarket) return false;
    if (!matchesAgencyFilter(ev.agency, filters.agency)) return false;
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
    if (filters.primaryOnly && !isPrimaryDomain(d.primaryUrl, schema)) return false;
    if (filters.sector === "compute" && d.sector !== "compute") return false;
    if (filters.sector === "power" && d.sector !== "power") return false;
    if (filters.sector === "bridge" && !d.crossMarket) return false;
    if (!matchesAgencyFilter(d.agency, filters.agency)) return false;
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
    if (filters.primaryOnly && !isPrimaryDomain(dl.sourceUrl, schema)) return false;
    if (filters.sector === "compute" && dl.sector !== "compute") return false;
    if (filters.sector === "power" && dl.sector !== "power") return false;
    if (!matchesAgencyFilter(dl.agency, filters.agency)) return false;

    return matchesSearch([dl.title, dl.agency, dl.deadlineType, dl.notes, dl.date, dl.documentId], filters.query);
  });
}
