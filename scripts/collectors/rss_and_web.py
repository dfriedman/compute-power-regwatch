"""Collectors for RSS/Atom feeds (CFTC, PJM, scoped PUC news) and lightweight HTML listings (FERC, ERCOT)."""

from __future__ import annotations

import re
import urllib.parse
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from typing import Any

from . import RawCandidate, http_get_text, normalize_date, parse_rss_or_atom


class _AnchorExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[tuple[str, str]] = []
        self._href: str | None = None
        self._buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "a":
            attr_map = dict(attrs)
            href = (attr_map.get("href") or "").strip()
            if href:
                self._href = href
                self._buf = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._buf.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "a" and self._href is not None:
            text = re.sub(r"\s+", " ", "".join(self._buf)).strip()
            if text and len(text) >= 18:
                self.links.append((self._href, text))
            self._href = None
            self._buf = []


def _is_recent(date_str: str, since_days: int) -> bool:
    try:
        dt = datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        cutoff = datetime.now(timezone.utc) - timedelta(days=since_days + 1)
        return dt >= cutoff
    except ValueError:
        return True


def collect_rss(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    xml_text = http_get_text(source_cfg["url"])
    entries = parse_rss_or_atom(xml_text)
    results: list[RawCandidate] = []
    for item in entries:
        if not _is_recent(item["published_date"], since_days):
            continue
        results.append(
            RawCandidate(
                source_id=f"rss:{source_cfg['id']}:{item['id']}",
                title=item["title"],
                url=item["url"],
                published_date=item["published_date"],
                agency=source_cfg["agency"],
                jurisdiction=source_cfg.get("jurisdiction", "Federal (US)"),
                raw_text=item["description"] or item["title"],
                source_name=source_cfg.get("sourceName", source_cfg["id"]),
                hint_sector=source_cfg.get("hintSector", "power"),
                document_type="Press Release / Notice",
            )
        )
    return results


def collect_html_list(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    """Extract news/notice anchor links from agency HTML index pages (e.g. FERC News, ERCOT Lists)."""
    html = http_get_text(source_cfg["url"])
    parser = _AnchorExtractor()
    parser.feed(html)

    base_url = source_cfg.get("baseUrl") or source_cfg["url"]
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    seen: set[str] = set()
    results: list[RawCandidate] = []

    for href, title in parser.links:
        full_url = urllib.parse.urljoin(base_url, href)
        if not full_url.startswith("https://") or full_url in seen:
            continue
        # Skip generic nav anchors
        lower_url = full_url.lower()
        if any(skip in lower_url for skip in ("#main", "javascript:", "/contact", "/about", "/careers")):
            continue
        seen.add(full_url)
        results.append(
            RawCandidate(
                source_id=f"html:{source_cfg['id']}:{full_url}",
                title=title,
                url=full_url,
                published_date=today,
                agency=source_cfg["agency"],
                jurisdiction=source_cfg.get("jurisdiction", "Federal (US)"),
                raw_text=title,
                source_name=source_cfg.get("sourceName", source_cfg["id"]),
                hint_sector=source_cfg.get("hintSector", "power"),
                document_type="Agency Notice",
            )
        )
        if len(results) >= 40:
            break
    return results


def collect_google_news_rss(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    """Query Google News RSS scoped to specific agencies/dockets (captures state PUC & niche filings)."""
    all_results: list[RawCandidate] = []
    when_clause = f"when:{max(1, min(since_days, 30))}d"
    for q_cfg in source_cfg.get("queries", []):
        encoded_q = urllib.parse.quote_plus(f"{q_cfg['query']} {when_clause}")
        feed_url = f"https://news.google.com/rss/search?q={encoded_q}&hl=en-US&gl=US&ceid=US:en"
        try:
            xml_text = http_get_text(feed_url)
            entries = parse_rss_or_atom(xml_text)
        except Exception:
            continue
        for item in entries[:15]:
            all_results.append(
                RawCandidate(
                    source_id=f"gnews:{q_cfg['id']}:{item['id']}",
                    title=item["title"],
                    url=item["url"],
                    published_date=normalize_date(item["published_date"]),
                    agency=q_cfg["agency"],
                    jurisdiction=q_cfg.get("jurisdiction", "US"),
                    raw_text=item["description"] or item["title"],
                    source_name="Regulatory News Monitor",
                    hint_sector=q_cfg.get("hintSector", "power"),
                    document_type="Regulatory Development",
                )
            )
    return all_results
