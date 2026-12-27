"""Official MISO Generator Interconnection Queue live JSON API collector.

Monitors newly filed large-scale generation and storage projects (>= min_mw) entering the
Midcontinent Independent System Operator (MISO) interconnection queue to ground physical
resource-adequacy and time-to-power supply for Midwest and MISO South data centers.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from . import RawCandidate, http_get_json, normalize_date

MISO_GI_QUEUE_URL = "https://www.misoenergy.org/api/giqueue/getprojects"
MISO_QUEUE_PORTAL_URL = "https://www.misoenergy.org/planning/resource-utilization/GI_Queue/gi-interactive-queue/"


def parse_miso_queue_payload(
    projects: list[dict[str, Any]],
    since_date: str,
    min_mw: float = 200.0,
    max_items: int = 15,
    source_name: str = "MISO GI Queue API",
) -> list[RawCandidate]:
    """Filter live MISO GI queue JSON records to large active additions queued since since_date."""
    if not isinstance(projects, list):
        return []

    matched: list[tuple[str, float, dict[str, Any]]] = []
    for proj in projects:
        if not isinstance(proj, dict):
            continue
        status = str(proj.get("applicationStatus") or "").strip().lower()
        if status and status not in ("active", "in progress", "done"):
            continue
        q_date = normalize_date(str(proj.get("queueDate") or ""))
        if not q_date or (since_date and q_date < since_date):
            continue
        try:
            mw = max(float(proj.get("summerNetMW") or 0), float(proj.get("winterNetMW") or 0))
        except (TypeError, ValueError):
            continue
        if mw < min_mw:
            continue
        matched.append((q_date, mw, proj))

    matched.sort(key=lambda item: (item[0], item[1]), reverse=True)
    results: list[RawCandidate] = []
    for q_date, mw, proj in matched[:max_items]:
        pnum = str(proj.get("projectNumber") or proj.get("id") or "").strip()
        if not pnum:
            continue
        state = str(proj.get("state") or "").strip().upper()
        county = str(proj.get("county") or "").strip()
        fuel = str(proj.get("fuelType") or proj.get("facilityType") or "Generation/Storage").strip()
        to_name = str(proj.get("transmissionOwner") or "").strip()
        poi = str(proj.get("poiName") or "").strip()
        in_service = normalize_date(str(proj.get("inService") or ""))
        study_cycle = str(proj.get("studyCycle") or "").strip()

        loc_parts = [p for p in (county, state) if p]
        loc_str = ", ".join(loc_parts) if loc_parts else "MISO footprint"
        title = f"MISO Queue {pnum}: {mw:,.0f} MW {fuel} interconnection request ({loc_str})"
        raw_parts = [
            f"MISO Generator Interconnection Queue project {pnum} ({mw:,.1f} MW {fuel}) queued {q_date} in {loc_str}.",
            f"Target in-service: {in_service}." if in_service else "",
            f"Transmission owner: {to_name}." if to_name else "",
            f"Point of interconnection: {poi}." if poi else "",
            f"Study cycle: {study_cycle}." if study_cycle else "",
            "Large-load and resource adequacy physical supply signal in MISO footprint.",
        ]
        results.append(
            RawCandidate(
                source_id=f"miso-gi:{pnum}:{q_date}",
                title=title[:240],
                url=f"{MISO_QUEUE_PORTAL_URL}?project={pnum}",
                published_date=q_date,
                agency="MISO",
                jurisdiction=f"MISO ({state})" if state else "MISO",
                raw_text=" ".join(p for p in raw_parts if p),
                source_name=source_name,
                hint_sector="power",
                document_type="Agency Notice",
                docket_hint=f"MISO {pnum}",
                document_id=f"MISO-GI-{pnum}",
                evidence_depth="extracted_passage",
                region="US",
                extra={"projectNumber": pnum, "mw": mw, "state": state, "fuelType": fuel},
            )
        )
    return results


def collect(source_cfg: dict[str, Any], since_days: int = 30) -> list[RawCandidate]:
    """Poll MISO public GI queue JSON for recent large-scale generation/storage projects."""
    lookback = max(since_days, int(source_cfg.get("minLookbackDays", 30)))
    since_date = (datetime.now(timezone.utc) - timedelta(days=lookback)).strftime("%Y-%m-%d")
    payload = http_get_json(str(source_cfg.get("url") or MISO_GI_QUEUE_URL), timeout=25)
    return parse_miso_queue_payload(
        projects=payload,
        since_date=since_date,
        min_mw=float(source_cfg.get("minMw", 200.0)),
        max_items=int(source_cfg.get("maxItems", 15)),
        source_name=str(source_cfg.get("sourceName") or "MISO GI Queue API"),
    )
