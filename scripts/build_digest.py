"""P2-1: Generate a weekly Monday 'What changed' Markdown digest draft for Dave's Substack.
Never fills the 'Why it matters for compute credit/pricing:' line with AI output."""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
DIGESTS_DIR = ROOT_DIR / "digests"


def build_weekly_digest(
    data_dir: Path = DATA_DIR,
    out_dir: Path = DIGESTS_DIR,
    reference_date: datetime | None = None,
) -> Path:
    now = reference_date or datetime.now(timezone.utc)
    iso_year, iso_week, _ = now.isocalendar()
    since_iso = (now - timedelta(days=7)).strftime("%Y-%m-%d")

    events = json.loads((data_dir / "events.json").read_text(encoding="utf-8")).get("events", [])
    deadlines = json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8")).get("deadlines", [])
    changelog_path = data_dir / "changelog.json"
    changelog = (
        json.loads(changelog_path.read_text(encoding="utf-8")).get("entries", [])
        if changelog_path.exists()
        else []
    )

    verified_recent = [
        ev
        for ev in events
        if ev.get("reviewStatus") == "verified"
        and (ev.get("verifiedAt") or ev.get("publishedDate") or "") >= since_iso
    ]
    upcoming_deadlines = sorted(
        [d for d in deadlines if d.get("status") == "upcoming"],
        key=lambda d: d.get("date", ""),
    )
    recent_corrections = [
        c
        for c in changelog
        if c.get("changeType") in ("corrected", "retracted") and (c.get("date") or "") >= since_iso
    ]

    lines = [
        f"# Compute & Power RegWatch — Weekly Digest Draft ({iso_year}-W{iso_week:02d})",
        "",
        f"_Window: {since_iso} to {now.strftime('%Y-%m-%d')} UTC · Draft for manual editing before Substack publication._",
        "",
        "## Verified Developments (Past 7 Days)",
        "",
    ]

    if verified_recent:
        for ev in sorted(verified_recent, key=lambda e: e.get("publishedDate", ""), reverse=True):
            lines.extend(
                [
                    f"### [{ev['agency']}] {ev['title']} ({ev['publishedDate']})",
                    f"- **Summary:** {ev['summary']}",
                    f"- **Source:** {ev['sourceUrl']}" + (f" (`{ev['documentId']}`)" if ev.get("documentId") else ""),
                    "- **Why it matters for compute credit/pricing:** ",
                    "",
                ]
            )
    else:
        lines.extend(["_No newly verified developments in the past 7 days._", ""])

    lines.extend(["## Upcoming Deadlines & Catalysts", ""])
    if upcoming_deadlines:
        for dl in upcoming_deadlines:
            cert = dl.get("dateCertainty", "hard")
            prefix = "~" if cert in ("target", "estimated") else ""
            lines.append(
                f"- **{prefix}{dl['date']} ({cert}) — [{dl['agency']}] {dl['title']}** — {dl.get('notes', '')} ([source]({dl['sourceUrl']}))"
            )
    else:
        lines.append("_No upcoming deadlines tracked._")

    lines.extend(["", "## Corrections & Retractions", ""])
    if recent_corrections:
        for corr in recent_corrections:
            lines.append(f"- `{corr['date']}` ({corr['changeType']}): {corr['description']}")
    else:
        lines.append("_None in the past 7 days._")

    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{iso_year}-W{iso_week:02d}.md"
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_path


def main() -> int:
    parser = argparse.ArgumentParser(description="Build weekly Markdown digest draft for Substack.")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--out-dir", type=Path, default=DIGESTS_DIR)
    args = parser.parse_args()
    out = build_weekly_digest(args.data_dir, args.out_dir)
    print(f"Wrote weekly digest draft: {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
