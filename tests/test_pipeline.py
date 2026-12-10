"""Unit tests for Compute & Power RegWatch collectors, AI processor, validator, and RSS builder."""

from __future__ import annotations

import copy
import json
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

from scripts.ai_processor import _extract_json_object, analyze_candidate
from scripts.build_feeds import generate_all
from scripts.collectors import RawCandidate, parse_rss_or_atom, pre_score_candidate
from scripts.collectors.federal_register import parse_federal_register_payload
from scripts.collectors.regulations_gov import parse_regulations_gov_payload
from scripts.run_pipeline import run_pipeline
from scripts.validate import validate_data_dir

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"


class TestCollectors(unittest.TestCase):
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
        self.assertEqual(items[0].docket_hint, "CFTC-2026-1850")
        self.assertEqual(items[0].url, "https://www.federalregister.gov/d/2026-17163")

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
        self.assertEqual(items[0].url, "https://www.regulations.gov/document/CFTC-2026-1850-0001")
        self.assertEqual(items[0].comment_deadline, "2026-10-20")

    def test_rss_and_atom_parser(self) -> None:
        rss_xml = """<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>CFTC</title>
          <item>
            <title>CFTC Announces Compute Derivatives Roundtable</title>
            <link>https://www.cftc.gov/PressRoom/PressReleases/9999-26</link>
            <pubDate>Thu, 10 Dec 2026 14:00:00 GMT</pubDate>
            <description><![CDATA[<p>Examining GPU futures benchmarks.</p>]]></description>
          </item>
        </channel></rss>"""
        parsed = parse_rss_or_atom(rss_xml)
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0]["published_date"], "2026-12-10")
        self.assertEqual(parsed[0]["description"], "Examining GPU futures benchmarks.")

    def test_keyword_pre_scorer_inclusions_and_exclusions(self) -> None:
        sources_cfg = json.loads((DATA_DIR / "sources.json").read_text(encoding="utf-8"))
        kw = sources_cfg["keywords"]

        relevant = RawCandidate(
            source_id="t1",
            title="FERC Order on PJM Data Center Co-Location and GPU Compute Load",
            url="https://elibrary.ferc.gov/example",
            published_date="2026-12-09",
            agency="FERC",
            jurisdiction="Federal (US)",
            raw_text="Behind-the-meter co-location tariff for large load data center compute clusters.",
            source_name="FERC",
        )
        keep, score, hits = pre_score_candidate(relevant, kw)
        self.assertTrue(keep)
        self.assertGreaterEqual(score, 70)
        self.assertIn("co-location", hits)

        excluded = RawCandidate(
            source_id="t2",
            title="Hydroelectric License Recreation Plan Amendment",
            url="https://elibrary.ferc.gov/hydro",
            published_date="2026-12-09",
            agency="FERC",
            jurisdiction="Federal (US)",
            raw_text="Routine fishway and hydroelectric license compliance.",
            source_name="FERC",
        )
        keep_ex, score_ex, _ = pre_score_candidate(excluded, kw)
        self.assertFalse(keep_ex)
        self.assertEqual(score_ex, 0)


class TestAiProcessorAndValidator(unittest.TestCase):
    def test_extract_json_handles_fences(self) -> None:
        raw = '```json\n{"relevanceScore": 91, "sector": "compute"}\n```'
        parsed = _extract_json_object(raw)
        self.assertEqual(parsed["relevanceScore"], 91)

    def test_mock_analyzer_grounds_and_matches_docket(self) -> None:
        dockets = json.loads((DATA_DIR / "dockets.json").read_text(encoding="utf-8"))["dockets"]
        cand = RawCandidate(
            source_id="m1",
            title="CFTC Follow-Up on Compute Futures Benchmarks",
            url="https://www.cftc.gov/example",
            published_date="2026-12-10",
            agency="CFTC",
            jurisdiction="Federal (US)",
            raw_text="Update referencing compute-futures and benchmarks.",
            source_name="CFTC",
            hint_sector="compute",
            comment_deadline="2027-01-15",
        )
        out = analyze_candidate(cand, dockets, mock_llm=True)
        self.assertGreaterEqual(out["relevanceScore"], 65)
        self.assertEqual(out["matchedDocketId"], "cftc-2026-compute-derivatives-rfc")
        self.assertEqual(len(out["extractedDeadlines"]), 1)
        self.assertEqual(out["extractedDeadlines"][0]["date"], "2027-01-15")

    def test_seed_data_passes_validation(self) -> None:
        self.assertEqual(validate_data_dir(DATA_DIR), [])

    def test_validator_catches_dangling_docket_and_bad_url(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            for fname in ("dockets.json", "events.json", "deadlines.json", "matrix.json", "sources.json", "state.json"):
                (tdir / fname).write_text((DATA_DIR / fname).read_text(encoding="utf-8"), encoding="utf-8")

            events_doc = json.loads((tdir / "events.json").read_text(encoding="utf-8"))
            bad_ev = copy.deepcopy(events_doc["events"][0])
            bad_ev["id"] = "evt-bad-test"
            bad_ev["docketId"] = "nonexistent-docket"
            bad_ev["sourceUrl"] = "http://insecure.example.com"
            events_doc["events"].append(bad_ev)
            (tdir / "events.json").write_text(json.dumps(events_doc), encoding="utf-8")

            errors = validate_data_dir(tdir)
            self.assertTrue(any("dangling docketId" in e for e in errors))
            self.assertTrue(any("https://" in e for e in errors))

    def test_rss_builder_and_offline_pipeline_dry_run(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            feeds_dir = tdir / "feeds"
            for fname in ("dockets.json", "events.json", "deadlines.json", "matrix.json", "sources.json", "state.json"):
                (tdir / fname).write_text((DATA_DIR / fname).read_text(encoding="utf-8"), encoding="utf-8")

            meta = generate_all(data_dir=tdir, feeds_dir=feeds_dir)
            self.assertGreater(meta["counts"]["events"], 0)
            for feed_name in ("all.xml", "compute.xml", "power.xml"):
                xml_path = feeds_dir / feed_name
                self.assertTrue(xml_path.exists())
                root = ET.fromstring(xml_path.read_text(encoding="utf-8"))
                self.assertEqual(root.tag, "rss")

            summary = run_pipeline(since_days=7, dry_run=True, mock_llm=True, skip_network=True, data_dir=tdir)
            self.assertEqual(summary["rawCount"], 1)
            self.assertEqual(len(summary["addedEvents"]), 1)


if __name__ == "__main__":
    unittest.main()
