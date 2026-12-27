"""Generate static RSS 2.0 feeds (all/compute/power/bridge + per-docket), RFC-5545 CRLF ICS calendars,
changelog, meta.json, and static HTML snapshot inside index.html."""

from __future__ import annotations

import email.utils
import hashlib
import html
import json
import re
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.schema_loader import is_landing_page_url, is_primary_domain, is_valid_https_url, load_schema

DATA_DIR = ROOT_DIR / "data"
FEEDS_DIR = ROOT_DIR / "feeds"
DEFAULT_SITE_URL = "https://dfriedman.github.io/compute-power-regwatch/"
SUBSTACK_URL = "https://davefriedman.substack.com"
LAUNCH_DATE = "2026-12-10"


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
    for ch in line:
        ch_bytes = ch.encode("utf-8")
        if len(cur) + len(ch_bytes) > limit:
            out.append(cur.decode("utf-8"))
            cur = bytearray(b" ")
            cur.extend(ch_bytes)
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


def _tz_offset_hours(tz_name: str, dt_naive: datetime) -> int:
    """Return UTC offset in hours (e.g. -5 for EST, -4 for EDT, 0 for GMT, +1 for BST) with pure-Python DST fallback."""
    # British Columbia & Alberta adopted permanent daylight time (UTC-7 / UTC-6) after Mar 8, 2026 (IANA tzdata 2026b/2026c);
    # enforce explicitly before ZoneInfo so machines with pre-2026 tzdata wheels match current IANA rules.
    if tz_name == "America/Vancouver" and dt_naive >= datetime(2026, 3, 8, 2):
        return -7
    if tz_name == "America/Edmonton" and dt_naive >= datetime(2026, 3, 8, 2):
        return -6
    try:
        from zoneinfo import ZoneInfo

        off = dt_naive.replace(tzinfo=ZoneInfo(tz_name)).utcoffset()
        if off is not None:
            return int(off.total_seconds() // 3600)
    except Exception:
        pass
    if tz_name == "UTC":
        return 0
    if tz_name == "America/Phoenix":
        return -7
    if tz_name == "Australia/Brisbane":
        return 10
    if tz_name == "Australia/Perth":
        return 8
    if tz_name in ("Australia/Sydney", "Australia/Melbourne"):
        # Australian Eastern DST: first Sunday in October 02:00 AEST -> first Sunday in April 03:00 AEDT
        apr1 = datetime(dt_naive.year, 4, 1)
        dst_end = apr1 + timedelta(days=(6 - apr1.weekday()) % 7, hours=3)
        oct1 = datetime(dt_naive.year, 10, 1)
        dst_start = oct1 + timedelta(days=(6 - oct1.weekday()) % 7, hours=2)
        in_au_dst = dt_naive < dst_end or dt_naive >= dst_start
        return 11 if in_au_dst else 10
    y = dt_naive.year
    if tz_name in ("Europe/London", "Europe/Dublin", "Europe/Brussels", "Europe/Berlin", "Europe/Amsterdam", "Europe/Paris"):
        # European DST rule: last Sunday in March 01:00 UTC -> last Sunday in October 01:00 UTC
        mar31 = datetime(y, 3, 31)
        dst_start = mar31 - timedelta(days=(mar31.weekday() + 1) % 7) + timedelta(hours=1)
        oct31 = datetime(y, 10, 31)
        dst_end = oct31 - timedelta(days=(oct31.weekday() + 1) % 7) + timedelta(hours=1)
        in_eu_dst = dst_start <= dt_naive < dst_end
        base_eu = 0 if tz_name in ("Europe/London", "Europe/Dublin") else 1
        return base_eu + (1 if in_eu_dst else 0)
    # North American DST rule (since 2007): 2nd Sunday in March 02:00 -> 1st Sunday in November 02:00
    mar1 = datetime(y, 3, 1)
    dst_start = mar1 + timedelta(days=(6 - mar1.weekday()) % 7 + 7, hours=2)
    nov1 = datetime(y, 11, 1)
    dst_end = nov1 + timedelta(days=(6 - nov1.weekday()) % 7, hours=2)
    in_dst = dst_start <= dt_naive < dst_end
    std_offsets = {
        "America/New_York": -5,
        "America/Toronto": -5,
        "America/Chicago": -6,
        "America/Denver": -7,
        "America/Edmonton": -7,
        "America/Los_Angeles": -8,
        "America/Vancouver": -8,
    }
    base = std_offsets.get(tz_name, -5)
    return base + (1 if in_dst else 0)


def build_ics_calendar(
    cal_name: str,
    deadlines: list[dict[str, Any]],
    stamp_iso: str,
) -> bytes:
    """Build RFC 5545 compliant ICS bytes (75-octet folded lines, CRLF endings, trailing CRLF).
    Uses timed UTC DTSTART/DTEND when cutoffTime + cutoffTimezone are present; all-day DATE otherwise."""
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
        cert = dl.get("dateCertainty", "hard")
        prefix = "~" if cert in ("target", "estimated") else ""
        summary = f"[{dl['agency']}] {prefix}{dl['title']}"
        src_note = f" Source: {dl['sourceUrl']}" if dl.get("sourceUrl") else ""
        cutoff_time = str(dl.get("cutoffTime") or "").strip()
        cutoff_tz = str(dl.get("cutoffTimezone") or "").strip()
        cutoff_kind = str(dl.get("cutoffKind") or "filing_cutoff").strip()

        if cutoff_time and re.match(r"^\d{2}:\d{2}$", cutoff_time) and cutoff_tz:
            hh, mm = map(int, cutoff_time.split(":"))
            local_dt = dt_start.replace(hour=hh, minute=mm)
            offset_hrs = _tz_offset_hours(cutoff_tz, local_dt)
            utc_start = local_dt - timedelta(hours=offset_hrs)
            dur_mins = 60 if cutoff_kind == "meeting" else 30
            utc_end = utc_start + timedelta(minutes=dur_mins)
            dt_lines = [
                f"DTSTART:{utc_start.strftime('%Y%m%dT%H%M%SZ')}",
                f"DTEND:{utc_end.strftime('%Y%m%dT%H%M%SZ')}",
            ]
            if cutoff_kind == "watch":
                tz_note = f" Watch reminder (expected after {cutoff_time} {cutoff_tz})."
            elif cutoff_kind == "meeting":
                tz_note = f" Meeting start: {cutoff_time} {cutoff_tz}."
            else:
                tz_note = f" Filing cutoff: {cutoff_time} {cutoff_tz}."
        else:
            dt_end = dt_start + timedelta(days=1)
            dt_lines = [
                f"DTSTART;VALUE=DATE:{dt_start.strftime('%Y%m%d')}",
                f"DTEND;VALUE=DATE:{dt_end.strftime('%Y%m%d')}",
            ]
            tz_note = ""

        desc = f"Certainty: {cert}.{tz_note} {dl.get('notes', '')}{src_note}".strip()
        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:{_escape_ics(dl['id'])}@compute-power-regwatch",
                f"DTSTAMP:{dtstamp}",
                *dt_lines,
                f"SUMMARY:{_escape_ics(summary)}",
                f"DESCRIPTION:{_escape_ics(desc)}",
            ]
        )
        if is_valid_https_url(dl.get("sourceUrl")):
            lines.append(f"URL:{dl['sourceUrl']}")
        lines.append("END:VEVENT")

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
    schema: dict[str, Any],
    channel_link: str | None = None,
) -> str:
    rss = ET.Element("rss", {"version": "2.0", "xmlns:atom": "http://www.w3.org/2005/Atom"})
    channel = ET.SubElement(rss, "channel")
    ET.SubElement(channel, "title").text = title
    ET.SubElement(channel, "link").text = channel_link or site_url
    ET.SubElement(channel, "description").text = description
    ET.SubElement(channel, "language").text = "en-us"
    ET.SubElement(channel, "lastBuildDate").text = last_build_rfc2822
    ET.SubElement(
        channel,
        "atom:link",
        {"href": f"{site_url.rstrip('/')}/{self_path.lstrip('/')}", "rel": "self", "type": "application/rss+xml"},
    )

    sorted_events = sorted(events, key=lambda e: (e.get("publishedDate", ""), e.get("id", "")), reverse=True)
    for ev in sorted_events[:100]:
        item = ET.SubElement(channel, "item")
        ET.SubElement(item, "title").text = f"[{ev['agency']}] {ev['title']}"
        # Event-specific deep link (keeps existing GUID stable while eliminating duplicate item URLs)
        deep_link = f"{site_url.rstrip('/')}/#feed/{ev['id']}"
        ET.SubElement(item, "link").text = deep_link
        guid = ET.SubElement(item, "guid", {"isPermaLink": "false"})
        guid.text = ev["id"]
        ET.SubElement(item, "pubDate").text = _rfc2822(ev.get("publishedDate", ""))
        ET.SubElement(item, "category").text = ev.get("sector", "regulatory")

        bullets = "\n".join(f"- {b}" for b in ev.get("keyTakeaways", []))
        prov = ev.get("reviewStatus", "needs_review")
        prov_label = "Verified" if prov == "verified" else "AI summary" if prov == "ai_generated" else "Automated summary"
        desc = f"{ev.get('summary', '')}\n\nKey Takeaways:\n{bullets}"
        if ev.get("whyItMatters"):
            desc += f"\n\nWhy It Matters: {ev['whyItMatters']}"
        desc += f"\n\nStatus: {prov_label}"

        surl = ev.get("sourceUrl") or ""
        sname = ev.get("sourceName") or "Source"
        if is_valid_https_url(surl):
            sec_tag = "" if is_primary_domain(surl, schema) else " [Secondary]"
            desc += f"\nSource ({sname}{sec_tag}): {surl}"

        extras = [s for s in (ev.get("sources") or []) if isinstance(s, dict) and s.get("url") and s.get("url") != surl]
        if extras:
            also = "; ".join(f"{s.get('label') or 'Source'}: {s['url']}" for s in extras)
            desc += f"\nAlso reported by: {also}"

        # R0-8: Honest RSS footer without "weekly" promise
        desc += f"\n\nMore analysis: Buy the Rumor; Sell the News — {SUBSTACK_URL}"
        ET.SubElement(item, "description").text = desc

    ET.indent(rss, space="  ")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(rss, encoding="unicode") + "\n"


