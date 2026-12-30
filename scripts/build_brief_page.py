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
    wall_comm = _fmt_usd_m(stress_summary.get("refiWall2027CommittedAtSigningUsdM"))
    wall_comb = stress_summary.get("refiWall2027CombinedPrincipalDueUsdM")
    wall_desc = (
        f"{_fmt_usd_m(wall_comb)} verified 2027 principal due"
        if wall_comb is not None
        else f"{wall_comm} committed 2027 refi facilities (combined principal due unverified)"
    )
    return (
        f"Weekly desk brief covering primary power tariffs, GPU compute filings, "
        f"{elev} elevated / {watch} watch Stress Radar signals, and {wall_desc}."
    )


def _extract_clause_summary(parsed: dict[str, Any]) -> str:
    """Extract clean summary for Section 2 (Filing / Clause of the Week) once written."""
    if len(parsed["sections"]) < 2:
        return ""
    sec = parsed["sections"][1]
    heading = ""
    first_para = ""
    for line in sec["lines"]:
        s = line.strip().lstrip(">").strip()
        if not s or s == "---" or s.startswith(("- ", "|")) or PLACEHOLDER_RE.search(s):
            continue
        if s.startswith("### "):
            heading = s[4:].strip().replace("**", "").replace("`", "")
            continue
        if not first_para and not s.startswith("#"):
            clean = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
            clean = clean.replace("**", "").replace("`", "").strip()
            if len(clean) >= 30:
                first_para = clean
                break
    if heading:
        combined = heading if heading.endswith((".", "!", "?")) else f"{heading}."
    elif first_para:
        # Take first complete sentence when no ### subheading is present
        m = re.search(r"[.!?](?:\s|$)", first_para)
        combined = first_para[: m.start() + 1] if (m and m.start() >= 25) else first_para
    else:
        combined = ""
    if not combined:
        return ""
    if len(combined) <= 280:
        return combined
    return combined[:277].rsplit(" ", 1)[0].rstrip(" ,;:-") + "…"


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
            (
                _fmt_usd_m(sr_sum.get("refiWall2027CombinedPrincipalDueUsdM"))
                if sr_sum.get("refiWall2027CombinedPrincipalDueUsdM") is not None
                else f"{_fmt_usd_m(sr_sum.get('refiWall2027CommittedAtSigningUsdM'))} committed",
                "2027 Verified Principal Due"
                if sr_sum.get("refiWall2027CombinedPrincipalDueUsdM") is not None
                else "2027 Refi Facilities (total due unverified)",
            ),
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
        var savedTextSize = localStorage.getItem("cprw-text-size");
        if (savedTextSize === "large" || savedTextSize === "xlarge") {{
          document.documentElement.setAttribute("data-text-size", savedTextSize);
        }}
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
        <button id="report-text-size-toggle" class="btn btn-outline btn-sm text-size-btn" type="button" aria-pressed="false" aria-label="Text size: Standard. Tap to increase text size" title="Text size: Standard (tap for Large / Extra Large)">Aa</button>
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
    (function () {{
      var tBtn = document.getElementById("report-text-size-toggle");
      if (!tBtn) return;
      var order = ["normal", "large", "xlarge"];
      function norm(s) {{ return s === "large" || s === "xlarge" ? s : "normal"; }}
      function syncSize() {{
        var cur = norm(document.documentElement.getAttribute("data-text-size"));
        tBtn.textContent = cur === "xlarge" ? "Aa++" : (cur === "large" ? "Aa+" : "Aa");
        var enlarged = cur !== "normal";
        tBtn.setAttribute("aria-pressed", enlarged ? "true" : "false");
        tBtn.classList.toggle("is-enlarged", enlarged);
        var label = cur === "xlarge" ? "Extra Large" : (cur === "large" ? "Large" : "Standard");
        tBtn.setAttribute("aria-label", "Text size: " + label + ". Tap to change text size");
        tBtn.title = "Text size: " + label + " (tap to cycle)";
      }}
      syncSize();
      tBtn.addEventListener("click", function () {{
        var cur = norm(document.documentElement.getAttribute("data-text-size"));
        var next = order[(order.indexOf(cur) + 1) % order.length];
        if (next === "normal") document.documentElement.removeAttribute("data-text-size");
        else document.documentElement.setAttribute("data-text-size", next);
        try {{ localStorage.setItem("cprw-text-size", next); }} catch (e) {{}}
        syncSize();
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
                "label": "2027 Refi Facilities",
                "value": (
                    _fmt_usd_m(sr_sum.get("refiWall2027CombinedPrincipalDueUsdM"))
                    if sr_sum.get("refiWall2027CombinedPrincipalDueUsdM") is not None
                    else f"{_fmt_usd_m(sr_sum.get('refiWall2027CommittedAtSigningUsdM'))} committed"
                ),
                "note": (
                    "Verified principal due"
                    if sr_sum.get("refiWall2027CombinedPrincipalDueUsdM") is not None
                    else f"{_fmt_usd_m(sr_sum.get('refiWall2027VerifiedPrincipalSubtotalUsdM') or 0)} verified drawn · total due unverified"
                ),
            },
        ],
    }

    existing = [b for b in (briefs_doc.get("briefs") or []) if b.get("isoWeek") != iso_week]
    existing.append(entry)
    existing.sort(key=lambda b: str(b.get("isoWeek") or ""), reverse=True)
    briefs_doc["updatedAt"] = today_iso
    briefs_doc["briefs"] = existing
    briefs_json_path.write_text(json.dumps(briefs_doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # Emit ready-to-paste compact Substack teaser (Markdown + rich-text HTML for Substack ProseMirror)
    clause_summary = _extract_clause_summary(parsed)
    gap_min = sr_sum.get("holdcoSpvGapMinPts")
    gap_max = sr_sum.get("holdcoSpvGapMaxPts")
    gap_txt = f" · HoldCo/SPV gap {float(gap_min):.1f}–{float(gap_max):.1f} pts" if gap_min is not None and gap_max is not None else ""
    radar_line = (
        f"{sr_sum.get('elevatedSignals', 0)} Elevated · {sr_sum.get('watchSignals', 0)} Watch"
        f"{gap_txt} · Peak BDC dispersion {sr_sum.get('maxBdcDispersionBps', 0)} bps"
        + (
            f" · 2027 verified principal due {_fmt_usd_m(sr_sum['refiWall2027CombinedPrincipalDueUsdM'])}."
            if sr_sum.get("refiWall2027CombinedPrincipalDueUsdM") is not None
            else f" · 2027 refi facilities {_fmt_usd_m(sr_sum.get('refiWall2027CommittedAtSigningUsdM'))} committed (total due unverified)."
        )
    )
    ics_url = f"{SITE_URL}feeds/deadlines.ics"
    radar_url = f"{SITE_URL}#exposure?mode=stress"

    lead_bullet_md = (
        f"- **The Lead:** {lead_summary}"
        if not has_placeholders
        else "- **The Lead & Clause of the Week:** [Paste 2-sentence hook from Blocks 1 & 2]"
    )
    clause_bullet_md = f"- **Clause of the Week:** {clause_summary}" if (not has_placeholders and clause_summary) else None

    teaser_path = digests_dir / f"{iso_week}-substack-teaser.md"
    teaser_lines = [
        f"# {page_title}",
        "",
        "*The full institutional brief—with responsive catalyst & credit-exposure tables, Stress Radar deltas, and primary PDF links—is live on Compute & Power RegWatch.*",
        "",
        f"👉 **[Read the full Monday Institutional Brief ({iso_week}) on Compute & Power RegWatch →]({canonical_url})**",
        "",
        "### Inside This Week's Brief",
        "",
        lead_bullet_md,
    ]
    if clause_bullet_md:
        teaser_lines.append(clause_bullet_md)
    teaser_lines.extend(
        [
            f"- **Stress Radar Baseline:** {radar_line}",
            f"- **Next 14 Days:** Full binding catalyst calendar mapped to exposed credit tickers & dollar volumes ([subscribe via .ics]({ics_url})).",
            "",
            f"[Open the full brief ({iso_week}) →]({canonical_url}) · [Explore Live Stress Radar →]({radar_url})",
            "",
        ]
    )
    teaser_path.write_text("\n".join(teaser_lines), encoding="utf-8")

    # Rich-text HTML distribution sheet for Substack, X Articles, and LinkedIn
    teaser_html_path = digests_dir / f"{iso_week}-substack-teaser.html"
    lead_li = (
        f"<li><strong>The Lead:</strong> {html.escape(lead_summary)}</li>"
        if not has_placeholders
        else "<li><strong>The Lead &amp; Clause of the Week:</strong> [Paste 2-sentence hook from Blocks 1 &amp; 2]</li>"
    )
    clause_li = (
        f"\n        <li><strong>Clause of the Week:</strong> {html.escape(clause_summary)}</li>"
        if (not has_placeholders and clause_summary)
        else ""
    )
    teaser_body_html = f"""      <p><em>The full institutional brief—with responsive catalyst &amp; credit-exposure tables, Stress Radar deltas, and primary PDF links—is live on Compute &amp; Power RegWatch.</em></p>
      <p>&#128073; <strong><a href="{esc_canonical}">Read the full Monday Institutional Brief ({html.escape(iso_week)}) on Compute &amp; Power RegWatch &rarr;</a></strong></p>
      <h3>Inside This Week&#x27;s Brief</h3>
      <ul>
        {lead_li}{clause_li}
        <li><strong>Stress Radar Baseline:</strong> {html.escape(radar_line)}</li>
        <li><strong>Next 14 Days:</strong> Full binding catalyst calendar mapped to exposed credit tickers &amp; dollar volumes (<a href="{html.escape(ics_url, quote=True)}">subscribe via .ics</a>).</li>
      </ul>
      <p><a href="{esc_canonical}">Open the full brief ({html.escape(iso_week)}) &rarr;</a> &middot; <a href="{html.escape(radar_url, quote=True)}">Explore Live Stress Radar &rarr;</a></p>"""

    linkedin_lines = [
        f"{page_title}",
        "",
        "The full institutional brief—with responsive catalyst & credit-exposure tables, Stress Radar deltas, and primary PDF links—is live on Compute & Power RegWatch:",
        canonical_url,
        "",
        "Inside this week's brief:",
        f"• The Lead: {lead_summary}" if not has_placeholders else "• The Lead & Clause of the Week: [Paste 2-sentence hook from Blocks 1 & 2]",
    ]
    if not has_placeholders and clause_summary:
        linkedin_lines.append(f"• Clause of the Week: {clause_summary}")
    linkedin_lines.extend(
        [
            f"• Stress Radar Baseline: {radar_line}",
            f"• Next 14 Days: Full binding catalyst calendar mapped to exposed credit tickers & dollar volumes (.ics feed: {ics_url})",
            "",
            f"Live Stress Radar: {radar_url}",
        ]
    )
    linkedin_plain = "\n".join(linkedin_lines)

    teaser_html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Distribution Sheet — {esc_title}</title>
  <style>
    body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 760px; margin: 28px auto; padding: 0 20px 44px; color: #18181b; background: #f8fafc; line-height: 1.6; }}
    .toolbar {{ display: flex; flex-wrap: wrap; gap: 8px; align-items: center; background: #0f172a; color: #f8fafc; padding: 14px 16px; border-radius: 10px; margin-bottom: 18px; }}
    .toolbar-title {{ font-size: 13px; color: #cbd5e1; margin-right: auto; font-weight: 600; }}
    .toolbar button {{ background: #2563eb; color: #ffffff; border: 0; border-radius: 6px; padding: 8px 13px; font-size: 13px; font-weight: 600; cursor: pointer; }}
    .toolbar button.secondary {{ background: #334155; }}
    .toolbar button.linkedin {{ background: #0a66c2; }}
    .toolbar button:hover {{ filter: brightness(1.08); }}
    .title-box {{ background: #ffffff; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px 16px; margin-bottom: 16px; font-size: 14px; }}
    .section-label {{ font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: #64748b; margin-bottom: 6px; }}
    .card {{ background: #ffffff; border: 1px solid #cbd5e1; border-radius: 10px; padding: 22px 26px; margin-bottom: 18px; box-shadow: 0 1px 3px rgba(15,23,42,.06); }}
    .card h3 {{ margin: 18px 0 10px; font-size: 18px; }}
    .card ul {{ padding-left: 22px; }}
    .card li {{ margin-bottom: 10px; }}
    .card a {{ color: #1d4ed8; text-decoration: underline; }}
    .plain-pre {{ white-space: pre-wrap; word-break: break-word; font-family: inherit; font-size: 14px; margin: 0; color: #18181b; }}
    #copy-status {{ width: 100%; font-size: 12px; color: #86efac; font-weight: 600; min-height: 16px; }}
  </style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-title">Monday Brief Distribution ({html.escape(iso_week)})</div>
    <button type="button" class="secondary" id="copy-title-btn">Copy Title</button>
    <button type="button" id="copy-body-btn">Copy Rich Text (Substack, X &amp; LinkedIn Articles)</button>
    <button type="button" class="linkedin" id="copy-linkedin-btn">Copy Plain Text (LinkedIn Feed Post)</button>
    <div id="copy-status" aria-live="polite"></div>
  </div>
  <div class="title-box">
    <div class="section-label">Post Title (Substack, X Articles &amp; LinkedIn Newsletter/Articles)</div>
    <div id="substack-teaser-title"><strong>{esc_title}</strong></div>
  </div>
  <div class="card">
    <div class="section-label">Rich-Text Teaser (Substack, X Articles &amp; LinkedIn Newsletters/Articles — preserves bold, italics, bullets &amp; links)</div>
    <div id="substack-teaser-content">
{teaser_body_html}
    </div>
  </div>
  <div class="card">
    <div class="section-label">Plain-Text Post (Regular LinkedIn Feed Posts only — bare URLs for link preview card)</div>
    <div class="plain-pre" id="linkedin-post-content">{html.escape(linkedin_plain)}</div>
  </div>
  <script>
    (function () {{
      var statusEl = document.getElementById("copy-status");
      function flash(msg) {{
        statusEl.textContent = msg;
        setTimeout(function () {{ statusEl.textContent = ""; }}, 3000);
      }}
      function fallbackSelectCopy(el) {{
        var range = document.createRange();
        range.selectNodeContents(el);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        var ok = document.execCommand("copy");
        sel.removeAllRanges();
        return ok;
      }}
      function copyPlain(el, msg) {{
        var txt = el.textContent.trim();
        function textareaCopy() {{
          var ta = document.createElement("textarea");
          ta.value = txt;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          document.body.removeChild(ta);
        }}
        if (navigator.clipboard && navigator.clipboard.writeText) {{
          navigator.clipboard.writeText(txt).then(function () {{ flash(msg); }}).catch(function () {{
            textareaCopy();
            flash(msg);
          }});
        }} else {{
          textareaCopy();
          flash(msg);
        }}
      }}
      document.getElementById("copy-title-btn").addEventListener("click", function () {{
        copyPlain(document.getElementById("substack-teaser-title"), "Title copied — paste into Substack, X Articles, or LinkedIn Articles!");
      }});
      document.getElementById("copy-body-btn").addEventListener("click", function () {{
        var el = document.getElementById("substack-teaser-content");
        if (navigator.clipboard && window.ClipboardItem) {{
          var htmlBlob = new Blob([el.innerHTML], {{ type: "text/html" }});
          var textBlob = new Blob([el.innerText], {{ type: "text/plain" }});
          navigator.clipboard.write([new ClipboardItem({{ "text/html": htmlBlob, "text/plain": textBlob }})])
            .then(function () {{ flash("Rich text copied — paste into Substack, X Articles, or LinkedIn Articles!"); }})
            .catch(function () {{
              fallbackSelectCopy(el);
              flash("Rich text copied — paste into Substack, X Articles, or LinkedIn Articles!");
            }});
        }} else {{
          fallbackSelectCopy(el);
          flash("Rich text copied — paste into Substack, X Articles, or LinkedIn Articles!");
        }}
      }});
      document.getElementById("copy-linkedin-btn").addEventListener("click", function () {{
        copyPlain(document.getElementById("linkedin-post-content"), "Plain-text LinkedIn Feed post copied!");
      }});
    }})();
  </script>
</body>
</html>
"""
    teaser_html_path.write_text(teaser_html_doc, encoding="utf-8")

    return {
        "htmlPath": str(out_html_path),
        "briefsJsonPath": str(briefs_json_path),
        "teaserPath": str(teaser_path),
        "teaserHtmlPath": str(teaser_html_path),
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
    print(
        f"Built {res['htmlPath']} (status={res['status']}), updated {res['briefsJsonPath']}, "
        f"wrote {res['teaserPath']} and {res['teaserHtmlPath']}."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
