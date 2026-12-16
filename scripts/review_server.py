"""Local browser-based Admin & Health Console for Compute & Power RegWatch (Python 3.11 stdlib only).

Runs strictly on 127.0.0.1 (localhost) — zero admin code is shipped to the public GitHub Pages site.
Default view is System Health (with 1-click Live Link Check); optional tabs allow hiding noisy items,
restoring hidden items, or correcting mistyped deadline dates without adding public verification stamps.

Usage:
  python scripts/review_server.py
  python scripts/review_server.py --port 8787 --no-open
"""

from __future__ import annotations

import argparse
import functools
import json
import os
import secrets
import subprocess
import sys
import threading
import webbrowser
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.build_feeds import generate_all as build_feeds
from scripts.check_links import run_link_check
from scripts.health_check import run_health_check
from scripts.schema_loader import is_valid_iso_date
from scripts.validate import validate_data_dir

DATA_DIR = ROOT_DIR / "data"


def _atomic_write_json(path: Path, payload: Any) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def _run_git(args: list[str], cwd: Path = ROOT_DIR) -> tuple[int, str]:
    proc = subprocess.run(
        ["git", *args],
        cwd=str(cwd),
        capture_output=True,
        text=True,
        timeout=60,
    )
    out = (proc.stdout or "") + ("\n" + proc.stderr if proc.stderr else "")
    return proc.returncode, out.strip()


def moderate_record(
    record_id: str,
    action: str,
    data_dir: Path = DATA_DIR,
    repo_root: Path | None = None,
    reason: str | None = None,
    new_date: str | None = None,
    rebuild_feeds: bool = True,
) -> dict[str, Any]:
    """Apply an optional local moderation action ('hide', 'restore', or 'fix_date') and rebuild feeds."""
    if not record_id:
        raise ValueError("Missing record id.")
    if action not in ("hide", "restore", "fix_date"):
        raise ValueError(f"Unsupported moderation action: {action}")

    resolved_root = repo_root if repo_root is not None else (data_dir.parent if data_dir.name == "data" else ROOT_DIR)
    events_path = data_dir / "events.json"
    deadlines_path = data_dir / "deadlines.json"
    events_doc = json.loads(events_path.read_text(encoding="utf-8"))
    deadlines_doc = json.loads(deadlines_path.read_text(encoding="utf-8"))

    target: dict[str, Any] | None = None
    target_kind = ""
    target_path: Path | None = None
    target_doc: dict[str, Any] | None = None

    for ev in events_doc.get("events", []):
        if ev.get("id") == record_id:
            target = ev
            target_kind = "event"
            target_path = events_path
            target_doc = events_doc
            break

    if target is None:
        for dl in deadlines_doc.get("deadlines", []):
            if dl.get("id") == record_id:
                target = dl
                target_kind = "deadline"
                target_path = deadlines_path
                target_doc = deadlines_doc
                break

    if target is None or target_path is None or target_doc is None:
        raise KeyError(f"Record '{record_id}' not found in events.json or deadlines.json.")

    if action == "hide":
        clean_reason = (reason or "").strip()
        if not clean_reason:
            raise ValueError("Enter a short reason before hiding an item.")
        target["reviewStatus"] = "rejected"
        target["rejectedReason"] = clean_reason
        target["verifiedBy"] = None
        target["verifiedAt"] = None
    elif action == "restore":
        target["reviewStatus"] = "needs_review"
        target.pop("rejectedReason", None)
        target["verifiedBy"] = None
        target["verifiedAt"] = None
    elif action == "fix_date":
        if target_kind != "deadline":
            raise ValueError("fix_date is only supported on deadline records.")
        clean_date = (new_date or "").strip()
        if not is_valid_iso_date(clean_date):
            raise ValueError(f"Invalid YYYY-MM-DD date: '{clean_date}'")
        target["date"] = clean_date
        today_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        if clean_date >= today_iso and target.get("status") == "passed":
            target["status"] = "upcoming"

    _atomic_write_json(target_path, target_doc)

    if rebuild_feeds:
        target_feeds = resolved_root / "feeds" if data_dir.resolve() == (resolved_root / "data").resolve() else data_dir / "feeds"
        target_index = resolved_root / "index.html"
        build_feeds(
            data_dir=data_dir,
            feeds_dir=target_feeds,
            index_path=target_index if target_index.exists() else None,
        )

    return {
        "id": record_id,
        "kind": target_kind,
        "action": action,
        "reviewStatus": target.get("reviewStatus"),
        "date": target.get("date") or target.get("publishedDate"),
    }


