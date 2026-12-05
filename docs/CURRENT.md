# Current checkpoint — Logistics Hub
Status: active

Accepted specification: docs/specs/LH-MOBILE-EXPERIENCE.md
Idle reason: The approved product refresh is being qualified for PR #98.
Target root/repo, branch and baseline SHA: invicta-ctrl/logistics-hub, branch `slice/lh-mobile-landing`, PR #98. PR #97 merged at `4cb36979fc2edfd88a51ab3a36907de1857c12db`. Its live verification is linked from [PR #97](https://github.com/invicta-ctrl/logistics-hub/pull/97).
Working tree / active writers / owned paths: Owner-authorized Codex in the isolated Cloud checkout. Product paths are the landing, Lending Hub, staff Home and sign-in, offline startup, targeted tests, and linked quality evidence.
PLAN.md / accepted scope and grilling evidence: Reuse the current architecture and branding. The audit isolated public startup, catalog query cost, and mobile reading order. Earl approved the mobile-first and icon-led direction and integration order.
Local preview command, URL, owned process and verified state (or reason unavailable/inapplicable): A private Cloud preview on port 3000 serves the Vite build through Wrangler with isolated local D1 demo state. Staff sign-in uses a preview account. Hosted tests start their own servers.
Current objective and exclusions: Verify and integrate the refreshed app in PR #98 after the governance adoption. Preserve public assets, route and permission behavior, and inventory ledger integrity.
Visual baseline if applicable: The project retains the current maroon-and-gold identity and LH-UI-88 design references. Linux snapshots cover the refreshed landing at 390, 768 and 1440 px. The Windows snapshots still show the previous landing.
Acceptance and verification: Local pinned build, Linux visual suite with snapshots fixed, 320 to 1440 px viewport checks, 29 browser accessibility and 15 real Worker axe checks, targeted browser and Worker journey evidence, and ledger parity measurements. Readiness and protected checks must pass for the rebased candidate.
Results / evidence / unrun checks: Cold public loads deferred 26 offline-shell requests in Chromium. At 500 and 5,000 fixture items the public catalog kept its result and used the existing movement index. Main-only deployment trigger and rollback reference must be checked before integration. See the PR for exact checks and review receipts.
Next exact action and stop condition: Verify the candidate's required checks and independent review, check rollback identity, integrate through GitHub, and verify the live asset identity before closing and pruning branch refs.
Release status: V1.16.18 revision candidate, pending qualification and deployment. The current displayed release metadata stays in place pending product verification. See [V1.16.18 release record](road-to-v2/releases/v1.16.18.md).

- Reviewed unchanged: TECHNICAL-OVERVIEW.md — changes reuse the existing Vite, TypeScript, Worker, D1, R2 and PWA stack.
- Reviewed unchanged: QUALITY.md — this change uses the existing GitHub readiness, privacy, visual and workflow checks.