def _render_static_snapshot_html(
    events: list[dict[str, Any]],
    deadlines: list[dict[str, Any]],
    schema: dict[str, Any],
) -> str:
    """Plain HTML snapshot of 10 newest events + upcoming deadlines for non-JS fetchers (R0-6, R0-8, R1-5)."""
    e = html.escape
    newest = sorted(events, key=lambda x: (x.get("publishedDate", ""), x.get("id", "")), reverse=True)[:10]
    upcoming = sorted([d for d in deadlines if d.get("status") == "upcoming"], key=lambda d: d.get("date", ""))

    parts = [
        '<div class="static-snapshot" data-snapshot="true">',
        '<h2 class="section-heading">Latest Regulatory Developments</h2>',
        '<div class="card-list">',
    ]
    for ev in newest:
        surl = ev.get("sourceUrl") or ""
        sname = ev.get("sourceName") or "Source"
        is_prim = is_valid_https_url(surl) and is_primary_domain(surl, schema) and not is_landing_page_url(surl, schema)
        prov_cls = "primary-doc" if is_prim else "secondary"
        prov_label = "Primary filing" if is_prim else "Secondary coverage"
        if is_valid_https_url(surl):
            link_label = "Agency site ↗ (document link pending)" if is_landing_page_url(surl, schema) else f"{sname} ↗"
            link_html = f'<a href="{e(surl)}" rel="noopener noreferrer">{e(link_label)}</a>'
        else:
            link_html = '<span class="date-stamp">Source link pending</span>'

        impact_cls = " impact-high" if ev.get("impact") == "high" else ""
        parts.append(
            f'<article class="card{impact_cls}">'
            f'<div class="card-top-line"><span class="badge badge-agency">{e(ev["agency"])}</span> '
            f'<span class="date-stamp">{e(ev["publishedDate"])} · {e(ev.get("eventType", ""))}</span></div>'
            f'<h3 class="card-title">{e(ev["title"])}</h3>'
            f'<p class="card-summary">{e(ev["summary"])}</p>'
            f'<div class="card-footer"><span class="badge badge-{prov_cls}">{e(prov_label)}</span> '
            f'<div class="card-links">{link_html}</div></div>'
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
                f'<div class="card-top-line"><span class="badge badge-agency">{e(dl["agency"])}</span> '
                f'<span class="date-stamp">{e(prefix + dl["date"])} · {e(cert)}</span></div>'
                f'<h3 class="card-title">{e(dl["title"])}</h3>'
                f'<p class="card-summary">{e(dl.get("notes", ""))}</p>'
                f"</article>"
            )
        parts.append("</div>")

    parts.append("</div>")
    return "\n".join(parts)


