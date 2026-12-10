# RegWatch Verification & Source Queue

All seed records currently carry `reviewStatus: "needs_review"` until Dave checks each against its primary source and flips `reviewStatus` to `"verified"` with `verifiedBy: "DF"` and `verifiedAt: "YYYY-MM-DD"`.

## Pending Primary Source Links (`TODO(source)`)

- **Kalshi GPU rental-price event contracts (Ornn data)** — `TODO(source)`: Hold off publishing on the Compute Venue & Benchmark Status Board until a primary-source CFTC filing or Kalshi contract certification URL is supplied. Also confirm whether to retain prediction-market-adjacent venues (Polymarket US and Kalshi) on the board.
- **VA SCC Case No. PUR-2025-00058 (`va-scc-pur-2025-00058-dominion-gs5`)** — `TODO(source)`: Replace landing-page portal URL (`https://scc.virginia.gov/pages/Case-Information`) with the direct Nov 25, 2025 final order PDF link before flipping to `verified` (strict validator flags landing-page URLs on verified records).
- **ERCOT LLWG & PGRR 145 (`ercot-llwg-pgrr145-batch-zero`)** — `TODO(source)`: Replace committee landing URL (`https://ercot.com/committees/tac/llwg`) with the direct PGRR 145 filing URL when verifying.
- **Architect Financial Technologies (AIX)** — `TODO(source)`: Replace `https://www.regulations.gov/docket/CFTC-2026-1850` on the AIX matrix row with a direct AIX DCM / IMX Health filing URL if available.

## Records Awaiting Human Verification (`reviewStatus: "needs_review"`)

Check each docket, event, deadline, and matrix row in `data/dockets.json`, `data/events.json`, `data/deadlines.json`, and `data/matrix.json`, then update:

```json
"reviewStatus": "verified",
"verifiedBy": "DF",
"verifiedAt": "2026-12-XX"
```
