# LH-UI-88 Design & Usability Reconciliation (Issue #88)

- **Accepted specification:** [2026-11-05-lh-ui-88-visual-refresh.md](../specs/accepted/2026-11-05-lh-ui-88-visual-refresh.md) (`D1`–`D10`, `S1`–`S5`)
- **Baseline:** `e1e3e2f3ccf3af8da5b98b9509594749c1d27add` (`V1.16.19`, build `6116f9e7cb61`)

## 1. Slice Reconciliation

| Slice | Status | Integrated PRs / Evidence |
|---|---|---|
| **S1 Foundations** | **Merged & live** | PR #91 (`b3a36f3`), PR #97 (`4cb3697`) — tokens, radii, 760 px breakpoint, sheets, closing-menu guard |
| **S2 Inventory** | **Merged & live** | PR #96 (`70bfc7d`), PR #106 (`d2fa806`, `V1.16.19`) — one primary status per phone row, ruled item facts, decoupled `STATUS_PRIORITY` |
| **S3 Operations** | **Merged & live (polished in V1.16.20)** | PR #98 (`83b4aea`), PR #106 (`d2fa806`, `V1.16.19`), plus `V1.16.20` CSS token/breakpoint alignment in `src/kits.css`, `src/styles.css`, `src/self-service.css` (`lh-ui-88-s3-s5.spec.ts`) |
| **S4 Public & Self-Service** | **Merged & live** | PR #93 (`c142a50`), PR #98 (`83b4aea`), PR #106 (`d2fa806`) — search-first mobile landing, Lending Hub availability & retry focus recovery, Self-Service accessibility & offline-shell deferral |
| **S5 Administration** | **Merged & live (polished in V1.16.20)** | PR #104 (`dc4705f`), PR #106 (`d2fa806`), plus `V1.16.20` neutral hairline borders on tinted `.banner--warn`/`.verdict` cards in `src/admin.css` |

- **Preserved out-of-scope boundaries (`D8`–`D10`):** Home · Find · More navigation bar and existing rail remain intact; competing staged Staff Home edits and the proposed `2026-12-04-lh-ui-88-design-elevation.md` brief from `public-lending-recovery` are archived in `D:/Documents/HAU-USC Logistics Hub/archive/worktree-consolidation-2026-12-08/` outside `main`.

## 2. Browser Accessibility, Responsive & Visual Verification on `e1e3e2f`

Command:
`npx playwright test tests/browser/accessibility.spec.ts tests/browser/visual-depth.spec.ts tests/browser/lh-ui-88-s2.spec.ts tests/browser/home.spec.ts tests/browser/tab-style.spec.ts tests/browser/ui-media-theme.spec.ts tests/browser/offline-pressure.spec.ts tests/browser/self-service-v19.spec.ts`

- **Result:** **`108/108` Playwright browser tests passed** in `1.1m` (320–1440 px viewports, 200% text, light/staff-dark theme parity, keyboard navigation, focus recovery, and offline-pressure checks).
- **Hosted CI (`PR #106` & `PR #107`):** `readiness / Accessibility and visual` (`2m13s`–`2m18s`) and sharded `Browser E2E` / `Worker E2E` passed on Linux Chromium with reviewed landing snapshots.
- Any future real-device owner visual tweaks can be opened as small scoped slices against `main`.
