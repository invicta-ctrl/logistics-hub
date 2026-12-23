# Logistics Hub changelog

A concise index of what changed in each product version/revision and accepted specification amendment. It complements, but does not replace, the authoritative accepted specifications, `docs/PRODUCT_VERSION_GOVERNANCE.md`, and detailed per-version release records. Entries here never independently prove a release was deployed.

## V2.2.9 — Chunked Smart Assist Bulk Apply with Live Progress

[Release record](docs/road-to-v2/releases/v2.2.9.md) · V2.2.9 candidate (`b3906b6`) on `fix/v229-assist-chunked-bulk-apply`.

### What's new

- Allows selecting and applying any number of Smart Assist suggestions at once by automatically processing sequential 25-item chunks within Worker and D1 limits.
- Adds a live progress bar with a Stop button so staff can pause cleanly between chunks while completed items stay saved and unselected.
- Batches dismissed-key cleanup on the server and adds `content-visibility: auto` to Assist cards so hundreds of items scroll smoothly without lag.

## V2.2.8 — Fix Mobile Post-Deploy Reload Loop

[Release record](docs/road-to-v2/releases/v2.2.8.md) · V2.2.8 hotfix (`e273c8c`) on `fix/v228-mobile-reload-loop`.

### What's new

- Stops the mobile blinking reload loop after deployments by clearing the reload guard only after a route mounts cleanly and adding a 30-second reload cooldown.
- Activates any waiting service worker before reloading on a stale route chunk so mobile devices immediately switch to the latest build.
- Adds a Worker browser regression test confirming permanently failing route chunks trigger at most one reload and never loop.

## V2.2.7 — Self-Service Hierarchy, Dark Mode Contrast, Assist Bulk Apply, Clickable Stock & Unified Calendars

[Release record](docs/road-to-v2/releases/v2.2.7.md) · V2.2.7 candidate (`2be7ed5`) on `feat/v227-ui-hierarchy-darkmode-workspaces`.

### What's new

- Fixes Self-Service hero backdrop clipping, edge fade reach, mobile spacing, and full-width bottom status cards with clearer data hierarchy across desktop and mobile.
- Upgrades dark mode text, border, surface, badge, and event chip contrast across both internal Staff and external Self-Service views.
- Keeps dismissed Smart Assist suggestions accessible under a Dismissed tab with restore controls, plus Select all and multi-select bulk apply.
- Makes Stock rows clickable in place to open the item stock sheet directly without switching to All items, removing row-level Use and More actions clutter.
- Separates Home and Team workspaces with linked calendars, adds dashboards, and hardens CI with 5-run private Lighthouse, asset budgets, and D1 query-plan guards.

## V2.2.6 — Guided Printing and Self-Service Onboarding & Dual Web Apps

[Release record](docs/road-to-v2/releases/v2.2.6.md) · V2.2.6 candidate (`89dbe5f`) on `feat/v226-duolingo-onboarding-dual-pwa`.

### What's new

- Turns printing into a five-step guided flow with a progress bar, remembered details, file drop zone, page stepper, and edit links before sending.
- Ships a standalone printing web app with its own manifest, offline page cache, install prompt, and links between the borrowing and printing apps.
- Adds a dismissible four-step guided tour and cross-app printing link to Self-Service without blocking item links or search.
- Adds a live progress bar inside borrow, take, use, and return sheets so people can see how many steps remain before review.

## V2.2.5 — Smart Assist Classification, Cleanup, Indexing, Caching & Docs

[Release record](docs/road-to-v2/releases/v2.2.5.md) · V2.2.5 candidate (`5d55104`) on `feat/v225-smart-assist-cleanup-cache-docs`.

### What's new

- Upgrades Smart Assist to classify items fully, detect gradual use versus whole-unit use, and let staff edit and apply overrides with audit logging.
- Adds sixteen additive database composite indexes and expands safe edge and static asset caching without caching private data.
- Removes six unused exports across core source modules while preserving all active routes, scripts, and governance contracts.
- Updates core technical guides and documentation maps to match the current architecture, testing gates, and caching boundaries.

## V2.2.4 — Homespace Live Styling, 3D Card Speed & Parallel Diagnostics

[Release record](docs/road-to-v2/releases/v2.2.4.md) · V2.2.4 candidate (`ea3ee51`) on `feat/v224-personalize-live-styles-3did-speed`.

### What's new

- Makes Homespace Layout, Density, and Theme choices apply visibly across the hero, cards, metrics, rows, and quick bar in real time without hiding Insights before preferences load.
- Restores the previous smooth 3D card flip and hover spring timing from before the speed-up change.
- Preloads your card details and front scan on hover or focus and reduces the opening wait cap from 600 ms to 120 ms.
- Fetches build metadata in parallel with database and storage health probes to reduce diagnostics wall-clock time.

## V2.2.3 — Printing Page Correction, Cutout Fix, Multi-Day Events & Personalize

[Release record](docs/road-to-v2/releases/v2.2.3.md) · V2.2.3 candidate (`6ab6fd9`) on `feat/v223-printing-events-cutout-personalize`.

### What's new

- Adds page-count correction on self-printing and staff printing sheets so one-page uploads printed multiple times update totals safely.
- Fixes the pedestal cutout box using edge haze removal, defringing, and light-mode blend framing while keeping the detail derivative contract.
- Adds multi-day event spans, color swatches, tags, and full event editing to the shared team calendar with safe migration fallback.
- Sets the Department of Logistics logo as the default team workspace icon and improves dark banner text contrast.
- Organizes Homespace Personalize into Appearance, Widgets, and Shortcuts tabs with presets and a lighter live-preview backdrop.

## V2.2.2 — React Router 8, Workspace Overhaul, 3D ID Fix & Performance

[Release record](docs/road-to-v2/releases/v2.2.2.md) · V2.2.2 candidate (`1c0c2c9`) on `feat/react-router-workspace-perf` (CI: non-hidden Unlighthouse report artifact, pinned `@unlighthouse/cli@0.20.0`, Vite ready pattern).

### What's new

- Refactors all 25 routes onto React Router 8 with lazy code splitting and deferred landing hydration while preserving public bundle isolation.
- Fixes 3D USC ID viewer back-face rendering and preloads self-access ID metadata and front scans.
- Overhauls Homespace cards into single-button tiles and upgrades Personalize with live preview, auto-save, Theme/Layout/Density previews, and drag-and-drop widgets.
- Adds Notion/AFFiNE-style team workspace customization, nested wiki pages with a block editor, edge caching for Worker assets and responses, and Lighthouse + Unlighthouse CI.
- Hardens router stability, Team URLs/cycles, revision-keyed edge cache, bundle budgets, and deferred WebGL water for 0 ms blocking time and 97–98 Lighthouse perf.

