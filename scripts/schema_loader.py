"""Shared loader for data/schema.json, URL checks, primary-domain checks, and date grounding."""

from __future__ import annotations

import json
import re
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_SCHEMA_PATH = ROOT_DIR / "data" / "schema.json"

MONTH_NAMES = [
    ("January", "Jan"),
    ("February", "Feb"),
    ("March", "Mar"),
    ("April", "Apr"),
    ("May", "May"),
    ("June", "Jun"),
    ("July", "Jul"),
    ("August", "Aug"),
    ("September", "Sep", "Sept"),
    ("October", "Oct"),
    ("November", "Nov"),
    ("December", "Dec"),
]


def load_schema(schema_path: Path | None = None) -> dict[str, Any]:
    path = schema_path or DEFAULT_SCHEMA_PATH
    return json.loads(path.read_text(encoding="utf-8"))


def is_valid_iso_date(value: Any) -> bool:
    if not isinstance(value, str) or not re.match(r"^\d{4}-\d{2}-\d{2}$", value):
        return False
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except ValueError:
        return False


def is_after_tomorrow(iso_date: str) -> bool:
    if not is_valid_iso_date(iso_date):
        return False
    tomorrow = (datetime.now(timezone.utc) + timedelta(days=1)).strftime("%Y-%m-%d")
    return iso_date > tomorrow


def is_valid_https_url(value: Any) -> bool:
    if not isinstance(value, str) or not value:
        return False
    if re.search(r'[\s"<>`]', value):
        return False
    parsed = urllib.parse.urlparse(value)
    return parsed.scheme == "https" and bool(parsed.netloc) and "." in parsed.netloc


def is_primary_domain(url: str, schema: dict[str, Any] | None = None) -> bool:
    if not is_valid_https_url(url):
        return False
    cfg = schema or load_schema()
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    for dom in cfg.get("primaryDomains", []):
        dom_l = dom.lower()
        if host == dom_l or host.endswith(f".{dom_l}"):
            return True
    return False


def is_landing_page_url(url: str, schema: dict[str, Any] | None = None) -> bool:
    if not isinstance(url, str) or not url:
        return False
    parsed = urllib.parse.urlparse(url)
    path = parsed.path or ""
    if path in ("", "/"):
        return True
    cfg = schema or load_schema()
    for pat in cfg.get("landingPagePatterns", []):
        if re.search(pat, url, re.IGNORECASE) or re.search(pat, path, re.IGNORECASE):
            return True
    return False


def resolve_agency_from_url(url: str, schema: dict[str, Any] | None = None) -> str:
    """Return regulator agency name ONLY if the URL's domain belongs to that agency; else 'Other'."""
    cfg = schema or load_schema()
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    if not host:
        return "Other"
    for agency, domains in (cfg.get("agencyDomains") or {}).items():
        for dom in domains:
            dom_l = dom.lower()
            if host == dom_l or host.endswith(f".{dom_l}"):
                return agency
    return "Other"


def date_appears_in_text(iso_date: str, text: str) -> bool:
    """Return True if iso_date appears literally in text in any common US/ISO date format."""
    if not is_valid_iso_date(iso_date) or not text:
        return False
    dt = datetime.strptime(iso_date, "%Y-%m-%d")
    y, m, d = dt.year, dt.month, dt.day
    variants = [
        f"{y:04d}-{m:02d}-{d:02d}",
        f"{m}/{d}/{y}",
        f"{m:02d}/{d:02d}/{y}",
        f"{m}-{d}-{y}",
        f"{m:02d}-{d:02d}-{y}",
    ]
    for m_tok in MONTH_NAMES[m - 1]:
        variants.extend(
            [
                f"{m_tok} {d}, {y}",
                f"{m_tok}. {d}, {y}",
                f"{m_tok} {d:02d}, {y}",
                f"{m_tok}. {d:02d}, {y}",
                f"{d} {m_tok} {y}",
                f"{d:02d} {m_tok} {y}",
            ]
        )
    low_text = re.sub(r"\s+", " ", text).lower()
    for v in variants:
        if re.search(r"(?<![a-z0-9])" + re.escape(v.lower()) + r"(?![a-z0-9])", low_text):
            return True
    return False
