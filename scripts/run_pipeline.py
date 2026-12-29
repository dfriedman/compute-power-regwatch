"""Hardened daily pipeline: fail-fast LLM key check, outage-safe loop, primary promotion merge,
in-memory validation before atomic writes, split state.json/status.json, and escaped PR summaries."""

from __future__ import annotations

import argparse
import copy
import json
import os
import re
import sys
import tempfile
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.ai_processor import LLMServiceError, MalformedLLMOutputError, analyze_candidate, check_provider_key_ready
from scripts.build_feeds import generate_all as build_feeds
from scripts.check_site_consistency import (
    MONTH_MAP,
    PAST_STATUS_QUALIFIER_RE,
    STATUS_DATE_RE,
    UPCOMING_STATUS_HINT_RE,
)
from scripts.collectors import (
    RawCandidate,
    eia_api,
    federal_register,
    gov_uk,
    miso_queue,
    neso_portal,
    pre_score_candidate,
    regulations_gov,
    rss_and_web,
    sec_abs15g,
    sec_edgar,
    usdm_drought,
)
from scripts.collectors.regulations_gov import CollectorSkipped
from scripts.schema_loader import (
    date_appears_in_text,
    is_primary_domain,
    is_valid_https_url,
    load_schema,
)
from scripts.validate import validate_payloads_in_memory, validate_single_deadline, validate_single_event

DATA_DIR = ROOT_DIR / "data"
SEEN_RETENTION_DAYS = 365


_DATE_CAPTURE_PATTERN = (
    r"(?P<dt>(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|"
    r"Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
    r"\.?\s+\d{1,2},\s+20\d{2})"
)
_ROLLOVER_DUE_RE = re.compile(
    r"(?P<kind>\b(?:Answers\s*&\s*Comments|Comments?|Applications?|Submissions?|Replies?|Filings?|Responses?)\b)"
    r"\s+(?P<due>due)(?:\s+(?:by|on))?\s+" + _DATE_CAPTURE_PATTERN,
    re.IGNORECASE,
)
_ROLLOVER_CLOSES_RE = re.compile(
    r"(?P<prefix>\bConsultation\s+open;\s*)?(?P<verb>\bcloses)(?:\s+on)?\s+" + _DATE_CAPTURE_PATTERN,
    re.IGNORECASE,
)
_ROLLOVER_OPEN_UNTIL_RE = re.compile(
    r"(?P<verb>\b(?:(?:window|comment\s+period)\s+)?open\s+until)\s+" + _DATE_CAPTURE_PATTERN,
    re.IGNORECASE,
)
_ROLLOVER_OPENS_RE = re.compile(
    r"(?P<verb>\bopens)(?:\s+on)?\s+" + _DATE_CAPTURE_PATTERN,
    re.IGNORECASE,
)
_ROLLOVER_SCHEDULED_RE = re.compile(
    r"(?P<verb>\b(?:vote\s+scheduled|scheduled|set)(?:\s+for)?)\s+" + _DATE_CAPTURE_PATTERN,
    re.IGNORECASE,
)


def _parse_status_date(date_str: str) -> date | None:
    m = STATUS_DATE_RE.search(date_str)
    if not m:
        return None
    mon = MONTH_MAP.get(m.group(1).lower())
    if not mon:
        return None
    try:
        return date(int(m.group(3)), mon, int(m.group(2)))
    except ValueError:
        return None


def _has_past_status_date(status: str, today: date) -> bool:
    for m in STATUS_DATE_RE.finditer(status):
        parsed = _parse_status_date(m.group(0))
        if parsed and parsed < today:
            return True
    return False


