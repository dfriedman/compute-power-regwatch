"""Generate static RSS 2.0 feeds (all/compute/power/bridge + per-docket), RFC-5545 ICS calendars,
yearly event shards, changelog, meta.json, and static HTML snapshot inside index.html."""

from __future__ import annotations

import email.utils
import hashlib
import html
import json
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.schema_loader import is_landing_page_url, load_schema

DATA_DIR = ROOT_DIR / "data"
FEEDS_DIR = ROOT_DIR / "feeds"
DEFAULT_SITE_URL = "https://dfriedman.github.io/compute-power-regwatch/"


def _rfc2822(date_str: str) -> str:
    try:
        dt = datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        dt = datetime.now(timezone.utc)
    return email.utils.format_datetime(dt)


def _content_fingerprint(payload: Any) -> str:
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:16]


def fold_ics_line(line: str, limit: int = 75) -> str:
    """Fold a single ICS content line at <=75 UTF-8 octets per RFC 5545 Section 3.1."""
    raw = line.encode("utf-8")
    if len(raw) <= limit:
        return line
    out: list[str] = []
    cur = bytearray()
    cur_limit = limit
    for ch in line:
        ch_bytes = ch.encode("utf-8")
        if len(cur) + len(ch_bytes) > cur_limit:
            out.append(cur.decode("utf-8"))
            cur = bytearray(b" ")
            cur.extend(ch_bytes)
            cur_limit = limit
        else:
            cur.extend(ch_bytes)
    if cur:
        out.append(cur.decode("utf-8"))
    return "\r\n".join(out)


def _escape_ics(value: str) -> str:
    return (
        str(value or "")
        .replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
    )


def build_ics_calendar(
    cal_name: str,
    deadlines: list[dict[str, Any]],
    stamp_iso: str,
) -> bytes:
    """Build RFC 5545 compliant ICS bytes (75-octet folded lines, CRLF endings, trailing CRLF)."""
    dtstamp = stamp_iso.replace("-", "").replace(":", "")
    if not dtstamp.endswith("Z"):
        dtstamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Compute & Power RegWatch//Regulatory Calendar//EN",
        "CALSCALE:GREGORIAN",
        f"X-WR-CALNAME:{_escape_ics(cal_name)}",
    ]

    for dl in sorted(deadlines, key=lambda d: (d.get("date", ""), d.get("id", ""))):
        dt_start = datetime.strptime(dl["date"], "%Y-%m-%d")
        dt_end = dt_start + timedelta(days=1)
        cert = dl.get("dateCertainty", "hard")
        prefix = "~" if cert in ("target", "estimated") else ""
        summary = f"[{dl['agency']}] {prefix}{dl['title']}"
        desc = f"Certainty: {cert}. {dl.get('notes', '')} Source: {dl.get('sourceUrl', '')}"
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:{_escape_ics(dl['id'])}@compute-power-regwatch",
                f"DTSTAMP:{dtstamp}",
                f"DTSTART;VALUE=DATE:{dt_start.strftime('%Y%m%d')}",
                f"DTEND;VALUE=DATE:{dt_end.strftime('%Y%m%d')}",
                f"SUMMARY:{_escape_ics(summary)}",
                f"DESCRIPTION:{_escape_ics(desc)}",
                f"URL:{dl.get('sourceUrl', '')}",
                "END:VEVENT",
            ]
        )

    lines.append("END:VCALENDAR")
    folded = [fold_ics_line(ln, limit=75) for ln in lines]
    return ("\r\n".join(folded) + "\r\n").encode("utf-8")


