"""Issue #12. Run both strict probes on the existing CI runner.

This file is separate so the targeted Python child cannot discover itself.
When promoting a repaired case to a permanent passing assertion, also
remove its failure ID below. Delete this replay when all cases are fixed.
"""
from __future__ import annotations

import os
from pathlib import Path
import re
import subprocess
import sys
import unittest


class StrictReplay(unittest.TestCase):
    def probe(self, *args):
        run = subprocess.run(
            args, cwd=Path(__file__).resolve().parents[1], timeout=120,
            env={**os.environ, "REGWATCH_STRICT_REGRESSIONS": "1", "NO_COLOR": "1"},
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8",
        )
        print(f"REGWATCH_STRICT_REGRESSIONS=1 {' '.join(args)} (exit {run.returncode})", flush=True)
        self.assertEqual(run.returncode, 1, run.stdout[-1500:])
        return run.stdout

    def test_strict_python_failure_set(self):
        expected = ["covenant", "timeout", "partial", "graph", "modules"]
        output = self.probe(sys.executable, "-m", "unittest", "discover", "-s", "tests",
                            "-p", "test_architecture_regressions.py", "-v")
        # Match the final assertion messages, never source lines in tracebacks.
        failures = re.findall(r"^FAIL: (test_\w+)", output, re.M)
        markers = re.findall(r" : RW-STRICT ([a-z]+)$", output, re.M)
        print("Strict Python failures:", failures, markers, flush=True)
        self.assertEqual(len(failures), len(expected))
        self.assertCountEqual(markers, expected)
        self.assertEqual(output.count("AssertionError:"), len(expected))
        self.assertIn(f"FAILED (failures={len(expected)})", output)
        passed = len(re.findall(r"^test_.* \.\.\. ok$", output, re.M))
        self.assertGreaterEqual(passed, 6)
        print(f"Strict Python: {passed} passed, {len(markers)} expected assertion failures", flush=True)

    def test_strict_node_failure_set(self):
        expected = [f"{kind}-{day}" for day in ("2026-10-15", "2026-11-06")
                    for kind in ("mapped", "unmapped", "cohorts", "summaries", "agreement")]
        expected += ["support-click", "support-direct"]
        output = self.probe("node", "--test", "--test-reporter=tap", "tests/test_issuer_page.mjs")
        sections = re.split(r"^not ok \d+ - ", output, flags=re.M)[1:]
        self.assertEqual(len(sections), len(expected), output[-1500:])
        observed = []
        for failure in sections:
            self.assertIn("ERR_ASSERTION", failure)
            marker, = re.findall(r"RW-STRICT ([a-z0-9-]+)", failure)
            print("Strict Node failure:", failure.splitlines()[0], marker, flush=True)
            observed.append(marker)
        self.assertCountEqual(observed, expected)
        for key, count in (("fail", len(expected)), ("cancelled", 0), ("skipped", 0), ("todo", 0)):
            self.assertRegex(output, rf"(?m)^# {key} {count}$")
        passed = int(re.search(r"(?m)^# pass (\d+)$", output)[1])
        self.assertGreaterEqual(passed, 17)
        print(f"Strict Node: {passed} passed, {len(observed)} expected assertion failures", flush=True)
