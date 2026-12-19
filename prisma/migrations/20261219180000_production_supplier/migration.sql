-- Owner 2026-12-19: the factory sheet records who makes each request (المصنع or an outside workshop).
-- Free text from the settings list, so a supplier that is later removed from the list stays readable.
ALTER TABLE "production_requests" ADD COLUMN "supplier" TEXT;
