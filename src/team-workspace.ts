import { type Account, accessOf, hubAccess } from "./accounts";
import { BUMP_REVISION, InputError, audit } from "./inventory";
import {
  TEAM_COVER_STYLES,
  TEAM_EVENT_COLORS,
  type TeamCoverStyle,
  type TeamEventColor,
  defaultTeamWorkspaceSettings,
  parseEventTags,
  parseTeamBlocks,
  parseTeamWorkspaceSettings
} from "./team-workspace-policy";

/*
 * Shared Department of Logistics Team Workspace (V2.2.0).
 * Automatically linked to all active DoL hub staff accounts (`hubAccess(account)`).
 * Provides shared Team Tasks + a unified Team Calendar (team events, task due dates,
 * open loan return dates, and open place checks) with live revisioned sync.
 */

const TASK_ID = /^TSK-[0-9a-f-]{36}$/;
const EVENT_ID = /^EVT-[0-9a-f-]{36}$/;
const PAGE_ID = /^PAG-[0-9a-f-]{36}$/;
const SETTINGS_KEY = "dol_team_workspace";
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const STATUSES = ["OPEN", "IN_PROGRESS", "DONE"] as const;
const PRIORITIES = ["LOW", "NORMAL", "URGENT"] as const;
const CATEGORIES = ["GENERAL", "INVENTORY", "EVENT", "DEADLINE", "SHIFT"] as const;

type MemberRow = {
  id: string;
  username: string;
  displayName: string;
  role: Account["role"];
  groupValue: string | null;
  personId: string | null;
  position: string | null;
  hasAvatar: number;
};

const DOL_MEMBERS_SQL = `
  SELECT a.id, a.username, a.display_name AS displayName, a.role, g.value AS groupValue,
    p.id AS personId, p.position, CASE WHEN p.avatar_media_id IS NOT NULL THEN 1 ELSE 0 END AS hasAvatar
  FROM staff_accounts a
  LEFT JOIN system_settings g ON g.key = 'account_access:' || a.id
  LEFT JOIN staff_directory p ON p.account_id = a.id AND p.active = 1
  WHERE a.active = 1
  ORDER BY a.display_name COLLATE NOCASE
`;

function mapDolMembers(results: MemberRow[]) {
  return results
    .filter((row) => hubAccess({ role: row.role, group: row.groupValue }))
    .map((row) => ({
      id: row.id,
      username: row.username,
      displayName: row.displayName,
      access: accessOf(row.role, row.groupValue),
      personId: row.personId,
      position: row.position,
      hasAvatar: row.hasAvatar === 1
    }));
}

async function dolMembers(db: D1Database) {
  const { results } = await db.prepare(DOL_MEMBERS_SQL).all<MemberRow>();
  return mapDolMembers(results);
}

async function assertHubMember(db: D1Database, accountId: string) {
  const members = await dolMembers(db);
  if (!members.some((m) => m.id === accountId)) throw new InputError(400, "Choose an active DoL staff member.");
}

type TeamPageRow = {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  coverStyle: string | null;
  blocksJson: string;
  sortOrder: number;
  pinned: number;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
};

function mapPageRow(row: TeamPageRow) {
  let blocks: ReturnType<typeof parseTeamBlocks> = [];
  try {
    blocks = parseTeamBlocks(JSON.parse(row.blocksJson));
  } catch {
    blocks = [];
  }
  return {
    id: row.id,
    parentId: row.parentId,
    title: row.title,
    icon: row.icon,
    coverStyle: row.coverStyle,
    blocks,
    sortOrder: row.sortOrder,
    pinned: row.pinned === 1,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt
  };
}

const TEAM_WORKSPACE_MISSING_TABLE = /no such table:\s*team_workspace_(settings|pages)/i;
const TEAM_EVENT_MISSING_COL = /no such column:\s*(e\.)?(end_date|color|tags_json)/i;

function isMissingTeamTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return TEAM_WORKSPACE_MISSING_TABLE.test(message);
}

function isMissingEventColError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return TEAM_EVENT_MISSING_COL.test(message);
}