def build_console_state(data_dir: Path = DATA_DIR, repo_root: Path = ROOT_DIR) -> dict[str, Any]:
    """Assemble live System Health diagnostics, active/hidden events & deadlines, and git working-tree status."""
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    events = json.loads((data_dir / "events.json").read_text(encoding="utf-8")).get("events", [])
    deadlines = json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8")).get("deadlines", [])
    status_path = data_dir / "status.json"
    status_doc = json.loads(status_path.read_text(encoding="utf-8")) if status_path.exists() else {}

    active_events = [e for e in events if e.get("reviewStatus") != "rejected"]
    hidden_events = [e for e in events if e.get("reviewStatus") == "rejected"]
    active_deadlines = [d for d in deadlines if d.get("reviewStatus") != "rejected"]
    hidden_deadlines = [d for d in deadlines if d.get("reviewStatus") == "rejected"]
    upcoming_deadlines = [d for d in active_deadlines if d.get("status") in ("upcoming", "extended")]

    stats = {
        "eventsActive": len(active_events),
        "eventsHidden": len(hidden_events),
        "deadlinesUpcoming": len(upcoming_deadlines),
        "deadlinesTotalActive": len(active_deadlines),
        "deadlinesHidden": len(hidden_deadlines),
        "lastPipelineRun": status_doc.get("lastPipelineRun"),
    }

    git_changes: list[str] = []
    if (repo_root / ".git").exists():
        rc, out = _run_git(["status", "--short"], cwd=repo_root)
        if rc == 0 and out:
            git_changes = [ln for ln in out.splitlines() if ln.strip()]

    health = run_health_check(data_dir=data_dir, repo_root=repo_root)

    return {
        "today": today,
        "stats": stats,
        "events": events,
        "deadlines": deadlines,
        "gitChanges": git_changes,
        "health": health,
    }


