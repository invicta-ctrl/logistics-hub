// Pre-synchronization student-directory qualification contract (Issue #100 / LH-STUDENT-01).
// Pure deterministic contract for synthetic qualification only; never stores or logs real PII or provider credentials.

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const STAFF_ROLES = new Set(["STAFF", "ADMIN", "OWNER"]);

export function normalizeStudentId(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64 || CONTROL_CHARS.test(trimmed)) return null;
  return trimmed;
}

export function normalizeFullName(raw) {
  if (typeof raw !== "string") return null;
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (!collapsed || collapsed.length > 160 || CONTROL_CHARS.test(collapsed)) return null;
  return collapsed;
}

export function validateDirectoryRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { ok: false, errorCode: "EMPTY_OR_INVALID_SOURCE", entries: new Map(), invalidRows: 0, duplicateRows: 0 };
  }
  const entries = new Map();
  let invalidRows = 0;
  let duplicateRows = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const studentId = normalizeStudentId(row?.studentId);
    const fullName = normalizeFullName(row?.fullName);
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
    entries.set(studentId, { studentId, fullName, active: true });
  }

  if (entries.size === 0) {
    return { ok: false, errorCode: "NO_VALID_RECORDS", entries: new Map(), invalidRows, duplicateRows };
  }
  return { ok: true, errorCode: null, entries, invalidRows, duplicateRows };
}

export function createDirectoryState() {
  return {
    generation: 0,
    lastSyncId: null,
    lastSyncedAt: null,
    inFlight: false,
    activeSnapshot: new Map(),
    deactivatedIds: new Set()
  };
}

export function stageAndPromoteSnapshot(state, incomingRows, { syncId, now = new Date().toISOString(), minExpectedRatio = 0.5 } = {}) {
  if (state.inFlight) {
    return { ok: false, errorCode: "CONCURRENT_SYNC", generation: state.generation, activeCount: state.activeSnapshot.size, added: 0, updated: 0, deactivated: 0 };
  }
  if (syncId && state.lastSyncId === syncId) {
    return { ok: true, errorCode: "IDEMPOTENT_REPLAY", generation: state.generation, activeCount: state.activeSnapshot.size, added: 0, updated: 0, deactivated: 0 };
  }

  state.inFlight = true;
  try {
    if (incomingRows === null || incomingRows === undefined) {
      return { ok: false, errorCode: "PROVIDER_UNAVAILABLE", generation: state.generation, activeCount: state.activeSnapshot.size, added: 0, updated: 0, deactivated: 0 };
    }
    const validated = validateDirectoryRows(incomingRows);
    if (!validated.ok) {
      return { ok: false, errorCode: validated.errorCode, generation: state.generation, activeCount: state.activeSnapshot.size, added: 0, updated: 0, deactivated: 0 };
    }
    if (state.activeSnapshot.size > 0 && validated.entries.size < Math.ceil(state.activeSnapshot.size * minExpectedRatio)) {
      return { ok: false, errorCode: "TRUNCATED_SNAPSHOT", generation: state.generation, activeCount: state.activeSnapshot.size, added: 0, updated: 0, deactivated: 0 };
    }

    let added = 0;
    let updated = 0;
    let deactivated = 0;
    for (const [id, nextEntry] of validated.entries) {
      const prev = state.activeSnapshot.get(id);
      if (!prev) added += 1;
      else if (prev.fullName !== nextEntry.fullName) updated += 1;
    }
    const nextDeactivated = new Set(state.deactivatedIds);
    for (const id of state.activeSnapshot.keys()) {
      if (!validated.entries.has(id)) {
        deactivated += 1;
        nextDeactivated.add(id);
      }
    }
    for (const id of validated.entries.keys()) nextDeactivated.delete(id);

    state.generation += 1;
    state.lastSyncId = syncId ?? null;
    state.lastSyncedAt = now;
    state.activeSnapshot = validated.entries;
    state.deactivatedIds = nextDeactivated;

    return {
      ok: true,
      errorCode: null,
      generation: state.generation,
      activeCount: state.activeSnapshot.size,
      added,
      updated,
      deactivated,
      invalidRows: validated.invalidRows,
      duplicateRows: validated.duplicateRows
    };
  } finally {
    state.inFlight = false;
  }
}

export function lookupBorrowerExact(state, { studentId, role }) {
  if (!STAFF_ROLES.has(role)) {
    return { status: 403, ok: false, errorCode: "FORBIDDEN", match: null, manualFallbackAllowed: false };
  }
  const normalized = normalizeStudentId(studentId);
  if (!normalized) {
    return { status: 400, ok: false, errorCode: "INVALID_STUDENT_ID", match: null, manualFallbackAllowed: true };
  }
  if (state.generation === 0) {
    return { status: 200, ok: true, errorCode: "DIRECTORY_UNAVAILABLE", match: null, manualFallbackAllowed: true };
  }
  const entry = state.activeSnapshot.get(normalized);
  if (entry) {
    return { status: 200, ok: true, errorCode: null, match: { studentId: entry.studentId, fullName: entry.fullName, eligible: true, generation: state.generation }, manualFallbackAllowed: false };
  }
  if (state.deactivatedIds.has(normalized)) {
    return { status: 200, ok: true, errorCode: "REVOKED_OR_INACTIVE", match: null, manualFallbackAllowed: true };
  }
  return { status: 200, ok: true, errorCode: "UNKNOWN_ID", match: null, manualFallbackAllowed: true };
}
