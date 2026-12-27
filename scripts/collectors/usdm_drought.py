"""Official U.S. Drought Monitor (USDM) REST API collector for water-constrained data-center hubs.

Tracks weekly state-level Severe-to-Exceptional drought area (D2 + D3 + D4 %) across
key US data-center cooling corridors (AZ, NV, TX, VA, CA) and emits a grounded candidate
when severe drought crosses the configured threshold.
"""

from __future__ import annotations

import csv
import io
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any

from . import RawCandidate, http_get_text, normalize_date

USDM_API_URL = "https://usdmdataservices.unl.edu/api/StateStatistics/GetDroughtSeverityStatisticsByAreaPercent"
USDM_STATE_PORTAL = "https://droughtmonitor.unl.edu/CurrentMap/StateDroughtMonitor.aspx"

# State FIPS codes -> (abbr, full name)
DEFAULT_HUB_STATES: list[dict[str, str]] = [
    {"fips": "04", "abbr": "AZ", "name": "Arizona"},
    {"fips": "32", "abbr": "NV", "name": "Nevada"},
    {"fips": "48", "abbr": "TX", "name": "Texas"},
    {"fips": "51", "abbr": "VA", "name": "Virginia"},
    {"fips": "06", "abbr": "CA", "name": "California"},
]


def parse_usdm_state_csv(
    csv_text: str,
    state_name: str,
    since_date: str,
    min_d2_plus_pct: float = 35.0,
    source_name: str = "U.S. Drought Monitor API",
) -> list[RawCandidate]:
    """Parse USDM CSV response and emit a candidate if the latest weekly print exceeds D2+ threshold."""
    if not csv_text or "MapDate" not in csv_text:
        return []
    reader = csv.DictReader(io.StringIO(csv_text.strip()))
    rows = list(reader)
    if not rows:
        return []

    latest = rows[0]
    abbr = str(latest.get("StateAbbreviation") or "").strip().upper()
    valid_start = normalize_date(str(latest.get("ValidStart") or ""))
    if not valid_start:
        md = str(latest.get("MapDate") or "").strip()
        if len(md) == 8 and md.isdigit():
            valid_start = f"{md[:4]}-{md[4:6]}-{md[6:8]}"
    if not valid_start or (since_date and valid_start < since_date):
        return []

    try:
        # USDM statisticsType=1 is cumulative (D2 includes D3 and D4)
        d2_plus = float(latest.get("D2") or 0)
        d3_plus = float(latest.get("D3") or 0)
        d4 = float(latest.get("D4") or 0)
    except (TypeError, ValueError):
        return []

    if d2_plus < min_d2_plus_pct:
        return []

    title = (
        f"US Drought Monitor ({state_name}): {d2_plus:.1f}% Severe+ drought (D2–D4) "
        f"signals water/cooling siting constraint"
    )
    raw_text = (
        f"U.S. Drought Monitor weekly release for {state_name} ({abbr}) effective {valid_start}: "
        f"{d2_plus:.2f}% of state area in Severe or worse drought (D2–D4), "
        f"{d3_plus:.2f}% in Extreme+ drought (D3–D4), and {d4:.2f}% in Exceptional drought (D4). "
        f"Elevated drought increases municipal water-permitting and evaporative-cooling friction for large data center campuses."
    )
    return [
        RawCandidate(
            source_id=f"usdm:{abbr}:{valid_start}",
            title=title[:240],
            url=f"{USDM_STATE_PORTAL}?{abbr}",
            published_date=valid_start,
            agency="USDM",
            jurisdiction=f"US ({state_name})",
            raw_text=raw_text,
            source_name=source_name,
            hint_sector="power",
            document_type="Agency Notice",
            docket_hint=f"USDM-{abbr}-{valid_start}",
            document_id=f"USDM-{abbr}-{valid_start}",
            evidence_depth="extracted_passage",
            region="US",
            extra={"state": abbr, "d2_plus_pct": d2_plus, "d3_plus_pct": d3_plus, "d4_pct": d4},
        )
    ]


def collect(source_cfg: dict[str, Any], since_days: int = 14) -> tuple[list[RawCandidate], list[str]]:
    """Poll official USDM REST API across water-sensitive US data-center states."""
    now = datetime.now(timezone.utc)
    lookback = max(since_days, int(source_cfg.get("minLookbackDays", 14)))
    start_dt = now - timedelta(days=lookback)
    since_date = start_dt.strftime("%Y-%m-%d")
    start_str = f"{start_dt.month}/{start_dt.day}/{start_dt.year}"
    end_str = f"{now.month}/{now.day}/{now.year}"

    states = source_cfg.get("states") or DEFAULT_HUB_STATES
    min_d2 = float(source_cfg.get("minD2PlusPct", 35.0))
    source_name = str(source_cfg.get("sourceName") or "U.S. Drought Monitor API")

    items: list[RawCandidate] = []
    warnings: list[str] = []
    for st in states:
        fips = str(st.get("fips") or "").strip()
        sname = str(st.get("name") or st.get("abbr") or fips)
        params = urllib.parse.urlencode(
            {
                "aoi": fips,
                "startdate": start_str,
                "enddate": end_str,
                "statisticsType": "1",
            }
        )
        try:
            csv_text = http_get_text(f"{USDM_API_URL}?{params}", timeout=15)
            items.extend(
                parse_usdm_state_csv(
                    csv_text=csv_text,
                    state_name=sname,
                    since_date=since_date,
                    min_d2_plus_pct=min_d2,
                    source_name=source_name,
                )
            )
        except Exception as exc:
            warnings.append(f"{sname}: {exc}")
    return items, warnings
