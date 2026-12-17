import { type Account, accessOf, hubAccess } from "./accounts";
import { BUMP_REVISION, InputError, audit } from "./inventory";

/*
 * Shared Department of Logistics Team Workspace (V2.2.0).
 * Automatically linked to all active DoL hub staff accounts (`hubAccess(account)`).
 * Provides shared Team Tasks + a unified Team Calendar (team events, task due dates,
 * open loan return dates, and open place checks) with live revisioned sync.
 */

const TASK_ID = /^TSK-[0-9a-f-]{36}$/;
const EVENT_ID = /^EVT-[0-9a-f-]{36}$/;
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

export async function teamOverview(db: D1Database) {
  const [membersRes, tasksRes, eventsRes, loansRes, checksRes] = await db.batch([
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
    db.prepare(`SELECT e.id, e.title, e.notes, e.event_date AS eventDate, e.start_time AS startTime, e.end_time AS endTime,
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
  ]);

  return {
    members: mapDolMembers((membersRes?.results ?? []) as MemberRow[]),
    tasks: tasksRes?.results ?? [],
    events: eventsRes?.results ?? [],
    linkedLoans: loansRes?.results ?? [],
    openChecks: checksRes?.results ?? []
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
  const startTime = typeof body.startTime === "string" && body.startTime.trim() ? body.startTime.trim() : null;
  const endTime = typeof body.endTime === "string" && body.endTime.trim() ? body.endTime.trim() : null;
  if ((startTime && !HHMM.test(startTime)) || (endTime && !HHMM.test(endTime))) throw new InputError(400, "Time must be HH:MM.");
  const category = typeof body.category === "string" && (CATEGORIES as readonly string[]).includes(body.category) ? body.category : "GENERAL";
  const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;
  const ownerId = typeof body.ownerId === "string" && body.ownerId.trim() ? body.ownerId.trim() : actor.accountId;
  await assertHubMember(db, ownerId);

  const id = `EVT-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO team_events(id, title, notes, event_date, start_time, end_time, category, owner_id, created_by, created_at, updated_at)
      VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, title, notes, eventDate, startTime, endTime, category, ownerId, actor.accountId, now, now),
    audit(db, actor.accountId, "TEAM_EVENT_CREATED", "TEAM_EVENT", id, { title, eventDate, category }, true),
    db.prepare(BUMP_REVISION)
  ]);
  return { id };
}

export async function updateTeamEvent(db: D1Database, actor: Account, id: string, input: unknown) {
  if (!EVENT_ID.test(id)) throw new InputError(404, "Event not found.");
  const current = await db.prepare("SELECT title FROM team_events WHERE id = ?").bind(id).first<{ title: string }>();
  if (!current) throw new InputError(404, "Event not found.");
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const sets: string[] = [];
  const binds: Array<string | null> = [];
  const now = new Date().toISOString();

  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim().replace(/\s+/g, " ") : "";
    if (!title || title.length > 140) throw new InputError(400, "Event title must be 1 to 140 characters.");
    sets.push("title = ?"); binds.push(title);
  }
  if ("eventDate" in body) {
    const eventDate = typeof body.eventDate === "string" ? body.eventDate.trim() : "";
    if (!ISO_DAY.test(eventDate)) throw new InputError(400, "Event date must be YYYY-MM-DD.");
    sets.push("event_date = ?"); binds.push(eventDate);
  }
  if ("startTime" in body) {
    const startTime = typeof body.startTime === "string" && body.startTime.trim() ? body.startTime.trim() : null;
    if (startTime && !HHMM.test(startTime)) throw new InputError(400, "Time must be HH:MM.");
    sets.push("start_time = ?"); binds.push(startTime);
  }
  if ("endTime" in body) {
    const endTime = typeof body.endTime === "string" && body.endTime.trim() ? body.endTime.trim() : null;
    if (endTime && !HHMM.test(endTime)) throw new InputError(400, "Time must be HH:MM.");
    sets.push("end_time = ?"); binds.push(endTime);
  }
  if ("category" in body) {
    if (typeof body.category !== "string" || !(CATEGORIES as readonly string[]).includes(body.category)) throw new InputError(400, "Invalid category.");
    sets.push("category = ?"); binds.push(body.category);
  }
  if ("notes" in body) {
    const notes = typeof body.notes === "string" && body.notes.trim() ? body.notes.trim().slice(0, 1000) : null;
    sets.push("notes = ?"); binds.push(notes);
  }
  if (!sets.length) return { ok: true };

  sets.push("updated_at = ?");
  binds.push(now, id);
  await db.batch([
    db.prepare(`UPDATE team_events SET ${sets.join(", ")} WHERE id = ?`).bind(...binds),
    audit(db, actor.accountId, "TEAM_EVENT_UPDATED", "TEAM_EVENT", id, { title: current.title }, true),
    db.prepare(BUMP_REVISION)
  ]);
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
