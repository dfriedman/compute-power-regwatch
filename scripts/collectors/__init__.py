"""Shared collector primitives, HTTP helpers, RSS/Atom parsing, and keyword pre-scoring."""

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

USER_AGENT = "ComputePowerRegWatch/1.0 (+https://github.com/compute-power-regwatch)"


@dataclass
class RawCandidate:
    """Normalized raw regulatory item returned by any collector."""

    source_id: str
    title: str
    url: str
    published_date: str  # YYYY-MM-DD
    agency: str
    jurisdiction: str
    raw_text: str
    source_name: str
    hint_sector: str = "power"  # "compute" | "power"
    document_type: str = "Notice"
    docket_hint: str = ""
    comment_deadline: str = ""  # YYYY-MM-DD if explicitly provided by API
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
    """Parse common ISO-8601 or RFC-2822 dates into YYYY-MM-DD."""
    if not value:
        return datetime.now(timezone.utc).strftime("%Y-%m-%d")
    text = value.strip()
    iso_match = re.match(r"^(\d{4}-\d{2}-\d{2})", text)
    if iso_match:
        return iso_match.group(1)
    try:
        dt = email.utils.parsedate_to_datetime(text)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        pass
    for fmt in ("%m/%d/%Y", "%B %d, %Y", "%b %d, %Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(text, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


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


def parse_rss_or_atom(xml_text: str) -> list[dict[str, str]]:
    """Parse RSS 2.0 or Atom XML using stdlib ElementTree."""
    root = ET.fromstring(xml_text.strip())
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


def pre_score_candidate(candidate: RawCandidate, keywords_cfg: dict[str, Any]) -> tuple[bool, int, list[str]]:
    """Fast deterministic keyword pre-filter before sending candidates to the LLM."""
    haystack = f"{candidate.title} {candidate.raw_text} {candidate.docket_hint}".lower()

    for excluded in keywords_cfg.get("excludePatterns", []):
        if excluded.lower() in haystack:
            return False, 0, [f"excluded:{excluded}"]

    compute_hits = [kw for kw in keywords_cfg.get("compute", []) if kw.lower() in haystack]
    power_hits = [kw for kw in keywords_cfg.get("power", []) if kw.lower() in haystack]

    hits = sorted(set(compute_hits + power_hits))
    if not hits:
        return False, 0, []

    score = min(100, 35 + len(hits) * 15 + (15 if (compute_hits and power_hits) else 0))
    return True, score, hits
