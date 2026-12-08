# LH-RESTORE-MANIFEST — R2 manifest hash, binding, retention-marker, and nonnegative-stock restore checks
Status: accepted
Owner and approval reference: Earl, 2026-12-08: resolve open issue gaps and merge fixes to `main`.
Baseline commit and target: invicta-ctrl/logistics-hub main `d2fa806b03bd934747220f72c84c79c6697ffff5` (`V1.16.19`); isolated branch `slice/lh-restore-manifest` targeting `main` through protected CI.
Owner PLAN.md reference (or accepted continuation): Continuation of V2 release qualification (`https://github.com/invicta-ctrl/logistics-hub/issues/99`) and `docs/DEPLOYMENT.md`.
Requirements grilling and planning evidence, resolved decisions and remaining blockers: Issue #99 identified that `scripts/verify-restore.mjs` previously checked only D1 SQL integrity and R2 key presence, without verifying R2 binding placement, byte hashes (`sha256`), retention marker metadata (`retentionErased=1`), checkpoint parity, or nonnegative posted stock balances.
Objective and user problem: Close the restore-verification script gap identified in Issue #99 so local/isolated restore rehearsals catch silent byte corruption, wrong-bucket placement, stripped retention markers, and negative stock balances.
Scope and exclusions: `scripts/verify-restore.mjs`, `tests/verify-restore.test.ts`, `CHANGELOG.md`, `docs/CURRENT.md`, and this spec. Excludes production D1/R2 operations, `src/` runtime changes, migrations, and `product-release.json` changes.
Authority / dependencies / writer paths: Owner-authorized Antigravity execution on `D:/Documents/Projects/Logistics Hub` (`slice/lh-restore-manifest`); `AGENTS.md` and `QUALITY.md`.
Behavior, edge cases and invariants: `checkManifest` validates binding placement (`CATALOG_MEDIA`, `STAFF_IDS`, `EVIDENCE`), byte size, `sha256`, completed retention marker metadata (`EMPTY_SHA256`, `application/octet-stream`, `retentionErased: "1"`), and optional checkpoint manifest parity. `checkRestore` checks nonnegative posted stock balances when `requireNonnegativeStock` is enabled (CLI and manifest mode), while preserving backwards compatibility with existing `stored`-only callers.
Visual baseline if applicable: Non-UI verification script; no visual changes.
Acceptance criteria (observable): `npm run lint`, `tests/verify-restore.test.ts`, `tests/admin-control.test.ts`, `check-governance.mjs`, `check-release-metadata.mjs`, `check-docs.mjs`, and full hosted CI pass.
Local preview command/route and isolated resources (or justified non-applicability): Local script and Vitest SQLite fixtures only; no live server or production resources touched.
Verification (commands, regression, negative tests, visual evidence, runtime): Positive manifest + checkpoint parity test, negative controls (missing object, altered `sha256` at same key, wrong R2 binding, stripped `retentionErased` metadata, negative posted stock balance), `npm run lint`, `check-governance.mjs`, `check-docs.mjs`, and hosted CI.
Release/data impact and rollback: Tooling/test-only change (`product-release.json` remains `V1.16.19`); rollback is reverting the merge commit on `main`.
Stop: Stop after hosted CI passes, the PR is merged to `main`, and truthful verification receipts are posted to Issues #99 and #88.
Results: Local and hosted verification in progress on `slice/lh-restore-manifest`.
