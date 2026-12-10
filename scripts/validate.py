"""Strict schema, URL grounding, date, and referential integrity validator for data/*.json."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
HTTPS_URL_RE = re.compile(r"^https://[^\s]+$")
HTML_TAG_RE = re.compile(r"<\s*(script|iframe|object|embed|style)\b", re.IGNORECASE)

VALID_SECTORS = {"compute", "power"}
VALID_IMPACTS = {"high", "medium", "low"}
VALID_REVIEW_STATUSES = {"ai_generated", "verified", "needs_review"}
VALID_DEADLINE_STATUSES = {"upcoming", "passed", "extended", "cancelled"}


def _load_json(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def _check_safe_text(value: Any, label: str, errors: list[str]) -> None:
    if isinstance(value, str) and HTML_TAG_RE.search(value):
        errors.append(f"{label} contains forbidden HTML tag.")


def validate_data_dir(data_dir: Path = DATA_DIR) -> list[str]:
    errors: list[str] = []

    required_files = ["dockets.json", "events.json", "deadlines.json", "matrix.json", "sources.json", "state.json"]
    loaded: dict[str, dict[str, Any]] = {}
    for fname in required_files:
        fpath = data_dir / fname
        if not fpath.exists():
            errors.append(f"Missing required data file: {fname}")
            continue
        try:
            loaded[fname] = _load_json(fpath)
        except Exception as exc:
            errors.append(f"Invalid JSON in {fname}: {exc}")

    if errors:
        return errors

    # 1. Validate dockets.json
    dockets = loaded["dockets.json"].get("dockets")
    docket_ids: set[str] = set()
    if not isinstance(dockets, list) or not dockets:
        errors.append("dockets.json must contain a non-empty 'dockets' array.")
    else:
        for idx, d in enumerate(dockets):
            prefix = f"dockets[{idx}]"
            did = d.get("id")
            if not isinstance(did, str) or not did.strip():
                errors.append(f"{prefix}: missing non-empty 'id'.")
            elif did in docket_ids:
                errors.append(f"{prefix}: duplicate docket id '{did}'.")
            else:
                docket_ids.add(did)

            for field in ("title", "docketNumber", "agency", "jurisdiction", "status", "summary"):
                if not isinstance(d.get(field), str) or not d[field].strip():
                    errors.append(f"{prefix} ({did}): missing or empty '{field}'.")
                _check_safe_text(d.get(field), f"{prefix}.{field}", errors)

            if d.get("sector") not in VALID_SECTORS:
                errors.append(f"{prefix} ({did}): invalid sector '{d.get('sector')}'.")
            if d.get("significance") not in VALID_IMPACTS:
                errors.append(f"{prefix} ({did}): invalid significance '{d.get('significance')}'.")
            if not isinstance(d.get("primaryUrl"), str) or not HTTPS_URL_RE.match(d["primaryUrl"]):
                errors.append(f"{prefix} ({did}): primaryUrl must be a valid https:// URL.")
            for date_field in ("firstSeen", "lastUpdated"):
                if not isinstance(d.get(date_field), str) or not ISO_DATE_RE.match(d[date_field]):
                    errors.append(f"{prefix} ({did}): '{date_field}' must be YYYY-MM-DD.")

    # 2. Validate events.json
    events = loaded["events.json"].get("events")
    event_ids: set[str] = set()
    if not isinstance(events, list):
        errors.append("events.json must contain an 'events' array.")
    else:
        for idx, ev in enumerate(events):
            prefix = f"events[{idx}]"
            eid = ev.get("id")
            if not isinstance(eid, str) or not eid.strip():
                errors.append(f"{prefix}: missing non-empty 'id'.")
            elif eid in event_ids:
                errors.append(f"{prefix}: duplicate event id '{eid}'.")
            else:
                event_ids.add(eid)

            for field in ("title", "agency", "jurisdiction", "eventType", "summary", "sourceName"):
                if not isinstance(ev.get(field), str) or not ev[field].strip():
                    errors.append(f"{prefix} ({eid}): missing or empty '{field}'.")
                _check_safe_text(ev.get(field), f"{prefix}.{field}", errors)

            if ev.get("sector") not in VALID_SECTORS:
                errors.append(f"{prefix} ({eid}): invalid sector '{ev.get('sector')}'.")
            if ev.get("impact") not in VALID_IMPACTS:
                errors.append(f"{prefix} ({eid}): invalid impact '{ev.get('impact')}'.")
            if ev.get("reviewStatus") not in VALID_REVIEW_STATUSES:
                errors.append(f"{prefix} ({eid}): invalid reviewStatus '{ev.get('reviewStatus')}'.")
            if not isinstance(ev.get("publishedDate"), str) or not ISO_DATE_RE.match(ev["publishedDate"]):
                errors.append(f"{prefix} ({eid}): publishedDate must be YYYY-MM-DD.")
            if not isinstance(ev.get("sourceUrl"), str) or not HTTPS_URL_RE.match(ev["sourceUrl"]):
                errors.append(f"{prefix} ({eid}): sourceUrl must be a valid https:// URL.")
            if ev.get("docketId") is not None and ev["docketId"] not in docket_ids:
                errors.append(f"{prefix} ({eid}): dangling docketId '{ev['docketId']}'.")
            if not isinstance(ev.get("keyTakeaways"), list) or not ev["keyTakeaways"]:
                errors.append(f"{prefix} ({eid}): keyTakeaways must be a non-empty list.")
            else:
                for t_idx, item in enumerate(ev["keyTakeaways"]):
                    _check_safe_text(item, f"{prefix}.keyTakeaways[{t_idx}]", errors)

    # 3. Validate deadlines.json
    deadlines = loaded["deadlines.json"].get("deadlines")
    dl_ids: set[str] = set()
    if not isinstance(deadlines, list):
        errors.append("deadlines.json must contain a 'deadlines' array.")
    else:
        for idx, dl in enumerate(deadlines):
            prefix = f"deadlines[{idx}]"
            dlid = dl.get("id")
            if not isinstance(dlid, str) or not dlid.strip():
                errors.append(f"{prefix}: missing non-empty 'id'.")
            elif dlid in dl_ids:
                errors.append(f"{prefix}: duplicate deadline id '{dlid}'.")
            else:
                dl_ids.add(dlid)

            if not isinstance(dl.get("date"), str) or not ISO_DATE_RE.match(dl["date"]):
                errors.append(f"{prefix} ({dlid}): date must be YYYY-MM-DD.")
            if dl.get("sector") not in VALID_SECTORS:
                errors.append(f"{prefix} ({dlid}): invalid sector '{dl.get('sector')}'.")
            if dl.get("status") not in VALID_DEADLINE_STATUSES:
                errors.append(f"{prefix} ({dlid}): invalid status '{dl.get('status')}'.")
            if not isinstance(dl.get("sourceUrl"), str) or not HTTPS_URL_RE.match(dl["sourceUrl"]):
                errors.append(f"{prefix} ({dlid}): sourceUrl must be a valid https:// URL.")
            if dl.get("docketId") is not None and dl["docketId"] not in docket_ids:
                errors.append(f"{prefix} ({dlid}): dangling docketId '{dl['docketId']}'.")

    # 4. Validate matrix.json
    matrix = loaded["matrix.json"]
    for key in ("computeDerivativesMatrix", "powerTariffsMatrix"):
        rows = matrix.get(key)
        if not isinstance(rows, list) or not rows:
            errors.append(f"matrix.json: '{key}' must be a non-empty list.")
            continue
        for idx, row in enumerate(rows):
            if not isinstance(row.get("sourceUrl"), str) or not HTTPS_URL_RE.match(row["sourceUrl"]):
                errors.append(f"matrix.{key}[{idx}]: invalid sourceUrl.")
            if row.get("docketId") is not None and row["docketId"] not in docket_ids:
                errors.append(f"matrix.{key}[{idx}]: dangling docketId '{row['docketId']}'.")

    return errors


def main() -> int:
    errors = validate_data_dir(DATA_DIR)
    if errors:
        print(f"Validation FAILED with {len(errors)} error(s):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    print("Validation PASSED: all data/*.json schemas, URLs, dates, and docket links are valid.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
