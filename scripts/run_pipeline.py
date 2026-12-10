"""Daily orchestration pipeline: collect -> dedup -> pre-filter -> Gemini AI triage -> save -> validate -> feeds."""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Support running as `python scripts/run_pipeline.py`
ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.ai_processor import analyze_candidate
from scripts.build_feeds import generate_all as build_feeds
from scripts.collectors import RawCandidate, pre_score_candidate
from scripts.collectors import federal_register, regulations_gov, rss_and_web
from scripts.validate import validate_data_dir

DATA_DIR = ROOT_DIR / "data"


def _slugify(text: str, max_len: int = 48) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:max_len].strip("-") or "item"


def _run_collector(cfg: dict[str, Any], since_days: int) -> list[RawCandidate]:
    ctype = cfg.get("type")
    if ctype == "federal_register":
        return federal_register.collect(cfg, since_days=since_days)
    if ctype == "regulations_gov":
        return regulations_gov.collect(cfg, since_days=since_days)
    if ctype == "rss":
        return rss_and_web.collect_rss(cfg, since_days=since_days)
    if ctype in ("html_list", "ercot_list"):
        return rss_and_web.collect_html_list(cfg, since_days=since_days)
    if ctype == "google_news_rss":
        return rss_and_web.collect_google_news_rss(cfg, since_days=since_days)
    raise ValueError(f"Unknown collector type: {ctype}")


