"""Comprehensive unit test suite for Compute & Power RegWatch (P1-12 + R0/R1/R2 regressions)."""

from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from scripts.ai_processor import LLMServiceError, MalformedLLMOutputError, normalize_llm_output
from scripts.build_digest import build_weekly_digest
from scripts.build_feeds import build_ics_calendar, generate_all
from scripts.collectors import RawCandidate, normalize_date, pre_score_candidate
from scripts.collectors.federal_register import (
    collect as collect_federal_register,
    extract_combined_notice_filings,
    parse_federal_register_payload,
)
from scripts.collectors.gov_uk import parse_gov_uk_payload
from scripts.collectors.regulations_gov import parse_regulations_gov_payload
from scripts.collectors.rss_and_web import (
    EmptyParseError,
    parse_cftc_dcm_products_html,
    parse_ercot_news_html,
    parse_ferc_news_html,
    parse_puct_news_html,
    parse_rss_candidates,
)
from scripts.run_pipeline import _prune_seen_map, run_pipeline
from scripts.schema_loader import date_appears_in_text, is_landing_page_url, is_primary_domain, load_schema, resolve_agency_from_url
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
        "status.json",
        "rejected.json",
        "changelog.json",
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

    def test_ferc_news_drupal_and_unclosed_li_fixture(self) -> None:
        html = (FIXTURES_DIR / "ferc_news.html").read_text(encoding="utf-8")
        items = parse_ferc_news_html(html)
        self.assertEqual(len(items), 2)
        by_url = {i.url: i for i in items}
        # Prefers "Posted: December 8, 2026" over future comment date "January 25, 2027"
        self.assertEqual(by_url["https://www.ferc.gov/news-events/news/ferc-issues-large-load-co-location-order"].published_date, "2026-12-08")
        # Handles unclosed <li> tags and skips undated item
        self.assertEqual(by_url["https://www.ferc.gov/news-events/news/ferc-six-rto-order-update"].published_date, "2026-12-06")

    def test_empty_parse_raises_failure(self) -> None:
        with self.assertRaises(EmptyParseError):
            parse_ferc_news_html("<html><body><div>No news items here</div></body></html>")

    def test_cftc_dcm_ercot_and_puct_parsers(self) -> None:
        cftc_html = """
        <table><tbody><tr>
          <td>NYMEX</td><td>Silicon Data H100 GPU Rental Index Futures</td><td>Futures</td>
          <td>Pending Review</td><td>12/10/2026</td><td>Financial</td><td>Compute</td><td></td>
          <td><a href="/IndustryOversight/IndustryFilings/TradingOrganizationProducts/69822">1</a></td>
        </tr></tbody></table>
        """
        cftc_items = parse_cftc_dcm_products_html(cftc_html)
        self.assertEqual(len(cftc_items), 1)
        self.assertEqual(cftc_items[0].published_date, "2026-12-10")
        self.assertIn("NYMEX", cftc_items[0].title)
        self.assertTrue(cftc_items[0].url.endswith("/69822"))

        ercot_html = '<a href="/news/release/12102026-ercot-publishes-data">ERCOT Publishes Data Center Report</a>'
        ercot_items = parse_ercot_news_html(ercot_html)
        self.assertEqual(len(ercot_items), 1)
        self.assertEqual(ercot_items[0].published_date, "2026-12-10")
        self.assertEqual(ercot_items[0].agency, "ERCOT")

        puct_html = '<p><a href="https://ftp.puc.texas.gov/public/puct-info/news/2026/sample.pdf ">PUCT Large Load Update</a><br /><span>December 07, 2026 | Austin, Texas</span></p>'
        puct_items = parse_puct_news_html(puct_html)
        self.assertEqual(len(puct_items), 1)
        self.assertEqual(puct_items[0].published_date, "2026-12-07")
        self.assertEqual(puct_items[0].agency, "PUCT")

    def test_normalize_date_never_defaults_to_today(self) -> None:
        self.assertEqual(normalize_date("not-a-date"), "")
        self.assertEqual(normalize_date("2027-02-30"), "")
        self.assertEqual(normalize_date("Jan. 8, 2027"), "2027-01-08")

    def test_word_boundary_and_self_agency_filter(self) -> None:
        kw = json.loads((DATA_DIR / "sources.json").read_text(encoding="utf-8"))["keywords"]
        false_pos = RawCandidate(
            source_id="wb1",
            title="Routine Computed Average Rate Filing",
            url="https://www.ferc.gov/example-computed",
            published_date="2026-12-09",
            agency="FERC",
            jurisdiction="Federal (US)",
            raw_text="Annual computed transmission revenue rate adjustment.",
            source_name="FERC",
        )
        keep, _, _ = pre_score_candidate(false_pos, kw)
        self.assertFalse(keep)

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

    def test_primary_domain_and_ercot_landing_page_without_www(self) -> None:
        schema = load_schema()
        self.assertTrue(is_primary_domain("https://www.cftc.gov/filings/ptc/ptc08202618957.pdf", schema))
        self.assertFalse(is_primary_domain("https://www.willkie.com/publications/2026/07/example", schema))
        self.assertTrue(is_landing_page_url("https://ercot.com/committees/tac/llwg", schema))
        self.assertEqual(resolve_agency_from_url("https://news.google.com/rss/articles/xyz", schema), "Other")

    def test_ferc_combined_notice_extraction_and_filter(self) -> None:
        kw = json.loads((DATA_DIR / "sources.json").read_text(encoding="utf-8"))["keywords"]
        body_html = """
        <p id="p-10">Take notice that the Commission received the following filings:</p>
        <p id="p-11"><em>Docket Numbers:</em> ER27-100-000.</p>
        <p id="p-12"><em>Applicants:</em> Routine Utility Co.</p>
        <p id="p-13"><em>Description:</em> Routine annual transmission rate update.</p>
        <p id="p-14"><em>Filed Date:</em> 11/17/26.</p>
        <p id="p-15"><em>Accession Number:</em> 20261117-5001.</p>
        <p id="p-16"><em>Comment Date:</em> 5 p.m. ET 12/8/26.</p>
        <p id="p-166">Take notice that the Commission received the following Electric Reliability Filings:</p>
        <p id="p-167"><em>Docket Numbers:</em> RD27-3-000.</p>
        <p id="p-168"><em>Applicants:</em> North American Electric Reliability Corporation.</p>
        <p id="p-169"><em>Description:</em> Petition of the North American Electric Reliability Corporation for Approval of Reliability Standards to Support the Integration of Computational Load and Request for Expedited Action.</p>
        <p id="p-170"><em>Filed Date:</em> 11/17/26.</p>
        <p id="p-171"><em>Accession Number:</em> 20261117-5143.</p>
        <p id="p-172"><em>Comment Date:</em> 5 p.m. ET 12/17/26.</p>
        <p id="p-173"><em>Docket Numbers:</em> TS26-9-000.</p>
        <p id="p-174"><em>Applicants:</em> Gulf Shore Energy Partners, LP.</p>
        """
        blocks = extract_combined_notice_filings(body_html)
        self.assertEqual(len(blocks), 1)
        self.assertEqual(blocks[0]["dockets"], "RD27-3-000")
        self.assertEqual(blocks[0]["comment_deadline"], "2026-12-17")
        self.assertEqual(blocks[0]["accession"], "20261117-5143")

        payload = {
            "results": [
                {
                    "document_number": "2026-23672",
                    "title": "Combined Notice of Filings #1",
                    "type": "Notice",
                    "publication_date": "2026-11-20",
                    "html_url": "https://www.federalregister.gov/documents/2026/11/20/2026-23672/combined-notice-of-filings-1",
                    "body_html_url": "https://www.federalregister.gov/documents/full_text/html/2026/11/20/2026-23672.html",
                }
            ]
        }
        items = parse_federal_register_payload(
            payload,
            agency="FERC",
            jurisdiction="Federal (US)",
            hint_sector="power",
            body_fetcher=lambda _u: body_html,
        )
        self.assertEqual(len(items), 1)
        self.assertIn("RD27-3-000", items[0].title)
        self.assertEqual(items[0].comment_deadline, "2026-12-17")
        self.assertTrue(items[0].extra.get("matched_combined_notice"))
        self.assertTrue(date_appears_in_text("2026-12-17", items[0].raw_text))

        keep, score, _hits = pre_score_candidate(items[0], kw)
        self.assertTrue(keep)
        self.assertGreaterEqual(score, 50)

        # Routine un-matched Combined Notice must still be excluded
        unmatched_items = parse_federal_register_payload(
            payload,
            agency="FERC",
            jurisdiction="Federal (US)",
            hint_sector="power",
            body_fetcher=lambda _u: "<p><em>Docket Numbers:</em> ER27-100-000.</p><p><em>Description:</em> Routine rate update.</p>",
        )
        self.assertEqual(unmatched_items, [])

        generic_combined = RawCandidate(
            source_id="fr:generic",
            title="Combined Notice of Filings #1",
            url="https://www.federalregister.gov/d/2026-99999",
            published_date="2026-12-10",
            agency="FERC",
            jurisdiction="Federal (US)",
            raw_text="Combined Notice of Filings #1 data center",
            source_name="Federal Register",
        )
        keep_gen, _, reasons_gen = pre_score_candidate(generic_combined, kw)
        self.assertFalse(keep_gen)
        self.assertEqual(reasons_gen, ["excluded:combined notice of filings"])

        # Federal Register API conditions[term] uses '|' for boolean OR (literal 'OR' breaks search)
        sources_doc = json.loads((DATA_DIR / "sources.json").read_text(encoding="utf-8"))
        for col in sources_doc.get("collectors", []):
            if col.get("type") == "federal_register" and col.get("searchTerm"):
                self.assertNotIn(" OR ", col["searchTerm"], f"{col['id']} must use '|' not 'OR' for Federal Register API")

    def test_pjm_nov_dec_blind_combined_notice_replay(self) -> None:
        """5-stage blind historical replay (Nov 15 state):
        (1) Collector retrieval via federal_register.collect() query URL,
        (2) Blind parsing & pre-score retention with ER27-520/522/531 stripped,
        (3) End-to-end run_pipeline() classification & publication in an isolated Nov 15 copy,
        (4) Proceeding linkage (ER27-531 -> EL26-67),
        (5) Downstream deadline extraction (2027-01-15, 2026-12-28) & stale-status reconsideration flag."""
        sources_doc = json.loads((DATA_DIR / "sources.json").read_text(encoding="utf-8"))
        blind_kw = copy.deepcopy(sources_doc["keywords"])
        blind_kw["power"] = [k for k in blind_kw["power"] if k.lower() not in ("er27-520", "er27-522", "er27-531")]

        fr_ferc = next(c for c in sources_doc["collectors"] if c["id"] == "federal-register-ferc")
        self.assertIn('"large loads"', fr_ferc["searchTerm"].lower())
        self.assertIn('"co-located"', fr_ferc["searchTerm"].lower())

        bodies = {
            "https://fr.test/2026-23607.html": """
                <p id="p-214"><em>Docket Numbers:</em> ER27-520-000.</p>
                <p id="p-215"><em>Applicants:</em> PECO Energy Company.<span class="printed-page-inline unprinted-element"> ( printed page 74552) </span></p>
                <p id="p-216"><em>Description:</em> § 205(d) Rate Filing: PJM TOs Tariff Revisions for Service to Co-Located Loads and Large Loads to be effective 3/16/2027.</p>
                <p id="p-217"><em>Filed Date:</em> 11/16/26.</p>
                <p id="p-218"><em>Accession Number:</em> 20261116-5300.</p>
                <p id="p-219"><em>Comment Date:</em> 5 p.m. ET 12/7/26.</p>
            """,
            "https://fr.test/2026-23765.html": """
                <p id="p-45"><em>Docket Numbers:</em> ER27-522-000.</p>
                <p id="p-46"><em>Applicants:</em> PJM Interconnection, L.L.C.</p>
                <p id="p-47"><em>Description:</em> 205(d) Rate Filing: Operational Requirements for Large Computational Load and Annual Reporting to be effective 1/16/2027.</p>
                <p id="p-48"><em>Filed Date:</em> 11/16/26.</p>
                <p id="p-49"><em>Accession Number:</em> 20261116-5309.</p>
                <p id="p-50"><em>Comment Date:</em> 5 p.m. ET 12/7/26.</p>
                <p id="p-87"><em>Docket Numbers:</em> ER27-531-000.</p>
                <p id="p-88"><em>Applicants:</em> PJM Interconnection, L.L.C.</p>
                <p id="p-89"><em>Description:</em> 205(d) Rate Filing: Proposed Tariff Revisions for Large Loads and Compliance with EL26-67 to be effective 3/16/2027.</p>
                <p id="p-90"><em>Filed Date:</em> 11/16/26.</p>
                <p id="p-91"><em>Accession Number:</em> 20261116-5340.</p>
                <p id="p-92"><em>Comment Date:</em> 5 p.m. ET 1/15/27.</p>
            """,
            "https://fr.test/2026-24951.html": """
                <p id="p-46"><em>Docket Numbers:</em> ER27-520-001.</p>
                <p id="p-47"><em>Applicants:</em> PECO Energy Company.</p>
                <p id="p-48"><em>Description:</em> Tariff Amendment: PJM TOs Amendment to Revisions for Service to Co-Located Loads and Large Loads to be effective 12/31/9998.</p>
                <p id="p-49"><em>Filed Date:</em> 12/4/26.</p>
                <p id="p-50"><em>Accession Number:</em> 20261204-5136.</p>
                <p id="p-51"><em>Comment Date:</em> 5 p.m. ET 12/28/26.</p>
            """,
        }
        payload = {
            "results": [
                {
                    "document_number": "2026-23607",
                    "title": "Combined Notice of Filings #1",
                    "type": "Notice",
                    "publication_date": "2026-11-19",
                    "html_url": "https://www.federalregister.gov/d/2026-23607",
                    "body_html_url": "https://fr.test/2026-23607.html",
                },
                {
                    "document_number": "2026-23765",
                    "title": "Combined Notice of Filings #1",
                    "type": "Notice",
                    "publication_date": "2026-11-23",
                    "html_url": "https://www.federalregister.gov/d/2026-23765",
                    "body_html_url": "https://fr.test/2026-23765.html",
                },
                {
                    "document_number": "2026-24951",
                    "title": "Combined Notice Of Filings #1",
                    "type": "Notice",
                    "publication_date": "2026-12-09",
                    "html_url": "https://www.federalregister.gov/d/2026-24951",
                    "body_html_url": "https://fr.test/2026-24951.html",
                },
            ]
        }

        # Stage 1: Collector retrieval through production federal_register.collect()
        captured_urls: list[str] = []

        def fake_get_json(url: str) -> dict:
            captured_urls.append(url)
            return payload

        with patch("scripts.collectors.federal_register.http_get_json", side_effect=fake_get_json), patch(
            "scripts.collectors.federal_register.http_get_text", side_effect=lambda u: bodies[u]
        ):
            items = collect_federal_register(fr_ferc, since_days=30)

        self.assertEqual(len(captured_urls), 1)
        self.assertIn("fields%5B%5D=body_html_url", captured_urls[0])
        self.assertIn("large+loads", captured_urls[0].lower())
        self.assertIn("co-located", captured_urls[0].lower())

        # Stage 2: Blind parsing & pre-score retention
        by_docket = {i.docket_hint: i for i in items}
        self.assertEqual(set(by_docket.keys()), {"ER27-520-000", "ER27-522-000", "ER27-531-000", "ER27-520-001"})
        self.assertEqual(by_docket["ER27-531-000"].comment_deadline, "2027-01-15")
        self.assertEqual(by_docket["ER27-520-001"].comment_deadline, "2026-12-28")
        self.assertNotIn("printed page", by_docket["ER27-520-000"].raw_text)
        for dnum, cand in by_docket.items():
            self.assertEqual(cand.evidence_depth, "extracted_passage")
            keep, score, _hits = pre_score_candidate(cand, blind_kw)
            self.assertTrue(keep, f"{dnum} dropped by blind pre_score_candidate (score={score})")

        # Stages 3-5: Reconstruct Nov 15 state in temp copy & run full pipeline end-to-end
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)
            post_nov15_dockets = {
                "ferc-er27-531-pjm-fast-energization",
                "ferc-er27-522-pjm-clo-operations",
                "ferc-er27-520-pjm-tos-cost-allocation",
            }
            dockets_doc = json.loads((tdir / "dockets.json").read_text(encoding="utf-8"))
            dockets_doc["dockets"] = [d for d in dockets_doc["dockets"] if d["id"] not in post_nov15_dockets]
            for d in dockets_doc["dockets"]:
                if "relatedDockets" in d:
                    d["relatedDockets"] = [r for r in d["relatedDockets"] if r not in post_nov15_dockets]
                if d["id"] == "ferc-el26-67-six-rto-large-load-show-cause":
                    d["status"] = "Responses pending (PJM answers due 2026-12-16)"
            (tdir / "dockets.json").write_text(json.dumps(dockets_doc), encoding="utf-8")

            events_doc = json.loads((tdir / "events.json").read_text(encoding="utf-8"))
            events_doc["events"] = [e for e in events_doc["events"] if e.get("docketId") not in post_nov15_dockets]
            (tdir / "events.json").write_text(json.dumps(events_doc), encoding="utf-8")

            deadlines_doc = json.loads((tdir / "deadlines.json").read_text(encoding="utf-8"))
            deadlines_doc["deadlines"] = [dl for dl in deadlines_doc["deadlines"] if dl.get("docketId") not in post_nov15_dockets]
            (tdir / "deadlines.json").write_text(json.dumps(deadlines_doc), encoding="utf-8")

            matrix_doc = json.loads((tdir / "matrix.json").read_text(encoding="utf-8"))
            matrix_doc["exposureMatrix"] = [r for r in matrix_doc["exposureMatrix"] if r.get("docketId") not in post_nov15_dockets]
            for r in matrix_doc["powerTariffsMatrix"]:
                if r.get("docketId") in post_nov15_dockets:
                    r["docketId"] = "ferc-el26-67-six-rto-large-load-show-cause"
            (tdir / "matrix.json").write_text(json.dumps(matrix_doc), encoding="utf-8")

            src_copy = json.loads((tdir / "sources.json").read_text(encoding="utf-8"))
            src_copy["keywords"] = blind_kw
            (tdir / "sources.json").write_text(json.dumps(src_copy), encoding="utf-8")

            state_doc = json.loads((tdir / "state.json").read_text(encoding="utf-8"))
            for u in ("https://www.federalregister.gov/d/2026-23607", "https://www.federalregister.gov/d/2026-23765", "https://www.federalregister.gov/d/2026-24951"):
                state_doc["seenUrls"].pop(u, None)
            (tdir / "state.json").write_text(json.dumps(state_doc), encoding="utf-8")

            res = run_pipeline(
                dry_run=False,
                mock_llm=True,
                allow_mock_write_for_test=True,
                data_dir=tdir,
                injected_candidates=items,
                llm_delay_seconds=0,
            )

            # Stage 3: Published events (at least 3 distinct FR doc URLs / 4 blocks)
            self.assertEqual(len(res["addedEvents"]), 4)
            # Stage 4: ER27-531 linked to EL26-67 proceeding
            er531_ev = next(e for e in res["addedEvents"] if "ER27-531-000" in e["title"])
            self.assertEqual(er531_ev["docketId"], "ferc-el26-67-six-rto-large-load-show-cause")
            self.assertEqual(er531_ev["evidenceDepth"], "extracted_passage")
            # Stage 5: Downstream deadlines & stale-status reconsideration flag
            dl_dates = {dl["date"] for dl in res["addedDeadlines"]}
            self.assertIn("2027-01-15", dl_dates)
            self.assertIn("2026-12-28", dl_dates)
            flagged_dockets = {f["docketId"] for f in res["docketStatusFlags"]}
            self.assertIn("ferc-el26-67-six-rto-large-load-show-cause", flagged_dockets)

    def test_secondary_rss_labels_and_agency(self) -> None:
        today_rfc = datetime.now(timezone.utc).strftime("%a, %d %b %Y %H:%M:%S +0000")
        xml_text = f"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>RTO Insider</title>
        <item>
          <title>FERC weighs NERC computational load reliability standards for data centers</title>
          <link>//www.rtoinsider.com/153170-pjm-begins-auction/</link>
          <pubDate>{today_rfc}</pubDate>
          <description>Coverage of NERC filing RD27-3-000 at FERC.</description>
        </item>
        <item>
          <title>Sponsored Post</title>
          <link>https://www.canarymedia.com/articles/sponsored/test-ad</link>
          <pubDate>{today_rfc}</pubDate>
          <description>Sponsored content.</description>
        </item>
        </channel></rss>"""
        cfg = {
            "id": "rto-insider-rss",
            "url": "https://www.rtoinsider.com/feed/",
            "isSecondary": True,
            "agency": "Other",
            "jurisdiction": "US",
            "hintSector": "power",
            "sourceName": "RTO Insider (secondary)",
        }
        items = parse_rss_candidates(xml_text, cfg, since_days=7)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].url, "https://www.rtoinsider.com/153170-pjm-begins-auction/")
        self.assertTrue(items[0].is_secondary_news)
        self.assertEqual(items[0].document_type, "News Coverage")
        self.assertEqual(items[0].agency, "Other")
        self.assertEqual(items[0].source_name, "RTO Insider (secondary)")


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

    def test_malformed_llm_nan_and_agency_protection(self) -> None:
        out = normalize_llm_output(
            {
                "relevanceScore": "88.6",
                "summary": "This is a properly detailed summary exceeding forty characters for validation.",
                "whyItMatters": "This explains clearly why the regulatory action matters for compute markets.",
                "keyTakeaways": "Single string takeaway",
                "tags": "compute-futures",
                "crossMarket": "false",
                "agency": "FERC",  # Primary candidate is CFTC -> collector agency preserved (R1-5)!
                "extractedDeadlines": ["not-an-object", {"date": "2027-01-08", "title": "Review ends", "dateCertainty": "hard"}],
            },
            self.cand,
            self.dockets,
            self.schema,
        )
        self.assertEqual(out["relevanceScore"], 89)
        self.assertEqual(out["keyTakeaways"], ["Single string takeaway"])
        self.assertFalse(out["crossMarket"])
        self.assertEqual(out["agency"], "CFTC")
        # LLM deadlines capped at estimated (R1-4)
        self.assertEqual(out["extractedDeadlines"][0]["dateCertainty"], "estimated")

        # NaN / inf scores dropped (R0-2)
        for bad_val in ("NaN", "inf", "-inf", "high"):
            res = normalize_llm_output({"relevanceScore": bad_val}, self.cand, self.dockets, self.schema)
            self.assertEqual(res["relevanceScore"], 0)
            self.assertIn("droppedReason", res)

        # Short summary raises MalformedLLMOutputError
        with self.assertRaises(MalformedLLMOutputError):
            normalize_llm_output(
                {"relevanceScore": 90, "summary": "Short", "whyItMatters": "Valid length explanation exceeding forty characters easily."},
                self.cand,
                self.dockets,
                self.schema,
            )

    def test_bridge_mechanism_normalization_and_exposure_matrix_validation(self) -> None:
        base_payload = {
            "relevanceScore": 85,
            "summary": "This is a properly detailed summary exceeding forty characters for validation.",
            "whyItMatters": "Changes minimum billing floor terms while leaving collateral release triggers unresolved.",
            "keyTakeaways": ["Key factual bullet point one."],
            "tags": ["cross-market", "power"],
            "agency": "CFTC",
            "bridgeMechanism": "Higher utility security deposits raise project-finance capital requirements for compute builds.",
            "bridgeCounterargument": "Hyperscale credit wraps can absorb collateral without raising spot GPU lease rates.",
        }
        # Preserved when crossMarket is True
        out_true = normalize_llm_output({**base_payload, "crossMarket": True}, self.cand, self.dockets, self.schema)
        self.assertTrue(out_true["crossMarket"])
        self.assertIn("security deposits", out_true["bridgeMechanism"])
        self.assertIn("Hyperscale credit", out_true["bridgeCounterargument"])

        # Stripped when crossMarket is False
        out_false = normalize_llm_output({**base_payload, "crossMarket": False}, self.cand, self.dockets, self.schema)
        self.assertFalse(out_false["crossMarket"])
        self.assertEqual(out_false["bridgeMechanism"], "")
        self.assertEqual(out_false["bridgeCounterargument"], "")

        # Structurally stripped on secondary RSS/headline-only items even if LLM outputs crossMarket=True
        rss_cand = RawCandidate(
            source_id="news:test:1",
            title="Secondary News Headline About ERCOT",
            url="https://news.google.com/rss/articles/test123",
            published_date="2026-12-11",
            agency="Other",
            jurisdiction="Texas / ERCOT",
            raw_text="Secondary News Headline About ERCOT",
            source_name="News (secondary)",
            is_secondary_news=True,
            evidence_depth="headline_only",
        )
        out_rss = normalize_llm_output({**base_payload, "crossMarket": True}, rss_cand, self.dockets, self.schema)
        self.assertFalse(out_rss["crossMarket"])
        self.assertEqual(out_rss["bridgeMechanism"], "")
        self.assertEqual(out_rss["bridgeCounterargument"], "")

        # Validator catches invalid exposureMatrix lens/docketId and overlong bridgeMechanism
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)
            matrix_doc = json.loads((tdir / "matrix.json").read_text(encoding="utf-8"))
            matrix_doc["exposureMatrix"][0]["lenses"] = ["invalid-lens"]
            matrix_doc["exposureMatrix"][0]["docketId"] = "nonexistent-docket-id"
            matrix_doc["exposureMatrix"][1]["analyticalConfidence"] = "Guess"
            matrix_doc["exposureMatrix"][1]["lensAnalysis"].pop("lender", None)
            (tdir / "matrix.json").write_text(json.dumps(matrix_doc), encoding="utf-8")

            events_doc = json.loads((tdir / "events.json").read_text(encoding="utf-8"))
            events_doc["events"][0]["bridgeMechanism"] = "x" * 505
            (tdir / "events.json").write_text(json.dumps(events_doc), encoding="utf-8")

            errors, _ = validate_data_dir(tdir, strict=True)
            self.assertTrue(any("exposureMatrix[0]: lenses" in e for e in errors))
            self.assertTrue(any("exposureMatrix[0]: dangling docketId" in e for e in errors))
            self.assertTrue(any("exposureMatrix[1]: analyticalConfidence" in e for e in errors))
            self.assertTrue(any("lensAnalysis missing non-empty text for lens 'lender'" in e for e in errors))
            self.assertTrue(any("bridgeMechanism" in e for e in errors))

    def test_deadline_date_grounding_in_source_text(self) -> None:
        self.assertTrue(date_appears_in_text("2027-01-08", "Review extended through January 8, 2027."))
        self.assertTrue(date_appears_in_text("2027-01-08", "Deadline: Jan. 8, 2027."))
        self.assertTrue(date_appears_in_text("2027-01-08", "Filed 1/8/2027."))
        self.assertFalse(date_appears_in_text("2027-02-15", "Review extended through January 8, 2027."))


class TestValidationPipelineAndRound2Regressions(unittest.TestCase):
    def test_seed_data_strict_validation_and_deleted_claims_absent(self) -> None:
        errors, _warnings = validate_data_dir(DATA_DIR, strict=True)
        self.assertEqual(errors, [])

        # R0-4 acceptance: none of the deleted curated claims remain (keep live news summaries free to quote filings)
        curated_data = "\n".join(
            (DATA_DIR / f).read_text(encoding="utf-8")
            for f in ("dockets.json", "deadlines.json", "matrix.json")
        )
        all_data = curated_data + "\n" + (DATA_DIR / "events.json").read_text(encoding="utf-8")
        self.assertNotIn("TODO(", all_data, "Forbidden TODO( placeholder present in data/*.json")
        for curated_phrase in ("Core Principle 3", "cross-margining", "voltage-sensitive", "price signals", "arbitrage", "speculative"):
            self.assertNotIn(curated_phrase, curated_data, f"Deleted curated phrase still present: {curated_phrase}")

    def test_validator_catches_todo_missing_verifier_and_path_traversal_id(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)
            dockets_doc = json.loads((tdir / "dockets.json").read_text(encoding="utf-8"))
            dockets_doc["dockets"][0]["id"] = "../evil-traversal"
            dockets_doc["dockets"][0]["reviewStatus"] = "verified"  # missing verifiedBy/verifiedAt
            dockets_doc["dockets"][0]["summary"] = "Summary with TODO(source) leaked"
            (tdir / "dockets.json").write_text(json.dumps(dockets_doc), encoding="utf-8")

            errors, _ = validate_data_dir(tdir, strict=True)
            self.assertTrue(any("must match" in e for e in errors))
            self.assertTrue(any("verifiedBy" in e for e in errors))
            self.assertTrue(any("TODO(" in e for e in errors))

    def test_cli_refuses_mock_without_dry_run_and_missing_api_key_exits_nonzero(self) -> None:
        res_mock = subprocess.run(
            [sys.executable, str(ROOT_DIR / "scripts" / "run_pipeline.py"), "--mock-llm", "--skip-network"],
            capture_output=True,
            text=True,
        )
        self.assertNotEqual(res_mock.returncode, 0)

        env = dict(os.environ)
        for k in ("GEMINI_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"):
            env.pop(k, None)
        with tempfile.TemporaryDirectory() as tmp:
            alert_file = Path(tmp) / "alert.json"
            res_nokey = subprocess.run(
                [sys.executable, str(ROOT_DIR / "scripts" / "run_pipeline.py"), "--dry-run", "--alert-file", str(alert_file)],
                capture_output=True,
                text=True,
                env=env,
            )
            self.assertNotEqual(res_nokey.returncode, 0)
            self.assertTrue(alert_file.exists())

    def test_llm_outage_stops_loop_and_marks_nothing_seen(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)
            cand = RawCandidate(
                source_id="outage-1",
                title="CFTC Compute Futures Order",
                url="https://www.cftc.gov/filings/documents/2026/outage-item.pdf",
                published_date="2026-12-10",
                agency="CFTC",
                jurisdiction="Federal (US)",
                raw_text="CFTC order on compute futures benchmarks.",
                source_name="CFTC",
                hint_sector="compute",
            )
            with patch("scripts.run_pipeline.check_provider_key_ready", return_value="gemini"), patch(
                "scripts.run_pipeline.analyze_candidate", side_effect=LLMServiceError("HTTP 503 outage")
            ):
                res = run_pipeline(dry_run=False, mock_llm=False, data_dir=tdir, injected_candidates=[cand], llm_delay_seconds=0)

            self.assertIsNotNone(res["llmFailure"])
            self.assertTrue(res["alertNeeded"])
            state = json.loads((tdir / "state.json").read_text(encoding="utf-8"))
            self.assertNotIn(cand.url, state["seenUrls"])

    def test_poison_pill_undated_idempotency_and_primary_promotion_merge(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)

            undated = RawCandidate(
                source_id="u1",
                title="Undated Item",
                url="https://example.com/undated",
                published_date="",
                agency="CFTC",
                jurisdiction="US",
                raw_text="compute futures",
                source_name="Test",
            )
            bad_http = RawCandidate(
                source_id="p1",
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
                source_id="g1",
                title="CFTC Supplemental Notice on Compute Futures Surveillance",
                url="https://www.cftc.gov/filings/documents/2026/test-compute-surveillance.pdf",
                published_date="2026-12-10",
                agency="CFTC",
                jurisdiction="Federal (US)",
                raw_text="Supplemental notice covering compute futures surveillance through January 20, 2027.",
                source_name="CFTC Filings",
                hint_sector="compute",
                comment_deadline="2027-01-20",
            )

            res1 = run_pipeline(
                dry_run=False,
                mock_llm=True,
                allow_mock_write_for_test=True,
                data_dir=tdir,
                injected_candidates=[undated, bad_http, good_cand],
                llm_delay_seconds=0,
            )
            self.assertEqual(len(res1["quarantined"]), 2)
            self.assertEqual(len(res1["addedEvents"]), 1)
            self.assertEqual(len(res1["addedDeadlines"]), 1)

            # Second run must leave events, deadlines, and rejected.json completely unchanged!
            snap_events = (tdir / "events.json").read_text(encoding="utf-8")
            snap_rejected = (tdir / "rejected.json").read_text(encoding="utf-8")
            res2 = run_pipeline(
                dry_run=False,
                mock_llm=True,
                allow_mock_write_for_test=True,
                data_dir=tdir,
                injected_candidates=[undated, bad_http, good_cand],
                llm_delay_seconds=0,
            )
            self.assertFalse(res2["contentChanged"])
            self.assertEqual(len(res2["quarantined"]), 0)
            self.assertEqual((tdir / "events.json").read_text(encoding="utf-8"), snap_events)
            self.assertEqual((tdir / "rejected.json").read_text(encoding="utf-8"), snap_rejected)

    def test_seen_list_age_pruning_and_feeds_and_digest(self) -> None:
        now = datetime(2026, 12, 10, tzinfo=timezone.utc)
        pruned = _prune_seen_map({"https://old.example.com/a": "2025-01-01", "https://new.example.com/b": "2026-11-01"}, now)
        self.assertNotIn("https://old.example.com/a", pruned)
        self.assertIn("https://new.example.com/b", pruned)

        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            feeds_dir = tdir / "feeds"
            _copy_data_dir(tdir)
            meta = generate_all(data_dir=tdir, feeds_dir=feeds_dir)
            active_events = [
                e
                for e in json.loads((tdir / "events.json").read_text(encoding="utf-8")).get("events", [])
                if e.get("reviewStatus") != "rejected"
            ]
            parsed_feeds = {
                n: ET.fromstring((feeds_dir / n).read_text(encoding="utf-8")).findall(".//item")
                for n in ("all.xml", "compute.xml", "power.xml", "bridge.xml")
            }
            counts = {n: len(items) for n, items in parsed_feeds.items()}
            # Each RSS feed is capped at 100 newest items (build_rss_xml[:100]); verify exact cap-aware parity
            self.assertEqual(counts["all.xml"], min(len(active_events), 100))
            self.assertEqual(counts["compute.xml"], min(sum(1 for e in active_events if e.get("sector") == "compute"), 100))
            self.assertEqual(counts["power.xml"], min(sum(1 for e in active_events if e.get("sector") == "power"), 100))
            self.assertEqual(counts["bridge.xml"], min(sum(1 for e in active_events if e.get("crossMarket")), 100))
            compute_guids = {it.findtext("guid") for it in parsed_feeds["compute.xml"]}
            power_guids = {it.findtext("guid") for it in parsed_feeds["power.xml"]}
            self.assertTrue(compute_guids.isdisjoint(power_guids), "compute.xml and power.xml must be disjoint")
            self.assertNotEqual(counts["bridge.xml"], counts["all.xml"])

            # Regression guard: crossing >100 total events must still cap all.xml cleanly at 100 without breaking parity
            if len(active_events) <= 105:
                ev_doc = json.loads((tdir / "events.json").read_text(encoding="utf-8"))
                base_ev = dict(active_events[-1])
                extras = []
                for idx in range(15):
                    e_copy = dict(base_ev)
                    e_copy["id"] = f"evt-2026-01-{idx + 1:02d}-rss-cap-regression"
                    e_copy["publishedDate"] = f"2026-01-{idx + 1:02d}"
                    e_copy["sector"] = "power"
                    e_copy["crossMarket"] = False
                    e_copy["reviewStatus"] = "needs_review"
                    e_copy["verifiedBy"] = None
                    e_copy["verifiedAt"] = None
                    extras.append(e_copy)
                ev_doc["events"] = ev_doc["events"] + extras
                (tdir / "events.json").write_text(json.dumps(ev_doc), encoding="utf-8")
                cap_feeds = tdir / "feeds_cap"
                generate_all(data_dir=tdir, feeds_dir=cap_feeds)
                self.assertEqual(len(ET.fromstring((cap_feeds / "all.xml").read_text(encoding="utf-8")).findall(".//item")), 100)

            # Verify no empty per-docket ICS files exist
            for ics_file in (feeds_dir / "dockets").glob("*.ics"):
                self.assertIn(b"BEGIN:VEVENT", ics_file.read_bytes())

            ics_bytes = (feeds_dir / "deadlines.ics").read_bytes()
            self.assertTrue(ics_bytes.endswith(b"\r\n"))
            for raw_line in ics_bytes.split(b"\r\n")[:-1]:
                self.assertLessEqual(len(raw_line), 75)

            digest_path = build_weekly_digest(data_dir=tdir, out_dir=tdir / "digests", reference_date=now)
            self.assertTrue(digest_path.exists())
            digest_text = digest_path.read_text(encoding="utf-8")
            self.assertIn("## Primary Filings & Agency Actions", digest_text)
            self.assertIn("## In the News", digest_text)
            self.assertIn("PJM 2029/30 Base Residual Auction", digest_text)
            self.assertEqual(meta["launchDate"], "2026-12-10")

    def test_texas_multi_docket_routing_timed_ics_and_bridge_depth(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            feeds_dir = tdir / "feeds"
            _copy_data_dir(tdir)
            generate_all(data_dir=tdir, feeds_dir=feeds_dir)

            # Multi-docket routing: ERCOT Dec 10 Audit Report & Dec 17 PUCT Open Meeting in BOTH Texas dockets
            tx_audit_xml = (feeds_dir / "dockets" / "tx-exec-data-center-audit-tceq.xml").read_text(encoding="utf-8")
            ercot_b0_xml = (feeds_dir / "dockets" / "ercot-llwg-pgrr145-batch-zero.xml").read_text(encoding="utf-8")
            self.assertIn("evt-2026-12-10-tx-ercot-audit-scheduled", tx_audit_xml)
            self.assertIn("evt-2026-12-10-tx-ercot-audit-scheduled", ercot_b0_xml)
            self.assertIn("/#dockets/tx-exec-data-center-audit-tceq</link>", tx_audit_xml)
            self.assertIn("/#dockets/ercot-llwg-pgrr145-batch-zero</link>", ercot_b0_xml)

            # Event-level RSS links in all.xml are unique (#feed/<event-id>) while preserving stable GUIDs
            all_rss_root = ET.fromstring((feeds_dir / "all.xml").read_text(encoding="utf-8"))
            all_items = all_rss_root.findall(".//item")
            item_links = [it.findtext("link") or "" for it in all_items]
            item_guids = [it.findtext("guid") or "" for it in all_items]
            self.assertEqual(len(set(item_links)), len(all_items), "Every RSS item link should be unique (#feed/<id>)")
            for lnk, gid in zip(item_links, item_guids):
                self.assertTrue(lnk.endswith(f"/#feed/{gid}"), f"Expected RSS item link to end with /#feed/{gid}, got {lnk}")

            tx_audit_ics = (feeds_dir / "dockets" / "tx-exec-data-center-audit-tceq.ics").read_text(encoding="utf-8")
            ercot_b0_ics = (feeds_dir / "dockets" / "ercot-llwg-pgrr145-batch-zero.ics").read_text(encoding="utf-8")
            self.assertIn("dl-2026-12-17-puct-open-meeting-audit", tx_audit_ics)
            self.assertIn("dl-2026-12-17-puct-open-meeting-audit", ercot_b0_ics)

            # Docket status reflects Dec 10 publication rather than stale "Scheduled"
            dockets_doc = json.loads((tdir / "dockets.json").read_text(encoding="utf-8"))
            tx_docket = next(d for d in dockets_doc["dockets"] if d["id"] == "tx-exec-data-center-audit-tceq")
            self.assertIn("Published Dec 10", tx_docket["status"])
            self.assertNotIn("Scheduled", tx_docket["status"])

            # Timed UTC ICS cutoffs for FERC 5:00 p.m. ET, PUCO 10:00 a.m. ET meeting, PJM 4:00 p.m. ET watch + all-day preservation
            # Render all deadlines directly via build_ics_calendar so TZ checks stay calendar-rollover safe after dates pass.
            all_dls = json.loads((tdir / "deadlines.json").read_text(encoding="utf-8"))["deadlines"]
            all_ics = build_ics_calendar("All Deadlines TZ Check", all_dls, "2026-12-15T12:00:00Z").decode("utf-8")
            all_ics_unfolded = all_ics.replace("\r\n ", "").replace("\n ", "")
            self.assertIn("DTSTART:20261217T220000Z", all_ics)
            self.assertIn("DTSTART:20261222T210000Z", all_ics)
            self.assertIn("DTSTART:20261228T220000Z", all_ics)
            self.assertIn("DTSTART:20270107T150000Z", all_ics)
            self.assertIn("DTEND:20270107T160000Z", all_ics)
            self.assertIn("DTSTART:20270115T220000Z", all_ics)
            self.assertIn("DTSTART;VALUE=DATE:20270101", all_ics)
            self.assertIn("Filing cutoff: 17:00 America/New_York.", all_ics_unfolded)
            self.assertIn("Meeting start: 10:00 America/New_York.", all_ics_unfolded)
            self.assertIn("Watch reminder (expected after 16:00 America/New_York).", all_ics_unfolded)

            # Every Cross-Market Bridge event has an explicit evidenceDepth
            events_doc = json.loads((tdir / "events.json").read_text(encoding="utf-8"))
            valid_depths = {"full_document", "extracted_passage", "rss_excerpt", "headline_only"}
            bridge_events = [e for e in events_doc["events"] if e.get("crossMarket")]
            self.assertGreaterEqual(len(bridge_events), 9)
            for ev in bridge_events:
                self.assertIn(ev.get("evidenceDepth"), valid_depths, f"Bridge event {ev['id']} missing evidenceDepth")

            # Strict validation passes with 0 errors (unverified landing-page warnings may occur on live collector runs)
            errors, _warnings = validate_data_dir(tdir, strict=True)
            self.assertEqual(errors, [], f"Unexpected strict validation errors: {errors}")

    def test_automated_ingestion_timed_cutoffs_summer_dst_and_multi_docket(self) -> None:
        """End-to-end automated pipeline parity test:
        - Winter EST 5 p.m. ET FERC cutoff -> 22:00 UTC in deadlines.ics
        - Summer EDT 5 p.m. ET FERC cutoff -> 21:00 UTC in deadlines.ics
        - Shared multi-docket event & deadline delivered exactly once to each docket's RSS/ICS
        - Ambiguous comment date string produces no fabricated cutoff timestamp."""
        body_html = """
            <p id="p-10"><em>Docket Numbers:</em> ER27-531-002; EL26-67-002.</p>
            <p id="p-11"><em>Applicants:</em> PJM Interconnection, L.L.C.</p>
            <p id="p-12"><em>Description:</em> Supplemental Tariff Filing for Large Loads spanning ER27-531 and EL26-67.</p>
            <p id="p-13"><em>Filed Date:</em> 12/12/26.</p>
            <p id="p-14"><em>Accession Number:</em> 20261212-5001.</p>
            <p id="p-15"><em>Comment Date:</em> 5 p.m. ET 1/20/27.</p>

            <p id="p-20"><em>Docket Numbers:</em> RD27-3-001.</p>
            <p id="p-21"><em>Applicants:</em> North American Electric Reliability Corporation.</p>
            <p id="p-22"><em>Description:</em> Summer Compliance Filing for Proposed Computational Loads Reliability Standards.</p>
            <p id="p-23"><em>Filed Date:</em> 12/12/26.</p>
            <p id="p-24"><em>Accession Number:</em> 20261212-5002.</p>
            <p id="p-25"><em>Comment Date:</em> 5:00 p.m. ET 7/15/27.</p>

            <p id="p-30"><em>Docket Numbers:</em> ER27-522-001.</p>
            <p id="p-31"><em>Applicants:</em> PJM Interconnection, L.L.C.</p>
            <p id="p-32"><em>Description:</em> Informational Notice on Computational Loads without Fixed Date.</p>
            <p id="p-33"><em>Filed Date:</em> 12/12/26.</p>
            <p id="p-34"><em>Accession Number:</em> 20261212-5003.</p>
            <p id="p-35"><em>Comment Date:</em> 30 days after publication.</p>
        """
        payload = {
            "results": [
                {
                    "document_number": "2026-29901",
                    "title": "Combined Notice of Filings #1",
                    "type": "Notice",
                    "publication_date": "2026-12-12",
                    "html_url": "https://www.federalregister.gov/documents/2026/12/12/2026-29901/combined-notice-of-filings-1",
                    "body_html_url": "https://fr.test/2026-29901.html",
                }
            ]
        }
        items = parse_federal_register_payload(
            payload,
            agency="FERC",
            jurisdiction="Federal (US)",
            hint_sector="power",
            body_fetcher=lambda _u: body_html,
        )
        self.assertEqual(len(items), 3)
        by_acc = {i.document_id: i for i in items}
        self.assertEqual(by_acc["20261212-5001"].comment_deadline, "2027-01-20")
        self.assertEqual(by_acc["20261212-5001"].comment_cutoff_time, "17:00")
        self.assertEqual(by_acc["20261212-5001"].comment_cutoff_timezone, "America/New_York")
        self.assertEqual(by_acc["20261212-5002"].comment_deadline, "2027-07-15")
        self.assertEqual(by_acc["20261212-5002"].comment_cutoff_time, "17:00")
        self.assertEqual(by_acc["20261212-5003"].comment_deadline, "")
        self.assertEqual(by_acc["20261212-5003"].comment_cutoff_time, "")

        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            feeds_dir = tdir / "feeds"
            _copy_data_dir(tdir)
            res = run_pipeline(
                dry_run=False,
                mock_llm=True,
                allow_mock_write_for_test=True,
                data_dir=tdir,
                injected_candidates=items,
                llm_delay_seconds=0,
            )
            self.assertEqual(len(res["addedEvents"]), 3)
            self.assertEqual(len(res["addedDeadlines"]), 2)

            multi_ev = next(e for e in res["addedEvents"] if e["documentId"] == "20261212-5001")
            ev_dockets = {multi_ev["docketId"], *(multi_ev.get("secondaryDocketIds") or [])}
            self.assertEqual(
                ev_dockets,
                {"ferc-er27-531-pjm-fast-energization", "ferc-el26-67-six-rto-large-load-show-cause"},
            )

            generate_all(data_dir=tdir, feeds_dir=feeds_dir)
            all_ics = (feeds_dir / "deadlines.ics").read_text(encoding="utf-8")
            # Winter EST 5:00 p.m. ET -> 22:00 UTC
            self.assertIn("DTSTART:20270120T220000Z", all_ics)
            # Summer EDT 5:00 p.m. ET -> 21:00 UTC
            self.assertIn("DTSTART:20270715T210000Z", all_ics)

            # Shared event & deadline appear exactly once in BOTH docket RSS and ICS feeds
            for did in ("ferc-er27-531-pjm-fast-energization", "ferc-el26-67-six-rto-large-load-show-cause"):
                d_xml = (feeds_dir / "dockets" / f"{did}.xml").read_text(encoding="utf-8")
                d_guids = [it.findtext("guid") for it in ET.fromstring(d_xml).findall(".//item")]
                self.assertEqual(d_guids.count(multi_ev["id"]), 1, f"{did}.xml should include {multi_ev['id']} exactly once")
                d_ics = (feeds_dir / "dockets" / f"{did}.ics").read_text(encoding="utf-8")
                self.assertEqual(d_ics.count("DTSTART:20270120T220000Z"), 1, f"{did}.ics should include Jan 20 timed cutoff exactly once")

    def test_uk_gov_uk_collector_regional_feeds_and_london_bst_gmt_ics(self) -> None:
        today_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        payload = {
            "results": [
                {
                    "title": "Draft National Policy Statement for Data Centres Update",
                    "link": "/government/consultations/draft-national-policy-statement-for-data-centres-update",
                    "description": "DSIT updates NSIP consenting guidance for UK AI data centres and grid readiness.",
                    "public_timestamp": f"{today_iso}T10:30:00Z",
                    "content_store_document_type": "open_consultation",
                    "organisations": [{"slug": "department-for-science-innovation-and-technology"}],
                },
                {
                    "title": "DESNZ Demand Connections Reform Progress Note",
                    "link": "/government/publications/desnz-demand-connections-reform-progress",
                    "description": "DESNZ outlines coordination with Ofgem and NESO on data centre commitment fees.",
                    "public_timestamp": f"{today_iso}T09:00:00Z",
                    "content_store_document_type": "policy_paper",
                    "organisations": [{"slug": "department-for-energy-security-and-net-zero"}],
                },
            ]
        }
        items = parse_gov_uk_payload(
            payload,
            {"id": "gov-uk-desnz-dsit", "region": "UK", "sourceName": "GOV.UK Official API"},
            {"id": "gov-uk-data-centres", "agency": "DSIT", "jurisdiction": "United Kingdom", "hintSector": "power"},
            since_days=7,
        )
        self.assertEqual(len(items), 2)
        self.assertEqual(items[0].agency, "DSIT")
        self.assertEqual(items[0].region, "UK")
        self.assertEqual(items[0].document_type, "Consultation")
        self.assertEqual(items[0].url, "https://www.gov.uk/government/consultations/draft-national-policy-statement-for-data-centres-update")
        self.assertEqual(items[1].agency, "DESNZ")
        self.assertEqual(items[1].region, "UK")
        self.assertEqual(items[1].document_type, "Policy Statement")

        # Verify regional RSS feeds (us.xml + uk.xml + ca.xml + eu.xml == all.xml) and Europe/London GMT & BST ICS timestamps
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            feeds_dir = tdir / "feeds"
            _copy_data_dir(tdir)
            meta = generate_all(data_dir=tdir, feeds_dir=feeds_dir)
            self.assertGreaterEqual(meta["counts"]["ukEvents"], 7)
            self.assertGreaterEqual(meta["counts"]["caEvents"], 6)
            self.assertGreaterEqual(meta["counts"]["euEvents"], 7)
            self.assertGreaterEqual(meta["counts"]["auEvents"], 6)
            self.assertEqual(
                meta["counts"]["usEvents"]
                + meta["counts"]["ukEvents"]
                + meta["counts"]["caEvents"]
                + meta["counts"]["euEvents"]
                + meta["counts"]["auEvents"],
                meta["counts"]["events"],
            )

            all_n = len(ET.fromstring((feeds_dir / "all.xml").read_text(encoding="utf-8")).findall(".//item"))
            us_n = len(ET.fromstring((feeds_dir / "us.xml").read_text(encoding="utf-8")).findall(".//item"))
            uk_n = len(ET.fromstring((feeds_dir / "uk.xml").read_text(encoding="utf-8")).findall(".//item"))
            ca_n = len(ET.fromstring((feeds_dir / "ca.xml").read_text(encoding="utf-8")).findall(".//item"))
            eu_n = len(ET.fromstring((feeds_dir / "eu.xml").read_text(encoding="utf-8")).findall(".//item"))
            au_n = len(ET.fromstring((feeds_dir / "au.xml").read_text(encoding="utf-8")).findall(".//item"))
            # Each RSS feed is capped at 100 newest items (build_rss_xml[:100]); verify cap-aware regional parity
            self.assertEqual(all_n, min(meta["counts"]["events"], 100))
            self.assertEqual(us_n, min(meta["counts"]["usEvents"], 100))
            self.assertEqual(uk_n, min(meta["counts"]["ukEvents"], 100))
            self.assertEqual(ca_n, min(meta["counts"]["caEvents"], 100))
            self.assertEqual(eu_n, min(meta["counts"]["euEvents"], 100))
            self.assertEqual(au_n, min(meta["counts"]["auEvents"], 100))
            self.assertGreaterEqual(uk_n, 7)
            self.assertGreaterEqual(ca_n, 6)
            self.assertGreaterEqual(eu_n, 7)
            self.assertGreaterEqual(au_n, 6)

            # Real UK Jan 8, 2027 23:59 GMT cutoff (calendar-rollover safe via build_ics_calendar)
            all_dls = json.loads((tdir / "deadlines.json").read_text(encoding="utf-8"))["deadlines"]
            all_ics = build_ics_calendar("UK GMT Check", all_dls, "2026-12-15T12:00:00Z").decode("utf-8")
            self.assertIn("DTSTART:20270108T235900Z", all_ics)

            # Summer BST (Europe/London = UTC+1): 17:00 BST -> 16:00 UTC
            bst_ics = build_ics_calendar(
                "UK BST Test",
                [
                    {
                        "id": "dl-2027-07-15-ofgem-bst-test",
                        "title": "Ofgem Summer Consultation Cutoff",
                        "date": "2027-07-15",
                        "cutoffTime": "17:00",
                        "cutoffTimezone": "Europe/London",
                        "cutoffKind": "filing_cutoff",
                        "dateCertainty": "hard",
                        "agency": "Ofgem",
                        "notes": "Summer BST check.",
                        "sourceUrl": "https://www.ofgem.gov.uk/consultation/proposed-data-centre-connection-reforms",
                    }
                ],
                "2026-12-13T16:00:00Z",
            ).decode("utf-8")
            self.assertIn("DTSTART:20270715T160000Z", bst_ics)

            # Pipeline preserves region='UK' on newly ingested GOV.UK candidates
            res = run_pipeline(
                dry_run=False,
                mock_llm=True,
                allow_mock_write_for_test=True,
                data_dir=tdir,
                injected_candidates=items,
                llm_delay_seconds=0,
            )
            self.assertEqual(len(res["addedEvents"]), 2)
            self.assertTrue(all(ev.get("region") == "UK" for ev in res["addedEvents"]))

    def test_canada_feeds_timezones_and_bc_gov_rss(self) -> None:
        today_pub = datetime.now(timezone.utc).strftime("%a, %d %b %Y 10:00:00 GMT")
        rss_xml = f"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>BC Gov News</title>
          <item>
            <title>BC Hydro Announces Next Phase of AI Data Centre Power Allocation</title>
            <link>https://news.gov.bc.ca/releases/2026ECS0099-001234</link>
            <pubDate>{today_pub}</pubDate>
            <description>British Columbia Ministry of Energy and Climate Solutions updates the 300 MW AI data centre power allocation call.</description>
          </item>
        </channel></rss>"""
        items = parse_rss_candidates(
            rss_xml,
            {
                "id": "bc-gov-news-rss",
                "name": "BC Gov News RSS",
                "agency": "BC Energy",
                "region": "CA",
                "jurisdiction": "British Columbia (Canada)",
                "hintSector": "power",
                "isPrimary": True,
            },
            since_days=7,
        )
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].agency, "BC Energy")
        self.assertEqual(items[0].region, "CA")

        # Canadian timezones (BC permanent UTC-7 & Alberta permanent UTC-6 since Mar 2026 + Ontario EST/EDT)
        ca_ics = build_ics_calendar(
            "Canada TZ Test",
            [
                {
                    "id": "dl-2026-09-09-bc-pt-test",
                    "title": "BC Hydro Summer Supplemental Cutoff",
                    "date": "2026-09-09",
                    "cutoffTime": "11:00",
                    "cutoffTimezone": "America/Vancouver",
                    "cutoffKind": "filing_cutoff",
                    "dateCertainty": "hard",
                    "agency": "BC Hydro",
                    "notes": "BC permanent Pacific Time = UTC-7 (11:00 -> 18:00Z).",
                    "sourceUrl": "https://app.bchydro.com/accounts-billing/electrical-connections/large-load/emerging-industries-connections.html",
                },
                {
                    "id": "dl-2027-01-15-bc-perm-pt-test",
                    "title": "BC Hydro Winter Cutoff",
                    "date": "2027-01-15",
                    "cutoffTime": "11:00",
                    "cutoffTimezone": "America/Vancouver",
                    "cutoffKind": "filing_cutoff",
                    "dateCertainty": "hard",
                    "agency": "BC Hydro",
                    "notes": "BC permanent Pacific Time = UTC-7 year-round (11:00 -> 18:00Z).",
                    "sourceUrl": "https://app.bchydro.com/accounts-billing/electrical-connections/large-load/emerging-industries-connections.html",
                },
                {
                    "id": "dl-2027-01-06-aeso-perm-mt-test",
                    "title": "AESO BYOG1 Winter Opening",
                    "date": "2027-01-06",
                    "cutoffTime": "09:00",
                    "cutoffTimezone": "America/Edmonton",
                    "cutoffKind": "filing_cutoff",
                    "dateCertainty": "hard",
                    "agency": "AESO",
                    "notes": "Alberta permanent Mountain Time = UTC-6 year-round (09:00 -> 15:00Z).",
                    "sourceUrl": "https://www.aeso.ca/grid/connecting-to-the-grid/large-load-projects/large-load-integration-phase-2a-byog-update-and-connection-process-changes/",
                },
                {
                    "id": "dl-2027-01-15-ieso-est-test",
                    "title": "IESO Winter Cutoff",
                    "date": "2027-01-15",
                    "cutoffTime": "17:00",
                    "cutoffTimezone": "America/Toronto",
                    "cutoffKind": "filing_cutoff",
                    "dateCertainty": "hard",
                    "agency": "IESO",
                    "notes": "Ontario winter EST = UTC-5 (17:00 -> 22:00Z).",
                    "sourceUrl": "https://ieso.ca/en/Sector-Participants/Engagement-Initiatives/Engagements/Technical-Requirements-for-Large-Computational-Loads-Connecting-to-the-Ontario-Power-System",
                },
                {
                    "id": "dl-2027-07-15-ieso-edt-test",
                    "title": "IESO Summer Cutoff",
                    "date": "2027-07-15",
                    "cutoffTime": "17:00",
                    "cutoffTimezone": "America/Toronto",
                    "cutoffKind": "filing_cutoff",
                    "dateCertainty": "hard",
                    "agency": "IESO",
                    "notes": "Ontario summer EDT = UTC-4 (17:00 -> 21:00Z).",
                    "sourceUrl": "https://ieso.ca/en/Sector-Participants/Engagement-Initiatives/Engagements/Technical-Requirements-for-Large-Computational-Loads-Connecting-to-the-Ontario-Power-System",
                },
            ],
            "2026-12-13T16:00:00Z",
        ).decode("utf-8")
        self.assertIn("DTSTART:20260909T180000Z", ca_ics)
        self.assertIn("DTSTART:20270115T180000Z", ca_ics)
        self.assertIn("DTSTART:20270106T150000Z", ca_ics)
        self.assertIn("DTSTART:20270115T220000Z", ca_ics)
        self.assertIn("DTSTART:20270715T210000Z", ca_ics)

        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)
            res = run_pipeline(
                dry_run=False,
                mock_llm=True,
                allow_mock_write_for_test=True,
                data_dir=tdir,
                injected_candidates=items,
                llm_delay_seconds=0,
            )
            self.assertEqual(len(res["addedEvents"]), 1)
            self.assertEqual(res["addedEvents"][0].get("region"), "CA")

    def test_eu_feeds_cet_cest_timezones_and_ec_esma_rss(self) -> None:
        today_pub = datetime.now(timezone.utc).strftime("%a, %d %b %Y 10:00:00 GMT")
        ec_rss = f"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>EC DG Energy</title>
          <item>
            <title>Commission Publishes Update on EU Data Centre Minimum Performance Standards</title>
            <link>https://energy.ec.europa.eu/news/eu-data-centre-mps-update-2026-12-13_en</link>
            <pubDate>{today_pub}</pubDate>
            <description>European Commission updates EED Reg. (EU) 2024/1364 rating scheme and minimum performance standards for data centres.</description>
          </item>
        </channel></rss>"""
        ec_items = parse_rss_candidates(
            ec_rss,
            {
                "id": "ec-dg-energy-rss",
                "sourceName": "European Commission DG Energy RSS",
                "agency": "EC DG Energy",
                "region": "EU",
                "jurisdiction": "European Union",
                "hintSector": "power",
            },
            since_days=7,
        )
        self.assertEqual(len(ec_items), 1)
        self.assertEqual(ec_items[0].agency, "EC DG Energy")
        self.assertEqual(ec_items[0].region, "EU")

        # Verify real Dec 14, 2026 23:59 CET (Europe/Brussels = UTC+1 -> 22:59Z) + summer CEST (UTC+2) & Dublin IST (UTC+1)
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            feeds_dir = tdir / "feeds"
            _copy_data_dir(tdir)
            generate_all(data_dir=tdir, feeds_dir=feeds_dir)
            # Calendar-rollover safe check: build ICS for the real Dec 14, 2026 EU deadline regardless of whether status flipped to 'passed'
            all_dls = json.loads((tdir / "deadlines.json").read_text(encoding="utf-8"))["deadlines"]
            eu_winter_ics = build_ics_calendar("EU Winter CET Check", all_dls, "2026-12-15T12:00:00Z").decode("utf-8")
            self.assertIn("DTSTART:20261214T225900Z", eu_winter_ics)

            eu_summer_ics = build_ics_calendar(
                "EU Summer TZ Test",
                [
                    {
                        "id": "dl-2027-07-15-ec-cest-test",
                        "title": "EC Summer Consultation Cutoff",
                        "date": "2027-07-15",
                        "cutoffTime": "17:00",
                        "cutoffTimezone": "Europe/Brussels",
                        "cutoffKind": "filing_cutoff",
                        "dateCertainty": "hard",
                        "agency": "EC DG Energy",
                        "notes": "Summer CEST = UTC+2 (17:00 -> 15:00Z).",
                        "sourceUrl": "https://energy.ec.europa.eu/topics/energy-efficiency/energy-efficiency-targets-directive-and-rules/energy-efficiency-directive/energy-performance-data-centres_en",
                    },
                    {
                        "id": "dl-2027-07-15-cru-ist-test",
                        "title": "CRU Ireland Summer Cutoff",
                        "date": "2027-07-15",
                        "cutoffTime": "17:00",
                        "cutoffTimezone": "Europe/Dublin",
                        "cutoffKind": "filing_cutoff",
                        "dateCertainty": "hard",
                        "agency": "CRU",
                        "notes": "Summer IST = UTC+1 (17:00 -> 16:00Z).",
                        "sourceUrl": "https://www.cru.ie/publications/28906/",
                    },
                ],
                "2026-12-13T19:00:00Z",
            ).decode("utf-8")
            self.assertIn("DTSTART:20270715T150000Z", eu_summer_ics)
            self.assertIn("DTSTART:20270715T160000Z", eu_summer_ics)

            res = run_pipeline(
                dry_run=False,
                mock_llm=True,
                allow_mock_write_for_test=True,
                data_dir=tdir,
                injected_candidates=ec_items,
                llm_delay_seconds=0,
            )
            self.assertEqual(len(res["addedEvents"]), 1)
            self.assertEqual(res["addedEvents"][0].get("region"), "EU")

    def test_australia_feeds_aest_aedt_timezones_and_aemc_rss(self) -> None:
        today_pub = datetime.now(timezone.utc).strftime("%a, %d %b %Y 05:00:00 +0000")
        aemc_rss = f"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>AEMC</title>
          <item>
            <title>ERC0448 Network Augmentation Cost Recovery Draft Update for Data Centres</title>
            <link>https://www.aemc.gov.au/rule-changes/cost-recovery-network-augmentations-package-1-update</link>
            <pubDate>{today_pub}</pubDate>
            <description>AEMC updates ERC0448 and ERC0456 cost recovery arrangements for large inverter-based loads in the NEM.</description>
          </item>
        </channel></rss>"""
        au_items = parse_rss_candidates(
            aemc_rss,
            {
                "id": "aemc-news-rss",
                "sourceName": "AEMC Official RSS",
                "agency": "AEMC",
                "region": "AU",
                "jurisdiction": "Australia (NEM)",
                "hintSector": "power",
            },
            since_days=7,
        )
        self.assertEqual(len(au_items), 1)
        self.assertEqual(au_items[0].agency, "AEMC")
        self.assertEqual(au_items[0].region, "AU")

        # Southern Hemisphere DST: Sydney Jan (AEDT = UTC+11: 17:00 -> 06:00Z), Jul (AEST = UTC+10: 17:00 -> 07:00Z)
        au_ics = build_ics_calendar(
            "AU TZ Test",
            [
                {
                    "id": "dl-2027-01-15-aemc-aedt-test",
                    "title": "AEMC Summer AEDT Cutoff",
                    "date": "2027-01-15",
                    "cutoffTime": "17:00",
                    "cutoffTimezone": "Australia/Sydney",
                    "cutoffKind": "filing_cutoff",
                    "dateCertainty": "hard",
                    "agency": "AEMC",
                    "notes": "AEDT = UTC+11 (17:00 -> 06:00Z).",
                    "sourceUrl": "https://www.aemc.gov.au/rule-changes/cost-recovery-network-augmentations-package-1",
                },
                {
                    "id": "dl-2027-07-15-aemc-aest-test",
                    "title": "AEMC Winter AEST Cutoff",
                    "date": "2027-07-15",
                    "cutoffTime": "17:00",
                    "cutoffTimezone": "Australia/Sydney",
                    "cutoffKind": "filing_cutoff",
                    "dateCertainty": "hard",
                    "agency": "AEMC",
                    "notes": "AEST = UTC+10 (17:00 -> 07:00Z).",
                    "sourceUrl": "https://www.aemc.gov.au/rule-changes/cost-recovery-network-augmentations-package-1",
                },
            ],
            "2026-12-14T16:15:00Z",
        ).decode("utf-8")
        self.assertIn("DTSTART:20270115T060000Z", au_ics)
        self.assertIn("DTSTART:20270715T070000Z", au_ics)

        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)
            res = run_pipeline(
                dry_run=False,
                mock_llm=True,
                allow_mock_write_for_test=True,
                data_dir=tdir,
                injected_candidates=au_items,
                llm_delay_seconds=0,
            )
            self.assertEqual(len(res["addedEvents"]), 1)
            self.assertEqual(res["addedEvents"][0].get("region"), "AU")

    def test_bis_federal_register_collector_and_noise_filter(self) -> None:
        repo_root = Path(__file__).resolve().parent.parent
        sources_cfg = json.loads((repo_root / "data" / "sources.json").read_text(encoding="utf-8"))
        keywords_cfg = sources_cfg["keywords"]
        bis_collectors = [c for c in sources_cfg["collectors"] if c.get("id") == "federal-register-bis"]
        self.assertEqual(len(bis_collectors), 1)
        self.assertEqual(bis_collectors[0]["agencySlug"], "industry-and-security-bureau")

        payload = {
            "results": [
                {
                    "document_number": "2026-23529",
                    "title": "Addressing Remote Access to Advanced Semiconductors",
                    "type": "Rule",
                    "publication_date": "2026-11-19",
                    "comments_close_on": "2027-01-19",
                    "html_url": "https://www.federalregister.gov/documents/2026/11/19/2026-23529/addressing-remote-access-to-advanced-semiconductors",
                    "docket_ids": ["Docket No. 261116-0005"],
                    "action": "Interim final rule.",
                    "abstract": "Establishes Export Administration Regulations controls on remote access to advanced semiconductors for overseas data centers and rescinds the AI Diffusion Rule.",
                },
                {
                    "document_number": "2025-00723",
                    "title": "Controls on Certain Laboratory Equipment and Related Technology To Address Dual Use Concerns About Biotechnology",
                    "type": "Rule",
                    "publication_date": "2025-01-16",
                    "html_url": "https://www.federalregister.gov/documents/2025/01/16/2025-00723/controls-on-certain-laboratory-equipment",
                    "docket_ids": ["Docket No. 250108-0012"],
                    "action": "Interim final rule.",
                    "abstract": "Controls on certain biotechnology laboratory equipment.",
                },
            ]
        }
        cands = parse_federal_register_payload(
            payload=payload,
            agency="BIS",
            jurisdiction="Federal (US)",
            hint_sector="compute",
        )
        self.assertEqual(len(cands), 2)
        self.assertEqual(cands[0].comment_deadline, "2027-01-19")
        self.assertEqual(cands[0].document_id, "FR Doc 2026-23529")

        passed_ai, _, _ = pre_score_candidate(cands[0], keywords_cfg)
        passed_bio, _, reasons_bio = pre_score_candidate(cands[1], keywords_cfg)
        self.assertTrue(passed_ai, "BIS remote-access semiconductor IFR must pass pre-filter")
        self.assertFalse(passed_bio, f"BIS biotechnology noise must be excluded by pre-filter (got {reasons_bio})")

    def test_sec_edgar_collector_and_credit_deals_validation(self) -> None:
        from scripts.collectors.sec_edgar import parse_sec_submissions_payload
        from scripts.validate import validate_credit_deals

        repo_root = Path(__file__).resolve().parent.parent
        credit_doc = json.loads((repo_root / "data" / "credit_deals.json").read_text(encoding="utf-8"))
        dockets_doc = json.loads((repo_root / "data" / "dockets.json").read_text(encoding="utf-8"))
        docket_ids = {d["id"] for d in dockets_doc["dockets"]}
        self.assertEqual(validate_credit_deals(credit_doc, docket_ids), [])
        self.assertGreaterEqual(len(credit_doc["deals"]), 14)

        sample_sub = {
            "name": "CoreWeave, Inc.",
            "filings": {
                "recent": {
                    "form": ["8-K", "424B2"],
                    "filingDate": ["2026-08-10", "2026-08-01"],
                    "accessionNumber": ["0001769628-26-000357", "0001628280-26-000001"],
                    "primaryDocument": ["crwv-20260807.htm", "exfilingfees.htm"],
                    "items": [["1.01", "2.03"], []],
                }
            },
        }
        cands = parse_sec_submissions_payload(
            sample_sub,
            {"ticker": "CRWV", "cik": "0001769628", "name": "CoreWeave, Inc."},
            since_date="2026-08-01",
            doc_fetcher=lambda _url: "<p>Item 1.01 Entry into a Material Definitive Agreement. $2.6 billion delayed draw term loan credit facility for GPU servers.</p>",
        )
        self.assertEqual(len(cands), 1)
        self.assertEqual(cands[0].agency, "SEC")
        self.assertEqual(cands[0].document_id, "0001769628-26-000357")
        self.assertIn("sec.gov/Archives/edgar/data/1769628/", cands[0].url)

    def test_market_signals_schema_and_sources(self) -> None:
        from scripts.validate import validate_market_signals

        repo_root = Path(__file__).resolve().parent.parent
        schema = load_schema(repo_root / "data" / "schema.json")
        signals_doc = json.loads((repo_root / "data" / "market_signals.json").read_text(encoding="utf-8"))
        dockets_doc = json.loads((repo_root / "data" / "dockets.json").read_text(encoding="utf-8"))
        docket_ids = {d["id"] for d in dockets_doc["dockets"]}
        self.assertEqual(validate_market_signals(signals_doc, docket_ids, schema), [])
        self.assertGreaterEqual(len(signals_doc["pjmBra"]["series"]), 5)
        self.assertEqual(len(signals_doc["queueAudits"]), 5)
        self.assertEqual(len(signals_doc["sitingScorecard"]), 12)

    def test_research_memos_and_notebooks_valid_json_and_python_ast(self) -> None:
        import ast
        from scripts.validate import validate_research

        repo_root = Path(__file__).resolve().parent.parent
        schema = load_schema(repo_root / "data" / "schema.json")
        research_doc = json.loads((repo_root / "data" / "research.json").read_text(encoding="utf-8"))
        dockets_doc = json.loads((repo_root / "data" / "dockets.json").read_text(encoding="utf-8"))
        docket_ids = {d["id"] for d in dockets_doc["dockets"]}
        self.assertEqual(validate_research(research_doc, docket_ids, schema, repo_root=repo_root), [])
        self.assertEqual(len(research_doc["memos"]), 3)

        for memo in research_doc["memos"]:
            nb_path = repo_root / memo["notebookPath"]
            self.assertTrue(nb_path.exists(), f"Missing notebook {nb_path}")
            nb = json.loads(nb_path.read_text(encoding="utf-8"))
            self.assertEqual(nb.get("nbformat"), 4)
            code_cells = [c for c in nb.get("cells", []) if c.get("cell_type") == "code"]
            self.assertGreaterEqual(len(code_cells), 3, f"{nb_path.name} should have >= 3 code cells")
            combined_src = ""
            for idx, cell in enumerate(code_cells):
                src = "".join(cell.get("source", []))
                combined_src += "\n" + src
                ast.parse(src, filename=f"{nb_path.name}#cell{idx}")
            self.assertIn("https://dfriedman.github.io/compute-power-regwatch/data", combined_src)

    def test_hidden_memos_excluded_from_feeds_exports_and_snapshot(self) -> None:
        import shutil
        from scripts.build_feeds import generate_all as build_feeds
        from scripts.validate import validate_research

        repo_root = Path(__file__).resolve().parent.parent
        schema = load_schema(repo_root / "data" / "schema.json")
        research_doc = json.loads((repo_root / "data" / "research.json").read_text(encoding="utf-8"))
        dockets_doc = json.loads((repo_root / "data" / "dockets.json").read_text(encoding="utf-8"))
        docket_ids = {d["id"] for d in dockets_doc["dockets"]}

        hidden_memos = [m for m in research_doc["memos"] if m.get("visibility") == "hidden"]
        public_memos = [m for m in research_doc["memos"] if m.get("visibility") == "public"]
        self.assertEqual(len(public_memos), 1)
        self.assertEqual(len(hidden_memos), 2)

        # Validate TODO_DAVE tolerance on hidden memos ONLY (rejected on public memos)
        hidden_copy = copy.deepcopy(research_doc)
        hidden_copy["memos"][1]["subtitle"] = "TODO_DAVE"
        self.assertEqual(validate_research(hidden_copy, docket_ids, schema, repo_root=repo_root), [])

        public_copy = copy.deepcopy(research_doc)
        public_copy["memos"][0]["subtitle"] = "TODO_DAVE"
        pub_errs = validate_research(public_copy, docket_ids, schema, repo_root=repo_root)
        self.assertTrue(any("TODO_DAVE" in e for e in pub_errs), f"Expected TODO_DAVE error on public memo, got {pub_errs}")

        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            tmp_data = tmp_root / "data"
            tmp_feeds = tmp_root / "feeds"
            shutil.copytree(repo_root / "data", tmp_data)
            tmp_index = tmp_root / "index.html"
            shutil.copy2(repo_root / "index.html", tmp_index)

            build_feeds(data_dir=tmp_data, feeds_dir=tmp_feeds, index_path=tmp_index)

            scenarios_export = json.loads((tmp_feeds / "scenarios.json").read_text(encoding="utf-8"))
            export_ids = [m["id"] for m in scenarios_export["memos"]]
            self.assertEqual(export_ids, [public_memos[0]["id"]])

            # Ensure hidden memo IDs / titles appear nowhere in feeds/*.xml, scenarios.json, or index.html snapshot
            snapshot_text = tmp_index.read_text(encoding="utf-8")
            all_feed_texts = [p.read_text(encoding="utf-8") for p in tmp_feeds.rglob("*.xml")]
            all_feed_texts.append((tmp_feeds / "scenarios.json").read_text(encoding="utf-8"))
            for hm in hidden_memos:
                for blob in [*all_feed_texts, snapshot_text]:
                    self.assertNotIn(hm["id"], blob)
                    self.assertNotIn(hm["title"], blob)

    def test_verify_queue_contains_upcoming_deadlines_top_signals_and_p03_high(self) -> None:
        from scripts.verify import P03_HIGH_PRIORITY_IDS, build_review_queue, select_top_signals

        repo_root = Path(__file__).resolve().parent.parent
        data_dir = repo_root / "data"
        today = "2026-12-15"
        queue = build_review_queue(data_dir=data_dir, today_iso=today)
        self.assertGreater(len(queue), 0)

        schema = load_schema(data_dir / "schema.json")
        events = json.loads((data_dir / "events.json").read_text(encoding="utf-8"))["events"]
        deadlines = json.loads((data_dir / "deadlines.json").read_text(encoding="utf-8"))["deadlines"]

        queued_dl_ids = {q["id"] for q in queue if q["recordType"] == "deadline"}
        expected_dl_ids = {
            d["id"]
            for d in deadlines
            if d.get("reviewStatus") != "rejected"
            and d.get("status") in ("upcoming", "extended")
            and d.get("date", "") >= today
        }
        self.assertEqual(expected_dl_ids, queued_dl_ids)

        top_sig_ids = {s["ev"]["id"] for s in select_top_signals(events, deadlines, schema, today)}
        queued_sig_ids = {q["id"] for q in queue if q["recordType"] == "signal"}
        self.assertTrue(top_sig_ids.issubset(queued_sig_ids), f"Missing Top Signals in queue: {top_sig_ids - queued_sig_ids}")

        by_id = {q["id"]: q for q in queue}
        for p03_id in P03_HIGH_PRIORITY_IDS:
            self.assertIn(p03_id, by_id)
            self.assertEqual(by_id[p03_id]["priority"], "high")

    def test_verify_persists_across_unchanged_run_and_flags_changed_date_as_pending_revision(self) -> None:
        import shutil
        from scripts.verify import build_review_queue, verify_record

        repo_root = Path(__file__).resolve().parent.parent
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            tmp_data = tmp_root / "data"
            shutil.copytree(repo_root / "data", tmp_data)
            shutil.copy2(repo_root / "index.html", tmp_root / "index.html")
            # Ensure target test deadline starts unverified regardless of live repo verification state
            dl_path = tmp_data / "deadlines.json"
            dl_doc = json.loads(dl_path.read_text(encoding="utf-8"))
            for item in dl_doc["deadlines"]:
                if item["id"] == "dl-2027-01-19-bis-remote-access-comments":
                    item["reviewStatus"] = "needs_review"
                    item["verifiedBy"] = None
                    item["verifiedAt"] = None
            dl_path.write_text(json.dumps(dl_doc, indent=2) + "\n", encoding="utf-8")

            dl_id = "dl-2027-01-19-bis-remote-access-comments"
            res = verify_record(dl_id, "DF", data_dir=tmp_data, rebuild_feeds=True)
            self.assertEqual(res["reviewStatus"], "verified")

            deadlines_before = json.loads((tmp_data / "deadlines.json").read_text(encoding="utf-8"))["deadlines"]
            target_dl = next(d for d in deadlines_before if d["id"] == dl_id)
            orig_url = target_dl["sourceUrl"]
            orig_date = target_dl["date"]

            # 1. Pipeline run on UNCHANGED source leaves record verified
            unchanged_cand = RawCandidate(
                source_id="fr:2026-23529",
                title=target_dl["title"],
                url=orig_url,
                published_date="2026-11-19",
                agency="BIS",
                jurisdiction="Federal (US)",
                raw_text="Comments due January 19, 2027.",
                source_name="Federal Register (BIS)",
                document_id=target_dl.get("documentId", ""),
                comment_deadline=orig_date,
                hint_sector="compute",
            )
            run_pipeline(
                data_dir=tmp_data,
                dry_run=False,
                mock_llm=True,
                allow_mock_write_for_test=True,
                injected_candidates=[unchanged_cand],
                llm_delay_seconds=0,
            )
            deadlines_after_unchanged = json.loads((tmp_data / "deadlines.json").read_text(encoding="utf-8"))["deadlines"]
            dl_after = next(d for d in deadlines_after_unchanged if d["id"] == dl_id)
            self.assertEqual(dl_after["reviewStatus"], "verified")
            self.assertEqual(dl_after["verifiedBy"], "DF")
            self.assertEqual(dl_after["date"], orig_date)

            # 2. Collector reporting a CHANGED date creates a pending revision and does NOT overwrite the verified record
            changed_cand = RawCandidate(
                source_id="fr:2026-23529",
                title=target_dl["title"],
                url=orig_url,
                published_date="2026-11-19",
                agency="BIS",
                jurisdiction="Federal (US)",
                raw_text="Extended comment deadline January 29, 2027.",
                source_name="Federal Register (BIS)",
                document_id=target_dl.get("documentId", ""),
                comment_deadline="2027-01-29",
                hint_sector="compute",
            )
            summary = run_pipeline(
                data_dir=tmp_data,
                dry_run=False,
                mock_llm=True,
                allow_mock_write_for_test=True,
                injected_candidates=[changed_cand],
                llm_delay_seconds=0,
            )
            self.assertEqual(len(summary["pendingRevisions"]), 1)
            deadlines_after_changed = json.loads((tmp_data / "deadlines.json").read_text(encoding="utf-8"))["deadlines"]
            dl_after2 = next(d for d in deadlines_after_changed if d["id"] == dl_id)
            self.assertEqual(dl_after2["reviewStatus"], "verified")
            self.assertEqual(dl_after2["date"], orig_date)

            state_after = json.loads((tmp_data / "state.json").read_text(encoding="utf-8"))
            self.assertTrue(
                any(r["recordId"] == dl_id and r["proposedDate"] == "2027-01-29" for r in state_after.get("pendingRevisions", []))
            )
            q = build_review_queue(data_dir=tmp_data, today_iso="2026-12-15")
            rev_rows = [r for r in q if r["recordType"] == "revision" and r["id"] == dl_id]
            self.assertEqual(len(rev_rows), 1)
            self.assertEqual(rev_rows[0]["priority"], "high")

            # 3. --correct-date updates date, verifies, and logs previousWording to changelog.json
            verify_record(dl_id, "DF", data_dir=tmp_data, correct_date="2027-01-20", rebuild_feeds=True)
            cl = json.loads((tmp_data / "changelog.json").read_text(encoding="utf-8"))["entries"]
            self.assertEqual(cl[0]["recordId"], dl_id)
            self.assertIn(orig_date, cl[0]["previousWording"])

            # 4. --reject hides record from feeds/ICS/snapshot and updates reviewStats
            ev_id = "evt-2026-12-09-pjm-2029-30-bra-opens"
            verify_record(ev_id, "DF", data_dir=tmp_data, reject_reason="Test rejection", rebuild_feeds=True)
            meta = json.loads((tmp_data / "meta.json").read_text(encoding="utf-8"))
            self.assertEqual(meta["reviewStats"]["events"]["rejected"], 1)
            all_xml = (tmp_data / "feeds" / "all.xml").read_text(encoding="utf-8")
            self.assertNotIn(ev_id, all_xml)

    def test_changelog_summaries_present_and_under_25_words(self) -> None:
        repo_root = Path(__file__).resolve().parent.parent
        cl = json.loads((repo_root / "data" / "changelog.json").read_text(encoding="utf-8"))
        for entry in cl["entries"]:
            summary = entry.get("summary")
            self.assertIsInstance(summary, str, f"Missing summary on changelog entry {entry.get('recordId')}")
            words = summary.strip().split()
            self.assertGreater(len(words), 3)
            self.assertLess(len(words), 25, f"Summary >= 25 words on {entry.get('recordId')}: {summary}")

    def test_local_review_console_endpoints_and_csrf_guard(self) -> None:
        import shutil
        import threading
        import urllib.error
        import urllib.request
        from scripts.review_server import create_server

        repo_root = Path(__file__).resolve().parent.parent
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            tmp_data = tmp_root / "data"
            shutil.copytree(repo_root / "data", tmp_data)
            shutil.copy2(repo_root / "index.html", tmp_root / "index.html")
            # Ensure target test deadline starts unverified regardless of live repo verification state
            dl_path = tmp_data / "deadlines.json"
            dl_doc = json.loads(dl_path.read_text(encoding="utf-8"))
            for item in dl_doc["deadlines"]:
                if item["id"] == "dl-2027-01-19-bis-remote-access-comments":
                    item["reviewStatus"] = "needs_review"
                    item["verifiedBy"] = None
                    item["verifiedAt"] = None
            dl_path.write_text(json.dumps(dl_doc, indent=2) + "\n", encoding="utf-8")

            server, token = create_server(port=0, repo_root=tmp_root, data_dir=tmp_data, default_by="DF")
            port = server.server_address[1]
            t = threading.Thread(target=server.serve_forever, daemon=True)
            t.start()
            try:
                base = f"http://127.0.0.1:{port}"
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                html_resp = opener.open(f"{base}/review", timeout=5).read().decode("utf-8")
                self.assertIn("RegWatch Local Admin &amp; Health Console", html_resp)
                self.assertIn(token, html_resp)

                st = json.loads(opener.open(f"{base}/api/state", timeout=5).read().decode("utf-8"))
                self.assertGreater(st["stats"]["eventsActive"], 0)
                self.assertIn("health", st)
                self.assertEqual(len(st["health"]["dimensions"]), 4)

                health_api = json.loads(opener.open(f"{base}/api/health", timeout=5).read().decode("utf-8"))
                self.assertIn(health_api["overallStatus"], ("ok", "warn", "critical"))
                self.assertGreater(len(health_api["collectors"]), 10)

                # Missing CSRF token on /api/health/links must be rejected with 403
                bad_links_req = urllib.request.Request(
                    f"{base}/api/health/links",
                    data=b"{}",
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as links_ctx:
                    opener.open(bad_links_req, timeout=5)
                self.assertEqual(links_ctx.exception.code, 403)

                # Missing CSRF token on /api/moderate must be rejected with 403
                bad_req = urllib.request.Request(
                    f"{base}/api/moderate",
                    data=json.dumps({"id": "dl-2027-01-19-bis-remote-access-comments", "action": "fix_date", "date": "2027-01-22"}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with self.assertRaises(urllib.error.HTTPError) as ctx:
                    opener.open(bad_req, timeout=5)
                self.assertEqual(ctx.exception.code, 403)

                # Valid token fixes deadline date without setting a public 'verified' status
                fix_req = urllib.request.Request(
                    f"{base}/api/moderate",
                    data=json.dumps({"id": "dl-2027-01-19-bis-remote-access-comments", "action": "fix_date", "date": "2027-01-22"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "X-Review-Token": token},
                    method="POST",
                )
                res_fix = json.loads(opener.open(fix_req, timeout=10).read().decode("utf-8"))
                self.assertTrue(res_fix["ok"])
                self.assertEqual(res_fix["result"]["date"], "2027-01-22")
                self.assertNotEqual(res_fix["result"]["reviewStatus"], "verified")

                # Hiding an event increments eventsHidden, and restoring brings it back
                hide_req = urllib.request.Request(
                    f"{base}/api/moderate",
                    data=json.dumps(
                        {
                            "id": "evt-2026-12-09-pjm-2029-30-bra-opens",
                            "action": "hide",
                            "reason": "Local console test hide",
                        }
                    ).encode("utf-8"),
                    headers={"Content-Type": "application/json", "X-Review-Token": token},
                    method="POST",
                )
                res_hide = json.loads(opener.open(hide_req, timeout=10).read().decode("utf-8"))
                self.assertEqual(res_hide["result"]["reviewStatus"], "rejected")
                st2 = json.loads(opener.open(f"{base}/api/state", timeout=5).read().decode("utf-8"))
                self.assertEqual(st2["stats"]["eventsHidden"], st["stats"]["eventsHidden"] + 1)

                restore_req = urllib.request.Request(
                    f"{base}/api/moderate",
                    data=json.dumps({"id": "evt-2026-12-09-pjm-2029-30-bra-opens", "action": "restore"}).encode("utf-8"),
                    headers={"Content-Type": "application/json", "X-Review-Token": token},
                    method="POST",
                )
                res_rest = json.loads(opener.open(restore_req, timeout=10).read().decode("utf-8"))
                self.assertEqual(res_rest["result"]["reviewStatus"], "needs_review")
                st3 = json.loads(opener.open(f"{base}/api/state", timeout=5).read().decode("utf-8"))
                self.assertEqual(st3["stats"]["eventsHidden"], st["stats"]["eventsHidden"])
            finally:
                server.shutdown()
                server.server_close()

    def test_bpa_federal_register_collector_and_spp_el26_68_ics(self) -> None:
        from scripts.build_feeds import build_ics_calendar

        sources_doc = json.loads((DATA_DIR / "sources.json").read_text(encoding="utf-8"))
        keywords_cfg = sources_doc["keywords"]
        bpa_collectors = [c for c in sources_doc["collectors"] if c.get("id") == "federal-register-bpa"]
        self.assertEqual(len(bpa_collectors), 1)
        bpa_cfg = bpa_collectors[0]
        self.assertEqual(bpa_cfg.get("agencySlug"), "bonneville-power-administration")
        self.assertEqual(bpa_cfg.get("agency"), "BPA")

        fake_fr = {
            "results": [
                {
                    "document_number": "2027-03110",
                    "title": "BP-27R Rate Case and TC-27R Tariff Proceeding; SPRINT and PLAID Large-Load Non-Firm Service",
                    "publication_date": "2027-02-15",
                    "html_url": "https://www.federalregister.gov/documents/2027/02/15/2027-03110/bp-27r-tc-27r-sprint-plaid",
                    "abstract": "Bonneville Power Administration initiates expedited TC-27R and BP-27R proceedings for SPRINT and PLAID large load interconnection.",
                    "type": "Notice",
                    "comments_close_on": "2027-03-17",
                }
            ]
        }
        cands = parse_federal_register_payload(
            payload=fake_fr,
            agency="BPA",
            jurisdiction="Federal / Pacific Northwest",
            hint_sector="power",
        )
        self.assertEqual(len(cands), 1)
        self.assertEqual(cands[0].agency, "BPA")
        self.assertEqual(cands[0].comment_deadline, "2027-03-17")
        passed_bpa, _, _ = pre_score_candidate(cands[0], keywords_cfg)
        self.assertTrue(passed_bpa, "BPA SPRINT/PLAID TC-27R notice must pass pre-filter")

        # Verify BPA Dec 16 09:00 PT -> 17:00Z and SPP EL26-68 Dec 21 17:00 ET -> 22:00Z in ICS
        dls = json.loads((DATA_DIR / "deadlines.json").read_text(encoding="utf-8"))["deadlines"]
        ics_txt = build_ics_calendar("BPA & SPP TZ Test", dls, "2026-12-15T21:00:00Z").decode("utf-8")
        self.assertIn("DTSTART:20261216T170000Z", ics_txt)
        self.assertIn("DTSTART:20261221T220000Z", ics_txt)

    def test_health_check_detects_entropy_signals_and_renders_markdown(self) -> None:
        import shutil
        from scripts.health_check import render_health_markdown, run_health_check

        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            tmp_data = tmp_root / "data"
            tmp_data.mkdir()
            _copy_data_dir(tmp_data)
            shutil.copy2(ROOT_DIR / "index.html", tmp_root / "index.html")

            # Inject synthetic entropy signals: stale pipeline (>72h), silent-zero collector (15 runs),
            # overdue active deadline, passed venue checkpoint, and a broken link report.
            status_path = tmp_data / "status.json"
            status_doc = json.loads(status_path.read_text(encoding="utf-8"))
            status_doc["lastPipelineRun"] = "2026-12-10T12:00:00Z"
            pjm_health = status_doc["collectorHealth"].setdefault("pjm-rss-news", {})
            pjm_health["status"] = "ok"
            pjm_health["consecutiveFailures"] = 0
            pjm_health["consecutiveZeroRuns"] = 15
            status_path.write_text(json.dumps(status_doc, indent=2) + "\n", encoding="utf-8")

            dl_path = tmp_data / "deadlines.json"
            dl_doc = json.loads(dl_path.read_text(encoding="utf-8"))
            dl_doc["deadlines"][0]["date"] = "2026-12-01"
            dl_doc["deadlines"][0]["status"] = "upcoming"
            dl_path.write_text(json.dumps(dl_doc, indent=2) + "\n", encoding="utf-8")

            mat_path = tmp_data / "matrix.json"
            mat_doc = json.loads(mat_path.read_text(encoding="utf-8"))
            mat_doc["computeDerivativesMatrix"][0]["nextCheckpoint"] = "2026-12-01"
            mat_doc["computeDerivativesMatrix"][0]["statusCategory"] = "pending"
            mat_path.write_text(json.dumps(mat_doc, indent=2) + "\n", encoding="utf-8")

            fake_links = {
                "totalChecked": 50,
                "okCount": 48,
                "warnCount": 1,
                "brokenCount": 1,
                "broken": [{"url": "https://example.gov/dead.pdf", "status": "HTTP 404", "refs": ["evt-1"]}],
                "warn": [{"url": "https://example.gov/waf.pdf", "status": "HTTP 403 (WAF/bot-block)", "refs": ["evt-2"]}],
            }

            report = run_health_check(
                data_dir=tmp_data,
                repo_root=tmp_root,
                as_of=datetime(2026, 12, 15, 18, 0, 0, tzinfo=timezone.utc),
                link_report=fake_links,
            )
            codes = {f["code"] for f in report["findings"]}
            self.assertEqual(report["overallStatus"], "critical")
            self.assertTrue(report["alertRecommended"])
            self.assertIn("PIPELINE_STALE_CRITICAL", codes)
            self.assertIn("COLLECTOR_SILENT_ZERO", codes)
            self.assertIn("DEADLINE_OVERDUE", codes)
            self.assertIn("PASSED_VENUE_CHECKPOINT", codes)
            self.assertIn("BROKEN_EXTERNAL_LINKS", codes)
            self.assertEqual(len(report["dimensions"]), 5)

            md = render_health_markdown(report)
            self.assertIn("RegWatch System Health Scorecard — RED (Action Needed)", md)
            self.assertIn("External Source Links", md)
            self.assertIn("https://example.gov/dead.pdf", md)

    def test_verification_harness_quote_auditor_and_credit_analyzer(self) -> None:
        from scripts.analyze_credit_tape import analyze_credit_tape, compute_dominion_collateral, compute_ytm_pct
        from scripts.audit_quotes import audit_deal_quotes, normalize_text
        from scripts.validate import validate_credit_deals

        deals_doc = json.loads((DATA_DIR / "credit_deals.json").read_text(encoding="utf-8"))
        dockets_doc = json.loads((DATA_DIR / "dockets.json").read_text(encoding="utf-8"))
        docket_ids = {d["id"] for d in dockets_doc["dockets"]}

        # 1. Upgraded quote-locked schema validates cleanly on real data
        self.assertEqual(validate_credit_deals(deals_doc, docket_ids), [])

        # 2. Schema validator catches silent defaults & missing source_quotes
        bad_doc = copy.deepcopy(deals_doc)
        bad_doc["deals"][1]["source_quotes"].pop("issue_price", None)
        bad_doc["deals"][0]["tenant_name"] = "Phantom Tenant"  # tenant_disclosure is 'undisclosed'
        bad_errs = validate_credit_deals(bad_doc, docket_ids)
        self.assertTrue(any("issue_price" in e for e in bad_errs), f"Expected missing issue_price quote error: {bad_errs}")
        self.assertTrue(any("tenant_disclosure='undisclosed'" in e for e in bad_errs), f"Expected tenant conflict error: {bad_errs}")

        # 3. Quote auditor matches verbatim quotes with curly/straight quote & whitespace normalization, rejects fabricated quotes
        sample_deal = {
            "id": "deal-test-1",
            "ticker": "TEST",
            "source_quotes": {
                "issue_price": "The Notes were issued at a price equal to 99.250% of their principal amount.",
                "fabricated": "This sentence does not appear in the SEC filing.",
            },
            "use_of_proceeds_quote": "to fund a debt service reserve account",
        }
        filing_text = normalize_text(
            "On May 6, 2026, the Issuer closed its offering. The Notes were issued at a price\n"
            "equal to  99.250%  of their principal amount. Proceeds will be used to fund a debt service reserve account."
        )
        audit_res = audit_deal_quotes(sample_deal, [("https://www.sec.gov/test.htm", filing_text)])
        self.assertEqual(audit_res["passed"], 2)
        self.assertEqual(audit_res["failed"], 1)

        # 4. Deterministic analysis packet verifies key invariants and currency/unit guards
        packet = analyze_credit_tape(deals_doc)
        self.assertEqual(packet["headline"]["total_filings"], 30)
        self.assertEqual(packet["headline"]["unique_issuers"], 13)
        self.assertAlmostEqual(packet["headline"]["total_volume_usd_m"], 69197.6, places=2)
        self.assertAlmostEqual(packet["geography"]["strict_ercot_single_project"]["amount_usd_m"], 14167.0, places=2)
        self.assertEqual(packet["geography"]["strict_ercot_single_project"]["count"], 5)

        # EUR DLR deal is segregated from USD project yield ladder; IREN is marked issue_price_not_disclosed
        self.assertEqual(len(packet["eur_corporate_yield_ladder"]), 1)
        self.assertAlmostEqual(packet["eur_corporate_yield_ladder"][0]["ytm_pct"], 5.22, places=2)
        self.assertEqual(len(packet["undisclosed_issue_price_fixed_tranches"]), 1)
        self.assertEqual(packet["undisclosed_issue_price_fixed_tranches"][0]["ytm_status"], "issue_price_not_disclosed")

        # CoreWeave DDTL 5.5 -> 4.5 comparison explicitly records weaker lender protections
        cw = packet["coreweave_ddtl_comparison"]
        self.assertEqual(cw["spread_delta_bps"], -250)
        self.assertEqual(cw["guarantee_direction_for_lenders"], "weaker_for_lenders")
        self.assertEqual(cw["dscr_direction_for_lenders"], "weaker_for_lenders_looser_for_borrower")
        self.assertAlmostEqual(cw["hypothetical_annual_interest_diff_usd_m"], 108.675, places=3)

        # Unit-safety guard: refusing to treat IT MW as utility MW without explicit PUE
        with self.assertRaises(ValueError):
            compute_dominion_collateral(basis="order_mw", it_mw=150)
        dom_order = compute_dominion_collateral(basis="order_mw", utility_mw=150)
        self.assertAlmostEqual(dom_order["non_exempt_collateral_usd_m"], 225.0, places=2)
        self.assertAlmostEqual(dom_order["exempt_70pct_collateral_usd_m"], 67.5, places=2)
        dom_tariff = compute_dominion_collateral(basis="tariff_mva", utility_mw=150, power_factor=0.95)
        self.assertAlmostEqual(dom_tariff["non_exempt_collateral_usd_m"], 236.84, places=2)
        self.assertAlmostEqual(compute_ytm_pct(7.75, 99.25, 5.024, freq=2), 7.9339, places=3)

    def test_harness_v2_value_consistency_dual_diff_causal_lint_and_redteam_bundle(self) -> None:
        from scripts.audit_quotes import audit_value_quote_consistency
        from scripts.diff_extractions import build_blind_template, diff_extractions
        from scripts.lint_report import lint_markdown_report

        deals_doc = json.loads((DATA_DIR / "credit_deals.json").read_text(encoding="utf-8"))

        # 1. Layer 2 Value-vs-Quote Consistency catches mismatched numbers even when quote is verbatim
        good_deal = copy.deepcopy(deals_doc["deals"][0])  # CoreWeave DDTL 4.5 (min_dscr=1.15)
        v_checks, _ = audit_value_quote_consistency(good_deal)
        self.assertTrue(all(c["passed"] for c in v_checks), f"Expected all value checks to pass: {v_checks}")

        bad_val_deal = copy.deepcopy(good_deal)
        bad_val_deal["min_dscr"] = 1.35  # Quote says 1.15x!
        bad_checks, _ = audit_value_quote_consistency(bad_val_deal)
        self.assertTrue(
            any(c["field"] == "min_dscr" and not c["passed"] for c in bad_checks),
            f"Expected min_dscr value mismatch to fail: {bad_checks}",
        )

        # 2. Blind extraction template strips all Model A values; dual-extraction differ catches omissions & conflicts
        tpl = build_blind_template(deals_doc)
        self.assertEqual(len(tpl["deals"]), len(deals_doc["deals"]))
        self.assertIsNone(tpl["deals"][0]["min_dscr"])
        self.assertIsNone(tpl["deals"][0]["tenant_name"])

        primary_stub = {
            "deals": [
                {
                    "id": "deal-1",
                    "ticker": "GLXY",
                    "tenant_name": None,
                    "tenant_disclosure": "undisclosed",
                    "min_dscr": None,
                    "issue_price": 100.0,
                    "site_locations": [],
                }
            ]
        }
        secondary_stub = {
            "deals": [
                {
                    "id": "deal-1",
                    "ticker": "GLXY",
                    "tenant_name": "CoreWeave, Inc.",
                    "tenant_disclosure": "named",
                    "min_dscr": 1.35,
                    "issue_price": 99.5,
                    "site_locations": ["Dickens County, Texas"],
                }
            ]
        }
        diff_res = diff_extractions(primary_stub, secondary_stub)
        self.assertFalse(diff_res["all_agreed"])
        self.assertEqual(diff_res["summary"]["OMISSION_PRIMARY"], 4)  # tenant_name, tenant_disclosure, min_dscr, site_locations
        self.assertEqual(diff_res["summary"]["VALUE_CONFLICT"], 1)  # issue_price 100.0 vs 99.5

        # 3. Mechanical causal-language linter flags uncited causal prose, dangling Claim IDs, and premature bylines
        bad_md = (
            "DRAFT — UNVERIFIED\n\n"
            "By Dave Friedman\n\n"
            "Spreads compressed because the covenants got tighter.\n\n"
            "Fake citation [Q:nonexistent-deal:min_dscr] fails.\n"
        )
        lint_bad = lint_markdown_report(bad_md, deals_doc, published=False)
        self.assertFalse(lint_bad["passed"])
        self.assertEqual(lint_bad["uncited_causal_count"], 1)
        self.assertEqual(lint_bad["dangling_claim_count"], 1)
        self.assertTrue(any(v["kind"] == "SELF_CERT_OR_BYLINE" for v in lint_bad["violations"]))

        good_md = (
            "> DRAFT — UNVERIFIED MODEL OUTPUT\n\n"
            "DDTL 4.5 carries a 1.15x floor because the filing states a 1.15x covenant "
            "([8-K](https://www.sec.gov/Archives/edgar/data/1769628/000176962826000496/crwv-20261211.htm)<!-- [Q:deal-2026-12-14-crwv-ddtl-45-4347m:min_dscr] -->).\n\n"
            "<!-- HYPOTHESIS_START -->\n"
            "Spreads may have compressed because of a stronger redacted customer contract.\n"
            "<!-- HYPOTHESIS_END -->\n"
        )
        lint_good = lint_markdown_report(good_md, deals_doc, published=False)
        self.assertTrue(lint_good["passed"], f"Expected clean report to pass lint: {lint_good}")
        self.assertEqual(lint_good["valid_claim_ids"], 1)
        self.assertEqual(lint_good["causal_with_claim_id"], 1)
        self.assertEqual(lint_good["causal_in_hypothesis_block"], 1)

        # 4. Heading causal lint ('anchors'), local file:/// ban, editorial fluff ban, and prose-number checker
        from scripts.analyze_credit_tape import analyze_credit_tape
        from scripts.check_report_numbers import check_report_numbers

        packet = analyze_credit_tape(deals_doc)
        # Verify fixed ex-Oracle Corporate/Unsecured share ($18,920.6M / $59,197.6M = 31.96%, NOT unadjusted numerator!)
        corp_bucket = packet["breakdowns"]["by_collateral_type"]["Corporate / Unsecured"]
        self.assertAlmostEqual(corp_bucket["amount_ex_oracle_usd_m"], 18920.6, places=2)
        self.assertAlmostEqual(corp_bucket["share_of_non_oracle_pct"], 31.96, places=2)

        heading_bad_md = (
            "> DRAFT — UNVERIFIED\n\n"
            "### 1. Tenant Credit Quality Anchors Yield Dispersion\n\n"
            "See [local](file:///C:/Users/dave/test.md) for a remarkable 52.76% ex-Oracle share.\n"
        )
        lint_hdg = lint_markdown_report(heading_bad_md, deals_doc, published=False)
        self.assertFalse(lint_hdg["passed"])
        kinds = {v["kind"] for v in lint_hdg["violations"]}
        self.assertIn("UNCITED_CAUSAL_CLAIM", kinds)
        self.assertIn("LOCAL_FILESYSTEM_LINK", kinds)
        self.assertIn("EDITORIAL_FLUFF", kinds)

        num_bad = check_report_numbers(heading_bad_md, packet, deals_doc)
        self.assertFalse(num_bad["passed"])
        self.assertTrue(any(v["token"] == "52.76%" for v in num_bad["violations"]))

        num_good = check_report_numbers(
            "Corporate / Unsecured debt ex-Oracle totals $18.921B (31.96% of the $59.198B ex-Oracle tape).",
            packet,
            deals_doc,
        )
        self.assertTrue(num_good["passed"], f"Expected accurate packet numbers to pass: {num_good}")

        # Prose-rounding whitelist: accept rounded $69.2B, 66%, 395 bps while still rejecting unbacked 53% / $55.0B
        num_rounded = check_report_numbers(
            "The $69.2B tape ($59.2B ex-Oracle) spans 395 bps with a 66% ($989M) escrow and $14.2B (24%) in ERCOT.",
            packet,
            deals_doc,
        )
        self.assertTrue(num_rounded["passed"], f"Expected rounded prose figures to pass: {num_rounded}")
        num_rounded_bad = check_report_numbers(
            "Corporate share is 53% totaling $55.0B.",
            packet,
            deals_doc,
        )
        self.assertFalse(num_rounded_bad["passed"])
        self.assertEqual(num_rounded_bad["violation_count"], 2)

    def test_lint_report_concision_budget_and_editorial_hygiene(self) -> None:
        from scripts.lint_report import lint_markdown_report

        deals_doc = json.loads((DATA_DIR / "credit_deals.json").read_text(encoding="utf-8"))

        # Build a bloated report tripping every mechanical concision / hygiene check
        long_summary = " ".join(["word"] * 270)
        long_method = " ".join(["method"] * 215)
        big_table_rows = "\n".join(f"| Row {i} | $10M |" for i in range(1, 13))
        bloated_md = (
            "> [!WARNING]\n> **DRAFT — UNVERIFIED MODEL OUTPUT**\n\n"
            "# Test Report\n"
            "**Status:** Model Draft (v2.1) — Test Case #9\n\n"
            "## Executive Summary\n\n"
            f"{long_summary}\n\n"
            "<!-- HYPOTHESIS_START -->\nBox inside summary.\n<!-- HYPOTHESIS_END -->\n\n"
            "## 1. Methodology & Scope Limits\n\n"
            f"{long_method}\n\n"
            "## 2. Findings\n\n"
            "Total volume is $51.489B across project_notes and 100.0005 MW.\n"
            "Escrow holds $989M in cash. Again $989M sits at GS. Third mention of $989M here.\n"
            "This filing is absent from this bundle. Another fact is not in this bundle.\n\n"
            "| Scenario | Value |\n|---|---|\n"
            f"{big_table_rows}\n"
        )
        res = lint_markdown_report(bloated_md, deals_doc, published=False, enforce_budget=True, max_words=450)
        self.assertFalse(res["passed"])
        kinds = {v["kind"] for v in res["violations"]}
        for expected in (
            "TOTAL_WORD_BUDGET",
            "EXEC_SUMMARY_WORD_BUDGET",
            "EXEC_SUMMARY_CALLOUT",
            "METHODOLOGY_WORD_BUDGET",
            "TABLE_ROW_BUDGET",
            "INTERNAL_FIELD_LEAKAGE",
            "HARNESS_DEMO_LABEL",
            "PROSE_FALSE_PRECISION",
            "PROSE_NUMBER_REPETITION",
            "SCATTERED_BUNDLE_DISCLAIMER",
        ):
            self.assertIn(expected, kinds, f"Expected concision violation '{expected}', got {sorted(kinds)}")

        # Opting out (--no-budget) skips concision checks while preserving causal/draft checks
        res_opt_out = lint_markdown_report(bloated_md, deals_doc, published=False, enforce_budget=False)
        self.assertTrue(res_opt_out["passed"], f"Expected enforce_budget=False to skip concision checks: {res_opt_out}")

        # Topic --evidence-json validation & em-dash word splitting
        from scripts.lint_report import _rendered_word_count

        self.assertEqual(_rendered_word_count("alpha\u2014beta gamma"), 3)
        ev_doc = {"documents": [{"doc_id": "custom_10q", "quotes": {"valid_key": "exact text"}}]}
        ev_ok = lint_markdown_report(
            "> [!WARNING]\n> **DRAFT**\n\n# Topic\n\n## Executive Summary\n\nResult driven by contract<!-- [REG:custom_10q:valid_key] -->.\n",
            deals_doc,
            evidence_doc=ev_doc,
            published=False,
        )
        self.assertTrue(ev_ok["passed"], f"Expected valid evidence_doc claim to pass: {ev_ok}")
        ev_bad = lint_markdown_report(
            "> [!WARNING]\n> **DRAFT**\n\n# Topic\n\n## Executive Summary\n\nResult<!-- [REG:custom_10q:missing_key] -->.\n",
            deals_doc,
            evidence_doc=ev_doc,
            published=False,
        )
        self.assertFalse(ev_bad["passed"])
        self.assertEqual(ev_bad["dangling_claim_count"], 1)

    def test_lint_report_v24_framing_cues_and_scope_budget(self) -> None:
        from scripts.lint_report import lint_markdown_report

        deals_doc = {"deals": []}
        # High-risk overclaim / framing cues must fail unless cited or fenced
        bad_framing = (
            "> [!WARNING]\n> **DRAFT**\n\n"
            "# Sample Title\n\n"
            "## Executive Summary\n\n"
            "This natural experiment isolates construction risk.\n"
            "Company A is the sole public REIT with project loans.\n"
            "Developers pay wider spreads despite first-priority liens.\n"
        )
        res = lint_markdown_report(bad_framing, deals_doc, published=False)
        self.assertFalse(res["passed"])
        self.assertEqual(res["uncited_causal_count"], 3)

        # Scope, Basis & Limits H2 heading must be captured by max_methodology_words budget
        long_scope = (
            "> [!WARNING]\n> **DRAFT**\n\n"
            "# Sample Title\n\n"
            "## 1. Scope, Basis & Limits\n\n"
            + ("word " * 210)
            + "\n"
        )
        res_scope = lint_markdown_report(long_scope, deals_doc, published=False, max_methodology_words=200)
        self.assertFalse(res_scope["passed"])
        kinds = {v["kind"] for v in res_scope["violations"]}
        self.assertIn("METHODOLOGY_WORD_BUDGET", kinds)
        self.assertGreater(res_scope["budget_metrics"]["methodology_words"], 200)

    def test_weekly_cross_reference_digest_and_dc_comps_validation(self) -> None:
        from scripts.validate import validate_dc_loans_comps, validate_weekly_digest

        comps_doc = json.loads((DATA_DIR / "dc_loans_comps.json").read_text(encoding="utf-8"))
        self.assertEqual(validate_dc_loans_comps(comps_doc), [])
        self.assertEqual(len(comps_doc["issuers"]), 9)
        self.assertEqual(len(comps_doc["bridges2026"]), 4)

        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            _copy_data_dir(tdir)
            for extra in ("credit_deals.json", "dc_loans_comps.json"):
                (tdir / extra).write_text((DATA_DIR / extra).read_text(encoding="utf-8"), encoding="utf-8")
            ref_dt = datetime(2026, 12, 20, 12, 0, tzinfo=timezone.utc)
            out_md = build_weekly_digest(data_dir=tdir, out_dir=tdir / "digests", reference_date=ref_dt)
            out_json = tdir / "weekly_digest.json"
            self.assertTrue(out_md.exists())
            self.assertTrue(out_json.exists())

            digest_md = out_md.read_text(encoding="utf-8")
            self.assertIn("## Candidate Signals & Research Leads (Top Triage)", digest_md)
            self.assertIn("## Filing → Credit Cross-Reference Radar", digest_md)
            self.assertIn("## SEC Credit Tape & Issuer Comp-Table Radar", digest_md)

            digest_doc = json.loads(out_json.read_text(encoding="utf-8"))
            self.assertEqual(validate_weekly_digest(digest_doc), [])
            self.assertGreaterEqual(len(digest_doc["candidateLeads"]), 3)
            self.assertGreaterEqual(len(digest_doc["regulatoryCreditCrossRefs"]), 3)

            # Comp-table refresh triggers must only flag filings published AFTER baseline 10-Q filingDate
            trig_tickers = {t["ticker"] for t in digest_doc["compTableRefreshTriggers"]}
            self.assertIn("APLD", trig_tickers)
            self.assertIn("CORZ", trig_tickers)
            for t in digest_doc["compTableRefreshTriggers"]:
                self.assertGreater(t["filingDate"], t["compBaselineFilingDate"])

    def test_pre_draft_entity_and_bucket_parity_matrix_gate(self) -> None:
        from scripts.check_parity_matrix import check_parity_matrix, render_parity_markdown

        evidence_doc = {
            "documents": [
                {"doc_id": "dlr_10q", "ticker": "DLR", "quotes": {"carver": "$726M assumed", "sec": "Secured"}},
                {"doc_id": "irm_10q", "ticker": "IRM", "quotes": {"va_loans": "$1,283M VA loans", "sec": "Secured"}},
                {"doc_id": "apld_10q", "ticker": "APLD", "quotes": {"guar": "Parent guarantees bridge"}},
                {"doc_id": "wulf_10q", "ticker": "WULF", "quotes": {"cov": "$100M liquidity covenant"}},
            ]
        }

        # Failing matrix: missing WULF entity, unquoted attribute, unbounded borderline bucket, overgeneralized cohort claim
        bad_matrix = {
            "topic": "DC Loans Parity Regression",
            "declared_buckets": ["single_site_dc_loans", "secured_other"],
            "compared_attributes": ["parent_guarantee", "collateral_priority"],
            "entities": [
                {
                    "entity_id": "DLR",
                    "cohort": "REIT",
                    "period_end": "2026-09-30",
                    "measurement_basis": "gross_principal_usd",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {
                        "parent_guarantee": {"value": "not_disclosed", "quote_ref": None},
                        "collateral_priority": {"value": "unsecured_corp", "quote_ref": "dlr_10q:missing_key"},
                    },
                    "borderline_reclassifications": [
                        {
                            "item": "Carver JV + Teraco loans",
                            "current_bucket": "secured_other",
                            "alternate_bucket": "single_site_dc_loans",
                            "symmetric_bound_computed": False,
                            "quote_ref": "dlr_10q:carver",
                        }
                    ],
                },
                {
                    "entity_id": "IRM",
                    "cohort": "REIT",
                    "period_end": "2026-09-30",
                    "measurement_basis": "gross_principal_usd",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {
                        "parent_guarantee": {"value": "sub_guarantees"},
                    },
                },
                {
                    "entity_id": "APLD",
                    "cohort": "HPC_DEV",
                    "period_end": "2026-08-31",
                    "measurement_basis": "gross_principal_usd",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {
                        "parent_guarantee": {"value": "full_parent_guarantee", "quote_ref": "apld_10q:guar"},
                        "collateral_priority": {"value": "not_disclosed", "quote_ref": None},
                    },
                },
            ],
            "cohort_claims": [
                {
                    "claim_id": "bad_all_reits",
                    "cohort": "REIT",
                    "attribute": "parent_guarantee",
                    "asserted_scope": "all",
                    "expected_matching_value": "sub_guarantees",
                }
            ],
        }

        bad_res = check_parity_matrix(bad_matrix, evidence_doc=evidence_doc)
        self.assertFalse(bad_res["passed"])
        kinds = {v["kind"] for v in bad_res["violations"]}
        for expected_kind in (
            "MISSING_ENTITY",
            "MISSING_ATTRIBUTE",
            "UNQUOTED_ATTRIBUTE",
            "DANGLING_QUOTE_REF",
            "UNBOUNDED_BORDERLINE_BUCKET",
            "COHORT_OVERGENERALIZATION",
        ):
            self.assertIn(expected_kind, kinds, f"Expected violation '{expected_kind}', got {sorted(kinds)}")

        # Passing matrix with symmetric bound, complete entities, exact partial claim, and mixed-period/flow disclosures
        good_matrix = {
            "topic": "DC Loans Parity Clean",
            "declared_buckets": ["single_site_dc_loans", "secured_other"],
            "compared_attributes": ["parent_guarantee"],
            "entities": [
                {
                    "entity_id": "DLR",
                    "cohort": "REIT",
                    "period_end": "2026-09-30",
                    "measurement_basis": "gross_principal_usd",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {"parent_guarantee": {"value": "not_disclosed", "quote_ref": None}},
                    "borderline_reclassifications": [
                        {
                            "item": "Carver JV + Teraco loans",
                            "current_bucket": "secured_other",
                            "alternate_bucket": "single_site_dc_loans",
                            "symmetric_bound_computed": True,
                            "quote_ref": "dlr_10q:carver",
                        }
                    ],
                },
                {
                    "entity_id": "IRM",
                    "cohort": "REIT",
                    "period_end": "2026-09-30",
                    "measurement_basis": "gross_principal_usd",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {"parent_guarantee": {"value": "not_disclosed", "quote_ref": None}},
                },
                {
                    "entity_id": "APLD",
                    "cohort": "HPC_DEV",
                    "period_end": "2026-08-31",
                    "measurement_basis": "gross_principal_usd",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {"parent_guarantee": {"value": "full_parent_guarantee", "quote_ref": "apld_10q:guar"}},
                    "intra_period_or_post_period_flows": [{"item": "Repaid bridge", "flow_type": "intra_period"}],
                },
                {
                    "entity_id": "WULF",
                    "cohort": "HPC_DEV",
                    "period_end": "2026-09-30",
                    "measurement_basis": "gross_principal_usd",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {"parent_guarantee": {"value": "covenant_only", "quote_ref": "wulf_10q:cov"}},
                },
            ],
            "cohort_claims": [
                {
                    "claim_id": "exact_dev_bridges",
                    "cohort": "HPC_DEV",
                    "attribute": "parent_guarantee",
                    "asserted_scope": "partial",
                    "expected_matching_value": "full_parent_guarantee",
                    "stated_count": 1,
                    "total_in_cohort": 2,
                }
            ],
        }
        good_res = check_parity_matrix(good_matrix, evidence_doc=evidence_doc)
        self.assertTrue(good_res["passed"], f"Expected clean parity matrix to pass: {good_res['violations']}")
        self.assertEqual(good_res["cohort_truth_tables"]["HPC_DEV"]["attributes"]["parent_guarantee"]["status"], "MIXED")
        disc_kinds = {d["kind"] for d in good_res["scope_disclosures_required"]}
        self.assertIn("SYMMETRIC_BUCKET_BOUND", disc_kinds)
        self.assertIn("MIXED_PERIOD_END", disc_kinds)
        self.assertIn("STOCK_VS_FLOW_CAVEAT", disc_kinds)
        md = render_parity_markdown(good_res)
        self.assertIn("**Gate Status:** PASSED", md)
        self.assertIn("**MIXED**", md)

    def test_harness_v26_beneficiary_subject_basis_docket_and_blindness(self) -> None:
        from scripts.build_redteam_bundle import REDTEAM_INSTRUCTIONS, check_instructions_blindness
        from scripts.check_parity_matrix import check_parity_matrix, render_parity_markdown
        from scripts.lint_report import lint_markdown_report

        evidence_doc = {
            "documents": [
                {
                    "doc_id": "apld_10k",
                    "ticker": "APLD",
                    "quotes": {
                        "base_electron_miso": "Base Electron generation plant supplies power into the MISO region.",
                        "sla_remedy": "Customer receives rent credits or termination rights upon repeated SLA failures.",
                    },
                },
                {
                    "doc_id": "crwv_10q",
                    "ticker": "CRWV",
                    "quotes": {
                        "ny_pause": "Governor of New York issued an executive order pausing permits for 50 MW sites.",
                    },
                },
            ]
        }

        bad_matrix = {
            "topic": "Harness v2.6 Catch Test",
            "compared_attributes": ["sla_remedy", "grid_iso"],
            "directional_attributes": ["sla_remedy"],
            "entities": [
                {
                    "entity_id": "APLD",
                    "cohort": "landlords",
                    "period_end": "2026-08-31",
                    "measurement_basis": "critical_it_mw",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {
                        "sla_remedy": {"value": "rent_credits", "quote_ref": "apld_10k:sla_remedy"},
                        "grid_iso": {
                            "value": "MISO",
                            "quote_ref": "apld_10k:base_electron_miso",
                            "subject_tokens": ["Polaris Forge 1", "Ellendale"],
                        },
                    },
                },
                {
                    "entity_id": "CRWV",
                    "cohort": "tenant",
                    "period_end": "2026-09-30",
                    "measurement_basis": "unspecified_gw",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {
                        "sla_remedy": {"value": "not_applicable"},
                        "grid_iso": {"value": "not_disclosed"},
                    },
                },
            ],
            "basis_assertions": [
                {
                    "metric_id": "mapped_gross_share",
                    "operation": "ratio",
                    "numerator_basis": "whole_site_gross_mw",
                    "denominator_basis": "unspecified_contracted_gw",
                    "asserted_direction": "lower_bound",
                    "basis_mismatch_disclosed": True,
                },
                {
                    "metric_id": "debt_plus_leases",
                    "operation": "sum",
                    "term_bases": ["debt_principal_ex_interest", "undiscounted_leases_incl_interest"],
                    "basis_mismatch_disclosed": False,
                },
            ],
        }

        bad_res = check_parity_matrix(bad_matrix, evidence_doc=evidence_doc)
        self.assertFalse(bad_res["passed"])
        kinds = {v["kind"] for v in bad_res["violations"]}
        for expected in (
            "MISSING_BENEFICIARY",
            "QUOTE_SUBJECT_MISMATCH",
            "INCOMPATIBLE_BASIS_BOUND",
            "MIXED_BASIS_SUM_UNDISCLOSED",
        ):
            self.assertIn(expected, kinds, f"Expected {expected}, got {sorted(kinds)}")
        # Single-entity cohort should be labeled SINGLE_ENTITY (not MIXED) and preserve not_applicable
        self.assertEqual(bad_res["cohort_truth_tables"]["tenant"]["attributes"]["sla_remedy"]["status"], "SINGLE_ENTITY")
        self.assertIn("not_applicable", bad_res["cohort_truth_tables"]["tenant"]["attributes"]["sla_remedy"]["distribution"])

        # Clean v2.6 matrix passes with explicit beneficiary, matching subject token, and disclosed symmetric range
        good_matrix = {
            "topic": "Harness v2.6 Clean",
            "compared_attributes": ["sla_remedy", "grid_iso"],
            "directional_attributes": ["sla_remedy"],
            "entities": [
                {
                    "entity_id": "APLD",
                    "cohort": "landlords",
                    "period_end": "2026-08-31",
                    "measurement_basis": "critical_it_mw",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {
                        "sla_remedy": {
                            "value": "rent_credits",
                            "quote_ref": "apld_10k:sla_remedy",
                            "beneficiary": "tenant_crwv",
                            "subject_tokens": ["rent credits", "SLA"],
                        },
                        "grid_iso": {"value": "not_disclosed"},
                    },
                },
                {
                    "entity_id": "CRWV",
                    "cohort": "tenant",
                    "period_end": "2026-09-30",
                    "measurement_basis": "unspecified_gw",
                    "stock_or_flow": "quarter_end_stock",
                    "attributes": {
                        "sla_remedy": {"value": "not_applicable"},
                        "grid_iso": {"value": "ny_pause", "quote_ref": "crwv_10q:ny_pause"},
                    },
                },
            ],
            "cohort_claims": [
                {
                    "claim_id": "apld_tenant_protection",
                    "cohort": "landlords",
                    "attribute": "sla_remedy",
                    "asserted_scope": "all",
                    "expected_matching_value": "rent_credits",
                    "expected_beneficiary": "tenant_crwv",
                }
            ],
            "basis_assertions": [
                {
                    "metric_id": "mapped_gross_share",
                    "operation": "ratio",
                    "numerator_basis": "whole_site_gross_mw",
                    "denominator_basis": "unspecified_contracted_gw",
                    "asserted_direction": "symmetric_range",
                    "basis_mismatch_disclosed": True,
                },
                {
                    "metric_id": "debt_plus_leases",
                    "operation": "sum",
                    "term_bases": ["debt_principal_ex_interest", "undiscounted_leases_incl_interest"],
                    "basis_mismatch_disclosed": True,
                },
            ],
        }
        good_res = check_parity_matrix(good_matrix, evidence_doc=evidence_doc)
        self.assertTrue(good_res["passed"], f"Expected clean v2.6 matrix to pass: {good_res['violations']}")
        self.assertEqual(good_res["schema_version"], "2.7")
        self.assertIn("Beneficiary:", render_parity_markdown(good_res))

        # Lint v2.6: catch uncited external docket & optional exec summary citation gate
        sample_md = (
            "> DRAFT — UNVERIFIED MODEL OUTPUT\n\n"
            "# Sample Report\n\n"
            "## Executive Summary\n\n"
            "This summary states a finding with no claim tags.\n\n"
            "## 1. Analysis\n\n"
            "Georgia Power PSC Docket 55378 does not apply to Dalton Utilities.\n"
        )
        lint_res = lint_markdown_report(
            sample_md,
            {"deals": []},
            evidence_doc=evidence_doc,
            published=False,
            require_exec_citations=True,
        )
        lint_kinds = {v["kind"] for v in lint_res["violations"]}
        self.assertIn("UNCITED_DOCKET_OR_RULE", lint_kinds)
        self.assertIn("UNCITED_EXEC_SUMMARY", lint_kinds)

        # Stage 4 Pass A instructions blindness check
        self.assertEqual(check_instructions_blindness(REDTEAM_INSTRUCTIONS), [])
        leaks = check_instructions_blindness("Check the 826 MW denominator and $4.9B vs $9.8B liquidity split.")
        self.assertGreaterEqual(len(leaks), 3)

    def test_harness_v27_soft_word_buffer_appendix_exemption_and_entity_doc_grounding(self) -> None:
        from scripts.check_parity_matrix import check_parity_matrix
        from scripts.lint_report import lint_markdown_report

        deals_doc = {"deals": []}
        # 1. Soft 2,500-word target with +5% buffer (2,625 hard ceiling) + Appendix excluded from body words & table rows
        app_rows = "\n".join(f"| Filing {i} | 10-Q | 2026-09-30 |" for i in range(1, 26))
        soft_md = (
            "> DRAFT — UNVERIFIED MODEL OUTPUT\n\n"
            "# Sample Soft-Buffer Report\n\n"
            "## Executive Summary\n\n"
            "Short summary sentence.\n\n"
            "## 1. Analysis\n\n"
            + ("token " * 2540)
            + "\n\n## Appendix: Primary Filing Corpus\n\n"
            "| Fund | Form | Period |\n|---|---|---|\n"
            f"{app_rows}\n"
        )
        res_soft = lint_markdown_report(soft_md, deals_doc, published=False, enforce_budget=True, max_words=2500)
        self.assertTrue(res_soft["passed"], f"Expected +5% soft buffer & Appendix exemption to pass: {res_soft['violations']}")
        self.assertEqual(res_soft["budget_metrics"]["hard_max_words"], 2625)
        self.assertGreater(res_soft["budget_metrics"]["appendix_words"], 50)
        self.assertEqual(res_soft["budget_metrics"]["max_table_rows_observed"], 0)
        self.assertTrue(any(w["kind"] == "TOTAL_WORD_BUDGET_SOFT_WARN" for w in res_soft["warnings"]))

        # Exceeding +5% hard ceiling (>2,625 body words) must fail
        over_md = soft_md.replace("token " * 2540, "token " * 2640)
        res_over = lint_markdown_report(over_md, deals_doc, published=False, enforce_budget=True, max_words=2500)
        self.assertFalse(res_over["passed"])
        self.assertIn("TOTAL_WORD_BUDGET", {v["kind"] for v in res_over["violations"]})

        # 2. Entity-to-document grounding catches cross-entity footnote copy-paste (Crusoe citing ASIF when ASIF holds only EdgeConneX)
        ev_doc = {
            "documents": [
                {
                    "doc_id": "asif_10q",
                    "ticker": "ASIF",
                    "quotes": {
                        "edgeconnex_q3": "EdgeConneX Senior subordinated loan S+600.",
                        "fn13_level3": "Investments are categorized as Level 3 fair value.",
                    },
                },
                {
                    "doc_id": "lago_10q",
                    "ticker": "LAGO",
                    "quotes": {
                        "crusoe_q3": "Crusoe Energy Systems First lien loan 15.00%.",
                        "fn_default_level3": "All debt investments are Level 3 unless noted.",
                    },
                },
            ]
        }
        bad_parity = {
            "topic": "Entity-Doc Grounding Test",
            "compared_attributes": ["asc820_level"],
            "entities": [
                {
                    "entity_id": "EdgeConneX",
                    "cohort": "dc",
                    "period_end": "2026-09-30",
                    "measurement_basis": "fv",
                    "stock_or_flow": "stock",
                    "attributes": {
                        "asc820_level": {"value": "level_3", "quote_ref": "asif_10q:fn13_level3", "subject_tokens": ["Level 3"]}
                    },
                },
                {
                    "entity_id": "Crusoe",
                    "cohort": "neocloud",
                    "period_end": "2026-09-30",
                    "measurement_basis": "fv",
                    "stock_or_flow": "stock",
                    "attributes": {
                        "asc820_level": {"value": "level_3", "quote_ref": "asif_10q:fn13_level3", "subject_tokens": ["Level 3"]}
                    },
                },
            ],
        }
        bad_p_res = check_parity_matrix(bad_parity, evidence_doc=ev_doc, require_all_source_entities=False)
        self.assertFalse(bad_p_res["passed"])
        self.assertIn("ENTITY_DOC_MISMATCH", {v["kind"] for v in bad_p_res["violations"]})
        self.assertEqual(bad_p_res["violations"][0]["entity_id"], "Crusoe")

        # Fixing Crusoe to cite lago_10q passes cleanly
        bad_parity["entities"][1]["attributes"]["asc820_level"]["quote_ref"] = "lago_10q:fn_default_level3"
        good_p_res = check_parity_matrix(bad_parity, evidence_doc=ev_doc, require_all_source_entities=False)
        self.assertTrue(good_p_res["passed"], f"Expected grounded footnote citation to pass: {good_p_res['violations']}")

    def test_bdc_private_credit_dataset_validation_and_quarterly_collector(self) -> None:
        from scripts.collect_bdc_private_credit import (
            extract_borrower_mentions,
            parse_bdc_submissions_for_refresh,
            parse_efts_hits,
            strip_edgar_html,
        )
        from scripts.validate import validate_bdc_private_credit

        bdc_doc = json.loads((DATA_DIR / "bdc_private_credit.json").read_text(encoding="utf-8"))
        self.assertEqual(validate_bdc_private_credit(bdc_doc), [])
        self.assertEqual(len(bdc_doc["funds"]), 24)
        self.assertEqual(len(bdc_doc["positions"]), 49)
        self.assertEqual(len(bdc_doc["trancheSummary"]), 21)
        self.assertEqual(len(bdc_doc["accountingAudits"]), 4)
        # Verify FBCC SLF DDTL V-V keeps unfundedM=null (never defaulted to 0)
        fbcc_ddtl = [p for p in bdc_doc["positions"] if p["fund"] == "FBCC_SLF_JV" and p["tranche"] == "DDTL_VV_550"]
        self.assertEqual(len(fbcc_ddtl), 1)
        self.assertIsNone(fbcc_ddtl[0]["unfundedM"])

        # Collector: submissions parser detects newer 10-K/10-Q period and ignores older/duplicate baseline
        fund_entry = {
            "docId": "gecc_10q_q3_2026",
            "label": "Great Elm Capital Corp (GECC)",
            "cik": "0001675033",
            "latestPeriodEnd": "2026-09-30",
            "latestAccession": "000119312526443697",
        }
        mock_sub = {
            "name": "Great Elm Capital Corp.",
            "filings": {
                "recent": {
                    "form": ["8-K", "10-K", "10-Q"],
                    "filingDate": ["2027-03-05", "2027-02-28", "2026-11-06"],
                    "reportDate": ["2027-03-05", "2026-12-31", "2026-09-30"],
                    "accessionNumber": ["0001193125-27-099999", "0001193125-27-055555", "0001193125-26-443697"],
                    "primaryDocument": ["gecc-8k.htm", "gecc-20261231.htm", "gecc-20260930.htm"],
                }
            },
        }
        alerts = parse_bdc_submissions_for_refresh(mock_sub, fund_entry)
        self.assertEqual(len(alerts), 1)
        self.assertEqual(alerts[0]["form"], "10-K")
        self.assertEqual(alerts[0]["reportDate"], "2026-12-31")
        self.assertIn("/1675033/000119312527055555/gecc-20261231.htm", alerts[0]["sourceUrl"])

        # Collector: EFTS parser excludes already-tracked CIKs and flags genuinely new BDCs
        mock_efts = {
            "hits": {
                "hits": [
                    {
                        "_id": "0001193125-27-055555:gecc-20261231.htm",
                        "_source": {
                            "form": "10-K",
                            "file_date": "2027-02-28",
                            "period_ending": "2026-12-31",
                            "ciks": ["0001675033"],
                            "adsh": "0001193125-27-055555",
                            "display_names": ["Great Elm Capital Corp"],
                        },
                    },
                    {
                        "_id": "0001193125-27-077777:newbdc-20261231.htm",
                        "_source": {
                            "form": "10-K",
                            "file_date": "2027-03-01",
                            "period_ending": "2026-12-31",
                            "ciks": ["0001999999"],
                            "adsh": "0001193125-27-077777",
                            "display_names": ["New AI Credit BDC Inc."],
                        },
                    },
                ]
            }
        }
        efts_alerts = parse_efts_hits(mock_efts, tracked_ciks={"0001675033"}, since_date="2026-09-30", query_label="CoreWeave")
        self.assertEqual(len(efts_alerts), 1)
        self.assertEqual(efts_alerts[0]["cik"], "0001999999")
        self.assertEqual(efts_alerts[0]["kind"], "efts_new_fund_candidate")

        # Collector: HTML stripper & borrower passage extractor catches tracked AI-infra names cleanly
        raw_html = "<table><tr><td>CoreWeave Compute Acquisition Co. IV, LLC</td><td>SOFR+6.00%</td><td>$14,519</td></tr><tr><td>VDC Wisco Realty Investments 1, LLC</td><td>SOFR+2.50%</td></tr></table>"
        mentions = extract_borrower_mentions(strip_edgar_html(raw_html))
        self.assertIn("CoreWeave", mentions)
        self.assertIn("Vantage", mentions)

    def test_check_links_head_404_falls_back_to_get(self):
        import urllib.error
        from unittest import mock
        from scripts import check_links

        class _FakeResp:
            status = 200
            def __enter__(self): return self
            def __exit__(self, *args): return False

        def fake_head_404_get_200(req, timeout=15.0):
            if req.get_method() == "HEAD":
                raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, None)
            return _FakeResp()

        with mock.patch("urllib.request.urlopen", side_effect=fake_head_404_get_200):
            cat, status, _ = check_links.check_one_url("https://apps.cpuc.ca.gov/apex/f?p=401:59")
            self.assertEqual(cat, "ok")
            self.assertEqual(status, "HTTP 200")

        def fake_both_404(req, timeout=15.0):
            raise urllib.error.HTTPError(req.full_url, 404, "Not Found", {}, None)

        with mock.patch("urllib.request.urlopen", side_effect=fake_both_404):
            cat, status, _ = check_links.check_one_url("https://example.gov/dead-page")
            self.assertEqual(cat, "broken")
            self.assertEqual(status, "HTTP 404")

        def fake_urlerror_timeout(req, timeout=15.0):
            raise urllib.error.URLError(TimeoutError("timed out"))

        with mock.patch("urllib.request.urlopen", side_effect=fake_urlerror_timeout):
            cat, status, _ = check_links.check_one_url("https://slow.agency.gov/docket")
            self.assertEqual(cat, "warn")
            self.assertEqual(status, "Timeout")

    def test_site_maintenance_audit_clean_and_detects_drift(self):
        from scripts.site_maintenance_audit import run_site_maintenance_audit

        live = run_site_maintenance_audit(ROOT_DIR)
        self.assertEqual(live["glossary"]["duplicateTerms"], [])
        self.assertEqual(live["tour"]["issues"], [])
        self.assertGreaterEqual(live["glossary"]["glossaryEntryCount"], 180)
        self.assertEqual(live["tour"]["visitedViews"], ["exposure", "feed", "matrix", "overview", "research"])

        # Synthetic drift detection test
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            (tmp / "js").mkdir()
            (tmp / "data").mkdir()
            (tmp / "index.html").write_text('<div id="filter-bar"></div>', encoding="utf-8")
            (tmp / "js" / "glossary.js").write_text(
                'export const GLOSSARY_ENTRIES = [{ term: "BRA", category: "power", expansion: "x", definition: "y" }];\nconst ENTRY_BY_KEY = new Map();',
                encoding="utf-8",
            )
            (tmp / "js" / "tour.js").write_text(
                'const SPOTLIGHT_STOPS = [{ view: "feed", selector: "#missing-id", body: "Reports 01–05" }];\nfunction el() {}',
                encoding="utf-8",
            )
            (tmp / "data" / "research.json").write_text(
                json.dumps({"reports": [{"id": f"r{i}", "visibility": "public", "status": "published"} for i in range(6)]}),
                encoding="utf-8",
            )
            (tmp / "data" / "events.json").write_text(
                json.dumps({"events": [{"summary": "ZZZQX ZZZQX ZZZQX"}]}),
                encoding="utf-8",
            )
            (tmp / "data" / "dockets.json").write_text(
                json.dumps({"dockets": [{"summary": "ZZZQX ZZZQX ZZZQX"}]}),
                encoding="utf-8",
            )
            drift = run_site_maintenance_audit(tmp)
            self.assertEqual(drift["status"], "warn")
            self.assertTrue(any(c["term"] == "ZZZQX" for c in drift["glossary"]["missingAcronymCandidates"]))
            self.assertTrue(any("omits pillar view" in iss for iss in drift["tour"]["issues"]))
            self.assertTrue(any("#missing-id" in iss for iss in drift["tour"]["issues"]))
            self.assertTrue(any("Reports 01" in iss for iss in drift["tour"]["issues"]))

    def test_docket_matcher_never_falls_back_to_nearest_docket(self):
        from scripts.ai_processor import _mock_analyze, normalize_llm_output
        from scripts.collectors import RawCandidate

        existing = [
            {
                "id": "la-lpsc-u37425-entergy-meta-richland",
                "docketNumber": "U-37425 / X-37921 / R-37905",
                "agency": "LPSC",
                "title": "Louisiana PSC Entergy/Meta Richland Parish Approval",
                "tags": ["louisiana", "entergy", "meta"],
            },
            {
                "id": "puct-58481-ercot-large-load-sb6",
                "docketNumber": "PUCT Project No. 58481 (Texas SB 6)",
                "agency": "PUCT",
                "title": "PUCT Large-Load Interconnection & Financial Security Rulemaking",
                "tags": ["ercot", "puct", "sb6"],
            },
        ]

        # 1. Mock analyzer must return None when an unrecognized docket or generic agency/tag appears
        cand_u37882 = RawCandidate(
            source_id="src-test",
            source_name="Test News",
            agency="LPSC",
            jurisdiction="Louisiana",
            hint_sector="power",
            title="LPSC approves Entergy $16B Meta plan in Docket U-37882",
            url="https://example.com/u37882",
            published_date="2026-12-16",
            raw_text="The Louisiana PSC voted 4-1 in Docket U-37882 to approve Entergy's $16B Meta expansion.",
            document_type="News Coverage",
            docket_hint="U-37882",
            is_secondary_news=True,
        )
        mock_res = _mock_analyze(cand_u37882, existing)
        self.assertIsNone(mock_res["matchedDocketId"])

        # 2. normalize_llm_output must reject an LLM fallback to U-37425 when candidate explicitly cites U-37882
        llm_bad = {
            "relevanceScore": 85,
            "rationale": "Relevant LPSC order.",
            "sector": "power",
            "crossMarket": False,
            "agency": "LPSC",
            "eventType": "News Coverage",
            "impact": "high",
            "summary": "LPSC voted 4-1 in Docket U-37882 to approve Entergy Louisiana's $16B plan for Meta.",
            "keyTakeaways": ["LPSC approved Docket U-37882."],
            "whyItMatters": "Approves $16B of generation and transmission in U-37882 while construction timelines remain unresolved.",
            "matchedDocketId": "la-lpsc-u37425-entergy-meta-richland",
            "secondaryDocketIds": ["puct-58481-ercot-large-load-sb6"],
            "tags": ["louisiana", "entergy"],
            "extractedDeadlines": [],
        }
        norm = normalize_llm_output(llm_bad, cand_u37882, existing)
        self.assertIsNone(norm["matchedDocketId"])
        self.assertEqual(norm["secondaryDocketIds"], [])

        # 3. Same rejection for Texas Project No. 58000 falsely matched to 58481
        cand_58000 = RawCandidate(
            source_id="src-test",
            source_name="Test News",
            agency="PUCT",
            jurisdiction="Texas",
            hint_sector="power",
            title="Texas PUC Sets 85% Minimum Grid Bill in Project No. 58000",
            url="https://example.com/58000",
            published_date="2026-12-20",
            raw_text="PUCT Project No. 58000 establishes an 85% minimum transmission billing floor for 15 years.",
            document_type="News Coverage",
            docket_hint="Project No. 58000",
            is_secondary_news=True,
        )
        llm_bad_tx = dict(llm_bad, matchedDocketId="puct-58481-ercot-large-load-sb6", secondaryDocketIds=[])
        norm_tx = normalize_llm_output(llm_bad_tx, cand_58000, existing)
        self.assertIsNone(norm_tx["matchedDocketId"])


if __name__ == "__main__":
    unittest.main()
