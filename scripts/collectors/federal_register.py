"""Collector for the official Federal Register API v1 (no API key required)."""

from __future__ import annotations

import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any

from . import RawCandidate, http_get_json, normalize_date

BASE_URL = "https://www.federalregister.gov/api/v1/documents.json"


def parse_federal_register_payload(
    payload: dict[str, Any],
    agency: str,
    jurisdiction: str,
    hint_sector: str,
) -> list[RawCandidate]:
    results: list[RawCandidate] = []
    for doc in payload.get("results", []):
        doc_num = str(doc.get("document_number") or "").strip()
        title = str(doc.get("title") or "").strip()
        html_url = str(doc.get("html_url") or "").strip()
        if not html_url and doc_num:
            html_url = f"https://www.federalregister.gov/d/{doc_num}"
        pub_date = normalize_date(doc.get("publication_date"))
        if not title or not html_url or not pub_date:
            continue

        abstract = str(doc.get("abstract") or "").strip()
        action = str(doc.get("action") or "").strip()
        dates_text = str(doc.get("dates") or "").strip()
        docket_ids = doc.get("docket_ids") or []
        docket_hint = ", ".join(str(d) for d in docket_ids if d)
        comment_deadline = ""
        if doc.get("comments_close_on"):
            comment_deadline = normalize_date(str(doc["comments_close_on"]))

        raw_parts = [p for p in (action, abstract, dates_text, f"Dockets: {docket_hint}" if docket_hint else "") if p]
        results.append(
            RawCandidate(
                source_id=f"fr:{doc_num or html_url}",
                title=title,
                url=html_url,
                published_date=pub_date,
                agency=agency,
                jurisdiction=jurisdiction,
                raw_text=" | ".join(raw_parts),
                source_name="Federal Register",
                hint_sector=hint_sector,
                document_type=str(doc.get("type") or "Notice"),
                docket_hint=docket_hint,
                document_id=f"FR Doc {doc_num}" if doc_num else "",
                comment_deadline=comment_deadline,
                extra={"document_number": doc_num, "citation": doc.get("citation") or ""},
            )
        )
    return results


def collect(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    since_date = (datetime.now(timezone.utc) - timedelta(days=since_days)).strftime("%Y-%m-%d")
    params: list[tuple[str, str]] = [
        ("conditions[agencies][]", source_cfg["agencySlug"]),
        ("conditions[publication_date][gte]", since_date),
        ("per_page", "50"),
        ("order", "newest"),
    ]
    for dtype in source_cfg.get("documentTypes") or ["RULE", "PRORULE", "NOTICE"]:
        params.append(("conditions[type][]", dtype))
    if source_cfg.get("searchTerm"):
        params.append(("conditions[term]", source_cfg["searchTerm"]))

    for field_name in (
        "document_number",
        "title",
        "abstract",
        "action",
        "dates",
        "type",
        "publication_date",
        "comments_close_on",
        "html_url",
        "docket_ids",
        "citation",
    ):
        params.append(("fields[]", field_name))

    url = f"{BASE_URL}?{urllib.parse.urlencode(params)}"
    payload = http_get_json(url)
    return parse_federal_register_payload(
        payload=payload,
        agency=source_cfg["agency"],
        jurisdiction=source_cfg.get("jurisdiction", "Federal (US)"),
        hint_sector=source_cfg.get("hintSector", "compute"),
    )
