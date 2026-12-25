-- Owner 2026-12-21 (DECISIONS 119): «تصنيع» and «من المعرض» lines pick pieces and the count of
-- each, like a standard model; a displayed line may be pieces too.
ALTER TABLE "contract_outside_items" ADD COLUMN "pieces" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "contract_outside_items" DROP CONSTRAINT "contract_outside_items_kind_check";
ALTER TABLE "contract_outside_items" ADD CONSTRAINT "contract_outside_items_kind_check" CHECK (
  ("kind" = 'MADE' AND "division_id" IS NOT NULL AND "display_location_id" IS NULL)
  OR ("kind" = 'DISPLAY' AND "display_location_id" IS NOT NULL AND "division_id" IS NULL)
);
