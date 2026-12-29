#!/usr/bin/env python3
"""Generate synchronized Data Sources & Agency Catalog artifacts:
  1. docs/DATA_SOURCES_GUIDE.md  (human-readable repo & Substack reference guide)
  2. data/source_catalog.json    (structured JSON backing the live About -> Source Directory tab)

Python 3.11 standard library only.
"""

from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
DOCS_DIR = ROOT_DIR / "docs"

REGION_META: list[tuple[str, str]] = [
    ("US", "United States"),
    ("UK", "United Kingdom"),
    ("CA", "Canada"),
    ("EU", "European Union & Nordics"),
    ("AU", "Australia"),
    ("APAC", "Asia-Pacific (SG, MY, JP)"),
]

COLLECTOR_TYPE_LABELS: dict[str, str] = {
    "federal_register": "Official Federal Register API",
    "ferc_fr_docket_search": "Official Federal Register Docket Search",
    "sec_edgar": "Official SEC EDGAR Submissions API",
    "sec_abs15g": "Official SEC EDGAR ABS-15G (EFTS API)",
    "regulations_gov": "Official Regulations.gov API v4 (optional key)",
    "eia_api": "Official EIA Open Data API v2 (optional key)",
    "miso_queue": "Official MISO GI Queue JSON API",
    "usdm_drought": "Official U.S. Drought Monitor REST API",
    "gov_uk": "Official GOV.UK Search JSON API",
    "neso_portal": "Official NESO Open Data CKAN API",
    "cftc_dcm_products": "Official CFTC DCM Product Filings Table",
    "cftc_dcm_rules": "Official CFTC DCM Rule Filings Table",
    "ercot_news": "Official ERCOT News Releases",
    "puct_news": "Official PUCT PDF News Releases",
    "ferc_news": "Official FERC News Releases",
    "html_list": "Official Agency Filing List",
    "rss": "Official Source RSS",
    "news_monitor": "Secondary News Monitor (Google News RSS)",
}

# "rss" collectors flagged isSecondary (trade press, law-firm blogs) are not official sources.
SECONDARY_RSS_LABEL = "Secondary Trade / Legal Press RSS"

# Explicit mapping from news_monitor query IDs to agencies they track
QUERY_AGENCY_HINTS: dict[str, list[str]] = {
    "compute-derivatives-news": ["CFTC"],
    "puct-ercot-news": ["ERCOT", "ERCOT/PUCT", "PUCT", "TX Gov / TCEQ"],
    "va-scc-news": ["VA SCC"],
    "oh-puco-news": ["PUCO"],
    "ga-pa-in-nerc-news": ["GA PSC", "PA PUC", "IURC", "NERC"],
    "la-ca-az-or-wi-pucs-news": ["LPSC", "CPUC", "ACC", "OPUC", "PSCW"],
    "nerc-ferc-discovery-news": ["NERC", "FERC"],
    "rto-puc-discovery-news": ["MISO", "SPP", "CAISO", "NYISO", "ISO-NE", "BPA", "PJM"],
    "uk-ofgem-neso-dsit-news": ["Ofgem", "NESO", "DSIT", "DESNZ", "FCA"],
    "ca-aeso-ieso-hq-bc-news": ["AESO", "IESO", "Ontario Energy", "Hydro-Québec", "BC Hydro", "BC Energy"],
    "eu-ec-cru-acm-bnetza-esma-news": ["CRU", "EirGrid", "ACM", "TenneT", "BNetzA", "EC DG Energy", "ESMA", "DE Federal Law"],
    "au-aemc-aemo-nsw-asic-news": ["AEMC", "AEMO", "NSW Energy", "ASIC"],
    "muni-public-power-credit-news": ["TVA", "Other"],
    "rating-agency-power-compute-credit-news": ["SEC", "Other"],
    "miso-spp-eras-hill-news": ["MISO", "SPP", "CAISO", "NYISO", "FERC"],
    "nv-ms-wa-nc-pucs-news": ["PUCN", "MPSC", "WUTC", "NCUC"],
    "exchange-notices-compute-news": ["CFTC"],
    "gpu-benchmarks-bis-supply-news": ["CFTC", "BIS"],
    "eu-nordics-tso-eed-news": ["ENTSO-E", "ACER", "EirGrid", "TenneT", "Svenska kraftnät", "Statnett", "Fingrid", "EC DG Energy"],
    "dc-abs-insurer-trace-credit-news": ["SEC", "Other"],
    "nrc-queue-air-permits-news": ["NRC", "EPA", "ERCOT", "PJM", "MISO"],
    "power-hubs-water-cooling-news": ["EIA", "USDM", "PJM", "ERCOT"],
    "nd-il-ia-ny-ut-sc-pucs-news": ["NDPSC", "ICC", "IUC", "NY PSC", "UPSC", "PSCSC"],
    "apac-sg-my-jp-compute-power-news": ["EMA", "IMDA", "ST Malaysia", "METI", "OCCTO"],
}