def _render_console_html(csrf_token: str) -> str:
    """Self-contained, XSS-safe local Admin & Health Console HTML (createElement/textContent only)."""
    tok_json = json.dumps(csrf_token)
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>RegWatch Local Admin &amp; Health Console</title>
  <style>
    :root {{
      --bg: #f6f7f9;
      --surface: #ffffff;
      --surface-alt: #f1f5f9;
      --border: #dce1e8;
      --text: #0f172a;
      --muted: #475569;
      --accent: #1d4ed8;
      --accent-soft: #eff6ff;
      --ok: #15803d;
      --ok-bg: #dcfce7;
      --warn: #b45309;
      --warn-bg: #fef3c7;
      --danger: #b91c1c;
      --danger-bg: #fee2e2;
      --radius: 8px;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.45;
    }}
    header {{
      position: sticky;
      top: 0;
      z-index: 20;
      background: #0f172a;
      color: #f8fafc;
      border-bottom: 1px solid #1e293b;
      padding: 0.75rem 1.25rem;
    }}
    .hdr-inner {{
      max-width: 1180px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem 1rem;
      flex-wrap: wrap;
    }}
    .brand {{
      display: flex;
      align-items: center;
      gap: 0.65rem;
    }}
    .brand-badge {{
      background: #2563eb;
      color: #fff;
      font-weight: 800;
      font-size: 0.85rem;
      padding: 0.25rem 0.5rem;
      border-radius: 6px;
    }}
    .brand h1 {{
      margin: 0;
      font-size: 1.05rem;
      font-weight: 700;
    }}
    .brand-sub {{
      font-size: 0.75rem;
      color: #94a3b8;
    }}
    .hdr-actions {{
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }}
    .btn {{
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.3rem;
      padding: 0.4rem 0.78rem;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-size: 0.82rem;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
    }}
    .btn:hover {{ filter: brightness(0.97); }}
    .btn:disabled {{ opacity: 0.5; cursor: not-allowed; }}
    .btn-primary {{ background: #2563eb; color: #fff; border-color: #2563eb; }}
    .btn-ok {{ background: var(--ok); color: #fff; border-color: var(--ok); }}
    .btn-danger {{ background: var(--surface); color: var(--danger); border-color: #fca5a5; }}
    .btn-danger:hover {{ background: var(--danger-bg); }}
    .btn-dark {{ background: #1e293b; color: #f8fafc; border-color: #334155; }}
    .btn-sm {{ padding: 0.28rem 0.58rem; font-size: 0.78rem; }}
    main {{
      max-width: 1180px;
      margin: 0 auto;
      padding: 1rem 1.25rem 3rem;
    }}
    .stats-bar {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 0.75rem;
      margin-bottom: 1rem;
    }}
    .stat-card {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 0.75rem 0.95rem;
    }}
    .stat-kicker {{
      font-size: 0.72rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      margin-bottom: 0.35rem;
    }}
    .stat-pills {{
      display: flex;
      gap: 0.4rem;
      flex-wrap: wrap;
      align-items: center;
    }}
    .pill {{
      display: inline-block;
      font-size: 0.75rem;
      font-weight: 600;
      padding: 0.14rem 0.48rem;
      border-radius: 999px;
      background: var(--surface-alt);
      color: var(--muted);
      border: 1px solid var(--border);
    }}
    .pill-ok {{ background: var(--ok-bg); color: var(--ok); border-color: #bbf7d0; }}
    .pill-high {{ background: var(--warn-bg); color: var(--warn); border-color: #fde68a; }}
    .pill-danger {{ background: var(--danger-bg); color: var(--danger); border-color: #fecaca; }}
    .pill-accent {{ background: var(--accent-soft); color: var(--accent); border-color: #bfdbfe; }}
    .toolbar {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      flex-wrap: wrap;
      margin-bottom: 0.9rem;
    }}
    .tabs {{
      display: flex;
      gap: 0.35rem;
      flex-wrap: wrap;
    }}
    .tab-btn {{
      padding: 0.42rem 0.85rem;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--muted);
      font-size: 0.84rem;
      font-weight: 600;
      cursor: pointer;
    }}
    .tab-btn.active {{
      background: var(--accent);
      color: #fff;
      border-color: var(--accent);
    }}
    .search-box {{
      padding: 0.42rem 0.7rem;
      border: 1px solid var(--border);
      border-radius: 6px;
      min-width: 240px;
      font-size: 0.84rem;
      background: var(--surface);
    }}
    .toast {{
      padding: 0.65rem 0.9rem;
      border-radius: var(--radius);
      margin-bottom: 0.9rem;
      font-size: 0.84rem;
      font-weight: 600;
      display: none;
    }}
    .toast.show {{ display: block; }}
    .toast-ok {{ background: var(--ok-bg); color: var(--ok); border: 1px solid #86efac; }}
    .toast-err {{ background: var(--danger-bg); color: var(--danger); border: 1px solid #fca5a5; }}
    .cards {{
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
    }}
    .card {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 0.95rem 1.05rem;
    }}
    .card-top {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      flex-wrap: wrap;
      margin-bottom: 0.4rem;
    }}
    .badge-row {{
      display: flex;
      align-items: center;
      gap: 0.35rem;
      flex-wrap: wrap;
    }}
    .card-title {{
      margin: 0 0 0.35rem;
      font-size: 1rem;
      font-weight: 700;
    }}
    .card-summary {{
      margin: 0 0 0.55rem;
      font-size: 0.84rem;
      color: var(--muted);
    }}
    .card-actions {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.65rem;
      flex-wrap: wrap;
      padding-top: 0.45rem;
      border-top: 1px solid var(--border);
    }}
    .action-group {{
      display: flex;
      align-items: center;
      gap: 0.4rem;
      flex-wrap: wrap;
    }}
    .date-input {{
      padding: 0.24rem 0.45rem;
      border: 1px solid var(--border);
      border-radius: 5px;
      font-size: 0.8rem;
    }}
    .reason-input {{
      padding: 0.26rem 0.5rem;
      border: 1px solid var(--border);
      border-radius: 5px;
      font-size: 0.8rem;
      min-width: 210px;
    }}
    .mono {{
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.74rem;
      color: var(--muted);
    }}
    .empty {{
      background: var(--surface);
      border: 1px dashed var(--border);
      border-radius: var(--radius);
      padding: 2rem;
      text-align: center;
      color: var(--muted);
    }}
    .health-toolbar {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      flex-wrap: wrap;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 0.75rem 1rem;
    }}
    .health-grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 0.7rem;
    }}
    .health-dim-card {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-left: 4px solid var(--ok);
      border-radius: var(--radius);
      padding: 0.75rem 0.9rem;
    }}
    .health-dim-card.st-warn {{ border-left-color: #d97706; }}
    .health-dim-card.st-critical {{ border-left-color: var(--danger); }}
    .health-dim-head {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      margin-bottom: 0.3rem;
    }}
    .health-dim-title {{
      font-weight: 700;
      font-size: 0.88rem;
    }}
    .health-dim-summary {{
      font-size: 0.8rem;
      color: var(--muted);
      margin: 0;
    }}
    .health-section-title {{
      margin: 0.5rem 0 0.15rem;
      font-size: 0.92rem;
      font-weight: 700;
    }}
    .finding-card {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-left: 4px solid var(--border);
      border-radius: var(--radius);
      padding: 0.75rem 0.95rem;
    }}
    .finding-card.sev-critical {{ border-left-color: var(--danger); }}
    .finding-card.sev-warn {{ border-left-color: #d97706; }}
    .finding-card.sev-info {{ border-left-color: var(--accent); }}
    .finding-title {{
      margin: 0.3rem 0 0.25rem;
      font-size: 0.92rem;
      font-weight: 700;
    }}
    .finding-detail {{
      margin: 0 0 0.3rem;
      font-size: 0.82rem;
      color: var(--text);
    }}
    .finding-rec {{
      margin: 0;
      font-size: 0.8rem;
      color: var(--muted);
    }}
    .health-table-wrap {{
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      overflow-x: auto;
    }}
    .health-table {{
      width: 100%;
      border-collapse: collapse;
      font-size: 0.8rem;
    }}
    .health-table th, .health-table td {{
      text-align: left;
      padding: 0.48rem 0.65rem;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }}
    .health-table th {{
      background: var(--surface-alt);
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: var(--muted);
    }}
    .health-table tr:last-child td {{ border-bottom: none; }}
    .err-cell {{ color: var(--danger); max-width: 280px; word-break: break-word; }}
  </style>
</head>
<body>
  <header>
    <div class="hdr-inner">
      <div class="brand">
        <span class="brand-badge">RW</span>
        <div>
          <h1>RegWatch Local Admin &amp; Health Console</h1>
          <div class="brand-sub">localhost-only · System Health, Live Link Check &amp; Optional Moderation</div>
        </div>
      </div>
      <div class="hdr-actions">
        <a class="btn btn-dark" href="/" target="_blank" rel="noopener">Preview Site ↗</a>
        <button id="pull-btn" class="btn btn-dark" type="button">Pull Latest</button>
        <button id="publish-btn" class="btn btn-primary" type="button">Commit &amp; Push (0)</button>
      </div>
    </div>
  </header>

  <main>
    <div id="toast" class="toast" role="status"></div>
    <div id="stats-bar" class="stats-bar"></div>
    <div class="toolbar">
      <div class="tabs" id="tabs"></div>
      <input id="search-input" class="search-box" type="search" placeholder="Filter findings, collectors, events, deadlines…" />
    </div>
    <div id="cards" class="cards"></div>
  </main>

  <script>
    const CSRF_TOKEN = {tok_json};
    let appState = null;
    let activeTab = "health";
    let searchQuery = "";
    let liveLinkReport = null;

    function el(tag, cls = "", text = null) {{
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      if (text !== null && text !== undefined) node.textContent = String(text);
      return node;
    }}

    function showToast(msg, isError = false) {{
      const t = document.getElementById("toast");
      t.textContent = msg;
      t.className = "toast show " + (isError ? "toast-err" : "toast-ok");
    }}

    async function apiPost(path, body = {{}}) {{
      const res = await fetch(path, {{
        method: "POST",
        headers: {{
          "Content-Type": "application/json",
          "X-Review-Token": CSRF_TOKEN,
        }},
        body: JSON.stringify(body),
      }});
      const data = await res.json();
      if (!res.ok || data.error) {{
        throw new Error(data.error || ("HTTP " + res.status));
      }}
      return data;
    }}

    async function refresh() {{
      const res = await fetch("/api/state", {{ cache: "no-store" }});
      appState = await res.json();
      render();
    }}

    function renderStats() {{
      const host = document.getElementById("stats-bar");
      host.replaceChildren();
      const st = appState.stats;
      const h = appState.health;
      const pubBtn = document.getElementById("publish-btn");
      const dirtyCount = (appState.gitChanges || []).length;
      pubBtn.textContent = "Commit & Push (" + dirtyCount + ")";
      pubBtn.disabled = dirtyCount === 0;

      // 1. System Health
      if (h) {{
        const hCard = el("div", "stat-card");
        hCard.appendChild(el("div", "stat-kicker", "System Health"));
        const hPills = el("div", "stat-pills");
        const ovCls = h.overallStatus === "critical" ? "pill pill-danger" : h.overallStatus === "warn" ? "pill pill-high" : "pill pill-ok";
        const ovLbl = h.overallStatus === "critical" ? "ACTION NEEDED" : h.overallStatus === "warn" ? "WATCH" : "HEALTHY";
        hPills.appendChild(el("span", ovCls, ovLbl));
        if (h.counts.critical > 0) hPills.appendChild(el("span", "pill pill-danger", "Critical: " + h.counts.critical));
        if (h.counts.warn > 0) hPills.appendChild(el("span", "pill pill-high", "Warnings: " + h.counts.warn));
        if (h.counts.critical === 0 && h.counts.warn === 0) {{
          hPills.appendChild(el("span", "pill pill-ok", "0 issues"));
        }}
        hCard.appendChild(hPills);
        host.appendChild(hCard);
      }}

      // 2. Aggregated Dataset
      const cCard = el("div", "stat-card");
      cCard.appendChild(el("div", "stat-kicker", "Live Dataset"));
      const cPills = el("div", "stat-pills");
      cPills.appendChild(el("span", "pill pill-accent", "Events: " + st.eventsActive));
      cPills.appendChild(el("span", "pill pill-accent", "Upcoming deadlines: " + st.deadlinesUpcoming));
      const hiddenTotal = (st.eventsHidden || 0) + (st.deadlinesHidden || 0);
      if (hiddenTotal > 0) {{
        cPills.appendChild(el("span", "pill", "Hidden: " + hiddenTotal));
      }}
      cCard.appendChild(cPills);
      host.appendChild(cCard);

      // 3. Pipeline & Git Status
      const gCard = el("div", "stat-card");
      gCard.appendChild(el("div", "stat-kicker", "Pipeline & Git Status"));
      const gPills = el("div", "stat-pills");
      gPills.appendChild(el("span", dirtyCount > 0 ? "pill pill-high" : "pill pill-ok", "Modified files: " + dirtyCount));
      if (st.lastPipelineRun) {{
        gPills.appendChild(el("span", "pill", "Last run: " + st.lastPipelineRun.slice(0, 16).replace("T", " ") + "Z"));
      }}
      gCard.appendChild(gPills);
      host.appendChild(gCard);
    }}

    function renderTabs() {{
      const host = document.getElementById("tabs");
      host.replaceChildren();
      const activeEvents = appState.events.filter((e) => e.reviewStatus !== "rejected");
      const activeDeadlines = appState.deadlines.filter((d) => d.reviewStatus !== "rejected");
      const hidden = [
        ...appState.events.filter((e) => e.reviewStatus === "rejected"),
        ...appState.deadlines.filter((d) => d.reviewStatus === "rejected"),
      ];
      const h = appState.health || {{ counts: {{ critical: 0, warn: 0 }} }};
      const healthIssues = (h.counts.critical || 0) + (h.counts.warn || 0);

      const defs = [
        ["health", "System Health" + (healthIssues > 0 ? " (" + healthIssues + ")" : " ✓")],
        ["events", "Moderate Events (" + activeEvents.length + ")"],
        ["deadlines", "Deadlines & Dates (" + activeDeadlines.length + ")"],
        ["hidden", "Hidden Items (" + hidden.length + ")"],
      ];
      for (const [id, label] of defs) {{
        const btn = el("button", "tab-btn" + (activeTab === id ? " active" : ""), label);
        btn.type = "button";
        btn.addEventListener("click", () => {{
          activeTab = id;
          render();
        }});
        host.appendChild(btn);
      }}
    }}

    function matchesQuery(item) {{
      if (!searchQuery) return true;
      const hay = [item.id, item.title, item.agency, item.summary, item.notes, item.rejectedReason]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(searchQuery);
    }}

    function buildModerationCard(item, kind) {{
      const card = el("article", "card");
      const top = el("div", "card-top");
      const badges = el("div", "badge-row");
      badges.appendChild(el("span", "pill pill-accent", kind.toUpperCase()));
      if (item.agency) badges.appendChild(el("span", "pill", item.agency));
      if (item.region && item.region !== "US") badges.appendChild(el("span", "pill", item.region));
      if (kind === "deadline" && item.status) badges.appendChild(el("span", "pill", item.status));
      if (item.reviewStatus === "rejected") {{
        badges.appendChild(el("span", "pill pill-danger", "Hidden" + (item.rejectedReason ? ": " + item.rejectedReason : "")));
      }}

      const dateVal = item.date || item.publishedDate || "";
      top.append(badges, el("span", "mono", dateVal + " · " + item.id));
      card.appendChild(top);

      card.appendChild(el("h3", "card-title", item.title || item.id));

      const bodyText = item.summary || item.notes || "";
      if (bodyText) {{
        card.appendChild(el("p", "card-summary", bodyText.length > 320 ? bodyText.slice(0, 320) + "…" : bodyText));
      }}

      const actions = el("div", "card-actions");
      const left = el("div", "action-group");
      if (item.sourceUrl && item.sourceUrl.startsWith("https://")) {{
        const a = el("a", "btn btn-sm", "Open Source ↗");
        a.href = item.sourceUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        left.appendChild(a);
      }}
      actions.appendChild(left);

      const right = el("div", "action-group");

      if (kind === "deadline" && item.reviewStatus !== "rejected") {{
        const dateInp = document.createElement("input");
        dateInp.type = "date";
        dateInp.className = "date-input";
        dateInp.value = (item.date || "").slice(0, 10);
        const fixBtn = el("button", "btn btn-sm", "Fix Date");
        fixBtn.type = "button";
        fixBtn.addEventListener("click", async () => {{
          if (!dateInp.value) return showToast("Pick a valid YYYY-MM-DD date first.", true);
          fixBtn.disabled = true;
          try {{
            await apiPost("/api/moderate", {{ id: item.id, action: "fix_date", date: dateInp.value }});
            showToast("Updated date on " + item.id + " to " + dateInp.value + ".");
            await refresh();
          }} catch (err) {{
            showToast(err.message, true);
            fixBtn.disabled = false;
          }}
        }});
        right.append(dateInp, fixBtn);
      }}

      if (item.reviewStatus === "rejected") {{
        const restBtn = el("button", "btn btn-ok btn-sm", "Restore Item");
        restBtn.type = "button";
        restBtn.addEventListener("click", async () => {{
          restBtn.disabled = true;
          try {{
            await apiPost("/api/moderate", {{ id: item.id, action: "restore" }});
            showToast("Restored " + item.id + " to the live site.");
            await refresh();
          }} catch (err) {{
            showToast(err.message, true);
            restBtn.disabled = false;
          }}
        }});
        right.appendChild(restBtn);
      }} else {{
        const hideBtn = el("button", "btn btn-danger btn-sm", "✕ Hide Item");
        hideBtn.type = "button";
        const hideForm = el("div", "action-group");
        hideForm.style.display = "none";
        const reasonInp = document.createElement("input");
        reasonInp.type = "text";
        reasonInp.className = "reason-input";
        reasonInp.placeholder = "Reason (e.g. duplicate, off-topic)…";
        const confirmHide = el("button", "btn btn-danger btn-sm", "Confirm Hide");
        confirmHide.type = "button";
        confirmHide.addEventListener("click", async () => {{
          const reason = reasonInp.value.trim();
          if (!reason) return showToast("Enter a short reason first.", true);
          confirmHide.disabled = true;
          try {{
            await apiPost("/api/moderate", {{ id: item.id, action: "hide", reason }});
            showToast("Hidden " + item.id + " from the live site.");
            await refresh();
          }} catch (err) {{
            showToast(err.message, true);
            confirmHide.disabled = false;
          }}
        }});
        hideForm.append(reasonInp, confirmHide);
        hideBtn.addEventListener("click", () => {{
          const open = hideForm.style.display === "none";
          hideForm.style.display = open ? "flex" : "none";
          if (open) reasonInp.focus();
        }});
        right.append(hideBtn, hideForm);
      }}

      actions.appendChild(right);
      card.appendChild(actions);
      return card;
    }}

    function renderHealthTab(host) {{
      const h = appState.health;
      if (!h) {{
        host.appendChild(el("div", "empty", "Health diagnostics unavailable."));
        return;
      }}

      const bar = el("div", "health-toolbar");
      const left = el("div", "badge-row");
      const ovCls = h.overallStatus === "critical" ? "pill pill-danger" : h.overallStatus === "warn" ? "pill pill-high" : "pill pill-ok";
      left.appendChild(el("span", ovCls, "OVERALL: " + h.overallStatus.toUpperCase()));
      left.appendChild(el("span", "mono", "Checked " + h.generatedAt));
      bar.appendChild(left);

      const right = el("div", "action-group");
      const refreshBtn = el("button", "btn btn-sm", "↻ Re-run Diagnostics");
      refreshBtn.type = "button";
      refreshBtn.addEventListener("click", async () => {{
        refreshBtn.disabled = true;
        try {{
          await refresh();
          showToast("System health diagnostics refreshed.");
        }} catch (err) {{
          showToast(err.message, true);
        }} finally {{
          refreshBtn.disabled = false;
        }}
      }});
      const linkBtn = el("button", "btn btn-primary btn-sm", "Run Live Link Check (~15s)");
      linkBtn.type = "button";
      linkBtn.addEventListener("click", async () => {{
        linkBtn.disabled = true;
        linkBtn.textContent = "Checking external URLs…";
        try {{
          const res = await apiPost("/api/health/links", {{}});
          appState.health = res.health;
          liveLinkReport = res.linkReport;
          showToast(
            "Link check complete: " + res.linkReport.okCount + " OK, " +
            res.linkReport.warnCount + " WAF/timeout, " + res.linkReport.brokenCount + " broken."
          );
          render();
        }} catch (err) {{
          showToast("Link check failed: " + err.message, true);
          linkBtn.disabled = false;
          linkBtn.textContent = "Run Live Link Check (~15s)";
        }}
      }});
      right.append(refreshBtn, linkBtn);
      bar.appendChild(right);
      host.appendChild(bar);

      // Dimension scorecard grid
      const grid = el("div", "health-grid");
      for (const dim of h.dimensions || []) {{
        const dc = el("div", "health-dim-card st-" + dim.status);
        const head = el("div", "health-dim-head");
        head.appendChild(el("span", "health-dim-title", dim.title));
        const pCls = dim.status === "critical" ? "pill pill-danger" : dim.status === "warn" ? "pill pill-high" : "pill pill-ok";
        head.appendChild(el("span", pCls, dim.status.toUpperCase()));
        dc.appendChild(head);
        dc.appendChild(el("p", "health-dim-summary", dim.summary));
        grid.appendChild(dc);
      }}
      host.appendChild(grid);

      // Findings list
      const allFindings = (h.findings || []).filter((f) => {{
        if (!searchQuery) return true;
        const hay = [f.code, f.dimension, f.title, f.detail, f.recommendation, ...(f.ids || [])]
          .filter(Boolean).join(" ").toLowerCase();
        return hay.includes(searchQuery);
      }});
      host.appendChild(el("h3", "health-section-title", "Diagnostic Findings (" + allFindings.length + ")"));
      if (!allFindings.length) {{
        host.appendChild(el("div", "empty", "No diagnostic warnings or alerts match this filter."));
      }} else {{
        for (const f of allFindings) {{
          const fc = el("article", "finding-card sev-" + f.severity);
          const badges = el("div", "badge-row");
          const sCls = f.severity === "critical" ? "pill pill-danger" : f.severity === "warn" ? "pill pill-high" : "pill pill-accent";
          badges.appendChild(el("span", sCls, f.severity.toUpperCase()));
          badges.appendChild(el("span", "pill", f.dimension));
          badges.appendChild(el("span", "mono", f.code));
          if (f.actionableAlert) badges.appendChild(el("span", "pill pill-danger", "CI ALERT"));
          fc.appendChild(badges);
          fc.appendChild(el("h4", "finding-title", f.title));
          fc.appendChild(el("p", "finding-detail", f.detail));
          if (f.recommendation) {{
            fc.appendChild(el("p", "finding-rec", "Next step: " + f.recommendation));
          }}
          host.appendChild(fc);
        }}
      }}

      // Optional live link check broken/warn detail
      if (liveLinkReport && ((liveLinkReport.broken || []).length || (liveLinkReport.warn || []).length)) {{
        host.appendChild(
          el("h3", "health-section-title",
            "Live Link Check Details (" + liveLinkReport.brokenCount + " broken · " + liveLinkReport.warnCount + " WAF/timeout)")
        );
        const lWrap = el("div", "health-table-wrap");
        const lTbl = el("table", "health-table");
        const lHead = el("thead");
        const lHr = el("tr");
        for (const col of ["Category", "Status", "URL", "Referenced By"]) lHr.appendChild(el("th", "", col));
        lHead.appendChild(lHr);
        lTbl.appendChild(lHead);
        const lBody = el("tbody");
        for (const row of [...(liveLinkReport.broken || []), ...(liveLinkReport.warn || [])]) {{
          const tr = el("tr");
          tr.appendChild(el("td", "", row.category.toUpperCase()));
          tr.appendChild(el("td", "", row.status));
          const uTd = el("td");
          const a = el("a", "", row.url);
          a.href = row.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          uTd.appendChild(a);
          tr.appendChild(uTd);
          tr.appendChild(el("td", "mono", (row.refs || []).slice(0, 3).join(", ")));
          lBody.appendChild(tr);
        }}
        lTbl.appendChild(lBody);
        lWrap.appendChild(lTbl);
        host.appendChild(lWrap);
      }}

      // Collector health matrix
      const collectors = (h.collectors || []).filter((c) => {{
        if (!searchQuery) return true;
        const hay = [c.id, c.agency, c.status, c.lastError].filter(Boolean).join(" ").toLowerCase();
        return hay.includes(searchQuery);
      }});
      host.appendChild(el("h3", "health-section-title", "Collector Telemetry (" + collectors.length + ")"));
      const wrap = el("div", "health-table-wrap");
      const tbl = el("table", "health-table");
      const thead = el("thead");
      const hr = el("tr");
      for (const col of ["Collector", "Agency", "Status", "Items", "Fail Streak", "Zero Streak", "Last Success", "Last Error"]) {{
        hr.appendChild(el("th", "", col));
      }}
      thead.appendChild(hr);
      tbl.appendChild(thead);
      const tbody = el("tbody");
      for (const c of collectors) {{
        const tr = el("tr");
        tr.appendChild(el("td", "mono", c.id));
        tr.appendChild(el("td", "", c.agency || "—"));
        const stTd = el("td");
        const stCls = (c.status === "ok" || c.status === "partial")
          ? "pill pill-ok"
          : (c.status === "error" || c.status === "empty_parse")
          ? "pill pill-danger"
          : c.status === "awaiting_first_run"
          ? "pill pill-accent"
          : "pill";
        stTd.appendChild(el("span", stCls, c.status));
        tr.appendChild(stTd);
        tr.appendChild(el("td", "", String(c.itemsLastRun)));
        tr.appendChild(el("td", "", String(c.consecutiveFailures)));
        tr.appendChild(el("td", "", String(c.consecutiveZeroRuns)));
        tr.appendChild(el("td", "mono", c.lastSuccess ? c.lastSuccess.slice(0, 16).replace("T", " ") + "Z" : "—"));
        tr.appendChild(el("td", c.lastError ? "err-cell" : "mono", c.lastError || "—"));
        tbody.appendChild(tr);
      }}
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      host.appendChild(wrap);
    }}

    function renderList() {{
      const host = document.getElementById("cards");
      host.replaceChildren();
      if (activeTab === "health") {{
        renderHealthTab(host);
        return;
      }}
      let rows = [];
      if (activeTab === "events") {{
        rows = appState.events
          .filter((e) => e.reviewStatus !== "rejected")
          .sort((a, b) => (b.publishedDate || "").localeCompare(a.publishedDate || ""))
          .map((e) => ({{ item: e, kind: "event" }}));
      }} else if (activeTab === "deadlines") {{
        rows = appState.deadlines
          .filter((d) => d.reviewStatus !== "rejected")
          .sort((a, b) => (a.date || "").localeCompare(b.date || ""))
          .map((d) => ({{ item: d, kind: "deadline" }}));
      }} else {{
        const evHidden = appState.events
          .filter((e) => e.reviewStatus === "rejected")
          .map((e) => ({{ item: e, kind: "event" }}));
        const dlHidden = appState.deadlines
          .filter((d) => d.reviewStatus === "rejected")
          .map((d) => ({{ item: d, kind: "deadline" }}));
        rows = [...dlHidden, ...evHidden];
      }}

      const filtered = rows.filter((r) => matchesQuery(r.item));
      if (!filtered.length) {{
        host.appendChild(el("div", "empty", "No items match this view."));
        return;
      }}
      for (const r of filtered) {{
        host.appendChild(buildModerationCard(r.item, r.kind));
      }}
    }}

    function render() {{
      if (!appState) return;
      renderStats();
      renderTabs();
      renderList();
    }}

    document.getElementById("search-input").addEventListener("input", (e) => {{
      searchQuery = (e.target.value || "").trim().toLowerCase();
      renderList();
    }});

    document.getElementById("pull-btn").addEventListener("click", async () => {{
      const btn = document.getElementById("pull-btn");
      btn.disabled = true;
      try {{
        const res = await apiPost("/api/git/pull", {{}});
        showToast("Git pull: " + (res.output || "Already up to date."));
        await refresh();
      }} catch (err) {{
        showToast(err.message, true);
      }} finally {{
        btn.disabled = false;
      }}
    }});

    document.getElementById("publish-btn").addEventListener("click", async () => {{
      const btn = document.getElementById("publish-btn");
      btn.disabled = true;
      try {{
        const res = await apiPost("/api/git/publish", {{}});
        showToast("Validated, committed, and pushed: " + res.commitMessage);
        await refresh();
      }} catch (err) {{
        showToast(err.message, true);
        await refresh();
      }}
    }});

    refresh().catch((err) => showToast("Failed to load console state: " + err.message, true));
  </script>
</body>
</html>
"""


class ReviewRequestHandler(SimpleHTTPRequestHandler):
    """Serves static RegWatch preview at / and localhost-only Admin & Health UI + JSON API at /review & /api/*."""

    def __init__(
        self,
        *args: Any,
        repo_root: Path = ROOT_DIR,
        data_dir: Path = DATA_DIR,
        csrf_token: str = "",
        default_by: str = "DF",
        **kwargs: Any,
    ) -> None:
        self.repo_root = repo_root
        self.data_dir = data_dir
        self.csrf_token = csrf_token
        self.default_by = default_by
        super().__init__(*args, directory=str(repo_root), **kwargs)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return

    def _send_json(self, payload: dict[str, Any], status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or "0")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path in ("/review", "/review/", "/admin", "/admin/"):
            html_bytes = _render_console_html(self.csrf_token).encode("utf-8")
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(html_bytes)))
            self.end_headers()
            self.wfile.write(html_bytes)
            return
        if parsed.path == "/api/state":
            try:
                self._send_json(build_console_state(self.data_dir, self.repo_root))
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return
        if parsed.path == "/api/health":
            try:
                self._send_json(run_health_check(data_dir=self.data_dir, repo_root=self.repo_root))
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return
        super().do_GET()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if self.headers.get("X-Review-Token") != self.csrf_token:
            self._send_json({"error": "Invalid or missing X-Review-Token."}, status=HTTPStatus.FORBIDDEN)
            return

        try:
            body = self._read_json_body()
        except Exception as exc:
            self._send_json({"error": f"Invalid JSON body: {exc}"}, status=HTTPStatus.BAD_REQUEST)
            return

        if parsed.path == "/api/moderate":
            rec_id = str(body.get("id") or "").strip()
            action = str(body.get("action") or "").strip()
            reason = body.get("reason")
            new_date = body.get("date")
            try:
                res = moderate_record(
                    record_id=rec_id,
                    action=action,
                    data_dir=self.data_dir,
                    repo_root=self.repo_root,
                    reason=str(reason).strip() if reason else None,
                    new_date=str(new_date).strip() if new_date else None,
                    rebuild_feeds=True,
                )
                self._send_json({"ok": True, "result": res})
            except (ValueError, KeyError) as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if parsed.path == "/api/health/links":
            try:
                link_rep = run_link_check(data_dir=self.data_dir)
                health = run_health_check(data_dir=self.data_dir, repo_root=self.repo_root, link_report=link_rep)
                self._send_json({"ok": True, "linkReport": link_rep, "health": health})
            except Exception as exc:
                self._send_json({"error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if parsed.path == "/api/git/pull":
            rc, out = _run_git(["pull", "--ff-only", "origin", "main"], cwd=self.repo_root)
            if rc != 0:
                self._send_json({"error": f"git pull failed: {out}"}, status=HTTPStatus.CONFLICT)
                return
            self._send_json({"ok": True, "output": out})
            return

        if parsed.path == "/api/git/publish":
            errors, _warnings = validate_data_dir(self.data_dir, strict=True, index_path=self.repo_root / "index.html")
            if errors:
                self._send_json(
                    {"error": f"Strict validation failed ({len(errors)} error(s)): {'; '.join(errors[:3])}"},
                    status=HTTPStatus.BAD_REQUEST,
                )
                return
            rc_add, out_add = _run_git(["add", "data", "feeds", "index.html"], cwd=self.repo_root)
            if rc_add != 0:
                self._send_json({"error": f"git add failed: {out_add}"}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
                return
            rc_diff, _ = _run_git(["diff", "--cached", "--quiet"], cwd=self.repo_root)
            if rc_diff == 0:
                self._send_json({"error": "No staged data/feed changes to commit."}, status=HTTPStatus.BAD_REQUEST)
                return
            today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
            msg = f"chore(admin): local moderation updates ({today})"
            rc_c, out_c = _run_git(["commit", "-m", msg], cwd=self.repo_root)
            if rc_c != 0:
                self._send_json({"error": f"git commit failed: {out_c}"}, status=HTTPStatus.INTERNAL_SERVER_ERROR)
                return
            rc_p, out_p = _run_git(["push", "origin", "main"], cwd=self.repo_root)
            if rc_p != 0:
                self._send_json({"error": f"Committed locally, but git push failed: {out_p}"}, status=HTTPStatus.CONFLICT)
                return
            self._send_json({"ok": True, "commitMessage": msg, "output": out_p})
            return

        self._send_json({"error": "Unknown API endpoint."}, status=HTTPStatus.NOT_FOUND)


def create_server(
    port: int = 8787,
    repo_root: Path = ROOT_DIR,
    data_dir: Path = DATA_DIR,
    default_by: str = "DF",
    csrf_token: str | None = None,
) -> tuple[ThreadingHTTPServer, str]:
    token = csrf_token or secrets.token_hex(16)
    handler = functools.partial(
        ReviewRequestHandler,
        repo_root=repo_root,
        data_dir=data_dir,
        csrf_token=token,
        default_by=default_by,
    )
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    return server, token


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Start the local RegWatch Admin & Health Console on 127.0.0.1.")
    parser.add_argument("--port", type=int, default=8787, help="Localhost port (default: 8787).")
    parser.add_argument("--by", default="DF", help="Deprecated compatibility flag (ignored).")
    parser.add_argument("--no-open", action="store_true", help="Do not auto-open the browser.")
    args = parser.parse_args(argv)

    server, _token = create_server(port=args.port, default_by=args.by.strip().upper())
    actual_port = server.server_address[1]
    url = f"http://127.0.0.1:{actual_port}/review"
    print(f"RegWatch Local Admin & Health Console listening on {url}")
    print(f"Live static site preview available at             http://127.0.0.1:{actual_port}/")
    print("Press Ctrl+C to stop.")
    if not args.no_open:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
