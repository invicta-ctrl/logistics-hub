import { readFileSync, existsSync, mkdirSync, mkdtempSync, openSync, fstatSync, closeSync, constants, writeFileSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve('.');
const args = process.argv.slice(2);
const readFlag = (flag) => {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  if (index + 1 >= args.length || args[index + 1].startsWith('--')) throw Error(`Missing value for ${flag}`);
  return args[index + 1];
};
const onlyArg = readFlag('--only');
const evidenceDirArg = readFlag('--evidence-dir');
const finalizeArg = readFlag('--finalize');
if (onlyArg && finalizeArg) throw Error('Cannot combine --only and --finalize');
const positionalAppRoot = !onlyArg && !finalizeArg && args[0] && !args[0].startsWith('--') ? args[0] : null;

const governance = spawnSync(process.execPath, [resolve(root, 'scripts/check-governance.mjs'), root], { stdio: 'inherit' });
let config;
try { config = JSON.parse(readFileSync(resolve(root, 'governance.json'), 'utf8')); } catch {}
const cwd = resolve(root, governance.status === 0 ? config.appRoot : '.');
const reports = { test: 'unit.json', 'test:e2e': 'e2e.json', 'test:a11y': 'a11y.json', 'test:visual': 'visual.json', 'test:security': 'security.json', 'test:license': 'license.json', 'test:perf': 'perf.json' };
const required = ['lint', 'typecheck', 'test', 'build', 'test:e2e', 'test:a11y', 'test:visual', 'test:security', 'test:license', 'test:perf'];
const allOrderedChecks = ['governance', 'dependency-audit', ...required];
const allowedOnly = new Set(['dependency-audit', ...required]);

function readJsonSafe(filePath) {
  // Validate and read the same open file, not two independent pathname lookups.
  const fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!fstatSync(fd).isFile()) throw Error('Not a regular file');
    const data = JSON.parse(readFileSync(fd, 'utf8'));
    if (!data || typeof data !== 'object' || Object.keys(data).length === 0) throw Error('Empty report');
    return data;
  } finally { closeSync(fd); }
}

mkdirSync(resolve(root, 'quality/runs'), { recursive: true });
const evidenceDir = evidenceDirArg ? resolve(root, evidenceDirArg) : mkdtempSync(resolve(root, 'quality/runs/check-'));
mkdirSync(evidenceDir, { recursive: true });
const environment = { ...process.env, KAWING_EVIDENCE_DIR: evidenceDir };
const report = { commit: process.env.GITHUB_SHA || null, createdAt: new Date().toISOString(), checks: [] };
const record = (name, status, durationMs, detail) => report.checks.push({ name, status, durationMs, detail });

let pkg, pm;
record('governance', governance.status === 0 ? 'pass' : 'fail', 0, 'Required governance preflight');
try {
  if (governance.status !== 0) throw Error('Governance preflight failed');
  if (positionalAppRoot && resolve(root, positionalAppRoot) !== cwd) throw Error('Requested app root does not match governance.json');
  const expectedNode = readFileSync(resolve(cwd, '.node-version'), 'utf8').trim().replace(/^v/, '');
  if (process.versions.node !== expectedNode) throw Error('Node version mismatch: expected ' + expectedNode + ' got ' + process.versions.node);
  pkg = JSON.parse(readFileSync(resolve(cwd, 'package.json'), 'utf8'));
  const npm = existsSync(resolve(cwd, 'package-lock.json')), pnpm = existsSync(resolve(cwd, 'pnpm-lock.yaml'));
  if (npm === pnpm) throw Error('Exactly one npm or pnpm lockfile required');
  pm = pnpm ? 'pnpm' : 'npm';
  if (pnpm && !/^pnpm@\d+\.\d+\.\d+/.test(pkg.packageManager || '')) throw Error('Pin pnpm in packageManager');
} catch (error) { record('configuration', 'fail', 0, error.message); }

function execute(name, runArgs) {
  const start = Date.now();
  // Windows package managers are .cmd shims; invoke only the fixed command/argument allowlist.
  const result = process.platform === 'win32'
    ? spawnSync(resolve(process.env.SystemRoot || 'C:\\Windows', 'System32/cmd.exe'), ['/d', '/s', '/c', [pm + '.cmd', ...runArgs].join(' ')], { cwd, env: environment, stdio: 'inherit' })
    : spawnSync(pm, runArgs, { cwd, env: environment, stdio: 'inherit' });
  record(name, result.status === 0 ? 'pass' : 'fail', Date.now() - start, result.error?.message || (result.signal ? 'signal ' + result.signal : 'exit ' + result.status));
}

