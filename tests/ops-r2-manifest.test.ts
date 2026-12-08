import { generateKeyPairSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error plain ops script without .d.ts
import { buildR2Manifest, normalizeManifestEntry, openR2Manifest, sealR2Manifest, verifyBackupBundle } from "../scripts/ops/r2-manifest.mjs";
// @ts-expect-error plain ops script without .d.ts
import { sealBackup } from "../scripts/ops/production-release.mjs";
// @ts-expect-error plain ops script without .d.ts
import { EMPTY_SHA256 } from "../scripts/verify-restore.mjs";

const KEYS = generateKeyPairSync("rsa", {
  modulusLength: 3072,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
});

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);
const MEDIA = "11111111-1111-4111-8111-111111111111";

function buildSqlDump({ negativeStock = false, omitLatestMigration = false } = {}) {
  const migrations = fs.readdirSync("migrations").filter((name) => name.endsWith(".sql")).sort();
  const applied = omitLatestMigration ? migrations.slice(0, -1) : migrations;
  const statements = [
    ...migrations.map((name) => fs.readFileSync(path.join("migrations", name), "utf8")),
    "CREATE TABLE IF NOT EXISTS d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TEXT DEFAULT CURRENT_TIMESTAMP);",
    ...applied.map((name) => `INSERT INTO d1_migrations(name) VALUES ('${name}');`),
    `INSERT INTO items(id, name, category, stock_area, item_type, unit, status, reorder_threshold, lending_audience, needs_review, updated_at)
     VALUES('ITM-1', 'Gaffer Tape', 'SUPPLIES', 'Inventory', 'Consumable', 'roll', 'ACTIVE', 0, 'NOT_AVAILABLE_FOR_LENDING', 0, '2026-01-01T00:00:00.000Z');`,
    `INSERT INTO item_media(item_id, media_id, width, height, created_at) VALUES('ITM-1', '${MEDIA}', 800, 600, '2026-01-01T00:00:00.000Z');`,
    `INSERT INTO inventory_movements(id, created_at, movement_type, direction, item_id, quantity, unit, signed_quantity, status)
     VALUES('MOV-1', '2026-01-01T00:00:00.000Z', 'ADJUSTMENT', 'IN', 'ITM-1', 2, 'roll', ${negativeStock ? -2 : 2}, 'POSTED');`,
    `INSERT INTO retention_photo_cleanup(photo_key, queued_at, completed_at) VALUES('loans/LN-ERASED', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z');`
  ];
  return Buffer.from(statements.join("\n"), "utf8");
}

function validManifest() {
  return [
    { key: `items/${MEDIA}/thumb`, binding: "CATALOG_MEDIA", size: 4200, sha256: HASH_B, contentType: "image/jpeg" },
    { key: `items/${MEDIA}/display`, binding: "CATALOG_MEDIA", size: 12000, sha256: HASH_A, contentType: "image/jpeg" },
    {
      key: "loans/LN-ERASED.thumb",
      binding: "EVIDENCE",
      size: 0,
      sha256: EMPTY_SHA256,
      contentType: "application/octet-stream",
      customMetadata: { retentionErased: "1" }
    }
  ];
}

