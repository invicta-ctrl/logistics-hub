# Adopt the release gate
Use the repository's actual approved app root, package manager, exact Node version, and existing test tooling. Before any feature work, resolve governance.json and the required document markers; get owner approval for missing decisions.
## Required package scripts
- lint: ESLint (or the accepted equivalent) over application and test source.
- typecheck: TypeScript strict check, including generated framework types.
- test: unit/integration runner; native machine-readable results in unit.json.
- build: real production Worker/application or library/catalog build.
- test:e2e: Playwright or accepted browser runner, actual critical journeys; e2e.json.
- test:a11y: browser axe-core scans with zero unapproved violations; a11y.json.
- test:visual: Playwright screenshot regression against reviewed baselines; visual.json.
- test:security: relevant authorization, denial, tenant isolation, integrity, input and secret checks; security.json.
- test:license: exact dependency and asset license inventory, approved notices, fail on forbidden/unresolved use; license.json.
- test:perf: Lighthouse CI / accepted representative performance test; perf.json.
Every report is a nonempty JSON object/array from real tool execution, written to the absolute KAWING_EVIDENCE_DIR supplied by the runner. Use the runner's native JSON reporter or an adapter that serializes actual results; never hand-write a synthetic pass flag. Exit nonzero on failed assertions. Report actual cases, failures, measurements and coverage; preserve sanitized supporting artifacts in that directory. Playwright supports JSON reporter with PLAYWRIGHT_JSON_OUTPUT_FILE; configure separate suites/fixtures and use the corresponding report filename. For Lighthouse CI, configure actual approved URLs/start command, three representative runs, LCP <=2500 ms, CLS <=0.1, TBT <=200 ms; export measured and assertion results. These lab measurements are not field INP. Do not fabricate route names or test scripts. The shared library uses stories/consumer fixtures for browser and performance coverage.
Run node --test scripts/foundations.test.mjs to check the shared automation itself; its fixtures are synthetic, not product evidence. Run node scripts/check-governance.mjs, install locked dependencies, and node scripts/release-readiness.mjs locally from repository root. The hosted quality workflow runs the same gate. Review the results and report contents, not just existence or status.
Keep the existing GitHub `checks` rule on `main`. CI calls Kawing release readiness and the protected job requires both that result and the regression result from the same run. Verify code owner review and the actual GitHub rules. Confirm Cloudflare deploys the qualified main SHA through its single approved trigger, then verify deployment identity and smoke tests.

## Logistics Hub adoption
Existing real commands: typecheck, test, build, test:browser, test:browser:worker, verify:privacy, verify:migration and verify:restore. CI also runs database performance fixtures. New readiness gate requires real reports and additional lint, axe, reviewed visual, license and measured performance coverage. The adopted mappings use actual Vitest and Playwright native results, with separately selected axe and screenshot suites. Missing reviewed screenshot baselines or unverified asset/dependency licensing fail closed. New gates may reveal pre-existing failures; no automatic snapshot acceptance or exception is authorized. Existing CI, CodeQL and deploy workflows remain until a qualified approved consolidation. Node 22.23.4 pinned from successful CI job 131078297553; local Bridge Node 26.3.0 is not the pinned readiness runtime.

### Remediation status
Verification uses the Node version pinned in `.node-version`. PR #97 cleared the legacy test lint errors and the four high or critical dependency findings. `licenses/assets.json` records each public asset's hash and grant. The project owner approved the 13 previously unresolved assets on 2026-12-05. The strict Linux visual comparison uses captured baselines from the locked Chromium. See [CURRENT](../docs/CURRENT.md) for the active qualification status.

### Exact development-tool license review
Four reviewed packages (axe-core, @axe-core/playwright, minimatch and @isaacs/nonrecursive-glob-match) are permitted for development/CI tooling only with exact pinned version, license, dev-only lock flag and installed license notice. A change to scope or version requires re-review. The reviewed Sharp/libvips development packages are recorded below.

### Evidence reader security repair
PR #97 CodeQL alert 14 identified a pathname check/read race. The project-local readiness runner opens evidence once, validates the same descriptor with fstat, reads it and closes it in finally; no-follow and nonblocking flags are used where supported. Foundation tests exercise malformed JSON, directories, symlinks on supported platforms and valid reports. New readiness failures are not waived under the owner's latest direction. No master kit change in this slice.

### Optional emulator dependency review and visual comparison
Wrangler/Miniflare's 14 Sharp/libvips optional platform packages are reviewed for local development and CI. The exact npm tarball inventories match the lockfile integrity values. Installed package notices must remain present, and changes to integrity, scope, version or optional status fail qualification. Six isolated positive and negative cases passed. Sources include the upstream package notices, [Sharp installation](https://sharp.pixelplumbing.com/install/) and [LGPL-3.0](https://www.gnu.org/licenses/lgpl-3.0.html).

### Release metadata consistency
Run `node --test scripts/release-metadata.test.mjs` and `node scripts/check-release-metadata.mjs` from the root. Hosted readiness uses `--ci` to also validate the event range. Missing or inconsistent records, notes, source, or unchanged version on a runtime change block protected readiness. Keep the source commit reachable across merge and branch cleanup. Verify the live Administration panel after deployment; this gate is pre-deployment evidence only.