def _load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _is_secondary_collector(c: dict[str, Any]) -> bool:
    return bool(
        c.get("isSecondary")
        or c.get("type") == "news_monitor"
        or c.get("agency") == "Other"
        or str(c.get("description") or "").lower().startswith("secondary")
    )


def _agency_group_key(agency: dict[str, Any]) -> str:
    reg = str(agency.get("region") or "US").upper()
    lvl = str(agency.get("level") or "")
    if reg == "US":
        if lvl in ("Federal", "Federal / ERO", "Federal / National", "Federal PMA", "Executive / Multistate"):
            return "US Federal & National"
        if lvl in ("RTO/ISO", "RTO/State PUC"):
            return "US Grid Operators (RTO / ISO)"
        if lvl in ("State PUC", "State Executive"):
            return "US State Regulators & Executive"
        return "Secondary / Cross-Cutting"
    if reg == "UK":
        return "United Kingdom"
    if reg == "CA":
        return "Canada"
    if reg == "EU":
        return "European Union & Nordics"
    if reg == "AU":
        return "Australia"
    if reg == "APAC":
        return "Asia-Pacific (SG, MY, JP)"
    return "Other"


GROUP_ORDER: list[str] = [
    "US Federal & National",
    "US Grid Operators (RTO / ISO)",
    "US State Regulators & Executive",
    "United Kingdom",
    "Canada",
    "European Union & Nordics",
    "Australia",
    "Asia-Pacific (SG, MY, JP)",
    "Secondary / Cross-Cutting",
]