describe("ops R2 manifest & encrypted backup bundle verification (#99)", () => {
  it("normalizes, sorts deterministically, and rejects duplicate or misplaced entries", () => {
    const built = buildR2Manifest(validManifest());
    expect(built.entries.map((entry: { key: string }) => entry.key)).toEqual([
      `items/${MEDIA}/display`,
      `items/${MEDIA}/thumb`,
      "loans/LN-ERASED.thumb"
    ]);
    expect(built.summary).toMatchObject({
      totalObjects: 3,
      totalBytes: 16200,
      byBinding: { CATALOG_MEDIA: 2, EVIDENCE: 1, STAFF_IDS: 0 }
    });
    expect(built.summary.manifestSha256).toMatch(/^[a-f0-9]{64}$/);

    expect(() => normalizeManifestEntry({ key: `items/${MEDIA}/thumb`, binding: "EVIDENCE", size: 10, sha256: HASH_A })).toThrow(/expected binding CATALOG_MEDIA/);
    expect(() => normalizeManifestEntry({ key: `items/${MEDIA}/thumb`, binding: "CATALOG_MEDIA", size: -1, sha256: HASH_A })).toThrow(/size/);
    expect(() => normalizeManifestEntry({ key: `items/${MEDIA}/thumb`, binding: "CATALOG_MEDIA", size: 10, sha256: "bad" })).toThrow(/sha256/);
    expect(() => buildR2Manifest([validManifest()[0], validManifest()[0]])).toThrow(/Duplicate R2 manifest key/);
  });

  it("seals and opens R2 manifests with the owner RSA key pair and rejects tampering", () => {
    const { sealed, summary } = sealR2Manifest(validManifest(), KEYS.publicKey);
    const opened = openR2Manifest(sealed, KEYS.privateKey);
    expect(opened.summary).toEqual(summary);
    expect(opened.entries).toHaveLength(3);

    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1] ^= 1;
    expect(() => openR2Manifest(tampered, KEYS.privateKey)).toThrow();
  });

  it("verifies a sound encrypted D1 backup and R2 manifest bundle in memory", () => {
    const encryptedSql = sealBackup(buildSqlDump(), KEYS.publicKey);
    const manifest = validManifest();
    const result = verifyBackupBundle({
      encryptedSql,
      privateKeyPem: KEYS.privateKey,
      actualManifest: manifest,
      expectedManifest: manifest
    });
    expect(result.ok, JSON.stringify(result.problems)).toBe(true);
    expect(result.problems).toEqual([]);
    expect(result.counts).toMatchObject({ items: 398, movements: 394, loans: 0, mediaNamed: 3 });
    expect(result.manifestSummary?.totalObjects).toBe(3);
  });

  it("fails closed on R2 hash mismatch, unexpected objects, missing migrations, or negative stock", () => {
    const encryptedSql = sealBackup(buildSqlDump(), KEYS.publicKey);
    const expected = validManifest();
    const alteredHash = validManifest();
    alteredHash[0]!.sha256 = HASH_C;
    const hashMismatch = verifyBackupBundle({
      encryptedSql,
      privateKeyPem: KEYS.privateKey,
      actualManifest: alteredHash,
      expectedManifest: expected
    });
    expect(hashMismatch.ok).toBe(false);
    expect(hashMismatch.problems.join("\n")).toContain("sha256 mismatch");

    const negative = verifyBackupBundle({
      encryptedSql: sealBackup(buildSqlDump({ negativeStock: true }), KEYS.publicKey),
      privateKeyPem: KEYS.privateKey,
      actualManifest: expected
    });
    expect(negative.ok).toBe(false);
    expect(negative.problems.join("\n")).toContain("negative posted movement balance");

    const missingMigration = verifyBackupBundle({
      encryptedSql: sealBackup(buildSqlDump({ omitLatestMigration: true }), KEYS.publicKey),
      privateKeyPem: KEYS.privateKey,
      actualManifest: expected
    });
    expect(missingMigration.ok).toBe(false);
    expect(missingMigration.problems.join("\n")).toContain("migrations this code carries but the database lacks");
  });

  it("runs production-release.mjs verify-backup CLI end-to-end without leaving plaintext files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-ops-verify-"));
    tempDirs.push(dir);
    const encFile = path.join(dir, "backup.sql.enc");
    const keyFile = path.join(dir, "private.pem");
    const manifestFile = path.join(dir, "manifest.json");
    fs.writeFileSync(encFile, sealBackup(buildSqlDump(), KEYS.publicKey));
    fs.writeFileSync(keyFile, KEYS.privateKey);
    fs.writeFileSync(manifestFile, JSON.stringify(validManifest()));

    const res = spawnSync(
      process.execPath,
      ["scripts/ops/production-release.mjs", "verify-backup", "--in", encFile, "--key", keyFile, "--manifest", manifestFile, "--expected-manifest", manifestFile],
      { encoding: "utf8" }
    );
    expect(res.status, res.stderr).toBe(0);
    expect(JSON.parse(res.stdout)).toMatchObject({ ok: true, problems: [] });
    expect(fs.readdirSync(dir).sort()).toEqual(["backup.sql.enc", "manifest.json", "private.pem"]);
  });
});
