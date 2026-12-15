"""Generate a Monday-morning Substack weekly roundup draft for Buy the Rumor; Sell the News.
Primary filings & agency actions appear first (grouped by Compute Derivatives and Power Markets),
followed by a short 'In the News' secondary-coverage section and the next 14 days of catalysts."""

from __future__ import annotations

import argparse
import json
import sys
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.schema_loader import is_primary_domain, load_schema

DATA_DIR = ROOT_DIR / "data"
DIGESTS_DIR = ROOT_DIR / "digests"
SITE_URL = "https://dfriedman.github.io/compute-power-regwatch/"


def _event_links_md(ev: dict[str, Any]) -> str:
    parts: list[str] = []
    surl = ev.get("sourceUrl") or ""
    sname = ev.get("sourceName") or "Primary source"
    if surl.startswith("https://"):
        parts.append(f"[{sname}]({surl})")
    if ev.get("id"):
        ev_url = f"{SITE_URL}#feed/{urllib.parse.quote(ev['id'], safe='')}"
        parts.append(f"[RegWatch entry]({ev_url})")
    if ev.get("docketId"):
        dk_url = f"{SITE_URL}#dockets/{urllib.parse.quote(ev['docketId'], safe='')}"
        parts.append(f"[Docket]({dk_url})")
    return " · ".join(parts)


