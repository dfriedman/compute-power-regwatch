"""Unit tests for the four-category data-source expansion collectors and config invariants."""

from __future__ import annotations

import json
import os
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from scripts.build_source_catalog import build_catalog_payload, render_markdown
from scripts.build_stress_radar import build_stress_radar_payload
from scripts.collectors.eia_api import collect as collect_eia_api, parse_eia_860m_payload
from scripts.collectors.federal_register import extract_combined_notice_filings
from scripts.collectors.neso_portal import parse_neso_ckan_payload
from scripts.collectors.regulations_gov import CollectorSkipped
from scripts.collectors.rss_and_web import parse_rss_candidates
from scripts.collectors.sec_edgar import parse_sec_submissions_payload
from scripts.run_pipeline import _run_collector
from scripts.schema_loader import is_primary_domain, load_schema, resolve_agency_from_url

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"


class TestExpandedCollectors(unittest.TestCase):
    def test_sec_edgar_utility_power_sector_and_custom_triggers(self) -> None:
        payload = {
            "name": "DOMINION ENERGY, INC",
            "filings": {
                "recent": {
                    "form": ["8-K", "8-K"],
                    "filingDate": ["2026-12-22", "2026-12-20"],
                    "accessionNumber": ["0000715957-26-000101", "0000715957-26-000099"],
                    "primaryDocument": ["d-20261222.htm", "d-20261220.htm"],
                    "items": [["1.01"], ["1.01"]],
                }
            },
        }
        docs = {
            "https://www.sec.gov/Archives/edgar/data/715957/000071595726000101/d-20261222.htm": (
                "<html><body>Item 1.01 Dominion Energy entered a large load power purchase agreement "
                "and first mortgage bond financing supporting data center interconnection.</body></html>"
            ),
            "https://www.sec.gov/Archives/edgar/data/715957/000071595726000099/d-20261220.htm": (
                "<html><body>Item 1.01 Unrelated routine board bylaw amendment.</body></html>"
            ),
        }
        items = parse_sec_submissions_payload(
            payload=payload,
            issuer={"ticker": "D", "cik": "0000715957", "name": "Dominion Energy, Inc."},
            since_date="2026-12-15",
            doc_fetcher=lambda u: docs[u],
            max_per_issuer=2,
            hint_sector="power",
            trigger_terms=["power purchase agreement", "large load", "first mortgage"],
            title_suffix="Utility / IPP Power & Financing Filing",
        )
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].hint_sector, "power")
        self.assertEqual(items[0].agency, "SEC")
        self.assertIn("Utility / IPP Power & Financing Filing", items[0].title)
        self.assertIn("large load power purchase agreement", items[0].raw_text)

    def test_neso_ckan_parser_filters_to_connections_and_demand(self) -> None:
        payload = {
            "success": True,
            "result": {
                "results": [
                    {
                        "id": "pkg-1",
                        "name": "transmission-entry-capacity-tec-register",
                        "title": "Transmission Entry Capacity (TEC) Register — Gate 2 Connections",
                        "metadata_modified": "2026-12-26T10:15:00Z",
                        "notes": "<p>Updated GB demand and generation connections register under TMO4+ reform.</p>",
                        "tags": [{"display_name": "Connections"}, {"display_name": "TMO4+"}],
                    },
                    {
                        "id": "pkg-2",
                        "name": "historic-wind-speed-archive",
                        "title": "Historic Regional Wind Speed Archive",
                        "metadata_modified": "2026-12-26T09:00:00Z",
                        "notes": "Metered wind speeds across GB stations.",
                        "tags": [{"display_name": "Wind"}],
                    },
                ]
            },
        }
        items = parse_neso_ckan_payload(payload, since_date="2026-12-20")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].agency, "NESO")
        self.assertEqual(items[0].region, "UK")
        self.assertEqual(
            items[0].url,
            "https://www.neso.energy/data-portal/transmission-entry-capacity-tec-register",
        )
        self.assertEqual(items[0].published_date, "2026-12-26")

    def test_eia_api_skips_without_key_and_parses_860m_payload(self) -> None:
        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(CollectorSkipped):
                collect_eia_api({"id": "eia-open-data"})

        sample = {
            "response": {
                "data": [
                    {
                        "period": "2026-12",
                        "stateid": "TX",
                        "plantName": "Brazos Storage Hub",
                        "technology": "Batteries",
                        "nameplate-capacity-mw": 250,
                    },
                    {
                        "period": "2026-12",
                        "stateid": "TX",
                        "plantName": "Permian Combined Cycle",
                        "technology": "Natural Gas Fired Combined Cycle",
                        "nameplate-capacity-mw": 600,
                    },
                    {
                        "period": "2026-12",
                        "stateid": "TX",
                        "plantName": "Small Solar",
                        "technology": "Solar Photovoltaic",
                        "nameplate-capacity-mw": 25,
                    },
                ]
            }
        }
        items = parse_eia_860m_payload(sample, since_date="2026-11-01", min_capacity_mw=100.0)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].agency, "EIA")
        self.assertIn("850 MW", items[0].title)
        self.assertIn("Permian Combined Cycle", items[0].raw_text)
        self.assertNotIn("Small Solar", items[0].raw_text)

    def test_relative_rss_links_resolve_against_feed_base(self) -> None:
        today_rfc = datetime.now(timezone.utc).strftime("%a, %d %b %Y 12:00:00 GMT")
        xml_body = f"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>ENTSO-E News</title>
          <item>
            <title>ENTSO-E publishes 2027 European grid adequacy outlook for data centre demand</title>
            <link>/news/2026/12/26/adequacy-outlook/</link>
            <pubDate>{today_rfc}</pubDate>
            <description>European transmission system operators assess large-load connection queues and grid congestion across Europe.</description>
          </item>
        </channel></rss>"""
        cfg = {
            "id": "entsoe-news-rss",
            "type": "rss",
            "region": "EU",
            "agency": "ENTSO-E",
            "jurisdiction": "European Union",
            "hintSector": "power",
            "url": "https://www.entsoe.eu/rss/news.xml",
            "sourceName": "ENTSO-E Official News RSS",
        }
        items = parse_rss_candidates(xml_body, cfg, since_days=7)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].url, "https://www.entsoe.eu/news/2026/12/26/adequacy-outlook/")
        self.assertEqual(items[0].region, "EU")
        self.assertEqual(items[0].agency, "ENTSO-E")

    def test_federal_register_combined_notice_matches_miso_eras_and_spp_hill(self) -> None:
        html = """
        <p id="p-10">Docket Numbers: ER27-901-000.</p>
        <p id="p-11">Applicants: Midcontinent Independent System Operator, Inc.</p>
        <p id="p-12">Description: Section 205 filing revising Expedited Resource Addition Study (ERAS) tariff procedures.</p>
        <p id="p-13">Filed Date: 12/22/26.</p>
        <p id="p-14">Accession Number: 20261222-5100.</p>
        <p id="p-15">Comment Date: 5 p.m. ET 1/12/27.</p>
        """
        blocks = extract_combined_notice_filings(html)
        self.assertEqual(len(blocks), 1)
        self.assertEqual(blocks[0]["dockets"], "ER27-901-000")
        self.assertEqual(blocks[0]["comment_deadline"], "2027-01-12")

    def test_sources_schema_and_agencies_consistency(self) -> None:
        schema = load_schema(DATA_DIR / "schema.json")
        agencies_doc = json.loads((DATA_DIR / "agencies.json").read_text(encoding="utf-8"))
        sources_doc = json.loads((DATA_DIR / "sources.json").read_text(encoding="utf-8"))

        schema_agencies = set(schema["agencies"])
        agency_ids = {a["id"] for a in agencies_doc["agencies"]}
        for required in (
            "EIA",
            "MISO",
            "CAISO",
            "NYISO",
            "PUCN",
            "MPSC",
            "WUTC",
            "NCUC",
            "ENTSO-E",
            "ACER",
            "EirGrid",
            "TenneT",
            "Statnett",
            "Svenska kraftnät",
            "Fingrid",
        ):
            self.assertIn(required, schema_agencies)
            self.assertIn(required, agency_ids)

        self.assertTrue(is_primary_domain("https://www.eia.gov/todayinenergy/detail.php?id=68645", schema))
        self.assertTrue(is_primary_domain("https://www.entsoe.eu/news/2026/12/23/test/", schema))
        self.assertTrue(is_primary_domain("https://www.statnett.no/en/about-statnett/news/", schema))
        self.assertEqual(resolve_agency_from_url("https://www.eia.gov/rss/todayinenergy.xml", schema), "EIA")
        self.assertEqual(resolve_agency_from_url("https://www.entsoe.eu/rss/news.xml", schema), "ENTSO-E")
        self.assertEqual(resolve_agency_from_url("https://www.statnett.no/en/rss/", schema), "Statnett")

        collector_ids = {c["id"] for c in sources_doc["collectors"]}
        for cid in (
            "sec-edgar-utility-ipp-credit",
            "eia-today-in-energy-rss",
            "eia-press-rss",
            "eia-open-data",
            "neso-connections-api",
            "entsoe-news-rss",
            "statnett-news-rss",
        ):
            self.assertIn(cid, collector_ids)

        for c in sources_doc["collectors"]:
            if c.get("agency"):
                self.assertIn(c["agency"], schema_agencies, f"Collector {c['id']} has invalid agency {c['agency']}")

    def test_pipeline_dispatches_neso_and_eia_collectors(self) -> None:
        with patch("scripts.run_pipeline.neso_portal.collect", return_value=([], [])) as mock_neso:
            items, errs = _run_collector({"id": "neso-connections-api", "type": "neso_portal"}, since_days=3)
            self.assertEqual((items, errs), ([], []))
            mock_neso.assert_called_once()

        with patch("scripts.run_pipeline.eia_api.collect", side_effect=CollectorSkipped("skipped (no API key)")):
            with self.assertRaises(CollectorSkipped):
                _run_collector({"id": "eia-open-data", "type": "eia_api"}, since_days=3)

    def test_source_catalog_covers_all_agencies_issuers_and_markdown_sync(self) -> None:
        agencies_doc = json.loads((DATA_DIR / "agencies.json").read_text(encoding="utf-8"))
        for ag in agencies_doc["agencies"]:
            self.assertTrue(str(ag.get("function") or "").strip(), f"Agency {ag['id']} missing function")
            self.assertTrue(str(ag.get("whyItMatters") or "").strip(), f"Agency {ag['id']} missing whyItMatters")

        catalog = build_catalog_payload(DATA_DIR)
        self.assertEqual(len(catalog["agencies"]), len(agencies_doc["agencies"]))
        self.assertGreaterEqual(catalog["summary"]["secIssuersTracked"], 23)
        self.assertGreaterEqual(catalog["summary"]["enabledOfficialCollectors"], 25)
        self.assertGreaterEqual(len(catalog["datasets"]), 5)

        md = render_markdown(catalog)
        self.assertIn("# Compute & Power RegWatch — Data Sources & Agency Directory", md)
        self.assertIn("NESO", md)
        self.assertIn("ENTSO-E", md)
        self.assertIn("sec-edgar-utility-ipp-credit", md)

        disk_catalog = json.loads((DATA_DIR / "source_catalog.json").read_text(encoding="utf-8"))
        self.assertEqual(disk_catalog["summary"]["totalAgencies"], catalog["summary"]["totalAgencies"])
        disk_md = (ROOT_DIR / "docs" / "DATA_SOURCES_GUIDE.md").read_text(encoding="utf-8")
        self.assertEqual(disk_md, md)

    def test_stress_radar_deterministic_signals_and_buckets(self) -> None:
        ref = datetime(2026, 12, 27, 12, 0, tzinfo=timezone.utc)
        payload = build_stress_radar_payload(DATA_DIR, reference_date=ref)
        summary = payload["summary"]
        self.assertGreaterEqual(summary["totalSignals"], 15)
        self.assertGreaterEqual(summary["elevatedSignals"], 5)
        self.assertEqual(summary["maxBdcDispersionBps"], 401)
        self.assertGreater(summary["refiWall2027UsdM"], 4000.0)
        self.assertGreater(summary["insurerNaic3PlusBacvM"], 100.0)
        self.assertGreaterEqual(summary["insurerDowngradesCount"], 2)

        bucket_ids = {b["id"] for b in payload["buckets"]}
        self.assertEqual(
            bucket_ids,
            {"pricing_oid", "bdc_dispersion", "lc_collateral", "refi_wall", "insurer_naic", "reg_catalysts"},
        )
        sig_ids = {s["id"] for s in payload["signals"]}
        self.assertIn("sig-crwv-holdco-spv-gap", sig_ids)
        self.assertIn("sig-disp-ccac-iv", sig_ids)
        self.assertIn("sig-bridge-corz-active", sig_ids)


if __name__ == "__main__":
    unittest.main()
