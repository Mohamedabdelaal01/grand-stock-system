import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { storage } from "@/lib/storage";
import { createContractRequest } from "@/domain/contracts/service";
import { housekeeping } from "@/domain/jobs/housekeeping";
import { exportCatalog, importCatalog, importOpeningBalance, openingTemplate } from "@/domain/catalog/excel";
import { buildReport, fullExport, reportsFor } from "@/domain/export/excel";
import { ceoDashboard, agingReservations } from "@/domain/queries/dashboard";
import { listAudit } from "@/domain/queries/audit";
import { addUnits, loc, makeUser, makeVariant, rid, inDays } from "../helpers/fixtures";

async function xlsx(rows: (string | number | null)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("s");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function readSheet(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  return wb;
}

const HEADER = ["كود الموديل", "اسم الموديل", "الفئة", "كود التشطيب", "اسم التشطيب", "القطعة", "العدد في الطقم"];

describe("housekeeping job", () => {
  it("reminds the branch manager once at 25% of the hold window, then expires the hold", async () => {
    const sales = await makeUser("SALES", "NSR");
    const bm = await makeUser("BRANCH_MANAGER", "NSR");
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    await addUnits(skus["سرير"]!.id, "WH1", 1);
    const res = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `HK-${Date.now()}`, customerName: "كريم", customerPhone: "01012345678",
      lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
    });
    const now = new Date();
    await prisma.reservation.update({ where: { id: res.reservationId! }, data: { holdExpiresAt: new Date(now.getTime() + 30 * 60_000) } });

    const first = await housekeeping(now);
    expect(first.reminders).toBeGreaterThanOrEqual(1);
    const reminders = () => prisma.notification.count({ where: { userId: bm.id, type: "reservation.reminder" } });
    expect(await reminders()).toBe(1);
    await housekeeping(now);
    expect(await reminders()).toBe(1);

    const later = await housekeeping(new Date(now.getTime() + 31 * 60_000));
    expect(later.expired).toBeGreaterThanOrEqual(1);
    const r = await prisma.reservation.findUniqueOrThrow({ where: { id: res.reservationId! } });
    expect(r.status).toBe("EXPIRED");
  });

  it("cleans only the tables that may shrink: orphan uploads, old read notifications, expired sessions, old keys", async () => {
    const u = await makeUser("BRANCH_MANAGER", "FSL");
    const old = new Date(Date.now() - 100 * 86_400_000);
    const key = `test/orphan-${crypto.randomUUID()}.pdf`;
    await storage().put(key, Buffer.from("%PDF-1.4"), "application/pdf");
    const orphan = await prisma.attachment.create({
      data: { storageKey: key, originalName: "o.pdf", mime: "application/pdf", sizeBytes: 8, sha256: "c".repeat(64), uploadedBy: u.id, linked: false, createdAt: old },
    });
    const fresh = await prisma.attachment.create({
      data: { storageKey: `test/fresh-${crypto.randomUUID()}.pdf`, originalName: "f.pdf", mime: "application/pdf", sizeBytes: 8, sha256: "d".repeat(64), uploadedBy: u.id, linked: false },
    });
    const readOld = await prisma.notification.create({ data: { userId: u.id, type: "x", titleAr: "قديم", bodyAr: "-", readAt: old, createdAt: old } });
    const unread = await prisma.notification.create({ data: { userId: u.id, type: "x", titleAr: "مش مقروء", bodyAr: "-", createdAt: old } });
    await prisma.session.create({ data: { userId: u.id, tokenHash: `t-${crypto.randomUUID()}`, expiresAt: old } });
    await prisma.idempotencyKey.create({ data: { key: crypto.randomUUID(), userId: u.id, action: "x", result: {}, createdAt: old } });

    const out = await housekeeping();
    expect(out.orphanUploads).toBeGreaterThanOrEqual(1);
    expect(await prisma.attachment.findUnique({ where: { id: orphan.id } })).toBeNull();
    expect(await storage().exists(key)).toBe(false);
    expect(await prisma.attachment.findUnique({ where: { id: fresh.id } })).not.toBeNull();
    expect(await prisma.notification.findUnique({ where: { id: readOld.id } })).toBeNull();
    expect(await prisma.notification.findUnique({ where: { id: unread.id } })).not.toBeNull();
    expect(out.sessions).toBeGreaterThanOrEqual(1);
    expect(out.idempotencyKeys).toBeGreaterThanOrEqual(1);
  });
});

