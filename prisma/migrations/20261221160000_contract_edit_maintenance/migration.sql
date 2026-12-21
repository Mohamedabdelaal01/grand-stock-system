-- Owner 2026-12-21 (DECISIONS 113-114): editing an open contract (what changed, who, why) and
-- after-sales maintenance at the customer's home. Additive only.

CREATE TABLE "contract_changes" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "summary" TEXT NOT NULL,
    "reason" TEXT,
    "details" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "contract_changes_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "contract_changes_contract_id_idx" ON "contract_changes"("contract_id");
ALTER TABLE "contract_changes" ADD CONSTRAINT "contract_changes_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER contract_changes_no_delete BEFORE DELETE ON contract_changes FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER contract_changes_no_delete_stmt BEFORE DELETE ON contract_changes FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER contract_changes_no_update BEFORE UPDATE ON contract_changes FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER contract_changes_no_truncate BEFORE TRUNCATE ON contract_changes FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

CREATE TYPE "MaintenanceReason" AS ENUM ('MANUFACTURING_DEFECT', 'DAMAGE', 'INSTALLATION', 'OTHER');
CREATE TYPE "MaintenanceStatus" AS ENUM ('OPEN', 'SCHEDULED', 'DONE', 'CANCELLED');
CREATE SEQUENCE maintenance_code_seq;

CREATE TABLE "maintenance_requests" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "contract_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "reason" "MaintenanceReason" NOT NULL,
    "problem" TEXT NOT NULL,
    "status" "MaintenanceStatus" NOT NULL DEFAULT 'OPEN',
    "technician" TEXT,
    "visit_date" DATE,
    "scheduled_by" UUID,
    "scheduled_at" TIMESTAMPTZ(3),
    "done_by" UUID,
    "done_at" TIMESTAMPTZ(3),
    "done_note" TEXT,
    "cancelled_by" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT,
    "client_request_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "maintenance_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "maintenance_requests_code_key" ON "maintenance_requests"("code");
CREATE UNIQUE INDEX "maintenance_requests_client_request_id_key" ON "maintenance_requests"("client_request_id");
CREATE INDEX "maintenance_requests_contract_id_idx" ON "maintenance_requests"("contract_id");
CREATE INDEX "maintenance_requests_branch_id_status_idx" ON "maintenance_requests"("branch_id", "status");
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "maintenance_requests" ADD CONSTRAINT "maintenance_requests_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "maintenance_requests" ADD CONSTRAINT maintenance_requests_done_note_chk CHECK (status <> 'DONE' OR done_note IS NOT NULL);
ALTER TABLE "maintenance_requests" ADD CONSTRAINT maintenance_requests_cancel_reason_chk CHECK (status <> 'CANCELLED' OR cancel_reason IS NOT NULL);

CREATE TABLE "maintenance_request_items" (
    "id" UUID NOT NULL,
    "maintenance_id" UUID NOT NULL,
    "requirement_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL,
    CONSTRAINT "maintenance_request_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT maintenance_request_items_qty_chk CHECK (qty >= 1)
);
CREATE INDEX "maintenance_request_items_maintenance_id_idx" ON "maintenance_request_items"("maintenance_id");
ALTER TABLE "maintenance_request_items" ADD CONSTRAINT "maintenance_request_items_maintenance_id_fkey" FOREIGN KEY ("maintenance_id") REFERENCES "maintenance_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "maintenance_request_items" ADD CONSTRAINT "maintenance_request_items_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "contract_requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER maintenance_requests_no_delete BEFORE DELETE ON maintenance_requests FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER maintenance_requests_no_delete_stmt BEFORE DELETE ON maintenance_requests FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER maintenance_requests_no_truncate BEFORE TRUNCATE ON maintenance_requests FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
CREATE TRIGGER maintenance_request_items_no_delete BEFORE DELETE ON maintenance_request_items FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER maintenance_request_items_no_delete_stmt BEFORE DELETE ON maintenance_request_items FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER maintenance_request_items_no_update BEFORE UPDATE ON maintenance_request_items FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER maintenance_request_items_no_truncate BEFORE TRUNCATE ON maintenance_request_items FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
