-- Owner 2026-12-21 (DECISIONS 119): «تصنيع» and «من المعرض – خارج السيستم» lines on a contract.
-- The old system makes and hands them over; the new one only counts the factory room they take.
CREATE TYPE "OutsideKind" AS ENUM ('MADE', 'DISPLAY');
CREATE TYPE "OutsideStatus" AS ENUM ('OPEN', 'DONE', 'CANCELLED');

CREATE TABLE "contract_outside_items" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "kind" "OutsideKind" NOT NULL,
    "category_id" UUID NOT NULL,
    "division_id" UUID,
    "is_piece" BOOLEAN NOT NULL DEFAULT false,
    "qty" INTEGER NOT NULL,
    "note" TEXT NOT NULL,
    "display_location_id" UUID,
    "status" "OutsideStatus" NOT NULL DEFAULT 'OPEN',
    "supplier" TEXT,
    "supplier_ordered_at" TIMESTAMPTZ(3),
    "done_at" TIMESTAMPTZ(3),
    "done_by" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_outside_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "contract_outside_items_qty_check" CHECK ("qty" > 0),
    CONSTRAINT "contract_outside_items_kind_check" CHECK (
      ("kind" = 'MADE' AND "division_id" IS NOT NULL AND "display_location_id" IS NULL)
      OR ("kind" = 'DISPLAY' AND "display_location_id" IS NOT NULL AND "division_id" IS NULL AND NOT "is_piece")
    )
);

CREATE INDEX "contract_outside_items_contract_id_idx" ON "contract_outside_items"("contract_id");
CREATE INDEX "contract_outside_items_division_id_status_idx" ON "contract_outside_items"("division_id", "status");

ALTER TABLE "contract_outside_items" ADD CONSTRAINT "contract_outside_items_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contract_outside_items" ADD CONSTRAINT "contract_outside_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "contract_outside_items" ADD CONSTRAINT "contract_outside_items_division_id_fkey" FOREIGN KEY ("division_id") REFERENCES "factory_divisions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "contract_outside_items" ADD CONSTRAINT "contract_outside_items_display_location_id_fkey" FOREIGN KEY ("display_location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TRIGGER contract_outside_items_no_delete BEFORE DELETE ON contract_outside_items FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER contract_outside_items_no_delete_stmt BEFORE DELETE ON contract_outside_items FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
