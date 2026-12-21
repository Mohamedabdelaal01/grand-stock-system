-- Maintenance photos follow the same rules as the other photos (JPEG/PNG/WebP ≤ 10 MB) and link to
-- a maintenance request. Separate from the enum migration: Postgres can't use a new enum value in
-- the transaction that adds it.
ALTER TABLE "attachments" DROP CONSTRAINT attachments_kind_chk;
ALTER TABLE "attachments" ADD CONSTRAINT attachments_kind_chk CHECK (
  size_bytes > 0 AND (
    (kind = 'REQUEST_PDF' AND mime = 'application/pdf')
    OR (kind IN ('REJECTION_PHOTO', 'RETURN_PHOTO', 'UNIT_PHOTO', 'MAINTENANCE_PHOTO') AND mime IN ('image/jpeg', 'image/png', 'image/webp')
        AND size_bytes <= 10485760)
  )
);
ALTER TABLE "entity_attachments" DROP CONSTRAINT entity_attachments_type_chk;
ALTER TABLE "entity_attachments" ADD CONSTRAINT entity_attachments_type_chk
  CHECK (entity_type IN ('production_rejection', 'customer_return_item', 'stock_unit', 'maintenance_request'));
