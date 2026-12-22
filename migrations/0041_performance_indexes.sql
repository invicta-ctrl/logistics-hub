-- V2.2.5: Additive hot-path composite, partial, and covering D1 indexes.
-- Every index is non-duplicate against migrations/0001..0040 and uses IF NOT EXISTS.

-- items: active catalog / self-service / AI review sorting & Pantry expiry scans
CREATE INDEX IF NOT EXISTS idx_items_status_name
  ON items(status, needs_review, name);

CREATE INDEX IF NOT EXISTS idx_items_pantry_expiry
  ON items(stock_area, expires_on)
  WHERE status <> 'INACTIVE' AND expires_on IS NOT NULL;

-- loans: overdue calendar/attention scans, damaged/lost review, and open-loan existence checks
CREATE INDEX IF NOT EXISTS idx_loans_out_return_by
  ON loans(return_by)
  WHERE status = 'OUT' AND return_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_loans_closed_status
  ON loans(status, closed_at)
  WHERE status IN ('DAMAGED', 'LOST');

CREATE INDEX IF NOT EXISTS idx_loans_item_open
  ON loans(item_id)
  WHERE status = 'OUT';

-- printing_jobs: PERSONAL balance aggregation, unlinked assist queue, and expired temp-file sweep
CREATE INDEX IF NOT EXISTS idx_printing_jobs_usage_created
  ON printing_jobs(usage_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_printing_jobs_unlinked_created
  ON printing_jobs(created_at DESC)
  WHERE directory_person_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_printing_jobs_temp_expiry
  ON printing_jobs(temp_expires_at)
  WHERE temp_r2_key IS NOT NULL OR temp_r2_keys_json IS NOT NULL;

-- printing_payments: covering index for per-job SUM(amount_centavos) in operationsOverview/detail
CREATE INDEX IF NOT EXISTS idx_printing_payments_job_amount
  ON printing_payments(job_id, amount_centavos);

-- self_service_events: recent operations ordering and assist review queue
CREATE INDEX IF NOT EXISTS idx_self_service_events_occurred
  ON self_service_events(occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_self_service_events_review_occurred
  ON self_service_events(review, occurred_at DESC)
  WHERE review IS NOT NULL;

-- audit_log: targeted EXISTS/NOT EXISTS checks by (entity_type, entity_id, action)
CREATE INDEX IF NOT EXISTS idx_audit_log_entity_action
  ON audit_log(entity_type, entity_id, action);

-- team_tasks: per-assignee task lookups
CREATE INDEX IF NOT EXISTS idx_team_tasks_assignee_status
  ON team_tasks(assignee_id, status)
  WHERE assignee_id IS NOT NULL;

-- team_events: multi-day date range queries (end_date added in 0040)
CREATE INDEX IF NOT EXISTS idx_team_events_range
  ON team_events(event_date, end_date)
  WHERE end_date IS NOT NULL;

-- location_audits: active/paused checks on Team Workspace calendar
CREATE INDEX IF NOT EXISTS idx_location_audits_open_updated
  ON location_audits(status, updated_at DESC)
  WHERE status IN ('OPEN', 'PAUSED');

-- location_reports: open Self-Service location reports ordered by recency
CREATE INDEX IF NOT EXISTS idx_location_reports_source_open
  ON location_reports(source, created_at DESC, id)
  WHERE resolved_at IS NULL;

-- staff_directory: active directory roster lookups
CREATE INDEX IF NOT EXISTS idx_staff_directory_active
  ON staff_directory(active, full_name);
