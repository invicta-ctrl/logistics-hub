import { type Account } from "./accounts";
import { audit } from "./inventory";

/*
 * Student directory (LH-STUDENT-01 / Issue #100): read-only sync of student IDs (column A) and full names (column E)
 * from an authorized private source into D1 (`student_directory`), with exact normalized-ID lookup for staff lending.
 * Historical `loans` rows are never mutated when directory records update or deactivate.
 * When `0032_student_directory.sql` has not yet been applied to production D1, all reads degrade gracefully to
 * `DIRECTORY_UNAVAILABLE` with `manualFallbackAllowed: true` so lending never blocks.
 */

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const FETCH_TIMEOUT_MS = 10_000;
const LOCK_TTL_MS = 120_000;
const BATCH_CHUNK = 50;

export type DirectoryEnv = {
  STUDENT_DIRECTORY_SOURCE_URL?: string;
  STUDENT_DIRECTORY_API_KEY?: string;
};

export type DirectoryRowInput = { studentId?: unknown; fullName?: unknown } | unknown[];

export type DirectoryStatus = {
  configured: boolean;
  schemaReady: boolean;
  generation: number;
  activeCount: number;
  lastSyncedAt: string | null;
  lastStatus: string;
  lastErrorCode: string | null;
};

export type DirectoryLookupResult = {
  ok: boolean;
  errorCode: string | null;
  match: { studentId: string; fullName: string; eligible: true; generation: number } | null;
  manualFallbackAllowed: boolean;
};

export type DirectorySyncResult = {
  ok: boolean;
  errorCode: string | null;
  generation: number;
  activeCount: number;
  added: number;
  updated: number;
  deactivated: number;
  invalidRows: number;
  duplicateRows: number;
};

type SyncStateRow = {
  generation: number;
  lastSyncId: string | null;
  lastSyncedAt: string | null;
  activeCount: number;
  lastStatus: string;
  lastErrorCode: string | null;
  inFlightUntil: string | null;
};

function isMissingSchemaError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /no such table/i.test(message);
}

/** Preserves leading zeros while trimming outer whitespace and rejecting blank/control/oversized IDs. */
export function normalizeDirectoryStudentId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64 || CONTROL_CHARS.test(trimmed)) return null;
  return trimmed;
}

export function normalizeDirectoryFullName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (!collapsed || collapsed.length > 160 || CONTROL_CHARS.test(collapsed)) return null;
  return collapsed;
}

/**
 * Parses Google Sheets `values` rows (column A = index 0 student ID, column E = index 4 full name,
 * or 2-element `[studentId, fullName]`) or `{ studentId, fullName }` objects. Row 1 is treated as data.
 */
export function parseSheetValues(input: unknown): Array<{ studentId: unknown; fullName: unknown }> | null {
  const rawRows = Array.isArray(input)
    ? input
    : input && typeof input === "object" && Array.isArray((input as { values?: unknown }).values)
      ? (input as { values: unknown[] }).values
      : null;
  if (!rawRows) return null;
  return rawRows.map((row) => {
    if (Array.isArray(row)) {
      const studentId = row[0];
      const fullName = row.length >= 5 ? row[4] : row[1];
      return { studentId, fullName };
    }
    if (row && typeof row === "object") {
      const record = row as { studentId?: unknown; fullName?: unknown };
      return { studentId: record.studentId, fullName: record.fullName };
    }
    return { studentId: null, fullName: null };
  });
}

export function validateDirectoryRows(rows: unknown): {
  ok: boolean;
  errorCode: string | null;
  entries: Map<string, { studentId: string; fullName: string }>;
  invalidRows: number;
  duplicateRows: number;
} {
  const parsed = parseSheetValues(rows);
  if (!parsed || parsed.length === 0) {
    return { ok: false, errorCode: "EMPTY_OR_INVALID_SOURCE", entries: new Map(), invalidRows: 0, duplicateRows: 0 };
  }
  const entries = new Map<string, { studentId: string; fullName: string }>();
  let invalidRows = 0;
  let duplicateRows = 0;

  for (const row of parsed) {
    const studentId = normalizeDirectoryStudentId(row.studentId);
    const fullName = normalizeDirectoryFullName(row.fullName);
    if (!studentId || !fullName) {
      invalidRows += 1;
      continue;
    }
    const existing = entries.get(studentId);
    if (existing) {
      if (existing.fullName !== fullName) {
        return { ok: false, errorCode: "CONFLICTING_DUPLICATE_ID", entries: new Map(), invalidRows, duplicateRows };
      }
      duplicateRows += 1;
      continue;
    }
    entries.set(studentId, { studentId, fullName });
  }

  if (entries.size === 0) {
    return { ok: false, errorCode: "NO_VALID_RECORDS", entries: new Map(), invalidRows, duplicateRows };
  }
  return { ok: true, errorCode: null, entries, invalidRows, duplicateRows };
}