type RawEventRow = {
  id: string;
  title: string;
  notes: string | null;
  eventDate: string;
  endDate?: string | null;
  startTime: string | null;
  endTime: string | null;
  category: string;
  color?: string | null;
  tagsJson?: string | null;
  ownerId: string | null;
  ownerName: string | null;
  createdAt: string;
  updatedAt: string;
};

function mapEventRow(row: RawEventRow) {
  let tags: string[] = [];
  if (row.tagsJson) {
    try {
      tags = parseEventTags(JSON.parse(row.tagsJson));
    } catch {
      tags = [];
    }
  }
  const color = row.color && (TEAM_EVENT_COLORS as readonly string[]).includes(row.color)
    ? (row.color as TeamEventColor)
    : null;
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    eventDate: row.eventDate,
    endDate: row.endDate && ISO_DAY.test(row.endDate) ? row.endDate : null,
    startTime: row.startTime,
    endTime: row.endTime,
    category: row.category,
    color,
    tags,
    ownerId: row.ownerId,
    ownerName: row.ownerName,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

export async function teamOverview(db: D1Database) {
  const coreBatch = (withEventCols: boolean) => [
    db.prepare(DOL_MEMBERS_SQL),
    db.prepare(`SELECT t.id, t.title, t.notes, t.status, t.priority, t.due_date AS dueDate,
        t.assignee_id AS assigneeId, a.display_name AS assigneeName, t.linked_href AS linkedHref,
        t.created_by AS createdBy, c.display_name AS createdByName, t.created_at AS createdAt, t.updated_at AS updatedAt, t.completed_at AS completedAt
      FROM team_tasks t
      LEFT JOIN staff_accounts a ON a.id = t.assignee_id
      LEFT JOIN staff_accounts c ON c.id = t.created_by
      ORDER BY CASE t.status WHEN 'OPEN' THEN 0 WHEN 'IN_PROGRESS' THEN 1 ELSE 2 END,
        CASE t.priority WHEN 'URGENT' THEN 0 WHEN 'NORMAL' THEN 1 ELSE 2 END,
        COALESCE(t.due_date, '9999-99-99') ASC,
        t.created_at DESC
      LIMIT 200`),
    db.prepare(withEventCols
      ? `SELECT e.id, e.title, e.notes, e.event_date AS eventDate, e.end_date AS endDate, e.start_time AS startTime, e.end_time AS endTime,
          e.category, e.color, e.tags_json AS tagsJson, e.owner_id AS ownerId, a.display_name AS ownerName, e.created_at AS createdAt, e.updated_at AS updatedAt
        FROM team_events e
        LEFT JOIN staff_accounts a ON a.id = e.owner_id
        ORDER BY e.event_date ASC, COALESCE(e.start_time, '99:99') ASC
        LIMIT 200`
      : `SELECT e.id, e.title, e.notes, e.event_date AS eventDate, e.start_time AS startTime, e.end_time AS endTime,
          e.category, e.owner_id AS ownerId, a.display_name AS ownerName, e.created_at AS createdAt, e.updated_at AS updatedAt
        FROM team_events e
        LEFT JOIN staff_accounts a ON a.id = e.owner_id
        ORDER BY e.event_date ASC, COALESCE(e.start_time, '99:99') ASC
        LIMIT 200`),
    db.prepare(`SELECT l.id, i.name AS itemName, l.borrower_name AS borrowerName, l.return_by AS returnBy
      FROM loans l JOIN items i ON i.id = l.item_id
      WHERE l.status = 'OUT' AND l.return_by IS NOT NULL
      ORDER BY l.return_by ASC LIMIT 120`),
    db.prepare(`SELECT la.id, lp.path AS place, la.status, la.updated_at AS updatedAt
      FROM location_audits la LEFT JOIN location_paths lp ON lp.id = la.location_id
      WHERE la.status IN ('OPEN', 'PAUSED')
      ORDER BY la.updated_at DESC LIMIT 40`)
  ];

  let membersRes: D1Result<unknown> | undefined;
  let tasksRes: D1Result<unknown> | undefined;
  let eventsRes: D1Result<unknown> | undefined;
  let loansRes: D1Result<unknown> | undefined;
  let checksRes: D1Result<unknown> | undefined;
  let settingsRes: D1Result<unknown> | undefined;
  let pagesRes: D1Result<unknown> | undefined;

  const extraQueries = () => [
    db.prepare("SELECT value_json AS valueJson, updated_at AS updatedAt FROM team_workspace_settings WHERE key = ?").bind(SETTINGS_KEY),
    db.prepare(`SELECT id, parent_id AS parentId, title, icon, cover_style AS coverStyle, blocks_json AS blocksJson,
        sort_order AS sortOrder, pinned, created_by AS createdBy, created_at AS createdAt, updated_by AS updatedBy, updated_at AS updatedAt
      FROM team_workspace_pages
      WHERE archived = 0
      ORDER BY pinned DESC, sort_order ASC, created_at ASC
      LIMIT 200`)
  ];

  try {
    [membersRes, tasksRes, eventsRes, loansRes, checksRes, settingsRes, pagesRes] = await db.batch([
      ...coreBatch(true),
      ...extraQueries()
    ]);
  } catch (error) {
    if (isMissingEventColError(error)) {
      try {
        [membersRes, tasksRes, eventsRes, loansRes, checksRes, settingsRes, pagesRes] = await db.batch([
          ...coreBatch(false),
          ...extraQueries()
        ]);
      } catch (innerErr) {
        if (!isMissingTeamTableError(innerErr)) throw innerErr;
        [membersRes, tasksRes, eventsRes, loansRes, checksRes] = await db.batch(coreBatch(false));
      }
    } else if (isMissingTeamTableError(error)) {
      try {
        [membersRes, tasksRes, eventsRes, loansRes, checksRes] = await db.batch(coreBatch(true));
      } catch (innerErr) {
        if (!isMissingEventColError(innerErr)) throw innerErr;
        [membersRes, tasksRes, eventsRes, loansRes, checksRes] = await db.batch(coreBatch(false));
      }
    } else {
      throw error;
    }
  }

  const rawSettings = (settingsRes?.results?.[0] as { valueJson?: string } | undefined)?.valueJson;
  let settings = defaultTeamWorkspaceSettings();
  if (rawSettings) {
    try {
      settings = parseTeamWorkspaceSettings(JSON.parse(rawSettings));
    } catch {
      settings = defaultTeamWorkspaceSettings();
    }
  }

  return {
    members: mapDolMembers((membersRes?.results ?? []) as MemberRow[]),
    tasks: tasksRes?.results ?? [],
    events: ((eventsRes?.results ?? []) as RawEventRow[]).map(mapEventRow),
    linkedLoans: loansRes?.results ?? [],
    openChecks: checksRes?.results ?? [],
    settings,
    pages: ((pagesRes?.results ?? []) as TeamPageRow[]).map(mapPageRow)
  };
}

export async function createTeamTask(db: D1Database, actor: Account, input: unknown) {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const title = typeof body.title === "string" ? body.title.trim().replace(/\s+/g, " ") : "";
  if (!title || title.length > 140) throw new InputError(400, "Task title must be 1 to 140 characters.");
  const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;
  const priority = typeof body.priority === "string" && (PRIORITIES as readonly string[]).includes(body.priority) ? body.priority : "NORMAL";
  const dueDate = typeof body.dueDate === "string" && body.dueDate.trim() ? body.dueDate.trim() : null;
  if (dueDate && !ISO_DAY.test(dueDate)) throw new InputError(400, "Due date must be YYYY-MM-DD.");
  const assigneeId = typeof body.assigneeId === "string" && body.assigneeId.trim() ? body.assigneeId.trim() : null;
  if (assigneeId) await assertHubMember(db, assigneeId);
  const linkedHref = typeof body.linkedHref === "string" && body.linkedHref.startsWith("/staff/") ? body.linkedHref.slice(0, 200) : null;

  const id = `TSK-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO team_tasks(id, title, notes, status, priority, due_date, assignee_id, linked_href, created_by, created_at, updated_by, updated_at)
      VALUES(?, ?, ?, 'OPEN', ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, title, notes, priority, dueDate, assigneeId, linkedHref, actor.accountId, now, actor.accountId, now),
    audit(db, actor.accountId, "TEAM_TASK_CREATED", "TEAM_TASK", id, { title, priority, assigneeId, dueDate }, true),
    db.prepare(BUMP_REVISION)
  ]);
  return { id };
}

export async function updateTeamTask(db: D1Database, actor: Account, id: string, input: unknown) {
  if (!TASK_ID.test(id)) throw new InputError(404, "Task not found.");
  const current = await db.prepare("SELECT id, title, status FROM team_tasks WHERE id = ?").bind(id).first<{ id: string; title: string; status: string }>();
  if (!current) throw new InputError(404, "Task not found.");
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const sets: string[] = [];
  const binds: Array<string | null> = [];
  const now = new Date().toISOString();

  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim().replace(/\s+/g, " ") : "";
    if (!title || title.length > 140) throw new InputError(400, "Task title must be 1 to 140 characters.");
    sets.push("title = ?"); binds.push(title);
  }
  if ("notes" in body) {
    const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;
    sets.push("notes = ?"); binds.push(notes);
  }
  if ("status" in body) {
    if (typeof body.status !== "string" || !(STATUSES as readonly string[]).includes(body.status)) throw new InputError(400, "Invalid task status.");
    sets.push("status = ?", "completed_at = ?");
    binds.push(body.status, body.status === "DONE" ? now : null);
  }
  if ("priority" in body) {
    if (typeof body.priority !== "string" || !(PRIORITIES as readonly string[]).includes(body.priority)) throw new InputError(400, "Invalid priority.");
    sets.push("priority = ?"); binds.push(body.priority);
  }
  if ("dueDate" in body) {
    const dueDate = typeof body.dueDate === "string" && body.dueDate.trim() ? body.dueDate.trim() : null;
    if (dueDate && !ISO_DAY.test(dueDate)) throw new InputError(400, "Due date must be YYYY-MM-DD.");
    sets.push("due_date = ?"); binds.push(dueDate);
  }
  if ("assigneeId" in body) {
    const assigneeId = typeof body.assigneeId === "string" && body.assigneeId.trim() ? body.assigneeId.trim() : null;
    if (assigneeId) await assertHubMember(db, assigneeId);
    sets.push("assignee_id = ?"); binds.push(assigneeId);
  }
  if (!sets.length) return { ok: true };

  sets.push("updated_by = ?", "updated_at = ?");
  binds.push(actor.accountId, now, id);
  await db.batch([
    db.prepare(`UPDATE team_tasks SET ${sets.join(", ")} WHERE id = ?`).bind(...binds),
    audit(db, actor.accountId, "TEAM_TASK_UPDATED", "TEAM_TASK", id, { title: current.title }, true),
    db.prepare(BUMP_REVISION)
  ]);
  return { ok: true };
}

export async function deleteTeamTask(db: D1Database, actor: Account, id: string) {
  if (!TASK_ID.test(id)) throw new InputError(404, "Task not found.");
  const current = await db.prepare("SELECT title FROM team_tasks WHERE id = ?").bind(id).first<{ title: string }>();
  if (!current) throw new InputError(404, "Task not found.");
  await db.batch([
    db.prepare("DELETE FROM team_tasks WHERE id = ?").bind(id),
    audit(db, actor.accountId, "TEAM_TASK_DELETED", "TEAM_TASK", id, { title: current.title }, true),
    db.prepare(BUMP_REVISION)
  ]);
  return { deleted: true };
}

export async function createTeamEvent(db: D1Database, actor: Account, input: unknown) {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const title = typeof body.title === "string" ? body.title.trim().replace(/\s+/g, " ") : "";
  if (!title || title.length > 140) throw new InputError(400, "Event title must be 1 to 140 characters.");
  const eventDate = typeof body.eventDate === "string" ? body.eventDate.trim() : "";
  if (!ISO_DAY.test(eventDate)) throw new InputError(400, "Event date must be YYYY-MM-DD.");
  const rawEndDate = typeof body.endDate === "string" && body.endDate.trim() ? body.endDate.trim() : null;
  if (rawEndDate && !ISO_DAY.test(rawEndDate)) throw new InputError(400, "End date must be YYYY-MM-DD.");
  if (rawEndDate && rawEndDate < eventDate) throw new InputError(400, "End date must be on or after start date.");
  const endDate = rawEndDate && rawEndDate > eventDate ? rawEndDate : null;
  const startTime = typeof body.startTime === "string" && body.startTime.trim() ? body.startTime.trim() : null;
  const endTime = typeof body.endTime === "string" && body.endTime.trim() ? body.endTime.trim() : null;
  if ((startTime && !HHMM.test(startTime)) || (endTime && !HHMM.test(endTime))) throw new InputError(400, "Time must be HH:MM.");
  const category = typeof body.category === "string" && (CATEGORIES as readonly string[]).includes(body.category) ? body.category : "GENERAL";
  const color = typeof body.color === "string" && (TEAM_EVENT_COLORS as readonly string[]).includes(body.color) ? body.color : null;
  const tags = parseEventTags(body.tags);
  const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;
  const ownerId = typeof body.ownerId === "string" && body.ownerId.trim() ? body.ownerId.trim() : actor.accountId;
  await assertHubMember(db, ownerId);

  const id = `EVT-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  try {
    await db.batch([
      db.prepare(`INSERT INTO team_events(id, title, notes, event_date, end_date, start_time, end_time, category, color, tags_json, owner_id, created_by, created_at, updated_at)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, title, notes, eventDate, endDate, startTime, endTime, category, color, JSON.stringify(tags), ownerId, actor.accountId, now, now),
      audit(db, actor.accountId, "TEAM_EVENT_CREATED", "TEAM_EVENT", id, { title, eventDate, endDate, category, color, tags }, true),
      db.prepare(BUMP_REVISION)
    ]);
  } catch (error) {
    if (!isMissingEventColError(error)) throw error;
    await db.batch([
      db.prepare(`INSERT INTO team_events(id, title, notes, event_date, start_time, end_time, category, owner_id, created_by, created_at, updated_at)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, title, notes, eventDate, startTime, endTime, category, ownerId, actor.accountId, now, now),
      audit(db, actor.accountId, "TEAM_EVENT_CREATED", "TEAM_EVENT", id, { title, eventDate, category }, true),
      db.prepare(BUMP_REVISION)
    ]);
  }
  return { id };
}

export async function updateTeamEvent(db: D1Database, actor: Account, id: string, input: unknown) {
  if (!EVENT_ID.test(id)) throw new InputError(404, "Event not found.");
  const current = await db.prepare("SELECT title, event_date AS eventDate FROM team_events WHERE id = ?").bind(id).first<{ title: string; eventDate: string }>();
  if (!current) throw new InputError(404, "Event not found.");
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const sets: string[] = [];
  const binds: Array<string | null> = [];
  const fallbackSets: string[] = [];
  const fallbackBinds: Array<string | null> = [];
  const now = new Date().toISOString();

  let effectiveStart = current.eventDate;
  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim().replace(/\s+/g, " ") : "";
    if (!title || title.length > 140) throw new InputError(400, "Event title must be 1 to 140 characters.");
    sets.push("title = ?"); binds.push(title);
    fallbackSets.push("title = ?"); fallbackBinds.push(title);
  }
  if ("eventDate" in body) {
    const eventDate = typeof body.eventDate === "string" ? body.eventDate.trim() : "";
    if (!ISO_DAY.test(eventDate)) throw new InputError(400, "Event date must be YYYY-MM-DD.");
    effectiveStart = eventDate;
    sets.push("event_date = ?"); binds.push(eventDate);
    fallbackSets.push("event_date = ?"); fallbackBinds.push(eventDate);
  }
  if ("endDate" in body) {
    const rawEnd = typeof body.endDate === "string" && body.endDate.trim() ? body.endDate.trim() : null;
    if (rawEnd && !ISO_DAY.test(rawEnd)) throw new InputError(400, "End date must be YYYY-MM-DD.");
    if (rawEnd && rawEnd < effectiveStart) throw new InputError(400, "End date must be on or after start date.");
    const endDate = rawEnd && rawEnd > effectiveStart ? rawEnd : null;
    sets.push("end_date = ?"); binds.push(endDate);
  }
  if ("startTime" in body) {
    const startTime = typeof body.startTime === "string" && body.startTime.trim() ? body.startTime.trim() : null;
    if (startTime && !HHMM.test(startTime)) throw new InputError(400, "Time must be HH:MM.");
    sets.push("start_time = ?"); binds.push(startTime);
    fallbackSets.push("start_time = ?"); fallbackBinds.push(startTime);
  }
  if ("endTime" in body) {
    const endTime = typeof body.endTime === "string" && body.endTime.trim() ? body.endTime.trim() : null;
    if (endTime && !HHMM.test(endTime)) throw new InputError(400, "Time must be HH:MM.");
    sets.push("end_time = ?"); binds.push(endTime);
    fallbackSets.push("end_time = ?"); fallbackBinds.push(endTime);
  }
  if ("category" in body) {
    if (typeof body.category !== "string" || !(CATEGORIES as readonly string[]).includes(body.category)) throw new InputError(400, "Invalid category.");
    sets.push("category = ?"); binds.push(body.category);
    fallbackSets.push("category = ?"); fallbackBinds.push(body.category);
  }
  if ("color" in body) {
    if (body.color !== null && body.color !== "" && (typeof body.color !== "string" || !(TEAM_EVENT_COLORS as readonly string[]).includes(body.color))) {
      throw new InputError(400, "Invalid event color.");
    }
    sets.push("color = ?"); binds.push(body.color ? String(body.color) : null);
  }
  if ("tags" in body) {
    sets.push("tags_json = ?"); binds.push(JSON.stringify(parseEventTags(body.tags)));
  }
  if ("notes" in body) {
    const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;
    sets.push("notes = ?"); binds.push(notes);
    fallbackSets.push("notes = ?"); fallbackBinds.push(notes);
  }
  if (!sets.length) return { ok: true };

  sets.push("updated_at = ?");
  binds.push(now, id);
  try {
    await db.batch([
      db.prepare(`UPDATE team_events SET ${sets.join(", ")} WHERE id = ?`).bind(...binds),
      audit(db, actor.accountId, "TEAM_EVENT_UPDATED", "TEAM_EVENT", id, { title: current.title }, true),
      db.prepare(BUMP_REVISION)
    ]);
  } catch (error) {
    if (!isMissingEventColError(error)) throw error;
    if (!fallbackSets.length) throw new InputError(503, "Calendar color, tags, and multi-day migration is still applying. Please try again shortly.");
    fallbackSets.push("updated_at = ?");
    fallbackBinds.push(now, id);
    await db.batch([
      db.prepare(`UPDATE team_events SET ${fallbackSets.join(", ")} WHERE id = ?`).bind(...fallbackBinds),
      audit(db, actor.accountId, "TEAM_EVENT_UPDATED", "TEAM_EVENT", id, { title: current.title }, true),
      db.prepare(BUMP_REVISION)
    ]);
  }
  return { ok: true };
}

