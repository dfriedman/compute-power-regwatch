"""Provider-agnostic LLM triage & grounded JSON extraction (default: Google Gemini API)."""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from typing import Any

from .collectors import RawCandidate

ALLOWED_AGENCIES = {"CFTC", "FERC", "ERCOT", "PJM", "PUCT", "VA SCC", "PUCO", "GA PSC", "PA PUC", "DOE", "BIS", "SEC"}
ALLOWED_SECTORS = {"compute", "power"}
ALLOWED_IMPACTS = {"high", "medium", "low"}

SYSTEM_PROMPT = """You are a senior US financial and energy regulatory analyst tracking:
1. Compute markets & derivatives (CFTC compute futures, GPU rental index benchmarks, DCM Part 40 product certifications, market manipulation / Core Principles, swaps/forwards on compute capacity).
2. Related US power market regulations impacting AI data centers and compute infrastructure (FERC co-location and large-load interconnection, PJM & ERCOT tariff/capacity/curtailment rules, and key state PUCs: TX PUCT, VA SCC, OH PUCO, GA PSC, PA PUC).

STRICT RULES:
- Base your response ONLY on the provided source title, metadata, and excerpt. NEVER invent docket numbers, dollar amounts, dates, or URLs not present in the input.
- Score relevance 0-100:
  - 80-100: Direct CFTC compute derivative action, GPU benchmark filing, FERC/ISO/PUC large-load or co-location order/rule/tariff affecting data centers or compute.
  - 65-79: Materially relevant power market capacity/interconnection/curtailment rule or CFTC digital-commodity/exchange rule with clear implications for compute markets.
  - 0-64: Routine utility rate cases unrelated to large loads, hydro/pipeline permits, agricultural/FX futures, or tangential press chatter.
- Return STRICT valid JSON matching the exact requested schema with no markdown code fences.
"""


def _extract_json_object(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, flags=re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1)
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError(f"LLM response did not contain a JSON object: {text[:200]}")
    return json.loads(cleaned[start : end + 1])


def _post_json(url: str, payload: dict[str, Any], headers: dict[str, str], timeout: int = 45) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:400]
        raise RuntimeError(f"LLM HTTP {exc.code}: {err_body}") from exc


def _call_gemini(prompt: str) -> str:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not set.")
    model = os.environ.get("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "systemInstruction": {"parts": [{"text": SYSTEM_PROMPT}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
        },
    }
    resp = _post_json(url, payload, headers={"Content-Type": "application/json"})
    candidates = resp.get("candidates") or []
    if not candidates:
        raise RuntimeError(f"Gemini returned no candidates: {resp}")
    parts = (candidates[0].get("content") or {}).get("parts") or []
    return "".join(str(p.get("text") or "") for p in parts)


def _call_openai(prompt: str) -> str:
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is not set.")
    model = os.environ.get("OPENAI_MODEL", "gpt-4o-mini").strip() or "gpt-4o-mini"
    payload = {
        "model": model,
        "temperature": 0.1,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": prompt},
        ],
    }
    resp = _post_json(
        "https://api.openai.com/v1/chat/completions",
        payload,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
    )
    return str(resp["choices"][0]["message"]["content"])


