-- ═══════════════════════ Hand-written SQL (constraints, triggers, views) ═══════════════════════

-- Sequences for human-readable codes
CREATE SEQUENCE unit_serial_seq START 1;
CREATE SEQUENCE reservation_code_seq START 1;
CREATE SEQUENCE production_code_seq START 1;
CREATE SEQUENCE transfer_code_seq START 1;
CREATE SEQUENCE count_code_seq START 1;

-- Data sanity checks
ALTER TABLE "piece_skus" ADD CONSTRAINT piece_skus_qty_per_set_chk CHECK (qty_per_set >= 1);
ALTER TABLE "contract_lines" ADD CONSTRAINT contract_lines_qty_chk CHECK (qty >= 1);
ALTER TABLE "contract_lines" ADD CONSTRAINT contract_lines_kind_chk
  CHECK ((kind = 'SET' AND piece_sku_id IS NULL) OR (kind = 'PIECE' AND piece_sku_id IS NOT NULL));
ALTER TABLE "contract_requirements" ADD CONSTRAINT contract_requirements_qty_chk
  CHECK (qty_required >= 1 AND qty_delivered >= 0 AND qty_delivered <= qty_required);
ALTER TABLE "production_request_lines" ADD CONSTRAINT prq_lines_qty_chk
  CHECK (qty >= 0 AND qty_received >= 0 AND qty_received <= qty);
ALTER TABLE "production_receipt_lines" ADD CONSTRAINT prq_receipt_lines_qty_chk CHECK (qty >= 1);
ALTER TABLE "production_requests" ADD CONSTRAINT prq_contract_requires_pdf_chk
  CHECK (purpose <> 'CONTRACT' OR (contract_id IS NOT NULL AND attachment_id IS NOT NULL));
ALTER TABLE "attachments" ADD CONSTRAINT attachments_pdf_chk CHECK (mime = 'application/pdf' AND size_bytes > 0);

-- R1: DB-level anti double-booking — a unit can have only one active allocation.
CREATE UNIQUE INDEX allocations_one_active_per_unit ON "allocations" (unit_id) WHERE is_active;
CREATE INDEX reservations_pending_expiry ON "reservations" (hold_expires_at) WHERE status = 'PENDING';
CREATE INDEX stock_units_free_idx ON "stock_units" (piece_sku_id, location_id, created_at)
  WHERE commitment = 'FREE';

-- Append-only ledgers
CREATE OR REPLACE FUNCTION forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append-only table %: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER stock_movements_no_truncate BEFORE TRUNCATE ON "stock_movements"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

-- D1: nothing is hard-deleted from business tables
CREATE OR REPLACE FUNCTION forbid_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'delete is not allowed on %: deactivate or cancel instead', TG_TABLE_NAME
    USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'locations','users','categories','piece_types','finishes','product_models','variants','piece_skus',
    'stock_units','contracts','contract_lines','contract_requirements','reservations','allocations',
    'production_requests','production_request_lines','production_receipts','production_receipt_lines',
    'transfers','transfer_items','count_sessions','count_entries','count_variances','backup_runs',
    'integrity_alerts','app_settings','freed_stock_offers'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete_stmt', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',
                   t || '_no_truncate', t);
  END LOOP;
END $$;

-- Linked attachments are never deleted or re-pointed; unlinked ones may be cleaned up.
CREATE OR REPLACE FUNCTION guard_attachments() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.linked THEN
      RAISE EXCEPTION 'linked attachment % cannot be deleted', OLD.id USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.linked AND (NEW.storage_key <> OLD.storage_key OR NEW.sha256 <> OLD.sha256 OR NOT NEW.linked) THEN
    RAISE EXCEPTION 'linked attachment % cannot be changed', OLD.id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER attachments_guard BEFORE UPDATE OR DELETE ON "attachments"
  FOR EACH ROW EXECUTE FUNCTION guard_attachments();

-- Notifications: only read ones older than 90 days may be deleted.
CREATE OR REPLACE FUNCTION guard_notifications() RETURNS trigger AS $$
BEGIN
  IF OLD.read_at IS NULL OR OLD.read_at > now() - interval '90 days' THEN
    RAISE EXCEPTION 'only read notifications older than 90 days can be deleted' USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER notifications_guard BEFORE DELETE ON "notifications"
  FOR EACH ROW EXECUTE FUNCTION guard_notifications();

