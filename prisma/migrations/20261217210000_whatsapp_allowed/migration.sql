-- Owner 2026-12-17: ADMIN decides who receives WhatsApp (nobody until ADMIN turns it on).
ALTER TABLE "users" ADD COLUMN "whatsapp_allowed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "whatsapp_allowed_at" TIMESTAMPTZ(3);
