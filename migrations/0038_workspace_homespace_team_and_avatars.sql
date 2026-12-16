-- V2.2.0: Standalone staff directory profile photos, per-account personal Homespace preferences,
-- and shared Department of Logistics Team Workspace (tasks + calendar events).
-- Purely additive; existing routes and records continue to operate without breaking changes.

ALTER TABLE staff_directory ADD COLUMN avatar_media_id TEXT CHECK(avatar_media_id IS NULL OR length(avatar_media_id) = 36);

CREATE TABLE staff_homespace_prefs (
  account_id TEXT PRIMARY KEY REFERENCES staff_accounts(id),
  layout_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE team_tasks (
  id TEXT PRIMARY KEY CHECK(id GLOB 'TSK-*'),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 140),
  notes TEXT CHECK(notes IS NULL OR length(notes) <= 1000),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'IN_PROGRESS', 'DONE')),
  priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK(priority IN ('LOW', 'NORMAL', 'URGENT')),
  due_date TEXT CHECK(due_date IS NULL OR length(due_date) = 10),
  assignee_id TEXT REFERENCES staff_accounts(id),
  linked_href TEXT CHECK(linked_href IS NULL OR length(linked_href) <= 200),
  created_by TEXT NOT NULL REFERENCES staff_accounts(id),
  created_at TEXT NOT NULL,
  updated_by TEXT REFERENCES staff_accounts(id),
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX idx_team_tasks_status_due ON team_tasks(status, due_date, priority);

CREATE TABLE team_events (
  id TEXT PRIMARY KEY CHECK(id GLOB 'EVT-*'),
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 140),
  notes TEXT CHECK(notes IS NULL OR length(notes) <= 1000),
  event_date TEXT NOT NULL CHECK(length(event_date) = 10),
  start_time TEXT CHECK(start_time IS NULL OR length(start_time) = 5),
  end_time TEXT CHECK(end_time IS NULL OR length(end_time) = 5),
  category TEXT NOT NULL DEFAULT 'GENERAL' CHECK(category IN ('GENERAL', 'INVENTORY', 'EVENT', 'DEADLINE', 'SHIFT')),
  owner_id TEXT REFERENCES staff_accounts(id),
  created_by TEXT NOT NULL REFERENCES staff_accounts(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_team_events_date ON team_events(event_date, start_time);
