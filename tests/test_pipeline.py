"""Comprehensive P1-12 unit test suite for Compute & Power RegWatch."""

from __future__ import annotations

import copy
import json
import tempfile
import unittest
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from scripts.ai_processor import MalformedLLMOutputError, _extract_json_object, normalize_llm_output
from scripts.build_digest import build_weekly_digest
from scripts.build_feeds import build_ics_calendar, fold_ics_line, generate_all
from scripts.collectors import RawCandidate, normalize_date, parse_rss_or_atom, pre_score_candidate
from scripts.collectors.federal_register import parse_federal_register_payload
from scripts.collectors.regulations_gov import parse_regulations_gov_payload
from scripts.collectors.rss_and_web import parse_ercot_list_html, parse_ferc_news_html
from scripts.run_pipeline import _prune_seen_map, run_pipeline
from scripts.schema_loader import date_appears_in_text, is_landing_page_url, load_schema, resolve_agency_from_url
from scripts.validate import validate_data_dir

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
FIXTURES_DIR = ROOT_DIR / "tests" / "fixtures"


def _copy_data_dir(dest: Path) -> None:
    for fname in (
        "schema.json",
        "agencies.json",
        "dockets.json",
        "events.json",
        "deadlines.json",
        "matrix.json",
        "sources.json",
        "state.json",
        "rejected.json",
    ):
        src = DATA_DIR / fname
        if src.exists():
            (dest / fname).write_text(src.read_text(encoding="utf-8"), encoding="utf-8")


class TestCollectorsAndFixtures(unittest.TestCase):
    def test_federal_register_parser(self) -> None:
        sample = {
            "results": [
                {
                    "document_number": "2026-17163",
                    "title": "Request for Comment on Listing of Compute Derivatives Contracts",
                    "abstract": "CFTC requests comment on GPU rental index futures.",
                    "action": "Request for comment.",
                    "type": "Notice",
                    "publication_date": "2026-08-21",
                    "comments_close_on": "2026-10-20",
                    "html_url": "https://www.federalregister.gov/d/2026-17163",
                    "docket_ids": ["CFTC-2026-1850"],
                }
            ]
        }
        items = parse_federal_register_payload(sample, agency="CFTC", jurisdiction="Federal (US)", hint_sector="compute")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].published_date, "2026-08-21")
        self.assertEqual(items[0].comment_deadline, "2026-10-20")
        self.assertEqual(items[0].document_id, "FR Doc 2026-17163")

    def test_regulations_gov_parser(self) -> None:
        sample = {
            "data": [
                {
                    "id": "CFTC-2026-1850-0001",
                    "attributes": {
                        "title": "Compute Derivatives RFC",
                        "docketId": "CFTC-2026-1850",
                        "documentType": "Notice",
                        "postedDate": "2026-08-21T04:00:00Z",
                        "commentEndDate": "2026-10-20T23:59:59Z",
                    },
                }
            ]
        }
        items = parse_regulations_gov_payload(sample, agency="CFTC")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].comment_deadline, "2026-10-20")

    def test_ferc_news_html_fixture_extracts_dated_news_only(self) -> None:
        html = (FIXTURES_DIR / "ferc_news.html").read_text(encoding="utf-8")
        items = parse_ferc_news_html(html)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].published_date, "2026-12-08")
        self.assertIn("/news-events/news/ferc-issues-large-load-co-location-order", items[0].url)

    def test_ercot_list_html_fixture_extracts_dated_a2_only(self) -> None:
        html = (FIXTURES_DIR / "ercot_list.html").read_text(encoding="utf-8")
        items = parse_ercot_list_html(html)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].published_date, "2026-12-05")
        self.assertIn("A2=", items[0].url)

    def test_normalize_date_never_defaults_to_today(self) -> None:
        self.assertEqual(normalize_date("not-a-date"), "")
        self.assertEqual(normalize_date("2027-02-30"), "")
        self.assertEqual(normalize_date("Jan. 8, 2027"), "2027-01-08")

    def test_word_boundary_and_self_agency_filter(self) -> None:
        kw = json.loads((DATA_DIR / "sources.json").read_text(encoding="utf-8"))["keywords"]
        # "computed" must NOT match "compute"
        false_pos = RawCandidate(
            source_id="wb1",
            title="Routine Computed Average Rate Filing",
            url="https://www.ferc.gov/example-computed",
            published_date="2026-12-09",
            agency="FERC",
            jurisdiction="Federal (US)",
            raw_text="Annual computed transmission revenue rate adjustment for local distribution.",
            source_name="FERC",
        )
        keep, _score, _hits = pre_score_candidate(false_pos, kw)
        self.assertFalse(keep)

        # Agency's own name ("ERCOT") alone must NOT pass without a topical keyword
        self_only = RawCandidate(
            source_id="wb2",
            title="ERCOT Board Administrative Meeting Minutes",
            url="https://www.ercot.com/news/release/2026-12-09-board",
            published_date="2026-12-09",
            agency="ERCOT",
            jurisdiction="Texas / ERCOT",
            raw_text="ERCOT routine administrative notice.",
            source_name="ERCOT",
        )
        keep_self, _, _ = pre_score_candidate(self_only, kw)
        self.assertFalse(keep_self)

    def test_secondary_news_agency_domain_resolution(self) -> None:
        schema = load_schema()
        self.assertEqual(resolve_agency_from_url("https://news.google.com/rss/articles/xyz", schema), "Other")
        self.assertEqual(resolve_agency_from_url("https://www.cftc.gov/PressRoom/PressReleases/9999-26", schema), "CFTC")


