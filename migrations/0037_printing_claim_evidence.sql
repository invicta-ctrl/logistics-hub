ALTER TABLE printing_jobs ADD COLUMN claim_status TEXT CHECK(claim_status IS NULL OR claim_status IN ('CLAIMED', 'NOT_CLAIMED'));
ALTER TABLE printing_jobs ADD COLUMN claim_photo_r2_key TEXT;
ALTER TABLE printing_jobs ADD COLUMN claim_note TEXT;
ALTER TABLE printing_jobs ADD COLUMN claimed_at TEXT;
