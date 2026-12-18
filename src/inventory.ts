import { SENTINEL, utc } from "./activity";
import { itemIconKey, resolveItemIcon } from "./item-icons";
import { LOCATION_ID } from "./location-tree";
import { MAX_LINKS } from "./relation-policy";
import { formatItemName, UNSORTED_CATEGORY, CONSUMPTION_MODES, ITEM_STATUSES, ITEM_TYPES, LENDING_AUDIENCES, MOVEMENT_REASONS, OPEN_REORDER_STATUSES, LISTABLE_ITEM_TYPES, PUBLIC_LENDING_AUDIENCES, STOCK_AREAS, isListedForLending, listingGaps } from "./catalog-policy";

export class InputError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export type Actor = { accountId: string };

type ItemRow = {
  id: string; name: string; aliases: string | null; category: string; itemType: string; unit: string; status: string; needsReview: number;
  lendingAudience: string; onHand: number; reorderThreshold: number; locationId: string | null; notes: string | null; updatedAt: string | null;
  stockArea: string | null; expiresOn: string | null; consumptionMode: string; model: string | null; serialNumber: string | null; visualType: "SYSTEM_ICON" | "PHOTO" | null; iconKey: string | null;
};

const ITEM_COLUMNS = `i.id, i.name, i.aliases, i.category, i.item_type AS itemType, i.unit, i.status, i.needs_review AS needsReview,
 i.lending_audience AS lendingAudience, COALESCE(b.on_hand, 0) AS onHand, i.reorder_threshold AS reorderThreshold,
 i.location_id AS locationId, i.notes, i.updated_at AS updatedAt,
 i.stock_area AS stockArea, i.expires_on AS expiresOn, i.consumption_mode AS consumptionMode, i.model, i.serial_number AS serialNumber, i.visual_type AS visualType, i.icon_key AS iconKey`;
export const BUMP_REVISION = "UPDATE catalog_revision SET value = value + 1 WHERE id = 1";
/*
 * One item's balance from its own ledger rows, read through the item index (V1.16.4 §4.8). The inventory_balances view sums every
 * item's ledger first whenever it is LEFT JOINed or joined through another key (a movement's or a kit's item), so a read about one
 * item uses these instead; lists still read the view, once. Each equals the view's figure for that item, superseded and migrated
 * rows included, and a test holds them to it. `ledger` is the subquery's own alias, so an outer `m` or `l` is never captured.
 */
const POSTED_SUM = (also = "") => `COALESCE(SUM(CASE WHEN ledger.status = 'POSTED'${also} THEN ledger.signed_quantity ELSE 0 END), 0)`;
/** The on-hand of the item `item` names (a column or a bound parameter). */
export const onHandOf = (item: string) => `(SELECT ${POSTED_SUM()} FROM inventory_movements ledger WHERE ledger.item_id = ${item})`;
/** The migrated part of that on-hand (the view's `migrated_on_hand`). */
export const migratedOnHandOf = (item: string) => `(SELECT ${POSTED_SUM(" AND ledger.imported_from IS NOT NULL")} FROM inventory_movements ledger WHERE ledger.item_id = ${item})`;
/** The view's row for the one item bound as `item`, to join as `b`: always one row, so an item with no movements has 0 on hand. */
export const balanceOf = (item: string) => `(SELECT ${item} AS id, ${POSTED_SUM()} AS on_hand, ${POSTED_SUM(" AND ledger.imported_from IS NOT NULL")} AS migrated_on_hand
  FROM inventory_movements ledger WHERE ledger.item_id = ${item})`;
/**
 * History is shown in business order: migrated rows keep their import order, then everything
 * recorded in the Hub in the order it happened (a phone that synced late slots into place).
 * julianday() compares the migrated "+08:00" and the Hub's "Z" timestamps correctly.
 */
export const HISTORY_ORDER = "CASE WHEN m.imported_from IS NULL THEN julianday(m.created_at) ELSE 0 END, m.rowid";
/** A physical count this close to a movement (either side, in days) may or may not have seen it. */
export const COUNT_TOLERANCE_DAYS = 5 / (24 * 60);
/**
 * Status for a movement that happened at `at` but is only being recorded now (a phone that was
 * offline). A physical count recorded after it already observed its effect, so it is kept as
 * evidence but excluded from on-hand. Evaluated inside the INSERT, so a count saved a moment
 * earlier is always seen.
 */
export const countAwareStatus = (item: string, at: string) => `CASE WHEN EXISTS (SELECT 1 FROM inventory_movements c
  WHERE c.item_id = ${item} AND c.movement_type = 'COUNT_ADJUSTMENT' AND c.status = 'POSTED' AND c.imported_from IS NULL
    AND julianday(c.created_at) > julianday(${at}) + ${COUNT_TOLERANCE_DAYS}) THEN 'SUPERSEDED' ELSE 'POSTED' END`;
/** Who recorded something: a staff member's name, or "Self-Service" for a phone (actor id SELF_SERVICE). */
export const actorName = (account: string, actorId: string) => `COALESCE(${account}.display_name, CASE ${actorId} WHEN 'SELF_SERVICE' THEN 'Self-Service' END)`;
/** One loan as staff see it; the photo is served separately and never inlined. */
export const LOAN_COLUMNS = `SELECT l.id, l.item_id AS itemId, i.name AS itemName, i.unit, l.quantity, l.purpose, l.borrower_name AS borrowerName,
  l.student_id AS studentId, l.photo_key <> '' AS hasPhoto, l.reason, l.return_by AS returnBy, l.status, l.return_note AS returnNote, l.created_at AS createdAt,
  l.closed_at AS closedAt, ${actorName("c", "l.created_by")} AS createdBy, ${actorName("x", "l.closed_by")} AS closedBy
  FROM loans l JOIN items i ON i.id = l.item_id LEFT JOIN staff_accounts c ON c.id = l.created_by LEFT JOIN staff_accounts x ON x.id = l.closed_by`;
const OPEN_REORDERS = [...OPEN_REORDER_STATUSES].map((status) => `'${status}'`).join(",");

/** The database's refusals that keep open units within stock (migration 0017), in the words staff read. */
export async function guarded<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("open_units_exceed_on_hand")) throw new InputError(409, "That would leave fewer units on hand than are open. Mark an open unit empty or correct the open units first.");
    if (message.includes("open_units_block_change")) throw new InputError(409, "This item has open units. Mark them empty or correct them before changing how it is used, its type, or making it inactive.");
    if (message.includes("open_unit_closed")) throw new InputError(409, "That unit is no longer open. Refresh to see the latest.");
    if (message.includes("location_inactive")) throw new InputError(409, "That place is inactive, so items cannot be kept there. Choose another place.");
    throw error;
  }
}

/** An item's open units, oldest first, with who opened them. */
export function openUnitsOf(db: D1Database, itemId: string): D1PreparedStatement {
  return db.prepare(`SELECT o.id, o.opened_at AS openedAt, COALESCE(a.display_name, 'Staff') AS openedBy, o.condition, o.condition_at AS conditionAt
    FROM open_units o LEFT JOIN staff_accounts a ON a.id = o.opened_by WHERE o.item_id = ? AND o.closed_at IS NULL ORDER BY o.opened_at, o.id`).bind(itemId);
}

export async function catalogRevision(db: D1Database): Promise<number> {
  return (await db.prepare("SELECT value FROM catalog_revision WHERE id = 1").first<number>("value")) ?? 0;
}

export function distinct(values: Array<string | null>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].sort((a, b) => a.localeCompare(b));
}

type PublicCatalogRow = Pick<ItemRow, "id" | "name" | "aliases" | "category" | "unit" | "itemType" | "status" | "needsReview" | "lendingAudience" | "onHand" | "visualType" | "iconKey"> & { photoId: string | null };