def _inject_snapshot_into_index(index_path: Path, snapshot_html: str, meta: dict[str, Any]) -> None:
    if not index_path.exists():
        return
    src = index_path.read_text(encoding="utf-8")
    start_marker = "<!-- SNAPSHOT:START -->"
    end_marker = "<!-- SNAPSHOT:END -->"
    if start_marker in src and end_marker in src:
        before, rest = src.split(start_marker, 1)
        _, after = rest.split(end_marker, 1)
        src = f"{before}{start_marker}\n{snapshot_html}\n{end_marker}{after}"

    counts = meta["counts"]
    replacements = {
        "stat-dockets": str(counts["dockets"]),
        "stat-events": str(counts["events"]),
        "stat-bridge": str(counts["crossMarketEvents"]),
        "stat-deadlines": str(counts["upcomingDeadlines"]),
        "stat-latest": meta.get("latestDevelopmentDate") or "—",
    }
    for elem_id, val in replacements.items():
        src = re.sub(
            rf'(<(?:strong|span)[^>]*id="{re.escape(elem_id)}"[^>]*>)[^<]*(</(?:strong|span)>)',
            rf"\g<1>{html.escape(val)}\g<2>",
            src,
        )

    src = re.sub(
        r'("dateModified"\s*:\s*")[^"]*(")',
        rf'\g<1>{meta.get("generatedAt", "")[:10]}\g<2>',
        src,
    )
    index_path.write_text(src, encoding="utf-8")


