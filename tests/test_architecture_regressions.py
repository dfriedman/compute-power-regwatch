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
import re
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
        return result["signals"]

    def test_real_covenant_and_non_trigger(self):
        # Frozen subset of the HUT row from cb3e29ca, data/dc_loans_comps.json.
        hut = dict(ticker="HUT", issuer="Hut 8 Corp.", cohort="HPC Developer",
                   periodEnd="2026-09-30", filingDate="2026-11-04", revolverCommitM=1070,
                   revolverLcCapacityM=1070, q3CashDrawnM=0, q3LcsM=0,
                   keyCovenant="Closed Sep 24, 2026; 40% ($428M) min liquidity pre-stabilization "
                               "starting Q1 2027 (Mar 31, 2027), 25% thereafter. $3.9M post-Q3 L/C issued.")
        other = dict(ticker="OTHER", cohort="HPC Developer", keyCovenant="Liquidity testing only")
        signals = self.signals(other, hut)
        self.assertFalse(any(s.get("ticker") == "OTHER" for s in signals))
        signal, = [s for s in signals if s.get("ticker") == "HUT"]
        self.assertEqual(signal["ticker"], "HUT")
        for term in ("$428M", "Q1 2027"):
            self.assertIn(term, hut["keyCovenant"])
            self.assertIn(term, signal["headline"])

    def test_foreign_covenant_reproduction(self):
        covenant = "Minimum liquidity 40% ($100M) starting Q4 2028"
        signals = self.signals(dict(ticker="TEST", cohort="HPC Developer", keyCovenant=covenant))
        if STRICT:
            # Withholding an unsupported quantitative signal is allowed.
            # Single-issuer input. Inspect nested text even if a signal moves buckets
            # or drops the ticker. Avoid matching numbers in generated IDs/dates.
            self.assertNotRegex(json.dumps(signals), r"(?i)(?<![0-9])428(?![0-9])|Q1\s*2027",
                                "RW-STRICT covenant")
            return
        signal, = [s for s in signals if s.get("ticker") == "TEST"]
        self.assertEqual(signal["bucket"], "lc_collateral")
        self.assertEqual(signal["detail"], covenant)
        self.assertEqual(signal["headline"],
                         "TEST: 40% ($428M) pre-stabilization min-liquidity covenant starting Q1 2027")
        self.assertEqual(signal["metric"], "$428M Q1 2027 liquidity gate")


def timeout_identified(warnings):
    return any(re.search(r"\bTEST\b|0000000042-26-000001", warning)
               and re.search(r"timeout|timed out", warning, re.I) for warning in warnings)


class FilingTests(unittest.TestCase):
    def test_warning_must_attribute_the_timeout(self):
        self.assertFalse(timeout_identified(["TEST malformed form", "OTHER timeout"]))
        self.assertTrue(timeout_identified(["TEST document timed out"]))
        self.assertTrue(timeout_identified(["0000000042-26-000001 TimeoutError"]))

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
            self.assertTrue(timeout_identified(warnings), "RW-STRICT timeout")
        else:
            self.assertEqual(warnings, [])

    def test_partial_failure_reproduction(self):
        ids, warnings = self.collect(TimeoutError("fixture timeout"), "Item 1.01 Credit Agreement")
        self.assertEqual(ids, ["0000000042-26-000002"])
        if STRICT:
            self.assertTrue(timeout_identified(warnings), "RW-STRICT partial")
        else:
            self.assertEqual(warnings, [])


def repo_path(arg):
    return (ROOT / arg).resolve().relative_to(ROOT).as_posix()


def is_rebuild(cmd):
    # Only the standard no-argument write to the canonical output qualifies.
    return (len(cmd) == 2 and Path(cmd[0]).stem in {"python", "python3"}
            and repo_path(cmd[1]) == "scripts/build_entity_relationships.py")


def node_modules(commands):
    return {repo_path(arg) for cmd in commands if Path(cmd[0]).stem == "node" and cmd[1:2] == ["--test"]
            for arg in cmd[2:] if str(arg).endswith(".mjs")}


class SyncTests(unittest.TestCase):
    def test_command_controls(self):
        script = "scripts/build_entity_relationships.py"
        for name in (script, str(ROOT / script)):
            cmd = ["python", name]
            self.assertTrue(is_rebuild(cmd))
            for flag in ("--check", "--ledger", "--analyst-view", "--query", "--output", "--output=copy"):
                self.assertFalse(is_rebuild([*cmd, flag]))
        module = "tests/test_issuer_page.mjs"
        self.assertEqual(node_modules([["node", "--test", str(ROOT / module)]]), {module})

    def test_daily_rebuild_before_validation(self):
        daily = (ROOT / ".github/workflows/daily-update.yml").read_text(encoding="utf-8")
        # Narrow static check of the current workflow's executable lines.
        lines = [line.split("#", 1)[0].strip() for line in daily.splitlines()]
        build = lines.index("python scripts/build_entity_relationships.py")
        validate = next(i for i, line in enumerate(lines)
                        if re.match(r"^(?:if ! [(])?python scripts/validate[.]py --strict(?: |$)", line))
        self.assertLess(build, validate)
        self.assertTrue(any("node --test tests/test_*.mjs" in line for line in lines))

    def commands(self):
        with patch.object(sync_site, "_run_step", return_value=True) as step, \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(sync_site.main([]), 0)
        return [call.args[1] for call in step.call_args_list]

    def test_graph_rebuild_reproduction(self):
        commands = self.commands()
        validation = next(i for i, cmd in enumerate(commands) if len(cmd) == 3
                          and cmd[2] == "--strict" and repo_path(cmd[1]) == "scripts/validate.py")
        builds = [i for i, cmd in enumerate(commands) if is_rebuild(cmd)]
        if STRICT:
            self.assertTrue(any(i < validation for i in builds), "RW-STRICT graph")
        else:
            self.assertEqual(builds, [])

    def test_node_coverage_reproduction(self):
        expected = {repo_path(p) for p in (ROOT / "tests").glob("test_*.mjs")}
        actual = node_modules(self.commands())
        self.assertIn("tests/test_issuer_page.mjs", expected)
        if STRICT:
            self.assertEqual(expected - actual, set(), "RW-STRICT modules")
        else:
            self.assertEqual(actual, {"tests/test_calculator.mjs", "tests/test_ui_logic.mjs"})


class VintageTests(unittest.TestCase):
    def test_iren_same_capacity_different_precision(self):
        # Verify the disclosure lineage only. The Financing Tape display is a separate decision.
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
        self.assertEqual((notes["availableOn"], notes["value"]), ("2026-06-01", 2100))
        self.assertEqual(first["value"] + notes["value"], 3600)
        self.assertEqual(later["value"] + notes["value"], 3645)
