# Road-to-V3 Release Map Reconciliation and Standalone Workflow Acceptance (Issue #101)

- **Baseline:** `e1e3e2f3ccf3af8da5b98b9509594749c1d27add` (`V1.16.19`, `main`)
- **Authoritative map:** [06_ROAD_TO_V3_RELEASE_MAP.md](06_ROAD_TO_V3_RELEASE_MAP.md) (`RTV3-01`–`RTV3-09` → `V2.1`–`V2.9` → `V3.0 GA`)
- **Dispatch rule:** [00_COORDINATOR_CARD.md](00_COORDINATOR_CARD.md)

## 1. Version Label Reconciliation

The repository's accepted release map (`06_ROAD_TO_V3_RELEASE_MAP.md`, owner-amended 2026-10-11) governs all milestone numbering. Historical `V3.1`–`V3.7` planning labels remain searchable history and are mapped as aliases below without silently overwriting either record or assigning unapproved versions.

| Product version | Internal milestone | Capability scope | Prerequisite gate | Historical alias |
|---|---|---|---|---|
| **V1.16.19** | Deployed baseline | Ambient Assist, Intelligent Core, mobile/staff workspace, recovery & restore checks | Deployed at `e1e3e2f` (`6116f9e7cb61`) | Post-V2.0 revision |
| **V2.1** | `RTV3-01` | Foundation & Operability (reuses `V1.16` Administration → System version/changelog; `RTV3-01-F1/PREP` first packet) | V2 qualification handoff (`docs/evidence/V2-RELEASE-QUALIFICATION.md`) | — |
| **V2.2** | `RTV3-02` | Event & Demand Orchestration | `RTV3-01` + accepted Product Direction Amendment (`07_PRODUCT_DIRECTION_AMENDMENT_DRAFT.md`) | V3.1 |
| **V2.3** | `RTV3-03` | Resource Promise & Fulfillment | `RTV3-02` + accepted milestone spec | V3.2 |
| **V2.4** | `RTV3-04` | Mission Control & Human Operations | `RTV3-03` + accepted milestone spec | V3.3 |
| **V2.5** | `RTV3-05` | Procurement & Replenishment | `RTV3-04` + accepted milestone spec | V3.4 |
| **V2.6** | `RTV3-06` | Lifecycle, Recovery & Zero-Loss | `RTV3-05` + accepted milestone spec | V3.5 |
| **V2.7** | `RTV3-07` | Predictive & Preventive Operations | `RTV3-06` + accepted milestone spec | V3.6 |
| **V2.8** | `RTV3-08` | Operational Memory & Succession | `RTV3-07` + accepted milestone spec | V3.7 |
| **V2.9** | `RTV3-09` | Qualification / Release Candidate (no rescue feature sprint) | `RTV3-01`–`RTV3-08` complete | — |
| **V3.0** | `GA` | General Availability | `RTV3-09` accepted | — |

## 2. Standalone Workflow Acceptance Criteria (Capability Names)

Each milestone must be independently usable on existing HTML/CSS/TypeScript + Cloudflare Worker/D1/R2 contracts with AI disabled and without requiring future endpoints or schema:

1. **Event / Demand (`RTV3-02` / V2.2):** Minimal event context inheritance; external request/approval capture with actual actor, recorder, effective time, and R2 evidence; explicit state transitions and revision checks; duplicate suggestions without auto-merge; manual V2 fulfillment remains valid.
2. **Resource Promise (`RTV3-03` / V2.3):** Derive stock from append-only `inventory_movements` and availability from deterministic overlapping time windows; conditional atomic allocation guard preventing concurrent double-booking; explicit blocker and last-known location provenance; safe release/modification.
3. **Mission / Goal Workspace (`RTV3-04` / V2.4):** Permission-filtered server read model composed from authoritative domain truth (no duplicate task tables); action-first blocker/next action; idempotent step confirmation; handover preserving immutable historical actors.
4. **Procurement / Replenishment (`RTV3-05` / V2.5):** Draft derived from confirmed stock gaps; normalized units and deterministic totals; evidence-linked approval provenance; guarded atomic stock receiving with partial delivery handling and replay protection; no automated purchases.
5. **Lifecycle / Closeout (`RTV3-06` / V2.6):** Overdue, found, damage, repair/retire, and partial return reconciliation against the authoritative ledger; minimal factual confirmation; duplicate recovery prevention; no invented physical status.
6. **Prevention (`RTV3-07` / V2.7):** Historical signal aggregation off hot transaction paths; simple rules/statistics backtested against held-out data; noise budget and advisory-only access; core workflows unaffected when disabled.
7. **Succession (`RTV3-08` / V2.8):** Bounded role-filtered read projections; source-linked turnover and SOPs; explicit open responsibility transfer without rewriting historical actors; privacy-filtered export.

## 3. Cross-Cutting Acceptance & First Actionable Packet

- Every milestone requires mobile (320–430 px) and desktop (768–1440 px) normal/exception/weak-network verification, keyboard/focus/200% text accessibility (`#88`), bounded queries at current and ~10× synthetic scale (`#92`), migration/rollback rehearsal (`#99`), privacy scan, and AI-off parity (`#102`).
- **Next eligible packet (when V3 work is admitted):** `RTV3-01-F1/PREP` (`docs/evidence/RTV3-01-F1.md`) under `00_COORDINATOR_CARD.md`, followed by owner acceptance of `07_PRODUCT_DIRECTION_AMENDMENT_DRAFT.md` before `RTV3-02+`. No V3 implementation or version bump is authorized by this reconciliation.
