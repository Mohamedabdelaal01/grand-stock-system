-- CreateEnum
CREATE TYPE "LocationType" AS ENUM ('WAREHOUSE', 'BRANCH', 'FACTORY', 'TRANSIT');

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('SALES', 'BRANCH_MANAGER', 'WAREHOUSE_MANAGER', 'COUNTER', 'FACTORY_MANAGER', 'CEO', 'ADMIN');

-- CreateEnum
CREATE TYPE "UnitStatus" AS ENUM ('IN_STOCK', 'ON_DISPLAY', 'IN_TRANSIT', 'DAMAGED', 'DELIVERED', 'LOST');

-- CreateEnum
CREATE TYPE "Commitment" AS ENUM ('FREE', 'HELD', 'RESERVED');

-- CreateEnum
CREATE TYPE "MovementType" AS ENUM ('OPENING_BALANCE', 'PRODUCTION_RECEIPT', 'HOLD', 'RESERVE', 'RELEASE', 'DELIVER', 'TRANSFER_DISPATCH', 'TRANSFER_RECEIVE', 'DISPLAY_ON', 'DISPLAY_OFF', 'MARK_DAMAGED', 'REPAIRED', 'COUNT_ADJUST_LOST', 'COUNT_ADJUST_FOUND', 'COUNT_RELOCATE');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('OPEN', 'DELIVERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LineKind" AS ENUM ('SET', 'PIECE');

-- CreateEnum
CREATE TYPE "ReservationSource" AS ENUM ('SALES_REQUEST', 'MANAGER_DIRECT', 'PRODUCTION_RECEIPT', 'FREED_STOCK');

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProductionPurpose" AS ENUM ('CONTRACT', 'DISPLAY', 'STOCK');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('NORMAL', 'URGENT');

-- CreateEnum
CREATE TYPE "ProductionStatus" AS ENUM ('NEW', 'IN_PROGRESS', 'READY', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TransferReason" AS ENUM ('DISPLAY', 'DELIVERY', 'REBALANCE', 'RETURN');

-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('DRAFT', 'DISPATCHED', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CountScope" AS ENUM ('FULL', 'CATEGORY');

-- CreateEnum
CREATE TYPE "CountStatus" AS ENUM ('OPEN', 'SUBMITTED', 'APPROVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VarianceKind" AS ENUM ('MISSING', 'UNEXPECTED', 'WRONG_LOCATION', 'UNKNOWN_LABEL');

-- CreateEnum
CREATE TYPE "VarianceResolution" AS ENUM ('ADJUST', 'IGNORE');

-- CreateEnum
CREATE TYPE "BackupKind" AS ENUM ('DB', 'FILES', 'RESTORE_TEST', 'INTEGRITY');

-- CreateEnum
CREATE TYPE "BackupReason" AS ENUM ('SCHEDULED', 'PRE_DEPLOY', 'MANUAL');

-- CreateEnum
CREATE TYPE "RunStatus" AS ENUM ('RUNNING', 'OK', 'FAILED');

-- CreateTable
CREATE TABLE "locations" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "type" "LocationType" NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "location_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "must_change_password" BOOLEAN NOT NULL DEFAULT true,
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "ip" TEXT,
    "ua" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "login_attempts" (
    "id" BIGSERIAL NOT NULL,
    "ip" TEXT NOT NULL,
    "login" TEXT,
    "success" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "key" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "piece_types" (
    "id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "piece_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finishes" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "finishes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_models" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name_ar" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_models_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "variants" (
    "id" UUID NOT NULL,
    "model_id" UUID NOT NULL,
    "finish_id" UUID NOT NULL,
    "sku" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "piece_skus" (
    "id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "piece_type_id" UUID NOT NULL,
    "sku" TEXT NOT NULL,
    "qty_per_set" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "piece_skus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_units" (
    "id" UUID NOT NULL,
    "serial" TEXT NOT NULL,
    "qr_token" TEXT NOT NULL,
    "piece_sku_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "status" "UnitStatus" NOT NULL DEFAULT 'IN_STOCK',
    "commitment" "Commitment" NOT NULL DEFAULT 'FREE',
    "production_request_id" UUID,
    "label_printed_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" BIGSERIAL NOT NULL,
    "unit_id" UUID NOT NULL,
    "type" "MovementType" NOT NULL,
    "from_location_id" UUID,
    "to_location_id" UUID,
    "from_status" "UnitStatus",
    "to_status" "UnitStatus",
    "from_commitment" "Commitment",
    "to_commitment" "Commitment",
    "ref_type" TEXT,
    "ref_id" TEXT,
    "user_id" UUID,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contracts" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "sales_user_id" UUID NOT NULL,
    "contract_number" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "customer_phone" TEXT NOT NULL,
    "status" "ContractStatus" NOT NULL DEFAULT 'OPEN',
    "cancel_reason" TEXT,
    "notes" TEXT,
    "client_request_id" UUID NOT NULL,
    "delivered_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_lines" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "kind" "LineKind" NOT NULL,
    "piece_sku_id" UUID,
    "qty" INTEGER NOT NULL,
    "from_display" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contract_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_requirements" (
    "id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "contract_line_id" UUID NOT NULL,
    "piece_sku_id" UUID NOT NULL,
    "qty_required" INTEGER NOT NULL,
    "qty_delivered" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "contract_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reservations" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "contract_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "source" "ReservationSource" NOT NULL,
    "status" "ReservationStatus" NOT NULL,
    "hold_expires_at" TIMESTAMPTZ(3),
    "reminder_sent_at" TIMESTAMPTZ(3),
    "aging_alerted_at" TIMESTAMPTZ(3),
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "reason" TEXT,
    "client_request_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "allocations" (
    "id" UUID NOT NULL,
    "reservation_id" UUID NOT NULL,
    "requirement_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_at" TIMESTAMPTZ(3),
    "release_reason" TEXT,

    CONSTRAINT "allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attachments" (
    "id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "original_name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "linked" BOOLEAN NOT NULL DEFAULT false,
    "offsite_synced_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_requests" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "branch_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "purpose" "ProductionPurpose" NOT NULL,
    "contract_id" UUID,
    "variant_id" UUID NOT NULL,
    "destination_location_id" UUID NOT NULL,
    "attachment_id" UUID,
    "notes" TEXT,
    "needed_by" DATE,
    "priority" "Priority" NOT NULL DEFAULT 'NORMAL',
    "status" "ProductionStatus" NOT NULL DEFAULT 'NEW',
    "expected_ready_date" DATE,
    "factory_note" TEXT,
    "cancel_reason" TEXT,
    "original_contract_id" UUID,
    "client_request_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3),
    "ready_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "production_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_request_lines" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "piece_sku_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL,
    "qty_received" INTEGER NOT NULL DEFAULT 0,
    "requirement_id" UUID,

    CONSTRAINT "production_request_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_receipts" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "received_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "production_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_receipt_lines" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "request_line_id" UUID NOT NULL,
    "qty" INTEGER NOT NULL,

    CONSTRAINT "production_receipt_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfers" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "from_location_id" UUID NOT NULL,
    "to_location_id" UUID NOT NULL,
    "reason" "TransferReason" NOT NULL,
    "status" "TransferStatus" NOT NULL DEFAULT 'DRAFT',
    "production_request_id" UUID,
    "note" TEXT,
    "created_by" UUID NOT NULL,
    "dispatched_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3),
    "received_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfer_items" (
    "id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "received" BOOLEAN NOT NULL DEFAULT false,
    "missing" BOOLEAN NOT NULL DEFAULT false,
    "removed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "transfer_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "count_sessions" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "location_id" UUID NOT NULL,
    "scope" "CountScope" NOT NULL DEFAULT 'FULL',
    "scope_ref" TEXT,
    "is_blind" BOOLEAN NOT NULL DEFAULT true,
    "status" "CountStatus" NOT NULL DEFAULT 'OPEN',
    "assigned_to" UUID,
    "created_by" UUID NOT NULL,
    "approved_by" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "count_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "count_entries" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "scanned_serial" TEXT NOT NULL,
    "unit_id" UUID,
    "counted_by" UUID NOT NULL,
    "voided" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "count_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "count_variances" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "unit_id" UUID,
    "scanned_serial" TEXT,
    "kind" "VarianceKind" NOT NULL,
    "resolution" "VarianceResolution",

    CONSTRAINT "count_variances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title_ar" TEXT NOT NULL,
    "body_ar" TEXT NOT NULL,
    "link" TEXT,
    "action" JSONB,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "user_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT,
    "before" JSONB,
    "after" JSONB,
    "ip" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backup_runs" (
    "id" UUID NOT NULL,
    "kind" "BackupKind" NOT NULL,
    "reason" "BackupReason" NOT NULL,
    "status" "RunStatus" NOT NULL DEFAULT 'RUNNING',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "size_bytes" BIGINT,
    "object_key" TEXT,
    "sha256" TEXT,
    "details" JSONB,
    "error" TEXT,

    CONSTRAINT "backup_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integrity_alerts" (
    "id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "expected" JSONB NOT NULL,
    "actual" JSONB NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integrity_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "label_queue" (
    "id" BIGSERIAL NOT NULL,
    "unit_id" UUID NOT NULL,
    "queued_by" UUID,
    "printed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "label_queue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "freed_stock_offers" (
    "id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "request_line_id" UUID NOT NULL,
    "manager_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),

    CONSTRAINT "freed_stock_offers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "locations_code_key" ON "locations"("code");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE INDEX "users_role_location_id_idx" ON "users"("role", "location_id");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "login_attempts_ip_created_at_idx" ON "login_attempts"("ip", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "categories_name_ar_key" ON "categories"("name_ar");

-- CreateIndex
CREATE UNIQUE INDEX "piece_types_name_ar_key" ON "piece_types"("name_ar");

-- CreateIndex
CREATE UNIQUE INDEX "finishes_code_key" ON "finishes"("code");

-- CreateIndex
CREATE UNIQUE INDEX "product_models_code_key" ON "product_models"("code");

-- CreateIndex
CREATE UNIQUE INDEX "variants_sku_key" ON "variants"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "variants_model_id_finish_id_key" ON "variants"("model_id", "finish_id");

-- CreateIndex
CREATE UNIQUE INDEX "piece_skus_sku_key" ON "piece_skus"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "piece_skus_variant_id_piece_type_id_key" ON "piece_skus"("variant_id", "piece_type_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_units_serial_key" ON "stock_units"("serial");

-- CreateIndex
CREATE UNIQUE INDEX "stock_units_qr_token_key" ON "stock_units"("qr_token");

-- CreateIndex
CREATE INDEX "stock_units_piece_sku_id_location_id_status_commitment_idx" ON "stock_units"("piece_sku_id", "location_id", "status", "commitment");

-- CreateIndex
CREATE INDEX "stock_movements_unit_id_id_idx" ON "stock_movements"("unit_id", "id");

-- CreateIndex
CREATE INDEX "stock_movements_created_at_idx" ON "stock_movements"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "contracts_client_request_id_key" ON "contracts"("client_request_id");

-- CreateIndex
CREATE INDEX "contracts_contract_number_idx" ON "contracts"("contract_number");

-- CreateIndex
CREATE INDEX "contracts_sales_user_id_idx" ON "contracts"("sales_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "contracts_branch_id_contract_number_key" ON "contracts"("branch_id", "contract_number");

-- CreateIndex
CREATE INDEX "contract_requirements_contract_id_idx" ON "contract_requirements"("contract_id");

-- CreateIndex
CREATE INDEX "contract_requirements_piece_sku_id_idx" ON "contract_requirements"("piece_sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "reservations_code_key" ON "reservations"("code");

-- CreateIndex
CREATE UNIQUE INDEX "reservations_client_request_id_key" ON "reservations"("client_request_id");

-- CreateIndex
CREATE INDEX "reservations_status_hold_expires_at_idx" ON "reservations"("status", "hold_expires_at");

-- CreateIndex
CREATE INDEX "reservations_contract_id_idx" ON "reservations"("contract_id");

-- CreateIndex
CREATE INDEX "allocations_reservation_id_idx" ON "allocations"("reservation_id");

-- CreateIndex
CREATE INDEX "allocations_requirement_id_idx" ON "allocations"("requirement_id");

-- CreateIndex
CREATE UNIQUE INDEX "attachments_storage_key_key" ON "attachments"("storage_key");

-- CreateIndex
CREATE UNIQUE INDEX "production_requests_code_key" ON "production_requests"("code");

-- CreateIndex
CREATE UNIQUE INDEX "production_requests_client_request_id_key" ON "production_requests"("client_request_id");

-- CreateIndex
CREATE INDEX "production_requests_status_created_at_idx" ON "production_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "production_requests_branch_id_idx" ON "production_requests"("branch_id");

-- CreateIndex
CREATE INDEX "production_requests_contract_id_idx" ON "production_requests"("contract_id");

-- CreateIndex
CREATE INDEX "production_request_lines_request_id_idx" ON "production_request_lines"("request_id");

-- CreateIndex
CREATE INDEX "production_request_lines_piece_sku_id_idx" ON "production_request_lines"("piece_sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "transfers_code_key" ON "transfers"("code");

-- CreateIndex
CREATE INDEX "transfers_status_idx" ON "transfers"("status");

-- CreateIndex
CREATE UNIQUE INDEX "transfer_items_transfer_id_unit_id_key" ON "transfer_items"("transfer_id", "unit_id");

-- CreateIndex
CREATE UNIQUE INDEX "count_sessions_code_key" ON "count_sessions"("code");

-- CreateIndex
CREATE INDEX "count_entries_session_id_idx" ON "count_entries"("session_id");

-- CreateIndex
CREATE INDEX "count_variances_session_id_idx" ON "count_variances"("session_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "backup_runs_kind_status_started_at_idx" ON "backup_runs"("kind", "status", "started_at");

-- CreateIndex
CREATE INDEX "label_queue_printed_at_idx" ON "label_queue"("printed_at");

-- CreateIndex
CREATE INDEX "freed_stock_offers_unit_id_status_idx" ON "freed_stock_offers"("unit_id", "status");

-- CreateIndex
CREATE INDEX "freed_stock_offers_request_line_id_status_idx" ON "freed_stock_offers"("request_line_id", "status");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_models" ADD CONSTRAINT "product_models_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "variants" ADD CONSTRAINT "variants_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "product_models"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "variants" ADD CONSTRAINT "variants_finish_id_fkey" FOREIGN KEY ("finish_id") REFERENCES "finishes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "piece_skus" ADD CONSTRAINT "piece_skus_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "piece_skus" ADD CONSTRAINT "piece_skus_piece_type_id_fkey" FOREIGN KEY ("piece_type_id") REFERENCES "piece_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_piece_sku_id_fkey" FOREIGN KEY ("piece_sku_id") REFERENCES "piece_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_production_request_id_fkey" FOREIGN KEY ("production_request_id") REFERENCES "production_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "stock_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_from_location_id_fkey" FOREIGN KEY ("from_location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "locations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_lines" ADD CONSTRAINT "contract_lines_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_lines" ADD CONSTRAINT "contract_lines_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_lines" ADD CONSTRAINT "contract_lines_piece_sku_id_fkey" FOREIGN KEY ("piece_sku_id") REFERENCES "piece_skus"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_requirements" ADD CONSTRAINT "contract_requirements_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_requirements" ADD CONSTRAINT "contract_requirements_contract_line_id_fkey" FOREIGN KEY ("contract_line_id") REFERENCES "contract_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contract_requirements" ADD CONSTRAINT "contract_requirements_piece_sku_id_fkey" FOREIGN KEY ("piece_sku_id") REFERENCES "piece_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "contract_requirements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "allocations" ADD CONSTRAINT "allocations_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "stock_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_requests" ADD CONSTRAINT "production_requests_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_requests" ADD CONSTRAINT "production_requests_destination_location_id_fkey" FOREIGN KEY ("destination_location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_requests" ADD CONSTRAINT "production_requests_contract_id_fkey" FOREIGN KEY ("contract_id") REFERENCES "contracts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_requests" ADD CONSTRAINT "production_requests_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_requests" ADD CONSTRAINT "production_requests_attachment_id_fkey" FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_request_lines" ADD CONSTRAINT "production_request_lines_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "production_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_request_lines" ADD CONSTRAINT "production_request_lines_piece_sku_id_fkey" FOREIGN KEY ("piece_sku_id") REFERENCES "piece_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_request_lines" ADD CONSTRAINT "production_request_lines_requirement_id_fkey" FOREIGN KEY ("requirement_id") REFERENCES "contract_requirements"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_receipts" ADD CONSTRAINT "production_receipts_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "production_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_receipts" ADD CONSTRAINT "production_receipts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_receipt_lines" ADD CONSTRAINT "production_receipt_lines_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "production_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_receipt_lines" ADD CONSTRAINT "production_receipt_lines_request_line_id_fkey" FOREIGN KEY ("request_line_id") REFERENCES "production_request_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_from_location_id_fkey" FOREIGN KEY ("from_location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_production_request_id_fkey" FOREIGN KEY ("production_request_id") REFERENCES "production_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_items" ADD CONSTRAINT "transfer_items_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "transfers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfer_items" ADD CONSTRAINT "transfer_items_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "stock_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_sessions" ADD CONSTRAINT "count_sessions_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_entries" ADD CONSTRAINT "count_entries_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "count_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_entries" ADD CONSTRAINT "count_entries_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "stock_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_variances" ADD CONSTRAINT "count_variances_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "count_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_variances" ADD CONSTRAINT "count_variances_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "stock_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integrity_alerts" ADD CONSTRAINT "integrity_alerts_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "stock_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═══════════════════════ Hand-written SQL (constraints, triggers, views) ═══════════════════════

-- Sequences for human-readable codes
CREATE SEQUENCE unit_serial_seq START 1;
CREATE SEQUENCE reservation_code_seq START 1;
CREATE SEQUENCE production_code_seq START 1;
CREATE SEQUENCE transfer_code_seq START 1;
CREATE SEQUENCE count_code_seq START 1;

-- Data sanity checks
ALTER TABLE "piece_skus" ADD CONSTRAINT piece_skus_qty_per_set_chk CHECK (qty_per_set >= 1);
ALTER TABLE "contract_lines" ADD CONSTRAINT contract_lines_qty_chk CHECK (qty >= 1);
ALTER TABLE "contract_lines" ADD CONSTRAINT contract_lines_kind_chk
  CHECK ((kind = 'SET' AND piece_sku_id IS NULL) OR (kind = 'PIECE' AND piece_sku_id IS NOT NULL));
ALTER TABLE "contract_requirements" ADD CONSTRAINT contract_requirements_qty_chk
  CHECK (qty_required >= 1 AND qty_delivered >= 0 AND qty_delivered <= qty_required);
ALTER TABLE "production_request_lines" ADD CONSTRAINT prq_lines_qty_chk
  CHECK (qty >= 0 AND qty_received >= 0 AND qty_received <= qty);
ALTER TABLE "production_receipt_lines" ADD CONSTRAINT prq_receipt_lines_qty_chk CHECK (qty >= 1);
ALTER TABLE "production_requests" ADD CONSTRAINT prq_contract_requires_pdf_chk
  CHECK (purpose <> 'CONTRACT' OR (contract_id IS NOT NULL AND attachment_id IS NOT NULL));
ALTER TABLE "attachments" ADD CONSTRAINT attachments_pdf_chk CHECK (mime = 'application/pdf' AND size_bytes > 0);

-- R1: DB-level anti double-booking — a unit can have only one active allocation.
CREATE UNIQUE INDEX allocations_one_active_per_unit ON "allocations" (unit_id) WHERE is_active;
CREATE INDEX reservations_pending_expiry ON "reservations" (hold_expires_at) WHERE status = 'PENDING';
CREATE INDEX stock_units_free_idx ON "stock_units" (piece_sku_id, location_id, created_at)
  WHERE commitment = 'FREE';

-- Append-only ledgers
CREATE OR REPLACE FUNCTION forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append-only table %: % is not allowed', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER stock_movements_append_only BEFORE UPDATE OR DELETE ON "stock_movements"
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER stock_movements_no_truncate BEFORE TRUNCATE ON "stock_movements"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_change();

-- D1: nothing is hard-deleted from business tables
CREATE OR REPLACE FUNCTION forbid_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'delete is not allowed on %: deactivate or cancel instead', TG_TABLE_NAME
    USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'locations','users','categories','piece_types','finishes','product_models','variants','piece_skus',
    'stock_units','contracts','contract_lines','contract_requirements','reservations','allocations',
    'production_requests','production_request_lines','production_receipts','production_receipt_lines',
    'transfers','transfer_items','count_sessions','count_entries','count_variances','backup_runs',
    'integrity_alerts','app_settings','freed_stock_offers'
  ] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_delete()',
                   t || '_no_delete_stmt', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()',
                   t || '_no_truncate', t);
  END LOOP;
END $$;

-- Linked attachments are never deleted or re-pointed; unlinked ones may be cleaned up.
CREATE OR REPLACE FUNCTION guard_attachments() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.linked THEN
      RAISE EXCEPTION 'linked attachment % cannot be deleted', OLD.id USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.linked AND (NEW.storage_key <> OLD.storage_key OR NEW.sha256 <> OLD.sha256 OR NOT NEW.linked) THEN
    RAISE EXCEPTION 'linked attachment % cannot be changed', OLD.id USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER attachments_guard BEFORE UPDATE OR DELETE ON "attachments"
  FOR EACH ROW EXECUTE FUNCTION guard_attachments();

-- Notifications: only read ones older than 90 days may be deleted.
CREATE OR REPLACE FUNCTION guard_notifications() RETURNS trigger AS $$
BEGIN
  IF OLD.read_at IS NULL OR OLD.read_at > now() - interval '90 days' THEN
    RAISE EXCEPTION 'only read notifications older than 90 days can be deleted' USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER notifications_guard BEFORE DELETE ON "notifications"
  FOR EACH ROW EXECUTE FUNCTION guard_notifications();

-- ─── Views ───

CREATE VIEW v_requirement_status AS
SELECT
  r.id AS requirement_id,
  r.contract_id,
  r.contract_line_id,
  r.piece_sku_id,
  r.qty_required,
  r.qty_delivered,
  COALESCE(a.held, 0)::int AS qty_held,
  COALESCE(a.reserved, 0)::int AS qty_reserved,
  COALESCE(p.in_prod, 0)::int AS qty_in_production,
  GREATEST(0, r.qty_required - r.qty_delivered - COALESCE(a.held, 0) - COALESCE(a.reserved, 0)
              - COALESCE(p.in_prod, 0))::int AS qty_short
FROM contract_requirements r
LEFT JOIN (
  SELECT al.requirement_id,
         count(*) FILTER (WHERE rs.status = 'PENDING') AS held,
         count(*) FILTER (WHERE rs.status = 'APPROVED') AS reserved
  FROM allocations al
  JOIN reservations rs ON rs.id = al.reservation_id
  WHERE al.is_active
  GROUP BY al.requirement_id
) a ON a.requirement_id = r.id
LEFT JOIN (
  SELECT l.requirement_id, sum(l.qty - l.qty_received) AS in_prod
  FROM production_request_lines l
  JOIN production_requests pr ON pr.id = l.request_id
  WHERE pr.status IN ('NEW', 'IN_PROGRESS', 'READY') AND l.requirement_id IS NOT NULL
  GROUP BY l.requirement_id
) p ON p.requirement_id = r.id;

CREATE VIEW v_piece_availability AS
SELECT
  u.piece_sku_id,
  u.location_id,
  count(*) FILTER (WHERE u.status = 'IN_STOCK' AND u.commitment = 'FREE')::int AS free,
  count(*) FILTER (WHERE u.commitment = 'HELD' AND u.status NOT IN ('DELIVERED', 'LOST'))::int AS held,
  count(*) FILTER (WHERE u.commitment = 'RESERVED' AND u.status NOT IN ('DELIVERED', 'LOST'))::int AS reserved,
  count(*) FILTER (WHERE u.status = 'IN_TRANSIT')::int AS in_transit,
  count(*) FILTER (WHERE u.status = 'ON_DISPLAY' AND u.commitment = 'FREE')::int AS on_display_free,
  count(*) FILTER (WHERE u.status = 'DAMAGED')::int AS damaged
FROM stock_units u
WHERE u.status NOT IN ('DELIVERED', 'LOST')
GROUP BY u.piece_sku_id, u.location_id;

CREATE VIEW v_factory_demand AS
WITH lines AS (
  SELECT pr.variant_id, l.piece_sku_id, pr.status, pr.id AS request_id, pr.created_at,
         (l.qty - l.qty_received) AS open_qty, l.qty
  FROM production_request_lines l
  JOIN production_requests pr ON pr.id = l.request_id
  WHERE pr.status IN ('NEW', 'IN_PROGRESS', 'READY')
)
SELECT
  lines.variant_id,
  lines.piece_sku_id,
  COALESCE(sum(open_qty) FILTER (WHERE status = 'NEW'), 0)::int AS qty_new,
  COALESCE(sum(open_qty) FILTER (WHERE status = 'IN_PROGRESS'), 0)::int AS qty_in_progress,
  COALESCE(sum(open_qty) FILTER (WHERE status = 'READY'), 0)::int AS qty_ready_not_received,
  count(DISTINCT request_id)::int AS requests_count,
  min(lines.created_at) AS oldest_request_at,
  COALESCE((
    SELECT count(*) FROM stock_units u
    JOIN locations loc ON loc.id = u.location_id AND loc.type = 'WAREHOUSE'
    WHERE u.piece_sku_id = lines.piece_sku_id AND u.status = 'IN_STOCK' AND u.commitment = 'FREE'
  ), 0)::int AS free_in_warehouses_now
FROM lines
GROUP BY lines.variant_id, lines.piece_sku_id;
