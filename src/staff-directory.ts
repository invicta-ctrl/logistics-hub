// The private USC Staff Directory (V1.3): people by department, their official USC ID scans, the explicit link to a
// sign-in, and what the existing records say they used and borrowed. Every route here is behind Administration
// (ADMIN or OWNER); changing ID scans is for the OWNER. Nothing here has a public, Self-Service or catalog address.
import { type Account, accessOf, accountAccess, canManage, newAccount, suggestUsername, throttled } from "./accounts";
import { activityPage, parseActivityQuery } from "./activity";
import { STUDENT_ID_MESSAGES, studentIdAsSent } from "./catalog-policy";
import { DEPARTMENTS, type DepartmentCode, type RosterEntry, departmentCode, normalizeIdentity, parseDirectoryRoster, sourceKey } from "./directory-policy";
import { MEDIA_ID, checkJpeg } from "./item-media";
import { InputError, LOAN_COLUMNS, actorName, audit, isoDate } from "./inventory";
import { cleanText } from "./loans";
import { type PersonRow as SearchPerson, queryWords, rankPeople } from "./search";

export const PERSON_ID = /^PER-[0-9a-f-]{36}$/;
const SIDES = ["front", "back"] as const;
type ScanSide = typeof SIDES[number];
/** A browser-made JPEG of one side of a card: enough to read the smallest print when zoomed, small enough to open fast. */
const SCAN = { edge: 2000, bytes: 1_500_000 } as const;
/** Two scans plus form framing; anything larger is refused before it is read. */
export const MAX_SCAN_BODY = 2 * SCAN.bytes + 64 * 1024;
/** One opening of a card writes one Activity entry, however many times its two images are fetched meanwhile. */
const VIEW_WINDOW_MS = 10 * 60_000;
/**
 * Beside the two scans, two small images made from them in the owner's browser: the front for the directory wall (thumb)
 * and the photo cut from the back for the profile picture (face). Same bucket, same card id, gone with the scans.
 */
const DERIVED = ["thumb", "face"] as const;
type Derived = typeof DERIVED[number];
const DERIVED_LIMIT = { edge: 900, bytes: 400_000 } as const;
const scanKey = (mediaId: string, side: ScanSide | Derived) => `ids/${mediaId}/${side}`;
const avatarKey = (mediaId: string) => `avatars/${mediaId}`;
const isOwner = (actor: Account) => actor.role === "OWNER";

/* ---------- Reading ---------- */

type PersonRow = {
  id: string; fullName: string; department: string; position: string | null; officer: number; studentId: string | null; active: number;
  sourceKey: string | null; avatarMediaId: string | null; createdAt: string; updatedAt: string; accountId: string | null; username: string | null; accountName: string | null; accountRole: string | null; accountActive: number | null; lastLoginAt: string | null; accountGroup: string | null; mediaId: string | null;
};
const PERSON_COLUMNS = `SELECT p.id, p.full_name AS fullName, p.department, p.position, p.officer, p.student_id AS studentId, p.active, p.source_key AS sourceKey, p.avatar_media_id AS avatarMediaId,
  p.created_at AS createdAt, p.updated_at AS updatedAt, a.id AS accountId, a.username, a.display_name AS accountName, a.role AS accountRole, a.active AS accountActive, a.last_login_at AS lastLoginAt, g.value AS accountGroup, c.media_id AS mediaId
  FROM staff_directory p LEFT JOIN staff_accounts a ON a.id = p.account_id LEFT JOIN system_settings g ON g.key = 'account_access:' || a.id
  LEFT JOIN staff_id_cards c ON c.person_id = p.id`;

const person = (row: PersonRow) => ({
  id: row.id, name: row.fullName, department: row.department, position: row.position, officer: row.officer === 1, studentId: row.studentId, active: row.active === 1,
  sourceKey: row.sourceKey, createdAt: row.createdAt, updatedAt: row.updatedAt, hasId: Boolean(row.mediaId), hasAvatar: Boolean(row.avatarMediaId),
  account: row.accountId ? { id: row.accountId, username: row.username!, displayName: row.accountName!, role: row.accountRole!, access: accessOf(row.accountRole as Account["role"], row.accountGroup), active: row.accountActive === 1, lastLoginAt: row.lastLoginAt } : null
});

export async function directory(db: D1Database) {
  const { results } = await db.prepare(`${PERSON_COLUMNS} ORDER BY p.full_name COLLATE NOCASE`).all<PersonRow>();
  return { people: results.map(person) };
}

/**
 * Global search's people (V1.11): ranked here, in the Worker, and only the few that match leave it, with their name, department and
 * position. The route sits under Administration, so only an administrator or owner reaches it; a student ID, an ID scan, a linked
 * sign-in or what someone borrowed is never part of the answer, and the directory is never sent whole to be searched in the browser.
 */
export async function findPeople(db: D1Database, query: string) {
  if (!queryWords(query).length) return { people: [], total: 0 };
  const { results } = await db.prepare("SELECT id, full_name AS name, department, position, officer, active FROM staff_directory")
    .all<{ id: string; name: string; department: DepartmentCode; position: string | null; officer: number; active: number }>();
  const rows: SearchPerson[] = results.map((row) => ({ ...row, departmentName: DEPARTMENTS[row.department] ?? row.department, officer: row.officer === 1, active: row.active === 1 }));
  return rankPeople(rows, query.slice(0, 120));
}

async function personRow(db: D1Database, id: string): Promise<PersonRow> {
  const row = PERSON_ID.test(id) ? await db.prepare(`${PERSON_COLUMNS} WHERE p.id = ?`).bind(id).first<PersonRow>() : null;
  if (!row) throw new InputError(404, "That person is not in the directory.");
  return row;
}

export async function personDetail(db: D1Database, id: string) {
  const row = await personRow(db, id);
  const [card, history] = await db.batch([
    db.prepare(`SELECT c.media_id AS mediaId, c.front_width AS frontWidth, c.front_height AS frontHeight, c.back_width AS backWidth, c.back_height AS backHeight,
      c.source_front AS sourceFront, c.source_back AS sourceBack, c.created_at AS createdAt, a.display_name AS createdBy
      FROM staff_id_cards c LEFT JOIN staff_accounts a ON a.id = c.created_by WHERE c.person_id = ?`).bind(id),
    db.prepare(`SELECT l.created_at AS at, l.action, l.details_json AS details, ${actorName("a", "l.actor_user_id")} AS actor FROM audit_log l
      LEFT JOIN staff_accounts a ON a.id = l.actor_user_id WHERE l.entity_type = 'STAFF' AND l.entity_id = ? ORDER BY l.created_at DESC, l.rowid DESC LIMIT 50`).bind(id)
  ]);
  const scan = card!.results[0] as Record<string, string | number> | undefined;
  return {
    person: person(row),
    card: scan ? {
      mediaId: scan.mediaId, front: { width: scan.frontWidth, height: scan.frontHeight }, back: { width: scan.backWidth, height: scan.backHeight },
      sourceFront: scan.sourceFront, sourceBack: scan.sourceBack, createdAt: scan.createdAt, createdBy: scan.createdBy
    } : null,
    history: (history!.results as Array<{ at: string; action: string; details: string; actor: string | null }>).map((entry) => ({ ...entry, details: parse(entry.details) }))
  };
}

