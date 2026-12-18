-- Shared DoL Team Workspace customization settings and Notion/AFFiNE-style multi-page block editor (V2.3).
CREATE TABLE IF NOT EXISTS team_workspace_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_by TEXT REFERENCES staff_accounts(id),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS team_workspace_pages (
  id TEXT PRIMARY KEY,
  parent_id TEXT,
  title TEXT NOT NULL,
  icon TEXT,
  cover_style TEXT,
  blocks_json TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES staff_accounts(id),
  created_at TEXT NOT NULL,
  updated_by TEXT REFERENCES staff_accounts(id),
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_team_pages_parent
  ON team_workspace_pages(parent_id, archived, sort_order);

CREATE INDEX IF NOT EXISTS idx_team_pages_pinned
  ON team_workspace_pages(pinned, archived);
