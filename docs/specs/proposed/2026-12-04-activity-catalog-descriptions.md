# Activity description defect — 2026-12-04

Status: local repair verified. Release qualification and publication are pending.
Owner request: fix Activity rows that say only "Change by Department of Logistics." Accepted behavior: Part 5 Activity + Accountability (`../accepted/2026-09-30-part-05-activity-accountability-plan.md`) requires who did what and to which item, without disclosing raw audit JSON. Existing single worktree `public-lending-recovery`, branch `slice/lh-public-lending-recovery`, initial HEAD `f39b40e67eb3bd2a2f1c90c726c317f5b3fb900d`. Prior staged Staff Home work and design-elevation brief preserved. Local agent lock was unclaimed; do not infer roster admission from that fact. Reconcile writer ownership before continuing. No second checkout needed.

## Cause and completed repair
`src/activity-workspace.ts` renders the Worker-provided `entry.summary`. `src/activity.ts` builds it in `toEvent`; missing action descriptions and titles produced the generic fallback. Actual recorded action in the owner's screenshot is not verified from production data. Source inspection found the seven missing catalog actions listed below. `src/activity.ts` now describes them explicitly from existing stored action and allowlisted fixed decision/outcome values. Known item names are included where already available; unknown legacy action codes are identified honestly as unrecognized rather than fabricated. No audit writes, migration, raw detail exposure, schema or permission changes. Historical records are read as stored.

## Registry repair
Astral Bridge rejected the initial edit under its secret-content guard. The owner assigned the bounded repair to the local Codex writer, who added the existing event types to `ACTIVITY_TYPES.CATALOG` in `src/catalog-policy.ts`:

```ts
AI_REVIEW_OFFERED: "Catalog suggestion requested",
AI_REVIEW_RESOLVED: "Catalog suggestion checked",
AI_REVIEW_FEEDBACK: "Catalog suggestion feedback",
AI_KNOWLEDGE_DECIDED: "Catalog knowledge decision",
ITEM_CUTOUT_ADDED: "Photo background removed",
ITEM_CUTOUT_REMOVED: "Background-removed photo removed",
POSSIBLE_DUPLICATE_KEPT: "Separate item kept",
```

The existing title mapping, filters and API validation use this registry. The audited event producers for these entries are `ai-review.ts`, `item-cutout.ts` and `ambient-assist.ts`. The read model uses fixed labels and decisions and retains bounded pagination and role gates.

## Evidence and acceptance
- Before registry repair, `npm test -- tests/activity-catalog-descriptions.test.ts tests/activity.test.ts` passed 28 of 29 tests. The type-filter regression failed on the missing label.
- After registry repair, both files passed all 29 tests, including historical descriptions, the type filter and CSV privacy.
- `npm run build` passed, including typecheck. `npm run test:browser -- app.spec.ts -g 'activity:' --workers=2` passed all five tests. The privacy scan of the Activity candidate passed.
- The local Activity route rendered all seven descriptions from synthetic audit rows at 1440×900 and 390×844. The catalog suggestion feedback filter returned its one matching row at both widths.
- Suggested changelog entry for the steward: “Activity and CSV show specific descriptions for catalog suggestions, photo background edits, and decisions to keep possible duplicates separate. The Activity type filter can select these events.”
- Next action: qualify this Activity checkpoint through the release process before publication. The owner’s original production event remains unverified.
