-- CreateEnum
CREATE TYPE "AttachmentKind" AS ENUM ('REQUEST_PDF', 'REJECTION_PHOTO', 'RETURN_PHOTO');

-- CreateEnum
CREATE TYPE "RejectionReason" AS ENUM ('BROKEN_OR_SCRATCHED', 'MANUFACTURING_DEFECT', 'WRONG_FINISH', 'WRONG_SIZE', 'MISSING_PART', 'OTHER');

-- AlterTable
ALTER TABLE "attachments" ADD COLUMN     "kind" "AttachmentKind" NOT NULL DEFAULT 'REQUEST_PDF';

-- AlterTable
ALTER TABLE "production_requests" ADD COLUMN     "rework_count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "entity_attachments" (
    "attachment_id" UUID NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "entity_attachments_pkey" PRIMARY KEY ("attachment_id","entity_type","entity_id")
);

-- CreateTable
CREATE TABLE "production_rejections" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "request_line_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL,
    "reason" "RejectionReason" NOT NULL,
    "note" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "production_rejections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "entity_attachments_entity_type_entity_id_idx" ON "entity_attachments"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "production_rejections_created_at_idx" ON "production_rejections"("created_at");

-- CreateIndex
CREATE INDEX "production_rejections_request_line_id_idx" ON "production_rejections"("request_line_id");

-- AddForeignKey
ALTER TABLE "entity_attachments" ADD CONSTRAINT "entity_attachments_attachment_id_fkey" FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_rejections" ADD CONSTRAINT "production_rejections_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "production_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_rejections" ADD CONSTRAINT "production_rejections_request_line_id_fkey" FOREIGN KEY ("request_line_id") REFERENCES "production_request_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_rejections" ADD CONSTRAINT "production_rejections_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Follow-up B: rules the ORM can't express ───

-- Attachments now hold request PDFs and photos; the PDF-only CHECK becomes a per-kind CHECK.
ALTER TABLE "attachments" DROP CONSTRAINT attachments_pdf_chk;
ALTER TABLE "attachments" ADD CONSTRAINT attachments_kind_chk CHECK (
  size_bytes > 0 AND (
    (kind = 'REQUEST_PDF' AND mime = 'application/pdf')
    OR (kind IN ('REJECTION_PHOTO', 'RETURN_PHOTO') AND mime IN ('image/jpeg', 'image/png', 'image/webp')
        AND size_bytes <= 10485760)
  )
);
ALTER TABLE "entity_attachments" ADD CONSTRAINT entity_attachments_type_chk
  CHECK (entity_type IN ('production_rejection', 'customer_return_item'));

ALTER TABLE "production_rejections" ADD CONSTRAINT production_rejections_qty_chk CHECK (qty > 0);
ALTER TABLE "production_rejections" ADD CONSTRAINT production_rejections_other_note_chk
  CHECK (reason <> 'OTHER' OR length(trim(coalesce(note, ''))) >= 3);
ALTER TABLE "production_requests" ADD CONSTRAINT production_requests_rework_chk CHECK (rework_count >= 0);

-- D1: no hard deletes on the new business tables.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['production_rejections', 'entity_attachments'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete_stmt', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',
                   t || '_no_truncate', t);
  END LOOP;
END $$;
