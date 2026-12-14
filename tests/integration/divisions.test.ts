import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest } from "@/domain/contracts/service";
import { advanceProduction, cancelProduction, createProductionRequest, receiveProduction, setFactoryInfo } from "@/domain/production/service";
import { authorizeAttachment, uploadPhoto } from "@/domain/production/attachments";
import { factoryDemand, getProduction, listProduction } from "@/domain/queries/production";
import { listRejections } from "@/domain/queries/quality";
import { saveCategory, saveModel } from "@/domain/catalog/service";
import { saveUser } from "@/domain/admin/service";
import { divisionCodeForCategory } from "@/domain/factory/divisions";
import { division, loc, makePdf, makeUser, makeVariant, reqStatus, rid, inDays } from "../helpers/fixtures";

let sales: Actor, manager: Actor, uph: Actor, wood: Actor, both: Actor, wh: Actor, admin: Actor;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);

beforeAll(async () => {
  sales = await makeUser("SALES", "NSR");
  manager = await makeUser("BRANCH_MANAGER", "NSR");
  uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
  wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
  both = await makeUser("FACTORY_MANAGER");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  admin = await makeUser("ADMIN");
});

/** A contract short of one piece of the given category, with a CONTRACT production request for it. */
async function requestFor(category: string, piece = category === "انتريهات" ? "كنبة 3" : "سرير") {
  const v = await makeVariant([[piece, 1]], category);
  const c = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
    requestId: rid(), contractNumber: `DV-${Date.now()}-${Math.floor(Math.random() * 1e5)}`, customerName: "عميل الأقسام", customerPhone: "01012345678",
    lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
  });
  const [r] = await reqStatus(c.contractId);
  const pdf = await makePdf(manager.id);
  const pr = await createProductionRequest(manager, {
    requestId: rid(), purpose: "CONTRACT", contractId: c.contractId, variantId: v.variant.id, attachmentId: pdf.id,
    lines: [{ pieceSkuId: v.skus[piece]!.id, qty: 1, requirementId: r!.requirementId }],
  });
  return { ...v, contractId: c.contractId, pr, pdf, line: r! };
}

