"""Collector for Regulations.gov API v4 (auto-activates when REGULATIONS_GOV_API_KEY is set)."""

from __future__ import annotations

import os
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any

from . import RawCandidate, http_get_json, normalize_date

BASE_URL = "https://api.regulations.gov/v4/documents"


class CollectorSkipped(Exception):
    """Raised when an optional collector is intentionally skipped (e.g. missing API key)."""


def parse_regulations_gov_payload(payload: dict[str, Any], agency: str) -> list[RawCandidate]:
    candidates: list[RawCandidate] = []
    for item in payload.get("data", []):
        doc_id = str(item.get("id") or "").strip()
        attrs = item.get("attributes") or {}
        title = str(attrs.get("title") or "").strip()
        pub_date = normalize_date(attrs.get("postedDate"))
        if not doc_id or not title or not pub_date:
            continue
        docket_id = str(attrs.get("docketId") or "").strip()
        comment_end = ""
        if attrs.get("commentEndDate"):
            comment_end = normalize_date(str(attrs["commentEndDate"]))
        doc_url = f"https://www.regulations.gov/document/{doc_id}"
        raw_parts = [
            str(attrs.get("documentType") or ""),
            str(attrs.get("subtype") or ""),
            f"Docket: {docket_id}" if docket_id else "",
            f"Comment deadline: {comment_end}" if comment_end else "",
        ]
        candidates.append(
            RawCandidate(
                source_id=f"reggov:{doc_id}",
                title=title,
                url=doc_url,
                published_date=pub_date,
                agency=agency,
                jurisdiction="Federal (US)",
                raw_text=" | ".join(p for p in raw_parts if p),
                source_name="Regulations.gov",
                hint_sector="compute" if agency == "CFTC" else "power",
                document_type=str(attrs.get("documentType") or "Notice"),
                docket_hint=docket_id,
                document_id=doc_id,
                comment_deadline=comment_end,
            )
        )
    return candidates


def collect(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    api_key = os.environ.get("REGULATIONS_GOV_API_KEY", "").strip()
    if not api_key:
        raise CollectorSkipped("skipped (no API key)")

    since_date = (datetime.now(timezone.utc) - timedelta(days=since_days)).strftime("%Y-%m-%d")
    all_items: list[RawCandidate] = []
    for agency in source_cfg.get("agencies", ["CFTC"]):
        params = urllib.parse.urlencode(
            {
                "filter[agencyId]": agency,
                "filter[postedDate][ge]": since_date,
                "page[size]": "25",
                "sort": "-postedDate",
            }
        )
        url = f"{BASE_URL}?{params}"
        payload = http_get_json(url, headers={"X-Api-Key": api_key})
        all_items.extend(parse_regulations_gov_payload(payload, agency=agency))
    return all_items
