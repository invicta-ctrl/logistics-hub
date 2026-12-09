#!/usr/bin/env node
// Automatic D1 migrations (LH-AUTO-MIGRATE), run by the `migrate` job of .github/workflows/deploy.yml after a commit on main has
// passed CI and its exact-source CodeQL, and before that commit is deployed.
//
//   node scripts/ops/auto-migrate.mjs --release-dir <checkout> --wrangler <wrangler.js> --sha <commit> --out <dir>
//
// Nothing pending: one read-only question, nothing written. Something pending: only after the target is proven to be this
// project's own database, the pending files are in order and within remote D1 limits, an encrypted backup of the whole database
// exists and a Time Travel bookmark is recorded; afterwards d1_migrations must list exactly the old list plus the pending files.
// Any doubt stops the run (fail closed) and the deploy that follows does not happen. Raw wrangler output never leaves this
// process: the public run log shows only the curated report.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { appliedMigrations, pendingMigrations, treeMigrations } from "./deploy-gate.mjs";
import { QUERIES, Stop, backupKeyInfo, parseJsonc, sealBackup, wranglerExec } from "./production-release.mjs";

export const EXPECTED_TARGET = Object.freeze({
  worker: "logistics-hub",
  binding: "DB",
  databaseName: "logistics-hub",
  databaseId: "3ffd8edf-a176-4f63-8b7c-5215d11c98d8",
  migrationsDir: "migrations"
});
export const FORBIDDEN_TARGETS = Object.freeze(["hau-usc-logistics-production", "hau-usc-logistics-staging"]);
const BOOKMARK = /[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{16,64}/i;
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** wrangler.jsonc must bind exactly this project's one D1 database and name none of the retired resources. */
export function validateTargetConfig(rawWranglerText) {
  let config;
  try { config = parseJsonc(String(rawWranglerText)); } catch { throw new Stop("PRECHECK", "BAD_CONFIG", "wrangler.jsonc could not be read."); }
  // Every key and value of the parsed config, not its comments: the real file carries a comment that warns against the old resources.
  const configJson = JSON.stringify(config);
  for (const name of FORBIDDEN_TARGETS) {
    if (configJson.includes(name)) throw new Stop("PRECHECK", "WRONG_RESOURCE", `wrangler.jsonc configures ${name}, which no migration may touch.`);
  }
  if (config.name !== EXPECTED_TARGET.worker) throw new Stop("PRECHECK", "WRONG_RESOURCE", `The Worker is "${config.name}", not "${EXPECTED_TARGET.worker}".`);
  const bound = config.d1_databases ?? [];
  const exact = Array.isArray(bound) && bound.length === 1
    && same(Object.keys(bound[0]).sort(), ["binding", "database_id", "database_name", "migrations_dir"])
    && bound[0].binding === EXPECTED_TARGET.binding && bound[0].database_name === EXPECTED_TARGET.databaseName
    && bound[0].database_id === EXPECTED_TARGET.databaseId && bound[0].migrations_dir === EXPECTED_TARGET.migrationsDir;
  if (!exact) throw new Stop("PRECHECK", "WRONG_RESOURCE", "The D1 binding in wrangler.jsonc is not exactly this project's database (binding, name, id and migrations_dir, and no other keys).");
  return { ...EXPECTED_TARGET };
}

/** What is pending, proven safe to apply: after everything applied, within remote D1 limits, free of explicit transactions. */
export function validatePendingMigrations(releaseDir, tree, applied) {
  const pending = pendingMigrations(tree, applied);
  const hashes = {};
  const latest = applied.at(-1);
  for (const name of pending) {
    if (latest && name < latest) throw new Stop("PRECHECK", "OUT_OF_ORDER", `${name} sorts before ${latest}, which production already applied. It is not applied automatically.`);
    const bytes = fs.readFileSync(path.join(releaseDir, "migrations", name));
    if (bytes.length >= 100_000) throw new Stop("PRECHECK", "MIGRATION_TOO_LARGE", `${name} is over remote D1's 100 KB query limit.`);
    const text = bytes.toString("utf8");
    if (/^\s*(BEGIN(\s+TRANSACTION)?|COMMIT|SAVEPOINT)\s*;/im.test(text)) throw new Stop("PRECHECK", "EXPLICIT_TRANSACTION", `${name} uses an explicit transaction, which remote D1 rejects.`);
    for (const forbidden of FORBIDDEN_TARGETS) if (text.includes(forbidden)) throw new Stop("PRECHECK", "WRONG_RESOURCE", `${name} names ${forbidden}.`);
    hashes[name] = sha256(bytes);
  }
  return { pending, hashes };
}

/** wrangler runs only here: a fresh directory with a config written from the constants and a copy of the migration files. */
export function buildIsolatedWorkdir({ releaseDir, target = EXPECTED_TARGET, base = os.tmpdir() }) {
  const dir = fs.mkdtempSync(path.join(base, "lh-auto-migrate-"));
  fs.writeFileSync(path.join(dir, "wrangler.jsonc"), `${JSON.stringify({ name: target.worker, d1_databases: [{ binding: target.binding, database_name: target.databaseName, database_id: target.databaseId, migrations_dir: "migrations" }] }, null, 2)}\n`);
  fs.mkdirSync(path.join(dir, "migrations"));
  fs.mkdirSync(path.join(dir, ".home"));
  for (const name of fs.readdirSync(path.join(releaseDir, "migrations")).filter((entry) => /^\d{4}_[a-z0-9_]+\.sql$/.test(entry))) {
    fs.copyFileSync(path.join(releaseDir, "migrations", name), path.join(dir, "migrations", name));
  }
  return dir;
}

/** Only Cloudflare's numeric error codes ever leave wrangler's output. */
export function extractCloudflareCodes(text) {
  return [...new Set(String(text ?? "").match(/\[code: \d+\]/g) ?? [])].sort();
}

function rowsOf(result, step) {
  if (result.status !== 0) throw new Stop(step, "D1_UNREACHABLE", `A read-only query against production D1 failed${extractCloudflareCodes(result.stderr).length ? ` (Cloudflare ${extractCloudflareCodes(result.stderr).join(" ")})` : ""}.`);
  let body;
  try { body = JSON.parse(result.stdout); } catch { body = null; }
  if (!Array.isArray(body) || body[0]?.success !== true || !Array.isArray(body[0].results)) throw new Stop(step, "UNEXPECTED_RESPONSE", "D1 answered a read in an unexpected shape.");
  return body[0].results;
}

/** Runs one automatic migration pass. Always returns a report; `report.result` is UP_TO_DATE, APPLIED or STOPPED. */
export async function runAutoMigrate({ releaseDir, sha, outDir, backupKey, exec, now = () => new Date() }) {
  const report = { sha, startedAt: now().toISOString(), result: "STOPPED", pending: [], changedProduction: false };
  let plainDir;
  try {
    const target = validateTargetConfig(fs.readFileSync(path.join(releaseDir, "wrangler.jsonc"), "utf8"));
    const read = (sql, step) => rowsOf(exec(["d1", "execute", target.binding, "--remote", "--json", "--command", sql]), step);
    const tree = treeMigrations(releaseDir);
    const applied = appliedMigrations(JSON.stringify([{ success: true, results: read(QUERIES.migrations, "PRECHECK") }]));
    if (!applied) throw new Stop("PRECHECK", "UNREADABLE_MIGRATIONS", "Production's applied migrations could not be read, so nothing was changed.");
    const { pending, hashes } = validatePendingMigrations(releaseDir, tree, applied);
    report.appliedBefore = applied.length;
    report.pending = pending;
    if (pending.length === 0) {
      report.result = "UP_TO_DATE";
      return report;
    }

    report.backupKey = backupKeyInfo(backupKey);
    const countsBefore = read(QUERIES.counts, "BASELINE")[0];
    if (!countsBefore) throw new Stop("BASELINE", "UNEXPECTED_RESPONSE", "The baseline counts could not be read.");

    plainDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-auto-migrate-plain-"));
    const plainFile = path.join(plainDir, "export.sql");
    const exported = exec(["d1", "export", target.binding, "--remote", "--output", plainFile]);
    if (exported.status !== 0 || !fs.existsSync(plainFile)) throw new Stop("BACKUP", "BACKUP_FAILED", "The D1 export failed. Nothing was changed.");
    const plain = fs.readFileSync(plainFile);
    const text = plain.toString("utf8");
    if (plain.length < 1024 || !/CREATE TABLE\s+["`]?items["`]?/i.test(text) || !/d1_migrations/.test(text)) throw new Stop("BACKUP", "BACKUP_INVALID", "The D1 export is too small or lacks the expected tables. Nothing was changed.");
    const sealed = sealBackup(plain, backupKey);
    fs.mkdirSync(path.join(outDir, "backup"), { recursive: true });
    const file = `auto-migrate-${String(sha).slice(0, 7)}-${now().toISOString().replace(/[:.]/g, "-")}.sql.enc`;
    fs.writeFileSync(path.join(outDir, "backup", file), sealed);
    fs.rmSync(plainDir, { recursive: true, force: true });
    plainDir = undefined;
    report.backup = { file, encryptedBytes: sealed.length, encryptedSha256: sha256(sealed), plaintextBytes: plain.length };

    const info = exec(["d1", "time-travel", "info", target.binding, "--json"]);
    const bookmark = info.status === 0 ? `${info.stdout}`.match(BOOKMARK)?.[0] : null;
    if (!bookmark) throw new Stop("BOOKMARK", "BOOKMARK_FAILED", "Could not record a D1 Time Travel bookmark. Nothing was changed.");
    report.rollback = { bookmark };

    report.changedProduction = true;
    const result = exec(["d1", "migrations", "apply", target.binding, "--remote"]);
    if (result.status !== 0) throw new Stop("APPLY_MIGRATIONS", "APPLY_FAILED", `Applying ${pending.join(", ")} failed and may have partly run${extractCloudflareCodes(result.stderr).length ? ` (Cloudflare ${extractCloudflareCodes(result.stderr).join(" ")})` : ""}. Check the schema before anything else; the rollback bookmark is in this report.`);
    const after = read(QUERIES.migrations, "APPLY_MIGRATIONS").map((row) => row.name);
    if (!pending.every((name) => after.includes(name))) throw new Stop("APPLY_MIGRATIONS", "APPLY_NOT_RECORDED", `wrangler reported success but ${pending.join(", ")} is not recorded as applied.`);
    if (!same(after, [...applied, ...pending])) throw new Stop("APPLY_MIGRATIONS", "MIGRATION_MISMATCH", "The applied migrations are not the old list plus exactly the pending files.");
    const countsAfter = read(QUERIES.counts, "RECONCILE")[0];
    report.appliedAfter = after.length;
    report.hashes = hashes;
    report.before = { counts: countsBefore };
    report.after = { counts: countsAfter };
    report.result = "APPLIED";
    return report;
  } catch (error) {
    const stop = error instanceof Stop ? error : new Stop("UNEXPECTED", "UNEXPECTED_ERROR", `Unexpected error: ${error?.message ?? error}`);
    report.stopped = { step: stop.step, code: stop.code, message: stop.message };
    return report;
  } finally {
    if (plainDir) fs.rmSync(plainDir, { recursive: true, force: true });
    report.finishedAt = now().toISOString();
  }
}

/** The public summary: statuses, names, counts and hashes only. */
export function formatAutoMigrateMarkdown(report) {
  const lines = ["# Automatic D1 migration", "", `- Result: **${report.result}**`, `- Commit: \`${report.sha}\``];
  if (report.appliedBefore !== undefined) lines.push(`- Migrations applied before: ${report.appliedBefore}${report.appliedAfter !== undefined ? `; after: ${report.appliedAfter}` : ""}`);
  lines.push(`- Pending: ${report.pending?.length ? report.pending.map((name) => `\`${name}\``).join(", ") : "none"}`);
  if (report.stopped) lines.push(`- Stopped at **${report.stopped.step}** (${report.stopped.code}): ${report.stopped.message}`, `- Production changed before the stop: ${report.changedProduction ? "**yes**" : "no"}`);
  if (report.backupKey) lines.push(`- Backup key: RSA ${report.backupKey.rsaBits}, fingerprint \`${report.backupKey.fingerprintSha256}\``);
  if (report.backup) lines.push(`- Private backup: \`${report.backup.file}\` (encrypted, ${report.backup.encryptedBytes} bytes, sha256 \`${report.backup.encryptedSha256}\`)`);
  if (report.rollback) lines.push(`- Rollback bookmark: \`${report.rollback.bookmark}\``);
  if (report.before?.counts && report.after?.counts) lines.push(`- Counts before: ${JSON.stringify(report.before.counts)}`, `- Counts after: ${JSON.stringify(report.after.counts)}`);
  return `${lines.join("\n")}\n`;
}

function cli() {
  const { values: args } = parseArgs({ options: { "release-dir": { type: "string" }, wrangler: { type: "string" }, sha: { type: "string" }, out: { type: "string" } } });
  const secrets = [process.env.CLOUDFLARE_API_TOKEN, process.env.CLOUDFLARE_ACCOUNT_ID].filter(Boolean);
  const redact = (text) => secrets.reduce((out, secret) => out.split(secret).join("***"), String(text));
  const releaseDir = path.resolve(args["release-dir"] ?? ".");
  const out = path.resolve(args.out ?? "migrate-out");
  fs.mkdirSync(out, { recursive: true });
  let workdir;
  const finish = (report) => {
    if (workdir) fs.rmSync(workdir, { recursive: true, force: true });
    const markdown = redact(formatAutoMigrateMarkdown(report));
    fs.writeFileSync(path.join(out, "migration-report.json"), redact(`${JSON.stringify(report, null, 2)}\n`));
    fs.writeFileSync(path.join(out, "migration-report.md"), markdown);
    console.log(markdown);
    process.exitCode = ["UP_TO_DATE", "APPLIED"].includes(report.result) ? 0 : 1;
  };
  const early = (code, message) => finish({ sha: args.sha, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), result: "STOPPED", pending: [], changedProduction: false, stopped: { step: "PRECHECK", code, message } });
  if (!/^[0-9a-f]{40}$/.test(args.sha ?? "")) return early("BAD_SHA", "--sha must be the full 40-character commit.");
  if (!process.env.CLOUDFLARE_API_TOKEN || !/^[0-9a-f]{32}$/.test(process.env.CLOUDFLARE_ACCOUNT_ID ?? "")) return early("NO_CREDENTIALS", "CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are not set in the production environment. Nothing was contacted.");
  if (process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_REF !== "refs/heads/main" && process.env.GITHUB_EVENT_NAME !== "workflow_run") return early("NOT_MAIN", "Automatic migrations run only from main.");
  const exec = wranglerExec({
    wranglerBin: path.resolve(args.wrangler ?? "node_modules/wrangler/bin/wrangler.js"),
    workdir: () => { workdir = buildIsolatedWorkdir({ releaseDir }); return workdir; },
    redact
  });
  runAutoMigrate({ releaseDir, sha: args.sha, outDir: out, backupKey: process.env.OPS_BACKUP_PUBLIC_KEY, exec }).then(finish);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) cli();