def _detect_pipeline_model(repo_root: Path = ROOT_DIR) -> str:
    wf_path = repo_root / ".github" / "workflows" / "daily-update.yml"
    if wf_path.exists():
        txt = wf_path.read_text(encoding="utf-8")
        m = re.search(r"GEMINI_MODEL:\s*\$\{\{\s*vars\.GEMINI_MODEL\s*\|\|\s*'([^']+)'", txt)
        if m:
            return m.group(1).strip()
    return "gemini-3.5-flash-lite"


def _compute_review_stats(
    all_events: list[dict[str, Any]],
    all_deadlines: list[dict[str, Any]],
) -> dict[str, Any]:
    def _tally(items: list[dict[str, Any]]) -> dict[str, int]:
        verified = sum(1 for x in items if x.get("reviewStatus") == "verified")
        rejected = sum(1 for x in items if x.get("reviewStatus") == "rejected")
        unverified = len(items) - verified - rejected
        return {"verified": verified, "unverified": unverified, "rejected": rejected}

    verified_dates = [
        str(x.get("verifiedAt"))
        for x in (*all_events, *all_deadlines)
        if x.get("reviewStatus") == "verified" and x.get("verifiedAt")
    ]
    return {
        "events": _tally(all_events),
        "deadlines": _tally(all_deadlines),
        "lastHumanReview": max(verified_dates) if verified_dates else None,
    }


