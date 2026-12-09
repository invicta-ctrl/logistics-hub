# V2 Release Qualification Packet (Issue #99)

- **Candidate branch & source:** `slice/lh-v2-ui-photo` (`sourceCommit: 9607e65e90e311c2c2e3296febec2e2d4b4913e7`)
- **Active product release:** `V2.0` ([v2.0.md](../road-to-v2/releases/v2.0.md))
- **Rollback target:** `V1.16.23` (`1371154b1909f50466e8012c27bf5349d444e837`)
- **Road-to-V3 handoff:** Ready to begin `RTV3-01` (`V2.1`) after owner merge/deploy of `V2.0`; no Road-to-V3 implementation started in this packet.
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
