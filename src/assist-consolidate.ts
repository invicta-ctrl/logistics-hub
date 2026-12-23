import { type AiRunner, photoName } from "./ambient-assist";
import { UNSORTED_CATEGORY, behaviourFields, formatItemName, openUnitCandidate } from "./catalog-policy";
import { normalizeIdentity } from "./directory-policy";
import { words } from "./duplicates";
import { type Actor, BUMP_REVISION, InputError, audit, currentItemSQL } from "./inventory";
import { knowledgeHints } from "./item-knowledge";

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
  ["broom", "walis", "dustpan", "mop", "cleaning"],
  ["alcohol", "sanitizer", "disinfectant", "isopropyl", "ethyl"],
  ["tissue", "paper towel", "toilet paper", "napkin"],
  ["dishwashing", "detergent", "bleach", "liquid soap", "soap"],
  ["ink", "toner", "cartridge", "ink refill", "printer ink"]
];

const GRADUAL_UNIT_WORDS = new Set(["bottle", "roll", "pack", "box", "can", "tube", "jar", "ream", "gallon", "tub", "pouch", "container"]);
const LOANABLE_PHRASES = [
  "extension cord", "ext cord", "extension wire", "power strip", "surge protector",
  "microphone", "wireless mic", "lapel", "wired mic", "hdmi", "vga", "display cable",
  "projector", "speaker", "tripod", "megaphone", "clicker", "adapter", "ladder"
];

function hasLoanableCue(name: string, aliases: string | null): boolean {
  const joined = words(`${name} ${aliases ?? ""}`).join(" ");
  return LOANABLE_PHRASES.some((phrase) => joined.includes(phrase));
}

function formatModeLabel(itemType: string, consumptionMode: string): string {
  if (itemType === "Loanable") return "Loanable";
  return consumptionMode === "OPEN_UNIT" ? "Consumable · Used gradually" : "Consumable · Used whole";
}

function voteField<T extends string>(votes: Map<T, number>): { value: T; count: number; total: number } | null {
  let total = 0;
  let best: [T, number] | null = null;
  let tied = false;
  for (const [value, count] of votes) {
    total += count;
    if (!best || count > best[1]) {
      best = [value, count];
      tied = false;
    } else if (count === best[1]) {
      tied = true;
    }
  }
  if (!best || tied) return null;
  return { value: best[0], count: best[1], total };
}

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
  reason?: string;
  observed: string;
  suggested: string;
  confidence: "HIGH" | "MEDIUM";
  action: {
    type: "NORMALIZE_CATEGORY" | "APPLY_ITEM_DEFAULTS" | "LINK_PRINT_DIRECTORY" | "CONFIRM_SS_IDENTITY" | "REVIEW_ITEM";
    payload: Record<string, unknown>;
  };
  href: string;
};

type CatalogItemRow = {
  id: string;
  name: string;
  aliases: string | null;
  category: string;
  itemType: string;
  consumptionMode: string;
  unit: string;
  locationId: string | null;
  model: string | null;
  needsReview: number;
};

type ItemUsage = {
  openUnitCount: number;
  loanCount: number;
  outMovementCount: number;
};

type ClassificationSuggestion = {
  category: string;
  itemType: "Loanable" | "Consumable";
  consumptionMode: "WHOLE_UNIT" | "OPEN_UNIT";
  unit: string;
  reason: string;
  confidence: "HIGH" | "MEDIUM";
  isGradualMismatch: boolean;
};