def rollover_expired_docket_status(raw_status: str, today: date) -> str:
    """
    Roll over expired open/upcoming clauses inside a docket's status string once UTC
    midnight passes the stated date, without fabricating post-deadline outcomes.
    Future dates in the same string are left untouched.
    """
    s = str(raw_status or "").strip()
    if not s or not _has_past_status_date(s, today):
        return s

    def _sub_due(m: re.Match[str]) -> str:
        parsed = _parse_status_date(m.group("dt"))
        if not parsed or parsed >= today:
            return m.group(0)
        closed_word = "Closed" if m.group("due")[0].isupper() else "closed"
        return f"{m.group('kind')} {closed_word} {m.group('dt')}"

    def _sub_closes(m: re.Match[str]) -> str:
        parsed = _parse_status_date(m.group("dt"))
        if not parsed or parsed >= today:
            return m.group(0)
        prefix = m.group("prefix") or ""
        if prefix:
            return f"Consultation closed {m.group('dt')}"
        closed_word = "Closed" if m.group("verb")[0].isupper() else "closed"
        return f"{closed_word} {m.group('dt')}"

    def _sub_open_until(m: re.Match[str]) -> str:
        parsed = _parse_status_date(m.group("dt"))
        if not parsed or parsed >= today:
            return m.group(0)
        verb = m.group("verb").strip()
        closed_word = "Closed" if verb[0].isupper() else "closed"
        return f"{closed_word} {m.group('dt')}"

    def _sub_opens(m: re.Match[str]) -> str:
        parsed = _parse_status_date(m.group("dt"))
        if not parsed or parsed >= today:
            return m.group(0)
        opened_word = "Opened" if m.group("verb")[0].isupper() else "opened"
        return f"{opened_word} {m.group('dt')}"

    def _sub_scheduled(m: re.Match[str]) -> str:
        parsed = _parse_status_date(m.group("dt"))
        if not parsed or parsed >= today:
            return m.group(0)
        # Only rewrite if the status lacks a past-tense qualifier and would trip docket_freshness
        if PAST_STATUS_QUALIFIER_RE.search(s):
            return m.group(0)
        return f"date passed ({m.group('dt')})"

    updated = _ROLLOVER_DUE_RE.sub(_sub_due, s)
    updated = _ROLLOVER_CLOSES_RE.sub(_sub_closes, updated)
    updated = _ROLLOVER_OPEN_UNTIL_RE.sub(_sub_open_until, updated)
    updated = _ROLLOVER_OPENS_RE.sub(_sub_opens, updated)
    updated = _ROLLOVER_SCHEDULED_RE.sub(_sub_scheduled, updated)

    # Guarantee compliance with check_site_consistency.check_deadline_and_docket_hygiene
    if (
        UPCOMING_STATUS_HINT_RE.search(updated)
        and not PAST_STATUS_QUALIFIER_RE.search(updated)
        and _has_past_status_date(updated, today)
    ):
        updated = f"{updated} (deadline passed)"
    return updated


def rollover_expired_docket_statuses(
    dockets_doc: dict[str, Any],
    today: date | None = None,
) -> list[dict[str, str]]:
    """Mutate expired open/upcoming docket status strings in place and return rollover audit entries."""
    ref_today = today or datetime.now(timezone.utc).date()
    changes: list[dict[str, str]] = []
    for dk in dockets_doc.get("dockets") or []:
        old_st = str(dk.get("status") or "").strip()
        if not old_st:
            continue
        new_st = rollover_expired_docket_status(old_st, ref_today)
        if new_st != old_st:
            dk["status"] = new_st
            changes.append(
                {
                    "docketId": str(dk.get("id") or "?"),
                    "oldStatus": old_st,
                    "newStatus": new_st,
                }
            )
    return changes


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


