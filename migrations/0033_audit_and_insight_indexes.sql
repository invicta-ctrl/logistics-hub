-- V2.0.4: covering & hot-path indexes for location audits, balances, insights, and activity filters.
CREATE INDEX IF NOT EXISTS idx_location_audits_location_finished
  ON location_audits(location_id, finished_at)
  WHERE status = 'FINISHED';

CREATE INDEX IF NOT EXISTS idx_inventory_movements_balance
  ON inventory_movements(item_id, status, imported_from, signed_quantity);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_related_entity
  ON inventory_movements(related_entity_id)
  WHERE related_entity_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reorders_created_at
  ON reorders(created_at);

CREATE INDEX IF NOT EXISTS idx_location_reports_created_at
  ON location_reports(created_at);

CREATE INDEX IF NOT EXISTS idx_kit_checks_checked_at
  ON kit_checks(checked_at);
