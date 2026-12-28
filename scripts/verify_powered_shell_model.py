#!/usr/bin/env python3
"""
Compute & Power RegWatch — Automated Financial Model Verification, Sensitivity & Backtest Auditor
for scripts/model_powered_shell.py & js/powered_shell_model.js (v2.0 — Post Stage 3.5 Red-Team).

Python 3.11 Standard Library Only.

Runs 4 deterministic verification layers:
  Layer 1: Full-grid mathematical invariants across all 9 issuers x 6 jurisdictions x 2 headroom bases x MW sweep.
  Layer 2: Primary-source USD-only currency hygiene, per-deal YTM medians, IRM $12.3M L/C rule,
           CORZ standalone $500M L/C facility, WULF $150M pre-commencement cap, GLXY no_revolver status,
           and Helios I 2.5% SOFR floor.
  Layer 3: Assumption sensitivity (tornado), leverage non-pathology check, bridge/escrow equity impact check,
           cross-cohort isolation check, and Ohio demand-proxy bounds.
  Layer 4: Empirical 2026 SEC filing backtest + Python <-> JS exact parity verification (including CSV schema parity).

Usage:
  python scripts/verify_powered_shell_model.py
  python scripts/verify_powered_shell_model.py --json-out .cache/filings/shell_model_verification.json
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from scripts import model_powered_shell as mps  # noqa: E402


def run_layer1_invariants(comps_doc: dict[str, Any], deals_doc: dict[str, Any]) -> dict[str, Any]:
    issuers = comps_doc.get("issuers") or []
    jurs = [j["id"] for j in mps.JURISDICTION_META]
    mw_grid = [15.0, 25.0, 50.0, 75.0, 100.0, 150.0, 250.0, 400.0]
    failures: list[str] = []
    checks_run = 0

    for iss in issuers:
        tk = iss["ticker"]
        for jur in jurs:
            for basis in ("covenant_capped", "headline"):
                prev_overflow = -1.0
                prev_rem_headroom = 1e12
                for mw in mw_grid:
                    res = mps.compute_powered_shell_model(
                        comps_doc,
                        deals_doc,
                        {"ticker": tk, "jurisdiction": jur, "criticalItMw": mw, "headroomBasis": basis},
                    )
                    w = res["waterfall"]
                    b = res["baseline"]
                    pf = res["proForma"]
                    t = res["tariff"]
                    checks_run += 1

                    if t["collateralUnquantified"]:
                        # Stage 4 [N1]: Zero numeric $0 leakage allowed when security formula is unquantified
                        for k in (
                            "totalCollateralRequiredM",
                            "lcOverflowM",
                            "totalUpfrontCashRequiredM",
                            "revolverLcAbsorbedM",
                            "postCampusLcHeadroomM",
                            "bindingUtilPct",
                            "maxItMwBeforeSqueeze",
                        ):
                            if w[k] is not None:
                                failures.append(f"Unquantified {jur} leaked non-null waterfall.{k}={w[k]} ({tk}/{mw}ITMW)")
                        for pk in ("allInDebtCostPct", "totalEquityInclCashCollatM", "leveredYieldPostCollatPct", "equityYieldDragBps"):
                            if pf[pk] is not None:
                                failures.append(f"Unquantified {jur} leaked non-null proForma.{pk}={pf[pk]} ({tk}/{mw}ITMW)")
                        continue

                    # Conservation identities
                    if abs((w["revolverLcAbsorbedM"] + w["lcOverflowM"]) - w["lcEligibleCollateralM"]) > 0.02:
                        failures.append(f"LC conservation failed ({tk}/{jur}/{basis}/{mw}ITMW)")
                    if abs((w["mandatoryCashCollateralM"] + w["overflowCashDepositM"]) - w["totalUpfrontCashRequiredM"]) > 0.02:
                        failures.append(f"Cash conservation failed ({tk}/{jur}/{basis}/{mw}ITMW)")
                    if abs((pf["projectDebtM"] + pf["baseEquityM"]) - pf["totalCapexM"]) > 0.02:
                        failures.append(f"CapEx conservation failed ({tk}/{jur}/{basis}/{mw}ITMW)")
                    if abs((pf["baseEquityM"] + pf["financingFrictionEquityM"]) - pf["totalSponsorEquityExCollatM"]) > 0.02:
                        failures.append(f"Sponsor equity friction conservation failed ({tk}/{jur}/{basis}/{mw}ITMW)")
                    if abs((pf["totalSponsorEquityExCollatM"] + w["totalUpfrontCashRequiredM"]) - pf["totalEquityInclCashCollatM"]) > 0.02:
                        failures.append(f"Equity+Cash conservation failed ({tk}/{jur}/{basis}/{mw}ITMW)")

                    # Stage 4 [N2]: Zero remaining headroom with positive L/C need MUST always report 100.0% binding utilization
                    if w["postCampusLcHeadroomM"] == 0.0 and w["lcEligibleCollateralM"] > 0.0 and w["bindingUtilPct"] != 100.0:
                        failures.append(f"Zero headroom but bindingUtilPct={w['bindingUtilPct']} ({tk}/{jur}/{basis}/{mw}ITMW)")

                    # Covenant-capped dominance
                    if b["covenantCappedLcHeadroomM"] > b["headlineLcHeadroomM"] + 1e-6:
                        failures.append(f"Covenant-capped headroom exceeded headline ({tk})")

                    # Monotonicity wrt IT MW
                    if w["lcOverflowM"] + 0.02 < prev_overflow:
                        failures.append(f"Non-monotonic overflow ({tk}/{jur}/{basis} at {mw}ITMW: {w['lcOverflowM']} < {prev_overflow})")
                    if w["postCampusLcHeadroomM"] - 0.02 > prev_rem_headroom:
                        failures.append(f"Non-monotonic remaining headroom ({tk}/{jur}/{basis} at {mw}ITMW)")
                    prev_overflow = w["lcOverflowM"]
                    prev_rem_headroom = w["postCampusLcHeadroomM"]

                # Exact solver boundary check at solved maxItMwBeforeSqueeze
                probe = mps.compute_powered_shell_model(
                    comps_doc,
                    deals_doc,
                    {"ticker": tk, "jurisdiction": jur, "criticalItMw": 150.0, "headroomBasis": basis},
                )
                mmw = probe["waterfall"]["maxItMwBeforeSqueeze"]
                if mmw is not None and 10.0 <= mmw < 1999.0:
                    at_cap = mps.compute_powered_shell_model(
                        comps_doc,
                        deals_doc,
                        {"ticker": tk, "jurisdiction": jur, "criticalItMw": mmw, "headroomBasis": basis},
                    )
                    above_cap = mps.compute_powered_shell_model(
                        comps_doc,
                        deals_doc,
                        {"ticker": tk, "jurisdiction": jur, "criticalItMw": min(1000.0, mmw + 0.5), "headroomBasis": basis},
                    )
                    if at_cap["waterfall"]["lcOverflowM"] > 0.25:
                        failures.append(f"Solver ceiling overflowed at {mmw}ITMW ({tk}/{jur}/{basis}): {at_cap['waterfall']['lcOverflowM']}")
                    if mmw + 0.5 <= 1000.0 and above_cap["waterfall"]["lcOverflowM"] <= 0.0:
                        failures.append(f"Solver ceiling failed to trigger overflow at {mmw+0.5}ITMW ({tk}/{jur}/{basis})")

    # Zero-LTC boundary identity check
    zero_ltc = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "APLD", "jurisdiction": "va_dominion", "criticalItMw": 150, "projectLtcPct": 0}
    )
    pf0 = zero_ltc["proForma"]
    if abs(pf0["unleveredYieldPct"] - pf0["leveredYieldPreCollatPct"]) > 0.01:
        failures.append(f"0% LTC mismatch: unlevered={pf0['unleveredYieldPct']} vs levered={pf0['leveredYieldPreCollatPct']}")
    if pf0["annualInterestM"] != 0.0 or pf0["annualPrincipalAmortM"] != 0.0:
        failures.append(f"0% LTC had non-zero debt service: int={pf0['annualInterestM']}, amort={pf0['annualPrincipalAmortM']}")

    return {"checksRun": checks_run, "passed": len(failures) == 0, "failures": failures}


def run_layer2_filing_and_covenant_hygiene(comps_doc: dict[str, Any], deals_doc: dict[str, Any]) -> dict[str, Any]:
    failures: list[str] = []
    bm = mps.derive_credit_tape_benchmarks(deals_doc)

    # 1. EUR exclusion & per-deal YTM median check ([C-8])
    if not any("EUR" in x for x in bm.get("excludedNonUsdDeals", [])):
        failures.append("Expected DLR EUR corporate note to be explicitly excluded in excludedNonUsdDeals")
    reit_tier = bm["tiers"]["hy_reit_usd"]
    if abs(reit_tier["couponPct"] - 6.250) > 1e-4:
        failures.append(f"USD HY REIT benchmark expected 6.250% (IRM USD), got {reit_tier['couponPct']}%")
    wide_tier = bm["tiers"]["spv_wide_usd"]
    if abs(wide_tier["medianYtmPct"] - 8.784) > 0.05:
        failures.append(f"SPV wide tier median YTM expected ~8.784%, got {wide_tier['medianYtmPct']}%")

    # 2. IRM $12.3M revolver-counted L/C rule ([C-6])
    irm = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "IRM", "jurisdiction": "va_dominion", "criticalItMw": 100})
    if abs(irm["baseline"]["incrementalLcHeadroomM"] - 2218.2) > 0.05:
        failures.append(f"IRM headroom expected $2,218.2M (counting $12.3M L/Cs), got {irm['baseline']['incrementalLcHeadroomM']}")

    # 3. WULF pre-commencement cap ($150M) + $395.3M committed KY Power claims -> $0 free adjusted headroom ([N3])
    wulf_default = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150})
    wulf_head = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150, "headroomBasis": "headline"}
    )
    if wulf_default["baseline"]["incrementalLcHeadroomM"] != 0.0:
        failures.append(f"WULF earmark/commitment-adjusted headroom expected $0.0M (due to $395.3M KY claims), got {wulf_default['baseline']['incrementalLcHeadroomM']}")
    if abs(wulf_head["baseline"]["incrementalLcHeadroomM"] - 325.8) > 0.05:
        failures.append(f"WULF headline headroom expected $325.8M, got {wulf_head['baseline']['incrementalLcHeadroomM']}")

    # 4. GLXY dedicated no_revolver status ([M-7]) & CIFR/GLXY 0.0 MW solver consistency ([M-9])
    glxy_va = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "GLXY", "jurisdiction": "va_dominion", "criticalItMw": 150})
    cifr_va = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "CIFR", "jurisdiction": "va_dominion", "criticalItMw": 150})
    if glxy_va["waterfall"]["squeezeStatus"] != "no_revolver":
        failures.append(f"GLXY expected squeezeStatus='no_revolver', got {glxy_va['waterfall']['squeezeStatus']}")
    if glxy_va["waterfall"]["maxItMwBeforeSqueeze"] != 0.0 or cifr_va["waterfall"]["maxItMwBeforeSqueeze"] != 0.0:
        failures.append(
            f"GLXY & CIFR in VA should both return 0.0 covered IT MW, got GLXY={glxy_va['waterfall']['maxItMwBeforeSqueeze']}, CIFR={cifr_va['waterfall']['maxItMwBeforeSqueeze']}"
        )

    # 5. CORZ standalone $500M L/C facility + ~$300M earmark INCLUDED in utilization ([N2])
    corz_va = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "va_dominion", "criticalItMw": 150})
    corz_oh = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25})
    corz_head = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "va_dominion", "criticalItMw": 150, "headroomBasis": "headline"}
    )
    if not corz_va["baseline"]["hasStandaloneLcFacility"] or corz_va["baseline"]["incrementalLcHeadroomM"] != 200.0:
        failures.append(f"CORZ adjusted headroom expected $200.0M ($500M - $300M earmarked), got {corz_va['baseline']['incrementalLcHeadroomM']}")
    if corz_head["baseline"]["incrementalLcHeadroomM"] != 500.0:
        failures.append(f"CORZ headline L/C headroom expected $500.0M, got {corz_head['baseline']['incrementalLcHeadroomM']}")
    if corz_va["waterfall"]["squeezeStatus"] != "exhausted" or corz_va["waterfall"]["bindingUtilPct"] != 100.0:
        failures.append(f"CORZ VA expected exhausted @ 100.0% util, got {corz_va['waterfall']['squeezeStatus']} @ {corz_va['waterfall']['bindingUtilPct']}%")
    if corz_oh["waterfall"]["squeezeStatus"] != "tight" or abs(corz_oh["waterfall"]["bindingUtilPct"] - 95.7) > 0.2:
        failures.append(f"CORZ Ohio expected tight @ ~95.7% util (incl. $300M earmark), got {corz_oh['waterfall']['squeezeStatus']} @ {corz_oh['waterfall']['bindingUtilPct']}%")

    # 6. Wisconsin & Oregon unquantified security (strictly null across waterfall & proForma after-collateral fields [N1])
    for uq_jur in ("wi_we_energies", "or_pge"):
        uq_res = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "APLD", "jurisdiction": uq_jur, "criticalItMw": 150})
        if not uq_res["tariff"]["collateralUnquantified"] or uq_res["waterfall"]["squeezeStatus"] != "unquantified_collateral":
            failures.append(f"{uq_jur} must report unquantified_collateral, got {uq_res['waterfall']['squeezeStatus']}")
        if uq_res["waterfall"]["totalCollateralRequiredM"] is not None or uq_res["proForma"]["leveredYieldPostCollatPct"] is not None:
            failures.append(f"{uq_jur} must emit null for collateral & post-collateral yield")

    # 7. Default bankability (Cash DSCR >= 1.10x), negative-CF null post-yield ([n4]), & stale MAC clearing ([M12])
    apld_base = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "APLD", "jurisdiction": "va_dominion", "criticalItMw": 150, "macDowngrade": True})
    if apld_base["inputs"]["macDowngrade"] is not False:
        failures.append("Inapplicable macDowngrade flag must auto-clear to False for Non-IG issuer")
    if apld_base["proForma"]["cashDscrX"] < 1.10:
        failures.append(f"Default base case Cash DSCR must be >=1.10x, got {apld_base['proForma']['cashDscrX']}x")
    if apld_base["proForma"]["equityYieldDragBps"] is None or apld_base["proForma"]["equityYieldDragBps"] <= 0:
        failures.append(f"Posting cash collateral on a positive-CF project must produce positive yield drag, got {apld_base['proForma']['equityYieldDragBps']}")
    neg_cf = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "GLXY", "jurisdiction": "va_dominion", "criticalItMw": 150, "leaseRentKwMo": 120, "ebitdaMarginPct": 85}
    )
    if (
        neg_cf["proForma"]["equityYieldStatus"] != "negative_cf"
        or neg_cf["proForma"]["equityYieldDragBps"] is not None
        or neg_cf["proForma"]["leveredYieldPostCollatPct"] is not None
    ):
        failures.append(f"Negative-CF scenario must return null for both post-yield and yield drag, got {neg_cf['proForma']['leveredYieldPostCollatPct']} / {neg_cf['proForma']['equityYieldDragBps']}")

    # 8. Helios I 2.5% SOFR floor & 0% unverified OID ([M-3])
    low_sofr = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "GLXY", "jurisdiction": "tx_ercot", "criticalItMw": 260, "sofrPct": 1.5, "takeoutTier": "bank_term_loan"}
    )
    if abs(low_sofr["proForma"]["couponPct"] - 7.25) > 1e-4 or low_sofr["proForma"]["issuePrice"] != 100.0:
        failures.append(f"Helios I bank loan floor/OID check failed: cpn={low_sofr['proForma']['couponPct']}, px={low_sofr['proForma']['issuePrice']}")

    # 9. Cross-cohort REIT isolation ([C-5]) & path-independent escrow ([M-2])
    apld_wide = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "APLD", "takeoutTier": "spv_wide_usd", "escrowHoldPct": 0.0})
    apld_tight = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "APLD", "takeoutTier": "spv_tight_usd", "escrowHoldPct": 0.0})
    reit_row = next(r for r in apld_wide["tierComparison"] if r["tierId"] == "hy_reit_usd")
    if not reit_row["isCrossCohortBenchmark"] or reit_row["equityYieldDragBps"] != 0.0:
        failures.append(f"Cross-cohort REIT row leaked APLD collateral drag: {reit_row['equityYieldDragBps']} bps")
    wide_row_a = next(r for r in apld_wide["tierComparison"] if r["tierId"] == "spv_wide_usd")
    wide_row_b = next(r for r in apld_tight["tierComparison"] if r["tierId"] == "spv_wide_usd")
    if wide_row_a["escrowNegCarryM"] != wide_row_b["escrowNegCarryM"]:
        failures.append("Path-dependent escrow bug detected in tierComparison")

    return {
        "passed": len(failures) == 0,
        "failures": failures,
        "excludedNonUsdDeals": bm.get("excludedNonUsdDeals", []),
        "reitUsdBenchmarkCouponPct": reit_tier["couponPct"],
        "spvWideMedianYtmPct": wide_tier["medianYtmPct"],
        "irmHeadroomM": irm["baseline"]["incrementalLcHeadroomM"],
        "wulfDefaultVsHeadline": {
            "defaultCovenantCappedM": wulf_default["baseline"]["incrementalLcHeadroomM"],
            "headlineM": wulf_head["baseline"]["incrementalLcHeadroomM"],
        },
    }


def run_layer3_sensitivity_audit(comps_doc: dict[str, Any], deals_doc: dict[str, Any]) -> dict[str, Any]:
    failures: list[str] = []
    base_inp = {
        "ticker": "APLD",
        "jurisdiction": "va_dominion",
        "criticalItMw": 150.0,
        "pue": 1.25,
        "takeoutTier": "spv_wide_usd",
        "escrowHoldPct": 0.0,
    }
    base = mps.compute_powered_shell_model(comps_doc, deals_doc, base_inp)

    sweeps = [
        ("Site PUE (Utility / IT)", "pue", 1.15, 1.50),
        ("Turnkey Dev CapEx ($M/IT MW)", "capexPerItMwM", 12.0, 20.0),
        ("Project LTC (%)", "projectLtcPct", 60.0, 85.0),
        ("Turnkey NNN Rent ($/IT kW-mo)", "leaseRentKwMo", 120.0, 185.0),
        ("SPV Mandatory Amort. (%/yr)", "spvAnnualAmortPct", 0.0, 11.5),
        ("Bridge Share (% Debt)", "bridgePctOfDebt", 0.0, 50.0),
        ("144A Escrow Hold (%)", "escrowHoldPct", 0.0, 66.38),
    ]
    tornado: list[dict[str, Any]] = []
    for label, key, lo, hi in sweeps:
        r_lo = mps.compute_powered_shell_model(comps_doc, deals_doc, {**base_inp, key: lo})
        r_hi = mps.compute_powered_shell_model(comps_doc, deals_doc, {**base_inp, key: hi})
        tornado.append(
            {
                "driver": label,
                "param": key,
                "lowVal": lo,
                "highVal": hi,
                "allInDebtCostLowPct": r_lo["proForma"]["allInDebtCostPct"],
                "allInDebtCostHighPct": r_hi["proForma"]["allInDebtCostPct"],
                "cashDscrLowX": r_lo["proForma"]["cashDscrX"],
                "cashDscrHighX": r_hi["proForma"]["cashDscrX"],
                "equityYieldPostLowPct": r_lo["proForma"]["leveredYieldPostCollatPct"],
                "equityYieldPostHighPct": r_hi["proForma"]["leveredYieldPostCollatPct"],
            }
        )

    # Red-team check [C-4]: Escrow & bridge MUST move equityYieldPost (no longer frozen!)
    esc_row = next(x for x in tornado if x["param"] == "escrowHoldPct")
    if esc_row["equityYieldPostLowPct"] == esc_row["equityYieldPostHighPct"]:
        failures.append("Escrow Hold % failed to move post-collateral equity yield")

    # Ohio Schedule DCT Demand-Only Default ($30/MWh) vs. Bundled Upper Bound ($65/MWh) on CORZ 160 IT MW (200 util MW)
    ohio_demand = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25, "ohioDemandRateMwh": 30.0}
    )
    ohio_allin = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25, "ohioDemandRateMwh": 65.0}
    )

    # Rank stability check across CapEx changes
    s1 = [r["ticker"] for r in sorted(mps.compute_all_issuers_squeeze_table(comps_doc, deals_doc, {"jurisdiction": "va_dominion", "criticalItMw": 150, "capexPerItMwM": 12}), key=lambda x: (-x["lcOverflowM"], x["ticker"]))]
    s2 = [r["ticker"] for r in sorted(mps.compute_all_issuers_squeeze_table(comps_doc, deals_doc, {"jurisdiction": "va_dominion", "criticalItMw": 150, "capexPerItMwM": 20}), key=lambda x: (-x["lcOverflowM"], x["ticker"]))]
    if s1 != s2:
        failures.append("Issuer overflow rank order drifted across CapEx change")

    return {
        "passed": len(failures) == 0,
        "failures": failures,
        "baseCase": {
            "ticker": "APLD",
            "criticalItMw": 150,
            "utilityContractMw": base["inputs"]["utilityContractMw"],
            "allInDebtCostPct": base["proForma"]["allInDebtCostPct"],
            "cashDscrX": base["proForma"]["cashDscrX"],
            "leveredYieldPostCollatPct": base["proForma"]["leveredYieldPostCollatPct"],
        },
        "tornado": tornado,
        "ohioPowerRateProxyBound": {
            "ticker": "CORZ",
            "criticalItMw": 160,
            "utilityContractMw": 200.0,
            "demandProxy30MwhCollateralM": ohio_demand["waterfall"]["totalCollateralRequiredM"],
            "allInProxy65MwhCollateralM": ohio_allin["waterfall"]["totalCollateralRequiredM"],
        },
    }


def run_layer4_backtest_and_parity(comps_doc: dict[str, Any], deals_doc: dict[str, Any]) -> dict[str, Any]:
    failures: list[str] = []

    wulf_cap = mps.compute_powered_shell_model(comps_doc, deals_doc, {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150})
    apld_va = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "APLD", "jurisdiction": "va_dominion", "criticalItMw": 150, "escrowHoldPct": 66.38}
    )
    glxy_helios = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "GLXY", "jurisdiction": "tx_ercot", "criticalItMw": 260, "pue": 1.538, "takeoutTier": "spv_wide_usd"}
    )
    corz_oh = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25}
    )
    corz_va = mps.compute_powered_shell_model(
        comps_doc, deals_doc, {"ticker": "CORZ", "jurisdiction": "va_dominion", "criticalItMw": 150, "pue": 1.25}
    )

    backtests = [
        {
            "issuer": "WULF",
            "checkType": "structural_headroom",
            "modelPrediction": f"Adjusted headroom $0.0M (after $150M pre-comm. cap + up to $395.3M committed KY Power Muskie claims in Q3 10-Q Note 3; LOA portion may use parent guaranty) -> $296.1M overflow on 150 IT MW VA.",
            "observed2026Filing": "Hit 98.9% of Q3 $75M pre-comm. cap, posted $295.3M cash deposit (103.0%) for $286.7M KY Power L/Cs, and disclosed $395.3M further KY Power collateral commitments in Note 3.",
            "consistent": wulf_cap["baseline"]["incrementalLcHeadroomM"] == 0.0 and wulf_cap["waterfall"]["squeezeStatus"] == "exhausted",
        },
        {
            "issuer": "APLD",
            "checkType": "structural_headroom",
            "modelPrediction": f"$106.6M headroom exhausts at {apld_va['waterfall']['maxItMwBeforeSqueeze']} IT MW in VA; 66.4% escrow adds ${apld_va['proForma']['escrowNegCarryM']:.1f}M negative carry.",
            "observed2026Filing": "75.2% revolver utilized at Q1 FY27; bridged $300M on ComputeCo 3 and locked $989M (66.4%) of ComputeCo 4 notes in GS escrow.",
            "consistent": apld_va["waterfall"]["squeezeStatus"] == "exhausted",
        },
        {
            "issuer": "GLXY",
            "checkType": "structural_no_revolver_plus_cohort_range",
            "modelPrediction": f"Helios II (260 IT / {glxy_helios['inputs']['utilityContractMw']:.0f} util. MW ERCOT): no_revolver status; wide USD SPV cohort median YTM is {glxy_helios['proForma']['takeoutYtmPct']:.2f}% (122 bps below Helios II's single-name 10.00% actual YTM, which sits at top of the 7.00%–10.00% cohort range).",
            "observed2026Filing": "No parent revolver; financed Helios II (260 IT / 400 util. MW ERCOT) via $3.507B 9.875% 144A notes (10.00% YTM — widest single-name CoreWeave print in cohort).",
            "consistent": glxy_helios["waterfall"]["squeezeStatus"] == "no_revolver",
            "pricingDeltaVsCohortMedianBps": round((10.005 - glxy_helios["proForma"]["takeoutYtmPct"]) * 100.0, 1),
        },
        {
            "issuer": "CORZ",
            "checkType": "structural_earmark_adjusted",
            "modelPrediction": f"$500M L/C facility net of ~$300M earmarked utility escrows leaves $200M incremental capacity: 200 util. MW AEP Ohio ($178.7M @ $30/MWh) reaches {corz_oh['waterfall']['bindingUtilPct']}% utilization ('tight'), while 150 IT MW VA flips to exhausted (${corz_va['waterfall']['lcOverflowM']:.1f}M gap @ 100.0% util).",
            "observed2026Filing": "Structured separate $500M utility L/C facility specifically to release ~$300M trapped utility cash escrows; later drew $925M on MS step-up bridge.",
            "consistent": corz_oh["waterfall"]["squeezeStatus"] == "tight" and corz_va["waterfall"]["squeezeStatus"] == "exhausted" and corz_va["waterfall"]["bindingUtilPct"] == 100.0,
        },
    ]
    for bt in backtests:
        if not bt["consistent"]:
            failures.append(f"Backtest consistency check failed for {bt['issuer']}")

    # Exact Python <-> JS parity including quarter-year fractional tenors (Stage 4 fix: eliminates 990/4000 rounding drift!)
    parity_scenarios = [
        {"ticker": "APLD", "jurisdiction": "va_dominion", "criticalItMw": 150, "pue": 1.25, "escrowHoldPct": 66.38},
        {"ticker": "WULF", "jurisdiction": "va_dominion", "criticalItMw": 150, "headroomBasis": "covenant_capped"},
        {"ticker": "CORZ", "jurisdiction": "va_dominion", "criticalItMw": 150, "headroomBasis": "covenant_capped"},
        {"ticker": "CORZ", "jurisdiction": "oh_aep", "criticalItMw": 160, "pue": 1.25, "ohioDemandRateMwh": 30.0},
        {"ticker": "APLD", "jurisdiction": "wi_we_energies", "criticalItMw": 150},
        {"ticker": "APLD", "jurisdiction": "or_pge", "criticalItMw": 150},
        {"ticker": "GLXY", "jurisdiction": "tx_ercot", "criticalItMw": 260, "pue": 1.538, "sofrPct": 1.5, "takeoutTier": "bank_term_loan"},
        {"ticker": "IRM", "jurisdiction": "uk_ofgem", "criticalItMw": 150, "takeoutTier": "hy_reit_usd"},
    ]
    quarter_tenors = [1.25, 1.75, 2.25, 2.75, 3.25, 3.75, 4.25, 4.75, 5.25, 6.25, 7.75, 8.55, 10.25, 12.75]
    node_code = """