## V2.2.1 — Button Contrast, Performance, Account & Linear Admin Overhaul

[Release record](docs/road-to-v2/releases/v2.2.1.md) · V2.2.1 candidate (`5bdc863`) on `slice/v2.2.1-button-colors-and-perf`.

### What's new

- Fixes primary and danger button text contrast on React staff pages by layering base element resets (with 44 px coarse-pointer touch targets).
- Adds self-service profile photo upload on My account, tunes 3D USC ID spring speed with parallel scan loading, and adds a draggable resizable sidebar with full brand visibility.
- Maximizes the Home workspace grid, upgrades skeleton loaders to match actual layouts, and overhauls Administration with department grouping, concise copy, and enforced pagination.
- Splits standalone React mounting from router bundles, batches Team Workspace D1 queries, and adds conditional caching for Homespace preferences.

## V2.2 — Workspace, Homespace, Team, Directory & React/Tailwind Overhaul

[Release record](docs/road-to-v2/releases/v2.2.md) · V2.2 candidate (`e2479cf`); pending hosted CI qualification.

### What's new

- Refactors staff interactive surfaces onto React 19, React Router 8, Tailwind v4, shadcn/ui, and Lucide React, splitting staff styles and adaptive polling for slow networks.
- Adds a customizable D1-persisted Personal Homespace (/staff/home), a shared DoL Team Workspace (/staff/team), and a compact floating multi-field Batch Edit Dock.
- Upgrades Ambient Assist recognition and cross-form record consolidation (/staff/assist) across catalog, self-service, loans, and printing with one-click staff confirmation.
- Adds Owner-only USC 2627 Staff Directory sync with soft deactivation, standalone profile photos in private R2, and one-tap My USC ID self-access.

## V2.1.4 — Post-Submit Print Claim & Photo Documentation

[Release record](docs/road-to-v2/releases/v2.1.4.md) · V2.1.4 candidate (`f45ed32`); pending hosted CI qualification.

### What's new

- Adds a post-submit claim and documentation window on /print for claiming with a photo or recording a cancelled print with a reason.
- Stores claim photos privately in R2, streams them through an authenticated staff route, and shows claim badges and photos in operations.
- Filters /print paper options to printable sheet/cardstock items with Bond Paper first and clean item names.

## V2.1.2 — USC Printing Purpose, Normalized IDs, Paper Tracking & Auto Page Count

[Release record](docs/road-to-v2/releases/v2.1.2.md) · V2.1.2 candidate (`0f1e199`); pending hosted CI qualification (landing visual baselines updated).

### What's new

- Adds Personal vs. USC printing purpose with event/specifics tracking, no-charge status, and sequential PR-0001 references.
- Normalizes printing names and Student IDs, adopts canonical directory names, and adds inventory-backed paper selection.
- Appends multi-file uploads with removable rows, automatic page-count scanning, and an Office printing card on the home page.

## V2.1.1 — Multi-File Printing & Directory Linking

[Release record](docs/road-to-v2/releases/v2.1.1.md) · V2.1.1 candidate (`84d744b`); pending hosted CI qualification.

### What's new

- Supports multi-file printing uploads (up to 10 files, 10 MB combined) with automatic file counts and combined attachments.
- Links printing submissions server-side with staff and student directory records and shows total files in operations.
- Adds USC vs. personal printing purpose selection and updates the printing QR poster to match the Self-Service poster design.

## V2.1 — RTV3-01 Foundation and Operability

[Release record](docs/road-to-v2/releases/v2.1.md) · V2.1 candidate (`90abac9`); pending hosted CI qualification.

### What's new

- Completes V2.1 foundation work (F1-F8): offline poison-record quarantine, request IDs, and AI-disabled fallback.
- Adds agent issue-tracker, triage-label, and domain guide docs for repository workflows.

## V2.0.5 — Printing, Operations & Foundation Hardening

[Release record](docs/road-to-v2/releases/v2.0.5.md) · V2.0.5 candidate (`9272f46`); pending hosted CI qualification.

### What's new

- Enforces cash-only printing payments across `/print`, `/staff/operations`, and `recordPrintPayment`, with SQL aggregate `printingSummary` and atomic retry claim guards.
- Fixes partial-payment job sheet re-render race, `/print` 320px horizontal overflow, and WCAG 2.2 AA focus, disabled, and tabular-numeral polish.
- Extracts `src/routes/admin.ts` and `src/api-contracts.ts` from `src/worker.ts`, bounds `listReorders` (`LIMIT 200`), and records accepted spec `LH-RTV3-01-FOUNDATION.md`.
- Registers `public/qr/logistics-printing.*` SHA-256 hashes in `licenses/assets.json`.

## V2.0.4 — Security, QA & Scanner UX Hardening

[Release record](docs/road-to-v2/releases/v2.0.4.md) · V2.0.4 candidate (`eef8cc0`); pending hosted CI qualification.

### What's new

- Hardens security and privacy: enables camera=(self) for the live scanner, strips borrower JPEG metadata, caps streaming uploads, and rate-limits sensitive APIs.
- Strengthens D1 integrity and performance with hot-path indexes (0033), atomic audit/kit/session guards, and safer offline sync handling.
- Fixes scanner MediaStream leaks, match thumbnails, 44 px touch targets, mobile coordinator layout, pinned workflow actions, and V2.0.4 regression tests.

## V2.0.3 — Intelligent Scanner Viewfinder, Reticle & Shutter Dock

[Release record](docs/road-to-v2/releases/v2.0.3.md) · V2.0.3 candidate (`21cbaf6`); pending hosted CI qualification.

### What's new

- The item scanner adds a live viewfinder with Auto Flash, Flip Camera, gold corner reticle, and Capture Frame shutter dock.
- The scanner adds a three-mode switcher for Live Camera, barcode and code lookup, and Upload Photo.

## V2.0.2 — Mobile 5-Button Quick Bar & Home Quick-Jump Baseline

[Release record](docs/road-to-v2/releases/v2.0.2.md) · V2.0.2 candidate (`fd70e5b`); pending hosted CI qualification.

### What's new

