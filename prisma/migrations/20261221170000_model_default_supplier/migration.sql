-- Owner 2026-12-21 (DECISIONS 118): each upholstery model is made by one supplier; a new
-- production request for it starts with that supplier picked. NULL = picked by hand (ركنة بسمة
-- is made by both ايوب and عهد).
ALTER TABLE "product_models" ADD COLUMN "default_supplier" TEXT;

-- The owner's list (2026-12-21), by model code.
UPDATE "product_models" AS m SET "default_supplier" = v.supplier
FROM (VALUES
  ('LIVING-PARIS', 'عهد'),
  ('LIVING-CHAMPION', 'ايوب'),
  ('LIVING-CALIVAR', 'ايوب'),
  ('LIVING-NIGHT', 'عهد'),
  ('LIVING-NERO', 'ايوب'),
  ('LIVING-NINJA', 'محمد علي'),
  ('LIVING-NEW-WARDA', 'محمد علي'),
  ('LIVING-WARDA', 'عهد'),
  ('CORNER-ZARA', 'عهد'),
  ('CORNER-KARMA', 'عهد'),
  ('CORNER-LAYERS', 'عهد')
) AS v(code, supplier)
WHERE m."code" = v.code AND m."default_supplier" IS NULL;

-- Upholstery requests not ordered yet and with no supplier picked take their model's supplier.
UPDATE "production_requests" AS pr
SET "supplier" = m."default_supplier"
FROM "variants" AS va, "product_models" AS m, "factory_divisions" AS d
WHERE va."id" = pr."variant_id"
  AND m."id" = va."model_id"
  AND d."id" = pr."division_id"
  AND d."code" = 'UPH'
  AND pr."status" = 'NEW'
  AND pr."supplier" IS NULL
  AND m."default_supplier" IS NOT NULL;
