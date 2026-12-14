-- Follow-up 03 C: remember which coordination notifications a contract already produced, so
-- each rule fires once (waiting_on_division once per Cairo day, promise_at_risk once per slip,
-- dates_gap once per change of the dates).
ALTER TABLE "contracts" ADD COLUMN "waiting_notified_on" DATE;
ALTER TABLE "contracts" ADD COLUMN "risk_notified_at" TIMESTAMPTZ(3);
ALTER TABLE "contracts" ADD COLUMN "dates_gap_key" TEXT;