function runChecks(selected) {
  for (const name of selected) {
    if (name === 'dependency-audit') {
      execute('dependency-audit', ['audit', '--audit-level=high']);
      continue;
    }
    if (typeof pkg.scripts?.[name] !== 'string' || !pkg.scripts[name].trim()) { record(name, 'fail', 0, 'Missing required script'); continue; }
    if (report.checks.find((c) => c.name === 'build')?.status === 'fail' && name.startsWith('test:') && !['test:license', 'test:security'].includes(name)) { record(name, 'blocked', 0, 'Build failed'); continue; }
    if (/^\s*(?:true|echo(?:\s+.*)?|exit\s+0|node\s+-e\s+["']?process\.exit\(0\)["']?)\s*$/i.test(pkg.scripts[name])) { record(name, 'fail', 0, 'Trivial no-op script'); continue; }
    execute(name, ['run', name]);
    if (reports[name] && report.checks.at(-1).status === 'pass') {
      try {
        const evidence = readJsonSafe(resolve(evidenceDir, reports[name]));
        if (name === 'test:perf' && (!Array.isArray(evidence.results) || evidence.results.length === 0 || !evidence.results.every((r) => r && r.exitCode === 0 && r.report && typeof r.report === 'object'))) {
          throw Error('Incomplete performance suite results');
        }
      } catch (error) {
        report.checks.at(-1).status = 'fail';
        report.checks.at(-1).detail = 'Missing or invalid evidence ' + reports[name] + ': ' + error.message;
      }
    }
  }
}

function finalizeCollected(collectedRoot) {
  const collected = resolve(root, collectedRoot);
  const partialGroups = [
    { dir: 'readiness-evidence-preflight', checks: ['governance', 'dependency-audit', 'lint', 'typecheck', 'build', 'test:license'], evidence: ['license.json'] },
    { dir: 'readiness-evidence-unit-security-perf', checks: ['test', 'test:security', 'test:perf'], evidence: ['unit.json', 'security.json', 'perf.json'] },
    { dir: 'readiness-evidence-a11y-visual', checks: ['test:a11y', 'test:visual'], evidence: ['a11y.json', 'visual.json'] }
  ];
  const collectedMap = new Map();
  for (const group of partialGroups) {
    let partial = null;
    try {
      partial = readJsonSafe(resolve(collected, group.dir, 'partial-report.json'));
    } catch (error) {
      for (const name of group.checks) {
        if (name !== 'governance') collectedMap.set(name, { name, status: 'fail', durationMs: 0, detail: `Missing or invalid ${group.dir}/partial-report.json: ${error.message}` });
      }
      continue;
    }
    const list = Array.isArray(partial.checks) ? partial.checks : [];
    for (const name of group.checks) {
      const entry = list.find((c) => c && c.name === name);
      if (!entry) {
        if (name !== 'governance') collectedMap.set(name, { name, status: 'fail', durationMs: 0, detail: `Missing check ${name} in ${group.dir}/partial-report.json` });
        continue;
      }
      if (name === 'governance') {
        if (entry.status !== 'pass') collectedMap.set('governance', { ...entry, status: 'fail' });
        continue;
      }
      if (reports[name] && entry.status === 'pass') {
        try {
          const evidence = readJsonSafe(resolve(collected, group.dir, reports[name]));
          if (name === 'test:perf' && (!Array.isArray(evidence.results) || evidence.results.length === 0 || !evidence.results.every((r) => r && r.exitCode === 0 && r.report && typeof r.report === 'object'))) {
            throw Error('Incomplete performance suite results');
          }
        } catch (error) {
          collectedMap.set(name, { ...entry, status: 'fail', detail: `Missing or invalid evidence ${group.dir}/${reports[name]}: ${error.message}` });
          continue;
        }
      }
      collectedMap.set(name, entry);
    }
  }

  const shardSpecs = [
    { dir: 'readiness-evidence-browser-e2e-1', file: 'browser-e2e.json' },
    { dir: 'readiness-evidence-browser-e2e-2', file: 'browser-e2e.json' },
    { dir: 'readiness-evidence-worker-e2e-1', file: 'worker-e2e.json' },
    { dir: 'readiness-evidence-worker-e2e-2', file: 'worker-e2e.json' },
    { dir: 'readiness-evidence-worker-e2e-3', file: 'worker-e2e.json' }
  ];
  const shardResults = [];
  const shardFailures = [];
  for (const spec of shardSpecs) {
    try {
      const data = readJsonSafe(resolve(collected, spec.dir, spec.file));
      if (!Array.isArray(data.results) || data.results.length === 0 || !data.results.every((r) => r && r.exitCode === 0 && r.report && typeof r.report === 'object')) {
        shardFailures.push(`${spec.dir}/${spec.file}: failed or incomplete shard result`);
      } else {
        shardResults.push(...data.results);
      }
    } catch (error) {
      shardFailures.push(`${spec.dir}/${spec.file}: ${error.message}`);
    }
  }
  if (shardFailures.length === 0) {
    writeFileSync(resolve(collected, 'e2e.json'), JSON.stringify({ results: shardResults }, null, 2) + '\n');
    collectedMap.set('test:e2e', { name: 'test:e2e', status: 'pass', durationMs: 0, detail: `Validated ${shardSpecs.length} E2E shards` });
  } else {
    collectedMap.set('test:e2e', { name: 'test:e2e', status: 'fail', durationMs: 0, detail: shardFailures.join('; ') });
  }

  const govEntry = collectedMap.get('governance') || report.checks.find((c) => c.name === 'governance');
  const finalChecks = [govEntry];
  for (const name of allOrderedChecks.slice(1)) {
    finalChecks.push(collectedMap.get(name) || { name, status: 'fail', durationMs: 0, detail: 'Missing collected check result' });
  }
  const configFail = report.checks.find((c) => c.name === 'configuration');
  if (configFail) finalChecks.push(configFail);
  report.checks = finalChecks;
}

if (onlyArg) {
  const selected = onlyArg.split(',').map((s) => s.trim()).filter(Boolean);
  const invalid = selected.filter((name) => !allowedOnly.has(name));
  if (selected.length === 0 || invalid.length > 0) {
    record('configuration', 'fail', 0, `Invalid --only checks: ${invalid.join(', ') || 'empty'}`);
  }
  if (pm && report.checks.every((c) => c.status === 'pass')) {
    runChecks(selected);
  } else {
    for (const name of selected) record(name, 'blocked', 0, 'Invalid configuration');
  }
  writeFileSync(resolve(evidenceDir, 'partial-report.json'), JSON.stringify({ commit: report.commit, createdAt: report.createdAt, checks: report.checks }, null, 2) + '\n');
  process.exitCode = report.checks.every((c) => c.status === 'pass') ? 0 : 1;
} else if (finalizeArg) {
  if (pm && report.checks.every((c) => c.status === 'pass')) {
    finalizeCollected(finalizeArg);
  } else {
    for (const name of ['dependency-audit', ...required]) record(name, 'blocked', 0, 'Invalid configuration');
  }
  report.evidenceDirectory = finalizeArg.replaceAll('\\', '/');
  report.ready = allOrderedChecks.every((name) => report.checks.find((c) => c.name === name)?.status === 'pass') && report.checks.every((c) => c.status === 'pass');
  mkdirSync('quality', { recursive: true });
  writeFileSync('quality/release-report.json', JSON.stringify(report, null, 2) + '\n');
  const summary = ['## Release readiness: ' + (report.ready ? 'PASS' : 'FAIL'), 'Commit: ' + (report.commit || 'local (not attested)'), '| Check | Status | Duration (ms) |', '|---|---|---:|', ...report.checks.map((c) => '| ' + c.name + ' | ' + c.status + ' | ' + c.durationMs + ' |')].join('\n') + '\n';
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  process.exitCode = report.ready ? 0 : 1;
} else {
  if (pm && report.checks.every((c) => c.status === 'pass')) {
    runChecks(['dependency-audit', ...required]);
  } else {
    for (const name of ['dependency-audit', ...required]) record(name, 'blocked', 0, 'Invalid configuration');
  }
  report.evidenceDirectory = evidenceDir.slice(root.length + 1).replaceAll('\\', '/');
  report.ready = report.checks.every((c) => c.status === 'pass');
  mkdirSync('quality', { recursive: true });
  writeFileSync('quality/release-report.json', JSON.stringify(report, null, 2) + '\n');
  const summary = ['## Release readiness: ' + (report.ready ? 'PASS' : 'FAIL'), 'Commit: ' + (report.commit || 'local (not attested)'), '| Check | Status | Duration (ms) |', '|---|---|---:|', ...report.checks.map((c) => '| ' + c.name + ' | ' + c.status + ' | ' + c.durationMs + ' |')].join('\n') + '\n';
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  process.exitCode = report.ready ? 0 : 1;
}
