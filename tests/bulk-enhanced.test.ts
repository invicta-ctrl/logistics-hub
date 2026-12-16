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
  sqlite.prepare("INSERT INTO staff_accounts(id, username, display_name, password_hash, role) VALUES('ACC-1', 'staff.bulk', 'Staff Bulk', ?, 'STAFF')")
    .run(await hashPassword("correct horse battery"));
  const res = await worker.fetch(new Request(`${origin}/api/staff/login`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ username: "staff.bulk", password: "correct horse battery" })
  }), env);
  staffCookie = res.headers.get("set-cookie")!.split(";")[0]!;
});

describe("Expanded multi-field batch edit (/api/staff/items/bulk)", () => {
  it("updates category, item type, status, and markReviewed in a single MULTI batch without touching stock quantities", async () => {
    const created: Array<{ id: string; updatedAt: string | null }> = [];
    for (let i = 1; i <= 3; i += 1) {
      const r = await as("/api/staff/items", "POST", {
        name: `Batch Item ${i}`,
        category: "General",
        itemType: "Loanable",
        status: "ACTIVE",
        reorderThreshold: 0,
        lendingAudience: "NOT_AVAILABLE_FOR_LENDING",
        unit: "piece",
        openingQuantity: 5
      });
      expect(r.status).toBe(201);
      const item = await r.json() as { id: string; updatedAt?: string | null };
      sqlite.prepare("UPDATE items SET needs_review = 1 WHERE id = ?").run(item.id);
      const row = sqlite.prepare("SELECT updated_at AS updatedAt FROM items WHERE id = ?").get(item.id) as { updatedAt: string | null };
      created.push({ id: item.id, updatedAt: row.updatedAt });
    }

    const bulkRes = await as("/api/staff/items/bulk", "POST", {
      action: "MULTI",
      changes: {
        category: "Office Supplies",
        itemType: "Consumable",
        stockArea: "Pantry",
        status: "ACTIVE",
        markReviewed: true
      },
      items: created
    });
    expect(bulkRes.status).toBe(200);
    const ans = await bulkRes.json() as { applied: number; unchanged: number; skipped: unknown[] };
    expect(ans).toEqual({ applied: 3, unchanged: 0, skipped: [] });

    for (const item of created) {
      const row = sqlite.prepare("SELECT category, item_type AS itemType, stock_area AS stockArea, status, needs_review AS needsReview FROM items WHERE id = ?")
        .get(item.id) as { category: string; itemType: string; stockArea: string; status: string; needsReview: number };
      expect(row).toEqual({ category: "Office Supplies", itemType: "Consumable", stockArea: "Pantry", status: "ACTIVE", needsReview: 0 });
      const qty = sqlite.prepare("SELECT COALESCE(SUM(signed_quantity), 0) AS onHand FROM inventory_movements WHERE item_id = ?").get(item.id) as { onHand: number };
      expect(qty.onHand).toBe(5);
    }
  });
});
