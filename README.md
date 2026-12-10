# Compute & Power RegWatch

A public U.S. regulatory tracker by **Dave Friedman** (*[Buy the Rumor; Sell the News](https://davefriedman.substack.com)*) covering **compute markets & derivatives (CFTC)** and **related power markets (FERC, NERC, PJM, ERCOT, SPP, and key state PUCs)**—focused on tracked dockets, dated deadlines, venue status, and direct source links.

Built as a **zero-build static site on GitHub Pages** backed by a **Python 3.11 standard-library ingestion and Google Gemini pipeline** with **pull-request review enabled by default**.

---

## Architecture & Source Honesty

- **Direct federal APIs & official feeds:** Federal Register API (CFTC & filtered FERC Rule/Proposed Rule/Notice), Federal Register docket search for watched FERC dockets, Regulations.gov v4 API (CFTC when `REGULATIONS_GOV_API_KEY` is set), CFTC Press RSS, CFTC DCM product & organization rule filing pages, FERC news releases (`/news-events/news/` with parsed dates), and PJM Inside Lines RSS.
- **State PUC & trade coverage:** State utility commission coverage (TX PUCT, VA SCC, OH PUCO, GA PSC, PA PUC, IN IURC) and trade developments are monitored via **secondary news search (`News Monitor`)**. News-sourced items are labelled `News (secondary)` / `News Coverage`, tagged `reviewStatus: "needs_review"`, and assigned `agency: "Other"` unless the link domain belongs to the regulator itself.
- **Provenance & grounding:** Every record displays one of three states: `Verified · {initials} · {date}`, `AI summary · unreviewed`, or `Unverified`. Links outside official regulator/exchange `primaryDomains` show a `Secondary` badge. Collector scripts supply all URLs, titles, and published dates; LLM-extracted deadlines are capped at `estimated` and discarded unless the exact date appears verbatim in the source text.
- **Split run state vs. content:** Daily runs commit `data/state.json` and `data/status.json` directly to `main` (which keeps the site's freshness indicator accurate on quiet days and prevents GitHub's 60-day schedule disablement). New regulatory content goes through a single reusable pull request on branch `auto/regwatch-pending`.

---

## Local Verification

Requires **Python 3.11+** only (no Node.js, no runtime pip packages):

```powershell
# 1. Strict schema, calendar-date, URL, TODO(, XSS, and verified-link validation
python scripts/validate.py --strict

# 2. Rebuild RSS feeds (all/compute/power/bridge + per-docket), CRLF deadlines.ics, meta.json, and static HTML snapshot
python scripts/build_feeds.py

# 3. Run unit tests (collectors, Drupal fixture, malformed LLM, outage safety, quarantine, idempotency, ICS)
python -m unittest discover -s tests -v

# 4. Run workflow simulation test (Day 1, Day 2, quiet day for both PR and auto_commit modes)
& "C:\Program Files\Git\bin\bash.exe" tests/sim_workflow.sh

# 5. Preview locally at http://localhost:8000
python -m http.server 8000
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
4. **Optional Variables (`Settings -> Secrets and variables -> Actions -> Variables`):**
   - `PUBLISH_MODE`: defaults to `pull_request` (single long-lived branch `auto/regwatch-pending`). Set to `auto_commit` only if you want direct pushes to `main`.
   - `LLM_PROVIDER`: `gemini` (default), `openai`, or `anthropic`.
   - `GEMINI_MODEL` / `OPENAI_MODEL` / `ANTHROPIC_MODEL`: model overrides (defaults to `gemini-3.5-flash-lite`).
5. **Automated Failure Alerts:**
   - The workflow ensures the `pipeline-alert` label exists and opens or comments on a single open alert issue if an LLM outage occurs, more than half the collectors fail, any collector hits 3 consecutive failures, or the job crashes.
