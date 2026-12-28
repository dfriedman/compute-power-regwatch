#!/usr/bin/env python3
"""Compile a weekly Monday Institutional Brief Markdown draft into a standalone
RegWatch HTML page (briefs/YYYY-Wxx.html), update data/briefs.json, and emit a
compact Substack teaser email linking directly to the hosted RegWatch brief.

Zero-dependency Python 3.11 stdlib only.
Strictly XSS-safe (html.escape on all prose + strict URL scheme allowlist).

Usage:
  python scripts/build_brief_page.py --week 2026-W52
  python scripts/build_brief_page.py --week 2026-W52 --publish --byline "By Dave Friedman"
"""

from __future__ import annotations

import argparse
import html
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
DIGESTS_DIR = ROOT_DIR / "digests"
BRIEFS_DIR = ROOT_DIR / "briefs"
SITE_URL = "https://dfriedman.github.io/compute-power-regwatch/"

PLACEHOLDER_RE = re.compile(r"\[(?:150[–-]200|200[–-]300)\s+words|\[Lead-in placeholder|TODO\(", re.I)
INLINE_TOKEN_RE = re.compile(
    r"(\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*)"
)
VER_RE = re.compile(r"\?v=([0-9]{8}[a-z]?)")


def _detect_cache_version(repo_root: Path = ROOT_DIR) -> str:
    idx = repo_root / "index.html"
    if idx.exists():
        m = VER_RE.search(idx.read_text(encoding="utf-8"))
        if m:
            return m.group(1)
    return datetime.now(timezone.utc).strftime("%Y%m%d") + "a"


def _safe_href(raw_url: str) -> str:
    u = raw_url.strip()
    if u.startswith(SITE_URL):
        rel = u[len(SITE_URL):]
        return f"../{rel}" if rel else "../index.html"
    if u.startswith("https://") or u.startswith("mailto:") or u.startswith("#") or u.startswith("../"):
        return u
    return "#"


def _render_inline_md(text: str) -> str:
    """Convert inline Markdown links, code, bold, and italic (including nested **[text](url)**) into XSS-safe HTML."""
    out: list[str] = []
    pos = 0
    for m in INLINE_TOKEN_RE.finditer(text):
        if m.start() > pos:
            out.append(html.escape(text[pos : m.start()]))
        if m.group(2) is not None and m.group(3) is not None:
            label = html.escape(m.group(2))
            href = _safe_href(m.group(3))
            is_ext = href.startswith("https://")
            extra = ' target="_blank" rel="noopener noreferrer"' if is_ext else ""
            out.append(f'<a href="{html.escape(href, quote=True)}"{extra}>{label}</a>')
        elif m.group(4) is not None:
            out.append(f'<code class="open-data-code-inline">{html.escape(m.group(4))}</code>')
        elif m.group(5) is not None:
            out.append(f"<strong>{_render_inline_md(m.group(5))}</strong>")
        elif m.group(6) is not None:
            out.append(f"<em>{_render_inline_md(m.group(6))}</em>")
        pos = m.end()
    if pos < len(text):
        out.append(html.escape(text[pos:]))
    return "".join(out)


def _slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:48] or "section"


def _parse_markdown_sections(md_text: str) -> dict[str, Any]:
    """Parse the 5-block Monday Institutional Brief Markdown into structured sections."""
    lines = md_text.splitlines()
    title = "Compute & Power Monday Institutional Brief"
    subtitle = ""
    window_start = ""
    window_end = ""
    sections: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None

    for raw_line in lines:
        line = raw_line.rstrip()
        if line.startswith("# ") and not sections and current is None:
            title = line[2:].strip()
            continue
        if not subtitle and current is None and line.startswith("*") and line.endswith("*") and len(line) > 4:
            subtitle = line.strip("*").strip()
            wm = re.search(r"Week of (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})", subtitle)
            if wm:
                window_start, window_end = wm.group(1), wm.group(2)
            continue
        if line.startswith("## "):
            heading = line[3:].strip()
            sec_id = _slugify(heading)
            current = {"id": sec_id, "heading": heading, "lines": []}
            sections.append(current)
            continue
        if current is not None:
            current["lines"].append(line)

    return {
        "title": title,
        "subtitle": subtitle,
        "windowStart": window_start,
        "windowEnd": window_end,
        "sections": sections,
    }


