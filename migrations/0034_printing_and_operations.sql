-- V2.1.0: QR-accessible printing submissions, append-only payment/correction ledger,
-- and indexes supporting Unified Operations Tracking without duplicating existing ledgers.

CREATE TABLE IF NOT EXISTS printing_jobs (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  person_name TEXT NOT NULL,
  student_id TEXT NOT NULL,
  category TEXT NOT NULL CHECK(category IN ('FULL_COLOR', 'HALF_COLOR', 'BW_XEROX')),
  pages INTEGER NOT NULL CHECK(pages >= 1 AND pages <= 500),
  rate_centavos INTEGER NOT NULL CHECK(rate_centavos IN (300, 500, 700)),
  total_centavos INTEGER NOT NULL CHECK(total_centavos = pages * rate_centavos),
  file_name TEXT NOT NULL,
  file_mime TEXT NOT NULL,
  file_size INTEGER NOT NULL CHECK(file_size >= 1 AND file_size <= 10485760),
  file_sha256 TEXT NOT NULL,
  temp_r2_key TEXT,
  temp_expires_at TEXT,
  email_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(email_status IN ('PENDING', 'SENT', 'FAILED')),
  email_provider_id TEXT,
  email_attempts INTEGER NOT NULL DEFAULT 0 CHECK(email_attempts >= 0),
  email_last_error TEXT,
  email_sent_at TEXT,
  fulfillment_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(fulfillment_status IN ('PENDING', 'PRINTING', 'COMPLETED', 'CANCELLED')),
  fulfilled_at TEXT,
  fulfilled_by TEXT REFERENCES staff_accounts(id),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_printing_jobs_student_created
  ON printing_jobs(student_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_printing_jobs_created
  ON printing_jobs(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_printing_jobs_email_retry
  ON printing_jobs(email_status, temp_expires_at)
  WHERE temp_r2_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS printing_payments (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES printing_jobs(id),
  entry_type TEXT NOT NULL CHECK(entry_type IN ('PAYMENT', 'CORRECTION')),
  amount_centavos INTEGER NOT NULL CHECK(amount_centavos != 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  note TEXT,
  recorded_by TEXT NOT NULL REFERENCES staff_accounts(id),
  recorded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_printing_payments_job_recorded
  ON printing_payments(job_id, recorded_at ASC);

CREATE INDEX IF NOT EXISTS idx_printing_payments_recorded
  ON printing_payments(recorded_at DESC);

-- Financial records are append-only: corrections must be new rows, never edits or deletions.
CREATE TRIGGER IF NOT EXISTS printing_payments_no_update BEFORE UPDATE ON printing_payments
BEGIN SELECT RAISE(ABORT, 'printing_payments is append-only'); END;

CREATE TRIGGER IF NOT EXISTS printing_payments_no_delete BEFORE DELETE ON printing_payments
BEGIN SELECT RAISE(ABORT, 'printing_payments is append-only'); END;

UPDATE catalog_revision SET value = value + 1 WHERE id = 1;