function inferClassification(
  item: CatalogItemRow,
  classified: CatalogItemRow[],
  categories: string[],
  usage: ItemUsage
): ClassificationSuggestion | null {
  const needsClassification = item.needsReview === 1 || item.category === UNSORTED_CATEGORY || item.itemType === "NEEDS_REVIEW";
  const kb = knowledgeHints(item.name, categories, item.aliases);
  const unitLower = item.unit.trim().toLowerCase();
  const unitIsGradual = GRADUAL_UNIT_WORDS.has(unitLower);
  const loanableCue = hasLoanableCue(item.name, item.aliases);

  // Sibling-item voting using expanded Philippine / USC synonym tokens
  const tokens = expandTokens(`${item.name} ${item.aliases ?? ""}`);
  const siblings = classified
    .filter((other) => other.id !== item.id)
    .map((other) => {
      const otherTokens = words(`${other.name} ${other.aliases ?? ""}`);
      const hits = otherTokens.filter((w) => tokens.has(w)).length;
      const needed = otherTokens.length <= 2 ? 1 : Math.min(2, otherTokens.length);
      return { other, hits, needed };
    })
    .filter((entry) => entry.hits >= entry.needed)
    .sort((a, b) => b.hits - a.hits);

  const catVotes = new Map<string, number>();
  const typeVotes = new Map<"Loanable" | "Consumable", number>();
  const modeVotes = new Map<"WHOLE_UNIT" | "OPEN_UNIT", number>();
  const unitVotes = new Map<string, number>();
  for (const { other, hits } of siblings) {
    if (other.category && other.category !== UNSORTED_CATEGORY) catVotes.set(other.category, (catVotes.get(other.category) ?? 0) + hits);
    if (other.itemType === "Loanable" || other.itemType === "Consumable") typeVotes.set(other.itemType, (typeVotes.get(other.itemType) ?? 0) + hits);
    if (other.consumptionMode === "OPEN_UNIT" || other.consumptionMode === "WHOLE_UNIT") modeVotes.set(other.consumptionMode, (modeVotes.get(other.consumptionMode) ?? 0) + hits);
    if (other.unit.trim()) unitVotes.set(other.unit.trim(), (unitVotes.get(other.unit.trim()) ?? 0) + hits);
  }
  const catVote = voteField(catVotes);
  const typeVote = voteField(typeVotes);
  const modeVote = voteField(modeVotes);
  const unitVote = voteField(unitVotes);
  const topSibling = siblings[0]?.other ?? null;

  // Determine whether this is a gradual-use / mode mismatch on an already-classified item
  const hasOpenUnitHistory = usage.openUnitCount > 0;
  const hasLoanHistory = usage.loanCount > 0;
  const kbGradual = kb.behaviour?.value === "GRADUAL";
  const kbConsume = kb.behaviour?.value === "CONSUME";
  const kbBorrow = kb.behaviour?.value === "BORROW";
  const gradualMismatch =
    item.itemType === "Consumable" &&
    item.consumptionMode !== "OPEN_UNIT" &&
    (hasOpenUnitHistory || kbGradual || openUnitCandidate({ itemType: item.itemType, consumptionMode: item.consumptionMode, status: "ACTIVE", unit: item.unit }));
  const loanableModeMismatch = item.itemType === "Loanable" && item.consumptionMode === "OPEN_UNIT";

  if (!needsClassification && !gradualMismatch && !loanableModeMismatch) return null;

  const reasons: string[] = [];

  // Category
  let category = item.category !== UNSORTED_CATEGORY ? item.category : "";
  if (!category && catVote) {
    category = catVote.value;
    reasons.push(topSibling ? `Category matches "${topSibling.name}"` : `Category voted by similar items`);
  } else if (!category && kb.category) {
    category = kb.category.value;
    reasons.push(kb.category.why);
  }

  // Unit
  let unit = item.unit.trim();
  if (kb.unit && (!unit || unit.toLowerCase() === "piece" || kb.unit.value !== unit.toLowerCase())) {
    if (!unit || unit.toLowerCase() === "piece") {
      unit = kb.unit.value;
      reasons.push(kb.unit.why);
    }
  } else if ((!unit || unit.toLowerCase() === "piece") && unitVote) {
    unit = unitVote.value;
  }
  if (!unit) unit = "piece";

  // Item type (Consumable vs Loanable)
  let itemType: "Loanable" | "Consumable" | null =
    item.itemType === "Loanable" || item.itemType === "Consumable" ? item.itemType : null;
  if (!itemType) {
    if (hasOpenUnitHistory) {
      itemType = "Consumable";
      reasons.push(`Has ${usage.openUnitCount} open unit record${usage.openUnitCount === 1 ? "" : "s"}`);
    } else if (hasLoanHistory) {
      itemType = "Loanable";
      reasons.push(`Borrowed ${usage.loanCount} time${usage.loanCount === 1 ? "" : "s"} in loan history`);
    } else if (kbBorrow) {
      itemType = "Loanable";
      reasons.push(kb.behaviour!.why);
    } else if (typeVote) {
      itemType = typeVote.value;
      if (topSibling && !reasons.some((r) => r.includes(topSibling.name))) reasons.push(`Type matches "${topSibling.name}"`);
    } else if (kbGradual || kbConsume) {
      itemType = "Consumable";
      reasons.push(kb.behaviour!.why);
    } else if (loanableCue) {
      itemType = "Loanable";
      reasons.push("Equipment keyword usually lent and returned");
    } else if (unitIsGradual || GRADUAL_UNIT_WORDS.has(unit.toLowerCase())) {
      itemType = "Consumable";
      reasons.push(`Packaged by the ${unit.toLowerCase()} (typically consumable)`);
    }
  }

  // Consumption mode (OPEN_UNIT vs WHOLE_UNIT)
  let consumptionMode: "WHOLE_UNIT" | "OPEN_UNIT" = "WHOLE_UNIT";
  if (itemType === "Loanable") {
    consumptionMode = "WHOLE_UNIT";
    if (loanableModeMismatch) reasons.push("Loanable items are tracked as whole units");
  } else if (hasOpenUnitHistory) {
    consumptionMode = "OPEN_UNIT";
    if (!reasons.some((r) => r.includes("open unit"))) {
      reasons.push(`Has ${usage.openUnitCount} historical open unit${usage.openUnitCount === 1 ? "" : "s"}`);
    }
  } else if (kbGradual) {
    consumptionMode = "OPEN_UNIT";
    if (!reasons.includes(kb.behaviour!.why)) reasons.push(kb.behaviour!.why);
  } else if (kbConsume) {
    consumptionMode = "WHOLE_UNIT";
    if (!reasons.includes(kb.behaviour!.why)) reasons.push(kb.behaviour!.why);
  } else if (unitIsGradual || GRADUAL_UNIT_WORDS.has(unit.toLowerCase())) {
    consumptionMode = "OPEN_UNIT";
    const msg = `Counted by the ${unit.toLowerCase()}, usually opened and used gradually`;
    if (!reasons.includes(msg)) reasons.push(msg);
  } else if (modeVote?.value === "OPEN_UNIT" && !loanableCue) {
    consumptionMode = "OPEN_UNIT";
    reasons.push(topSibling ? `Similar item "${topSibling.name}" is used gradually` : "Similar items are used gradually");
  } else if (item.consumptionMode === "OPEN_UNIT" && !needsClassification) {
    consumptionMode = "OPEN_UNIT";
  }

  // Require at least a valid category AND itemType to emit an actionable suggestion
  if (!category && itemType === "Consumable" && reasons.length === 0) return null;
  if (!category || !itemType) {
    // Allow gradual-use mismatch cards even if category came from the item itself
    if (needsClassification && (!category || !itemType)) {
      if (!itemType && category) itemType = behaviourFields("CONSUME").itemType as "Consumable";
      else return null;
    } else {
      return null;
    }
  }

  if (reasons.length === 0 && topSibling) {
    reasons.push(`Matches existing item "${topSibling.name}"`);
  }
  if (reasons.length === 0 && usage.outMovementCount >= 3 && consumptionMode === "OPEN_UNIT") {
    reasons.push(`${usage.outMovementCount} outgoing stock movements recorded`);
  }
  if (reasons.length === 0) {
    reasons.push(item.needsReview === 1 ? "Marked for review" : "Classification details incomplete");
  }

  const confidence: "HIGH" | "MEDIUM" =
    hasOpenUnitHistory || hasLoanHistory || (kbGradual && (unitIsGradual || GRADUAL_UNIT_WORDS.has(unit.toLowerCase()))) || (siblings.length >= 2 && catVote !== null)
      ? "HIGH"
      : "MEDIUM";

  return {
    category,
    itemType,
    consumptionMode,
    unit,
    reason: reasons.join(" · "),
    confidence,
    isGradualMismatch: !needsClassification && (gradualMismatch || loanableModeMismatch)
  };
}

