-- Owner 2026-12-19 (DECISIONS 106): what the old warehouse sheet tracked and the system did not:
-- the bay a piece sits in, small parts missing from a piece, and who handed over / carried a delivery.
ALTER TYPE "MovementType" ADD VALUE 'BIN_CHANGE';
ALTER TABLE "stock_units" ADD COLUMN "bin" TEXT;

CREATE TABLE "unit_missing_parts" (
    "id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "note" TEXT NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(3),
    "resolved_by" UUID,
    "resolve_note" TEXT,
    CONSTRAINT "unit_missing_parts_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "unit_missing_parts_unit_id_idx" ON "unit_missing_parts"("unit_id");
CREATE INDEX "unit_missing_parts_resolved_at_idx" ON "unit_missing_parts"("resolved_at");
ALTER TABLE "unit_missing_parts" ADD CONSTRAINT "unit_missing_parts_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "stock_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER unit_missing_parts_no_delete BEFORE DELETE ON unit_missing_parts FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER unit_missing_parts_no_delete_stmt BEFORE DELETE ON unit_missing_parts FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER unit_missing_parts_no_truncate BEFORE TRUNCATE ON unit_missing_parts FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

CREATE TABLE "contract_deliveries" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "unit_count" INTEGER NOT NULL,
    "handed_by" TEXT,
    "shipped_by" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "contract_deliveries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "contract_deliveries_contract_id_idx" ON "contract_deliveries"("contract_id");
ALTER TABLE "contract_deliveries" ADD CONSTRAINT "contract_deliveries_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER contract_deliveries_no_delete BEFORE DELETE ON contract_deliveries FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER contract_deliveries_no_delete_stmt BEFORE DELETE ON contract_deliveries FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER contract_deliveries_no_update BEFORE UPDATE ON contract_deliveries FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER contract_deliveries_no_truncate BEFORE TRUNCATE ON contract_deliveries FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