- Mobile navigation adds a five-button quick bar with Home, Items, Scan, Loans, and More, and moves Search to the top bar.
- Scan item opens a dedicated intelligent item scanner that reads photos, checks catalogue matches, and pre-fills new items.
- Staff Home adds a quick-jump strip plus List, Table, Tasking Board, and Coordinator Calendar views.

## V2.0.1 — Visual Polish, 1-Tap Scan & Reliability Hardening

[Release record](docs/road-to-v2/releases/v2.0.1.md) · V2.0.1 candidate (`3977875`); licenses/assets.json synced, pending hosted CI qualification.

### What's new

- Staff Home adds a 1-tap Scan item quick button, borderless greeting hero, inline urgency pills, and a clean warm-paper Light / deep-espresso Dark sidebar shell.
- Home summary cards for Unclassified and Needs a place route directly to their matching Attention queues.
- Photo rotation in the crop editor stays non-destructive until Apply crop is confirmed.
- Offline sync honors retry backoff for poison records while keeping linked returns behind their borrow, and release readiness requires valid performance suite results.

## V2.0 — Logistics Hub V2.0 Finalization & Release

[Release record](docs/road-to-v2/releases/v2.0.md) · V2.0 candidate (`7fb96d0`); pending hosted CI qualification.

### What's new

- Staff sign-in is centered across desktop and mobile, and Staff Home adds a four-card operational summary with refined dark-mode surfaces.
- Photo editing adds aspect-ratio presets, Auto-frame subject centering, 90-degree rotation, and non-destructive Location cropping.
- Camera recognition returns brand and packaging hints with visual match thumbnails and a clear Register as new item path.
- Offline sync, Service Worker navigation fallback, and agent-readable release diagnostics harden constrained-network reliability.

## V1.16.23 — Build fingerprint invalidation and restore smoke checks

[Release record](docs/road-to-v2/releases/v1.16.23.md) · V1.16.23 candidate (`1371154`); pending hosted CI qualification and fast-forward `main` integration.

### What's new

- Every product release and database migration updates the build fingerprint so open staff tabs and installed devices reload to the latest version.
- Backup restore checks now exercise public catalog, staff, and system reads through the restored application worker.

## V1.16.22 — Request correlation and Road-to-V3 foundation

