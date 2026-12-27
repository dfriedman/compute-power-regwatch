"""Official U.S. Energy Information Administration (EIA) Open Data API v2 collector.

Auto-activates when EIA_API_KEY is set in the environment; raises CollectorSkipped otherwise.
Monitors Form EIA-860M monthly planned utility-scale generation and battery storage additions
so large-load demand forecasts can be cross-checked against scheduled capacity builds.
"""

from __future__ import annotations

import os
import re
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any

from . import RawCandidate, http_get_json, normalize_date
from .regulations_gov import CollectorSkipped

BASE_URL = "https://api.eia.gov/v2/electricity/operating-generator-capacity/data/"
EIA_860M_URL = "https://www.eia.gov/electricity/data/eia860m/"
_API_KEY_RE = re.compile(r"(api_key=)[^&\s]+", re.IGNORECASE)


def parse_eia_860m_payload(
    payload: dict[str, Any],
    since_date: str,
    min_capacity_mw: float = 100.0,
    source_name: str = "EIA Form 860M (API v2)",
) -> list[RawCandidate]:
    """Summarize large planned generation/storage additions (>= min_capacity_mw) from EIA API v2."""
    response = (payload or {}).get("response") or {}
    rows = response.get("data") or []
    if not isinstance(rows, list):
        return []

    by_period_state: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        period = str(row.get("period") or "").strip()
        if not period:
            continue
        pub_date = normalize_date(f"{period}-01" if len(period) == 7 else period)
        if not pub_date or (since_date and pub_date < since_date):
            continue
        try:
            mw = float(row.get("nameplate-capacity-mw") or 0)
        except (TypeError, ValueError):
            continue
        if mw < min_capacity_mw:
            continue
        op_ym = str(row.get("operating-year-month") or "").strip()
        if op_ym and len(op_ym) >= 7 and op_ym[:7] < period[:7]:
            continue
        state_id = str(row.get("stateid") or row.get("stateName") or "US").strip().upper()
        by_period_state.setdefault((pub_date, state_id), []).append(row)

    candidates: list[RawCandidate] = []
    for (pub_date, state_id), group in sorted(by_period_state.items(), reverse=True):
        total_mw = sum(float(r.get("nameplate-capacity-mw") or 0) for r in group)
        sample_plants = []
        for r in sorted(group, key=lambda x: float(x.get("nameplate-capacity-mw") or 0), reverse=True)[:4]:
            pname = str(r.get("plantName") or r.get("entityName") or "Unit").strip()
            tech = str(r.get("technology") or r.get("energy-source-desc") or "").strip()
            pmw = float(r.get("nameplate-capacity-mw") or 0)
            sample_plants.append(f"{pname} ({pmw:.0f} MW {tech})".strip())
        period_ym = pub_date[:7]
        unit_lbl = "unit" if len(group) == 1 else "units"
        title = (
            f"EIA Form 860M ({period_ym}): {state_id} added {len(group)} large-scale "
            f"newly commissioned generation/storage {unit_lbl} totaling {total_mw:,.0f} MW"
        )
        raw_text = (
            f"EIA Form 860M newly commissioned utility-scale capacity additions in {state_id} for period {period_ym}: "
            f"{len(group)} {unit_lbl} >= {min_capacity_mw:.0f} MW totaling {total_mw:,.1f} MW nameplate capacity "
            f"supporting regional resource adequacy and large-load power supply. "
            f"Top units: {'; '.join(sample_plants)}."
        )
        candidates.append(
            RawCandidate(
                source_id=f"eia-860m:{period_ym}:{state_id}",
                title=title[:240],
                url=f"{EIA_860M_URL}?period={period_ym}&state={state_id}",
                published_date=pub_date,
                agency="EIA",
                jurisdiction=f"US ({state_id})",
                raw_text=raw_text,
                source_name=source_name,
                hint_sector="power",
                document_type="Agency Notice",
                document_id=f"EIA-860M-{period_ym}-{state_id}",
                evidence_depth="extracted_passage",
                region="US",
                extra={"state": state_id, "period": period_ym, "total_mw": round(total_mw, 1), "unit_count": len(group)},
            )
        )
    return candidates


def collect(source_cfg: dict[str, Any], since_days: int = 35) -> list[RawCandidate]:
    """Poll EIA API v2 Form 860M planned capacity when EIA_API_KEY is configured."""
    api_key = os.environ.get("EIA_API_KEY", "").strip()
    if not api_key:
        raise CollectorSkipped("skipped (no API key)")

    lookback = max(since_days, int(source_cfg.get("minLookbackDays", 75)))
    since_dt = datetime.now(timezone.utc) - timedelta(days=lookback)
    since_date = since_dt.strftime("%Y-%m-%d")
    start_period = since_dt.strftime("%Y-%m")
    states = source_cfg.get("states") or [
        "TX", "VA", "OH", "GA", "PA", "IN", "LA", "CA", "AZ", "OR", "WI",
        "NV", "MS", "WA", "NC", "ND", "IL", "IA", "NY", "UT", "SC",
    ]

    params: list[tuple[str, str]] = [
        ("api_key", api_key),
        ("frequency", "monthly"),
        ("data[0]", "nameplate-capacity-mw"),
        ("data[1]", "operating-year-month"),
        ("facets[status][]", "OP"),
        ("start", start_period),
        ("sort[0][column]", "period"),
        ("sort[0][direction]", "desc"),
        ("sort[1][column]", "operating-year-month"),
        ("sort[1][direction]", "desc"),
        ("length", str(int(source_cfg.get("maxRows", 500)))),
    ]
    for st in states:
        params.append(("facets[stateid][]", str(st).upper()))

    url = f"{BASE_URL}?{urllib.parse.urlencode(params)}"
    try:
        payload = http_get_json(url, timeout=25)
    except Exception as exc:
        redacted = _API_KEY_RE.sub(r"\1REDACTED", str(exc))
        raise RuntimeError(redacted) from None
    return parse_eia_860m_payload(
        payload=payload,
        since_date=since_date,
        min_capacity_mw=float(source_cfg.get("minCapacityMw", 100.0)),
        source_name=str(source_cfg.get("sourceName") or "EIA Form 860M (API v2)"),
    )