export async function deleteTeamEvent(db: D1Database, actor: Account, id: string) {
  if (!EVENT_ID.test(id)) throw new InputError(404, "Event not found.");
  const current = await db.prepare("SELECT title FROM team_events WHERE id = ?").bind(id).first<{ title: string }>();
  if (!current) throw new InputError(404, "Event not found.");
  await db.batch([
    db.prepare("DELETE FROM team_events WHERE id = ?").bind(id),
    audit(db, actor.accountId, "TEAM_EVENT_DELETED", "TEAM_EVENT", id, { title: current.title }, true),
    db.prepare(BUMP_REVISION)
  ]);
  return { deleted: true };
}

export async function getTeamWorkspaceSettings(db: D1Database) {
  try {
    const row = await db.prepare("SELECT value_json AS valueJson, updated_at AS updatedAt FROM team_workspace_settings WHERE key = ?")
      .bind(SETTINGS_KEY).first<{ valueJson: string; updatedAt: string }>();
    if (!row) return { settings: defaultTeamWorkspaceSettings(), updatedAt: null };
    try {
      return { settings: parseTeamWorkspaceSettings(JSON.parse(row.valueJson)), updatedAt: row.updatedAt };
    } catch {
      return { settings: defaultTeamWorkspaceSettings(), updatedAt: row.updatedAt };
    }
  } catch (error) {
    if (isMissingTeamTableError(error)) return { settings: defaultTeamWorkspaceSettings(), updatedAt: null };
    throw error;
  }
}

