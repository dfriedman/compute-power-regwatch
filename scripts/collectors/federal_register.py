"""Collector for the official Federal Register API v1 (no API key required)."""

from __future__ import annotations

import re
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

from . import RawCandidate, http_get_json, http_get_text, normalize_date, strip_html

BASE_URL = "https://www.federalregister.gov/api/v1/documents.json"

DEFAULT_COMBINED_NOTICE_TERMS: tuple[str, ...] = (
    "computational load",
    "computational loads",
    "large load",
    "large loads",
    "large-load",
    "large-loads",
    "co-location",
    "colocation",
    "co-located",
    "co-located load",
    "co-located loads",
    "data center",
    "data centers",
    "reliability backstop",
    "behind-the-meter",
    "clo-001",
    "clo-002",
    "clo-003",
    "clop",
    "batch zero",
    "pgrr 145",
    "iras",
    "byonc",
    "expedited resource addition",
    "high impact large load",
    "large-load tariff",
    "large load tariff",
    "minimum demand",
)

PRINTED_PAGE_SPAN_RE = re.compile(
    r'<span\b[^>]*class=["\'][^"\']*printed-page-(?:inline|details)[^"\']*["\'][^>]*>.*?</span>',
    re.IGNORECASE | re.DOTALL,
)


_TZ_ABBREV_MAP: dict[str, str] = {
    "et": "America/New_York",
    "est": "America/New_York",
    "edt": "America/New_York",
    "eastern": "America/New_York",
    "eastern time": "America/New_York",
    "ct": "America/Chicago",
    "cst": "America/Chicago",
    "cdt": "America/Chicago",
    "central": "America/Chicago",
    "central time": "America/Chicago",
    "mt": "America/Denver",
    "mst": "America/Denver",
    "mdt": "America/Denver",
    "mountain": "America/Denver",
    "mountain time": "America/Denver",
    "pt": "America/Los_Angeles",
    "pst": "America/Los_Angeles",
    "pdt": "America/Los_Angeles",
    "pacific": "America/Los_Angeles",
    "pacific time": "America/Los_Angeles",
    "utc": "UTC",
    "gmt": "UTC",
}


def _parse_ferc_comment_time(raw_value: str) -> tuple[str, str]:
    """Parse FERC cutoff times like '5 p.m. ET' or '5:00 p.m. Eastern Time' into ('17:00', 'America/New_York')."""
    if not raw_value:
        return "", ""
    m = re.search(
        r"\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\s*(eastern time|central time|mountain time|pacific time|et|est|edt|ct|cst|cdt|mt|mst|mdt|pt|pst|pdt|utc|gmt)\b",
        raw_value,
        re.IGNORECASE,
    )
    if not m:
        return "", ""
    hour = int(m.group(1))
    minute = int(m.group(2) or "0")
    meridiem = m.group(3).replace(".", "").lower()
    tz_key = re.sub(r"\s+", " ", m.group(4).strip().lower())
    tz_iana = _TZ_ABBREV_MAP.get(tz_key, "")
    if not tz_iana or not (1 <= hour <= 12) or not (0 <= minute <= 59):
        return "", ""
    if meridiem == "pm" and hour != 12:
        hour += 12
    elif meridiem == "am" and hour == 12:
        hour = 0
    return f"{hour:02d}:{minute:02d}", tz_iana


def _parse_ferc_comment_date(raw_value: str) -> tuple[str, str]:
    """Parse FERC comment date strings such as '5 p.m. ET 12/17/26.' into (YYYY-MM-DD, 'Month D, YYYY')."""
    if not raw_value:
        return "", ""
    m = re.search(r"\b(\d{1,2})/(\d{1,2})/(\d{2,4})\b", raw_value)
    if m:
        month, day, year_s = int(m.group(1)), int(m.group(2)), m.group(3)
        year = 2000 + int(year_s) if len(year_s) == 2 else int(year_s)
        try:
            dt = datetime(year, month, day)
            return dt.strftime("%Y-%m-%d"), f"{dt.strftime('%B')} {dt.day}, {dt.year}"
        except ValueError:
            pass

    month_pat = (
        r"(\d{4}-\d{2}-\d{2}"
        r"|(?:January|February|March|April|May|June|July|August|September|October|November|December"
        r"|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+\d{1,2},\s+\d{4})"
    )
    m2 = re.search(month_pat, raw_value, re.IGNORECASE)
    if m2:
        iso = normalize_date(m2.group(1))
        if iso:
            dt = datetime.strptime(iso, "%Y-%m-%d")
            return iso, f"{dt.strftime('%B')} {dt.day}, {dt.year}"
    return "", ""


