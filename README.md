# Compute & Power RegWatch

A public U.S. regulatory intelligence tracker covering **compute markets & derivatives (CFTC)** and **related power markets (FERC, ERCOT, PJM, and key state PUCs)**—highlighting where grid tariffs, behind-the-meter co-location, and interconnection rules intersect with financialized compute contracts.

Built as a **zero-build static site on GitHub Pages** backed by a **daily GitHub Actions + Google Gemini AI ingestion pipeline** using Python 3.11 standard library only.

---

## Features

- **Regulatory Feed (`#feed`)**: Instant full-text search, multi-facet filtering (`Compute Derivatives`, `Power Markets`, `Cross-Market Bridge`, Agency, Impact Level), key takeaways, *"Why It Matters"* analysis, explicit `AI Summary` / `Verified` provenance badges, and direct primary-source links.
- **Proceedings & Dockets (`#dockets`)**: Track multi-month regulatory arcs (e.g., CFTC Compute Derivatives RFC `91 FR 54259`, FERC `EL25-49`, PUCT `58481`, VA SCC `PUR-2025-00058`, OH PUCO `24-0508-EL-ATA`) with embedded event timelines and shareable deep links.
- **Deadlines Calendar (`#deadlines`)**: Upcoming comment periods, launch targets, and compliance checkpoints with countdown indicators and one-click `.ics` calendar export.
- **Market & Tariff Matrix (`#matrix`)**: Side-by-side comparison tables for US Compute Derivatives venues/benchmarks and key State PUC / ISO large-load tariffs.
- **Static RSS 2.0 Feeds**: `feeds/all.xml`, `feeds/compute.xml`, and `feeds/power.xml` rebuilt automatically on every run, plus one-click JSON export.

---

## Local Preview & Testing

No Node.js or build tools are required—only **Python 3.11+**.

```powershell
# 1. Validate data schemas & primary-source URL integrity
python scripts/validate.py

# 2. Rebuild RSS feeds and data/meta.json
python scripts/build_feeds.py

# 3. Run the unit test suite
python -m unittest discover -s tests -v

# 4. Run an offline dry-run of the pipeline (does not modify data/*.json)
python scripts/run_pipeline.py --dry-run --mock-llm --skip-network

# 5. Preview the site locally at http://localhost:8000
python -m http.server 8000
```

---

## Deploying to GitHub Pages & Enabling Daily AI Updates

1. **Create a GitHub repository** (e.g., `compute-power-regwatch`) and push this directory to `main`.
2. **Enable GitHub Pages**:
   - Go to **Settings -> Pages -> Build and deployment**
   - Source: **Deploy from a branch** -> Branch: `main` / `/ (root)` -> **Save**.
3. **Add your Google Gemini API Key**:
   - Go to **Settings -> Secrets and variables -> Actions -> Secrets -> New repository secret**
   - Name: `GEMINI_API_KEY` (Value: your Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey))
   - *(Optional)* Add `REGULATIONS_GOV_API_KEY` (free from `api.data.gov`) to activate direct Regulations.gov open-comment tracking.
4. **Test the automated workflow**:
   - Go to **Actions -> Daily Regulatory Update -> Run workflow**.
   - By default, the workflow runs daily at **12:00 UTC** and auto-commits validated updates directly to `main`.

### Switching to Human-in-the-Loop PR Review Later

When you want to review AI summaries before they go live:
- Go to **Settings -> Secrets and variables -> Actions -> Variables -> New repository variable**
- Name: `PUBLISH_MODE`, Value: `pull_request`
- The daily workflow will then open a Pull Request with a Markdown digest (`UPDATE_REPORT.md`) instead of pushing directly to `main`.

### Customizing Tracked Sources

All APIs, RSS feeds, keyword filters, and exclusion patterns live declaratively in [`data/sources.json`](data/sources.json). You can add agencies, watched dockets, or keywords without touching Python code.

---

## Architecture & Future Migration Path

- `data/dockets.json`, `data/events.json`, `data/deadlines.json`, `data/matrix.json` — Normalized relational JSON schema with stable IDs and foreign-key links (`docketId`). Ready for 1:1 import into Postgres / Supabase / Cloudflare D1 if you later add accounts, email digests, or gated B2B tiers.
- `scripts/collectors/` — Official Federal Register API, Regulations.gov v4 API, CFTC RSS, FERC news, ERCOT notice lists, PJM RSS, and state PUC scoped monitors.
- `scripts/ai_processor.py` — Provider-agnostic REST client (default `gemini-2.5-flash`; also supports `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`) with programmatic URL grounding so primary-source links are never hallucinated.
- `scripts/validate.py` — Fail-closed schema, URL, date, XSS, and referential-integrity gatekeeper run in CI and before every automated commit.
