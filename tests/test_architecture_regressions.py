"""Issue #12. Historical reproductions, plus controls that must always pass.

REGWATCH_STRICT_REGRESSIONS=1 exercises the repair criteria. Normal discovery
pins each observed failure on cb3e29ca. When fixing a case, remove its replay
branch and keep the strict assertion unconditionally. Never catch failed tests.
"""
from __future__ import annotations

import contextlib
import io
import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from scripts import sync_site
from scripts.build_stress_radar import build_stress_radar_payload
from scripts.collectors import sec_edgar

ROOT = Path(__file__).resolve().parents[1]
STRICT = os.environ.get("REGWATCH_STRICT_REGRESSIONS") == "1"
NOW = datetime(2027, 1, 1, tzinfo=timezone.utc)


def data(name):
    return json.loads((ROOT / "data" / name).read_text(encoding="utf-8"))


class CovenantTests(unittest.TestCase):
    def signals(self, *issuers):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)
            (path / "dc_loans_comps.json").write_text(
                json.dumps({"issuers": issuers}), encoding="utf-8"
            )
            result = build_stress_radar_payload(data_dir=path, reference_date=NOW)
        return [s for s in result["signals"] if s["bucket"] == "lc_collateral"]

    def test_real_covenant_and_non_trigger(self):
        hut = next(i for i in data("dc_loans_comps.json")["issuers"] if i["ticker"] == "HUT")
        other = dict(ticker="OTHER", cohort="HPC Developer", keyCovenant="Liquidity testing only")
        signal, = self.signals(other, hut)
        self.assertEqual(signal["ticker"], "HUT")
        for term in ("$428M", "Q1 2027"):
            self.assertIn(term, hut["keyCovenant"])
            self.assertIn(term, signal["headline"])

    def test_foreign_covenant_reproduction(self):
        covenant = "Minimum liquidity 40% ($100M) starting Q4 2028"
        signals = self.signals(dict(ticker="TEST", cohort="HPC Developer", keyCovenant=covenant))
        if STRICT:
            # Withholding an unsupported quantitative signal is allowed.
            for signal in signals:
                self.assertEqual(signal["ticker"], "TEST")
                for field in ("headline", "metric", "detail"):
                    self.assertNotRegex(signal[field], r"428|Q1 2027")
            return
        signal, = signals
        self.assertEqual(signal["detail"], covenant)
        self.assertEqual(signal["headline"],
                         "TEST: 40% ($428M) pre-stabilization min-liquidity covenant starting Q1 2027")
        self.assertEqual(signal["metric"], "$428M Q1 2027 liquidity gate")


class FilingTests(unittest.TestCase):
    def collect(self, *documents):
        ids = [f"0000000042-26-{n:06}" for n in range(1, len(documents) + 1)]
        recent = {
            "filingDate": ["2026-12-31"] * len(ids), "form": ["8-K"] * len(ids),
            "items": ["1.01"] * len(ids), "accessionNumber": ids,
            "primaryDocument": ["filing.htm"] * len(ids),
        }
        urls = ["https://data.sec.gov/submissions/CIK0000000042.json"]
        urls += [f"https://www.sec.gov/Archives/edgar/data/42/{i.replace('-', '')}/filing.htm"
                 for i in ids]
        responses = [json.dumps({"filings": {"recent": recent}}), *documents]
        config = {"issuers": [{"ticker": "TEST", "cik": "42"}]}
        with patch.object(sec_edgar, "_sec_get", side_effect=responses) as fetch, \
                patch.object(sec_edgar.time, "sleep"), patch.object(sec_edgar, "datetime") as clock:
            clock.now.return_value = NOW
            results, warnings = sec_edgar.collect(config)
        # A swallowed exception in a mock must not look like an empty filing.
        self.assertEqual([call.args[0] for call in fetch.call_args_list], urls)
        return [item.document_id for item in results], warnings

    def test_matching_and_unrelated_documents(self):
        self.assertEqual(self.collect("Item 1.01 Credit Agreement"), (["0000000042-26-000001"], []))
        self.assertEqual(self.collect("Item 1.01 New directory listing"), ([], []))

    def test_timeout_reproduction(self):
        ids, warnings = self.collect(TimeoutError("fixture timeout"))
        self.assertEqual(ids, [])
        if STRICT:
            self.assertTrue(any(w.strip() for w in warnings), "timeout indistinguishable from no match")
        else:
            self.assertEqual(warnings, [])

    def test_partial_failure_reproduction(self):
        ids, warnings = self.collect(TimeoutError("fixture timeout"), "Item 1.01 Credit Agreement")
        self.assertEqual(ids, ["0000000042-26-000002"])
        if STRICT:
            self.assertTrue(any(w.strip() for w in warnings), "partial retrieval was silent")
        else:
            self.assertEqual(warnings, [])


