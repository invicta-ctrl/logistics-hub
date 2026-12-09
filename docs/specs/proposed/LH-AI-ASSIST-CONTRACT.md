# LH-AI-ASSIST-CONTRACT — Bounded Contextual AI Assistance, Evaluation, and Privacy Contract (Issue #102)

- **Status:** Proposed research & pilot contract (no new AI provider activation or runtime implementation authorized)
- **Baseline:** `e1e3e2f3ccf3af8da5b98b9509594749c1d27add` (`V1.16.19`)
- **Existing implementation audited:** `src/ambient-assist.ts`, `src/ai-review.ts`, `src/item-cutout.ts`

## 1. Gap Analysis Against Existing V1.16 Ambient Assist

`src/ambient-assist.ts` already enforces key safety boundaries:
- **Narrow task allowlist:** Only `PHOTO_NAME` (online cataloguing thumbnail) and `PHOTO_RECHECK` (post-sync duplicate check) invoke `env.AI` (`@cf/google/gemma-4-26b-a4b-it`). Category, unit, and lending rules remain 100% deterministic.
- **Strict input minimization:** Receives only the item's 320 px catalog thumbnail (`key(mediaId, "thumb")`) and a fixed instruction — never evidence photos, ID cards, student directory rows, or Self-Service borrower data.
- **Cost, timeout & breaker controls:** Daily UTC Neuron bands (`BANDS`: conserve `6,500`, reserve `8,000`, critical `9,000`, stop `9,500`), pre-call `PHOTO_RESERVE = 6`, `CALL_TIMEOUT_MS = 10_000`, `BREAKER_FAILURES = 3` (`BREAKER_MS = 10 min`), and owner toggle `SWITCH_KEY = "ambient_assist"`.
- **AI-off invariant:** Every workflow operates identically when AI is off, over budget, timed out, or unbound (`wrangler dev --local` / unit tests).

**Identified gaps for future V2/V3 contextual assists (e.g., request note drafting, deterministic promise explanations, quote OCR drafts):**
1. No generic server-side task broker exists beyond photo naming; future tasks need typed input/output schemas and explicit source-revision provenance.
2. No standardized English/Taglish synthetic evaluation suite compares AI drafts against deterministic baselines (precision/recall, unsupported claims, correction burden, latency, cost/task).
3. No automated adversarial suite tests prompt injection inside untrusted notes/OCR text or cross-role retrieval leakage.

## 2. Data Classification & Threat Matrix

| Data class | Examples | AI permitted? | Controls |
|---|---|---|---|
| **Public / catalog** | Item names, categories, units, 320 px catalog thumbnails | Yes (allowlisted tasks only) | Untrusted input framing; fixed prompt; schema-validated draft output |
| **Internal operational** | Non-personal stock thresholds, aggregate counts | Conditional (future accepted spec) | Role-filtered retrieval; source revision attached; no autonomous writes |
| **Restricted / PII** | Student IDs, borrower names, staff ID cards, loan/Self-Service evidence photos, credentials, secrets | **NEVER** | Denied at broker boundary; never sent to external/Workers AI; redacted from logs/telemetry |

| Threat | Mitigation | Verification |
|---|---|---|
| Prompt injection via borrower notes or OCR text | Treat all user/OCR text as untrusted data; strict JSON schema validation; model has zero tool/SQL/mutation access | Synthetic injection fixtures asserting zero privileged calls and safe fallback |
| Cross-role data leakage | Authorize session + per-source permissions before retrieval and again at ordinary domain endpoint on submit | Negative role tests (`PUBLIC`, `STAFF` vs `ADMIN`/`OWNER`) |
| Hallucinated quantities, IDs, or approvals | Unknown stays `null`/unknown; deterministic code computes all totals/units; UI marks output as editable draft | Ground-truth English/Taglish fixture suite comparing deterministic vs assisted fields |
| Budget exhaustion / latency spike | Pre-call Neuron/token reservation, hard daily/monthly cap, 10 s timeout, circuit breaker, manual fallback | Budget-cap & timeout unit tests; AI-off parity across all core workflows |

## 3. Candidate Pilot & Kill Criteria (Gated on Separate Acceptance)

- **Architecture:** Reuse existing Worker session/role checks + deterministic endpoints; defer Vectorize, AI Search, Queues, Workflows, and Agents SDK until measured need.
- **UX rule:** Inline draft trigger beside relevant form (never a generic chatbot); side-by-side editable fields; explicit unknown/ambiguous flags; manual entry equally fast.
- **Kill criteria:** Disable pilot immediately via `SWITCH_KEY` / per-task flag if deterministic baseline matches or exceeds assisted accuracy, unsupported-claim rate exceeds threshold, any unauthorized field enters a prompt/log, or Neuron/cost ceiling is hit.
- **Offline verification harness:** `scripts/ai-eval-harness.mjs` and `tests/ai-assist-adversarial.test.ts` (`docs/specs/LH-AI-EVAL-HARNESS.md`) exercise synthetic English/Taglish evaluation, prompt-injection/schema-poisoning rejection, PII log exclusion, cross-role denial, Neuron caps, breaker trips, and AI-off parity with zero live provider calls.

## 4. Synthetic Deterministic Baseline Results (`V1.16.23` Harness Run)

Measured offline via `evaluateDeterministicVsAssisted` (`scripts/ai-eval-harness.mjs`) on the 46 synthetic English/Taglish/ambiguous/absent cases (`13` catalog items; zero live AI calls):

| Mode | Answered / 46 | Right | Precision | Taglish Right / 24 | Unsupported Claims | Correction Burden | Latency p50 / p95 | Cost / Task |
|---|---|---|---|---|---|---|---|---|
| **Deterministic (`trigramSimilarity`)** | `26` | `26` | `100.0%` | `12` | `0` (`0.0%`) | `0.0%` | `0.0899 ms` / `0.1898 ms` | `0` Neurons |
| **Assisted (`ambient-assist.ts` modeled ref)** | — | — | Gate: `>= 95.0%` (`support >= 30`) | Must beat `12/24` (`fixes > breaks`) | Gate: `<= 5.0%` | — | Local harness ref (`0.0876 ms` / `0.3325 ms`) | Modeled `0.65` Neurons/text call, `3.6` Neurons/photo call (`V1.15` live ref) |

**Result:** Deterministic baseline achieves `100.0%` precision on the `26` cases it answers (`0` unsupported claims, `0` Neurons) and abstains cleanly on `10/10` absent/ambiguous inputs, leaving `12/24` Taglish cases unanswered. Any future pilot AI adapter must exceed `26` answered (`>= 30` support), achieve `fixes > breaks` on Taglish cases, keep `precision >= 95%`, and keep `unsupportedClaimRate <= 5%` before owner pilot acceptance.
