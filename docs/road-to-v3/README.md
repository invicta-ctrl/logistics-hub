# Logistics Hub — Final Road to V3
## Product versions V2.0 → V2.1–V2.9 → V3.0 (RTV3 IDs remain internal aliases)

**Status:** existing accepted milestone map; reconciliation with owner-provided post-V2 roadmap and modernization required before execution
**Repository:** `invicta-ctrl/logistics-hub`  
**Roadmap type:** Post-V2 planning and execution baseline  
**AI baseline:** V2.0 already includes Ambient Assist. Road-to-V3 extends that platform instead of introducing AI for the first time.

## Naming rule — owner amended 2026-10-11

**Road to V3 means product V2.0 → V2.1–V2.9 → V3.0.** Internal milestone IDs `RTV3-01`–`RTV3-09` remain stable aliases for existing documentation, accepted specs, coordinator commands and release records.

| Product version | Internal milestone | Capability |
|---|---|---|
| **V2.1** | `RTV3-01` | Foundation & Operability |
| **V2.2** | `RTV3-02` | Event & Demand Orchestration |
| **V2.3** | `RTV3-03` | Resource Promise & Fulfillment |
| **V2.4** | `RTV3-04` | Mission Control & Human Operations |
| **V2.5** | `RTV3-05` | Procurement & Replenishment |
| **V2.6** | `RTV3-06` | Lifecycle, Recovery & Zero-Loss |
| **V2.7** | `RTV3-07` | Predictive & Preventive Operations |
| **V2.8** | `RTV3-08` | Operational Memory & Succession |
| **V2.9** | `RTV3-09` | Qualification / Release Candidate |
| **V3.0** | GA | General Availability |

**Pre-roadmap V1.16 owner-accepted direction (2026-10-11):** the owner requested a standalone Ambient Assist + Intelligent Core consolidation release after closing V1.15 and before V2.1. It does not renumber the completed historical V2.0 baseline or the accepted V2.1–V3.0 roadmap. Its detailed implementation authority was owner-accepted on 2026-10-11 at docs/specs/accepted/v1.16-ambient-intelligent-core.md. Acceptance does not mean the release has shipped.

V1.16 **owns first implementation** of a genuine product-version label and concise deployed changelog in the existing Administration → System > This version, preserving Build, Commit, Built and Migrations. **V2.1 / RTV3-01 F4 inherits and verifies** that functionality (including honest unknown/rollback behavior), adding its own operability work without a duplicate panel. Subsequent releases update verified deployed product identity. V3.1–V3.7 historical labels do not schedule releases beyond V3.0.

**Final V2 readiness gate:** V2 is genuinely complete and ready to proceed to the V3 roadmap only after V1.16's complete accepted scope and production behavior are verified by the agents, final owner acceptance is obtained, and the promoted deployed artifact's Administration version/changelog and release record are verified. Missing production test access or provider-administration proof leaves V1.16 OPEN. Historical V2.0 evidence remains unchanged.

**No incomplete release doctrine:** all working checkpoints are committed/pushed to the sole active slice branch; merge each independently complete, fully verified slice to updated main promptly, then prune and start the next slice from main. Do not label incomplete or future work as released.

## How to use this package

### Short commands — Claude Desktop

When Earl says `start RTV` or `continue RTV` (including `RTV3-XX`), **Claude uses** `00_COORDINATOR_CARD.md` → **Owner command entry point** after checking `AGENTS.md` and actual repository state. The command is not a blanket authorization to implement without an accepted spec or to preempt another active writer. Missing specs go to owner acceptance first; already completed work must not be rerun.

Every RTV3 release includes the **code-quality, architecture, security, performance and modularization work required for that release**. The acceptance template and release record must prove these items shipped with the corresponding functionality (Engineering Constitution §2A). RTV3-09 validates integration, rather than rescuing unfinished engineering work.


Do **not** load the entire package into every agent.

The coordinator starts with:

1. `00_COORDINATOR_CARD.md`
2. `01_ENGINEERING_CONSTITUTION.md`
3. the active release card under `releases/`
4. the accepted repository specification/amendment for that milestone
5. current repository continuity files

Specialist threads receive only the active task packet, relevant release card, relevant contracts, and necessary neighboring code.

### Package map

- `00_COORDINATOR_CARD.md` — milestone dispatch subordinate to AGENTS.md.
- `01_ENGINEERING_CONSTITUTION.md` — cross-release invariants and anti-patterns.
- `02_AMBIENT_AI_BASELINE.md` — inherited V2 AI architecture and Road-to-V3 extension rules.
- `03_V2_HANDOFF_AND_RTV3_01_FOUNDATION.md` — satisfiable handoff gate and RTV3-01 DoD.
- `04_SHARED_CONTEXT_AND_CODEX_CONTINUITY.md` — current checkpoint routing; previous agent transfer protocol historical.
- `05_CLAUDE_MODEL_AND_EFFORT_POLICY.md` — historical model policy superseded by .claude/README.md and AGENTS.md.
- `06_ROAD_TO_V3_RELEASE_MAP.md` — compact program map.
- `07_PRODUCT_DIRECTION_AMENDMENT_DRAFT.md` — pre-drafted owner decision required before RTV3-02.
- `08_RECONCILIATION_REGISTER.md` — live review-findings tracker and old↔new identifier mapping.
- `10_ADAPTIVE_OPERATIONS_UI_DIRECTION.md` — cross-release Adaptive Operations UI direction (direction only, not accepted scope; from issue #35).
- `11_RELEASE_MAP_RECONCILIATION_AND_ACCEPTANCE.md` — Issue #101 release map reconciliation (`V2.1`–`V2.9` / `RTV3-01`–`RTV3-09`) and standalone workflow acceptance criteria.
- Accepted foundation spec: [`docs/specs/RTV3-01.md`](../specs/RTV3-01.md) (`F1`–`F8` packet plan, `F4` request-correlation code, and `F1`/`F5` evidence).
- `releases/` — one card per Road-to-V3 milestone.
- `templates/` — accepted-spec, task-packet, handoff, release-record templates.
- `decisions/` — owner decisions that need explicit acceptance.

## Authority rule

During implementation, repository authority wins over this planning package:

```text
current explicit owner instruction
↓
accepted spec / accepted amendment
↓
AGENTS.md / CLAUDE.md / repository policy
↓
docs/CURRENT.md and release records
↓
this Road-to-V3 package
↓
historical planning documents
```

If reality differs from the roadmap, reconcile; do not guess.

Current modernization authority: [PLAN.md](../../PLAN.md), [AGENTS.md](../../AGENTS.md), [CURRENT.md](../CURRENT.md). Codex remains inactive unless expressly assigned. Do not infer V2 closure or change release numbering; reconcile the separately supplied V3.1–V3.7 plan before the next product milestone.
