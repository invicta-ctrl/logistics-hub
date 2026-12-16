# RTV3-01-F7 — Ambient Assist Platform Hardening (`F7a` / `F7b`)

- **Boundary:** `src/ambient-assist.ts` (vision `PHOTO_NAME`, `PHOTO_RECHECK`) + `src/ai-roles.ts` (`TEXT_NORMALIZE`, `CANDIDATE_ARBITRATE`, `RARE_SECOND_OPINION`, all `REVIEW_ONLY`).
- **Models & Limits:** `PHOTO_MODEL = "@cf/google/gemma-4-26b-a4b-it"`, `CALL_TIMEOUT_MS = 10_000`, `BREAKER_FAILURES = 3`, `BREAKER_MS = 600_000`, `WAITING_PER_SYNC = 2`, `BANDS = { conserve: 6500, reserve: 8000, critical: 9000, stop: 9500 }`.
- **Privacy Allowlist:** Only catalogue 320px JPEG thumbnails (`<= 400_000` bytes) reach `PHOTO_MODEL`; never evidence, IDs, directory, or Self-Service media. `PEOPLE` and `COMMANDLIKE` regexes drop person/instruction outputs; `secondOpinionTask` restricts input to `FACT_CODES`; logs emit aggregate JSON only (`{ assist, model, outcome, reason?, ms, neurons }`).
- **F7a vs F7b (`R-035`):** `F7a` (registry, router, schema validation, privacy, breaker, fallback tests) is complete; `F7b` (re-deriving `BANDS` from live provider Neuron telemetry) follows `F5` production measurement.