function parse(text: string | null): Record<string, unknown> {
  try { return text ? JSON.parse(text) as Record<string, unknown> : {}; } catch { return {}; }
}

/**
 * Whose records are these (amendment G, 2026-10-07): a loan or phone record belongs to a person only when its student ID is the one
 * on their directory profile (unique in the directory; letter case and outer spaces aside). The name typed with a record is not a
 * key: "Juan" with Juan Dela Cruz's ID is his (Attention asks staff to look at the name), and no name moves a record that carries
 * his ID to someone else. A person with no student ID on file has no linked records. Nothing is matched by name, photo or face.
 */
const ME = "me AS (SELECT student_id AS sid FROM staff_directory WHERE id = ?1 AND student_id IS NOT NULL)";
const owned = (sid: string) => `upper(trim(${sid})) = me.sid`;

/**
 * What this person took, used and borrowed: every phone take and every loan from the movement ledger (one row per movement, never a
 * copy), and every phone use (which moves no stock) from the phone's own record, newest first. Dates are office (Manila) days; item,
 * category and area are narrowed in the browser.
 */
export async function personUsage(db: D1Database, id: string, params: URLSearchParams) {
  await personRow(db, id);
  const from = isoDate(params.get("from") || null, "Start date");
  const to = isoDate(params.get("to") || null, "End date");
  if (from && to && from > to) throw new InputError(400, "The start date must not be after the end date.");
  const within = (at: string) => `(?2 IS NULL OR julianday(${at}) >= julianday(?2 || 'T00:00:00+08:00')) AND (?3 IS NULL OR julianday(${at}) < julianday(?3 || 'T00:00:00+08:00', '+1 day'))`;
  const { results } = await db.prepare(`WITH ${ME}
    SELECT * FROM (
      SELECT m.id, m.created_at AS at, i.id AS itemId, i.name AS itemName, i.category, COALESCE(i.stock_area, 'Inventory') AS stockArea, i.unit, m.quantity,
        CASE WHEN l.id IS NOT NULL THEN 'LOAN' ELSE 'TAKE' END AS kind, COALESCE(l.purpose, e.purpose) AS purpose, CASE WHEN e.id IS NOT NULL THEN 1 ELSE 0 END AS phone
      FROM inventory_movements m JOIN items i ON i.id = m.item_id CROSS JOIN me
      LEFT JOIN loans l ON m.movement_type = 'LOAN_OUT' AND m.related_entity_type = 'LOAN' AND l.id = m.related_entity_id
      LEFT JOIN self_service_events e ON m.related_entity_type = 'SELF_SERVICE' AND e.id = m.related_entity_id AND e.event_type = 'TAKE'
      WHERE (l.id IS NOT NULL OR e.id IS NOT NULL) AND ${owned("COALESCE(l.student_id, e.student_id)")} AND ${within("m.created_at")}
      UNION ALL
      SELECT e.id, e.occurred_at, i.id, i.name, i.category, COALESCE(i.stock_area, 'Inventory'), i.unit, e.quantity, 'USE', e.purpose, 1
      FROM self_service_events e JOIN items i ON i.id = e.item_id CROSS JOIN me
      WHERE e.event_type = 'USE' AND e.applied = 1 AND ${owned("e.student_id")} AND ${within("e.occurred_at")}
    ) ORDER BY julianday(at) DESC LIMIT 1000`).bind(id, from, to).all();
  return { usage: results, truncated: results.length === 1000 };
}

/** Loans this person borrowed, by the same matching as usage: what is out now first, then the history. */
export async function personLoans(db: D1Database, id: string) {
  await personRow(db, id);
  const { results } = await db.prepare(`WITH ${ME} ${LOAN_COLUMNS} CROSS JOIN me WHERE ${owned("l.student_id")}
    ORDER BY l.status = 'OUT' DESC, l.created_at DESC LIMIT 200`).bind(id).all();
  return { loans: results };
}

/** What the person did in Logistics Hub through their linked sign-in (the Activity feed, narrowed to that account). */
export async function personActivity(db: D1Database, id: string, cursor: string | null) {
  const row = await personRow(db, id);
  if (!row.accountId) return { linked: false, events: [], nextCursor: null };
  // The feed's own parser checks the page marker, exactly as for /staff/activity.
  const query = parseActivityQuery(new URLSearchParams({ actor: row.accountId, limit: "30", ...(cursor ? { cursor } : {}) }));
  return { linked: true, ...await activityPage(db, true, query) };
}

/* ---------- Profile ---------- */

type Input = Record<string, unknown>;
const body = (input: unknown): Input => input && typeof input === "object" ? input as Input : {};
const FIELD_COLUMNS = { name: "full_name", department: "department", position: "position", officer: "officer", studentId: "student_id", active: "active" } as const;
type Field = keyof typeof FIELD_COLUMNS;

function department(value: unknown): DepartmentCode {
  const code = typeof value === "string" ? departmentCode(value) : null;
  if (!code) throw new InputError(400, "Choose a department.");
  return code;
}

/**
 * The profile fields present in `input`, checked: a full name, a department, an optional position and student ID, and two flags. A new
 * or changed student ID is held to the 8-digit rule (V1.16.4 §4.5, after the D2 check); `stored` is the profile's own, which an edit may
 * keep as it is.
 */
function profileFields(input: Input, stored: string | null = null): Partial<Record<Field, string | number | null>> {
  const fields: Partial<Record<Field, string | number | null>> = {};
  if ("name" in input) fields.name = cleanText(input.name, "Full name", 120, true);
  if ("department" in input) fields.department = department(input.department);
  if ("position" in input) fields.position = cleanText(input.position, "Position", 80, false);
  if ("officer" in input) fields.officer = input.officer === true ? 1 : 0;
  if ("active" in input) fields.active = input.active === false ? 0 : 1;
  if ("studentId" in input) {
    const typed = cleanText(input.studentId, "Student ID number", 30, false);
    const problem = typed && typed.toUpperCase() !== stored ? studentIdAsSent(typed) : null;
    if (problem) throw new InputError(400, STUDENT_ID_MESSAGES[problem]);
    fields.studentId = !typed ? null : typed.toUpperCase() === stored ? stored : typed;
  }
  return fields;
}

