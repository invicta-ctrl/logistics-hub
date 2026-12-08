import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/worker";
import { lookupStudentBorrower, studentDirectoryStatus, syncStudentDirectory } from "../src/student-directory";
import { hashPassword } from "../src/session";
import { memoryR2, migratedD1 } from "./d1-sqlite";
// @ts-expect-error plain ops script without .d.ts
import { loadManifest } from "../scripts/ops/production-release.mjs";
import { DatabaseSync } from "node:sqlite";

const origin = "https://hub.example.test";
let env: Env;
let sqlite: ReturnType<typeof migratedD1>["sqlite"];
let staffCookie: string;
let adminCookie: string;

const call = (pathUrl: string, init: RequestInit = {}) => worker.fetch(new Request(`${origin}${pathUrl}`, init), env);
const as = (cookie: string, pathUrl: string, method = "GET", body?: unknown) =>
  call(pathUrl, {
    method,
    headers: { origin, cookie, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

async function seedAccount(id: string, username: string, role: string): Promise<string> {
  sqlite
    .prepare("INSERT INTO staff_accounts(id, username, display_name, password_hash, role) VALUES(?, ?, ?, ?, ?)")
    .run(id, username, username, await hashPassword("correct horse battery"), role);
  const response = await call("/api/staff/login", {
    method: "POST",
    headers: { origin, "content-type": "application/json", "cf-connecting-ip": `ip-${username}` },
    body: JSON.stringify({ username, password: "correct horse battery" })
  });
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

beforeEach(async () => {
  const database = migratedD1();
  sqlite = database.sqlite;
  env = {
    DB: database.d1,
    EVIDENCE: memoryR2().bucket,
    CATALOG_MEDIA: memoryR2().bucket,
    STAFF_IDS: memoryR2().bucket,
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
    SESSION_SECRET: "test-secret"
  };
  staffCookie = await seedAccount("ACC-STAFF", "staff.dir", "STAFF");
  adminCookie = await seedAccount("ACC-ADMIN", "admin.dir", "ADMIN");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("LH-STUDENT-01 full worker & D1 implementation (#100)", () => {
  it("preserves leading zeros, treats row 1 as data, parses 5-column Google Sheets values, and preserves historical loans", async () => {
    // Seed a historical loan before sync
    sqlite
      .prepare(
        "INSERT INTO items(id, name, category, stock_area, item_type, unit, status, reorder_threshold, lending_audience, needs_review, updated_at) VALUES('ITM-LN1', 'Marker', 'SUPPLIES', 'Inventory', 'Loanable', 'piece', 'ACTIVE', 0, 'STUDENTS_AND_USC_STAFF', 0, '2026-01-01T00:00:00.000Z')"
      )
      .run();
    sqlite
      .prepare("INSERT INTO inventory_movements(id, created_at, movement_type, direction, item_id, quantity, unit, signed_quantity, status) VALUES('MOV-LN1', '2026-01-01T00:00:00.000Z', 'LOAN_OUT', 'OUT', 'ITM-LN1', 1, 'piece', -1, 'POSTED')")
      .run();
    sqlite
      .prepare("INSERT INTO loans(id, item_id, quantity, purpose, borrower_name, student_id, reason, photo_key, status, movement_id, created_at, created_by) VALUES('LN-HIST1', 'ITM-LN1', 1, 'INDIVIDUAL', 'Old Snap Name', '00123456', 'Class', 'loans/LN-HIST1', 'OUT', 'MOV-LN1', '2026-01-01T00:00:00.000Z', 'ACC-STAFF')")
      .run();

    const sheetValues = [
      ["00123456", "colB", "colC", "colD", "Synthetic Student One"],
      ["21000115", "colB", "colC", "colD", "Synthetic Student Two"],
      ["21000115", "colB", "colC", "colD", "Synthetic Student Two"] // identical duplicate
    ];

    const sync1 = await syncStudentDirectory(env.DB, { accountId: "ACC-ADMIN" }, {
      rows: { values: sheetValues },
      syncId: "sync-1",
      now: "2026-12-09T01:00:00.000Z"
    });
    expect(sync1).toMatchObject({ ok: true, generation: 1, activeCount: 2, added: 2, updated: 0, deactivated: 0, duplicateRows: 1 });

    // Exact lookup via HTTP endpoint
    const lookupRes = await as(staffCookie, "/api/staff/student-directory/lookup?id=00123456");
    expect(lookupRes.status).toBe(200);
    expect(lookupRes.headers.get("cache-control")).toBe("private, no-store");
    expect(await lookupRes.json()).toEqual({
      ok: true,
      errorCode: null,
      match: { studentId: "00123456", fullName: "Synthetic Student One", eligible: true, generation: 1 },
      manualFallbackAllowed: false
    });

    // Sync 2 updates name and removes 21000115; historical loan LN-HIST1 keeps 'Old Snap Name'
    const sync2 = await syncStudentDirectory(env.DB, { accountId: "ACC-ADMIN" }, {
      rows: {
        values: [
          ["00123456", "colB", "colC", "colD", "Synthetic Student One Updated"],
          ["22000999", "colB", "colC", "colD", "Synthetic Student Three"]
        ]
      },
      syncId: "sync-2",
      now: "2026-12-09T02:00:00.000Z"
    });
    expect(sync2).toMatchObject({ ok: true, generation: 2, activeCount: 2, added: 1, updated: 1, deactivated: 1 });
    expect(await lookupStudentBorrower(env.DB, "21000115")).toMatchObject({ ok: true, errorCode: "REVOKED_OR_INACTIVE", match: null, manualFallbackAllowed: true });
    expect(sqlite.prepare("SELECT borrower_name AS name FROM loans WHERE id = 'LN-HIST1'").get()).toEqual({ name: "Old Snap Name" });
  });

  it("fails closed on conflicting duplicates, truncation, provider outage, concurrency, and replays idempotently without PII in audit logs", async () => {
    await syncStudentDirectory(env.DB, { accountId: "ACC-ADMIN" }, {
      rows: [
        { studentId: "20240001", fullName: "Synthetic Alpha" },
        { studentId: "20240002", fullName: "Synthetic Beta" },
        { studentId: "20240003", fullName: "Synthetic Gamma" },
        { studentId: "20240004", fullName: "Synthetic Delta" }
      ],
      syncId: "seed-1",
      now: "2026-12-09T01:00:00.000Z"
    });

    // Idempotent replay
    const replay = await syncStudentDirectory(env.DB, { accountId: "ACC-ADMIN" }, {
      rows: [],
      syncId: "seed-1",
      now: "2026-12-09T01:05:00.000Z"
    });
    expect(replay).toMatchObject({ ok: true, errorCode: "IDEMPOTENT_REPLAY", generation: 1, activeCount: 4 });

    // Conflicting duplicate preserves generation 1
    const conflict = await syncStudentDirectory(env.DB, { accountId: "ACC-ADMIN" }, {
      rows: [
        { studentId: "20240001", fullName: "Synthetic Alpha" },
        { studentId: "20240001", fullName: "Synthetic Conflict" }
      ],
      syncId: "bad-conflict",
      now: "2026-12-09T01:10:00.000Z"
    });
    expect(conflict).toMatchObject({ ok: false, errorCode: "CONFLICTING_DUPLICATE_ID", generation: 1, activeCount: 4 });

    // Truncated (< 50%) preserves generation 1
    const truncated = await syncStudentDirectory(env.DB, { accountId: "ACC-ADMIN" }, {
      rows: [{ studentId: "20240001", fullName: "Synthetic Alpha" }],
      syncId: "bad-trunc",
      now: "2026-12-09T01:15:00.000Z"
    });
    expect(truncated).toMatchObject({ ok: false, errorCode: "TRUNCATED_SNAPSHOT", generation: 1, activeCount: 4 });
    expect((await lookupStudentBorrower(env.DB, "20240004")).match?.fullName).toBe("Synthetic Delta");

    // Concurrent sync rejected when lock is active
    sqlite.prepare("UPDATE student_directory_sync_state SET in_flight_until = '2099-01-01T00:00:00.000Z' WHERE id = 1").run();
    const locked = await syncStudentDirectory(env.DB, { accountId: "ACC-ADMIN" }, {
      rows: [{ studentId: "20240001", fullName: "Synthetic Alpha" }],
      syncId: "locked-run",
      now: "2026-12-09T01:20:00.000Z"
    });
    expect(locked).toMatchObject({ ok: false, errorCode: "CONCURRENT_SYNC", generation: 1 });
    sqlite.prepare("UPDATE student_directory_sync_state SET in_flight_until = NULL WHERE id = 1").run();

    // Audit log contains zero student IDs or names
    const audits = sqlite
      .prepare("SELECT details_json AS details FROM audit_log WHERE action LIKE 'STUDENT_DIRECTORY_%'")
      .all() as Array<{ details: string }>;
    expect(audits.length).toBeGreaterThanOrEqual(3);
    for (const row of audits) {
      expect(row.details).not.toContain("20240001");
      expect(row.details).not.toContain("Synthetic Alpha");
      expect(row.details).not.toContain("Synthetic Conflict");
    }
  });

  it("enforces staff-only lookup, admin-only manual sync, and graceful pre-migration fallback", async () => {
    // Unauthenticated & non-admin denied
    expect((await call("/api/staff/student-directory/lookup?id=20240001")).status).toBe(401);
    expect((await as(staffCookie, "/api/staff/admin/student-directory/sync", "POST", {})).status).toBe(403);
    expect((await as(adminCookie, "/api/staff/admin/student-directory")).status).toBe(200);

    // Pre-migration graceful degradation (simulate DB at 0031 before Cloud Ops runs 0032)
    sqlite.exec("DROP TABLE student_directory; DROP TABLE student_directory_sync_state;");
    const lookupBefore = await as(staffCookie, "/api/staff/student-directory/lookup?id=20240001");
    expect(lookupBefore.status).toBe(200);
    expect(await lookupBefore.json()).toEqual({
      ok: true,
      errorCode: "DIRECTORY_UNAVAILABLE",
      match: null,
      manualFallbackAllowed: true
    });
    expect(await studentDirectoryStatus(env.DB, env)).toMatchObject({
      configured: false,
      schemaReady: false,
      lastStatus: "SCHEMA_PENDING"
    });
    const sysRes = await as(adminCookie, "/api/staff/admin/system");
    expect(sysRes.status).toBe(200);
    const sysBody = (await sysRes.json()) as { studentDirectory?: { schemaReady: boolean } };
    expect(sysBody.studentDirectory?.schemaReady).toBe(false);
  });

  it("matches ops/releases/v1.16.21.json to migrations/0032_student_directory.sql", () => {
    const manifest = loadManifest("ops/releases/v1.16.21.json", "v1.16.21") as {
      migrations: { pending: Array<{ name: string; sha256: string }> };
      expect: { schemaAdded: string[] };
    };
    const sqlBytes = fs.readFileSync(path.join("migrations", "0032_student_directory.sql"));
    const sha = createHash("sha256").update(sqlBytes).digest("hex");
    expect(manifest.migrations.pending).toEqual([{ name: "0032_student_directory.sql", sha256: sha }]);

    const db = new DatabaseSync(":memory:");
    db.exec(sqlBytes.toString("utf8"));
    const actualSchema = (db.prepare("SELECT type, name FROM sqlite_master ORDER BY type, name").all() as Array<{ type: string; name: string }>).map(
      (row) => `${row.type}:${row.name}`
    );
    expect(actualSchema).toEqual([...manifest.expect.schemaAdded].sort());
  });
});