const singularCategory = (cat: string) => cat.trim().toLowerCase().replace(/ies$/, "y").replace(/s$/, "");
const DISMISSED_PREFIX = "assist_consolidation_dismissed:";

export async function consolidationOverview(db: D1Database) {
  const [itemsRes, ssRes, loansRes, printRes, staffRes, studentRes, dismissedRes, openUnitsRes, loanUsageRes, movementUsageRes] = await db.batch([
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
    db.prepare(`SELECT key FROM system_settings WHERE key LIKE ?`).bind(`${DISMISSED_PREFIX}%`),
    db.prepare(`SELECT item_id AS itemId, COUNT(*) AS cnt FROM open_units GROUP BY item_id`),
    db.prepare(`SELECT item_id AS itemId, COUNT(*) AS cnt FROM loans GROUP BY item_id`),
    db.prepare(`SELECT item_id AS itemId, COUNT(*) AS cnt FROM inventory_movements WHERE direction = 'OUT' AND status = 'POSTED' GROUP BY item_id`)
  ]);

  const dismissed = new Set(((dismissedRes?.results ?? []) as Array<{ key: string }>).map((r) => r.key.slice(DISMISSED_PREFIX.length)));
  const items = (itemsRes?.results ?? []) as CatalogItemRow[];
  const staff = (staffRes?.results ?? []) as Array<{ id: string; fullName: string; department: string; studentId: string | null }>;
  const students = (studentRes?.results ?? []) as Array<{ studentId: string; fullName: string }>;

  const usageByItem = new Map<string, ItemUsage>();
  const getUsage = (itemId: string): ItemUsage => {
    let entry = usageByItem.get(itemId);
    if (!entry) {
      entry = { openUnitCount: 0, loanCount: 0, outMovementCount: 0 };
      usageByItem.set(itemId, entry);
    }
    return entry;
  };
  for (const row of (openUnitsRes?.results ?? []) as Array<{ itemId: string; cnt: number }>) {
    getUsage(row.itemId).openUnitCount = Number(row.cnt) || 0;
  }
  for (const row of (loanUsageRes?.results ?? []) as Array<{ itemId: string; cnt: number }>) {
    getUsage(row.itemId).loanCount = Number(row.cnt) || 0;
  }
  for (const row of (movementUsageRes?.results ?? []) as Array<{ itemId: string; cnt: number }>) {
    getUsage(row.itemId).outMovementCount = Number(row.cnt) || 0;
  }

  const categories = [...new Set(items.map((i) => i.category.trim()).filter((c) => c && c.toUpperCase() !== UNSORTED_CATEGORY))].sort((a, b) => a.localeCompare(b));

  const staffBySid = new Map<string, (typeof staff)[number]>();
  const staffByName = new Map<string, (typeof staff)[number]>();
  for (const s of staff) {
    if (s.studentId) staffBySid.set(s.studentId.trim().toUpperCase(), s);
    staffByName.set(normalizeIdentity(s.fullName), s);
  }
  const studentBySid = new Map<string, string>();
  for (const st of students) studentBySid.set(st.studentId.trim().toUpperCase(), st.fullName);

  const cards: ConsolidationItem[] = [];
  const dismissedCards: ConsolidationItem[] = [];
  const pushCard = (card: ConsolidationItem) => {
    if (dismissed.has(card.id)) dismissedCards.push(card);
    else cards.push(card);
  };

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
      pushCard({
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

  // 2. Full item classification & gradual-use recommendations
  //    (needs_review = 1, UNSORTED, NEEDS_REVIEW, or mismatched consumption_mode)
  const classified = items.filter((i) => i.category !== UNSORTED_CATEGORY && i.itemType !== "NEEDS_REVIEW" && i.needsReview === 0);
  for (const item of items) {
    const id = `defaults:${item.id}`;
    const rec = inferClassification(item, classified, categories, getUsage(item.id));
    if (!rec) continue;
    const observedCategory = item.category === UNSORTED_CATEGORY ? "Unsorted" : item.category;
    const observedMode = item.itemType === "NEEDS_REVIEW" ? "Unclassified" : formatModeLabel(item.itemType, item.consumptionMode);
    pushCard({
      id,
      domain: "CATALOG",
      kind: "ITEM_DEFAULTS",
      title: rec.isGradualMismatch
        ? rec.consumptionMode === "OPEN_UNIT"
          ? `Mark ${item.name} as used gradually`
          : `Mark ${item.name} as used whole`
        : `Classify ${item.name}`,
      summary: rec.reason,
      reason: rec.reason,
      observed: `${observedCategory} · ${observedMode} (${item.unit})`,
      suggested: `${rec.category} · ${formatModeLabel(rec.itemType, rec.consumptionMode)} (${rec.unit})`,
      confidence: rec.confidence,
      action: {
        type: "APPLY_ITEM_DEFAULTS",
        payload: {
          itemId: item.id,
          category: rec.category,
          itemType: rec.itemType,
          consumptionMode: rec.consumptionMode,
          unit: rec.unit,
          reason: rec.reason
        }
      },
      href: `/staff/items?item=${item.id}`
    });
  }

  // 3. Printing jobs missing directory link
  for (const job of (printRes?.results ?? []) as Array<{ id: string; reference: string; personName: string; studentId: string; createdAt: string }>) {
    const sid = job.studentId.trim().toUpperCase();
    const match = staffBySid.get(sid) ?? staffByName.get(normalizeIdentity(job.personName));
    if (!match) continue;
    const id = `print:${job.id}`;
    pushCard({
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
    pushCard({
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
    pushCard({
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
      printing: cards.filter((c) => c.domain === "PRINTING").length,
      dismissed: dismissedCards.length
    },
    categories,
    cards,
    dismissedCards
  };
}

function asPlainObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export async function applyConsolidation(db: D1Database, actor: Actor, input: unknown) {
  const body = asPlainObject(input) ?? {};
  const type = typeof body.type === "string" ? body.type : "";
  const id = typeof body.id === "string" ? body.id.slice(0, 120) : "";
  const basePayload = asPlainObject(body.payload) ?? {};
  if (body.overrides !== undefined && asPlainObject(body.overrides) === null) {
    throw new InputError(400, "Invalid overrides payload.");
  }
  const overrides = asPlainObject(body.overrides) ?? {};
  const payload = { ...basePayload, ...overrides };
  const now = new Date().toISOString();

  if (type === "DISMISS") {
    if (!id) throw new InputError(400, "Missing suggestion id.");
    await db.prepare("INSERT OR REPLACE INTO system_settings(key, value, updated_at, updated_by) VALUES(?, '1', ?, ?)")
      .bind(DISMISSED_PREFIX + id, now, actor.accountId).run();
    return { ok: true, applied: 0 };
  }

  if (type === "RESTORE") {
    if (!id) throw new InputError(400, "Missing suggestion id.");
    await db.prepare("DELETE FROM system_settings WHERE key = ?").bind(DISMISSED_PREFIX + id).run();
    return { ok: true, restored: 1 };
  }

  if (type === "RESTORE_ALL") {
    const res = await db.prepare("DELETE FROM system_settings WHERE key LIKE ?").bind(`${DISMISSED_PREFIX}%`).run();
    return { ok: true, restored: res?.meta.changes ?? 0 };
  }

  if (type === "APPLY_BATCH") {
    const rawItems = Array.isArray(body.items) ? body.items : null;
    if (!rawItems || !rawItems.length) throw new InputError(400, "No suggestions selected.");
    if (rawItems.length > 50) throw new InputError(400, "Each batch chunk supports up to 50 suggestions.");
    let applied = 0;
    let failed = 0;
    const errors: Array<{ id: string; message: string }> = [];
    const clearDismissedIds: string[] = [];
    for (const item of rawItems) {
      const rec = asPlainObject(item);
      const itemId = typeof rec?.id === "string" ? rec.id : "";
      const itemType = typeof rec?.type === "string" ? rec.type : "";
      if (!rec || !itemType || itemType === "APPLY_BATCH" || itemType === "REVIEW_ITEM") {
        failed += 1;
        errors.push({ id: itemId, message: "Unsupported batch action." });
        continue;
      }
      try {
        await applyConsolidation(db, actor, rec);
        if (itemId && itemType !== "DISMISS" && itemType !== "RESTORE" && itemType !== "RESTORE_ALL") {
          clearDismissedIds.push(itemId);
        }
        applied += 1;
      } catch (err) {
        failed += 1;
        errors.push({ id: itemId, message: err instanceof Error ? err.message : "Failed to apply." });
      }
    }
    if (clearDismissedIds.length) {
      await db.batch(
        clearDismissedIds.map((itemId) =>
          db.prepare("DELETE FROM system_settings WHERE key = ?").bind(DISMISSED_PREFIX + itemId)
        )
      );
    }
    return { ok: true, applied, failed, errors };
  }

  if (type === "NORMALIZE_CATEGORY") {
    const from = typeof payload.from === "string" ? payload.from.trim() : "";
    const to = typeof payload.to === "string" ? payload.to.trim() : "";
    const origTo = typeof basePayload.to === "string" ? basePayload.to.trim() : "";
    if (!from || !to || to.length > 80 || from === to || to.toUpperCase() === UNSORTED_CATEGORY) {
      throw new InputError(400, "Invalid category change.");
    }
    const overridden = body.overridden === true || (Object.prototype.hasOwnProperty.call(overrides, "to") && to !== origTo);
    const details = overridden ? { from, to, overridden: true, original: { to: origTo } } : { from, to, overridden: false };
    const [res] = await db.batch([
      db.prepare(`UPDATE items SET category = ?, updated_at = ? WHERE category = ? AND status <> 'INACTIVE' AND ${currentItemSQL("items.id")}`).bind(to, now, from),
      audit(db, actor.accountId, "ASSIST_CATEGORY_CONSOLIDATED", "CATALOG", to, details, true),
      db.prepare(BUMP_REVISION)
    ]);
    return { ok: true, applied: res?.meta.changes ?? 0, overridden };
  }

  if (type === "APPLY_ITEM_DEFAULTS") {
    const itemId = typeof basePayload.itemId === "string" ? basePayload.itemId : typeof payload.itemId === "string" ? payload.itemId : "";
    const category = typeof payload.category === "string" ? payload.category.trim() : "";
    if (!itemId || !category || category.length > 80 || category.toUpperCase() === UNSORTED_CATEGORY) {
      throw new InputError(400, "Invalid item category.");
    }
    if (payload.itemType !== "Loanable" && payload.itemType !== "Consumable") {
      throw new InputError(400, "Item type must be Loanable or Consumable.");
    }
    const itemType = payload.itemType;

    let consumptionMode: "WHOLE_UNIT" | "OPEN_UNIT";
    if (payload.consumptionMode === undefined) {
      consumptionMode = "WHOLE_UNIT";
    } else if (payload.consumptionMode === "OPEN_UNIT" || payload.consumptionMode === "WHOLE_UNIT") {
      consumptionMode = payload.consumptionMode;
    } else {
      throw new InputError(400, "Consumption mode must be WHOLE_UNIT or OPEN_UNIT.");
    }
    if (itemType === "Loanable" && consumptionMode === "OPEN_UNIT") {
      throw new InputError(400, "Loanable items cannot use gradual (OPEN_UNIT) consumption mode.");
    }

    let unit: string;
    if (payload.unit === undefined) {
      unit = "piece";
    } else if (typeof payload.unit === "string" && payload.unit.trim().length > 0 && payload.unit.trim().length <= 30) {
      unit = payload.unit.trim();
    } else {
      throw new InputError(400, "Invalid unit.");
    }

    const origCategory = typeof basePayload.category === "string" ? basePayload.category.trim() : "";
    const origItemType = typeof basePayload.itemType === "string" ? basePayload.itemType : "";
    const origConsumptionMode = typeof basePayload.consumptionMode === "string" ? basePayload.consumptionMode : "WHOLE_UNIT";
    const origUnit = typeof basePayload.unit === "string" ? basePayload.unit.trim() : "piece";
    const hasOverrideKeys = ["category", "itemType", "consumptionMode", "unit"].some((k) => Object.prototype.hasOwnProperty.call(overrides, k));
    const overridden =
      body.overridden === true ||
      (hasOverrideKeys &&
        (category !== origCategory || itemType !== origItemType || consumptionMode !== origConsumptionMode || unit !== origUnit));

    const details = overridden
      ? {
          category,
          itemType,
          consumptionMode,
          unit,
          overridden: true,
          original: { category: origCategory, itemType: origItemType, consumptionMode: origConsumptionMode, unit: origUnit }
        }
      : { category, itemType, consumptionMode, unit, overridden: false };

    const [res] = await db.batch([
      db.prepare(`UPDATE items SET category = ?, item_type = ?, consumption_mode = ?, unit = ?, needs_review = 0, updated_at = ? WHERE id = ? AND ${currentItemSQL("items.id")}`)
        .bind(category, itemType, consumptionMode, unit, now, itemId),
      audit(db, actor.accountId, "ASSIST_ITEM_DEFAULTS_APPLIED", "ITEM", itemId, details, true),
      db.prepare(BUMP_REVISION)
    ]);
    return { ok: true, applied: res?.meta.changes ?? 0, overridden };
  }

  if (type === "LINK_PRINT_DIRECTORY") {
    const jobId = typeof basePayload.jobId === "string" ? basePayload.jobId : typeof payload.jobId === "string" ? payload.jobId : "";
    const personId = typeof payload.personId === "string" ? payload.personId.trim() : "";
    const origPersonId = typeof basePayload.personId === "string" ? basePayload.personId.trim() : "";
    const person = await db.prepare("SELECT id, department, account_id AS accountId FROM staff_directory WHERE id = ? AND active = 1").bind(personId).first<{ id: string; department: string; accountId: string | null }>();
    if (!jobId || !person) throw new InputError(404, "Directory person not found.");
    const overridden = body.overridden === true || (Object.prototype.hasOwnProperty.call(overrides, "personId") && person.id !== origPersonId);
    const details = overridden
      ? { personId: person.id, department: person.department, overridden: true, original: { personId: origPersonId } }
      : { personId: person.id, department: person.department, overridden: false };
    const [res] = await db.batch([
      db.prepare("UPDATE printing_jobs SET directory_person_id = ?, directory_account_id = ?, directory_department = ?, directory_source = 'STAFF_DIRECTORY', updated_at = ? WHERE id = ?")
        .bind(person.id, person.accountId, person.department, now, jobId),
      audit(db, actor.accountId, "ASSIST_PRINT_LINKED", "PRINTING", jobId, details, true),
      db.prepare(BUMP_REVISION)
    ]);
    return { ok: true, applied: res?.meta.changes ?? 0, overridden };
  }

  if (type === "CONFIRM_SS_IDENTITY") {
    const eventId = typeof basePayload.eventId === "string" ? basePayload.eventId : typeof payload.eventId === "string" ? payload.eventId : "";
    const resolvedName = typeof payload.resolvedName === "string" ? formatItemName(payload.resolvedName) : "";
    const origName = typeof basePayload.resolvedName === "string" ? formatItemName(basePayload.resolvedName) : "";
    if (!eventId || !resolvedName) throw new InputError(400, "Invalid identity confirmation.");
    const overridden = body.overridden === true || (Object.prototype.hasOwnProperty.call(overrides, "resolvedName") && resolvedName !== origName);
    const details = overridden
      ? { resolvedName, overridden: true, original: { resolvedName: origName } }
      : { resolvedName, overridden: false };
    const [res] = await db.batch([
      db.prepare("UPDATE self_service_events SET person_name = ?, review = 'NONE' WHERE id = ? AND review IN ('HELD', 'IDENTITY_MISMATCH')").bind(resolvedName, eventId),
      audit(db, actor.accountId, "ASSIST_SS_IDENTITY_CONFIRMED", "SELF_SERVICE", eventId, details, true),
      db.prepare(BUMP_REVISION)
    ]);
    return { ok: true, applied: res?.meta.changes ?? 0, overridden };
  }

  throw new InputError(400, "Unsupported consolidation action.");
}
