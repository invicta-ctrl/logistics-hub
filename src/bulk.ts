import { BULK_LIMIT, CONSUMPTION_MODES, ITEM_STATUSES, STOCK_AREAS, UNSORTED_CATEGORY } from "./catalog-policy";
import { type Actor, BUMP_REVISION, InputError, audit, currentItemSQL, guarded, pathsOf, text, usablePlace } from "./inventory";
import { LOCATION_ID } from "./location-tree";

/*
 * Bulk edits of item details (Items → Select). Only metadata: a place, a category, a stock area, type (Loanable/Consumable),
 * status, or "reviewed" — or any combination of those at once via `MULTI`. Quantity is never touched here (it belongs to
 * movements and counts), and nothing is deleted. Each item is written with the version the browser showed, so an item someone
 * else changed meanwhile is skipped and named, never overwritten; every changed item gets its own audit entry.
 */

export const BULK_ACTIONS = ["MOVE", "CATEGORY", "STOCK_AREA", "REVIEWED", "ITEM_TYPE", "STATUS", "MULTI"] as const;
type BulkAction = typeof BULK_ACTIONS[number];
const ITEM_ID = /^ITM-[A-Za-z0-9-]{1,24}$/;
const EDITABLE_TYPES = ["Loanable", "Consumable"] as const;

type Row = {
  id: string;
  name: string;
  itemType: string;
  consumptionMode: string;
  category: string;
  stockArea: string | null;
  locationId: string | null;
  status: string;
  needsReview: number;
  updatedAt: string | null;
};
export type Skipped = { id: string; name: string; reason: string };

type MultiSpec = {
  locationId?: string;
  category?: string;
  stockArea?: string;
  itemType?: string;
  consumptionMode?: string;
  status?: string;
  markReviewed?: boolean;
};

async function parseCategoryValue(db: D1Database, raw: unknown): Promise<string> {
  const value = text({ value: raw }, "value", "Category", 100, true)!;
  if (value.toUpperCase() === UNSORTED_CATEGORY) throw new InputError(400, "Choose a real category.");
  return await db.prepare("SELECT category FROM items WHERE category = ? COLLATE NOCASE ORDER BY category = ? DESC LIMIT 1").bind(value, value).first<string>("category") ?? value;
}

