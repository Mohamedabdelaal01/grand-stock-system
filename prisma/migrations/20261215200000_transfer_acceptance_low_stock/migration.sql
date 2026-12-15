-- Owner 2026-12-15: transfers between showrooms and the warehouse need the receiving side's
-- acceptance first; the main warehouse warns the factory when a model drops under N full sets.
-- Additive only.

ALTER TABLE "transfers" ADD COLUMN "needs_acceptance" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "transfers" ADD COLUMN "accepted_at" TIMESTAMPTZ(3);
ALTER TABLE "transfers" ADD COLUMN "accepted_by" UUID;
ALTER TABLE "transfers" ADD COLUMN "rejected_at" TIMESTAMPTZ(3);
ALTER TABLE "transfers" ADD COLUMN "rejected_by" UUID;
ALTER TABLE "transfers" ADD COLUMN "reject_reason" TEXT;

-- low_stock_checked_at: first time the sweep saw the variant (no alert on that first look).
-- low_stock_since: when its free full sets in the main warehouse went under the threshold.
ALTER TABLE "variants" ADD COLUMN "low_stock_checked_at" TIMESTAMPTZ(3);
ALTER TABLE "variants" ADD COLUMN "low_stock_since" TIMESTAMPTZ(3);
