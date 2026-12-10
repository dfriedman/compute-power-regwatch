"""Hardened daily pipeline: collect -> dedup -> pre-filter -> Gemini AI -> per-record quarantine -> atomic write."""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import tempfile
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.ai_processor import MalformedLLMOutputError, analyze_candidate
from scripts.build_feeds import generate_all as build_feeds
from scripts.collectors import RawCandidate, federal_register, pre_score_candidate, regulations_gov, rss_and_web
from scripts.collectors.regulations_gov import CollectorSkipped
from scripts.schema_loader import date_appears_in_text, load_schema
from scripts.validate import validate_data_dir, validate_single_deadline, validate_single_event

DATA_DIR = ROOT_DIR / "data"
SEEN_RETENTION_DAYS = 365


def _slugify(text: str, max_len: int = 48) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug[:max_len].strip("-") or "item"


def _atomic_write_json(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(payload, indent=2) + "\n")
        os.replace(tmp_name, path)
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise


def _prune_seen_map(seen_map: dict[str, str], today_dt: datetime, retention_days: int = SEEN_RETENTION_DAYS) -> dict[str, str]:
    cutoff = (today_dt - timedelta(days=retention_days)).strftime("%Y-%m-%d")
    return {k: v for k, v in seen_map.items() if isinstance(v, str) and v >= cutoff}


def _days_between(date_a: str, date_b: str) -> int:
    try:
        a = datetime.strptime(date_a, "%Y-%m-%d")
        b = datetime.strptime(date_b, "%Y-%m-%d")
        return abs((a - b).days)
    except ValueError:
        return 9999


def _run_collector(cfg: dict[str, Any], since_days: int) -> tuple[list[RawCandidate], list[str]]:
    ctype = cfg.get("type")
    if ctype == "federal_register":
        return federal_register.collect(cfg, since_days=since_days), []
    if ctype == "regulations_gov":
        return regulations_gov.collect(cfg, since_days=since_days), []
    if ctype == "rss":
        return rss_and_web.collect_rss(cfg, since_days=since_days), []
    if ctype == "ferc_news":
        return rss_and_web.collect_ferc_news(cfg, since_days=since_days), []
    if ctype == "ercot_list":
        return rss_and_web.collect_ercot_list(cfg, since_days=since_days), []
    if ctype == "html_list":
        return rss_and_web.collect_html_list(cfg, since_days=since_days), []
    if ctype == "ferc_docket_watch":
        return rss_and_web.collect_ferc_docket_watch(cfg, since_days=since_days), []
    if ctype == "news_monitor":
        return rss_and_web.collect_news_monitor(cfg, since_days=since_days)
    raise ValueError(f"Unknown collector type: {ctype}")


def format_run_summary_markdown(summary: dict[str, Any]) -> str:
    lines = [
        "# Compute & Power RegWatch — Pipeline Run Summary",
        "",
        f"- **Run Timestamp (UTC):** `{summary['runAt']}`",
        f"- **Mode:** `{'DRY RUN' if summary['dryRun'] else 'LIVE'}` | `{'MOCK LLM' if summary['mockLlm'] else 'GEMINI / AI'}`",
        f"- **Raw Candidates Fetched:** {summary['rawCount']}",
        f"- **New Candidates After Dedup:** {summary['newCount']}",
        f"- **Passed Keyword Pre-Filter:** {summary['preFilteredCount']}",
        f"- **Events Added:** {len(summary['addedEvents'])} | **Merged Sources:** {summary['mergedSourcesCount']} | **Deadlines Added:** {len(summary['addedDeadlines'])} | **Quarantined:** {len(summary['quarantined'])}",
        "",
        "## Collector Health",
        "",
        "| Collector | Status | Items | Consecutive Failures | Detail |",
        "| --- | --- | ---: | ---: | --- |",
    ]
    for cid, info in summary["collectorHealth"].items():
        lines.append(
            f"| `{cid}` | {info['status']} | {info.get('itemsLastRun', 0)} | {info.get('consecutiveFailures', 0)} | {info.get('lastError', '')} |"
        )

    if summary["addedEvents"]:
        lines.extend(["", "## Newly Added Developments", ""])
        for ev in summary["addedEvents"]:
            lines.append(
                f"- **[{ev['agency']}] {ev['title']}** (`{ev['publishedDate']}`, score `{ev['relevanceScore']}`, `{ev['reviewStatus']}`) — [Source]({ev['sourceUrl']})"
            )
    else:
        lines.extend(["", "_No new developments crossed the relevance threshold in this run._"])

    if summary["quarantined"]:
        lines.extend(["", "## Quarantined Items (`data/rejected.json`)", ""])
        for q in summary["quarantined"]:
            lines.append(f"- `{q['url']}` — {q['reason']}")

    return "\n".join(lines) + "\n"


