# Accepted Spec — V2.1 Foundation and Operability (RTV3-01)

## Status
ACCEPTED

## Authority
Owner: Earl
Date: 2026-12-15
Base commit: `4bc5b4d` (pre-RTV3-01 `feat/printing-unified-operations` baseline; `V2.0.5` / `V2.0` merge to `main` pending)
Release: V2.1
Product release version (V2.1–V2.9 / V3.0): V2.1
Stable milestone ID (RTV3-01–RTV3-09 / GA): RTV3-01
Deployment metadata source and Administration version acceptance (V2.1+): `product-release.json` -> private `build.json.product` -> Administration -> System `This version` panel (reusing V1.16 implementation; no second version registry or public `/build.json`).

## Outcome
Turn the inherited V2.0 system into a measured, observable, recoverable, supply-chain-hardened, Road-to-V3-ready platform with cohesive UI/UX (MUJI/Apple calm clarity + Stripe/Linear operational precision) and clean modular architecture, without breaking V2 invariants.

## In scope
- **F1 — Final V2 reconciliation:** Reproduce prior V2 code/security review findings against verified `main`; classify each (reproduced / already fixed / stale / cannot reproduce / owner decision); fix all confirmed P0s within `RTV3-01`.
- **F2 — Operational tooling and supply-chain security:** Fail-closed Git/deploy detection, SHA-pinned CI actions, stale allowlist/runtime cleanup, valid secret/private-data scanning, migration verification, production decrypt/output protections.
- **F3 — Offline reliability:** Poison-record isolation, visible/copyable/exportable/retryable/explicitly-discardable quarantine, retry fairness, non-JSON/error cleanup, head-of-line avoidance, idempotent replay evidence.
- **F4 — Observability implementation:** Correlation/request ID, structured log field contract, typed failure classes, D1/R2/provider failure visibility, and `V2.1` product-version/changelog display reusing V1.16 (`Unknown` fallback, rollback identity, authorized/denied UI checks).
- **F5 — Measurement, route inventory & fixture budgets:** Public/staff route inventory, bundle/request/payload/render/D1/R2 measurements, 1×/10×/100× fixtures with named synthetic activity profiles, frozen evidence-based budgets, and supported-browser/a11y matrix.
- **F6 — Recovery and incident proof:** Fail-closed restore tool verification, representative D1 + R2 restore proof, RPO (≤ 1h D1, ≤ 24h R2) & RTO (≤ 4h core, ≤ 8h full) proof or explicit owner amendment, SEV-1/2/3 incident runbook.
- **F7 — Ambient Assist platform hardening:** Shared task/model registry, router contracts, schema validation, privacy allowlists, quota/circuit breaker re-derived from Cloudflare Workers AI allowance/usage, provider/model replacement procedure, failure/fallback tests.
- **F8 — Product-direction amendment prep & release closure:** Pre-draft `RTV3-02+` Product Direction Amendment, list retired V2 features, define decommissioning-plan template, complete `RTV3-01` release evidence.
- **UI/UX & Architectural Refactoring (Owner-accepted 2026-12-15):** Apply MUJI/Apple + Stripe/Linear design craft (calm visual hierarchy, bounded dense panels, WCAG 2.2 AA, canonical 320/390/768/1280px breakpoints) and modularize oversized Worker/client surfaces (`src/routes/*`, `src/api-contracts.ts`) without breaking V2 invariants.

## Out of scope
- Any `RTV3-02+` domain features (Event/Demand, Resource Promise, Mission Control, Procurement).
- Duplicate version registries, public `/build.json`, or unapproved production deploys/migrations.

## Domain truth
- authoritative store: Cloudflare D1 (`DB`) for structured operational truth.
- derived state: Offline queue projections, AI advisory outputs, and `printingSummary` aggregates.
- prohibited second authorities: Local/offline caches, AI outputs, or client-side totals must never override D1.

## Bounded workloads
- population: Public/staff routes, offline queue items, AI tasks, and 1×/10×/100× synthetic fixtures.
- hard cap: `LIMIT 200` on list queries unless paginated; bounded payload/upload caps enforced server-side.
- time window: Defined per F5 activity profile (ordinary day, event-heavy day, burst/reconnect).
- payload cap: Enforced server-side on Worker upload/API boundaries.
- retry cap: Bounded exponential backoff + quarantine isolation in F3; circuit breaker in F7.

## Atomicity
- Single SQL statements or `D1.batch()` for multi-statement state transitions; DB constraints for impossible states.

## Concurrency
- Expected-current predicates (`WHERE status = ...`), affected-row assertions, and conflict responses (`409`) safe to retry.

## Idempotency
- Stable operation/idempotency keys at operation boundaries (offline replay, email/notification retries, payments).

## Offline behavior
- Poison/malformed records are isolated (non-blocking), visible, copyable/exportable, diagnosable with reason codes, retryable after correction, and explicitly discardable only by deliberate user action.

## Authorization/privacy
- Server-side role checks on all staff/admin endpoints; no PII, secrets, or private image contents in structured logs or AI prompts outside F7 privacy allowlists.

## AI
- permitted tasks: Bounded Ambient Assist tasks registered in F7 shared task/model registry.
- prohibited tasks: Autonomous authoritative writes, PII/identity leakage to external/unallowlisted models.
- data allowlist: Enforced by F7 privacy allowlists.
- fallback: Graceful degradation + circuit breaker when quota/provider fails.
- model role(s): Advisory/rebuildable only; human-approved domain actions remain authoritative.

## Performance budget
Use RTV3-01 F5 measured contract (invented budgets prohibited; frozen in F5 after F2/F4/F7 instrumentation).

## Acceptance criteria
1. All eight packets (F1–F8) complete with zero open reproducible P0s.
2. `check-release-metadata.mjs`, `check-governance.mjs`, `check-docs.mjs --staged`, `verify:privacy`, `typecheck`, `lint`, `build`, unit, and Playwright browser/a11y suites pass.
3. Administration -> System displays `V2.1` and verified release summary (reusing V1.16), with `Unknown` fallback and rollback identity verified.
4. D1 + R2 restore drill proven on non-prod target; RPO/RTO demonstrated or owner-amended.
5. `RTV3-02+` Product Direction Amendment pre-drafted for owner signature.

## Verification
- unit: Vitest unit & negative/denial suites.
- integration: Worker + D1/R2 integration tests.
- browser: Playwright desktop/mobile + WCAG AA accessibility checks.
- 1× / 10× / 100×: F5 fixture runs with recorded measurements.
- security: `verify:privacy`, SHA-pinned CI, secret/supply-chain checks, authz denial tests.
- recovery: F6 non-prod D1 + R2 restore proof.

## Rollback/recovery
- code: Cloudflare Worker version rollback.
- forward fix: Forward-fix D1 migration (never assume code rollback rewinds D1).
- restore: F6 D1 Time Travel / export + R2 bucket restore runbook.

## Owner actions
- Accept this `LH-RTV3-01-FOUNDATION.md` specification (recorded 2026-12-15).
- Approve `V2.0.5` / `V2.0` merge to `main` and live verification before starting `RTV3-01` implementation.
- Review and sign `07_PRODUCT_DIRECTION_AMENDMENT_DRAFT.md` (F8 output) before `RTV3-02` starts.
