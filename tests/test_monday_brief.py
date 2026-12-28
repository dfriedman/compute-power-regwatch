import json
import re
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from scripts.build_digest import (
    _clean_headline,
    _effective_x_len,
    _extract_regime_tags,
    _plural,
    _short_sentence,
    _strip_ai_filler,
    _trim_x_post,
    build_weekly_digest,
)

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"


class MondayBriefGeneratorTests(unittest.TestCase):
    def test_polish_helpers_handle_abbreviations_headlines_plurals_and_nyiso(self) -> None:
        bis_txt = "On December 18, 2026, BIS added 47 entities to the Entity List under Docket No. 271217-0005, affecting global supply chains."
        s = _short_sentence(bis_txt)
        self.assertIn("271217-0005", s, f"_short_sentence must not truncate at 'Docket No.': got {s}")
        self.assertEqual(_plural(1, "compute filing"), "1 compute filing")
        self.assertEqual(_plural(2, "power filing"), "2 power filings")
        cleaned = _clean_headline(
            "FERC Filing (ER26-3650-001): Tariff Amendment: 2026-12-18_Deficiency Response to IRR for Large Loads to be effective 12/4/2026.",
            "FERC",
        )
        self.assertNotIn("2026-12-18_", cleaned)
        self.assertFalse(cleaned.startswith("FERC Filing"))
        nyiso_tags = _extract_regime_tags("Comment Deadline: NYISO Large-Load Integration Tariff Amendment (FERC ER27-529-001)")
        self.assertIn("NYISO", nyiso_tags)
        self.assertNotIn("PJM_VA", nyiso_tags)
        cleaned_filler = _strip_ai_filler("Alberta AESO tightened rules ahead of its first BYOG window, while the full operational impact remains under review.")
        self.assertEqual(cleaned_filler, "Alberta AESO tightened rules ahead of its first BYOG window.")

    def test_trim_x_post_enforces_280_char_limit_preserving_url(self) -> None:
        long_post = (
            "1/ Power Markets: " + ("very long regulatory description about interconnection queues " * 8)
            + "https://dfriedman.github.io/compute-power-regwatch/#feed/evt-2026-12-23-test"
        )
        trimmed = _trim_x_post(long_post, limit=275)
        self.assertLessEqual(_effective_x_len(trimmed), 275)
        self.assertTrue(trimmed.endswith("https://dfriedman.github.io/compute-power-regwatch/#feed/evt-2026-12-23-test"))

    def test_build_weekly_digest_emits_substack_and_social_drafts(self) -> None:
        ref = datetime(2026, 12, 26, 12, 0, tzinfo=timezone.utc)
        with tempfile.TemporaryDirectory() as td:
            out_dir = Path(td) / "digests"
            json_out = Path(td) / "weekly_digest.json"
            main_md = build_weekly_digest(
                data_dir=DATA_DIR,
                out_dir=out_dir,
                reference_date=ref,
                lookback_days=14,
                horizon_days=21,
                json_out=json_out,
            )
            substack_md = out_dir / "2026-W52-substack.md"
            social_md = out_dir / "2026-W52-social.md"

            self.assertTrue(main_md.exists())
            self.assertTrue(substack_md.exists())
            self.assertTrue(social_md.exists())

            stxt = substack_md.read_text(encoding="utf-8")
            self.assertIn("## 1. The Lead: What Mattered This Week", stxt)
            self.assertIn("## 2. Filing (or Clause) of the Week", stxt)
            self.assertIn("## 3. Credit & Stress Radar Delta", stxt)
            self.assertIn("### Neocloud Stress Watch (Key Active Flags)", stxt)
            self.assertIn("## 4. Primary Regulatory Tape (Power & Compute)", stxt)
            self.assertIn("## 5. Next 14 Days: Binding Catalysts & Exposed Credit", stxt)
            self.assertIn("| Date | Agency | Binding Milestone | Exposed Tape | Links |", stxt)
            self.assertIn("#exposure?mode=stress", stxt)
            self.assertNotIn("remains under review", stxt)

            mtxt = main_md.read_text(encoding="utf-8")
            self.assertIn("## Neocloud Stress Watch", mtxt)

            soctxt = social_md.read_text(encoding="utf-8")
            self.assertIn("## X Thread", soctxt)
            self.assertIn("## LinkedIn Post Draft", soctxt)
            # Every X post body must stay <= 280 effective chars
            for m in re.finditer(r"### Post \d+ \((\d+) chars\)\n\n([^\n]+)", soctxt):
                reported = int(m.group(1))
                actual = _effective_x_len(m.group(2))
                self.assertEqual(reported, actual)
                self.assertLessEqual(actual, 280)

            payload = json.loads(json_out.read_text(encoding="utf-8"))
            self.assertEqual(payload["substackDraftPath"], "digests/2026-W52-substack.md")
            self.assertEqual(payload["socialDraftPath"], "digests/2026-W52-social.md")
            self.assertIn("stressWatch", payload)
            self.assertGreater(payload["summaryCounts"]["stressRadarElevated"], 0)
            self.assertGreater(len(payload["stressWatch"]["elevatedSignals"]), 0)

    def test_build_brief_page_compiles_html_guards_placeholders_and_updates_index(self) -> None:
        from scripts.build_brief_page import build_brief_page

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            digests_dir = root / "digests"
            briefs_dir = root / "briefs"
            data_dir = root / "data"
            digests_dir.mkdir()
            data_dir.mkdir()
            # Copy live stress_radar.json + 2026-W52-substack.md into temp workspace
            (data_dir / "stress_radar.json").write_text(
                (DATA_DIR / "stress_radar.json").read_text(encoding="utf-8"), encoding="utf-8"
            )
            src_md = (ROOT_DIR / "digests" / "2026-W52-substack.md").read_text(encoding="utf-8")
            (digests_dir / "2026-W52-substack.md").write_text(src_md, encoding="utf-8")

            # 1. Preview build succeeds cleanly without adding a premature author byline
            res = build_brief_page(
                "2026-W52",
                digests_dir=digests_dir,
                briefs_dir=briefs_dir,
                data_dir=data_dir,
                repo_root=ROOT_DIR,
                publish=False,
            )
            self.assertEqual(res["status"], "preview")
            html_out = (briefs_dir / "2026-W52.html").read_text(encoding="utf-8")
            self.assertIn("Preview Draft", html_out)
            self.assertIn('tabindex="0"', html_out)
            self.assertIn("brief-catalyst-table", html_out)
            self.assertNotIn("](https://", html_out, "Nested bold Markdown links must render as <a> tags, not raw URLs")
            self.assertTrue((digests_dir / "2026-W52-substack-teaser.md").exists())
            teaser_html_file = digests_dir / "2026-W52-substack-teaser.html"
            self.assertTrue(teaser_html_file.exists())
            teaser_html_out = teaser_html_file.read_text(encoding="utf-8")
            self.assertIn("substack-teaser-content", teaser_html_out)
            self.assertIn("Copy Rich Text (Substack, X &amp; LinkedIn Articles)", teaser_html_out)
            self.assertIn("Copy Plain Text (LinkedIn Feed Post)", teaser_html_out)
            self.assertIn("linkedin-post-content", teaser_html_out)
            self.assertNotIn("<pre ", teaser_html_out, "Plain-text container must not use <pre>, which LinkedIn Articles pastes as a code block")
            self.assertIn('href="https://dfriedman.github.io/compute-power-regwatch/briefs/2026-W52.html"', teaser_html_out)
            self.assertNotIn("](https://", teaser_html_out)
            idx_doc = json.loads((data_dir / "briefs.json").read_text(encoding="utf-8"))
            self.assertEqual(len(idx_doc["briefs"]), 1)

            # 2. --publish must refuse while draft placeholders remain
            draft_with_placeholder = (
                "# Compute & Power Monday Institutional Brief (2026-W53)\n\n"
                "*Week of 2026-12-27 to 2027-01-03 · 4-minute desk brief.*\n\n"
                "## 1. The Lead: What Actually Mattered This Week\n\n"
                "> **[150–200 words — Dave's take]:** Auto-triage top hook.\n"
            )
            (digests_dir / "2026-W53-substack.md").write_text(draft_with_placeholder, encoding="utf-8")
            with self.assertRaises(RuntimeError):
                build_brief_page(
                    "2026-W53",
                    digests_dir=digests_dir,
                    briefs_dir=briefs_dir,
                    data_dir=data_dir,
                    repo_root=ROOT_DIR,
                    publish=True,
                    byline="By Dave Friedman",
                )

            # 3. Replacing placeholders allows --publish with explicit byline
            clean_md = re.sub(r"> \*\*\[.*?\n", "> Custom weekly analysis for credit desks.\n", src_md)
            (digests_dir / "2026-W52-substack.md").write_text(clean_md, encoding="utf-8")
            pub = build_brief_page(
                "2026-W52",
                digests_dir=digests_dir,
                briefs_dir=briefs_dir,
                data_dir=data_dir,
                repo_root=ROOT_DIR,
                publish=True,
                byline="By Dave Friedman",
            )
            self.assertEqual(pub["status"], "published")
            pub_html = (briefs_dir / "2026-W52.html").read_text(encoding="utf-8")
            self.assertIn("By Dave Friedman", pub_html)


if __name__ == "__main__":
    unittest.main()
