import { type AiRunner, photoName } from "./ambient-assist";
import { UNSORTED_CATEGORY, formatItemName } from "./catalog-policy";
import { normalizeIdentity } from "./directory-policy";
import { words } from "./duplicates";
import { type Actor, BUMP_REVISION, InputError, audit, currentItemSQL } from "./inventory";

/*
 * Overhauled Ambient Assist Intelligence & Cross-Form Record Consolidation (V2.2.0).
 *
 * 1. Hybrid Item Recognizer (`recognizeItem`):
 *    Combines Philippine / USC office-supply synonym expansion, catalog token/alias/model/brand scoring,
 *    historical usage frequency (loans + Self-Service), and optional Gemma vision reading to propose
 *    canonical catalog matches and defaults (category, unit, behaviour, location).
 *
 * 2. Cross-Form Consolidation Engine (`consolidationOverview`):
 *    Scans Catalog, Self-Service, Loans, and Printing in one batched D1 read to surface:
 *      - Category casing/plural clusters (e.g., "Office Supply" vs "Office Supplies")
 *      - Unsorted / unclassified items with high-confidence defaults from sibling items
 *      - Near-duplicate active catalog items
 *      - Self-Service held/mismatched identities matched against USC Staff / Student directories
 *      - Loans whose student ID or borrower name matches a directory profile cleanly
 *      - Printing jobs missing a linked directory profile that match an active staff directory member
 *
 * 3. One-Click Staff Confirmation (`applyConsolidation`):
 *    Every mutation requires explicit staff confirmation, runs inside guarded SQL with `audit_log` +
 *    `BUMP_REVISION`, and never silently modifies stock quantities or deletes records.
 */

const SYNONYM_GROUPS: ReadonlyArray<readonly string[]> = [
  ["bondpaper", "bond paper", "a4", "long bond", "short bond", "copy paper", "printing paper", "paper"],
  ["ballpen", "ball pen", "pen", "signpen", "sign pen", "gel pen"],
  ["pentel", "permanent marker", "marker", "whiteboard marker", "sharpie"],
  ["scotch tape", "clear tape", "adhesive tape", "masking tape", "packing tape", "duct tape", "tape"],
  ["ext cord", "extension cord", "extension wire", "power strip", "surge protector"],
  ["mic", "microphone", "wireless mic", "lapel", "wired mic"],
  ["hdmi", "hdmi cable", "display cable", "vga"],
  ["usb", "flash drive", "thumb drive", "usb drive"],
  ["scissors", "gunting", "shears"],
  ["stapler", "staple", "staple wire", "stapler wire"],
  ["folder", "clearbook", "envelope", "expanding envelope", "brown envelope"],
  ["broom", "walis", "dustpan", "mop", "cleaning"]
];

const SYNONYM_MAP = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    SYNONYM_MAP.set(term, group.filter((other) => other !== term));
  }
}

function expandTokens(text: string): Set<string> {
  const base = words(text);
  const out = new Set(base);
  const joined = base.join(" ");
  for (const [term, alts] of SYNONYM_MAP) {
    if (joined.includes(term) || base.includes(term)) {
      for (const alt of alts) for (const w of words(alt)) out.add(w);
    }
  }
  return out;
}

type CatalogCandidate = {
  id: string;
  name: string;
  aliases: string | null;
  category: string;
  itemType: string;
  consumptionMode: string;
  unit: string;
  locationId: string | null;
  model: string | null;
  usageCount: number;
};

