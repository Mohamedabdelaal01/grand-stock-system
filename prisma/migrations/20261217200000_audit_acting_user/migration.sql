-- Owner 2026-12-17: the CEO acts as branch managers and the tester account acts as anyone.
-- Audit rows written while acting keep the real person here (user_id stays the account acted as).
ALTER TABLE "audit_logs" ADD COLUMN "acting_user_id" UUID;
CREATE INDEX "audit_logs_acting_user_id_idx" ON "audit_logs"("acting_user_id");
