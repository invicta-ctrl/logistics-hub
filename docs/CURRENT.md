# Current checkpoint — Logistics Hub
Status: active

Accepted specification: docs/specs/LH-PRINTING-OPERATIONS.md
Idle reason: WIP checkpoint, not idle. Printing + Operations work is mid-implementation on `feat/printing-unified-operations`; committed as a work-in-progress checkpoint so it can continue on another device.
Target root/repo, branch and baseline SHA: invicta-ctrl/logistics-hub; branch `feat/printing-unified-operations`; baseline main `4bc5b4da` (V2.0.4, PR #121 merged).
Working tree / active writers / owned paths: Single writer; owns migrations/0034_printing_and_operations.sql, src/printing*.ts, src/operations*.ts, src/print-app.ts, src/print.css, src/operations.css, scripts/generate-printing-qr.py, public/qr/logistics-printing.*, tests/printing-operations*.
PLAN.md / accepted scope and grilling evidence: Owner request 2026-12-15 (Printing System & Unified Operations Tracking); decisions (Resend API, name + Student ID, 10 MB ephemeral R2 retry staging, Hub staff vs Admin/Owner) recorded in the accepted spec.
Local preview command, URL, owned process and verified state (or reason unavailable/inapplicable): Not started. Planned: npx wrangler d1 migrations apply DB --local --persist-to .wrangler/preview-printing, then npx wrangler dev --local --port 8788 with PRINT_EMAIL_MODE=mock.
Current objective and exclusions: Finish verification of QR printing submission (/print) and Operations & transactions (/staff/operations). Excludes printer integration, Self-Service QR changes, push to main, merge and deploy.
Visual baseline if applicable: `LH-V2-FINALIZATION` refinement exception; existing landing visual baselines preserved.
Acceptance and verification: npm run lint, typecheck, build, npx vitest run tests/printing-operations.test.ts tests/module-boundaries.test.ts, npm run verify:privacy, node scripts/run-worker-browser-tests.mjs tests/worker-browser/printing-operations.spec.ts tests/worker-browser/worker-v115-wording.spec.ts, governance, docs and release-metadata checks.
Results / evidence / unrun checks: PASS lint, typecheck, build; PASS 14/14 vitest (printing-operations + module-boundaries); PASS worker-v115-wording; PASS printing QR generation. FAIL (open): tests/worker-browser/printing-operations.spec.ts payment step, because the job sheet re-renders after saving fulfillment and the typed amount is lost (paid in full instead of partial); fix by waiting for the sheet to settle or not re-mounting it. Also pending: /print horizontal overflow at 320 px check. NOT RUN: full npm test, verify:privacy, playwright browser suite (shell/accessibility, Chromium now installed), release docs V2.1.0.
Next exact action and stop condition: Fix the two open Worker E2E failures, re-run the verification list, add V2.1.0 release metadata and docs, commit, start the local preview, then report. Stop before push to main, merge or deploy.
Release status: V2.0.4 on main; V2.1.0 candidate not yet recorded (QUALIFICATION_PENDING).

- Reviewed unchanged: README.md — licenses/assets.json sha256 update for public/theme-boot.js does not alter setup or test commands.

- Reviewed unchanged: QUALITY.md — release gates and evidence rules remain unchanged.
- Reviewed unchanged: ARCHITECTURE.md — Home dateline, Light/Dark rail tokens, and mobile laters CSS do not alter Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — Light/Dark desktop rail tokens and Home hero/pills preserve institutional design tokens and WCAG AA contrast.
- Reviewed unchanged: README.md — Home/rail visual polish and bug fixes do not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — V2.0.1 release metadata and Home/rail polish preserve all release gates.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — runtime stack and bindings remain unchanged.
- Reviewed unchanged: ARCHITECTURE.md — `src/routes/admin.ts` and `src/api-contracts.ts` extract existing `/api/staff/admin/*` handlers and JSON object guards without altering Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — Slice 2 CSS/WCAG/tabular-nums polish preserves institutional tokens, 44 px touch targets, and WCAG AA contrast.
- Reviewed unchanged: CHANGELOG.md — `feat/printing-unified-operations` Slice 1–3 fixes are pre-release work; release changelog entry will be recorded at `V2.0.5` release prep.
- Reviewed unchanged: README.md — Slice 1–3 fixes do not alter setup, scripts, or test commands.
- Reviewed unchanged: QUALITY.md — Slice 1–3 fixes preserve all release gates and expand unit/denial-path coverage.
- Reviewed unchanged: README.md — V2.0.5 release metadata (7ecb001) does not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — main merge reconciliation preserves all release gates and CI controls.
- Reviewed unchanged: README.md — main merge reconciliation does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — main merge reconciliation does not alter runtime stack or bindings.
- Reviewed unchanged: README.md — licenses/assets.json sha256 registration for public/qr/logistics-printing.* does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Codex review fixes (9272f46) preserve Worker, D1, and R2 architecture.
- Reviewed unchanged: DESIGN.md — sessionStorage idempotencyKey persistence does not alter visual design tokens or layout.
- Reviewed unchanged: README.md — Codex review fixes (9272f46) do not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — Codex review fixes (9272f46) expand unit coverage and preserve all release gates.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — Codex review fixes (9272f46) do not alter runtime stack or bindings.

- Reviewed unchanged: ARCHITECTURE.md — Mobile 5-button quick bar, top-bar Search, and Home quick-jump strip do not alter Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — Mobile quick bar and Home quick-jump strip preserve institutional tokens, 44 px touch targets, and WCAG AA contrast.
- Reviewed unchanged: QUALITY.md — V2.0.2 mobile quick bar and Home quick-jump changes preserve all release gates.
- Reviewed unchanged: README.md — V2.0.2 mobile quick bar and Home quick-jump changes do not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — runtime stack and bindings remain unchanged.
- Reviewed unchanged: ARCHITECTURE.md — `src/routes/admin.ts` and `src/api-contracts.ts` extract existing `/api/staff/admin/*` handlers and JSON object guards without altering Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — Slice 2 CSS/WCAG/tabular-nums polish preserves institutional tokens, 44 px touch targets, and WCAG AA contrast.
- Reviewed unchanged: CHANGELOG.md — `feat/printing-unified-operations` Slice 1–3 fixes are pre-release work; release changelog entry will be recorded at `V2.0.5` release prep.
- Reviewed unchanged: README.md — Slice 1–3 fixes do not alter setup, scripts, or test commands.
- Reviewed unchanged: QUALITY.md — Slice 1–3 fixes preserve all release gates and expand unit/denial-path coverage.
- Reviewed unchanged: README.md — V2.0.5 release metadata (7ecb001) does not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — main merge reconciliation preserves all release gates and CI controls.
- Reviewed unchanged: README.md — main merge reconciliation does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — main merge reconciliation does not alter runtime stack or bindings.
- Reviewed unchanged: README.md — licenses/assets.json sha256 registration for public/qr/logistics-printing.* does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Codex review fixes (9272f46) preserve Worker, D1, and R2 architecture.
- Reviewed unchanged: DESIGN.md — sessionStorage idempotencyKey persistence does not alter visual design tokens or layout.
- Reviewed unchanged: README.md — Codex review fixes (9272f46) do not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — Codex review fixes (9272f46) expand unit coverage and preserve all release gates.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — Codex review fixes (9272f46) do not alter runtime stack or bindings.
- Reviewed unchanged: README.md — V2.0.2 release metadata (470ec43) does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Coordinator Table, Board, and Calendar views reuse existing Worker APIs without schema changes.
- Reviewed unchanged: DESIGN.md — Coordinator Table, Board, and Calendar views preserve institutional tokens and WCAG AA contrast.
- Reviewed unchanged: QUALITY.md — Coordinator views preserve all release gates and add Playwright coverage.
- Reviewed unchanged: README.md — Coordinator views do not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — runtime stack and bindings remain unchanged.
- Reviewed unchanged: ARCHITECTURE.md — `src/routes/admin.ts` and `src/api-contracts.ts` extract existing `/api/staff/admin/*` handlers and JSON object guards without altering Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — Slice 2 CSS/WCAG/tabular-nums polish preserves institutional tokens, 44 px touch targets, and WCAG AA contrast.
- Reviewed unchanged: CHANGELOG.md — `feat/printing-unified-operations` Slice 1–3 fixes are pre-release work; release changelog entry will be recorded at `V2.0.5` release prep.
- Reviewed unchanged: README.md — Slice 1–3 fixes do not alter setup, scripts, or test commands.
- Reviewed unchanged: QUALITY.md — Slice 1–3 fixes preserve all release gates and expand unit/denial-path coverage.
- Reviewed unchanged: README.md — V2.0.5 release metadata (7ecb001) does not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — main merge reconciliation preserves all release gates and CI controls.
- Reviewed unchanged: README.md — main merge reconciliation does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — main merge reconciliation does not alter runtime stack or bindings.
- Reviewed unchanged: README.md — licenses/assets.json sha256 registration for public/qr/logistics-printing.* does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Codex review fixes (9272f46) preserve Worker, D1, and R2 architecture.
- Reviewed unchanged: DESIGN.md — sessionStorage idempotencyKey persistence does not alter visual design tokens or layout.
- Reviewed unchanged: README.md — Codex review fixes (9272f46) do not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — Codex review fixes (9272f46) expand unit coverage and preserve all release gates.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — Codex review fixes (9272f46) do not alter runtime stack or bindings.
- Reviewed unchanged: README.md — V2.0.2 release metadata (d6d0c6e) does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Dedicated item scanner reuses existing photo-name and inventory APIs without schema changes.
- Reviewed unchanged: DESIGN.md — Dedicated item scanner sheet preserves institutional tokens, 44 px touch targets, and WCAG AA contrast.
- Reviewed unchanged: QUALITY.md — Dedicated item scanner and mobile Search test updates preserve all release gates.
- Reviewed unchanged: README.md — Dedicated item scanner does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — runtime stack and bindings remain unchanged.
- Reviewed unchanged: ARCHITECTURE.md — `src/routes/admin.ts` and `src/api-contracts.ts` extract existing `/api/staff/admin/*` handlers and JSON object guards without altering Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — Slice 2 CSS/WCAG/tabular-nums polish preserves institutional tokens, 44 px touch targets, and WCAG AA contrast.
- Reviewed unchanged: CHANGELOG.md — `feat/printing-unified-operations` Slice 1–3 fixes are pre-release work; release changelog entry will be recorded at `V2.0.5` release prep.
- Reviewed unchanged: README.md — Slice 1–3 fixes do not alter setup, scripts, or test commands.
- Reviewed unchanged: QUALITY.md — Slice 1–3 fixes preserve all release gates and expand unit/denial-path coverage.
- Reviewed unchanged: README.md — V2.0.5 release metadata (7ecb001) does not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — main merge reconciliation preserves all release gates and CI controls.
- Reviewed unchanged: README.md — main merge reconciliation does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — main merge reconciliation does not alter runtime stack or bindings.
- Reviewed unchanged: README.md — licenses/assets.json sha256 registration for public/qr/logistics-printing.* does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Codex review fixes (9272f46) preserve Worker, D1, and R2 architecture.
- Reviewed unchanged: DESIGN.md — sessionStorage idempotencyKey persistence does not alter visual design tokens or layout.
- Reviewed unchanged: README.md — Codex review fixes (9272f46) do not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — Codex review fixes (9272f46) expand unit coverage and preserve all release gates.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — Codex review fixes (9272f46) do not alter runtime stack or bindings.
- Reviewed unchanged: README.md — V2.0.2 release metadata (bda3620) does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Design polish and worker-live mobile quickbar test update do not alter Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — Coordinator card/calendar focus states and scanner 44 px touch targets preserve institutional tokens.
- Reviewed unchanged: QUALITY.md — Updated worker-live mobile quickbar test and concise release bullets preserve all release gates.
- Reviewed unchanged: README.md — Design polish does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — runtime stack and bindings remain unchanged.
- Reviewed unchanged: ARCHITECTURE.md — `src/routes/admin.ts` and `src/api-contracts.ts` extract existing `/api/staff/admin/*` handlers and JSON object guards without altering Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — Slice 2 CSS/WCAG/tabular-nums polish preserves institutional tokens, 44 px touch targets, and WCAG AA contrast.
- Reviewed unchanged: CHANGELOG.md — `feat/printing-unified-operations` Slice 1–3 fixes are pre-release work; release changelog entry will be recorded at `V2.0.5` release prep.
- Reviewed unchanged: README.md — Slice 1–3 fixes do not alter setup, scripts, or test commands.
- Reviewed unchanged: QUALITY.md — Slice 1–3 fixes preserve all release gates and expand unit/denial-path coverage.
- Reviewed unchanged: README.md — V2.0.5 release metadata (7ecb001) does not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — main merge reconciliation preserves all release gates and CI controls.
- Reviewed unchanged: README.md — main merge reconciliation does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — main merge reconciliation does not alter runtime stack or bindings.
- Reviewed unchanged: README.md — licenses/assets.json sha256 registration for public/qr/logistics-printing.* does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Codex review fixes (9272f46) preserve Worker, D1, and R2 architecture.
- Reviewed unchanged: DESIGN.md — sessionStorage idempotencyKey persistence does not alter visual design tokens or layout.
- Reviewed unchanged: README.md — Codex review fixes (9272f46) do not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — Codex review fixes (9272f46) expand unit coverage and preserve all release gates.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — Codex review fixes (9272f46) do not alter runtime stack or bindings.
- Reviewed unchanged: README.md — V2.0.2 release metadata (214bfc3) does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Phone touch-target sizing for .home-views does not alter Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — .home-views phone buttons meet 44 px minimum touch target.
- Reviewed unchanged: QUALITY.md — Touch-target fix preserves all release gates.
- Reviewed unchanged: README.md — CSS touch-target fix does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — runtime stack and bindings remain unchanged.
- Reviewed unchanged: ARCHITECTURE.md — `src/routes/admin.ts` and `src/api-contracts.ts` extract existing `/api/staff/admin/*` handlers and JSON object guards without altering Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — Slice 2 CSS/WCAG/tabular-nums polish preserves institutional tokens, 44 px touch targets, and WCAG AA contrast.
- Reviewed unchanged: CHANGELOG.md — `feat/printing-unified-operations` Slice 1–3 fixes are pre-release work; release changelog entry will be recorded at `V2.0.5` release prep.
- Reviewed unchanged: README.md — Slice 1–3 fixes do not alter setup, scripts, or test commands.
- Reviewed unchanged: QUALITY.md — Slice 1–3 fixes preserve all release gates and expand unit/denial-path coverage.
- Reviewed unchanged: README.md — V2.0.5 release metadata (7ecb001) does not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — main merge reconciliation preserves all release gates and CI controls.
- Reviewed unchanged: README.md — main merge reconciliation does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — main merge reconciliation does not alter runtime stack or bindings.
- Reviewed unchanged: README.md — licenses/assets.json sha256 registration for public/qr/logistics-printing.* does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Codex review fixes (9272f46) preserve Worker, D1, and R2 architecture.
- Reviewed unchanged: DESIGN.md — sessionStorage idempotencyKey persistence does not alter visual design tokens or layout.
- Reviewed unchanged: README.md — Codex review fixes (9272f46) do not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — Codex review fixes (9272f46) expand unit coverage and preserve all release gates.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — Codex review fixes (9272f46) do not alter runtime stack or bindings.
- Reviewed unchanged: README.md — V2.0.2 release metadata (fd70e5b) does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Scanner viewfinder, reticle, and barcode lookup reuse existing APIs without schema changes.
- Reviewed unchanged: DESIGN.md — Scanner viewfinder, frosted pills, gold reticle, and shutter dock preserve institutional tokens and WCAG AA contrast.
- Reviewed unchanged: QUALITY.md — Scanner UI/UX upgrade preserves all release gates and expands Playwright coverage.
- Reviewed unchanged: README.md — Scanner UI/UX upgrade does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — runtime stack and bindings remain unchanged.
- Reviewed unchanged: ARCHITECTURE.md — `src/routes/admin.ts` and `src/api-contracts.ts` extract existing `/api/staff/admin/*` handlers and JSON object guards without altering Worker, D1, or R2 architecture.
- Reviewed unchanged: DESIGN.md — Slice 2 CSS/WCAG/tabular-nums polish preserves institutional tokens, 44 px touch targets, and WCAG AA contrast.
- Reviewed unchanged: CHANGELOG.md — `feat/printing-unified-operations` Slice 1–3 fixes are pre-release work; release changelog entry will be recorded at `V2.0.5` release prep.
- Reviewed unchanged: README.md — Slice 1–3 fixes do not alter setup, scripts, or test commands.
- Reviewed unchanged: QUALITY.md — Slice 1–3 fixes preserve all release gates and expand unit/denial-path coverage.
- Reviewed unchanged: README.md — V2.0.5 release metadata (7ecb001) does not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — main merge reconciliation preserves all release gates and CI controls.
- Reviewed unchanged: README.md — main merge reconciliation does not alter setup or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — main merge reconciliation does not alter runtime stack or bindings.
- Reviewed unchanged: README.md — licenses/assets.json sha256 registration for public/qr/logistics-printing.* does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — Codex review fixes (9272f46) preserve Worker, D1, and R2 architecture.
- Reviewed unchanged: DESIGN.md — sessionStorage idempotencyKey persistence does not alter visual design tokens or layout.
- Reviewed unchanged: README.md — Codex review fixes (9272f46) do not alter setup or test commands.
- Reviewed unchanged: QUALITY.md — Codex review fixes (9272f46) expand unit coverage and preserve all release gates.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — Codex review fixes (9272f46) do not alter runtime stack or bindings.
- Reviewed unchanged: README.md — V2.0.3 release metadata (21cbaf6) does not alter setup or test commands.
- Reviewed unchanged: ARCHITECTURE.md — V2.0.4 security, D1 index (0033), and sync/scanner fixes preserve the existing Worker, D1, and R2 architecture.
- Reviewed unchanged: DESIGN.md — V2.0.4 scanner 44 px touch targets and mobile coordinator alignment preserve institutional tokens and WCAG AA contrast.
- Reviewed unchanged: QUALITY.md — V2.0.4 SHA-pinned workflows, deploy-gate compatibility, and hardening regression tests preserve all release gates.
- Reviewed unchanged: README.md — V2.0.4 security, QA, and UX fixes do not alter setup, preview, or test commands.
- Reviewed unchanged: TECHNICAL-OVERVIEW.md — V2.0.4 hardening and index migration keep the runtime stack and Cloudflare bindings unchanged.
- Reviewed unchanged: README.md — V2.0.4 release metadata (`cd8f051`) and wording fixes do not alter setup, preview, or test commands.