/** The database's uniqueness refusals in the words an administrator reads. */
async function unique<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("staff_directory.student_id")) throw new InputError(409, "Another person in the directory already has that student ID number.");
    if (message.includes("staff_directory.account_id")) throw new InputError(409, "That account is already linked to another person. Unlink it there first.");
    if (message.includes("staff_directory.source_key")) throw new InputError(409, "That person was already imported. Refresh the directory.");
    throw error;
  }
}

export async function createPerson(db: D1Database, actor: Account, input: unknown) {
  const fields = profileFields(body(input));
  if (!fields.name || !fields.department) throw new InputError(400, "A full name and a department are required.");
  const id = `PER-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  await unique(db.batch([
    db.prepare(`INSERT INTO staff_directory(id, full_name, department, position, officer, student_id, active, created_at, created_by, updated_at, updated_by)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, fields.name, fields.department, fields.position ?? null, fields.officer ?? 0, fields.studentId ?? null, fields.active ?? 1, now, actor.accountId, now, actor.accountId),
    audit(db, actor.accountId, "STAFF_PERSON_ADDED", "STAFF", id, { name: fields.name, department: fields.department })
  ]));
  return { id };
}

/** Saves the fields that changed, only if the profile is still the one the editor loaded (`updatedAt`). */
export async function updatePerson(db: D1Database, actor: Account, id: string, input: unknown) {
  const data = body(input);
  const current = await personRow(db, id);
  // The profile of someone linked to an administrator or owner sign-in is their verified identity: the same rule as linking it.
  if (current.accountId && !mayLink(actor, { id: current.accountId, role: current.accountRole as Account["role"] })) throw new InputError(403, "Only an owner can edit the profile of a person linked to an administrator or owner sign-in.");
  const fields = profileFields(data, current.studentId);
  const before: Record<Field, string | number | null> = { name: current.fullName, department: current.department, position: current.position, officer: current.officer, studentId: current.studentId, active: current.active };
  const changed = (Object.keys(fields) as Field[]).filter((field) => fields[field] !== before[field]);
  if (!changed.length) return { changed: 0, updatedAt: current.updatedAt };
  if (data.updatedAt !== current.updatedAt) throw new InputError(409, "Someone else changed this profile while you were editing. Your changes were not saved; review the latest and try again.");
  const now = new Date().toISOString();
  const [write] = await unique(db.batch([
    db.prepare(`UPDATE staff_directory SET ${changed.map((field) => `${FIELD_COLUMNS[field]} = ?`).join(", ")}, updated_at = ?, updated_by = ? WHERE id = ? AND updated_at = ?`)
      .bind(...changed.map((field) => fields[field]!), now, actor.accountId, id, current.updatedAt),
    // Field names only: a student ID number or a former name is never copied into the log.
    audit(db, actor.accountId, "STAFF_PROFILE_UPDATED", "STAFF", id, { name: fields.name ?? current.fullName, department: fields.department ?? current.department, fields: changed }, true)
  ]));
  if (!write!.meta.changes) throw new InputError(409, "Someone else changed this profile while you were editing. Your changes were not saved; review the latest and try again.");
  return { changed: changed.length, updatedAt: now };
}

/* ---------- Account link ---------- */

type AccountRow = { id: string; username: string; displayName: string; role: Account["role"]; active: number; personId: string | null; personName: string | null };

/** An administrator links STAFF accounts and their own; an owner links any. The same rule as managing the account itself. */
const mayLink = (actor: Account, account: Pick<AccountRow, "id" | "role">) => account.id === actor.accountId || canManage(actor, account);

export async function linkableAccounts(db: D1Database, actor: Account) {
  const { results } = await db.prepare(`SELECT a.id, a.username, a.display_name AS displayName, a.role, a.active, p.id AS personId, p.full_name AS personName, g.value AS "group"
    FROM staff_accounts a LEFT JOIN staff_directory p ON p.account_id = a.id LEFT JOIN system_settings g ON g.key = 'account_access:' || a.id ORDER BY a.display_name COLLATE NOCASE`).all<AccountRow & { group: string | null }>();
  return { accounts: results.filter((row) => mayLink(actor, row)).map(({ group, ...row }) => ({ ...row, access: accessOf(row.role, group), active: row.active === 1 })) };
}

export async function linkAccount(db: D1Database, actor: Account, id: string, input: unknown) {
  const accountId = body(input).accountId;
  const current = await personRow(db, id);
  if (typeof accountId !== "string" || !/^ACC-[A-Za-z0-9-]{1,60}$/.test(accountId)) throw new InputError(400, "Choose an account.");
  const account = await db.prepare("SELECT id, username, role FROM staff_accounts WHERE id = ?").bind(accountId).first<Pick<AccountRow, "id" | "username" | "role">>();
  if (!account) throw new InputError(404, "Account not found.");
  if (!mayLink(actor, account)) throw new InputError(403, "Only an owner can link an administrator or owner account.");
  if (current.accountId === accountId) return { linked: account.username };
  if (current.accountId) throw new InputError(409, "This person is already linked to another account. Unlink it first.");
  const [write] = await unique(db.batch([
    db.prepare("UPDATE staff_directory SET account_id = ?, updated_at = ?, updated_by = ? WHERE id = ? AND account_id IS NULL").bind(accountId, new Date().toISOString(), actor.accountId, id),
    audit(db, actor.accountId, "STAFF_ACCOUNT_LINKED", "STAFF", id, { name: current.fullName, department: current.department, username: account.username }, true)
  ]));
  if (!write!.meta.changes) throw new InputError(409, "This person was linked meanwhile. Refresh to see the latest.");
  return { linked: account.username };
}

export async function unlinkAccount(db: D1Database, actor: Account, id: string) {
  const current = await personRow(db, id);
  if (!current.accountId) return { linked: null };
  if (!mayLink(actor, { id: current.accountId, role: current.accountRole as Account["role"] })) throw new InputError(403, "Only an owner can unlink an administrator or owner account.");
  await db.batch([
    db.prepare("UPDATE staff_directory SET account_id = NULL, updated_at = ?, updated_by = ? WHERE id = ? AND account_id = ?").bind(new Date().toISOString(), actor.accountId, id, current.accountId),
    audit(db, actor.accountId, "STAFF_ACCOUNT_UNLINKED", "STAFF", id, { name: current.fullName, department: current.department, username: current.username }, true)
  ]);
  return { linked: null };
}

/**
 * A sign-in made for this person and linked to them in one step: their name, a suggested username, the role the actor may give,
 * and a generated password returned once (they must replace it at first sign-in). Written only if the person still has no
 * sign-in when it lands, so two administrators cannot both make one. Both the new account and the link are audited.
 */
