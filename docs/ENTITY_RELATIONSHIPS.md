# RegWatch Phase 3.0 — Legal Entities, Obligations & Evidence Data Layer

## Purpose & Boundaries

Phase 3.0 establishes the deterministic, bitemporal data layer behind future issuer pages: given a legal entity (or group/instrument/position), an economic date (`asOf`), and a public information cutoff (`knownBy`, with `asOf <= knownBy`), it returns documented legal roles, parties, amounts by measure, evidence citations, and unresolved links separately.

Three distinct questions are strictly separated:
1. **Discovery (`member_of`):** Which records a reader might inspect (`js/issuers.js` remains authoritative for group IDs, aliases, and vehicle search tokens). A research grouping has zero capacity to borrow or guarantee debt.
2. **Legal analysis (`borrower_under`, `issuer_under`, `tenant_under`, `landlord_under`, `agent_under`, `owes`, `guarantees`, `provides_conditional_support_for`, `pledges_collateral_for`, `beneficiary_of`, `may_enforce`, `receives_payment_under`, `holds_position_in`, `amends`, `refinances`):** Who owes what to whom, under which governing instrument, conditions, limits, and release rules.
3. **Economic / analytical analysis (`bdc_population_v1`, `refinancing_exposure_v1`, `credit_support_v1`, `coupon_gap_v1`, `js/gpu_spv_model.js`):** Cohort mark dispersion, refinancing walls, and scenario models. Model profiles (`crwv_ddtl_55`, `crwv_ddtl_45`) are navigation crosswalks only and never create legal facts.

## Ownership & File Layout (One Owner Per Fact)

| Path | Role |
|---|---|
| `research/entity_registry.json` | Curated stable legal entity IDs (`ent-*`), scoped identifiers (`sec_cik`, `ein`), group crosswalks (`coreweave`, `terawulf`, `core_scientific`, `alphabet`, `anthropic`), model profile crosswalks, and redirect history. |
| `research/relationship_evidence.json` | Net-new primary-sourced CoreWeave assertions/citations (DDTL 5.5 Ex. 10.1/10.2, DDTL 4.5 Ex. 10.1/10.2, Converts 8-K), verified SEC `filingDate`s for the 15 scoped Q3 2026 BDC 10-Qs, row-level BDC facility attribution decisions, and approved deal accession boundaries. |
| `data/credit_deals.json`, `data/bdc_private_credit.json`, `data/dc_loans_comps.json` | Authoritative upstream datasets (read-only). WULF Hawesville, WULF Revolver (14 guarantors), CORZ Bridge (2 co-borrowers, 9 guarantors, draw ledger), and BDC holdings are adapted directly from these files without duplicating balances or party rosters. |
| `scripts/entity_relationships.py` | Pure stdlib adapters, strict schema/type-matrix/citation validators, bitemporal selector, 5 pure query functions, non-double-counting Decimal balance aggregator, and public redaction / analyst ledger projections. |
| `scripts/build_entity_relationships.py` | Offline deterministic CLI (`--as-of`, `--known-by`, `--reviewed-as-of`, `--output`, `--check`, `--query`, `--ledger`, `--analyst-view`). |
| `data/entity_relationships.json` | Generated, read-only, deterministic public pilot snapshot (mapping rows projected strictly from a public allowlist; internal `decisionHistory`, `priorReviewedBasis`, `proposedTargetId`, and `candidateIds` stay strictly in analyst views). |
| `js/entity_relationships.js` | Pure vanilla ES selectors over a supplied snapshot (`groupContext`, `entityRoles`, `instrumentContext`, `positionResolution`, `explain`). Rejects date mismatches (`snapshot_date_mismatch`) rather than silently substituting latest data. |
| `tests/fixtures/entity_relationships/`, `tests/test_entity_relationships.py`, `tests/test_entity_relationships_qa_repairs.py`, `tests/test_entity_relationships.mjs` | Frozen Dec 30, 2026 source excerpts, independently hand-authored expected answers, T01–T21 acceptance & mutation tests, QA-1..QA-5 regression tests, and bit-for-bit Python↔Node parity checks. |

## Data Dictionary & Four Independent Dimensions

Every generated snapshot carries `schemaVersion`, `registryVersion`, `asOf`, `knownBy`, `reconstructionNote`, `sourceVersions`, `coverage`, `modelProfileCrosswalk`, `groups`, `entities`, `redirects`, `instruments`, `obligations`, `assertions`, `observations`, `sources`, `mappings`, `issues`, and `methodologyReferences`.