def _term_matches(term: str, haystack: str) -> bool:
    t = term.strip().lower()
    if not t:
        return False
    return bool(re.search(r"(?<![a-z0-9])" + re.escape(t) + r"(?![a-z0-9])", haystack))


def extract_combined_notice_filings(
    body_html: str,
    match_terms: list[str] | tuple[str, ...] | None = None,
) -> list[dict[str, str]]:
    """Extract individual FERC filing blocks from a Federal Register Combined Notice HTML document
    that match any watched docket or high-signal topic term."""
    if not body_html:
        return []
    terms = [t for t in (match_terms or DEFAULT_COMBINED_NOTICE_TERMS) if t and t.strip()]
    if not terms:
        return []

    blocks: list[dict[str, str]] = []
    current: dict[str, str] | None = None

    cleaned_html = PRINTED_PAGE_SPAN_RE.sub("", body_html)
    for m in re.finditer(r"<p\b([^>]*)>(.*?)</p>", cleaned_html, re.IGNORECASE | re.DOTALL):
        attrs, inner = m.groups()
        text = strip_html(inner)
        if not text:
            continue
        low = text.lower()

        if low.startswith("docket numbers:") or low.startswith("docket number:"):
            if current is not None:
                blocks.append(current)
            id_match = re.search(r'\bid=["\']([^"\']+)["\']', attrs, re.IGNORECASE)
            docket_val = re.sub(r"^docket numbers?:\s*", "", text, flags=re.IGNORECASE).strip().rstrip(".")
            current = {
                "p_id": id_match.group(1) if id_match else "",
                "dockets": docket_val,
                "applicants": "",
                "description": "",
                "filed_date": "",
                "accession": "",
                "comment_date_raw": "",
                "comment_deadline": "",
                "comment_date_human": "",
                "comment_cutoff_time": "",
                "comment_cutoff_timezone": "",
            }
            continue

        if current is None:
            continue

        if low.startswith("take notice that") or low.startswith("the filings are accessible"):
            blocks.append(current)
            current = None
            continue

        if low.startswith("applicants:") or low.startswith("applicant:"):
            current["applicants"] = re.sub(r"^applicants?:\s*", "", text, flags=re.IGNORECASE).strip().rstrip(".")
        elif low.startswith("description:"):
            current["description"] = re.sub(r"^description:\s*", "", text, flags=re.IGNORECASE).strip()
        elif low.startswith("filed date:"):
            current["filed_date"] = re.sub(r"^filed date:\s*", "", text, flags=re.IGNORECASE).strip().rstrip(".")
        elif low.startswith("accession number:"):
            current["accession"] = re.sub(r"^accession number:\s*", "", text, flags=re.IGNORECASE).strip().rstrip(".")
        elif low.startswith("comment date:"):
            raw_cd = re.sub(r"^comment date:\s*", "", text, flags=re.IGNORECASE).strip()
            iso_cd, human_cd = _parse_ferc_comment_date(raw_cd)
            cutoff_t, cutoff_tz = _parse_ferc_comment_time(raw_cd)
            current["comment_date_raw"] = raw_cd
            current["comment_deadline"] = iso_cd
            current["comment_date_human"] = human_cd
            current["comment_cutoff_time"] = cutoff_t
            current["comment_cutoff_timezone"] = cutoff_tz

    if current is not None:
        blocks.append(current)

    matched: list[dict[str, str]] = []
    for blk in blocks:
        haystack = f"{blk['dockets']} {blk['applicants']} {blk['description']}".lower()
        if any(_term_matches(term, haystack) for term in terms):
            matched.append(blk)
    return matched