def build_rss_xml(
    title: str,
    description: str,
    site_url: str,
    self_path: str,
    events: list[dict[str, Any]],
    last_build_rfc2822: str,
) -> str:
    rss = ET.Element("rss", {"version": "2.0", "xmlns:atom": "http://www.w3.org/2005/Atom"})
    channel = ET.SubElement(rss, "channel")
    ET.SubElement(channel, "title").text = title
    ET.SubElement(channel, "link").text = site_url
    ET.SubElement(channel, "description").text = description
    ET.SubElement(channel, "language").text = "en-us"
    ET.SubElement(channel, "lastBuildDate").text = last_build_rfc2822
    ET.SubElement(
        channel,
        "atom:link",
        {"href": f"{site_url.rstrip('/')}/{self_path.lstrip('/')}", "rel": "self", "type": "application/rss+xml"},
    )

    sorted_events = sorted(events, key=lambda e: (e.get("publishedDate", ""), e.get("id", "")), reverse=True)
    for ev in sorted_events[:50]:
        item = ET.SubElement(channel, "item")
        ET.SubElement(item, "title").text = f"[{ev['agency']}] {ev['title']}"
        # P2 polish: RSS link points to site deep link; source URL appears in description
        if ev.get("docketId"):
            deep_link = f"{site_url.rstrip('/')}/#dockets/{ev['docketId']}"
        else:
            deep_link = f"{site_url.rstrip('/')}/#feed?q={ev['id']}"
        ET.SubElement(item, "link").text = deep_link
        guid = ET.SubElement(item, "guid", {"isPermaLink": "false"})
        guid.text = ev["id"]
        ET.SubElement(item, "pubDate").text = _rfc2822(ev.get("publishedDate", ""))
        ET.SubElement(item, "category").text = ev.get("sector", "regulatory")

        bullets = "\n".join(f"- {b}" for b in ev.get("keyTakeaways", []))
        prov = ev.get("reviewStatus", "needs_review")
        desc = f"{ev.get('summary', '')}\n\nKey Takeaways:\n{bullets}"
        if ev.get("whyItMatters"):
            desc += f"\n\nWhy It Matters: {ev['whyItMatters']}"
        desc += f"\n\nProvenance: {prov}"
        desc += f"\nSource ({ev.get('sourceName', 'Official')}): {ev['sourceUrl']}"
        desc += f"\n\nSubscribe for weekly credit & regulatory notes: {site_url}"
        ET.SubElement(item, "description").text = desc

    ET.indent(rss, space="  ")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(rss, encoding="unicode") + "\n"


def _write_yearly_event_shards(data_dir: Path, events: list[dict[str, Any]]) -> None:
    """P2-6 scaling prep: split events into data/events/YYYY.json with an index file."""
    shards_dir = data_dir / "events"
    shards_dir.mkdir(parents=True, exist_ok=True)
    by_year: dict[str, list[dict[str, Any]]] = {}
    for ev in events:
        yr = str(ev.get("publishedDate") or "unknown")[:4]
        by_year.setdefault(yr, []).append(ev)

    years_sorted = sorted(by_year.keys(), reverse=True)
    index_entries = []
    for yr in years_sorted:
        yr_events = sorted(by_year[yr], key=lambda e: (e.get("publishedDate", ""), e.get("id", "")), reverse=True)
        (shards_dir / f"{yr}.json").write_text(
            json.dumps({"year": yr, "count": len(yr_events), "events": yr_events}, indent=2) + "\n",
            encoding="utf-8",
        )
        index_entries.append({"year": yr, "path": f"data/events/{yr}.json", "count": len(yr_events)})

    (shards_dir / "index.json").write_text(
        json.dumps({"schemaVersion": "2.0", "totalEvents": len(events), "shards": index_entries}, indent=2) + "\n",
        encoding="utf-8",
    )


