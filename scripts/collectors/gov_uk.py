"""Official UK Government Search JSON API collector (DESNZ, DSIT & UK data-centre / grid policy).

Uses the public GOV.UK Search API (https://www.gov.uk/api/search.json) — no API key required.
"""

from __future__ import annotations

import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any

from . import RawCandidate, http_get_json, normalize_date

GOV_UK_SEARCH_URL = "https://www.gov.uk/api/search.json"
GOV_UK_BASE_URL = "https://www.gov.uk"

ORG_SLUG_TO_AGENCY = {
    "department-for-science-innovation-and-technology": "DSIT",
    "department-for-energy-security-and-net-zero": "DESNZ",
    "office-of-gas-and-electricity-markets": "Ofgem",
}

FORMAT_TO_DOC_TYPE = {
    "open_consultation": "Consultation",
    "closed_consultation": "Consultation",
    "consultation_outcome": "Policy Statement",
    "consultation": "Consultation",
    "policy_paper": "Policy Statement",
    "guidance": "Policy Statement",
    "statutory_guidance": "Policy Statement",
    "decision": "Commission Order",
    "press_release": "Press Release",
    "news_story": "Press Release",
    "government_response": "Policy Statement",
}


def _resolve_gov_uk_agency(item: dict[str, Any], default_agency: str = "DSIT") -> str:
    orgs = item.get("organisations") or []
    for org in orgs:
        slug = org.get("slug", "") if isinstance(org, dict) else str(org or "")
        if slug in ORG_SLUG_TO_AGENCY:
            return ORG_SLUG_TO_AGENCY[slug]
    return default_agency


def _is_recent(date_str: str, since_days: int) -> bool:
    if not date_str:
        return False
    try:
        dt = datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        cutoff = datetime.now(timezone.utc) - timedelta(days=since_days + 1)
        return dt >= cutoff
    except ValueError:
        return False


def parse_gov_uk_payload(
    payload: dict[str, Any],
    source_cfg: dict[str, Any],
    q_cfg: dict[str, Any],
    since_days: int = 7,
) -> list[RawCandidate]:
    """Parse GOV.UK Search API JSON payload into RawCandidate objects (region='UK')."""
    results: list[RawCandidate] = []
    seen_urls: set[str] = set()
    default_agency = q_cfg.get("agency") or source_cfg.get("agency") or "DSIT"
    source_name = source_cfg.get("sourceName") or "GOV.UK Official API"
    jurisdiction = q_cfg.get("jurisdiction") or source_cfg.get("jurisdiction") or "United Kingdom"
    hint_sector = q_cfg.get("hintSector") or source_cfg.get("hintSector") or "power"
    region = source_cfg.get("region") or "UK"

    for item in payload.get("results") or []:
        if not isinstance(item, dict):
            continue
        title = str(item.get("title") or "").strip()
        rel_link = str(item.get("link") or "").strip()
        if not title or not rel_link:
            continue
        full_url = urllib.parse.urljoin(GOV_UK_BASE_URL, rel_link)
        if not full_url.startswith("https://") or full_url in seen_urls:
            continue

        pub_date = normalize_date(str(item.get("public_timestamp") or ""))
        if not pub_date or not _is_recent(pub_date, since_days):
            continue

        seen_urls.add(full_url)
        agency = _resolve_gov_uk_agency(item, default_agency=default_agency)
        doc_key = str(item.get("content_store_document_type") or item.get("format") or "").strip().lower()
        doc_type = FORMAT_TO_DOC_TYPE.get(doc_key, "Agency Notice")
        desc = str(item.get("description") or "").strip()
        raw_text = f"{title}. {desc}".strip() if desc else title

        results.append(
            RawCandidate(
                source_id=f"gov-uk:{q_cfg.get('id', 'default')}:{rel_link}",
                title=title,
                url=full_url,
                published_date=pub_date,
                agency=agency,
                jurisdiction=jurisdiction,
                raw_text=raw_text[:2000],
                source_name=f"GOV.UK ({agency})" if agency in ("DSIT", "DESNZ") else source_name,
                hint_sector=hint_sector,
                document_type=doc_type,
                evidence_depth="extracted_passage" if desc else "headline_only",
                region=region,
            )
        )
    return results


def collect(source_cfg: dict[str, Any], since_days: int = 7) -> tuple[list[RawCandidate], list[str]]:
    """Query GOV.UK Search JSON API for recent UK data-centre, grid, and AI Growth Zone publications."""
    all_results: list[RawCandidate] = []
    seen_urls: set[str] = set()
    query_errors: list[str] = []

    for q_cfg in source_cfg.get("queries", []):
        params: list[tuple[str, str]] = [
            ("q", str(q_cfg.get("query") or "")),
            ("order", "-public_timestamp"),
            ("count", "20"),
        ]
        for org_slug in q_cfg.get("organisations") or []:
            params.append(("filter_organisations", str(org_slug)))
        url = f"{GOV_UK_SEARCH_URL}?{urllib.parse.urlencode(params)}"
        try:
            payload = http_get_json(url)
            items = parse_gov_uk_payload(payload, source_cfg, q_cfg, since_days=since_days)
        except Exception as exc:
            query_errors.append(f"{q_cfg.get('id', 'query')}: {exc}")
            continue
        for item in items:
            if item.url not in seen_urls:
                seen_urls.add(item.url)
                all_results.append(item)

    return all_results, query_errors
