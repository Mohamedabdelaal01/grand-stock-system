-- Owner 2026-12-19 (DECISIONS 101): N days before the customer's delivery the salesperson is
-- reminded to collect 100% of the contract. Set once per date; moving the date clears it.
ALTER TABLE "contracts" ADD COLUMN "payment_reminded_at" TIMESTAMPTZ(3);
