-- Catalog from the website: each model can show its picture (an https URL, usually the
-- product image on the Shopify CDN). Additive only.
ALTER TABLE "product_models" ADD COLUMN "image_url" TEXT;
