"""Regression unit tests for scripts/check_site_consistency.py (Dec 22 audit invariants)."""

from __future__ import annotations

import datetime as dt
import json
import shutil
import tempfile
import unittest
from pathlib import Path

from scripts.check_site_consistency import (
    check_agency_js_contract,
    check_cache_buster_unity,
    check_credit_comps_parity,
    check_deadline_and_docket_hygiene,
    check_reports_and_scenarios_parity,
    run_consistency_checks,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


class TestSiteConsistencyEngine(unittest.TestCase):
    def test_live_repo_passes_all_consistency_checks(self) -> None:
        errors, warnings = run_consistency_checks(REPO_ROOT, reference_date=dt.date(2026, 12, 22))
        self.assertEqual(errors, [], f"Live repo failed consistency checks: {errors}")
        self.assertEqual(warnings, [], f"Unexpected consistency warnings on live repo: {warnings}")

    def test_detects_revolver_spread_and_hy_reit_drift(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data").mkdir()
            (root / "js").mkdir()
            shutil.copy(REPO_ROOT / "data" / "credit_deals.json", root / "data" / "credit_deals.json")
            comps = json.loads((REPO_ROOT / "data" / "dc_loans_comps.json").read_text(encoding="utf-8"))
            for iss in comps["issuers"]:
                if iss["ticker"] == "HUT":
                    iss["revolverInitSpreadBps"] = None
                    iss["revolverSpreadLabel"] = "SOFR + 150–200 bps (init. n/d)"
            (root / "data" / "dc_loans_comps.json").write_text(json.dumps(comps), encoding="utf-8")
            (root / "js" / "credit_tape.js").write_text("export function noop() {}", encoding="utf-8")

            errors, _ = check_credit_comps_parity(root)
            self.assertTrue(any("HUT" in e and "revolverInitSpreadBps=null" in e for e in errors), errors)
            self.assertTrue(any("IRM" in e and "non-IG" in e for e in errors), errors)

    def test_detects_invalid_agency_property_dereference(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data").mkdir()
            (root / "js").mkdir()
            shutil.copy(REPO_ROOT / "data" / "agencies.json", root / "data" / "agencies.json")
            (root / "js" / "render.js").write_text(
                'badge.title = `${agencyInfo.fullName} (${agencyInfo.jurisdiction})`;\n',
                encoding="utf-8",
            )
            errors, _ = check_agency_js_contract(root)
            self.assertTrue(any("agencyInfo.fullName" in e for e in errors), errors)
            self.assertTrue(any("agencyInfo.jurisdiction" in e for e in errors), errors)

    def test_detects_es_module_cache_buster_skew(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "js").mkdir()
            (root / "index.html").write_text(
                '<link rel="modulepreload" href="js/filters.js?v=20261214c" />\n',
                encoding="utf-8",
            )
            (root / "js" / "app.js").write_text(
                'import { filterEvents } from "./filters.js?v=20261222b";\n',
                encoding="utf-8",
            )
            errors, _ = check_cache_buster_unity(root)
            self.assertTrue(any("cache_buster_skew (filters.js)" in e for e in errors), errors)

    def test_detects_bare_deadline_titles_and_stale_docket_status(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data").mkdir()
            (root / "data" / "deadlines.json").write_text(
                json.dumps(
                    {
                        "deadlines": [
                            {"id": "dl-bad-1", "title": "Effective Date"},
                            {"id": "dl-bad-2", "title": "BIS comment window clos..."},
                        ]
                    }
                ),
                encoding="utf-8",
            )
            (root / "data" / "dockets.json").write_text(
                json.dumps(
                    {
                        "dockets": [
                            {"id": "dk-stale", "status": "Comment period open until Dec 14, 2026"},
                            {"id": "dk-ok", "status": "Comment period closed Dec 14, 2026 (post-date status unverified)"},
                        ]
                    }
                ),
                encoding="utf-8",
            )
            errors, _ = check_deadline_and_docket_hygiene(root, reference_date=dt.date(2026, 12, 22))
            self.assertTrue(any("dl-bad-1" in e for e in errors), errors)
            self.assertTrue(any("dl-bad-2" in e for e in errors), errors)
            self.assertTrue(any("dk-stale" in e for e in errors), errors)
            self.assertFalse(any("dk-ok" in e for e in errors), errors)

    def test_detects_report_missing_tabindex_and_disclosure(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data").mkdir()
            (root / "reports").mkdir()
            (root / "data" / "research.json").write_text(
                json.dumps(
                    {
                        "reports": [
                            {
                                "id": "rep-bad",
                                "visibility": "public",
                                "status": "published",
                                "datasetAsOf": "2026-12-22",
                                "reportPath": "reports/bad.html",
                            }
                        ],
                        "memos": [],
                    }
                ),
                encoding="utf-8",
            )
            (root / "reports" / "bad.html").write_text(
                '<div class="report-table-wrap"><table></table></div>',
                encoding="utf-8",
            )
            errors, _ = check_reports_and_scenarios_parity(root)
            self.assertTrue(any("verification_harness_explainer.md" in e for e in errors), errors)
            self.assertTrue(any("mode-btn-dossier" in e for e in errors), errors)
            self.assertTrue(any("authorship disclosure" in e for e in errors), errors)
            self.assertTrue(any('tabindex="0"' in e for e in errors), errors)

    def test_ai_processor_semantic_blockers_reject_filler_and_fix_bare_deadlines(self) -> None:
        from scripts.ai_processor import MalformedLLMOutputError, normalize_llm_output
        from scripts.collectors import RawCandidate

        cand = RawCandidate(
            source_id="test-src",
            source_name="FERC Test",
            agency="FERC",
            jurisdiction="US (FERC)",
            hint_sector="power",
            title="NYISO Files Large-Load Tariff Amendment in Docket ER27-999-000",
            published_date="2026-12-22",
            url="https://www.federalregister.gov/documents/2026/12/22/2026-99999/test",
            raw_text="NYISO submitted tariff revisions in ER27-999-000 effective January 15, 2027.",
            docket_hint="ER27-999-000",
        )
        bad_parsed = {
            "relevanceScore": 80,
            "sector": "power",
            "agency": "FERC",
            "summary": "NYISO submitted tariff revisions in ER27-999-000 covering large-load interconnections.",
            "whyItMatters": "The procedural timeline shifted for large-load interconnections in New York.",
        }
        with self.assertRaises(MalformedLLMOutputError):
            normalize_llm_output(bad_parsed, cand, [])

        good_parsed = {
            "relevanceScore": 82,
            "sector": "power",
            "agency": "FERC",
            "summary": "NYISO submitted tariff revisions in ER27-999-000 covering large-load interconnections.",
            "whyItMatters": "FERC set a January 15, 2027 effective date for NYISO large-load tariff rules in ER27-999-000.",
            "extractedDeadlines": [
                {"title": "Effective Date", "date": "2027-01-15", "deadlineType": "Effective Date"},
                {"title": "NYISO comments due on large-load tariff amen...", "date": "2027-01-10", "deadlineType": "Comment Deadline"},
            ],
        }
        out = normalize_llm_output(good_parsed, cand, [])
        self.assertEqual(out["unmatchedDocketTokens"], ["er27-999"])
        self.assertEqual(out["extractedDeadlines"][0]["title"], "FERC ER27-999-000: Effective Date")
        self.assertFalse(out["extractedDeadlines"][1]["title"].endswith("..."))

    def test_auto_docket_status_rollover_clears_expired_freshness_errors(self) -> None:
        from scripts.run_pipeline import rollover_expired_docket_status, rollover_expired_docket_statuses

        # Same-day or future dates remain untouched
        self.assertEqual(
            rollover_expired_docket_status("Amended Dec 4 (Comments Due Dec 28, 2026)", dt.date(2026, 12, 28)),
            "Amended Dec 4 (Comments Due Dec 28, 2026)",
        )
        # Past dates roll over cleanly with preserved casing
        self.assertEqual(
            rollover_expired_docket_status("Amended Dec 4 (Comments Due Dec 28, 2026)", dt.date(2026, 12, 29)),
            "Amended Dec 4 (Comments Closed Dec 28, 2026)",
        )
        self.assertEqual(
            rollover_expired_docket_status(
                "Final rule effective Apr 7, 2026; applications due Dec 31, 2026",
                dt.date(2027, 1, 1),
            ),
            "Final rule effective Apr 7, 2026; applications closed Dec 31, 2026",
        )
        self.assertEqual(
            rollover_expired_docket_status(
                "Consultation open; closes Jan 8, 2027 (23:59 GMT)",
                dt.date(2027, 1, 9),
            ),
            "Consultation closed Jan 8, 2027 (23:59 GMT)",
        )
        self.assertEqual(
            rollover_expired_docket_status(
                "Phase 1 allocated (1,200 MW); 20 MW threshold eff. Dec 11; BYOG1 opens Jan 6, 2027",
                dt.date(2027, 1, 7),
            ),
            "Phase 1 allocated (1,200 MW); 20 MW threshold eff. Dec 11; BYOG1 opened Jan 6, 2027",
        )

        # End-to-end replay: rolling over real dockets.json on 2027-02-01 clears every docket_freshness check
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "data").mkdir()
            repo_root = Path(__file__).resolve().parent.parent
            dockets_doc = json.loads((repo_root / "data" / "dockets.json").read_text(encoding="utf-8"))
            changes = rollover_expired_docket_statuses(dockets_doc, today=dt.date(2027, 2, 1))
            self.assertGreaterEqual(len(changes), 4)
            (root / "data" / "dockets.json").write_text(json.dumps(dockets_doc), encoding="utf-8")
            (root / "data" / "deadlines.json").write_text(json.dumps({"deadlines": []}), encoding="utf-8")
            errs, _warns = check_deadline_and_docket_hygiene(root, reference_date=dt.date(2027, 2, 1))
            self.assertEqual(errs, [], f"Expired docket_freshness errors remained after rollover: {errs}")

    def test_source_catalog_secondary_rss_labeling(self) -> None:
        from scripts.build_source_catalog import SECONDARY_RSS_LABEL, build_catalog_payload, render_markdown

        catalog = build_catalog_payload(REPO_ROOT / "data")
        self.assertGreaterEqual(len(catalog["secondaryRss"]), 5)
        for entry in catalog["secondaryRss"]:
            self.assertEqual(
                entry["typeLabel"],
                SECONDARY_RSS_LABEL,
                f"Secondary RSS entry '{entry['id']}' must be labeled '{SECONDARY_RSS_LABEL}', got '{entry['typeLabel']}'",
            )
        serialized = json.dumps(catalog)
        self.assertNotIn("Official Agency RSS", serialized)
        md = render_markdown(catalog)
        self.assertNotIn("Official Agency RSS", md)

    def test_cftc_dcm_rules_parser_extracts_rows(self) -> None:
        from scripts.collectors.rss_and_web import EmptyParseError, parse_cftc_dcm_rules_html

        sample_html = """
        <table><tbody>
          <tr>
            <td>QCEX</td>
            <td class="word-break">Weekly notification of a reduction in the minimum price fluctuation for Compute Index contracts.</td>
            <td>12/28/2026</td>
            <td>Notified</td>
            <td>12/28/2026</td>
            <td class="word-break"> </td>
            <td><a href="/IndustryOversight/IndustryFilings/TradingOrganizationRules/70929">1</a></td>
          </tr>
        </tbody></table>
        """
        items = parse_cftc_dcm_rules_html(sample_html)
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0].agency, "CFTC")
        self.assertEqual(items[0].published_date, "2026-12-28")
        self.assertEqual(
            items[0].url,
            "https://www.cftc.gov/IndustryOversight/IndustryFilings/TradingOrganizationRules/70929",
        )
        self.assertIn("QCEX", items[0].title)
        with self.assertRaises(EmptyParseError):
            parse_cftc_dcm_rules_html("<html><body><p>Empty table</p></body></html>")


if __name__ == "__main__":
    unittest.main()
