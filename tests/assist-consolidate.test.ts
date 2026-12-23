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

  it("detects gradual-use (OPEN_UNIT) items from packaging cues, knowledge hints, and open_units history", async () => {
    const now = new Date().toISOString();
    // 1. Packaging cue (ream) currently WHOLE_UNIT
    expect((await as("/api/staff/items", "POST", {
      name: "Bond Paper Long", category: "Office Supplies", itemType: "Consumable",
      status: "ACTIVE", reorderThreshold: 0, lendingAudience: "NOT_AVAILABLE_FOR_LENDING",
      unit: "ream", consumptionMode: "WHOLE_UNIT", openingQuantity: 5
    })).status).toBe(201);

    // 2. Knowledge hint (bottle / alcohol) currently WHOLE_UNIT
    expect((await as("/api/staff/items", "POST", {
      name: "Isopropyl Alcohol 70% bottle", category: "Cleaning Supplies", itemType: "Consumable",
      status: "ACTIVE", reorderThreshold: 0, lendingAudience: "NOT_AVAILABLE_FOR_LENDING",
      unit: "bottle", consumptionMode: "WHOLE_UNIT", openingQuantity: 3
    })).status).toBe(201);

    // 3. Historical open_units evidence even with unit="piece"
    const histRes = await as("/api/staff/items", "POST", {
      name: "Printer Ink Black", category: "Office Supplies", itemType: "Consumable",
      status: "ACTIVE", reorderThreshold: 0, lendingAudience: "NOT_AVAILABLE_FOR_LENDING",
      unit: "piece", consumptionMode: "WHOLE_UNIT", openingQuantity: 2
    });
    expect(histRes.status).toBe(201);
    const histItem = await histRes.json() as { id: string };
    sqlite.prepare("INSERT INTO open_units(id, item_id, idempotency_key, opened_at, opened_by) VALUES('OU-1', ?, 'ou-idem-1', ?, 'ACC-1')")
      .run(histItem.id, now);

    const ovRes = await as("/api/staff/assist/consolidation");
    expect(ovRes.status).toBe(200);
    const ov = await ovRes.json() as {
      categories: string[];
      cards: Array<{ id: string; title: string; reason?: string; confidence: string; action: { type: string; payload: Record<string, unknown> } }>;
    };

    expect(ov.categories).toEqual(expect.arrayContaining(["Cleaning Supplies", "Office Supplies"]));
    expect(ov.categories).not.toContain("UNSORTED");

    const reamCard = ov.cards.find((c) => c.title.includes("Bond Paper Long"));
    expect(reamCard?.action.type).toBe("APPLY_ITEM_DEFAULTS");
    expect(reamCard?.action.payload).toMatchObject({
      category: "Office Supplies",
      itemType: "Consumable",
      consumptionMode: "OPEN_UNIT",
      unit: "ream"
    });
    expect(reamCard?.reason).toMatch(/ream/i);

    const bottleCard = ov.cards.find((c) => /Isopropyl Alcohol 70% bottle/i.test(c.title));
    expect(bottleCard?.action.payload).toMatchObject({
      itemType: "Consumable",
      consumptionMode: "OPEN_UNIT",
      unit: "bottle"
    });

    const histCard = ov.cards.find((c) => c.action.payload.itemId === histItem.id);
    expect(histCard?.confidence).toBe("HIGH");
    expect(histCard?.action.payload).toMatchObject({
      itemType: "Consumable",
      consumptionMode: "OPEN_UNIT"
    });
    expect(histCard?.reason).toMatch(/open unit/i);
  });

  it("classifies UNSORTED, NEEDS_REVIEW, and needs_review=1 items with sibling voting and synonyms", async () => {
    const now = new Date().toISOString();
    // Seed classified siblings
    expect((await as("/api/staff/items", "POST", {
      name: "Wireless Microphone A", category: "AV Equipment", itemType: "Loanable",
      status: "ACTIVE", reorderThreshold: 0, lendingAudience: "USC_STAFF_ONLY",
      unit: "unit", openingQuantity: 2
    })).status).toBe(201);
    expect((await as("/api/staff/items", "POST", {
      name: "Wireless Microphone B", category: "AV Equipment", itemType: "Loanable",
      status: "ACTIVE", reorderThreshold: 0, lendingAudience: "USC_STAFF_ONLY",
      unit: "unit", openingQuantity: 2
    })).status).toBe(201);

    // Seed an unsorted, unclassified item matching via synonym ("mic" -> "microphone")
    sqlite.prepare(`INSERT INTO items(id, name, category, item_type, consumption_mode, unit, status, needs_review, updated_at)
      VALUES('ITM-MIC-3', 'Lapel Mic Backup', 'UNSORTED', 'NEEDS_REVIEW', 'WHOLE_UNIT', 'piece', 'ACTIVE', 1, ?)`)
      .run(now);

    // Seed a needs_review=1 item with knowledge hint (no siblings needed)
    sqlite.prepare(`INSERT INTO items(id, name, category, item_type, consumption_mode, unit, status, needs_review, updated_at)
      VALUES('ITM-SPRAY-1', 'Spray Paint Matte Black', 'SCHOOL SUPPLIES', 'NEEDS_REVIEW', 'WHOLE_UNIT', 'piece', 'ACTIVE', 1, ?)`)
      .run(now);

    const ovRes = await as("/api/staff/assist/consolidation");
    expect(ovRes.status).toBe(200);
    const ov = await ovRes.json() as {
      cards: Array<{ id: string; reason?: string; action: { type: string; payload: Record<string, unknown> } }>;
    };

    const micCard = ov.cards.find((c) => c.action.payload.itemId === "ITM-MIC-3");
    expect(micCard).toBeTruthy();
    expect(micCard?.action.payload).toMatchObject({
      category: "AV Equipment",
      itemType: "Loanable",
      consumptionMode: "WHOLE_UNIT"
    });

    const sprayCard = ov.cards.find((c) => c.action.payload.itemId === "ITM-SPRAY-1");
    expect(sprayCard).toBeTruthy();
    expect(sprayCard?.action.payload).toMatchObject({
      category: "SCHOOL SUPPLIES",
      itemType: "Consumable",
      consumptionMode: "OPEN_UNIT",
      unit: "can"
    });
  });

  it("supports staff overrides on APPLY_ITEM_DEFAULTS and NORMALIZE_CATEGORY with overridden audit logging", async () => {
    const now = new Date().toISOString();
    expect((await as("/api/staff/items", "POST", {
      name: "Ballpen Blue", category: "Office Supplies", itemType: "Consumable",
      status: "ACTIVE", reorderThreshold: 0, lendingAudience: "NOT_AVAILABLE_FOR_LENDING",
      unit: "piece", openingQuantity: 10
    })).status).toBe(201);
    expect((await as("/api/staff/items", "POST", {
      name: "Binder Clips", category: "Office Supply", itemType: "Consumable",
      status: "ACTIVE", reorderThreshold: 0, lendingAudience: "NOT_AVAILABLE_FOR_LENDING",
      unit: "box", openingQuantity: 4
    })).status).toBe(201);

    sqlite.prepare(`INSERT INTO items(id, name, category, item_type, consumption_mode, unit, status, needs_review, updated_at)
      VALUES('ITM-PEN-REV', 'Ballpen Gel', 'UNSORTED', 'NEEDS_REVIEW', 'WHOLE_UNIT', 'piece', 'ACTIVE', 1, ?)`)
      .run(now);

    const ovRes = await as("/api/staff/assist/consolidation");
    const ov = await ovRes.json() as {
      cards: Array<{ id: string; action: { type: string; payload: Record<string, unknown> } }>;
    };

    const defaultsCard = ov.cards.find((c) => c.action.payload.itemId === "ITM-PEN-REV")!;
    expect(defaultsCard).toBeTruthy();

    // Staff edits recommendation before applying
    const applyRes = await as("/api/staff/assist/consolidation/apply", "POST", {
      type: defaultsCard.action.type,
      id: defaultsCard.id,
      payload: defaultsCard.action.payload,
      overrides: {
        category: "Stationery",
        itemType: "Consumable",
        consumptionMode: "OPEN_UNIT",
        unit: "box"
      }
    });
    expect(applyRes.status).toBe(200);
    expect(await applyRes.json()).toMatchObject({ ok: true, applied: 1, overridden: true });

    const updatedItem = sqlite.prepare("SELECT category, item_type AS itemType, consumption_mode AS consumptionMode, unit, needs_review AS needsReview FROM items WHERE id = 'ITM-PEN-REV'")
      .get() as { category: string; itemType: string; consumptionMode: string; unit: string; needsReview: number };
    expect(updatedItem).toEqual({
      category: "Stationery",
      itemType: "Consumable",
      consumptionMode: "OPEN_UNIT",
      unit: "box",
      needsReview: 0
    });

    const itemAudit = sqlite.prepare("SELECT details_json AS details FROM audit_log WHERE action = 'ASSIST_ITEM_DEFAULTS_APPLIED' AND entity_id = 'ITM-PEN-REV' ORDER BY created_at DESC LIMIT 1")
      .get() as { details: string };
    expect(JSON.parse(itemAudit.details)).toMatchObject({
      overridden: true,
      category: "Stationery",
      consumptionMode: "OPEN_UNIT",
      unit: "box",
      original: {
        category: "Office Supplies"
      }
    });

    // Staff overrides NORMALIZE_CATEGORY target
    const catCard = ov.cards.find((c) => c.action.type === "NORMALIZE_CATEGORY")!;
    const catRes = await as("/api/staff/assist/consolidation/apply", "POST", {
      type: catCard.action.type,
      id: catCard.id,
      payload: catCard.action.payload,
      overrides: { to: "Desk Supplies" }
    });
    expect(catRes.status).toBe(200);
    expect(await catRes.json()).toMatchObject({ ok: true, overridden: true });

    const catAudit = sqlite.prepare("SELECT details_json AS details FROM audit_log WHERE action = 'ASSIST_CATEGORY_CONSOLIDATED' AND entity_id = 'Desk Supplies' ORDER BY created_at DESC LIMIT 1")
      .get() as { details: string };
    expect(JSON.parse(catAudit.details)).toMatchObject({
      from: "Office Supply",
      to: "Desk Supplies",
      overridden: true,
      original: { to: "Office Supplies" }
    });
  });

  it("rejects invalid overrides cleanly", async () => {
    const basePayload = { itemId: "ITM-1", category: "Office Supplies", itemType: "Consumable", consumptionMode: "WHOLE_UNIT", unit: "piece" };

    // Loanable cannot be OPEN_UNIT
    expect((await as("/api/staff/assist/consolidation/apply", "POST", {
      type: "APPLY_ITEM_DEFAULTS", id: "defaults:ITM-1", payload: basePayload,
      overrides: { itemType: "Loanable", consumptionMode: "OPEN_UNIT" }
    })).status).toBe(400);

    // Invalid itemType
    expect((await as("/api/staff/assist/consolidation/apply", "POST", {
      type: "APPLY_ITEM_DEFAULTS", id: "defaults:ITM-1", payload: basePayload,
      overrides: { itemType: "Magic" }
    })).status).toBe(400);

    // Invalid consumptionMode
    expect((await as("/api/staff/assist/consolidation/apply", "POST", {
      type: "APPLY_ITEM_DEFAULTS", id: "defaults:ITM-1", payload: basePayload,
      overrides: { consumptionMode: "PARTIAL" }
    })).status).toBe(400);

    // UNSORTED category rejected
    expect((await as("/api/staff/assist/consolidation/apply", "POST", {
      type: "APPLY_ITEM_DEFAULTS", id: "defaults:ITM-1", payload: basePayload,
      overrides: { category: "UNSORTED" }
    })).status).toBe(400);

    // Blank unit rejected
    expect((await as("/api/staff/assist/consolidation/apply", "POST", {
      type: "APPLY_ITEM_DEFAULTS", id: "defaults:ITM-1", payload: basePayload,
      overrides: { unit: "   " }
    })).status).toBe(400);

    // Non-object overrides rejected
    expect((await as("/api/staff/assist/consolidation/apply", "POST", {
      type: "APPLY_ITEM_DEFAULTS", id: "defaults:ITM-1", payload: basePayload,
      overrides: "invalid"
    })).status).toBe(400);
  });

  it("keeps dismissed suggestions accessible via dismissedCards and supports RESTORE, RESTORE_ALL, and APPLY_BATCH", async () => {
    const before = await (await as("/api/staff/assist/consolidation")).json() as {
      counts: { total: number; dismissed: number };
      cards: Array<{ id: string; action: { type: string; payload: Record<string, unknown> } }>;
      dismissedCards: Array<{ id: string }>;
    };
    const applicable = before.cards.filter((c) => c.action.type !== "REVIEW_ITEM");
    expect(applicable.length).toBeGreaterThanOrEqual(2);

    const first = applicable[0]!;
    const second = applicable[1]!;

    // Dismiss first card -> moves to dismissedCards
    expect((await as("/api/staff/assist/consolidation/apply", "POST", { type: "DISMISS", id: first.id })).status).toBe(200);
    const afterDismiss = await (await as("/api/staff/assist/consolidation")).json() as {
      counts: { total: number; dismissed: number };
      cards: Array<{ id: string }>;
      dismissedCards: Array<{ id: string }>;
    };
    expect(afterDismiss.cards.some((c) => c.id === first.id)).toBe(false);
    expect(afterDismiss.dismissedCards.some((c) => c.id === first.id)).toBe(true);
    expect(afterDismiss.counts.dismissed).toBeGreaterThanOrEqual(1);

    // Restore first card -> reappears in active cards
    expect((await as("/api/staff/assist/consolidation/apply", "POST", { type: "RESTORE", id: first.id })).status).toBe(200);
    const afterRestore = await (await as("/api/staff/assist/consolidation")).json() as {
      cards: Array<{ id: string }>;
      dismissedCards: Array<{ id: string }>;
    };
    expect(afterRestore.cards.some((c) => c.id === first.id)).toBe(true);
    expect(afterRestore.dismissedCards.some((c) => c.id === first.id)).toBe(false);

    // Dismiss both, then RESTORE_ALL
    await as("/api/staff/assist/consolidation/apply", "POST", { type: "DISMISS", id: first.id });
    await as("/api/staff/assist/consolidation/apply", "POST", { type: "DISMISS", id: second.id });
    const restoreAllRes = await as("/api/staff/assist/consolidation/apply", "POST", { type: "RESTORE_ALL" });
    expect(restoreAllRes.status).toBe(200);
    const afterRestoreAll = await (await as("/api/staff/assist/consolidation")).json() as {
      counts: { dismissed: number };
      dismissedCards: Array<{ id: string }>;
    };
    expect(afterRestoreAll.counts.dismissed).toBe(0);
    expect(afterRestoreAll.dismissedCards).toHaveLength(0);

    // APPLY_BATCH applies multiple selected cards in one request
    const batchRes = await as("/api/staff/assist/consolidation/apply", "POST", {
      type: "APPLY_BATCH",
      items: [
        { type: first.action.type, id: first.id, payload: first.action.payload },
        { type: second.action.type, id: second.id, payload: second.action.payload }
      ]
    });
    expect(batchRes.status).toBe(200);
    expect(await batchRes.json()).toMatchObject({ ok: true, applied: 2, failed: 0 });
  });
});
