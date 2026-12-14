-- Follow-up 03 B: the delivery date agreed with the customer. Nullable for old contracts;
-- required for new ones by the service (PROMISED_DATE_REQUIRED).
ALTER TABLE "contracts" ADD COLUMN "promised_delivery_date" DATE;
