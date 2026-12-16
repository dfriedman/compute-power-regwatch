#!/usr/bin/env python3
"""
Unified System Health Diagnostic Engine for Compute & Power RegWatch.
Python 3.11 standard library only.

Audits 5 core dimensions (+ optional external link-check report):
  1. Pipeline & Collector Health (freshness, hard errors, silent zero-item streaks, pending revisions)
  2. Human Review Queue & Verification Coverage (high-priority backlog, oldest unreviewed item, coverage %)
  3. Curated Dataset Freshness ("Truth Rot" guard for tariffs, derivatives checkpoints, queues, credit tape, dormant dockets)
  4. Deadlines Lifecycle Integrity (overdue active deadlines, unverified catalysts within 7 days)
  5. Schema, Feeds & Snapshot Integrity (strict validate.py check)
  6. External Source Links (when --link-report JSON from scripts/check_links.py is supplied)

Usage:
  python scripts/health_check.py
  python scripts/health_check.py --json
  python scripts/health_check.py --link-report /tmp/link-report.json --markdown-out /tmp/health.md --alert-out /tmp/health-alert.json
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.validate import validate_data_dir
from scripts.verify import build_review_queue

DATA_DIR = ROOT_DIR / "data"

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# Threshold constants (calibrated for a solo-maintained daily regulatory tracker)
PIPELINE_WARN_HOURS = 36.0
PIPELINE_CRIT_HOURS = 72.0
SILENT_ZERO_RUNS_WARN = 14
QUEUE_HIGH_WARN = 8
QUEUE_HIGH_CRIT = 20
QUEUE_AGE_WARN_DAYS = 10
QUEUE_AGE_CRIT_DAYS = 28
PENDING_TARIFF_STALE_DAYS = 120
MARKET_SIGNALS_WARN_DAYS = 45
MARKET_SIGNALS_CRIT_DAYS = 90
CREDIT_TAPE_WARN_DAYS = 45
DORMANT_DOCKET_DAYS = 150

CLOSED_DEADLINE_STATUSES = {"completed", "completed_early", "closed", "superseded", "passed", "cancelled"}
PENDING_TARIFF_CATEGORIES = {"pending", "proposed", "compliance"}
SEVERITY_RANK = {"critical": 0, "warn": 1, "info": 2}


def _load_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def _parse_iso_date(val: Any) -> date | None:
    if not isinstance(val, str):
        return None
    s = val.strip()[:10]
    if not ISO_DATE_RE.match(s):
        return None
    try:
        return date.fromisoformat(s)
    except ValueError:
        return None


def _parse_iso_dt(val: Any) -> datetime | None:
    if not isinstance(val, str) or not val.strip():
        return None
    s = val.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _worst_status(statuses: list[str]) -> str:
    if "critical" in statuses:
        return "critical"
    if "warn" in statuses:
        return "warn"
    return "ok"


def run_health_check(
    data_dir: Path = DATA_DIR,
    repo_root: Path | None = None,
    as_of: datetime | None = None,
    link_report: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute structured system health diagnostics across all RegWatch subsystems."""
    now_dt = (as_of or datetime.now(timezone.utc)).astimezone(timezone.utc)
    today = now_dt.date()
    today_iso = today.isoformat()
    resolved_root = repo_root if repo_root is not None else (data_dir.parent if data_dir.name == "data" else ROOT_DIR)

    status_doc = _load_json(data_dir / "status.json", {}) or {}
    state_doc = _load_json(data_dir / "state.json", {}) or {}
    sources_doc = _load_json(data_dir / "sources.json", {}) or {}
    meta_doc = _load_json(data_dir / "meta.json", {}) or {}
    events_doc = _load_json(data_dir / "events.json", {}) or {}
    deadlines_doc = _load_json(data_dir / "deadlines.json", {}) or {}
    dockets_doc = _load_json(data_dir / "dockets.json", {}) or {}
    matrix_doc = _load_json(data_dir / "matrix.json", {}) or {}
    signals_doc = _load_json(data_dir / "market_signals.json", {}) or {}
    credit_doc = _load_json(data_dir / "credit_deals.json", {}) or {}
    rejected_doc = _load_json(data_dir / "rejected.json", {}) or {}

    events = events_doc.get("events", [])
    deadlines = deadlines_doc.get("deadlines", [])
    dockets = dockets_doc.get("dockets", [])

    findings: list[dict[str, Any]] = []

    def add_finding(
        severity: str,
        dimension: str,
        code: str,
        title: str,
        detail: str,
        recommendation: str,
        ids: list[str] | None = None,
        actionable_alert: bool = False,
    ) -> None:
        findings.append(
            {
                "severity": severity,
                "actionableAlert": actionable_alert or severity == "critical",
                "dimension": dimension,
                "code": code,
                "title": title,
                "detail": detail,
                "ids": ids or [],
                "recommendation": recommendation,
            }
        )

    # ------------------------------------------------------------------
    # 1. Pipeline & Collector Health
    # ------------------------------------------------------------------
    dim1_statuses: list[str] = []
    last_run_raw = status_doc.get("lastPipelineRun") or state_doc.get("lastRunAt")
    last_run_dt = _parse_iso_dt(last_run_raw)
    hours_since_run: float | None = None
    if last_run_dt is None:
        dim1_statuses.append("critical")
        add_finding(
            "critical",
            "pipeline",
            "PIPELINE_NO_TIMESTAMP",
            "Missing pipeline run timestamp",
            "Neither data/status.json nor data/state.json contains a valid lastPipelineRun timestamp.",
            "Trigger the Daily Regulatory Update workflow and inspect GitHub Actions logs.",
            actionable_alert=True,
        )
    else:
        hours_since_run = round((now_dt - last_run_dt).total_seconds() / 3600.0, 1)
        if hours_since_run > PIPELINE_CRIT_HOURS:
            dim1_statuses.append("critical")
            add_finding(
                "critical",
                "pipeline",
                "PIPELINE_STALE_CRITICAL",
                f"Daily pipeline has not run in {hours_since_run:.0f} hours",
                f"Last recorded run was {last_run_raw} (threshold: {PIPELINE_CRIT_HOURS:.0f}h).",
                "Check .github/workflows/daily-update.yml in GitHub Actions for failures or disabled cron schedule.",
                actionable_alert=True,
            )
        elif hours_since_run > PIPELINE_WARN_HOURS:
            dim1_statuses.append("warn")
            add_finding(
                "warn",
                "pipeline",
                "PIPELINE_STALE_WARN",
                f"Daily pipeline overdue ({hours_since_run:.0f} hours since last run)",
                f"Last recorded run was {last_run_raw} (expected twice daily at 12:00 & 22:00 UTC).",
                "Check recent Daily Regulatory Update runs in GitHub Actions.",
                actionable_alert=True,
            )

    collector_health_map = status_doc.get("collectorHealth") or state_doc.get("collectorHealth") or {}
    collectors_table: list[dict[str, Any]] = []
    hard_failing: list[str] = []
    repeated_failing: list[str] = []
    silent_zero: list[str] = []
    awaiting_first_run: list[str] = []
    enabled_collectors = 0
    active_collectors = 0
    skipped_collectors = 0
    ok_collectors = 0

    for cfg in sources_doc.get("collectors", []):
        cid = cfg.get("id", "unknown")
        enabled = bool(cfg.get("enabled", True))
        rec = collector_health_map.get(cid)
        if enabled:
            enabled_collectors += 1
        if rec is None:
            row_status = "awaiting_first_run" if enabled else "disabled"
            if enabled:
                awaiting_first_run.append(cid)
            collectors_table.append(
                {
                    "id": cid,
                    "agency": cfg.get("agency", ""),
                    "tier": cfg.get("tier", ""),
                    "enabled": enabled,
                    "status": row_status,
                    "lastSuccess": None,
                    "itemsLastRun": 0,
                    "consecutiveFailures": 0,
                    "consecutiveZeroRuns": 0,
                    "lastNonZeroRun": None,
                    "lastError": "",
                }
            )
            continue

        c_status = str(rec.get("status", "unknown"))
        consec_fail = int(rec.get("consecutiveFailures", 0) or 0)
        consec_zero = int(rec.get("consecutiveZeroRuns", 0) or 0)
        items_last = int(rec.get("itemsLastRun", 0) or 0)
        collectors_table.append(
            {
                "id": cid,
                "agency": cfg.get("agency", ""),
                "tier": cfg.get("tier", ""),
                "enabled": enabled,
                "status": c_status,
                "lastSuccess": rec.get("lastSuccess"),
                "itemsLastRun": items_last,
                "consecutiveFailures": consec_fail,
                "consecutiveZeroRuns": consec_zero,
                "lastNonZeroRun": rec.get("lastNonZeroRun"),
                "lastError": str(rec.get("lastError") or ""),
            }
        )

        if not enabled or c_status == "disabled":
            continue
        if c_status.startswith("skipped"):
            skipped_collectors += 1
            continue

        active_collectors += 1
        if c_status in ("ok", "partial") and consec_fail == 0:
            ok_collectors += 1
            if consec_zero >= SILENT_ZERO_RUNS_WARN:
                silent_zero.append(cid)
        elif c_status in ("error", "empty_parse") or consec_fail > 0:
            hard_failing.append(cid)
            if consec_fail >= 3:
                repeated_failing.append(cid)

    if repeated_failing:
        dim1_statuses.append("critical")
        add_finding(
            "critical",
            "pipeline",
            "COLLECTOR_REPEATED_FAILURE",
            f"{len(repeated_failing)} collector(s) failing >=3 consecutive runs",
            f"Collectors: {', '.join(repeated_failing)}.",
            "Inspect endpoint URLs, WAF blocks, or HTML/RSS parser changes in scripts/collectors/.",
            ids=repeated_failing,
            actionable_alert=True,
        )
    elif hard_failing:
        dim1_statuses.append("warn")
        add_finding(
            "warn",
            "pipeline",
            "COLLECTOR_ERROR",
            f"{len(hard_failing)} collector(s) failed on last run",
            f"Collectors: {', '.join(hard_failing)}.",
            "Monitor next daily run or inspect error text in data/status.json.",
            ids=hard_failing,
            actionable_alert=True,
        )

    if silent_zero:
        dim1_statuses.append("warn")
        add_finding(
            "warn",
            "pipeline",
            "COLLECTOR_SILENT_ZERO",
            f"{len(silent_zero)} collector(s) returned 0 items for {SILENT_ZERO_RUNS_WARN}+ consecutive runs",
            f"Silent-zero collectors: {', '.join(silent_zero)}. Feed markup, URL, or keywords may have drifted.",
            "Spot-check each source URL and keyword list in data/sources.json.",
            ids=silent_zero,
            actionable_alert=True,
        )

    if awaiting_first_run:
        add_finding(
            "info",
            "pipeline",
            "COLLECTOR_AWAITING_FIRST_RUN",
            f"{len(awaiting_first_run)} newly enabled collector(s) awaiting first scheduled run",
            f"Not yet recorded in data/status.json: {', '.join(awaiting_first_run)}.",
            "Will populate automatically at the next scheduled Regulatory Update run (12:00 or 22:00 UTC).",
            ids=awaiting_first_run,
            actionable_alert=False,
        )

    pending_revisions = state_doc.get("pendingRevisions") or []
    if pending_revisions:
        dim1_statuses.append("warn")
        rev_ids = [str(r.get("recordId") or r.get("id") or "?") for r in pending_revisions[:10]]
        add_finding(
            "warn",
            "pipeline",
            "PENDING_REVISIONS",
            f"{len(pending_revisions)} pending revision(s) proposed against verified records",
            f"Pipeline detected date or title changes on already-verified record(s): {', '.join(rev_ids)}.",
            "Inspect and resolve in the Local Review Console Priority Queue.",
            ids=rev_ids,
            actionable_alert=False,
        )

    dim1_status = _worst_status(dim1_statuses)
    dim1_summary = (
        f"Last run {hours_since_run:.1f}h ago · {ok_collectors}/{active_collectors} active collectors OK"
        if hours_since_run is not None
        else f"{ok_collectors}/{active_collectors} active collectors OK"
    )
    if hard_failing:
        dim1_summary += f" · {len(hard_failing)} failing"
    if silent_zero:
        dim1_summary += f" · {len(silent_zero)} silent-zero"
    if awaiting_first_run:
        dim1_summary += f" · {len(awaiting_first_run)} awaiting first run"
    if skipped_collectors:
        dim1_summary += f" · {skipped_collectors} skipped"

    # ------------------------------------------------------------------
    # 2. Human Review Queue & Verification Coverage
    # ------------------------------------------------------------------
    dim2_statuses: list[str] = []
    queue = build_review_queue(data_dir=data_dir, today_iso=today_iso)
    high_awaiting = [q for q in queue if q.get("priority") == "high" and q.get("reviewStatus") != "verified"]

    active_events = [e for e in events if e.get("reviewStatus") != "rejected"]
    active_deadlines = [d for d in deadlines if d.get("reviewStatus") != "rejected"]
    ver_events = sum(1 for e in active_events if e.get("reviewStatus") == "verified")
    ver_deadlines = sum(1 for d in active_deadlines if d.get("reviewStatus") == "verified")
    total_active = len(active_events) + len(active_deadlines)
    total_verified = ver_events + ver_deadlines
    coverage_pct = round((100.0 * total_verified / total_active), 1) if total_active else 100.0

    # Compute age of oldest unverified high-priority event (by publishedDate) or deadline (by firstSeen/date)
    oldest_high_age_days = 0
    oldest_high_id = ""
    events_by_id = {e.get("id"): e for e in events}
    deadlines_by_id = {d.get("id"): d for d in deadlines}
    for q in high_awaiting:
        qid = str(q.get("id") or "")
        rec = events_by_id.get(qid) or deadlines_by_id.get(qid) or {}
        ref_dt = _parse_iso_date(rec.get("publishedDate")) or _parse_iso_date(rec.get("addedDate"))
        if ref_dt and ref_dt <= today:
            age = (today - ref_dt).days
            if age > oldest_high_age_days:
                oldest_high_age_days = age
                oldest_high_id = qid

    if len(high_awaiting) >= QUEUE_HIGH_CRIT:
        dim2_statuses.append("critical")
        add_finding(
            "critical",
            "review",
            "REVIEW_QUEUE_HIGH_BACKLOG",
            f"{len(high_awaiting)} high-priority items awaiting human verification",
            f"Threshold is {QUEUE_HIGH_CRIT}. Unverified near-term deadlines or primary filings are accumulating on the live site.",
            "Open the Local Review Console (Desktop shortcut) and verify or reject Priority Queue items.",
            ids=[str(q.get("id")) for q in high_awaiting[:8]],
            actionable_alert=True,
        )
    elif len(high_awaiting) >= QUEUE_HIGH_WARN:
        dim2_statuses.append("warn")
        add_finding(
            "warn",
            "review",
            "REVIEW_QUEUE_ELEVATED",
            f"{len(high_awaiting)} high-priority items awaiting verification",
            f"Priority Queue has {len(high_awaiting)} unverified high-priority items ({ver_events}/{len(active_events)} events & {ver_deadlines}/{len(active_deadlines)} deadlines verified).",
            "Open the Local Review Console to clear the Priority Queue.",
            ids=[str(q.get("id")) for q in high_awaiting[:8]],
            actionable_alert=False,
        )

    if oldest_high_age_days >= QUEUE_AGE_CRIT_DAYS:
        dim2_statuses.append("warn")
        add_finding(
            "warn",
            "review",
            "REVIEW_ITEM_OLD",
            f"Oldest unverified high-priority item is {oldest_high_age_days} days old",
            f"Record `{oldest_high_id}` has been unverified for {oldest_high_age_days} days.",
            "Verify or reject aging Priority Queue items so primary-source claims stay audited.",
            ids=[oldest_high_id] if oldest_high_id else [],
            actionable_alert=False,
        )
    elif oldest_high_age_days >= QUEUE_AGE_WARN_DAYS:
        add_finding(
            "info",
            "review",
            "REVIEW_ITEM_AGING",
            f"Oldest unverified high-priority item is {oldest_high_age_days} days old",
            f"Record `{oldest_high_id}` is waiting in the Priority Queue.",
            "Review on your next weekly pass in the Local Review Console.",
            ids=[oldest_high_id] if oldest_high_id else [],
            actionable_alert=False,
        )

    rejected_pipeline_cnt = len(rejected_doc.get("rejected", []))
    rejected_human_cnt = sum(1 for e in events if e.get("reviewStatus") == "rejected") + sum(
        1 for d in deadlines if d.get("reviewStatus") == "rejected"
    )
    last_human_review = (meta_doc.get("reviewStats") or {}).get("lastHumanReview")
    dim2_status = _worst_status(dim2_statuses)
    dim2_summary = (
        f"{len(high_awaiting)} high-priority awaiting · {total_verified}/{total_active} verified ({coverage_pct}%)"
    )

    # ------------------------------------------------------------------
    # 3. Curated Dataset Freshness ("Truth Rot" Guard)
    # ------------------------------------------------------------------
    dim3_statuses: list[str] = []

    # 3a. Power tariffs with pending/proposed/compliance status and old lastChange
    stale_pending_tariffs: list[str] = []
    for row in matrix_doc.get("powerTariffsMatrix", []):
        if row.get("trackForCompute") is False:
            continue
        cat = str(row.get("statusCategory") or "").lower()
        lc = _parse_iso_date(row.get("lastChange"))
        if cat in PENDING_TARIFF_CATEGORIES and lc and (today - lc).days > PENDING_TARIFF_STALE_DAYS:
            stale_pending_tariffs.append(f"{row.get('jurisdiction', '?')} ({row.get('lastChange')})")
    if stale_pending_tariffs:
        dim3_statuses.append("warn")
        add_finding(
            "warn",
            "freshness",
            "STALE_PENDING_TARIFFS",
            f"{len(stale_pending_tariffs)} pending/proposed tariff row(s) unchanged for >{PENDING_TARIFF_STALE_DAYS} days",
            f"Check whether agency orders or compliance filings have moved: {'; '.join(stale_pending_tariffs[:5])}.",
            "Verify current docket status on the agency portal and update data/matrix.json lastChange/status.",
            ids=stale_pending_tariffs[:10],
            actionable_alert=False,
        )

    # 3b. Compute derivatives venues with passed nextCheckpoint still pending
    passed_venue_checkpoints: list[str] = []
    for row in matrix_doc.get("computeDerivativesMatrix", []):
        cat = str(row.get("statusCategory") or "").lower()
        nc = _parse_iso_date(row.get("nextCheckpoint"))
        if cat == "pending" and nc and nc < today:
            passed_venue_checkpoints.append(f"{row.get('venue', '?')} (checkpoint {row.get('nextCheckpoint')})")
    if passed_venue_checkpoints:
        dim3_statuses.append("warn")
        add_finding(
            "warn",
            "freshness",
            "PASSED_VENUE_CHECKPOINT",
            f"{len(passed_venue_checkpoints)} compute venue checkpoint date(s) have passed",
            f"Venues still marked pending past checkpoint: {'; '.join(passed_venue_checkpoints)}.",
            "Check CFTC / exchange filings for extensions or launch notices and update data/matrix.json.",
            ids=passed_venue_checkpoints,
            actionable_alert=True,
        )

    # 3c. Market signals (PJM BRA, Queue Audits, Siting Scorecard) freshness
    sig_dt = _parse_iso_date(signals_doc.get("lastUpdated"))
    sig_age = (today - sig_dt).days if sig_dt else None
    if sig_age is not None and sig_age > MARKET_SIGNALS_CRIT_DAYS:
        dim3_statuses.append("critical")
        add_finding(
            "critical",
            "freshness",
            "MARKET_SIGNALS_STALE",
            f"Market signals & queue audits last updated {sig_age} days ago ({signals_doc.get('lastUpdated')})",
            "PJM BRA auction prints, ISO queue realization audits (ERCOT, BPA, Ofgem, AESO, PJM), and siting scorecard need refresh.",
            "Refresh primary ISO queue snapshots and update data/market_signals.json.",
            actionable_alert=True,
        )
    elif sig_age is not None and sig_age > MARKET_SIGNALS_WARN_DAYS:
        dim3_statuses.append("warn")
        add_finding(
            "warn",
            "freshness",
            "MARKET_SIGNALS_AGING",
            f"Market signals & queue audits last updated {sig_age} days ago ({signals_doc.get('lastUpdated')})",
            "Consider refreshing ISO queue snapshots and PJM BRA results.",
            "Check ERCOT/BPA/Ofgem/PJM portals and update data/market_signals.json.",
            actionable_alert=False,
        )

    # 3d. SEC EDGAR AI Credit Deal Tape freshness
    credit_dt = _parse_iso_date(credit_doc.get("lastUpdated"))
    credit_age = (today - credit_dt).days if credit_dt else None
    if credit_age is not None and credit_age > CREDIT_TAPE_WARN_DAYS:
        dim3_statuses.append("warn")
        add_finding(
            "warn",
            "freshness",
            "CREDIT_TAPE_AGING",
            f"SEC EDGAR AI Credit Deal Tape last updated {credit_age} days ago ({credit_doc.get('lastUpdated')})",
            "New 8-K/424B neocloud or AI-HPC financings may need to be added to data/credit_deals.json.",
            "Review recent sec-edgar-ai-credit events and append new verified deals to data/credit_deals.json.",
            actionable_alert=False,
        )

    # 3e. Dormant active dockets (no linked event & lastUpdated > 150 days ago)
    latest_event_by_docket: dict[str, date] = {}
    for ev in active_events:
        did = ev.get("docketId")
        ed = _parse_iso_date(ev.get("publishedDate"))
        if did and ed:
            prev_d = latest_event_by_docket.get(did)
            if prev_d is None or ed > prev_d:
                latest_event_by_docket[did] = ed

    dormant_dockets: list[str] = []
    for dk in dockets:
        if str(dk.get("status") or "").lower() not in ("active", "open", "pending", "in_progress"):
            continue
        did = str(dk.get("id") or "")
        ref_dates = [
            d
            for d in (
                latest_event_by_docket.get(did),
                _parse_iso_date(dk.get("lastUpdated")),
                _parse_iso_date(dk.get("openedDate")),
            )
            if d is not None
        ]
        if ref_dates and (today - max(ref_dates)).days > DORMANT_DOCKET_DAYS:
            dormant_dockets.append(did)
    if dormant_dockets:
        dim3_statuses.append("warn")
        add_finding(
            "warn",
            "freshness",
            "DORMANT_ACTIVE_DOCKETS",
            f"{len(dormant_dockets)} active proceeding(s) have had no activity for >{DORMANT_DOCKET_DAYS} days",
            f"Proceedings: {', '.join(dormant_dockets[:8])}.",
            "Verify if these dockets have closed, settled, or been superseded in data/dockets.json.",
            ids=dormant_dockets[:10],
            actionable_alert=False,
        )

    dim3_status = _worst_status(dim3_statuses)
    tariff_count = sum(1 for r in matrix_doc.get("powerTariffsMatrix", []) if r.get("trackForCompute") is not False)
    exp_count = len(matrix_doc.get("exposureMatrix", []))
    queue_audit_count = len(signals_doc.get("queueAudits", []))
    dim3_summary = (
        f"{tariff_count} tariffs · {exp_count} regimes · {queue_audit_count} queue audits"
        + (f" · signals {sig_age}d old" if sig_age is not None else "")
    )

    # ------------------------------------------------------------------
    # 4. Deadlines Lifecycle Integrity
    # ------------------------------------------------------------------
    dim4_statuses: list[str] = []
    overdue_deadlines: list[str] = []
    imminent_unverified: list[str] = []
    upcoming_count = 0

    for dl in active_deadlines:
        st = str(dl.get("status") or "upcoming").lower()
        dl_date = _parse_iso_date(dl.get("date"))
        dl_id = str(dl.get("id") or "")
        if st in CLOSED_DEADLINE_STATUSES:
            continue
        if dl_date is None:
            continue
        delta_days = (dl_date - today).days
        if delta_days < -1:
            overdue_deadlines.append(f"{dl_id} ({dl.get('date')})")
        else:
            upcoming_count += 1
            if 0 <= delta_days <= 7 and dl.get("reviewStatus") != "verified":
                imminent_unverified.append(f"{dl_id} ({dl.get('date')})")

    if overdue_deadlines:
        dim4_statuses.append("warn")
        add_finding(
            "warn",
            "deadlines",
            "DEADLINE_OVERDUE",
            f"{len(overdue_deadlines)} past deadline(s) still marked active/upcoming",
            f"Overdue (>1 day past due): {', '.join(overdue_deadlines[:8])}.",
            "Transition satisfied or elapsed deadlines to 'completed' / 'passed' in data/deadlines.json.",
            ids=overdue_deadlines[:10],
            actionable_alert=True,
        )

    if imminent_unverified:
        dim4_statuses.append("warn")
        add_finding(
            "warn",
            "deadlines",
            "IMMINENT_UNVERIFIED_DEADLINES",
            f"{len(imminent_unverified)} deadline(s) due within 7 days are still unverified",
            f"Near-term unverified catalysts: {', '.join(imminent_unverified[:6])}.",
            "Verify exact date, cutoff time, and primary source in the Local Review Console before the deadline hits.",
            ids=imminent_unverified[:10],
            actionable_alert=False,
        )

    dim4_status = _worst_status(dim4_statuses)
    dim4_summary = f"{upcoming_count} upcoming · {len(overdue_deadlines)} overdue · {len(imminent_unverified)} due <=7d unverified"

    # ------------------------------------------------------------------
    # 5. Schema, Feeds & Snapshot Integrity
    # ------------------------------------------------------------------
    dim5_statuses: list[str] = []
    index_path = resolved_root / "index.html"
    val_errors, val_warnings = validate_data_dir(
        data_dir,
        strict=True,
        index_path=index_path if index_path.exists() else None,
    )
    if val_errors:
        dim5_statuses.append("critical")
        add_finding(
            "critical",
            "integrity",
            "VALIDATION_ERRORS",
            f"Strict schema validation reported {len(val_errors)} error(s)",
            "; ".join(val_errors[:5]),
            "Run `python scripts/validate.py --strict` and resolve all schema or snapshot mismatches.",
            actionable_alert=True,
        )
    if val_warnings:
        dim5_statuses.append("warn")
        add_finding(
            "warn",
            "integrity",
            "VALIDATION_WARNINGS",
            f"Strict schema validation reported {len(val_warnings)} warning(s)",
            "; ".join(val_warnings[:5]),
            "Run `python scripts/validate.py --strict` to review warnings.",
            actionable_alert=False,
        )
    dim5_status = _worst_status(dim5_statuses)
    dim5_summary = (
        f"validate.py --strict: {len(val_errors)} errors, {len(val_warnings)} warnings"
    )

    dimensions: list[dict[str, Any]] = [
        {
            "id": "pipeline",
            "title": "Pipeline & Collectors",
            "status": dim1_status,
            "summary": dim1_summary,
            "metrics": {
                "lastPipelineRun": last_run_raw,
                "hoursSinceRun": hours_since_run,
                "enabledCollectors": enabled_collectors,
                "okCollectors": ok_collectors,
                "failingCollectors": len(hard_failing),
                "silentZeroCollectors": len(silent_zero),
                "pendingRevisions": len(pending_revisions),
            },
        },
        {
            "id": "review",
            "title": "Human Review & Provenance",
            "status": dim2_status,
            "summary": dim2_summary,
            "metrics": {
                "highPriorityAwaiting": len(high_awaiting),
                "verifiedEvents": ver_events,
                "activeEvents": len(active_events),
                "verifiedDeadlines": ver_deadlines,
                "activeDeadlines": len(active_deadlines),
                "coveragePct": coverage_pct,
                "oldestHighAgeDays": oldest_high_age_days,
                "lastHumanReview": last_human_review,
                "rejectedPipelineCount": rejected_pipeline_cnt,
                "rejectedHumanCount": rejected_human_cnt,
            },
        },
        {
            "id": "freshness",
            "title": "Curated Data Freshness",
            "status": dim3_status,
            "summary": dim3_summary,
            "metrics": {
                "powerTariffs": tariff_count,
                "exposureRegimes": exp_count,
                "queueAudits": queue_audit_count,
                "stalePendingTariffs": len(stale_pending_tariffs),
                "passedVenueCheckpoints": len(passed_venue_checkpoints),
                "marketSignalsAgeDays": sig_age,
                "creditTapeAgeDays": credit_age,
                "dormantActiveDockets": len(dormant_dockets),
            },
        },
        {
            "id": "deadlines",
            "title": "Deadlines Lifecycle",
            "status": dim4_status,
            "summary": dim4_summary,
            "metrics": {
                "upcomingDeadlines": upcoming_count,
                "overdueDeadlines": len(overdue_deadlines),
                "imminentUnverified": len(imminent_unverified),
            },
        },
        {
            "id": "integrity",
            "title": "Schema, Feeds & Snapshot",
            "status": dim5_status,
            "summary": dim5_summary,
            "metrics": {
                "validationErrors": len(val_errors),
                "validationWarnings": len(val_warnings),
            },
        },
    ]

    # ------------------------------------------------------------------
    # 6. Optional External Source Link Health
    # ------------------------------------------------------------------
    if link_report is not None:
        dim6_statuses: list[str] = []
        broken_links = link_report.get("broken") or []
        warn_links = link_report.get("warn") or []
        ok_links = int(link_report.get("okCount", 0) or 0)
        total_links = int(link_report.get("totalChecked", 0) or 0)
        if broken_links:
            dim6_statuses.append("critical")
            sample = [f"{b.get('status')} {b.get('url')}" for b in broken_links[:5]]
            add_finding(
                "critical",
                "links",
                "BROKEN_EXTERNAL_LINKS",
                f"{len(broken_links)} broken external primary source link(s) (404/410/DNS)",
                "; ".join(sample),
                "Replace dead agency PDF/page URLs with current primary URLs or official archive links.",
                ids=[str(b.get("url")) for b in broken_links[:10]],
                actionable_alert=True,
            )
        elif warn_links:
            add_finding(
                "info",
                "links",
                "WAF_OR_TIMEOUT_LINKS",
                f"{len(warn_links)} external link(s) returned WAF/bot-block or timeout",
                "Government agency WAFs (403/429) often block automated HEAD/GET requests; spot-check periodically in a browser.",
                ids=[str(w.get("url")) for w in warn_links[:8]],
                recommendation="Spot-check flagged URLs in a regular browser if any look unfamiliar.",
                actionable_alert=False,
            )
        dimensions.append(
            {
                "id": "links",
                "title": "External Source Links",
                "status": _worst_status(dim6_statuses),
                "summary": f"{ok_links}/{total_links} OK · {len(warn_links)} WAF/timeout · {len(broken_links)} broken",
                "metrics": {
                    "totalChecked": total_links,
                    "okCount": ok_links,
                    "warnCount": len(warn_links),
                    "brokenCount": len(broken_links),
                },
            }
        )

    findings.sort(key=lambda f: (SEVERITY_RANK.get(f["severity"], 9), f["dimension"], f["code"]))
    overall = _worst_status([d["status"] for d in dimensions])
    actionable_findings = [f for f in findings if f["actionableAlert"]]

    return {
        "schemaVersion": "1.0",
        "generatedAt": now_dt.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "asOfDate": today_iso,
        "overallStatus": overall,
        "alertRecommended": bool(actionable_findings),
        "counts": {
            "critical": sum(1 for f in findings if f["severity"] == "critical"),
            "warn": sum(1 for f in findings if f["severity"] == "warn"),
            "info": sum(1 for f in findings if f["severity"] == "info"),
            "actionableAlerts": len(actionable_findings),
        },
        "dimensions": dimensions,
        "findings": findings,
        "collectors": collectors_table,
    }