export async function saveTeamWorkspaceSettings(db: D1Database, actor: Account, input: unknown) {
  if (!input || typeof input !== "object") throw new InputError(400, "Invalid workspace settings.");
  const settings = parseTeamWorkspaceSettings(input);
  const now = new Date().toISOString();
  try {
    await db.batch([
      db.prepare(`INSERT INTO team_workspace_settings(key, value_json, updated_by, updated_at) VALUES(?1, ?2, ?3, ?4)
        ON CONFLICT(key) DO UPDATE SET value_json = ?2, updated_by = ?3, updated_at = ?4`)
        .bind(SETTINGS_KEY, JSON.stringify(settings), actor.accountId, now),
      audit(db, actor.accountId, "TEAM_WORKSPACE_UPDATED", "TEAM_WORKSPACE", SETTINGS_KEY, { title: settings.title, coverStyle: settings.coverStyle }, true),
      db.prepare(BUMP_REVISION)
    ]);
  } catch (error) {
    if (isMissingTeamTableError(error)) throw new InputError(503, "Team workspace migration is still applying. Please try again shortly.");
    throw error;
  }
  return { settings, updatedAt: now };
}

export async function listTeamPages(db: D1Database) {
  try {
    const { results } = await db.prepare(`SELECT id, parent_id AS parentId, title, icon, cover_style AS coverStyle, blocks_json AS blocksJson,
        sort_order AS sortOrder, pinned, created_by AS createdBy, created_at AS createdAt, updated_by AS updatedBy, updated_at AS updatedAt
      FROM team_workspace_pages
      WHERE archived = 0
      ORDER BY pinned DESC, sort_order ASC, created_at ASC
      LIMIT 200`).all<TeamPageRow>();
    return results.map(mapPageRow);
  } catch (error) {
    if (isMissingTeamTableError(error)) return [];
    throw error;
  }
}

