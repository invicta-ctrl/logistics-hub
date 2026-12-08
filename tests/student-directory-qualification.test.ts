import { describe, expect, it } from "vitest";
// @ts-expect-error pure ESM contract script
import { createDirectoryState, lookupBorrowerExact, normalizeStudentId, stageAndPromoteSnapshot } from "../scripts/student-directory-contract.mjs";

const SYNTH_ROW_1 = { studentId: "00123456", fullName: "Synthetic Borrower One" };
const SYNTH_ROW_2 = { studentId: "123456", fullName: "Synthetic Borrower Two" };
const SYNTH_ROW_3 = { studentId: "00999888", fullName: "Synthetic Borrower Three" };

describe("LH-STUDENT-01 pre-synchronization directory contract", () => {
  it("imports row 1 as data, preserves leading zeros, and never collapses distinct IDs", () => {
    const state = createDirectoryState();
    const res = stageAndPromoteSnapshot(state, [SYNTH_ROW_1, SYNTH_ROW_2], { syncId: "sync-1" });
    expect(res).toMatchObject({ ok: true, generation: 1, activeCount: 2, added: 2, updated: 0, deactivated: 0 });
    expect(normalizeStudentId("  00123456  ")).toBe("00123456");

    const hit1 = lookupBorrowerExact(state, { studentId: "00123456", role: "STAFF" });
    const hit2 = lookupBorrowerExact(state, { studentId: "123456", role: "STAFF" });
    expect(hit1.match?.fullName).toBe("Synthetic Borrower One");
    expect(hit2.match?.fullName).toBe("Synthetic Borrower Two");
  });

  it("rejects conflicting duplicate IDs and deduplicates identical duplicates while counting blank/invalid rows", () => {
    const state = createDirectoryState();
    const bad = stageAndPromoteSnapshot(state, [SYNTH_ROW_1, { studentId: "00123456", fullName: "Conflicting Name" }], { syncId: "sync-bad" });
    expect(bad).toMatchObject({ ok: false, errorCode: "CONFLICTING_DUPLICATE_ID", generation: 0, activeCount: 0 });

    const ok = stageAndPromoteSnapshot(state, [SYNTH_ROW_1, { ...SYNTH_ROW_1 }, { studentId: "", fullName: "Missing ID" }, { studentId: "007", fullName: "" }], { syncId: "sync-dedupe" });
    expect(ok).toMatchObject({ ok: true, generation: 1, activeCount: 1, duplicateRows: 1, invalidRows: 2 });
  });

  it("tracks changed/new/removed records, preserves last-good snapshot on outage/empty/truncated sync, and prevents concurrent/duplicate syncs", () => {
    const state = createDirectoryState();
    stageAndPromoteSnapshot(state, [SYNTH_ROW_1, SYNTH_ROW_2, SYNTH_ROW_3], { syncId: "sync-1" });

    // Empty and provider-unavailable fail closed and keep generation 1 intact.
    expect(stageAndPromoteSnapshot(state, [], { syncId: "sync-empty" })).toMatchObject({ ok: false, errorCode: "EMPTY_OR_INVALID_SOURCE", generation: 1, activeCount: 3 });
    expect(stageAndPromoteSnapshot(state, null, { syncId: "sync-outage" })).toMatchObject({ ok: false, errorCode: "PROVIDER_UNAVAILABLE", generation: 1, activeCount: 3 });
    // Truncated (<50% of activeCount=3) fails closed.
    expect(stageAndPromoteSnapshot(state, [SYNTH_ROW_1], { syncId: "sync-trunc" })).toMatchObject({ ok: false, errorCode: "TRUNCATED_SNAPSHOT", generation: 1, activeCount: 3 });

    // Concurrent sync guard.
    state.inFlight = true;
    expect(stageAndPromoteSnapshot(state, [SYNTH_ROW_1, SYNTH_ROW_2], { syncId: "sync-conc" })).toMatchObject({ ok: false, errorCode: "CONCURRENT_SYNC", generation: 1 });
    state.inFlight = false;

    // Idempotent replay of sync-1.
    expect(stageAndPromoteSnapshot(state, [SYNTH_ROW_1, SYNTH_ROW_2], { syncId: "sync-1" })).toMatchObject({ ok: true, errorCode: "IDEMPOTENT_REPLAY", generation: 1, added: 0 });

    // Valid promotion: update SYNTH_ROW_2, keep SYNTH_ROW_1, remove SYNTH_ROW_3, add SYNTH_ROW_4.
    const next = stageAndPromoteSnapshot(state, [
      SYNTH_ROW_1,
      { studentId: "123456", fullName: "Synthetic Borrower Two Updated" },
      { studentId: "00444555", fullName: "Synthetic Borrower Four" }
    ], { syncId: "sync-2" });
    expect(next).toMatchObject({ ok: true, generation: 2, activeCount: 3, added: 1, updated: 1, deactivated: 1 });
    expect(lookupBorrowerExact(state, { studentId: "00999888", role: "ADMIN" })).toMatchObject({ ok: true, errorCode: "REVOKED_OR_INACTIVE", match: null, manualFallbackAllowed: true });
  });

  it("enforces staff-only authorization, rejects fuzzy matching, allows manual fallback, and keeps aggregate summaries PII-free", () => {
    const state = createDirectoryState();
    expect(lookupBorrowerExact(state, { studentId: "00123456", role: "STAFF" })).toMatchObject({ ok: true, errorCode: "DIRECTORY_UNAVAILABLE", match: null, manualFallbackAllowed: true });

    const summary = stageAndPromoteSnapshot(state, [SYNTH_ROW_1], { syncId: "sync-1" });
    expect(JSON.stringify(summary)).not.toContain("00123456");
    expect(JSON.stringify(summary)).not.toContain("Synthetic Borrower One");

    expect(lookupBorrowerExact(state, { studentId: "00123456", role: "PUBLIC" })).toMatchObject({ status: 403, ok: false, errorCode: "FORBIDDEN", match: null });
    expect(lookupBorrowerExact(state, { studentId: "Synthetic Borrower", role: "STAFF" })).toMatchObject({ ok: true, errorCode: "UNKNOWN_ID", match: null, manualFallbackAllowed: true });
  });
});
