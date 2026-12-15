"""Human verification workflow for Compute & Power RegWatch (Python 3.11 stdlib only).

Commands:
  python scripts/verify.py --queue
  python scripts/verify.py --id <record-id> --by DF
  python scripts/verify.py --id <record-id> --by DF --reject "<reason>"
  python scripts/verify.py --id <deadline-id> --by DF --correct-date YYYY-MM-DD
  python scripts/verify.py --write-queue
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.schema_loader import is_landing_page_url, is_primary_domain, is_valid_iso_date, load_schema

DATA_DIR = ROOT_DIR / "data"
VERIFIED_BY_RE = re.compile(r"^[A-Z]{2,4}$")

# P0-3 high-priority review targets (plus any upcoming deadline in the Dec 15, 2026 - Jan 31, 2027 window)
P03_HIGH_PRIORITY_IDS: set[str] = {
    "evt-2026-12-11-aeso-20mw-threshold-byog1-0mw-bridging",
    "dl-2027-01-19-bis-remote-access-comments",
    "dl-2027-01-08-cftc-nymex-review-ends",
}
P03_WINDOW_START = "2026-12-15"
P03_WINDOW_END = "2027-01-31"

P03_CHECK_NOTES: dict[str, str] = {
    "evt-2026-12-11-aeso-20mw-threshold-byog1-0mw-bridging": (
        "Primary AESO Phase 2A page confirms verbatim: 'lowering the large data centre threshold from 75 MW to 20 MW "
        "in accordance with section 2(2) of the DC Reg, effective December 11, 2026' (following Dec 10 GoA DC Letter); "
        "also states 0 MW BYOG1 bridging and Jan 6, 2027 6-week window."
    ),
    "dl-2027-01-19-bis-remote-access-comments": (
        "Federal Register API & body (FR Doc 2026-23529, 91 FR 74970) confirm verbatim: comments_close_on=2027-01-19 "
        "('must be received by BIS no later than January 19, 2027'; Jan 18 is MLK Day). No clock cutoff stated."
    ),
    "dl-2027-01-08-cftc-nymex-review-ends": (
        "CFTC NYMEX Nov 4, 2026 filing PDF (orgdcmnymexvolexten261105.pdf) confirms verbatim: "
        "'further 60-day extension of the review period until January 8, 2027' (conditional on no competing listing)."
    ),
    "dl-2026-12-15-pjm-2029-30-bra-closes": "PJM Inside Lines (Dec 9) confirms: 'bidding window will close on Dec. 15' (no clock cutoff stated).",
    "dl-2026-12-16-bpa-bp-tc27r-rapid-workshop": "BPA event notice confirms verbatim: 'Wednesday, December 16, 2026 9:00 AM to 4:00 PM' PT (Portland / Webex) & Dec 17 9:00 AM PT.",
    "dl-2026-12-16-ferc-el26-67-pjm-answers": "FERC EL26-67-001 order PDF (HTTP 200, 242 KB) — visually confirm Dec 16, 2026 answer date in PDF.",
    "dl-2026-12-21-ferc-el26-68-spp-show-cause-answers": "Confirm Dec 21, 2026 (5:00 p.m. ET) EL26-68-000 answer deadline following SPP's Nov 20 response under FERC 95-day abeyance order (196 FERC ¶ 61,128).",
    "dl-2026-12-17-acc-aps-rate-case-vote": "Arizona ACC Dec 1 release confirms: 'ACC to Vote on APS Rate Case at December 17, 2026 Open Meeting'.",
    "dl-2026-12-17-ferc-rd27-3-nerc-clo-comments": "FR Doc 2026-23672 confirms verbatim: 'RD27-3-000 ... Comment Date: 5 p.m. ET 12/17/26'.",
    "dl-2026-12-17-puct-open-meeting-audit": "ERCOT Dec 10 release confirms verbatim: 'ERCOT will discuss the reports with the PUCT at its December 17 open meeting'.",
    "dl-2026-12-22-pjm-2029-30-bra-results": "PJM Inside Lines (Dec 9) confirms verbatim: 'results will be reported on Dec. 22 after 4 p.m. Eastern'.",
    "dl-2026-12-28-ferc-er27-520-001-comments": "FR Doc 2026-24951 confirms verbatim: 'ER27-520-001 ... Comment Date: 5 p.m. ET 12/28/26'.",
    "dl-2026-12-31-bis-approved-ic-designer": "FR Doc 2026-06851 confirms verbatim: 'Applications must be received by December 31, 2026'.",
    "dl-2027-01-01-de-enefg-100pct-renewables": "EnEfG § 11 confirms verbatim: 'ab dem 1. Januar 2027 zu 100 Prozent durch Strom aus erneuerbaren Energien'.",
    "dl-2027-01-01-va-gs5-effective": "Virginia SCC PUR-2025-00058 PDF (HTTP 200, 19.8 MB) — confirm Jan 1, 2027 effective date on PDF page 4.",
    "dl-2027-01-06-ca-aeso-byog1-window-opens": "AESO Phase 2A page confirms verbatim: 'plans to open its BYOG1 window on Wednesday, January 6, 2027' (6-week window).",
    "dl-2027-01-07-puco-curtailment-stakeholder": "PUCO Dec 2 bulletin confirms verbatim: 'Thursday, January 7, 2027 at 10 a.m.' (Columbus, OH / ET).",
    "dl-2027-01-08-uk-dsit-nps-data-centres-closes": "GOV.UK consultation page confirms verbatim: 'closes at 11:59pm on 8 January 2027' (Europe/London GMT).",
    "dl-2027-01-15-ferc-er27-531-pjm-fast-energization-comments": "FR Doc 2026-23765 confirms verbatim: 'ER27-531-000 ... Comment Date: 5 p.m. ET 1/15/27'.",
}


def _atomic_write_json(path: Path, payload: Any) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def _days_between(from_iso: str, to_iso: str) -> int | None:
    try:
        d1 = datetime.strptime(from_iso[:10], "%Y-%m-%d")
        d2 = datetime.strptime(to_iso[:10], "%Y-%m-%d")
        return (d2 - d1).days
    except Exception:
        return None


def _is_primary_document_url(url: str | None, schema: dict[str, Any]) -> bool:
    if not url or not isinstance(url, str):
        return False
    return is_primary_domain(url, schema) and not is_landing_page_url(url, schema)


def select_top_signals(
    events: list[dict[str, Any]],
    deadlines: list[dict[str, Any]],
    schema: dict[str, Any],
    today_iso: str,
) -> list[dict[str, Any]]:
    """Mirror js/briefing.js selectTopSignals: prefer verified primary filings, fill up to 3 with unverified."""
    upcoming_by_docket: dict[str, dict[str, Any]] = {}
    for dl in deadlines or []:
        if dl.get("reviewStatus") == "rejected":
            continue
        if dl.get("status") not in ("upcoming", "extended"):
            continue
        dt = dl.get("date") or ""
        if not dt or dt < today_iso:
            continue
        did = dl.get("docketId")
        if not did:
            continue
        prev = upcoming_by_docket.get(did)
        if not prev or dt < prev.get("date", ""):
            upcoming_by_docket[did] = dl

    scored: list[dict[str, Any]] = []
    for ev in events or []:
        if ev.get("reviewStatus") == "rejected":
            continue
        if ev.get("status") in ("superseded", "retracted"):
            continue
        if ev.get("demotedFromTopSignals") is True:
            continue
        if not _is_primary_document_url(ev.get("sourceUrl"), schema):
            continue

        age = _days_between(ev.get("publishedDate", ""), today_iso)
        linked_dl = upcoming_by_docket.get(ev.get("docketId") or "") if ev.get("docketId") else None
        dl_days = _days_between(today_iso, linked_dl["date"]) if linked_dl else None

        score = 0
        if ev.get("featured") is True:
            score += 1000
        if age is not None and age <= 7:
            score += 34
        elif age is not None and age <= 21:
            score += 22
        elif age is not None and age <= 45:
            score += 12
        if dl_days is not None and 0 <= dl_days <= 21:
            score += 36
        elif dl_days is not None and 21 < dl_days <= 35:
            score += 24
        if ev.get("impact") == "high":
            score += 25
        if ev.get("crossMarket"):
            score += 12
        score += round(float(ev.get("relevanceScore") or 0) / 10.0)

        scored.append(
            {
                "ev": ev,
                "linkedDl": linked_dl,
                "score": score,
                "verified": ev.get("reviewStatus") == "verified",
            }
        )

    scored.sort(
        key=lambda item: (
            1 if item["verified"] else 0,
            item["score"],
            item["ev"].get("publishedDate", ""),
            item["ev"].get("id", ""),
        ),
        reverse=True,
    )

    picked: list[dict[str, Any]] = []
    used_agencies: set[str] = set()
    for item in scored:
        if len(picked) >= 3:
            break
        agency = item["ev"].get("agency") or ""
        if agency in used_agencies and len(scored) >= 4:
            continue
        used_agencies.add(agency)
        picked.append(item)
    for item in scored:
        if len(picked) >= 3:
            break
        if item not in picked:
            picked.append(item)
    return picked


def _extract_signal_claim(ev: dict[str, Any], linked_dl: dict[str, Any] | None) -> str:
    if ev.get("id") in P03_CHECK_NOTES:
        return P03_CHECK_NOTES[ev["id"]]
    combined = f"{ev.get('title', '')} {ev.get('whyItMatters', '')}"
    m = re.search(r"(\$[\d,.]+\s*/\s*(?:MW-day|MWh|MVA)|\d[\d,.]*\s*(?:GW|MW)\+?)", combined, re.I)
    if linked_dl:
        return f"Verify headline action & linked {linked_dl['date']} deadline ({ev.get('eventType', 'filing')})"
    if m:
        return f"Verify headline figure ({m.group(1)}) and agency action in primary source"
    return f"Verify headline action and publication date ({ev.get('publishedDate', '')}) in primary source"


def _deadline_claim(dl: dict[str, Any]) -> str:
    if dl.get("id") in P03_CHECK_NOTES:
        return P03_CHECK_NOTES[dl["id"]]
    tz_part = ""
    if dl.get("cutoffTime") and dl.get("cutoffTimezone"):
        tz_part = f" at {dl['cutoffTime']} {dl['cutoffTimezone']}"
    elif dl.get("cutoffTimezone"):
        tz_part = f" ({dl['cutoffTimezone']})"
    return f"Verify date {dl.get('date', '')}{tz_part} ({dl.get('dateCertainty', 'hard')})"


def build_review_queue(
    data_dir: Path = DATA_DIR,
    today_iso: str | None = None,
) -> list[dict[str, Any]]:
    """Build ordered review queue: pending revisions, P0-3 high-priority items, all upcoming deadlines, and Top Signals."""
    today = today_iso or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    schema = load_schema(data_dir / "schema.json")
    events = json.loads((data_dir / "events.json").read_text(encoding="utf-8")).get("events", [])
    deadlines = json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8")).get("deadlines", [])
    state_path = data_dir / "state.json"
    state_doc = json.loads(state_path.read_text(encoding="utf-8")) if state_path.exists() else {}

    events_by_id = {e["id"]: e for e in events if e.get("id")}
    queue: list[dict[str, Any]] = []
    seen_keys: set[tuple[str, str]] = set()

    # 1. Pending revisions on already-verified records (always priority: high)
    for rev in state_doc.get("pendingRevisions") or []:
        if rev.get("status", "pending") != "pending":
            continue
        rid = str(rev.get("recordId") or "")
        key = ("revision", f"{rid}:{rev.get('proposedDate', '')}:{rev.get('proposedTitle', '')}")
        if key in seen_keys:
            continue
        seen_keys.add(key)
        diff_parts: list[str] = []
        if rev.get("proposedDate") and rev.get("proposedDate") != rev.get("currentDate"):
            diff_parts.append(f"date {rev.get('currentDate')} -> {rev.get('proposedDate')}")
        if rev.get("proposedTitle") and rev.get("proposedTitle") != rev.get("currentTitle"):
            diff_parts.append(f"title changed to '{str(rev.get('proposedTitle'))[:70]}'")
        queue.append(
            {
                "priority": "high",
                "recordType": "revision",
                "id": rid,
                "date": str(rev.get("proposedDate") or rev.get("currentDate") or today),
                "agency": str(rev.get("agency") or ""),
                "title": str(rev.get("currentTitle") or rid),
                "sourceUrl": str(rev.get("sourceUrl") or ""),
                "reviewStatus": "pending_revision",
                "claimToCheck": "Collector reported change on verified record: " + ("; ".join(diff_parts) or "metadata changed"),
            }
        )

    # 2. All upcoming / extended deadlines (date >= today, not rejected)
    for dl in deadlines:
        if dl.get("reviewStatus") == "rejected":
            continue
        if dl.get("status") not in ("upcoming", "extended"):
            continue
        dt = str(dl.get("date") or "")
        if not dt or dt < today:
            continue
        dlid = dl["id"]
        in_p03_window = P03_WINDOW_START <= dt <= P03_WINDOW_END
        priority = "high" if (dlid in P03_HIGH_PRIORITY_IDS or in_p03_window) else "normal"
        seen_keys.add(("deadline", dlid))
        queue.append(
            {
                "priority": priority,
                "recordType": "deadline",
                "id": dlid,
                "date": dt,
                "agency": dl.get("agency", ""),
                "title": dl.get("title", ""),
                "sourceUrl": dl.get("sourceUrl", ""),
                "reviewStatus": dl.get("reviewStatus", "needs_review"),
                "claimToCheck": _deadline_claim(dl),
            }
        )

    # 3. Every item currently selected for Top Signals this week
    top_signals = select_top_signals(events, deadlines, schema, today)
    for item in top_signals:
        ev = item["ev"]
        eid = ev["id"]
        if ("signal", eid) in seen_keys:
            continue
        seen_keys.add(("signal", eid))
        linked_dl = item.get("linkedDl")
        sort_date = (linked_dl or {}).get("date") or ev.get("publishedDate") or today
        priority = "high" if eid in P03_HIGH_PRIORITY_IDS else "normal"
        queue.append(
            {
                "priority": priority,
                "recordType": "signal",
                "id": eid,
                "date": sort_date,
                "agency": ev.get("agency", ""),
                "title": ev.get("title", ""),
                "sourceUrl": ev.get("sourceUrl", ""),
                "reviewStatus": ev.get("reviewStatus", "needs_review"),
                "claimToCheck": _extract_signal_claim(ev, linked_dl),
            }
        )

    # 4. Ensure explicit P0-3 event IDs (e.g., AESO even if demoted from Top Signals) stay at top as high priority
    for p03_id in sorted(P03_HIGH_PRIORITY_IDS):
        if p03_id in events_by_id and ("signal", p03_id) not in seen_keys:
            ev = events_by_id[p03_id]
            if ev.get("reviewStatus") == "rejected":
                continue
            seen_keys.add(("signal", p03_id))
            queue.append(
                {
                    "priority": "high",
                    "recordType": "signal",
                    "id": p03_id,
                    "date": ev.get("publishedDate", today),
                    "agency": ev.get("agency", ""),
                    "title": ev.get("title", ""),
                    "sourceUrl": ev.get("sourceUrl", ""),
                    "reviewStatus": ev.get("reviewStatus", "needs_review"),
                    "claimToCheck": _extract_signal_claim(ev, None),
                }
            )

    # Sort: high priority first (revisions first, then soonest date), then normal priority (soonest date)
    type_rank = {"revision": 0, "signal": 1, "deadline": 2}
    queue.sort(
        key=lambda row: (
            0 if row["priority"] == "high" else 1,
            0 if row["recordType"] == "revision" else 1,
            row["date"],
            type_rank.get(row["recordType"], 9),
            row["id"],
        )
    )
    return queue


def render_review_queue_markdown(
    queue: list[dict[str, Any]],
    generated_at: str | None = None,
) -> str:
    stamp = generated_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    high_items = [q for q in queue if q["priority"] == "high"]
    normal_items = [q for q in queue if q["priority"] != "high"]
    unverified_cnt = sum(1 for q in queue if q["reviewStatus"] != "verified")

    lines = [
        "# RegWatch Human Review Queue",
        "",
        f"Generated: `{stamp}` · Total queued: **{len(queue)}** ({len(high_items)} high-priority, {unverified_cnt} awaiting review).",
        "",
        "Quick commands:",
        "- Verify a record: `python scripts/verify.py --id <record-id> --by DF`",
        "- Correct a deadline date and verify: `python scripts/verify.py --id <deadline-id> --by DF --correct-date YYYY-MM-DD`",
        "- Reject and hide a record: `python scripts/verify.py --id <record-id> --by DF --reject \"<reason>\"`",
        "",
    ]

    def _emit_table(title: str, items: list[dict[str, Any]]) -> None:
        lines.append(f"## {title} ({len(items)})")
        lines.append("")
        if not items:
            lines.append("_None._")
            lines.append("")
            return
        lines.append("| Priority | Type | Date | Status | ID | Title | Claim to Check | Source |")
        lines.append("| --- | --- | --- | --- | --- | --- | --- | --- |")
        for row in items:
            t_clean = str(row["title"]).replace("|", "\\|")
            c_clean = str(row["claimToCheck"]).replace("|", "\\|")
            src = row["sourceUrl"]
            src_md = f"[Source]({src})" if src else "—"
            lines.append(
                f"| `{row['priority']}` | `{row['recordType']}` | `{row['date']}` | `{row['reviewStatus']}` "
                f"| `{row['id']}` | {t_clean} | {c_clean} | {src_md} |"
            )
        lines.append("")

    _emit_table("High Priority (P0-3 & Pending Revisions)", high_items)
    _emit_table("Upcoming Deadlines & Top Signals", normal_items)
    return "\n".join(lines)


def write_review_queue(data_dir: Path = DATA_DIR, today_iso: str | None = None) -> Path:
    queue = build_review_queue(data_dir=data_dir, today_iso=today_iso)
    out_path = data_dir / "REVIEW_QUEUE.md"
    out_path.write_text(render_review_queue_markdown(queue), encoding="utf-8")
    return out_path


def verify_record(
    record_id: str,
    by: str,
    data_dir: Path = DATA_DIR,
    reject_reason: str | None = None,
    correct_date: str | None = None,
    rebuild_feeds: bool = True,
) -> dict[str, Any]:
    """Verify, reject, or correct-date a record in events.json or deadlines.json."""
    if not VERIFIED_BY_RE.match(by or ""):
        raise ValueError(f"--by must be 2-4 uppercase initials (e.g. DF), got '{by}'.")
    if correct_date and not is_valid_iso_date(correct_date):
        raise ValueError(f"--correct-date must be a valid YYYY-MM-DD date, got '{correct_date}'.")
    if reject_reason is not None and not reject_reason.strip():
        raise ValueError("--reject requires a non-empty reason string.")
    if reject_reason and correct_date:
        raise ValueError("Cannot combine --reject and --correct-date.")

    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    today_iso = now_dt.strftime("%Y-%m-%d")

    events_path = data_dir / "events.json"
    deadlines_path = data_dir / "deadlines.json"
    changelog_path = data_dir / "changelog.json"
    state_path = data_dir / "state.json"

    events_doc = json.loads(events_path.read_text(encoding="utf-8"))
    deadlines_doc = json.loads(deadlines_path.read_text(encoding="utf-8"))

    target_type: str | None = None
    target_rec: dict[str, Any] | None = None
    for dl in deadlines_doc.get("deadlines", []):
        if dl.get("id") == record_id:
            target_type = "deadline"
            target_rec = dl
            break
    if target_rec is None:
        for ev in events_doc.get("events", []):
            if ev.get("id") == record_id:
                target_type = "event"
                target_rec = ev
                break
    if target_rec is None or target_type is None:
        raise KeyError(f"Record ID '{record_id}' not found in events.json or deadlines.json.")

    if correct_date and target_type != "deadline":
        raise ValueError("--correct-date can only be used on a deadline record.")

    old_date: str | None = None
    if reject_reason:
        target_rec["reviewStatus"] = "rejected"
        target_rec["rejectedReason"] = reject_reason.strip()
        target_rec["rejectedBy"] = by
        target_rec["rejectedAt"] = now_iso
        target_rec["verifiedBy"] = None
        target_rec["verifiedAt"] = None
    else:
        if correct_date:
            old_date = str(target_rec.get("date") or "")
            target_rec["date"] = correct_date
            if target_rec.get("status") in ("upcoming", "passed"):
                target_rec["status"] = "upcoming" if correct_date >= today_iso else "passed"
        target_rec["reviewStatus"] = "verified"
        target_rec["verifiedBy"] = by
        target_rec["verifiedAt"] = now_iso
        target_rec.pop("rejectedReason", None)
        target_rec.pop("rejectedBy", None)
        target_rec.pop("rejectedAt", None)

    if target_type == "deadline":
        deadlines_doc["deadlines"] = sorted(
            deadlines_doc["deadlines"],
            key=lambda d: (d.get("date", ""), d.get("id", "")),
        )
        _atomic_write_json(deadlines_path, deadlines_doc)
    else:
        _atomic_write_json(events_path, events_doc)

    # Resolve any matching pending revisions in state.json
    if state_path.exists():
        state_doc = json.loads(state_path.read_text(encoding="utf-8"))
        changed_state = False
        for rev in state_doc.get("pendingRevisions") or []:
            if rev.get("recordId") == record_id and rev.get("status", "pending") == "pending":
                rev["status"] = "resolved"
                rev["resolvedBy"] = by
                rev["resolvedAt"] = now_iso
                changed_state = True
        if changed_state:
            _atomic_write_json(state_path, state_doc)

    # Log date corrections to changelog.json
    if correct_date and old_date and old_date != correct_date and changelog_path.exists():
        changelog_doc = json.loads(changelog_path.read_text(encoding="utf-8"))
        entries = changelog_doc.setdefault("entries", [])
        short_title = str(target_rec.get("title") or record_id)[:80]
        entries.insert(
            0,
            {
                "date": today_iso,
                "category": "Correction",
                "summary": f"Corrected {target_rec.get('agency', '')} deadline date from {old_date} to {correct_date} after primary-source verification.".strip(),
                "description": (
                    f"Updated deadline '{short_title}' ({record_id}) from {old_date} to {correct_date} "
                    f"and marked verified by {by} against {target_rec.get('sourceUrl') or 'the primary source'}."
                ),
                "previousWording": f"Date: {old_date}",
                "recordId": record_id,
            },
        )
        _atomic_write_json(changelog_path, changelog_doc)

    write_review_queue(data_dir=data_dir)

    if rebuild_feeds:
        from scripts.build_feeds import generate_all as build_feeds

        target_feeds = ROOT_DIR / "feeds" if data_dir.resolve() == DATA_DIR.resolve() else data_dir / "feeds"
        target_index = ROOT_DIR / "index.html" if data_dir.resolve() == DATA_DIR.resolve() else data_dir / "index.html"
        build_feeds(data_dir=data_dir, feeds_dir=target_feeds, index_path=target_index)

    return {
        "recordType": target_type,
        "id": record_id,
        "reviewStatus": target_rec["reviewStatus"],
        "by": by,
        "at": now_iso,
        "oldDate": old_date,
        "newDate": correct_date,
    }


def _print_queue(queue: list[dict[str, Any]], as_json: bool = False) -> None:
    if as_json:
        print(json.dumps(queue, indent=2, ensure_ascii=False))
        return
    if not queue:
        print("Review queue is empty.")
        return
    for idx, row in enumerate(queue, 1):
        pri = row["priority"].upper()
        print(f"[{idx:02d}] [{pri}] ({row['recordType']}) {row['date']} | {row['id']} | status={row['reviewStatus']}")
        print(f"     Title : {row['title']}")
        print(f"     Check : {row['claimToCheck']}")
        print(f"     Source: {row['sourceUrl'] or '—'}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify, reject, or inspect the RegWatch human review queue.")
    parser.add_argument("--queue", action="store_true", help="Print the review queue (upcoming deadlines + Top Signals).")
    parser.add_argument("--json", action="store_true", help="Output --queue as JSON.")
    parser.add_argument("--write-queue", action="store_true", help="Write data/REVIEW_QUEUE.md.")
    parser.add_argument("--id", dest="record_id", help="Record ID in events.json or deadlines.json.")
    parser.add_argument("--by", help="Reviewer initials (2-4 uppercase letters, e.g. DF).")
    parser.add_argument("--reject", dest="reject_reason", help="Reject and hide the record with a reason.")
    parser.add_argument("--correct-date", help="Update a deadline date (YYYY-MM-DD), log to changelog, and verify.")
    parser.add_argument("--today", help="Override today's ISO date (YYYY-MM-DD) for queue filtering.")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR, help="Path to data directory.")
    parser.add_argument("--no-feeds", action="store_true", help="Skip regenerating feeds/meta after update.")
    args = parser.parse_args(argv)

    if args.queue:
        queue = build_review_queue(data_dir=args.data_dir, today_iso=args.today)
        _print_queue(queue, as_json=args.json)
        return 0

    if args.write_queue:
        out = write_review_queue(data_dir=args.data_dir, today_iso=args.today)
        print(f"Wrote review queue to {out}")
        return 0

    if args.record_id:
        if not args.by:
            parser.error("--by <INITIALS> is required when using --id.")
        res = verify_record(
            record_id=args.record_id,
            by=args.by,
            data_dir=args.data_dir,
            reject_reason=args.reject_reason,
            correct_date=args.correct_date,
            rebuild_feeds=not args.no_feeds,
        )
        print(
            f"Updated {res['recordType']} '{res['id']}' -> {res['reviewStatus']} "
            f"(by {res['by']} at {res['at']}"
            + (f", date {res['oldDate']} -> {res['newDate']}" if res.get("newDate") else "")
            + ")."
        )
        return 0

    parser.print_help()
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