1. **Evidence (`evidenceStatus`):** `documented`, `explicitly_absent_within_scope`, `undisclosed`, `conflicting`, `unreviewed` (with explicit crosswalk from Phase 2.5 `documented_present` / `explicit_absence_within_scope`).
2. **Operation (`operativeStatus`):** `pending_conditions`, `in_force`, `expired`, `terminated`, `unknown`, `not_applicable`.
3. **Amount (`amountStatus`):** `known` (including reported numeric `$0`), `unknown`, `formula_missing_inputs`, `not_applicable`. Non-`known` states carry `value: null` and an explicit `amountReason`. Raw non-debt source zeros (e.g., Hawesville `amountUsdM: 0`) are preserved as `rawSourcePlaceholder`.
4. **Review (`reviewStatus`):** `proposed`, `accepted`, `rejected`, `superseded`. **Strict public enforcement:** `proposed`, `rejected`, `superseded`, `conflicted`, and unreviewed records NEVER become current affirmative legal claims (`directRoles`, `partiesByRole`, `scopedSupport`, `confirmedHoldings`). Proposed records remain inspectable under `pendingReview` (with `status: "partial"` and an explicit limitation) and via the offline `--analyst-view` / `--ledger` CLI until Dave records an acceptance.

### Documentary-Basis Reopening, Bidirectional Support & Bitemporal Selection (`asOf <= knownBy`)

1. **Complete source + target endpoint binding (BDC attribution):** Each BDC mapping decision binds to both reviewed source identity/terms (`docId`, `accessionNumber`, `filingCik`, `period`, `holderEntityId`, `holderFund`, `vehicle`, `holdingBasis`, `jvOwnershipPct`, `normalizedObligor`, `tranche`, `seniority`, `rateType`, `spreadBps`, `maturity`, `maturityPrecision` — strictly separate from valuation fields `fvM`, `fundedParM`, `fvPctFundedPar`, `parBasis`) and reviewed target identity (`reviewedTargetBasis` + affirmative `FACILITY_DOCUMENTARY_PROFILES`). Missing basis, missing target profile (fail-closed), holder-to-filing CIK mismatch, vehicle/entityType mismatch, or any material term change reopens the link to `unresolved`, clears the stale active excerpt, removes any attributed holding, and preserves prior evidence in analyst views. Month-only maturities (`YYYY-MM`) never claim exact-day verification.
2. **Review cutoff (`reviewedAsOf`, defaulting to `knownBy`):** Historical queries distinguish economic date (`asOf`), public evidence cutoff (`knownBy`), and review cutoff (`reviewedAsOf`, labeled `reviewBasis: "contemporaneous"` vs `"retrospective_review"`). Both Python and JS query selectors enforce `snapshot_date_mismatch` when queried dates differ from the supplied snapshot (requiring a fresh dated reconstruction). Approvals require an explicit ISO `decidedOn` / `reviewedOn <= reviewedAsOf` (never defaulting to dataset `recordedOn`), competing non-superseding decision leaves are held as `conflict`, and public mapping rows are projected from an explicit allowlist.
3. **Point-in-time BDC holdings & event-bound lease proofs:** Attributed `holds_position_in` assertions carry a closed single-day interval (`[reportedAsOfDate, nextDay)`), projecting `operativeStatus: "unknown"` after the reported date. Hawesville lease lifecycle events (`first_hall_delivered`, `final_hall_commenced`, `lease_terminated`, `support_released`) require an explicit, accepted `eventBinding` bound to exact `leaseCode`, `eventType`, `eventDate`, `disclosedOn` (`>= eventDate`), clause/locator, and excerpt; unrelated same-issuer filings or missing proof leave prior `pending_conditions` terms intact and emit a `missing_dated_event_evidence` issue.
3. **Bidirectional support discovery:** `instrumentContext` traverses direct targets, reverse `governingInstrumentId` links (e.g., querying `ins-crwv-ddtl-55-parent-guar` or `ins-crwv-ddtl-45-ltd-guar`), and explicit `underlyingObligationIds` (e.g., querying `ins-wulf-hawesville-lease-cb1` reaches CB-1 Google support without leaking CB-2, CB-3, or the corporate revolver), deduplicated by `(assertionId, revisionId)` and keeping underlying debt balances separate from support agreement instruments.
4. **Strict evidence cutoff (`asOf <= knownBy`):**
   - Reject invalid dates or `asOf > knownBy` (future scenarios stay outside historical queries).
   - Filter `sources`, `assertions`, `observations`, `mappings`, `issues`, and `member_of` group memberships to `availableOn <= knownBy` (no blanket `2026-01-01` membership dates; cross-instrument comparison limitations such as Hawesville vs. WULF Revolver are suppressed until both instruments are publicly disclosed).
   - **Assertions (interval facts):** Exclude `rejected`/`superseded`, route `proposed` to `pendingReview`, resolve `supersedesRevisionId` chains into non-overlapping interval phases (dated first-hall, final-hall, termination, and release events never mutate `r1` or backdate rent), hold competing overlapping branches (`conflicting_competing_revisions`), and filter `effectiveFrom <= asOf < effectiveTo`.
   - **Observations (point-in-time measurements):** Filter `observedOn <= asOf` first (so a Dec 18 draw disclosed Dec 21 does not mask a Dec 17 balance), then resolve `supersedesRevisionId` / latest `observedOn`; hold conflicting balances on the same `balanceKey` and date.