[Release record](docs/road-to-v2/releases/v1.16.22.md) · [PR #113](https://github.com/invicta-ctrl/logistics-hub/pull/113) (`8d9bdb2`) · DEPLOYED_OWNER_CHECK_PENDING (superseded by V1.16.23).

### What's new

- Responses include a request ID header and error logs record a typed failure class for faster support triage.
- Unexpected server errors return a short support request ID without exposing internal details.

## V1.16.21 — Synced student directory

[Release record](docs/road-to-v2/releases/v1.16.21.md) · [PR #112](https://github.com/invicta-ctrl/logistics-hub/pull/112) (`f7201eb`) · DEPLOYED_OWNER_CHECK_PENDING; production D1 migration `0032_student_directory.sql` awaits Cloud Operations (`production-ops.yml`); superseded by V1.16.22.

### What's new

- Staff lending looks up an exact 8-digit student ID against the synced directory and keeps manual entry available.
- System status shows student directory readiness and sync controls while degrading gracefully before migration.

## V1.16.20 — S3 and S5 visual polish

[Release record](docs/road-to-v2/releases/v1.16.20.md) · [PR #111](https://github.com/invicta-ctrl/logistics-hub/pull/111) (`da1127b`) · DEPLOYED_OWNER_CHECK_PENDING; owner visual QA tracked in Issue #88; superseded by V1.16.21.

### What's new

- Kits, Locations, and Self-Service review align phone row and card stacking at 760 px and use plain sans-serif staff stat figures.
- Tinted warning and review cards in Kits, Self-Service review, and Administration System use neutral hairline borders without colored edges.

## V1.16.19 — Recovery, Inventory status priority, and Activity descriptions

[Release record](docs/road-to-v2/releases/v1.16.19.md) · [PR #106](https://github.com/invicta-ctrl/logistics-hub/pull/106) (`d8bb400`) · MERGED_AND_SUPERSEDED by V1.16.20.

### What's new

- Activity and CSV exports describe catalog suggestions, photo background edits, and duplicate decisions clearly, and can filter by these event types.
- Inventory status priority is separated from badge styling while preserving compact phone rows and full item-sheet status lists.
- Lending Hub, Staff Home Insights, Loans, Self-Service, and System Status preserve keyboard focus and recovery controls during retries.

## V1.16.18 — Mobile lending and staff workspace

[Release record](docs/road-to-v2/releases/v1.16.18.md) · [PR #98](https://github.com/invicta-ctrl/logistics-hub/pull/98) · DEPLOYED_OWNER_CHECK_PENDING; metadata reconciliation pending qualification.

### What's new

- Find equipment faster on phones with search-first browsing and icon-based borrowing guidance.
- See clearer Lending Hub availability and more readable search filters and item names.
- Staff Home separates shared team priorities from personal follow-ups and links to the team queue.
- Sign-in and Self-Service improve accessible naming and header readability.
- Public catalog reads are faster; offline preparation starts only when an installable app is opened.

## V1.16.17 — Governance and application reliability

[Release record](docs/road-to-v2/releases/v1.16.17.md) · [PR #97](https://github.com/invicta-ctrl/logistics-hub/pull/97) · DEPLOYED_OWNER_CHECK_PENDING; superseded by V1.16.18.

### What's new

- Staff Search refreshes after relevant changes.
- Stock row menus stay inside the viewport.
- Rapidly reopened Item and Lending sheets retain their details.
- GitHub enforces governance, regression and release-readiness checks.

## Unreleased — documentation and governance

- **2026-12-09 · LH-AUTO-MIGRATE:** Pending D1 migrations now apply automatically after a green CI and exact-source CodeQL on `main` (and on a manual deploy), before the deploy: new `scripts/ops/auto-migrate.mjs` and a `migrate` job in `.github/workflows/deploy.yml`, with strict target validation, an encrypted backup, a Time Travel bookmark, exact reconciliation, a curated public log and an `AUTO_MIGRATE=false` pause switch (`tests/auto-migrate.test.ts`). `deploy-gate.mjs` stays as the independent check. Tooling only: no product version change.

- **2026-12-09 · LH-BUILD-FINGERPRINT-AND-GAPS:** Hash `product-release.json` and `migrations/` into `vite.config.ts` `computeBuildVersion` so every release updates `<meta name="build">` and `sw.js`; add restored-Worker D1+R2 smoke read test (`tests/ops-r2-manifest.test.ts`, Issue #99), AI eval harness latency & modeled cost/task metrics (`scripts/ai-eval-harness.mjs`, `docs/specs/proposed/LH-AI-ASSIST-CONTRACT.md`, Issue #102), and live `304`/status breakdown + local `390×844` lab LCP/CLS telemetry (`docs/evidence/LH-PERF-OBS-01.md`, Issue #92).

- **2026-12-09 · RTV3-01:** Add accepted `RTV3-01` foundation spec (`docs/specs/RTV3-01.md`), `F1` V2 reconciliation (`docs/evidence/RTV3-01-F1.md`), `F4` request correlation (`X-Request-Id`) & typed error classification (`src/measure.ts`, `src/worker.ts`, `tests/observability-contract.test.ts`), and `F5` route inventory (`docs/evidence/RTV3-01-F5-ROUTE-INVENTORY.md`) (Issue #101).

- **2026-12-09 · LH-STUDENT-01:** Implement additive `migrations/0032_student_directory.sql`, `src/student-directory.ts`, staff exact-ID lookup endpoint and lending autofill, Admin System student directory status/sync panel, graceful pre-migration fallback, `ops/releases/v1.16.21.json`, and synthetic/browser tests (including dynamic latest-migration check in `worker-v115-journeys.spec.ts`, Issue #100).

- **2026-12-09 · LH-UI-88-S3-S5:** Polish S3/S5 Kits, Locations, Self-Service review, and Administration System CSS alignment (`D3` IBM Plex Sans, `D7` 760 px breakpoint, neutral hairline borders on tinted cards) with Playwright regression coverage (`tests/browser/lh-ui-88-s3-s5.spec.ts`, Issue #88).

- **2026-12-09 · LH-AI-EVAL-HARNESS:** Add synthetic English/Taglish AI evaluation harness (`scripts/ai-eval-harness.mjs`) and adversarial prompt-injection, PII-isolation, cross-role denial, budget, breaker, and AI-off parity test suite (`tests/ai-assist-adversarial.test.ts`, Issue #102).

- **2026-12-09 · LH-OPS-R2-MANIFEST:** Add `scripts/ops/r2-manifest.mjs` and `scripts/ops/production-release.mjs verify-backup` for deterministic R2 object manifest normalization, RSA-wrapped sealing, and in-memory encrypted D1+R2 backup bundle verification (`tests/ops-r2-manifest.test.ts`, Issue #99).

- **2026-12-08 · LH-ISSUES-RESOLUTION:** Complete qualification, reconciliation, and pre-synchronization contracts for Issues #88, #92, #99, #100, #101, and #102 (`docs/specs/LH-STUDENT-01.md`, `scripts/student-directory-contract.mjs`, `tests/student-directory-qualification.test.ts`, `docs/evidence/{LH-PERF-OBS-01,V2-RELEASE-QUALIFICATION,LH-UI-88-RECONCILIATION}.md`, `docs/road-to-v3/11_RELEASE_MAP_RECONCILIATION_AND_ACCEPTANCE.md`, and `docs/specs/proposed/LH-AI-ASSIST-CONTRACT.md`).

- **2026-12-08 · LH-RESTORE-MANIFEST:** Extend `scripts/verify-restore.mjs` with R2 manifest verification (binding placement, byte size, `sha256`, completed retention marker metadata, checkpoint parity) and nonnegative posted stock checks, with regression and negative-control tests in `tests/verify-restore.test.ts` (Issue #99).

- **2026-12-08 · LH-RECOVERY-AND-ACTIVITY:** Integrate Activity catalog descriptions, Inventory status priority separation, and retry/keyboard focus recovery across Lending Hub, Home Insights, Loans, Self-Service, and System Status (salvaged from `public-lending-recovery` onto post-PR #105 `main`, preserving PR #98 Staff Home).

- **2026-12-08 · LH-CI-SPEEDUP:** Accelerate GitHub Actions CI/CD by eliminating duplicate `slice/**` push runs, adding npm and Playwright Chromium caching with build artifact reuse (`E2E_SKIP_BUILD=1`), splitting `quality.yml` into fail-fast `preflight` + parallel/sharded E2E + fail-closed `release-readiness.mjs --finalize`, sharding `worker-e2e` across 2 isolated Worker instances (with distinct `--inspector-port`, per-shard Wrangler config dirs, and staggered startup), and keeping shallow checkouts outside `preflight`.

- **2026-12-06 · LH-RELEASE-METADATA:** Reconcile PR #97 and #98 release records and restore V1.16.18 metadata with its own shipped notes; require metadata consistency in protected readiness. Removed the stale `V1.16.15` literal pin in `tests/admin-control.test.ts`, added `staff/catalogue.html` to release-metadata runtime inputs, and resolved new-branch push zero-SHA bases via `merge-base`. No new feature or data changes. Candidate CI and corrected live metadata remain pending.

- **2026-12-05 · LH-GOV-001 hosted qualification repairs.** Item and Lending sheets finish their previous close before a new sheet opens, even when the browser delivers the close event later. The regression tests cover the new picture controls, heading and address. The reviewed landing snapshots allow up to 64 individual differing pixels per image after the hosted runner showed 48–59. Readiness keeps the actual and diff images available when a visual check fails. See the [adoption evidence](docs/evidence/LH-GOV-001.md).

- **2026-12-05 · LH-GOV-001 qualification · Updated.** Recorded the owner's project-specific grant for the existing public assets and captured Linux visual baselines for the current landing. The existing asset files are retained. The production trigger was checked against the documented main-branch deployment path. GitHub's protected checks job now requires successful regression and readiness results, with a test for the expanded read-only CI job graph. See the [adoption evidence](docs/evidence/LH-GOV-001.md).

- **2026-12-04 · LH-GOV-001 PR #97 qualification repair:** refresh Staff Search after item links are added or removed, including when a pending write completes while Search is open, resolve test lint, address an unsupported Windows test fixture, and update two vulnerable transitive dependencies. Record the lineage of the existing brand files and app icons. Asset permissions and release qualification remain pending. [Evidence](docs/evidence/LH-GOV-001.md)

- **2026-12-04 · LH-GOV-001 PR #97 hook repair:** record executable Git modes for both existing hooks so POSIX checkouts can run the unchanged governance and documentation checks. Preserve all readiness failures and release controls; no deployment.

- **2026-11-26 · LH-GOV-001 focused qualification:** review exact optional Sharp/libvips tooling license inventories and integrity; all 254 dependency entries pass. Establish inspected Windows landing comparison snapshots; local visual suite 7/7 passes. Institutional asset rights, Linux screenshot baseline and protected fixture lint remain unresolved. No deployment.

- **2026-11-26 · LH-GOV-001 CI regression repair:** fix mobile anchored stock-row menus inheriting full-height sheet animation and publish expansion only after positioning. Deterministic regression fails before fix, native/fallback repeat tests 10/10 and adjacent browser tests 10/10 pass; pinned build/typecheck passes. Remote candidate still unqualified.

- **2026-11-26 · LH-GOV-001 readiness security repair:** address CodeQL alert 14 by validating and reading a single open evidence descriptor; reject malformed/directory and supported-platform symlink evidence. Pinned performance and real Worker axe suites pass. Owner requires full readiness, superseding transition exception for integration. Hosted verification and remaining qualification pending.

- **2026-11-26 · LH-GOV-001 transition decision:** owner acknowledges automatic main deployment and authorizes a one-time adoption exception for newly introduced readiness gaps only; existing protected checks, exact-source verification, production preflight and truthful failure evidence remain required. No quality gate was disabled and no deployment performed.

- **2026-11-25 · LH-GOV-001 further qualification:** exact-version development-only license reviews for four testing/lint packages; captured existing responsive landing review evidence; identified actual automatic Workers Builds trigger and deployed main build. Remaining license, fixture lint, accessibility, visual and release safeguards fail closed. No product increment or deployment.

- **2026-11-25 · LH-GOV-001 readiness remediation:** provisioned isolated pinned Node, removed unused code and clarified intentional discarded fields, typed existing browser fixtures, populated public asset provenance and enforced exact asset hashes. Build/typecheck, foundations, focused regressions and inventory E2E pass; remaining test lint, full-suite qualification, license rights and deployment controls block release. No product version increment.

- **2026-11-25 · Reconciliation:** PR #96 merged into remote main `70bfc7d`; incorporated the inventory UI changes into the local governance candidate. V1.16.16 release record remains deployment-unverified; no new product version or production push from this adoption. Direct-main integration authorized by owner but mandatory readiness checks still block.

- **2026-11-25 · LH-GOV-001 · Governance:** owner-authorized template v1.1.1 adoption; Claude Desktop roles, sole checkpoint, archived legacy governance, modernization target and quality automation. No product version increment or runtime change. [Adoption scope](docs/specs/LH-GOV-001.md); [state](docs/CURRENT.md).

Release states used below and in `.codex/CURRENT.md`: `QUALIFICATION_PENDING` (not merged, or merged without its gates), `MERGED_DEPLOYMENT_UNVERIFIED` (on `main`, production not checked), `DEPLOYED_OWNER_CHECK_PENDING` (verified live, Earl has not yet checked) and `RELEASED_VERIFIED`. A merge is not a deployment. Where an older entry below says "merged and deployed", read the record it links for what was verified.

- **2026-11-05 · Governance · Changed:** up to two Claude implementation writers may work at once on separate accepted disjoint tasks, with one serial steward ([HAU-AGENT-LANES-003](docs/specs/accepted/2026-11-05-claude-parallel-writer-lanes.md)); a repository-self-sufficiency rule, release-state words, archived superseded documents ([docs/archive/](docs/archive/README.md)), a pull-request template, a live task board with writer slots, and the README's Owner Console options corrected (8 is owner password recovery, 13 the legacy direct deploy, S switches site). **Why:** Earl's 2026-11-05 decision, and a fresh-clone audit that found contradictory instructions and a stale pointer. **Also:** the three automatic tool approvals for `git push origin main`, `git push origin HEAD:main` and `gh workflow run production-ops.yml:*` were removed from `.claude/settings.json` (a pre-existing operational-permission gap; each such action now needs a fresh approval from Earl). **Impact:** no product change; a second lane needs two accepted task manifests. **PR:** #89, merged 2026-11-05 as `9a0cdfe`.
- **2026-11-05 · Records and operations · Changed (LH-RECORDS-01):** the writer roster's live copy is the steward's cross-repository roster and `.codex/CURRENT.md` holds a dated snapshot (HAU-AGENT-LANES-003 amended); `CURRENT.md`, the handoff, the V1.16.12 record and the stale passages are reconciled after PR #89; the deploy gate now names the cause when a merge-button commit has no combined CodeQL check (its decision is unchanged and still fails closed); Owner Console option 13 and `npm run admin -- deploy` are retired: they refuse, and the old direct-Wrangler implementation is removed (it stays in Git history); V1.16.13 is numbered and recorded for PR #89's deployed CSS change; the accepted LH-UI-88 visual-refresh specification and its boards are recorded in Git. **Why:** Earl, 2026-11-05: "i approve all … documents reconciled". **Impact:** no product change; nothing new can deploy from a PC.
- **2026-11-12 · Operations · Added (LH-CD-01, no product version):** a shipping pipeline for the V1.17 switch ([task](docs/road-to-v2/v1.17-ci-only-deploy-task.md)). `scripts/ops/ship.mjs <pr> [--push]` fast-forwards `main` to a pull request's own head only when that head is up to date with `main` and every check `main`'s protection requires passed on it. The deployed commit is then the exact commit every check passed on, and it carries the combined CodeQL check that a merge-button commit lacks. The `Deploy` workflow now records the live Worker version privately before a real deploy and refuses to deploy without one. After the deploy it smoke-checks the live site (the home page loads this build's entry bundle, and the public catalog answers), and on a failed smoke check it rolls back to the recorded version automatically. **Why:** Earl, 2026-11-12: "build a shipping pipeline for CI and CD", answered "Auto-deploy green merges". **Impact:** nothing changes until Earl turns off Workers Builds' automatic deploys of `main` and sets `DEPLOY_FROM_CI` to `true`. Until then, Workers Builds stays the production path and `Deploy` stays a dry run. **Tests:** `tests/ship.test.ts`, `tests/smoke.test.ts` and `tests/deploy-gate.test.ts` (the new steps run under bash, without the public log showing a version id).
- **V1.16.15 · DEPLOYED_OWNER_CHECK_PENDING (PR #93, merged 2026-11-12 as `main` `c142a50`; Workers Builds deployed it, and the live entry bundle matches a local build; application source `8f9b67b`; record [v1.16.15](docs/road-to-v2/releases/v1.16.15.md)):** LH-UI-88 slice S4, part 1, the Hallmark audit's critical and major findings on the public pages. **Changed:** below the centred hero, "How borrowing works" is a left-aligned numbered list beside its title, so the services strip is the only row of three; the public styles take every colour from a token; the Lending Hub lists its categories by name with Others last. **Fixed:** on a 320 px phone the home page's two links no longer wrap and the search hint is not clipped. **Not changed:** the landing water (Earl's S1 choice). **Migration:** none. **CI:** the browser jobs install Chromium first and its system packages as a bounded best effort, so an unreachable Ubuntu mirror no longer stops CI before any test runs.
- **V1.16.14 candidate · QUALIFICATION_PENDING (not merged, not deployed, not a release; PR #91, application source `db334d7`; record [v1.16.14](docs/road-to-v2/releases/v1.16.14.md)):** LH-UI-88 slice S1, flat visual foundations; a post-release revision of V1.16.13 (`docs/PRODUCT_VERSION_GOVERNANCE.md` §2). **Changed:**
  - status labels become tinted pills with an icon and words, and buttons are flat (solid maroon for the main action, outlined maroon for the rest);
  - one family of corners (8, 12 and 16 px), and no gradients, glows, bevels or looping skeleton shimmer;
  - a saving button shows a spinner and keeps its size (and any minimum width its caller set);
  - the staff app and its lists share one 760 px phone breakpoint, with 48 px phone fields and 44 px touch targets.

  **Added (at Earl's word on 2026-11-06, inside this slice, not S4):** the public home page gets slow moving water behind its heading, a fine grain and the campus photograph; the water holds still on reduced motion, Data Saver or forced colours and never blocks the page. **Why:** Earl's visual refresh ([LH-UI-88 spec](docs/specs/accepted/2026-11-05-lh-ui-88-visual-refresh.md), Issue #88) and "apply the landing page now, I authorize it to be in this slice not on its own slice". **Migration:** none. **Rollback:** the Worker. **Security tier:** HIGH under the spec (the shared stylesheet), client presentation only; no server, API, data or permission change. **Open at this entry:** the 200% text criterion is FAIL / EXCEPTION PENDING (most failures are older than S1); an independent review of the exact head and Earl's merge go-ahead and visual check are owed. S2–S5 are not started.
- **V1.16.13 · MERGED_DEPLOYMENT_UNVERIFIED for its version name** (the CSS shipped with `9a0cdfe`; the name V1.16.13 ships with PR #90; record [v1.16.13](docs/road-to-v2/releases/v1.16.13.md)). A deployed visual change is a mandatory revision (`docs/PRODUCT_VERSION_GOVERNANCE.md` §2): **Fixed:** the Worker end-to-end test for the photo menu took a menu that was still fading out for an open one, so it failed on slow runners right after Back; it now reads the popover's state and no longer retries. **Changed (defensive):** a menu that is closing takes no presses while it fades or slides away (`pointer-events: none`). Chromium already skipped a closing popover when hit-testing, so no failing behavior was observed; other engines were not tested. **Migration:** none. **Rollback:** the Worker. **Security tier:** STANDARD (client CSS and a test). **PR:** #89, fix `491c6cd`.
- **2026-11-04 · Governance · Changed:** Claude is the sole writer on all projects until further notice; ChatGPT audits, reviews and manages ([AGENTS.md](AGENTS.md), then headed "Sole writer", now "Writers"; partly superseded on 2026-11-05 by HAU-AGENT-LANES-003, below). The two-lane writer exception is suspended. **Why:** Earl's instruction, ending writer handoffs between agents. **Impact:** process only; no application change. **Status:** documentation only.
- **2026-11-04 · Repository · Changed:** Open PRs #66, #72, #73, #74 and #77 were reconciled into one change and #60 was closed. Issue #35 became `docs/road-to-v3/10_ADAPTIVE_OPERATIONS_UI_DIRECTION.md` (direction only). Dependencies: undici 7.30.1 (security) and wrangler 4.157.0. **Impact:** no application source change. **Status:** documentation and tooling.
- **2026-11-04 · Governance · Changed:** Added a common changelog obligation for Codex, Claude and other agents in [AGENTS.md](AGENTS.md) and [CLAUDE.md](CLAUDE.md). The changelog must enumerate shipped changes per verified version/revision and record accepted specification amendments separately. **Why:** make change history easier to audit across agents. **Impact:** documentation/process only; no application change, deployment or product version increment. **Status:** documentation only; it creates no product release.
- **V1.16.7 candidate · QUALIFICATION_PENDING (not released):** workspace depth, slices 1–3 plus durable loan thumbnails. **Added:** item and place sheets that open on the picture; loan thumbnails and a loan sheet; Self-Service's single Overview with Show all records; Activity entries that open in place; one shape and one confirmation sheet for Administration's sections; a rail with folding groups and a lit current page. **Migration:** `0031_retention_photo_cleanup.sql` (additive), applied first through Cloud Operations (`ops/releases/v1.16.7.json`). **Rollback:** the Worker only, leaving 0031 applied; no owner retention run while V1.16.6 serves. **Record:** [v1.16.7.md](docs/road-to-v2/releases/v1.16.7.md). **PR:** #75; application source `f291816`. **Merged and deployed 2026-11-04** (`main` `948d62c`, merge commit). The live assets match a local build: 114 of 122 byte for byte, 7 source maps differing only in Windows line endings, and `build.json` not served. It moves under "Released product versions and revisions" once Earl checks System.
- **V1.16.8 candidate · QUALIFICATION_PENDING (not released):** owner fixes after V1.16.7. **Fixed:** a Self-Service return whose loan was already closed in Loans can be cleared (Mark checked) instead of failing forever, and the list refreshes after a refused confirm. **Added:** every Lending Hub row opens the item's sheet, with how to borrow it and, while Self-Service is open, Borrow it with Self-Service; every Self-Service form carries the Data Privacy Waiver Statement, word for word, and needs consent before its check. **Changed:**
  - Individual use needs its reason, at the desk and on the phone;
  - the home page is one centred column, with the search under the heading;
  - the quantity editor is centred;
  - Items' fold chevron sits inside its plate, points down or up, and folds more smoothly;
  - the rail's current page has no gold edge or ring.

  **Removed:** the "Background removed" note on cleaned pictures. **Migration:** none. **Record:** [v1.16.8.md](docs/road-to-v2/releases/v1.16.8.md). **PR:** #80; application source `9e60ce7`. **Merged and deployed 2026-11-04** (`main` `bf5d682`, merge commit). The live assets match a local build: 121 of 122 byte for byte, and `build.json` not served. It moves under "Released product versions and revisions" once Earl checks System.
- **V1.16.9 candidate · QUALIFICATION_PENDING (not released):** no crescents, and speed. **Changed:**
  - no coloured edge on any rounded box: Administration's verdicts, banners, kit parts and the chosen search result now show their tone by icon, badge and tint;
  - the Worker runs beside its database (Smart Placement), so a staff answer's two to five D1 calls no longer each cross the network;
  - the public and Self-Service catalogs read their two queries together.

  **Removed:** the rail's glint and Administration's breathing dot, which animated forever and cost a style pass on every frame. **Migration:** none. **Rollback:** the Worker (with `placement` removed for the speed change alone). **Record:** [v1.16.9.md](docs/road-to-v2/releases/v1.16.9.md). Application source `90caba1`. **Security tier:** HIGH (deployment configuration). **Merged and deployed 2026-11-04** (PR #84, `main` `4e407ce`, merge commit), with every check green on the tested head. Earl accepted the missing independent review as an exception ("merge it once checks pass"). The live assets match a local build: 121 of 122 byte for byte, and `build.json` not served. Live D1 reads went from 397 to 180 ms for one query and from 717 to 282 ms for three. `cf-placement` still read `local-SJC` right after the deploy. It moves under "Released product versions and revisions" once Earl checks System.
- **V1.16.10 candidate · QUALIFICATION_PENDING (not released):** DoL Director role. **Added:** a new role, DoL Director, with exactly DoL Staff's access for now: the Logistics Hub, no Administration. It is second in the role menu and in "What each role can do". **Migration:** none (the group is the existing `account_access` setting). **Rollback:** the Worker; a Director then reads as DoL Staff, with the same access. **Record:** [v1.16.10.md](docs/road-to-v2/releases/v1.16.10.md). Application source `f37c802`. **Security tier:** HIGH (who may use the Logistics Hub). **Merged 2026-11-04** (PR #85, `main` `3d8aa87`, merge commit), with every check green on the tested head `bf2e3fb`. Earl accepted the missing independent review as an exception: "i accept merging because the DoL director and DoL staff has the same permission so it changes nothing". **Deployed:** the live assets match a local build, 121 of 122 byte for byte, with `build.json` not served. It moves under "Released product versions and revisions" once Earl checks System.
- **V1.16.11 candidate · QUALIFICATION_PENDING (not released):** Self-Service "Counter" redesign. **Fixed:** item pictures fill their frame on the Lending Hub sheet and in Self-Service. The public hero's second link opens Self-Service instead of the same list a second time. **Changed:**
  - the public header and the Self-Service bar show the Department of Logistics mark;
  - Self-Service is light by default, with the campus faintly behind the home heading only;
  - four tiles (Borrow, Take, Return, My activity), photo cards, and an item page with one details card and a pinned action;
  - the forms are numbered steps that check off when complete.

  **Migration:** none. **Rollback:** the Worker. **Record:** [v1.16.11.md](docs/road-to-v2/releases/v1.16.11.md). Application source `71bfe22`. **Security tier:** STANDARD (client presentation only). **Merged 2026-11-04** (PR #86, `main` `72eae19`, merge commit), with every check green on the tested head `878bae1`. **Deployed:** the live assets match a local build, 121 of 122 byte for byte, with `build.json` not served. It moves under "Released product versions and revisions" once Earl checks System.
- **V1.16.12 · MERGED_DEPLOYMENT_UNVERIFIED (merged 2026-11-04 18:40 UTC as `1e9a468`, PR #87; production not verified; Earl's check owed):** pagination on desktop, easier long lists on phones. **Added:**
  - numbered pages of 25 under every long list on desktop ("‹ Previous 1 2 3 … 9 Next ›", "26–50 of 214"), with a page's main list kept in the address;
  - on phones, lists grow by 25 ("Show 25 more"), and the Lending Hub, Self-Service browse and Staff Directory fold by group under sticky titles;
  - Activity reads 25 at a time with Newer and Older on desktop, and its phone feed skips drawing rows out of sight.

  **Changed:**
  - lists that grew by 100 (Items, a person's Usage) or showed everything at once now page, and a new search, filter, sort or view starts at page 1;
  - the Department of Logistics mark has no white disc;
  - Self-Service home has the campus as its background again, fading into the page;
  - a press is quicker: an Items page turn takes 8.8 ms instead of 56.7 ms at 600 items, and every press measured is under 10 ms there.

  **Migration:** none. **Rollback:** the Worker. **Record:** [v1.16.12.md](docs/road-to-v2/releases/v1.16.12.md). Application source `c0ea764`. **Security tier:** STANDARD (client presentation only).

## Specification changes

Accepted specification changes made after adoption appear here with date, spec/amendment ID, the exact requirements changed and why, affected scope, acceptance reference and implementation status. An accepted specification change is **not** automatically a deployed product version. Draft proposals are not accepted entries.

- **2026-11-05 · [LH-UI-88 visual refresh](docs/specs/accepted/2026-11-05-lh-ui-88-visual-refresh.md) · Accepted (Earl in chat: "accept the spec, ill attach the pngs here"; boards attached and recorded):** a compact maroon-and-gold look for phones and desktop from Issue #88, visual only, in five serial slices (foundations, inventory, operations, public and Self-Service, administration). Warm paper, IBM Plex Sans and Newsreader, brand `#7a1419` and radii 8/12/16 stay; gold only as a fill with dark text or on maroon; one phone breakpoint of 760px. **Out of scope:** the four-tab bar and regrouped More, Home quick actions, Activity filters, a changelog link, a notification bell and other new features; each needs its own spec. **Status:** accepted; S1 is a candidate in PR #91 (V1.16.14, QUALIFICATION_PENDING: not merged, not deployed), with the public home page's backdrop moved into S1 at Earl's word on 2026-11-06 (recorded in the V1.16.14 record); S2–S5 not started.
- **2026-11-05 · [HAU-AGENT-LANES-003](docs/specs/accepted/2026-11-05-claude-parallel-writer-lanes.md) · Amended (owner decision, recorded by LH-RECORDS-01):** the **live roster** is the integration steward's cross-repository roster (location in `.codex/CURRENT.md`); the "Writer slots" table is a dated snapshot, and a disagreement stops new admissions. **Why:** Kawing-Platform's governance (PR #5) uses the same single roster, and a repository table cannot show local, unpushed or other-repository sessions. **Unchanged:** activation conditions, steward-exclusive files, serial integration, Earl's per-PR merge go-ahead, release states. **Status:** in force once merged.
- **2026-11-05 · [HAU-AGENT-LANES-003](docs/specs/accepted/2026-11-05-claude-parallel-writer-lanes.md) · Accepted (owner decision, recorded by PR #89, merged as `9a0cdfe`):** at most two simultaneous Claude implementation writers on two separately accepted, disjoint tasks in isolated worktrees, with one serial integration steward; Codex and Forge stay read-only; ChatGPT stays the independent reviewer; a third writer is forbidden; steward-exclusive shared files; a writer-slot roster; release states `MERGED_DEPLOYMENT_UNVERIFIED`, `DEPLOYED_OWNER_CHECK_PENDING` and `RELEASED_VERIFIED`. **Why:** Earl, 2026-11-05, to use parallel capacity without losing isolation or gates. **Supersedes in part:** the absolute one-writer rule of 2026-11-04 and the writer identities of [HAU-AGENT-LANES-002](docs/specs/accepted/2026-10-14-isolated-agent-worktrees.md) (kept as history). **Status:** accepted; two-lane operation inactive until merged and two task manifests exist. Not a product release or version.
- **2026-11-04 · [V1.16.11 Self-Service "Counter" redesign](docs/specs/accepted/2026-11-04-v11611-self-service-counter.md) · Accepted:** pictures fill their frame; the hero's second link opens Self-Service; the DoL mark replaces the crest in the public header (superseding LH-IP02-S02 there); and Self-Service is light by default, with the campus as a faint home band, four tiles, a pinned item action and numbered form steps. **Why:** Earl, 2026-11-04: "Improve the design of the self service ui/ux drastically", "change this logo to the proper department of logistics logo", "keep the hau campus as a subtle background"; Counter and light default chosen. **Status:** implemented in the V1.16.11 candidate.
- **2026-11-04 · [V1.16.10 DoL Director role](docs/specs/accepted/2026-11-04-v11610-dol-director.md) · Accepted:** a new access group, DoL Director, with DoL Staff's permissions for now. **Why:** Earl, 2026-11-04: "add a new role "DoL Director" that has the same permissions as DoL Staff for now". **Status:** implemented in the V1.16.10 candidate.
- **2026-11-04 · [V1.16.9 No crescents, and speed](docs/specs/accepted/2026-11-04-v1169-crescents-and-speed.md) · Accepted:** no coloured edge on any rounded box, anywhere, from now on; Smart Placement for the Worker; independent D1 reads run together; no endless decorative animation on staff pages. **Why:** Earl, 2026-11-04: "other tabs still have this, please clean. the website is slow too … it stutters so bad and slow." **Status:** implemented in the V1.16.9 candidate.
- **2026-11-04 · [V1.16.8 owner fixes](docs/specs/accepted/2026-11-04-v1168-owner-fixes.md) · Accepted:** Earl's eight fixes after V1.16.7 and, in revision 2, the Data Privacy Waiver Statement on every Self-Service form, including LH-LEND-01 ([Lending Hub borrowing](docs/specs/proposed/2026-10-24-lending-hub-borrowing.md)), now accepted at rank 1 (A with B). Individual use now needs its reason, like USC use; a phone borrow saved before this may still arrive without one. No gold edge or ring on any rail, now or later. **Why:** Earl's review of V1.16.7 in production. **Status:** implemented in the V1.16.8 candidate.
- **2026-10-29 · [Workspace depth](docs/specs/accepted/2026-10-29-workspace-depth.md) · Accepted:** item and place sheets (slice 1); loans, Self-Service and Activity (slice 2); Administration and the rail (slice 3). Earl: "Use your defaults". It was amended the same day to ship all three slices as one update, V1.16.7. **Status:** implemented in the V1.16.7 candidate.
- **2026-10-29 · [Slice 3 direction](docs/specs/accepted/2026-10-29-workspace-depth-slice3-direction.md) · Accepted:** the Hallmark direction for Administration and the rail. Earl: "Approve direction". **Status:** implemented in the V1.16.7 candidate. The recorded deviations are in its release record.
- **2026-11-03 · [Durable loan-thumbnail retention](docs/specs/accepted/2026-11-03-v1167-durable-thumbnail-retention.md) · Accepted (narrow repair scope):** create-if-absent thumbnails, a D1 cleanup journal (migration 0031) and permanent zero-byte erasure markers, so owner retention irreversibly removes a photo's thumbnail. **Why:** a delayed or concurrent thumbnail upload could outlive an erased photo. **Status:** implemented in the V1.16.7 candidate.

## Released product versions and revisions

For each newly verified release, add a heading `### Vx.y[.revision] — YYYY-MM-DD` and short Added/Changed/Fixed/Removed bullets stating concrete user-facing or operational changes. Link the accepted scope, canonical release record and verification. Multiple fixes delivered in one revision appear under the **same** heading. A candidate stays unreleased until qualification; no version number is minted for documentation-only work.

### Existing release records

The following pre-adoption records remain the detailed source of truth. Listing them does **not** independently certify their deployment or owner acceptance; consult each record's latest evidence.

- [V1.16](docs/road-to-v2/releases/v1.16.md) — Ambient Assist and Intelligent Core
- [V1.16.1](docs/road-to-v2/releases/v1.16.1.md) — IP-0.2 redesign
- [V1.16.2](docs/road-to-v2/releases/v1.16.2.md) — Item list thumbnails
- [V1.16.3](docs/road-to-v2/releases/v1.16.3.md) — Staff page redesign
- [V1.16.4](docs/road-to-v2/releases/v1.16.4.md) — Integrated cleanup and performance
- [V1.16.5](docs/road-to-v2/releases/v1.16.5.md) — Page navigation fixes
- [V1.16.6](docs/road-to-v2/releases/v1.16.6.md) — Fresh attention and staff names

Earlier historical versions are retained under `docs/road-to-v2/releases/`. Do not invent missing release numbers or rewrite unverifiable history.