describe("follow-up 03 A: routing to divisions", () => {
  it("maps the real category names, unlisted ones to UNASSIGNED_CATEGORY_DIVISION", async () => {
    expect(divisionCodeForCategory("انتريهات")).toBe("UPH");
    expect(divisionCodeForCategory("ركنات")).toBe("UPH");
    expect(divisionCodeForCategory("غرف نوم")).toBe("WOOD");
    expect(divisionCodeForCategory("غرف أطفال وشبابي")).toBe("WOOD");
    expect(divisionCodeForCategory("مكملات")).toBe("WOOD");
    // Rows other tests insert straight into the table (bypassing saveCategory) are not checked here.
    const cats = await prisma.category.findMany({ where: { NOT: { nameAr: { startsWith: "فئة" } } }, include: { division: true } });
    expect(cats.filter((c) => !c.division).map((c) => c.nameAr)).toEqual([]);
    expect(cats.find((c) => c.nameAr === "ركنات")!.division!.code).toBe("UPH");
    // The kids' category was renamed in place, never duplicated.
    expect(cats.filter((c) => c.nameAr.startsWith("غرف أطفال")).map((c) => c.nameAr)).toEqual(["غرف أطفال وشبابي"]);
  });

  it("a living-room request goes to UPH and a bedroom request to WOOD", async () => {
    const living = await requestFor("انتريهات");
    const bed = await requestFor("غرف نوم");
    const a = await prisma.productionRequest.findUniqueOrThrow({ where: { id: living.pr.id }, include: { division: true } });
    const b = await prisma.productionRequest.findUniqueOrThrow({ where: { id: bed.pr.id }, include: { division: true } });
    expect(a.division.code).toBe("UPH");
    expect(b.division.code).toBe("WOOD");
    expect(living.pr.division).toBe("قسم الانتريهات والركنات");
  });

  it("the migration backfill sets the division of existing requests from their category", async () => {
    const bed = await requestFor("غرف نوم");
    const sql = readFileSync(path.join(process.cwd(), "prisma/migrations/20261214100000_factory_divisions/migration.sql"), "utf8");
    const backfill = sql.match(/UPDATE "production_requests" pr SET[\s\S]*?;/)![0];
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`ALTER TABLE production_requests ALTER COLUMN division_id DROP NOT NULL`);
      await tx.$executeRawUnsafe(`UPDATE production_requests SET division_id = NULL WHERE id = '${bed.pr.id}'`);
      await tx.$executeRawUnsafe(backfill);
      const [row] = await tx.$queryRawUnsafe<{ code: string }[]>(
        `SELECT d.code FROM production_requests pr JOIN factory_divisions d ON d.id = pr.division_id WHERE pr.id = '${bed.pr.id}'`,
      );
      expect(row!.code).toBe("WOOD");
      throw new Error("rollback");
    }).catch((e: Error) => {
      if (e.message !== "rollback") throw e;
    });
    const mismatched = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM production_requests pr
      JOIN variants v ON v.id = pr.variant_id JOIN product_models m ON m.id = v.model_id JOIN categories c ON c.id = m.category_id
      WHERE pr.division_id IS DISTINCT FROM c.division_id`;
    expect(mismatched[0]!.n).toBe(0);
  });

  it("a request keeps its division when the category moves later", async () => {
    const v = await makeVariant([["ركنة", 1]], "ركنات");
    const cat = await prisma.category.findFirstOrThrow({ where: { nameAr: "ركنات" } });
    const pr = await createProductionRequest(manager, { requestId: rid(), purpose: "STOCK", variantId: v.variant.id, destinationLocationId: (await loc("WH1")).id, lines: [{ pieceSkuId: v.skus["ركنة"]!.id, qty: 1 }] });
    const woodDiv = await division("WOOD");
    const uphDiv = await division("UPH");
    await expect(saveCategory(uph, { id: cat.id, nameAr: cat.nameAr, divisionId: woodDiv.id })).rejects.toThrow(/للأدمن/);
    await saveCategory(admin, { id: cat.id, nameAr: cat.nameAr, sort: cat.sort, divisionId: woodDiv.id });
    expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } })).divisionId).toBe(uphDiv.id);
    const log = await prisma.auditLog.findFirst({ where: { entityId: cat.id, action: "category.division" } });
    expect(log).toBeTruthy();
    await saveCategory(admin, { id: cat.id, nameAr: cat.nameAr, sort: cat.sort, divisionId: uphDiv.id });
  });
});

describe("follow-up 03 A: scoping (R14)", () => {
  it("each division manager sees only his requests; division-less sees both", async () => {
    const living = await requestFor("انتريهات");
    const bed = await requestFor("غرف نوم");
    const uphList = (await listProduction(uph)).map((r) => r.id);
    const woodList = (await listProduction(wood)).map((r) => r.id);
    const bothList = (await listProduction(both)).map((r) => r.id);
    expect(uphList).toContain(living.pr.id);
    expect(uphList).not.toContain(bed.pr.id);
    expect(woodList).toContain(bed.pr.id);
    expect(woodList).not.toContain(living.pr.id);
    expect(bothList).toEqual(expect.arrayContaining([living.pr.id, bed.pr.id]));
    await expect(getProduction(uph, bed.pr.id)).rejects.toMatchObject({ status: 403 });
    await expect(getProduction(wood, living.pr.id)).rejects.toMatchObject({ status: 403 });
    expect((await getProduction(both, bed.pr.id)).id).toBe(bed.pr.id);
    // Demand screen per division.
    const uphDemand = (await factoryDemand((await division("UPH")).id)).map((d) => d.variantId);
    expect(uphDemand).toContain(living.variant.id);
    expect(uphDemand).not.toContain(bed.variant.id);
  });

  it("the other division's PDF and rejection photos are 403", async () => {
    const bed = await requestFor("غرف نوم");
    await expect(authorizeAttachment(uph, bed.pdf.id)).rejects.toMatchObject({ status: 403 });
    expect((await authorizeAttachment(wood, bed.pdf.id)).id).toBe(bed.pdf.id);
    expect((await authorizeAttachment(both, bed.pdf.id)).id).toBe(bed.pdf.id);

    await advanceProduction(wood, { requestId: rid(), productionRequestId: bed.pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) });
    await advanceProduction(wood, { requestId: rid(), productionRequestId: bed.pr.id, to: "READY" });
    const photo = await uploadPhoto(wh, "REJECTION_PHOTO", { name: "a.jpg", bytes: JPEG });
    const line = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: bed.pr.id } });
    await receiveProduction(wh, {
      requestId: rid(), productionRequestId: bed.pr.id, warehouseId: (await loc("WH1")).id,
      lines: [{ lineId: line.id, qty: 0, rejectedQty: 1, reason: "BROKEN_OR_SCRATCHED", photoIds: [photo.id] }],
    });
    await expect(authorizeAttachment(uph, photo.id)).rejects.toMatchObject({ status: 403 });
    expect((await authorizeAttachment(wood, photo.id)).id).toBe(photo.id);
    expect((await listRejections(uph, { month: false })).some((r) => r.requestId === bed.pr.id)).toBe(false);
    expect((await listRejections(wood, { month: false })).some((r) => r.requestId === bed.pr.id)).toBe(true);
  });

  it("a division manager cannot act on the other division's request", async () => {
    const living = await requestFor("انتريهات");
    await expect(advanceProduction(wood, { requestId: rid(), productionRequestId: living.pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) })).rejects.toMatchObject({ status: 403 });
    await expect(setFactoryInfo(wood, { requestId: rid(), productionRequestId: living.pr.id, expectedReadyDate: "2030-01-01" })).rejects.toMatchObject({ status: 403 });
    await expect(cancelProduction(wood, { requestId: rid(), productionRequestId: living.pr.id, reason: "مش بتاعنا" })).rejects.toMatchObject({ status: 403 });
    await advanceProduction(uph, { requestId: rid(), productionRequestId: living.pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) });
  });

  it("a division manager edits only his division's catalog", async () => {
    const bedroom = await prisma.category.findFirstOrThrow({ where: { nameAr: "غرف نوم" } });
    await expect(saveModel(uph, { code: `X${Date.now()}`, nameAr: "موديل نوم", categoryId: bedroom.id })).rejects.toMatchObject({ status: 403 });
    const m = await saveModel(wood, { code: `W${Date.now()}`, nameAr: "موديل نوم", categoryId: bedroom.id });
    expect(m?.categoryId).toBe(bedroom.id);
  });
});

describe("follow-up 03 A: notifications go to the request's division only", () => {
  it("new request: UPH manager + division-less, never WOOD", async () => {
    const before = await prisma.notification.count({ where: { userId: wood.id } });
    const living = await requestFor("انتريهات");
    const to = (u: Actor) => prisma.notification.count({ where: { userId: u.id, type: "production.new", link: `/production/${living.pr.id}` } });
    expect(await to(uph)).toBe(1);
    expect(await to(both)).toBe(1);
    expect(await to(wood)).toBe(0);
    expect(await prisma.notification.count({ where: { userId: wood.id } })).toBe(before);
  });

  it("ADMIN assigns a division (or both) and the banner count drops", async () => {
    const u = await makeUser("FACTORY_MANAGER");
    await prisma.user.update({ where: { id: u.id }, data: { factoryDivisionSetAt: null } });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    const base = { id: u.id, nameAr: row.nameAr, phone: row.phone, username: row.username, role: "FACTORY_MANAGER" as const, isActive: true };
    await saveUser(admin, { ...base, factoryDivision: "BOTH" });
    let after = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(after.factoryDivisionId).toBeNull();
    expect(after.factoryDivisionSetAt).not.toBeNull();
    const uphDiv = await division("UPH");
    await saveUser(admin, { ...base, factoryDivision: uphDiv.id });
    after = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(after.factoryDivisionId).toBe(uphDiv.id);
    expect(await prisma.auditLog.count({ where: { entityId: u.id, action: "user.update" } })).toBe(2);
  });
});