export async function publicCatalog(db: D1Database) {
  // The WHERE clause and isListedForLending() both enforce the listing policy:
  // unlisted rows never leave D1, and the DTO is filtered again in code.
  // Read the ledger through its item index for each listed record. The balance view would total the whole inventory first.
  const audiences = [...PUBLIC_LENDING_AUDIENCES];
  const { results } = await db.prepare(`SELECT i.id, i.name, i.aliases, i.category, i.unit, i.item_type AS itemType, i.status, i.needs_review AS needsReview,
    i.lending_audience AS lendingAudience, ${onHandOf("i.id")} AS onHand, i.visual_type AS visualType, i.icon_key AS iconKey, p.media_id AS photoId
    FROM items i LEFT JOIN item_media p ON p.item_id = i.id
    WHERE i.status = 'ACTIVE' AND i.needs_review = 0 AND i.item_type IN (${[...LISTABLE_ITEM_TYPES].map(() => "?").join(",")}) AND i.lending_audience IN (${audiences.map(() => "?").join(",")})
    ORDER BY i.name COLLATE NOCASE`).bind(...LISTABLE_ITEM_TYPES, ...audiences).all<PublicCatalogRow>();
  const items = results.filter(isListedForLending).map((row) => ({
    id: row.id,
    name: formatItemName(row.name),
    category: row.category,
    unit: row.unit,
    itemType: row.itemType,
    available: Math.max(0, row.onHand),
    audience: row.lendingAudience,
    // The id of the item's photo, if it has one: the thumbnail is public (src/item-media.ts, publicThumb), the large picture is not.
    photo: row.visualType === "SYSTEM_ICON" ? null : row.photoId,
    iconKey: resolveItemIcon(row).key
  }));
  return { items, categories: distinct(items.map((item) => item.category)) };
}

type StaffRow = ItemRow & { lastCountedAt: string | null; migrationDelta: number | null; reorderStatus: string | null; onLoan: number; openUnits: number; openCondition: string | null; photoId: string | null; openReports: number; legacyLocation: string | null; photoHash: string | null };

export async function staffInventory(db: D1Database) {
  // lastCountedAt counts only physical counts recorded in the Hub, not migrated rows.
  const { results } = await db.prepare(`SELECT ${ITEM_COLUMNS}, b.migration_delta AS migrationDelta,
      (SELECT MAX(m.created_at) FROM inventory_movements m WHERE m.item_id = i.id AND m.movement_type = 'COUNT_ADJUSTMENT' AND m.imported_from IS NULL) AS lastCountedAt,
      (SELECT r.status FROM reorders r WHERE r.item_id = i.id AND r.status IN (${OPEN_REORDERS})) AS reorderStatus,
      (SELECT COALESCE(SUM(l.quantity), 0) FROM loans l WHERE l.item_id = i.id AND l.status = 'OUT') AS onLoan,
      (SELECT COUNT(*) FROM open_units o WHERE o.item_id = i.id AND o.closed_at IS NULL) AS openUnits,
      (SELECT COUNT(*) FROM location_reports r WHERE r.item_id = i.id AND r.resolved_at IS NULL) AS openReports,
      CASE WHEN i.location_id IS NULL AND trim(i.storage_location) <> '' THEN trim(i.storage_location) END AS legacyLocation,
      (SELECT o.condition FROM open_units o WHERE o.item_id = i.id AND o.closed_at IS NULL ORDER BY CASE o.condition WHEN 'LOW' THEN 0 WHEN 'HALF' THEN 1 WHEN 'PLENTY' THEN 2 ELSE 3 END LIMIT 1) AS openCondition,
      p.media_id AS photoId, p.dhash AS photoHash
    FROM items i LEFT JOIN inventory_balances b ON b.id = i.id LEFT JOIN item_media p ON p.item_id = i.id
    WHERE ${currentItemSQL()} ORDER BY i.name COLLATE NOCASE`).all<StaffRow>();
  const items = results.map((row) => ({
    id: row.id, name: formatItemName(row.name), aliases: row.aliases, category: row.category, itemType: row.itemType, unit: row.unit, status: row.status,
    needsReview: row.needsReview === 1, lendingAudience: row.lendingAudience, onHand: row.onHand, updatedAt: row.updatedAt,
    reorderThreshold: row.reorderThreshold, locationId: row.locationId, legacyLocation: row.legacyLocation, openReports: row.openReports, listed: isListedForLending(row),
    stockArea: row.stockArea, expiresOn: row.expiresOn, lastCountedAt: row.lastCountedAt, reorderStatus: row.reorderStatus, onLoan: row.onLoan,
    consumptionMode: row.consumptionMode, openUnits: row.openUnits, openCondition: row.openCondition, photoId: row.photoId, photoHash: row.photoHash, visualType: row.visualType, iconKey: row.iconKey,
    model: row.model, serialNumber: row.serialNumber,
    // The legacy quantity is doubtful (migration discrepancy or a VERIFY record) until someone counts it.
    countNeeded: row.status !== "INACTIVE" && !row.lastCountedAt && ((row.migrationDelta ?? 0) !== 0 || row.status === "VERIFY")
  }));
  // Existing values feed the pickers, so staff reuse a spelling instead of inventing a near-duplicate. Places come with the answer (worker.ts).
  return {
    items,
    categories: distinct(results.map((row) => row.category).filter((category) => category !== UNSORTED_CATEGORY)),
    units: distinct(results.map((row) => row.unit))
  };
}

type AuditRow = { id: string; at: string; sortAt: string; action: string; details: string | null; actor: string | null };

/** History entries per page in an item's sheet (V1.16.4 §4.3); Activity remains the full log. */
const HISTORY_PAGE = 50;
/** Where a history page ends: the one time of its oldest entry (activity.ts `utc`) and that entry's id. */
export type HistoryCursor = { at: string; id: string };
type Keyed = { sortAt: string; id: string };
const olderThan = (a: Keyed, b: Keyed) => a.sortAt < b.sortAt || (a.sortAt === b.sortAt && a.id < b.id);

/**
 * One page of an item's history, older than `before` (or the newest): its movements and its audit entries, each newest first by the
 * one time and then id, one row more than a page so a fuller stream shows. The before → after figures are summed over the whole ledger
 * in HISTORY_ORDER, whatever the page.
 */
function historyStatements(db: D1Database, id: string, before: HistoryCursor | null): [D1PreparedStatement, D1PreparedStatement] {
  const older = (time: string, key: string) => `(?2 IS NULL OR ${time} < ?2 OR (${time} = ?2 AND ${key} < ?3))`;
  return [
    db.prepare(`SELECT * FROM (SELECT m.id, m.created_at AS createdAt, ${utc("m.created_at")} AS sortAt, m.movement_type AS movementType, m.signed_quantity AS signedQuantity, m.status,
      m.notes, m.reason, m.related_entity_type AS related, ${actorName("a", "m.actor_user_id")} AS actor,
      COALESCE(l.borrower_name, s.person_name) AS borrower, l.purpose,
      SUM(CASE WHEN m.status = 'POSTED' THEN m.signed_quantity ELSE 0 END) OVER (ORDER BY ${HISTORY_ORDER}) AS afterQuantity
      FROM inventory_movements m LEFT JOIN staff_accounts a ON a.id = m.actor_user_id
      LEFT JOIN loans l ON m.related_entity_type = 'LOAN' AND l.id = m.related_entity_id
      LEFT JOIN self_service_events s ON m.related_entity_type = 'SELF_SERVICE' AND s.id = m.related_entity_id WHERE m.item_id = ?1) h
      WHERE ${older("h.sortAt", "h.id")} ORDER BY h.sortAt DESC, h.id DESC LIMIT ${HISTORY_PAGE + 1}`).bind(id, before?.at ?? null, before?.id ?? null),
    db.prepare(`SELECT l.id, l.created_at AS at, ${utc("l.created_at")} AS sortAt, l.action, l.details_json AS details, ${actorName("a", "l.actor_user_id")} AS actor FROM audit_log l
      LEFT JOIN staff_accounts a ON a.id = l.actor_user_id WHERE l.entity_type = 'ITEM' AND l.entity_id = ?1 AND ${older(utc("l.created_at"), "l.id")}
      ORDER BY sortAt DESC, l.id DESC LIMIT ${HISTORY_PAGE + 1}`).bind(id, before?.at ?? null, before?.id ?? null)
  ];
}

