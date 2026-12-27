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
            self.assertIn("## 1. The Lead: What Actually Mattered This Week", stxt)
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


if __name__ == "__main__":
    unittest.main()
