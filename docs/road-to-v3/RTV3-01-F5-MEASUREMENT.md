# RTV3-01-F5 — Measurement, Route Inventory & Synthetic Budgets

- **Route inventory authority:** [RTV3-01-F5-ROUTE-INVENTORY.md](../../evidence/RTV3-01-F5-ROUTE-INVENTORY.md)
- **Live telemetry authority:** [LH-PERF-OBS-01.md](../../evidence/LH-PERF-OBS-01.md)

## 1. `dist/` Build Output Baseline (Measured)
- `dist/assets/main-*.js`: `119,903 B` · `main-*.css`: `194,760 B`
- `dist/assets/staff-*.js`: `84,645 B` · `staff-shell-*.js`: `25,298 B`
- `dist/assets/self-service-app-*.js`: `62,983 B` · `self-service-*.css`: `39,878 B`
- `dist/sw.js`: `15,125 B` · `dist/build.json`: `1,728 B` (private; `/build.json` returns 404)

## 2. Route Inventory (`src/worker.ts`, `src/routes/admin.ts`)
- **Public / Self-Service:** `/api/public/catalog`, `/api/public/media/:id/(thumb|detail)`, `/api/public/location-media/:id/:size`, `/api/self-service/catalog`, `/api/self-service/sync`, `/api/self-service/location-report`, `/api/self-service/decisions`, `/api/recovery/owner`, `/api/public/printing/submit`, `/api/public/printing/retry`.
- **Staff & Admin (`measuredStaffApi`):** `/api/staff/login`, `/logout`, `/session`, `/me*`, `/admin/*`, `/student-directory/lookup`, `/inventory`, `/locations`, `/search`, `/kits`, `/kit-recent`, `/kit-templates`, `/catalogue/*`, `/audits*`, `/items*`, `/stock`, `/loans`, `/self-service*`, `/activity*`, `/operations`, `/reorders`, `/attention*`, `/home*`.

## 3. Synthetic Scale Profiles (`1×` / `10×` / `100×`) & Budgets
- **`tests/scale-hot-paths.test.ts`:** Enforces `EXPLAIN QUERY PLAN` non-scan guarantees on `inventory_movements`, `audit_log`, `loans`, `self_service_events`, `inventory_balances` across `current` (`1×`), `growth` (`10×`), and `stress` (`100×`, `SCALE_STRESS=1`). Documented exceptions: `attention`, `attentionSummary`, `selfServiceReview` (balance sum), `recentActivity`/`stockOverview` (`LIMIT 1 OFFSET 99` index walk), `loansOverview` (`loans.closed_at` pending index).
- **`tests/stock-activity-perf.test.ts`:** Synthetic movement tiers `1,000` / `20,000` / `100,000` (`STOCK_ACTIVITY_PERF=1`, 2 warm-up + 7 timed runs, median).
- **Frozen Budgets:** CPU p99 `< 20 ms` (observed `17.33 ms`), D1 batch p90 `< 2 ms` (observed `1.02 ms`), mobile `390×844` LCP `< 2500 ms` (observed `68–476 ms`), CLS `<= 0.10` (observed `<= 0.0046`).
