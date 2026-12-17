-- Owner 2026-12-17: (1) a whole display set may be borrowed from another showroom, only when the
-- warehouse lacks it, after that showroom manager's approval (a reservation he decides).
-- (2) Contract shortages go to the factory automatically once the branch manager approves.
-- (3) Factory "نواقص مخزون" requests are made by the factory manager (is_restock). Additive only.

ALTER TYPE "ReservationSource" ADD VALUE IF NOT EXISTS 'DISPLAY_BORROW';

-- Set only on DISPLAY_BORROW reservations: the showroom whose manager approves (where the set is shown).
ALTER TABLE "reservations" ADD COLUMN "approver_location_id" UUID;
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_approver_location_id_fkey"
  FOREIGN KEY ("approver_location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "reservations_approver_location_id_status_idx" ON "reservations"("approver_location_id", "status");

-- When the branch manager agreed that this contract's missing pieces go to the factory.
ALTER TABLE "contracts" ADD COLUMN "shortages_approved_at" TIMESTAMPTZ(3);

ALTER TABLE "production_requests" ADD COLUMN "is_restock" BOOLEAN NOT NULL DEFAULT false;