def _update_changelog(data_dir: Path, events: list[dict[str, Any]], dockets: list[dict[str, Any]], today: str) -> list[dict[str, Any]]:
    """Maintain data/changelog.json tracking added, corrected, and retracted records."""
    cl_path = data_dir / "changelog.json"
    if cl_path.exists():
        cl_doc = json.loads(cl_path.read_text(encoding="utf-8"))
        entries = cl_doc.get("entries", [])
    else:
        entries = [
            {
                "date": today,
                "recordId": "regwatch-v2-baseline",
                "changeType": "corrected",
                "description": "P0 audit: corrected NYMEX Reg. 40.3 review deadline to Jan 8, 2027, split FERC EL25-49 / VA Rider T-1 timelines, added 11 missing 2026 proceedings, and demoted all unchecked records to Needs review.",
                "previousWording": "Initial MVP seed data marked 'Verified' with estimated Dec 2026 / early 2027 target dates.",
            }
        ]

    recorded_ids = {(e.get("recordId"), e.get("changeType")) for e in entries}
    for ev in sorted(events, key=lambda x: x.get("publishedDate", ""), reverse=True):
        ev_status = ev.get("status", "active")
        if ev_status in ("corrected", "retracted") and (ev["id"], ev_status) not in recorded_ids:
            entries.insert(
                0,
                {
                    "date": ev.get("updatedAt") or today,
                    "recordId": ev["id"],
                    "changeType": ev_status,
                    "description": f"[{ev['agency']}] {ev['title']}",
                    "previousWording": ev.get("previousSummary") or "",
                },
            )
            recorded_ids.add((ev["id"], ev_status))

    entries.sort(key=lambda x: (x.get("date", ""), x.get("recordId", "")), reverse=True)
    cl_path.write_text(json.dumps({"schemaVersion": "2.0", "entries": entries[:200]}, indent=2) + "\n", encoding="utf-8")
    return entries


def _render_static_snapshot_html(
    events: list[dict[str, Any]],
    deadlines: list[dict[str, Any]],
    schema: dict[str, Any],
) -> str:
    """Build plain HTML snapshot of 10 newest events + upcoming deadlines for non-JS fetchers (P1-19)."""
    e = html.escape
    newest = sorted(events, key=lambda x: (x.get("publishedDate", ""), x.get("id", "")), reverse=True)[:10]
    upcoming = [d for d in deadlines if d.get("status") == "upcoming"]
    upcoming.sort(key=lambda d: d.get("date", ""))

    parts = [
        '<div class="static-snapshot" data-snapshot="true">',
        '<h2 class="section-heading">Latest Regulatory Developments (Static Snapshot)</h2>',
        '<div class="card-list">',
    ]
    for ev in newest:
        prov = ev.get("reviewStatus", "needs_review")
        prov_label = (
            f"Verified · {ev.get('verifiedBy') or ''} · {ev.get('verifiedAt') or ''}"
            if prov == "verified"
            else "AI summary · unreviewed"
            if prov == "ai_generated"
            else "Needs review"
        )
        link_label = (
            "Agency site ↗ (document link pending)"
            if is_landing_page_url(ev.get("sourceUrl", ""), schema)
            else f"Primary Source ({ev.get('sourceName', 'Source')}) ↗"
        )
        parts.append(
            f'<article class="card impact-{e(ev.get("impact", "medium"))}">'
            f'<div class="card-meta-row"><span class="badge badge-agency">{e(ev["agency"])}</span> '
            f'<span class="date-stamp">{e(ev["publishedDate"])} · {e(ev.get("eventType", ""))}</span></div>'
            f'<h3 class="card-title">{e(ev["title"])}</h3>'
            f'<p class="card-summary">{e(ev["summary"])}</p>'
            f'<div class="card-footer"><span class="badge badge-{e(prov)}">{e(prov_label)}</span> '
            f'<a href="{e(ev["sourceUrl"])}" rel="noopener noreferrer">{e(link_label)}</a></div>'
            f"</article>"
        )
    parts.append("</div>")

    if upcoming:
        parts.append('<h2 class="section-heading" style="margin-top:1.75rem">Upcoming Deadlines</h2><div class="card-list">')
        for dl in upcoming:
            cert = dl.get("dateCertainty", "hard")
            prefix = "~" if cert in ("target", "estimated") else ""
            parts.append(
                f'<article class="card">'
                f'<div class="card-meta-row"><span class="badge badge-agency">{e(dl["agency"])}</span> '
                f'<span class="date-stamp">{e(prefix + dl["date"])} · {e(cert)}</span></div>'
                f'<h3 class="card-title">{e(dl["title"])}</h3>'
                f'<p class="card-summary">{e(dl.get("notes", ""))}</p>'
                f"</article>"
            )
        parts.append("</div>")

    parts.append("</div>")
    return "\n".join(parts)


