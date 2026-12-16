-- Owner 2026-12-16: (1) sales register themselves; the branch manager approves the account.
-- (2) A contract delivered more than N days out holds nothing from stock: it goes to the factory
-- after the branch manager's approval and reserves itself M days before delivery. Additive only.

CREATE TYPE "SignupStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
ALTER TABLE "users" ADD COLUMN "signup_status" "SignupStatus";
ALTER TABLE "users" ADD COLUMN "signup_branch_id" UUID;
ALTER TABLE "users" ADD COLUMN "signup_decided_by" UUID;
ALTER TABLE "users" ADD COLUMN "signup_decided_at" TIMESTAMPTZ(3);
ALTER TABLE "users" ADD COLUMN "signup_reject_reason" TEXT;

ALTER TYPE "ReservationSource" ADD VALUE IF NOT EXISTS 'FAR_AUTO';

-- reserve_from: set on a far contract = promised date - farReserveDays; null = normal contract.
ALTER TABLE "contracts" ADD COLUMN "reserve_from" DATE;
ALTER TABLE "contracts" ADD COLUMN "far_approved_at" TIMESTAMPTZ(3);
ALTER TABLE "contracts" ADD COLUMN "far_rejected_at" TIMESTAMPTZ(3);
ALTER TABLE "contracts" ADD COLUMN "far_decided_by" UUID;
ALTER TABLE "contracts" ADD COLUMN "far_reject_reason" TEXT;
ALTER TABLE "contracts" ADD COLUMN "far_reserved_at" TIMESTAMPTZ(3);

ALTER TABLE "production_requests" ADD COLUMN "is_auto" BOOLEAN NOT NULL DEFAULT false;

-- An automatic request for a far contract has no PDF (the branch manager never filled a form).
ALTER TABLE "production_requests" DROP CONSTRAINT "prq_contract_requires_pdf_chk";
ALTER TABLE "production_requests" ADD CONSTRAINT "prq_contract_requires_pdf_chk"
  CHECK (purpose <> 'CONTRACT' OR (contract_id IS NOT NULL AND (attachment_id IS NOT NULL OR is_auto)));
