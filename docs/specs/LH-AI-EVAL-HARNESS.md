# LH-AI-EVAL-HARNESS — Synthetic English/Taglish AI Evaluation & Adversarial Security Suite (Issue #102)
Status: accepted
Owner and approval reference: Earl, 2026-12-09: implement all remaining evaluation and hardening tracks ("all of it") per `docs/specs/proposed/LH-AI-ASSIST-CONTRACT.md`.
Baseline commit and target: invicta-ctrl/logistics-hub main `468c41e` (`V1.16.19`); isolated slice `slice/lh-ai-eval-harness`.
Owner PLAN.md reference (or accepted continuation): Continuation of `docs/specs/proposed/LH-AI-ASSIST-CONTRACT.md` and Issue #102.
Requirements grilling and planning evidence, resolved decisions and remaining blockers: `src/ambient-assist.ts`, `src/ai-roles.ts`, and `src/ai-review.ts` already enforce Neuron budgets, 10 s timeouts, circuit breakers, and `REVIEW_ONLY` gating, but lacked an automated English/Taglish deterministic-vs-AI evaluation harness and adversarial prompt-injection / cross-role / PII-isolation test suite.
Objective and user problem: Provide a zero-network, zero-PII synthetic English/Taglish evaluation harness and adversarial security test suite verifying kill criteria, prompt-injection rejection, cross-role denial, and AI-off parity.
Scope and exclusions: `scripts/ai-eval-harness.mjs`, `tests/ai-assist-adversarial.test.ts`, and supporting docs. Excludes live Workers AI provider calls, new AI roles, or runtime `src/` edits.
Authority / dependencies / writer paths: Owner-authorized Antigravity execution on `D:/Documents/Projects/Logistics Hub`; `AGENTS.md`, `QUALITY.md`, `src/ambient-assist.ts`, `src/ai-roles.ts`, `src/ai-review.ts`, `src/role-evaluation.ts`.
Behavior, edge cases and invariants: `SYNTHETIC_EN_TAGLISH_CASES` (>= 45 English, Taglish, ambiguous, and absent cases) and `evaluateDeterministicVsAssisted` enforce `>= 95%` precision, `>= 30` support, `fixes > breaks`, and `<= 5%` unsupported-claim kill criteria; `tests/ai-assist-adversarial.test.ts` proves all `ADVERSARIAL_INPUTS` return `null`/abstain with zero D1 mutations, zero PII/raw-input logging, HTTP `401`/`403` cross-role denial, Neuron band & breaker enforcement, and full AI-off parity.
Visual baseline if applicable: Non-UI evaluation and adversarial test harness; no visual changes.
Acceptance criteria (observable): All tests in `tests/ai-assist-adversarial.test.ts`, `tests/ambient-assist.test.ts`, `tests/ai-roles.test.ts`, and `tests/role-evaluation.test.ts` pass offline with zero live AI calls.
Local preview command/route and isolated resources (or justified non-applicability): Isolated Vitest + in-memory SQLite D1 tests only; no live AI provider or production resources used.
Verification (commands, regression, negative tests, visual evidence, runtime): `npx vitest run tests/ai-assist-adversarial.test.ts tests/ambient-assist.test.ts tests/ai-roles.test.ts tests/role-evaluation.test.ts`, `npm run lint`, `npm run verify:privacy`, `node scripts/check-governance.mjs`, `node scripts/check-docs.mjs`, `node scripts/check-release-metadata.mjs`, and hosted CI.
Release/data impact and rollback: Non-runtime test and harness tooling only; zero D1/R2/Worker/version impact.
Stop: Stop after local and hosted CI verification, squash-merge PR to `main`, sync `main`, and record code receipt on Issue #102.
Results: Local verification in progress on `slice/lh-ai-eval-harness`.
