# Compute & Power RegWatch

A public U.S. regulatory tracker by **Dave Friedman** (*Buy the Rumor; Sell the News*) covering **compute markets & derivatives (CFTC)** and **related power markets (FERC, NERC, PJM, ERCOT, SPP, and key state PUCs)**—focused on dockets, grounded deadlines, venue status, and primary source documents.

Built as a **zero-build static site on GitHub Pages** backed by a **Python 3.11 standard-library ingestion and Google Gemini summarization pipeline** with **pull-request review enabled by default**.

---

## Architecture & Honesty About Sources

- **Direct official APIs & feeds:** Federal Register API (CFTC & filtered FERC Rule/Proposed Rule/Notice), Regulations.gov v4 API (CFTC when `REGULATIONS_GOV_API_KEY` is set), CFTC Press RSS, CFTC DCM product & organization rule filing pages, PJM Inside Lines RSS, FERC news releases (`/news-events/news/` with parsed dates), FERC docket watches, ERCOT news releases, and exchange notices (ICE Futures U.S., CME SER, Nodal Exchange).
- **State PUC & trade coverage:** State utility commission coverage (TX PUCT, VA SCC, OH PUCO, GA PSC, PA PUC, IN IURC) is monitored via **secondary news search (`News Monitor`)**. News-sourced items are labelled `News (secondary)` / `News Coverage`, tagged `reviewStatus: "needs_review"`, and assigned `agency: "Other"` unless the link domain belongs to the regulator itself.
- **Provenance & grounding:** Every record carries one of three explicit states: `Verified · {initials} · {date}`, `AI summary · unreviewed`, or `Needs review`. Collector scripts supply all URLs, titles, and published dates; LLM-extracted deadlines are discarded unless the exact date appears verbatim in the source text.
- **Shared schema (`data/schema.json`):** Single source of truth for agencies, domains, sectors, impact levels, review statuses, event types, deadline certainties, and landing-page URL patterns—read by `ai_processor.py`, `validate.py`, and `js/*.js`.

---

## Event & Data Schema (`data/`)

- `data/schema.json` — Shared enumerations and URL checks.
- `data/agencies.json` — Agency lookup metadata.
- `data/dockets.json` — Tracked regulatory proceedings.
- `data/events.json` (+ yearly shards `data/events/YYYY.json` & `index.json`) — Regulatory events including `updatedAt`, `status` (`active`/`corrected`/`retracted`), `sources[]` (`{url, label, documentId}`), `documentId`, `verifiedBy`, `verifiedAt`, `firstSeen`, and optional verified-only `analystNote` (<=400 chars) & `relatedPosts[]`.
- `data/deadlines.json` — Dated milestones with `dateCertainty` (`hard`/`target`/`estimated`).
- `data/matrix.json` — Compute venue & benchmark status board + compute-relevant state/RTO tariffs (`trackForCompute: true`).
- `data/changelog.json` — Public log of additions, corrections (with struck-through previous wording), and retractions.
- `data/rejected.json` — Per-record quarantine log for malformed or ungrounded candidates.
- `data/REVIEW_QUEUE.md` — Unverified records and `TODO(source)` items awaiting Dave's source verification.

---

## Local Preview & Verification

Requires **Python 3.11+** only (no Node.js, no runtime pip packages).

```powershell
# 1. Strict schema, calendar-date, URL, XSS, and verified landing-page validation
python scripts/validate.py --strict

# 2. Rebuild RSS feeds (all/compute/power/bridge + per-docket), deadlines.ics, shards, meta.json, and static HTML snapshot
python scripts/build_feeds.py

# 3. Run the unit test suite (collectors, fixtures, malformed LLM, grounding, quarantine, idempotency, ICS)
python -m unittest discover -s tests -v

# 4. Run an offline dry run (exits with error if --mock-llm or --skip-network is used without --dry-run)
python scripts/run_pipeline.py --dry-run --mock-llm --skip-network

# 5. Generate a Monday weekly Substack digest draft (leaves credit/pricing line blank for Dave)
python scripts/build_digest.py

# 6. Preview locally at http://localhost:8000
python -m http.server 8000
```

---

## GitHub Pages & Automated PR-Review Setup

1. **Enable GitHub Pages:** **Settings -> Pages -> Build and deployment -> Deploy from a branch -> `main` / `/ (root)` -> Save**.
2. **Allow GitHub Actions to open PRs (required for default PR review mode):**
   - Go to **Settings -> Actions -> General -> Workflow permissions**
   - Enable **"Allow GitHub Actions to create and approve pull requests"** -> **Save**.
3. **Add API Secrets:**
   - **Settings -> Secrets and variables -> Actions -> Secrets**:
     - `GEMINI_API_KEY` (required for automated AI triage & summarization; sent via `x-goog-api-key` header)
     - `REGULATIONS_GOV_API_KEY` (optional free key from `api.data.gov`)
4. **Optional Repository Variables (`Settings -> Secrets and variables -> Actions -> Variables`):**
   - `PUBLISH_MODE`: defaults to `pull_request` (reuses single branch `auto/regwatch-pending` and updates one open PR—never stacks duplicate PRs). Set to `auto_commit` only if you explicitly want hands-off publishing.
   - `LLM_PROVIDER`: `gemini` (default), `openai`, or `anthropic`.
   - `GEMINI_MODEL`: defaults to `gemini-2.5-flash`.
5. **60-Day GitHub Schedule Keepalive:**
   - GitHub automatically disables scheduled workflows on public repositories after 60 days with no commits to `main`. `.github/workflows/keepalive.yml` runs on the 1st of every month to touch `.github/heartbeat` so daily updates stay active.
6. **Collector Failure Alerts:**
   - If more than half of enabled collectors fail in a run, or any collector fails 3 runs in a row, the workflow automatically opens a `pipeline-alert` GitHub issue.
7. **Fill in Placeholders Before Promoting:**
   - Replace `{{SUBSTACK_URL}}`, `{{CONTACT_EMAIL}}`, and the `TODO(Dave)` bio in `index.html` and `js/render.js`, and work through `data/REVIEW_QUEUE.md`.
