-- DECISIONS 126 (owner 2026-12-25): a displayed set that is not on the system, taken from another
-- showroom's floor, waits for the company manager. approval_requested_at set = needs his decision;
-- approved_at = he agreed. A refused line is CANCELLED with rejected_at and its reason.
ALTER TABLE "contract_outside_items" ADD COLUMN "approval_requested_at" TIMESTAMPTZ(3);
ALTER TABLE "contract_outside_items" ADD COLUMN "approved_at" TIMESTAMPTZ(3);
ALTER TABLE "contract_outside_items" ADD COLUMN "approved_by" UUID;
ALTER TABLE "contract_outside_items" ADD COLUMN "rejected_at" TIMESTAMPTZ(3);
ALTER TABLE "contract_outside_items" ADD COLUMN "rejected_by" UUID;
ALTER TABLE "contract_outside_items" ADD COLUMN "reject_reason" TEXT;

-- Sets already on open contracts and not handed over yet need the same decision.
UPDATE "contract_outside_items" i SET "approval_requested_at" = now()
FROM "contracts" c
WHERE c."id" = i."contract_id" AND c."status" = 'OPEN'
  AND i."kind" = 'DISPLAY' AND i."status" = 'OPEN' AND i."handed_over_at" IS NULL
  AND i."display_location_id" <> c."branch_id";
