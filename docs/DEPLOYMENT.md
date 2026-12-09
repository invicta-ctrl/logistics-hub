# Deployment and access — Logistics Hub on Cloudflare

**LIVE-STATE SAFETY NOTE (2026-10-11 documentation audit):** This runbook includes dated launch and version-specific migration/deployment instructions retained as historical evidence. Before performing production changes, verify the actual Cloudflare Build/Deploy settings, current `main` and deploy SHA, active production migration level, Cloud Operations manifest, permission, preflight and rollback. Historical “today”, “pending migration” or historical branch steps are NOT current execution authority. Follow `AGENTS.md`, the Cloud Operations amendment and `docs/DOCUMENTATION_STATUS.md`.

Current V1.16 release controls use the existing **Deploy** workflow and the [CI switch-over procedure](#ci-deploy-gate-switch-over-r9-historical-setup-instructions--verify-current-settings) below. Activation is **BLOCKED_EXTERNAL** until actual repository rules and Cloudflare production triggers are independently verified. The dated Owner Console launch instructions are historical operations guidance, not authorization for a second normal deployment path. Accounts are managed through the site's Administration page or Owner Console, both using the authenticated Admin API.

| Resource | Name |
| --- | --- |
| Worker | `logistics-hub` (`https://logistics-hub.<account-subdomain>.workers.dev`) |
| D1 | `logistics-hub` (binding `DB`, id in `wrangler.jsonc`) |
| Secret | `SESSION_SECRET`, generated once on the first deploy and never regenerated |
| R2 | `logistics-hub-evidence` (binding `EVIDENCE`): loan photos, private, streamed only through the Worker to signed-in staff. Create it once before the first deploy that includes Part 4: `npx wrangler r2 bucket create logistics-hub-evidence` |

Never target `hau-usc-logistics-production` or `hau-usc-logistics-staging`. The console refuses to deploy if `wrangler.jsonc` references either one.

## Roles

| Role | Can do |
| --- | --- |
| **Staff** | Inventory; their own name, username and password |
| **Administrator** | Everything Staff can, plus create and manage **Staff** accounts |
| **Owner** | Everything: Staff, Administrators and other Owners, roles, and the owner recovery key |

Rules enforced by the Worker on every request: an Administrator can never create, change, reset, disable or promote an Owner or another Administrator (including themselves). The last active Owner cannot be disabled or demoted. Passwords are stored only as PBKDF2 hashes. A password reset, username change, role change or disable ends that account's sessions. An account created or reset by someone else must choose its own password at the next sign-in. Sign-in is limited to 5 attempts a minute and recovery to 5 per 15 minutes per client. Account changes are recorded in `audit_log` (no secrets), shown as *Security activity* on the Administration page.

## The Owner Console

On Windows, double-click **`D:\Documents\Logi hub access\LOGISTICS_ADMIN.cmd`**. The console creates this launcher the first time it runs on a PC with a `D:` drive; `npm run admin -- install-launcher [folder]` recreates it. The launcher only points at the shared worktree `D:\Documents\HAU-USC Logistics Hub\workspace\logistics-hub` and runs its `LOGISTICS_ADMIN.cmd`, so it never holds a second copy of the app. On other systems, run `npm run admin`.

```
Accounts          1 Sign in · 2 List · 3 Create · 4 Reset password · 5 Edit (name, username, role)
                  6 Enable/disable · 7 Sign out everywhere
Owner recovery    8 Forgot owner password · 9 Pair this computer · 10 Rotate or delete the key
Developer         11 Preview status · 12 Production status · 13 Deploy verified main (retired) · 14 First-time owner setup
S                 Switch site (production / local preview)
```

Options 1–10 talk to the site over HTTPS as a signed-in user, exactly like the browser. They need **no Cloudflare sign-in and no database access**, and the site enforces the same rules as the website. Only options 12 and 14 use Wrangler (13 is retired and refuses) (`npx wrangler login` once, or a `CLOUDFLARE_API_TOKEN`). The console keeps per-user settings (production address, paired key) in `%LOCALAPPDATA%\LogisticsHub`, outside the repository. Production writes ask you to type `yes`.

## Owner recovery key

- A 256-bit random key, formatted `LHR1.<id>.<secret>`. D1 stores only its SHA-256 verifier.
- It can do exactly one thing: set a new password for its Owner account, re-enable it, and sign it out everywhere. It cannot sign in, and it cannot touch inventory or accounts. Recovery attempts are rate limited and audited.
- It is **single-use**. Issuing a new key revokes the old one. Revoking leaves no key. Losing the Owner role also ends it.
- **Pair this computer (9):** the key is encrypted with Windows DPAPI for your Windows user and saved in `%LOCALAPPDATA%\LogisticsHub\owner-recovery.dpapi.json`. It is never stored in Git, `.env`, plaintext JSON or a `.cmd` file. The console offers to show it once for an offline copy (paper or a password manager).
- **Forgot owner password (8):** the console uses the paired key, or asks you to paste an offline one. You choose the new password. It then signs you in and immediately issues and pairs a fresh key.
- Without any key, a forgotten Owner password needs Cloudflare access (a new owner via option 14 is refused while an Owner exists; use D1 Time Travel or ask the Cloudflare account holder).

## First launch (Earl's PC)

1. `npx wrangler login` once.
2. Console **12. Production status:** checks sign-in, that D1 `logistics-hub` matches `wrangler.jsonc`, pending migrations, the Worker and `SESSION_SECRET`.
3. **Deploy:** push or merge to `main`; Workers Builds deploys it. Console **13. Deploy verified main** is **retired** (2026-11-05, LH-RECORDS-01): it refuses and deploys nothing, because release preparation and migrations never run from a PC (`AGENTS.md`). Migrations go through the Cloud Operations lane (`.github/workflows/production-ops.yml`). The old direct-Wrangler route is in Git history only.
4. Console **14. First-time owner setup.** This works only while production has no Owner. Type your own username, display name and password; the console hashes the password locally. It signs you in and pairs this computer (step 9).
5. Create Administrators and Staff from the website's **Administration** page or console option 3.

## Verification

`npm run admin -- verify <url>` checks:
- landing and Lending Hub return 200 with the CSP and frame-blocking headers;
- the public catalog has an `ETag`/`304`;
- staff APIs and pages require sign-in, and anonymous stock writes are rejected;
- sign-in is configured;
- D1 has 397+ items, and ITM-0001's −1 migration evidence is the only discrepancy.

## Rollback

- **Worker:** `npx wrangler rollback <previous version id>` (from `npx wrangler deployments list`), or redeploy the previous `main` through Workers Builds.
- **Data:** `npx wrangler d1 time-travel restore DB --bookmark=<bookmark>` (the Cloud Operations lane records one before each migration).
- **Access:** disable an account (Administration page or console 6); this ends its sessions immediately.

Remote D1 rejects explicit `BEGIN TRANSACTION`/`COMMIT` and queries over 100 KB; `tests/migration.test.ts` enforces both. Migration `0011` rebuilds `staff_accounts` to add roles, which ends all existing sessions once. Migration `0012` (Part 2) only adds an index.

Workers Builds deploys every push to `main` automatically (until "Deploys from CI" below is switched on), but it does not apply D1 migrations. Before pushing a `main` that adds a migration, apply it to production through the Cloud Operations lane (`.github/workflows/production-ops.yml`, `ops/releases/<release>.json`), never from a PC; Console 13 is retired. Migrations must stay safe for the code already live, so it keeps working until the push lands. Migration `0013` (Part 3) is additive: a movement reason column, an optional expiry column and the `reorders` table. Migration `0014` (Part 4) reclassifies the 112 "Saleable" items as Consumable (audited per item), replaces the never-used, empty `loans` / `loan_items` / `evidence` placeholders with the new `loans` table, and bumps the revision; the Part 3 code references none of those tables and accepts Consumable, so it is safe to apply first.

A deploy that adds a binding needs the resource first: Part 4 adds the R2 bucket above, and a push without it fails the Workers Builds deploy (the live version keeps serving). Order for Part 4: create the bucket, apply `0014`, then push `main`.

Migration `0015` (Part 4.5, phone Self-Service) is additive: `items.self_service` (no longer read once items are offered by type), the new `self_service_events` table with a trigger that keeps a staff resolution final, then a revision bump. The Part 4 code never reads either, so it is safe to apply first. It adds no binding (loan photos from phones go to the same `EVIDENCE` bucket). Order for Part 4.5: apply `0015` to production, verify it, then push `main`:

```
npx wrangler d1 migrations list DB --remote        # shows 0015_self_service.sql as the only pending migration
npx wrangler d1 migrations apply DB --remote       # applies 0015 exactly once
npx wrangler d1 execute DB --remote --command "SELECT COUNT(*) AS offered FROM items WHERE self_service = 1; SELECT COUNT(*) AS events FROM self_service_events;"   # both 0
npx wrangler d1 execute DB --remote --command "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'self_service_events_resolved_final';"   # one row
```

The trigger was added to `0015` on 2026-09-29, before the migration reached production. A **local** preview database that applied an earlier `0015` lacks it; delete the local state (`.wrangler/state`) so `npm run dev:live` rebuilds it, or add the trigger by hand with `npx wrangler d1 execute DB --local --command "CREATE TRIGGER IF NOT EXISTS self_service_events_resolved_final BEFORE UPDATE ON self_service_events WHEN OLD.resolved_at IS NOT NULL BEGIN SELECT RAISE(ABORT, 'self_service_event_resolved'); END;"`.

After the push deploys: `npm run admin -- verify https://logistics.hausc.org`, then open `https://logistics.hausc.org/self-service` on a phone (it should say there is nothing to take or borrow yet), `…/manifest.webmanifest` (`application/manifest+json`) and `…/sw.js` (`Cache-Control: no-cache`). Turn on self-service for one real item from its Edit details, take or borrow it from a phone, and confirm the record under **Self-service** in the staff workspace.

Part 5 (Activity and exports) needs no migration and no binding: its code reads existing tables only, so `main` can be pushed without touching D1. Migration `0016` adds five read indexes and nothing else; production works without it (`docs/ACTIVITY_PERF.md`: about 10 ms per page at today's size) and it matters only as the ledger grows. Applying it is a separate, explicitly authorized step (bookmark, list, apply once, then check the five index names in `sqlite_master`), never bundled into a release. After the push deploys: as Staff, open **Activity**, search, filter and **Load older**; export the whole list once with **Export CSV** (if the export fails with a resource error, the Workers plan's CPU limit is the likely cause: narrow the dates and see `docs/ACTIVITY_PERF.md`); as an Owner, confirm the export appears under **Accounts & exports**; signed out, `POST /api/staff/activity/export` answers 401 or 403.

Part 5B (Open-Unit Tracking) **needs migration `0017` before its code reaches `main`**: the code reads `items.consumption_mode` and `open_units` on every inventory and phone catalog request. `0017` is safe for the code already live (Part 5 core): it adds a column with a default (`WHOLE_UNIT` for every item, nothing reclassified), the empty `open_units` table, triggers that do nothing while no unit is open, and rebuilds `self_service_events` with the same columns, rows, indexes and resolution trigger so its `CHECK` also accepts `USE`. No quantity or movement is touched. `wrangler d1 migrations apply` applies pending migrations in order, so `0016` (Part 5's read indexes) goes first. Order, from the release commit, with Earl's explicit authorization:

```bash
npx wrangler d1 time-travel info DB                # record the bookmark (rollback point) before anything changes
npx wrangler d1 migrations list DB --remote        # must list exactly 0016_activity_feed_index.sql and 0017_open_units.sql
npx wrangler d1 migrations apply DB --remote       # applies both, once; never re-run 0015
```

Then, read-only: `SELECT COUNT(*) FROM items WHERE consumption_mode <> 'WHOLE_UNIT'` is 0; `SELECT COUNT(*) FROM open_units` is 0; `self_service_events` has the same row count as before; `sqlite_master` lists `open_units`, the four `open_units`/`items`/`inventory_movements` triggers, `self_service_events_resolved_final` and the six `self_service_events` indexes; the on-hand total over `inventory_balances` is unchanged. Only then merge the Part 5B pull request to `main`. Rollback before the merge: restore the bookmark (`npx wrangler d1 time-travel restore DB --bookmark=<bookmark>`), which also discards anything recorded since.

**Applied 2026-10-02** (Earl, from his worktree: `0016` from `main`, then `0017` from `slice/part-05b-open-units`, each with `wrangler d1 migrations apply DB --remote`; `d1_migrations` now lists 17). Before it, a throwaway D1 built from production's exact schema took both migrations as one request each and showed the triggers working on real D1 (it was deleted afterwards). Pre-change point for Time Travel: 2026-10-02T02:11:43Z. Read-only post-checks matched the pre-change snapshot: 549 items with the same types, none reclassified (all `WHOLE_UNIT`), 689 movements, 97,000 units on hand, the 22 phone records identical (same ids, states and text lengths, including the return still waiting for staff), 0 open units, revision 203 → 204, no foreign-key problems, every index and trigger present and no leftover table. Then `main` was fast-forwarded to the PR #5 head. After the deploy: in Inventory, set a ream-type Consumable to **Open and use gradually**, open a unit, record a use, mark it empty (on hand −1), and check the item's History and Activity; on a phone, the item shows **Use**.

Part 6 (Administration + Hardening) **needs migrations `0018` and `0019` before its code reaches `main`**: the Worker reads `system_settings` on every phone catalog and sync call and on every staff session request, so without `0018` those fail. `0018` is safe for the code already live: it only adds the table with one row, `self_service = paused`, which that code ignores (it still reads the `SELF_SERVICE` variable, also paused). `0019` replaces the trigger that makes a resolved phone record immutable with one that still refuses every change except replacing its identity with the erased marker, which is what the Owner's retention action needs; code already live never changes a resolved record, so it behaves the same. Only Earl applies them to production. Order, from the Part 6 branch:

```bash
npx wrangler d1 export DB --remote --output data/private/backup-YYYYMMDD.sql   # a dump first (see Backups and restore)
npx wrangler d1 time-travel info DB                # record the bookmark (rollback point)
npx wrangler d1 migrations list DB --remote        # must list exactly 0018_system_settings.sql and 0019_retention_erasure.sql
npx wrangler d1 migrations apply DB --remote       # applies both, once, in order
```

Then, read-only: `SELECT key, value FROM system_settings` returns one row, `self_service | paused`; `SELECT COUNT(*) FROM d1_migrations` is one more than before; `sqlite_master` lists `self_service_events_resolved_final` (now with the erasure exception); the item, movement, loan and phone-record counts are unchanged. Only then merge the Part 6 pull request to `main`. After the deploy, sign in as an Owner or Administrator, open Administration, and confirm **Self-Service on phones** reads *Closed for maintenance*; the phone catalog still answers 503. Reopening is a decision for Earl, made on that page. **Old personal details** (Owner only) lists what is due before it removes anything; take a dump first (Backups and restore) and expect it to list nothing for a long time: loans exist only since 2026-09-29 (migration `0014`) and phone records since 2026-09-30, so the first records fall due in autumn 2027. Rollback before the merge: restore the bookmark (`npx wrangler d1 time-travel restore DB --bookmark=<bookmark>`).

**Applied 2026-10-02** (Earl, from a clean temporary clone of `slice/part-06-plan` at `8c7b0b1`, because the shared worktree had uncommitted local edits and was left alone). Before it: a dump (`data/private/backup-20261002.sql`, private) and a Time Travel bookmark taken at about 09:09 UTC (kept by Earl, not recorded here); `migrations list` showed exactly `0018` and `0019`. `migrations apply DB --remote` applied both; read-only post-checks: `system_settings` is one row, `self_service | paused`; `d1_migrations` has 19 rows; 549 items, 689 movements and 97,000 on hand, equal to the pre-change snapshot. The new trigger's SQL was not read back. Then `main` was fast-forwarded to the branch.

V1.2 (Item profiles and media) **needs a new R2 bucket and migration `0020` before its code reaches `main`**. The Worker binds `CATALOG_MEDIA` to the bucket `logistics-hub-catalog-media`, and a deploy that binds a bucket that does not exist fails; the Items list reads `item_media` on every load, so without `0020` it fails too. Both are safe for the code already live: the bucket is empty and the table is new and ignored by it. Only Earl runs them, from the V1.2 branch:

```bash
npx wrangler r2 bucket create logistics-hub-catalog-media   # private: never add public access or a custom domain to it
npx wrangler r2 bucket list                                 # shows it beside logistics-hub-evidence (loan photos), which stays separate
npx wrangler d1 export DB --remote --output data/private/backup-YYYYMMDD.sql   # a dump first (see Backups and restore)
npx wrangler d1 time-travel info DB                # record the bookmark (rollback point)
npx wrangler d1 migrations list DB --remote        # must list exactly 0020_item_media.sql
npx wrangler d1 migrations apply DB --remote       # applies it once
```

Then, read-only: `SELECT COUNT(*) FROM item_media` is 0; `sqlite_master` lists `item_media`; `SELECT COUNT(*) FROM d1_migrations` is one more than before; the item, movement and on-hand counts are unchanged. Only then merge the V1.2 branch to `main`. Rollback before the merge: the migration only adds an empty table, so `DROP TABLE item_media` (while it is empty) or the Time Travel bookmark undoes it; an empty bucket can simply stay. After the merge, photos live in the bucket under `items/<id>/display` and `items/<id>/thumb`, and `item_media` is the only thing that refers to them. Redeploying the previous `main` leaves them untouched, because that code ignores them; restoring D1 to an earlier bookmark would leave unreferenced files in the bucket, which are harmless and invisible. After the deploy: open an item in Items, add a photo, check the list shows its thumbnail and the photo opens large, then remove it and read the three entries in Activity.

## CI deploy-gate switch-over (R9; historical setup instructions — verify current settings)

**As recorded when R9 was written (2026-10-03),** Workers Builds deployed every push to `main`, even one whose CI failed (finding R9 of `docs/specs/accepted/2026-10-03-review-hardening-amendment.md`). `.github/workflows/deploy.yml` replaces that with a deploy of only a commit on `main` whose CI passed. **Do not infer today's state from this historical note.** Verify the actual current Workers Builds/CI deploy switch, GitHub environment, `DEPLOY_FROM_CI` and workflow runs before treating R9 as pending or fixed. Nothing in this file is evidence that the switch-over has since occurred.

What the workflow does once on:
- **After CI on `main`:** it runs only when CI concluded `success` for a push to `main` in this repository. A failed, cancelled or skipped run never reaches the job. It checks out that exact commit and deploys only if it is still `main`'s head (an older green run never replaces a newer commit).
- **Security before provider access:** the same deploy-gate requires the latest exact-source main push CodeQL analysis and the combined `CodeQL` check from GitHub Advanced Security to conclude `success`. Missing, failed, skipped, neutral, unreadable or unfinished results refuse deployment; pending results have a bounded 120-second wait. A successful analysis workflow alone is insufficient. Manual qualification's skipped jobs have distinct names and cannot satisfy required `checks` or `worker-e2e` contexts.
- **Automatic migrations (LH-AUTO-MIGRATE):** the `migrate` job of the same workflow (`scripts/ops/auto-migrate.mjs`) runs after a green CI on `main`, and on a manual `deploy`, once the exact-source CodeQL and combined security check pass and before any deploy. With nothing pending it asks one read-only question and writes nothing. With a migration pending it first proves the target is this project's one D1 database (`wrangler.jsonc` binds exactly `DB` / `logistics-hub` and names none of the retired resources), that each pending file sorts after everything applied, stays under remote D1's 100 KB limit and has no explicit transaction; then it exports the whole database, encrypts it to `OPS_BACKUP_PUBLIC_KEY` (RSA, 3072 bits or more; the private key stays offline with Earl), records a Time Travel bookmark, applies the pending files, and checks that `d1_migrations` lists exactly the old list plus them. Any doubt stops the run before the deploy. The public log shows only a curated report; the ciphertext backup is kept as the `auto-migrate-backup-<run id>` artifact for 90 days. Pause it with the repository variable `AUTO_MIGRATE=false` (code-only deploys continue). While Workers Builds still deploys `main` about a minute after a push, the schema arrives when CI finishes, so a migration must stay safe for the code that is live before it lands (additive, with the code tolerating its absence); the Cloud Operations lane below remains for R2 buckets and any other manifest-governed change.
- **Before any deploy:** `scripts/ops/deploy-gate.mjs` asks production the one read-only question `SELECT name FROM d1_migrations` and refuses while the commit carries a migration production has not applied. It stays as the independent check after the automatic step.
- **Rollback:** Actions → Deploy → Run workflow on `main`. Set `action` = `rollback`, `target` = the Worker version id (`npx wrangler deployments list` or the Cloudflare dashboard; the public run log never shows it), a `reason`, and `confirm` = `ROLLBACK <version id>`.
- **Manual or emergency deploy:** set `action` = `deploy`, `target` = the full commit on `main`, a `reason`, and `confirm` = `DEPLOY <commit>`. That commit's CI must have passed unless `override_ci` is ticked. An override is recorded on the Worker version and in the run. Security and migration gates always apply. Build metadata uses the selected checkout SHA, including a redeploy of an older qualified main commit, rather than the workflow caller's SHA.
- Each deploy carries `ci|manual|override <commit>: <reason>` as its Worker version message, so `wrangler deployments list` shows what is live and why.
- **Public logs (V116-QH03):** this repository's run logs and summaries are public, and Wrangler prints Worker version ids, the account's `workers.dev` address and deployment authors. So deploy and rollback keep Wrangler's output on the runner and show only a curated status; on failure, the exit code and any Cloudflare error codes. Reproduce the detail privately (the Owner Console, or `npm ci`, `npm run build` and `npx wrangler deploy --dry-run` in a clean checkout of that commit) or read the deployments in the Cloudflare dashboard. A rollback target is masked before any step can show it, a deploy target that is not a full commit is refused before any step shows it, and so is a `confirm` that does not match, since a mistyped copy of an id is not masked. The `reason` is public and printed on one line: keep version ids out of it.

- **Shipping, smoke check and automatic rollback (LH-CD-01, 2026-11-12):** after the switch, merge with `node scripts/ops/ship.mjs <pr> --push` (dry run without `--push`), never the merge button. It fast-forwards `main` to the PR's checked head. Before a real deploy, `Deploy` records the live Worker version on the runner, masked, and it refuses to deploy if it cannot read one. After the deploy, `scripts/ops/smoke.mjs` checks that the live home page loads this build's entry bundle and that the public catalog answers, retrying for up to about two minutes. On a failure, the workflow rolls back to the recorded version and fails the run. Detail: `docs/road-to-v2/v1.17-ci-only-deploy-task.md`, "After the switch".

**2026-10-16:** Earl kept Workers Builds as V1.16's production path. The switch below (a fresh step 1 preflight, steps 4 and 5, and the backout) is the separate V1.17 task, `docs/road-to-v2/v1.17-ci-only-deploy-task.md`.

Authorized administrator steps for V116-QH03, in order; a source merge does not apply these settings:
1. **Preflight and authority.** Freeze integration. Capture current main/qualification IDs, branch rules, `DEPLOY_FROM_CI`, production environment protections, the intended Worker's linked repository/main trigger settings and known-good immutable Worker version in private evidence. Verify the existing credential's D1 read and intended Worker deployment scope; successful AI inference or deploy dry-run proves neither. Obtain authorization for this exact reversible settings change. Unreadable settings or insufficient scope remain BLOCKED_EXTERNAL; do not create or widen a token without separate exact-scope authority. No account, data, bucket or migration change belongs to this procedure.
2. **Required main protection.** Enforce `checks` and `worker-e2e` from GitHub Actions (app15368), combined `CodeQL` from GitHub Advanced Security (app57789), current-base strictness, administrator enforcement, and no force pushes/deletion. Preserve existing access/review requirements. Qualified fast-forward integration retains its tested SHA; any newly generated merge SHA requires its own checks. Read back the actual rules; repository files are not evidence of enforcement.
3. **Dry run.** Set `DEPLOY_FROM_CI=dry-run` while the existing Workers Builds production trigger remains enabled. Re-run successful exact-main push CI to exercise the existing `workflow_run` path without model inference. Verify exact-source CI/security, production migration gate, selected-source build and `wrangler deploy --dry-run`; no upload. API denial or any pending carried migration stops the switch-over. Production preparation, if separately needed, remains in Cloud Operations. Dry-run does not prove deployment permission.
4. **One normal path.** Disable only the independent automatic production-main trigger for Worker `logistics-hub`, preserving its repository link/previews and all unrelated services. Confirm no other automatic production trigger remains. Set `DEPLOY_FROM_CI=true`; replay the already-successful main push CI or integrate the next independently qualified protected source. Retain audited manual emergency deploy/rollback as exceptional operations.
5. **Actual postflight.** Read back main rules/app bindings, switch and Cloudflare triggers. Verify one Deploy bound to its exact SHA, successful CI/analysis/combined security, migration gate and immutable Worker message `ci <commit>`. Confirm only one normal production version transition and no overlapping independent build deployment. Compare affected deployed assets with the qualified build, run the existing public verifier and use an authorized test session for private System/version/changelog QA. Record a safe enforcement-denial probe if tools permit; do not publish failing code to test protection. Unreadable/unrun proof stays UNVERIFIED.

**Backout:** freeze merges, restore `DEPLOY_FROM_CI` to its privately captured prior value and drain any running deploy. If necessary, use the existing audited rollback to the captured immutable Worker version, preserving inventory data and that artifact's original product identity. Restore the captured independent production trigger only after CI deployment is disabled/drained; never enable both normal paths. Retain required branch checks where safe, or restore their captured configuration as an audited emergency. Restoring an unenforced path reopens QH03. No credential/account changes are included. Keep private operational evidence and sanitized status in the canonical qualification record.

## Backups and restore

What protects what (Part 6.2, decision D3):

| Data | Protection | Gap |
|---|---|---|
| D1: items, movements, loans, phone records, accounts, audit | Time Travel (`npx wrangler d1 time-travel info DB`; restore with `time-travel restore`), plus a SQL dump on demand | The Time Travel window depends on the Cloudflare plan: read it from the Cloudflare docs for the plan in use, do not assume it |
| R2 evidence photos | none | No copy, no versioning. A deleted photo (by retention, or by deleting the bucket) cannot be brought back; D1 keeps only its key. Accepted because the photos are short-lived evidence and Part 6.4 erases them on schedule |
| Worker code | Git (`main`) and `npx wrangler rollback` | none |

**Take a dump** (read-only on production) before any migration, retention run or bulk change, beside the Time Travel bookmark:

```
npx wrangler d1 export DB --remote --output data/private/backup-YYYYMMDD.sql
```

The file holds every account's password hash, student IDs and names. It stays under `data/private/` (ignored by Git) or other private storage; never commit, attach or paste it.

**Restore from a dump** into a new, empty database, never over the live one (`wrangler d1 execute --file` leaves a failed import unapplied, so a retry is safe):

```
npx wrangler d1 create logistics-hub-restore
npx wrangler d1 execute logistics-hub-restore --remote --file data/private/backup-YYYYMMDD.sql
```

Then compare it with what you expect (`SELECT COUNT(*)` on `items`, `inventory_movements`, `staff_accounts`, `loans`, `self_service_events`; `d1_migrations` lists every migration) before pointing anything at it. To undo a bad change in place, use Time Travel restore instead (it also discards what was recorded since the bookmark). Pointing the Worker at a restored database means changing `database_id` in `wrangler.jsonc`, which is an owner decision.

**Rehearsed on 2026-10-02 (Claude Cloud, local only):** a local D1 migrated through 0017 with an owner account was exported with `wrangler d1 export DB --local` and restored into an empty local database with `wrangler d1 execute --file`. Result: all 49 schema objects (tables, indexes, 8 triggers, 1 view) identical; 16 tables with 922 rows, equal table by table (397 items, 393 movements, 17 `d1_migrations`); `PRAGMA foreign_key_check` clean. **Not rehearsed:** any remote restore or Time Travel restore. That needs a throwaway remote database or Earl's own run; until then both remote paths are documented but unproven here.


### Checking a restored database (V1.14)

A dump is only as good as what it restores. Before pointing anything at a restored database, check the dump itself, locally and read-only:

```
node scripts/verify-restore.mjs data/private/backup-YYYYMMDD.sql [--keys data/private/r2-keys.txt]
```

It loads the dump into a private in-memory database (nothing is sent anywhere) and reports: SQLite's own integrity check, rows that point at rows that are not there, migrations the code carries that the dump lacks (or the reverse), posted movements with no quantity, and the counts of items, movements, loans, accounts and Self-Service records to compare with what you expect. With `--keys`, a text file of R2 object keys (one per line, from the three buckets together; the Cloudflare dashboard or any S3-compatible listing gives them), it also names media the database refers to that R2 no longer holds, and media R2 holds that no row refers to. It prints `RESTORE_OK` only when nothing is wrong. Run it on the dump taken before a change and again on the dump taken after a Time Travel restore; a difference is the thing to look at. The dump holds personal data: keep it under `data/private/`.

Limits: it cannot see R2 itself (no listing without credentials), and an object that exists in R2 but is unreadable is not detected. Loan photos are evidence that retention erases on schedule, so a "named but missing" loan photo after its erase date is expected.

## Operating notes

- **Staff Directory** (V1.3): Administration → Staff → Open the Staff Directory, for administrators and owners only (STAFF never reaches it, on the page or the API). Administrators keep profiles and link sign-ins (an administrator only for STAFF accounts and their own; the profile of someone linked to an administrator or owner is the owner's to edit) and open ID scans; only the owner imports, adds, replaces or removes scans. Scans live only in the private `logistics-hub-staff-ids` bucket, are served `private, no-store` and same-origin only, are never cached by the service worker, and have no public, Self-Service or catalog address. Each opening is an Activity entry (once per viewer and card in ten minutes) and a viewer may fetch at most 120 scans in ten minutes. Remove the scans of people who have left once they are no longer needed (the profile says so for an inactive person with scans).
- **Administration → System** (V1.13): read-only, checked at the moment it is opened. It shows the build identifier, the commit when the build was given one (`WORKERS_CI_COMMIT_SHA`, or `GITHUB_SHA` when it is a full 40-character hash; otherwise it says "Not recorded"), the migrations the build carries against the ones the database has applied, and whether D1, the three R2 buckets and Self-Service answer now (each check waits at most two seconds). Use it after a deploy: a migration named as not applied means the code is ahead of the database. It changes nothing, applies no migration and shows no backup or restore evidence, because the Worker holds no Cloudflare or GitHub credentials; backup evidence stays in the Production operations run. The build record is `dist/build.json`; only the Worker reads it and `/build.json` is 404 publicly.
- **Item photos** (V1.2): any signed-in staff member can add, change or remove an item's photo (the same people who can edit an item); each change is an Activity entry. Since 2026-10-03 the small 320 px thumbnail is public (the Lending Hub and Self-Service lists and the Self-Service item sheet show it, so people can recognise what they are looking for): `GET /api/public/media/<id>/thumb` answers only while that id is the item's current photo and a public list shows the item (listed on the Lending Hub, or offered in Self-Service while it is open), with `cache-control: public, max-age=3600` (a removed photo can linger up to an hour in a browser that already loaded it). The 1280 px picture has no public address and is served only to signed-in staff. Photos sit in their own bucket, apart from loan photos (which stay staff-only). Staff are told, where they add a photo, that everyone will see it. Amendment: `docs/specs/accepted/2026-10-03-public-item-photos-amendment.md`. The browser sends two small JPEGs (long sides 1280 and 320 px); the original never leaves the device, and the Worker rebuilds each JPEG without EXIF, location, colour-profile or comment data. If a delete in R2 fails after a replace or removal, an unused file stays in the bucket; nothing in D1 points at it.

- **Self-Service is open or closed by a setting** (Part 6.3, migration `0018`): Administration → **Self-Service** → Self-Service on phones (Administrator or Owner) closes it for maintenance or reopens it at once, with no deploy, and each change is an Activity entry. Closed, the Worker answers the phone catalog and sync with 503 and records nothing; phones keep what they saved and send it when it reopens (about 30 s after the next check). `0018` seeds it **closed**, as it has been since 2026-10-02 (PR #8), so deploying the code that reads it cannot reopen it; the old `SELF_SERVICE` variable in `wrangler.jsonc` no longer exists. Local end-to-end tests open it in their own throwaway database. While closed, administrators test it in Administration → Self-Service → Test Self-Service; their records wait in Self-service as tests (Dismiss them when done).
- The public Lending Hub is empty until staff publish items from *Ready to list*. This is fail-closed by design.
- Quantities change only through Stock in, Stock out and Count. The ledger is append-only.
- `ITM-0001` intentionally stays at 7 (movement-derived) against the legacy 8.

## V1.3 Staff Directory: production preparation and the private ID import

V1.3 **needs a new private R2 bucket (`logistics-hub-staff-ids`, binding `STAFF_IDS`) and migration `0021_staff_directory.sql` before its code reaches `main`**: a deploy that binds a missing bucket fails, and the directory reads the two new tables. Both are safe for the code already live (an empty bucket nobody binds yet; two new empty tables it ignores). The manifest is `ops/releases/v1.3.json`. All steps are Earl's:

1. **Put the manifest on `main`** (the lane reads manifests from `main` only; nothing else changes): `git fetch origin && git switch main && git pull && git checkout origin/road-to-v2/v1.3-staff-directory -- ops/releases/v1.3.json && git commit -m "ops: V1.3 release manifest" && git push`. CI runs; it changes nothing in production.
2. **Preflight, then prepare** (Cloud Operations, below): `release` = `v1.3`, `expected_sha` = the head of `road-to-v2/v1.3-staff-directory` (`git rev-parse origin/road-to-v2/v1.3-staff-directory`), `mode` = `preflight`; then `prepare` with `confirm` = `PREPARE v1.3 <that sha>`. Expected: 20 applied migrations before, exactly `0021_staff_directory.sql` pending, `logistics-hub-staff-ids` absent, `logistics-hub-evidence` and `logistics-hub-catalog-media` present; after: schema adds exactly `staff_directory`, `staff_id_cards` and their six autoindexes, both tables empty, the figures unchanged, the new bucket private. Result **READY_TO_MERGE**.
3. **Integrate** V1.3 to `main` by the normal protocol (CI green); Workers Builds deploys it. Check signed out: `/api/staff/admin/directory` answers 401 and `/staff/admin/directory` redirects.
4. **Import the official IDs (private, in a browser; nothing goes through Git, GitHub or a CI artifact).**
   - In Google Drive open the authorized folder `010. Official IDs` (the link in Earl's instruction of 2026-10-03) → Download. Unzip the download on the device you will use (it holds personal data: not in a synced or shared folder).
   - Sign in as the owner → Administration → Staff → Open the Staff Directory → **Import ID scans** → **Choose folder** → the unzipped `010. Official IDs`. The check runs on the device and uploads nothing.
   - Compare the check with the expected source (read-only Drive audit of 2026-10-03, `docs/road-to-v2/releases/v1.3.md`): 4 files, **2 complete pairs, both in `[DEM] Official ID`**, nothing to review, `[DoL] Official ID` empty, no `OFFICERS` folder. If the folder has changed since, the check reports what it finds; anything under "Needs a person" is left out and is fixed in a copy of the folder (rename to `Name_Initial_Front_CODE.png`, etc.), never guessed.
   - Press **Import**. Each pair is re-encoded on the device and sent to `STAFF_IDS`; each is an Activity entry ("ID scans imported"). Importing the same folder again changes nothing.
   - **First import (2026-10-03):** the two DEM people already exist in production with complete profiles (prepared in D1 on Earl's go-ahead, with the import's keys). The check shows 2 ready pairs, Import attaches the scans to those two entries, and no new person appears; there is nothing to complete by hand for them.
   - **Reconcile**: the result screen says "N pairs imported"; the directory's count of people with a USC ID on file equals the number of ready pairs; each imported person's USC ID section shows both sides and names the two source files; Activity → Staff Directory lists one import per pair. Read-only in D1 if wanted: `SELECT COUNT(*) FROM staff_id_cards` equals that number.
   - **Complete the profiles by hand**: an import starts from the name in the file (a surname). Edit profile → full name, position, officer status; add a student ID number only from a record you trust (it is never read from the scan). For the 2026-27 council the trusted record is the USC Directory of Officers and Executive Staff (the Google Sheet named in Earl's instruction of 2026-10-03): full name as listed (surname last), position, and the student number where it gives one; the name printed on the card should agree. Link a sign-in only after confirming it belongs to that person.
   - **Clean up**: delete the downloaded zip and the unzipped folder from the device, and empty its trash.
5. **Verify signed in**: open two imported people (Profile, USC ID front/back and zoom, Usage, Loans, Activity); confirm "Recent openings" lists you; confirm a STAFF account is sent away from `/staff/admin/directory` and gets 403 from its API.

Rollback before the merge: the migration only adds two empty tables (the bookmark in the report, or drop them while empty); an empty bucket can stay. After the import, an imported card is removed by the owner (USC ID → Remove scans), which deletes the reference and then both files; a person stays in the directory unless their entry is made inactive.

## V1.4 Smart Locations: production preparation

V1.4 **needs migrations `0022`, `0023` and `0024` before its code reaches `main`**, and no new bucket (place pictures use the existing `CATALOG_MEDIA` bucket). `0022` and `0023` (append-only audit log; the last active Owner cannot be removed) are already on `main` and not yet in production, so this release pins them with its own. All three are additive: the code already live keeps working on the migrated database (it still reads and writes `items.storage_location`, which `0024` never changes). The manifest is `ops/releases/v1.4.json`. All steps are Earl's:

1. **Put the manifest on `main`** (the lane reads manifests from `main` only): `git fetch origin && git switch main && git pull && git checkout origin/road-to-v2/v1.4-smart-locations -- ops/releases/v1.4.json && git commit -m "ops: V1.4 release manifest" && git push`. The lane script gained two optional checks for this release (`expect.derived`, `expect.schemaChanged`), so `scripts/ops/production-release.mjs` from the V1.4 branch must be on `main` too: take it in the same commit (`git checkout origin/road-to-v2/v1.4-smart-locations -- ops/releases/v1.4.json scripts/ops/production-release.mjs`). Nothing else changes; CI runs.
2. **Preflight, then prepare** (Cloud Operations, below): `release` = `v1.4`, `expected_sha` = the head of `road-to-v2/v1.4-smart-locations`, `mode` = `preflight`; then `prepare` with `confirm` = `PREPARE v1.4 <that sha>`. Expected: 21 applied migrations before, exactly `0022`, `0023`, `0024` pending, all three buckets present and private, nothing to create. **The preflight report already states what the migration will find** (`derived`: how many distinct typed locations will become places, and how many items will be linked). After `prepare`: schema adds exactly the 23 objects in the manifest and changes only the definition of `items` (the new `location_id` column); `location_reports` is empty; `locations` has as many rows as the preflight counted and as many items have a place as had a typed location; item, movement, on-hand, loan and phone-record figures are unchanged. Result **READY_TO_MERGE**. Run it when nobody is editing items, for the same reason as the other releases.
3. **Integrate** V1.4 to `main` by the normal protocol (CI green); Workers Builds deploys it. Between step 2 and the deploy the old code is live on the new schema: an item edited in that gap gets its typed text updated and no place, and then shows as **Needs a place** with the text it was given, so nothing is lost; deploy straight after the lane finishes.
4. **Check signed in** (the agent has no staff login): Items → **Locations** lists the places (the count the preflight gave) and, if any spellings differ only by case or punctuation, the "almost the same name" notice; combine each pair on purpose with *Move items*. Items → **Needs a place** should list only items whose location was edited in the gap. Give one place directions and a picture, share it with Self-Service, then on a phone open an item kept there: **Where is it?** shows the route and the picture; make it staff-only and the phone says to ask DOL staff. Press *I can’t find it* on the phone and see the report on the item, with stock and place unchanged; resolve it. Read the `LOCATIONS_RECONCILED` entry in Activity.
5. **Decide what Self-Service shows.** Migrated places start shared only where an item in them was already offered to phones (so nothing new becomes public); everything else is staff-only. Review the Locations page and share the places whose directions and picture help a phone user.

Rollback before the merge: the migrations only add objects (the Time Travel bookmark in the report restores the previous state, or drop the new tables and triggers while empty); the live code ignores all of them. After the merge, a place is made inactive rather than deleted, which keeps every item's history.

## V1.4.1 Smart Locations follow-up: production preparation

A phone's "I can’t find it" report now names who sent it and appears under Self-Service → Needs attention (and in that page's badge). That needs **migration `0025_location_report_reporter.sql`** (one nullable column, `location_reports.reporter_name`, and the report-is-final guard recreated to cover it) **before the code reaches `main`**: the new code reads the column. The code already live ignores it, so applying the migration first is safe. The manifest is `ops/releases/v1.4.1.json` (no new bucket, no new table; the lane expects `table:location_reports` and `trigger:location_reports_resolve_only` to change and nothing to be added). Reports already recorded keep an empty name and read "No name given". Steps, all through the lane:

1. Put `ops/releases/v1.4.1.json` and `scripts/ops/production-release.mjs` on `main` (the lane accepts a `v1.4.1` name from this version).
2. Preflight, then prepare (Cloud Operations, below): `release` = `v1.4.1`, `expected_sha` = the head of `road-to-v2/v1.4-smart-locations`, `mode` = `preflight`; then `prepare` with `confirm` = `PREPARE v1.4.1 <that sha>`. Expected: exactly `0025` pending, nothing to create; after `prepare`, the two listed objects changed, nothing added, item, movement, on-hand, loan and phone-record figures unchanged. Result **READY_TO_MERGE**. Rollback: the Time Travel bookmark in the report (the migration only adds a column).
3. Merge to `main` straight after; Workers Builds deploys it.
4. Check signed in: Self-Service → Needs attention lists any open phone report with who sent it; send one from a phone and see it appear there and in the badge; resolve it with a note.

## V1.5 Rapid Catalogue: production preparation

V1.5 **needs migration `0027_catalogue_sessions.sql` before its code reaches `main`**, and no new bucket (item photos use the existing `CATALOG_MEDIA` bucket). `0026` is the independent catalog-visuals migration, already applied to production on 2026-10-04 (its own release); V1.5 was renumbered to `0027` for that reason. The migration only adds: two tables (`catalogue_sessions`, `catalogue_captures`, both empty), their indexes and triggers, and one nullable column on each of `items` (`model`, `serial_number`) and `item_media` (`dhash`). No item, movement or quantity changes. The code live before it ignores all of it.

1. **Put the manifest on `main`** (the lane reads manifests from `main` only): `git fetch origin && git switch main && git pull && git checkout origin/road-to-v2/v1.5-rapid-catalogue -- ops/releases/v1.5.json && git commit -m "ops: V1.5 release manifest" && git push`. The manifest pins `0027` by SHA-256 (`b748cb87…c0bad`).
2. **Preflight, then prepare** (Cloud Operations, below): `release` = `v1.5`, `expected_sha` = the head of `road-to-v2/v1.5-rapid-catalogue`, `mode` = `preflight`; then `prepare` with `confirm` = `PREPARE v1.5 <that sha>`. Expected: exactly `0027` pending; after it, 13 schema objects added (`catalogue_*` tables, indexes and triggers, `idx_items_serial`), only `items` and `item_media` changed, `catalogue_sessions` and `catalogue_captures` empty, and items, movements, on hand, loans and phone events equal before and after.
3. **Integrate** V1.5 to `main` by the normal protocol (CI green); Workers Builds deploys it. Merging never migrates production by itself, so the migration must come first: the new code reads the new columns.
4. **Check signed in** (the agent has no staff login): Items now has **Catalogue** and **Select**. Start a session on a real shelf, save one item with a photo and one with *Not sure*, finish, and read the two entries in Activity. Check that the *Not sure* item is not on the Lending Hub or in Self-Service, and that *Mark reviewed* offers only the classified one. Then try a bulk move of two items and read their history.
5. **Decide when Self-Service offers what was catalogued.** Captured items are saved as *needing review*, so nothing reaches phones until someone presses *Mark reviewed* (on the finish screen, in Select mode, or in an item). Self-Service is closed by the setting in Administration until Earl reopens it.

Rollback before the merge: the migration only adds objects, so the Time Travel bookmark in the report restores the previous state, or drop the two empty tables and the triggers; the live code ignores them. After the merge, a finished session and its captures are kept (append-only); items are made inactive rather than removed.

## V1.6 Catalog PWA: no production preparation

V1.6 adds no migration, bucket or secret: an offline cataloguing lease is a `staff_sessions` row with a `CL-` id, signed with a key derived from the existing `SESSION_SECRET`. It deploys like any change once on `main`. Self-Service's manifest scope changes from `/` to `/self-service`; installed phones pick it up by themselves. The optional real-device check is in `docs/road-to-v2/releases/v1.6.md`.

## V1.7 Physical inventory & location audits: production preparation

V1.7 **needs migration `0028_location_audits.sql` before its code reaches `main`**, and no new bucket or secret. The migration only adds: three tables (`location_audits`, `location_audit_observations`, `location_audit_resolutions`, all empty), their indexes and finality triggers. No existing table, item, movement, quantity or place changes. The code live before it never reads them.

1. **Put the manifest on `main`**: `git fetch origin && git switch main && git pull && git checkout origin/road-to-v2/v1.7-physical-inventory -- ops/releases/v1.7.json && git commit -m "ops: V1.7 release manifest" && git push`. The manifest pins `0028` by SHA-256 (`58e90e5b…f073d`).
2. **Preflight, then prepare** (Cloud Operations, below): `release` = `v1.7`, `expected_sha` = the head of `road-to-v2/v1.7-physical-inventory`, `mode` = `preflight`; then `prepare` with `confirm` = `PREPARE v1.7 <that sha>`. Expected: exactly `0028` pending; after it, 17 schema objects added, no table changed, the three new tables empty, and items, movements, on hand, loans and phone events equal before and after.
3. **Integrate** V1.7 to `main` by the normal protocol (CI green); Workers Builds deploys it. The new code reads the new tables, so the migration comes first.
4. **Check signed in** (optional): in the Catalog, check a real shelf (Here, a different count, can't find, found something), pause and resume, finish, settle one count and leave one as it is, and read Activity and the item's history.

Rollback before the merge: the migration only adds objects, so the Time Travel bookmark in the report restores the previous state, or drop the three empty tables and their triggers; the live code ignores them. After the merge, checks and their observations and resolutions are kept (append-only); a count posted at a review is corrected by a new count.

## V1.11 Intelligent search & relationships: production preparation

V1.11 **needs migration `0030_item_relationships.sql` before its code reaches `main`**, and no new bucket, secret or binding (no Workers AI binding: see the release record). The migration only adds one empty table, `item_relationships`, and its two indexes. No existing table, item, movement, quantity or place changes. The code live before it never reads the table; the V1.11 code reads it on every item record and in the search index, so the migration comes first.

1. **Put the manifest on `main`**: `git fetch origin && git switch main && git pull && git checkout origin/road-to-v2/v1.11-intelligent-search -- ops/releases/v1.11.json && git commit -m "ops: V1.11 release manifest" && git push`. The manifest pins `0030` by SHA-256 (`f9d95ea3…ff5b6f1f`).
2. **Preflight, then prepare** (Cloud Operations, below): `release` = `v1.11`, `expected_sha` = the head of `road-to-v2/v1.11-intelligent-search`, `mode` = `preflight`; then `prepare` with `confirm` = `PREPARE v1.11 <that sha>`. Expected: exactly `0030` pending; after it, 4 schema objects added (`table:item_relationships`, `index:idx_item_relationships_pair`, `index:idx_item_relationships_related`, `index:sqlite_autoindex_item_relationships_1`), no table changed, `item_relationships` empty, and items, movements, on hand, loans and phone events equal before and after. Do not push to the branch while a prepare is pending.
3. **Integrate** V1.11 to `main` by the normal protocol (CI green on the head, prepare reported `READY_TO_MERGE`); Workers Builds deploys it.
4. **Check signed in** (optional): press Ctrl+K (or Search in the top bar on a phone), type part of an item's name, a cabinet's name and a kit's name, and open a result. On an item, **Link an item** to another, search the other's name and see "Used with …" under the first; remove the link and read both entries in Activity. As an administrator, type a surname and see people; as staff, see none.

Rollback before the merge: the migration only adds objects, so the Time Travel bookmark in the report restores the previous state, or drop the empty table (its indexes go with it); the live code ignores it. After the merge, links are kept like any record; removing one is audited.

## Cloud Operations (production preparation from GitHub, not from a PC)

From V1.2 on, preparing production for a release (an R2 bucket, a D1 migration) is done by the workflow **Production operations** (`.github/workflows/production-ops.yml`), driven by a manifest in `ops/releases/<release>.json`. Authority and the full list of safety rules: `docs/specs/accepted/2026-10-02-cloud-operations-amendment.md`. The older manual runbooks above (Parts 5B and 6) stay as the emergency fallback and as history.

**One-time setup (Earl, in GitHub).** Settings → Environments → **production** (the first run creates it if it does not exist), then:

- Make a backup key pair once, on any machine you trust, and keep the **private** half offline (a password manager or an encrypted drive; it is the only way to open a backup, and it must never go into GitHub): `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 -out ops-backup-private.pem` then `openssl pkey -in ops-backup-private.pem -pubout -out ops-backup-public.pem`.
- Add three environment secrets: `CLOUDFLARE_API_TOKEN` (a token for the Logistics Hub account only, with **D1: Edit** and **Workers R2 Storage: Edit** and nothing else), `CLOUDFLARE_ACCOUNT_ID`, and `OPS_BACKUP_PUBLIC_KEY` (the full text of `ops-backup-public.pem`). A private key pasted there by mistake is refused and named in the report; remove it from the secret at once.
- **Required protections on the environment** (the workflow's own `main` check is only a second line; these are the real controls): limit **deployment branches** to `main`, and add yourself as a **required reviewer** so no run touches production without your approval. Also keep `main` writable only by people you trust, because the tooling that runs is the tooling on `main`.

Until the three secrets exist, every run stops at once with `NO_CREDENTIALS`, contacts nothing, and says so in its report. A missing or unusable `OPS_BACKUP_PUBLIC_KEY` stops even the read-only preflight, so a wrong secret shows up before anything is prepared.

**Running a release.** Actions → **Production operations** → Run workflow (branch `main`):

1. `release` = `v1.2`, `expected_sha` = the full 40-character commit the release will ship (the head of `road-to-v2/v1.2-item-profiles-media`, or `main` once it carries V1.2), `mode` = **preflight**. This only reads. It checks that the tree is that exact commit and is on the release branch or `main`; that `wrangler.jsonc` names only the Logistics Hub's own Worker, D1 database and buckets; that the migration file is the one the manifest pins; that production has applied exactly the migrations before the pending one; that the bucket to create does not exist and the bucket that must exist does, with its creation time recorded, and is private. Read the report (the run's summary, and the `ops-report-…` artifact).
2. If the preflight passed, run it again with `mode` = **prepare** and `confirm` = `PREPARE v1.2 <the full sha>`. It repeats the preflight, then: makes a D1 export and encrypts it to `OPS_BACKUP_PUBLIC_KEY` (a random AES-256-GCM key, wrapped with RSA-OAEP, so the runner cannot open it again), checks the export is plausible, and deletes the plaintext; records a Time Travel bookmark; takes a baseline of the data; creates the private bucket and checks it is private; applies exactly the pending migration; and reconciles read-only (exactly the intended schema change, item, movement, on-hand, loan and phone-record figures equal the baseline, new tables empty, the evidence bucket still there with the same creation time, and the bucket list differing by exactly the new bucket). The result is **READY_TO_MERGE** or a stop.
3. Only then integrate the release to `main` by the existing protocol. Merging never migrates production by itself.

Run prepare when nobody is recording stock or lending (the data check compares the moment before and the moment after the change).

**What a report holds.** Every step with its evidence (names, counts, hashes), the operations performed, the bookmark, and the result, with no production rows. The backup is a separate artifact, `ops-backup-<release>`, ciphertext only. Both are kept 90 days. The report names the fingerprint of the key the backup was sealed to. To open a backup (it holds production data, so do it offline, keep the result private and delete it afterwards): `node scripts/ops/production-release.mjs decrypt --in <file>.sql.enc --key ops-backup-private.pem --file backup.sql`. To verify an encrypted D1 backup and an R2 object manifest together in memory without writing plaintext SQL to disk: `node scripts/ops/production-release.mjs verify-backup --in <file>.sql.enc --key ops-backup-private.pem --manifest actual-r2.json [--expected-manifest expected-r2.json]` (or use `scripts/ops/r2-manifest.mjs` `seal-manifest` / `open-manifest` / `verify-bundle`). A report holds only the names of the manifest's own buckets and the account's bucket count, never other bucket names.

**When it stops.** It stops on anything unexpected and the report names the step and whether production was changed.

| Stops at | Means | Production changed? | What to do |
|---|---|---|---|
| `NO_CREDENTIALS`, `NO_BACKUP_KEY`, `BAD_BACKUP_KEY`, `NOT_MAIN`, `NOT_IN_GITHUB`, `NOT_CONFIRMED`, `WRONG_SHA`, `BAD_SHA`, `SHA_NOT_ON_RELEASE`, `DIRTY_TREE`, `UNEXPECTED_CONFIG`, `WRONG_RESOURCE`, `MIGRATION_FILE`, `BAD_MANIFEST` | The inputs, secrets or release tree are not what the manifest expects | No | Fix the input or the release; run again |
| `UNEXPECTED_MIGRATIONS`, `ALREADY_PRESENT`, `MISSING_BUCKET`, `BUCKET_EXISTS`, `BUCKET_NOT_PRIVATE` (preflight), `D1_UNREACHABLE`, `UNEXPECTED_RESPONSE` | Production is not in the state the manifest expects | No | Find out why before anything else. `BUCKET_EXISTS` means something already ran: decide by hand what that bucket is (an empty one can be deleted, then run again) |
| `BACKUP_FAILED`, `BACKUP_INVALID`, `BACKUP_UNVERIFIED`, `BOOKMARK_FAILED`, `STATE_MOVED` | No safe backup or rollback point, or production moved during the preflight | No | Fix and run again |
| `CREATE_FAILED`, `BUCKET_MISSING_AFTER_CREATE`, `BUCKET_NOT_PRIVATE` (after creating) | The bucket step went wrong | A bucket may exist; no migration ran | Look at the bucket in the dashboard; delete it if empty and run again |
| `APPLY_FAILED`, `APPLY_NOT_RECORDED` | The migration failed and may have partly run, or wrangler said it succeeded but the migration is not recorded | **Possibly** | Check the schema; restore the bookmark in the report if needed |
| `RECONCILE_MISMATCH` | After the change, production does not match the manifest | **Yes** | Read the listed differences; restore the bookmark (below) unless they are acceptable |

**Rollback.** The report's bookmark: `npx wrangler d1 time-travel restore DB --bookmark=<bookmark>` (it also discards anything recorded since), or load the decrypted backup into an empty database. An empty new bucket can simply be deleted.

**Adding a release.** A new release needs its own `ops/releases/<release>.json` (resources, exact pending migrations with their SHA-256, the schema they add, the figures that must not change), reviewed like code. Nothing outside a manifest can run, and the command allowlist in `scripts/ops/production-release.mjs` refuses anything else. For `V1.16.21` (`LH-STUDENT-01`), `ops/releases/v1.16.21.json` pins additive `migrations/0032_student_directory.sql`; production D1 migration and private `STUDENT_DIRECTORY_SOURCE_URL` / `STUDENT_DIRECTORY_API_KEY` secrets remain gated on Cloud Operations (`production-ops.yml`).

