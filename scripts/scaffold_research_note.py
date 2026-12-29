#!/usr/bin/env python3
"""
Event-Driven Research Note Scaffolder (RegWatch Verification Harness v2.6).
Zero-dependency Python 3.11 stdlib.

Creates a complete tight (~1,500-word) single-edition Research Note workspace
following Research Note 01's verified HTML template (compact mobile header,
TL;DR box, chart lightbox hooks, Share popover, Footnotes, Appendix corpus)
plus Stage 1-4 verification harness stubs.

Usage:
  python scripts/scaffold_research_note.py --preset dominion-gs5 --out-dir <dir>
  python scripts/scaffold_research_note.py --number 2 --slug dominion-gs5-day-one --market power --title "Dominion GS-5 Day One" --out-dir <dir>
"""

from __future__ import annotations

import argparse
import html
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PRESETS: dict[str, dict[str, Any]] = {
    "dominion-gs5": {
        "number": 2,
        "slug": "dominion-gs5-day-one",
        "market": "power",
        "title": "Dominion GS-5 Day One: What Virginia's Jan 1 Collateral & MAC Rule Actually Costs",
        "subtitle": "Auditing PUR-2025-00058 Section XXVII collateral tiers, 14-year minimum floors, and revolver L/C drag on Northern Virginia developers.",
        "catalystDate": "2027-01-01",
        "liveAppHref": "../#exposure?mode=calculator&jur=va_dominion",
        "liveAppLabel": "Model in Collateral Calculator →",
    },
    "nymex-outcome": {
        "number": 3,
        "slug": "nymex-jan8-cftc-outcome",
        "market": "compute",
        "title": "After Jan 8: CFTC's Decision on NYMEX GPU Futures and What Changes for Compute Hedging",
        "subtitle": "Follow-up to Research Note 01 tracking the CFTC Reg. 40.3 disposition of Submission 26-370 (GPU1/GPU2), any 26-370S amendments, and open-interest launch mechanics.",
        "catalystDate": "2027-01-08",
        "liveAppHref": "../#matrix?sub=venues",
        "liveAppLabel": "Open Compute Venues & Price Chart →",
    },
    "q4-rollforward": {
        "number": 4,
        "slug": "q4-2026-bdc-insurer-rollforward",
        "market": "bridge",
        "title": "Q4 2026 Roll-Forward: Did BDC Software or Life-Insurer AI Infrastructure Marks Crack?",
        "subtitle": "Quarter-over-quarter reconciliation across 24 BDC 2026 Form 10-Ks, 9 public DC issuers, and YE 2026 NAIC Schedule D filings.",
        "catalystDate": "2027-03-01",
        "liveAppHref": "../#exposure?mode=insurers",
        "liveAppLabel": "Open Insurer Schedule D & BDC Tapes →",
    },
}


