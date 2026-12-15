# RTV3-01-F1 — Final V2 Reconciliation

- **Audited `origin/main` head:** `ea070bf` (PR #122, `chore(ci): harden gemini-agent workflow to read-only`)
- **Recent `origin/main` releases:** `V2.0.3` (`21cbaf6`, PR #120), `V2.0.4` (`4c9823c`, PR #121)
- **Register:** [08_RECONCILIATION_REGISTER.md](08_RECONCILIATION_REGISTER.md) · [RTV3-01-F1.md](../../evidence/RTV3-01-F1.md)
- **Open reproducible P0 count:** **`0`**

## Reconciliation Summary
| Area | State on `origin/main` | Disposition |
|---|---|---|
| Register `R-001`–`R-037` | `R-001`–`R-033`, `R-035`–`R-037` `CLOSED`; `R-020` `SUPERSEDED`; `R-034` `IN_PROGRESS` (`F7b` post-`F5` quota re-derivation) | Reconciled |
| Pre-roadmap `V1.16` (`R-V116-01`..`04`) | `product-release.json` -> `build.json.product` -> Admin System `This version` reused by `F4` (`R-037`) | Reused |
| V2.0.3 / V2.0.4 security & offline fixes | JPEG EXIF/size stripping, IDB blocking/mount hygiene, streaming upload caps, audit/sync guards (`0fc7df7`..`cd8f051`) | Verified on `main` |
| F2 CI supply-chain pinning | All 7 `.github/workflows/*.yml` external actions 40-char SHA-pinned | Verified (`0` gaps) |
| F3 Offline poison-record handling | `nextBatch` deprioritizes `attempts >= 5` (`src/offline-queue.ts`); UI quarantine export/retry/discard added in `RTV3-01` | Closed in `RTV3-01` |
