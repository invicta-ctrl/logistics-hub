import { beforeEach, describe, expect, it } from "vitest";
import worker, { type Env } from "../src/worker";
import { hashPassword } from "../src/session";
import { memoryR2, migratedD1 } from "./d1-sqlite";

const origin = "https://hub.example.test";
let env: Env;
let sqlite: ReturnType<typeof migratedD1>["sqlite"];
let staffCookie: string;

const as = (path: string, method = "GET", body?: unknown) =>
  worker.fetch(
    new Request(`${origin}${path}`, {
      method,
      headers: { origin, cookie: staffCookie, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body)
    }),
    env
  );

beforeEach(async () => {
  const db = migratedD1();
  sqlite = db.sqlite;
  env = {
    DB: db.d1,
    EVIDENCE: memoryR2().bucket,
    CATALOG_MEDIA: memoryR2().bucket,
    STAFF_IDS: memoryR2().bucket,
    ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
    SESSION_SECRET: "test-secret"
  };
  sqlite.prepare("INSERT INTO staff_accounts(id, username, display_name, password_hash, role) VALUES('ACC-1', 'staff.assist', 'Staff Assist', ?, 'STAFF')")
    .run(await hashPassword("correct horse battery"));
  const res = await worker.fetch(new Request(`${origin}/api/staff/login`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ username: "staff.assist", password: "correct horse battery" })
  }), env);
  staffCookie = res.headers.get("set-cookie")!.split(";")[0]!;
});

describe("Overhauled Ambient Assist & Cross-Form Consolidation", () => {
  it("recognizes synonyms and consolidates category clusters and printing directory links on explicit confirmation", async () => {
    const now = new Date().toISOString();
    expect((await as("/api/staff/items", "POST", { name: "Bond Paper A4", category: "Office Supplies", itemType: "Consumable", status: "ACTIVE", reorderThreshold: 0, lendingAudience: "NOT_AVAILABLE_FOR_LENDING", unit: "ream", openingQuantity: 2 })).status).toBe(201);
    expect((await as("/api/staff/items", "POST", { name: "Ballpen Black", category: "Office Supplies", itemType: "Consumable", status: "ACTIVE", reorderThreshold: 0, lendingAudience: "NOT_AVAILABLE_FOR_LENDING", unit: "piece", openingQuantity: 10 })).status).toBe(201);
    expect((await as("/api/staff/items", "POST", { name: "Correction Tape", category: "Office Supply", itemType: "Consumable", status: "ACTIVE", reorderThreshold: 0, lendingAudience: "NOT_AVAILABLE_FOR_LENDING", unit: "piece", openingQuantity: 4 })).status).toBe(201);

    // Synonym recognition: "bondpaper" matches "Bond Paper A4"
    const recRes = await as("/api/staff/assist/recognize", "POST", { query: "bondpaper" });
    expect(recRes.status).toBe(200);
    const rec = await recRes.json() as { matches: Array<{ name: string }> };
    expect(rec.matches.some((m) => m.name === "Bond Paper A4")).toBe(true);

    // Seed an unlinked printing job + matching active staff directory entry
    const perId = "PER-33333333-3333-4333-8333-333333333333";
    sqlite.prepare("INSERT INTO staff_directory(id, full_name, department, student_id, active, created_at, updated_at) VALUES(?, 'Sample Printer', 'DoL', '20987654', 1, ?, ?)")
      .run(perId, now, now);
    sqlite.prepare(`INSERT INTO printing_jobs(id, reference, idempotency_key, person_name, student_id, category, pages, rate_centavos, total_centavos, file_name, file_mime, file_size, file_sha256, created_at, updated_at)
      VALUES('PRN-44444444-4444-4444-8444-444444444444', 'PRN-0001', 'idem-1', 'Sample Printer', '20987654', 'BW_XEROX', 2, 300, 600, 'doc.pdf', 'application/pdf', 1024, 'abc', ?, ?)`)
      .run(now, now);

    const ovRes = await as("/api/staff/assist/consolidation");
    expect(ovRes.status).toBe(200);
    const ov = await ovRes.json() as { counts: { catalog: number; printing: number }; cards: Array<{ id: string; action: { type: string; payload: Record<string, unknown> } }> };
    expect(ov.counts.catalog).toBeGreaterThanOrEqual(1);
    expect(ov.counts.printing).toBeGreaterThanOrEqual(1);

    const catCard = ov.cards.find((c) => c.action.type === "NORMALIZE_CATEGORY")!;
    const printCard = ov.cards.find((c) => c.action.type === "LINK_PRINT_DIRECTORY")!;

    expect((await as("/api/staff/assist/consolidation/apply", "POST", { type: catCard.action.type, id: catCard.id, payload: catCard.action.payload })).status).toBe(200);
    expect((await as("/api/staff/assist/consolidation/apply", "POST", { type: printCard.action.type, id: printCard.id, payload: printCard.action.payload })).status).toBe(200);

    const updatedPrint = sqlite.prepare("SELECT directory_person_id AS pid FROM printing_jobs WHERE id = 'PRN-44444444-4444-4444-8444-444444444444'").get() as { pid: string };
    expect(updatedPrint.pid).toBe(perId);
  });
});