/**
 * The two streams as one page with no gap: when either had more than a page, the page ends at the later of the two last rows, so
 * nothing older than that is shown until the next page, which starts just below it.
 */
function historyPage<M extends Keyed>(movements: M[], events: AuditRow[]) {
  const edge = [movements, events].filter((rows) => rows.length > HISTORY_PAGE).map((rows) => rows[HISTORY_PAGE - 1]!)
    .reduce<Keyed | null>((later, row) => !later || olderThan(later, row) ? row : later, null);
  const keep = <T extends Keyed>(rows: T[]) => rows.slice(0, HISTORY_PAGE).filter((row) => !edge || !olderThan(row, edge));
  return {
    movements: keep(movements),
    // Parsed here so the browser renders sentences, never raw JSON.
    events: keep(events).map((event) => {
      let details: Record<string, unknown> = {};
      if (event.details) { try { details = JSON.parse(event.details) as Record<string, unknown>; } catch { details = {}; } }
      return { id: event.id, at: event.at, sortAt: event.sortAt, action: event.action, actor: event.actor, details };
    }),
    next: edge ? { at: edge.sortAt, id: edge.id } : null
  };
}

/** `before=<time>,<id>` from a history page's `next`, checked before it reaches a query. */
export function historyCursor(value: string | null): HistoryCursor {
  const [at = "", id = ""] = (value ?? "").split(",");
  const time = at === SENTINEL || (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(at) && Number.isFinite(Date.parse(at)));
  if (!time || !/^[\w.:-]{1,120}$/.test(id)) throw new InputError(400, "That page marker is not valid. Reload the item.");
  return { at, id };
}

/** The next page of an item's history (V1.16.4 §4.3): one batch, so one wait. */
export async function itemHistory(db: D1Database, id: string, before: HistoryCursor) {
  const [movements, events] = await db.batch(historyStatements(db, id, before));
  return historyPage(movements!.results as Keyed[], events!.results as AuditRow[]);
}

export async function itemDetail(db: D1Database, id: string) {
  const [item, movements, events, loans, units, uses, reports, merged, reorder] = await db.batch([
    db.prepare(`SELECT ${ITEM_COLUMNS}, i.legacy_reported_available_qty AS legacyReportedAvailable, b.migrated_on_hand AS migratedOnHand,
      CASE WHEN i.legacy_reported_available_qty IS NULL THEN NULL ELSE b.migrated_on_hand - i.legacy_reported_available_qty END AS migrationDelta,
      i.legacy_source_sheet AS legacySourceSheet, i.legacy_source_row AS legacySourceRow,
      i.verification_note AS verificationNote, i.imported_from AS importedFrom, p.media_id AS photoId, p.width AS photoWidth, p.height AS photoHeight,
      lp.path AS location, CASE WHEN i.location_id IS NULL AND trim(i.storage_location) <> '' THEN trim(i.storage_location) END AS legacyLocation
      FROM items i LEFT JOIN ${balanceOf("?1")} b ON b.id = i.id LEFT JOIN item_media p ON p.item_id = i.id LEFT JOIN location_paths lp ON lp.id = i.location_id WHERE i.id = ?1`).bind(id),
    ...historyStatements(db, id, null),
    db.prepare(`${LOAN_COLUMNS} WHERE l.item_id = ? ORDER BY l.status = 'OUT' DESC, l.created_at DESC LIMIT 20`).bind(id),
    openUnitsOf(db, id),
    // Two separate measures, never mixed: uses recorded (staff and phones, no stock change) and units used up (each one -1).
    db.prepare(`SELECT (SELECT COUNT(*) FROM audit_log WHERE entity_type = 'ITEM' AND entity_id = ?1 AND action = 'UNIT_USED')
        + (SELECT COUNT(*) FROM self_service_events WHERE item_id = ?1 AND event_type = 'USE' AND applied = 1) AS usesRecorded,
      (SELECT COUNT(*) FROM inventory_movements WHERE item_id = ?1 AND related_entity_type = 'OPEN_UNIT' AND status = 'POSTED') AS unitsEmptied`).bind(id),
    // Open reports first, then the most recent closed ones: attention signals that never change stock or the item's place.
    db.prepare(`SELECT r.id, r.kind, r.source, r.note, r.created_at AS createdAt, r.resolved_at AS resolvedAt, r.resolution_note AS resolutionNote, lp.path AS location,
        CASE r.source WHEN 'SELF_SERVICE' THEN r.reporter_name ELSE a.display_name END AS reportedBy, x.display_name AS resolvedBy
      FROM location_reports r LEFT JOIN staff_accounts a ON a.id = r.reported_by LEFT JOIN staff_accounts x ON x.id = r.resolved_by LEFT JOIN location_paths lp ON lp.id = r.location_id
      WHERE r.item_id = ? ORDER BY r.resolved_at IS NOT NULL, r.created_at DESC, r.id LIMIT 20`).bind(id),
    mergedIntoStatement(db, id),
    // Its open restock entry, if any: a Stock in from the item's sheet offers to close it in the same write (V1.16.4 §4.3).
    db.prepare(`SELECT id, status, desired_quantity AS desiredQuantity, updated_at AS updatedAt FROM reorders WHERE item_id = ? AND status IN (${OPEN_REORDERS})`).bind(id)
  ]);
  const found = item.results[0] as (ItemRow & { photoId: string | null; photoWidth: number | null; photoHeight: number | null } & Record<string, unknown>) | undefined;
  if (!found) throw new InputError(404, "Item not found.");
  const { photoId, photoWidth, photoHeight, ...row } = found;
  const retained = mergedFrom(merged!.results[0]);
  const history = historyPage(movements!.results as Keyed[], events!.results as AuditRow[]);
  return {
    item: { ...row, name: formatItemName(row.name), needsReview: row.needsReview === 1, listed: isListedForLending(row), listingGaps: listingGaps(row), photo: photoId ? { id: photoId, width: photoWidth, height: photoHeight } : null },
    ...(retained ? { mergedInto: retained } : {}),
    movements: history.movements,
    historyNext: history.next,
    reorder: reorder!.results[0] ?? null,
    loans: loans!.results,
    openUnits: units!.results,
    reports: reports!.results,
    ...(uses!.results[0] as { usesRecorded: number; unitsEmptied: number }),
    events: history.events
  };
}

type ItemInput = {
  name: string; aliases: string | null; category: string; itemType: string; unit: string; status: string; locationId: string | null;
  reorderThreshold: number; lendingAudience: string; needsReview: boolean; notes: string | null;
  // Optional: an older form that omits them keeps the stored value.
  stockArea?: string; expiresOn?: string | null; consumptionMode?: string; model?: string | null; serialNumber?: string | null; iconKey?: string | null;
};

export function text(body: Record<string, unknown>, key: string, label: string, max: number, required: boolean, multiline = false): string | null {
  const raw = typeof body[key] === "string" ? (body[key] as string).trim() : "";
  // Single-line values collapse inner whitespace, so "Shelf  A" and "Shelf A" are one value.
  const value = multiline ? raw : raw.replace(/\s+/g, " ");
  if (required && !value) throw new InputError(400, `${label} is required.`);
  if (value.length > max) throw new InputError(400, `${label} must be ${max} characters or fewer.`);
  return value || null;
}

