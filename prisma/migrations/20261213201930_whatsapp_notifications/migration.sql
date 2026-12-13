-- CreateEnum
CREATE TYPE "CeoWhatsappMode" AS ENUM ('SUMMARY', 'EVERYTHING');

-- CreateEnum
CREATE TYPE "WaDeliveryStatus" AS ENUM ('PENDING', 'DEFERRED', 'GROUPED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "WaTemplateStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "ceo_whatsapp_mode" "CeoWhatsappMode",
ADD COLUMN     "whatsapp_opt_in" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "whatsapp_opt_in_at" TIMESTAMPTZ(3),
ADD COLUMN     "whatsapp_opt_out_at" TIMESTAMPTZ(3),
ADD COLUMN     "whatsapp_phone" TEXT,
ADD COLUMN     "whatsapp_prompted_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "notification_prefs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "whatsapp" BOOLEAN NOT NULL,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_prefs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_deliveries" (
    "id" UUID NOT NULL,
    "notification_id" UUID,
    "user_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "template_name" TEXT NOT NULL,
    "template_lang" TEXT NOT NULL DEFAULT 'ar',
    "params" JSONB NOT NULL DEFAULT '[]',
    "button_path" TEXT NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "status" "WaDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "skip_reason" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimed_at" TIMESTAMPTZ(3),
    "to_phone" TEXT,
    "wamid" TEXT,
    "error_code" TEXT,
    "error_message" TEXT,
    "pricing_category" TEXT,
    "billable" BOOLEAN,
    "group_id" UUID,
    "client_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "delivered_at" TIMESTAMPTZ(3),
    "read_at" TIMESTAMPTZ(3),

    CONSTRAINT "whatsapp_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_templates" (
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "lang" TEXT NOT NULL DEFAULT 'ar',
    "category" TEXT NOT NULL DEFAULT 'UTILITY',
    "body" TEXT NOT NULL,
    "status" "WaTemplateStatus" NOT NULL DEFAULT 'DRAFT',
    "meta_template_id" TEXT,
    "rejected_reason" TEXT,
    "last_synced_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_templates_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "whatsapp_inbound" (
    "id" UUID NOT NULL,
    "wa_message_id" TEXT NOT NULL,
    "from_phone" TEXT NOT NULL,
    "user_id" UUID,
    "text" TEXT,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "handled_as" TEXT NOT NULL,

    CONSTRAINT "whatsapp_inbound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "worker_heartbeats" (
    "name" TEXT NOT NULL,
    "last_beat_at" TIMESTAMPTZ(3) NOT NULL,
    "info" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("name")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_prefs_user_id_event_type_key" ON "notification_prefs"("user_id", "event_type");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_deliveries_wamid_key" ON "whatsapp_deliveries"("wamid");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_deliveries_client_key_key" ON "whatsapp_deliveries"("client_key");

-- CreateIndex
CREATE INDEX "whatsapp_deliveries_status_next_attempt_at_idx" ON "whatsapp_deliveries"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "whatsapp_deliveries_user_id_event_type_status_idx" ON "whatsapp_deliveries"("user_id", "event_type", "status");

-- CreateIndex
CREATE INDEX "whatsapp_deliveries_created_at_idx" ON "whatsapp_deliveries"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_inbound_wa_message_id_key" ON "whatsapp_inbound"("wa_message_id");

-- CreateIndex
CREATE INDEX "whatsapp_inbound_user_id_received_at_idx" ON "whatsapp_inbound"("user_id", "received_at");

-- AddForeignKey
ALTER TABLE "notification_prefs" ADD CONSTRAINT "notification_prefs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT "whatsapp_deliveries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Sanity checks on the delivery log.
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT whatsapp_deliveries_attempts_chk CHECK (attempts >= 0 AND attempts <= 20);
ALTER TABLE "whatsapp_deliveries" ADD CONSTRAINT whatsapp_deliveries_skip_chk
  CHECK (status <> 'SKIPPED' OR skip_reason IS NOT NULL);

-- Wake the notifications worker as soon as an outbox row commits (it also polls every 5 s).
CREATE OR REPLACE FUNCTION whatsapp_outbox_notify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('whatsapp_outbox', NEW.id::text);
  RETURN NEW;
END $$;
CREATE TRIGGER whatsapp_deliveries_outbox_notify AFTER INSERT ON "whatsapp_deliveries"
  FOR EACH ROW EXECUTE FUNCTION whatsapp_outbox_notify();

-- D1: no hard deletes on the new tables (deliveries are the delivery log).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['notification_prefs', 'whatsapp_deliveries', 'whatsapp_templates', 'whatsapp_inbound', 'worker_heartbeats'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete_stmt', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',
                   t || '_no_truncate', t);
  END LOOP;
END $$;
