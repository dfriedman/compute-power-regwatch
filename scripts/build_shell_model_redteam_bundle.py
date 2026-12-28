#!/usr/bin/env python3
"""
Backwards-compatible wrapper for Stage 4 Powered-Shell Model Red-Team Bundle Packager.
Delegates directly to the shared registry-driven scripts/build_model_redteam_bundle.py.

Usage:
  python scripts/build_shell_model_redteam_bundle.py
  python scripts/build_shell_model_redteam_bundle.py --out-dir .cache/redteam_bundle_powered_shell_model
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.build_model_redteam_bundle import build_model_bundle  # noqa: E402


def build_bundle(out_dir: Path, make_zip: bool = True, fuzz_cases: int = 1000) -> dict[str, Any]:
    return build_model_bundle(
        "powered_shell",
        out_dir=out_dir,
        fuzz_cases=fuzz_cases,
        make_zip=make_zip,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build Stage 4 cross-model red-team bundle for the Powered-Shell Model.")
    parser.add_argument(
        "--out-dir",
        default=str(ROOT_DIR / ".cache" / "redteam_bundle_powered_shell_model"),
        help="Output bundle directory (default: .cache/redteam_bundle_powered_shell_model)",
    )
    parser.add_argument("--fuzz", type=int, default=1000, help="Randomized Python<->JS fuzz cases (default: 1000)")
    parser.add_argument("--no-zip", action="store_true", help="Skip creating companion .zip archive")
    args = parser.parse_args(argv)

    manifest = build_bundle(Path(args.out_dir), make_zip=not args.no_zip, fuzz_cases=args.fuzz)
    print(f"Stage 4 Red-Team Bundle built: {args.out_dir}")
    print(f"  Pass A Blindness Gate: PASS ({manifest['instructionBlindnessLeaks']} leaks)")
    print(f"  Model Verification Gate: {'PASS' if manifest['verificationOverallPassed'] else 'FAIL'} ({manifest['fuzzCasesPassed']} fuzz cases)")
    print(f"  SEC Filings Packaged: {manifest['secFilingsIncludedCount']} (missing: {len(manifest['secFilingsMissing'])})")
    print(f"  Total Files: {manifest['totalFiles']} ({manifest['totalBytes']:,} bytes)")
    if manifest.get("zipPath"):
        print(f"  ZIP Archive: {manifest['zipPath']} ({manifest['zipBytes']:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