export async function bulkUpdate(db: D1Database, actor: Actor, input: unknown) {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (typeof body.action !== "string" || !(BULK_ACTIONS as readonly string[]).includes(body.action)) throw new InputError(400, "Choose what to change.");
  const action = body.action as BulkAction;
  const list = body.items;
  if (!Array.isArray(list) || !list.length || list.length > BULK_LIMIT) throw new InputError(400, `Select from 1 to ${BULK_LIMIT} items at a time.`);
  const wanted = new Map<string, string | null>();
  for (const entry of list) {
    const { id, updatedAt } = (entry ?? {}) as { id?: unknown; updatedAt?: unknown };
    if (typeof id !== "string" || !ITEM_ID.test(id) || (updatedAt !== null && typeof updatedAt !== "string")) throw new InputError(400, "Reload the items and try again.");
    wanted.set(id, updatedAt as string | null);
  }

  const spec: MultiSpec = {};
  if (action === "MOVE") {
    if (typeof body.value !== "string" || !LOCATION_ID.test(body.value)) throw new InputError(400, "Choose the place to move them to.");
    await usablePlace(db, body.value);
    spec.locationId = body.value;
  } else if (action === "CATEGORY") {
    spec.category = await parseCategoryValue(db, body.value);
  } else if (action === "STOCK_AREA") {
    if (typeof body.value !== "string" || !(STOCK_AREAS as readonly string[]).includes(body.value)) throw new InputError(400, "Choose a stock area.");
    spec.stockArea = body.value;
  } else if (action === "ITEM_TYPE") {
    if (typeof body.value !== "string" || !(EDITABLE_TYPES as readonly string[]).includes(body.value)) throw new InputError(400, "Choose Borrow (Loanable) or Take (Consumable).");
    spec.itemType = body.value;
    if (body.value === "Loanable") spec.consumptionMode = "WHOLE_UNIT";
    else if (typeof body.consumptionMode === "string" && (CONSUMPTION_MODES as readonly string[]).includes(body.consumptionMode)) spec.consumptionMode = body.consumptionMode;
  } else if (action === "STATUS") {
    if (typeof body.value !== "string" || !(ITEM_STATUSES as readonly string[]).includes(body.value)) throw new InputError(400, "Choose a valid status.");
    spec.status = body.value;
  } else if (action === "REVIEWED") {
    spec.markReviewed = true;
  } else if (action === "MULTI") {
    const changes = (body.changes && typeof body.changes === "object" ? body.changes : null) as Record<string, unknown> | null;
    if (!changes) throw new InputError(400, "Choose at least one field to update.");
    if (typeof changes.locationId === "string" && changes.locationId) {
      if (!LOCATION_ID.test(changes.locationId)) throw new InputError(400, "Choose a valid place.");
      await usablePlace(db, changes.locationId);
      spec.locationId = changes.locationId;
    }
    if (typeof changes.category === "string" && changes.category.trim()) {
      spec.category = await parseCategoryValue(db, changes.category);
    }
    if (typeof changes.stockArea === "string" && changes.stockArea) {
      if (!(STOCK_AREAS as readonly string[]).includes(changes.stockArea)) throw new InputError(400, "Choose a valid stock area.");
      spec.stockArea = changes.stockArea;
    }
    if (typeof changes.itemType === "string" && changes.itemType) {
      if (!(EDITABLE_TYPES as readonly string[]).includes(changes.itemType)) throw new InputError(400, "Choose Borrow (Loanable) or Take (Consumable).");
      spec.itemType = changes.itemType;
      if (changes.itemType === "Loanable") spec.consumptionMode = "WHOLE_UNIT";
      else if (typeof changes.consumptionMode === "string" && (CONSUMPTION_MODES as readonly string[]).includes(changes.consumptionMode)) spec.consumptionMode = changes.consumptionMode;
    }
    if (typeof changes.status === "string" && changes.status) {
      if (!(ITEM_STATUSES as readonly string[]).includes(changes.status)) throw new InputError(400, "Choose a valid status.");
      spec.status = changes.status;
    }
    if (changes.markReviewed === true) spec.markReviewed = true;
    if (!Object.keys(spec).length) throw new InputError(400, "Choose at least one field to update.");
  }

  const ids = [...wanted.keys()];
  const { results } = await db.prepare(`SELECT id, name, item_type AS itemType, consumption_mode AS consumptionMode, category, stock_area AS stockArea, location_id AS locationId, status, needs_review AS needsReview, updated_at AS updatedAt
    FROM items WHERE id IN (${ids.map(() => "?").join(",")}) AND ${currentItemSQL("items.id")}`).bind(...ids).all<Row>();
  const rows = new Map(results.map((row) => [row.id, row]));
  const places = spec.locationId ? await pathsOf(db, [spec.locationId, ...results.map((row) => row.locationId)]) : new Map<string, string>();

  const skipped: Skipped[] = [];
  let unchanged = 0;
  const writes: Array<{ row: Row; sets: string[]; binds: Array<string | number>; detail: Record<string, unknown> }> = [];

  for (const id of ids) {
    const row = rows.get(id);
    if (!row) { skipped.push({ id, name: id, reason: "It is no longer in the current catalog." }); continue; }
    if (row.updatedAt !== wanted.get(id)) { skipped.push({ id, name: row.name, reason: "Someone else changed it meanwhile." }); continue; }

    const sets: string[] = [];
    const binds: Array<string | number> = [];
    const detail: Record<string, unknown> = {};

    if (spec.locationId && row.locationId !== spec.locationId) {
      sets.push("location_id = ?");
      binds.push(spec.locationId);
      detail.storageLocation = { from: places.get(row.locationId ?? "") ?? null, to: places.get(spec.locationId) ?? null };
    }
    if (spec.category && row.category !== spec.category) {
      sets.push("category = ?");
      binds.push(spec.category);
      detail.category = { from: row.category, to: spec.category };
    }
    if (spec.stockArea && (row.stockArea ?? "Inventory") !== spec.stockArea) {
      sets.push("stock_area = ?");
      binds.push(spec.stockArea);
      detail.stockArea = { from: row.stockArea, to: spec.stockArea };
    }
    if (spec.itemType) {
      if (row.itemType !== spec.itemType) {
        sets.push("item_type = ?");
        binds.push(spec.itemType);
        detail.itemType = { from: row.itemType, to: spec.itemType };
      }
      if (spec.consumptionMode && row.consumptionMode !== spec.consumptionMode) {
        sets.push("consumption_mode = ?");
        binds.push(spec.consumptionMode);
        detail.consumptionMode = { from: row.consumptionMode, to: spec.consumptionMode };
      }
    }
    if (spec.status && row.status !== spec.status) {
      sets.push("status = ?");
      binds.push(spec.status);
      detail.status = { from: row.status, to: spec.status };
    }
    if (spec.markReviewed && row.needsReview !== 0) {
      const nextType = spec.itemType ?? row.itemType;
      const nextCat = spec.category ?? row.category;
      if (nextType === "NEEDS_REVIEW") {
        if (!sets.length) { skipped.push({ id, name: row.name, reason: "Choose Borrow or Take for it first." }); continue; }
      } else if (nextCat === UNSORTED_CATEGORY) {
        if (!sets.length) { skipped.push({ id, name: row.name, reason: "Choose its category first." }); continue; }
      } else {
        sets.push("needs_review = ?");
        binds.push(0);
        detail.needsReview = { from: true, to: false };
      }
    }

    if (!sets.length) unchanged += 1;
    else writes.push({ row, sets, binds, detail });
  }

  let applied = 0;
  if (writes.length) {
    const now = new Date().toISOString();
    const batch = crypto.randomUUID();
    const statements = writes.flatMap(({ row, sets, binds, detail }) => [
      db.prepare(`UPDATE items SET ${sets.join(", ")}, updated_at = ? WHERE id = ? AND updated_at IS ? AND ${currentItemSQL("items.id")}`)
        .bind(...binds, now, row.id, row.updatedAt),
      audit(db, actor.accountId, "ITEM_UPDATED", "ITEM", row.id, { ...detail, bulk: { id: batch, items: writes.length } }, true)
    ]);
    const done = await guarded(db.batch([...statements, db.prepare(BUMP_REVISION)]));
    writes.forEach(({ row }, index) => {
      if (done[index * 2]!.meta.changes) applied += 1;
      else skipped.push({ id: row.id, name: row.name, reason: "Someone else changed it meanwhile." });
    });
  }
  return { applied, unchanged, skipped };
}
