"""Official SEC EDGAR Full-Text Search (EFTS) collector for Data-Center ABS-15G securitization filings."""

from __future__ import annotations

import json
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from typing import Any

from . import RawCandidate, normalize_date
from .sec_edgar import SEC_USER_AGENT

EFTS_URL = "https://efts.sec.gov/LATEST/search-index"


def _efts_get_json(url: str, timeout: int = 20) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": SEC_USER_AGENT,
            "Accept": "application/json",
            "Accept-Encoding": "identity",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def parse_sec_abs15g_payload(
    payload: dict[str, Any],
    since_date: str,
    source_name: str = "SEC EDGAR ABS-15G (EFTS)",
) -> list[RawCandidate]:
    """Parse SEC EDGAR EFTS search-index hits for Form ABS-15G data-center securitizations."""
    hits = ((payload or {}).get("hits") or {}).get("hits") or []
    results: list[RawCandidate] = []
    seen_adsh: set[str] = set()

    for hit in hits:
        if not isinstance(hit, dict):
            continue
        src = hit.get("_source") or {}
        adsh = str(src.get("adsh") or "").strip()
        if not adsh or adsh in seen_adsh:
            continue

        pub_date = normalize_date(str(src.get("file_date") or ""))
        if not pub_date or (since_date and pub_date < since_date):
            continue

        ciks = src.get("ciks") or []
        cik_raw = str(ciks[0] if ciks else "").strip()
        cik_digits = "".join(ch for ch in cik_raw if ch.isdigit())
        if not cik_digits:
            continue
        cik_int = int(cik_digits)
        adsh_nodash = adsh.replace("-", "")

        hit_id = str(hit.get("_id") or "")
        doc_name = hit_id.split(":", 1)[1].strip() if ":" in hit_id else ""
        if doc_name:
            url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{adsh_nodash}/{doc_name}"
        else:
            url = f"https://www.sec.gov/Archives/edgar/data/{cik_int}/{adsh_nodash}/{adsh}-index.htm"

        display_names = src.get("display_names") or []
        issuer = str(display_names[0] if display_names else f"CIK {cik_digits}").strip()
        form = str(src.get("form") or "ABS-15G").strip()
        file_type = str(src.get("file_type") or "").strip()
        locations = ", ".join(str(x) for x in (src.get("biz_locations") or []) if x)
        items = ", ".join(str(x) for x in (src.get("items") or []) if x)

        seen_adsh.add(adsh)
        title = f"{issuer} SEC Form {form} — Data-Center Asset-Backed Securitization Filing"
        raw_parts = [
            f"Issuer: {issuer}.",
            f"Form: {form}" + (f" ({file_type})" if file_type else "") + ".",
            f"Items: {items}." if items else "",
            f"Location: {locations}." if locations else "",
            f"Filing date: {pub_date}. Accession: {adsh}.",
            "Data-center asset-backed securities (ABS-15G) due-diligence or securitization disclosure on SEC EDGAR.",
        ]
        results.append(
            RawCandidate(
                source_id=f"sec-abs15g:{adsh}",
                title=title[:240],
                url=url,
                published_date=pub_date,
                agency="SEC",
                jurisdiction="Federal (US)",
                raw_text=" ".join(p for p in raw_parts if p),
                source_name=source_name,
                hint_sector="compute",
                document_type="Notice",
                docket_hint=f"ABS-15G {adsh}",
                document_id=adsh,
                evidence_depth="extracted_passage",
                region="US",
                extra={"cik": cik_digits.zfill(10), "form": form, "adsh": adsh},
            )
        )
    return results


def collect(source_cfg: dict[str, Any], since_days: int = 14) -> list[RawCandidate]:
    """Poll SEC EDGAR EFTS API for recent Data-Center ABS-15G securitization filings."""
    now = datetime.now(timezone.utc)
    lookback = max(since_days, int(source_cfg.get("minLookbackDays", 14)))
    start_dt = (now - timedelta(days=lookback)).strftime("%Y-%m-%d")
    end_dt = now.strftime("%Y-%m-%d")
    query = str(source_cfg.get("query") or '"data center" OR "data centre" OR "hyperscale"')

    params = urllib.parse.urlencode(
        {
            "q": query,
            "forms": "ABS-15G",
            "dateRange": "custom",
            "startdt": start_dt,
            "enddt": end_dt,
        }
    )
    payload = _efts_get_json(f"{EFTS_URL}?{params}", timeout=20)
    return parse_sec_abs15g_payload(
        payload=payload,
        since_date=start_dt,
        source_name=str(source_cfg.get("sourceName") or "SEC EDGAR ABS-15G (EFTS)"),
    )
