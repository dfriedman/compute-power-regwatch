# Compute & Power RegWatch

Regulatory and credit research tool for compute markets and data-center power by **Dave Friedman** (*[Buy the Rumor; Sell the News](https://davefriedman.substack.com)*) — **US-led, with UK, Canada, EU/Nordics, Australia and Asia-Pacific (SG, MY, JP) coverage** across compute derivatives (CFTC, FCA, ESMA, ASIC), BIS semiconductor export controls, SEC EDGAR AI-infrastructure / utility / hyperscaler & OEM credit filings + ABS-15G securitizations, and data-center power markets (FERC, NERC, EIA, NRC, EPA, USDM, PJM, ERCOT, SPP, MISO, CAISO, NYISO, ISO-NE, 21 US state jurisdictions, Ofgem, NESO, AESO, IESO, Hydro-Québec, BC Hydro, EC, ENTSO-E, ACER, CRU/EirGrid, ACM/TenneT, BNetzA, Statnett/Svk/Fingrid, AEMC, AEMO, NSW Energy, Singapore EMA/IMDA, Malaysia ST, and Japan METI/OCCTO).

Built as a **zero-build static site on GitHub Pages** backed by a **Python 3.11 standard-library ingestion and Google Gemini pipeline** (direct commits to `main` by default, with optional `pull_request` staging on `auto/regwatch-pending`).

---

## Architecture & Source Honesty

> **Full Source & Agency Reference:** See [`docs/DATA_SOURCES_GUIDE.md`](docs/DATA_SOURCES_GUIDE.md) (or the live interactive [About → Source Directory](https://dfriedman.github.io/compute-power-regwatch/#about/directory) tab) for a complete breakdown of every agency, grid operator, SEC issuer, dataset cadence, and collection method.

- **Direct official APIs & feeds (`data/sources.json`):** Federal Register API (CFTC, BIS, DOE, NRC, EPA, BPA & filtered FERC Rule/Proposed Rule/Notice plus watched FERC dockets), Regulations.gov v4 API (CFTC when `REGULATIONS_GOV_API_KEY` is set), SEC EDGAR submissions (36 public issuers across AI-infra/REITs, US utilities/IPPs, hyperscalers & power/chip OEMs) + SEC EDGAR EFTS Form ABS-15G securitizations, MISO Generator Interconnection Queue live JSON API, U.S. Drought Monitor REST API, EIA Today in Energy & Press RSS (plus Form 860M Open Data API v2 when `EIA_API_KEY` is set), CFTC Press RSS & DCM product/rule filing pages, PJM Inside Lines RSS, ERCOT & PUCT news releases, ISO Newswire RSS, GOV.UK Search JSON API, UK NESO Open Data Portal CKAN API, FCA RSS, BC Gov News RSS, EC DG Energy RSS, ENTSO-E News RSS, Statnett (Norway TSO) RSS, and ESMA RSS.
- **Secondary news monitoring:** State utility commission coverage and international trade developments are monitored via labeled secondary news feeds (`News (secondary)` / `News Coverage`), tagged `reviewStatus: "needs_review"`, and assigned `agency: "Other"` unless the link domain belongs to the regulator itself.
- **Provenance & human verification:** Collectors supply all URLs, titles, and published dates; LLM-extracted deadlines are capped at `estimated` and discarded unless the exact date appears verbatim in the source text. New records enter as `needs_review`; human verification via `scripts/verify.py` is preserved across future runs (collector changes to verified dates or titles are logged as pending revisions rather than overwriting verified records).
- **Split run state vs. content:** Daily runs always persist `data/state.json` and `data/status.json` to `main` (keeping the site's freshness indicator accurate on quiet days and preventing GitHub's 60-day schedule disablement). By default (`PUBLISH_MODE=auto_commit`), validated regulatory updates, `data/stress_radar.json`, `data/source_catalog.json`, `docs/DATA_SOURCES_GUIDE.md`, and feeds commit directly to `main`; setting `PUBLISH_MODE=pull_request` stages content updates on a single reusable PR branch (`auto/regwatch-pending`).

---

## Local Verification

Requires **Python 3.11+** only (no Node.js required for the data pipeline, no runtime pip packages):

```powershell
# 1. Open the localhost-only browser Review Console (Verify / Fix Date / Reject / Preview / Commit & Push)
python scripts/review_server.py

# 2. Or use the CLI directly to inspect the human review queue (upcoming deadlines + Top Signals, soonest first)
python scripts/verify.py --queue

# 3. Verify a record, correct a deadline date, or reject and hide a record via CLI
python scripts/verify.py --id <record-id> --by DF
python scripts/verify.py --id <deadline-id> --by DF --correct-date YYYY-MM-DD
python scripts/verify.py --id <record-id> --by DF --reject "<reason>"

# 4. Run full site sync (bump cache-busters, rebuild Stress Radar, Source Catalog, RSS/ICS feeds, strict validation, consistency audit, and all Python + Node tests)
python scripts/sync_site.py --bump-version

# 5. Or run individual generators & validators directly
python scripts/build_stress_radar.py
python scripts/build_source_catalog.py
python scripts/build_digest.py
python scripts/build_feeds.py   # all/compute/power/bridge/us/uk/ca/eu/au/apac + per-docket RSS, deadlines.ics, meta.json, sitemap.xml
python scripts/validate.py --strict

# 6. Run unit tests (collectors, verification workflow, local review console, hidden-memo exclusion, ICS, outage safety, idempotency)
python -m unittest discover -s tests -v

# 7. Run workflow simulation test (Day 1, Day 2, quiet day for both PR and auto_commit modes)
& "C:\Program Files\Git\bin\bash.exe" tests/sim_workflow.sh

# 8. Preview locally at http://localhost:8000
python -m http.server 8000
```

---

## Research Verification Harness (CLI)

Analytical reports built from RegWatch filings run through the zero-dependency Python 3.11 verification harness documented in [`docs/verification_harness_explainer.md`](docs/verification_harness_explainer.md) and [`docs/RESEARCH_AUDIT_CHECKLIST.md`](docs/RESEARCH_AUDIT_CHECKLIST.md):

```bash
# Stage 1 — Fetch primary SEC EDGAR filings (.cache/filings/ is gitignored) and audit quotes + values
python scripts/audit_quotes.py --fetch --report-out .cache/filings/quote_audit_report.json

# Stage 2 — Generate deterministic analysis packet (zero prose math)
python scripts/analyze_credit_tape.py --out .cache/filings/analysis_packet.json

# Stage 3 — Lint draft report (causal/attribution verbs, Claim IDs, concision budget <=2,500w / <=250w summary, fluff, local links) & check prose numbers
python scripts/lint_report.py --report path/to/report.md --extract-hypotheses
# Override budgets with --max-words / --max-summary-words / --max-table-rows, or pass --no-budget for explainers
python scripts/check_report_numbers.py --report path/to/report.md --packet .cache/filings/analysis_packet.json

# Stage 4 — Package full-source red-team bundle and diff a second model's blind extraction
python scripts/build_redteam_bundle.py --report path/to/report.md --out-dir redteam_bundle
python scripts/diff_extractions.py --primary data/credit_deals.json --secondary second_model_extraction.json --md-out diff_report.md
```

---

## Financial Model Verification Harness (CLI)

Executable financial models (dual Python + JavaScript engines—starting with the Powered-Shell Liquidity Waterfall & L/C Squeeze Model, documented in [`docs/POWERED_SHELL_MODEL_GUIDE.md`](docs/POWERED_SHELL_MODEL_GUIDE.md)) run through the zero-dependency verification and fuzz parity harness documented in [`docs/model_verification_harness_explainer.md`](docs/model_verification_harness_explainer.md) and [`docs/MODEL_AUDIT_CHECKLIST.md`](docs/MODEL_AUDIT_CHECKLIST.md):

```bash
# List all registered financial models
python scripts/model_audit_harness.py --list

# Stages 1–3 — Run full-grid invariants, filing/covenant hygiene, empirical backtest, UI hygiene & randomized Python <-> JS fuzz parity (numeric + text fields)
python scripts/model_audit_harness.py --model powered_shell --fuzz 2000 --json-out .cache/filings/model_audit_powered_shell.json

# Run across every registered financial model
python scripts/model_audit_harness.py --all --fuzz 1000

# Stage 4 — Package blindness-checked full-source cross-model red-team bundle (.zip + SHA-256 MANIFEST.json)
python scripts/build_model_redteam_bundle.py --model powered_shell --fuzz 2000 --out-dir .cache/redteam_bundle_powered_shell_model
```

---

## GitHub Pages & Automated PR-Review Setup

1. **Enable GitHub Pages:** **Settings -> Pages -> Build and deployment -> Deploy from a branch -> `main` / `/ (root)` -> Save**.
2. **Allow GitHub Actions to open PRs (required for default PR review mode):**
   - Go to **Settings -> Actions -> General -> Workflow permissions**
   - Enable **"Allow GitHub Actions to create and approve pull requests"** -> **Save**.
3. **Add API Secrets (`Settings -> Secrets and variables -> Actions -> Secrets`):**
   - `GEMINI_API_KEY` (required for automated AI triage & summarization; sent via `x-goog-api-key` header)
   - `REGULATIONS_GOV_API_KEY` (optional free key from `api.data.gov`)
   - `EIA_API_KEY` (optional free key from `eia.gov/opendata/` for Form 860M planned generation/storage capacity tracking)
4. **Optional Variables (`Settings -> Secrets and variables -> Actions -> Variables`):**
   - `PUBLISH_MODE`: defaults to `auto_commit` (direct pushes to `main` after passing strict validation, consistency checks, and all Python + Node tests). Set to `pull_request` to stage content updates on a single long-lived PR branch (`auto/regwatch-pending`).
   - `LLM_PROVIDER`: `gemini` (default), `openai`, or `anthropic`.
   - `GEMINI_MODEL` / `OPENAI_MODEL` / `ANTHROPIC_MODEL`: model overrides (defaults to `gemini-3.5-flash-lite`).
5. **Automated Failure Alerts:**
   - The workflow ensures the `pipeline-alert` label exists and opens or comments on a single open alert issue if an LLM outage occurs, more than half the collectors fail, any collector hits 3 consecutive failures, or the job crashes.
