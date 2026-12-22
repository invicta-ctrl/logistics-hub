-- V2.2.3: Add multi-day end_date, color swatch, and tags_json to team_events.
-- Purely additive; src/team-workspace.ts includes pre-0040 missing-column fallbacks.
ALTER TABLE team_events ADD COLUMN end_date TEXT CHECK(end_date IS NULL OR length(end_date) = 10);
ALTER TABLE team_events ADD COLUMN color TEXT CHECK(color IS NULL OR length(color) <= 24);
ALTER TABLE team_events ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