-- ─── Views ───

CREATE VIEW v_requirement_status AS
SELECT
  r.id AS requirement_id,
  r.contract_id,
  r.contract_line_id,
  r.piece_sku_id,
  r.qty_required,
  r.qty_delivered,
  COALESCE(a.held, 0)::int AS qty_held,
  COALESCE(a.reserved, 0)::int AS qty_reserved,
  COALESCE(p.in_prod, 0)::int AS qty_in_production,
  GREATEST(0, r.qty_required - r.qty_delivered - COALESCE(a.held, 0) - COALESCE(a.reserved, 0)
              - COALESCE(p.in_prod, 0))::int AS qty_short
FROM contract_requirements r
LEFT JOIN (
  SELECT al.requirement_id,
         count(*) FILTER (WHERE rs.status = 'PENDING') AS held,
         count(*) FILTER (WHERE rs.status = 'APPROVED') AS reserved
  FROM allocations al
  JOIN reservations rs ON rs.id = al.reservation_id
  WHERE al.is_active
  GROUP BY al.requirement_id
) a ON a.requirement_id = r.id
LEFT JOIN (
  SELECT l.requirement_id, sum(l.qty - l.qty_received) AS in_prod
  FROM production_request_lines l
  JOIN production_requests pr ON pr.id = l.request_id
  WHERE pr.status IN ('NEW', 'IN_PROGRESS', 'READY') AND l.requirement_id IS NOT NULL
  GROUP BY l.requirement_id
) p ON p.requirement_id = r.id;

CREATE VIEW v_piece_availability AS
SELECT
  u.piece_sku_id,
  u.location_id,
  count(*) FILTER (WHERE u.status = 'IN_STOCK' AND u.commitment = 'FREE')::int AS free,
  count(*) FILTER (WHERE u.commitment = 'HELD' AND u.status NOT IN ('DELIVERED', 'LOST'))::int AS held,
  count(*) FILTER (WHERE u.commitment = 'RESERVED' AND u.status NOT IN ('DELIVERED', 'LOST'))::int AS reserved,
  count(*) FILTER (WHERE u.status = 'IN_TRANSIT')::int AS in_transit,
  count(*) FILTER (WHERE u.status = 'ON_DISPLAY' AND u.commitment = 'FREE')::int AS on_display_free,
  count(*) FILTER (WHERE u.status = 'DAMAGED')::int AS damaged
FROM stock_units u
WHERE u.status NOT IN ('DELIVERED', 'LOST')
GROUP BY u.piece_sku_id, u.location_id;

CREATE VIEW v_factory_demand AS
WITH lines AS (
  SELECT pr.variant_id, l.piece_sku_id, pr.status, pr.id AS request_id, pr.created_at,
         (l.qty - l.qty_received) AS open_qty, l.qty
  FROM production_request_lines l
  JOIN production_requests pr ON pr.id = l.request_id
  WHERE pr.status IN ('NEW', 'IN_PROGRESS', 'READY')
)
SELECT
  lines.variant_id,
  lines.piece_sku_id,
  COALESCE(sum(open_qty) FILTER (WHERE status = 'NEW'), 0)::int AS qty_new,
  COALESCE(sum(open_qty) FILTER (WHERE status = 'IN_PROGRESS'), 0)::int AS qty_in_progress,
  COALESCE(sum(open_qty) FILTER (WHERE status = 'READY'), 0)::int AS qty_ready_not_received,
  count(DISTINCT request_id)::int AS requests_count,
  min(lines.created_at) AS oldest_request_at,
  COALESCE((
    SELECT count(*) FROM stock_units u
    JOIN locations loc ON loc.id = u.location_id AND loc.type = 'WAREHOUSE'
    WHERE u.piece_sku_id = lines.piece_sku_id AND u.status = 'IN_STOCK' AND u.commitment = 'FREE'
  ), 0)::int AS free_in_warehouses_now
FROM lines
GROUP BY lines.variant_id, lines.piece_sku_id;
