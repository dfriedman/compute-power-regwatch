"""Collectors for RSS/Atom feeds, resilient HTML parsers (with implicit li/tr/td closing),
Federal Register docket search, and secondary News Monitor."""

from __future__ import annotations

import re
import urllib.parse
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from typing import Any

from ..schema_loader import load_schema, resolve_agency_from_url
from . import (
    RawCandidate,
    extract_published_date,
    http_get_json,
    http_get_text,
    normalize_date,
    parse_rss_or_atom,
    strip_html,
)
from .federal_register import BASE_URL as FR_BASE_URL
from .federal_register import DEFAULT_COMBINED_NOTICE_TERMS, parse_federal_register_payload


class EmptyParseError(RuntimeError):
    """Raised when a non-empty HTML page parses to zero items (R1-3: empty_parse)."""


class _ResilientListParser(HTMLParser):
    """HTML list parser that implicitly closes unclosed <li>, <tr>, <td> tags and propagates parent dates."""

    BLOCK_TAGS = {"article", "li", "tr", "td", "div", "section"}
    AUTO_CLOSE_SIBLINGS = {"li", "tr", "td"}

    def __init__(self) -> None:
        super().__init__()
        self._stack: list[dict[str, Any]] = []
        self._in_a: dict[str, Any] | None = None
        self.records: list[dict[str, Any]] = []

    def _close_top_block(self) -> None:
        if not self._stack:
            return
        block = self._stack.pop()
        block_text = re.sub(r"\s+", " ", " ".join(block["text"])).strip()
        parent_text = re.sub(r"\s+", " ", " ".join(self._stack[-1]["text"])).strip() if self._stack else ""
        parent_time = self._stack[-1]["time"] if self._stack else ""
        if block["links"] and len(block["links"]) <= 6:
            self.records.append(
                {
                    "tag": block["tag"],
                    "text": block_text,
                    "time": block["time"] or parent_time,
                    "parent_text": parent_text,
                    "links": block["links"],
                }
            )
        if self._stack and block_text:
            self._stack[-1]["text"].append(block_text)
        if self._stack and block["time"] and not self._stack[-1]["time"]:
            self._stack[-1]["time"] = block["time"]

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        amap = dict(attrs)
        if t in self.AUTO_CLOSE_SIBLINGS and self._stack and self._stack[-1]["tag"] == t:
            self._close_top_block()
        if t in self.BLOCK_TAGS:
            self._stack.append({"tag": t, "text": [], "links": [], "time": ""})
        elif t == "time" and self._stack:
            dt_attr = (amap.get("datetime") or "").strip()
            if dt_attr:
                self._stack[-1]["time"] = dt_attr
        elif t == "a":
            href = (amap.get("href") or "").strip()
            if href:
                self._in_a = {"href": href, "text": []}

    def handle_data(self, data: str) -> None:
        if self._in_a is not None:
            self._in_a["text"].append(data)
        if self._stack:
            self._stack[-1]["text"].append(data)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "a" and self._in_a is not None:
            link_text = re.sub(r"\s+", " ", "".join(self._in_a["text"])).strip()
            if link_text and self._stack:
                self._stack[-1]["links"].append((self._in_a["href"], link_text))
            self._in_a = None
        elif t in self.BLOCK_TAGS:
            # Close down to matching tag if present
            if any(b["tag"] == t for b in self._stack):
                while self._stack:
                    top_tag = self._stack[-1]["tag"]
                    self._close_top_block()
                    if top_tag == t:
                        break

    def finalize(self) -> None:
        while self._stack:
            self._close_top_block()


