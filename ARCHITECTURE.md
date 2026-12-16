# ARCHITECTURE — Logistics Hub
Application/repository/owner: governance.json. Accepted architecture authority: LH-GOV-001 (owner authorization 2026-11-25) establishes the target modernization baseline; detailed product migration specifications remain pending.. Environments: Isolated local/preview synthetic fixtures; production Cloudflare environment is separate, actual trigger/identity to be verified.. Use ENGINEERING-BASELINE preferred stack; existing accepted stack remains until scoped amendment.
## Boundaries
Logistics Hub owns logistics operational data and serves distinct public/requester and authenticated staff/administrative trust domains. No cross-product database dependency is required. Preserve accepted account-free guest paths and role enforcement.
## Runtime and structure
Use the preferred stack in ENGINEERING-BASELINE.md where applicable. Keep server modules and bindings out of client bundles. Pin toolchain, dependencies and lockfile. Use existing Cloudflare configuration and explicit environment bindings; preview isolated from production. Prefer simple feature slices and direct functions; introduce services/queues/durable state only for measurable need.
## Frontend decisions (risk-based)
Consult relevant RESEARCH §§5–7 for material frontend architecture; capture only applicable decisions in the existing accepted spec. Choose rendering per route from freshness, SEO, personalization and interaction needs; avoid redundant hydration and frameworks. Keep state at its smallest appropriate owner; separate server, form, URL and UI state, derive instead of duplicating, reconcile optimistic actions and rollback failures. Add a store/query library only for proven complexity. Use existing API contracts; cancel obsolete requests, bound retries/backoff to safe/idempotent actions, handle timeouts and rate limits. Prefer HTTP caching and versioned assets; define private cache policies, avoid sensitive shared caches and clear user-specific state as appropriate at logout. Offline/PWA requires explicit read/write scope, sync, deduplication, conflict, quota and recovery decisions. Realtime, GraphQL, advanced rendering, localization/RTL, analytics, replay, micro-frontends and extra infrastructure are conditional, not mandatory. Use locale-aware formatting where applicable; collect only actionable, privacy-appropriate telemetry.
## Simplicity and shared ownership
Follow AGENTS.md anti-bloat rules. Keep domain flows local; adopt qualified versioned Kawing UI rather than parallel libraries. Prefer platform primitives and direct code; document consequential decisions only.
## Contracts and security
Validate external input at server boundary; typed API contracts and stable IDs. Enforce tenant/role authorization on every sensitive action; test denial. Secure sessions and least privilege; no secrets in browser, source, logs or public artifacts. Apply relevant HTTPS, contextual encoding/sanitization, CSRF, CSP/security headers, OAuth PKCE/token validation and precise CORS (not authorization); review third-party scripts and applicable isolation/integrity controls. Idempotency for retries and mutation effects; transactional integrity, unique constraints, timeouts and bounded retries. No client-only payment/authorization claims. Structured redacted logs, request correlation, explicit error responses.
## Data and releases
Version migrations; exact target, backup, restore rehearsal, rollback/reversal, reconciliation and post-change verification required for applicable data changes. Exact source/artifact identity and one deployment trigger; no automatic deployment merely because independent CI is running. Require mandatory checks and accepted review before deploy; protect main where available. Preserve last known working version. Monitor health/errors/latency and field performance. Define SLOs per product rather than invent universal budgets.
## Repository-specific details
Current application: root TypeScript/Vite, Cloudflare Worker, D1 DB and R2 evidence binding; see verified repository docs/DATA_ARCHITECTURE.md and docs/DEPLOYMENT.md. Target: React/React Router/Tailwind and qualified shared UI, with Workers, D1 and R2 preserved. Verify current route/API/schema/permission/PWA contracts before migrating. Stock quantity is movement-derived, ledger and audit append-only, stock nonnegative; prevent duplicate or stale writes. Maintain private evidence access and recoverable owner/account controls. Exact production release trigger, provider account and rollback evidence are pending verification; do not enable new deployment paths.
Document actual entrypoints, data owner/schema, integrations, roles, critical journeys, bindings, release trigger, rollback and observability. Explicitly explain inapplicable items. For a component library, specify package/export boundary, peer dependencies, version/distribution contract, fixture runtime and consumer compatibility instead of a production database.

## Public catalog and offline startup

The public catalog reads the existing posted movement ledger by index for each eligible item. Its reviewed-item rules and response shape stay the same. The app registers the service worker upon entering Self-Service or the staff Catalog. The worker uses its existing offline caches, and live API requests go to the Worker.

## Synced student directory (LH-STUDENT-01)

`migrations/0032_student_directory.sql` adds `student_directory` and `student_directory_sync_state`. `src/student-directory.ts` provides atomic generation-based sync from an optional read-only external source (`STUDENT_DIRECTORY_SOURCE_URL`), exact normalized-ID lookup for authenticated Hub staff (`GET /api/staff/student-directory/lookup` with `private, no-store`), Admin sync controls (`GET/POST /api/staff/admin/student-directory`), and graceful pre-migration fallback (`DIRECTORY_UNAVAILABLE` + `manualFallbackAllowed: true`) when `0032` has not yet been applied in production. Historical `loans` records are never mutated.

## Request correlation and error classification (`RTV3-01-F4`)

`src/measure.ts` (`newRequestId`, `classifyError`, `costLine`) and `src/worker.ts` attach an opaque 12-hex `X-Request-Id` header on `/api/*` responses, record `requestId` and typed `errorClass` in `staff_request` and `request_failed` logs without PII or raw query parameters, and return `{ error, requestId }` on unexpected 500 responses.

## Location media crop & detail parity (`LH-V2-FINALIZATION` Slice 1)

`src/location-media.ts` and `src/item-media.ts` store an optional `960px` `detail` variant and `customMetadata.cropRect` in R2 for location pictures, support non-destructive `crop=1` re-cropping against the preserved `display` object, and serve `GET /api/staff/location-media/:id/detail` and `/api/public/location-media/:id/detail` with `ETag`/`304` and `thumb` fallback for legacy location photos.

## V2.2.0 Workspace, Homespace, Team & React/Tailwind Overhaul (`LH-V22-WORKSPACE-OVERHAUL`)

- `migrations/0038_workspace_homespace_team_and_avatars.sql` adds `staff_directory.avatar_media_id`, `staff_homespace_prefs`, `team_tasks`, and `team_events`.
- Staff interactive workspaces (`/staff/assist`, `/staff/team`, Homespace modular widgets, Batch Edit Dock, Directory Sync sheet) run on React 19, React Router 8 (`MemoryRouter`), Tailwind CSS v4, shadcn/ui primitives (`src/components/ui/*`), and Lucide React, while keeping public and offline PWA shells lightweight (`src/staff-core.css` split out from `src/styles.css`).
- `STAFF_IDS` R2 stores standalone portraits under `avatars/<mediaId>` with `private, no-store` and `cross-origin-resource-policy: same-origin`; `/api/staff/me/id` serves only the signed-in user's active linked USC ID.
