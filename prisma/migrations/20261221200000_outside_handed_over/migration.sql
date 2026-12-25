-- Owner 2026-12-21 (DECISIONS 119): the outside lines are ticked «اتسلّم» on the delivery screen
-- (or on the contract page when the contract is all outside), so the whole contract closes at once.
ALTER TABLE "contract_outside_items" ADD COLUMN "handed_over_at" TIMESTAMPTZ(3);
ALTER TABLE "contract_outside_items" ADD COLUMN "handed_over_by" UUID;