def _is_recent(date_str: str, since_days: int) -> bool:
    if not date_str:
        return False
    try:
        dt = datetime.strptime(date_str, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        cutoff = datetime.now(timezone.utc) - timedelta(days=since_days + 1)
        return dt >= cutoff
    except ValueError:
        return False


def parse_ferc_news_html(html: str, base_url: str = "https://www.ferc.gov") -> list[RawCandidate]:
    """Parse /news-events/news/ items with real published dates (handles Drupal divs & parent dates)."""
    parser = _ResilientListParser()
    parser.feed(html)
    parser.finalize()
    seen: set[str] = set()
    results: list[RawCandidate] = []

    for rec in parser.records:
        date_val = extract_published_date(rec["text"], rec["time"]) or extract_published_date(rec["parent_text"])
        if not date_val:
            continue
        for href, title in rec["links"]:
            if len(title) < 12:
                continue
            full_url = urllib.parse.urljoin(base_url, href)
            parsed = urllib.parse.urlparse(full_url)
            if parsed.scheme != "https" or "/news-events/news/" not in parsed.path:
                continue
            if parsed.path.rstrip("/") == "/news-events/news":
                continue
            if full_url in seen:
                continue
            seen.add(full_url)
            results.append(
                RawCandidate(
                    source_id=f"ferc-news:{full_url}",
                    title=title,
                    url=full_url,
                    published_date=date_val,
                    agency="FERC",
                    jurisdiction="Federal (US)",
                    raw_text=rec["text"][:1000] or title,
                    source_name="FERC News Releases",
                    hint_sector="power",
                    document_type="Press Release",
                )
            )
    if html.strip() and not results:
        raise EmptyParseError("empty_parse: non-empty FERC news HTML yielded 0 items")
    return results


def parse_scoped_html_list(html: str, source_cfg: dict[str, Any]) -> list[RawCandidate]:
    """Parse structured HTML items matching linkPattern that carry an explicit published date."""
    parser = _ResilientListParser()
    parser.feed(html)
    parser.finalize()
    base_url = source_cfg.get("baseUrl") or source_cfg["url"]
    link_pattern = source_cfg.get("linkPattern") or ""
    seen: set[str] = set()
    results: list[RawCandidate] = []

    for rec in parser.records:
        block_date = extract_published_date(rec["text"], rec["time"]) or extract_published_date(rec["parent_text"])
        for href, title in rec["links"]:
            if len(title) < 10:
                continue
            full_url = urllib.parse.urljoin(base_url, href)
            if not full_url.startswith("https://") or full_url in seen:
                continue
            if link_pattern and not re.search(link_pattern, full_url, re.IGNORECASE):
                continue
            item_date = block_date or extract_published_date(full_url)
            if not item_date:
                continue
            seen.add(full_url)
            results.append(
                RawCandidate(
                    source_id=f"html:{source_cfg['id']}:{full_url}",
                    title=title,
                    url=full_url,
                    published_date=item_date,
                    agency=source_cfg["agency"],
                    jurisdiction=source_cfg.get("jurisdiction", "Federal (US)"),
                    raw_text=rec["text"][:1000] or title,
                    source_name=source_cfg.get("sourceName", source_cfg["id"]),
                    hint_sector=source_cfg.get("hintSector", "power"),
                    document_type="Agency Notice",
                    region=source_cfg.get("region", "US"),
                )
            )
            if len(results) >= 40:
                return results
    if html.strip() and not results:
        raise EmptyParseError(f"empty_parse: non-empty HTML for {source_cfg['id']} yielded 0 items")
    return results


def parse_rss_candidates(
    xml_text: str,
    source_cfg: dict[str, Any],
    since_days: int = 7,
    schema: dict[str, Any] | None = None,
) -> list[RawCandidate]:
    entries = parse_rss_or_atom(xml_text)
    is_secondary = bool(source_cfg.get("isSecondary", False))
    cfg_schema = (schema or load_schema()) if is_secondary else None
    base_url = source_cfg.get("url") or "https://"
    results: list[RawCandidate] = []
    for item in entries:
        if not item["published_date"] or not _is_recent(item["published_date"], since_days):
            continue
        item_url = item["url"].strip()
        if item_url.startswith("/"):
            item_url = urllib.parse.urljoin(base_url, item_url)
        if is_secondary and "/sponsored/" in item_url.lower():
            continue
        agency = (
            resolve_agency_from_url(item_url, cfg_schema)
            if is_secondary
            else source_cfg["agency"]
        )
        doc_type = "News Coverage" if is_secondary else source_cfg.get("documentType", "Press Release")
        desc = (item.get("description") or "").strip()
        ev_depth = "rss_excerpt" if (len(desc) >= 80 and desc.lower() != item["title"].strip().lower()) else "headline_only"
        results.append(
            RawCandidate(
                source_id=f"rss:{source_cfg['id']}:{item['id']}",
                title=item["title"],
                url=item_url,
                published_date=item["published_date"],
                agency=agency,
                jurisdiction=source_cfg.get("jurisdiction", "US" if is_secondary else "Federal (US)"),
                raw_text=desc or item["title"],
                source_name=source_cfg.get("sourceName", source_cfg["id"]),
                hint_sector=source_cfg.get("hintSector", "power"),
                document_type=doc_type,
                is_secondary_news=is_secondary,
                evidence_depth=ev_depth,
                region=source_cfg.get("region", "US"),
            )
        )
    return results


def collect_rss(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    xml_text = http_get_text(source_cfg["url"])
    return parse_rss_candidates(xml_text, source_cfg, since_days=since_days)


def collect_ferc_news(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    html = http_get_text(source_cfg["url"])
    all_items = parse_ferc_news_html(html, base_url=source_cfg.get("baseUrl", "https://www.ferc.gov"))
    return [item for item in all_items if _is_recent(item.published_date, since_days)]


def collect_html_list(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    html = http_get_text(source_cfg["url"])
    all_items = parse_scoped_html_list(html, source_cfg)
    return [item for item in all_items if _is_recent(item.published_date, since_days)]


def parse_cftc_dcm_products_html(html: str, base_url: str = "https://www.cftc.gov") -> list[RawCandidate]:
    """Parse CFTC Trading Organization Products <tbody><tr> table rows into dated Exchange Filing candidates."""
    tbody_match = re.search(r"<tbody[^>]*>(.*?)</tbody>", html, re.IGNORECASE | re.DOTALL)
    body = tbody_match.group(1) if tbody_match else html
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", body, re.IGNORECASE | re.DOTALL)

    results: list[RawCandidate] = []
    seen_urls: set[str] = set()
    for row in rows:
        cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.IGNORECASE | re.DOTALL)
        if len(cells) < 5:
            continue
        exchange = strip_html(cells[0])
        product = strip_html(cells[1])
        contract_type = strip_html(cells[2])
        status = strip_html(cells[3])
        pub_date = normalize_date(strip_html(cells[4]))
        category = " / ".join(p for p in (strip_html(cells[5]) if len(cells) > 5 else "", strip_html(cells[6]) if len(cells) > 6 else "") if p)
        if not product or not pub_date:
            continue

        href_match = re.search(r'href=["\']([^"\']*TradingOrganizationProducts/\d+[^"\']*)["\']', row, re.IGNORECASE)
        if not href_match:
            continue
        full_url = urllib.parse.urljoin(base_url, href_match.group(1).strip())
        if not full_url.startswith("https://") or full_url in seen_urls:
            continue
        seen_urls.add(full_url)

        title = f"{exchange} {status} {contract_type}: {product}".strip()
        raw_text = f"Exchange: {exchange}. Product: {product}. Type: {contract_type}. Status: {status}. Category: {category}. Filing date: {pub_date}."
        results.append(
            RawCandidate(
                source_id=f"cftc-dcm:{full_url}",
                title=title[:220],
                url=full_url,
                published_date=pub_date,
                agency="CFTC",
                jurisdiction="Federal (US)",
                raw_text=raw_text,
                source_name="CFTC DCM Product Filings",
                hint_sector="compute",
                document_type="Exchange Filing",
            )
        )
    if html.strip() and not results:
        raise EmptyParseError("empty_parse: non-empty CFTC DCM products HTML yielded 0 rows")
    return results


def collect_cftc_dcm_products(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    html = http_get_text(source_cfg["url"])
    all_items = parse_cftc_dcm_products_html(html, base_url=source_cfg.get("baseUrl", "https://www.cftc.gov"))
    return [item for item in all_items if _is_recent(item.published_date, since_days)]


def parse_cftc_dcm_rules_html(html: str, base_url: str = "https://www.cftc.gov") -> list[RawCandidate]:
    """Parse CFTC Trading Organization Rules <tbody><tr> table rows into dated Exchange Filing candidates."""
    tbody_match = re.search(r"<tbody[^>]*>(.*?)</tbody>", html, re.IGNORECASE | re.DOTALL)
    body = tbody_match.group(1) if tbody_match else html
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", body, re.IGNORECASE | re.DOTALL)

    results: list[RawCandidate] = []
    seen_urls: set[str] = set()
    for row in rows:
        cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.IGNORECASE | re.DOTALL)
        if len(cells) < 5:
            continue
        exchange = strip_html(cells[0])
        rule_desc = strip_html(cells[1])
        submitted_date = normalize_date(strip_html(cells[2]))
        status = strip_html(cells[3])
        effective_date = normalize_date(strip_html(cells[4]))
        pub_date = submitted_date or effective_date
        if not rule_desc or not pub_date:
            continue

        href_match = re.search(r'href=["\']([^"\']*TradingOrganizationRules/\d+[^"\']*)["\']', row, re.IGNORECASE)
        if not href_match:
            continue
        full_url = urllib.parse.urljoin(base_url, href_match.group(1).strip())
        if not full_url.startswith("https://") or full_url in seen_urls:
            continue
        seen_urls.add(full_url)

        title = f"{exchange} {status} Rule Filing: {rule_desc}".strip()
        raw_parts = [
            f"Exchange: {exchange}." if exchange else "",
            f"Rule filing: {rule_desc}.",
            f"Status: {status}." if status else "",
            f"Submitted: {submitted_date}." if submitted_date else "",
            f"Effective: {effective_date}." if effective_date else "",
        ]
        results.append(
            RawCandidate(
                source_id=f"cftc-dcm-rule:{full_url}",
                title=title[:220],
                url=full_url,
                published_date=pub_date,
                agency="CFTC",
                jurisdiction="Federal (US)",
                raw_text=" ".join(p for p in raw_parts if p),
                source_name="CFTC DCM Rule Filings",
                hint_sector="compute",
                document_type="Exchange Filing",
            )
        )
    if html.strip() and not results:
        raise EmptyParseError("empty_parse: non-empty CFTC DCM rules HTML yielded 0 rows")
    return results


def collect_cftc_dcm_rules(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    html = http_get_text(source_cfg["url"])
    all_items = parse_cftc_dcm_rules_html(html, base_url=source_cfg.get("baseUrl", "https://www.cftc.gov"))
    return [item for item in all_items if _is_recent(item.published_date, since_days)]


def parse_ercot_news_html(html: str, base_url: str = "https://www.ercot.com") -> list[RawCandidate]:
    """Parse ERCOT /news/releases HTML where slugs encode MMDDYYYY dates (/news/release/12102026-...)."""
    results: list[RawCandidate] = []
    seen_urls: set[str] = set()
    for m in re.finditer(
        r'<a[^>]+href=["\'](/news/release/(\d{2})(\d{2})(20\d{2})-[^"\']+)["\'][^>]*>(.*?)</a>',
        html,
        re.IGNORECASE | re.DOTALL,
    ):
        rel_href, mm, dd, yyyy, raw_label = m.groups()
        title = strip_html(raw_label)
        if len(title) < 10:
            continue
        pub_date = normalize_date(f"{yyyy}-{mm}-{dd}")
        if not pub_date:
            continue
        full_url = urllib.parse.urljoin(base_url, rel_href.strip())
        if full_url in seen_urls:
            continue
        seen_urls.add(full_url)
        results.append(
            RawCandidate(
                source_id=f"ercot-news:{full_url}",
                title=title,
                url=full_url,
                published_date=pub_date,
                agency="ERCOT",
                jurisdiction="Texas / ERCOT",
                raw_text=title,
                source_name="ERCOT News Releases",
                hint_sector="power",
                document_type="Press Release",
                evidence_depth="headline_only",
            )
        )
    if html.strip() and not results:
        raise EmptyParseError("empty_parse: non-empty ERCOT news HTML yielded 0 releases")
    return results


def collect_ercot_news(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    html = http_get_text(source_cfg["url"])
    all_items = parse_ercot_news_html(html, base_url=source_cfg.get("baseUrl", "https://www.ercot.com"))
    return [item for item in all_items if _is_recent(item.published_date, since_days)]


def parse_puct_news_html(html: str, base_url: str = "https://www.puc.texas.gov") -> list[RawCandidate]:
    """Parse PUCT news releases (<p><a href="...pdf">Title</a><br /><span>Month DD, YYYY | Austin, Texas</span></p>)."""
    results: list[RawCandidate] = []
    seen_urls: set[str] = set()
    for m in re.finditer(r"<p[^>]*>(.*?)</p>", html, re.IGNORECASE | re.DOTALL):
        block = m.group(1)
        a_match = re.search(r'<a[^>]+href=["\']([^"\']+\.pdf)\s*["\'][^>]*>(.*?)</a>', block, re.IGNORECASE | re.DOTALL)
        if not a_match:
            continue
        href, raw_title = a_match.groups()
        title = strip_html(raw_title)
        if len(title) < 10:
            continue
        pub_date = extract_published_date(strip_html(block))
        if not pub_date:
            continue
        full_url = urllib.parse.urljoin(base_url, href.strip())
        if not full_url.startswith("https://") or full_url in seen_urls:
            continue
        seen_urls.add(full_url)
        results.append(
            RawCandidate(
                source_id=f"puct-news:{full_url}",
                title=title,
                url=full_url,
                published_date=pub_date,
                agency="PUCT",
                jurisdiction="Texas / ERCOT",
                raw_text=strip_html(block)[:800],
                source_name="PUCT News Releases",
                hint_sector="power",
                document_type="Press Release",
            )
        )
    if html.strip() and not results:
        raise EmptyParseError("empty_parse: non-empty PUCT news HTML yielded 0 releases")
    return results


def collect_puct_news(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    html = http_get_text(source_cfg["url"])
    all_items = parse_puct_news_html(html, base_url=source_cfg.get("baseUrl", "https://www.puc.texas.gov"))
    return [item for item in all_items if _is_recent(item.published_date, since_days)]


def collect_ferc_fr_docket_search(source_cfg: dict[str, Any], since_days: int = 7) -> list[RawCandidate]:
    """Federal Register docket search for watched FERC dockets (R1-3 honest naming)."""
    dockets = source_cfg.get("watchedDockets") or []
    if not dockets:
        return []
    since_date = (datetime.now(timezone.utc) - timedelta(days=since_days)).strftime("%Y-%m-%d")
    term = " | ".join(f'"{d}"' for d in dockets)
    params = [
        ("conditions[agencies][]", "federal-energy-regulatory-commission"),
        ("conditions[publication_date][gte]", since_date),
        ("conditions[term]", term),
        ("per_page", "50"),
        ("order", "newest"),
        ("fields[]", "document_number"),
        ("fields[]", "title"),
        ("fields[]", "abstract"),
        ("fields[]", "action"),
        ("fields[]", "dates"),
        ("fields[]", "type"),
        ("fields[]", "publication_date"),
        ("fields[]", "comments_close_on"),
        ("fields[]", "html_url"),
        ("fields[]", "body_html_url"),
        ("fields[]", "docket_ids"),
    ]
    url = f"{FR_BASE_URL}?{urllib.parse.urlencode(params)}"
    payload = http_get_json(url)
    return parse_federal_register_payload(
        payload,
        agency="FERC",
        jurisdiction="Federal (US)",
        hint_sector="power",
        body_fetcher=http_get_text,
        combined_match_terms=list(dockets) + list(DEFAULT_COMBINED_NOTICE_TERMS),
    )


def collect_news_monitor(source_cfg: dict[str, Any], since_days: int = 7) -> tuple[list[RawCandidate], list[str]]:
    """Secondary news search (labelled News Coverage, agency=Other unless link domain is an agency domain)."""
    schema = load_schema()
    all_results: list[RawCandidate] = []
    query_errors: list[str] = []
    when_clause = f"when:{max(1, min(since_days, 30))}d"

    for q_cfg in source_cfg.get("queries", []):
        encoded_q = urllib.parse.quote_plus(f"{q_cfg['query']} {when_clause}")
        q_region = q_cfg.get("region", "US")
        if q_region == "UK":
            feed_url = f"https://news.google.com/rss/search?q={encoded_q}&hl=en-GB&gl=GB&ceid=GB:en"
        elif q_region == "CA":
            feed_url = f"https://news.google.com/rss/search?q={encoded_q}&hl=en-CA&gl=CA&ceid=CA:en"
        elif q_region == "EU":
            feed_url = f"https://news.google.com/rss/search?q={encoded_q}&hl=en-IE&gl=IE&ceid=IE:en"
        elif q_region == "AU":
            feed_url = f"https://news.google.com/rss/search?q={encoded_q}&hl=en-AU&gl=AU&ceid=AU:en"
        elif q_region == "APAC":
            feed_url = f"https://news.google.com/rss/search?q={encoded_q}&hl=en-SG&gl=SG&ceid=SG:en"
        else:
            feed_url = f"https://news.google.com/rss/search?q={encoded_q}&hl=en-US&gl=US&ceid=US:en"
        try:
            xml_text = http_get_text(feed_url)
            entries = parse_rss_or_atom(xml_text)
        except Exception as exc:
            query_errors.append(f"{q_cfg['id']}: {exc}")
            continue

        for item in entries[:15]:
            if not item["published_date"]:
                continue
            resolved_agency = resolve_agency_from_url(item["url"], schema)
            desc = (item.get("description") or "").strip()
            ev_depth = "rss_excerpt" if (len(desc) >= 80 and desc.lower() != item["title"].strip().lower()) else "headline_only"
            all_results.append(
                RawCandidate(
                    source_id=f"news:{q_cfg['id']}:{item['id']}",
                    title=item["title"],
                    url=item["url"],
                    published_date=item["published_date"],
                    agency=resolved_agency,
                    jurisdiction=q_cfg.get("jurisdiction", "US"),
                    raw_text=desc or item["title"],
                    source_name="News (secondary)",
                    hint_sector=q_cfg.get("hintSector", "power"),
                    document_type="News Coverage",
                    is_secondary_news=True,
                    evidence_depth=ev_depth,
                    region=q_region,
                )
            )
    return all_results, query_errors