describe("Excel catalog import / export", () => {
  it("rejects a file with any bad row and writes nothing", async () => {
    const admin = await makeUser("ADMIN");
    const code = `XB${Date.now().toString(36).toUpperCase()}`;
    const res = await importCatalog(admin, await xlsx([HEADER, [code, "موديل", "غرف نوم", "F1", "لون", "سرير", 1], [code, "", "غرف نوم", "F1", "لون", "دولاب", 0]]));
    expect(res.ok).toBe(false);
    expect(res.errors.join("\n")).toMatch(/سطر 3/);
    expect(await prisma.productModel.findUnique({ where: { code } })).toBeNull();
    await expect(importCatalog(admin, Buffer.from("not excel"))).rejects.toThrow(/Excel/);
    const sales = await makeUser("SALES", "FSL");
    await expect(importCatalog(sales, await xlsx([HEADER]))).rejects.toThrow();
  });

  it("creates models, finishes, piece types and variants, updates on re-import, and round-trips the export", async () => {
    const admin = await makeUser("ADMIN");
    const code = `XI${Date.now().toString(36).toUpperCase()}`;
    const fin = `F${Date.now().toString(36).toUpperCase()}`;
    const res = await importCatalog(admin, await xlsx([HEADER, [code, "موديل تجربة", "غرف نوم", fin, "جوز", "سرير", 1], [code, "موديل تجربة", "غرف نوم", fin, "جوز", "كومود", 2]]));
    expect(res).toMatchObject({ ok: true, summary: { models: 1, finishes: 1, variants: 1, pieces: 2 } });
    const v = await prisma.variant.findUniqueOrThrow({ where: { sku: `${code}-${fin}` }, include: { pieces: { include: { pieceType: true } } } });
    expect(v.pieces.map((p) => [p.pieceType.nameAr, p.qtyPerSet]).sort()).toEqual([["سرير", 1], ["كومود", 2]]);

    const again = await importCatalog(admin, await xlsx([HEADER, [code, "موديل تجربة", "غرف نوم", fin, "جوز", "سرير", 1], [code, "موديل تجربة", "غرف نوم", fin, "جوز", "كومود", 3]]));
    expect(again).toMatchObject({ ok: true, summary: { models: 0, variants: 0, pieces: 0 } });
    expect((await prisma.pieceSku.findFirstOrThrow({ where: { variantId: v.id, pieceType: { nameAr: "كومود" } } })).qtyPerSet).toBe(3);
    expect(await prisma.auditLog.count({ where: { action: "catalog.import" } })).toBeGreaterThanOrEqual(2);

    const exported = await exportCatalog(admin);
    const back = await importCatalog(admin, exported);
    expect(back).toMatchObject({ ok: true, summary: { models: 0, variants: 0, pieces: 0 } });
  });

  it("imports an opening balance from the template", async () => {
    const admin = await makeUser("ADMIN");
    const { skus } = await makeVariant([["سرير", 1], ["كومود", 2]]);
    const bed = await prisma.pieceSku.findUniqueOrThrow({ where: { id: skus["سرير"]!.id } });
    const kom = await prisma.pieceSku.findUniqueOrThrow({ where: { id: skus["كومود"]!.id } });
    const tmpl = await readSheet(await openingTemplate(admin));
    expect(tmpl.worksheets[0]!.rowCount).toBeGreaterThan(2);

    const wh = await loc("WH1");
    const bad = await importOpeningBalance(admin, { requestId: rid(), locationId: wh.id, file: await xlsx([["h"], ["NOPE-SKU", "", "", "", 2, "سليمة"]]) });
    expect(bad.ok).toBe(false);

    const res = await importOpeningBalance(admin, {
      requestId: rid(), locationId: wh.id,
      file: await xlsx([["h"], [bed.sku, "", "", "", 2, "سليمة"], [kom.sku, "", "", "", "١", "تالفة"], [kom.sku, "", "", "", "", ""]]),
    });
    expect(res.ok).toBe(true);
    const units = await prisma.stockUnit.findMany({ where: { pieceSkuId: { in: [bed.id, kom.id] } } });
    expect(units.filter((u) => u.pieceSkuId === bed.id && u.status === "IN_STOCK")).toHaveLength(2);
    expect(units.filter((u) => u.pieceSkuId === kom.id && u.status === "DAMAGED")).toHaveLength(1);
  });
});

describe("D9 exports, reports and dashboard", () => {
  it("full export is CEO/ADMIN only and has every sheet", async () => {
    const ceo = await makeUser("CEO");
    const wb = await readSheet(await fullExport(ceo));
    expect(wb.worksheets.map((w) => w.name)).toEqual(expect.arrayContaining(["المرفوض في الاستلام", "المرتجعات"]));
    expect(wb.worksheets.length).toBe(11);
    expect(wb.worksheets[0]!.views[0]).toMatchObject({ rightToLeft: true });
    expect(await prisma.auditLog.count({ where: { action: "export.full", userId: ceo.id } })).toBe(1);
    await expect(fullExport(await makeUser("WAREHOUSE_MANAGER"))).rejects.toThrow();
  });

  it("reports are offered per role and scoped to the branch", async () => {
    const bm = await makeUser("BRANCH_MANAGER", "FSL");
    const factory = await makeUser("FACTORY_MANAGER");
    expect(reportsFor(bm)).toContain("contracts");
    expect(reportsFor(factory)).toEqual(["production", "suppliers"]);
    await expect(buildReport(factory, "contracts")).rejects.toThrow();
    for (const kind of reportsFor(bm)) {
      const wb = await readSheet(await buildReport(bm, kind));
      expect(wb.worksheets.length).toBeGreaterThan(0);
    }
    const ceo = await makeUser("CEO");
    for (const kind of reportsFor(ceo)) await readSheet(await buildReport(ceo, kind));
  });

  it("CEO dashboard and audit viewer load", async () => {
    const ceo = await makeUser("CEO");
    const d = await ceoDashboard(ceo);
    expect(d.unitsByLocation.length).toBeGreaterThan(0);
    expect(Array.isArray(await agingReservations(ceo))).toBe(true);
    const audit = await listAudit(ceo, { take: 10 });
    expect(audit.rows.length).toBeGreaterThan(0);
    await expect(ceoDashboard(await makeUser("SALES", "FSL"))).rejects.toThrow();
  });
});
