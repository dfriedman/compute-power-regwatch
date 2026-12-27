"""Shared collector primitives, HTTP helpers, RSS/Atom parsing, and schema-driven keyword pre-scoring."""

from __future__ import annotations

import email.utils
import hashlib
import json
import re
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from datetime import datetime, timezone
from html.parser import HTMLParser
from typing import Any

from ..schema_loader import is_after_tomorrow, load_schema

USER_AGENT = "ComputePowerRegWatch/2.0 (+https://github.com/dfriedman/compute-power-regwatch)"


@dataclass
class RawCandidate:
    """Normalized raw regulatory item returned by any collector."""

    source_id: str
    title: str
    url: str
    published_date: str  # YYYY-MM-DD (empty string if unparseable)
    agency: str
    jurisdiction: str
    raw_text: str
    source_name: str
    hint_sector: str = "power"
    document_type: str = "Notice"
    docket_hint: str = ""
    document_id: str = ""
    comment_deadline: str = ""
    comment_cutoff_time: str = ""
    comment_cutoff_timezone: str = ""
    comment_cutoff_kind: str = ""
    is_secondary_news: bool = False
    evidence_depth: str = "extracted_passage"
    region: str = "US"
    extra: dict[str, Any] = field(default_factory=dict)

    def content_hash(self) -> str:
        payload = f"{self.agency.lower()}|{self.title.strip().lower()}|{self.published_date}"
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


