"""Official UK NESO (National Energy System Operator) Data Portal CKAN API collector."""

from __future__ import annotations

import re
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any

from . import RawCandidate, http_get_json, normalize_date, strip_html

BASE_URL = "https://api.neso.energy/api/3/action/package_search"
PORTAL_DATASET_BASE = "https://www.neso.energy/data-portal/"

DEFAULT_TOPIC_TERMS: tuple[str, ...] = (
    "connection",
    "connections",
    "gate 2",
    "tmo4",
    "tec register",
    "demand",
    "data centre",
    "data center",
    "future energy scenarios",
    "transmission entry capacity",
    "queue",
    "large load",
)


def _matches_topic(text: str, terms: tuple[str, ...] | list[str]) -> bool:
    low = text.lower()
    for term in terms:
        t = term.strip().lower()
        if not t:
            continue
        if re.search(r"(?<![a-z0-9])" + re.escape(t) + r"(?![a-z0-9])", low):
            return True
    return False


def parse_neso_ckan_payload(
    payload: dict[str, Any],
    since_date: str,
    topic_terms: list[str] | tuple[str, ...] | None = None,
    source_name: str = "NESO Data Portal",
) -> list[RawCandidate]:
    """Parse NESO CKAN package_search JSON into grounded RawCandidate items."""
    if not isinstance(payload, dict) or not payload.get("success", True):
        return []
    result = payload.get("result") or {}
    packages = result.get("results") or []
    terms = topic_terms or DEFAULT_TOPIC_TERMS

    candidates: list[RawCandidate] = []
    seen_urls: set[str] = set()
    for pkg in packages:
        if not isinstance(pkg, dict):
            continue
        slug = str(pkg.get("name") or "").strip()
        title = str(pkg.get("title") or "").strip()
        if not slug or not title:
            continue
        pub_date = normalize_date(str(pkg.get("metadata_modified") or pkg.get("metadata_created") or ""))
        if not pub_date or (since_date and pub_date < since_date):
            continue

        notes = strip_html(str(pkg.get("notes") or "")).strip()
        tags = [str(t.get("display_name") or t.get("name") or "").strip() for t in (pkg.get("tags") or []) if isinstance(t, dict)]
        haystack = f"{title} {notes} {' '.join(tags)}"
        if not _matches_topic(haystack, terms):
            continue

        url = urllib.parse.urljoin(PORTAL_DATASET_BASE, slug)
        if url in seen_urls:
            continue
        seen_urls.add(url)

        pkg_id = str(pkg.get("id") or slug).strip()
        raw_parts = [
            f"NESO Data Portal dataset update: {title}.",
            notes[:900] if notes else "",
            f"Tags: {', '.join(t for t in tags if t)}" if tags else "",
        ]
        candidates.append(
            RawCandidate(
                source_id=f"neso-ckan:{pkg_id}:{pub_date}",
                title=f"NESO Data Portal: {title}"[:240],
                url=url,
                published_date=pub_date,
                agency="NESO",
                jurisdiction="United Kingdom",
                raw_text=" ".join(p for p in raw_parts if p),
                source_name=source_name,
                hint_sector="power",
                document_type="Agency Notice",
                document_id=slug,
                evidence_depth="extracted_passage",
                region="UK",
                extra={"package_id": pkg_id, "slug": slug, "tags": tags},
            )
        )
    return candidates


def collect(source_cfg: dict[str, Any], since_days: int = 7) -> tuple[list[RawCandidate], list[str]]:
    """Poll official NESO CKAN API for updated UK connections, queue, and demand datasets."""
    since_date = (datetime.now(timezone.utc) - timedelta(days=since_days)).strftime("%Y-%m-%d")
    queries = source_cfg.get("queries") or [
        {"id": "connections-reform", "q": "connections OR \"gate 2\" OR \"tec register\""},
        {"id": "future-energy-demand", "q": "\"future energy scenarios\" OR \"data centre\" OR \"demand connections\""},
    ]
    topic_terms = source_cfg.get("topicTerms") or DEFAULT_TOPIC_TERMS
    source_name = str(source_cfg.get("sourceName") or "NESO Data Portal")

    all_items: list[RawCandidate] = []
    seen_ids: set[str] = set()
    warnings: list[str] = []

    for q_cfg in queries:
        qid = str(q_cfg.get("id") or "query")
        q_str = str(q_cfg.get("q") or "connections")
        params = urllib.parse.urlencode(
            {
                "q": q_str,
                "rows": str(int(q_cfg.get("rows") or 20)),
                "sort": "metadata_modified desc",
            }
        )
        url = f"{BASE_URL}?{params}"
        try:
            payload = http_get_json(url, timeout=20)
            parsed = parse_neso_ckan_payload(
                payload=payload,
                since_date=since_date,
                topic_terms=topic_terms,
                source_name=source_name,
            )
            for item in parsed:
                if item.source_id not in seen_ids:
                    seen_ids.add(item.source_id)
                    all_items.append(item)
        except Exception as exc:
            warnings.append(f"{qid}: {exc}")

    return all_items, warnings
