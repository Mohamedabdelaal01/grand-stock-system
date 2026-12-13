-- CreateEnum
CREATE TYPE "ReturnCondition" AS ENUM ('GOOD', 'DAMAGED');

-- CreateEnum
CREATE TYPE "ReturnReason" AS ENUM ('MANUFACTURING_DEFECT', 'TRANSPORT_OR_INSTALL_DAMAGE', 'CUSTOMER_CHANGED_MIND', 'SIZE_NOT_SUITABLE', 'OTHER');

-- CreateEnum
CREATE TYPE "ReturnStatus" AS ENUM ('PENDING_DECISION', 'DECIDED');

-- CreateEnum
CREATE TYPE "ReturnDecision" AS ENUM ('REPLACEMENT', 'NO_REPLACEMENT');

-- AlterEnum
ALTER TYPE "MovementType" ADD VALUE 'CUSTOMER_RETURN';

-- CreateTable
CREATE TABLE "customer_returns" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "contract_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "received_location_id" UUID NOT NULL,
    "recorded_by" UUID NOT NULL,
    "status" "ReturnStatus" NOT NULL DEFAULT 'PENDING_DECISION',
    "decision" "ReturnDecision",
    "decision_note" TEXT,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "client_request_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_return_items" (
    "id" UUID NOT NULL,
    "return_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "requirement_id" UUID NOT NULL,
    "condition" "ReturnCondition" NOT NULL,
    "reason" "ReturnReason" NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customer_returns_code_key" ON "customer_returns"("code");

-- CreateIndex
CREATE UNIQUE INDEX "customer_returns_client_request_id_key" ON "customer_returns"("client_request_id");

-- CreateIndex
CREATE INDEX "customer_returns_contract_id_idx" ON "customer_returns"("contract_id");

-- CreateIndex
CREATE INDEX "customer_returns_branch_id_status_idx" ON "customer_returns"("branch_id", "status");

-- CreateIndex
CREATE INDEX "customer_returns_created_at_idx" ON "customer_returns"("created_at");

-- CreateIndex
CREATE INDEX "customer_return_items_unit_id_idx" ON "customer_return_items"("unit_id");

-- CreateIndex
CREATE INDEX "customer_return_items_requirement_id_idx" ON "customer_return_items"("requirement_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_return_items_return_id_unit_id_key" ON "customer_return_items"("return_id", "unit_id");

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_received_location_id_fkey" FOREIGN KEY ("received_location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_returns" ADD CONSTRAINT "customer_returns_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_return_id_fkey" FOREIGN KEY ("return_id") REFERENCES "customer_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "stock_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_return_items" ADD CONSTRAINT "customer_return_items_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "contract_requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Follow-up C: rules the ORM can't express ───

CREATE SEQUENCE return_code_seq START 1;

ALTER TABLE "customer_returns" ADD CONSTRAINT customer_returns_decision_chk CHECK (
  (status = 'PENDING_DECISION' AND decision IS NULL AND decided_by IS NULL AND decided_at IS NULL)
  OR (status = 'DECIDED' AND decision IS NOT NULL AND decided_by IS NOT NULL AND decided_at IS NOT NULL
      AND length(trim(coalesce(decision_note, ''))) >= 3)
);
ALTER TABLE "customer_return_items" ADD CONSTRAINT customer_return_items_other_note_chk
  CHECK (reason <> 'OTHER' OR length(trim(coalesce(note, ''))) >= 3);

-- A "no replacement" decision lowers qty_required; a requirement can now reach 0 (piece dropped
-- from the contract). Loosening a CHECK keeps every existing row valid.
ALTER TABLE "contract_requirements" DROP CONSTRAINT contract_requirements_qty_chk;
ALTER TABLE "contract_requirements" ADD CONSTRAINT contract_requirements_qty_chk
  CHECK (qty_required >= 0 AND qty_delivered >= 0 AND qty_delivered <= qty_required);

-- D1: no hard deletes on the new business tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customer_returns', 'customer_return_items'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete_stmt', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',
                   t || '_no_truncate', t);
  END LOOP;
END $$;
