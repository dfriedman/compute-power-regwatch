"""Official SEC EDGAR Submissions API collector for AI-infrastructure credit & financing filings."""

from __future__ import annotations

import html
import json
import re
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

from . import RawCandidate, normalize_date

SEC_USER_AGENT = "ComputePowerRegWatch/2.0 (dave@davefriedman.co)"

FINANCING_TRIGGER_TERMS: tuple[str, ...] = (
    "credit agreement",
    "credit facility",
    "delayed draw",
    "term loan",
    "senior secured notes",
    "senior notes",
    "convertible senior notes",
    "exchangeable senior notes",
    "indenture",
    "lease agreement",
    "credit support agreement",
    "colocation",
    "data center",
    "gpu infrastructure",
    "letter of credit",
)


def _sec_get(url: str, timeout: int = 20, max_bytes: int | None = None) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": SEC_USER_AGENT,
            "Accept-Encoding": "identity",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read(max_bytes) if max_bytes else resp.read()
    return raw.decode("utf-8", errors="replace")


def _strip_edgar_html(raw_html: str) -> str:
    cleaned = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw_html, flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    return re.sub(r"\s+", " ", html.unescape(cleaned)).strip()


def parse_sec_submissions_payload(
    payload: dict[str, Any],
    issuer: dict[str, Any],
    since_date: str,
    doc_fetcher: Any = None,
    max_per_issuer: int = 3,
    hint_sector: str = "compute",
    trigger_terms: tuple[str, ...] | list[str] | None = None,
    title_suffix: str = "Financing / Material Agreement",
    include_quarterly_annual: bool = False,
) -> list[RawCandidate]:
    """Parse a single issuer's SEC EDGAR submissions JSON into grounded RawCandidate items."""
    ticker = str(issuer.get("ticker") or "").upper()
    cik_str = str(issuer.get("cik") or "").zfill(10)
    cik_int = int(cik_str) if cik_str.isdigit() else 0
    company_name = str(issuer.get("name") or payload.get("name") or ticker)
    if not cik_int:
        return []

    active_triggers = tuple(str(t).lower() for t in (trigger_terms or FINANCING_TRIGGER_TERMS) if str(t).strip())

    recent = (payload.get("filings") or {}).get("recent") or {}
    forms = recent.get("form") or []
    dates = recent.get("filingDate") or []
    accessions = recent.get("accessionNumber") or []
    primary_docs = recent.get("primaryDocument") or []
    items_list = recent.get("items") or []

    results: list[RawCandidate] = []
    for idx in range(min(len(forms), len(dates), len(accessions), len(primary_docs))):
        pub_date = normalize_date(str(dates[idx]))
        if not pub_date or (since_date and pub_date < since_date):
            continue

        form = str(forms[idx] or "").strip().upper()
        primary_doc = str(primary_docs[idx] or "").strip()
        if not primary_doc or "filingfees" in primary_doc.lower():
            continue

        raw_items = items_list[idx] if idx < len(items_list) else []
        if isinstance(raw_items, list):
            item_tokens = [str(x).strip() for x in raw_items if str(x).strip()]
        else:
            item_tokens = [s.strip() for s in str(raw_items or "").split(",") if s.strip()]

        is_material_8k = form in ("8-K", "8-K/A") and any(it in ("1.01", "2.03") for it in item_tokens)
        is_foreign_or_debt = form in ("6-K", "424B2", "424B5")
        is_periodic = include_quarterly_annual and form in ("10-Q", "10-K")
        if not (is_material_8k or is_foreign_or_debt or is_periodic):
            continue

        acc_num = str(accessions[idx] or "").strip()
        acc_nodash = acc_num.replace("-", "")
        doc_url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{acc_nodash}/{primary_doc}"

        snippet = ""
        if callable(doc_fetcher):
            try:
                raw_html = doc_fetcher(doc_url)
                plain = _strip_edgar_html(raw_html)
                low = plain.lower()
                if not any(term in low for term in active_triggers):
                    continue
                m = re.search(
                    r"(Item\s+1\.01|Item\s+2\.03|Senior\s+Secured|Convertible\s+Senior|First\s+Mortgage|Power\s+Purchase|Credit\s+Agreement|Facility\s+Agreement|Lease\s+Agreement|Data\s+Center)",
                    plain,
                    re.IGNORECASE,
                )
                start = max(0, m.start() - 60) if m else 0
                snippet = plain[start : start + 1400]
            except Exception:
                continue
        else:
            snippet = f"SEC Form {form} ({', '.join(item_tokens) or 'Filing'}) filed by {company_name} ({ticker}), accession {acc_num}."

        items_suffix = f" (Items {', '.join(item_tokens)})" if item_tokens else ""
        title = f"{company_name} ({ticker}) SEC Form {form}{items_suffix} — {title_suffix}"
        results.append(
            RawCandidate(
                source_id=f"sec:{cik_str}:{acc_num}",
                title=title[:240],
                url=doc_url,
                published_date=pub_date,
                agency="SEC",
                jurisdiction="Federal (US)",
                raw_text=snippet,
                source_name=f"SEC EDGAR ({form})",
                hint_sector=hint_sector,
                document_type="Notice",
                docket_hint=f"{ticker} {form} {acc_num}",
                document_id=acc_num,
                evidence_depth="extracted_passage",
                region="US",
                extra={"ticker": ticker, "cik": cik_str, "form": form, "items": item_tokens},
            )
        )
        if len(results) >= max_per_issuer:
            break
    return results


def collect(source_cfg: dict[str, Any], since_days: int = 7) -> tuple[list[RawCandidate], list[str]]:
    """Poll SEC EDGAR submissions JSON for configured AI-infrastructure or power-utility issuers."""
    since_date = (datetime.now(timezone.utc) - timedelta(days=since_days)).strftime("%Y-%m-%d")
    issuers = source_cfg.get("issuers") or []
    hint_sector = str(source_cfg.get("hintSector") or "compute")
    trigger_terms = source_cfg.get("triggerTerms") or FINANCING_TRIGGER_TERMS
    title_suffix = str(source_cfg.get("titleSuffix") or "Financing / Material Agreement")
    include_periodic = bool(source_cfg.get("includeQuarterlyAnnual", False))
    all_candidates: list[RawCandidate] = []
    warnings: list[str] = []

    def _fetch_doc(url: str) -> str:
        time.sleep(0.14)
        # Multi-MB 10-Q/10-K iXBRL filings place lease & purchase-obligation footnotes well past 160 KB
        limit = 3_000_000 if include_periodic else 160_000
        return _sec_get(url, timeout=22 if include_periodic else 18, max_bytes=limit)

    for issuer in issuers:
        cik_str = str(issuer.get("cik") or "").zfill(10)
        ticker = str(issuer.get("ticker") or cik_str)
        sub_url = f"https://data.sec.gov/submissions/CIK{cik_str}.json"
        try:
            payload = json.loads(_sec_get(sub_url, timeout=20))
            found = parse_sec_submissions_payload(
                payload=payload,
                issuer=issuer,
                since_date=since_date,
                doc_fetcher=_fetch_doc,
                max_per_issuer=int(source_cfg.get("maxPerIssuer", 2)),
                hint_sector=hint_sector,
                trigger_terms=trigger_terms,
                title_suffix=title_suffix,
                include_quarterly_annual=include_periodic,
            )
            all_candidates.extend(found)
        except Exception as exc:
            warnings.append(f"{ticker} ({cik_str}): {exc}")
        time.sleep(0.14)

    return all_candidates, warnings
