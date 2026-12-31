"""Strict schema, calendar-date, URL, HTML/XSS, TODO(, length-cap, ID, and landing-page validator."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts.schema_loader import (
    is_after_tomorrow,
    is_landing_page_url,
    is_valid_https_url,
    is_valid_iso_date,
    load_schema,
)

DATA_DIR = ROOT_DIR / "data"
HTML_ANGLE_TAG_RE = re.compile(r"<[A-Za-z]")
ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{2,100}$")
VERIFIED_BY_RE = re.compile(r"^[A-Z]{2,4}$")
PSEUDO_DOC_ID_RE = re.compile(r"^[A-Z]+-\d{8}$")
TODO_RE = re.compile(r"TODO\(")
TODO_DAVE_RE = re.compile(r"TODO_DAVE")
ISO_UTC_TS_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)$")


def is_valid_iso_date_or_timestamp(val: Any) -> bool:
    if not isinstance(val, str):
        return False
    if is_valid_iso_date(val):
        return True
    if ISO_UTC_TS_RE.match(val):
        return is_valid_iso_date(val[:10])
    return False


def _check_text_fields(obj: Any, path: str, errors: list[str], allow_todo_dave: bool = False) -> None:
    if isinstance(obj, str):
        if HTML_ANGLE_TAG_RE.search(obj):
            errors.append(f"{path}: contains forbidden '<tag' markup.")
        if TODO_RE.search(obj):
            errors.append(f"{path}: contains forbidden public 'TODO(' placeholder.")
        if not allow_todo_dave and TODO_DAVE_RE.search(obj):
            errors.append(f"{path}: contains forbidden public 'TODO_DAVE' placeholder (allowed on hidden records only).")
    elif isinstance(obj, list):
        for idx, item in enumerate(obj):
            _check_text_fields(item, f"{path}[{idx}]", errors, allow_todo_dave=allow_todo_dave)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if k in ("sourceUrl", "primaryUrl", "url"):
                continue
            _check_text_fields(v, f"{path}.{k}", errors, allow_todo_dave=allow_todo_dave)


def _check_verified_fields(rec: dict[str, Any], label: str, errors: list[str]) -> None:
    if rec.get("reviewStatus") == "verified":
        vby = rec.get("verifiedBy")
        vat = rec.get("verifiedAt")
        if not isinstance(vby, str) or not VERIFIED_BY_RE.match(vby):
            errors.append(f"{label}: verified record requires verifiedBy matching ^[A-Z]{{2,4}}$.")
        if not is_valid_iso_date_or_timestamp(vat):
            errors.append(f"{label}: verified record requires valid ISO verifiedAt date or UTC timestamp.")
    elif rec.get("reviewStatus") == "rejected":
        reason = rec.get("rejectedReason")
        if reason is not None and (not isinstance(reason, str) or not reason.strip()):
            errors.append(f"{label}: rejectedReason must be a non-empty string when present.")
        rat = rec.get("rejectedAt")
        if rat is not None and not is_valid_iso_date_or_timestamp(rat):
            errors.append(f"{label}: rejectedAt must be a valid ISO date or UTC timestamp.")


def _check_document_id_warning(
    doc_id: Any,
    docket_num: str,
    label: str,
    warnings: list[str],
) -> None:
    if not isinstance(doc_id, str) or not doc_id.strip():
        return
    val = doc_id.strip()
    if PSEUDO_DOC_ID_RE.match(val):
        warnings.append(f"{label}: documentId '{val}' looks like an invented pseudo-ID.")
    if docket_num and val.lower() in docket_num.lower() and not val.startswith("FR Doc "):
        warnings.append(f"{label}: documentId '{val}' duplicates docketNumber '{docket_num}'.")


def validate_single_event(
    ev: dict[str, Any],
    docket_ids: set[str],
    schema: dict[str, Any],
    prefix: str = "event",
    warnings: list[str] | None = None,
    strict: bool = False,
    dockets_by_id: dict[str, dict[str, Any]] | None = None,
) -> list[str]:
    errors: list[str] = []
    warn_list = warnings if warnings is not None else []
    eid = ev.get("id")
    if not isinstance(eid, str) or not ID_RE.match(eid):
        errors.append(f"{prefix}: id '{eid}' must match ^[a-z0-9][a-z0-9-]{{2,100}}$.")

    for field in ("title", "agency", "jurisdiction", "eventType", "summary"):
        if not isinstance(ev.get(field), str) or not ev[field].strip():
            errors.append(f"{prefix} ({eid}): missing or empty '{field}'.")

    # R1-5 length caps
    if isinstance(ev.get("title"), str) and len(ev["title"]) > 300:
        errors.append(f"{prefix} ({eid}): title exceeds 300 characters.")
    if isinstance(ev.get("summary"), str) and len(ev["summary"]) > 1500:
        errors.append(f"{prefix} ({eid}): summary exceeds 1500 characters.")
    if isinstance(ev.get("whyItMatters"), str) and len(ev["whyItMatters"]) > 600:
        errors.append(f"{prefix} ({eid}): whyItMatters exceeds 600 characters.")

    _check_text_fields(ev, f"{prefix}({eid})", errors, allow_todo_dave=(ev.get("reviewStatus") == "rejected"))
    _check_verified_fields(ev, f"{prefix} ({eid})", errors)

    if ev.get("agency") not in schema["agencies"]:
        errors.append(f"{prefix} ({eid}): invalid agency '{ev.get('agency')}'.")
    if ev.get("region") is not None and ev.get("region") not in schema.get("regions", ["US", "UK"]):
        errors.append(f"{prefix} ({eid}): invalid region '{ev.get('region')}'.")
    if ev.get("sector") not in schema["sectors"]:
        errors.append(f"{prefix} ({eid}): invalid sector '{ev.get('sector')}'.")
    if ev.get("impact") not in schema["impactLevels"]:
        errors.append(f"{prefix} ({eid}): invalid impact '{ev.get('impact')}'.")
    if ev.get("reviewStatus") not in schema["reviewStatuses"]:
        errors.append(f"{prefix} ({eid}): invalid reviewStatus '{ev.get('reviewStatus')}'.")
    if ev.get("evidenceDepth") is not None and ev.get("evidenceDepth") not in schema.get("evidenceDepths", []):
        errors.append(f"{prefix} ({eid}): invalid evidenceDepth '{ev.get('evidenceDepth')}'.")
    if ev.get("eventType") not in schema["eventTypes"]:
        errors.append(f"{prefix} ({eid}): invalid eventType '{ev.get('eventType')}'.")
    if ev.get("status", "active") not in schema["eventStatuses"]:
        errors.append(f"{prefix} ({eid}): invalid status '{ev.get('status')}'.")

    if not isinstance(ev.get("crossMarket"), bool):
        errors.append(f"{prefix} ({eid}): crossMarket must be a boolean.")
    score = ev.get("relevanceScore")
    if not isinstance(score, int) or isinstance(score, bool) or not (0 <= score <= 100):
        errors.append(f"{prefix} ({eid}): relevanceScore must be an int 0..100.")

    pub_date = ev.get("publishedDate")
    if not is_valid_iso_date(pub_date):
        errors.append(f"{prefix} ({eid}): publishedDate '{pub_date}' is not a valid YYYY-MM-DD date.")
    elif is_after_tomorrow(pub_date):
        errors.append(f"{prefix} ({eid}): publishedDate '{pub_date}' cannot be in the future.")

    if ev.get("updatedAt") is not None and not is_valid_iso_date(ev.get("updatedAt")):
        errors.append(f"{prefix} ({eid}): updatedAt '{ev.get('updatedAt')}' is not a valid YYYY-MM-DD date.")

    source_url = ev.get("sourceUrl")
    if source_url == "":
        if ev.get("reviewStatus") != "needs_review":
            errors.append(f"{prefix} ({eid}): empty sourceUrl is only allowed while reviewStatus is 'needs_review'.")
    elif not is_valid_https_url(source_url):
        errors.append(f"{prefix} ({eid}): sourceUrl must be a valid https:// URL without spaces or angle brackets.")
    elif is_landing_page_url(source_url, schema):
        msg = f"{prefix} ({eid}): sourceUrl '{source_url}' looks like a landing page rather than a document link."
        if strict and ev.get("reviewStatus") == "verified":
            errors.append(msg + " (forbidden on verified records in --strict mode)")
        else:
            warn_list.append(msg)

    if ev.get("docketId") is not None and ev["docketId"] not in docket_ids:
        errors.append(f"{prefix} ({eid}): dangling docketId '{ev['docketId']}'.")
    if ev.get("secondaryDocketIds") is not None:
        if not isinstance(ev["secondaryDocketIds"], list):
            errors.append(f"{prefix} ({eid}): secondaryDocketIds must be a list.")
        else:
            for s_did in ev["secondaryDocketIds"]:
                if not isinstance(s_did, str) or s_did not in docket_ids:
                    errors.append(f"{prefix} ({eid}): dangling secondaryDocketIds ref '{s_did}'.")

    docket_num = ""
    if dockets_by_id and ev.get("docketId") in dockets_by_id:
        docket_num = str(dockets_by_id[ev["docketId"]].get("docketNumber") or "")
    _check_document_id_warning(ev.get("documentId"), docket_num, f"{prefix} ({eid})", warn_list)

    if not isinstance(ev.get("keyTakeaways"), list) or not ev["keyTakeaways"]:
        errors.append(f"{prefix} ({eid}): keyTakeaways must be a non-empty list.")
    else:
        for t_idx, item in enumerate(ev["keyTakeaways"]):
            if not isinstance(item, str) or not item.strip():
                errors.append(f"{prefix} ({eid}): keyTakeaways[{t_idx}] must be a non-empty string.")
            elif len(item) > 400:
                errors.append(f"{prefix} ({eid}): keyTakeaways[{t_idx}] exceeds 400 characters.")

    if "keyFigures" in ev:
        if not isinstance(ev["keyFigures"], list) or len(ev["keyFigures"]) > 5:
            errors.append(f"{prefix} ({eid}): keyFigures must be a list of at most 5 short strings.")
        else:
            for k_idx, kf in enumerate(ev["keyFigures"]):
                if not isinstance(kf, str) or not kf.strip() or len(kf) > 40:
                    errors.append(f"{prefix} ({eid}): keyFigures[{k_idx}] must be a non-empty string <= 40 chars.")

    for list_field in ("sources", "relatedPosts"):
        if list_field in ev:
            if not isinstance(ev[list_field], list):
                errors.append(f"{prefix} ({eid}): {list_field} must be a list.")
            else:
                for s_idx, src in enumerate(ev[list_field]):
                    if not isinstance(src, dict) or not is_valid_https_url(src.get("url")):
                        errors.append(f"{prefix} ({eid}).{list_field}[{s_idx}]: invalid https URL.")

    note = ev.get("analystNote")
    if note is not None and note != "":
        if not isinstance(note, str) or len(note) > 400:
            errors.append(f"{prefix} ({eid}): analystNote must be a string <= 400 characters.")
        if ev.get("reviewStatus") != "verified":
            errors.append(f"{prefix} ({eid}): analystNote is only permitted when reviewStatus is 'verified'.")

    for bm_field in ("bridgeMechanism", "bridgeCounterargument"):
        bm_val = ev.get(bm_field)
        if bm_val is not None and bm_val != "":
            if not isinstance(bm_val, str) or len(bm_val) > 500:
                errors.append(f"{prefix} ({eid}): {bm_field} must be a string <= 500 characters.")

    return errors


def validate_single_deadline(
    dl: dict[str, Any],
    docket_ids: set[str],
    schema: dict[str, Any],
    prefix: str = "deadline",
    warnings: list[str] | None = None,
    strict: bool = False,
) -> list[str]:
    errors: list[str] = []
    warn_list = warnings if warnings is not None else []
    dlid = dl.get("id")
    if not isinstance(dlid, str) or not ID_RE.match(dlid):
        errors.append(f"{prefix}: id '{dlid}' must match ^[a-z0-9][a-z0-9-]{{2,100}}$.")

    if isinstance(dl.get("title"), str) and len(dl["title"]) > 300:
        errors.append(f"{prefix} ({dlid}): title exceeds 300 characters.")

    _check_text_fields(dl, f"{prefix}({dlid})", errors, allow_todo_dave=(dl.get("reviewStatus") == "rejected"))
    _check_verified_fields(dl, f"{prefix} ({dlid})", errors)

    if not is_valid_iso_date(dl.get("date")):
        errors.append(f"{prefix} ({dlid}): date '{dl.get('date')}' is not a valid YYYY-MM-DD date.")
    if dl.get("dateCertainty") not in schema["dateCertainties"]:
        errors.append(f"{prefix} ({dlid}): invalid dateCertainty '{dl.get('dateCertainty')}'.")
    if dl.get("deadlineType") not in schema["deadlineTypes"]:
        errors.append(f"{prefix} ({dlid}): invalid deadlineType '{dl.get('deadlineType')}'.")
    if dl.get("agency") not in schema["agencies"]:
        errors.append(f"{prefix} ({dlid}): invalid agency '{dl.get('agency')}'.")
    if dl.get("region") is not None and dl.get("region") not in schema.get("regions", ["US", "UK"]):
        errors.append(f"{prefix} ({dlid}): invalid region '{dl.get('region')}'.")
    if dl.get("sector") not in schema["sectors"]:
        errors.append(f"{prefix} ({dlid}): invalid sector '{dl.get('sector')}'.")
    if dl.get("status") not in schema["deadlineStatuses"]:
        errors.append(f"{prefix} ({dlid}): invalid status '{dl.get('status')}'.")
    if dl.get("reviewStatus") not in schema["reviewStatuses"]:
        errors.append(f"{prefix} ({dlid}): invalid reviewStatus '{dl.get('reviewStatus')}'.")

    source_url = dl.get("sourceUrl")
    if source_url == "":
        if dl.get("reviewStatus") != "needs_review":
            errors.append(f"{prefix} ({dlid}): empty sourceUrl is only allowed on needs_review records.")
    elif not is_valid_https_url(source_url):
        errors.append(f"{prefix} ({dlid}): sourceUrl must be a valid https:// URL.")
    elif is_landing_page_url(source_url, schema):
        msg = f"{prefix} ({dlid}): sourceUrl '{source_url}' looks like a landing page."
        if strict and dl.get("reviewStatus") == "verified":
            errors.append(msg + " (forbidden on verified records in --strict mode)")
        else:
            warn_list.append(msg)

    if dl.get("docketId") is not None and dl["docketId"] not in docket_ids:
        errors.append(f"{prefix} ({dlid}): dangling docketId '{dl['docketId']}'.")
    if dl.get("secondaryDocketIds") is not None:
        if not isinstance(dl["secondaryDocketIds"], list):
            errors.append(f"{prefix} ({dlid}): secondaryDocketIds must be a list.")
        else:
            for s_did in dl["secondaryDocketIds"]:
                if not isinstance(s_did, str) or s_did not in docket_ids:
                    errors.append(f"{prefix} ({dlid}): dangling secondaryDocketIds ref '{s_did}'.")
    if dl.get("cutoffTime") is not None:
        if not isinstance(dl["cutoffTime"], str) or not re.match(r"^\d{2}:\d{2}$", dl["cutoffTime"]):
            errors.append(f"{prefix} ({dlid}): cutoffTime must be HH:MM (24-hour).")
        if not isinstance(dl.get("cutoffTimezone"), str) or not dl["cutoffTimezone"].strip():
            errors.append(f"{prefix} ({dlid}): cutoffTimezone is required when cutoffTime is set.")
    if dl.get("cutoffKind") is not None and dl["cutoffKind"] not in ("filing_cutoff", "meeting", "watch"):
        errors.append(f"{prefix} ({dlid}): invalid cutoffKind '{dl['cutoffKind']}'.")
    if dl.get("completedDate") is not None and not is_valid_iso_date(dl.get("completedDate")):
        errors.append(f"{prefix} ({dlid}): completedDate '{dl.get('completedDate')}' must be YYYY-MM-DD.")

    return errors


def validate_payloads_in_memory(
    dockets_doc: dict[str, Any],
    events_doc: dict[str, Any],
    deadlines_doc: dict[str, Any],
    matrix_doc: dict[str, Any],
    state_doc: dict[str, Any],
    schema: dict[str, Any],
    strict: bool = False,
    changelog_doc: dict[str, Any] | None = None,
    meta_doc: dict[str, Any] | None = None,
    status_doc: dict[str, Any] | None = None,
) -> tuple[list[str], list[str]]:
    """Validate all payloads strictly in memory before any atomic disk write (R1-2)."""
    errors: list[str] = []
    warnings: list[str] = []

    # 1. Dockets
    dockets = dockets_doc.get("dockets")
    docket_ids: set[str] = set()
    dockets_by_id: dict[str, dict[str, Any]] = {}
    if not isinstance(dockets, list) or not dockets:
        errors.append("dockets.json must contain a non-empty 'dockets' array.")
    else:
        for idx, d in enumerate(dockets):
            prefix = f"dockets[{idx}]"
            did = d.get("id")
            if not isinstance(did, str) or not ID_RE.match(did):
                errors.append(f"{prefix}: id '{did}' must match ^[a-z0-9][a-z0-9-]{{2,100}}$.")
            elif did in docket_ids:
                errors.append(f"{prefix}: duplicate docket id '{did}'.")
            else:
                docket_ids.add(did)
                dockets_by_id[did] = d

            _check_text_fields(d, f"{prefix}({did})", errors)
            _check_verified_fields(d, f"{prefix} ({did})", errors)
            for field in ("title", "docketNumber", "agency", "jurisdiction", "status", "summary"):
                if not isinstance(d.get(field), str) or not d[field].strip():
                    errors.append(f"{prefix} ({did}): missing or empty '{field}'.")
            if isinstance(d.get("title"), str) and len(d["title"]) > 300:
                errors.append(f"{prefix} ({did}): title exceeds 300 chars.")
            if isinstance(d.get("summary"), str) and len(d["summary"]) > 1500:
                errors.append(f"{prefix} ({did}): summary exceeds 1500 chars.")
            if d.get("agency") not in schema["agencies"]:
                errors.append(f"{prefix} ({did}): invalid agency '{d.get('agency')}'.")
            if d.get("region") is not None and d.get("region") not in schema.get("regions", ["US", "UK"]):
                errors.append(f"{prefix} ({did}): invalid region '{d.get('region')}'.")
            if d.get("sector") not in schema["sectors"]:
                errors.append(f"{prefix} ({did}): invalid sector '{d.get('sector')}'.")
            if d.get("significance") not in schema["impactLevels"]:
                errors.append(f"{prefix} ({did}): invalid significance '{d.get('significance')}'.")
            if d.get("reviewStatus") not in schema["reviewStatuses"]:
                errors.append(f"{prefix} ({did}): invalid reviewStatus '{d.get('reviewStatus')}'.")
            if not isinstance(d.get("crossMarket"), bool):
                errors.append(f"{prefix} ({did}): crossMarket must be a boolean.")
            for date_field in ("firstSeen", "lastUpdated"):
                if not is_valid_iso_date(d.get(date_field)):
                    errors.append(f"{prefix} ({did}): '{date_field}' must be a valid YYYY-MM-DD date.")

            purl = d.get("primaryUrl")
            if not is_valid_https_url(purl):
                errors.append(f"{prefix} ({did}): primaryUrl must be a valid https:// URL.")
            elif is_landing_page_url(purl, schema):
                msg = f"{prefix} ({did}): primaryUrl '{purl}' looks like a landing page."
                if strict and d.get("reviewStatus") == "verified":
                    errors.append(msg + " (forbidden on verified records in --strict mode)")
                else:
                    warnings.append(msg)

            _check_document_id_warning(d.get("documentId"), str(d.get("docketNumber") or ""), f"{prefix} ({did})", warnings)

            if "keyFigures" in d:
                if not isinstance(d["keyFigures"], list) or len(d["keyFigures"]) > 5:
                    errors.append(f"{prefix} ({did}): keyFigures must be a list of at most 5 short strings.")
                else:
                    for k_idx, kf in enumerate(d["keyFigures"]):
                        if not isinstance(kf, str) or not kf.strip() or len(kf) > 40:
                            errors.append(f"{prefix} ({did}): keyFigures[{k_idx}] must be a non-empty string <= 40 chars.")

            for list_field in ("sources", "relatedPosts"):
                if list_field in d:
                    if not isinstance(d[list_field], list):
                        errors.append(f"{prefix} ({did}): {list_field} must be a list.")
                    else:
                        for s_idx, src in enumerate(d[list_field]):
                            if not isinstance(src, dict) or not is_valid_https_url(src.get("url")):
                                errors.append(f"{prefix} ({did}).{list_field}[{s_idx}]: invalid https URL.")

            note = d.get("analystNote")
            if note is not None and note != "":
                if not isinstance(note, str) or len(note) > 400:
                    errors.append(f"{prefix} ({did}): analystNote must be <= 400 chars.")
                if d.get("reviewStatus") != "verified":
                    errors.append(f"{prefix} ({did}): analystNote is only permitted on verified records.")

        # Validate relatedDockets references once all docket_ids are collected
        for idx, d in enumerate(dockets):
            rel = d.get("relatedDockets")
            if rel is None:
                continue
            if not isinstance(rel, list):
                errors.append(f"dockets[{idx}] ({d.get('id')}): relatedDockets must be a list.")
                continue
            for r_id in rel:
                if not isinstance(r_id, str) or r_id not in docket_ids:
                    errors.append(f"dockets[{idx}] ({d.get('id')}): dangling relatedDockets ref '{r_id}'.")

    # 2. Events
    events = events_doc.get("events")
    event_ids: set[str] = set()
    if not isinstance(events, list):
        errors.append("events.json must contain an 'events' array.")
    else:
        for idx, ev in enumerate(events):
            eid = ev.get("id")
            if isinstance(eid, str) and eid in event_ids:
                errors.append(f"events[{idx}]: duplicate event id '{eid}'.")
            elif isinstance(eid, str):
                event_ids.add(eid)
            errors.extend(
                validate_single_event(ev, docket_ids, schema, f"events[{idx}]", warnings, strict=strict, dockets_by_id=dockets_by_id)
            )

    # 3. Deadlines
    deadlines = deadlines_doc.get("deadlines")
    dl_ids: set[str] = set()
    if not isinstance(deadlines, list):
        errors.append("deadlines.json must contain a 'deadlines' array.")
    else:
        for idx, dl in enumerate(deadlines):
            dlid = dl.get("id")
            if isinstance(dlid, str) and dlid in dl_ids:
                errors.append(f"deadlines[{idx}]: duplicate deadline id '{dlid}'.")
            elif isinstance(dlid, str):
                dl_ids.add(dlid)
            errors.extend(validate_single_deadline(dl, docket_ids, schema, f"deadlines[{idx}]", warnings, strict=strict))

    # 4. Matrix
    if "lastReviewed" in matrix_doc:
        errors.append("matrix.json: deprecated field 'lastReviewed' must be removed.")
    _check_text_fields(matrix_doc, "matrix", errors)
    for key in ("computeDerivativesMatrix", "powerTariffsMatrix"):
        rows = matrix_doc.get(key)
        if not isinstance(rows, list) or not rows:
            errors.append(f"matrix.json: '{key}' must be a non-empty list.")
            continue
        for idx, row in enumerate(rows):
            if row.get("reviewStatus") not in schema["reviewStatuses"]:
                errors.append(f"matrix.{key}[{idx}]: invalid reviewStatus '{row.get('reviewStatus')}'.")
            if row.get("regulator") not in schema["agencies"]:
                errors.append(f"matrix.{key}[{idx}]: invalid regulator '{row.get('regulator')}'.")
            if row.get("region") is not None and row.get("region") not in schema.get("regions", ["US", "UK"]):
                errors.append(f"matrix.{key}[{idx}]: invalid region '{row.get('region')}'.")
            if row.get("statusCategory") not in schema["matrixStatusCategories"]:
                errors.append(f"matrix.{key}[{idx}]: invalid statusCategory '{row.get('statusCategory')}'.")
            _check_verified_fields(row, f"matrix.{key}[{idx}]", errors)
            surl = row.get("sourceUrl")
            if not is_valid_https_url(surl):
                errors.append(f"matrix.{key}[{idx}]: invalid sourceUrl.")
            elif is_landing_page_url(surl, schema):
                msg = f"matrix.{key}[{idx}]: sourceUrl '{surl}' looks like a landing page."
                if strict and row.get("reviewStatus") == "verified":
                    errors.append(msg + " (forbidden on verified records in --strict mode)")
                else:
                    warnings.append(msg)
            if row.get("docketId") is not None and row["docketId"] not in docket_ids:
                errors.append(f"matrix.{key}[{idx}]: dangling docketId '{row['docketId']}'.")

    exposure_rows = matrix_doc.get("exposureMatrix")
    if exposure_rows is not None:
        allowed_lenses = {"lender", "neocloud", "derivatives"}
        if not isinstance(exposure_rows, list) or not exposure_rows:
            errors.append("matrix.json: 'exposureMatrix' must be a non-empty list when present.")
        else:
            exp_ids: set[str] = set()
            for idx, row in enumerate(exposure_rows):
                rid = row.get("id")
                if not isinstance(rid, str) or not ID_RE.match(rid):
                    errors.append(f"matrix.exposureMatrix[{idx}]: invalid id '{rid}'.")
                elif rid in exp_ids:
                    errors.append(f"matrix.exposureMatrix[{idx}]: duplicate id '{rid}'.")
                else:
                    exp_ids.add(rid)
                for req_f in (
                    "development",
                    "regulatoryCertainty",
                    "analyticalConfidence",
                    "initialObligor",
                    "ultimateRiskBearer",
                    "capitalReq",
                    "timeToPower",
                    "fixedCosts",
                    "breakEvenUtilization",
                    "availableHours",
                    "residualHedgeRisk",
                    "rationale",
                    "counterargument",
                ):
                    if not isinstance(row.get(req_f), str) or not row[req_f].strip():
                        errors.append(f"matrix.exposureMatrix[{idx}]: missing or empty '{req_f}'.")
                if row.get("analyticalConfidence") not in ("High", "Medium", "Exploratory"):
                    errors.append(
                        f"matrix.exposureMatrix[{idx}]: analyticalConfidence must be High, Medium, or Exploratory."
                    )
                lenses = row.get("lenses")
                if not isinstance(lenses, list) or not lenses or any(l not in allowed_lenses for l in lenses):
                    errors.append(f"matrix.exposureMatrix[{idx}]: lenses must be a non-empty subset of {sorted(allowed_lenses)}.")
                else:
                    lens_analysis = row.get("lensAnalysis")
                    if not isinstance(lens_analysis, dict):
                        errors.append(f"matrix.exposureMatrix[{idx}]: missing 'lensAnalysis' object.")
                    else:
                        for lens_key in lenses:
                            val = lens_analysis.get(lens_key)
                            if not isinstance(val, str) or not val.strip():
                                errors.append(
                                    f"matrix.exposureMatrix[{idx}]: lensAnalysis missing non-empty text for lens '{lens_key}'."
                                )
                if row.get("docketId") is not None and row["docketId"] not in docket_ids:
                    errors.append(f"matrix.exposureMatrix[{idx}]: dangling docketId '{row['docketId']}'.")
                if row.get("region") is not None and row.get("region") not in schema.get("regions", ["US", "UK"]):
                    errors.append(f"matrix.exposureMatrix[{idx}]: invalid region '{row.get('region')}'.")
                if row.get("markets") is not None:
                    allowed_mkts = set(schema.get("markets", ["compute", "power"]))
                    mkts = row.get("markets")
                    if not isinstance(mkts, list) or not mkts or any(m not in allowed_mkts for m in mkts):
                        errors.append(f"matrix.exposureMatrix[{idx}]: markets must be a non-empty subset of {sorted(allowed_mkts)}.")

    # 5. State, Status, Meta, Changelog
    if not isinstance(state_doc.get("seenUrls"), dict):
        errors.append("state.json: 'seenUrls' must be an object mapping URL -> YYYY-MM-DD.")
    if not isinstance(state_doc.get("collectorHealth"), dict):
        errors.append("state.json: 'collectorHealth' must be an object.")
    if status_doc is not None and not isinstance(status_doc.get("collectorHealth"), dict):
        errors.append("status.json: 'collectorHealth' must be an object.")
    if meta_doc is not None and not isinstance(meta_doc.get("counts"), dict):
        errors.append("meta.json: missing 'counts' object.")
    if changelog_doc is not None:
        _check_text_fields(changelog_doc, "changelog", errors)

    return errors, warnings


def validate_credit_deals(doc: dict[str, Any], docket_ids: set[str]) -> list[str]:
    """Validate optional data/credit_deals.json (primary SEC EDGAR AI-infrastructure credit tape)."""
    errors: list[str] = []
    _check_text_fields(doc, "credit_deals", errors)
    deals = doc.get("deals")
    if not isinstance(deals, list) or not deals:
        errors.append("credit_deals.json: 'deals' must be a non-empty list.")
        return errors
    seen: set[str] = set()
    allowed_cats = {"Neocloud", "AI-HPC", "DC REIT", "Hyperscaler"}
    allowed_collat = {
        "GPU Hardware",
        "Hyperscaler Lease-Backed",
        "Lease-Backed (Other / Undisclosed)",
        "Data-Center Real Estate",
        "Corporate / All-Assets Secured",
        "Corporate / Unsecured",
    }
    allowed_currencies = {"USD", "EUR"}
    allowed_tenant_disc = {"named", "described", "undisclosed"}
    allowed_inst_types = {
        "project_notes",
        "term_loan",
        "ddtl",
        "revolver",
        "convertible",
        "corporate_notes",
        "lease_credit_support",
    }
    allowed_parent_guar = {
        "unconditional",
        "limited_bad_acts",
        "limited_other",
        "completion_only",
        "none",
        "not_stated",
    }
    allowed_benchmarks = {
        "term_sofr",
        "daily_compounded_sofr",
        "fixed",
        "floating_other",
        "mixed_fixed_floating",
        "not_applicable",
    }
    for idx, deal in enumerate(deals):
        did = deal.get("id")
        if not isinstance(did, str) or not ID_RE.match(did):
            errors.append(f"credit_deals[{idx}]: invalid id '{did}'.")
        elif did in seen:
            errors.append(f"credit_deals[{idx}]: duplicate id '{did}'.")
        else:
            seen.add(did)
        if not is_valid_iso_date(deal.get("date")):
            errors.append(f"credit_deals[{idx}] ({did}): invalid date '{deal.get('date')}'.")
        if deal.get("issue_date") is not None and not is_valid_iso_date(deal.get("issue_date")):
            errors.append(f"credit_deals[{idx}] ({did}): invalid issue_date '{deal.get('issue_date')}'.")
        if deal.get("issuerCategory") not in allowed_cats:
            errors.append(f"credit_deals[{idx}] ({did}): invalid issuerCategory '{deal.get('issuerCategory')}'.")
        if deal.get("collateralType") not in allowed_collat:
            errors.append(f"credit_deals[{idx}] ({did}): invalid collateralType '{deal.get('collateralType')}'.")
        amt = deal.get("amountUsdM")
        if not isinstance(amt, (int, float)) or isinstance(amt, bool) or amt < 0:
            errors.append(f"credit_deals[{idx}] ({did}): amountUsdM must be a non-negative number.")
        surl = deal.get("sourceUrl")
        if not is_valid_https_url(surl) or "sec.gov/" not in str(surl).lower():
            errors.append(f"credit_deals[{idx}] ({did}): sourceUrl must be a valid primary https://www.sec.gov/... URL.")
        for supp_url in deal.get("supplemental_source_urls") or []:
            if not is_valid_https_url(supp_url) or "sec.gov/" not in str(supp_url).lower():
                errors.append(f"credit_deals[{idx}] ({did}): supplemental_source_urls entry must be a valid https://www.sec.gov/... URL.")
        rel_d = deal.get("relatedDocketId")
        if rel_d and rel_d not in docket_ids:
            errors.append(f"credit_deals[{idx}] ({did}): dangling relatedDocketId '{rel_d}'.")

        jur_site_tokens = {
            "va_dominion": ("virginia", ", va"),
            "tx_ercot": ("texas", ", tx"),
            "oh_aep": ("ohio", ", oh"),
            "or_pge": ("oregon", ", or"),
            "wi_we_energies": ("wisconsin", ", wi"),
            "uk_ofgem": ("united kingdom", "england", "scotland", "wales", "britain", ", uk"),
        }
        sjur = deal.get("stressJurisdiction")
        if sjur is not None:
            if sjur not in jur_site_tokens:
                errors.append(f"credit_deals[{idx}] ({did}): invalid stressJurisdiction '{sjur}'.")
            else:
                site_blob = " ".join(str(s).lower() for s in (deal.get("site_locations") or []))
                if not any(tok in site_blob for tok in jur_site_tokens[sjur]):
                    errors.append(
                        f"credit_deals[{idx}] ({did}): stressJurisdiction '{sjur}' does not match disclosed site_locations {deal.get('site_locations')}."
                    )

        # Quote-locked structured schema checks (v2.1+)
        if deal.get("currency") not in allowed_currencies:
            errors.append(f"credit_deals[{idx}] ({did}): invalid currency '{deal.get('currency')}'.")
        ploc = deal.get("principal_local_m")
        if not isinstance(ploc, (int, float)) or isinstance(ploc, bool) or ploc < 0:
            errors.append(f"credit_deals[{idx}] ({did}): principal_local_m must be a non-negative number.")
        ip = deal.get("issue_price")
        if ip is not None and (not isinstance(ip, (int, float)) or isinstance(ip, bool) or not (50 <= ip <= 120)):
            errors.append(f"credit_deals[{idx}] ({did}): issue_price must be null or a percentage between 50 and 120.")
        tdisc = deal.get("tenant_disclosure")
        if tdisc not in allowed_tenant_disc:
            errors.append(f"credit_deals[{idx}] ({did}): invalid tenant_disclosure '{tdisc}'.")
        tname = deal.get("tenant_name")
        if tdisc == "named" and not (isinstance(tname, str) and tname.strip()):
            errors.append(f"credit_deals[{idx}] ({did}): tenant_disclosure='named' requires non-empty tenant_name.")
        if tdisc == "undisclosed" and tname is not None:
            errors.append(f"credit_deals[{idx}] ({did}): tenant_disclosure='undisclosed' must have tenant_name=null.")
        if deal.get("instrument_type") not in allowed_inst_types:
            errors.append(f"credit_deals[{idx}] ({did}): invalid instrument_type '{deal.get('instrument_type')}'.")
        sites = deal.get("site_locations")
        if not isinstance(sites, list) or not all(isinstance(s, str) and s.strip() for s in sites):
            errors.append(f"credit_deals[{idx}] ({did}): site_locations must be a list of non-empty strings.")
        for mw_field in ("it_mw", "utility_mw"):
            mw_val = deal.get(mw_field)
            if mw_val is not None and (not isinstance(mw_val, (int, float)) or isinstance(mw_val, bool) or mw_val <= 0):
                errors.append(f"credit_deals[{idx}] ({did}): {mw_field} must be null or a positive number.")
        if deal.get("parent_guarantee") not in allowed_parent_guar:
            errors.append(f"credit_deals[{idx}] ({did}): invalid parent_guarantee '{deal.get('parent_guarantee')}'.")
        mdscr = deal.get("min_dscr")
        if mdscr is not None and (not isinstance(mdscr, (int, float)) or isinstance(mdscr, bool) or mdscr <= 0):
            errors.append(f"credit_deals[{idx}] ({did}): min_dscr must be null or a positive number.")
        if deal.get("benchmark") not in allowed_benchmarks:
            errors.append(f"credit_deals[{idx}] ({did}): invalid benchmark '{deal.get('benchmark')}'.")

        quotes = deal.get("source_quotes")
        if not isinstance(quotes, dict) or not quotes:
            errors.append(f"credit_deals[{idx}] ({did}): source_quotes must be a non-empty object mapping populated fields to verbatim quotes.")
        else:
            for qk, qv in quotes.items():
                if not isinstance(qv, str) or len(qv.strip()) < 10:
                    errors.append(f"credit_deals[{idx}] ({did}): source_quotes['{qk}'] must be a verbatim quote (>=10 chars).")
            if ip is not None and "issue_price" not in quotes:
                errors.append(f"credit_deals[{idx}] ({did}): populated issue_price requires source_quotes['issue_price'].")
            if mdscr is not None and "min_dscr" not in quotes:
                errors.append(f"credit_deals[{idx}] ({did}): populated min_dscr requires source_quotes['min_dscr'].")
            if (tname is not None or deal.get("tenant_rating_disclosed") is not None) and "tenant" not in quotes:
                errors.append(f"credit_deals[{idx}] ({did}): populated tenant field requires source_quotes['tenant'].")
            if sites and "site_locations" not in quotes:
                errors.append(f"credit_deals[{idx}] ({did}): non-empty site_locations requires source_quotes['site_locations'].")
            if (deal.get("it_mw") is not None or deal.get("utility_mw") is not None) and "capacity_mw" not in quotes:
                errors.append(f"credit_deals[{idx}] ({did}): populated MW capacity requires source_quotes['capacity_mw'].")
            if deal.get("use_of_proceeds_quote") and "use_of_proceeds" not in quotes:
                errors.append(f"credit_deals[{idx}] ({did}): populated use_of_proceeds_quote requires source_quotes['use_of_proceeds'].")
    return errors


def validate_market_signals(doc: dict[str, Any], docket_ids: set[str], schema: dict[str, Any]) -> list[str]:
    """Validate optional data/market_signals.json (PJM BRA series, queue audits, siting scorecard)."""
    errors: list[str] = []
    _check_text_fields(doc, "market_signals", errors)
    regions = set(schema.get("regions", ["US", "UK", "CA", "EU", "AU"]))

    pjm = doc.get("pjmBra") or {}
    if not isinstance(pjm.get("series"), list) or not pjm["series"]:
        errors.append("market_signals.json: pjmBra.series must be a non-empty list.")
    if pjm.get("sourceUrl") and not is_valid_https_url(pjm["sourceUrl"]):
        errors.append("market_signals.json: invalid pjmBra.sourceUrl.")
    if pjm.get("docketId") and pjm["docketId"] not in docket_ids:
        errors.append(f"market_signals.json: dangling pjmBra.docketId '{pjm['docketId']}'.")

    for idx, aud in enumerate(doc.get("queueAudits") or []):
        if aud.get("region") not in regions:
            errors.append(f"market_signals.queueAudits[{idx}]: invalid region '{aud.get('region')}'.")
        if not is_valid_https_url(aud.get("sourceUrl")):
            errors.append(f"market_signals.queueAudits[{idx}]: invalid sourceUrl.")
        if aud.get("docketId") and aud["docketId"] not in docket_ids:
            errors.append(f"market_signals.queueAudits[{idx}]: dangling docketId '{aud['docketId']}'.")

    for idx, hub in enumerate(doc.get("sitingScorecard") or []):
        if hub.get("region") not in regions:
            errors.append(f"market_signals.sitingScorecard[{idx}]: invalid region '{hub.get('region')}'.")
        if hub.get("docketId") and hub["docketId"] not in docket_ids:
            errors.append(f"market_signals.sitingScorecard[{idx}]: dangling docketId '{hub['docketId']}'.")
    return errors


def validate_research(
    doc: dict[str, Any],
    docket_ids: set[str],
    schema: dict[str, Any],
    repo_root: Path = ROOT_DIR,
) -> list[str]:
    """Validate optional data/research.json (scenario analysis memos + reproducible notebook links)."""
    errors: list[str] = []
    # Check top-level fields strictly (no TODO_DAVE in public description)
    for k, v in doc.items():
        if k in ("memos", "reports"):
            continue
        _check_text_fields(v, f"research.{k}", errors, allow_todo_dave=False)
    desc = str(doc.get("description") or "")
    if "original research" in desc.lower() or "original quantitative research memos" in desc.lower():
        errors.append("research.json: description must not claim 'Original Research' or 'Original quantitative research memos'.")

    regions = set(schema.get("regions", ["US", "UK", "CA", "EU", "AU"]))
    authorships = set(schema.get("researchAuthorships", ["model", "dave", "model_reviewed"]))
    visibilities = set(schema.get("researchVisibilities", ["public", "hidden"]))
    statuses = set(schema.get("researchStatuses", ["draft", "published"]))
    memos = doc.get("memos")
    if not isinstance(memos, list) or not memos:
        return ["research.json: 'memos' must be a non-empty list."]

    seen_ids: set[str] = set()
    for idx, memo in enumerate(memos):
        mid = memo.get("id")
        is_hidden = memo.get("visibility") == "hidden"
        _check_text_fields(memo, f"research.memos[{idx}]({mid})", errors, allow_todo_dave=is_hidden)
        if not isinstance(mid, str) or not ID_RE.match(mid):
            errors.append(f"research.memos[{idx}]: invalid id '{mid}'.")
        elif mid in seen_ids:
            errors.append(f"research.memos[{idx}]: duplicate id '{mid}'.")
        else:
            seen_ids.add(mid)
        for field in ("title", "subtitle", "category"):
            if not isinstance(memo.get(field), str) or not memo[field].strip():
                errors.append(f"research.memos[{idx}] ({mid}): missing '{field}'.")
        if memo.get("authorship") not in authorships:
            errors.append(f"research.memos[{idx}] ({mid}): invalid or missing authorship '{memo.get('authorship')}'.")
        if memo.get("visibility") not in visibilities:
            errors.append(f"research.memos[{idx}] ({mid}): invalid or missing visibility '{memo.get('visibility')}'.")
        if memo.get("status") not in statuses:
            errors.append(f"research.memos[{idx}] ({mid}): invalid or missing status '{memo.get('status')}'.")
        if not is_valid_iso_date(memo.get("publishedDate")):
            errors.append(f"research.memos[{idx}] ({mid}): invalid publishedDate '{memo.get('publishedDate')}'.")
        for reg in memo.get("regions") or []:
            if reg not in regions:
                errors.append(f"research.memos[{idx}] ({mid}): invalid region '{reg}'.")
        for did in memo.get("docketIds") or []:
            if did not in docket_ids:
                errors.append(f"research.memos[{idx}] ({mid}): dangling docketId '{did}'.")
        nb_rel = memo.get("notebookPath")
        if not isinstance(nb_rel, str) or not nb_rel.endswith(".ipynb"):
            errors.append(f"research.memos[{idx}] ({mid}): notebookPath must end with .ipynb.")
        elif not (repo_root / nb_rel).exists():
            errors.append(f"research.memos[{idx}] ({mid}): notebook file '{nb_rel}' does not exist.")
        for url_field in ("notebookGithubUrl", "notebookRawUrl"):
            if not is_valid_https_url(memo.get(url_field)):
                errors.append(f"research.memos[{idx}] ({mid}): invalid {url_field}.")

    reports = doc.get("reports")
    if reports is not None:
        if not isinstance(reports, list):
            errors.append("research.json: 'reports' must be a list when present.")
        else:
            seen_rids: set[str] = set()
            for ridx, rep in enumerate(reports):
                rid = rep.get("id")
                is_hidden = rep.get("visibility") == "hidden"
                _check_text_fields(rep, f"research.reports[{ridx}]({rid})", errors, allow_todo_dave=is_hidden)
                if not isinstance(rid, str) or not ID_RE.match(rid):
                    errors.append(f"research.reports[{ridx}]: invalid id '{rid}'.")
                elif rid in seen_rids:
                    errors.append(f"research.reports[{ridx}]: duplicate id '{rid}'.")
                else:
                    seen_rids.add(rid)
                for field in ("title", "subtitle", "category"):
                    if not isinstance(rep.get(field), str) or not rep[field].strip():
                        errors.append(f"research.reports[{ridx}] ({rid}): missing '{field}'.")
                if rep.get("visibility") not in visibilities:
                    errors.append(f"research.reports[{ridx}] ({rid}): invalid visibility '{rep.get('visibility')}'.")
                if rep.get("status") not in statuses:
                    errors.append(f"research.reports[{ridx}] ({rid}): invalid status '{rep.get('status')}'.")
                if not is_valid_iso_date(rep.get("publishedDate")):
                    errors.append(f"research.reports[{ridx}] ({rid}): invalid publishedDate '{rep.get('publishedDate')}'.")
                for reg in rep.get("regions") or []:
                    if reg not in regions:
                        errors.append(f"research.reports[{ridx}] ({rid}): invalid region '{reg}'.")
                rep_rel = rep.get("reportPath")
                if not isinstance(rep_rel, str) or not rep_rel.endswith(".html"):
                    errors.append(f"research.reports[{ridx}] ({rid}): reportPath must end with .html.")
                elif not (repo_root / rep_rel).exists():
                    errors.append(f"research.reports[{ridx}] ({rid}): report file '{rep_rel}' does not exist.")
                if rep.get("methodologyUrl") and not is_valid_https_url(rep.get("methodologyUrl")):
                    errors.append(f"research.reports[{ridx}] ({rid}): invalid methodologyUrl.")
    return errors


def validate_dc_loans_comps(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if not isinstance(doc, dict):
        return ["dc_loans_comps.json: root must be a JSON object."]
    _check_text_fields(doc, "dc_loans_comps", errors)
    if not is_valid_iso_date(doc.get("asOf")):
        errors.append(f"dc_loans_comps.json: invalid asOf date '{doc.get('asOf')}'.")
    issuers = doc.get("issuers")
    if not isinstance(issuers, list) or not issuers:
        errors.append("dc_loans_comps.json: 'issuers' must be a non-empty list.")
        return errors
    seen_tickers: set[str] = set()
    for idx, iss in enumerate(issuers):
        tk = iss.get("ticker")
        if not isinstance(tk, str) or not tk.strip():
            errors.append(f"dc_loans_comps.issuers[{idx}]: missing ticker.")
        elif tk in seen_tickers:
            errors.append(f"dc_loans_comps.issuers[{idx}]: duplicate ticker '{tk}'.")
        else:
            seen_tickers.add(tk)
        for fld in ("issuer", "cohort", "revolverSpreadLabel", "keyCovenant"):
            if not isinstance(iss.get(fld), str) or not iss[fld].strip():
                errors.append(f"dc_loans_comps.issuers[{idx}] ({tk}): missing '{fld}'.")
        for dfld in ("periodEnd", "filingDate"):
            if not is_valid_iso_date(iss.get(dfld)):
                errors.append(f"dc_loans_comps.issuers[{idx}] ({tk}): invalid {dfld} '{iss.get(dfld)}'.")
        if not is_valid_https_url(iss.get("sourceUrl")):
            errors.append(f"dc_loans_comps.issuers[{idx}] ({tk}): invalid sourceUrl.")
        if iss.get("revolverSourceUrl") and not is_valid_https_url(iss.get("revolverSourceUrl")):
            errors.append(f"dc_loans_comps.issuers[{idx}] ({tk}): invalid revolverSourceUrl.")
    for bidx, br in enumerate(doc.get("bridges2026") or []):
        if not is_valid_https_url(br.get("sourceUrl")):
            errors.append(f"dc_loans_comps.bridges2026[{bidx}]: invalid sourceUrl.")
        if not is_valid_iso_date(br.get("closeDate")):
            errors.append(f"dc_loans_comps.bridges2026[{bidx}]: invalid closeDate '{br.get('closeDate')}'.")
    return errors


def validate_bdc_private_credit(doc: dict[str, Any]) -> list[str]:
    """Validate data/bdc_private_credit.json (quarterly BDC private-credit AI infrastructure tape)."""
    errors: list[str] = []
    if not isinstance(doc, dict):
        return ["bdc_private_credit.json: root must be a JSON object."]
    _check_text_fields(doc, "bdc_private_credit", errors)
    for dfld in ("updatedAt", "asOf"):
        if not is_valid_iso_date(doc.get(dfld)):
            errors.append(f"bdc_private_credit.json: invalid {dfld} date '{doc.get(dfld)}'.")
    funds = doc.get("funds")
    if not isinstance(funds, list) or not funds:
        errors.append("bdc_private_credit.json: 'funds' must be a non-empty list.")
        return errors
    seen_ciks: set[str] = set()
    for fidx, fund in enumerate(funds):
        cik = str(fund.get("cik") or "").strip()
        if not cik.isdigit():
            errors.append(f"bdc_private_credit.funds[{fidx}]: invalid CIK '{cik}'.")
        elif cik in seen_ciks:
            errors.append(f"bdc_private_credit.funds[{fidx}]: duplicate CIK '{cik}'.")
        else:
            seen_ciks.add(cik)
        if not is_valid_iso_date(fund.get("latestPeriodEnd")):
            errors.append(f"bdc_private_credit.funds[{fidx}]: invalid latestPeriodEnd '{fund.get('latestPeriodEnd')}'.")
        if not is_valid_https_url(fund.get("sourceUrl")):
            errors.append(f"bdc_private_credit.funds[{fidx}]: invalid sourceUrl.")

    positions = doc.get("positions")
    if not isinstance(positions, list) or not positions:
        errors.append("bdc_private_credit.json: 'positions' must be a non-empty list.")
        return errors
    seen_pids: set[str] = set()
    for pidx, pos in enumerate(positions):
        pid = str(pos.get("id") or "").strip()
        if not pid or pid in seen_pids:
            errors.append(f"bdc_private_credit.positions[{pidx}]: missing or duplicate id '{pid}'.")
        else:
            seen_pids.add(pid)
        for req_s in ("fund", "borrower", "tranche", "tier", "seniority"):
            if not isinstance(pos.get(req_s), str) or not pos[req_s].strip():
                errors.append(f"bdc_private_credit.positions[{pidx}] ({pid}): missing '{req_s}'.")
        if not isinstance(pos.get("fvM"), (int, float)):
            errors.append(f"bdc_private_credit.positions[{pidx}] ({pid}): fvM must be numeric.")
        if not is_valid_https_url(pos.get("sourceUrl")):
            errors.append(f"bdc_private_credit.positions[{pidx}] ({pid}): invalid sourceUrl.")

    for oidx, ov in enumerate(doc.get("sameCorpusOverlap") or []):
        if not is_valid_https_url(ov.get("sourceUrl")):
            errors.append(f"bdc_private_credit.sameCorpusOverlap[{oidx}]: invalid sourceUrl.")
    for aidx, au in enumerate(doc.get("accountingAudits") or []):
        if not is_valid_https_url(au.get("sourceUrl")):
            errors.append(f"bdc_private_credit.accountingAudits[{aidx}]: invalid sourceUrl.")
    return errors


def validate_weekly_digest(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if not isinstance(doc, dict):
        return ["weekly_digest.json: root must be a JSON object."]
    _check_text_fields(doc, "weekly_digest", errors)
    for fld in ("windowStart", "windowEnd", "horizonEnd"):
        if not is_valid_iso_date(doc.get(fld)):
            errors.append(f"weekly_digest.json: invalid {fld} '{doc.get(fld)}'.")
    if not isinstance(doc.get("candidateLeads"), list):
        errors.append("weekly_digest.json: 'candidateLeads' must be a list.")
    if not isinstance(doc.get("regulatoryCreditCrossRefs"), list):
        errors.append("weekly_digest.json: 'regulatoryCreditCrossRefs' must be a list.")
    return errors


def validate_insurer_schedule_d(doc: dict[str, Any]) -> list[str]:
    """Validate data/insurer_schedule_d.json (Life-Insurer NAIC Schedule D AI & Data-Center Tape)."""
    errors: list[str] = []
    _check_text_fields(doc, "insurer_schedule_d", errors)
    positions = doc.get("positions")
    insurers = doc.get("insurers")
    summary = doc.get("summary")
    if not isinstance(positions, list) or not positions:
        return ["insurer_schedule_d.json: 'positions' must be a non-empty list."]
    if not isinstance(insurers, list) or not insurers:
        errors.append("insurer_schedule_d.json: 'insurers' must be a non-empty list.")
    if not isinstance(summary, dict):
        errors.append("insurer_schedule_d.json: 'summary' must be an object.")
        return errors

    allowed_buckets = {"dc_abs_lease_backed", "dc_single_site_or_jv", "hyperscaler_spv_project", "neocloud_gpu"}
    seen_ids: set[str] = set()
    sum_bacv = sum_fv = sum_par = sum_plr = sum_m45 = 0.0
    for idx, p in enumerate(positions):
        pid = p.get("id")
        if not isinstance(pid, str) or not pid or pid in seen_ids:
            errors.append(f"insurer_schedule_d.positions[{idx}]: invalid or duplicate id '{pid}'.")
        else:
            seen_ids.add(pid)
        if p.get("bucket") not in allowed_buckets:
            errors.append(f"insurer_schedule_d.positions[{idx}] ({pid}): invalid bucket '{p.get('bucket')}'.")
        if not is_valid_https_url(p.get("sourceUrl")):
            errors.append(f"insurer_schedule_d.positions[{idx}] ({pid}): invalid sourceUrl.")
        for nf in ("bacvM", "fairValueM", "parM"):
            v = p.get(nf)
            if not isinstance(v, (int, float)) or isinstance(v, bool) or v < 0:
                errors.append(f"insurer_schedule_d.positions[{idx}] ({pid}): {nf} must be non-negative number.")
        sum_bacv += float(p.get("bacvM") or 0)
        sum_fv += float(p.get("fairValueM") or 0)
        sum_par += float(p.get("parM") or 0)
        if p.get("isPlr"):
            sum_plr += float(p.get("bacvM") or 0)
        if p.get("isExtensionWall"):
            sum_m45 += float(p.get("bacvM") or 0)

    if summary.get("positionCount") != len(positions):
        errors.append(f"insurer_schedule_d.summary.positionCount ({summary.get('positionCount')}) != len(positions) ({len(positions)}).")
    for field, calc in (
        ("bacvM", sum_bacv),
        ("fairValueM", sum_fv),
        ("parM", sum_par),
        ("plrBacvM", sum_plr),
        ("mat2045PlusBacvM", sum_m45),
    ):
        stored = float(summary.get(field) or -1)
        if abs(stored - calc) > 0.05:
            errors.append(f"insurer_schedule_d.summary.{field} ({stored}) does not reconcile to positions sum ({calc:.2f}).")
    return errors


def validate_stress_radar(
    doc: dict[str, Any],
    deals_doc: dict[str, Any] | None = None,
    bdc_doc: dict[str, Any] | None = None,
    comps_doc: dict[str, Any] | None = None,
) -> list[str]:
    from scripts.methodology_rules import (
        BDC_PILOT_TRANCHES,
        COUPON_GAP_V1_RULE,
        evaluate_bdc_population_v1_safe,
        evaluate_coupon_gap_v1_safe,
        evaluate_credit_support_v1_safe,
        evaluate_refinancing_exposure_v1_safe,
        render_bdc_population_v1,
        render_coupon_gap_v1,
        render_credit_support_v1,
        render_refinancing_exposure_v1,
        validate_credit_support_consumer_text,
    )

    errors: list[str] = []
    if not isinstance(doc, dict):
        return ["stress_radar.json must be an object."]
    signals = doc.get("signals")
    buckets = doc.get("buckets")
    summary = doc.get("summary")
    if not isinstance(signals, list) or not isinstance(buckets, list) or not isinstance(summary, dict):
        return ["stress_radar.json missing required 'signals', 'buckets', or 'summary'."]
    seen_ids: set[str] = set()
    active_rule_ids: set[str] = set()
    active_bdc_tranches: set[str] = set()
    elevated = 0
    watch = 0
    for idx, sig in enumerate(signals):
        if not isinstance(sig, dict):
            errors.append(f"stress_radar.json signals[{idx}] must be an object.")
            continue
        sid = str(sig.get("id") or "")
        if not sid or sid in seen_ids:
            errors.append(f"stress_radar.json signals[{idx}] missing or duplicate id '{sid}'.")
        seen_ids.add(sid)
        sev = sig.get("severity")
        if sev == "elevated":
            elevated += 1
        elif sev == "watch":
            watch += 1
        else:
            errors.append(f"stress_radar.json signals[{idx}] invalid severity '{sev}'.")
        for fld in ("headline", "metric", "detail"):
            val = str(sig.get(fld) or "")
            if TODO_RE.search(val):
                errors.append(f"stress_radar.json {sid}.{fld} contains forbidden TODO placeholder.")
            if HTML_ANGLE_TAG_RE.search(val):
                errors.append(f"stress_radar.json {sid}.{fld} contains raw HTML tag.")
        mres = sig.get("methodologyResult")
        if mres is not None:
            if not isinstance(mres, dict) or mres.get("status") != "ok":
                errors.append(f"stress_radar.json {sid}.methodologyResult must be an ok object.")
            else:
                rule_id = str(mres.get("ruleId") or "")
                if rule_id:
                    active_rule_ids.add(rule_id)
                if not rule_id or not mres.get("snapshot") or not mres.get("limitations"):
                    errors.append(f"stress_radar.json {sid}.methodologyResult missing ruleId/snapshot/limitations.")
                ref = sig.get("targetRef") or {}
                if rule_id == "coupon_gap_v1" and mres.get("observationIds") and ref.get("dealIds") != mres.get("observationIds"):
                    errors.append(
                        f"stress_radar.json {sid}: targetRef.dealIds must match methodologyResult.observationIds."
                    )
                if rule_id == "bdc_population_v1":
                    tr_key = str(mres.get("tranche") or "")
                    if tr_key:
                        active_bdc_tranches.add(tr_key)
                    if mres.get("allObservedIds") and ref.get("positionIds") != mres.get("allObservedIds"):
                        errors.append(
                            f"stress_radar.json {sid}: targetRef.positionIds must match methodologyResult.allObservedIds."
                        )
                    # Verify rebuilt eligible numerator & denominator from observations before checking rounded ratio
                    pub_w = mres.get("weightedFvPct")
                    pub_obs = mres.get("observations") if isinstance(mres.get("observations"), list) else []
                    elig_obs = [o for o in pub_obs if isinstance(o, dict) and o.get("eligibilityStatus") == "eligible"]
                    if pub_w is not None and elig_obs:
                        reb_fv = round(sum(float(o.get("fvM") or 0) for o in elig_obs), 3)
                        reb_par = round(sum(float(o.get("fundedParM") or 0) for o in elig_obs), 3)
                        if abs(reb_fv - float(mres.get("eligibleFvM") or 0)) > 0.001:
                            errors.append(
                                f"stress_radar.json {sid}: eligibleFvM ({mres.get('eligibleFvM')}) != rebuilt eligible FV ({reb_fv})."
                            )
                        if abs(reb_par - float(mres.get("eligibleFundedParM") or 0)) > 0.001:
                            errors.append(
                                f"stress_radar.json {sid}: eligibleFundedParM ({mres.get('eligibleFundedParM')}) != rebuilt eligible par ({reb_par})."
                            )
                        if reb_par > 0:
                            exp_w = round((reb_fv / reb_par) * 100.0, 2)
                            if abs(float(pub_w) - exp_w) > 0.01:
                                errors.append(
                                    f"stress_radar.json {sid}: weightedFvPct ({pub_w}) != rebuilt eligible FV/par ({exp_w})."
                                )
                    rebuilt_bdc = mres
                    if isinstance(bdc_doc, dict) and tr_key:
                        recomputed_bdc = evaluate_bdc_population_v1_safe(
                            bdc_doc,
                            tranche=tr_key,
                            period=mres.get("period"),
                        )
                        if recomputed_bdc.get("status") != "ok":
                            errors.append(
                                f"stress_radar.json {sid}: bdc_population_v1 ({tr_key}) is active in feed but source data requires hold ({recomputed_bdc.get('holdCode')})."
                            )
                        else:
                            rebuilt_bdc = recomputed_bdc
                            for check_fld in (
                                "ruleVersion",
                                "period",
                                "snapshot",
                                "allObservedCount",
                                "eligibleFundCount",
                                "excludedCount",
                                "allObservedIds",
                                "eligibleMarkIds",
                                "excludedIds",
                                "grossObservedFvM",
                                "proRataObservedFvM",
                                "excludedFvM",
                                "eligibleFvM",
                                "eligibleFundedParM",
                                "weightedFvPct",
                                "medianFvPct",
                                "minFvPct",
                                "maxFvPct",
                                "dispersionBps",
                                "positionsEvidenceHref",
                                "marksEvidenceHref",
                            ):
                                if mres.get(check_fld) != recomputed_bdc.get(check_fld):
                                    errors.append(
                                        f"stress_radar.json {sid}: methodologyResult.{check_fld} ({mres.get(check_fld)!r}) != recomputed ({recomputed_bdc.get(check_fld)!r})."
                                    )
                            # Per-observation evidentiary cross-check by ID (catches swapped filing URLs / accessions / dates)
                            bdc_obs_fields = (
                                "id",
                                "fund",
                                "fundedParM",
                                "fvM",
                                "markPct",
                                "maturity",
                                "accessionNumber",
                                "sourceUrl",
                                "eligibilityStatus",
                            )
                            pub_obs_list = mres.get("observations") if isinstance(mres.get("observations"), list) else []
                            pub_obs_by_id = {o.get("id"): o for o in pub_obs_list if isinstance(o, dict) and o.get("id")}
                            if len(pub_obs_list) != len(recomputed_bdc["observations"]):
                                errors.append(
                                    f"stress_radar.json {sid}: observations count ({len(pub_obs_list)}) != expected ({len(recomputed_bdc['observations'])})."
                                )
                            for exp_o in recomputed_bdc["observations"]:
                                oid = exp_o["id"]
                                pub_o = pub_obs_by_id.get(oid)
                                if not pub_o:
                                    errors.append(f"stress_radar.json {sid}: observations missing '{oid}'.")
                                    continue
                                for ofld in bdc_obs_fields:
                                    if pub_o.get(ofld) != exp_o.get(ofld):
                                        errors.append(
                                            f"stress_radar.json {sid}: observations[{oid}].{ofld} ({pub_o.get(ofld)!r}) != source ({exp_o.get(ofld)!r})."
                                        )
                    try:
                        exp_bdc_hl = render_bdc_population_v1(rebuilt_bdc, "card_headline")
                        exp_bdc_metric = render_bdc_population_v1(rebuilt_bdc, "card_metric")
                        exp_bdc_detail = render_bdc_population_v1(rebuilt_bdc, "card_detail")
                    except Exception as exc:
                        errors.append(f"stress_radar.json {sid}: unable to render approved bdc_population_v1 fields ({exc}).")
                    else:
                        if sig.get("headline") != exp_bdc_hl:
                            errors.append(f"stress_radar.json {sid}: headline drifted from approved bdc_population_v1 text.")
                        if sig.get("metric") != exp_bdc_metric:
                            errors.append(f"stress_radar.json {sid}: metric drifted from approved bdc_population_v1 text.")
                        if sig.get("detail") != exp_bdc_detail:
                            errors.append(f"stress_radar.json {sid}: detail drifted from approved bdc_population_v1 text.")
                if rule_id == "coupon_gap_v1":
                    rebuilt_source = mres
                    if isinstance(deals_doc, dict):
                        recomputed = evaluate_coupon_gap_v1_safe(
                            deals_doc.get("deals") or [],
                            snapshot=str(deals_doc.get("lastUpdated") or "").strip(),
                            rule=COUPON_GAP_V1_RULE,
                        )
                        if recomputed.get("status") != "ok":
                            errors.append(
                                f"stress_radar.json {sid}: coupon_gap_v1 is active in feed but source data requires hold ({recomputed.get('holdCode')})."
                            )
                        else:
                            rebuilt_source = recomputed
                            for check_fld in (
                                "ruleVersion",
                                "snapshot",
                                "value",
                                "displayRoundedBp",
                                "subjectCouponPct",
                                "peerMeanPct",
                                "subjectId",
                                "peerIds",
                                "observationIds",
                                "evidenceHref",
                                "applicableDates",
                                "applicableIssueDates",
                                "applicableFilingDates",
                            ):
                                if mres.get(check_fld) != recomputed.get(check_fld):
                                    errors.append(
                                        f"stress_radar.json {sid}: methodologyResult.{check_fld} ({mres.get(check_fld)!r}) != recomputed ({recomputed.get(check_fld)!r})."
                                    )
                            # Per-observation evidentiary cross-check by ID (catches swapped peer URLs/accessions/dates)
                            obs_fields = (
                                "id",
                                "ticker",
                                "couponPct",
                                "issueDate",
                                "filingDate",
                                "maturityDate",
                                "accessionNumber",
                                "sourceUrl",
                            )
                            pub_subj = mres.get("subject") if isinstance(mres.get("subject"), dict) else {}
                            exp_subj = recomputed["subject"]
                            for ofld in obs_fields:
                                if pub_subj.get(ofld) != exp_subj.get(ofld):
                                    errors.append(
                                        f"stress_radar.json {sid}: methodologyResult.subject.{ofld} ({pub_subj.get(ofld)!r}) != source ({exp_subj.get(ofld)!r})."
                                    )
                            pub_peers = mres.get("peers") if isinstance(mres.get("peers"), list) else []
                            pub_peers_by_id = {p.get("id"): p for p in pub_peers if isinstance(p, dict) and p.get("id")}
                            if len(pub_peers) != len(recomputed["peers"]):
                                errors.append(
                                    f"stress_radar.json {sid}: methodologyResult.peers count ({len(pub_peers)}) != expected ({len(recomputed['peers'])})."
                                )
                            for exp_p in recomputed["peers"]:
                                pid = exp_p["id"]
                                pub_p = pub_peers_by_id.get(pid)
                                if not pub_p:
                                    errors.append(f"stress_radar.json {sid}: methodologyResult.peers missing '{pid}'.")
                                    continue
                                for ofld in obs_fields:
                                    if pub_p.get(ofld) != exp_p.get(ofld):
                                        errors.append(
                                            f"stress_radar.json {sid}: methodologyResult.peers[{pid}].{ofld} ({pub_p.get(ofld)!r}) != source ({exp_p.get(ofld)!r})."
                                        )
                            pub_links = mres.get("evidenceLinks") if isinstance(mres.get("evidenceLinks"), list) else []
                            pub_links_by_id = {e.get("id"): e for e in pub_links if isinstance(e, dict) and e.get("id")}
                            if len(pub_links) != len(recomputed["evidenceLinks"]):
                                errors.append(
                                    f"stress_radar.json {sid}: methodologyResult.evidenceLinks count ({len(pub_links)}) != expected ({len(recomputed['evidenceLinks'])})."
                                )
                            for exp_e in recomputed["evidenceLinks"]:
                                eid = exp_e["id"]
                                pub_e = pub_links_by_id.get(eid)
                                if not pub_e:
                                    errors.append(
                                        f"stress_radar.json {sid}: methodologyResult.evidenceLinks missing '{eid}'."
                                    )
                                    continue
                                for ofld in ("role", *obs_fields):
                                    if pub_e.get(ofld) != exp_e.get(ofld):
                                        errors.append(
                                            f"stress_radar.json {sid}: methodologyResult.evidenceLinks[{eid}].{ofld} ({pub_e.get(ofld)!r}) != source ({exp_e.get(ofld)!r})."
                                        )
                    try:
                        expected_hl = render_coupon_gap_v1(rebuilt_source, "card_headline")
                        expected_metric = render_coupon_gap_v1(rebuilt_source, "card_metric")
                        expected_detail = render_coupon_gap_v1(rebuilt_source, "card_detail")
                    except Exception as exc:
                        errors.append(f"stress_radar.json {sid}: unable to render approved coupon_gap_v1 fields ({exc}).")
                    else:
                        if sig.get("headline") != expected_hl:
                            errors.append(
                                f"stress_radar.json {sid}: headline drifted from approved coupon_gap_v1 text."
                            )
                        if sig.get("metric") != expected_metric:
                            errors.append(
                                f"stress_radar.json {sid}: metric drifted from approved coupon_gap_v1 text."
                            )
                        if sig.get("detail") != expected_detail:
                            errors.append(
                                f"stress_radar.json {sid}: detail drifted from approved coupon_gap_v1 text."
                            )

    held = doc.get("heldMetrics")
    held_rule_ids: set[str] = set()
    if held is not None:
        if not isinstance(held, list):
            errors.append("stress_radar.json heldMetrics must be a list.")
        else:
            for hidx, item in enumerate(held):
                if not isinstance(item, dict) or item.get("status") != "held":
                    errors.append(f"stress_radar.json heldMetrics[{hidx}] must have status='held'.")
                    continue
                hrid = str(item.get("ruleId") or "")
                if not hrid or not item.get("holdCode") or not item.get("holdReason"):
                    errors.append(f"stress_radar.json heldMetrics[{hidx}] missing ruleId/holdCode/holdReason.")
                if hrid in active_rule_ids and hrid != "bdc_population_v1":
                    errors.append(f"stress_radar.json rule '{hrid}' cannot be both active and held.")
                if hrid == "bdc_population_v1" and str(item.get("tranche") or "") in active_bdc_tranches:
                    errors.append(
                        f"stress_radar.json bdc_population_v1 tranche '{item.get('tranche')}' cannot be both active and held."
                    )
                held_rule_ids.add(hrid)

    # Validate published methodologyResults[] independent of alert thresholds
    pub_mresults = doc.get("methodologyResults")
    pub_bdc_by_tranche: dict[str, dict[str, Any]] = {}
    if pub_mresults is not None:
        if not isinstance(pub_mresults, list):
            errors.append("stress_radar.json methodologyResults must be a list.")
        else:
            for midx, mr in enumerate(pub_mresults):
                if not isinstance(mr, dict) or not mr.get("ruleId"):
                    errors.append(f"stress_radar.json methodologyResults[{midx}] must be a rule object.")
                    continue
                if mr.get("ruleId") == "bdc_population_v1" and mr.get("tranche"):
                    pub_bdc_by_tranche[str(mr["tranche"])] = mr

    if isinstance(bdc_doc, dict):
        # Cross-check pilot tranches in methodologyResults[], signals[] alert gating, AND bdc_private_credit.trancheSummary
        ts_by_tranche = {
            str(t.get("tranche")): t
            for t in (bdc_doc.get("trancheSummary") or [])
            if isinstance(t, dict) and t.get("tranche")
        }
        for pilot_tr in BDC_PILOT_TRANCHES:
            recomputed_tr = evaluate_bdc_population_v1_safe(bdc_doc, tranche=pilot_tr)
            pub_tr = pub_bdc_by_tranche.get(pilot_tr)
            if not pub_tr:
                errors.append(
                    f"stress_radar.json methodologyResults missing required pilot tranche bdc_population_v1 ({pilot_tr})."
                )
            else:
                if pub_tr.get("status") != recomputed_tr.get("status") or pub_tr.get("publicationStatus") != recomputed_tr.get("publicationStatus"):
                    errors.append(
                        f"stress_radar.json methodologyResults[{pilot_tr}] status ({pub_tr.get('status')}/{pub_tr.get('publicationStatus')}) "
                        f"!= recomputed ({recomputed_tr.get('status')}/{recomputed_tr.get('publicationStatus')})."
                    )
                if recomputed_tr.get("status") == "ok":
                    for chk in (
                        "period",
                        "snapshot",
                        "allObservedCount",
                        "eligibleFundCount",
                        "excludedCount",
                        "grossObservedFvM",
                        "eligibleFvM",
                        "eligibleFundedParM",
                        "weightedFvPct",
                        "medianFvPct",
                        "dispersionBps",
                        "alertActive",
                    ):
                        if pub_tr.get(chk) != recomputed_tr.get(chk):
                            errors.append(
                                f"stress_radar.json methodologyResults[{pilot_tr}].{chk} ({pub_tr.get(chk)!r}) != recomputed ({recomputed_tr.get(chk)!r})."
                            )
                elif pub_tr.get("holdCode") != recomputed_tr.get("holdCode"):
                    errors.append(
                        f"stress_radar.json methodologyResults[{pilot_tr}].holdCode ({pub_tr.get('holdCode')!r}) != recomputed ({recomputed_tr.get('holdCode')!r})."
                    )

            # Alert-gating parity: signal MUST exist iff status=='ok' and alertActive==True (>= 100 bp)
            should_alert = recomputed_tr.get("status") == "ok" and bool(recomputed_tr.get("alertActive"))
            if should_alert and pilot_tr not in active_bdc_tranches:
                errors.append(
                    f"stress_radar.json omitted active bdc_population_v1 ({pilot_tr}) alert signal while dispersion >= 100 bp."
                )
            if not should_alert and pilot_tr in active_bdc_tranches:
                errors.append(
                    f"stress_radar.json emitted alert signal for bdc_population_v1 ({pilot_tr}) below threshold or held."
                )
            if recomputed_tr.get("status") == "held":
                matched_h = next(
                    (
                        h
                        for h in (held or [])
                        if isinstance(h, dict)
                        and h.get("ruleId") == "bdc_population_v1"
                        and h.get("tranche") == pilot_tr
                    ),
                    None,
                )
                if not matched_h:
                    errors.append(
                        f"stress_radar.json omitted bdc_population_v1 ({pilot_tr}) without recording a heldMetrics entry."
                    )
                elif matched_h.get("holdCode") != recomputed_tr.get("holdCode"):
                    errors.append(
                        f"stress_radar.json heldMetrics[bdc_population_v1:{pilot_tr}].holdCode ({matched_h.get('holdCode')!r}) != recomputed ({recomputed_tr.get('holdCode')!r})."
                    )

            # Catch poisoned bdc_private_credit.trancheSummary (e.g. stale 102.30% weightedFvPct)
            ts_row = ts_by_tranche.get(pilot_tr)
            if ts_row and recomputed_tr.get("status") == "ok" and recomputed_tr.get("weightedFvPct") is not None:
                if ts_row.get("weightedFvPct") is not None and abs(
                    float(ts_row["weightedFvPct"]) - float(recomputed_tr["weightedFvPct"])
                ) > 0.01:
                    errors.append(
                        f"bdc_private_credit.json trancheSummary[{pilot_tr}].weightedFvPct ({ts_row.get('weightedFvPct')}) "
                        f"!= bdc_population_v1 recomputed ({recomputed_tr.get('weightedFvPct')})."
                    )
                if ts_row.get("dispersionBps") is not None and recomputed_tr.get("dispersionBps") is not None and int(
                    round(float(ts_row["dispersionBps"]))
                ) != int(recomputed_tr["dispersionBps"]):
                    errors.append(
                        f"bdc_private_credit.json trancheSummary[{pilot_tr}].dispersionBps ({ts_row.get('dispersionBps')}) "
                        f"!= bdc_population_v1 recomputed ({recomputed_tr.get('dispersionBps')})."
                    )

    if isinstance(deals_doc, dict) and "coupon_gap_v1" not in active_rule_ids:
        recomputed = evaluate_coupon_gap_v1_safe(
            deals_doc.get("deals") or [],
            snapshot=str(deals_doc.get("lastUpdated") or "").strip(),
            rule=COUPON_GAP_V1_RULE,
        )
        if recomputed.get("status") == "held":
            matched_held = next(
                (h for h in (held or []) if isinstance(h, dict) and h.get("ruleId") == "coupon_gap_v1"),
                None,
            )
            if not matched_held:
                errors.append("stress_radar.json omitted coupon_gap_v1 without recording a heldMetrics entry.")
            elif matched_held.get("holdCode") != recomputed.get("holdCode"):
                errors.append(
                    f"stress_radar.json heldMetrics[coupon_gap_v1].holdCode ({matched_held.get('holdCode')!r}) != recomputed ({recomputed.get('holdCode')!r})."
                )
        else:
            errors.append("stress_radar.json omitted active coupon_gap_v1 signal while source inputs are valid.")

    # Validate refinancing_exposure_v1 published independently in methodologyResults[] & retire legacy fields
    if summary.get("refiWall2027DrawnOrMaturingUsdM") is not None:
        errors.append(
            "stress_radar.json summary must not emit retired refiWall2027DrawnOrMaturingUsdM field (prevent unsupported draw+commitment sums)."
        )
    if summary.get("refiWall2027UsdM") is not None:
        errors.append(
            "stress_radar.json summary must not emit legacy refiWall2027UsdM field (prevent facility commitment from passing as debt due)."
        )
    if isinstance(comps_doc, dict) and isinstance(deals_doc, dict):
        pub_refi = next(
            (r for r in (pub_mresults or []) if isinstance(r, dict) and r.get("ruleId") == "refinancing_exposure_v1"),
            None,
        )
        # Never take cutoff_date blindly from the published result being validated!
        # Independently derive review coverage from the reviewed source datasets.
        recomputed_refi = evaluate_refinancing_exposure_v1_safe(
            comps_doc,
            deals_doc,
            target_year=2027,
            cutoff_date=None,
            calculated_at=str(doc.get("asOf") or "") or None,
        )
        if not pub_refi:
            errors.append("stress_radar.json methodologyResults missing required refinancing_exposure_v1 result.")
        else:
            if pub_refi.get("status") != recomputed_refi.get("status") or pub_refi.get("publicationStatus") != recomputed_refi.get("publicationStatus"):
                errors.append(
                    f"stress_radar.json methodologyResults[refinancing_exposure_v1] status ({pub_refi.get('status')}) != recomputed ({recomputed_refi.get('status')})."
                )
            elif recomputed_refi.get("status") == "ok":
                for rchk in (
                    "targetYear",
                    "cutoffDate",
                    "reviewedThrough",
                    "prospectiveFacilityCount",
                    "verifiedBalanceFacilityCount",
                    "unconfirmedBalanceFacilityCount",
                    "includedFacilityIds",
                    "totalCommittedAtSigningUsdM",
                    "verifiedPrincipalDueInYearSubtotalUsdM",
                    "combinedPrincipalDueInYearUsdM",
                    "combinedPrincipalStatus",
                    "historicalExtinguishmentFeesExactUsdM",
                    "historicalExtinguishmentFeesUsdM",
                ):
                    if pub_refi.get(rchk) != recomputed_refi.get(rchk):
                        errors.append(
                            f"stress_radar.json methodologyResults[refinancing_exposure_v1].{rchk} ({pub_refi.get(rchk)!r}) != recomputed ({recomputed_refi.get(rchk)!r})."
                        )
                if summary.get("refiWall2027CombinedPrincipalDueUsdM") != recomputed_refi.get("combinedPrincipalDueInYearUsdM"):
                    errors.append(
                        f"stress_radar.json summary.refiWall2027CombinedPrincipalDueUsdM ({summary.get('refiWall2027CombinedPrincipalDueUsdM')!r}) != recomputed ({recomputed_refi.get('combinedPrincipalDueInYearUsdM')!r})."
                    )
                if summary.get("refiWall2027VerifiedPrincipalSubtotalUsdM") != round(float(recomputed_refi["verifiedPrincipalDueInYearSubtotalUsdM"]), 1):
                    errors.append(
                        f"stress_radar.json summary.refiWall2027VerifiedPrincipalSubtotalUsdM ({summary.get('refiWall2027VerifiedPrincipalSubtotalUsdM')!r}) != recomputed."
                    )
                # Ensure no refi_wall signal silently reintroduces the retired $4.425B / $4.43B unsupported sum when unverified
                if recomputed_refi.get("combinedPrincipalStatus") == "unverified":
                    for sig in signals:
                        if sig.get("bucket") == "refi_wall":
                            blob = f"{sig.get('headline', '')} {sig.get('metric', '')} {sig.get('detail', '')}"
                            if "$4.425B" in blob or "$4.43B" in blob or "4,425" in blob:
                                errors.append(
                                    f"stress_radar.json {sig.get('id')}: contains retired unsupported $4.425B/$4.43B draw+commitment sum."
                                )
                # Verify refi_wall prospective signal text matches approved render_refinancing_exposure_v1
                for sig in signals:
                    if sig.get("bucket") == "refi_wall" and sig.get("facilityId"):
                        fid = sig["facilityId"]
                        if sig.get("headline") != render_refinancing_exposure_v1(recomputed_refi, "facility_headline", facility_id=fid):
                            errors.append(f"stress_radar.json {sig.get('id')}: headline drifted from approved refinancing_exposure_v1 text.")
                        if sig.get("metric") != render_refinancing_exposure_v1(recomputed_refi, "facility_metric", facility_id=fid):
                            errors.append(f"stress_radar.json {sig.get('id')}: metric drifted from approved refinancing_exposure_v1 text.")
                        if sig.get("detail") != render_refinancing_exposure_v1(recomputed_refi, "facility_detail", facility_id=fid):
                            errors.append(f"stress_radar.json {sig.get('id')}: detail drifted from approved refinancing_exposure_v1 text.")

    # Validate credit_support_v1 published independently in methodologyResults[]
    if isinstance(deals_doc, dict):
        pub_cs = next(
            (r for r in (pub_mresults or []) if isinstance(r, dict) and r.get("ruleId") == "credit_support_v1"),
            None,
        )
        recomputed_refi_for_cs = (
            evaluate_refinancing_exposure_v1_safe(
                comps_doc,
                deals_doc,
                target_year=2027,
                cutoff_date=None,
                calculated_at=str(doc.get("asOf") or "") or None,
            )
            if isinstance(comps_doc, dict)
            else None
        )
        recomputed_cs = evaluate_credit_support_v1_safe(
            deals_doc,
            refi_result=recomputed_refi_for_cs if (recomputed_refi_for_cs and recomputed_refi_for_cs.get("status") == "ok") else None,
            cutoff_date=None,
            calculated_at=str(doc.get("asOf") or "") or None,
        )
        if not pub_cs:
            errors.append("stress_radar.json methodologyResults missing required credit_support_v1 result.")
        elif pub_cs.get("status") != recomputed_cs.get("status") or pub_cs.get("publicationStatus") != recomputed_cs.get("publicationStatus"):
            errors.append(
                f"stress_radar.json methodologyResults[credit_support_v1] status ({pub_cs.get('status')}) != recomputed ({recomputed_cs.get('status')})."
            )
        elif recomputed_cs.get("status") == "ok":
            for cchk in ("ruleVersion", "cutoffDate", "reviewedThrough", "recordCount", "claimCount", "scopedDealIds"):
                if pub_cs.get(cchk) != recomputed_cs.get(cchk):
                    errors.append(
                        f"stress_radar.json methodologyResults[credit_support_v1].{cchk} ({pub_cs.get(cchk)!r}) != recomputed ({recomputed_cs.get(cchk)!r})."
                    )
            if (pub_cs.get("pairSummaryAB") or {}).get("googleAppliesToRevolver") is not False:
                errors.append("stress_radar.json methodologyResults[credit_support_v1].pairSummaryAB.googleAppliesToRevolver must be False.")
            if (pub_cs.get("pairSummaryAB") or {}).get("debtFacilityCommitmentUsdM") != 400.0:
                errors.append("stress_radar.json methodologyResults[credit_support_v1].pairSummaryAB.debtFacilityCommitmentUsdM must be 400.0.")
            # Verify consumer text for each scoped deal passes strict scope isolation
            for r in pub_cs.get("records") or []:
                did_cs = r.get("dealId")
                if not did_cs:
                    continue
                try:
                    validate_credit_support_consumer_text(
                        recomputed_cs, did_cs, "stress_radar.shortLabel", str(r.get("shortLabel") or "")
                    )
                    validate_credit_support_consumer_text(
                        recomputed_cs, did_cs, "stress_radar.actualEvidenceSummary", str(r.get("actualEvidenceSummary") or "")
                    )
                except Exception as exc:
                    errors.append(f"stress_radar.json credit_support_v1 consumer check failed: {exc}")
            # Verify published claim keys and operative/evidence statuses match recomputed claims 1:1
            pub_claims = {c.get("claimKey"): c for c in (pub_cs.get("claims") or []) if isinstance(c, dict) and c.get("claimKey")}
            for exp_c in recomputed_cs.get("claims") or []:
                ck = exp_c["claimKey"]
                if ck not in pub_claims:
                    errors.append(f"stress_radar.json credit_support_v1 missing claim '{ck}'.")
                    continue
                for cfld in ("evidenceStatus", "operativeStatus", "hardCapUsdM", "primarySourceUrl"):
                    if pub_claims[ck].get(cfld) != exp_c.get(cfld):
                        errors.append(
                            f"stress_radar.json credit_support_v1 claim '{ck}'.{cfld} ({pub_claims[ck].get(cfld)!r}) != recomputed ({exp_c.get(cfld)!r})."
                        )

    if summary.get("totalSignals") != len(signals):
        errors.append(f"stress_radar.json summary.totalSignals ({summary.get('totalSignals')}) != {len(signals)}.")
    if summary.get("elevatedSignals") != elevated:
        errors.append(f"stress_radar.json summary.elevatedSignals ({summary.get('elevatedSignals')}) != {elevated}.")
    if summary.get("watchSignals") != watch:
        errors.append(f"stress_radar.json summary.watchSignals ({summary.get('watchSignals')}) != {watch}.")
    return errors


def validate_source_catalog(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if not isinstance(doc, dict):
        return ["source_catalog.json must be an object."]
    for key in ("summary", "regions", "datasets", "agencies", "secIssuers"):
        if key not in doc:
            errors.append(f"source_catalog.json missing required key '{key}'.")
    if errors:
        return errors
    agencies = doc.get("agencies") or []
    named_count = len([a for a in agencies if isinstance(a, dict) and a.get("id") != "Other"])
    if (doc.get("summary") or {}).get("totalAgencies") != named_count:
        errors.append(
            f"source_catalog.json summary.totalAgencies ({(doc.get('summary') or {}).get('totalAgencies')}) != {named_count}."
        )
    return errors


def validate_agencies(doc: dict[str, Any], schema: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    agencies = doc.get("agencies") if isinstance(doc, dict) else None
    if not isinstance(agencies, list) or not agencies:
        return ["agencies.json must contain a non-empty 'agencies' array."]
    allowed_regions = set(schema.get("regions") or [])
    allowed_agencies = set(schema.get("agencies") or [])
    seen: set[str] = set()
    for idx, ag in enumerate(agencies):
        if not isinstance(ag, dict):
            errors.append(f"agencies.json[{idx}] must be an object.")
            continue
        aid = str(ag.get("id") or "")
        if not aid or aid in seen:
            errors.append(f"agencies.json[{idx}] missing or duplicate id '{aid}'.")
        seen.add(aid)
        if allowed_agencies and aid not in allowed_agencies:
            errors.append(f"agencies.json id '{aid}' is not in schema.json agencies.")
        reg = str(ag.get("region") or "")
        if allowed_regions and reg not in allowed_regions:
            errors.append(f"agencies.json '{aid}' has invalid region '{reg}'.")
        if not str(ag.get("function") or "").strip():
            errors.append(f"agencies.json '{aid}' missing function description.")
        if not str(ag.get("whyItMatters") or "").strip():
            errors.append(f"agencies.json '{aid}' missing whyItMatters description.")
    return errors


def validate_sources(doc: dict[str, Any], schema: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    collectors = doc.get("collectors") if isinstance(doc, dict) else None
    if not isinstance(collectors, list) or not collectors:
        return ["sources.json must contain a non-empty 'collectors' array."]
    allowed_agencies = set(schema.get("agencies") or [])
    allowed_regions = set(schema.get("regions") or [])
    seen_ids: set[str] = set()
    for idx, c in enumerate(collectors):
        if not isinstance(c, dict):
            errors.append(f"sources.json collectors[{idx}] must be an object.")
            continue
        cid = str(c.get("id") or "")
        if not cid or cid in seen_ids:
            errors.append(f"sources.json collectors[{idx}] missing or duplicate id '{cid}'.")
        seen_ids.add(cid)
        if not str(c.get("type") or "").strip():
            errors.append(f"sources.json collector '{cid}' missing 'type'.")
        ag = c.get("agency")
        if ag and allowed_agencies and ag not in allowed_agencies:
            errors.append(f"sources.json collector '{cid}' has invalid agency '{ag}'.")
        reg = c.get("region")
        if reg and allowed_regions and reg not in allowed_regions:
            errors.append(f"sources.json collector '{cid}' has invalid region '{reg}'.")
    return errors


def validate_refresh_queue(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    if not isinstance(doc, dict):
        return ["refresh_queue.json must be an object."]
    for key in ("generatedAt", "pendingCount", "bdcRefreshCandidates", "compsRefreshCandidates", "insurerStatutoryWindows"):
        if key not in doc:
            errors.append(f"refresh_queue.json missing required key '{key}'.")
    return errors


def validate_briefs(doc: dict[str, Any], repo_root: Path | None = None) -> list[str]:
    errors: list[str] = []
    if not isinstance(doc, dict) or not isinstance(doc.get("briefs"), list):
        return ["briefs.json must contain a 'briefs' array."]
    seen: set[str] = set()
    for idx, b in enumerate(doc.get("briefs") or []):
        if not isinstance(b, dict):
            errors.append(f"briefs.json briefs[{idx}] must be an object.")
            continue
        bid = str(b.get("id") or "")
        if not bid or bid in seen:
            errors.append(f"briefs.json briefs[{idx}] missing or duplicate id '{bid}'.")
        seen.add(bid)
        if b.get("status") not in ("preview", "published"):
            errors.append(f"briefs.json {bid} invalid status '{b.get('status')}'.")
        bpath = str(b.get("briefPath") or "")
        if not bpath or ".." in bpath or "://" in bpath:
            errors.append(f"briefs.json {bid} invalid briefPath '{bpath}'.")
        elif repo_root is not None and not (repo_root / bpath).exists():
            errors.append(f"briefs.json {bid} references missing file '{bpath}'.")
        for fld in ("title", "subtitle", "leadSummary"):
            val = str(b.get(fld) or "")
            if TODO_RE.search(val):
                errors.append(f"briefs.json {bid}.{fld} contains forbidden TODO placeholder.")
            if HTML_ANGLE_TAG_RE.search(val):
                errors.append(f"briefs.json {bid}.{fld} contains raw HTML tag.")
    return errors


def validate_entity_relationships(
    doc: dict[str, Any],
    *,
    repo_root: Path,
    deals_doc: dict[str, Any] | None = None,
    bdc_doc: dict[str, Any] | None = None,
    comps_doc: dict[str, Any] | None = None,
    strict: bool = False,
) -> list[str]:
    """Validate data/entity_relationships.json invariants and read-only reproducibility."""
    errors: list[str] = []
    _check_text_fields(doc, "entity_relationships", errors)
    try:
        from scripts.entity_relationships import (
            EntityRelationshipError,
            build_entity_relationships_snapshot,
            canonical_json_bytes,
            validate_snapshot,
        )
    except Exception as exc:
        return [f"entity_relationships.json: failed to import validator ({exc})."]

    reg_path = repo_root / "research" / "entity_registry.json"
    ev_path = repo_root / "research" / "relationship_evidence.json"
    ev_doc = json.loads(ev_path.read_text(encoding="utf-8")) if ev_path.exists() else None
    reg_doc = json.loads(reg_path.read_text(encoding="utf-8")) if reg_path.exists() else None

    try:
        validate_snapshot(
            doc,
            approved_deal_accessions=(ev_doc.get("approvedDealAccessions") if isinstance(ev_doc, dict) else None),
        )
    except EntityRelationshipError as exc:
        errors.append(f"entity_relationships.json: {exc}")
        return errors

    # Public JSON must be projected strictly from the public allowlist with zero internal decision trails or proposed targets
    forbidden_public_fields = (
        "decisionHistory",
        "priorReviewedBasis",
        "proposedTargetId",
        "proposedResolution",
        "reviewedSourceBasis",
        "reviewedTargetBasis",
    )
    for m in doc.get("mappings") or []:
        if not isinstance(m, dict):
            continue
        is_confirmed_accepted = m.get("resolution") == "confirmed" and m.get("reviewStatus") == "accepted"
        for fk in forbidden_public_fields:
            if fk in m:
                errors.append(
                    f"entity_relationships.json: public mapping '{m.get('mappingId')}' exposes disallowed analyst field '{fk}'."
                )
        if m.get("resolution") == "confirmed" and m.get("reviewStatus") != "accepted":
            errors.append(
                f"entity_relationships.json: mapping '{m.get('mappingId')}' has resolution='confirmed' with non-accepted reviewStatus '{m.get('reviewStatus')}'."
            )
        if not is_confirmed_accepted and (m.get("candidateIds") or []):
            errors.append(
                f"entity_relationships.json: non-confirmed mapping '{m.get('mappingId')}' exposes unredacted candidateIds in public JSON."
            )
        if not is_confirmed_accepted and m.get("targetId") is not None:
            errors.append(
                f"entity_relationships.json: non-confirmed mapping '{m.get('mappingId')}' exposes non-null targetId in public JSON."
            )

    if strict and reg_doc is not None and ev_doc is not None and deals_doc and bdc_doc and comps_doc:
        try:
            rebuilt = build_entity_relationships_snapshot(
                registry_doc=reg_doc,
                evidence_doc=ev_doc,
                deals_doc=deals_doc,
                bdc_doc=bdc_doc,
                comps_doc=comps_doc,
                public_redaction=True,
            )
            disk_path = repo_root / "data" / "entity_relationships.json"
            if disk_path.exists() and disk_path.read_bytes() != canonical_json_bytes(rebuilt):
                errors.append(
                    "entity_relationships.json: drifted from deterministic rebuild (run `python scripts/build_entity_relationships.py`)."
                )
        except Exception as exc:
            errors.append(f"entity_relationships.json: strict reproducibility check failed ({exc}).")
    return errors


def validate_data_dir(
    data_dir: Path = DATA_DIR,
    strict: bool = False,
    index_path: Path | None = None,
) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []

    schema_path = data_dir / "schema.json"
    if not schema_path.exists():
        return [f"Missing required schema file: {schema_path}"], []
    schema = load_schema(schema_path)

    required = ["dockets.json", "events.json", "deadlines.json", "matrix.json", "sources.json", "state.json"]
    loaded: dict[str, dict[str, Any]] = {}
    for fname in required:
        fpath = data_dir / fname
        if not fpath.exists():
            errors.append(f"Missing required data file: {fname}")
            continue
        try:
            loaded[fname] = json.loads(fpath.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"Invalid JSON in {fname}: {exc}")

    if errors:
        return errors, warnings

    def _opt(name: str) -> dict[str, Any] | None:
        p = data_dir / name
        if not p.exists():
            return None
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception as exc:
            errors.append(f"Invalid JSON in {name}: {exc}")
            return None

    changelog_doc = _opt("changelog.json")
    meta_doc = _opt("meta.json")
    status_doc = _opt("status.json")
    credit_deals_doc = _opt("credit_deals.json")
    dc_comps_doc = _opt("dc_loans_comps.json")
    bdc_credit_doc = _opt("bdc_private_credit.json")
    insurer_sched_doc = _opt("insurer_schedule_d.json")
    weekly_digest_doc = _opt("weekly_digest.json")
    signals_doc = _opt("market_signals.json")
    research_doc = _opt("research.json")
    stress_radar_doc = _opt("stress_radar.json")
    source_catalog_doc = _opt("source_catalog.json")
    agencies_doc = _opt("agencies.json")
    refresh_queue_doc = _opt("refresh_queue.json")
    briefs_doc = _opt("briefs.json")
    entity_rel_doc = _opt("entity_relationships.json")

    mem_errors, mem_warnings = validate_payloads_in_memory(
        loaded["dockets.json"],
        loaded["events.json"],
        loaded["deadlines.json"],
        loaded["matrix.json"],
        loaded["state.json"],
        schema,
        strict=strict,
        changelog_doc=changelog_doc,
        meta_doc=meta_doc,
        status_doc=status_doc,
    )
    errors.extend(mem_errors)
    warnings.extend(mem_warnings)

    if credit_deals_doc is not None:
        docket_ids = {d.get("id") for d in loaded["dockets.json"].get("dockets", []) if d.get("id")}
        errors.extend(validate_credit_deals(credit_deals_doc, docket_ids))
    if dc_comps_doc is not None:
        errors.extend(validate_dc_loans_comps(dc_comps_doc))
    if bdc_credit_doc is not None:
        errors.extend(validate_bdc_private_credit(bdc_credit_doc))
    if insurer_sched_doc is not None:
        errors.extend(validate_insurer_schedule_d(insurer_sched_doc))
    if weekly_digest_doc is not None:
        errors.extend(validate_weekly_digest(weekly_digest_doc))
    if signals_doc is not None:
        docket_ids = {d.get("id") for d in loaded["dockets.json"].get("dockets", []) if d.get("id")}
        errors.extend(validate_market_signals(signals_doc, docket_ids, schema))
    if research_doc is not None:
        docket_ids = {d.get("id") for d in loaded["dockets.json"].get("dockets", []) if d.get("id")}
        errors.extend(validate_research(research_doc, docket_ids, schema, repo_root=data_dir.parent))
    if stress_radar_doc is not None:
        errors.extend(
            validate_stress_radar(
                stress_radar_doc,
                deals_doc=credit_deals_doc,
                bdc_doc=bdc_credit_doc,
                comps_doc=dc_comps_doc,
            )
        )
    if source_catalog_doc is not None:
        errors.extend(validate_source_catalog(source_catalog_doc))
    if agencies_doc is not None:
        errors.extend(validate_agencies(agencies_doc, schema))
    errors.extend(validate_sources(loaded["sources.json"], schema))
    if refresh_queue_doc is not None:
        errors.extend(validate_refresh_queue(refresh_queue_doc))
    if briefs_doc is not None:
        errors.extend(validate_briefs(briefs_doc, repo_root=data_dir.parent))
    if entity_rel_doc is not None:
        errors.extend(
            validate_entity_relationships(
                entity_rel_doc,
                repo_root=data_dir.parent,
                deals_doc=credit_deals_doc,
                bdc_doc=bdc_credit_doc,
                comps_doc=dc_comps_doc,
                strict=strict,
            )
        )

    # R0-8: Fail if TODO( appears in index.html
    target_index = index_path if index_path is not None else (data_dir.parent / "index.html")
    if target_index.exists():
        idx_text = target_index.read_text(encoding="utf-8")
        if TODO_RE.search(idx_text):
            errors.append(f"{target_index.name}: contains forbidden public 'TODO(' placeholder.")

    # Cross-file site consistency & accuracy invariants (only when validating a full repo layout)
    repo_root = data_dir.parent
    if strict and (repo_root / "js").is_dir() and (repo_root / "index.html").exists():
        from scripts.check_site_consistency import run_consistency_checks

        c_errors, c_warnings = run_consistency_checks(repo_root)
        errors.extend(c_errors)
        warnings.extend(c_warnings)

    return errors, warnings


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate RegWatch data/*.json files and index.html.")
    parser.add_argument("--strict", action="store_true", help="Fail if any verified record uses a landing-page URL.")
    parser.add_argument("--data-dir", type=Path, default=DATA_DIR)
    args = parser.parse_args()

    errors, warnings = validate_data_dir(args.data_dir, strict=args.strict)
    for w in warnings:
        print(f"WARNING: {w}", file=sys.stderr)
    if errors:
        print(f"Validation FAILED with {len(errors)} error(s):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    print(f"Validation PASSED ({len(warnings)} warning(s) on unverified records).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