def _write_report(report_path: Path, summary: dict[str, Any]) -> None:
    lines = [
        "# Compute & Power RegWatch — Pipeline Run Report",
        "",
        f"- **Run Timestamp (UTC):** `{summary['runAt']}`",
        f"- **Mode:** `{'DRY RUN' if summary['dryRun'] else 'LIVE'}` | `{'MOCK LLM' if summary['mockLlm'] else 'AI LLM'}`",
        f"- **Raw Candidates Fetched:** {summary['rawCount']}",
        f"- **New Candidates After Dedup:** {summary['newCount']}",
        f"- **Passed Keyword Pre-Filter:** {summary['preFilteredCount']}",
        f"- **Published (Score >= {summary['threshold']}):** {len(summary['addedEvents'])}",
        f"- **Deadlines Added:** {len(summary['addedDeadlines'])}",
        "",
        "## Collector Health",
        "",
        "| Collector | Status | Items | Detail |",
        "| --- | --- | ---: | --- |",
    ]
    for cid, info in summary["collectorHealth"].items():
        lines.append(f"| `{cid}` | {info['status']} | {info['count']} | {info.get('detail', '')} |")

    if summary["addedEvents"]:
        lines.extend(["", "## Newly Added Developments", ""])
        for ev in summary["addedEvents"]:
            lines.append(
                f"- **[{ev['agency']}] {ev['title']}** (`{ev['publishedDate']}`, score `{ev['relevanceScore']}`) — "
                f"[Primary Source]({ev['sourceUrl']})"
            )
    else:
        lines.extend(["", "_No new developments crossed the relevance threshold in this run._"])

    report_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def run_pipeline(
    since_days: int = 3,
    dry_run: bool = False,
    mock_llm: bool = False,
    skip_network: bool = False,
    max_ai_calls: int = 25,
    data_dir: Path = DATA_DIR,
) -> dict[str, Any]:
    sources_cfg = json.loads((data_dir / "sources.json").read_text(encoding="utf-8"))
    dockets_doc = json.loads((data_dir / "dockets.json").read_text(encoding="utf-8"))
    events_doc = json.loads((data_dir / "events.json").read_text(encoding="utf-8"))
    deadlines_doc = json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8"))
    state_doc = json.loads((data_dir / "state.json").read_text(encoding="utf-8"))

    threshold = int(sources_cfg.get("relevanceThreshold", 65))
    keywords_cfg = sources_cfg.get("keywords", {})
    seen_urls: set[str] = set(state_doc.get("seenUrls", []))
    seen_hashes: set[str] = set(state_doc.get("seenHashes", []))

    raw_candidates: list[RawCandidate] = []
    collector_health: dict[str, dict[str, Any]] = {}

    if skip_network:
        collector_health["offline-sample"] = {"status": "ok", "count": 1, "detail": "synthetic offline smoke candidate"}
        raw_candidates.append(
            RawCandidate(
                source_id="offline:smoke-1",
                title="CFTC Staff Advisory on Compute Futures Benchmark Integrity and Core Principle 3",
                url="https://www.cftc.gov/PressRoom/PressReleases/example-smoke-test",
                published_date=datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                agency="CFTC",
                jurisdiction="Federal (US)",
                raw_text="Staff guidance addressing GPU rental index futures benchmarks, data center power constraints, and CEA Core Principle 3.",
                source_name="CFTC Press Room (Offline Smoke Test)",
                hint_sector="compute",
                document_type="Staff Advisory",
            )
        )
    else:
        for cfg in sources_cfg.get("collectors", []):
            cid = cfg["id"]
            if not cfg.get("enabled", True):
                collector_health[cid] = {"status": "disabled", "count": 0, "detail": "disabled in sources.json"}
                continue
            try:
                items = _run_collector(cfg, since_days=since_days)
                raw_candidates.extend(items)
                collector_health[cid] = {"status": "ok", "count": len(items), "detail": ""}
            except Exception as exc:
                collector_health[cid] = {"status": "error", "count": 0, "detail": str(exc)[:180]}

    # Deduplicate
    fresh_candidates: list[RawCandidate] = []
    batch_urls: set[str] = set()
    batch_hashes: set[str] = set()
    for cand in raw_candidates:
        chash = cand.content_hash()
        if cand.url in seen_urls or cand.url in batch_urls or chash in seen_hashes or chash in batch_hashes:
            continue
        batch_urls.add(cand.url)
        batch_hashes.add(chash)
        fresh_candidates.append(cand)

    # Keyword pre-filter
    pre_filtered: list[tuple[int, RawCandidate]] = []
    for cand in fresh_candidates:
        keep, kscore, _hits = pre_score_candidate(cand, keywords_cfg)
        if keep:
            pre_filtered.append((kscore, cand))
    pre_filtered.sort(key=lambda pair: pair[0], reverse=True)

    existing_event_ids = {e["id"] for e in events_doc["events"]}
    existing_dl_ids = {d["id"] for d in deadlines_doc["deadlines"]}
    dockets_by_id = {d["id"]: d for d in dockets_doc["dockets"]}

    added_events: list[dict[str, Any]] = []
    added_deadlines: list[dict[str, Any]] = []
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    today_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    for _kscore, cand in pre_filtered[:max_ai_calls]:
        try:
            analysis = analyze_candidate(cand, dockets_doc["dockets"], mock_llm=mock_llm)
        except Exception as exc:
            print(f"[warn] AI analysis failed for {cand.url}: {exc}", file=sys.stderr)
            continue

        # Record as seen so rejected noise is not re-billed every day
        seen_urls.add(cand.url)
        seen_hashes.add(cand.content_hash())

        if analysis["relevanceScore"] < threshold:
            continue

        base_id = f"evt-{cand.published_date}-{_slugify(cand.agency)}-{_slugify(cand.title, 36)}"
        eid = base_id
        suffix = 2
        while eid in existing_event_ids:
            eid = f"{base_id}-{suffix}"
            suffix += 1
        existing_event_ids.add(eid)

        event_record = {
            "id": eid,
            "docketId": analysis["matchedDocketId"],
            "title": cand.title,
            "publishedDate": cand.published_date,
            "ingestedAt": now_iso,
            "agency": analysis["agency"],
            "jurisdiction": cand.jurisdiction,
            "sector": analysis["sector"],
            "crossMarket": analysis["crossMarket"],
            "eventType": analysis["eventType"],
            "impact": analysis["impact"],
            "summary": analysis["summary"],
            "keyTakeaways": analysis["keyTakeaways"],
            "whyItMatters": analysis["whyItMatters"],
            "sourceName": cand.source_name,
            "sourceUrl": cand.url,
            "reviewStatus": "ai_generated",
            "relevanceScore": analysis["relevanceScore"],
            "tags": analysis["tags"],
        }
        added_events.append(event_record)

        # Update parent docket lastUpdated timestamp if linked
        if analysis["matchedDocketId"] and analysis["matchedDocketId"] in dockets_by_id:
            parent = dockets_by_id[analysis["matchedDocketId"]]
            if cand.published_date > parent.get("lastUpdated", ""):
                parent["lastUpdated"] = cand.published_date

        # Add any explicitly extracted deadlines
        for dl in analysis.get("extractedDeadlines", []):
            dl_id = f"dl-{dl['date']}-{_slugify(analysis['agency'])}-{_slugify(dl['title'], 32)}"
            if dl_id in existing_dl_ids:
                continue
            existing_dl_ids.add(dl_id)
            added_deadlines.append(
                {
                    "id": dl_id,
                    "docketId": analysis["matchedDocketId"],
                    "title": dl["title"],
                    "date": dl["date"],
                    "deadlineType": dl["deadlineType"],
                    "agency": analysis["agency"],
                    "sector": analysis["sector"],
                    "status": "upcoming" if dl["date"] >= today_iso else "passed",
                    "notes": dl["notes"],
                    "sourceUrl": cand.url,
                }
            )

    summary = {
        "runAt": now_iso,
        "dryRun": dry_run,
        "mockLlm": mock_llm,
        "threshold": threshold,
        "rawCount": len(raw_candidates),
        "newCount": len(fresh_candidates),
        "preFilteredCount": len(pre_filtered),
        "addedEvents": added_events,
        "addedDeadlines": added_deadlines,
        "collectorHealth": collector_health,
    }

    if not dry_run:
        events_doc["events"] = sorted(
            added_events + events_doc["events"],
            key=lambda e: (e.get("publishedDate", ""), e.get("id", "")),
            reverse=True,
        )
        deadlines_doc["deadlines"] = sorted(
            deadlines_doc["deadlines"] + added_deadlines,
            key=lambda d: (d.get("date", ""), d.get("id", "")),
        )
        # Auto-refresh passed/upcoming status on existing deadlines
        for dl in deadlines_doc["deadlines"]:
            if dl.get("status") == "upcoming" and dl.get("date", "") < today_iso:
                dl["status"] = "passed"

        state_doc["lastRunAt"] = now_iso
        state_doc["seenUrls"] = sorted(seen_urls)[-5000:]
        state_doc["seenHashes"] = sorted(seen_hashes)[-5000:]
        state_doc["collectorHealth"] = collector_health

        (data_dir / "dockets.json").write_text(json.dumps(dockets_doc, indent=2) + "\n", encoding="utf-8")
        (data_dir / "events.json").write_text(json.dumps(events_doc, indent=2) + "\n", encoding="utf-8")
        (data_dir / "deadlines.json").write_text(json.dumps(deadlines_doc, indent=2) + "\n", encoding="utf-8")
        (data_dir / "state.json").write_text(json.dumps(state_doc, indent=2) + "\n", encoding="utf-8")

        errors = validate_data_dir(data_dir)
        if errors:
            raise RuntimeError(f"Post-pipeline validation failed: {errors}")

        build_feeds(data_dir=data_dir)
        _write_report(ROOT_DIR / "UPDATE_REPORT.md", summary)

    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Compute & Power RegWatch ingestion pipeline.")
    parser.add_argument("--since-days", type=int, default=3, help="Lookback window in days (default: 3).")
    parser.add_argument("--dry-run", action="store_true", help="Run without modifying data/*.json files.")
    parser.add_argument("--mock-llm", action="store_true", help="Use deterministic offline analyzer instead of API.")
    parser.add_argument("--skip-network", action="store_true", help="Use synthetic offline item instead of live HTTP.")
    parser.add_argument("--max-ai-calls", type=int, default=25, help="Cap LLM calls per run (default: 25).")
    args = parser.parse_args()

    result = run_pipeline(
        since_days=args.since_days,
        dry_run=args.dry_run,
        mock_llm=args.mock_llm,
        skip_network=args.skip_network,
        max_ai_calls=args.max_ai_calls,
    )
    print(
        f"Pipeline finished ({'DRY RUN' if args.dry_run else 'SAVED'}): "
        f"raw={result['rawCount']}, new={result['newCount']}, "
        f"pre_filtered={result['preFilteredCount']}, added_events={len(result['addedEvents'])}, "
        f"added_deadlines={len(result['addedDeadlines'])}."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
