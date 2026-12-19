-- Owner 2026-12-19 (DECISIONS 105): no QR labels yet, so a count can be done by quantity per piece.
CREATE TYPE "CountMode" AS ENUM ('SCAN', 'QUANTITY');
ALTER TYPE "VarianceKind" ADD VALUE 'EXTRA';

ALTER TABLE "count_sessions" ADD COLUMN "mode" "CountMode" NOT NULL DEFAULT 'SCAN';
ALTER TABLE "count_variances" ADD COLUMN "piece_sku_id" UUID;
ALTER TABLE "count_variances" ADD CONSTRAINT "count_variances_piece_sku_id_fkey" FOREIGN KEY ("piece_sku_id") REFERENCES "piece_skus"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "count_quantities" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "piece_sku_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "expected" INTEGER,
    "counted_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "count_quantities_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "count_quantities_session_id_piece_sku_id_key" ON "count_quantities"("session_id", "piece_sku_id");
ALTER TABLE "count_quantities" ADD CONSTRAINT "count_quantities_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "count_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "count_quantities" ADD CONSTRAINT "count_quantities_piece_sku_id_fkey" FOREIGN KEY ("piece_sku_id") REFERENCES "piece_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER count_quantities_no_delete BEFORE DELETE ON count_quantities FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER count_quantities_no_delete_stmt BEFORE DELETE ON count_quantities FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER count_quantities_no_truncate BEFORE TRUNCATE ON count_quantities FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