def _call_anthropic(prompt: str) -> str:
    api_key = os.environ.get("ANTHROPIC_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("ANTHROPIC_API_KEY is not set.")
    model = os.environ.get("ANTHROPIC_MODEL", "claude-3-5-haiku-latest").strip() or "claude-3-5-haiku-latest"
    payload = {
        "model": model,
        "max_tokens": 1024,
        "temperature": 0.1,
        "system": SYSTEM_PROMPT,
        "messages": [{"role": "user", "content": prompt}],
    }
    resp = _post_json(
        "https://api.anthropic.com/v1/messages",
        payload,
        headers={
            "Content-Type": "application/json",
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
        },
    )
    return "".join(str(block.get("text") or "") for block in resp.get("content", []) if block.get("type") == "text")


def detect_provider() -> str:
    explicit = os.environ.get("LLM_PROVIDER", "").strip().lower()
    if explicit in ("gemini", "openai", "anthropic"):
        return explicit
    if os.environ.get("GEMINI_API_KEY", "").strip():
        return "gemini"
    if os.environ.get("OPENAI_API_KEY", "").strip():
        return "openai"
    if os.environ.get("ANTHROPIC_API_KEY", "").strip():
        return "anthropic"
    return "gemini"


def _mock_analyze(candidate: RawCandidate, existing_dockets: list[dict[str, Any]]) -> dict[str, Any]:
    """Deterministic offline processor used with --mock-llm for tests and dry runs."""
    matched_id = None
    haystack = f"{candidate.title} {candidate.raw_text} {candidate.docket_hint}".lower()
    for docket in existing_dockets:
        if docket["agency"].lower() == candidate.agency.lower():
            if any(tag in haystack for tag in docket.get("tags", [])):
                matched_id = docket["id"]
                break
    return {
        "relevanceScore": 78,
        "rationale": "Matched compute/power regulatory keywords in mock mode.",
        "sector": candidate.hint_sector if candidate.hint_sector in ALLOWED_SECTORS else "power",
        "crossMarket": ("compute" in haystack and ("power" in haystack or "data center" in haystack)),
        "agency": candidate.agency if candidate.agency in ALLOWED_AGENCIES else "FERC",
        "eventType": candidate.document_type or "Notice",
        "impact": "medium",
        "summary": (candidate.raw_text[:280] or candidate.title).strip(),
        "keyTakeaways": [
            f"Published by {candidate.agency} on {candidate.published_date}.",
            f"Source reference: {candidate.source_name}.",
        ],
        "whyItMatters": "Flagged by automated keyword and mock triage rules for regulatory monitoring.",
        "matchedDocketId": matched_id,
        "tags": [candidate.agency.lower().replace(" ", "-"), candidate.hint_sector],
        "extractedDeadlines": (
            [
                {
                    "title": f"Comment Deadline: {candidate.title[:80]}",
                    "date": candidate.comment_deadline,
                    "deadlineType": "Comment Deadline",
                    "notes": f"Extracted from {candidate.source_name}.",
                }
            ]
            if candidate.comment_deadline
            else []
        ),
    }


def analyze_candidate(
    candidate: RawCandidate,
    existing_dockets: list[dict[str, Any]],
    mock_llm: bool = False,
) -> dict[str, Any]:
    """Triage and extract structured, grounded metadata from a RawCandidate."""
    if mock_llm:
        parsed = _mock_analyze(candidate, existing_dockets)
    else:
        docket_catalog = [
            {
                "id": d["id"],
                "docketNumber": d.get("docketNumber", ""),
                "agency": d.get("agency", ""),
                "title": d.get("title", ""),
            }
            for d in existing_dockets
        ]
        user_prompt = json.dumps(
            {
                "task": "Score relevance (0-100) and extract structured regulatory summary JSON.",
                "candidate": {
                    "title": candidate.title,
                    "agencyHint": candidate.agency,
                    "jurisdiction": candidate.jurisdiction,
                    "publishedDate": candidate.published_date,
                    "documentType": candidate.document_type,
                    "docketHint": candidate.docket_hint,
                    "commentDeadlineHint": candidate.comment_deadline,
                    "sourceName": candidate.source_name,
                    "excerpt": candidate.raw_text[:2500],
                },
                "existingDockets": docket_catalog,
                "requiredOutputSchema": {
                    "relevanceScore": "integer 0..100",
                    "rationale": "1 sentence explaining score",
                    "sector": "compute | power",
                    "crossMarket": "boolean (true if bridges compute markets & power markets)",
                    "agency": "one of CFTC, FERC, ERCOT, PJM, PUCT, VA SCC, PUCO, GA PSC, PA PUC, DOE, BIS, SEC",
                    "eventType": "short label e.g. Final Rule, Proposed Rule, Request for Comment, Commission Order, Filing, Press Release",
                    "impact": "high | medium | low",
                    "summary": "2-3 neutral sentences grounded strictly in the excerpt",
                    "keyTakeaways": ["2 to 3 concise factual bullet points"],
                    "whyItMatters": "1 concise sentence on compute derivatives or data-center power market impact",
                    "matchedDocketId": "exact id from existingDockets or null if none matches closely",
                    "tags": ["3 to 5 lowercase kebab-case tags"],
                    "extractedDeadlines": [
                        {
                            "title": "short deadline title",
                            "date": "YYYY-MM-DD (only if explicitly stated in input)",
                            "deadlineType": "Comment Deadline | Compliance Date | Effective Date | Hearing",
                            "notes": "1 sentence context",
                        }
                    ],
                },
            },
            indent=2,
        )

        provider = detect_provider()
        if provider == "gemini":
            raw_output = _call_gemini(user_prompt)
        elif provider == "openai":
            raw_output = _call_openai(user_prompt)
        else:
            raw_output = _call_anthropic(user_prompt)
        parsed = _extract_json_object(raw_output)

    # Programmatic normalization & grounding guards (never trust LLM for URLs or dates)
    valid_docket_ids = {d["id"] for d in existing_dockets}
    matched_docket_id = parsed.get("matchedDocketId")
    if matched_docket_id not in valid_docket_ids:
        matched_docket_id = None

    agency = str(parsed.get("agency") or candidate.agency).strip()
    if agency not in ALLOWED_AGENCIES:
        agency = candidate.agency if candidate.agency in ALLOWED_AGENCIES else "FERC"

    sector = str(parsed.get("sector") or candidate.hint_sector).strip().lower()
    if sector not in ALLOWED_SECTORS:
        sector = "power"

    impact = str(parsed.get("impact") or "medium").strip().lower()
    if impact not in ALLOWED_IMPACTS:
        impact = "medium"

    tags = [
        re.sub(r"[^a-z0-9-]+", "-", str(t).strip().lower()).strip("-")
        for t in (parsed.get("tags") or [])
        if str(t).strip()
    ]
    tags = [t for t in dict.fromkeys(tags) if t][:6] or [sector]

    takeaways = [str(t).strip() for t in (parsed.get("keyTakeaways") or []) if str(t).strip()][:4]

    deadlines: list[dict[str, str]] = []
    for dl in parsed.get("extractedDeadlines") or []:
        date_val = str(dl.get("date") or "").strip()
        if re.match(r"^\d{4}-\d{2}-\d{2}$", date_val):
            deadlines.append(
                {
                    "title": str(dl.get("title") or f"Deadline: {candidate.title[:70]}").strip(),
                    "date": date_val,
                    "deadlineType": str(dl.get("deadlineType") or "Regulatory Milestone").strip(),
                    "notes": str(dl.get("notes") or "").strip(),
                }
            )

    return {
        "relevanceScore": max(0, min(100, int(parsed.get("relevanceScore", 0)))),
        "rationale": str(parsed.get("rationale") or "").strip(),
        "sector": sector,
        "crossMarket": bool(parsed.get("crossMarket", False)),
        "agency": agency,
        "eventType": str(parsed.get("eventType") or candidate.document_type or "Notice").strip(),
        "impact": impact,
        "summary": str(parsed.get("summary") or candidate.title).strip(),
        "keyTakeaways": takeaways or [candidate.title],
        "whyItMatters": str(parsed.get("whyItMatters") or "").strip(),
        "matchedDocketId": matched_docket_id,
        "tags": tags,
        "extractedDeadlines": deadlines,
    }