export async function createLinkedAccount(db: D1Database, actor: Account, id: string, input: unknown) {
  const current = await personRow(db, id);
  if (current.accountId) throw new InputError(409, "This person already has a sign-in. Unlink it first to make a new one.");
  const data = body(input);
  const next = await newAccount(db, actor, { displayName: data.displayName ?? current.fullName, username: data.username, ...(data.access !== undefined ? { access: data.access } : { role: data.role ?? "STAFF" }), generate: true });
  const now = new Date().toISOString();
  let results: D1Result[];
  try {
    results = await db.batch([
      db.prepare(`INSERT INTO staff_accounts(id, username, display_name, password_hash, role, must_change_password, updated_at)
        SELECT ?, ?, ?, ?, ?, 1, ? WHERE EXISTS (SELECT 1 FROM staff_directory WHERE id = ? AND account_id IS NULL)`).bind(next.id, next.username, next.displayName, next.passwordHash, next.role, now, id),
      audit(db, actor.accountId, "ACCOUNT_CREATED", "ACCOUNT", next.id, { username: next.username, role: next.role, access: accessOf(next.role, next.group), person: current.fullName }, true),
      ...(next.group ? [db.prepare(`INSERT INTO system_settings(key, value, updated_at, updated_by) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM staff_accounts WHERE id = ?5)`)
        .bind(`account_access:${next.id}`, next.group, now, actor.accountId, next.id)] : []),
      db.prepare("UPDATE staff_directory SET account_id = ?, updated_at = ?, updated_by = ? WHERE id = ? AND account_id IS NULL AND EXISTS (SELECT 1 FROM staff_accounts WHERE id = ?)").bind(next.id, now, actor.accountId, id, next.id),
      audit(db, actor.accountId, "STAFF_ACCOUNT_LINKED", "STAFF", id, { name: current.fullName, department: current.department, username: next.username, created: true }, true)
    ]);
  } catch (error) {
    if (error instanceof Error && error.message.includes("staff_accounts.username")) throw new InputError(409, `The username "${next.username}" was just taken. Choose another.`);
    throw error;
  }
  if (!results[0]!.meta.changes) throw new InputError(409, "Someone linked a sign-in to this person meanwhile. Refresh the profile.");
  return { accountId: next.id, username: next.username, generatedPassword: next.generated };
}

/**
 * The person's sign-in and how it is used. Without one: a suggested username and the roles the actor may give, for making one.
 * With one: its state and, for an account the actor manages (or their own), its sign-ins, failed attempts and changes. Others'
 * administrator and owner accounts show only what Administration → Accounts already lists (state, last sign-in, sessions open).
 */
export async function personAccess(db: D1Database, actor: Account, id: string) {
  const current = await personRow(db, id);
  if (!current.accountId) return { account: null, suggestedUsername: await suggestUsername(db, current.fullName) };
  const access = await accountAccess(db, current.accountId);
  const self = current.accountId === actor.accountId;
  const manageable = !self && canManage(actor, access.account);
  if (self || manageable) return { ...access, self, manageable };
  const { failedAttempts: _hidden, ...summary } = access.account;
  return { account: summary, signIns: null, events: null, self, manageable };
}

/** The directory entry linked to a sign-in, if any: the signed-in person's own verified identity. */
export function linkedPerson(db: D1Database, accountId: string) {
  return db.prepare("SELECT full_name AS name, department, position FROM staff_directory WHERE account_id = ? AND active = 1")
    .bind(accountId).first<{ name: string; department: string; position: string | null }>();
}

/** Additional self-access metadata for the linked directory profile (avatar/ID presence and student ID). */
export async function linkedPersonMeta(db: D1Database, accountId: string) {
  const row = await db.prepare(`SELECT p.id, p.officer, p.student_id AS studentId, p.avatar_media_id AS avatarMediaId, p.updated_at AS updatedAt, c.media_id AS mediaId
    FROM staff_directory p LEFT JOIN staff_id_cards c ON c.person_id = p.id
    WHERE p.account_id = ? AND p.active = 1`).bind(accountId).first<{
      id: string; officer: number; studentId: string | null; avatarMediaId: string | null; updatedAt: string; mediaId: string | null;
    }>();
  if (!row) return null;
  return {
    id: row.id,
    officer: row.officer === 1,
    studentId: row.studentId,
    hasId: Boolean(row.mediaId),
    hasAvatar: Boolean(row.avatarMediaId),
    avatarVersion: row.avatarMediaId ? row.updatedAt : null
  };
}

/* ---------- Official USC ID scans ---------- */

async function readScans(form: FormData) {
  const read = async (side: ScanSide) => {
    const value = form.get(side);
    if (!(value instanceof File) || value.size === 0) throw new InputError(400, `The ${side} scan is missing.`);
    if (value.size > SCAN.bytes) throw new InputError(400, `The ${side} scan is too large.`);
    return checkJpeg(new Uint8Array(await value.arrayBuffer()), `${side} scan`, SCAN.edge);
  };
  return { front: await read("front"), back: await read("back") };
}

/** The optional thumbnail and profile picture sent with the scans (an older page sends neither; the owner can make them later). */
async function readDerived(form: FormData, required = false) {
  const derived: Partial<Record<Derived, Uint8Array>> = {};
  for (const kind of DERIVED) {
    const value = form.get(kind);
    // Only the thumbnail is required: a back that is not a USC ID has no photo to cut out.
    if (!(value instanceof File) || value.size === 0) { if (required && kind === "thumb") throw new InputError(400, "The thumbnail is missing."); continue; }
    if (value.size > DERIVED_LIMIT.bytes) throw new InputError(400, `The ${kind === "thumb" ? "thumbnail" : "profile picture"} is too large.`);
    derived[kind] = checkJpeg(new Uint8Array(await value.arrayBuffer()), kind === "thumb" ? "thumbnail" : "profile picture", DERIVED_LIMIT.edge).bytes;
  }
  return derived;
}

/** A source file's name as the archive had it, for reconciling the import later; never shown outside Administration. */
const sourceName = (value: unknown) => typeof value === "string" ? cleanText(value, "Source file", 300, false) : null;

async function dropScans(bucket: R2Bucket, mediaId: string): Promise<void> {
  await Promise.all([...SIDES, ...DERIVED].map((side) => bucket.delete(scanKey(mediaId, side)).catch(() => console.error("staff_id_cleanup_failed", { mediaId, side }))));
}

/** Both sides (and the thumbnail and profile picture, when sent) under a new id; if any fails, none stays behind. */
async function storeScans(bucket: R2Bucket, scans: Awaited<ReturnType<typeof readScans>>, derived: Awaited<ReturnType<typeof readDerived>> = {}): Promise<string> {
  const mediaId = crypto.randomUUID();
  try {
    for (const side of SIDES) await bucket.put(scanKey(mediaId, side), scans[side].bytes, { httpMetadata: { contentType: "image/jpeg" } });
    for (const kind of DERIVED) if (derived[kind]) await bucket.put(scanKey(mediaId, kind), derived[kind]!, { httpMetadata: { contentType: "image/jpeg" } });
  } catch (error) {
    await dropScans(bucket, mediaId);
    throw error;
  }
  return mediaId;
}