def _render_section_body(lines: list[str]) -> str:
    """Render Markdown paragraphs, subheadings, blockquotes, lists, and pipe tables into safe HTML."""
    blocks: list[str] = []
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i].strip()
        if not line or line == "---":
            i += 1
            continue

        # Subheading ###
        if line.startswith("### "):
            blocks.append(f"<h3>{_render_inline_md(line[4:].strip())}</h3>")
            i += 1
            continue

        # Blockquote >
        if line.startswith(">"):
            q_lines: list[str] = []
            while i < n and lines[i].strip().startswith(">"):
                q_lines.append(lines[i].strip().lstrip(">").strip())
                i += 1
            q_text = " ".join(q_lines)
            is_slot = bool(PLACEHOLDER_RE.search(q_text))
            cls = "report-tldr brief-draft-slot" if is_slot else "report-tldr"
            lbl = "Editorial Draft Slot (Pending Author Take)" if is_slot else "Key Takeaway"
            blocks.append(
                f'<div class="{cls}" role="note">'
                f'<div class="report-tldr-label">{lbl}</div>'
                f"<p>{_render_inline_md(q_text)}</p>"
                f"</div>"
            )
            continue

        # Pipe table
        if line.startswith("|") and i + 1 < n and re.match(r"^\|[\s:|-]+\|$", lines[i + 1].strip()):
            header_cells = [c.strip() for c in line.strip("|").split("|")]
            i += 2
            body_rows: list[list[str]] = []
            while i < n and lines[i].strip().startswith("|"):
                body_rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
                i += 1
            ths = "".join(f"<th>{_render_inline_md(c)}</th>" for c in header_cells)
            trs: list[str] = []
            for row in body_rows:
                tds: list[str] = []
                for idx, cell in enumerate(row):
                    lbl = html.escape(header_cells[idx] if idx < len(header_cells) else "", quote=True)
                    tds.append(f'<td data-label="{lbl}">{_render_inline_md(cell)}</td>')
                trs.append(f"<tr>{''.join(tds)}</tr>")
            blocks.append(
                '<div class="table-wrap" tabindex="0">'
                '<table class="matrix-table brief-catalyst-table">'
                f"<thead><tr>{ths}</tr></thead>"
                f"<tbody>{''.join(trs)}</tbody>"
                "</table></div>"
            )
            continue

        # Unordered list
        if line.startswith("- "):
            items: list[str] = []
            while i < n and lines[i].strip().startswith("- "):
                items.append(f"<li>{_render_inline_md(lines[i].strip()[2:].strip())}</li>")
                i += 1
            blocks.append(f'<ul class="brief-list">{"".join(items)}</ul>')
            continue

        # Paragraph (skip standalone footer italic line if already rendered in page footer)
        if line.startswith("*Live datasets & downloads on"):
            i += 1
            continue
        p_lines = [line]
        i += 1
        while (
            i < n
            and lines[i].strip()
            and not lines[i].strip().startswith(("#", ">", "- ", "|", "---", "*Live datasets & downloads"))
        ):
            p_lines.append(lines[i].strip())
            i += 1
        blocks.append(f"<p>{_render_inline_md(' '.join(p_lines))}</p>")

    return "\n          ".join(blocks)


def _fmt_usd_m(val: float | None) -> str:
    if val is None:
        return "—"
    v = float(val)
    return f"${v / 1000.0:.2f}B" if abs(v) >= 1000.0 else f"${v:,.1f}M"


def _extract_lead_summary(parsed: dict[str, Any], stress_summary: dict[str, Any]) -> str:
    """Extract clean summary for data/briefs.json card and meta description without placeholder text."""
    # Prefer the author's own Lead paragraph in Section 1 once written
    if parsed["sections"]:
        lead_sec = parsed["sections"][0]
        for line in lead_sec["lines"]:
            s = line.strip().lstrip(">").strip()
            if not s or s == "---" or s.startswith(("#", "- ", "|")) or PLACEHOLDER_RE.search(s):
                continue
            clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
            clean = clean.replace("**", "").replace("`", "").strip()
            if clean.endswith(":"):
                clean = clean[:-1] + "."
            if len(clean) >= 30:
                if len(clean) <= 280:
                    return clean
                return clean[:277].rsplit(" ", 1)[0].rstrip(" ,;:-") + "…"
    for sec in parsed["sections"]:
        for line in sec["lines"]:
            s = line.strip().lstrip(">").strip()
            if not s or s == "---" or PLACEHOLDER_RE.search(s):
                continue
            if s.startswith("- **Regulatory → Credit Hit"):
                clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s[2:])
                clean = clean.replace("**", "").replace("`", "")
                return clean[:220]
    elev = stress_summary.get("elevatedSignals", 0)
    watch = stress_summary.get("watchSignals", 0)
    wall = _fmt_usd_m(stress_summary.get("refiWall2027UsdM"))
    return (
        f"Weekly desk brief covering primary power tariffs, GPU compute filings, "
        f"{elev} elevated / {watch} watch Stress Radar signals, and {wall} 2027 refi wall."
    )


