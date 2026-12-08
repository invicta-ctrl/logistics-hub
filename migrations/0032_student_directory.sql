-- V1.16.21 (LH-STUDENT-01): Additive synced student borrower directory and sync state.
-- Purely additive; existing loans retain their own borrower_name / student_id snapshots.
CREATE TABLE student_directory (
  student_id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  generation INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_student_directory_active ON student_directory(active, student_id);

CREATE TABLE student_directory_sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation INTEGER NOT NULL DEFAULT 0,
  last_sync_id TEXT,
  last_synced_at TEXT,
  active_count INTEGER NOT NULL DEFAULT 0,
  last_status TEXT NOT NULL DEFAULT 'NEVER_SYNCED',
  last_error_code TEXT,
  in_flight_until TEXT,
  updated_at TEXT NOT NULL
);

INSERT INTO student_directory_sync_state (id, generation, active_count, last_status, updated_at)
VALUES (1, 0, 0, 'NEVER_SYNCED', '1970-01-01T00:00:00.000Z');