def render_note_html(spec: dict[str, Any], today_iso: str) -> str:
    num_str = f"{int(spec['number']):02d}"
    title_esc = html.escape(spec["title"])
    sub_esc = html.escape(spec["subtitle"])
    slug = spec["slug"]
    canonical = f"https://dfriedman.github.io/compute-power-regwatch/reports/{slug}.html"
    market_pill = {
        "compute": "Compute Markets",
        "power": "Power Markets",
        "bridge": "Compute × Power",
    }.get(spec["market"], "Compute & Power")

    return f"""<!DOCTYPE html>
<html lang="en" class="no-js">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title_esc} | Compute &amp; Power RegWatch</title>
  <meta name="description" content="{sub_esc}" />
  <meta name="author" content="Dave Friedman" />
  <meta name="theme-color" content="#18181b" />
  <link rel="canonical" href="{canonical}" />
  <link rel="stylesheet" href="../styles.css?v=20261226j" />
  <script>
    document.documentElement.classList.remove("no-js");
    try {{
      var t = localStorage.getItem("cprw-theme");
      if (t === "dark" || t === "light") document.documentElement.setAttribute("data-theme", t);
      var sz = localStorage.getItem("cprw-text-size");
      if (sz === "large" || sz === "xlarge") document.documentElement.setAttribute("data-text-size", sz);
    }} catch (e) {{}}
  </script>
</head>
<body class="report-page">
  <a class="skip-link" href="#report-main">Skip to research note</a>
  <header class="site-header report-site-header">
    <div class="container header-inner">
      <div class="brand">
        <a class="brand-home-link" href="../#research">
          <span class="brand-title">Compute &amp; Power RegWatch</span>
        </a>
        <span class="brand-byline">Research Note {num_str} · {market_pill}</span>
      </div>
      <div class="header-actions">
        <a class="btn btn-outline btn-sm" href="{spec['liveAppHref']}">{html.escape(spec['liveAppLabel'])}</a>
        <button id="report-share-btn" type="button" class="btn btn-outline btn-sm share-trigger-btn">Share note</button>
        <button id="report-text-size-toggle" type="button" class="btn btn-outline btn-sm text-size-btn" aria-pressed="false" aria-label="Text size: Standard. Tap to increase text size" title="Text size: Standard (tap for Large / Extra Large)">Aa</button>
        <button id="report-theme-toggle" type="button" class="btn btn-subtle btn-sm" aria-pressed="false">☾ Dark</button>
      </div>
    </div>
  </header>

  <main id="report-main" class="container report-main" tabindex="-1">
    <article class="report-article">
      <header class="report-hero">
        <div class="report-eyebrow-row">
          <span class="badge badge-primary-doc">Research Note {num_str} · {market_pill}</span>
          <span class="date-stamp">Published {today_iso} · Catalyst {spec['catalystDate']}</span>
        </div>
        <h1 class="report-h1">{title_esc}</h1>
        <p class="report-subtitle">{sub_esc}</p>
        <p class="report-disclosure">
          Drafted with AI assistance against primary regulatory and SEC filings under the
          <a href="../verification_harness_explainer.md">RegWatch 4-Stage Verification Harness</a>,
          with thesis framing, editorial review, and final sign-off by Dave Friedman. Not legal, trading, or investment advice.
        </p>
      </header>

      <section class="report-tldr" aria-label="10-Second Executive Summary">
        <h2 class="tldr-heading">In 10 Seconds</h2>
        <ul>
          <li><strong>Finding 1:</strong> Replace with audited primary-filing finding.</li>
          <li><strong>Finding 2:</strong> Replace with audited quantitative calculation.</li>
          <li><strong>Watchpoint:</strong> Replace with actionable catalyst date / trigger.</li>
        </ul>
      </section>

      <section class="report-prose">
        <h2>1. Why This Catalyst Matters</h2>
        <p>Replace with concise, single-edition prose (&lt;1,800 words total). Cite every primary filing with inline links and place technical arithmetic or caveats in numbered Footnotes below.</p>

        <h2>2. Primary-Filing Findings</h2>
        <p>Replace with verified findings strictly matching <code>analysis_packet.json</code> and <code>entity_parity_matrix.json</code>.</p>

        <h2>3. Open Questions &amp; Diligence Checklist</h2>
        <ul>
          <li>Replace with punchy, non-repetitive action items.</li>
        </ul>

        <h2>Footnotes</h2>
        <ol class="report-footnotes">
          <li id="fn1">Replace with primary source arithmetic and audit caveats.</li>
        </ol>

        <h2>Appendix: Primary Filing Corpus</h2>
        <p>Every figure in this note is verified under <a href="../verification_harness_explainer.md">verification_harness_explainer.md</a> against primary filings listed below.</p>
      </section>
    </article>
  </main>

  <script type="module">
    import {{ attachSharePopover }} from "../js/share.js?v=20261226j";
    import {{ initReportLightbox }} from "../js/lightbox.js?v=20261226j";
    const tBtn = document.getElementById("report-theme-toggle");
    const syncT = () => {{
      const dark = document.documentElement.getAttribute("data-theme") === "dark";
      if (tBtn) {{ tBtn.textContent = dark ? "☀ Light" : "☾ Dark"; tBtn.setAttribute("aria-pressed", dark ? "true" : "false"); }}
    }};
    syncT();
    tBtn?.addEventListener("click", () => {{
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      try {{ localStorage.setItem("cprw-theme", next); }} catch (e) {{}}
      syncT();
    }});
    const szBtn = document.getElementById("report-text-size-toggle");
    const szOrder = ["normal", "large", "xlarge"];
    const normSz = (s) => (s === "large" || s === "xlarge" ? s : "normal");
    const syncSz = () => {{
      if (!szBtn) return;
      const cur = normSz(document.documentElement.getAttribute("data-text-size"));
      szBtn.textContent = cur === "xlarge" ? "Aa++" : (cur === "large" ? "Aa+" : "Aa");
      const enlarged = cur !== "normal";
      szBtn.setAttribute("aria-pressed", enlarged ? "true" : "false");
      szBtn.classList.toggle("is-enlarged", enlarged);
    }};
    syncSz();
    szBtn?.addEventListener("click", () => {{
      const cur = normSz(document.documentElement.getAttribute("data-text-size"));
      const next = szOrder[(szOrder.indexOf(cur) + 1) % szOrder.length];
      if (next === "normal") document.documentElement.removeAttribute("data-text-size");
      else document.documentElement.setAttribute("data-text-size", next);
      try {{ localStorage.setItem("cprw-text-size", next); }} catch (e) {{}}
      syncSz();
    }});
    const sBtn = document.getElementById("report-share-btn");
    if (sBtn) {{
      attachSharePopover(sBtn, () => ({{
        url: "reports/{slug}.html",
        title: {json.dumps(spec["title"])},
        text: {json.dumps(spec["subtitle"])},
      }}));
    }}
    initReportLightbox();
  </script>
</body>
</html>
"""


