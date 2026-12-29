---
description: Core architectural, verification, and editorial guardrails for Compute & Power RegWatch.
---

# Compute & Power RegWatch — Project Rules

## 1. Research & Analytical Reports
- Any analytical report, credit memo, or interactive research dashboard built from
  RegWatch data MUST follow the 4-stage verification harness documented in
  `docs/RESEARCH_AUDIT_CHECKLIST.md` (and the `regwatch-verified-research` skill):
  1. Read full primary SEC filings/exhibits and regulatory PDFs—never rely solely on
     summaries or default undisclosed fields (`issue_price`, `tenant_name`, `it_mw`,
     `utility_mw`, `grid_region`) to assumed values.
  2. Compute all statistics, yields, spreads, and ex-outlier shares strictly in Python.
  3. Use inline clickable primary-source links with hidden HTML-comment Claim IDs
     (`<!-- [Q:...] -->` / `<!-- [REG:...] -->`)—never visible raw Claim ID slugs,
     never local `file:///` paths, and never breathless AI-fluff prose.
  4. Pass `scripts/audit_quotes.py`, `scripts/lint_report.py`, and
     `scripts/check_report_numbers.py`, and package full raw filings via
     `scripts/build_redteam_bundle.py` for independent second-model red-teaming.
- **Executable Financial Models:** Any standalone Python or live JavaScript financial
  model MUST follow the 5-stage Financial Model Verification & UX Harness documented in
  `docs/MODEL_AUDIT_CHECKLIST.md` and `docs/model_verification_harness_explainer.md`:
  1. Emit strict `null` (never `$0`) for unquantified regulatory/contractual rules,
     strictly separate `IT MW` vs. `Utility MW` vs. `MVA` and `USD` vs. `EUR` ladders,
     and apply covenant/earmark reductions to both headroom and utilization.
  2. Pass `scripts/model_audit_harness.py --model <id> --fuzz 2000` (full-grid
     conservation/monotonicity invariants, negative-CF sign-reversal guard, zero-headroom
     utilization lock, exact-boundary CSS coverage + UI static hygiene, live export/share
     click tests, and randomized Python↔JS numeric + text parity).
  3. Package full source code (incl. `charts.js`, `csv.js`, `share.js`, `lightbox.js`,
     `styles.css`, and standalone runnable `model_audit_harness.py`), deterministic
     outputs, audit log, and cached filings via `scripts/build_model_redteam_bundle.py --model <id>`
     for independent Stage 4 cross-model red-teaming until PASS (`0` Critical, `0` Major).
  4. Apply the Stage 5 Progressive-Disclosure UX Standard (collapsible 60-second
     quickstart guide drawer, question presets, above-the-fold Plain-English Verdict +
     collapsible legal caveats, 3–4 core stress sliders + grouped Advanced Drawer with
     inactive-lever & cap feedback, signature conceptual SVG diagram, and URL-persisted
     sub-tabs with sticky ledgers) and run a dedicated live browser UX/UI testing agent
     across desktop (`1440×900`) and mobile (`390×844`) before pushing to `main`.
- **No self-certification & no premature byline:** Never stamp drafts `"Verified"` or
  add `By Dave Friedman` until the user has reviewed and approved the final framing.

## 2. Public Site Policy (Option A Aggregator)
- Keep the public website free of `Verified` / `Unreviewed` human-verification badges
  or verification-based ranking bias.
- Keep `scripts/review_server.py` scoped to the local Admin & Health Console
  (`System Health` + optional moderation tabs).

## 3. Architecture & Testing Invariants
- **Zero-build static site + Python 3.11 stdlib only:** Do not introduce npm build
  steps or third-party runtime dependencies.
- **XSS-safe DOM:** Construct UI elements using `createElement` / `textContent` only
  (zero `innerHTML` with untrusted or data-driven strings); maintain WCAG 2.1 AA in
  both Light and Dark modes.
- **Pre-push gates:** Before pushing to `main`, run:
  - `python -m unittest discover -s tests -v`
  - `node --test tests/test_calculator.mjs`
  - `python scripts/validate.py --strict`
  - Rebase onto `origin/main` first if the twice-daily GitHub Actions bot pushed updates.