def build_catalog_payload(data_dir: Path = DATA_DIR) -> dict[str, Any]:
    agencies_doc = _load_json(data_dir / "agencies.json")
    sources_doc = _load_json(data_dir / "sources.json")
    events_doc = _load_json(data_dir / "events.json")
    dockets_doc = _load_json(data_dir / "dockets.json")
    deadlines_doc = _load_json(data_dir / "deadlines.json")
    matrix_doc = _load_json(data_dir / "matrix.json")
    credit_doc = _load_json(data_dir / "credit_deals.json") if (data_dir / "credit_deals.json").exists() else {"deals": []}
    bdc_doc = _load_json(data_dir / "bdc_private_credit.json") if (data_dir / "bdc_private_credit.json").exists() else {"positions": []}
    ins_doc = _load_json(data_dir / "insurer_schedule_d.json") if (data_dir / "insurer_schedule_d.json").exists() else {"insurers": []}
    stress_doc = _load_json(data_dir / "stress_radar.json") if (data_dir / "stress_radar.json").exists() else {}
    research_doc = _load_json(data_dir / "research.json") if (data_dir / "research.json").exists() else {"reports": [], "memos": []}
    status_doc = _load_json(data_dir / "status.json") if (data_dir / "status.json").exists() else {}

    collectors = sources_doc.get("collectors") or []
    active_events = [e for e in (events_doc.get("events") or []) if e.get("reviewStatus") != "rejected"]
    active_dockets = [d for d in (dockets_doc.get("dockets") or []) if d.get("reviewStatus") != "rejected"]
    active_deadlines = [d for d in (deadlines_doc.get("deadlines") or []) if d.get("reviewStatus") != "rejected"]

    events_by_agency: dict[str, int] = defaultdict(int)
    for ev in active_events:
        events_by_agency[str(ev.get("agency") or "")] += 1

    dockets_by_agency: dict[str, int] = defaultdict(int)
    for dk in active_dockets:
        dockets_by_agency[str(dk.get("agency") or "")] += 1

    # Map collectors -> agencies
    direct_collectors_by_agency: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for c in collectors:
        if c.get("enabled") is False:
            continue
        if _is_secondary_collector(c):
            continue
        ag = str(c.get("agency") or "")
        if ag:
            direct_collectors_by_agency[ag].append(c)
        for q in c.get("queries") or []:
            qag = str(q.get("agency") or "")
            if qag and qag != ag:
                direct_collectors_by_agency[qag].append(c)
        for a_item in c.get("agencies") or []:
            if a_item and a_item != ag:
                direct_collectors_by_agency[a_item].append(c)

    # Map news_monitor queries -> agencies
    news_queries_by_agency: dict[str, list[str]] = defaultdict(list)
    news_monitor_queries: list[dict[str, Any]] = []
    for c in collectors:
        if c.get("type") == "news_monitor" and c.get("enabled") is not False:
            for q in c.get("queries") or []:
                qid = str(q.get("id") or "")
                news_monitor_queries.append(
                    {
                        "id": qid,
                        "region": q.get("region") or "US",
                        "jurisdiction": q.get("jurisdiction") or "US",
                        "hintSector": q.get("hintSector") or "power",
                        "query": q.get("query") or "",
                    }
                )
                for ag in QUERY_AGENCY_HINTS.get(qid, []):
                    if qid not in news_queries_by_agency[ag]:
                        news_queries_by_agency[ag].append(qid)

    # Build enriched agency catalog entries
    agency_entries: list[dict[str, Any]] = []
    for ag in agencies_doc.get("agencies") or []:
        aid = str(ag.get("id") or "")
        direct_cs = direct_collectors_by_agency.get(aid, [])
        news_qs = news_queries_by_agency.get(aid, [])

        methods: list[str] = []
        collector_ids: list[str] = []
        for c in direct_cs:
            cid = str(c.get("id") or "")
            if cid and cid not in collector_ids:
                collector_ids.append(cid)
            ctype = str(c.get("type") or "")
            lbl = COLLECTOR_TYPE_LABELS.get(ctype, ctype)
            if lbl not in methods:
                methods.append(lbl)
        if news_qs:
            methods.append("Secondary News Monitor")
        if dockets_by_agency.get(aid, 0) > 0:
            methods.append("Curated Proceedings / Tariffs")
        if not methods:
            methods.append("Tracked Jurisdiction / Reference")

        agency_entries.append(
            {
                "id": aid,
                "name": str(ag.get("name") or aid),
                "level": str(ag.get("level") or ""),
                "region": str(ag.get("region") or "US"),
                "group": _agency_group_key(ag),
                "sector": str(ag.get("sector") or "power"),
                "url": str(ag.get("url") or ""),
                "function": str(ag.get("function") or ""),
                "whyItMatters": str(ag.get("whyItMatters") or ""),
                "collectionMethods": methods,
                "officialCollectorIds": collector_ids,
                "newsQueryIds": news_qs,
                "docketCount": dockets_by_agency.get(aid, 0),
                "eventCount": events_by_agency.get(aid, 0),
            }
        )

    # Build SEC EDGAR tracked issuers roster
    sec_issuers: list[dict[str, Any]] = []
    for c in collectors:
        if c.get("type") == "sec_edgar" and c.get("enabled") is not False:
            cid = str(c.get("id") or "")
            if cid == "sec-edgar-hyperscalers-oems":
                cohort = "Hyperscaler / AI Hardware & Power OEM"
            elif c.get("hintSector") == "compute":
                cohort = "AI Infrastructure / Neocloud / DC REIT"
            else:
                cohort = "US Regulated Utility / IPP"
            for iss in c.get("issuers") or []:
                cik = str(iss.get("cik") or "").zfill(10)
                sec_issuers.append(
                    {
                        "ticker": str(iss.get("ticker") or ""),
                        "cik": cik,
                        "name": str(iss.get("name") or ""),
                        "cohort": cohort,
                        "sector": str(c.get("hintSector") or "compute"),
                        "collectorId": str(c.get("id") or ""),
                        "edgarUrl": f"https://www.sec.gov/edgar/browse/?CIK={cik}",
                    }
                )

    # Build collectors summary
    official_collectors: list[dict[str, Any]] = []
    secondary_rss: list[dict[str, Any]] = []
    for c in collectors:
        ctype = str(c.get("type") or "")
        is_sec = _is_secondary_collector(c)
        entry = {
            "id": str(c.get("id") or ""),
            "type": ctype,
            "typeLabel": (
                SECONDARY_RSS_LABEL
                if ctype == "rss" and is_sec
                else COLLECTOR_TYPE_LABELS.get(ctype, ctype)
            ),
            "enabled": bool(c.get("enabled", True)),
            "region": str(c.get("region") or "US"),
            "agency": str(c.get("agency") or ""),
            "sector": str(c.get("hintSector") or "power"),
            "sourceName": str(c.get("sourceName") or c.get("id") or ""),
            "url": str(c.get("url") or ""),
            "description": str(c.get("description") or ""),
        }
        if ctype == "news_monitor":
            continue
        if _is_secondary_collector(c):
            secondary_rss.append(entry)
        else:
            official_collectors.append(entry)

    # Datasets & Refresh Cadence inventory
    pub_reports = [r for r in (research_doc.get("reports") or []) if r.get("visibility") != "hidden" and r.get("status") == "published"]
    pub_memos = [m for m in (research_doc.get("memos") or []) if m.get("visibility") != "hidden"]
    datasets = [
        {
            "id": "regulatory-wire",
            "name": "Regulatory Feed (The Wire) & Deadlines",
            "files": ["data/events.json", "data/dockets.json", "data/deadlines.json"],
            "cadence": "Twice daily (12:00 & 22:00 UTC via GitHub Actions)",
            "provenance": "Official APIs, agency RSS, SEC EDGAR + labeled secondary news",
            "recordSummary": f"{len(active_events)} developments · {len(active_dockets)} proceedings · {len(active_deadlines)} milestones",
        },
        {
            "id": "exposure-tariff-matrix",
            "name": "Tariff, Derivative Venue & Exposure Matrices",
            "files": ["data/matrix.json", "data/market_signals.json"],
            "cadence": "Curated on regulatory orders & tariff adoptions",
            "provenance": "Primary PUC orders, RTO tariffs, exchange rulebooks, and FERC dockets",
            "recordSummary": (
                f"{len(matrix_doc.get('powerTariffsMatrix') or [])} tariffs · "
                f"{len(matrix_doc.get('computeDerivativesMatrix') or [])} venues · "
                f"{len(matrix_doc.get('exposureMatrix') or [])} exposure rows"
            ),
        },
        {
            "id": "credit-tapes",
            "name": "AI Infrastructure Credit, BDC Private Credit & Life-Insurer Schedule D Tapes",
            "files": ["data/credit_deals.json", "data/dc_loans_comps.json", "data/bdc_private_credit.json", "data/insurer_schedule_d.json"],
            "cadence": "Event-driven (8-K/424B) + quarterly 10-Q/10-K/NAIC roll-forward",
            "provenance": "Primary SEC EDGAR filings, BDC Schedules of Investments, NAIC statutory Schedule D",
            "recordSummary": (
                f"{len(credit_doc.get('deals') or [])} credit deals · "
                f"{len(bdc_doc.get('positions') or [])} BDC positions · "
                f"{len(ins_doc.get('insurers') or [])} life insurers"
            ),
        },
        {
            "id": "stress-radar",
            "name": "Neocloud Stress Radar & GPU Loan Contract-Tail Terms",
            "files": ["data/stress_radar.json"],
            "cadence": "Rebuilt automatically on every daily run & credit-tape update",
            "provenance": "Deterministic Python rules across audited SEC, BDC, NAIC & catalyst datasets (no LLM)",
            "recordSummary": (
                f"{(stress_doc.get('summary') or {}).get('totalSignals', len(stress_doc.get('signals') or []))} signals "
                f"({(stress_doc.get('summary') or {}).get('elevatedSignals', 0)} elevated) · "
                f"{len(stress_doc.get('buckets') or [])} buckets · "
                f"{len(stress_doc.get('contractTailDeals') or [])} GPU contract-tail deals"
            ),
        },
        {
            "id": "weekly-digest",
            "name": "Monday Filing-to-Credit Cross-Reference Brief",
            "files": ["data/weekly_digest.json", "digests/"],
            "cadence": "Weekly (Mondays via GitHub Actions)",
            "provenance": "Deterministic cross-reference of Wire filings against tracked credit/tariff books",
            "recordSummary": "Automated Substack draft, social pack & full technical radar",
        },
        {
            "id": "research-reports",
            "name": "Audited Research Reports & Scenario Memos",
            "files": ["data/research.json", "reports/"],
            "cadence": "Published on completion of 4-stage verification harness",
            "provenance": "Primary SEC/regulatory filings audited with Python math & cross-model red-teaming",
            "recordSummary": f"{len(pub_reports)} published reports · {len(pub_memos)} scenario {'memo' if len(pub_memos) == 1 else 'memos'}",
        },
        {
            "id": "open-feeds",
            "name": "Open Feeds & Calendar Subscriptions",
            "files": ["feeds/*.xml", "feeds/deadlines.ics", "data/*.json"],
            "cadence": "Rebuilt on every content publish",
            "provenance": "Zero-auth RSS 2.0 (by market, region & docket) and RFC 5545 .ics calendars",
            "recordSummary": "All/Compute/Power/Bridge + 6 regional + per-docket RSS & ICS",
        },
    ]

    enabled_official_count = sum(1 for c in official_collectors if c["enabled"])
    enabled_secondary_rss_count = sum(1 for c in secondary_rss if c["enabled"])

    return {
        "schemaVersion": "2.0",
        "generatedFrom": ["data/agencies.json", "data/sources.json", "data/schema.json"],
        "lastPipelineRun": status_doc.get("lastPipelineRun"),
        "summary": {
            "totalAgencies": len([a for a in agency_entries if a["id"] != "Other"]),
            "regionsCount": len(REGION_META),
            "enabledOfficialCollectors": enabled_official_count,
            "disabledOfficialCollectors": len(official_collectors) - enabled_official_count,
            "enabledSecondaryRss": enabled_secondary_rss_count,
            "newsMonitorQueries": len(news_monitor_queries),
            "secIssuersTracked": len(sec_issuers),
            "datasetsCount": len(datasets),
        },
        "regions": [{"code": code, "label": label} for code, label in REGION_META],
        "groupOrder": GROUP_ORDER,
        "datasets": datasets,
        "agencies": agency_entries,
        "secIssuers": sec_issuers,
        "officialCollectors": official_collectors,
        "secondaryRss": secondary_rss,
        "newsMonitorQueries": news_monitor_queries,
        "scopeGuardrails": [
            "Primary vs. Secondary separation: Only official regulator, Federal Register, SEC EDGAR, and exchange domains receive the 'Primary' badge; trade press and law-firm blogs are labeled 'Secondary' and excluded when 'Primary only' is toggled.",
            "Strict collector grounding: URLs, titles, and published dates are sourced strictly from collectors and never invented by the LLM. Extracted deadline dates are discarded unless the exact date appears verbatim in the source text.",
            "No commercial index scraping: Per repository policy (commit e16c689), proprietary third-party GPU spot price databases are linked directly to official index publishers rather than scraped.",
            "Optional API-key collectors: Regulations.gov v4 (REGULATIONS_GOV_API_KEY) and EIA Form 860M Open Data API v2 (EIA_API_KEY) skip cleanly without error until keys are configured in GitHub Secrets.",
            "Disabled WAF/404 endpoints: Endpoints that block GitHub Actions datacenter IPs (e.g., ferc.gov HTML, aemc.gov.au RSS, publicpower.org RSS) remain explicitly documented as disabled while coverage continues via Federal Register APIs and labeled secondary news.",
        ],
    }