class TestMalformedLLMAndGrounding(unittest.TestCase):
    def setUp(self) -> None:
        self.schema = load_schema()
        self.dockets = json.loads((DATA_DIR / "dockets.json").read_text(encoding="utf-8"))["dockets"]
        self.cand = RawCandidate(
            source_id="c1",
            title="CFTC Review of Compute Futures Extension",
            url="https://www.cftc.gov/filings/documents/2026/example.pdf",
            published_date="2026-12-09",
            agency="CFTC",
            jurisdiction="Federal (US)",
            raw_text="NYMEX agreed to extend review to January 8, 2027 for GPU rental index futures.",
            source_name="CFTC Filings",
            hint_sector="compute",
        )

    def test_malformed_llm_cases(self) -> None:
        # Bare strings for keyTakeaways & tags are wrapped as 1-element lists, not split into chars
        out = normalize_llm_output(
            {
                "relevanceScore": "88.6",
                "summary": "This is a properly detailed summary exceeding forty characters for validation.",
                "whyItMatters": "This explains clearly why the regulatory action matters for compute markets.",
                "keyTakeaways": "Single string takeaway",
                "tags": "compute-futures",
                "crossMarket": "false",
                "agency": "UNKNOWN_AGENCY",
                "extractedDeadlines": ["not-an-object", {"date": "2027-01-08", "title": "Review ends"}],
            },
            self.cand,
            self.dockets,
            self.schema,
        )
        self.assertEqual(out["relevanceScore"], 89)
        self.assertEqual(out["keyTakeaways"], ["Single string takeaway"])
        self.assertEqual(out["tags"], ["compute-futures"])
        self.assertFalse(out["crossMarket"])
        # Unknown agency becomes Other + needs_review (never FERC)
        self.assertEqual(out["agency"], "Other")
        self.assertEqual(out["reviewStatus"], "needs_review")
        self.assertEqual(len(out["extractedDeadlines"]), 1)

        # Non-numeric relevanceScore -> score 0 and droppedReason
        bad_score = normalize_llm_output({"relevanceScore": "high"}, self.cand, self.dockets, self.schema)
        self.assertEqual(bad_score["relevanceScore"], 0)
        self.assertIn("droppedReason", bad_score)

        # Missing or short summary / whyItMatters raises MalformedLLMOutputError
        with self.assertRaises(MalformedLLMOutputError):
            normalize_llm_output(
                {"relevanceScore": 90, "summary": "Too short", "whyItMatters": "Valid length explanation exceeding forty characters easily."},
                self.cand,
                self.dockets,
                self.schema,
            )

    def test_deadline_date_grounding_in_source_text(self) -> None:
        self.assertTrue(date_appears_in_text("2027-01-08", "Review extended through January 8, 2027."))
        self.assertTrue(date_appears_in_text("2027-01-08", "Deadline: Jan. 8, 2027."))
        self.assertTrue(date_appears_in_text("2027-01-08", "Filed 1/8/2027."))
        self.assertTrue(date_appears_in_text("2027-01-08", "ISO date 2027-01-08."))
        self.assertFalse(date_appears_in_text("2027-02-15", "Review extended through January 8, 2027."))


