#!/usr/bin/env python3
"""
One-Command Site Sync, Cache-Buster Unifier & Pre-Push Verification Gate.
Python 3.11 standard library only.

Usage:
  python scripts/sync_site.py                 # Run feeds rebuild + full validation/consistency/test scorecard
  python scripts/sync_site.py --bump-version  # Auto-bump all ?v=YYYYMMDDx cache-busters uniformly, then rebuild & test
  python scripts/sync_site.py --version 20261222d
"""

from __future__ import annotations

import argparse
import datetime as dt
import re
import subprocess
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
VER_RE = re.compile(r"\?v=([0-9]{8})([a-z]?)")


def compute_next_version(repo_root: Path) -> str:
    today_prefix = dt.date.today().strftime("%Y%m%d")
    found_today: list[str] = []
    targets = (
        [repo_root / "index.html"]
        + sorted((repo_root / "js").glob("*.js"))
        + sorted((repo_root / "reports").glob("*.html"))
        + sorted((repo_root / "briefs").glob("*.html"))
    )
    for p in targets:
        if not p.exists():
            continue
        for m in VER_RE.finditer(p.read_text(encoding="utf-8")):
            if m.group(1) == today_prefix:
                found_today.append(m.group(2) or "")
    if not found_today:
        return f"{today_prefix}a"
    max_suffix = max(found_today)
    if not max_suffix:
        return f"{today_prefix}a"
    next_chr = chr(ord(max_suffix) + 1) if max_suffix < "z" else "z"
    return f"{today_prefix}{next_chr}"


def unify_cache_busters(repo_root: Path, version: str) -> int:
    targets = (
        [repo_root / "index.html"]
        + sorted((repo_root / "js").glob("*.js"))
        + sorted((repo_root / "reports").glob("*.html"))
        + sorted((repo_root / "briefs").glob("*.html"))
    )
    changed = 0
    for p in targets:
        if not p.exists():
            continue
        orig = p.read_text(encoding="utf-8")
        updated = VER_RE.sub(f"?v={version}", orig)
        if updated != orig:
            p.write_text(updated, encoding="utf-8")
            changed += 1
    return changed


def _run_step(label: str, cmd: list[str], cwd: Path) -> bool:
    print(f"\n==> {label}")
    res = subprocess.run(cmd, cwd=str(cwd))
    if res.returncode != 0:
        print(f"FAILED: {label} (exit code {res.returncode})", file=sys.stderr)
        return False
    print(f"PASSED: {label}")
    return True


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Unify cache-busters, rebuild feeds, and run all RegWatch checks.")
    parser.add_argument("--bump-version", action="store_true", help="Auto-increment unified ?v=YYYYMMDDx across index.html & js/*.js.")
    parser.add_argument("--version", default=None, help="Explicit ?v= version string (e.g. 20261222d).")
    parser.add_argument("--skip-feeds", action="store_true", help="Skip rebuilding RSS/ICS/meta/sitemap.")
    args = parser.parse_args(argv)

    if args.version or args.bump_version:
        target_ver = args.version or compute_next_version(ROOT_DIR)
        changed = unify_cache_busters(ROOT_DIR, target_ver)
        print(f"Unified cache-busters to ?v={target_ver} ({changed} file(s) updated).")

    steps: list[tuple[str, list[str]]] = []
    steps.append(("Rebuild Neocloud Stress Radar (data/stress_radar.json)", [sys.executable, "scripts/build_stress_radar.py"]))
    steps.append(("Rebuild Data Sources Guide & source_catalog.json", [sys.executable, "scripts/build_source_catalog.py"]))
    if not args.skip_feeds:
        steps.append(("Rebuild RSS/ICS feeds, meta.json & sitemap.xml", [sys.executable, "scripts/build_feeds.py"]))
    steps.extend(
        [
            ("Strict schema & cross-file validation (validate.py --strict)", [sys.executable, "scripts/validate.py", "--strict"]),
            ("Cross-file consistency invariant engine", [sys.executable, "scripts/check_site_consistency.py"]),
            ("Site hygiene & glossary/tour audit", [sys.executable, "scripts/site_maintenance_audit.py"]),
            ("Python pipeline & consistency unit tests", [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-p", "test_*.py"]),
            ("Node JS calculator & UI logic unit tests", ["node", "--test", "tests/test_calculator.mjs", "tests/test_ui_logic.mjs"]),
        ]
    )

    for label, cmd in steps:
        if not _run_step(label, cmd, ROOT_DIR):
            return 1

    print("\nALL SYNC & PRE-PUSH CHECKS PASSED.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