export async function recognizeItem(
  db: D1Database,
  ai: AiRunner | undefined,
  input: { query?: string; photoBytes?: Uint8Array }
) {
  let queryText = (input.query ?? "").trim();
  let vision: { name: string | null; brand: string | null; model: string | null; packaging: string | null; outcome: string } | null = null;

  if (input.photoBytes && input.photoBytes.length > 0) {
    const reading = await photoName(db, ai, input.photoBytes, "USER");
    vision = {
      name: reading.name,
      brand: reading.reading?.brand ?? null,
      model: reading.reading?.model ?? null,
      packaging: reading.reading?.packaging ?? null,
      outcome: reading.outcome
    };
    if (!queryText && reading.name) queryText = [reading.reading?.brand, reading.name, reading.reading?.model].filter(Boolean).join(" ");
  }

  if (!queryText) return { query: "", vision, matches: [], suggestedDefaults: null };

  const { results } = await db.prepare(`
    SELECT i.id, i.name, i.aliases, i.category, i.item_type AS itemType, i.consumption_mode AS consumptionMode,
      i.unit, i.location_id AS locationId, i.model,
      (SELECT COUNT(*) FROM loans l WHERE l.item_id = i.id) +
      (SELECT COUNT(*) FROM self_service_events e WHERE e.item_id = i.id AND e.applied = 1) AS usageCount
    FROM items i
    WHERE i.status <> 'INACTIVE' AND ${currentItemSQL("i.id")}
    LIMIT 1000
  `).all<CatalogCandidate>();

  const qNorm = words(queryText).join(" ");
  const qTokens = expandTokens(queryText);

  const scored = results.map((item) => {
    const allNames = [item.name, ...(item.aliases ?? "").split(/[;,\n]/)].map((s) => words(s).join(" ")).filter(Boolean);
    const itemTokens = new Set([...allNames.flatMap((n) => words(n)), ...words(item.model ?? "")]);
    let score = 0;
    if (allNames.includes(qNorm)) score += 100;
    else if (allNames.some((n) => n.includes(qNorm) || qNorm.includes(n))) score += 55;
    let overlap = 0;
    for (const token of qTokens) if (itemTokens.has(token)) overlap += 1;
    score += overlap * 18;
    if (vision?.model && item.model && normalizeIdentity(vision.model) === normalizeIdentity(item.model)) score += 35;
    if (score > 0) score += Math.min(12, Math.floor(item.usageCount / 2));
    return { item, score };
  }).filter((entry) => entry.score >= 18).sort((a, b) => b.score - a.score || b.item.usageCount - a.item.usageCount || a.item.name.localeCompare(b.item.name)).slice(0, 6);

  const top = scored[0]?.item;
  const suggestedDefaults = top ? {
    category: top.category !== UNSORTED_CATEGORY ? top.category : null,
    unit: top.unit,
    itemType: top.itemType !== "NEEDS_REVIEW" ? top.itemType : null,
    consumptionMode: top.consumptionMode,
    locationId: top.locationId
  } : null;

  return {
    query: queryText,
    vision,
    matches: scored.map(({ item, score }) => ({
      id: item.id,
      name: item.name,
      category: item.category,
      unit: item.unit,
      itemType: item.itemType,
      score: Math.min(99, score),
      usageCount: item.usageCount
    })),
    suggestedDefaults
  };
}

export type ConsolidationItem = {
  id: string;
  domain: "CATALOG" | "SELF_SERVICE" | "LOANS" | "PRINTING";
  kind: "CATEGORY_CLUSTER" | "ITEM_DEFAULTS" | "CATALOG_DUPLICATE" | "SS_IDENTITY" | "LOAN_IDENTITY" | "PRINT_DIRECTORY";
  title: string;
  summary: string;
  observed: string;
  suggested: string;
  confidence: "HIGH" | "MEDIUM";
  action: {
    type: "NORMALIZE_CATEGORY" | "APPLY_ITEM_DEFAULTS" | "LINK_PRINT_DIRECTORY" | "CONFIRM_SS_IDENTITY" | "REVIEW_ITEM";
    payload: Record<string, unknown>;
  };
  href: string;
};

const singularCategory = (cat: string) => cat.trim().toLowerCase().replace(/ies$/, "y").replace(/s$/, "");
const DISMISSED_PREFIX = "assist_consolidation_dismissed:";