function whole(body: Record<string, unknown>, key: string, label: string, min: number, max: number): number {
  const value = body[key] ?? 0;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new InputError(400, `${label} must be a whole number from ${min} to ${max}.`);
  return value;
}

function choice<T extends readonly string[]>(body: Record<string, unknown>, key: string, label: string, options: T): T[number] {
  const value = body[key];
  if (typeof value !== "string" || !(options as readonly string[]).includes(value)) throw new InputError(400, `Choose a valid ${label}.`);
  return value as T[number];
}

/** "Mic, mic ,  microphone" becomes "Mic, microphone": trimmed, de-duplicated, never the item's own name. */
function aliasList(body: Record<string, unknown>, name: string): string | null {
  const value = text(body, "aliases", "Other names", 300, false);
  if (!value) return null;
  const seen = new Set([name.toLowerCase()]);
  const names = value.split(/[,;]/).map((part) => part.trim()).filter((part) => {
    if (!part || seen.has(part.toLowerCase())) return false;
    seen.add(part.toLowerCase());
    return true;
  });
  if (names.some((part) => part.length > 60)) throw new InputError(400, "Each other name must be 60 characters or fewer.");
  return names.join(", ") || null;
}

export function parseItemInput(body: unknown): ItemInput {
  if (!body || typeof body !== "object") throw new InputError(400, "Invalid item details.");
  const record = body as Record<string, unknown>;
  const name = formatItemName(text(record, "name", "Name", 120, true)!);
  const input: ItemInput = {
    name,
    aliases: aliasList(record, name),
    category: text(record, "category", "Category", 100, true)!,
    itemType: choice(record, "itemType", "item type", ITEM_TYPES),
    unit: text(record, "unit", "Unit", 30, true)!,
    status: choice(record, "status", "status", ITEM_STATUSES),
    locationId: locationChoice(record.locationId),
    reorderThreshold: whole(record, "reorderThreshold", "Reorder level", 0, 100_000),
    lendingAudience: choice(record, "lendingAudience", "lending audience", LENDING_AUDIENCES),
    needsReview: record.needsReview === true,
    notes: text(record, "notes", "Notes", 1000, false, true),
    ...(record.stockArea === undefined ? {} : { stockArea: choice(record, "stockArea", "stock area", STOCK_AREAS) }),
    ...(record.expiresOn === undefined ? {} : { expiresOn: isoDate(record.expiresOn, "Expiry date") }),
    ...(record.model === undefined ? {} : { model: text(record, "model", "Model", 80, false) }),
    ...(record.serialNumber === undefined ? {} : { serialNumber: text(record, "serialNumber", "Serial number", 80, false) })
  };
  if (record.iconKey !== undefined) {
    const key = typeof record.iconKey === "string" ? itemIconKey(record.iconKey) : null;
    if (record.iconKey !== null && !key) throw new InputError(400, "Choose an available system icon.");
    input.iconKey = key ? `tabler:${key}` : null;
  }
  // Only a Consumable is opened and used gradually; anything else is stored as a whole unit.
  if (input.itemType !== "Consumable") input.consumptionMode = "WHOLE_UNIT";
  else if (record.consumptionMode !== undefined) input.consumptionMode = choice(record, "consumptionMode", "way it is used", CONSUMPTION_MODES);
  // "Unsorted" stands for a category nobody has chosen yet: an item cannot be signed off as reviewed while it is still that.
  if (input.category.toUpperCase() === UNSORTED_CATEGORY && !input.needsReview) throw new InputError(400, "Choose a category before marking the details reviewed.");
  if (input.lendingAudience !== "NOT_AVAILABLE_FOR_LENDING" && !LISTABLE_ITEM_TYPES.has(input.itemType)) {
    throw new InputError(400, "Only Loanable or Consumable items can be listed on the Lending Hub.");
  }
  return input;
}

/** The item sheet's Stock settings alone (V1.16.4 §4.3): reorder level, stock area, expiry and status. */
export type StockSettings = Pick<ItemInput, "status" | "reorderThreshold" | "stockArea" | "expiresOn">;

/** Reads Stock settings with the edit form's own checks; every other field keeps its stored value. */
export function parseStockSettings(body: unknown): StockSettings {
  if (!body || typeof body !== "object") throw new InputError(400, "Invalid stock settings.");
  const record = body as Record<string, unknown>;
  return {
    status: choice(record, "status", "status", ITEM_STATUSES),
    reorderThreshold: whole(record, "reorderThreshold", "Reorder level", 0, 100_000),
    stockArea: choice(record, "stockArea", "stock area", STOCK_AREAS),
    expiresOn: isoDate(record.expiresOn ?? null, "Expiry date")
  };
}

/** A calendar date as YYYY-MM-DD, or null when left empty. */
export function isoDate(value: unknown, label: string): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new InputError(400, `${label} must be a real date.`);
  }
  return value;
}

/** An item is kept in one place by id, or in none. */
function locationChoice(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !LOCATION_ID.test(value)) throw new InputError(400, "Choose a place from the list.");
  return value;
}

/** An item can be kept only in a place that exists and is in use; a clear message beats the database's refusal. */
export async function usablePlace(db: D1Database, id: string | null): Promise<void> {
  if (id === null) return;
  const found = await db.prepare("SELECT active FROM locations WHERE id = ?").bind(id).first<number>("active");
  if (found === null) throw new InputError(400, "That place no longer exists. Choose another.");
  if (found !== 1) throw new InputError(409, "That place is inactive, so items cannot be kept there. Choose another place.");
}

/** The full path of each place, by id: the words an item's history keeps when it moves, whatever the place is later called. */
export async function pathsOf(db: D1Database, ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Map();
  const { results } = await db.prepare(`SELECT id, path FROM location_paths WHERE id IN (${wanted.map(() => "?").join(",")})`).bind(...wanted).all<{ id: string; path: string }>();
  return new Map(results.map((row) => [row.id, row.path]));
}

/** Reuses another item's stored spelling of a category or unit that differs only in letter case. */
async function canonical<T extends Partial<ItemInput>>(db: D1Database, input: T, itemId = ""): Promise<T> {
  const lookup = (column: string, value: string | null | undefined) => value
    ? db.prepare(`SELECT ${column} AS value FROM items WHERE ${column} = ? COLLATE NOCASE AND id <> ? ORDER BY ${column} = ? DESC LIMIT 1`).bind(value, itemId, value).first<string>("value")
    : Promise.resolve(null);
  const [category, unit] = await Promise.all([lookup("category", input.category), lookup("unit", input.unit)]);
  return { ...input, category: category ?? input.category, unit: unit ?? input.unit };
}

const EDITABLE: Array<[keyof ItemInput, string]> = [
  ["name", "name"], ["aliases", "aliases"], ["category", "category"], ["itemType", "item_type"], ["unit", "unit"], ["status", "status"],
  ["locationId", "location_id"], ["reorderThreshold", "reorder_threshold"], ["lendingAudience", "lending_audience"],
  ["needsReview", "needs_review"], ["notes", "notes"],
  ["stockArea", "stock_area"], ["expiresOn", "expires_on"], ["consumptionMode", "consumption_mode"], ["model", "model"], ["serialNumber", "serial_number"]
];
const stored = (value: ItemInput[keyof ItemInput] | undefined) => typeof value === "boolean" ? Number(value) : value;

/**
 * The one audit writer. Details must never contain passwords, hashes, keys or tokens.
 * With `afterChange`, the row is written only when the previous statement in the batch changed a row.
 */