class TestValidationPipelineAndOutputs(unittest.TestCase):
    def test_seed_data_passes_strict_validation_and_has_no_fabricated_deadlines(self) -> None:
        errors, _warnings = validate_data_dir(DATA_DIR, strict=True)
        self.assertEqual(errors, [])

        dl_text = (DATA_DIR / "deadlines.json").read_text(encoding="utf-8")
        for forbidden in ("Dec 31, 2026", "2026-12-31", "2027-01-31", "2027-02-15", "2027-03-01"):
            self.assertNotIn(forbidden, dl_text)

        # Every seed docket, event, deadline, matrix row starts as needs_review
        for fname, key in (
            ("dockets.json", "dockets"),
            ("events.json", "events"),
            ("deadlines.json", "deadlines"),
        ):
            for rec in json.loads((DATA_DIR / fname).read_text(encoding="utf-8"))[key]:
                self.assertEqual(rec["reviewStatus"], "needs_review")

    def test_validator_strict_landing_page_and_impossible_date(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)
            dockets_doc = json.loads((tdir / "dockets.json").read_text(encoding="utf-8"))
            # Flip VA GS-5 (which has /pages/Case-Information) to verified -> strict must FAIL
            for d in dockets_doc["dockets"]:
                if d["id"] == "va-scc-pur-2025-00058-dominion-gs5":
                    d["reviewStatus"] = "verified"
                    d["firstSeen"] = "2027-02-30"  # impossible calendar date
            (tdir / "dockets.json").write_text(json.dumps(dockets_doc), encoding="utf-8")

            errors, _ = validate_data_dir(tdir, strict=True)
            self.assertTrue(any("landing page" in e for e in errors))
            self.assertTrue(any("firstSeen" in e for e in errors))

    def test_mock_without_dry_run_refused(self) -> None:
        with self.assertRaises(RuntimeError):
            run_pipeline(dry_run=False, mock_llm=True, skip_network=True)

    def test_seen_list_age_pruning(self) -> None:
        now = datetime(2026, 12, 10, tzinfo=timezone.utc)
        pruned = _prune_seen_map(
            {"https://old.example.com/a": "2025-01-01", "https://new.example.com/b": "2026-11-01"},
            now,
            retention_days=365,
        )
        self.assertNotIn("https://old.example.com/a", pruned)
        self.assertIn("https://new.example.com/b", pruned)

    def test_poison_pill_quarantine_and_two_run_idempotency(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)

            bad_cand = RawCandidate(
                source_id="poison-1",
                title="CFTC Compute Futures Insecure HTTP Notice",
                url="http://insecure.example.com/compute-futures",
                published_date="2026-12-10",
                agency="CFTC",
                jurisdiction="Federal (US)",
                raw_text="Notice on compute futures benchmarks and Silicon Data.",
                source_name="Test",
                hint_sector="compute",
            )
            good_cand = RawCandidate(
                source_id="good-1",
                title="CFTC Supplemental Notice on Compute Futures Surveillance",
                url="https://www.cftc.gov/filings/documents/2026/test-compute-surveillance.pdf",
                published_date="2026-12-10",
                agency="CFTC",
                jurisdiction="Federal (US)",
                raw_text="Supplemental notice covering compute futures surveillance and benchmark review through January 20, 2027.",
                source_name="CFTC Filings",
                hint_sector="compute",
                comment_deadline="2027-01-20",
            )

            res1 = run_pipeline(
                dry_run=False,
                mock_llm=True,
                data_dir=tdir,
                injected_candidates=[bad_cand, good_cand],
                llm_delay_seconds=0,
            )
            self.assertEqual(len(res1["quarantined"]), 1)
            self.assertEqual(len(res1["addedEvents"]), 1)
            self.assertEqual(len(res1["addedDeadlines"]), 1)
            rejected = json.loads((tdir / "rejected.json").read_text(encoding="utf-8"))["rejected"]
            self.assertTrue(any("insecure.example.com" in r["url"] for r in rejected))

            # Second run with identical inputs adds nothing (idempotent)
            snap_events = (tdir / "events.json").read_text(encoding="utf-8")
            res2 = run_pipeline(
                dry_run=False,
                mock_llm=True,
                data_dir=tdir,
                injected_candidates=[bad_cand, good_cand],
                llm_delay_seconds=0,
            )
            self.assertEqual(len(res2["addedEvents"]), 0)
            self.assertFalse(res2["contentChanged"])
            self.assertEqual((tdir / "events.json").read_text(encoding="utf-8"), snap_events)

    def test_feeds_distinct_and_ics_rfc5545_compliance_and_digest(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            feeds_dir = tdir / "feeds"
            _copy_data_dir(tdir)
            generate_all(data_dir=tdir, feeds_dir=feeds_dir)

            counts = {}
            for name in ("all.xml", "compute.xml", "power.xml", "bridge.xml"):
                root = ET.fromstring((feeds_dir / name).read_text(encoding="utf-8"))
                self.assertEqual(root.tag, "rss")
                counts[name] = len(root.findall(".//item"))

            self.assertGreater(counts["all.xml"], counts["compute.xml"])
            self.assertGreater(counts["all.xml"], counts["power.xml"])
            self.assertNotEqual(counts["compute.xml"], counts["power.xml"])
            self.assertNotEqual(counts["bridge.xml"], counts["all.xml"])

            # Verify RFC 5545 ICS folding (<=75 octets) and CRLF endings
            ics_bytes = (feeds_dir / "deadlines.ics").read_bytes()
            self.assertTrue(ics_bytes.endswith(b"\r\n"))
            self.assertNotIn(b"\n", ics_bytes.replace(b"\r\n", b""))
            for raw_line in ics_bytes.split(b"\r\n")[:-1]:
                self.assertLessEqual(len(raw_line), 75, f"ICS line exceeds 75 octets: {raw_line!r}")

            # Verify weekly digest builder keeps blank credit line
            digest_path = build_weekly_digest(data_dir=tdir, out_dir=tdir / "digests")
            self.assertTrue(digest_path.exists())
            self.assertIn("Weekly Digest Draft", digest_path.read_text(encoding="utf-8"))

    def test_ungrounded_llm_deadline_is_discarded_in_pipeline(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)
            cand = RawCandidate(
                source_id="dl-test-1",
                title="CFTC Compute Futures Hearing Notice",
                url="https://www.cftc.gov/filings/documents/2026/hearing-notice.pdf",
                published_date="2026-12-10",
                agency="CFTC",
                jurisdiction="Federal (US)",
                raw_text="The Commission will hold a compute futures roundtable on January 15, 2027.",
                source_name="CFTC Filings",
                hint_sector="compute",
            )
            fake_analysis = {
                "relevanceScore": 92,
                "rationale": "Direct CFTC compute futures notice.",
                "sector": "compute",
                "crossMarket": False,
                "agency": "CFTC",
                "eventType": "Notice",
                "impact": "high",
                "summary": "The CFTC scheduled a compute futures roundtable for January 15, 2027 covering benchmarks.",
                "keyTakeaways": ["Roundtable scheduled for Jan 15, 2027."],
                "whyItMatters": "Provides direct regulatory visibility on compute futures listing standards.",
                "matchedDocketId": "cftc-2026-compute-derivatives-rfc",
                "reviewStatus": "ai_generated",
                "tags": ["compute-futures"],
                "extractedDeadlines": [
                    {"title": "Roundtable Date", "date": "2027-01-15", "dateCertainty": "hard", "deadlineType": "Hearing", "notes": "In source."},
                    {"title": "Hallucinated Effective Date", "date": "2027-04-01", "dateCertainty": "hard", "deadlineType": "Effective Date", "notes": "Not in source."},
                ],
            }
            with patch("scripts.run_pipeline.analyze_candidate", return_value=fake_analysis):
                res = run_pipeline(dry_run=False, mock_llm=False, data_dir=tdir, injected_candidates=[cand], llm_delay_seconds=0)
            self.assertEqual(len(res["addedDeadlines"]), 1)
            self.assertEqual(res["addedDeadlines"][0]["date"], "2027-01-15")
            self.assertEqual(len(res["discardedDeadlines"]), 1)
            self.assertEqual(res["discardedDeadlines"][0]["date"], "2027-04-01")


if __name__ == "__main__":
    unittest.main()
