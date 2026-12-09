# RTV3-01-F5 — Route Inventory, Synthetic Scale Profiles & Browser Matrix

- **Baseline:** `V1.16.22` (`src/worker.ts`, `src/measure.ts`)
- **Telemetry source:** [LH-PERF-OBS-01.md](LH-PERF-OBS-01.md) (live 7-day Cloudflare telemetry `2026-12-01`–`2026-12-08`: `7,584` requests, `0` errors, CPU p50 `0.58 ms` / p99 `17.33 ms`, D1 batch p50 `0.22 ms` / p90 `1.02 ms`).

## 1. Public & Self-Service Routes (`src/worker.ts`)

| Method & Path | Auth / Gate | Correlation & Caching |
|---|---|---|
| `GET /api/public/catalog` | Public (active + listed items only) | `X-Request-Id`, ETag `"r<rev>"`, `no-store` |
| `GET /api/public/media/:id/(thumb\|detail)` | Public when Self-Service open | `X-Request-Id`, sanitized crop derivatives only |
| `GET /api/public/location-media/:id/:size` | Public when Self-Service open | `X-Request-Id` |
| `GET /api/self-service/catalog` | Public (503 when paused) | `X-Request-Id`, ETag `"r<rev>"` |
| `POST /api/self-service/sync` | Same-origin, 12 MB cap, network + device throttle | `X-Request-Id`, idempotent batch event IDs |
| `POST /api/self-service/location-report` | Same-origin, 1 KB cap, throttled | `X-Request-Id`, attention signal only |
| `GET /api/self-service/decisions` | Public (by opaque IDs) | `X-Request-Id` |
| `POST /api/recovery/owner` | Same-origin, throttled | `X-Request-Id`, offline recovery key verification |

## 2. Staff & Administration Routes (`measuredStaffApi` → `Server-Timing` + `staff_request` + `X-Request-Id`)

| Route Group | Auth / Role | Notes |
|---|---|---|
| `POST /api/staff/login`, `/logout` | Same-origin + rate-limited | Sets HttpOnly `SameSite=Strict` session cookie |
| `GET /api/staff/session`, `/me*` | Full session (`hubAccess` optional for `/me*`) | Parallelized D1 session bootstrap |
| `GET /api/staff/inventory`, `/locations`, `/search`, `/kits`, `/activity`, `/loans`, `/attention` | Full Hub staff session | Revisioned ETag (`"r<rev>"`) or probe ETag |
| `GET /api/staff/student-directory/lookup` | Full Hub staff session (no offline lease) | Exact normalized ID, `private, no-store`, pre-migration fallback |
| `/api/staff/catalogue/*`, `/api/staff/audits/*`, `PUT .../photo` | Full session OR offline cataloguing lease | Bounded `WAITING_PER_SYNC` photo recheck |
| `/api/staff/admin/system`, `/accounts*`, `/directory*`, `/catalog*`, `/self-service`, `/student-directory*` | `ADMIN` or `OWNER` | `assist`, `cleanup`, `retention` switches are `OWNER`-only |

## 3. Synthetic Scale Profiles & Budgets (`1×` / `10×` / `100×`)

- **`1×` (current USC catalog ~400 items, ~400 movements, ~100 loans):** D1 batch p50 `< 1 ms`, p99 CPU `< 20 ms`, `<= 5` D1 round trips per staff request (`scale-hot-paths.test.ts`).
- **`10×` (~4,000 items, ~4,000 movements, ~1,000 loans):** Verified in `tests/scale-hot-paths.test.ts` with 25-row pagination, bounded `LIMIT` queries, and indexed `closed_at` / `student_id` lookups (`45/45` perf tests pass).
- **`100×` (~40,000 items / events target profile):** Enforced by forbidding unbounded `SELECT *` without `LIMIT`, enforcing indexed keyset/cursor pagination on `/api/staff/activity`, and bounding sync chunks (`BATCH_CHUNK = 50`).

## 4. Supported Browser & Accessibility Matrix

- **Tested matrix:** Chromium desktop (`1024px`, `1280px`, `1440px`) and mobile (`320px`, `375px`, `390px`, `430px`, `768px`), light & staff-dark themes, 200% text zoom, reduced motion, and keyboard focus restoration (`tests/browser/{accessibility,lh-ui-88-s2,lh-ui-88-s3-s5,self-service-v19,visual-depth,tab-style}.spec.ts`).
- **Pending real-device owner check:** Physical iOS Safari & Android Chrome spot-check on `https://logistics.hausc.org/` remains an owner verification item.