export function audit(db: D1Database, actorId: string | null, action: string, entityType: "ITEM" | "ACCOUNT" | "RECOVERY" | "EXPORT" | "SETTING" | "RETENTION" | "STAFF" | "LOCATION" | "CATALOGUE" | "AUDIT" | "KIT" | "PRINTING" | "CATALOG" | "SELF_SERVICE" | "TEAM_TASK" | "TEAM_EVENT" | "TEAM_WORKSPACE" | "TEAM_PAGE", entityId: string, details: unknown, afterChange = false): D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_log(id, created_at, actor_user_id, action, entity_type, entity_id, details_json) SELECT ?, ?, ?, ?, ?, ?, ?${afterChange ? " WHERE changes() > 0" : ""}`)
    .bind(crypto.randomUUID(), new Date().toISOString(), actorId, action, entityType, entityId, JSON.stringify(details));
}

const STALE = "Someone else changed this item while you were editing. Your changes were not saved; review the latest details and try again.";

/**
 * Applies a catalog edit: the whole edit form, or the sheet's Stock settings alone (a field not sent keeps its stored value).
 * `expectedUpdatedAt` is the version the editor loaded, so a stale form can never silently overwrite another staff member's change.
 */
export async function updateItem(db: D1Database, actor: Actor, id: string, parsed: ItemInput | StockSettings, expectedUpdatedAt: unknown) {
  await requireCurrentItem(db, id);
  if (expectedUpdatedAt !== null && typeof expectedUpdatedAt !== "string") throw new InputError(400, "Missing item version. Reload the item and try again.");
  const current = await db.prepare(`SELECT ${EDITABLE.map(([key, column]) => `${column} AS ${key}`).join(", ")}, updated_at AS updatedAt FROM items WHERE id = ?`).bind(id).first<Record<string, unknown>>();
  if (!current) throw new InputError(404, "Item not found.");
  if (current.updatedAt !== expectedUpdatedAt) throw new InputError(409, STALE);
  const input: Partial<ItemInput> = await canonical<Partial<ItemInput>>(db, parsed, id);
  const changed = EDITABLE.filter(([key]) => input[key] !== undefined && current[key] !== stored(input[key]));
  if (!changed.length) return { changed: 0, updatedAt: current.updatedAt };
  if (changed.some(([key]) => key === "locationId")) await usablePlace(db, input.locationId ?? null);
  // History keeps the place in words as it was then ("Office › Cabinet 1"), not an id that may later be renamed.
  const places = await pathsOf(db, [current.locationId as string | null, input.locationId ?? null]);
  const detail = ([key]: [keyof ItemInput, string]) => key === "locationId"
    ? ["storageLocation", { from: places.get(current.locationId as string) ?? null, to: places.get(input.locationId!) ?? null }]
    : [key, { from: current[key], to: stored(input[key]) }];
  const now = new Date().toISOString();
  const [update] = await guarded(db.batch([
    db.prepare(`UPDATE items SET ${changed.map(([, column]) => `${column} = ?`).join(", ")}, updated_at = ? WHERE id = ? AND updated_at IS ? AND ${currentItemSQL("items.id")}`)
      .bind(...changed.map(([key]) => stored(input[key])), now, id, expectedUpdatedAt),
    audit(db, actor.accountId, "ITEM_UPDATED", "ITEM", id, Object.fromEntries(changed.map(detail)), true),
    db.prepare(`${BUMP_REVISION} AND changes() > 0`)
  ]));
  if (!update!.meta.changes) throw new InputError(409, STALE);
  return { changed: changed.length, updatedAt: now };
}

/**
 * Administration > Catalog changes one item's other names alone. They are cleaned as the edit form's are, the change is recorded like
 * any edit, and the version check is the same, so two people cannot overwrite each other.
 */
export async function setAliases(db: D1Database, actor: Actor, id: string, aliases: unknown, expectedUpdatedAt: unknown) {
  await requireCurrentItem(db, id);
  if (expectedUpdatedAt !== null && typeof expectedUpdatedAt !== "string") throw new InputError(400, "Missing item version. Reload the item and try again.");
  const current = await db.prepare("SELECT name, aliases, updated_at AS updatedAt FROM items WHERE id = ?").bind(id).first<{ name: string; aliases: string | null; updatedAt: string | null }>();
  if (!current) throw new InputError(404, "Item not found.");
  if (current.updatedAt !== expectedUpdatedAt) throw new InputError(409, STALE);
  const next = aliasList({ aliases }, current.name);
  if (next === current.aliases) return { changed: 0, aliases: next, updatedAt: current.updatedAt };
  const now = new Date().toISOString();
  const [update] = await guarded(db.batch([
    db.prepare(`UPDATE items SET aliases = ?, updated_at = ? WHERE id = ? AND updated_at IS ? AND ${currentItemSQL("items.id")}`).bind(next, now, id, expectedUpdatedAt),
    audit(db, actor.accountId, "ITEM_UPDATED", "ITEM", id, { aliases: { from: current.aliases, to: next } }, true),
    db.prepare(`${BUMP_REVISION} AND changes() > 0`)
  ]));
  if (!update!.meta.changes) throw new InputError(409, STALE);
  return { changed: 1, aliases: next, updatedAt: now };
}

/** What a caller adds to the creation of an item: audit details, and statements that must succeed or fail with it (a capture row). */
export type Creation = { audit?: Record<string, unknown>; also?: (itemId: string) => D1PreparedStatement[] };

export async function createItem(db: D1Database, actor: Actor, parsed: ItemInput, openingQuantity: number, creation: Creation = {}) {
  const input = await canonical(db, parsed);
  await usablePlace(db, input.locationId);
  const places = await pathsOf(db, [input.locationId]);
  const now = new Date().toISOString();
  // Two staff creating at once can race for the next ID; the primary key rejects the loser, which retries.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const next = await db.prepare("SELECT COALESCE(MAX(CAST(SUBSTR(id, 5) AS INTEGER)), 0) + 1 AS next FROM items WHERE id LIKE 'ITM-%'").first<number>("next");
    const id = `ITM-${String(next).padStart(4, "0")}`;
    const statements = [
      db.prepare(`INSERT INTO items(id, name, aliases, category, item_type, unit, status, location_id, reorder_threshold, lending_audience,
        needs_review, notes, stock_area, expires_on, consumption_mode, model, serial_number, imported_from, imported_at, updated_at, icon_key)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LOGISTICS_HUB', ?, ?, ?)`)
        .bind(id, input.name, input.aliases, input.category, input.itemType, input.unit, input.status, input.locationId, input.reorderThreshold, input.lendingAudience,
          Number(input.needsReview), input.notes, input.stockArea ?? "Inventory", input.expiresOn ?? null, input.consumptionMode ?? "WHOLE_UNIT", input.model ?? null, input.serialNumber ?? null, now, now, input.iconKey ?? null),
      audit(db, actor.accountId, "ITEM_CREATED", "ITEM", id, { ...input, locationId: undefined, storageLocation: places.get(input.locationId!) ?? null, openingQuantity, ...creation.audit }),
      db.prepare(BUMP_REVISION)
    ];
    if (openingQuantity > 0) {
      statements.push(db.prepare(`INSERT INTO inventory_movements(id, created_at, movement_type, direction, item_id, quantity, unit, signed_quantity, actor_user_id, status)
        VALUES(?, ?, 'OPENING_BALANCE', 'IN', ?, ?, ?, ?, ?, 'POSTED')`).bind(`MOV-${crypto.randomUUID()}`, now, id, openingQuantity, input.unit, openingQuantity, actor.accountId));
    }
    statements.push(...creation.also?.(id) ?? []);
    try {
      await db.batch(statements);
      return { id };
    } catch (error) {
      if (error instanceof Error && error.message.includes("location_inactive")) throw new InputError(409, "That place is inactive, so items cannot be kept there. Choose another place.");
      if (!(error instanceof Error && /UNIQUE|PRIMARY KEY/i.test(error.message)) || attempt === 2) throw error;
      // Only an ID race is retried; anything the caller's own statements refused (a repeated request id) is theirs to read.
      if (!/items\.id|PRIMARY KEY constraint failed: items/i.test(error.message)) throw error;
    }
  }
  throw new InputError(409, "Could not allocate an item ID. Please try again.");
}