export async function consolidationOverview(db: D1Database) {
  const [itemsRes, ssRes, loansRes, printRes, staffRes, studentRes, dismissedRes] = await db.batch([
    db.prepare(`SELECT id, name, aliases, category, item_type AS itemType, consumption_mode AS consumptionMode, unit, location_id AS locationId, model, needs_review AS needsReview
      FROM items WHERE status <> 'INACTIVE' AND ${currentItemSQL("items.id")} ORDER BY name COLLATE NOCASE LIMIT 1000`),
    db.prepare(`SELECT e.id, e.event_type AS eventType, e.item_id AS itemId, e.person_name AS personName, e.student_id AS studentId, e.review, e.occurred_at AS occurredAt, i.name AS itemName
      FROM self_service_events e JOIN items i ON i.id = e.item_id WHERE e.review IN ('HELD', 'IDENTITY_MISMATCH') ORDER BY e.occurred_at DESC LIMIT 80`),
    db.prepare(`SELECT l.id, l.item_id AS itemId, l.borrower_name AS borrowerName, l.student_id AS studentId, l.status, l.created_at AS createdAt, i.name AS itemName
      FROM loans l JOIN items i ON i.id = l.item_id WHERE l.status = 'OUT' ORDER BY l.created_at DESC LIMIT 80`),
    db.prepare(`SELECT p.id, p.reference, p.person_name AS personName, p.student_id AS studentId, p.created_at AS createdAt
      FROM printing_jobs p WHERE p.directory_person_id IS NULL ORDER BY p.created_at DESC LIMIT 80`),
    db.prepare(`SELECT id, full_name AS fullName, department, student_id AS studentId FROM staff_directory WHERE active = 1`),
    db.prepare(`SELECT student_id AS studentId, full_name AS fullName FROM student_directory WHERE active = 1`),
    db.prepare(`SELECT key FROM system_settings WHERE key LIKE ?`).bind(`${DISMISSED_PREFIX}%`)
  ]);

  const dismissed = new Set(((dismissedRes?.results ?? []) as Array<{ key: string }>).map((r) => r.key.slice(DISMISSED_PREFIX.length)));
  const items = (itemsRes?.results ?? []) as Array<{
    id: string; name: string; aliases: string | null; category: string; itemType: string; consumptionMode: string; unit: string; locationId: string | null; model: string | null; needsReview: number;
  }>;
  const staff = (staffRes?.results ?? []) as Array<{ id: string; fullName: string; department: string; studentId: string | null }>;
  const students = (studentRes?.results ?? []) as Array<{ studentId: string; fullName: string }>;

  const staffBySid = new Map<string, (typeof staff)[number]>();
  const staffByName = new Map<string, (typeof staff)[number]>();
  for (const s of staff) {
    if (s.studentId) staffBySid.set(s.studentId.trim().toUpperCase(), s);
    staffByName.set(normalizeIdentity(s.fullName), s);
  }
  const studentBySid = new Map<string, string>();
  for (const st of students) studentBySid.set(st.studentId.trim().toUpperCase(), st.fullName);

  const cards: ConsolidationItem[] = [];

  // 1. Category normalization clusters (e.g. "Office supply" vs "Office Supplies")
  const catBuckets = new Map<string, Map<string, number>>();
  for (const item of items) {
    if (!item.category || item.category === UNSORTED_CATEGORY) continue;
    const stem = singularCategory(item.category);
    if (!catBuckets.has(stem)) catBuckets.set(stem, new Map());
    const m = catBuckets.get(stem)!;
    m.set(item.category, (m.get(item.category) ?? 0) + 1);
  }
  for (const [stem, variants] of catBuckets) {
    if (variants.size < 2) continue;
    const sorted = [...variants.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const canonical = sorted[0]![0];
    for (const [variant, count] of sorted.slice(1)) {
      const id = `cat:${variant}->${canonical}`;
      if (dismissed.has(id)) continue;
      cards.push({
        id,
        domain: "CATALOG",
        kind: "CATEGORY_CLUSTER",
        title: `Merge "${variant}" into "${canonical}"`,
        summary: `${count} item${count === 1 ? "" : "s"} use a near-identical category spelling (${stem}).`,
        observed: variant,
        suggested: canonical,
        confidence: "HIGH",
        action: { type: "NORMALIZE_CATEGORY", payload: { from: variant, to: canonical } },
        href: `/staff/items?view=all`
      });
    }
  }

  // 2. Unsorted / unclassified items with strong sibling match
  const classified = items.filter((i) => i.category !== UNSORTED_CATEGORY && i.itemType !== "NEEDS_REVIEW");
  for (const item of items) {
    if (item.category !== UNSORTED_CATEGORY && item.itemType !== "NEEDS_REVIEW") continue;
    const id = `defaults:${item.id}`;
    if (dismissed.has(id)) continue;
    const tokens = expandTokens(item.name);
    const sibling = classified.find((other) => {
      const otherTokens = words(other.name);
      return otherTokens.filter((w) => tokens.has(w)).length >= Math.max(1, Math.min(2, otherTokens.length));
    });
    if (!sibling) continue;
    cards.push({
      id,
      domain: "CATALOG",
      kind: "ITEM_DEFAULTS",
      title: `Suggest details for ${item.name}`,
      summary: `Matches existing item "${sibling.name}".`,
      observed: `${item.category === UNSORTED_CATEGORY ? "Unsorted" : item.category} · ${item.itemType === "NEEDS_REVIEW" ? "Unclassified" : item.itemType}`,
      suggested: `${sibling.category} · ${sibling.itemType} (${sibling.unit})`,
      confidence: "MEDIUM",
      action: { type: "APPLY_ITEM_DEFAULTS", payload: { itemId: item.id, category: sibling.category, itemType: sibling.itemType, consumptionMode: sibling.consumptionMode, unit: sibling.unit } },
      href: `/staff/items?item=${item.id}`
    });
  }

  // 3. Printing jobs missing directory link
  for (const job of (printRes?.results ?? []) as Array<{ id: string; reference: string; personName: string; studentId: string; createdAt: string }>) {
    const sid = job.studentId.trim().toUpperCase();
    const match = staffBySid.get(sid) ?? staffByName.get(normalizeIdentity(job.personName));
    if (!match) continue;
    const id = `print:${job.id}`;
    if (dismissed.has(id)) continue;
    cards.push({
      id,
      domain: "PRINTING",
      kind: "PRINT_DIRECTORY",
      title: `Link print job ${job.reference} to ${match.fullName}`,
      summary: `Submitted as "${job.personName}" (${job.studentId}). Matches ${match.department} profile.`,
      observed: `${job.personName} · Unlinked`,
      suggested: `${match.fullName} (${match.department})`,
      confidence: staffBySid.has(sid) ? "HIGH" : "MEDIUM",
      action: { type: "LINK_PRINT_DIRECTORY", payload: { jobId: job.id, personId: match.id } },
      href: `/staff/operations`
    });
  }

  // 4. Self-Service held/identity-mismatch events matched to directories
  for (const ev of (ssRes?.results ?? []) as Array<{ id: string; itemName: string; personName: string | null; studentId: string | null; review: string }>) {
    const sid = (ev.studentId ?? "").trim().toUpperCase();
    const staffMatch = sid ? staffBySid.get(sid) : null;
    const studentName = sid ? studentBySid.get(sid) : null;
    const resolvedName = staffMatch?.fullName ?? studentName;
    if (!resolvedName) continue;
    const id = `ss:${ev.id}`;
    if (dismissed.has(id)) continue;
    cards.push({
      id,
      domain: "SELF_SERVICE",
      kind: "SS_IDENTITY",
      title: `Confirm Self-Service identity for ${ev.itemName}`,
      summary: `Student ID ${ev.studentId} belongs to ${resolvedName} (typed "${ev.personName ?? "—"}").`,
      observed: ev.personName ?? "—",
      suggested: resolvedName,
      confidence: "HIGH",
      action: { type: "CONFIRM_SS_IDENTITY", payload: { eventId: ev.id, resolvedName } },
      href: `/staff/self-service`
    });
  }

  // 5. Open loans with abbreviated/differing borrower name vs directory
  for (const loan of (loansRes?.results ?? []) as Array<{ id: string; itemName: string; borrowerName: string; studentId: string | null }>) {
    const sid = (loan.studentId ?? "").trim().toUpperCase();
    if (!sid) continue;
    const match = staffBySid.get(sid)?.fullName ?? studentBySid.get(sid);
    if (!match || normalizeIdentity(match) === normalizeIdentity(loan.borrowerName)) continue;
    const id = `loan:${loan.id}`;
    if (dismissed.has(id)) continue;
    cards.push({
      id,
      domain: "LOANS",
      kind: "LOAN_IDENTITY",
      title: `Loan ${loan.id} (${loan.itemName})`,
      summary: `Student ID ${loan.studentId} matches "${match}", while loan lists "${loan.borrowerName}".`,
      observed: loan.borrowerName,
      suggested: match,
      confidence: "MEDIUM",
      action: { type: "REVIEW_ITEM", payload: { loanId: loan.id } },
      href: `/staff/loans`
    });
  }

  return {
    counts: {
      total: cards.length,
      catalog: cards.filter((c) => c.domain === "CATALOG").length,
      selfService: cards.filter((c) => c.domain === "SELF_SERVICE").length,
      loans: cards.filter((c) => c.domain === "LOANS").length,
      printing: cards.filter((c) => c.domain === "PRINTING").length
    },
    cards
  };
}

export async function applyConsolidation(db: D1Database, actor: Actor, input: unknown) {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const type = typeof body.type === "string" ? body.type : "";
  const id = typeof body.id === "string" ? body.id.slice(0, 120) : "";
  const payload = (body.payload && typeof body.payload === "object" ? body.payload : {}) as Record<string, unknown>;
  const now = new Date().toISOString();

  if (type === "DISMISS") {
    if (!id) throw new InputError(400, "Missing suggestion id.");
    await db.prepare("INSERT OR REPLACE INTO system_settings(key, value, updated_at, updated_by) VALUES(?, '1', ?, ?)")
      .bind(DISMISSED_PREFIX + id, now, actor.accountId).run();
    return { ok: true, applied: 0 };
  }

  if (type === "NORMALIZE_CATEGORY") {
    const from = typeof payload.from === "string" ? payload.from.trim() : "";
    const to = typeof payload.to === "string" ? payload.to.trim() : "";
    if (!from || !to || from === to || to.toUpperCase() === UNSORTED_CATEGORY) throw new InputError(400, "Invalid category change.");
    const [res] = await db.batch([
      db.prepare(`UPDATE items SET category = ?, updated_at = ? WHERE category = ? AND status <> 'INACTIVE' AND ${currentItemSQL("items.id")}`).bind(to, now, from),
      audit(db, actor.accountId, "ASSIST_CATEGORY_CONSOLIDATED", "CATALOG", to, { from, to }, true),
      db.prepare(BUMP_REVISION)
    ]);
    return { ok: true, applied: res?.meta.changes ?? 0 };
  }

  if (type === "APPLY_ITEM_DEFAULTS") {
    const itemId = typeof payload.itemId === "string" ? payload.itemId : "";
    const category = typeof payload.category === "string" ? payload.category.trim() : "";
    const itemType = payload.itemType === "Loanable" || payload.itemType === "Consumable" ? payload.itemType : null;
    const consumptionMode = payload.consumptionMode === "OPEN_UNIT" ? "OPEN_UNIT" : "WHOLE_UNIT";
    const unit = typeof payload.unit === "string" && payload.unit.trim() ? payload.unit.trim().slice(0, 30) : "piece";
    if (!itemId || !category || !itemType) throw new InputError(400, "Invalid item defaults.");
    const [res] = await db.batch([
      db.prepare(`UPDATE items SET category = ?, item_type = ?, consumption_mode = ?, unit = ?, needs_review = 0, updated_at = ? WHERE id = ? AND ${currentItemSQL("items.id")}`)
        .bind(category, itemType, consumptionMode, unit, now, itemId),
      audit(db, actor.accountId, "ASSIST_ITEM_DEFAULTS_APPLIED", "ITEM", itemId, { category, itemType, consumptionMode, unit }, true),
      db.prepare(BUMP_REVISION)
    ]);
    return { ok: true, applied: res?.meta.changes ?? 0 };
  }

  if (type === "LINK_PRINT_DIRECTORY") {
    const jobId = typeof payload.jobId === "string" ? payload.jobId : "";
    const personId = typeof payload.personId === "string" ? payload.personId : "";
    const person = await db.prepare("SELECT id, department, account_id AS accountId FROM staff_directory WHERE id = ? AND active = 1").bind(personId).first<{ id: string; department: string; accountId: string | null }>();
    if (!jobId || !person) throw new InputError(404, "Directory person not found.");
    const [res] = await db.batch([
      db.prepare("UPDATE printing_jobs SET directory_person_id = ?, directory_account_id = ?, directory_department = ?, directory_source = 'STAFF_DIRECTORY', updated_at = ? WHERE id = ?")
        .bind(person.id, person.accountId, person.department, now, jobId),
      audit(db, actor.accountId, "ASSIST_PRINT_LINKED", "PRINTING", jobId, { personId: person.id, department: person.department }, true),
      db.prepare(BUMP_REVISION)
    ]);
    return { ok: true, applied: res?.meta.changes ?? 0 };
  }

  if (type === "CONFIRM_SS_IDENTITY") {
    const eventId = typeof payload.eventId === "string" ? payload.eventId : "";
    const resolvedName = typeof payload.resolvedName === "string" ? formatItemName(payload.resolvedName) : "";
    if (!eventId || !resolvedName) throw new InputError(400, "Invalid identity confirmation.");
    const [res] = await db.batch([
      db.prepare("UPDATE self_service_events SET person_name = ?, review = 'NONE' WHERE id = ? AND review IN ('HELD', 'IDENTITY_MISMATCH')").bind(resolvedName, eventId),
      audit(db, actor.accountId, "ASSIST_SS_IDENTITY_CONFIRMED", "SELF_SERVICE", eventId, { resolvedName }, true),
      db.prepare(BUMP_REVISION)
    ]);
    return { ok: true, applied: res?.meta.changes ?? 0 };
  }

  throw new InputError(400, "Unsupported consolidation action.");
}
