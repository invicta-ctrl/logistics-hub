import { generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain ops script without .d.ts
import { EXPECTED_TARGET, extractCloudflareCodes, formatAutoMigrateMarkdown, runAutoMigrate, validatePendingMigrations, validateTargetConfig } from "../scripts/ops/auto-migrate.mjs";
// @ts-expect-error plain ops script without .d.ts
import { QUERIES, openBackup } from "../scripts/ops/production-release.mjs";

/*
 * LH-AUTO-MIGRATE: the automatic migration pass against a fake Cloudflare. D1 is a real SQLite holding the real migrations
 * minus the last one (so one is pending), with wrangler's d1_migrations table; export, Time Travel and apply are simulated.
 */
const KEYS = generateKeyPairSync("rsa", { modulusLength: 3072, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const SHA = "a".repeat(40);
const BOOKMARK = "00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683";
const FILES = fs.readdirSync("migrations").filter((name) => name.endsWith(".sql")).sort();
const LAST = FILES.at(-1)!;

const cleanups: string[] = [];
const temp = (prefix: string) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); cleanups.push(dir); return dir; };
afterEach(() => { while (cleanups.length) fs.rmSync(cleanups.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

function release(files: Record<string, string> = {}) {
  const dir = temp("lh-am-release-");
  fs.mkdirSync(path.join(dir, "migrations"));
  fs.copyFileSync("wrangler.jsonc", path.join(dir, "wrangler.jsonc"));
  for (const name of FILES) fs.copyFileSync(path.join("migrations", name), path.join(dir, "migrations", name));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

type World = Parameters<typeof makeWorld>[0];
function makeWorld(options: { unapplied?: string[]; exportFails?: boolean; exportTiny?: boolean; bookmarkFails?: boolean; applyFails?: boolean; applyNoop?: boolean; d1Down?: boolean; garbage?: boolean } = {}) {
  const db = new DatabaseSync(":memory:");
  const unapplied = options.unapplied ?? [LAST];
  for (const name of FILES) if (!unapplied.includes(name)) db.exec(fs.readFileSync(path.join("migrations", name), "utf8"));
  db.exec("CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)");
  for (const name of FILES) if (!unapplied.includes(name)) db.prepare("INSERT INTO d1_migrations(name) VALUES (?)").run(name);
  const world = { db, calls: [] as string[][], writes: [] as string[] };
  const exec = (args: string[]) => {
    world.calls.push(args);
    const [a, b] = args;
    if (a === "d1" && b === "execute") {
      if (options.d1Down) return { status: 1, stdout: "", stderr: "network error [code: 7500]" };
      if (options.garbage) return { status: 0, stdout: "not json", stderr: "" };
      return { status: 0, stdout: JSON.stringify([{ success: true, results: db.prepare(args[6]!).all() }]), stderr: "" };
    }
    if (a === "d1" && b === "export") {
      world.writes.push("export");
      if (options.exportFails) return { status: 1, stdout: "", stderr: "export failed" };
      const schema = db.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL").all().map((row) => `${(row as { sql: string }).sql};`).join("\n");
      fs.writeFileSync(args[5]!, options.exportTiny ? "-- tiny" : `${schema}\nINSERT INTO loans VALUES('PII-MARKER-Juan-Dela-Cruz');\n`);
      return { status: 0, stdout: "", stderr: "" };
    }
    if (a === "d1" && b === "time-travel") return options.bookmarkFails ? { status: 1, stdout: "", stderr: "no" } : { status: 0, stdout: JSON.stringify({ bookmark: BOOKMARK }), stderr: "" };
    if (a === "d1" && b === "migrations") {
      world.writes.push("apply");
      if (options.applyFails) return { status: 1, stdout: "", stderr: "migration failed [code: 7000]" };
      if (options.applyNoop) return { status: 0, stdout: "", stderr: "" };
      for (const name of unapplied) { db.exec(fs.readFileSync(path.join("migrations", name), "utf8")); db.prepare("INSERT INTO d1_migrations(name) VALUES (?)").run(name); }
      return { status: 0, stdout: "", stderr: "" };
    }
    return { status: 1, stdout: "", stderr: "unexpected command" };
  };
  return { ...world, exec };
}

const run = (world: ReturnType<typeof makeWorld>, extra: Record<string, unknown> = {}) =>
  runAutoMigrate({ releaseDir: release(), sha: SHA, outDir: temp("lh-am-out-"), backupKey: KEYS.publicKey, exec: world.exec, ...extra });

describe("target and pending-file validation", () => {
  it("accepts the repository's real wrangler.jsonc and refuses any other target", () => {
    expect(validateTargetConfig(fs.readFileSync("wrangler.jsonc", "utf8"))).toEqual(EXPECTED_TARGET);
    const wrangler = fs.readFileSync("wrangler.jsonc", "utf8");
    expect(() => validateTargetConfig(wrangler.replace("\"name\": \"logistics-hub\"", "\"name\": \"hau-usc-logistics-production\""))).toThrow(/hau-usc-logistics-production/);
    expect(() => validateTargetConfig(wrangler.replace("3ffd8edf-a176-4f63-8b7c-5215d11c98d8", "00000000-0000-4000-8000-000000000000"))).toThrow(/not exactly/);
    expect(() => validateTargetConfig(wrangler.replace("\"name\": \"logistics-hub\"", "\"name\": \"other\""))).toThrow(/Worker/);
    expect(() => validateTargetConfig(wrangler.replace("\"migrations_dir\": \"migrations\"", "\"migrations_dir\": \"migrations\", \"migrations_table\": \"x\""))).toThrow(/not exactly/);
    expect(() => validateTargetConfig("not json")).toThrow(/could not be read/);
  });

  it("refuses out-of-order, oversized and transactional migrations, and accepts the real pending one", () => {
    const dir = release({ "migrations/0001_old_extra.sql": "SELECT 1;", "migrations/9998_big.sql": `SELECT '${"x".repeat(100_000)}';`, "migrations/9997_tx.sql": "BEGIN TRANSACTION;\nSELECT 1;\nCOMMIT;" });
    const tree = fs.readdirSync(path.join(dir, "migrations")).sort();
    const applied = FILES;
    expect(() => validatePendingMigrations(dir, tree.filter((name) => name !== "9998_big.sql" && name !== "9997_tx.sql"), applied)).toThrow(/sorts before/);
    expect(() => validatePendingMigrations(dir, [...FILES, "9998_big.sql"], applied)).toThrow(/100 KB/);
    expect(() => validatePendingMigrations(dir, [...FILES, "9997_tx.sql"], applied)).toThrow(/explicit transaction/);
    const ok = validatePendingMigrations(release(), FILES, FILES.slice(0, -1));
    expect(ok.pending).toEqual([LAST]);
    expect(ok.hashes[LAST]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("shows only Cloudflare's numeric codes from wrangler output", () => {
    expect(extractCloudflareCodes("x [code: 7500] y [code: 10000] [code: 7500] secret@example.com")).toEqual(["[code: 10000]", "[code: 7500]"]);
    expect(extractCloudflareCodes(undefined)).toEqual([]);
  });
});

describe("the automatic migration pass", () => {
  it("does nothing, and needs no backup key, when production already has every migration", async () => {
    const world = makeWorld({ unapplied: [] });
    const report = await run(world, { backupKey: undefined });
    expect(report.result).toBe("UP_TO_DATE");
    expect(report.changedProduction).toBe(false);
    expect(world.writes).toEqual([]);
    expect(world.calls).toEqual([["d1", "execute", "DB", "--remote", "--json", "--command", QUERIES.migrations]]);
  });

  it("backs up (encrypted), records a bookmark, applies exactly the pending migration and reconciles", async () => {
    const world = makeWorld();
    const outDir = temp("lh-am-out-");
    const report = await run(world, { outDir });
    expect(report.result, JSON.stringify(report.stopped)).toBe("APPLIED");
    expect(report.pending).toEqual([LAST]);
    expect(report.appliedAfter).toBe(FILES.length);
    expect(report.rollback.bookmark).toBe(BOOKMARK);
    expect(world.writes).toEqual(["export", "apply"]);
    const [backup] = fs.readdirSync(path.join(outDir, "backup"));
    const sealed = fs.readFileSync(path.join(outDir, "backup", backup!));
    expect(sealed.includes(Buffer.from("PII-MARKER"))).toBe(false);
    expect(openBackup(sealed, KEYS.privateKey).toString("utf8")).toContain("PII-MARKER-Juan-Dela-Cruz");
    expect(fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("lh-auto-migrate-plain-"))).toEqual([]);
    const markdown = formatAutoMigrateMarkdown(report);
    expect(markdown).toContain("**APPLIED**");
    expect(markdown).toContain(BOOKMARK);
    expect(markdown).not.toMatch(/PII-MARKER|PRIVATE KEY|CLOUDFLARE_API_TOKEN/);
  });

  const stops: Array<[string, World, Record<string, unknown>, string, boolean]> = [
    ["a missing backup key", {}, { backupKey: undefined }, "NO_BACKUP_KEY", false],
    ["a private key in place of the public one", {}, { backupKey: KEYS.privateKey }, "BAD_BACKUP_KEY", false],
    ["an unreachable database", { d1Down: true }, {}, "D1_UNREACHABLE", false],
    ["an unreadable answer", { garbage: true }, {}, "UNEXPECTED_RESPONSE", false],
    ["a failed export", { exportFails: true }, {}, "BACKUP_FAILED", false],
    ["a tiny export", { exportTiny: true }, {}, "BACKUP_INVALID", false],
    ["no bookmark", { bookmarkFails: true }, {}, "BOOKMARK_FAILED", false],
    ["a failed apply", { applyFails: true }, {}, "APPLY_FAILED", true],
    ["an apply that records nothing", { applyNoop: true }, {}, "APPLY_NOT_RECORDED", true]
  ];
  it.each(stops)("stops on %s", async (_name, options, extra, code, changed) => {
    const world = makeWorld(options);
    const report = await run(world, extra);
    expect(report.result).toBe("STOPPED");
    expect(report.stopped.code).toBe(code);
    expect(report.changedProduction).toBe(changed);
    if (!changed) expect(world.writes).not.toContain("apply");
    expect(JSON.stringify(report)).not.toMatch(/PII-MARKER|network error/);
  });

  it("refuses a wrong target before asking production anything", async () => {
    const world = makeWorld();
    const dir = release();
    fs.writeFileSync(path.join(dir, "wrangler.jsonc"), fs.readFileSync("wrangler.jsonc", "utf8").replace("3ffd8edf-a176-4f63-8b7c-5215d11c98d8", "00000000-0000-4000-8000-000000000000"));
    const report = await runAutoMigrate({ releaseDir: dir, sha: SHA, outDir: temp("lh-am-out-"), backupKey: KEYS.publicKey, exec: world.exec });
    expect(report.stopped.code).toBe("WRONG_RESOURCE");
    expect(world.calls).toEqual([]);
  });
});

describe("the deploy workflow's migrate job", () => {
  const workflow = fs.readFileSync(".github/workflows/deploy.yml", "utf8");
  const migrate = workflow.slice(workflow.indexOf("\n  migrate:\n"), workflow.indexOf("\n  deploy:\n"));

  it("runs before deploy, after exact-source CodeQL, with a pause switch and no raw wrangler output", () => {
    expect(workflow.indexOf("\n  migrate:\n")).toBeGreaterThan(-1);
    expect(workflow.indexOf("\n  migrate:\n")).toBeLessThan(workflow.indexOf("\n  deploy:\n"));
    expect(migrate).toContain("vars.AUTO_MIGRATE != 'false'");
    expect(migrate).toContain("environment: production");
    const codeql = migrate.indexOf("deploy-gate.mjs --github-sha");
    const apply = migrate.indexOf("auto-migrate.mjs");
    expect(codeql).toBeGreaterThan(-1);
    expect(apply).toBeGreaterThan(codeql);
    const codeqlStep = migrate.slice(migrate.lastIndexOf("      - name:", codeql), migrate.indexOf("      - name:", codeql));
    expect(codeqlStep).not.toContain("CLOUDFLARE_");
    expect(migrate).toContain("OPS_BACKUP_PUBLIC_KEY: ${{ secrets.OPS_BACKUP_PUBLIC_KEY }}");
    expect(migrate).toContain("migrate-out/backup/*.sql.enc");
    expect(migrate).not.toMatch(/wrangler (d1|deploy)/);
  });

  it("holds the deploy back until the migration job has succeeded or been skipped", () => {
    const deploy = workflow.slice(workflow.indexOf("\n  deploy:\n"), workflow.indexOf("\n  rollback:\n"));
    expect(deploy).toContain("needs: [migrate]");
    expect(deploy).toContain("needs.migrate.result == 'success' || needs.migrate.result == 'skipped'");
    expect(deploy).toContain("Refuse while production lacks a migration this commit carries");
  });
});