class _TextStripper(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._parts: list[str] = []

    def handle_data(self, data: str) -> None:
        self._parts.append(data)

    def get_text(self) -> str:
        return re.sub(r"\s+", " ", " ".join(self._parts)).strip()


def strip_html(raw_html: str) -> str:
    if not raw_html:
        return ""
    parser = _TextStripper()
    parser.feed(raw_html)
    return parser.get_text()


def normalize_date(value: str | None) -> str:
    """Parse common ISO-8601, RFC-2822, or US dates into YYYY-MM-DD. Returns '' on failure (never today)."""
    if not value:
        return ""
    text = re.sub(r"\s+", " ", value.strip())
    iso_match = re.match(r"^(\d{4}-\d{2}-\d{2})", text)
    if iso_match:
        cand = iso_match.group(1)
        try:
            datetime.strptime(cand, "%Y-%m-%d")
            return cand
        except ValueError:
            return ""
    try:
        dt = email.utils.parsedate_to_datetime(text)
        if dt is not None:
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc).strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        pass

    cleaned = re.sub(r"\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.", r"\1", text)
    cleaned = cleaned.replace("Sept ", "Sep ")
    for fmt in ("%m/%d/%Y", "%B %d, %Y", "%b %d, %Y", "%Y/%m/%d", "%d %B %Y", "%d %b %Y"):
        try:
            return datetime.strptime(cleaned, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return ""


def extract_published_date(text: str, time_attr: str = "") -> str:
    """Prefer <time datetime>, then date adjacent to Posted/Issued/Published, then first valid non-future date."""
    if time_attr:
        dt = normalize_date(time_attr)
        if dt and not is_after_tomorrow(dt):
            return dt

    if not text:
        return ""

    date_pat = (
        r"(\d{4}-\d{2}-\d{2}"
        r"|(?:January|February|March|April|May|June|July|August|September|October|November|December"
        r"|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+\d{1,2},\s+\d{4}"
        r"|\d{1,2}/\d{1,2}/\d{4})"
    )

    # 1. Prefer date right next to Posted / Issued / Published
    labeled = re.search(rf"\b(?:Posted|Issued|Published|Released)\b[:\s-]{{0,12}}{date_pat}", text, re.IGNORECASE)
    if labeled:
        dt = normalize_date(labeled.group(1))
        if dt and not is_after_tomorrow(dt):
            return dt

    # 2. Fall back to first valid non-future date in text
    for m in re.finditer(date_pat, text, re.IGNORECASE):
        dt = normalize_date(m.group(1))
        if dt and not is_after_tomorrow(dt):
            return dt

    # 3. Compact YYYYMMDD token (e.g. in filing filenames)
    compact = re.search(r"(?<!\d)(202\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?!\d)", text)
    if compact:
        dt = normalize_date(f"{compact.group(1)}-{compact.group(2)}-{compact.group(3)}")
        if dt and not is_after_tomorrow(dt):
            return dt
    return ""


def http_get_text(
    url: str,
    headers: dict[str, str] | None = None,
    timeout: int = 20,
    retries: int = 2,
) -> str:
    req_headers = {"User-Agent": USER_AGENT, "Accept": "*/*"}
    if headers:
        req_headers.update(headers)

    last_error: Exception | None = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, headers=req_headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                charset = resp.headers.get_content_charset() or "utf-8"
                return resp.read().decode(charset, errors="replace")
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last_error = exc
            if attempt < retries:
                time.sleep(1.0 * (attempt + 1))
    raise RuntimeError(f"GET failed for {url}: {last_error}")


def http_get_json(
    url: str,
    headers: dict[str, str] | None = None,
    timeout: int = 20,
    retries: int = 2,
) -> Any:
    merged = {"Accept": "application/json"}
    if headers:
        merged.update(headers)
    body = http_get_text(url, headers=merged, timeout=timeout, retries=retries)
    return json.loads(body)


def _child_text(elem: ET.Element, names: tuple[str, ...]) -> str:
    for child in elem:
        tag = child.tag.split("}")[-1].lower()
        if tag in names:
            if child.text and child.text.strip():
                return child.text.strip()
            href = child.attrib.get("href", "").strip()
            if href:
                return href
    return ""


_INVALID_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_BARE_AMP_RE = re.compile(r"&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)")


def parse_rss_or_atom(xml_text: str) -> list[dict[str, str]]:
    """Parse RSS 2.0 or Atom XML using stdlib ElementTree, with safe fallback for malformed feeds."""
    raw = xml_text.lstrip("\ufeff").strip()
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        cleaned = _INVALID_XML_CTRL_RE.sub("", raw)
        cleaned = _BARE_AMP_RE.sub("&amp;", cleaned)
        root = ET.fromstring(cleaned)
    items: list[dict[str, str]] = []

    for elem in root.iter():
        tag = elem.tag.split("}")[-1].lower()
        if tag not in ("item", "entry"):
            continue
        title = strip_html(_child_text(elem, ("title",)))
        link = _child_text(elem, ("link",))
        if not link:
            for child in elem:
                if child.tag.split("}")[-1].lower() == "link":
                    href = child.attrib.get("href", "").strip()
                    if href:
                        link = href
                        break
        pub_date = _child_text(elem, ("pubdate", "published", "updated", "date"))
        description = strip_html(_child_text(elem, ("description", "summary", "content")))
        guid = _child_text(elem, ("guid", "id")) or link
        if title and link:
            items.append(
                {
                    "id": guid,
                    "title": title,
                    "url": link,
                    "published_date": normalize_date(pub_date),
                    "description": description,
                }
            )
    return items


def _word_boundary_match(keyword: str, haystack: str) -> bool:
    kw = keyword.strip().lower()
    if not kw:
        return False
    return bool(re.search(r"(?<![a-z0-9])" + re.escape(kw) + r"(?![a-z0-9])", haystack))


def pre_score_candidate(
    candidate: RawCandidate,
    keywords_cfg: dict[str, Any],
    schema: dict[str, Any] | None = None,
) -> tuple[bool, int, list[str]]:
    """Word-boundary deterministic keyword pre-filter reading agencySelfTokens from schema.json."""
    haystack = f"{candidate.title} {candidate.raw_text} {candidate.docket_hint}".lower()

    for excluded in keywords_cfg.get("excludePatterns", []):
        if excluded.strip().lower() == "combined notice of filings" and candidate.extra.get("matched_combined_notice"):
            continue
        if _word_boundary_match(excluded, haystack):
            return False, 0, [f"excluded:{excluded}"]

    cfg = schema or load_schema()
    self_tokens = {t.lower() for t in (cfg.get("agencySelfTokens") or {}).get(candidate.agency, [])}

    compute_hits = [
        kw
        for kw in keywords_cfg.get("compute", [])
        if kw.lower() not in self_tokens and _word_boundary_match(kw, haystack)
    ]
    power_hits = [
        kw
        for kw in keywords_cfg.get("power", [])
        if kw.lower() not in self_tokens and _word_boundary_match(kw, haystack)
    ]

    hits = sorted(set(compute_hits + power_hits))
    if not hits:
        return False, 0, []

    score = min(100, 35 + len(hits) * 15 + (15 if (compute_hits and power_hits) else 0))
    return True, score, hits
