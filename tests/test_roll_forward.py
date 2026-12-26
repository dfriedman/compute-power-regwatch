import json
import tempfile
import unittest
from datetime import date
from pathlib import Path

from scripts.roll_forward_quarterly import (
    extract_cik,
    find_new_submissions,
    run_roll_forward,
)
from scripts.scaffold_research_note import PRESETS, scaffold_note

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"


class QuarterlyRollForwardAndScaffolderTests(unittest.TestCase):
    def test_find_new_submissions_detects_q4_10k_and_ignores_stale_filings(self) -> None:
        mock_sub = {
            "filings": {
                "recent": {
                    "form": ["10-K", "10-Q", "8-K"],
                    "filingDate": ["2027-02-24", "2026-10-28", "2026-11-15"],
                    "reportDate": ["2026-12-31", "2026-09-30", "2026-11-15"],
                    "accessionNumber": ["0001101239-27-000010", "0001101239-26-000099", "0001101239-26-000105"],
                    "primaryDocument": ["eqix-20261231.htm", "eqix-20260930.htm", "eqix-8k.htm"],
                }
            }
        }
        hits = find_new_submissions(
            mock_sub,
            cik10="0001101239",
            baseline_period_end="2026-09-30",
            baseline_filing_date="2026-10-28",
            target_forms={"10-K", "10-Q", "8-K"},
        )
        forms_found = [h["form"] for h in hits]
        self.assertEqual(forms_found, ["10-K", "8-K"])
        self.assertIn("eqix-20261231.htm", hits[0]["sourceUrl"])

    def test_roll_forward_with_mock_fetcher_never_mutates_audited_datasets(self) -> None:
        bdc_before = (DATA_DIR / "bdc_private_credit.json").read_text(encoding="utf-8")
        comps_before = (DATA_DIR / "dc_loans_comps.json").read_text(encoding="utf-8")

        def mock_fetcher(cik10: str) -> dict:
            if cik10 == "0001101239":  # EQIX
                return {
                    "filings": {
                        "recent": {
                            "form": ["10-K"],
                            "filingDate": ["2027-02-20"],
                            "reportDate": ["2026-12-31"],
                            "accessionNumber": ["0001101239-27-000012"],
                            "primaryDocument": ["eqix-20261231.htm"],
                        }
                    }
                }
            return {"filings": {"recent": {"form": [], "filingDate": [], "reportDate": [], "accessionNumber": [], "primaryDocument": []}}}

        with tempfile.TemporaryDirectory() as td:
            out_q = Path(td) / "refresh_queue.json"
            doc = run_roll_forward(
                data_dir=DATA_DIR,
                output_path=out_q,
                offline=False,
                fetcher=mock_fetcher,
                today=date(2026, 12, 26),
                sleep_sec=0.0,
            )
            self.assertTrue(out_q.exists())
            self.assertEqual(len(doc["compsRefreshCandidates"]), 1)
            self.assertEqual(doc["compsRefreshCandidates"][0]["ticker"], "EQIX")
            self.assertEqual(len(doc["insurerStatutoryWindows"]), 2)
            self.assertEqual(doc["insurerStatutoryWindows"][0]["expectedDate"], "2027-03-01")

        # Audited files untouched byte-for-byte
        self.assertEqual((DATA_DIR / "bdc_private_credit.json").read_text(encoding="utf-8"), bdc_before)
        self.assertEqual((DATA_DIR / "dc_loans_comps.json").read_text(encoding="utf-8"), comps_before)

    def test_extract_cik_parses_edgar_urls(self) -> None:
        self.assertEqual(extract_cik({"sourceUrl": "https://www.sec.gov/Archives/edgar/data/1101239/0001/doc.htm"}), "0001101239")
        self.assertEqual(extract_cik({"cik": "1769628"}), "0001769628")

    def test_scaffold_research_note_creates_note01_compliant_workspace(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            created = scaffold_note(PRESETS["dominion-gs5"], Path(td) / "note02", today_iso="2027-01-02")
            self.assertTrue(created["packet"].exists())
            self.assertTrue(created["parity"].exists())
            self.assertTrue(created["html"].exists())
            html_txt = created["html"].read_text(encoding="utf-8")
            self.assertIn("report-tldr", html_txt)
            self.assertIn("initReportLightbox", html_txt)
            self.assertIn("attachSharePopover", html_txt)
            self.assertIn("verification_harness_explainer.md", html_txt)
            self.assertIn("Footnotes", html_txt)


if __name__ == "__main__":
    unittest.main()
