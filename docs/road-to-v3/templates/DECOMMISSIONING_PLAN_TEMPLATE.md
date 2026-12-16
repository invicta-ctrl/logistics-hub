# Decommissioning Plan — <Milestone / Surface>

- **Superseded V2 Surface / Route:** `<path or module>`
- **Replacement Milestone & Spec:** `<RTV3-0x / V2.x>` (`docs/specs/<spec>.md`)
- **Owner:** `<name>` · **Target Cutover Date:** `<YYYY-MM-DD>`

## 1. Pre-Cutover Parity & Data Invariants
- [ ] Replacement handles all active workflows and edge cases
- [ ] Append-only ledger/audit/evidence invariants preserved (`0` orphaned R2 keys, `0` negative stock)
- [ ] `npm run verify:restore` and `npm run verify:privacy` pass on cutover candidate

## 2. Cutover Steps
1. Feature-flag / route switchover to replacement surface.
2. Redirect or return `410 Gone` for retired endpoints (`src/worker.ts`).
3. Update `docs/CURRENT.md`, `docs/PRODUCT_REFERENCE.md`, and `docs/road-to-v3/08_RECONCILIATION_REGISTER.md`.

## 3. Rollback Trigger & Procedure
- **Trigger:** Any SEV-1/SEV-2 regression or failed post-deploy health/observability check.
- **Procedure:** Revert Worker version via Cloudflare rollback; verify `This version` and `X-Request-Id` telemetry.

## 4. Post-Cutover Cleanup
- Remove dead client bundles/routes only after 14-day soak with zero fallback traffic.