def parse_federal_register_payload(
    payload: dict[str, Any],
    agency: str,
    jurisdiction: str,
    hint_sector: str,
    body_fetcher: Callable[[str], str] | None = None,
    combined_match_terms: list[str] | tuple[str, ...] | None = None,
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

        is_combined_notice = "combined notice of filings" in title.lower()
        if is_combined_notice and (doc.get("body_html") or (body_fetcher and doc.get("body_html_url"))):
            body_html = str(doc.get("body_html") or "")
            if not body_html and body_fetcher and doc.get("body_html_url"):
                try:
                    body_html = body_fetcher(str(doc["body_html_url"]))
                except Exception:
                    body_html = ""
            if body_html:
                matched_blocks = extract_combined_notice_filings(body_html, match_terms=combined_match_terms)
                for idx, blk in enumerate(matched_blocks):
                    docket_str = blk["dockets"]
                    desc = blk["description"] or blk["applicants"] or title
                    cand_title = f"FERC Filing ({docket_str}): {desc}" if docket_str else f"FERC Filing: {desc}"
                    cand_url = f"{html_url}#{blk['p_id']}" if idx > 0 and blk.get("p_id") else html_url
                    comment_part = ""
                    if blk["comment_date_raw"]:
                        comment_part = f"Comment Date: {blk['comment_date_raw']}"
                        if blk["comment_date_human"]:
                            comment_part += f" ({blk['comment_date_human']} / {blk['comment_deadline']})"
                    raw_parts = [
                        f"Docket Numbers: {docket_str}" if docket_str else "",
                        f"Applicants: {blk['applicants']}" if blk["applicants"] else "",
                        f"Description: {blk['description']}" if blk["description"] else "",
                        f"Filed Date: {blk['filed_date']}" if blk["filed_date"] else "",
                        f"Accession Number: {blk['accession']}" if blk["accession"] else "",
                        comment_part,
                        f"Federal Register Notice: {title} (FR Doc {doc_num})" if doc_num else f"Federal Register Notice: {title}",
                    ]
                    docket_slug = re.sub(r"[^a-zA-Z0-9-]+", "_", docket_str)[:40] or str(idx)
                    results.append(
                        RawCandidate(
                            source_id=f"fr:{doc_num or html_url}:{docket_slug}",
                            title=cand_title[:240],
                            url=cand_url,
                            published_date=pub_date,
                            agency=agency,
                            jurisdiction=jurisdiction,
                            raw_text=" | ".join(p for p in raw_parts if p),
                            source_name="Federal Register",
                            hint_sector=hint_sector,
                            document_type=str(doc.get("type") or "Notice"),
                            docket_hint=docket_str,
                            document_id=blk["accession"] or (f"FR Doc {doc_num}" if doc_num else ""),
                            comment_deadline=blk["comment_deadline"],
                            comment_cutoff_time=blk["comment_cutoff_time"],
                            comment_cutoff_timezone=blk["comment_cutoff_timezone"],
                            comment_cutoff_kind="filing_cutoff" if blk["comment_cutoff_time"] else "",
                            evidence_depth="extracted_passage",
                            extra={
                                "document_number": doc_num,
                                "citation": doc.get("citation") or "",
                                "accession_number": blk["accession"],
                                "matched_combined_notice": True,
                            },
                        )
                    )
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
                evidence_depth="extracted_passage",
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
        "body_html_url",
        "docket_ids",
        "citation",
    ):
        params.append(("fields[]", field_name))

    url = f"{BASE_URL}?{urllib.parse.urlencode(params)}"
    payload = http_get_json(url)
    is_ferc = source_cfg.get("agency") == "FERC"
    combined_terms = list(DEFAULT_COMBINED_NOTICE_TERMS) + list(source_cfg.get("watchedDockets") or [])
    return parse_federal_register_payload(
        payload=payload,
        agency=source_cfg["agency"],
        jurisdiction=source_cfg.get("jurisdiction", "Federal (US)"),
        hint_sector=source_cfg.get("hintSector", "compute"),
        body_fetcher=http_get_text if is_ferc else None,
        combined_match_terms=combined_terms if is_ferc else None,
    )