def scaffold_note(spec: dict[str, Any], out_dir: Path, today_iso: str | None = None) -> dict[str, Path]:
    stamp = today_iso or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    out_dir.mkdir(parents=True, exist_ok=True)
    sources_dir = out_dir / "sources"
    sources_dir.mkdir(exist_ok=True)

    packet_path = out_dir / "analysis_packet.json"
    parity_path = out_dir / "entity_parity_matrix.json"
    evidence_path = out_dir / "evidence.json"
    draft_md_path = out_dir / "draft_report.md"
    html_path = out_dir / f"{spec['slug']}.html"
    readme_path = out_dir / "README_HARNESS.md"

    packet_path.write_text(
        json.dumps(
            {
                "noteNumber": spec["number"],
                "slug": spec["slug"],
                "market": spec["market"],
                "catalystDate": spec["catalystDate"],
                "createdAt": stamp,
                "metrics": {},
                "sources": [],
            },
            indent=2,
        ) + "\n",
        encoding="utf-8",
    )
    parity_path.write_text(json.dumps({"entities": [], "assertions": []}, indent=2) + "\n", encoding="utf-8")
    evidence_path.write_text(json.dumps({"claims": []}, indent=2) + "\n", encoding="utf-8")
    draft_md_path.write_text(
        f"# {spec['title']}\n\n*{spec['subtitle']}*\n\n## Executive Summary\n\n- Replace with verified findings.\n",
        encoding="utf-8",
    )
    html_path.write_text(render_note_html(spec, stamp), encoding="utf-8")
    readme_path.write_text(
        "\n".join(
            [
                f"# Verification Harness Runbook — Research Note {int(spec['number']):02d} ({spec['slug']})",
                "",
                "1. Place raw primary source transcripts in `sources/`.",
                "2. Populate `analysis_packet.json`, `entity_parity_matrix.json`, and `evidence.json`.",
                "3. Run Stage 1–3 mechanical checks:",
                "   - `python scripts/audit_quotes.py`",
                "   - `python scripts/check_report_numbers.py`",
                "   - `python scripts/check_parity_matrix.py`",
                "   - `python scripts/lint_report.py`",
                "4. Build Stage 4 sealed red-team bundle via `python scripts/build_redteam_bundle.py`.",
                "5. Copy verified HTML to `reports/` and register in `data/research.json` (`markets` array set!).",
                "",
            ]
        ),
        encoding="utf-8",
    )

    return {
        "outDir": out_dir,
        "packet": packet_path,
        "parity": parity_path,
        "evidence": evidence_path,
        "draftMd": draft_md_path,
        "html": html_path,
        "readme": readme_path,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Scaffold a verified single-edition Research Note workspace.")
    parser.add_argument("--preset", choices=sorted(PRESETS.keys()), default=None)
    parser.add_argument("--number", type=int, default=2)
    parser.add_argument("--slug", default=None)
    parser.add_argument("--market", choices=["power", "compute", "bridge"], default="bridge")
    parser.add_argument("--title", default=None)
    parser.add_argument("--subtitle", default="Primary-filing empirical analysis under RegWatch Verification Harness.")
    parser.add_argument("--catalyst-date", default="2027-01-15")
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args(argv)

    if args.preset:
        spec = dict(PRESETS[args.preset])
    else:
        if not args.slug or not args.title:
            parser.error("Provide --preset OR both --slug and --title.")
        spec = {
            "number": args.number,
            "slug": args.slug,
            "market": args.market,
            "title": args.title,
            "subtitle": args.subtitle,
            "catalystDate": args.catalyst_date,
            "liveAppHref": "../#feed",
            "liveAppLabel": "Open RegWatch →",
        }

    created = scaffold_note(spec, args.out_dir)
    print(f"Scaffolded Research Note {int(spec['number']):02d} in {created['outDir']} ({created['html'].name})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