def generate_all(
    data_dir: Path = DATA_DIR,
    feeds_dir: Path = FEEDS_DIR,
    site_url: str = DEFAULT_SITE_URL,
    index_path: Path | None = None,
) -> dict[str, Any]:
    schema = load_schema(data_dir / "schema.json")
    dockets = json.loads((data_dir / "dockets.json").read_text(encoding="utf-8")).get("dockets", [])
    raw_events = json.loads((data_dir / "events.json").read_text(encoding="utf-8")).get("events", [])
    raw_deadlines = json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8")).get("deadlines", [])
    sources = json.loads((data_dir / "sources.json").read_text(encoding="utf-8"))

    # Exclude rejected records from all public feeds, ICS calendars, counts, and static snapshot
    events = [e for e in raw_events if e.get("reviewStatus") != "rejected"]
    deadlines = [d for d in raw_deadlines if d.get("reviewStatus") != "rejected"]
    review_stats = _compute_review_stats(raw_events, raw_deadlines)

    # Export public-only scenario analysis JSON (hidden memos never appear in exports/feeds)
    research_path = data_dir / "research.json"
    public_scenarios_payload: dict[str, Any] | None = None
    if research_path.exists():
        research_doc = json.loads(research_path.read_text(encoding="utf-8"))
        public_memos = [
            m for m in (research_doc.get("memos") or []) if isinstance(m, dict) and m.get("visibility") != "hidden"
        ]
        public_scenarios_payload = {
            "updatedAt": research_doc.get("updatedAt"),
            "description": research_doc.get("description", ""),
            "memos": public_memos,
        }

    meta_path = data_dir / "meta.json"
    prev_meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    content_fp = _content_fingerprint(
        {
            "dockets": dockets,
            "events": events,
            "deadlines": deadlines,
            "reviewStats": review_stats,
            "publicScenarios": public_scenarios_payload,
        }
    )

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

    us_events = [e for e in events if (e.get("region") or "US") == "US"]
    uk_events = [e for e in events if e.get("region") == "UK"]
    ca_events = [e for e in events if e.get("region") == "CA"]
    eu_events = [e for e in events if e.get("region") == "EU"]
    au_events = [e for e in events if e.get("region") == "AU"]
    apac_events = [e for e in events if e.get("region") == "APAC"]

    feed_specs = [
        (
            "all.xml",
            "Compute & Power RegWatch — All Regulatory Developments (US + UK + CA + EU + AU + APAC)",
            "US, UK, Canada, EU & Nordics, Australia, and Asia-Pacific regulatory tracker covering compute derivatives (CFTC, FCA, ESMA, ASIC, BIS) and data-center power markets (FERC, NERC, EIA, NRC, EPA, ERCOT, PJM, MISO, US PUCs, Ofgem, NESO, DSIT, AESO, IESO, Hydro-Québec, BC Hydro, EC DG Energy, ENTSO-E, CRU, ACM, BNetzA, AEMC, AEMO, NSW Energy, EMA, IMDA, ST Malaysia, METI, OCCTO).",
            events,
        ),
        (
            "compute.xml",
            "Compute & Power RegWatch — Compute Markets & Derivatives",
            "Regulatory filings, RFCs, and venue actions affecting compute derivatives, GPU indices, and market structure.",
            [e for e in events if e.get("sector") == "compute"],
        ),
        (
            "power.xml",
            "Compute & Power RegWatch — Power Markets & Large-Load Tariffs",
            "US, UK, Canadian, EU & Nordic, Australian, and Asia-Pacific proceedings on co-location, large-load interconnection, grid congestion, efficiency mandates, and data-center tariffs.",
            [e for e in events if e.get("sector") == "power"],
        ),
        (
            "bridge.xml",
            "Compute & Power RegWatch — Cross-Market Bridge",
            "Developments explicitly connecting compute pricing, derivatives, or capacity to power-market regulation.",
            [e for e in events if e.get("crossMarket") is True],
        ),
        (
            "us.xml",
            "Compute & Power RegWatch — United States Regulatory Developments",
            "US federal and state regulatory filings covering CFTC compute derivatives and FERC, NERC, ERCOT, PJM, SPP, and state PUC power rules.",
            us_events,
        ),
        (
            "uk.xml",
            "Compute & Power RegWatch — United Kingdom Regulatory Developments",
            "UK regulatory filings covering Ofgem Demand Connections Reform, NESO TMO4+, DSIT/DESNZ data centre planning & AI Growth Zones, and FCA commodity derivatives (MAR 10).",
            uk_events,
        ),
        (
            "ca.xml",
            "Compute & Power RegWatch — Canada Regulatory Developments",
            "Canadian regulatory filings covering Alberta AESO Large Load / BYOG, Ontario IESO & Data Centre Playbook, Hydro-Québec Tarif CD, and B.C. Industrial Electricity Allocation Framework.",
            ca_events,
        ),
        (
            "eu.xml",
            "Compute & Power RegWatch — European Union Regulatory Developments",
            "EU regulatory filings covering European Commission data-centre rating & minimum performance standards, Ireland CRU LEU policy, Netherlands ACM congestion/ATR rules, Germany EnEfG & BNetzA, and ESMA commodity derivatives.",
            eu_events,
        ),
        (
            "au.xml",
            "Compute & Power RegWatch — Australia Regulatory Developments",
            "Australian regulatory filings covering AEMC NEM Access Standards Package 2 & ERC0448/ERC0456 network cost recovery, AEMO ESOO/ISP data-centre forecasts, NSW mandatory data-centre energy reforms, and ASIC futures/digital-asset rules.",
            au_events,
        ),
        (
            "apac.xml",
            "Compute & Power RegWatch — Asia-Pacific (SG, MY, JP) Regulatory Developments",
            "Asia-Pacific regulatory developments covering Singapore EMA/IMDA DC-CFA allocations, Malaysia Johor data-centre electricity tariffs (Suruhanjaya Tenaga / TNB), and Japan METI/OCCTO AI grid queues.",
            apac_events,
        ),
    ]

    for filename, title, desc, subset in feed_specs:
        xml_out = build_rss_xml(title, desc, site_url, f"feeds/{filename}", subset, last_build_rfc, schema)
        (feeds_dir / filename).write_text(xml_out, encoding="utf-8")

    upcoming_deadlines = [d for d in deadlines if d.get("status") == "upcoming"]
    (feeds_dir / "deadlines.ics").write_bytes(
        build_ics_calendar("Compute & Power RegWatch — Upcoming Deadlines", upcoming_deadlines, generated_at)
    )

    # P2-2 & R0-9: per-docket RSS feeds, and per-docket .ics ONLY when the docket has deadlines!
    active_docket_ids = {d["id"] for d in dockets}
    for old_file in list(docket_feeds_dir.iterdir()):
        if old_file.stem not in active_docket_ids:
            old_file.unlink()

    docket_ics_ids: list[str] = []
    for docket in dockets:
        did = docket["id"]
        d_events = [
            e for e in events if e.get("docketId") == did or did in (e.get("secondaryDocketIds") or [])
        ]
        d_deadlines = [
            d for d in deadlines if d.get("docketId") == did or did in (d.get("secondaryDocketIds") or [])
        ]
        d_xml = build_rss_xml(
            f"RegWatch Docket — {docket['docketNumber']}",
            docket["title"],
            site_url,
            f"feeds/dockets/{did}.xml",
            d_events,
            last_build_rfc,
            schema,
            channel_link=f"{site_url.rstrip('/')}/#dockets/{did}",
        )
        (docket_feeds_dir / f"{did}.xml").write_text(d_xml, encoding="utf-8")
        ics_path = docket_feeds_dir / f"{did}.ics"
        if d_deadlines:
            ics_path.write_bytes(build_ics_calendar(f"RegWatch — {docket['docketNumber']}", d_deadlines, generated_at))
            docket_ics_ids.append(did)
        elif ics_path.exists():
            ics_path.unlink()

    if public_scenarios_payload is not None:
        (feeds_dir / "scenarios.json").write_text(
            json.dumps(public_scenarios_payload, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

    latest_dev_date = max((e.get("publishedDate", "") for e in events), default="")
    agencies = sorted(
        {e["agency"] for e in events} | {d["agency"] for d in dockets} | {dl["agency"] for dl in deadlines}
    )

    meta = {
        "schemaVersion": "2.0",
        "siteTitle": "Compute & Power RegWatch",
        "launchDate": LAUNCH_DATE,
        "pipelineModel": _detect_pipeline_model(data_dir.parent),
        "publishBranch": "auto/regwatch-pending",
        "contentFingerprint": content_fp,
        "generatedAt": generated_at,
        "lastBuildDateRfc2822": last_build_rfc,
        "latestDevelopmentDate": latest_dev_date,
        "docketIcsIds": sorted(docket_ics_ids),
        "reviewStats": review_stats,
        "counts": {
            "dockets": len(dockets),
            "events": len(events),
            "verifiedEvents": review_stats["events"]["verified"],
            "computeEvents": sum(1 for e in events if e.get("sector") == "compute"),
            "powerEvents": sum(1 for e in events if e.get("sector") == "power"),
            "crossMarketEvents": sum(1 for e in events if e.get("crossMarket") is True),
            "usEvents": len(us_events),
            "ukEvents": len(uk_events),
            "caEvents": len(ca_events),
            "euEvents": len(eu_events),
            "auEvents": len(au_events),
            "apacEvents": len(apac_events),
            "upcomingDeadlines": len(upcoming_deadlines),
            "activeCollectors": sum(1 for c in sources.get("collectors", []) if c.get("enabled")),
        },
        "agencies": agencies,
    }
    meta_path.write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")

    target_index = index_path if index_path is not None else (data_dir.parent / "index.html")
    if target_index.exists():
        snapshot_html = _render_static_snapshot_html(events, deadlines, schema)
        _inject_snapshot_into_index(target_index, snapshot_html, meta)

    # Generate sitemap.xml automatically (homepage + all public research reports)
    sitemap_path = data_dir.parent / "sitemap.xml"
    if target_index.exists():
        _write_sitemap_xml(sitemap_path, site_url, data_dir, latest_dev_date or generated_at[:10])

    return meta


def _write_sitemap_xml(sitemap_path: Path, site_url: str, data_dir: Path, fallback_lastmod: str) -> None:
    base = site_url.rstrip("/") + "/"
    urlset = ET.Element("urlset", {"xmlns": "http://www.sitemaps.org/schemas/sitemap/0.9"})

    def add_url(loc: str, lastmod: str, changefreq: str, priority: str) -> None:
        u = ET.SubElement(urlset, "url")
        ET.SubElement(u, "loc").text = loc
        if lastmod:
            ET.SubElement(u, "lastmod").text = lastmod
        ET.SubElement(u, "changefreq").text = changefreq
        ET.SubElement(u, "priority").text = priority

    add_url(base, fallback_lastmod, "daily", "1.0")

    research_path = data_dir / "research.json"
    if research_path.exists():
        try:
            rdoc = json.loads(research_path.read_text(encoding="utf-8"))
        except Exception:
            rdoc = {}
        for rep in rdoc.get("reports") or []:
            if rep.get("visibility") != "public":
                continue
            rpath = str(rep.get("reportPath") or "").lstrip("/")
            if not rpath:
                continue
            lastmod = str(rep.get("publishedDate") or rdoc.get("updatedAt") or fallback_lastmod)[:10]
            add_url(base + rpath, lastmod, "monthly", "0.9")

    briefs_path = data_dir / "briefs.json"
    if briefs_path.exists():
        try:
            bdoc = json.loads(briefs_path.read_text(encoding="utf-8"))
        except Exception:
            bdoc = {}
        for br in bdoc.get("briefs") or []:
            if br.get("status") != "published":
                continue
            bpath = str(br.get("briefPath") or "").lstrip("/")
            if not bpath:
                continue
            lastmod = str(br.get("publishedDate") or bdoc.get("updatedAt") or fallback_lastmod)[:10]
            add_url(base + bpath, lastmod, "weekly", "0.8")

    ET.indent(urlset, space="  ")
    xml_bytes = ET.tostring(urlset, encoding="utf-8", xml_declaration=True)
    sitemap_path.write_bytes(xml_bytes + b"\n")


def main() -> int:
    meta = generate_all()
    print(
        f"Generated RSS feeds (all/compute/power/bridge/us/uk/ca/eu/au/apac + {meta['counts']['dockets']} per-docket), "
        f"deadlines.ics + {len(meta['docketIcsIds'])} docket ICS files, and meta.json ({meta['counts']['events']} events)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
