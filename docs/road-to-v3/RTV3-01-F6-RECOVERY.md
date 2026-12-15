# RTV3-01-F6 — Recovery Verification & Incident Runbook

## 1. Automated Verification Commands (`package.json`)
- `npm run verify:restore` -> `node scripts/verify-restore.mjs <dump.sql> [--keys <file>] [--manifest <actual.json>] [--expected-manifest <expected.json>]`
  - **Fail-closed checks:** `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, `d1_migrations` exact parity, `retention_photo_cleanup` drain & conflict check, non-negative posted `inventory_movements` balance (`requireNonnegativeStock: true` in CLI), R2 binding placement (`CATALOG_MEDIA`, `EVIDENCE`, `STAFF_IDS`), SHA-256 & byte-size manifest parity, and inert `retentionErased=1` marker validation.
- `npm run verify:migration` -> `node scripts/verify-migration-data.mjs` (verifies `397` inventory items, unique IDs, `0` production-vs-latest-backup mismatches).
- `npm run verify:catalog` -> `node scripts/report-public-catalog.mjs` (verifies `inventory.production.json` public-lending projection parity).

## 2. RPO / RTO Targets (`01_ENGINEERING_CONSTITUTION.md` §6)
- Core D1 operational truth: **RPO ≤ 1 hour** · Core Logistics operation: **RTO ≤ 4 hours** (staffed incident).
- Governed R2 evidence/media: **RPO ≤ 24 hours** · Full evidence/media restoration: **RTO ≤ 8 hours**.
- *Note:* Representative live D1+R2 restore drill (`docs/DEPLOYMENT.md`) remains an owner-executed production/staging gate.

## 3. Incident Ownership & SEV-1 / SEV-2 / SEV-3 Runbook (`01_ENGINEERING_CONSTITUTION.md` §7)
- **SEV-1** (prod down, data corruption, auth bypass, destructive deploy): Owner = Project Owner / delegated system owner; Technical IC = first available maintainer; **Ack ≤ 15 min**, **first containment ≤ 60 min**, **updates every 30 min**. Never log secrets, PII, or private media.
- **SEV-2** (major workflow impaired with workaround): **Ack ≤ 4 staffed hours**; tracked in repo issue/release incident record.
- **SEV-3** (localized defect / non-critical regression): normal backlog/release triage.