/** After a failed write: keep the files whenever D1 may already point at them (a dangling reference is worse than an unused file). */
async function rollback(db: D1Database, bucket: R2Bucket, mediaId: string, error: unknown): Promise<never> {
  const referenced = error instanceof InputError ? false : await db.prepare("SELECT 1 FROM staff_id_cards WHERE media_id = ?").bind(mediaId).first().then(Boolean, () => true);
  if (!referenced) await dropScans(bucket, mediaId);
  throw error;
}

const cardValues = (scans: Awaited<ReturnType<typeof readScans>>) => [scans.front.width, scans.front.height, scans.back.width, scans.back.height];

/**
 * One reviewed Front/Back pair from the import preflight. The person is found by the import's source key (normalised
 * identity + department), or added; then the card is attached unless they already have one. Importing the same archive
 * twice therefore changes nothing the second time, and answers which pairs were already there.
 */
export async function importPair(db: D1Database, bucket: R2Bucket, actor: Account, form: FormData) {
  if (!isOwner(actor)) throw new InputError(403, "Importing ID scans is for the owner.");
  const identity = cleanText(form.get("identity"), "Name", 120, true)!;
  const code = department(form.get("department"));
  const key = sourceKey(identity, code);
  const officer = form.get("officer") === "1" ? 1 : 0;
  const existing = await db.prepare("SELECT p.id, c.media_id AS mediaId FROM staff_directory p LEFT JOIN staff_id_cards c ON c.person_id = p.id WHERE p.source_key = ?").bind(key).first<{ id: string; mediaId: string | null }>();
  if (existing?.mediaId) return { id: existing.id, status: "exists" as const };
  const scans = await readScans(form);
  const id = existing?.id ?? `PER-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const mediaId = await storeScans(bucket, scans, await readDerived(form));
  try {
    const [, card] = await unique(db.batch([
      db.prepare(`INSERT INTO staff_directory(id, full_name, department, officer, active, source_key, created_at, created_by, updated_at, updated_by)
        VALUES(?1, ?2, ?3, ?4, 1, ?5, ?6, ?7, ?6, ?7) ON CONFLICT(source_key) DO NOTHING`).bind(id, identity, code, officer, key, now, actor.accountId),
      db.prepare(`INSERT INTO staff_id_cards(person_id, media_id, front_width, front_height, back_width, back_height, source_front, source_back, created_at, created_by)
        SELECT p.id, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM staff_directory p WHERE p.source_key = ? AND NOT EXISTS (SELECT 1 FROM staff_id_cards c WHERE c.person_id = p.id)`)
        .bind(mediaId, ...cardValues(scans), sourceName(form.get("sourceFront")), sourceName(form.get("sourceBack")), now, actor.accountId, key),
      db.prepare(`INSERT INTO audit_log(id, created_at, actor_user_id, action, entity_type, entity_id, details_json)
        SELECT ?, ?, ?, 'STAFF_ID_IMPORTED', 'STAFF', p.id, json_object('name', p.full_name, 'department', p.department, 'officer', json(CASE p.officer WHEN 1 THEN 'true' ELSE 'false' END))
        FROM staff_directory p WHERE p.source_key = ? AND changes() > 0`).bind(crypto.randomUUID(), now, actor.accountId, key)
    ]));
    if (!card!.meta.changes) {
      await dropScans(bucket, mediaId);
      const raced = await db.prepare("SELECT id FROM staff_directory WHERE source_key = ?").bind(key).first<string>("id");
      return { id: raced ?? id, status: "exists" as const };
    }
  } catch (error) {
    return rollback(db, bucket, mediaId, error);
  }
  return { id, status: "imported" as const };
}

/** Adds or replaces a person's card (owner): both scans are stored first, then one batch switches the reference if the card is still the one the owner saw. */
export async function putIdCard(db: D1Database, bucket: R2Bucket, actor: Account, id: string, form: FormData) {
  if (!isOwner(actor)) throw new InputError(403, "Changing ID scans is for the owner.");
  const current = await personRow(db, id);
  const expected = form.get("expected") || null;
  if (expected !== null && (typeof expected !== "string" || !MEDIA_ID.test(expected))) throw new InputError(400, "Reload the profile and try again.");
  if (expected !== current.mediaId) throw new InputError(409, "Someone else changed these ID scans. Reload the profile to see the latest.");
  const scans = await readScans(form);
  const mediaId = await storeScans(bucket, scans, await readDerived(form));
  const now = new Date().toISOString();
  try {
    const [write] = await db.batch([
      expected
        ? db.prepare(`UPDATE staff_id_cards SET media_id = ?, front_width = ?, front_height = ?, back_width = ?, back_height = ?, source_front = ?, source_back = ?, created_at = ?, created_by = ?
            WHERE person_id = ? AND media_id = ?`).bind(mediaId, ...cardValues(scans), sourceName(form.get("sourceFront")), sourceName(form.get("sourceBack")), now, actor.accountId, id, expected)
        : db.prepare(`INSERT INTO staff_id_cards(person_id, media_id, front_width, front_height, back_width, back_height, source_front, source_back, created_at, created_by)
            SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 WHERE NOT EXISTS (SELECT 1 FROM staff_id_cards WHERE person_id = ?1)`)
          .bind(id, mediaId, ...cardValues(scans), sourceName(form.get("sourceFront")), sourceName(form.get("sourceBack")), now, actor.accountId),
      audit(db, actor.accountId, expected ? "STAFF_ID_REPLACED" : "STAFF_ID_ADDED", "STAFF", id, { name: current.fullName, department: current.department }, true)
    ]);
    if (!write!.meta.changes) throw new InputError(409, "Someone else changed these ID scans. Reload the profile to see the latest.");
  } catch (error) {
    return rollback(db, bucket, mediaId, error);
  }
  if (expected) await dropScans(bucket, expected);
  return { mediaId };
}

/** Removes a person's card (owner): the reference first, then the files. */
export async function removeIdCard(db: D1Database, bucket: R2Bucket, actor: Account, id: string, expected: string | null) {
  if (!isOwner(actor)) throw new InputError(403, "Removing ID scans is for the owner.");
  const current = await personRow(db, id);
  if (!expected || !MEDIA_ID.test(expected)) throw new InputError(400, "Reload the profile and try again.");
  const [removal] = await db.batch([
    db.prepare("DELETE FROM staff_id_cards WHERE person_id = ? AND media_id = ?").bind(id, expected),
    audit(db, actor.accountId, "STAFF_ID_REMOVED", "STAFF", id, { name: current.fullName, department: current.department }, true)
  ]);
  if (!removal!.meta.changes) throw new InputError(409, "Someone else changed these ID scans. Reload the profile to see the latest.");
  await dropScans(bucket, expected);
  return { mediaId: null };
}

/**
 * One side of a person's card, to an administrator or owner, never cached anywhere (no-store) and never embeddable by
 * another site. Each opening is written to Activity once per viewer and card within ten minutes, and a viewer may open
 * only so many in a short time, so the directory cannot be quietly scraped.
 */
export async function idScan(db: D1Database, bucket: R2Bucket, actor: Account, id: string, side: string, deriving = false): Promise<Response> {
  if (!PERSON_ID.test(id) || !(SIDES as readonly string[]).includes(side)) throw new InputError(404, "Not found.");
  const mediaId = await db.prepare("SELECT media_id AS mediaId FROM staff_id_cards WHERE person_id = ?").bind(id).first<string>("mediaId");
  if (!mediaId) throw new InputError(404, "Not found.");
  // The owner making thumbnails for the whole directory opens every card once: still recorded, under a larger allowance of its own.
  const [key, limit] = deriving && isOwner(actor) ? [`staff-id-derive:${actor.accountId}`, 400] : [`staff-id-view:${actor.accountId}`, 120];
  if (await throttled(db, key, limit, 10 * 60_000)) throw new InputError(429, "Too many ID scans opened in a short time. Please wait a few minutes.");
  const now = Date.now();
  await db.prepare(`INSERT INTO audit_log(id, created_at, actor_user_id, action, entity_type, entity_id, details_json)
    SELECT ?1, ?2, ?3, 'STAFF_ID_VIEWED', 'STAFF', p.id, json_object('name', p.full_name, 'department', p.department) FROM staff_directory p
    WHERE p.id = ?4 AND NOT EXISTS (SELECT 1 FROM audit_log v WHERE v.entity_type = 'STAFF' AND v.entity_id = ?4 AND v.actor_user_id = ?3 AND v.action = 'STAFF_ID_VIEWED' AND v.created_at > ?5)`)
    .bind(crypto.randomUUID(), new Date(now).toISOString(), actor.accountId, id, new Date(now - VIEW_WINDOW_MS).toISOString()).run();
  const object = await bucket.get(scanKey(mediaId, side as ScanSide));
  if (!object) throw new InputError(404, "Not found.");
  return new Response(object.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin" } });
}

/**
 * A card's thumbnail (the front, for the directory wall) or profile picture (cut from the back), to an administrator or owner,
 * never cached. Not recorded one by one: the wall shows every card at once, and opening a card's scans is what Activity records.
 */
export async function idDerived(db: D1Database, bucket: R2Bucket, actor: Account, id: string, kind: string): Promise<Response> {
  if (!PERSON_ID.test(id) || !(DERIVED as readonly string[]).includes(kind)) throw new InputError(404, "Not found.");
  const mediaId = await db.prepare("SELECT media_id AS mediaId FROM staff_id_cards WHERE person_id = ?").bind(id).first<string>("mediaId");
  if (!mediaId) throw new InputError(404, "Not found.");
  if (await throttled(db, `staff-id-thumb:${actor.accountId}`, 2000, 10 * 60_000)) throw new InputError(429, "Too many pictures opened in a short time. Please wait a few minutes.");
  const object = await bucket.get(scanKey(mediaId, kind as Derived));
  if (!object) throw new InputError(404, "Not found.");
  return new Response(object.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin" } });
}

/** The people whose card has no thumbnail yet (cards imported before thumbnails were made), for the owner to make them. */
export async function missingDerived(db: D1Database, bucket: R2Bucket, actor: Account) {
  if (!isOwner(actor)) throw new InputError(403, "Making ID thumbnails is for the owner.");
  const { results } = await db.prepare("SELECT person_id AS personId, media_id AS mediaId FROM staff_id_cards").all<{ personId: string; mediaId: string }>();
  const present = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: "ids/", cursor, limit: 1000 });
    page.objects.forEach((object) => present.add(object.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return { missing: results.filter((card) => !present.has(scanKey(card.mediaId, "thumb"))).map((card) => ({ id: card.personId, mediaId: card.mediaId })) };
}

/** Stores a card's thumbnail and profile picture (owner), made in the browser from the card the owner opened, if it is still current. */
export async function putDerived(db: D1Database, bucket: R2Bucket, actor: Account, id: string, form: FormData) {
  if (!isOwner(actor)) throw new InputError(403, "Making ID thumbnails is for the owner.");
  const current = await personRow(db, id);
  if (!current.mediaId || form.get("expected") !== current.mediaId) throw new InputError(409, "These ID scans changed meanwhile. Reload and try again.");
  const derived = await readDerived(form, true);
  for (const kind of DERIVED) if (derived[kind]) await bucket.put(scanKey(current.mediaId, kind), derived[kind]!, { httpMetadata: { contentType: "image/jpeg" } });
  await audit(db, actor.accountId, "STAFF_ID_DERIVED", "STAFF", id, { name: current.fullName, department: current.department }).run();
  return { mediaId: current.mediaId };
}

/* ---------- Standalone profile photos (independent of USC ID scans) ---------- */

export async function putAvatar(db: D1Database, bucket: R2Bucket, actor: Account, id: string, form: FormData) {
  const current = await personRow(db, id);
  if (current.accountId && !mayLink(actor, { id: current.accountId, role: current.accountRole as Account["role"] })) {
    throw new InputError(403, "Only an owner can change the profile photo of an administrator or owner.");
  }
  const file = form.get("avatar");
  if (!(file instanceof File) || file.size === 0) throw new InputError(400, "Choose a profile photo.");
  if (file.size > DERIVED_LIMIT.bytes) throw new InputError(400, "That profile photo is too large.");
  const checked = checkJpeg(new Uint8Array(await file.arrayBuffer()), "profile photo", DERIVED_LIMIT.edge);
  const nextMediaId = crypto.randomUUID();
  await bucket.put(avatarKey(nextMediaId), checked.bytes, { httpMetadata: { contentType: "image/jpeg" } });
  const now = new Date().toISOString();
  try {
    await db.batch([
      db.prepare("UPDATE staff_directory SET avatar_media_id = ?, updated_at = ?, updated_by = ? WHERE id = ?").bind(nextMediaId, now, actor.accountId, id),
      audit(db, actor.accountId, "STAFF_AVATAR_UPDATED", "STAFF", id, { name: current.fullName, department: current.department }, true)
    ]);
  } catch (error) {
    await bucket.delete(avatarKey(nextMediaId)).catch(() => undefined);
    throw error;
  }
  if (current.avatarMediaId && current.avatarMediaId !== nextMediaId) {
    await bucket.delete(avatarKey(current.avatarMediaId)).catch(() => console.error("staff_avatar_cleanup_failed", { mediaId: current.avatarMediaId }));
  }
  return { hasAvatar: true, updatedAt: now };
}

export async function removeAvatar(db: D1Database, bucket: R2Bucket, actor: Account, id: string) {
  const current = await personRow(db, id);
  if (current.accountId && !mayLink(actor, { id: current.accountId, role: current.accountRole as Account["role"] })) {
    throw new InputError(403, "Only an owner can remove the profile photo of an administrator or owner.");
  }
  if (!current.avatarMediaId) return { hasAvatar: false };
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE staff_directory SET avatar_media_id = NULL, updated_at = ?, updated_by = ? WHERE id = ?").bind(now, actor.accountId, id),
    audit(db, actor.accountId, "STAFF_AVATAR_REMOVED", "STAFF", id, { name: current.fullName, department: current.department }, true)
  ]);
  await bucket.delete(avatarKey(current.avatarMediaId)).catch(() => console.error("staff_avatar_cleanup_failed", { mediaId: current.avatarMediaId }));
  return { hasAvatar: false, updatedAt: now };
}

export async function avatarPicture(db: D1Database, bucket: R2Bucket, actor: Account, id: string): Promise<Response> {
  if (!PERSON_ID.test(id)) throw new InputError(404, "Not found.");
  const avatarMediaId = await db.prepare("SELECT avatar_media_id AS avatarMediaId FROM staff_directory WHERE id = ?").bind(id).first<string>("avatarMediaId");
  if (!avatarMediaId) throw new InputError(404, "Not found.");
  if (await throttled(db, `staff-id-thumb:${actor.accountId}`, 2000, 10 * 60_000)) throw new InputError(429, "Too many pictures opened in a short time. Please wait a few minutes.");
  const object = await bucket.get(avatarKey(avatarMediaId));
  if (!object) throw new InputError(404, "Not found.");
  return new Response(object.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin" } });
}

export async function putOwnAvatar(db: D1Database, bucket: R2Bucket, actor: Account, form: FormData) {
  const row = await db.prepare("SELECT id FROM staff_directory WHERE account_id = ? AND active = 1")
    .bind(actor.accountId).first<{ id: string }>();
  if (!row) throw new InputError(404, "Your sign-in is not linked to an active USC Staff Directory profile yet.");
  return putAvatar(db, bucket, actor, row.id, form);
}

export async function removeOwnAvatar(db: D1Database, bucket: R2Bucket, actor: Account) {
  const row = await db.prepare("SELECT id FROM staff_directory WHERE account_id = ? AND active = 1")
    .bind(actor.accountId).first<{ id: string }>();
  if (!row) throw new InputError(404, "Your sign-in is not linked to an active USC Staff Directory profile yet.");
  return removeAvatar(db, bucket, actor, row.id);
}

/* ---------- Self-access: My USC ID (own linked active profile only) ---------- */

export async function ownIdDetail(db: D1Database, actor: Account) {
  const row = await db.prepare(`${PERSON_COLUMNS} WHERE p.account_id = ? AND p.active = 1`).bind(actor.accountId).first<PersonRow>();
  if (!row) throw new InputError(404, "Your sign-in is not linked to an active USC Staff Directory profile yet.");
  const scan = row.mediaId ? await db.prepare(`SELECT c.media_id AS mediaId, c.front_width AS frontWidth, c.front_height AS frontHeight, c.back_width AS backWidth, c.back_height AS backHeight,
    c.source_front AS sourceFront, c.source_back AS sourceBack, c.created_at AS createdAt, a.display_name AS createdBy
    FROM staff_id_cards c LEFT JOIN staff_accounts a ON a.id = c.created_by WHERE c.person_id = ?`).bind(row.id).first<Record<string, string | number>>() : null;
  return {
    person: person(row),
    card: scan ? {
      mediaId: scan.mediaId,
      front: { width: scan.frontWidth, height: scan.frontHeight },
      back: { width: scan.backWidth, height: scan.backHeight },
      sourceFront: scan.sourceFront,
      sourceBack: scan.sourceBack,
      createdAt: scan.createdAt,
      createdBy: scan.createdBy
    } : null
  };
}

export async function ownIdMedia(db: D1Database, bucket: R2Bucket, actor: Account, side: string): Promise<Response> {
  if (!(["front", "back", "thumb", "face", "avatar"] as const).includes(side as "front" | "back" | "thumb" | "face" | "avatar")) throw new InputError(404, "Not found.");
  const row = await db.prepare(`SELECT p.id, p.full_name AS fullName, p.department, p.avatar_media_id AS avatarMediaId, c.media_id AS mediaId
    FROM staff_directory p LEFT JOIN staff_id_cards c ON c.person_id = p.id WHERE p.account_id = ? AND p.active = 1`).bind(actor.accountId).first<{
      id: string; fullName: string; department: string; avatarMediaId: string | null; mediaId: string | null;
    }>();
  if (!row) throw new InputError(404, "Not found.");
  if (await throttled(db, `staff-own-id:${actor.accountId}`, 240, 10 * 60_000)) throw new InputError(429, "Too many ID requests in a short time. Please wait a few minutes.");
  let objectKey: string | null = null;
  if (side === "avatar") {
    if (!row.avatarMediaId) throw new InputError(404, "Not found.");
    objectKey = avatarKey(row.avatarMediaId);
  } else {
    if (!row.mediaId) throw new InputError(404, "Not found.");
    if (side === "front" || side === "back") {
      const now = Date.now();
      await db.prepare(`INSERT INTO audit_log(id, created_at, actor_user_id, action, entity_type, entity_id, details_json)
        SELECT ?1, ?2, ?3, 'STAFF_ID_VIEWED', 'STAFF', ?4, json_object('name', ?5, 'department', ?6, 'self', json('true'))
        WHERE NOT EXISTS (SELECT 1 FROM audit_log v WHERE v.entity_type = 'STAFF' AND v.entity_id = ?4 AND v.actor_user_id = ?3 AND v.action = 'STAFF_ID_VIEWED' AND v.created_at > ?7)`)
        .bind(crypto.randomUUID(), new Date(now).toISOString(), actor.accountId, row.id, row.fullName, row.department, new Date(now - VIEW_WINDOW_MS).toISOString()).run();
    }
    objectKey = scanKey(row.mediaId, side as ScanSide | Derived);
  }
  const object = await bucket.get(objectKey);
  if (!object) throw new InputError(404, "Not found.");
  return new Response(object.body, { headers: { "content-type": "image/jpeg", "cache-control": "private, no-store", "cross-origin-resource-policy": "same-origin" } });
}

/* ---------- 2627 Roster Sync (Owner-only, live diff preview + soft deactivation & ID cleanup) ---------- */

const sortedTokens = (name: string) => normalizeIdentity(name).split(" ").filter(Boolean).sort().join(" ");

type SyncPlan = {
  entries: RosterEntry[];
  toAdd: RosterEntry[];
  toUpdate: Array<{ existing: PersonRow; next: RosterEntry; fields: string[] }>;
  unchangedCount: number;
  toDeactivate: PersonRow[];
  flaggedAccounts: Array<{ personId: string; personName: string; accountId: string; username: string; role: string }>;
};

async function planDirectorySync(db: D1Database, rawInput: unknown): Promise<SyncPlan> {
  const payload = body(rawInput);
  const raw = typeof payload.raw === "string" ? payload.raw : Array.isArray(payload.entries) ? { entries: payload.entries } : rawInput;
  const entries = parseDirectoryRoster(raw);
  if (!entries.length) throw new InputError(400, "No valid directory entries were found in that roster.");

  const { results: existingRows } = await db.prepare(`${PERSON_COLUMNS} ORDER BY p.full_name COLLATE NOCASE`).all<PersonRow>();
  const bySid = new Map<string, PersonRow>();
  const bySource = new Map<string, PersonRow>();
  const byTokens = new Map<string, PersonRow>();
  for (const row of existingRows) {
    if (row.studentId) bySid.set(row.studentId.toUpperCase(), row);
    if (row.sourceKey) bySource.set(row.sourceKey, row);
    const tok = sortedTokens(row.fullName);
    if (tok && !byTokens.has(tok)) byTokens.set(tok, row);
  }

  const matchedIds = new Set<string>();
  const toAdd: RosterEntry[] = [];
  const toUpdate: SyncPlan["toUpdate"] = [];
  let unchangedCount = 0;

  for (const entry of entries) {
    const sk = sourceKey(entry.name, entry.department);
    const tok = sortedTokens(entry.name);
    const match = (entry.studentId ? bySid.get(entry.studentId.toUpperCase()) : undefined)
      ?? bySource.get(sk)
      ?? (tok ? byTokens.get(tok) : undefined);

    if (!match) {
      toAdd.push(entry);
      continue;
    }
    matchedIds.add(match.id);
    const fields: string[] = [];
    if (match.fullName !== entry.name) fields.push("name");
    if (match.department !== entry.department) fields.push("department");
    if ((match.position ?? null) !== (entry.position ?? null)) fields.push("position");
    if ((match.officer === 1) !== entry.officer) fields.push("officer");
    if (entry.studentId && match.studentId !== entry.studentId) fields.push("studentId");
    if (match.active !== 1) fields.push("active");
    if (fields.length) toUpdate.push({ existing: match, next: entry, fields });
    else unchangedCount += 1;
  }

  const toDeactivate = existingRows.filter((row) => !matchedIds.has(row.id) && (row.active === 1 || Boolean(row.mediaId)));
  const flaggedAccounts = toDeactivate
    .filter((row) => row.accountId && row.accountActive === 1)
    .map((row) => ({
      personId: row.id,
      personName: row.fullName,
      accountId: row.accountId!,
      username: row.username ?? "",
      role: row.accountRole ?? "STAFF"
    }));

  return { entries, toAdd, toUpdate, unchangedCount, toDeactivate, flaggedAccounts };
}

export async function previewDirectorySync(db: D1Database, actor: Account, input: unknown) {
  if (!isOwner(actor)) throw new InputError(403, "Syncing the USC Staff Directory is for the owner.");
  const plan = await planDirectorySync(db, input);
  return {
    totalIncoming: plan.entries.length,
    unchangedCount: plan.unchangedCount,
    add: plan.toAdd.map((entry) => ({ name: entry.name, department: entry.department, position: entry.position, officer: entry.officer, hasStudentId: Boolean(entry.studentId) })),
    update: plan.toUpdate.map(({ existing, next, fields }) => ({ id: existing.id, name: next.name, department: next.department, fields })),
    deactivate: plan.toDeactivate.map((row) => ({ id: row.id, name: row.fullName, department: row.department, hasId: Boolean(row.mediaId), hasActiveAccount: Boolean(row.accountId && row.accountActive === 1) })),
    flaggedAccounts: plan.flaggedAccounts
  };
}

export async function applyDirectorySync(db: D1Database, bucket: R2Bucket, actor: Account, input: unknown) {
  if (!isOwner(actor)) throw new InputError(403, "Syncing the USC Staff Directory is for the owner.");
  const plan = await planDirectorySync(db, input);
  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const mediaIdsToDrop: string[] = [];

  for (const entry of plan.toAdd) {
    const id = `PER-${crypto.randomUUID()}`;
    const sk = sourceKey(entry.name, entry.department);
    statements.push(
      db.prepare(`INSERT INTO staff_directory(id, full_name, department, position, officer, student_id, active, source_key, created_at, created_by, updated_at, updated_by)
        VALUES(?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`).bind(id, entry.name, entry.department, entry.position, entry.officer ? 1 : 0, entry.studentId, sk, now, actor.accountId, now, actor.accountId)
    );
  }

  for (const { existing, next } of plan.toUpdate) {
    const sk = sourceKey(next.name, next.department);
    const nextSid = next.studentId ?? existing.studentId;
    statements.push(
      db.prepare(`UPDATE staff_directory SET full_name = ?, department = ?, position = ?, officer = ?, student_id = ?, active = 1, source_key = ?, updated_at = ?, updated_by = ? WHERE id = ?`)
        .bind(next.name, next.department, next.position, next.officer ? 1 : 0, nextSid, sk, now, actor.accountId, existing.id)
    );
  }

  let idsRemoved = 0;
  let deactivated = 0;
  for (const row of plan.toDeactivate) {
    if (row.active === 1) {
      deactivated += 1;
      statements.push(db.prepare("UPDATE staff_directory SET active = 0, updated_at = ?, updated_by = ? WHERE id = ?").bind(now, actor.accountId, row.id));
    }
    if (row.mediaId) {
      idsRemoved += 1;
      mediaIdsToDrop.push(row.mediaId);
      statements.push(db.prepare("DELETE FROM staff_id_cards WHERE person_id = ?").bind(row.id));
    }
  }

  statements.push(audit(db, actor.accountId, "STAFF_DIRECTORY_SYNCED", "STAFF", "DIRECTORY", {
    added: plan.toAdd.length,
    updated: plan.toUpdate.length,
    deactivated,
    idsRemoved,
    flaggedAccounts: plan.flaggedAccounts.length
  }, true));

  // D1 batch limit is generous, chunk into 80 statements if needed.
  for (let at = 0; at < statements.length; at += 80) {
    await unique(db.batch(statements.slice(at, at + 80)));
  }

  for (const mediaId of mediaIdsToDrop) {
    await dropScans(bucket, mediaId);
  }

  return {
    added: plan.toAdd.length,
    updated: plan.toUpdate.length,
    deactivated,
    idsRemoved,
    unchanged: plan.unchangedCount,
    flaggedAccounts: plan.flaggedAccounts
  };
}