class SyncTests(unittest.TestCase):
    def setUp(self):
        daily = (ROOT / ".github/workflows/daily-update.yml").read_text(encoding="utf-8")
        self.assertIn("python scripts/build_entity_relationships.py", daily)
        self.assertIn("node --test tests/test_*.mjs", daily)
        # Capture local orchestration without launching subprocesses or rebuilding data.
        with patch.object(sync_site, "_run_step", return_value=True) as step, \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(sync_site.main([]), 0)
        self.commands = [call.args[1] for call in step.call_args_list]
        self.validation = next(i for i, cmd in enumerate(self.commands)
                               if cmd[1:] == ["scripts/validate.py", "--strict"])

    def test_graph_rebuild_reproduction(self):
        builds = [i for i, cmd in enumerate(self.commands) if "scripts/build_entity_relationships.py" in cmd]
        if STRICT:
            self.assertTrue(any(i < self.validation for i in builds), "graph not rebuilt before validation")
        else:
            self.assertEqual(builds, [])

    def test_node_coverage_reproduction(self):
        expected = {p.relative_to(ROOT).as_posix() for p in (ROOT / "tests").glob("test_*.mjs")}
        actual = {Path(arg).as_posix() for cmd in self.commands if cmd[:2] == ["node", "--test"]
                  for arg in cmd[2:]}
        self.assertIn("tests/test_issuer_page.mjs", expected)
        if STRICT:
            self.assertEqual(expected - actual, set(), "sync omits Node modules")
        else:
            self.assertEqual(actual, {"tests/test_calculator.mjs", "tests/test_ui_logic.mjs"})


class VintageTests(unittest.TestCase):
    def test_iren_same_capacity_different_precision(self):
        tape = next(d for d in data("credit_deals.json")["deals"]
                    if d["id"] == "deal-2026-06-01-iren-hardware3-3600m")
        obs = data("entity_relationships.json")["observations"]
        first, later = sorted((o for o in obs if o["observationId"] == "obs-iren-hw3-ddtl-cap"),
                              key=lambda o: o["availableOn"])
        notes, = [o for o in obs if o["observationId"] == "obs-iren-hw3-uspp-cap"]
        for o in (first, later, notes):
            self.assertEqual((o["measure"], o["currency"], o["unit"]),
                             ("contractual_capacity", "USD", "million"))
        self.assertEqual((first["availableOn"], first["precisionNote"], first["value"]),
                         ("2026-06-01", "rounded_initial_disclosure", 1500))
        self.assertEqual((later["availableOn"], later["value"]), ("2026-08-27", 1545))
        self.assertEqual(first["observedOn"], later["observedOn"])
        self.assertEqual(later["supersedesRevisionId"], first["revisionId"])
        self.assertEqual((tape["date"], tape["amountUsdM"]), (first["availableOn"], 3600))
        self.assertEqual(first["value"] + notes["value"], tape["amountUsdM"])
        self.assertEqual(later["value"] + notes["value"], 3645)