export async function studentDirectoryStatus(db: D1Database, env: DirectoryEnv): Promise<DirectoryStatus> {
  const configured = Boolean(env.STUDENT_DIRECTORY_SOURCE_URL?.trim());
  try {
    const row = await db
      .prepare("SELECT generation, last_synced_at AS lastSyncedAt, active_count AS activeCount, last_status AS lastStatus, last_error_code AS lastErrorCode FROM student_directory_sync_state WHERE id = 1")
      .first<{ generation: number; lastSyncedAt: string | null; activeCount: number; lastStatus: string; lastErrorCode: string | null }>();
    if (!row) {
      return { configured, schemaReady: true, generation: 0, activeCount: 0, lastSyncedAt: null, lastStatus: "NEVER_SYNCED", lastErrorCode: null };
    }
    return { configured, schemaReady: true, ...row };
  } catch (error) {
    if (isMissingSchemaError(error)) {
      return { configured, schemaReady: false, generation: 0, activeCount: 0, lastSyncedAt: null, lastStatus: "SCHEMA_PENDING", lastErrorCode: null };
    }
    throw error;
  }
}

export async function lookupStudentBorrower(db: D1Database, rawStudentId: unknown): Promise<DirectoryLookupResult> {
  const normalized = normalizeDirectoryStudentId(rawStudentId);
  if (!normalized) {
    return { ok: false, errorCode: "INVALID_STUDENT_ID", match: null, manualFallbackAllowed: true };
  }
  try {
    const state = await db
      .prepare("SELECT generation FROM student_directory_sync_state WHERE id = 1")
      .first<{ generation: number }>();
    if (!state || state.generation === 0) {
      return { ok: true, errorCode: "DIRECTORY_UNAVAILABLE", match: null, manualFallbackAllowed: true };
    }
    const row = await db
      .prepare("SELECT student_id AS studentId, full_name AS fullName, active, generation FROM student_directory WHERE student_id = ?")
      .bind(normalized)
      .first<{ studentId: string; fullName: string; active: number; generation: number }>();
    if (!row) {
      return { ok: true, errorCode: "UNKNOWN_ID", match: null, manualFallbackAllowed: true };
    }
    if (row.active !== 1) {
      return { ok: true, errorCode: "REVOKED_OR_INACTIVE", match: null, manualFallbackAllowed: true };
    }
    return {
      ok: true,
      errorCode: null,
      match: { studentId: row.studentId, fullName: row.fullName, eligible: true, generation: row.generation },
      manualFallbackAllowed: false
    };
  } catch (error) {
    if (isMissingSchemaError(error)) {
      return { ok: true, errorCode: "DIRECTORY_UNAVAILABLE", match: null, manualFallbackAllowed: true };
    }
    throw error;
  }
}