export async function createTeamPage(db: D1Database, actor: Account, input: unknown) {
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : "Untitled page";
  const parentId = typeof body.parentId === "string" && PAGE_ID.test(body.parentId.trim()) ? body.parentId.trim() : null;
  try {
    if (parentId) {
      const parent = await db.prepare("SELECT id FROM team_workspace_pages WHERE id = ? AND archived = 0").bind(parentId).first();
      if (!parent) throw new InputError(400, "Parent page not found.");
    }
    const icon = typeof body.icon === "string" && body.icon.trim() ? body.icon.trim().slice(0, 8) : "📄";
    const coverStyle = typeof body.coverStyle === "string" && (TEAM_COVER_STYLES as readonly string[]).includes(body.coverStyle)
      ? (body.coverStyle as TeamCoverStyle)
      : null;
    const blocks = parseTeamBlocks(body.blocks);
    const pinned = body.pinned ? 1 : 0;
    const id = `PAG-${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    await db.batch([
      db.prepare(`INSERT INTO team_workspace_pages(id, parent_id, title, icon, cover_style, blocks_json, sort_order, pinned, archived, created_by, created_at, updated_by, updated_at)
        VALUES(?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?)`).bind(id, parentId, title, icon, coverStyle, JSON.stringify(blocks), pinned, actor.accountId, now, actor.accountId, now),
      audit(db, actor.accountId, "TEAM_PAGE_CREATED", "TEAM_PAGE", id, { title, parentId }, true),
      db.prepare(BUMP_REVISION)
    ]);

    return { id, parentId, title, icon, coverStyle, blocks, sortOrder: 0, pinned: pinned === 1, createdBy: actor.accountId, createdAt: now, updatedBy: actor.accountId, updatedAt: now };
  } catch (error) {
    if (isMissingTeamTableError(error)) throw new InputError(503, "Team workspace migration is still applying. Please try again shortly.");
    throw error;
  }
}

export async function updateTeamPage(db: D1Database, actor: Account, id: string, input: unknown) {
  if (!PAGE_ID.test(id)) throw new InputError(404, "Page not found.");
  try {
    const current = await db.prepare("SELECT id, title FROM team_workspace_pages WHERE id = ? AND archived = 0").bind(id).first<{ id: string; title: string }>();
    if (!current) throw new InputError(404, "Page not found.");

    const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
    const sets: string[] = [];
    const binds: Array<string | number | null> = [];
    const now = new Date().toISOString();

    if ("title" in body) {
      const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : "Untitled page";
      sets.push("title = ?"); binds.push(title);
    }
    if ("icon" in body) {
      const icon = typeof body.icon === "string" && body.icon.trim() ? body.icon.trim().slice(0, 8) : null;
      sets.push("icon = ?"); binds.push(icon);
    }
    if ("coverStyle" in body) {
      const coverStyle = typeof body.coverStyle === "string" && (TEAM_COVER_STYLES as readonly string[]).includes(body.coverStyle) ? body.coverStyle : null;
      sets.push("cover_style = ?"); binds.push(coverStyle);
    }
    if ("blocks" in body) {
      sets.push("blocks_json = ?"); binds.push(JSON.stringify(parseTeamBlocks(body.blocks)));
    }
    if ("pinned" in body) {
      sets.push("pinned = ?"); binds.push(body.pinned ? 1 : 0);
    }
    if ("sortOrder" in body && typeof body.sortOrder === "number" && Number.isFinite(body.sortOrder)) {
      sets.push("sort_order = ?"); binds.push(Math.round(body.sortOrder));
    }
    if ("parentId" in body) {
      const parentId = typeof body.parentId === "string" && PAGE_ID.test(body.parentId.trim()) ? body.parentId.trim() : null;
      if (parentId === id) throw new InputError(400, "A page cannot be its own parent.");
      if (parentId) {
        let cursor: string | null = parentId;
        for (let hop = 0; hop < 32 && cursor; hop++) {
          if (cursor === id) throw new InputError(400, "A page cannot be moved inside one of its own sub-pages.");
          const row: { parentId: string | null } | null = await db.prepare("SELECT parent_id AS parentId FROM team_workspace_pages WHERE id = ? AND archived = 0")
            .bind(cursor)
            .first<{ parentId: string | null }>();
          if (!row) {
            if (hop === 0) throw new InputError(400, "Choose an existing parent page.");
            break;
          }
          cursor = row.parentId;
        }
      }
      sets.push("parent_id = ?"); binds.push(parentId);
    }

    if (!sets.length) return { ok: true };
    sets.push("updated_by = ?", "updated_at = ?");
    binds.push(actor.accountId, now, id);

    await db.batch([
      db.prepare(`UPDATE team_workspace_pages SET ${sets.join(", ")} WHERE id = ?`).bind(...binds),
      audit(db, actor.accountId, "TEAM_PAGE_UPDATED", "TEAM_PAGE", id, { title: current.title }, true),
      db.prepare(BUMP_REVISION)
    ]);
    return { ok: true, updatedAt: now };
  } catch (error) {
    if (isMissingTeamTableError(error)) throw new InputError(503, "Team workspace migration is still applying. Please try again shortly.");
    throw error;
  }
}

export async function deleteTeamPage(db: D1Database, actor: Account, id: string) {
  if (!PAGE_ID.test(id)) throw new InputError(404, "Page not found.");
  try {
    const current = await db.prepare("SELECT title FROM team_workspace_pages WHERE id = ? AND archived = 0").bind(id).first<{ title: string }>();
    if (!current) throw new InputError(404, "Page not found.");
    const now = new Date().toISOString();
    await db.batch([
      db.prepare(`WITH RECURSIVE sub(id) AS (
          SELECT id FROM team_workspace_pages WHERE id = ? AND archived = 0
          UNION ALL
          SELECT p.id FROM team_workspace_pages p JOIN sub ON p.parent_id = sub.id WHERE p.archived = 0
        )
        UPDATE team_workspace_pages SET archived = 1, updated_by = ?, updated_at = ?
        WHERE id IN (SELECT id FROM sub)`).bind(id, actor.accountId, now),
      audit(db, actor.accountId, "TEAM_PAGE_ARCHIVED", "TEAM_PAGE", id, { title: current.title }, true),
      db.prepare(BUMP_REVISION)
    ]);
    return { deleted: true };
  } catch (error) {
    if (isMissingTeamTableError(error)) throw new InputError(503, "Team workspace migration is still applying. Please try again shortly.");
    throw error;
  }
}
