-- Multi-file printing submissions and server-side directory linking.

ALTER TABLE printing_jobs ADD COLUMN file_count INTEGER NOT NULL DEFAULT 1 CHECK (file_count BETWEEN 1 AND 20);
ALTER TABLE printing_jobs ADD COLUMN files_json TEXT;
ALTER TABLE printing_jobs ADD COLUMN temp_r2_keys_json TEXT;
ALTER TABLE printing_jobs ADD COLUMN directory_person_id TEXT REFERENCES staff_directory(id);
ALTER TABLE printing_jobs ADD COLUMN directory_account_id TEXT REFERENCES staff_accounts(id);
ALTER TABLE printing_jobs ADD COLUMN directory_department TEXT;
ALTER TABLE printing_jobs ADD COLUMN directory_source TEXT CHECK (directory_source IS NULL OR directory_source IN ('STAFF_DIRECTORY', 'STUDENT_DIRECTORY', 'UNMATCHED'));

CREATE INDEX IF NOT EXISTS idx_printing_jobs_directory_person ON printing_jobs(directory_person_id, created_at DESC);
