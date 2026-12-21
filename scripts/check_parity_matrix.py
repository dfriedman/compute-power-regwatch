#!/usr/bin/env python3
"""
Pre-Draft Entity & Bucket Parity Matrix Checker (Stage 2.5 — Harness v2.5).

Mechanically prevents cross-issuer bucketing asymmetry, single-issuer
overgeneralization, omitted cohort members, and undisclosed basis/period
mismatches BEFORE prose drafting begins.

Zero external dependencies (Python 3.11 stdlib only).

Usage:
    python scripts/check_parity_matrix.py \
        --matrix path/to/entity_parity_matrix.json \
        --evidence-json path/to/topic_evidence.json \
        --out path/to/parity_audit.json \
        --md-out path/to/parity_summary.md
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path
from typing import Any

UNDISCLOSED_TOKENS = {"not_disclosed", "undisclosed", "not_stated", "none"}
NOT_APPLICABLE_TOKENS = {"not_applicable", "n/a"}


def _collect_valid_quote_refs(
    deals_doc: dict[str, Any] | None = None,
    evidence_doc: dict[str, Any] | None = None,
) -> tuple[set[str], set[str], dict[str, str], dict[str, dict[str, Any]]]:
    """Return (valid_quote_refs, expected_entity_ids, quote_texts_by_ref, doc_meta_by_id) from credit_deals.json and/or topic evidence JSON."""
    valid_refs: set[str] = set()
    expected_entities: set[str] = set()
    quote_texts: dict[str, str] = {}
    doc_meta: dict[str, dict[str, Any]] = {}

    if isinstance(deals_doc, dict):
        for deal in deals_doc.get("deals") or []:
            did = str(deal.get("id") or "").strip()
            ticker = str(deal.get("ticker") or "").strip()
            if ticker:
                expected_entities.add(ticker)
            if did:
                all_q: list[str] = []
                for qk, qv in (deal.get("source_quotes") or {}).items():
                    ref = f"{did}:{qk}"
                    qstr = str(qv or "")
                    valid_refs.add(ref)
                    quote_texts[ref] = qstr
                    all_q.append(qstr)
                if deal.get("use_of_proceeds_quote"):
                    ref = f"{did}:use_of_proceeds_quote"
                    qstr = str(deal.get("use_of_proceeds_quote") or "")
                    valid_refs.add(ref)
                    quote_texts[ref] = qstr
                    all_q.append(qstr)
                doc_meta[did] = {"ticker": ticker, "combined_text": " ".join(all_q).lower()}

    if isinstance(evidence_doc, dict):
        for doc in evidence_doc.get("documents") or []:
            doc_id = str(doc.get("doc_id") or "").strip()
            ticker = str(doc.get("ticker") or "").strip()
            if ticker:
                expected_entities.add(ticker)
            if doc_id:
                all_q = []
                for qk, qv in (doc.get("quotes") or {}).items():
                    ref = f"{doc_id}:{qk}"
                    qstr = str(qv or "")
                    valid_refs.add(ref)
                    quote_texts[ref] = qstr
                    all_q.append(qstr)
                doc_meta[doc_id] = {"ticker": ticker, "combined_text": " ".join(all_q).lower()}

    return valid_refs, expected_entities, quote_texts, doc_meta


def _doc_grounded_for_entity(
    doc_id: str,
    entity_id: str,
    doc_meta: dict[str, dict[str, Any]],
    *,
    source_doc_ids: set[str] | None = None,
    entity_aliases: list[str] | None = None,
) -> tuple[bool, str]:
    """Verify a cited doc_id actually belongs to or mentions the entity (prevents copy-paste footnote attribution)."""
    if source_doc_ids is not None:
        if doc_id not in source_doc_ids:
            return False, f"doc_id '{doc_id}' is not in declared source_doc_ids {sorted(source_doc_ids)}"
        return True, ""
    meta = doc_meta.get(doc_id)
    if not meta:
        return True, ""
    tokens = [entity_id] + [a for a in (entity_aliases or []) if a]
    ticker_l = str(meta.get("ticker") or "").strip().lower()
    doc_l = doc_id.lower()
    combined = meta.get("combined_text") or ""
    for tok in tokens:
        tl = tok.strip().lower()
        if not tl:
            continue
        if tl == ticker_l or tl in doc_l or tl in combined:
            return True, ""
    return False, (
        f"doc_id '{doc_id}' (ticker='{meta.get('ticker') or 'n/a'}') never mentions entity '{entity_id}' "
        "in its audited quotes or identifier (possible cross-entity copy-paste)."
    )


def _is_not_applicable(val: Any) -> bool:
    if val is None:
        return False
    return str(val).strip().lower() in NOT_APPLICABLE_TOKENS


def _is_undisclosed(val: Any) -> bool:
    if val is None:
        return True
    s = str(val).strip().lower()
    return s in UNDISCLOSED_TOKENS or s in NOT_APPLICABLE_TOKENS


def check_parity_matrix(
    matrix_doc: dict[str, Any],
    *,
    deals_doc: dict[str, Any] | None = None,
    evidence_doc: dict[str, Any] | None = None,
    require_all_source_entities: bool = True,
) -> dict[str, Any]:
    """Validate an entity & bucket parity matrix and build cohort truth tables."""
    violations: list[dict[str, Any]] = []
    disclosures_required: list[dict[str, Any]] = []

    if not isinstance(matrix_doc, dict):
        return {
            "passed": False,
            "violation_count": 1,
            "violations": [{"kind": "INVALID_SCHEMA", "message": "Parity matrix root must be a JSON object."}],
            "cohort_truth_tables": {},
            "scope_disclosures_required": [],
        }

    compared_attrs = [str(a) for a in (matrix_doc.get("compared_attributes") or []) if str(a).strip()]
    directional_attrs = {str(a) for a in (matrix_doc.get("directional_attributes") or []) if str(a).strip()}
    declared_buckets = {str(b) for b in (matrix_doc.get("declared_buckets") or []) if str(b).strip()}
    entities = matrix_doc.get("entities") or []
    cohort_claims = matrix_doc.get("cohort_claims") or []
    basis_assertions = matrix_doc.get("basis_assertions") or []

    if not isinstance(entities, list) or not entities:
        violations.append({"kind": "EMPTY_ENTITIES", "message": "Parity matrix must list at least one entity."})
        return {
            "passed": False,
            "violation_count": len(violations),
            "violations": violations,
            "cohort_truth_tables": {},
            "scope_disclosures_required": [],
        }

    valid_refs, expected_entities, quote_texts, doc_meta = _collect_valid_quote_refs(deals_doc=deals_doc, evidence_doc=evidence_doc)
    enforce_quote_refs = bool(valid_refs)

    seen_ids: set[str] = set()
    by_cohort: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for idx, ent in enumerate(entities):
        eid = str(ent.get("entity_id") or "").strip()
        cohort = str(ent.get("cohort") or "").strip()
        if not eid:
            violations.append({"kind": "MISSING_ENTITY_ID", "message": f"entities[{idx}] missing entity_id."})
            continue
        if eid in seen_ids:
            violations.append({"kind": "DUPLICATE_ENTITY", "entity_id": eid, "message": f"Duplicate entity_id '{eid}'."})
        seen_ids.add(eid)
        if not cohort:
            violations.append({"kind": "MISSING_COHORT", "entity_id": eid, "message": f"Entity '{eid}' missing cohort."})
        else:
            by_cohort[cohort].append(ent)

        attrs = ent.get("attributes")
        if not isinstance(attrs, dict):
            violations.append({"kind": "MISSING_ATTRIBUTES_MAP", "entity_id": eid, "message": f"Entity '{eid}' missing attributes dict."})
            attrs = {}
        raw_sdocs = ent.get("source_doc_ids")
        ent_source_docs: set[str] | None = (
            {str(d).strip() for d in raw_sdocs if str(d).strip()} if isinstance(raw_sdocs, list) and raw_sdocs else None
        )
        ent_aliases = [str(a).strip() for a in (ent.get("entity_aliases") or []) if str(a).strip()]

        # 1. Attribute parity & quote-lock
        for attr in compared_attrs:
            if attr not in attrs:
                violations.append(
                    {
                        "kind": "MISSING_ATTRIBUTE",
                        "entity_id": eid,
                        "attribute": attr,
                        "message": f"Entity '{eid}' omits compared attribute '{attr}' (use explicit 'not_disclosed' when absent).",
                    }
                )
                continue
            entry = attrs[attr]
            if isinstance(entry, dict):
                val = entry.get("value")
                qref = entry.get("quote_ref")
                beneficiary = str(entry.get("beneficiary") or "").strip()
                subj_tokens = [str(t).strip() for t in (entry.get("subject_tokens") or []) if str(t).strip()]
            else:
                val = entry
                qref = None
                beneficiary = ""
                subj_tokens = []

            if not _is_undisclosed(val):
                if not qref or not isinstance(qref, str) or ":" not in qref:
                    violations.append(
                        {
                            "kind": "UNQUOTED_ATTRIBUTE",
                            "entity_id": eid,
                            "attribute": attr,
                            "value": val,
                            "message": f"Entity '{eid}' asserts {attr}='{val}' without a valid 'doc_id:quote_key' quote_ref.",
                        }
                    )
                elif enforce_quote_refs and qref not in valid_refs:
                    violations.append(
                        {
                            "kind": "DANGLING_QUOTE_REF",
                            "entity_id": eid,
                            "attribute": attr,
                            "quote_ref": qref,
                            "message": f"Entity '{eid}' attribute '{attr}' references unknown quote_ref '{qref}'.",
                        }
                    )
                else:
                    q_doc_id = qref.split(":", 1)[0]
                    doc_ok, doc_reason = _doc_grounded_for_entity(
                        q_doc_id,
                        eid,
                        doc_meta,
                        source_doc_ids=ent_source_docs,
                        entity_aliases=ent_aliases,
                    )
                    if not doc_ok:
                        violations.append(
                            {
                                "kind": "ENTITY_DOC_MISMATCH",
                                "entity_id": eid,
                                "attribute": attr,
                                "quote_ref": qref,
                                "message": f"Entity '{eid}' attribute '{attr}' cites '{qref}', but {doc_reason}",
                            }
                        )
                    elif subj_tokens and qref in quote_texts:
                        q_low = quote_texts[qref].lower()
                        if not any(tok.lower() in q_low for tok in subj_tokens):
                            violations.append(
                                {
                                    "kind": "QUOTE_SUBJECT_MISMATCH",
                                    "entity_id": eid,
                                    "attribute": attr,
                                    "quote_ref": qref,
                                    "subject_tokens": subj_tokens,
                                    "message": (
                                        f"Entity '{eid}' attribute '{attr}' cites '{qref}', whose quote text contains none "
                                        f"of the required subject_tokens {subj_tokens} (possible misattributed quote)."
                                    ),
                                }
                            )
                if attr in directional_attrs and not beneficiary:
                    violations.append(
                        {
                            "kind": "MISSING_BENEFICIARY",
                            "entity_id": eid,
                            "attribute": attr,
                            "value": val,
                            "message": (
                                f"Entity '{eid}' asserts directional attribute '{attr}'='{val}' without specifying "
                                "'beneficiary' (e.g. 'tenant', 'landlord', 'lender_noteholders', 'mixed')."
                            ),
                        }
                    )

        # 2. Borderline bucket reclassifications must have symmetric bounds computed
        for bidx, br in enumerate(ent.get("borderline_reclassifications") or []):
            cur_b = str(br.get("current_bucket") or "")
            alt_b = str(br.get("alternate_bucket") or "")
            if declared_buckets and cur_b and cur_b not in declared_buckets:
                violations.append(
                    {
                        "kind": "UNDECLARED_BUCKET",
                        "entity_id": eid,
                        "bucket": cur_b,
                        "message": f"Entity '{eid}' borderline item [{bidx}] uses undeclared current_bucket '{cur_b}'.",
                    }
                )
            if declared_buckets and alt_b and alt_b not in declared_buckets:
                violations.append(
                    {
                        "kind": "UNDECLARED_BUCKET",
                        "entity_id": eid,
                        "bucket": alt_b,
                        "message": f"Entity '{eid}' borderline item [{bidx}] uses undeclared alternate_bucket '{alt_b}'.",
                    }
                )
            if br.get("symmetric_bound_computed") is not True:
                violations.append(
                    {
                        "kind": "UNBOUNDED_BORDERLINE_BUCKET",
                        "entity_id": eid,
                        "item": br.get("item"),
                        "message": (
                            f"Entity '{eid}' has borderline bucket item '{br.get('item')}' "
                            f"({cur_b} vs. {alt_b}) without symmetric_bound_computed=true in Stage 2."
                        ),
                    }
                )
            bqref = br.get("quote_ref")
            if enforce_quote_refs and bqref and bqref not in valid_refs:
                violations.append(
                    {
                        "kind": "DANGLING_QUOTE_REF",
                        "entity_id": eid,
                        "quote_ref": bqref,
                        "message": f"Entity '{eid}' borderline item references unknown quote_ref '{bqref}'.",
                    }
                )
            disclosures_required.append(
                {
                    "kind": "SYMMETRIC_BUCKET_BOUND",
                    "entity_id": eid,
                    "detail": f"Report both headline ({cur_b}) and symmetric bound ({alt_b}) for '{br.get('item')}'.",
                }
            )

        # 3. Stock vs. flow disclosures
        flows = ent.get("intra_period_or_post_period_flows") or []
        if flows and str(ent.get("stock_or_flow") or "") == "quarter_end_stock":
            disclosures_required.append(
                {
                    "kind": "STOCK_VS_FLOW_CAVEAT",
                    "entity_id": eid,
                    "detail": (
                        f"Entity '{eid}' is a quarter-end stock snapshot with {len(flows)} intra-/post-period flow item(s); "
                        "do not infer flow absence from period-end balance alone."
                    ),
                }
            )

    # 4. Entity completeness vs. source dataset
    if require_all_source_entities and expected_entities:
        missing_ents = sorted(expected_entities - seen_ids)
        for me in missing_ents:
            violations.append(
                {
                    "kind": "MISSING_ENTITY",
                    "entity_id": me,
                    "message": f"Source dataset entity '{me}' is missing from the parity matrix.",
                }
            )

    # 5. Cohort-level truth tables & period/basis consistency checks
    cohort_truth_tables: dict[str, dict[str, Any]] = {}
    for cohort, members in sorted(by_cohort.items()):
        periods = sorted({str(m.get("period_end") or "undisclosed") for m in members})
        bases = sorted({str(m.get("measurement_basis") or "undisclosed") for m in members})
        if len(periods) > 1:
            disclosures_required.append(
                {
                    "kind": "MIXED_PERIOD_END",
                    "cohort": cohort,
                    "detail": f"Cohort '{cohort}' mixes period_end dates ({', '.join(periods)}); disclose in Scope/table notes.",
                }
            )
        if len(bases) > 1:
            disclosures_required.append(
                {
                    "kind": "MIXED_MEASUREMENT_BASIS",
                    "cohort": cohort,
                    "detail": f"Cohort '{cohort}' mixes measurement bases ({', '.join(bases)}); never subtract or compare without normalizing.",
                }
            )

        attr_summary: dict[str, Any] = {}
        for attr in compared_attrs:
            buckets: dict[str, list[str]] = defaultdict(list)
            benef_buckets: dict[str, list[str]] = defaultdict(list)
            for m in members:
                raw_entry = (m.get("attributes") or {}).get(attr)
                val = raw_entry.get("value") if isinstance(raw_entry, dict) else raw_entry
                benef = str(raw_entry.get("beneficiary") or "").strip() if isinstance(raw_entry, dict) else ""
                if _is_not_applicable(val):
                    norm_val = "not_applicable"
                elif _is_undisclosed(val):
                    norm_val = "not_disclosed"
                else:
                    norm_val = str(val)
                buckets[norm_val].append(str(m.get("entity_id")))
                if benef:
                    benef_buckets[benef].append(str(m.get("entity_id")))
            distinct_vals = sorted(buckets.keys())
            if len(members) == 1:
                status = "SINGLE_ENTITY"
            else:
                is_uniform = len(distinct_vals) == 1 and distinct_vals[0] not in ("not_disclosed", "not_applicable")
                status = "UNIFORM" if is_uniform else "MIXED"
            attr_info: dict[str, Any] = {
                "status": status,
                "member_count": len(members),
                "distribution": {k: sorted(v) for k, v in sorted(buckets.items())},
            }
            if benef_buckets:
                attr_info["beneficiary_distribution"] = {k: sorted(v) for k, v in sorted(benef_buckets.items())}
            attr_summary[attr] = attr_info
        cohort_truth_tables[cohort] = {
            "member_count": len(members),
            "entities": sorted(str(m.get("entity_id")) for m in members),
            "period_ends": periods,
            "measurement_bases": bases,
            "attributes": attr_summary,
        }

    # 6. Anti-Overgeneralization Gate on declared cohort_claims
    for cidx, claim in enumerate(cohort_claims):
        cid = str(claim.get("claim_id") or f"claim_{cidx}")
        cohort = str(claim.get("cohort") or "")
        attr = str(claim.get("attribute") or "")
        scope = str(claim.get("asserted_scope") or "").lower()
        expected_val = str(claim.get("expected_matching_value") or "")

        if cohort not in cohort_truth_tables:
            violations.append(
                {
                    "kind": "UNKNOWN_CLAIM_COHORT",
                    "claim_id": cid,
                    "message": f"Claim '{cid}' references unknown cohort '{cohort}'.",
                }
            )
            continue
        ct = cohort_truth_tables[cohort]
        if attr not in ct["attributes"]:
            violations.append(
                {
                    "kind": "UNKNOWN_CLAIM_ATTRIBUTE",
                    "claim_id": cid,
                    "message": f"Claim '{cid}' references undeclared attribute '{attr}'.",
                }
            )
            continue

        dist = ct["attributes"][attr]["distribution"]
        matching_entities = dist.get(expected_val, [])
        total_members = ct["member_count"]

        if scope in ("all", "uniform"):
            if len(matching_entities) != total_members:
                non_matching = {k: v for k, v in dist.items() if k != expected_val}
                violations.append(
                    {
                        "kind": "COHORT_OVERGENERALIZATION",
                        "claim_id": cid,
                        "cohort": cohort,
                        "attribute": attr,
                        "message": (
                            f"Claim '{cid}' asserts '{attr}={expected_val}' holds for ALL {total_members} "
                            f"members of '{cohort}', but only {len(matching_entities)}/{total_members} match "
                            f"(non-matching: {non_matching}). Narrow the scope or state exact count."
                        ),
                    }
                )
        elif scope == "partial":
            stated_cnt = claim.get("stated_count")
            stated_tot = claim.get("total_in_cohort")
            if stated_cnt is not None and int(stated_cnt) != len(matching_entities):
                violations.append(
                    {
                        "kind": "COHORT_COUNT_MISMATCH",
                        "claim_id": cid,
                        "cohort": cohort,
                        "attribute": attr,
                        "message": (
                            f"Claim '{cid}' states {stated_cnt} members match '{attr}={expected_val}' in '{cohort}', "
                            f"but parity matrix shows {len(matching_entities)} ({matching_entities})."
                        ),
                    }
                )
            if stated_tot is not None and int(stated_tot) != total_members:
                violations.append(
                    {
                        "kind": "COHORT_COUNT_MISMATCH",
                        "claim_id": cid,
                        "cohort": cohort,
                        "attribute": attr,
                        "message": (
                            f"Claim '{cid}' states total_in_cohort={stated_tot} for '{cohort}', "
                            f"but parity matrix contains {total_members} entities ({ct['entities']})."
                        ),
                    }
                )

        exp_benef = str(claim.get("expected_beneficiary") or "").strip()
        if exp_benef:
            bdist = ct["attributes"][attr].get("beneficiary_distribution") or {}
            b_matched = bdist.get(exp_benef, [])
            if set(b_matched) != set(matching_entities):
                violations.append(
                    {
                        "kind": "BENEFICIARY_DIRECTION_MISMATCH",
                        "claim_id": cid,
                        "cohort": cohort,
                        "attribute": attr,
                        "expected_beneficiary": exp_benef,
                        "message": (
                            f"Claim '{cid}' asserts beneficiary='{exp_benef}' for '{attr}' in '{cohort}', "
                            f"but beneficiary distribution is {bdist} vs. matching entities {matching_entities}."
                        ),
                    }
                )

    # 7. Basis-Compatibility Assertions (v2.6 — catches mixed-basis bounds & undisclosed mixed-basis sums)
    for bidx, ba in enumerate(basis_assertions):
        mid = str(ba.get("metric_id") or f"basis_{bidx}")
        op = str(ba.get("operation") or "").strip().lower()
        disclosed = ba.get("basis_mismatch_disclosed") is True
        if op == "ratio":
            nb = str(ba.get("numerator_basis") or "").strip()
            db = str(ba.get("denominator_basis") or "").strip()
            direction = str(ba.get("asserted_direction") or "").strip().lower()
            if nb and db and nb != db:
                if direction in ("lower_bound", "upper_bound", "exact"):
                    violations.append(
                        {
                            "kind": "INCOMPATIBLE_BASIS_BOUND",
                            "metric_id": mid,
                            "numerator_basis": nb,
                            "denominator_basis": db,
                            "asserted_direction": direction,
                            "message": (
                                f"Metric '{mid}' divides '{nb}' by '{db}' and asserts '{direction}'. "
                                "Mixed-basis ratios have no guaranteed bound direction; use 'symmetric_range' or 'illustrative_range' with basis_mismatch_disclosed=true."
                            ),
                        }
                    )
                elif not disclosed:
                    violations.append(
                        {
                            "kind": "INCOMPATIBLE_BASIS_BOUND",
                            "metric_id": mid,
                            "numerator_basis": nb,
                            "denominator_basis": db,
                            "asserted_direction": direction or "unspecified",
                            "message": f"Metric '{mid}' mixes numerator '{nb}' and denominator '{db}' without basis_mismatch_disclosed=true.",
                        }
                    )
                else:
                    disclosures_required.append(
                        {
                            "kind": "MIXED_BASIS_RATIO",
                            "metric_id": mid,
                            "detail": f"Metric '{mid}' mixes '{nb}' / '{db}' ({direction}); disclose both bases explicitly.",
                        }
                    )
        elif op == "sum":
            tb = [str(x).strip() for x in (ba.get("term_bases") or []) if str(x).strip()]
            if len(set(tb)) > 1:
                if not disclosed:
                    violations.append(
                        {
                            "kind": "MIXED_BASIS_SUM_UNDISCLOSED",
                            "metric_id": mid,
                            "term_bases": tb,
                            "message": (
                                f"Metric '{mid}' sums incompatible bases {tb} (e.g. principal vs. undiscounted leases) "
                                "without basis_mismatch_disclosed=true."
                            ),
                        }
                    )
                else:
                    disclosures_required.append(
                        {
                            "kind": "MIXED_BASIS_SUM",
                            "metric_id": mid,
                            "detail": f"Metric '{mid}' combines distinct bases ({', '.join(sorted(set(tb)))}); disclose imputed interest / basis split.",
                        }
                    )

    return {
        "schema_version": "2.7",
        "topic": matrix_doc.get("topic") or "",
        "passed": len(violations) == 0,
        "entity_count": len(seen_ids),
        "cohort_count": len(cohort_truth_tables),
        "compared_attribute_count": len(compared_attrs),
        "violation_count": len(violations),
        "violations": violations,
        "cohort_truth_tables": cohort_truth_tables,
        "scope_disclosures_required": disclosures_required,
    }


def render_parity_markdown(audit: dict[str, Any]) -> str:
    """Render a compact pre-draft parity truth table in Markdown."""
    lines = [
        f"# Pre-Draft Entity & Bucket Parity Summary — {audit.get('topic') or 'Research Topic'}",
        "",
        f"**Gate Status:** {'PASSED' if audit['passed'] else 'FAILED'} "
        f"({audit['entity_count']} entities · {audit['cohort_count']} cohorts · {audit['violation_count']} violation(s))",
        "",
    ]
    if audit["violations"]:
        lines.extend(["## Blocking Violations", ""])
        for v in audit["violations"]:
            lines.append(f"- **[{v['kind']}]** {v['message']}")
        lines.append("")

    lines.extend(["## Cohort Truth Tables (UNIFORM vs. MIXED)", ""])
    for cohort, info in (audit.get("cohort_truth_tables") or {}).items():
        lines.append(f"### {cohort} ({info['member_count']} entities: {', '.join(info['entities'])})")
        lines.append(
            f"*Periods:* {', '.join(info['period_ends'])} · *Bases:* {', '.join(info['measurement_bases'])}"
        )
        lines.append("")
        lines.append("| Attribute | Status | Distribution |")
        lines.append("|---|---|---|")
        for attr, ainfo in info["attributes"].items():
            dist_str = "; ".join(f"`{k}` ({len(v)}: {', '.join(v)})" for k, v in ainfo["distribution"].items())
            if ainfo.get("beneficiary_distribution"):
                b_str = "; ".join(
                    f"`{k}` ({len(v)}: {', '.join(v)})" for k, v in ainfo["beneficiary_distribution"].items()
                )
                dist_str += f" · *Beneficiary:* {b_str}"
            lines.append(f"| `{attr}` | **{ainfo['status']}** | {dist_str} |")
        lines.append("")

    if audit.get("scope_disclosures_required"):
        lines.extend(["## Mandatory Scope, Bucket & Stock-vs.-Flow Disclosures", ""])
        for d in audit["scope_disclosures_required"]:
            lines.append(f"- **[{d['kind']}]** {d['detail']}")
        lines.append("")

    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate a Pre-Draft Entity & Bucket Parity Matrix (Stage 2.5).")
    parser.add_argument("--matrix", type=Path, required=True, help="Path to entity_parity_matrix.json")
    parser.add_argument("--deals", type=Path, default=None, help="Optional path to data/credit_deals.json")
    parser.add_argument("--evidence-json", type=Path, default=None, help="Optional path to topic evidence JSON")
    parser.add_argument("--allow-partial-entities", action="store_true", help="Do not require all source entities in matrix")
    parser.add_argument("--out", type=Path, default=None, help="Optional path to write JSON audit report")
    parser.add_argument("--md-out", type=Path, default=None, help="Optional path to write Markdown truth-table summary")
    args = parser.parse_args(argv)

    matrix_doc = json.loads(args.matrix.read_text(encoding="utf-8"))
    deals_doc = json.loads(args.deals.read_text(encoding="utf-8")) if args.deals else None
    evidence_doc = json.loads(args.evidence_json.read_text(encoding="utf-8")) if args.evidence_json else None

    result = check_parity_matrix(
        matrix_doc,
        deals_doc=deals_doc,
        evidence_doc=evidence_doc,
        require_all_source_entities=not args.allow_partial_entities,
    )

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    if args.md_out:
        args.md_out.parent.mkdir(parents=True, exist_ok=True)
        args.md_out.write_text(render_parity_markdown(result), encoding="utf-8")

    print(json.dumps({"passed": result["passed"], "violation_count": result["violation_count"], "entity_count": result["entity_count"]}, indent=2))
    if not result["passed"]:
        for v in result["violations"]:
            print(f"  - [{v['kind']}] {v['message']}", file=sys.stderr)
    return 0 if result["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
