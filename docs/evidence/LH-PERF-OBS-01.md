# LH-PERF-OBS-01 — Production Telemetry & Synthetic Scale Qualification (Issue #92)

- **Baseline:** `e1e3e2f3ccf3af8da5b98b9509594749c1d27add` (`V1.16.19`, `main`)
- **Live deployment verified:** `https://logistics.hausc.org`, build fingerprint `6116f9e7cb61` (`/assets/main-BfnOUOLM.js`), 100% traffic
- **Existing instrumentation reused:** `src/measure.ts` (`Server-Timing`, privacy-safe `staff_request` structured logs) and `wrangler.jsonc` (`observability.enabled: true`, Smart Placement). No duplicate logger, cache, or index introduced.

## 1. Live 7-Day Production Telemetry (`2026-12-01` to `2026-12-08`, Aggregate Only)

Collected read-only from Cloudflare Analytics (`workersInvocationsAdaptive` and `d1AnalyticsAdaptiveGroups` for `logistics-hub`):

| Surface | Metric | Observed 7-Day Value |
|---|---|---|
| **Workers (`logistics-hub`)** | Requests | `7,584` |
| **Workers (`logistics-hub`)** | Errors | `0` (`0.00%`) |
| **Workers (`logistics-hub`)** | Subrequests | `6,014` |
| **Workers (`logistics-hub`)** | CPU time p50 / p99 | `0.58 ms` / `17.33 ms` |
| **Workers (`logistics-hub`)** | Wall duration p50 / p99 | `1.18 ms` / `144.64 ms` |
| **D1 (`DB`)** | Read queries / Write queries | `7,165` / `447` |
| **D1 (`DB`)** | Rows read / Rows written | `1,729,171` (~241 rows/read) / `1,362` |
| **D1 (`DB`)** | Response bytes | `17,699,081` (~2.47 KB/read) |
| **D1 (`DB`)** | Query batch time p50 / p90 | `0.22 ms` / `1.02 ms` |

No production error, CPU spike, or D1 query-time bottleneck was observed in the 7-day window.

## 2. Synthetic Scale & Hot-Path Verification on `e1e3e2f`

Command:
`ACTIVITY_PERF=1 ACTIVITY_PERF_TIERS=1000 STOCK_ACTIVITY_PERF=1 STOCK_ACTIVITY_PERF_TIERS=1000 npx vitest run tests/activity-perf.test.ts tests/stock-activity-perf.test.ts tests/attention-performance.test.ts tests/home-performance.test.ts tests/search-performance.test.ts tests/scale-hot-paths.test.ts --maxWorkers=1 --testTimeout=25000`

- **Result:** `6/6` test files passed, **`45/45` tests passed** in `14.05s`.
- **Activity Tier 1000 (`528` items, `1,070` movements, `250` audit rows, `40` loans, `250` phone events):**
  - Unfiltered 50-row page median `8.2 ms` (max `8.8 ms`), 100-row page median `8.9 ms` (max `10.2 ms`), deep cursor median `8.6 ms`, date range median `8.1 ms`, attention filter median `9.7 ms`, text search median `8.7–8.9 ms`, unfiltered 1,485-row export median `34.9 ms` (all using migration `0016` indexes).

## 3. Live Status Breakdown (Cold Full vs Conditional `304` vs Failures)

Collected read-only from Cloudflare Zone Analytics (`httpRequestsAdaptiveGroups` for `logistics.hausc.org`, trailing 7 days to `2026-12-09`):

| Edge Status Class | Observed 7-Day Requests | Meaning |
|---|---|---|
| `200` (Full response) | `4,740` | Cold/full asset and API responses |
| `304` (Not Modified) | `878` | Conditional ETag revalidations (`15.6%` of `200+304`) |
| `201` / `204` / `302` / `307` | `21` (`11` / `1` / `3` / `6`) | Writes and redirects |
| `4xx` (`400`, `401`, `403`, `404`, `405`, `409`, `499`) | `126` (`7` / `4` / `28` / `33` / `12` / `9` / `33`) | Client/auth/conflict/disconnect responses |
| `500` (Edge error) | `1` | Single edge 500 response (`0` Worker script errors in `workersInvocationsAdaptive` over `8,044` invocations) |

- **Limitations:** Cloudflare Zone `httpRequestsAdaptiveGroups` reports aggregate edge status counts by host rather than per-route `rows_read` vs `rows_returned` breakdown; D1 `d1AnalyticsAdaptiveGroups` reports aggregate totals (`7,165` reads, `1,729,171` rows read, ~241 rows/read).

## 4. Lab Conditional `304` & Mobile (`390×844`) LCP / CLS / Long-Task Baseline (`V1.16.23`)

Measured locally against `wrangler dev --local` (seeded migrations) and headless Playwright Chromium (`390×844` viewport):

```text
METHOD / COMMAND / TOOL: Local `wrangler dev --local` + Playwright Chromium `390×844` PerformanceObserver
FIXTURE / DATA SHAPE: Seeded local D1 (`0001`–`0032` migrations, `397` catalog items)
PASS CRITERION: `/api/public/catalog` returns `200` with `ETag` and revalidates with `304` on `If-None-Match`; mobile CLS <= 0.10 and LCP < 2500 ms
LIMITATIONS: Synthetic local `wrangler dev` loop (no real cellular RTT or authenticated staff session pages beyond `/staff` login shell)
```

- **Cold vs Conditional `304` (`/api/public/catalog`):** Cold `GET` -> `200` (`64` bytes in empty-public-lending seed, `ETag` present); repeat `GET` with `If-None-Match` -> `304`.
- **Mobile `390×844` lab metrics:**
  - `/`: `lcpMs = 476 ms`, `cls = 0.0007`, `longTasks = 1`, `loadMs = 1394 ms`
  - `/lend`: `lcpMs = 68 ms`, `cls = 0`, `longTasks = 0`, `loadMs = 929 ms`
  - `/self-service`: `lcpMs = 328 ms`, `cls = 0.0046`, `longTasks = 0`, `loadMs = 1172 ms`
  - `/staff` (sign-in): `lcpMs = 116 ms`, `cls = 0`, `longTasks = 0`, `loadMs = 976 ms`

## 5. Conclusion

Existing D1 indexes (`0012`, `0016`, and PR #98 public catalog ledger index), ETag `304` revalidation (`878` live `304` hits in 7 days), `src/measure.ts`, and Cloudflare observability meet current operational latency and diagnostic needs with zero observed Worker script errors.
