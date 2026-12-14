-- Follow-up 03 A: the factory is split into two divisions. Additive only.

CREATE TABLE "factory_divisions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "name_ar" TEXT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "sort" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "factory_divisions_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "factory_divisions_code_key" ON "factory_divisions"("code");

-- Same values as FACTORY_DIVISIONS in config/company.ts (the seed keeps them in step).
INSERT INTO "factory_divisions" ("code", "name_ar", "sort") VALUES
  ('UPH', 'قسم الانتريهات والركنات', 0),
  ('WOOD', 'قسم غرف النوم والسفرة والشبابي', 1)
ON CONFLICT ("code") DO NOTHING;

-- The kids' category also covers youth rooms: rename it only when no separate youth category
-- exists, so no duplicate category is ever created.
UPDATE "categories" SET "name_ar" = 'غرف أطفال وشبابي'
WHERE "name_ar" = 'غرف أطفال'
  AND NOT EXISTS (SELECT 1 FROM "categories" WHERE "name_ar" LIKE '%شبابي%');

ALTER TABLE "categories" ADD COLUMN "division_id" UUID;
ALTER TABLE "categories" ADD CONSTRAINT "categories_division_id_fkey"
  FOREIGN KEY ("division_id") REFERENCES "factory_divisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
UPDATE "categories" c SET "division_id" = d."id"
FROM "factory_divisions" d
WHERE c."division_id" IS NULL
  AND d."code" = CASE WHEN c."name_ar" IN ('انتريهات', 'ركنات') THEN 'UPH' ELSE 'WOOD' END;

ALTER TABLE "production_requests" ADD COLUMN "division_id" UUID;
UPDATE "production_requests" pr SET "division_id" = c."division_id"
FROM "variants" v
JOIN "product_models" m ON m."id" = v."model_id"
JOIN "categories" c ON c."id" = m."category_id"
WHERE pr."variant_id" = v."id" AND pr."division_id" IS NULL;
ALTER TABLE "production_requests" ALTER COLUMN "division_id" SET NOT NULL;
ALTER TABLE "production_requests" ADD CONSTRAINT "production_requests_division_id_fkey"
  FOREIGN KEY ("division_id") REFERENCES "factory_divisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "production_requests_division_id_status_idx" ON "production_requests"("division_id", "status");

-- Existing factory managers start with no division (= both) until ADMIN decides.
ALTER TABLE "users" ADD COLUMN "factory_division_id" UUID;
ALTER TABLE "users" ADD COLUMN "factory_division_set_at" TIMESTAMPTZ(3);
ALTER TABLE "users" ADD CONSTRAINT "users_factory_division_id_fkey"
  FOREIGN KEY ("factory_division_id") REFERENCES "factory_divisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- D1: no hard deletes on the new table.
CREATE TRIGGER factory_divisions_no_delete BEFORE DELETE ON factory_divisions FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER factory_divisions_no_delete_stmt BEFORE DELETE ON factory_divisions FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER factory_divisions_no_truncate BEFORE TRUNCATE ON factory_divisions FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