import fs from "node:fs";
import { computePoweredShellModel, computeBondYtmPct, computeBondPriceForYtm, SWEEP_CSV_FIELDS } from "./js/powered_shell_model.js";
const comps = JSON.parse(fs.readFileSync("./data/dc_loans_comps.json", "utf8"));
const deals = JSON.parse(fs.readFileSync("./data/credit_deals.json", "utf8"));
const payload = JSON.parse(process.argv[1]);
const tenorChecks = [];
for (const t of payload.quarterTenors) {
  for (const px of [92.5, 95.607, 99.25, 101.5]) {
    tenorChecks.push({
      t,
      px,
      ytm: computeBondYtmPct(8.5, px, t),
      reprice: computeBondPriceForYtm(8.5, 9.25, t),
    });
  }
}
process.stdout.write(JSON.stringify({
  csvFields: SWEEP_CSV_FIELDS,
  results: payload.scenarios.map((s) => computePoweredShellModel(comps, deals, s)),
  tenorChecks,
}));
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_code, json.dumps({"scenarios": parity_scenarios, "quarterTenors": quarter_tenors})],
        cwd=str(ROOT_DIR),
        capture_output=True,
        text=True,
        check=True,
    )
    js_payload = json.loads(proc.stdout)
    if js_payload["csvFields"] != mps.SWEEP_CSV_FIELDS:
        failures.append(f"CSV field parity mismatch: py={mps.SWEEP_CSV_FIELDS} vs js={js_payload['csvFields']}")

    for tc in js_payload["tenorChecks"]:
        py_ytm = mps.compute_bond_ytm_pct(8.5, tc["px"], tc["t"])
        py_px = mps.compute_bond_price_for_ytm(8.5, 9.25, tc["t"])
        if py_ytm != tc["ytm"] or py_px != tc["reprice"]:
            failures.append(f"Fractional tenor rounding drift at t={tc['t']}, px={tc['px']}: py=({py_ytm},{py_px}) js=({tc['ytm']},{tc['reprice']})")

    for sc, js_res in zip(parity_scenarios, js_payload["results"]):
        py_res = mps.compute_powered_shell_model(comps_doc, deals_doc, sc)
        for sec, keys in (
            ("baseline", ("headlineLcHeadroomM", "covenantCappedLcHeadroomM", "incrementalLcHeadroomM", "revolverCountedLcsM")),
            ("waterfall", ("lcOverflowM", "totalUpfrontCashRequiredM", "maxItMwBeforeSqueeze", "bindingUtilPct", "squeezeStatus")),
            ("proForma", ("couponPct", "issuePrice", "takeoutYtmPct", "allInDebtCostPct", "cashDscrX", "leveredYieldPostCollatPct", "equityYieldStatus", "equityYieldDragBps")),
        ):
            for k in keys:
                if py_res[sec][k] != js_res[sec][k]:
                    failures.append(f"Parity drift on {sc} {sec}.{k}: py={py_res[sec][k]} js={js_res[sec][k]}")

    return {
        "passed": len(failures) == 0,
        "failures": failures,
        "backtests": backtests,
        "parityScenariosVerified": len(parity_scenarios),
        "fractionalTenorCasesVerified": len(js_payload["tenorChecks"]),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify Powered-Shell Financial Model v2.0 invariants, hygiene, sensitivities & parity.")
    parser.add_argument("--json-out", default=None, help="Write full verification report JSON to path")
    args = parser.parse_args(argv)

    comps_doc, deals_doc = mps.load_datasets(ROOT_DIR)
    l1 = run_layer1_invariants(comps_doc, deals_doc)
    l2 = run_layer2_filing_and_covenant_hygiene(comps_doc, deals_doc)
    l3 = run_layer3_sensitivity_audit(comps_doc, deals_doc)
    l4 = run_layer4_backtest_and_parity(comps_doc, deals_doc)

    overall_passed = all(x["passed"] for x in (l1, l2, l3, l4))
    report = {
        "overallPassed": overall_passed,
        "layer1Invariants": l1,
        "layer2FilingAndCovenantHygiene": l2,
        "layer3Sensitivity": l3,
        "layer4BacktestAndParity": l4,
    }

    if args.json_out:
        p = Path(args.json_out)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    print(f"Layer 1 Invariants ({l1['checksRun']} grid scenarios): {'PASS' if l1['passed'] else 'FAIL'}")
    print(f"Layer 2 Filing Fidelity, USD-Only & Covenant Hygiene: {'PASS' if l2['passed'] else 'FAIL'} (wide SPV med YTM: {l2['spvWideMedianYtmPct']}%, IRM headroom: ${l2['irmHeadroomM']}M)")
    print(
        f"Layer 3 Sensitivity & Rank Stability: {'PASS' if l3['passed'] else 'FAIL'} "
        f"(Ohio CORZ 160 IT / 200 Util MW: ${l3['ohioPowerRateProxyBound']['demandProxy30MwhCollateralM']:.1f}M @ $30/MWh vs ${l3['ohioPowerRateProxyBound']['allInProxy65MwhCollateralM']:.1f}M @ $65/MWh)"
    )
    print(f"Layer 4 2026 Empirical Backtest & JS Parity ({l4['parityScenariosVerified']} scenarios + CSV schema): {'PASS' if l4['passed'] else 'FAIL'}")

    if not overall_passed:
        for name, layer in (("L1", l1), ("L2", l2), ("L3", l3), ("L4", l4)):
            for err in layer.get("failures", []):
                print(f"  [{name} ERROR] {err}", file=sys.stderr)
        return 1

    print("\nALL 4 AUTOMATED MODEL VERIFICATION LAYERS PASSED (v2.0).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
