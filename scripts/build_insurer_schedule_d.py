#!/usr/bin/env python3
"""
Life-Insurer NAIC Schedule D AI & Data-Center Credit Dataset Compiler & Reconciler.
Zero-dependency Python 3.11 stdlib.

Builds or reconciles data/insurer_schedule_d.json from verified Schedule D Part 1
extractions (Report 07 baseline: 127 specialized AI & data-center CUSIPs totaling
$4,237.88M BACV across Corebridge AGL, MetLife MLIC, and Prudential PICA).

Extensible by design: drop in additional YE 2026 / Q1 2027 insurer packets
(e.g., Athene, Global Atlantic, Brighthouse) and re-run to rebuild and reconcile.

Usage:
  python scripts/build_insurer_schedule_d.py --source <packet.json>
  python scripts/build_insurer_schedule_d.py --verify-only
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
OUTPUT_PATH = DATA_DIR / "insurer_schedule_d.json"

DEFAULT_SOURCE = ROOT_DIR / ".cache" / "insurer_sources" / "track1_sched_d_r2_verified.json"

BUCKET_META: dict[str, dict[str, str]] = {
    "dc_abs_lease_backed": {
        "label": "Data-Center ABS",
        "short": "DC ABS",
        "desc": "Multi-site securitized data-center lease ABS (e.g., Vantage, CyrusOne, Stack, Switch, Aligned, DataBank, Flexential, Compass, TierPoint, Serverfarm).",
    },
    "dc_single_site_or_jv": {
        "label": "Single-Site / Project Loan",
        "short": "Single-Site / JV",
        "desc": "Single-campus project finance notes, private placements, or campus JV term loans (e.g., QTS, Switch Bighorn, Vantage OH11, eStruxture, CenterSquare).",
    },
    "hyperscaler_spv_project": {
        "label": "Hyperscaler Off-BS SPV",
        "short": "Beignet (Meta JV)",
        "desc": "Off-balance-sheet hyperscaler project SPV debt (Beignet Investor LLC — Meta/Blue Owl Hyperion Louisiana campus).",
    },
    "neocloud_gpu": {
        "label": "Neocloud GPU Debt",
        "short": "Neocloud GPU",
        "desc": "Direct GPU-backed or neocloud vehicle debt (e.g., CoreWeave Compute Acquisition / DDTL tranches).",
    },
}

INSURER_META: dict[str, dict[str, Any]] = {
    "Corebridge_AGL_YE25": {
        "id": "corebridge_agl",
        "shortName": "Corebridge (AGL)",
        "legalName": "American General Life Insurance Company",
        "parent": "Corebridge Financial",
        "naicCode": "60488",
        "periodEnd": "2025-12-31",
        "filingLabel": "YE 2025 NAIC Annual Statement",
        "filingUrl": "https://s201.q4cdn.com/405089319/files/doc_downloads/2026/03/60488-AGL-2025-Annual-Statement.pdf",
        "balanceSheetSource": "YE 2025 Annual Statement pp. 2–3 (p.2 Line 1 Net Admitted Bonds $123,073.705M; p.3 Line 24.01 AVR $3,002.570M; p.3 Line 38 Capital & Surplus $12,503.239M)",
        "surplusM": 12503.239,
        "surplusPlusAvrM": 15505.808,
        "totalBondsM": 123073.705,
        "pctOfSurplus": 24.7,
        "pctOfSurplusPlusAvr": 19.9,
        "pctOfTotalBonds": 2.51,
        "notes": "Pre-cession statutory Schedule D Part 1; includes $47.81M CoreWeave 3.A PL GPU term loans and $175.0M Beignet Investor LLC.",
    },
    "MetLife_MLIC_YE25": {
        "id": "metlife_mlic",
        "shortName": "MetLife (MLIC)",
        "legalName": "Metropolitan Life Insurance Company",
        "parent": "MetLife, Inc.",
        "naicCode": "65978",
        "periodEnd": "2025-12-31",
        "filingLabel": "YE 2025 NAIC Annual Statement",
        "filingUrl": "https://s201.q4cdn.com/280976757/files/doc_downloads/2026/MLIC-Q4-2025-Final-Statement.pdf",
        "q3FilingUrl": "https://s201.q4cdn.com/280976757/files/doc_downloads/statutory-filings/metropolitan/2026/MLIC-Q3-2026-Final-Statement.pdf",
        "balanceSheetSource": "YE 2025 Annual Statement pp. 2–3 (p.2 Line 1 Net Admitted Bonds $134,485.465M; p.3 Line 24.01 AVR $3,886.493M; p.3 Line 38 Capital & Surplus $8,622.806M)",
        "surplusM": 8622.806,
        "surplusPlusAvrM": 12509.299,
        "totalBondsM": 134485.465,
        "pctOfSurplus": 10.4,
        "pctOfSurplusPlusAvr": 7.2,
        "pctOfTotalBonds": 0.67,
        "notes": "YE 2025 Schedule D Part 1 shows $0 neocloud GPU debt; Q3 2026 Part 3 adds small CoreWeave DDTL V ($5.88M) and Lambda Compute II ($6.45M) tickets plus two QTS downward NAIC migrations.",
    },
    "Prudential_PICA_YE25": {
        "id": "prudential_pica",
        "shortName": "Prudential (PICA)",
        "legalName": "The Prudential Insurance Company of America",
        "parent": "Prudential Financial",
        "naicCode": "68241",
        "periodEnd": "2025-12-31",
        "filingLabel": "YE 2025 NAIC Annual Statement (Vol. 1 & Vol. 2)",
        "filingUrl": "https://d1io3yog0oux5.cloudfront.net/_b69aa1f5324efbd4fe7caf135748ef43/prudential/db/3689/34875/document/2025+PICA_Annual+Statement+Vol+2.pdf",
        "vol1FilingUrl": "https://d1io3yog0oux5.cloudfront.net/_a7f74d6833760a07ef6ca64f70e8894f/prudential/db/3689/34817/document/2025-PICA_Annual-Statement.pdf",
        "balanceSheetSource": "YE 2025 Annual Statement Vol. 1 pp. 2–3 (p.2 Line 1 Net Admitted Bonds $85,760.163M; p.3 Line 24.01 AVR $5,247.157M; p.3 Line 38 Capital & Surplus $15,909.283M)",
        "surplusM": 15909.283,
        "surplusPlusAvrM": 21156.440,
        "totalBondsM": 85760.163,
        "pctOfSurplus": 1.6,
        "pctOfSurplusPlusAvr": 1.2,
        "pctOfTotalBonds": 0.29,
        "notes": "Vol. 2 Schedule D Part 1 (general account bonds) paired with Vol. 1 pp. 2–3 balance-sheet denominators; 100% NAIC 1, led by $134.42M Beignet Investor LLC and $114.53M data-center ABS.",
    },
}

Q3_2026_MIGRATION_WATCH: list[dict[str, Any]] = [
    {
        "id": "mig-mlic-qts-fayetteville",
        "insurer": "MetLife (MLIC)",
        "eventType": "NAIC Downgrade Migration",
        "cusip": "74751#-AA-0",
        "issuer": "QTS Fayetteville II DC9-10 LLC",
        "priorNaic": "2.A IF",
        "newNaic": "3.A",
        "parM": 13.06,
        "deltaNote": "$12.0M YE 2025 carrying lot plus $1.06M Q3 2026 Part 3 addition; provisional Initial Filing (IF) designation settled below investment grade (3.A / BB+).",
        "period": "Q3 2026 (Part 3)",
        "sourcePage": 291,
        "sourceUrl": "https://s201.q4cdn.com/280976757/files/doc_downloads/statutory-filings/metropolitan/2026/MLIC-Q3-2026-Final-Statement.pdf",
    },
    {
        "id": "mig-mlic-qts-richmond-iii",
        "insurer": "MetLife (MLIC)",
        "eventType": "NAIC Downgrade Migration",
        "cusip": "74750#-AA-1",
        "issuer": "QTS Richmond III DC1 LLC",
        "priorNaic": "2.A IF",
        "newNaic": "2.C",
        "parM": 11.50,
        "deltaNote": "$11.5M YE 2025 carrying lot (with $0.66M Q3 redemption entry); settled two notches lower from 2.A IF to 2.C (BBB-).",
        "period": "Q3 2026 (Part 3)",
        "sourcePage": 298,
        "sourceUrl": "https://s201.q4cdn.com/280976757/files/doc_downloads/statutory-filings/metropolitan/2026/MLIC-Q3-2026-Final-Statement.pdf",
    },
    {
        "id": "acq-mlic-coreweave-ddtl-v",
        "insurer": "MetLife (MLIC)",
        "eventType": "New Neocloud Acquisition",
        "cusip": "N/A (Part 3)",
        "issuer": "CoreWeave Financing DDTL V LLC",
        "priorNaic": "—",
        "newNaic": "3.B FE",
        "parM": 5.88,
        "deltaNote": "Two Q3 2026 lots (8.37% & 9.254% coupons, Sep 16 & Sep 23); sub-investment-grade BB rating via Filing Exempt (FE) credit provider.",
        "period": "Q3 2026 (Part 3)",
        "sourcePage": 290,
        "sourceUrl": "https://s201.q4cdn.com/280976757/files/doc_downloads/statutory-filings/metropolitan/2026/MLIC-Q3-2026-Final-Statement.pdf",
    },
    {
        "id": "acq-mlic-lambda-compute-ii",
        "insurer": "MetLife (MLIC)",
        "eventType": "New Neocloud Acquisition",
        "cusip": "N/A (Part 3)",
        "issuer": "Lambda Compute II LLC (6.87% due Dec 2030)",
        "priorNaic": "—",
        "newNaic": "2.B FE",
        "parM": 6.45,
        "deltaNote": "Acquired Sep 24, 2026; GPU-cloud vehicle (also seen at SOFR+300 in BlackRock PC Q3 10-Q) assigned investment-grade 2.B FE (mid-BBB).",
        "period": "Q3 2026 (Part 3)",
        "sourcePage": 291,
        "sourceUrl": "https://s201.q4cdn.com/280976757/files/doc_downloads/statutory-filings/metropolitan/2026/MLIC-Q3-2026-Final-Statement.pdf",
    },
    {
        "id": "acq-mlic-qts-realty-trust",
        "insurer": "MetLife (MLIC)",
        "eventType": "New Data-Center Loan",
        "cusip": "N/A (Part 3)",
        "issuer": "QTS Realty Trust (July 2033 Floating Bank Loan)",
        "priorNaic": "—",
        "newNaic": "2.B FE",
        "parM": 60.50,
        "deltaNote": "Matches the QTS Thunder July 2033 senior facility held across five BDCs in Report 06.",
        "period": "Q3 2026 (Part 3)",
        "sourcePage": 291,
        "sourceUrl": "https://s201.q4cdn.com/280976757/files/doc_downloads/statutory-filings/metropolitan/2026/MLIC-Q3-2026-Final-Statement.pdf",
    },
    {
        "id": "acq-mlic-qts-cedar-rapids",
        "insurer": "MetLife (MLIC)",
        "eventType": "New PLR Project Loan",
        "cusip": "74746*-AA-2",
        "issuer": "QTS Cedar Rapids I DC3",
        "priorNaic": "—",
        "newNaic": "1.F PL",
        "parM": 9.33,
        "deltaNote": "Private Letter Rated (1.F PL) campus construction/term exposure added to existing Cedar Rapids / Wave holding.",
        "period": "Q3 2026 (Part 3)",
        "sourcePage": 291,
        "sourceUrl": "https://s201.q4cdn.com/280976757/files/doc_downloads/statutory-filings/metropolitan/2026/MLIC-Q3-2026-Final-Statement.pdf",
    },
    {
        "id": "acq-mlic-pr-rno-fleet",
        "insurer": "MetLife (MLIC)",
        "eventType": "New Sub-IG Project Note",
        "cusip": "N/A (Part 3)",
        "issuer": "PR RNO Property Owner 1 LLC (6.50% due 2031)",
        "priorNaic": "—",
        "newNaic": "3.B FE",
        "parM": 3.50,
        "deltaNote": "Sub-investment-grade 3.B FE real-estate notes tied to Fleet Data Centers' 230 MW Nevada campus.",
        "period": "Q3 2026 (Part 3)",
        "sourcePage": 287,
        "sourceUrl": "https://s201.q4cdn.com/280976757/files/doc_downloads/statutory-filings/metropolitan/2026/MLIC-Q3-2026-Final-Statement.pdf",
    },
]


def _r2(val: float) -> float:
    return round(float(val), 2)


def _r3(val: float) -> float:
    return round(float(val), 3)


def normalize_positions(raw_records: list[dict[str, Any]]) -> list[dict[str, Any]]:
    positions: list[dict[str, Any]] = []
    for idx, rec in enumerate(raw_records, 1):
        ins_key = rec["insurer"]
        imeta = INSURER_META[ins_key]
        bucket = rec["bucket"]
        bmeta = BUCKET_META[bucket]
        bacv_m = rec["bacv"] / 1e6
        fv_m = rec["fv"] / 1e6
        par_m = rec["par"] / 1e6
        cost_m = rec["cost"] / 1e6
        fv_to_par = round((rec["fv"] / rec["par"]) * 100.0, 2) if rec["par"] else None
        mat_year = int(rec["mat_year"]) if rec.get("mat_year") else None
        positions.append(
            {
                "id": f"sd-{imeta['id']}-{idx:03d}",
                "insurerId": imeta["id"],
                "insurer": imeta["shortName"],
                "naicCode": imeta["naicCode"],
                "periodEnd": imeta["periodEnd"],
                "section": "Part 1 Sec 2 (ABS)" if rec["section"] == "SchedD_Pt1_Sec2_ABS" else "Part 1 Sec 1 (ICO)",
                "page": int(rec["page"]),
                "cusip": str(rec["cusip"]).strip(),
                "description": str(rec["desc"]).strip(),
                "bucket": bucket,
                "bucketLabel": bmeta["short"],
                "naicDesignation": str(rec["naic"]).strip(),
                "naicSubtier": str(rec["naic_sub"]).strip(),
                "naicTier": int(rec["naic_tier"]),
                "isPlr": bool(rec["is_plr"]),
                "couponPct": _r3(rec["coupon"]) if rec.get("coupon") is not None else None,
                "acquiredDate": str(rec.get("acq_date") or "").strip(),
                "maturityDate": str(rec.get("mat_date") or "").strip(),
                "maturityYear": mat_year,
                "isExtensionWall": bool(mat_year is not None and mat_year >= 2045),
                "parM": round(par_m, 4),
                "costM": round(cost_m, 4),
                "bacvM": round(bacv_m, 4),
                "fairValueM": round(fv_m, 4),
                "fvToParPct": fv_to_par,
                "sourceUrl": imeta["filingUrl"],
            }
        )
    positions.sort(key=lambda p: (-p["bacvM"], p["insurer"], p["cusip"]))
    return positions


def compute_aggregates(positions: list[dict[str, Any]]) -> dict[str, Any]:
    total_par = sum(p["parM"] for p in positions)
    total_bacv = sum(p["bacvM"] for p in positions)
    total_fv = sum(p["fairValueM"] for p in positions)

    by_bucket: dict[str, float] = defaultdict(float)
    by_bucket_cnt: dict[str, int] = defaultdict(int)
    by_naic_sub: dict[str, float] = defaultdict(float)
    by_naic_sub_cnt: dict[str, int] = defaultdict(int)
    by_naic_sub_plr: dict[str, float] = defaultdict(float)
    by_ins: dict[str, list[dict[str, Any]]] = defaultdict(list)

    naic1 = naic2 = naic3p = plr_m = mat45 = mat45_ex_b = 0.0
    plr_cnt = 0

    for p in positions:
        b = p["bacvM"]
        by_bucket[p["bucket"]] += b
        by_bucket_cnt[p["bucket"]] += 1
        by_naic_sub[p["naicSubtier"]] += b
        by_naic_sub_cnt[p["naicSubtier"]] += 1
        by_ins[p["insurerId"]].append(p)
        if p["naicTier"] == 1:
            naic1 += b
        elif p["naicTier"] == 2:
            naic2 += b
        else:
            naic3p += b
        if p["isPlr"]:
            plr_m += b
            plr_cnt += 1
            by_naic_sub_plr[p["naicSubtier"]] += b
        if p["isExtensionWall"]:
            mat45 += b
            if p["bucket"] != "hyperscaler_spv_project":
                mat45_ex_b += b

    insurers_out: list[dict[str, Any]] = []
    for _k, meta in INSURER_META.items():
        rows = by_ins.get(meta["id"], [])
        i_bacv = sum(r["bacvM"] for r in rows)
        i_fv = sum(r["fairValueM"] for r in rows)
        i_par = sum(r["parM"] for r in rows)
        i_naic1 = sum(r["bacvM"] for r in rows if r["naicTier"] == 1)
        i_naic2 = sum(r["bacvM"] for r in rows if r["naicTier"] == 2)
        i_naic3p = sum(r["bacvM"] for r in rows if r["naicTier"] >= 3)
        i_plr = sum(r["bacvM"] for r in rows if r["isPlr"])
        i_m45 = sum(r["bacvM"] for r in rows if r["isExtensionWall"])
        i_m45_ex = sum(r["bacvM"] for r in rows if r["isExtensionWall"] and r["bucket"] != "hyperscaler_spv_project")
        i_abs = sum(r["bacvM"] for r in rows if r["bucket"] == "dc_abs_lease_backed")
        i_ss = sum(r["bacvM"] for r in rows if r["bucket"] == "dc_single_site_or_jv")
        i_beig = sum(r["bacvM"] for r in rows if r["bucket"] == "hyperscaler_spv_project")
        i_neo = sum(r["bacvM"] for r in rows if r["bucket"] == "neocloud_gpu")
        insurers_out.append(
            {
                **meta,
                "positionCount": len(rows),
                "parM": _r2(i_par),
                "bacvM": _r2(i_bacv),
                "fairValueM": _r2(i_fv),
                "dcAbsBacvM": _r2(i_abs),
                "singleSiteBacvM": _r2(i_ss),
                "beignetBacvM": _r2(i_beig),
                "neocloudBacvM": _r2(i_neo),
                "naic1BacvM": _r2(i_naic1),
                "naic2BacvM": _r2(i_naic2),
                "naic3PlusBacvM": _r2(i_naic3p),
                "naic12Pct": round((i_naic1 + i_naic2) / i_bacv * 100.0, 1) if i_bacv else 0.0,
                "plrBacvM": _r2(i_plr),
                "mat2045PlusBacvM": _r2(i_m45),
                "mat2045PlusPct": round(i_m45 / i_bacv * 100.0, 1) if i_bacv else 0.0,
                "mat2045PlusExBeignetPct": round(i_m45_ex / i_bacv * 100.0, 1) if i_bacv else 0.0,
            }
        )

    naic_order = ["1.A", "1.B", "1.C", "1.D", "1.E", "1.F", "1.G", "2.A", "2.B", "2.C", "3.A", "3.B", "3.C", "4.A", "4.B", "4.C"]
    naic_breakdown = [
        {
            "subtier": st,
            "tier": int(st.split(".")[0]),
            "positionCount": by_naic_sub_cnt[st],
            "bacvM": _r2(by_naic_sub[st]),
            "sharePct": round(by_naic_sub[st] / total_bacv * 100.0, 2) if total_bacv else 0.0,
            "plrBacvM": _r2(by_naic_sub_plr.get(st, 0.0)),
        }
        for st in naic_order
        if by_naic_sub_cnt.get(st, 0) > 0
    ]

    bucket_breakdown = [
        {
            "bucket": bkey,
            "label": bmeta["label"],
            "short": bmeta["short"],
            "description": bmeta["desc"],
            "positionCount": by_bucket_cnt.get(bkey, 0),
            "bacvM": _r2(by_bucket.get(bkey, 0.0)),
            "sharePct": round(by_bucket.get(bkey, 0.0) / total_bacv * 100.0, 2) if total_bacv else 0.0,
        }
        for bkey, bmeta in BUCKET_META.items()
    ]

    summary = {
        "insurerCount": len(insurers_out),
        "positionCount": len(positions),
        "parM": _r2(total_par),
        "bacvM": _r2(total_bacv),
        "fairValueM": _r2(total_fv),
        "naic1BacvM": _r2(naic1),
        "naic2BacvM": _r2(naic2),
        "naic12BacvM": _r2(naic1 + naic2),
        "naic3PlusBacvM": _r2(naic3p),
        "naic1Pct": round(naic1 / total_bacv * 100.0, 1) if total_bacv else 0.0,
        "naic12Pct": round((naic1 + naic2) / total_bacv * 100.0, 1) if total_bacv else 0.0,
        "naic3PlusPct": round(naic3p / total_bacv * 100.0, 1) if total_bacv else 0.0,
        "realEstateBackedPct": round((total_bacv - by_bucket.get("neocloud_gpu", 0.0)) / total_bacv * 100.0, 2) if total_bacv else 0.0,
        "neocloudGpuPct": round(by_bucket.get("neocloud_gpu", 0.0) / total_bacv * 100.0, 2) if total_bacv else 0.0,
        "plrCount": plr_cnt,
        "plrBacvM": _r2(plr_m),
        "plrPct": round(plr_m / total_bacv * 100.0, 1) if total_bacv else 0.0,
        "mat2045PlusBacvM": _r2(mat45),
        "mat2045PlusPct": round(mat45 / total_bacv * 100.0, 1) if total_bacv else 0.0,
        "mat2045PlusExBeignetBacvM": _r2(mat45_ex_b),
        "mat2045PlusExBeignetPct": round(mat45_ex_b / total_bacv * 100.0, 1) if total_bacv else 0.0,
    }

    return {
        "insurers": insurers_out,
        "bucketBreakdown": bucket_breakdown,
        "naicBreakdown": naic_breakdown,
        "summary": summary,
    }


def build_dataset(source_path: Path, output_path: Path) -> dict[str, Any]:
    raw = json.loads(source_path.read_text(encoding="utf-8"))
    positions = normalize_positions(raw["records"])
    agg = compute_aggregates(positions)

    doc = {
        "schemaVersion": "1.0",
        "asOfDate": "2025-12-31",
        "q3UpdateDate": "2026-09-30",
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "reportRef": "reports/ai-credit-ledgers.html",
        "methodologyNote": (
            "Primary NAIC Statutory Annual Statement Schedule D Part 1 bond holdings across Corebridge (AGL), "
            "MetLife (MLIC), and Prudential (PICA) screened by issuer keywords and 6-character CUSIP prefixes "
            "(648 Schedule D Part 1 pages), paired with MetLife Q3 2026 Schedule D Part 3 acquisitions and NAIC "
            "designation migrations. Pre-cession general-account statutory carrying values (BACV); not investment advice."
        ),
        "expansionTargets2027": [
            {"insurer": "Athene Annuity & Life (Apollo)", "filing": "YE 2026 NAIC Annual Statement", "expectedWindow": "2027-03"},
            {"insurer": "Global Atlantic / Forethought (KKR)", "filing": "YE 2026 NAIC Annual Statement", "expectedWindow": "2027-03"},
            {"insurer": "Brighthouse Life Insurance", "filing": "YE 2026 NAIC Annual Statement", "expectedWindow": "2027-03"},
        ],
        **agg,
        "migrationWatch": Q3_2026_MIGRATION_WATCH,
        "positions": positions,
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return doc


def verify_dataset(dataset_path: Path) -> list[str]:
    errors: list[str] = []
    if not dataset_path.exists():
        return [f"Missing dataset: {dataset_path}"]
    doc = json.loads(dataset_path.read_text(encoding="utf-8"))
    positions = doc.get("positions", [])
    if not positions:
        return ["positions array is empty"]
    recomputed = compute_aggregates(positions)["summary"]
    stored = doc.get("summary", {})
    for key in ("positionCount", "bacvM", "fairValueM", "parM", "plrBacvM", "mat2045PlusBacvM"):
        if abs(float(recomputed[key]) - float(stored.get(key, -1))) > 0.05:
            errors.append(f"Summary mismatch for {key}: stored={stored.get(key)} vs recomputed={recomputed[key]}")
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build or reconcile data/insurer_schedule_d.json.")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--output", type=Path, default=OUTPUT_PATH)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args(argv)

    if args.verify_only:
        errs = verify_dataset(args.output)
        if errs:
            for e in errs:
                print(f"ERROR: {e}")
            return 1
        print(f"Verified {args.output.name}: exact reconciliation passed.")
        return 0

    doc = build_dataset(args.source, args.output)
    s = doc["summary"]
    print(
        f"Wrote {args.output}: {s['positionCount']} CUSIPs across {s['insurerCount']} insurers | "
        f"${s['bacvM']:.2f}M BACV | ${s['plrBacvM']:.2f}M PLR ({s['plrCount']} lots) | "
        f"{s['mat2045PlusPct']}% 2045+ ({s['mat2045PlusExBeignetPct']}% ex-Beignet)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