def _md_escape(text: str) -> str:
    return str(text or "").replace("|", "\\|").replace("\n", " ").strip()


def render_markdown(catalog: dict[str, Any]) -> str:
    s = catalog["summary"]
    lines: list[str] = [
        "# Compute & Power RegWatch — Data Sources & Agency Directory",
        "",
        "> **Auto-generated reference guide** built from `data/agencies.json`, `data/sources.json`, and `data/schema.json` via `python scripts/build_source_catalog.py`.",
        "> Live interactive version: [About → Source Directory](https://dfriedman.github.io/compute-power-regwatch/#about/directory)",
        "",
        "## At a Glance",
        "",
        f"- **Agencies & Grid/Market Organizations Tracked:** **{s['totalAgencies']}** across **{s['regionsCount']} regions** (US, UK, Canada, EU & Nordics, Australia, Asia-Pacific)",
        f"- **Active Official API / RSS / Filing Collectors:** **{s['enabledOfficialCollectors']}** (plus {s['disabledOfficialCollectors']} explicitly disabled WAF/404 endpoints)",
        f"- **SEC EDGAR Public Issuers Polled:** **{s['secIssuersTracked']}** (AI-infrastructure / DC REITs, US regulated utilities & IPPs, and hyperscalers / hardware & power OEMs)",
        f"- **Labeled Secondary Feeds:** **{s['enabledSecondaryRss']}** energy/legal trade RSS feeds + **{s['newsMonitorQueries']}** scoped news-monitor queries",
        "- **Ingestion Cadence:** Twice daily at `12:00 UTC` and `22:00 UTC` via GitHub Actions, plus weekly Monday Brief and quarterly credit/BDC/insurer roll-forwards",
        "",
        "---",
        "",
        "## 1. Datasets & Refresh Cadence",
        "",
        "| Dataset | Files | Refresh Cadence | Provenance | Current Scale |",
        "| --- | --- | --- | --- | --- |",
    ]
    for ds in catalog["datasets"]:
        files_str = ", ".join(f"`{f}`" for f in ds["files"])
        lines.append(
            f"| **{_md_escape(ds['name'])}** | {files_str} | {_md_escape(ds['cadence'])} | {_md_escape(ds['provenance'])} | {_md_escape(ds['recordSummary'])} |"
        )

    lines.extend(["", "---", "", "## 2. Agency & Organization Directory", ""])
    by_group: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for ag in catalog["agencies"]:
        by_group[ag["group"]].append(ag)

    for grp in catalog["groupOrder"]:
        items = by_group.get(grp) or []
        if not items:
            continue
        lines.extend(
            [
                f"### {grp} ({len(items)})",
                "",
                "| Agency / Organization | Level & Market | Core Function | Why It Matters for Compute & Power | How RegWatch Collects It |",
                "| --- | --- | --- | --- | --- |",
            ]
        )
        for ag in items:
            name_cell = f"[**{_md_escape(ag['id'])}**]({ag['url']}) — {_md_escape(ag['name'])}" if ag["url"] else f"**{_md_escape(ag['id'])}** — {_md_escape(ag['name'])}"
            mkt = "Compute" if ag["sector"] == "compute" else "Power"
            lvl_cell = f"{_md_escape(ag['level'])} · {mkt}"
            methods_cell = "; ".join(_md_escape(m) for m in ag["collectionMethods"])
            lines.append(
                f"| {name_cell} | {lvl_cell} | {_md_escape(ag['function'])} | {_md_escape(ag['whyItMatters'])} | {methods_cell} |"
            )
        lines.append("")

    lines.extend(
        [
            "---",
            "",
            "## 3. SEC EDGAR Tracked Public Issuers",
            "",
            "Polled via the official SEC EDGAR Submissions API (`data.sec.gov/submissions/CIK*.json`) for material `8-K` (Items 1.01/2.03), `6-K`, `424B2`/`424B5`, and periodic `10-Q`/`10-K` lease & purchase-obligation filings.",
            "",
            "| Ticker | Issuer | Cohort | Collector | EDGAR Portal |",
            "| --- | --- | --- | --- | --- |",
        ]
    )
    for iss in catalog["secIssuers"]:
        lines.append(
            f"| `{iss['ticker']}` | {_md_escape(iss['name'])} | {_md_escape(iss['cohort'])} | `{iss['collectorId']}` | [CIK {iss['cik']}]({iss['edgarUrl']}) |"
        )

    lines.extend(
        [
            "",
            "---",
            "",
            "## 4. Automated Collector Inventory",
            "",
            "### Official APIs, RSS Feeds & Filing Tables",
            "",
            "| Collector ID | Status | Region | Agency | Type | Description |",
            "| --- | --- | --- | --- | --- | --- |",
        ]
    )
    for c in catalog["officialCollectors"]:
        st = "Enabled" if c["enabled"] else "Disabled"
        lines.append(
            f"| `{c['id']}` | {st} | {c['region']} | {_md_escape(c['agency'])} | {_md_escape(c['typeLabel'])} | {_md_escape(c['description'])} |"
        )

    lines.extend(
        [
            "",
            "### Secondary Trade Press RSS Feeds",
            "",
            "| Collector ID | Status | Source | Description |",
            "| --- | --- | --- | --- |",
        ]
    )
    for c in catalog["secondaryRss"]:
        st = "Enabled" if c["enabled"] else "Disabled"
        lines.append(
            f"| `{c['id']}` | {st} | {_md_escape(c['sourceName'])} | {_md_escape(c['description'])} |"
        )

    lines.extend(
        [
            "",
            "### Scoped Secondary News-Monitor Queries",
            "",
            "| Query ID | Region | Jurisdiction | Market Hint |",
            "| --- | --- | --- | --- |",
        ]
    )
    for q in catalog["newsMonitorQueries"]:
        lines.append(
            f"| `{q['id']}` | {q['region']} | {_md_escape(q['jurisdiction'])} | {q['hintSector']} |"
        )

    lines.extend(["", "---", "", "## 5. Provenance & Scope Guardrails", ""])
    for rule in catalog["scopeGuardrails"]:
        lines.append(f"- {rule}")
    lines.append("")
    return "\n".join(lines)


def generate_catalog(
    data_dir: Path = DATA_DIR,
    docs_dir: Path = DOCS_DIR,
) -> dict[str, Any]:
    catalog = build_catalog_payload(data_dir=data_dir)
    docs_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "source_catalog.json").write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (docs_dir / "DATA_SOURCES_GUIDE.md").write_text(render_markdown(catalog), encoding="utf-8")
    return catalog


def main() -> int:
    catalog = generate_catalog()
    s = catalog["summary"]
    print(
        f"Generated docs/DATA_SOURCES_GUIDE.md and data/source_catalog.json "
        f"({s['totalAgencies']} agencies, {s['enabledOfficialCollectors']} official collectors, {s['secIssuersTracked']} SEC issuers)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
