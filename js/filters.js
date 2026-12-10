/**
 * Pure filtering & search functions for events, dockets, and deadlines.
 */

export function matchesSearch(haystackParts, query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return true;
  const combined = haystackParts.filter(Boolean).join(" ").toLowerCase();
  return q.split(/\s+/).every((token) => combined.includes(token));
}

export function filterEvents(events, docketsById, filters) {
  return events.filter((ev) => {
    if (filters.sector === "compute" && ev.sector !== "compute") return false;
    if (filters.sector === "power" && ev.sector !== "power") return false;
    if (filters.sector === "bridge" && !ev.crossMarket) return false;
    if (filters.agency !== "all" && ev.agency !== filters.agency) return false;
    if (filters.impact !== "all" && ev.impact !== filters.impact) return false;

    const docket = ev.docketId ? docketsById.get(ev.docketId) : null;
    return matchesSearch(
      [
        ev.title,
        ev.summary,
        ev.whyItMatters,
        ev.agency,
        ev.jurisdiction,
        ev.eventType,
        ev.sourceName,
        ...(ev.keyTakeaways || []),
        ...(ev.tags || []),
        docket ? docket.docketNumber : "",
        docket ? docket.title : "",
      ],
      filters.query
    );
  });
}

export function filterDockets(dockets, filters) {
  return dockets.filter((d) => {
    if (filters.sector === "compute" && d.sector !== "compute") return false;
    if (filters.sector === "power" && d.sector !== "power") return false;
    if (filters.sector === "bridge" && !d.crossMarket) return false;
    if (filters.agency !== "all" && d.agency !== filters.agency) return false;
    if (filters.impact !== "all" && d.significance !== filters.impact) return false;

    return matchesSearch(
      [
        d.title,
        d.docketNumber,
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

export function filterDeadlines(deadlines, filters) {
  return deadlines.filter((dl) => {
    if (filters.sector === "compute" && dl.sector !== "compute") return false;
    if (filters.sector === "power" && dl.sector !== "power") return false;
    if (filters.agency !== "all" && dl.agency !== filters.agency) return false;

    return matchesSearch([dl.title, dl.agency, dl.deadlineType, dl.notes, dl.date], filters.query);
  });
}
