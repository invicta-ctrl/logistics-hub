ALTER TABLE printing_jobs ADD COLUMN usage_type TEXT NOT NULL DEFAULT 'PERSONAL' CHECK(usage_type IN ('PERSONAL', 'USC'));
ALTER TABLE printing_jobs ADD COLUMN usc_event TEXT;
ALTER TABLE printing_jobs ADD COLUMN usc_specifics TEXT;
ALTER TABLE printing_jobs ADD COLUMN paper_item_id TEXT REFERENCES items(id);
ALTER TABLE printing_jobs ADD COLUMN paper_label TEXT;
CREATE INDEX IF NOT EXISTS idx_printing_jobs_paper_item ON printing_jobs(paper_item_id, created_at DESC);