def render_health_markdown(report: dict[str, Any]) -> str:
    """Render concise Markdown scorecard suitable for GitHub Step Summary or GitHub Issues."""
    badge = {"ok": "GREEN (Healthy)", "warn": "AMBER (Watch)", "critical": "RED (Action Needed)"}.get(
        report["overallStatus"], report["overallStatus"]
    )
    lines = [
        f"## RegWatch System Health Scorecard — {badge}",
        "",
        f"- **Generated:** `{report['generatedAt']}` (as of `{report['asOfDate']}`)",
        f"- **Findings:** {report['counts']['critical']} critical · {report['counts']['warn']} warnings · {report['counts']['info']} info",
        "",
        "| Subsystem | Status | Summary |",
        "| --- | --- | --- |",
    ]
    for dim in report["dimensions"]:
        st_lbl = {"ok": "OK", "warn": "WARN", "critical": "CRITICAL"}.get(dim["status"], dim["status"])
        lines.append(f"| **{dim['title']}** | `{st_lbl}` | {dim['summary']} |")

    if report["findings"]:
        lines.extend(["", "### Diagnostic Findings", ""])
        for f in report["findings"]:
            sev = f["severity"].upper()
            alert_tag = " *(alert)*" if f["actionableAlert"] else ""
            lines.append(f"- **[{sev}]**{alert_tag} **{f['title']}** — {f['detail']}")
            if f.get("recommendation"):
                lines.append(f"  - *Next step:* {f['recommendation']}")
    else:
        lines.extend(["", "All subsystems passed with zero warnings or critical findings."])

    lines.append("")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run Compute & Power RegWatch system health diagnostics.")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    parser.add_argument("--as-of", default=None, help="Override UTC date (YYYY-MM-DD) for deterministic checks")
    parser.add_argument("--link-report", type=Path, default=None, help="Optional JSON report from scripts/check_links.py")
    parser.add_argument("--json", action="store_true", dest="as_json", help="Print full JSON report to stdout")
    parser.add_argument("--markdown-out", type=Path, default=None, help="Write Markdown report to this file")
    parser.add_argument("--alert-out", type=Path, default=None, help="Write JSON alert payload only if alertRecommended is true")
    parser.add_argument("--append-step-summary", action="store_true", help="Append Markdown scorecard to $GITHUB_STEP_SUMMARY")
    parser.add_argument("--fail-on-critical", action="store_true", help="Exit with code 1 if overallStatus is critical")
    args = parser.parse_args(argv)

    as_of_dt: datetime | None = None
    if args.as_of:
        d = _parse_iso_date(args.as_of)
        if d is None:
            print(f"ERROR: Invalid --as-of date '{args.as_of}' (expected YYYY-MM-DD).", file=sys.stderr)
            return 2
        as_of_dt = datetime(d.year, d.month, d.day, 12, 0, 0, tzinfo=timezone.utc)

    link_rep = _load_json(args.link_report) if args.link_report and args.link_report.exists() else None
    report = run_health_check(data_dir=args.data_dir, as_of=as_of_dt, link_report=link_rep)
    md = render_health_markdown(report)

    if args.markdown_out:
        args.markdown_out.parent.mkdir(parents=True, exist_ok=True)
        args.markdown_out.write_text(md, encoding="utf-8")

    if args.append_step_summary:
        step_summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if step_summary:
            with open(step_summary, "a", encoding="utf-8") as fh:
                fh.write(md + "\n")

    if args.alert_out and report["alertRecommended"]:
        args.alert_out.parent.mkdir(parents=True, exist_ok=True)
        args.alert_out.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    if args.as_json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        print(md)

    if args.fail_on_critical and report["overallStatus"] == "critical":
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