def _inject_snapshot_into_index(
    index_path: Path,
    snapshot_html: str,
    meta: dict[str, Any],
) -> None:
    if not index_path.exists():
        return
    src = index_path.read_text(encoding="utf-8")
    start_marker = "<!-- SNAPSHOT:START -->"
    end_marker = "<!-- SNAPSHOT:END -->"
    if start_marker in src and end_marker in src:
        before, rest = src.split(start_marker, 1)
        _, after = rest.split(end_marker, 1)
        src = f"{before}{start_marker}\n{snapshot_html}\n{end_marker}{after}"

    # Pre-fill static KPI values inside index.html markers
    counts = meta["counts"]
    replacements = {
        "stat-dockets": str(counts["dockets"]),
        "stat-events": str(counts["events"]),
        "stat-bridge": f"{counts['crossMarketEvents']} of {counts['events']}",
        "stat-deadlines": str(counts["upcomingDeadlines"]),
        "stat-latest": meta.get("latestDevelopmentDate") or "—",
    }
    for elem_id, val in replacements.items():
        import re

        src = re.sub(
            rf'(<strong[^>]*id="{re.escape(elem_id)}"[^>]*>)[^<]*(</strong>)',
            rf"\g<1>{html.escape(val)}\g<2>",
            src,
        )

    # Update JSON-LD dateModified
    import re

    src = re.sub(
        r'("dateModified"\s*:\s*")[^"]*(")',
        rf'\g<1>{meta.get("generatedAt", "")[:10]}\g<2>',
        src,
    )
    index_path.write_text(src, encoding="utf-8")


