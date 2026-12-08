# V2 Release Qualification Packet (Issue #99)

- **Main SHA:** `e1e3e2f3ccf3af8da5b98b9509594749c1d27add` (after PRs #104, #105, #106, #107)
- **Active product release:** `V1.16.19` (`sourceCommit: b35b2d2c16bbb48e3c6b134de07627cc8530e56e`, [v1.16.19.md](../road-to-v2/releases/v1.16.19.md))
- **Rollback target:** `V1.16.18` (`83b4aea7f13107e296e568407bdcfe17b1aec969`)
- **Database schema:** `31` migrations (`0001_core.sql`–`0031_retention_photo_cleanup.sql`)
- **Live serving check:** `https://logistics.hausc.org/` serves build fingerprint `6116f9e7cb61` (`/assets/main-BfnOUOLM.js`), matching local `dist/build.json` (`6116f9e7cb61`, `V1.16.19`); `/api/public/catalog` returned `HTTP 200`; 7-day Workers analytics show `7,584` requests and `0` errors.

## 1. Local & Hosted Verification Summary

| Gate | Command / Source | Result | Notes |
|---|---|---|---|
| **Offline, Self-Service, Security & Restore** | `npx vitest run tests/offline-queue.test.ts tests/catalogue-offline.test.ts tests/self-service.test.ts tests/self-service-browse.test.ts tests/verify-restore.test.ts tests/access.test.ts tests/hardening.test.ts tests/session.test.ts tests/audits.test.ts tests/privacy-scan.test.ts tests/dependencies.test.ts --maxWorkers=1` | **PASS** (`11/11` files, **`172/172`** tests, `18.78s`) | Covers offline queue/replay, Self-Service, RBAC/CSRF/session hardening, dependency/privacy scans, and R2 manifest/retention restore checks |
| **Isolated CLI Restore Rehearsal** | `node scripts/verify-restore.mjs <dump.sql> --manifest <actual.json> --expected-manifest <expected.json>` & `scripts/ops/r2-manifest.mjs` / `production-release.mjs verify-backup` (31 migrations, `398` items, `395` movements, `1` active loan, `4` named R2 objects including `retentionErased=1` marker) | **PASS** (exit `0`, `RESTORE_OK`) / **Negative control PASS** (altered `sha256` exited `1`: `PROBLEM: loans/LN-REH: sha256 mismatch`) | Verifies SQL integrity, foreign keys, nonnegative stock, R2 binding placement, byte hashes, retention markers, and in-memory encrypted bundle verification |
| **Hosted CI (PR #106 & PR #107)** | `CodeQL`, `checks`, `Regression suite`, `readiness/*`, `worker-e2e`, `Workers Builds` | **PASS** (`7m30s`–`7m42s`) | `worker-v1164-old-client.spec.ts` (5 cases) skipped when `E2E_ASSETS` is unset; `role-qualification` skipped on non-`workflow_dispatch` PRs |
| **Release Metadata Consistency** | `node scripts/check-release-metadata.mjs` | **PASS** | `product-release.json` (`V1.16.19`) matches `CHANGELOG.md`, `v1.16.19.md`, and `b35b2d2` |

## 2. Explicit Scope Boundaries

- Local SQLite/Playwright/Wrangler simulations and read-only live HTTP/analytics checks do not substitute for a live managed Cloudflare D1 + R2 provider restore drill or an authenticated production Administration check, which remain owner operational procedures under `docs/DEPLOYMENT.md`.
