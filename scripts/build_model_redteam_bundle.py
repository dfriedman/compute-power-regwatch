#!/usr/bin/env python3
"""
Compute & Power RegWatch — Generic Stage 4 Financial Model Red-Team Bundle Packager (v1.0).

Python 3.11 Standard Library Only.

Packages any financial model registered in scripts/model_audit_harness.py (MODEL_REGISTRY)
for blind independent cross-model red-team review (e.g., Claude):
  - 00_REDTEAM_INSTRUCTIONS.md            (mechanically checked via check_instructions_blindness: 0 target leaks)
  - 01_model_code/                        (Python engine, JS engine, UI module, charts.js, helper modules)
  - 02_model_outputs/                     (deterministic JSON, Markdown, and CSV scenario outputs)
  - 03_verification_audit_report.json     (domain layers + randomized Python <-> JS fuzz parity + UI hygiene)
  - 04_blind_extraction_template.json     (blank schema for Pass A blind filing extraction)
  - 05_full_sec_filings/ + 05_all_sec_filings_combined.txt  (full cached primary SEC EDGAR filings)
  - 06_regulatory_primary_extracts.txt    (primary regulatory tariff & order extracts + metadata)
  - 07_input_datasets/                    (exact JSON dataset snapshots consumed by the model)
  - MANIFEST.json                         (SHA-256 checksums, sizes, 10-Q coverage note, blindness gate pass)
  - <out-dir>.zip                         (single drag-and-drop archive unless --no-zip)

Usage:
  python scripts/build_model_redteam_bundle.py --list
  python scripts/build_model_redteam_bundle.py --model powered_shell
  python scripts/build_model_redteam_bundle.py --model powered_shell --fuzz 2000 --out-dir .cache/redteam_bundle_powered_shell_v2_3
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.build_redteam_bundle import (  # noqa: E402
    _extract_regulatory_sources,
    check_instructions_blindness,
)
from scripts.model_audit_harness import (  # noqa: E402
    MODEL_REGISTRY,
    run_model_audit,
)

CACHE_DIR = ROOT_DIR / ".cache" / "filings"


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def build_model_bundle(
    model_id: str,
    out_dir: Path,
    repo_root: Path = ROOT_DIR,
    cache_dir: Path | None = None,
    fuzz_cases: int = 1000,
    seed: int = 42,
    make_zip: bool = True,
) -> dict[str, Any]:
    if model_id not in MODEL_REGISTRY:
        raise KeyError(f"Unknown model_id '{model_id}'. Registered models: {sorted(MODEL_REGISTRY.keys())}")
    spec = MODEL_REGISTRY[model_id]
    eff_cache = cache_dir if cache_dir is not None else (repo_root / ".cache" / "filings")

    # 1. Mechanical Pass A blindness gate on instructions (0 target figure leaks allowed)
    leaks = check_instructions_blindness(spec.redteam_instructions)
    if leaks:
        raise ValueError(f"Pass A blindness check FAILED for '{model_id}' ({len(leaks)} leak(s)): {leaks}")

    # 2. Automated verification + randomized Python <-> JS fuzz parity gate
    audit_report = run_model_audit(model_id, repo_root=repo_root, fuzz_cases=fuzz_cases, seed=seed)
    if not audit_report["overallPassed"]:
        raise RuntimeError(f"Cannot package Stage 4 bundle for '{model_id}': automated model audit harness failed.")

    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    # 00_REDTEAM_INSTRUCTIONS.md
    (out_dir / "00_REDTEAM_INSTRUCTIONS.md").write_text(spec.redteam_instructions, encoding="utf-8", newline="\n")

    # 01_model_code/
    code_dir = out_dir / "01_model_code"
    code_dir.mkdir()
    for rel in spec.code_files:
        src = repo_root / rel
        if not src.exists():
            raise FileNotFoundError(f"Registered model code file not found: {src}")
        shutil.copy2(src, code_dir / src.name)

    # 02_model_outputs/
    out_models_dir = out_dir / "02_model_outputs"
    out_models_dir.mkdir()
    outputs_written = spec.build_stage4_outputs(repo_root, out_models_dir)

    # 03_verification_audit_report.json
    (out_dir / "03_verification_audit_report.json").write_text(
        json.dumps(audit_report, indent=2) + "\n", encoding="utf-8", newline="\n"
    )

    # 04_blind_extraction_template.json
    blind_tpl = spec.build_blind_template(repo_root)
    (out_dir / "04_blind_extraction_template.json").write_text(
        json.dumps(blind_tpl, indent=2) + "\n", encoding="utf-8", newline="\n"
    )

    # 05_full_sec_filings/ + 05_all_sec_filings_combined.txt
    sec_dir = out_dir / "05_full_sec_filings"
    sec_dir.mkdir()
    combined_parts: list[str] = [
        f"# Full Cached Primary SEC EDGAR Filings — {spec.name} Stage 4 Red-Team Corpus",
        "# Pass A Blindness Notice: Primary filing text only. Coverage metadata is stored in MANIFEST.json.",
        "",
    ]
    filings_included: list[str] = []
    filings_missing: list[str] = []
    for fname in spec.sec_filing_files:
        src = eff_cache / fname
        if not src.exists():
            filings_missing.append(fname)
            continue
        shutil.copy2(src, sec_dir / fname)
        filings_included.append(fname)
        txt = src.read_text(encoding="utf-8", errors="replace").strip()
        combined_parts.append("=" * 92)
        combined_parts.append(f"FILING FILE: {fname} ({len(txt):,} chars)")
        combined_parts.append("=" * 92)
        combined_parts.append(txt)
        combined_parts.append("")
    (out_dir / "05_all_sec_filings_combined.txt").write_text("\n".join(combined_parts), encoding="utf-8", newline="\n")

    # 06_regulatory_primary_extracts.txt
    reg_meta = spec.build_regulatory_metadata(repo_root)
    if spec.model_id == "powered_shell":
        reg_txt = _extract_regulatory_sources(eff_cache)
        (out_dir / "06_regulatory_primary_extracts.txt").write_text(reg_txt + reg_meta, encoding="utf-8", newline="\n")
    else:
        (out_dir / "06_regulatory_primary_extracts.txt").write_text(reg_meta, encoding="utf-8", newline="\n")

    # 07_input_datasets/
    ds_dir = out_dir / "07_input_datasets"
    ds_dir.mkdir()
    for rel in spec.dataset_files:
        src = repo_root / rel
        if not src.exists():
            raise FileNotFoundError(f"Registered dataset file not found: {src}")
        shutil.copy2(src, ds_dir / src.name)

    # MANIFEST.json
    file_entries: list[dict[str, Any]] = []
    for p in sorted(out_dir.rglob("*")):
        if p.is_file():
            file_entries.append(
                {
                    "path": p.relative_to(out_dir).as_posix(),
                    "bytes": p.stat().st_size,
                    "sha256": _sha256(p),
                }
            )
    manifest: dict[str, Any] = {
        "bundleType": f"stage4_cross_model_redteam_{spec.model_id}",
        "modelId": spec.model_id,
        "modelName": spec.name,
        "modelVersion": spec.version,
        "cached10QCovNote": spec.cached_10q_coverage_note,
        "instructionBlindnessLeaks": len(leaks),
        "verificationOverallPassed": audit_report["overallPassed"],
        "fuzzCasesPassed": audit_report["fuzzParityAndGuards"]["casesRun"],
        "outputsWritten": outputs_written,
        "secFilingsIncludedCount": len(filings_included),
        "secFilingsMissing": filings_missing,
        "totalFiles": len(file_entries),
        "totalBytes": sum(x["bytes"] for x in file_entries),
        "files": file_entries,
    }
    (out_dir / "MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n")

    if make_zip:
        zip_path = out_dir.parent / f"{out_dir.name}.zip"
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for p in sorted(out_dir.rglob("*")):
                if p.is_file():
                    zf.write(p, arcname=f"{out_dir.name}/{p.relative_to(out_dir).as_posix()}")
        manifest["zipPath"] = str(zip_path)
        manifest["zipBytes"] = zip_path.stat().st_size

    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build generic Stage 4 cross-model red-team bundle for a registered financial model.")
    parser.add_argument("--list", action="store_true", help="List all registered financial models")
    parser.add_argument("--model", help="Registered model ID (e.g., powered_shell)")
    parser.add_argument("--out-dir", help="Output bundle directory (default: .cache/redteam_bundle_<model>)")
    parser.add_argument("--fuzz", type=int, default=1000, help="Randomized Python<->JS fuzz cases to run before packaging (default: 1000)")
    parser.add_argument("--seed", type=int, default=42, help="Deterministic RNG seed for fuzzing (default: 42)")
    parser.add_argument("--no-zip", action="store_true", help="Skip creating companion .zip archive")
    args = parser.parse_args(argv)

    if args.list:
        for mid, spec in sorted(MODEL_REGISTRY.items()):
            print(f"{mid:18s} v{spec.version:6s} {spec.name}")
        return 0

    if not args.model:
        parser.error("Specify --model <id> or --list")

    out_dir = Path(args.out_dir) if args.out_dir else (ROOT_DIR / ".cache" / f"redteam_bundle_{args.model}_model")
    manifest = build_model_bundle(
        args.model,
        out_dir=out_dir,
        fuzz_cases=args.fuzz,
        seed=args.seed,
        make_zip=not args.no_zip,
    )
    print(f"Stage 4 Model Red-Team Bundle built: {out_dir}")
    print(f"  Model: {manifest['modelId']} (v{manifest['modelVersion']})")
    print(f"  Pass A Blindness Gate: PASS ({manifest['instructionBlindnessLeaks']} leaks)")
    print(f"  Model Audit + Fuzz Gate: PASS ({manifest['fuzzCasesPassed']} Python<->JS fuzz cases)")
    print(f"  SEC Filings Packaged: {manifest['secFilingsIncludedCount']} (missing: {len(manifest['secFilingsMissing'])})")
    print(f"  Total Files: {manifest['totalFiles']} ({manifest['totalBytes']:,} bytes)")
    if manifest.get("zipPath"):
        print(f"  ZIP Archive: {manifest['zipPath']} ({manifest['zipBytes']:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
