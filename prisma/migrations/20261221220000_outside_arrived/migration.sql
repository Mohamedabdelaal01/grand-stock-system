-- Owner 2026-12-21: a «تصنيع» line is ready for the customer only once the warehouse records it
-- arrived («وصل المخزن»); the contract is not ready (and can't be delivered) before that.
ALTER TABLE "contract_outside_items" ADD COLUMN "arrived_at" TIMESTAMPTZ(3);
ALTER TABLE "contract_outside_items" ADD COLUMN "arrived_by" UUID;
