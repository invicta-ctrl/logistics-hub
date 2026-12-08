#!/usr/bin/env node
// Cloud Operations helper for R2 object manifests and in-memory encrypted backup verification (Issue #99).
// Keeps plaintext D1 dumps and R2 object metadata encrypted at rest using the owner's offline RSA key pair.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkRestore, expectedBindingForKey, referencedKeys } from "../verify-restore.mjs";
import { openBackup, sealBackup } from "./production-release.mjs";

const VALID_BINDINGS = new Set(["CATALOG_MEDIA", "EVIDENCE", "STAFF_IDS"]);
const SHA256_HEX = /^[a-f0-9]{64}$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const defaultMigrationsDir = fileURLToPath(new URL("../../migrations/", import.meta.url));

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** Validates and normalizes one R2 manifest entry without mutating the caller's object. */
export function normalizeManifestEntry(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("R2 manifest entry must be a plain object.");
  }
  const key = typeof raw.key === "string" ? raw.key : "";
  if (!key || key !== key.trim() || CONTROL_CHARS.test(key)) {
    throw new Error("R2 manifest entry key must be a non-empty trimmed string without control characters.");
  }
  if (!VALID_BINDINGS.has(raw.binding)) {
    throw new Error(`${key}: invalid R2 binding (${String(raw.binding)}).`);
  }
  const expectedBinding = expectedBindingForKey(key);
  if (expectedBinding && raw.binding !== expectedBinding) {
    throw new Error(`${key}: expected binding ${expectedBinding}, got ${String(raw.binding)}.`);
  }
  if (!Number.isInteger(raw.size) || raw.size < 0) {
    throw new Error(`${key}: size must be a non-negative integer.`);
  }
  if (typeof raw.sha256 !== "string" || !SHA256_HEX.test(raw.sha256)) {
    throw new Error(`${key}: sha256 must be a 64-character lowercase hex digest.`);
  }
  let contentType = null;
  if (raw.contentType !== undefined && raw.contentType !== null) {
    if (typeof raw.contentType !== "string" || CONTROL_CHARS.test(raw.contentType)) {
      throw new Error(`${key}: invalid contentType.`);
    }
    contentType = raw.contentType;
  }
  const customMetadata = {};
  if (raw.customMetadata !== undefined && raw.customMetadata !== null) {
    if (typeof raw.customMetadata !== "object" || Array.isArray(raw.customMetadata)) {
      throw new Error(`${key}: customMetadata must be a plain object.`);
    }
    for (const metaKey of Object.keys(raw.customMetadata).sort()) {
      customMetadata[metaKey] = String(raw.customMetadata[metaKey]);
    }
  }
  return { key, binding: raw.binding, size: raw.size, sha256: raw.sha256, contentType, customMetadata };
}

/** Validates, deduplicates, and deterministically sorts an R2 manifest with a PII-free summary. */
export function buildR2Manifest(entries) {
  if (!Array.isArray(entries)) {
    throw new Error("R2 manifest must be an array.");
  }
  const seen = new Set();
  const normalized = [];
  const byBinding = { CATALOG_MEDIA: 0, EVIDENCE: 0, STAFF_IDS: 0 };
  let totalBytes = 0;

  for (const raw of entries) {
    const entry = normalizeManifestEntry(raw);
    if (seen.has(entry.key)) {
      throw new Error(`Duplicate R2 manifest key: ${entry.key}`);
    }
    seen.add(entry.key);
    normalized.push(entry);
    byBinding[entry.binding] += 1;
    totalBytes += entry.size;
  }

  normalized.sort((a, b) => a.key.localeCompare(b.key));
  const manifestSha256 = sha256(Buffer.from(JSON.stringify(normalized), "utf8"));
  return {
    entries: normalized,
    summary: { totalObjects: normalized.length, totalBytes, byBinding, manifestSha256 }
  };
}

