import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { addUnits, makeUser, makeVariant } from "../helpers/fixtures";

const BUSINESS_TABLES = [
  "locations", "users", "categories", "piece_types", "finishes", "product_models", "variants", "piece_skus",
  "stock_units", "contracts", "contract_lines", "contract_requirements", "reservations", "allocations",
  "production_requests", "production_request_lines", "production_receipts", "production_receipt_lines",
  "transfers", "transfer_items", "count_sessions", "count_entries", "count_variances", "backup_runs",
  "integrity_alerts", "app_settings", "freed_stock_offers",
  // follow-up 01
  "production_rejections", "entity_attachments", "customer_returns", "customer_return_items",
  // DECISIONS 106
  "unit_missing_parts", "contract_deliveries",
  // DECISIONS 113-114
  "contract_changes", "maintenance_requests", "maintenance_request_items",
];

describe("attachments kind CHECK", () => {
  it("a request PDF must be a PDF; a photo must be an image ≤ 10 MB", async () => {
    const u = await makeUser("WAREHOUSE_MANAGER");
    const base = { originalName: "x", sha256: "a".repeat(64), uploadedBy: u.id };
    await expect(
      prisma.attachment.create({ data: { ...base, storageKey: `k/${crypto.randomUUID()}`, mime: "image/png", sizeBytes: 10, kind: "REQUEST_PDF" } }),
    ).rejects.toThrow(/attachments_kind_chk/);
    await expect(
      prisma.attachment.create({ data: { ...base, storageKey: `k/${crypto.randomUUID()}`, mime: "application/pdf", sizeBytes: 10, kind: "REJECTION_PHOTO" } }),
    ).rejects.toThrow(/attachments_kind_chk/);
    await expect(
      prisma.attachment.create({ data: { ...base, storageKey: `k/${crypto.randomUUID()}`, mime: "image/jpeg", sizeBytes: 11 * 1024 * 1024, kind: "REJECTION_PHOTO" } }),
    ).rejects.toThrow(/attachments_kind_chk/);
    await expect(
      prisma.attachment.create({ data: { ...base, storageKey: `k/${crypto.randomUUID()}`, mime: "image/webp", sizeBytes: 10, kind: "REJECTION_PHOTO" } }),
    ).resolves.toBeTruthy();
  });
});

describe("D1 no-delete triggers", () => {
  for (const t of BUSINESS_TABLES) {
    it(`DELETE on ${t} is blocked`, async () => {
      await expect(prisma.$executeRawUnsafe(`DELETE FROM "${t}" WHERE true`)).rejects.toThrow(/not allowed/);
    });
    it(`TRUNCATE on ${t} is blocked`, async () => {
      await expect(prisma.$executeRawUnsafe(`TRUNCATE "${t}" CASCADE`)).rejects.toThrow();
    });
  }

  it("append-only ledgers: UPDATE/DELETE on stock_movements and audit_logs fail", async () => {
    const v = await makeVariant([["سرير", 1]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    await expect(prisma.$executeRawUnsafe(`UPDATE stock_movements SET note = 'x'`)).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM stock_movements`)).rejects.toThrow(/append-only/);
    await prisma.auditLog.create({ data: { action: "test", entityType: "test" } });
    await expect(prisma.$executeRawUnsafe(`UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(/append-only/);
    await expect(prisma.$executeRawUnsafe(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only/);
  });

  it("linked attachments cannot be deleted or changed; unlinked ones can be deleted", async () => {
    const u = await makeUser("BRANCH_MANAGER", "FSL");
    const mk = (linked: boolean) =>
      prisma.attachment.create({
        data: { storageKey: `k/${crypto.randomUUID()}`, originalName: "a.pdf", mime: "application/pdf", sizeBytes: 10, sha256: "a".repeat(64), uploadedBy: u.id, linked },
      });
    const linked = await mk(true);
    await expect(prisma.attachment.delete({ where: { id: linked.id } })).rejects.toThrow();
    await expect(prisma.attachment.update({ where: { id: linked.id }, data: { storageKey: "other" } })).rejects.toThrow();
    await prisma.attachment.update({ where: { id: linked.id }, data: { offsiteSyncedAt: new Date() } });
    const free = await mk(false);
    await prisma.attachment.delete({ where: { id: free.id } });
  });

  it("notifications: only read ones older than 90 days can be deleted", async () => {
    const u = await makeUser("SALES", "FSL");
    const fresh = await prisma.notification.create({ data: { userId: u.id, type: "t", titleAr: "x", bodyAr: "y" } });
    await expect(prisma.notification.delete({ where: { id: fresh.id } })).rejects.toThrow();
    const old = await prisma.notification.create({
      data: { userId: u.id, type: "t", titleAr: "x", bodyAr: "y", readAt: new Date(Date.now() - 91 * 86400_000) },
    });
    await prisma.notification.delete({ where: { id: old.id } });
  });

  it("CHECK: a CONTRACT production request needs a contract and a PDF", async () => {
    await expect(
      prisma.$executeRawUnsafe(`INSERT INTO production_requests (id, code, branch_id, requested_by, purpose, variant_id, destination_location_id, client_request_id, updated_at, division_id)
        SELECT gen_random_uuid(), 'X', l.id, gen_random_uuid(), 'CONTRACT', v.id, l.id, gen_random_uuid(), now(), d.id FROM locations l, variants v, factory_divisions d LIMIT 1`),
    ).rejects.toThrow(/prq_contract_requires_pdf_chk/);
  });
});
