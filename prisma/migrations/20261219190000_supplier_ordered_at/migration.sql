-- Owner 2026-12-19: upholstery requests are ordered from a supplier with one button; the day is kept
-- and the request then waits IN_PROGRESS for the warehouse receipt (no manual READY step).
ALTER TABLE "production_requests" ADD COLUMN "supplier_ordered_at" TIMESTAMPTZ(3);
