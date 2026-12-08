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

## 3. Conclusion

Existing D1 indexes (`0012`, `0016`, and PR #98 public catalog ledger index), `src/measure.ts`, and Cloudflare observability meet current operational latency and diagnostic needs with zero observed production errors.
