#!/usr/bin/env python3
"""Offline CLI for building, verifying, and querying data/entity_relationships.json.

Usage:
  python scripts/build_entity_relationships.py
  python scripts/build_entity_relationships.py --as-of 2026-12-30 --known-by 2026-12-30 --output .cache/entity-pilot.json
  python scripts/build_entity_relationships.py --query instrument --id fac-corz-2026-nov-bridge-1125m --as-of 2026-12-20 --known-by 2026-12-20
  python scripts/build_entity_relationships.py --ledger
  python scripts/build_entity_relationships.py --check
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.entity_relationships import (  # noqa: E402
    EntityRelationshipError,
    atomic_write_json,
    build_bdc_decision_ledger,
    build_entity_relationships_snapshot,
    canonical_json_bytes,
    entity_roles,
    explain,
    group_context,
    instrument_context,
    position_resolution,
)

DEFAULT_OUTPUT = ROOT_DIR / "data" / "entity_relationships.json"


def _load_inputs(repo_root: Path) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any], dict[str, Any], dict[str, Any]]:
    def _read(rel: str) -> dict[str, Any]:
        p = repo_root / rel
        if not p.exists():
            raise EntityRelationshipError(f"Required input file not found: {p}", code="missing_input")
        return json.loads(p.read_text(encoding="utf-8"))

    return (
        _read("research/entity_registry.json"),
        _read("research/relationship_evidence.json"),
        _read("data/credit_deals.json"),
        _read("data/bdc_private_credit.json"),
        _read("data/dc_loans_comps.json"),
    )


def build_from_repo(
    repo_root: Path = ROOT_DIR,
    *,
    as_of: str | None = None,
    known_by: str | None = None,
    reviewed_as_of: str | None = None,
    public_redaction: bool = True,
) -> dict[str, Any]:
    registry_doc, evidence_doc, deals_doc, bdc_doc, comps_doc = _load_inputs(repo_root)
    return build_entity_relationships_snapshot(
        registry_doc=registry_doc,
        evidence_doc=evidence_doc,
        deals_doc=deals_doc,
        bdc_doc=bdc_doc,
        comps_doc=comps_doc,
        as_of=as_of,
        known_by=known_by,
        reviewed_as_of=reviewed_as_of,
        public_redaction=public_redaction,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build, check, or query RegWatch Phase 3.0 entity relationships.")
    parser.add_argument("--repo-root", type=Path, default=ROOT_DIR, help="Repository root directory.")
    parser.add_argument("--as-of", default=None, help="Economic date (YYYY-MM-DD, inclusive).")
    parser.add_argument("--known-by", default=None, help="Public information cutoff (YYYY-MM-DD, inclusive).")
    parser.add_argument(
        "--reviewed-as-of",
        default=None,
        help="Optional review cutoff (YYYY-MM-DD, >= knownBy). Defaults to knownBy (contemporaneous); later dates are labeled retrospective_review.",
    )
    parser.add_argument("--output", type=Path, default=None, help="Output JSON path (default: data/entity_relationships.json).")
    parser.add_argument("--check", action="store_true", help="Read-only drift & reproducibility check without rewriting files.")
    parser.add_argument("--ledger", action="store_true", help="Emit full analyst BDC decision ledger (unredacted) to stdout.")
    parser.add_argument(
        "--analyst-view",
        action="store_true",
        help="Emit separate analyst review packet (candidate vs accepted counts, pending decisions, discrepancies) to stdout.",
    )
    parser.add_argument(
        "--query",
        choices=("group", "entity", "instrument", "position", "explain"),
        default=None,
        help="Run a read-only analyst query and print JSON result.",
    )
    parser.add_argument("--id", dest="target_id", default=None, help="Target ID for --query.")
    parser.add_argument("--revision-id", default=None, help="Optional revisionId for --query explain.")
    args = parser.parse_args(argv)

    repo_root = args.repo_root.resolve()
    out_path = args.output if args.output is not None else (repo_root / "data" / "entity_relationships.json")

    try:
        if args.ledger:
            unredacted = build_from_repo(
                repo_root, as_of=args.as_of, known_by=args.known_by, reviewed_as_of=args.reviewed_as_of, public_redaction=False
            )
            ledger = build_bdc_decision_ledger(unredacted)
            print(json.dumps(ledger, indent=2, ensure_ascii=False))
            return 0

        if args.analyst_view:
            unredacted = build_from_repo(
                repo_root, as_of=args.as_of, known_by=args.known_by, reviewed_as_of=args.reviewed_as_of, public_redaction=False
            )
            ledger = build_bdc_decision_ledger(unredacted)
            pending_bdc = [r for r in ledger if r.get("reviewStatus") == "proposed" and r.get("proposedTargetInstrument")]
            reopened_bdc = [r for r in ledger if r.get("discrepancies")]
            pending_assertions = [
                {
                    "assertionId": a["assertionId"],
                    "revisionId": a["revisionId"],
                    "subject": a["subject"],
                    "predicate": a["predicate"],
                    "object": a["object"],
                    "governingInstrumentId": a.get("governingInstrumentId"),
                    "operativeStatus": a.get("operativeStatus"),
                    "reviewStatus": a.get("reviewStatus"),
                    "sourceRefs": a.get("sourceRefs"),
                }
                for a in (unredacted.get("assertions") or [])
                if a.get("reviewStatus") == "proposed" and a.get("predicate") != "member_of"
            ]
            packet = {
                "asOf": unredacted["asOf"],
                "knownBy": unredacted["knownBy"],
                "bdcCohortSummary": unredacted["coverage"]["feeds"]["bdc_private_credit"]["byCohort"],
                "assertionReviewCounts": {
                    st: sum(1 for a in (unredacted.get("assertions") or []) if a.get("reviewStatus") == st)
                    for st in ("accepted", "proposed", "rejected", "superseded")
                },
                "pendingBdcCandidateLinks": pending_bdc,
                "reopenedBdcDiscrepancies": reopened_bdc,
                "pendingLegalAssertionsCount": len(pending_assertions),
                "pendingLegalAssertions": pending_assertions,
            }
            print(json.dumps(packet, indent=2, ensure_ascii=False))
            return 0

        if args.query:
            if not args.target_id:
                print("ERROR: --query requires --id.", file=sys.stderr)
                return 2
            snap = build_from_repo(
                repo_root, as_of=args.as_of, known_by=args.known_by, reviewed_as_of=args.reviewed_as_of, public_redaction=True
            )
            if args.query == "group":
                res = group_context(snap, args.target_id, as_of=args.as_of, known_by=args.known_by)
            elif args.query == "entity":
                res = entity_roles(snap, args.target_id, as_of=args.as_of, known_by=args.known_by)
            elif args.query == "instrument":
                res = instrument_context(snap, args.target_id, as_of=args.as_of, known_by=args.known_by)
            elif args.query == "position":
                res = position_resolution(snap, args.target_id, as_of=args.as_of, known_by=args.known_by)
            else:
                res = explain(snap, args.target_id, args.revision_id, as_of=args.as_of, known_by=args.known_by)
            print(json.dumps(res, indent=2, ensure_ascii=False))
            return 0 if res.get("status") != "error" else 1

        snapshot = build_from_repo(
            repo_root, as_of=args.as_of, known_by=args.known_by, reviewed_as_of=args.reviewed_as_of, public_redaction=True
        )
        expected_bytes = canonical_json_bytes(snapshot)

        if args.check:
            if not out_path.exists():
                print(f"CHECK FAILED: target artifact missing: {out_path}", file=sys.stderr)
                return 1
            actual_bytes = out_path.read_bytes()
            if actual_bytes != expected_bytes:
                print(
                    f"CHECK FAILED: {out_path} drifted from deterministic build "
                    f"(asOf={snapshot['asOf']}, knownBy={snapshot['knownBy']}). "
                    "Run `python scripts/build_entity_relationships.py` to regenerate.",
                    file=sys.stderr,
                )
                return 1
            print(
                f"CHECK PASSED: {out_path} matches deterministic build "
                f"(asOf={snapshot['asOf']}, knownBy={snapshot['knownBy']}, "
                f"entities={len(snapshot['entities'])}, instruments={len(snapshot['instruments'])}, "
                f"assertions={len(snapshot['assertions'])}, observations={len(snapshot['observations'])})."
            )
            return 0

        atomic_write_json(out_path, snapshot)
        print(
            f"Wrote {out_path} "
            f"(asOf={snapshot['asOf']}, knownBy={snapshot['knownBy']}, "
            f"entities={len(snapshot['entities'])}, instruments={len(snapshot['instruments'])}, "
            f"obligations={len(snapshot['obligations'])}, assertions={len(snapshot['assertions'])}, "
            f"observations={len(snapshot['observations'])}, mappings={len(snapshot['mappings'])}, "
            f"issues={len(snapshot['issues'])})."
        )
        return 0
    except EntityRelationshipError as exc:
        print(f"ERROR [{exc.code}]: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