def run_pipeline(
    since_days: int = 3,
    dry_run: bool = False,
    mock_llm: bool = False,
    skip_network: bool = False,
    max_ai_calls: int = 25,
    llm_delay_seconds: float = 4.0,
    data_dir: Path = DATA_DIR,
    injected_candidates: list[RawCandidate] | None = None,
) -> dict[str, Any]:
    # P1-10: Refuse mock/offline flags without --dry-run (unless explicitly injecting test fixtures into temp dir)
    if (mock_llm or skip_network) and not dry_run and injected_candidates is None:
        raise RuntimeError("Refusing to run with --mock-llm or --skip-network without --dry-run.")

    schema = load_schema(data_dir / "schema.json")
    sources_cfg = json.loads((data_dir / "sources.json").read_text(encoding="utf-8"))
    dockets_doc = json.loads((data_dir / "dockets.json").read_text(encoding="utf-8"))
    events_doc = json.loads((data_dir / "events.json").read_text(encoding="utf-8"))
    deadlines_doc = json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8"))
    state_doc = json.loads((data_dir / "state.json").read_text(encoding="utf-8"))
    rejected_path = data_dir / "rejected.json"
    rejected_doc = (
        json.loads(rejected_path.read_text(encoding="utf-8"))
        if rejected_path.exists()
        else {"schemaVersion": "2.0", "rejected": []}
    )

    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    today_iso = now_dt.strftime("%Y-%m-%d")

    threshold = int(sources_cfg.get("relevanceThreshold", 65))
    keywords_cfg = sources_cfg.get("keywords", {})

    # P1-5: seenUrls is a dict {url: first_seen_YYYY-MM-DD}, pruned by 365-day age
    raw_seen_urls = state_doc.get("seenUrls") or {}
    if isinstance(raw_seen_urls, list):
        seen_urls = {u: today_iso for u in raw_seen_urls}
    else:
        seen_urls = _prune_seen_map(dict(raw_seen_urls), now_dt)

    raw_seen_hashes = state_doc.get("seenHashes") or {}
    if isinstance(raw_seen_hashes, list):
        seen_hashes = {h: today_iso for h in raw_seen_hashes}
    else:
        seen_hashes = _prune_seen_map(dict(raw_seen_hashes), now_dt)

    # Also collect every URL already present on existing events (sourceUrl + sources[])
    existing_event_urls: set[str] = set()
    for ev in events_doc["events"]:
        if ev.get("sourceUrl"):
            existing_event_urls.add(ev["sourceUrl"])
        for s in ev.get("sources") or []:
            if isinstance(s, dict) and s.get("url"):
                existing_event_urls.add(s["url"])

    prev_health = state_doc.get("collectorHealth") or {}
    collector_health: dict[str, dict[str, Any]] = {}
    raw_candidates: list[RawCandidate] = []
    enabled_count = 0
    failed_count = 0

    if injected_candidates is not None:
        raw_candidates.extend(injected_candidates)
        collector_health["injected-test"] = {
            "status": "ok",
            "lastSuccess": now_iso,
            "lastError": "",
            "consecutiveFailures": 0,
            "itemsLastRun": len(injected_candidates),
        }
    elif skip_network:
        collector_health["offline-sample"] = {
            "status": "ok",
            "lastSuccess": now_iso,
            "lastError": "",
            "consecutiveFailures": 0,
            "itemsLastRun": 1,
        }
        raw_candidates.append(
            RawCandidate(
                source_id="offline:smoke-1",
                title="CFTC Staff Advisory on Compute Futures Benchmark Integrity and Core Principle 3",
                url="https://www.cftc.gov/PressRoom/PressReleases/example-smoke-test",
                published_date=today_iso,
                agency="CFTC",
                jurisdiction="Federal (US)",
                raw_text="Staff guidance addressing GPU rental index futures benchmarks, power market constraints, and CEA Core Principle 3.",
                source_name="CFTC Press Room (Offline Smoke Test)",
                hint_sector="compute",
                document_type="Staff Advisory",
            )
        )
    else:
        for cfg in sources_cfg.get("collectors", []):
            cid = cfg["id"]
            prev = prev_health.get(cid) or {}
            if not cfg.get("enabled", True):
                collector_health[cid] = {
                    "status": "disabled",
                    "lastSuccess": prev.get("lastSuccess"),
                    "lastError": "",
                    "consecutiveFailures": 0,
                    "itemsLastRun": 0,
                }
                continue
            enabled_count += 1
            try:
                items, query_errs = _run_collector(cfg, since_days=since_days)
                raw_candidates.extend(items)
                if query_errs and not items:
                    failed_count += 1
                    collector_health[cid] = {
                        "status": "error",
                        "lastSuccess": prev.get("lastSuccess"),
                        "lastError": "; ".join(query_errs)[:220],
                        "consecutiveFailures": int(prev.get("consecutiveFailures", 0)) + 1,
                        "itemsLastRun": 0,
                    }
                else:
                    collector_health[cid] = {
                        "status": "partial" if query_errs else "ok",
                        "lastSuccess": now_iso,
                        "lastError": "; ".join(query_errs)[:220] if query_errs else "",
                        "consecutiveFailures": 0,
                        "itemsLastRun": len(items),
                    }
            except CollectorSkipped as skip_exc:
                collector_health[cid] = {
                    "status": str(skip_exc),
                    "lastSuccess": prev.get("lastSuccess"),
                    "lastError": "",
                    "consecutiveFailures": 0,
                    "itemsLastRun": 0,
                }
            except Exception as exc:
                failed_count += 1
                collector_health[cid] = {
                    "status": "error",
                    "lastSuccess": prev.get("lastSuccess"),
                    "lastError": str(exc)[:220],
                    "consecutiveFailures": int(prev.get("consecutiveFailures", 0)) + 1,
                    "itemsLastRun": 0,
                }

    # Deduplicate (skip URLs already in seenUrls, existing events, or current batch)
    fresh_candidates: list[RawCandidate] = []
    batch_urls: set[str] = set()
    batch_hashes: set[str] = set()
    quarantined: list[dict[str, Any]] = []

    for cand in raw_candidates:
        chash = cand.content_hash()
        if (
            cand.url in seen_urls
            or cand.url in existing_event_urls
            or cand.url in batch_urls
            or chash in seen_hashes
            or chash in batch_hashes
        ):
            continue
        # P1-10: Skip undated candidates
        if not cand.published_date:
            quarantined.append({"url": cand.url, "title": cand.title, "reason": "Missing/unparseable published_date", "timestamp": now_iso})
            continue
        batch_urls.add(cand.url)
        batch_hashes.add(chash)
        fresh_candidates.append(cand)

    # Word-boundary keyword pre-filter
    pre_filtered: list[tuple[int, RawCandidate]] = []
    for cand in fresh_candidates:
        keep, kscore, _hits = pre_score_candidate(cand, keywords_cfg)
        if keep:
            pre_filtered.append((kscore, cand))
    pre_filtered.sort(key=lambda pair: pair[0], reverse=True)

    docket_ids = {d["id"] for d in dockets_doc["dockets"]}
    dockets_by_id = {d["id"]: d for d in dockets_doc["dockets"]}
    existing_event_ids = {e["id"] for e in events_doc["events"]}
    existing_dl_keys = {(d.get("docketId"), d.get("date"), d.get("deadlineType")) for d in deadlines_doc["deadlines"]}
    existing_dl_ids = {d["id"] for d in deadlines_doc["deadlines"]}

    added_events: list[dict[str, Any]] = []
    added_deadlines: list[dict[str, Any]] = []
    merged_sources_count = 0
    discarded_deadlines: list[dict[str, str]] = []

    for idx, (_kscore, cand) in enumerate(pre_filtered[:max_ai_calls]):
        if idx > 0 and not mock_llm and llm_delay_seconds > 0:
            time.sleep(llm_delay_seconds)

        try:
            analysis = analyze_candidate(cand, dockets_doc["dockets"], mock_llm=mock_llm, schema=schema)
        except (MalformedLLMOutputError, Exception) as exc:
            quarantined.append({"url": cand.url, "title": cand.title, "reason": f"AI error: {exc}", "timestamp": now_iso})
            seen_urls[cand.url] = today_iso
            seen_hashes[cand.content_hash()] = today_iso
            continue

        seen_urls[cand.url] = today_iso
        seen_hashes[cand.content_hash()] = today_iso

        if analysis.get("droppedReason") or analysis["relevanceScore"] < threshold:
            continue

        # P1-5: If candidate shares a docket with an existing event within 3 days, merge into sources[]
        matched_docket = analysis["matchedDocketId"]
        merged = False
        if matched_docket:
            for existing_ev in events_doc["events"] + added_events:
                if existing_ev.get("docketId") == matched_docket and _days_between(existing_ev["publishedDate"], cand.published_date) <= 3:
                    src_list = existing_ev.setdefault("sources", [])
                    if not any(s.get("url") == cand.url for s in src_list):
                        src_list.append({"url": cand.url, "label": cand.source_name, "documentId": cand.document_id})
                        existing_ev["updatedAt"] = today_iso
                        merged_sources_count += 1
                    merged = True
                    break

        if not merged:
            base_id = f"evt-{cand.published_date}-{_slugify(analysis['agency'])}-{_slugify(cand.title, 36)}"
            eid = base_id
            suffix = 2
            while eid in existing_event_ids:
                eid = f"{base_id}-{suffix}"
                suffix += 1

            event_record = {
                "id": eid,
                "docketId": matched_docket,
                "title": cand.title,
                "publishedDate": cand.published_date,
                "updatedAt": today_iso,
                "firstSeen": now_iso,
                "ingestedAt": now_iso,
                "status": "active",
                "agency": analysis["agency"],
                "jurisdiction": cand.jurisdiction,
                "sector": analysis["sector"],
                "crossMarket": analysis["crossMarket"],
                "eventType": analysis["eventType"],
                "impact": analysis["impact"],
                "summary": analysis["summary"],
                "keyTakeaways": analysis["keyTakeaways"],
                "whyItMatters": analysis["whyItMatters"],
                "sourceName": "News (secondary)" if cand.is_secondary_news else cand.source_name,
                "sourceUrl": cand.url,
                "documentId": cand.document_id,
                "sources": [{"url": cand.url, "label": cand.source_name, "documentId": cand.document_id}],
                "reviewStatus": "needs_review" if cand.is_secondary_news else analysis["reviewStatus"],
                "verifiedBy": None,
                "verifiedAt": None,
                "relevanceScore": analysis["relevanceScore"],
                "tags": analysis["tags"],
            }

            # P1-1: Per-record validation & quarantine (poison pill cannot block the run)
            ev_errors = validate_single_event(event_record, docket_ids, schema, prefix="candidate_event")
            if ev_errors:
                quarantined.append(
                    {
                        "url": cand.url,
                        "title": cand.title,
                        "reason": "; ".join(ev_errors),
                        "timestamp": now_iso,
                    }
                )
                continue

            existing_event_ids.add(eid)
            added_events.append(event_record)
            existing_event_urls.add(cand.url)

            if matched_docket and matched_docket in dockets_by_id:
                parent = dockets_by_id[matched_docket]
                if cand.published_date > parent.get("lastUpdated", ""):
                    parent["lastUpdated"] = cand.published_date

        # P0-6: Grounded deadlines — API comment_deadline created directly in code
        candidate_deadlines: list[dict[str, str]] = []
        if cand.comment_deadline:
            candidate_deadlines.append(
                {
                    "title": f"Comment Deadline: {cand.title[:80]}",
                    "date": cand.comment_deadline,
                    "dateCertainty": "hard",
                    "deadlineType": "Comment Deadline",
                    "notes": f"Comment close date extracted directly from {cand.source_name}.",
                }
            )

        # P0-6: Accept LLM-extracted deadline ONLY if the exact date appears verbatim in source text
        source_text_blob = f"{cand.title} {cand.raw_text}"
        for dl in analysis.get("extractedDeadlines", []):
            if date_appears_in_text(dl["date"], source_text_blob):
                candidate_deadlines.append(dl)
            else:
                discarded_deadlines.append({"url": cand.url, "date": dl["date"], "title": dl["title"]})

        for dl in candidate_deadlines:
            dedup_key = (matched_docket, dl["date"], dl["deadlineType"])
            if dedup_key in existing_dl_keys:
                continue
            dl_id = f"dl-{dl['date']}-{_slugify(analysis['agency'])}-{_slugify(dl['title'], 32)}"
            if dl_id in existing_dl_ids:
                continue
            dl_record = {
                "id": dl_id,
                "docketId": matched_docket,
                "title": dl["title"],
                "date": dl["date"],
                "dateCertainty": dl.get("dateCertainty", "hard"),
                "deadlineType": dl["deadlineType"],
                "agency": analysis["agency"],
                "sector": analysis["sector"],
                "status": "upcoming" if dl["date"] >= today_iso else "passed",
                "reviewStatus": "needs_review" if cand.is_secondary_news else "ai_generated",
                "verifiedBy": None,
                "verifiedAt": None,
                "notes": dl.get("notes", ""),
                "sourceUrl": cand.url,
                "documentId": cand.document_id,
            }
            dl_errors = validate_single_deadline(dl_record, docket_ids, schema, prefix="candidate_deadline")
            if dl_errors:
                quarantined.append(
                    {"url": cand.url, "title": dl_record["title"], "reason": "; ".join(dl_errors), "timestamp": now_iso}
                )
                continue
            existing_dl_keys.add(dedup_key)
            existing_dl_ids.add(dl_id)
            added_deadlines.append(dl_record)

    # Alert flag per P1-7 (>50% enabled collectors failed or any collector has >=3 consecutive failures)
    alert_needed = (enabled_count > 0 and failed_count > enabled_count / 2) or any(
        int(h.get("consecutiveFailures", 0)) >= 3 for h in collector_health.values()
    )

    content_changed = bool(added_events or added_deadlines or merged_sources_count)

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
        "mergedSourcesCount": merged_sources_count,
        "quarantined": quarantined,
        "discardedDeadlines": discarded_deadlines,
        "collectorHealth": collector_health,
        "contentChanged": content_changed,
        "alertNeeded": alert_needed,
    }

    if not dry_run:
        # Refresh passed status on existing deadlines
        status_flipped = False
        for dl in deadlines_doc["deadlines"]:
            if dl.get("status") == "upcoming" and dl.get("date", "") < today_iso:
                dl["status"] = "passed"
                status_flipped = True
        if status_flipped:
            content_changed = True
            summary["contentChanged"] = True

        events_doc["events"] = sorted(
            added_events + events_doc["events"],
            key=lambda e: (e.get("publishedDate", ""), e.get("id", "")),
            reverse=True,
        )
        deadlines_doc["deadlines"] = sorted(
            deadlines_doc["deadlines"] + added_deadlines,
            key=lambda d: (d.get("date", ""), d.get("id", "")),
        )
        state_doc["lastRunAt"] = now_iso
        state_doc["seenUrls"] = seen_urls
        state_doc["seenHashes"] = seen_hashes
        state_doc["collectorHealth"] = collector_health

        if quarantined:
            rejected_doc["rejected"] = (quarantined + rejected_doc.get("rejected", []))[:500]
            _atomic_write_json(rejected_path, rejected_doc)

        # Atomic writes (P1-1) — write content files only if content changed (P1-6)
        if content_changed:
            _atomic_write_json(data_dir / "dockets.json", dockets_doc)
            _atomic_write_json(data_dir / "events.json", events_doc)
            _atomic_write_json(data_dir / "deadlines.json", deadlines_doc)

        _atomic_write_json(data_dir / "state.json", state_doc)

        errors, _warnings = validate_data_dir(data_dir, strict=True)
        if errors:
            raise RuntimeError(f"Post-pipeline validation failed: {errors}")

        if content_changed:
            target_feeds = ROOT_DIR / "feeds" if data_dir.resolve() == DATA_DIR.resolve() else data_dir / "feeds"
            target_index = ROOT_DIR / "index.html" if data_dir.resolve() == DATA_DIR.resolve() else data_dir / "index.html"
            build_feeds(data_dir=data_dir, feeds_dir=target_feeds, index_path=target_index)

    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Compute & Power RegWatch ingestion pipeline.")
    parser.add_argument("--since-days", type=int, default=3)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--mock-llm", action="store_true")
    parser.add_argument("--skip-network", action="store_true")
    parser.add_argument("--max-ai-calls", type=int, default=25)
    parser.add_argument("--llm-delay", type=float, default=4.0)
    parser.add_argument("--summary-file", type=Path, default=None, help="Write Markdown run summary to this path.")
    parser.add_argument("--alert-file", type=Path, default=None, help="Write alert JSON flag when collector health degrades.")
    args = parser.parse_args()

    try:
        result = run_pipeline(
            since_days=args.since_days,
            dry_run=args.dry_run,
            mock_llm=args.mock_llm,
            skip_network=args.skip_network,
            max_ai_calls=args.max_ai_calls,
            llm_delay_seconds=args.llm_delay,
        )
    except RuntimeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    md = format_run_summary_markdown(result)
    if args.summary_file:
        args.summary_file.write_text(md, encoding="utf-8")
    step_summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if step_summary:
        with open(step_summary, "a", encoding="utf-8") as fh:
            fh.write(md)
    if args.alert_file and result.get("alertNeeded"):
        args.alert_file.write_text(json.dumps(result["collectorHealth"], indent=2), encoding="utf-8")

    print(
        f"Pipeline finished ({'DRY RUN' if args.dry_run else 'SAVED'}): "
        f"raw={result['rawCount']}, new={result['newCount']}, "
        f"pre_filtered={result['preFilteredCount']}, added_events={len(result['addedEvents'])}, "
        f"merged_sources={result['mergedSourcesCount']}, added_deadlines={len(result['addedDeadlines'])}, "
        f"quarantined={len(result['quarantined'])}."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