def _escape_mentions(text: str) -> str:
    """R1-5: Escape @mentions in PR and issue bodies so scraped text cannot ping GitHub users."""
    return re.sub(r"(?<![A-Za-z0-9`])@([A-Za-z0-9_-]+)", r"`@\1`", text or "")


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
    if ctype == "html_list":
        return rss_and_web.collect_html_list(cfg, since_days=since_days), []
    if ctype == "cftc_dcm_products":
        return rss_and_web.collect_cftc_dcm_products(cfg, since_days=since_days), []
    if ctype == "cftc_dcm_rules":
        return rss_and_web.collect_cftc_dcm_rules(cfg, since_days=since_days), []
    if ctype == "ercot_news":
        return rss_and_web.collect_ercot_news(cfg, since_days=since_days), []
    if ctype == "puct_news":
        return rss_and_web.collect_puct_news(cfg, since_days=since_days), []
    if ctype == "ferc_fr_docket_search":
        return rss_and_web.collect_ferc_fr_docket_search(cfg, since_days=since_days), []
    if ctype == "gov_uk":
        return gov_uk.collect(cfg, since_days=since_days)
    if ctype == "sec_edgar":
        return sec_edgar.collect(cfg, since_days=since_days)
    if ctype == "sec_abs15g":
        return sec_abs15g.collect(cfg, since_days=since_days), []
    if ctype == "neso_portal":
        return neso_portal.collect(cfg, since_days=since_days)
    if ctype == "eia_api":
        return eia_api.collect(cfg, since_days=since_days), []
    if ctype == "miso_queue":
        return miso_queue.collect(cfg, since_days=since_days), []
    if ctype == "usdm_drought":
        return usdm_drought.collect(cfg, since_days=since_days)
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
    ]
    if summary.get("llmFailure"):
        lines.extend(["", f"> **LLM Outage / Failure:** {_escape_mentions(summary['llmFailure'])}"])

    lines.extend(
        [
            "",
            "## Collector Health",
            "",
            "| Collector | Status | Items | Consecutive Failures | Detail |",
            "| --- | --- | ---: | ---: | --- |",
        ]
    )
    for cid, info in summary["collectorHealth"].items():
        lines.append(
            f"| `{cid}` | {info['status']} | {info.get('itemsLastRun', 0)} | {info.get('consecutiveFailures', 0)} | {_escape_mentions(info.get('lastError', ''))} |"
        )

    if summary["addedEvents"]:
        lines.extend(["", "## Newly Added Developments", ""])
        for ev in summary["addedEvents"]:
            lines.append(
                f"- **[{ev['agency']}] {_escape_mentions(ev['title'])}** (`{ev['publishedDate']}`, score `{ev['relevanceScore']}`, `{ev['reviewStatus']}`) — [Source]({ev['sourceUrl']})"
            )
    else:
        lines.extend(["", "_No new developments crossed the relevance threshold in this run._"])

    if summary.get("docketRollovers"):
        lines.extend(["", "## Automatic Docket Status Rollovers (Passed Deadlines)", ""])
        for ro in summary["docketRollovers"]:
            lines.append(
                f"- **`{ro['docketId']}`**: `{ro['oldStatus']}` -> `{ro['newStatus']}`"
            )

    if summary.get("docketStatusFlags"):
        lines.extend(["", "## Docket Status Reconsideration Flags", ""])
        for flag in summary["docketStatusFlags"]:
            lines.append(
                f"- **`{flag['docketId']}`** (current status: `{flag['currentStatus']}`): {_escape_mentions(flag['reason'])}"
            )

    if summary["quarantined"]:
        lines.extend(["", "## Quarantined Items (`data/rejected.json`)", ""])
        for q in summary["quarantined"]:
            lines.append(f"- `{q['url']}` — {_escape_mentions(q['reason'])}")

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
    allow_mock_write_for_test: bool = False,
) -> dict[str, Any]:
    # P1-10: Refuse mock/offline flags without --dry-run (even via Python API unless explicit test opt-in)
    if (mock_llm or skip_network) and not dry_run and not allow_mock_write_for_test:
        raise RuntimeError("Refusing to run with --mock-llm or --skip-network without --dry-run.")

    # R0-2: Fail fast before collecting if selected provider key is missing (when not mock_llm)
    if not mock_llm:
        check_provider_key_ready()

    schema = load_schema(data_dir / "schema.json")
    sources_cfg = json.loads((data_dir / "sources.json").read_text(encoding="utf-8"))
    dockets_doc = copy.deepcopy(json.loads((data_dir / "dockets.json").read_text(encoding="utf-8")))
    events_doc = copy.deepcopy(json.loads((data_dir / "events.json").read_text(encoding="utf-8")))
    deadlines_doc = copy.deepcopy(json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8")))
    matrix_doc = json.loads((data_dir / "matrix.json").read_text(encoding="utf-8"))
    state_doc = copy.deepcopy(json.loads((data_dir / "state.json").read_text(encoding="utf-8")))
    rejected_path = data_dir / "rejected.json"
    rejected_doc = (
        copy.deepcopy(json.loads(rejected_path.read_text(encoding="utf-8")))
        if rejected_path.exists()
        else {"schemaVersion": "2.0", "rejected": []}
    )

    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    today_iso = now_dt.strftime("%Y-%m-%d")

    threshold = int(sources_cfg.get("relevanceThreshold", 65))
    keywords_cfg = sources_cfg.get("keywords", {})

    raw_seen_urls = state_doc.get("seenUrls") or {}
    seen_urls = _prune_seen_map(dict(raw_seen_urls), now_dt) if isinstance(raw_seen_urls, dict) else {}
    raw_seen_hashes = state_doc.get("seenHashes") or {}
    seen_hashes = _prune_seen_map(dict(raw_seen_hashes), now_dt) if isinstance(raw_seen_hashes, dict) else {}

    existing_event_urls: set[str] = set()
    for ev in events_doc["events"]:
        if ev.get("sourceUrl"):
            existing_event_urls.add(ev["sourceUrl"])
        for s in ev.get("sources") or []:
            if isinstance(s, dict) and s.get("url"):
                existing_event_urls.add(s["url"])

    # Read previous collector health from status.json if present, else state.json
    status_path = data_dir / "status.json"
    prev_health = (
        json.loads(status_path.read_text(encoding="utf-8")).get("collectorHealth")
        if status_path.exists()
        else state_doc.get("collectorHealth")
    ) or {}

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
                title="CFTC Staff Advisory on Compute Futures Benchmark Oversight",
                url="https://www.cftc.gov/PressRoom/PressReleases/example-smoke-test",
                published_date=today_iso,
                agency="CFTC",
                jurisdiction="Federal (US)",
                raw_text="Staff guidance addressing GPU rental index futures benchmarks and exchange surveillance.",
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
                    "consecutiveZeroRuns": int(prev.get("consecutiveZeroRuns", 0)),
                    "lastNonZeroRun": prev.get("lastNonZeroRun"),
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
                        "consecutiveZeroRuns": int(prev.get("consecutiveZeroRuns", 0)) + 1,
                        "lastNonZeroRun": prev.get("lastNonZeroRun"),
                    }
                else:
                    n_items = len(items)
                    collector_health[cid] = {
                        "status": "partial" if query_errs else "ok",
                        "lastSuccess": now_iso,
                        "lastError": "; ".join(query_errs)[:220] if query_errs else "",
                        "consecutiveFailures": 0,
                        "itemsLastRun": n_items,
                        "consecutiveZeroRuns": 0 if n_items > 0 else int(prev.get("consecutiveZeroRuns", 0)) + 1,
                        "lastNonZeroRun": now_iso if n_items > 0 else prev.get("lastNonZeroRun"),
                    }
            except CollectorSkipped as skip_exc:
                collector_health[cid] = {
                    "status": str(skip_exc),
                    "lastSuccess": prev.get("lastSuccess"),
                    "lastError": "",
                    "consecutiveFailures": 0,
                    "itemsLastRun": 0,
                    "consecutiveZeroRuns": int(prev.get("consecutiveZeroRuns", 0)),
                    "lastNonZeroRun": prev.get("lastNonZeroRun"),
                }
            except Exception as exc:
                failed_count += 1
                err_str = str(exc)[:220]
                status_tag = "empty_parse" if "empty_parse" in err_str else "error"
                collector_health[cid] = {
                    "status": status_tag,
                    "lastSuccess": prev.get("lastSuccess"),
                    "lastError": err_str,
                    "consecutiveFailures": int(prev.get("consecutiveFailures", 0)) + 1,
                    "itemsLastRun": 0,
                    "consecutiveZeroRuns": int(prev.get("consecutiveZeroRuns", 0)) + 1,
                    "lastNonZeroRun": prev.get("lastNonZeroRun"),
                }

    # Deduplicate & handle undated items cleanly (mark seen so rejected.json stays idempotent!)
    # Also enforce P0-2 pipeline rule: never overwrite verified records; flag date/title changes as pending revisions.
    existing_pending_revisions: list[dict[str, Any]] = list(state_doc.get("pendingRevisions") or [])
    pending_rev_keys: set[tuple[str, str, str, str]] = {
        (
            str(r.get("recordType") or ""),
            str(r.get("recordId") or ""),
            str(r.get("proposedDate") or ""),
            str(r.get("proposedTitle") or ""),
        )
        for r in existing_pending_revisions
        if r.get("status", "pending") == "pending"
    }
    new_pending_revisions: list[dict[str, Any]] = []

    def _record_pending_revision(
        record_type: str,
        rec: dict[str, Any],
        proposed_date: str | None,
        proposed_title: str | None,
        source_url: str,
    ) -> bool:
        cur_date = str(rec.get("date") if record_type == "deadline" else rec.get("publishedDate") or "")
        cur_title = str(rec.get("title") or "")
        prop_d = str(proposed_date or cur_date)
        prop_t = str(proposed_title or cur_title).strip()
        if prop_d == cur_date and prop_t == cur_title.strip():
            return False
        rev_key = (record_type, str(rec.get("id") or ""), prop_d, prop_t)
        if rev_key in pending_rev_keys:
            return False
        pending_rev_keys.add(rev_key)
        entry = {
            "recordType": record_type,
            "recordId": rec.get("id"),
            "agency": rec.get("agency", ""),
            "currentDate": cur_date,
            "proposedDate": prop_d,
            "currentTitle": cur_title,
            "proposedTitle": prop_t,
            "sourceUrl": source_url,
            "detectedAt": now_iso,
            "status": "pending",
        }
        existing_pending_revisions.append(entry)
        new_pending_revisions.append(entry)
        return True

    verified_events = [e for e in events_doc["events"] if e.get("reviewStatus") == "verified"]
    verified_deadlines = [d for d in deadlines_doc["deadlines"] if d.get("reviewStatus") == "verified"]

    fresh_candidates: list[RawCandidate] = []
    batch_urls: set[str] = set()
    batch_hashes: set[str] = set()
    quarantined: list[dict[str, Any]] = []

    for cand in raw_candidates:
        # Check whether this candidate matches an already-verified event or deadline and reports a changed date/title
        matched_verified = False
        for vev in verified_events:
            same_url = bool(cand.url and cand.url == vev.get("sourceUrl"))
            same_doc = bool(cand.document_id and cand.document_id == vev.get("documentId"))
            if same_url or same_doc:
                matched_verified = True
                prop_d = cand.published_date or vev.get("publishedDate")
                prop_t = cand.title.strip() if cand.title else vev.get("title")
                _record_pending_revision("event", vev, prop_d, prop_t, cand.url)
        for vdl in verified_deadlines:
            same_url = bool(cand.url and cand.url == vdl.get("sourceUrl"))
            same_doc = bool(cand.document_id and cand.document_id == vdl.get("documentId"))
            if same_url or same_doc:
                matched_verified = True
                if cand.comment_deadline and cand.comment_deadline != vdl.get("date"):
                    _record_pending_revision("deadline", vdl, cand.comment_deadline, vdl.get("title"), cand.url)
                elif cand.title and cand.title.strip() != str(vdl.get("title") or "").strip() and cand.comment_deadline:
                    _record_pending_revision("deadline", vdl, cand.comment_deadline, cand.title.strip(), cand.url)

        if matched_verified:
            # Never overwrite or duplicate an already-verified record
            seen_urls[cand.url] = today_iso
            continue

        chash = cand.content_hash()
        if (
            cand.url in seen_urls
            or cand.url in existing_event_urls
            or cand.url in batch_urls
            or chash in seen_hashes
            or chash in batch_hashes
        ):
            continue
        if not cand.published_date:
            quarantined.append({"url": cand.url, "title": cand.title, "reason": "Missing/unparseable published_date", "timestamp": now_iso})
            seen_urls[cand.url] = today_iso
            continue
        batch_urls.add(cand.url)
        batch_hashes.add(chash)
        fresh_candidates.append(cand)

    pre_filtered: list[tuple[int, RawCandidate]] = []
    for cand in fresh_candidates:
        keep, kscore, _hits = pre_score_candidate(cand, keywords_cfg, schema=schema)
        if keep:
            pre_filtered.append((kscore, cand))
    pre_filtered.sort(key=lambda pair: pair[0], reverse=True)

    docket_ids = {d["id"] for d in dockets_doc["dockets"]}
    dockets_by_id = {d["id"]: d for d in dockets_doc["dockets"]}
    existing_event_ids = {e["id"] for e in events_doc["events"]}
    existing_dl_keys = {
        (d.get("docketId") or d.get("sourceUrl"), d.get("date"), d.get("deadlineType"))
        for d in deadlines_doc["deadlines"]
    }
    existing_dl_ids = {d["id"] for d in deadlines_doc["deadlines"]}

    added_events: list[dict[str, Any]] = []
    added_deadlines: list[dict[str, Any]] = []
    docket_status_flags: list[dict[str, str]] = []
    merged_sources_count = 0
    discarded_deadlines: list[dict[str, str]] = []
    llm_failure: str | None = None

    for idx, (_kscore, cand) in enumerate(pre_filtered[:max_ai_calls]):
        if idx > 0 and not mock_llm and llm_delay_seconds > 0:
            time.sleep(llm_delay_seconds)

        # R0-2: Distinguish per-item parse/validation failures from provider outages
        try:
            analysis = analyze_candidate(
                cand,
                dockets_doc["dockets"],
                mock_llm=mock_llm,
                schema=schema,
                recent_events=added_events + events_doc["events"],
            )
        except (MalformedLLMOutputError, ValueError, OverflowError) as exc:
            quarantined.append({"url": cand.url, "title": cand.title, "reason": f"Malformed AI output: {exc}", "timestamp": now_iso})
            seen_urls[cand.url] = today_iso
            seen_hashes[cand.content_hash()] = today_iso
            continue
        except LLMServiceError as exc:
            # Stop loop immediately; DO NOT mark this item or remaining items seen!
            llm_failure = str(exc)
            break

        seen_urls[cand.url] = today_iso
        seen_hashes[cand.content_hash()] = today_iso

        if analysis.get("droppedReason") or analysis["relevanceScore"] < threshold:
            continue

        # Validate URL before merging or creating event (R1-1)
        if not is_valid_https_url(cand.url):
            quarantined.append({"url": cand.url, "title": cand.title, "reason": "Invalid non-https sourceUrl", "timestamp": now_iso})
            continue

        matched_docket = analysis["matchedDocketId"]
        cand_is_primary = (not cand.is_secondary_news) and is_primary_domain(cand.url, schema)

        # R1-1: Merge ONLY when candidate is secondary news OR shares documentId with an existing event.
        # Promote primary if existing event is secondary and candidate is primary!
        merged = False
        if matched_docket:
            for existing_ev in events_doc["events"] + added_events:
                if existing_ev.get("docketId") != matched_docket:
                    continue
                same_doc = bool(cand.document_id and existing_ev.get("documentId") == cand.document_id)
                near_window = _days_between(existing_ev["publishedDate"], cand.published_date) <= 3
                existing_is_primary = is_primary_domain(existing_ev.get("sourceUrl", ""), schema)

                if same_doc or (cand.is_secondary_news and near_window) or (cand_is_primary and not existing_is_primary and near_window):
                    if existing_ev.get("reviewStatus") == "verified":
                        # P0-2: Never overwrite a verified record's date/title/reviewStatus; flag changes as pending revision
                        if cand_is_primary and (
                            cand.published_date != existing_ev.get("publishedDate")
                            or cand.title.strip() != str(existing_ev.get("title") or "").strip()
                        ):
                            _record_pending_revision("event", existing_ev, cand.published_date, cand.title.strip(), cand.url)
                        src_list = existing_ev.setdefault("sources", [])
                        if not any(s.get("url") == cand.url for s in src_list):
                            src_list.append({"url": cand.url, "label": cand.source_name, "documentId": cand.document_id})
                            merged_sources_count += 1
                        merged = True
                        break
                    src_list = existing_ev.setdefault("sources", [])
                    if cand_is_primary and not existing_is_primary:
                        # Promote primary source over secondary news!
                        old_url = existing_ev.get("sourceUrl")
                        if old_url and is_valid_https_url(old_url) and not any(s.get("url") == old_url for s in src_list):
                            src_list.append(
                                {
                                    "url": old_url,
                                    "label": existing_ev.get("sourceName") or "Secondary",
                                    "documentId": existing_ev.get("documentId") or "",
                                }
                            )
                        existing_ev["sourceUrl"] = cand.url
                        existing_ev["sourceName"] = cand.source_name
                        existing_ev["eventType"] = analysis["eventType"]
                        existing_ev["agency"] = analysis["agency"]
                        existing_ev["documentId"] = cand.document_id
                        if not any(s.get("url") == cand.url for s in src_list):
                            src_list.insert(0, {"url": cand.url, "label": cand.source_name, "documentId": cand.document_id})
                        existing_ev["updatedAt"] = today_iso
                        merged_sources_count += 1
                    elif not any(s.get("url") == cand.url for s in src_list):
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
                "title": cand.title[:300],
                "publishedDate": cand.published_date,
                "updatedAt": today_iso,
                "firstSeen": now_iso,
                "ingestedAt": now_iso,
                "status": "active",
                "region": cand.region or "US",
                "agency": analysis["agency"],
                "jurisdiction": cand.jurisdiction,
                "sector": analysis["sector"],
                "crossMarket": analysis["crossMarket"],
                "eventType": analysis["eventType"],
                "impact": analysis["impact"],
                "summary": analysis["summary"],
                "keyTakeaways": analysis["keyTakeaways"],
                "whyItMatters": analysis["whyItMatters"],
                **({"keyFigures": analysis["keyFigures"]} if analysis.get("keyFigures") else {}),
                "sourceName": "News (secondary)" if cand.is_secondary_news else cand.source_name,
                "sourceUrl": cand.url,
                "documentId": cand.document_id,
                "evidenceDepth": cand.evidence_depth,
                "sources": [{"url": cand.url, "label": cand.source_name, "documentId": cand.document_id}],
                "reviewStatus": "needs_review",
                "verifiedBy": None,
                "verifiedAt": None,
                "relevanceScore": analysis["relevanceScore"],
                "tags": analysis["tags"],
            }
            if analysis.get("secondaryDocketIds"):
                event_record["secondaryDocketIds"] = list(analysis["secondaryDocketIds"])
            if analysis.get("bridgeMechanism"):
                event_record["bridgeMechanism"] = analysis["bridgeMechanism"]
            if analysis.get("bridgeCounterargument"):
                event_record["bridgeCounterargument"] = analysis["bridgeCounterargument"]

            ev_errors = validate_single_event(event_record, docket_ids, schema, prefix="candidate_event", dockets_by_id=dockets_by_id)
            if ev_errors:
                quarantined.append({"url": cand.url, "title": cand.title, "reason": "; ".join(ev_errors), "timestamp": now_iso})
                continue

            existing_event_ids.add(eid)
            added_events.append(event_record)
            existing_event_urls.add(cand.url)

            for sec_did in analysis.get("secondaryDocketIds") or []:
                if sec_did in dockets_by_id and cand.published_date > dockets_by_id[sec_did].get("lastUpdated", ""):
                    dockets_by_id[sec_did]["lastUpdated"] = cand.published_date

            if matched_docket and matched_docket in dockets_by_id:
                parent = dockets_by_id[matched_docket]
                if cand.published_date > parent.get("lastUpdated", ""):
                    parent["lastUpdated"] = cand.published_date
                ev_text_low = f"{cand.title} {cand.docket_hint}".lower()
                new_docket_match = bool(
                    cand.docket_hint
                    and cand.docket_hint.lower() not in str(parent.get("docketNumber") or "").lower()
                )
                procedural_shift = (
                    event_record["eventType"] in ("Final Rule", "Commission Order")
                    or any(tok in ev_text_low for tok in ("205(d)", "section 205", "compliance", "abeyance", "amendment", "tariff revision"))
                    or new_docket_match
                )
                if procedural_shift:
                    docket_status_flags.append(
                        {
                            "docketId": matched_docket,
                            "currentStatus": str(parent.get("status") or ""),
                            "eventId": eid,
                            "reason": f"New {event_record['eventType']} ({cand.docket_hint or cand.title[:80]}) linked to this proceeding — review whether docket status or relatedDockets should be updated.",
                        }
                    )

        # P0-6 & R1-4: Grounded deadlines
        candidate_deadlines: list[dict[str, Any]] = []
        if cand.comment_deadline:
            dl_entry: dict[str, Any] = {
                "title": f"Comment Deadline: {cand.title[:80]}",
                "date": cand.comment_deadline,
                "dateCertainty": "hard",
                "deadlineType": "Comment Deadline",
                "notes": f"Comment close date from {cand.source_name}.",
            }
            if cand.comment_cutoff_time and cand.comment_cutoff_timezone:
                dl_entry["cutoffTime"] = cand.comment_cutoff_time
                dl_entry["cutoffTimezone"] = cand.comment_cutoff_timezone
                dl_entry["cutoffKind"] = cand.comment_cutoff_kind or "filing_cutoff"
            candidate_deadlines.append(dl_entry)

        source_text_blob = f"{cand.title} {cand.raw_text}"
        for dl in analysis.get("extractedDeadlines", []):
            # R1-4: Skip LLM deadlines that are in the past or equal to publication date
            if dl["date"] < today_iso or dl["date"] == cand.published_date:
                discarded_deadlines.append({"url": cand.url, "date": dl["date"], "title": dl["title"]})
                continue
            if date_appears_in_text(dl["date"], source_text_blob):
                dl_copy = dict(dl)
                dl_copy["dateCertainty"] = "estimated"
                candidate_deadlines.append(dl_copy)
            else:
                discarded_deadlines.append({"url": cand.url, "date": dl["date"], "title": dl["title"]})

        for dl in candidate_deadlines:
            # P0-2: Check if a verified deadline already exists for this same sourceUrl or documentId + deadlineType
            verified_conflict = False
            for vdl in verified_deadlines:
                same_source = bool(
                    (cand.url and vdl.get("sourceUrl") == cand.url)
                    or (cand.document_id and vdl.get("documentId") == cand.document_id)
                )
                if same_source and vdl.get("deadlineType") == dl["deadlineType"]:
                    if dl["date"] != vdl.get("date"):
                        _record_pending_revision("deadline", vdl, dl["date"], dl["title"], cand.url)
                    verified_conflict = True
                    break
            if verified_conflict:
                continue

            dedup_key = (matched_docket or cand.url, dl["date"], dl["deadlineType"])
            if dedup_key in existing_dl_keys:
                continue
            dl_id = f"dl-{dl['date']}-{_slugify(analysis['agency'])}-{_slugify(dl['title'], 32)}"
            if dl_id in existing_dl_ids:
                continue
            dl_record: dict[str, Any] = {
                "id": dl_id,
                "docketId": matched_docket,
                "title": dl["title"][:300],
                "date": dl["date"],
                "firstSeen": now_iso,
                "dateCertainty": dl.get("dateCertainty", "estimated"),
                "deadlineType": dl["deadlineType"],
                "region": cand.region or "US",
                "agency": analysis["agency"],
                "sector": analysis["sector"],
                "status": "upcoming" if dl["date"] >= today_iso else "passed",
                "reviewStatus": "needs_review",
                "verifiedBy": None,
                "verifiedAt": None,
                "notes": dl.get("notes", ""),
                "sourceName": "News (secondary)" if cand.is_secondary_news else cand.source_name,
                "sourceUrl": cand.url,
                "documentId": cand.document_id,
            }
            if analysis.get("secondaryDocketIds"):
                dl_record["secondaryDocketIds"] = list(analysis["secondaryDocketIds"])
            if dl.get("cutoffTime") and dl.get("cutoffTimezone"):
                dl_record["cutoffTime"] = dl["cutoffTime"]
                dl_record["cutoffTimezone"] = dl["cutoffTimezone"]
                if dl.get("cutoffKind"):
                    dl_record["cutoffKind"] = dl["cutoffKind"]
            dl_errors = validate_single_deadline(dl_record, docket_ids, schema, prefix="candidate_deadline")
            if dl_errors:
                quarantined.append({"url": cand.url, "title": dl_record["title"], "reason": "; ".join(dl_errors), "timestamp": now_iso})
                continue
            existing_dl_keys.add(dedup_key)
            existing_dl_ids.add(dl_id)
            added_deadlines.append(dl_record)

    alert_needed = (
        bool(llm_failure)
        or (enabled_count > 0 and failed_count > enabled_count / 2)
        or any(int(h.get("consecutiveFailures", 0)) >= 3 for h in collector_health.values())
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
        "docketStatusFlags": docket_status_flags,
        "pendingRevisions": new_pending_revisions,
        "mergedSourcesCount": merged_sources_count,
        "quarantined": quarantined,
        "discardedDeadlines": discarded_deadlines,
        "collectorHealth": collector_health,
        "contentChanged": content_changed,
        "llmFailure": llm_failure,
        "alertNeeded": alert_needed,
    }

    if not dry_run:
        status_flipped = False
        for dl in deadlines_doc["deadlines"]:
            if dl.get("status") == "upcoming" and dl.get("date", "") < today_iso:
                dl["status"] = "passed"
                status_flipped = True
        docket_rollovers = rollover_expired_docket_statuses(dockets_doc, today=now_dt.date())
        if docket_rollovers:
            status_flipped = True
            summary["docketRollovers"] = docket_rollovers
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
        state_doc["pendingRevisions"] = existing_pending_revisions

        status_doc = {
            "schemaVersion": "2.0",
            "lastPipelineRun": now_iso,
            "collectorHealth": collector_health,
        }

        # R1-2: Validate ALL modified documents strictly IN MEMORY before writing anything to disk!
        mem_errors, _mem_warnings = validate_payloads_in_memory(
            dockets_doc,
            events_doc,
            deadlines_doc,
            matrix_doc,
            state_doc,
            schema,
            strict=True,
            status_doc=status_doc,
        )
        if mem_errors:
            raise RuntimeError(f"Pre-write in-memory validation failed (no files modified): {mem_errors}")

        if quarantined:
            rejected_doc["rejected"] = (quarantined + rejected_doc.get("rejected", []))[:500]
            _atomic_write_json(rejected_path, rejected_doc)

        if content_changed:
            _atomic_write_json(data_dir / "dockets.json", dockets_doc)
            _atomic_write_json(data_dir / "events.json", events_doc)
            _atomic_write_json(data_dir / "deadlines.json", deadlines_doc)

        _atomic_write_json(data_dir / "state.json", state_doc)
        _atomic_write_json(status_path, status_doc)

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
    parser.add_argument("--summary-file", type=Path, default=None)
    parser.add_argument("--alert-file", type=Path, default=None)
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
    except LLMServiceError as exc:
        print(f"LLM ERROR: {exc}", file=sys.stderr)
        if args.alert_file:
            args.alert_file.write_text(json.dumps({"llmFailure": str(exc)}, indent=2), encoding="utf-8")
        if args.summary_file:
            args.summary_file.write_text(f"# Pipeline Failed (LLM Error)\n\n`{exc}`\n", encoding="utf-8")
        return 3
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
        args.alert_file.write_text(
            json.dumps({"llmFailure": result.get("llmFailure"), "collectorHealth": result["collectorHealth"]}, indent=2),
            encoding="utf-8",
        )

    print(
        f"Pipeline finished ({'DRY RUN' if args.dry_run else 'SAVED'}): "
        f"raw={result['rawCount']}, new={result['newCount']}, "
        f"pre_filtered={result['preFilteredCount']}, added_events={len(result['addedEvents'])}, "
        f"merged_sources={result['mergedSourcesCount']}, added_deadlines={len(result['addedDeadlines'])}, "
        f"quarantined={len(result['quarantined'])}."
    )
    if result.get("llmFailure"):
        print(f"LLM outage stopped run early: {result['llmFailure']}", file=sys.stderr)
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