const MOVEMENTS = {
  IN: { type: "STOCK_IN", direction: "IN", signed: "?1", guard: "1" },
  OUT: { type: "STOCK_OUT", direction: "OUT", signed: "-?1", guard: "b.on_hand >= ?1" },
  // A count records what was observed on the shelf, even when it matches (a 0 adjustment).
  COUNT: { type: "COUNT_ADJUSTMENT", direction: "ADJUST", signed: "?1 - b.on_hand", guard: "1" }
} as const;

/**
 * Records a Stock in, Stock out or count. Whether the item was merged and, for a Stock in that receives a restock entry, whether that
 * entry is still open are asked together in one batch (the route leaves the merged check to this), and the write itself is guarded
 * as well: the session, this, the write and its read-back are four sequential calls at most (V1.16.4 §4.8).
 */
export async function recordMovement(db: D1Database, actor: Actor, itemId: string, body: unknown) {
  const record = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const kind = choice(record, "kind", "movement", ["IN", "OUT", "COUNT"] as const);
  const quantity = whole(record, "quantity", kind === "COUNT" ? "Counted quantity" : "Quantity", kind === "COUNT" ? 0 : 1, 100_000);
  const reason = kind === "COUNT" ? null : choice(record, "reason", "reason", MOVEMENT_REASONS[kind]);
  const note = text(record, "note", kind === "COUNT" ? "Reason" : "Note", 500, kind === "COUNT" || reason === "OTHER");
  const key = typeof record.key === "string" && /^[A-Za-z0-9-]{8,80}$/.test(record.key) ? record.key : null;
  if (!key) throw new InputError(400, "Missing request key.");
  // The quantity editor sends the figure it showed, so a change made elsewhere meanwhile is never overwritten blindly.
  const expected = record.expectedOnHand === undefined || record.expectedOnHand === null ? null : whole(record, "expectedOnHand", "Expected quantity", -1_000_000, 1_000_000);
  if (kind === "COUNT" && expected === null) throw new InputError(400, "Refresh the item before recording a count.");
  const reorderId = record.reorderId === undefined || record.reorderId === null ? null : record.reorderId;
  if (reorderId !== null && (kind !== "IN" || typeof reorderId !== "string" || !/^RO-[A-Za-z0-9-]{1,60}$/.test(reorderId))) throw new InputError(400, "Only a Stock in can receive a restock entry.");
  const [merged, entry] = await db.batch([mergedIntoStatement(db, itemId), ...(reorderId === null ? [] : [db.prepare(`SELECT
      EXISTS (SELECT 1 FROM reorders WHERE id = ?1 AND item_id = ?2 AND status IN (${OPEN_REORDERS})) AS open,
      EXISTS (SELECT 1 FROM inventory_movements WHERE idempotency_key = ?3) AS received`).bind(reorderId, itemId, key)])]);
  refuseMerged(mergedFrom(merged!.results[0]));
  const receiving = entry?.results[0] as { open: number; received: number } | undefined;
  if (reorderId !== null && !receiving?.open && !receiving?.received) throw new InputError(409, "That restock entry is already closed. Refresh to see the latest list.");
  // A count below the open units must say so: it closes the extra ones (oldest first) in the same batch.
  const reconcile = kind === "COUNT" && record.reconcileOpen === true;
  const movement = MOVEMENTS[kind];
  const movementId = `MOV-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  if (reconcile) {
    // Guarded exactly like the count below (same balance, unused key), so both happen or neither does.
    statements.push(db.prepare(`UPDATE open_units SET closed_at = ?1, closed_by = ?2, close_kind = 'COUNTED', movement_id = ?3
      WHERE id IN (SELECT id FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY opened_at DESC, id DESC) AS n FROM open_units WHERE item_id = ?4 AND closed_at IS NULL) WHERE n > ?5)
        AND ${onHandOf("?4")} = ?6 AND ${currentItemSQL("?4")} AND NOT EXISTS (SELECT 1 FROM inventory_movements WHERE idempotency_key = ?7)`)
      .bind(now, actor.accountId, movementId, itemId, quantity, expected, key),
    db.prepare(`INSERT INTO audit_log(id, created_at, actor_user_id, action, entity_type, entity_id, details_json)
      SELECT ?1, ?2, ?3, 'UNIT_RECONCILED', 'ITEM', ?4, json_object('closed', changes(), 'counted', ?5) WHERE changes() > 0`)
      .bind(crypto.randomUUID(), now, actor.accountId, itemId, quantity));
  }
  // One statement computes the signed quantity from the live balance and applies
  // the guard, so concurrent writers cannot drive stock negative or double-count.
  statements.push(
    db.prepare(`INSERT OR IGNORE INTO inventory_movements(id, created_at, movement_type, direction, item_id, quantity, unit, signed_quantity, actor_user_id, idempotency_key, notes, reason, status)
      SELECT ?2, ?3, '${movement.type}', '${movement.direction}', i.id, ABS(${movement.signed}), i.unit, ${movement.signed}, ?4, ?5, ?6, ?8, 'POSTED'
      FROM items i JOIN ${balanceOf("?7")} b ON b.id = i.id WHERE i.id = ?7 AND ${currentItemSQL()} AND ${movement.guard} AND (?9 IS NULL OR b.on_hand = ?9)
        AND (?10 IS NULL OR EXISTS (SELECT 1 FROM reorders r WHERE r.id = ?10 AND r.item_id = i.id AND r.status IN (${OPEN_REORDERS})))`)
      .bind(quantity, movementId, now, actor.accountId, key, note, itemId, reason, expected, reorderId),
    // changes() still refers to the INSERT, so a retry or refused write leaves the revision untouched.
    db.prepare(`${BUMP_REVISION} AND changes() > 0`));
  if (reorderId) {
    // Closes the restock entry only if this request's movement was actually written.
    statements.push(db.prepare(`UPDATE reorders SET status = 'RESTOCKED', movement_id = ?1, closed_at = ?2, updated_at = ?2, updated_by = ?3
      WHERE id = ?4 AND item_id = ?5 AND status IN (${OPEN_REORDERS}) AND EXISTS (SELECT 1 FROM inventory_movements WHERE id = ?1)`)
      .bind(movementId, now, actor.accountId, reorderId, itemId));
    statements.push(audit(db, actor.accountId, "REORDER_RESTOCKED", "ITEM", itemId, { quantity }, true));
  }
  try {
    await db.batch(statements);
  } catch (error) {
    // The database keeps open units within on-hand (migration 0017); say what to do instead.
    if (!(error instanceof Error && error.message.includes("open_units_exceed_on_hand"))) throw error;
    const open = await db.prepare("SELECT COUNT(*) AS open FROM open_units WHERE item_id = ? AND closed_at IS NULL").bind(itemId).first<number>("open") ?? 0;
    throw new InputError(409, kind === "COUNT"
      ? `${open} ${open === 1 ? "unit is" : "units are"} open, more than the ${quantity} you counted. Close the extra open units with this count, or correct them first.`
      : `${open} of the units on hand ${open === 1 ? "is" : "are"} open, so ${quantity} cannot be taken out. Mark an open unit empty instead, or correct the open units first.`);
  }
  // Found for a first write and for an idempotent retry alike.
  const written = await db.prepare(`SELECT m.item_id AS itemId, m.signed_quantity AS change, ${onHandOf("m.item_id")} AS onHand,
      (?2 IS NULL OR EXISTS (SELECT 1 FROM reorders r WHERE r.id = ?2 AND r.item_id = m.item_id AND r.movement_id = m.id AND r.status = 'RESTOCKED')) AS matchesReorder
    FROM inventory_movements m WHERE m.idempotency_key = ?1`).bind(key, reorderId).first<{ itemId: string; change: number; onHand: number; matchesReorder: number }>();
  if (written?.itemId === itemId && written.matchesReorder) return { onHand: written.onHand, change: written.change };
  if (written?.itemId === itemId) throw new InputError(409, "That request was already used for another movement. Please try again.");
  if (written) throw new InputError(409, "That request was already used for another item. Please try again.");
  await requireCurrentItem(db, itemId);
  const current = await db.prepare(`SELECT ${onHandOf("i.id")} AS onHand,
      (?2 IS NULL OR EXISTS (SELECT 1 FROM reorders r WHERE r.id = ?2 AND r.item_id = i.id AND r.status IN (${OPEN_REORDERS}))) AS reorderOpen
    FROM items i WHERE i.id = ?1`).bind(itemId, reorderId).first<{ onHand: number; reorderOpen: number }>();
  if (!current) throw new InputError(404, "Item not found.");
  if (!current.reorderOpen) throw new InputError(409, "That restock entry is already closed. Refresh to see the latest list.");
  if (expected !== null && current.onHand !== expected) throw new InputError(409, `Someone else just changed this item: ${current.onHand} on hand now. Check the figure and save again.`);
  throw new InputError(409, `Only ${current.onHand} on hand; cannot remove ${quantity}.`);
}

/** A merged source remains addressable for its history, but is no longer a current item. */
export const currentItemSQL = (id = "i.id") => `NOT EXISTS (SELECT 1 FROM audit_log merged
  WHERE merged.id = 'IM-' || ${id} AND merged.entity_type = 'ITEM' AND merged.entity_id = ${id} AND merged.action = 'ITEM_MERGED')`;

/** The item `id` was merged into, if any: a statement, so item detail can ask it inside its own batch. */
const mergedIntoStatement = (db: D1Database, id: string) => db.prepare(`SELECT t.id, t.name FROM audit_log a JOIN items t ON t.id = json_extract(a.details_json, '$.targetId')
    WHERE a.id = ? AND a.entity_type = 'ITEM' AND a.action = 'ITEM_MERGED' ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1`).bind(`IM-${id}`);
const mergedFrom = (found: unknown) => found ? { ...(found as { id: string; name: string }), name: formatItemName((found as { name: string }).name) } : null;

export async function mergedInto(db: D1Database, id: string): Promise<{ id: string; name: string } | null> {
  return mergedFrom(await mergedIntoStatement(db, id).first());
}

function refuseMerged(retained: { id: string; name: string } | null): void {
  if (retained) throw new InputError(409, `This item was merged into ${retained.name} (${retained.id}). Open that item instead.`);
}

export async function requireCurrentItem(db: D1Database, id: string): Promise<void> {
  refuseMerged(await mergedInto(db, id));
}

type MergeLink = { itemId: string; relatedId: string; kind: string; createdAt: string; createdBy: string | null };
const MERGE_LINK_COLUMNS = "item_id AS itemId, related_id AS relatedId, kind, created_at AS createdAt, created_by AS createdBy";
const MERGE_LINK_WHERE = "item_id IN (?1, ?2) OR related_id IN (?1, ?2)";
// Rechecked in the first statement of the write batch, before the immutable merge record is inserted.
const MERGE_BLOCKERS = [
  { sql: "EXISTS (SELECT 1 FROM item_media m JOIN system_settings c ON c.key = 'cutout_claim:' || m.media_id WHERE m.item_id = ?1 AND c.updated_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 minute'))", reason: "Finish the inactive item's photo change before merging." },
  { sql: "EXISTS (SELECT 1 FROM loans WHERE item_id IN (?1, ?2) AND status = 'OUT')", reason: "Return or close the open loans on these items first." },
  { sql: "EXISTS (SELECT 1 FROM open_units WHERE item_id IN (?1, ?2) AND closed_at IS NULL)", reason: "Close the open units on these items first." },
  { sql: "EXISTS (SELECT 1 FROM self_service_events WHERE item_id IN (?1, ?2) AND review IS NOT NULL AND resolved_at IS NULL)", reason: "Resolve the pending Self-Service records on these items first." },
  { sql: `EXISTS (SELECT 1 FROM reorders WHERE item_id IN (?1, ?2) AND status IN (${OPEN_REORDERS}))`, reason: "Close the open restock entries on these items first." },
  { sql: `EXISTS (SELECT 1 FROM location_audits a WHERE a.status <> 'FINISHED' AND
      (a.location_id IN (WITH RECURSIVE above(id, parent_id) AS (
        SELECT id, parent_id FROM locations WHERE id IN (SELECT location_id FROM items WHERE id IN (?1, ?2))
        UNION SELECT l.id, l.parent_id FROM locations l JOIN above p ON p.parent_id = l.id) SELECT id FROM above)
       OR EXISTS (SELECT 1 FROM location_audit_observations o WHERE o.audit_id = a.id AND o.item_id IN (?1, ?2))))`, reason: "Finish the active place checks involving these items first." },
  { sql: "EXISTS (SELECT 1 FROM location_reports WHERE item_id IN (?1, ?2) AND resolved_at IS NULL)", reason: "Resolve the open location reports on these items first." },
  { sql: "EXISTS (SELECT 1 FROM kit_components WHERE item_id = ?1) OR EXISTS (SELECT 1 FROM kit_template_components WHERE item_id = ?1)", reason: "Replace the inactive item in its kits and kit templates with the retained item first." }
] as const;

/** Explicit consolidation: balances transfer through the ledger; the source's evidence and old IDs are retained. */
export async function mergeItem(db: D1Database, actor: Actor, targetId: string, input: unknown) {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const sourceId = body.sourceId;
  if (typeof sourceId !== "string" || !/^ITM-[A-Za-z0-9-]{1,24}$/.test(sourceId) || sourceId === targetId) throw new InputError(400, "Choose a different inactive duplicate.");
  if (body.confirmed !== true) throw new InputError(400, "Confirm which inactive duplicate to merge.");
  const replay = async () => {
    const retained = await mergedInto(db, sourceId);
    if (!retained) return null;
    if (retained.id !== targetId) throw new InputError(409, `That item was already merged into ${retained.name} (${retained.id}).`);
    return { id: targetId, sourceId, merged: true, replayed: true };
  };
  const previous = await replay();
  if (previous) return previous;
  await requireCurrentItem(db, targetId);
  for (const field of ["sourceUpdatedAt", "updatedAt"]) {
    if (body[field] !== null && typeof body[field] !== "string") throw new InputError(400, "Reload both items before merging.");
  }
  const expectedSource = whole(body, "sourceOnHand", "Inactive item quantity", 0, 1_000_000);
  const expectedTarget = whole(body, "targetOnHand", "Retained item quantity", 0, 1_000_000);
  const [items, flags, relationships] = await db.batch([
    db.prepare(`SELECT ${ITEM_COLUMNS} FROM items i LEFT JOIN inventory_balances b ON b.id = i.id WHERE i.id IN (?1, ?2)`).bind(sourceId, targetId),
    db.prepare(`SELECT ${MERGE_BLOCKERS.map((block, n) => `(${block.sql}) AS b${n}`).join(", ")}`).bind(sourceId, targetId),
    db.prepare(`SELECT ${MERGE_LINK_COLUMNS} FROM item_relationships WHERE ${MERGE_LINK_WHERE} ORDER BY item_id, related_id`).bind(sourceId, targetId)
  ]);
  const rows = items!.results as ItemRow[];
  const source = rows.find((row) => row.id === sourceId);
  const target = rows.find((row) => row.id === targetId);
  if (!source || !target) throw new InputError(404, "One of these items was not found.");
  if (source.status !== "INACTIVE" || target.status !== "ACTIVE") throw new InputError(409, "Merge an inactive duplicate into an active item.");
  if (source.updatedAt !== body.sourceUpdatedAt || target.updatedAt !== body.updatedAt || source.onHand !== expectedSource || target.onHand !== expectedTarget) throw new InputError(409, "One of these items changed. Reload both items and confirm the quantities again.");
  if (formatItemName(source.name).toLowerCase() !== formatItemName(target.name).toLowerCase()) throw new InputError(409, "These items no longer have the same name. Check the exact duplicate again.");
  if (source.itemType !== target.itemType || source.unit.trim().toLowerCase() !== target.unit.trim().toLowerCase() || source.consumptionMode !== target.consumptionMode || (source.stockArea ?? "Inventory") !== (target.stockArea ?? "Inventory")) throw new InputError(409, "The items need the same type, unit, usage and stock area before their counts can be combined.");
  for (const field of ["model", "serialNumber"] as const) {
    if (source[field] && target[field] && source[field]!.trim().toLowerCase() !== target[field]!.trim().toLowerCase()) throw new InputError(409, `The ${field === "model" ? "models" : "serial numbers"} differ. Check that these are the same item before merging.`);
  }
  if (!Number.isInteger(source.onHand) || !Number.isInteger(target.onHand) || source.onHand < 0 || target.onHand < 0 || source.onHand + target.onHand > 1_000_000) throw new InputError(409, "Correct these item counts before merging.");
  if (source.onHand > 0 && source.expiresOn !== target.expiresOn) throw new InputError(409, "The expiry dates differ. Align them before combining this stock.");
  const blocked = flags!.results[0] as Record<string, number>;
  const reasons = MERGE_BLOCKERS.filter((_, n) => blocked[`b${n}`]).map((block) => block.reason);
  if (reasons.length) throw new InputError(409, reasons.join(" "));

  const links = relationships!.results as MergeLink[];
  const existing = links.filter((link) => link.itemId !== sourceId && link.relatedId !== sourceId);
  const moved: MergeLink[] = [];
  for (const link of links.filter((entry) => entry.itemId === sourceId || entry.relatedId === sourceId)) {
    const next = { ...link, itemId: link.itemId === sourceId ? targetId : link.itemId, relatedId: link.relatedId === sourceId ? targetId : link.relatedId };
    if (next.itemId === next.relatedId) continue;
    const same = [...existing, ...moved].find((entry) => (entry.itemId === next.itemId && entry.relatedId === next.relatedId) || (entry.itemId === next.relatedId && entry.relatedId === next.itemId));
    if (same) {
      const symmetric = next.kind === "ALTERNATIVE" || next.kind === "USED_WITH";
      if (same.kind !== next.kind || (!symmetric && (same.itemId !== next.itemId || same.relatedId !== next.relatedId))) throw new InputError(409, `The links to ${next.itemId === targetId ? next.relatedId : next.itemId} conflict. Choose the correct relationship before merging.`);
    } else moved.push(next);
  }
  if (existing.length + moved.length > MAX_LINKS) throw new InputError(409, `The combined item would have more than ${MAX_LINKS} links. Remove unneeded links first.`);
  // An unreviewed source must not add trusted aliases to a reviewed retained item.
  const sourceAliases = target.needsReview === 1 || source.needsReview === 0 ? source.aliases : null;
  const aliases = aliasList({ aliases: [target.aliases, sourceAliases].filter(Boolean).join(", ") }, target.name);
  const signature = JSON.stringify(links.map((link) => [link.itemId, link.relatedId, link.kind, link.createdAt, link.createdBy]));
  const now = new Date(Math.max(Date.now(), (Date.parse(source.updatedAt ?? "") || 0) + 1, (Date.parse(target.updatedAt ?? "") || 0) + 1)).toISOString();
  const details = { targetId, targetName: target.name, sourceName: source.name, transferred: source.onHand, sourceOnHand: source.onHand, targetOnHand: target.onHand, unit: target.unit, priorLinks: links.filter((link) => link.itemId === sourceId || link.relatedId === sourceId) };
  const guard = `EXISTS (SELECT 1 FROM items s JOIN items t ON t.id = ?2 JOIN inventory_balances sb ON sb.id = s.id JOIN inventory_balances tb ON tb.id = t.id
      WHERE s.id = ?1 AND s.status = 'INACTIVE' AND t.status = 'ACTIVE' AND s.updated_at IS ?3 AND t.updated_at IS ?4
        AND sb.on_hand = ?5 AND tb.on_hand = ?6 AND ${currentItemSQL("s.id")} AND ${currentItemSQL("t.id")})
    AND ${MERGE_BLOCKERS.map((block) => `NOT (${block.sql})`).join(" AND ")}
    AND (SELECT json_group_array(json_array(item_id, related_id, kind, created_at, created_by)) FROM
      (SELECT item_id, related_id, kind, created_at, created_by FROM item_relationships WHERE ${MERGE_LINK_WHERE} ORDER BY item_id, related_id)) = ?7`;
  const statements = [
    // action is NOT NULL: any stale balance, version, link or outstanding work aborts the entire batch.
    db.prepare(`INSERT INTO audit_log(id, created_at, actor_user_id, action, entity_type, entity_id, details_json)
      SELECT ?8, ?9, ?10, CASE WHEN ${guard} THEN 'ITEM_MERGED' ELSE NULL END, 'ITEM', ?1, ?11`)
      .bind(sourceId, targetId, source.updatedAt, target.updatedAt, source.onHand, target.onHand, signature, `IM-${sourceId}`, now, actor.accountId, JSON.stringify(details)),
    db.prepare("UPDATE items SET status = 'INACTIVE', lending_audience = 'NOT_AVAILABLE_FOR_LENDING', updated_at = ? WHERE id = ?").bind(now, sourceId),
    db.prepare("UPDATE items SET aliases = ?, updated_at = ? WHERE id = ?").bind(aliases, now, targetId),
    db.prepare("DELETE FROM item_relationships WHERE item_id = ?1 OR related_id = ?1").bind(sourceId),
    ...moved.map((link) => db.prepare("INSERT INTO item_relationships(item_id, related_id, kind, created_at, created_by) VALUES(?, ?, ?, ?, ?)").bind(link.itemId, link.relatedId, link.kind, link.createdAt, link.createdBy)),
    audit(db, actor.accountId, "ITEM_MERGED_IN", "ITEM", targetId, { sourceId, sourceName: source.name, transferred: source.onHand, unit: target.unit, aliases: { from: target.aliases, to: aliases } })
  ];
  if (source.onHand > 0) {
    for (const [id, kind, direction, delta] of [[sourceId, "STOCK_OUT", "OUT", -source.onHand], [targetId, "STOCK_IN", "IN", source.onHand]] as const) {
      statements.push(db.prepare(`INSERT INTO inventory_movements(id, created_at, movement_type, direction, item_id, quantity, unit, signed_quantity,
        related_entity_type, related_entity_id, actor_user_id, idempotency_key, notes, reason, status) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'ITEM_MERGE', ?, ?, ?, ?, 'TRANSFERRED', 'POSTED')`)
        .bind(`MOV-MERGE-${sourceId}-${direction}`, now, kind, direction, id, source.onHand, target.unit, delta, sourceId, actor.accountId, `merge:${sourceId}:${direction}`, direction === "OUT" ? `Merged into ${targetId}` : `Merged from ${sourceId}`));
    }
  }
  statements.push(db.prepare(BUMP_REVISION));
  try {
    await db.batch(statements);
  } catch (error) {
    const repeated = await replay();
    if (repeated) return repeated;
    if (error instanceof Error && /NOT NULL constraint failed: audit_log.action|UNIQUE constraint failed: audit_log.id/i.test(error.message)) throw new InputError(409, "One of these items changed or has outstanding work. Reload both items and confirm again.");
    throw error;
  }
  return { id: targetId, sourceId, merged: true, onHand: source.onHand + target.onHand, updatedAt: now };
}
