-- Owner 2026-12-19 (DECISIONS 104): upholstery is never marked ready by hand. Requests the
-- upholstery manager started before the supplier button count as ordered on the day they
-- started, so the warehouse sees them and receives them straight from IN_PROGRESS.
UPDATE "production_requests" AS pr
SET "supplier_ordered_at" = COALESCE(pr."started_at", pr."created_at")
FROM "factory_divisions" AS d
WHERE d."id" = pr."division_id"
  AND d."code" = 'UPH'
  AND pr."status" = 'IN_PROGRESS'
  AND pr."supplier_ordered_at" IS NULL;
