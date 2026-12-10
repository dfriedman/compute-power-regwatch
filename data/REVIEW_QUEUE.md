# RegWatch Verification & Source Queue

All baseline records start as `reviewStatus: "needs_review"` (displayed publicly as **Unverified**) until Dave checks each against its primary source and flips `reviewStatus` to `"verified"` with `verifiedBy` (2–4 uppercase initials) and `verifiedAt` (`YYYY-MM-DD`).

## Pending Primary Source Links & Confirmations (`TODO(source)`)

- **Texas Dec 10, 2026 audit filing (`evt-2026-12-10-tx-ercot-audit-scheduled`) & Dec 17 PUCT open meeting (`dl-2026-12-17-puct-open-meeting-audit`)** — `TODO(source)`: Confirm ERCOT filed its two audit reports and attach the PUCT Interchange / open-meeting agenda link.
- **PJM 2029/30 BRA Deadlines (`2026-12-15` window closes; `2026-12-22` results posted)** — `TODO(source)`: Held off `data/deadlines.json` until dates are confirmed directly against PJM's official BRA schedule.
- **ICE Futures U.S. / Ornn OCPI Clearing Venue (`matrix.json` ICE row)** — `TODO(source)`: The Sep 29, 2026 notice references "ICEU"; confirm whether clearing is ICE Clear Europe or ICE Clear U.S. before flipping to `verified`.
- **Architect Financial Technologies (AIX)** — `TODO(source)`: Removed from the Compute Venue Status Board until a direct Architect / AIX / IMX Health CFTC filing URL is supplied.
- **Kalshi GPU rental-price contracts** — `TODO(source)`: Held off the Compute Venue Status Board until a primary-source filing URL is supplied (note: Kalshi's Jul 14 post did not name Ornn). Also confirm whether prediction-market-adjacent venues (Polymarket US and Kalshi) belong on the board.
- **Virginia SCC Rider T-1 (`va-scc-dominion-rider-t1-ciac`)** — `TODO(source)`: Supply the direct VA SCC Rider T-1 order URL confirming the Jul 31, 2026 date, 90-day new-docket filing deadline, and CIAC terms (not detailed in the Virginia Mercury article).
- **Virginia SCC GS-5 (`va-scc-pur-2025-00058-dominion-gs5`)** — `TODO(source)`: Replace landing-page portal URL (`https://scc.virginia.gov/pages/Case-Information`) with the direct Nov 25, 2025 final order PDF before marking `verified`.
- **ERCOT LLWG & PGRR 145 (`ercot-llwg-pgrr145-batch-zero`)** — `TODO(source)`: Replace committee landing URL (`https://ercot.com/committees/tac/llwg`) with the direct PGRR 145 filing link before marking `verified`.
- **Additional collector endpoints to confirm** — `TODO(source)`: Live GitHub Actions run (`2026-12-10`) showed `cftc-org-rules` returning HTTP 404, `ferc-news-html` returning HTTP 403 (WAF block), and `cftc-dcm-product-filings` returning `empty_parse`. Disabled in `data/sources.json` pending verified endpoints alongside ICE Futures U.S., CME SER, Nodal Exchange, and ERCOT news releases.