async function fetchRemoteValues(env: DirectoryEnv): Promise<unknown> {
  const url = env.STUDENT_DIRECTORY_SOURCE_URL?.trim();
  if (!url) return null;
  const headers: Record<string, string> = { accept: "application/json" };
  if (env.STUDENT_DIRECTORY_API_KEY?.trim()) {
    headers["authorization"] = `Bearer ${env.STUDENT_DIRECTORY_API_KEY.trim()}`;
  }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(url, { headers, signal: controller.signal });
      if (!response.ok) {
        if (response.status >= 500 && attempt === 0) continue;
        return null;
      }
      return await response.json().catch(() => null);
    } catch {
      if (attempt === 0) continue;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function syncStudentDirectory(
  db: D1Database,
  actor: Pick<Account, "accountId"> | null,
  options: {
    env?: DirectoryEnv;
    rows?: unknown;
    syncId?: string;
    now?: string;
    minExpectedRatio?: number;
  } = {}
): Promise<DirectorySyncResult> {
  const now = options.now ?? new Date().toISOString();
  const minExpectedRatio = options.minExpectedRatio ?? 0.5;
  let state: SyncStateRow | null = null;

  try {
    state = await db
      .prepare("SELECT generation, last_sync_id AS lastSyncId, last_synced_at AS lastSyncedAt, active_count AS activeCount, last_status AS lastStatus, last_error_code AS lastErrorCode, in_flight_until AS inFlightUntil FROM student_directory_sync_state WHERE id = 1")
      .first<SyncStateRow>();
  } catch (error) {
    if (isMissingSchemaError(error)) {
      return { ok: false, errorCode: "SCHEMA_PENDING", generation: 0, activeCount: 0, added: 0, updated: 0, deactivated: 0, invalidRows: 0, duplicateRows: 0 };
    }
    throw error;
  }

  const currentGeneration = state?.generation ?? 0;
  const currentActiveCount = state?.activeCount ?? 0;

  if (options.syncId && state?.lastSyncId === options.syncId) {
    return {
      ok: true,
      errorCode: "IDEMPOTENT_REPLAY",
      generation: currentGeneration,
      activeCount: currentActiveCount,
      added: 0,
      updated: 0,
      deactivated: 0,
      invalidRows: 0,
      duplicateRows: 0
    };
  }

  const lockUntil = new Date(Date.parse(now) + LOCK_TTL_MS).toISOString();
  const lock = await db
    .prepare("UPDATE student_directory_sync_state SET in_flight_until = ?, updated_at = ? WHERE id = 1 AND (in_flight_until IS NULL OR in_flight_until < ?)")
    .bind(lockUntil, now, now)
    .run();
  if (!lock.meta.changes) {
    return {
      ok: false,
      errorCode: "CONCURRENT_SYNC",
      generation: currentGeneration,
      activeCount: currentActiveCount,
      added: 0,
      updated: 0,
      deactivated: 0,
      invalidRows: 0,
      duplicateRows: 0
    };
  }

  const failClosed = async (errorCode: string): Promise<DirectorySyncResult> => {
    await db.batch([
      db
        .prepare("UPDATE student_directory_sync_state SET last_status = 'FAILED', last_error_code = ?, in_flight_until = NULL, updated_at = ? WHERE id = 1")
        .bind(errorCode, now),
      ...(actor ? [audit(db, actor.accountId, "STUDENT_DIRECTORY_SYNC_FAILED", "STAFF", "student_directory", { errorCode, generation: currentGeneration, activeCount: currentActiveCount }, true)] : [])
    ]);
    return {
      ok: false,
      errorCode,
      generation: currentGeneration,
      activeCount: currentActiveCount,
      added: 0,
      updated: 0,
      deactivated: 0,
      invalidRows: 0,
      duplicateRows: 0
    };
  };

  try {
    const incoming = options.rows !== undefined ? options.rows : await fetchRemoteValues(options.env ?? {});
    if (incoming === null || incoming === undefined) {
      return await failClosed("PROVIDER_UNAVAILABLE");
    }
    const validated = validateDirectoryRows(incoming);
    if (!validated.ok) {
      return await failClosed(validated.errorCode ?? "EMPTY_OR_INVALID_SOURCE");
    }
    if (currentActiveCount > 0 && validated.entries.size < Math.ceil(currentActiveCount * minExpectedRatio)) {
      return await failClosed("TRUNCATED_SNAPSHOT");
    }

    const existing = await db
      .prepare("SELECT student_id AS studentId, full_name AS fullName, active FROM student_directory")
      .all<{ studentId: string; fullName: string; active: number }>();
    const prevMap = new Map(existing.results.map((row) => [row.studentId, row]));

    let added = 0;
    let updated = 0;
    let deactivated = 0;
    for (const [id, next] of validated.entries) {
      const prev = prevMap.get(id);
      if (!prev) added += 1;
      else if (prev.fullName !== next.fullName || prev.active !== 1) updated += 1;
    }
    for (const prev of existing.results) {
      if (prev.active === 1 && !validated.entries.has(prev.studentId)) deactivated += 1;
    }

    const nextGeneration = currentGeneration + 1;
    const entriesList = [...validated.entries.values()];
    for (let at = 0; at < entriesList.length; at += BATCH_CHUNK) {
      const slice = entriesList.slice(at, at + BATCH_CHUNK);
      await db.batch(
        slice.map((entry) =>
          db
            .prepare(
              `INSERT INTO student_directory (student_id, full_name, active, generation, updated_at)
               VALUES (?, ?, 1, ?, ?)
               ON CONFLICT(student_id) DO UPDATE SET full_name = excluded.full_name, active = 1, generation = excluded.generation, updated_at = excluded.updated_at`
            )
            .bind(entry.studentId, entry.fullName, nextGeneration, now)
        )
      );
    }

    await db.batch([
      db
        .prepare("UPDATE student_directory SET active = 0, updated_at = ? WHERE generation < ? AND active = 1")
        .bind(now, nextGeneration),
      db
        .prepare(
          "UPDATE student_directory_sync_state SET generation = ?, last_sync_id = ?, last_synced_at = ?, active_count = ?, last_status = 'OK', last_error_code = NULL, in_flight_until = NULL, updated_at = ? WHERE id = 1"
        )
        .bind(nextGeneration, options.syncId ?? null, now, entriesList.length, now),
      ...(actor
        ? [
            audit(
              db,
              actor.accountId,
              "STUDENT_DIRECTORY_SYNCED",
              "STAFF",
              "student_directory",
              {
                generation: nextGeneration,
                activeCount: entriesList.length,
                added,
                updated,
                deactivated,
                invalidRows: validated.invalidRows,
                duplicateRows: validated.duplicateRows
              },
              true
            )
          ]
        : [])
    ]);

    return {
      ok: true,
      errorCode: null,
      generation: nextGeneration,
      activeCount: entriesList.length,
      added,
      updated,
      deactivated,
      invalidRows: validated.invalidRows,
      duplicateRows: validated.duplicateRows
    };
  } catch (error) {
    await db
      .prepare("UPDATE student_directory_sync_state SET in_flight_until = NULL, updated_at = ? WHERE id = 1")
      .bind(now)
      .run()
      .catch(() => undefined);
    throw error;
  }
}