/** Seals a canonical R2 manifest to the owner's RSA public key using LHOPS2 envelope encryption. */
export function sealR2Manifest(entries, publicPem) {
  const built = buildR2Manifest(entries);
  const plain = Buffer.from(JSON.stringify(built.entries), "utf8");
  return { sealed: sealBackup(plain, publicPem), summary: built.summary };
}

/** Decrypts and validates a sealed R2 manifest using the owner's offline RSA private key. */
export function openR2Manifest(sealedBuf, privatePem) {
  const plain = openBackup(sealedBuf, privatePem);
  return buildR2Manifest(JSON.parse(plain.toString("utf8")));
}

/**
 * Verifies an encrypted D1 backup (.sql.enc) and optional R2 object manifest(s) entirely in memory,
 * without ever writing plaintext production data to disk.
 */
export function verifyBackupBundle({
  encryptedSql,
  privateKeyPem,
  actualManifest = null,
  expectedManifest = null,
  migrationsDir = defaultMigrationsDir
}) {
  const sqlText = openBackup(encryptedSql, privateKeyPem).toString("utf8");
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec("PRAGMA foreign_keys = OFF");
    sqlite.exec(sqlText);
    const migrations = fs.readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
    const problems = checkRestore(sqlite, {
      migrations,
      manifest: actualManifest,
      expectedManifest,
      requireNonnegativeStock: true
    });
    const count = (table) => sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    const counts = {
      items: count("items"),
      movements: count("inventory_movements"),
      loans: count("loans"),
      staffAccounts: count("staff_accounts"),
      selfServiceEvents: count("self_service_events"),
      mediaNamed: referencedKeys(sqlite).size
    };
    const manifestSummary = actualManifest ? buildR2Manifest(actualManifest).summary : null;
    return { ok: problems.length === 0, problems, counts, manifestSummary };
  } finally {
    sqlite.close();
  }
}

function cli() {
  const { positionals, values: args } = parseArgs({
    allowPositionals: true,
    options: {
      "sql-enc": { type: "string" },
      key: { type: "string" },
      manifest: { type: "string" },
      "expected-manifest": { type: "string" },
      in: { type: "string" },
      out: { type: "string" },
      "migrations-dir": { type: "string" }
    }
  });
  const cmd = positionals[0];
  if (cmd === "seal-manifest") {
    const raw = JSON.parse(fs.readFileSync(path.resolve(args.in), "utf8"));
    const publicPem = fs.readFileSync(path.resolve(args.key), "utf8");
    const { sealed, summary } = sealR2Manifest(raw, publicPem);
    fs.writeFileSync(path.resolve(args.out), sealed);
    console.log(JSON.stringify({ sealed: path.resolve(args.out), summary }, null, 2));
    return;
  }
  if (cmd === "open-manifest") {
    const sealed = fs.readFileSync(path.resolve(args.in));
    const privatePem = fs.readFileSync(path.resolve(args.key), "utf8");
    const result = openR2Manifest(sealed, privatePem);
    if (args.out) fs.writeFileSync(path.resolve(args.out), `${JSON.stringify(result.entries, null, 2)}\n`);
    console.log(JSON.stringify({ summary: result.summary }, null, 2));
    return;
  }
  if (cmd === "verify-bundle") {
    const encryptedSql = fs.readFileSync(path.resolve(args["sql-enc"]));
    const privateKeyPem = fs.readFileSync(path.resolve(args.key), "utf8");
    const actualManifest = args.manifest ? JSON.parse(fs.readFileSync(path.resolve(args.manifest), "utf8")) : null;
    const expectedManifest = args["expected-manifest"] ? JSON.parse(fs.readFileSync(path.resolve(args["expected-manifest"]), "utf8")) : null;
    const migrationsDir = args["migrations-dir"] ? path.resolve(args["migrations-dir"]) : defaultMigrationsDir;
    const result = verifyBackupBundle({ encryptedSql, privateKeyPem, actualManifest, expectedManifest, migrationsDir });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
    return;
  }
  console.error("Usage: node scripts/ops/r2-manifest.mjs <seal-manifest|open-manifest|verify-bundle> [options]");
  process.exitCode = 2;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) cli();