def build_brief_page(
    iso_week: str,
    *,
    digests_dir: Path = DIGESTS_DIR,
    briefs_dir: Path = BRIEFS_DIR,
    data_dir: Path = DATA_DIR,
    repo_root: Path = ROOT_DIR,
    publish: bool = False,
    byline: str | None = None,
    headline_override: str | None = None,
) -> dict[str, Any]:
    src_md_path = digests_dir / f"{iso_week}-substack.md"
    if not src_md_path.exists():
        raise FileNotFoundError(f"Missing weekly draft markdown: {src_md_path}")

    md_text = src_md_path.read_text(encoding="utf-8")
    has_placeholders = bool(PLACEHOLDER_RE.search(md_text))
    if publish and has_placeholders:
        raise RuntimeError(
            f"Refusing to publish {iso_week}: editorial placeholder prompts are still present in {src_md_path}. "
            "Replace Block 1 and Block 2 placeholders first, or omit --publish to build a Preview Draft."
        )

    parsed = _parse_markdown_sections(md_text)
    stress_path = data_dir / "stress_radar.json"
    stress_doc = json.loads(stress_path.read_text(encoding="utf-8")) if stress_path.exists() else {}
    sr_sum = stress_doc.get("summary") or {}

    cache_ver = _detect_cache_version(repo_root)
    page_title = headline_override or parsed["title"]
    subtitle = parsed["subtitle"] or f"Weekly institutional desk brief for {iso_week}."
    today_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    window_start = parsed["windowStart"] or today_iso
    window_end = parsed["windowEnd"] or today_iso

    status = "published" if publish else "preview"
    status_label = byline if (publish and byline) else ("Published" if publish else "Preview Draft")
    brief_rel_path = f"briefs/{iso_week}.html"
    canonical_url = f"{SITE_URL}{brief_rel_path}"

    # Build sticky ToC items and rendered sections
    toc_items: list[str] = []
    section_html_parts: list[str] = []

    kpi_strip_html = ""
    if sr_sum:
        gap_min = sr_sum.get("holdcoSpvGapMinPts")
        gap_max = sr_sum.get("holdcoSpvGapMaxPts")
        gap_str = f"{float(gap_min):.1f}–{float(gap_max):.1f} pts" if gap_min is not None and gap_max is not None else "—"
        kpis = [
            (f"{sr_sum.get('elevatedSignals', 0)} Elevated · {sr_sum.get('watchSignals', 0)} Watch", "Active Stress Signals"),
            (gap_str, "HoldCo vs. SPV Gap"),
            (f"{sr_sum.get('maxBdcDispersionBps', 0)} bps", "Peak BDC Dispersion"),
            (_fmt_usd_m(sr_sum.get("refiWall2027UsdM")), "2027 Refi / Bridge Wall"),
        ]
        kpi_boxes = "".join(
            f'<div class="source-dir-kpi"><div class="source-dir-kpi-val">{html.escape(val)}</div>'
            f'<div class="source-dir-kpi-lbl">{html.escape(lbl)}</div></div>'
            for val, lbl in kpis
        )
        kpi_strip_html = f'<div class="source-dir-kpis brief-kpi-strip">{kpi_boxes}</div>'

    for sec in parsed["sections"]:
        sec_id = html.escape(sec["id"], quote=True)
        sec_heading = html.escape(sec["heading"])
        toc_items.append(f'<li><a href="#{sec_id}">{sec_heading}</a></li>')
        body_html = _render_section_body(sec["lines"])
        extra_kpi = kpi_strip_html if sec["heading"].startswith("3.") and kpi_strip_html else ""
        section_html_parts.append(
            f'        <section id="{sec_id}" class="report-section">\n'
            f"          <h2>{sec_heading}</h2>\n"
            f"          {extra_kpi}\n"
            f"          {body_html}\n"
            f"        </section>"
        )

    meta_byline_html = (
        f'<span><strong>By:</strong> <a href="https://davefriedman.substack.com" target="_blank" rel="noopener noreferrer">{html.escape(byline.removeprefix("By ").strip())}</a></span>'
        '<span class="report-meta-sep" aria-hidden="true">&middot;</span>'
        if (publish and byline)
        else '<span><strong>Status:</strong> Automated Draft Preview (Pending Editorial Review)</span>'
        '<span class="report-meta-sep" aria-hidden="true">&middot;</span>'
    )

    disclosure_html = (
        "<strong>Provenance &amp; Grounding:</strong> Primary filings, SEC credit tape, Stress Radar counts, and "
        "14-day catalysts are compiled deterministically from Compute &amp; Power RegWatch datasets. "
        "Verify primary PDFs directly before legal, credit, or trading decisions. Not investment or legal advice."
    )

    lead_summary = _extract_lead_summary(parsed, sr_sum)
    esc_title = html.escape(page_title)
    esc_desc = html.escape(lead_summary, quote=True)
    esc_canonical = html.escape(canonical_url, quote=True)
    badge_cls = "badge-verified" if publish else "badge-ai_generated"

    html_doc = f"""<!DOCTYPE html>
<html lang="en" class="no-js">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{esc_title} | Compute &amp; Power RegWatch</title>
  <meta name="description" content="{esc_desc}" />
  <meta name="theme-color" content="#18181b" />
  <link rel="canonical" href="{esc_canonical}" />
  <link
    rel="icon"
    type="image/svg+xml"
    href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='12' fill='%230f172a'/%3E%3Ctext x='50%25' y='54%25' dominant-baseline='middle' text-anchor='middle' fill='%23ffffff' font-family='system-ui,sans-serif' font-weight='800' font-size='28'%3ERW%3C/text%3E%3C/svg%3E"
  />
  <meta property="og:site_name" content="Compute &amp; Power RegWatch" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="{esc_title}" />
  <meta property="og:description" content="{esc_desc}" />
  <meta property="og:url" content="{esc_canonical}" />
  <meta property="og:image" content="{SITE_URL}assets/og.png" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="{esc_title}" />
  <meta name="twitter:description" content="{esc_desc}" />
  <meta name="twitter:image" content="{SITE_URL}assets/og.png" />
  <link rel="stylesheet" href="../styles.css?v={cache_ver}" />
  <script>
    (function () {{
      document.documentElement.classList.remove("no-js");
      try {{
        var saved = localStorage.getItem("cprw-theme");
        var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
        document.documentElement.setAttribute("data-theme", saved || (prefersDark ? "dark" : "light"));
      }} catch (e) {{
        document.documentElement.setAttribute("data-theme", "light");
      }}
    }})();
  </script>
</head>
<body class="report-page-body">
  <a class="skip-link" href="#report-main">Skip to brief</a>

  <header class="site-header report-site-header">
    <div class="container header-inner">
      <div class="brand">
        <div class="brand-mark" aria-hidden="true">RW</div>
        <div>
          <p class="report-brand-kicker">
            <a href="../index.html">Compute &amp; Power RegWatch</a>
            <span aria-hidden="true"> / </span>
            <a href="../index.html#research?sub=briefs">Monday Briefs</a>
          </p>
          <p class="brand-byline">
            <a href="https://davefriedman.substack.com" target="_blank" rel="noopener noreferrer">Buy the Rumor; Sell the News</a>
            &middot; Weekly Institutional Desk Brief
          </p>
        </div>
      </div>

      <div class="header-actions">
        <a class="btn btn-subtle btn-sm" href="../index.html#research?sub=briefs">&larr; All Briefs</a>
        <a class="btn btn-outline btn-sm desktop-only" href="../index.html#exposure?mode=stress">Live Stress Radar</a>
        <button id="report-share-btn" class="btn btn-outline btn-sm share-trigger-btn" type="button" data-share-trigger aria-label="Share this Monday Brief">Share &#8599;</button>
        <button id="report-theme-toggle" class="btn btn-outline btn-sm" type="button" aria-pressed="false">&#9790; Dark</button>
      </div>
    </div>
  </header>

  <main id="report-main" class="container report-shell" tabindex="-1">
    <header class="report-hero">
      <div class="report-eyebrow-row">
        <span class="badge badge-research-num">Monday Brief &middot; {html.escape(iso_week)}</span>
        <span class="badge {badge_cls}">{html.escape(status_label)}</span>
        <span class="date-stamp">Window: {html.escape(window_start)} to {html.escape(window_end)}</span>
      </div>

      <h1 class="report-h1">{esc_title}</h1>
      <p class="report-deck">{html.escape(subtitle)}</p>

      <div class="report-meta-bar">
        {meta_byline_html}
        <span><strong>Updated:</strong> {html.escape(today_iso)}</span>
        <span class="report-meta-sep" aria-hidden="true">&middot;</span>
        <span><strong>Data:</strong> <a href="../index.html#exposure?mode=stress">Stress Radar</a> &middot; <a href="../index.html#exposure?mode=credit">Credit Tape</a> &middot; <a href="../index.html#deadlines">Deadlines</a></span>
      </div>

      <p class="report-mode-note report-disclosure">{disclosure_html}</p>
    </header>

    <div class="report-layout">
      <aside class="report-toc" aria-label="Brief sections">
        <div class="report-toc-inner">
          <div class="report-toc-title">In This Brief</div>
          <nav>
            <ol class="report-toc-list">
              {"".join(toc_items)}
            </ol>
          </nav>
          <div class="report-toc-links">
            <a class="btn btn-primary btn-sm btn-block" href="../index.html#exposure?mode=stress">Open Stress Radar &rarr;</a>
            <a class="btn btn-outline btn-sm btn-block" href="../index.html#exposure?mode=calculator&amp;sub=hedge&amp;market=compute">GPU Hedge Sim &rarr;</a>
            <a class="btn btn-subtle btn-sm btn-block" href="../feeds/deadlines.ics">Subscribe Calendar (.ics)</a>
            <a class="btn btn-subtle btn-sm btn-block" href="https://davefriedman.substack.com/subscribe" target="_blank" rel="noopener noreferrer">Email Alerts on Substack &#8599;</a>
          </div>
        </div>
      </aside>

      <article class="report-prose">
{chr(10).join(section_html_parts)}
      </article>
    </div>
  </main>

  <footer class="site-footer">
    <div class="container footer-inner">
      <p class="footer-copy">
        Compute &amp; Power RegWatch Monday Institutional Brief ({html.escape(iso_week)}). Primary-source regulatory &amp; credit intelligence; not legal or investment advice.
        <a href="../index.html#research?sub=briefs">All Monday Briefs</a> &middot;
        <a href="../index.html#about/directory">Source Directory</a> &middot;
        <a href="../index.html#research?sub=data">Open Data CSVs</a>
      </p>
    </div>
  </footer>

  <script>
    (function () {{
      var btn = document.getElementById("report-theme-toggle");
      if (!btn) return;
      function sync() {{
        var dark = document.documentElement.getAttribute("data-theme") === "dark";
        btn.textContent = dark ? "\\u2600 Light" : "\\u263E Dark";
        btn.setAttribute("aria-pressed", dark ? "true" : "false");
      }}
      sync();
      btn.addEventListener("click", function () {{
        var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", next);
        try {{ localStorage.setItem("cprw-theme", next); }} catch (e) {{}}
        sync();
      }});
    }})();
  </script>
  <script type="module" src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{{"token": "88687ca3a4f34716a5b225280f01b1e8"}}'></script>
  <script type="module" src="../js/share.js?v={cache_ver}"></script>
</body>
</html>
"""

    briefs_dir.mkdir(parents=True, exist_ok=True)
    out_html_path = briefs_dir / f"{iso_week}.html"
    out_html_path.write_text(html_doc, encoding="utf-8")

    # Update data/briefs.json index
    briefs_json_path = data_dir / "briefs.json"
    if briefs_json_path.exists():
        briefs_doc = json.loads(briefs_json_path.read_text(encoding="utf-8"))
    else:
        briefs_doc = {
            "schemaVersion": "1.0",
            "updatedAt": today_iso,
            "description": "Weekly Monday Institutional Briefs hosted directly on Compute & Power RegWatch.",
            "briefs": [],
        }

    entry = {
        "id": f"brief-{iso_week.lower()}",
        "isoWeek": iso_week,
        "title": page_title,
        "subtitle": subtitle,
        "windowStart": window_start,
        "windowEnd": window_end,
        "publishedDate": today_iso,
        "status": status,
        "statusLabel": status_label,
        "hasDraftPlaceholders": has_placeholders,
        "briefPath": brief_rel_path,
        "leadSummary": lead_summary,
        "keyMetrics": [
            {
                "label": "Stress Radar",
                "value": f"{sr_sum.get('elevatedSignals', 0)} Elevated",
                "note": f"{sr_sum.get('watchSignals', 0)} Watch signals",
            },
            {
                "label": "HoldCo / SPV Gap",
                "value": (
                    f"{float(sr_sum['holdcoSpvGapMinPts']):.1f}–{float(sr_sum['holdcoSpvGapMaxPts']):.1f} pts"
                    if sr_sum.get("holdcoSpvGapMinPts") is not None and sr_sum.get("holdcoSpvGapMaxPts") is not None
                    else "—"
                ),
                "note": "CoreWeave BDC marks",
            },
            {
                "label": "Peak BDC Dispersion",
                "value": f"{sr_sum.get('maxBdcDispersionBps', 0)} bps",
                "note": "Cross-manager ASC 820",
            },
            {
                "label": "2027 Refi Wall",
                "value": _fmt_usd_m(sr_sum.get("refiWall2027UsdM")),
                "note": "Tracked bridges & maturities",
            },
        ],
    }

    existing = [b for b in (briefs_doc.get("briefs") or []) if b.get("isoWeek") != iso_week]
    existing.append(entry)
    existing.sort(key=lambda b: str(b.get("isoWeek") or ""), reverse=True)
    briefs_doc["updatedAt"] = today_iso
    briefs_doc["briefs"] = existing
    briefs_json_path.write_text(json.dumps(briefs_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # Emit ready-to-paste compact Substack teaser email linking directly to the hosted RegWatch page
    teaser_path = digests_dir / f"{iso_week}-substack-teaser.md"
    teaser_md = "\n".join(
        [
            f"# {page_title}",
            "",
            "*The full institutional brief—with responsive catalyst & credit-exposure tables, Stress Radar deltas, and primary PDF links—is live on Compute & Power RegWatch.*",
            "",
            f"👉 **[Read the full Monday Institutional Brief ({iso_week}) on Compute & Power RegWatch →]({canonical_url})**",
            "",
            "### Inside This Week's Brief",
            "",
            f"- **The Lead & Clause of the Week:** {lead_summary if not has_placeholders else '[Paste 2-sentence hook from Blocks 1 & 2]'}",
            f"- **Stress Radar Baseline:** {sr_sum.get('elevatedSignals', 0)} Elevated · {sr_sum.get('watchSignals', 0)} Watch · Peak BDC dispersion {sr_sum.get('maxBdcDispersionBps', 0)} bps · 2027 refi wall {_fmt_usd_m(sr_sum.get('refiWall2027UsdM'))}",
            f"- **Next 14 Days:** Full binding catalyst calendar mapped to exposed credit tickers & dollar volumes ([subscribe via .ics]({SITE_URL}feeds/deadlines.ics))",
            "",
            f"[Open the full brief ({iso_week}) →]({canonical_url}) · [Explore Live Stress Radar →]({SITE_URL}#exposure?mode=stress)",
            "",
        ]
    )
    teaser_path.write_text(teaser_md, encoding="utf-8")

    return {
        "htmlPath": str(out_html_path),
        "briefsJsonPath": str(briefs_json_path),
        "teaserPath": str(teaser_path),
        "status": status,
        "entry": entry,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Compile a weekly Monday Brief draft into briefs/YYYY-Wxx.html and update data/briefs.json.")
    parser.add_argument("--week", required=True, help="ISO week ID (e.g. 2026-W52)")
    parser.add_argument("--publish", action="store_true", help="Mark as published (fails if draft placeholders remain)")
    parser.add_argument("--byline", default=None, help="Explicit author byline when publishing (e.g. 'By Dave Friedman')")
    parser.add_argument("--title", default=None, help="Optional headline override")
    args = parser.parse_args()

    res = build_brief_page(
        args.week,
        publish=args.publish,
        byline=args.byline,
        headline_override=args.title,
    )
    print(f"Built {res['htmlPath']} (status={res['status']}), updated {res['briefsJsonPath']}, wrote {res['teaserPath']}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