def generate_all(
    data_dir: Path = DATA_DIR,
    feeds_dir: Path = FEEDS_DIR,
    site_url: str = DEFAULT_SITE_URL,
    index_path: Path | None = None,
) -> dict[str, Any]:
    schema = load_schema(data_dir / "schema.json")
    dockets = json.loads((data_dir / "dockets.json").read_text(encoding="utf-8")).get("dockets", [])
    events = json.loads((data_dir / "events.json").read_text(encoding="utf-8")).get("events", [])
    deadlines = json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8")).get("deadlines", [])
    sources = json.loads((data_dir / "sources.json").read_text(encoding="utf-8"))
    state = json.loads((data_dir / "state.json").read_text(encoding="utf-8"))

    # Preserve timestamps when item list content has not changed (P1-6 no-op protection)
    meta_path = data_dir / "meta.json"
    prev_meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    content_fp = _content_fingerprint({"dockets": dockets, "events": events, "deadlines": deadlines})

    if prev_meta.get("contentFingerprint") == content_fp and prev_meta.get("generatedAt"):
        generated_at = prev_meta["generatedAt"]
        last_build_rfc = prev_meta.get("lastBuildDateRfc2822") or email.utils.format_datetime(datetime.now(timezone.utc))
    else:
        now_dt = datetime.now(timezone.utc)
        generated_at = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
        last_build_rfc = email.utils.format_datetime(now_dt)

    feeds_dir.mkdir(parents=True, exist_ok=True)
    docket_feeds_dir = feeds_dir / "dockets"
    docket_feeds_dir.mkdir(parents=True, exist_ok=True)

    # P1-16: compute.xml and power.xml filtered strictly by sector; separate bridge.xml
    feed_specs = [
        (
            "all.xml",
            "Compute & Power RegWatch — All Regulatory Developments",
            "US regulatory tracker covering compute derivatives (CFTC) and related power markets (FERC, NERC, ERCOT, PJM, SPP, key PUCs).",
            events,
        ),
        (
            "compute.xml",
            "Compute & Power RegWatch — Compute Markets & Derivatives",
            "US regulatory filings, RFCs, and DCM actions affecting compute derivatives, GPU indices, and market structure.",
            [e for e in events if e.get("sector") == "compute"],
        ),
        (
            "power.xml",
            "Compute & Power RegWatch — Power Markets & Large-Load Tariffs",
            "FERC, NERC, ERCOT, PJM, SPP, and state PUC proceedings on co-location, large-load interconnection, and data center tariffs.",
            [e for e in events if e.get("sector") == "power"],
        ),
        (
            "bridge.xml",
            "Compute & Power RegWatch — Cross-Market Bridge",
            "Developments explicitly connecting compute pricing, derivatives, or capacity to power-market regulation.",
            [e for e in events if e.get("crossMarket") is True],
        ),
    ]

    for filename, title, desc, subset in feed_specs:
        xml_out = build_rss_xml(title, desc, site_url, f"feeds/{filename}", subset, last_build_rfc)
        (feeds_dir / filename).write_text(xml_out, encoding="utf-8")

    # P1-18: subscribable deadlines.ics calendar
    upcoming_deadlines = [d for d in deadlines if d.get("status") == "upcoming"]
    (feeds_dir / "deadlines.ics").write_bytes(
        build_ics_calendar("Compute & Power RegWatch — Upcoming Deadlines", upcoming_deadlines, generated_at)
    )

    # P2-2: per-docket RSS and ICS feeds
    for docket in dockets:
        did = docket["id"]
        d_events = [e for e in events if e.get("docketId") == did]
        d_deadlines = [d for d in deadlines if d.get("docketId") == did]
        d_xml = build_rss_xml(
            f"RegWatch Docket — {docket['docketNumber']}",
            docket["title"],
            site_url,
            f"feeds/dockets/{did}.xml",
            d_events,
            last_build_rfc,
        )
        (docket_feeds_dir / f"{did}.xml").write_text(d_xml, encoding="utf-8")
        (docket_feeds_dir / f"{did}.ics").write_bytes(
            build_ics_calendar(f"RegWatch — {docket['docketNumber']}", d_deadlines, generated_at)
        )

    # P2-6 & P1-15
    _write_yearly_event_shards(data_dir, events)
    _update_changelog(data_dir, events, dockets, generated_at[:10])

    latest_dev_date = max((e.get("publishedDate", "") for e in events), default="")
    agencies = sorted(
        {e["agency"] for e in events} | {d["agency"] for d in dockets} | {dl["agency"] for dl in deadlines}
    )

    meta = {
        "schemaVersion": "2.0",
        "siteTitle": "Compute & Power RegWatch",
        "contentFingerprint": content_fp,
        "generatedAt": generated_at,
        "lastBuildDateRfc2822": last_build_rfc,
        "lastPipelineRun": state.get("lastRunAt"),
        "latestDevelopmentDate": latest_dev_date,
        "counts": {
            "dockets": len(dockets),
            "events": len(events),
            "computeEvents": sum(1 for e in events if e.get("sector") == "compute"),
            "powerEvents": sum(1 for e in events if e.get("sector") == "power"),
            "crossMarketEvents": sum(1 for e in events if e.get("crossMarket") is True),
            "upcomingDeadlines": len(upcoming_deadlines),
            "activeCollectors": sum(1 for c in sources.get("collectors", []) if c.get("enabled")),
        },
        "agencies": agencies,
        "collectorHealth": state.get("collectorHealth", {}),
    }
    meta_path.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")

    # P1-19: inject static HTML snapshot into index.html
    target_index = index_path if index_path is not None else (data_dir.parent / "index.html")
    if target_index.exists():
        snapshot_html = _render_static_snapshot_html(events, deadlines, schema)
        _inject_snapshot_into_index(target_index, snapshot_html, meta)

    return meta


def main() -> int:
    meta = generate_all()
    print(
        f"Generated RSS feeds (all/compute/power/bridge + {meta['counts']['dockets']} per-docket), "
        f"feeds/deadlines.ics, yearly shards, changelog.json, and meta.json ({meta['counts']['events']} events)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