5. **Phase 2.5 rule fidelity:** Reconcile referenced Phase 2.5 rule outputs by stable `(ruleId, scope, period/cutoff)` key (emitting `history_unavailable` where an existing rule only supports a single cutoff) and delegate Hawesville CSA scenario evaluation directly to `scripts/methodology_rules.py:evaluate_hawesville_csa_branch` (preserving payment-default-only deferral under `§4(h)`, `< 50.0%` early-rejection capacity trigger, and the `§12(b)(iv)` Guarantee Requirement).

## Pilot Coverage & Known Limitations (2026-12-30 Vintage)

- **Six scoped Credit Tape deals:** CoreWeave DDTL 5.5 (`$2.6B`), CoreWeave DDTL 4.5 (`$4.347B`), CoreWeave 2.875% Converts (`$4.2B`), TeraWulf Hawesville Google CSAs (CB-1, CB-2, CB-3; `pending_conditions`), TeraWulf `$400M` Corporate Revolver (14 subsidiary guarantors; zero Google support), and Core Scientific Nov 2026 `$1.125B` Bridge (2 co-borrowers, 9 guarantors, bitemporal draw ledger `$925M` → `$1,125M`).
- **22 scoped September 30, 2026 BDC observations (live unreviewed state — `0` accepted publicly until Dave's review):**
  - `DDTL_VV_550` (11 observed / 10 mark-eligible / 1 excluded / 8 distinct managers): **0 confirmed & accepted** publicly (`confirmedHoldings: []`), **7 proposed candidates** awaiting Dave's review (4 month-only `2031-09` rows `bdc-pos-15..18` + 3 day-precision `2031-09-01` rows `bdc-pos-19, 20, 24`), and **4 unresolved** (`bdc-pos-21` generic SPV, `bdc-pos-22` `DDTL V`, `bdc-pos-23` `DDTL V` + `2031-09-30` maturity, `bdc-pos-25` `DDTL V` + undisclosed funded par `null`).
  - `DDTL_V_450` (7 observed): **0 confirmed** to pilot deals (governing `DDTL V` agreement outside pilot; `bdc-pos-14` Nuveen held as `conflict` because raw schedule pairs `DDTL V-V, LLC` with `S+4.50% / 2031-11-15`; never joined to Dec 2026 `crwv_ddtl_45`).
  - `CCAC_IV` (4 observed): **0 confirmed** to pilot deals (governing credit agreement outside pilot; preserves `bdc_population_v1` maturity sensitivity `401 bps → 379 bps` ex-GECC and `independentValuationSourceCount: "unknown"`).
- **Deferred datasets:** Consolidated issuer debt (`dc_loans_comps.json`), statutory CUSIP holdings (`insurer_schedule_d.json`), regulatory dockets/tariffs, and reports are documented in `futureAdapters` and do not generate legal edges in Phase 3.0.

## CLI Reproduction, Regeneration & Rollback

```bash
# Regenerate canonical public snapshot (default dates derived deterministically from inputs)
python scripts/build_entity_relationships.py

# Write a frozen dated pilot snapshot to temporary cache
python scripts/build_entity_relationships.py --as-of 2026-12-30 --known-by 2026-12-30 --output .cache/entity-pilot.json

# Query CORZ bitemporal cutoffs (Dec 20 -> $925M vs Dec 21 -> $1,125M)
python scripts/build_entity_relationships.py --query instrument --id fac-corz-2026-nov-bridge-1125m --as-of 2026-12-20 --known-by 2026-12-20
python scripts/build_entity_relationships.py --query instrument --id fac-corz-2026-nov-bridge-1125m --as-of 2026-12-20 --known-by 2026-12-21

# Emit full unredacted analyst BDC decision ledger (includes withheld candidateIds)
python scripts/build_entity_relationships.py --ledger

# Emit structured analyst review packet (candidate vs accepted counts + pending decisions)
python scripts/build_entity_relationships.py --analyst-view

# Read-only drift & reproducibility check (used by scripts/validate.py --strict)
python scripts/build_entity_relationships.py --check

# Full verification suite
python -m unittest discover -s tests -v
node --test tests/test_*.mjs
python scripts/validate.py --strict
```

### Safe Rollback

Phase 3.0 switches zero public UI consumers and makes zero schema migrations to existing datasets. Rolling back is a single `git revert` removing `research/`, `scripts/entity_relationships.py`, `scripts/build_entity_relationships.py`, `data/entity_relationships.json`, `js/entity_relationships.js`, `docs/ENTITY_RELATIONSHIPS.md`, and the additive hooks in `scripts/validate.py` and `.github/workflows/daily-update.yml`.