def build_weekly_digest(
    data_dir: Path = DATA_DIR,
    out_dir: Path = DIGESTS_DIR,
    reference_date: datetime | None = None,
    lookback_days: int = 7,
    horizon_days: int = 14,
) -> Path:
    now = reference_date or datetime.now(timezone.utc)
    iso_year, iso_week, _ = now.isocalendar()
    today_iso = now.strftime("%Y-%m-%d")
    since_iso = (now - timedelta(days=lookback_days)).strftime("%Y-%m-%d")
    horizon_iso = (now + timedelta(days=horizon_days)).strftime("%Y-%m-%d")

    schema = load_schema(data_dir / "schema.json")
    events = json.loads((data_dir / "events.json").read_text(encoding="utf-8")).get("events", [])
    deadlines = json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8")).get("deadlines", [])
    changelog_path = data_dir / "changelog.json"
    changelog = (
        json.loads(changelog_path.read_text(encoding="utf-8")).get("entries", [])
        if changelog_path.exists()
        else []
    )

    recent_active = sorted(
        [
            ev
            for ev in events
            if ev.get("status", "active") != "retracted"
            and ev.get("reviewStatus") != "rejected"
            and (ev.get("publishedDate") or "") >= since_iso
        ],
        key=lambda e: (e.get("publishedDate", ""), e.get("relevanceScore", 0)),
        reverse=True,
    )

    primary_events = [ev for ev in recent_active if is_primary_domain(ev.get("sourceUrl", ""), schema)]
    secondary_events = [ev for ev in recent_active if not is_primary_domain(ev.get("sourceUrl", ""), schema)]

    primary_compute = [ev for ev in primary_events if ev.get("sector") == "compute"]
    primary_power = [ev for ev in primary_events if ev.get("sector") != "compute"]

    all_upcoming = sorted(
        [
            d
            for d in deadlines
            if d.get("status") in ("upcoming", "extended")
            and d.get("reviewStatus") != "rejected"
            and (d.get("date") or "") >= today_iso
        ],
        key=lambda d: d.get("date", ""),
    )
    near_deadlines = [d for d in all_upcoming if (d.get("date") or "") <= horizon_iso]
    shown_deadlines = near_deadlines if near_deadlines else all_upcoming[:4]
    deadlines_heading = (
        f"## Next {horizon_days} Days — Catalysts & Deadlines"
        if near_deadlines
        else "## Next Catalysts & Deadlines to Watch"
    )

    recent_corrections = [
        c
        for c in changelog
        if c.get("changeType") in ("corrected", "retracted")
        and (c.get("date") or "") >= since_iso
        and c.get("recordId") != "regwatch-relaunch"
    ]

    lines: list[str] = [
        f"# Compute & Power RegWatch — Weekly Roundup ({iso_year}-W{iso_week:02d})",
        "",
        f"*Covering {since_iso} to {today_iso} · Copy-paste into Substack and add your intro below.*",
        "",
        "> **[Add your 2–3 sentence take here:** What was the one development this week that actually moved the needle for compute pricing, credit, or grid access?]",
        "",
        "---",
        "",
        "## Primary Filings & Agency Actions",
        "",
    ]

    if not primary_events:
        lines.extend(["*No new primary regulator or exchange filings in the past 7 days.*", ""])
    else:
        for subheading, group in (
            ("### Compute Derivatives (CFTC, FCA, ESMA & Exchanges)", primary_compute),
            ("### Power Markets & Large-Load Rules (US, UK, Canada & EU)", primary_power),
        ):
            if not group:
                continue
            lines.extend([subheading, ""])
            for ev in group:
                lead = ev.get("whyItMatters") or ev.get("summary") or ""
                links_md = _event_links_md(ev)
                bridge_tag = " · *Cross-Market Bridge*" if ev.get("crossMarket") else ""
                reg = ev.get("region") or "US"
                reg_prefix = f"{reg} · " if reg != "US" else ""
                lines.append(f"- **[{reg_prefix}{ev['agency']}] {ev['title']}** ({ev['publishedDate']}{bridge_tag})")
                if lead:
                    lines.append(f"  {lead}")
                if links_md:
                    lines.append(f"  {links_md}")
                lines.append("")

    if secondary_events:
        lines.extend(["## In the News", ""])
        for ev in secondary_events:
            lead = ev.get("whyItMatters") or ev.get("summary") or ""
            surl = ev.get("sourceUrl") or ""
            title_md = f"[{ev['title']}]({surl})" if surl.startswith("https://") else ev["title"]
            lines.append(f"- **{title_md}** ({ev['publishedDate']}) — {lead}")
        lines.append("")

    lines.extend([deadlines_heading, ""])
    if shown_deadlines:
        for dl in shown_deadlines:
            cert = dl.get("dateCertainty", "hard")
            prefix = "~" if cert in ("target", "estimated") else ""
            surl = dl.get("sourceUrl") or ""
            src_part = f" ([source]({surl}))" if surl.startswith("https://") else ""
            note = f" — {dl['notes']}" if dl.get("notes") else ""
            lines.append(f"- **{prefix}{dl['date']} — [{dl['agency']}] {dl['title']}**{note}{src_part}")
    else:
        lines.append("*No upcoming deadlines currently tracked.*")
    lines.append("")

    if recent_corrections:
        lines.extend(["## Corrections", ""])
        for corr in recent_corrections:
            lines.append(f"- `{corr['date']}`: {corr['description']}")
        lines.append("")

    lines.extend(
        [
            "---",
            "",
            f"*Explore all tracked dockets, filter to primary filings only, or subscribe to the live deadlines calendar at [Compute & Power RegWatch]({SITE_URL}) ([Calendar .ics]({SITE_URL}feeds/deadlines.ics)). Missing a filing or docket? [Send a tip](mailto:dave@davefriedman.co?subject=RegWatch%20Tip).*",
        ]
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{iso_year}-W{iso_week:02d}.md"
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Build weekly Substack Markdown roundup draft.")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--out-dir", type=Path, default=DIGESTS_DIR)
    parser.add_argument("--lookback-days", type=int, default=7)
    parser.add_argument("--horizon-days", type=int, default=14)
    args = parser.parse_args()
    out = build_weekly_digest(
        data_dir=args.data_dir,
        out_dir=args.out_dir,
        lookback_days=args.lookback_days,
        horizon_days=args.horizon_days,
    )
    print(f"Wrote weekly digest draft: {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
