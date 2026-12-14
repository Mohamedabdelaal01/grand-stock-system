-- Follow-up 03 D: whole-contract delivery.
-- ready_notified_at: contract.ready_for_delivery fires once when the whole contract becomes
-- ready (cleared again if it stops being ready, e.g. after a return with replacement).
ALTER TABLE "contracts" ADD COLUMN "ready_notified_at" TIMESTAMPTZ(3);

-- The optional exception (PARTIAL_DELIVERY_EXCEPTION): the contract's branch manager allows ONE
-- partial delivery of the listed units, for 48 hours, with a reason. Never deleted.
CREATE TABLE "partial_delivery_approvals" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "approved_by" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "unit_ids" UUID[] NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "used_by" UUID,
    "client_request_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "partial_delivery_approvals_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "partial_delivery_approvals_client_request_id_key" ON "partial_delivery_approvals"("client_request_id");
CREATE INDEX "partial_delivery_approvals_contract_id_idx" ON "partial_delivery_approvals"("contract_id");
ALTER TABLE "partial_delivery_approvals" ADD CONSTRAINT "partial_delivery_approvals_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "partial_delivery_approvals" ADD CONSTRAINT "partial_delivery_approvals_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "partial_delivery_approvals" ADD CONSTRAINT "partial_delivery_approvals_used_by_fkey" FOREIGN KEY ("used_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER partial_delivery_approvals_no_delete BEFORE DELETE ON partial_delivery_approvals FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER partial_delivery_approvals_no_delete_stmt BEFORE DELETE ON partial_delivery_approvals FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER partial_delivery_approvals_no_truncate BEFORE TRUNCATE ON partial_delivery_approvals FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
