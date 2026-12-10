"""Generate static RSS 2.0 XML feeds (feeds/*.xml) and frontend metadata (data/meta.json)."""

from __future__ import annotations

import email.utils
import json
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
FEEDS_DIR = ROOT_DIR / "feeds"

DEFAULT_SITE_URL = "https://dfriedman.github.io/compute-power-regwatch/"


def _rfc2822(date_str: str) -> str:
    try:
        dt = datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        dt = datetime.now(timezone.utc)
    return email.utils.format_datetime(dt)


def build_rss_xml(
    title: str,
    description: str,
    site_url: str,
    self_path: str,
    events: list[dict[str, Any]],
) -> str:
    rss = ET.Element("rss", {"version": "2.0", "xmlns:atom": "http://www.w3.org/2005/Atom"})
    channel = ET.SubElement(rss, "channel")
    ET.SubElement(channel, "title").text = title
    ET.SubElement(channel, "link").text = site_url
    ET.SubElement(channel, "description").text = description
    ET.SubElement(channel, "language").text = "en-us"
    ET.SubElement(channel, "lastBuildDate").text = email.utils.format_datetime(datetime.now(timezone.utc))
    ET.SubElement(
        channel,
        "atom:link",
        {"href": f"{site_url.rstrip('/')}/{self_path.lstrip('/')}", "rel": "self", "type": "application/rss+xml"},
    )

    sorted_events = sorted(events, key=lambda e: (e.get("publishedDate", ""), e.get("id", "")), reverse=True)
    for ev in sorted_events[:50]:
        item = ET.SubElement(channel, "item")
        ET.SubElement(item, "title").text = f"[{ev['agency']}] {ev['title']}"
        ET.SubElement(item, "link").text = ev["sourceUrl"]
        guid = ET.SubElement(item, "guid", {"isPermaLink": "false"})
        guid.text = ev["id"]
        ET.SubElement(item, "pubDate").text = _rfc2822(ev.get("publishedDate", ""))
        ET.SubElement(item, "category").text = ev.get("sector", "regulatory")

        bullets = "\n".join(f"- {b}" for b in ev.get("keyTakeaways", []))
        desc = f"{ev.get('summary', '')}\n\nKey Takeaways:\n{bullets}"
        if ev.get("whyItMatters"):
            desc += f"\n\nWhy It Matters: {ev['whyItMatters']}"
        desc += f"\n\nPrimary Source ({ev.get('sourceName', 'Official')}): {ev['sourceUrl']}"
        ET.SubElement(item, "description").text = desc

    ET.indent(rss, space="  ")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(rss, encoding="unicode") + "\n"


def generate_all(data_dir: Path = DATA_DIR, feeds_dir: Path = FEEDS_DIR, site_url: str = DEFAULT_SITE_URL) -> dict[str, Any]:
    dockets = json.loads((data_dir / "dockets.json").read_text(encoding="utf-8")).get("dockets", [])
    events = json.loads((data_dir / "events.json").read_text(encoding="utf-8")).get("events", [])
    deadlines = json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8")).get("deadlines", [])
    sources = json.loads((data_dir / "sources.json").read_text(encoding="utf-8"))
    state = json.loads((data_dir / "state.json").read_text(encoding="utf-8"))

    feeds_dir.mkdir(parents=True, exist_ok=True)

    feed_specs = [
        (
            "all.xml",
            "Compute & Power RegWatch — All Regulatory Developments",
            "Automated US regulatory intelligence covering compute derivatives (CFTC) and related power markets (FERC, ERCOT, PJM, key PUCs).",
            events,
        ),
        (
            "compute.xml",
            "Compute & Power RegWatch — Compute Markets & Derivatives",
            "US regulatory filings, RFCs, and DCM actions affecting compute derivatives, GPU indices, and market structure.",
            [e for e in events if e.get("sector") == "compute" or e.get("crossMarket")],
        ),
        (
            "power.xml",
            "Compute & Power RegWatch — Power Markets & Large-Load Tariffs",
            "FERC, ERCOT, PJM, and state PUC proceedings on co-location, large-load interconnection, and data center tariffs.",
            [e for e in events if e.get("sector") == "power" or e.get("crossMarket")],
        ),
    ]

    for filename, title, desc, subset in feed_specs:
        xml_out = build_rss_xml(title, desc, site_url, f"feeds/{filename}", subset)
        (feeds_dir / filename).write_text(xml_out, encoding="utf-8")

    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    upcoming_deadlines = [d for d in deadlines if d.get("status") == "upcoming" and d.get("date", "") >= today]
    agencies = sorted({e["agency"] for e in events} | {d["agency"] for d in dockets})

    meta = {
        "schemaVersion": "1.0",
        "siteTitle": "Compute & Power RegWatch",
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "lastPipelineRun": state.get("lastRunAt"),
        "counts": {
            "dockets": len(dockets),
            "events": len(events),
            "computeEvents": sum(1 for e in events if e.get("sector") == "compute"),
            "powerEvents": sum(1 for e in events if e.get("sector") == "power"),
            "crossMarketEvents": sum(1 for e in events if e.get("crossMarket")),
            "upcomingDeadlines": len(upcoming_deadlines),
            "activeCollectors": sum(1 for c in sources.get("collectors", []) if c.get("enabled")),
        },
        "agencies": agencies,
        "collectorHealth": state.get("collectorHealth", {}),
    }
    (data_dir / "meta.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    return meta


def main() -> int:
    meta = generate_all()
    print(
        f"Generated feeds/all.xml, feeds/compute.xml, feeds/power.xml and data/meta.json "
        f"({meta['counts']['events']} events, {meta['counts']['dockets']} dockets)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
