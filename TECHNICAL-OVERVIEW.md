# Technical overview
## Product at a glance
- HAU-USC Logistics Hub; invicta-ctrl/logistics-hub; accountable owner Earl; operating owner Department of Logistics.
- Public landing, Lending Hub and Staff login; staff inventory/catalog, stock/pantry, lending, activity, administration, directory and offline self-service. Verify each accepted route and behavior during modernization planning.
- Verified source baseline: `origin/main` at `f116558`; `product-release.json` records `V2.2.4` (source commit `ea3ee51cf3a8727c80f24459ee991c87068be286`). The `V2.2.5` batch (Smart Assist classification/override editing, `0041` D1 performance indexes + edge/HTTP caching, cleanup, and doc sync) is in progress on `feat/v225-smart-assist-cleanup-cache-docs`. No production read-back is asserted here.
- Sources: [configuration](governance.json), [specifications](docs/specs/), [checkpoint](docs/CURRENT.md), [plan](PLAN.md).

## Technology
Current stack: TypeScript 5.9, React 19.3, React Router 8.5, Tailwind CSS 4.3, shadcn/ui, Lucide React, Vite 7, Wrangler 4, Workers, D1, R2, Vitest 4 and Playwright; exact versions in package-lock.json. CI evidence for Node 22.23.4: PR #96 job 131078297553.

## System and structure
- `src/worker.ts` is request router and server-side auth (`src/routes/admin.ts` handles `/api/staff/admin/*`); `src/inventory.ts` owns movement-derived stock; D1 `DB` holds structured truth; R2 `EVIDENCE`, `CATALOG_MEDIA`, and `STAFF_IDS` have distinct access boundaries. Existing `AI` and `IMAGES` bindings are conditional features, not sources of truth. `src/app/AppRouter.tsx` lazily splits all application routes; `src/main.ts`, `src/staff-shell.ts`, `src/app/react-staff.tsx`, `src/components/ui/*`, and `src/features/*` (`home`, `team`, `assist`, `directory`, `items`, `routes`) render browser UI; `src/sw.ts` and offline modules handle PWA. See `docs/DATA_ARCHITECTURE.md`, `docs/OFFLINE_SELF_SERVICE.md`, and `docs/DEPLOYMENT.md`.
- `migrations/` currently holds `0001`–`0040` (`0040_team_events_multiday_color_tags.sql`), with additive `0041_performance_indexes.sql` in the `V2.2.5` batch. Other layout: `public/` assets, `tests/` fixtures and suites, `ops/releases/` manifests, `scripts/` verification, `docs/` authoritative records.
- Figma is excluded per owner decision (2026-12-17); visual quality is verified via live localhost browser inspection (390/768/1440 px), WCAG 2.2 AA checks, and `tests/browser/governance-visual.spec.ts` landing pixel baselines.

## Development and operations
- `npm ci`; `npm run dev:live` (local Worker/D1 at `127.0.0.1:8791`); `npm run typecheck`; `npm test`; `npm run test:browser`; `npm run test:browser:worker`; `npm run check:perf-budget`; `npm run build`; `npm run verify:privacy`.
- Performance CI: `.github/workflows/lighthouse.yml` runs `check:perf-budget`, Lighthouse CI (`lighthouserc.json`, 3 runs across `/`, `/lending`, `/print`), and Unlighthouse CI (`unlighthouse.config.mjs`, pinned `@unlighthouse/cli@0.20.0`).
- Local generated credentials and provider bindings remain private; no production data in preview or public evidence.
- Existing release target is Cloudflare Worker logistics-hub, logistics.hausc.org; documented Workers Builds path and GitHub CI-only cutover gate. Actual current trigger and artifact identity require qualification; no deployment authorized here.
- See AGENTS.md, ARCHITECTURE.md, DESIGN.md, SKILLS.md, QUALITY.md and quality/README.md. Run governance, docs, foundation and readiness checks; record unrun/failed checks in CURRENT.

Governance tooling installed: ESLint 10.15.0, typescript-eslint 8.74.0 and @axe-core/playwright 4.14.1; actual package and lockfile are authoritative. The readiness gate is fail-closed and runs alongside CI, CodeQL, and Lighthouse/Unlighthouse workflows.
